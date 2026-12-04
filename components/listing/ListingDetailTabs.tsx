'use client';

import React, {
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import dynamic from 'next/dynamic';
import { Compass } from 'lucide-react';
import type { PublicPanorama360Scene } from '@/components/verticals/Panorama360Viewer';

/**
 * v38d — `/listing/[id]` sticky tab bar (Primary vertical tab · About & Hours · Reviews).
 *
 * Panels are pre-rendered on the server and passed in as ReactNode props; inactive panels
 * stay mounted but `hidden`, so storefront carts / form state survive tab switches and the
 * full content remains in the SSR HTML.
 *
 * - Sticky directly BELOW the sticky breadcrumb pill (`PageSubNavPill`): the offset is the
 *   header height + the measured breadcrumb wrapper height, so the two never overlap.
 * - `?tab=<key>` deep link (read on the server for the initial tab, kept in sync via
 *   `history.replaceState`), plus an in-page `dd:listing-detail-tab` event so header CTAs
 *   (e.g. Browse Catalogue / View Menu / Request Site Visit) can switch tabs without a reload.
 */

export const LISTING_DETAIL_TAB_EVENT = 'dd:listing-detail-tab';
export const LISTING_DETAIL_TABS_ANCHOR_ID = 'listing-detail-tabs';

export interface ListingDetailTabDef {
  key: string;
  label: string;
  /** Optional small count badge (e.g. review count). */
  count?: number | null;
  panel: React.ReactNode;
}

export interface ListingDetailTabsProps {
  tabs: ListingDetailTabDef[];
  initialTab?: string | null;
  className?: string;
}

/**
 * Activates a tab on the current `/listing/[id]` page (no-op when the key is unknown)
 * and, optionally, smooth-scrolls to an element once the panel is visible.
 */
export function requestListingDetailTab(
  key: string | null | undefined,
  scrollTargetId?: string | null
): void {
  if (typeof window === 'undefined') return;
  if (key) {
    window.dispatchEvent(
      new CustomEvent(LISTING_DETAIL_TAB_EVENT, { detail: { key } })
    );
  }
  if (!scrollTargetId) return;
  // Two frames: let React commit the newly visible panel before measuring.
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      const el = document.getElementById(scrollTargetId);
      if (!el) return;
      const reduceMotion = window.matchMedia?.(
        '(prefers-reduced-motion: reduce)'
      ).matches;
      el.scrollIntoView({
        behavior: reduceMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  });
}

const DEFAULT_SUBNAV_HEIGHT_PX = 54;

export function ListingDetailTabs({
  tabs,
  initialTab,
  className = '',
}: ListingDetailTabsProps) {
  const baseId = useId();
  const validKeys = tabs.map((t) => t.key);
  const fallbackKey = tabs[0]?.key ?? '';
  const [activeKey, setActiveKey] = useState<string>(
    initialTab && validKeys.includes(initialTab) ? initialTab : fallbackKey
  );
  const [subnavHeight, setSubnavHeight] = useState<number>(
    DEFAULT_SUBNAV_HEIGHT_PX
  );
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const keysSignature = validKeys.join('|');

  // Measure the sticky breadcrumb wrapper so our sticky offset sits right below it.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const el = document.querySelector<HTMLElement>(
      '[data-testid="page-subnav-pill-wrapper"]'
    );
    if (!el) return;
    const update = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) setSubnavHeight(h);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const activate = (key: string, opts: { focus?: boolean } = {}) => {
    if (!validKeys.includes(key)) return;
    setActiveKey(key);
    // Keep `?tab=` in sync without a navigation (default tab => no param).
    try {
      const url = new URL(window.location.href);
      if (key === fallbackKey) {
        url.searchParams.delete('tab');
      } else {
        url.searchParams.set('tab', key);
      }
      window.history.replaceState(window.history.state, '', url.toString());
    } catch {
      // Non-blocking
    }
    if (opts.focus) tabRefs.current[key]?.focus();
  };
  const activateRef = useRef(activate);
  useEffect(() => {
    activateRef.current = activate;
  });

  // Client-side `?tab=` (e.g. soft navigation) + in-page CTA events.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const fromUrl = new URLSearchParams(window.location.search).get('tab');
    if (fromUrl && keysSignature.split('|').includes(fromUrl)) {
      queueMicrotask(() => setActiveKey(fromUrl));
    }
    const onTabEvent = (ev: Event) => {
      const key = (ev as CustomEvent<{ key?: string }>).detail?.key;
      if (key) activateRef.current(key);
    };
    window.addEventListener(LISTING_DETAIL_TAB_EVENT, onTabEvent);
    return () => window.removeEventListener(LISTING_DETAIL_TAB_EVENT, onTabEvent);
  }, [keysSignature]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = validKeys.indexOf(activeKey);
    if (idx < 0) return;
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = (idx + 1) % validKeys.length;
    else if (e.key === 'ArrowLeft')
      next = (idx - 1 + validKeys.length) % validKeys.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = validKeys.length - 1;
    if (next === null) return;
    e.preventDefault();
    activate(validKeys[next], { focus: true });
  };

  if (tabs.length === 0) return null;

  const stickyTop = `calc(var(--header-visible-height, 56px) + ${subnavHeight}px)`;

  return (
    <div
      id={LISTING_DETAIL_TABS_ANCHOR_ID}
      data-testid="listing-detail-tabs"
      className={`space-y-4 ${className}`}
      style={{ scrollMarginTop: stickyTop }}
    >
      <div
        className="sticky z-[35] -mx-4 bg-[var(--ps-bg)] px-4 pb-2 pt-1 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 transition-[top] duration-300 ease-out"
        style={{ top: stickyTop }}
      >
        <div
          role="tablist"
          aria-label="Listing sections"
          aria-orientation="horizontal"
          onKeyDown={onKeyDown}
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1 shadow-xs"
        >
          {tabs.map((tab) => {
            const selected = tab.key === activeKey;
            return (
              <button
                key={tab.key}
                ref={(node) => {
                  tabRefs.current[tab.key] = node;
                }}
                type="button"
                role="tab"
                id={`${baseId}-tab-${tab.key}`}
                aria-selected={selected}
                aria-controls={`${baseId}-panel-${tab.key}`}
                tabIndex={selected ? 0 : -1}
                data-testid={`listing-detail-tab-${tab.key}`}
                onClick={() => activate(tab.key)}
                className={`inline-flex min-h-[44px] h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-4 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] sm:flex-1 ${
                  selected
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-xs'
                    : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)]'
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && tab.count > 0 && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                      selected
                        ? 'bg-white/20'
                        : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {tabs.map((tab) => (
        <div
          key={tab.key}
          role="tabpanel"
          id={`${baseId}-panel-${tab.key}`}
          aria-labelledby={`${baseId}-tab-${tab.key}`}
          hidden={tab.key !== activeKey}
          data-testid={`listing-detail-panel-${tab.key}`}
          className="space-y-5"
        >
          {tab.panel}
        </div>
      ))}
    </div>
  );
}

const DynamicPanorama360Viewer = dynamic(
  () =>
    import('@/components/verticals/Panorama360Viewer').then((mod) => ({
      default: mod.Panorama360Viewer,
    })),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-64 w-full flex-col items-center justify-center gap-2 rounded-xl bg-slate-950 text-white">
        <div className="dd-shimmer h-10 w-10 rounded-full bg-white/10" />
        <span className="text-xs font-semibold text-slate-200">
          Loading 360° Virtual Tour…
        </span>
      </div>
    ),
  }
);

/**
 * About & Hours tab: on-demand 360° panorama (the viewer bundle only loads after tap,
 * so a hidden tab never pays for it). The hero gallery keeps its own `#media-360` mode.
 */
export function ListingAbout360Tour({
  scenes,
  listingTitle,
  coordinates,
}: {
  scenes: PublicPanorama360Scene[];
  listingTitle: string;
  coordinates?: { lat: number; lng: number } | null;
}) {
  const [open, setOpen] = useState(false);
  const validScenes = (scenes || []).filter((s) => Boolean(s?.url?.trim()));
  if (validScenes.length === 0) return null;

  return (
    <div data-testid="listing-about-360" className="space-y-2">
      {open ? (
        <div className="overflow-hidden rounded-xl border border-[var(--ps-border)]">
          <DynamicPanorama360Viewer
            scenes={validScenes}
            listingTitle={listingTitle}
            coordinates={coordinates || undefined}
            className="rounded-none border-0 shadow-none"
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          data-testid="listing-about-360-open-btn"
          className="inline-flex min-h-[44px] h-11 w-full items-center justify-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] transition-colors hover:border-[var(--ps-accent)] cursor-pointer"
        >
          <Compass className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <span>
            Open 360° Virtual Tour
            {validScenes.length > 1 ? ` · ${validScenes.length} views` : ''}
          </span>
        </button>
      )}
    </div>
  );
}

export default ListingDetailTabs;
