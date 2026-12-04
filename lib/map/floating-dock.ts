'use client';

export type FloatingDockSide = 'left' | 'right';
export type FloatingCornerId =
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

export type FloatingControlId =
  | 'pnd-handle'
  | 'map-toolbox'
  | 'assistant-widget';

export interface FloatingDockPersistedState {
  side: FloatingDockSide;
  /** Normalized 0..1 vertical corner anchor (0 = top corner, 1 = bottom corner) */
  yRatio: number;
}

export interface FloatingDockSlot {
  id: FloatingControlId;
  side: FloatingDockSide;
  /** Normalized 0..1 vertical corner anchor (0 = top corner, 1 = bottom corner) */
  yRatio: number;
  /** Container-local Y coordinate */
  localY: number;
  /** Viewport-relative Y coordinate (top of control in window coordinates) */
  viewportY: number;
  height: number;
  width: number;
  updatedAt: number;
}

export interface ComputeDockOptions {
  id: FloatingControlId;
  side: FloatingDockSide;
  /** Explicit pixel Y inside container (used on drag release); if omitted, projected from bandRatio */
  desiredLocalY?: number;
  /** Stable 0..1 corner ratio (0 = top corner, 1 = bottom corner) */
  bandRatio?: number;
  controlWidth: number;
  controlHeight: number;
  containerWidth: number;
  containerHeight: number;
  /** Full viewport height (defaults to window.innerHeight or containerHeight) */
  viewportHeight?: number;
  /** Top offset of the positioning container relative to the viewport (0 for stationary viewport containers) */
  containerViewportTop?: number;
  /** Kept for backwards compatibility */
  topLeftExclusionHeight?: number;
  topRightExclusionHeight?: number;
  bottomExclusionHeight?: number;
  edgeMargin?: number;
  peerGap?: number;
  /** Optional explicit top floor (px inside container) */
  minTopOffset?: number;
}

const activeDockSlots = new Map<FloatingControlId, FloatingDockSlot>();

export const FLOATING_DOCK_SYNC_EVENT = 'ddoodle:floating-dock-sync';
export const DEFAULT_EDGE_MARGIN = 12;
export const DEFAULT_PEER_GAP = 10;
export const DEFAULT_PND_HANDLE_HEIGHT = 44;
export const FLOATING_DOCK_SPRING_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const FLOATING_DOCK_SPRING_DURATION_MS = 320;
export const FLOATING_DOCK_SPRING_TRANSITION = `left ${FLOATING_DOCK_SPRING_DURATION_MS}ms ${FLOATING_DOCK_SPRING_EASING}, top ${FLOATING_DOCK_SPRING_DURATION_MS}ms ${FLOATING_DOCK_SPRING_EASING}`;

export const PND_HANDLE_DOCK_STORAGE_KEY = 'ddoodle_pnd_handle_dock_v10';
export const MAP_TOOLBAR_DOCK_STORAGE_KEY = 'ddoodle_map_toolbar_dock_v10';

/** Legacy exports preserved for type compatibility */
export const TOP_RIGHT_UTILITY_STACK_EXCLUSION_PX = 156;
export const TOP_LEFT_LOGO_EXCLUSION_PX = 64;

export function cornerFromSideAndRatio(
  side: FloatingDockSide,
  yRatio: number
): FloatingCornerId {
  const isBottom = yRatio > 0.5;
  if (side === 'left') {
    return isBottom ? 'bottom-left' : 'top-left';
  }
  return isBottom ? 'bottom-right' : 'top-right';
}

export function readPersistedDockState(
  storageKey: string,
  fallback: FloatingDockPersistedState = { side: 'right', yRatio: 0 }
): FloatingDockPersistedState {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<FloatingDockPersistedState>;
    const side: FloatingDockSide =
      parsed.side === 'left' || parsed.side === 'right'
        ? parsed.side
        : fallback.side;
    const rawRatio = Number(parsed.yRatio);
    const yRatio = Number.isFinite(rawRatio)
      ? rawRatio > 0.5
        ? 1
        : 0
      : fallback.yRatio;
    return { side, yRatio };
  } catch {
    return fallback;
  }
}

/**
 * Computes safe vertical bounds [minY, maxY] inside the map overlay container.
 */
export function computeMiddleDockBand(
  viewportHeight: number,
  controlHeight = 0,
  containerViewportTop = 0,
  side: FloatingDockSide = 'right'
): {
  dockMinY: number;
  dockMaxY: number;
  minY: number;
  maxY: number;
} {
  const containerH = Math.max(240, Math.round(viewportHeight || 720));
  let minY = DEFAULT_EDGE_MARGIN;
  let bottomClearance = 28;

  if (typeof document !== 'undefined') {
    const winW =
      typeof window !== 'undefined' && window.innerWidth > 0
        ? window.innerWidth
        : 1024;
    const midX = winW / 2;

    // Check top fixed map chrome (utility stack or minimized logo) on the same side
    const topFixedSelectors = [
      '[data-testid="map-top-right-utility-stack"]',
      '[data-testid="floating-minimized-logo"]',
    ];
    for (const sel of topFixedSelectors) {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const elCenterX = rect.left + rect.width / 2;
      const onSameSide = side === 'left' ? elCenterX < midX : elCenterX >= midX;
      if (onSameSide) {
        const localBottom = Math.round(
          rect.bottom - containerViewportTop + DEFAULT_PEER_GAP
        );
        if (localBottom > minY && localBottom < containerH * 0.65) {
          minY = Math.max(minY, localBottom);
        }
      }
    }

    // Reserve top-right lane clearance below the collapsed desktop/split-screen sidebar expand button
    if (side === 'right') {
      const expandBtn = document.querySelector<HTMLElement>(
        '[data-testid="desktop-sidebar-expand-edge-btn"]'
      );
      if (expandBtn) {
        const rect = expandBtn.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const localBottom = Math.round(
            rect.bottom - containerViewportTop + DEFAULT_EDGE_MARGIN
          );
          if (localBottom > minY && localBottom < containerH * 0.65) {
            minY = Math.max(minY, localBottom);
          }
        }
      }
    }

    // Check bottom sheets, HUDs, or mobile bottom nav so bottom-corner widgets stay above them
    const bottomOverlaySelectors = [
      '[data-testid="mobile-results-sheet"]',
      '[data-explore-mobile-sheet="true"]',
      '[data-testid="explore-unified-fullscreen-hud"]',
      '[data-testid="pnd-fullscreen-hud"]',
      '[data-testid="floating-selected-listing-overlay"]',
      '.nav-bottom-responsive',
    ];
    for (const sel of bottomOverlaySelectors) {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 24 || rect.width <= 40) continue;
      const localTop = Math.round(rect.top - containerViewportTop);
      if (localTop > minY + 48 && localTop < containerH) {
        const neededClearance =
          containerH - localTop + DEFAULT_EDGE_MARGIN;
        bottomClearance = Math.max(bottomClearance, neededClearance);
      }
    }
  }

  const maxY = Math.max(
    minY,
    containerH - Math.max(0, controlHeight) - bottomClearance
  );

  return {
    dockMinY: minY,
    dockMaxY: maxY + Math.max(0, controlHeight),
    minY,
    maxY,
  };
}

function notifyFloatingDockSync(sourceId: FloatingControlId) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(FLOATING_DOCK_SYNC_EVENT, {
      detail: { sourceId },
    })
  );
}

export function unregisterFloatingDockSlot(id: FloatingControlId): void {
  if (activeDockSlots.delete(id)) {
    notifyFloatingDockSync(id);
  }
}

export function getActiveFloatingDockSlots(): FloatingDockSlot[] {
  return Array.from(activeDockSlots.values());
}

/**
 * Preserved helper for callers inspecting bottom sheet height.
 */
export function measureExploreBottomExclusion(
  containerEl?: HTMLElement | null
): number {
  if (typeof document === 'undefined') return 28;
  const containerTop = containerEl
    ? containerEl.getBoundingClientRect().top
    : 0;
  const containerH = containerEl
    ? containerEl.clientHeight
    : typeof window !== 'undefined'
      ? window.innerHeight
      : 720;

  let exclusion = 28;
  const sheetEl = document.querySelector<HTMLElement>(
    '[data-testid="mobile-results-sheet"], [data-explore-mobile-sheet="true"], [data-testid="explore-unified-fullscreen-hud"], [data-testid="pnd-fullscreen-hud"]'
  );
  if (sheetEl) {
    const rect = sheetEl.getBoundingClientRect();
    const localTop = Math.round(rect.top - containerTop);
    if (rect.height > 24 && localTop > 60 && localTop < containerH) {
      exclusion = Math.max(
        exclusion,
        containerH - localTop + DEFAULT_EDGE_MARGIN
      );
    }
  }
  return exclusion;
}

/**
 * Resolves a collision-free corner-snapped position `(x, y, side, yRatio)`
 * inside the header-synced map overlay container.
 *
 * - Snaps to one of the 4 corners:
 *   - `top-left` (`side: 'left', yRatio: 0`)
 *   - `top-right` (`side: 'right', yRatio: 0`)
 *   - `bottom-left` (`side: 'left', yRatio: 1`)
 *   - `bottom-right` (`side: 'right', yRatio: 1`)
 * - When `pnd-handle` and `map-toolbox` are snapped to the same corner:
 *   - In top corners (`yRatio === 0`), `pnd-handle` sits at `minY` and `map-toolbox` sits directly below it (`minY + pndHeight + peerGap`).
 *   - In bottom corners (`yRatio === 1`), `pnd-handle` sits at `maxY` and `map-toolbox` sits directly above it (`pndY - peerGap - toolboxHeight`).
 */
export function resolveCollisionFreeDockPosition(
  opts: ComputeDockOptions,
  commitSlot = true
): {
  x: number;
  y: number;
  side: FloatingDockSide;
  yRatio: number;
  minY: number;
  maxY: number;
  maxAvailableHeight: number;
} {
  const edgeMargin = opts.edgeMargin ?? DEFAULT_EDGE_MARGIN;
  const peerGap = Math.max(8, opts.peerGap ?? DEFAULT_PEER_GAP);
  const containerTop = opts.containerViewportTop ?? 0;

  const leftX = edgeMargin;
  const rightX = Math.max(
    edgeMargin,
    opts.containerWidth - opts.controlWidth - edgeMargin
  );
  const x = opts.side === 'left' ? leftX : rightX;

  const band = computeMiddleDockBand(
    opts.containerHeight,
    opts.controlHeight,
    containerTop,
    opts.side
  );

  const minY =
    typeof opts.minTopOffset === 'number' && Number.isFinite(opts.minTopOffset)
      ? Math.max(band.minY, Math.round(opts.minTopOffset))
      : Math.max(edgeMargin, band.minY);

  const bottomExclusion =
    typeof opts.bottomExclusionHeight === 'number' &&
    Number.isFinite(opts.bottomExclusionHeight)
      ? Math.max(edgeMargin, Math.round(opts.bottomExclusionHeight))
      : edgeMargin;

  // Bottom limit inside the container (top of bottom sheet / selected card / nav minus margin)
  const dockBottomLimit =
    typeof opts.bottomExclusionHeight === 'number' &&
    Number.isFinite(opts.bottomExclusionHeight)
      ? Math.max(
          minY + 44,
          Math.min(band.dockMaxY, Math.round(opts.containerHeight - bottomExclusion))
        )
      : Math.max(minY + 44, band.dockMaxY);

  const maxY = Math.max(
    minY,
    Math.min(
      band.maxY,
      Math.round(opts.containerHeight - opts.controlHeight - bottomExclusion)
    )
  );

  // Determine whether we are snapping to the TOP corner (yRatio = 0) or BOTTOM corner (yRatio = 1)
  const midY = (minY + maxY) / 2;
  let targetYRatio: 0 | 1 = 0;
  if (
    typeof opts.desiredLocalY === 'number' &&
    Number.isFinite(opts.desiredLocalY)
  ) {
    targetYRatio = opts.desiredLocalY > midY ? 1 : 0;
  } else if (
    typeof opts.bandRatio === 'number' &&
    Number.isFinite(opts.bandRatio)
  ) {
    targetYRatio = opts.bandRatio > 0.5 ? 1 : 0;
  }

  let candidateLocalY = targetYRatio === 0 ? minY : maxY;
  let maxAvailableHeight = Math.max(88, dockBottomLimit - minY);

  // Deterministic non-overlapping corner stacking between pnd-handle and map-toolbox
  if (opts.id === 'map-toolbox') {
    const livePndSlot = activeDockSlots.get('pnd-handle');
    const persistedPnd = livePndSlot
      ? { side: livePndSlot.side, yRatio: livePndSlot.yRatio > 0.5 ? 1 : 0 }
      : readPersistedDockState(PND_HANDLE_DOCK_STORAGE_KEY, {
          side: 'right',
          yRatio: 0,
        });
    const pndHeight = livePndSlot?.height || DEFAULT_PND_HANDLE_HEIGHT;
    const sameCornerAsPnd =
      persistedPnd.side === opts.side &&
      (persistedPnd.yRatio > 0.5 ? 1 : 0) === targetYRatio;

    if (sameCornerAsPnd) {
      if (targetYRatio === 0) {
        // Top corner: Map Toolbox sits strictly BELOW Pick N Drop by >= peerGap.
        // Never clamp candidateLocalY upward onto pnd-handle when expanded!
        const pndTopY = livePndSlot ? livePndSlot.localY : minY;
        candidateLocalY = Math.max(
          minY,
          Math.round(pndTopY + pndHeight + peerGap)
        );
        maxAvailableHeight = Math.max(
          88,
          Math.round(dockBottomLimit - candidateLocalY)
        );
      } else {
        // Bottom corner: Map Toolbox sits directly ABOVE Pick N Drop
        const pndBottomMaxY = Math.max(
          minY,
          Math.round(dockBottomLimit - pndHeight)
        );
        const pndTopY = livePndSlot ? livePndSlot.localY : pndBottomMaxY;
        const ceilingBottom = Math.max(minY + 44, Math.round(pndTopY - peerGap));
        maxAvailableHeight = Math.max(88, ceilingBottom - minY);
        const effectiveH = Math.min(opts.controlHeight, maxAvailableHeight);
        candidateLocalY = Math.max(minY, Math.round(ceilingBottom - effectiveH));
      }
    } else if (targetYRatio === 0) {
      maxAvailableHeight = Math.max(
        88,
        Math.round(dockBottomLimit - candidateLocalY)
      );
    } else {
      maxAvailableHeight = Math.max(88, Math.round(dockBottomLimit - minY));
      const effectiveH = Math.min(opts.controlHeight, maxAvailableHeight);
      candidateLocalY = Math.max(minY, Math.round(dockBottomLimit - effectiveH));
    }
  } else if (opts.id === 'pnd-handle') {
    // Pick N Drop always takes the primary corner anchor (minY at top corners, maxY at bottom corners)
    candidateLocalY = targetYRatio === 0 ? minY : maxY;
  } else {
    // Generic peer collision fallback for any other control (e.g. assistant-widget)
    const peers = Array.from(activeDockSlots.values())
      .filter((slot) => slot.id !== opts.id && slot.side === opts.side)
      .sort((a, b) => a.localY - b.localY);

    for (const peer of peers) {
      const myBottom = candidateLocalY + opts.controlHeight;
      const peerTop = peer.localY - peerGap;
      const peerBottom = peer.localY + peer.height + peerGap;
      if (candidateLocalY < peerBottom && myBottom > peerTop) {
        if (targetYRatio === 0) {
          candidateLocalY = Math.max(minY, peer.localY + peer.height + peerGap);
        } else {
          candidateLocalY = Math.max(
            minY,
            peer.localY - peerGap - opts.controlHeight
          );
        }
      }
    }
  }

  const yRatio = targetYRatio;

  if (commitSlot) {
    const prev = activeDockSlots.get(opts.id);
    const nextViewportY = Math.round(containerTop + candidateLocalY);
    const effectiveCommittedH =
      opts.id === 'map-toolbox'
        ? Math.min(opts.controlHeight, maxAvailableHeight)
        : opts.controlHeight;
    const changed =
      !prev ||
      prev.side !== opts.side ||
      prev.yRatio !== yRatio ||
      Math.abs(prev.localY - candidateLocalY) > 1 ||
      prev.height !== effectiveCommittedH;

    activeDockSlots.set(opts.id, {
      id: opts.id,
      side: opts.side,
      yRatio,
      localY: candidateLocalY,
      viewportY: nextViewportY,
      height: effectiveCommittedH,
      width: opts.controlWidth,
      updatedAt: Date.now(),
    });

    if (changed) {
      notifyFloatingDockSync(opts.id);
    }
  }

  return {
    x,
    y: candidateLocalY,
    side: opts.side,
    yRatio,
    minY,
    maxY,
    maxAvailableHeight,
  };
}

