'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Car,
  CheckCircle2,
  Clock,
  Crown,
  Gauge,
  Layers,
  Lock,
  Megaphone,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Users,
} from 'lucide-react';
import { PayPerCheckoutModal } from '@/components/monetization/PayPerCheckoutModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import {
  PAY_PER_MODULE_LABELS,
  type PayPerModuleKey,
  type PayPerTargetTable,
} from '@/lib/monetization/pay-per';
import { isUuid } from '@/lib/payments/types';
import {
  LISTING_VERTICAL_LABELS,
  useEntitlements,
} from '@/lib/subscriptions/entitlements';
import {
  SUBSCRIPTION_FEATURE_CATALOG,
  type SubscriptionFeatureKey,
} from '@/lib/subscriptions/feature-catalog';
import { useEffectiveEntitlements } from '@/lib/subscriptions/useEffectiveEntitlements';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import type { ListingVertical } from '@/lib/verticals/types';

export interface WorkspacePlanCandidate {
  id: string;
  slug: string;
  title: string;
  info: string;
  trial_days: number;
  price_inr: number;
  duration_days: number;
  target_scope: string;
}

export interface ExpiringPayPerItem {
  id: string;
  title: string;
  target_table: PayPerTargetTable;
  module_key: PayPerModuleKey;
  paid_until: string;
  is_expired: boolean;
  days_left: number;
  price_inr?: number;
  listing_vertical?: string;
}

export interface ActiveBasePlanSummary {
  subscription_id?: string | null;
  plan_id?: string | null;
  plan_slug?: string | null;
  plan_name?: string | null;
  plan_info?: string | null;
  status?: string | null;
  is_trial?: boolean;
  is_default_free?: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
  days_remaining?: number | null;
}

export interface ActiveAddonSubscriptionSummary {
  subscription_id?: string | null;
  plan_id?: string | null;
  plan_slug?: string | null;
  plan_name?: string | null;
  addon_type?: string | null;
  stack_quantity?: number | null;
  ends_at?: string | null;
  days_remaining?: number | null;
}

export interface OwnerWorkspaceSummaryData {
  owner_id: string;
  caller_id: string;
  is_staff_caller: boolean;
  owner_profile: {
    id: string;
    full_name: string;
    username?: string | null;
    role: string;
    trial_used_at?: string | null;
    is_trial_eligible: boolean;
  };
  active_subscription: {
    subscription_id: string | null;
    plan_id: string | null;
    plan_slug: string;
    plan_name: string;
    plan_info: string;
    status: string;
    is_trial: boolean;
    is_default_free: boolean;
    starts_at: string | null;
    ends_at: string | null;
    days_remaining: number | null;
  };
  active_base_plans?: ActiveBasePlanSummary[];
  active_addons?: ActiveAddonSubscriptionSummary[];
  quota_usage: {
    listings: {
      used: number;
      limit: number | null;
      plan_paused_count?: number;
    };
    real_estate?: {
      used: number;
      limit: number | null;
      plan_paused_count?: number;
    };
    vehicle_listings?: {
      used: number;
      limit: number | null;
    };
    marketplace_items: {
      used: number;
      limit: number | null;
      saved_count?: number;
    };
    active_staff: {
      used: number;
      limit: number | null;
      enabled: boolean;
      paused_plan_expired_count?: number;
    };
    bulletins_this_month: {
      used: number;
      limit: number | null;
      active_used: number;
      active_limit: number | null;
    };
  };
  targeted_vip_plans: WorkspacePlanCandidate[];
  trial_eligible_plans: WorkspacePlanCandidate[];
  expiring_pay_per_items: ExpiringPayPerItem[];
}

export interface OwnerOverviewAndPlanPanelProps {
  targetOwnerId: string | null;
  activeListingId?: string | null;
  activeBusinessTitle?: string | null;
  isStaffMode?: boolean;
  highlightedPlanSlug?: string | null;
  highlightedBillingCycle?: string | null;
  fallbackCounts?: {
    listingsUsed?: number;
    marketplaceUsed?: number;
    staffUsed?: number;
    bulletinsUsed?: number;
  };
  viewMode?: 'overview' | 'plans_and_pay_per';
  onNavigateToSection?: (sectionId: string) => void;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
  children?: React.ReactNode;
}

function formatLimitLabel(limit: number | null | undefined): string {
  if (limit === null || limit === undefined || limit < 0 || limit >= 9999) return '∞';
  return String(limit);
}

function formatExpiryDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export interface PausedListingOption {
  id: string;
  title: string;
  listing_vertical: string;
}

export interface ActiveListingUsageCounts {
  galleryPhotos: number;
  views360: number;
  youtubeVideos: number;
  shopProducts: number;
  menuDishes: number;
  bookableResources: number;
}

export function OwnerOverviewAndPlanPanel({
  targetOwnerId,
  activeListingId,
  activeBusinessTitle,
  isStaffMode = false,
  highlightedPlanSlug = null,
  highlightedBillingCycle = null,
  fallbackCounts,
  viewMode = 'overview',
  onNavigateToSection,
  onNotice,
  children,
}: OwnerOverviewAndPlanPanelProps) {
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();
  const [summary, setSummary] = useState<OwnerWorkspaceSummaryData | null>(
    null
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isStartingTrialId, setIsStartingTrialId] = useState<string | null>(
    null
  );
  const [renewTarget, setRenewTarget] = useState<ExpiringPayPerItem | null>(
    null
  );
  const [expiryBannerDismissed, setExpiryBannerDismissed] =
    useState<boolean>(false);
  const [ownerFollowerCount, setOwnerFollowerCount] = useState<number>(0);
  const [pausedStorefrontOptions, setPausedStorefrontOptions] = useState<
    PausedListingOption[]
  >([]);
  const [isSwappingPrimaryId, setIsSwappingPrimaryId] = useState<string | null>(
    null
  );
  const [featuredBoostsUsed, setFeaturedBoostsUsed] = useState<number>(0);
  const [perListingUsage, setPerListingUsage] =
    useState<ActiveListingUsageCounts>({
      galleryPhotos: 0,
      views360: 0,
      youtubeVideos: 0,
      shopProducts: 0,
      menuDishes: 0,
      bookableResources: 0,
    });

  // Also hydrate feature capabilities from the Owner's ID (Staff inherit Owner capabilities)
  const {
    entitlements,
    can,
    limit: fallbackLimit,
    isOverriddenBySuperAdmin,
    hasAnySuperAdminOverride,
    loading: entitlementsLoading,
  } = useEffectiveEntitlements(targetOwnerId, activeListingId || null);
  const { entitlements: v15bEntitlements } = useEntitlements(
    targetOwnerId,
    activeListingId || null
  );

  const fallbackListingsUsed = fallbackCounts?.listingsUsed ?? 0;
  const fallbackMarketplaceUsed = fallbackCounts?.marketplaceUsed ?? 0;
  const fallbackStaffUsed = fallbackCounts?.staffUsed ?? 0;
  const fallbackBulletinsUsed = fallbackCounts?.bulletinsUsed ?? 0;

  const loadSummary = useCallback(async () => {
    if (!targetOwnerId || !isUuid(targetOwnerId) || !isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const [
        rpcRes,
        pausedListingsRes,
        pausedStaffRes,
        savedItemsRes,
        followersRes,
        boostedListingsRes,
      ] = await Promise.allSettled([
        supabase.rpc('get_owner_workspace_summary', {
          p_target_owner_id: targetOwnerId,
        }),
        supabase
          .from('listings')
          .select('id, title, listing_vertical, category, lifecycle_status')
          .eq('owner_id', targetOwnerId)
          .eq('lifecycle_status', 'plan_paused'),
        supabase
          .from('staff_delegations')
          .select('id, status')
          .eq('owner_id', targetOwnerId)
          .eq('status', 'paused_plan_expired'),
        supabase
          .from('marketplace_products')
          .select('id, is_active')
          .eq('owner_id', targetOwnerId),
        supabase.rpc('get_owner_follower_count', {
          p_owner_id: targetOwnerId,
        }),
        supabase
          .from('listings')
          .select('id, is_featured')
          .eq('owner_id', targetOwnerId)
          .eq('is_featured', true),
      ]);

      if (
        boostedListingsRes.status === 'fulfilled' &&
        Array.isArray(boostedListingsRes.value.data)
      ) {
        setFeaturedBoostsUsed(boostedListingsRes.value.data.length);
      }

      if (
        followersRes.status === 'fulfilled' &&
        !followersRes.value.error &&
        followersRes.value.data &&
        typeof followersRes.value.data === 'object'
      ) {
        const fData = followersRes.value.data as Record<string, unknown>;
        setOwnerFollowerCount(
          Math.max(
            0,
            Number(
              fData.unique_followers ??
                Number(fData.listing_followers ?? 0) +
                  Number(fData.author_followers ?? 0)
            )
          )
        );
      }

      const pausedListingRows =
        pausedListingsRes.status === 'fulfilled' &&
        Array.isArray(pausedListingsRes.value.data)
          ? (pausedListingsRes.value.data as Array<Record<string, unknown>>)
          : [];
      const pausedPropertyCountFallback = pausedListingRows.filter(
        (r) =>
          String(r.listing_vertical || '').toLowerCase() === 'real_estate' ||
          String(r.category || '').toLowerCase() === 'real_estate'
      ).length;
      const pausedStorefrontRows = pausedListingRows.filter(
        (r) =>
          String(r.listing_vertical || '').toLowerCase() !== 'real_estate' &&
          String(r.category || '').toLowerCase() !== 'real_estate'
      );
      setPausedStorefrontOptions(
        pausedStorefrontRows.map((r) => ({
          id: String(r.id || ''),
          title: String(r.title || 'Paused Business'),
          listing_vertical: String(r.listing_vertical || 'general'),
        }))
      );
      const pausedStorefrontCountFallback = pausedStorefrontRows.length;
      const pausedStaffCountFallback =
        pausedStaffRes.status === 'fulfilled' &&
        Array.isArray(pausedStaffRes.value.data)
          ? pausedStaffRes.value.data.length
          : 0;
      const savedItemsCountFallback =
        savedItemsRes.status === 'fulfilled' &&
        Array.isArray(savedItemsRes.value.data)
          ? savedItemsRes.value.data.length
          : 0;

      // Per-Listing usage metrics for active selected business
      if (activeListingId && isUuid(activeListingId)) {
        const [activeListRes, activeProductsRes, activeDishesRes, activeResRes] =
          await Promise.allSettled([
            supabase
              .from('listings')
              .select('id, gallery_images, panoramas_360, youtube_urls')
              .eq('id', activeListingId)
              .maybeSingle(),
            supabase
              .from('marketplace_products')
              .select('id', { count: 'exact', head: true })
              .eq('listing_id', activeListingId),
            supabase
              .from('restaurant_menu_items')
              .select('id', { count: 'exact', head: true })
              .eq('listing_id', activeListingId),
            supabase
              .from('listing_booking_resources')
              .select('id', { count: 'exact', head: true })
              .eq('listing_id', activeListingId),
          ]);

        const listRow =
          activeListRes.status === 'fulfilled' && activeListRes.value.data
            ? (activeListRes.value.data as Record<string, unknown>)
            : null;
        const galleryArr = Array.isArray(listRow?.gallery_images)
          ? listRow.gallery_images
          : [];
        const panoArr = Array.isArray(listRow?.panoramas_360)
          ? listRow.panoramas_360
          : [];
        const ytArr = Array.isArray(listRow?.youtube_urls)
          ? listRow.youtube_urls
          : [];

        setPerListingUsage({
          galleryPhotos: galleryArr.length,
          views360: panoArr.length,
          youtubeVideos: ytArr.length,
          shopProducts:
            activeProductsRes.status === 'fulfilled'
              ? Number(activeProductsRes.value.count ?? 0)
              : 0,
          menuDishes:
            activeDishesRes.status === 'fulfilled'
              ? Number(activeDishesRes.value.count ?? 0)
              : 0,
          bookableResources:
            activeResRes.status === 'fulfilled'
              ? Number(activeResRes.value.count ?? 0)
              : 0,
        });
      }

      const rpcValue =
        rpcRes.status === 'fulfilled' ? rpcRes.value : { data: null, error: true };

      if (!rpcValue.error && rpcValue.data && typeof rpcValue.data === 'object') {
        const raw = rpcValue.data as Record<string, unknown>;
        const activeSub = (raw.active_subscription || {}) as Record<
          string,
          unknown
        >;
        const ownerProf = (raw.owner_profile || {}) as Record<string, unknown>;
        const quotas = (raw.quota_usage || {}) as Record<
          string,
          Record<string, unknown>
        >;
        const rawBasePlans = Array.isArray(raw.active_base_plans)
          ? (raw.active_base_plans as Array<Record<string, unknown>>)
          : [];
        const rawAddons = Array.isArray(raw.active_addons)
          ? (raw.active_addons as Array<Record<string, unknown>>)
          : [];

        setSummary({
          owner_id: String(raw.owner_id || targetOwnerId),
          caller_id: String(raw.caller_id || targetOwnerId),
          is_staff_caller: Boolean(raw.is_staff_caller || isStaffMode),
          owner_profile: {
            id: String(ownerProf.id || targetOwnerId),
            full_name: String(ownerProf.full_name || 'Business Owner'),
            username:
              typeof ownerProf.username === 'string'
                ? ownerProf.username
                : null,
            role: String(ownerProf.role || 'owner'),
            trial_used_at:
              typeof ownerProf.trial_used_at === 'string'
                ? ownerProf.trial_used_at
                : null,
            is_trial_eligible: Boolean(ownerProf.is_trial_eligible),
          },
          active_subscription: {
            subscription_id:
              typeof activeSub.subscription_id === 'string'
                ? activeSub.subscription_id
                : null,
            plan_id:
              typeof activeSub.plan_id === 'string' ? activeSub.plan_id : null,
            plan_slug: String(activeSub.plan_slug || 'default-free-tier'),
            plan_name: String(activeSub.plan_name || 'Default Free Tier'),
            plan_info: String(
              activeSub.plan_info || 'Baseline community tier'
            ),
            status: String(activeSub.status || 'default_free'),
            is_trial: Boolean(activeSub.is_trial),
            is_default_free: Boolean(activeSub.is_default_free ?? true),
            starts_at:
              typeof activeSub.starts_at === 'string'
                ? activeSub.starts_at
                : null,
            ends_at:
              typeof activeSub.ends_at === 'string' ? activeSub.ends_at : null,
            days_remaining:
              typeof activeSub.days_remaining === 'number'
                ? activeSub.days_remaining
                : null,
          },
          active_base_plans: rawBasePlans.map((bp) => ({
            subscription_id:
              typeof bp.subscription_id === 'string'
                ? bp.subscription_id
                : null,
            plan_id: typeof bp.plan_id === 'string' ? bp.plan_id : null,
            plan_slug: String(bp.plan_slug || 'default-free-tier'),
            plan_name: String(bp.plan_name || 'Active Plan'),
            plan_info: String(bp.plan_info || ''),
            status: String(bp.status || 'active'),
            is_trial: Boolean(bp.is_trial),
            is_default_free: Boolean(bp.is_default_free),
            starts_at: typeof bp.starts_at === 'string' ? bp.starts_at : null,
            ends_at: typeof bp.ends_at === 'string' ? bp.ends_at : null,
            days_remaining:
              typeof bp.days_remaining === 'number' ? bp.days_remaining : null,
          })),
          active_addons: rawAddons.map((a) => ({
            subscription_id: String(a.subscription_id || ''),
            plan_id: String(a.plan_id || ''),
            plan_slug: String(a.plan_slug || ''),
            plan_name: String(a.plan_name || 'Add-On'),
            addon_type: typeof a.addon_type === 'string' ? a.addon_type : null,
            ends_at: typeof a.ends_at === 'string' ? a.ends_at : null,
            days_remaining:
              typeof a.days_remaining === 'number' ? a.days_remaining : null,
          })),
          quota_usage: {
            listings: {
              used: Number(quotas.listings?.used ?? fallbackListingsUsed),
              limit:
                typeof quotas.listings?.limit === 'number'
                  ? quotas.listings.limit
                  : null,
              plan_paused_count: Math.max(
                Number(quotas.listings?.plan_paused_count ?? 0),
                pausedStorefrontCountFallback
              ),
            },
            real_estate: {
              used: Number(quotas.real_estate?.used ?? quotas.real_estate_listings?.used ?? 0),
              limit:
                typeof quotas.real_estate?.limit === 'number'
                  ? quotas.real_estate.limit
                  : typeof quotas.real_estate_listings?.limit === 'number'
                    ? quotas.real_estate_listings.limit
                    : 0,
              plan_paused_count: Math.max(
                Number(quotas.real_estate?.plan_paused_count ?? 0),
                pausedPropertyCountFallback
              ),
            },
            vehicle_listings: {
              used: Number(quotas.vehicle_listings?.used ?? 0),
              limit:
                typeof quotas.vehicle_listings?.limit === 'number'
                  ? quotas.vehicle_listings.limit
                  : quotas.vehicle_listings?.limit === null
                    ? null
                    : 0,
            },
            marketplace_items: {
              used: Number(
                quotas.marketplace_items?.used ?? fallbackMarketplaceUsed
              ),
              limit:
                typeof quotas.marketplace_items?.limit === 'number'
                  ? quotas.marketplace_items.limit
                  : null,
              saved_count: Math.max(
                Number(quotas.marketplace_items?.saved_count ?? 0),
                savedItemsCountFallback
              ),
            },
            active_staff: {
              used: Number(quotas.active_staff?.used ?? fallbackStaffUsed),
              limit:
                typeof quotas.active_staff?.limit === 'number'
                  ? quotas.active_staff.limit
                  : null,
              enabled: Boolean(quotas.active_staff?.enabled ?? true),
              paused_plan_expired_count: Math.max(
                Number(quotas.active_staff?.paused_plan_expired_count ?? 0),
                pausedStaffCountFallback
              ),
            },
            bulletins_this_month: {
              used: Number(
                quotas.bulletins_this_month?.used ?? fallbackBulletinsUsed
              ),
              limit:
                typeof quotas.bulletins_this_month?.limit === 'number'
                  ? quotas.bulletins_this_month.limit
                  : null,
              active_used: Number(
                quotas.bulletins_this_month?.active_used ?? 0
              ),
              active_limit:
                typeof quotas.bulletins_this_month?.active_limit === 'number'
                  ? quotas.bulletins_this_month.active_limit
                  : null,
            },
          },
          targeted_vip_plans: Array.isArray(raw.targeted_vip_plans)
            ? (raw.targeted_vip_plans as WorkspacePlanCandidate[])
            : [],
          trial_eligible_plans: Array.isArray(raw.trial_eligible_plans)
            ? (raw.trial_eligible_plans as WorkspacePlanCandidate[])
            : [],
          expiring_pay_per_items: Array.isArray(raw.expiring_pay_per_items)
            ? (raw.expiring_pay_per_items as ExpiringPayPerItem[])
            : [],
        });
        setIsLoading(false);
        return;
      }

      // Direct table query fallback when v18a SQL migration has not yet been applied
      const [profileRes, plansRes, mpRes, bulRes, listRes] =
        await Promise.allSettled([
          supabase
            .from('profiles')
            .select('id, full_name, username, role, trial_used_at')
            .eq('id', targetOwnerId)
            .maybeSingle(),
          supabase
            // v21a (P0-16): safe catalog RPC (no target_user_ids; is_targeted_for_me flag)
            .rpc('get_visible_subscription_plans'),
          supabase
            .from('marketplace_products')
            .select('id, title, price, paid_until, is_active')
            .eq('owner_id', targetOwnerId),
          supabase
            .from('bulletins')
            .select('id, title, paid_until, status, created_at')
            .eq('author_id', targetOwnerId),
          supabase
            .from('listings')
            .select('id, title, listing_vertical, subcategory, paid_until, status')
            .eq('owner_id', targetOwnerId),
        ]);

      const profRow =
        profileRes.status === 'fulfilled' && profileRes.value.data
          ? (profileRes.value.data as Record<string, unknown>)
          : null;
      const planRows =
        plansRes.status === 'fulfilled' && Array.isArray(plansRes.value.data)
          ? (plansRes.value.data as Array<Record<string, unknown>>)
          : [];
      const mpRows =
        mpRes.status === 'fulfilled' && Array.isArray(mpRes.value.data)
          ? (mpRes.value.data as Array<Record<string, unknown>>)
          : [];
      const bulRows =
        bulRes.status === 'fulfilled' && Array.isArray(bulRes.value.data)
          ? (bulRes.value.data as Array<Record<string, unknown>>)
          : [];
      const listRows =
        listRes.status === 'fulfilled' && Array.isArray(listRes.value.data)
          ? (listRes.value.data as Array<Record<string, unknown>>)
          : [];

      const sevenDaysFromNow = Date.now() + 7 * 86400 * 1000;
      const expiring: ExpiringPayPerItem[] = [];

      for (const mp of mpRows) {
        if (typeof mp.paid_until === 'string') {
          const ts = new Date(mp.paid_until).getTime();
          if (Number.isFinite(ts) && ts <= sevenDaysFromNow) {
            expiring.push({
              id: String(mp.id),
              title: String(mp.title || 'Marketplace Product'),
              target_table: 'marketplace_products',
              module_key: 'marketplace_item',
              paid_until: mp.paid_until,
              is_expired: ts <= Date.now(),
              days_left: Math.ceil((ts - Date.now()) / 86400000),
              price_inr: Number(mp.price ?? 0),
              listing_vertical: 'shop_catalogue',
            });
          }
        }
      }

      for (const b of bulRows) {
        if (typeof b.paid_until === 'string') {
          const ts = new Date(b.paid_until).getTime();
          if (Number.isFinite(ts) && ts <= sevenDaysFromNow) {
            expiring.push({
              id: String(b.id),
              title: String(b.title || 'Bulletin Post'),
              target_table: 'bulletins',
              module_key: 'bulletin_post',
              paid_until: b.paid_until,
              is_expired: ts <= Date.now(),
              days_left: Math.ceil((ts - Date.now()) / 86400000),
            });
          }
        }
      }

      for (const l of listRows) {
        if (typeof l.paid_until === 'string') {
          const ts = new Date(l.paid_until).getTime();
          if (Number.isFinite(ts) && ts <= sevenDaysFromNow) {
            const sub = String(l.subcategory || '').toLowerCase();
            const isRent =
              sub.includes('rent') || sub.includes('lease') || sub.includes('pg');
            expiring.push({
              id: String(l.id),
              title: String(l.title || 'Property Listing'),
              target_table: 'listings',
              module_key: isRent ? 'real_estate_rent' : 'real_estate_sale',
              paid_until: l.paid_until,
              is_expired: ts <= Date.now(),
              days_left: Math.ceil((ts - Date.now()) / 86400000),
              listing_vertical: String(l.listing_vertical || 'real_estate'),
            });
          }
        }
      }

      const trialPlans: WorkspacePlanCandidate[] = [];
      const targetedPlans: WorkspacePlanCandidate[] = [];
      for (const p of planRows) {
        if (p.is_archived || p.is_default_free) continue;
        const candidate: WorkspacePlanCandidate = {
          id: String(p.id),
          slug: String(p.slug || ''),
          title: String(p.title || p.name || 'Business Plan'),
          info: String(p.info || p.tagline || ''),
          trial_days: Number(p.trial_days ?? 0),
          price_inr: Number(p.price_inr ?? 0),
          duration_days: Number(p.duration_days ?? 30),
          target_scope: String(p.target_scope || 'public'),
        };
        if (candidate.target_scope === 'selected_users') {
          targetedPlans.push(candidate);
        }
        if (candidate.trial_days > 0) {
          trialPlans.push(candidate);
        }
      }

      setSummary({
        owner_id: targetOwnerId,
        caller_id: targetOwnerId,
        is_staff_caller: isStaffMode,
        owner_profile: {
          id: targetOwnerId,
          full_name: String(profRow?.full_name || 'Business Owner'),
          username:
            typeof profRow?.username === 'string' ? profRow.username : null,
          role: String(profRow?.role || 'owner'),
          trial_used_at:
            typeof profRow?.trial_used_at === 'string'
              ? profRow.trial_used_at
              : null,
          is_trial_eligible: !isStaffMode && !profRow?.trial_used_at,
        },
        active_subscription: {
          subscription_id: null,
          plan_id: null,
          plan_slug: 'default-free-tier',
          plan_name: 'Default Free Tier',
          plan_info: 'Baseline community tier',
          status: 'default_free',
          is_trial: false,
          is_default_free: true,
          starts_at: null,
          ends_at: null,
          days_remaining: null,
        },
        quota_usage: {
          listings: {
            used: listRows.length || fallbackListingsUsed,
            limit: null,
          },
          marketplace_items: {
            used: mpRows.length || fallbackMarketplaceUsed,
            limit: null,
          },
          active_staff: {
            used: fallbackStaffUsed,
            limit: null,
            enabled: true,
          },
          bulletins_this_month: {
            used: bulRows.length || fallbackBulletinsUsed,
            limit: null,
            active_used: bulRows.length,
            active_limit: null,
          },
        },
        targeted_vip_plans: isStaffMode ? [] : targetedPlans,
        trial_eligible_plans: isStaffMode ? [] : trialPlans,
        expiring_pay_per_items: expiring,
      });
    } catch {
      // Safe fallback
    } finally {
      setIsLoading(false);
    }
  }, [
    targetOwnerId,
    activeListingId,
    isStaffMode,
    fallbackListingsUsed,
    fallbackMarketplaceUsed,
    fallbackStaffUsed,
    fallbackBulletinsUsed,
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSummary();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSummary]);

  const handleSwapPrimaryFreeListing = async (target: PausedListingOption) => {
    if (isStaffMode || !target.id) return;
    const accepted = await confirm({
      title: `Set "${target.title}" as Your Active Free Business?`,
      description:
        'On the Default Free Tier, 1 permanent business storefront stays publicly active. Activating this business will make it live immediately and park your current active storefront safely.',
      impactSummary: [
        `Target Business: ${target.title}`,
        'All products, reviews, and media on parked businesses remain 100% preserved.',
      ],
      confirmLabel: 'Set as Active Free Business',
      cancelLabel: 'Cancel',
      variant: 'info',
    });
    if (!accepted) return;

    setIsSwappingPrimaryId(target.id);
    try {
      const { error } = await supabase.rpc('swap_primary_free_listing', {
        p_listing_id: target.id,
      });
      if (error) throw new Error(error.message);
      onNotice?.({
        type: 'success',
        text: `"${target.title}" is now your active Free Tier business.`,
      });
      await loadSummary();
    } catch (err) {
      onNotice?.({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to swap primary free business right now.',
      });
    } finally {
      setIsSwappingPrimaryId(null);
    }
  };

  const handleStartFreeTrial = async (plan: WorkspacePlanCandidate) => {
    if (isStaffMode) return;
    const accepted = await confirm({
      title: `Start ${plan.trial_days}-Day Free Trial on "${plan.title}"?`,
      description: `Unlock all "${plan.title}" business capabilities immediately for ${plan.trial_days} days at ₹0. Each account is eligible for one free trial.`,
      caution:
        'When the trial ends, your listings and data remain safely intact and revert to the Default Free Tier unless renewed.',
      impactSummary: [
        `Plan: ${plan.title}`,
        `Trial Duration: ${plan.trial_days} days (₹0 today)`,
      ],
      confirmLabel: `Activate ${plan.trial_days}-Day Trial`,
      cancelLabel: 'Not Now',
      variant: 'info',
    });
    if (!accepted) return;

    setIsStartingTrialId(plan.id);
    try {
      const { error } = await supabase.rpc('start_plan_trial', {
        p_plan_id: plan.id,
      });
      if (error) {
        throw new Error(error.message);
      }
      onNotice?.({
        type: 'success',
        text: `Activated ${plan.trial_days}-day free trial for "${plan.title}"! Your workspace quotas have been upgraded.`,
      });
      await loadSummary();
    } catch (err) {
      onNotice?.({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to activate free trial right now.',
      });
    } finally {
      setIsStartingTrialId(null);
    }
  };

  // Resolve effective quota numbers combining RPC summary + useEffectiveEntitlements
  const quotaMeters = useMemo(() => {
    const entAny = (entitlements ?? {}) as unknown as Record<string, unknown>;
    const limitsAny = (entitlements?.limits ?? {}) as unknown as Record<
      string,
      unknown
    >;
    const featuresAny = (entitlements?.features ?? {}) as unknown as Record<
      string,
      unknown
    >;
    const rawListingsLimit =
      summary?.quota_usage.listings.limit ??
      (fallbackLimit('max_active_listings') >= 0
        ? fallbackLimit('max_active_listings')
        : null);
    const reLimitRaw =
      typeof entAny.max_real_estate_listings === 'number'
        ? entAny.max_real_estate_listings
        : typeof limitsAny.max_real_estate_listings === 'number'
          ? limitsAny.max_real_estate_listings
          : 0;
    const rawRealEstateLimit =
      summary?.quota_usage.real_estate?.limit ??
      (reLimitRaw >= 0 ? reLimitRaw : null);
    const vehicleEnabled = Boolean(
      v15bEntitlements.is_super_admin_bypass ||
        featuresAny.vehicle_fleet_listings
    );
    const vehicleLimitRaw =
      typeof limitsAny.max_vehicle_listings === 'number'
        ? limitsAny.max_vehicle_listings
        : limitsAny.max_vehicle_listings === null && vehicleEnabled
          ? -1
          : typeof entAny.max_vehicle_listings === 'number'
            ? entAny.max_vehicle_listings
            : entAny.max_vehicle_listings === null && vehicleEnabled
              ? -1
              : vehicleEnabled
                ? -1
                : 0;
    const summaryVehicleQuota = summary?.quota_usage.vehicle_listings;
    const rawVehicleLimit =
      summaryVehicleQuota !== undefined
        ? summaryVehicleQuota.limit === null || summaryVehicleQuota.limit < 0
          ? null
          : summaryVehicleQuota.limit === 0 && vehicleEnabled
            ? null
            : summaryVehicleQuota.limit
        : vehicleLimitRaw < 0
          ? null
          : vehicleLimitRaw;
    const rawStaffLimit =
      summary?.quota_usage.active_staff.limit ??
      (fallbackLimit('max_staff_members') >= 0
        ? fallbackLimit('max_staff_members')
        : null);
    const rawBulletinsLimit =
      summary?.quota_usage.bulletins_this_month.limit ??
      (fallbackLimit('max_monthly_bulletins') >= 0
        ? fallbackLimit('max_monthly_bulletins')
        : null);
    const boostLimitRaw =
      typeof entAny.max_featured_boosts === 'number'
        ? entAny.max_featured_boosts
        : typeof limitsAny.max_featured_boost_slots === 'number'
          ? limitsAny.max_featured_boost_slots
          : fallbackLimit('active_boost_slots');
    const rawFeaturedBoostLimit = boostLimitRaw >= 0 ? boostLimitRaw : null;

    return [
      {
        id: 'listings',
        label: 'Storefronts',
        icon: Building2,
        used:
          summary?.quota_usage.listings.used ??
          fallbackCounts?.listingsUsed ??
          0,
        limit: rawListingsLimit,
        actionLabel: 'Manage Businesses',
        targetSection: 'listings_portfolio' as string | undefined,
        targetHref: undefined as string | undefined,
      },
      {
        id: 'real_estate',
        label: 'Real Estate Slots',
        icon: Layers,
        used: summary?.quota_usage.real_estate?.used ?? 0,
        limit: rawRealEstateLimit,
        actionLabel: 'Property Desk',
        targetSection: 'real_estate_desk' as string | undefined,
        targetHref: undefined as string | undefined,
      },
      {
        id: 'vehicle_listings',
        label: 'Vehicle & Fleet Slots',
        icon: Car,
        used: summaryVehicleQuota?.used ?? 0,
        limit: rawVehicleLimit,
        actionLabel: 'Manage Vehicles',
        targetSection: 'vehicles' as string | undefined,
        targetHref: '/workspace/owner?tab=vehicles' as string | undefined,
      },
      {
        id: 'staff',
        label: 'Staff Seats',
        icon: Users,
        used:
          summary?.quota_usage.active_staff.used ??
          fallbackCounts?.staffUsed ??
          0,
        limit:
          summary?.quota_usage.active_staff.enabled === false
            ? 0
            : rawStaffLimit,
        actionLabel: isStaffMode ? 'Owner Managed' : 'Manage Team',
        targetSection: isStaffMode
          ? (undefined as string | undefined)
          : ('team_staff' as string | undefined),
        targetHref: undefined as string | undefined,
      },
      {
        id: 'bulletins',
        label: 'Monthly Bulletins',
        icon: Megaphone,
        used:
          summary?.quota_usage.bulletins_this_month.used ??
          fallbackCounts?.bulletinsUsed ??
          0,
        limit: rawBulletinsLimit,
        actionLabel: 'Bulletin Desk',
        targetSection: isStaffMode
          ? (undefined as string | undefined)
          : ('plans_bulletins' as string | undefined),
        targetHref: undefined as string | undefined,
      },
      {
        id: 'featured_boosts',
        label: 'Featured Boosts',
        icon: Sparkles,
        used: featuredBoostsUsed,
        limit: rawFeaturedBoostLimit,
        actionLabel: 'Boost Listing',
        targetSection: 'listings_portfolio' as string | undefined,
        targetHref: undefined as string | undefined,
      },
    ];
  }, [
    summary,
    entitlements,
    v15bEntitlements.is_super_admin_bypass,
    fallbackLimit,
    fallbackCounts,
    isStaffMode,
    featuredBoostsUsed,
  ]);

  const perListingQuotaMeters = useMemo(() => {
    const entAny = (entitlements ?? {}) as unknown as Record<string, unknown>;
    const maxGallery =
      typeof entAny.max_gallery_photos === 'number'
        ? entAny.max_gallery_photos
        : fallbackLimit('max_gallery_photos');
    const max360 =
      typeof entAny.max_360_views === 'number'
        ? entAny.max_360_views
        : fallbackLimit('max_360_panoramas');
    const allowYt =
      typeof entAny.allow_listing_youtube === 'boolean'
        ? entAny.allow_listing_youtube
        : can('listing_youtube_embeds');
    const maxYtRaw =
      typeof entAny.max_youtube_videos_per_listing === 'number'
        ? entAny.max_youtube_videos_per_listing
        : fallbackLimit('max_youtube_videos_per_listing');
    const maxYt = allowYt ? (maxYtRaw > 0 ? maxYtRaw : 1) : 0;
    const maxShop =
      typeof entAny.max_marketplace_items === 'number'
        ? entAny.max_marketplace_items
        : fallbackLimit('max_catalogue_items');
    const maxMenu =
      typeof entAny.max_menu_items === 'number'
        ? entAny.max_menu_items
        : fallbackLimit('max_menu_items');
    const maxResources =
      typeof entAny.max_bookable_resources === 'number'
        ? entAny.max_bookable_resources
        : fallbackLimit('max_booking_resources');

    return [
      {
        id: 'gallery_photos',
        label: 'Gallery Photos',
        used: perListingUsage.galleryPhotos,
        limit: maxGallery >= 0 ? maxGallery : null,
      },
      {
        id: 'views_360',
        label: '360° Views',
        used: perListingUsage.views360,
        limit: max360 >= 0 ? max360 : null,
      },
      {
        id: 'youtube_videos',
        label: 'YouTube Videos',
        used: perListingUsage.youtubeVideos,
        limit: maxYt,
      },
      {
        id: 'shop_products',
        label: 'Shop Products',
        used: perListingUsage.shopProducts,
        limit: maxShop >= 0 ? maxShop : null,
      },
      {
        id: 'menu_dishes',
        label: 'Menu Dishes',
        used: perListingUsage.menuDishes,
        limit: maxMenu >= 0 ? maxMenu : null,
      },
      {
        id: 'bookable_resources',
        label: 'Bookable Resources',
        used: perListingUsage.bookableResources,
        limit: maxResources >= 0 ? maxResources : null,
      },
    ];
  }, [entitlements, fallbackLimit, can, perListingUsage]);

  // Product/menu YouTube embeds only mean something when the plan can actually
  // hold shop products or menu dishes (e.g. hidden on Printer & Digital Starter).
  const planAllowsProductsOrMenu = useMemo(() => {
    if (v15bEntitlements.is_super_admin_bypass) return true;
    const roots = v15bEntitlements.allowed_root_keys || [];
    const types = v15bEntitlements.allowed_listing_types || [];
    if (roots.includes('*')) return true;
    const scoped = new Set<string>([...roots, ...types]);
    return (
      scoped.has('shop_catalogue') ||
      scoped.has('restaurant_food') ||
      can('shop_basket_checkout') ||
      can('restaurant_menu_ordering')
    );
  }, [v15bEntitlements, can]);

  const MERGED_DERIVED_FEATURE_KEYS = useMemo(
    () =>
      new Set<SubscriptionFeatureKey>([
        'inventory_sku_scan',
        'pos_barcode_billing',
        'qr_checkin_gate',
      ]),
    []
  );

  const activeFeatures = useMemo(
    () =>
      SUBSCRIPTION_FEATURE_CATALOG.filter(
        (f) =>
          !MERGED_DERIVED_FEATURE_KEYS.has(f.key) &&
          can(f.key as SubscriptionFeatureKey) &&
          (f.key !== 'product_youtube_embeds' || planAllowsProductsOrMenu)
      ),
    [can, planAllowsProductsOrMenu, MERGED_DERIVED_FEATURE_KEYS]
  );
  const lockedFeatures = useMemo(
    () =>
      SUBSCRIPTION_FEATURE_CATALOG.filter(
        (f) =>
          !MERGED_DERIVED_FEATURE_KEYS.has(f.key) &&
          !can(f.key as SubscriptionFeatureKey)
      ),
    [can, MERGED_DERIVED_FEATURE_KEYS]
  );

  const activeSub = summary?.active_subscription;
  const basePlans = useMemo<ActiveBasePlanSummary[]>(() => {
    if (summary?.active_base_plans && summary.active_base_plans.length > 0) {
      return summary.active_base_plans;
    }
    return summary?.active_subscription ? [summary.active_subscription] : [];
  }, [summary]);
  const activeAddonsList = summary?.active_addons || [];
  const hasActivePaidPlan = Boolean(
    basePlans.some((plan) => !plan.is_default_free)
  );
  const isTrialEligible = Boolean(
    !isStaffMode &&
      !hasActivePaidPlan &&
      summary?.owner_profile.is_trial_eligible
  );
  const showRenewEarlyCta = Boolean(
    !isStaffMode &&
      hasActivePaidPlan &&
      basePlans.some(
        (plan) =>
          !plan.is_default_free &&
          typeof plan.days_remaining === 'number' &&
          plan.days_remaining <= 7
      )
  );
  const unlockedVerticalBadges = useMemo(() => {
    const roots = v15bEntitlements.allowed_root_keys || [];
    const types = v15bEntitlements.allowed_listing_types || [];
    const entAny = v15bEntitlements as unknown as Record<string, unknown>;
    const featuresAny = (entAny.features ?? {}) as Record<string, unknown>;
    const limitsAny = (entAny.limits ?? {}) as Record<string, unknown>;
    const hasVehicleFleet = Boolean(
      v15bEntitlements.is_super_admin_bypass ||
        roots.includes('*') ||
        roots.includes('vehicle_fleet') ||
        featuresAny.vehicle_fleet_listings ||
        (typeof limitsAny.max_vehicle_listings === 'number' &&
          limitsAny.max_vehicle_listings !== 0)
    );
    if (v15bEntitlements.is_super_admin_bypass || roots.includes('*')) {
      const allLabels = (Object.keys(LISTING_VERTICAL_LABELS) as ListingVertical[])
        .filter((k) => k !== 'public_civic')
        .map((k) => LISTING_VERTICAL_LABELS[k]);
      if (!allLabels.includes('Vehicles & Fleet')) {
        allLabels.push('Vehicles & Fleet');
      }
      return allLabels;
    }
    const combined = Array.from(new Set([...roots, ...types])).filter(
      (k): k is ListingVertical =>
        k !== 'public_civic' && k in LISTING_VERTICAL_LABELS
    );
    const labels = combined.map((k) => LISTING_VERTICAL_LABELS[k]);
    if (hasVehicleFleet && !labels.includes('Vehicles & Fleet')) {
      labels.push('Vehicles & Fleet');
    }
    return labels;
  }, [v15bEntitlements]);
  const bestTrialPlan = summary?.trial_eligible_plans[0] || null;
  const targetedVipPlans = summary?.targeted_vip_plans || [];
  const expiringItems = summary?.expiring_pay_per_items || [];

  const expiringSoonSubscription = useMemo(() => {
    const activeAddons = summary?.active_addons || [];
    const expiringBase = basePlans.find(
      (plan) =>
        !plan.is_default_free &&
        typeof plan.days_remaining === 'number' &&
        plan.days_remaining >= 0 &&
        plan.days_remaining <= 3
    );
    if (expiringBase) {
      return {
        label: expiringBase.plan_name || 'Active Base Plan',
        daysRemaining: expiringBase.days_remaining ?? 0,
        slug: expiringBase.plan_slug || '',
      };
    }
    const expiringAddon = activeAddons.find(
      (a) =>
        typeof a.days_remaining === 'number' &&
        a.days_remaining >= 0 &&
        a.days_remaining <= 3
    );
    if (expiringAddon) {
      return {
        label: expiringAddon.plan_name || 'Add-On Pack',
        daysRemaining: expiringAddon.days_remaining ?? 0,
        slug: expiringAddon.plan_slug || '',
      };
    }
    return null;
  }, [basePlans, summary?.active_addons]);

  const pausedStorefrontsCount =
    summary?.quota_usage.listings.plan_paused_count ?? 0;
  const pausedPropertiesCount =
    summary?.quota_usage.real_estate?.plan_paused_count ?? 0;
  const pausedStaffCount =
    summary?.quota_usage.active_staff.paused_plan_expired_count ?? 0;
  const savedProductsCount =
    summary?.quota_usage.marketplace_items.saved_count ??
    summary?.quota_usage.marketplace_items.used ??
    0;

  const hasPausedAssetsOrLockedFeatures = Boolean(
    !isStaffMode &&
      (activeSub?.is_default_free ?? true) &&
      (pausedStorefrontsCount > 0 ||
        pausedPropertiesCount > 0 ||
        pausedStaffCount > 0 ||
        lockedFeatures.length > 0)
  );

  const preservedAssetsSummaryParts = useMemo(() => {
    const parts: string[] = [];
    if (pausedStorefrontsCount > 0) {
      parts.push(
        `${pausedStorefrontsCount} parked business${pausedStorefrontsCount === 1 ? '' : 'es'}`
      );
    }
    if (pausedPropertiesCount > 0) {
      parts.push(
        `${pausedPropertiesCount} parked propert${pausedPropertiesCount === 1 ? 'y' : 'ies'}`
      );
    }
    if (pausedStaffCount > 0) {
      parts.push(
        `${pausedStaffCount} paused staff member${pausedStaffCount === 1 ? '' : 's'}`
      );
    }
    if (savedProductsCount > 0) {
      parts.push(
        `${savedProductsCount} saved product${savedProductsCount === 1 ? '' : 's'}`
      );
    }
    if (!v15bEntitlements.can_use_pos && !can('pos_barcode_billing')) {
      parts.push('Counter POS locked');
    } else if (lockedFeatures.length > 0) {
      parts.push(`${lockedFeatures.length} advanced tools locked`);
    }
    return parts;
  }, [
    pausedStorefrontsCount,
    pausedPropertiesCount,
    pausedStaffCount,
    savedProductsCount,
    v15bEntitlements.can_use_pos,
    can,
    lockedFeatures.length,
  ]);

  return (
    <div
      data-testid={`owner-overview-plan-panel-${viewMode}`}
      className="space-y-4 text-xs"
    >
      {/* 0A. 3-DAY EXPIRY WARNING BANNER (Dismissible) */}
      {!isStaffMode &&
        expiringSoonSubscription &&
        !expiryBannerDismissed && (
          <div
            role="status"
            data-testid="owner-expiry-warning-banner"
            className="rounded-2xl border border-amber-500/40 bg-amber-500/12 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start sm:items-center gap-2.5 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300">
                <Clock className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="font-extrabold text-xs sm:text-sm text-[var(--ps-text)]">
                  Your {expiringSoonSubscription.label} expires in{' '}
                  {expiringSoonSubscription.daysRemaining} day
                  {expiringSoonSubscription.daysRemaining === 1 ? '' : 's'}
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                  Renew anytime to keep all extra storefronts, properties, staff delegations, and POS tools active without interruption.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href={
                  expiringSoonSubscription.slug
                    ? `/pricing?plan=${encodeURIComponent(expiringSoonSubscription.slug)}`
                    : '/pricing'
                }
                data-testid="expiry-banner-renew-plan-link"
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-2xs hover:opacity-95"
              >
                <Crown className="h-3.5 w-3.5" />
                <span>Renew Plan</span>
              </Link>
              <button
                type="button"
                onClick={() => setExpiryBannerDismissed(true)}
                data-testid="expiry-banner-dismiss-btn"
                className="inline-flex h-9 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

      {/* 0B. DOWNGRADE / FREE-TIER SAFETY BANNER WITH 1-TAP SET AS ACTIVE FREE BUSINESS */}
      {hasPausedAssetsOrLockedFeatures && (
        <div
          data-testid="owner-free-tier-downgrade-summary-card"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 sm:p-5 space-y-3 shadow-2xs"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300">
                <Lock className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
                    Account on Default Free Tier — Parked Businesses &amp; Paid Tools Safe
                  </h4>
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                    100% Data Preserved
                  </span>
                </div>
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                  {preservedAssetsSummaryParts.join(' · ')}
                </p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Zero listings, products, or staff records are ever deleted on downgrade. Renew or upgrade your Base Plan or stack an Add-On to restore all parked businesses immediately, or swap which business uses your active Free Tier slot below.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Link
                href="/pricing"
                data-testid="downgrade-card-upgrade-plan-cta"
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-bold text-white shadow-2xs hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100"
              >
                <Crown className="h-3.5 w-3.5" />
                <span>Renew / Upgrade Plan →</span>
              </Link>
              <Link
                href="/pricing?focus=addons#addons"
                data-testid="downgrade-card-browse-addons-cta"
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
              >
                <span>Browse Add-Ons</span>
              </Link>
            </div>
          </div>

          {pausedStorefrontOptions.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-[var(--ps-surface)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-[11px] text-[var(--ps-text)]">
                <span className="font-bold">Parked Storefronts ({pausedStorefrontOptions.length}):</span>{' '}
                Choose any parked business below to swap it into your active Free Tier slot in 1 tap.
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {pausedStorefrontOptions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isSwappingPrimaryId === item.id}
                    onClick={() => void handleSwapPrimaryFreeListing(item)}
                    data-testid={`swap-primary-free-btn-${item.id}`}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 px-3 text-[11px] font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/20 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3 shrink-0" />
                    <span>
                      {isSwappingPrimaryId === item.id
                        ? 'Activating…'
                        : `Set "${item.title}" as Active Free Business`}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 1. DELEGATED STAFF INHERITED CONTEXT PILL (When hat=staff) */}
      {isStaffMode && (
        <div
          data-testid="staff-inherited-context-pill"
          className="rounded-2xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
        >
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
                  Operating under{' '}
                  <span className="text-[var(--ps-accent)]">
                    {activeBusinessTitle ||
                      summary?.owner_profile.full_name ||
                      'Assigned Business'}
                  </span>
                  &apos;s {activeSub?.plan_name || 'Active Plan'}
                </span>
                <span className="rounded-full border border-[var(--ps-accent)]/30 bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                  Owner-Inherited Capabilities
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                Operational features are unlocked directly from the business
                owner&apos;s active subscription ({activeSub?.plan_name || 'Active Plan'}).
                Billing, staff management, and destructive delete actions remain owner-only.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 2. ACTIVE PLAN & STACKABLE ADD-ONS CARD + TWO-SCOPE LIVE QUOTA METERS */}
      <div
        data-testid="owner-active-plan-and-quotas-card"
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4 shadow-2xs"
      >
        {isLoading && entitlementsLoading ? (
          <div className="space-y-3" data-testid="owner-plan-shimmer">
            <div className="flex items-center justify-between gap-3">
              <div className="dd-shimmer h-10 w-64 rounded-xl" />
              <div className="dd-shimmer h-10 w-36 rounded-xl" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {[0, 1, 2, 3, 4].map((idx) => (
                <div key={idx} className="dd-shimmer h-20 rounded-xl" />
              ))}
            </div>
          </div>
        ) : (
          <>
            {/* Top Row: Active Plan Identity & Trial/Upgrade CTAs */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[var(--ps-border)] pb-3.5">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                  <Crown className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {basePlans.length > 1 && (
                      <span
                        data-testid="owner-stacked-base-plans-pill"
                        className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300"
                      >
                        <Layers className="h-3 w-3 shrink-0" />
                        <span>
                          {basePlans.length} Active Base Plans (Stacked)
                        </span>
                      </span>
                    )}
                    {hasAnySuperAdminOverride && (
                      <span
                        data-testid="super-admin-precedence-badge"
                        className="inline-flex items-center gap-1 rounded-full border border-purple-500/30 bg-purple-500/12 px-2.5 py-0.5 text-[10px] font-bold text-purple-700 dark:text-purple-300"
                      >
                        <ShieldCheck className="h-3 w-3" />
                        <span>VIP Custom Overrides Active</span>
                      </span>
                    )}
                    <span
                      data-testid="owner-follower-count-badge"
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)] tabular-nums"
                    >
                      <Users className="h-3 w-3 text-[var(--ps-accent)]" />
                      <span>
                        {ownerFollowerCount}{' '}
                        {ownerFollowerCount === 1 ? 'Follower' : 'Followers'}
                      </span>
                    </span>
                  </div>

                  {basePlans.length === 0 ? (
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
                          Default Free Tier
                        </h3>
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Default Free Baseline
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        Live quotas and feature gates inherit from your active Base Plan + Stackable Add-Ons.
                      </p>
                    </div>
                  ) : (
                    <div
                      data-testid="owner-active-base-plans-list"
                      className={basePlans.length > 1 ? 'space-y-2' : 'space-y-1'}
                    >
                      {basePlans.map((plan, idx) => {
                        const planExpiry = plan.is_default_free
                          ? null
                          : formatExpiryDate(plan.ends_at);
                        return (
                          <div
                            key={
                              plan.subscription_id ||
                              plan.plan_id ||
                              plan.plan_slug ||
                              `base-plan-${idx}`
                            }
                            className={
                              basePlans.length > 1
                                ? 'rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 space-y-0.5'
                                : 'space-y-1'
                            }
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
                                {plan.plan_name || 'Default Free Tier'}
                              </h3>
                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
                                  plan.is_trial
                                    ? 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                                    : plan.is_default_free
                                      ? 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                      : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                {plan.is_trial
                                  ? 'Trial'
                                  : plan.is_default_free
                                    ? 'Default Free'
                                    : 'Active'}
                              </span>
                              {(typeof plan.days_remaining === 'number' ||
                                planExpiry) && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)] tabular-nums">
                                  <Clock className="h-3 w-3 text-[var(--ps-accent)]" />
                                  <span>
                                    {typeof plan.days_remaining === 'number'
                                      ? `${plan.days_remaining} day${plan.days_remaining === 1 ? '' : 's'} left`
                                      : ''}
                                    {typeof plan.days_remaining === 'number' &&
                                    planExpiry
                                      ? ' · '
                                      : ''}
                                    {planExpiry ? `Ends ${planExpiry}` : ''}
                                  </span>
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              {plan.plan_info ||
                                'Live quotas and feature gates inherit from your active Base Plan + Stackable Add-Ons.'}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Action Buttons (Strictly Hidden for Delegated Staff) */}
              {!isStaffMode && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {isTrialEligible && bestTrialPlan && (
                    <button
                      type="button"
                      disabled={isStartingTrialId === bestTrialPlan.id}
                      onClick={() => void handleStartFreeTrial(bestTrialPlan)}
                      data-testid="owner-start-free-trial-btn"
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 text-xs font-extrabold text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {isStartingTrialId === bestTrialPlan.id
                          ? 'Activating Trial…'
                          : `Start ${bestTrialPlan.trial_days}-Day Free Trial (${bestTrialPlan.title})`}
                      </span>
                    </button>
                  )}

                  {showRenewEarlyCta && (
                    <Link
                      href={
                        activeSub?.plan_slug
                          ? `/pricing?plan=${encodeURIComponent(activeSub.plan_slug)}`
                          : '/pricing'
                      }
                      data-testid="owner-renew-early-link"
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/12 px-3 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-500/20 transition-colors"
                    >
                      <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                      <span>Renew Early</span>
                    </Link>
                  )}

                  <Link
                    href="/pricing?focus=addons#addons"
                    data-testid="owner-header-stack-addon-link"
                    className="inline-flex h-9 items-center justify-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors"
                  >
                    <span>+ Stack Add-On</span>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                  </Link>

                  <Link
                    href="/pricing"
                    data-testid="owner-explore-plans-link"
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-bold text-white shadow-2xs hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100 transition-colors"
                  >
                    <Crown className="h-3.5 w-3.5 shrink-0" />
                    <span>Upgrade / Switch Plan</span>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                  </Link>
                </div>
              )}
            </div>

            {/* Unlocked Business Types + Key Perks Strip */}
            {unlockedVerticalBadges.length > 0 && (
              <div
                data-testid="owner-unlocked-verticals-strip"
                className="flex flex-wrap items-center gap-1.5"
              >
                <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)] mr-1">
                  Unlocked Business Types ({unlockedVerticalBadges.length}):
                </span>
                {unlockedVerticalBadges.map((vLabel) => (
                  <span
                    key={vLabel}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[10.5px] font-bold text-[var(--ps-text)]"
                  >
                    <Building2 className="h-2.5 w-2.5 text-[var(--ps-accent)] shrink-0" />
                    <span>{vLabel}</span>
                  </span>
                ))}
              </div>
            )}

            {/* Nested List of Active Stackable Add-Ons & VIP Custom Overrides */}
            <div
              data-testid="owner-active-addons-strip"
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            >
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)] mr-1">
                  Stackable Add-Ons ({activeAddonsList.length}):
                </span>
                {activeAddonsList.length === 0 ? (
                  <span className="text-[11px] text-[var(--ps-text-muted)]">
                    No active stackable add-ons — add Counter POS, Extra Storefronts, Staff Seats, or Property Slots anytime.
                  </span>
                ) : (
                  activeAddonsList.map((addon, idx) => {
                    const stackQty = addon.stack_quantity ?? 1;
                    const addonExpiry = formatExpiryDate(addon.ends_at);
                    return (
                      <span
                        key={
                          addon.subscription_id ||
                          addon.plan_id ||
                          `addon-${idx}`
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-2.5 py-1 text-[11px] font-bold text-[var(--ps-accent)]"
                      >
                        <Sparkles className="h-3 w-3 shrink-0" />
                        <span>
                          + {addon.plan_name || 'Add-On Pack'}
                          {stackQty > 1 ? ` ×${stackQty}` : ''}
                        </span>
                        {(typeof addon.days_remaining === 'number' ||
                          addonExpiry) && (
                          <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                            (
                            {typeof addon.days_remaining === 'number'
                              ? `${addon.days_remaining}d left`
                              : ''}
                            {typeof addon.days_remaining === 'number' &&
                            addonExpiry
                              ? ' · '
                              : ''}
                            {addonExpiry ? `Ends ${addonExpiry}` : ''}
                            )
                          </span>
                        )}
                      </span>
                    );
                  })
                )}
              </div>
              {!isStaffMode && (
                <Link
                  href="/pricing?focus=addons#addons"
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-accent)] hover:border-[var(--ps-accent)]"
                >
                  <span>+ Stack Add-On</span>
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              )}
            </div>

            {/* SCOPE 1: ACCOUNT-WIDE LIVE QUOTA METERS */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Account-Wide Quotas (Base Plans + Stacked Add-Ons)
                </span>
              </div>
              <div
                data-testid="owner-live-quota-meters-grid"
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5"
              >
                {quotaMeters.map((m) => {
                  const Icon = m.icon;
                  const isUnlimited =
                    m.limit === null || m.limit < 0 || m.limit >= 9999;
                  // A 0-cap quota is "locked by plan", not "exhausted": render a
                  // neutral empty track instead of a 100% red bar.
                  const isBlocked = m.limit === 0;
                  const isAtLimit =
                    !isUnlimited &&
                    !isBlocked &&
                    m.limit !== null &&
                    m.used >= m.limit;
                  const isNearLimit =
                    !isUnlimited &&
                    !isAtLimit &&
                    m.limit !== null &&
                    m.limit > 0 &&
                    m.used / m.limit >= 0.8;
                  const pct = isUnlimited
                    ? 25
                    : isBlocked
                      ? 0
                      : Math.min(
                          100,
                          Math.round((m.used / Math.max(1, m.limit || 1)) * 100)
                        );

                  return (
                    <div
                      key={m.id}
                      data-testid={`owner-quota-meter-${m.id}`}
                      data-quota-locked={isBlocked ? 'true' : undefined}
                      className={`rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 flex flex-col justify-between gap-2 ${
                        isBlocked ? 'border-dashed' : ''
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ps-text-muted)] truncate">
                            <Icon className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                            <span className="truncate">{m.label}</span>
                          </span>
                          <span
                            className={`font-mono text-xs font-extrabold tabular-nums shrink-0 ${
                              isBlocked
                                ? 'rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] text-[var(--ps-text-muted)]'
                                : isAtLimit
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : isNearLimit
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-[var(--ps-text)]'
                            }`}
                          >
                            {isBlocked ? '🔒 Locked' : `${m.used} / ${formatLimitLabel(m.limit)}`}
                          </span>
                        </div>

                        <div className="h-1.5 w-full rounded-full bg-[var(--ps-surface-alt)] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              isAtLimit
                                ? 'bg-rose-500'
                                : isNearLimit
                                  ? 'bg-amber-500'
                                  : 'bg-[var(--ps-accent)]'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[10.5px] text-[var(--ps-text-muted)] truncate">
                          {isBlocked
                            ? 'Not in your plan'
                            : isAtLimit
                              ? 'At cap — Upgrade/Pay-Per'
                              : isNearLimit
                                ? 'Near plan cap'
                                : 'Within quota'}
                        </span>

                        {isBlocked && !isStaffMode ? (
                          <Link
                            href="/pricing"
                            data-testid={`owner-quota-unlock-${m.id}`}
                            className="text-[10.5px] font-bold text-[var(--ps-accent)] hover:underline shrink-0"
                          >
                            {m.id === 'featured_boosts'
                              ? 'Unlock Boosts'
                              : m.id === 'vehicle_listings'
                                ? 'Unlock Vehicles & Fleet'
                                : `Unlock ${m.label}`}{' '}
                            →
                          </Link>
                        ) : m.targetSection && onNavigateToSection ? (
                          <button
                            type="button"
                            onClick={() => onNavigateToSection(m.targetSection!)}
                            className="text-[10.5px] font-bold text-[var(--ps-accent)] hover:underline shrink-0 cursor-pointer"
                          >
                            {m.actionLabel} →
                          </button>
                        ) : m.targetHref ? (
                          <Link
                            href={m.targetHref}
                            className="text-[10.5px] font-bold text-[var(--ps-accent)] hover:underline shrink-0"
                          >
                            {m.actionLabel} →
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* SCOPE 2: PER-LISTING LIVE QUOTA METERS (For Active Selected Business) */}
            <div className="space-y-2 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Per-Listing Allowances{' '}
                  {activeBusinessTitle ? `(${activeBusinessTitle})` : ''}
                </span>
                <span className="text-[10.5px] text-[var(--ps-text-muted)]">
                  Media, catalogue &amp; resource caps per active business
                </span>
              </div>
              <div
                data-testid="owner-per-listing-quota-meters-grid"
                className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2"
              >
                {perListingQuotaMeters.map((pm) => {
                  const isUnlimited =
                    pm.limit === null || pm.limit < 0 || pm.limit >= 9999;
                  const isBlocked = pm.limit === 0;
                  const isAtCap =
                    !isUnlimited && pm.limit !== null && pm.used >= pm.limit;
                  return (
                    <div
                      key={pm.id}
                      data-testid={`owner-per-listing-meter-${pm.id}`}
                      className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 flex flex-col justify-between gap-1"
                    >
                      <span className="text-[11px] font-semibold text-[var(--ps-text-muted)] truncate">
                        {pm.label}
                      </span>
                      <div className="flex items-baseline justify-between gap-1">
                        <span
                          className={`font-mono text-xs font-extrabold tabular-nums ${
                            isBlocked || isAtCap
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-[var(--ps-text)]'
                          }`}
                        >
                          {pm.used} / {formatLimitLabel(pm.limit)}
                        </span>
                        <span className="text-[10px] text-[var(--ps-text-muted)]">
                          {isBlocked
                            ? '🔒 Locked'
                            : isUnlimited
                              ? 'Unlimited'
                              : isAtCap
                                ? 'At Cap'
                                : 'Active'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Targeted VIP Plans ("Special Plan for You") */}
            {!isStaffMode && targetedVipPlans.length > 0 && (
              <div
                data-testid="owner-targeted-vip-plans-banner"
                className="rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/8 p-3.5 space-y-2.5"
              >
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent-fg)]">
                    <Sparkles className="h-3 w-3" />
                    <span>Special Plan for You</span>
                  </span>
                  <span className="text-xs font-bold text-[var(--ps-text)]">
                    Exclusive partner plan curated for your account
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {targetedVipPlans.map((vip) => (
                    <div
                      key={vip.id}
                      className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-xs text-[var(--ps-text)]">
                          {vip.title}
                        </div>
                        <div className="text-[11px] text-[var(--ps-text-muted)] line-clamp-2">
                          {vip.info ||
                            `₹${vip.price_inr.toLocaleString('en-IN')} / ${vip.duration_days} days`}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isTrialEligible && vip.trial_days > 0 && (
                          <button
                            type="button"
                            disabled={isStartingTrialId === vip.id}
                            onClick={() => void handleStartFreeTrial(vip)}
                            className="inline-flex h-8 items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 text-[11px] font-bold text-amber-800 dark:text-amber-200 cursor-pointer"
                          >
                            Start {vip.trial_days}d Trial
                          </button>
                        )}
                        <Link
                          href={`/pricing?plan=${encodeURIComponent(vip.slug)}`}
                          className="inline-flex h-8 items-center justify-center rounded-lg bg-[var(--ps-accent)] px-3 text-[11px] font-bold text-[var(--ps-accent-fg)]"
                        >
                          View Offer
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Unlocked & Locked Capability Pills */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] mr-1">
                  <Gauge className="h-3 w-3 text-[var(--ps-accent)]" />
                  <span>Unlocked ({activeFeatures.length}):</span>
                </span>
                {activeFeatures.slice(0, 8).map((feat) => {
                  const overrideState = isOverriddenBySuperAdmin(
                    feat.key as SubscriptionFeatureKey
                  );
                  return (
                    <span
                      key={feat.key}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
                    >
                      <CheckCircle2 className="h-2.5 w-2.5 shrink-0" />
                      <span>{feat.label}</span>
                      {overrideState === 'enabled' && (
                        <span className="text-[9px] font-bold text-purple-600 dark:text-purple-300">
                          (Override)
                        </span>
                      )}
                    </span>
                  );
                })}
                {activeFeatures.length > 8 && (
                  <span className="text-[10px] text-[var(--ps-text-muted)]">
                    +{activeFeatures.length - 8} more
                  </span>
                )}
              </div>

              {lockedFeatures.length > 0 && !isStaffMode && (
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
                  <Lock className="h-3 w-3 shrink-0" />
                  <span>{lockedFeatures.length} advanced tools locked</span>
                  {viewMode === 'overview' && onNavigateToSection && (
                    <button
                      type="button"
                      onClick={() => onNavigateToSection('plans_subscription')}
                      className="font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                    >
                      {hasActivePaidPlan
                        ? 'View Plans →'
                        : 'View Plans & Trials →'}
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* 3. PAY-PER SOFT-EXPIRY ALERTS (1-Tap Renew via PayPerCheckoutModal) */}
      {(expiringItems.length > 0 || viewMode === 'plans_and_pay_per') && (
        <div
          data-testid="owner-pay-per-soft-expiry-section"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3 shadow-2xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h4 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
                  Pay-Per Visibility Passes &amp; Soft-Expiry Renewals (
                  {expiringItems.length})
                </h4>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Soft-expired items are never deleted — renew visibility in 1 tap to restore public listing placement immediately.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void loadSummary()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </button>
          </div>

          {expiringItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 text-center text-xs text-[var(--ps-text-muted)]">
              All Pay-Per Marketplace products, Bulletins, and Real Estate listings have active visibility windows (none expiring within 7 days).
            </div>
          ) : (
            <div className="divide-y divide-[var(--ps-border)] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
              {expiringItems.map((item) => (
                <div
                  key={`${item.target_table}-${item.id}`}
                  data-testid={`expiring-pay-per-row-${item.id}`}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-xs text-[var(--ps-text)] truncate">
                        {item.title}
                      </span>
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                        {PAY_PER_MODULE_LABELS[item.module_key] ||
                          item.module_key}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                          item.is_expired
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {item.is_expired
                          ? 'Soft-Expired (Hidden from Public)'
                          : `Expires in ${Math.max(0, item.days_left)}d`}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--ps-text-muted)]">
                      Paid window end:{' '}
                      {new Date(item.paid_until).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </div>
                  </div>

                  {!isStaffMode && (
                    <button
                      type="button"
                      onClick={() => setRenewTarget(item)}
                      data-testid={`renew-pay-per-btn-${item.id}`}
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 py-2 text-xs font-bold text-[var(--ps-accent-fg)] shadow-2xs hover:opacity-95 transition-opacity cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Renew Pay-Per</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4. FULL TRIAL & PLAN CATALOGUE VIEW (When in Group 7: Plans, Trials & Pay-Per) */}
      {viewMode === 'plans_and_pay_per' && !isStaffMode && (
        <div
          data-testid="owner-plans-trials-catalogue"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4 shadow-2xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
            <div>
              <h4 className="text-sm font-extrabold text-[var(--ps-text)]">
                Available Subscription Plans &amp; Free Trials
              </h4>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                {isTrialEligible
                  ? 'Your account is eligible for a 1-time Free Trial on any trial-enabled plan below.'
                  : 'Compare active subscription plans or purchase single-item Pay-Per passes anytime.'}
              </p>
            </div>
            <Link
              href={
                highlightedPlanSlug
                  ? `/pricing?plan=${encodeURIComponent(highlightedPlanSlug)}${
                      highlightedBillingCycle
                        ? `&cycle=${encodeURIComponent(highlightedBillingCycle)}`
                        : ''
                    }`
                  : '/pricing'
              }
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
            >
              <Layers className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Compare All Unified Plans</span>
            </Link>
          </div>

          {summary?.trial_eligible_plans &&
          summary.trial_eligible_plans.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {summary.trial_eligible_plans.map((plan) => {
                const isHighlighted =
                  Boolean(highlightedPlanSlug) &&
                  plan.slug.toLowerCase() === highlightedPlanSlug?.toLowerCase();
                return (
                <div
                  key={plan.id}
                  className={`rounded-xl border bg-[var(--ps-bg)] p-4 flex flex-col justify-between gap-3 ${
                    isHighlighted
                      ? 'border-2 border-[var(--ps-accent)] shadow-sm'
                      : 'border-[var(--ps-border)]'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-sm text-[var(--ps-text)]">
                        {plan.title}
                      </span>
                      {plan.target_scope === 'selected_users' && (
                        <span className="rounded-full bg-[var(--ps-accent)]/15 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                          VIP Plan
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-base font-black text-[var(--ps-accent)]">
                      ₹{plan.price_inr.toLocaleString('en-IN')}
                      <span className="text-[11px] font-normal text-[var(--ps-text-muted)]">
                        {' '}
                        / {plan.duration_days} days
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      {plan.info ||
                        'Unlocks multi-listing quotas, staff seats, and online checkout tools.'}
                    </p>
                  </div>

                  <div className="flex flex-col gap-2 pt-2 border-t border-[var(--ps-border)]">
                    {isTrialEligible && plan.trial_days > 0 && (
                      <button
                        type="button"
                        disabled={isStartingTrialId === plan.id}
                        onClick={() => void handleStartFreeTrial(plan)}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-extrabold text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>
                          {isStartingTrialId === plan.id
                            ? 'Activating…'
                            : `Start ${plan.trial_days}-Day Free Trial`}
                        </span>
                      </button>
                    )}
                    <Link
                      href={`/pricing?plan=${encodeURIComponent(plan.slug)}`}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 py-2 text-xs font-bold text-[var(--ps-accent-fg)]"
                    >
                      <span>Select Plan &amp; Checkout</span>
                    </Link>
                  </div>
                </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 text-center text-xs text-[var(--ps-text-muted)]">
              Visit the Full Plans Modal to view all public and custom subscription tiers.
            </div>
          )}
        </div>
      )}

      {/* Optional children slot (e.g., KPI cards / Activity Feed in Overview, or OwnerBulletinsPanel in Plans & Pay-Per) */}
      {children}

      {/* 1-Tap Pay-Per Renewal Modal */}
      {renewTarget && (
        <PayPerCheckoutModal
          open={Boolean(renewTarget)}
          onClose={() => setRenewTarget(null)}
          moduleKey={renewTarget.module_key}
          targetTable={renewTarget.target_table}
          targetId={renewTarget.id}
          targetTitle={renewTarget.title}
          initialPropertyPriceInr={renewTarget.price_inr || null}
          onSuccess={(payload) => {
            setRenewTarget(null);
            onNotice?.({
              type: 'success',
              text: `Submitted Pay-Per renewal (₹${payload.amountInr.toLocaleString('en-IN')} for ${payload.durationDays} days).`,
            });
            void loadSummary();
          }}
        />
      )}

      {confirmDialog}
    </div>
  );
}

export default OwnerOverviewAndPlanPanel;
