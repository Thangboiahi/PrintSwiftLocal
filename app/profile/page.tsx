'use client';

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
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Crown,
  Edit3,
  ExternalLink,
  Layers,
  LogOut,
  Mail,
  MapPin,
  Megaphone,
  Phone,
  Plus,
  Printer,
  Receipt,
  Settings,
  Shield,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Ticket,
  Truck,
  UserCheck,
} from 'lucide-react';
import {
  OPTIMISTIC_PROFILE_STORAGE_KEY,
  OptimisticProfilePayload,
  SocialPlatformIcon,
  resolveSocialLinkHref,
} from '@/components/navigation/Header';
import { PendingStaffInvitesPanel } from '@/components/shared/PendingStaffInvitesPanel';
import { ProfileQrCodesCard } from '@/components/scanner/ProfileQrCodesCard';
import { ProtectedRoute } from '@/components/shared/ProtectedRoute';
import ProfileLoading from './loading';
import {
  getEffectiveRoleWithOverride,
  getViewAsRoleCookie,
  useAppStore,
  useAuth,
} from '@/lib/store';
import {
  CANONICAL_ROLE_BY_ID,
  normalizeSubscribablePlanRoles,
  type CanonicalRoleId,
} from '@/lib/auth/role-registry';
import { RoleToggleModal } from '@/components/profile/RoleToggleModal';
import { ReferralCard } from '@/components/referrals/ReferralCard';
import ProfileCreditsCard from '@/components/referrals/ProfileCreditsCard';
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
import { authedRpc } from '@/lib/supabase/authed-rpc';
import {
  buildPublicUserPlanSnapshot,
  type PendingPlanCheckoutInfo,
} from '@/lib/subscriptions/public-plan-state';

function getCanonicalRoleLabel(roleId: CanonicalRoleId): string {
  if (roleId === 'visitor') return 'Visitor';
  return CANONICAL_ROLE_BY_ID[roleId]?.label || 'Visitor';
}

function formatRoleLabel(rawRole: string): string {
  const normalized = rawRole.trim().toLowerCase();
  switch (normalized) {
    case 'visitor':
    case 'user':
    case 'customer':
      return 'Visitor';
    case 'driver':
      return CANONICAL_ROLE_BY_ID.driver.label;
    case 'owner':
    case 'business_owner':
      return CANONICAL_ROLE_BY_ID.owner.label;
    case 'advertiser':
    case 'bulletin_advertiser':
      return CANONICAL_ROLE_BY_ID.advertiser.label;
    case 'staff':
    case 'agent':
      return CANONICAL_ROLE_BY_ID.staff.label;
    case 'mediator':
    case 'dispatch_mediator':
      return CANONICAL_ROLE_BY_ID.mediator.label;
    case 'hub_manager':
      return CANONICAL_ROLE_BY_ID.hub_manager.label;
    case 'admin':
      return CANONICAL_ROLE_BY_ID.admin.label;
    case 'super_admin':
      return CANONICAL_ROLE_BY_ID.super_admin.label;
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

function getRolePillStyle(roleId: CanonicalRoleId): string {
  switch (roleId) {
    case 'super_admin':
      return 'border-purple-500/35 bg-purple-500/12 text-purple-700 dark:text-purple-300';
    case 'admin':
      return 'border-indigo-500/35 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300';
    case 'hub_manager':
      return 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
    case 'mediator':
      return 'border-cyan-500/35 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300';
    case 'owner':
      return 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300';
    case 'advertiser':
      return 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300';
    case 'staff':
      return 'border-teal-500/35 bg-teal-500/12 text-teal-700 dark:text-teal-300';
    case 'driver':
      return 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300';
    default:
      return 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]';
  }
}

interface ParsedSubscriptionEntry {
  id: string;
  planId: string;
  planName: string;
  status: string;
  expiresAt: string | null;
  stackQuantity: number;
  isDefaultFree: boolean;
  isAddon: boolean;
  addonType: string | null;
  applicableRootKeys: string[];
  maxListings: number | null;
  canPostBulletin: boolean;
  monthlyBulletinPosts: number | null;
  allowListingYoutube: boolean;
  canUsePos: boolean;
}

/**
 * Explicit `subscription_plans` columns for the profile plan card. `select('*')`
 * is rejected (permission denied) because `target_user_ids` is withheld from
 * anon/authenticated by column-level grants (v40c/v40i).
 */
const PROFILE_PLAN_COLUMNS =
  'id, slug, name, title, price_inr, plan_scope, is_default_free, is_addon, addon_type, entitlements, applicable_root_keys, applicable_roles, monthly_bulletin_posts, can_post_bulletin, allow_listing_youtube, can_use_pos';
const PROFILE_SUBSCRIPTION_SELECT =
  `id, plan_id, status, starts_at, ends_at, expires_at, created_at, stack_quantity, parent_subscription_id, subscription_plans(${PROFILE_PLAN_COLUMNS})` as const;

function parsePlanRecord(
  rawPlan: Record<string, unknown> | null | undefined,
  subMeta: {
    id: string;
    planId: string;
    status: string;
    expiresAt: string | null;
    stackQuantity: number;
  }
): ParsedSubscriptionEntry | null {
  if (!rawPlan) return null;
  const ent =
    rawPlan.entitlements && typeof rawPlan.entitlements === 'object' && !Array.isArray(rawPlan.entitlements)
      ? (rawPlan.entitlements as Record<string, unknown>)
      : {};
  const entBulletins =
    ent.bulletins && typeof ent.bulletins === 'object' && !Array.isArray(ent.bulletins)
      ? (ent.bulletins as Record<string, unknown>)
      : {};
  const entYoutube =
    ent.youtube_embeds && typeof ent.youtube_embeds === 'object' && !Array.isArray(ent.youtube_embeds)
      ? (ent.youtube_embeds as Record<string, unknown>)
      : {};

  const rawRootKeys = Array.isArray(rawPlan.applicable_root_keys)
    ? rawPlan.applicable_root_keys.map((v) => String(v).trim()).filter(Boolean)
    : Array.isArray(ent.allowed_listing_types)
      ? ent.allowed_listing_types.map((v) => String(v).trim()).filter(Boolean)
      : [];

  const rawMaxListings =
    rawPlan.max_listings !== undefined
      ? rawPlan.max_listings
      : ent.max_listings !== undefined
        ? ent.max_listings
        : undefined;
  const maxListings =
    rawMaxListings === null
      ? null
      : typeof rawMaxListings === 'number' && Number.isFinite(rawMaxListings)
        ? Math.max(0, Math.floor(rawMaxListings))
        : 1;

  const rawBulletinQuota =
    rawPlan.monthly_bulletin_posts !== undefined
      ? rawPlan.monthly_bulletin_posts
      : entBulletins.limit !== undefined
        ? entBulletins.limit
        : 0;
  const monthlyBulletinPosts =
    rawBulletinQuota === null
      ? null
      : typeof rawBulletinQuota === 'number' && Number.isFinite(rawBulletinQuota)
        ? Math.max(0, Math.floor(rawBulletinQuota))
        : 0;

  const canPostBulletin =
    typeof rawPlan.can_post_bulletin === 'boolean'
      ? rawPlan.can_post_bulletin
      : Boolean(entBulletins.enabled) || (monthlyBulletinPosts === null || monthlyBulletinPosts > 0);

  const allowListingYoutube =
    typeof rawPlan.allow_listing_youtube === 'boolean'
      ? rawPlan.allow_listing_youtube
      : typeof ent.allow_listing_youtube === 'boolean'
        ? ent.allow_listing_youtube
        : Boolean(entYoutube.enabled);

  const canUsePos =
    typeof rawPlan.can_use_pos === 'boolean'
      ? rawPlan.can_use_pos
      : typeof ent.can_use_pos === 'boolean'
        ? ent.can_use_pos
        : ent.pos_counter && typeof ent.pos_counter === 'object'
          ? (ent.pos_counter as Record<string, unknown>).enabled === true
          : rawPlan.addon_type === 'counter_pos';

  return {
    id: subMeta.id,
    planId: subMeta.planId,
    planName: String(
      (typeof rawPlan.title === 'string' && rawPlan.title.trim()) ||
        (typeof rawPlan.name === 'string' && rawPlan.name.trim()) ||
        (rawPlan.is_default_free ? 'Default Free Tier' : 'Partner Plan')
    ),
    status: subMeta.status,
    expiresAt: subMeta.expiresAt,
    stackQuantity: Math.max(1, subMeta.stackQuantity),
    isDefaultFree: Boolean(rawPlan.is_default_free),
    isAddon: Boolean(rawPlan.is_addon),
    addonType: typeof rawPlan.addon_type === 'string' ? rawPlan.addon_type : null,
    applicableRootKeys: rawRootKeys,
    maxListings,
    canPostBulletin,
    monthlyBulletinPosts,
    allowListingYoutube,
    canUsePos,
  };
}

function formatIstDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

function getDaysLeft(isoDate: string | null | undefined): number | null {
  if (!isoDate) return null;
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.ceil((ms - Date.now()) / (24 * 60 * 60 * 1000)));
}

interface ProfileLiveHubStats {
  driverKycVerified: boolean;
  hasDriverRecord: boolean;
  hasOwnerHat: boolean;
  hasAdvertiserHat: boolean;
  hasDriverHat: boolean;
  hasStaffHat: boolean;
  hasMediatorHat: boolean;
  hasHubManagerHat: boolean;
  activeBaseSub: ParsedSubscriptionEntry | null;
  activeBaseSubs: ParsedSubscriptionEntry[];
  activeAddons: ParsedSubscriptionEntry[];
  pendingSubscriptionCheckouts: PendingPlanCheckoutInfo[];
  hasRecentOrActiveSubscription: boolean;
  defaultFreePlanName: string;
  defaultFreePerks: ParsedSubscriptionEntry | null;
  availablePostPasses: number;
  /** Live `get_effective_entitlements` POS verdict; null when the RPC was unavailable. */
  entitlementPosCounter: boolean | null;
  /** Unbound pay-per passes (pass_status = 'available'). */
  availablePayPerPasses: Array<{ id: string; moduleKey: string }>;
  /** Paid, unexpired pay-per unlocks bound to a listing/item. */
  activePayPerUnlocks: Array<{ id: string; moduleKey: string; paidUntil: string | null }>;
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
  const [activeDevicesCount, setActiveDevicesCount] = useState<number>(0);
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  useEffect(() => {
    const uid = authUser?.id;
    if (!uid || !isSupabaseConfigured()) {
      setActiveDevicesCount(0);
      return;
    }
    let active = true;
    void Promise.resolve(supabase.rpc('get_my_active_sessions'))
      .then(({ data, error }) => {
        if (!active || error || !Array.isArray(data)) return;
        setActiveDevicesCount(data.length);
      })
      .catch(() => {
        // Non-fatal if session RPC is not yet migrated
      });
    return () => {
      active = false;
    };
  }, [authUser?.id]);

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
    hasOwnerHat: false,
    hasAdvertiserHat: false,
    hasDriverHat: false,
    hasStaffHat: false,
    hasMediatorHat: false,
    hasHubManagerHat: false,
    activeBaseSub: null,
    activeBaseSubs: [],
    activeAddons: [],
    pendingSubscriptionCheckouts: [],
    hasRecentOrActiveSubscription: false,
    defaultFreePlanName: 'Default Free Tier',
    defaultFreePerks: null,
    availablePostPasses: 0,
    entitlementPosCounter: null,
    availablePayPerPasses: [],
    activePayPerUnlocks: [],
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

        // Load Hub Stats (All Subscriptions, Passes, Hats, Trips, Receipts, Role Pending Actions)
        const nowMs = Date.now();
        const roleLower = effectiveLoadedRole.toLowerCase();

        const [
          subsRes,
          defaultFreeRes,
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
          hatsRpcRes,
          effEntRes,
          payPerRes,
          recentIntentsRes,
        ] = await Promise.all([
          supabase
            .from('user_subscriptions')
            .select(PROFILE_SUBSCRIPTION_SELECT)
            .eq('user_id', targetId)
            .order('expires_at', { ascending: false })
            .limit(25),
          supabase
            .from('subscription_plans')
            .select(PROFILE_PLAN_COLUMNS)
            .eq('is_default_free', true)
            .limit(1)
            .maybeSingle(),
          supabase
            .from('bulletin_post_passes')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', targetId)
            .eq('status', 'available')
            .is('used_bulletin_id', null),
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
          supabase
            .from('drivers')
            .select('id, kyc_verified, is_active')
            .eq('profile_id', targetId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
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
          authedRpc('get_user_operational_hats', { p_user_id: targetId }),
          // Same live resolver OwnerWorkspace uses: status IN ('active','trialing')
          // AND COALESCE(ends_at, expires_at) > now(), base + stacked add-ons + overrides.
          supabase.rpc('get_effective_entitlements', {
            p_user_id: targetId,
            p_listing_id: null,
          }),
          supabase
            .from('pay_per_orders')
            .select('id, module_key, status, pass_status, paid_until')
            .eq('user_id', targetId)
            .or(
              `pass_status.eq.available,and(status.eq.paid,paid_until.gt.${new Date(nowMs).toISOString()})`
            )
            .order('created_at', { ascending: false })
            .limit(25),
          supabase
            .from('payment_intents')
            .select(
              'id, intent_code, purpose, reference_id, amount_inr, upi_utr_ref, status, expires_at, created_at'
            )
            .eq('user_id', targetId)
            .order('created_at', { ascending: false })
            .limit(30),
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
          const rawSubRows = Array.isArray(subsRes.data)
            ? (subsRes.data as Array<Record<string, unknown>>)
            : [];

          let hasActiveAdvertiserSub = false;
          let hasActiveOwnerSub = false;
          const activePaidBaseByPlanId = new Map<string, ParsedSubscriptionEntry>();
          let activeFallbackFreeSub: ParsedSubscriptionEntry | null = null;
          let activeAddons: ParsedSubscriptionEntry[] = [];
          const allActiveParsed: ParsedSubscriptionEntry[] = [];

          for (const row of rawSubRows) {
            const statusStr = String(row.status || '').toLowerCase();
            const isActiveStatus = statusStr === 'active' || statusStr === 'trialing';
            const expRaw =
              typeof row.ends_at === 'string' && row.ends_at
                ? row.ends_at
                : typeof row.expires_at === 'string' && row.expires_at
                  ? row.expires_at
                  : null;
            const notExpired = !expRaw || (Number.isFinite(Date.parse(expRaw)) && Date.parse(expRaw) >= nowMs);
            if (!isActiveStatus || !notExpired) continue;

            const rawPlan = row.subscription_plans
              ? Array.isArray(row.subscription_plans)
                ? ((row.subscription_plans[0] as Record<string, unknown>) ?? null)
                : (row.subscription_plans as Record<string, unknown>)
              : null;
            const parsed = parsePlanRecord(rawPlan, {
              id: String(row.id || ''),
              planId: String(row.plan_id || rawPlan?.id || ''),
              status: statusStr,
              expiresAt: expRaw,
              stackQuantity: Number(row.stack_quantity ?? 1),
            });
            if (!parsed) continue;
            allActiveParsed.push(parsed);

            if (parsed.isAddon) {
              activeAddons.push(parsed);
            } else if (!parsed.isDefaultFree) {
              const existingPaid = activePaidBaseByPlanId.get(parsed.planId);
              const existingEndMs = existingPaid?.expiresAt
                ? Date.parse(existingPaid.expiresAt)
                : Number.POSITIVE_INFINITY;
              const nextEndMs = parsed.expiresAt
                ? Date.parse(parsed.expiresAt)
                : Number.POSITIVE_INFINITY;
              if (!existingPaid || nextEndMs > existingEndMs) {
                activePaidBaseByPlanId.set(parsed.planId, parsed);
              }
              const rawRoles = Array.isArray(rawPlan?.applicable_roles)
                ? rawPlan.applicable_roles.map((r) => String(r || ''))
                : [];
              const canonicalRoles = normalizeSubscribablePlanRoles(rawRoles, false);
              if (canonicalRoles.includes('advertiser')) {
                hasActiveAdvertiserSub = true;
              }
              if (canonicalRoles.includes('owner')) {
                hasActiveOwnerSub = true;
              }
              if (canonicalRoles.length === 0) {
                if (parsed.canPostBulletin) hasActiveAdvertiserSub = true;
                hasActiveOwnerSub = true;
              }
            } else if (!activeFallbackFreeSub) {
              activeFallbackFreeSub = parsed;
            }
          }

          let activePaidBaseSubs: ParsedSubscriptionEntry[] = Array.from(
            activePaidBaseByPlanId.values()
          ).sort((a, b) => {
            const aMs = a.expiresAt ? Date.parse(a.expiresAt) : Number.MAX_SAFE_INTEGER;
            const bMs = b.expiresAt ? Date.parse(b.expiresAt) : Number.MAX_SAFE_INTEGER;
            return bMs - aMs;
          });
          let activeBaseSub: ParsedSubscriptionEntry | null =
            activePaidBaseSubs[0] ?? activeFallbackFreeSub;

          // Reconcile with the live entitlement resolver so /profile shows exactly
          // what OwnerWorkspace enforces while preserving ALL stacked active Base Plans.
          const effEnt =
            !effEntRes.error && effEntRes.data && typeof effEntRes.data === 'object'
              ? (effEntRes.data as Record<string, unknown>)
              : null;
          let entitlementPosCounter: boolean | null = null;
          if (effEnt) {
            const posObj =
              effEnt.pos_counter && typeof effEnt.pos_counter === 'object'
                ? (effEnt.pos_counter as Record<string, unknown>)
                : null;
            const featObj =
              effEnt.features && typeof effEnt.features === 'object'
                ? (effEnt.features as Record<string, unknown>)
                : {};
            entitlementPosCounter =
              effEnt.is_super_admin_bypass === true ||
              effEnt.can_use_pos === true ||
              posObj?.enabled === true ||
              featObj.pos_counter === true;

            const rpcBasePlanId =
              typeof effEnt.base_plan_id === 'string' && effEnt.base_plan_id
                ? effEnt.base_plan_id
                : null;
            const rpcEndsAt =
              typeof effEnt.ends_at === 'string' && effEnt.ends_at ? effEnt.ends_at : null;
            const rpcStatus =
              typeof effEnt.subscription_status === 'string'
                ? effEnt.subscription_status.toLowerCase()
                : 'active';
            const rpcAddonIds = Array.isArray(effEnt.active_addon_ids)
              ? effEnt.active_addon_ids.map((v) => String(v))
              : null;

            const missingPlanIds = new Set<string>();
            if (rpcBasePlanId) {
              const existingIdx = activePaidBaseSubs.findIndex(
                (p) => p.planId === rpcBasePlanId
              );
              if (existingIdx >= 0) {
                const updated: ParsedSubscriptionEntry = {
                  ...activePaidBaseSubs[existingIdx],
                  expiresAt: rpcEndsAt ?? activePaidBaseSubs[existingIdx].expiresAt,
                  status:
                    rpcStatus === 'trialing'
                      ? 'trialing'
                      : activePaidBaseSubs[existingIdx].status,
                };
                activePaidBaseSubs = [
                  updated,
                  ...activePaidBaseSubs.filter((_, idx) => idx !== existingIdx),
                ];
                activeBaseSub = updated;
              } else {
                const match = allActiveParsed.find(
                  (p) => !p.isAddon && p.planId === rpcBasePlanId
                );
                if (match) {
                  const updated: ParsedSubscriptionEntry = {
                    ...match,
                    expiresAt: rpcEndsAt ?? match.expiresAt,
                    status: rpcStatus === 'trialing' ? 'trialing' : match.status,
                  };
                  if (!updated.isDefaultFree) {
                    activePaidBaseSubs = [updated, ...activePaidBaseSubs];
                  }
                  activeBaseSub = activePaidBaseSubs[0] ?? updated;
                } else {
                  missingPlanIds.add(rpcBasePlanId);
                }
              }
            } else if (
              effEnt.is_super_admin_bypass !== true &&
              activePaidBaseSubs.length === 0
            ) {
              // Resolver found no active base plan → user is on the Default Free Tier.
              activeBaseSub = activeFallbackFreeSub;
            }

            if (rpcAddonIds) {
              const addonIdSet = new Set(rpcAddonIds);
              activeAddons = allActiveParsed.filter(
                (p) => p.isAddon && addonIdSet.has(p.planId)
              );
              for (const id of rpcAddonIds) {
                if (!activeAddons.some((a) => a.planId === id)) missingPlanIds.add(id);
              }
            }

            // Plans the resolver counts but the embedded join did not return.
            if (missingPlanIds.size > 0) {
              const { data: planRows } = await supabase
                .from('subscription_plans')
                .select(PROFILE_PLAN_COLUMNS)
                .in('id', Array.from(missingPlanIds));
              for (const plan of (planRows || []) as Array<Record<string, unknown>>) {
                const planId = String(plan.id || '');
                const parsedPlan = parsePlanRecord(plan, {
                  id: `eff-${planId}`,
                  planId,
                  status: rpcStatus === 'trialing' ? 'trialing' : 'active',
                  expiresAt: planId === rpcBasePlanId ? rpcEndsAt : null,
                  stackQuantity: 1,
                });
                if (!parsedPlan) continue;
                if (planId === rpcBasePlanId) {
                  if (
                    !parsedPlan.isAddon &&
                    !parsedPlan.isDefaultFree &&
                    !activePaidBaseSubs.some((p) => p.planId === parsedPlan.planId)
                  ) {
                    activePaidBaseSubs = [parsedPlan, ...activePaidBaseSubs];
                  }
                  activeBaseSub = activePaidBaseSubs[0] ?? parsedPlan;
                } else if (parsedPlan.isAddon) {
                  activeAddons.push(parsedPlan);
                }
              }
            }
          }

          const recentIntentRows =
            Array.isArray(recentIntentsRes.data) && !recentIntentsRes.error
              ? (recentIntentsRes.data as Array<Record<string, unknown>>)
              : [];
          const publicPlanSnap = buildPublicUserPlanSnapshot(
            rawSubRows,
            recentIntentRows,
            [],
            nowMs
          );
          const pendingSubscriptionCheckouts = publicPlanSnap.pendingCheckouts;
          const resolvedActiveBaseSubs =
            activePaidBaseSubs.length > 0
              ? activePaidBaseSubs
              : activeBaseSub
                ? [activeBaseSub]
                : [];

          const payPerRows = Array.isArray(payPerRes.data) && !payPerRes.error
            ? (payPerRes.data as Array<Record<string, unknown>>)
            : [];
          const availablePayPerPasses = payPerRows
            .filter((r) => r.pass_status === 'available')
            .map((r) => ({ id: String(r.id), moduleKey: String(r.module_key || '') }));
          const activePayPerUnlocks = payPerRows
            .filter(
              (r) =>
                r.pass_status !== 'available' &&
                r.status === 'paid' &&
                typeof r.paid_until === 'string' &&
                Date.parse(r.paid_until) > nowMs
            )
            .map((r) => ({
              id: String(r.id),
              moduleKey: String(r.module_key || ''),
              paidUntil: typeof r.paid_until === 'string' ? r.paid_until : null,
            }));

          const defaultFreeRaw =
            defaultFreeRes.data && typeof defaultFreeRes.data === 'object'
              ? (defaultFreeRes.data as Record<string, unknown>)
              : null;
          const defaultFreePerks = parsePlanRecord(defaultFreeRaw, {
            id: 'default-free',
            planId: String(defaultFreeRaw?.id || 'default-free'),
            status: 'active',
            expiresAt: null,
            stackQuantity: 1,
          });
          const defaultFreePlanName = defaultFreePerks?.planName || 'Default Free Tier';

          const driverRow = driverRes.data as {
            id?: string;
            kyc_verified?: boolean;
            is_active?: boolean;
          } | null;

          let hasApprovedAdvertiserApp = false;
          let hasApprovedBusinessApp = false;
          let hasApprovedDriverApp = false;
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
              if (t === 'driver') {
                hasApprovedDriverApp = true;
              }
            }
          }

          const hatsPayload =
            !hatsRpcRes.error && hatsRpcRes.data && typeof hatsRpcRes.data === 'object'
              ? (hatsRpcRes.data as {
                  owned_listings_count?: number;
                  owned_vehicles_count?: number;
                  active_staff_assignments?: Array<unknown>;
                  driver_profile?: { is_active?: boolean } | null;
                  managed_hubs?: Array<unknown>;
                })
              : null;

          const authoredBulletinsCount = authoredBulletinsRes.count ?? 0;
          const ownedListingsCount =
            (ownedListingsCountRes.count ?? 0) +
            Number(hatsPayload?.owned_listings_count ?? 0) +
            Number(hatsPayload?.owned_vehicles_count ?? 0);
          const staffAssignmentsCount = Array.isArray(hatsPayload?.active_staff_assignments)
            ? hatsPayload.active_staff_assignments.length
            : 0;
          const managedHubsCount = Array.isArray(hatsPayload?.managed_hubs)
            ? hatsPayload.managed_hubs.length
            : 0;

          const rawRoleLower = String(
            (data as Record<string, unknown> | null)?.admin_role ||
              (data as Record<string, unknown> | null)?.role ||
              initialEmailRole ||
              'visitor'
          )
            .trim()
            .toLowerCase();

          const resolvedOwnerHat =
            rawRoleLower === 'owner' ||
            hasApprovedBusinessApp ||
            hasActiveOwnerSub ||
            ownedListingsCount > 0;
          const resolvedAdvertiserHat =
            rawRoleLower === 'advertiser' ||
            hasApprovedAdvertiserApp ||
            hasActiveAdvertiserSub ||
            authoredBulletinsCount > 0;
          const resolvedDriverHat =
            rawRoleLower === 'driver' ||
            Boolean(driverRow?.id && driverRow.is_active !== false) ||
            Boolean(hatsPayload?.driver_profile && hatsPayload.driver_profile.is_active !== false) ||
            hasApprovedDriverApp;
          const resolvedStaffHat =
            rawRoleLower === 'staff' || staffAssignmentsCount > 0;
          const resolvedHubManagerHat =
            rawRoleLower === 'hub_manager' || managedHubsCount > 0;
          const resolvedMediatorHat =
            rawRoleLower === 'mediator' || resolvedHubManagerHat;

          if (roleLower === 'advertiser' && !workspacePendingLabel) {
            workspacePendingLabel =
              authoredBulletinsCount > 0
                ? `${authoredBulletinsCount} bulletin${authoredBulletinsCount === 1 ? '' : 's'} published`
                : 'Ready to publish notices';
          }

          setHubStats({
            driverKycVerified: Boolean(driverRow?.kyc_verified),
            hasDriverRecord: Boolean(driverRow?.id),
            hasOwnerHat: resolvedOwnerHat,
            hasAdvertiserHat: resolvedAdvertiserHat,
            hasDriverHat: resolvedDriverHat,
            hasStaffHat: resolvedStaffHat,
            hasMediatorHat: resolvedMediatorHat,
            hasHubManagerHat: resolvedHubManagerHat,
            activeBaseSub,
            activeBaseSubs: resolvedActiveBaseSubs,
            activeAddons,
            pendingSubscriptionCheckouts,
            hasRecentOrActiveSubscription:
              rawSubRows.length > 0 || pendingSubscriptionCheckouts.length > 0,
            defaultFreePlanName,
            defaultFreePerks,
            availablePostPasses: passesRes.count ?? 0,
            entitlementPosCounter,
            availablePayPerPasses,
            activePayPerUnlocks,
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

  const normalizedRole = profileState.role.trim().toLowerCase();
  const isRoleOverridden = Boolean(
    normalizedRealRole === 'super_admin' &&
      viewAsRole &&
      viewAsRole !== 'actual' &&
      viewAsRole !== 'super_admin'
  );

  const isSuperAdmin = !isRoleOverridden && normalizedRealRole === 'super_admin';
  const isAdmin = !isRoleOverridden && normalizedRole === 'admin';
  const isPrivilegedAdmin = isSuperAdmin || isAdmin;

  const hasOwnerHat = isRoleOverridden
    ? normalizedRole === 'owner'
    : normalizedRole === 'owner' || hubStats.hasOwnerHat;
  const hasAdvertiserHat = isRoleOverridden
    ? normalizedRole === 'advertiser'
    : normalizedRole === 'advertiser' || hubStats.hasAdvertiserHat;
  const hasDriverHat = isRoleOverridden
    ? normalizedRole === 'driver'
    : normalizedRole === 'driver' || hubStats.hasDriverHat;
  const hasStaffHat = isRoleOverridden
    ? normalizedRole === 'staff'
    : normalizedRole === 'staff' || hubStats.hasStaffHat;
  const hasHubManagerHat = isRoleOverridden
    ? normalizedRole === 'hub_manager'
    : normalizedRole === 'hub_manager' || hubStats.hasHubManagerHat;
  const hasMediatorHat = isRoleOverridden
    ? normalizedRole === 'mediator' || normalizedRole === 'hub_manager'
    : normalizedRole === 'mediator' || hasHubManagerHat || hubStats.hasMediatorHat;

  const headerRoleIds: CanonicalRoleId[] = isRoleOverridden
    ? ([
        normalizedRole === 'owner' ||
        normalizedRole === 'advertiser' ||
        normalizedRole === 'driver' ||
        normalizedRole === 'staff' ||
        normalizedRole === 'mediator' ||
        normalizedRole === 'hub_manager'
          ? (normalizedRole as CanonicalRoleId)
          : 'visitor',
      ] as CanonicalRoleId[])
    : (() => {
        const list: CanonicalRoleId[] = [];
        if (isSuperAdmin) list.push('super_admin');
        else if (isAdmin) list.push('admin');
        if (hasHubManagerHat) list.push('hub_manager');
        if (hasMediatorHat && !hasHubManagerHat) list.push('mediator');
        if (hasOwnerHat) list.push('owner');
        if (hasAdvertiserHat) list.push('advertiser');
        if (hasDriverHat) list.push('driver');
        if (hasStaffHat) list.push('staff');
        if (list.length === 0) list.push('visitor');
        return list;
      })();

  const activePaidBaseSubs = useMemo(
    () => hubStats.activeBaseSubs.filter((s) => !s.isDefaultFree),
    [hubStats.activeBaseSubs]
  );
  const activeBase = activePaidBaseSubs[0] ?? hubStats.activeBaseSub;
  const hasActivePaidOrTrialPlan = activePaidBaseSubs.length > 0;
  // Strict POS gate: the live entitlement resolver is authoritative; parsed plan
  // rows are only a fallback when the RPC was unreachable.
  const canUsePosFromPlan =
    hubStats.entitlementPosCounter !== null
      ? hubStats.entitlementPosCounter
      : Boolean(
          hubStats.activeBaseSubs.some((s) => s.canUsePos) ||
            activeBase?.canUsePos ||
            hubStats.activeAddons.some(
              (a) => a.canUsePos || a.addonType === 'counter_pos'
            )
        );
  const hasPosAccess = isPrivilegedAdmin || canUsePosFromPlan;
  // Owners without POS see a locked upsell card (mirrors OwnerWorkspace's 🔒 tab).
  const showLockedPosCard = !hasPosAccess && hasOwnerHat;

  const workspaceLaunchCards = (() => {
    const cards: Array<{
      id: string;
      title: string;
      description: string;
      href: string;
      icon: typeof Briefcase;
      accentClass: string;
      badge?: string;
      testId?: string;
      locked?: boolean;
    }> = [];

    if (isPrivilegedAdmin) {
      cards.push({
        id: 'admin',
        title: 'Admin Console',
        description: 'Platform governance, plans, approvals & hub oversight',
        href: '/admin',
        icon: Crown,
        accentClass: 'bg-purple-500/12 text-purple-600 dark:text-purple-400',
        badge:
          hubStats.workspacePendingCount > 0
            ? hubStats.workspacePendingLabel
            : undefined,
        testId: 'profile-hub-workspace-link',
      });
    }

    if (hasHubManagerHat) {
      cards.push({
        id: 'hub',
        title: 'Hub Manager',
        description: `Moderate ${activeHub.name} partners, listings & local switches`,
        href: '/workspace/hub',
        icon: Shield,
        accentClass: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
      });
    }

    if (hasMediatorHat || isPrivilegedAdmin) {
      cards.push({
        id: 'mediator',
        title: 'Dispatch Desk',
        description: 'Coordinate Pick N Drop rides, deliveries & handover queues',
        href: '/workspace/mediator',
        icon: Shield,
        accentClass: 'bg-cyan-500/12 text-cyan-600 dark:text-cyan-400',
      });
    }

    if (hasOwnerHat || isPrivilegedAdmin) {
      cards.push({
        id: 'owner',
        title: 'My Business',
        description: 'Manage listings, menus, catalogue, orders & delegated staff',
        href: '/workspace/owner',
        icon: Briefcase,
        accentClass: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
        badge:
          !isPrivilegedAdmin &&
          normalizedRole === 'owner' &&
          hubStats.workspacePendingCount > 0
            ? hubStats.workspacePendingLabel
            : undefined,
        testId: 'profile-hub-owner-workspace-link',
      });
    }

    if (hasAdvertiserHat || isPrivilegedAdmin) {
      cards.push({
        id: 'advertiser',
        title: 'Advertiser Desk',
        description: 'Publish local bulletins, manage quotas & one-time passes',
        href: '/workspace/advertiser',
        icon: Megaphone,
        accentClass: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
        testId: 'profile-hub-advertiser-workspace-link',
      });
    }

    if (hasDriverHat || isPrivilegedAdmin) {
      cards.push({
        id: 'driver',
        title: 'Driver Console',
        description: 'Live shift toggle, active Pick N Drop trips & rider payouts',
        href: '/workspace/driver',
        icon: Truck,
        accentClass: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
        badge:
          !isPrivilegedAdmin &&
          normalizedRole === 'driver' &&
          hubStats.workspacePendingCount > 0
            ? hubStats.workspacePendingLabel
            : undefined,
      });
    }

    if (hasStaffHat || isPrivilegedAdmin) {
      cards.push({
        id: 'staff',
        title: 'Staff Desk',
        description: 'Fulfill assigned storefront orders, bookings & check-ins',
        href: '/workspace/staff',
        icon: UserCheck,
        accentClass: 'bg-teal-500/12 text-teal-600 dark:text-teal-400',
      });
    }

    if (hasPosAccess) {
      cards.push({
        id: 'pos',
        title: 'Counter POS',
        description: 'Fast walk-in billing register, receipts & shift totals',
        href: '/pos',
        icon: Receipt,
        accentClass: 'bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]',
        testId: 'profile-workspace-card-pos',
      });
    } else if (showLockedPosCard) {
      cards.push({
        id: 'pos-locked',
        title: 'Counter POS',
        description: 'Not in your plan — add the Counter POS Desk Add-On or upgrade',
        href: '/pricing',
        icon: Receipt,
        accentClass: 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]',
        badge: '🔒 Locked',
        testId: 'profile-workspace-card-pos-locked',
        locked: true,
      });
    }

    return cards;
  })();

  const missingPartnerTracks = useMemo(() => {
    const missing: Array<{
      id: 'owner' | 'advertiser' | 'driver';
      label: string;
      href: string;
    }> = [];
    if (!hasOwnerHat) {
      missing.push({
        id: 'owner',
        label: 'Listing Owner',
        href: '/onboarding?track=business',
      });
    }
    if (!hasAdvertiserHat) {
      missing.push({
        id: 'advertiser',
        label: 'Bulletin Advertiser',
        href: '/onboarding?track=advertiser',
      });
    }
    if (!hasDriverHat) {
      missing.push({
        id: 'driver',
        label: 'Pick N Drop Driver',
        href: '/onboarding?track=driver',
      });
    }
    return missing;
  }, [hasOwnerHat, hasAdvertiserHat, hasDriverHat]);

  const showPlanSummaryCard = Boolean(
    hasOwnerHat ||
      hasAdvertiserHat ||
      hubStats.hasRecentOrActiveSubscription ||
      hubStats.pendingSubscriptionCheckouts.length > 0 ||
      hubStats.availablePostPasses > 0 ||
      hubStats.availablePayPerPasses.length > 0 ||
      hubStats.activePayPerUnlocks.length > 0
  );

  const buildPlanPerkChips = (
    p: ParsedSubscriptionEntry | null,
    includeGlobalAddons: boolean
  ): string[] => {
    const chips: string[] = [];
    if (!p) return chips;

    const rootCount = p.applicableRootKeys.length;
    if (p.applicableRootKeys.includes('*') || rootCount >= 7) {
      chips.push('All Verticals');
    } else if (rootCount > 0) {
      chips.push(`${rootCount} Vertical${rootCount === 1 ? '' : 's'}`);
    }

    if (p.maxListings === null) {
      chips.push('Unlimited Listings');
    } else if (p.maxListings > 0) {
      chips.push(`${p.maxListings} Listing${p.maxListings === 1 ? '' : 's'}`);
    }

    if (p.canPostBulletin) {
      if (p.monthlyBulletinPosts === null) {
        chips.push('Unlimited Bulletins');
      } else if (p.monthlyBulletinPosts > 0) {
        chips.push(`${p.monthlyBulletinPosts} Bulletins / mo`);
      }
    }

    const ytEnabled =
      p.allowListingYoutube ||
      (includeGlobalAddons &&
        hubStats.activeAddons.some((a) => a.allowListingYoutube));
    if (ytEnabled) {
      chips.push('YouTube Showcase');
    }

    if (p.canUsePos || (includeGlobalAddons && canUsePosFromPlan)) {
      chips.push('Counter POS');
    }

    return chips;
  };

  const defaultFreePerkChips = buildPlanPerkChips(
    hubStats.defaultFreePerks,
    true
  );

  const isRenewDueSoon =
    hasActivePaidOrTrialPlan &&
    activePaidBaseSubs.some((sub) => {
      const days = getDaysLeft(sub.expiresAt);
      return days !== null && days <= 7;
    });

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
      className="w-full max-w-4xl mx-auto px-4 sm:px-6 py-5 pb-20 lg:pb-10 bg-[var(--ps-bg)] text-[var(--ps-text)] space-y-5"
    >
      {isLoadingProfile ? (
        <ProfileLoading />
      ) : (
        <>
          {/* 1. Identity & Active Roles Header Card */}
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
                    alt={profileState.fullName || 'Profile'}
                    referrerPolicy="no-referrer"
                    className="h-16 w-16 sm:h-20 sm:w-20 shrink-0 rounded-full object-cover border border-[var(--ps-border)] shadow-xs"
                  />
                ) : (
                  <div className="flex h-16 w-16 sm:h-20 sm:w-20 shrink-0 items-center justify-center rounded-full bg-[var(--ps-accent)]/15 text-[var(--ps-accent)] text-2xl font-extrabold uppercase">
                    {profileState.fullName?.charAt(0) || 'U'}
                  </div>
                )}

                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h1
                      data-testid="profile-display-name"
                      className="text-lg sm:text-xl font-bold tracking-tight text-[var(--ps-text)] truncate"
                    >
                      {profileState.fullName}
                    </h1>
                    {headerRoleIds.map((roleId, idx) => (
                      <span
                        key={roleId}
                        data-testid={
                          idx === 0
                            ? 'profile-active-role-badge'
                            : `profile-role-badge-${roleId}`
                        }
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold tracking-wide ${getRolePillStyle(
                          roleId
                        )}`}
                      >
                        {getCanonicalRoleLabel(roleId)}
                      </span>
                    ))}
                    <Link
                      href="/settings"
                      data-testid="profile-home-hub-badge"
                      title="Change Default Home Hub in Settings"
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/15 transition-colors"
                    >
                      <MapPin className="h-2.5 w-2.5 shrink-0" />
                      <span>Home Hub: {homeHubRecord.name}</span>
                    </Link>
                    {hasDriverHat && hubStats.hasDriverRecord && (
                      <span
                        data-testid="profile-driver-kyc-badge"
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                          hubStats.driverKycVerified
                            ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        <BadgeCheck className="h-3 w-3" />
                        <span>
                          {hubStats.driverKycVerified
                            ? 'Driver ID Verified'
                            : 'Verification Pending'}
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ps-text-muted)]">
                    <span className="font-medium text-[var(--ps-text)]">
                      @{profileState.username.replace(/^@+/, '')}
                    </span>
                    {profileState.email && (
                      <span className="inline-flex items-center gap-1 truncate">
                        <Mail className="h-3 w-3 shrink-0" />
                        <span className="truncate">{profileState.email}</span>
                      </span>
                    )}
                    {profileState.phone && (
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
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
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                >
                  <Edit3 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Edit Profile</span>
                </Link>
                {profile.actual_role === 'super_admin' && (
                  <button
                    type="button"
                    data-testid="open-role-toggle-modal-btn"
                    onClick={() => setIsRoleModalOpen(true)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-purple-500/35 bg-purple-500/10 px-3.5 text-xs font-bold text-purple-700 dark:text-purple-300 hover:bg-purple-500/20 transition-colors cursor-pointer"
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
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-medium text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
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

          {/* Pending staff invitations (opt-in acceptance) */}
          <PendingStaffInvitesPanel />

          <ProfileQrCodesCard userId={authUser?.id} />

          {/* 2. Unified My Workspaces Launchpad */}
          {(workspaceLaunchCards.length > 0 ||
            (!isPrivilegedAdmin && missingPartnerTracks.length > 0)) && (
            <section
              data-testid="profile-my-workspaces-section"
              aria-label="My Workspaces"
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3.5 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Briefcase className="h-4 w-4 text-[var(--ps-accent)]" />
                  <h2 className="text-sm font-bold text-[var(--ps-text)]">
                    My Workspaces
                  </h2>
                </div>
                {workspaceLaunchCards.length > 0 && (
                  <span className="text-[11px] font-medium text-[var(--ps-text-muted)]">
                    {workspaceLaunchCards.length} workspace
                    {workspaceLaunchCards.length === 1 ? '' : 's'} unlocked
                  </span>
                )}
              </div>

              {workspaceLaunchCards.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {workspaceLaunchCards.map((card) => {
                    const CardIcon = card.icon;
                    return (
                      <Link
                        key={card.id}
                        href={card.href}
                        data-testid={
                          card.testId || `profile-workspace-card-${card.id}`
                        }
                        aria-label={card.locked ? `${card.title} (locked — view plans)` : undefined}
                        className={`group flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 hover:border-[var(--ps-accent)]/60 hover:bg-[var(--ps-surface-alt)]/50 transition-colors ${
                          card.locked ? 'border-dashed opacity-80' : ''
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${card.accentClass}`}
                          >
                            <CardIcon className="h-4.5 w-4.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="text-xs font-bold text-[var(--ps-text)] group-hover:text-[var(--ps-accent)] transition-colors">
                                {card.title}
                              </h3>
                              {card.badge && (
                                <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                                  {card.badge}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                              {card.description}
                            </p>
                          </div>
                        </div>
                        <ArrowRight className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)] group-hover:text-[var(--ps-accent)] transition-colors" />
                      </Link>
                    );
                  })}
                </div>
              )}

              {!isPrivilegedAdmin && missingPartnerTracks.length > 0 && (
                <div
                  data-testid="profile-become-partner-card"
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/8 p-3.5"
                >
                  <div className="flex items-start sm:items-center gap-3 min-w-0">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]">
                      {missingPartnerTracks.length === 3 ? (
                        <Sparkles className="h-4 w-4" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-[var(--ps-text)]">
                        {missingPartnerTracks.length === 3
                          ? 'Become a Partner'
                          : '+ Add Another Partner Role'}
                      </h3>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        {missingPartnerTracks.length === 3
                          ? 'Apply to list a business or property, publish local bulletins, or drive with Pick N Drop.'
                          : `Available to add: ${missingPartnerTracks.map((t) => t.label).join(' · ')}`}
                      </p>
                    </div>
                  </div>
                  <Link
                    href={
                      missingPartnerTracks.length === 1
                        ? missingPartnerTracks[0].href
                        : '/onboarding'
                    }
                    data-testid="profile-apply-partner-btn"
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95"
                  >
                    <span>
                      {missingPartnerTracks.length === 3
                        ? 'Become a Partner'
                        : 'Apply on Onboarding'}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}
            </section>
          )}

          {/* 3. Unified My Plan, Add-Ons & Passes Card */}
          {showPlanSummaryCard && (
            <section
              data-testid="profile-plan-addons-card"
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3.5 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Crown className="h-4 w-4 text-amber-500" />
                  <h2 className="text-sm font-bold text-[var(--ps-text)]">
                    My Plan, Add-Ons &amp; Passes
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                    hasActivePaidOrTrialPlan
                      ? activePaidBaseSubs.length === 1 &&
                        activePaidBaseSubs[0].status === 'trialing'
                        ? 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300'
                        : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : hubStats.pendingSubscriptionCheckouts.length > 0
                        ? 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {hasActivePaidOrTrialPlan ? (
                    <CheckCircle2 className="h-3 w-3" />
                  ) : hubStats.pendingSubscriptionCheckouts.length > 0 ? (
                    <Clock className="h-3 w-3" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3" />
                  )}
                  <span>
                    {hasActivePaidOrTrialPlan
                      ? activePaidBaseSubs.length > 1
                        ? `${activePaidBaseSubs.length} Active Plans`
                        : activePaidBaseSubs[0].status === 'trialing'
                          ? 'Trial'
                          : 'Active'
                      : hubStats.pendingSubscriptionCheckouts.length > 0
                        ? 'In Process'
                        : 'Free Tier'}
                  </span>
                </span>
              </div>

              {/* Active Base Plans (renders ALL active paid/trial base plans as stacked cards) */}
              {hasActivePaidOrTrialPlan ? (
                <div className="space-y-2.5">
                  {activePaidBaseSubs.length > 1 && (
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] px-0.5">
                      Active Base Plans ({activePaidBaseSubs.length})
                    </p>
                  )}
                  {activePaidBaseSubs.map((sub) => {
                    const subExpiry = formatIstDate(sub.expiresAt);
                    const subDaysLeft = getDaysLeft(sub.expiresAt);
                    const subPerks = buildPlanPerkChips(
                      sub,
                      activePaidBaseSubs.length === 1
                    );
                    const isSubTrial = sub.status === 'trialing';
                    return (
                      <div
                        key={sub.id || sub.planId}
                        data-testid={`profile-active-base-plan-${sub.planId}`}
                        className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            {activePaidBaseSubs.length === 1 && (
                              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                Active Base Plan
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                                {sub.planName}
                              </p>
                              <span
                                className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${
                                  isSubTrial
                                    ? 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300'
                                    : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                {isSubTrial ? 'Trial' : 'Active'}
                              </span>
                            </div>
                          </div>

                          {(subExpiry || subDaysLeft !== null) && (
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {subExpiry && (
                                <span className="font-mono text-[11px] font-medium text-[var(--ps-text-muted)] tabular-nums">
                                  Ends {subExpiry}
                                </span>
                              )}
                              {subDaysLeft !== null && (
                                <span
                                  className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                                    subDaysLeft <= 7
                                      ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                                      : 'bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                                  }`}
                                >
                                  {subDaysLeft}d left
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {subPerks.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {subPerks.map((perk) => (
                              <span
                                key={perk}
                                className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ps-text)]"
                              >
                                {perk}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Active Base Plan
                      </p>
                      <p className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                        {hubStats.defaultFreePlanName}
                      </p>
                    </div>
                  </div>

                  {defaultFreePerkChips.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {defaultFreePerkChips.map((perk) => (
                        <span
                          key={perk}
                          className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ps-text)]"
                        >
                          {perk}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Pending / In-Process Subscription Payments Card */}
              {hubStats.pendingSubscriptionCheckouts.length > 0 && (
                <Link
                  href="/activity?tab=payments"
                  data-testid="profile-pending-subscription-card"
                  className="block rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-2 hover:bg-amber-500/15 transition-colors"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-amber-800 dark:text-amber-300">
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      <span>In Process · Pending Verification</span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                      <span>View Payments</span>
                      <ArrowRight className="h-3 w-3" />
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {hubStats.pendingSubscriptionCheckouts.map((pending) => {
                      const refLabel = pending.utrRef || pending.intentCode;
                      return (
                        <div
                          key={pending.intentId || pending.subscriptionId || pending.planId}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-[var(--ps-surface)]/80 px-2.5 py-1.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="font-bold text-[var(--ps-text)] truncate">
                              {pending.planTitle || 'Subscription Plan'}
                            </span>
                            {pending.isAddon && (
                              <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800 dark:text-amber-300">
                                Add-On
                              </span>
                            )}
                            {pending.amountInr !== null && (
                              <span className="font-mono text-[10.5px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
                                ₹{pending.amountInr.toLocaleString('en-IN')}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {refLabel && (
                              <span className="font-mono text-[10px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
                                Ref: {refLabel}
                              </span>
                            )}
                            <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                              {pending.isUnderReview
                                ? 'Under Review'
                                : 'Awaiting Payment'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Link>
              )}

              {/* Stacked Add-Ons Row */}
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 space-y-2">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  <Layers className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Stacked Add-Ons</span>
                </div>
                {hubStats.activeAddons.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {hubStats.activeAddons.map((addon) => {
                      const addonExpiry = formatIstDate(addon.expiresAt);
                      const addonDays = getDaysLeft(addon.expiresAt);
                      return (
                        <div
                          key={addon.id}
                          className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--ps-accent)]/30 bg-[var(--ps-surface)] px-2.5 py-1 text-xs"
                        >
                          <span className="font-bold text-[var(--ps-text)]">
                            {addon.planName}
                          </span>
                          {addon.stackQuantity > 1 && (
                            <span className="rounded bg-[var(--ps-accent)]/15 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ps-accent)] tabular-nums">
                              ×{addon.stackQuantity}
                            </span>
                          )}
                          {(addonExpiry || addonDays !== null) && (
                            <span className="font-mono text-[10px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
                              · {addonDays !== null ? `${addonDays}d left` : addonExpiry}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    No stackable add-ons active — add extra listings, photos, or Counter POS anytime.
                  </p>
                )}
              </div>

              {/* Active Pay-Per Passes (v40-N1 slot passes + paid per-item unlocks) */}
              {(hubStats.availablePayPerPasses.length > 0 ||
                hubStats.activePayPerUnlocks.length > 0) && (
                <div
                  data-testid="profile-pay-per-passes-row"
                  className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 space-y-2"
                >
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    <Ticket className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>Active Pay-Per Passes</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {hubStats.availablePayPerPasses.length > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/8 px-2.5 py-1 text-xs font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                        {hubStats.availablePayPerPasses.length} unused slot pass
                        {hubStats.availablePayPerPasses.length === 1 ? '' : 'es'}
                      </span>
                    )}
                    {hubStats.activePayPerUnlocks.map((u) => {
                      const days = getDaysLeft(u.paidUntil);
                      return (
                        <span
                          key={u.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ps-accent)]/30 bg-[var(--ps-surface)] px-2.5 py-1 text-xs"
                        >
                          <span className="font-bold text-[var(--ps-text)]">
                            {u.moduleKey.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                          </span>
                          {days !== null && (
                            <span className="font-mono text-[10px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
                              · {days}d left
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* One-Time Passes Strip (Shown ONLY when N > 0) */}
              {hubStats.availablePostPasses > 0 && (
                <div
                  data-testid="profile-single-post-passes-strip"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2 font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                    <Ticket className="h-4 w-4 shrink-0" />
                    <span>
                      Available Single-Post Passes: {hubStats.availablePostPasses}
                    </span>
                  </div>
                  <Link
                    href="/workspace/advertiser"
                    className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:underline inline-flex items-center gap-1"
                  >
                    <span>Use in Advertiser Desk</span>
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              )}

              {/* Smart Upgrade / Action Bar */}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {hasActivePaidOrTrialPlan ? (
                  <>
                    {isRenewDueSoon && (
                      <Link
                        href="/pricing"
                        data-testid="profile-renew-early-btn"
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 px-3.5 text-xs font-bold text-white shadow-xs transition-colors"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>Renew Early</span>
                      </Link>
                    )}
                    <Link
                      href="/pricing"
                      data-testid="profile-upgrade-plan-btn"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 transition-opacity"
                    >
                      <span>Upgrade / Switch Plan</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                    <Link
                      href="/pricing#addons"
                      data-testid="profile-stack-addon-btn"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
                    >
                      <Plus className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                      <span>Stack Add-On</span>
                    </Link>
                  </>
                ) : (
                  <>
                    <Link
                      href="/pricing"
                      data-testid="profile-compare-plans-btn"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 transition-opacity"
                    >
                      <span>Compare &amp; Upgrade Plans</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                    <Link
                      href={
                        hasOwnerHat
                          ? '/workspace/owner'
                          : '/workspace/advertiser'
                      }
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors"
                    >
                      <span>
                        {hasOwnerHat
                          ? 'Open My Business'
                          : 'Open Advertiser Desk'}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </>
                )}
              </div>
            </section>
          )}

          {/* Offline-Ready Active Booking Codes (Customer-only IndexedDB Cache) */}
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

          {/* 4. Personal Utility Sections */}
          <section className="space-y-3">
            {/* Saved Bookmarks & My Area */}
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
                  className="inline-flex h-9 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] shrink-0"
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
                  className="inline-flex h-8 items-center gap-1 rounded-xl bg-[var(--ps-accent)]/12 px-3 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/18 transition-colors shrink-0"
                >
                  <span>Edit My Area</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>

            {/* Collapsible My Orders & Activity Card */}
            <div
              data-testid="profile-activity-ledger-card"
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden transition-all shadow-xs"
            >
              <div className="flex items-center justify-between gap-3 p-4">
                <Link
                  href="/activity"
                  data-testid="profile-hub-activities-link"
                  className="flex items-center gap-3 min-w-0 flex-1 group"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)]/10 text-[var(--ps-accent)]">
                    <Activity className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-[var(--ps-text)] group-hover:text-[var(--ps-accent)] transition-colors">
                        My Orders &amp; Activity
                      </p>
                      <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded-full bg-[var(--ps-accent)]/10 text-[var(--ps-accent)] tabular-nums">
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

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsLedgerExpanded((prev) => !prev);
                  }}
                  aria-expanded={isLedgerExpanded}
                  aria-label="Toggle activity shortcuts"
                  className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-5 h-5 transition-transform duration-200 ${
                      isLedgerExpanded ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>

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
                            UPI transaction references, online checkouts &amp; refunds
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
                        <Printer className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                        <div className="min-w-0">
                          <span className="font-bold text-[var(--ps-text)] block">
                            Print &amp; Digital Orders
                          </span>
                          <span className="text-[11px] text-[var(--ps-text-muted)] truncate block">
                            Uploads, custom quotes &amp; pickup codes
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold text-[var(--ps-accent)] tabular-nums">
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

            {/* v40-F1: DD oodle Credits + Founding Partner status */}
            <ProfileCreditsCard />

            {/* Invite Friends & Referrals */}
            <ReferralCard />

            {/* Helpful Guides & Civic Support Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Link
                href="/guides"
                data-testid="profile-role-guides-link"
                className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 hover:border-[var(--ps-accent)]/60 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
                    <BadgeCheck className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[var(--ps-text)]">
                      Role Guides
                    </p>
                    <p className="text-xs text-[var(--ps-text-muted)] truncate">
                      Checklists, partner workflows &amp; safety tips
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0" />
              </Link>

              <Link
                href="/civic"
                data-testid="profile-civic-helplines-link"
                className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 hover:border-[var(--ps-accent)]/60 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-400">
                    <Phone className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[var(--ps-text)]">
                      24×7 Helplines
                    </p>
                    <p className="text-xs text-[var(--ps-text-muted)] truncate">
                      Emergency police, fire, medical &amp; civic contacts
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0" />
              </Link>
            </div>

            {/* Settings & Privacy Preferences */}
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
                    Settings &amp; Privacy
                  </p>
                  <p className="text-xs text-[var(--ps-text-muted)] truncate">
                    Theme, scale, language, locality &amp; notification alert toggles
                  </p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0" />
            </Link>

            {/* Connected Devices & Security */}
            <Link
              href="/settings#connected-devices"
              data-testid="profile-connected-devices-link"
              className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 hover:border-[var(--ps-accent)]/60 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
                  <Smartphone className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-bold text-[var(--ps-text)]">
                      Connected Devices &amp; Security
                    </p>
                    {activeDevicesCount > 1 && (
                      <span
                        data-testid="profile-connected-devices-count"
                        className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-extrabold tabular-nums text-[var(--ps-accent)]"
                      >
                        {activeDevicesCount} devices
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--ps-text-muted)] truncate">
                    Manage active logins &amp; sign out other devices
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
