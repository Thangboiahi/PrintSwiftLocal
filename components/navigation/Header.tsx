'use client';

import { getDisplayRoleLabel } from '@/lib/roles';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useHydrated } from '@/hooks/useHydrated';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AnimatePresence, motion, useMotionValueEvent, useScroll } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  Bell,
  Bookmark,
  Briefcase,
  Building2,
  CalendarCheck,
  Car,
  Compass,
  Eye,
  Facebook,
  FileText,
  Gift,
  Globe,
  Home,
  Info,
  Instagram,
  Landmark,
  Linkedin,
  LogIn,
  LogOut,
  Mail,
  Menu,
  MessageCircle,
  MessageSquare,
  Newspaper,
  Phone,
  RotateCcw,
  Search,
  Settings,
  Share2,
  Shield,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Truck,
  User,
  Users,
  X,
  Youtube,
} from 'lucide-react';
import { useHub } from '@/components/providers/AppConfigProvider';
import { ROUTES } from '@/lib/routes';
import {
  canRoleAccessAdmin,
  useAppStore,
  useAuth,
} from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { buildWhatsAppUrl } from '@/lib/utils/whatsapp';
import {
  fetchUserNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  subscribeToMyNotifications,
  type LiveNotificationRecord,
  type NotificationCategory,
} from '@/lib/supabase/notifications';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { HeaderScanButton } from '@/components/scanner/HeaderScanButton';
import { BrandLogoStatus } from '@/components/ui/BrandStatusLogo';
import { HubSwitcherPill } from '@/components/hub/HubSwitcherPill';
import { RoleToggleModal } from '@/components/profile/RoleToggleModal';
import { useModalLock } from '@/hooks/useModalLock';
import {
  useLiveNavBadges,
  type LiveNavBadges,
} from '@/lib/hooks/useLiveNavBadges';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { PWAInstallButton } from '@/components/pwa/PWAInstallButton';
import { AdminRole, AreaUnit, UserRoleType } from '@/lib/types';
import { authedRpc } from '@/lib/supabase/authed-rpc';


export interface OptimisticProfilePayload {
  userId?: string;
  fullName: string;
  phone: string;
  avatarUrl: string;
  socialLinks: Record<string, string>;
  role?: string;
}

export const OPTIMISTIC_PROFILE_STORAGE_KEY = 'printswift:optimistic-profile';

export function resolveSocialLinkHref(
  platform: string,
  rawValue: string
): string {
  const val = rawValue.trim();
  if (!val) return '#';
  if (val.startsWith('http://') || val.startsWith('https://')) {
    return val;
  }
  const lower = platform.toLowerCase();
  if (lower.includes('whatsapp')) {
    return buildWhatsAppUrl(val, '');
  }
  if (lower.includes('instagram')) {
    const handle = val.replace(/^@/, '');
    return `https://instagram.com/${handle}`;
  }
  if (lower.includes('facebook')) {
    const handle = val.replace(/^@/, '');
    return `https://facebook.com/${handle}`;
  }
  if (lower.includes('twitter') || lower === 'x') {
    const handle = val.replace(/^@/, '');
    return `https://x.com/${handle}`;
  }
  if (lower.includes('linkedin')) {
    return `https://linkedin.com/in/${val.replace(/^@/, '')}`;
  }
  if (lower.includes('youtube')) {
    return `https://youtube.com/${val.startsWith('@') ? val : `@${val}`}`;
  }
  return `https://${val}`;
}

export function SocialPlatformIcon({
  platform,
  className = 'h-4 w-4',
}: {
  platform: string;
  className?: string;
}) {
  const lower = platform.toLowerCase();
  if (lower.includes('whatsapp')) {
    return <MessageCircle className={className} aria-hidden="true" />;
  }
  if (lower.includes('instagram')) {
    return <Instagram className={className} aria-hidden="true" />;
  }
  if (lower.includes('facebook')) {
    return <Facebook className={className} aria-hidden="true" />;
  }
  if (lower.includes('linkedin')) {
    return <Linkedin className={className} aria-hidden="true" />;
  }
  if (lower.includes('youtube')) {
    return <Youtube className={className} aria-hidden="true" />;
  }
  if (lower.includes('twitter') || lower === 'x') {
    return <Share2 className={className} aria-hidden="true" />;
  }
  return <Globe className={className} aria-hidden="true" />;
}

export type GlobalNavDestination =
  | 'home'
  | 'explore'
  | 'bookings'
  | 'pick_n_drop'
  | 'market'
  | 'vehicles'
  | 'bulletin'
  | 'civic'
  | 'saved'
  | 'activity'
  | 'workspace'
  | 'profile';

interface OperationalHatsSummary {
  platform_role: string;
  owned_listings_count: number;
  owned_vehicles_count: number;
  active_staff_assignments: Array<{
    listing_id?: string;
    role_label?: string;
  }>;
  driver_profile: Record<string, unknown> | null;
  managed_hubs: Array<{ hub_id?: string }>;
  has_approved_advertiser_app?: boolean;
  has_approved_business_app?: boolean;
  has_active_advertiser_sub?: boolean;
  has_active_owner_sub?: boolean;
  authored_bulletins_count?: number;
  has_linked_civic_institution?: boolean;
}

const DESKTOP_PUBLIC_NAV_ITEMS: Array<{
  id: GlobalNavDestination;
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'home', label: 'Home', href: ROUTES.home, icon: Home },
  { id: 'explore', label: 'Explore', href: ROUTES.explore, icon: Compass },
  {
    id: 'bookings',
    label: 'Bookings',
    href: ROUTES.bookings,
    icon: CalendarCheck,
  },
  { id: 'market', label: 'Marketplace', href: ROUTES.marketplace, icon: ShoppingBag },
  { id: 'civic', label: 'Civic', href: ROUTES.civic, icon: Landmark },
  { id: 'bulletin', label: 'Bulletin', href: ROUTES.bulletin, icon: Newspaper },
];

export interface NavItemConfig {
  id: GlobalNavDestination;
  label: string;
  href?: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

export interface HeaderProps {
  layoutProfile: {
    isMobileLandscape: boolean;
  };
  headerLocality?: string;
  onSelectHeaderLocality?: (locality: string) => void;
  navItems?: NavItemConfig[];
  activeNav: GlobalNavDestination;
  isRouteOverlayActive: boolean;
  fullPageListingId: string | null;
  onActivateNavDestination: (id: GlobalNavDestination) => void;
  onOpenOwnerWorkspace: () => void;
  onOpenAdminWorkspace: () => void;
  onOpenAccountSettings: () => void;
  onOpenThemeModal?: () => void;
  onOpenAuthModal: () => void;
  onSignOut: () => void;
  areaUnit?: AreaUnit;
  unreadNotificationsCount: number;
  currentUser: {
    id: string;
    name: string;
    email: string;
    roleType: UserRoleType;
    adminRole?: AdminRole;
    avatarLabel: string;
  };
  authUser: {
    id?: string;
    email?: string | null;
    user_metadata?: Record<string, unknown>;
  } | null;
  isAdmin: boolean;
  optimisticName?: string;
  optimisticAvatarUrl?: string;
  isSearchFocused?: boolean;
  mobileScrollDirection?: 'up' | 'down' | null;
  isHeaderVisible?: boolean;
  onHeaderHeightChange?: (height: number) => void;
  onHeaderVisibilityChange?: (visible: boolean) => void;
  onLiveBadgesChange?: (badges: LiveNavBadges) => void;
  children?: React.ReactNode;
}

export function Header({
  layoutProfile,
  activeNav,
  isRouteOverlayActive,
  fullPageListingId,
  onActivateNavDestination,
  onOpenOwnerWorkspace,
  onOpenAdminWorkspace,
  onOpenAccountSettings,
  onOpenAuthModal,
  onSignOut,
  unreadNotificationsCount,
  currentUser,
  authUser,
  isAdmin,
  optimisticName,
  optimisticAvatarUrl,
  isSearchFocused = false,
  mobileScrollDirection = null,
  isHeaderVisible: externalIsHeaderVisible,
  onHeaderHeightChange,
  onHeaderVisibilityChange,
  onLiveBadgesChange,
  children,
}: HeaderProps) {
  const router = useRouter();
  const pathname = usePathname() || '/';
  const { activeHub } = useHub();
  const { savedListingIds, notifications: storeNotifications, markNotificationRead } =
    useAppStore();
  const {
    session: activeSession,
    role: syncedAuthRole,
    realRole: syncedRealRole,
    fullName: syncedFullName,
    avatarUrl: syncedAvatarUrl,
    isLoading: isAuthLoading,
  } = useAuth();
  const isMounted = useHydrated();
  const [isUnifiedMenuOpen, setIsUnifiedMenuOpen] = useState(false);
  const [isRoleToggleOpen, setIsRoleToggleOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [operationalHats, setOperationalHats] =
    useState<OperationalHatsSummary | null>(null);
  const hatsCacheUserRef = useRef<string>('');
  const [liveNotifications, setLiveNotifications] = useState<
    LiveNotificationRecord[]
  >([]);
  const [realtimeToast, setRealtimeToast] =
    useState<LiveNotificationRecord | null>(null);
  const [hasLoadedNotifications, setHasLoadedNotifications] = useState(false);
  const [isLoadingNotifications, setIsLoadingNotifications] = useState(false);
  const [isHidden, setIsHidden] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);
  const unifiedMenuRef = useRef<HTMLDivElement | null>(null);
  const notificationDropdownRef = useRef<HTMLDivElement | null>(null);
  const scrollStateByTargetRef = useRef<
    WeakMap<EventTarget, { lastY: number; anchorY: number; dir: 'up' | 'down' | null }>
  >(new WeakMap());
  const onHeaderHeightChangeRef = useRef(onHeaderHeightChange);
  const onHeaderVisibilityChangeRef = useRef(onHeaderVisibilityChange);
  const onLiveBadgesChangeRef = useRef(onLiveBadgesChange);

  // Lock body scroll, register Android back-button handler, and signal AssistantWidget when Hamburger Drawer is open
  useModalLock(isUnifiedMenuOpen, () => setIsUnifiedMenuOpen(false));

  useEffect(() => {
    onHeaderHeightChangeRef.current = onHeaderHeightChange;
  }, [onHeaderHeightChange]);

  useEffect(() => {
    onHeaderVisibilityChangeRef.current = onHeaderVisibilityChange;
  }, [onHeaderVisibilityChange]);

  useEffect(() => {
    onLiveBadgesChangeRef.current = onLiveBadgesChange;
  }, [onLiveBadgesChange]);

  useEffect(() => {
    const el = headerRef.current;
    if (!el || typeof window === 'undefined') return;

    const reportHeight = () => {
      const nextHeight = Math.round(el.getBoundingClientRect().height);
      if (nextHeight > 0) {
        onHeaderHeightChangeRef.current?.(nextHeight);
      }
    };

    reportHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reportHeight);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);

  // Phase 39: Read active user session for conditional authenticated vs guest header controls
  const isAuthenticated = Boolean(authUser || activeSession?.user);
  const activeUserId = authUser?.id || activeSession?.user?.id || '';

  const [syncedBookmarkCount, setSyncedBookmarkCount] = useState<number | null>(
    null
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let active = true;

    const handleBookmarksUpdated = async () => {
      if (!activeUserId) {
        if (active) setSyncedBookmarkCount(null);
        return;
      }
      let localCount: number | null = null;
      try {
        const raw = window.localStorage.getItem('printswift_local_demo_state_v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed?.savedListingIds)) {
            localCount = parsed.savedListingIds.length;
          }
        }
      } catch {
        // ignore storage parse error
      }
      if (active && localCount !== null) {
        setSyncedBookmarkCount(localCount);
      }

      if (activeUserId && isSupabaseConfigured()) {
        try {
          const { data } = await supabase
            .from('profiles')
            .select('saved_listing_ids')
            .eq('id', activeUserId)
            .maybeSingle();
          if (active && data) {
            const dbIds = (data as { saved_listing_ids?: unknown })
              .saved_listing_ids;
            if (Array.isArray(dbIds)) {
              setSyncedBookmarkCount(dbIds.length);
            }
          }
        } catch {
          // ignore non-fatal supabase error
        }
      }
    };

    void handleBookmarksUpdated();
    window.addEventListener('bookmarks_updated', handleBookmarksUpdated);
    return () => {
      active = false;
      window.removeEventListener('bookmarks_updated', handleBookmarksUpdated);
    };
  }, [activeUserId]);

  const handleNavItemClick = (id: GlobalNavDestination) => {
    if (id === 'home') {
      router.push('/');
      return;
    }
    if (id === 'explore') {
      if (pathname !== '/explore') {
        router.push('/explore');
        return;
      }
      onActivateNavDestination(id);
      return;
    }
    if (id === 'market') {
      router.push('/marketplace');
      return;
    }
    if (id === 'civic') {
      router.push('/civic');
      return;
    }
    if (id === 'bulletin') {
      router.push('/bulletin');
      return;
    }
    if (id === 'profile') {
      router.push('/profile');
      return;
    }
    if (id === 'saved') {
      router.push('/saved');
      return;
    }
    if (id === 'activity') {
      router.push('/activity');
      return;
    }
    if (id === 'workspace') {
      router.push('/workspace');
      return;
    }
    onActivateNavDestination(id);
  };

  // Pass V7: Desensitized Sticky Header Scroll Physics across ALL orientations (Portrait & Landscape)
  // Listens to BOTH window and #explore-scroll-container (landscape split-view & list feed panels).
  // - Ignore micro-deltas < 10px & elastic overscroll
  // - Hide only after >= 96px cumulative downward scroll and scrollY > 140px
  // - Reveal after >= 56px cumulative upward scroll or scrollY < 48px
  // - Enforce 280ms hysteresis cooldown after any state toggle
  const { scrollY } = useScroll();
  const windowScrollStateRef = useRef<{
    lastY: number;
    anchorY: number;
    dir: 'up' | 'down' | null;
  }>({ lastY: 0, anchorY: 0, dir: null });
  const lastToggleAtRef = useRef<number>(0);
  const isHiddenStateRef = useRef<boolean>(false);
  const consoleNavSuppressUntilRef = useRef<number>(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleConsoleInteract = () => {
      consoleNavSuppressUntilRef.current = Date.now() + 750;
    };
    window.addEventListener('dd:console-nav-interact', handleConsoleInteract);
    return () => {
      window.removeEventListener(
        'dd:console-nav-interact',
        handleConsoleInteract
      );
    };
  }, []);

  const isConsoleRevealSuppressed = useCallback(() => {
    if (typeof document !== 'undefined') {
      if (document.documentElement.dataset.consoleDrawerOpen === 'true') {
        return true;
      }
    }
    return Date.now() < consoleNavSuppressUntilRef.current;
  }, []);

  const commitHeaderHidden = useCallback((nextHidden: boolean, force = false) => {
    const now = Date.now();
    if (!force && nextHidden === isHiddenStateRef.current) {
      return false;
    }
    if (!force && now - lastToggleAtRef.current < 350) {
      return false;
    }
    isHiddenStateRef.current = nextHidden;
    lastToggleAtRef.current = now;
    setIsHidden(nextHidden);
    onHeaderVisibilityChangeRef.current?.(!nextHidden);
    return true;
  }, []);

  useMotionValueEvent(scrollY, 'change', (currentScrollY) => {
    if (typeof window !== 'undefined') {
      const docEl = document.documentElement;
      if (docEl.dataset.modalOpen === 'true') {
        return;
      }
      const maxScrollY = Math.max(0, docEl.scrollHeight - window.innerHeight);
      if (currentScrollY < 0 || (maxScrollY > 0 && currentScrollY > maxScrollY)) {
        return;
      }
      if (maxScrollY < 240) {
        return;
      }
    }

    const state = windowScrollStateRef.current;
    const prevY = state.lastY;
    const delta = currentScrollY - prevY;
    const suppressed = isConsoleRevealSuppressed();

    // Near-top guard (< 120px): never hide, auto-reveal cleanly
    if (currentScrollY < 120) {
      state.lastY = currentScrollY;
      state.anchorY = currentScrollY;
      state.dir = 'up';
      if (isHiddenStateRef.current && !suppressed) {
        commitHeaderHidden(false, true);
      }
      return;
    }

    // Dead-zone (< 18px): ignore micro-scroll jitter
    if (Math.abs(delta) < 18) {
      return;
    }

    if (currentScrollY < prevY) {
      // Direction flipped to UP: reset accumulator
      if (state.dir !== 'up') {
        state.dir = 'up';
        state.anchorY = prevY;
      }
      // 3x threshold: reveal after >= 168px cumulative upward scroll
      if (!suppressed && state.anchorY - currentScrollY >= 168) {
        if (commitHeaderHidden(false)) {
          state.anchorY = currentScrollY;
        }
      }
    } else if (currentScrollY > prevY) {
      // Direction flipped to DOWN: reset accumulator
      if (state.dir !== 'down') {
        state.dir = 'down';
        state.anchorY = prevY;
      }
      const deltaDown = currentScrollY - state.anchorY;
      // 3x threshold: hide after >= 288px cumulative downward scroll (and scrollY >= 120px)
      if (
        currentScrollY >= 120 &&
        deltaDown >= 288 &&
        !isUnifiedMenuOpen &&
        !isNotificationsOpen &&
        !isSearchFocused
      ) {
        if (commitHeaderHidden(true)) {
          state.anchorY = currentScrollY;
        }
      }
    }
    state.lastY = currentScrollY;
  });

  // Reset scroll hysteresis accumulators whenever the route changes or fullscreen map exits
  useEffect(() => {
    const resetHeaderScroll = () => {
      windowScrollStateRef.current = { lastY: 0, anchorY: 0, dir: 'up' };
      scrollStateByTargetRef.current = new WeakMap();
      commitHeaderHidden(false, true);
    };
    queueMicrotask(resetHeaderScroll);
    if (typeof window === 'undefined') return;
    window.addEventListener('dd:fullscreen-exited', resetHeaderScroll);
    return () => {
      window.removeEventListener('dd:fullscreen-exited', resetHeaderScroll);
    };
  }, [pathname, commitHeaderHidden]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const evaluateScroll = (
      target: EventTarget,
      currentScrollY: number,
      maxScrollY?: number
    ) => {
      if (document.documentElement.dataset.modalOpen === 'true') {
        return;
      }
      if (
        currentScrollY < 0 ||
        (typeof maxScrollY === 'number' &&
          maxScrollY > 0 &&
          currentScrollY > maxScrollY)
      ) {
        return;
      }

      const existing = scrollStateByTargetRef.current.get(target) || {
        lastY: currentScrollY,
        anchorY: currentScrollY,
        dir: null,
      };
      const suppressed = isConsoleRevealSuppressed();

      if (currentScrollY < 120) {
        existing.lastY = currentScrollY;
        existing.anchorY = currentScrollY;
        existing.dir = 'up';
        scrollStateByTargetRef.current.set(target, existing);
        if (isHiddenStateRef.current && !suppressed) {
          commitHeaderHidden(false, true);
        }
        return;
      }

      const delta = currentScrollY - existing.lastY;
      if (Math.abs(delta) < 18) {
        return;
      }

      if (currentScrollY < existing.lastY) {
        if (existing.dir !== 'up') {
          existing.dir = 'up';
          existing.anchorY = existing.lastY;
        }
        if (!suppressed && existing.anchorY - currentScrollY >= 168) {
          if (commitHeaderHidden(false)) {
            existing.anchorY = currentScrollY;
          }
        }
      } else if (currentScrollY > existing.lastY) {
        if (existing.dir !== 'down') {
          existing.dir = 'down';
          existing.anchorY = existing.lastY;
        }
        const deltaDown = currentScrollY - existing.anchorY;
        if (
          currentScrollY >= 120 &&
          deltaDown >= 288 &&
          !isUnifiedMenuOpen &&
          !isNotificationsOpen &&
          !isSearchFocused
        ) {
          if (commitHeaderHidden(true)) {
            existing.anchorY = currentScrollY;
          }
        }
      }

      existing.lastY = currentScrollY;
      scrollStateByTargetRef.current.set(target, existing);
    };

    const handleCaptureScroll = (ev: Event) => {
      if (document.documentElement.dataset.modalOpen === 'true') {
        return;
      }
      const target = ev.target as HTMLElement | Document | Window | null;
      if (!target) return;

      if (target === window || target === document) {
        const docEl = document.documentElement;
        const maxScrollY = Math.max(0, docEl.scrollHeight - window.innerHeight);
        if (maxScrollY < 240) return;
        evaluateScroll(window, window.scrollY, maxScrollY);
        return;
      }

      if (target instanceof HTMLElement) {
        // v35a: Never let console sidebars, drawers, horizontal tab rails, or ExploreUnifiedSheet scrollers toggle the global sticky header
        if (
          target.closest(
            '[data-console-nav="true"], [data-console-drawer="true"], [data-explore-sheet-scroll="true"], aside, [role="tablist"]'
          )
        ) {
          return;
        }
        // Track #explore-scroll-container and primary main/overlay scroll views (ignore tiny dropdown menus or shallow scrollers)
        const isTrackedContainer =
          target.id === 'explore-scroll-container' ||
          target.dataset.exploreScroll === 'true' ||
          target.tagName === 'MAIN' ||
          target.clientHeight >= 240;
        if (!isTrackedContainer || target.scrollHeight <= target.clientHeight + 240) {
          return;
        }
        const maxScrollY = Math.max(0, target.scrollHeight - target.clientHeight);
        evaluateScroll(target, target.scrollTop, maxScrollY);
      }
    };

    window.addEventListener('scroll', handleCaptureScroll, {
      capture: true,
      passive: true,
    });
    return () => {
      window.removeEventListener('scroll', handleCaptureScroll, {
        capture: true,
      });
    };
  }, [
    isUnifiedMenuOpen,
    isNotificationsOpen,
    isSearchFocused,
    commitHeaderHidden,
    isConsoleRevealSuppressed,
  ]);

  const isHeaderVisible =
    isUnifiedMenuOpen || isNotificationsOpen || isSearchFocused
      ? true
      : typeof externalIsHeaderVisible === 'boolean'
        ? externalIsHeaderVisible
        : mobileScrollDirection === 'down'
          ? false
          : mobileScrollDirection === 'up'
            ? true
            : !isHidden;

  const resolvedHeaderVisible = isHeaderVisible;
  const shouldHideHeaderOnMobile = !isHeaderVisible;

  const savedCount =
    syncedBookmarkCount !== null
      ? syncedBookmarkCount
      : Array.isArray(savedListingIds)
        ? savedListingIds.length
        : 0;

  const effectiveRole = (
    isAuthenticated
      ? syncedAuthRole || 'visitor'
      : 'visitor'
  )
    .toString()
    .toLowerCase();

  const resolvedRealRole = (
    isAuthenticated ? syncedRealRole || effectiveRole : 'visitor'
  )
    .toString()
    .toLowerCase();

  const canAccessAdmin =
    isAuthenticated &&
    (isAdmin ||
      effectiveRole === 'super_admin' ||
      resolvedRealRole === 'super_admin' ||
      canRoleAccessAdmin(effectiveRole));

  // Pass R2: Fetch and cache get_user_operational_hats RPC when signed in (re-syncs on role/profile updates)
  useEffect(() => {
    let active = true;
    if (!activeUserId || !isSupabaseConfigured()) {
      hatsCacheUserRef.current = '';
      Promise.resolve().then(() => {
        if (active) setOperationalHats(null);
      });
      return () => {
        active = false;
      };
    }

    const cacheKey = `${activeUserId}:${effectiveRole}`;
    const loadHats = async (force = false) => {
      if (!force && hatsCacheUserRef.current === cacheKey) {
        return;
      }
      try {
        const nowIso = new Date().toISOString();
        const [hatsRes, appsRes, subsRes, bulRes, civicRepRes] = await Promise.allSettled([
          authedRpc('get_user_operational_hats', {
            p_user_id: activeUserId,
          }),
          supabase
            .from('partner_applications')
            .select('application_type')
            .eq('applicant_id', activeUserId)
            .eq('status', 'approved'),
          supabase
            .from('user_subscriptions')
            .select(
              'id, subscription_plans(applicable_roles, can_post_bulletin, monthly_bulletin_posts, is_default_free)'
            )
            .eq('user_id', activeUserId)
            .in('status', ['active', 'trialing'])
            .or(`expires_at.is.null,expires_at.gt.${nowIso}`),
          supabase
            .from('bulletins')
            .select('id', { count: 'exact', head: true })
            .eq('author_id', activeUserId),
          supabase
            .from('listing_civic_profiles')
            .select('listing_id', { count: 'exact', head: true })
            .contains('authorized_publisher_ids', [activeUserId]),
        ]);
        if (!active) return;

        const raw =
          hatsRes.status === 'fulfilled' &&
          !hatsRes.value.error &&
          hatsRes.value.data &&
          typeof hatsRes.value.data === 'object'
            ? (hatsRes.value.data as Record<string, unknown>)
            : {};

        let hasApprovedAdvertiserApp = false;
        let hasApprovedBusinessApp = false;
        if (
          appsRes.status === 'fulfilled' &&
          Array.isArray(appsRes.value.data)
        ) {
          for (const a of appsRes.value.data as Array<{
            application_type?: string | null;
          }>) {
            const t = String(a.application_type || '').toLowerCase();
            if (t === 'advertiser' || t === 'bulletin_advertiser') {
              hasApprovedAdvertiserApp = true;
            }
            if (t === 'business' || t === 'business_owner') {
              hasApprovedBusinessApp = true;
            }
          }
        }

        let hasActiveAdvertiserSub = false;
        let hasActiveOwnerSub = false;
        if (
          subsRes.status === 'fulfilled' &&
          Array.isArray(subsRes.value.data)
        ) {
          for (const s of subsRes.value.data as Array<{
            subscription_plans?:
              | {
                  applicable_roles?: unknown;
                  can_post_bulletin?: boolean | null;
                  monthly_bulletin_posts?: number | null;
                  is_default_free?: boolean | null;
                }
              | Array<{
                  applicable_roles?: unknown;
                  can_post_bulletin?: boolean | null;
                  monthly_bulletin_posts?: number | null;
                  is_default_free?: boolean | null;
                }>
              | null;
          }>) {
            const plan = Array.isArray(s.subscription_plans)
              ? s.subscription_plans[0]
              : s.subscription_plans;
            if (!plan || plan.is_default_free === true) continue;
            const rawRoles = Array.isArray(plan.applicable_roles)
              ? plan.applicable_roles.map((r) => String(r || '').toLowerCase())
              : [];
            if (
              rawRoles.includes('advertiser') ||
              rawRoles.includes('bulletin_advertiser')
            ) {
              hasActiveAdvertiserSub = true;
            }
            if (
              rawRoles.includes('owner') ||
              rawRoles.includes('business_owner')
            ) {
              hasActiveOwnerSub = true;
            }
            if (rawRoles.length === 0) {
              if (
                plan.can_post_bulletin === true &&
                Number(plan.monthly_bulletin_posts ?? 0) > 0
              ) {
                hasActiveAdvertiserSub = true;
              }
              hasActiveOwnerSub = true;
            }
          }
        }

        const authoredBulletinsCount =
          bulRes.status === 'fulfilled' ? Number(bulRes.value.count ?? 0) : 0;
        const hasLinkedCivicInstitution =
          civicRepRes.status === 'fulfilled' && !civicRepRes.value.error
            ? Number(civicRepRes.value.count ?? 0) > 0
            : false;

        hatsCacheUserRef.current = cacheKey;
        setOperationalHats({
          platform_role: String(
            raw.platform_role || effectiveRole || 'visitor'
          ),
          owned_listings_count: Number(raw.owned_listings_count ?? 0),
          owned_vehicles_count: Number(raw.owned_vehicles_count ?? 0),
          active_staff_assignments: Array.isArray(raw.active_staff_assignments)
            ? (raw.active_staff_assignments as OperationalHatsSummary['active_staff_assignments'])
            : [],
          driver_profile:
            raw.driver_profile && typeof raw.driver_profile === 'object'
              ? (raw.driver_profile as Record<string, unknown>)
              : null,
          managed_hubs: Array.isArray(raw.managed_hubs)
            ? (raw.managed_hubs as OperationalHatsSummary['managed_hubs'])
            : [],
          has_approved_advertiser_app: hasApprovedAdvertiserApp,
          has_approved_business_app: hasApprovedBusinessApp,
          has_active_advertiser_sub: hasActiveAdvertiserSub,
          has_active_owner_sub: hasActiveOwnerSub,
          authored_bulletins_count: authoredBulletinsCount,
          has_linked_civic_institution: hasLinkedCivicInstitution,
        });
      } catch {
        // Non-blocking fallback to effectiveRole
      }
    };

    void loadHats(false);
    const handleAuthOrProfileRefresh = () => {
      hatsCacheUserRef.current = '';
      void loadHats(true);
    };
    window.addEventListener('printswift:profile-updated', handleAuthOrProfileRefresh);
    window.addEventListener('printswift:auth-changed', handleAuthOrProfileRefresh);
    return () => {
      active = false;
      window.removeEventListener('printswift:profile-updated', handleAuthOrProfileRefresh);
      window.removeEventListener('printswift:auth-changed', handleAuthOrProfileRefresh);
    };
  }, [activeUserId, effectiveRole]);

  const ownerBusinessCount =
    (operationalHats?.owned_listings_count ?? 0) +
    (operationalHats?.owned_vehicles_count ?? 0);
  const staffAssignmentsCount =
    operationalHats?.active_staff_assignments?.length ?? 0;

  const hasMasterControlHat =
    isAuthenticated &&
    (operationalHats?.platform_role === 'super_admin' || canAccessAdmin);
  const hasOwnerHat =
    isAuthenticated &&
    (ownerBusinessCount > 0 ||
      effectiveRole === 'owner' ||
      Boolean(operationalHats?.has_approved_business_app) ||
      Boolean(operationalHats?.has_active_owner_sub) ||
      hasMasterControlHat);
  const hasStaffHat =
    isAuthenticated && (staffAssignmentsCount > 0 || effectiveRole === 'staff');
  const hasDriverHat =
    isAuthenticated &&
    (Boolean(operationalHats?.driver_profile) || effectiveRole === 'driver');
  const hasHubManagerHat =
    isAuthenticated &&
    ((operationalHats?.managed_hubs?.length ?? 0) > 0 ||
      effectiveRole === 'hub_manager');
  const hasAdvertiserHat =
    isAuthenticated &&
    (operationalHats?.platform_role === 'advertiser' ||
      effectiveRole === 'advertiser' ||
      Boolean(operationalHats?.has_approved_advertiser_app) ||
      Boolean(operationalHats?.has_active_advertiser_sub) ||
      Boolean(operationalHats?.has_linked_civic_institution) ||
      (operationalHats?.authored_bulletins_count ?? 0) > 0 ||
      hasMasterControlHat);
  const hasMediatorHat =
    isAuthenticated &&
    (operationalHats?.platform_role === 'mediator' ||
      effectiveRole === 'mediator' ||
      hasHubManagerHat ||
      hasMasterControlHat);
  const hasAnyWorkspaceHat =
    isAuthenticated &&
    (hasOwnerHat ||
      hasStaffHat ||
      hasDriverHat ||
      hasMediatorHat ||
      hasAdvertiserHat ||
      hasHubManagerHat ||
      hasMasterControlHat);

  const liveBadges = useLiveNavBadges({
    userId: activeUserId,
    activeHubId: activeHub?.id || null,
    hasOwnerHat,
    hasStaffHat,
    hasAdvertiserHat,
    hasDriverHat,
    hasMediatorHat,
    hasHubManagerHat,
    hasMasterControlHat,
  });

  useEffect(() => {
    onLiveBadgesChangeRef.current?.(liveBadges);
  }, [liveBadges]);

  // Realtime toast pop when a new notification inserts for the signed-in user
  useEffect(() => {
    if (!activeUserId || !isSupabaseConfigured()) {
      queueMicrotask(() => {
        setRealtimeToast(null);
        setIsNotificationsOpen(false);
        setIsRoleToggleOpen(false);
      });
      return;
    }
    let dismissTimer: number | null = null;
    const unsubscribe = subscribeToMyNotifications(
      activeUserId,
      (incoming) => {
        setLiveNotifications((prev) => {
          if (prev.some((item) => item.id === incoming.id)) return prev;
          return [incoming, ...prev].slice(0, 40);
        });
        setHasLoadedNotifications(true);
        setRealtimeToast(incoming);
        if (dismissTimer !== null) {
          window.clearTimeout(dismissTimer);
        }
        dismissTimer = window.setTimeout(() => {
          setRealtimeToast((cur) => (cur?.id === incoming.id ? null : cur));
        }, 5500);
      },
      (updated) => {
        setLiveNotifications((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item))
        );
      }
    );
    return () => {
      if (dismissTimer !== null) {
        window.clearTimeout(dismissTimer);
      }
      unsubscribe();
    };
  }, [activeUserId]);

  useEffect(() => {
    if (!isUnifiedMenuOpen && !isNotificationsOpen) return;

    const handleOutside = (ev: MouseEvent) => {
      if (
        isUnifiedMenuOpen &&
        unifiedMenuRef.current &&
        !unifiedMenuRef.current.contains(ev.target as Node)
      ) {
        setIsUnifiedMenuOpen(false);
      }
      if (
        isNotificationsOpen &&
        notificationDropdownRef.current &&
        !notificationDropdownRef.current.contains(ev.target as Node) &&
        // v40-U1: inbox sheet is portaled to <body>; clicks inside it are not "outside"
        !(
          ev.target instanceof Element &&
          ev.target.closest('[data-notification-inbox-root="true"]')
        )
      ) {
        setIsNotificationsOpen(false);
      }
    };

    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (
          document.querySelector(
            '[role="dialog"][aria-modal="true"]:not([data-testid="header-workspace-dropdown-menu"])'
          )
        ) {
          return;
        }
        setIsUnifiedMenuOpen(false);
        setIsNotificationsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isUnifiedMenuOpen, isNotificationsOpen]);

  useEffect(() => {
    let active = true;

    async function loadNotifications() {
      let targetUserId = activeUserId;
      if (!targetUserId && isSupabaseConfigured()) {
        try {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          targetUserId = session?.user?.id || '';
        } catch {
          targetUserId = '';
        }
      }

      if (!targetUserId || !isSupabaseConfigured()) {
        if (active) {
          setLiveNotifications([]);
          setHasLoadedNotifications(false);
          setIsLoadingNotifications(false);
        }
        return;
      }

      setIsLoadingNotifications(true);
      const rows = await fetchUserNotifications(targetUserId);
      if (!active) return;
      setLiveNotifications(rows.slice(0, 40));
      setHasLoadedNotifications(true);
      setIsLoadingNotifications(false);
    }

    void loadNotifications();

    const handleUpdated = () => {
      void loadNotifications();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener(
        'printswift:notifications-updated',
        handleUpdated
      );
    }

    return () => {
      active = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener(
          'printswift:notifications-updated',
          handleUpdated
        );
      }
    };
  }, [activeUserId]);

  const dropdownNotifications: LiveNotificationRecord[] = !isAuthenticated
    ? []
    : hasLoadedNotifications && isSupabaseConfigured()
      ? liveNotifications
      : storeNotifications.slice(0, 20).map((item) => ({
          ...item,
          user_id: activeUserId || currentUser.id,
          is_read: Boolean(item.read),
          category: 'system',
          priority: 'normal',
          role_scope: 'visitor',
          created_at: item.createdAt,
        }));

  const resolvedUnreadNotificationsCount = !isAuthenticated
    ? 0
    : hasLoadedNotifications && isSupabaseConfigured()
      ? liveNotifications.filter((n) => n.is_read === false).length
      : Math.max(unreadNotificationsCount, liveBadges.unreadNotifications);

  const handleMarkDropdownNotificationRead = (notificationId: string) => {
    setLiveNotifications((prev) =>
      prev.map((item) =>
        item.id === notificationId
          ? { ...item, is_read: true, read: true }
          : item
      )
    );
    markNotificationRead(notificationId);
    if (isSupabaseConfigured()) {
      void markNotificationAsRead(notificationId).finally(() => {
        emitBadgesRefresh();
      });
    }
  };

  const handleMarkAllNotificationsRead = (
    category?: NotificationCategory | 'all'
  ) => {
    setLiveNotifications((prev) =>
      prev.map((item) => {
        if (!category || category === 'all' || item.category === category) {
          return { ...item, is_read: true, read: true };
        }
        return item;
      })
    );
    if (isSupabaseConfigured()) {
      void markAllNotificationsAsRead(activeUserId, category ?? null).finally(
        () => {
          emitBadgesRefresh();
        }
      );
    }
  };

  const hasHamburgerIndicator =
    isAuthenticated &&
    (liveBadges.activityTotal > 0 ||
      liveBadges.workspacePending > 0 ||
      liveBadges.unreadMessages > 0);

  const drawerActivityBadge = liveBadges.activityTotal;

  const authMetaName =
    typeof authUser?.user_metadata?.full_name === 'string' &&
    authUser.user_metadata.full_name.trim()
      ? authUser.user_metadata.full_name.trim()
      : typeof authUser?.user_metadata?.name === 'string' &&
          authUser.user_metadata.name.trim()
        ? authUser.user_metadata.name.trim()
        : '';

  const authMetaAvatar =
    typeof authUser?.user_metadata?.avatar_url === 'string' &&
    authUser.user_metadata.avatar_url.trim()
      ? authUser.user_metadata.avatar_url.trim()
      : typeof authUser?.user_metadata?.picture === 'string' &&
          authUser.user_metadata.picture.trim()
        ? authUser.user_metadata.picture.trim()
        : '';

  const resolvedUserLabel =
    optimisticName ||
    syncedFullName ||
    authMetaName ||
    authUser?.email ||
    currentUser.name;

  const resolvedAvatarUrl =
    optimisticAvatarUrl?.trim() ||
    syncedAvatarUrl?.trim() ||
    authMetaAvatar ||
    '';

  const isExploreUnifiedControlsVisible =
    !isRouteOverlayActive && activeNav === 'explore' && !fullPageListingId;

  // Gate all client-hydrated auth/role/badge states behind isMounted so SSR HTML
  // and initial client hydration inside data-unified-header="true" match 100%.
  const hydratedAuthenticated = isMounted && isAuthenticated;
  const hydratedEffectiveRole = isMounted ? effectiveRole : 'visitor';
  const hydratedHasHamburgerIndicator = isMounted && hasHamburgerIndicator;
  const hydratedExploreControlsVisible =
    isMounted && isExploreUnifiedControlsVisible;

  return (
    <>
      <header
        ref={headerRef}
        data-testid="app-brand-header"
        data-unified-header="true"
        data-authenticated={hydratedAuthenticated ? 'true' : 'false'}
        data-search-focused={isMounted && isSearchFocused ? 'true' : 'false'}
        data-header-visible={isMounted ? (isHeaderVisible ? 'true' : 'false') : 'true'}
        data-mobile-hidden={isMounted && shouldHideHeaderOnMobile ? 'true' : 'false'}
        className="relative bg-[var(--ps-surface)]/95 w-full backdrop-blur-md shadow-2xs border-b border-[var(--ps-border)]/80"
      >
      {/* Unified Header Row 1: Top Logo, Desktop Nav, and Conditional Profile/Guest Auth Bar */}
      <div
        className={`${
          hydratedExploreControlsVisible
            ? 'border-b border-[var(--ps-border)]/60'
            : ''
        }`}
      >
        <div className="max-w-[1600px] mx-auto flex flex-row flex-nowrap items-center justify-between gap-1.5 sm:gap-2 xl:gap-4 h-12 sm:h-[52px] px-2.5 sm:px-3.5">
          {/* Left: DD oodle Identity with Integrated Idle Hub Dropdown */}
          <div
            data-tour="home-hub-switcher"
            className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0"
          >
            <BrandLogoStatus />
          </div>

          {/* Center: Desktop / Tablet Primary Navigation (Home first, horizontally scrollable if narrow) */}
          <nav
            aria-label="Primary application navigation"
            data-testid="desktop-global-nav"
            data-user-role={hydratedEffectiveRole}
            className="nav-top-responsive flex-1 justify-center items-center gap-0.5 xl:gap-1 min-w-0 max-w-full overflow-x-auto no-scrollbar py-0.5"
          >
            {DESKTOP_PUBLIC_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = (() => {
                if (item.id === 'home') return pathname === '/';
                if (item.id === 'explore')
                  return pathname.startsWith('/explore');
                if (item.id === 'bookings')
                  return (
                    pathname.startsWith('/bookings') ||
                    pathname.startsWith('/vehicles')
                  );
                if (item.id === 'market')
                  return pathname.startsWith('/marketplace');
                if (item.id === 'civic')
                  return pathname.startsWith('/civic');
                if (item.id === 'bulletin')
                  return pathname.startsWith('/bulletin');
                return false;
              })();
              const navBadgeCount = !isMounted
                ? 0
                : item.id === 'bookings'
                  ? hydratedAuthenticated
                    ? liveBadges.bookingsActive
                    : 0
                  : item.id === 'market'
                    ? liveBadges.cartCount > 0
                      ? liveBadges.cartCount
                      : hydratedAuthenticated
                        ? liveBadges.commerceActive
                        : 0
                    : item.id === 'bulletin'
                      ? liveBadges.newBulletinsCount
                      : 0;
              const itemClasses = `relative h-8 px-2.5 xl:px-3 inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg text-xs whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] ${
                isActive
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] font-bold shadow-2xs'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] font-medium'
              }`;

              return (
                <Link
                  key={item.id}
                  href={item.href}
                  onClick={(e) => {
                    if (item.id === 'explore' && pathname === '/explore') {
                      e.preventDefault();
                      handleNavItemClick('explore');
                    }
                  }}
                  data-testid={`desktop-nav-${item.id}`}
                  aria-current={isActive ? 'page' : undefined}
                  className={itemClasses}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                  {navBadgeCount > 0 && (
                    <span
                      data-testid={`desktop-nav-badge-${item.id}`}
                      className={`min-w-[16px] h-[16px] px-1 rounded-full text-[10px] font-extrabold leading-none inline-flex items-center justify-center tabular-nums ${
                        isActive
                          ? 'bg-rose-500 text-white'
                          : 'bg-rose-600 text-white'
                      }`}
                    >
                      {navBadgeCount > 99 ? '99+' : navBadgeCount}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Right: Notifications, Sign-In / Avatar, and Hat-Aware Hamburger Drawer (My Activity lives in drawer) */}
          <div className="relative flex items-center gap-1.5 sm:gap-2 shrink-0">
            {isMounted && <HeaderScanButton />}
            {!isMounted || (isAuthLoading && !isAuthenticated) ? (
              <div
                aria-hidden="true"
                data-testid="header-auth-skeleton"
                className="dd-shimmer h-8 sm:h-9 w-20 sm:w-24 rounded-xl border border-[var(--ps-border)]/70 shrink-0"
              />
            ) : hydratedAuthenticated ? (
              <>
                <NotificationBell
                  containerRef={notificationDropdownRef}
                  notifications={dropdownNotifications}
                  unreadCount={resolvedUnreadNotificationsCount}
                  isLoading={isLoadingNotifications}
                  hasPartnerOrAdminHat={hasAnyWorkspaceHat}
                  isOpen={isNotificationsOpen}
                  onOpenChange={(nextOpen) => {
                    if (nextOpen) {
                      setIsUnifiedMenuOpen(false);
                    }
                    setIsNotificationsOpen(nextOpen);
                  }}
                  onMarkRead={handleMarkDropdownNotificationRead}
                  onMarkAllRead={handleMarkAllNotificationsRead}
                  onViewAllActivity={() =>
                    onActivateNavDestination('activity')
                  }
                  onClose={() => setIsNotificationsOpen(false)}
                />

                <Link
                  href="/profile"
                  title={`Profile (${resolvedUserLabel})`}
                  aria-label={`Open profile (${resolvedUserLabel})`}
                  data-testid="header-profile-btn"
                  className="h-8 px-1.5 sm:px-2 flex items-center justify-center gap-1.5 rounded-full bg-[var(--ps-bg)] border border-[var(--ps-border)] hover:border-[var(--ps-accent)]/60 hover:bg-[var(--ps-surface-alt)] transition-colors shrink-0"
                >
                  {resolvedAvatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={resolvedAvatarUrl}
                      alt={resolvedUserLabel}
                      referrerPolicy="no-referrer"
                      className="w-5 h-5 sm:w-6 sm:h-6 rounded-full object-cover shrink-0"
                    />
                  ) : (
                    <div className="flex items-center justify-center w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-[var(--ps-accent-soft)] text-[var(--ps-accent)] text-[11px] font-bold uppercase shrink-0">
                      {resolvedUserLabel?.charAt(0) || 'U'}
                    </div>
                  )}
                  <span className="hidden xl:inline text-xs font-semibold text-[var(--ps-text)] max-w-[96px] truncate pr-1">
                    {resolvedUserLabel}
                  </span>
                </Link>
              </>
            ) : (
              <button
                type="button"
                onClick={onOpenAuthModal}
                data-testid="header-sign-in-btn"
                className="h-8 px-3.5 flex items-center justify-center gap-1.5 rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-semibold shadow-2xs hover:opacity-95 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Sign In</span>
              </button>
            )}

            {/* Hamburger Drawer Trigger Button */}
            <button
              type="button"
              onClick={() => {
                setIsNotificationsOpen(false);
                setIsUnifiedMenuOpen((prev) => !prev);
              }}
              aria-label="Open navigation and workspace menu"
              aria-haspopup="dialog"
              aria-expanded={isUnifiedMenuOpen}
              data-tour="home-nav-menu"
              data-testid={
                hydratedAuthenticated
                  ? 'header-hamburger-btn'
                  : 'header-guest-menu-btn'
              }
              className="relative w-8 h-8 flex items-center justify-center rounded-full bg-[var(--ps-bg)] border border-[var(--ps-border)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] hover:border-[var(--ps-accent)]/60 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
            >
              <Menu className="w-4 h-4 shrink-0" aria-hidden="true" />
              {hydratedHasHamburgerIndicator && (
                <span
                  data-testid="header-hamburger-indicator"
                  className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5"
                >
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-600 ring-2 ring-[var(--ps-surface)]" />
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Unified Header Row 2 & 3 Slot: Search Input Row + Category Filter Row portaled from DiscoveryWorkspace ONLY on /explore */}
      {hydratedExploreControlsVisible && (
        <div
          id="unified-header-discovery-slot"
          data-testid="unified-header-discovery-slot"
          className="block w-full"
        />
      )}
      {children}
      </header>

      {/* Pass V2: Slide-Out Hat-Aware Hamburger Drawer (z-[80], full-screen backdrop covering page, BottomNav & Explore sheet) */}
      {isMounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {isUnifiedMenuOpen && (
              <div
                className="fixed inset-0 z-[80] flex justify-end"
                role="dialog"
                aria-modal="true"
                aria-label="Navigation and workspace drawer"
                data-testid="header-workspace-dropdown-menu"
              >
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: { duration: 0.14 } }}
                  transition={{ duration: 0.16 }}
                  onClick={() => setIsUnifiedMenuOpen(false)}
                  className="fixed inset-0 bg-black/55 backdrop-blur-xs"
                />
                <motion.aside
                  ref={unifiedMenuRef}
                  initial={{ x: '100%' }}
                  animate={{ x: 0 }}
                  exit={{ x: '100%', transition: { duration: 0.16, ease: 'easeIn' } }}
                  transition={{ type: 'spring', stiffness: 360, damping: 36 }}
                  className="relative z-10 w-[86vw] max-w-[340px] h-full bg-[var(--ps-surface)] border-l border-[var(--ps-border)] shadow-2xl flex flex-col overflow-hidden text-xs"
                >
                  {/* Drawer Header */}
                  <div className="px-4 py-3 border-b border-[var(--ps-border)] flex items-center justify-between gap-2 shrink-0">
                    <span className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      {hydratedAuthenticated && hasAnyWorkspaceHat
                        ? 'Menu & Workspaces'
                        : 'Menu & Guides'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsUnifiedMenuOpen(false)}
                      aria-label="Close menu drawer"
                      className="w-11 h-11 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] flex items-center justify-center text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Scrollable Drawer Body */}
                  <div className="flex-1 overflow-y-auto overscroll-contain px-3.5 pt-3 pb-6 space-y-4">
                    {/* SECTION 1: Identity & Hub Banner */}
                    <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5 overflow-hidden">
                      {isAuthenticated ? (
                        <div className="flex items-center gap-3">
                          {resolvedAvatarUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={resolvedAvatarUrl}
                              alt={resolvedUserLabel}
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 rounded-full object-cover shrink-0"
                            />
                          ) : (
                            <div className="flex items-center justify-center w-10 h-10 rounded-full bg-[var(--ps-accent-soft)] text-[var(--ps-accent)] text-sm font-bold uppercase shrink-0">
                              {resolvedUserLabel?.charAt(0) || 'U'}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-sm text-[var(--ps-text)] truncate">
                              {resolvedUserLabel}
                            </div>
                            {getDisplayRoleLabel(effectiveRole) && (
                              <div
                                data-testid="header-dropdown-role-badge"
                                className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ps-accent)] mt-0.5"
                              >
                                {getDisplayRoleLabel(effectiveRole)}
                              </div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2.5 min-w-0">
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-sm text-[var(--ps-text)]">
                              Welcome to DD oodle
                            </div>
                            <div className="text-[11px] text-[var(--ps-text-muted)]">
                              Sign in to track orders, save places &amp; manage listings.
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setIsUnifiedMenuOpen(false);
                              onOpenAuthModal();
                            }}
                            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold shrink-0 cursor-pointer"
                          >
                            Sign In
                          </button>
                        </div>
                      )}

                      <div className="pt-2 border-t border-[var(--ps-border)]/70">
                        <HubSwitcherPill
                          variant="drawer"
                          onActionComplete={() => setIsUnifiedMenuOpen(false)}
                          className="w-full"
                        />
                      </div>

                      {isAuthenticated &&
                        resolvedRealRole === 'super_admin' && (
                          <button
                            type="button"
                            data-testid="drawer-switch-view-role-btn"
                            onClick={() => {
                              setIsUnifiedMenuOpen(false);
                              setIsRoleToggleOpen(true);
                            }}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-purple-500/35 bg-purple-500/10 text-purple-700 dark:text-purple-300 font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-purple-500/15 transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Switch View Role</span>
                          </button>
                        )}
                    </section>

                    {/* SECTION 2: My Account & Activity (Signed-in only) */}
                    {isAuthenticated && (
                      <section className="space-y-1">
                        <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          My Account &amp; Activity
                        </div>
                        <Link
                          href="/activity"
                          data-testid="header-dropdown-activities"
                          onClick={() => setIsUnifiedMenuOpen(false)}
                          className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <Activity className="w-4 h-4 text-emerald-500 shrink-0" />
                            <span>My Orders &amp; Activity</span>
                          </span>
                          {drawerActivityBadge > 0 && (
                            <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                              {drawerActivityBadge > 99 ? '99+' : drawerActivityBadge}
                            </span>
                          )}
                        </Link>
                        <Link
                          href="/saved"
                          data-testid="header-dropdown-bookmarks"
                          onClick={() => setIsUnifiedMenuOpen(false)}
                          className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <Bookmark className="w-4 h-4 text-amber-500 shrink-0" />
                            <span>Saved &amp; Bookmarks</span>
                          </span>
                          {savedCount > 0 && (
                            <span
                              data-testid="header-saved-badge"
                              className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[10px] font-bold inline-flex items-center justify-center tabular-nums"
                            >
                              {savedCount}
                            </span>
                          )}
                        </Link>
                        <Link
                          href="/messages"
                          data-testid="header-dropdown-messages"
                          onClick={() => setIsUnifiedMenuOpen(false)}
                          className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <MessageSquare className="w-4 h-4 text-[var(--ps-accent)] shrink-0" />
                            <span>Messages</span>
                          </span>
                          {liveBadges.unreadMessages > 0 && (
                            <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                              {liveBadges.unreadMessages > 99
                                ? '99+'
                                : liveBadges.unreadMessages}
                            </span>
                          )}
                        </Link>
                        <Link
                          href="/profile"
                          data-testid="header-dropdown-user-profile"
                          onClick={() => setIsUnifiedMenuOpen(false)}
                          className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center gap-2.5 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                        >
                          <User className="w-4 h-4 text-sky-500 shrink-0" />
                          <span>My Profile</span>
                        </Link>
                        <Link
                          href="/profile#referrals"
                          data-testid="header-dropdown-referrals"
                          onClick={() => setIsUnifiedMenuOpen(false)}
                          className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center gap-2.5 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                        >
                          <Gift className="w-4 h-4 text-theme-primary shrink-0" />
                          <span>Invite &amp; Referrals</span>
                        </Link>
                      </section>
                    )}

                    {/* SECTION 3: My Workspaces (Strictly Role/Hat-Gated) */}
                    {isAuthenticated && (() => {
                      const isAdminUser =
                        canAccessAdmin ||
                        hasMasterControlHat ||
                        effectiveRole === 'super_admin' ||
                        effectiveRole === 'admin' ||
                        resolvedRealRole === 'super_admin' ||
                        resolvedRealRole === 'admin';
                      const heldPartnerCount =
                        (hasOwnerHat ? 1 : 0) +
                        (hasDriverHat ? 1 : 0) +
                        (hasAdvertiserHat ? 1 : 0);
                      const missingPartnerTracks: string[] = [];
                      if (!hasOwnerHat) missingPartnerTracks.push('Listing Owner');
                      if (!hasDriverHat) {
                        missingPartnerTracks.push('Pick N Drop Driver');
                      }
                      if (!hasAdvertiserHat) {
                        missingPartnerTracks.push('Bulletin Advertiser');
                      }
                      const missingSubtitle =
                        missingPartnerTracks.length === 2
                          ? `Apply as ${missingPartnerTracks[0]} or ${missingPartnerTracks[1]}`
                          : missingPartnerTracks.length === 1
                            ? `Apply as ${missingPartnerTracks[0]}`
                            : 'List a business, drive Pick N Drop, or post bulletins';

                      return (
                      <section className="space-y-1 pt-2 border-t border-[var(--ps-border)]">
                        <div className="px-2 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          <span>My Workspaces</span>
                          {liveBadges.workspacePending > 0 && (
                            <span className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 px-1.5 py-0.5 text-[9px] font-extrabold tabular-nums">
                              {liveBadges.workspacePending} pending
                            </span>
                          )}
                        </div>

                        {hasAnyWorkspaceHat && (
                          <>
                            {hasOwnerHat && (
                              <Link
                                href="/workspace/owner"
                                data-testid="header-dropdown-my-workspace"
                                onClick={() => setIsUnifiedMenuOpen(false)}
                                className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                              >
                                <span className="inline-flex items-center gap-2.5">
                                  <Store className="w-4 h-4 text-emerald-500 shrink-0" />
                                  <span>
                                    My Businesses
                                    {ownerBusinessCount > 0
                                      ? ` (${ownerBusinessCount})`
                                      : ''}
                                  </span>
                                </span>
                                <span className="inline-flex items-center gap-1.5 shrink-0">
                                  {liveBadges.workspaceHatCounts.owner > 0 && (
                                    <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                                      {liveBadges.workspaceHatCounts.owner}
                                    </span>
                                  )}
                                  <ArrowRight className="w-3.5 h-3.5 text-[var(--ps-text-muted)]" />
                                </span>
                              </Link>
                            )}

                            {hasStaffHat && (
                              <Link
                                href="/workspace/staff"
                                data-testid="header-dropdown-staff-workspace"
                                onClick={() => setIsUnifiedMenuOpen(false)}
                                className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                              >
                                <span className="inline-flex items-center gap-2.5">
                                  <Users className="w-4 h-4 text-sky-500 shrink-0" />
                                  <span>
                                    Staff Desk
                                    {staffAssignmentsCount > 0
                                      ? ` (${staffAssignmentsCount})`
                                      : ''}
                                  </span>
                                </span>
                                <span className="inline-flex items-center gap-1.5 shrink-0">
                                  {liveBadges.workspaceHatCounts.staff > 0 && (
                                    <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                                      {liveBadges.workspaceHatCounts.staff}
                                    </span>
                                  )}
                                  <ArrowRight className="w-3.5 h-3.5 text-[var(--ps-text-muted)]" />
                                </span>
                              </Link>
                            )}

                            {hasDriverHat && (
                              <Link
                                href="/workspace/driver"
                                data-testid="header-dropdown-driver-workspace"
                                onClick={() => setIsUnifiedMenuOpen(false)}
                                className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                              >
                                <span className="inline-flex items-center gap-2.5">
                                  <Truck className="w-4 h-4 text-amber-500 shrink-0" />
                                  <span>Driver Desk</span>
                                </span>
                                <span className="inline-flex items-center gap-1.5 shrink-0">
                                  {liveBadges.workspaceHatCounts.driver > 0 && (
                                    <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                                      {liveBadges.workspaceHatCounts.driver}
                                    </span>
                                  )}
                                  <ArrowRight className="w-3.5 h-3.5 text-[var(--ps-text-muted)]" />
                                </span>
                              </Link>
                            )}

                            {hasMediatorHat && (
                              <Link
                                href="/workspace/mediator"
                                data-testid="header-dropdown-mediator-workspace"
                                onClick={() => setIsUnifiedMenuOpen(false)}
                                className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                              >
                                <span className="inline-flex items-center gap-2.5">
                                  <Briefcase className="w-4 h-4 text-teal-500 shrink-0" />
                                  <span>Dispatch Desk</span>
                                </span>
                                <span className="inline-flex items-center gap-1.5 shrink-0">
                                  {liveBadges.workspaceHatCounts.mediator > 0 && (
                                    <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                                      {liveBadges.workspaceHatCounts.mediator}
                                    </span>
                                  )}
                                  <ArrowRight className="w-3.5 h-3.5 text-[var(--ps-text-muted)]" />
                                </span>
                              </Link>
                            )}

                            {hasAdvertiserHat && (
                              <Link
                                href="/workspace/advertiser"
                                data-testid="header-dropdown-advertiser-workspace"
                                onClick={() => setIsUnifiedMenuOpen(false)}
                                className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                              >
                                <span className="inline-flex items-center gap-2.5">
                                  <Newspaper className="w-4 h-4 text-rose-500 shrink-0" />
                                  <span>Advertiser Desk</span>
                                </span>
                                <span className="inline-flex items-center gap-1.5 shrink-0">
                                  {liveBadges.workspaceHatCounts.advertiser > 0 && (
                                    <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                                      {liveBadges.workspaceHatCounts.advertiser}
                                    </span>
                                  )}
                                  <ArrowRight className="w-3.5 h-3.5 text-[var(--ps-text-muted)]" />
                                </span>
                              </Link>
                            )}

                            {hasHubManagerHat && (
                              <Link
                                href="/workspace/hub"
                                data-testid="header-dropdown-hub-manager"
                                onClick={() => setIsUnifiedMenuOpen(false)}
                                className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                              >
                                <span className="inline-flex items-center gap-2.5">
                                  <Building2 className="w-4 h-4 text-indigo-500 shrink-0" />
                                  <span>Hub Manager</span>
                                </span>
                                <span className="inline-flex items-center gap-1.5 shrink-0">
                                  {liveBadges.workspaceHatCounts.hubManager > 0 && (
                                    <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                                      {liveBadges.workspaceHatCounts.hubManager}
                                    </span>
                                  )}
                                  <ArrowRight className="w-3.5 h-3.5 text-[var(--ps-text-muted)]" />
                                </span>
                              </Link>
                            )}

                            {hasMasterControlHat && (
                              <Link
                                href="/admin"
                                data-testid="header-dropdown-admin-dashboard"
                                onClick={() => setIsUnifiedMenuOpen(false)}
                                className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                              >
                                <span className="inline-flex items-center gap-2.5">
                                  <Shield className="w-4 h-4 text-purple-500 shrink-0" />
                                  <span>Admin Console</span>
                                </span>
                                <span className="inline-flex items-center gap-1.5 shrink-0">
                                  {liveBadges.workspaceHatCounts.masterControl >
                                    0 && (
                                    <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                                      {
                                        liveBadges.workspaceHatCounts
                                          .masterControl
                                      }
                                    </span>
                                  )}
                                  <ArrowRight className="w-3.5 h-3.5 text-[var(--ps-text-muted)]" />
                                </span>
                              </Link>
                            )}
                          </>
                        )}

                        {!isAdminUser &&
                          (!hasOwnerHat || !hasDriverHat || !hasAdvertiserHat) && (
                            <Link
                              href="/onboarding"
                              data-testid={
                                heldPartnerCount === 0
                                  ? 'drawer-become-partner-link'
                                  : 'drawer-add-partner-role-link'
                              }
                              onClick={() => setIsUnifiedMenuOpen(false)}
                              className={
                                heldPartnerCount === 0
                                  ? 'w-full min-h-[44px] px-3 py-2.5 rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 text-[var(--ps-accent)] font-bold flex items-center justify-between gap-2 hover:bg-[var(--ps-accent)]/15 transition-colors'
                                  : 'mt-1 w-full min-h-[44px] px-3 py-2 rounded-xl border border-dashed border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/5 text-[var(--ps-text)] font-semibold flex items-center justify-between gap-2 hover:border-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/10 transition-colors'
                              }
                            >
                              <span className="inline-flex items-center gap-2.5 min-w-0">
                                <Sparkles className="w-4 h-4 text-[var(--ps-accent)] shrink-0" />
                                <span className="flex flex-col min-w-0">
                                  <span className="text-xs font-bold text-[var(--ps-accent)] truncate">
                                    {heldPartnerCount === 0
                                      ? 'Become a Partner'
                                      : '+ Add Another Partner Role'}
                                  </span>
                                  <span className="text-[10px] font-medium text-[var(--ps-text-muted)] truncate">
                                    {missingSubtitle}
                                  </span>
                                </span>
                              </span>
                              <ArrowRight className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                            </Link>
                          )}
                      </section>
                      );
                    })()}

                    {/* SECTION 4: Quick Directories & Utilities (Everyone) */}
                    <section className="space-y-1 pt-2 border-t border-[var(--ps-border)]">
                      <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        More Services &amp; Help
                      </div>

                      <Link
                        href={ROUTES.home}
                        data-testid="drawer-home-link"
                        aria-current={pathname === '/' ? 'page' : undefined}
                        onClick={() => setIsUnifiedMenuOpen(false)}
                        className={`hidden lg:flex w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold items-center gap-2.5 transition-colors ${
                          pathname === '/'
                            ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                        }`}
                      >
                        <Home className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Home</span>
                      </Link>

                      <Link
                        href="/explore?mode=pick_n_drop"
                        data-testid="drawer-pick-n-drop-link"
                        onClick={() => setIsUnifiedMenuOpen(false)}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                      >
                        <span className="inline-flex items-center gap-2.5">
                          <Truck className="w-4 h-4 text-emerald-500 shrink-0" />
                          <span>Pick N Drop Delivery &amp; Rides</span>
                        </span>
                        {isAuthenticated && liveBadges.pickNDropActive > 0 && (
                          <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                            {liveBadges.pickNDropActive > 99
                              ? '99+'
                              : liveBadges.pickNDropActive}
                          </span>
                        )}
                      </Link>

                      <Link
                        href="/bookings?tab=vehicles"
                        data-testid="drawer-vehicles-hub-link"
                        onClick={() => setIsUnifiedMenuOpen(false)}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center gap-2.5 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                      >
                        <Car className="w-4 h-4 text-amber-500 shrink-0" />
                        <span>Buses, Taxis &amp; Charters</span>
                      </Link>

                      <Link
                        href="/civic"
                        data-testid="drawer-civic-helplines-link"
                        onClick={() => setIsUnifiedMenuOpen(false)}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center gap-2.5 text-rose-700 dark:text-rose-300 bg-rose-500/8 hover:bg-rose-500/15 transition-colors"
                      >
                        <Phone className="w-4 h-4 shrink-0" />
                        <span>Emergency &amp; Public Helplines</span>
                      </Link>

                      <Link
                        href="/guides"
                        data-testid="drawer-role-guides-link"
                        onClick={() => setIsUnifiedMenuOpen(false)}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                      >
                        <span className="inline-flex items-center gap-2.5">
                          <Compass className="w-4 h-4 text-[var(--ps-accent)] shrink-0" />
                          <span>
                            {hydratedAuthenticated && hasMasterControlHat
                              ? 'Role Guides'
                              : hydratedAuthenticated && hasAnyWorkspaceHat
                                ? 'Workspace & User Guide'
                                : 'User Guide & Help'}
                          </span>
                        </span>
                        {hydratedAuthenticated && hasMasterControlHat && (
                          <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
                            8 Roles
                          </span>
                        )}
                      </Link>

                      <Link
                        href="/settings"
                        data-testid="header-dropdown-account-settings"
                        onClick={() => setIsUnifiedMenuOpen(false)}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl font-semibold flex items-center justify-between gap-2 text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                      >
                        <span className="inline-flex items-center gap-2.5">
                          <Settings className="w-4 h-4 text-amber-500 shrink-0" />
                          <span>Settings &amp; Privacy</span>
                        </span>
                      </Link>

                      <div className="w-full min-w-0 overflow-hidden">
                        <PWAInstallButton
                          variant="drawer"
                          onActionComplete={() => setIsUnifiedMenuOpen(false)}
                        />
                      </div>

                      <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 text-[11px] font-medium text-[var(--ps-text-muted)]">
                        <Link
                          href="/about"
                          onClick={() => setIsUnifiedMenuOpen(false)}
                          className="inline-flex items-center gap-1 hover:text-[var(--ps-accent)]"
                        >
                          <Info className="w-3 h-3" />
                          <span>About</span>
                        </Link>
                        <Link
                          href="/contact"
                          onClick={() => setIsUnifiedMenuOpen(false)}
                          className="inline-flex items-center gap-1 hover:text-[var(--ps-accent)]"
                        >
                          <Mail className="w-3 h-3" />
                          <span>Contact</span>
                        </Link>
                        <Link
                          href="/legal/terms"
                          onClick={() => setIsUnifiedMenuOpen(false)}
                          className="inline-flex items-center gap-1 hover:text-[var(--ps-accent)]"
                        >
                          <FileText className="w-3 h-3" />
                          <span>Terms</span>
                        </Link>
                        <Link
                          href="/legal/privacy"
                          onClick={() => setIsUnifiedMenuOpen(false)}
                          className="inline-flex items-center gap-1 hover:text-[var(--ps-accent)]"
                        >
                          <ShieldCheck className="w-3 h-3" />
                          <span>Privacy</span>
                        </Link>
                        <Link
                          href="/legal/refund-policy"
                          onClick={() => setIsUnifiedMenuOpen(false)}
                          className="inline-flex items-center gap-1 hover:text-[var(--ps-accent)]"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Refunds</span>
                        </Link>
                      </div>
                    </section>
                  </div>

                  {/* Drawer Footer: Sign In / Sign Out */}
                  <div className="p-3 border-t border-[var(--ps-border)] shrink-0">
                    {isAuthenticated ? (
                      <button
                        type="button"
                        data-testid="header-sign-out-btn"
                        onClick={() => {
                          setIsUnifiedMenuOpen(false);
                          onSignOut();
                        }}
                        className="w-full h-11 px-3 rounded-xl font-semibold flex items-center justify-center gap-2 text-rose-600 dark:text-rose-400 bg-rose-500/10 hover:bg-rose-500/15 transition-colors cursor-pointer"
                      >
                        <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Sign Out</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setIsUnifiedMenuOpen(false);
                          onOpenAuthModal();
                        }}
                        className="w-full h-11 px-3 rounded-xl font-bold flex items-center justify-center gap-2 bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-95 transition-opacity cursor-pointer"
                      >
                        <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Sign In / Sign Up</span>
                      </button>
                    )}
                  </div>
                </motion.aside>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Pass V2: Realtime Incoming Notification Toast (z-[100]) */}
      {isMounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {realtimeToast && (
              <motion.div
                key={realtimeToast.id}
                initial={{ opacity: 0, y: -16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -12, scale: 0.96 }}
                transition={{ duration: 0.2 }}
                role="status"
                data-testid="realtime-notification-toast"
                className="fixed top-[calc(var(--app-header-height,56px)+10px)] right-3 left-3 sm:left-auto sm:w-88 z-[100] rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/98 backdrop-blur-md shadow-2xl p-3 flex items-start gap-2.5"
              >
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-theme-primary text-theme-primary-foreground">
                  <Bell className="h-4 w-4" />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const targetUrl = realtimeToast.action_url;
                    handleMarkDropdownNotificationRead(realtimeToast.id);
                    setRealtimeToast(null);
                    if (targetUrl && targetUrl.startsWith('/')) {
                      router.push(targetUrl);
                    }
                  }}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <p className="text-xs font-bold text-[var(--ps-text)] truncate">
                    {realtimeToast.title}
                  </p>
                  <p className="text-[11px] text-[var(--ps-text-muted)] line-clamp-2 mt-0.5">
                    {realtimeToast.message}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setRealtimeToast(null)}
                  aria-label="Dismiss notification toast"
                  className="p-1 rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] shrink-0 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Super-Admin Role Toggle Modal */}
      {isRoleToggleOpen && (
        <RoleToggleModal
          open={isRoleToggleOpen}
          onClose={() => setIsRoleToggleOpen(false)}
          currentViewAsRole={
            effectiveRole === resolvedRealRole ? 'actual' : effectiveRole
          }
          realRole={resolvedRealRole}
        />
      )}
    </>
  );
}

export default Header;
