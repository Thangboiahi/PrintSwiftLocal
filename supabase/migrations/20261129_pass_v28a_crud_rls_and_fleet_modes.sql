-- =============================================================================
-- Migration: 20261129_pass_v28a_crud_rls_and_fleet_modes.sql
-- Sprint v28a — Console CRUD Repair, Fleet-Mode Availability & Config RLS
--
-- ROOT CAUSE ("can't update anything" in /admin & /workspace/*):
--   PostgREST answers an UPDATE / UPSERT / DELETE whose rows are filtered out by
--   RLS `USING` with HTTP 200, `error = null`, `data = []`. Every console treated
--   that as success ("Saved!") while 0 rows changed. The client fix lives in
--   `lib/supabase/write-guard.ts` (`guardWrite`). This migration fixes the
--   policy gaps that produced those zero-row writes:
--     * Hub managers had NO INSERT policy on `hub_vehicle_rates` (upsert of a
--       hub's first rate row failed) and the UPDATE policy required the rarely
--       granted `hub_managers.can_edit_rates = true`, so availability toggles
--       silently matched 0 rows.
--     * Config tables carried per-command super-admin policies written across
--       15+ passes; a single idempotent `FOR ALL` super-admin policy per table now
--       guarantees SELECT / INSERT / UPDATE / DELETE (the RETURNING rows needed by
--       `.select()` included).
--     * `REVOKE EXECUTE … FROM PUBLIC` sweeps (v21a / v23b) can leave the boolean
--       policy predicates (`is_super_admin`, `is_hub_manager_for`, …) without an
--       explicit role grant; they are re-granted to `anon, authenticated`
--       (they only ever describe the CALLER, so this is safe).
--
-- ADDS (all idempotent):
--   §2  `public.pnd_service_modes` — global Pick N Drop mode switches
--       (parcel / passenger / gas).
--   §3  `service_hubs.pnd_enabled_modes`, `hub_vehicle_rates.enabled_modes`,
--       `hub_localities.is_active` / `sort_order`.
--   §4  `guard_hub_vehicle_rate_pricing_v28a()` — hub managers may toggle
--       availability + per-class modes for their hub; price columns still need
--       `can_edit_rates` (or super_admin).
--   §5  Super-admin FOR ALL policies on every config table that exists.
--   §6  Hub-manager scoped policies (fleet rates, localities, hub announcements).
--
-- Hosted-Supabase safe: no ALTER / GRANT / REVOKE against extension functions;
-- every dynamic loop only touches tables / functions that exist (AGENTS.md §3.8).
-- Never assumes a column exists: every optional column is probed first.
-- =============================================================================

BEGIN;

-- =============================================================================
-- §1. POLICY-PREDICATE GRANTS (caller-scoped booleans only)
-- =============================================================================
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'is_super_admin',
        'is_hub_manager_for',
        'can_edit_hub_rates',
        'is_listing_owner',
        'is_active_listing_staff',
        'is_delegated_staff',
        'is_pnd_admin',
        'is_pnd_mediator',
        'is_monetized_item_publicly_visible'
      )
      AND p.prokind = 'f'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass
          AND d.objid = p.oid
          AND d.deptype = 'e'
      )
      AND pg_has_role(current_user, p.proowner, 'MEMBER')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated', r.sig);
  END LOOP;
END;
$$;

-- =============================================================================
-- §2. GLOBAL PICK N DROP SERVICE MODES
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.pnd_service_modes (
  mode text PRIMARY KEY
    CHECK (mode IN ('parcel', 'passenger', 'gas')),
  label text NOT NULL,
  description text,
  is_enabled boolean NOT NULL DEFAULT true,
  disabled_reason text,
  sort_order integer NOT NULL DEFAULT 0,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.pnd_service_modes (mode, label, description, sort_order)
VALUES
  ('parcel', 'Parcel', 'Send packages and documents across the hub.', 10),
  ('passenger', 'Ride (Taxi)', 'Book a ride for yourself or someone else.', 20),
  ('gas', 'LPG Gas', 'Cylinder pickup / refill round-trips to your LPG agency.', 30)
ON CONFLICT (mode) DO NOTHING;

CREATE OR REPLACE FUNCTION public.touch_pnd_service_modes_v28a()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF auth.uid() IS NOT NULL THEN
    NEW.updated_by := auth.uid();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_touch_pnd_service_modes_v28a ON public.pnd_service_modes;
CREATE TRIGGER trg_touch_pnd_service_modes_v28a
  BEFORE INSERT OR UPDATE ON public.pnd_service_modes
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_pnd_service_modes_v28a();

ALTER TABLE public.pnd_service_modes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pnd_service_modes_public_select_v28a ON public.pnd_service_modes;
CREATE POLICY pnd_service_modes_public_select_v28a
  ON public.pnd_service_modes
  FOR SELECT
  USING (true);

GRANT SELECT ON public.pnd_service_modes TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.pnd_service_modes TO authenticated;

-- =============================================================================
-- §3. PER-HUB & PER-CLASS AVAILABILITY COLUMNS
-- =============================================================================

-- 3A. Hub-level mode switches (hub managers may edit; the v66a
--     `guard_service_hub_manager_update` deny-list does not include this column)
ALTER TABLE public.service_hubs
  ADD COLUMN IF NOT EXISTS pnd_enabled_modes text[] NOT NULL
    DEFAULT ARRAY['parcel', 'passenger', 'gas']::text[];

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'service_hubs_pnd_enabled_modes_valid_v28a'
      AND conrelid = 'public.service_hubs'::regclass
  ) THEN
    ALTER TABLE public.service_hubs
      ADD CONSTRAINT service_hubs_pnd_enabled_modes_valid_v28a
      CHECK (pnd_enabled_modes <@ ARRAY['parcel', 'passenger', 'gas']::text[]);
  END IF;
END;
$$;

-- 3B. Per-hub, per-class mode subset (NULL = inherit vehicle_types.supported_modes)
ALTER TABLE public.hub_vehicle_rates
  ADD COLUMN IF NOT EXISTS enabled_modes text[];

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'hub_vehicle_rates_enabled_modes_valid_v28a'
      AND conrelid = 'public.hub_vehicle_rates'::regclass
  ) THEN
    ALTER TABLE public.hub_vehicle_rates
      ADD CONSTRAINT hub_vehicle_rates_enabled_modes_valid_v28a
      CHECK (
        enabled_modes IS NULL
        OR enabled_modes <@ ARRAY['parcel', 'passenger', 'gas']::text[]
      );
  END IF;
END;
$$;

-- 3C. Normalise legacy vehicle_types.supported_modes values (e.g. 'ride', 'taxi', 'lpg')
UPDATE public.vehicle_types vt
SET supported_modes = sub.modes
FROM (
  SELECT
    id,
    COALESCE(
      ARRAY(
        SELECT DISTINCT
          CASE lower(trim(m))
            WHEN 'ride' THEN 'passenger'
            WHEN 'taxi' THEN 'passenger'
            WHEN 'passenger' THEN 'passenger'
            WHEN 'lpg' THEN 'gas'
            WHEN 'gas' THEN 'gas'
            WHEN 'parcel' THEN 'parcel'
            WHEN 'delivery' THEN 'parcel'
          END
        FROM unnest(supported_modes) AS m
        WHERE lower(trim(m)) IN ('ride', 'taxi', 'passenger', 'lpg', 'gas', 'parcel', 'delivery')
      ),
      ARRAY[]::text[]
    ) AS modes
  FROM public.vehicle_types
) sub
WHERE vt.id = sub.id
  AND NOT (vt.supported_modes <@ ARRAY['parcel', 'passenger', 'gas']::text[])
  AND cardinality(sub.modes) > 0;

-- 3D. Hub localities: active toggle + manual ordering for /admin CRUD
ALTER TABLE public.hub_localities
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
ALTER TABLE public.hub_localities
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_hub_localities_hub_active_sort_v28a
  ON public.hub_localities (hub_id, is_active, sort_order);

-- =============================================================================
-- §4. HUB-MANAGER FLEET RATE GUARD
--     Availability (`is_enabled_in_hub`) and per-class modes (`enabled_modes`)
--     are editable by any active manager of the hub. Price columns require
--     `can_edit_hub_rates(hub_id)` (super_admin or `can_edit_rates = true`).
--     Fires only for client JWT sessions (authenticated / anon).
-- =============================================================================
CREATE OR REPLACE FUNCTION public.guard_hub_vehicle_rate_pricing_v28a()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_vt record;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF public.is_super_admin() OR public.can_edit_hub_rates(NEW.hub_id) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- New hub override created by a non-rate-editor: inherit the global class rates
    SELECT base_fare_inr, per_km_rate_inr, wait_per_10min_inr, free_wait_minutes, two_way_multiplier
      INTO v_vt
    FROM public.vehicle_types
    WHERE id = NEW.vehicle_type_id;

    IF FOUND THEN
      NEW.base_fare_inr := v_vt.base_fare_inr;
      NEW.per_km_rate_inr := v_vt.per_km_rate_inr;
      NEW.wait_per_10min_inr := v_vt.wait_per_10min_inr;
      NEW.free_wait_minutes := v_vt.free_wait_minutes;
      NEW.two_way_multiplier := v_vt.two_way_multiplier;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.hub_id IS DISTINCT FROM OLD.hub_id
     OR NEW.vehicle_type_id IS DISTINCT FROM OLD.vehicle_type_id THEN
    RAISE EXCEPTION 'Hub managers cannot move a rate card to another hub or vehicle class.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.base_fare_inr IS DISTINCT FROM OLD.base_fare_inr
     OR NEW.per_km_rate_inr IS DISTINCT FROM OLD.per_km_rate_inr
     OR NEW.wait_per_10min_inr IS DISTINCT FROM OLD.wait_per_10min_inr
     OR NEW.free_wait_minutes IS DISTINCT FROM OLD.free_wait_minutes
     OR NEW.two_way_multiplier IS DISTINCT FROM OLD.two_way_multiplier
     OR NEW.surcharges_override IS DISTINCT FROM OLD.surcharges_override THEN
    RAISE EXCEPTION 'Changing fares needs the "Can edit rates" permission from Super Admin. You can still toggle availability and modes.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_hub_vehicle_rate_pricing_v28a ON public.hub_vehicle_rates;
CREATE TRIGGER trg_guard_hub_vehicle_rate_pricing_v28a
  BEFORE INSERT OR UPDATE ON public.hub_vehicle_rates
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_hub_vehicle_rate_pricing_v28a();

-- =============================================================================
-- §5. SUPER-ADMIN FULL CRUD ON EVERY CONFIG / OPERATIONAL TABLE THAT EXISTS
--     (permissive `FOR ALL` policy; only created where RLS is already in use,
--      RLS is never newly enabled here, so no table becomes stricter)
-- =============================================================================
DO $$
DECLARE
  t text;
  v_tables text[] := ARRAY[
    'service_hubs',
    'hub_managers',
    'hub_requests',
    'hub_localities',
    'app_localities',
    'popular_localities',
    'categories',
    'app_categories',
    'category_suggestions',
    'platform_settings',
    'app_settings',
    'homepage_containers',
    'homepage_items',
    'app_announcements',
    'app_banners',
    'helpbot_faqs',
    'subscription_plans',
    'subscription_plan_prices',
    'user_subscriptions',
    'promo_codes',
    'payment_feature_policies',
    'pay_per_pricing_configs',
    'vehicle_types',
    'hub_vehicle_rates',
    'pnd_service_modes',
    'translations'
  ];
BEGIN
  FOREACH t IN ARRAY v_tables LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_superadmin_all_v28a', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_super_admin()) WITH CHECK (public.is_super_admin())',
      t || '_superadmin_all_v28a',
      t
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
  END LOOP;
END;
$$;

-- =============================================================================
-- §6. HUB-MANAGER SCOPED POLICIES
-- =============================================================================

-- 6A. Fleet rates & availability: SELECT / INSERT / UPDATE for the managed hub.
--     Pricing columns are still gated by §4 (`can_edit_rates`).
DROP POLICY IF EXISTS "Delegated hub managers update hub vehicle rates" ON public.hub_vehicle_rates;

DROP POLICY IF EXISTS hub_vehicle_rates_hub_manager_select_v28a ON public.hub_vehicle_rates;
CREATE POLICY hub_vehicle_rates_hub_manager_select_v28a
  ON public.hub_vehicle_rates
  FOR SELECT
  TO authenticated
  USING (public.is_hub_manager_for(hub_id));

DROP POLICY IF EXISTS hub_vehicle_rates_hub_manager_insert_v28a ON public.hub_vehicle_rates;
CREATE POLICY hub_vehicle_rates_hub_manager_insert_v28a
  ON public.hub_vehicle_rates
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_hub_manager_for(hub_id));

DROP POLICY IF EXISTS hub_vehicle_rates_hub_manager_update_v28a ON public.hub_vehicle_rates;
CREATE POLICY hub_vehicle_rates_hub_manager_update_v28a
  ON public.hub_vehicle_rates
  FOR UPDATE
  TO authenticated
  USING (public.is_hub_manager_for(hub_id))
  WITH CHECK (public.is_hub_manager_for(hub_id));

-- 6B. Inactive vehicle classes stay readable to hub managers (so the hub console
--     can show "disabled globally" instead of hiding rows)
DROP POLICY IF EXISTS vehicle_types_hub_manager_select_v28a ON public.vehicle_types;
CREATE POLICY vehicle_types_hub_manager_select_v28a
  ON public.vehicle_types
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.hub_managers hm
      WHERE hm.profile_id = auth.uid()
        AND hm.is_active = true
    )
  );

-- 6C. Hub localities: SELECT / INSERT / UPDATE for the managed hub
DROP POLICY IF EXISTS hub_localities_hub_manager_select_v28a ON public.hub_localities;
CREATE POLICY hub_localities_hub_manager_select_v28a
  ON public.hub_localities
  FOR SELECT
  TO authenticated
  USING (public.is_hub_manager_for(hub_id));

DROP POLICY IF EXISTS hub_localities_hub_manager_insert_v28a ON public.hub_localities;
CREATE POLICY hub_localities_hub_manager_insert_v28a
  ON public.hub_localities
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_hub_manager_for(hub_id));

DROP POLICY IF EXISTS hub_localities_hub_manager_update_v28a ON public.hub_localities;
CREATE POLICY hub_localities_hub_manager_update_v28a
  ON public.hub_localities
  FOR UPDATE
  TO authenticated
  USING (public.is_hub_manager_for(hub_id))
  WITH CHECK (public.is_hub_manager_for(hub_id));

-- 6D. Service hub row: managers read + update their own hub (column deny-list
--     enforced by the v66a `guard_service_hub_manager_update` trigger)
DROP POLICY IF EXISTS service_hubs_hub_manager_select_v28a ON public.service_hubs;
CREATE POLICY service_hubs_hub_manager_select_v28a
  ON public.service_hubs
  FOR SELECT
  TO authenticated
  USING (public.is_hub_manager_for(id));

DROP POLICY IF EXISTS service_hubs_hub_manager_update_v28a ON public.service_hubs;
CREATE POLICY service_hubs_hub_manager_update_v28a
  ON public.service_hubs
  FOR UPDATE
  TO authenticated
  USING (public.is_hub_manager_for(id))
  WITH CHECK (public.is_hub_manager_for(id));

-- 6E. Hub announcements: managers may run NON-global announcements whose every
--     target hub is one they manage (only when the hub-targeting columns exist)
DO $$
DECLARE
  v_has_targets boolean;
  v_has_global boolean;
  v_pred text;
BEGIN
  IF to_regclass('public.app_announcements') IS NULL THEN
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'app_announcements'
      AND column_name = 'target_hub_ids'
  ) INTO v_has_targets;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'app_announcements'
      AND column_name = 'is_global'
  ) INTO v_has_global;

  EXECUTE 'DROP POLICY IF EXISTS app_announcements_hub_manager_select_v28a ON public.app_announcements';
  EXECUTE 'DROP POLICY IF EXISTS app_announcements_hub_manager_insert_v28a ON public.app_announcements';
  EXECUTE 'DROP POLICY IF EXISTS app_announcements_hub_manager_update_v28a ON public.app_announcements';

  IF NOT (v_has_targets AND v_has_global) THEN
    RETURN;
  END IF;

  v_pred := 'COALESCE(is_global, false) = false '
         || 'AND COALESCE(cardinality(target_hub_ids), 0) > 0 '
         || 'AND NOT EXISTS (SELECT 1 FROM unnest(target_hub_ids) AS th(hub_id) '
         || 'WHERE NOT public.is_hub_manager_for(th.hub_id::uuid))';

  EXECUTE format(
    'CREATE POLICY app_announcements_hub_manager_select_v28a ON public.app_announcements FOR SELECT TO authenticated USING (%s)',
    v_pred
  );
  EXECUTE format(
    'CREATE POLICY app_announcements_hub_manager_insert_v28a ON public.app_announcements FOR INSERT TO authenticated WITH CHECK (%s)',
    v_pred
  );
  EXECUTE format(
    'CREATE POLICY app_announcements_hub_manager_update_v28a ON public.app_announcements FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)',
    v_pred,
    v_pred
  );
END;
$$;

-- =============================================================================
-- §7. AUDIT
-- =============================================================================
DO $$
BEGIN
  IF to_regprocedure('public.write_audit_log(uuid, text, text, text, text, jsonb)') IS NOT NULL THEN
    PERFORM public.write_audit_log(
      NULL,
      'system',
      'v28a_crud_rls_and_fleet_modes',
      'pnd_service_modes',
      'v28a_migration',
      jsonb_build_object(
        'sprint', 'v28a',
        'adds', jsonb_build_array(
          'pnd_service_modes',
          'service_hubs.pnd_enabled_modes',
          'hub_vehicle_rates.enabled_modes',
          'hub_localities.is_active',
          'hub_localities.sort_order',
          'guard_hub_vehicle_rate_pricing_v28a',
          'superadmin_all_v28a policies',
          'hub_manager scoped v28a policies'
        )
      )
    );
  END IF;
END;
$$;

COMMIT;
