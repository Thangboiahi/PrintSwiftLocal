'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Package, X } from 'lucide-react';
import {
  DEFAULT_EDGE_MARGIN,
  FLOATING_DOCK_SPRING_TRANSITION,
  FLOATING_DOCK_SYNC_EVENT,
  PND_HANDLE_DOCK_STORAGE_KEY,
  computeMiddleDockBand,
  cornerFromSideAndRatio,
  readPersistedDockState,
  resolveCollisionFreeDockPosition,
  unregisterFloatingDockSlot,
  type FloatingCornerId,
  type FloatingDockPersistedState,
  type FloatingDockSide,
} from '@/lib/map/floating-dock';

export interface DraggablePickNDropHandleProps {
  mapViewportRef: React.RefObject<HTMLDivElement | null>;
  isOpen: boolean;
  hasActivePins: boolean;
  /** Opens or expands the Pick N Drop interface; never clears an active route. */
  onToggle: () => void;
  /** Explicitly clears all Pick N Drop selections and exits Pick N Drop mode. */
  onClear?: () => void;
  isHeaderHiddenOrFullscreen?: boolean;
  /** True when the split-screen desktop sidebar is collapsed and the top-right expand tab is shown */
  isDesktopSidebarCollapsed?: boolean;
  /** Compact stage text shown while Pick N Drop is active or has pins (e.g. "Pin Dropoff (B)"). */
  stageLabel?: string | null;
}

const STORAGE_KEY = PND_HANDLE_DOCK_STORAGE_KEY;
const DRAG_THRESHOLD_PX = 6;

const DEFAULT_DOCK: FloatingDockPersistedState = {
  side: 'right',
  yRatio: 0,
};

function readPersistedDock(): FloatingDockPersistedState {
  return readPersistedDockState(STORAGE_KEY, DEFAULT_DOCK);
}

function savePersistedDock(dock: FloatingDockPersistedState) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(dock));
  } catch {
    // ignore storage errors
  }
}

function resolveStationaryMapContainer(
  refEl: HTMLElement | null
): HTMLElement | null {
  return refEl;
}

export function DraggablePickNDropHandle({
  mapViewportRef,
  isOpen,
  hasActivePins,
  onToggle,
  onClear,
  isHeaderHiddenOrFullscreen = false,
  isDesktopSidebarCollapsed = false,
  stageLabel = null,
}: DraggablePickNDropHandleProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const dockRef = useRef<FloatingDockPersistedState>(DEFAULT_DOCK);
  const [dockSide, setDockSide] = useState<FloatingDockSide>(DEFAULT_DOCK.side);
  const [dockCorner, setDockCorner] = useState<FloatingCornerId>('top-right');
  const [coords, setCoords] = useState<{ x: number; y: number }>({
    x: DEFAULT_EDGE_MARGIN,
    y: DEFAULT_EDGE_MARGIN,
  });
  const coordsRef = useRef<{ x: number; y: number }>({
    x: DEFAULT_EDGE_MARGIN,
    y: DEFAULT_EDGE_MARGIN,
  });
  const [isDragging, setIsDragging] = useState(false);
  const suppressNextClickRef = useRef(false);

  const isActiveChip = isOpen || hasActivePins;

  const dragSessionRef = useRef<{
    active: boolean;
    pointerId: number | null;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  }>({
    active: false,
    pointerId: null,
    startClientX: 0,
    startClientY: 0,
    originX: DEFAULT_EDGE_MARGIN,
    originY: DEFAULT_EDGE_MARGIN,
    moved: false,
  });

  const computeAndCommitDock = useCallback(
    (
      targetDock: FloatingDockPersistedState,
      explicitLocalY?: number,
      commitSlot = true
    ) => {
      const container = resolveStationaryMapContainer(mapViewportRef.current);
      const chip = containerRef.current;
      const vh =
        typeof window !== 'undefined' && window.innerHeight > 0
          ? window.innerHeight
          : container?.clientHeight || 720;
      const containerW =
        container?.clientWidth ||
        (typeof window !== 'undefined' ? window.innerWidth : 360);
      const containerH = container?.clientHeight || vh;
      const containerTop = container
        ? Math.round(container.getBoundingClientRect().top)
        : 0;
      const chipW = chip?.offsetWidth || (isActiveChip ? 176 : 44);
      const chipH = chip?.offsetHeight || 44;

      const resolved = resolveCollisionFreeDockPosition(
        {
          id: 'pnd-handle',
          side: targetDock.side,
          desiredLocalY: explicitLocalY,
          bandRatio: targetDock.yRatio,
          controlWidth: chipW,
          controlHeight: chipH,
          containerWidth: containerW,
          containerHeight: containerH,
          viewportHeight: vh,
          containerViewportTop: containerTop,
        },
        commitSlot
      );

      coordsRef.current = { x: resolved.x, y: resolved.y };
      setDockSide(resolved.side);
      setDockCorner(cornerFromSideAndRatio(resolved.side, resolved.yRatio));
      setCoords((prev) =>
        prev.x === resolved.x && prev.y === resolved.y
          ? prev
          : { x: resolved.x, y: resolved.y }
      );
      return resolved;
    },
    [mapViewportRef, isActiveChip]
  );

  useEffect(() => {
    const host = resolveStationaryMapContainer(mapViewportRef.current);
    setPortalHost(host);

    const initial = readPersistedDock();
    dockRef.current = initial;

    const syncDock = () => {
      if (dragSessionRef.current.active) return;
      computeAndCommitDock(dockRef.current, undefined, true);
    };

    syncDock();
    const rafId = window.requestAnimationFrame(syncDock);

    const handlePeerSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ sourceId?: string }>).detail;
      if (detail?.sourceId === 'pnd-handle') return;
      if (dragSessionRef.current.active) return;
      const shouldCommit = detail?.sourceId === 'discovery-header-sync';
      computeAndCommitDock(dockRef.current, undefined, shouldCommit);
    };

    const handleLayoutShiftSync = () => {
      if (dragSessionRef.current.active) return;
      window.requestAnimationFrame(syncDock);
      window.setTimeout(syncDock, 180);
    };

    window.addEventListener('resize', syncDock);
    window.addEventListener('orientationchange', syncDock);
    window.addEventListener(FLOATING_DOCK_SYNC_EVENT, handlePeerSync);
    window.addEventListener('dd:explore-selection-change', handleLayoutShiftSync);
    window.addEventListener(
      'printswift:announcement-dismissed',
      handleLayoutShiftSync
    );
    window.addEventListener('printswift:banner-dismissed', handleLayoutShiftSync);

    let ro: ResizeObserver | null = null;
    if (host && typeof ResizeObserver !== 'undefined') {
      let lastW = host.clientWidth;
      let lastH = host.clientHeight;
      ro = new ResizeObserver(() => {
        const nextW = host.clientWidth;
        const nextH = host.clientHeight;
        if (Math.abs(nextW - lastW) > 1 || Math.abs(nextH - lastH) > 1) {
          lastW = nextW;
          lastH = nextH;
          syncDock();
        }
      });
      ro.observe(host);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncDock);
      window.removeEventListener('orientationchange', syncDock);
      window.removeEventListener(FLOATING_DOCK_SYNC_EVENT, handlePeerSync);
      window.removeEventListener(
        'dd:explore-selection-change',
        handleLayoutShiftSync
      );
      window.removeEventListener(
        'printswift:announcement-dismissed',
        handleLayoutShiftSync
      );
      window.removeEventListener(
        'printswift:banner-dismissed',
        handleLayoutShiftSync
      );
      ro?.disconnect();
      unregisterFloatingDockSlot('pnd-handle');
    };
  }, [computeAndCommitDock, mapViewportRef]);

  // Re-sync horizontal width & vertical lane when open/pins badge, header, or sidebar state changes
  useEffect(() => {
    if (dragSessionRef.current.active) return;
    const timer = window.setTimeout(() => {
      computeAndCommitDock(dockRef.current, undefined, true);
    }, 16);
    const settleTimer = window.setTimeout(() => {
      computeAndCommitDock(dockRef.current, undefined, true);
    }, 360);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(settleTimer);
    };
  }, [
    isOpen,
    hasActivePins,
    stageLabel,
    isHeaderHiddenOrFullscreen,
    isDesktopSidebarCollapsed,
    computeAndCommitDock,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    suppressNextClickRef.current = false;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }

    dragSessionRef.current = {
      active: true,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: coordsRef.current.x,
      originY: coordsRef.current.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const session = dragSessionRef.current;
    if (!session.active || session.pointerId !== e.pointerId) return;
    e.stopPropagation();

    const dx = e.clientX - session.startClientX;
    const dy = e.clientY - session.startClientY;

    if (!session.moved) {
      if (Math.hypot(dx, dy) <= DRAG_THRESHOLD_PX) {
        return;
      }
      session.moved = true;
      setIsDragging(true);
    }

    const container = resolveStationaryMapContainer(mapViewportRef.current);
    const chip = containerRef.current;
    const containerW =
      container?.clientWidth ||
      (typeof window !== 'undefined' ? window.innerWidth : 360);
    const containerH =
      container?.clientHeight ||
      (typeof window !== 'undefined' ? window.innerHeight : 720);
    const containerTop = container
      ? Math.round(container.getBoundingClientRect().top)
      : 0;
    const chipW = chip?.offsetWidth || (isActiveChip ? 176 : 44);
    const chipH = chip?.offsetHeight || 44;
    const band = computeMiddleDockBand(
      containerH,
      chipH,
      containerTop,
      dockRef.current.side
    );

    const nextX = Math.max(
      DEFAULT_EDGE_MARGIN,
      Math.min(containerW - chipW - DEFAULT_EDGE_MARGIN, session.originX + dx)
    );
    const nextY = Math.max(
      DEFAULT_EDGE_MARGIN,
      Math.min(band.maxY, session.originY + dy)
    );

    const nextCoords = { x: Math.round(nextX), y: Math.round(nextY) };
    coordsRef.current = nextCoords;
    setCoords(nextCoords);
  };

  const finishPointer = (
    e: React.PointerEvent<HTMLElement>,
    cancelled: boolean
  ) => {
    const session = dragSessionRef.current;
    if (!session.active || session.pointerId !== e.pointerId) return;
    e.stopPropagation();

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    const wasMoved = session.moved;
    session.active = false;
    session.pointerId = null;
    session.moved = false;
    setIsDragging(false);

    if (!wasMoved) {
      if (cancelled) {
        suppressNextClickRef.current = false;
      }
      return;
    }

    suppressNextClickRef.current = true;
    window.setTimeout(() => {
      suppressNextClickRef.current = false;
    }, 220);

    // Snap smoothly to nearest of the 4 viewport corners within safe map bounds
    const container = resolveStationaryMapContainer(mapViewportRef.current);
    const chip = containerRef.current;
    const containerW =
      container?.clientWidth ||
      (typeof window !== 'undefined' ? window.innerWidth : 360);
    const containerH =
      container?.clientHeight ||
      (typeof window !== 'undefined' ? window.innerHeight : 720);
    const containerTop = container
      ? Math.round(container.getBoundingClientRect().top)
      : 0;
    const chipW = chip?.offsetWidth || (isActiveChip ? 176 : 44);
    const chipH = chip?.offsetHeight || 44;
    const centerX = coordsRef.current.x + chipW / 2;
    const nextSide: FloatingDockSide =
      centerX < containerW / 2 ? 'left' : 'right';

    const band = computeMiddleDockBand(
      containerH,
      chipH,
      containerTop,
      nextSide
    );
    const midY = (band.minY + band.maxY) / 2;
    const nextYRatio: 0 | 1 = coordsRef.current.y > midY ? 1 : 0;

    const resolved = computeAndCommitDock(
      { side: nextSide, yRatio: nextYRatio },
      undefined,
      true
    );

    const nextDock: FloatingDockPersistedState = {
      side: resolved.side,
      yRatio: resolved.yRatio,
    };
    dockRef.current = nextDock;
    savePersistedDock(nextDock);
  };

  const handleMainClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    onToggle();
  };

  const handleClearClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    suppressNextClickRef.current = false;
    if (onClear) {
      onClear();
    } else {
      onToggle();
    }
  };

  const handleNode = (
    <div
      ref={containerRef}
      data-testid="draggable-pnd-map-handle-shell"
      data-dock-side={dockSide}
      data-dock-corner={dockCorner}
      data-pnd-open={isOpen ? 'true' : 'false'}
      style={{
        left: `${coords.x}px`,
        top: `${coords.y}px`,
        touchAction: 'none',
        transition: isDragging ? 'none' : FLOATING_DOCK_SPRING_TRANSITION,
        willChange: 'left, top',
      }}
      className={`pointer-events-auto absolute z-[29] h-11 min-h-[44px] min-w-[44px] rounded-full flex items-center select-none backdrop-blur-md shadow-lg border ${
        isActiveChip ? 'pl-1.5 pr-1 gap-1' : 'w-11 justify-center px-0'
      } ${
        isDragging
          ? 'cursor-grabbing scale-105'
          : 'cursor-pointer hover:scale-[1.02]'
      } ${
        isActiveChip
          ? 'bg-emerald-600/95 text-white border-emerald-300 ring-2 ring-emerald-400/50'
          : 'bg-[var(--ps-surface)]/92 text-[var(--ps-text)] border-emerald-500/60 hover:border-emerald-500'
      }`}
    >
      <button
        type="button"
        data-testid="draggable-pnd-map-handle"
        data-tour="explore-pnd-handle"
        data-pnd-open={isOpen ? 'true' : 'false'}
        data-dock-side={dockSide}
        data-dock-corner={dockCorner}
        aria-pressed={isOpen}
        aria-label={
          isActiveChip
            ? 'Open Pick N Drop route planner'
            : 'Pick N Drop'
        }
        title={
          isActiveChip
            ? 'Tap to open Pick N Drop planner (drag to snap to any corner)'
            : 'Pick N Drop (tap to open, drag to snap to any corner)'
        }
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointer(e, false)}
        onPointerCancel={(e) => finishPointer(e, true)}
        onClick={handleMainClick}
        style={{ touchAction: 'none' }}
        className={`h-full min-h-[44px] flex items-center justify-center cursor-pointer focus:outline-none ${
          isActiveChip ? 'gap-1.5 px-1' : 'w-11'
        }`}
      >
        <span
          className={`relative flex h-7 w-7 items-center justify-center rounded-full shrink-0 ${
            isActiveChip
              ? 'bg-white/20 text-white'
              : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
          }`}
        >
          <Package className="w-4 h-4 stroke-[2.25]" aria-hidden="true" />
          {hasActivePins && !isOpen && (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-emerald-700"
            />
          )}
        </span>

        {isActiveChip && (
          <span
            data-testid="pnd-map-handle-stage"
            className="max-w-[148px] truncate text-[11px] font-bold tracking-tight whitespace-nowrap leading-none"
          >
            {stageLabel || 'Pick N Drop'}
          </span>
        )}
      </button>

      {isActiveChip && (
        <button
          type="button"
          data-testid="pnd-handle-clear-btn"
          aria-label="Clear Pick N Drop route and exit"
          title="Clear Pick N Drop selection and exit"
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={handleClearClick}
          className="ml-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/25 hover:bg-black/40 text-white transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );

  if (portalHost) {
    return createPortal(handleNode, portalHost);
  }

  return handleNode;
}

export default DraggablePickNDropHandle;

