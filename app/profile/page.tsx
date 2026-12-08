'use client';

import { PendingStaffInvitesPanel } from '@/components/shared/PendingStaffInvitesPanel';
import { getDisplayRoleLabel } from '@/lib/roles';
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  BadgeCheck,
  Bookmark,
  Briefcase,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Crown,
  Edit3,
  ExternalLink,
  LogOut,
  Mail,
  MapPin,
  Megaphone,
  Phone,
  Printer,
  Receipt,
  Settings,
  Shield,
  ShoppingBag,
  Ticket,
  Truck,
} from 'lucide-react';
import {
  OPTIMISTIC_PROFILE_STORAGE_KEY,
  OptimisticProfilePayload,
  SocialPlatformIcon,
  resolveSocialLinkHref,
} from '@/components/navigation/Header';
import { ProtectedRoute } from '@/components/shared/ProtectedRoute';
import ProfileLoading from './loading';
import {
  getEffectiveRoleWithOverride,
  getViewAsRoleCookie,
  useAppStore,
  useAuth,
} from '@/lib/store';
import { RoleToggleModal } from '@/components/profile/RoleToggleModal';
import { ReferralCard } from '@/components/referrals/ReferralCard';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { useHub } from '@/components/providers/AppConfigProvider';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import {
  formatOfflineSyncTime,
  loadCustomerActiveOtpsCache,
  purgeCustomerOfflineOtps,
  type CachedCustomerOtpsRecord,
} from '@/lib/offline/pwa-store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { formatHumanStatus } from '@/lib/utils/human-status';
import { resolveInitialRole } from '@/lib/validators';

function formatRoleLabel(rawRole: string): string {
  const normalized = rawRole.trim().toLowerCase();
  switch (normalized) {
    case 'visitor':
    case 'user':
      return 'Visitor';
    case 'driver':
      return 'Driver';
    case 'owner':
    case 'business_owner':
      return 'Owner';
    case 'staff':
    case 'agent':
      return 'Staff';
    case 'hub_manager':
      return 'Hub Manager';
    case 'admin':
      return 'Admin';
    case 'super_admin':
      return 'Super Admin';
    default:
      return (
        normalized
          .split(/[_-]+/)
          .filter(Boolean)
          .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
          .join(' ') || 'Visitor'
      );
  }
}

function getRolePillStyle(rawRole: string): string {
  switch (rawRole.trim().toLowerCase()) {
    case 'super_admin':
      return 'border-purple-500/35 bg-purple-500/12 text-purple-700 dark:text-purple-300';
    case 'admin':
      return 'border-indigo-500/35 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300';
    case 'hub_manager':
      return 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
    case 'owner':
      return 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300';
    case 'staff':
      return 'border-teal-500/35 bg-teal-500/12 text-teal-700 dark:text-teal-300';
    case 'driver':
      return 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300';
    default:
      return 'border-slate-400/35 bg-slate-500/10 text-slate-700 dark:text-slate-300';
  }
}

interface ProfileLiveHubStats {
  driverKycVerified: boolean;
  hasDriverRecord: boolean;
  hasAdvertiserHat: boolean;
  hasOwnerHat: boolean;
  activeSubPlanName: string | null;
  activeSubExpiresAt: string | null;
  availablePostPasses: number;
  activeTripsCount: number;
  activeResourceBookingsCount: number;
  activeCommerceCount: number;
  activeVisitRequestsCount: number;
  activePrintOrdersCount: number;
  paymentReceiptsCount: number;
  workspacePendingCount: number;
  workspacePendingLabel: string;
}

function ProfileContent() {
  const router = useRouter();
  const { currentUser, savedListingIds } = useAppStore();
  const { savedItems, favoriteLocalities } = useSavedInterests();
  const { hubs, activeHub } = useHub();
  const {
    user: authUser,
    role: syncedAuthRole,
    actual_role: authActualRole,
    defaultHubId: authDefaultHubId,
    signOut,
    avatarUrl: authAvatarUrl,
  } = useAuth();
  const [profileDefaultHubId, setProfileDefaultHubId] = useState<string | null>(
    authDefaultHubId || null
  );

  const [isLoadingProfile, setIsLoadingProfile] = useState(true);
  const initialEmailRole = authUser?.email
    ? resolveInitialRole(authUser.email)
    : 'visitor';
  const [realRole, setRealRole] = useState<string>(
    authActualRole ||
      (initialEmailRole === 'super_admin' ? 'super_admin' : 'visitor')
  );
  const [viewAsRole] = useState<string>(() => {
    return getViewAsRoleCookie() || 'actual';
  });
  const [isRoleModalOpen, setIsRoleModalOpen] = useState(false);
  const [offlineOtpsCache, setOfflineOtpsCache] =
    useState<CachedCustomerOtpsRecord | null>(null);
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [profileState, setProfileState] = useState<{
    fullName: string;
    username: string;
    email: string;
    phone: string;
    bio: string;
    role: string;
    actual_role: string;
    avatarUrl: string;
    socialLinks: Record<string, string>;
  }>({
    fullName:
      (authUser?.user_metadata?.full_name as string | undefined) ||
      authUser?.email?.split('@')[0] ||
      currentUser.name ||
      'User',
    username:
      (authUser?.user_metadata?.username as string | undefined) ||
      authUser?.email?.split('@')[0]?.toLowerCase() ||
      'user',
    email: authUser?.email || '',
    phone: (authUser?.user_metadata?.phone as string | undefined) || '',
    bio: '',
    role:
      syncedAuthRole ||
      currentUser.adminRole ||
      currentUser.roleType ||
      'visitor',
    actual_role:
      authActualRole ||
      (initialEmailRole === 'super_admin' ? 'super_admin' : '') ||
      currentUser.adminRole ||
      currentUser.roleType ||
      'visitor',
    avatarUrl: authAvatarUrl || '',
    socialLinks: {},
  });

  const [hubStats, setHubStats] = useState<ProfileLiveHubStats>({
    driverKycVerified: false,
    hasDriverRecord: false,
    hasAdvertiserHat: false,
    hasOwnerHat: false,
    activeSubPlanName: null,
    activeSubExpiresAt: null,
    availablePostPasses: 0,
    activeTripsCount: 0,
    activeResourceBookingsCount: 0,
    activeCommerceCount: 0,
    activeVisitRequestsCount: 0,
    activePrintOrdersCount: 0,
    paymentReceiptsCount: 0,
    workspacePendingCount: 0,
    workspacePendingLabel: '',
  });
  const [isLedgerExpanded, setIsLedgerExpanded] = useState(false);

  useEffect(() => {
    let active = true;

    async function loadUserProfile() {
      const defaultName =
        (authUser?.user_metadata?.full_name as string | undefined) ||
        authUser?.email?.split('@')[0] ||
        currentUser.name ||
        'User';
      const defaultUsername =
        (authUser?.user_metadata?.username as string | undefined) ||
        authUser?.email?.split('@')[0]?.toLowerCase() ||
        'user';
      const defaultRole =
        syncedAuthRole ||
        currentUser.adminRole ||
        currentUser.roleType ||
        'visitor';

      let cachedOptimistic: Partial<OptimisticProfilePayload> | null = null;
      if (typeof window !== 'undefined' && authUser?.id) {
        try {
          const rawCached = localStorage.getItem(
            OPTIMISTIC_PROFILE_STORAGE_KEY
          );
          if (rawCached) {
            const parsed = JSON.parse(
              rawCached
            ) as Partial<OptimisticProfilePayload>;
            if (parsed?.userId && parsed.userId === authUser.id) {
              cachedOptimistic = parsed;
            }
          }
        } catch {
          // ignore storage errors
        }
      }

      if (!isSupabaseConfigured()) {
        if (active) {
          const fallbackActualRole = (
            cachedOptimistic?.role ||
            authActualRole ||
            (initialEmailRole === 'super_admin' ? 'super_admin' : '') ||
            defaultRole
          )
            .trim()
            .toLowerCase();
          setRealRole(fallbackActualRole);
          setProfileState((prev) => ({
            ...prev,
            fullName: cachedOptimistic?.fullName || defaultName,
            username: defaultUsername,
            email: authUser?.email || prev.email,
            actual_role: fallbackActualRole,
            role: getEffectiveRoleWithOverride(fallbackActualRole),
            avatarUrl: cachedOptimistic?.avatarUrl || prev.avatarUrl || '',
            socialLinks:
              cachedOptimistic?.socialLinks &&
              Object.keys(cachedOptimistic.socialLinks).length > 0
                ? cachedOptimistic.socialLinks
                : prev.socialLinks,
          }));
          setIsLoadingProfile(false);
        }
        return;
      }

      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const sessionUser = sessionData?.session?.user;
        const targetId = sessionUser?.id || authUser?.id;

        if (!targetId) {
          router.replace('/login');
          return;
        }

        const { data } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', targetId)
          .maybeSingle();

        let effectiveLoadedRole = getEffectiveRoleWithOverride(
          (
            (initialEmailRole === 'super_admin' ? 'super_admin' : '') ||
            authActualRole ||
            defaultRole
          )
            .trim()
            .toLowerCase()
        );

        if (active && data) {
          const row = data as Record<string, unknown>;
          const parsedSocials: Record<string, string> = {};
          if (
            row.social_links &&
            typeof row.social_links === 'object' &&
            !Array.isArray(row.social_links)
          ) {
            for (const [k, v] of Object.entries(
              row.social_links as Record<string, unknown>
            )) {
              if (typeof v === 'string' && v.trim()) {
                parsedSocials[k] = v.trim();
              }
            }
          } else if (Array.isArray(row.social_links)) {
            for (const item of row.social_links) {
              if (item && typeof item === 'object') {
                const p = String(
                  (item as { platform?: unknown }).platform || ''
                );
                const u = String((item as { url?: unknown }).url || '');
                if (p && u) parsedSocials[p] = u;
              }
            }
          }

          const sessionMeta = sessionUser?.user_metadata as
            | Record<string, unknown>
            | undefined;

          const safeCachedSocials =
            cachedOptimistic?.socialLinks &&
            typeof cachedOptimistic.socialLinks === 'object' &&
            !Array.isArray(cachedOptimistic.socialLinks) &&
            Object.keys(cachedOptimistic.socialLinks).length > 0
              ? cachedOptimistic.socialLinks
              : null;

          const resolvedUsername = String(
            row.username ||
              sessionMeta?.username ||
              (sessionUser?.email ? sessionUser.email.split('@')[0] : '') ||
              defaultUsername
          )
            .replace(/^@+/, '')
            .toLowerCase();

          const rawDbRole = String(
            (initialEmailRole === 'super_admin' ? 'super_admin' : '') ||
              row.admin_role ||
              row.role ||
              row.role_type ||
              initialEmailRole ||
              'visitor'
          ).toLowerCase();
          setRealRole(rawDbRole);
          effectiveLoadedRole = getEffectiveRoleWithOverride(rawDbRole);
          if (typeof row.default_hub_id === 'string' && row.default_hub_id) {
            setProfileDefaultHubId(row.default_hub_id);
          }

          setProfileState({
            fullName: String(
              cachedOptimistic?.fullName ||
                row.full_name ||
                row.name ||
                sessionMeta?.full_name ||
                defaultName
            ),
            username: resolvedUsername || 'user',
            email: String(row.email || sessionUser?.email || ''),
            phone: String(
              row.phone || sessionMeta?.phone || sessionUser?.phone || ''
            ),
            bio:
              typeof row.bio === 'string' && row.bio.trim()
                ? row.bio.trim()
                : '',
            actual_role: rawDbRole,
            role: effectiveLoadedRole,
            avatarUrl: String(
              row.avatar_url ||
                cachedOptimistic?.avatarUrl ||
                authAvatarUrl ||
                sessionMeta?.avatar_url ||
                ''
            ),
            socialLinks: safeCachedSocials
              ? safeCachedSocials
              : Object.keys(parsedSocials).length > 0
                ? parsedSocials
                : {},
          });
        } else if (active) {
          const sessionMeta = sessionUser?.user_metadata as
            | Record<string, unknown>
            | undefined;
          const fallbackActualRole = (
            (initialEmailRole === 'super_admin' ? 'super_admin' : '') ||
            authActualRole ||
            defaultRole
          )
            .trim()
            .toLowerCase();
          setRealRole(fallbackActualRole);
          effectiveLoadedRole = getEffectiveRoleWithOverride(fallbackActualRole);
          setProfileState((prev) => ({
            ...prev,
            fullName:
              cachedOptimistic?.fullName ||
              (sessionMeta?.full_name as string | undefined) ||
              defaultName,
            username: String(
              sessionMeta?.username ||
                (sessionUser?.email ? sessionUser.email.split('@')[0] : '') ||
                defaultUsername
            )
              .replace(/^@+/, '')
              .toLowerCase(),
            email: sessionUser?.email || prev.email,
            phone: String(sessionMeta?.phone || sessionUser?.phone || prev.phone),
            actual_role: fallbackActualRole,
            role: effectiveLoadedRole,
            avatarUrl:
              cachedOptimistic?.avatarUrl ||
              (sessionMeta?.avatar_url as string | undefined) ||
              '',
            socialLinks:
              cachedOptimistic?.socialLinks &&
              typeof cachedOptimistic.socialLinks === 'object' &&
              !Array.isArray(cachedOptimistic.socialLinks)
                ? cachedOptimistic.socialLinks
                : prev.socialLinks,
          }));
        }

        // Load Hub Stats (Subscriptions, Passes, Trips, Receipts, Role Pending Actions)
        const nowIso = new Date().toISOString();
        const roleLower = effectiveLoadedRole.toLowerCase();

        const [
          subRes,
          passesRes,
          activeOrdersRes,
          activeVBookingsRes,
          activeResourceBookingsRes,
          activePrintOrdersRes,
          activeShopOrdersRes,
          activeFoodOrdersRes,
          activeTableReservationsRes,
          activeVisitRequestsRes,
          receiptsRes,
          driverRes,
          partnerAppsRes,
          authoredBulletinsRes,
          ownedListingsCountRes,
        ] = await Promise.all([
          supabase
            .from('user_subscriptions')
            .select(
              'expires_at, status, subscription_plans(name, slug, applicable_roles, can_post_bulletin, monthly_bulletin_posts, is_default_free)'
            )
            .eq('user_id', targetId)
            .in('status', ['active', 'trialing'])
            .or(`expires_at.is.null,expires_at.gte.${nowIso}`)
            .order('expires_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from('bulletin_post_passes')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', targetId)
            .eq('status', 'available'),
          supabase
            .from('delivery_orders')
            .select('id', { count: 'exact', head: true })
            .eq('customer_id', targetId)
            .not('status', 'in', '(completed,cancelled)'),
          supabase
            .from('vehicle_bookings')
            .select('id', { count: 'exact', head: true })
            .eq('customer_id', targetId)
            .in('status', [
              'soft_hold',
              'pending_payment_confirm',
              'confirmed',
              'in_progress',
            ]),
          supabase
            .from('resource_bookings')
            .select('id', { count: 'exact', head: true })
            .eq('customer_id', targetId)
            .in('booking_status', [
              'pending_payment',
              'confirmed',
              'checked_in',
            ]),
          supabase
            .from('print_orders')
            .select('id', { count: 'exact', head: true })
            .eq('customer_id', targetId)
            .not('fulfillment_status', 'in', '(collected,cancelled)'),
          supabase
            .from('shop_orders')
            .select('id', { count: 'exact', head: true })
            .eq('customer_id', targetId)
            .not('order_status', 'in', '(completed,cancelled)'),
          supabase
            .from('restaurant_orders')
            .select('id', { count: 'exact', head: true })
            .eq('customer_id', targetId)
            .not('kitchen_status', 'in', '(completed,rejected,cancelled)'),
          supabase
            .from('restaurant_table_reservations')
            .select('id', { count: 'exact', head: true })
            .eq('customer_id', targetId)
            .in('status', ['requested', 'confirmed', 'seated']),
          supabase
            .from('property_visit_requests')
            .select('id', { count: 'exact', head: true })
            .eq('requester_id', targetId)
            .in('status', ['requested', 'accepted']),
          supabase
            .from('payment_intents')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', targetId),
          roleLower === 'driver'
            ? supabase
                .from('drivers')
                .select('id, kyc_verified')
                .eq('profile_id', targetId)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle()
            : Promise.resolve({ data: null }),
          supabase
            .from('partner_applications')
            .select('application_type')
            .eq('applicant_id', targetId)
            .eq('status', 'approved'),
          supabase
            .from('bulletins')
            .select('id', { count: 'exact', head: true })
            .eq('author_id', targetId),
          supabase
            .from('listings')
            .select('id', { count: 'exact', head: true })
            .eq('owner_id', targetId),
        ]);

        let workspacePendingCount = 0;
        let workspacePendingLabel = '';

        if (roleLower === 'super_admin') {
          const { count } = await supabase
            .from('payment_intents')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'pending_manual');
          workspacePendingCount = count ?? 0;
          workspacePendingLabel =
            workspacePendingCount > 0
              ? `${workspacePendingCount} pending payment${workspacePendingCount === 1 ? '' : 's'}`
              : 'All payments verified';
        } else if (roleLower === 'admin') {
          const { count } = await supabase
            .from('listings')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'pending');
          workspacePendingCount = count ?? 0;
          workspacePendingLabel =
            workspacePendingCount > 0
              ? `${workspacePendingCount} pending review`
              : 'Queue clear';
        } else if (roleLower === 'driver' && driverRes.data) {
          const drv = driverRes.data as { id: string; kyc_verified?: boolean };
          const [drvOrdersRes, drvVehsRes] = await Promise.all([
            supabase
              .from('delivery_orders')
              .select('id', { count: 'exact', head: true })
              .eq('driver_id', drv.id)
              .in('status', [
                'driver_assigned',
                'picked_up',
                'in_transit',
                'return_in_transit',
              ]),
            supabase
              .from('vehicle_listings')
              .select('id')
              .or(`driver_id.eq.${drv.id},owner_id.eq.${targetId}`),
          ]);
          const vIds = ((drvVehsRes.data || []) as Array<{ id: string }>).map(
            (v) => v.id
          );
          let scheduledCount = 0;
          if (vIds.length > 0) {
            const { count } = await supabase
              .from('vehicle_bookings')
              .select('id', { count: 'exact', head: true })
              .in('vehicle_listing_id', vIds)
              .in('status', ['confirmed', 'in_progress']);
            scheduledCount = count ?? 0;
          }
          workspacePendingCount = (drvOrdersRes.count ?? 0) + scheduledCount;
          workspacePendingLabel =
            workspacePendingCount > 0
              ? `${workspacePendingCount} active trip${workspacePendingCount === 1 ? '' : 's'}`
              : 'Ready for dispatch';
        } else if (roleLower === 'owner' || roleLower === 'staff') {
          const { data: ownerListings } = await supabase
            .from('listings')
            .select('id')
            .eq('owner_id', targetId);
          const ownerListingIds = ((ownerListings || []) as Array<{ id: string }>)
            .map((l) => l.id)
            .filter(Boolean);
          if (ownerListingIds.length > 0) {
            const { count } = await supabase
              .from('enquiries')
              .select('id', { count: 'exact', head: true })
              .in('listing_id', ownerListingIds)
              .eq('status', 'new');
            workspacePendingCount = count ?? 0;
          } else {
            workspacePendingCount = 0;
          }
          workspacePendingLabel =
            workspacePendingCount > 0
              ? `${workspacePendingCount} new enquir${workspacePendingCount === 1 ? 'y' : 'ies'}`
              : 'Listings active';
        }

        if (active) {
          const subData = subRes.data as {
            expires_at?: string | null;
            subscription_plans?:
              | {
                  name?: string;
                  applicable_roles?: unknown;
                  can_post_bulletin?: boolean | null;
                  monthly_bulletin_posts?: number | null;
                  is_default_free?: boolean | null;
                }
              | Array<{
                  name?: string;
                  applicable_roles?: unknown;
                  can_post_bulletin?: boolean | null;
                  monthly_bulletin_posts?: number | null;
                  is_default_free?: boolean | null;
                }>
              | null;
          } | null;
          const planObj = subData?.subscription_plans
            ? Array.isArray(subData.subscription_plans)
              ? subData.subscription_plans[0]
              : subData.subscription_plans
            : null;
          const driverRow = driverRes.data as {
            id?: string;
            kyc_verified?: boolean;
          } | null;

          let hasApprovedAdvertiserApp = false;
          let hasApprovedBusinessApp = false;
          if (Array.isArray(partnerAppsRes.data)) {
            for (const a of partnerAppsRes.data as Array<{
              application_type?: string | null;
            }>) {
              const t = String(a.application_type || '').toLowerCase();
              if (t === 'advertiser' || t === 'bulletin_advertiser') {
                hasApprovedAdvertiserApp = true;
              }
              if (t === 'business' || t === 'business_owner') {
                hasApprovedBusinessApp = true;
              }
            }
          }

          let hasActiveAdvertiserSub = false;
          let hasActiveOwnerSub = false;
          if (planObj && planObj.is_default_free !== true) {
            const rawRoles = Array.isArray(planObj.applicable_roles)
              ? planObj.applicable_roles.map((r) => String(r || '').toLowerCase())
              : [];
            if (
              rawRoles.includes('advertiser') ||
              rawRoles.includes('bulletin_advertiser')
            ) {
              hasActiveAdvertiserSub = true;
            }
            if (
              rawRoles.includes('owner') ||
              rawRoles.includes('business_owner')
            ) {
              hasActiveOwnerSub = true;
            }
            if (rawRoles.length === 0) {
              if (
                planObj.can_post_bulletin === true &&
                Number(planObj.monthly_bulletin_posts ?? 0) > 0
              ) {
                hasActiveAdvertiserSub = true;
              }
              hasActiveOwnerSub = true;
            }
          }

          const authoredBulletinsCount = authoredBulletinsRes.count ?? 0;
          const ownedListingsCount = ownedListingsCountRes.count ?? 0;
          const isPrivilegedRole =
            roleLower === 'admin' || roleLower === 'super_admin';

          const resolvedAdvertiserHat =
            roleLower === 'advertiser' ||
            isPrivilegedRole ||
            hasApprovedAdvertiserApp ||
            hasActiveAdvertiserSub ||
            authoredBulletinsCount > 0;
          const resolvedOwnerHat =
            roleLower === 'owner' ||
            isPrivilegedRole ||
            hasApprovedBusinessApp ||
            hasActiveOwnerSub ||
            ownedListingsCount > 0;

          if (roleLower === 'advertiser' && !workspacePendingLabel) {
            workspacePendingLabel =
              authoredBulletinsCount > 0
                ? `${authoredBulletinsCount} bulletin${authoredBulletinsCount === 1 ? '' : 's'} published`
                : 'Ready to publish notices';
          }

          setHubStats({
            driverKycVerified: Boolean(driverRow?.kyc_verified),
            hasDriverRecord: Boolean(driverRow?.id),
            hasAdvertiserHat: resolvedAdvertiserHat,
            hasOwnerHat: resolvedOwnerHat,
            activeSubPlanName: planObj?.name || null,
            activeSubExpiresAt: subData?.expires_at || null,
            availablePostPasses: passesRes.count ?? 0,
            activeTripsCount:
              (activeOrdersRes.count ?? 0) + (activeVBookingsRes.count ?? 0),
            activeResourceBookingsCount: activeResourceBookingsRes.count ?? 0,
            activeCommerceCount:
              (activeShopOrdersRes.count ?? 0) +
              (activeFoodOrdersRes.count ?? 0) +
              (activeTableReservationsRes.count ?? 0),
            activeVisitRequestsCount: activeVisitRequestsRes.count ?? 0,
            activePrintOrdersCount: activePrintOrdersRes.count ?? 0,
            paymentReceiptsCount: receiptsRes.count ?? 0,
            workspacePendingCount,
            workspacePendingLabel,
          });
        }
      } catch {
        // Keep fallback values cleanly
      } finally {
        if (active) setIsLoadingProfile(false);
      }
    }

    void loadUserProfile();

    return () => {
      active = false;
    };
  }, [
    authUser,
    authActualRole,
    initialEmailRole,
    syncedAuthRole,
    authAvatarUrl,
    currentUser.name,
    currentUser.roleType,
    currentUser.adminRole,
    router,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleProfileUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<OptimisticProfilePayload>).detail;
      if (!detail) return;
      setProfileState((prev) => ({
        ...prev,
        fullName: detail.fullName || prev.fullName,
        avatarUrl: detail.avatarUrl ?? prev.avatarUrl,
        socialLinks: detail.socialLinks || prev.socialLinks,
      }));
    };
    window.addEventListener('printswift:profile-updated', handleProfileUpdated);
    return () => {
      window.removeEventListener(
        'printswift:profile-updated',
        handleProfileUpdated
      );
    };
  }, []);

  useEffect(() => {
    if (!authUser?.id) return;
    let active = true;
    void loadCustomerActiveOtpsCache(authUser.id).then((cached) => {
      if (active) setOfflineOtpsCache(cached);
    });
    return () => {
      active = false;
    };
  }, [authUser?.id]);

  const handleSignOut = async () => {
    const accepted = await confirm({
      title: 'Sign out of DD oodle?',
      description:
        'Signing out will end your session on this device and clear any saved offline booking codes for privacy.',
      confirmLabel: 'Sign Out',
      cancelLabel: 'Stay Signed In',
      variant: 'danger',
    });
    if (!accepted) return;

    try {
      await signOut();
    } finally {
      if (typeof window !== 'undefined') {
        window.location.replace('/');
      } else {
        router.push('/');
      }
    }
  };

  const normalizedRealRole = (
    profileState.actual_role && profileState.actual_role !== 'visitor'
      ? profileState.actual_role
      : realRole && realRole !== 'visitor'
        ? realRole
        : authActualRole ||
          (initialEmailRole === 'super_admin' ? 'super_admin' : '') ||
          realRole ||
          'visitor'
  )
    .trim()
    .toLowerCase();

  const profile = {
    ...profileState,
    actual_role: normalizedRealRole,
  };

  const normalizedRole = profile.role.trim().toLowerCase();
  const isDriverRole = normalizedRole === 'driver';
  const hasAdvertiserHat =
    normalizedRole === 'advertiser' ||
    normalizedRole === 'admin' ||
    normalizedRole === 'super_admin' ||
    hubStats.hasAdvertiserHat;
  const hasOwnerHat =
    normalizedRole === 'owner' ||
    normalizedRole === 'admin' ||
    normalizedRole === 'super_admin' ||
    hubStats.hasOwnerHat;
  const hasWorkspaceAccess =
    isDriverRole ||
    hasOwnerHat ||
    hasAdvertiserHat ||
    normalizedRole === 'staff' ||
    normalizedRole === 'mediator' ||
    normalizedRole === 'hub_manager' ||
    normalizedRole === 'admin' ||
    normalizedRole === 'super_admin';

  const isPrimaryAdvertiser =
    normalizedRole === 'advertiser' || (hasAdvertiserHat && !hasOwnerHat);

  const workspaceHref = isDriverRole
    ? '/workspace/driver'
    : normalizedRole === 'super_admin' || normalizedRole === 'admin'
      ? '/admin'
      : normalizedRole === 'hub_manager'
        ? '/workspace/hub'
        : normalizedRole === 'mediator'
          ? '/workspace/mediator'
          : isPrimaryAdvertiser
            ? '/workspace/advertiser'
            : hasOwnerHat
              ? '/workspace/owner'
              : normalizedRole === 'staff'
                ? '/workspace/staff'
                : '/workspace';
  const workspaceTitle = isDriverRole
    ? 'Driver & Fleet Workspace'
    : normalizedRole === 'super_admin'
      ? 'Super-Admin Command & Master Control'
      : normalizedRole === 'hub_manager'
        ? `Hub Manager Operations (${activeHub.name})`
        : normalizedRole === 'admin'
          ? 'Admin Moderation & Operations Workspace'
          : isPrimaryAdvertiser
            ? 'Advertiser & Bulletin Desk'
            : hasOwnerHat
              ? 'Business Owner Workspace'
              : 'Staff Operations Workspace';

  const homeHubRecord = useMemo(() => {
    const candidateId = profileDefaultHubId || authDefaultHubId;
    if (candidateId) {
      const matched = hubs.find((h) => h.id === candidateId);
      if (matched) return matched;
    }
    return activeHub;
  }, [profileDefaultHubId, authDefaultHubId, hubs, activeHub]);

  const totalSavedCount = useMemo(() => {
    const uniqueIds = new Set<string>(
      savedItems.map((s) => `${s.item_type}:${s.item_id}`)
    );
    for (const id of savedListingIds) {
      if (id) uniqueIds.add(`listing:${id}`);
    }
    return uniqueIds.size;
  }, [savedItems, savedListingIds]);

  const socialEntries =
    profileState.socialLinks && typeof profileState.socialLinks === 'object'
      ? Object.entries(profileState.socialLinks).filter(
          ([, val]) => typeof val === 'string' && val.trim().length > 0
        )
      : [];

  return (
    <div
      data-testid="user-profile-page"
      className="w-full max-w-4xl mx-auto px-4 sm:px-6 pt-5 pb-20 lg:pb-10 bg-[var(--ps-bg)] text-[var(--ps-text)] space-y-5"
    >
      {isLoadingProfile ? (
        <ProfileLoading />
      ) : (
        <>
          {/* 1. Identity & Role Header */}
          <section
            data-testid="profile-account-summary-card"
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 shadow-xs"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                {profileState.avatarUrl?.trim() ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={profileState.avatarUrl.trim()}
                    alt="Profile"
                    referrerPolicy="no-referrer"
                    className="h-16 w-16 sm:h-20 sm:w-20 shrink-0 rounded-full object-cover border border-[var(--ps-border)] shadow-xs"
                  />
                ) : (
                  <div className="flex h-16 w-16 sm:h-20 sm:w-20 shrink-0 items-center justify-center rounded-full bg-[var(--ps-accent)]/15 text-[var(--ps-accent)] text-2xl font-extrabold uppercase">
                    {profileState.fullName?.charAt(0) || 'U'}
                  </div>
                )}

                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h1
                      data-testid="profile-display-name"
                      className="text-lg sm:text-xl font-bold tracking-tight text-[var(--ps-text)] truncate"
                    >
                      {profileState.fullName}
                    </h1>
                    {getDisplayRoleLabel(profileState.role) && (
                      <span
                        data-testid="profile-active-role-badge"
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${getRolePillStyle(
                          profileState.role
                        )}`}
                      >
                        {getDisplayRoleLabel(profileState.role)}
                      </span>
                    )}
                    <Link
                      href="/settings"
                      data-testid="profile-home-hub-badge"
                      title="Change Default Home Hub in Settings"
                      className="inline-flex items-center gap-1 rounded-md border border-theme-primary/35 bg-theme-primary/10 px-2 py-0.5 text-[10px] font-bold text-theme-primary hover:bg-theme-primary/15 transition-colors"
                    >
                      <MapPin className="h-2.5 w-2.5 shrink-0" />
                      <span>Home Hub: {homeHubRecord.name}</span>
                    </Link>
                    {isDriverRole && hubStats.hasDriverRecord && (
                      <span
                        data-testid="profile-driver-kyc-badge"
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                          hubStats.driverKycVerified
                            ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        <BadgeCheck className="h-3 w-3" />
                        <span>
                          {hubStats.driverKycVerified
                            ? 'ID Verified'
                            : 'Verification Pending'}
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ps-text-muted)]">
                    <span className="font-medium">
                      @{profileState.username.replace(/^@+/, '')}
                    </span>
                    {profileState.email && (
                      <span className="inline-flex items-center gap-1 truncate">
                        <Mail className="h-3 w-3 shrink-0" />
                        <span className="truncate">{profileState.email}</span>
                      </span>
                    )}
                    {profileState.phone && (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Phone className="h-3 w-3 shrink-0" />
                        <span>{profileState.phone}</span>
                      </span>
                    )}
                  </div>

                  {profileState.bio && (
                    <p className="text-xs leading-relaxed text-[var(--ps-text-muted)] line-clamp-2 pt-0.5">
                      {profileState.bio}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Link
                  href="/profile/edit"
                  data-testid="profile-hub-edit-link"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                >
                  <Edit3 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Edit Profile</span>
                </Link>
                {profile.actual_role === 'super_admin' && (
                  <button
                    type="button"
                    data-testid="open-role-toggle-modal-btn"
                    onClick={() => setIsRoleModalOpen(true)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-purple-500/35 bg-purple-500/10 px-3.5 text-xs font-bold text-purple-700 dark:text-purple-300 hover:bg-purple-500/20 transition-colors cursor-pointer"
                  >
                    <Shield className="h-3.5 w-3.5" />
                    <span>
                      {viewAsRole === 'actual'
                        ? 'Switch Role'
                        : `Viewing: ${formatRoleLabel(viewAsRole)}`}
                    </span>
                    <ChevronRight className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            {socialEntries.length > 0 && (
              <div
                data-testid="profile-social-links-bar"
                className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--ps-border)] pt-3"
              >
                {socialEntries.map(([platform, rawVal]) => (
                  <a
                    key={platform}
                    href={resolveSocialLinkHref(platform, rawVal)}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={platform}
                    aria-label={platform}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-medium text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
                  >
                    <SocialPlatformIcon
                      platform={platform}
                      className="h-3 w-3 text-[var(--ps-accent)]"
                    />
                    <span>{platform}</span>
                    <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                  </a>
                ))}
              </div>
            )}

            <RoleToggleModal
              open={isRoleModalOpen}
              onClose={() => setIsRoleModalOpen(false)}
              currentViewAsRole={viewAsRole}
              realRole={normalizedRealRole}
            />
          </section>

          {/* v27a: pending staff invitations (opt-in acceptance) */}
          <PendingStaffInvitesPanel />

          {/* 2. Quick Workspace Launcher Card or Partner Onboarding CTA */}
          {hasWorkspaceAccess ? (
            <div className="space-y-2.5">
              <Link
                href={workspaceHref}
                data-testid="profile-hub-workspace-link"
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/8 p-4 hover:bg-[var(--ps-accent)]/12 transition-colors"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs">
                    {isDriverRole ? (
                      <Truck className="h-5 w-5" />
                    ) : isPrimaryAdvertiser ? (
                      <Megaphone className="h-5 w-5" />
                    ) : (
                      <Briefcase className="h-5 w-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-[var(--ps-text)]">
                        {workspaceTitle}
                      </h2>
                      {hubStats.workspacePendingLabel && (
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                            hubStats.workspacePendingCount > 0
                              ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                              : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {hubStats.workspacePendingLabel}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[var(--ps-text-muted)] truncate">
                      {isDriverRole
                        ? 'Manage Pick N Drop deliveries, Vehicle Bookings, live shift & handover codes'
                        : isPrimaryAdvertiser
                          ? 'Publish & manage local notices, track monthly bulletin quotas, and view audience reach'
                          : getDisplayRoleLabel(profileState.role)
                            ? `Open ${getDisplayRoleLabel(profileState.role)} tools, queues, and live operations`
                            : 'Open your workspace tools, queues, and live operations'}
                    </p>
                  </div>
                </div>
                <span className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)]">
                  <span>Launch Workspace</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </Link>

              {hasAdvertiserHat && workspaceHref !== '/workspace/advertiser' && (
                <Link
                  href="/workspace/advertiser"
                  data-testid="profile-hub-advertiser-workspace-link"
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 hover:border-[var(--ps-accent)]/40 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-400">
                      <Megaphone className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-[var(--ps-text)]">
                        Advertiser Desk
                      </h3>
                      <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                        Manage community bulletins, monthly notice quotas &amp; Pay-Per passes
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)]">
                    <span>Open Advertiser Desk</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </Link>
              )}

              {hasOwnerHat && workspaceHref !== '/workspace/owner' && normalizedRole !== 'super_admin' && normalizedRole !== 'admin' && (
                <Link
                  href="/workspace/owner"
                  data-testid="profile-hub-owner-workspace-link"
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 hover:border-[var(--ps-accent)]/40 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400">
                      <Briefcase className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-[var(--ps-text)]">
                        My Businesses
                      </h3>
                      <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                        Manage your listings, orders, bookings, and staff assignments
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)]">
                    <span>Open My Businesses</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </Link>
              )}
            </div>
          ) : (
            <section
              data-testid="profile-become-partner-card"
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/8 p-4"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs">
                  <Briefcase className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-[var(--ps-text)]">
                    Become a Partner, Driver, or Bulletin Publisher
                  </h2>
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    Submit a quick verification application to list your shop, join the Pick N Drop fleet, or publish local bulletins.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Link
                  href="/onboarding?track=business"
                  data-testid="profile-apply-partner-btn"
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95"
                >
                  <span>Apply as Partner</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  href="/onboarding?track=driver"
                  data-testid="profile-apply-driver-btn"
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
                >
                  <Truck className="h-3.5 w-3.5 text-emerald-500" />
                  <span>Apply as Driver</span>
                </Link>
              </div>
            </section>
          )}

          {/* 2b. Role / Hat Quick-Launch Links */}
          <section
            aria-label="Workspace quick-launch shortcuts"
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[var(--ps-text)]">
                Quick-Launch Workspaces
              </h2>
              <Link
                href="/onboarding"
                className="text-xs font-semibold text-[var(--ps-accent)] hover:underline"
              >
                Update setup
              </Link>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <Link
                href="/workspace/advertiser"
                className="min-h-[52px] flex items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
              >
                <Megaphone className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                <span className="truncate">Bulletin &amp; Ads Desk</span>
              </Link>
              {(normalizedRole === 'owner' ||
                normalizedRole === 'admin' ||
                normalizedRole === 'super_admin') && (
                <Link
                  href="/workspace/owner"
                  className="min-h-[52px] flex items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
                >
                  <Briefcase className="h-4 w-4 text-sky-500 shrink-0" />
                  <span className="truncate">Owner Hub</span>
                </Link>
              )}
              {(normalizedRole === 'driver' ||
                hubStats.hasDriverRecord ||
                normalizedRole === 'admin' ||
                normalizedRole === 'super_admin') && (
                <Link
                  href="/workspace/driver"
                  className="min-h-[52px] flex items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
                >
                  <Truck className="h-4 w-4 text-emerald-500 shrink-0" />
                  <span className="truncate">Driver &amp; Fleet</span>
                </Link>
              )}
              {/* v21a: the hub_manager hat only exists for real hub managers — admins
                  manage hubs from Master Control instead */}
              {normalizedRole === 'hub_manager' && (
                <Link
                  href="/workspace/hub"
                  className="min-h-[52px] flex items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
                >
                  <Shield className="h-4 w-4 text-amber-500 shrink-0" />
                  <span className="truncate">Hub Desk</span>
                </Link>
              )}
              {(normalizedRole === 'mediator' ||
                normalizedRole === 'hub_manager' ||
                normalizedRole === 'admin' ||
                normalizedRole === 'super_admin') && (
                <Link
                  href="/workspace/mediator"
                  className="min-h-[52px] flex items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
                >
                  <Shield className="h-4 w-4 text-sky-500 shrink-0" />
                  <span className="truncate">Dispatch Desk</span>
                </Link>
              )}
              {(normalizedRole === 'admin' ||
                normalizedRole === 'super_admin') && (
                <Link
                  href="/admin"
                  className="min-h-[52px] flex items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
                >
                  <Crown className="h-4 w-4 text-purple-500 shrink-0" />
                  <span className="truncate">Master Control</span>
                </Link>
              )}
              <Link
                href="/civic"
                className="min-h-[52px] flex items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
              >
                <Phone className="h-4 w-4 text-rose-500 shrink-0" />
                <span className="truncate">24×7 Helplines</span>
              </Link>
              <Link
                href="/guides"
                data-testid="profile-role-guides-link"
                className="min-h-[52px] flex items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
              >
                <BadgeCheck className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                <span className="truncate">Role Guides</span>
              </Link>
            </div>
          </section>

          {/* 2c. Offline-Ready Active Booking OTPs (Customer-only IndexedDB Cache) */}
          {offlineOtpsCache && offlineOtpsCache.items.length > 0 && (
            <section
              id="offline-otps"
              data-testid="profile-offline-otps-card"
              className="rounded-2xl border border-emerald-500/35 bg-emerald-500/8 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Ticket className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h2 className="text-sm font-bold text-[var(--ps-text)]">
                    Safe Pickup &amp; Drop Codes (Available Offline)
                  </h2>
                </div>
                <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Synced {formatOfflineSyncTime(offlineOtpsCache.syncedAt)}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {offlineOtpsCache.items.map((item) => (
                  <div
                    key={`${item.kind}:${item.id}`}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-extrabold text-[var(--ps-text)]">
                        {item.code}
                      </span>
                      <span className="rounded-md bg-[var(--ps-accent)]/15 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                        {formatHumanStatus(item.status)}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                      {item.pickupLabel}
                      {item.dropoffLabel ? ` → ${item.dropoffLabel}` : ''}
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                      {item.pickupOtp && (
                        <span className="rounded-lg bg-[var(--ps-bg)] border border-[var(--ps-border)] px-2 py-1 font-mono font-bold">
                          Pickup: {item.pickupOtp}
                        </span>
                      )}
                      {item.dropoffOtp && (
                        <span className="rounded-lg bg-[var(--ps-bg)] border border-[var(--ps-border)] px-2 py-1 font-mono font-bold">
                          Dropoff: {item.dropoffOtp}
                        </span>
                      )}
                      {item.returnOtp && (
                        <span className="rounded-lg bg-[var(--ps-bg)] border border-[var(--ps-border)] px-2 py-1 font-mono font-bold">
                          Return: {item.returnOtp}
                        </span>
                      )}
                      {item.startOtp && (
                        <span className="rounded-lg bg-[var(--ps-bg)] border border-[var(--ps-border)] px-2 py-1 font-mono font-bold">
                          Start: {item.startOtp}
                        </span>
                      )}
                      {item.endOtp && (
                        <span className="rounded-lg bg-[var(--ps-bg)] border border-[var(--ps-border)] px-2 py-1 font-mono font-bold">
                          End: {item.endOtp}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 3. Bulletin Wallet & Subscription Card */}
          <section
            data-testid="profile-bulletin-wallet-card"
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Megaphone className="h-4 w-4 text-[var(--ps-accent)]" />
                <h2 className="text-sm font-bold text-[var(--ps-text)]">
                  Bulletin Wallet &amp; Subscription
                </h2>
              </div>
              <Link
                href="/bulletin"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-semibold text-[var(--ps-accent-fg)] hover:opacity-95"
              >
                <span>Post Bulletin / Plans</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Active Subscription Plan
                </p>
                <p className="mt-1 flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                  <Crown className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                  <span>
                    {hubStats.activeSubPlanName || 'No Active Monthly Plan'}
                  </span>
                </p>
                <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--ps-text-muted)]">
                  {hubStats.activeSubExpiresAt
                    ? `Expires ${new Date(
                        hubStats.activeSubExpiresAt
                      ).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}`
                    : 'Subscribe or buy a Single Post Pass on the Bulletin Board'}
                </p>
              </div>

              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Single Bulletin Post Passes
                </p>
                <p className="mt-1 flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)] tabular-nums">
                  <Ticket className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                  <span>
                    {hubStats.availablePostPasses} pass
                    {hubStats.availablePostPasses === 1 ? '' : 'es'} available
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                  One-time passes ready to publish announcements without a monthly plan.
                </p>
              </div>
            </div>
          </section>

          {/* 4. Dedicated "Saved Bookmarks & My Area" Primary Hub Card */}
          <section className="space-y-3">
            <div
              data-testid="profile-saved-bookmarks-card"
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3 shadow-xs"
            >
              <div className="flex items-center justify-between gap-3">
                <Link
                  href="/saved"
                  data-testid="profile-hub-bookmarks-link"
                  className="flex items-center gap-3 min-w-0 flex-1 group"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400">
                    <Bookmark className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-[var(--ps-text)] group-hover:text-[var(--ps-accent)] transition-colors">
                        Saved Bookmarks
                      </p>
                      <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-600 dark:text-amber-400 tabular-nums">
                        {totalSavedCount}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ps-text-muted)] truncate">
                      Places, properties, shop products, dishes, bulletins &amp; vehicles
                    </p>
                  </div>
                </Link>
                <Link
                  href="/saved"
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] shrink-0"
                >
                  <span>Open Saved</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ps-border)]/60 text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                  <span className="font-semibold text-[var(--ps-text)]">
                    My Area (Favorite Localities):
                  </span>
                  <span className="text-[var(--ps-text-muted)] truncate">
                    {favoriteLocalities.length > 0
                      ? favoriteLocalities.join(', ')
                      : 'Choose 1–3 favorite localities'}
                  </span>
                </div>
                <Link
                  href="/settings#my-area"
                  data-testid="profile-my-area-link"
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-[var(--ps-accent)]/12 px-3 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/18 transition-colors shrink-0"
                >
                  <span>Edit My Area</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>

            {/* 4b. Collapsible "My Orders & Activity" Card */}
            <div
              data-testid="profile-activity-ledger-card"
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden transition-all shadow-xs"
            >
              {/* Main Row */}
              <div className="flex items-center justify-between gap-3 p-4">
                <Link
                  href="/activity"
                  data-testid="profile-hub-activities-link"
                  className="flex items-center gap-3 min-w-0 flex-1 group"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-theme-primary/10 text-theme-primary">
                    <Activity className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-[var(--ps-text)] group-hover:text-theme-primary transition-colors">
                        My Orders &amp; Activity
                      </p>
                      <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded-full bg-theme-primary/10 text-theme-primary tabular-nums">
                        {hubStats.activeTripsCount +
                          hubStats.activeResourceBookingsCount +
                          hubStats.activeCommerceCount +
                          hubStats.activeVisitRequestsCount +
                          hubStats.activePrintOrdersCount +
                          hubStats.paymentReceiptsCount}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ps-text-muted)] truncate">
                      Orders, bookings, prints, active trips &amp; receipts
                    </p>
                  </div>
                </Link>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsLedgerExpanded((prev) => !prev);
                    }}
                    aria-expanded={isLedgerExpanded}
                    aria-label="Toggle activity shortcuts"
                    className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-5 h-5 transition-transform duration-200 ${
                        isLedgerExpanded ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Nested Shortcuts Rows (Collapsible) */}
              <AnimatePresence initial={false}>
                {isLedgerExpanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ type: 'spring', stiffness: 350, damping: 30 }}
                    className="overflow-hidden border-t border-[var(--ps-border)]/60 bg-[var(--ps-bg)]/40 divide-y divide-[var(--ps-border)]/40 text-xs"
                  >
                    <Link
                      href="/activity?tab=trips"
                      data-testid="profile-hub-trips-link"
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--ps-surface-alt)] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Activity className="h-4 w-4 text-emerald-500 shrink-0" />
                        <div className="min-w-0">
                          <span className="font-bold text-[var(--ps-text)] block">
                            Active Trips &amp; Bookings
                          </span>
                          <span className="text-[11px] text-[var(--ps-text-muted)] truncate block">
                            Pick N Drop &amp; Scheduled Vehicles
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                        {hubStats.activeTripsCount}
                      </span>
                    </Link>

                    <Link
                      href="/activity?tab=bookings"
                      data-testid="profile-hub-resource-bookings-link"
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--ps-surface-alt)] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <CalendarDays className="h-4 w-4 text-indigo-500 shrink-0" />
                        <div className="min-w-0">
                          <span className="font-bold text-[var(--ps-text)] block">
                            Venues &amp; Stays Bookings
                          </span>
                          <span className="text-[11px] text-[var(--ps-text-muted)] truncate block">
                            Turf slots, halls, hotels &amp; check-in codes
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
                        {hubStats.activeResourceBookingsCount}
                      </span>
                    </Link>

                    <Link
                      href="/activity?tab=commerce"
                      data-testid="profile-hub-commerce-link"
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--ps-surface-alt)] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ShoppingBag className="h-4 w-4 text-orange-500 shrink-0" />
                        <div className="min-w-0">
                          <span className="font-bold text-[var(--ps-text)] block">
                            Food &amp; Shop Orders
                          </span>
                          <span className="text-[11px] text-[var(--ps-text-muted)] truncate block">
                            Storefronts, menus &amp; table bookings
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold text-orange-600 dark:text-orange-400 tabular-nums">
                        {hubStats.activeCommerceCount}
                      </span>
                    </Link>

                    <Link
                      href="/activity?tab=payments"
                      data-testid="profile-hub-payments-link"
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--ps-surface-alt)] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Receipt className="h-4 w-4 text-sky-500 shrink-0" />
                        <div className="min-w-0">
                          <span className="font-bold text-[var(--ps-text)] block">
                            Payment Receipts
                          </span>
                          <span className="text-[11px] text-[var(--ps-text-muted)] truncate block">
                            UPI UTRs, Razorpay &amp; refund history
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold text-sky-600 dark:text-sky-400 tabular-nums">
                        {hubStats.paymentReceiptsCount}
                      </span>
                    </Link>

                    <Link
                      href="/activity?tab=print"
                      data-testid="profile-hub-print-orders-link"
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--ps-surface-alt)] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Printer className="h-4 w-4 text-theme-primary shrink-0" />
                        <div className="min-w-0">
                          <span className="font-bold text-[var(--ps-text)] block">
                            Print &amp; Digital Orders
                          </span>
                          <span className="text-[11px] text-[var(--ps-text-muted)] truncate block">
                            Uploads, custom quotes &amp; pickup codes
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold text-theme-primary tabular-nums">
                        {hubStats.activePrintOrdersCount}
                      </span>
                    </Link>

                    <Link
                      href="/activity?tab=enquiries"
                      data-testid="profile-hub-timeline-link"
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--ps-surface-alt)] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <CalendarDays className="h-4 w-4 text-violet-500 shrink-0" />
                        <div className="min-w-0">
                          <span className="font-bold text-[var(--ps-text)] block">
                            Site Visits, Enquiries &amp; Activity Timeline
                          </span>
                          <span className="text-[11px] text-[var(--ps-text-muted)] truncate block">
                            Property visit approvals &amp; recent activity history
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold text-violet-600 dark:text-violet-400 tabular-nums">
                        {hubStats.activeVisitRequestsCount}
                      </span>
                    </Link>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Invite Friends & Referrals */}
            <ReferralCard />

            {/* Appearance & Notification Preferences */}
            <Link
              href="/settings"
              data-testid="profile-hub-settings-link"
              className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 hover:border-[var(--ps-accent)]/60 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-500/12 text-slate-700 dark:text-slate-300">
                  <Settings className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--ps-text)]">
                    Appearance &amp; Notification Preferences
                  </p>
                  <p className="text-xs text-[var(--ps-text-muted)] truncate">
                    Theme, scale, language, locality &amp; per-category bell alert toggles
                  </p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0" />
            </Link>

            {/* Guarded Account Deactivation Link */}
            <Link
              href="/settings#deactivate-account"
              data-testid="profile-deactivate-account-link"
              className="flex items-center justify-between gap-3 rounded-2xl border border-rose-500/25 bg-rose-500/[0.03] px-4 py-3 hover:border-rose-500/45 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
                  <Shield className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[var(--ps-text)]">
                    Deactivate or Delete Account
                  </p>
                  <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                    Self-serve account closure with automatic active order &amp; payout checks
                  </p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0" />
            </Link>
          </section>

          {/* Footer Quick Actions */}
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <Link
              href="/explore"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
            >
              <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Explore Map</span>
            </Link>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              data-testid="profile-sign-out-btn"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 text-xs font-semibold text-rose-600 dark:text-rose-400 transition hover:bg-rose-500/20 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </>
      )}
      {confirmDialog}
    </div>
  );
}

export default function ProfilePage() {
  return (
    <ProtectedRoute>
      <ProfileContent />
    </ProtectedRoute>
  );
}
