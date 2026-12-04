'use client';

/**
 * UniversalActionModal — presentation #3 of the UniversalActionHost.
 * Used OUTSIDE `/explore` (`/`, `/bookings`, `/marketplace`, `/listing/[id]` …):
 * portaled to `document.body` at `z-[100]`, body scroll-lock + Android back via
 * `useModalLock`, Escape closes (unless a nested modal owns it).
 *
 * No transform on the panel, so the bodies' own `fixed` sub-modals (z-[105]) and
 * the payment modal (z-[110]) still paint above it.
 */

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, X } from 'lucide-react';
import { getActiveModalLockCount, useModalLock } from '@/hooks/useModalLock';
import { useHydrated } from '@/hooks/useHydrated';
import type { UniversalActionTarget } from '@/lib/discovery/listing-actions';
import {
  UniversalActionGlyph,
  getUniversalActionSubtitle,
} from '@/components/actions/action-icons';
import { UniversalActionBody } from '@/components/actions/UniversalActionBody';

export interface UniversalActionModalProps {
  target: UniversalActionTarget | null;
  onClose: () => void;
}

export function UniversalActionModal({ target, onClose }: UniversalActionModalProps) {
  const isHydrated = useHydrated();
  const isOpen = Boolean(target);

  useModalLock(isOpen, onClose);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // A nested modal (payment, dish customiser, date picker) is on top — let it close first.
      if (getActiveModalLockCount() > 1) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isHydrated || !target) return null;

  return createPortal(
    <div
      data-testid="universal-action-modal"
      data-action-kind={target.kind}
      className="fixed inset-0 z-[100] flex items-end sm:items-center [@media(max-height:500px)]:items-center justify-center p-0 sm:p-4 [@media(max-height:500px)]:p-2 overscroll-none"
      role="dialog"
      aria-modal="true"
      aria-label={`${getUniversalActionSubtitle(target)} — ${target.listingTitle}`}
    >
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/70 backdrop-blur-xs cursor-default"
      />
      <div className="relative flex w-full max-w-2xl max-h-[92dvh] [@media(max-height:500px)]:max-h-[calc(100dvh-16px)] flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl [@media(max-height:500px)]:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl">
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--ps-border)] px-3 py-2 [@media(max-height:500px)]:py-1.5">
          <button
            type="button"
            onClick={onClose}
            data-testid="universal-action-modal-back-btn"
            aria-label="Back"
            className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]">
            <UniversalActionGlyph target={target} className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-[var(--ps-text)] leading-tight">
              {target.listingTitle}
            </p>
            <p className="truncate text-[11px] font-medium text-[var(--ps-text-muted)]">
              {getUniversalActionSubtitle(target)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="universal-action-modal-close-btn"
            aria-label="Close"
            className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div
          data-testid="universal-action-modal-body"
          className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain p-3 sm:p-4 [@media(max-height:500px)]:p-2.5 pb-6"
        >
          <UniversalActionBody key={`${target.kind}:${target.listingId}`} target={target} onClose={onClose} />
        </div>
      </div>
    </div>,
    document.body
  );
}

export default UniversalActionModal;
