import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { isVerifiedSuperAdmin } from '@/lib/auth/super-admin';
import { normalizeSubscribablePlanRoles } from '@/lib/auth/role-registry';
import { getPublicSupabaseConfig } from '@/lib/env';
import {
  resolveEffectiveRoleValue,
  sanitizeViewAsRoleCookie,
} from '@/lib/role-override';

export type WorkspaceHatId =
  | 'owner'
  | 'staff'
  | 'driver'
  | 'mediator'
  | 'hub_manager'
  | 'advertiser'
  | 'admin'
  | 'super_admin'
  | 'master_control';

export type CanonicalWorkspaceHat =
  | 'owner'
  | 'staff'
  | 'driver'
  | 'mediator'
  | 'hub_manager'
  | 'advertiser'
  | 'master_control';

export interface WorkspaceAccessContext {
  isAuthenticated: boolean;
  userId: string | null;
  userEmail: string | null;
  fullName: string | null;
  actualRole: string;
  effectiveRole: string;
  isSuperAdmin: boolean;
  authorizedHats: CanonicalWorkspaceHat[];
  hatCounts: Partial<Record<CanonicalWorkspaceHat, number>>;
  managedHubIds: string[];
  /**
   * v38g: true when the auth/profile/hats lookup timed out or errored (e.g. Supabase under load),
   * so `authorizedHats` / `isAuthenticated` may be understated. Callers must not turn a degraded
   * lookup into a login/denied redirect — see `requireWorkspaceAccess`.
   */
  lookupDegraded?: boolean;
  isDeactivated?: boolean;
}

const ADMIN_ROLE_SET = new Set<string>([
  'admin',
  'super_admin',
  'listing_moderator',
  'verification_officer',
  'community_moderator',
  'customer_support',
  'finance_admin',
  'analytics_viewer',
]);

export function normalizeWorkspaceHatParam(
  raw: string | null | undefined
): CanonicalWorkspaceHat | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'owner' || cleaned === 'business') return 'owner';
  if (cleaned === 'staff') return 'staff';
  if (cleaned === 'driver') return 'driver';
  if (cleaned === 'mediator' || cleaned === 'dispatch_mediator') {
    return 'mediator';
  }
  if (cleaned === 'hub' || cleaned === 'hub_manager') return 'hub_manager';
  if (
    cleaned === 'advertiser' ||
    cleaned === 'bulletin' ||
    cleaned === 'bulletins'
  ) {
    return 'advertiser';
  }
  if (
    cleaned === 'master_control' ||
    cleaned === 'admin' ||
    cleaned === 'super_admin'
  ) {
    return 'master_control';
  }
  return null;
}

export function getWorkspaceRouteForHat(hat: CanonicalWorkspaceHat): string {
  switch (hat) {
    case 'owner':
      return '/workspace/owner';
    case 'staff':
      return '/workspace/staff';
    case 'driver':
      return '/workspace/driver';
    case 'mediator':
      return '/workspace/mediator';
    case 'hub_manager':
      return '/workspace/hub';
    case 'advertiser':
      return '/workspace/advertiser';
    case 'master_control':
      return '/admin';
  }
}

function extractFallbackAccessToken(
  allCookies: Array<{ name: string; value: string }>
): string | null {
  const direct = allCookies.find(
    (c) => c.name === 'sb-access-token' || c.name === 'supabase-auth-token'
  );
  if (direct?.value) {
    try {
      return decodeURIComponent(direct.value);
    } catch {
      return direct.value;
    }
  }

  // Reassemble chunked @supabase/ssr cookies (e.g. sb-<ref>-auth-token.0, .1, .2)
  const exactCookie = allCookies.find(
    (c) => /^sb-.*-auth-token$/.test(c.name) && c.value
  );
  let combinedRaw = exactCookie?.value || '';

  if (!combinedRaw) {
    const chunkedCookies = allCookies
      .filter((c) => /^sb-.*-auth-token\.\d+$/.test(c.name) && c.value)
      .sort((a, b) => {
        const idxA = Number(a.name.split('.').pop() || 0);
        const idxB = Number(b.name.split('.').pop() || 0);
        return idxA - idxB;
      });
    if (chunkedCookies.length > 0) {
      combinedRaw = chunkedCookies.map((c) => c.value).join('');
    }
  }

  if (!combinedRaw) return null;

  let rawVal = combinedRaw;
  try {
    rawVal = combinedRaw.startsWith('base64-')
      ? Buffer.from(combinedRaw.slice(7), 'base64').toString('utf8')
      : decodeURIComponent(combinedRaw);
  } catch {
    rawVal = combinedRaw;
  }

  try {
    const parsed = JSON.parse(rawVal) as
      | { access_token?: string }
      | [string, ...unknown[]];
    if (Array.isArray(parsed) && typeof parsed[0] === 'string') {
      return parsed[0];
    }
    if (
      parsed &&
      !Array.isArray(parsed) &&
      typeof parsed.access_token === 'string'
    ) {
      return parsed.access_token;
    }
  } catch {
    // ignore malformed cookie
  }

  return null;
}

/**
 * Resolves the authenticated user's canonical workspace hats from Supabase on the server.
 */
export async function resolveServerWorkspaceContext(
  options: { timeoutMs?: number } = {}
): Promise<WorkspaceAccessContext> {
  const { url: publicUrl, anonKey: publicAnonKey } = getPublicSupabaseConfig();
  const supabaseUrl = publicUrl || process.env.SUPABASE_URL || '';
  const supabaseAnonKey = publicAnonKey || process.env.SUPABASE_ANON_KEY || '';

  if (!supabaseUrl || !supabaseAnonKey) {
    // When Supabase is not configured in local/CI preview, return unauthenticated context
    return {
      isAuthenticated: false,
      userId: null,
      userEmail: null,
      fullName: null,
      actualRole: 'visitor',
      effectiveRole: 'visitor',
      isSuperAdmin: false,
      authorizedHats: [],
      hatCounts: {},
      managedHubIds: [],
    };
  }

  const cookieStore = await cookies();
  const allCookies = cookieStore.getAll();

  const ssrSupabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return allCookies;
      },
      setAll(cookiesToSet) {
        try {
          for (const c of cookiesToSet) {
            cookieStore.set(c.name, c.value, {
              ...c.options,
              sameSite: 'none',
              secure: true,
              partitioned: true,
              httpOnly: false,
            });
          }
        } catch {
          // Server Components cannot mutate response cookies directly
        }
      },
    },
  });

  // Server-only override (ops/testing): WORKSPACE_GUARD_TIMEOUT_MS caps the first-attempt budget.
  const envTimeoutMs = Number(process.env.WORKSPACE_GUARD_TIMEOUT_MS || '');
  const defaultTimeoutMs =
    options.timeoutMs ??
    (Number.isFinite(envTimeoutMs) && envTimeoutMs > 0
      ? envTimeoutMs
      : process.env.NODE_ENV === 'production'
        ? 5000
        : 15000);
  const withAuthTimeout = <T, F = T>(
    promise: PromiseLike<T>,
    fallback: F,
    ms = defaultTimeoutMs
  ): Promise<T | F> =>
    Promise.race([
      Promise.resolve(promise),
      new Promise<F>((resolve) => setTimeout(() => resolve(fallback), ms)),
    ]);

  let user: { id: string; email?: string | null } | null = null;
  let activeClient = ssrSupabase;
  // v38g: a timed-out or failed getUser() is "unknown", not "signed out".
  let authLookupFailed = false;
  const authTimeoutFallback = {
    data: { user: null },
    error: null,
  } as const;

  try {
    const res = await withAuthTimeout(
      ssrSupabase.auth.getUser(),
      authTimeoutFallback
    );
    const { data } = res;
    if (data?.user?.id) {
      user = data.user;
    } else if (res === authTimeoutFallback) {
      authLookupFailed = true;
    } else {
      // Auth 5xx / network (AuthRetryableFetchError) errors are transient; 4xx means a genuinely
      // missing or invalid session.
      const err = (res as { error?: { status?: number; name?: string } | null }).error;
      if (
        err &&
        (!err.status || err.status >= 500 || /retryable/i.test(err.name || ''))
      ) {
        authLookupFailed = true;
      }
    }
  } catch {
    authLookupFailed = true;
    // fallback to explicit token cookie below
  }

  if (!user) {
    const fallbackToken = extractFallbackAccessToken(allCookies);
    if (fallbackToken) {
      try {
        const tokenClient = createClient(supabaseUrl, supabaseAnonKey, {
          global: {
            headers: {
              Authorization: `Bearer ${fallbackToken}`,
            },
          },
          auth: {
            persistSession: false,
            autoRefreshToken: false,
          },
        });
        const { data } = await withAuthTimeout(
          tokenClient.auth.getUser(fallbackToken),
          { data: { user: null }, error: null }
        );
        if (data?.user?.id) {
          user = data.user;
          activeClient = tokenClient as unknown as typeof ssrSupabase;
        }
      } catch {
        // unauthenticated
      }
    }
  }

  if (!user?.id) {
    const hasAuthCookie = allCookies.some(
      (c) => c.name.startsWith('sb-') && c.name.includes('-auth-token')
    );
    return {
      isAuthenticated: false,
      userId: null,
      userEmail: null,
      fullName: null,
      actualRole: 'visitor',
      effectiveRole: 'visitor',
      isSuperAdmin: false,
      authorizedHats: [],
      hatCounts: {},
      managedHubIds: [],
      lookupDegraded: authLookupFailed && hasAuthCookie,
    };
  }

  const [
    profileRes,
    hatsRes,
    advertiserBulletinsRes,
    partnerAppsRes,
    activeSubsRes,
    linkedCivicRes,
  ] = await withAuthTimeout(
    Promise.allSettled([
      activeClient
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle(),
      activeClient.rpc('get_user_operational_hats', { p_user_id: user.id }),
      activeClient
        .from('bulletins')
        .select('id', { count: 'exact', head: true })
        .eq('author_id', user.id),
      activeClient
        .from('partner_applications')
        .select('application_type, status')
        .eq('applicant_id', user.id)
        .eq('status', 'approved'),
      activeClient
        .from('user_subscriptions')
        .select(
          'id, subscription_plans(applicable_roles, can_post_bulletin, monthly_bulletin_posts, is_default_free)'
        )
        .eq('user_id', user.id)
        .in('status', ['active', 'trialing'])
        .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`),
      activeClient
        .from('listing_civic_profiles')
        .select('listing_id', { count: 'exact', head: true })
        .contains('authorized_publisher_ids', [user.id]),
    ]),
    [
      { status: 'rejected', reason: 'timeout' },
      { status: 'rejected', reason: 'timeout' },
      { status: 'rejected', reason: 'timeout' },
      { status: 'rejected', reason: 'timeout' },
      { status: 'rejected', reason: 'timeout' },
      { status: 'rejected', reason: 'timeout' },
    ] as [
      PromiseSettledResult<{ data: unknown; error: unknown }>,
      PromiseSettledResult<{ data: unknown; error: unknown }>,
      PromiseSettledResult<{ count: number | null; error: unknown }>,
      PromiseSettledResult<{ data: unknown; error: unknown }>,
      PromiseSettledResult<{ data: unknown; error: unknown }>,
      PromiseSettledResult<{ count: number | null; error: unknown }>,
    ],
    defaultTimeoutMs
  );

  const profileRow =
    profileRes.status === 'fulfilled' && profileRes.value.data
      ? (profileRes.value.data as {
          role?: string | null;
          admin_role?: string | null;
          is_super_admin?: boolean | null;
          full_name?: string | null;
          is_active?: boolean | null;
        })
      : null;

  if (profileRow?.is_active === false) {
    return {
      isAuthenticated: false,
      userId: user.id,
      userEmail: user.email || null,
      fullName: profileRow?.full_name || null,
      actualRole: 'visitor',
      effectiveRole: 'visitor',
      isSuperAdmin: false,
      authorizedHats: [],
      hatCounts: {},
      managedHubIds: [],
      isDeactivated: true,
    };
  }

  const hatsPayload =
    hatsRes.status === 'fulfilled' &&
    !hatsRes.value.error &&
    hatsRes.value.data &&
    typeof hatsRes.value.data === 'object'
      ? (hatsRes.value.data as {
          platform_role?: string;
          owned_listings_count?: number;
          owned_vehicles_count?: number;
          active_staff_assignments?: Array<{ listing_id?: string }>;
          driver_profile?: Record<string, unknown> | null;
          managed_hubs?: Array<{ hub_id?: string }>;
        })
      : null;

  const lookupDegraded =
    profileRes.status !== 'fulfilled' ||
    Boolean(profileRes.value.error) ||
    hatsRes.status !== 'fulfilled' ||
    Boolean(hatsRes.value.error);

  const rawDbRole = String(
    profileRow?.admin_role ||
      profileRow?.role ||
      hatsPayload?.platform_role ||
      'visitor'
  )
    .trim()
    .toLowerCase();

  const verifiedSuper = isVerifiedSuperAdmin(
    user.email,
    rawDbRole,
    profileRow?.is_super_admin
  );

  const actualRole =
    rawDbRole === 'super_admin' || profileRow?.is_super_admin === true
      ? verifiedSuper
        ? 'super_admin'
        : 'visitor'
      : rawDbRole || 'visitor';

  const viewAsCookie = verifiedSuper
    ? sanitizeViewAsRoleCookie(cookieStore.get('view_as_role')?.value)
    : null;

  const effectiveRole =
    verifiedSuper && viewAsCookie
      ? resolveEffectiveRoleValue(actualRole, viewAsCookie, user.email)
      : actualRole;

  const ownedListingsCount = Number(hatsPayload?.owned_listings_count ?? 0);
  const ownedVehiclesCount = Number(hatsPayload?.owned_vehicles_count ?? 0);
  const ownerTotalCount = ownedListingsCount + ownedVehiclesCount;
  const staffAssignmentsCount = Array.isArray(
    hatsPayload?.active_staff_assignments
  )
    ? hatsPayload.active_staff_assignments.length
    : 0;
  const pendingStaffInvitesCount = Number(
    (hatsPayload as { pending_staff_invites_count?: number } | null)
      ?.pending_staff_invites_count ?? 0
  );
  const hasDriverProfile = Boolean(
    hatsPayload?.driver_profile &&
      typeof hatsPayload.driver_profile === 'object'
  );
  const managedHubIds = Array.isArray(hatsPayload?.managed_hubs)
    ? hatsPayload.managed_hubs
        .map((m) => String(m?.hub_id || '').trim())
        .filter(Boolean)
    : [];

  const bulletinsCount =
    advertiserBulletinsRes.status === 'fulfilled'
      ? Number(advertiserBulletinsRes.value.count ?? 0)
      : 0;
  const linkedCivicCount =
    linkedCivicRes.status === 'fulfilled' && !linkedCivicRes.value.error
      ? Number(linkedCivicRes.value.count ?? 0)
      : 0;

  const approvedPartnerTracks = new Set<string>();
  if (
    partnerAppsRes.status === 'fulfilled' &&
    Array.isArray(partnerAppsRes.value.data)
  ) {
    for (const app of partnerAppsRes.value.data as Array<{
      application_type?: string | null;
    }>) {
      if (app.application_type) {
        approvedPartnerTracks.add(app.application_type.toLowerCase());
      }
    }
  }

  let hasActiveOwnerSubscription = false;
  let hasActiveAdvertiserSubscription = false;
  if (
    activeSubsRes.status === 'fulfilled' &&
    Array.isArray(activeSubsRes.value.data)
  ) {
    for (const rawSub of activeSubsRes.value.data as Array<{
      subscription_plans?:
        | {
            applicable_roles?: unknown;
            can_post_bulletin?: boolean | null;
            monthly_bulletin_posts?: number | null;
            is_default_free?: boolean | null;
          }
        | Array<{
            applicable_roles?: unknown;
            can_post_bulletin?: boolean | null;
            monthly_bulletin_posts?: number | null;
            is_default_free?: boolean | null;
          }>
        | null;
    }>) {
      const plan = Array.isArray(rawSub.subscription_plans)
        ? rawSub.subscription_plans[0]
        : rawSub.subscription_plans;
      if (!plan || plan.is_default_free === true) continue;
      const roles = normalizeSubscribablePlanRoles(
        Array.isArray(plan.applicable_roles)
          ? (plan.applicable_roles as string[])
          : null,
        false
      );
      if (roles.includes('owner')) {
        hasActiveOwnerSubscription = true;
      }
      if (roles.includes('advertiser')) {
        hasActiveAdvertiserSubscription = true;
      }
      if (roles.length === 0) {
        if (
          plan.can_post_bulletin === true &&
          Number(plan.monthly_bulletin_posts ?? 0) > 0
        ) {
          hasActiveAdvertiserSubscription = true;
        }
        hasActiveOwnerSubscription = true;
      }
    }
  }

  const hasApprovedBusinessPartner =
    approvedPartnerTracks.has('business') ||
    approvedPartnerTracks.has('business_owner');
  const hasApprovedAdvertiserPartner =
    approvedPartnerTracks.has('advertiser') ||
    approvedPartnerTracks.has('bulletin_advertiser');

  const isRoleOverridden = Boolean(
    verifiedSuper && viewAsCookie && effectiveRole !== actualRole
  );
  const isEffectiveAdmin =
    ADMIN_ROLE_SET.has(effectiveRole) ||
    (!isRoleOverridden && verifiedSuper);

  const authorizedHats: CanonicalWorkspaceHat[] = [];
  const hatCounts: Partial<Record<CanonicalWorkspaceHat, number>> = {};

  if (isRoleOverridden) {
    if (effectiveRole === 'owner') {
      authorizedHats.push('owner');
    } else if (effectiveRole === 'staff') {
      authorizedHats.push('staff');
    } else if (effectiveRole === 'advertiser') {
      authorizedHats.push('advertiser');
    } else if (effectiveRole === 'driver') {
      authorizedHats.push('driver');
    } else if (effectiveRole === 'mediator') {
      authorizedHats.push('mediator');
    } else if (effectiveRole === 'hub_manager') {
      authorizedHats.push('mediator', 'hub_manager');
    } else if (ADMIN_ROLE_SET.has(effectiveRole)) {
      authorizedHats.push('mediator', 'master_control');
    }
  } else {
    if (
      ownerTotalCount > 0 ||
      effectiveRole === 'owner' ||
      hasApprovedBusinessPartner ||
      hasActiveOwnerSubscription ||
      isEffectiveAdmin
    ) {
      authorizedHats.push('owner');
      if (ownerTotalCount > 0) hatCounts.owner = ownerTotalCount;
    }

    if (
      staffAssignmentsCount > 0 ||
      pendingStaffInvitesCount > 0 ||
      effectiveRole === 'staff' ||
      isEffectiveAdmin
    ) {
      authorizedHats.push('staff');
      const totalStaffCount = staffAssignmentsCount + pendingStaffInvitesCount;
      if (totalStaffCount > 0) hatCounts.staff = totalStaffCount;
    }

    if (
      effectiveRole === 'advertiser' ||
      hasApprovedAdvertiserPartner ||
      hasActiveAdvertiserSubscription ||
      bulletinsCount > 0 ||
      linkedCivicCount > 0 ||
      isEffectiveAdmin
    ) {
      authorizedHats.push('advertiser');
      if (bulletinsCount > 0) hatCounts.advertiser = bulletinsCount;
    }

    if (
      hasDriverProfile ||
      effectiveRole === 'driver' ||
      approvedPartnerTracks.has('driver') ||
      isEffectiveAdmin
    ) {
      authorizedHats.push('driver');
    }

    if (
      effectiveRole === 'mediator' ||
      effectiveRole === 'hub_manager' ||
      managedHubIds.length > 0 ||
      isEffectiveAdmin
    ) {
      authorizedHats.push('mediator');
    }

    if (
      managedHubIds.length > 0 ||
      effectiveRole === 'hub_manager' ||
      isEffectiveAdmin
    ) {
      authorizedHats.push('hub_manager');
    }

    if (isEffectiveAdmin) {
      authorizedHats.push('master_control');
    }
  }

  return {
    isAuthenticated: true,
    userId: user.id,
    userEmail: user.email || null,
    fullName: profileRow?.full_name || null,
    actualRole,
    effectiveRole,
    isSuperAdmin: verifiedSuper,
    authorizedHats,
    hatCounts,
    managedHubIds,
    lookupDegraded,
  };
}

/**
 * Server-side workspace access guard.
 * 1. Verifies `supabase.auth.getUser()` on the server; unauthenticated visitors immediately
 *    `redirect('/login?next=' + encodeURIComponent(nextPath))`.
 * 2. Checks canonical access from Postgres (`profiles.role` / `is_super_admin`, active
 *    `staff_delegations`, active `drivers`, active `hub_managers`, owned listings/vehicles
 *    or partner access for `owner`/`advertiser`).
 * 3. Redirects unauthorized users server-side to `/workspace?denied=<hat>` BEFORE rendering
 *    any workspace component or shipping its client JS bundle.
 */
/** Retry budget for a degraded lookup (server-only override: WORKSPACE_GUARD_RETRY_TIMEOUT_MS). */
export function getGuardRetryTimeoutMs(): number {
  const v = Number(process.env.WORKSPACE_GUARD_RETRY_TIMEOUT_MS || '');
  return Number.isFinite(v) && v > 0 ? v : 15000;
}

export async function requireWorkspaceAccess(
  allowedHats: WorkspaceHatId[],
  nextPath: string
): Promise<WorkspaceAccessContext> {
  const normalizedAllowed = new Set<CanonicalWorkspaceHat>();
  for (const h of allowedHats) {
    const norm = normalizeWorkspaceHatParam(h);
    if (norm) normalizedAllowed.add(norm);
  }
  const allows = (c: WorkspaceAccessContext) =>
    Boolean(c.isAuthenticated && c.userId) &&
    Array.from(normalizedAllowed).some((hat) => c.authorizedHats.includes(hat));

  let ctx = await resolveServerWorkspaceContext();

  // v38g: a degraded lookup (auth/profile/hats timed out or errored under load) is retried once
  // with a longer budget instead of being treated as signed-out / denied. Redirecting here runs
  // in-stream (after loading.tsx streamed the shell), so a false denial both bounced a real
  // driver/owner to `/workspace?denied=…` and tore hydration (React #418).
  if (ctx.lookupDegraded && !allows(ctx)) {
    ctx = await resolveServerWorkspaceContext({ timeoutMs: getGuardRetryTimeoutMs() });
    if (ctx.lookupDegraded && !allows(ctx)) {
      throw new Error(
        'Workspace access check is temporarily unavailable. Please retry in a moment.'
      );
    }
  }

  if (ctx.isDeactivated) {
    redirect('/login?deactivated=1');
  }

  if (!ctx.isAuthenticated || !ctx.userId) {
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }

  const isAllowed = allows(ctx);

  if (!isAllowed) {
    const deniedKey = allowedHats[0] || 'workspace';
    redirect(`/workspace?denied=${encodeURIComponent(deniedKey)}`);
  }

  return ctx;
}
