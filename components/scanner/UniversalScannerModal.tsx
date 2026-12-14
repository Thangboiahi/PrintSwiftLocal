'use client';

/**
 * <UniversalScannerModal /> (v40-S1) — one scanner for every desk.
 *
 * Camera (rear, torch, zoom) + gallery image + manual entry + USB/Bluetooth HID
 * wedge, with chime, vibration, de-duplication and colour flash banners.
 * Modes: `single` (closes after a good scan), `continuous` (POS / stock counts)
 * and `event_gate` (full-screen green/red flash with admitted/rejected tallies).
 *
 * Never import this file directly from a page: use <LazyUniversalScannerModal />
 * so the decoder (zxing-wasm) stays out of every initial bundle.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Flashlight,
  FlashlightOff,
  ImageUp,
  Keyboard,
  Loader2,
  ScanLine,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';

import { useModalLock } from '@/hooks/useModalLock';
import { DEFAULT_SCAN_FORMATS, decodeImageFile, detectCodes } from '@/lib/scanner/detector';
import { playScanChime, vibrateForScan, type ScanTone } from '@/lib/scanner/feedback';
import {
  SCAN_INTENT_LABELS,
  parseScanPayload,
  type ParsedScan,
  type ScanFormat,
  type ScanIntentKind,
} from '@/lib/scanner/parse-scan-payload';
import { useHidBarcodeWedge } from '@/lib/scanner/use-hid-barcode-wedge';

export type ScannerMode = 'single' | 'continuous' | 'event_gate';

export interface ScanFeedback {
  tone: ScanTone;
  title: string;
  detail?: string;
  /** In single mode, keep the scanner open even on success. */
  keepOpen?: boolean;
  /** v40-SIM1: one follow-up action on the banner (e.g. "Cash/UPI Collected → Check In"). */
  action?: { label: string; testId?: string; run: () => Promise<ScanFeedback> };
}

export interface UniversalScannerModalProps {
  open: boolean;
  onClose: () => void;
  onScan: (scan: ParsedScan) => Promise<ScanFeedback | void> | ScanFeedback | void;
  mode?: ScannerMode;
  title?: string;
  hint?: string;
  formats?: ScanFormat[];
  /** Intent kinds this desk handles; anything else gets an amber "wrong QR" banner. */
  accept?: ScanIntentKind[];
  /** Processes a payload immediately on open (e.g. a /q/... link). */
  initialPayload?: string | null;
  manualPlaceholder?: string;
  testId?: string;
}

type CameraState = 'starting' | 'live' | 'denied' | 'unavailable' | 'off';

interface HistoryItem {
  id: number;
  tone: ScanTone;
  title: string;
  detail?: string;
  at: number;
  action?: ScanFeedback['action'];
}

const DEDUPE_MS = 2500;
const SCAN_INTERVAL_MS = 140;

const TONE_STYLES: Record<ScanTone, { bar: string; icon: React.ComponentType<{ className?: string }> }> = {
  success: { bar: 'bg-emerald-600 text-white', icon: CheckCircle2 },
  warning: { bar: 'bg-amber-500 text-slate-950', icon: AlertTriangle },
  error: { bar: 'bg-rose-600 text-white', icon: XCircle },
};

interface TorchCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
  zoom?: { min: number; max: number; step?: number };
}

export function UniversalScannerModal({
  open,
  onClose,
  onScan,
  mode = 'single',
  title = 'Scan a QR or barcode',
  hint,
  formats = DEFAULT_SCAN_FORMATS,
  accept,
  initialPayload,
  manualPlaceholder = 'Type or paste a code',
  testId = 'universal-scanner-modal',
}: UniversalScannerModalProps) {
  useModalLock(open, onClose);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const busyRef = useRef(false);
  const lastRef = useRef<{ raw: string; at: number } | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const historyIdRef = useRef(0);
  const initialDoneRef = useRef(false);

  const [camera, setCamera] = useState<CameraState>('starting');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [banner, setBanner] = useState<HistoryItem | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualValue, setManualValue] = useState('');
  const [tally, setTally] = useState({ ok: 0, rejected: 0 });
  const [gateFlash, setGateFlash] = useState<ScanTone | null>(null);

  const extraOrigins = useMemo(
    () => (typeof window !== 'undefined' ? [window.location.origin] : []),
    []
  );

  const showFeedback = useCallback(
    (fb: ScanFeedback) => {
      const item: HistoryItem = {
        id: ++historyIdRef.current,
        tone: fb.tone,
        title: fb.title,
        detail: fb.detail,
        at: Date.now(),
        action: fb.action,
      };
      setBanner(item);
      setHistory((prev) => [item, ...prev].slice(0, 12));
      playScanChime(fb.tone);
      vibrateForScan(fb.tone);
      if (mode === 'event_gate') {
        setGateFlash(fb.tone);
        setTally((t) => (fb.tone === 'success' ? { ...t, ok: t.ok + 1 } : { ...t, rejected: t.rejected + 1 }));
        window.setTimeout(() => setGateFlash(null), 1100);
      }
      if (mode === 'single' && fb.tone === 'success' && !fb.keepOpen) {
        if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = window.setTimeout(onClose, 900);
      }
    },
    [mode, onClose]
  );

  const handleRaw = useCallback(
    async (raw: string, format: ScanFormat = 'unknown', source: 'camera' | 'gallery' | 'manual' | 'wedge' = 'camera') => {
      const trimmed = raw.trim();
      if (!trimmed || busyRef.current) return;
      if (closeTimerRef.current) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      const now = Date.now();
      if (
        source !== 'manual' &&
        lastRef.current &&
        lastRef.current.raw === trimmed &&
        now - lastRef.current.at < DEDUPE_MS
      ) {
        return;
      }
      lastRef.current = { raw: trimmed, at: now };

      const parsed = parseScanPayload(trimmed, { format, extraOrigins });
      if (accept && accept.length && !accept.includes(parsed.intent.kind)) {
        showFeedback({
          tone: 'warning',
          title: `${SCAN_INTENT_LABELS[parsed.intent.kind]} — not for this desk`,
          detail: 'Scan the code meant for this screen.',
        });
        return;
      }

      busyRef.current = true;
      setBusy(true);
      try {
        const result = await onScan(parsed);
        showFeedback(
          result ?? { tone: 'success', title: SCAN_INTENT_LABELS[parsed.intent.kind], detail: trimmed.slice(0, 80) }
        );
      } catch (err) {
        showFeedback({
          tone: 'error',
          title: 'Scan failed',
          detail: err instanceof Error ? err.message : 'Please try again.',
        });
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [accept, extraOrigins, onScan, showFeedback]
  );

  // Hardware scanners (keyboard wedge) work while the modal is open.
  useHidBarcodeWedge((code) => void handleRaw(code, 'unknown', 'wedge'), { enabled: open });

  // Escape closes.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // Initial payload (e.g. a /q/b/... link opened on the staff phone).
  useEffect(() => {
    if (!open || !initialPayload || initialDoneRef.current) return;
    initialDoneRef.current = true;
    void handleRaw(initialPayload, 'qr_code', 'manual');
  }, [open, initialPayload, handleRaw]);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setTorchOn(false);
  }, []);

  // Camera lifecycle.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const start = async () => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCamera('unavailable');
        return;
      }
      setCamera('starting');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
        }
        const track = stream.getVideoTracks()[0];
        const caps = (track?.getCapabilities?.() ?? {}) as TorchCapabilities;
        setTorchSupported(!!caps.torch);
        if (caps.zoom && caps.zoom.max > caps.zoom.min) {
          setZoomRange({ min: caps.zoom.min, max: Math.min(caps.zoom.max, 8), step: caps.zoom.step || 0.1 });
          setZoom(caps.zoom.min);
        }
        setCamera('live');
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof DOMException ? err.name : '';
        setCamera(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable');
      }
    };

    void start();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, stopCamera]);

  // Decode loop.
  useEffect(() => {
    if (!open || camera !== 'live') return;
    let timer: number | null = null;
    let stopped = false;

    const tick = async () => {
      if (stopped) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2 && !busyRef.current && document.visibilityState === 'visible') {
        try {
          const codes = await detectCodes(video, formats);
          if (codes[0]) await handleRaw(codes[0].rawValue, codes[0].format, 'camera');
        } catch {
          // a frame that fails to decode is normal
        }
      }
      if (!stopped) timer = window.setTimeout(tick, SCAN_INTERVAL_MS);
    };
    timer = window.setTimeout(tick, SCAN_INTERVAL_MS);
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [open, camera, formats, handleRaw]);

  useEffect(
    () => () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    },
    []
  );

  const applyTrackConstraint = useCallback(async (constraint: Record<string, unknown>) => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return false;
    try {
      await track.applyConstraints({ advanced: [constraint as MediaTrackConstraintSet] });
      return true;
    } catch {
      return false;
    }
  }, []);

  const toggleTorch = async () => {
    const next = !torchOn;
    if (await applyTrackConstraint({ torch: next })) setTorchOn(next);
  };

  const onZoom = async (value: number) => {
    setZoom(value);
    await applyTrackConstraint({ zoom: value });
  };

  const onGalleryPick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    try {
      const codes = await decodeImageFile(file, formats);
      if (!codes[0]) {
        showFeedback({ tone: 'error', title: 'No code found in that image', detail: 'Try a sharper, closer photo.' });
        return;
      }
      lastRef.current = null;
      await handleRaw(codes[0].rawValue, codes[0].format, 'gallery');
    } catch {
      showFeedback({ tone: 'error', title: 'Could not read that image' });
    }
  };

  const submitManual = async () => {
    const value = manualValue.trim();
    if (!value) return;
    await handleRaw(value, 'unknown', 'manual');
    setManualValue('');
  };

  if (typeof document === 'undefined') return null;

  const BannerIcon = banner ? TONE_STYLES[banner.tone].icon : null;
  const showHistory = mode !== 'single' && history.length > 0;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[150] flex items-stretch justify-center sm:items-center sm:p-4 overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-label={title}
          data-testid={testId}
          data-scanner-mode={mode}
          data-camera-state={camera}
        >
          <motion.div
            className="absolute inset-0 bg-slate-950/75 backdrop-blur-xs touch-none"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.18 }}
            className="relative flex w-full max-w-lg flex-col overflow-hidden bg-[var(--ps-surface)] text-[var(--ps-text)] sm:rounded-2xl sm:border sm:border-[var(--ps-border)] shadow-2xl max-h-[100dvh] sm:max-h-[92dvh]"
          >
            {/* Header */}
            <div className="flex items-center gap-3 border-b border-[var(--ps-border)] px-4 py-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
                <ScanLine className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-extrabold">{title}</h2>
                {hint && <p className="truncate text-[11px] text-[var(--ps-text-muted)]">{hint}</p>}
              </div>
              {mode === 'event_gate' && (
                <div className="flex items-center gap-1.5 text-[11px] font-bold" data-testid="scanner-gate-tally">
                  <span className="rounded-md bg-emerald-600/15 px-2 py-1 text-emerald-700 dark:text-emerald-300">
                    In {tally.ok}
                  </span>
                  <span className="rounded-md bg-rose-600/15 px-2 py-1 text-rose-700 dark:text-rose-300">
                    Refused {tally.rejected}
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close scanner"
                data-testid="scanner-close-btn"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain">
              {/* Viewfinder */}
              <div className="relative aspect-[4/3] w-full bg-black sm:aspect-video">
                <video
                  ref={videoRef}
                  className={`h-full w-full object-cover ${camera === 'live' ? 'opacity-100' : 'opacity-0'}`}
                  playsInline
                  muted
                />
                {camera === 'live' && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="relative h-[62%] w-[70%] rounded-2xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]">
                      <motion.div
                        className="absolute inset-x-3 h-0.5 rounded-full bg-emerald-400"
                        animate={{ top: ['8%', '92%', '8%'] }}
                        transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
                      />
                    </div>
                  </div>
                )}
                {camera !== 'live' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-white">
                    {camera === 'starting' ? (
                      <Loader2 className="h-7 w-7 animate-spin opacity-80" />
                    ) : (
                      <Camera className="h-7 w-7 opacity-80" />
                    )}
                    <p className="text-sm font-bold" data-testid="scanner-camera-status">
                      {camera === 'starting'
                        ? 'Starting camera…'
                        : camera === 'denied'
                          ? 'Camera permission is off'
                          : 'No camera available'}
                    </p>
                    {camera !== 'starting' && (
                      <p className="text-xs text-white/75">
                        Pick a photo of the code, type it, or use a USB / Bluetooth scanner.
                      </p>
                    )}
                  </div>
                )}

                {/* Gate flash */}
                <AnimatePresence>
                  {gateFlash && (
                    <motion.div
                      key={gateFlash + String(tally.ok + tally.rejected)}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 0.85 }}
                      exit={{ opacity: 0 }}
                      className={`absolute inset-0 ${
                        gateFlash === 'success' ? 'bg-emerald-500' : gateFlash === 'warning' ? 'bg-amber-400' : 'bg-rose-600'
                      }`}
                      data-testid="scanner-gate-flash"
                      data-tone={gateFlash}
                    />
                  )}
                </AnimatePresence>

                {/* Camera controls */}
                {camera === 'live' && (torchSupported || zoomRange) && (
                  <div className="absolute inset-x-3 bottom-3 flex items-center gap-2">
                    {torchSupported && (
                      <button
                        type="button"
                        onClick={() => void toggleTorch()}
                        aria-pressed={torchOn}
                        aria-label={torchOn ? 'Turn torch off' : 'Turn torch on'}
                        data-testid="scanner-torch-btn"
                        className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur cursor-pointer"
                      >
                        {torchOn ? <FlashlightOff className="h-5 w-5" /> : <Flashlight className="h-5 w-5" />}
                      </button>
                    )}
                    {zoomRange && (
                      <label className="flex h-11 flex-1 items-center gap-2 rounded-full bg-black/55 px-3 text-white backdrop-blur">
                        <ZoomIn className="h-4 w-4 shrink-0" />
                        <span className="sr-only">Zoom</span>
                        <input
                          type="range"
                          min={zoomRange.min}
                          max={zoomRange.max}
                          step={zoomRange.step}
                          value={zoom}
                          onChange={(e) => void onZoom(Number(e.target.value))}
                          className="w-full accent-emerald-400"
                          data-testid="scanner-zoom"
                        />
                      </label>
                    )}
                  </div>
                )}
              </div>

              {/* Banner */}
              <div className="min-h-[60px] px-4 pt-3" aria-live="polite">
                <AnimatePresence mode="wait">
                  {banner && BannerIcon ? (
                    <motion.div
                      key={banner.id}
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className={`flex items-start gap-2.5 rounded-xl px-3 py-2.5 ${TONE_STYLES[banner.tone].bar}`}
                      data-testid="scanner-banner"
                      data-tone={banner.tone}
                    >
                      <BannerIcon className="mt-0.5 h-5 w-5 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold leading-tight" data-testid="scanner-banner-title">
                          {banner.title}
                        </p>
                        {banner.detail && (
                          <p className="mt-0.5 break-words text-xs opacity-90" data-testid="scanner-banner-detail">
                            {banner.detail}
                          </p>
                        )}
                        {banner.action && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              const act = banner.action;
                              if (!act) return;
                              setBusy(true);
                              void act
                                .run()
                                .then((next) => showFeedback(next))
                                .finally(() => setBusy(false));
                            }}
                            className="mt-2 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-extrabold text-white disabled:opacity-60 cursor-pointer"
                            data-testid={banner.action.testId || 'scanner-banner-action'}
                          >
                            {banner.action.label}
                          </button>
                        )}
                      </div>
                    </motion.div>
                  ) : (
                    <motion.p
                      key="idle"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="flex items-center gap-2 rounded-xl bg-[var(--ps-surface-alt)] px-3 py-2.5 text-xs text-[var(--ps-text-muted)]"
                    >
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanLine className="h-4 w-4" />}
                      {busy ? 'Checking…' : 'Point the camera at a QR code or barcode.'}
                    </motion.p>
                  )}
                </AnimatePresence>
              </div>

              {/* Actions */}
              <div className="grid grid-cols-2 gap-2 px-4 pt-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                  data-testid="scanner-gallery-btn"
                >
                  <ImageUp className="h-4 w-4" /> From photo
                </button>
                <button
                  type="button"
                  onClick={() => setManualOpen((v) => !v)}
                  aria-expanded={manualOpen}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                  data-testid="scanner-manual-toggle"
                >
                  <Keyboard className="h-4 w-4" /> Type code
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void onGalleryPick(e)}
                  data-testid="scanner-gallery-input"
                />
              </div>

              {manualOpen && (
                <form
                  className="flex gap-2 px-4 pt-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitManual();
                  }}
                >
                  <input
                    autoFocus
                    value={manualValue}
                    onChange={(e) => setManualValue(e.target.value)}
                    placeholder={manualPlaceholder}
                    autoCapitalize="characters"
                    autoComplete="off"
                    spellCheck={false}
                    className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-sm outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                    data-testid="scanner-manual-input"
                    aria-label="Code"
                  />
                  <button
                    type="submit"
                    disabled={!manualValue.trim() || busy}
                    className="min-h-[44px] rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-xs font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))] disabled:opacity-50 cursor-pointer"
                    data-testid="scanner-manual-submit"
                  >
                    Use code
                  </button>
                </form>
              )}

              {showHistory && (
                <ul className="space-y-1.5 px-4 pt-3" data-testid="scanner-history">
                  {history.map((h) => (
                    <li
                      key={h.id}
                      className="flex items-center gap-2 rounded-lg border border-[var(--ps-border)] px-2.5 py-1.5 text-[11px]"
                      data-tone={h.tone}
                    >
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          h.tone === 'success' ? 'bg-emerald-500' : h.tone === 'warning' ? 'bg-amber-500' : 'bg-rose-500'
                        }`}
                      />
                      <span className="min-w-0 flex-1 truncate font-semibold">{h.title}</span>
                      <span className="shrink-0 text-[var(--ps-text-muted)]">
                        {new Date(h.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="px-4 pb-4 pt-3 text-[10px] text-[var(--ps-text-muted)]">
                Works with USB and Bluetooth barcode scanners too — just scan while this window is open.
              </p>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export default UniversalScannerModal;
