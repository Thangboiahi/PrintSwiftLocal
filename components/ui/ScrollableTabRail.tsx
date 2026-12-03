'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface ScrollableTabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: React.ComponentType<{
    className?: string;
    'aria-hidden'?: boolean | 'true' | 'false';
  }>;
  badge?: string | number;
  testId?: string;
  disabled?: boolean;
  ariaCurrent?: 'page' | 'true' | undefined;
}

export interface ScrollableTabRailProps<T extends string = string> {
  items: ReadonlyArray<ScrollableTabItem<T>>;
  activeId: T;
  onSelect: (id: T) => void;
  ariaLabel: string;
  /** 'solid' = accent-filled active pill; 'subtle' = accent-tinted bordered pill */
  variant?: 'solid' | 'subtle';
  /** Optional trailing element rendered inside the scrollable row (e.g. Help button) */
  trailingSlot?: React.ReactNode;
  className?: string;
  listClassName?: string;
  testId?: string;
}

/**
 * Reusable single-row horizontally scrollable tab rail (shared public UI primitive).
 *
 * Guarantees mobile screens never wrap pills onto two stacked lines, provides
 * subtle left/right edge scroll fade + nudge buttons when overflowing, and
 * auto-scrolls the active tab into view on change.
 */
export function ScrollableTabRail<T extends string = string>({
  items,
  activeId,
  onSelect,
  ariaLabel,
  variant = 'solid',
  trailingSlot,
  className = '',
  listClassName = '',
  testId,
}: ScrollableTabRailProps<T>) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(maxScroll - el.scrollLeft > 4);
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = scrollerRef.current;
    if (!el) return;
    const handleResize = () => updateScrollState();
    window.addEventListener('resize', handleResize);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(handleResize);
      observer.observe(el);
    }
    return () => {
      window.removeEventListener('resize', handleResize);
      observer?.disconnect();
    };
  }, [items.length, updateScrollState]);

  // Smoothly scroll the newly active tab into view
  useEffect(() => {
    const activeBtn = buttonRefs.current.get(activeId);
    if (!activeBtn) return;
    if (typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({
        behavior: 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    }
    const timer = window.setTimeout(updateScrollState, 220);
    return () => window.clearTimeout(timer);
  }, [activeId, updateScrollState]);

  const nudgeScroll = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({
      left: direction * Math.max(180, Math.round(el.clientWidth * 0.65)),
      behavior: 'smooth',
    });
  };

  return (
    <div
      data-testid={testId}
      className={`relative min-w-0 max-w-full ${className}`}
    >
      {/* Left edge fade + nudge button */}
      {canScrollLeft && (
        <div className="pointer-events-none absolute inset-y-0 left-0 z-10 flex items-center bg-gradient-to-r from-[var(--ps-surface)] via-[var(--ps-surface)]/85 to-transparent pr-4">
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Scroll ${ariaLabel} left`}
            onClick={() => nudgeScroll(-1)}
            className="pointer-events-auto hidden sm:inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] shadow-xs hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Single-row non-wrapping scrollable tablist */}
      <div
        ref={scrollerRef}
        role="tablist"
        aria-label={ariaLabel}
        onScroll={updateScrollState}
        className={`flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap scroll-smooth ${listClassName}`}
      >
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = item.id === activeId;
          const showBadge =
            item.badge !== undefined &&
            item.badge !== '' &&
            item.badge !== null &&
            !(typeof item.badge === 'number' && item.badge === 0 && variant === 'subtle');

          const activeClasses =
            variant === 'subtle'
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
              : 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs';

          const idleClasses =
            variant === 'subtle'
              ? 'border-transparent bg-transparent text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)]/50 hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)]';

          return (
            <button
              key={item.id}
              ref={(node) => {
                if (node) {
                  buttonRefs.current.set(item.id, node);
                } else {
                  buttonRefs.current.delete(item.id);
                }
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-current={isActive ? item.ariaCurrent : undefined}
              disabled={item.disabled}
              data-testid={item.testId}
              onClick={() => onSelect(item.id)}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${
                isActive ? activeClasses : idleClasses
              }`}
            >
              {Icon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              <span>{item.label}</span>
              {showBadge && (
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                    isActive
                      ? variant === 'subtle'
                        ? 'bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]'
                        : 'bg-[var(--ps-accent-fg)]/18 text-[var(--ps-accent-fg)]'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
        {trailingSlot}
      </div>

      {/* Right edge fade + nudge button */}
      {canScrollRight && (
        <div className="pointer-events-none absolute inset-y-0 right-0 z-10 flex items-center bg-gradient-to-l from-[var(--ps-surface)] via-[var(--ps-surface)]/85 to-transparent pl-4">
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Scroll ${ariaLabel} right`}
            onClick={() => nudgeScroll(1)}
            className="pointer-events-auto hidden sm:inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] shadow-xs hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

export default ScrollableTabRail;
