'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Crop,
  FileText,
  Loader2,
  Maximize2,
  Plus,
  RotateCw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  PDFDocumentProxy,
  RenderTask,
} from 'pdfjs-dist/types/src/display/api';
import { PageCropModal } from '@/components/print/PageCropModal';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import type {
  PrintImageFitMode,
  PrintPageCropRect,
  PrintPaperSize,
  PrintTurnType,
} from '@/lib/print-orders/types';

type PdfJsModule = typeof import('pdfjs-dist');

let cachedPdfJsPromise: Promise<PdfJsModule> | null = null;

async function loadPdfJsClient(): Promise<PdfJsModule> {
  if (typeof window === 'undefined') {
    throw new Error('PDF preview requires a browser environment.');
  }
  if (!cachedPdfJsPromise) {
    cachedPdfJsPromise = import('pdfjs-dist').then((mod) => {
      try {
        mod.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url
        ).toString();
      } catch {
        // Worker URL fallback handled gracefully by pdfjs-dist or catch path
      }
      return mod;
    });
  }
  return cachedPdfJsPromise;
}

export interface ClientPdfInspectionResult {
  pageCount: number | null;
  isEncrypted: boolean;
  error: string | null;
}

/**
 * Inspects a local PDF File client-side via pdfjs-dist to detect password encryption
 * immediately and extract an exact page count before upload.
 */
export async function inspectPdfFileClient(
  file: File
): Promise<ClientPdfInspectionResult> {
  try {
    const buffer = await file.arrayBuffer();
    const pdfjsLib = await loadPdfJsClient();
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
    const doc = await loadingTask.promise;
    const count = Math.max(1, doc.numPages || 1);
    await doc.cleanup().catch(() => {});
    await loadingTask.destroy().catch(() => {});
    return { pageCount: count, isEncrypted: false, error: null };
  } catch (err) {
    const errName =
      err && typeof err === 'object' && 'name' in err
        ? String((err as { name?: unknown }).name)
        : '';
    const errMsg = err instanceof Error ? err.message : String(err ?? '');
    if (
      errName === 'PasswordException' ||
      /password|encrypted/i.test(errMsg)
    ) {
      return {
        pageCount: null,
        isEncrypted: true,
        error:
          'This PDF is password-protected. Please remove the password (or Print to PDF) and upload again.',
      };
    }
    return {
      pageCount: null,
      isEncrypted: false,
      error: null,
    };
  }
}

export interface InlineDocumentPreviewProps {
  /** Local object URL or short-lived signed URL for PDF or single image preview */
  pdfUrl: string | null;
  /** Optional local File object (avoids re-fetching blob URLs when staged locally) */
  file?: File | null;
  mimeType: string;
  title: string;
  totalPages: number;
  /** Explicit turn classification ('pdf' | 'single_image' | 'photo_batch') */
  turnType?: PrintTurnType;
  /** Selected sheet size for paper-ratio preview and paper-locked crop */
  paperSize?: PrintPaperSize;
  /** Fit Inside vs Fill Paper scaling for image turns */
  fitMode?: PrintImageFitMode;
  onChangeFitMode?: (mode: PrintImageFitMode) => void;
  /** 1-based page numbers currently selected for printing */
  selectedPages?: number[];
  /** Tap-to-toggle page inclusion from the visual thumbnail strip */
  onTogglePage?: (pageNumber: number) => void;
  /** Per-page rotation map (1-based pageNum -> 0 | 90 | 180 | 270) */
  pageRotations?: Record<number, number>;
  /** Per-page normalized crop map (1-based pageNum -> PrintPageCropRect) */
  pageCrops?: Record<number, PrintPageCropRect>;
  /** Rotate active page/photo 90 deg clockwise */
  onRotatePage?: (pageNumber: number) => void;
  /** Update/reset crop rect for active page/photo */
  onChangePageCrop?: (
    pageNumber: number,
    crop: PrintPageCropRect | null
  ) => void;
  /** Source photo URLs for single_image (length 1) or photo_batch (length 2+) */
  sourcePhotoUrls?: string[];
  /** Legacy per-photo rotation array (still supported alongside pageRotations) */
  sourcePhotoRotations?: number[];
  /** Legacy rotate handler (0-based photoIndex) */
  onRotatePhoto?: (photoIndex: number) => void;
  /** Remove individual photo from batch (0-based photoIndex) */
  onRemovePhoto?: (photoIndex: number) => void;
  /** Subtle "+ Add photo" trigger on single_image / photo_batch turns */
  onAddMorePhotos?: () => void;
  isPhotoUpdating?: boolean;
  /** Notifies parent if a password-protected PDF is detected */
  onPasswordError?: (message: string) => void;
  /** Syncs resolved PDF page count back if different from heuristic */
  onPageCountResolved?: (numPages: number) => void;
  compact?: boolean;
}

const THUMB_BATCH_LIMIT = 24;

function normalizeDeg(deg: number | undefined): 0 | 90 | 180 | 270 {
  const n = (((Math.round(Number(deg ?? 0) / 90) * 90) % 360) + 360) % 360;
  if (n === 90 || n === 180 || n === 270) return n;
  return 0;
}

function hasActiveCrop(crop: PrintPageCropRect | undefined | null): boolean {
  if (!crop) return false;
  return !(
    crop.x <= 0.005 &&
    crop.y <= 0.005 &&
    crop.width >= 0.99 &&
    crop.height >= 0.99
  );
}

/**
 * Draws an HTMLImageElement onto a paper-proportioned canvas with live
 * rotation, normalized crop, and Fit Inside vs Fill Paper layout.
 */
function paintImageToPaperCanvas(params: {
  canvas: HTMLCanvasElement;
  img: HTMLImageElement;
  rotationDeg: number;
  crop?: PrintPageCropRect | null;
  fitMode: PrintImageFitMode;
  maxWidth: number;
  maxHeight: number;
}) {
  const { canvas, img, rotationDeg, crop, fitMode, maxWidth, maxHeight } = params;
  const rot = normalizeDeg(rotationDeg);
  const swap = rot === 90 || rot === 270;
  const natW = Math.max(1, img.naturalWidth || img.width);
  const natH = Math.max(1, img.naturalHeight || img.height);
  const rotW = swap ? natH : natW;
  const rotH = swap ? natW : natH;

  // Offscreen rotated canvas
  const offScale = Math.min(1, 1200 / Math.max(1, rotW, rotH));
  const offW = Math.max(1, Math.round(rotW * offScale));
  const offH = Math.max(1, Math.round(rotH * offScale));
  const off = document.createElement('canvas');
  off.width = offW;
  off.height = offH;
  const oCtx = off.getContext('2d');
  if (!oCtx) return;
  oCtx.fillStyle = '#FFFFFF';
  oCtx.fillRect(0, 0, offW, offH);
  oCtx.save();
  oCtx.translate(offW / 2, offH / 2);
  if (rot !== 0) {
    oCtx.rotate((rot * Math.PI) / 180);
  }
  const drawW = natW * offScale;
  const drawH = natH * offScale;
  oCtx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  oCtx.restore();

  const sx = crop ? Math.round(crop.x * offW) : 0;
  const sy = crop ? Math.round(crop.y * offH) : 0;
  const sw = crop ? Math.max(1, Math.round(crop.width * offW)) : offW;
  const sh = crop ? Math.max(1, Math.round(crop.height * offH)) : offH;

  // Paper sheet aspect (ISO A4/A3: 1:1.414 Portrait or Landscape matching cropped orientation)
  const isLandscape = sw > sh * 1.04;
  const sheetAspect = isLandscape ? Math.SQRT2 : 1 / Math.SQRT2;

  let dispW = maxWidth;
  let dispH = dispW / sheetAspect;
  if (dispH > maxHeight) {
    dispH = maxHeight;
    dispW = dispH * sheetAspect;
  }
  dispW = Math.max(90, Math.round(dispW));
  dispH = Math.max(90, Math.round(dispH));

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(dispW * dpr);
  canvas.height = Math.round(dispH * dpr);
  canvas.style.width = `${dispW}px`;
  canvas.style.height = `${dispH}px`;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (fitMode === 'fill') {
    const s = Math.max(canvas.width / sw, canvas.height / sh);
    const dw = sw * s;
    const dh = sh * s;
    ctx.drawImage(
      off,
      sx,
      sy,
      sw,
      sh,
      (canvas.width - dw) / 2,
      (canvas.height - dh) / 2,
      dw,
      dh
    );
  } else {
    const margin = Math.round(Math.min(canvas.width, canvas.height) * 0.03);
    const availW = canvas.width - margin * 2;
    const availH = canvas.height - margin * 2;
    const s = Math.min(availW / sw, availH / sh);
    const dw = sw * s;
    const dh = sh * s;
    ctx.drawImage(
      off,
      sx,
      sy,
      sw,
      sh,
      (canvas.width - dw) / 2,
      (canvas.height - dh) / 2,
      dw,
      dh
    );
  }
}

interface PdfPageThumbnailProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  isActive: boolean;
  isSelected: boolean;
  selectionEnabled: boolean;
  rotationDeg: number;
  isCropped: boolean;
  onClick: () => void;
}

function PdfPageThumbnail({
  pdfDoc,
  pageNumber,
  isActive,
  isSelected,
  selectionEnabled,
  rotationDeg,
  isCropped,
  onClick,
}: PdfPageThumbnailProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    if (pageNumber > THUMB_BATCH_LIMIT) return;
    let cancelled = false;
    let activeTask: RenderTask | null = null;

    const renderThumb = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const baseViewport = page.getViewport({
          scale: 1,
          rotation: (page.rotate + normalizeDeg(rotationDeg)) % 360,
        });
        const targetWidth = 60;
        const scale = Math.min(
          targetWidth / Math.max(1, baseViewport.width),
          72 / Math.max(1, baseViewport.height)
        );
        const viewport = page.getViewport({
          scale,
          rotation: (page.rotate + normalizeDeg(rotationDeg)) % 360,
        });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.round(viewport.width)}px`;
        canvas.style.height = `${Math.round(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const task = page.render({
          canvas,
          canvasContext: ctx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        activeTask = task;
        await task.promise;
        if (!cancelled) {
          setRendered(true);
        }
      } catch {
        // Cancelled or transient thumbnail error — numeric fallback remains clean
      }
    };

    void renderThumb();
    return () => {
      cancelled = true;
      try {
        activeTask?.cancel();
      } catch {
        // Ignore cancel errors
      }
    };
  }, [pdfDoc, pageNumber, rotationDeg]);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selectionEnabled ? isSelected : isActive}
      aria-label={
        selectionEnabled
          ? `Page ${pageNumber} — ${isSelected ? 'Included, tap to skip' : 'Skipped, tap to include'}`
          : `View page ${pageNumber}`
      }
      data-testid={`print-page-thumb-${pageNumber}`}
      className={`group relative flex w-[68px] shrink-0 flex-col items-center rounded-lg border p-1 transition-all cursor-pointer ${
        isActive
          ? 'border-theme-primary ring-2 ring-theme-primary/25 bg-theme-primary/8'
          : isSelected
            ? 'border-emerald-500/45 bg-[var(--ps-bg)] hover:border-theme-primary'
            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] opacity-50 grayscale hover:opacity-80'
      }`}
    >
      <div className="relative flex h-[76px] w-full items-center justify-center overflow-hidden rounded bg-white border border-slate-200/70">
        {pageNumber <= THUMB_BATCH_LIMIT ? (
          <canvas
            ref={canvasRef}
            className={`max-h-full max-w-full transition-opacity ${
              rendered ? 'opacity-100' : 'opacity-0'
            }`}
          />
        ) : null}
        {(!rendered || pageNumber > THUMB_BATCH_LIMIT) && (
          <span className="absolute inset-0 flex items-center justify-center text-[11px] font-bold text-slate-500 tabular-nums">
            P{pageNumber}
          </span>
        )}
        {isCropped && (
          <span
            title="Cropped"
            className="absolute bottom-1 left-1 flex h-4 w-4 items-center justify-center rounded bg-theme-primary/90 text-white"
          >
            <Crop className="h-2.5 w-2.5" />
          </span>
        )}
        {selectionEnabled && (
          <span
            className={`absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold shadow-xs ${
              isSelected
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-900/65 text-white'
            }`}
          >
            {isSelected ? (
              <Check className="h-2.5 w-2.5" />
            ) : (
              <X className="h-2.5 w-2.5" />
            )}
          </span>
        )}
      </div>
      <span className="mt-1 text-[10px] font-bold tabular-nums text-[var(--ps-text)]">
        P{pageNumber}
        {normalizeDeg(rotationDeg) !== 0 ? ` · ${normalizeDeg(rotationDeg)}°` : ''}
      </span>
    </button>
  );
}

export function InlineDocumentPreview({
  pdfUrl,
  file = null,
  mimeType,
  title,
  totalPages,
  turnType,
  paperSize = 'A4',
  fitMode = 'fit',
  onChangeFitMode,
  selectedPages,
  onTogglePage,
  pageRotations,
  pageCrops,
  onRotatePage,
  onChangePageCrop,
  sourcePhotoUrls = [],
  sourcePhotoRotations = [],
  onRotatePhoto,
  onRemovePhoto,
  onAddMorePhotos,
  isPhotoUpdating = false,
  onPasswordError,
  onPageCountResolved,
  compact = false,
}: InlineDocumentPreviewProps) {
  const isHydrated = useHydrated();

  const effectiveTurnType: PrintTurnType = useMemo(() => {
    if (turnType) return turnType;
    if (sourcePhotoUrls.length > 1) return 'photo_batch';
    if (sourcePhotoUrls.length === 1) return 'single_image';
    if (mimeType.toLowerCase().startsWith('image/')) return 'single_image';
    return 'pdf';
  }, [turnType, sourcePhotoUrls.length, mimeType]);

  const isSingleImage = effectiveTurnType === 'single_image';
  const isPhotoBatch = effectiveTurnType === 'photo_batch';
  const isImageTurn = isSingleImage || isPhotoBatch;

  const [resolvedPageCount, setResolvedPageCount] = useState<number>(
    Math.max(1, totalPages || (isImageTurn ? Math.max(1, sourcePhotoUrls.length) : 1))
  );
  const [activePage, setActivePage] = useState<number>(1);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [isPasswordLocked, setIsPasswordLocked] = useState<boolean>(false);

  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const modalCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [isZoomOpen, setIsZoomOpen] = useState<boolean>(false);
  const [zoomScale, setZoomScale] = useState<number>(1.35);

  const [isCropOpen, setIsCropOpen] = useState<boolean>(false);
  const [cropSourceUrl, setCropSourceUrl] = useState<string | null>(null);
  const [isPreparingCrop, setIsPreparingCrop] = useState<boolean>(false);

  const closeZoomModal = useCallback(() => {
    setIsZoomOpen(false);
  }, []);

  useModalLock(isZoomOpen, closeZoomModal);

  useEffect(() => {
    if (!isZoomOpen || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeZoomModal();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isZoomOpen, closeZoomModal]);

  const effectiveTotalPages = useMemo(() => {
    if (isSingleImage) return 1;
    if (isPhotoBatch) return Math.max(1, sourcePhotoUrls.length);
    return Math.max(1, resolvedPageCount || totalPages || 1);
  }, [isSingleImage, isPhotoBatch, sourcePhotoUrls.length, resolvedPageCount, totalPages]);

  const safeActivePage = Math.min(Math.max(1, activePage), effectiveTotalPages);

  const getRotationForPage = useCallback(
    (pageNum: number): 0 | 90 | 180 | 270 => {
      if (pageRotations && pageRotations[pageNum] !== undefined) {
        return normalizeDeg(pageRotations[pageNum]);
      }
      if (isImageTurn && sourcePhotoRotations[pageNum - 1] !== undefined) {
        return normalizeDeg(sourcePhotoRotations[pageNum - 1]);
      }
      return 0;
    },
    [pageRotations, isImageTurn, sourcePhotoRotations]
  );

  const getCropForPage = useCallback(
    (pageNum: number): PrintPageCropRect | null => {
      return pageCrops?.[pageNum] ?? null;
    },
    [pageCrops]
  );

  const activeRotation = getRotationForPage(safeActivePage);
  const activeCrop = getCropForPage(safeActivePage);

  const selectedSet = useMemo(() => {
    if (!selectedPages || selectedPages.length === 0) return null;
    return new Set(selectedPages);
  }, [selectedPages]);

  const selectionEnabled = Boolean(onTogglePage) && !isSingleImage;

  useEffect(() => {
    if (isSingleImage) {
      setResolvedPageCount(1);
    } else if (isPhotoBatch) {
      setResolvedPageCount(Math.max(1, sourcePhotoUrls.length));
    } else if (totalPages > 0 && !pdfDoc) {
      setResolvedPageCount(totalPages);
    }
  }, [isSingleImage, isPhotoBatch, sourcePhotoUrls.length, totalPages, pdfDoc]);

  const onPasswordErrorRef = useRef(onPasswordError);
  const onPageCountResolvedRef = useRef(onPageCountResolved);
  useEffect(() => {
    onPasswordErrorRef.current = onPasswordError;
    onPageCountResolvedRef.current = onPageCountResolved;
  }, [onPasswordError, onPageCountResolved]);

  // Load PDF document via pdfjs-dist for PDF turns
  useEffect(() => {
    if (isImageTurn) {
      setPdfDoc(null);
      setPdfError(null);
      setIsPasswordLocked(false);
      setIsLoadingPdf(false);
      return;
    }

    if (!file && !pdfUrl) {
      setPdfDoc(null);
      return;
    }

    let cancelled = false;
    let activeTask: { destroy: () => Promise<void> } | null = null;

    const loadDoc = async () => {
      setIsLoadingPdf(true);
      setPdfError(null);
      setIsPasswordLocked(false);

      try {
        const pdfjsLib = await loadPdfJsClient();
        let dataBytes: Uint8Array | null = null;
        if (file) {
          dataBytes = new Uint8Array(await file.arrayBuffer());
        } else if (pdfUrl) {
          const res = await fetch(pdfUrl);
          if (!res.ok) {
            throw new Error('Could not load PDF document preview.');
          }
          dataBytes = new Uint8Array(await res.arrayBuffer());
        }
        if (cancelled || !dataBytes) return;

        const loadingTask = pdfjsLib.getDocument({ data: dataBytes });
        activeTask = loadingTask;
        const doc = await loadingTask.promise;
        if (cancelled) {
          await doc.cleanup().catch(() => {});
          await loadingTask.destroy().catch(() => {});
          return;
        }
        setPdfDoc(doc);
        const count = Math.max(1, doc.numPages || 1);
        setResolvedPageCount(count);
        onPageCountResolvedRef.current?.(count);
      } catch (err) {
        if (cancelled) return;
        const errName =
          err && typeof err === 'object' && 'name' in err
            ? String((err as { name?: unknown }).name)
            : '';
        const errMsg = err instanceof Error ? err.message : String(err ?? '');
        if (
          errName === 'PasswordException' ||
          /password|encrypted/i.test(errMsg)
        ) {
          const msg =
            'This PDF is password-protected. Please remove the password and re-upload before submitting.';
          setIsPasswordLocked(true);
          setPdfError(msg);
          onPasswordErrorRef.current?.(msg);
        } else {
          setPdfError(
            'Could not render inline preview for this PDF, though page count and upload remain valid.'
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoadingPdf(false);
        }
      }
    };

    void loadDoc();

    return () => {
      cancelled = true;
      if (activeTask) {
        void activeTask.destroy().catch(() => {});
      }
    };
  }, [file, pdfUrl, isImageTurn]);

  const activePhotoUrl = useMemo(() => {
    if (!isImageTurn) return null;
    if (sourcePhotoUrls.length > 0) {
      return sourcePhotoUrls[safeActivePage - 1] || sourcePhotoUrls[0];
    }
    return pdfUrl;
  }, [isImageTurn, sourcePhotoUrls, safeActivePage, pdfUrl]);

  // Render active IMAGE turn onto WYSIWYG paper-ratio canvas (rotation + crop + Fit/Fill)
  useEffect(() => {
    if (!isImageTurn || !activePhotoUrl) return;
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      const canvas = stageCanvasRef.current;
      const wrap = stageWrapRef.current;
      if (!canvas || !wrap) return;
      const maxW = Math.max(160, Math.min(340, wrap.clientWidth - 24));
      const maxH = compact ? 180 : 250;
      paintImageToPaperCanvas({
        canvas,
        img,
        rotationDeg: activeRotation,
        crop: activeCrop,
        fitMode,
        maxWidth: maxW,
        maxHeight: maxH,
      });
    };
    img.src = activePhotoUrl;
    return () => {
      cancelled = true;
    };
  }, [isImageTurn, activePhotoUrl, activeRotation, activeCrop, fitMode, compact]);

  // Render active PDF page onto inline HiDPI canvas (with live rotation + crop!)
  useEffect(() => {
    if (!pdfDoc || isImageTurn) return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    const drawStage = async () => {
      try {
        const page = await pdfDoc.getPage(safeActivePage);
        if (cancelled) return;
        const canvas = stageCanvasRef.current;
        const wrap = stageWrapRef.current;
        if (!canvas || !wrap) return;

        const effectiveRot = (page.rotate + activeRotation) % 360;
        const baseViewport = page.getViewport({
          scale: 1,
          rotation: effectiveRot,
        });
        const availW = Math.max(200, Math.min(380, wrap.clientWidth - 24));
        const availH = compact ? 180 : 255;

        const crop = hasActiveCrop(activeCrop) ? activeCrop! : null;
        const renderScale = Math.min(
          2.0,
          Math.max(
            availW / Math.max(1, baseViewport.width),
            availH / Math.max(1, baseViewport.height)
          ) * (crop ? 1.5 : 1)
        );
        const viewport = page.getViewport({
          scale: Math.min(2.2, Math.max(0.6, renderScale)),
          rotation: effectiveRot,
        });

        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.floor(viewport.width));
        off.height = Math.max(1, Math.floor(viewport.height));
        const oCtx = off.getContext('2d');
        if (!oCtx) return;
        oCtx.fillStyle = '#FFFFFF';
        oCtx.fillRect(0, 0, off.width, off.height);

        const task = page.render({
          canvas: off,
          canvasContext: oCtx,
          viewport,
        });
        renderTask = task;
        await task.promise;
        if (cancelled) return;

        const sx = crop ? Math.round(crop.x * off.width) : 0;
        const sy = crop ? Math.round(crop.y * off.height) : 0;
        const sw = crop ? Math.max(1, Math.round(crop.width * off.width)) : off.width;
        const sh = crop ? Math.max(1, Math.round(crop.height * off.height)) : off.height;

        const fit = Math.min(availW / sw, availH / sh);
        const dispW = Math.max(80, Math.round(sw * fit));
        const dispH = Math.max(80, Math.round(sh * fit));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.width = Math.round(dispW * dpr);
        canvas.height = Math.round(dispH * dpr);
        canvas.style.width = `${dispW}px`;
        canvas.style.height = `${dispH}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(off, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      } catch {
        // Cancelled on quick page flip or unmount
      }
    };

    void drawStage();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // Ignore cancel errors
      }
    };
  }, [pdfDoc, safeActivePage, isImageTurn, activeRotation, activeCrop, compact]);

  // Render zoom modal canvas (PDF or Image) when open
  useEffect(() => {
    if (!isZoomOpen) return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    if (isImageTurn && activePhotoUrl) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (cancelled) return;
        const canvas = modalCanvasRef.current;
        if (!canvas) return;
        paintImageToPaperCanvas({
          canvas,
          img,
          rotationDeg: activeRotation,
          crop: activeCrop,
          fitMode,
          maxWidth: Math.min(720, window.innerWidth - 56),
          maxHeight: Math.min(680, window.innerHeight * 0.72),
        });
      };
      img.src = activePhotoUrl;
      return () => {
        cancelled = true;
      };
    }

    if (!pdfDoc) return;

    const drawModal = async () => {
      try {
        const page = await pdfDoc.getPage(safeActivePage);
        if (cancelled) return;
        const canvas = modalCanvasRef.current;
        if (!canvas) return;

        const effectiveRot = (page.rotate + activeRotation) % 360;
        const viewport = page.getViewport({
          scale: zoomScale,
          rotation: effectiveRot,
        });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.floor(viewport.width * dpr));
        off.height = Math.max(1, Math.floor(viewport.height * dpr));
        const oCtx = off.getContext('2d');
        if (!oCtx) return;
        oCtx.fillStyle = '#FFFFFF';
        oCtx.fillRect(0, 0, off.width, off.height);

        const task = page.render({
          canvas: off,
          canvasContext: oCtx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        renderTask = task;
        await task.promise;
        if (cancelled) return;

        const crop = hasActiveCrop(activeCrop) ? activeCrop! : null;
        const sx = crop ? Math.round(crop.x * off.width) : 0;
        const sy = crop ? Math.round(crop.y * off.height) : 0;
        const sw = crop ? Math.max(1, Math.round(crop.width * off.width)) : off.width;
        const sh = crop ? Math.max(1, Math.round(crop.height * off.height)) : off.height;

        canvas.width = sw;
        canvas.height = sh;
        canvas.style.width = `${Math.round(sw / dpr)}px`;
        canvas.style.height = `${Math.round(sh / dpr)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, sw, sh);
        ctx.drawImage(off, sx, sy, sw, sh, 0, 0, sw, sh);
      } catch {
        // Ignore cancel
      }
    };

    void drawModal();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // Ignore cancel
      }
    };
  }, [
    isZoomOpen,
    pdfDoc,
    isImageTurn,
    activePhotoUrl,
    safeActivePage,
    zoomScale,
    activeRotation,
    activeCrop,
    fitMode,
  ]);

  // Open Crop Modal (for PDFs, renders uncropped page to a crisp data URL first)
  const handleOpenCrop = useCallback(async () => {
    if (isImageTurn) {
      if (!activePhotoUrl) return;
      setCropSourceUrl(activePhotoUrl);
      setIsCropOpen(true);
      return;
    }

    if (!pdfDoc) return;
    setIsPreparingCrop(true);
    try {
      const page = await pdfDoc.getPage(safeActivePage);
      const viewport = page.getViewport({
        scale: 1.5,
        rotation: page.rotate,
      });
      const off = document.createElement('canvas');
      off.width = Math.max(1, Math.floor(viewport.width));
      off.height = Math.max(1, Math.floor(viewport.height));
      const ctx = off.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, off.width, off.height);
      await page.render({ canvas: off, canvasContext: ctx, viewport }).promise;
      setCropSourceUrl(off.toDataURL('image/jpeg', 0.9));
      setIsCropOpen(true);
    } catch {
      // Ignore transient crop prep errors
    } finally {
      setIsPreparingCrop(false);
    }
  }, [isImageTurn, activePhotoUrl, pdfDoc, safeActivePage]);

  const handleRotateActive = useCallback(() => {
    if (onRotatePage) {
      onRotatePage(safeActivePage);
    } else if (onRotatePhoto && isImageTurn) {
      onRotatePhoto(safeActivePage - 1);
    }
  }, [onRotatePage, onRotatePhoto, safeActivePage, isImageTurn]);

  const canRotate = Boolean(onRotatePage || (isImageTurn && onRotatePhoto));
  const canCrop = Boolean(onChangePageCrop) && !isPasswordLocked && !pdfError;

  const isCurrentPageIncluded = selectedSet
    ? selectedSet.has(safeActivePage)
    : true;

  const pageNumbers = useMemo(
    () => Array.from({ length: effectiveTotalPages }, (_, i) => i + 1),
    [effectiveTotalPages]
  );

  // Fullscreen / Zoom Modal (shared for PDF & Image turns)
  const zoomModal =
    isHydrated && isZoomOpen
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Full preview — ${title}`}
            data-testid="print-preview-zoom-modal"
            data-portal-modal="true"
            className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/80 p-2 sm:p-4 backdrop-blur-xs overscroll-none"
            onClick={closeZoomModal}
          >
            <div
              className="relative flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Top Toolbar */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-[var(--ps-text)]">
                    {title}
                  </p>
                  {!isSingleImage && (
                    <p className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                      Page {safeActivePage} of {effectiveTotalPages}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {effectiveTotalPages > 1 && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={safeActivePage <= 1}
                        onClick={() => setActivePage((p) => Math.max(1, p - 1))}
                        aria-label="Previous page"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={safeActivePage >= effectiveTotalPages}
                        onClick={() =>
                          setActivePage((p) =>
                            Math.min(effectiveTotalPages, p + 1)
                          )
                        }
                        aria-label="Next page"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  {!isImageTurn && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setZoomScale((z) =>
                            Math.max(0.75, +(z - 0.25).toFixed(2))
                          )
                        }
                        aria-label="Zoom out"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] cursor-pointer"
                      >
                        <ZoomOut className="h-3.5 w-3.5" />
                      </button>
                      <span className="min-w-[3rem] text-center font-mono text-[11px] font-bold text-[var(--ps-text)] tabular-nums">
                        {Math.round(zoomScale * 100)}%
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setZoomScale((z) =>
                            Math.min(2.6, +(z + 0.25).toFixed(2))
                          )
                        }
                        aria-label="Zoom in"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] cursor-pointer"
                      >
                        <ZoomIn className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={closeZoomModal}
                    aria-label="Close full preview"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-rose-500/15 hover:text-rose-600 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Scrollable Zoom Body */}
              <div className="flex-1 min-h-0 overflow-auto overscroll-contain bg-[var(--ps-bg)] p-3 sm:p-5 flex items-start justify-center">
                <canvas
                  ref={modalCanvasRef}
                  className="rounded-lg border border-slate-200 bg-white shadow-md"
                />
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  const showThumbnailStrip =
    !isSingleImage &&
    ((isPhotoBatch && sourcePhotoUrls.length > 1) ||
      (!isImageTurn && pdfDoc && effectiveTotalPages > 1 && !pdfError));

  return (
    <div
      data-testid="inline-document-preview"
      className="space-y-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5"
    >
      {/* Top Preview Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Left: Page indicator (HIDDEN for single_image!) */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[var(--ps-text)] tabular-nums">
          {!isSingleImage ? (
            <>
              <span>
                {isPhotoBatch ? 'Photo' : 'Page'} {safeActivePage} of{' '}
                {effectiveTotalPages}
              </span>
              {selectionEnabled && !isPasswordLocked && (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                    isCurrentPageIncluded
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-500/15 text-[var(--ps-text-muted)]'
                  }`}
                >
                  {isCurrentPageIncluded ? 'Included ✓' : 'Skipped'}
                </span>
              )}
            </>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
              {paperSize} Sheet Preview
            </span>
          )}

          {activeRotation !== 0 && (
            <span className="rounded-md bg-theme-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-theme-primary tabular-nums">
              {activeRotation}°
            </span>
          )}
          {hasActiveCrop(activeCrop) && (
            <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
              Cropped
            </span>
          )}
          {isPhotoUpdating && (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-theme-primary">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>Updating…</span>
            </span>
          )}
        </div>

        {/* Right: Rotate, Crop, Fit/Fill, Pager, Open Full */}
        <div className="flex flex-wrap items-center gap-1">
          {canRotate && !isPasswordLocked && !pdfError && (
            <button
              type="button"
              disabled={isPhotoUpdating}
              data-testid={`print-page-rotate-btn-${safeActivePage}`}
              onClick={handleRotateActive}
              title="Rotate 90° clockwise"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-bold text-[var(--ps-text)] hover:border-theme-primary hover:text-theme-primary disabled:opacity-40 cursor-pointer"
            >
              <RotateCw className="h-3 w-3" />
              <span>Rotate</span>
            </button>
          )}

          {canCrop && (
            <button
              type="button"
              disabled={isPreparingCrop || isPhotoUpdating}
              data-testid={`print-page-crop-btn-${safeActivePage}`}
              onClick={() => void handleOpenCrop()}
              title="Crop page to paper ratio"
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition-colors disabled:opacity-40 cursor-pointer ${
                hasActiveCrop(activeCrop)
                  ? 'border-theme-primary bg-theme-primary/12 text-theme-primary'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-theme-primary hover:text-theme-primary'
              }`}
            >
              {isPreparingCrop ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Crop className="h-3 w-3" />
              )}
              <span>Crop</span>
            </button>
          )}

          {isImageTurn && onChangeFitMode && (
            <div
              role="group"
              aria-label="Image paper fit"
              className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5"
            >
              <button
                type="button"
                data-testid="print-image-fit-btn"
                onClick={() => onChangeFitMode('fit')}
                className={`h-7 rounded-md px-2 text-[10px] font-bold transition-colors cursor-pointer ${
                  fitMode === 'fit'
                    ? 'bg-theme-primary text-theme-primary-foreground'
                    : 'text-[var(--ps-text-muted)]'
                }`}
              >
                Fit
              </button>
              <button
                type="button"
                data-testid="print-image-fill-btn"
                onClick={() => onChangeFitMode('fill')}
                className={`h-7 rounded-md px-2 text-[10px] font-bold transition-colors cursor-pointer ${
                  fitMode === 'fill'
                    ? 'bg-theme-primary text-theme-primary-foreground'
                    : 'text-[var(--ps-text-muted)]'
                }`}
              >
                Fill
              </button>
            </div>
          )}

          {isImageTurn && onAddMorePhotos && (
            <button
              type="button"
              data-testid="print-add-more-photo-btn"
              onClick={onAddMorePhotos}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-dashed border-theme-primary/45 bg-theme-primary/5 px-2 text-[11px] font-bold text-theme-primary hover:bg-theme-primary/12 cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              <span>Add photo</span>
            </button>
          )}

          {effectiveTotalPages > 1 && (
            <>
              <button
                type="button"
                disabled={safeActivePage <= 1}
                onClick={() => setActivePage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-theme-primary disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={safeActivePage >= effectiveTotalPages}
                onClick={() =>
                  setActivePage((p) => Math.min(effectiveTotalPages, p + 1))
                }
                aria-label="Next page"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-theme-primary disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          {!isPasswordLocked && !pdfError && (
            <button
              type="button"
              onClick={() => setIsZoomOpen(true)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-bold text-theme-primary hover:border-theme-primary cursor-pointer"
            >
              <Maximize2 className="h-3 w-3" />
              <span className="hidden sm:inline">Open Full</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Paper-Ratio WYSIWYG Preview Stage */}
      <div
        ref={stageWrapRef}
        className={`relative flex w-full items-center justify-center overflow-hidden rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 ${
          compact ? 'min-h-[160px] max-h-[210px]' : 'min-h-[195px] max-h-[280px]'
        }`}
      >
        {isImageTurn && activePhotoUrl ? (
          <div className="relative flex items-center justify-center">
            <canvas
              ref={stageCanvasRef}
              data-testid="print-image-paper-canvas"
              className={`rounded-sm border border-slate-200 bg-white shadow-sm transition-opacity ${
                !isCurrentPageIncluded ? 'opacity-45 grayscale' : ''
              }`}
            />
          </div>
        ) : isLoadingPdf ? (
          <div className="flex flex-col items-center justify-center gap-2 py-8 text-xs text-[var(--ps-text-muted)]">
            <Loader2 className="h-5 w-5 animate-spin text-theme-primary" />
            <span>Rendering PDF page preview…</span>
          </div>
        ) : isPasswordLocked || pdfError ? (
          <div
            role={isPasswordLocked ? 'alert' : undefined}
            className={`flex max-w-sm flex-col items-center gap-2 rounded-lg p-3 text-center text-xs ${
              isPasswordLocked
                ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                : 'text-[var(--ps-text-muted)]'
            }`}
          >
            {isPasswordLocked ? (
              <AlertCircle className="h-5 w-5 text-rose-500" />
            ) : (
              <FileText className="h-5 w-5 text-theme-primary" />
            )}
            <p className="font-semibold leading-snug">{pdfError}</p>
          </div>
        ) : (
          <div className="flex max-h-full w-full items-center justify-center overflow-auto">
            <canvas
              ref={stageCanvasRef}
              data-testid="print-pdf-stage-canvas"
              className={`rounded-sm border border-slate-200 bg-white shadow-sm transition-opacity ${
                !isCurrentPageIncluded ? 'opacity-45 grayscale' : ''
              }`}
            />
          </div>
        )}
      </div>

      {/* Horizontal Page / Photo Thumbnail Strip (STRICTLY hidden for single_image & 1-page PDFs) */}
      {showThumbnailStrip && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--ps-text-muted)]">
            <span className="font-bold uppercase tracking-wider">
              {selectionEnabled
                ? 'Tap page thumbnails to include or skip'
                : `Pages (${effectiveTotalPages})`}
            </span>
            {selectedSet && (
              <span className="font-semibold text-[var(--ps-text)] tabular-nums">
                {selectedSet.size} of {effectiveTotalPages} selected
              </span>
            )}
          </div>

          <div
            data-testid="print-page-thumbnail-strip"
            className="flex items-start gap-2 overflow-x-auto pb-1 no-scrollbar"
          >
            {isPhotoBatch
              ? sourcePhotoUrls.map((photoUrl, pIdx) => {
                  const pageNum = pIdx + 1;
                  const isActive = safeActivePage === pageNum;
                  const isSelected = selectedSet
                    ? selectedSet.has(pageNum)
                    : true;
                  const rot = getRotationForPage(pageNum);
                  const cropped = hasActiveCrop(getCropForPage(pageNum));

                  return (
                    <div
                      key={`photo-thumb-${pIdx}`}
                      className="flex w-[76px] shrink-0 flex-col items-center gap-1"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActivePage(pageNum);
                          onTogglePage?.(pageNum);
                        }}
                        aria-pressed={selectionEnabled ? isSelected : isActive}
                        data-testid={`print-page-thumb-${pageNum}`}
                        className={`relative flex h-[76px] w-full items-center justify-center overflow-hidden rounded-lg border p-0.5 transition-all cursor-pointer ${
                          isActive
                            ? 'border-theme-primary ring-2 ring-theme-primary/25 bg-theme-primary/8'
                            : isSelected
                              ? 'border-emerald-500/45 bg-[var(--ps-bg)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] opacity-50 grayscale'
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={photoUrl}
                          alt={`Photo ${pageNum}`}
                          style={
                            rot
                              ? { transform: `rotate(${rot}deg)` }
                              : undefined
                          }
                          className="h-full w-full rounded object-cover transition-transform"
                        />
                        <span className="absolute bottom-1 left-1 rounded bg-slate-950/75 px-1 py-0.5 text-[9px] font-bold text-white tabular-nums">
                          P{pageNum}
                        </span>
                        {cropped && (
                          <span className="absolute bottom-1 right-1 flex h-4 w-4 items-center justify-center rounded bg-theme-primary text-white">
                            <Crop className="h-2.5 w-2.5" />
                          </span>
                        )}
                        {selectionEnabled && (
                          <span
                            className={`absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold shadow-xs ${
                              isSelected
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-900/70 text-white'
                            }`}
                          >
                            {isSelected ? (
                              <Check className="h-2.5 w-2.5" />
                            ) : (
                              <X className="h-2.5 w-2.5" />
                            )}
                          </span>
                        )}
                      </button>

                      {(canRotate || onRemovePhoto) && (
                        <div className="flex w-full items-center justify-center gap-1">
                          {canRotate && (
                            <button
                              type="button"
                              disabled={isPhotoUpdating}
                              onClick={(e) => {
                                e.stopPropagation();
                                setActivePage(pageNum);
                                if (onRotatePage) {
                                  onRotatePage(pageNum);
                                } else {
                                  onRotatePhoto?.(pIdx);
                                }
                              }}
                              aria-label={`Rotate photo ${pageNum} 90 degrees`}
                              title="Rotate 90°"
                              data-testid={`print-photo-rotate-${pIdx}`}
                              className="inline-flex h-6 flex-1 items-center justify-center rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-theme-primary hover:text-theme-primary disabled:opacity-40 cursor-pointer"
                            >
                              <RotateCw className="h-3 w-3" />
                            </button>
                          )}
                          {onRemovePhoto && (
                            <button
                              type="button"
                              disabled={isPhotoUpdating}
                              onClick={(e) => {
                                e.stopPropagation();
                                onRemovePhoto(pIdx);
                              }}
                              aria-label={`Remove photo ${pageNum}`}
                              title="Remove photo"
                              data-testid={`print-photo-remove-${pIdx}`}
                              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-40 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              : pdfDoc &&
                pageNumbers.map((pageNum) => (
                  <PdfPageThumbnail
                    key={`pdf-thumb-${pageNum}`}
                    pdfDoc={pdfDoc}
                    pageNumber={pageNum}
                    isActive={safeActivePage === pageNum}
                    isSelected={selectedSet ? selectedSet.has(pageNum) : true}
                    selectionEnabled={selectionEnabled}
                    rotationDeg={getRotationForPage(pageNum)}
                    isCropped={hasActiveCrop(getCropForPage(pageNum))}
                    onClick={() => {
                      setActivePage(pageNum);
                      onTogglePage?.(pageNum);
                    }}
                  />
                ))}
          </div>
        </div>
      )}

      {zoomModal}

      <PageCropModal
        open={isCropOpen}
        imageSrc={cropSourceUrl}
        rotationDeg={activeRotation}
        paperSize={paperSize}
        initialCrop={activeCrop}
        title={isSingleImage ? title : `${title} · Page ${safeActivePage}`}
        onApply={(nextCrop) => {
          onChangePageCrop?.(safeActivePage, nextCrop);
        }}
        onClose={() => setIsCropOpen(false)}
      />
    </div>
  );
}

export default InlineDocumentPreview;
