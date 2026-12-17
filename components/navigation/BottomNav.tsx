'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  CalendarCheck,
  Compass,
  Home,
  Landmark,
  Newspaper,
  ShoppingBag,
} from 'lucide-react';
import { useAppStore, useAuth } from '@/lib/store';
import { useHydrated } from '@/hooks/useHydrated';
import type { LiveNavBadges } from '@/lib/hooks/useLiveNavBadges';
import type { GlobalNavDestination, NavItemConfig } from './Header';

export interface BottomNavProps {
  navItems?: NavItemConfig[];
  activeNav: GlobalNavDestination;
  fullPageListingId: string | null;
  onActivateNavDestination: (id: GlobalNavDestination) => void;
  onOpenAuthModal?: () => void;
  optimisticRole?: string;
  variant?: 'bottom' | 'rail';
  mobileScrollDirection?: 'up' | 'down' | null;
  liveBadges?: LiveNavBadges;
}

interface MobileTabItem {
  id: GlobalNavDestination;
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeCount?: number;
}

function formatBadgeCount(n: number): string {
  if (n > 99) return '99+';
  return String(n);
}

export function BottomNav({
  activeNav,
  fullPageListingId,
  onActivateNavDestination,
  optimisticRole,
  variant = 'bottom',
  mobileScrollDirection = null,
  liveBadges,
}: BottomNavProps) {
  const pathname = usePathname() || '/';
  const isMounted = useHydrated();
  const { currentUser } = useAppStore();
  const { user: authUser, session: activeSession, role: syncedAuthRole } =
    useAuth();
  const isAuthenticated = isMounted && Boolean(authUser || activeSession?.user);

  const resolvedRole = isMounted
    ? (
        optimisticRole ||
        (authUser ? syncedAuthRole : '') ||
        currentUser.adminRole ||
        currentUser.roleType ||
        'visitor'
      )
        .toString()
        .toLowerCase()
    : 'visitor';

  const bookingsCount = isAuthenticated ? (liveBadges?.bookingsActive ?? 0) : 0;
  const commerceCount = isAuthenticated ? (liveBadges?.commerceActive ?? 0) : 0;

  // 6 consistent flat mobile tabs for ALL users (Home, Explore, Bookings, Marketplace, Civic, Bulletin)
  // No elevated or highlighted middle button — only the active route gets var(--ps-accent) highlight.
  const mobileTabs: MobileTabItem[] = [
    { id: 'home', label: 'Home', href: '/', icon: Home },
    { id: 'explore', label: 'Explore', href: '/explore', icon: Compass },
    {
      id: 'bookings',
      label: 'Bookings',
      href: '/bookings',
      icon: CalendarCheck,
      badgeCount: bookingsCount,
    },
    {
      id: 'market',
      label: 'Marketplace',
      href: '/marketplace',
      icon: ShoppingBag,
      badgeCount: commerceCount,
    },
    {
      id: 'civic',
      label: 'Civic',
      href: '/civic',
      icon: Landmark,
    },
    {
      id: 'bulletin',
      label: 'Bulletin',
      href: '/bulletin',
      icon: Newspaper,
      badgeCount: isMounted ? (liveBadges?.newBulletinsCount ?? 0) : 0,
    },
  ];

  const isItemActive = (id: GlobalNavDestination) => {
    if (pathname.startsWith('/workspace') || pathname.startsWith('/admin')) {
      return false;
    }
    if (id === 'home') return pathname === '/';
    if (id === 'explore') return pathname.startsWith('/explore');
    if (id === 'bookings')
      return pathname.startsWith('/bookings') || pathname.startsWith('/vehicles');
    if (id === 'pick_n_drop') return pathname.startsWith('/pick-n-drop');
    if (id === 'market') return pathname.startsWith('/marketplace');
    if (id === 'vehicles') return pathname.startsWith('/vehicles');
    if (id === 'bulletin') return pathname.startsWith('/bulletin');
    if (id === 'civic') return pathname.startsWith('/civic');
    if (id === 'saved')
      return pathname.startsWith('/saved') || pathname.startsWith('/bookmarks');
    if (id === 'activity')
      return pathname.startsWith('/activity') || pathname.startsWith('/activities');
    if (id === 'workspace')
      return pathname.startsWith('/workspace') || pathname.startsWith('/admin');
    if (id === 'profile') return pathname.startsWith('/profile');
    return false;
  };

  if (variant === 'rail') {
    return (
      <nav
        aria-label="Mobile landscape vertical navigation rail"
        data-testid="landscape-vertical-nav-rail"
        data-user-role={resolvedRole}
        className="nav-vertical-responsive w-[78px] h-full shrink-0 flex-col items-center justify-start pt-3 pb-3 gap-2 px-1 border-r border-[var(--ps-border)] bg-[var(--ps-surface)]/95 backdrop-blur-md z-[50] select-none overflow-y-auto overflow-x-hidden"
      >
        {mobileTabs.map((item) => {
          const Icon = item.icon;
          const isActive = isItemActive(item.id);
          const count = item.badgeCount ?? 0;
          const railItemClasses = `relative w-[68px] min-h-[48px] py-1.5 px-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] ${
            isActive
              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] font-semibold shadow-xs'
              : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
          }`;

          return (
            <Link
              key={item.id}
              href={item.href}
              onClick={(e) => {
                if (item.id === 'explore' && pathname === '/explore') {
                  e.preventDefault();
                  onActivateNavDestination('explore');
                } else if (fullPageListingId && item.id === activeNav) {
                  onActivateNavDestination(item.id);
                }
              }}
              title={item.label}
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              data-testid={`mobile-nav-${item.id}`}
              data-rail-nav={item.id}
              className={railItemClasses}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="text-[9.5px] leading-[1.15] text-center whitespace-normal break-words max-w-full">
                {item.label}
              </span>
              {count > 0 && (
                <span
                  data-testid={`mobile-nav-badge-${item.id}`}
                  className="absolute top-0.5 right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-extrabold leading-none flex items-center justify-center shadow-xs tabular-nums ring-2 ring-[var(--ps-surface)]"
                >
                  {formatBadgeCount(count)}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
    );
  }

  return (
    <nav
      aria-label="Mobile bottom navigation"
      data-testid="mobile-bottom-nav"
      data-user-role={resolvedRole}
      data-scroll-direction={mobileScrollDirection || 'none'}
      className="nav-bottom-responsive fixed bottom-0 left-0 right-0 z-[50] h-14 min-h-[56px] max-h-14 w-full overflow-hidden bg-[var(--ps-surface)]/98 backdrop-blur-md border-t border-[var(--ps-border)] px-1 py-1 pb-[env(safe-area-inset-bottom)] !grid grid-cols-6 items-center gap-0.5 shrink-0 select-none transition-transform duration-300"
    >
      {mobileTabs.map((item) => {
        const Icon = item.icon;
        const isActive = isItemActive(item.id);
        const count = item.badgeCount ?? 0;
        const bottomItemClasses = `relative min-w-0 w-full h-full px-0.5 flex flex-col items-center justify-center gap-0.5 rounded-xl whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] ${
          isActive
            ? 'font-bold bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
            : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] font-medium'
        }`;

        return (
          <Link
            key={item.id}
            href={item.href}
            onClick={(e) => {
              if (item.id === 'explore' && pathname === '/explore') {
                e.preventDefault();
                onActivateNavDestination('explore');
              } else if (fullPageListingId && item.id === activeNav) {
                onActivateNavDestination(item.id);
              }
            }}
            title={item.label}
            aria-label={item.label}
            aria-current={isActive ? 'page' : undefined}
            data-testid={`mobile-nav-${item.id}`}
            className={bottomItemClasses}
          >
            <div className="relative inline-flex items-center justify-center">
              <Icon className="w-4 h-4 shrink-0" />
              {count > 0 && (
                <span
                  data-testid={`mobile-nav-badge-${item.id}`}
                  className="absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-extrabold leading-none flex items-center justify-center shadow-xs tabular-nums ring-1 ring-[var(--ps-surface)]"
                >
                  {formatBadgeCount(count)}
                </span>
              )}
            </div>
            <span className="text-[9.5px] sm:text-[10px] leading-tight tracking-tight truncate max-w-full whitespace-nowrap">
              {item.label}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

export default BottomNav;
