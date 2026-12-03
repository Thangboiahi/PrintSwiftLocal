'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  BadgePercent,
  CalendarDays,
  Check,
  CheckCircle2,
  Crown,
  Gift,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Loader2,
  Megaphone,
  Minus,
  Package,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import { ScrollableTabRail } from '@/components/ui/ScrollableTabRail';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import {
  normalizePlanEntitlements,
  SUBSCRIPTION_ROLE_OPTIONS,
  type PlanEntitlements,
} from '@/lib/subscriptions/entitlements';
import { useAuth } from '@/lib/auth';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import type { PaymentIntentRecord } from '@/lib/payments/types';

const UniversalPaymentModal = dynamic(
  () =>
    import('@/components/payments/UniversalPaymentModal').then(
      (m) => m.UniversalPaymentModal
    ),
  { ssr: false }
);

export type PricingBillingCycle = 'monthly' | 'quarterly' | 'yearly';

export interface PublicPlanPriceTier {
  id: string;
  plan_id: string;
  billing_cycle?: string | null;
  duration_label: string;
  duration_days: number;
  price_inr: number;
  compare_at_inr: number | null;
  is_default: boolean;
  is_active: boolean;
}

export interface PublicComparisonPlan {
  id: string;
  slug: string;
  name: string;
  title: string;
  info: string;
  price_inr: number;
  duration_days: number;
  is_default_free: boolean;
  is_featured: boolean;
  is_public_comparison: boolean;
  target_scope: string;
  trial_days: number;
  monthly_bulletin_posts: number;
  can_post_bulletin: boolean;
  can_accept_bookings: boolean;
  can_use_seat_builder: boolean;
  max_bookable_resources: number;
  max_gallery_photos: number;
  max_360_views: number;
  can_use_pos: boolean;
  applicable_roles: string[];
  applicable_categories: string[];
  sort_order: number;
  entitlements: PlanEntitlements;
  prices: PublicPlanPriceTier[];
}

export interface PricingComparisonClientProps {
  initialPlans?: PublicComparisonPlan[];
  initialPlanSlug?: string | null;
  initialBillingCycle?: PricingBillingCycle;
}

function isRetiredStandaloneBulletinPlan(slug: string, name: string): boolean {
  const s = slug.toLowerCase();
  const n = name.toLowerCase();
  return (
    s.startsWith('bulletin-') ||
    s.startsWith('bulletin_') ||
    s === 'bulletin' ||
    n.includes('bulletin subscription') ||
    n.includes('bulletin-only')
  );
}

export function normalizePublicComparisonPlans(
  rawPlans: Array<Record<string, unknown>>,
  rawPrices: Array<Record<string, unknown>>
): PublicComparisonPlan[] {
  const pricesByPlan = new Map<string, PublicPlanPriceTier[]>();
  for (const row of rawPrices) {
    if (row.is_active === false) continue;
    const planId = String(row.plan_id || '');
    if (!planId) continue;
    const list = pricesByPlan.get(planId) || [];
    list.push({
      id: String(row.id || `${planId}-${list.length}`),
      plan_id: planId,
      billing_cycle:
        typeof row.billing_cycle === 'string' ? row.billing_cycle : null,
      duration_label: String(row.duration_label || 'Monthly'),
      duration_days: Math.max(1, Number(row.duration_days || 30)),
      price_inr: Math.max(0, Number(row.price_inr || 0)),
      compare_at_inr:
        row.compare_at_inr != null ? Number(row.compare_at_inr) : null,
      is_default: Boolean(row.is_default),
      is_active: row.is_active !== false,
    });
    pricesByPlan.set(planId, list);
  }

  return rawPlans
    .filter((row) => {
      if (row.is_active === false || row.is_archived === true) return false;
      const scope = String(row.target_scope || 'public');
      if (scope !== 'public') return false;
      if (row.is_public_comparison === false) return false;
      const slug = String(row.slug || '');
      const name = String(row.name || row.title || '');
      if (isRetiredStandaloneBulletinPlan(slug, name)) return false;
      return true;
    })
    .map((row) => {
      const id = String(row.id || '');
      const ent = normalizePlanEntitlements(row.entitlements);
      const rawBulletinQuota = Math.max(
        0,
        Number(
          row.monthly_bulletin_posts ??
            row.max_monthly_posts ??
            ent.bulletins.limit ??
            0
        )
      );
      const canPostBulletin =
        typeof row.can_post_bulletin === 'boolean'
          ? row.can_post_bulletin
          : ent.bulletins.enabled || rawBulletinQuota > 0;
      const bulletinQuota = canPostBulletin ? rawBulletinQuota : 0;
      const canAcceptBookings =
        typeof row.can_accept_bookings === 'boolean'
          ? row.can_accept_bookings
          : Boolean(ent.bookings.enabled);
      const canUseSeatBuilder = Boolean(row.can_use_seat_builder);
      const maxBookableResources = Math.max(
        0,
        Number(
          row.max_bookable_resources ??
            ent.bookings.limit ??
            (canAcceptBookings ? 3 : 0)
        )
      );
      const galleryCap = Math.max(
        1,
        Number(row.max_gallery_photos ?? ent.max_gallery_photos ?? 8)
      );
      const views360Cap = Math.max(
        0,
        Number(row.max_360_views ?? ent.max_360_views ?? 1)
      );
      const tierList = pricesByPlan.get(id) || [];
      const fallbackTier: PublicPlanPriceTier = {
        id: `fallback-${id}`,
        plan_id: id,
        billing_cycle: 'monthly',
        duration_label: 'Monthly',
        duration_days: Math.max(1, Number(row.duration_days || 30)),
        price_inr: Math.max(0, Number(row.price_inr || 0)),
        compare_at_inr: null,
        is_default: true,
        is_active: true,
      };

      return {
        id,
        slug: String(row.slug || ''),
        name: String(row.name || row.title || 'Plan'),
        title: String(row.title || row.name || 'Plan'),
        info: String(
          row.info ||
            row.tagline ||
            'All-in-one local business, marketplace & community bulletin plan.'
        ),
        price_inr: Math.max(0, Number(row.price_inr || 0)),
        duration_days: Math.max(1, Number(row.duration_days || 30)),
        is_default_free: Boolean(row.is_default_free),
        is_featured: Boolean(row.is_featured),
        is_public_comparison: row.is_public_comparison !== false,
        target_scope: 'public',
        trial_days: Math.max(0, Number(row.trial_days || 0)),
        monthly_bulletin_posts: bulletinQuota,
        can_post_bulletin: canPostBulletin,
        can_accept_bookings: canAcceptBookings,
        can_use_seat_builder: canUseSeatBuilder,
        max_bookable_resources: maxBookableResources,
        max_gallery_photos: galleryCap,
        max_360_views: views360Cap,
        can_use_pos:
          typeof row.can_use_pos === 'boolean'
            ? row.can_use_pos
            : typeof ent.can_use_pos === 'boolean'
              ? ent.can_use_pos
              : !Boolean(row.is_default_free) && Number(row.price_inr || 0) > 0,
        applicable_roles: Array.isArray(row.applicable_roles)
          ? (row.applicable_roles as string[])
          : ['owner'],
        applicable_categories: Array.isArray(row.applicable_categories)
          ? (row.applicable_categories as string[])
          : ['*'],
        sort_order: Number(row.sort_order ?? row.display_order ?? 100),
        entitlements: {
          ...ent,
          max_gallery_photos: galleryCap,
          max_360_views: views360Cap,
          can_use_pos:
            typeof row.can_use_pos === 'boolean'
              ? row.can_use_pos
              : ent.can_use_pos,
          bookings: {
            enabled: canAcceptBookings,
            limit: canAcceptBookings ? maxBookableResources : 0,
          },
          bulletins: {
            enabled: canPostBulletin && (ent.bulletins.enabled || bulletinQuota > 0),
            limit: !canPostBulletin
              ? 0
              : ent.bulletins.limit === null
                ? null
                : bulletinQuota,
          },
        },
        prices: tierList.length > 0 ? tierList : [fallbackTier],
      };
    })
    .sort((a, b) => {
      if (a.is_default_free !== b.is_default_free) {
        return a.is_default_free ? -1 : 1;
      }
      if (a.sort_order !== b.sort_order) {
        return a.sort_order - b.sort_order;
      }
      return a.price_inr - b.price_inr;
    });
}

function resolvePriceForCycle(
  plan: PublicComparisonPlan,
  cycle: PricingBillingCycle
): {
  priceInr: number;
  monthlyEquivalentInr: number;
  durationLabel: string;
  durationDays: number;
  savingsPercent: number;
} {
  if (plan.is_default_free) {
    return {
      priceInr: 0,
      monthlyEquivalentInr: 0,
      durationLabel: 'Forever',
      durationDays: 3650,
      savingsPercent: 0,
    };
  }

  const monthlyTier =
    plan.prices.find(
      (p) =>
        p.billing_cycle === 'monthly' ||
        /month/i.test(p.duration_label) ||
        (p.duration_days >= 25 && p.duration_days <= 35)
    ) ||
    plan.prices.find((p) => p.is_default) ||
    plan.prices[0];

  const baseMonthlyPrice = Math.max(
    0,
    Number(monthlyTier?.price_inr ?? plan.price_inr ?? 0)
  );

  if (cycle === 'monthly') {
    return {
      priceInr: baseMonthlyPrice,
      monthlyEquivalentInr: baseMonthlyPrice,
      durationLabel: 'per month',
      durationDays: 30,
      savingsPercent: 0,
    };
  }

  if (cycle === 'quarterly') {
    const qTier = plan.prices.find(
      (p) =>
        p.billing_cycle === 'quarterly' ||
        /quarter/i.test(p.duration_label) ||
        (p.duration_days >= 80 && p.duration_days <= 100)
    );
    const full3Months = baseMonthlyPrice * 3;
    const priceInr = qTier
      ? qTier.price_inr
      : Math.round(baseMonthlyPrice * 3 * 0.9);
    const savings =
      full3Months > 0
        ? Math.max(0, Math.round(((full3Months - priceInr) / full3Months) * 100))
        : 0;
    return {
      priceInr,
      monthlyEquivalentInr: Math.round(priceInr / 3),
      durationLabel: 'per quarter (90d)',
      durationDays: 90,
      savingsPercent: savings,
    };
  }

  const yTier = plan.prices.find(
    (p) =>
      p.billing_cycle === 'yearly' ||
      /annual|year/i.test(p.duration_label) ||
      p.duration_days >= 350
  );
  const full12Months = baseMonthlyPrice * 12;
  const priceInr = yTier
    ? yTier.price_inr
    : Math.round(baseMonthlyPrice * 12 * 0.8);
  const savings =
    full12Months > 0
      ? Math.max(
          0,
          Math.round(((full12Months - priceInr) / full12Months) * 100)
        )
      : 0;
  return {
    priceInr,
    monthlyEquivalentInr: Math.round(priceInr / 12),
    durationLabel: 'per year (365d)',
    durationDays: 365,
    savingsPercent: savings,
  };
}

export function PricingComparisonClient({
  initialPlans = [],
  initialPlanSlug = null,
  initialBillingCycle,
}: PricingComparisonClientProps) {
  const { user, role } = useAuth();
  const router = useRouter();
  const setNotice = useToastNotice();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [plans, setPlans] = useState<PublicComparisonPlan[]>(initialPlans);
  const [isLoading, setIsLoading] = useState(initialPlans.length === 0);
  const [billingCycle, setBillingCycle] =
    useState<PricingBillingCycle>(initialBillingCycle || 'monthly');
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<string>('all');
  const [isTrialEligible, setIsTrialEligible] = useState<boolean>(false);
  const [startingTrialPlanId, setStartingTrialPlanId] = useState<string | null>(
    null
  );
  const [checkingOutPlanId, setCheckingOutPlanId] = useState<string | null>(
    null
  );
  const [paymentIntent, setPaymentIntent] =
    useState<PaymentIntentRecord | null>(null);
  const [paymentModalMeta, setPaymentModalMeta] = useState<{
    title: string;
    subtitle: string;
    upiId?: string;
    upiPayeeName?: string;
  } | null>(null);

  const canOpenOwnerPlansDesk =
    role === 'owner' || role === 'admin' || role === 'super_admin';

  useEffect(() => {
    if (!user?.id || !isSupabaseConfigured()) {
      setIsTrialEligible(false);
      return;
    }
    let active = true;
    supabase
      .from('profiles')
      .select('trial_used_at')
      .eq('id', user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!active) return;
        setIsTrialEligible(!data?.trial_used_at);
      });
    return () => {
      active = false;
    };
  }, [user?.id]);

  const fetchLivePlans = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const [plansRes, pricesRes] = await Promise.all([
        supabase
          .from('subscription_plans')
          .select(
            'id, slug, name, title, info, tagline, price_inr, duration_days, is_active, is_default_free, is_archived, is_featured, is_public_comparison, target_scope, trial_days, monthly_bulletin_posts, max_monthly_posts, can_post_bulletin, can_accept_bookings, can_use_seat_builder, max_bookable_resources, max_gallery_photos, max_360_views, can_use_pos, applicable_roles, applicable_categories, sort_order, display_order, entitlements'
          )
          .eq('is_active', true)
          .order('sort_order', { ascending: true }),
        supabase
          .from('subscription_plan_prices')
          .select('*')
          .eq('is_active', true)
          .order('sort_order', { ascending: true }),
      ]);

      let planRows = (plansRes.data || []) as Array<Record<string, unknown>>;
      if (plansRes.error) {
        const fallbackRes = await supabase
          .from('subscription_plans')
          .select(
            'id, slug, name, title, info, tagline, price_inr, duration_days, is_active, is_default_free, is_archived, target_scope, trial_days, max_monthly_posts, can_use_pos, applicable_roles, applicable_categories, sort_order, display_order, entitlements'
          )
          .eq('is_active', true)
          .order('sort_order', { ascending: true });
        planRows = (fallbackRes.data || []) as Array<Record<string, unknown>>;
      }

      const priceRows = (pricesRes.data || []) as Array<
        Record<string, unknown>
      >;
      setPlans(normalizePublicComparisonPlans(planRows, priceRows));
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to load public subscription plans.',
      });
    } finally {
      setIsLoading(false);
    }
  }, [setNotice]);

  const handleStartFreeTrial = async (plan: PublicComparisonPlan) => {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/pricing?plan=${plan.slug}`)}`);
      return;
    }
    const accepted = await confirm({
      title: `Start ${plan.trial_days}-Day Free Trial on "${plan.title}"?`,
      description: `Unlock all "${plan.title}" quotas immediately for ${plan.trial_days} days at ₹0. Each account gets one free trial.`,
      caution:
        'When the trial ends, your listings and items remain intact on the Default Free Tier until you renew.',
      confirmLabel: `Activate ${plan.trial_days}-Day Trial`,
      cancelLabel: 'Not Now',
      variant: 'info',
    });
    if (!accepted) return;

    setStartingTrialPlanId(plan.id);
    try {
      const { error } = await supabase.rpc('start_plan_trial', {
        p_plan_id: plan.id,
      });
      if (error) {
        throw new Error(error.message);
      }
      setIsTrialEligible(false);
      setNotice({
        type: 'success',
        text: `Activated ${plan.trial_days}-day free trial for "${plan.title}"!`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to start free trial right now.',
      });
    } finally {
      setStartingTrialPlanId(null);
    }
  };

  const handleSubscribeCheckout = async (plan: PublicComparisonPlan) => {
    if (!user) {
      router.push(
        `/login?next=${encodeURIComponent(`/pricing?plan=${plan.slug}&cycle=${billingCycle}`)}`
      );
      return;
    }
    if (plan.is_default_free) {
      router.push(
        canOpenOwnerPlansDesk
          ? '/workspace/owner?tab=plans_trials'
          : '/onboarding?track=business'
      );
      return;
    }

    const cycleMeta = resolvePriceForCycle(plan, billingCycle);
    setCheckingOutPlanId(plan.id);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) {
        router.push(`/login?next=${encodeURIComponent('/pricing')}`);
        return;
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
          billingCycle,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        intent?: PaymentIntentRecord;
        upi_id?: string;
        upi_payee_name?: string;
        error?: string;
      };

      if (!res.ok || !json.intent) {
        throw new Error(
          json.error || 'Unable to start subscription checkout right now.'
        );
      }

      setPaymentModalMeta({
        title: `${plan.title} (${billingCycle})`,
        subtitle: `₹${cycleMeta.priceInr.toLocaleString('en-IN')} · ${cycleMeta.durationDays} days`,
        upiId: json.upi_id,
        upiPayeeName: json.upi_payee_name,
      });
      setPaymentIntent(json.intent);
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to start subscription checkout right now.',
      });
    } finally {
      setCheckingOutPlanId(null);
    }
  };

  useEffect(() => {
    if (initialPlans.length > 0) return;
    void fetchLivePlans();
  }, [initialPlans.length, fetchLivePlans]);

  const roleFilterTabs = useMemo(
    () => [
      { id: 'all', label: 'All Unified Plans' },
      ...SUBSCRIPTION_ROLE_OPTIONS.map((r) => ({
        id: r.id,
        label: r.label,
      })),
    ],
    []
  );

  const filteredPlans = useMemo(() => {
    if (selectedRoleFilter === 'all') return plans;
    return plans.filter(
      (p) =>
        p.is_default_free ||
        p.applicable_roles.includes('*') ||
        p.applicable_roles.includes(selectedRoleFilter)
    );
  }, [plans, selectedRoleFilter]);

  const maxSavingsByCycle = useMemo(() => {
    let maxQuarterly = 10;
    let maxYearly = 20;
    for (const p of plans) {
      if (p.is_default_free) continue;
      const q = resolvePriceForCycle(p, 'quarterly');
      const y = resolvePriceForCycle(p, 'yearly');
      if (q.savingsPercent > maxQuarterly) maxQuarterly = q.savingsPercent;
      if (y.savingsPercent > maxYearly) maxYearly = y.savingsPercent;
    }
    return { quarterly: maxQuarterly, yearly: maxYearly };
  }, [plans]);

  return (
    <div
      data-testid="public-pricing-comparison-page"
      className="mx-auto w-full max-w-6xl px-4 sm:px-6 py-6 sm:py-10 space-y-8 bg-[var(--ps-bg)] text-[var(--ps-text)]"
    >
      {/* Hero Header + Billing Cycle Toggle */}
      <section className="rounded-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 sm:p-8 shadow-2xs space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)] px-3 py-1 text-xs font-extrabold text-[var(--ps-accent)]">
              <Crown className="h-3.5 w-3.5" />
              <span>Unified Business, Shop &amp; Food &amp; Bulletin Plans</span>
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--ps-text)]">
              Simple, Transparent Pricing for Local Growth
            </h1>
            <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] leading-relaxed">
              Every plan powers your verified business storefronts,{' '}
              <strong>Shop &amp; Food</strong> catalogues (active items plus extra saved drafts), photo galleries &amp; 360° views, and monthly{' '}
              <strong>Community Bulletin</strong> posts — with zero hidden commissions.
            </p>
          </div>

          {/* Billing Cycle Toggle */}
          <div
            data-testid="pricing-billing-cycle-toggle"
            className="inline-flex flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1.5 self-start lg:self-auto"
          >
            {(
              [
                { id: 'monthly', label: 'Monthly', badge: null },
                {
                  id: 'quarterly',
                  label: 'Quarterly',
                  badge: `Save up to ${maxSavingsByCycle.quarterly}%`,
                },
                {
                  id: 'yearly',
                  label: 'Yearly',
                  badge: `Save up to ${maxSavingsByCycle.yearly}%`,
                },
              ] as const
            ).map((opt) => {
              const active = billingCycle === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`pricing-cycle-${opt.id}`}
                  onClick={() => setBillingCycle(opt.id)}
                  className={`min-h-[44px] rounded-xl px-3.5 py-2 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <span>{opt.label}</span>
                  {opt.badge && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                        active
                          ? 'bg-black/20 text-[var(--ps-accent-fg)]'
                          : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {opt.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Role / Category Filter Rail */}
        <div className="pt-2 border-t border-[var(--ps-border)]/70 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <ScrollableTabRail
              ariaLabel="Filter subscription plans by partner role"
              items={roleFilterTabs}
              activeId={selectedRoleFilter}
              onSelect={(id) => setSelectedRoleFilter(id)}
              variant="subtle"
            />
          </div>
          <button
            type="button"
            onClick={() => void fetchLivePlans()}
            disabled={isLoading}
            aria-label="Refresh public pricing plans"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
          >
            <RefreshCw
              className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`}
            />
          </button>
        </div>
      </section>

      {/* Plan Cards Grid */}
      {isLoading ? (
        <div
          data-testid="pricing-plans-skeleton"
          className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
        >
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-96 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 dd-shimmer"
            />
          ))}
        </div>
      ) : filteredPlans.length === 0 ? (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
          <p className="text-sm font-bold text-[var(--ps-text)]">
            No public comparison plans match this role filter.
          </p>
          <button
            type="button"
            onClick={() => setSelectedRoleFilter('all')}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
          >
            Show All Plans
          </button>
        </div>
      ) : (
        <section
          data-testid="pricing-plan-cards-grid"
          className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
        >
          {filteredPlans.map((plan) => {
            const cycleMeta = resolvePriceForCycle(plan, billingCycle);
            const liveItems = plan.entitlements.max_marketplace_items;
            const vaultItems =
              liveItems === null ? null : Math.max(0, liveItems * 2);
            const staffSeats = plan.entitlements.staffing.enabled
              ? plan.entitlements.staffing.max_staff ??
                plan.entitlements.staffing.limit ??
                null
              : 0;
            const isHighlightedFromUrl =
              Boolean(initialPlanSlug) &&
              plan.slug.toLowerCase() === initialPlanSlug?.toLowerCase();

            return (
              <div
                key={plan.id}
                data-testid={`pricing-card-${plan.slug}`}
                className={`relative flex flex-col justify-between rounded-2xl border p-5 sm:p-6 transition-all ${
                  isHighlightedFromUrl
                    ? 'border-2 border-[var(--ps-accent)] bg-[var(--ps-surface)] ring-2 ring-[var(--ps-accent)]/25 shadow-md'
                    : plan.is_featured
                      ? 'border-2 border-[var(--ps-accent)] bg-[var(--ps-surface)] shadow-md'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xs'
                }`}
              >
                {plan.is_featured && (
                  <div className="absolute -top-3 right-4 inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)] px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent-fg)] shadow-xs">
                    <Star className="h-3 w-3 fill-current" />
                    <span>Most Popular</span>
                  </div>
                )}

                <div className="space-y-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-extrabold text-[var(--ps-text)]">
                        {plan.title}
                      </h2>
                      {plan.is_default_free && (
                        <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-emerald-700 dark:text-emerald-300">
                          Baseline Free
                        </span>
                      )}
                      {plan.trial_days > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-extrabold text-amber-700 dark:text-amber-300">
                          <Gift className="h-3 w-3" />
                          <span>{plan.trial_days}d Free Trial</span>
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[var(--ps-text-muted)] line-clamp-2">
                      {plan.info}
                    </p>
                  </div>

                  {/* Price Block */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex items-baseline gap-1.5">
                        <span className="font-mono text-2xl sm:text-3xl font-extrabold tabular-nums text-[var(--ps-text)]">
                          ₹{cycleMeta.priceInr.toLocaleString('en-IN')}
                        </span>
                        <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                          {cycleMeta.durationLabel}
                        </span>
                      </div>
                      {cycleMeta.savingsPercent > 0 && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                          Save {cycleMeta.savingsPercent}%
                        </span>
                      )}
                    </div>
                    {!plan.is_default_free && billingCycle !== 'monthly' && (
                      <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                        Equivalent to{' '}
                        <strong className="text-[var(--ps-text)]">
                          ₹{cycleMeta.monthlyEquivalentInr.toLocaleString('en-IN')}/mo
                        </strong>{' '}
                        billed {billingCycle}
                      </p>
                    )}
                  </div>

                  {/* Key Quota Highlights */}
                  <ul className="space-y-2.5 text-xs text-[var(--ps-text)]">
                    <li className="flex items-center gap-2">
                      <Store className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                      <span>
                        <strong>
                          {plan.entitlements.max_listings === null
                            ? 'Unlimited'
                            : plan.entitlements.max_listings}
                        </strong>{' '}
                        Verified Storefront Listing
                        {plan.entitlements.max_listings === 1 ? '' : 's'}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Package className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                      <span>
                        <strong>
                          {liveItems === null ? 'Unlimited' : `${liveItems} Active`}
                        </strong>{' '}
                        {vaultItems === null
                          ? 'Shop & Food Items'
                          : `(+ ${vaultItems} saved drafts) Shop & Food Items`}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Megaphone className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                      <span>
                        {!plan.can_post_bulletin ? (
                          <span>Pay-Per Bulletin Passes only</span>
                        ) : (
                          <>
                            <strong>
                              {plan.entitlements.bulletins.limit === null
                                ? 'Unlimited'
                                : plan.monthly_bulletin_posts}
                            </strong>{' '}
                            Community Bulletin Posts / month
                          </>
                        )}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <CalendarDays className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                      <span>
                        {plan.can_accept_bookings ? (
                          <>
                            Up to{' '}
                            <strong>{plan.max_bookable_resources || 1}</strong>{' '}
                            Bookable Units
                            {plan.can_use_seat_builder
                              ? ' + Visual Seat Builder'
                              : ''}
                          </>
                        ) : (
                          'Bookings Desk Upgrade Required'
                        )}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <ImageIcon className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                      <span>
                        Up to <strong>{plan.max_gallery_photos}</strong> Gallery Photos &amp;{' '}
                        <strong>{plan.max_360_views}</strong> 360° Views / listing
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Users className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                      <span>
                        <strong>
                          {staffSeats === null
                            ? 'Unlimited'
                            : staffSeats === 0
                              ? '0 (Solo Owner)'
                              : `${staffSeats} Staff Seat${staffSeats === 1 ? '' : 's'}`}
                        </strong>{' '}
                        with Role Permissions
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Wallet className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                      <span>
                        {plan.entitlements.online_payment.enabled
                          ? 'Protected Online UPI Checkout Enabled'
                          : 'Walk-In / Direct Storefront Enquiries'}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Truck className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                      <span>
                        {plan.entitlements.pnd_dispatch.enabled
                          ? '1-Click Pick N Drop Delivery Dispatch'
                          : 'Self-Delivery / Customer Pickup'}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Receipt className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                      <span>
                        {plan.can_use_pos
                          ? 'POS Billing Counter & 80mm Thermal Receipts'
                          : 'POS Counter Requires Paid Upgrade'}
                      </span>
                    </li>
                  </ul>
                </div>

                <div className="pt-5 mt-5 border-t border-[var(--ps-border)]/70 space-y-2">
                  {!plan.is_default_free &&
                    plan.trial_days > 0 &&
                    (!user || isTrialEligible) && (
                      <button
                        type="button"
                        disabled={startingTrialPlanId === plan.id}
                        onClick={() => void handleStartFreeTrial(plan)}
                        data-testid={`pricing-card-trial-${plan.slug}`}
                        className="min-h-[44px] w-full rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-extrabold text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        {startingTrialPlanId === plan.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Gift className="h-3.5 w-3.5" />
                        )}
                        <span>Start {plan.trial_days}-Day Free Trial</span>
                      </button>
                    )}

                  <button
                    type="button"
                    disabled={checkingOutPlanId === plan.id}
                    onClick={() => void handleSubscribeCheckout(plan)}
                    data-testid={`pricing-card-cta-${plan.slug}`}
                    className={`min-h-[44px] w-full rounded-xl px-4 py-2.5 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-60 ${
                      plan.is_featured || isHighlightedFromUrl
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95'
                        : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)]'
                    }`}
                  >
                    {checkingOutPlanId === plan.id && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    <span>
                      {plan.is_default_free
                        ? user
                          ? canOpenOwnerPlansDesk
                            ? 'Open Owner Plan Desk'
                            : 'Included in Your Account'
                          : 'Get Started Free'
                        : `Subscribe ₹${cycleMeta.priceInr.toLocaleString('en-IN')}`}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>

                  {user && canOpenOwnerPlansDesk && !plan.is_default_free && (
                    <Link
                      href={`/workspace/owner?tab=plans_trials&plan=${encodeURIComponent(
                        plan.slug
                      )}&cycle=${encodeURIComponent(billingCycle)}`}
                      className="block text-center text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-accent)]"
                    >
                      Manage quotas in Owner Desk →
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Full Feature Comparison Matrix Table */}
      {!isLoading && filteredPlans.length > 0 && (
        <section
          data-testid="pricing-comparison-matrix"
          className="rounded-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden shadow-2xs"
        >
          <div className="px-5 py-4 border-b border-[var(--ps-border)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-[var(--ps-accent)]" />
              <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
                Side-by-Side Feature Comparison Matrix
              </h2>
            </div>
            <span className="text-xs text-[var(--ps-text-muted)]">
              Includes Storefronts, Active &amp; Draft Items, Photos &amp; 360° Views, and Monthly Bulletins
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60">
                  <th className="py-3.5 px-4 font-extrabold text-[var(--ps-text)] w-56">
                    Feature / Entitlement
                  </th>
                  {filteredPlans.map((plan) => {
                    const cycleMeta = resolvePriceForCycle(plan, billingCycle);
                    return (
                      <th
                        key={plan.id}
                        className="py-3.5 px-4 font-extrabold text-[var(--ps-text)]"
                      >
                        <div className="flex items-center gap-1.5">
                          <span>{plan.title}</span>
                          {plan.is_featured && (
                            <Star className="h-3.5 w-3.5 text-[var(--ps-accent)] fill-current" />
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] font-bold text-[var(--ps-accent)]">
                          ₹{cycleMeta.priceInr.toLocaleString('en-IN')}{' '}
                          <span className="font-sans font-normal text-[var(--ps-text-muted)]">
                            {cycleMeta.durationLabel}
                          </span>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ps-border)]/70">
                <tr>
                  <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                    Max Storefront Listings
                  </td>
                  {filteredPlans.map((p) => (
                    <td key={p.id} className="py-3 px-4 font-mono font-bold">
                      {p.entitlements.max_listings === null
                        ? 'Unlimited'
                        : p.entitlements.max_listings}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                    Shop &amp; Food Items (Active / Saved Drafts)
                  </td>
                  {filteredPlans.map((p) => {
                    const live = p.entitlements.max_marketplace_items;
                    const savedDrafts = live === null ? null : live * 2;
                    return (
                      <td key={p.id} className="py-3 px-4 font-mono font-bold">
                        {live === null
                          ? 'Unlimited Active / Drafts'
                          : `${live} Active / ${savedDrafts} Drafts`}
                      </td>
                    );
                  })}
                </tr>
                <tr>
                  <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                    Monthly Community Bulletin Shares
                  </td>
                  {filteredPlans.map((p) => (
                    <td key={p.id} className="py-3 px-4 font-mono font-bold">
                      {!p.can_post_bulletin
                        ? 'Pay-Per Only'
                        : p.entitlements.bulletins.limit === null
                          ? 'Unlimited / mo'
                          : `${p.monthly_bulletin_posts} posts / mo`}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                    Bookings &amp; Visual Seat Matrix
                  </td>
                  {filteredPlans.map((p) => (
                    <td key={p.id} className="py-3 px-4">
                      {p.can_accept_bookings ? (
                        <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-4 w-4 shrink-0" />
                          <span>
                            {p.max_bookable_resources || 1} Units
                            {p.can_use_seat_builder ? ' + Seat Map' : ''}
                          </span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[var(--ps-text-muted)]">
                          <Minus className="h-4 w-4" />
                          <span>Upgrade Required</span>
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                    Gallery Photos &amp; 360° Media Caps
                  </td>
                  {filteredPlans.map((p) => (
                    <td key={p.id} className="py-3 px-4 font-mono">
                      {p.max_gallery_photos} photos · {p.max_360_views} 360°
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                    Team &amp; Staff Seats
                  </td>
                  {filteredPlans.map((p) => {
                    const seats = p.entitlements.staffing.enabled
                      ? p.entitlements.staffing.max_staff ??
                        p.entitlements.staffing.limit ??
                        null
                      : 0;
                    return (
                      <td key={p.id} className="py-3 px-4 font-mono">
                        {seats === null
                          ? 'Unlimited'
                          : seats === 0
                            ? 'Solo Owner'
                            : `${seats} Seats`}
                      </td>
                    );
                  })}
                </tr>
                <tr>
                  <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                    Protected Online UPI Checkout
                  </td>
                  {filteredPlans.map((p) => (
                    <td key={p.id} className="py-3 px-4">
                      {p.entitlements.online_payment.enabled ? (
                        <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-4 w-4" />
                          <span>Included</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[var(--ps-text-muted)]">
                          <Minus className="h-4 w-4" />
                          <span>Direct Enquiry</span>
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                    1-Click Pick N Drop Delivery Dispatch
                  </td>
                  {filteredPlans.map((p) => (
                    <td key={p.id} className="py-3 px-4">
                      {p.entitlements.pnd_dispatch.enabled ? (
                        <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-4 w-4" />
                          <span>Enabled</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[var(--ps-text-muted)]">
                          <Minus className="h-4 w-4" />
                          <span>Standard</span>
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                    POS Billing Counter &amp; Thermal Receipts
                  </td>
                  {filteredPlans.map((p) => (
                    <td key={p.id} className="py-3 px-4">
                      {p.can_use_pos ? (
                        <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-4 w-4" />
                          <span>Included</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[var(--ps-text-muted)]">
                          <Minus className="h-4 w-4" />
                          <span>Upgrade Required</span>
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                    Verification Priority
                  </td>
                  {filteredPlans.map((p) => (
                    <td key={p.id} className="py-3 px-4">
                      {p.entitlements.auto_verify_listings ||
                      p.entitlements.auto_verify_bulletins ? (
                        <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300">
                          <ShieldCheck className="h-4 w-4" />
                          <span>Priority Auto-Verified</span>
                        </span>
                      ) : (
                        <span className="text-[var(--ps-text-muted)]">
                          Standard Hub Moderation
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Pay-Per-Post / Pay-Per-Boost Footnote */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Sparkles className="h-4 w-4 text-[var(--ps-accent)] shrink-0 mt-0.5" />
          <div className="text-xs text-[var(--ps-text-muted)]">
            <strong className="text-[var(--ps-text)]">
              Need an extra bulletin post when your monthly plan quota is full?
            </strong>{' '}
            Every account can purchase an on-demand{' '}
            <strong>Pay-Per Bulletin Pass</strong> directly from the Share-to-Bulletin modal or Bulletin Composer without changing plans.
          </div>
        </div>
        <Link
          href="/bulletin"
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
        >
          <span>Explore Community Bulletin</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </section>

      {paymentIntent && paymentModalMeta && (
        <UniversalPaymentModal
          open={Boolean(paymentIntent)}
          intent={paymentIntent}
          upiId={paymentModalMeta.upiId}
          upiPayeeName={paymentModalMeta.upiPayeeName}
          title={paymentModalMeta.title}
          subtitle={paymentModalMeta.subtitle}
          onSubmitted={() => {
            setPaymentIntent(null);
            setPaymentModalMeta(null);
            setNotice({
              type: 'success',
              text: 'Payment proof submitted! Your subscription will activate once verified.',
            });
          }}
          onClose={() => {
            setPaymentIntent(null);
            setPaymentModalMeta(null);
          }}
        />
      )}

      {confirmDialog}
    </div>
  );
}
export default PricingComparisonClient;
