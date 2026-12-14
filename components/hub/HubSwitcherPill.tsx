'use client';

import React, { useState } from 'react';
import { ChevronDown, Loader2, MapPin } from 'lucide-react';
import { useHub } from '@/components/providers/AppConfigProvider';
import { useHydrated } from '@/hooks/useHydrated';
import { UnifiedHubModal } from './UnifiedHubModal';

export interface HubSwitcherPillProps {
  variant?: 'header' | 'drawer' | 'logo-pill';
  onActionComplete?: () => void;
  className?: string;
}

export function HubSwitcherPill({
  variant = 'logo-pill',
  onActionComplete,
  className = '',
}: HubSwitcherPillProps) {
  const isHydrated = useHydrated();
  const { activeHub, isSwitchingHub } = useHub();
  const hubDisplayName = isHydrated ? (activeHub?.name || 'Churachandpur') : 'Churachandpur';
  const [isModalOpen, setIsModalOpen] = useState(false);

  const handleOpen = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsModalOpen(true);
  };

  return (
    <>
      <div className={`relative ${className}`}>
        {variant === 'logo-pill' ? (
          <button
            type="button"
            onClick={handleOpen}
            data-testid="hub-switcher-logo-pill"
            aria-label={`Current service hub: ${hubDisplayName}. Click to switch hub.`}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] px-0 py-0 h-auto bg-transparent border-0 leading-none transition-colors cursor-pointer group/hub select-none outline-none"
          >
            {isSwitchingHub ? (
              <Loader2 className="w-2.5 h-2.5 text-theme-primary animate-spin shrink-0" />
            ) : (
              <MapPin className="w-2.5 h-2.5 text-theme-primary shrink-0" />
            )}
            <span className="max-w-[96px] sm:max-w-[140px] truncate">
              {hubDisplayName}
            </span>
            <ChevronDown className="w-2.5 h-2.5 text-[var(--ps-text-muted)] group-hover/hub:text-theme-primary transition-colors shrink-0" />
          </button>
        ) : variant === 'drawer' ? (
          <button
            type="button"
            onClick={handleOpen}
            data-testid="hub-switcher-drawer-display"
            className="w-full h-9 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ps-text)] hover:border-theme-primary/50 transition-colors cursor-pointer outline-none"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <MapPin className="w-3.5 h-3.5 text-theme-primary shrink-0" />
              <span className="truncate">{hubDisplayName} Hub</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
              {isSwitchingHub && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>Switch</span>
              <ChevronDown className="w-3.5 h-3.5 text-[var(--ps-text-muted)]" />
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleOpen}
            data-testid="hub-switcher-header-pill"
            className="h-8 px-2 sm:px-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] inline-flex items-center gap-1 sm:gap-1.5 text-xs font-semibold text-[var(--ps-text)] transition-colors cursor-pointer outline-none"
          >
            {isSwitchingHub ? (
              <Loader2 className="w-3.5 h-3.5 text-theme-primary animate-spin shrink-0" />
            ) : (
              <MapPin className="w-3.5 h-3.5 text-theme-primary shrink-0" />
            )}
            <span className="max-w-[78px] sm:max-w-[130px] truncate">
              {hubDisplayName}
            </span>
            <ChevronDown className="w-3 h-3 text-[var(--ps-text-muted)] shrink-0" />
          </button>
        )}
      </div>

      <UnifiedHubModal
        open={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          onActionComplete?.();
        }}
        initialView="list"
      />
    </>
  );
}

export default HubSwitcherPill;
