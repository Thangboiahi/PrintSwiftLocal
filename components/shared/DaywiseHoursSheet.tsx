'use client';

import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Loader2,
  Send,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { toast } from '@/components/ui/ToastProvider';
import { DaywiseHoursEditor } from '@/components/shared/DaywiseHoursEditor';
import {
  DAY_META,
  DAY_ORDER,
  evaluateOpeningStatusIST,
  formatDayEntryLabel,
  normalizeDaywiseHours,
  type DaywiseHoursMap,
  type FullDaywiseHours,
} from '@/lib/hours/daywise';

export interface DaywiseHoursSheetProps {
  listingId: string;
  listingTitle: string;
  daywiseHours?: DaywiseHoursMap | null;
  fallbackText?: string | null;
  is24x7?: boolean;
  defaultExpanded?: boolean;
}

export function DaywiseHoursSheet({
  listingId,
  listingTitle,
  daywiseHours,
  fallbackText,
  is24x7 = false,
  defaultExpanded = false,
}: DaywiseHoursSheetProps) {
  const hydrated = useHydrated();
  const { user } = useAuth();
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const [isSuggestOpen, setIsSuggestOpen] = useState(false);

  const effectiveFallback = is24x7 ? 'Open 24×7' : fallbackText;

  const schedule = useMemo(
    () => normalizeDaywiseHours(daywiseHours, effectiveFallback),
    [daywiseHours, effectiveFallback]
  );

  // Compute live IST open/closed status on client after hydration (deterministic fallback during SSR)
  const liveStatus = useMemo(
    () => evaluateOpeningStatusIST(daywiseHours, effectiveFallback),
    [daywiseHours, effectiveFallback]
  );

  const [proposedHours, setProposedHours] = useState<FullDaywiseHours>(schedule);
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useModalLock(isSuggestOpen, () => {
    if (!isSubmitting) setIsSuggestOpen(false);
  });

  const handleOpenSuggestModal = () => {
    setProposedHours(schedule);
    setNote('');
    setIsSuggestOpen(true);
  };

  const handleSubmitSuggestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) {
      toast.info('Please sign in to suggest updated business timings.');
      return;
    }
    if (!isSupabaseConfigured()) {
      toast.error('Database connection is unavailable right now.');
      return;
    }
    setIsSubmitting(true);
    try {
      const { data, error } = await supabase
        .from('listing_hour_suggestions')
        .insert({
          listing_id: listingId,
          suggested_by: user.id,
          proposed_hours: proposedHours,
          note: note.trim() || null,
          status: 'pending',
        })
        .select('id')
        .single();

      if (error || !data) {
        throw new Error(error?.message || 'Could not submit timing suggestion.');
      }

      toast.success('Thank you! Your timing suggestion was sent to the business owner for review.');
      setIsSuggestOpen(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to submit timing suggestion.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      data-testid="daywise-hours-sheet"
      className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] overflow-hidden"
    >
      {/* Interactive Status Header Row */}
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--ps-surface-alt)]/60 transition-colors cursor-pointer"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
          <div className="min-w-0">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
              Operating Hours (IST)
            </span>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
              <span
                data-testid="daywise-live-status-pill"
                className={`inline-flex items-center gap-1 font-bold ${
                  !hydrated
                    ? 'text-[var(--ps-text)]'
                    : liveStatus.isOpen
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : liveStatus.hasSchedule
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-[var(--ps-text-muted)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    !hydrated
                      ? 'bg-[var(--ps-border)]'
                      : liveStatus.isOpen
                        ? 'bg-emerald-500'
                        : liveStatus.hasSchedule
                          ? 'bg-rose-500'
                          : 'bg-[var(--ps-text-muted)]'
                  }`}
                />
                {hydrated ? liveStatus.statusLabel : 'Operating Hours'}
              </span>
              {hydrated && liveStatus.detailLabel && (
                <>
                  <span className="text-[var(--ps-text-muted)]">·</span>
                  <span className="font-semibold text-[var(--ps-text)]">
                    {liveStatus.detailLabel}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]">
          {isExpanded ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </span>
      </button>

      {/* Expandable 7-Day Schedule Table */}
      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden border-t border-[var(--ps-border)] bg-[var(--ps-surface)]"
          >
            <div className="px-3.5 py-2.5 space-y-1">
              {DAY_ORDER.map((dayKey) => {
                const entry = schedule[dayKey];
                const isToday = hydrated && liveStatus.todayKey === dayKey;
                return (
                  <div
                    key={dayKey}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs ${
                      isToday
                        ? 'bg-[var(--ps-accent)]/10 font-bold text-[var(--ps-text)]'
                        : 'text-[var(--ps-text-muted)]'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className={isToday ? 'text-[var(--ps-text)]' : 'font-medium text-[var(--ps-text)]'}>
                        {DAY_META[dayKey].fullLabel}
                      </span>
                      {isToday && (
                        <span className="rounded-full bg-[var(--ps-accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-accent-fg)]">
                          Today
                        </span>
                      )}
                    </span>
                    <span
                      className={
                        entry.closed
                          ? 'font-semibold text-rose-600 dark:text-rose-400'
                          : isToday
                            ? 'text-[var(--ps-text)]'
                            : 'text-[var(--ps-text)]/85'
                      }
                    >
                      {formatDayEntryLabel(entry)}
                    </span>
                  </div>
                );
              })}

              <div className="pt-2 mt-1 border-t border-[var(--ps-border)]/70 flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--ps-text-muted)]">
                  Notice different timings?
                </span>
                <button
                  type="button"
                  onClick={handleOpenSuggestModal}
                  data-testid="suggest-new-timings-btn"
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-accent)] hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>Suggest New Timings</span>
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Suggest New Timings Modal */}
      {hydrated &&
        isSuggestOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Suggest new timings for ${listingTitle}`}
            data-testid="suggest-timings-modal"
            className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4 backdrop-blur-xs"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isSubmitting) {
                setIsSuggestOpen(false);
              }
            }}
          >
            <motion.div
              initial={{ opacity: 0, y: 18, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.98 }}
              className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-bold text-[var(--ps-text)]">
                    Suggest New Timings
                  </h3>
                  <p className="truncate text-xs text-[var(--ps-text-muted)]">
                    {listingTitle}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => !isSubmitting && setIsSuggestOpen(false)}
                  aria-label="Close suggest timings dialog"
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form
                onSubmit={handleSubmitSuggestion}
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
                  <DaywiseHoursEditor
                    value={proposedHours}
                    onChange={(next) => setProposedHours(next)}
                    compact
                    label="Proposed Weekly Schedule"
                    helperText="Adjust the timings you observed. The owner or hub moderator will review and publish."
                  />

                  <div>
                    <label
                      htmlFor="timing-suggestion-note"
                      className="mb-1 block text-xs font-semibold text-[var(--ps-text)]"
                    >
                      Optional Note (e.g. closed for lunch 1–2 PM, seasonal timing)
                    </label>
                    <textarea
                      id="timing-suggestion-note"
                      rows={2}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Add any helpful context…"
                      className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setIsSuggestOpen(false)}
                    className="min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-95 disabled:opacity-60 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    <span>{isSubmitting ? 'Submitting…' : 'Submit Suggestion'}</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>,
          document.body
        )}
    </div>
  );
}

export default DaywiseHoursSheet;
