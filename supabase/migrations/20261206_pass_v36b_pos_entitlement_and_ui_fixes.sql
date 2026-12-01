-- ============================================================================
-- Sprint v36b: POS Entitlement & UI Fixes
-- Migration: 20261206_pass_v36b_pos_entitlement_and_ui_fixes.sql
-- ============================================================================

BEGIN;

-- 1. Add can_use_pos boolean NOT NULL DEFAULT false to public.subscription_plans
ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS can_use_pos boolean NOT NULL DEFAULT false;

-- 2. Backfill paid merchant/pro/all-in-one plans cleanly (keeping default free plans false)
UPDATE public.subscription_plans
SET can_use_pos = true
WHERE COALESCE(is_default_free, false) = false
  AND COALESCE(is_addon, false) = false
  AND COALESCE(price_inr, 0) > 0;

UPDATE public.subscription_plans
SET can_use_pos = false
WHERE COALESCE(is_default_free, false) = true;

-- 3. Re-apply column-level SELECT grant on public.subscription_plans (all columns except target_user_ids)
DO $$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(c.column_name), ', ' ORDER BY c.ordinal_position)
    INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.table_name = 'subscription_plans'
    AND c.column_name <> 'target_user_ids';

  IF v_cols IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (%s) ON public.subscription_plans TO anon, authenticated', v_cols);
  END IF;
END $$;

-- 4. Refresh superadmin_list_subscription_plans() so its composite return type includes can_use_pos
CREATE OR REPLACE FUNCTION public.superadmin_list_subscription_plans()
RETURNS SETOF public.subscription_plans
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(auth.jwt() ->> 'role', '') <> 'service_role'
     AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only super_admin can list full subscription plan rows.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT *
  FROM public.subscription_plans
  ORDER BY sort_order ASC NULLS LAST, price_inr ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.superadmin_list_subscription_plans() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.superadmin_list_subscription_plans() FROM anon;
GRANT EXECUTE ON FUNCTION public.superadmin_list_subscription_plans() TO authenticated, service_role;

-- 5. Audit Log Entry
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'write_audit_log'
  ) THEN
    PERFORM public.write_audit_log(
      'system_migration',
      'v36b_pos_entitlement_and_ui_fixes',
      'Applied Sprint v36b: Added can_use_pos to subscription_plans, backfilled active paid plans, updated grants, and refreshed superadmin_list_subscription_plans().',
      'subscription_plans',
      jsonb_build_object(
        'sprint', 'v36b',
        'migration', '20261206_pass_v36b_pos_entitlement_and_ui_fixes.sql'
      )
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    NULL;
END $$;

COMMIT;
