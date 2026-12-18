import { NextRequest, NextResponse } from 'next/server';
import { getServerSessionContext } from '@/lib/auth-server';
import { resolveServiceHubByIdOrDefault } from '@/lib/config/server';
import { isUuid } from '@/lib/payments/types';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';

export const dynamic = 'force-dynamic';

type FastTrackTarget = 'owner' | 'advertiser';

const PROMOTABLE_BASE_ROLES = new Set(['', 'visitor', 'customer']);
const VERIFIED_PARTNER_ROLES = new Set([
  'owner',
  'advertiser',
  'admin',
  'super_admin',
]);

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

async function resolveAuthenticatedUserId(
  req: NextRequest,
  supabaseAdmin: ReturnType<typeof createServerSupabaseAdminClient>
): Promise<string | null> {
  const token = extractSupabaseAccessToken(req);
  if (token) {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (!error && data?.user?.id) {
      return data.user.id;
    }
  }
  const sessionCtx = await getServerSessionContext();
  if (sessionCtx.profile?.id) {
    return String(sessionCtx.profile.id);
  }
  return null;
}

/**
 * POST /api/onboarding/fast-track-role
 * Option A Verified-Partner Fast-Track:
 * Allows an already KYC-verified DD oodle partner (verified Pick N Drop driver,
 * approved Business Owner / Advertiser, or Admin) to unlock an additional
 * Owner or Advertiser workspace instantaneously without re-submitting KYC.
 * Never fast-tracks 'driver' (DL & RC review always required).
 */
export async function POST(req: NextRequest) {
  try {
    const supabaseAdmin = createServerSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json(
        { error: 'Service temporarily unavailable.' },
        { status: 503 }
      );
    }

    // Same-origin CSRF guard when relying on session cookies (no Bearer token)
    const hasBearerToken = Boolean(extractSupabaseAccessToken(req));
    if (!hasBearerToken && !isSameOriginCookieRequest(req)) {
      return NextResponse.json(
        { error: 'Cross-origin request rejected.' },
        { status: 403 }
      );
    }

    const userId = await resolveAuthenticatedUserId(req, supabaseAdmin);
    if (!userId) {
      return NextResponse.json(
        { error: 'Authentication required.' },
        { status: 401 }
      );
    }

    const body = (await req.json().catch(() => null)) as {
      track?: unknown;
    } | null;

    const rawTrack = String(body?.track ?? '')
      .trim()
      .toLowerCase();

    if (rawTrack !== 'owner' && rawTrack !== 'advertiser') {
      return NextResponse.json(
        {
          error:
            rawTrack === 'driver'
              ? 'Pick N Drop Drivers require Driving License & RC verification and cannot be fast-tracked.'
              : "Invalid track. Expected 'owner' or 'advertiser'.",
        },
        { status: 400 }
      );
    }

    const track: FastTrackTarget = rawTrack;
    const applicationType =
      track === 'owner' ? 'business_owner' : 'advertiser';
    const workspaceUrl =
      track === 'owner' ? '/workspace/owner' : '/workspace/advertiser';

    // Query authoritative server state via service_role
    const [profileRes, driverRes, driverProfilesRes, approvedAppsRes] =
      await Promise.all([
        supabaseAdmin
          .from('profiles')
          .select('id, full_name, phone, role, default_hub_id, preferred_locality')
          .eq('id', userId)
          .maybeSingle(),
        supabaseAdmin
          .from('drivers')
          .select('id, full_name, phone, hub_id, kyc_status, kyc_verified, is_active')
          .eq('profile_id', userId)
          .maybeSingle(),
        Promise.resolve(
          supabaseAdmin
            .from('driver_profiles')
            .select('id, kyc_status, is_active')
            .eq('user_id', userId)
            .maybeSingle()
        ).catch(() => ({ data: null, error: null })),
        supabaseAdmin
          .from('partner_applications')
          .select(
            'id, application_type, status, full_name, phone, whatsapp_number, preferred_contact, hub_id, locality'
          )
          .eq('applicant_id', userId)
          .eq('status', 'approved')
          .order('created_at', { ascending: false }),
      ]);

    const profile = profileRes.data as {
      id?: string;
      full_name?: string | null;
      phone?: string | null;
      role?: string | null;
      default_hub_id?: string | null;
      preferred_locality?: string | null;
    } | null;

    const driverRow = driverRes.data as {
      id?: string;
      full_name?: string | null;
      phone?: string | null;
      hub_id?: string | null;
      kyc_status?: string | null;
      kyc_verified?: boolean | null;
      is_active?: boolean | null;
    } | null;

    const driverProfileRow = (
      driverProfilesRes && 'data' in driverProfilesRes
        ? driverProfilesRes.data
        : null
    ) as {
      id?: string;
      kyc_status?: string | null;
      is_active?: boolean | null;
    } | null;

    const approvedApps = Array.isArray(approvedAppsRes.data)
      ? (approvedAppsRes.data as Array<{
          id: string;
          application_type: string;
          status: string;
          full_name?: string | null;
          phone?: string | null;
          whatsapp_number?: string | null;
          preferred_contact?: string | null;
          hub_id?: string | null;
          locality?: string | null;
        }>)
      : [];

    const currentRole = String(profile?.role || '').trim().toLowerCase();

    const hasVerifiedDriverRow = Boolean(
      (driverRow &&
        driverRow.is_active === true &&
        (String(driverRow.kyc_status || '').toLowerCase() === 'verified' ||
          driverRow.kyc_verified === true)) ||
        (driverProfileRow &&
          driverProfileRow.is_active === true &&
          String(driverProfileRow.kyc_status || '').toLowerCase() ===
            'verified')
    );

    const hasApprovedPartnerApplication = approvedApps.length > 0;
    const hasVerifiedPartnerRole = VERIFIED_PARTNER_ROLES.has(currentRole);

    const isAlreadyKycVerified = Boolean(
      hasVerifiedDriverRow ||
        hasApprovedPartnerApplication ||
        hasVerifiedPartnerRole
    );

    if (!isAlreadyKycVerified) {
      return NextResponse.json(
        { error: 'Complete one-time KYC verification first.' },
        { status: 403 }
      );
    }

    // 1. Idempotently record an 'approved' fast-track row in partner_applications
    const existingTargetApproved = approvedApps.find(
      (app) =>
        String(app.application_type || '').toLowerCase() === applicationType
    );

    let fastTrackApplicationId: string | null =
      existingTargetApproved?.id ?? null;

    if (!existingTargetApproved) {
      const seedApp = approvedApps[0] ?? null;
      const candidateHubId =
        (seedApp?.hub_id && isUuid(String(seedApp.hub_id))
          ? String(seedApp.hub_id)
          : null) ||
        (driverRow?.hub_id && isUuid(String(driverRow.hub_id))
          ? String(driverRow.hub_id)
          : null) ||
        (profile?.default_hub_id && isUuid(String(profile.default_hub_id))
          ? String(profile.default_hub_id)
          : null);

      const resolvedHub = await resolveServiceHubByIdOrDefault(
        supabaseAdmin,
        candidateHubId
      );
      const targetHubId = isUuid(resolvedHub.id) ? resolvedHub.id : null;

      const resolvedName =
        String(
          profile?.full_name ||
            seedApp?.full_name ||
            driverRow?.full_name ||
            'Verified Partner'
        ).trim() || 'Verified Partner';
      const resolvedPhone =
        String(
          profile?.phone || seedApp?.phone || driverRow?.phone || '+910000000000'
        ).trim() || '+910000000000';
      const resolvedWhatsapp =
        String(seedApp?.whatsapp_number || resolvedPhone).trim() ||
        resolvedPhone;
      const resolvedContact =
        seedApp?.preferred_contact === 'phone' ? 'phone' : 'whatsapp';
      const resolvedLocality =
        seedApp?.locality || profile?.preferred_locality || null;

      const nowIso = new Date().toISOString();

      const { data: insertedApp, error: insertAppErr } = await supabaseAdmin
        .from('partner_applications')
        .insert({
          applicant_id: userId,
          hub_id: targetHubId,
          application_type: applicationType,
          status: 'approved',
          full_name: resolvedName,
          phone: resolvedPhone,
          whatsapp_number: resolvedWhatsapp,
          preferred_contact: resolvedContact,
          locality: resolvedLocality,
          business_name: track === 'owner' ? `${resolvedName}'s Business` : null,
          business_vertical: track === 'owner' ? 'general' : null,
          organization_name: track === 'advertiser' ? resolvedName : null,
          registration_fee_inr: 0,
          fee_acknowledged: true,
          kyc_documents: [],
          reviewer_notes: 'Auto-unlocked via verified partner identity',
          reviewed_at: nowIso,
        })
        .select('id')
        .single();

      if (insertAppErr) {
        console.error(
          '[POST /api/onboarding/fast-track-role] partner_applications insert error:',
          insertAppErr.message
        );
        return NextResponse.json(
          { error: 'Unable to activate partner workspace right now.' },
          { status: 500 }
        );
      }

      fastTrackApplicationId = insertedApp?.id ? String(insertedApp.id) : null;
    }

    // 2. Non-destructive role preservation: only promote visitor/customer;
    //    NEVER overwrite admin/super_admin/driver/owner/advertiser or touch drivers row.
    if (PROMOTABLE_BASE_ROLES.has(currentRole)) {
      await supabaseAdmin
        .from('profiles')
        .update({
          role: track,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);
    }

    // 3. Ensure user has a baseline Default Free Tier subscription if no active base plan exists
    const { data: activeSubs } = await supabaseAdmin
      .from('user_subscriptions')
      .select(
        'id, status, expires_at, plan:subscription_plans(id, is_addon, is_default_free)'
      )
      .eq('user_id', userId)
      .in('status', ['active', 'trialing']);

    const nowMs = Date.now();
    const hasActiveBasePlan = Array.isArray(activeSubs)
      ? activeSubs.some((sub) => {
          const expMs = sub.expires_at
            ? new Date(String(sub.expires_at)).getTime()
            : Number.POSITIVE_INFINITY;
          if (Number.isFinite(expMs) && expMs <= nowMs) return false;
          const planRaw = (sub as { plan?: unknown }).plan;
          const planObj = Array.isArray(planRaw)
            ? (planRaw[0] as { is_addon?: boolean | null } | undefined)
            : (planRaw as { is_addon?: boolean | null } | null | undefined);
          return !Boolean(planObj?.is_addon);
        })
      : false;

    if (!hasActiveBasePlan) {
      const { data: defaultFreePlan } = await supabaseAdmin
        .from('subscription_plans')
        .select('id, duration_days')
        .eq('is_default_free', true)
        .eq('is_active', true)
        .maybeSingle();

      if (defaultFreePlan?.id) {
        const startsAt = new Date();
        const durationDays = Math.max(
          Number(defaultFreePlan.duration_days || 3650),
          365
        );
        const expiresAt = new Date(
          startsAt.getTime() + durationDays * 24 * 60 * 60 * 1000
        );
        await supabaseAdmin.from('user_subscriptions').insert({
          user_id: userId,
          plan_id: defaultFreePlan.id,
          status: 'active',
          starts_at: startsAt.toISOString(),
          expires_at: expiresAt.toISOString(),
        });
      }
    }

    // 4. Append-only audit record (exact 13-column contract)
    try {
      await supabaseAdmin.from('audit_logs').insert({
        actor_id: userId,
        actor_name: profile?.full_name || null,
        actor_role: currentRole || 'partner',
        workspace: 'onboarding',
        action: 'partner_application.fast_track_unlock',
        target_table: 'partner_applications',
        target_id: String(fastTrackApplicationId || userId),
        target_name:
          track === 'owner' ? 'Owner Workspace' : 'Advertiser Desk',
        details: `Fast-tracked verified partner into ${track} workspace`,
        metadata: {
          track,
          application_type: applicationType,
          reused_existing_approval: Boolean(existingTargetApproved),
        },
      });
    } catch {
      // Non-blocking audit insert
    }

    return NextResponse.json({
      ok: true,
      track,
      workspaceUrl,
    });
  } catch (err) {
    console.error('[POST /api/onboarding/fast-track-role] Unexpected error:', err);
    return NextResponse.json(
      { error: 'Unexpected error while unlocking partner workspace.' },
      { status: 500 }
    );
  }
}
