'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Crop,
  Lock,
  RotateCcw,
  Unlock,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import type {
  PrintPageCropRect,
  PrintPaperSize,
} from '@/lib/print-orders/types';

export interface PageCropModalProps {
  open: boolean;
  /** Image object URL or rendered PDF page data URL (already unrotated source) */
  imageSrc: string | null;
  /** Current visual rotation in degrees (0 | 90 | 180 | 270) */
  rotationDeg: number;
  paperSize: PrintPaperSize;
  initialCrop: PrintPageCropRect | null;
  title: string;
  onApply: (crop: PrintPageCropRect | null) => void;
  onClose: () => void;
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se';

const MIN_NORM = 0.12;
const ISO_PORTRAIT_RATIO = 1 / Math.SQRT2; // ~0.7071 (A4 & A3)
const ISO_LANDSCAPE_RATIO = Math.SQRT2; // ~1.4142

function normalizeDeg(deg: number): 0 | 90 | 180 | 270 {
  const n = (((Math.round(deg / 90) * 90) % 360) + 360) % 360;
  if (n === 90 || n === 180 || n === 270) return n;
  return 0;
}

function isFullFrame(c: PrintPageCropRect): boolean {
  return c.x <= 0.005 && c.y <= 0.005 && c.width >= 0.99 && c.height >= 0.99;
}

/**
 * Computes the largest centered crop rect inside a stage of pixel dimensions (stageW x stageH)
 * that satisfies `targetPixelAspect = cropPxW / cropPxH`.
 */
function buildCenteredAspectCrop(
  stageW: number,
  stageH: number,
  targetPixelAspect: number
): PrintPageCropRect {
  if (stageW <= 0 || stageH <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const stageAspect = stageW / stageH;
  if (stageAspect > targetPixelAspect) {
    // Stage is wider than target -> full height, narrower width
    const normW = Math.min(1, Math.max(MIN_NORM, targetPixelAspect / stageAspect));
    return {
      x: (1 - normW) / 2,
      y: 0,
      width: normW,
      height: 1,
    };
  }
  // Stage is taller than target -> full width, shorter height
  const normH = Math.min(1, Math.max(MIN_NORM, stageAspect / targetPixelAspect));
  return {
    x: 0,
    y: (1 - normH) / 2,
    width: 1,
    height: normH,
  };
}

export function PageCropModal({
  open,
  imageSrc,
  rotationDeg,
  paperSize,
  initialCrop,
  title,
  onApply,
  onClose,
}: PageCropModalProps) {
  const isHydrated = useHydrated();
  useModalLock(open, onClose);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [stageDims, setStageDims] = useState<{ w: number; h: number }>({
    w: 300,
    h: 420,
  });
  const [lockPaperRatio, setLockPaperRatio] = useState<boolean>(true);
  const [ratioOrientation, setRatioOrientation] = useState<
    'portrait' | 'landscape'
  >('portrait');
  const [crop, setCrop] = useState<PrintPageCropRect>({
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  });

  const dragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startCrop: PrintPageCropRect;
    stageRect: DOMRect;
  } | null>(null);

  // Escape key close
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const targetPixelAspect = useMemo(
    () =>
      ratioOrientation === 'landscape'
        ? ISO_LANDSCAPE_RATIO
        : ISO_PORTRAIT_RATIO,
    [ratioOrientation]
  );

  // Render rotated source onto modal preview canvas so crop box is 1:1 visual
  useEffect(() => {
    if (!open || !imageSrc) return;
    let cancelled = false;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;

      const rot = normalizeDeg(rotationDeg);
      const swap = rot === 90 || rot === 270;
      const natW = Math.max(1, img.naturalWidth || img.width);
      const natH = Math.max(1, img.naturalHeight || img.height);
      const rotW = swap ? natH : natW;
      const rotH = swap ? natW : natH;

      const maxDisplayW = Math.min(520, Math.max(240, window.innerWidth - 64));
      const maxDisplayH = Math.min(460, Math.max(240, window.innerHeight * 0.56));
      const scale = Math.min(maxDisplayW / rotW, maxDisplayH / rotH, 1.5);
      const dispW = Math.max(120, Math.round(rotW * scale));
      const dispH = Math.max(120, Math.round(rotH * scale));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.round(dispW * dpr);
      canvas.height = Math.round(dispH * dpr);
      canvas.style.width = `${dispW}px`;
      canvas.style.height = `${dispH}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      if (rot !== 0) {
        ctx.rotate((rot * Math.PI) / 180);
      }
      const drawW = natW * scale * dpr;
      const drawH = natH * scale * dpr;
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();

      setStageDims({ w: dispW, h: dispH });

      const autoOrient: 'portrait' | 'landscape' =
        rotW > rotH * 1.05 ? 'landscape' : 'portrait';
      setRatioOrientation(autoOrient);

      if (initialCrop && !isFullFrame(initialCrop)) {
        setCrop({
          x: Math.max(0, Math.min(0.9, initialCrop.x)),
          y: Math.max(0, Math.min(0.9, initialCrop.y)),
          width: Math.max(MIN_NORM, Math.min(1 - initialCrop.x, initialCrop.width)),
          height: Math.max(MIN_NORM, Math.min(1 - initialCrop.y, initialCrop.height)),
        });
      } else {
        const autoAspect =
          autoOrient === 'landscape' ? ISO_LANDSCAPE_RATIO : ISO_PORTRAIT_RATIO;
        setLockPaperRatio(true);
        setCrop(buildCenteredAspectCrop(dispW, dispH, autoAspect));
      }
    };
    img.src = imageSrc;

    return () => {
      cancelled = true;
    };
  }, [open, imageSrc, rotationDeg, initialCrop]);

  const handleToggleLockRatio = useCallback(
    (nextLocked: boolean) => {
      setLockPaperRatio(nextLocked);
      if (nextLocked) {
        setCrop(
          buildCenteredAspectCrop(stageDims.w, stageDims.h, targetPixelAspect)
        );
      }
    },
    [stageDims.w, stageDims.h, targetPixelAspect]
  );

  const handleOrientationChange = useCallback(
    (nextOrient: 'portrait' | 'landscape') => {
      setRatioOrientation(nextOrient);
      setLockPaperRatio(true);
      const aspect =
        nextOrient === 'landscape' ? ISO_LANDSCAPE_RATIO : ISO_PORTRAIT_RATIO;
      setCrop(buildCenteredAspectCrop(stageDims.w, stageDims.h, aspect));
    },
    [stageDims.w, stageDims.h]
  );

  const startPointerDrag = useCallback(
    (handle: DragHandle, e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const stageEl = stageRef.current;
      if (!stageEl) return;
      const rect = stageEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      dragRef.current = {
        handle,
        startX: e.clientX,
        startY: e.clientY,
        startCrop: { ...crop },
        stageRect: rect,
      };
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    },
    [crop]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      const active = dragRef.current;
      if (!active) return;
      e.preventDefault();

      const { handle, startX, startY, startCrop, stageRect } = active;
      const dx = (e.clientX - startX) / stageRect.width;
      const dy = (e.clientY - startY) / stageRect.height;

      if (handle === 'move') {
        const nextX = Math.max(
          0,
          Math.min(1 - startCrop.width, startCrop.x + dx)
        );
        const nextY = Math.max(
          0,
          Math.min(1 - startCrop.height, startCrop.y + dy)
        );
        setCrop({
          ...startCrop,
          x: nextX,
          y: nextY,
        });
        return;
      }

      // Corner resize
      const stageAspect = stageRect.width / stageRect.height;
      // In normalized coords: (nw * stageW) / (nh * stageH) = targetPixelAspect
      // => nw / nh = targetPixelAspect / stageAspect
      const normRatio = targetPixelAspect / stageAspect;

      let left = startCrop.x;
      let top = startCrop.y;
      let right = startCrop.x + startCrop.width;
      let bottom = startCrop.y + startCrop.height;

      if (handle === 'nw' || handle === 'sw') {
        left = Math.max(0, Math.min(right - MIN_NORM, left + dx));
      } else {
        right = Math.min(1, Math.max(left + MIN_NORM, right + dx));
      }

      if (handle === 'nw' || handle === 'ne') {
        top = Math.max(0, Math.min(bottom - MIN_NORM, top + dy));
      } else {
        bottom = Math.min(1, Math.max(top + MIN_NORM, bottom + dy));
      }

      let w = right - left;
      let h = bottom - top;

      if (lockPaperRatio) {
        // Drive height from width, then clamp within available anchor bounds
        h = w / normRatio;
        const maxH =
          handle === 'nw' || handle === 'ne' ? bottom : 1 - top;
        const maxW =
          handle === 'nw' || handle === 'sw' ? right : 1 - left;

        if (h > maxH) {
          h = maxH;
          w = h * normRatio;
        }
        if (w > maxW) {
          w = maxW;
          h = w / normRatio;
        }
        if (w < MIN_NORM) {
          w = MIN_NORM;
          h = w / normRatio;
        }
        if (h < MIN_NORM) {
          h = MIN_NORM;
          w = h * normRatio;
        }

        if (handle === 'nw' || handle === 'sw') {
          left = right - w;
        } else {
          right = left + w;
        }
        if (handle === 'nw' || handle === 'ne') {
          top = bottom - h;
        } else {
          bottom = top + h;
        }
      }

      setCrop({
        x: Math.max(0, Math.min(1 - MIN_NORM, left)),
        y: Math.max(0, Math.min(1 - MIN_NORM, top)),
        width: Math.max(MIN_NORM, Math.min(1 - Math.max(0, left), w)),
        height: Math.max(MIN_NORM, Math.min(1 - Math.max(0, top), h)),
      });
    },
    [lockPaperRatio, targetPixelAspect]
  );

  const endPointerDrag = useCallback(() => {
    dragRef.current = null;
  }, []);

  if (!isHydrated || !open || !imageSrc) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Crop ${title}`}
      data-testid="print-page-crop-modal"
      data-portal-modal="true"
      className="fixed inset-0 z-[125] flex items-center justify-center bg-slate-950/80 p-3 sm:p-5 backdrop-blur-xs overscroll-none"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-theme-primary/12 text-theme-primary">
              <Crop className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-[var(--ps-text)]">
                Crop for {paperSize} Print
              </p>
              <p className="truncate text-[11px] text-[var(--ps-text-muted)]">
                {title} · Drag frame or corners
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close crop dialog"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-rose-500/15 hover:text-rose-600 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Aspect Lock Controls Bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="print-crop-lock-paper-btn"
              onClick={() => handleToggleLockRatio(true)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                lockPaperRatio
                  ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
              }`}
            >
              <Lock className="h-3 w-3" />
              <span>Lock to {paperSize} Ratio</span>
            </button>
            <button
              type="button"
              data-testid="print-crop-freeform-btn"
              onClick={() => handleToggleLockRatio(false)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                !lockPaperRatio
                  ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
              }`}
            >
              <Unlock className="h-3 w-3" />
              <span>Freeform</span>
            </button>

            {lockPaperRatio && (
              <div className="inline-flex items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                <button
                  type="button"
                  onClick={() => handleOrientationChange('portrait')}
                  className={`h-7 rounded-md px-2 text-[11px] font-bold transition-colors cursor-pointer ${
                    ratioOrientation === 'portrait'
                      ? 'bg-theme-primary text-theme-primary-foreground'
                      : 'text-[var(--ps-text-muted)]'
                  }`}
                >
                  Portrait
                </button>
                <button
                  type="button"
                  onClick={() => handleOrientationChange('landscape')}
                  className={`h-7 rounded-md px-2 text-[11px] font-bold transition-colors cursor-pointer ${
                    ratioOrientation === 'landscape'
                      ? 'bg-theme-primary text-theme-primary-foreground'
                      : 'text-[var(--ps-text-muted)]'
                  }`}
                >
                  Landscape
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="print-crop-reset-btn"
            onClick={() => {
              setLockPaperRatio(false);
              setCrop({ x: 0, y: 0, width: 1, height: 1 });
            }}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-theme-primary cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        </div>

        {/* Interactive Crop Stage */}
        <div
          className="flex-1 min-h-0 overflow-auto overscroll-contain bg-slate-900/90 p-4 flex items-center justify-center select-none touch-none"
          onPointerMove={handlePointerMove}
          onPointerUp={endPointerDrag}
          onPointerCancel={endPointerDrag}
        >
          <div
            ref={stageRef}
            style={{ width: stageDims.w, height: stageDims.h }}
            className="relative overflow-hidden rounded shadow-xl bg-white"
          >
            <canvas ref={canvasRef} className="block h-full w-full" />

            {/* Dimmed outer mask (4 regions around crop rect) */}
            <div
              className="pointer-events-none absolute top-0 left-0 right-0 bg-slate-950/60"
              style={{ height: `${crop.y * 100}%` }}
            />
            <div
              className="pointer-events-none absolute bottom-0 left-0 right-0 bg-slate-950/60"
              style={{ height: `${Math.max(0, (1 - crop.y - crop.height) * 100)}%` }}
            />
            <div
              className="pointer-events-none absolute left-0 bg-slate-950/60"
              style={{
                top: `${crop.y * 100}%`,
                height: `${crop.height * 100}%`,
                width: `${crop.x * 100}%`,
              }}
            />
            <div
              className="pointer-events-none absolute right-0 bg-slate-950/60"
              style={{
                top: `${crop.y * 100}%`,
                height: `${crop.height * 100}%`,
                width: `${Math.max(0, (1 - crop.x - crop.width) * 100)}%`,
              }}
            />

            {/* Interactive Crop Selection Box */}
            <div
              data-testid="print-crop-box"
              onPointerDown={(e) => startPointerDrag('move', e)}
              style={{
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.width * 100}%`,
                height: `${crop.height * 100}%`,
              }}
              className="absolute border-2 border-white shadow-[0_0_0_1px_rgba(15,23,42,0.5)] cursor-move touch-none"
            >
              {/* Rule-of-thirds grid */}
              <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                <div className="border-r border-b border-white/35" />
                <div className="border-r border-b border-white/35" />
                <div className="border-b border-white/35" />
                <div className="border-r border-b border-white/35" />
                <div className="border-r border-b border-white/35" />
                <div className="border-b border-white/35" />
                <div className="border-r border-white/35" />
                <div className="border-r border-white/35" />
                <div />
              </div>

              {/* 4 Corner Resize Handles */}
              {(
                [
                  { h: 'nw', cls: '-top-2 -left-2 cursor-nwse-resize' },
                  { h: 'ne', cls: '-top-2 -right-2 cursor-nesw-resize' },
                  { h: 'sw', cls: '-bottom-2 -left-2 cursor-nesw-resize' },
                  { h: 'se', cls: '-bottom-2 -right-2 cursor-nwse-resize' },
                ] as const
              ).map(({ h, cls }) => (
                <button
                  key={h}
                  type="button"
                  aria-label={`Resize crop ${h}`}
                  onPointerDown={(e) => startPointerDrag(h, e)}
                  className={`absolute ${cls} h-5 w-5 rounded-full border-2 border-slate-900 bg-white shadow-md touch-none`}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--ps-border)] px-4 py-2.5">
          <span className="text-[11px] font-medium text-[var(--ps-text-muted)] tabular-nums">
            {isFullFrame(crop)
              ? 'Full page (no crop)'
              : `${Math.round(crop.width * 100)}% × ${Math.round(crop.height * 100)}% selected`}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="print-crop-apply-btn"
              onClick={() => {
                onApply(isFullFrame(crop) ? null : crop);
                onClose();
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-theme-primary px-3.5 text-xs font-bold text-theme-primary-foreground hover:opacity-95 cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Apply Crop</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default PageCropModal;
