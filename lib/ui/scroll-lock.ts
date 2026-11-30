/**
 * v26b — Universal hard background scroll lock (desktop, Android Chrome, iOS Safari).
 *
 * Reference-counted: every open overlay calls `acquireScrollLock()` and the
 * matching `release()`. The first lock captures `window.scrollY` and freezes
 * both `<html>` and `<body>` (`overflow: hidden; overscroll-behavior: none;
 * position: fixed; top: -scrollY; width: 100%`). The exact scroll position is
 * restored only when the LAST stacked overlay releases.
 */

export const OVERLAY_STATE_EVENT = 'ddoodle:overlay-state-change';

let lockCount = 0;
let savedScrollY = 0;
let saved: {
  htmlOverflow: string;
  htmlOverscroll: string;
  htmlTouchAction: string;
  bodyOverflow: string;
  bodyOverscroll: string;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyRight: string;
  bodyWidth: string;
  bodyTouchAction: string;
  bodyPaddingRight: string;
} | null = null;

function emitOverlayState(count: number) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(OVERLAY_STATE_EVENT, {
      detail: { openCount: count, isOpen: count > 0 },
    })
  );
}

function applyLock() {
  const html = document.documentElement;
  const body = document.body;
  savedScrollY = window.scrollY || html.scrollTop || 0;
  const scrollbarWidth = Math.max(0, window.innerWidth - html.clientWidth);
  const computedBodyPaddingRight =
    parseFloat(window.getComputedStyle(body).paddingRight || '0') || 0;

  saved = {
    htmlOverflow: html.style.overflow,
    htmlOverscroll: html.style.overscrollBehavior,
    htmlTouchAction: html.style.touchAction,
    bodyOverflow: body.style.overflow,
    bodyOverscroll: body.style.overscrollBehavior,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyRight: body.style.right,
    bodyWidth: body.style.width,
    bodyTouchAction: body.style.touchAction,
    bodyPaddingRight: body.style.paddingRight,
  };
  html.style.overflow = 'hidden';
  html.style.overscrollBehavior = 'none';
  html.style.touchAction = 'none';
  body.style.overflow = 'hidden';
  body.style.overscrollBehavior = 'none';
  body.style.position = 'fixed';
  body.style.top = `-${savedScrollY}px`;
  body.style.left = '0';
  body.style.right = '0';
  body.style.width = '100%';
  body.style.touchAction = 'none';
  if (scrollbarWidth > 0) {
    body.style.paddingRight = `${computedBodyPaddingRight + scrollbarWidth}px`;
    html.style.setProperty('--dd-scrollbar-comp', `${scrollbarWidth}px`);
  }
  html.setAttribute('data-modal-open', 'true');
}

function removeLock() {
  const html = document.documentElement;
  const body = document.body;
  if (saved) {
    html.style.overflow = saved.htmlOverflow;
    html.style.overscrollBehavior = saved.htmlOverscroll;
    html.style.touchAction = saved.htmlTouchAction;
    body.style.overflow = saved.bodyOverflow;
    body.style.overscrollBehavior = saved.bodyOverscroll;
    body.style.position = saved.bodyPosition;
    body.style.top = saved.bodyTop;
    body.style.left = saved.bodyLeft;
    body.style.right = saved.bodyRight;
    body.style.width = saved.bodyWidth;
    body.style.touchAction = saved.bodyTouchAction;
    body.style.paddingRight = saved.bodyPaddingRight;
  }
  saved = null;
  html.style.removeProperty('--dd-scrollbar-comp');
  html.removeAttribute('data-modal-open');
  const y = savedScrollY;
  // Restore instantly (no smooth-scroll animation from html { scroll-behavior })
  const prevBehavior = html.style.scrollBehavior;
  html.style.scrollBehavior = 'auto';
  window.scrollTo(0, y);
  html.style.scrollBehavior = prevBehavior;
}

/** Acquire one lock; returns an idempotent release function. */
export function acquireScrollLock(): () => void {
  if (typeof document === 'undefined') return () => {};
  if (lockCount === 0) applyLock();
  lockCount += 1;
  emitOverlayState(lockCount);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    lockCount = Math.max(0, lockCount - 1);
    if (lockCount === 0) removeLock();
    emitOverlayState(lockCount);
  };
}

export function getScrollLockCount(): number {
  return lockCount;
}
