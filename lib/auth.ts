'use client';

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import {
  clearLegacySupabaseLocalStorage,
  isBrowserEmbeddedHttps,
  isSupabaseConfigured,
  supabase,
} from '@/lib/supabase/client';
import {
  clearUnauthorizedViewRoleState,
  isVerifiedSuperAdmin,
} from '@/lib/auth/super-admin';
import { resolveInitialRole } from '@/lib/validators';
import {
  ACTIVE_HUB_SLUG_COOKIE_NAME,
  applyEffectiveRoleToProfile,
  type HubManagerPermissionsMap,
  isSuperUserRole,
  PREVIEW_HUB_SLUG_COOKIE_NAME,
  resolveEffectiveRoleValue,
  sanitizeViewAsRoleCookie,
} from '@/lib/role-override';
import { parseMapSettings } from '@/lib/map-settings';
import { purgeCustomerOfflineOtps } from '@/lib/offline/pwa-store';
import {
  clearPersistedCart,
  mergeGuestCartOnSignIn,
} from '@/lib/commerce/cart-store';
import {
  hardReloadToHome,
  requestServerSignOut,
  wipeClientAuthStorage,
} from '@/lib/auth/full-signout';

export const STORAGE_KEY_AUTH_SESSION = 'printswift_local_auth_session_v1';

export type UserRole =
  | 'visitor'
  | 'driver'
  | 'staff'
  | 'owner'
  | 'hub_manager'
  | 'admin'
  | 'super_admin';

export type SynchronizedRole =
  | 'visitor'
  | 'driver'
  | 'owner'
  | 'staff'
  | 'hub_manager'
  | 'admin'
  | 'super_admin'
  | 'listing_moderator'
  | 'verification_officer'
  | 'community_moderator'
  | 'customer_support'
  | 'finance_admin'
  | 'analytics_viewer';

export const WORKSPACE_AUTHORIZED_ROLES = new Set<string>([
  'driver',
  'owner',
  'staff',
  'hub_manager',
  'admin',
  'super_admin',
  'listing_moderator',
  'verification_officer',
  'community_moderator',
  'customer_support',
  'finance_admin',
  'analytics_viewer',
]);

export const ADMIN_AUTHORIZED_ROLES = new Set<string>([
  'admin',
  'super_admin',
  'listing_moderator',
  'verification_officer',
  'community_moderator',
  'customer_support',
  'finance_admin',
  'analytics_viewer',
]);

export function canRoleAccessWorkspace(role?: string | null): boolean {
  if (!role) return false;
  return WORKSPACE_AUTHORIZED_ROLES.has(String(role).trim().toLowerCase());
}

export function canRoleAccessAdmin(role?: string | null): boolean {
  if (!role) return false;
  return ADMIN_AUTHORIZED_ROLES.has(String(role).trim().toLowerCase());
}

const RESTRICTED_ROUTE_PREFIXES = [
  '/onboarding',
  '/workspace',
  '/admin',
  '/profile',
  '/activity',
  '/saved',
] as const;

const AUTH_ROUTE_PREFIXES = ['/login', '/signup'] as const;

function normalizeRoutePathname(pathname?: string | null): string {
  if (!pathname) return '/';
  const withoutQuery = pathname.split(/[?#]/)[0] || '/';
  const trimmed = withoutQuery.trim().toLowerCase();
  if (!trimmed || trimmed === '/') return '/';
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

function matchesRoutePrefixes(
  pathname: string | null | undefined,
  prefixes: readonly string[]
): boolean {
  const normalized = normalizeRoutePathname(pathname);
  return prefixes.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  );
}

/**
 * Returns true for authenticated/restricted routes (`/workspace/*`, `/admin*`,
 * `/profile*`, `/activity*`, `/saved`, `/onboarding`) where signing out must
 * redirect cleanly back to `/`.
 */
export function isRestrictedRoute(pathname?: string | null): boolean {
  return matchesRoutePrefixes(pathname, RESTRICTED_ROUTE_PREFIXES);
}

/**
 * Returns true for explicit auth routes (`/login`, `/signup`) and restricted routes
 * (`/onboarding`, `/workspace`, `/admin`, `/profile`, `/activity`, `/saved`, including subpaths).
 * Returns false for public/interactive routes (`/`, `/explore`, `/listing/*`, `/marketplace`,
 * `/bookings`, `/bulletin`, `/civic`, etc.) where sign-in updates client state in place.
 */
export function isRestrictedOrAuthRoute(pathname?: string | null): boolean {
  return (
    matchesRoutePrefixes(pathname, AUTH_ROUTE_PREFIXES) ||
    matchesRoutePrefixes(pathname, RESTRICTED_ROUTE_PREFIXES)
  );
}

let serverViewAsRoleOverride: string | null = null;

export function setServerViewAsRoleOverride(role?: string | null): void {
  serverViewAsRoleOverride = sanitizeViewAsRoleCookie(role);
}

export function getViewAsRoleCookie(): string | null {
  if (typeof document !== 'undefined') {
    const match = document.cookie
      .split('; ')
      .find((row) => row.startsWith('view_as_role='));
    if (match) {
      return sanitizeViewAsRoleCookie(
        decodeURIComponent(match.split('=')[1] || '')
      );
    }
  }
  return serverViewAsRoleOverride;
}

export function getPreviewHubSlugCookie(): string | null {
  if (typeof document !== 'undefined') {
    const cookiesList = document.cookie.split('; ');
    const previewMatch = cookiesList.find((row) =>
      row.startsWith(`${PREVIEW_HUB_SLUG_COOKIE_NAME}=`)
    );
    if (previewMatch) {
      const val = decodeURIComponent(previewMatch.split('=')[1] || '')
        .trim()
        .toLowerCase();
      if (val) return val;
    }
    const activeMatch = cookiesList.find((row) =>
      row.startsWith(`${ACTIVE_HUB_SLUG_COOKIE_NAME}=`)
    );
    if (activeMatch) {
      const val = decodeURIComponent(activeMatch.split('=')[1] || '')
        .trim()
        .toLowerCase();
      if (val) return val;
    }
  }
  if (typeof window !== 'undefined') {
    try {
      const stored =
        window.localStorage.getItem('psl_preview_hub_slug') ||
        window.localStorage.getItem('psl_active_hub_slug') ||
        window.localStorage.getItem('printswift_active_hub_slug_v1');
      if (stored && stored.trim()) return stored.trim().toLowerCase();
    } catch {
      // ignore storage errors
    }
  }
  return null;
}

export function getEffectiveRoleWithOverride(
  realRole: string,
  userEmail?: string | null
): SynchronizedRole {
  const normalizedReal = normalizeSynchronizedRole(realRole);
  if (
    normalizedReal === 'super_admin' &&
    !isVerifiedSuperAdmin(userEmail, normalizedReal)
  ) {
    clearUnauthorizedViewRoleState();
    return 'visitor';
  }
  if (normalizedReal !== 'super_admin') {
    clearUnauthorizedViewRoleState();
    return normalizedReal;
  }
  const cookieOverride = getViewAsRoleCookie();
  return normalizeSynchronizedRole(
    resolveEffectiveRoleValue(normalizedReal, cookieOverride, userEmail)
  );
}

export interface AuthState {
  user: User | null;
  session: Session | null;
  role: SynchronizedRole;
  realRole: SynchronizedRole;
  actual_role: SynchronizedRole;
  effective_role: SynchronizedRole;
  fullName: string | null;
  phone: string | null;
  avatarUrl: string | null;
  profile: Record<string, unknown> | null;
  defaultHubId: string | null;
  managedHubIds: string[];
  hubManagerPermissions: HubManagerPermissionsMap;
  canConfirmManualPaymentsByHub: Record<string, boolean>;
  canEditRatesByHub: Record<string, boolean>;
  isLoading: boolean;
}

const DEFAULT_AUTH_STATE: AuthState = {
  user: null,
  session: null,
  role: 'visitor',
  realRole: 'visitor',
  actual_role: 'visitor',
  effective_role: 'visitor',
  fullName: null,
  phone: null,
  avatarUrl: null,
  profile: null,
  defaultHubId: null,
  managedHubIds: [],
  hubManagerPermissions: {},
  canConfirmManualPaymentsByHub: {},
  canEditRatesByHub: {},
  isLoading: true,
};

let currentAuthState: AuthState = DEFAULT_AUTH_STATE;
let lastRawAuthSession: string | null = null;
let hasInitializedFromStorage = false;
let hasResolvedInitialSession = false;
let supabaseListenerInitialized = false;
let inflightRoleSyncUserId: string | null = null;
let lastDispatchedAuthUserId: string | null = null;
let lastSuperAdminSyncedUserId: string | null = null;
let isHandlingStaleTokenSignOut = false;
const authListeners = new Set<() => void>();

function normalizeSynchronizedRole(raw?: unknown): SynchronizedRole {
  const val = String(raw || '')
    .trim()
    .toLowerCase();
  if (WORKSPACE_AUTHORIZED_ROLES.has(val)) {
    return val as SynchronizedRole;
  }
  return 'visitor';
}

function extractFallbackRoleFromUser(user: User | null): SynchronizedRole {
  if (!user) return 'visitor';
  const initialRole = resolveInitialRole(user.email);
  if (initialRole === 'super_admin') {
    return 'super_admin';
  }
  if (!user.user_metadata) return initialRole;
  const meta = user.user_metadata;
  return normalizeSynchronizedRole(
    meta.admin_role || meta.role || meta.role_type || initialRole
  );
}

function extractFallbackNameFromUser(user: User | null): string | null {
  if (!user) return null;
  const metaName =
    (user.user_metadata?.full_name as string | undefined) ||
    (user.user_metadata?.name as string | undefined);
  if (metaName && metaName.trim()) return metaName.trim();
  if (user.email) return user.email.split('@')[0];
  return null;
}

function extractFallbackAvatarFromUser(user: User | null): string | null {
  if (!user?.user_metadata) return null;
  const raw =
    (user.user_metadata.avatar_url as string | undefined) ||
    (user.user_metadata.picture as string | undefined);
  return raw && raw.trim() ? raw.trim() : null;
}

function syncAuthSnapshotFromStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_AUTH_SESSION);
    if (raw === lastRawAuthSession) {
      return;
    }
    lastRawAuthSession = raw;
    if (!raw) {
      currentAuthState = {
        ...DEFAULT_AUTH_STATE,
        isLoading: !hasResolvedInitialSession && isSupabaseConfigured(),
      };
      return;
    }
    const parsed = JSON.parse(raw) as Partial<AuthState>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      ('user' in parsed || 'session' in parsed)
    ) {
      const nextUser = parsed.user ?? null;
      const nextSession = parsed.session ?? null;
      const nextLoading = Boolean(
        parsed.isLoading ?? (!nextUser && !nextSession && !hasResolvedInitialSession && isSupabaseConfigured())
      );
      const userEmail = nextUser?.email ?? nextSession?.user?.email ?? null;
      const rawCandidateRole: SynchronizedRole = parsed.actual_role
        ? normalizeSynchronizedRole(parsed.actual_role)
        : parsed.realRole
          ? normalizeSynchronizedRole(parsed.realRole)
          : parsed.role
            ? normalizeSynchronizedRole(parsed.role)
            : extractFallbackRoleFromUser(nextUser);
      const isVerifiedSuper = isVerifiedSuperAdmin(
        userEmail,
        rawCandidateRole
      );

      const resolvedRealRole: SynchronizedRole =
        rawCandidateRole === 'super_admin'
          ? isVerifiedSuper
            ? 'super_admin'
            : 'visitor'
          : rawCandidateRole;

      if (!isVerifiedSuper || resolvedRealRole !== 'super_admin') {
        clearUnauthorizedViewRoleState();
      }

      const effectiveRole = getEffectiveRoleWithOverride(
        resolvedRealRole,
        userEmail
      );
      const nextFullName =
        parsed.fullName ?? extractFallbackNameFromUser(nextUser);
      const nextPhone =
        typeof parsed.phone === 'string' && parsed.phone.trim()
          ? parsed.phone.trim()
          : null;
      const nextAvatarUrl = parsed.avatarUrl ?? null;
      const nextProfile =
        parsed.profile && typeof parsed.profile === 'object'
          ? (parsed.profile as Record<string, unknown>)
          : null;
      const nextDefaultHubId =
        typeof parsed.defaultHubId === 'string' && parsed.defaultHubId.trim()
          ? parsed.defaultHubId.trim()
          : null;
      const nextManagedHubIds = Array.isArray(parsed.managedHubIds)
        ? parsed.managedHubIds
            .map((id) => String(id || '').trim())
            .filter(Boolean)
        : [];
      const nextCanConfirmMap =
        parsed.canConfirmManualPaymentsByHub &&
        typeof parsed.canConfirmManualPaymentsByHub === 'object'
          ? (parsed.canConfirmManualPaymentsByHub as Record<string, boolean>)
          : {};
      const nextCanEditRatesMap =
        parsed.canEditRatesByHub && typeof parsed.canEditRatesByHub === 'object'
          ? (parsed.canEditRatesByHub as Record<string, boolean>)
          : {};
      const nextHubManagerPermissions: HubManagerPermissionsMap =
        parsed.hubManagerPermissions &&
        typeof parsed.hubManagerPermissions === 'object'
          ? (parsed.hubManagerPermissions as HubManagerPermissionsMap)
          : {};
      for (const hid of nextManagedHubIds) {
        if (!nextHubManagerPermissions[hid]) {
          nextHubManagerPermissions[hid] = {
            can_confirm_manual_payments: Boolean(nextCanConfirmMap[hid]),
            can_edit_rates: Boolean(nextCanEditRatesMap[hid]),
          };
        }
      }

      if (!nextUser && !nextSession && !nextLoading) {
        currentAuthState = {
          ...DEFAULT_AUTH_STATE,
          isLoading: false,
        };
      } else {
        currentAuthState = {
          user: nextUser,
          session: nextSession,
          role: effectiveRole,
          realRole: resolvedRealRole,
          actual_role: resolvedRealRole,
          effective_role: effectiveRole,
          fullName: nextFullName,
          phone: nextPhone,
          avatarUrl: nextAvatarUrl,
          profile: nextProfile,
          defaultHubId: nextDefaultHubId,
          managedHubIds: nextManagedHubIds,
          hubManagerPermissions: nextHubManagerPermissions,
          canConfirmManualPaymentsByHub: nextCanConfirmMap,
          canEditRatesByHub: nextCanEditRatesMap,
          isLoading: nextLoading,
        };
        if (
          typeof document !== 'undefined' &&
          nextSession?.access_token &&
          nextSession.access_token.trim()
        ) {
          const isEmbedded = isBrowserEmbeddedHttps();
          const cookieSuffix = isEmbedded
            ? '; SameSite=None; Secure; Partitioned'
            : '; SameSite=Lax';
          document.cookie = `sb-access-token=${encodeURIComponent(
            nextSession.access_token.trim()
          )}; path=/; max-age=604800${cookieSuffix}`;
        }
      }
    } else {
      currentAuthState = {
        ...DEFAULT_AUTH_STATE,
        isLoading: !hasResolvedInitialSession && isSupabaseConfigured(),
      };
    }
  } catch {
    currentAuthState = {
      ...DEFAULT_AUTH_STATE,
      isLoading: !hasResolvedInitialSession && isSupabaseConfigured(),
    };
  }
}

function getAuthSnapshot(): AuthState {
  if (typeof window === 'undefined') return DEFAULT_AUTH_STATE;
  if (!hasInitializedFromStorage) {
    hasInitializedFromStorage = true;
    syncAuthSnapshotFromStorage();
  }
  return currentAuthState;
}

function getAuthServerSnapshot(): AuthState {
  return DEFAULT_AUTH_STATE;
}

function subscribeAuth(callback: () => void): () => void {
  if (typeof window !== 'undefined' && !hasInitializedFromStorage) {
    hasInitializedFromStorage = true;
    syncAuthSnapshotFromStorage();
  }
  authListeners.add(callback);
  const handleStorage = (ev: StorageEvent) => {
    if (ev.key === STORAGE_KEY_AUTH_SESSION || ev.key === null) {
      syncAuthSnapshotFromStorage();
      callback();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorage);
  }
  return () => {
    authListeners.delete(callback);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage);
    }
  };
}

export function setAuthStoreState(
  next: Partial<AuthState> | ((prev: AuthState) => AuthState)
): void {
  const prev = getAuthSnapshot();
  const resolvedRaw: AuthState =
    typeof next === 'function'
      ? next(prev)
      : {
          ...prev,
          ...next,
        };

  const activeEmail =
    resolvedRaw.user?.email ?? resolvedRaw.session?.user?.email ?? null;

  const rawCandidateRole: SynchronizedRole = resolvedRaw.user
    ? normalizeSynchronizedRole(
        resolvedRaw.actual_role ||
          resolvedRaw.realRole ||
          resolvedRaw.role ||
          extractFallbackRoleFromUser(resolvedRaw.user)
      )
    : 'visitor';
  const isVerifiedSuper = isVerifiedSuperAdmin(activeEmail, rawCandidateRole);

  const computedRealRole: SynchronizedRole = resolvedRaw.user
    ? rawCandidateRole === 'super_admin'
      ? isVerifiedSuper
        ? 'super_admin'
        : 'visitor'
      : rawCandidateRole
    : 'visitor';

  if (
    resolvedRaw.user &&
    (!isVerifiedSuper || computedRealRole !== 'super_admin')
  ) {
    clearUnauthorizedViewRoleState();
  }

  const effectiveRole: SynchronizedRole = resolvedRaw.user
    ? getEffectiveRoleWithOverride(computedRealRole, activeEmail)
    : 'visitor';

  const resolved: AuthState = {
    user: resolvedRaw.user ?? null,
    session: resolvedRaw.session ?? null,
    role: effectiveRole,
    realRole: computedRealRole,
    actual_role: computedRealRole,
    effective_role: effectiveRole,
    fullName: resolvedRaw.user
      ? (resolvedRaw.fullName ?? extractFallbackNameFromUser(resolvedRaw.user))
      : null,
    phone: resolvedRaw.user ? (resolvedRaw.phone ?? null) : null,
    avatarUrl: resolvedRaw.user ? (resolvedRaw.avatarUrl ?? null) : null,
    profile: resolvedRaw.user ? (resolvedRaw.profile ?? null) : null,
    defaultHubId: resolvedRaw.user ? (resolvedRaw.defaultHubId ?? null) : null,
    managedHubIds: resolvedRaw.user
      ? Array.isArray(resolvedRaw.managedHubIds)
        ? resolvedRaw.managedHubIds
        : []
      : [],
    hubManagerPermissions: resolvedRaw.user
      ? resolvedRaw.hubManagerPermissions || {}
      : {},
    canConfirmManualPaymentsByHub: resolvedRaw.user
      ? resolvedRaw.canConfirmManualPaymentsByHub || {}
      : {},
    canEditRatesByHub: resolvedRaw.user
      ? resolvedRaw.canEditRatesByHub || {}
      : {},
    isLoading: Boolean(resolvedRaw.isLoading),
  };

  if (
    prev.user === resolved.user &&
    prev.session === resolved.session &&
    prev.role === resolved.role &&
    prev.realRole === resolved.realRole &&
    prev.effective_role === resolved.effective_role &&
    prev.fullName === resolved.fullName &&
    prev.phone === resolved.phone &&
    prev.avatarUrl === resolved.avatarUrl &&
    prev.profile === resolved.profile &&
    prev.defaultHubId === resolved.defaultHubId &&
    JSON.stringify(prev.managedHubIds) ===
      JSON.stringify(resolved.managedHubIds) &&
    JSON.stringify(prev.hubManagerPermissions) ===
      JSON.stringify(resolved.hubManagerPermissions) &&
    JSON.stringify(prev.canConfirmManualPaymentsByHub) ===
      JSON.stringify(resolved.canConfirmManualPaymentsByHub) &&
    JSON.stringify(prev.canEditRatesByHub) ===
      JSON.stringify(resolved.canEditRatesByHub) &&
    prev.isLoading === resolved.isLoading
  ) {
    return;
  }

  currentAuthState =
    !resolved.user && !resolved.session && !resolved.isLoading
      ? { ...DEFAULT_AUTH_STATE, isLoading: false }
      : resolved;

  if (typeof window !== 'undefined') {
    try {
      if (!resolved.user && !resolved.session) {
        window.localStorage.removeItem(STORAGE_KEY_AUTH_SESSION);
        lastRawAuthSession = null;
        if (typeof document !== 'undefined') {
          const isEmbedded = isBrowserEmbeddedHttps();
          if (isEmbedded) {
            document.cookie =
              'sb-access-token=; path=/; max-age=0; SameSite=None; Secure; Partitioned';
          }
          document.cookie =
            'sb-access-token=; path=/; max-age=0; SameSite=Lax';
        }
      } else {
        const serialized = JSON.stringify({
          user: resolved.user,
          session: resolved.session,
          role: resolved.effective_role,
          realRole: resolved.realRole,
          actual_role: resolved.actual_role,
          effective_role: resolved.effective_role,
          fullName: resolved.fullName,
          phone: resolved.phone,
          avatarUrl: resolved.avatarUrl,
          defaultHubId: resolved.defaultHubId,
          managedHubIds: resolved.managedHubIds,
          hubManagerPermissions: resolved.hubManagerPermissions,
          canConfirmManualPaymentsByHub: resolved.canConfirmManualPaymentsByHub,
          canEditRatesByHub: resolved.canEditRatesByHub,
          isLoading: false,
        });
        window.localStorage.setItem(STORAGE_KEY_AUTH_SESSION, serialized);
        lastRawAuthSession = serialized;
      }
      hasInitializedFromStorage = true;
    } catch {
      // ignore quota errors
    }
  }
  authListeners.forEach((listener) => listener());
}

/**
 * Fetches the authenticated user's `role`, `full_name`, and `map_settings` from `public.profiles`
 * and stores them globally in the auth state with `view_as_role` cookie override applied.
 */
export async function syncAuthenticatedProfileRole(
  user: User | null,
  session: Session | null,
  forceRefresh = false
): Promise<void> {
  if (!user?.id) {
    setAuthStoreState({ ...DEFAULT_AUTH_STATE, isLoading: false });
    return;
  }

  if (!forceRefresh && inflightRoleSyncUserId === user.id) {
    return;
  }

  const initialRoleFromEmail = resolveInitialRole(
    session?.user?.email || user.email
  );
  const fallbackRole =
    initialRoleFromEmail === 'super_admin'
      ? 'super_admin'
      : extractFallbackRoleFromUser(user);
  const fallbackName = extractFallbackNameFromUser(user);

  if (!isSupabaseConfigured()) {
    setAuthStoreState((prev) => {
      const realRole =
        initialRoleFromEmail === 'super_admin'
          ? 'super_admin'
          : prev.realRole !== 'visitor'
            ? prev.realRole
            : fallbackRole;
      const effectiveRole = getEffectiveRoleWithOverride(realRole);
      return {
        ...prev,
        user,
        session,
        role: effectiveRole,
        realRole,
        actual_role: realRole,
        effective_role: effectiveRole,
        fullName: prev.fullName || fallbackName,
        isLoading: false,
      };
    });
    return;
  }

  inflightRoleSyncUserId = user.id;
  try {
    const [profileRes, hubManagersRes, activeHubsRes] = await Promise.all([
      supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle(),
      Promise.resolve(
        supabase
          .from('hub_managers')
          .select(
            'hub_id, can_confirm_manual_payments, can_edit_rates, is_active'
          )
          .eq('profile_id', user.id)
          .eq('is_active', true)
      ).catch(() => ({ data: null, error: null })),
      Promise.resolve(
        supabase
          .from('service_hubs')
          .select('id, slug, status')
          .in('status', ['active', 'coming_soon'])
          .order('sort_order', { ascending: true })
      ).catch(() => ({ data: null, error: null })),
    ]);

    const managedHubIds: string[] = [];
    const hubManagerPermissions: HubManagerPermissionsMap = {};
    const canConfirmManualPaymentsByHub: Record<string, boolean> = {};
    const canEditRatesByHub: Record<string, boolean> = {};

    if (!hubManagersRes.error && Array.isArray(hubManagersRes.data)) {
      for (const hm of hubManagersRes.data as Array<{
        hub_id?: string | null;
        can_confirm_manual_payments?: boolean | null;
        can_edit_rates?: boolean | null;
        is_active?: boolean | null;
      }>) {
        if (!hm.hub_id || hm.is_active === false) continue;
        const hid = String(hm.hub_id).trim();
        if (!hid) continue;
        if (!managedHubIds.includes(hid)) {
          managedHubIds.push(hid);
        }
        const canConfirm = Boolean(hm.can_confirm_manual_payments);
        const canEdit = Boolean(hm.can_edit_rates);
        canConfirmManualPaymentsByHub[hid] = canConfirm;
        canEditRatesByHub[hid] = canEdit;
        hubManagerPermissions[hid] = {
          can_confirm_manual_payments: canConfirm,
          can_edit_rates: canEdit,
        };
      }
    }

    const profileData = profileRes.data;
    const profileError = profileRes.error;

    if (!profileError && profileData) {
      const row = profileData as {
        is_active?: boolean | null;
        role?: string | null;
        role_type?: string | null;
        admin_role?: string | null;
        is_super_admin?: boolean | null;
        full_name?: string | null;
        name?: string | null;
        phone?: string | null;
        avatar_url?: string | null;
        map_settings?: unknown;
        default_hub_id?: string | null;
      };

      if (row.is_active === false) {
        await supabase.auth.signOut();
        setAuthStoreState({ ...DEFAULT_AUTH_STATE, isLoading: false });
        if (typeof window !== 'undefined') {
          const deactMsg =
            'This account has been deactivated. Contact DD oodle Support to reactivate.';
          try {
            const { toast } = await import('@/components/ui/ToastProvider');
            toast.error(deactMsg);
          } catch {
            // fallback
          }
          window.dispatchEvent(new CustomEvent('printswift:account-deactivated'));
        }
        return;
      }

      const rawDbRole = normalizeSynchronizedRole(
        row.admin_role ||
          row.role ||
          row.role_type ||
          fallbackRole ||
          initialRoleFromEmail
      );
      const isVerifiedSuper = isVerifiedSuperAdmin(
        session?.user?.email || user.email,
        rawDbRole,
        row.is_super_admin
      );
      const actualRole: SynchronizedRole =
        rawDbRole === 'super_admin' || row.is_super_admin === true
          ? isVerifiedSuper
            ? 'super_admin'
            : 'visitor'
          : rawDbRole;

      if (!isVerifiedSuper) {
        clearUnauthorizedViewRoleState();
      }

      const viewAsCookie = isVerifiedSuper ? getViewAsRoleCookie() : null;
      const effectiveRole: SynchronizedRole =
        isVerifiedSuper && viewAsCookie
          ? normalizeSynchronizedRole(
              resolveEffectiveRoleValue(
                actualRole,
                viewAsCookie,
                session?.user?.email || user.email
              )
            )
          : actualRole;

      const enrichedProfile = {
        ...row,
        actual_role: actualRole,
        effective_role: effectiveRole,
        role: effectiveRole,
      };

      const resolvedName =
        (enrichedProfile.full_name || enrichedProfile.name || fallbackName || '').trim() ||
        null;
      const resolvedPhone = (enrichedProfile.phone || '').trim() || null;
      const resolvedAvatar = (enrichedProfile.avatar_url || '').trim() || null;
      const resolvedDefaultHubId =
        typeof row.default_hub_id === 'string' && row.default_hub_id.trim()
          ? row.default_hub_id.trim()
          : null;

      // Sync persisted profile map_settings to local state if configured
      const remoteMapSettings = parseMapSettings(enrichedProfile.map_settings);
      if (remoteMapSettings?.configured && typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(
            'printswift_local_custom_default_center_v1',
            JSON.stringify({
              lat: remoteMapSettings.lat,
              lng: remoteMapSettings.lng,
            })
          );
          window.dispatchEvent(
            new CustomEvent('printswift:map-settings-updated', {
              detail: remoteMapSettings,
            })
          );
        } catch {
          // ignore storage errors
        }
      }

      // When super_admin or admin previews as hub_manager, grant preview access to active hubs
      if (
        (actualRole === 'super_admin' || actualRole === 'admin') &&
        !activeHubsRes.error &&
        Array.isArray(activeHubsRes.data)
      ) {
        const previewSlug = getPreviewHubSlugCookie();
        const activeHubRows = (
          activeHubsRes.data as Array<{
            id?: string | null;
            slug?: string | null;
            status?: string | null;
          }>
        ).filter((h) => h.id && h.status === 'active');

        // Put the previewed hub ID first so it is the initial selected hub
        if (previewSlug) {
          const matchedPreview = activeHubRows.find(
            (h) => String(h.slug || '').toLowerCase() === previewSlug
          );
          if (matchedPreview?.id) {
            const pid = String(matchedPreview.id).trim();
            if (!managedHubIds.includes(pid)) {
              managedHubIds.unshift(pid);
            }
          }
        }

        for (const h of activeHubRows) {
          const hid = String(h.id || '').trim();
          if (!hid) continue;
          if (!managedHubIds.includes(hid)) {
            managedHubIds.push(hid);
          }
          if (!hubManagerPermissions[hid]) {
            hubManagerPermissions[hid] = {
              can_confirm_manual_payments: Boolean(
                canConfirmManualPaymentsByHub[hid]
              ),
              can_edit_rates: Boolean(canEditRatesByHub[hid]),
            };
          }
        }
      }

      setAuthStoreState({
        user,
        session,
        role: enrichedProfile.role,
        realRole: enrichedProfile.actual_role,
        actual_role: enrichedProfile.actual_role,
        effective_role: enrichedProfile.effective_role,
        fullName: resolvedName,
        phone: resolvedPhone,
        avatarUrl: resolvedAvatar,
        profile: enrichedProfile as Record<string, unknown>,
        defaultHubId: resolvedDefaultHubId,
        managedHubIds,
        hubManagerPermissions,
        canConfirmManualPaymentsByHub,
        canEditRatesByHub,
        isLoading: false,
      });
      return;
    }
  } catch {
    // Fallback to resolveInitialRole(session.user.email) / user_metadata if profiles query fails
  } finally {
    if (inflightRoleSyncUserId === user.id) {
      inflightRoleSyncUserId = null;
    }
  }

  const fallbackAvatar = extractFallbackAvatarFromUser(user);
  const fallbackPhone =
    typeof user.user_metadata?.phone === 'string' &&
    user.user_metadata.phone.trim()
      ? user.user_metadata.phone.trim()
      : user.phone?.trim() || null;
  setAuthStoreState((prev) => {
    const isSameUser = prev.user?.id === user.id;
    const realRole =
      initialRoleFromEmail === 'super_admin'
        ? 'super_admin'
        : isSameUser && prev.realRole !== 'visitor'
          ? prev.realRole
          : fallbackRole;
    const effectiveRole = getEffectiveRoleWithOverride(realRole, user.email);
    return {
      user,
      session,
      role: effectiveRole,
      realRole,
      actual_role: realRole,
      effective_role: effectiveRole,
      fullName: (isSameUser ? prev.fullName : null) || fallbackName,
      phone: (isSameUser ? prev.phone : null) || fallbackPhone,
      avatarUrl: (isSameUser ? prev.avatarUrl : null) || fallbackAvatar,
      profile: isSameUser ? prev.profile : null,
      defaultHubId: isSameUser ? prev.defaultHubId : null,
      managedHubIds: isSameUser ? prev.managedHubIds : [],
      hubManagerPermissions: isSameUser ? prev.hubManagerPermissions : {},
      canConfirmManualPaymentsByHub: isSameUser
        ? prev.canConfirmManualPaymentsByHub
        : {},
      canEditRatesByHub: isSameUser ? prev.canEditRatesByHub : {},
      isLoading: false,
    };
  });
}

async function syncSuperAdminRoleOnceForSession(
  user: User | null,
  session: Session | null
): Promise<void> {
  if (typeof window === 'undefined' || !user?.id || !isSupabaseConfigured()) {
    return;
  }
  if (lastSuperAdminSyncedUserId === user.id) {
    return;
  }
  lastSuperAdminSyncedUserId = user.id;

  try {
    const token = session?.access_token?.trim() || '';
    const res = await fetch('/api/auth/sync-superadmin', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) return;
    const payload = (await res.json().catch(() => null)) as {
      ok?: boolean;
      promoted?: boolean;
    } | null;
    if (payload?.promoted === true) {
      await syncAuthenticatedProfileRole(user, session, true);
    }
  } catch {
    // Non-fatal; keep auth flow uninterrupted
  }
}

export async function checkUserNeedsOnboarding(
  userId: string
): Promise<boolean> {
  if (!userId || !isSupabaseConfigured()) return false;
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (error || !data) return true;
    const record = data as {
      role?: string | null;
      role_type?: string | null;
      full_name?: string | null;
    };
    return !record.role && !record.role_type && !record.full_name;
  } catch {
    return false;
  }
}

export interface UseAuthResult extends AuthState {
  setAuthState: (
    next: Partial<AuthState> | ((prev: AuthState) => AuthState)
  ) => void;
  refreshProfileRole: () => Promise<void>;
  signOut: () => Promise<void>;
}

/**
 * Persistent authentication state hook synchronized with Supabase auth.onAuthStateChange()
 * and automatic `public.profiles` effective_role & full_name resolution.
 */
export function useAuth(): UseAuthResult {
  const state = useSyncExternalStore(
    subscribeAuth,
    getAuthSnapshot,
    getAuthServerSnapshot
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleProfileUpdated = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          fullName?: string;
          phone?: string;
          avatarUrl?: string;
          role?: string;
        }>
      ).detail;
      if (!detail) return;
      const snap = getAuthSnapshot();
      if (snap.user) {
        const emailRole = resolveInitialRole(snap.user.email);
        const realRole =
          emailRole === 'super_admin'
            ? 'super_admin'
            : detail.role
              ? normalizeSynchronizedRole(detail.role)
              : snap.realRole;
        const effectiveRole = getEffectiveRoleWithOverride(realRole);
        setAuthStoreState({
          ...snap,
          fullName: detail.fullName || snap.fullName,
          phone: detail.phone !== undefined ? detail.phone || null : snap.phone,
          avatarUrl: detail.avatarUrl ?? snap.avatarUrl,
          profile: snap.profile
            ? {
                ...snap.profile,
                ...(detail.fullName ? { full_name: detail.fullName } : {}),
                ...(detail.phone !== undefined ? { phone: detail.phone } : {}),
                ...(detail.avatarUrl !== undefined
                  ? { avatar_url: detail.avatarUrl }
                  : {}),
              }
            : snap.profile,
          realRole,
          role: effectiveRole,
          effective_role: effectiveRole,
        });
      }
    };

    window.addEventListener('printswift:profile-updated', handleProfileUpdated);

    if (!isSupabaseConfigured()) {
      hasResolvedInitialSession = true;
      setAuthStoreState((prev) =>
        prev.isLoading ? { ...prev, isLoading: false } : prev
      );
      return () => {
        window.removeEventListener(
          'printswift:profile-updated',
          handleProfileUpdated
        );
      };
    }

    if (supabaseListenerInitialized) {
      return () => {
        window.removeEventListener(
          'printswift:profile-updated',
          handleProfileUpdated
        );
      };
    }

    supabaseListenerInitialized = true;

    const cleanOutStaleSessionOnce = async () => {
      if (isHandlingStaleTokenSignOut) return;
      isHandlingStaleTokenSignOut = true;
      hasResolvedInitialSession = true;
      lastDispatchedAuthUserId = null;
      lastSuperAdminSyncedUserId = null;
      try {
        await purgeCustomerOfflineOtps();
      } catch {
        // non-fatal
      }
      clearPersistedCart();
      clearUnauthorizedViewRoleState();
      clearLegacySupabaseLocalStorage();
      wipeClientAuthStorage();
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        // ignore local signout error
      }
      try {
        await requestServerSignOut();
      } catch {
        // ignore network error
      }
      setAuthStoreState({ ...DEFAULT_AUTH_STATE, isLoading: false });
      isHandlingStaleTokenSignOut = false;
    };

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        hasResolvedInitialSession = true;
        if (error) {
          const msg = `${error.name || ''} ${error.message || ''}`;
          if (/refresh_token|invalid.*token|jwt|session_not_found/i.test(msg)) {
            void cleanOutStaleSessionOnce();
            return;
          }
        }
        if (data?.session?.user) {
          const nextUser = data.session.user;
          lastDispatchedAuthUserId = nextUser.id;
          mergeGuestCartOnSignIn(nextUser.id);
          const initialRole = resolveInitialRole(nextUser.email);
          setAuthStoreState((prev) => {
            const isSameUser = prev.user?.id === nextUser.id;
            if (!isSameUser && typeof window !== 'undefined') {
              try {
                window.localStorage.removeItem('printswift:optimistic-profile');
              } catch {
                // ignore storage errors
              }
            }
            const realRole =
              initialRole === 'super_admin'
                ? 'super_admin'
                : isSameUser
                  ? prev.realRole
                  : extractFallbackRoleFromUser(nextUser);
            const effectiveRole = normalizeSynchronizedRole(
              resolveEffectiveRoleValue(
                realRole,
                getViewAsRoleCookie(),
                nextUser.email
              )
            );
            return {
              ...(isSameUser ? prev : { ...DEFAULT_AUTH_STATE, isLoading: false }),
              user: nextUser,
              session: data.session,
              fullName:
                (isSameUser ? prev.fullName : null) ||
                extractFallbackNameFromUser(nextUser),
              avatarUrl:
                (isSameUser ? prev.avatarUrl : null) ||
                extractFallbackAvatarFromUser(nextUser),
              realRole,
              actual_role: realRole,
              role: effectiveRole,
              effective_role: effectiveRole,
              isLoading: false,
            };
          });
          void syncAuthenticatedProfileRole(nextUser, data.session, true);
          void syncSuperAdminRoleOnceForSession(nextUser, data.session);
        } else {
          // No active @supabase/ssr cookie session — clear any stale localStorage snapshot cleanly
          lastDispatchedAuthUserId = null;
          lastSuperAdminSyncedUserId = null;
          if (getAuthSnapshot().user) {
            void cleanOutStaleSessionOnce();
          } else {
            setAuthStoreState({ ...DEFAULT_AUTH_STATE, isLoading: false });
          }
        }
      })
      .catch(() => {
        hasResolvedInitialSession = true;
        setAuthStoreState((prev) =>
          prev.isLoading ? { ...prev, isLoading: false } : prev
        );
      });

    const { data: subscription } = supabase.auth.onAuthStateChange(
      (event, session) => {
        hasResolvedInitialSession = true;
        if (session?.user) {
          const nextUser = session.user;
          const prevUserId = getAuthSnapshot().user?.id || null;
          const userChanged = prevUserId !== nextUser.id;

          if (userChanged && typeof window !== 'undefined') {
            try {
              window.localStorage.removeItem('printswift:optimistic-profile');
              // Purge legacy @supabase/supabase-js localStorage tokens so SSR cookies remain sole source of truth
              for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
                const k = window.localStorage.key(i);
                if (k && (/^sb-.*-auth-token/.test(k) || k === 'supabase.auth.token')) {
                  window.localStorage.removeItem(k);
                }
              }
            } catch {
              // ignore storage errors
            }
          }

          const initialRole = resolveInitialRole(nextUser.email);
          setAuthStoreState((prev) => {
            const isSameUser = prev.user?.id === nextUser.id;
            const realRole =
              initialRole === 'super_admin'
                ? 'super_admin'
                : isSameUser
                  ? prev.realRole
                  : extractFallbackRoleFromUser(nextUser);
            const effectiveRole = normalizeSynchronizedRole(
              resolveEffectiveRoleValue(
                realRole,
                getViewAsRoleCookie(),
                nextUser.email
              )
            );
            return {
              ...(isSameUser ? prev : { ...DEFAULT_AUTH_STATE, isLoading: false }),
              user: nextUser,
              session,
              fullName:
                (isSameUser ? prev.fullName : null) ||
                extractFallbackNameFromUser(nextUser),
              avatarUrl:
                (isSameUser ? prev.avatarUrl : null) ||
                extractFallbackAvatarFromUser(nextUser),
              realRole,
              actual_role: realRole,
              role: effectiveRole,
              effective_role: effectiveRole,
              isLoading: false,
            };
          });

          const isGenuineNewSignIn =
            event === 'SIGNED_IN' && lastDispatchedAuthUserId !== nextUser.id;
          const isUserUpdated = event === 'USER_UPDATED';

          if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
            mergeGuestCartOnSignIn(nextUser.id);
          }

          void syncAuthenticatedProfileRole(nextUser, session, true).then(() => {
            if (typeof window === 'undefined') return;
            if (isGenuineNewSignIn && lastDispatchedAuthUserId !== nextUser.id) {
              lastDispatchedAuthUserId = nextUser.id;
              window.dispatchEvent(
                new CustomEvent('printswift:auth-changed', {
                  detail: { event, userId: nextUser.id },
                })
              );
            } else if (isUserUpdated) {
              lastDispatchedAuthUserId = nextUser.id;
              window.dispatchEvent(
                new CustomEvent('printswift:auth-changed', {
                  detail: { event: 'USER_UPDATED', userId: nextUser.id },
                })
              );
            }
          });
          void syncSuperAdminRoleOnceForSession(nextUser, session);
        } else {
          const hadUser = Boolean(getAuthSnapshot().user);
          lastDispatchedAuthUserId = null;
          lastSuperAdminSyncedUserId = null;
          if (hadUser || event === 'SIGNED_OUT') {
            void cleanOutStaleSessionOnce().then(() => {
              if (typeof window === 'undefined') return;
              window.dispatchEvent(
                new CustomEvent('printswift:auth-changed', {
                  detail: { event: 'SIGNED_OUT', userId: null },
                })
              );
              window.dispatchEvent(new CustomEvent('bookmarks_updated'));
              window.dispatchEvent(
                new CustomEvent('printswift:notifications-updated')
              );
              if (
                event === 'SIGNED_OUT' &&
                isRestrictedRoute(window.location.pathname)
              ) {
                hardReloadToHome();
              }
            });
          } else {
            clearLegacySupabaseLocalStorage();
            setAuthStoreState({ ...DEFAULT_AUTH_STATE, isLoading: false });
          }
          // Public routes stay in place with private client state cleared;
          // restricted routes redirect cleanly to `/` on SIGNED_OUT above.
        }
      }
    );

    return () => {
      window.removeEventListener(
        'printswift:profile-updated',
        handleProfileUpdated
      );
      subscription.subscription.unsubscribe();
      supabaseListenerInitialized = false;
    };
  }, []);

  const refreshProfileRole = useCallback(async () => {
    const snap = getAuthSnapshot();
    if (snap.user) {
      await syncAuthenticatedProfileRole(snap.user, snap.session, true);
    }
  }, []);

  const signOut = useCallback(async () => {
    const currentUserId = getAuthSnapshot().user?.id;
    lastDispatchedAuthUserId = null;
    lastSuperAdminSyncedUserId = null;
    await purgeCustomerOfflineOtps(currentUserId);
    clearPersistedCart();
    clearUnauthorizedViewRoleState();
    clearLegacySupabaseLocalStorage();
    lastRawAuthSession = null;
    if (typeof document !== 'undefined') {
      const isEmbedded = isBrowserEmbeddedHttps();
      if (isEmbedded) {
        document.cookie =
          'view_as_role=; path=/; max-age=0; SameSite=None; Secure; Partitioned';
      }
      document.cookie = 'view_as_role=; path=/; max-age=0; SameSite=Lax';
    }
    if (isSupabaseConfigured()) {
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        // Ignore network error on placeholder credentials and clear local session
      }
    }
    // v26a: server-side revoke + explicit `sb-*` / override cookie expiry
    await requestServerSignOut();
    wipeClientAuthStorage();
    setAuthStoreState({ ...DEFAULT_AUTH_STATE, isLoading: false });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('printswift:auth-changed', {
          detail: { event: 'SIGNED_OUT', userId: null },
        })
      );
      window.dispatchEvent(new CustomEvent('bookmarks_updated'));
      window.dispatchEvent(new CustomEvent('printswift:notifications-updated'));
      if (isRestrictedRoute(window.location.pathname)) {
        hardReloadToHome();
      }
    }
  }, []);

  return useMemo(() => {
    const activeEffectiveRole = state.user
      ? getEffectiveRoleWithOverride(state.realRole || state.role)
      : 'visitor';
    return {
      user: state.user,
      session: state.session,
      role: activeEffectiveRole,
      realRole: state.realRole,
      actual_role: state.realRole,
      effective_role: activeEffectiveRole,
      fullName: state.fullName,
      phone: state.phone,
      avatarUrl: state.avatarUrl,
      profile: state.profile,
      defaultHubId: state.defaultHubId,
      managedHubIds: state.managedHubIds,
      hubManagerPermissions: state.hubManagerPermissions,
      canConfirmManualPaymentsByHub: state.canConfirmManualPaymentsByHub,
      canEditRatesByHub: state.canEditRatesByHub,
      isLoading: state.isLoading,
      setAuthState: setAuthStoreState,
      refreshProfileRole,
      signOut,
    };
  }, [
    state.user,
    state.session,
    state.role,
    state.realRole,
    state.fullName,
    state.phone,
    state.avatarUrl,
    state.profile,
    state.defaultHubId,
    state.managedHubIds,
    state.hubManagerPermissions,
    state.canConfirmManualPaymentsByHub,
    state.canEditRatesByHub,
    state.isLoading,
    refreshProfileRole,
    signOut,
  ]);
}
