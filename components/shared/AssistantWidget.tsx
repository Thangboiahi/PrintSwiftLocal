'use client';

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useHydrated } from '@/hooks/useHydrated';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AnimatePresence,
  animate,
  motion,
  useDragControls,
  useMotionValue,
  type PanInfo,
} from 'framer-motion';
import {
  ArrowUpRight,
  Bookmark,
  BookOpen,
  BotMessageSquare,
  ChevronDown,
  ChevronRight,
  CreditCard,
  HelpCircle,
  Home,
  LifeBuoy,
  MessageCircle,
  MessageSquare,
  Package,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { useAuth } from '@/lib/auth';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  OVERLAY_STATE_EVENT,
  getActiveModalLockCount,
  useModalLock,
} from '@/hooks/useModalLock';
import { FLOATING_DOCK_SYNC_EVENT } from '@/lib/map/floating-dock';
import type { HelpbotFaqRecord } from '@/lib/config/types';
import { buildContextualWhatsAppUrl } from '@/lib/utils/whatsapp';
import { onBadgesRefresh } from '@/lib/badges/badge-bus';
import {
  formatAssistantBadgeCount,
  onAssistantOpen,
  type AssistantChannel,
  type AssistantItemContext,
} from '@/lib/assistant/assistant-bus';
import { AssistantEnquiriesChannel } from '@/components/shared/assistant/AssistantEnquiriesChannel';
import { AssistantVisitsChannel } from '@/components/shared/assistant/AssistantVisitsChannel';
import { AssistantSupportChannel } from '@/components/shared/assistant/AssistantSupportChannel';
import {
  GUIDE_REGISTRY_MAP,
  buildGuideArticleHref,
  getContextualGuideArticlesForRoute,
  getGuideById,
  getVisibleGuideRoles,
  resolvePrimaryUserGuideRole,
  searchGuideRegistry,
  type GuideArticle,
  type GuideRoleId,
  type GuideUserContext,
} from '@/lib/guides/registry';
import { authedRpc } from '@/lib/supabase/authed-rpc';

export interface EmbeddedGuideCardPayload {
  roleId: GuideRoleId;
  roleShortTitle: string;
  articleId: string;
  category: string;
  title: string;
  summary: string;
  steps: string[];
  proTip?: string;
  caution?: string;
  guideDeepLinkUrl: string;
  actionLabel: string;
  actionHref: string;
}

export interface AssistantQuickTopic {
  id: string;
  category: string;
  label: string;
  shortHint: string;
  keywords: string[];
  response: string;
  deepLinkUrl?: string | null;
  deepLinkLabel?: string;
  guideCard?: EmbeddedGuideCardPayload;
}

interface AssistantMessage {
  id: string;
  sender: 'assistant' | 'user';
  topicLabel?: string;
  text: string;
  deepLinkUrl?: string | null;
  deepLinkLabel?: string;
  whatsappUrl?: string | null;
  guideCard?: EmbeddedGuideCardPayload;
  timestamp: string;
}

type DockSide = 'left' | 'right';

interface PersistedDockState {
  edge: DockSide;
  yRatio: number; // 0..1 within safe vertical bounds (1 = bottom above mobile nav)
}

const DOCK_STORAGE_KEY = 'ddoodle_assistant_edge_dock_v31a';
const LEGACY_CORNER_STORAGE_KEY = 'ddoodle_assistant_corner_v27b';
const DEFAULT_DOCK_STATE: PersistedDockState = {
  edge: 'right',
  yRatio: 1,
};
const LAUNCHER_SIZE = 44;
const COMPACT_EDGE_TAB_WIDTH = 26;
const DETAIL_PAGE_DEFAULT_Y_RATIO = 0.04;
const EDGE_MARGIN = 12;
/** Below Tailwind `sm` (640px) the opened assistant renders as a bottom sheet. */
const MOBILE_SHEET_MAX_WIDTH_PX = 640;
const MOBILE_SHEET_MEDIA_QUERY = `(max-width: ${MOBILE_SHEET_MAX_WIDTH_PX - 0.02}px)`;
const EDGE_SPRING = { type: 'spring', stiffness: 420, damping: 32 } as const;
const DRAG_THRESHOLD_PX = 6;

function isMobileDetailRoute(path: string | null | undefined): boolean {
  if (!path) return false;
  return (
    /^\/vehicles\/[^/]+/.test(path) ||
    /^\/listings\/[^/]+/.test(path) ||
    /^\/listing\/[^/]+/.test(path) ||
    /^\/shops\/[^/]+/.test(path) ||
    /^\/shop\/[^/]+/.test(path) ||
    /^\/properties\/[^/]+/.test(path) ||
    /^\/property\/[^/]+/.test(path) ||
    /^\/stays\/[^/]+/.test(path) ||
    /^\/venues\/[^/]+/.test(path) ||
    /^\/places\/[^/]+/.test(path) ||
    /^\/stands\/[^/]+/.test(path) ||
    /^\/products\/[^/]+/.test(path)
  );
}

function isSafeDeepLink(url: string | null | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  return (
    trimmed.startsWith('/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

function sanitizeLegacyBrandCopy(text: string): string {
  return text
    .replace(/PrintSwift\s+Local/gi, 'DD oodle')
    .replace(/Official\s+PrintSwift/gi, 'Official DD oodle');
}

function buildConciseHintLabel(question: string, category?: string): string {
  const cleaned = question
    .trim()
    .replace(/^(how do i|how does|how do|what is|what are|where can i|can i)\s+/i, '')
    .replace(/[?!.,;:()]/g, ' ')
    .trim();
  const words = cleaned
    .split(/\s+/)
    .filter(
      (w) =>
        w.length > 1 &&
        !['the', 'and', 'for', 'with', 'work', 'from', 'your'].includes(
          w.toLowerCase()
        )
    );
  if (words.length >= 2) {
    return words.slice(0, 3).join(' ');
  }
  if (category && category.trim()) {
    return category.trim().split(/\s+/).slice(0, 3).join(' ');
  }
  return question.trim().slice(0, 22);
}

function articleToGuideCard(article: GuideArticle): EmbeddedGuideCardPayload {
  const roleDef = GUIDE_REGISTRY_MAP[article.roleId];
  return {
    roleId: article.roleId,
    roleShortTitle: roleDef.shortTitle,
    articleId: article.id,
    category: article.category,
    title: article.title,
    summary: article.summary,
    steps: article.steps,
    proTip: article.proTip,
    caution: article.caution,
    guideDeepLinkUrl: buildGuideArticleHref(article.roleId, article.id),
    actionLabel: article.ctaLabel,
    actionHref: article.ctaHref,
  };
}

function articleToQuickTopic(article: GuideArticle): AssistantQuickTopic {
  const roleDef = GUIDE_REGISTRY_MAP[article.roleId];
  return {
    id: `guide-art-${article.id}`,
    category: `${roleDef.shortTitle} • ${article.category}`,
    label: article.title,
    shortHint: article.shortHint,
    keywords: article.keywords,
    response: article.summary,
    deepLinkUrl: article.ctaHref,
    deepLinkLabel: article.ctaLabel,
    guideCard: articleToGuideCard(article),
  };
}

function buildQuickTopicsFromRegistry(
  dbRecords: HelpbotFaqRecord[],
  visibleRoles: readonly GuideRoleId[],
  primaryRoleId: GuideRoleId,
  pathname: string
): AssistantQuickTopic[] {
  const routeArticles = getContextualGuideArticlesForRoute(
    pathname,
    visibleRoles,
    6
  );
  const primaryGuide = getGuideById(primaryRoleId);
  const primaryArticles = primaryGuide.articles;

  // Include first article of each visible role so users can jump across all 8 roles
  const crossRoleHighlights: GuideArticle[] = [];
  for (const rId of visibleRoles) {
    const first = GUIDE_REGISTRY_MAP[rId]?.articles[0];
    if (first) crossRoleHighlights.push(first);
  }

  const guideHubOverview: AssistantQuickTopic = {
    id: 'guides-hub-overview',
    category: 'All 8 Role Guides',
    label: 'Browse All Step-by-Step Guides & Checklists',
    shortHint: 'All Guides',
    keywords: ['guide', 'guides', 'help', 'tutorial', 'checklist', 'how to'],
    response:
      'Open the DD oodle Guides Hub to explore plain-English checklists, step-by-step workflows, and FAQs for Customers, Shop & Cafe Owners, Staff & POS, Print Shops, Venues & Properties, Bus Operators, Pick N Drop Drivers, and Bulletin Publishers.',
    deepLinkUrl: buildGuideArticleHref(primaryRoleId),
    deepLinkLabel: 'Open All Guides',
  };

  const dbTopics: AssistantQuickTopic[] = dbRecords
    .filter((item) => item.is_active && item.question.trim() && item.answer.trim())
    .map((item) => {
      const cleanQ = sanitizeLegacyBrandCopy(item.question.trim());
      return {
        id: `db-faq-${item.id}`,
        category: item.category || 'Local FAQ',
        label: cleanQ,
        shortHint: buildConciseHintLabel(cleanQ, item.category),
        keywords: Array.isArray(item.keywords)
          ? item.keywords.map((kw) => kw.trim().toLowerCase()).filter(Boolean)
          : [],
        response: sanitizeLegacyBrandCopy(item.answer.trim()),
        deepLinkUrl: item.deep_link_url?.trim() || null,
        deepLinkLabel: 'Open Page',
      };
    });

  const combined: AssistantQuickTopic[] = [];
  const seenIds = new Set<string>();
  const seenLabels = new Set<string>();

  const pushUnique = (topic: AssistantQuickTopic) => {
    const labelKey = topic.label.trim().toLowerCase();
    if (!labelKey || seenIds.has(topic.id) || seenLabels.has(labelKey)) return;
    seenIds.add(topic.id);
    seenLabels.add(labelKey);
    combined.push(topic);
  };

  for (const art of routeArticles) pushUnique(articleToQuickTopic(art));
  for (const art of primaryArticles) pushUnique(articleToQuickTopic(art));
  pushUnique(guideHubOverview);
  for (const art of crossRoleHighlights) pushUnique(articleToQuickTopic(art));
  for (const dbTopic of dbTopics) pushUnique(dbTopic);

  return combined;
}

function resolveAssistantReply(
  query: string,
  options: {
    topics: AssistantQuickTopic[];
    visibleRoles: readonly GuideRoleId[];
    primaryRoleId: GuideRoleId;
    pathname: string;
    appName: string;
  }
): {
  topicLabel?: string;
  text: string;
  deepLinkUrl?: string | null;
  deepLinkLabel?: string;
  guideCard?: EmbeddedGuideCardPayload;
  matched: boolean;
} {
  const normalized = query.trim().toLowerCase();

  // 1. Exact quick-topic click match
  const exactTopic = options.topics.find(
    (t) =>
      t.label.toLowerCase() === normalized ||
      t.shortHint.toLowerCase() === normalized
  );
  if (exactTopic) {
    return {
      topicLabel: exactTopic.category,
      text: exactTopic.guideCard
        ? `Here is the step-by-step guide for ${exactTopic.guideCard.roleShortTitle}:`
        : exactTopic.response,
      deepLinkUrl: exactTopic.guideCard ? null : exactTopic.deepLinkUrl,
      deepLinkLabel: exactTopic.deepLinkLabel,
      guideCard: exactTopic.guideCard,
      matched: true,
    };
  }

  // 2. Safety check for direct mutation commands
  if (
    normalized.includes('delete my') ||
    normalized.includes('approve my') ||
    normalized.includes('change my role') ||
    normalized.includes('reset database')
  ) {
    return {
      topicLabel: 'Account & Support Help',
      text: `${options.appName} Assistant shares guides and links only and cannot change account roles or records directly. Use your Workspace or message our local Lamka support desk on WhatsApp below.`,
      deepLinkUrl: '/contact',
      deepLinkLabel: 'Contact Support',
      matched: true,
    };
  }

  // 3. Deterministic search across the unified Guides Registry (strictly RBAC-filtered)
  const registryMatches = searchGuideRegistry(query, {
    allowedRoles: options.visibleRoles,
    preferredRoleId: options.primaryRoleId,
    pathname: options.pathname,
    limit: 3,
  });

  const topMatch = registryMatches[0];
  if (topMatch && topMatch.score >= 8) {
    if (topMatch.kind === 'article' && topMatch.article) {
      return {
        topicLabel: `${topMatch.roleShortTitle} Guide`,
        text: `Here is the matching guide from ${topMatch.roleShortTitle}:`,
        guideCard: articleToGuideCard(topMatch.article),
        matched: true,
      };
    }

    return {
      topicLabel: `${topMatch.roleShortTitle} FAQ`,
      text: topMatch.summary,
      deepLinkUrl: topMatch.ctaHref || topMatch.guideDeepLinkUrl,
      deepLinkLabel: topMatch.ctaLabel || 'Open Guide',
      matched: true,
    };
  }

  // 4. Fallback match against any active DB helpbot FAQ records
  const queryTokens = normalized
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2);

  let bestDbTopic: AssistantQuickTopic | null = null;
  let bestDbScore = 0;

  for (const topic of options.topics) {
    if (!topic.id.startsWith('db-faq-')) continue;
    let score = 0;
    const qLower = topic.label.toLowerCase();
    const aLower = topic.response.toLowerCase();

    for (const kw of topic.keywords) {
      if (kw && normalized.includes(kw)) score += kw.length * 3;
    }
    for (const tok of queryTokens) {
      if (qLower.includes(tok)) score += tok.length * 2;
      if (aLower.includes(tok)) score += Math.min(tok.length, 4);
    }

    if (score > bestDbScore) {
      bestDbScore = score;
      bestDbTopic = topic;
    }
  }

  if (bestDbTopic && bestDbScore > 0) {
    return {
      topicLabel: bestDbTopic.category,
      text: bestDbTopic.response,
      deepLinkUrl: bestDbTopic.deepLinkUrl,
      deepLinkLabel: bestDbTopic.deepLinkLabel,
      matched: true,
    };
  }

  const sampleHints = options.topics
    .slice(0, 3)
    .map((t) => `"${t.shortHint}"`)
    .join(', ');

  return {
    topicLabel: 'Quick Help',
    text: `I could not find an exact guide for that yet. Tap a quick hint below—like ${sampleHints || 'Shops & Food, Pick N Drop, or Printouts'}—open All Guides, or message our Lamka support team on WhatsApp.`,
    deepLinkUrl: buildGuideArticleHref(options.primaryRoleId),
    deepLinkLabel: 'Browse All Guides',
    matched: false,
  };
}

function isCustomPortalActiveOrTargeted(target?: EventTarget | null): boolean {
  if (typeof document !== 'undefined') {
    if (document.querySelector('[data-custom-select-portal="true"]')) {
      return true;
    }
  }
  if (typeof Element !== 'undefined' && target instanceof Element) {
    return Boolean(
      target.closest(
        '[data-custom-select-portal="true"], [role="dialog"][data-portal-modal="true"], [role="listbox"]'
      )
    );
  }
  return false;
}

function detectExternalOverlayOpen(isSelfMobileModalLocked: boolean): boolean {
  if (typeof document === 'undefined') return false;
  const activeCount = getActiveModalLockCount();
  const isAssistantPanelOpen = Boolean(
    document.querySelector('[data-testid="assistant-widget-panel"]')
  );
  // GlobalOverlayScrollGuard holds one extra lock whenever any aria-modal /
  // data-scroll-lock element is mounted. When the only such elements are our own
  // mobile sheet or a portaled CustomSelectModal opened inside the Assistant,
  // those locks must not count as external — otherwise the sheet closes immediately.
  const overlayEls = Array.from(
    document.querySelectorAll('[aria-modal="true"], [data-scroll-lock="true"]')
  );
  const guardLockIsSelf =
    overlayEls.length > 0 &&
    overlayEls.every(
      (el) =>
        Boolean(el.closest('[data-testid="assistant-widget-root"]')) ||
        (isAssistantPanelOpen &&
          Boolean(
            el.closest(
              '[data-custom-select-portal="true"], [role="dialog"][data-portal-modal="true"]'
            )
          ))
    );
  const customPortalLockCount = isAssistantPanelOpen
    ? document.querySelectorAll(
        '[data-custom-select-portal="true"][role="dialog"], [role="dialog"][data-portal-modal="true"]'
      ).length
    : 0;
  const selfLockCount =
    (isSelfMobileModalLocked ? 1 : 0) +
    (guardLockIsSelf ? 1 : 0) +
    customPortalLockCount;
  const externalLockCount = Math.max(0, activeCount - selfLockCount);
  if (externalLockCount > 0) return true;
  if (
    document.documentElement.getAttribute('data-modal-open') === 'true' &&
    !isSelfMobileModalLocked &&
    !guardLockIsSelf
  ) {
    return true;
  }
  const externalDialogs = document.querySelectorAll(
    isAssistantPanelOpen
      ? '[role="dialog"][aria-modal="true"]:not([data-testid="assistant-widget-panel"]):not([data-custom-select-portal="true"]):not([data-portal-modal="true"])'
      : '[role="dialog"][aria-modal="true"]:not([data-testid="assistant-widget-panel"])'
  );
  return externalDialogs.length > 0;
}

function detectPndDrawerOpen(): boolean {
  if (typeof document === 'undefined') return false;
  return (
    document.documentElement.getAttribute('data-pnd-drawer-open') === 'true' ||
    document.documentElement.getAttribute('data-explore-fab-hidden') === 'true'
  );
}

/**
 * v38d: shop storefront floating cart bar (max-w-xl, centered) occupies the launcher's
 * bottom dock band on viewports < 1024px; on wider screens the edge-docked launcher
 * sits clear of it, so only hide below that.
 */
function detectFloatingCartOpen(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return false;
  }
  const cartBarOpen =
    window.innerWidth < 1024 &&
    document.documentElement.getAttribute('data-floating-cart-open') === 'true';
  const commerceOrBookingsMobileHidden =
    window.innerWidth < 768 &&
    (document.documentElement.getAttribute('data-bookings-fab-hidden') === 'true' ||
      window.location.pathname.startsWith('/bookings') ||
      window.location.pathname.startsWith('/marketplace') ||
      window.location.pathname.startsWith('/civic') ||
      window.location.pathname.startsWith('/bulletin') ||
      window.location.pathname.startsWith('/onboarding'));
  return cartBarOpen || commerceOrBookingsMobileHidden;
}

/**
 * Dynamically measures top safe clearance, bottom safe clearance, and Explore
 * split-screen map bounds so the floating launcher never overlaps headers,
 * bottom navs (including tablet 768x1024), mobile bottom-sheet size controls,
 * or the right-hand listings sidebar on /explore.
 */
function computeLauncherBounds(dockEdge?: DockSide, compactEdgeTab = false) {
  const launcherWidth = compactEdgeTab ? COMPACT_EDGE_TAB_WIDTH : LAUNCHER_SIZE;
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      viewportW: 1280,
      viewportH: 720,
      leftX: compactEdgeTab ? 0 : EDGE_MARGIN,
      rightX: 1280 - launcherWidth - (compactEdgeTab ? 0 : EDGE_MARGIN),
      topY: 84,
      bottomY: 720 - 24 - LAUNCHER_SIZE,
      bottomClearance: 24,
      topClearance: 84,
      isExploreSplit: false,
    };
  }

  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const isShortLandscape = viewportW >= 600 && viewportH <= 500;

  const rawHeaderVar = getComputedStyle(document.documentElement)
    .getPropertyValue('--app-header-height')
    .trim();
  const parsedHeader = Number.parseFloat(rawHeaderVar);
  let maxTopChromeBottom =
    Number.isFinite(parsedHeader) && parsedHeader > 0 ? parsedHeader : 56;

  const topSelectors = [
    'header',
    '[data-testid="announcement-banner"]',
    '[data-testid="workspace-route-header-bar"]',
  ];
  for (const sel of topSelectors) {
    const el = document.querySelector(sel);
    if (el) {
      const rect = el.getBoundingClientRect();
      if (rect.height > 0 && rect.top <= 120 && rect.bottom > maxTopChromeBottom) {
        maxTopChromeBottom = Math.min(rect.bottom, 220);
      }
    }
  }

  // Portrait mobile AND tablet (< 1024px when height > 500px) render the bottom nav bar.
  const hasPortraitBottomNav = viewportW < 1024 && !isShortLandscape;
  let bottomNavHeight = hasPortraitBottomNav ? 74 : 12;
  const bottomNavNodes = document.querySelectorAll(
    '.nav-bottom-responsive, [data-testid="bottom-nav"], nav[aria-label*="Mobile"]'
  );
  bottomNavNodes.forEach((node) => {
    const rect = node.getBoundingClientRect();
    if (
      rect.height > 0 &&
      rect.width > 0 &&
      rect.top >= viewportH - 160 &&
      rect.bottom <= viewportH + 4
    ) {
      bottomNavHeight = Math.max(bottomNavHeight, viewportH - rect.top);
    }
  });

  let leftClearance = EDGE_MARGIN;
  const verticalNavEl = document.querySelector(
    '.nav-vertical-responsive, [data-testid="vertical-nav"]'
  );
  if (verticalNavEl) {
    const rect = verticalNavEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0 && rect.left <= 24) {
      leftClearance = Math.max(EDGE_MARGIN, Math.round(rect.right + 10));
    }
  }

  const topClearance = Math.round(maxTopChromeBottom + (isShortLandscape ? 8 : 12));
  const topY = Math.max(isShortLandscape ? 48 : 68, topClearance);

  // Check if /explore is currently in side-by-side split layout (Desktop >= 1024px or Mobile Landscape)
  const mapViewportEl = document.querySelector('[data-testid="explore-map-viewport"]');
  const desktopSidebarEl = document.querySelector('[data-testid="desktop-discovery-sidebar"]');
  const mapRect = mapViewportEl?.getBoundingClientRect() ?? null;
  const sidebarRect = desktopSidebarEl?.getBoundingClientRect() ?? null;
  const isExploreSplit = Boolean(
    mapRect &&
      mapRect.width > 120 &&
      mapRect.height > 120 &&
      (viewportW >= 1024 || isShortLandscape)
  );

  // On non-split portrait mobile / tablet /explore, clear the bottom sheet header (and its 44px controls)
  if (!isExploreSplit) {
    const sheetHandleEl = document.querySelector('[data-testid="mobile-sheet-handle"]');
    if (sheetHandleEl) {
      const rect = sheetHandleEl.getBoundingClientRect();
      if (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.top > topY + LAUNCHER_SIZE + 14 &&
        rect.top < viewportH
      ) {
        bottomNavHeight = Math.max(bottomNavHeight, viewportH - rect.top);
      }
    }
  }

  const selectedOverlayEl = document.querySelector(
    '[data-testid="floating-selected-listing-overlay"]'
  );
  if (selectedOverlayEl) {
    const rect = selectedOverlayEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 20 && rect.top > 0) {
      const overlapsLeftDock = rect.left <= leftClearance + LAUNCHER_SIZE + 8;
      const overlapsRightDock =
        rect.right >= viewportW - EDGE_MARGIN - LAUNCHER_SIZE - 8;
      const overlapsEdge =
        viewportW < 768 ||
        (dockEdge === 'left'
          ? overlapsLeftDock
          : dockEdge === 'right'
            ? overlapsRightDock
            : overlapsLeftDock || overlapsRightDock);
      if (overlapsEdge) {
        bottomNavHeight = Math.max(bottomNavHeight, viewportH - rect.top);
      }
    }
  }

  // Clear any sticky/fixed bottom CTA bar on detail pages (e.g., Select Seats / Book Now bars)
  if (viewportW < 1024) {
    const bottomCtaEls = document.querySelectorAll(
      '[data-sticky-cta="true"], [data-bottom-cta="true"], [data-testid*="sticky-cta"], [data-testid*="bottom-cta"], [data-testid*="booking-bar"]'
    );
    bottomCtaEls.forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (
        rect.height > 20 &&
        rect.width > 80 &&
        rect.top >= viewportH - 220 &&
        rect.bottom <= viewportH + 4
      ) {
        bottomNavHeight = Math.max(bottomNavHeight, viewportH - rect.top);
      }
    });
  }

  const bottomClearance = Math.round(bottomNavHeight + (isShortLandscape ? 10 : 12));
  const rawBottomY = viewportH - bottomClearance - LAUNCHER_SIZE;
  const mapBottomLimit =
    isExploreSplit && mapRect
      ? Math.round(mapRect.bottom - EDGE_MARGIN - LAUNCHER_SIZE)
      : rawBottomY;
  const bottomY = Math.max(topY, Math.min(rawBottomY, mapBottomLimit));

  const horizontalMargin = compactEdgeTab ? 0 : EDGE_MARGIN;
  const leftX =
    isExploreSplit && mapRect
      ? Math.max(leftClearance, Math.round(mapRect.left + horizontalMargin))
      : compactEdgeTab && !verticalNavEl
        ? 0
        : leftClearance;

  let rightX = Math.max(leftX, viewportW - launcherWidth - horizontalMargin);
  if (isExploreSplit && sidebarRect && sidebarRect.width > 80) {
    // Never let the FAB overlap the right-hand listings sidebar on /explore
    rightX = Math.max(
      leftX,
      Math.min(rightX, Math.round(sidebarRect.left - launcherWidth - EDGE_MARGIN))
    );
  }

  return {
    viewportW,
    viewportH,
    leftX,
    rightX,
    topY,
    bottomY,
    bottomClearance,
    topClearance,
    isExploreSplit,
  };
}

function dockStateToCoords(
  state: PersistedDockState,
  preferExploreMapLeft = false,
  compactDetailTab = false,
  useDetailQuietDefaultY = false
): { x: number; y: number; effectiveEdge: DockSide } {
  const probe = computeLauncherBounds(state.edge, compactDetailTab);
  const effectiveEdge: DockSide =
    preferExploreMapLeft && probe.isExploreSplit ? 'left' : state.edge;
  const b =
    effectiveEdge === state.edge
      ? probe
      : computeLauncherBounds(effectiveEdge, compactDetailTab);
  const clampedRatio =
    preferExploreMapLeft && b.isExploreSplit
      ? 1
      : compactDetailTab && useDetailQuietDefaultY
        ? DETAIL_PAGE_DEFAULT_Y_RATIO
        : Math.min(1, Math.max(0, Number.isFinite(state.yRatio) ? state.yRatio : 1));
  const span = Math.max(0, b.bottomY - b.topY);
  return {
    x: effectiveEdge === 'left' ? b.leftX : b.rightX,
    y: Math.round(b.topY + clampedRatio * span),
    effectiveEdge,
  };
}

function resolveNearestHorizontalEdgeDock(
  x: number,
  y: number,
  compactDetailTab = false
): PersistedDockState {
  const launcherWidth = compactDetailTab ? COMPACT_EDGE_TAB_WIDTH : LAUNCHER_SIZE;
  const probe = computeLauncherBounds(undefined, compactDetailTab);
  const cx = x + launcherWidth / 2;
  const midpoint = probe.isExploreSplit
    ? (probe.leftX + probe.rightX + launcherWidth) / 2
    : probe.viewportW / 2;
  const edge: DockSide = cx < midpoint ? 'left' : 'right';
  const b = computeLauncherBounds(edge, compactDetailTab);
  const clampedY = Math.min(b.bottomY, Math.max(b.topY, y));
  const span = b.bottomY - b.topY;
  const yRatio = span > 0 ? (clampedY - b.topY) / span : 1;
  return {
    edge,
    yRatio: Math.min(1, Math.max(0, Number(yRatio.toFixed(4)))),
  };
}

function readPersistedDockState(): PersistedDockState {
  if (typeof window === 'undefined') return DEFAULT_DOCK_STATE;
  try {
    const raw = window.localStorage.getItem(DOCK_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedDockState>;
      if (
        (parsed.edge === 'left' || parsed.edge === 'right') &&
        typeof parsed.yRatio === 'number' &&
        Number.isFinite(parsed.yRatio)
      ) {
        return {
          edge: parsed.edge,
          yRatio: Math.min(1, Math.max(0, parsed.yRatio)),
        };
      }
    }
    const legacyCorner = window.localStorage.getItem(LEGACY_CORNER_STORAGE_KEY);
    if (legacyCorner) {
      return {
        edge: legacyCorner.endsWith('left') ? 'left' : 'right',
        yRatio: 1,
      };
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_DOCK_STATE;
}

function savePersistedDockState(state: PersistedDockState) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DOCK_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

export function AssistantWidget() {
  const { helpbotFaqs, identity, activeHub, office, supportWhatsApp } =
    useAppConfig();
  const { user, fullName, role: authRole, realRole } = useAuth();
  const pathname = usePathname();
  const [hatsContext, setHatsContext] = useState<Partial<GuideUserContext>>({});

  useEffect(() => {
    let active = true;
    const userId = user?.id;
    if (!userId || !isSupabaseConfigured()) {
      setHatsContext({});
      return;
    }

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

  const visibleRoles = useMemo<GuideRoleId[]>(
    () => getVisibleGuideRoles(userContext),
    [userContext]
  );

  const primaryRoleId = useMemo<GuideRoleId>(
    () => resolvePrimaryUserGuideRole(userContext),
    [userContext]
  );

  const activeRoleGuide = useMemo(
    () => getGuideById(primaryRoleId),
    [primaryRoleId]
  );

  const appName = identity.app_name?.trim() || 'DD oodle';
  const shortName = identity.short_name?.trim() || 'DD oodle';
  const companyWhatsApp =
    supportWhatsApp?.trim() ||
    office.whatsapp?.trim() ||
    office.phone?.trim() ||
    '';

  const mounted = useHydrated();
  const [isOpen, setIsOpen] = useState(false);
  const [activeChannel, setActiveChannel] = useState<AssistantChannel>('guides');
  const [attachedEnquiryContext, setAttachedEnquiryContext] =
    useState<AssistantItemContext | null>(null);
  const [focusEnquiryId, setFocusEnquiryId] = useState<string | null>(null);
  const [supportInitialMode, setSupportInitialMode] = useState<'support' | 'suggestion'>('support');
  const [channelBadges, setChannelBadges] = useState<{
    enquiries: number;
    visits: number;
    support: number;
    total: number;
  }>({ enquiries: 0, visits: 0, support: 0, total: 0 });
  const [isOverlayOpen, setIsOverlayOpen] = useState(false);
  const [isPndDrawerOpen, setIsPndDrawerOpen] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [history, setHistory] = useState<AssistantMessage[]>([]);
  const [isPopularTopicsExpanded, setIsPopularTopicsExpanded] = useState(false);
  const counterRef = useRef(1);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const [dockState, setDockState] = useState<PersistedDockState>(DEFAULT_DOCK_STATE);
  const dockStateRef = useRef<PersistedDockState>(DEFAULT_DOCK_STATE);
  const launcherX = useMotionValue(0);
  const launcherY = useMotionValue(0);
  const launcherPosRef = useRef<{ x: number; y: number }>({ x: 12, y: 500 });
  const [isLauncherReady, setIsLauncherReady] = useState(false);
  const [isDraggingLauncher, setIsDraggingLauncher] = useState(false);
  const dragMovedRef = useRef(false);
  const userDraggedOnExploreRef = useRef(false);
  const dockSide: DockSide = dockState.edge;

  const [panelPos, setPanelPos] = useState<{ x: number; y: number }>({
    x: 12,
    y: 72,
  });
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(false);

  const isMobileDrawerLocked = Boolean(isOpen && isMobileViewport);
  useModalLock(isMobileDrawerLocked, () => setIsOpen(false));

  const panelDragControls = useDragControls();

  const scrollMessagesToBottom = useCallback(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop =
        scrollContainerRef.current.scrollHeight;
    }
  }, []);

  const clampPanelPosition = useCallback((desiredX: number, desiredY: number) => {
    if (typeof window === 'undefined') {
      return { x: 12, y: 72, panelW: 360, panelH: 480 };
    }
    const bounds = computeLauncherBounds();
    const margin = EDGE_MARGIN;
    const topSafe = bounds.topClearance;
    const bottomSafe = bounds.bottomClearance + 4;

    const panelW = Math.min(bounds.viewportW - margin * 2, 390);
    const panelH = Math.min(bounds.viewportH - topSafe - bottomSafe, 540);

    const minX = margin;
    const maxX = Math.max(margin, bounds.viewportW - panelW - margin);
    const minY = topSafe;
    const maxY = Math.max(topSafe, bounds.viewportH - bottomSafe - panelH);

    const x = Math.min(Math.max(desiredX, minX), maxX);
    const y = Math.min(Math.max(desiredY, minY), maxY);

    return { x, y, panelW, panelH };
  }, []);

  useEffect(() => {
    if (!mounted || typeof window === 'undefined') return;

    // < 640px (Tailwind `sm`) renders the opened panel as a bottom sheet.
    // matchMedia keeps this responsive to rotation/resize; the initial state
    // stays `false` so SSR and the first client render agree.
    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia(MOBILE_SHEET_MEDIA_QUERY)
        : null;

    const syncViewportMode = () => {
      const nextIsMobile = mediaQuery
        ? mediaQuery.matches
        : window.innerWidth < MOBILE_SHEET_MAX_WIDTH_PX;
      setIsMobileViewport(nextIsMobile);
      if (nextIsMobile && isOpen) {
        window.requestAnimationFrame(scrollMessagesToBottom);
      }
    };

    syncViewportMode();
    if (mediaQuery) {
      if (typeof mediaQuery.addEventListener === 'function') {
        mediaQuery.addEventListener('change', syncViewportMode);
      } else {
        mediaQuery.addListener(syncViewportMode);
      }
    } else {
      window.addEventListener('resize', syncViewportMode);
    }
    return () => {
      if (mediaQuery) {
        if (typeof mediaQuery.removeEventListener === 'function') {
          mediaQuery.removeEventListener('change', syncViewportMode);
        } else {
          mediaQuery.removeListener(syncViewportMode);
        }
      } else {
        window.removeEventListener('resize', syncViewportMode);
      }
    };
  }, [mounted, isOpen, scrollMessagesToBottom]);

  // Escape closes the opened panel (mobile sheet and desktop window).
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isCustomPortalActiveOrTargeted(event.target)) return;
      if (event.key === 'Escape' && !event.defaultPrevented) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const snapLauncherTo = useCallback(
    (target: PersistedDockState, withSpring: boolean) => {
      const preferExploreMapLeft = !userDraggedOnExploreRef.current;
      const isDetailCompact = Boolean(
        typeof window !== 'undefined' &&
          window.innerWidth < MOBILE_SHEET_MAX_WIDTH_PX &&
          isMobileDetailRoute(pathname)
      );
      const useDetailQuietDefaultY =
        isDetailCompact && !userDraggedOnExploreRef.current;
      const pos = dockStateToCoords(
        target,
        preferExploreMapLeft,
        isDetailCompact,
        useDetailQuietDefaultY
      );
      launcherPosRef.current = { x: pos.x, y: pos.y };
      if (withSpring) {
        void animate(launcherX, pos.x, EDGE_SPRING);
        void animate(launcherY, pos.y, EDGE_SPRING);
      } else {
        launcherX.set(pos.x);
        launcherY.set(pos.y);
      }
    },
    [launcherX, launcherY, pathname]
  );

  useEffect(() => {
    if (!mounted || typeof window === 'undefined') return;

    userDraggedOnExploreRef.current = false;
    const initial = readPersistedDockState();
    dockStateRef.current = initial;
    setDockState(initial);
    snapLauncherTo(initial, false);
    setIsLauncherReady(true);
    setPanelPos((prev) => {
      const clamped = clampPanelPosition(prev.x, prev.y);
      return { x: clamped.x, y: clamped.y };
    });

    let syncRaf = 0;
    let syncTimer = 0;
    const handleViewportChange = () => {
      snapLauncherTo(dockStateRef.current, true);
      setPanelPos((prev) => {
        const clamped = clampPanelPosition(prev.x, prev.y);
        return { x: clamped.x, y: clamped.y };
      });
    };
    const handleDynamicObstructionSync = () => {
      if (syncRaf) window.cancelAnimationFrame(syncRaf);
      if (syncTimer) window.clearTimeout(syncTimer);
      syncRaf = window.requestAnimationFrame(() => {
        snapLauncherTo(dockStateRef.current, true);
      });
      syncTimer = window.setTimeout(() => {
        snapLauncherTo(dockStateRef.current, true);
      }, 180);
    };

    // Re-sync shortly after route mount so /explore map canvas & sheet handle rects are measured
    const mountSyncRaf = window.requestAnimationFrame(() => {
      snapLauncherTo(dockStateRef.current, false);
    });
    const mountSyncTimer = window.setTimeout(() => {
      snapLauncherTo(dockStateRef.current, false);
    }, 240);

    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', handleViewportChange);
    window.addEventListener(
      'dd:explore-selection-change',
      handleDynamicObstructionSync
    );
    window.addEventListener(
      FLOATING_DOCK_SYNC_EVENT,
      handleDynamicObstructionSync
    );
    return () => {
      window.cancelAnimationFrame(mountSyncRaf);
      window.clearTimeout(mountSyncTimer);
      if (syncRaf) window.cancelAnimationFrame(syncRaf);
      if (syncTimer) window.clearTimeout(syncTimer);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('orientationchange', handleViewportChange);
      window.removeEventListener(
        'dd:explore-selection-change',
        handleDynamicObstructionSync
      );
      window.removeEventListener(
        FLOATING_DOCK_SYNC_EVENT,
        handleDynamicObstructionSync
      );
    };
  }, [mounted, clampPanelPosition, pathname, snapLauncherTo]);

  const isMobileDrawerLockedRef = useRef(isMobileDrawerLocked);
  // Layout effect: must update before useModalLock's passive effect acquires the
  // scroll lock and synchronously dispatches OVERLAY_STATE_EVENT; otherwise
  // syncOverlay counts our own lock as an external overlay and closes the sheet.
  useLayoutEffect(() => {
    isMobileDrawerLockedRef.current = isMobileDrawerLocked;
  }, [isMobileDrawerLocked]);

  useEffect(() => {
    if (
      !mounted ||
      typeof window === 'undefined' ||
      typeof document === 'undefined'
    ) {
      return;
    }

    const syncOverlay = () => {
      const next = detectExternalOverlayOpen(isMobileDrawerLockedRef.current);
      setIsOverlayOpen(next);
      // Both bottom surfaces hide the closed launcher (see isLauncherHidden).
      setIsPndDrawerOpen(detectPndDrawerOpen() || detectFloatingCartOpen());
      if (next && !isCustomPortalActiveOrTargeted(null)) {
        setIsOpen(false);
      }
    };

    syncOverlay();
    window.addEventListener(OVERLAY_STATE_EVENT, syncOverlay);
    // Re-evaluate the width-gated floating-cart check on resize / rotation.
    window.addEventListener('resize', syncOverlay);

    const observer = new MutationObserver(syncOverlay);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [
        'data-modal-open',
        'data-pnd-drawer-open',
        'data-explore-fab-hidden',
        'data-bookings-fab-hidden',
        'data-floating-cart-open',
        'style',
      ],
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-modal', 'role'],
    });

    return () => {
      window.removeEventListener(OVERLAY_STATE_EVENT, syncOverlay);
      window.removeEventListener('resize', syncOverlay);
      observer.disconnect();
    };
  }, [mounted, pathname]);

  const handleOpenPanel = useCallback(() => {
    if (typeof window === 'undefined') {
      setIsOpen(true);
      return;
    }
    const bounds = computeLauncherBounds();
    const margin = EDGE_MARGIN;
    const panelW = Math.min(bounds.viewportW - margin * 2, 390);
    const panelH = Math.min(
      bounds.viewportH - bounds.topClearance - (bounds.bottomClearance + 4),
      540
    );

    const side: DockSide = dockStateRef.current.edge;
    const openX =
      side === 'left'
        ? margin
        : Math.max(margin, bounds.viewportW - panelW - margin);
    const preferredBottomY = launcherPosRef.current.y + LAUNCHER_SIZE - panelH;
    const clamped = clampPanelPosition(openX, preferredBottomY);
    setPanelPos({ x: clamped.x, y: clamped.y });
    setIsOpen(true);
  }, [clampPanelPosition]);

  const handleLauncherDragStart = () => {
    dragMovedRef.current = true;
    setIsDraggingLauncher(true);
  };

  const handleLauncherDragEnd = (
    _event: MouseEvent | TouchEvent | PointerEvent,
    info: PanInfo
  ) => {
    setIsDraggingLauncher(false);
    const distance = Math.hypot(info.offset.x, info.offset.y);
    if (distance < DRAG_THRESHOLD_PX) {
      dragMovedRef.current = false;
      snapLauncherTo(dockStateRef.current, true);
      return;
    }
    window.setTimeout(() => {
      dragMovedRef.current = false;
    }, 200);
    const isDetailCompact = Boolean(
      typeof window !== 'undefined' &&
        window.innerWidth < MOBILE_SHEET_MAX_WIDTH_PX &&
        isMobileDetailRoute(pathname)
    );
    const next = resolveNearestHorizontalEdgeDock(
      launcherX.get(),
      launcherY.get(),
      isDetailCompact
    );
    userDraggedOnExploreRef.current = true;
    dockStateRef.current = next;
    setDockState(next);
    savePersistedDockState(next);
    snapLauncherTo(next, true);
  };

  const handleLauncherClick = () => {
    if (dragMovedRef.current) return;
    handleOpenPanel();
  };

  // Phase I-3: Fetch live actionable badge counts across Enquiries, Visits, and Support
  const refreshChannelBadges = useCallback(async () => {
    if (!user?.id || !isSupabaseConfigured()) {
      setChannelBadges({ enquiries: 0, visits: 0, support: 0, total: 0 });
      return;
    }
    try {
      const { data, error } = await authedRpc('get_assistant_channel_badges');
      if (!error && data && typeof data === 'object') {
        const d = data as {
          enquiries?: number;
          visits?: number;
          support?: number;
          total?: number;
        };
        const enquiries = Math.max(0, Number(d.enquiries || 0));
        const visits = Math.max(0, Number(d.visits || 0));
        const support = Math.max(0, Number(d.support || 0));
        setChannelBadges({
          enquiries,
          visits,
          support,
          total: enquiries + visits + support,
        });
      }
    } catch {
      // Non-fatal if migration hasn't been applied yet
    }
  }, [user?.id]);

  useEffect(() => {
    void refreshChannelBadges();
    const offBus = onBadgesRefresh(() => {
      void refreshChannelBadges();
    });
    if (!user?.id || !isSupabaseConfigured()) {
      return () => offBus();
    }
    const channel = supabase
      .channel(`assistant-badges-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'enquiries' },
        () => void refreshChannelBadges()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'property_visit_requests' },
        () => void refreshChannelBadges()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'contact_messages' },
        () => void refreshChannelBadges()
      )
      .subscribe();

    return () => {
      offBus();
      void supabase.removeChannel(channel);
    };
  }, [user?.id, refreshChannelBadges]);

  // Listen to dd:assistant:open custom events so listings/products/properties or /messages & /contact jump straight to the right channel
  useEffect(() => {
    return onAssistantOpen((detail) => {
      if (detail.channel) {
        setActiveChannel(detail.channel);
      }
      if (detail.itemContext !== undefined) {
        setAttachedEnquiryContext(detail.itemContext || null);
      }
      if (detail.enquiryId !== undefined) {
        setFocusEnquiryId(detail.enquiryId || null);
      }
      if (detail.supportMode) {
        setSupportInitialMode(detail.supportMode);
      }
      handleOpenPanel();
    });
  }, [handleOpenPanel]);

  // Honor ?assistant=enquiries|visits|support|guides query param if navigated from a notification link
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const requested = params.get('assistant');
    if (
      requested === 'guides' ||
      requested === 'enquiries' ||
      requested === 'visits' ||
      requested === 'support'
    ) {
      setActiveChannel(requested);
      handleOpenPanel();
    }
  }, [pathname, handleOpenPanel]);

  const activeTopics = useMemo(
    () =>
      buildQuickTopicsFromRegistry(
        helpbotFaqs,
        visibleRoles,
        primaryRoleId,
        pathname || '/'
      ),
    [helpbotFaqs, visibleRoles, primaryRoleId, pathname]
  );

  const isEverydayVisitor = useMemo(
    () =>
      !userContext.hasOwnerHat &&
      !userContext.hasStaffHat &&
      !userContext.hasDriverHat &&
      !userContext.hasMediatorHat &&
      !userContext.hasHubManagerHat &&
      authRole !== 'super_admin' &&
      authRole !== 'admin',
    [userContext, authRole]
  );

  const guidesQuickJumpPills = useMemo(() => {
    const base = [
      { id: 'saved', label: 'Open Saved', href: '/saved', icon: Bookmark },
      { id: 'orders', label: 'My Orders', href: '/activity', icon: Package },
      { id: 'plans', label: 'View Plans', href: '/pricing', icon: CreditCard },
    ];
    return base;
  }, []);

  const welcomeMessage = useMemo<AssistantMessage>(
    () => ({
      id: 'welcome-0',
      sender: 'assistant',
      topicLabel: `${shortName} Help • ${activeRoleGuide.shortTitle}`,
      text: isEverydayVisitor
        ? `Hi! Ask how anything works on ${shortName}—finding places on the map, ordering local food & shops, Pick N Drop deliveries, printouts, or bus seats—or tap a quick jump below.`
        : `Hi! Ask how anything works on ${shortName}—from Shop & Food, Pick N Drop, and Printouts to managing listings, staff, or bookings—or tap a quick guide below.`,
      deepLinkUrl: buildGuideArticleHref(activeRoleGuide.id),
      deepLinkLabel: isEverydayVisitor ? 'Open Visitor Guide' : 'Open Role Guides',
      timestamp: 'Just now',
    }),
    [shortName, activeRoleGuide.id, activeRoleGuide.shortTitle, isEverydayVisitor]
  );

  const messages = useMemo(
    () => [welcomeMessage, ...history],
    [welcomeMessage, history]
  );
  const isEmptyConversation = history.length === 0;

  const appendInteraction = (questionText: string, isCustomMessage = false) => {
    const trimmed = questionText.trim();
    if (!trimmed) return;

    const seq = counterRef.current++;
    const userMessage: AssistantMessage = {
      id: `user-${seq}`,
      sender: 'user',
      text: trimmed,
      timestamp: 'Now',
    };

    const resolved = resolveAssistantReply(trimmed, {
      topics: activeTopics,
      visibleRoles,
      primaryRoleId,
      pathname: pathname || '/',
      appName,
    });
    const nextMessages: AssistantMessage[] = [userMessage];

    if (!isCustomMessage) {
      nextMessages.push({
        id: `bot-${seq}`,
        sender: 'assistant',
        topicLabel: resolved.topicLabel,
        text: resolved.text,
        deepLinkUrl: resolved.deepLinkUrl,
        deepLinkLabel: resolved.deepLinkLabel,
        guideCard: resolved.guideCard,
        timestamp: 'Now',
      });
    } else {
      if (resolved.matched) {
        nextMessages.push({
          id: `bot-guide-${seq}`,
          sender: 'assistant',
          topicLabel: resolved.topicLabel,
          text: resolved.text,
          deepLinkUrl: resolved.deepLinkUrl,
          deepLinkLabel: resolved.deepLinkLabel,
          guideCard: resolved.guideCard,
          timestamp: 'Now',
        });
      }

      // v38e (DISC-02): never put the user's name, phone or email in the
      // WhatsApp deep link — the URL is logged by browsers, proxies and wa.me.
      const waUrl = buildContextualWhatsAppUrl(companyWhatsApp, {
        type: 'chatbot_support',
        hub: activeHub?.name || 'Lamka Hub',
        path: pathname || '/',
        userText: trimmed,
      });

      nextMessages.push({
        id: `bot-wa-${seq}`,
        sender: 'assistant',
        topicLabel: 'Local Support on WhatsApp',
        text: resolved.matched
          ? `Still need a hand from our ${activeHub?.name || 'Lamka'} team? Tap below to send this question on WhatsApp with your page details ready.`
          : `I did not find an exact guide for that yet. Tap below to message our ${shortName} support desk on WhatsApp with your question prefilled, or browse All Guides.`,
        deepLinkUrl: resolved.matched
          ? null
          : buildGuideArticleHref(primaryRoleId),
        deepLinkLabel: 'Browse All Guides',
        whatsappUrl: waUrl,
        timestamp: 'Now',
      });
    }

    setHistory((prev) => [...prev, ...nextMessages]);
    setInputValue('');
    setIsPopularTopicsExpanded(false);

    window.setTimeout(() => {
      scrollMessagesToBottom();
    }, 30);
  };

  const handleResetChat = () => {
    setHistory([]);
    setInputValue('');
  };

  const handlePanelDragEnd = (
    _event: MouseEvent | TouchEvent | PointerEvent,
    info: { point: { x: number; y: number } }
  ) => {
    const clamped = clampPanelPosition(info.point.x, info.point.y);
    setPanelPos({ x: clamped.x, y: clamped.y });
  };

  if (!mounted || typeof document === 'undefined') {
    return null;
  }

  const isWorkspaceOrAdminRoute = Boolean(
    pathname &&
      (pathname === '/admin' ||
        pathname.startsWith('/admin/') ||
        pathname === '/workspace' ||
        pathname.startsWith('/workspace/'))
  );
  const isExploreMobileRoute = Boolean(
    isMobileViewport &&
      pathname &&
      (pathname === '/explore' ||
        pathname.startsWith('/explore/') ||
        pathname === '/civic' ||
        pathname.startsWith('/civic/') ||
        pathname === '/bulletin' ||
        pathname.startsWith('/bulletin/'))
  );
  const isCompactMobileDetailTab = Boolean(
    isMobileViewport && isMobileDetailRoute(pathname)
  );
  const isLauncherHidden =
    isOverlayOpen ||
    (!isOpen &&
      (isPndDrawerOpen || isWorkspaceOrAdminRoute || isExploreMobileRoute));

  const portalContent = (
    <div
      data-testid="assistant-widget-root"
      aria-hidden={isLauncherHidden}
      className={`ddoodle-assistant-root pointer-events-none fixed inset-0 overflow-hidden transition-opacity duration-200 ${
        isOpen ? 'z-[100]' : 'z-[55]'
      } ${isLauncherHidden ? 'opacity-0' : 'opacity-100'}`}
    >
      <AnimatePresence mode="wait">
        {!isOpen ? (
          !isWorkspaceOrAdminRoute && !isExploreMobileRoute && isLauncherReady && (
            <motion.div
              key="assistant-dock"
              drag={!isLauncherHidden}
              dragMomentum={false}
              dragElastic={0.08}
              onDragStart={handleLauncherDragStart}
              onDragEnd={handleLauncherDragEnd}
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{
                opacity: isLauncherHidden ? 0 : 1,
                scale: isLauncherHidden ? 0.85 : isDraggingLauncher ? 1.08 : 1,
              }}
              exit={{ opacity: 0, scale: 0.85 }}
              transition={{ duration: 0.16 }}
              style={{ x: launcherX, y: launcherY, touchAction: 'none' }}
              data-dock-side={dockSide}
              data-dock-y-ratio={dockState.yRatio}
              data-compact-edge-tab={isCompactMobileDetailTab ? 'true' : 'false'}
              className={`fixed left-0 top-0 select-none ${
                isLauncherHidden ? 'pointer-events-none' : 'pointer-events-auto'
              } ${isDraggingLauncher ? 'cursor-grabbing' : 'cursor-grab'}`}
            >
              {isCompactMobileDetailTab ? (
                <button
                  type="button"
                  onClick={handleLauncherClick}
                  aria-label={
                    channelBadges.total > 0
                      ? `Open ${shortName} Pocket Hub (${channelBadges.total} updates)`
                      : `Open ${shortName} Help Assistant`
                  }
                  title={`Open ${shortName} Pocket Hub · drag along edge to reposition`}
                  data-testid="assistant-docked-tab"
                  className={`relative group flex h-11 min-h-[44px] w-[26px] items-center justify-center border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 text-[var(--ps-accent)] shadow-md backdrop-blur-md select-none transition-colors hover:bg-[var(--ps-surface)] active:scale-95 ${
                    dockSide === 'left'
                      ? 'rounded-r-xl border-l-0 pr-0.5'
                      : 'rounded-l-xl border-r-0 pl-0.5'
                  }`}
                >
                  <BotMessageSquare className="h-3.5 w-3.5 shrink-0 pointer-events-none" />
                  {formatAssistantBadgeCount(channelBadges.total) && (
                    <span
                      data-testid="assistant-fab-unread-badge"
                      className={`pointer-events-none absolute top-1.5 h-2 w-2 rounded-full bg-rose-600 ring-2 ring-[var(--ps-surface)] ${
                        dockSide === 'left' ? 'right-1' : 'left-1'
                      }`}
                    />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleLauncherClick}
                  aria-label={
                    channelBadges.total > 0
                      ? `Open ${shortName} Pocket Hub (${channelBadges.total} updates)`
                      : `Open ${shortName} Help Assistant (drag to move)`
                  }
                  title={`Open ${shortName} Pocket Hub · drag to snap left or right edge`}
                  data-testid="assistant-docked-tab"
                  className="relative group flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-2xl bg-theme-primary text-theme-primary-foreground shadow-lg shadow-theme-primary/25 ring-2 ring-white/25 dark:ring-slate-900/60 backdrop-blur-md select-none transition-transform hover:scale-105 active:scale-95"
                >
                  <BotMessageSquare className="h-5 w-5 text-theme-primary-foreground drop-shadow-sm pointer-events-none" />
                  {formatAssistantBadgeCount(channelBadges.total) && (
                    <span
                      data-testid="assistant-fab-unread-badge"
                      className="pointer-events-none absolute -top-1.5 -right-1.5 inline-flex min-w-[20px] h-5 px-1 items-center justify-center rounded-full bg-rose-600 text-[10px] font-extrabold text-white shadow-sm ring-2 ring-white dark:ring-slate-900 tabular-nums"
                    >
                      {formatAssistantBadgeCount(channelBadges.total)}
                    </span>
                  )}
                </button>
              )}
            </motion.div>
          )
        ) : (
          <>
            {/* Mobile bottom drawer backdrop */}
            {isMobileViewport && (
              <motion.div
                key="assistant-mobile-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={(e) => {
                  if (isCustomPortalActiveOrTargeted(e.target)) return;
                  setIsOpen(false);
                }}
                aria-hidden="true"
                data-testid="assistant-mobile-backdrop"
                className="pointer-events-auto fixed inset-0 bg-slate-950/50 backdrop-blur-[2px] z-[99]"
              />
            )}

            <motion.div
              // Separate keys remount the panel when crossing the `sm`
              // breakpoint so no stale desktop drag transform carries over.
              key={isMobileViewport ? 'assistant-panel-sheet' : 'assistant-panel'}
              drag={!isMobileViewport}
              dragControls={panelDragControls}
              dragListener={false}
              dragMomentum={false}
              onDragEnd={handlePanelDragEnd}
              initial={
                isMobileViewport
                  ? { opacity: 0, x: 0, y: 40 }
                  : { opacity: 0, scale: 0.96, y: 8 }
              }
              animate={
                isMobileViewport
                  ? { opacity: 1, x: 0, y: 0 }
                  : { opacity: 1, scale: 1, y: 0 }
              }
              exit={
                isMobileViewport
                  ? { opacity: 0, y: 40 }
                  : { opacity: 0, scale: 0.96, y: 8 }
              }
              transition={{ type: 'spring', stiffness: 380, damping: 30 }}
              style={
                isMobileViewport
                  ? // Bottom sheet: never apply saved desktop left/top or drag offsets.
                    { x: 0, left: 0, right: 0, bottom: 0, top: 'auto' }
                  : {
                      left: panelPos.x,
                      top: panelPos.y,
                      height: 'min(540px, calc(100dvh - 5.5rem))',
                      maxHeight: 'calc(100dvh - 5.5rem)',
                      transformOrigin:
                        dockSide === 'left' ? 'bottom left' : 'bottom right',
                    }
              }
              role="dialog"
              aria-modal={isMobileViewport ? 'true' : 'false'}
              aria-label={`${shortName} Help Assistant`}
              data-testid="assistant-widget-panel"
              className={`pointer-events-auto fixed shadow-2xl bg-white dark:bg-slate-900 flex flex-col z-[100] ${
                isMobileViewport
                  ? 'inset-x-0 bottom-0 w-full max-w-full h-[78dvh] max-h-[78dvh] overflow-hidden rounded-t-2xl pb-[env(safe-area-inset-bottom)]'
                  : 'w-[min(390px,calc(100vw-24px))] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800'
              }`}
            >
              {/* Desktop Drag Handle Bar (mobile handle is seamlessly merged into header below) */}
              {!isMobileViewport && (
                <div
                  onPointerDown={(e) => panelDragControls.start(e)}
                  className="w-full h-6 cursor-grab active:cursor-grabbing bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center shrink-0 border-b border-slate-200 dark:border-slate-800 select-none touch-none hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                  title="Drag help window"
                >
                  <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
                </div>
              )}

              {/* Unified Header Bar (includes mobile drag pill inside one seamless bg-theme-primary container) */}
              <div className="bg-theme-primary text-theme-primary-foreground select-none shrink-0 shadow-xs">
                {isMobileViewport && (
                  <div className="w-full pt-2.5 pb-1 flex items-center justify-center">
                    <div className="w-10 h-1 rounded-full bg-white/40" />
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/20">
                      <BotMessageSquare className="h-4 w-4 text-theme-primary-foreground" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold tracking-tight truncate block leading-tight">
                        {shortName} Pocket Hub
                      </span>
                      <span className="text-[10px] opacity-85 block leading-none">
                        Guides · Enquiries · Visits · Support
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    {activeChannel === 'guides' && (
                      <button
                        type="button"
                        onClick={handleResetChat}
                        title="Reset conversation"
                        aria-label="Reset conversation"
                        data-testid="assistant-widget-reset-btn"
                        className="inline-flex min-h-[44px] min-w-[44px] -my-2 items-center justify-center rounded-lg opacity-85 hover:opacity-100 hover:bg-white/20 transition cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setIsOpen(false)}
                      title={`Close ${shortName} Pocket Hub`}
                      aria-label={`Close ${shortName} Pocket Hub`}
                      data-testid="assistant-widget-close-btn"
                      className="inline-flex min-h-[44px] min-w-[44px] -my-2 -mr-1.5 items-center justify-center rounded-lg opacity-85 hover:opacity-100 hover:bg-white/20 transition cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* 4-Channel Pocket Hub Tab Strip with Self-Clearing Per-Channel Badges */}
              <div
                role="tablist"
                aria-label="Assistant channels"
                data-testid="assistant-channel-tabs"
                className="grid grid-cols-4 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] shrink-0"
              >
                {(
                  [
                    { id: 'guides', label: 'Guides', icon: BookOpen, badge: 0 },
                    {
                      id: 'enquiries',
                      label: 'Enquiries',
                      icon: MessageSquare,
                      badge: channelBadges.enquiries,
                    },
                    {
                      id: 'visits',
                      label: 'Visits',
                      icon: Home,
                      badge: channelBadges.visits,
                    },
                    {
                      id: 'support',
                      label: 'Support',
                      icon: LifeBuoy,
                      badge: channelBadges.support,
                    },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeChannel === tab.id;
                  const badgeText = formatAssistantBadgeCount(tab.badge);
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      data-testid={`assistant-channel-tab-${tab.id}`}
                      onClick={() => setActiveChannel(tab.id)}
                      className={`relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-bold transition-colors cursor-pointer ${
                        isActive
                          ? 'text-[var(--ps-accent)] bg-[var(--ps-accent)]/6'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      <span className="relative inline-flex items-center justify-center">
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        {badgeText && (
                          <span
                            data-testid={`assistant-channel-badge-${tab.id}`}
                            className="absolute -top-1.5 -right-3 inline-flex min-w-[16px] h-4 px-1 items-center justify-center rounded-full bg-rose-600 text-[9px] font-extrabold text-white tabular-nums"
                          >
                            {badgeText}
                          </span>
                        )}
                      </span>
                      <span className="truncate max-w-full">{tab.label}</span>
                      {isActive && (
                        <span className="absolute bottom-0 inset-x-2 h-0.5 rounded-full bg-[var(--ps-accent)]" />
                      )}
                    </button>
                  );
                })}
              </div>

              {activeChannel === 'enquiries' ? (
                <AssistantEnquiriesChannel
                  userId={user?.id || null}
                  userDisplayName={fullName || user?.email?.split('@')[0] || ''}
                  userPhone={(user?.user_metadata?.phone as string | undefined) || null}
                  userEmail={user?.email || null}
                  activeHubName={activeHub?.name || 'Lamka Hub'}
                  attachedContext={attachedEnquiryContext}
                  onClearAttachedContext={() => setAttachedEnquiryContext(null)}
                  focusEnquiryId={focusEnquiryId}
                  onBadgesChanged={() => void refreshChannelBadges()}
                  onCloseAssistant={() => setIsOpen(false)}
                />
              ) : activeChannel === 'visits' ? (
                <AssistantVisitsChannel
                  userId={user?.id || null}
                  activeHubName={activeHub?.name || 'Lamka Hub'}
                  onBadgesChanged={() => void refreshChannelBadges()}
                  onCloseAssistant={() => setIsOpen(false)}
                />
              ) : activeChannel === 'support' ? (
                <AssistantSupportChannel
                  userId={user?.id || null}
                  userDisplayName={fullName || user?.email?.split('@')[0] || ''}
                  userEmail={user?.email || null}
                  activeHubId={activeHub?.id || null}
                  activeHubName={activeHub?.name || 'Lamka Hub'}
                  currentPath={pathname || '/'}
                  initialMode={supportInitialMode}
                  onBadgesChanged={() => void refreshChannelBadges()}
                  onCloseAssistant={() => setIsOpen(false)}
                />
              ) : (
                <>
              {/* Quick Info Strip + Role-Aware Quick Action Jump Pills */}
              <div className="flex flex-col gap-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 shrink-0">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span className="truncate">
                    Plain-English guides &amp; quick jumps for {activeHub?.name || 'your hub'}.
                  </span>
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {guidesQuickJumpPills.map((pill) => {
                    const PillIcon = pill.icon;
                    return (
                      <Link
                        key={pill.id}
                        href={pill.href}
                        onClick={() => setIsOpen(false)}
                        data-testid={`assistant-guide-jump-${pill.id}`}
                        className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors whitespace-nowrap"
                      >
                        <PillIcon className="h-3 w-3 text-[var(--ps-accent)] shrink-0" />
                        <span>{pill.label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>

              {/* Chat Message History + Empty-State Topic Discovery */}
              <div
                ref={scrollContainerRef}
                data-testid="assistant-widget-messages"
                style={{ overscrollBehavior: 'contain' }}
                onWheel={(e) => e.stopPropagation()}
                onTouchMove={(e) => e.stopPropagation()}
                className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain space-y-2.5 bg-slate-50/70 dark:bg-slate-950/70 p-3.5 select-text"
              >
                {messages.map((msg) => {
                  const safeUrl = isSafeDeepLink(msg.deepLinkUrl)
                    ? msg.deepLinkUrl.trim()
                    : null;
                  const isInternal = Boolean(safeUrl && safeUrl.startsWith('/'));

                  return (
                    <div
                      key={msg.id}
                      className={`flex ${
                        msg.sender === 'user' ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      <div
                        className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-xs space-y-2.5 break-words ${
                          msg.sender === 'user'
                            ? 'bg-theme-primary text-theme-primary-foreground rounded-br-xs'
                            : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 rounded-bl-xs'
                        }`}
                      >
                        {msg.sender === 'assistant' && msg.topicLabel && (
                          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-theme-primary">
                            <Sparkles className="h-3 w-3 shrink-0" />
                            <span className="truncate">{msg.topicLabel}</span>
                          </div>
                        )}

                        <p className="whitespace-pre-wrap">{msg.text}</p>

                        {/* Compact Embedded Guide Card */}
                        {msg.sender === 'assistant' && msg.guideCard && (
                          <div
                            data-testid="assistant-embedded-guide-card"
                            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/70 p-3 space-y-2.5"
                          >
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded-md bg-theme-primary/12 px-2 py-0.5 text-[10px] font-extrabold text-theme-primary">
                                  {msg.guideCard.roleShortTitle}
                                </span>
                                <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                                  {msg.guideCard.category}
                                </span>
                              </div>
                              <h4 className="text-xs font-extrabold text-slate-900 dark:text-slate-100 leading-snug">
                                {msg.guideCard.title}
                              </h4>
                              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                                {msg.guideCard.summary}
                              </p>
                            </div>

                            <ol className="space-y-1.5">
                              {msg.guideCard.steps.map((step, sIdx) => (
                                <li
                                  key={`${msg.id}-step-${sIdx}`}
                                  className="flex items-start gap-2 text-[11px] leading-relaxed text-slate-800 dark:text-slate-200"
                                >
                                  <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-theme-primary text-[9px] font-extrabold text-theme-primary-foreground">
                                    {sIdx + 1}
                                  </span>
                                  <span>{step}</span>
                                </li>
                              ))}
                            </ol>

                            {msg.guideCard.proTip && (
                              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/8 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:text-emerald-200">
                                <strong>Tip:</strong> {msg.guideCard.proTip}
                              </div>
                            )}

                            {msg.guideCard.caution && (
                              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
                                <strong>Note:</strong> {msg.guideCard.caution}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <Link
                                href={msg.guideCard.guideDeepLinkUrl}
                                onClick={() => setIsOpen(false)}
                                data-testid="assistant-guide-card-open-full"
                                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-[11px] font-bold text-slate-800 dark:text-slate-100 hover:border-theme-primary hover:text-theme-primary transition-colors"
                              >
                                <BookOpen className="h-3.5 w-3.5 shrink-0" />
                                <span>Open Full Guide</span>
                              </Link>
                              {isSafeDeepLink(msg.guideCard.actionHref) && (
                                <Link
                                  href={msg.guideCard.actionHref}
                                  onClick={() => setIsOpen(false)}
                                  data-testid="assistant-guide-card-action"
                                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-xl bg-theme-primary px-3 text-[11px] font-bold text-theme-primary-foreground hover:opacity-95 transition-opacity"
                                >
                                  <span className="truncate">
                                    {msg.guideCard.actionLabel}
                                  </span>
                                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                                </Link>
                              )}
                            </div>
                          </div>
                        )}

                        {msg.sender === 'assistant' && msg.whatsappUrl && (
                          <div className="pt-0.5">
                            <a
                              href={msg.whatsappUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-testid="assistant-whatsapp-handoff-link"
                              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-emerald-700"
                            >
                              <MessageCircle className="h-4 w-4 shrink-0" />
                              <span>Message Support on WhatsApp →</span>
                            </a>
                          </div>
                        )}

                        {msg.sender === 'assistant' && safeUrl && (
                          <div className="pt-0.5">
                            {isInternal ? (
                              <Link
                                href={safeUrl}
                                onClick={() => setIsOpen(false)}
                                className="inline-flex min-h-[44px] items-center gap-1.5 px-3 rounded-xl bg-theme-primary/10 border border-theme-primary/30 text-xs font-bold text-theme-primary hover:bg-theme-primary hover:text-theme-primary-foreground transition-colors"
                              >
                                <span>{msg.deepLinkLabel || 'Open Page'}</span>
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              </Link>
                            ) : (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[44px] items-center gap-1.5 px-3 rounded-xl bg-theme-primary/10 border border-theme-primary/30 text-xs font-bold text-theme-primary hover:bg-theme-primary hover:text-theme-primary-foreground transition-colors"
                              >
                                <span>{msg.deepLinkLabel || 'Open Link'}</span>
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* EMPTY STATE DISCOVERY */}
                {isEmptyConversation && (
                  <div className="pt-1">
                    {isMobileViewport ? (
                      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-2xs">
                        <button
                          type="button"
                          onClick={() =>
                            setIsPopularTopicsExpanded((prev) => !prev)
                          }
                          aria-expanded={isPopularTopicsExpanded}
                          data-testid="assistant-popular-topics-accordion-btn"
                          className="flex w-full min-h-[44px] items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <HelpCircle className="h-3.5 w-3.5 text-theme-primary shrink-0" />
                            <span>Popular Guides ({activeTopics.length})</span>
                          </span>
                          {isPopularTopicsExpanded ? (
                            <ChevronDown className="h-4 w-4 text-slate-400" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-slate-400" />
                          )}
                        </button>
                        {isPopularTopicsExpanded && (
                          <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                            {activeTopics.slice(0, 8).map((topic) => (
                              <button
                                key={`acc-${topic.id}`}
                                type="button"
                                onClick={() =>
                                  appendInteraction(topic.label, false)
                                }
                                className="flex w-full min-h-[44px] items-center justify-between gap-2 px-3.5 py-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-theme-primary/5 hover:text-theme-primary transition-colors cursor-pointer"
                              >
                                <span className="line-clamp-2 font-medium">
                                  {topic.label}
                                </span>
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div
                        data-testid="assistant-desktop-quick-hints-grid"
                        className="space-y-1.5"
                      >
                        <div className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-0.5">
                          <HelpCircle className="h-3 w-3 text-theme-primary shrink-0" />
                          <span>Guides for This Page</span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {activeTopics.slice(0, 6).map((topic) => (
                            <button
                              key={`grid-${topic.id}`}
                              type="button"
                              data-testid={`assistant-grid-hint-${topic.id}`}
                              onClick={() =>
                                appendInteraction(topic.label, false)
                              }
                              className="flex min-h-[44px] flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 text-left transition hover:border-theme-primary hover:bg-theme-primary/5 cursor-pointer group"
                            >
                              <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100 group-hover:text-theme-primary truncate">
                                {topic.shortHint}
                              </span>
                              <span className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-snug">
                                {topic.label}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Horizontally Scrollable Quick Hints Chip Rail directly above composer */}
              <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-1.5 shrink-0 w-full max-w-full overflow-hidden">
                <div
                  data-testid="assistant-widget-topic-chips"
                  style={{ overscrollBehavior: 'contain' }}
                  onWheel={(e) => e.stopPropagation()}
                  onTouchMove={(e) => e.stopPropagation()}
                  className="flex flex-nowrap items-center gap-1.5 overflow-x-auto overflow-y-hidden px-3.5 no-scrollbar"
                >
                  {activeTopics.slice(0, 12).map((topic) => (
                    <button
                      key={topic.id}
                      type="button"
                      title={topic.label}
                      data-testid={`assistant-topic-chip-${topic.id}`}
                      onClick={() => appendInteraction(topic.label, false)}
                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition hover:border-theme-primary hover:text-theme-primary hover:bg-theme-primary/5 cursor-pointer"
                    >
                      <Sparkles className="h-3 w-3 text-theme-primary shrink-0" />
                      <span>{topic.shortHint}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Input Bar (Keyboard-Safe Bottom Composer) */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  appendInteraction(inputValue, true);
                }}
                className={`flex items-center gap-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 pt-2.5 shrink-0 w-full max-w-full ${
                  isMobileViewport
                    ? 'pb-2.5'
                    : 'pb-[max(0.625rem,env(safe-area-inset-bottom))]'
                }`}
              >
                <input
                  type="text"
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onFocus={() => {
                    window.setTimeout(scrollMessagesToBottom, 60);
                  }}
                  placeholder="Ask about saved items, offers, POS, print, bus seats, or Pick N Drop..."
                  aria-label={`Ask ${shortName} Help Assistant`}
                  data-testid="assistant-widget-input"
                  className="min-h-[44px] h-11 flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-theme-primary"
                />
                <button
                  type="submit"
                  disabled={!inputValue.trim()}
                  aria-label="Send question"
                  data-testid="assistant-widget-send-btn"
                  className="inline-flex min-h-[44px] min-w-[44px] h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-theme-primary text-theme-primary-foreground transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer shadow-xs"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
                </>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );

  return createPortal(portalContent, document.body);
}

export default AssistantWidget;
