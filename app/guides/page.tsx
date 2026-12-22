'use client';

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  BookOpen,
  Building2,
  Bus,
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Compass,
  Crown,
  HelpCircle,
  Lock,
  Megaphone,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Store,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  ALL_GUIDE_ROLE_ORDER,
  GUIDE_REGISTRY_MAP,
  PUBLIC_OPERATIONAL_GUIDE_ORDER,
  getGuideById,
  getVisibleGuideRoles,
  readGuideChecklistProgress,
  resetGuideChecklistProgress,
  resolveGuideRoleId,
  resolvePrimaryUserGuideRole,
  toggleGuideChecklistItem,
  type GuideRoleDefinition,
  type GuideRoleId,
  type GuideUserContext,
} from '@/lib/guides/registry';
import { authedRpc } from '@/lib/supabase/authed-rpc';

const ROLE_ICON_MAP: Record<GuideRoleId, typeof Compass> = {
  customer: Compass,
  shop_cafe_owner: Store,
  staff_pos: Users,
  print_shop: Printer,
  venue_property_host: CalendarCheck,
  bus_vehicle_operator: Bus,
  pnd_driver: Truck,
  bulletin_publisher: Megaphone,
  mediator: ShieldCheck,
  hub_manager: Building2,
  super_admin: Crown,
};

function createEmptyChecklistMap(): Record<GuideRoleId, Record<string, boolean>> {
  return {
    customer: {},
    shop_cafe_owner: {},
    staff_pos: {},
    print_shop: {},
    venue_property_host: {},
    bus_vehicle_operator: {},
    pnd_driver: {},
    bulletin_publisher: {},
    mediator: {},
    hub_manager: {},
    super_admin: {},
  };
}

function findRoleForArticle(
  articleId: string,
  visibleRoleIds: readonly GuideRoleId[]
): GuideRoleId | null {
  const clean = articleId.trim();
  if (!clean) return null;
  for (const rId of visibleRoleIds) {
    const def = GUIDE_REGISTRY_MAP[rId];
    if (def.articles.some((a) => a.id === clean)) {
      return rId;
    }
  }
  return null;
}

function RoleGuidesHubInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, role: authRole, realRole, isLoading: authLoading } = useAuth();

  const roleParam = searchParams.get('role');
  const articleParam = searchParams.get('article')?.trim() || '';
  const queryParam = searchParams.get('q') || '';

  const [hatsContext, setHatsContext] = useState<Partial<GuideUserContext>>({});
  const [hatsLoading, setHatsLoading] = useState(false);
  const scrolledArticleRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    const userId = user?.id;
    if (!userId || !isSupabaseConfigured()) {
      setHatsContext({});
      setHatsLoading(false);
      return;
    }

    setHatsLoading(true);
    void (async () => {
      try {
        const [hatsRes, bulletinsRes] = await Promise.allSettled([
          authedRpc('get_user_operational_hats', { p_user_id: userId }),
          supabase
            .from('bulletins')
            .select('id', { count: 'exact', head: true })
            .eq('author_id', userId),
        ]);

        if (!active) return;

        const payload =
          hatsRes.status === 'fulfilled' && !hatsRes.value.error
            ? (hatsRes.value.data as {
                platform_role?: string;
                owned_listings_count?: number;
                owned_vehicles_count?: number;
                staff_delegations_count?: number;
                managed_hubs_count?: number;
                driver_active?: boolean;
                available_hats?: string[];
              } | null)
            : null;

        const hats = Array.isArray(payload?.available_hats)
          ? payload.available_hats
          : [];
        const bulletinsCount =
          bulletinsRes.status === 'fulfilled' &&
          !bulletinsRes.value.error &&
          typeof bulletinsRes.value.count === 'number'
            ? bulletinsRes.value.count
            : 0;

        setHatsContext({
          role: payload?.platform_role || undefined,
          hasOwnerHat: hats.includes('owner'),
          hasStaffHat: hats.includes('staff'),
          hasDriverHat: hats.includes('driver'),
          hasMediatorHat: hats.includes('mediator'),
          hasHubManagerHat: hats.includes('hub_manager'),
          hasAdvertiserHat: hats.includes('advertiser'),
          ownedListingsCount: Number(payload?.owned_listings_count || 0),
          ownedVehiclesCount: Number(payload?.owned_vehicles_count || 0),
          staffDelegationsCount: Number(payload?.staff_delegations_count || 0),
          managedHubsCount: Number(payload?.managed_hubs_count || 0),
          driverActive: Boolean(payload?.driver_active),
          bulletinsCount,
        });
      } catch {
        if (active) setHatsContext({});
      } finally {
        if (active) setHatsLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [user?.id]);

  const userContext = useMemo<GuideUserContext>(
    () => ({
      isAuthenticated: Boolean(user?.id),
      email: user?.email,
      role: authRole || hatsContext.role,
      realRole: realRole || hatsContext.role,
      hasOwnerHat: hatsContext.hasOwnerHat,
      hasStaffHat: hatsContext.hasStaffHat,
      hasDriverHat: hatsContext.hasDriverHat,
      hasMediatorHat: hatsContext.hasMediatorHat,
      hasHubManagerHat: hatsContext.hasHubManagerHat,
      hasAdvertiserHat: hatsContext.hasAdvertiserHat,
      ownedListingsCount: hatsContext.ownedListingsCount,
      ownedVehiclesCount: hatsContext.ownedVehiclesCount,
      staffDelegationsCount: hatsContext.staffDelegationsCount,
      managedHubsCount: hatsContext.managedHubsCount,
      bulletinsCount: hatsContext.bulletinsCount,
      driverActive: hatsContext.driverActive,
    }),
    [user?.id, user?.email, authRole, realRole, hatsContext]
  );

  const visibleRoleIds = useMemo<GuideRoleId[]>(
    () => getVisibleGuideRoles(userContext),
    [userContext]
  );

  const visibleGuides = useMemo<GuideRoleDefinition[]>(
    () => visibleRoleIds.map((id) => getGuideById(id)),
    [visibleRoleIds]
  );

  const primaryUserRole = useMemo<GuideRoleId>(
    () => resolvePrimaryUserGuideRole(userContext),
    [userContext]
  );

  const [selectedRole, setSelectedRole] = useState<GuideRoleId>(() => {
    if (roleParam) {
      const requested = resolveGuideRoleId(roleParam);
      if (visibleRoleIds.includes(requested)) return requested;
    }
    if (articleParam) {
      const owningRole = findRoleForArticle(articleParam, visibleRoleIds);
      if (owningRole) return owningRole;
    }
    return primaryUserRole;
  });

  const [searchQuery, setSearchQuery] = useState<string>(queryParam);
  const [searchScope, setSearchScope] = useState<'all' | 'active'>('all');
  const [checkedByRole, setCheckedByRole] = useState<
    Record<GuideRoleId, Record<string, boolean>>
  >(() => createEmptyChecklistMap());
  const [openArticleIds, setOpenArticleIds] = useState<Record<string, boolean>>(
    {}
  );
  const [openFaqIds, setOpenFaqIds] = useState<Record<string, boolean>>({});
  const [highlightedArticleId, setHighlightedArticleId] = useState<string | null>(
    articleParam || null
  );

  // Sync ?role= and ?article= safely against visible roles (silently clamping unauthorized internal ops)
  useEffect(() => {
    if (authLoading || hatsLoading) return;

    const articleOwner = articleParam
      ? findRoleForArticle(articleParam, visibleRoleIds)
      : null;

    if (roleParam) {
      const requested = resolveGuideRoleId(roleParam);
      if (visibleRoleIds.includes(requested)) {
        setSelectedRole(requested);
        return;
      }
      const fallbackRole = articleOwner || primaryUserRole;
      setSelectedRole(fallbackRole);
      const params = new URLSearchParams(searchParams.toString());
      params.set('role', fallbackRole);
      router.replace(`/guides?${params.toString()}`, { scroll: false });
      return;
    }

    if (articleOwner) {
      setSelectedRole(articleOwner);
      return;
    }

    setSelectedRole(primaryUserRole);
  }, [
    authLoading,
    hatsLoading,
    roleParam,
    articleParam,
    visibleRoleIds,
    primaryUserRole,
    searchParams,
    router,
  ]);

  useEffect(() => {
    if (queryParam) {
      setSearchQuery(queryParam);
      setSearchScope('all');
    }
  }, [queryParam]);

  // Hydrate persisted checklist progress across all roles
  useEffect(() => {
    const nextMap = createEmptyChecklistMap();
    for (const rId of ALL_GUIDE_ROLE_ORDER) {
      nextMap[rId] = readGuideChecklistProgress(rId);
    }
    setCheckedByRole(nextMap);
  }, []);

  const activeGuide = useMemo(
    () =>
      getGuideById(
        visibleRoleIds.includes(selectedRole) ? selectedRole : primaryUserRole
      ),
    [visibleRoleIds, selectedRole, primaryUserRole]
  );

  // Auto-open the first 2 articles (plus any deep-linked ?article= target)
  useEffect(() => {
    const initialOpen: Record<string, boolean> = {};
    activeGuide.articles.slice(0, 2).forEach((article) => {
      initialOpen[article.id] = true;
    });
    if (
      articleParam &&
      activeGuide.articles.some((article) => article.id === articleParam)
    ) {
      initialOpen[articleParam] = true;
      setHighlightedArticleId(articleParam);
    }
    setOpenArticleIds(initialOpen);
  }, [activeGuide, articleParam]);

  // Smooth-scroll to deep-linked ?article= once rendered
  useEffect(() => {
    if (!articleParam) return;
    if (scrolledArticleRef.current === `${selectedRole}:${articleParam}`) return;
    const hasMatch = activeGuide.articles.some((a) => a.id === articleParam);
    if (!hasMatch) return;

    const timer = window.setTimeout(() => {
      const targetEl = document.getElementById(`guide-article-${articleParam}`);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        scrolledArticleRef.current = `${selectedRole}:${articleParam}`;
      }
    }, 120);

    return () => window.clearTimeout(timer);
  }, [articleParam, selectedRole, activeGuide.articles]);

  const handleSelectRole = (nextRole: GuideRoleId) => {
    const safeRole = visibleRoleIds.includes(nextRole)
      ? nextRole
      : primaryUserRole;
    setSelectedRole(safeRole);
    setHighlightedArticleId(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set('role', safeRole);
    params.delete('article');
    if (searchQuery.trim()) {
      params.set('q', searchQuery.trim());
    } else {
      params.delete('q');
    }
    router.replace(`/guides?${params.toString()}`, { scroll: false });
  };

  const handleToggleChecklist = (roleId: GuideRoleId, itemId: string) => {
    const updatedRoleProgress = toggleGuideChecklistItem(roleId, itemId);
    setCheckedByRole((prev) => ({
      ...prev,
      [roleId]: updatedRoleProgress,
    }));
  };

  const handleResetChecklist = (roleId: GuideRoleId) => {
    resetGuideChecklistProgress(roleId);
    setCheckedByRole((prev) => ({
      ...prev,
      [roleId]: {},
    }));
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const guidesToRender = useMemo<GuideRoleDefinition[]>(() => {
    const baseList =
      normalizedQuery && searchScope === 'all'
        ? [...visibleGuides]
        : [activeGuide];

    if (!normalizedQuery) return baseList;

    const tokens = normalizedQuery
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2);

    const matchesText = (haystack: string) => {
      const lower = haystack.toLowerCase();
      if (lower.includes(normalizedQuery)) return true;
      if (tokens.length === 0) return false;
      return tokens.every((tok) => lower.includes(tok));
    };

    return baseList
      .map((g) => {
        const matchesRoleMeta = matchesText(
          `${g.title} ${g.shortTitle} ${g.tagline} ${g.keywords.join(' ')}`
        );

        const quickChecklist = matchesRoleMeta
          ? g.quickChecklist
          : g.quickChecklist.filter((c) =>
              matchesText(`${c.label} ${c.detail}`)
            );

        const articles = g.articles.filter((a) =>
          matchesText(
            `${a.title} ${a.shortHint} ${a.category} ${a.summary} ${a.flowBadges.join(' ')} ${a.steps.join(' ')} ${a.keywords.join(' ')} ${a.proTip || ''} ${a.caution || ''}`
          )
        );

        const rulesAndSafety = g.rulesAndSafety.filter((r) =>
          matchesText(`${r.title} ${r.badge} ${r.description}`)
        );

        const faqs = g.faqs.filter((f) =>
          matchesText(`${f.question} ${f.answer} ${f.keywords.join(' ')}`)
        );

        return {
          ...g,
          quickChecklist,
          articles,
          rulesAndSafety,
          faqs,
        };
      })
      .filter(
        (g) =>
          g.quickChecklist.length > 0 ||
          g.articles.length > 0 ||
          g.rulesAndSafety.length > 0 ||
          g.faqs.length > 0
      );
  }, [activeGuide, visibleGuides, normalizedQuery, searchScope]);

  const internalOpsCount = visibleRoleIds.length - PUBLIC_OPERATIONAL_GUIDE_ORDER.length;
  const heroRoleBadgeLabel =
    internalOpsCount > 0
      ? `DD oodle Help Hub • 8 Roles + ${internalOpsCount} Ops`
      : 'DD oodle Help Hub • All 8 Roles';

  return (
    <main className="min-h-screen w-full max-w-full min-w-0 overflow-x-clip bg-[var(--ps-bg)] text-[var(--ps-text)] pb-24">
      {/* Top Hero & Search Header */}
      <section className="border-b border-[var(--ps-border)] bg-[var(--ps-surface)]">
        <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:px-8 space-y-4">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1.5 max-w-2xl">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--ps-accent)]/12 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-accent)]">
                <BookOpen className="h-3.5 w-3.5" />
                <span>{heroRoleBadgeLabel}</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--ps-text)]">
                How DD oodle Works — Step-by-Step Guides
              </h1>
              <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] leading-relaxed">
                Plain-English checklists, guides, and quick links for customers,
                local shop owners, counter staff, print shops, venue hosts, bus
                operators, drivers, and bulletin publishers in Lamka.
              </p>
            </div>

            {/* Instant Cross-Role Search Bar + Scope Toggle */}
            <div className="w-full lg:max-w-md space-y-2">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-[var(--ps-text-muted)]" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Sangam plots, POS counter, bus seats, print, LPG..."
                  aria-label="Search all role guides, checklists, and FAQs"
                  data-testid="guides-search-input"
                  className="h-11 min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-10 pr-12 text-xs font-medium text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear guide search"
                    className="absolute right-0 inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              {normalizedQuery && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-[var(--ps-text-muted)]">
                    Search scope:
                  </span>
                  <div className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5 gap-0.5">
                    <button
                      type="button"
                      onClick={() => setSearchScope('all')}
                      className={`min-h-[44px] rounded-lg px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                        searchScope === 'all'
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      All Guides ({visibleGuides.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSearchScope('active')}
                      className={`min-h-[44px] rounded-lg px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                        searchScope === 'active'
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {activeGuide.shortTitle} Only
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Horizontal Scrollable 8-Role (+ Authorized Internal Ops) Switcher Strip */}
          {hatsLoading ? (
            <div className="flex items-center gap-2 pt-1 pb-1 overflow-hidden">
              <div className="dd-shimmer h-11 w-28 shrink-0 rounded-xl" />
              <div className="dd-shimmer h-11 w-32 shrink-0 rounded-xl" />
              <div className="dd-shimmer h-11 w-28 shrink-0 rounded-xl" />
              <div className="dd-shimmer h-11 w-32 shrink-0 rounded-xl" />
            </div>
          ) : (
            <div
              role="tablist"
              aria-label="Select Role Guide"
              data-testid="guides-role-switcher"
              className="flex w-full max-w-full min-w-0 items-center gap-2 overflow-x-auto no-scrollbar pt-1 pb-1"
            >
              {visibleGuides.map((role) => {
                const Icon = ROLE_ICON_MAP[role.id];
                const isSelected = selectedRole === role.id;
                const isCurrentUserRole = primaryUserRole === role.id;
                const isInternalOps = role.visibility === 'internal_ops';
                const roleProgress = checkedByRole[role.id] || {};
                const roleDone = role.quickChecklist.filter(
                  (i) => roleProgress[i.id]
                ).length;

                return (
                  <button
                    key={role.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    data-testid={`guide-role-pill-${role.id}`}
                    onClick={() => handleSelectRole(role.id)}
                    className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 hover:bg-[var(--ps-surface-alt)]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{role.shortTitle}</span>
                    {isInternalOps && (
                      <span
                        className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[9px] font-extrabold uppercase ${
                          isSelected
                            ? 'bg-white/20 text-[var(--ps-accent-fg)]'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        <Lock className="h-2.5 w-2.5" />
                        <span>{role.id === 'super_admin' ? 'Admin' : 'Ops'}</span>
                      </span>
                    )}
                    {isCurrentUserRole && !isInternalOps && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[9px] font-extrabold uppercase ${
                          isSelected
                            ? 'bg-white/20 text-[var(--ps-accent-fg)]'
                            : 'bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]'
                        }`}
                      >
                        Your Role
                      </span>
                    )}
                    {roleDone > 0 && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          isSelected
                            ? 'bg-black/20 text-[var(--ps-accent-fg)]'
                            : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {roleDone}/{role.quickChecklist.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Main Content Area */}
      <div className="mx-auto max-w-7xl px-4 pt-6 sm:px-6 lg:px-8 space-y-8">
        {guidesToRender.length === 0 ? (
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-3">
            <HelpCircle className="mx-auto h-8 w-8 text-[var(--ps-text-muted)]" />
            <h2 className="text-base font-extrabold text-[var(--ps-text)]">
              No guide topics matched &ldquo;{searchQuery}&rdquo;
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
              Try searching a simpler word like &ldquo;print&rdquo;, &ldquo;POS&rdquo;,
              &ldquo;Sangam&rdquo;, &ldquo;bus&rdquo;, or &ldquo;LPG&rdquo;, or clear
              your search to browse all step-by-step guides.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {searchScope !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSearchScope('all')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                >
                  <span>Search All Guides</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <span>Clear Search</span>
              </button>
            </div>
          </div>
        ) : (
          guidesToRender.map((guide) => {
            const RoleIcon = ROLE_ICON_MAP[guide.id];
            const roleChecklist = checkedByRole[guide.id] || {};
            const doneCount = guide.quickChecklist.filter(
              (i) => roleChecklist[i.id]
            ).length;
            const totalCount = guide.quickChecklist.length;

            return (
              <div
                key={guide.id}
                data-testid={`role-guide-section-${guide.id}`}
                className="space-y-6"
              >
                {/* Role Overview Banner Card */}
                <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 sm:p-6 shadow-xs">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] border border-[var(--ps-accent)]/25">
                        <RoleIcon className="h-6 w-6" />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                            {guide.audienceBadge}
                          </span>
                          {guide.visibility === 'internal_ops' && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                              <Lock className="h-3 w-3" />
                              <span>Internal Operations</span>
                            </span>
                          )}
                          {guide.id === primaryUserRole && (
                            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                              Active Account Role
                            </span>
                          )}
                        </div>
                        <h2 className="text-xl font-extrabold tracking-tight text-[var(--ps-text)]">
                          {guide.title}
                        </h2>
                        <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] leading-relaxed max-w-3xl">
                          {guide.tagline}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <Link
                        href={guide.entryHref}
                        data-testid={`guide-primary-cta-${guide.id}`}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 transition-opacity"
                      >
                        <span>{guide.entryLabel}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                </section>

                {/* Grid: Left Rail (Checklist + Safety Rules), Right Column (Step-by-Step Guides & FAQs) */}
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
                  {/* Left Rail */}
                  <div className="lg:col-span-5 space-y-6">
                    {/* Quick-Start Checklist */}
                    {guide.quickChecklist.length > 0 && (
                      <section
                        data-testid={`guide-checklist-${guide.id}`}
                        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-4 shadow-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                              Quick-Start Checklist
                            </h3>
                            <p className="text-xs text-[var(--ps-text-muted)]">
                              {doneCount} of {totalCount} steps completed (saved
                              on this device)
                            </p>
                          </div>
                          {doneCount > 0 && (
                            <button
                              type="button"
                              onClick={() => handleResetChecklist(guide.id)}
                              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Reset</span>
                            </button>
                          )}
                        </div>

                        {/* Progress Bar */}
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--ps-surface-alt)]">
                          <div
                            className="h-full rounded-full bg-[var(--ps-accent)] transition-all duration-300"
                            style={{
                              width: `${
                                totalCount > 0
                                  ? Math.round((doneCount / totalCount) * 100)
                                  : 0
                              }%`,
                            }}
                          />
                        </div>

                        <div className="space-y-2.5">
                          {guide.quickChecklist.map((item, idx) => {
                            const isChecked = Boolean(roleChecklist[item.id]);
                            return (
                              <div
                                key={item.id}
                                className={`rounded-xl border p-3.5 transition-colors ${
                                  isChecked
                                    ? 'border-emerald-500/35 bg-emerald-500/8'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                                }`}
                              >
                                <div className="flex items-start gap-3">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleToggleChecklist(guide.id, item.id)
                                    }
                                    aria-pressed={isChecked}
                                    data-testid={`guide-check-btn-${item.id}`}
                                    className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] -m-2 shrink-0 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:text-[var(--ps-accent)] cursor-pointer"
                                  >
                                    {isChecked ? (
                                      <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                                    ) : (
                                      <Circle className="h-5 w-5" />
                                    )}
                                  </button>

                                  <div className="min-w-0 flex-1 space-y-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleToggleChecklist(guide.id, item.id)
                                      }
                                      className="text-left w-full min-h-[44px] flex flex-col justify-center cursor-pointer"
                                    >
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-accent)] block">
                                        Step {idx + 1}
                                      </span>
                                      <span
                                        className={`text-xs font-extrabold text-[var(--ps-text)] block ${
                                          isChecked
                                            ? 'line-through opacity-80'
                                            : ''
                                        }`}
                                      >
                                        {item.label}
                                      </span>
                                    </button>
                                    <p className="text-xs leading-relaxed text-[var(--ps-text-muted)]">
                                      {item.detail}
                                    </p>
                                    {item.ctaHref && item.ctaLabel && (
                                      <div className="pt-1">
                                        <Link
                                          href={item.ctaHref}
                                          className="inline-flex min-h-[44px] items-center gap-1 text-xs font-bold text-[var(--ps-accent)] hover:underline"
                                        >
                                          <span>{item.ctaLabel}</span>
                                          <ArrowRight className="h-3 w-3" />
                                        </Link>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    )}

                    {/* Safety & Privacy Rules */}
                    {guide.rulesAndSafety.length > 0 && (
                      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-3.5 shadow-xs">
                        <div className="flex items-center gap-2">
                          <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                          <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                            Safety &amp; Trust Guidelines
                          </h3>
                        </div>

                        <div className="space-y-2.5">
                          {guide.rulesAndSafety.map((rule) => (
                            <div
                              key={rule.id}
                              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-1.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-extrabold text-[var(--ps-text)]">
                                  {rule.title}
                                </span>
                                <span className="rounded-md bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent)]">
                                  {rule.badge}
                                </span>
                              </div>
                              <p className="text-xs leading-relaxed text-[var(--ps-text-muted)]">
                                {rule.description}
                              </p>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </div>

                  {/* Right Column: Expandable Step-by-Step Guides & FAQs */}
                  <div className="lg:col-span-7 space-y-6">
                    {guide.articles.length > 0 && (
                      <section className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Sparkles className="h-4 w-4 text-[var(--ps-accent)]" />
                            <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                              Step-by-Step Guides
                            </h3>
                          </div>
                          <span className="text-xs text-[var(--ps-text-muted)]">
                            {guide.articles.length}{' '}
                            {guide.articles.length === 1 ? 'guide' : 'guides'}
                          </span>
                        </div>

                        <div className="space-y-3">
                          {guide.articles.map((article) => {
                            const isExpanded =
                              Boolean(openArticleIds[article.id]) ||
                              Boolean(normalizedQuery);
                            const isHighlighted =
                              highlightedArticleId === article.id;

                            return (
                              <article
                                key={article.id}
                                id={`guide-article-${article.id}`}
                                data-testid={`guide-workflow-card-${article.id}`}
                                className={`scroll-mt-24 rounded-2xl border bg-[var(--ps-surface)] overflow-hidden shadow-xs transition-all ${
                                  isHighlighted
                                    ? 'border-[var(--ps-accent)] ring-2 ring-[var(--ps-ring)]'
                                    : 'border-[var(--ps-border)]'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenArticleIds((prev) => ({
                                      ...prev,
                                      [article.id]: !isExpanded,
                                    }))
                                  }
                                  aria-expanded={isExpanded}
                                  className="flex w-full min-h-[56px] items-center justify-between gap-3 px-4 py-3.5 sm:px-5 text-left hover:bg-[var(--ps-surface-alt)]/50 transition-colors cursor-pointer"
                                >
                                  <div className="space-y-1 min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent)]">
                                        {article.category}
                                      </span>
                                      {isHighlighted && (
                                        <span className="rounded-full bg-[var(--ps-accent)]/15 px-2 py-0.5 text-[9px] font-extrabold uppercase text-[var(--ps-accent)]">
                                          Selected Guide
                                        </span>
                                      )}
                                    </div>
                                    <h4 className="text-sm font-extrabold text-[var(--ps-text)]">
                                      {article.title}
                                    </h4>
                                    <p className="text-xs text-[var(--ps-text-muted)] line-clamp-2">
                                      {article.summary}
                                    </p>
                                  </div>
                                  <span className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]">
                                    {isExpanded ? (
                                      <ChevronUp className="h-4 w-4" />
                                    ) : (
                                      <ChevronDown className="h-4 w-4" />
                                    )}
                                  </span>
                                </button>

                                {isExpanded && (
                                  <div className="border-t border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 py-4 sm:px-5 space-y-4">
                                    {/* Visual Flow Badges */}
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {article.flowBadges.map((badge, bIdx) => (
                                        <React.Fragment
                                          key={`${article.id}-flow-${bIdx}`}
                                        >
                                          <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-text)]">
                                            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[var(--ps-accent)]/15 text-[10px] font-extrabold text-[var(--ps-accent)]">
                                              {bIdx + 1}
                                            </span>
                                            <span>{badge}</span>
                                          </span>
                                          {bIdx < article.flowBadges.length - 1 && (
                                            <ArrowRight className="h-3 w-3 text-[var(--ps-text-muted)] shrink-0" />
                                          )}
                                        </React.Fragment>
                                      ))}
                                    </div>

                                    {/* Numbered Plain-English Steps */}
                                    <ol className="space-y-2.5">
                                      {article.steps.map((stepText, sIdx) => (
                                        <li
                                          key={`${article.id}-step-${sIdx}`}
                                          className="flex items-start gap-2.5 text-xs leading-relaxed text-[var(--ps-text)]"
                                        >
                                          <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[10px] font-extrabold text-[var(--ps-accent-fg)]">
                                            {sIdx + 1}
                                          </span>
                                          <span>{stepText}</span>
                                        </li>
                                      ))}
                                    </ol>

                                    {article.proTip && (
                                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/8 p-3 text-xs text-emerald-800 dark:text-emerald-200">
                                        <strong>Helpful Tip:</strong>{' '}
                                        {article.proTip}
                                      </div>
                                    )}

                                    {article.caution && (
                                      <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                                        <strong>Good to Know:</strong>{' '}
                                        {article.caution}
                                      </div>
                                    )}

                                    <div className="pt-1 flex items-center justify-end">
                                      <Link
                                        href={article.ctaHref}
                                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 transition-opacity"
                                      >
                                        <span>{article.ctaLabel}</span>
                                        <ArrowRight className="h-3.5 w-3.5" />
                                      </Link>
                                    </div>
                                  </div>
                                )}
                              </article>
                            );
                          })}
                        </div>
                      </section>
                    )}

                    {/* Common Questions & FAQs */}
                    {guide.faqs.length > 0 && (
                      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-3.5 shadow-xs">
                        <div className="flex items-center gap-2">
                          <HelpCircle className="h-4 w-4 text-[var(--ps-accent)]" />
                          <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                            {guide.shortTitle} Common Questions
                          </h3>
                        </div>

                        <div className="space-y-2">
                          {guide.faqs.map((faq) => {
                            const isFaqOpen =
                              Boolean(openFaqIds[faq.id]) ||
                              Boolean(normalizedQuery);
                            return (
                              <div
                                key={faq.id}
                                data-testid={`guide-faq-${faq.id}`}
                                className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] overflow-hidden"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenFaqIds((prev) => ({
                                      ...prev,
                                      [faq.id]: !isFaqOpen,
                                    }))
                                  }
                                  aria-expanded={isFaqOpen}
                                  className="flex w-full min-h-[48px] items-center justify-between gap-2 px-4 py-3 text-left text-xs font-extrabold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]/50 transition-colors cursor-pointer"
                                >
                                  <span>{faq.question}</span>
                                  {isFaqOpen ? (
                                    <ChevronUp className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)]" />
                                  ) : (
                                    <ChevronDown className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)]" />
                                  )}
                                </button>
                                {isFaqOpen && (
                                  <div className="border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 space-y-2.5 text-xs leading-relaxed text-[var(--ps-text-muted)]">
                                    <p>{faq.answer}</p>
                                    {faq.deepLinkUrl && (
                                      <div>
                                        <Link
                                          href={faq.deepLinkUrl}
                                          className="inline-flex min-h-[44px] items-center gap-1 text-xs font-bold text-[var(--ps-accent)] hover:underline"
                                        >
                                          <span>
                                            {faq.deepLinkLabel || 'Open Section'}
                                          </span>
                                          <ArrowRight className="h-3 w-3" />
                                        </Link>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </main>
  );
}

export default function GuidesPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-[var(--ps-bg)] px-4 py-8 text-[var(--ps-text)]">
          <div className="mx-auto max-w-7xl space-y-5">
            <div className="dd-shimmer h-28 w-full rounded-2xl" />
            <div className="dd-shimmer h-12 w-full rounded-xl" />
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="dd-shimmer h-96 lg:col-span-5 rounded-2xl" />
              <div className="dd-shimmer h-96 lg:col-span-7 rounded-2xl" />
            </div>
          </div>
        </main>
      }
    >
      <RoleGuidesHubInner />
    </Suspense>
  );
}
