'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ArrowLeft,
  Building2,
  Check,
  ChevronDown,
  Lock,
  Megaphone,
  Receipt,
  Shield,
  ShieldCheck,
  Store,
  Truck,
  Users,
} from 'lucide-react';
import { triggerUnmountOverlaysToMap } from '@/components/navigation/Breadcrumbs';
import { WorkspaceHelpButton } from '@/components/guides/WorkspaceHelpDrawer';
import { useHydrated } from '@/hooks/useHydrated';
import type { CanonicalWorkspaceHat } from '@/lib/auth/workspace-guard';
import { useAuth } from '@/lib/auth';
import { useLiveNavBadges } from '@/lib/hooks/useLiveNavBadges';
import { useOwnerCapabilities } from '@/lib/subscriptions/entitlements';
import type { RoleGuideId } from '@/lib/guides/role-guides';

export interface WorkspaceRouteHeaderBarProps {
  activeHat: CanonicalWorkspaceHat;
  authorizedHats: CanonicalWorkspaceHat[];
  hatCounts?: Partial<Record<CanonicalWorkspaceHat, number>>;
  focusListingId?: string | null;
}

const HAT_META: Record<
  CanonicalWorkspaceHat,
  {
    label: string;
    shortLabel: string;
    href: string;
    icon: typeof Store;
  }
> = {
  owner: {
    label: 'My Businesses',
    shortLabel: 'My Businesses',
    href: '/workspace/owner',
    icon: Store,
  },
  staff: {
    label: 'Staff Desk',
    shortLabel: 'Staff Desk',
    href: '/workspace/staff',
    icon: Users,
  },
  advertiser: {
    label: 'Advertiser Desk',
    shortLabel: 'Advertiser',
    href: '/workspace/advertiser',
    icon: Megaphone,
  },
  driver: {
    label: 'Driver Console',
    shortLabel: 'Driver',
    href: '/workspace/driver',
    icon: Truck,
  },
  mediator: {
    label: 'Dispatch Mediator',
    shortLabel: 'Mediator',
    href: '/workspace/mediator',
    icon: ShieldCheck,
  },
  hub_manager: {
    label: 'Hub Manager',
    shortLabel: 'Hub Manager',
    href: '/workspace/hub',
    icon: Building2,
  },
  master_control: {
    label: 'Superadmin',
    shortLabel: 'Superadmin',
    href: '/admin',
    icon: Shield,
  },
};

const DISPLAY_ORDER: CanonicalWorkspaceHat[] = [
  'owner',
  'staff',
  'advertiser',
  'driver',
  'mediator',
  'hub_manager',
  'master_control',
];

export function WorkspaceRouteHeaderBar({
  activeHat,
  authorizedHats,
  hatCounts = {},
  focusListingId,
}: WorkspaceRouteHeaderBarProps) {
  const isMounted = useHydrated();
  const { user } = useAuth();
  const hydratedUserId = isMounted ? (user?.id ?? null) : null;
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const orderedHats = DISPLAY_ORDER.filter(
    (hat) => authorizedHats.includes(hat) || hat === activeHat
  );

  const canAccessPos =
    authorizedHats.includes('owner') ||
    authorizedHats.includes('staff') ||
    authorizedHats.includes('master_control');
  const isSuperAdmin = authorizedHats.includes('master_control');
  const ownerCaps = useOwnerCapabilities(
    canAccessPos && !focusListingId ? hydratedUserId : null,
    canAccessPos && isMounted ? focusListingId : null,
    isSuperAdmin
  );
  const posLocked =
    isMounted && canAccessPos && !ownerCaps.isLoading && !ownerCaps.canUsePos;
  const isOnPosRoute = Boolean(pathname && pathname.startsWith('/workspace/pos'));
  const posHref = focusListingId
    ? `/workspace/pos?listing=${encodeURIComponent(focusListingId)}`
    : '/workspace/pos';

  const liveBadges = useLiveNavBadges({
    userId: hydratedUserId,
    hasOwnerHat: orderedHats.includes('owner'),
    hasStaffHat: orderedHats.includes('staff'),
    hasAdvertiserHat: orderedHats.includes('advertiser'),
    hasDriverHat: orderedHats.includes('driver'),
    hasMediatorHat: orderedHats.includes('mediator'),
    hasHubManagerHat: orderedHats.includes('hub_manager'),
    hasMasterControlHat: orderedHats.includes('master_control'),
  });

  const liveHatCounts: Partial<Record<CanonicalWorkspaceHat, number>> = {
    owner: liveBadges.workspaceHatCounts.owner,
    staff: liveBadges.workspaceHatCounts.staff,
    advertiser: liveBadges.workspaceHatCounts.advertiser,
    driver: liveBadges.workspaceHatCounts.driver,
    mediator: liveBadges.workspaceHatCounts.mediator,
    hub_manager: liveBadges.workspaceHatCounts.hubManager,
    master_control: liveBadges.workspaceHatCounts.masterControl,
  };

  const getCountForHat = (hatKey: CanonicalWorkspaceHat): number => {
    const liveVal = isMounted ? liveHatCounts[hatKey] : undefined;
    const propVal = hatCounts[hatKey];
    if (typeof liveVal === 'number' && liveVal > 0) return liveVal;
    if (typeof propVal === 'number' && propVal > 0) return propVal;
    return 0;
  };

  const authorizedGuideRoles: RoleGuideId[] = Array.from(
    new Set<RoleGuideId>([
      'visitor',
      ...orderedHats.map((hat): RoleGuideId =>
        hat === 'master_control' ? 'super_admin' : (hat as RoleGuideId)
      ),
    ])
  );

  const closeMenu = useCallback(() => setMobileMenuOpen(false), []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        closeMenu();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileMenuOpen, closeMenu]);

  const handleExploreClick = () => {
    triggerUnmountOverlaysToMap();
    if (focusListingId && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('printswift:focus-map-listing', {
          detail: { listingId: focusListingId },
        })
      );
    }
  };

  const activeMeta = HAT_META[activeHat];
  const ActiveHatIcon = activeMeta.icon;
  const activeCount = getCountForHat(activeHat);

  return (
    <div
      data-testid="workspace-hat-shell"
      data-active-hat={activeHat}
      className="sticky top-[var(--header-visible-height,56px)] z-[40] w-full max-w-full border-b border-[var(--ps-border)] bg-[var(--ps-surface)]/95 backdrop-blur-md transition-[top] duration-300 ease-out"
    >
      <div className="mx-auto w-full max-w-7xl min-w-0 px-3 sm:px-5 py-2 flex items-center justify-between gap-2">
        {/* MOBILE / TABLET (< lg): Compact Single Dropdown Workspace Switcher */}
        <div ref={dropdownRef} className="relative lg:hidden flex-1 min-w-0">
          <button
            type="button"
            data-testid="workspace-mobile-switcher-btn"
            aria-haspopup="menu"
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="inline-flex min-h-[44px] w-full max-w-xs items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] shadow-2xs transition hover:border-[var(--ps-accent)] cursor-pointer"
          >
            {isOnPosRoute ? (
              <Receipt
                className="h-4 w-4 shrink-0 text-[var(--ps-accent)]"
                aria-hidden="true"
              />
            ) : (
              <ActiveHatIcon
                className="h-4 w-4 shrink-0 text-[var(--ps-accent)]"
                aria-hidden="true"
              />
            )}
            <span className="truncate min-w-0 flex-1 text-left">
              <span className="font-semibold text-[var(--ps-text-muted)]">
                Workspace:{' '}
              </span>
              <span>{isOnPosRoute ? 'POS Counter' : activeMeta.label}</span>
            </span>
            {!isOnPosRoute && activeCount > 0 && (
              <span className="shrink-0 rounded-full bg-[var(--ps-accent)] px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ps-accent-fg)] tabular-nums">
                {activeCount}
              </span>
            )}
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-[var(--ps-text-muted)] transition-transform ${
                mobileMenuOpen ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {mobileMenuOpen && (
            <div
              role="menu"
              aria-label="Switch workspace"
              data-testid="workspace-mobile-switcher-menu"
              className="absolute left-0 top-full z-[95] mt-1.5 w-64 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1.5 shadow-2xl"
            >
              <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                Authorized Workspaces ({orderedHats.length})
              </div>
              <div className="space-y-0.5">
                {orderedHats.map((hatKey) => {
                  const meta = HAT_META[hatKey];
                  const Icon = meta.icon;
                  const isSelected = !isOnPosRoute && activeHat === hatKey;
                  const count = getCountForHat(hatKey);
                  return (
                    <Link
                      key={hatKey}
                      href={meta.href}
                      role="menuitem"
                      aria-current={isSelected ? 'page' : undefined}
                      data-testid={`workspace-hat-mobile-item-${hatKey}`}
                      onClick={closeMenu}
                      className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 text-xs font-semibold transition-colors ${
                        isSelected
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                      }`}
                    >
                      <span className="inline-flex min-w-0 items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">{meta.label}</span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1.5">
                        {count > 0 && (
                          <span
                            className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-extrabold tabular-nums ${
                              isSelected
                                ? 'bg-[var(--ps-accent-fg)]/18 text-[var(--ps-accent-fg)]'
                                : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                            }`}
                          >
                            {count}
                          </span>
                        )}
                        {isSelected && (
                          <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                      </span>
                    </Link>
                  );
                })}
                {canAccessPos && (
                  <Link
                    href={posHref}
                    role="menuitem"
                    aria-current={isOnPosRoute ? 'page' : undefined}
                    data-testid="workspace-hat-mobile-item-pos"
                    onClick={closeMenu}
                    className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 text-xs font-bold transition-colors ${
                      isOnPosRoute
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                    }`}
                  >
                    <span className="inline-flex min-w-0 items-center gap-2.5">
                      <Receipt className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">POS Counter</span>
                    </span>
                    {isOnPosRoute && (
                      <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                  </Link>
                )}
              </div>
            </div>
          )}
        </div>

        {/* DESKTOP (lg+): Horizontal Workspace Pill Strip */}
        <nav
          aria-label="Operational workspace hats"
          data-testid="workspace-hat-switcher-bar"
          data-tour="workspace-hat-switcher"
          className="hidden lg:flex flex-1 min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar"
        >
          {orderedHats.map((hatKey) => {
            const meta = HAT_META[hatKey];
            const Icon = meta.icon;
            const isSelected = !isOnPosRoute && activeHat === hatKey;
            const count = getCountForHat(hatKey);

            return (
              <Link
                key={hatKey}
                href={meta.href}
                aria-current={isSelected ? 'page' : undefined}
                data-testid={`workspace-hat-tab-${hatKey}`}
                className={`min-h-[44px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  isSelected
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                    : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{meta.label}</span>
                {count > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold tabular-nums ${
                      isSelected
                        ? 'bg-[var(--ps-accent-fg)]/18 text-[var(--ps-accent-fg)]'
                        : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5 shrink-0">
          {canAccessPos && (
            <Link
              href={posHref}
              aria-current={isOnPosRoute ? 'page' : undefined}
              aria-label={
                posLocked
                  ? 'POS Counter (Subscription upgrade required)'
                  : 'Open POS Counter'
              }
              title={
                posLocked
                  ? 'POS Counter — Upgrade Plan Required'
                  : 'POS Counter'
              }
              data-testid="workspace-pos-quick-launch-btn"
              className={`relative h-11 w-11 min-h-[44px] min-w-[44px] rounded-xl text-xs font-extrabold inline-flex items-center justify-center shrink-0 transition-colors ${
                isOnPosRoute
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                  : posLocked
                    ? 'border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                    : 'border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)]'
              }`}
            >
              <Receipt className="w-4 h-4 shrink-0" aria-hidden="true" />
              {posLocked && !isOnPosRoute && (
                <span
                  aria-hidden="true"
                  className="absolute -right-1 -top-1 inline-flex h-4 w-4 items-center justify-center rounded-full border border-[var(--ps-surface)] bg-amber-500 text-white"
                >
                  <Lock className="h-2.5 w-2.5" />
                </span>
              )}
            </Link>
          )}
          <WorkspaceHelpButton
            roleId={activeHat === 'master_control' ? 'super_admin' : activeHat}
            authorizedRoles={authorizedGuideRoles}
            compact
            testId="workspace-hat-role-guide-btn"
          />
          <Link
            href="/explore"
            onClick={handleExploreClick}
            aria-label="Explore Map"
            title="Explore Map"
            className="h-11 min-h-[44px] px-2.5 sm:px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Explore Map</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

export default WorkspaceRouteHeaderBar;
