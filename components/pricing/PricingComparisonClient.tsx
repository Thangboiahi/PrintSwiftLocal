'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crown,
  Gift,
  Home,
  Layers,
  Loader2,
  Megaphone,
  Minus,
  Package,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  Ticket,
  Users,
} from 'lucide-react';
import { ScrollableTabRail } from '@/components/ui/ScrollableTabRail';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import {
  DEFAULT_PAY_PER_CONFIGS,
  fetchAllPayPerPricingConfigs,
  type PayPerModuleKey,
  type PayPerPricingConfig,
} from '@/lib/monetization/pay-per';
import {
  normalizePlanEntitlements,
  type PlanEntitlements,
} from '@/lib/subscriptions/entitlements';
import {
  SUBSCRIBABLE_PLAN_ROLES,
  normalizeSubscribablePlanRoles,
  planMatchesSubscribableRole,
} from '@/lib/auth/role-registry';
import {
  formatQuotaLabel,
  type PlanFormState,
} from '@/lib/subscriptions/plan-form-serializer';
import {
  DAYS_PER_MONTH,
  DAYS_PER_QUARTER,
  DAYS_PER_YEAR,
  STANDARD_DURATION_NOTE,
  computePerDayPrice,
  computeSavingsVsMonthlyPerDay,
  extractPlanDisplayPerks,
  formatPerDayPrice,
  getPlanRoleVerticalBadge,
  resolvePlanFormStateForDisplay,
  type PlanDisplayPerk,
} from '@/lib/subscriptions/plan-perks';
import { useAuth } from '@/lib/auth';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { isUuid, type PaymentIntentRecord } from '@/lib/payments/types';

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
  is_popular: boolean;
  is_public_comparison: boolean;
  is_addon: boolean;
  addon_type: string | null;
  addon_duration_mode?: 'co_term_with_base' | 'independent_fixed' | 'user_choice';
  addon_applies_to?: 'account' | 'single_listing';
  max_stack_qty?: number;
  eligible_base_scope?: 'any_including_free' | 'paid_base_only' | 'specific_plans';
  prorate_coterm?: boolean;
  max_real_estate_listings: number | null;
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
  applicable_root_keys: string[];
  applicable_categories: string[];
  sort_order: number;
  entitlements: PlanEntitlements;
  prices: PublicPlanPriceTier[];
  roleVerticalBadge: string;
  displayPerks: PlanDisplayPerk[];
  planState: PlanFormState;
}

export interface PricingComparisonClientProps {
  initialPlans?: PublicComparisonPlan[];
  initialPlanSlug?: string | null;
  initialBillingCycle?: PricingBillingCycle;
  initialFocusAddons?: boolean;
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
      const isAddon = Boolean(row.is_addon);
      if (!isAddon && row.is_public_comparison === false) return false;
      const slug = String(row.slug || '');
      const name = String(row.name || row.title || '');
      if (isRetiredStandaloneBulletinPlan(slug, name)) return false;
      return true;
    })
    .map((row) => {
      const id = String(row.id || '');
      const ent = normalizePlanEntitlements(row.entitlements);
      const entRaw =
        row.entitlements && typeof row.entitlements === 'object'
          ? (row.entitlements as Record<string, unknown>)
          : {};
      const isDefaultFree = Boolean(row.is_default_free);
      const isAddon = Boolean(row.is_addon);
      const addonType =
        typeof row.addon_type === 'string' && row.addon_type.trim()
          ? row.addon_type.trim()
          : null;

      let maxRealEstateListings: number | null = 0;
      if (isDefaultFree) {
        maxRealEstateListings = 0;
      } else if (
        row.max_real_estate_listings === null ||
        entRaw.max_real_estate_listings === null
      ) {
        maxRealEstateListings = null;
      } else if (typeof row.max_real_estate_listings === 'number') {
        maxRealEstateListings = Math.max(0, Number(row.max_real_estate_listings));
      } else if (typeof entRaw.max_real_estate_listings === 'number') {
        maxRealEstateListings = Math.max(
          0,
          Number(entRaw.max_real_estate_listings)
        );
      } else if (isAddon) {
        maxRealEstateListings =
          addonType === 'real_estate_pack' || addonType === 'property_pack'
            ? 5
            : 0;
      } else if (ent.max_listings === null) {
        maxRealEstateListings = null;
      } else {
        maxRealEstateListings = Math.max(0, Number(ent.max_listings ?? 2));
      }

      const rawDurationMode = String(row.addon_duration_mode || '').trim();
      const addonDurationMode: 'co_term_with_base' | 'independent_fixed' | 'user_choice' =
        rawDurationMode === 'independent_fixed' || rawDurationMode === 'user_choice'
          ? rawDurationMode
          : 'co_term_with_base';
      const addonAppliesTo: 'account' | 'single_listing' =
        row.addon_applies_to === 'single_listing' ? 'single_listing' : 'account';
      const rawEligibleScope = String(row.eligible_base_scope || '').trim();
      const eligibleBaseScope: 'any_including_free' | 'paid_base_only' | 'specific_plans' =
        rawEligibleScope === 'paid_base_only' || rawEligibleScope === 'specific_plans'
          ? rawEligibleScope
          : 'any_including_free';
      const maxStackQty = Math.max(1, Math.round(Number(row.max_stack_qty || 1)));
      const prorateCoterm = row.prorate_coterm !== false;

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

      const hydratedState = resolvePlanFormStateForDisplay(row);
      const displayPerks = extractPlanDisplayPerks(hydratedState);
      const roleVerticalBadge = getPlanRoleVerticalBadge(hydratedState);
      const normalizedRoles = normalizeSubscribablePlanRoles(
        Array.isArray(row.applicable_roles)
          ? (row.applicable_roles as string[])
          : ['owner'],
        true
      );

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
        price_inr: isDefaultFree ? 0 : Math.max(0, Number(row.price_inr || 0)),
        duration_days: Math.max(1, Number(row.duration_days || 30)),
        is_default_free: isDefaultFree,
        is_featured: Boolean(row.is_featured),
        is_popular: !isDefaultFree && Boolean(row.is_popular),
        is_public_comparison: row.is_public_comparison !== false,
        is_addon: isAddon,
        addon_type: addonType,
        addon_duration_mode: addonDurationMode,
        addon_applies_to: addonAppliesTo,
        max_stack_qty: maxStackQty,
        eligible_base_scope: eligibleBaseScope,
        prorate_coterm: prorateCoterm,
        max_real_estate_listings: maxRealEstateListings,
        target_scope: 'public',
        trial_days: isDefaultFree ? 0 : Math.max(0, Number(row.trial_days || 0)),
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
              : !isDefaultFree && Number(row.price_inr || 0) > 0,
        applicable_roles: normalizedRoles,
        applicable_root_keys: hydratedState.applicable_root_keys,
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
        roleVerticalBadge,
        displayPerks,
        planState: hydratedState,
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

const SEEDED_FALLBACK_ADDONS: Array<{
  slug: string;
  title: string;
  addon_type: string;
  alt_types: string[];
  price_inr: number;
  duration_days: number;
  info: string;
  badge: string;
  addon_duration_mode: 'co_term_with_base' | 'independent_fixed' | 'user_choice';
  eligible_base_scope: 'any_including_free' | 'paid_base_only' | 'specific_plans';
  max_stack_qty: number;
}> = [
  {
    slug: 'addon-extra-storefront',
    title: '+1 Extra Business Storefront',
    addon_type: 'storefront_slot',
    alt_types: ['extra_storefront'],
    price_inr: 199,
    duration_days: 30,
    info: 'Add 1 extra active permanent business storefront slot on top of any plan.',
    badge: '+1 Storefront Slot',
    addon_duration_mode: 'co_term_with_base',
    eligible_base_scope: 'any_including_free',
    max_stack_qty: 5,
  },
  {
    slug: 'addon-counter-pos',
    title: 'Counter POS Desk',
    addon_type: 'pos_desk',
    alt_types: ['counter_pos'],
    price_inr: 149,
    duration_days: 30,
    info: 'Unlock Counter POS billing & 80mm thermal receipts on any storefront.',
    badge: 'POS Billing & Receipts',
    addon_duration_mode: 'co_term_with_base',
    eligible_base_scope: 'any_including_free',
    max_stack_qty: 1,
  },
  {
    slug: 'addon-extra-staff-3',
    title: '+3 Extra Staff Seats',
    addon_type: 'staff_seats',
    alt_types: ['extra_staff'],
    price_inr: 149,
    duration_days: 30,
    info: 'Add 3 delegated staff member seats with role-based permissions.',
    badge: '+3 Team Seats',
    addon_duration_mode: 'co_term_with_base',
    eligible_base_scope: 'any_including_free',
    max_stack_qty: 5,
  },
  {
    slug: 'addon-print-suite',
    title: 'Online Print Ordering',
    addon_type: 'print_ordering',
    alt_types: ['print_suite'],
    price_inr: 149,
    duration_days: 30,
    info: 'Enable online document & custom print ordering for your business.',
    badge: 'Print & Digital Suite',
    addon_duration_mode: 'co_term_with_base',
    eligible_base_scope: 'any_including_free',
    max_stack_qty: 1,
  },
  {
    slug: 'addon-property-pack-5',
    title: 'Property Pack (+5 Real Estate Slots)',
    addon_type: 'property_pack',
    alt_types: ['real_estate_pack'],
    price_inr: 499,
    duration_days: 30,
    info: 'Unlock 5 active Real Estate property slots (reusable when sold or rented).',
    badge: '+5 Property Slots',
    addon_duration_mode: 'co_term_with_base',
    eligible_base_scope: 'any_including_free',
    max_stack_qty: 5,
  },
];

function resolvePriceForCycle(
  plan: PublicComparisonPlan,
  cycle: PricingBillingCycle
): {
  priceInr: number;
  perDayInr: number;
  perDayLabel: string;
  durationLabel: string;
  durationDays: number;
  savingsPercent: number;
} {
  if (plan.is_default_free) {
    return {
      priceInr: 0,
      perDayInr: 0,
      perDayLabel: '₹0 / day',
      durationLabel: 'Free Forever',
      durationDays: DAYS_PER_MONTH,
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
      perDayInr: computePerDayPrice(baseMonthlyPrice, DAYS_PER_MONTH, 'Monthly'),
      perDayLabel: formatPerDayPrice(baseMonthlyPrice, DAYS_PER_MONTH, 'Monthly'),
      durationLabel: '/ month (30d)',
      durationDays: DAYS_PER_MONTH,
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
    const priceInr = qTier
      ? qTier.price_inr
      : Math.round(baseMonthlyPrice * 3 * 0.9);
    const savings = computeSavingsVsMonthlyPerDay(
      priceInr,
      DAYS_PER_QUARTER,
      baseMonthlyPrice,
      DAYS_PER_MONTH,
      qTier?.duration_label || 'Quarterly'
    );
    return {
      priceInr,
      perDayInr: computePerDayPrice(priceInr, DAYS_PER_QUARTER, 'Quarterly'),
      perDayLabel: formatPerDayPrice(priceInr, DAYS_PER_QUARTER, 'Quarterly'),
      durationLabel: '/ quarter (90d)',
      durationDays: DAYS_PER_QUARTER,
      savingsPercent: savings,
    };
  }

  const yTier = plan.prices.find(
    (p) =>
      p.billing_cycle === 'yearly' ||
      /annual|year/i.test(p.duration_label) ||
      p.duration_days >= 350
  );
  const priceInr = yTier
    ? yTier.price_inr
    : Math.round(baseMonthlyPrice * 12 * 0.8);
  const savings = computeSavingsVsMonthlyPerDay(
    priceInr,
    DAYS_PER_YEAR,
    baseMonthlyPrice,
    DAYS_PER_MONTH,
    yTier?.duration_label || 'Annual (360d)'
  );
  return {
    priceInr,
    perDayInr: computePerDayPrice(priceInr, DAYS_PER_YEAR, 'Annual (360d)'),
    perDayLabel: formatPerDayPrice(priceInr, DAYS_PER_YEAR, 'Annual (360d)'),
    durationLabel: '/ year (360d)',
    durationDays: DAYS_PER_YEAR,
    savingsPercent: savings,
  };
}

export function PricingComparisonClient({
  initialPlans = [],
  initialPlanSlug = null,
  initialBillingCycle,
  initialFocusAddons = false,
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
  const [payPerConfigs, setPayPerConfigs] = useState<
    Record<PayPerModuleKey, PayPerPricingConfig>
  >(DEFAULT_PAY_PER_CONFIGS);
  const [expandedPlanIds, setExpandedPlanIds] = useState<
    Record<string, boolean>
  >({});
  const [showMobileMatrix, setShowMobileMatrix] = useState(false);

  const canOpenOwnerPlansDesk =
    role === 'owner' || role === 'admin' || role === 'super_admin';

  useEffect(() => {
    let active = true;
    fetchAllPayPerPricingConfigs()
      .then((configs) => {
        if (!active) return;
        setPayPerConfigs(configs);
      })
      .catch(() => {
        // Keep seeded fallback rates
      });
    return () => {
      active = false;
    };
  }, []);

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
            'id, slug, name, title, info, tagline, price_inr, duration_days, is_active, is_default_free, is_archived, is_featured, is_popular, is_public_comparison, is_addon, addon_type, addon_duration_mode, addon_applies_to, max_stack_qty, eligible_base_scope, prorate_coterm, target_scope, trial_days, monthly_bulletin_posts, max_monthly_posts, can_post_bulletin, can_accept_bookings, can_use_seat_builder, max_bookable_resources, max_gallery_photos, max_360_views, can_use_pos, max_real_estate_listings, applicable_roles, applicable_root_keys, applicable_categories, sort_order, display_order, entitlements, features, limits, highlights'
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
      { id: 'all', label: 'All Plans' },
      ...SUBSCRIBABLE_PLAN_ROLES.map((r) => ({
        id: r.id,
        label: r.label,
      })),
    ],
    []
  );

  // Main comparison grid focuses strictly on Base Plans (is_addon !== true)
  const basePlans = useMemo(
    () => plans.filter((p) => !p.is_addon),
    [plans]
  );

  const filteredPlans = useMemo(() => {
    if (selectedRoleFilter === 'all') return basePlans;
    return basePlans.filter((p) =>
      planMatchesSubscribableRole(
        p.applicable_roles,
        selectedRoleFilter,
        p.is_default_free
      )
    );
  }, [basePlans, selectedRoleFilter]);

  // Stackable Add-Ons (live DB is_addon = true plans merged with canonical seeded add-ons)
  const stackableAddons = useMemo(() => {
    const liveAddons = plans.filter((p) => p.is_addon);
    const liveBySlug = new Map(
      liveAddons.map((a) => [a.slug.toLowerCase(), a])
    );
    const liveByType = new Map(
      liveAddons
        .filter((a) => Boolean(a.addon_type))
        .map((a) => [String(a.addon_type).toLowerCase(), a])
    );

    const merged: Array<{
      id: string;
      slug: string;
      title: string;
      addon_type: string;
      price_inr: number;
      duration_days: number;
      info: string;
      badge: string;
      addon_duration_mode: 'co_term_with_base' | 'independent_fixed' | 'user_choice';
      addon_applies_to: 'account' | 'single_listing';
      eligible_base_scope: 'any_including_free' | 'paid_base_only' | 'specific_plans';
      max_stack_qty: number;
      livePlan: PublicComparisonPlan | null;
    }> = [];

    const usedLiveIds = new Set<string>();
    for (const seed of SEEDED_FALLBACK_ADDONS) {
      const matched =
        liveBySlug.get(seed.slug.toLowerCase()) ||
        liveByType.get(seed.addon_type.toLowerCase()) ||
        seed.alt_types.map((t) => liveByType.get(t)).find(Boolean) ||
        null;
      if (matched) usedLiveIds.add(matched.id);
      merged.push({
        id: matched?.id || seed.slug,
        slug: matched?.slug || seed.slug,
        title: matched?.title || seed.title,
        addon_type: matched?.addon_type || seed.addon_type,
        price_inr: matched?.price_inr ?? seed.price_inr,
        duration_days: matched?.duration_days ?? seed.duration_days,
        info: matched?.info || seed.info,
        badge: seed.badge,
        addon_duration_mode:
          matched?.addon_duration_mode ?? seed.addon_duration_mode,
        addon_applies_to: matched?.addon_applies_to ?? 'account',
        eligible_base_scope:
          matched?.eligible_base_scope ?? seed.eligible_base_scope,
        max_stack_qty: matched?.max_stack_qty ?? seed.max_stack_qty,
        livePlan: matched,
      });
    }

    for (const extraLive of liveAddons) {
      if (usedLiveIds.has(extraLive.id)) continue;
      merged.push({
        id: extraLive.id,
        slug: extraLive.slug,
        title: extraLive.title,
        addon_type: extraLive.addon_type || 'custom',
        price_inr: extraLive.price_inr,
        duration_days: extraLive.duration_days,
        info: extraLive.info,
        badge: 'Stackable Add-On',
        addon_duration_mode:
          extraLive.addon_duration_mode ?? 'co_term_with_base',
        addon_applies_to: extraLive.addon_applies_to ?? 'account',
        eligible_base_scope:
          extraLive.eligible_base_scope ?? 'any_including_free',
        max_stack_qty: extraLive.max_stack_qty ?? 1,
        livePlan: extraLive,
      });
    }

    return merged;
  }, [plans]);

  const maxSavingsByCycle = useMemo(() => {
    let maxQuarterly = 10;
    let maxYearly = 20;
    for (const p of basePlans) {
      if (p.is_default_free) continue;
      const q = resolvePriceForCycle(p, 'quarterly');
      const y = resolvePriceForCycle(p, 'yearly');
      if (q.savingsPercent > maxQuarterly) maxQuarterly = q.savingsPercent;
      if (y.savingsPercent > maxYearly) maxYearly = y.savingsPercent;
    }
    return { quarterly: maxQuarterly, yearly: maxYearly };
  }, [basePlans]);

  const payPerRateCards = useMemo(() => {
    const saleCfg = payPerConfigs.real_estate_sale || DEFAULT_PAY_PER_CONFIGS.real_estate_sale;
    const rentCfg = payPerConfigs.real_estate_rent || DEFAULT_PAY_PER_CONFIGS.real_estate_rent;
    const bulletinCfg = payPerConfigs.bulletin_post || DEFAULT_PAY_PER_CONFIGS.bulletin_post;
    const marketplaceCfg =
      payPerConfigs.marketplace_item || DEFAULT_PAY_PER_CONFIGS.marketplace_item;

    const minSlabPrice = (cfg: PayPerPricingConfig) => {
      const prices = cfg.duration_slabs.map((s) => s.price_inr).filter((n) => n > 0);
      return prices.length > 0 ? Math.min(...prices) : cfg.min_cap_inr;
    };

    return [
      {
        id: 'real_estate',
        title: 'Real Estate (Sale / Rent)',
        icon: Home,
        startingLabel: `From ₹${minSlabPrice(rentCfg)} (Rent) · ₹${minSlabPrice(saleCfg)} (Sale)`,
        detail:
          'Single-property Pay-Per passes for 15, 30, 60, or 90 days — or unlock reusable slots via Paid Plans & Property Pack Add-On.',
        slabs: [
          ...rentCfg.duration_slabs.slice(0, 2).map((s) => `Rent ${s.days}d: ₹${s.price_inr}`),
          ...saleCfg.duration_slabs.slice(0, 2).map((s) => `Sale ${s.days}d: ₹${s.price_inr}`),
        ],
        ctaHref: user ? '/workspace/owner?tab=listings' : '/explore',
        ctaLabel: 'Post Property Pass',
      },
      {
        id: 'bulletin_post',
        title: 'Community Bulletins',
        icon: Megaphone,
        startingLabel: `From ₹${minSlabPrice(bulletinCfg)} / pass`,
        detail:
          'Publish local announcements, job openings, events, or business flyers on the Community Bulletin without changing plans.',
        slabs: bulletinCfg.duration_slabs.map(
          (s) => `${s.days} Days: ₹${s.price_inr}`
        ),
        ctaHref: '/bulletin',
        ctaLabel: 'Open Bulletin Board',
      },
      {
        id: 'marketplace_item',
        title: 'Extra Marketplace Items',
        icon: Package,
        startingLabel: `From ₹${minSlabPrice(marketplaceCfg)} / item`,
        detail:
          'Keep extra Shop & Food items publicly visible beyond your active plan cap whenever you run seasonal promotions.',
        slabs: marketplaceCfg.duration_slabs.map(
          (s) => `${s.days} Days: ₹${s.price_inr}`
        ),
        ctaHref: user ? '/workspace/owner?tab=marketplace' : '/marketplace',
        ctaLabel: 'Browse Marketplace',
      },
    ];
  }, [payPerConfigs, user]);

  return (
    <div
      data-testid="public-pricing-comparison-page"
      className="mx-auto w-full max-w-6xl px-4 sm:px-6 py-4 sm:py-10 space-y-5 sm:space-y-8 bg-[var(--ps-bg)] text-[var(--ps-text)]"
    >
      {/* Hero Header + Billing Cycle Toggle */}
      <section className="rounded-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-8 shadow-2xs space-y-4 sm:space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)] px-3 py-1 text-xs font-extrabold text-[var(--ps-accent)]">
              <Crown className="h-3.5 w-3.5" />
              <span>Base Plans + Stackable Add-Ons + Pay-Per Passes</span>
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--ps-text)]">
              Simple, Transparent Pricing for Local Growth
            </h1>
            <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] leading-relaxed">
              Every plan powers your permanent business storefronts, dedicated{' '}
              <strong>Real Estate slots</strong>,{' '}
              <strong>Shop &amp; Food</strong> catalogues (active items plus extra saved drafts), and monthly{' '}
              <strong>Community Bulletin</strong> posts — or stack modular{' '}
              <a
                href="#addons"
                className="font-bold text-[var(--ps-accent)] underline underline-offset-2"
              >
                Add-Ons
              </a>{' '}
              on top of any tier.
            </p>
          </div>

          {/* Billing Cycle Toggle + 30d/360d Standardized Note */}
          <div className="flex flex-col items-start lg:items-end gap-1.5 self-start lg:self-auto">
            <div
              data-testid="pricing-billing-cycle-toggle"
              className="inline-flex flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1.5"
            >
              {(
                [
                  { id: 'monthly', label: 'Monthly (30d)', badge: null },
                  {
                    id: 'quarterly',
                    label: 'Quarterly (90d)',
                    badge:
                      maxSavingsByCycle.quarterly > 0
                        ? `Save up to ${maxSavingsByCycle.quarterly}%`
                        : null,
                  },
                  {
                    id: 'yearly',
                    label: 'Annual (360d)',
                    badge:
                      maxSavingsByCycle.yearly > 0
                        ? `Save up to ${maxSavingsByCycle.yearly}%`
                        : null,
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
                    className={`h-9 rounded-xl px-3.5 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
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
            <p className="text-[11px] font-medium text-[var(--ps-text-muted)]">
              {STANDARD_DURATION_NOTE}
            </p>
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

      {/* Base Plan Cards Grid */}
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
            const isHighlightedFromUrl =
              Boolean(initialPlanSlug) &&
              plan.slug.toLowerCase() === initialPlanSlug?.toLowerCase();
            const isPopularPaid = !plan.is_default_free && plan.is_popular;
            const isPlanExpanded = Boolean(expandedPlanIds[plan.id]);
            const perks = plan.displayPerks || [];
            const extraPerkCount = Math.max(0, perks.length - 5);

            return (
              <div
                key={plan.id}
                data-testid={`pricing-card-${plan.slug}`}
                className={`relative flex flex-col justify-between rounded-2xl border p-4 sm:p-6 transition-all ${
                  isHighlightedFromUrl
                    ? 'border-2 border-[var(--ps-accent)] bg-[var(--ps-surface)] ring-2 ring-[var(--ps-accent)]/25 shadow-md'
                    : isPopularPaid
                      ? 'border-2 border-[var(--ps-accent)] bg-[var(--ps-surface)] shadow-md'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xs'
                }`}
              >
                {isPopularPaid && (
                  <div className="absolute -top-3 right-4 inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)] px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent-fg)] shadow-xs">
                    <Star className="h-3 w-3 fill-current" />
                    <span>Most Popular</span>
                  </div>
                )}

                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                        {plan.roleVerticalBadge}
                      </span>
                      {plan.is_default_free && (
                        <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-emerald-700 dark:text-emerald-300">
                          Baseline Free
                        </span>
                      )}
                      {!plan.is_default_free && plan.trial_days > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-extrabold text-amber-700 dark:text-amber-300">
                          <Gift className="h-3 w-3" />
                          <span>{plan.trial_days}d Free Trial</span>
                        </span>
                      )}
                    </div>
                    <h2 className="text-lg font-extrabold text-[var(--ps-text)]">
                      {plan.title}
                    </h2>
                    <p className="text-xs text-[var(--ps-text-muted)] line-clamp-2">
                      {plan.info}
                    </p>
                  </div>

                  {/* Price Block: Per-Day Cost as Primary Anchor + Cycle Total */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-mono text-2xl sm:text-3xl font-extrabold tabular-nums text-[var(--ps-text)]">
                        {cycleMeta.perDayLabel}
                      </span>
                      {cycleMeta.savingsPercent > 0 && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                          Save {cycleMeta.savingsPercent}% vs Monthly
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs text-[var(--ps-text-muted)]">
                      <span>
                        {plan.is_default_free ? (
                          <strong className="font-semibold text-emerald-700 dark:text-emerald-300">
                            Free Forever
                          </strong>
                        ) : (
                          <>
                            <strong className="font-mono font-bold text-[var(--ps-text)]">
                              ₹{cycleMeta.priceInr.toLocaleString('en-IN')}
                            </strong>{' '}
                            {cycleMeta.durationLabel}
                          </>
                        )}
                      </span>
                    </div>
                  </div>

                  {/* Dynamic Enabled Perks & Quotas Only */}
                  {perks.length > 0 && (
                    <ul className="space-y-2 text-xs text-[var(--ps-text)]">
                      {perks.map((perk, idx) => (
                        <li
                          key={perk.key}
                          className={`${
                            idx < 5 || isPlanExpanded ? 'flex' : 'hidden md:flex'
                          } items-start gap-2`}
                        >
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          <span className="leading-snug">{perk.text}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {extraPerkCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedPlanIds((prev) => ({
                          ...prev,
                          [plan.id]: !prev[plan.id],
                        }))
                      }
                      aria-expanded={isPlanExpanded}
                      data-testid={`pricing-card-toggle-features-${plan.slug}`}
                      className="md:hidden h-9 w-full flex items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                    >
                      <span>
                        {isPlanExpanded
                          ? 'Hide extra features'
                          : `Show ${extraPerkCount} more feature${extraPerkCount === 1 ? '' : 's'}`}
                      </span>
                      {isPlanExpanded ? (
                        <ChevronUp className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)]" />
                      ) : (
                        <ChevronDown className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)]" />
                      )}
                    </button>
                  )}
                </div>

                <div className="pt-4 sm:pt-5 mt-4 sm:mt-5 border-t border-[var(--ps-border)]/70 space-y-2">
                  {!plan.is_default_free &&
                    plan.trial_days > 0 &&
                    (!user || isTrialEligible) && (
                      <button
                        type="button"
                        disabled={startingTrialPlanId === plan.id}
                        onClick={() => void handleStartFreeTrial(plan)}
                        data-testid={`pricing-card-trial-${plan.slug}`}
                        className="h-9 w-full rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 text-xs font-extrabold text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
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
                    className={`h-9 w-full rounded-xl px-4 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-60 ${
                      isPopularPaid || isHighlightedFromUrl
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

      {/* Full Feature Comparison Matrix Table (Base Plans) */}
      {!isLoading && filteredPlans.length > 0 && (() => {
        const anyStorefronts = filteredPlans.some(
          (p) => p.planState.max_listings.unlimited || p.planState.max_listings.value > 0
        );
        const anyRealEstate = filteredPlans.some(
          (p) =>
            p.planState.max_real_estate_listings.unlimited ||
            p.planState.max_real_estate_listings.value > 0
        );
        const anyShopItems = filteredPlans.some(
          (p) =>
            p.planState.shop_basket_checkout &&
            (p.planState.max_marketplace_items.unlimited ||
              p.planState.max_marketplace_items.value > 0)
        );
        const anyMenuItems = filteredPlans.some(
          (p) =>
            p.planState.restaurant_menu_ordering &&
            (p.planState.max_menu_items.unlimited || p.planState.max_menu_items.value > 0)
        );
        const anyBulletins = filteredPlans.some(
          (p) =>
            p.planState.can_post_bulletin &&
            (p.planState.monthly_bulletin_posts.unlimited ||
              p.planState.monthly_bulletin_posts.value > 0)
        );
        const anyBookings = filteredPlans.some(
          (p) => p.planState.can_accept_bookings
        );
        const anyMedia = filteredPlans.some(
          (p) =>
            (p.planState.max_listings.unlimited ||
              p.planState.max_listings.value > 0 ||
              p.planState.max_real_estate_listings.unlimited ||
              p.planState.max_real_estate_listings.value > 0) &&
            (p.planState.max_gallery_photos.unlimited ||
              p.planState.max_gallery_photos.value > 0 ||
              p.planState.max_360_views.unlimited ||
              p.planState.max_360_views.value > 0)
        );
        const anyStaff = filteredPlans.some(
          (p) =>
            p.planState.staffing_enabled &&
            (p.planState.max_staff.unlimited || p.planState.max_staff.value > 0)
        );
        const anyOnlinePayment = filteredPlans.some(
          (p) => p.planState.online_payment
        );
        const anyPnd = filteredPlans.some((p) => p.planState.pnd_dispatch);
        const anyPos = filteredPlans.some((p) => p.planState.can_use_pos);
        const anyPrint = filteredPlans.some((p) => p.planState.print_order);
        const anyBoost = filteredPlans.some(
          (p) =>
            p.planState.featured_boost_enabled &&
            (p.planState.active_boost_slots.unlimited ||
              p.planState.active_boost_slots.value > 0)
        );
        const anyAutoVerify = filteredPlans.some(
          (p) =>
            p.planState.auto_verify_listings || p.planState.auto_verify_bulletins
        );

        return (
          <section
            data-testid="pricing-comparison-matrix"
            className="rounded-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden shadow-2xs"
          >
            <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[var(--ps-border)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-[var(--ps-accent)]" />
                <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
                  Side-by-Side Plan Comparison Matrix
                </h2>
              </div>
              <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
                <span className="hidden md:inline text-xs text-[var(--ps-text-muted)]">
                  {STANDARD_DURATION_NOTE}
                </span>
                <button
                  type="button"
                  onClick={() => setShowMobileMatrix((prev) => !prev)}
                  aria-expanded={showMobileMatrix}
                  data-testid="pricing-matrix-mobile-toggle"
                  className="md:hidden h-9 w-full flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                >
                  <span>
                    {showMobileMatrix
                      ? 'Hide Full Comparison Matrix'
                      : 'Compare All Features Side-by-Side'}
                  </span>
                  {showMobileMatrix ? (
                    <ChevronUp className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)]" />
                  ) : (
                    <ChevronDown className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)]" />
                  )}
                </button>
              </div>
            </div>

            <div
              className={`overflow-x-auto ${
                showMobileMatrix ? 'block' : 'hidden md:block'
              }`}
            >
              <table className="w-full min-w-[680px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60">
                    <th className="py-3.5 px-4 font-extrabold text-[var(--ps-text)] w-56">
                      Feature / Quota
                    </th>
                    {filteredPlans.map((plan) => (
                      <th
                        key={plan.id}
                        className="py-3.5 px-4 font-extrabold text-[var(--ps-text)]"
                      >
                        <div className="flex items-center gap-1.5">
                          <span>{plan.title}</span>
                          {!plan.is_default_free && plan.is_popular && (
                            <Star className="h-3.5 w-3.5 text-[var(--ps-accent)] fill-current" />
                          )}
                        </div>
                        <div className="mt-0.5 text-[10.5px] font-medium text-[var(--ps-text-muted)]">
                          {plan.roleVerticalBadge}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ps-border)]/70">
                  {/* Row 1: Effective Cost per Day */}
                  <tr className="bg-[var(--ps-accent)]/6">
                    <td className="py-3 px-4 font-extrabold text-[var(--ps-text)]">
                      <div>Effective Cost per Day</div>
                      <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                        1 mo = 30d · 1 yr = 360d
                      </div>
                    </td>
                    {filteredPlans.map((p) => {
                      const cycleMeta = resolvePriceForCycle(p, billingCycle);
                      return (
                        <td
                          key={p.id}
                          className="py-3 px-4 font-mono text-sm font-extrabold text-[var(--ps-accent)]"
                        >
                          {cycleMeta.perDayLabel}
                        </td>
                      );
                    })}
                  </tr>

                  {/* Row 2: Billing Total */}
                  <tr>
                    <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                      <div>Billing Total</div>
                      <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                        Selected billing cycle
                      </div>
                    </td>
                    {filteredPlans.map((p) => {
                      const cycleMeta = resolvePriceForCycle(p, billingCycle);
                      return (
                        <td key={p.id} className="py-3 px-4">
                          {p.is_default_free ? (
                            <span className="font-bold text-emerald-700 dark:text-emerald-300">
                              Free Forever
                            </span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-[var(--ps-text)]">
                                ₹{cycleMeta.priceInr.toLocaleString('en-IN')}
                              </span>
                              <span className="text-[11px] text-[var(--ps-text-muted)]">
                                {cycleMeta.durationLabel}
                              </span>
                              {cycleMeta.savingsPercent > 0 && (
                                <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                  -{cycleMeta.savingsPercent}%
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>

                  {anyStorefronts && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>Permanent Storefronts</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Account-wide
                        </div>
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4 font-mono font-bold">
                          {p.planState.max_listings.unlimited ||
                          p.planState.max_listings.value > 0
                            ? formatQuotaLabel(p.planState.max_listings)
                            : '—'}
                        </td>
                      ))}
                    </tr>
                  )}

                  {anyRealEstate && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>Real Estate Property Slots</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Account-wide
                        </div>
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4 font-mono font-bold">
                          {p.planState.max_real_estate_listings.unlimited ||
                          p.planState.max_real_estate_listings.value > 0 ? (
                            <span>
                              {formatQuotaLabel(p.planState.max_real_estate_listings)}
                              {p.planState.real_estate_poly ? ' + Polygons' : ''}
                            </span>
                          ) : (
                            <span className="font-sans text-[var(--ps-text-muted)]">
                              —
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}

                  {anyShopItems && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>Shop Catalogue Items</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Per shop
                        </div>
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4 font-mono font-bold">
                          {p.planState.shop_basket_checkout &&
                          (p.planState.max_marketplace_items.unlimited ||
                            p.planState.max_marketplace_items.value > 0) ? (
                            `${formatQuotaLabel(p.planState.max_marketplace_items)} / shop`
                          ) : (
                            <span className="font-sans text-[var(--ps-text-muted)]">
                              —
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}

                  {anyMenuItems && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>Restaurant Digital Menu</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Per restaurant
                        </div>
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4 font-mono font-bold">
                          {p.planState.restaurant_menu_ordering &&
                          (p.planState.max_menu_items.unlimited ||
                            p.planState.max_menu_items.value > 0) ? (
                            `${formatQuotaLabel(p.planState.max_menu_items)} dishes`
                          ) : (
                            <span className="font-sans text-[var(--ps-text-muted)]">
                              —
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}

                  {anyBulletins && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>Monthly Community Bulletins</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Account-wide
                        </div>
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4 font-mono font-bold">
                          {p.planState.can_post_bulletin &&
                          (p.planState.monthly_bulletin_posts.unlimited ||
                            p.planState.monthly_bulletin_posts.value > 0) ? (
                            `${formatQuotaLabel(p.planState.monthly_bulletin_posts)} / mo`
                          ) : (
                            <span className="font-sans text-[var(--ps-text-muted)]">
                              Pay-Per Pass
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}

                  {anyBookings && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>Online Bookings &amp; Seat Map</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Per listing
                        </div>
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4">
                          {p.planState.can_accept_bookings ? (
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-4 w-4 shrink-0" />
                              <span>
                                {formatQuotaLabel(p.planState.max_bookable_resources)}{' '}
                                Units
                                {p.planState.can_use_seat_builder ? ' + Seat Map' : ''}
                              </span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[var(--ps-text-muted)]">
                              <Minus className="h-4 w-4" />
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}

                  {anyMedia && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>Gallery Photos &amp; 360° Views</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Per listing
                        </div>
                      </td>
                      {filteredPlans.map((p) => {
                        const hasListing =
                          p.planState.max_listings.unlimited ||
                          p.planState.max_listings.value > 0 ||
                          p.planState.max_real_estate_listings.unlimited ||
                          p.planState.max_real_estate_listings.value > 0;
                        const views360 =
                          p.planState.max_360_views.unlimited ||
                          p.planState.max_360_views.value > 0;
                        return (
                          <td key={p.id} className="py-3 px-4 font-mono">
                            {hasListing ? (
                              <>
                                {formatQuotaLabel(p.planState.max_gallery_photos)} photos
                                {views360
                                  ? ` · ${formatQuotaLabel(p.planState.max_360_views)} 360°`
                                  : ''}
                              </>
                            ) : (
                              <span className="font-sans text-[var(--ps-text-muted)]">
                                —
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  )}

                  {anyStaff && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>Delegated Staff Seats</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Account-wide
                        </div>
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4 font-mono font-bold">
                          {p.planState.staffing_enabled &&
                          (p.planState.max_staff.unlimited ||
                            p.planState.max_staff.value > 0) ? (
                            `${formatQuotaLabel(p.planState.max_staff)} Seats`
                          ) : (
                            <span className="font-sans text-[var(--ps-text-muted)]">
                              —
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}

                  {anyOnlinePayment && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        Protected Online UPI Checkout
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4">
                          {p.planState.online_payment ? (
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-4 w-4" />
                              <span>Included</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[var(--ps-text-muted)]">
                              <Minus className="h-4 w-4" />
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}

                  {anyPnd && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        1-Tap Pick N Drop Dispatch
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4">
                          {p.planState.pnd_dispatch ? (
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-4 w-4" />
                              <span>Included</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[var(--ps-text-muted)]">
                              <Minus className="h-4 w-4" />
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}

                  {anyPos && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        Counter POS Desk &amp; Thermal Receipts
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4">
                          {p.planState.can_use_pos ? (
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-4 w-4" />
                              <span>Included</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[var(--ps-text-muted)]">
                              <Minus className="h-4 w-4" />
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}

                  {anyPrint && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        Online Print &amp; Digital Orders
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4">
                          {p.planState.print_order ? (
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-4 w-4" />
                              <span>Included</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[var(--ps-text-muted)]">
                              <Minus className="h-4 w-4" />
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}

                  {anyBoost && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>Featured Spotlight Boosts</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Account-wide
                        </div>
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4 font-mono font-bold">
                          {p.planState.featured_boost_enabled &&
                          (p.planState.active_boost_slots.unlimited ||
                            p.planState.active_boost_slots.value > 0) ? (
                            `${formatQuotaLabel(p.planState.active_boost_slots)} Slots`
                          ) : (
                            <span className="font-sans text-[var(--ps-text-muted)]">
                              —
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}

                  {anyAutoVerify && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        Priority Auto-Verification
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4">
                          {p.planState.auto_verify_listings ||
                          p.planState.auto_verify_bulletins ? (
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300">
                              <ShieldCheck className="h-4 w-4" />
                              <span>Auto-Verified</span>
                            </span>
                          ) : (
                            <span className="text-[var(--ps-text-muted)]">
                              Standard Review
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        );
      })()}

      {/* Dedicated Stackable Add-Ons Section */}
      <section
        id="addons"
        data-testid="pricing-stackable-addons-section"
        className={`rounded-3xl border p-5 sm:p-7 space-y-5 shadow-2xs transition-all ${
          initialFocusAddons
            ? 'border-2 border-[var(--ps-accent)] bg-[var(--ps-surface)] ring-2 ring-[var(--ps-accent)]/20'
            : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-[var(--ps-border)] pb-4">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)] px-2.5 py-0.5 text-[11px] font-extrabold text-[var(--ps-accent)]">
              <Plus className="h-3.5 w-3.5" />
              <span>Modular Capability Packs</span>
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-[var(--ps-text)]">
              Stackable Add-Ons
            </h2>
            <p className="text-xs sm:text-sm font-semibold text-[var(--ps-text-muted)]">
              Stack on top of any plan — even Default Free Tier.
            </p>
          </div>
          <span className="text-xs text-[var(--ps-text-muted)]">
            Add extra storefronts, POS counter billing, staff seats, print ordering, or 5 reusable property slots anytime.
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
          {stackableAddons.map((addon) => {
            const normType = String(addon.addon_type || '').toLowerCase();
            const Icon =
              normType === 'storefront_slot' || normType === 'extra_storefront'
                ? Store
                : normType === 'pos_desk' || normType === 'counter_pos'
                  ? Receipt
                  : normType === 'staff_seats' || normType === 'extra_staff'
                    ? Users
                    : normType === 'print_ordering' || normType === 'print_suite'
                      ? Printer
                      : normType === 'property_pack' || normType === 'real_estate_pack'
                        ? Home
                        : normType === 'boost'
                          ? Sparkles
                          : Layers;
            const isBusy =
              addon.livePlan && checkingOutPlanId === addon.livePlan.id;
            const eligibilityLabel =
              addon.eligible_base_scope === 'paid_base_only'
                ? 'Paid Base Plan'
                : addon.eligible_base_scope === 'specific_plans'
                  ? 'Selected Base Plans'
                  : 'Stacks on any plan';
            const durationLabel =
              addon.addon_duration_mode === 'independent_fixed'
                ? `Fixed ${addon.duration_days}d`
                : addon.addon_duration_mode === 'user_choice'
                  ? `Co-term or Fixed ${addon.duration_days}d`
                  : 'Co-termed with Base Plan';

            return (
              <div
                key={addon.slug}
                data-testid={`pricing-addon-card-${addon.slug}`}
                className="flex flex-col justify-between rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 space-y-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-accent)]">
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="rounded-full border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/10 px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent)]">
                      {addon.badge}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                      {addon.title}
                    </h3>
                    <p className="mt-1 text-[11px] text-[var(--ps-text-muted)] leading-relaxed">
                      {addon.info}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1 pt-0.5">
                    <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                      {eligibilityLabel}
                    </span>
                    <span className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                      {durationLabel}
                    </span>
                    {addon.max_stack_qty > 1 && (
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--ps-text-muted)]">
                        Up to {addon.max_stack_qty}×
                      </span>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--ps-border)]/70 space-y-2.5">
                  <div className="flex items-baseline gap-1">
                    <span className="font-mono text-lg font-extrabold text-[var(--ps-text)]">
                      ₹{addon.price_inr.toLocaleString('en-IN')}
                    </span>
                    <span className="text-[11px] text-[var(--ps-text-muted)]">
                      / {addon.duration_days} days
                    </span>
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(isBusy)}
                    data-testid={`pricing-addon-cta-${addon.slug}`}
                    onClick={() => {
                      if (addon.livePlan && isUuid(addon.livePlan.id)) {
                        void handleSubscribeCheckout(addon.livePlan);
                      } else if (!user) {
                        router.push(
                          `/login?next=${encodeURIComponent('/pricing?focus=addons#addons')}`
                        );
                      } else {
                        router.push(
                          `/workspace/owner?tab=plans_trials&plan=${encodeURIComponent(addon.slug)}`
                        );
                      }
                    }}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 px-3 py-2 text-xs font-extrabold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)] transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {isBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    <span>Stack Add-On</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Pay-Per Publish Rates Summary Card (Live from pay_per_pricing_configs) */}
      <section
        data-testid="pricing-pay-per-rates-card"
        className="rounded-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 sm:p-7 space-y-5 shadow-2xs"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-[var(--ps-border)] pb-4">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700 dark:text-emerald-300">
              <Ticket className="h-3.5 w-3.5" />
              <span>Single-Item On-Demand Passes</span>
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-[var(--ps-text)]">
              Pay-Per Publish Rates
            </h2>
            <p className="text-xs sm:text-sm text-[var(--ps-text-muted)]">
              No monthly commitment required — purchase individual visibility passes directly when publishing a property, community bulletin, or extra marketplace item.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {payPerRateCards.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.id}
                data-testid={`pricing-pay-per-rate-${card.id}`}
                className="flex flex-col justify-between rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 space-y-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-accent)]">
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="font-mono text-xs font-extrabold text-[var(--ps-accent)]">
                      {card.startingLabel}
                    </span>
                  </div>
                  <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                    {card.title}
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)] leading-relaxed">
                    {card.detail}
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {card.slabs.map((slabLabel) => (
                      <span
                        key={slabLabel}
                        className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--ps-text)]"
                      >
                        {slabLabel}
                      </span>
                    ))}
                  </div>
                </div>

                <Link
                  href={card.ctaHref}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)]"
                >
                  <span>{card.ctaLabel}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            );
          })}
        </div>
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
