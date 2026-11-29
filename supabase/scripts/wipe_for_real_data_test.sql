-- =============================================================================
-- supabase/scripts/wipe_for_real_data_test.sql
-- Sprint v28b — MANUAL pre-launch wipe for real-data testing.
--
-- !!! NOT A MIGRATION. NEVER placed in supabase/migrations/. Run by hand only. !!!
-- !!! IRREVERSIBLE: take a database backup (Dashboard → Database → Backups)   !!!
-- !!! before running STEP 2.                                                  !!!
--
-- KEEPS
--   * auth.users / public.profiles row of thangboiahi@gmail.com ONLY
--     (re-asserted as role = 'super_admin'; `is_super_admin` is generated from role)
--   * Core configuration tables (hubs, localities, categories, platform/app
--     settings, homepage containers, announcements/banners, FAQs, plans/limits/
--     prices, payment policies, promo codes, translations, Pick N Drop vehicle
--     classes / modes / hub rates)
--   * public.audit_logs (immutable governance trail — see the optional line below)
--   * Extension-owned tables (e.g. PostGIS spatial_ref_sys) are never touched
--
-- WIPES everything else in `public` (users' profiles, listings, products, orders,
-- bookings, vehicles, drivers, bulletins, reviews, enquiries, visits,
-- notifications, messages, staff delegations, hub managers, KYC, payments,
-- ledgers, media metadata, …) in FK-safe order, then every other auth user.
--
-- NOTE: files already uploaded to Storage buckets are NOT deleted by this script
-- (Storage objects must be removed via the Storage API / dashboard).
-- =============================================================================


-- =============================================================================
-- STEP 1 — DRY RUN (read-only). Copy this block into the SQL Editor on its own
-- and run it first to see exactly how many rows every table holds.
-- =============================================================================
/*
SELECT
  t.table_name,
  (xpath(
    '/row/c/text()',
    query_to_xml(format('SELECT count(*) AS c FROM public.%I', t.table_name), false, true, '')
  ))[1]::text::bigint AS row_count
FROM information_schema.tables t
WHERE t.table_schema = 'public'
  AND t.table_type = 'BASE TABLE'
ORDER BY row_count DESC, t.table_name;

SELECT count(*) AS auth_users_total,
       count(*) FILTER (WHERE lower(email) = 'thangboiahi@gmail.com') AS super_admin_present
FROM auth.users;
*/


-- =============================================================================
-- STEP 2 — WIPE (single transaction; any error rolls everything back)
-- =============================================================================
BEGIN;

DO $$
DECLARE
  c_super_email constant text := 'thangboiahi@gmail.com';
  v_super_id uuid;

  -- Configuration tables that survive the wipe (missing ones are ignored)
  v_preserve text[] := ARRAY[
    'service_hubs', 'hub_localities', 'app_localities', 'popular_localities',
    'categories', 'app_categories',
    'platform_settings', 'app_settings',
    'homepage_containers', 'homepage_items',
    'app_announcements', 'app_banners', 'helpbot_faqs',
    'subscription_plans', 'subscription_plan_prices',
    'payment_feature_policies', 'pay_per_pricing_configs', 'promo_codes',
    'vehicle_types', 'hub_vehicle_rates', 'pnd_service_modes',
    'translations',
    'audit_logs',
    'profiles'            -- partially wiped below (only the super admin row is kept)
  ];

  v_wipe text[];
  r record;
  t text;
  v_pass integer;
  v_failed integer;
  v_progress boolean;
  v_rows bigint;
  v_col text;
  v_nullable boolean;
BEGIN
  -- 0. Safety: the super admin must exist, otherwise abort before touching anything
  SELECT id INTO v_super_id FROM auth.users WHERE lower(email) = c_super_email LIMIT 1;
  IF v_super_id IS NULL THEN
    RAISE EXCEPTION 'Abort: % not found in auth.users — nothing was wiped.', c_super_email;
  END IF;

  -- 1. Tables to wipe: every app-owned public base table not preserved, never extension members
  SELECT array_agg(c.relname ORDER BY c.relname)
    INTO v_wipe
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND NOT (c.relname = ANY (v_preserve))
    AND NOT EXISTS (
      SELECT 1 FROM pg_depend d
      WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'
    )
    AND pg_has_role(current_user, c.relowner, 'MEMBER');

  v_wipe := COALESCE(v_wipe, ARRAY[]::text[]);
  RAISE NOTICE 'Wiping % tables: %', cardinality(v_wipe), array_to_string(v_wipe, ', ');

  -- 2. Temporarily disable USER triggers on wiped tables (notification / audit /
  --    summary side-effects). FK constraint triggers stay ON. Re-enabled in step 7.
  CREATE TEMP TABLE _wipe_disabled_triggers (table_name text) ON COMMIT DROP;
  FOREACH t IN ARRAY v_wipe LOOP
    IF EXISTS (
      SELECT 1 FROM pg_trigger tg
      WHERE tg.tgrelid = format('public.%I', t)::regclass
        AND NOT tg.tgisinternal
        AND tg.tgenabled <> 'D'
    ) THEN
      EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', t);
      INSERT INTO _wipe_disabled_triggers VALUES (t);
    END IF;
  END LOOP;

  -- 3. Preserved rows that point at rows being wiped: NULL the reference when the
  --    column is nullable, otherwise drop that preserved row (e.g. a homepage pin
  --    of a deleted listing). References to the super admin are kept.
  FOR r IN
    SELECT
      con.conname,
      src.relname AS src_table,
      tgtn.nspname AS tgt_schema,
      tgt.relname AS tgt_table,
      con.conkey,
      cardinality(con.conkey) AS ncols
    FROM pg_constraint con
    JOIN pg_class src ON src.oid = con.conrelid
    JOIN pg_namespace srcn ON srcn.oid = src.relnamespace
    JOIN pg_class tgt ON tgt.oid = con.confrelid
    JOIN pg_namespace tgtn ON tgtn.oid = tgt.relnamespace
    WHERE con.contype = 'f'
      AND srcn.nspname = 'public'
      AND src.relname = ANY (v_preserve)
      AND (
        (tgtn.nspname = 'public' AND (tgt.relname = ANY (v_wipe) OR tgt.relname = 'profiles'))
        OR (tgtn.nspname = 'auth' AND tgt.relname = 'users')
      )
      AND NOT (src.relname = 'profiles' AND tgtn.nspname = 'auth' AND tgt.relname = 'users')
  LOOP
    IF r.ncols <> 1 THEN
      RAISE NOTICE 'Composite FK %.% → %.% left to its ON DELETE action',
        r.src_table, r.conname, r.tgt_schema, r.tgt_table;
      CONTINUE;
    END IF;

    SELECT a.attname, NOT a.attnotnull
      INTO v_col, v_nullable
    FROM pg_attribute a
    WHERE a.attrelid = format('public.%I', r.src_table)::regclass
      AND a.attnum = r.conkey[1];

    IF r.tgt_table IN ('profiles', 'users') THEN
      IF v_nullable THEN
        EXECUTE format(
          'UPDATE public.%I SET %I = NULL WHERE %I IS NOT NULL AND %I <> $1',
          r.src_table, v_col, v_col, v_col
        ) USING v_super_id;
      ELSE
        EXECUTE format('DELETE FROM public.%I WHERE %I <> $1', r.src_table, v_col) USING v_super_id;
      END IF;
    ELSE
      IF v_nullable THEN
        EXECUTE format('UPDATE public.%I SET %I = NULL WHERE %I IS NOT NULL', r.src_table, v_col, v_col);
      ELSE
        EXECUTE format('DELETE FROM public.%I WHERE %I IS NOT NULL', r.src_table, v_col);
      END IF;
    END IF;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows > 0 THEN
      RAISE NOTICE 'Detached % preserved row(s) in %.% (→ %)', v_rows, r.src_table, v_col, r.tgt_table;
    END IF;
  END LOOP;

  -- 4. FK-safe delete passes: a table whose rows are still referenced fails with
  --    foreign_key_violation (only that table's subtransaction rolls back) and is
  --    retried in the next pass after its children are gone.
  FOR v_pass IN 1..40 LOOP
    v_failed := 0;
    v_progress := false;

    FOREACH t IN ARRAY v_wipe LOOP
      BEGIN
        EXECUTE format('DELETE FROM public.%I', t);
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows > 0 THEN v_progress := true; END IF;
      EXCEPTION WHEN foreign_key_violation THEN
        v_failed := v_failed + 1;
      END;
    END LOOP;

    -- Every profile except the super admin
    BEGIN
      DELETE FROM public.profiles WHERE id <> v_super_id;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN v_progress := true; END IF;
    EXCEPTION WHEN foreign_key_violation THEN
      v_failed := v_failed + 1;
    END;

    EXIT WHEN v_failed = 0;
    IF NOT v_progress THEN
      RAISE EXCEPTION 'Wipe stuck after pass %: % table(s) still blocked by foreign keys. Nothing was committed.', v_pass, v_failed;
    END IF;
  END LOOP;

  IF v_failed > 0 THEN
    RAISE EXCEPTION 'Wipe did not converge in 40 passes. Nothing was committed.';
  END IF;

  -- 5. Every other auth user (cascades to auth.identities / sessions / tokens).
  --    Older Storage schemas keep an `owner` FK to auth.users: detach it first.
  BEGIN
    EXECUTE 'UPDATE storage.objects SET owner = NULL WHERE owner IS NOT NULL AND owner <> $1'
      USING v_super_id;
  EXCEPTION WHEN undefined_column OR undefined_table OR insufficient_privilege THEN
    NULL;
  END;
  DELETE FROM auth.users WHERE id <> v_super_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RAISE NOTICE 'Deleted % auth user(s).', v_rows;

  -- 6. Re-assert the single super admin (governance triggers allow trusted SQL-editor sessions)
  INSERT INTO public.profiles (id, email, role)
  SELECT v_super_id, c_super_email, 'super_admin'
  WHERE NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_super_id);
  UPDATE public.profiles
  SET role = 'super_admin'
  WHERE id = v_super_id AND role IS DISTINCT FROM 'super_admin';

  -- 7. Re-enable exactly the triggers disabled in step 2
  FOR r IN SELECT table_name FROM _wipe_disabled_triggers LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', r.table_name);
  END LOOP;

  -- Optional (OFF by default): also clear the immutable audit trail. Requires
  -- disabling `trg_audit_logs_immutable` first; left commented on purpose.
  -- ALTER TABLE public.audit_logs DISABLE TRIGGER trg_audit_logs_immutable;
  -- DELETE FROM public.audit_logs;
  -- ALTER TABLE public.audit_logs ENABLE TRIGGER trg_audit_logs_immutable;
END;
$$;

COMMIT;


-- =============================================================================
-- STEP 3 — VERIFY (read-only; safe to re-run any time)
-- =============================================================================

-- 3A. The super admin is intact (expect exactly 1 row: super_admin / true)
SELECT u.id, u.email, p.role, p.is_super_admin
FROM auth.users u
JOIN public.profiles p ON p.id = u.id;

-- 3B. Remaining rows outside the preserved configuration (expect 0 rows returned)
SELECT
  t.table_name,
  (xpath(
    '/row/c/text()',
    query_to_xml(format('SELECT count(*) AS c FROM public.%I', t.table_name), false, true, '')
  ))[1]::text::bigint AS row_count
FROM information_schema.tables t
WHERE t.table_schema = 'public'
  AND t.table_type = 'BASE TABLE'
  AND t.table_name NOT IN (
    'service_hubs', 'hub_localities', 'app_localities', 'popular_localities',
    'categories', 'app_categories', 'platform_settings', 'app_settings',
    'homepage_containers', 'homepage_items', 'app_announcements', 'app_banners',
    'helpbot_faqs', 'subscription_plans', 'subscription_plan_prices',
    'payment_feature_policies', 'pay_per_pricing_configs', 'promo_codes',
    'vehicle_types', 'hub_vehicle_rates', 'pnd_service_modes', 'translations',
    'audit_logs', 'profiles', 'spatial_ref_sys'
  )
  AND (xpath(
    '/row/c/text()',
    query_to_xml(format('SELECT count(*) AS c FROM public.%I', t.table_name), false, true, '')
  ))[1]::text::bigint > 0
ORDER BY t.table_name;

-- 3C. Headline totals (expect auth_users = 1, profiles = 1)
SELECT
  (SELECT count(*) FROM auth.users) AS auth_users,
  (SELECT count(*) FROM public.profiles) AS profiles;
