'use client';

import React, { useEffect, useRef, useState } from 'react';
import { LayoutGrid, MoveHorizontal, RotateCcw, Search, Table2, X } from 'lucide-react';

export interface WorkspaceTableToolbarProps {
  /** Controlled search query */
  searchQuery?: string;
  /** Controlled search handler */
  onSearchChange?: (value: string) => void;
  /** Input placeholder */
  searchPlaceholder?: string;
  /** Optional filtered vs total count badge */
  filteredCount?: number;
  totalCount?: number;
  countLabel?: string;
  /** Whether any filter/search is active (enables compact Reset pill) */
  hasActiveFilters?: boolean;
  onResetFilters?: () => void;
  /** Optional right-side CTA buttons (e.g. "+ Add Item", "Refresh") */
  actions?: React.ReactNode;
  /** Optional filter chips / selects rendered below or inline */
  children?: React.ReactNode;
  className?: string;
}

/**
 * Responsive Workspace Table Toolbar.
 *
 * Stacks cleanly on narrow mobile viewports (375px) without ever pushing buttons
 * past the viewport edge, and expands into a crisp multi-control bar on tablet/desktop.
 */
export function WorkspaceTableToolbar({
  searchQuery,
  onSearchChange,
  searchPlaceholder = 'Search records…',
  filteredCount,
  totalCount,
  countLabel = 'items',
  hasActiveFilters = false,
  onResetFilters,
  actions,
  children,
  className = '',
}: WorkspaceTableToolbarProps) {
  const showSearch = typeof onSearchChange === 'function';
  const showCount =
    typeof filteredCount === 'number' && typeof totalCount === 'number';

  return (
    <div className={`space-y-2.5 min-w-0 max-w-full ${className}`}>
      {(showSearch || actions || showCount || hasActiveFilters) && (
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 min-w-0 max-w-full">
          {showSearch && (
            <div className="relative flex-1 min-w-0 sm:min-w-[210px] w-full sm:w-auto">
              <Search className="w-3.5 h-3.5 text-[var(--ps-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery ?? ''}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="w-full min-h-[44px] h-11 pl-9 pr-11 text-xs rounded-xl bg-[var(--ps-bg)] border border-[var(--ps-border)] text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Clear search"
                  className="absolute right-0 top-1/2 -translate-y-1/2 inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            {showCount && (
              <span className="inline-flex items-center rounded-lg bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text-muted)] tabular-nums shrink-0">
                {filteredCount !== totalCount
                  ? `${filteredCount} of ${totalCount}`
                  : `${filteredCount}`}{' '}
                {countLabel}
              </span>
            )}
            {hasActiveFilters && onResetFilters && (
              <button
                type="button"
                onClick={onResetFilters}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}
            {actions}
          </div>
        </div>
      )}

      {children && (
        <div className="min-w-0 max-w-full flex flex-wrap items-center gap-2">
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * Horizontally scrollable filter pill rail that never wraps into awkward tall stacks
 * and never triggers page-level horizontal overflow on mobile.
 */
export function WorkspaceFilterPillRail({
  children,
  className = '',
  ariaLabel = 'Filter options',
}: {
  children: React.ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div
      role="region"
      aria-label={ariaLabel}
      className={`flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 max-w-full min-w-0 ${className}`}
    >
      {children}
    </div>
  );
}

export interface ResponsiveTableScrollProps {
  children: React.ReactNode;
  /** Optional stacked mobile card list rendered by default on < md viewports */
  mobileCards?: React.ReactNode;
  /** Initial view on < md viewports when `mobileCards` is provided (defaults to 'cards') */
  defaultMobileView?: 'cards' | 'table';
  /** Show compact Cards | Table toggle on < md viewports when `mobileCards` is provided (defaults to true) */
  showMobileViewToggle?: boolean;
  /** Optional count/label shown beside the mobile Cards | Table toggle */
  mobileHeaderLabel?: string;
  /** Optional testid prefix for the mobile toggle/cards */
  mobileViewTestId?: string;
  /** Minimum table width class applied to inner container (e.g. "min-w-[680px]") */
  minWidthClass?: string;
  /** Show subtle mobile-only horizontal swipe hint when in table mode */
  showSwipeHint?: boolean;
  swipeHintLabel?: string;
  className?: string;
  wrapperClassName?: string;
  /**
   * v40-U1: when no `mobileCards` are given, restack each table row into a labelled
   * card on < md viewports (pure CSS + header labels copied onto cells). Zero page overflow.
   */
  stackOnMobile?: boolean;
}

const STACK_ACTION_HEADER = /action|review|manage|decision/i;

/** Copies `thead th` text onto each body cell as `data-label` (kept in sync as rows change). */
function useStackedTableLabels(
  ref: React.RefObject<HTMLDivElement | null>,
  enabled: boolean
) {
  useEffect(() => {
    const root = ref.current;
    if (!enabled || !root) return;
    const apply = () => {
      root.querySelectorAll('table').forEach((table) => {
        const headers = Array.from(table.querySelectorAll('thead th')).map(
          (th) => (th.textContent || '').trim()
        );
        if (headers.length === 0) return;
        table.querySelectorAll('tbody > tr').forEach((tr) => {
          const cells = Array.from(tr.children) as HTMLElement[];
          cells.forEach((cell, idx) => {
            const label = headers[idx] ?? '';
            if (cell.getAttribute('data-label') !== label) {
              cell.setAttribute('data-label', label);
            }
            const isActions =
              idx === cells.length - 1 && cells.length > 1 && STACK_ACTION_HEADER.test(label);
            if (isActions && cell.getAttribute('data-stack-role') !== 'actions') {
              cell.setAttribute('data-stack-role', 'actions');
            }
          });
        });
      });
    };
    apply();
    const observer = new MutationObserver(() => apply());
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [ref, enabled]);
}

/**
 * Responsive Table Wrapper:
 * - When `mobileCards` is provided, viewports `< md` default to a clean Stacked Mobile
 *   Card View with a compact `Cards | Table` toggle (`min-h-[44px]` touch targets).
 * - Viewports `>= md` (and `< md` when toggled to `Table`) render the horizontal
 *   scroll container so dense operational tables remain crisp without page overflow.
 */
export function ResponsiveTableScroll({
  children,
  mobileCards,
  defaultMobileView = 'cards',
  showMobileViewToggle = true,
  mobileHeaderLabel,
  mobileViewTestId,
  minWidthClass = 'min-w-[640px]',
  showSwipeHint = true,
  swipeHintLabel = 'Swipe ↔ to view all columns',
  className = '',
  wrapperClassName = '',
  stackOnMobile = false,
}: ResponsiveTableScrollProps) {
  const tableViewRef = useRef<HTMLDivElement | null>(null);
  const [mobileView, setMobileView] = useState<'cards' | 'table'>(
    defaultMobileView
  );
  const hasMobileCards = Boolean(mobileCards);
  const isAutoStacked = stackOnMobile && !hasMobileCards;
  useStackedTableLabels(tableViewRef, isAutoStacked);

  return (
    <div className={`w-full max-w-full min-w-0 space-y-2 ${className}`}>
      {/* Mobile (< md) compact Cards | Table toggle */}
      {hasMobileCards && showMobileViewToggle && (
        <div
          data-testid={
            mobileViewTestId ? `${mobileViewTestId}-toggle` : 'mobile-table-view-toggle'
          }
          className="flex items-center justify-between gap-2 md:hidden"
        >
          <span className="text-[11px] font-semibold text-[var(--ps-text-muted)] truncate">
            {mobileHeaderLabel ||
              (mobileView === 'cards' ? 'Stacked Card View' : 'Table View')}
          </span>
          <div
            role="group"
            aria-label="Mobile layout view"
            className="inline-flex items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => setMobileView('cards')}
              aria-pressed={mobileView === 'cards'}
              data-testid={
                mobileViewTestId
                  ? `${mobileViewTestId}-cards-btn`
                  : 'mobile-view-cards-btn'
              }
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                mobileView === 'cards'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
              <span>Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileView('table')}
              aria-pressed={mobileView === 'table'}
              data-testid={
                mobileViewTestId
                  ? `${mobileViewTestId}-table-btn`
                  : 'mobile-view-table-btn'
              }
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                mobileView === 'table'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <Table2 className="h-3.5 w-3.5 shrink-0" />
              <span>Table</span>
            </button>
          </div>
        </div>
      )}

      {/* Mobile (< md) Stacked Cards View */}
      {hasMobileCards && mobileView === 'cards' && (
        <div
          data-testid={
            mobileViewTestId ? `${mobileViewTestId}-cards` : 'responsive-mobile-cards'
          }
          className="md:hidden space-y-2.5"
        >
          {mobileCards}
        </div>
      )}

      {/* Table View (always visible on >= md, visible on < md only when no mobileCards or toggled to 'table') */}
      <div
        ref={tableViewRef}
        data-stacked-mobile={isAutoStacked ? 'true' : undefined}
        className={`${
          hasMobileCards && mobileView === 'cards' ? 'hidden md:block' : 'block'
        }${isAutoStacked ? ' dd-stack-table' : ''}`}
      >
        <div
          className={`w-full max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] ${wrapperClassName}`}
        >
          <div className={minWidthClass}>{children}</div>
        </div>
        {showSwipeHint && !isAutoStacked && (
          <div className="flex items-center justify-end gap-1 text-[10px] font-medium text-[var(--ps-text-muted)] md:hidden px-1 pt-1 select-none">
            <MoveHorizontal className="w-3 h-3 shrink-0" />
            <span>{swipeHintLabel}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export default ResponsiveTableScroll;
