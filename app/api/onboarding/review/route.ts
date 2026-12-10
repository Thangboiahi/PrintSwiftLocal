import { NextRequest, NextResponse } from 'next/server';
import { getServerSessionContext } from '@/lib/auth-server';
import { isUuid } from '@/lib/payments/types';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';

export const dynamic = 'force-dynamic';

type ReviewAction = 'under_review' | 'changes_requested' | 'approved' | 'rejected';

const VALID_ACTIONS = new Set<ReviewAction>([
  'under_review',
  'changes_requested',
  'approved',
  'rejected',
]);

const BASE_PROMOTABLE_ROLES = new Set(['', 'visitor', 'customer']);

const CANONICAL_PND_TIERS = new Set([
  'cycle_rickshaw',
  'two_wheeler',
  'e_rickshaw',
  'mini_van',
  'pickup_truck',
]);

function normalizePndVehicleType(raw: string | null | undefined): string {
  const norm = (raw || '').trim().toLowerCase();
  if (CANONICAL_PND_TIERS.has(norm)) return norm;
  if (norm === 'auto' || norm === 'auto_rickshaw') return 'e_rickshaw';
  if (norm === 'car' || norm === 'alto') return 'mini_van';
  if (norm === 'bolero' || norm === 'pickup') return 'pickup_truck';
  return 'two_wheeler';
}

function isSameOriginCookieRequest(req: NextRequest): boolean {
  const originHeader = req.headers.get('origin');
  if (!originHeader) return true;
  const expectedHost = (
    req.headers.get('x-forwarded-host') ||
    req.headers.get('host') ||
    ''
  )
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!expectedHost) return true;
  try {
    const parsedOrigin = new URL(originHeader);
    return parsedOrigin.host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

interface KycDocumentEntry {
  doc_type?: string;
  label?: string;
  storage_path?: string;
  bucket_id?: string;
}

async function resolveCallerProfile(
  req: NextRequest,
  supabaseAdmin: ReturnType<typeof createServerSupabaseAdminClient>
): Promise<{ userId: string; role: string } | null> {
  let userId: string | null = null;
  const token = extractSupabaseAccessToken(req);
  if (token) {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (!error && data?.user?.id) {
      userId = data.user.id;
    }
  }
  if (!userId) {
    const sessionCtx = await getServerSessionContext();
    if (sessionCtx.profile?.id) {
      userId = String(sessionCtx.profile.id);
    }
  }
  if (!userId) return null;

  const { data: prof } = await supabaseAdmin
    .from('profiles')
    .select('id, role')
    .eq('id', userId)
    .maybeSingle();

  if (!prof?.id) return null;
  return {
    userId: String(prof.id),
    role: String(prof.role || 'visitor').toLowerCase(),
  };
}

export async function POST(req: NextRequest) {
  try {
    const supabaseAdmin = createServerSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json(
        { error: 'Supabase admin client is not configured.' },
        { status: 503 }
      );
    }

    // Same-origin CSRF guard when relying on session cookies (no Bearer token)
    const hasBearerToken = Boolean(extractSupabaseAccessToken(req));
    if (!hasBearerToken && !isSameOriginCookieRequest(req)) {
      return NextResponse.json(
        { error: 'Cross-origin review request rejected.' },
        { status: 403 }
      );
    }

    const caller = await resolveCallerProfile(req, supabaseAdmin);
    if (!caller) {
      return NextResponse.json(
        { error: 'Authentication required.' },
        { status: 401 }
      );
    }

    const body = (await req.json().catch(() => null)) as {
      applicationId?: string;
      action?: string;
      reviewerNotes?: string;
    } | null;

    const applicationId = String(body?.applicationId || '').trim();
    const action = String(body?.action || '').trim() as ReviewAction;
    const reviewerNotes =
      typeof body?.reviewerNotes === 'string'
        ? body.reviewerNotes.trim().slice(0, 1000)
        : '';

    if (!isUuid(applicationId)) {
      return NextResponse.json(
        { error: 'Valid applicationId (UUID) is required.' },
        { status: 400 }
      );
    }

    if (!VALID_ACTIONS.has(action)) {
      return NextResponse.json(
        { error: 'Invalid review action.' },
        { status: 400 }
      );
    }

    // Fetch target application
    const { data: appRow, error: appErr } = await supabaseAdmin
      .from('partner_applications')
      .select(
        'id, application_code, applicant_id, hub_id, application_type, full_name, phone, business_name, vehicle_type, vehicle_reg_no, license_no, kyc_documents, status'
      )
      .eq('id', applicationId)
      .maybeSingle();

    if (appErr || !appRow) {
      return NextResponse.json(
        { error: 'Partner application not found.' },
        { status: 404 }
      );
    }

    // Authorization: strictly super_admin OR authorized hub_manager for application.hub_id
    const isSuperAdmin = caller.role === 'super_admin' || caller.role === 'admin';
    let isAuthorizedHubManager = false;
    if (!isSuperAdmin && appRow.hub_id) {
      const { data: mgrRow } = await supabaseAdmin
        .from('hub_managers')
        .select('id')
        // v21a (P0-05): hub_managers is keyed by profile_id (no user_id column)
        .eq('profile_id', caller.userId)
        .eq('hub_id', appRow.hub_id)
        .eq('is_active', true)
        .maybeSingle();
      isAuthorizedHubManager = Boolean(mgrRow?.id);
    }

    if (!isSuperAdmin && !isAuthorizedHubManager) {
      return NextResponse.json(
        {
          error:
            'Only Super-Admins or the Hub Manager for this hub can review this application.',
        },
        { status: 403 }
      );
    }

    const callerRole = isSuperAdmin ? 'super_admin' : 'hub_manager';
    const callerWorkspace = isSuperAdmin ? 'superadmin' : 'hub_manager';
    const targetName =
      (appRow.business_name && String(appRow.business_name).trim()) ||
      appRow.full_name ||
      appRow.application_code ||
      'Partner application';

    /**
     * v40q1 (F-04): explicit actor audit row. The RPC runs as service_role here, so its own
     * audit/reviewer columns carry a NULL actor; this row records who actually decided.
     */
    const writeReviewAudit = async (
      reviewAction: ReviewAction,
      extra: Record<string, unknown> = {}
    ) => {
      const { data: actorProfile } = await supabaseAdmin
        .from('profiles')
        .select('full_name')
        .eq('id', caller.userId)
        .maybeSingle();
      const { error: auditErr } = await supabaseAdmin.from('audit_logs').insert({
        actor_id: caller.userId,
        actor_name:
          (actorProfile as { full_name?: string | null } | null)?.full_name || null,
        actor_role: callerRole,
        workspace: callerWorkspace,
        action: `partner_application.review_${reviewAction}`,
        target_table: 'partner_applications',
        target_id: String(applicationId),
        target_name: targetName,
        details: `Partner application ${appRow.application_code || ''} ${reviewAction.replace('_', ' ')}`.trim(),
        metadata: {
          application_code: appRow.application_code || null,
          application_type: appRow.application_type || null,
          hub_id: appRow.hub_id || null,
          previous_status: appRow.status || null,
          new_status: reviewAction,
          reviewer_notes: reviewerNotes || null,
          ...extra,
        },
      });
      if (auditErr) {
        console.error('[POST /api/onboarding/review] audit insert failed:', auditErr.message);
      }
    };

    // -------------------------------------------------------------------------
    // v40q1 (F-04) REJECTION — privacy purge, record kept:
    // 1. Delete KYC / uploaded blobs from Storage + their media_assets rows
    // 2. review_partner_application('rejected') -> status, reviewer_notes, reviewed_at,
    //    applicant notification (action_url '/onboarding')
    // 3. Stamp reviewer_id and clear kyc_documents ('[]'); the row stays so the applicant
    //    sees the reason on /onboarding and admins see it under "Rejected"
    // 4. Actor audit row
    // -------------------------------------------------------------------------
    if (action === 'rejected') {
      const pathsByBucket = new Map<string, Set<string>>();
      const addPath = (bucket: string, rawPath: string | undefined | null) => {
        const cleaned = (rawPath || '').trim().replace(/^\/+/, '');
        if (!cleaned || cleaned.includes('..')) return;
        const b = bucket.trim() || 'kyc-documents';
        if (!pathsByBucket.has(b)) pathsByBucket.set(b, new Set());
        pathsByBucket.get(b)!.add(cleaned);
      };

      const kycDocs = Array.isArray(appRow.kyc_documents)
        ? (appRow.kyc_documents as KycDocumentEntry[])
        : [];
      for (const doc of kycDocs) {
        if (doc?.storage_path) {
          addPath(doc.bucket_id || 'kyc-documents', doc.storage_path);
        }
      }

      const { data: linkedMedia } = await supabaseAdmin
        .from('media_assets')
        .select('id, bucket_id, storage_path')
        .eq('entity_id', applicationId);

      const mediaIdsToDelete: string[] = [];
      if (Array.isArray(linkedMedia)) {
        for (const m of linkedMedia as Array<{
          id?: string;
          bucket_id?: string | null;
          storage_path?: string | null;
        }>) {
          if (m.id) mediaIdsToDelete.push(m.id);
          if (m.storage_path) {
            addPath(m.bucket_id || 'media', m.storage_path);
          }
        }
      }

      let deletedFilesCount = 0;
      for (const [bucket, pathSet] of pathsByBucket.entries()) {
        const list = Array.from(pathSet);
        if (list.length === 0) continue;
        const { error: rmErr } = await supabaseAdmin.storage
          .from(bucket)
          .remove(list);
        if (!rmErr) {
          deletedFilesCount += list.length;
        }
      }

      if (mediaIdsToDelete.length > 0) {
        await supabaseAdmin
          .from('media_assets')
          .delete()
          .in('id', mediaIdsToDelete);
      }

      const { error: rejectRpcErr } = await supabaseAdmin.rpc(
        'review_partner_application',
        {
          p_application_id: applicationId,
          p_new_status: 'rejected',
          p_reviewer_notes: reviewerNotes || null,
        }
      );
      if (rejectRpcErr) {
        return NextResponse.json(
          { error: rejectRpcErr.message || 'Failed to reject partner application.' },
          { status: 400 }
        );
      }

      const { error: stampErr } = await supabaseAdmin
        .from('partner_applications')
        .update({
          reviewer_id: caller.userId,
          kyc_documents: [],
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', applicationId);
      if (stampErr) {
        console.error('[POST /api/onboarding/review] reject stamp failed:', stampErr.message);
      }

      await writeReviewAudit('rejected', {
        kyc_files_purged: deletedFilesCount,
        media_assets_purged: mediaIdsToDelete.length,
      });

      return NextResponse.json({
        ok: true,
        action: 'rejected',
        hardDeleted: false,
        kycPurged: true,
        deletedFilesCount,
      });
    }

    // -------------------------------------------------------------------------
    // APPROVED / UNDER_REVIEW / CHANGES_REQUESTED
    // -------------------------------------------------------------------------
    const { data: rpcResult, error: rpcError } = await supabaseAdmin.rpc(
      'review_partner_application',
      {
        p_application_id: applicationId,
        p_new_status: action,
        p_reviewer_notes: reviewerNotes || null,
      }
    );

    if (rpcError) {
      return NextResponse.json(
        { error: rpcError.message || 'Failed to review partner application.' },
        { status: 400 }
      );
    }

    // On approval: enforce non-destructive hat stacking + media retention rules
    if (action === 'approved') {
      const rpcObj =
        rpcResult && typeof rpcResult === 'object'
          ? (rpcResult as Record<string, unknown>)
          : {};
      const createdListingId =
        typeof rpcObj.listing_id === 'string' ? rpcObj.listing_id : null;

      // 1. Read applicant's current primary role before any conditional promotion
      const { data: applicantProfile } = await supabaseAdmin
        .from('profiles')
        .select('id, role')
        .eq('id', appRow.applicant_id)
        .maybeSingle();
      const currentApplicantRole = String(
        applicantProfile?.role || ''
      ).toLowerCase();

      // 2. Track-specific non-destructive hat activation:
      //    - Never revoke or overwrite existing owner / driver / advertiser / staff / hub_manager / mediator / admin / super_admin hats.
      //    - Only promote profiles.role when currently visitor or customer.
      if (appRow.application_type === 'driver') {
        const canonicalVehicleType = normalizePndVehicleType(
          appRow.vehicle_type
        );
        const { data: existingDriver } = await supabaseAdmin
          .from('drivers')
          .select('id')
          .eq('profile_id', appRow.applicant_id)
          .maybeSingle();

        if (existingDriver?.id) {
          await supabaseAdmin
            .from('drivers')
            .update({
              full_name: appRow.full_name || 'Pick N Drop Driver',
              phone: appRow.phone || null,
              hub_id: appRow.hub_id || null,
              vehicle_type: canonicalVehicleType,
              vehicle_reg_no: appRow.vehicle_reg_no || null,
              license_no: appRow.license_no || null,
              kyc_status: 'verified',
              kyc_verified: true,
              is_active: true,
            })
            .eq('id', existingDriver.id);
        } else {
          await supabaseAdmin.from('drivers').insert({
            profile_id: appRow.applicant_id,
            full_name: appRow.full_name || 'Pick N Drop Driver',
            phone: appRow.phone || null,
            hub_id: appRow.hub_id || null,
            vehicle_type: canonicalVehicleType,
            vehicle_reg_no: appRow.vehicle_reg_no || null,
            license_no: appRow.license_no || null,
            kyc_status: 'verified',
            kyc_verified: true,
            is_active: true,
            is_online: false,
          });
        }

        if (BASE_PROMOTABLE_ROLES.has(currentApplicantRole)) {
          await supabaseAdmin
            .from('profiles')
            .update({ role: 'driver' })
            .eq('id', appRow.applicant_id);
        }
      } else if (appRow.application_type === 'business_owner') {
        // Preserve any active public.drivers hat completely untouched!
        if (BASE_PROMOTABLE_ROLES.has(currentApplicantRole)) {
          await supabaseAdmin
            .from('profiles')
            .update({ role: 'owner' })
            .eq('id', appRow.applicant_id);
        }
      } else if (appRow.application_type === 'advertiser') {
        if (BASE_PROMOTABLE_ROLES.has(currentApplicantRole)) {
          await supabaseAdmin
            .from('profiles')
            .update({ role: 'advertiser' })
            .eq('id', appRow.applicant_id);
        }
      }

      const ephemeralExpiry = new Date(
        Date.now() + 7 * 24 * 60 * 60 * 1000
      ).toISOString();

      await supabaseAdmin
        .from('media_assets')
        // v21a (P0-05): canonical media_assets columns are retention_class + status 'active'
        .update({
          retention_class: 'ephemeral_ttl',
          expires_at: ephemeralExpiry,
          status: 'active',
        })
        .eq('entity_id', applicationId)
        .eq('bucket_id', 'kyc-documents');

      if (appRow.application_type === 'business_owner' && createdListingId) {
        await supabaseAdmin
          .from('media_assets')
          .update({
            entity_type: 'listing_gallery',
            entity_id: createdListingId,
            retention_class: 'permanent_bound',
            expires_at: null,
            status: 'active',
          })
          .eq('entity_id', applicationId)
          .neq('bucket_id', 'kyc-documents');
      }
    }

    // v40q1 (F-04): record the real reviewer (RPC ran as service_role) + actor audit row.
    await supabaseAdmin
      .from('partner_applications')
      .update({ reviewer_id: caller.userId })
      .eq('id', applicationId);
    await writeReviewAudit(action);

    return NextResponse.json({
      ok: true,
      action,
      result: rpcResult ?? null,
    });
  } catch (err) {
    console.error('[POST /api/onboarding/review] Unexpected error:', err);
    return NextResponse.json(
      { error: 'Unexpected error while reviewing application.' },
      { status: 500 }
    );
  }
}
