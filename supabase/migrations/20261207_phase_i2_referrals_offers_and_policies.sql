-- ============================================================================
-- Phase I-2: Referrals Milestone Tracking & Auto/Manual Rewards,
-- Purchasable Item Payment/Cancellation/Refund Policies & Inheritance
-- Date: 2026-12-07
-- Idempotent & Hosted-Supabase Ownership Safe
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. PAYMENT, CANCELLATION & REFUND POLICY COLUMNS (INHERITANCE + OVERRIDE)
-- ============================================================================

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS payment_refund_policy text;

ALTER TABLE public.marketplace_products
  ADD COLUMN IF NOT EXISTS payment_refund_policy text,
  ADD COLUMN IF NOT EXISTS use_custom_refund_policy boolean NOT NULL DEFAULT false;

ALTER TABLE public.restaurant_menu_items
  ADD COLUMN IF NOT EXISTS payment_refund_policy text,
  ADD COLUMN IF NOT EXISTS use_custom_refund_policy boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'listing_print_profiles'
  ) THEN
    ALTER TABLE public.listing_print_profiles
      ADD COLUMN IF NOT EXISTS payment_refund_policy text,
      ADD COLUMN IF NOT EXISTS use_custom_refund_policy boolean NOT NULL DEFAULT false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'listing_booking_resources'
  ) THEN
    ALTER TABLE public.listing_booking_resources
      ADD COLUMN IF NOT EXISTS payment_refund_policy text,
      ADD COLUMN IF NOT EXISTS use_custom_refund_policy boolean NOT NULL DEFAULT false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'bookable_resources'
  ) THEN
    ALTER TABLE public.bookable_resources
      ADD COLUMN IF NOT EXISTS payment_refund_policy text,
      ADD COLUMN IF NOT EXISTS use_custom_refund_policy boolean NOT NULL DEFAULT false;
  END IF;
END;
$$;

-- ============================================================================
-- 2. SUPERADMIN MANUAL VS. AUTO REFERRAL REWARD CONFIG (platform_settings)
-- ============================================================================

INSERT INTO public.platform_settings (key, value, updated_at)
VALUES (
  'referral_reward_config',
  jsonb_build_object(
    'mode', 'manual',
    'customer_reward_promo_code', '',
    'partner_bonus_days', 14
  ),
  now()
)
ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- 3. REFERRAL MILESTONE RPC (MASKED INVITEE + 3-STAGE PROGRESS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_my_referral_milestones()
RETURNS TABLE (
  id uuid,
  referral_type text,
  status text,
  reward_credit_inr numeric,
  reward_note text,
  invitee_label text,
  has_paid_order boolean,
  is_verified_partner boolean,
  created_at timestamptz,
  qualified_at timestamptz,
  rewarded_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.referral_type,
    r.status,
    COALESCE(r.reward_credit_inr, 0)::numeric AS reward_credit_inr,
    r.reward_note,
    CASE
      WHEN COALESCE(NULLIF(trim(p.full_name), ''), '') <> '' THEN
        split_part(trim(p.full_name), ' ', 1) ||
        CASE
          WHEN position(' ' IN trim(p.full_name)) > 0 THEN
            ' ' || left(split_part(trim(p.full_name), ' ', 2), 1) || '.'
          ELSE ''
        END
      ELSE 'DD oodle Member'
    END AS invitee_label,
    EXISTS (
      SELECT 1
      FROM public.payment_intents pi
      WHERE pi.user_id = r.referred_user_id
        AND pi.status IN ('verified', 'succeeded', 'paid')
    ) AS has_paid_order,
    (
      COALESCE(p.role, '') IN ('owner', 'driver', 'advertiser', 'staff')
      OR (
        to_regclass('public.partner_applications') IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.partner_applications pa
          WHERE pa.user_id = r.referred_user_id
            AND pa.status = 'approved'
        )
      )
    ) AS is_verified_partner,
    r.created_at,
    r.qualified_at,
    r.rewarded_at
  FROM public.referrals r
  LEFT JOIN public.profiles p ON p.id = r.referred_user_id
  WHERE r.referrer_id = v_uid
  ORDER BY r.created_at DESC
  LIMIT 30;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_referral_milestones() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_referral_milestones() TO authenticated, service_role;

-- ============================================================================
-- 4. AUTO-QUALIFY & AUTO-REWARD ENGINE (RESPECTS manual vs auto MODE)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.process_referral_auto_reward(
  p_referred_user_id uuid,
  p_trigger_reason text DEFAULT 'first_paid_order'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg jsonb := '{}'::jsonb;
  v_mode text := 'manual';
  v_promo_code text := '';
  v_bonus_days integer := 0;
  v_default_credit numeric := 50;
  v_ref record;
  v_note text;
  v_notif_title text;
  v_notif_body text;
  v_processed integer := 0;
BEGIN
  IF p_referred_user_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT value INTO v_cfg
  FROM public.platform_settings
  WHERE key = 'referral_reward_config'
  LIMIT 1;

  v_mode := lower(COALESCE(v_cfg->>'mode', 'manual'));
  v_promo_code := upper(trim(COALESCE(v_cfg->>'customer_reward_promo_code', '')));
  v_bonus_days := GREATEST(0, COALESCE((v_cfg->>'partner_bonus_days')::integer, 0));

  SELECT COALESCE((value->>'default_referral_credit_inr')::numeric, 50)
  INTO v_default_credit
  FROM public.platform_settings
  WHERE key = 'onboarding_and_referrals'
  LIMIT 1;

  FOR v_ref IN
    SELECT *
    FROM public.referrals
    WHERE referred_user_id = p_referred_user_id
      AND status IN ('pending', 'qualified')
    ORDER BY created_at ASC
  LOOP
    -- Step A: Always qualify pending referrals when milestone is reached
    IF v_ref.status = 'pending' THEN
      UPDATE public.referrals
      SET
        status = 'qualified',
        qualified_at = COALESCE(qualified_at, now()),
        updated_at = now()
      WHERE id = v_ref.id;
    END IF;

    -- Step B: If Superadmin set mode = 'auto', automatically grant reward + notify
    IF v_mode = 'auto' THEN
      IF p_trigger_reason = 'partner_kyc_approved' AND v_bonus_days > 0 THEN
        v_note := format('Auto-rewarded: +%s bonus plan days (Partner KYC approved)', v_bonus_days);
        v_notif_title := 'Referral Reward Unlocked!';
        v_notif_body := format('Your invited partner was verified! +%s bonus days have been credited to your referral rewards.', v_bonus_days);

        -- Extend referrer's active subscription if present (live columns: expires_at / ends_at)
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'user_subscriptions' AND column_name = 'expires_at'
        ) THEN
          UPDATE public.user_subscriptions
          SET
            expires_at = COALESCE(expires_at, now()) + make_interval(days => v_bonus_days),
            ends_at = CASE
              WHEN ends_at IS NOT NULL THEN ends_at + make_interval(days => v_bonus_days)
              ELSE COALESCE(expires_at, now()) + make_interval(days => v_bonus_days)
            END,
            updated_at = now()
          WHERE user_id = v_ref.referrer_id
            AND status = 'active'
            AND (expires_at IS NOT NULL OR ends_at IS NOT NULL);
        ELSIF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'user_subscriptions' AND column_name = 'ends_at'
        ) THEN
          UPDATE public.user_subscriptions
          SET
            ends_at = COALESCE(ends_at, now()) + make_interval(days => v_bonus_days),
            updated_at = now()
          WHERE user_id = v_ref.referrer_id
            AND status = 'active'
            AND ends_at IS NOT NULL;
        END IF;
      ELSIF v_promo_code <> '' THEN
        v_note := format('Auto-rewarded: Promo code %s (%s)', v_promo_code, p_trigger_reason);
        v_notif_title := 'Referral Reward Unlocked!';
        v_notif_body := format('Your invite completed a qualifying milestone! Use promo code %s on your next DD oodle order.', v_promo_code);
      ELSE
        v_note := format('Auto-rewarded: ₹%s referral credit (%s)', round(v_default_credit), p_trigger_reason);
        v_notif_title := 'Referral Reward Unlocked!';
        v_notif_body := format('Your invite completed a qualifying milestone! ₹%s referral reward has been logged to your account.', round(v_default_credit));
      END IF;

      UPDATE public.referrals
      SET
        status = 'rewarded',
        qualified_at = COALESCE(qualified_at, now()),
        rewarded_at = COALESCE(rewarded_at, now()),
        reward_credit_inr = CASE
          WHEN COALESCE(reward_credit_inr, 0) > 0 THEN reward_credit_inr
          ELSE COALESCE(v_default_credit, 0)
        END,
        reward_note = v_note,
        updated_at = now()
      WHERE id = v_ref.id;

      -- Notify referrer in public.notifications using live columns (best-effort)
      BEGIN
        INSERT INTO public.notifications (
          user_id,
          recipient_id,
          title,
          message,
          type,
          category,
          is_read,
          action_link,
          action_url,
          metadata,
          created_at
        )
        VALUES (
          v_ref.referrer_id,
          v_ref.referrer_id,
          v_notif_title,
          v_notif_body,
          'referral_reward',
          'referrals',
          false,
          '/profile#referrals',
          '/profile#referrals',
          jsonb_build_object(
            'referral_id', v_ref.id,
            'trigger_reason', p_trigger_reason,
            'promo_code', NULLIF(v_promo_code, ''),
            'bonus_days', v_bonus_days
          ),
          now()
        );
      EXCEPTION WHEN others THEN
        -- Do not roll back referral status if notification schema differs
        NULL;
      END;
    END IF;

    v_processed := v_processed + 1;
  END LOOP;

  RETURN v_processed;
END;
$$;

REVOKE ALL ON FUNCTION public.process_referral_auto_reward(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_referral_auto_reward(uuid, text) TO authenticated, service_role;

-- Trigger 4A: On payment_intents verified (First Paid Order milestone)
CREATE OR REPLACE FUNCTION public.trg_fn_referral_on_paid_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('verified', 'succeeded', 'paid')
     AND COALESCE(OLD.status, '') NOT IN ('verified', 'succeeded', 'paid')
     AND NEW.user_id IS NOT NULL THEN
    PERFORM public.process_referral_auto_reward(NEW.user_id, 'first_paid_order');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_referral_on_paid_order ON public.payment_intents;
CREATE TRIGGER trg_referral_on_paid_order
  AFTER UPDATE OF status ON public.payment_intents
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_referral_on_paid_order();

-- Trigger 4B: On partner_applications approved (Verified Partner milestone)
CREATE OR REPLACE FUNCTION public.trg_fn_referral_on_partner_approved()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'approved' AND COALESCE(OLD.status, '') IS DISTINCT FROM 'approved' AND NEW.user_id IS NOT NULL THEN
    PERFORM public.process_referral_auto_reward(NEW.user_id, 'partner_kyc_approved');
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.partner_applications') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_referral_on_partner_approved ON public.partner_applications;
    CREATE TRIGGER trg_referral_on_partner_approved
      AFTER UPDATE OF status ON public.partner_applications
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_fn_referral_on_partner_approved();
  END IF;
END;
$$;

COMMIT;
