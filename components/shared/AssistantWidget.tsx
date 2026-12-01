'use client';

import React, {
  useCallback,
  useEffect,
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
  BotMessageSquare,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  MessageCircle,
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
import type { HelpbotFaqRecord } from '@/lib/config/types';
import { buildContextualWhatsAppUrl } from '@/lib/utils/whatsapp';
import {
  getAllowedGuideRoles,
  getAssistantTopicsForAllowedRoles,
  getRoleGuideById,
  resolveRoleGuideId,
  type GuideUserContext,
  type RoleGuideId,
} from '@/lib/guides/role-guides';

export interface AssistantFaqTopic {
  id: string;
  category?: string;
  label: string;
  shortHint: string;
  keywords: string[];
  response: string;
  deepLinkUrl?: string | null;
}

interface AssistantMessage {
  id: string;
  sender: 'assistant' | 'user';
  topicLabel?: string;
  text: string;
  deepLinkUrl?: string | null;
  whatsappUrl?: string | null;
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
const EDGE_MARGIN = 12;
const EDGE_SPRING = { type: 'spring', stiffness: 420, damping: 32 } as const;
const DRAG_THRESHOLD_PX = 6;

function buildConciseHintLabel(question: string, category?: string): string {
  const q = question.trim();
  const lower = q.toLowerCase();
  if (lower.includes('sign in') || lower.includes('kyc')) return 'Login & KYC';
  if (lower.includes('sangam') || lower.includes('site visit')) return 'Map & Plots';
  if (lower.includes('pick n drop') || lower.includes('escrow') || lower.includes('handover otp'))
    return 'Pick N Drop OTP';
  if (lower.includes('print') || lower.includes('pdf')) return 'Print & Upload';
  if (lower.includes('trial') || lower.includes('pay-per') || lower.includes('default free'))
    return 'Plans & Trials';
  if (lower.includes('guide') || lower.includes('checklist')) return 'Role Guides';
  if (lower.includes('vehicle') || lower.includes('hire')) return 'Vehicle Hire';
  if (lower.includes('bulletin') || lower.includes('classified')) return 'Post Bulletin';
  if (lower.includes('table') || lower.includes('menu') || lower.includes('food'))
    return 'Food & Tables';
  if (lower.includes('turf') || lower.includes('hotel') || lower.includes('stay'))
    return 'Stays & Venues';

  // Fallback: take 2-3 clean meaningful words from category or question
  const cleaned = q
    .replace(/^(how do i|how does|how do|what is|what are|where can i|can i)\s+/i, '')
    .replace(/[?!.,;:()]/g, ' ')
    .trim();
  const words = cleaned
    .split(/\s+/)
    .filter((w) => w.length > 1 && !['the', 'and', 'for', 'with', 'work'].includes(w.toLowerCase()));
  if (words.length >= 2) {
    return words.slice(0, 3).join(' ');
  }
  if (category && category.trim()) {
    return category.trim().split(/\s+/).slice(0, 3).join(' ');
  }
  return q.slice(0, 22);
}

export const DETERMINISTIC_FAQ_TOPICS: AssistantFaqTopic[] = [
  {
    id: 'auth-google-email',
    category: 'Account & Onboarding',
    label: 'How do I sign in or complete Partner/Driver KYC?',
    shortHint: 'Login & KYC',
    keywords: [
      'login',
      'sign in',
      'signup',
      'google',
      'oauth',
      'email',
      'password',
      'onboarding',
      'kyc',
      'partner',
      'driver',
      'advertiser',
    ],
    response:
      'DD oodle uses fast Google OAuth PKCE and Email/Password authentication (no carrier SMS OTP wait). After signing in, complete the 2-step /onboarding setup or submit Business, Driver, or Advertiser KYC documents into our private kyc-documents vault.',
    deepLinkUrl: '/onboarding',
  },
  {
    id: 'map-filters-realestate',
    category: 'Explore & Real Estate',
    label: 'How do Map Filters, Sangam Land Units & Site Visits work?',
    shortHint: 'Map & Plots',
    keywords: [
      'map',
      'filter',
      'filters',
      'search',
      'locality',
      'polygon',
      'sangam',
      'sqft',
      'acre',
      'real estate',
      'plot',
      'site visit',
      '360',
      'panorama',
    ],
    response:
      'Filter /explore across 3 category levels and "Open Now". Zoom past level 16 on Real Estate listings to see drawn plot boundaries with area in Manipur Sangam, Sq.Ft, Acre, or m² (360° panoramas are optional). When a property owner approves your Site Visit request, their contact number unlocks live in real time.',
    deepLinkUrl: '/explore',
  },
  {
    id: 'pnd-escrow-otp',
    category: 'Pick N Drop & Fleet',
    label: 'How do Pick N Drop Escrow, 5 Fleet Tiers & Handover OTPs work?',
    shortHint: 'Pick N Drop OTP',
    keywords: [
      'pick n drop',
      'delivery',
      'courier',
      'ride',
      'lpg',
      'fleet',
      'rickshaw',
      'scooty',
      'bolero',
      'upi',
      'utr',
      'escrow',
      'otp',
      'pickup otp',
      'dropoff otp',
      'pod',
    ],
    response:
      'Lock Pickup (A) and Dropoff (B) in /explore?mode=pick_n_drop across 5 fleet tiers (Cycle Rickshaw, Scooty, E-Rickshaw, Mini Van, Pickup Truck) and submit your 12-digit UPI UTR. Your Pickup and Dropoff OTPs are private to you (cached offline in /profile#offline-otps)—drivers verify them at handover and upload a compressed <=250KB WebP POD photo (auto-purged after 48 hours).',
    deepLinkUrl: '/explore?mode=pick_n_drop',
  },
  {
    id: 'print-upload-how',
    category: 'Print & Digital',
    label: 'How do I upload and print PDF documents safely?',
    shortHint: 'Print & Upload',
    keywords: [
      'print',
      'upload',
      'pdf',
      'document',
      'documents',
      'xerox',
      'photocopy',
      'print pro',
      'binding',
      'lamination',
      '48h',
      'purge',
      'privacy',
    ],
    response:
      'Open any Print Pro shop or Official DD oodle print listing and tap "Upload & Order Print". Your PDF is stored in the private print-documents vault (accessible to the shop only via 5-minute signed links and automatically purged 48 hours after collection) and protected by your 6-digit Collection OTP.',
    deepLinkUrl: '/marketplace?tab=print',
  },
  {
    id: 'plans-trials-payper',
    category: 'Plans & Pay-Per',
    label: 'How do Default Free, Free Trials & Pay-Per Soft-Expiry work?',
    shortHint: 'Plans & Trials',
    keywords: [
      'plan',
      'subscription',
      'free',
      'trial',
      'pay per',
      'pay-per',
      'paid_until',
      'renew',
      'expire',
      'expiry',
      'bulletin',
      'quota',
    ],
    response:
      'Every merchant gets the Default Free Tier baseline, can activate a one-time free trial on eligible Pro plans, or can purchase Pay-Per passes for Real Estate plots, Marketplace products, or Bulletins. When paid_until passes, items soft-expire from public feeds without data loss and can be renewed in 1 tap from your workspace.',
    deepLinkUrl: '/workspace',
  },
];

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

function buildRouteContextualPrompts(pathname: string): AssistantFaqTopic[] {
  const p = (pathname || '/').toLowerCase();
  const extras: AssistantFaqTopic[] = [];

  if (p.startsWith('/explore') || p.startsWith('/listing')) {
    extras.push({
      id: 'ctx-explore-nearby',
      category: 'Current Page',
      label: 'How do I filter nearby places or view 360° plots on this map?',
      shortHint: 'Filter Map',
      keywords: ['explore', 'nearby', 'filter', 'plot'],
      response:
        'Use the top locality tree filter (Hub → Area → Sub-Locality) and category pills to narrow markers. Tap any Real Estate pin and zoom to 16+ to inspect Sangam/Sq.Ft plot boundaries and request a Site Visit.',
      deepLinkUrl: '/explore',
    });
  } else if (p.startsWith('/pick-n-drop')) {
    extras.push({
      id: 'ctx-pnd-booking',
      category: 'Current Page',
      label: 'How do I dispatch a Pick N Drop courier or ride?',
      shortHint: 'Book Courier',
      keywords: ['dispatch', 'courier', 'pickup', 'dropoff'],
      response:
        'Select your Pickup (A) and Dropoff (B) pins on the map, pick a vehicle tier, and pay via UPI UTR. Your private Pickup & Dropoff handover OTPs are generated immediately.',
      deepLinkUrl: '/pick-n-drop',
    });
  } else if (p.startsWith('/marketplace')) {
    extras.push({
      id: 'ctx-marketplace-order',
      category: 'Current Page',
      label: 'How do I order from local shops, kitchens, or print hubs?',
      shortHint: 'Order Local',
      keywords: ['shop', 'kitchen', 'order', 'basket'],
      response:
        'Browse verified local shops, restaurants, and print desks in Marketplace. Add items to your basket, choose self-pickup or Pick N Drop delivery, and track live order milestones.',
      deepLinkUrl: '/marketplace',
    });
  } else if (p.startsWith('/workspace') || p.startsWith('/admin')) {
    extras.push({
      id: 'ctx-workspace-listing',
      category: 'Current Page',
      label: 'How do I create or verify a multi-vertical listing?',
      shortHint: 'New Listing',
      keywords: ['create listing', 'wizard', 'verify'],
      response:
        'Tap "+ New Listing" in your Owner Workspace to launch the 3-step wizard: 1. Core & Location (with Precision Map & Plot Boundary editor), 2. Vertical Setup, and 3. Cropped WebP Media & Hours.',
      deepLinkUrl: '/workspace/owner',
    });
  }

  return extras;
}

function mapHelpbotRecordsToTopics(
  records: HelpbotFaqRecord[],
  allowedRoles: readonly RoleGuideId[],
  roleOrHat?: string | null,
  pathname = '/'
): AssistantFaqTopic[] {
  const roleTopics = getAssistantTopicsForAllowedRoles(allowedRoles, roleOrHat).map(
    (rt) => ({
      ...rt,
      shortHint: buildConciseHintLabel(rt.label, rt.category),
    })
  );
  const allowedRoleTitles = allowedRoles
    .map((id) => getRoleGuideById(id).shortTitle)
    .join(', ');
  const scopedGuideOverview: AssistantFaqTopic = {
    id: 'role-guides-overview',
    category: 'Interactive Guides',
    label:
      allowedRoles.length >= 8
        ? 'Interactive Role Guides & Checklists (All 8 Roles)'
        : allowedRoles.length > 1
          ? `Interactive Guides & Checklists (${allowedRoles.length} Active Roles)`
          : 'User Guide & Quick-Start Checklist',
    shortHint: allowedRoles.length > 1 ? 'Role Guides' : 'User Guide',
    keywords: ['guide', 'guides', 'help', 'tutorial', 'checklist', 'how to'],
    response: `Open /guides to explore step-by-step interactive checklists, workflows, and safety tips tailored to your account${
      allowedRoles.some((r) => r !== 'visitor') ? ` (${allowedRoleTitles})` : ''
    }.`,
    deepLinkUrl: '/guides',
  };

  const active = records.filter(
    (item) => item.is_active && item.question.trim() && item.answer.trim()
  );

  const dbTopics: AssistantFaqTopic[] = active.map((item) => {
    const cleanQ = sanitizeLegacyBrandCopy(item.question.trim());
    return {
      id: item.id,
      category: item.category,
      label: cleanQ,
      shortHint: buildConciseHintLabel(cleanQ, item.category),
      keywords: Array.isArray(item.keywords)
        ? item.keywords.map((kw) => kw.trim().toLowerCase()).filter(Boolean)
        : [],
      response: sanitizeLegacyBrandCopy(item.answer.trim()),
      deepLinkUrl: item.deep_link_url?.trim() || null,
    };
  });

  const routeTopics = buildRouteContextualPrompts(pathname);

  const seenLabels = new Set<string>();
  const combined: AssistantFaqTopic[] = [];

  for (const t of [
    ...routeTopics,
    scopedGuideOverview,
    ...DETERMINISTIC_FAQ_TOPICS,
    ...roleTopics,
    ...dbTopics,
  ]) {
    const key = t.label.trim().toLowerCase();
    if (!key || seenLabels.has(key)) continue;
    seenLabels.add(key);
    combined.push(t);
  }

  return combined;
}

function resolveDynamicReply(
  query: string,
  topics: AssistantFaqTopic[],
  appName: string
): {
  topicLabel?: string;
  text: string;
  deepLinkUrl?: string | null;
  matchedFaq: boolean;
} {
  const normalized = query.trim().toLowerCase();

  const exactTopic = topics.find(
    (t) =>
      t.label.toLowerCase() === normalized ||
      t.shortHint.toLowerCase() === normalized
  );
  if (exactTopic) {
    return {
      topicLabel: exactTopic.category || exactTopic.label,
      text: exactTopic.response,
      deepLinkUrl: exactTopic.deepLinkUrl,
      matchedFaq: true,
    };
  }

  if (
    normalized.includes('delete ') ||
    normalized.includes('approve my') ||
    normalized.includes('change my role') ||
    normalized.includes('reset database')
  ) {
    return {
      topicLabel: 'Read-Only Guardrail',
      text: `${appName} Assistant is a read-only help guide and never modifies database records or permissions directly. Please use Workspace or Contact Support for account actions.`,
      deepLinkUrl: '/contact',
      matchedFaq: true,
    };
  }

  const queryTokens = normalized
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2);

  let bestTopic: AssistantFaqTopic | null = null;
  let bestScore = 0;

  for (const topic of topics) {
    let score = 0;
    const questionLower = topic.label.toLowerCase();
    const answerLower = topic.response.toLowerCase();

    for (const kw of topic.keywords) {
      if (!kw) continue;
      if (normalized.includes(kw)) {
        score += kw.length * 3;
      } else if (
        queryTokens.some((tok) => kw.includes(tok) || tok.includes(kw))
      ) {
        score += 4;
      }
    }

    for (const token of queryTokens) {
      if (questionLower.includes(token)) {
        score += token.length * 2;
      }
      if (answerLower.includes(token)) {
        score += Math.min(token.length, 4);
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestTopic = topic;
    }
  }

  if (bestTopic && bestScore > 0) {
    return {
      topicLabel: bestTopic.category || bestTopic.label,
      text: bestTopic.response,
      deepLinkUrl: bestTopic.deepLinkUrl,
      matchedFaq: true,
    };
  }

  const sampleSuggestions = topics
    .slice(0, 3)
    .map((t) => `"${t.shortHint}"`)
    .join(', ');

  return {
    topicLabel: 'Local Knowledge Base',
    text: `I am your DD oodle Assistant. Tap one of the quick hints below—such as ${sampleSuggestions || 'Explore, Pick N Drop, or Payments'}—or reach our local support desk for assistance.`,
    deepLinkUrl: '/contact',
    matchedFaq: false,
  };
}

function detectExternalOverlayOpen(isSelfMobileModalLocked: boolean): boolean {
  if (typeof document === 'undefined') return false;
  const activeCount = getActiveModalLockCount();
  const externalLockCount = isSelfMobileModalLocked
    ? Math.max(0, activeCount - 1)
    : activeCount;
  if (externalLockCount > 0) return true;
  const externalDialogs = document.querySelectorAll(
    '[role="dialog"][aria-modal="true"]:not([data-testid="assistant-widget-panel"])'
  );
  return externalDialogs.length > 0;
}

function detectPndDrawerOpen(): boolean {
  if (typeof document === 'undefined') return false;
  return (
    document.documentElement.getAttribute('data-pnd-drawer-open') === 'true'
  );
}

/**
 * Dynamically measures top safe clearance (sticky header + announcement bar + workspace switcher + 12px)
 * and bottom safe clearance (mobile bottom nav + 12px) so the launcher never collides with chrome.
 */
function computeLauncherBounds() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      viewportW: 1280,
      viewportH: 720,
      leftX: EDGE_MARGIN,
      rightX: 1280 - LAUNCHER_SIZE - EDGE_MARGIN,
      topY: 84,
      bottomY: 720 - 24 - LAUNCHER_SIZE,
      bottomClearance: 24,
      topClearance: 84,
    };
  }

  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;

  const rawHeaderVar = getComputedStyle(document.documentElement)
    .getPropertyValue('--app-header-height')
    .trim();
  const parsedHeader = Number.parseFloat(rawHeaderVar);
  let maxTopChromeBottom =
    Number.isFinite(parsedHeader) && parsedHeader > 0 ? parsedHeader : 56;

  // Measure live sticky top chrome (header, announcement bar, workspace route header bar)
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

  // Measure live mobile bottom navigation bar
  let bottomNavHeight = viewportW < 768 ? 68 : 12;
  const bottomNavEl = document.querySelector(
    '.nav-bottom-responsive, [data-testid="bottom-nav"]'
  );
  if (bottomNavEl) {
    const rect = bottomNavEl.getBoundingClientRect();
    if (rect.height > 0 && rect.top >= viewportH - 140) {
      bottomNavHeight = Math.max(bottomNavHeight, viewportH - rect.top);
    }
  }

  // Measure live left vertical navigation rail in landscape (< 1024px)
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

  const topClearance = Math.round(maxTopChromeBottom + 12);
  const bottomClearance = Math.round(bottomNavHeight + 12);

  const topY = Math.max(68, topClearance);
  const bottomY = Math.max(topY, viewportH - bottomClearance - LAUNCHER_SIZE);

  return {
    viewportW,
    viewportH,
    leftX: leftClearance,
    rightX: Math.max(leftClearance, viewportW - LAUNCHER_SIZE - EDGE_MARGIN),
    topY,
    bottomY,
    bottomClearance,
    topClearance,
  };
}

function dockStateToCoords(state: PersistedDockState): { x: number; y: number } {
  const b = computeLauncherBounds();
  const clampedRatio = Math.min(1, Math.max(0, Number.isFinite(state.yRatio) ? state.yRatio : 1));
  const span = Math.max(0, b.bottomY - b.topY);
  return {
    x: state.edge === 'left' ? b.leftX : b.rightX,
    y: Math.round(b.topY + clampedRatio * span),
  };
}

function resolveNearestHorizontalEdgeDock(x: number, y: number): PersistedDockState {
  const b = computeLauncherBounds();
  const cx = x + LAUNCHER_SIZE / 2;
  const edge: DockSide = cx < b.viewportW / 2 ? 'left' : 'right';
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
          supabase.rpc('get_user_operational_hats', { p_user_id: userId }),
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

  const allowedRoles = useMemo(
    () =>
      getAllowedGuideRoles({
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

  const activeRoleGuide = useMemo(() => {
    const requested = resolveRoleGuideId(authRole || realRole || 'visitor');
    const safeId = allowedRoles.includes(requested)
      ? requested
      : allowedRoles.find((r) => r !== 'visitor') || 'visitor';
    return getRoleGuideById(safeId);
  }, [authRole, realRole, allowedRoles]);

  const appName = identity.app_name?.trim() || 'DD oodle';
  const shortName = identity.short_name?.trim() || 'DD oodle';
  const companyWhatsApp =
    supportWhatsApp?.trim() ||
    office.whatsapp?.trim() ||
    office.phone?.trim() ||
    '';

  const mounted = useHydrated();
  const [isOpen, setIsOpen] = useState(false);
  const [isOverlayOpen, setIsOverlayOpen] = useState(false);
  const [isPndDrawerOpen, setIsPndDrawerOpen] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [history, setHistory] = useState<AssistantMessage[]>([]);
  const [isPopularTopicsExpanded, setIsPopularTopicsExpanded] = useState(false);
  const counterRef = useRef(1);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  // v31a: nearest horizontal edge-snapping draggable launcher with safe Y ratio
  const [dockState, setDockState] = useState<PersistedDockState>(DEFAULT_DOCK_STATE);
  const dockStateRef = useRef<PersistedDockState>(DEFAULT_DOCK_STATE);
  const launcherX = useMotionValue(0);
  const launcherY = useMotionValue(0);
  const launcherPosRef = useRef<{ x: number; y: number }>({ x: 12, y: 500 });
  const [isLauncherReady, setIsLauncherReady] = useState(false);
  const [isDraggingLauncher, setIsDraggingLauncher] = useState(false);
  const dragMovedRef = useRef(false);
  const dockSide: DockSide = dockState.edge;

  const [panelPos, setPanelPos] = useState<{ x: number; y: number }>({
    x: 12,
    y: 72,
  });
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(false);

  // Ref-counted useModalLock when HelpBot opens as a mobile bottom drawer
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

    const panelW = Math.min(bounds.viewportW - margin * 2, 380);
    const panelH = Math.min(bounds.viewportH - topSafe - bottomSafe, 520);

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

    const syncViewportMode = () => {
      const nextIsMobile = window.innerWidth < 768;
      setIsMobileViewport(nextIsMobile);
      if (nextIsMobile && isOpen) {
        window.requestAnimationFrame(scrollMessagesToBottom);
      }
    };

    syncViewportMode();
    window.addEventListener('resize', syncViewportMode);
    return () => {
      window.removeEventListener('resize', syncViewportMode);
    };
  }, [mounted, isOpen, scrollMessagesToBottom]);

  const snapLauncherTo = useCallback(
    (target: PersistedDockState, withSpring: boolean) => {
      const pos = dockStateToCoords(target);
      launcherPosRef.current = pos;
      if (withSpring) {
        void animate(launcherX, pos.x, EDGE_SPRING);
        void animate(launcherY, pos.y, EDGE_SPRING);
      } else {
        launcherX.set(pos.x);
        launcherY.set(pos.y);
      }
    },
    [launcherX, launcherY]
  );

  useEffect(() => {
    if (!mounted || typeof window === 'undefined') return;

    const initial = readPersistedDockState();
    dockStateRef.current = initial;
    setDockState(initial);
    snapLauncherTo(initial, false);
    setIsLauncherReady(true);
    setPanelPos((prev) => {
      const clamped = clampPanelPosition(prev.x, prev.y);
      return { x: clamped.x, y: clamped.y };
    });

    const handleViewportChange = () => {
      snapLauncherTo(dockStateRef.current, true);
      setPanelPos((prev) => {
        const clamped = clampPanelPosition(prev.x, prev.y);
        return { x: clamped.x, y: clamped.y };
      });
    };

    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', handleViewportChange);
    return () => {
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('orientationchange', handleViewportChange);
    };
  }, [mounted, clampPanelPosition, pathname, snapLauncherTo]);

  // Automatically detect any external open Drawer or Modal and hide AssistantWidget
  const isMobileDrawerLockedRef = useRef(isMobileDrawerLocked);
  useEffect(() => {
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
      setIsPndDrawerOpen(detectPndDrawerOpen());
      if (next) {
        setIsOpen(false);
      }
    };

    syncOverlay();
    window.addEventListener(OVERLAY_STATE_EVENT, syncOverlay);

    const observer = new MutationObserver(syncOverlay);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-modal-open', 'data-pnd-drawer-open', 'style'],
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-modal', 'role'],
    });

    return () => {
      window.removeEventListener(OVERLAY_STATE_EVENT, syncOverlay);
      observer.disconnect();
    };
  }, [mounted]);

  const handleOpenPanel = useCallback(() => {
    if (typeof window === 'undefined') {
      setIsOpen(true);
      return;
    }
    const bounds = computeLauncherBounds();
    const margin = EDGE_MARGIN;
    const panelW = Math.min(bounds.viewportW - margin * 2, 380);
    const panelH = Math.min(
      bounds.viewportH - bounds.topClearance - (bounds.bottomClearance + 4),
      500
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
    const next = resolveNearestHorizontalEdgeDock(
      launcherX.get(),
      launcherY.get()
    );
    dockStateRef.current = next;
    setDockState(next);
    savePersistedDockState(next);
    snapLauncherTo(next, true);
  };

  const handleLauncherClick = () => {
    if (dragMovedRef.current) return;
    handleOpenPanel();
  };

  const activeTopics = useMemo(
    () =>
      mapHelpbotRecordsToTopics(
        helpbotFaqs,
        allowedRoles,
        activeRoleGuide.id,
        pathname || '/'
      ),
    [helpbotFaqs, allowedRoles, activeRoleGuide.id, pathname]
  );

  const welcomeMessage = useMemo<AssistantMessage>(
    () => ({
      id: 'welcome-0',
      sender: 'assistant',
      topicLabel: `${shortName} Assistant • ${activeRoleGuide.shortTitle} Guide`,
      text:
        allowedRoles.length >= 8
          ? `Hello! I am your ${shortName} Assistant (tailored for ${activeRoleGuide.shortTitle}). Tap any quick hint below, ask about Explore, Pick N Drop, Vehicle Bookings, Escrow OTPs, or open the full 8-Role Interactive Guides.`
          : `Hello! I am your ${shortName} Assistant (tailored for ${activeRoleGuide.shortTitle}). Tap any quick hint below, ask about Explore, Pick N Drop, Vehicle Bookings, or open your Interactive Guide.`,
      deepLinkUrl: `/guides?role=${encodeURIComponent(activeRoleGuide.id)}`,
      timestamp: 'Just now',
    }),
    [shortName, activeRoleGuide.id, activeRoleGuide.shortTitle, allowedRoles.length]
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

    const resolved = resolveDynamicReply(trimmed, activeTopics, appName);
    const nextMessages: AssistantMessage[] = [userMessage];

    if (!isCustomMessage) {
      nextMessages.push({
        id: `bot-${seq}`,
        sender: 'assistant',
        topicLabel: resolved.topicLabel,
        text: resolved.text,
        deepLinkUrl: resolved.deepLinkUrl,
        timestamp: 'Now',
      });
    } else {
      if (resolved.matchedFaq) {
        nextMessages.push({
          id: `bot-faq-${seq}`,
          sender: 'assistant',
          topicLabel: resolved.topicLabel,
          text: resolved.text,
          deepLinkUrl: resolved.deepLinkUrl,
          timestamp: 'Now',
        });
      }

      const userLabel =
        fullName?.trim() ||
        user?.phone?.trim() ||
        user?.email?.trim() ||
        'Guest';
      const waUrl = buildContextualWhatsAppUrl(companyWhatsApp, {
        type: 'chatbot_support',
        hub: activeHub?.name || 'Default Hub',
        path: pathname || '/',
        userName: userLabel,
        userText: trimmed,
      });

      nextMessages.push({
        id: `bot-wa-${seq}`,
        sender: 'assistant',
        topicLabel: 'WhatsApp Support Handoff',
        text: resolved.matchedFaq
          ? `Need direct help from our ${activeHub?.name || 'local'} team? Continue this message on ${shortName} WhatsApp support with your page context prefilled.`
          : `We've prepared your message for ${shortName} WhatsApp support (${activeHub?.name || 'Local Desk'}) with your current page context. Tap below if WhatsApp didn't open automatically.`,
        whatsappUrl: waUrl,
        timestamp: 'Now',
      });

      try {
        window.open(waUrl, '_blank', 'noopener,noreferrer');
      } catch {
        // Fallback card in thread remains directly clickable
      }
    }

    setHistory((prev) => [...prev, ...nextMessages]);
    setInputValue('');
    setIsPopularTopicsExpanded(false);

    setTimeout(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop =
          scrollContainerRef.current.scrollHeight;
      }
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

  const isLauncherHidden = isOverlayOpen || (!isOpen && isPndDrawerOpen);

  const portalContent = (
    <div
      data-testid="assistant-widget-root"
      aria-hidden={isLauncherHidden}
      className={`ddoodle-assistant-root pointer-events-none fixed inset-0 overflow-hidden transition-opacity duration-200 ${
        isOpen ? 'z-[85]' : 'z-[55]'
      } ${isLauncherHidden ? 'opacity-0' : 'opacity-100'}`}
    >
      <AnimatePresence mode="wait">
        {!isOpen ? (
          isLauncherReady && (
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
              className={`fixed left-0 top-0 select-none ${
                isLauncherHidden ? 'pointer-events-none' : 'pointer-events-auto'
              } ${isDraggingLauncher ? 'cursor-grabbing' : 'cursor-grab'}`}
            >
              <button
                type="button"
                onClick={handleLauncherClick}
                aria-label={`Open ${shortName} Assistant (drag to move)`}
                title={`Open ${shortName} Assistant · drag to snap left or right edge`}
                data-testid="assistant-docked-tab"
                className="relative group flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-2xl bg-theme-primary text-theme-primary-foreground shadow-lg shadow-theme-primary/25 ring-2 ring-white/25 dark:ring-slate-900/60 backdrop-blur-md select-none transition-transform hover:scale-105 active:scale-95"
              >
                <BotMessageSquare className="h-5 w-5 text-theme-primary-foreground drop-shadow-sm pointer-events-none" />
                <span className="pointer-events-none absolute top-1.5 right-1.5 flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400 ring-1 ring-white/60 dark:ring-slate-900" />
                </span>
              </button>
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
                onClick={() => setIsOpen(false)}
                className="pointer-events-auto fixed inset-0 bg-slate-950/50 backdrop-blur-[2px] z-[84]"
              />
            )}

            <motion.div
              key="assistant-panel"
              drag={!isMobileViewport}
              dragControls={panelDragControls}
              dragListener={false}
              dragMomentum={false}
              onDragEnd={handlePanelDragEnd}
              initial={
                isMobileViewport
                  ? { opacity: 0, y: 40 }
                  : { opacity: 0, scale: 0.96, y: 8 }
              }
              animate={
                isMobileViewport
                  ? { opacity: 1, y: 0 }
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
                  ? undefined
                  : {
                      left: panelPos.x,
                      top: panelPos.y,
                      height: 'min(520px, calc(100dvh - 5.5rem))',
                      maxHeight: 'calc(100dvh - 5.5rem)',
                      transformOrigin:
                        dockSide === 'left' ? 'bottom left' : 'bottom right',
                    }
              }
              role="dialog"
              aria-modal={isMobileViewport ? 'true' : 'false'}
              aria-label={`${shortName} Assistant`}
              data-testid="assistant-widget-panel"
              className={`pointer-events-auto fixed shadow-2xl bg-white dark:bg-slate-900 flex flex-col z-[85] ${
                isMobileViewport
                  ? 'inset-x-0 bottom-0 w-full max-w-full max-h-[82dvh] h-[78dvh] overflow-hidden rounded-t-3xl border-t border-slate-200 dark:border-slate-800'
                  : 'w-[min(380px,calc(100vw-24px))] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800'
              }`}
            >
              {/* Drag / Drawer Handle Bar */}
              {isMobileViewport ? (
                <div className="w-full pt-2 pb-1 bg-theme-primary flex items-center justify-center shrink-0 select-none">
                  <div className="w-10 h-1 rounded-full bg-white/40" />
                </div>
              ) : (
                <div
                  onPointerDown={(e) => panelDragControls.start(e)}
                  className="w-full h-6 cursor-grab active:cursor-grabbing bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center shrink-0 border-b border-slate-200 dark:border-slate-800 select-none touch-none hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                  title="Drag assistant window"
                >
                  <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
                </div>
              )}

              {/* Header Bar */}
              <div className="flex items-center justify-between gap-2 bg-theme-primary px-3.5 py-2.5 text-theme-primary-foreground select-none shrink-0 shadow-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/20">
                    <BotMessageSquare className="h-4 w-4 text-theme-primary-foreground" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-bold tracking-tight truncate block leading-tight">
                      {shortName} Assistant
                    </span>
                    <span className="text-[10px] opacity-85 block leading-none">
                      Your Daily Discovery Guide
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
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
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    title={`Close ${shortName} Assistant`}
                    aria-label={`Close ${shortName} Assistant`}
                    data-testid="assistant-widget-close-btn"
                    className="inline-flex min-h-[44px] min-w-[44px] -my-2 -mr-1.5 items-center justify-center rounded-lg opacity-85 hover:opacity-100 hover:bg-white/20 transition cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Security / Knowledge Banner */}
              <div className="flex items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-1.5 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="truncate">
                  Local knowledge base &amp; FAQs — instant &amp; offline ready.
                </span>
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
                        className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-xs space-y-2 break-words ${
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
                        {msg.sender === 'assistant' && msg.whatsappUrl && (
                          <div className="pt-1">
                            <a
                              href={msg.whatsappUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-testid="assistant-whatsapp-handoff-link"
                              className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-[11px] font-bold text-white shadow-xs transition-colors hover:bg-emerald-700"
                            >
                              <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                              <span>Open in WhatsApp →</span>
                            </a>
                          </div>
                        )}
                        {msg.sender === 'assistant' && safeUrl && (
                          <div className="pt-0.5">
                            {isInternal ? (
                              <Link
                                href={safeUrl}
                                onClick={() => setIsOpen(false)}
                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-theme-primary/10 border border-theme-primary/30 text-[11px] font-bold text-theme-primary hover:bg-theme-primary hover:text-theme-primary-foreground transition-colors"
                              >
                                <span>Open Page</span>
                                <ArrowUpRight className="h-3 w-3" />
                              </Link>
                            ) : (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-theme-primary/10 border border-theme-primary/30 text-[11px] font-bold text-theme-primary hover:bg-theme-primary hover:text-theme-primary-foreground transition-colors"
                              >
                                <span>Open Link</span>
                                <ArrowUpRight className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* EMPTY STATE DISCOVERY:
                    - Mobile: Collapsible "Popular Topics" accordion
                    - Desktop: Crisp 2-column Quick Hints grid */}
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
                            <span>Popular Topics ({activeTopics.length})</span>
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
                          <span>Quick Hints</span>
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
                              className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 text-left transition hover:border-theme-primary hover:bg-theme-primary/5 cursor-pointer group"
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

              {/* Single-Row Horizontally Scrollable Quick Hints Chip Rail directly above composer */}
              <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-2 shrink-0 w-full max-w-full overflow-hidden">
                <div
                  data-testid="assistant-widget-topic-chips"
                  style={{ overscrollBehavior: 'contain' }}
                  onWheel={(e) => e.stopPropagation()}
                  onTouchMove={(e) => e.stopPropagation()}
                  className="flex flex-nowrap items-center gap-1.5 overflow-x-auto overflow-y-hidden px-3.5 pb-0.5 no-scrollbar"
                >
                  {activeTopics.map((topic) => (
                    <button
                      key={topic.id}
                      type="button"
                      title={topic.label}
                      data-testid={`assistant-topic-chip-${topic.id}`}
                      onClick={() => appendInteraction(topic.label, false)}
                      className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition hover:border-theme-primary hover:text-theme-primary hover:bg-theme-primary/5 cursor-pointer"
                    >
                      <Sparkles className="h-2.5 w-2.5 text-theme-primary shrink-0" />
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
                className="flex items-center gap-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shrink-0 w-full max-w-full"
              >
                <input
                  type="text"
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onFocus={() => {
                    window.setTimeout(scrollMessagesToBottom, 60);
                  }}
                  placeholder="Type a question to send to WhatsApp support..."
                  aria-label={`Ask ${shortName} Assistant or message WhatsApp support`}
                  data-testid="assistant-widget-input"
                  className="min-h-[44px] h-11 flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-theme-primary"
                />
                <button
                  type="submit"
                  disabled={!inputValue.trim()}
                  aria-label="Send to WhatsApp support"
                  data-testid="assistant-widget-send-btn"
                  className="inline-flex min-h-[44px] min-w-[44px] h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-theme-primary text-theme-primary-foreground transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer shadow-xs"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );

  return createPortal(portalContent, document.body);
}

export default AssistantWidget;
