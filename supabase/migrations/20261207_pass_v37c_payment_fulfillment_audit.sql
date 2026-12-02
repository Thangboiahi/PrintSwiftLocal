-- ============================================================================
-- Migration #82 (Pass v37c): Payment Intent Rejection RPC & Audit Trail
-- ============================================================================
-- 1. public.reject_payment_intent(p_intent_id uuid, p_reason text)
--    SECURITY DEFINER RPC for Superadmin or authorized Hub Manager to reject
--    a pending manual UPI payment_intent cleanly, cancel linked pending
--    user_subscriptions if applicable, and notify the customer.
-- 2. public.audit_payment_intents_v37c() + trg_audit_payment_intents_v37c
--    Appends structured immutable audit_logs rows whenever payment_intents.status
--    transitions (e.g. awaiting_payment -> pending_manual -> succeeded/rejected).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.reject_payment_intent(
  p_intent_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_is_service boolean := (current_setting('role', true) = 'service_role');
  v_intent public.payment_intents%ROWTYPE;
  v_clean_reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
BEGIN
  IF p_intent_id IS NULL THEN
    RAISE EXCEPTION 'Payment intent ID is required.' USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_intent
  FROM public.payment_intents
  WHERE id = p_intent_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment intent not found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_is_service
     AND NOT public.is_super_admin()
     AND NOT public.can_confirm_hub_payment(v_intent.hub_id) THEN
    RAISE EXCEPTION 'Forbidden: Only Super Admin or delegated Hub Manager may reject payment intents.'
      USING ERRCODE = '42501';
  END IF;

  IF v_intent.status IN ('succeeded', 'refunded') THEN
    RAISE EXCEPTION 'Cannot reject a payment intent that is already %.', v_intent.status
      USING ERRCODE = 'P0001';
  END IF;

  IF v_intent.status = 'rejected' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_rejected', true,
      'intent_id', v_intent.id,
      'payment_intent', to_jsonb(v_intent)
    );
  END IF;

  UPDATE public.payment_intents
  SET
    status = 'rejected',
    verified_by = COALESCE(v_caller_uid, verified_by),
    refund_notes = COALESCE(v_clean_reason, refund_notes, 'Rejected during manual UPI verification.'),
    updated_at = now()
  WHERE id = p_intent_id
  RETURNING * INTO v_intent;

  IF v_intent.purpose IN (
    'bulletin_subscription',
    'catalogue_pro_subscription',
    'restaurant_pro_subscription',
    'print_pro_subscription',
    'booking_pro_subscription',
    'stay_pro_subscription',
    'agent_pro_subscription'
  ) AND v_intent.reference_id IS NOT NULL THEN
    UPDATE public.user_subscriptions
    SET
      status = 'cancelled',
      admin_notes = COALESCE(v_clean_reason, admin_notes, 'Payment verification rejected.'),
      verified_by = COALESCE(v_caller_uid, verified_by)
    WHERE id = v_intent.reference_id
      AND status IN ('pending', 'pending_payment');
  END IF;

  IF v_intent.user_id IS NOT NULL THEN
    PERFORM public.emit_notification(
      v_intent.user_id,
      'Payment Verification Update',
      'Your UPI payment (' || v_intent.intent_code || ') could not be verified' ||
        CASE WHEN v_clean_reason IS NOT NULL THEN ': ' || v_clean_reason ELSE '. Please check your UTR reference and try again.' END,
      'payment_rejected',
      '/profile?tab=payments',
      jsonb_build_object(
        'intent_id', v_intent.id,
        'intent_code', v_intent.intent_code,
        'purpose', v_intent.purpose,
        'reason', v_clean_reason
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'already_rejected', false,
    'intent_id', v_intent.id,
    'payment_intent', to_jsonb(v_intent)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.reject_payment_intent(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reject_payment_intent(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.audit_payment_intents_v37c()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id uuid := COALESCE(auth.uid(), NEW.verified_by, NEW.user_id);
  v_actor_name text;
  v_actor_role text;
  v_action text;
  v_workspace text;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  v_action := 'payment_intent.status_' || lower(COALESCE(NEW.status, 'updated'));
  v_workspace := CASE
    WHEN public.is_super_admin() THEN 'superadmin'
    ELSE 'payments'
  END;

  SELECT
    COALESCE(NULLIF(trim(full_name), ''), NULLIF(trim(name), ''), NULLIF(trim(email), '')),
    COALESCE(NULLIF(trim(role), ''), 'visitor')
  INTO v_actor_name, v_actor_role
  FROM public.profiles
  WHERE id = v_actor_id
  LIMIT 1;

  IF v_actor_role IS NULL THEN
    v_actor_role := CASE WHEN public.is_super_admin() THEN 'super_admin' ELSE 'system' END;
  END IF;

  INSERT INTO public.audit_logs (
    timestamp,
    actor_id,
    actor_name,
    actor_role,
    workspace,
    action,
    target_id,
    target_name,
    details,
    target_table,
    metadata,
    created_at,
    hub_id
  )
  VALUES (
    now(),
    v_actor_id,
    COALESCE(v_actor_name, 'DD oodle System'),
    v_actor_role,
    v_workspace,
    v_action,
    NEW.id::text,
    COALESCE(NEW.intent_code, NEW.purpose),
    'Payment intent ' || COALESCE(NEW.intent_code, NEW.id::text) || ' transitioned ' || COALESCE(OLD.status, 'none') || ' -> ' || COALESCE(NEW.status, 'unknown'),
    'payment_intents',
    jsonb_build_object(
      'intent_code', NEW.intent_code,
      'purpose', NEW.purpose,
      'amount_inr', NEW.amount_inr,
      'upi_utr_ref', NEW.upi_utr_ref,
      'reference_id', NEW.reference_id,
      'previous_status', OLD.status,
      'new_status', NEW.status,
      'provider', NEW.provider
    ),
    now(),
    NEW.hub_id
  );

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE TRIGGER trg_audit_payment_intents_v37c
AFTER UPDATE OF status ON public.payment_intents
FOR EACH ROW
EXECUTE FUNCTION public.audit_payment_intents_v37c();


DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_subscriptions'
      AND policyname = 'user_subscriptions_select_delegated_staff_v37c'
  ) THEN
    CREATE POLICY user_subscriptions_select_delegated_staff_v37c
      ON public.user_subscriptions
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.staff_delegations sd
          JOIN public.listings l ON l.id = sd.listing_id
          WHERE sd.staff_id = (SELECT auth.uid())
            AND sd.status = 'active'
            AND l.owner_id = user_subscriptions.user_id
        )
      );
  END IF;
END $$;
