-- Phase 44b (Production Launch, Security & Repo Lockdown — follow-up)
-- RLS gap: live `public.media_assets` carried a dashboard-created policy
-- "Allow update for owners" (UPDATE, roles {public},
--   USING (auth.uid() = entity_id OR <profiles.role = 'super_admin'>), no WITH CHECK).
-- `entity_id` is the bound entity (listing, profile, booking...), not the uploader, and with no
-- WITH CHECK a matching caller could rewrite any column: uploaded_by, hub_id, status,
-- retention_class/expires_at (dodging purges), or public_url/entity_id after moderation.
-- It exists in no migration.
--
-- Write paths verified before the change: every app write runs through the service-role client
-- (`/api/media/upload`, `/api/media/discard-temp`, `/api/auth/complete-signup`,
-- `/api/onboarding/attach-kyc|review`, `/api/listings/review`, `/api/system/purge-media`) or a
-- SECURITY DEFINER RPC (`bind_media_assets`, `review_partner_application`,
-- `archive_business_listing`, `cleanup_orphaned_media`). The only browser access is the
-- super-admin console SELECT. No legitimate owner-session UPDATE exists, so no owner UPDATE
-- policy replaces it: every column is either ownership, hub scoping, lifecycle/retention or
-- moderation-sensitive. Super admins keep "Super admin can update media assets"
-- (USING + WITH CHECK is_super_admin()).
--
-- Defense in depth: a BEFORE UPDATE guard rejects changes to ownership, scoping, lifecycle and
-- content columns when the statement runs directly as `anon`/`authenticated` without
-- super_admin, so a future permissive policy cannot reopen this. Service-role and
-- SECURITY DEFINER callers (current_user = owner) are unaffected. Idempotent.

BEGIN;

DROP POLICY IF EXISTS "Allow update for owners" ON public.media_assets;

CREATE OR REPLACE FUNCTION public.guard_media_assets_privileged_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND NOT public.is_super_admin() THEN
    IF NEW.uploaded_by     IS DISTINCT FROM OLD.uploaded_by
    OR NEW.hub_id          IS DISTINCT FROM OLD.hub_id
    OR NEW.status          IS DISTINCT FROM OLD.status
    OR NEW.retention_class IS DISTINCT FROM OLD.retention_class
    OR NEW.expires_at      IS DISTINCT FROM OLD.expires_at
    OR NEW.purged_at       IS DISTINCT FROM OLD.purged_at
    OR NEW.is_temporary    IS DISTINCT FROM OLD.is_temporary
    OR NEW.entity_type     IS DISTINCT FROM OLD.entity_type
    OR NEW.entity_id       IS DISTINCT FROM OLD.entity_id
    OR NEW.bucket_id       IS DISTINCT FROM OLD.bucket_id
    OR NEW.storage_path    IS DISTINCT FROM OLD.storage_path
    OR NEW.public_url      IS DISTINCT FROM OLD.public_url
    OR NEW.file_size_bytes IS DISTINCT FROM OLD.file_size_bytes
    OR NEW.mime_type       IS DISTINCT FROM OLD.mime_type
    OR NEW.created_at      IS DISTINCT FROM OLD.created_at
    THEN
      RAISE EXCEPTION 'media_assets: ownership, scoping, lifecycle and content fields are server-managed'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_media_assets_privileged_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_media_assets_guard_privileged_update ON public.media_assets;
CREATE TRIGGER trg_media_assets_guard_privileged_update
  BEFORE UPDATE ON public.media_assets
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_media_assets_privileged_update();

COMMIT;
