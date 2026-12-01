'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Loader2, Minus, Plus, X, ZoomIn } from 'lucide-react';
import { useModalLock } from '@/hooks/useModalLock';
import { useHydrated } from '@/hooks/useHydrated';

/**
 * v26b — Interactive circular Avatar Crop & Zoom modal.
 *
 * Drag to pan, zoom 1×–3×, preview the exact circular crop, then
 * "Apply & Compress" renders a 512×512 square on an HTML5 canvas and hands it
 * back as a WebP `File` (the caller then runs `compressAvatarToWebp`, <=150 KB).
 */

const FRAME_PX = 260;
const OUTPUT_PX = 512;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

export interface AvatarCropModalProps {
  file: File | null;
  onCancel: () => void;
  onApply: (cropped: File) => void | Promise<void>;
  isApplying?: boolean;
}

interface ImgMeta {
  url: string;
  w: number;
  h: number;
}

export function AvatarCropModal({
  file,
  onCancel,
  onApply,
  isApplying = false,
}: AvatarCropModalProps) {
  const mounted = useHydrated();
  const isOpen = Boolean(file);
  useModalLock(isOpen, onCancel);

  const [img, setImg] = useState<ImgMeta | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const imgElRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number } | null>(null);

  // Load selected file into an object URL (revoked on change/close)
  useEffect(() => {
    if (!file) {
      setImg(null);
      return;
    }
    const url = URL.createObjectURL(file);
    let active = true;
    const probe = new Image();
    probe.onload = () => {
      if (!active) return;
      setImg({ url, w: probe.naturalWidth, h: probe.naturalHeight });
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setLoadError(null);
    };
    probe.onerror = () => {
      if (active) setLoadError('This photo could not be read. Please choose a JPG, PNG or WebP image.');
    };
    probe.src = url;
    return () => {
      active = false;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  // Image draw size (CSS px) at the current zoom; base scale makes the short side cover the frame
  const baseScale = img ? FRAME_PX / Math.min(img.w, img.h) : 1;
  const drawW = img ? img.w * baseScale * zoom : FRAME_PX;
  const drawH = img ? img.h * baseScale * zoom : FRAME_PX;

  const clampOffset = useCallback(
    (x: number, y: number, w = drawW, h = drawH) => {
      const maxX = Math.max(0, (w - FRAME_PX) / 2);
      const maxY = Math.max(0, (h - FRAME_PX) / 2);
      return {
        x: Math.min(maxX, Math.max(-maxX, x)),
        y: Math.min(maxY, Math.max(-maxY, y)),
      };
    },
    [drawW, drawH]
  );

  const applyZoom = (next: number) => {
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    setZoom(z);
    if (img) {
      const w = img.w * baseScale * z;
      const h = img.h * baseScale * z;
      setOffset((o) => clampOffset(o.x, o.y, w, h));
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: offset.x, oy: offset.y };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    setOffset(clampOffset(d.ox + (e.clientX - d.sx), d.oy + (e.clientY - d.sy)));
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.id === e.pointerId) dragRef.current = null;
  };
  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    applyZoom(zoom - e.deltaY * 0.0015);
  };

  // Escape key
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isApplying) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, isApplying, onCancel]);

  const handleApply = async () => {
    const el = imgElRef.current;
    if (!img || !el || !file) return;
    const canvas = document.createElement('canvas');
    canvas.width = OUTPUT_PX;
    canvas.height = OUTPUT_PX;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const k = OUTPUT_PX / FRAME_PX;
    // Top-left of the drawn image relative to the frame's top-left
    const left = (FRAME_PX - drawW) / 2 + offset.x;
    const top = (FRAME_PX - drawH) / 2 + offset.y;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, OUTPUT_PX, OUTPUT_PX);
    ctx.drawImage(el, left * k, top * k, drawW * k, drawH * k);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.92)
    );
    if (!blob) return;
    const baseName = (file.name || 'avatar').replace(/\.[a-z0-9]+$/i, '');
    await onApply(new File([blob], `${baseName}-cropped.webp`, { type: 'image/webp' }));
  };

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="avatar-crop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="dialog"
          aria-modal="true"
          aria-label="Crop and zoom profile photo"
          data-testid="avatar-crop-modal"
          className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-xs p-0 sm:p-4 overscroll-none"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isApplying) onCancel();
          }}
        >
          <motion.div
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto overscroll-contain rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-2">
              <h3 className="text-sm font-bold">Crop &amp; Zoom Photo</h3>
              <button
                type="button"
                onClick={onCancel}
                disabled={isApplying}
                aria-label="Cancel crop"
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer disabled:opacity-50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-col items-center gap-4 px-4 py-5">
              {loadError ? (
                <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                  {loadError}
                </p>
              ) : (
                <div
                  data-testid="avatar-crop-frame"
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  onWheel={onWheel}
                  style={{ width: FRAME_PX, height: FRAME_PX, touchAction: 'none' }}
                  className="relative overflow-hidden rounded-2xl bg-[var(--ps-bg)] cursor-grab active:cursor-grabbing select-none"
                >
                  {img ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      ref={imgElRef}
                      src={img.url}
                      alt=""
                      draggable={false}
                      style={{
                        width: drawW,
                        height: drawH,
                        maxWidth: 'none',
                        left: (FRAME_PX - drawW) / 2 + offset.x,
                        top: (FRAME_PX - drawH) / 2 + offset.y,
                      }}
                      className="absolute pointer-events-none"
                    />
                  ) : (
                    <div className="absolute inset-0 dd-shimmer" />
                  )}
                  {/* Circular crop mask */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-full"
                    style={{ boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.55)' }}
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-white/80"
                  />
                </div>
              )}

              <div className="flex w-full max-w-[300px] items-center gap-2">
                <button
                  type="button"
                  aria-label="Zoom out"
                  onClick={() => applyZoom(zoom - 0.25)}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] cursor-pointer"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <input
                  type="range"
                  min={MIN_ZOOM}
                  max={MAX_ZOOM}
                  step={0.01}
                  value={zoom}
                  onChange={(e) => applyZoom(Number(e.target.value))}
                  aria-label="Zoom"
                  data-testid="avatar-crop-zoom"
                  className="min-h-[44px] flex-1 accent-[var(--ps-accent)]"
                />
                <button
                  type="button"
                  aria-label="Zoom in"
                  onClick={() => applyZoom(zoom + 0.25)}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              <p className="inline-flex items-center gap-1 text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                <ZoomIn className="h-3.5 w-3.5" /> {zoom.toFixed(2)}× · Drag to reposition
              </p>
            </div>

            <div className="flex items-center gap-2 border-t border-[var(--ps-border)] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={onCancel}
                disabled={isApplying}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleApply()}
                disabled={!img || isApplying || Boolean(loadError)}
                data-testid="avatar-crop-apply"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] cursor-pointer disabled:opacity-50"
              >
                {isApplying ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                <span>Apply &amp; Compress</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export default AvatarCropModal;
