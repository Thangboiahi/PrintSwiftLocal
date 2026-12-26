'use client';

import FoundingPartnerPricingBanner from '@/components/pricing/FoundingPartnerPricingBanner';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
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
  formatBookingSubModuleChips,
  formatPerDayPrice,
  formatPeriodCycleSuffix,
  getPlanRoleVerticalBadge,
  isStrictActiveAddonPlan,
  isStrictPublicBasePlan,
  normalizeStandardDurationDays,
  resolvePlanFormStateForDisplay,
  sortPlansCanonical,
  type PlanDisplayPerk,
} from '@/lib/subscriptions/plan-perks';
import { useAuth } from '@/lib/auth';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { isUuid, type PaymentIntentRecord } from '@/lib/payments/types';
import {
  ensureFastTrackPartnerWorkspace,
  fetchPartnerKycEligibility,
  resolvePlanFastTrackTarget,
  resolvePlanOnboardingTrack,
  type PartnerEligibilityState,
} from '@/lib/subscriptions/partner-checkout-helpers';
import {
  EMPTY_PUBLIC_USER_PLAN_SNAPSHOT,
  fetchPublicUserPlanSnapshot,
  sortPublicAddonsForUser,
  sortPublicBasePlansForUser,
  type ActiveBasePlanInfo,
  type PublicUserPlanSnapshot,
} from '@/lib/subscriptions/public-plan-state';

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
  is_active: boolean;
  is_archived: boolean;
  is_default_free: boolean;
  is_featured: boolean;
  is_popular: boolean;
  is_public_comparison: boolean;
  is_addon: boolean;
  plan_scope?: string | null;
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
  vehicle_fleet_enabled?: boolean;
  max_vehicle_listings?: number | null;
  max_gallery_photos: number;
  max_360_views: number;
  can_use_pos: boolean;
  applicable_roles: string[];
  applicable_root_keys: string[];
  applicable_categories: string[];
  sort_order: number;
  display_order?: number;
  entitlements: PlanEntitlements;
  prices: PublicPlanPriceTier[];
  roleVerticalBadge: string;
  displayPerks: PlanDisplayPerk[];
  planState: PlanFormState;
}

export interface PricingComparisonClientProps {
  initialPlans?: PublicComparisonPlan[];
  initialUserPlanSnapshot?: PublicUserPlanSnapshot;
  initialPlanSlug?: string | null;
  initialBillingCycle?: PricingBillingCycle;
  initialFocusAddons?: boolean;
  initialAutoCheckout?: boolean;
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
      if (row.is_active !== true || row.is_archived === true) return false;
      const scope = String(row.target_scope || 'public');
      if (scope !== 'public') return false;
      const slug = String(row.slug || '');
      const name = String(row.name || row.title || '');
      if (isRetiredStandaloneBulletinPlan(slug, name)) return false;

      const strictBase = isStrictPublicBasePlan(row);
      const strictAddon = isStrictActiveAddonPlan(row);
      if (strictBase) {
        return row.is_public_comparison !== false;
      }
      return strictAddon;
    })
    .map((row) => {
      const id = String(row.id || '');
      const ent = normalizePlanEntitlements(row.entitlements);
      const entRaw =
        row.entitlements && typeof row.entitlements === 'object'
          ? (row.entitlements as Record<string, unknown>)
          : {};
      const isDefaultFree = Boolean(row.is_default_free);
      const isAddon = isStrictActiveAddonPlan(row);
      const planScope =
        typeof row.plan_scope === 'string' && row.plan_scope.trim()
          ? row.plan_scope.trim()
          : isAddon
            ? 'addon_pack'
            : 'base_plan';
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
      const entLimitsRaw =
        entRaw.limits && typeof entRaw.limits === 'object'
          ? (entRaw.limits as Record<string, unknown>)
          : {};
      const rowLimitsRaw =
        row.limits && typeof row.limits === 'object'
          ? (row.limits as Record<string, unknown>)
          : {};
      const entFeaturesRaw =
        entRaw.features && typeof entRaw.features === 'object'
          ? (entRaw.features as Record<string, unknown>)
          : {};
      const rowFeaturesRaw =
        row.features && typeof row.features === 'object'
          ? (row.features as Record<string, unknown>)
          : {};
      const canAcceptBookings =
        typeof row.can_accept_bookings === 'boolean'
          ? row.can_accept_bookings
          : Boolean(ent.bookings.enabled);
      const canUseSeatBuilder = Boolean(
        row.can_use_seat_builder ||
          entRaw.can_use_seat_builder ||
          entFeaturesRaw.seat_builder ||
          rowFeaturesRaw.seat_builder
      );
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

      const sortedTierList = [...tierList].sort(
        (a, b) =>
          normalizeStandardDurationDays(a.duration_days, a.duration_label) -
          normalizeStandardDurationDays(b.duration_days, b.duration_label)
      );
      const resolvedSortOrder = Number(row.sort_order ?? row.display_order ?? 999);

      const isVehicleFleetPlan = Boolean(
        hydratedState.applicable_root_keys.includes('vehicle_fleet') ||
          entFeaturesRaw.vehicle_fleet_listings ||
          rowFeaturesRaw.vehicle_fleet_listings ||
          (hydratedState as unknown as { vehicle_fleet_listings?: boolean })
            .vehicle_fleet_listings ||
          /vehicle|fleet|bus|sumo|cruiser/i.test(
            `${String(row.slug || '')} ${String(row.title || row.name || '')} ${roleVerticalBadge}`
          )
      );
      const rawVehicleLimit =
        entLimitsRaw.max_vehicle_listings !== undefined
          ? entLimitsRaw.max_vehicle_listings
          : rowLimitsRaw.max_vehicle_listings !== undefined
            ? rowLimitsRaw.max_vehicle_listings
            : entRaw.max_vehicle_listings !== undefined
              ? entRaw.max_vehicle_listings
              : undefined;
      let resolvedMaxVehicleListings: number | null = 0;
      if (isDefaultFree) {
        resolvedMaxVehicleListings = 0;
      } else if (rawVehicleLimit !== undefined) {
        resolvedMaxVehicleListings =
          rawVehicleLimit === null || Number(rawVehicleLimit) < 0
            ? null
            : Math.max(0, Math.round(Number(rawVehicleLimit) || 0));
      } else if (isVehicleFleetPlan) {
        resolvedMaxVehicleListings =
          maxBookableResources > 0 ? maxBookableResources : null;
      } else {
        resolvedMaxVehicleListings = 0;
      }
      const vehicleFleetEnabled = Boolean(
        isVehicleFleetPlan ||
          resolvedMaxVehicleListings === null ||
          resolvedMaxVehicleListings > 0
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
        is_active: row.is_active !== false,
        is_archived: Boolean(row.is_archived),
        is_default_free: isDefaultFree,
        is_featured: Boolean(row.is_featured),
        is_popular: !isDefaultFree && Boolean(row.is_popular),
        is_public_comparison: row.is_public_comparison !== false,
        is_addon: isAddon,
        plan_scope: planScope,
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
        vehicle_fleet_enabled: vehicleFleetEnabled,
        max_vehicle_listings: resolvedMaxVehicleListings,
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
        sort_order: Number.isFinite(resolvedSortOrder) ? resolvedSortOrder : 999,
        display_order: Number(row.display_order ?? resolvedSortOrder),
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
        prices: sortedTierList.length > 0 ? sortedTierList : [fallbackTier],
        roleVerticalBadge,
        displayPerks,
        planState: hydratedState,
      };
    })
    .sort(sortPlansCanonical);
}

function resolvePlanVehicleSlots(plan: PublicComparisonPlan): {
  enabled: boolean;
  unlimited: boolean;
  value: number;
  hasSeatBuilder: boolean;
} {
  const entRaw = (plan.entitlements ?? {}) as unknown as Record<string, unknown>;
  const limitsRaw =
    entRaw.limits && typeof entRaw.limits === 'object'
      ? (entRaw.limits as Record<string, unknown>)
      : {};
  const featuresRaw =
    entRaw.features && typeof entRaw.features === 'object'
      ? (entRaw.features as Record<string, unknown>)
      : {};
  const ps = plan.planState as unknown as {
    vehicle_fleet_listings?: boolean;
    max_vehicle_listings?: { value: number; unlimited: boolean };
    can_use_seat_builder?: boolean;
  };
  const isVehiclePlan = Boolean(
    plan.vehicle_fleet_enabled ||
      ps.vehicle_fleet_listings ||
      featuresRaw.vehicle_fleet_listings ||
      (plan.applicable_root_keys || []).includes('vehicle_fleet') ||
      /vehicle|fleet|bus|sumo|cruiser/i.test(
        `${plan.slug} ${plan.title} ${plan.roleVerticalBadge}`
      )
  );
  const hasSeatBuilder = Boolean(
    plan.can_use_seat_builder ||
      ps.can_use_seat_builder ||
      entRaw.can_use_seat_builder ||
      featuresRaw.seat_builder
  );

  if (limitsRaw.max_vehicle_listings !== undefined) {
    const raw = limitsRaw.max_vehicle_listings;
    if (raw === null || Number(raw) < 0) {
      return { enabled: true, unlimited: true, value: -1, hasSeatBuilder };
    }
    const n = Math.max(0, Math.round(Number(raw) || 0));
    return {
      enabled: n > 0 || isVehiclePlan,
      unlimited: false,
      value: n,
      hasSeatBuilder,
    };
  }
  if (entRaw.max_vehicle_listings !== undefined) {
    const raw = entRaw.max_vehicle_listings;
    if (raw === null || Number(raw) < 0) {
      return { enabled: true, unlimited: true, value: -1, hasSeatBuilder };
    }
    const n = Math.max(0, Math.round(Number(raw) || 0));
    return {
      enabled: n > 0 || isVehiclePlan,
      unlimited: false,
      value: n,
      hasSeatBuilder,
    };
  }
  if (plan.max_vehicle_listings !== undefined) {
    if (plan.max_vehicle_listings === null || plan.max_vehicle_listings < 0) {
      return { enabled: true, unlimited: true, value: -1, hasSeatBuilder };
    }
    if (plan.max_vehicle_listings > 0) {
      return {
        enabled: true,
        unlimited: false,
        value: plan.max_vehicle_listings,
        hasSeatBuilder,
      };
    }
  }
  if (ps.max_vehicle_listings) {
    if (ps.max_vehicle_listings.unlimited) {
      return { enabled: true, unlimited: true, value: -1, hasSeatBuilder };
    }
    if (ps.max_vehicle_listings.value > 0) {
      return {
        enabled: true,
        unlimited: false,
        value: ps.max_vehicle_listings.value,
        hasSeatBuilder,
      };
    }
  }
  if (isVehiclePlan) {
    if (plan.max_bookable_resources < 0) {
      return { enabled: true, unlimited: true, value: -1, hasSeatBuilder };
    }
    if (plan.max_bookable_resources > 0) {
      return {
        enabled: true,
        unlimited: false,
        value: plan.max_bookable_resources,
        hasSeatBuilder,
      };
    }
    return { enabled: true, unlimited: true, value: -1, hasSeatBuilder };
  }
  return { enabled: false, unlimited: false, value: 0, hasSeatBuilder };
}

function inferBillingCycleFromDays(days: number): PricingBillingCycle {
  if (days >= 350) return 'yearly';
  if (days >= 80 && days <= 100) return 'quarterly';
  return 'monthly';
}

function getActivePlanSlabs(plan: PublicComparisonPlan): PublicPlanPriceTier[] {
  if (plan.is_default_free) return [];
  const active = (plan.prices || []).filter(
    (p) => p.is_active !== false && Number(p.price_inr) > 0 && Number(p.duration_days) > 0
  );
  return [...active].sort(
    (a, b) =>
      normalizeStandardDurationDays(a.duration_days, a.duration_label) -
      normalizeStandardDurationDays(b.duration_days, b.duration_label)
  );
}

function findMonthlyBaselinePrice(plan: PublicComparisonPlan): number {
  const slabs = getActivePlanSlabs(plan);
  const monthlySlab = slabs.find(
    (p) =>
      p.billing_cycle === 'monthly' ||
      /month/i.test(p.duration_label) ||
      normalizeStandardDurationDays(p.duration_days, p.duration_label) ===
        DAYS_PER_MONTH
  );
  if (monthlySlab) return monthlySlab.price_inr;
  if (normalizeStandardDurationDays(plan.duration_days) === DAYS_PER_MONTH) {
    return Math.max(0, Number(plan.price_inr || 0));
  }
  return 0;
}

interface ResolvedCyclePriceMeta {
  priceInr: number;
  perDayInr: number;
  perDayLabel: string;
  durationLabel: string;
  shortPeriodTag: string;
  durationDays: number;
  savingsPercent: number;
  matchedSlabId: string | null;
  effectiveCycle: PricingBillingCycle;
}

function resolvePriceForSlab(
  plan: PublicComparisonPlan,
  slab: PublicPlanPriceTier
): ResolvedCyclePriceMeta {
  const days = normalizeStandardDurationDays(slab.duration_days, slab.duration_label);
  const monthlyBaseline = findMonthlyBaselinePrice(plan);
  const savings =
    monthlyBaseline > 0 && days > DAYS_PER_MONTH
      ? computeSavingsVsMonthlyPerDay(
          slab.price_inr,
          days,
          monthlyBaseline,
          DAYS_PER_MONTH,
          slab.duration_label
        )
      : 0;
  return {
    priceInr: slab.price_inr,
    perDayInr: computePerDayPrice(slab.price_inr, days, slab.duration_label),
    perDayLabel: formatPerDayPrice(slab.price_inr, days, slab.duration_label),
    durationLabel: formatPeriodCycleSuffix(days, slab.duration_label, false),
    shortPeriodTag: `${days}d`,
    durationDays: days,
    savingsPercent: savings,
    matchedSlabId: slab.id,
    effectiveCycle: inferBillingCycleFromDays(days),
  };
}

function resolvePriceForCycle(
  plan: PublicComparisonPlan,
  cycle: PricingBillingCycle,
  overrideSlabId?: string | null
): ResolvedCyclePriceMeta {
  if (plan.is_default_free) {
    return {
      priceInr: 0,
      perDayInr: 0,
      perDayLabel: '₹0 / day',
      durationLabel: 'Forever',
      shortPeriodTag: 'Free',
      durationDays: DAYS_PER_MONTH,
      savingsPercent: 0,
      matchedSlabId: null,
      effectiveCycle: 'monthly',
    };
  }

  const slabs = getActivePlanSlabs(plan);

  if (overrideSlabId) {
    const exactOverride = slabs.find((s) => s.id === overrideSlabId);
    if (exactOverride) {
      return resolvePriceForSlab(plan, exactOverride);
    }
  }

  const targetDays =
    cycle === 'yearly'
      ? DAYS_PER_YEAR
      : cycle === 'quarterly'
        ? DAYS_PER_QUARTER
        : DAYS_PER_MONTH;

  const exactMatch = slabs.find((p) => {
    const d = normalizeStandardDurationDays(p.duration_days, p.duration_label);
    if (cycle === 'monthly') {
      return p.billing_cycle === 'monthly' || d === DAYS_PER_MONTH;
    }
    if (cycle === 'quarterly') {
      return p.billing_cycle === 'quarterly' || d === DAYS_PER_QUARTER;
    }
    return p.billing_cycle === 'yearly' || d >= 350;
  });

  if (exactMatch) {
    return resolvePriceForSlab(plan, exactMatch);
  }

  // Graceful fallback to closest active configured slab (or default slab) if this plan lacks the chosen cycle
  if (slabs.length > 0) {
    const closest = [...slabs].sort((a, b) => {
      const distA = Math.abs(
        normalizeStandardDurationDays(a.duration_days, a.duration_label) - targetDays
      );
      const distB = Math.abs(
        normalizeStandardDurationDays(b.duration_days, b.duration_label) - targetDays
      );
      if (distA !== distB) return distA - distB;
      return a.is_default ? -1 : b.is_default ? 1 : 0;
    })[0];
    return resolvePriceForSlab(plan, closest);
  }

  const fallbackDays = normalizeStandardDurationDays(plan.duration_days || DAYS_PER_MONTH);
  const fallbackPrice = Math.max(0, Number(plan.price_inr || 0));
  return {
    priceInr: fallbackPrice,
    perDayInr: computePerDayPrice(fallbackPrice, fallbackDays),
    perDayLabel: formatPerDayPrice(fallbackPrice, fallbackDays),
    durationLabel: formatPeriodCycleSuffix(fallbackDays, null, false),
    shortPeriodTag: `${fallbackDays}d`,
    durationDays: fallbackDays,
    savingsPercent: 0,
    matchedSlabId: null,
    effectiveCycle: inferBillingCycleFromDays(fallbackDays),
  };
}

export function PricingComparisonClient({
  initialPlans = [],
  initialUserPlanSnapshot = EMPTY_PUBLIC_USER_PLAN_SNAPSHOT,
  initialPlanSlug = null,
  initialBillingCycle,
  initialFocusAddons = false,
  initialAutoCheckout = false,
}: PricingComparisonClientProps) {
  const { user, role } = useAuth();
  const router = useRouter();
  const setNotice = useToastNotice();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [plans, setPlans] = useState<PublicComparisonPlan[]>(initialPlans);
  const [isLoading, setIsLoading] = useState(initialPlans.length === 0);
  const [billingCycle, setBillingCycle] =
    useState<PricingBillingCycle>(initialBillingCycle || 'monthly');
  const [cardSlabOverrides, setCardSlabOverrides] = useState<
    Record<string, string>
  >({});
  const [comparisonPeriod, setComparisonPeriod] = useState<
    PricingBillingCycle | 'all'
  >(initialBillingCycle || 'monthly');
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<string>('all');
  const [isTrialEligible, setIsTrialEligible] = useState<boolean>(false);
  const [foundingOptIn, setFoundingOptIn] = useState<boolean>(false);
  const [partnerEligibility, setPartnerEligibility] =
    useState<PartnerEligibilityState>({
      isKycVerified: false,
      hasOwnerHat: false,
      hasDriverHat: false,
      hasAdvertiserHat: false,
    });
  const [isEligibilityLoaded, setIsEligibilityLoaded] =
    useState<boolean>(false);
  const autoCheckoutTriggeredRef = useRef<boolean>(false);
  const [userPlanSnapshot, setUserPlanSnapshot] =
    useState<PublicUserPlanSnapshot>(initialUserPlanSnapshot);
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
    fastTrackTarget?: 'owner' | 'advertiser';
  } | null>(null);
  const [payPerConfigs, setPayPerConfigs] = useState<
    Record<PayPerModuleKey, PayPerPricingConfig>
  >(DEFAULT_PAY_PER_CONFIGS);
  const [expandedPlanIds, setExpandedPlanIds] = useState<
    Record<string, boolean>
  >({});
  const [showMobileMatrix, setShowMobileMatrix] = useState(false);

  const handleGlobalBillingCycleChange = (nextCycle: PricingBillingCycle) => {
    setBillingCycle(nextCycle);
    setCardSlabOverrides({});
    setComparisonPeriod(nextCycle);
  };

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

  const userId = user?.id ?? null;

  const plansRef = useRef<PublicComparisonPlan[]>(plans);
  useEffect(() => {
    plansRef.current = plans;
  }, [plans]);

  const loadUserSubscriptionState = useCallback(async () => {
    if (!userId || !isSupabaseConfigured()) {
      setIsTrialEligible(false);
      setUserPlanSnapshot(EMPTY_PUBLIC_USER_PLAN_SNAPSHOT);
      setPartnerEligibility({
        isKycVerified: false,
        hasOwnerHat: false,
        hasDriverHat: false,
        hasAdvertiserHat: false,
      });
      setIsEligibilityLoaded(true);
      return;
    }

    const knownRefs = plansRef.current.map((p) => ({
      id: p.id,
      title: p.title,
      slug: p.slug,
      isAddon: Boolean(p.is_addon),
      isDefaultFree: Boolean(p.is_default_free),
    }));

    const [profileRes, snapshotRes, eligRes] = await Promise.allSettled([
      supabase
        .from('profiles')
        .select('trial_used_at')
        .eq('id', userId)
        .maybeSingle(),
      fetchPublicUserPlanSnapshot(supabase, userId, knownRefs),
      fetchPartnerKycEligibility(userId, role),
    ]);

    if (eligRes.status === 'fulfilled') {
      setPartnerEligibility(eligRes.value);
    }
    setIsEligibilityLoaded(true);

    const trialUsed =
      profileRes.status === 'fulfilled'
        ? Boolean(profileRes.value.data?.trial_used_at)
        : false;

    const nextSnapshot =
      snapshotRes.status === 'fulfilled'
        ? snapshotRes.value
        : EMPTY_PUBLIC_USER_PLAN_SNAPSHOT;

    setUserPlanSnapshot(nextSnapshot);
    setIsTrialEligible(
      !trialUsed &&
        nextSnapshot.activeBasePlans.length === 0 &&
        nextSnapshot.pendingBasePlanIds.length === 0
    );
  }, [userId, role]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadUserSubscriptionState();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadUserSubscriptionState]);

  const activeBaseByPlanId = useMemo(() => {
    const map = new Map<string, ActiveBasePlanInfo>();
    for (const item of userPlanSnapshot.activeBasePlans) {
      map.set(item.planId, item);
    }
    return map;
  }, [userPlanSnapshot.activeBasePlans]);

  const activeBasePlanMeta = userPlanSnapshot.activeBasePlans[0] ?? null;
  const hasActivePaidPlan = userPlanSnapshot.activeBasePlans.length > 0;
  const hasAnyPendingPaidBasePlan =
    userPlanSnapshot.pendingBasePlanIds.length > 0;
  const pendingPlansByPlanId = userPlanSnapshot.pendingPlansByPlanId;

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
            'id, slug, name, title, info, tagline, price_inr, duration_days, is_active, is_default_free, is_archived, is_featured, is_popular, is_public_comparison, is_addon, plan_scope, addon_type, addon_duration_mode, addon_applies_to, max_stack_qty, eligible_base_scope, prorate_coterm, target_scope, trial_days, monthly_bulletin_posts, max_monthly_posts, can_post_bulletin, can_accept_bookings, can_use_seat_builder, max_bookable_resources, max_gallery_photos, max_360_views, allow_listing_youtube, max_youtube_videos_per_listing, can_use_pos, applicable_roles, applicable_root_keys, applicable_categories, sort_order, display_order, entitlements, features, limits, highlights'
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
            'id, slug, name, title, info, tagline, price_inr, duration_days, is_active, is_default_free, is_archived, is_addon, plan_scope, target_scope, trial_days, max_monthly_posts, can_use_pos, applicable_roles, applicable_categories, sort_order, display_order, entitlements'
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
      router.push(
        `/login?next=${encodeURIComponent(
          `/pricing?plan=${plan.slug}&cycle=${billingCycle}&checkout=1`
        )}`
      );
      return;
    }

    // Option A: Route signed-in unverified Visitors to /onboarding before starting a partner trial
    if (isEligibilityLoaded && !partnerEligibility.isKycVerified) {
      const track = resolvePlanOnboardingTrack(
        plan.applicable_roles,
        plan.roleVerticalBadge,
        plan.slug
      );
      router.push(
        `/onboarding?track=${track}&plan=${encodeURIComponent(plan.slug)}&cycle=${encodeURIComponent(billingCycle)}`
      );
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

      // Option A: If verified partner (e.g. driver) lacks the plan's target hat, auto-unlock it immediately
      const fastTrackTarget = resolvePlanFastTrackTarget(
        plan.applicable_roles,
        plan.roleVerticalBadge,
        plan.slug
      );
      const needsFastTrack =
        partnerEligibility.isKycVerified &&
        ((fastTrackTarget === 'owner' && !partnerEligibility.hasOwnerHat) ||
          (fastTrackTarget === 'advertiser' &&
            !partnerEligibility.hasAdvertiserHat));
      if (needsFastTrack) {
        await ensureFastTrackPartnerWorkspace(fastTrackTarget);
      }

      setIsTrialEligible(false);
      void loadUserSubscriptionState();
      setNotice({
        type: 'success',
        text: needsFastTrack
          ? `Activated ${plan.trial_days}-day free trial for "${plan.title}" & unlocked your ${fastTrackTarget === 'advertiser' ? 'Advertiser Desk' : 'Owner Workspace'}!`
          : `Activated ${plan.trial_days}-day free trial for "${plan.title}"!`,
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

  const handleSubscribeCheckout = useCallback(
    async (plan: PublicComparisonPlan, overrideSlabId?: string | null) => {
      const cycleMeta = resolvePriceForCycle(plan, billingCycle, overrideSlabId);
      const checkoutCycle = cycleMeta.effectiveCycle;

      if (!user) {
        router.push(
          `/login?next=${encodeURIComponent(
            `/pricing?plan=${plan.slug}&cycle=${checkoutCycle}&checkout=1`
          )}`
        );
        return;
      }

      const onboardingTrack = resolvePlanOnboardingTrack(
        plan.applicable_roles,
        plan.roleVerticalBadge,
        plan.slug
      );
      const fastTrackTarget = resolvePlanFastTrackTarget(
        plan.applicable_roles,
        plan.roleVerticalBadge,
        plan.slug
      );

      if (plan.is_default_free) {
        router.push(
          canOpenOwnerPlansDesk
            ? '/workspace/owner?tab=plans_trials'
            : `/onboarding?track=${onboardingTrack}`
        );
        return;
      }

      // Duplicate-pay guard: if this plan or add-on already has a pending payment in review, redirect to Activity
      if (pendingPlansByPlanId[plan.id]) {
        router.push('/activity?tab=payments');
        return;
      }

      // Option A + v42j: Gate Owner/Advertiser plans when signed-in user lacks KYC OR the target hat
      const isAdminRole = role === 'admin' || role === 'super_admin';
      const missingTargetHat =
        !isAdminRole &&
        ((fastTrackTarget === 'owner' && !partnerEligibility.hasOwnerHat) ||
          (fastTrackTarget === 'advertiser' && !partnerEligibility.hasAdvertiserHat));
      if (isEligibilityLoaded && (!partnerEligibility.isKycVerified || missingTargetHat)) {
        router.push(
          `/onboarding?track=${onboardingTrack}&plan=${encodeURIComponent(plan.slug)}&cycle=${encodeURIComponent(checkoutCycle)}`
        );
        return;
      }

      setCheckingOutPlanId(plan.id);
      try {
        let {
          data: { session },
        } = await supabase.auth.getSession();
        if (
          !session?.access_token ||
          (typeof session.expires_at === 'number' &&
            session.expires_at * 1000 < Date.now() + 30_000)
        ) {
          const refreshed = await supabase.auth.refreshSession().catch(() => null);
          if (refreshed?.data?.session?.access_token) {
            session = refreshed.data.session;
          }
        }
        if (!session?.access_token) {
          router.push(`/login?next=${encodeURIComponent('/pricing')}`);
          return;
        }

        const payloadBody = JSON.stringify({
          purpose: 'bulletin_subscription',
          planId: plan.id,
          billingCycle: checkoutCycle,
          founding_enrollment_requested:
            foundingOptIn &&
            (checkoutCycle === 'quarterly' || checkoutCycle === 'yearly'),
        });

        let res = await fetch('/api/payments/create-intent', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: payloadBody,
        });

        if (res.status === 401) {
          const refreshed = await supabase.auth.refreshSession().catch(() => null);
          const freshToken = refreshed?.data?.session?.access_token;
          if (freshToken) {
            res = await fetch('/api/payments/create-intent', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${freshToken}`,
              },
              body: payloadBody,
            });
          }
        }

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
          title: `${plan.title} (${cycleMeta.shortPeriodTag})`,
          subtitle: `₹${cycleMeta.priceInr.toLocaleString('en-IN')} · ${cycleMeta.durationDays} days`,
          upiId: json.upi_id,
          upiPayeeName: json.upi_payee_name,
          fastTrackTarget,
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
    },
    [
      billingCycle,
      user,
      router,
      canOpenOwnerPlansDesk,
      isEligibilityLoaded,
      role,
      partnerEligibility.isKycVerified,
      partnerEligibility.hasOwnerHat,
      partnerEligibility.hasAdvertiserHat,
      foundingOptIn,
      pendingPlansByPlanId,
      setNotice,
    ]
  );

  // Honor ?plan=<slug>&cycle=<cycle>&checkout=1 once on mount for verified signed-in users
  useEffect(() => {
    if (
      autoCheckoutTriggeredRef.current ||
      !initialAutoCheckout ||
      !initialPlanSlug ||
      !userId ||
      !isEligibilityLoaded ||
      isLoading ||
      plans.length === 0
    ) {
      return;
    }

    const matchedPlan = plans.find(
      (p) =>
        !p.is_default_free &&
        !p.is_addon &&
        p.slug.toLowerCase() === initialPlanSlug.toLowerCase()
    );
    if (!matchedPlan) return;

    autoCheckoutTriggeredRef.current = true;

    if (!partnerEligibility.isKycVerified) {
      const track = resolvePlanOnboardingTrack(
        matchedPlan.applicable_roles,
        matchedPlan.roleVerticalBadge,
        matchedPlan.slug
      );
      router.push(
        `/onboarding?track=${track}&plan=${encodeURIComponent(matchedPlan.slug)}&cycle=${encodeURIComponent(billingCycle)}`
      );
      return;
    }

    // Do not auto-open checkout if the user already has this exact plan active (>7d left) or pending review
    const existingActiveMatch = activeBaseByPlanId.get(matchedPlan.id);
    if (
      (existingActiveMatch && existingActiveMatch.daysLeft > 7) ||
      Boolean(pendingPlansByPlanId[matchedPlan.id])
    ) {
      return;
    }

    void handleSubscribeCheckout(matchedPlan);
  }, [
    initialAutoCheckout,
    initialPlanSlug,
    userId,
    isEligibilityLoaded,
    isLoading,
    plans,
    partnerEligibility.isKycVerified,
    activeBaseByPlanId,
    pendingPlansByPlanId,
    billingCycle,
    router,
    handleSubscribeCheckout,
  ]);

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
      { id: 'vehicle_fleet', label: 'Vehicles & Fleet' },
    ],
    []
  );

  // Strictly isolated Base Plans with deterministic ordering (shared identically by cards & comparison table):
  // 1. Active / Trialing Paid Base Plans FIRST (all of them)
  // 2. In-Process / Pending Approval Base Plans immediately after active plans
  // 3. Remaining Paid Base Plans sorted by sort_order ASC, price_inr ASC
  // 4. Default Free Tier placed LAST whenever user has ANY active OR pending paid Base Plan
  const basePlans = useMemo(() => {
    const eligible = plans.filter(
      (p) => isStrictPublicBasePlan(p) && p.is_public_comparison !== false
    );
    return sortPublicBasePlansForUser(
      eligible,
      userPlanSnapshot.activeBasePlanIds,
      userPlanSnapshot.pendingBasePlanIds,
      (p) => ({
        id: p.id,
        isDefaultFree: Boolean(p.is_default_free),
        sortOrder: p.sort_order ?? 999,
        priceInr: p.price_inr ?? 0,
      })
    );
  }, [
    plans,
    userPlanSnapshot.activeBasePlanIds,
    userPlanSnapshot.pendingBasePlanIds,
  ]);

  const filteredPlans = useMemo(() => {
    if (selectedRoleFilter === 'all') return basePlans;
    if (selectedRoleFilter === 'vehicle_fleet') {
      return basePlans.filter((p) => {
        if (p.is_default_free) return false;
        const slots = resolvePlanVehicleSlots(p);
        const roots = p.applicable_root_keys || [];
        return Boolean(
          roots.includes('vehicle_fleet') ||
            roots.includes('*') ||
            slots.enabled ||
            slots.unlimited ||
            slots.value > 0
        );
      });
    }
    return basePlans.filter((p) =>
      planMatchesSubscribableRole(
        p.applicable_roles,
        selectedRoleFilter,
        p.is_default_free
      )
    );
  }, [basePlans, selectedRoleFilter]);

  // Strictly isolated live active Stackable Add-Ons (Active -> Pending Approval -> Available)
  const stackableAddons = useMemo(() => {
    const ADDON_BADGE_MAP: Record<string, string> = {
      storefront_slot: '+Storefront Slot',
      extra_storefront: '+Storefront Slot',
      pos_desk: 'POS & Barcode Billing',
      counter_pos: 'POS & Barcode Billing',
      staff_seats: 'Team Seats',
      extra_staff: 'Team Seats',
      print_ordering: 'Print & Digital Suite',
      print_suite: 'Print & Digital Suite',
      property_pack: 'Property Slots',
      real_estate_pack: 'Property Slots',
      vehicle_pack: 'Vehicle / Fleet Slots',
      vehicle_slots: 'Vehicle / Fleet Slots',
      fleet_pack: 'Vehicle / Fleet Slots',
      catalogue_items: 'Catalogue Items',
      boost: 'Spotlight Boost',
    };

    const sortedAddons = sortPublicAddonsForUser(
      plans.filter((p) => isStrictActiveAddonPlan(p)),
      userPlanSnapshot.activeAddonIds,
      userPlanSnapshot.pendingAddonPlanIds,
      (p) => ({
        id: p.id,
        sortOrder: p.sort_order ?? 999,
        priceInr: p.price_inr ?? 0,
      })
    );

    return sortedAddons.map((liveAddon) => {
      const normType = String(liveAddon.addon_type || 'custom').toLowerCase();
      return {
        id: liveAddon.id,
        slug: liveAddon.slug,
        title: liveAddon.title,
        addon_type: liveAddon.addon_type || 'custom',
        price_inr: liveAddon.price_inr,
        duration_days: normalizeStandardDurationDays(liveAddon.duration_days),
        info: liveAddon.info,
        badge: ADDON_BADGE_MAP[normType] || 'Stackable Add-On',
        addon_duration_mode:
          liveAddon.addon_duration_mode ?? 'co_term_with_base',
        addon_applies_to: liveAddon.addon_applies_to ?? 'account',
        eligible_base_scope:
          liveAddon.eligible_base_scope ?? 'any_including_free',
        max_stack_qty: liveAddon.max_stack_qty ?? 1,
        livePlan: liveAddon,
      };
    });
  }, [
    plans,
    userPlanSnapshot.activeAddonIds,
    userPlanSnapshot.pendingAddonPlanIds,
  ]);

  // Dynamically compute real max savings % across actual configured active slabs
  const maxSavingsByCycle = useMemo(() => {
    let maxQuarterly = 0;
    let maxYearly = 0;
    for (const p of basePlans) {
      if (p.is_default_free) continue;
      const slabs = getActivePlanSlabs(p);
      const qSlab = slabs.find(
        (s) =>
          s.billing_cycle === 'quarterly' ||
          normalizeStandardDurationDays(s.duration_days, s.duration_label) ===
            DAYS_PER_QUARTER
      );
      if (qSlab) {
        const q = resolvePriceForSlab(p, qSlab);
        if (q.savingsPercent > maxQuarterly) maxQuarterly = q.savingsPercent;
      }
      const ySlab = slabs.find(
        (s) =>
          s.billing_cycle === 'yearly' ||
          normalizeStandardDurationDays(s.duration_days, s.duration_label) >= 350
      );
      if (ySlab) {
        const y = resolvePriceForSlab(p, ySlab);
        if (y.savingsPercent > maxYearly) maxYearly = y.savingsPercent;
      }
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

    const reUniqueDays = Array.from(
      new Set([
        ...rentCfg.duration_slabs.map((s) => s.days).filter((d) => d > 0),
        ...saleCfg.duration_slabs.map((s) => s.days).filter((d) => d > 0),
      ])
    ).sort((a, b) => a - b);

    const reDetail =
      reUniqueDays.length > 0
        ? `Single-property visibility passes (${reUniqueDays.join(', ')} days) — pay only when you publish, or unlock reusable slots via Paid Plans & Property Add-Ons.`
        : 'Single-property visibility passes — pay only when you publish, or unlock reusable slots via Paid Plans & Property Add-Ons.';

    return [
      {
        id: 'real_estate',
        title: 'Real Estate (Sale / Rent)',
        icon: Home,
        startingLabel: `From ₹${minSlabPrice(rentCfg)} (Rent) · ₹${minSlabPrice(saleCfg)} (Sale)`,
        detail: reDetail,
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
              <span>
                {stackableAddons.length > 0
                  ? 'Base Plans + Stackable Add-Ons + Pay-Per Passes'
                  : 'Base Plans + Pay-Per Passes'}
              </span>
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--ps-text)]">
              Simple, Transparent Pricing for Local Growth
            </h1>
            <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] leading-relaxed">
              Every plan powers your permanent business storefronts, dedicated{' '}
              <strong>Real Estate slots</strong>,{' '}
              <strong>Shop &amp; Food</strong> catalogues (active items plus extra saved drafts), and monthly{' '}
              <strong>Community Bulletin</strong> posts
              {stackableAddons.length > 0 ? (
                <>
                  {' '}— or stack modular{' '}
                  <a
                    href="#addons"
                    className="font-bold text-[var(--ps-accent)] underline underline-offset-2"
                  >
                    Add-Ons
                  </a>{' '}
                  on top of any tier.
                </>
              ) : (
                '.'
              )}
            </p>
          </div>

          {/* Single-Row Compact Billing Cycle Toggle + 30d/360d Standardized Note */}
          <div className="flex flex-col items-start lg:items-end gap-1.5 self-start lg:self-auto max-w-full">
            <div
              data-testid="pricing-billing-cycle-toggle"
              className="inline-flex flex-nowrap items-center gap-1 max-w-full overflow-x-auto no-scrollbar rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1"
            >
              {(
                [
                  { id: 'monthly', label: 'Monthly (30d)', badge: null },
                  {
                    id: 'quarterly',
                    label: 'Quarterly (90d)',
                    badge:
                      maxSavingsByCycle.quarterly > 0
                        ? `-${maxSavingsByCycle.quarterly}%`
                        : null,
                  },
                  {
                    id: 'yearly',
                    label: 'Annual (360d)',
                    badge:
                      maxSavingsByCycle.yearly > 0
                        ? `-${maxSavingsByCycle.yearly}%`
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
                    onClick={() => handleGlobalBillingCycleChange(opt.id)}
                    className={`h-9 shrink-0 whitespace-nowrap rounded-xl px-2.5 sm:px-3 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {opt.badge && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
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

      <FoundingPartnerPricingBanner
        billingCycle={billingCycle}
        optIn={foundingOptIn}
        onOptInChange={setFoundingOptIn}
      />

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
            const activeSlabs = getActivePlanSlabs(plan);
            const cardOverrideId = cardSlabOverrides[plan.id] || null;
            const cycleMeta = resolvePriceForCycle(plan, billingCycle, cardOverrideId);
            const isHighlightedFromUrl =
              Boolean(initialPlanSlug) &&
              plan.slug.toLowerCase() === initialPlanSlug?.toLowerCase();
            const activeMatch = activeBaseByPlanId.get(plan.id) ?? null;
            const pendingMatch =
              !activeMatch && !plan.is_default_free
                ? (pendingPlansByPlanId[plan.id] ?? null)
                : null;
            const isCurrentBasePlan = Boolean(
              activeMatch ||
                (user &&
                  !hasActivePaidPlan &&
                  !hasAnyPendingPaidBasePlan &&
                  partnerEligibility.isKycVerified &&
                  plan.is_default_free)
            );
            const isPendingBasePlan = Boolean(pendingMatch);
            const pendingRefLabel =
              pendingMatch?.intentCode || pendingMatch?.utrRef || null;
            const isPopularPaid = !plan.is_default_free && plan.is_popular;
            const isPlanExpanded = Boolean(expandedPlanIds[plan.id]);
            const perks = plan.displayPerks || [];
            const extraPerkCount = Math.max(0, perks.length - 5);

            const candidateMonthlyPrice =
              findMonthlyBaselinePrice(plan) || plan.price_inr;
            const candidateIsAllInOne =
              !plan.is_default_free &&
              ((plan.applicable_root_keys || []).includes('*') ||
                (plan.applicable_root_keys || []).length >= 5 ||
                /all[-_ ]?in[-_ ]?one|pro/i.test(
                  `${plan.slug} ${plan.title}`
                ));
            const isUpgradeOverCurrent = Boolean(
              activeBasePlanMeta &&
                !plan.is_default_free &&
                (candidateMonthlyPrice > activeBasePlanMeta.priceInr ||
                  (candidateIsAllInOne && !activeBasePlanMeta.isAllInOne))
            );
            const canRenewCurrentPlan = Boolean(
              activeMatch &&
                !plan.is_default_free &&
                activeMatch.daysLeft <= 7
            );
            const isPlanCtaDisabled = Boolean(
              checkingOutPlanId === plan.id ||
                (isCurrentBasePlan && !canRenewCurrentPlan) ||
                (user &&
                  (hasActivePaidPlan || hasAnyPendingPaidBasePlan) &&
                  plan.is_default_free)
            );

            return (
              <div
                key={plan.id}
                data-testid={`pricing-card-${plan.slug}`}
                className={`relative flex flex-col justify-between rounded-2xl border p-4 sm:p-6 transition-all ${
                  isCurrentBasePlan
                    ? 'border-2 border-emerald-500/70 bg-[var(--ps-surface)] ring-2 ring-emerald-500/15 shadow-md'
                    : isPendingBasePlan
                      ? 'border-2 border-amber-500/75 bg-[var(--ps-surface)] ring-2 ring-amber-500/15 shadow-md'
                      : isHighlightedFromUrl
                        ? 'border-2 border-[var(--ps-accent)] bg-[var(--ps-surface)] ring-2 ring-[var(--ps-accent)]/25 shadow-md'
                        : isPopularPaid
                          ? 'border-2 border-[var(--ps-accent)] bg-[var(--ps-surface)] shadow-md'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xs'
                }`}
              >
                {isCurrentBasePlan ? (
                  <div
                    data-testid={`pricing-current-plan-badge-${plan.slug}`}
                    className="absolute -top-3 right-4 inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white shadow-xs"
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    <span>
                      {activeMatch
                        ? `Current Plan · Active (${activeMatch.daysLeft}d left)`
                        : 'Current Plan · Active'}
                    </span>
                  </div>
                ) : isPendingBasePlan ? (
                  <div
                    data-testid={`pricing-pending-plan-badge-${plan.slug}`}
                    className="absolute -top-3 right-4 inline-flex items-center gap-1 rounded-full bg-amber-600 px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white shadow-xs"
                  >
                    <Clock className="h-3 w-3" />
                    <span>
                      {pendingMatch?.isUnderReview
                        ? 'Pending Approval'
                        : 'Verification in Progress'}
                    </span>
                  </div>
                ) : (
                  isPopularPaid && (
                    <div className="absolute -top-3 right-4 inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)] px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent-fg)] shadow-xs">
                      <Star className="h-3 w-3 fill-current" />
                      <span>Most Popular</span>
                    </div>
                  )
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
                      {isPendingBasePlan && pendingRefLabel && (
                        <span className="rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300">
                          Ref: {pendingRefLabel}
                        </span>
                      )}
                      {!plan.is_default_free &&
                        !isPendingBasePlan &&
                        !isCurrentBasePlan &&
                        plan.trial_days > 0 &&
                        (!user ||
                          (isTrialEligible &&
                            !hasActivePaidPlan &&
                            !hasAnyPendingPaidBasePlan)) && (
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

                  {/* Price Block: Period Total Primary Headline + Per-Day Secondary Sub-line + Per-Card Period Selector */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-baseline gap-1.5">
                        <span className="font-mono text-2xl sm:text-3xl font-extrabold tabular-nums tracking-tight text-[var(--ps-text)]">
                          {plan.is_default_free
                            ? 'Free'
                            : `₹${cycleMeta.priceInr.toLocaleString('en-IN')}`}
                        </span>
                        <span className="text-xs font-medium text-[var(--ps-text-muted)]">
                          {cycleMeta.durationLabel}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[var(--ps-accent)]">
                          {cycleMeta.perDayLabel}
                        </span>
                        {cycleMeta.savingsPercent > 0 && (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                            -{cycleMeta.savingsPercent}%
                          </span>
                        )}
                      </div>
                    </div>

                    {!plan.is_default_free && activeSlabs.length >= 2 && (
                      <div
                        role="group"
                        aria-label={`${plan.title} billing periods`}
                        data-testid={`pricing-card-period-switcher-${plan.slug}`}
                        className="flex flex-wrap items-center gap-1 pt-2 border-t border-[var(--ps-border)]/70"
                      >
                        {activeSlabs.map((slab) => {
                          const slabMeta = resolvePriceForSlab(plan, slab);
                          const isSelected = cycleMeta.matchedSlabId === slab.id;
                          return (
                            <button
                              key={slab.id}
                              type="button"
                              onClick={() =>
                                setCardSlabOverrides((prev) => ({
                                  ...prev,
                                  [plan.id]: slab.id,
                                }))
                              }
                              className={`h-7 rounded-lg px-2 text-[10.5px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                                  : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              <span>{slabMeta.shortPeriodTag}</span>
                              {slabMeta.savingsPercent > 0 && (
                                <span
                                  className={`text-[9.5px] font-extrabold ${
                                    isSelected
                                      ? 'opacity-90'
                                      : 'text-emerald-700 dark:text-emerald-300'
                                  }`}
                                >
                                  -{slabMeta.savingsPercent}%
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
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
                    !isPendingBasePlan &&
                    !isCurrentBasePlan &&
                    plan.trial_days > 0 &&
                    (!user ||
                      (isTrialEligible &&
                        !hasActivePaidPlan &&
                        !hasAnyPendingPaidBasePlan)) && (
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

                  {isPendingBasePlan ? (
                    <Link
                      href="/activity?tab=payments"
                      data-testid={`pricing-card-pending-cta-${plan.slug}`}
                      className="min-h-[44px] w-full rounded-xl border border-amber-500/50 bg-amber-500/12 px-4 text-xs font-extrabold text-amber-800 dark:text-amber-200 hover:bg-amber-500/20 inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      <span>Payment Under Review · View Activity →</span>
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled={isPlanCtaDisabled}
                      onClick={() =>
                        void handleSubscribeCheckout(plan, cycleMeta.matchedSlabId)
                      }
                      data-testid={`pricing-card-cta-${plan.slug}`}
                      className={`min-h-[44px] w-full rounded-xl px-4 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-opacity ${
                        isPlanCtaDisabled
                          ? 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] cursor-not-allowed opacity-75'
                          : isPopularPaid || isHighlightedFromUrl || canRenewCurrentPlan
                            ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 cursor-pointer'
                            : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer'
                      }`}
                    >
                      {checkingOutPlanId === plan.id && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      {isCurrentBasePlan && !canRenewCurrentPlan && (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      )}
                      <span>
                        {isCurrentBasePlan
                          ? canRenewCurrentPlan
                            ? `Renew Plan · ₹${cycleMeta.priceInr.toLocaleString('en-IN')}`
                            : 'Active Plan'
                          : plan.is_default_free
                            ? user
                              ? 'Included Free Baseline'
                              : 'Get Started Free'
                            : user &&
                                isEligibilityLoaded &&
                                !partnerEligibility.isKycVerified
                              ? `Verify & Subscribe · ₹${cycleMeta.priceInr.toLocaleString('en-IN')}`
                              : user && hasActivePaidPlan
                                ? isUpgradeOverCurrent
                                  ? `Upgrade Plan · ₹${cycleMeta.priceInr.toLocaleString('en-IN')}`
                                  : `Switch Plan · ₹${cycleMeta.priceInr.toLocaleString('en-IN')}`
                                : `Subscribe ₹${cycleMeta.priceInr.toLocaleString('en-IN')}`}
                      </span>
                      {!isPlanCtaDisabled && <ArrowRight className="h-3.5 w-3.5" />}
                    </button>
                  )}

                  {user && canOpenOwnerPlansDesk && !plan.is_default_free && (
                    <Link
                      href={`/workspace/owner?tab=plans_trials&plan=${encodeURIComponent(
                        plan.slug
                      )}&cycle=${encodeURIComponent(cycleMeta.effectiveCycle)}`}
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
        const anyVehicleSlots = filteredPlans.some((p) => {
          const slots = resolvePlanVehicleSlots(p);
          return slots.unlimited || slots.value > 0;
        });
        const anySeatBuilder = filteredPlans.some(
          (p) => resolvePlanVehicleSlots(p).hasSeatBuilder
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
        const anyYoutube = filteredPlans.some(
          (p) => p.planState.allow_listing_youtube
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
            <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[var(--ps-border)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-[var(--ps-accent)]" />
                  <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
                    Side-by-Side Plan Comparison
                  </h2>
                </div>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  {STANDARD_DURATION_NOTE}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full lg:w-auto">
                <div
                  role="group"
                  aria-label="Comparison billing period"
                  data-testid="pricing-comparison-period-switcher"
                  className="inline-flex flex-nowrap items-center gap-1 max-w-full overflow-x-auto no-scrollbar rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1"
                >
                  {(
                    [
                      { id: 'monthly', label: 'Monthly (30d)' },
                      { id: 'quarterly', label: 'Quarterly (90d)' },
                      { id: 'yearly', label: 'Annual (360d)' },
                      { id: 'all', label: 'All Periods' },
                    ] as const
                  ).map((opt) => {
                    const active = comparisonPeriod === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setComparisonPeriod(opt.id)}
                        className={`h-8 shrink-0 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                            : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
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
                    {filteredPlans.map((plan) => {
                      const tableActiveMatch =
                        activeBaseByPlanId.get(plan.id) ?? null;
                      const isTableCurrentPlan = Boolean(
                        tableActiveMatch ||
                          (user &&
                            !hasActivePaidPlan &&
                            !hasAnyPendingPaidBasePlan &&
                            partnerEligibility.isKycVerified &&
                            plan.is_default_free)
                      );
                      const isTablePendingPlan = Boolean(
                        !isTableCurrentPlan &&
                          !plan.is_default_free &&
                          pendingPlansByPlanId[plan.id]
                      );
                      return (
                        <th
                          key={plan.id}
                          className="py-3.5 px-4 font-extrabold text-[var(--ps-text)]"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{plan.title}</span>
                            {isTableCurrentPlan ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-600 px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider text-white">
                                Current Plan · Active
                              </span>
                            ) : isTablePendingPlan ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-600 px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider text-white">
                                <Clock className="h-2.5 w-2.5" />
                                <span>Pending Approval</span>
                              </span>
                            ) : (
                              !plan.is_default_free &&
                              plan.is_popular && (
                                <Star className="h-3.5 w-3.5 text-[var(--ps-accent)] fill-current" />
                              )
                            )}
                          </div>
                          <div className="mt-0.5 text-[10.5px] font-medium text-[var(--ps-text-muted)]">
                            {plan.roleVerticalBadge}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ps-border)]/70">
                  {/* Row 1: Period Price */}
                  <tr className="bg-[var(--ps-accent)]/6">
                    <td className="py-3 px-4 font-extrabold text-[var(--ps-text)] align-top">
                      <div>Period Price</div>
                      <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                        {comparisonPeriod === 'all'
                          ? 'All configured billing slabs'
                          : 'Selected billing cycle'}
                      </div>
                    </td>
                    {filteredPlans.map((p) => {
                      if (p.is_default_free) {
                        return (
                          <td key={p.id} className="py-3 px-4 align-top">
                            <span className="font-bold text-emerald-700 dark:text-emerald-300">
                              Free Forever
                            </span>
                          </td>
                        );
                      }

                      if (comparisonPeriod === 'all') {
                        const slabs = getActivePlanSlabs(p);
                        return (
                          <td key={p.id} className="py-3 px-4 align-top">
                            <div className="space-y-1">
                              {slabs.map((slab) => {
                                const meta = resolvePriceForSlab(p, slab);
                                return (
                                  <div
                                    key={slab.id}
                                    className="flex flex-wrap items-center gap-1.5"
                                  >
                                    <span className="font-mono font-extrabold text-[var(--ps-text)]">
                                      ₹{meta.priceInr.toLocaleString('en-IN')}
                                    </span>
                                    <span className="text-[11px] text-[var(--ps-text-muted)]">
                                      / {meta.shortPeriodTag}
                                    </span>
                                    {meta.savingsPercent > 0 && (
                                      <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                                        -{meta.savingsPercent}%
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        );
                      }

                      const cycleMeta = resolvePriceForCycle(p, comparisonPeriod);
                      return (
                        <td key={p.id} className="py-3 px-4 align-top">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-sm font-extrabold text-[var(--ps-text)]">
                              ₹{cycleMeta.priceInr.toLocaleString('en-IN')}
                            </span>
                            <span className="text-[11px] text-[var(--ps-text-muted)]">
                              / {cycleMeta.shortPeriodTag}
                            </span>
                            {cycleMeta.savingsPercent > 0 && (
                              <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                                -{cycleMeta.savingsPercent}%
                              </span>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>

                  {/* Row 2: Effective Per-Day Cost */}
                  <tr>
                    <td className="py-3 px-4 font-bold text-[var(--ps-text)] align-top">
                      <div>Effective Per-Day Cost</div>
                      <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                        1 mo = 30d · 1 yr = 360d
                      </div>
                    </td>
                    {filteredPlans.map((p) => {
                      if (p.is_default_free) {
                        return (
                          <td
                            key={p.id}
                            className="py-3 px-4 font-mono font-bold text-[var(--ps-accent)] align-top"
                          >
                            ₹0 / day
                          </td>
                        );
                      }

                      if (comparisonPeriod === 'all') {
                        const slabs = getActivePlanSlabs(p);
                        return (
                          <td key={p.id} className="py-3 px-4 align-top">
                            <div className="space-y-1">
                              {slabs.map((slab) => {
                                const meta = resolvePriceForSlab(p, slab);
                                return (
                                  <div
                                    key={slab.id}
                                    className="flex items-center gap-1.5"
                                  >
                                    <span className="font-mono font-bold text-[var(--ps-accent)]">
                                      {meta.perDayLabel}
                                    </span>
                                    <span className="text-[10.5px] text-[var(--ps-text-muted)]">
                                      ({meta.shortPeriodTag})
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        );
                      }

                      const cycleMeta = resolvePriceForCycle(p, comparisonPeriod);
                      return (
                        <td
                          key={p.id}
                          className="py-3 px-4 font-mono font-bold text-[var(--ps-accent)] align-top"
                        >
                          {cycleMeta.perDayLabel}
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

                  {anyVehicleSlots && (
                    <tr data-testid="pricing-matrix-row-vehicle-slots">
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>Vehicle &amp; Fleet Slots</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Account-wide
                        </div>
                      </td>
                      {filteredPlans.map((p) => {
                        const slots = resolvePlanVehicleSlots(p);
                        return (
                          <td key={p.id} className="py-3 px-4 font-mono font-bold">
                            {slots.unlimited ? (
                              <span>Unlimited</span>
                            ) : slots.value > 0 ? (
                              <span>{slots.value}</span>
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

                  {anySeatBuilder && (
                    <tr data-testid="pricing-matrix-row-seat-builder">
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>2D Seat Map Builder</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Bus, coach &amp; venue seating layouts
                        </div>
                      </td>
                      {filteredPlans.map((p) => {
                        const slots = resolvePlanVehicleSlots(p);
                        return (
                          <td key={p.id} className="py-3 px-4">
                            {slots.hasSeatBuilder ? (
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
                        );
                      })}
                    </tr>
                  )}

                  {anyShopItems && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>Shop Catalogue &amp; SKU Scan</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Per shop · includes barcode scan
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
                        <div>Restaurant Menu &amp; Dining</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Per restaurant
                        </div>
                      </td>
                      {filteredPlans.map((p) => (
                        <td key={p.id} className="py-3 px-4 font-mono font-bold">
                          {p.planState.restaurant_menu_ordering &&
                          (p.planState.max_menu_items.unlimited ||
                            p.planState.max_menu_items.value > 0) ? (
                            `${formatQuotaLabel(p.planState.max_menu_items)} dishes${
                              p.planState.restaurant_table_booking
                                ? ' + Tables'
                                : ''
                            }`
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
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)] align-top">
                        <div>Online Bookings &amp; Venues</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Per listing · granular modules
                        </div>
                      </td>
                      {filteredPlans.map((p) => {
                        const bookingLabels = formatBookingSubModuleChips(
                          p.planState
                        );
                        return (
                          <td key={p.id} className="py-3 px-4 align-top">
                            {bookingLabels.length > 0 ? (
                              <ul className="space-y-1">
                                {bookingLabels.map((label) => (
                                  <li
                                    key={label}
                                    className="inline-flex w-full items-start gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300 leading-snug"
                                  >
                                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                    <span>{label}</span>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[var(--ps-text-muted)]">
                                <Minus className="h-4 w-4" />
                              </span>
                            )}
                          </td>
                        );
                      })}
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

                  {anyYoutube && (
                    <tr>
                      <td className="py-3 px-4 font-bold text-[var(--ps-text)]">
                        <div>YouTube Video Embeds</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Listing showcase &amp; item demo videos
                        </div>
                      </td>
                      {filteredPlans.map((p) => {
                        const enabled = p.planState.allow_listing_youtube;
                        const cap = p.planState.max_youtube_videos_per_listing;
                        const itemSuffix = p.planState.allow_product_youtube
                          ? ' + Item Videos'
                          : '';
                        const label = !enabled
                          ? null
                          : cap.unlimited
                            ? `Unlimited${itemSuffix}`
                            : cap.value > 0
                              ? `Up to ${cap.value}/listing${itemSuffix}`
                              : `Included${itemSuffix}`;
                        return (
                          <td key={p.id} className="py-3 px-4 font-medium">
                            {label ? (
                              <span className="text-[var(--ps-text)]">
                                {label}
                              </span>
                            ) : (
                              <span className="text-[var(--ps-text-muted)]">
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
                        <div>Counter POS Desk &amp; Barcode Billing</div>
                        <div className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                          Camera &amp; USB scan · 80mm receipts
                        </div>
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

      {/* Dedicated Stackable Add-Ons Section (strictly hidden if 0 active add-ons exist) */}
      {stackableAddons.length > 0 && (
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
                        : normType === 'vehicle_pack' ||
                            normType === 'vehicle_slots' ||
                            normType === 'fleet_pack'
                          ? Car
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

            const ownedQty = userPlanSnapshot.activeAddonCounts[addon.id] || 0;
            const pendingAddon = pendingPlansByPlanId[addon.id] ?? null;
            const isPendingAddon = Boolean(pendingAddon);
            const pendingAddonRef =
              pendingAddon?.intentCode || pendingAddon?.utrRef || null;
            const isMaxStacked =
              ownedQty > 0 && ownedQty >= addon.max_stack_qty;
            const canBuyAnother =
              ownedQty > 0 &&
              addon.max_stack_qty > 1 &&
              ownedQty < addon.max_stack_qty;

            return (
              <div
                key={addon.slug}
                data-testid={`pricing-addon-card-${addon.slug}`}
                className={`flex flex-col justify-between rounded-2xl border p-4 space-y-4 ${
                  ownedQty > 0
                    ? 'border-emerald-500/45 bg-[var(--ps-bg)]'
                    : isPendingAddon
                      ? 'border-amber-500/60 bg-[var(--ps-bg)] ring-1 ring-amber-500/15'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-accent)]">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      {ownedQty > 0 && (
                        <span
                          data-testid={`pricing-addon-active-badge-${addon.slug}`}
                          className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-extrabold text-white"
                        >
                          <CheckCircle2 className="h-2.5 w-2.5" />
                          <span>
                            {ownedQty > 1 ? `Active · ${ownedQty}×` : 'Active'}
                          </span>
                        </span>
                      )}
                      {isPendingAddon && (
                        <span
                          data-testid={`pricing-addon-pending-badge-${addon.slug}`}
                          className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-2 py-0.5 text-[10px] font-extrabold text-white"
                        >
                          <Clock className="h-2.5 w-2.5" />
                          <span>Pending Approval</span>
                        </span>
                      )}
                      <span className="rounded-full border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/10 px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent)]">
                        {addon.badge}
                      </span>
                    </div>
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
                    {isPendingAddon && pendingAddonRef && (
                      <span className="rounded-md border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300">
                        Ref: {pendingAddonRef}
                      </span>
                    )}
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

                  {isPendingAddon ? (
                    <Link
                      href="/activity?tab=payments"
                      data-testid={`pricing-addon-pending-cta-${addon.slug}`}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-amber-500/50 bg-amber-500/12 px-3 py-2 text-center text-[11px] font-extrabold text-amber-800 dark:text-amber-200 hover:bg-amber-500/20 transition-colors"
                    >
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      <span>Payment Under Review · View Activity →</span>
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled={Boolean(isBusy || isMaxStacked)}
                      data-testid={`pricing-addon-cta-${addon.slug}`}
                      onClick={() => {
                        if (isMaxStacked) return;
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
                      className={`inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-extrabold transition-colors ${
                        isMaxStacked
                          ? 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] cursor-not-allowed opacity-75'
                          : 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)] cursor-pointer disabled:opacity-60'
                      }`}
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : isMaxStacked ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {isMaxStacked
                          ? 'Active · Max Stacked'
                          : canBuyAnother
                            ? '+ Buy Another Pack'
                            : 'Stack Add-On'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
      )}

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
            const target = paymentModalMeta.fastTrackTarget ?? 'owner';
            const needsFastTrack =
              partnerEligibility.isKycVerified &&
              ((target === 'owner' && !partnerEligibility.hasOwnerHat) ||
                (target === 'advertiser' &&
                  !partnerEligibility.hasAdvertiserHat));

            setPaymentIntent(null);
            setPaymentModalMeta(null);

            if (needsFastTrack) {
              void ensureFastTrackPartnerWorkspace(target).then(() => {
                void loadUserSubscriptionState();
              });
              setNotice({
                type: 'success',
                text: `Payment proof submitted & your ${target === 'advertiser' ? 'Advertiser Desk' : 'Owner Workspace'} is unlocked!`,
              });
            } else {
              void loadUserSubscriptionState();
              setNotice({
                type: 'success',
                text: 'Payment proof submitted! Your subscription will activate once verified.',
              });
            }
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
