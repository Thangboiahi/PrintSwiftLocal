/**
 * v27a — Role display helpers.
 *
 * Standard accounts (`visitor`, `customer`, `user`, empty) never see a role badge.
 * A label is returned ONLY for elevated / operational roles.
 */

const HIDDEN_ROLES = new Set(['', 'visitor', 'customer', 'user', 'guest', 'anon', 'authenticated']);

const SPECIAL_ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  superadmin: 'Super Admin',
  admin: 'Admin',
  hub_manager: 'Hub Manager',
  mediator: 'Mediator',
  driver: 'Driver',
  owner: 'Business Owner',
  business_owner: 'Business Owner',
  advertiser: 'Advertiser',
  staff: 'Staff',
  agent: 'Staff',
};

function normalizeRole(role: unknown): string {
  return String(role ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

/** True for elevated / operational roles that deserve a visible badge. */
export function isSpecialRole(role: unknown): boolean {
  const key = normalizeRole(role);
  return !HIDDEN_ROLES.has(key) && key in SPECIAL_ROLE_LABELS;
}

/** Clean label for special roles; `null` for visitor/customer/user/empty roles. */
export function getDisplayRoleLabel(role: unknown): string | null {
  const key = normalizeRole(role);
  if (HIDDEN_ROLES.has(key)) return null;
  return SPECIAL_ROLE_LABELS[key] ?? null;
}
