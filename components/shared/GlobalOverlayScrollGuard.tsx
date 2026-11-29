'use client';

import { useEffect } from 'react';
import { acquireScrollLock } from '@/lib/ui/scroll-lock';

/**
 * v26b — Safety net for overlays that do not call `useModalLock` directly.
 *
 * While ANY `[aria-modal="true"]` or `[data-scroll-lock="true"]` element is in
 * the DOM, this guard holds exactly one reference on the shared ref-counted
 * scroll lock, so background pages never scroll behind open overlays. It is
 * additive with `useModalLock` (the lock only releases when every holder is gone).
 */
const OVERLAY_SELECTOR = '[aria-modal="true"], [data-scroll-lock="true"]';

export function GlobalOverlayScrollGuard() {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    let release: (() => void) | null = null;
    let frame = 0;

    const sync = () => {
      frame = 0;
      const hasOverlay = Boolean(document.querySelector(OVERLAY_SELECTOR));
      if (hasOverlay && !release) {
        release = acquireScrollLock();
      } else if (!hasOverlay && release) {
        release();
        release = null;
      }
    };

    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(sync);
    };

    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-modal', 'data-scroll-lock'],
    });
    sync();

    return () => {
      observer.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
      release?.();
    };
  }, []);

  return null;
}

export default GlobalOverlayScrollGuard;
