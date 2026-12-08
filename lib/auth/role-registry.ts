/**
 * DD oodle — Canonical Role Registry (Sprint v40-G)
 *
 * Single source of truth for account roles, subscribable partner roles,
 * grouped audience selectors, and legacy role normalization.
 *
 * Pure TypeScript module (zero React hooks, zero admin/client imports) — safe
 * for both public SSR/client bundles (`v23b` bundle isolation) and Superadmin tools.
 */

export type CanonicalRoleId =
  | 'visitor'
  | 'owner'
  | 'advertiser'
  | 'driver'
  | 'staff'
  | 'mediator'
  | 'hub_manager'
  | 'admin'
  | 'super_admin';

export type SubscribablePlanRoleId = 'owner' | 'advertiser';

export type CanonicalRoleTier =
  | 'customer'
  | 'partner'
  | 'delegated_team'
  | 'employee';

export interface CanonicalRoleDefinition {
  id: CanonicalRoleId;
  label: string;
  pluralLabel: string;
  description: string;
  tier: CanonicalRoleTier;
  stackablePartner: boolean;
  subscribable: boolean;
}

export const CANONICAL_ROLES: readonly CanonicalRoleDefinition[] = [
  {
    id: 'visitor',
    label: 'Visitor / Customer',
    pluralLabel: 'Visitors / Customers',
    description: 'Browse listings, order food & shop items, book services & track deliveries.',
    tier: 'customer',
    stackablePartner: false,
    subscribable: false,
  },
  {
    id: 'owner',
    label: 'Listing Owner',
    pluralLabel: 'Listing Owners',
    description: 'Businesses, Services, Real Estate & Vehicles (KYC approved).',
    tier: 'partner',
    stackablePartner: true,
    subscribable: true,
  },
  {
    id: 'advertiser',
    label: 'Bulletin Advertiser',
    pluralLabel: 'Bulletin Advertisers',
    description: 'Community Notices, Jobs & Events (KYC approved).',
    tier: 'partner',
    stackablePartner: true,
    subscribable: true,
  },
  {
    id: 'driver',
    label: 'Pick N Drop Driver',
    pluralLabel: 'Pick N Drop Drivers',
    description: 'On-Demand Riders & Local Delivery Partners (KYC approved).',
    tier: 'partner',
    stackablePartner: true,
    subscribable: false,
  },
  {
    id: 'staff',
    label: 'Delegated Staff',
    pluralLabel: 'Delegated Staff',
    description: 'Owner-Invited Desk Operator for POS, orders, and bookings.',
    tier: 'delegated_team',
    stackablePartner: false,
    subscribable: false,
  },
  {
    id: 'mediator',
    label: 'Dispatch Mediator',
    pluralLabel: 'Dispatch Mediators',
    description: 'Coordinates Pick N Drop and vehicle dispatch operations.',
    tier: 'employee',
    stackablePartner: false,
    subscribable: false,
  },
  {
    id: 'hub_manager',
    label: 'Hub Manager',
    pluralLabel: 'Hub Managers',
    description: 'Manages regional hub moderation, partners, and listings.',
    tier: 'employee',
    stackablePartner: false,
    subscribable: false,
  },
  {
    id: 'admin',
    label: 'Admin',
    pluralLabel: 'Admins',
    description: 'Platform-wide moderation and operations staff.',
    tier: 'employee',
    stackablePartner: false,
    subscribable: false,
  },
  {
    id: 'super_admin',
    label: 'Superadmin',
    pluralLabel: 'Superadmins',
    description: 'Full Master Control access across all hubs, plans, and policies.',
    tier: 'employee',
    stackablePartner: false,
    subscribable: false,
  },
] as const;

export const CANONICAL_ROLE_BY_ID: Readonly<Record<CanonicalRoleId, CanonicalRoleDefinition>> =
  Object.fromEntries(CANONICAL_ROLES.map((r) => [r.id, r])) as Record<
    CanonicalRoleId,
    CanonicalRoleDefinition
  >;

/**
 * The ONLY two partner roles that can subscribe to Base Plans & Add-Ons.
 * Users can hold multiple partner roles after KYC approval.
 */
export const SUBSCRIBABLE_PLAN_ROLES: ReadonlyArray<{
  id: SubscribablePlanRoleId;
  label: string;
  singularLabel: string;
  description: string;
}> = [
  {
    id: 'owner',
    label: 'Listing Owners',
    singularLabel: 'Listing Owner',
    description: 'Businesses, Services, Real Estate & Vehicles',
  },
  {
    id: 'advertiser',
    label: 'Bulletin Advertisers',
    singularLabel: 'Bulletin Advertiser',
    description: 'Community Notices, Jobs & Events',
  },
] as const;

export const MULTI_ROLE_PARTNER_HELPER =
  'Users can hold multiple partner roles after KYC approval.';

/**
 * Grouped canonical roles for Superadmin audience selectors (banners, announcements, helpbot).
 */
export const CANONICAL_AUDIENCE_ROLE_GROUPS: ReadonlyArray<{
  groupId: CanonicalRoleTier;
  groupLabel: string;
  roles: readonly CanonicalRoleDefinition[];
}> = [
  {
    groupId: 'customer',
    groupLabel: 'Customer',
    roles: CANONICAL_ROLES.filter((r) => r.tier === 'customer'),
  },
  {
    groupId: 'partner',
    groupLabel: 'Partners (KYC Approved · Multi-Role Stackable)',
    roles: CANONICAL_ROLES.filter((r) => r.tier === 'partner'),
  },
  {
    groupId: 'delegated_team',
    groupLabel: 'Delegated Team',
    roles: CANONICAL_ROLES.filter((r) => r.tier === 'delegated_team'),
  },
  {
    groupId: 'employee',
    groupLabel: 'DD oodle Employees',
    roles: CANONICAL_ROLES.filter((r) => r.tier === 'employee'),
  },
] as const;

const LEGACY_OWNER_ROLE_ALIASES = new Set<string>([
  'owner',
  'business_owner',
  'vehicle_owner',
  'partner',
  'service_provider',
  'listing_owner',
  'shop_owner',
  'merchant',
]);

const LEGACY_ADVERTISER_ROLE_ALIASES = new Set<string>([
  'advertiser',
  'bulletin_advertiser',
  'bulletin_poster',
]);

/**
 * Maps legacy or current plan role keys into the canonical subscribable role
 * (`'owner'` or `'advertiser'`), or returns `null` for non-subscribable roles.
 */
export function normalizeLegacyPlanRole(
  role: string | null | undefined
): SubscribablePlanRoleId | null {
  const key = String(role ?? '')
    .trim()
    .toLowerCase();
  if (!key) return null;
  if (LEGACY_OWNER_ROLE_ALIASES.has(key)) return 'owner';
  if (LEGACY_ADVERTISER_ROLE_ALIASES.has(key)) return 'advertiser';
  return null;
}

/**
 * Deduplicates and normalizes any `applicable_roles` array from DB rows or legacy
 * forms into clean canonical subscribable roles: `['owner']`, `['advertiser']`, or
 * `['owner', 'advertiser']`.
 */
export function normalizeSubscribablePlanRoles(
  roles: readonly string[] | null | undefined,
  fallbackToOwner = true
): SubscribablePlanRoleId[] {
  if (!Array.isArray(roles) || roles.length === 0) {
    return fallbackToOwner ? ['owner'] : [];
  }

  const hasWildcard = roles.some((r) => String(r ?? '').trim() === '*');
  if (hasWildcard) {
    return ['owner', 'advertiser'];
  }

  const out: SubscribablePlanRoleId[] = [];
  for (const raw of roles) {
    const mapped = normalizeLegacyPlanRole(raw);
    if (mapped && !out.includes(mapped)) {
      out.push(mapped);
    }
  }

  if (out.length === 0) {
    return fallbackToOwner ? ['owner'] : [];
  }
  return out;
}

/**
 * Checks whether a subscription plan matches a public filter pill (`'all'`, `'owner'`, `'advertiser'`).
 */
export function planMatchesSubscribableRole(
  applicableRoles: readonly string[] | null | undefined,
  selectedFilter: string,
  isDefaultFree = false
): boolean {
  const filterKey = String(selectedFilter || 'all').trim().toLowerCase();
  if (filterKey === 'all') return true;
  if (isDefaultFree) return true;

  if (
    Array.isArray(applicableRoles) &&
    applicableRoles.some((r) => String(r ?? '').trim() === '*')
  ) {
    return true;
  }

  const normalizedFilter = normalizeLegacyPlanRole(filterKey);
  if (!normalizedFilter) return false;

  const normalizedPlanRoles = normalizeSubscribablePlanRoles(
    applicableRoles,
    true
  );
  return normalizedPlanRoles.includes(normalizedFilter);
}

/**
 * Formats an `applicable_roles` array into clean plain-English role labels.
 */
export function formatCanonicalRoleLabels(
  roles: readonly string[] | null | undefined,
  separator = ' · '
): string {
  const normalized = normalizeSubscribablePlanRoles(roles, true);
  return normalized
    .map(
      (id) =>
        SUBSCRIBABLE_PLAN_ROLES.find((r) => r.id === id)?.label ||
        CANONICAL_ROLE_BY_ID[id]?.pluralLabel ||
        id
    )
    .join(separator);
}
