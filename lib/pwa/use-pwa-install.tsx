'use client';

/**
 * Single source of truth for PWA install (v40-SIM2).
 *
 * `beforeinstallprompt` is captured ONCE at module scope (this module is imported by
 * AppShell, so the listener exists before any drawer or banner mounts). Every install
 * button calls the same `promptInstall()`: native WebAPK prompt when Chrome offered
 * one, otherwise platform-aware manual instructions.
 */
import React, { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { useModalLock } from '@/hooks/useModalLock';

interface BeforeInstallPromptEvent extends Event {
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

export type InstallPlatform = 'ios' | 'android' | 'desktop';
export type InstallOutcome = 'accepted' | 'dismissed' | 'instructions';

interface InstallState {
  /** True once the browser state has been read (never true during SSR). */
  ready: boolean;
  canPrompt: boolean;
  isInstalled: boolean;
  platform: InstallPlatform;
  guideOpen: boolean;
}

const SERVER_STATE: InstallState = {
  ready: false,
  canPrompt: false,
  isInstalled: false,
  platform: 'desktop',
  guideOpen: false,
};

let deferred: BeforeInstallPromptEvent | null = null;
let state: InstallState = SERVER_STATE;
const listeners = new Set<() => void>();

function setState(patch: Partial<InstallState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function detectStandalone(): boolean {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

function detectPlatform(): InstallPlatform {
  const ua = window.navigator.userAgent || '';
  // iPadOS reports a Mac user agent but has touch points.
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && window.navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

if (typeof window !== 'undefined') {
  state = { ...state, ready: true, isInstalled: detectStandalone(), platform: detectPlatform() };
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    setState({ canPrompt: true, isInstalled: false });
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    setState({ canPrompt: false, isInstalled: true, guideOpen: false });
  });
}

export async function promptInstall(): Promise<InstallOutcome> {
  const event = deferred;
  if (!event) {
    setState({ guideOpen: true });
    return 'instructions';
  }
  // A beforeinstallprompt event can only be prompted once.
  deferred = null;
  setState({ canPrompt: false });
  try {
    await event.prompt();
    const { outcome } = await event.userChoice;
    if (outcome === 'accepted') setState({ isInstalled: true });
    return outcome;
  } catch {
    setState({ guideOpen: true });
    return 'instructions';
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePwaInstall() {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => state,
    () => SERVER_STATE,
  );
  return { ...snapshot, promptInstall };
}

const STEP_CLASS = 'flex items-start gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3';

function InstallGuide({ platform, onClose }: { platform: InstallPlatform; onClose: () => void }) {
  useModalLock(true, onClose);
  return createPortal(
    <div
      className="fixed inset-0 z-[9995] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-3 overscroll-contain"
      role="dialog"
      aria-modal="true"
      aria-label="Install DD oodle App instructions"
      data-testid="pwa-install-guide-modal"
      data-platform={platform}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-sm max-h-[85dvh] flex flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-2">
          <h3 className="flex min-w-0 items-center gap-2 text-sm font-extrabold text-[var(--ps-text)]">
            <Smartphone className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
            <span className="truncate">Install DD oodle App</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install instructions"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto overscroll-contain p-4 text-xs text-[var(--ps-text)]">
          {platform === 'ios' ? (
            <p className={STEP_CLASS}>
              <Share className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
              <span>
                Tap <strong>Share</strong> → <strong>Add to Home Screen</strong>
              </span>
            </p>
          ) : platform === 'android' ? (
            <p className={STEP_CLASS}>
              <Download className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
              <span>
                Tap <strong>⋮</strong> (menu) → <strong>Add to Home screen</strong> → <strong>Install</strong> (choose
                Install, not Create shortcut)
              </span>
            </p>
          ) : (
            <p className={STEP_CLASS}>
              <PlusSquare className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
              <span>
                Click the <strong>install icon</strong> in the address bar, or open the browser menu and choose{' '}
                <strong>Install DD oodle</strong>.
              </span>
            </p>
          )}
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] rounded-xl bg-[var(--ps-accent)] text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
          >
            Got It
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Mounted once in AppShell: owns the shared fallback instructions sheet. */
export function PwaInstallProvider({ children }: { children: React.ReactNode }) {
  const { guideOpen, platform } = usePwaInstall();
  return (
    <>
      {children}
      {guideOpen && <InstallGuide platform={platform} onClose={() => setState({ guideOpen: false })} />}
    </>
  );
}
