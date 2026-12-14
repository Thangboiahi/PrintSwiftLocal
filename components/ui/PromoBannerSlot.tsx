'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Megaphone,
  Sparkles,
  X,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import type {
  AppBannerPlacement,
  AppBannerRecord,
  AppBannerThemeStyle,
} from '@/lib/config/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  matchTargetScope,
  normalizeTargetScope,
  type TargetMatchContext,
} from '@/lib/targeting/matchTargetScope';
import { useActiveTargetContext } from '@/lib/targeting/useActiveTargetContext';
import { useHydrated } from '@/hooks/useHydrated';

export interface PromoBannerSlotProps {
  placement?: AppBannerPlacement | 'any';
  compact?: boolean;
  className?: string;
  /** Optional explicit page/entity context (hubId, categoryIds, listingId, productIds) merged with route context */
  targetContext?: Partial<TargetMatchContext>;
  /** When true, only renders banners explicitly targeted to categories, listings, or products */
  requireScopedTarget?: boolean;
  /** When true the slot renders nothing (e.g. /explore while a listing is selected or the map is fullscreen) */
  hidden?: boolean;
}

const IMPRESSION_SESSION_PREFIX = 'printswift_banner_imp_';
const AUTO_ADVANCE_MS = 7000;

function isSafeTargetUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return (
    trimmed.startsWith('/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

function isBannerLive(banner: AppBannerRecord, nowMs: number): boolean {
  if (!banner.is_active || !banner.title.trim()) return false;
  if (nowMs === 0) {
    if (banner.starts_at || banner.expires_at) return false;
    return true;
  }
  if (banner.starts_at) {
    const startMs = Date.parse(banner.starts_at);
    if (!Number.isNaN(startMs) && startMs > nowMs) return false;
  }
  if (banner.expires_at) {
    const endMs = Date.parse(banner.expires_at);
    if (!Number.isNaN(endMs) && endMs <= nowMs) return false;
  }
  return true;
}

const DISMISSED_SESSION_KEY = 'printswift_banner_dismissed_v1';
/** Broadcast so sibling slots (e.g. the 3 explore_top mounts) hide a dismissed banner immediately. */
const DISMISSED_EVENT = 'printswift:banner-dismissed';

function dismissKey(placement: string, bannerId: string): string {
  return `${placement}::${bannerId}`;
}

function readDismissedKeys(): string[] {
  try {
    const raw = window.sessionStorage.getItem(DISMISSED_SESSION_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** Re-reads + merges before writing so concurrent slot instances never clobber each other. */
function persistDismissedKey(key: string): string[] {
  const merged = Array.from(new Set([...readDismissedKeys(), key]));
  try {
    window.sessionStorage.setItem(DISMISSED_SESSION_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage errors (private mode / quota)
  }
  try {
    window.dispatchEvent(new CustomEvent<string>(DISMISSED_EVENT, { detail: key }));
  } catch {
    // Ignore — CustomEvent unsupported
  }
  return merged;
}

/**
 * Expands a small visual control to a centred hit area of at least 44×44px
 * without growing the ~30px banner row (AGENTS.md touch-target law).
 */
const HIT_AREA =
  "relative after:absolute after:left-1/2 after:top-1/2 after:h-11 after:w-[calc(100%+8px)] after:min-w-11 after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']";

const BANNER_THEME_STYLES: Record<
  AppBannerThemeStyle,
  {
    card: string;
    badge: string;
    title: string;
    subtitle: string;
    promoBtn: string;
    ctaBtn: string;
    icon: string;
    /** Non-compact (hero) layout only */
    sponsor: string;
    navBtn: string;
    dotActive: string;
    dotInactive: string;
  }
> = {
  clean: {
    card: 'bg-[var(--ps-surface)] border-[var(--ps-border)] text-[var(--ps-text)]',
    badge: 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)] border border-[var(--ps-border)]',
    title: 'text-[var(--ps-text)]',
    subtitle: 'text-[var(--ps-text-muted)]',
    promoBtn:
      'bg-[var(--ps-surface-alt)] text-[var(--ps-text)] border border-dashed border-[var(--ps-border)] hover:border-[var(--ps-accent)]',
    ctaBtn: 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] hover:opacity-95',
    icon: 'text-[var(--ps-accent)]',
    sponsor: 'text-[var(--ps-text-muted)]',
    navBtn: 'bg-[var(--ps-surface-alt)] hover:bg-[var(--ps-border)] text-[var(--ps-text)]',
    dotActive: 'bg-[var(--ps-accent)]',
    dotInactive: 'bg-[var(--ps-border)]',
  },
  primary: {
    card: 'bg-[color-mix(in_srgb,var(--ps-accent)_10%,var(--ps-surface))] border-[color-mix(in_srgb,var(--ps-accent)_30%,var(--ps-border))] text-[var(--ps-text)]',
    badge: 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border border-transparent',
    title: 'text-[var(--ps-text)]',
    subtitle: 'text-[var(--ps-text-muted)]',
    promoBtn:
      'bg-[var(--ps-surface)] text-[var(--ps-text)] border border-dashed border-[color-mix(in_srgb,var(--ps-accent)_45%,transparent)] hover:border-[var(--ps-accent)]',
    ctaBtn: 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] hover:opacity-95',
    icon: 'text-[var(--ps-accent)]',
    sponsor: 'text-[var(--ps-text-muted)]',
    navBtn: 'bg-[var(--ps-surface)] hover:bg-[var(--ps-surface-alt)] text-[var(--ps-text)] border border-[var(--ps-border)]',
    dotActive: 'bg-[var(--ps-accent)]',
    dotInactive: 'bg-[color-mix(in_srgb,var(--ps-accent)_25%,var(--ps-border))]',
  },
  festive: {
    card: 'bg-gradient-to-r from-amber-50 via-orange-50/70 to-amber-100/80 border-amber-300/80 dark:from-amber-950/75 dark:via-orange-950/60 dark:to-slate-900 dark:border-amber-700/60',
    badge: 'bg-amber-500 text-amber-950 border border-amber-600/20 font-extrabold',
    title: 'text-amber-950 dark:text-amber-50',
    subtitle: 'text-amber-900/85 dark:text-amber-200/90',
    promoBtn:
      'bg-white/90 hover:bg-white text-amber-950 border border-dashed border-amber-500/70 dark:bg-amber-900/50 dark:hover:bg-amber-900/80 dark:text-amber-100 dark:border-amber-500/60',
    ctaBtn:
      'bg-amber-600 hover:bg-amber-700 text-white dark:bg-amber-500 dark:hover:bg-amber-400 dark:text-slate-950',
    icon: 'text-amber-600 dark:text-amber-300',
    sponsor: 'text-amber-800/80 dark:text-amber-300/80',
    navBtn:
      'bg-amber-200/70 hover:bg-amber-200 text-amber-950 dark:bg-amber-900/70 dark:hover:bg-amber-800 dark:text-amber-100',
    dotActive: 'bg-amber-600 dark:bg-amber-400',
    dotInactive: 'bg-amber-300 dark:bg-amber-800',
  },
  dark: {
    card: 'bg-gradient-to-r from-slate-900 via-slate-900 to-slate-800 border-slate-700/90',
    badge: 'bg-white/15 text-amber-200 border border-white/20',
    title: 'text-white',
    subtitle: 'text-slate-300',
    promoBtn: 'bg-white/10 hover:bg-white/20 text-white border border-dashed border-white/35',
    ctaBtn: 'bg-white hover:bg-slate-100 text-slate-950',
    icon: 'text-amber-200',
    sponsor: 'text-slate-400',
    navBtn: 'bg-white/10 hover:bg-white/20 text-white',
    dotActive: 'bg-white',
    dotInactive: 'bg-white/30',
  },
};

export function PromoBannerSlot({
  placement = 'landing_top',
  compact = false,
  className = '',
  targetContext,
  requireScopedTarget = false,
  hidden = false,
}: PromoBannerSlotProps) {
  const isHydrated = useHydrated();
  const { banners } = useAppConfig();
  const activeTargetContext = useActiveTargetContext(targetContext);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState<number>(0);
  // Session-scoped dismissals, hydrated after mount (SSR renders the banner, then
  // the client hides it once sessionStorage is read — no hydration mismatch).
  const [dismissedKeys, setDismissedKeys] = useState<string[]>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const trackedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    queueMicrotask(() => {
      setNowMs(Date.now());
      setDismissedKeys(readDismissedKeys());
    });
    const clockTimer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    // Sibling slot dismissed a banner → re-sync from storage (merged source of truth)
    const onDismissed = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      const extra = typeof detail === 'string' ? [detail] : [];
      setDismissedKeys((prev) => Array.from(new Set([...prev, ...readDismissedKeys(), ...extra])));
      setActiveIndex(0);
    };
    window.addEventListener(DISMISSED_EVENT, onDismissed);
    return () => {
      window.clearInterval(clockTimer);
      window.removeEventListener(DISMISSED_EVENT, onDismissed);
    };
  }, []);

  const slotBanners = useMemo(() => {
    const dismissedSet = new Set(dismissedKeys);
    return banners.filter((b) => {
      if (placement !== 'any' && b.placement !== placement) return false;
      if (dismissedSet.has(dismissKey(placement, b.id))) return false;
      if (!isBannerLive(b, nowMs)) return false;
      if (requireScopedTarget) {
        const scope = normalizeTargetScope(b);
        if (scope === 'all' || scope === 'hubs') return false;
      }
      return matchTargetScope(b, activeTargetContext);
    });
  }, [banners, placement, nowMs, requireScopedTarget, activeTargetContext, dismissedKeys]);

  const count = slotBanners.length;
  const activeBanner = count > 0 ? slotBanners[activeIndex % count] : null;
  const activeBannerId = activeBanner?.id ?? null;

  const trackMetric = useCallback(
    (bannerId: string, metric: 'impression' | 'click') => {
      if (!isSupabaseConfigured() || !bannerId) return;
      void supabase
        .rpc('track_banner_metric', {
          p_banner_id: bannerId,
          p_metric: metric,
        })
        .then(() => undefined, () => undefined);
    },
    []
  );

  // Fire 1 impression per banner per session when slot enters viewport
  useEffect(() => {
    if (hidden || !activeBannerId || !containerRef.current) return;
    const node = containerRef.current;

    const recordImpressionOnce = () => {
      if (trackedRef.current.has(activeBannerId)) return;
      const storageKey = `${IMPRESSION_SESSION_PREFIX}${activeBannerId}`;
      try {
        if (window.sessionStorage.getItem(storageKey) === '1') {
          trackedRef.current.add(activeBannerId);
          return;
        }
        window.sessionStorage.setItem(storageKey, '1');
      } catch {
        // Proceed with in-memory dedupe
      }
      trackedRef.current.add(activeBannerId);
      trackMetric(activeBannerId, 'impression');
    };

    if (typeof IntersectionObserver === 'undefined') {
      recordImpressionOnce();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          recordImpressionOnce();
          observer.disconnect();
        }
      },
      { threshold: 0.35 }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [activeBannerId, trackMetric, hidden]);

  // Auto-advance carousel if multiple banners share this placement
  useEffect(() => {
    if (hidden || count <= 1 || isPaused) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % count);
    }, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [count, isPaused, hidden]);

  if (
    !isHydrated ||
    hidden ||
    !activeBanner ||
    (!activeBanner.title?.trim() && !activeBanner.subtitle?.trim())
  ) {
    return null;
  }

  const theme =
    BANNER_THEME_STYLES[activeBanner.theme_style] ?? BANNER_THEME_STYLES.clean;
  const promoCode = activeBanner.promo_code?.trim().toUpperCase() || '';
  const hasImage = Boolean(
    activeBanner.image_url?.trim() && !failedImages[activeBanner.id]
  );
  const safeTarget = isSafeTargetUrl(activeBanner.target_url)
    ? activeBanner.target_url.trim()
    : '/explore';
  const isInternalLink = safeTarget.startsWith('/');
  const ctaText = activeBanner.cta_label?.trim() || 'Learn More';
  const badgeText = activeBanner.badge_text?.trim() || '';
  const subtitle = activeBanner.subtitle?.trim() || '';
  const sponsor = activeBanner.sponsor_name?.trim() || '';
  const LeadIcon = activeBanner.theme_style === 'festive' ? Sparkles : Megaphone;

  const handleCopyPromo = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!promoCode) return;
    try {
      await navigator.clipboard.writeText(promoCode);
    } catch {
      // Ignore clipboard failures
    }
    setCopiedId(activeBanner.id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === activeBanner.id ? null : prev));
    }, 2000);
  };

  const handleNext = () => {
    setActiveIndex((prev) => (prev + 1) % count);
  };

  const handleCtaClick = () => {
    trackMetric(activeBanner.id, 'click');
  };

  const handleDismiss = () => {
    const key = dismissKey(placement, activeBanner.id);
    // Persists (re-read + merge) and broadcasts; this instance's own listener
    // also receives the event and merges `key` into state.
    persistDismissedKey(key);
    setDismissedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
    setActiveIndex(0);
  };

  const ctaClass = `${HIT_AREA} inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-bold whitespace-nowrap transition ${theme.ctaBtn}`;
  const fullTextLabel = [badgeText, activeBanner.title, subtitle, sponsor ? `by ${sponsor}` : '']
    .filter(Boolean)
    .join(' · ');

  // Non-compact (landing_* hero slots): original card layout with image, title,
  // subtitle, promo chip, CTA and dot/arrow carousel controls.
  if (!compact) {
    return (
      <div
        ref={containerRef}
        data-testid={`promo-banner-slot-${placement}`}
        data-compact="false"
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
        className={`relative w-full ${className}`}
      >
        <div className={`relative overflow-hidden rounded-2xl border shadow-sm transition-colors ${theme.card}`}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeBanner.id}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22, ease: 'easeInOut' }}
              className="flex min-h-[112px] sm:min-h-[96px] flex-col justify-center gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-4"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                {hasImage && (
                  <div className="relative h-16 w-24 shrink-0 overflow-hidden rounded-xl border border-black/10 sm:h-16 sm:w-28 dark:border-white/10">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={activeBanner.image_url!}
                      alt={activeBanner.title}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      onError={() =>
                        setFailedImages((prev) => ({
                          ...prev,
                          [activeBanner.id]: true,
                        }))
                      }
                      className="h-full w-full object-cover"
                    />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    {badgeText && (
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide uppercase leading-none ${theme.badge}`}
                      >
                        <LeadIcon className="h-2.5 w-2.5" aria-hidden="true" />
                        {badgeText}
                      </span>
                    )}
                    {sponsor && (
                      <span className={`truncate text-[10px] font-medium ${theme.sponsor}`}>
                        by {sponsor}
                      </span>
                    )}
                  </div>

                  <h3 className={`line-clamp-1 text-sm font-bold leading-snug sm:text-base ${theme.title}`}>
                    {activeBanner.title}
                  </h3>

                  {subtitle && (
                    <p className={`mt-0.5 line-clamp-1 text-xs leading-snug sm:line-clamp-2 ${theme.subtitle}`}>
                      {subtitle}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-nowrap">
                {promoCode && (
                  <button
                    type="button"
                    onClick={(e) => void handleCopyPromo(e)}
                    aria-label={`Copy promo code ${promoCode}`}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 font-mono text-[11px] font-bold tracking-wider uppercase transition ${theme.promoBtn}`}
                  >
                    {copiedId === activeBanner.id ? (
                      <>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <span>{promoCode}</span>
                        <Copy className="h-3 w-3 opacity-75" aria-hidden="true" />
                      </>
                    )}
                  </button>
                )}

                {isInternalLink ? (
                  <Link
                    href={safeTarget}
                    onClick={handleCtaClick}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold whitespace-nowrap transition ${theme.ctaBtn}`}
                  >
                    <span>{ctaText}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                ) : (
                  <a
                    href={safeTarget}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={handleCtaClick}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold whitespace-nowrap transition ${theme.ctaBtn}`}
                  >
                    <span>{ctaText}</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            </motion.div>
          </AnimatePresence>

          {count > 1 && (
            <div className="flex items-center justify-between border-t border-black/5 px-3 dark:border-white/10">
              <div className="flex items-center">
                {slotBanners.map((b, idx) => {
                  const isCurrent = idx === activeIndex % count;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      aria-label={`Show banner ${idx + 1} of ${count}`}
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => setActiveIndex(idx)}
                      className="inline-flex h-11 min-w-11 items-center justify-center"
                    >
                      <span
                        aria-hidden="true"
                        className={`block h-1.5 rounded-full transition-all ${
                          isCurrent ? `w-5 ${theme.dotActive}` : `w-1.5 ${theme.dotInactive}`
                        }`}
                      />
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center">
                <button
                  type="button"
                  aria-label="Previous banner"
                  onClick={() => setActiveIndex((prev) => (prev - 1 + count) % count)}
                  className="group inline-flex h-11 w-11 items-center justify-center"
                >
                  <span className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition ${theme.navBtn}`}>
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="Next banner"
                  onClick={handleNext}
                  className="group inline-flex h-11 w-11 items-center justify-center"
                >
                  <span className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition ${theme.navBtn}`}>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // v38 compact: single ~30px row — icon · one-line truncated text · code chip · CTA · n/N · ×
  return (
    <div
      ref={containerRef}
      data-testid={`promo-banner-slot-${placement}`}
      data-compact={compact ? 'true' : 'false'}
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      className={`relative w-full ${className}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={activeBanner.id}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: 'easeInOut' }}
          className={`flex h-[30px] w-full min-w-0 items-center gap-2 rounded-lg border pl-2 pr-0.5 transition-colors ${theme.card}`}
        >
          {hasImage ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={activeBanner.image_url!}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() =>
                setFailedImages((prev) => ({
                  ...prev,
                  [activeBanner.id]: true,
                }))
              }
              className="h-5 w-5 shrink-0 rounded object-cover"
            />
          ) : (
            <LeadIcon className={`h-3.5 w-3.5 shrink-0 ${theme.icon}`} aria-hidden="true" />
          )}

          <p
            className="min-w-0 flex-1 truncate text-[11px] leading-none sm:text-xs"
            title={fullTextLabel}
          >
            {badgeText && (
              <span
                className={`mr-1.5 hidden rounded px-1 py-0.5 align-middle text-[9px] font-bold tracking-wide uppercase leading-none sm:inline ${theme.badge}`}
              >
                {badgeText}
              </span>
            )}
            <span className={`font-bold ${theme.title}`}>{activeBanner.title}</span>
            {subtitle && (
              <span className={`hidden sm:inline ${theme.subtitle}`}> · {subtitle}</span>
            )}
            {sponsor && (
              <span className={`hidden md:inline ${theme.subtitle}`}> · by {sponsor}</span>
            )}
          </p>

          {promoCode && (
            <button
              type="button"
              onClick={(e) => void handleCopyPromo(e)}
              aria-label={`Copy promo code ${promoCode}`}
              className={`${HIT_AREA} inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md px-1.5 font-mono text-[10px] font-bold tracking-wider uppercase transition ${theme.promoBtn}`}
            >
              {copiedId === activeBanner.id ? (
                <>
                  <Check className="h-3 w-3" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <span className="max-w-[88px] truncate">{promoCode}</span>
                  <Copy className="h-2.5 w-2.5 opacity-75" aria-hidden="true" />
                </>
              )}
            </button>
          )}

          {isInternalLink ? (
            <Link
              href={safeTarget}
              onClick={handleCtaClick}
              aria-label={ctaText}
              className={ctaClass}
            >
              <span className={promoCode ? 'hidden sm:inline' : 'max-w-[96px] truncate'}>
                {ctaText}
              </span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          ) : (
            <a
              href={safeTarget}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleCtaClick}
              aria-label={ctaText}
              className={ctaClass}
            >
              <span className={promoCode ? 'hidden sm:inline' : 'max-w-[96px] truncate'}>
                {ctaText}
              </span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}

          {count > 1 && (
            <button
              type="button"
              onClick={handleNext}
              aria-label={`Show next banner (${(activeIndex % count) + 1} of ${count})`}
              className={`${HIT_AREA} inline-flex h-[22px] shrink-0 items-center gap-0.5 rounded-md px-1 text-[10px] font-semibold tabular-nums opacity-70 transition hover:opacity-100`}
            >
              <span>
                {(activeIndex % count) + 1}/{count}
              </span>
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss promotion"
            data-testid={`promo-banner-dismiss-${placement}`}
            className="-mx-1 -my-[7px] inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md opacity-60 transition hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
