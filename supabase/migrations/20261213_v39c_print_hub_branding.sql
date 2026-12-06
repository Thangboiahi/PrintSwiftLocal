-- =============================================================================
-- Migration: 20261213_v39c_print_hub_branding.sql
-- Sprint v39-C (R-14): Rebrand Official Print Hub listing 4fd6e29f-61f5-45ee-ab51-85f688d888ea
--                      from legacy PrintSwift / picsum.photos assets to DD oodle Express Print Hub.
-- 100% Idempotent & Hosted-Supabase Safe.
-- =============================================================================

BEGIN;
SET LOCAL search_path = public, pg_temp;

UPDATE public.listings
SET
  title = 'DD oodle Express Print Hub — Lamka',
  owner_name = 'DD oodle Official',
  short_description = 'Official DD oodle Express Print Hub counter in Lamka for fast A4/A3 B&W and color printing, spiral binding, lamination, and Pick N Drop delivery.',
  description = 'Official DD oodle Express Print Hub — Lamka counter. Upload PDFs or images securely, preview transparent per-page pricing, and collect with your 4-digit Collection OTP or request Pick N Drop doorstep delivery. Uploaded print documents auto-delete 48 hours after completion.',
  cover_image = '/icon.svg',
  gallery_images = '["/icon.svg"]'::jsonb,
  updated_at = now()
WHERE id = '4fd6e29f-61f5-45ee-ab51-85f688d888ea'::uuid;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'listings'
      AND column_name = 'logo_url'
  ) THEN
    EXECUTE $sql$
      UPDATE public.listings
      SET logo_url = '/icon.svg'
      WHERE id = '4fd6e29f-61f5-45ee-ab51-85f688d888ea'::uuid
    $sql$;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'listings'
      AND column_name = 'vertical_summary'
  ) THEN
    EXECUTE $sql$
      UPDATE public.listings
      SET vertical_summary = COALESCE(vertical_summary, '{}'::jsonb) || jsonb_build_object(
        'brand', 'DD oodle',
        'is_official_print_hub', true
      )
      WHERE id = '4fd6e29f-61f5-45ee-ab51-85f688d888ea'::uuid
    $sql$;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'listings'
      AND column_name = 'metadata'
  ) THEN
    EXECUTE $sql$
      UPDATE public.listings
      SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
        'brand', 'DD oodle',
        'official_print_hub', true
      )
      WHERE id = '4fd6e29f-61f5-45ee-ab51-85f688d888ea'::uuid
    $sql$;
  END IF;
END
$$;

UPDATE public.listing_print_profiles
SET
  pickup_instructions = 'Show your 4-digit Collection OTP at the Official DD oodle Print counter, or choose Pick N Drop door delivery.',
  updated_at = now()
WHERE listing_id = '4fd6e29f-61f5-45ee-ab51-85f688d888ea'::uuid;

COMMIT;
