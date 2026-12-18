import { NextRequest, NextResponse } from 'next/server';
import { getServerSessionContext } from '@/lib/auth-server';
import { isVerifiedSuperAdmin } from '@/lib/auth/super-admin';
import { isUuid } from '@/lib/payments/types';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';
import { resolveServiceHubByIdOrDefault } from '@/lib/config/server';

export const dynamic = 'force-dynamic';

type InternalRoleChoice = 'none' | 'admin' | 'hub_manager' | 'mediator';

const VALID_INTERNAL_ROLES = new Set<InternalRoleChoice>([
  'none',
  'admin',
  'hub_manager',
  'mediator',
]);

const PROMOTABLE_BASE_ROLES = new Set(['', 'visitor', 'customer', 'user']);

interface ManageRolesBody {
  targetUserId?: unknown;
  /** Quick 1-tap activation (used by Subscribers "Missing Role · Fix 1-Tap" & Driver -> Owner unlock) */
  ensurePartnerHat?: unknown;
  /** Explicit multi-hat toggles (used by Manage Roles modal) */
  partnerHats?: {
    owner?: unknown;
    advertiser?: unknown;
    driver?: unknown;
  };
  /** Internal platform role selection; preserves partner hats non-destructively */
  internalRole?: unknown;
}

interface CallerContext {
  userId: string;
  email: string | null;
  displayName: string;
  role: string;
  isSuperAdminFlag: boolean;
  authSource: 'bearer' | 'cookie';
}

function isSameOriginCookieRequest(req: NextRequest): boolean {
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (!origin || !host) return true;
  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.host === host) return true;
    const configuredAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (configuredAppUrl) {
      const parsedApp = new URL(configuredAppUrl);
      if (parsedOrigin.host === parsedApp.host) return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function resolveSuperAdminCaller(
  req: NextRequest,
  supabaseAdmin: ReturnType<typeof createServerSupabaseAdminClient>
): Promise<CallerContext | null> {
  let userId: string | null = null;
  let authEmail: string | null = null;
  let authSource: 'bearer' | 'cookie' = 'bearer';

  const token = extractSupabaseAccessToken(req);
  if (token) {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (!error && data?.user?.id) {
      userId = data.user.id;
      authEmail = data.user.email ?? null;
      authSource = 'bearer';
    }
  }

  if (!userId) {
    const sessionCtx = await getServerSessionContext();
    if (sessionCtx.profile?.id) {
      userId = String(sessionCtx.profile.id);
      authEmail = sessionCtx.profile.email
        ? String(sessionCtx.profile.email)
        : null;
      authSource = 'cookie';
    }
  }

  if (!userId) return null;

  const { data: profile, error: profileErr } = await supabaseAdmin
    .from('profiles')
    .select('id, email, full_name, username, role, is_super_admin')
    .eq('id', userId)
    .maybeSingle();

  if (profileErr || !profile?.id) return null;

  const email = (profile.email ? String(profile.email) : null) || authEmail;
  const displayName =
    String(profile.full_name || '').trim() ||
    String(profile.username || '').trim() ||
    email ||
    'Super Admin';

  return {
    userId: String(profile.id),
    email,
    displayName,
    role: String(profile.role || 'visitor').toLowerCase(),
    isSuperAdminFlag: profile.is_super_admin === true,
    authSource,
  };
}

async function ensurePartnerApplicationApproved(
  supabaseAdmin: ReturnType<typeof createServerSupabaseAdminClient>,
  params: {
    targetUserId: string;
    applicationType: 'business_owner' | 'advertiser';
    fullName: string;
    phone: string;
    hubId: string | null;
    locality: string | null;
    reviewerNotes: string;
  }
): Promise<void> {
  const { data: existingRows } = await supabaseAdmin
    .from('partner_applications')
    .select('id, status')
    .eq('applicant_id', params.targetUserId)
    .eq('application_type', params.applicationType)
    .order('created_at', { ascending: false })
    .limit(5);

  const rows = Array.isArray(existingRows)
    ? (existingRows as Array<{ id: string; status?: string | null }>)
    : [];

  if (rows.some((r) => String(r.status || '').toLowerCase() === 'approved')) {
    return;
  }

  const nowIso = new Date().toISOString();
  if (rows.length > 0 && rows[0]?.id) {
    await supabaseAdmin
      .from('partner_applications')
      .update({
        status: 'approved',
        reviewer_notes: params.reviewerNotes,
        reviewed_at: nowIso,
      })
      .eq('id', rows[0].id);
    return;
  }

  const resolvedHub = await resolveServiceHubByIdOrDefault(
    supabaseAdmin,
    params.hubId && isUuid(params.hubId) ? params.hubId : null
  );
  const targetHubId = isUuid(resolvedHub.id) ? resolvedHub.id : null;

  await supabaseAdmin.from('partner_applications').insert({
    applicant_id: params.targetUserId,
    hub_id: targetHubId,
    application_type: params.applicationType,
    status: 'approved',
    full_name: params.fullName,
    phone: params.phone,
    whatsapp_number: params.phone,
    preferred_contact: 'whatsapp',
    locality: params.locality,
    business_name:
      params.applicationType === 'business_owner'
        ? `${params.fullName}'s Business`
        : null,
    business_vertical:
      params.applicationType === 'business_owner' ? 'general' : null,
    organization_name:
      params.applicationType === 'advertiser' ? params.fullName : null,
    registration_fee_inr: 0,
    fee_acknowledged: true,
    kyc_documents: [],
    reviewer_notes: params.reviewerNotes,
    reviewed_at: nowIso,
  });
}

async function revokePartnerApplication(
  supabaseAdmin: ReturnType<typeof createServerSupabaseAdminClient>,
  targetUserId: string,
  applicationType: 'business_owner' | 'advertiser' | 'driver',
  actorName: string
): Promise<void> {
  await supabaseAdmin
    .from('partner_applications')
    .update({
      status: 'revoked',
      reviewer_notes: `Revoked by ${actorName} via Super Admin Manage Roles`,
      reviewed_at: new Date().toISOString(),
    })
    .eq('applicant_id', targetUserId)
    .eq('application_type', applicationType)
    .eq('status', 'approved');
}

export async function POST(req: NextRequest) {
  let supabaseAdmin: ReturnType<typeof createServerSupabaseAdminClient>;
  try {
    supabaseAdmin = createServerSupabaseAdminClient();
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Server Supabase configuration missing.',
      },
      { status: 500 }
    );
  }

  const caller = await resolveSuperAdminCaller(req, supabaseAdmin);
  if (!caller) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401 }
    );
  }
  if (caller.authSource === 'cookie' && !isSameOriginCookieRequest(req)) {
    return NextResponse.json(
      { error: 'Invalid cross-origin request.' },
      { status: 403 }
    );
  }

  const isCallerSuperAdmin =
    caller.isSuperAdminFlag || isVerifiedSuperAdmin(caller.email, caller.role);
  if (!isCallerSuperAdmin) {
    return NextResponse.json(
      { error: 'Super Admin access is required to manage user roles.' },
      { status: 403 }
    );
  }

  let body: ManageRolesBody;
  try {
    body = (await req.json()) as ManageRolesBody;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request payload.' },
      { status: 400 }
    );
  }

  const targetUserId =
    typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
  if (!targetUserId || !isUuid(targetUserId)) {
    return NextResponse.json(
      { error: 'A valid target user ID is required.' },
      { status: 400 }
    );
  }

  const { data: targetProfile, error: targetErr } = await supabaseAdmin
    .from('profiles')
    .select(
      'id, email, full_name, phone, role, is_super_admin, default_hub_id, preferred_locality'
    )
    .eq('id', targetUserId)
    .maybeSingle();

  if (targetErr || !targetProfile?.id) {
    return NextResponse.json(
      { error: 'Target user profile not found.' },
      { status: 404 }
    );
  }

  const currentRole = String(targetProfile.role || 'visitor')
    .trim()
    .toLowerCase();
  const targetEmail = targetProfile.email ? String(targetProfile.email) : null;
  const targetIsSuperAdmin =
    targetProfile.is_super_admin === true ||
    currentRole === 'super_admin' ||
    isVerifiedSuperAdmin(targetEmail, currentRole);

  if (targetIsSuperAdmin) {
    return NextResponse.json(
      {
        error:
          'Super Admin accounts are immutable and cannot be modified here.',
      },
      { status: 403 }
    );
  }

  const targetName =
    String(targetProfile.full_name || targetEmail || 'User').trim() || 'User';
  const targetPhone =
    String(targetProfile.phone || '+910000000000').trim() || '+910000000000';
  const targetHubId = targetProfile.default_hub_id
    ? String(targetProfile.default_hub_id)
    : null;
  const targetLocality = targetProfile.preferred_locality
    ? String(targetProfile.preferred_locality)
    : null;

  const ensureHatRaw =
    typeof body.ensurePartnerHat === 'string'
      ? body.ensurePartnerHat.trim().toLowerCase()
      : null;

  const partnerHatsInput =
    body.partnerHats && typeof body.partnerHats === 'object'
      ? body.partnerHats
      : null;

  const internalRoleRaw =
    typeof body.internalRole === 'string'
      ? (body.internalRole.trim().toLowerCase() as InternalRoleChoice)
      : null;

  if (internalRoleRaw !== null && !VALID_INTERNAL_ROLES.has(internalRoleRaw)) {
    return NextResponse.json(
      { error: 'Unsupported internal role selection.' },
      { status: 400 }
    );
  }

  const desiredOwner =
    ensureHatRaw === 'owner'
      ? true
      : typeof partnerHatsInput?.owner === 'boolean'
        ? partnerHatsInput.owner
        : undefined;
  const desiredAdvertiser =
    ensureHatRaw === 'advertiser'
      ? true
      : typeof partnerHatsInput?.advertiser === 'boolean'
        ? partnerHatsInput.advertiser
        : undefined;
  const desiredDriver =
    ensureHatRaw === 'driver'
      ? true
      : typeof partnerHatsInput?.driver === 'boolean'
        ? partnerHatsInput.driver
        : undefined;

  if (
    desiredOwner === undefined &&
    desiredAdvertiser === undefined &&
    desiredDriver === undefined &&
    internalRoleRaw === null
  ) {
    return NextResponse.json(
      { error: 'No role changes were specified.' },
      { status: 400 }
    );
  }

  const changes: string[] = [];
  const nowIso = new Date().toISOString();

  // 1. Stackable Partner Hat: Listing Owner
  if (desiredOwner === true) {
    await ensurePartnerApplicationApproved(supabaseAdmin, {
      targetUserId,
      applicationType: 'business_owner',
      fullName: targetName,
      phone: targetPhone,
      hubId: targetHubId,
      locality: targetLocality,
      reviewerNotes: `Activated Listing Owner role by ${caller.displayName}`,
    });
    changes.push('+owner');
  } else if (desiredOwner === false) {
    await revokePartnerApplication(
      supabaseAdmin,
      targetUserId,
      'business_owner',
      caller.displayName
    );
    changes.push('-owner');
  }

  // 2. Stackable Partner Hat: Bulletin Advertiser
  if (desiredAdvertiser === true) {
    await ensurePartnerApplicationApproved(supabaseAdmin, {
      targetUserId,
      applicationType: 'advertiser',
      fullName: targetName,
      phone: targetPhone,
      hubId: targetHubId,
      locality: targetLocality,
      reviewerNotes: `Activated Bulletin Advertiser role by ${caller.displayName}`,
    });
    changes.push('+advertiser');
  } else if (desiredAdvertiser === false) {
    await revokePartnerApplication(
      supabaseAdmin,
      targetUserId,
      'advertiser',
      caller.displayName
    );
    changes.push('-advertiser');
  }

  // 3. Stackable Partner Hat: PnD Driver
  if (desiredDriver === true) {
    const { data: existingDriver } = await supabaseAdmin
      .from('drivers')
      .select('id')
      .eq('profile_id', targetUserId)
      .maybeSingle();

    if (existingDriver?.id) {
      await supabaseAdmin
        .from('drivers')
        .update({
          is_active: true,
          kyc_verified: true,
          kyc_status: 'verified',
          updated_at: nowIso,
        })
        .eq('id', existingDriver.id);
    } else {
      const resolvedHub = await resolveServiceHubByIdOrDefault(
        supabaseAdmin,
        targetHubId && isUuid(targetHubId) ? targetHubId : null
      );
      await supabaseAdmin.from('drivers').insert({
        profile_id: targetUserId,
        full_name: targetName,
        phone: targetPhone,
        hub_id: isUuid(resolvedHub.id) ? resolvedHub.id : null,
        is_active: true,
        is_online: false,
        kyc_verified: true,
        kyc_status: 'verified',
      });
    }
    changes.push('+driver');
  } else if (desiredDriver === false) {
    await supabaseAdmin
      .from('drivers')
      .update({
        is_active: false,
        is_online: false,
        updated_at: nowIso,
      })
      .eq('profile_id', targetUserId);
    await revokePartnerApplication(
      supabaseAdmin,
      targetUserId,
      'driver',
      caller.displayName
    );
    changes.push('-driver');
  }

  // 4. Internal platform role (`admin` | `hub_manager` | `mediator` | `none`)
  let nextProfileRole = currentRole;

  if (internalRoleRaw !== null) {
    if (internalRoleRaw === 'hub_manager') {
      const resolvedHub = await resolveServiceHubByIdOrDefault(
        supabaseAdmin,
        targetHubId && isUuid(targetHubId) ? targetHubId : null
      );
      const { data: existingHm } = await supabaseAdmin
        .from('hub_managers')
        .select('id')
        .eq('profile_id', targetUserId)
        .maybeSingle();

      if (existingHm?.id) {
        await supabaseAdmin
          .from('hub_managers')
          .update({ is_active: true })
          .eq('id', existingHm.id);
      } else if (isUuid(resolvedHub.id)) {
        await supabaseAdmin.from('hub_managers').insert({
          profile_id: targetUserId,
          hub_id: resolvedHub.id,
          is_active: true,
        });
      }
      nextProfileRole = 'hub_manager';
      changes.push('internal=hub_manager');
    } else {
      // Deactivate hub_managers row when leaving hub_manager
      if (currentRole === 'hub_manager' || internalRoleRaw === 'none') {
        await supabaseAdmin
          .from('hub_managers')
          .update({ is_active: false })
          .eq('profile_id', targetUserId);
      }
      if (internalRoleRaw === 'admin' || internalRoleRaw === 'mediator') {
        nextProfileRole = internalRoleRaw;
        changes.push(`internal=${internalRoleRaw}`);
      } else {
        // internalRole === 'none'
        if (
          currentRole === 'admin' ||
          currentRole === 'hub_manager' ||
          currentRole === 'mediator'
        ) {
          nextProfileRole = 'visitor';
          changes.push('internal=none');
        }
      }
    }
  }

  // 5. Recompute non-destructive `profiles.role` fallback if current role was revoked or promotable
  const [postAppsRes, postDriverRes] = await Promise.all([
    supabaseAdmin
      .from('partner_applications')
      .select('application_type')
      .eq('applicant_id', targetUserId)
      .eq('status', 'approved'),
    supabaseAdmin
      .from('drivers')
      .select('id, is_active, kyc_verified, kyc_status')
      .eq('profile_id', targetUserId)
      .maybeSingle(),
  ]);

  const approvedTypes = new Set(
    (Array.isArray(postAppsRes.data) ? postAppsRes.data : []).map((row) =>
      String(
        (row as { application_type?: string | null }).application_type || ''
      ).toLowerCase()
    )
  );
  const driverRow = postDriverRes.data as {
    id?: string;
    is_active?: boolean | null;
    kyc_verified?: boolean | null;
    kyc_status?: string | null;
  } | null;
  const hasActiveDriver = Boolean(
    driverRow?.id &&
      driverRow.is_active !== false &&
      (driverRow.kyc_verified === true ||
        String(driverRow.kyc_status || '').toLowerCase() === 'verified')
  );
  const hasApprovedOwner = approvedTypes.has('business_owner');
  const hasApprovedAdvertiser = approvedTypes.has('advertiser');

  const isInternalRole =
    nextProfileRole === 'admin' ||
    nextProfileRole === 'hub_manager' ||
    nextProfileRole === 'mediator';

  if (!isInternalRole) {
    const roleStillValid =
      (nextProfileRole === 'owner' && hasApprovedOwner) ||
      (nextProfileRole === 'advertiser' && hasApprovedAdvertiser) ||
      (nextProfileRole === 'driver' && hasActiveDriver);

    if (PROMOTABLE_BASE_ROLES.has(nextProfileRole) || !roleStillValid) {
      if (hasApprovedOwner) {
        nextProfileRole = 'owner';
      } else if (hasApprovedAdvertiser) {
        nextProfileRole = 'advertiser';
      } else if (hasActiveDriver) {
        nextProfileRole = 'driver';
      } else {
        nextProfileRole = 'visitor';
      }
    }
  }

  if (nextProfileRole !== currentRole) {
    const { error: roleUpdateErr } = await supabaseAdmin
      .from('profiles')
      .update({
        role: nextProfileRole,
        updated_at: nowIso,
      })
      .eq('id', targetUserId);

    if (roleUpdateErr) {
      return NextResponse.json(
        { error: `Failed to update user role: ${roleUpdateErr.message}` },
        { status: 500 }
      );
    }
  }

  // 6. Write immutable 13-column audit_logs entry
  try {
    await supabaseAdmin.from('audit_logs').insert({
      timestamp: nowIso,
      actor_id: caller.userId,
      actor_name: caller.displayName,
      actor_role: 'super_admin',
      workspace: 'super_admin',
      action: 'manage_user_roles',
      target_id: targetUserId,
      target_name: targetName,
      details: `Updated roles for ${targetName} (${changes.join(', ') || 'synced'}) -> primary role: ${nextProfileRole}`,
      target_table: 'profiles',
      metadata: {
        previous_role: currentRole,
        next_role: nextProfileRole,
        changes,
        ensure_partner_hat: ensureHatRaw,
        has_owner: hasApprovedOwner,
        has_advertiser: hasApprovedAdvertiser,
        has_driver: hasActiveDriver,
      },
    });
  } catch {
    // non-blocking audit log fallback
  }

  return NextResponse.json({
    ok: true,
    userId: targetUserId,
    role: nextProfileRole,
    changes,
    activePartnerHats: {
      owner: hasApprovedOwner,
      advertiser: hasApprovedAdvertiser,
      driver: hasActiveDriver,
    },
  });
}
