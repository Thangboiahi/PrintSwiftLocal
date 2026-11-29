'use client';

import { useEffect, useId, useRef } from 'react';

import {
  OVERLAY_STATE_EVENT,
  acquireScrollLock,
  getScrollLockCount,
} from '@/lib/ui/scroll-lock';

export { OVERLAY_STATE_EVENT };

interface ModalBackEntry {
  id: string;
  close: () => void;
}

const modalBackStack: ModalBackEntry[] = [];
let popstateListenerAttached = false;

function handleGlobalModalPopState() {
  const top = modalBackStack.pop();
  if (top) {
    top.close();
  }
}

function ensurePopStateListener() {
  if (popstateListenerAttached || typeof window === 'undefined') return;
  window.addEventListener('popstate', handleGlobalModalPopState);
  popstateListenerAttached = true;
}

export function getActiveModalLockCount(): number {
  return getScrollLockCount();
}

/**
 * Registers an open modal/drawer on a LIFO history stack so Android hardware
 * back-button and mobile swipe-back gestures dismiss the topmost overlay
 * instead of navigating away from the current page.
 */
export function useModalBackHandler(
  isOpen: boolean,
  onClose?: () => void
): void {
  const modalId = useId();
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen || !onCloseRef.current || typeof window === 'undefined') return;

    ensurePopStateListener();

    const entry: ModalBackEntry = {
      id: modalId,
      close: () => {
        onCloseRef.current?.();
      },
    };

    modalBackStack.push(entry);
    try {
      const currentState =
        window.history.state && typeof window.history.state === 'object'
          ? window.history.state
          : {};
      window.history.pushState(
        { ...currentState, __ddModalId: modalId },
        '',
        window.location.href
      );
    } catch {
      // Ignore history push errors in restricted sandbox contexts
    }

    return () => {
      const idx = modalBackStack.findIndex((item) => item.id === modalId);
      if (idx !== -1) {
        modalBackStack.splice(idx, 1);
      }
    };
  }, [isOpen, modalId]);
}

export function useModalLock(isOpen: boolean, onClose?: () => void): void {
  useModalBackHandler(isOpen, onClose);

  // v26b: hard, ref-counted html+body lock with exact scrollY restore (iOS-safe)
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    return acquireScrollLock();
  }, [isOpen]);
}

export default useModalLock;

