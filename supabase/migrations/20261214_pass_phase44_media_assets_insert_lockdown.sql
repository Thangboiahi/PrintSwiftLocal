-- Phase 44 (Production Launch, Security & Repo Lockdown)
-- RLS gap: live `public.media_assets` carried a dashboard-created policy
-- "Allow public insert for media assets" (INSERT, roles {public}, WITH CHECK (true)),
-- letting anonymous callers insert arbitrary media-tracking rows (spoofed uploaded_by,
-- kyc_document entity types, fake hub_id). It exists in no migration.
--
-- Every app write path (`/api/media/upload`, `/api/auth/complete-signup`,
-- `/api/onboarding/*`, `/api/listings/review`, `/api/system/purge-media`) uses the
-- service-role client, which bypasses RLS. The scoped policy
-- "Authenticated users can insert own media assets"
-- (WITH CHECK uploaded_by = auth.uid() OR is_super_admin()) remains for direct
-- authenticated inserts. Idempotent.

BEGIN;

DROP POLICY IF EXISTS "Allow public insert for media assets" ON public.media_assets;

COMMIT;
