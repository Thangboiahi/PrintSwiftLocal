-- =============================================================================
-- Migration: 20261205_pass_ops_official_manual_subs.sql
-- Purpose:
--   1. Add optional first-party Official Asset taxonomy (`official_asset_type`)
--      and multi-hub attachment (`attached_hub_ids`) columns on `public.listings`.
--   2. Strictly synchronize `is_official_printswift` and `is_first_party_printswift`
--      on `public.listing_print_profiles` (backfill + BEFORE trigger) so the
--      Superadmin Official tab and Print Hub manager never contradict each other.
--   3. Backfill `listings.official_asset_type = 'official_print_hub'` for any
--      existing designated official print hub listing.
-- Idempotent & hosted-Supabase safe (never touches extension-owned functions).
-- =============================================================================

BEGIN;

-- 1. First-party Official Asset columns on public.listings
ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS official_asset_type text NULL,
  ADD COLUMN IF NOT EXISTS attached_hub_ids uuid[] NOT NULL DEFAULT '{}'::uuid[];

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'listings_official_asset_type_check'
      AND conrelid = 'public.listings'::regclass
  ) THEN
    ALTER TABLE public.listings
      ADD CONSTRAINT listings_official_asset_type_check
      CHECK (
        official_asset_type IS NULL
        OR official_asset_type IN (
          'head_office',
          'official_print_hub',
          'official_real_estate',
          'official_service_desk'
        )
      );
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_listings_official_asset_type
  ON public.listings (official_asset_type)
  WHERE official_asset_type IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_listings_attached_hub_ids_gin
  ON public.listings USING GIN (attached_hub_ids);

-- 2. Sync is_official_printswift <-> is_first_party_printswift on listing_print_profiles
DO $$
DECLARE
  v_has_official boolean;
  v_has_first_party boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'listing_print_profiles'
      AND column_name = 'is_official_printswift'
  ) INTO v_has_official;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'listing_print_profiles'
      AND column_name = 'is_first_party_printswift'
  ) INTO v_has_first_party;

  IF v_has_official AND v_has_first_party THEN
    UPDATE public.listing_print_profiles
    SET
      is_official_printswift = true,
      is_first_party_printswift = true
    WHERE is_official_printswift = true
       OR is_first_party_printswift = true;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_official_printswift_flags()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.is_official_printswift, false) OR COALESCE(NEW.is_first_party_printswift, false) THEN
      NEW.is_official_printswift := true;
      NEW.is_first_party_printswift := true;
    ELSE
      NEW.is_official_printswift := false;
      NEW.is_first_party_printswift := false;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.is_official_printswift IS DISTINCT FROM OLD.is_official_printswift THEN
      NEW.is_first_party_printswift := COALESCE(NEW.is_official_printswift, false);
    ELSIF NEW.is_first_party_printswift IS DISTINCT FROM OLD.is_first_party_printswift THEN
      NEW.is_official_printswift := COALESCE(NEW.is_first_party_printswift, false);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_official_printswift_flags ON public.listing_print_profiles;
CREATE TRIGGER trg_sync_official_printswift_flags
  BEFORE INSERT OR UPDATE ON public.listing_print_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_official_printswift_flags();

-- 3. Backfill official_asset_type for existing official print hub listings
UPDATE public.listings l
SET official_asset_type = 'official_print_hub'
WHERE l.official_asset_type IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.listing_print_profiles p
    WHERE p.listing_id = l.id
      AND (p.is_official_printswift = true OR p.is_first_party_printswift = true)
  );

COMMIT;
