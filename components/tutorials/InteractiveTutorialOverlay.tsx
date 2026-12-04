'use client';

import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useHydrated } from '@/hooks/useHydrated';
import { createPortal } from 'react-dom';
import { usePathname, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Sparkles,
  X,
} from 'lucide-react';
import {
  OVERLAY_STATE_EVENT,
  getActiveModalLockCount,
} from '@/hooks/useModalLock';
import {
  markTutorialCompleted,
  markTutorialSkippedForSession,
  resolveTourForPath,
  shouldAutoStartTour,
  TUTORIALS_STATE_CHANGED_EVENT,
  writeTutorialsDisabledPermanently,
  type TutorialTourDefinition,
} from '@/lib/tutorials/tutorial-registry';


interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

function rectsEqual(a: RectBox | null, b: RectBox | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.top - b.top) <= 1 &&
    Math.abs(a.left - b.left) <= 1 &&
    Math.abs(a.width - b.width) <= 1 &&
    Math.abs(a.height - b.height) <= 1
  );
}

function hasBlockingModalOpen(): boolean {
  if (typeof document === 'undefined') return true;
  if (getActiveModalLockCount() > 0) return true;
  if (document.documentElement.getAttribute('data-modal-open') === 'true') {
    return true;
  }
  const activeDialogs = document.querySelectorAll(
    '[role="dialog"][aria-modal="true"]'
  );
  for (const el of Array.from(activeDialogs)) {
    if (el.getAttribute('data-testid') === 'interactive-tutorial-overlay') {
      continue;
    }
    return true;
  }
  if (
    document.querySelector(
      '[data-testid="quick-summary-modal"], [data-testid="civic-summary-modal"], [data-testid="listing-summary-sheet"]'
    )
  ) {
    return true;
  }
  return false;
}

function isPickNDropSurfaceActive(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.documentElement.getAttribute('data-pnd-drawer-open') === 'true') {
    return true;
  }
  return Boolean(
    document.querySelector(
      '[data-testid="pnd-center-crosshair"], [data-testid="pnd-picker-action-dock"], [data-testid="pick-n-drop-panel"]'
    )
  );
}

function isTutorialSuppressedBySurface(): boolean {
  if (hasBlockingModalOpen()) return true;
  if (isPickNDropSurfaceActive()) return true;
  return false;
}

function measureTarget(selector: string): RectBox | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }
  try {
    const el = document.querySelector(selector);
    if (!el || !(el instanceof HTMLElement)) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return null;
    // Ignore targets completely outside viewport vertically
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      return null;
    }
    const pad = 6;
    return {
      top: Math.max(4, Math.round(rect.top - pad)),
      left: Math.max(4, Math.round(rect.left - pad)),
      width: Math.min(window.innerWidth - 8, Math.round(rect.width + pad * 2)),
      height: Math.min(window.innerHeight - 8, Math.round(rect.height + pad * 2)),
    };
  } catch {
    return null;
  }
}

function TutorialSearchSync({
  onChange,
}: {
  onChange: (searchStr: string) => void;
}) {
  const searchParams = useSearchParams();
  const str = searchParams?.toString() || '';
  useEffect(() => {
    onChange(str);
  }, [str, onChange]);
  return null;
}

export function InteractiveTutorialOverlay() {
  const pathname = usePathname() || '/';
  const [searchStr, setSearchStr] = useState<string>('');
  const mounted = useHydrated();

  const [activeTour, setActiveTour] = useState<TutorialTourDefinition | null>(
    null
  );
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [manualResetToken, setManualResetToken] = useState<number>(0);
  const cardRef = React.useRef<HTMLDivElement | null>(null);
  const rafMeasureRef = React.useRef<number | null>(null);
  const [cardSize, setCardSize] = useState<{ width: number; height: number }>({
    width: 340,
    height: 224,
  });
  const [viewportSize, setViewportSize] = useState<{
    width: number;
    height: number;
  }>({
    width: 390,
    height: 844,
  });

  const resolvedTour = useMemo(
    () => resolveTourForPath(pathname, searchStr),
    [pathname, searchStr]
  );

  const steps = useMemo(() => activeTour?.steps ?? [], [activeTour]);

  const currentStep = useMemo(() => {
    if (!activeTour || steps.length === 0) return null;
    return steps[stepIndex] || null;
  }, [activeTour, steps, stepIndex]);

  // Listen to explicit tutorial reset events (never re-trigger loops from generic modal toggles)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleTutorialStateChanged = () => {
      setManualResetToken((n) => n + 1);
    };
    const handleSurfaceSuppression = () => {
      if (isTutorialSuppressedBySurface()) {
        setActiveTour((prev) => (prev ? null : prev));
      }
    };

    window.addEventListener(
      TUTORIALS_STATE_CHANGED_EVENT,
      handleTutorialStateChanged
    );
    window.addEventListener(OVERLAY_STATE_EVENT, handleSurfaceSuppression);

    const attrObserver = new MutationObserver(handleSurfaceSuppression);
    attrObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-modal-open', 'data-pnd-drawer-open'],
    });

    return () => {
      window.removeEventListener(
        TUTORIALS_STATE_CHANGED_EVENT,
        handleTutorialStateChanged
      );
      window.removeEventListener(OVERLAY_STATE_EVENT, handleSurfaceSuppression);
      attrObserver.disconnect();
    };
  }, []);

  const isTourEligible = Boolean(
    mounted && activeTour && shouldAutoStartTour(activeTour.id)
  );

  // Auto-trigger tour once on route entry ONLY if never completed/dismissed & zero modals/PnD active
  useEffect(() => {
    if (!mounted) return;
    if (!resolvedTour || !shouldAutoStartTour(resolvedTour.id)) {
      setActiveTour((prev) =>
        prev && resolvedTour && prev.id === resolvedTour.id && shouldAutoStartTour(prev.id)
          ? prev
          : null
      );
      return;
    }

    if (isTutorialSuppressedBySurface()) {
      return;
    }

    const timer = window.setTimeout(() => {
      if (!shouldAutoStartTour(resolvedTour.id)) return;
      if (isTutorialSuppressedBySurface()) return;
      setActiveTour((prev) => (prev?.id === resolvedTour.id ? prev : resolvedTour));
      setStepIndex(0);
    }, 900);

    return () => window.clearTimeout(timer);
  }, [mounted, resolvedTour, manualResetToken]);

  // Measure target element & viewport geometry on resize/scroll with rAF throttling
  useEffect(() => {
    if (!activeTour || !currentStep || typeof window === 'undefined') {
      return;
    }

    const performMeasure = () => {
      rafMeasureRef.current = null;
      const vw = window.innerWidth;
      const vh = Math.round(window.visualViewport?.height || window.innerHeight);
      setViewportSize((prev) =>
        prev.width === vw && prev.height === vh ? prev : { width: vw, height: vh }
      );
      const nextRect = measureTarget(currentStep.targetSelector);
      setTargetRect((prev) => (rectsEqual(prev, nextRect) ? prev : nextRect));
    };

    const scheduleMeasure = () => {
      if (rafMeasureRef.current !== null) return;
      rafMeasureRef.current = window.requestAnimationFrame(performMeasure);
    };

    const syncRectWithScroll = () => {
      const el = document.querySelector(currentStep.targetSelector);
      if (el instanceof HTMLElement) {
        const raw = el.getBoundingClientRect();
        if (raw.top < 56 || raw.bottom > window.innerHeight - 96) {
          try {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          } catch {
            // Ignore scrollIntoView errors
          }
        }
      }
      scheduleMeasure();
    };

    performMeasure();
    const initialTimer = window.setTimeout(syncRectWithScroll, 120);

    window.addEventListener('resize', scheduleMeasure);
    window.addEventListener('scroll', scheduleMeasure, { passive: true });
    window.visualViewport?.addEventListener('resize', scheduleMeasure);
    return () => {
      window.clearTimeout(initialTimer);
      if (rafMeasureRef.current !== null) {
        window.cancelAnimationFrame(rafMeasureRef.current);
        rafMeasureRef.current = null;
      }
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('scroll', scheduleMeasure);
      window.visualViewport?.removeEventListener('resize', scheduleMeasure);
    };
  }, [activeTour, currentStep]);

  // Measure rendered tooltip card dimensions via ResizeObserver for strict viewport clamping
  useEffect(() => {
    if (!activeTour || !currentStep) return;
    const node = cardRef.current;
    if (!node) return;

    const measureCard = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextW = Math.round(rect.width);
        const nextH = Math.round(rect.height);
        setCardSize((prev) =>
          Math.abs(prev.width - nextW) <= 1 && Math.abs(prev.height - nextH) <= 1
            ? prev
            : { width: nextW, height: nextH }
        );
      }
    };

    measureCard();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measureCard);
    ro.observe(node);
    return () => ro.disconnect();
  }, [activeTour, currentStep, stepIndex]);

  const handleFinish = useCallback(() => {
    if (activeTour) {
      markTutorialCompleted(activeTour.id);
    }
    setActiveTour(null);
    setStepIndex(0);
    setTargetRect(null);
  }, [activeTour]);

  const handleSkipForNow = useCallback(() => {
    if (activeTour) {
      markTutorialSkippedForSession(activeTour.id);
    }
    setActiveTour(null);
    setStepIndex(0);
    setTargetRect(null);
  }, [activeTour]);

  const handleDisableForever = useCallback(() => {
    writeTutorialsDisabledPermanently(true);
    setActiveTour(null);
    setStepIndex(0);
    setTargetRect(null);
  }, []);

  const handleNext = useCallback(() => {
    if (!activeTour) return;
    if (stepIndex + 1 >= steps.length) {
      handleFinish();
    } else {
      setStepIndex((idx) => idx + 1);
    }
  }, [activeTour, stepIndex, steps.length, handleFinish]);

  const handleBack = useCallback(() => {
    setStepIndex((idx) => Math.max(0, idx - 1));
  }, []);

  // Escape key dismisses current tour cleanly
  useEffect(() => {
    if (!activeTour) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        handleSkipForNow();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTour, handleSkipForNow]);

  // Pass V8: Zero-overflow mobile (< 640px) & desktop (>= 640px) tooltip positioning
  const popoverStyle = useMemo<React.CSSProperties>(() => {
    const vw =
      viewportSize.width ||
      (typeof window !== 'undefined' ? window.innerWidth : 390);
    const vh =
      viewportSize.height ||
      (typeof window !== 'undefined'
        ? Math.round(window.visualViewport?.height || window.innerHeight)
        : 844);
    const cardH = Math.min(cardSize.height || 224, vh - 24);
    const gap = 12;

    // Mobile (< 640px): ALWAYS horizontally pin with safe 12px margins & maxWidth 380px
    if (vw < 640) {
      let desiredTop = Math.round((vh - cardH) / 2);
      if (targetRect) {
        const spaceBelow = vh - (targetRect.top + targetRect.height);
        const spaceAbove = targetRect.top;
        desiredTop =
          spaceBelow >= spaceAbove
            ? targetRect.top + targetRect.height + gap
            : targetRect.top - cardH - gap;
      }
      const hasTopFloatingLogo =
        typeof document !== 'undefined' &&
        Boolean(document.querySelector('[data-testid="floating-minimized-logo"]'));
      const minSafeTop = hasTopFloatingLogo ? 56 : 16;
      const maxTop = Math.max(minSafeTop, vh - cardH - 16);
      const clampedTop = Math.max(
        minSafeTop,
        Math.min(maxTop, Math.round(desiredTop))
      );

      return {
        left: 12,
        right: 12,
        top: clampedTop,
        width: 'calc(100vw - 24px)',
        maxWidth: 380,
        marginInline: 'auto',
      };
    }

    // Desktop (>= 640px): Measure rendered card & strictly clamp inside [16, vw - cardW - 16] and [16, vh - cardH - 16]
    const cardW = Math.min(320, Math.round(vw * 0.9));
    let desiredLeft = Math.round((vw - cardW) / 2);
    let desiredTop = Math.round((vh - cardH) / 2);

    if (targetRect) {
      desiredLeft = Math.round(
        targetRect.left + targetRect.width / 2 - cardW / 2
      );
      const spaceBelow = vh - (targetRect.top + targetRect.height);
      const spaceAbove = targetRect.top;
      if (spaceBelow >= cardH + gap || spaceBelow >= spaceAbove) {
        desiredTop = Math.round(targetRect.top + targetRect.height + gap);
      } else {
        desiredTop = Math.round(targetRect.top - cardH - gap);
      }
    }

    const clampedLeft = Math.max(
      16,
      Math.min(desiredLeft, Math.max(16, vw - cardW - 16))
    );
    const clampedTop = Math.max(
      16,
      Math.min(desiredTop, Math.max(16, vh - cardH - 16))
    );

    return {
      left: clampedLeft,
      top: clampedTop,
      width: cardW,
      maxWidth: '90vw',
    };
  }, [targetRect, viewportSize, cardSize]);

  const portalContent =
    mounted && isTourEligible && activeTour && currentStep && typeof document !== 'undefined'
      ? createPortal(
          <AnimatePresence>
      {activeTour && currentStep && (
        <motion.div
          key={`tour-shell-${activeTour.id}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          data-testid="interactive-tutorial-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`${activeTour.label} quick guide`}
          className="fixed inset-0 z-[88] pointer-events-auto"
        >
          {/* Single persistent click-catcher + backdrop/spotlight (never remounts per step, preventing blink loops) */}
          <div
            onClick={handleSkipForNow}
            className={`fixed inset-0 transition-colors duration-200 ${
              targetRect ? 'bg-transparent' : 'bg-slate-950/60 backdrop-blur-[1px]'
            }`}
            aria-hidden="true"
          />

          {targetRect && (
            <div
              style={{
                position: 'fixed',
                top: targetRect.top,
                left: targetRect.left,
                width: targetRect.width,
                height: targetRect.height,
                boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.58)',
              }}
              className="rounded-2xl ring-2 ring-theme-primary pointer-events-none transition-[top,left,width,height] duration-200"
            />
          )}

          {/* Stably mounted Floating Themed Tooltip Popover (updates content without remount flicker) */}
          <div
            ref={cardRef}
            style={popoverStyle}
            onClick={(e) => e.stopPropagation()}
            data-testid="interactive-tutorial-popover"
            className="fixed z-10 w-72 sm:w-80 max-w-[90vw] shrink-0 max-h-[calc(100dvh-24px)] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl transition-[top,left] duration-200"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 px-4 py-2.5">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-theme-primary min-w-0">
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {activeTour.label} · Step {stepIndex + 1} of{' '}
                  {steps.length}
                </span>
              </div>
              <button
                type="button"
                onClick={handleSkipForNow}
                aria-label="Close tutorial"
                className="inline-flex h-11 w-11 -mr-2 -my-2 shrink-0 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-bg)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="px-4 py-3.5 space-y-2">
              <h3 className="text-sm font-extrabold text-[var(--ps-text)] leading-snug break-words">
                {currentStep.title}
              </h3>
              <p className="text-xs leading-relaxed text-[var(--ps-text-muted)] break-words">
                {currentStep.description}
              </p>

              {/* Progress dots */}
              <div className="flex items-center gap-1.5 pt-1">
                {steps.map((s, idx) => (
                  <span
                    key={s.id}
                    className={`h-1.5 rounded-full transition-all ${
                      idx === stepIndex
                        ? 'w-5 bg-theme-primary'
                        : idx < stepIndex
                          ? 'w-2 bg-theme-primary/55'
                          : 'w-2 bg-[var(--ps-border)]'
                    }`}
                  />
                ))}
              </div>
            </div>

            {/* Footer Controls */}
            <div className="border-t border-[var(--ps-border)] bg-[var(--ps-bg)]/60 px-4 py-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleSkipForNow}
                  data-testid="tutorial-skip-btn"
                  className="min-h-[44px] px-1 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
                >
                  Skip for now
                </button>

                <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                  {stepIndex > 0 && (
                    <button
                      type="button"
                      onClick={handleBack}
                      data-testid="tutorial-back-btn"
                      className="inline-flex min-h-[44px] h-11 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Back</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleNext}
                    data-testid="tutorial-next-btn"
                    className="inline-flex min-h-[44px] h-11 items-center gap-1 rounded-xl bg-theme-primary px-3.5 text-xs font-bold text-theme-primary-foreground shadow-xs hover:opacity-95 transition-opacity cursor-pointer"
                  >
                    {stepIndex + 1 >= steps.length ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        <span>Done</span>
                      </>
                    ) : (
                      <>
                        <span>Next</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap justify-between items-center gap-2">
                <button
                  type="button"
                  onClick={handleDisableForever}
                  data-testid="tutorial-disable-forever-btn"
                  className="text-[10px] font-medium text-[var(--ps-text-muted)] underline decoration-dotted hover:text-[var(--ps-text)] transition-colors cursor-pointer"
                >
                  Don&apos;t show tutorials again
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.fullscreenElement instanceof HTMLElement
      ? document.fullscreenElement
      : document.body
        )
      : null;

  return (
    <>
      <Suspense fallback={null}>
        <TutorialSearchSync onChange={setSearchStr} />
      </Suspense>
      {portalContent}
    </>
  );
}

export default InteractiveTutorialOverlay;
