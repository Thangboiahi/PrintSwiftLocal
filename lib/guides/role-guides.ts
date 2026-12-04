/**
 * Backwards-Compatible Adapter over the Unified Guides Registry (Sprint v38d)
 *
 * All role guides, plain-English steps, FAQs, RBAC visibility rules, and checklist
 * persistence live in `lib/guides/registry.ts`. This module preserves existing
 * exports and legacy hat aliases (`visitor`, `owner`, `staff`, `driver`, `advertiser`)
 * so workspace shells and existing callers continue working with zero breakage.
 *
 * IMPORTANT (v23b Bundle Isolation):
 *  ZERO imports from `components/workspaces/**` or `components/admin/**`.
 */

import {
  ALL_GUIDE_ROLE_ORDER,
  GUIDE_CHECKLIST_STORAGE_KEY,
  GUIDE_REGISTRY_MAP,
  INTERNAL_OPS_GUIDE_ORDER,
  PUBLIC_OPERATIONAL_GUIDE_ORDER,
  buildGuideArticleHref,
  getAllowedInternalGuideRoles,
  getArticlesRankedForContext,
  getContextualGuideArticlesForRoute,
  getGuideById,
  getVisibleGuideRoles,
  readGuideChecklistProgress,
  resetGuideChecklistProgress,
  resolveGuideRoleId,
  resolvePrimaryUserGuideRole,
  searchGuideRegistry,
  toggleGuideChecklistItem,
  type GuideArticle,
  type GuideChecklistItem,
  type GuideFaq,
  type GuideRoleDefinition,
  type GuideRoleId,
  type GuideRule,
  type GuideSearchResult,
  type GuideUserContext,
  type GuideVisibility,
  type InternalOpsGuideRoleId,
  type LegacyRoleGuideId,
  type PublicOperationalGuideRoleId,
} from '@/lib/guides/registry';

export {
  ALL_GUIDE_ROLE_ORDER,
  GUIDE_CHECKLIST_STORAGE_KEY,
  GUIDE_REGISTRY_MAP,
  INTERNAL_OPS_GUIDE_ORDER,
  PUBLIC_OPERATIONAL_GUIDE_ORDER,
  buildGuideArticleHref,
  getAllowedInternalGuideRoles,
  getArticlesRankedForContext,
  getContextualGuideArticlesForRoute,
  getGuideById,
  getVisibleGuideRoles,
  readGuideChecklistProgress,
  resetGuideChecklistProgress,
  resolveGuideRoleId,
  resolvePrimaryUserGuideRole,
  searchGuideRegistry,
  toggleGuideChecklistItem,
  type GuideArticle,
  type GuideChecklistItem,
  type GuideFaq,
  type GuideRoleDefinition,
  type GuideRoleId,
  type GuideRule,
  type GuideSearchResult,
  type GuideUserContext,
  type GuideVisibility,
  type InternalOpsGuideRoleId,
  type LegacyRoleGuideId,
  type PublicOperationalGuideRoleId,
};

export type RoleGuideId = GuideRoleId | LegacyRoleGuideId;
export type RoleGuideChecklistItem = GuideChecklistItem;
export type RoleGuideWorkflow = GuideArticle;
export type RoleGuideRule = GuideRule;
export type RoleGuideFaq = GuideFaq;

export interface RoleGuideDefinition extends GuideRoleDefinition {
  /** Legacy alias for `articles` so existing callers reading `.workflows` keep working. */
  workflows: GuideArticle[];
}

function toLegacyDefinition(def: GuideRoleDefinition): RoleGuideDefinition {
  return {
    ...def,
    workflows: def.articles,
  };
}

export const ROLE_GUIDE_ORDER: readonly GuideRoleId[] = ALL_GUIDE_ROLE_ORDER;

export const ROLE_GUIDES_MAP: Record<RoleGuideId, RoleGuideDefinition> = {
  // 8 Public Operational Roles
  customer: toLegacyDefinition(GUIDE_REGISTRY_MAP.customer),
  shop_cafe_owner: toLegacyDefinition(GUIDE_REGISTRY_MAP.shop_cafe_owner),
  staff_pos: toLegacyDefinition(GUIDE_REGISTRY_MAP.staff_pos),
  print_shop: toLegacyDefinition(GUIDE_REGISTRY_MAP.print_shop),
  venue_property_host: toLegacyDefinition(GUIDE_REGISTRY_MAP.venue_property_host),
  bus_vehicle_operator: toLegacyDefinition(GUIDE_REGISTRY_MAP.bus_vehicle_operator),
  pnd_driver: toLegacyDefinition(GUIDE_REGISTRY_MAP.pnd_driver),
  bulletin_publisher: toLegacyDefinition(GUIDE_REGISTRY_MAP.bulletin_publisher),

  // 3 RBAC-Gated Internal Ops Roles
  mediator: toLegacyDefinition(GUIDE_REGISTRY_MAP.mediator),
  hub_manager: toLegacyDefinition(GUIDE_REGISTRY_MAP.hub_manager),
  super_admin: toLegacyDefinition(GUIDE_REGISTRY_MAP.super_admin),

  // Legacy Hat Aliases
  visitor: toLegacyDefinition(GUIDE_REGISTRY_MAP.customer),
  owner: toLegacyDefinition(GUIDE_REGISTRY_MAP.shop_cafe_owner),
  staff: toLegacyDefinition(GUIDE_REGISTRY_MAP.staff_pos),
  driver: toLegacyDefinition(GUIDE_REGISTRY_MAP.pnd_driver),
  advertiser: toLegacyDefinition(GUIDE_REGISTRY_MAP.bulletin_publisher),
};

export function resolveRoleGuideId(roleOrHat?: string | null): GuideRoleId {
  return resolveGuideRoleId(roleOrHat);
}

export function getRoleGuideById(
  roleOrHat?: RoleGuideId | string | null
): RoleGuideDefinition {
  return ROLE_GUIDES_MAP[resolveGuideRoleId(roleOrHat)];
}

/**
 * Returns all roles visible to the user (all 8 public_operational guides + any
 * RBAC-authorized internal_ops roles).
 */
export function getAllowedGuideRoles(
  userContext?: GuideUserContext | null
): GuideRoleId[] {
  return getVisibleGuideRoles(userContext);
}

export function getAssistantTopicsForAllowedRoles(
  allowedRoles: readonly RoleGuideId[],
  activeRoleOrHat?: string | null
): Array<{
  id: string;
  category: string;
  label: string;
  keywords: string[];
  response: string;
  deepLinkUrl: string | null;
}> {
  const normalizedSet = new Set<GuideRoleId>(
    allowedRoles.length > 0
      ? allowedRoles.map((r) => resolveGuideRoleId(r))
      : [...PUBLIC_OPERATIONAL_GUIDE_ORDER]
  );
  const uniqueAllowed: GuideRoleId[] = ALL_GUIDE_ROLE_ORDER.filter((r) =>
    normalizedSet.has(r)
  );
  const requestedActive = resolveGuideRoleId(activeRoleOrHat);
  const activeRoleId: GuideRoleId = uniqueAllowed.includes(requestedActive)
    ? requestedActive
    : uniqueAllowed[0] || 'customer';

  const prioritizedOrder: GuideRoleId[] = [
    activeRoleId,
    ...uniqueAllowed.filter((r) => r !== activeRoleId),
  ];

  const topics: Array<{
    id: string;
    category: string;
    label: string;
    keywords: string[];
    response: string;
    deepLinkUrl: string | null;
  }> = [];

  for (const rId of prioritizedOrder) {
    const guide = GUIDE_REGISTRY_MAP[rId];
    for (const article of guide.articles) {
      topics.push({
        id: `role-article-${rId}-${article.id}`,
        category: `${guide.shortTitle} • ${article.category}`,
        label: article.title,
        keywords: [
          rId,
          article.category.toLowerCase(),
          article.shortHint.toLowerCase(),
          ...article.keywords,
          ...article.flowBadges.map((b) => b.toLowerCase()),
        ],
        response: `${article.summary}\n\nSteps:\n${article.steps
          .map((s, idx) => `${idx + 1}. ${s}`)
          .join('\n')}${article.proTip ? `\n\nTip: ${article.proTip}` : ''}${
          article.caution ? `\n\nImportant: ${article.caution}` : ''
        }`,
        deepLinkUrl: article.ctaHref || guide.entryHref,
      });
    }
    for (const faq of guide.faqs) {
      topics.push({
        id: `role-faq-${rId}-${faq.id}`,
        category: guide.shortTitle,
        label: faq.question,
        keywords: [...faq.keywords, rId, guide.shortTitle.toLowerCase()],
        response: faq.answer,
        deepLinkUrl: faq.deepLinkUrl || guide.entryHref,
      });
    }
  }

  return topics;
}

export function getAssistantTopicsForRole(
  roleOrHat?: string | null,
  allowedRoles?: readonly RoleGuideId[]
): Array<{
  id: string;
  category: string;
  label: string;
  keywords: string[];
  response: string;
  deepLinkUrl: string | null;
}> {
  const fallbackAllowed: RoleGuideId[] =
    allowedRoles && allowedRoles.length > 0
      ? [...allowedRoles]
      : [resolveGuideRoleId(roleOrHat)];
  return getAssistantTopicsForAllowedRoles(fallbackAllowed, roleOrHat);
}

export const ROLE_GUIDE_CHECKLIST_STORAGE_KEY = GUIDE_CHECKLIST_STORAGE_KEY;

export function readRoleChecklistProgress(
  roleId: RoleGuideId | string
): Record<string, boolean> {
  return readGuideChecklistProgress(roleId);
}

export function toggleRoleChecklistItem(
  roleId: RoleGuideId | string,
  itemId: string
): Record<string, boolean> {
  return toggleGuideChecklistItem(roleId, itemId);
}

export function resetRoleChecklistProgress(roleId: RoleGuideId | string): void {
  resetGuideChecklistProgress(roleId);
}
