'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  Gift,
  Info,
  Megaphone,
  Sparkles,
  X,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import type {
  AppAnnouncementRecord,
  AppAnnouncementType,
} from '@/lib/config/types';
import { matchTargetScope } from '@/lib/targeting/matchTargetScope';
import { useActiveTargetContext } from '@/lib/targeting/useActiveTargetContext';

const DISMISSED_STORAGE_KEY = 'printswift_dismissed_announcements_v1';
const ROTATE_INTERVAL_MS = 6000;

function isSafeUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return (
    trimmed.startsWith('/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

function isAnnouncementLive(item: AppAnnouncementRecord, nowMs: number): boolean {
  if (!item.is_active || !item.message.trim()) return false;
  if (nowMs === 0) {
    if (item.starts_at || item.expires_at) return false;
    return true;
  }
  if (item.starts_at) {
    const startMs = Date.parse(item.starts_at);
    if (!Number.isNaN(startMs) && startMs > nowMs) return false;
  }
  if (item.expires_at) {
    const endMs = Date.parse(item.expires_at);
    if (!Number.isNaN(endMs) && endMs <= nowMs) return false;
  }
  return true;
}

const TYPE_STYLES: Record<
  AppAnnouncementType,
  {
    wrapper: string;
    badge: string;
    promoBtn: string;
    ctaLink: string;
    icon: typeof Sparkles;
  }
> = {
  festive: {
    wrapper:
      'bg-gradient-to-r from-amber-50 via-amber-100/90 to-orange-50 text-amber-950 border-b border-amber-300/70 dark:from-amber-950/85 dark:via-amber-900/75 dark:to-orange-950/85 dark:text-amber-50 dark:border-amber-700/60',
    badge:
      'bg-amber-500/20 text-amber-900 border border-amber-500/35 dark:bg-amber-400/20 dark:text-amber-200 dark:border-amber-400/35',
    promoBtn:
      'bg-amber-900/10 hover:bg-amber-900/20 text-amber-950 border border-amber-700/30 dark:bg-amber-300/15 dark:hover:bg-amber-300/25 dark:text-amber-100 dark:border-amber-300/35',
    ctaLink:
      'text-amber-900 hover:text-amber-700 dark:text-amber-200 dark:hover:text-white underline underline-offset-2',
    icon: Sparkles,
  },
  offer: {
    wrapper:
      'bg-[color-mix(in_srgb,hsl(var(--color-primary))_12%,white)] text-slate-900 border-b border-[color-mix(in_srgb,hsl(var(--color-primary))_26%,transparent)] dark:bg-[color-mix(in_srgb,hsl(var(--color-primary))_22%,#020617)] dark:text-slate-50 dark:border-[color-mix(in_srgb,hsl(var(--color-primary))_38%,transparent)]',
    badge:
      'bg-theme-primary text-theme-primary-foreground border border-transparent',
    promoBtn:
      'bg-white/80 hover:bg-white text-slate-900 border border-[color-mix(in_srgb,hsl(var(--color-primary))_35%,transparent)] dark:bg-slate-900/75 dark:hover:bg-slate-900 dark:text-white dark:border-white/20',
    ctaLink:
      'text-theme-primary hover:opacity-85 dark:text-sky-300 dark:hover:text-white underline underline-offset-2',
    icon: Gift,
  },
  alert: {
    wrapper:
      'bg-rose-50 text-rose-950 border-b border-rose-200 dark:bg-rose-950/90 dark:text-rose-50 dark:border-rose-800/70',
    badge:
      'bg-rose-600 text-white border border-rose-700/40',
    promoBtn:
      'bg-rose-900/10 hover:bg-rose-900/20 text-rose-950 border border-rose-400/40 dark:bg-rose-400/15 dark:hover:bg-rose-400/25 dark:text-rose-100 dark:border-rose-400/35',
    ctaLink:
      'text-rose-800 hover:text-rose-950 dark:text-rose-200 dark:hover:text-white underline underline-offset-2',
    icon: AlertTriangle,
  },
  announcement: {
    wrapper:
      'bg-slate-100 text-slate-900 border-b border-slate-200/90 dark:bg-slate-900 dark:text-slate-100 dark:border-slate-800',
    badge:
      'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border border-transparent',
    promoBtn:
      'bg-white hover:bg-slate-50 text-slate-900 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100 dark:border-slate-700',
    ctaLink:
      'text-sky-700 hover:text-sky-900 dark:text-sky-300 dark:hover:text-white underline underline-offset-2',
    icon: Megaphone,
  },
  info: {
    wrapper:
      'bg-slate-100 text-slate-900 border-b border-slate-200/90 dark:bg-slate-900 dark:text-slate-100 dark:border-slate-800',
    badge:
      'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200 border border-slate-300/70 dark:border-slate-700',
    promoBtn:
      'bg-white hover:bg-slate-50 text-slate-900 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100 dark:border-slate-700',
    ctaLink:
      'text-sky-700 hover:text-sky-900 dark:text-sky-300 dark:hover:text-white underline underline-offset-2',
    icon: Info,
  },
};

export function GlobalAnnouncementBar() {
  const { announcements, identity } = useAppConfig();
  const activeTargetContext = useActiveTargetContext();
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [nowMs, setNowMs] = useState<number>(0);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLSpanElement | null>(null);

  // Hydrate dismissed IDs from sessionStorage safely on mount & keep schedule clock fresh
  useEffect(() => {
    queueMicrotask(() => {
      setNowMs(Date.now());
      try {
        const raw = window.sessionStorage.getItem(DISMISSED_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            setDismissedIds(parsed.filter((v): v is string => typeof v === 'string'));
          }
        }
      } catch {
        // Ignore sessionStorage restrictions
      }
    });
    const clockTimer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(clockTimer);
  }, []);

  // Build ordered list of visible announcements (strictly filtered by v30b targeting scope)
  const visibleAnnouncements = useMemo<AppAnnouncementRecord[]>(() => {
    const dismissedSet = new Set(dismissedIds);
    const live = announcements.filter(
      (item) =>
        !dismissedSet.has(item.id) &&
        isAnnouncementLive(item, nowMs) &&
        matchTargetScope(item, activeTargetContext)
    );

    if (live.length > 0) return live;

    // Fallback to legacy identity.announcement_bar ONLY if explicitly enabled by Super-Admin
    const legacy = identity.announcement_bar;
    if (legacy.enabled && legacy.text.trim()) {
      const legacyId = `legacy::${legacy.variant}::${legacy.text.trim()}`;
      if (!dismissedSet.has(legacyId)) {
        const mappedType: AppAnnouncementType =
          legacy.variant === 'urgent'
            ? 'alert'
            : legacy.variant === 'warning'
              ? 'festive'
              : legacy.variant === 'success'
                ? 'offer'
                : 'info';
        return [
          {
            id: legacyId,
            type: mappedType,
            badge_label: null,
            message: legacy.text.trim(),
            promo_code: null,
            cta_label: legacy.link_url.trim() ? 'View' : null,
            cta_url: legacy.link_url.trim() || null,
            starts_at: null,
            expires_at: null,
            priority: 0,
            is_dismissible: true,
            is_active: true,
          },
        ];
      }
    }

    return [];
  }, [announcements, identity.announcement_bar, dismissedIds, nowMs, activeTargetContext]);

  const visibleCount = visibleAnnouncements.length;
  const current =
    visibleCount > 0 ? visibleAnnouncements[activeIndex % visibleCount] : null;
  const currentMessage = current?.message.trim() || '';

  useEffect(() => {
    if (visibleCount <= 1 || isPaused) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % visibleCount);
    }, ROTATE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [visibleCount, isPaused]);

  // Measure whether current announcement message overflows the available viewport width
  useEffect(() => {
    if (!currentMessage) return;
    const checkOverflow = () => {
      const viewportEl = viewportRef.current;
      const measureEl = measureRef.current;
      if (!viewportEl || !measureEl) return;
      const textWidth = measureEl.scrollWidth;
      const availableWidth = viewportEl.clientWidth;
      setIsOverflowing(textWidth > availableWidth + 2);
    };

    checkOverflow();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(checkOverflow);
    if (viewportRef.current) observer.observe(viewportRef.current);
    if (measureRef.current) observer.observe(measureRef.current);
    return () => observer.disconnect();
  }, [currentMessage, current?.id]);

  if (visibleCount === 0 || !current) {
    return null;
  }

  const style = TYPE_STYLES[current.type] ?? TYPE_STYLES.info;
  const Icon = style.icon;
  const hasCta = Boolean(current.cta_label?.trim() && isSafeUrl(current.cta_url));
  const ctaUrl = (current.cta_url ?? '').trim();
  const isInternalCta = hasCta && ctaUrl.startsWith('/');
  const promoCode = current.promo_code?.trim().toUpperCase() || '';
  const marqueeDurationSec = Math.max(12, Math.min(36, Math.round(currentMessage.length * 0.22)));

  const handleCopyPromo = async () => {
    if (!promoCode) return;
    try {
      await navigator.clipboard.writeText(promoCode);
      setCopiedId(current.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === current.id ? null : prev));
      }, 2000);
    } catch {
      // Fallback for restricted clipboard contexts
      setCopiedId(current.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === current.id ? null : prev));
      }, 2000);
    }
  };

  const handleDismiss = () => {
    const next = Array.from(new Set([...dismissedIds, current.id]));
    setDismissedIds(next);
    setActiveIndex(0);
    try {
      window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  };

  const ctaNode = hasCta ? (
    isInternalCta ? (
      <Link
        href={ctaUrl}
        className={`inline-flex shrink-0 items-center gap-0.5 font-bold whitespace-nowrap ${style.ctaLink}`}
      >
        <span>{current.cta_label?.trim()}</span>
        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
      </Link>
    ) : (
      <a
        href={ctaUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={`inline-flex shrink-0 items-center gap-0.5 font-bold whitespace-nowrap ${style.ctaLink}`}
      >
        <span>{current.cta_label?.trim()}</span>
        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
      </a>
    )
  ) : null;

  // v27b: FIXED height on every slide (no layout jump):
  //  • mobile (< sm): 2 rows — Row 1 full-width marquee; Row 2 badge · promo · CTA … ×
  //  • desktop (sm+): 1 row — badge · marquee · promo · CTA · n/N · ×
  //  Row-2 groups use `sm:contents` + `sm:order-*` so the same nodes join the single desktop row.
  return (
    <div
      role="status"
      data-testid="global-announcement-bar"
      data-marquee-paused={isPaused ? 'true' : 'false'}
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onTouchStart={() => setIsPaused(true)}
      onTouchEnd={() => setIsPaused(false)}
      className={`relative w-full shrink-0 h-[64px] sm:h-[42px] overflow-hidden px-2.5 sm:px-3.5 text-xs font-medium transition-colors duration-200 ${style.wrapper}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={current.id}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: 'easeInOut' }}
          className="mx-auto grid h-full w-full max-w-[1600px] grid-rows-[30px_30px] items-center gap-0 overflow-hidden py-0.5 sm:flex sm:items-center sm:gap-2 sm:py-0"
        >
          {/* Row 1 (mobile) / centre (desktop): marquee */}
          <div
            ref={viewportRef}
            data-testid="announcement-marquee-viewport"
            className={`relative min-w-0 w-full overflow-hidden flex items-center h-full sm:order-2 sm:flex-1 ${
              isOverflowing ? 'justify-start' : 'justify-center'
            }`}
          >
            {/* Hidden single-line measurement span */}
            <span
              ref={measureRef}
              aria-hidden="true"
              className="pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap leading-tight"
            >
              {currentMessage}
            </span>

            {isOverflowing ? (
              <div
                data-testid="announcement-signboard-marquee"
                style={
                  {
                    '--dd-marquee-duration': `${marqueeDurationSec}s`,
                  } as React.CSSProperties
                }
                className="dd-signboard-marquee-track leading-tight"
              >
                <span className="inline-block pr-10">{currentMessage}</span>
                <span aria-hidden="true" className="inline-block pr-10">
                  {currentMessage}
                </span>
              </div>
            ) : (
              <p className="whitespace-nowrap leading-tight">{currentMessage}</p>
            )}
          </div>

          {/* Row 2 (mobile) — utility row; dissolves into the desktop row via sm:contents */}
          <div
            data-testid="announcement-utility-row"
            className="flex h-full min-w-0 items-center gap-2 sm:contents"
          >
            <span className="inline-flex shrink-0 items-center gap-1 sm:order-1">
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {current.badge_label?.trim() && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide uppercase leading-none ${style.badge}`}
                >
                  {current.badge_label.trim()}
                </span>
              )}
            </span>

            {(promoCode || ctaNode) && (
              <span className="inline-flex min-w-0 items-center gap-2 sm:order-3 sm:shrink-0">
                {promoCode && (
                  <button
                    type="button"
                    onClick={() => void handleCopyPromo()}
                    aria-label={`Copy promo code ${promoCode}`}
                    className={`inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 font-mono text-[10px] font-bold tracking-wider uppercase transition ${style.promoBtn}`}
                  >
                    {copiedId === current.id ? (
                      <>
                        <Check className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <span>{promoCode}</span>
                        <Copy className="h-2.5 w-2.5 opacity-75" aria-hidden="true" />
                      </>
                    )}
                  </button>
                )}
                {ctaNode}
              </span>
            )}

            <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 sm:order-4 sm:ml-0">
              {visibleCount > 1 && (
                <span className="text-[10px] font-semibold opacity-65 tabular-nums">
                  {(activeIndex % visibleCount) + 1}/{visibleCount}
                </span>
              )}
              {current.is_dismissible && (
                <button
                  type="button"
                  onClick={handleDismiss}
                  aria-label="Dismiss announcement"
                  className="inline-flex h-11 w-9 -my-2 items-center justify-center rounded-md opacity-70 transition hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </span>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
