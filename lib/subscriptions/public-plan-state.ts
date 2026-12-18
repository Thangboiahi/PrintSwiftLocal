/**
 * DD oodle — Public User Subscription & Pending Checkout State Engine
 *
 * Pure TypeScript + Supabase client helper shared across public routes:
 *   - `/pricing` (`app/pricing/page.tsx`, `components/pricing/PricingComparisonClient.tsx`)
 *   - `/` Homepage (`app/page.tsx`, `components/home/LandingClient.tsx`, `components/home/useHomepageDirectSubscribe.ts`)
 *   - `/profile` (`app/profile/page.tsx`)
 *
 * Strictly zero `/admin` or `/workspace` imports (v23b public bundle isolation).
 */

import type { SupabaseClient } from '@supabase/supabase-js';

export const PENDING_SUBSCRIPTION_STATUSES = new Set<string>([
  'pending_verification',
]);

export const PENDING_PAYMENT_INTENT_STATUSES = new Set<string>([
  'pending_manual',
  'submitted',
  'pending_verification',
  'utr_submitted',
]);

export const UNDER_REVIEW_PAYMENT_INTENT_STATUSES = new Set<string>([
  'pending_manual',
  'submitted',
  'pending_verification',
  'utr_submitted',
]);

export const TERMINAL_PAYMENT_INTENT_STATUSES = new Set<string>([
  'succeeded',
  'failed',
  'rejected',
  'refunded',
  'cancelled',
  'expired',
]);

export interface ActiveBasePlanInfo {
  subscriptionId: string;
  planId: string;
  planSlug: string;
  title: string;
  priceInr: number;
  isTrial: boolean;
  isAllInOne: boolean;
  expiresAt: string | null;
  daysLeft: number;
  endMs: number;
}

export interface PendingPlanCheckoutInfo {
  planId: string;
  planTitle: string | null;
  planSlug: string | null;
  isAddon: boolean;
  isDefaultFree: boolean;
  subscriptionId: string | null;
  intentId: string | null;
  intentCode: string | null;
  utrRef: string | null;
  status: string;
  amountInr: number | null;
  createdAt: string | null;
  isUnderReview: boolean;
}

export interface PublicUserPlanSnapshot {
  activeBasePlans: ActiveBasePlanInfo[];
  activeBasePlanIds: string[];
  activeAddonCounts: Record<string, number>;
  activeAddonIds: string[];
  pendingPlansByPlanId: Record<string, PendingPlanCheckoutInfo>;
  pendingBasePlanIds: string[];
  pendingAddonPlanIds: string[];
  pendingCheckouts: PendingPlanCheckoutInfo[];
}

export const EMPTY_PUBLIC_USER_PLAN_SNAPSHOT: PublicUserPlanSnapshot = {
  activeBasePlans: [],
  activeBasePlanIds: [],
  activeAddonCounts: {},
  activeAddonIds: [],
  pendingPlansByPlanId: {},
  pendingBasePlanIds: [],
  pendingAddonPlanIds: [],
  pendingCheckouts: [],
};

export function isSubscriptionPaymentPurpose(purpose: unknown): boolean {
  const p = String(purpose || '').trim().toLowerCase();
  if (!p) return false;
  if (p.endsWith('_subscription')) return true;
  if (
    p.includes('subscription') ||
    p.includes('addon') ||
    p.includes('add_on') ||
    p.includes('plan_upgrade') ||
    p.includes('plan_purchase') ||
    p === 'plan'
  ) {
    return true;
  }
  return false;
}

export function isPendingPaymentIntentStatus(
  status: unknown,
  utrRef?: unknown
): boolean {
  const s = String(status || '').trim().toLowerCase();
  if (TERMINAL_PAYMENT_INTENT_STATUSES.has(s)) return false;
  if (PENDING_PAYMENT_INTENT_STATUSES.has(s)) return true;
  if (typeof utrRef === 'string' && utrRef.trim().length > 0) return true;
  return false;
}

export function isPendingSubscriptionStatus(status: unknown): boolean {
  const s = String(status || '').trim().toLowerCase();
  return PENDING_SUBSCRIPTION_STATUSES.has(s);
}

function extractEmbeddedPlan(
  row: Record<string, unknown>
): Record<string, unknown> | null {
  const raw = row.plan ?? row.subscription_plans;
  if (!raw) return null;
  if (Array.isArray(raw)) {
    const first = raw[0];
    return first && typeof first === 'object'
      ? (first as Record<string, unknown>)
      : null;
  }
  return typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
}

function isPlanRowAddon(rawPlan: Record<string, unknown> | null): boolean {
  if (!rawPlan) return false;
  if (rawPlan.is_addon === true) return true;
  const scope = String(rawPlan.plan_scope || '').trim().toLowerCase();
  if (scope === 'addon_pack') return true;
  const slug = String(rawPlan.slug || '').trim().toLowerCase();
  if (slug.startsWith('addon_') || slug.startsWith('addon-')) return true;
  return false;
}

export interface KnownPlanRef {
  id: string;
  title?: string | null;
  slug?: string | null;
  isAddon?: boolean;
  isDefaultFree?: boolean;
}

/**
 * Pure deterministic aggregator for active base plans, active add-ons, and
 * in-process/pending checkouts across `user_subscriptions` + `payment_intents`.
 */
export function buildPublicUserPlanSnapshot(
  subRows: Array<Record<string, unknown>>,
  intentRows: Array<Record<string, unknown>>,
  knownPlans: KnownPlanRef[] = [],
  nowMs: number = Date.now()
): PublicUserPlanSnapshot {
  const knownById = new Map<string, KnownPlanRef>();
  for (const kp of knownPlans) {
    if (kp.id) knownById.set(kp.id, kp);
  }

  // Index all user_subscriptions by id so payment_intents.reference_id resolves cleanly
  const subById = new Map<
    string,
    {
      id: string;
      planId: string;
      planTitle: string | null;
      planSlug: string | null;
      isAddon: boolean;
      isDefaultFree: boolean;
      status: string;
      createdAt: string | null;
      priceInr: number | null;
    }
  >();

  const activeBaseByPlanId = new Map<string, ActiveBasePlanInfo>();
  const activeAddonCounts: Record<string, number> = {};
  const activeSubGuardByPlanId = new Map<
    string,
    Array<{ createdAtMs: number; paymentRef: string; adminNotes: string }>
  >();

  for (const row of subRows) {
    const subId = String(row.id || '').trim();
    const rawPlan = extractEmbeddedPlan(row);
    const planId = String(rawPlan?.id || row.plan_id || '').trim();
    const known = planId ? knownById.get(planId) : undefined;
    const statusLower = String(row.status || '').trim().toLowerCase();
    const isAddon = rawPlan
      ? isPlanRowAddon(rawPlan)
      : Boolean(known?.isAddon);
    const isDefaultFree = rawPlan
      ? Boolean(rawPlan.is_default_free)
      : Boolean(known?.isDefaultFree);
    const planSlug =
      typeof rawPlan?.slug === 'string' && rawPlan.slug.trim()
        ? rawPlan.slug.trim()
        : (known?.slug ?? null);
    const planTitle =
      typeof rawPlan?.title === 'string' && rawPlan.title.trim()
        ? rawPlan.title.trim()
        : typeof rawPlan?.name === 'string' && rawPlan.name.trim()
          ? rawPlan.name.trim()
          : (known?.title ?? null);
    const priceInr =
      rawPlan && rawPlan.price_inr != null && Number.isFinite(Number(rawPlan.price_inr))
        ? Math.max(0, Number(rawPlan.price_inr))
        : null;
    const createdAt =
      typeof row.created_at === 'string' && row.created_at
        ? row.created_at
        : typeof row.starts_at === 'string' && row.starts_at
          ? row.starts_at
          : null;

    if (subId && planId) {
      subById.set(subId, {
        id: subId,
        planId,
        planTitle,
        planSlug,
        isAddon,
        isDefaultFree,
        status: statusLower,
        createdAt,
        priceInr,
      });
    }

    if (!planId) continue;

    if (statusLower === 'active' || statusLower === 'trialing') {
      const expStr =
        typeof row.ends_at === 'string' && row.ends_at
          ? row.ends_at
          : typeof row.expires_at === 'string' && row.expires_at
            ? row.expires_at
            : null;
      const endMs = expStr ? Date.parse(expStr) : Number.NaN;
      if (expStr && (!Number.isFinite(endMs) || endMs <= nowMs)) {
        continue;
      }

      const activeCreatedMs = createdAt ? Date.parse(createdAt) : Number.NaN;
      const paymentRef = String(
        row.payment_ref || row.payment_reference || ''
      )
        .trim()
        .toLowerCase();
      const adminNotes = String(row.admin_notes || '').toLowerCase();
      const guardList = activeSubGuardByPlanId.get(planId) ?? [];
      guardList.push({
        createdAtMs: activeCreatedMs,
        paymentRef,
        adminNotes,
      });
      activeSubGuardByPlanId.set(planId, guardList);

      if (isAddon) {
        const qty = Math.max(1, Math.round(Number(row.stack_quantity || 1)));
        activeAddonCounts[planId] = (activeAddonCounts[planId] || 0) + qty;
        continue;
      }

      if (isDefaultFree) continue;

      const resolvedEndMs = Number.isFinite(endMs)
        ? endMs
        : nowMs + 30 * 86400000;
      const daysLeft = Math.max(
        0,
        Math.ceil((resolvedEndMs - nowMs) / 86400000)
      );
      const rootKeys = Array.isArray(rawPlan?.applicable_root_keys)
        ? (rawPlan?.applicable_root_keys as unknown[]).map((k) => String(k))
        : [];
      const resolvedTitle = planTitle || 'Active Plan';
      const resolvedSlug = planSlug || '';
      const isAllInOne =
        rootKeys.includes('*') ||
        rootKeys.length >= 5 ||
        /all[-_ ]?in[-_ ]?one|pro/i.test(`${resolvedSlug} ${resolvedTitle}`);

      const candidate: ActiveBasePlanInfo = {
        subscriptionId: subId,
        planId,
        planSlug: resolvedSlug,
        title: resolvedTitle,
        priceInr: priceInr ?? 0,
        isTrial: statusLower === 'trialing',
        isAllInOne,
        expiresAt: expStr,
        daysLeft,
        endMs: resolvedEndMs,
      };

      const existing = activeBaseByPlanId.get(planId);
      if (!existing || candidate.endMs > existing.endMs) {
        activeBaseByPlanId.set(planId, candidate);
      }
    }
  }

  const activeBasePlans = Array.from(activeBaseByPlanId.values()).sort(
    (a, b) => b.endMs - a.endMs
  );
  const activeBasePlanIds = activeBasePlans.map((p) => p.planId);
  const activeBaseIdSet = new Set(activeBasePlanIds);
  const activeAddonIds = Object.keys(activeAddonCounts).filter(
    (id) => activeAddonCounts[id] > 0
  );

  const SAME_SESSION_GRACE_MS = 5 * 60 * 1000;
  const isSupersededByActiveSub = (
    planId: string,
    pendingCreatedAt: string | null,
    intentCode: string | null,
    utrRef: string | null
  ): boolean => {
    const activeList = activeSubGuardByPlanId.get(planId);
    if (!activeList || activeList.length === 0) return false;
    const normCode = (intentCode || '').trim().toLowerCase();
    const normUtr = (utrRef || '').trim().toLowerCase();
    const pendingTs = pendingCreatedAt
      ? Date.parse(pendingCreatedAt)
      : Number.NaN;

    for (const activeSub of activeList) {
      if (
        normCode &&
        (activeSub.paymentRef === normCode ||
          activeSub.adminNotes.includes(normCode))
      ) {
        return true;
      }
      if (
        normUtr &&
        (activeSub.paymentRef === normUtr ||
          activeSub.adminNotes.includes(normUtr))
      ) {
        return true;
      }
      if (Number.isFinite(activeSub.createdAtMs)) {
        if (
          !Number.isFinite(pendingTs) ||
          activeSub.createdAtMs >= pendingTs - SAME_SESSION_GRACE_MS
        ) {
          return true;
        }
      }
    }
    return false;
  };

  // Track subscription references whose payment intent ended in a terminal/abandoned state
  const closedSubIds = new Set<string>();
  const pendingPlansByPlanId: Record<string, PendingPlanCheckoutInfo> = {};

  for (const intent of intentRows) {
    if (!isSubscriptionPaymentPurpose(intent.purpose)) continue;

    const statusLower = String(intent.status || '').trim().toLowerCase();
    const refId = String(intent.reference_id || '').trim();
    const utrRef =
      typeof intent.upi_utr_ref === 'string' && intent.upi_utr_ref.trim()
        ? intent.upi_utr_ref.trim()
        : null;
    const intentCode =
      typeof intent.intent_code === 'string' && intent.intent_code.trim()
        ? intent.intent_code.trim()
        : null;

    if (TERMINAL_PAYMENT_INTENT_STATUSES.has(statusLower)) {
      if (refId) closedSubIds.add(refId);
      continue;
    }

    // Reject unpaid abandoned drafts (`awaiting_payment`, `pending`, `created`) with no UTR
    if (!isPendingPaymentIntentStatus(statusLower, utrRef)) {
      if (refId) closedSubIds.add(refId);
      continue;
    }

    const linkedSub = refId ? subById.get(refId) : undefined;
    // Skip if the linked subscription row is already active/trialing
    if (
      linkedSub &&
      (linkedSub.status === 'active' || linkedSub.status === 'trialing')
    ) {
      continue;
    }

    const directKnown = !linkedSub && refId ? knownById.get(refId) : undefined;
    const resolvedPlanId = linkedSub?.planId || directKnown?.id || '';
    if (!resolvedPlanId) continue;

    const isDefaultFree = Boolean(
      linkedSub ? linkedSub.isDefaultFree : directKnown?.isDefaultFree
    );
    if (isDefaultFree) continue;

    const isAddon = Boolean(
      linkedSub ? linkedSub.isAddon : directKnown?.isAddon
    );
    const createdAt =
      typeof intent.created_at === 'string' && intent.created_at
        ? intent.created_at
        : (linkedSub?.createdAt ?? null);

    // Already-approved / superseded guard for both Base Plans and Add-Ons
    if (
      isSupersededByActiveSub(resolvedPlanId, createdAt, intentCode, utrRef)
    ) {
      continue;
    }

    const isUnderReview =
      UNDER_REVIEW_PAYMENT_INTENT_STATUSES.has(statusLower) || Boolean(utrRef);

    const entry: PendingPlanCheckoutInfo = {
      planId: resolvedPlanId,
      planTitle: linkedSub?.planTitle || directKnown?.title || null,
      planSlug: linkedSub?.planSlug || directKnown?.slug || null,
      isAddon,
      isDefaultFree: false,
      subscriptionId: linkedSub?.id || null,
      intentId: typeof intent.id === 'string' ? intent.id : null,
      intentCode,
      utrRef,
      status: statusLower,
      amountInr:
        intent.amount_inr != null && Number.isFinite(Number(intent.amount_inr))
          ? Math.max(0, Number(intent.amount_inr))
          : (linkedSub?.priceInr ?? null),
      createdAt,
      isUnderReview,
    };

    const existing = pendingPlansByPlanId[resolvedPlanId];
    if (
      !existing ||
      (entry.isUnderReview && !existing.isUnderReview) ||
      (entry.isUnderReview === existing.isUnderReview &&
        Date.parse(entry.createdAt || '') > Date.parse(existing.createdAt || ''))
    ) {
      pendingPlansByPlanId[resolvedPlanId] = entry;
    }
  }

  // Only capture explicitly pending_verification subscription rows not matched via payment_intents
  // (never revive abandoned unpaid `pending` / `awaiting_payment` drafts)
  for (const sub of subById.values()) {
    if (!isPendingSubscriptionStatus(sub.status)) continue;
    if (closedSubIds.has(sub.id)) continue;
    if (sub.isDefaultFree) continue;
    if (isSupersededByActiveSub(sub.planId, sub.createdAt, null, null)) continue;
    if (pendingPlansByPlanId[sub.planId]) continue;

    pendingPlansByPlanId[sub.planId] = {
      planId: sub.planId,
      planTitle: sub.planTitle,
      planSlug: sub.planSlug,
      isAddon: sub.isAddon,
      isDefaultFree: false,
      subscriptionId: sub.id,
      intentId: null,
      intentCode: null,
      utrRef: null,
      status: sub.status,
      amountInr: sub.priceInr,
      createdAt: sub.createdAt,
      isUnderReview: true,
    };
  }

  const pendingCheckouts = Object.values(pendingPlansByPlanId).sort(
    (a, b) =>
      (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0)
  );
  const pendingBasePlanIds = pendingCheckouts
    .filter((p) => !p.isAddon && !activeBaseIdSet.has(p.planId))
    .map((p) => p.planId);
  const pendingAddonPlanIds = pendingCheckouts
    .filter((p) => p.isAddon)
    .map((p) => p.planId);

  return {
    activeBasePlans,
    activeBasePlanIds,
    activeAddonCounts,
    activeAddonIds,
    pendingPlansByPlanId,
    pendingBasePlanIds,
    pendingAddonPlanIds,
    pendingCheckouts,
  };
}

/**
 * Queries live `user_subscriptions` + `payment_intents` for the signed-in user
 * using strictly verified columns (no `metadata` column, no enum-fragile `.in()` filters).
 */
export async function fetchPublicUserPlanSnapshot(
  client: SupabaseClient,
  userId: string,
  knownPlans: KnownPlanRef[] = []
): Promise<PublicUserPlanSnapshot> {
  if (!userId) return EMPTY_PUBLIC_USER_PLAN_SNAPSHOT;

  const [subsRes, intentsRes] = await Promise.allSettled([
    client
      .from('user_subscriptions')
      .select(
        'id, plan_id, status, starts_at, ends_at, expires_at, stack_quantity, admin_notes, created_at, plan:subscription_plans(id, slug, name, title, price_inr, is_addon, is_default_free, plan_scope, applicable_root_keys)'
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(40),
    client
      .from('payment_intents')
      .select(
        'id, intent_code, purpose, reference_id, amount_inr, upi_utr_ref, status, expires_at, created_at'
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(30),
  ]);

  let subRows: Array<Record<string, unknown>> = [];
  if (subsRes.status === 'fulfilled' && !subsRes.value.error) {
    subRows = (subsRes.value.data || []) as unknown as Array<Record<string, unknown>>;
  } else {
    const fb = await client
      .from('user_subscriptions')
      .select(
        'id, plan_id, status, expires_at, created_at, plan:subscription_plans(id, slug, name, title, price_inr, is_addon, is_default_free)'
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(40);
    if (!fb.error && Array.isArray(fb.data)) {
      subRows = fb.data as unknown as Array<Record<string, unknown>>;
    }
  }

  const intentRows: Array<Record<string, unknown>> =
    intentsRes.status === 'fulfilled' &&
    !intentsRes.value.error &&
    Array.isArray(intentsRes.value.data)
      ? (intentsRes.value.data as unknown as Array<Record<string, unknown>>)
      : [];

  return buildPublicUserPlanSnapshot(subRows, intentRows, knownPlans);
}

export interface SortablePublicPlanMeta {
  id: string;
  isDefaultFree: boolean;
  sortOrder: number;
  priceInr: number;
}

/**
 * Strict deterministic ordering shared across `/pricing` Cards, `/pricing` Side-by-Side
 * Comparison Columns, and Homepage Featured Plans:
 *   1. Active / Trialing Paid Base Plans FIRST (all of them)
 *   2. In-Process / Pending Approval Paid Base Plans immediately after active plans
 *   3. Remaining Paid Base Plans sorted by `sort_order ASC`, `price_inr ASC`
 *   4. Default Free Tier (`is_default_free === true`) placed LAST whenever the user has
 *      ANY active OR pending paid Base Plan (otherwise canonical Free-first ordering).
 */
export function sortPublicBasePlansForUser<T>(
  plans: readonly T[],
  activeBasePlanIds: readonly string[],
  pendingBasePlanIds: readonly string[],
  getMeta: (plan: T) => SortablePublicPlanMeta
): T[] {
  const activeSet = new Set(activeBasePlanIds);
  const pendingSet = new Set(pendingBasePlanIds);

  const hasAnyActiveOrPendingPaid =
    activeSet.size > 0 || pendingSet.size > 0;

  const getRank = (m: SortablePublicPlanMeta): number => {
    if (!m.isDefaultFree && activeSet.has(m.id)) return 0;
    if (!m.isDefaultFree && pendingSet.has(m.id)) return 1;
    if (m.isDefaultFree) {
      return hasAnyActiveOrPendingPaid ? 3 : 0;
    }
    return 2;
  };

  return [...plans].sort((a, b) => {
    const ma = getMeta(a);
    const mb = getMeta(b);
    const rankDiff = getRank(ma) - getRank(mb);
    if (rankDiff !== 0) return rankDiff;

    const orderDiff = (ma.sortOrder ?? 999) - (mb.sortOrder ?? 999);
    if (orderDiff !== 0) return orderDiff;

    return (ma.priceInr ?? 0) - (mb.priceInr ?? 0);
  });
}

/**
 * Strict deterministic ordering for Stackable Add-Ons:
 *   Active Add-Ons -> Pending Approval Add-Ons -> Available Add-Ons
 */
export function sortPublicAddonsForUser<T>(
  addons: readonly T[],
  activeAddonIds: readonly string[],
  pendingAddonIds: readonly string[],
  getMeta: (addon: T) => { id: string; sortOrder: number; priceInr: number }
): T[] {
  const activeSet = new Set(activeAddonIds);
  const pendingSet = new Set(pendingAddonIds);

  const getRank = (id: string): number => {
    if (activeSet.has(id)) return 0;
    if (pendingSet.has(id)) return 1;
    return 2;
  };

  return [...addons].sort((a, b) => {
    const ma = getMeta(a);
    const mb = getMeta(b);
    const rankDiff = getRank(ma.id) - getRank(mb.id);
    if (rankDiff !== 0) return rankDiff;

    const orderDiff = (ma.sortOrder ?? 999) - (mb.sortOrder ?? 999);
    if (orderDiff !== 0) return orderDiff;

    return (ma.priceInr ?? 0) - (mb.priceInr ?? 0);
  });
}
