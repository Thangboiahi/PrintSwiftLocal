-- v40-F1: Founding Partner program, closed-loop DD oodle Credits,
--         prepaid bonus days and ecosystem-credit referral rewards.
-- Idempotent: safe to replay.
--
-- Money rules (conservative by design):
--   * Credits are a closed loop: they can only discount FIRST-PARTY purchases
--     (DD oodle plans, passes, boosts, pay-per). Merchant/driver money
--     (shop, food, print, bookings, bus, Pick N Drop) is never discounted.
--   * At most max_redemption_pct (50%) of an intent can be paid with credits.
--   * Balances only move through SECURITY DEFINER functions; clients can never
--     write credit_balance_inr, founding columns or intent credit columns.
BEGIN;

-- ── 1. profiles: founding partner + credit balance ────────────────────────
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_founding_partner boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS founding_partner_number integer,
  ADD COLUMN IF NOT EXISTS founding_partner_cohort text,
  ADD COLUMN IF NOT EXISTS founding_partner_granted_at timestamptz,
  ADD COLUMN IF NOT EXISTS founding_partner_notes text,
  ADD COLUMN IF NOT EXISTS credit_balance_inr numeric(10,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_credit_balance_nonneg'
                 AND conrelid = 'public.profiles'::regclass) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_credit_balance_nonneg CHECK (credit_balance_inr >= 0);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_founding_partner_number
  ON public.profiles (founding_partner_number)
  WHERE founding_partner_number IS NOT NULL;

-- ── 2. listings mirror (public badge without exposing profiles) ───────────
ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS is_founding_partner boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS founding_partner_number integer;

CREATE OR REPLACE FUNCTION public.trg_sync_founding_partner_to_listings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.is_founding_partner IS DISTINCT FROM OLD.is_founding_partner
     OR NEW.founding_partner_number IS DISTINCT FROM OLD.founding_partner_number THEN
    UPDATE public.listings
       SET is_founding_partner = NEW.is_founding_partner,
           founding_partner_number = NEW.founding_partner_number
     WHERE owner_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_founding_partner_to_listings ON public.profiles;
CREATE TRIGGER trg_sync_founding_partner_to_listings
  AFTER UPDATE OF is_founding_partner, founding_partner_number ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_founding_partner_to_listings();

CREATE OR REPLACE FUNCTION public.trg_listing_inherit_founding_partner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
     OR NEW.is_founding_partner IS DISTINCT FROM OLD.is_founding_partner
     OR NEW.founding_partner_number IS DISTINCT FROM OLD.founding_partner_number THEN
    SELECT COALESCE(p.is_founding_partner, false), p.founding_partner_number
      INTO NEW.is_founding_partner, NEW.founding_partner_number
      FROM public.profiles p WHERE p.id = NEW.owner_id;
    NEW.is_founding_partner := COALESCE(NEW.is_founding_partner, false);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_listing_inherit_founding_partner ON public.listings;
CREATE TRIGGER trg_listing_inherit_founding_partner
  BEFORE INSERT OR UPDATE OF owner_id, is_founding_partner, founding_partner_number ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.trg_listing_inherit_founding_partner();

-- ── 3. platform settings ──────────────────────────────────────────────────
INSERT INTO public.platform_settings (key, value, updated_at)
VALUES
  ('founding_partner_program', jsonb_build_object(
      'enabled', true,
      'cohort_name', 'Lamka Launch Cohort',
      'max_slots', 25,
      'eligible_billing_cycles', jsonb_build_array('quarterly', 'annual'),
      'bonus_days', jsonb_build_object('quarterly', 30, 'annual', 90),
      'welcome_credits_inr', 150), now()),
  ('trial_entry_policy', jsonb_build_object(
      'mode', 'prepaid_bonus_days',
      'standard_bonus_days', 14,
      'exclude_real_estate', true,
      'first_paid_subscription_only', true), now())
ON CONFLICT (key) DO NOTHING;

-- referral_reward_config already exists (legacy manual mode): merge the new
-- ecosystem-credit keys in without clobbering admin-edited values.
INSERT INTO public.platform_settings (key, value, updated_at)
VALUES ('referral_reward_config', '{}'::jsonb, now())
ON CONFLICT (key) DO NOTHING;

UPDATE public.platform_settings
   SET value = jsonb_build_object(
         'mode', 'auto',
         'reward_kind', 'ecosystem_credits',
         'partner_reward_inr', 150,
         'customer_reward_inr', 40,
         'min_order_inr', 200,
         'max_redemption_pct', 50,
         'credit_expiry_days', 365)
       || (COALESCE(value, '{}'::jsonb) - 'mode')
       || jsonb_build_object('mode', 'auto'),
       updated_at = now()
 WHERE key = 'referral_reward_config'
   AND NOT (COALESCE(value, '{}'::jsonb) ? 'reward_kind');

-- ── 4. credit ledger ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ecosystem_credit_ledger (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  entry_type   text NOT NULL CHECK (entry_type IN ('grant', 'redeem', 'release', 'expire', 'adjust')),
  amount_inr   numeric(10,2) NOT NULL CHECK (amount_inr > 0),
  source_type  text NOT NULL,
  source_id    uuid,
  note         text,
  expires_at   timestamptz,
  balance_after_inr numeric(10,2),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ecosystem_credit_ledger_idem
  ON public.ecosystem_credit_ledger (user_id, entry_type, source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_ecosystem_credit_ledger_user
  ON public.ecosystem_credit_ledger (user_id, created_at DESC);

ALTER TABLE public.ecosystem_credit_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ecosystem_credit_ledger_owner_select ON public.ecosystem_credit_ledger;
CREATE POLICY ecosystem_credit_ledger_owner_select ON public.ecosystem_credit_ledger
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_super_admin(auth.uid()));
-- No INSERT/UPDATE/DELETE policies: writes only via SECURITY DEFINER functions.

REVOKE INSERT, UPDATE, DELETE ON public.ecosystem_credit_ledger FROM anon, authenticated;

-- ── 5. payment_intents credit / founding columns ──────────────────────────
ALTER TABLE public.payment_intents
  ADD COLUMN IF NOT EXISTS credit_applied_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS founding_enrollment_requested boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS bonus_days_granted integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_intents_credit_applied_nonneg'
                 AND conrelid = 'public.payment_intents'::regclass) THEN
    ALTER TABLE public.payment_intents
      ADD CONSTRAINT payment_intents_credit_applied_nonneg CHECK (credit_applied_inr >= 0);
  END IF;
END $$;

-- ── 6. client write guards ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_founding_credit_columns_v40f1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Trusted contexts (service_role, migrations, SECURITY DEFINER functions).
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'profiles' THEN
    IF NEW.credit_balance_inr IS DISTINCT FROM OLD.credit_balance_inr
       OR NEW.is_founding_partner IS DISTINCT FROM OLD.is_founding_partner
       OR NEW.founding_partner_number IS DISTINCT FROM OLD.founding_partner_number
       OR NEW.founding_partner_cohort IS DISTINCT FROM OLD.founding_partner_cohort
       OR NEW.founding_partner_granted_at IS DISTINCT FROM OLD.founding_partner_granted_at
       OR NEW.founding_partner_notes IS DISTINCT FROM OLD.founding_partner_notes THEN
      RAISE EXCEPTION 'Unauthorized: credits and Founding Partner status are system-managed.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF TG_TABLE_NAME = 'payment_intents' THEN
    IF TG_OP = 'INSERT' THEN
      IF COALESCE(NEW.credit_applied_inr, 0) <> 0 OR COALESCE(NEW.bonus_days_granted, 0) <> 0 THEN
        RAISE EXCEPTION 'Unauthorized: credit and bonus columns are system-managed.'
          USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.credit_applied_inr IS DISTINCT FROM OLD.credit_applied_inr
       OR NEW.bonus_days_granted IS DISTINCT FROM OLD.bonus_days_granted
       OR NEW.founding_enrollment_requested IS DISTINCT FROM OLD.founding_enrollment_requested
       OR NEW.amount_inr IS DISTINCT FROM OLD.amount_inr THEN
      RAISE EXCEPTION 'Unauthorized: payment amounts and credits are system-managed.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_founding_credit_columns_v40f1 ON public.profiles;
CREATE TRIGGER trg_guard_founding_credit_columns_v40f1
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_founding_credit_columns_v40f1();

DROP TRIGGER IF EXISTS trg_guard_founding_credit_columns_v40f1 ON public.payment_intents;
CREATE TRIGGER trg_guard_founding_credit_columns_v40f1
  BEFORE INSERT OR UPDATE ON public.payment_intents
  FOR EACH ROW EXECUTE FUNCTION public.guard_founding_credit_columns_v40f1();

-- ── 7. purpose classification ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.is_first_party_credit_purpose(p_purpose text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT p_purpose IN (
    'bulletin_subscription', 'bulletin_post_pass', 'print_pro_subscription',
    'booking_pro_subscription', 'stay_pro_subscription', 'catalogue_pro_subscription',
    'restaurant_pro_subscription', 'agent_pro_subscription', 'real_estate_boost_30d',
    'pay_per_order'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_partner_plan_purpose(p_purpose text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT p_purpose IN (
    'bulletin_subscription', 'print_pro_subscription', 'booking_pro_subscription',
    'stay_pro_subscription', 'catalogue_pro_subscription', 'restaurant_pro_subscription',
    'agent_pro_subscription'
  );
$$;

-- ── 8. grant credits (service_role / definer callers only) ────────────────
CREATE OR REPLACE FUNCTION public.grant_ecosystem_credits(
  p_user_id uuid,
  p_amount_inr numeric,
  p_source_type text,
  p_source_id uuid,
  p_note text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_amount numeric(10,2) := round(COALESCE(p_amount_inr, 0), 2);
  v_expiry_days integer;
  v_balance numeric(10,2);
  v_id uuid;
BEGIN
  IF p_user_id IS NULL OR v_amount <= 0 THEN
    RETURN false;
  END IF;

  SELECT COALESCE((value->>'credit_expiry_days')::integer, 365) INTO v_expiry_days
    FROM public.platform_settings WHERE key = 'referral_reward_config';
  v_expiry_days := COALESCE(v_expiry_days, 365);

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.ecosystem_credit_ledger
    (user_id, entry_type, amount_inr, source_type, source_id, note, expires_at)
  VALUES
    (p_user_id, 'grant', v_amount, p_source_type, p_source_id, p_note,
     now() + make_interval(days => v_expiry_days))
  ON CONFLICT (user_id, entry_type, source_type, source_id) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    RETURN false; -- already granted for this source (idempotent)
  END IF;

  UPDATE public.profiles
     SET credit_balance_inr = credit_balance_inr + v_amount
   WHERE id = p_user_id
   RETURNING credit_balance_inr INTO v_balance;

  UPDATE public.ecosystem_credit_ledger SET balance_after_inr = v_balance WHERE id = v_id;

  BEGIN
    INSERT INTO public.notifications (user_id, recipient_id, title, message, type, category, is_read, action_url, metadata, created_at)
    VALUES (p_user_id, p_user_id, 'DD oodle Credits added',
            format('₹%s credits were added to your account (%s).', v_amount, COALESCE(p_note, p_source_type)),
            'credits', 'credits', false, '/profile#credits',
            jsonb_build_object('source_type', p_source_type, 'source_id', p_source_id, 'amount_inr', v_amount), now());
  EXCEPTION WHEN others THEN
    NULL;
  END;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.grant_ecosystem_credits(uuid, numeric, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_ecosystem_credits(uuid, numeric, text, uuid, text) TO service_role;

-- ── 9. apply credits to an awaiting intent (customer-callable) ────────────
CREATE OR REPLACE FUNCTION public.apply_ecosystem_credits_to_intent(
  p_intent_id uuid,
  p_requested_inr numeric DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_intent public.payment_intents%ROWTYPE;
  v_balance numeric(10,2);
  v_pct numeric := 50;
  v_cap numeric(10,2);
  v_apply numeric(10,2);
  v_new_balance numeric(10,2);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_intent FROM public.payment_intents WHERE id = p_intent_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_intent.user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Forbidden: not your payment.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_first_party_credit_purpose(v_intent.purpose) THEN
    RAISE EXCEPTION 'DD oodle Credits can only be used for DD oodle plans, passes and boosts, not for merchant or driver payments.'
      USING ERRCODE = 'P0001';
  END IF;
  IF v_intent.status <> 'awaiting_payment' THEN
    RAISE EXCEPTION 'Credits can only be applied before you pay.' USING ERRCODE = 'P0001';
  END IF;
  IF COALESCE(v_intent.credit_applied_inr, 0) > 0 THEN
    RAISE EXCEPTION 'Credits are already applied to this payment.' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE((value->>'max_redemption_pct')::numeric, 50) INTO v_pct
    FROM public.platform_settings WHERE key = 'referral_reward_config';
  v_pct := LEAST(GREATEST(COALESCE(v_pct, 50), 0), 100);

  SELECT credit_balance_inr INTO v_balance FROM public.profiles WHERE id = v_uid FOR UPDATE;
  v_cap := floor(v_intent.amount_inr * v_pct / 100);
  v_apply := LEAST(COALESCE(v_balance, 0), v_cap,
                   COALESCE(NULLIF(floor(COALESCE(p_requested_inr, 0)), 0), v_cap));
  v_apply := floor(v_apply);

  IF v_apply <= 0 THEN
    RETURN jsonb_build_object('applied_inr', 0, 'amount_inr', v_intent.amount_inr,
                              'credit_balance_inr', COALESCE(v_balance, 0));
  END IF;

  UPDATE public.profiles SET credit_balance_inr = credit_balance_inr - v_apply
   WHERE id = v_uid RETURNING credit_balance_inr INTO v_new_balance;

  UPDATE public.payment_intents
     SET credit_applied_inr = v_apply,
         base_amount_inr = COALESCE(base_amount_inr, amount_inr),
         amount_inr = amount_inr - v_apply,
         updated_at = now()
   WHERE id = p_intent_id;

  INSERT INTO public.ecosystem_credit_ledger
    (user_id, entry_type, amount_inr, source_type, source_id, note, balance_after_inr)
  VALUES (v_uid, 'redeem', v_apply, 'payment_intent', p_intent_id,
          format('Applied to %s', v_intent.intent_code), v_new_balance);

  RETURN jsonb_build_object('applied_inr', v_apply, 'amount_inr', v_intent.amount_inr - v_apply,
                            'credit_balance_inr', v_new_balance);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_ecosystem_credits_to_intent(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_ecosystem_credits_to_intent(uuid, numeric) TO authenticated, service_role;

-- ── 10. release credits when an intent fails / is rejected / refunded ─────
CREATE OR REPLACE FUNCTION public.trg_release_credits_on_intent_cancel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance numeric(10,2);
  v_id uuid;
BEGIN
  IF NEW.status IN ('failed', 'rejected', 'refunded')
     AND OLD.status IS DISTINCT FROM NEW.status
     AND COALESCE(NEW.credit_applied_inr, 0) > 0 THEN
    INSERT INTO public.ecosystem_credit_ledger
      (user_id, entry_type, amount_inr, source_type, source_id, note)
    VALUES (NEW.user_id, 'release', NEW.credit_applied_inr, 'payment_intent', NEW.id,
            format('Returned from %s (%s)', NEW.intent_code, NEW.status))
    ON CONFLICT (user_id, entry_type, source_type, source_id) DO NOTHING
    RETURNING id INTO v_id;

    IF v_id IS NOT NULL THEN
      UPDATE public.profiles SET credit_balance_inr = credit_balance_inr + NEW.credit_applied_inr
       WHERE id = NEW.user_id RETURNING credit_balance_inr INTO v_balance;
      UPDATE public.ecosystem_credit_ledger SET balance_after_inr = v_balance WHERE id = v_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_release_credits_on_intent_cancel ON public.payment_intents;
CREATE TRIGGER trg_release_credits_on_intent_cancel
  AFTER UPDATE OF status ON public.payment_intents
  FOR EACH ROW EXECUTE FUNCTION public.trg_release_credits_on_intent_cancel();

-- ── 11. founding partner grant (advisory-locked slot cap) ─────────────────
CREATE OR REPLACE FUNCTION public._grant_founding_partner_status_core(
  p_user_id uuid,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg jsonb;
  v_profile public.profiles%ROWTYPE;
  v_taken integer;
  v_number integer;
  v_max integer;
  v_welcome numeric;
  -- NOTE: inside SECURITY DEFINER current_user is the owner, so the caller's
  -- privilege is checked by the public wrapper below, never here.
  v_actor uuid := auth.uid();
BEGIN
  SELECT value INTO v_cfg FROM public.platform_settings WHERE key = 'founding_partner_program';
  IF v_cfg IS NULL OR COALESCE((v_cfg->>'enabled')::boolean, false) = false THEN
    RAISE EXCEPTION 'The Founding Partner program is closed.' USING ERRCODE = 'P0001';
  END IF;
  v_max := COALESCE((v_cfg->>'max_slots')::integer, 25);
  v_welcome := COALESCE((v_cfg->>'welcome_credits_inr')::numeric, 0);

  -- Serialize slot allocation across concurrent enrollments.
  PERFORM pg_advisory_xact_lock(hashtext('founding_partner_slots'));

  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_profile.is_founding_partner THEN
    RETURN jsonb_build_object('granted', false, 'already', true,
                              'number', v_profile.founding_partner_number);
  END IF;

  SELECT count(*), COALESCE(max(founding_partner_number), 0) INTO v_taken, v_number
    FROM public.profiles WHERE is_founding_partner;
  IF v_taken >= v_max THEN
    RAISE EXCEPTION 'All % Founding Partner slots are taken.', v_max USING ERRCODE = 'P0001';
  END IF;
  v_number := v_number + 1;

  UPDATE public.profiles
     SET is_founding_partner = true,
         founding_partner_number = v_number,
         founding_partner_cohort = COALESCE(v_cfg->>'cohort_name', 'Founding Cohort'),
         founding_partner_granted_at = now(),
         founding_partner_notes = NULLIF(trim(COALESCE(p_notes, '')), '')
   WHERE id = p_user_id;

  IF v_welcome > 0 THEN
    PERFORM public.grant_ecosystem_credits(p_user_id, v_welcome, 'founding_partner_welcome', p_user_id,
                                           format('Founding Partner #%s welcome credits', v_number));
  END IF;

  INSERT INTO public.audit_logs (timestamp, actor_id, actor_name, actor_role, workspace, action,
                                 target_id, target_name, details, target_table, metadata)
  VALUES (now(), v_actor, CASE WHEN public.is_super_admin(v_actor) THEN 'Super Admin' ELSE 'system' END,
          CASE WHEN public.is_super_admin(v_actor) THEN 'super_admin' ELSE 'system' END, 'founding_partner',
          'grant_founding_partner_status', p_user_id::text, COALESCE(v_profile.full_name, v_profile.email),
          format('Founding Partner #%s enrolled', v_number), 'profiles',
          jsonb_build_object('number', v_number, 'cohort', v_cfg->>'cohort_name', 'welcome_credits_inr', v_welcome));

  RETURN jsonb_build_object('granted', true, 'number', v_number, 'welcome_credits_inr', v_welcome);
END;
$$;

REVOKE ALL ON FUNCTION public._grant_founding_partner_status_core(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._grant_founding_partner_status_core(uuid, text) TO service_role;

-- Public entry point: Super Admin (or service_role / SQL editor) only.
CREATE OR REPLACE FUNCTION public.grant_founding_partner_status(
  p_user_id uuid,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.role(), '') IN ('authenticated', 'anon')
     AND NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Forbidden: only Super Admin can enroll Founding Partners.' USING ERRCODE = '42501';
  END IF;
  RETURN public._grant_founding_partner_status_core(p_user_id, p_notes);
END;
$$;

REVOKE ALL ON FUNCTION public.grant_founding_partner_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grant_founding_partner_status(uuid, text) TO authenticated, service_role;

-- ── 12. prepaid bonus days + founding enrollment on first paid plan ───────
-- Deferred to commit so it runs after fulfill_payment_intent has set the
-- subscription's expiry for this payment.
CREATE OR REPLACE FUNCTION public.trg_apply_prepaid_bonus_days()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_intent public.payment_intents%ROWTYPE;
  v_sub public.user_subscriptions%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_trial jsonb;
  v_fp jsonb;
  v_cycle text;
  v_bonus integer := 0;
  v_fp_result jsonb;
  v_is_first boolean;
  v_span_days integer := 0;
BEGIN
  SELECT * INTO v_intent FROM public.payment_intents WHERE id = NEW.id;
  IF NOT FOUND OR v_intent.status <> 'succeeded' OR v_intent.bonus_days_granted > 0
     OR NOT public.is_partner_plan_purpose(v_intent.purpose) THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_sub FROM public.user_subscriptions WHERE id = v_intent.reference_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_plan FROM public.subscription_plans WHERE id = v_sub.plan_id;

  -- /pricing sells quarterly/annual as price tiers of one plan: when the subscription
  -- row was created for this payment, its paid span (before any bonus) is the cycle.
  v_span_days := CASE
    WHEN v_sub.starts_at IS NOT NULL AND v_sub.expires_at IS NOT NULL
         AND v_sub.starts_at >= v_intent.created_at - interval '1 day'
    THEN round(extract(epoch FROM (v_sub.expires_at - v_sub.starts_at)) / 86400)::integer
    ELSE 0 END;
  v_span_days := GREATEST(COALESCE(v_plan.duration_days, 0), COALESCE(v_span_days, 0));

  v_cycle := CASE
    WHEN lower(COALESCE(v_plan.billing_cycle, '')) IN ('annual', 'yearly') OR v_span_days >= 360 THEN 'annual'
    WHEN lower(COALESCE(v_plan.billing_cycle, '')) = 'quarterly' OR v_span_days BETWEEN 85 AND 359 THEN 'quarterly'
    ELSE 'monthly' END;

  SELECT NOT EXISTS (
    SELECT 1 FROM public.payment_intents pi
     WHERE pi.user_id = v_intent.user_id AND pi.id <> v_intent.id
       AND pi.status = 'succeeded' AND public.is_partner_plan_purpose(pi.purpose)
       AND pi.amount_inr > 0
  ) INTO v_is_first;

  SELECT value INTO v_trial FROM public.platform_settings WHERE key = 'trial_entry_policy';
  SELECT value INTO v_fp FROM public.platform_settings WHERE key = 'founding_partner_program';

  -- Founding Partner enrollment (quarterly / annual only).
  IF v_intent.founding_enrollment_requested
     AND COALESCE((v_fp->>'enabled')::boolean, false)
     AND COALESCE(v_fp->'eligible_billing_cycles', '[]'::jsonb) ? v_cycle THEN
    BEGIN
      v_fp_result := public._grant_founding_partner_status_core(v_intent.user_id, format('Enrolled via %s', v_intent.intent_code));
      IF COALESCE((v_fp_result->>'granted')::boolean, false) THEN
        v_bonus := COALESCE((v_fp->'bonus_days'->>v_cycle)::integer, 0);
      END IF;
    EXCEPTION WHEN others THEN
      v_fp_result := jsonb_build_object('granted', false, 'error', SQLERRM);
    END;
  END IF;

  -- Standard prepaid bonus days for the first paid plan (never stacks).
  IF v_bonus = 0 AND v_is_first
     AND lower(COALESCE(v_trial->>'mode', '')) = 'prepaid_bonus_days'
     AND NOT (COALESCE((v_trial->>'exclude_real_estate')::boolean, true)
              AND v_intent.purpose = 'agent_pro_subscription') THEN
    v_bonus := COALESCE((v_trial->>'standard_bonus_days')::integer, 0);
  END IF;

  IF v_bonus > 0 THEN
    UPDATE public.user_subscriptions
       SET expires_at = COALESCE(expires_at, now()) + make_interval(days => v_bonus),
           ends_at = CASE WHEN ends_at IS NOT NULL THEN ends_at + make_interval(days => v_bonus) ELSE ends_at END,
           updated_at = now()
     WHERE id = v_sub.id;

    UPDATE public.payment_intents SET bonus_days_granted = v_bonus WHERE id = v_intent.id;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_apply_prepaid_bonus_days ON public.payment_intents;
CREATE CONSTRAINT TRIGGER trg_apply_prepaid_bonus_days
  AFTER UPDATE OF status ON public.payment_intents
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.status = 'succeeded' AND OLD.status IS DISTINCT FROM 'succeeded')
  EXECUTE FUNCTION public.trg_apply_prepaid_bonus_days();

-- ── 13. referral rewards as ecosystem credits ─────────────────────────────
CREATE OR REPLACE FUNCTION public.trg_fn_referral_on_paid_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_min numeric := 200;
BEGIN
  IF NEW.status IN ('verified', 'succeeded', 'paid')
     AND COALESCE(OLD.status, '') NOT IN ('verified', 'succeeded', 'paid')
     AND NEW.user_id IS NOT NULL THEN
    IF public.is_partner_plan_purpose(NEW.purpose) THEN
      PERFORM public.process_referral_auto_reward(NEW.user_id, 'first_paid_subscription');
    ELSE
      SELECT COALESCE((value->>'min_order_inr')::numeric, 200) INTO v_min
        FROM public.platform_settings WHERE key = 'referral_reward_config';
      IF COALESCE(NEW.base_amount_inr, NEW.amount_inr, 0) >= COALESCE(v_min, 200) THEN
        PERFORM public.process_referral_auto_reward(NEW.user_id, 'first_paid_order');
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.process_referral_auto_reward(
  p_referred_user_id uuid,
  p_trigger_reason text DEFAULT 'first_paid_order'
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cfg jsonb := '{}'::jsonb;
  v_mode text;
  v_kind text;
  v_amount numeric := 0;
  v_ref record;
  v_processed integer := 0;
  v_granted boolean;
BEGIN
  IF p_referred_user_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT COALESCE(value, '{}'::jsonb) INTO v_cfg FROM public.platform_settings
   WHERE key = 'referral_reward_config' LIMIT 1;
  v_cfg := COALESCE(v_cfg, '{}'::jsonb);
  v_mode := lower(COALESCE(v_cfg->>'mode', 'manual'));
  v_kind := lower(COALESCE(v_cfg->>'reward_kind', 'legacy'));

  v_amount := CASE p_trigger_reason
    WHEN 'first_paid_subscription' THEN COALESCE((v_cfg->>'partner_reward_inr')::numeric, 150)
    WHEN 'first_paid_order' THEN COALESCE((v_cfg->>'customer_reward_inr')::numeric, 40)
    ELSE 0 END;   -- partner_kyc_approved only qualifies the referral (₹0)

  FOR v_ref IN
    SELECT * FROM public.referrals
     WHERE referred_user_id = p_referred_user_id
       AND status IN ('pending', 'qualified')
     ORDER BY created_at ASC
     FOR UPDATE
  LOOP
    IF v_ref.status = 'pending' THEN
      UPDATE public.referrals
         SET status = 'qualified', qualified_at = COALESCE(qualified_at, now()), updated_at = now()
       WHERE id = v_ref.id;
    END IF;

    IF v_mode = 'auto' AND v_kind = 'ecosystem_credits' AND v_amount > 0
       AND v_ref.referrer_id IS NOT NULL AND v_ref.referrer_id <> p_referred_user_id THEN
      v_granted := public.grant_ecosystem_credits(
        v_ref.referrer_id, v_amount, 'referral', v_ref.id,
        format('Referral reward (%s)', replace(p_trigger_reason, '_', ' ')));
      IF v_granted THEN
        UPDATE public.referrals
           SET status = 'rewarded',
               qualified_at = COALESCE(qualified_at, now()),
               rewarded_at = now(),
               reward_credit_inr = v_amount,
               reward_note = format('Auto-rewarded: ₹%s DD oodle Credits (%s)', v_amount, p_trigger_reason),
               updated_at = now()
         WHERE id = v_ref.id;
      END IF;
    END IF;

    v_processed := v_processed + 1;
  END LOOP;

  RETURN v_processed;
END;
$$;

REVOKE ALL ON FUNCTION public.process_referral_auto_reward(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_referral_auto_reward(uuid, text) TO service_role;

COMMIT;
