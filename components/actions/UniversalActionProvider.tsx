'use client';

/**
 * UniversalActionProvider — the single entry point every card / summary / CTA uses
 * to start a listing action: `useUniversalAction().startAction(target)`.
 *
 * - Mounted once in the root layout: renders `UniversalActionModal` (presentation #3)
 *   for every page outside `/explore`. `pnd` (a map flow) routes to `/explore`.
 * - `/explore` wraps its tree in `<UniversalActionHostOverride>` so the SAME calls
 *   land in the Explore state machine instead (drawer/sidebar or fullscreen HUD).
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type {
  UniversalActionKind,
  UniversalActionTarget,
} from '@/lib/discovery/listing-actions';
import { UniversalActionModal } from '@/components/actions/UniversalActionModal';

export interface UniversalActionApi {
  startAction: (target: UniversalActionTarget) => void;
  /** 'explore' when the in-map host owns actions, 'modal' elsewhere. */
  host: 'explore' | 'modal' | 'none';
  /** True when the currently active inline action form/cart has unsaved user edits. */
  isActionDirty: boolean;
  setActionDirty: (dirty: boolean) => void;
}

const UniversalActionContext = createContext<UniversalActionApi | null>(null);

function buildPickNDropHref(target: UniversalActionTarget): string {
  const qs = new URLSearchParams({
    mode: 'pick_n_drop',
    pickupListingId: target.listingId,
  });
  return `/explore?${qs.toString()}`;
}

function buildFallbackHref(kind: UniversalActionKind, listingId: string): string {
  if (kind === 'pnd') {
    return `/explore?mode=pick_n_drop&pickupListingId=${encodeURIComponent(listingId)}`;
  }
  return `/listing/${encodeURIComponent(listingId)}?action=${kind}`;
}

/** Root-level host: UniversalActionModal for every non-Explore page. */
export function UniversalActionProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [target, setTarget] = useState<UniversalActionTarget | null>(null);
  const [openedOnPath, setOpenedOnPath] = useState<string | null>(null);
  const [isActionDirty, setIsActionDirty] = useState(false);

  // Route change (e.g. "View full listing") dismisses the modal.
  useEffect(() => {
    if (target && openedOnPath !== null && pathname !== openedOnPath) {
      queueMicrotask(() => {
        setTarget(null);
        setIsActionDirty(false);
      });
    }
  }, [pathname, openedOnPath, target]);

  const startAction = useCallback(
    (next: UniversalActionTarget) => {
      setIsActionDirty(false);
      if (next.kind === 'pnd') {
        setTarget(null);
        router.push(buildPickNDropHref(next));
        return;
      }
      setOpenedOnPath(pathname);
      setTarget(next);
    },
    [router, pathname]
  );

  const close = useCallback(() => {
    setIsActionDirty(false);
    setTarget(null);
  }, []);

  const api = useMemo<UniversalActionApi>(
    () => ({
      startAction,
      host: 'modal',
      isActionDirty,
      setActionDirty: setIsActionDirty,
    }),
    [startAction, isActionDirty]
  );

  return (
    <UniversalActionContext.Provider value={api}>
      {children}
      <UniversalActionModal target={target} onClose={close} />
    </UniversalActionContext.Provider>
  );
}

/** `/explore` override: routes `startAction` into the Explore panel state machine. */
export function UniversalActionHostOverride({
  startAction,
  isActionDirty,
  onActionDirtyChange,
  children,
}: {
  startAction: (target: UniversalActionTarget) => void;
  isActionDirty?: boolean;
  onActionDirtyChange?: (dirty: boolean) => void;
  children: React.ReactNode;
}) {
  const [internalDirty, setInternalDirty] = useState(false);
  const resolvedDirty = isActionDirty ?? internalDirty;
  const setActionDirty = useCallback(
    (dirty: boolean) => {
      if (onActionDirtyChange) {
        onActionDirtyChange(dirty);
      } else {
        setInternalDirty(dirty);
      }
    },
    [onActionDirtyChange]
  );

  const api = useMemo<UniversalActionApi>(
    () => ({
      startAction,
      host: 'explore',
      isActionDirty: resolvedDirty,
      setActionDirty,
    }),
    [startAction, resolvedDirty, setActionDirty]
  );
  return (
    <UniversalActionContext.Provider value={api}>
      {children}
    </UniversalActionContext.Provider>
  );
}

const NAVIGATION_FALLBACK: UniversalActionApi = {
  host: 'none',
  isActionDirty: false,
  setActionDirty: () => {},
  startAction: (target) => {
    if (typeof window !== 'undefined') {
      window.location.assign(buildFallbackHref(target.kind, target.listingId));
    }
  },
};

/** Always returns a usable API (falls back to page navigation without a provider). */
export function useUniversalAction(): UniversalActionApi {
  return useContext(UniversalActionContext) ?? NAVIGATION_FALLBACK;
}
