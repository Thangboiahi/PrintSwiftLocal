'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Flame, X } from 'lucide-react';
import {
  formatCompactInr,
  formatHourCompact,
  formatSlotHoursSummary,
  type HourlySlotCell,
} from '@/components/bookings/bookings-schedule-types';

export interface SlotRangePickerProps {
  cells: HourlySlotCell[];
  selectedHours: number[];
  onChangeHours: (hours: number[]) => void;
  totalUnits?: number;
  hasNumberedSeats?: boolean;
  showFloatingBar?: boolean;
  showHint?: boolean;
  layout?: 'rail' | 'grid';
  ctaLabel?: string;
  onConfirmBook?: (hours: number[]) => void;
  className?: string;
}

const HOLD_DELAY_MS = 240;
const TOUCH_SCROLL_CANCEL_PX = 8;
const MOUSE_DRAG_THRESHOLD_PX = 6;

function isCellOpen(cell: HourlySlotCell | undefined): boolean {
  if (!cell) return false;
  return cell.status === 'available' || cell.status === 'limited';
}

export function SlotRangePicker({
  cells,
  selectedHours,
  onChangeHours,
  totalUnits = 1,
  hasNumberedSeats = false,
  showFloatingBar = false,
  showHint = true,
  layout = 'rail',
  ctaLabel = 'Book Now',
  onConfirmBook,
  className = '',
}: SlotRangePickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef<boolean>(false);

  const dragMetaRef = useRef<{
    active: boolean;
    pointerId: number | null;
    pointerType: string;
    startX: number;
    startY: number;
    anchorHour: number | null;
    movedBeforeHold: boolean;
  }>({
    active: false,
    pointerId: null,
    pointerType: 'mouse',
    startX: 0,
    startY: 0,
    anchorHour: null,
    movedBeforeHold: false,
  });

  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [dragAnchorHour, setDragAnchorHour] = useState<number | null>(null);
  const [dragPreviewHours, setDragPreviewHours] = useState<number[] | null>(null);
  const dragPreviewRef = useRef<number[] | null>(null);

  const cellByHour = useMemo(() => {
    const map = new Map<number, HourlySlotCell>();
    for (const c of cells) {
      map.set(c.hour, c);
    }
    return map;
  }, [cells]);

  const orderedHours = useMemo(() => cells.map((c) => c.hour), [cells]);

  // Compute clamped continuous open range from anchorHour toward targetHour
  const computeClampedRange = useCallback(
    (anchorHour: number, targetHour: number): number[] => {
      if (!isCellOpen(cellByHour.get(anchorHour))) return [];
      const anchorIdx = orderedHours.indexOf(anchorHour);
      const targetIdx = orderedHours.indexOf(targetHour);
      if (anchorIdx === -1 || targetIdx === -1) return [anchorHour];
      if (anchorIdx === targetIdx) return [anchorHour];

      const step = targetIdx > anchorIdx ? 1 : -1;
      const result: number[] = [anchorHour];
      let prevHour = anchorHour;

      for (let i = anchorIdx + step; step > 0 ? i <= targetIdx : i >= targetIdx; i += step) {
        const candidateHour = orderedHours[i];
        // Also enforce hour-continuity so a hidden gap or booked obstacle stops cleanly
        if (Math.abs(candidateHour - prevHour) !== 1) {
          break;
        }
        const candidateCell = cellByHour.get(candidateHour);
        if (!isCellOpen(candidateCell)) {
          break;
        }
        result.push(candidateHour);
        prevHour = candidateHour;
      }

      return result.sort((a, b) => a - b);
    },
    [cellByHour, orderedHours]
  );

  const resolveHourAtClientPoint = useCallback(
    (clientX: number, clientY: number): number | null => {
      if (typeof document === 'undefined') return null;
      const hit = document.elementFromPoint(clientX, clientY);
      const slotEl = hit?.closest<HTMLElement>('[data-slot-hour]');
      if (slotEl && containerRef.current?.contains(slotEl)) {
        const parsed = Number(slotEl.dataset.slotHour);
        if (Number.isFinite(parsed)) return parsed;
      }
      // Fallback: find nearest slot button horizontally inside our container if finger drifted slightly vertically
      if (containerRef.current) {
        const buttons = containerRef.current.querySelectorAll<HTMLElement>('[data-slot-hour]');
        let bestHour: number | null = null;
        let bestDist = Infinity;
        buttons.forEach((btn) => {
          const rect = btn.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const dist =
            layout === 'rail'
              ? Math.abs(clientX - cx)
              : Math.hypot(clientX - cx, clientY - cy);
          if (dist < bestDist) {
            bestDist = dist;
            const parsed = Number(btn.dataset.slotHour);
            if (Number.isFinite(parsed)) bestHour = parsed;
          }
        });
        if (bestDist <= 64) return bestHour;
      }
      return null;
    },
    [layout]
  );

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  const endDrag = useCallback(
    (commit: boolean) => {
      clearHoldTimer();
      const wasActive = dragMetaRef.current.active;
      const preview = dragPreviewRef.current;

      dragMetaRef.current = {
        active: false,
        pointerId: null,
        pointerType: 'mouse',
        startX: 0,
        startY: 0,
        anchorHour: null,
        movedBeforeHold: false,
      };
      dragPreviewRef.current = null;
      setIsDragging(false);
      setDragAnchorHour(null);
      setDragPreviewHours(null);

      if (wasActive && commit && preview && preview.length > 0) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 120);
        onChangeHours(preview);
      }
    },
    [clearHoldTimer, onChangeHours]
  );

  useEffect(() => {
    return () => {
      clearHoldTimer();
    };
  }, [clearHoldTimer]);

  // Global window pointer listeners while a pointer interaction is tracked
  useEffect(() => {
    const handleWindowPointerMove = (e: PointerEvent) => {
      const meta = dragMetaRef.current;
      if (meta.pointerId === null || e.pointerId !== meta.pointerId) return;
      if (meta.anchorHour === null) return;

      const dx = Math.abs(e.clientX - meta.startX);
      const dy = Math.abs(e.clientY - meta.startY);

      if (!meta.active) {
        if (meta.pointerType === 'touch') {
          // If user scrolled horizontally or vertically before 240ms hold completed, abort hold immediately so rail scrolling stays buttery smooth
          if (dx > TOUCH_SCROLL_CANCEL_PX || dy > TOUCH_SCROLL_CANCEL_PX) {
            meta.movedBeforeHold = true;
            clearHoldTimer();
            meta.pointerId = null;
            meta.anchorHour = null;
          }
          return;
        }
        // Mouse / pen click-and-drag activates immediately after subtle horizontal/vertical movement
        if (dx > MOUSE_DRAG_THRESHOLD_PX || dy > MOUSE_DRAG_THRESHOLD_PX) {
          meta.active = true;
          setIsDragging(true);
          setDragAnchorHour(meta.anchorHour);
          const initialRange = [meta.anchorHour];
          dragPreviewRef.current = initialRange;
          setDragPreviewHours(initialRange);
        } else {
          return;
        }
      }

      // Active drag painting
      if (e.cancelable) {
        e.preventDefault();
      }
      const targetHour = resolveHourAtClientPoint(e.clientX, e.clientY);
      if (targetHour !== null) {
        const nextRange = computeClampedRange(meta.anchorHour, targetHour);
        dragPreviewRef.current = nextRange;
        setDragPreviewHours(nextRange);
      }
    };

    const handleWindowPointerUp = (e: PointerEvent) => {
      const meta = dragMetaRef.current;
      if (meta.pointerId === null || e.pointerId !== meta.pointerId) return;
      endDrag(true);
    };

    const handleWindowPointerCancel = (e: PointerEvent) => {
      const meta = dragMetaRef.current;
      if (meta.pointerId === null || e.pointerId !== meta.pointerId) return;
      endDrag(false);
    };

    window.addEventListener('pointermove', handleWindowPointerMove, { passive: false });
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerCancel);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerCancel);
    };
  }, [clearHoldTimer, computeClampedRange, endDrag, resolveHourAtClientPoint]);

  const handleSlotPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    cell: HourlySlotCell
  ) => {
    if (!isCellOpen(cell)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    clearHoldTimer();
    dragMetaRef.current = {
      active: false,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      anchorHour: cell.hour,
      movedBeforeHold: false,
    };

    if (e.pointerType === 'touch') {
      holdTimerRef.current = window.setTimeout(() => {
        const meta = dragMetaRef.current;
        if (meta.pointerId !== e.pointerId || meta.movedBeforeHold) return;
        meta.active = true;
        setIsDragging(true);
        setDragAnchorHour(cell.hour);
        const initialRange = [cell.hour];
        dragPreviewRef.current = initialRange;
        setDragPreviewHours(initialRange);
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(12);
          } catch {
            // Ignore unsupported vibration
          }
        }
      }, HOLD_DELAY_MS);
    }
  };

  const handleSlotClick = (cell: HourlySlotCell) => {
    if (!isCellOpen(cell)) return;
    if (suppressClickRef.current) return;

    const exists = selectedHours.includes(cell.hour);
    const next = exists
      ? selectedHours.filter((h) => h !== cell.hour)
      : [...selectedHours, cell.hour].sort((a, b) => a - b);
    onChangeHours(next);
  };

  const activeSet = useMemo(() => {
    const source = isDragging && dragPreviewHours ? dragPreviewHours : selectedHours;
    return new Set(source);
  }, [isDragging, dragPreviewHours, selectedHours]);

  const effectiveSelection = useMemo(
    () => (isDragging && dragPreviewHours ? dragPreviewHours : selectedHours),
    [isDragging, dragPreviewHours, selectedHours]
  );

  const selectionTotalInr = useMemo(() => {
    let sum = 0;
    for (const h of effectiveSelection) {
      const c = cellByHour.get(h);
      if (c && typeof c.rateInr === 'number' && c.rateInr > 0) {
        sum += c.rateInr;
      }
    }
    return sum;
  }, [effectiveSelection, cellByHour]);

  const showPoolLeft = totalUnits > 1 && !hasNumberedSeats;

  return (
    <div className={`space-y-1.5 ${className}`}>
      {showHint && (
        <div className="flex items-center justify-between gap-2 px-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
          <span>
            {isDragging
              ? 'Drag across slots to select range'
              : 'Tap slots or hold & drag for range'}
          </span>
          {effectiveSelection.length > 0 && !showFloatingBar && (
            <button
              type="button"
              onClick={() => onChangeHours([])}
              className="font-extrabold text-[var(--ps-text)] underline underline-offset-2 hover:opacity-80 cursor-pointer"
            >
              Clear ({effectiveSelection.length})
            </button>
          )}
        </div>
      )}

      {/* Slot Rail or Grid */}
      <div
        ref={containerRef}
        onContextMenu={(e) => {
          if (isDragging) e.preventDefault();
        }}
        className={
          layout === 'grid'
            ? `grid grid-cols-3 gap-1.5 sm:grid-cols-4 select-none ${
                isDragging ? 'touch-none' : ''
              }`
            : `flex items-center gap-1.5 overflow-x-auto pb-0.5 overscroll-contain select-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
                isDragging ? 'touch-none' : 'touch-pan-x'
              }`
        }
      >
        {cells.map((cell) => {
          const open = isCellOpen(cell);
          const isSelected = activeSet.has(cell.hour);
          const isDragAnchor = isDragging && dragAnchorHour === cell.hour;
          const isDragPainted = isDragging && isSelected;

          return (
            <motion.button
              key={cell.hour}
              type="button"
              data-slot-hour={cell.hour}
              disabled={!open}
              onPointerDown={(e) => handleSlotPointerDown(e, cell)}
              onClick={() => handleSlotClick(cell)}
              animate={
                isDragAnchor || isDragPainted
                  ? { scale: 1.04 }
                  : { scale: 1 }
              }
              transition={{ type: 'spring', stiffness: 460, damping: 28 }}
              className={`group relative inline-flex min-h-[44px] ${
                layout === 'rail' ? 'shrink-0' : 'w-full justify-center'
              } flex-col items-center justify-center rounded-xl border px-2.5 py-1.5 text-center transition-colors ${
                !open
                  ? 'cursor-not-allowed border-[var(--ps-border)]/45 bg-[var(--ps-surface-alt)]/45 text-[var(--ps-text-muted)]/60'
                  : isSelected
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-sm ring-2 ring-[var(--ps-accent)]/25 cursor-pointer'
                  : cell.status === 'limited'
                  ? 'border-amber-500/45 bg-amber-500/10 text-[var(--ps-text)] hover:border-amber-500 cursor-pointer'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer'
              }`}
            >
              <div className="flex items-center gap-1 text-xs font-extrabold leading-tight">
                <span className={!open && cell.status === 'booked' ? 'line-through' : ''}>
                  {formatHourCompact(cell.hour)}
                </span>
                {open && cell.isPeak && (
                  <Flame
                    className={`h-3 w-3 shrink-0 ${
                      isSelected ? 'text-current' : 'text-amber-500'
                    }`}
                    aria-label="Peak hour"
                  />
                )}
              </div>

              <span
                className={`mt-0.5 text-[10px] font-bold leading-none ${
                  isSelected ? 'opacity-90' : 'opacity-75'
                }`}
              >
                {!open
                  ? cell.status === 'booked'
                    ? 'Booked'
                    : cell.status === 'past'
                    ? 'Past'
                    : 'Off'
                  : showPoolLeft && cell.remainingUnits !== null
                  ? `${cell.remainingUnits} left`
                  : cell.rateInr && cell.rateInr > 0
                  ? formatCompactInr(cell.rateInr)
                  : 'Open'}
              </span>
            </motion.button>
          );
        })}
      </div>

      {/* Spring-Animated Floating Selection Pill (Card Inline Mode) */}
      <AnimatePresence>
        {showFloatingBar && effectiveSelection.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-surface-alt)] px-2.5 py-2 shadow-sm"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-black text-[var(--ps-text)]">
                {formatSlotHoursSummary(effectiveSelection)}
              </div>
              <div className="truncate text-[11px] font-bold text-[var(--ps-text-muted)]">
                {effectiveSelection.length} hr{effectiveSelection.length === 1 ? '' : 's'}
                {selectionTotalInr > 0
                  ? ` · ₹${Math.round(selectionTotalInr).toLocaleString('en-IN')}`
                  : ''}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => onChangeHours([])}
                aria-label="Clear selected slots"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] transition hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onConfirmBook?.(effectiveSelection)}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-extrabold text-[var(--ps-accent-fg)] shadow-sm transition hover:opacity-90 active:scale-[0.98] cursor-pointer"
              >
                <span>{ctaLabel}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default SlotRangePicker;
