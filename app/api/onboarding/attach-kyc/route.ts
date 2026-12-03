import { NextRequest, NextResponse } from 'next/server';
import { getServerSessionContext } from '@/lib/auth-server';
import { isUuid } from '@/lib/payments/types';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';

/**
 * v38b (MEDIA-X2): KYC documents are uploaded before the partner application row
 * exists, so their `media_assets` rows have no `entity_id` and stay `pending_attach`
 * with a 48 h expiry. The daily `purge-media` cron then deletes them before a
 * reviewer can open them, and `/api/onboarding/review` (which matches on
 * `entity_id = applicationId`) never finds them.
 *
 * After the applicant saves the application, this route links the application's
 * own KYC uploads to it (`entity_id`) and extends their `pending_attach` expiry to
 * a 30-day review window. Review then finds them by `entity_id` and applies the
 * post-review TTL as before; unreviewed or replaced documents are still purged
 * by the cron once the window lapses.
 */
const KYC_BUCKET = 'kyc-documents';
const REVIEW_WINDOW_DAYS = 30;

async function resolveAuthenticatedUserId(
  req: NextRequest,
  supabaseAdmin: ReturnType<typeof createServerSupabaseAdminClient>
): Promise<string | null> {
  const token = extractSupabaseAccessToken(req);
  if (token) {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (!error && data?.user?.id) return data.user.id;
  }
  const sessionCtx = await getServerSessionContext();
  return sessionCtx.profile?.id ? String(sessionCtx.profile.id) : null;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as {
      applicationId?: string;
    } | null;
    const applicationId = String(body?.applicationId || '').trim();
    if (!isUuid(applicationId)) {
      return NextResponse.json(
        { error: 'Valid applicationId (UUID) is required.' },
        { status: 400 }
      );
    }

    const supabaseAdmin = createServerSupabaseAdminClient();
    const userId = await resolveAuthenticatedUserId(req, supabaseAdmin);
    if (!userId) {
      return NextResponse.json(
        { error: 'Authentication required.' },
        { status: 401 }
      );
    }

    const { data: app, error: appErr } = await supabaseAdmin
      .from('partner_applications')
      .select('id, applicant_id, status, kyc_documents')
      .eq('id', applicationId)
      .maybeSingle();
    if (appErr) {
      return NextResponse.json({ error: appErr.message }, { status: 500 });
    }
    if (!app || String(app.applicant_id || '') !== userId) {
      return NextResponse.json(
        { error: 'Application not found.' },
        { status: 404 }
      );
    }

    const paths = (Array.isArray(app.kyc_documents) ? app.kyc_documents : [])
      .map((d: unknown) =>
        d && typeof d === 'object'
          ? String((d as { storage_path?: unknown }).storage_path || '').trim()
          : ''
      )
      .filter((p: string) => p.length > 0 && !p.includes('..'));

    if (paths.length === 0) {
      return NextResponse.json({ ok: true, attached: 0 });
    }

    // Only the applicant's own, not-yet-reviewed uploads; never resurrect deleted
    // rows or touch documents already activated by a reviewer.
    const { data: updated, error: updErr } = await supabaseAdmin
      .from('media_assets')
      .update({
        entity_type: 'kyc_document',
        entity_id: applicationId,
        retention_class: 'ephemeral_ttl',
        status: 'pending_attach',
        expires_at: new Date(
          Date.now() + REVIEW_WINDOW_DAYS * 24 * 60 * 60 * 1000
        ).toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('bucket_id', KYC_BUCKET)
      .eq('uploaded_by', userId)
      .eq('status', 'pending_attach')
      .in('storage_path', paths)
      .select('id');

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true, attached: updated?.length ?? 0 });
  } catch (err) {
    console.error('[POST /api/onboarding/attach-kyc] Unexpected error:', err);
    return NextResponse.json(
      { error: 'Unexpected error while attaching KYC documents.' },
      { status: 500 }
    );
  }
}
