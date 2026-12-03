'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

export interface PageSubNavPillProps {
  backHref?: string;
  backLabel?: string;
  backTestId?: string;
  children?: React.ReactNode;
  trailing?: React.ReactNode;
  className?: string;
  pillClassName?: string;
  /** Keep the back link + children on one row; children scroll horizontally. */
  singleRow?: boolean;
}

/**
 * Pass V2: Reusable compact floating/inline sub-navigation pill.
 * Renders flush beneath the unified Header + Announcement Bar (`z-[40]`)
 * with zero awkward full-width white strip or empty top gap.
 * Inside AppShell's route scroll container, `--page-subnav-top` resolves to `0px`;
 * on standalone window-scrolled routes it falls back to `var(--app-header-height)`.
 * v38b: the sticky wrapper is painted with the page background so content scrolling
 * underneath does not show through the gap above the pill (read as top-clipping on mobile).
 */
export function PageSubNavPill({
  backHref,
  backLabel,
  backTestId,
  children,
  trailing,
  className = '',
  pillClassName = '',
  singleRow = false,
}: PageSubNavPillProps) {
  return (
    <div
      data-testid="page-subnav-pill-wrapper"
      className={`sticky top-[var(--header-visible-height,56px)] z-[40] pointer-events-none bg-[var(--ps-bg)] pt-2 pb-1 flex ${singleRow ? 'flex-nowrap' : 'flex-wrap'} items-center justify-between gap-2 transition-[top] duration-300 ease-out ${className}`}
    >
      <div
        className={`pointer-events-auto inline-flex ${singleRow ? 'min-w-0 shrink flex-nowrap' : 'flex-wrap'} w-fit max-w-full items-center gap-2 rounded-2xl border border-[var(--ps-border)]/85 bg-[var(--ps-surface)]/92 px-2.5 py-1.5 shadow-sm backdrop-blur-md ${pillClassName}`}
      >
        {backHref && backLabel && (
          <Link
            href={backHref}
            data-testid={backTestId}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-theme-primary shrink-0" />
            <span className="whitespace-nowrap">{backLabel}</span>
          </Link>
        )}
        {children}
      </div>

      {trailing && (
        <div className="pointer-events-auto inline-flex w-fit max-w-full shrink-0 flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--ps-border)]/85 bg-[var(--ps-surface)]/92 px-2 py-1 shadow-sm backdrop-blur-md">
          {trailing}
        </div>
      )}
    </div>
  );
}

export default PageSubNavPill;
