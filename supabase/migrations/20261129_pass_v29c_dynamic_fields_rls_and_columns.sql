-- =============================================================================
-- Sprint v29c — Dynamic Field Definitions Columns & Super-Admin RLS Parity
-- Idempotent, safe for repeated execution on hosted Supabase.
-- =============================================================================
BEGIN;

ALTER TABLE IF EXISTS public.dynamic_field_definitions
  ADD COLUMN IF NOT EXISTS category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS placeholder text,
  ADD COLUMN IF NOT EXISTS help_text text,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_dynamic_field_defs_category_sort
  ON public.dynamic_field_definitions (category, sort_order, created_at);

CREATE INDEX IF NOT EXISTS idx_dynamic_field_defs_category_id_sort
  ON public.dynamic_field_definitions (category_id, sort_order)
  WHERE category_id IS NOT NULL;

-- Ensure public readers see active/visible fields and Super-Admins have full CRUD
DO $$
BEGIN
  IF to_regclass('public.dynamic_field_definitions') IS NOT NULL THEN
    ALTER TABLE public.dynamic_field_definitions ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS dynamic_field_definitions_superadmin_all_v29c
      ON public.dynamic_field_definitions;
    CREATE POLICY dynamic_field_definitions_superadmin_all_v29c
      ON public.dynamic_field_definitions
      FOR ALL
      TO authenticated
      USING (public.is_super_admin())
      WITH CHECK (public.is_super_admin());

    GRANT SELECT, INSERT, UPDATE, DELETE
      ON public.dynamic_field_definitions TO authenticated;
    GRANT SELECT
      ON public.dynamic_field_definitions TO anon;
  END IF;
END;
$$;

COMMIT;
