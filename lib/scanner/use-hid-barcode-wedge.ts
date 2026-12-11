'use client';

import { useEffect, useRef } from 'react';

export interface HidWedgeOptions {
  enabled?: boolean;
  /** Fewest characters that count as a scan (default 4). */
  minLength?: number;
  /** Max gap between keystrokes from a hardware scanner (default 45 ms). */
  maxGapMs?: number;
  /** Also capture while an input/textarea is focused (default false). */
  captureInInputs?: boolean;
}

/**
 * USB / Bluetooth barcode scanners act as keyboards ("HID wedge"): they type
 * the code very fast and press Enter. This hook tells those bursts apart from a
 * human typing and calls `onScan` with the code, so a POS counter or gate works
 * with a ₹1,500 handheld scanner and no camera.
 */
export function useHidBarcodeWedge(onScan: (code: string) => void, options: HidWedgeOptions = {}): void {
  const { enabled = true, minLength = 4, maxGapMs = 45, captureInInputs = false } = options;
  const onScanRef = useRef(onScan);
  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let buffer = '';
    let last = 0;
    let fastStreak = 0;

    const reset = () => {
      buffer = '';
      fastStreak = 0;
    };

    const handler = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const inEditable =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (inEditable && !captureInInputs && target?.dataset.hidWedge !== 'true') return;

      const now = performance.now();
      const gap = now - last;
      last = now;
      if (gap > maxGapMs * 4) reset();

      if (event.key === 'Enter' || event.key === 'Tab') {
        if (buffer.length >= minLength && fastStreak >= buffer.length - 2) {
          const code = buffer;
          reset();
          event.preventDefault();
          event.stopPropagation();
          onScanRef.current(code);
          return;
        }
        reset();
        return;
      }

      if (event.key.length !== 1) return;
      if (buffer.length > 0 && gap <= maxGapMs) fastStreak += 1;
      buffer += event.key;
      if (buffer.length > 2048) reset();
    };

    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [enabled, minLength, maxGapMs, captureInInputs]);
}

export default useHidBarcodeWedge;
