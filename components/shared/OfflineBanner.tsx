'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Download, KeyRound, Phone, WifiOff, X } from 'lucide-react';
import { auditPublicEnv } from '@/lib/env';
import { usePwaInstall } from '@/lib/pwa/use-pwa-install';

const IOS_INSTALL_DISMISSED_KEY = 'ddoodle_ios_install_dismissed_v1';

export function OfflineBanner() {
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [installDismissed, setInstallDismissed] = useState<boolean>(false);
  const [iosHintDismissed, setIosHintDismissed] = useState<boolean>(true);
  const { canPrompt, isInstalled, platform, promptInstall } = usePwaInstall();

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Phase 44: Non-fatal runtime audit of NEXT_PUBLIC_* configuration
    auditPublicEnv();

    let cancelled = false;
    const syncOnlineStatus = () => {
      if (!cancelled) {
        setIsOffline(window.navigator.onLine === false);
      }
    };

    void Promise.resolve().then(() => {
      if (cancelled) return;
      syncOnlineStatus();

      setIosHintDismissed(window.localStorage.getItem(IOS_INSTALL_DISMISSED_KEY) === '1');
    });

    window.addEventListener('online', syncOnlineStatus);
    window.addEventListener('offline', syncOnlineStatus);

    let cleanupServiceWorkerListener: (() => void) | undefined;

    if ('serviceWorker' in window.navigator) {
      const hostname = (window.location.hostname || '').toLowerCase();
      const isPreview =
        hostname.endsWith('.run.app') ||
        hostname.endsWith('.googleusercontent.com') ||
        hostname.endsWith('.usercontent.goog') ||
        hostname === 'aistudio.google.com' ||
        hostname.endsWith('.aistudio.google.com') ||
        hostname.endsWith('.ai.studio') ||
        hostname.includes('preview');

      const isProduction = process.env.NODE_ENV === 'production';

      let onControllerChange: (() => void) | null = null;

      if (isPreview || !isProduction) {
        window.navigator.serviceWorker
          .getRegistrations()
          .then((registrations) => {
            for (const registration of registrations) {
              registration.unregister();
            }
          })
          .catch(() => {});

        if ('caches' in window) {
          window.caches
            .keys()
            .then((keys) => {
              for (const key of keys) {
                window.caches.delete(key);
              }
            })
            .catch(() => {});
        }
      } else {
        const hadExistingController = Boolean(
          window.navigator.serviceWorker.controller
        );
        onControllerChange = () => {
          if (!hadExistingController) return;
          try {
            const now = Date.now();
            const lastReload = Number(
              window.sessionStorage.getItem('dd_sw_reloaded_at') || '0'
            );
            if (Number.isFinite(lastReload) && now - lastReload < 30_000) {
              return;
            }
            window.sessionStorage.setItem('dd_sw_reloaded_at', String(now));
            window.location.reload();
          } catch {
            // Do not auto-reload if sessionStorage is unavailable to guarantee zero loops
          }
        };
        window.navigator.serviceWorker.addEventListener(
          'controllerchange',
          onControllerChange
        );
        window.navigator.serviceWorker
          .register('/sw.js', { scope: '/' })
          .catch(() => {
            // Ignore service worker registration errors in restricted frames
          });
      }

      cleanupServiceWorkerListener = () => {
        if (onControllerChange && 'serviceWorker' in window.navigator) {
          window.navigator.serviceWorker.removeEventListener(
            'controllerchange',
            onControllerChange
          );
        }
      };
    }

    return () => {
      cancelled = true;
      cleanupServiceWorkerListener?.();
      window.removeEventListener('online', syncOnlineStatus);
      window.removeEventListener('offline', syncOnlineStatus);
    };
  }, []);

  const showIosInstallHint = platform === 'ios' && !iosHintDismissed;

  const dismissInstallBanner = () => {
    setInstallDismissed(true);
    if (platform !== 'ios') return;
    try {
      window.localStorage.setItem(IOS_INSTALL_DISMISSED_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  const shouldRenderInstallBanner =
    !isOffline && !installDismissed && !isInstalled && (canPrompt || showIosInstallHint);

  if (!isOffline && !shouldRenderInstallBanner) {
    return null;
  }

  return (
    <>
      {isOffline && (
        <div
          role="status"
          aria-live="polite"
          data-testid="offline-status-banner"
          className="relative w-full shrink-0 bg-amber-500/95 backdrop-blur-xs text-slate-950 border-b border-amber-600/30 px-3 sm:px-5 py-2 text-xs font-semibold flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="leading-snug">
              Offline Mode — Browsing cached Churachandpur helplines &amp; active booking OTPs.
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Link
              href="/civic"
              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg bg-slate-950 text-white text-[11px] font-bold hover:bg-slate-900 transition-colors"
            >
              <Phone className="w-3.5 h-3.5" aria-hidden="true" />
              <span>24×7 Helplines</span>
            </Link>
            <Link
              href="/profile#offline-otps"
              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg bg-white/90 text-slate-950 text-[11px] font-bold border border-slate-950/15 hover:bg-white transition-colors"
            >
              <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Booking OTPs</span>
            </Link>
          </div>
        </div>
      )}

      {shouldRenderInstallBanner && (
        <div
          role="region"
          aria-label="Install DD oodle App"
          data-testid="pwa-install-banner"
          className="w-full bg-[var(--ps-surface-alt)] text-[var(--ps-text)] border-b border-[var(--ps-border)] px-3 sm:px-5 py-1.5 text-xs flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Download
              className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0"
              aria-hidden="true"
            />
            <span className="truncate font-medium">
              Install DD oodle for quick access to 24×7 helplines and offline booking OTPs.
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void promptInstall()}
              data-testid="pwa-install-btn-banner"
              className="min-h-[44px] px-3 py-1 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] font-semibold hover:opacity-95 transition-opacity cursor-pointer"
            >
              {canPrompt ? 'Install' : 'Add to Home Screen'}
            </button>
            <button
              type="button"
              onClick={dismissInstallBanner}
              aria-label="Dismiss install banner"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export default OfflineBanner;
