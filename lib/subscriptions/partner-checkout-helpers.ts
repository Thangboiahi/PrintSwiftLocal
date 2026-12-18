'use client';

import { authedRpc } from '@/lib/supabase/authed-rpc';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export interface PartnerEligibilityState {
  isKycVerified: boolean;
  hasOwnerHat: boolean;
  hasDriverHat: boolean;
  hasAdvertiserHat: boolean;
}

const VERIFIED_ROLES = new Set([
  'owner',
  'advertiser',
  'driver',
  'hub_manager',
  'admin',
  'super_admin',
]);

/**
 * Determines whether a plan targets Business Owners ('business') or Advertiser-only ('advertiser').
 */
export function resolvePlanOnboardingTrack(
  applicableRoles?: string[] | null,
  roleBadge?: string | null,
  slug?: string | null
): 'business' | 'advertiser' {
  const roles = Array.isArray(applicableRoles)
    ? applicableRoles.map((r) => String(r || '').trim().toLowerCase())
    : [];
  const hasAdvertiser = roles.includes('advertiser');
  const hasOwner =
    roles.includes('owner') ||
    roles.includes('business_owner') ||
    roles.includes('merchant') ||
    roles.includes('*');

  if (hasAdvertiser && !hasOwner) {
    return 'advertiser';
  }
  if (roles.length === 0) {
    const hint = `${roleBadge || ''} ${slug || ''}`.toLowerCase();
    if (
      hint.includes('advertiser') &&
      !hint.includes('owner') &&
      !hint.includes('business') &&
      !hint.includes('all')
    ) {
      return 'advertiser';
    }
  }
  return 'business';
}

export function resolvePlanFastTrackTarget(
  applicableRoles?: string[] | null,
  roleBadge?: string | null,
  slug?: string | null
): 'owner' | 'advertiser' {
  return resolvePlanOnboardingTrack(applicableRoles, roleBadge, slug) ===
    'advertiser'
    ? 'advertiser'
    : 'owner';
}

/**
 * Resolves whether the signed-in user is already KYC-verified on DD oodle
 * (active verified driver profile, approved partner application, or existing partner/admin role).
 */
export async function fetchPartnerKycEligibility(
  userId: string,
  authRole?: string | null
): Promise<PartnerEligibilityState> {
  const normAuthRole = String(authRole || '').trim().toLowerCase();
  const baseOwner =
    normAuthRole === 'owner' ||
    normAuthRole === 'hub_manager' ||
    normAuthRole === 'admin' ||
    normAuthRole === 'super_admin';
  const baseDriver = normAuthRole === 'driver';
  const baseAdvertiser = normAuthRole === 'advertiser';

  if (!userId || !isSupabaseConfigured()) {
    return {
      isKycVerified: VERIFIED_ROLES.has(normAuthRole),
      hasOwnerHat: baseOwner,
      hasDriverHat: baseDriver,
      hasAdvertiserHat: baseAdvertiser,
    };
  }

  try {
    const [hatsRes, approvedAppsRes] = await Promise.all([
      authedRpc('get_user_operational_hats', { p_user_id: userId }),
      supabase
        .from('partner_applications')
        .select('application_type, status')
        .eq('applicant_id', userId)
        .eq('status', 'approved')
        .limit(10),
    ]);

    const hatsObj =
      hatsRes.data && typeof hatsRes.data === 'object'
        ? (hatsRes.data as Record<string, unknown>)
        : {};
    const platformRole = String(
      hatsObj.platform_role || normAuthRole || ''
    ).toLowerCase();

    const approvedApps = Array.isArray(approvedAppsRes.data)
      ? (approvedAppsRes.data as Array<{ application_type?: string }>)
      : [];
    const approvedTypes = new Set(
      approvedApps.map((a) => String(a.application_type || '').toLowerCase())
    );

    const driverObj =
      hatsObj.driver_profile && typeof hatsObj.driver_profile === 'object'
        ? (hatsObj.driver_profile as {
            is_active?: boolean;
            kyc_status?: string | null;
            kyc_verified?: boolean | null;
          })
        : null;

    const hasVerifiedDriver = Boolean(
      approvedTypes.has('driver') ||
        hatsObj.is_driver === true ||
        (driverObj &&
          driverObj.is_active !== false &&
          (driverObj.kyc_verified === true ||
            String(driverObj.kyc_status || 'verified').toLowerCase() ===
              'verified')) ||
        platformRole === 'driver' ||
        baseDriver
    );

    const hasOwnerHat = Boolean(
      baseOwner ||
        hatsObj.is_owner === true ||
        Number(hatsObj.owned_listings_count ?? 0) > 0 ||
        Number(hatsObj.owned_vehicles_count ?? 0) > 0 ||
        approvedTypes.has('business_owner') ||
        approvedTypes.has('owner') ||
        platformRole === 'owner' ||
        platformRole === 'hub_manager' ||
        platformRole === 'admin' ||
        platformRole === 'super_admin'
    );

    const hasAdvertiserHat = Boolean(
      baseAdvertiser ||
        hatsObj.is_advertiser === true ||
        approvedTypes.has('advertiser') ||
        platformRole === 'advertiser'
    );

    const isKycVerified = Boolean(
      hasVerifiedDriver ||
        hasOwnerHat ||
        hasAdvertiserHat ||
        approvedTypes.size > 0 ||
        VERIFIED_ROLES.has(platformRole)
    );

    return {
      isKycVerified,
      hasOwnerHat,
      hasDriverHat: hasVerifiedDriver,
      hasAdvertiserHat,
    };
  } catch {
    return {
      isKycVerified: VERIFIED_ROLES.has(normAuthRole),
      hasOwnerHat: baseOwner,
      hasDriverHat: baseDriver,
      hasAdvertiserHat: baseAdvertiser,
    };
  }
}

/**
 * Non-blocking Option A fast-track role unlock for already KYC-verified partners
 * (e.g., a verified Pick N Drop driver subscribing to an Owner or Advertiser plan).
 */
export async function ensureFastTrackPartnerWorkspace(
  track: 'owner' | 'advertiser',
  accessToken?: string | null
): Promise<boolean> {
  try {
    const token =
      accessToken ||
      (await supabase.auth.getSession()).data.session?.access_token ||
      '';
    const res = await fetch('/api/onboarding/fast-track-role', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ track }),
    });
    if (res.ok && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('printswift:profile-updated'));
    }
    return res.ok;
  } catch {
    return false;
  }
}
