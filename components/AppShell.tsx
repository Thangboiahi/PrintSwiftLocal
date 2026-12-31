'use client';

import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { APIProvider } from '@vis.gl/react-google-maps';
import { AlertTriangle } from 'lucide-react';
import {
  AppProvider,
  setServerViewAsRoleOverride,
  useAppStore,
  useAuth,
} from '@/lib/store';
import { MapsAvailabilityProvider } from '@/lib/maps-context';
import type { MapSettings } from '@/lib/map-settings';
import type { ProfileWithEffectiveRole } from '@/lib/role-override';
import {
  GlobalNavDestination,
  Header,
  OPTIMISTIC_PROFILE_STORAGE_KEY,
  OptimisticProfilePayload,
} from '@/components/navigation/Header';
import { BottomNav } from '@/components/navigation/BottomNav';
import { GlobalAnnouncementBar } from '@/components/ui/GlobalAnnouncementBar';
import { ShareProvider } from '@/components/ui/ShareSheetModal';
import { OfflineBanner } from '@/components/shared/OfflineBanner';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { PwaInstallProvider } from '@/lib/pwa/use-pwa-install';
import { GlobalOverlayScrollGuard } from '@/components/shared/GlobalOverlayScrollGuard';
import {
  autoApplyPendingReferralCode,
  capturePendingReferralCodeFromSearch,
} from '@/lib/referrals/pending-ref';
import { GlobalErrorBoundary } from '@/components/shared/GlobalErrorBoundary';
import {
  EMPTY_LIVE_NAV_BADGES,
  type LiveNavBadges,
} from '@/lib/hooks/useLiveNavBadges';
import { resolveResponsiveLayoutProfile } from '@/lib/rules';
import { Listing } from '@/lib/types';
import {
  inferFeatureAreaFromPath,
  trackAppEvent,
} from '@/lib/analytics/track';
import {
  isRestrictedOrAuthRoute,
  setAuthStoreState,
  type SynchronizedRole,
} from '@/lib/auth';
import {
  clearLegacySupabaseLocalStorage,
  isSupabaseConfigured,
  supabase,
} from '@/lib/supabase/client';

function isChunkLoadError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = String((err as { name?: unknown }).name || '');
  const msg = String((err as { message?: unknown }).message || '');
  return (
    name === 'ChunkLoadError' ||
    /ChunkLoadError|Loading chunk .* failed|Failed to fetch dynamically imported module/i.test(
      msg
    )
  );
}

async function loadWithChunkRetry<T>(loader: () => Promise<T>): Promise<T> {
  try {
    return await loader();
  } catch (firstError) {
    if (!isChunkLoadError(firstError)) {
      throw firstError;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
    return loader();
  }
}

const DiscoveryWorkspace = dynamic(
  () =>
    loadWithChunkRetry(() =>
      import('@/components/discovery/DiscoveryWorkspace').then((m) => ({
        default: m.DiscoveryWorkspace,
      }))
    ),
  {
    ssr: false,
    loading: () => (
      <div className="w-full flex-1 min-h-[60dvh] p-4">
        <div className="dd-shimmer h-full min-h-[55dvh] w-full rounded-2xl border border-[var(--ps-border)]" />
      </div>
    ),
  }
);

const RoutePreviewOverlay = dynamic(
  () =>
    loadWithChunkRetry(() =>
      import('@/components/discovery/RoutePreviewOverlay').then((m) => ({
        default: m.RoutePreviewOverlay,
      }))
    ),
  { ssr: false }
);

const AuthModal = dynamic(
  () =>
    loadWithChunkRetry(() =>
      import('@/components/auth/AuthModal').then((m) => ({
        default: m.AuthModal,
      }))
    ),
  { ssr: false }
);

const ThemeSettingsModal = dynamic(
  () =>
    loadWithChunkRetry(() =>
      import('@/components/shared/ThemeSettingsModal').then((m) => ({
        default: m.ThemeSettingsModal,
      }))
    ),
  { ssr: false }
);

const HubWelcomeModal = dynamic(
  () =>
    loadWithChunkRetry(() =>
      import('@/components/hub/HubWelcomeModal').then((m) => ({
        default: m.HubWelcomeModal,
      }))
    ),
  { ssr: false }
);

const InteractiveTutorialOverlay = dynamic(
  () =>
    loadWithChunkRetry(() =>
      import('@/components/tutorials/InteractiveTutorialOverlay').then((m) => ({
        default: m.InteractiveTutorialOverlay,
      }))
    ),
  { ssr: false }
);

const AssistantWidget = dynamic(
  () =>
    loadWithChunkRetry(() =>
      import('@/components/shared/AssistantWidget').then((m) => ({
        default: m.AssistantWidget,
      }))
    ),
  { ssr: false }
);


const AppShellMountedContext = createContext<boolean>(false);

function AppShellInner({
  apiKey,
  initialUserId,
  children,
}: {
  apiKey: string;
  initialUserId?: string | null;
  children?: React.ReactNode;
}) {
  const {
    currentUser,
    listings,
    notifications,
    areaUnit,
    mapsQuotaExceeded,
  } = useAppStore();

  const pathname = usePathname() || '/';
  const router = useRouter();
  const isStandaloneAuthPage = pathname === '/login' || pathname === '/signup';
  const isRouteOverlayActive = pathname !== '/explore';

  useEffect(() => {
    if (!pathname || pathname.startsWith('/admin')) return;
    trackAppEvent({
      event_type: 'page_view',
      feature_area: inferFeatureAreaFromPath(pathname),
      target_id: pathname,
    });
  }, [pathname]);

  const [activeNav, setActiveNav] = useState<GlobalNavDestination>('explore');
  const [fullPageListingId, setFullPageListingId] = useState<string | null>(
    null
  );
  const [pendingMapFocusRequest, setPendingMapFocusRequest] = useState<{
    listingId: string;
    seq: number;
  } | null>(null);
  const [headerLocality, setHeaderLocality] = useState<string>('all');
  const [isFullscreenMap, setIsFullscreenMap] = useState<boolean>(false);
  const {
    user: authUser,
    session: authSession,
    signOut: handleSignOut,
    avatarUrl: authAvatarUrl,
  } = useAuth();
  const lastSyncedUserIdRef = useRef<string | null>(initialUserId ?? null);
  const prevInitialUserIdRef = useRef<string | null | undefined>(initialUserId);
  const refreshDebounceTimerRef = useRef<number | null>(null);
  const lastRefreshAtRef = useRef<number>(0);
  const pathnameRef = useRef<string>(pathname);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (prevInitialUserIdRef.current !== initialUserId) {
      prevInitialUserIdRef.current = initialUserId;
      lastSyncedUserIdRef.current = initialUserId ?? null;
    }
  }, [initialUserId]);

  const [isThemeModalOpen, setIsThemeModalOpen] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [optimisticProfile, setOptimisticProfile] =
    useState<Partial<OptimisticProfilePayload> | null>(null);
  const [isMobileSearchFocused, setIsMobileSearchFocused] =
    useState<boolean>(false);
  const [mobileScrollDirection, setMobileScrollDirectionState] = useState<
    'up' | 'down' | null
  >(null);
  const lastScrollDirToggleAtRef = useRef<number>(0);
  const mobileScrollDirRef = useRef<'up' | 'down' | null>(null);

  const setMobileScrollDirection = React.useCallback(
    (nextDir: 'up' | 'down' | null, force = false) => {
      const now = Date.now();
      if (!force && nextDir === mobileScrollDirRef.current) return;
      if (!force && now - lastScrollDirToggleAtRef.current < 350) return;
      mobileScrollDirRef.current = nextDir;
      lastScrollDirToggleAtRef.current = now;
      setMobileScrollDirectionState(nextDir);
    },
    []
  );

  const [headerHeight, setHeaderHeight] = useState<number>(56);
  const [topChromeHeight, setTopChromeHeight] = useState<number>(56);
  const [liveBadges, setLiveBadges] = useState<LiveNavBadges>(
    EMPTY_LIVE_NAV_BADGES
  );
  const topChromeRef = useRef<HTMLDivElement | null>(null);

  const [isConsoleDrawerOpen, setIsConsoleDrawerOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncConsoleDrawer = () => {
      setIsConsoleDrawerOpen(
        document.documentElement.dataset.consoleDrawerOpen === 'true'
      );
    };
    syncConsoleDrawer();
    window.addEventListener('dd:console-drawer-change', syncConsoleDrawer);
    return () => {
      window.removeEventListener('dd:console-drawer-change', syncConsoleDrawer);
    };
  }, []);

  // v38d: DiscoveryWorkspace publishes whether /explore has a selected listing
  const [isExploreListingSelected, setIsExploreListingSelected] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncExploreSelection = () => {
      setIsExploreListingSelected(
        document.documentElement.dataset.exploreListingSelected === 'true'
      );
    };
    syncExploreSelection();
    window.addEventListener('dd:explore-selection-change', syncExploreSelection);
    return () => {
      window.removeEventListener('dd:explore-selection-change', syncExploreSelection);
    };
  }, []);

  const isHeaderHidden =
    !isFullscreenMap &&
    !isMobileSearchFocused &&
    !isThemeModalOpen &&
    !isAuthModalOpen &&
    mobileScrollDirection === 'down';

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.search) {
      capturePendingReferralCodeFromSearch(window.location.search);
    }
    queueMicrotask(() => {
      setMobileScrollDirection('up', true);
      if (isStandaloneAuthPage) {
        setIsAuthModalOpen(false);
      }
    });
  }, [pathname, isStandaloneAuthPage, setMobileScrollDirection]);

  useLayoutEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const el = topChromeRef.current;

    const syncHeight = (deferStateUpdate: boolean) => {
      const measured = isFullscreenMap
        ? 0
        : el
          ? Math.ceil(el.getBoundingClientRect().height)
          : headerHeight;
      const safeH = Math.max(0, measured);
      const fullPx = `${safeH}px`;
      const visiblePx = isHeaderHidden || isFullscreenMap ? '0px' : fullPx;

      const root = document.documentElement;
      root.style.setProperty('--app-header-height', fullPx);
      root.style.setProperty('--header-height', fullPx);
      root.style.setProperty('--header-visible-height', visiblePx);
      root.setAttribute('data-header-hidden', isHeaderHidden ? 'true' : 'false');

      if (deferStateUpdate) {
        queueMicrotask(() => {
          setTopChromeHeight((prev) => (prev === safeH ? prev : safeH));
        });
      } else {
        setTopChromeHeight((prev) => (prev === safeH ? prev : safeH));
      }
    };

    syncHeight(true);
    let rafId: number | null = null;
    let settleTimer: number | null = null;
    if (!isFullscreenMap) {
      rafId = window.requestAnimationFrame(() => syncHeight(false));
      settleTimer = window.setTimeout(() => syncHeight(false), 120);
    }
    const handleBannerDismissed = () => {
      window.requestAnimationFrame(() => syncHeight(false));
      window.setTimeout(() => syncHeight(false), 60);
    };
    window.addEventListener('printswift:announcement-dismissed', handleBannerDismissed);
    window.addEventListener('printswift:banner-dismissed', handleBannerDismissed);
    if (!el || typeof ResizeObserver === 'undefined') {
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        if (settleTimer !== null) window.clearTimeout(settleTimer);
        window.removeEventListener('printswift:announcement-dismissed', handleBannerDismissed);
        window.removeEventListener('printswift:banner-dismissed', handleBannerDismissed);
      };
    }
    const observer = new ResizeObserver(() => syncHeight(false));
    observer.observe(el);
    const handleResize = () => syncHeight(false);
    window.addEventListener('resize', handleResize);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      observer.disconnect();
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('printswift:announcement-dismissed', handleBannerDismissed);
      window.removeEventListener('printswift:banner-dismissed', handleBannerDismissed);
    };
  }, [isFullscreenMap, isHeaderHidden, headerHeight]);

  const handleFullscreenMapChange = React.useCallback(
    (next: boolean) => {
      setIsFullscreenMap(next);
      if (!next) {
        setMobileScrollDirection('up', true);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('dd:fullscreen-exited'));
        }
      }
    },
    [setMobileScrollDirection]
  );

  // Never persist fullscreen map across route changes or upon returning to /explore
  useEffect(() => {
    setIsFullscreenMap(false);
    setMobileScrollDirection('up', true);
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    }
  }, [pathname, isRouteOverlayActive, setMobileScrollDirection]);

  const activeAuthUserId = authUser?.id || authSession?.user?.id || null;

  // v40q1 (F-06): a ?ref= code captured before signup is applied as soon as the user is signed in.
  useEffect(() => {
    if (!activeAuthUserId || !isSupabaseConfigured()) return;
    void autoApplyPendingReferralCode(activeAuthUserId, (code) =>
      supabase.rpc('apply_referral_code', {
        p_code: code,
        p_referral_type: 'user_signup',
        p_hub_id: null,
      })
    );
  }, [activeAuthUserId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    queueMicrotask(() => {
      if (!activeAuthUserId) {
        setOptimisticProfile(null);
        return;
      }
      try {
        const raw = localStorage.getItem(OPTIMISTIC_PROFILE_STORAGE_KEY);
        if (!raw) {
          setOptimisticProfile(null);
          return;
        }
        const parsed = JSON.parse(raw) as Partial<OptimisticProfilePayload>;
        // Strictly reject cached optimistic profile if it belongs to a different account
        if (parsed?.userId && parsed.userId === activeAuthUserId) {
          setOptimisticProfile(parsed);
        } else {
          localStorage.removeItem(OPTIMISTIC_PROFILE_STORAGE_KEY);
          setOptimisticProfile(null);
        }
      } catch {
        setOptimisticProfile(null);
      }
    });
  }, [activeAuthUserId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleUnmountOverlays = () => {
      setFullPageListingId(null);
      setActiveNav('explore');
    };

    const handleOpenWorkspaceEnquiries = () => {
      setFullPageListingId(null);
      router.push('/workspace/owner?tab=enquiries');
    };

    const handleFocusMapListing = (ev: Event) => {
      const detail = (ev as CustomEvent<{ listingId?: string }>).detail;
      setFullPageListingId(null);
      setActiveNav('explore');
      if (detail?.listingId) {
        setPendingMapFocusRequest({
          listingId: detail.listingId,
          seq: Date.now() + Math.random(),
        });
      }
    };

    const handleNavigateDestination = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ destination?: 'explore' | 'owner' | 'admin' }>
      ).detail;
      setFullPageListingId(null);
      if (detail?.destination === 'owner') {
        router.push('/workspace/owner');
      } else if (detail?.destination === 'admin') {
        router.push('/admin');
      } else {
        setActiveNav('explore');
      }
    };

    const handleProfileUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<OptimisticProfilePayload>).detail;
      if (!detail) return;
      if (detail.userId && activeAuthUserId && detail.userId !== activeAuthUserId) {
        return;
      }
      setOptimisticProfile({
        ...detail,
        userId: detail.userId || activeAuthUserId || undefined,
      });
    };

    const handleAuthChanged = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ userId?: string | null; event?: string }>
      ).detail;
      const eventName = detail?.event || '';
      const nextUserId = detail?.userId ?? null;

      if (eventName === 'INITIAL_SESSION' || eventName === 'TOKEN_REFRESHED') {
        return;
      }
      if (
        nextUserId === lastSyncedUserIdRef.current &&
        eventName !== 'USER_UPDATED'
      ) {
        return;
      }

      lastSyncedUserIdRef.current = nextUserId;
      if (!nextUserId || nextUserId !== activeAuthUserId) {
        setOptimisticProfile(null);
      }

      // On public/interactive routes (/, /explore, /listing/*, /marketplace, /bookings,
      // /bulletin, /civic), update user-dependent client state in place without refreshing.
      if (!isRestrictedOrAuthRoute(pathnameRef.current)) {
        return;
      }

      const now = Date.now();
      if (now - lastRefreshAtRef.current < 1500) {
        return;
      }
      if (refreshDebounceTimerRef.current !== null) {
        window.clearTimeout(refreshDebounceTimerRef.current);
      }
      refreshDebounceTimerRef.current = window.setTimeout(() => {
        refreshDebounceTimerRef.current = null;
        lastRefreshAtRef.current = Date.now();
        router.refresh();
      }, 150);
    };

    const handleOpenAuthModalEvent = () => {
      if (pathnameRef.current === '/login' || pathnameRef.current === '/signup') {
        return;
      }
      setIsAuthModalOpen(true);
    };

    window.addEventListener('printswift:unmount-overlays', handleUnmountOverlays);
    window.addEventListener(
      'printswift:open-workspace-enquiries',
      handleOpenWorkspaceEnquiries
    );
    window.addEventListener('printswift:focus-map-listing', handleFocusMapListing);
    window.addEventListener(
      'printswift:navigate-destination',
      handleNavigateDestination
    );
    window.addEventListener('printswift:profile-updated', handleProfileUpdated);
    window.addEventListener('printswift:auth-changed', handleAuthChanged);
    window.addEventListener(
      'printswift:open-auth-modal',
      handleOpenAuthModalEvent
    );

    return () => {
      if (refreshDebounceTimerRef.current !== null) {
        window.clearTimeout(refreshDebounceTimerRef.current);
        refreshDebounceTimerRef.current = null;
      }
      window.removeEventListener(
        'printswift:unmount-overlays',
        handleUnmountOverlays
      );
      window.removeEventListener(
        'printswift:open-workspace-enquiries',
        handleOpenWorkspaceEnquiries
      );
      window.removeEventListener(
        'printswift:focus-map-listing',
        handleFocusMapListing
      );
      window.removeEventListener(
        'printswift:navigate-destination',
        handleNavigateDestination
      );
      window.removeEventListener(
        'printswift:profile-updated',
        handleProfileUpdated
      );
      window.removeEventListener('printswift:auth-changed', handleAuthChanged);
      window.removeEventListener(
        'printswift:open-auth-modal',
        handleOpenAuthModalEvent
      );
    };
  }, [router, activeAuthUserId]);

  const [viewportSize, setViewportSize] = useState<{
    width: number;
    height: number;
  }>({
    width: 1440,
    height: 900,
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncViewport = () => {
      setViewportSize({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    };
    queueMicrotask(syncViewport);
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
    };
  }, []);

  const layoutProfile = useMemo(
    () =>
      resolveResponsiveLayoutProfile(viewportSize.width, viewportSize.height),
    [viewportSize.width, viewportSize.height]
  );

  const apiKeyAvailable = Boolean(apiKey && apiKey.trim().length > 5);

  const fullPageListing = useMemo(
    () => listings.find((l) => l.id === fullPageListingId) || null,
    [listings, fullPageListingId]
  );

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  // v27b: one canonical listing detail page — always route to /listing/[id]
  // (the legacy in-shell CategoryDetailView overlay was removed).
  const handleOpenFullDetailPage = (listingId: string) => {
    if (!listingId) return;
    setIsFullscreenMap(false);
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    }
    router.push(`/listing/${encodeURIComponent(listingId)}`);
  };

  const handleLocateListingOnMap = (listingId?: string) => {
    setIsFullscreenMap(false);
    setFullPageListingId(null);
    setActiveNav('explore');
    if (listingId) {
      setPendingMapFocusRequest({
        listingId,
        seq: Date.now() + Math.random(),
      });
    }
  };

  const handleInitiateListingFromGeometry = (_draftListing: Listing) => {
    setIsFullscreenMap(false);
    setFullPageListingId(null);
    router.push(
      currentUser.roleType === 'staff' ? '/workspace/staff' : '/workspace/owner'
    );
  };

  const handleActivateNavDestination = (id: GlobalNavDestination) => {
    setIsFullscreenMap(false);
    setFullPageListingId(null);
    if (id === 'home') {
      router.push('/');
      return;
    }
    if (id === 'explore') {
      if (pathname !== '/explore') {
        router.push('/explore');
      }
      setActiveNav('explore');
      setMobileScrollDirection('up');
      return;
    }
    if (id === 'market') {
      router.push('/marketplace');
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
    setActiveNav(id);
    setMobileScrollDirection('up');
  };

  const isExploreLocked =
    activeNav === 'explore' && !fullPageListing && !isRouteOverlayActive;
  const activeTab =
    fullPageListing || isRouteOverlayActive ? 'overlay' : activeNav;

  return (
    <div
      data-testid="app-shell-root"
      data-layout-profile={layoutProfile.profile}
      className={`min-h-dvh overflow-x-clip flex flex-col bg-[var(--ps-bg)] text-[var(--ps-text)] ${
        !isFullscreenMap ? 'nav-main-padding-responsive' : ''
      }`}
    >
      {!isFullscreenMap && (
        <motion.div
          ref={topChromeRef}
          data-testid="app-top-chrome"
          data-header-visible={!isHeaderHidden ? 'true' : 'false'}
          data-console-drawer-open={isConsoleDrawerOpen ? 'true' : 'false'}
          initial={false}
          animate={{ y: isHeaderHidden ? '-100%' : '0%' }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          className={`fixed top-0 left-0 right-0 w-full flex flex-col will-change-transform ${
            isConsoleDrawerOpen ? 'z-[30]' : 'z-[50]'
          }`}
        >
          {mapsQuotaExceeded && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 bg-amber-500 px-4 py-1.5 text-xs font-semibold text-slate-950 shadow-md"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  This app uses a shared demo Google Maps API key that has reached its daily quota. To continue using maps, please ask the app creator to switch to their own Google Cloud project key in AI Studio.
                </span>
              </div>
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-bold hover:opacity-80 shrink-0"
              >
                Learn more
              </a>
            </div>
          )}

          <Header
            layoutProfile={layoutProfile}
            headerLocality={headerLocality}
            onSelectHeaderLocality={(loc) => {
              setHeaderLocality(loc);
              if (pathname !== '/explore') {
                router.push('/explore');
              }
              if (activeNav !== 'explore') {
                setFullPageListingId(null);
                setActiveNav('explore');
              }
            }}
            activeNav={activeNav}
            isRouteOverlayActive={isRouteOverlayActive}
            fullPageListingId={fullPageListingId}
            onActivateNavDestination={handleActivateNavDestination}
            onOpenOwnerWorkspace={() => {
              router.push('/workspace/owner');
            }}
            onOpenAdminWorkspace={() => {
              router.push('/admin');
            }}
            onOpenAccountSettings={() => {
              router.push('/settings');
            }}
            onOpenThemeModal={() => setIsThemeModalOpen(true)}
            onOpenAuthModal={() => {
              if (!isStandaloneAuthPage) {
                setIsAuthModalOpen(true);
              }
            }}
            onSignOut={() => {
              void (async () => {
                setOptimisticProfile(null);
                clearLegacySupabaseLocalStorage();
                await handleSignOut();
              })();
            }}
            areaUnit={areaUnit}
            unreadNotificationsCount={unreadNotificationsCount}
            currentUser={currentUser}
            authUser={authUser || authSession?.user || null}
            isAdmin={
              currentUser.roleType === 'admin' || Boolean(currentUser.adminRole)
            }
            optimisticName={
              optimisticProfile?.userId &&
              optimisticProfile.userId === activeAuthUserId
                ? optimisticProfile.fullName
                : undefined
            }
            optimisticAvatarUrl={
              (optimisticProfile?.userId &&
              optimisticProfile.userId === activeAuthUserId
                ? optimisticProfile.avatarUrl
                : undefined) ||
              authAvatarUrl ||
              undefined
            }
            isSearchFocused={isMobileSearchFocused}
            mobileScrollDirection={mobileScrollDirection}
            isHeaderVisible={!isHeaderHidden}
            onHeaderHeightChange={setHeaderHeight}
            onHeaderVisibilityChange={(visible) => {
              setMobileScrollDirection(visible ? 'up' : 'down');
            }}
            onLiveBadgesChange={setLiveBadges}
          />

          <OfflineBanner />
          {/* v38d: auto-hide on /explore while a listing is selected (fullscreen
              already unmounts the whole top chrome). Height re-measures via the
              ResizeObserver on topChromeRef → --app-header-height stays correct. */}
          {!(pathname === '/explore' && isExploreListingSelected) && (
            <GlobalAnnouncementBar />
          )}
        </motion.div>
      )}

      {!isFullscreenMap && activeTab !== 'explore' && (
        <div
          aria-hidden="true"
          data-testid="app-header-spacer"
          className="w-full shrink-0"
          style={{ height: 'var(--app-header-height, 56px)' }}
        />
      )}

      <div className="flex-1 flex flex-row min-w-0">
        {!isFullscreenMap && (
          <div className="nav-vertical-responsive w-[78px] shrink-0 sticky top-[var(--header-visible-height,56px)] h-[calc(100dvh-var(--header-visible-height,56px))] self-start flex-col transition-[top,height] duration-300 ease-out">
            <BottomNav
              variant="rail"
              activeNav={activeNav}
              fullPageListingId={fullPageListingId}
              onActivateNavDestination={handleActivateNavDestination}
              onOpenAuthModal={() => {
                if (!isStandaloneAuthPage) {
                  setIsAuthModalOpen(true);
                }
              }}
              optimisticRole={optimisticProfile?.role}
              mobileScrollDirection={mobileScrollDirection}
              liveBadges={liveBadges}
            />
          </div>
        )}

        <main className="flex-1 relative w-full flex flex-col min-w-0">
          {/* Map Discovery Container — Dynamically loaded and mounted strictly when /explore is active */}
          {activeTab === 'explore' && (
            <div
              data-testid="explore-session-container"
              className="explore-viewport-height w-full flex flex-col relative min-w-0 min-h-0 overflow-hidden"
            >
              <DiscoveryWorkspace
                apiKeyAvailable={apiKeyAvailable}
                isActiveView={true}
                onOpenFullDetailPage={handleOpenFullDetailPage}
                onFullscreenMapChange={handleFullscreenMapChange}
                selectedLocalityOverride={headerLocality}
                onSelectLocalityOverride={setHeaderLocality}
                onInitiateListingFromGeometry={handleInitiateListingFromGeometry}
                layoutProfile={layoutProfile}
                pendingMapFocusRequest={pendingMapFocusRequest}
                onSearchFocusChange={setIsMobileSearchFocused}
                onListScrollDirectionChange={setMobileScrollDirection}
                headerHeight={topChromeHeight}
                isHeaderHidden={isHeaderHidden}
              />
              <React.Suspense fallback={null}>
                <RoutePreviewOverlay />
              </React.Suspense>
            </div>
          )}

          {/* Route Content Wrapper (/profile, /settings, /civic, /pick-n-drop, /marketplace, /listing/[id], etc.) */}
          {isRouteOverlayActive && children && (
            <div
              key={`route-overlay-${pathname}`}
              data-testid="appshell-route-overlay"
              className="flex-1 w-full min-w-0 bg-[var(--ps-bg)]"
            >
              {children}
            </div>
          )}

        </main>
      </div>

      {!isFullscreenMap && (
        <div className="nav-bottom-responsive">
          <BottomNav
            variant="bottom"
            activeNav={activeNav}
            fullPageListingId={fullPageListingId}
            onActivateNavDestination={handleActivateNavDestination}
            onOpenAuthModal={() => {
              if (!isStandaloneAuthPage) {
                setIsAuthModalOpen(true);
              }
            }}
            optimisticRole={optimisticProfile?.role}
            mobileScrollDirection={mobileScrollDirection}
            liveBadges={liveBadges}
          />
        </div>
      )}

      {isThemeModalOpen && (
        <ThemeSettingsModal
          open={isThemeModalOpen}
          onClose={() => setIsThemeModalOpen(false)}
        />
      )}

      {!isStandaloneAuthPage && isAuthModalOpen && (
        <AuthModal
          open={isAuthModalOpen}
          onClose={() => setIsAuthModalOpen(false)}
        />
      )}

      <HubWelcomeModal />
    </div>
  );
}

export default function AppShell({
  apiKey,
  serverViewAsRole,
  serverProfile,
  serverMapSettings,
  children,
}: {
  apiKey?: string;
  serverViewAsRole?: string | null;
  serverProfile?: (ProfileWithEffectiveRole & { effective_role: string }) | null;
  serverMapSettings?: MapSettings | null;
  children?: React.ReactNode;
}) {
  const isAlreadyMounted = useContext(AppShellMountedContext);

  useEffect(() => {
    if (isAlreadyMounted) return;
    if (serverMapSettings?.configured && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('printswift:map-settings-updated', {
          detail: serverMapSettings,
        })
      );
    }
  }, [isAlreadyMounted, serverMapSettings]);

  const resolvedEffectiveOverride =
    serverProfile?.effective_role &&
    serverProfile.effective_role !==
      (serverProfile.actual_role || serverProfile.role)
      ? serverProfile.effective_role
      : serverViewAsRole;

  useEffect(() => {
    if (isAlreadyMounted) return;
    setServerViewAsRoleOverride(resolvedEffectiveOverride);
    if (serverProfile?.id) {
      setAuthStoreState((prev) => {
        if (prev.user?.id === serverProfile.id && !prev.isLoading) {
          return prev;
        }
        const effectiveRole = (serverProfile.effective_role ||
          serverProfile.role ||
          'visitor') as SynchronizedRole;
        const actualRole = (serverProfile.actual_role ||
          serverProfile.role ||
          'visitor') as SynchronizedRole;
        return {
          ...prev,
          user:
            prev.user?.id === serverProfile.id
              ? prev.user
              : ({
                  id: serverProfile.id,
                  email:
                    (serverProfile as { email?: string | null }).email ||
                    undefined,
                  app_metadata: {},
                  user_metadata: {
                    full_name:
                      (serverProfile as { full_name?: string | null })
                        .full_name || undefined,
                    avatar_url:
                      (serverProfile as { avatar_url?: string | null })
                        .avatar_url || undefined,
                  },
                  aud: 'authenticated',
                  created_at: '',
                } as NonNullable<typeof prev.user>),
          role: effectiveRole,
          realRole: actualRole,
          actual_role: actualRole,
          effective_role: effectiveRole,
          fullName:
            prev.fullName ||
            (serverProfile as { full_name?: string | null }).full_name ||
            (serverProfile as { name?: string | null }).name ||
            null,
          avatarUrl:
            prev.avatarUrl ||
            (serverProfile as { avatar_url?: string | null }).avatar_url ||
            null,
          defaultHubId:
            prev.defaultHubId ||
            (serverProfile as { default_hub_id?: string | null })
              .default_hub_id ||
            null,
          isLoading: false,
        };
      });
    }
  }, [isAlreadyMounted, resolvedEffectiveOverride, serverProfile]);

  if (isAlreadyMounted) {
    return null;
  }

  const resolvedApiKey = apiKey || '';
  const apiKeyAvailable = Boolean(resolvedApiKey && resolvedApiKey.trim().length > 5);

  return (
    <AppShellMountedContext.Provider value={true}>
      <GlobalErrorBoundary>
        <AppProvider>
          <PwaInstallProvider>
          <ShareProvider>
            {/* v26a: global auto-dismissing form feedback toasts */}
            <ToastProvider />
            {/* v26b: universal hard background scroll lock for all aria-modal overlays */}
            <GlobalOverlayScrollGuard />
            <MapsAvailabilityProvider apiKeyAvailable={apiKeyAvailable}>
              {apiKeyAvailable ? (
                <APIProvider
                  apiKey={resolvedApiKey}
                  libraries={['marker', 'geometry', 'places', 'routes']}
                >
                  <AppShellInner
                    apiKey={resolvedApiKey}
                    initialUserId={serverProfile?.id ?? null}
                  >
                    {children}
                  </AppShellInner>
                </APIProvider>
              ) : (
                <AppShellInner
                  apiKey=""
                  initialUserId={serverProfile?.id ?? null}
                >
                  {children}
                </AppShellInner>
              )}
              <InteractiveTutorialOverlay />
            </MapsAvailabilityProvider>
            <AssistantWidget />
          </ShareProvider>
          </PwaInstallProvider>
        </AppProvider>
      </GlobalErrorBoundary>
    </AppShellMountedContext.Provider>
  );
}
