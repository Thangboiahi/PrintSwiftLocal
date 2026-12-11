'use client';

import React from 'react';
import { Download, Smartphone } from 'lucide-react';
import { usePwaInstall } from '@/lib/pwa/use-pwa-install';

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
  const { ready, isInstalled, promptInstall } = usePwaInstall();

  if (!ready || isInstalled) {
    return null;
  }

  // Close the host drawer first so the fallback sheet is not stacked under it.
  const handleClick = async () => {
    onActionComplete?.();
    await promptInstall();
  };

  return variant === 'card' ? (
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
}

export default PWAInstallButton;
