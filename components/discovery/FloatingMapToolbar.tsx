'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BedDouble,
  Briefcase,
  Building2,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Crosshair,
  GripVertical,
  Home,
  Info,
  Landmark,
  Layers,
  Loader2,
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Moon,
  Move,
  Package,
  Palette,
  PenTool,
  Printer,
  Ruler,
  ShoppingBag,
  Sliders,
  Sparkles,
  Sun,
  Trophy,
  Utensils,
  Wrench,
} from 'lucide-react';
import {
  BaseMapType,
  ListingCategory,
  MapAppearanceVariant,
  MapStyleOption,
  MapToolbarPosition,
  MobileSheetState,
} from '@/lib/types';
import { CATEGORY_LABELS } from '@/lib/rules';
import {
  EXPLORE_MAP_PRESETS,
  useExploreMapPreset,
  useSimpleMode,
} from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { MAP_LAYER_MODE_OPTIONS, type MapLayerMode } from '@/lib/maps/layer-mode';
import {
  DEFAULT_EDGE_MARGIN,
  FLOATING_DOCK_SPRING_TRANSITION,
  FLOATING_DOCK_SYNC_EVENT,
  MAP_TOOLBAR_DOCK_STORAGE_KEY,
  computeMiddleDockBand,
  readPersistedDockState,
  resolveCollisionFreeDockPosition,
  unregisterFloatingDockSlot,
  type FloatingDockPersistedState,
  type FloatingDockSide,
} from '@/lib/map/floating-dock';

const TOOLBAR_STORAGE_KEY = 'printswift_local_map_toolbar_pos_v3';
const TOOLBAR_DOCK_STORAGE_KEY = MAP_TOOLBAR_DOCK_STORAGE_KEY;
const TOOLBAR_COLLAPSED_STORAGE_KEY = 'printswift_local_map_toolbar_collapsed_v3';
const TOOLBAR_DRAG_THRESHOLD_PX = 6;

const DEFAULT_TOOLBAR_DOCK: FloatingDockPersistedState = {
  side: 'right',
  yRatio: 0,
};

function resolveStationaryMapContainer(
  refEl: HTMLElement | null
): HTMLElement | null {
  return refEl;
}

const POSITION_LABELS: Record<MapToolbarPosition, string> = {
  'top-left': 'Top Left',
  'top-center': 'Top Centre',
  'top-right': 'Top Right',
  'bottom-left': 'Bottom Left',
  'bottom-center': 'Bottom Centre',
  'bottom-right': 'Bottom Right',
};

const CATEGORY_COLORS: Record<ListingCategory, string> = {
  business: '#0284c7',
  service: '#7c3aed',
  real_estate: '#059669',
  sports: '#ea580c',
  public_place: '#dc2626',
};

interface DynamicCategoryRow {
  id: string;
  name: string;
  slug?: string | null;
  type?: string | null;
  color_bg?: string | null;
}

function CategoryIcon({
  category,
  className = 'w-3.5 h-3.5',
}: {
  category: ListingCategory;
  className?: string;
}) {
  switch (category) {
    case 'business':
      return <Briefcase className={className} />;
    case 'service':
      return <Wrench className={className} />;
    case 'real_estate':
      return <Home className={className} />;
    case 'sports':
      return <Trophy className={className} />;
    case 'public_place':
      return <Landmark className={className} />;
    default:
      return <Building2 className={className} />;
  }
}

interface FloatingMapToolbarProps {
  mapViewportRef: React.RefObject<HTMLDivElement | null>;
  mapAppearance: MapAppearanceVariant;
  onChangeMapAppearance: (variant: MapAppearanceVariant) => void;
  baseMapType: BaseMapType;
  onChangeBaseMapType: (style: MapStyleOption) => void;
  useVectorStylePreview: boolean;
  onToggleVectorStylePreview: () => void;
  onOpenCloudConfigModal: () => void;
  isDrawToolboxOpen: boolean;
  onToggleDrawToolbox: () => void;
  drawnShapesCount: number;
  isFullscreenMap: boolean;
  onToggleFullscreenMap: () => void;
  onLocateMe: () => void;
  isLocating?: boolean;
  hasCustomDefaultCenter?: boolean;
  mobileBottomOffsetClass?: string;
  mobileSheetState?: MobileSheetState;
  verifiedBoostedOnly?: boolean;
  onToggleVerifiedBoostedOnly?: () => void;
  selectedVertical?: string;
  hideOtherVerticalPins?: boolean;
  onToggleHideOtherVerticalPins?: () => void;
  hideAllListingPins?: boolean;
  onToggleHideAllListingPins?: () => void;
  showCustomUserMarkers?: boolean;
  onToggleShowCustomUserMarkers?: () => void;
  showCivicOnMap?: boolean;
  showCivicInList?: boolean;
  totalCivicPinsCount?: number;
  onChangeCivicVisibility?: (next: { map: boolean; list: boolean }) => void;
  onLocateNearestEmergency?: () => void;
  activeVerticalAttributes?: string[];
  onToggleVerticalAttribute?: (attrKey: string) => void;
  isMobileLandscape?: boolean;
  isSplitScreen?: boolean;
  hasSelectedListing?: boolean;
  hasActivePolygonEdits?: boolean;
  isHidden?: boolean;
  isDesktopSidebarCollapsed?: boolean;
  onPositionChange?: (pos: MapToolbarPosition) => void;
  isPickNDropOpen?: boolean;
  onTogglePickNDrop?: () => void;
  /** v40r: 3-mode layer selector (Automatic / Map (Data Saver) / Satellite) */
  layerMode?: MapLayerMode;
  onChangeLayerMode?: (mode: MapLayerMode) => void;
  /** v40r: Real Estate "Schools & Clinics" essentials overlay */
  showEssentialsOverlay?: boolean;
  onToggleEssentialsOverlay?: () => void;
  /** Opens filter modal ONLY when top Search & Filter bar is hidden (fullscreen or scrolled away) */
  onOpenFilterModal?: () => void;
  activeFilterCount?: number;
  /** v42f: Auto-search on pan & 3D tilt controls consolidated inside Layers popover */
  autoSearchArea?: boolean;
  onToggleAutoSearchArea?: (next: boolean) => void;
  is3DTilt?: boolean;
  onToggle3DTilt?: () => void;
}

export function FloatingMapToolbar({
  mapViewportRef,
  mapAppearance,
  onChangeMapAppearance,
  baseMapType,
  onChangeBaseMapType,
  useVectorStylePreview,
  onToggleVectorStylePreview,
  onOpenCloudConfigModal,
  isDrawToolboxOpen,
  onToggleDrawToolbox,
  drawnShapesCount,
  isFullscreenMap,
  onToggleFullscreenMap,
  onLocateMe,
  isLocating = false,
  hasCustomDefaultCenter = false,
  mobileSheetState = 'partial',
  isMobileLandscape = false,
  isSplitScreen = false,
  hasSelectedListing = false,
  hasActivePolygonEdits = false,
  isHidden = false,
  isDesktopSidebarCollapsed = false,
  onPositionChange,
  isPickNDropOpen = false,
  onTogglePickNDrop,
  layerMode = 'auto',
  onChangeLayerMode,
  showEssentialsOverlay = false,
  onToggleEssentialsOverlay,
  onOpenFilterModal,
  activeFilterCount = 0,
  autoSearchArea = false,
  onToggleAutoSearchArea,
  is3DTilt = false,
  onToggle3DTilt,
  verifiedBoostedOnly = false,
  onToggleVerifiedBoostedOnly,
  selectedVertical = 'all',
  hideOtherVerticalPins = false,
  onToggleHideOtherVerticalPins,
  hideAllListingPins = false,
  onToggleHideAllListingPins,
  showCustomUserMarkers = true,
  onToggleShowCustomUserMarkers,
  showCivicOnMap = true,
  showCivicInList = false,
  totalCivicPinsCount = 0,
  onChangeCivicVisibility,
  onLocateNearestEmergency,
  activeVerticalAttributes = [],
  onToggleVerticalAttribute,
}: FloatingMapToolbarProps) {
  const [simpleMode] = useSimpleMode();
  const [exploreMapPreset, setExploreMapPreset] = useExploreMapPreset();
  const [position, setPosition] = useState<MapToolbarPosition>('top-right');
  const [isCollapsed, setIsCollapsed] = useState<boolean>(true);
  const isCollapsedRef = useRef<boolean>(true);
  isCollapsedRef.current = isCollapsed;
  const hasHydratedDockRef = useRef<boolean>(false);
  const onPositionChangeRef = useRef(onPositionChange);
  onPositionChangeRef.current = onPositionChange;

  const [activePopover, setActivePopover] = useState<
    'preset' | 'style' | 'basemap' | 'legend' | 'position' | null
  >(null);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (activePopover !== null) {
      document.body.classList.add('dd-map-popover-open');
    } else {
      document.body.classList.remove('dd-map-popover-open');
    }
    return () => {
      document.body.classList.remove('dd-map-popover-open');
    };
  }, [activePopover]);
  const [categories, setCategories] = useState<DynamicCategoryRow[]>([]);
  const [isLoadingCategories, setIsLoadingCategories] = useState<boolean>(true);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const dragSuppressClickRef = useRef<boolean>(false);

  const dockRef = useRef<FloatingDockPersistedState>(DEFAULT_TOOLBAR_DOCK);
  const [dockState, setDockState] =
    useState<FloatingDockPersistedState>(DEFAULT_TOOLBAR_DOCK);
  const [coords, setCoords] = useState<{ x: number; y: number }>({
    x: DEFAULT_EDGE_MARGIN,
    y: 66,
  });
  const coordsRef = useRef<{ x: number; y: number }>({
    x: DEFAULT_EDGE_MARGIN,
    y: 66,
  });
  const [dynamicMaxHeightPx, setDynamicMaxHeightPx] = useState<number | null>(
    null
  );
  const [isDragging, setIsDragging] = useState(false);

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
    originY: 66,
    moved: false,
  });

  // Fetch live categories from Supabase categories table
  useEffect(() => {
    let active = true;
    async function loadCategories() {
      if (!isSupabaseConfigured()) {
        if (active) setIsLoadingCategories(false);
        return;
      }
      setIsLoadingCategories(true);
      try {
        const { data, error } = await supabase.from('categories').select('*');
        if (!error && Array.isArray(data) && active) {
          setCategories(data as DynamicCategoryRow[]);
        }
      } catch {
        // Fallback safely if fetch fails
      } finally {
        if (active) setIsLoadingCategories(false);
      }
    }
    void loadCategories();
    return () => {
      active = false;
    };
  }, []);

  const computeAndCommitDock = useCallback(
    (
      targetDock: FloatingDockPersistedState,
      explicitLocalY?: number,
      commitSlot = true
    ) => {
      const container = resolveStationaryMapContainer(mapViewportRef.current);
      const el = toolbarRef.current;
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
      const collapsedNow = isCollapsedRef.current;
      const ctrlW = el?.offsetWidth || (collapsedNow ? 44 : 48);
      const ctrlH = el?.offsetHeight || (collapsedNow ? 44 : 210);

      const resolved = resolveCollisionFreeDockPosition(
        {
          id: 'map-toolbox',
          side: targetDock.side,
          desiredLocalY: explicitLocalY,
          bandRatio: targetDock.yRatio,
          controlWidth: ctrlW,
          controlHeight: ctrlH,
          containerWidth: containerW,
          containerHeight: containerH,
          viewportHeight: vh,
          containerViewportTop: containerTop,
        },
        commitSlot
      );

      coordsRef.current = { x: resolved.x, y: resolved.y };
      setDynamicMaxHeightPx((prev) =>
        prev === resolved.maxAvailableHeight ? prev : resolved.maxAvailableHeight
      );
      setDockState((prev) =>
        prev.side === resolved.side && prev.yRatio === resolved.yRatio
          ? prev
          : { side: resolved.side, yRatio: resolved.yRatio }
      );
      setCoords((prev) =>
        prev.x === resolved.x && prev.y === resolved.y
          ? prev
          : { x: resolved.x, y: resolved.y }
      );
      return resolved;
    },
    [mapViewportRef]
  );

  // Hydrate persisted toolbar position once after mount; never reset isCollapsed when user expands/collapses
  useEffect(() => {
    const host = resolveStationaryMapContainer(mapViewportRef.current);
    setPortalHost(host);

    if (!hasHydratedDockRef.current) {
      hasHydratedDockRef.current = true;
      try {
        const savedPos = localStorage.getItem(
          TOOLBAR_STORAGE_KEY
        ) as MapToolbarPosition | null;
        const savedDock = readPersistedDockState(
          TOOLBAR_DOCK_STORAGE_KEY,
          DEFAULT_TOOLBAR_DOCK
        );

        if (localStorage.getItem(TOOLBAR_DOCK_STORAGE_KEY)) {
          dockRef.current = savedDock;
          const derivedPos: MapToolbarPosition =
            savedDock.side === 'left'
              ? savedDock.yRatio > 0.5
                ? 'bottom-left'
                : 'top-left'
              : savedDock.yRatio > 0.5
                ? 'bottom-right'
                : 'top-right';
          setPosition(derivedPos);
          onPositionChangeRef.current?.(derivedPos);
        } else if (savedPos && POSITION_LABELS[savedPos]) {
          setPosition(savedPos);
          onPositionChangeRef.current?.(savedPos);
          dockRef.current = {
            side: savedPos.endsWith('left') ? 'left' : 'right',
            yRatio: savedPos.startsWith('bottom') ? 1 : 0,
          };
        } else {
          dockRef.current = DEFAULT_TOOLBAR_DOCK;
          setPosition('top-right');
          onPositionChangeRef.current?.('top-right');
        }
      } catch {
        // ignore storage access errors
      }
    }

    const syncDock = () => {
      if (dragSessionRef.current.active) return;
      computeAndCommitDock(dockRef.current, undefined, true);
    };

    syncDock();
    const rafId = window.requestAnimationFrame(syncDock);

    const handlePeerSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ sourceId?: string }>).detail;
      if (detail?.sourceId === 'map-toolbox') return;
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
      unregisterFloatingDockSlot('map-toolbox');
    };
  }, [computeAndCommitDock, mapViewportRef]);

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
    isCollapsed,
    isHidden,
    isFullscreenMap,
    isDesktopSidebarCollapsed,
    mobileSheetState,
    hasSelectedListing,
    isPickNDropOpen,
    computeAndCommitDock,
  ]);

  const updateToolbarPosition = (nextPos: MapToolbarPosition) => {
    setPosition(nextPos);
    onPositionChange?.(nextPos);
    const nextSide: FloatingDockSide = nextPos.endsWith('left')
      ? 'left'
      : 'right';
    const nextYRatio: 0 | 1 = nextPos.startsWith('bottom') ? 1 : 0;
    const nextDock: FloatingDockPersistedState = {
      side: nextSide,
      yRatio: nextYRatio,
    };
    dockRef.current = nextDock;
    computeAndCommitDock(nextDock, undefined, true);
    try {
      localStorage.setItem(TOOLBAR_STORAGE_KEY, nextPos);
      localStorage.setItem(TOOLBAR_DOCK_STORAGE_KEY, JSON.stringify(nextDock));
    } catch {
      // ignore
    }
  };

  const updateCollapsedState = (nextCollapsed: boolean) => {
    isCollapsedRef.current = nextCollapsed;
    setIsCollapsed(nextCollapsed);
    if (nextCollapsed) {
      setActivePopover(null);
    }
    try {
      localStorage.setItem(
        TOOLBAR_COLLAPSED_STORAGE_KEY,
        nextCollapsed ? 'true' : 'false'
      );
    } catch {
      // ignore
    }
  };

  // Close open popover when clicking outside toolbar or pressing Escape
  useEffect(() => {
    if (!activePopover) return;
    const handleOutside = (ev: MouseEvent) => {
      if (
        toolbarRef.current &&
        !toolbarRef.current.contains(ev.target as Node)
      ) {
        setActivePopover(null);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setActivePopover(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [activePopover]);

  const handleToolbarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragSuppressClickRef.current = false;
    // Do not start dragging when interacting with inner popover content
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('[role="dialog"]')) return;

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

  const handleToolbarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session.active || session.pointerId !== e.pointerId) return;
    e.stopPropagation();

    const dx = e.clientX - session.startClientX;
    const dy = e.clientY - session.startClientY;

    if (!session.moved) {
      if (Math.hypot(dx, dy) <= TOOLBAR_DRAG_THRESHOLD_PX) {
        return;
      }
      session.moved = true;
      dragSuppressClickRef.current = true;
      setIsDragging(true);
      setActivePopover(null);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    const container = resolveStationaryMapContainer(mapViewportRef.current);
    const el = toolbarRef.current;
    const containerW =
      container?.clientWidth ||
      (typeof window !== 'undefined' ? window.innerWidth : 360);
    const containerH =
      container?.clientHeight ||
      (typeof window !== 'undefined' ? window.innerHeight : 720);
    const containerTop = container
      ? Math.round(container.getBoundingClientRect().top)
      : 0;
    const ctrlW = el?.offsetWidth || 44;
    const ctrlH = el?.offsetHeight || 44;
    const band = computeMiddleDockBand(
      containerH,
      ctrlH,
      containerTop,
      dockRef.current.side
    );

    const nextX = Math.max(
      DEFAULT_EDGE_MARGIN,
      Math.min(containerW - ctrlW - DEFAULT_EDGE_MARGIN, session.originX + dx)
    );
    const nextY = Math.max(
      DEFAULT_EDGE_MARGIN,
      Math.min(band.maxY, session.originY + dy)
    );

    const nextCoords = { x: Math.round(nextX), y: Math.round(nextY) };
    coordsRef.current = nextCoords;
    setCoords(nextCoords);
  };

  const finishToolbarPointer = (e: React.PointerEvent<HTMLDivElement>) => {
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
      dragSuppressClickRef.current = false;
      return;
    }

    window.setTimeout(() => {
      dragSuppressClickRef.current = false;
    }, 180);

    const container = resolveStationaryMapContainer(mapViewportRef.current);
    const el = toolbarRef.current;
    const containerW =
      container?.clientWidth ||
      (typeof window !== 'undefined' ? window.innerWidth : 360);
    const containerH =
      container?.clientHeight ||
      (typeof window !== 'undefined' ? window.innerHeight : 720);
    const containerTop = container
      ? Math.round(container.getBoundingClientRect().top)
      : 0;
    const ctrlW = el?.offsetWidth || 44;
    const ctrlH = el?.offsetHeight || 44;
    const centerX = coordsRef.current.x + ctrlW / 2;
    const nextSide: FloatingDockSide =
      centerX < containerW / 2 ? 'left' : 'right';

    const band = computeMiddleDockBand(
      containerH,
      ctrlH,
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
    const mappedPosition: MapToolbarPosition =
      resolved.side === 'left'
        ? resolved.yRatio > 0.5
          ? 'bottom-left'
          : 'top-left'
        : resolved.yRatio > 0.5
          ? 'bottom-right'
          : 'top-right';
    setPosition(mappedPosition);
    onPositionChange?.(mappedPosition);

    try {
      localStorage.setItem(TOOLBAR_STORAGE_KEY, mappedPosition);
      localStorage.setItem(TOOLBAR_DOCK_STORAGE_KEY, JSON.stringify(nextDock));
    } catch {
      // ignore
    }
  };

  const isHorizontalLayout =
    position === 'top-center' ||
    position === 'bottom-center' ||
    isMobileLandscape;

  // When mobile bottom sheet is expanded (78% height), force horizontal compact flow on <lg
  // so an expanded toolbar at top-left/top-right never overlaps the sheet below
  const forceCompactMobileRow = mobileSheetState === 'expanded';

  // Compute maximum width containment relative to explore-map-viewport
  const getMaxWidthClasses = (): string => {
    if (isCollapsed) return '';
    if (isMobileLandscape) {
      if (position === 'top-center' || position === 'bottom-center') {
        return 'max-w-[calc(100%-20px)]';
      }
      return isDrawToolboxOpen
        ? 'max-w-[calc(100%-300px)]'
        : 'max-w-[calc(100%-76px)]';
    }
    return 'max-w-[calc(100%-20px)]';
  };

  // Compute maximum height containment relative to explore-map-viewport so vertical toolbars
  // never overflow into bottom sheets, floating selected-listing cards, or map attribution
  const getMaxHeightClasses = (): string => {
    if (isCollapsed) return '';
    if (isHorizontalLayout) {
      return 'max-h-[calc(100%-20px)]';
    }
    if (forceCompactMobileRow) {
      return 'max-h-[calc(20%-12px)] lg:max-h-[calc(100%-36px)]';
    }
    if (isFullscreenMap) {
      if (hasSelectedListing) {
        return position.endsWith('left')
          ? 'max-h-[calc(100%-236px)]'
          : 'max-h-[calc(100%-224px)] sm:max-h-[calc(100%-36px)]';
      }
      return 'max-h-[calc(100%-96px)] lg:max-h-[calc(100%-36px)]';
    }
    if (isSplitScreen) {
      if (hasSelectedListing && position.endsWith('left')) {
        return 'max-h-[calc(100%-240px)]';
      }
      return 'max-h-[calc(100%-36px)]';
    }
    // Portrait bottom-sheet layout (mobile-portrait 390x844 and tablet-portrait 768x1024)
    if (hasSelectedListing && mobileSheetState === 'collapsed') {
      return 'max-h-[calc(100%-296px)] sm:max-h-[calc(100%-312px)] lg:max-h-[calc(100%-36px)]';
    }
    if (mobileSheetState === 'partial') {
      return 'max-h-[calc(48%-24px)] lg:max-h-[calc(100%-36px)]';
    }
    return 'max-h-[calc(100%-156px)] lg:max-h-[calc(100%-36px)]';
  };

  const getPopoverAlignClasses = (): string => {
    const openUpward =
      position.startsWith('bottom') || dockState.yRatio > 0.55;
    const isRightSide = dockState.side === 'right';

    // When toolbar is rendered horizontally, open popover directly below/above the horizontal strip
    if (isHorizontalLayout) {
      const verticalPos = openUpward ? 'bottom-full mb-2' : 'top-full mt-2';
      if (isRightSide) {
        return `${verticalPos} right-0`;
      }
      return `${verticalPos} left-0`;
    }

    // When toolbar is rendered vertically on the left or right edge, open popover inward
    // to the side of the vertical bar so it stays inside the open map viewport
    const sidePos = isRightSide ? 'right-full mr-2' : 'left-full ml-2';
    const vertEdge = openUpward ? 'bottom-0' : 'top-0';

    if (forceCompactMobileRow) {
      const mobileVert = openUpward ? 'bottom-full mb-2' : 'top-full mt-2';
      const mobileHoriz = isRightSide ? 'right-0' : 'left-0';
      return `${mobileVert} ${mobileHoriz} lg:top-0 lg:bottom-auto lg:mt-0 lg:mb-0 ${
        isRightSide
          ? 'lg:right-full lg:left-auto lg:mr-2'
          : 'lg:left-full lg:right-auto lg:ml-2'
      }`;
    }

    return `${vertEdge} ${sidePos}`;
  };

  const btnSizeClass =
    'w-9 h-9 flex items-center justify-center shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]';
  const toolbarIconClass = 'w-4 h-4 shrink-0';
  const showEditTools =
    !simpleMode &&
    (hasActivePolygonEdits || isDrawToolboxOpen || drawnShapesCount > 0);

  const toolbarNode = (
    <div
      ref={toolbarRef}
      data-testid="floating-map-toolbar"
      data-tour="explore-toolbox"
      data-position={position}
      data-dock-side={dockState.side}
      data-collapsed={isCollapsed ? 'true' : 'false'}
      style={{
        left: `${coords.x}px`,
        top: `${coords.y}px`,
        maxHeight:
          !isCollapsed && !isHorizontalLayout && dynamicMaxHeightPx !== null
            ? `${dynamicMaxHeightPx}px`
            : undefined,
        touchAction: 'none',
        transition: isDragging ? 'none' : FLOATING_DOCK_SPRING_TRANSITION,
        willChange: 'left, top',
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={handleToolbarPointerDown}
      onPointerMove={handleToolbarPointerMove}
      onPointerUp={finishToolbarPointer}
      onPointerCancel={finishToolbarPointer}
      className={`absolute ${activePopover !== null ? 'z-[65]' : 'z-[28]'} flex flex-col pointer-events-auto select-none ${
        isDragging ? 'cursor-grabbing scale-[1.02]' : 'cursor-grab'
      } ${getMaxWidthClasses()} ${
        !isCollapsed && !isHorizontalLayout && dynamicMaxHeightPx !== null
          ? ''
          : getMaxHeightClasses()
      }`}
      role="toolbar"
      aria-label="Floating map utilities toolbar"
    >
      <div className="flex flex-col min-h-0 max-h-full">
      {isCollapsed ? (
        /* COLLAPSED STATE: Right-edge glassmorphic Map Layers toggle (+ Filter button strictly when top bar is hidden/fullscreen) */
        <div className="flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (dragSuppressClickRef.current) return;
              updateCollapsedState(false);
            }}
            title={
              drawnShapesCount > 0
                ? `Map Layers & Tools (${POSITION_LABELS[position]}, ${drawnShapesCount} ${drawnShapesCount === 1 ? 'drawing' : 'drawings'}) — Click to open or drag to dock`
                : `Map Layers & Tools (${POSITION_LABELS[position]}) — Click to open or drag to dock`
            }
            aria-label={
              drawnShapesCount > 0
                ? `Open map layers and tools (${drawnShapesCount} ${drawnShapesCount === 1 ? 'drawing' : 'drawings'})`
                : 'Open map layers and tools'
            }
            aria-expanded={false}
            data-testid="map-toolbar-expand-btn"
            className="w-11 h-11 min-w-[44px] min-h-[44px] relative flex items-center justify-center shrink-0 rounded-2xl bg-[var(--ps-surface)]/92 backdrop-blur-md border border-[var(--ps-border)] shadow-md text-[var(--ps-text)] hover:text-[var(--ps-accent)] hover:border-[var(--ps-accent)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] transition-all cursor-pointer"
          >
            <Layers className="w-4 h-4 shrink-0 text-[var(--ps-accent)]" />
            {drawnShapesCount > 0 && (
              <span
                data-testid="map-toolbar-collapsed-draw-count-badge"
                className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-1 rounded-full bg-theme-primary text-[hsl(var(--color-primary-foreground))] text-[9px] font-bold flex items-center justify-center"
              >
                {drawnShapesCount}
              </span>
            )}
          </button>
          {onOpenFilterModal && (isFullscreenMap || isHidden) && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => {
                if (dragSuppressClickRef.current) return;
                onOpenFilterModal();
              }}
              title="Open filters"
              aria-label={
                activeFilterCount > 0
                  ? `Open filters (${activeFilterCount} active)`
                  : 'Open filters'
              }
              data-testid="map-floating-filter-btn"
              className="w-11 h-11 min-w-[44px] min-h-[44px] relative flex items-center justify-center shrink-0 rounded-2xl bg-[var(--ps-surface)]/92 backdrop-blur-md border border-[var(--ps-border)] shadow-md text-[var(--ps-text)] hover:text-[var(--ps-accent)] hover:border-[var(--ps-accent)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] transition-all cursor-pointer"
            >
              <Sliders className="w-4 h-4 shrink-0 text-[var(--ps-accent)]" />
              {activeFilterCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[9px] font-extrabold flex items-center justify-center tabular-nums">
                  {activeFilterCount}
                </span>
              )}
            </button>
          )}
        </div>
      ) : (
        /* EXPANDED STATE: Phase 57-B 3-zone layout (Pinned Drag Handle | Scrollable Tool Buttons | Pinned Collapse Chevron) */
        <div
          data-testid="map-toolbar-expanded-bar"
          style={
            !isHorizontalLayout && dynamicMaxHeightPx !== null
              ? { maxHeight: `${dynamicMaxHeightPx}px` }
              : undefined
          }
          className={`flex ${
            isHorizontalLayout
              ? 'flex-row flex-nowrap items-center min-w-0 max-w-full overflow-hidden'
              : forceCompactMobileRow
                ? 'flex-row flex-nowrap lg:flex-col items-center min-w-0 max-w-full lg:min-h-0 lg:max-h-[65dvh] overflow-hidden'
                : 'flex-col items-center min-h-0 max-h-[65dvh] overflow-hidden'
          } p-1 rounded-2xl bg-[var(--ps-surface)]/92 backdrop-blur-md border border-[var(--ps-border)] shadow-md`}
        >
          {/* ZONE 1: Pinned Drag Handle (fixed outside scrollable region) */}
          <div
            className={`shrink-0 flex items-center justify-center ${
              isHorizontalLayout
                ? 'pr-1 border-r border-[var(--ps-border)]'
                : forceCompactMobileRow
                  ? 'pr-1 border-r lg:pr-0 lg:border-r-0 lg:pb-1 lg:border-b border-[var(--ps-border)]'
                  : 'pb-1 border-b border-[var(--ps-border)]'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                if (dragSuppressClickRef.current) return;
                setActivePopover((prev) =>
                  prev === 'position' ? null : 'position'
                );
              }}
              title={`Move Map Toolbar (${POSITION_LABELS[position]}) — Drag handle or click for position menu`}
              aria-label={`Reposition floating map toolbar (currently ${POSITION_LABELS[position]})`}
              aria-expanded={activePopover === 'position'}
              data-testid="map-toolbar-position-btn"
              className={`${btnSizeClass} ${
                activePopover === 'position'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
              } touch-none select-none cursor-grab active:cursor-grabbing`}
            >
              <GripVertical className={toolbarIconClass} />
            </button>
          </div>

          {/* ZONE 2: Scrollable Tool Buttons Area (ONLY map action buttons scroll here) */}
          <div
            data-testid="map-toolbar-scroll-area"
            className={`flex-1 ${
              isHorizontalLayout
                ? 'min-w-0 overflow-x-auto overflow-y-hidden overscroll-x-contain no-scrollbar flex flex-row flex-nowrap items-center gap-1 px-1'
                : forceCompactMobileRow
                  ? 'min-w-0 lg:min-w-fit lg:min-h-0 overflow-x-auto overflow-y-hidden lg:overflow-x-hidden lg:overflow-y-auto overscroll-contain no-scrollbar flex flex-row flex-nowrap lg:flex-col items-center gap-1 px-1 lg:px-0 lg:py-1'
                  : 'min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain no-scrollbar flex flex-col items-center gap-1 py-1'
            }`}
          >
            {!simpleMode && showEditTools && (
              <button
                type="button"
                onClick={() => {
                  if (dragSuppressClickRef.current) return;
                  setActivePopover(null);
                  onToggleDrawToolbox();
                }}
                title={
                  drawnShapesCount > 0
                    ? `Active Polygon Edit & Measure (${drawnShapesCount} ${drawnShapesCount === 1 ? 'drawing' : 'drawings'})`
                    : 'Active Polygon Edit & Measure'
                }
                aria-label={
                  drawnShapesCount > 0
                    ? `Toggle Draw and Measure toolbox (${drawnShapesCount} ${drawnShapesCount === 1 ? 'drawing' : 'drawings'})`
                    : 'Toggle Draw and Measure toolbox'
                }
                aria-pressed={isDrawToolboxOpen}
                data-testid="map-toolbar-draw-btn"
                className={`relative ${btnSizeClass} ${
                  isDrawToolboxOpen || hasActivePolygonEdits
                    ? 'bg-amber-500 text-slate-950 font-bold ring-1 ring-amber-400'
                    : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                <PenTool className={toolbarIconClass} />
                {drawnShapesCount > 0 && (
                  <span
                    data-testid="map-toolbar-draw-count-badge"
                    className="absolute -top-0.5 -right-0.5 min-w-[13px] h-[13px] px-0.5 rounded-full bg-theme-primary text-[hsl(var(--color-primary-foreground))] text-[8px] font-bold flex items-center justify-center"
                  >
                    {drawnShapesCount}
                  </span>
                )}
              </button>
            )}

            {/* Pass V6-B: 4-Preset Explore Map Experience Quick Switcher (always accessible) */}
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() =>
                setActivePopover((prev) => (prev === 'preset' ? null : 'preset'))
              }
              title={`Map Preset: ${
                EXPLORE_MAP_PRESETS.find((p) => p.id === exploreMapPreset)?.label ||
                'Everyday Discovery'
              }`}
              aria-label="Switch explore map experience preset"
              aria-expanded={activePopover === 'preset'}
              data-testid="map-toolbar-preset-btn"
              className={`${btnSizeClass} ${
                activePopover === 'preset' || exploreMapPreset !== 'everyday'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
              }`}
            >
              {exploreMapPreset === 'property_hunter' ? (
                <Home className={toolbarIconClass} />
              ) : exploreMapPreset === 'pro_survey' ? (
                <Ruler className={toolbarIconClass} />
              ) : exploreMapPreset === 'clean_focus' ? (
                <Sparkles className={toolbarIconClass} />
              ) : (
                <Compass className={toolbarIconClass} />
              )}
            </button>

            {!simpleMode && (
              /* Map Style Popover Trigger (Neutral Light / Midnight Dark) */
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() =>
                  setActivePopover((prev) => (prev === 'style' ? null : 'style'))
                }
                title={`Map Appearance: ${
                  mapAppearance === 'dark'
                    ? 'DD oodle Midnight Discovery (Dark)'
                    : 'DD oodle Neutral Discovery (Light)'
                }`}
                aria-label="Map style appearance"
                aria-expanded={activePopover === 'style'}
                data-testid="map-toolbar-style-btn"
                className={`${btnSizeClass} ${
                  activePopover === 'style'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                {mapAppearance === 'dark' ? (
                  <Moon className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                ) : (
                  <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                )}
              </button>
            )}

            {/* Base Map Type & Pin Layers (incl. Public & Govt Visibility) Popover Trigger — always accessible */}
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() =>
                setActivePopover((prev) =>
                  prev === 'basemap' ? null : 'basemap'
                )
              }
              title={`Map Layers & Public/Govt Visibility (${baseMapType.toUpperCase()})`}
              aria-label="Map layers and Public and Govt visibility"
              aria-expanded={activePopover === 'basemap'}
              data-testid="map-toolbar-basemap-btn"
              className={`relative ${btnSizeClass} ${
                activePopover === 'basemap'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
              }`}
            >
              <Layers className={toolbarIconClass} />
              {(showCivicOnMap ||
                is3DTilt ||
                autoSearchArea ||
                baseMapType !== 'roadmap') &&
                activePopover !== 'basemap' && (
                  <span
                    aria-hidden="true"
                    data-testid="map-layers-active-dot"
                    className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-theme-primary ring-2 ring-[var(--ps-surface)]"
                  />
                )}
            </button>

            {/* Marker Legend Popover Trigger */}
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() =>
                setActivePopover((prev) => (prev === 'legend' ? null : 'legend'))
              }
              title="Map Marker Legend"
              aria-label="Open map marker legend"
              aria-expanded={activePopover === 'legend'}
              data-testid="map-toolbar-legend-btn"
              className={`${btnSizeClass} ${
                activePopover === 'legend'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
              }`}
            >
              <Info className={toolbarIconClass} />
            </button>
          </div>

          {/* ZONE 3: Pinned Collapse Chevron (STRICTLY outside scrollable region so always visible) */}
          <div
            className={`shrink-0 flex items-center justify-center ${
              isHorizontalLayout
                ? 'border-l border-[var(--ps-border)] pl-1'
                : forceCompactMobileRow
                  ? 'border-l pl-1 lg:border-l-0 lg:pl-0 lg:border-t lg:pt-1 border-[var(--ps-border)]'
                  : 'border-t border-[var(--ps-border)] pt-1'
            }`}
          >
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => updateCollapsedState(true)}
              title="Collapse Map Tools into compact icon"
              aria-label="Collapse floating map tools"
              aria-expanded={true}
              data-testid="map-toolbar-collapse-btn"
              className="w-9 h-9 flex items-center justify-center shrink-0 rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] cursor-pointer"
            >
              {isHorizontalLayout ? (
                <ChevronUp className={toolbarIconClass} />
              ) : (
                <ChevronDown className="w-4 h-4 rotate-180 shrink-0" />
              )}
            </button>
          </div>
        </div>
      )}

      {/* Popover: Pass V6-B 4-Preset Explore Map Experience Switcher */}
      {!isCollapsed && activePopover === 'preset' && (
        <div
          data-testid="map-toolbar-preset-popover"
          className={`absolute ${getPopoverAlignClasses()} w-64 sm:w-72 max-w-[calc(100vw-84px)] ${
            isMobileLandscape
              ? 'max-h-[160px]'
              : 'max-h-[min(22rem,calc(100dvh-160px))]'
          } overflow-y-auto overscroll-contain rounded-2xl bg-[var(--ps-surface)] border border-[var(--ps-border)] shadow-2xl p-3 space-y-2 text-xs z-40 ps-animate-in-popover`}
          role="dialog"
          aria-label="Explore map experience presets"
        >
          <div className="flex items-center justify-between gap-2 pb-1 border-b border-[var(--ps-border)]">
            <span className="font-bold text-[var(--ps-text)]">
              Map Experience Preset
            </span>
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-accent)]">
              4 Modes
            </span>
          </div>
          <div className="space-y-1.5">
            {EXPLORE_MAP_PRESETS.map((preset) => {
              const isActive = exploreMapPreset === preset.id;
              const PresetIcon =
                preset.id === 'everyday'
                  ? Compass
                  : preset.id === 'clean_focus'
                    ? Sparkles
                    : preset.id === 'property_hunter'
                      ? Home
                      : Ruler;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`map-toolbar-preset-${preset.id}`}
                  aria-pressed={isActive}
                  onClick={() => {
                    setExploreMapPreset(preset.id);
                    if (preset.autoOpenDrawTools && !isDrawToolboxOpen) {
                      onToggleDrawToolbox();
                    } else if (preset.simpleMode && isDrawToolboxOpen) {
                      onToggleDrawToolbox();
                    }
                    setActivePopover(null);
                  }}
                  className={`w-full text-left rounded-xl border px-2.5 py-2 transition-all cursor-pointer ${
                    isActive
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 ring-1 ring-[var(--ps-accent)]/30'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 font-bold text-[var(--ps-text)]">
                      <PresetIcon className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                      <span>{preset.label}</span>
                    </span>
                    {isActive && (
                      <Check className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                    )}
                  </div>
                  <p className="mt-0.5 text-[10.5px] leading-snug text-[var(--ps-text-muted)]">
                    {preset.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Popover: Map Style (Neutral Light / Midnight Dark + Cloud Preview) */}
      {!isCollapsed && activePopover === 'style' && (
        <div
          data-testid="map-toolbar-style-popover"
          className={`absolute ${getPopoverAlignClasses()} w-60 sm:w-64 max-w-[calc(100vw-84px)] ${
            isMobileLandscape
              ? 'max-h-[132px]'
              : 'max-h-[min(19rem,calc(100dvh-160px))]'
          } overflow-y-auto overscroll-contain rounded-2xl bg-[var(--ps-surface)] border border-[var(--ps-border)] shadow-2xl p-3 space-y-2.5 text-xs z-40 ps-animate-in-popover`}
          role="dialog"
          aria-label="Map style configuration"
        >
          <div className="flex items-center justify-between">
            <span className="font-bold text-[var(--ps-text)] flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
              Cloud Map Appearance
            </span>
            <span className="text-[10px] text-[var(--ps-text-muted)]">
              Independent of UI
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                onChangeMapAppearance('light');
                setActivePopover(null);
              }}
              data-testid="map-style-light-btn"
              className={`h-9 px-2.5 py-1 rounded-xl border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] ${
                mapAppearance === 'light'
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-surface-alt)] font-bold text-[var(--ps-text)]'
                  : 'border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]/60'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5">
                  <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>Neutral</span>
                </div>
                {mapAppearance === 'light' && (
                  <Check className="w-3 h-3 text-[var(--ps-accent)] shrink-0" />
                )}
              </div>
              <div className="text-[10px] opacity-75 mt-0.5">#F7F8F6 Light</div>
            </button>

            <button
              type="button"
              onClick={() => {
                onChangeMapAppearance('dark');
                setActivePopover(null);
              }}
              data-testid="map-style-dark-btn"
              className={`h-9 px-2.5 py-1 rounded-xl border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] ${
                mapAppearance === 'dark'
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-surface-alt)] font-bold text-[var(--ps-text)]'
                  : 'border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]/60'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5">
                  <Moon className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span>Midnight</span>
                </div>
                {mapAppearance === 'dark' && (
                  <Check className="w-3 h-3 text-[var(--ps-accent)] shrink-0" />
                )}
              </div>
              <div className="text-[10px] opacity-75 mt-0.5">#171D1A Dark</div>
            </button>
          </div>

          <div className="pt-2 border-t border-[var(--ps-border)] space-y-1.5">
            <button
              type="button"
              onClick={onToggleVectorStylePreview}
              className="w-full h-8 px-2.5 py-1 rounded-xl bg-[var(--ps-bg)] border border-[var(--ps-border)] text-[11px] font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] flex items-center justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
            >
              <span>20-Rule Cloud Vector Preview</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] ${
                  useVectorStylePreview
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                }`}
              >
                {useVectorStylePreview ? 'ON' : 'OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActivePopover(null);
                onOpenCloudConfigModal();
              }}
              className="w-full h-8 px-2.5 py-1 rounded-xl text-[11px] font-semibold text-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)] flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
            >
              <Sliders className="w-3 h-3" />
              <span>Configure Cloud Map IDs &amp; Spec</span>
            </button>
          </div>
        </div>
      )}

      {/* Popover: Unified Map Layers & Options (Map/Satellite/Hybrid, 3D Tilt, Civic Pins, Auto-Search) */}
      <AnimatePresence>
      {!isCollapsed && activePopover === 'basemap' && (
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: -4 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          data-testid="map-toolbar-basemap-popover"
          className={`absolute ${getPopoverAlignClasses()} w-64 sm:w-72 max-w-[calc(100vw-84px)] ${
            isMobileLandscape
              ? 'max-h-[164px]'
              : 'max-h-[min(26rem,calc(100dvh-200px))]'
          } overflow-y-auto overscroll-contain rounded-2xl bg-[var(--ps-surface)] border border-[var(--ps-border)] shadow-2xl p-2.5 space-y-2 text-xs z-[75]`}
          role="dialog"
          aria-label="Map layers and options"
        >
          {/* 1. Map Style (Map | Satellite | Hybrid) */}
          <div className="space-y-1.5">
            <div className="px-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] uppercase tracking-wider">
              Map Style
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'roadmap', label: 'Map' },
                  { id: 'satellite', label: 'Satellite' },
                  { id: 'hybrid', label: 'Hybrid' },
                ] as const
              ).map((item) => {
                const isSelected =
                  item.id === 'roadmap'
                    ? baseMapType === 'roadmap' || baseMapType === 'terrain'
                    : baseMapType === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      onChangeBaseMapType(
                        item.id === 'roadmap' && mapAppearance === 'dark'
                          ? 'dark'
                          : item.id
                      );
                    }}
                    data-testid={`basemap-${item.id}-btn`}
                    className={`min-h-[40px] px-2 rounded-xl text-[11px] font-bold border flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))] border-transparent shadow-xs'
                        : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)] border-[var(--ps-border)] hover:border-[var(--ps-accent)]/45'
                    }`}
                  >
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Core Map Options: 3D Tilt, Public & Civic Pins, Auto-Search on Pan */}
          <div className="pt-2 border-t border-[var(--ps-border)] space-y-1.5">
            {onToggle3DTilt && (
              <button
                type="button"
                role="switch"
                aria-checked={is3DTilt}
                data-testid="toolbox-3d-tilt-switch"
                onClick={onToggle3DTilt}
                className="w-full min-h-[44px] px-2.5 rounded-xl bg-[var(--ps-surface-alt)]/60 border border-[var(--ps-border)] flex items-center justify-between gap-2 text-left hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-[var(--ps-text)] leading-tight">
                    3D Tilt
                  </div>
                  <div className="text-[10px] text-[var(--ps-text-muted)] leading-tight">
                    Perspective angle on vector map
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    is3DTilt ? 'bg-theme-primary' : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                      is3DTilt ? 'translate-x-4.5' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>
            )}

            {onChangeCivicVisibility && (
              <button
                type="button"
                role="switch"
                aria-checked={showCivicOnMap}
                data-testid="toolbox-civic-map-switch"
                onClick={() =>
                  onChangeCivicVisibility({
                    map: !showCivicOnMap,
                    list: !showCivicOnMap ? showCivicInList : showCivicInList,
                  })
                }
                className="w-full min-h-[44px] px-2.5 rounded-xl bg-[var(--ps-surface-alt)]/60 border border-[var(--ps-border)] flex items-center justify-between gap-2 text-left hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
              >
                <div className="min-w-0 flex items-start gap-2">
                  <Landmark className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-[var(--ps-text)] leading-tight">
                      Public &amp; Civic Pins
                    </div>
                    <div className="text-[10px] text-[var(--ps-text-muted)] leading-tight tabular-nums">
                      Show {totalCivicPinsCount > 0 ? totalCivicPinsCount : ''} Public &amp; Govt places on map
                    </div>
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    showCivicOnMap ? 'bg-theme-primary' : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                      showCivicOnMap ? 'translate-x-4.5' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>
            )}

            {onChangeCivicVisibility && (
              <button
                type="button"
                role="switch"
                aria-checked={showCivicInList}
                data-testid="toolbox-civic-list-switch"
                onClick={() =>
                  onChangeCivicVisibility({
                    map: showCivicOnMap,
                    list: !showCivicInList,
                  })
                }
                className="w-full min-h-[38px] px-2.5 rounded-xl flex items-center justify-between gap-2 text-left text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
              >
                <span>Also show Civic cards in list</span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                    showCivicInList ? 'bg-theme-primary' : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${
                      showCivicInList ? 'translate-x-3.5' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>
            )}

            {onToggleAutoSearchArea && (
              <button
                type="button"
                role="switch"
                aria-checked={autoSearchArea}
                data-testid="toolbox-auto-search-switch"
                onClick={() => onToggleAutoSearchArea(!autoSearchArea)}
                className="w-full min-h-[44px] px-2.5 rounded-xl bg-[var(--ps-surface-alt)]/60 border border-[var(--ps-border)] flex items-center justify-between gap-2 text-left hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-[var(--ps-text)] leading-tight">
                    Auto-Search on Pan
                  </div>
                  <div className="text-[10px] text-[var(--ps-text-muted)] leading-tight">
                    Update listings automatically as you move map
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    autoSearchArea ? 'bg-theme-primary' : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                      autoSearchArea ? 'translate-x-4.5' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>
            )}
          </div>

          {onChangeLayerMode && (
            <div data-testid="map-layer-mode-group" className="space-y-1 pt-2 border-t border-[var(--ps-border)]">
              <div className="px-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] uppercase tracking-wider">
                Data Mode
              </div>
              {MAP_LAYER_MODE_OPTIONS.map((opt) => {
                const isSelected = (layerMode ?? 'auto') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    data-testid={`map-layer-mode-${opt.id}`}
                    onClick={() => onChangeLayerMode(opt.id)}
                    className={`w-full min-h-[40px] px-2.5 py-1 rounded-xl text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--ps-accent-soft)] text-[var(--ps-accent)] border border-[var(--ps-border)]'
                        : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block text-[11px] font-semibold leading-tight">{opt.label}</span>
                      <span className="block text-[10px] leading-tight text-[var(--ps-text-muted)]">
                        {opt.hint}
                      </span>
                    </span>
                    {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}

          {(onToggleVerifiedBoostedOnly ||
            onToggleHideOtherVerticalPins ||
            onToggleHideAllListingPins ||
            onToggleShowCustomUserMarkers) && (
            <div className="pt-2 border-t border-[var(--ps-border)] space-y-1">
              <div className="px-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                Pin Layers
              </div>
              {onToggleVerifiedBoostedOnly && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={verifiedBoostedOnly}
                  data-testid="map-layer-boosted-toggle"
                  onClick={onToggleVerifiedBoostedOnly}
                  className={`w-full h-8 px-2.5 rounded-xl text-left font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                    verifiedBoostedOnly
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35'
                      : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Boosted / Verified</span>
                  </span>
                  {verifiedBoostedOnly && (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  )}
                </button>
              )}

              {/* Pass V3-A: Icon & Layer Visibility Controls (base-map POI pins are always hidden via the Cloud Map style — Pass 3) */}
              {onToggleHideOtherVerticalPins && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={hideOtherVerticalPins}
                  data-testid="map-layer-focus-vertical-toggle"
                  onClick={onToggleHideOtherVerticalPins}
                  className={`w-full h-8 px-2.5 rounded-xl text-left font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                    hideOtherVerticalPins
                      ? 'bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] border border-[var(--ps-accent)]/35'
                      : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  <span className="truncate">Active Vertical Only</span>
                  {hideOtherVerticalPins && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              )}
              {onToggleHideAllListingPins && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={hideAllListingPins}
                  data-testid="map-layer-hide-all-pins-toggle"
                  onClick={onToggleHideAllListingPins}
                  className={`w-full h-8 px-2.5 rounded-xl text-left font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                    hideAllListingPins
                      ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/35'
                      : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  <span className="truncate">Hide All Listing Pins</span>
                  {hideAllListingPins && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              )}
              {onToggleShowCustomUserMarkers && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={showCustomUserMarkers}
                  data-testid="map-layer-custom-markers-toggle"
                  onClick={onToggleShowCustomUserMarkers}
                  className={`w-full h-8 px-2.5 rounded-xl text-left font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                    showCustomUserMarkers
                      ? 'bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] border border-[var(--ps-accent)]/35'
                      : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  <span className="truncate">Custom Drawn Shapes</span>
                  {showCustomUserMarkers && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              )}

              {/* Pass V3-A: Category-Synced Context Tools */}
              <div className="pt-1.5 mt-1 border-t border-[var(--ps-border)] space-y-1">
                <div className="px-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Context Tools ({selectedVertical.replace(/_/g, ' ')})
                </div>

                {selectedVertical === 'real_estate' && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setActivePopover(null);
                        onToggleDrawToolbox();
                      }}
                      className="w-full h-8 px-2.5 rounded-xl text-left font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] flex items-center justify-between cursor-pointer"
                    >
                      <span>Plot / Area Measure</span>
                      <PenTool className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
                    </button>
                    {onToggleVerticalAttribute && (
                      <button
                        type="button"
                        onClick={() => onToggleVerticalAttribute('patta_verified')}
                        className={`w-full h-8 px-2.5 rounded-xl text-left font-semibold flex items-center justify-between cursor-pointer ${
                          activeVerticalAttributes.includes('patta_verified')
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]'
                        }`}
                      >
                        <span>Patta Verified Only</span>
                        {activeVerticalAttributes.includes('patta_verified') && (
                          <Check className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                    {onToggleVerticalAttribute && (
                      <button
                        type="button"
                        data-testid="re-overlay-car-road"
                        onClick={() => onToggleVerticalAttribute('car_road')}
                        className={`w-full h-8 px-2.5 rounded-xl text-left font-semibold flex items-center justify-between cursor-pointer ${
                          activeVerticalAttributes.includes('car_road')
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                            : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]'
                        }`}
                      >
                        <span>Car Road Access</span>
                        {activeVerticalAttributes.includes('car_road') && (
                          <Check className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                    {onToggleEssentialsOverlay && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={showEssentialsOverlay}
                        data-testid="re-overlay-schools-clinics"
                        onClick={onToggleEssentialsOverlay}
                        className={`w-full h-8 px-2.5 rounded-xl text-left font-semibold flex items-center justify-between cursor-pointer ${
                          showEssentialsOverlay
                            ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                            : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]'
                        }`}
                      >
                        <span>Schools &amp; Clinics</span>
                        {showEssentialsOverlay && <Check className="w-3.5 h-3.5" />}
                      </button>
                    )}
                  </>
                )}

                {selectedVertical === 'public_civic' && (
                  <>
                    {onLocateNearestEmergency && (
                      <button
                        type="button"
                        onClick={() => {
                          setActivePopover(null);
                          onLocateNearestEmergency();
                        }}
                        className="w-full h-8 px-2.5 rounded-xl text-left font-semibold bg-rose-500/12 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 flex items-center justify-between cursor-pointer"
                      >
                        <span>Nearest 24×7 Emergency</span>
                        <LocateFixed className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {onToggleVerticalAttribute && (
                      <button
                        type="button"
                        onClick={() => onToggleVerticalAttribute('active_alert')}
                        className={`w-full h-8 px-2.5 rounded-xl text-left font-semibold flex items-center justify-between cursor-pointer ${
                          activeVerticalAttributes.includes('active_alert')
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]'
                        }`}
                      >
                        <span>Active Civic Alerts Only</span>
                        {activeVerticalAttributes.includes('active_alert') && (
                          <Check className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </>
                )}

                {(selectedVertical === 'restaurant_food' ||
                  selectedVertical === 'shop_catalogue') &&
                  onToggleVerticalAttribute && (
                    <button
                      type="button"
                      onClick={() =>
                        onToggleVerticalAttribute(
                          selectedVertical === 'restaurant_food'
                            ? 'delivery_ready'
                            : 'pick_n_drop_ready'
                        )
                      }
                      className={`w-full h-8 px-2.5 rounded-xl text-left font-semibold flex items-center justify-between cursor-pointer ${
                        activeVerticalAttributes.includes('delivery_ready') ||
                        activeVerticalAttributes.includes('pick_n_drop_ready')
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]'
                      }`}
                    >
                      <span>Open &amp; Delivery Ready</span>
                      {(activeVerticalAttributes.includes('delivery_ready') ||
                        activeVerticalAttributes.includes('pick_n_drop_ready')) && (
                        <Check className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}

                {selectedVertical === 'print_digital' &&
                  onToggleVerticalAttribute && (
                    <button
                      type="button"
                      onClick={() => onToggleVerticalAttribute('order_online')}
                      className={`w-full h-8 px-2.5 rounded-xl text-left font-semibold flex items-center justify-between cursor-pointer ${
                        activeVerticalAttributes.includes('order_online')
                          ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300'
                          : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]'
                      }`}
                    >
                      <span>Express &amp; Online Print Only</span>
                      {activeVerticalAttributes.includes('order_online') && (
                        <Check className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}

                {(selectedVertical === 'all' ||
                  selectedVertical === 'general' ||
                  selectedVertical === 'booking_venue' ||
                  selectedVertical === 'hotel_stay') && (
                  <button
                    type="button"
                    onClick={() => {
                      setActivePopover(null);
                      onToggleDrawToolbox();
                    }}
                    className="w-full h-8 px-2.5 rounded-xl text-left font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] flex items-center justify-between cursor-pointer"
                  >
                    <span>Distance Ruler / Draw Area</span>
                    <PenTool className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
                  </button>
                )}
              </div>
            </div>
          )}
        </motion.div>
      )}
      </AnimatePresence>

      {/* Popover: Marker Legend */}
      {!isCollapsed && activePopover === 'legend' && (
        <div
          data-testid="map-toolbar-legend-popover"
          className={`absolute ${getPopoverAlignClasses()} w-60 max-w-[calc(100vw-84px)] ${
            isMobileLandscape
              ? 'max-h-[132px]'
              : 'max-h-[min(19rem,calc(100dvh-160px))]'
          } overflow-y-auto overscroll-contain rounded-2xl bg-[var(--ps-surface)] border border-[var(--ps-border)] shadow-2xl p-3 space-y-2 text-xs z-40 ps-animate-in-popover`}
          role="dialog"
          aria-label="Map marker legend"
        >
          <div className="font-bold text-[var(--ps-text)]">
            Directory Marker Legend
          </div>
          <div className="space-y-1.5">
            {[
              {
                key: 'print_digital',
                label: 'Print & Digital',
                bg: '#0f766e',
                icon: <Printer className="w-3 h-3" />,
              },
              {
                key: 'booking_venue',
                label: 'Venues & Turfs',
                bg: '#059669',
                icon: <CalendarDays className="w-3 h-3" />,
              },
              {
                key: 'hotel_stay',
                label: 'Hotels & Stays',
                bg: '#4338ca',
                icon: <BedDouble className="w-3 h-3" />,
              },
              {
                key: 'restaurant_food',
                label: 'Food & Dining',
                bg: '#ea580c',
                icon: <Utensils className="w-3 h-3" />,
              },
              {
                key: 'shop_catalogue',
                label: 'Shops & Retail',
                bg: '#2563eb',
                icon: <ShoppingBag className="w-3 h-3" />,
              },
              {
                key: 'real_estate',
                label: 'Real Estate (Price Pill)',
                bg: '#6d28d9',
                icon: <Home className="w-3 h-3" />,
              },
              {
                key: 'public_civic',
                label: 'Civic & Emergency',
                bg: '#b91c1c',
                icon: <Landmark className="w-3 h-3" />,
              },
              {
                key: 'general',
                label: 'General Services',
                bg: '#0284c7',
                icon: <Briefcase className="w-3 h-3" />,
              },
            ].map((row) => (
              <div key={row.key} className="flex items-center gap-2">
                <span
                  className="w-5 h-5 rounded-full flex items-center justify-center text-white shrink-0 border border-white/80 shadow-xs"
                  style={{ backgroundColor: row.bg }}
                >
                  {row.icon}
                </span>
                <span className="text-[11px] font-medium text-[var(--ps-text)]">
                  {row.label}
                </span>
              </div>
            ))}

            {/* Pass V5: Active Feature Cues Legend Footer */}
            <div className="pt-2 mt-1.5 border-t border-[var(--ps-border)] space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                Active Feature Cues
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-full bg-emerald-600 ring-2 ring-emerald-400 shrink-0" />
                <span className="text-[10px] text-[var(--ps-text)]">
                  Live Online Print, Booking, or Ordering
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-full bg-violet-700 ring-2 ring-amber-400 shrink-0" />
                <span className="text-[10px] text-[var(--ps-text)]">
                  Official DD oodle Print / Featured Verified
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-full border border-[var(--ps-border)] bg-white text-[8px] font-extrabold text-slate-800 flex items-center justify-center shrink-0">
                  ★
                </span>
                <span className="text-[10px] text-[var(--ps-text)]">
                  Verified Business Logo Pin
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-md bg-teal-600 text-white flex items-center justify-center shrink-0">
                  <MapPin className="w-2.5 h-2.5" />
                </span>
                <span className="text-[10px] text-[var(--ps-text)]">
                  Custom User Point / Note
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Popover: Accessible Toolbar Position Selector */}
      {!isCollapsed && activePopover === 'position' && (
        <div
          data-testid="map-toolbar-position-popover"
          className={`absolute ${getPopoverAlignClasses()} w-60 max-w-[calc(100vw-84px)] ${
            isMobileLandscape
              ? 'max-h-[132px]'
              : 'max-h-[min(18rem,calc(100dvh-160px))]'
          } overflow-y-auto overscroll-contain rounded-2xl bg-[var(--ps-surface)] border border-[var(--ps-border)] shadow-2xl p-3 space-y-2.5 text-xs z-40 ps-animate-in-popover`}
          role="dialog"
          aria-label="Select floating toolbar position"
        >
          <div className="flex items-center justify-between">
            <span className="font-bold text-[var(--ps-text)] flex items-center gap-1.5">
              <Move className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
              Toolbar Position
            </span>
            <span className="text-[10px] text-[var(--ps-text-muted)]">
              Drag or select
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(Object.keys(POSITION_LABELS) as MapToolbarPosition[]).map(
              (pos) => (
                <button
                  key={pos}
                  type="button"
                  onClick={() => {
                    updateToolbarPosition(pos);
                    setActivePopover(null);
                  }}
                  data-testid={`toolbar-pos-${pos}`}
                  className={`h-8 px-2 py-1 rounded-lg border text-[10px] font-semibold text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] ${
                    position === pos
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)]'
                      : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  {POSITION_LABELS[pos]}
                </button>
              )
            )}
          </div>
          <div className="pt-2 border-t border-[var(--ps-border)] flex justify-end">
            <button
              type="button"
              onClick={() => updateCollapsedState(true)}
              className="h-7 px-2.5 py-1 rounded-lg bg-[var(--ps-bg)] border border-[var(--ps-border)] text-[10px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
            >
              Collapse Toolbar
            </button>
          </div>
        </div>
      )}
      </div>
    </div>
  );

  if (portalHost) {
    return createPortal(toolbarNode, portalHost);
  }

  return toolbarNode;
}
