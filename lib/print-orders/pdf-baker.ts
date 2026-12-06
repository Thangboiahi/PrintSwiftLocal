import { PDFDocument, degrees } from 'pdf-lib';
import type {
  PrintImageFitMode,
  PrintPageCropRect,
  PrintPaperSize,
} from '@/lib/print-orders/types';

const PAPER_POINTS: Record<PrintPaperSize, { width: number; height: number }> = {
  A4: { width: 595.28, height: 841.89 },
  A3: { width: 841.89, height: 1190.55 },
};

const PAPER_RASTER_PX: Record<PrintPaperSize, { width: number; height: number }> = {
  A4: { width: 1240, height: 1754 }, // ~150 DPI crisp print quality
  A3: { width: 1587, height: 2245 },
};

function normalizeDeg(deg: number | undefined): 0 | 90 | 180 | 270 {
  const n = (((Math.round(Number(deg ?? 0) / 90) * 90) % 360) + 360) % 360;
  if (n === 90 || n === 180 || n === 270) return n;
  return 0;
}

function isFullCrop(crop: PrintPageCropRect | undefined | null): boolean {
  if (!crop) return true;
  return (
    crop.x <= 0.002 &&
    crop.y <= 0.002 &&
    crop.width >= 0.996 &&
    crop.height >= 0.996
  );
}

function clampCrop(crop: PrintPageCropRect | undefined | null): PrintPageCropRect {
  if (!crop) return { x: 0, y: 0, width: 1, height: 1 };
  const x = Math.max(0, Math.min(0.95, Number(crop.x) || 0));
  const y = Math.max(0, Math.min(0.95, Number(crop.y) || 0));
  const width = Math.max(0.05, Math.min(1 - x, Number(crop.width) || 1));
  const height = Math.max(0.05, Math.min(1 - y, Number(crop.height) || 1));
  return { x, y, width, height };
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Unable to decode image "${file.name}".`));
    };
    img.src = objectUrl;
  });
}

async function decodeImageSource(
  file: File
): Promise<{
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          try {
            bitmap.close();
          } catch {
            // ignore
          }
        },
      };
    } catch {
      // Fallback to HTMLImageElement
    }
  }
  const img = await loadImageElement(file);
  return {
    source: img,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    cleanup: () => {},
  };
}

function canvasToJpegBytes(
  canvas: HTMLCanvasElement,
  quality = 0.86
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode print page image.'));
          return;
        }
        const buf = await blob.arrayBuffer();
        resolve(new Uint8Array(buf));
      },
      'image/jpeg',
      quality
    );
  });
}

/**
 * Renders an image file onto a print-ready paper canvas applying:
 * 1) 90-degree rotation
 * 2) Normalized crop rectangle (in rotated coordinates)
 * 3) Paper aspect placement ('fit' inside with crisp margin vs 'fill' edge-to-edge)
 */
async function renderImageToPaperJpeg(params: {
  file: File;
  rotationDeg: number;
  crop?: PrintPageCropRect | null;
  fitMode: PrintImageFitMode;
  paperSize: PrintPaperSize;
}): Promise<{
  jpegBytes: Uint8Array;
  pageWidthPt: number;
  pageHeightPt: number;
}> {
  const { file, rotationDeg, crop, fitMode, paperSize } = params;
  const decoded = await decodeImageSource(file);

  try {
    const rot = normalizeDeg(rotationDeg);
    const swap = rot === 90 || rot === 270;
    const rotW = swap ? decoded.height : decoded.width;
    const rotH = swap ? decoded.width : decoded.height;

    // Step 1: Rotate onto intermediate canvas (capped at 2200px to protect mobile memory)
    const maxStage = 2200;
    const preScale = Math.min(1, maxStage / Math.max(1, rotW, rotH));
    const stageW = Math.max(1, Math.round(rotW * preScale));
    const stageH = Math.max(1, Math.round(rotH * preScale));

    const rotatedCanvas = document.createElement('canvas');
    rotatedCanvas.width = stageW;
    rotatedCanvas.height = stageH;
    const rCtx = rotatedCanvas.getContext('2d');
    if (!rCtx) throw new Error('Canvas 2D context unavailable.');
    rCtx.fillStyle = '#FFFFFF';
    rCtx.fillRect(0, 0, stageW, stageH);

    rCtx.save();
    rCtx.translate(stageW / 2, stageH / 2);
    if (rot !== 0) {
      rCtx.rotate((rot * Math.PI) / 180);
    }
    const drawW = Math.round(decoded.width * preScale);
    const drawH = Math.round(decoded.height * preScale);
    rCtx.drawImage(decoded.source, -drawW / 2, -drawH / 2, drawW, drawH);
    rCtx.restore();

    // Step 2: Crop slice in rotated coordinates
    const safeCrop = clampCrop(crop);
    const sx = Math.round(safeCrop.x * stageW);
    const sy = Math.round(safeCrop.y * stageH);
    const sw = Math.max(1, Math.round(safeCrop.width * stageW));
    const sh = Math.max(1, Math.round(safeCrop.height * stageH));

    // Step 3: Choose Portrait vs Landscape paper matching cropped orientation
    const isLandscape = sw > sh * 1.04;
    const basePts = PAPER_POINTS[paperSize];
    const basePx = PAPER_RASTER_PX[paperSize];
    const pageWidthPt = isLandscape ? basePts.height : basePts.width;
    const pageHeightPt = isLandscape ? basePts.width : basePts.height;
    const sheetW = isLandscape ? basePx.height : basePx.width;
    const sheetH = isLandscape ? basePx.width : basePx.height;

    const sheetCanvas = document.createElement('canvas');
    sheetCanvas.width = sheetW;
    sheetCanvas.height = sheetH;
    const sCtx = sheetCanvas.getContext('2d');
    if (!sCtx) throw new Error('Canvas 2D context unavailable.');
    sCtx.fillStyle = '#FFFFFF';
    sCtx.fillRect(0, 0, sheetW, sheetH);

    if (fitMode === 'fill') {
      // Scale to cover the entire sheet cleanly (center-cropped)
      const scale = Math.max(sheetW / sw, sheetH / sh);
      const dw = sw * scale;
      const dh = sh * scale;
      const dx = (sheetW - dw) / 2;
      const dy = (sheetH - dh) / 2;
      sCtx.drawImage(rotatedCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
    } else {
      // Fit inside sheet with clean 2.5% printable margin
      const margin = Math.round(Math.min(sheetW, sheetH) * 0.025);
      const availW = sheetW - margin * 2;
      const availH = sheetH - margin * 2;
      const scale = Math.min(availW / sw, availH / sh);
      const dw = sw * scale;
      const dh = sh * scale;
      const dx = (sheetW - dw) / 2;
      const dy = (sheetH - dh) / 2;
      sCtx.drawImage(rotatedCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
    }

    const jpegBytes = await canvasToJpegBytes(sheetCanvas, 0.86);
    return { jpegBytes, pageWidthPt, pageHeightPt };
  } finally {
    decoded.cleanup();
  }
}

export interface BakeImagesTurnParams {
  files: File[];
  /** 1-based page numbers to include (skipped pages are omitted from output PDF) */
  selectedPages: number[];
  /** 1-based page number -> rotation degrees (0 | 90 | 180 | 270) */
  rotations?: Record<number, number>;
  /** 1-based page number -> normalized 0..1 crop rect */
  crops?: Record<number, PrintPageCropRect>;
  fitMode?: PrintImageFitMode;
  paperSize?: PrintPaperSize;
  outputName?: string;
}

/**
 * Bakes a Single Image or Photo Batch turn into a print-ready PDF using pdf-lib,
 * baking selected pages, rotations, crops, and Fit/Fill scaling into exact A4/A3 sheets.
 */
export async function bakeImagesTurnToPdf(
  params: BakeImagesTurnParams
): Promise<File> {
  const {
    files,
    selectedPages,
    rotations = {},
    crops = {},
    fitMode = 'fit',
    paperSize = 'A4',
    outputName = `print-photos-${Date.now()}.pdf`,
  } = params;

  const includedPages = selectedPages.filter(
    (p) => Number.isInteger(p) && p >= 1 && p <= files.length
  );
  if (includedPages.length === 0) {
    throw new Error('At least one photo must be selected before baking PDF.');
  }

  const pdfDoc = await PDFDocument.create();

  for (const pageNum of includedPages) {
    const imgFile = files[pageNum - 1];
    if (!imgFile) continue;

    const { jpegBytes, pageWidthPt, pageHeightPt } =
      await renderImageToPaperJpeg({
        file: imgFile,
        rotationDeg: rotations[pageNum] ?? 0,
        crop: crops[pageNum] ?? null,
        fitMode,
        paperSize,
      });

    const embedded = await pdfDoc.embedJpg(jpegBytes);
    const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: pageWidthPt,
      height: pageHeightPt,
    });
  }

  const pdfBytes = await pdfDoc.save();
  const safeName = outputName.toLowerCase().endsWith('.pdf')
    ? outputName
    : `${outputName}.pdf`;
  return new File([pdfBytes.slice().buffer], safeName, {
    type: 'application/pdf',
  });
}

/**
 * Maps a normalized top-left visual crop rectangle (0..1) on a rotated page
 * back into PDF bottom-left unrotated MediaBox coordinates.
 */
function mapVisualCropToPdfBox(
  mediaBox: { x: number; y: number; width: number; height: number },
  crop: PrintPageCropRect,
  totalRotationDeg: 0 | 90 | 180 | 270
): { x: number; y: number; width: number; height: number } {
  const { x: mx, y: my, width: mw, height: mh } = mediaBox;
  const cx = crop.x;
  const cy = crop.y;
  const cw = crop.width;
  const ch = crop.height;

  // Map visual (vx, vy) where vx in [0,1] left->right, vy in [0,1] top->bottom
  // to unrotated PDF fractional coords (ux, uy) where ux in [0,1] left->right, uy in [0,1] bottom->top
  const mapPoint = (vx: number, vy: number): [number, number] => {
    switch (totalRotationDeg) {
      case 90:
        return [vy, vx];
      case 180:
        return [1 - vx, vy];
      case 270:
        return [1 - vy, 1 - vx];
      case 0:
      default:
        return [vx, 1 - vy];
    }
  };

  const corners = [
    mapPoint(cx, cy),
    mapPoint(cx + cw, cy),
    mapPoint(cx, cy + ch),
    mapPoint(cx + cw, cy + ch),
  ];

  const minUx = Math.max(0, Math.min(...corners.map((c) => c[0])));
  const maxUx = Math.min(1, Math.max(...corners.map((c) => c[0])));
  const minUy = Math.max(0, Math.min(...corners.map((c) => c[1])));
  const maxUy = Math.min(1, Math.max(...corners.map((c) => c[1])));

  return {
    x: mx + minUx * mw,
    y: my + minUy * mh,
    width: Math.max(10, (maxUx - minUx) * mw),
    height: Math.max(10, (maxUy - minUy) * mh),
  };
}

export interface BakePdfTurnParams {
  file: File;
  totalPages: number;
  /** 1-based page numbers to include */
  selectedPages: number[];
  /** 1-based page number -> user rotation delta degrees (0 | 90 | 180 | 270) */
  rotations?: Record<number, number>;
  /** 1-based page number -> normalized 0..1 crop rect */
  crops?: Record<number, PrintPageCropRect>;
  outputName?: string;
}

/**
 * Bakes a PDF turn via pdf-lib: strips skipped pages and applies per-page
 * rotation (`setRotation`) and crop (`setCropBox` + `setMediaBox`).
 * Returns the original File untouched if no pages are skipped, rotated, or cropped.
 */
export async function bakePdfTurnToPdf(params: BakePdfTurnParams): Promise<{
  file: File;
  wasBaked: boolean;
  pageCount: number;
}> {
  const {
    file,
    totalPages,
    selectedPages,
    rotations = {},
    crops = {},
    outputName,
  } = params;

  const sortedSelected = Array.from(
    new Set(
      selectedPages.filter(
        (p) => Number.isInteger(p) && p >= 1 && p <= Math.max(1, totalPages)
      )
    )
  ).sort((a, b) => a - b);

  if (sortedSelected.length === 0) {
    throw new Error('At least one page must be selected before submitting.');
  }

  const hasSkippedPages = sortedSelected.length !== totalPages;
  const hasRotations = sortedSelected.some(
    (p) => normalizeDeg(rotations[p]) !== 0
  );
  const hasCrops = sortedSelected.some((p) => !isFullCrop(crops[p]));

  if (!hasSkippedPages && !hasRotations && !hasCrops) {
    return {
      file,
      wasBaked: false,
      pageCount: totalPages,
    };
  }

  const rawBytes = await file.arrayBuffer();
  const srcDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: false });
  const actualCount = srcDoc.getPageCount();
  const validPages = sortedSelected.filter((p) => p >= 1 && p <= actualCount);
  if (validPages.length === 0) {
    throw new Error('Selected pages are outside this PDF document bounds.');
  }

  const outDoc = await PDFDocument.create();
  const zeroBased = validPages.map((p) => p - 1);
  const copiedPages = await outDoc.copyPages(srcDoc, zeroBased);

  copiedPages.forEach((page, idx) => {
    const origPageNum = validPages[idx];
    const existingAngle = normalizeDeg(page.getRotation().angle);
    const deltaAngle = normalizeDeg(rotations[origPageNum]);
    const totalAngle = normalizeDeg(existingAngle + deltaAngle);

    if (deltaAngle !== 0) {
      page.setRotation(degrees(totalAngle));
    }

    const crop = crops[origPageNum];
    if (crop && !isFullCrop(crop)) {
      const box = page.getCropBox() || page.getMediaBox();
      const mapped = mapVisualCropToPdfBox(box, clampCrop(crop), totalAngle);
      page.setCropBox(mapped.x, mapped.y, mapped.width, mapped.height);
      page.setMediaBox(mapped.x, mapped.y, mapped.width, mapped.height);
    }

    outDoc.addPage(page);
  });

  const savedBytes = await outDoc.save();
  const baseName = (outputName || file.name || 'document.pdf').replace(
    /\.pdf$/i,
    ''
  );
  const bakedFile = new File([savedBytes.slice().buffer], `${baseName}.pdf`, {
    type: 'application/pdf',
  });

  return {
    file: bakedFile,
    wasBaked: true,
    pageCount: validPages.length,
  };
}
