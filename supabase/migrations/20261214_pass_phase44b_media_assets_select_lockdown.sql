-- Phase 44b (Production Launch, Security & Repo Lockdown — follow-up)
-- RLS gap: live `public.media_assets` carried a dashboard-created policy
-- "Allow read for media assets" (SELECT, roles {public}, USING (true)). It exposed every
-- media-tracking row to anonymous callers, including `kyc_document` storage paths, uploader
-- ids and hub ids. It exists in no migration. (The private buckets still required signed URLs.)
--
-- Remaining SELECT scoping (unchanged, already live):
--   * "Uploaders and admins can view media assets"   (authenticated: uploaded_by = auth.uid() OR is_super_admin())
--   * "Hub managers can view hub kyc media metadata" (authenticated: kyc_document AND is_hub_manager_for(hub_id))
--
-- Readers verified before dropping: every API route uses the service-role client (bypasses RLS);
-- the only browser reader is the super-admin `LooseEndsAndMediaTab` (covered by is_super_admin());
-- `review_partner_application`, `archive_business_listing`, `bind_media_assets` and
-- `cleanup_orphaned_media` are SECURITY DEFINER; no views, realtime publication entries or
-- storage policies reference the table. Idempotent.

BEGIN;

DROP POLICY IF EXISTS "Allow read for media assets" ON public.media_assets;

COMMIT;
