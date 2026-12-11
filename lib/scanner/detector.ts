'use client';

/**
 * Lazy barcode detector (v40-S1).
 *
 * Uses the browser's native BarcodeDetector when it supports every requested
 * format, otherwise the `barcode-detector` ponyfill (zxing-wasm). The wasm is
 * self-hosted at /wasm/zxing_reader.wasm (scripts/sync-zxing-wasm.mjs): no CDN.
 * Only ever imported dynamically from the scanner modal, so public bundles pay 0 KB.
 */

import type { ScanFormat } from '@/lib/scanner/parse-scan-payload';

export interface DetectedCode {
  rawValue: string;
  format: ScanFormat;
}

interface DetectorLike {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue: string; format: string }>>;
}

interface DetectorCtor {
  new (options?: { formats?: string[] }): DetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

export const DEFAULT_SCAN_FORMATS: ScanFormat[] = [
  'qr_code',
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
];

const KNOWN_FORMATS = new Set<ScanFormat>([...DEFAULT_SCAN_FORMATS, 'itf', 'data_matrix']);

let ponyfillPromise: Promise<DetectorCtor> | null = null;

async function loadPonyfill(): Promise<DetectorCtor> {
  if (!ponyfillPromise) {
    ponyfillPromise = import('barcode-detector/ponyfill').then((mod) => {
      mod.prepareZXingModule({
        overrides: {
          locateFile: (path: string, prefix: string) =>
            path.endsWith('.wasm') ? `${window.location.origin}/wasm/${path}` : prefix + path,
        },
      });
      return mod.BarcodeDetector as unknown as DetectorCtor;
    });
  }
  return ponyfillPromise;
}

const detectorCache = new Map<string, Promise<DetectorLike>>();

/** Returns a cached detector for the given formats. */
export function getBarcodeDetector(formats: ScanFormat[] = DEFAULT_SCAN_FORMATS): Promise<DetectorLike> {
  const key = [...formats].sort().join(',');
  const cached = detectorCache.get(key);
  if (cached) return cached;

  const created = (async () => {
    const native = (globalThis as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
    if (native && typeof native.getSupportedFormats === 'function') {
      try {
        const supported = await native.getSupportedFormats();
        if (formats.every((f) => supported.includes(f))) {
          return new native({ formats });
        }
      } catch {
        // fall back to the ponyfill
      }
    }
    const Ponyfill = await loadPonyfill();
    return new Ponyfill({ formats });
  })();

  detectorCache.set(key, created);
  created.catch(() => detectorCache.delete(key));
  return created;
}

function normaliseFormat(format: string): ScanFormat {
  return KNOWN_FORMATS.has(format as ScanFormat) ? (format as ScanFormat) : 'unknown';
}

export async function detectCodes(
  source: ImageBitmapSource,
  formats: ScanFormat[] = DEFAULT_SCAN_FORMATS
): Promise<DetectedCode[]> {
  const detector = await getBarcodeDetector(formats);
  const results = await detector.detect(source);
  return results
    .filter((r) => typeof r.rawValue === 'string' && r.rawValue.trim())
    .map((r) => ({ rawValue: r.rawValue, format: normaliseFormat(r.format) }));
}

/** Decodes a gallery image / screenshot. Returns [] when nothing is found. */
export async function decodeImageFile(
  file: Blob,
  formats: ScanFormat[] = DEFAULT_SCAN_FORMATS
): Promise<DetectedCode[]> {
  const bitmap = await createImageBitmap(file);
  try {
    return await detectCodes(bitmap, formats);
  } finally {
    bitmap.close();
  }
}
