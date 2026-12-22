'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { HeaderScanButton } from '@/components/scanner/HeaderScanButton';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  Briefcase,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Crown,
  ExternalLink,
  Heart,
  LayoutDashboard,
  Megaphone,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
  Video,
} from 'lucide-react';
import {
  extractPlainTextFromContent,
} from '@/components/bulletin/BulletinComposerModal';
import { PayPerCheckoutModal } from '@/components/monetization/PayPerCheckoutModal';
import { UniversalPaymentModal } from '@/components/payments/UniversalPaymentModal';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { SharedBulletinManager } from '@/components/workspaces/shared/SharedBulletinManager';
import { EventGateVolunteerManager } from '@/components/events/EventGateVolunteerManager';
import { useAuth } from '@/lib/auth';
import { planMatchesSubscribableRole } from '@/lib/auth/role-registry';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import type { PaymentIntentRecord } from '@/lib/payments/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export type AdvertiserDeskSectionId =
  | 'overview'
  | 'bulletins'
  | 'followers'
  | 'plans';

interface AdvertiserSubSummary {
  subscription_id: string | null;
  plan_id: string;
  plan_slug: string;
  plan_name: string;
  price_inr: number;
  status: string;
  is_trial: boolean;
  is_default_free: boolean;
  starts_at: string | null;
  ends_at: string | null;
}

interface AdvertiserQuotaSummary {
  monthly_used: number;
  monthly_limit: number;
  active_used: number;
  active_limit: number;
  max_images_per_post: number;
  allow_youtube: boolean;
  auto_verify_bulletins: boolean;
}

interface AdvertiserPlanItem {
  id: string;
  slug: string;
  name: string;
  title: string;
  tagline: string;
  price_inr: number;
  duration_days: number;
  trial_days: number;
  max_active_bulletins: number;
  monthly_bulletin_posts: number;
  max_images_per_post: number;
  allow_youtube: boolean;
  auto_verify_bulletins: boolean;
  is_addon: boolean;
  target_scope: string;
}

interface PayPerPassHistoryRow {
  id: string;
  status: string;
  created_at: string;
  expires_at: string | null;
  used_bulletin_id: string | null;
  bulletin_title: string | null;
}

interface TopNoticeReachRow {
  id: string;
  title: string;
  category: string;
  excerpt: string;
  status: string;
  is_verified: boolean;
  youtube_video_id: string | null;
  created_at: string;
  expires_at: string | null;
  paid_until: string | null;
  likes_count: number;
  comments_count: number;
}

interface FollowerItem {
  id: string;
  follower_id: string;
  follower_name: string;
  created_at: string;
}

function getDaysRemaining(isoDate: string | null | undefined, nowMs: number): number | null {
  if (!isoDate) return null;
  const ts = new Date(isoDate).getTime();
  if (!Number.isFinite(ts)) return null;
  return Math.ceil((ts - nowMs) / 86400000);
}

export function AdvertiserWorkspace() {
  const { user, role } = useAuth();
  const { activeHub } = useAppConfig();
  const showToast = useToastNotice();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [activeSection, setActiveSection] =
    useState<AdvertiserDeskSectionId>('overview');
  const [isLoading, setIsLoading] = useState(true);
  const [openComposerRequest, setOpenComposerRequest] = useState(false);

  // Advertiser summary & hats state
  const [hasOwnerHat, setHasOwnerHat] = useState(false);
  const [isTrialEligible, setIsTrialEligible] = useState(false);
  const [followersCount, setFollowersCount] = useState(0);
  const [recentFollowers, setRecentFollowers] = useState<FollowerItem[]>([]);
  const [topNotices, setTopNotices] = useState<TopNoticeReachRow[]>([]);
  const [activeSub, setActiveSub] = useState<AdvertiserSubSummary>({
    subscription_id: null,
    plan_id: '',
    plan_slug: 'default-free-tier',
    plan_name: 'Default Free Tier',
    price_inr: 0,
    status: 'default_free',
    is_trial: false,
    is_default_free: true,
    starts_at: null,
    ends_at: null,
  });
  const [activeAddons, setActiveAddons] = useState<
    Array<{ id: string; plan_name: string; ends_at: string | null }>
  >([]);
  const [quota, setQuota] = useState<AdvertiserQuotaSummary>({
    monthly_used: 0,
    monthly_limit: 0,
    active_used: 0,
    active_limit: 0,
    max_images_per_post: 0,
    allow_youtube: false,
    auto_verify_bulletins: false,
  });
  const [availablePlans, setAvailablePlans] = useState<AdvertiserPlanItem[]>(
    []
  );
  const [passHistory, setPassHistory] = useState<PayPerPassHistoryRow[]>([]);
  const [linkedInstitutions, setLinkedInstitutions] = useState<
    Array<{
      id: string;
      title: string;
      locality?: string | null;
      department_type?: string | null;
    }>
  >([]);

  // Plan checkout / trial state
  const [startingTrialPlanId, setStartingTrialPlanId] = useState<string | null>(
    null
  );
  const [creatingIntentPlanId, setCreatingIntentPlanId] = useState<
    string | null
  >(null);
  const [paymentIntent, setPaymentIntent] =
    useState<PaymentIntentRecord | null>(null);
  const [paymentUpiDetails, setPaymentUpiDetails] = useState<{
    upiId?: string;
    upiPayeeName?: string;
  }>({});
  const [payPerRenewTarget, setPayPerRenewTarget] = useState<{
    id: string;
    title: string;
    hasYouTube: boolean;
  } | null>(null);

  const isPrivileged = role === 'admin' || role === 'super_admin';

  const loadAdvertiserConsole = useCallback(async () => {
    if (!user?.id || !isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);

    try {
      const nowIso = new Date().toISOString();
      const [
        summaryRes,
        plansRes,
        subsRes,
        passesRes,
        followsRes,
        bulletinsRes,
        ownedListingsRes,
        partnerAppsRes,
        linkedCivicInstRes,
      ] = await Promise.allSettled([
        supabase.rpc('get_advertiser_workspace_summary'),
        supabase
          .from('subscription_plans')
          .select(
            'id, slug, name, title, tagline, info, price_inr, duration_days, trial_days, max_active_bulletins, max_monthly_posts, monthly_bulletin_posts, can_post_bulletin, max_images_per_post, allow_youtube, is_default_free, is_archived, is_addon, applicable_roles, target_scope, entitlements, display_order'
          )
          .eq('is_active', true)
          .order('display_order', { ascending: true }),
        supabase
          .from('user_subscriptions')
          .select(
            'id, plan_id, status, starts_at, ends_at, expires_at, subscription_plans(id, slug, name, title, price_inr, is_addon, is_default_free, applicable_roles, max_active_bulletins, max_monthly_posts, monthly_bulletin_posts, can_post_bulletin, max_images_per_post, allow_youtube, entitlements)'
          )
          .eq('user_id', user.id)
          .in('status', ['active', 'trialing'])
          .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
          .order('created_at', { ascending: false }),
        supabase
          .from('bulletin_post_passes')
          .select('id, status, created_at, duration_days, used_bulletin_id')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(30),
        // user_follows RLS is follower-only; authors read their audience via a self-scoped RPC.
        supabase.rpc('get_my_author_followers', { p_limit: 20 }),
        supabase
          .from('bulletins')
          .select(
            'id, title, category, content_json, excerpt, status, is_verified, youtube_video_id, created_at, expires_at, paid_until'
          )
          .eq('author_id', user.id)
          .order('created_at', { ascending: false })
          .limit(40),
        supabase
          .from('listings')
          .select('id', { count: 'exact', head: true })
          .eq('owner_id', user.id),
        supabase
          .from('partner_applications')
          .select('application_type')
          .eq('applicant_id', user.id)
          .eq('status', 'approved'),
        supabase
          .from('listing_civic_profiles')
          .select('listing_id, department_type, listings!inner(id, title, locality)')
          .contains('authorized_publisher_ids', [user.id]),
      ]);

      // Linked Civic Institutions (Authorized Free Representative)
      const nextInsts: Array<{
        id: string;
        title: string;
        locality?: string | null;
        department_type?: string | null;
      }> = [];
      if (
        linkedCivicInstRes.status === 'fulfilled' &&
        !linkedCivicInstRes.value.error &&
        Array.isArray(linkedCivicInstRes.value.data)
      ) {
        for (const r of linkedCivicInstRes.value.data as Array<Record<string, unknown>>) {
          const joined = Array.isArray(r.listings)
            ? (r.listings[0] as Record<string, unknown> | undefined)
            : (r.listings as Record<string, unknown> | null);
          const id = String(joined?.id || r.listing_id || '');
          const instTitle = String(joined?.title || '').trim();
          if (id && instTitle) {
            nextInsts.push({
              id,
              title: instTitle,
              locality:
                typeof joined?.locality === 'string' ? joined.locality : null,
              department_type:
                typeof r.department_type === 'string' ? r.department_type : null,
            });
          }
        }
      }
      setLinkedInstitutions(nextInsts);

      // 1. Check whether user already holds the Owner hat (to hide cross-track card)
      const ownedCount =
        ownedListingsRes.status === 'fulfilled'
          ? Number(ownedListingsRes.value.count ?? 0)
          : 0;
      let hasBusinessApp = false;
      if (
        partnerAppsRes.status === 'fulfilled' &&
        Array.isArray(partnerAppsRes.value.data)
      ) {
        for (const a of partnerAppsRes.value.data as Array<{
          application_type?: string | null;
        }>) {
          const t = String(a.application_type || '').toLowerCase();
          if (t === 'business' || t === 'business_owner') {
            hasBusinessApp = true;
          }
        }
      }
      setHasOwnerHat(
        role === 'owner' || isPrivileged || ownedCount > 0 || hasBusinessApp
      );

      // 2. Followers & Audience Reach
      if (followsRes.status === 'fulfilled' && !followsRes.value.error) {
        const rows = Array.isArray(followsRes.value.data)
          ? (followsRes.value.data as Array<Record<string, unknown>>)
          : [];
        setFollowersCount(rows.length > 0 ? Number(rows[0].total_count ?? rows.length) : 0);
        setRecentFollowers(
          rows.map((r) => ({
            id: String(r.follow_id || ''),
            follower_id: String(r.follow_id || ''),
            follower_name: String(r.follower_name || 'Local Reader'),
            created_at: String(r.created_at || new Date().toISOString()),
          }))
        );
      }

      // 3. Bulletins & reaction/comment metrics
      const rawBulletins =
        bulletinsRes.status === 'fulfilled' &&
        Array.isArray(bulletinsRes.value.data)
          ? (bulletinsRes.value.data as Array<Record<string, unknown>>)
          : [];

      const bulletinIds = rawBulletins
        .map((b) => String(b.id || ''))
        .filter(Boolean);
      const likesByBulletin = new Map<string, number>();
      const commentsByBulletin = new Map<string, number>();

      if (bulletinIds.length > 0) {
        // v40-Q2: bulletin_reactions / bulletin_comments tables do not exist yet;
        // querying them produced two 404s per load. Counts stay 0 until they ship.
        const emptyRows = { data: [] as Array<{ bulletin_id: string }> };
        const [reactRes, commentRes] = await Promise.allSettled([
          Promise.resolve(emptyRows),
          Promise.resolve(emptyRows),
        ]);
        if (
          reactRes.status === 'fulfilled' &&
          Array.isArray(reactRes.value.data)
        ) {
          for (const r of reactRes.value.data as Array<{
            bulletin_id?: string;
          }>) {
            const bid = String(r.bulletin_id || '');
            if (bid) {
              likesByBulletin.set(bid, (likesByBulletin.get(bid) || 0) + 1);
            }
          }
        }
        if (
          commentRes.status === 'fulfilled' &&
          Array.isArray(commentRes.value.data)
        ) {
          for (const c of commentRes.value.data as Array<{
            bulletin_id?: string;
          }>) {
            const bid = String(c.bulletin_id || '');
            if (bid) {
              commentsByBulletin.set(
                bid,
                (commentsByBulletin.get(bid) || 0) + 1
              );
            }
          }
        }
      }

      const bulletinTitleMap = new Map<string, string>();
      const mappedTopNotices: TopNoticeReachRow[] = rawBulletins.map((b) => {
        const id = String(b.id || '');
        const title = String(b.title || 'Community Bulletin');
        bulletinTitleMap.set(id, title);
        const bodyText = extractPlainTextFromContent(
          b.content_json as Record<string, unknown> | string | null,
          typeof b.excerpt === 'string' ? b.excerpt : null
        );
        return {
          id,
          title,
          category: String(b.category || 'announcement'),
          excerpt: bodyText.slice(0, 160),
          status: String(b.status || 'published'),
          is_verified: Boolean(b.is_verified),
          youtube_video_id:
            typeof b.youtube_video_id === 'string' ? b.youtube_video_id : null,
          created_at: String(b.created_at || new Date().toISOString()),
          expires_at: typeof b.expires_at === 'string' ? b.expires_at : null,
          paid_until: typeof b.paid_until === 'string' ? b.paid_until : null,
          likes_count: likesByBulletin.get(id) || 0,
          comments_count: commentsByBulletin.get(id) || 0,
        };
      });
      setTopNotices(mappedTopNotices);

      // 4. Pay-Per Pass History
      if (
        passesRes.status === 'fulfilled' &&
        Array.isArray(passesRes.value.data)
      ) {
        const pRows = passesRes.value.data as Array<Record<string, unknown>>;
        setPassHistory(
          pRows.map((p) => {
            const usedId =
              typeof p.used_bulletin_id === 'string'
                ? p.used_bulletin_id
                : null;
            return {
              id: String(p.id || ''),
              status: String(p.status || 'available'),
              created_at: String(p.created_at || new Date().toISOString()),
              // Passes have no expires_at column; a pass only gains an expiry once used.
              expires_at: null,
              used_bulletin_id: usedId,
              bulletin_title: usedId
                ? bulletinTitleMap.get(usedId) || 'Published Bulletin'
                : null,
            };
          })
        );
      }

      // 5. Available Advertiser Plans & Stackable Add-Ons
      if (
        plansRes.status === 'fulfilled' &&
        Array.isArray(plansRes.value.data)
      ) {
        const rawPlans = plansRes.value.data as Array<Record<string, unknown>>;
        const filteredPlans: AdvertiserPlanItem[] = [];
        for (const p of rawPlans) {
          if (p.is_archived || p.is_default_free) continue;
          const matchesAdvertiser = planMatchesSubscribableRole(
            Array.isArray(p.applicable_roles)
              ? (p.applicable_roles as string[])
              : null,
            'advertiser',
            true
          );
          const monthlyCount = Number(
            p.monthly_bulletin_posts ?? p.max_monthly_posts ?? 0
          );
          if (!matchesAdvertiser && monthlyCount <= 0) continue;
          const ent = (p.entitlements || {}) as Record<string, unknown>;
          filteredPlans.push({
            id: String(p.id || ''),
            slug: String(p.slug || ''),
            name: String(p.name || 'Advertiser Plan'),
            title: String(p.title || p.name || 'Advertiser Plan'),
            tagline: String(
              p.info || p.tagline || 'Publish verified local community notices'
            ),
            price_inr: Number(p.price_inr ?? 0),
            duration_days: Number(p.duration_days ?? 30),
            trial_days: Number(p.trial_days ?? 0),
            max_active_bulletins: Number(p.max_active_bulletins ?? 0),
            monthly_bulletin_posts: monthlyCount,
            max_images_per_post: Math.max(
              0,
              Number(p.max_images_per_post ?? 3)
            ),
            allow_youtube: Boolean(p.allow_youtube),
            auto_verify_bulletins: Boolean(ent.auto_verify_bulletins),
            is_addon: Boolean(p.is_addon),
            target_scope: String(p.target_scope || 'public'),
          });
        }
        setAvailablePlans(filteredPlans);
      }

      // 6. Active Subscriptions & Add-Ons + Quota Resolution
      const startOfMonth = new Date();
      startOfMonth.setDate(1);
      startOfMonth.setHours(0, 0, 0, 0);
      const nowMs = Date.now();
      const computedMonthlyUsed = mappedTopNotices.filter(
        (b) => new Date(b.created_at) >= startOfMonth
      ).length;
      const computedActiveUsed = mappedTopNotices.filter((b) => {
        if (b.status !== 'published') return false;
        const expDays = getDaysRemaining(b.expires_at, nowMs);
        const paidDays = getDaysRemaining(b.paid_until, nowMs);
        if (expDays !== null && expDays <= 0) return false;
        if (paidDays !== null && paidDays <= 0) return false;
        return true;
      }).length;

      const addonItems: Array<{
        id: string;
        plan_name: string;
        ends_at: string | null;
      }> = [];
      let fallbackBaseSub: Record<string, unknown> | null = null;
      let fallbackBasePlan: Record<string, unknown> | null = null;

      if (subsRes.status === 'fulfilled' && Array.isArray(subsRes.value.data)) {
        for (const s of subsRes.value.data as Array<Record<string, unknown>>) {
          const planJoin = s.subscription_plans as
            | Record<string, unknown>
            | Array<Record<string, unknown>>
            | null;
          const p = Array.isArray(planJoin) ? planJoin[0] : planJoin;
          if (!p) continue;
          const endsIso =
            typeof s.ends_at === 'string'
              ? s.ends_at
              : typeof s.expires_at === 'string'
                ? s.expires_at
                : null;
          if (p.is_addon) {
            addonItems.push({
              id: String(s.id || ''),
              plan_name: String(p.title || p.name || 'Add-On Pack'),
              ends_at: endsIso,
            });
          } else if (!fallbackBaseSub) {
            fallbackBaseSub = s;
            fallbackBasePlan = p;
          }
        }
      }
      setActiveAddons(addonItems);

      if (
        summaryRes.status === 'fulfilled' &&
        !summaryRes.value.error &&
        summaryRes.value.data &&
        typeof summaryRes.value.data === 'object'
      ) {
        const raw = summaryRes.value.data as Record<string, unknown>;
        const sub = (raw.active_subscription || {}) as Record<string, unknown>;
        const q = (raw.quota_usage || {}) as Record<string, unknown>;
        const prof = (raw.profile || {}) as Record<string, unknown>;

        setIsTrialEligible(Boolean(prof.is_trial_eligible));
        if (typeof raw.followers_count === 'number') {
          setFollowersCount(raw.followers_count);
        }

        setActiveSub({
          subscription_id:
            typeof sub.subscription_id === 'string'
              ? sub.subscription_id
              : null,
          plan_id: String(sub.plan_id || ''),
          plan_slug: String(sub.plan_slug || 'default-free-tier'),
          plan_name: String(sub.plan_name || 'Default Free Tier'),
          price_inr: Number(sub.price_inr ?? 0),
          status: String(sub.status || 'default_free'),
          is_trial: Boolean(sub.is_trial),
          is_default_free: Boolean(
            sub.is_default_free ?? sub.status === 'default_free'
          ),
          starts_at: typeof sub.starts_at === 'string' ? sub.starts_at : null,
          ends_at: typeof sub.ends_at === 'string' ? sub.ends_at : null,
        });

        setQuota({
          monthly_used: Number(q.monthly_used ?? computedMonthlyUsed),
          monthly_limit: Number(q.monthly_limit ?? 0),
          active_used: Number(q.active_used ?? computedActiveUsed),
          active_limit: Number(q.active_limit ?? 0),
          max_images_per_post: Math.max(0, Number(q.max_images_per_post ?? 0)),
          allow_youtube: Boolean(q.allow_youtube),
          auto_verify_bulletins: Boolean(raw.auto_verify_bulletins),
        });
      } else if (fallbackBaseSub && fallbackBasePlan) {
        const ent = (fallbackBasePlan.entitlements || {}) as Record<
          string,
          unknown
        >;
        const canPost = fallbackBasePlan.can_post_bulletin !== false;
        const mLimit = canPost
          ? Number(
              fallbackBasePlan.monthly_bulletin_posts ??
                fallbackBasePlan.max_monthly_posts ??
                0
            )
          : 0;
        const aLimit = canPost
          ? Number(fallbackBasePlan.max_active_bulletins ?? 0)
          : 0;
        const endsIso =
          typeof fallbackBaseSub.ends_at === 'string'
            ? fallbackBaseSub.ends_at
            : typeof fallbackBaseSub.expires_at === 'string'
              ? fallbackBaseSub.expires_at
              : null;

        setActiveSub({
          subscription_id: String(fallbackBaseSub.id || ''),
          plan_id: String(fallbackBaseSub.plan_id || ''),
          plan_slug: String(fallbackBasePlan.slug || 'active'),
          plan_name: String(
            fallbackBasePlan.title || fallbackBasePlan.name || 'Active Plan'
          ),
          price_inr: Number(fallbackBasePlan.price_inr ?? 0),
          status: String(fallbackBaseSub.status || 'active'),
          is_trial: fallbackBaseSub.status === 'trialing',
          is_default_free: Boolean(fallbackBasePlan.is_default_free),
          starts_at:
            typeof fallbackBaseSub.starts_at === 'string'
              ? fallbackBaseSub.starts_at
              : null,
          ends_at: endsIso,
        });

        setQuota({
          monthly_used: computedMonthlyUsed,
          monthly_limit: mLimit,
          active_used: computedActiveUsed,
          active_limit: aLimit,
          max_images_per_post: Math.max(
            0,
            Number(fallbackBasePlan.max_images_per_post ?? 3)
          ),
          allow_youtube: Boolean(fallbackBasePlan.allow_youtube),
          auto_verify_bulletins: Boolean(ent.auto_verify_bulletins),
        });
      } else {
        setActiveSub({
          subscription_id: null,
          plan_id: '',
          plan_slug: 'default-free-tier',
          plan_name: 'Default Free Tier',
          price_inr: 0,
          status: 'default_free',
          is_trial: false,
          is_default_free: true,
          starts_at: null,
          ends_at: null,
        });
        setQuota({
          monthly_used: computedMonthlyUsed,
          monthly_limit: 0,
          active_used: computedActiveUsed,
          active_limit: 0,
          max_images_per_post: 0,
          allow_youtube: false,
          auto_verify_bulletins: false,
        });
      }
    } finally {
      setIsLoading(false);
    }
  }, [user?.id, role, isPrivileged]);

  useEffect(() => {
    void loadAdvertiserConsole();
  }, [loadAdvertiserConsole]);

  const handleStartFreeTrial = async (plan: AdvertiserPlanItem) => {
    if (!user?.id) return;
    const trialDays = Math.max(1, plan.trial_days || 7);
    const ok = await confirm({
      title: `Activate ${trialDays}-Day Free Trial for "${plan.title}"?`,
      description: `Unlocks ${plan.monthly_bulletin_posts} monthly bulletins (${plan.max_active_bulletins} active at once) for ${trialDays} days. One free trial is available per account.`,
      confirmLabel: `Activate ${trialDays}-Day Trial`,
      cancelLabel: 'Cancel',
      variant: 'info',
    });
    if (!ok) return;

    setStartingTrialPlanId(plan.id);
    try {
      const { error } = await supabase.rpc('start_plan_free_trial', {
        p_plan_id: plan.id,
      });
      if (error) throw new Error(error.message);

      showToast({
        title: 'Free Trial Activated',
        text: `Your ${trialDays}-day trial of "${plan.title}" is now live.`,
        type: 'success',
      });
      await loadAdvertiserConsole();
    } catch (err) {
      showToast({
        title: 'Could not activate free trial',
        text:
          err instanceof Error ? err.message : 'Please try again in a moment.',
        type: 'error',
      });
    } finally {
      setStartingTrialPlanId(null);
    }
  };

  const handleSubscribePlan = async (plan: AdvertiserPlanItem) => {
    if (!user?.id) return;
    const ok = await confirm({
      title: `Subscribe to "${plan.title}" (₹${plan.price_inr.toLocaleString('en-IN')})?`,
      description: `Opens UPI checkout for ${plan.duration_days} days of "${plan.title}" access.`,
      impactSummary: [
        `Plan: ${plan.title}`,
        `Amount: ₹${plan.price_inr.toLocaleString('en-IN')} / ${plan.duration_days} days`,
      ],
      confirmLabel: 'Proceed to UPI Checkout',
      cancelLabel: 'Cancel',
      variant: 'info',
    });
    if (!ok) return;

    setCreatingIntentPlanId(plan.id);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error('Please sign in again to start subscription checkout.');
      }

      const res = await fetch('/api/payments/create-intent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          purpose: 'bulletin_subscription',
          planId: plan.id,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        intent?: PaymentIntentRecord;
        upi_id?: string;
        upi_payee_name?: string;
        error?: string;
      };
      if (!res.ok || !json.intent) {
        throw new Error(json.error || 'Could not start plan checkout.');
      }
      setPaymentUpiDetails({
        upiId: json.upi_id,
        upiPayeeName: json.upi_payee_name,
      });
      setPaymentIntent(json.intent);
    } catch (err) {
      showToast({
        title: 'Checkout error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not start plan checkout right now.',
        type: 'error',
      });
    } finally {
      setCreatingIntentPlanId(null);
    }
  };

  const nowMs = Date.now();
  const planDaysLeft = getDaysRemaining(activeSub.ends_at, nowMs);
  const monthlyRemaining = isPrivileged
    ? null
    : Math.max(0, quota.monthly_limit - quota.monthly_used);
  const activeRemaining = isPrivileged
    ? null
    : Math.max(0, quota.active_limit - quota.active_used);
  const availablePassCount = useMemo(
    () =>
      passHistory.filter(
        (p) => p.status === 'available' && !p.used_bulletin_id
      ).length,
    [passHistory]
  );
  const expiringNotices = useMemo(
    () =>
      topNotices.filter((n) => {
        if (n.status === 'archived') return false;
        const paidDays = getDaysRemaining(n.paid_until, nowMs);
        const expDays = getDaysRemaining(n.expires_at, nowMs);
        return (
          (paidDays !== null && paidDays <= 3) ||
          (expDays !== null && expDays <= 3)
        );
      }),
    [topNotices, nowMs]
  );

  const navSections: Array<{
    id: AdvertiserDeskSectionId;
    label: string;
    badge?: string | number;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'overview',
      label: 'Overview & Quotas',
      icon: LayoutDashboard,
    },
    {
      id: 'bulletins',
      label: 'My Bulletins',
      badge: topNotices.length,
      icon: Megaphone,
    },
    {
      id: 'followers',
      label: 'Followers & Reach',
      badge: followersCount,
      icon: Users,
    },
    {
      id: 'plans',
      label: 'Plans & Pay-Per Passes',
      badge: availablePassCount > 0 ? `${availablePassCount} pass` : undefined,
      icon: Crown,
    },
  ];

  const triggerPublishBulletin = useCallback(() => {
    setActiveSection('bulletins');
    setOpenComposerRequest(true);
  }, []);

  const handleExternalComposerClose = useCallback(() => {
    setOpenComposerRequest(false);
  }, []);

  const handleBulletinsDataChanged = useCallback(() => {
    void loadAdvertiserConsole();
  }, [loadAdvertiserConsole]);

  return (
    <div
      data-testid="advertiser-workspace-root"
      className="w-full max-w-full min-h-[calc(100dvh-var(--app-header-height,56px))] bg-[var(--ps-bg)] text-[var(--ps-text)] overflow-x-hidden"
    >
      <div className="mx-auto flex w-full max-w-7xl flex-col lg:flex-row gap-5 px-3 sm:px-5 py-4 overflow-x-hidden">
        {/* Desktop Fixed-Width Sidebar (w-60 shrink-0) */}
        <aside
          data-testid="advertiser-desktop-sidebar"
          className="hidden lg:flex w-60 shrink-0 flex-col gap-3"
        >
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]">
                <Megaphone className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                  Advertiser Desk
                </h1>
                <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                  {activeHub?.name || 'Churachandpur'} Bulletin Hub
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-[var(--ps-text-muted)]">
              <HeaderScanButton className="border border-[var(--ps-border)]" />
              <span>Scan a bulletin or promo QR to test it</span>
            </div>

            <button
              type="button"
              data-testid="advertiser-sidebar-publish-btn"
              onClick={triggerPublishBulletin}
              className="w-full inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] shadow-2xs hover:opacity-95 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>+ Publish New Notice</span>
            </button>

            <nav
              aria-label="Advertiser Desk Navigation"
              className="space-y-1 pt-1 border-t border-[var(--ps-border)]"
            >
              {navSections.map((sec) => {
                const Icon = sec.icon;
                const active = activeSection === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    data-testid={`advertiser-nav-${sec.id}`}
                    onClick={() => setActiveSection(sec.id)}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-bold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                        : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 truncate">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{sec.label}</span>
                    </span>
                    {sec.badge !== undefined && (
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                          active
                            ? 'bg-black/20 text-white'
                            : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                        }`}
                      >
                        {sec.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Compact Plan Status Card in Sidebar */}
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                {linkedInstitutions.length > 0 && activeSub.is_default_free
                  ? 'Institutional Access'
                  : 'Active Plan'}
              </span>
              {linkedInstitutions.length > 0 && activeSub.is_default_free ? (
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  Free · ₹0
                </span>
              ) : activeSub.is_trial ? (
                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                  Trial
                </span>
              ) : !activeSub.is_default_free ? (
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  Active
                </span>
              ) : null}
            </div>
            <div className="font-extrabold text-[var(--ps-text)] truncate">
              {linkedInstitutions.length > 0 && activeSub.is_default_free
                ? 'Official Institutional Rep'
                : activeSub.plan_name}
            </div>
            <div className="text-[11px] text-[var(--ps-text-muted)]">
              {linkedInstitutions.length > 0 && activeSub.is_default_free
                ? `${linkedInstitutions.length} linked institution${linkedInstitutions.length === 1 ? '' : 's'} · 6 photos & YouTube`
                : isPrivileged
                  ? 'Unlimited monthly & active quota'
                  : `${monthlyRemaining ?? 0} of ${quota.monthly_limit} monthly left · ${activeRemaining ?? 0} active free`}
            </div>
            <Link
              href="/pricing?role=advertiser"
              className="w-full inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-bold text-[var(--ps-accent)] hover:border-[var(--ps-accent)]/50"
            >
              <Sparkles className="h-3 w-3" />
              <span>Compare Advertiser Plans</span>
            </Link>
          </div>
        </aside>

        {/* Main Content Pane (flex-1 min-w-0 max-w-full overflow-x-hidden) */}
        <div className="flex-1 min-w-0 max-w-full space-y-4 overflow-x-hidden">
          {/* Mobile Header & Single CustomSelectModal Section Switcher */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 lg:hidden">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]">
                  <Megaphone className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                    Advertiser Desk
                  </div>
                  <div className="text-[11px] text-[var(--ps-text-muted)] truncate">
                    {activeSub.plan_name}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={triggerPublishBulletin}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Publish</span>
              </button>
            </div>

            <CustomSelectModal
              id="advertiser-mobile-section-select"
              label="Desk Section"
              value={activeSection}
              onChange={(val) =>
                setActiveSection(val as AdvertiserDeskSectionId)
              }
              options={navSections.map((s) => ({
                value: s.id,
                label:
                  s.badge !== undefined ? `${s.label} (${s.badge})` : s.label,
              }))}
            />
          </div>

          {/* SECTION 1: OVERVIEW & QUOTAS */}
          {activeSection === 'overview' && (
            <div
              data-testid="advertiser-section-overview"
              className="space-y-4"
            >
              {/* Linked Institutional Representative Banner */}
              {linkedInstitutions.length > 0 && (
                <div
                  data-testid="advertiser-linked-institutions-banner"
                  className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
                      <Building2 className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800 dark:text-emerald-200">
                          <ShieldCheck className="h-3 w-3" />
                          <span>Verified Institutional Representative (Free · ₹0)</span>
                        </span>
                      </div>
                      <h3 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
                        Representing:{' '}
                        {linkedInstitutions.map((i) => i.title).join(', ')}
                      </h3>
                      <p className="text-xs text-[var(--ps-text-muted)]">
                        You can submit official bulletins with up to 6 photos and YouTube embeds at zero cost. Notices go live once approved by your Hub Manager.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={triggerPublishBulletin}
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Post Official Notice</span>
                  </button>
                </div>
              )}

              {/* Live Plan / Trial Banner Card */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--ps-accent-soft)] px-2.5 py-0.5 text-[11px] font-extrabold text-[var(--ps-accent)]">
                        <Crown className="h-3.5 w-3.5" />
                        <span>
                          {linkedInstitutions.length > 0 && activeSub.is_default_free
                            ? 'Official Institutional Access'
                            : activeSub.plan_name}
                        </span>
                      </span>
                      {activeSub.is_trial && (
                        <span className="rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                          Free Trial
                        </span>
                      )}
                      {planDaysLeft !== null && (
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                            planDaysLeft <= 3
                              ? 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                              : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {planDaysLeft > 0
                            ? `${planDaysLeft} day${planDaysLeft === 1 ? '' : 's'} remaining`
                            : 'Plan expired'}
                        </span>
                      )}
                      {quota.auto_verify_bulletins && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                          <ShieldCheck className="h-3 w-3" />
                          <span>Auto-Verified Bulletins</span>
                        </span>
                      )}
                    </div>
                    <h2 className="text-base sm:text-lg font-extrabold text-[var(--ps-text)]">
                      Community Bulletin &amp; Advertiser Command Desk
                    </h2>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      {activeSub.is_default_free
                        ? linkedInstitutions.length > 0
                          ? 'Your account holds Verified Institutional Publisher privileges for free official notices. You can also purchase commercial Advertiser plans or Pay-Per passes anytime.'
                          : 'You are on the Default Free Tier. Activate an Advertiser plan or publish single notices anytime with Pay-Per passes.'
                        : `Your ${activeSub.plan_name} includes up to ${quota.monthly_limit} monthly notices, ${quota.active_limit} simultaneous active notices, and up to ${quota.max_images_per_post} images per notice.`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Link
                      href="/pricing?role=advertiser"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                      <span>Upgrade / Compare Plans</span>
                    </Link>
                    <button
                      type="button"
                      data-testid="advertiser-overview-publish-cta"
                      onClick={triggerPublishBulletin}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-2xs hover:opacity-95 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>+ Publish New Notice</span>
                    </button>
                  </div>
                </div>

                {/* Quota Progress Meters & Audience KPI Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[var(--ps-border)]">
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      <span>Monthly Bulletin Quota</span>
                      <Megaphone className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-lg font-extrabold tabular-nums text-[var(--ps-text)]">
                        {quota.monthly_used} /{' '}
                        {isPrivileged ? '∞' : quota.monthly_limit}
                      </span>
                      <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                        {monthlyRemaining === null
                          ? 'Unlimited'
                          : `${monthlyRemaining} left`}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--ps-surface-alt)]">
                      <div
                        className="h-full rounded-full bg-[var(--ps-accent)] transition-all"
                        style={{
                          width: `${
                            quota.monthly_limit > 0
                              ? Math.min(
                                  100,
                                  Math.round(
                                    (quota.monthly_used / quota.monthly_limit) *
                                      100
                                  )
                                )
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      <span>Active Live Notices</span>
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-lg font-extrabold tabular-nums text-[var(--ps-text)]">
                        {quota.active_used} /{' '}
                        {isPrivileged ? '∞' : quota.active_limit}
                      </span>
                      <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                        {activeRemaining === null
                          ? 'Unlimited'
                          : `${activeRemaining} free`}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--ps-surface-alt)]">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all"
                        style={{
                          width: `${
                            quota.active_limit > 0
                              ? Math.min(
                                  100,
                                  Math.round(
                                    (quota.active_used / quota.active_limit) *
                                      100
                                  )
                                )
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      <span>Media &amp; Video Perks</span>
                      <Video className="h-3.5 w-3.5 text-rose-500" />
                    </div>
                    <div className="text-sm font-extrabold text-[var(--ps-text)]">
                      {isPrivileged ? 8 : quota.max_images_per_post} Photos /
                      Post
                    </div>
                    <div className="text-[11px] text-[var(--ps-text-muted)]">
                      {isPrivileged || quota.allow_youtube
                        ? 'YouTube Video Notices Enabled'
                        : 'YouTube Video Notices Locked'}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      <span>Followers &amp; Passes</span>
                      <Users className="h-3.5 w-3.5 text-sky-500" />
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-lg font-extrabold tabular-nums text-[var(--ps-text)]">
                        {followersCount}
                      </span>
                      <span className="text-[11px] text-[var(--ps-text-muted)]">
                        follower{followersCount === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--ps-text-muted)]">
                      {availablePassCount} unused Pay-Per pass
                      {availablePassCount === 1 ? '' : 'es'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Quick Preview of Recent Notices + Jump to My Bulletins */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[var(--ps-text)]">
                      Recent Community Bulletins
                    </h3>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Quick snapshot of your latest published and expiring notices
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveSection('bulletins')}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold text-[var(--ps-accent)] hover:border-[var(--ps-accent)]/50 cursor-pointer"
                  >
                    <span>Manage All ({topNotices.length})</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {isLoading && topNotices.length === 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="dd-shimmer h-24 rounded-xl" />
                    <div className="dd-shimmer h-24 rounded-xl" />
                  </div>
                ) : topNotices.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center space-y-2">
                    <p className="text-xs font-semibold text-[var(--ps-text)]">
                      You haven&apos;t published any notices yet.
                    </p>
                    <button
                      type="button"
                      onClick={triggerPublishBulletin}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Publish First Bulletin</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {topNotices.slice(0, 4).map((n) => {
                      const paidDays = getDaysRemaining(n.paid_until, nowMs);
                      const expDays = getDaysRemaining(n.expires_at, nowMs);
                      const isExpired =
                        (paidDays !== null && paidDays <= 0) ||
                        (expDays !== null && expDays <= 0);
                      return (
                        <div
                          key={n.id}
                          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-[var(--ps-text)] truncate">
                                {n.title}
                              </span>
                              {isExpired && (
                                <span className="rounded bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300 shrink-0">
                                  Expired
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-[var(--ps-text-muted)]">
                              <span className="inline-flex items-center gap-0.5">
                                <Heart className="h-3 w-3 text-rose-500" />
                                <span>{n.likes_count}</span>
                              </span>
                              <span className="inline-flex items-center gap-0.5">
                                <MessageSquare className="h-3 w-3 text-sky-500" />
                                <span>{n.comments_count}</span>
                              </span>
                              <span>
                                {new Date(n.created_at).toLocaleDateString(
                                  'en-IN',
                                  { day: '2-digit', month: 'short' }
                                )}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setActiveSection('bulletins')}
                            className="inline-flex h-8 shrink-0 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 cursor-pointer"
                          >
                            Open
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* v41d: Event Gate Check-In & Volunteer Delegation (no storefront listing required) */}
              <EventGateVolunteerManager mode="organizer" />

              {/* Optional Cross-Track Business Partner Card — strictly hidden if user already holds the Owner hat */}
              {!hasOwnerHat && (
                <div
                  data-testid="advertiser-cross-track-business-card"
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)]/50 p-4"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]">
                      <Briefcase className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
                        Want to list a shop, turf, hotel, or vehicle too?
                      </h3>
                      <p className="text-xs text-[var(--ps-text-muted)]">
                        Apply for the Business Owner track to unlock My Businesses while keeping your Advertiser Desk active in the top Hat Switcher.
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/onboarding?track=business"
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95"
                  >
                    <span>List a Business</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* SECTION 2: MY BULLETINS (Unified SharedBulletinManager) */}
          {activeSection === 'bulletins' && (
            <div data-testid="advertiser-section-bulletins">
              <SharedBulletinManager
                mode="advertiser"
                linkedCivicInstitutions={linkedInstitutions}
                externalComposerOpen={openComposerRequest}
                onExternalComposerClose={handleExternalComposerClose}
                onDataChanged={handleBulletinsDataChanged}
              />
            </div>
          )}

          {/* SECTION 3: FOLLOWERS & REACH */}
          {activeSection === 'followers' && (
            <div
              data-testid="advertiser-section-followers"
              className="space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-[var(--ps-text-muted)]">
                    <span>Total Bulletin Followers</span>
                    <Users className="h-4 w-4 text-sky-500" />
                  </div>
                  <div className="mt-2 text-2xl font-extrabold tabular-nums text-[var(--ps-text)]">
                    {followersCount}
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                    Residents who bookmarked your publisher profile on the Bulletin Board
                  </p>
                </div>

                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-[var(--ps-text-muted)]">
                    <span>Community Reactions</span>
                    <Heart className="h-4 w-4 text-rose-500" />
                  </div>
                  <div className="mt-2 text-2xl font-extrabold tabular-nums text-[var(--ps-text)]">
                    {topNotices.reduce((acc, n) => acc + n.likes_count, 0)}
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                    Total helpful / like reactions across your published notices
                  </p>
                </div>

                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-[var(--ps-text-muted)]">
                    <span>Reader Comments</span>
                    <MessageSquare className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="mt-2 text-2xl font-extrabold tabular-nums text-[var(--ps-text)]">
                    {topNotices.reduce((acc, n) => acc + n.comments_count, 0)}
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                    Public Q&amp;A and discussion replies on your notices
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Top Performing Notices */}
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                      <BarChart3 className="h-4 w-4 text-[var(--ps-accent)]" />
                      <span>Top Performing Notices</span>
                    </h3>
                    <Link
                      href="/bulletin"
                      className="inline-flex items-center gap-1 text-xs font-bold text-[var(--ps-accent)] hover:underline"
                    >
                      <span>Live Board</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </div>

                  {topNotices.length === 0 ? (
                    <p className="py-6 text-center text-xs text-[var(--ps-text-muted)]">
                      Publish your first bulletin to start tracking reader reactions and comments.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {[...topNotices]
                        .sort(
                          (a, b) =>
                            b.likes_count +
                            b.comments_count -
                            (a.likes_count + a.comments_count)
                        )
                        .slice(0, 6)
                        .map((n) => (
                          <div
                            key={n.id}
                            className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[var(--ps-text)] truncate">
                                {n.title}
                              </div>
                              <div className="text-[11px] text-[var(--ps-text-muted)] truncate">
                                {n.excerpt || 'Community Notice'}
                              </div>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0 text-xs font-bold tabular-nums">
                              <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                                <Heart className="h-3.5 w-3.5" />
                                <span>{n.likes_count}</span>
                              </span>
                              <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
                                <MessageSquare className="h-3.5 w-3.5" />
                                <span>{n.comments_count}</span>
                              </span>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>

                {/* Recent Followers Snapshot */}
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                      <Users className="h-4 w-4 text-sky-500" />
                      <span>Recent Followers ({followersCount})</span>
                    </h3>
                  </div>

                  {recentFollowers.length === 0 ? (
                    <p className="py-6 text-center text-xs text-[var(--ps-text-muted)]">
                      No followers yet. Readers can follow your advertiser profile from any of your live bulletin cards.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {recentFollowers.map((f) => (
                        <div
                          key={f.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--ps-accent-soft)] text-[11px] font-bold text-[var(--ps-accent)]">
                              {f.follower_name.charAt(0).toUpperCase()}
                            </div>
                            <span className="font-semibold text-[var(--ps-text)] truncate">
                              {f.follower_name}
                            </span>
                          </div>
                          <span className="text-[11px] text-[var(--ps-text-muted)] shrink-0">
                            Followed{' '}
                            {new Date(f.created_at).toLocaleDateString(
                              'en-IN',
                              {
                                day: '2-digit',
                                month: 'short',
                              }
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SECTION 4: PLANS & PAY-PER PASSES */}
          {activeSection === 'plans' && (
            <div data-testid="advertiser-section-plans" className="space-y-4">
              {/* Active Subscription + Stackable Add-Ons Summary */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Current Advertiser Plan
                      </span>
                      <span className="rounded-md bg-[var(--ps-accent-soft)] px-2 py-0.5 text-xs font-extrabold text-[var(--ps-accent)]">
                        {activeSub.plan_name}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      {activeSub.ends_at
                        ? `Valid until ${new Date(
                            activeSub.ends_at
                          ).toLocaleDateString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                          })}${planDaysLeft !== null ? ` (${planDaysLeft}d remaining)` : ''}`
                        : 'Default Free Tier — upgrade anytime or use Pay-Per passes for individual notices.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void loadAdvertiserConsole()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Refresh</span>
                    </button>
                    <Link
                      href="/pricing?role=advertiser"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)]"
                    >
                      <span>View All Advertiser Plans</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>

                {activeAddons.length > 0 && (
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Active Stackable Add-On Packs
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {activeAddons.map((addon) => (
                        <span
                          key={addon.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>{addon.plan_name}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Plain-English Renewal Alerts for Expiring/Expired Notices */}
                {expiringNotices.length > 0 && (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-200">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>
                        {expiringNotices.length} notice
                        {expiringNotices.length === 1 ? ' needs' : 's need'}{' '}
                        renewal to stay visible on the public Bulletin Board
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {expiringNotices.slice(0, 4).map((n) => {
                        const days =
                          getDaysRemaining(n.paid_until, nowMs) ??
                          getDaysRemaining(n.expires_at, nowMs) ??
                          0;
                        return (
                          <div
                            key={n.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="font-bold text-[var(--ps-text)]">
                                {n.title}
                              </span>{' '}
                              <span className="text-[11px] text-[var(--ps-text-muted)]">
                                ({days <= 0 ? 'Expired — hidden publicly' : `Expires in ${days}d`})
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setPayPerRenewTarget({
                                  id: n.id,
                                  title: n.title,
                                  hasYouTube: Boolean(n.youtube_video_id),
                                })
                              }
                              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                            >
                              <CreditCard className="h-3.5 w-3.5" />
                              <span>Renew 1-Tap</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Advertiser Subscription Plans Grid */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[var(--ps-text)]">
                      Advertiser Subscription Plans &amp; Add-Ons
                    </h3>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      Subscribe via UPI or activate a one-time free trial to unlock monthly bulletin quotas and YouTube video notices.
                    </p>
                  </div>
                </div>

                {availablePlans.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
                    Compare all available plans on the{' '}
                    <Link
                      href="/pricing?role=advertiser"
                      className="font-bold text-[var(--ps-accent)] underline"
                    >
                      Pricing Matrix
                    </Link>
                    .
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {availablePlans.map((plan) => {
                      const isCurrent = activeSub.plan_id === plan.id;
                      const isVip = plan.target_scope === 'selected_users';
                      return (
                        <div
                          key={plan.id}
                          className={`flex flex-col justify-between rounded-2xl border p-4 space-y-3 ${
                            isCurrent
                              ? 'border-emerald-500/45 bg-emerald-500/5'
                              : isVip
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent-soft)]/30'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                          }`}
                        >
                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <h4 className="text-sm font-extrabold text-[var(--ps-text)]">
                                    {plan.title}
                                  </h4>
                                  {plan.is_addon && (
                                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                                      Stackable Add-On
                                    </span>
                                  )}
                                  {isCurrent && (
                                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                      Current Plan
                                    </span>
                                  )}
                                </div>
                                <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                                  {plan.tagline}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="text-base font-extrabold tabular-nums text-[var(--ps-text)]">
                                  ₹{plan.price_inr.toLocaleString('en-IN')}
                                </div>
                                <div className="text-[10px] text-[var(--ps-text-muted)]">
                                  / {plan.duration_days} days
                                </div>
                              </div>
                            </div>

                            <ul className="space-y-1 text-[11px] text-[var(--ps-text-muted)]">
                              <li className="flex items-center gap-1.5">
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                                <span>
                                  {plan.monthly_bulletin_posts} monthly notices (
                                  {plan.max_active_bulletins} active at once)
                                </span>
                              </li>
                              <li className="flex items-center gap-1.5">
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                                <span>
                                  Up to {plan.max_images_per_post} photos/notice
                                  {plan.allow_youtube
                                    ? ' + YouTube Video Embeds'
                                    : ''}
                                </span>
                              </li>
                              {plan.auto_verify_bulletins && (
                                <li className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                                  <span>Auto-Verified Publisher Badge</span>
                                </li>
                              )}
                            </ul>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {isTrialEligible &&
                              plan.trial_days > 0 &&
                              !plan.is_addon &&
                              !isCurrent && (
                                <button
                                  type="button"
                                  disabled={startingTrialPlanId === plan.id}
                                  onClick={() => void handleStartFreeTrial(plan)}
                                  className="flex-1 inline-flex h-9 items-center justify-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 cursor-pointer"
                                >
                                  <Sparkles className="h-3.5 w-3.5" />
                                  <span>
                                    {startingTrialPlanId === plan.id
                                      ? 'Activating…'
                                      : `${plan.trial_days}d Free Trial`}
                                  </span>
                                </button>
                              )}
                            <button
                              type="button"
                              disabled={creatingIntentPlanId === plan.id}
                              onClick={() => void handleSubscribePlan(plan)}
                              className="flex-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 disabled:opacity-50 cursor-pointer"
                            >
                              <CreditCard className="h-3.5 w-3.5" />
                              <span>
                                {creatingIntentPlanId === plan.id
                                  ? 'Preparing…'
                                  : isCurrent
                                    ? 'Renew Plan'
                                    : 'Subscribe via UPI'}
                              </span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Pay-Per Bulletin Pass Wallet & History */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Ticket className="h-4 w-4 text-emerald-500" />
                    <h3 className="text-sm font-bold text-[var(--ps-text)]">
                      Single Bulletin Post Passes ({availablePassCount}{' '}
                      available)
                    </h3>
                  </div>
                </div>

                {passHistory.length === 0 ? (
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    No single-post passes recorded yet. Whenever your monthly plan quota is full or you are on the Default Free Tier, you can publish any notice directly with a Pay-Per pass.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {passHistory.map((p) => {
                      const isAvailable =
                        p.status === 'available' && !p.used_bulletin_id;
                      return (
                        <div
                          key={p.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-[var(--ps-text)] truncate">
                              {isAvailable
                                ? 'Unused Single Bulletin Pass'
                                : p.bulletin_title || 'Used on Bulletin Notice'}
                            </div>
                            <div className="text-[11px] text-[var(--ps-text-muted)]">
                              Issued{' '}
                              {new Date(p.created_at).toLocaleDateString(
                                'en-IN',
                                {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                }
                              )}
                            </div>
                          </div>
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                              isAvailable
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {isAvailable ? 'Ready to Use' : 'Used'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Pay-Per Checkout Modal for 1-Tap Notice Renewal */}
      {payPerRenewTarget && (
        <PayPerCheckoutModal
          open={Boolean(payPerRenewTarget)}
          onClose={() => setPayPerRenewTarget(null)}
          moduleKey="bulletin_post"
          targetTable="bulletins"
          targetId={payPerRenewTarget.id}
          targetTitle={payPerRenewTarget.title}
          initialAddonIds={
            payPerRenewTarget.hasYouTube ? ['video_boost'] : []
          }
          onSuccess={() => {
            setPayPerRenewTarget(null);
            void loadAdvertiserConsole();
          }}
        />
      )}

      {/* Universal UPI Payment Modal for Plan Subscriptions */}
      {paymentIntent && (
        <UniversalPaymentModal
          open={Boolean(paymentIntent)}
          intent={paymentIntent}
          upiId={paymentUpiDetails.upiId}
          upiPayeeName={paymentUpiDetails.upiPayeeName}
          title="Advertiser Subscription Checkout"
          onClose={() => setPaymentIntent(null)}
          onSubmitted={() => {
            setPaymentIntent(null);
            void loadAdvertiserConsole();
          }}
        />
      )}

      {confirmDialog}
    </div>
  );
}

export default AdvertiserWorkspace;
