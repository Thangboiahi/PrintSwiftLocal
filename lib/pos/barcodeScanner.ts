// =============================================================================
// Sprint v36a — Global HID Barcode Scanner & Web Audio Feedback Engine
// =============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PosProductItem } from './types';

const SOUND_MUTE_STORAGE_KEY = 'dd_pos_sound_muted_v1';
const MAX_INTER_KEY_DELAY_MS = 45;
const MIN_BARCODE_LENGTH = 4;

// Audio context singleton initialized lazily on user interaction
let globalAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!globalAudioCtx) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (AudioCtx) {
      globalAudioCtx = new AudioCtx();
    }
  }
  if (globalAudioCtx && globalAudioCtx.state === 'suspended') {
    void globalAudioCtx.resume().catch(() => {});
  }
  return globalAudioCtx;
}

export type PosSoundEffect = 'success' | 'alert' | 'unknown';

/**
 * Synthesizes crisp POS audio beeps using native Web Audio API (zero external MP3 assets).
 */
export function playPosAudioBeep(
  effect: PosSoundEffect,
  isMuted: boolean = false
): void {
  if (isMuted || typeof window === 'undefined') return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    if (effect === 'success') {
      // High-pitched, crisp confirmation blip (1200Hz -> 1800Hz)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(1400, now);
      osc.frequency.exponentialRampToValueAtTime(1900, now + 0.06);

      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.08);
    } else if (effect === 'alert') {
      // Low two-tone warning beep (420Hz -> 280Hz)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();

      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(420, now);
      gain1.gain.setValueAtTime(0.2, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.09);

      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();

      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(280, now + 0.09);
      gain2.gain.setValueAtTime(0.2, now + 0.09);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.09);
      osc2.stop(now + 0.19);
    } else if (effect === 'unknown') {
      // Distinct buzz chirp for unregistered barcodes (330Hz sawtooth)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.linearRampToValueAtTime(260, now + 0.12);

      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.13);
    }
  } catch {
    // Ignore audio playback errors if audio context is blocked
  }
}

export interface UsePosBarcodeScannerOptions {
  enabled?: boolean;
  products: PosProductItem[];
  includeVaultDrafts?: boolean;
  onProductScanned: (product: PosProductItem) => void;
  onOutOfStock: (product: PosProductItem) => void;
  onUnknownBarcode: (code: string) => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
}

export interface UsePosBarcodeScannerResult {
  isReady: boolean;
  /** v40-S1: same SKU / id / title lookup the HID listener uses (camera scans reuse it). */
  resolveProduct: (code: string) => PosProductItem | null;
  isMuted: boolean;
  toggleMute: () => void;
  lastScannedCode: string | null;
  triggerAudioTest: (effect: PosSoundEffect) => void;
}

/**
 * Global keyboard-wedge HID barcode listener hook.
 *
 * Detects rapid burst typing from physical handheld/desktop USB & Bluetooth
 * barcode scanners (interKeyDelay <= 45ms, terminated by Enter/Tab), matches
 * against marketplace_products.sku or id, and triggers audio/cart callbacks.
 */
export function usePosBarcodeScanner({
  enabled = true,
  products,
  includeVaultDrafts = false,
  onProductScanned,
  onOutOfStock,
  onUnknownBarcode,
  searchInputRef,
}: UsePosBarcodeScannerOptions): UsePosBarcodeScannerResult {
  const [isReady, setIsReady] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [lastScannedCode, setLastScannedCode] = useState<string | null>(null);

  // Buffer state stored in refs to prevent unnecessary re-renders during 15-30ms burst typing
  const bufferRef = useRef<string>('');
  const lastKeyTimeRef = useRef<number>(0);
  const keyTimestampsRef = useRef<number[]>([]);

  // Load sound mute preference
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem(SOUND_MUTE_STORAGE_KEY);
      if (saved !== null) {
        setIsMuted(saved === 'true');
      }
    } catch {
      // Storage unavailable
    }
    setIsReady(true);
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SOUND_MUTE_STORAGE_KEY, String(next));
      } catch {
        // Storage unavailable
      }
      return next;
    });
  }, []);

  const triggerAudioTest = useCallback(
    (effect: PosSoundEffect) => {
      playPosAudioBeep(effect, isMuted);
    },
    [isMuted]
  );

  // Look up product by code/sku
  const resolveScannedProduct = useCallback(
    (scannedRaw: string): PosProductItem | null => {
      const clean = scannedRaw.trim().toLowerCase();
      if (!clean) return null;

      // 1. Exact match on SKU (case-insensitive)
      let matched = products.find((p) => {
        if (!includeVaultDrafts && !p.is_published) return false;
        return p.sku && p.sku.trim().toLowerCase() === clean;
      });

      // 2. Exact match on Product ID
      if (!matched) {
        matched = products.find((p) => {
          if (!includeVaultDrafts && !p.is_published) return false;
          return p.id.toLowerCase() === clean;
        });
      }

      // 3. Fallback: match on exact title (case-insensitive)
      if (!matched) {
        matched = products.find((p) => {
          if (!includeVaultDrafts && !p.is_published) return false;
          return p.title.trim().toLowerCase() === clean;
        });
      }

      return matched || null;
    },
    [products, includeVaultDrafts]
  );

  const processBarcode = useCallback(
    (code: string, event?: KeyboardEvent) => {
      const cleanCode = code.trim();
      if (cleanCode.length < MIN_BARCODE_LENGTH) return;

      setLastScannedCode(cleanCode);

      const product = resolveScannedProduct(cleanCode);

      if (product) {
        // Prevent default form submission or search-box enter action
        if (event) {
          event.preventDefault();
          event.stopPropagation();
        }

        // Check stock
        const hasStock =
          !product.track_inventory ||
          (product.in_stock && (product.stock_quantity ?? 0) > 0);

        if (hasStock) {
          playPosAudioBeep('success', isMuted);
          onProductScanned(product);
        } else {
          playPosAudioBeep('alert', isMuted);
          onOutOfStock(product);
        }
      } else {
        playPosAudioBeep('unknown', isMuted);
        onUnknownBarcode(cleanCode);
      }
    },
    [
      resolveScannedProduct,
      isMuted,
      onProductScanned,
      onOutOfStock,
      onUnknownBarcode,
    ]
  );

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const now = Date.now();
      const delay = now - lastKeyTimeRef.current;
      const isSearchInput =
        searchInputRef?.current &&
        document.activeElement === searchInputRef.current;

      // If active element is an input or textarea other than the POS search input,
      // only intercept if it's clearly a high-speed scanner burst (avg delay < 35ms)
      const target = e.target as HTMLElement | null;
      const isOtherInputField =
        target &&
        !isSearchInput &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      // Check for scan termination keys (Enter or Tab)
      if (e.key === 'Enter' || e.key === 'Tab') {
        const buffered = bufferRef.current;
        const count = keyTimestampsRef.current.length;

        // If search input is focused and user hit Enter with a string, check if it's an SKU match
        if (isSearchInput && !buffered && searchInputRef?.current) {
          const val = searchInputRef.current.value.trim();
          if (val.length >= MIN_BARCODE_LENGTH) {
            const matched = resolveScannedProduct(val);
            if (matched) {
              e.preventDefault();
              e.stopPropagation();
              processBarcode(val, e);
              searchInputRef.current.value = '';
              return;
            }
          }
        }

        // Evaluate buffered burst
        if (buffered.length >= MIN_BARCODE_LENGTH) {
          // Calculate average inter-key delay
          let avgDelay = 0;
          if (count > 1) {
            const totalDuration =
              keyTimestampsRef.current[count - 1] -
              keyTimestampsRef.current[0];
            avgDelay = totalDuration / (count - 1);
          }

          const isFastBurst = avgDelay <= MAX_INTER_KEY_DELAY_MS;

          // If inside another input field, require fast burst to avoid hijacking human Enter
          if (!isOtherInputField || isFastBurst) {
            processBarcode(buffered, e);
            if (isSearchInput && searchInputRef?.current) {
              searchInputRef.current.value = '';
            }
          }
        }

        // Reset buffer
        bufferRef.current = '';
        keyTimestampsRef.current = [];
        lastKeyTimeRef.current = 0;
        return;
      }

      // Ignore modifier keys and functional navigation keys
      if (
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.key.length > 1 ||
        e.key === 'Escape'
      ) {
        return;
      }

      // If elapsed time since last keystroke exceeds threshold, start a new buffer
      if (delay > MAX_INTER_KEY_DELAY_MS && bufferRef.current.length > 0) {
        bufferRef.current = '';
        keyTimestampsRef.current = [];
      }

      bufferRef.current += e.key;
      keyTimestampsRef.current.push(now);
      lastKeyTimeRef.current = now;
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [
    enabled,
    searchInputRef,
    resolveScannedProduct,
    processBarcode,
  ]);

  return {
    isReady,
    resolveProduct: resolveScannedProduct,
    isMuted,
    toggleMute,
    lastScannedCode,
    triggerAudioTest,
  };
}
