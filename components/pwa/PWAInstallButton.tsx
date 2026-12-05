'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { usePWAInstall } from '@/lib/hooks/usePWAInstall';

export interface PWAInstallButtonProps {
  variant?: 'drawer' | 'card';
  className?: string;
  onActionComplete?: () => void;
}

export function PWAInstallButton({
  variant = 'drawer',
  className = '',
  onActionComplete,
}: PWAInstallButtonProps) {
  const isMounted = useHydrated();
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  useModalLock(showGuideModal, () => setShowGuideModal(false));

  if (!isMounted || isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const outcome = await promptInstall();
      if (outcome !== 'unavailable') {
        onActionComplete?.();
        return;
      }
    }
    setShowGuideModal(true);
  };

  const buttonNode =
    variant === 'card' ? (
      <div
        data-testid="pwa-install-settings-card"
        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/8 p-4 ${className}`}
      >
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
            <Smartphone className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
            <span>Install DD oodle App</span>
          </p>
          <p className="text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
            Add DD oodle to your home screen for faster access, offline active OTPs, and 24×7 civic helplines.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleClick()}
          data-testid="pwa-install-btn-settings"
          className="min-h-[44px] shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-4 py-2 text-xs font-bold shadow-xs hover:opacity-95 transition-opacity cursor-pointer"
        >
          <Download className="h-4 w-4 shrink-0" />
          <span>Install DD oodle App</span>
        </button>
      </div>
    ) : (
      <button
        type="button"
        onClick={() => void handleClick()}
        data-testid="pwa-install-btn-drawer"
        className={`w-full min-h-[44px] px-3 py-2 rounded-xl font-bold flex items-center justify-between gap-2 border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/16 transition-colors cursor-pointer ${className}`}
      >
        <span className="inline-flex items-center gap-2.5">
          <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Install DD oodle App</span>
        </span>
        <span className="rounded-md bg-[var(--ps-surface)] border border-[var(--ps-border)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
          PWA
        </span>
      </button>
    );

  return (
    <>
      {buttonNode}

      {showGuideModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-3"
            role="dialog"
            aria-modal="true"
            aria-label="Install DD oodle App instructions"
            data-testid="pwa-install-guide-modal"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowGuideModal(false);
            }}
          >
            <div className="w-full max-w-sm rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overflow-hidden flex flex-col max-h-[85dvh]">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Smartphone className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                  <h3 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                    Install DD oodle App
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuideModal(false)}
                  aria-label="Close install instructions"
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="p-4 space-y-3 overflow-y-auto overscroll-contain text-xs">
                {isIOS ? (
                  <>
                    <p className="text-[var(--ps-text-muted)] leading-relaxed">
                      Install DD oodle directly on your iPhone or iPad in 2 quick steps:
                    </p>
                    <ol className="space-y-2.5">
                      <li className="flex items-start gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[11px] font-extrabold">
                          1
                        </span>
                        <div className="space-y-0.5">
                          <p className="font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                            <span>Tap the Share button in Safari</span>
                            <Share className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          </p>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            Look for the Share icon at the bottom (or top bar) of Safari.
                          </p>
                        </div>
                      </li>
                      <li className="flex items-start gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[11px] font-extrabold">
                          2
                        </span>
                        <div className="space-y-0.5">
                          <p className="font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                            <span>Tap &ldquo;Add to Home Screen&rdquo;</span>
                            <PlusSquare className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          </p>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            Scroll down in the Share sheet and tap Add to Home Screen, then tap Add.
                          </p>
                        </div>
                      </li>
                    </ol>
                  </>
                ) : (
                  <>
                    <p className="text-[var(--ps-text-muted)] leading-relaxed">
                      Add DD oodle to your home screen or desktop for instant full-screen access:
                    </p>
                    <ol className="space-y-2.5">
                      <li className="flex items-start gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[11px] font-extrabold">
                          1
                        </span>
                        <p className="text-[var(--ps-text)] font-medium">
                          Open your browser&apos;s menu (<strong>⋮</strong> or <strong>⋯</strong>) in the address bar.
                        </p>
                      </li>
                      <li className="flex items-start gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[11px] font-extrabold">
                          2
                        </span>
                        <p className="text-[var(--ps-text)] font-medium">
                          Select <strong>Install App</strong> or <strong>Add to Home Screen</strong>.
                        </p>
                      </li>
                    </ol>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowGuideModal(false);
                    onActionComplete?.();
                  }}
                  className="w-full min-h-[44px] rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] font-bold text-xs hover:opacity-95 cursor-pointer"
                >
                  Got It
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

export default PWAInstallButton;
