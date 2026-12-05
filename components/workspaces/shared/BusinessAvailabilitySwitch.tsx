'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import {
  CheckCircle2,
  Clock,
  Loader2,
  Moon,
  PauseCircle,
  Power,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { supabase } from '@/lib/supabase/client';
import {
  getListingTemporaryClosedState,
  type BusinessAvailabilityMode,
} from '@/lib/listings/availability';

export interface BusinessAvailabilitySwitchProps {
  listingId: string;
  listingTitle: string;
  initialClosed?: boolean;
  initialClosedUntil?: string | null;
  initialClosedReason?: string | null;
  disabled?: boolean;
  onStatusChanged?: (next: {
    isClosed: boolean;
    closedUntil: string | null;
    reason: string | null;
  }) => void;
}

const MODE_OPTIONS: Array<{
  mode: BusinessAvailabilityMode;
  label: string;
  description: string;
  tone: 'emerald' | 'amber' | 'rose';
  Icon: typeof CheckCircle2;
}> = [
  {
    mode: 'open',
    label: 'Open (Accepting Orders)',
    description: 'Resume normal online orders, bookings, and storefront checkout.',
    tone: 'emerald',
    Icon: CheckCircle2,
  },
  {
    mode: 'pause_1h',
    label: 'Pause for 1 Hour',
    description: 'Pause new orders during rush hour; auto-reopens in 60 minutes.',
    tone: 'amber',
    Icon: Clock,
  },
  {
    mode: 'closed_today',
    label: 'Closed for Today',
    description: 'Stop new orders until midnight IST; in-flight orders stay completable.',
    tone: 'amber',
    Icon: Moon,
  },
  {
    mode: 'closed_indefinite',
    label: 'Closed Until I Reopen',
    description: 'Keep business marked temporarily closed until you switch it back on.',
    tone: 'rose',
    Icon: PauseCircle,
  },
];

export function BusinessAvailabilitySwitch({
  listingId,
  listingTitle,
  initialClosed = false,
  initialClosedUntil = null,
  initialClosedReason = null,
  disabled = false,
  onStatusChanged,
}: BusinessAvailabilitySwitchProps) {
  const isHydrated = useHydrated();
  const [isClosed, setIsClosed] = useState(Boolean(initialClosed));
  const [closedUntil, setClosedUntil] = useState<string | null>(
    initialClosedUntil ?? null
  );
  const [reason, setReason] = useState<string>(initialClosedReason ?? '');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [savingMode, setSavingMode] = useState<BusinessAvailabilityMode | null>(
    null
  );
  const [errorText, setErrorText] = useState<string | null>(null);

  useModalLock(sheetOpen, () => {
    if (!savingMode) setSheetOpen(false);
  });

  useEffect(() => {
    setIsClosed(Boolean(initialClosed));
    setClosedUntil(initialClosedUntil ?? null);
    setReason(initialClosedReason ?? '');
  }, [listingId, initialClosed, initialClosedUntil, initialClosedReason]);

  const liveState = getListingTemporaryClosedState({
    is_temporarily_closed: isClosed,
    temporary_closed_until: closedUntil,
    temporary_closed_reason: reason || null,
  });

  const handleApplyMode = async (mode: BusinessAvailabilityMode) => {
    if (savingMode || disabled) return;
    setSavingMode(mode);
    setErrorText(null);

    try {
      const trimmedReason = mode === 'open' ? null : reason.trim() || null;
      const { data, error } = await supabase.rpc(
        'set_listing_availability_status_c1',
        {
          p_listing_id: listingId,
          p_mode: mode,
          p_reason: trimmedReason,
        }
      );

      if (error) {
        throw new Error(error.message || 'Could not update availability right now.');
      }

      const payload = (data || {}) as {
        is_temporarily_closed?: boolean;
        temporary_closed_until?: string | null;
        temporary_closed_reason?: string | null;
      };

      const nextClosed = Boolean(
        payload.is_temporarily_closed ?? mode !== 'open'
      );
      const nextUntil =
        typeof payload.temporary_closed_until === 'string'
          ? payload.temporary_closed_until
          : null;
      const nextReason =
        typeof payload.temporary_closed_reason === 'string'
          ? payload.temporary_closed_reason
          : null;

      setIsClosed(nextClosed);
      setClosedUntil(nextUntil);
      setReason(nextReason || '');
      setSheetOpen(false);

      onStatusChanged?.({
        isClosed: nextClosed,
        closedUntil: nextUntil,
        reason: nextReason,
      });

      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('ddoodle:listing-availability-changed', {
            detail: {
              listingId,
              isClosed: nextClosed,
              closedUntil: nextUntil,
              reason: nextReason,
            },
          })
        );
      }
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Could not update availability right now.'
      );
    } finally {
      setSavingMode(null);
    }
  };

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setErrorText(null);
          setSheetOpen(true);
        }}
        data-testid="business-availability-switch-btn"
        className={`w-full min-h-[44px] flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          liveState.isTemporarilyClosed
            ? 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-200 hover:bg-amber-500/18'
            : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/15'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
              liveState.isTemporarilyClosed ? 'bg-amber-500' : 'bg-emerald-500'
            }`}
          />
          <span className="min-w-0">
            <span className="block text-[11px] font-extrabold leading-tight truncate">
              {liveState.isTemporarilyClosed
                ? 'Temporarily Closed'
                : 'Open · Accepting Orders'}
            </span>
            <span className="block text-[10px] opacity-80 truncate">
              {liveState.isTemporarilyClosed
                ? liveState.reopensLabel
                  ? `Reopens ${liveState.reopensLabel}`
                  : 'Tap to reopen'
                : 'Tap to pause or close'}
            </span>
          </span>
        </span>
        <Power className="h-4 w-4 shrink-0 opacity-80" aria-hidden="true" />
      </button>

      {sheetOpen &&
        isHydrated &&
        typeof document !== 'undefined' &&
        createPortal(
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={() => {
              if (!savingMode) setSheetOpen(false);
            }}
            role="dialog"
            aria-modal="true"
            aria-label={`Business availability for ${listingTitle}`}
            data-testid="business-availability-modal"
            className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, y: 20, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.985 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Master Store Status
                  </p>
                  <h3 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                    {listingTitle}
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={Boolean(savingMode)}
                  onClick={() => setSheetOpen(false)}
                  aria-label="Close availability switcher"
                  className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
                <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                  Pause new orders and bookings in 1 tap. Already-placed orders remain 100% completable in your queue.
                </p>

                <div>
                  <label
                    htmlFor="business-temp-close-reason"
                    className="block text-[11px] font-bold text-[var(--ps-text)] mb-1"
                  >
                    Optional customer note (shown when paused/closed)
                  </label>
                  <input
                    id="business-temp-close-reason"
                    type="text"
                    maxLength={140}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. Lunch break, Heavy rush, Festival holiday"
                    className="w-full min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                  />
                </div>

                {errorText && (
                  <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                    {errorText}
                  </div>
                )}

                <div className="space-y-2">
                  {MODE_OPTIONS.map(({ mode, label, description, tone, Icon }) => {
                    const isSavingThis = savingMode === mode;
                    const isCurrentOpen =
                      mode === 'open' && !liveState.isTemporarilyClosed;
                    const toneCls =
                      tone === 'emerald'
                        ? 'border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                        : tone === 'rose'
                          ? 'border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/15 text-rose-800 dark:text-rose-200'
                          : 'border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/15 text-amber-800 dark:text-amber-200';

                    return (
                      <button
                        key={mode}
                        type="button"
                        disabled={Boolean(savingMode)}
                        onClick={() => void handleApplyMode(mode)}
                        data-testid={`availability-mode-${mode}`}
                        className={`w-full min-h-[52px] flex items-start gap-3 rounded-xl border p-3 text-left transition-colors cursor-pointer disabled:opacity-60 ${toneCls}`}
                      >
                        <div className="mt-0.5 shrink-0">
                          {isSavingThis ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold">{label}</span>
                            {isCurrentOpen && (
                              <span className="rounded-md bg-emerald-600/20 px-1.5 py-0.5 text-[10px] font-bold">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] opacity-85 mt-0.5 leading-snug">
                            {description}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          </motion.div>,
          document.body
        )}
    </>
  );
}

export default BusinessAvailabilitySwitch;
