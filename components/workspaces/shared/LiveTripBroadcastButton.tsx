'use client';

import React, { useEffect, useRef } from 'react';
import { Radio, Square, Pause, Play } from 'lucide-react';
import { useLiveTelemetryBroadcaster } from '@/hooks/useLiveTelemetryBroadcaster';
import type { LiveTrackingEntityType } from '@/lib/map/live-navigation';

export interface LiveTripBroadcastButtonProps {
  entityType: LiveTrackingEntityType;
  entityId: string;
  activeStage?: string | null;
  nextStopName?: string | null;
  /** Compact icon+label pill suited for dense departure cards */
  compact?: boolean;
  labelStart?: string;
  labelLive?: string;
  className?: string;
}

/**
 * v42c — Compact Start/Stop Live Trip Broadcast switch for Vehicle Owners,
 * Drivers, and opted-in Confirmed Counter Staff on active bus departures
 * (`bus_schedule`) and active charters (`vehicle_booking`).
 */
export function LiveTripBroadcastButton({
  entityType,
  entityId,
  activeStage,
  nextStopName,
  compact = true,
  labelStart = 'Start Live Broadcast',
  labelLive = 'Live · Stop',
  className = '',
}: LiveTripBroadcastButtonProps) {
  const [active, setActive] = React.useState(false);
  const wasActiveRef = useRef(false);

  const broadcaster = useLiveTelemetryBroadcaster({
    entityType,
    entityId,
    enabled: active,
    activeStage,
    nextStopName,
  });

  useEffect(() => {
    wasActiveRef.current = active;
  }, [active]);

  const handleToggle = async () => {
    if (active) {
      await broadcaster.stopNow();
      setActive(false);
    } else {
      setActive(true);
    }
  };

  return (
    <div className={`inline-flex items-center gap-1.5 ${className}`}>
      <button
        type="button"
        onClick={() => void handleToggle()}
        data-testid={`live-broadcast-toggle-${entityType}-${entityId.slice(0, 8)}`}
        className={`inline-flex items-center gap-1.5 rounded-xl font-bold transition-colors border ${
          compact ? 'min-h-[36px] px-2.5 text-[11px]' : 'min-h-[44px] px-3.5 text-xs'
        } ${
          active
            ? 'border-emerald-500/50 bg-emerald-600 text-white hover:bg-emerald-500 shadow-xs'
            : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-emerald-500/40'
        }`}
        title={active ? 'Stop broadcasting live GPS to passengers/customers' : 'Share live GPS progress with booked passengers/customers'}
      >
        {active ? (
          <>
            <span className="h-2 w-2 rounded-full bg-white animate-pulse shrink-0" />
            <span>{labelLive}</span>
            <Square className="w-3 h-3 shrink-0 fill-current" />
          </>
        ) : (
          <>
            <Radio className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{labelStart}</span>
          </>
        )}
      </button>

      {active && (
        <button
          type="button"
          onClick={broadcaster.togglePause}
          aria-label={broadcaster.isPaused ? 'Resume live GPS' : 'Pause live GPS'}
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
          title={broadcaster.isPaused ? 'Resume GPS' : 'Pause GPS'}
        >
          {broadcaster.isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
        </button>
      )}

      {active && broadcaster.lastError && (
        <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 max-w-[140px] truncate">
          {broadcaster.lastError}
        </span>
      )}
    </div>
  );
}
