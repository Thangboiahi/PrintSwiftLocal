/**
 * v38e: single source of truth for "active bulletin" visibility, shared by the
 * homepage KPI / feed (`app/page.tsx`) and the nav badge
 * (`lib/hooks/useLiveNavBadges.ts`) so the two counts can no longer drift.
 *
 * Active = status in ACTIVE_BULLETIN_STATUSES, not past paid_until / expires_at,
 * and (when a hub is known) global, owned by that hub, or targeting it.
 */
export const ACTIVE_BULLETIN_STATUSES = ['published', 'active'] as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** PostgREST `.or()` expression for active bulletins visible in `hubId`. */
export function buildActiveBulletinOrFilter(
  nowIso: string,
  hubId?: string | null
): string {
  const parts = [
    `or(paid_until.is.null,paid_until.gt.${nowIso})`,
    `or(expires_at.is.null,expires_at.gt.${nowIso})`,
  ];
  const cleanHubId = hubId && UUID_RE.test(hubId.trim()) ? hubId.trim() : '';
  if (cleanHubId) {
    parts.push(
      `or(is_global.eq.true,hub_id.eq.${cleanHubId},target_hub_ids.cs.{${cleanHubId}})`
    );
  }
  return `and(${parts.join(',')})`;
}
