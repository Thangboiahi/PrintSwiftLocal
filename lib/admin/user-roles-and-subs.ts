/**
 * Shared pure TypeScript normalizer for DD oodle Superadmin consoles
 * (`Users & Roles` and `Subscribers & Referrals`) so multi-hat roles,
 * active/expired Base Plans, stackable Add-Ons, and cycle badges always agree 100%.
 */

export type OperationalHatId =
  | 'super_admin'
  | 'admin'
  | 'hub_manager'
  | 'mediator'
  | 'owner'
  | 'advertiser'
  | 'driver'
  | 'staff';

export interface DeriveUserHatsInput {
  profileRole?: string | null;
  isSuperAdminFlag?: boolean | null;
  ownedListingsCount?: number | null;
  ownedVehiclesCount?: number | null;
  approvedPartnerTracks?: readonly string[] | null;
  hasActiveAdvertiserSub?: boolean | null;
  hasVerifiedDriverProfile?: boolean | null;
  activeStaffDelegationsCount?: number | null;
  activeHubManagerCount?: number | null;
}

export interface UserHatsSummary {
  hats: OperationalHatId[];
  isVisitorOnly: boolean;
  canSubscribeToPlans: boolean;
  staffShopCount: number;
}

export const HAT_DISPLAY_META: Record<
  OperationalHatId,
  {
    label: string;
    shortLabel: string;
    pillClass: string;
  }
> = {
  super_admin: {
    label: 'Super Admin',
    shortLabel: 'Super Admin',
    pillClass:
      'border-purple-500/35 bg-purple-500/12 text-purple-700 dark:text-purple-300',
  },
  admin: {
    label: 'Admin',
    shortLabel: 'Admin',
    pillClass:
      'border-indigo-500/35 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300',
  },
  hub_manager: {
    label: 'Hub Manager',
    shortLabel: 'Hub Manager',
    pillClass:
      'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  mediator: {
    label: 'Mediator',
    shortLabel: 'Mediator',
    pillClass:
      'border-cyan-500/35 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300',
  },
  owner: {
    label: 'Listing Owner',
    shortLabel: 'Owner',
    pillClass:
      'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300',
  },
  advertiser: {
    label: 'Bulletin Advertiser',
    shortLabel: 'Advertiser',
    pillClass:
      'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
  },
  driver: {
    label: 'PnD Driver',
    shortLabel: 'PnD Driver',
    pillClass:
      'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
  },
  staff: {
    label: 'Delegated Staff',
    shortLabel: 'Delegated Staff',
    pillClass:
      'border-teal-500/35 bg-teal-500/12 text-teal-700 dark:text-teal-300',
  },
};

export function formatHatPillLabel(
  hat: OperationalHatId,
  staffShopCount = 0
): string {
  if (hat === 'staff' && staffShopCount > 0) {
    return `Delegated Staff (${staffShopCount})`;
  }
  return HAT_DISPLAY_META[hat].shortLabel;
}

/**
 * Derives all active operational hats from real source data.
 * Never labels delegated `staff` or active `advertiser` accounts as plain `Visitor`.
 */
export function deriveUserHats(input: DeriveUserHatsInput): UserHatsSummary {
  const role = String(input.profileRole || '')
    .trim()
    .toLowerCase();
  const approvedSet = new Set(
    (input.approvedPartnerTracks || []).map((t) => String(t || '').trim().toLowerCase())
  );

  const staffShopCount = Math.max(
    0,
    Math.floor(Number(input.activeStaffDelegationsCount ?? 0))
  );
  const ownedListingsCount = Math.max(
    0,
    Math.floor(Number(input.ownedListingsCount ?? 0))
  );
  const ownedVehiclesCount = Math.max(
    0,
    Math.floor(Number(input.ownedVehiclesCount ?? 0))
  );
  const hubManagerCount = Math.max(
    0,
    Math.floor(Number(input.activeHubManagerCount ?? 0))
  );

  const hats: OperationalHatId[] = [];
  const pushHat = (hat: OperationalHatId) => {
    if (!hats.includes(hat)) {
      hats.push(hat);
    }
  };

  if (role === 'super_admin' || input.isSuperAdminFlag === true) {
    pushHat('super_admin');
  }
  if (
    role === 'admin' ||
    role === 'listing_moderator' ||
    role === 'verification_officer' ||
    role === 'community_moderator' ||
    role === 'customer_support' ||
    role === 'finance_admin' ||
    role === 'analytics_viewer'
  ) {
    pushHat('admin');
  }
  if (role === 'hub_manager' || hubManagerCount > 0) {
    pushHat('hub_manager');
  }
  if (role === 'mediator' || role === 'dispatch_mediator') {
    pushHat('mediator');
  }
  if (
    role === 'owner' ||
    role === 'business_owner' ||
    ownedListingsCount > 0 ||
    ownedVehiclesCount > 0 ||
    approvedSet.has('business_owner') ||
    approvedSet.has('business') ||
    approvedSet.has('owner')
  ) {
    pushHat('owner');
  }
  if (
    role === 'advertiser' ||
    role === 'bulletin_advertiser' ||
    approvedSet.has('advertiser') ||
    Boolean(input.hasActiveAdvertiserSub)
  ) {
    pushHat('advertiser');
  }
  if (
    role === 'driver' ||
    approvedSet.has('driver') ||
    Boolean(input.hasVerifiedDriverProfile)
  ) {
    pushHat('driver');
  }
  if (role === 'staff' || staffShopCount > 0) {
    pushHat('staff');
  }

  const canSubscribeToPlans = Boolean(
    hats.includes('owner') ||
      hats.includes('advertiser') ||
      hats.includes('admin') ||
      hats.includes('super_admin')
  );

  return {
    hats,
    isVisitorOnly: hats.length === 0,
    canSubscribeToPlans,
    staffShopCount,
  };
}

export interface SubscriptionPlanLite {
  id?: string | null;
  slug?: string | null;
  name?: string | null;
  title?: string | null;
  info?: string | null;
  price_inr?: number | null;
  duration_days?: number | null;
  is_addon?: boolean | null;
  is_default_free?: boolean | null;
  plan_scope?: string | null;
  addon_type?: string | null;
  applicable_roles?: string[] | null;
}

export interface RawUserSubscriptionRecord {
  id: string;
  user_id?: string | null;
  plan_id?: string | null;
  price_id?: string | null;
  status?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  stack_quantity?: number | null;
  parent_subscription_id?: string | null;
  listing_id?: string | null;
  admin_notes?: string | null;
  plan?: SubscriptionPlanLite | SubscriptionPlanLite[] | null;
  subscription_plans?: SubscriptionPlanLite | SubscriptionPlanLite[] | null;
  matched_price_duration_days?: number | null;
}

export interface NormalizedSubscriptionSummaryRow {
  id: string;
  planId: string;
  planTitle: string;
  planSlug: string;
  planSubtitle: string | null;
  status: string;
  startsAt: string | null;
  effectiveEndsAt: string | null;
  isAddon: boolean;
  isDefaultFree: boolean;
  addonType: string | null;
  applicableRoles: string[];
  stackQuantity: number;
  parentSubscriptionId: string | null;
  listingId: string | null;
  durationDaysHint: number | null;
  cycleBadge: string;
  raw: RawUserSubscriptionRecord;
}

export interface UserSubscriptionsSummary {
  activeBasePlan: NormalizedSubscriptionSummaryRow | null;
  activeAddons: NormalizedSubscriptionSummaryRow[];
  lastExpiredPlan: NormalizedSubscriptionSummaryRow | null;
}

export function isAddonPlanMeta(
  plan: SubscriptionPlanLite | null | undefined
): boolean {
  if (!plan) return false;
  return Boolean(
    plan.is_addon === true ||
      String(plan.plan_scope || '')
        .trim()
        .toLowerCase() === 'addon_pack'
  );
}

function unwrapPlanMeta(
  row: RawUserSubscriptionRecord
): SubscriptionPlanLite | null {
  const candidate = row.plan ?? row.subscription_plans ?? null;
  if (!candidate) return null;
  if (Array.isArray(candidate)) {
    return candidate[0] ?? null;
  }
  return candidate;
}

/**
 * Computes accurate cycle label from `ends_at - starts_at` (or matched slab/plan duration).
 * `<= 10d -> '7d'`, `25–35d -> 'Monthly'`, `80–100d -> 'Quarterly'`, `350–375d -> 'Annual'`,
 * otherwise `'Custom (Nd)'`.
 */
export function deriveCycleBadge(sub: {
  starts_at?: string | null;
  startsAt?: string | null;
  ends_at?: string | null;
  expires_at?: string | null;
  effectiveEndsAt?: string | null;
  matched_price_duration_days?: number | null;
  durationDaysHint?: number | null;
  planDurationDays?: number | null;
}): string {
  const startRaw = sub.startsAt ?? sub.starts_at ?? null;
  const endRaw = sub.effectiveEndsAt ?? sub.ends_at ?? sub.expires_at ?? null;

  let days: number | null = null;
  if (startRaw && endRaw) {
    const startMs = Date.parse(startRaw);
    const endMs = Date.parse(endRaw);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      days = Math.max(1, Math.round((endMs - startMs) / (24 * 60 * 60 * 1000)));
    }
  }

  if (days === null) {
    const hint =
      sub.matched_price_duration_days ??
      sub.durationDaysHint ??
      sub.planDurationDays ??
      null;
    if (typeof hint === 'number' && Number.isFinite(hint) && hint > 0) {
      days = Math.max(1, Math.round(hint));
    }
  }

  if (days === null) return 'Active';
  if (days <= 10) return '7d';
  if (days >= 25 && days <= 35) return 'Monthly';
  if (days >= 80 && days <= 100) return 'Quarterly';
  if (days >= 350 && days <= 375) return 'Annual';
  return `Custom (${days}d)`;
}

export function formatShortExpiryDate(iso?: string | null): string {
  if (!iso) return 'No expiry';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
    }).format(new Date(ts));
  } catch {
    return iso.slice(0, 10);
  }
}

/**
 * Normalizes and separates a user's subscription rows into:
 * - `activeBasePlan` (non-addon base plan currently active/trialing and unexpired)
 * - `activeAddons` (all currently active/trialing and unexpired stackable add-ons)
 * - `lastExpiredPlan` (most recent expired non-addon base plan when `activeBasePlan` is null)
 */
export function summarizeUserSubscriptions(
  rows: readonly RawUserSubscriptionRecord[],
  now: Date = new Date()
): UserSubscriptionsSummary {
  const nowMs = now.getTime();
  const activeBaseCandidates: NormalizedSubscriptionSummaryRow[] = [];
  const activeAddons: NormalizedSubscriptionSummaryRow[] = [];
  const expiredBaseCandidates: NormalizedSubscriptionSummaryRow[] = [];

  for (const row of rows) {
    const plan = unwrapPlanMeta(row);
    const status = String(row.status || '').trim().toLowerCase();
    const effectiveEndsAt =
      (typeof row.ends_at === 'string' && row.ends_at.trim()) ||
      (typeof row.expires_at === 'string' && row.expires_at.trim()) ||
      null;
    const endMs = effectiveEndsAt ? Date.parse(effectiveEndsAt) : Number.NaN;
    const isUnexpired = !effectiveEndsAt || (Number.isFinite(endMs) && endMs > nowMs);
    const isActive =
      (status === 'active' || status === 'trialing') && isUnexpired;

    const isAddon = isAddonPlanMeta(plan);
    const isDefaultFree = Boolean(plan?.is_default_free === true);
    const planTitle = String(
      plan?.title ||
        plan?.name ||
        (isDefaultFree ? 'Default Free Tier' : 'Subscription Plan')
    ).trim();
    const planSlug = String(plan?.slug || '').trim();
    const rawSubtitle = String(plan?.info || '').trim();
    const planSubtitle =
      rawSubtitle && rawSubtitle.toLowerCase() !== planTitle.toLowerCase()
        ? rawSubtitle
        : null;
    const applicableRoles = Array.isArray(plan?.applicable_roles)
      ? plan.applicable_roles
          .map((r) => String(r || '').trim().toLowerCase())
          .filter(Boolean)
      : [];
    const durationDaysHint =
      typeof row.matched_price_duration_days === 'number' &&
      Number.isFinite(row.matched_price_duration_days)
        ? row.matched_price_duration_days
        : typeof plan?.duration_days === 'number' &&
            Number.isFinite(plan.duration_days)
          ? plan.duration_days
          : null;

    const normalized: NormalizedSubscriptionSummaryRow = {
      id: String(row.id),
      planId: String(plan?.id || row.plan_id || ''),
      planTitle,
      planSlug,
      planSubtitle,
      status,
      startsAt: typeof row.starts_at === 'string' ? row.starts_at : null,
      effectiveEndsAt,
      isAddon,
      isDefaultFree,
      addonType: plan?.addon_type ? String(plan.addon_type) : null,
      applicableRoles,
      stackQuantity: Math.max(1, Math.floor(Number(row.stack_quantity ?? 1))),
      parentSubscriptionId: row.parent_subscription_id
        ? String(row.parent_subscription_id)
        : null,
      listingId: row.listing_id ? String(row.listing_id) : null,
      durationDaysHint,
      cycleBadge: deriveCycleBadge({
        startsAt: typeof row.starts_at === 'string' ? row.starts_at : null,
        effectiveEndsAt,
        durationDaysHint,
      }),
      raw: row,
    };

    if (isActive) {
      if (isAddon) {
        activeAddons.push(normalized);
      } else {
        activeBaseCandidates.push(normalized);
      }
    } else if (
      !isAddon &&
      !isDefaultFree &&
      (status === 'expired' ||
        ((status === 'active' || status === 'trialing') && !isUnexpired))
    ) {
      expiredBaseCandidates.push(normalized);
    }
  }

  // Prefer paid active base plan over default_free, then furthest expiry
  activeBaseCandidates.sort((a, b) => {
    if (a.isDefaultFree !== b.isDefaultFree) {
      return a.isDefaultFree ? 1 : -1;
    }
    const ta = a.effectiveEndsAt ? Date.parse(a.effectiveEndsAt) : Number.MAX_SAFE_INTEGER;
    const tb = b.effectiveEndsAt ? Date.parse(b.effectiveEndsAt) : Number.MAX_SAFE_INTEGER;
    return tb - ta;
  });

  // Sort active add-ons soonest/latest cleanly by title then expiry
  activeAddons.sort((a, b) => {
    const ta = a.effectiveEndsAt ? Date.parse(a.effectiveEndsAt) : 0;
    const tb = b.effectiveEndsAt ? Date.parse(b.effectiveEndsAt) : 0;
    return tb - ta;
  });

  expiredBaseCandidates.sort((a, b) => {
    const ta = a.effectiveEndsAt ? Date.parse(a.effectiveEndsAt) : 0;
    const tb = b.effectiveEndsAt ? Date.parse(b.effectiveEndsAt) : 0;
    return tb - ta;
  });

  const paidOrFreeActive = activeBaseCandidates[0] ?? null;
  const activeBasePlan =
    paidOrFreeActive && !paidOrFreeActive.isDefaultFree
      ? paidOrFreeActive
      : null;

  return {
    activeBasePlan,
    activeAddons,
    lastExpiredPlan: activeBasePlan ? null : (expiredBaseCandidates[0] ?? null),
  };
}

/**
 * Determines which partner hat (`'owner'` or `'advertiser'`) a Base Plan requires.
 */
export function resolvePlanRequiredPartnerHat(plan: {
  id?: string | null;
  applicableRoles?: readonly string[] | null;
  applicable_roles?: readonly string[] | null;
  planSlug?: string | null;
  slug?: string | null;
  planTitle?: string | null;
  title?: string | null;
  name?: string | null;
  isDefaultFree?: boolean | null;
  is_default_free?: boolean | null;
  isAddon?: boolean | null;
  is_addon?: boolean | null;
  planScope?: string | null;
  plan_scope?: string | null;
}): 'owner' | 'advertiser' | null {
  if (Boolean(plan.isDefaultFree || plan.is_default_free)) {
    return null;
  }
  const roles = (plan.applicableRoles ?? plan.applicable_roles ?? []).map((r) =>
    String(r || '').trim().toLowerCase()
  );
  const hasAdvertiser = roles.includes('advertiser');
  const hasOwner =
    roles.includes('owner') ||
    roles.includes('business_owner') ||
    roles.includes('merchant') ||
    roles.includes('*');

  if (hasAdvertiser && !hasOwner) {
    return 'advertiser';
  }
  if (hasOwner) {
    return 'owner';
  }
  const hint = `${plan.planSlug || plan.slug || ''} ${plan.planTitle || plan.title || plan.name || ''}`.toLowerCase();
  if (
    (hint.includes('advertiser') || hint.includes('bulletin')) &&
    !hint.includes('owner') &&
    !hint.includes('business') &&
    !hint.includes('all-in-one') &&
    !hint.includes('all in one') &&
    !hint.includes('pro')
  ) {
    return 'advertiser';
  }
  return 'owner';
}

/**
 * Returns true if an Add-On pack is compatible with a subscriber's active role track.
 * Prevents offering Shop/POS/Storefront/Booking add-ons to Bulletin-only Advertisers
 * unless the Superadmin toggles "Show all add-ons".
 */
export function isAddonCompatibleWithTrack(
  addon: {
    id?: string | null;
    applicable_roles?: readonly string[] | null;
    addon_type?: string | null;
    slug?: string | null;
    title?: string | null;
    is_addon?: boolean | null;
    plan_scope?: string | null;
  },
  subscriberTrack: 'owner' | 'advertiser' | 'both'
): boolean {
  if (subscriberTrack === 'both') return true;
  const roles = (addon.applicable_roles || []).map((r) =>
    String(r || '').trim().toLowerCase()
  );
  const typeAndTitle = `${addon.addon_type || ''} ${addon.slug || ''} ${addon.title || ''}`.toLowerCase();

  if (subscriberTrack === 'advertiser') {
    if (roles.length > 0) {
      if (roles.includes('advertiser') || roles.includes('*')) {
        // Still block strictly owner-only storefront/POS packs even if roles were loosely tagged '*'
        if (
          /\b(pos|storefront|shop|catalogue|catalog|property|real_estate|booking|staff|print|fleet|menu|table)\b/i.test(
            typeAndTitle
          )
        ) {
          return false;
        }
        return true;
      }
      return false;
    }
    return /\b(bulletin|advertiser|boost|spotlight|banner|featured|post|promo|ad)\b/i.test(
      typeAndTitle
    );
  }

  // Owner track: allow owner / '*' / general add-ons (exclude strictly advertiser-only if tagged)
  if (roles.length > 0) {
    if (
      roles.includes('owner') ||
      roles.includes('business_owner') ||
      roles.includes('*')
    ) {
      return true;
    }
    if (roles.includes('advertiser') && !roles.includes('owner')) {
      return false;
    }
  }
  return true;
}
