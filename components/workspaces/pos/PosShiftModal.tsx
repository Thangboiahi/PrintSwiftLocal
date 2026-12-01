'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock,
  CreditCard,
  History,
  Loader2,
  Play,
  QrCode,
  Square,
  Wallet,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import {
  formatPosInr,
  type PosRegisterShift,
} from '@/lib/pos/types';
import { kickCashDrawer } from '@/lib/pos/escposPrinter';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export interface PosShiftModalProps {
  isOpen: boolean;
  onClose: () => void;
  listingId: string;
  listingTitle: string;
  hubId: string | null;
  activeShift: PosRegisterShift | null;
  onShiftUpdated: (nextShift: PosRegisterShift | null) => void;
}

const FLOAT_PRESETS = [0, 500, 1000, 2000, 5000] as const;

export function PosShiftModal({
  isOpen,
  onClose,
  listingId,
  listingTitle,
  hubId,
  activeShift,
  onShiftUpdated,
}: PosShiftModalProps) {
  const isHydrated = useHydrated();

  // Open shift form state
  const [openingFloatStr, setOpeningFloatStr] = useState('0');
  const [openingNotes, setOpeningNotes] = useState('');

  // Close & reconcile form state
  const [actualCashStr, setActualCashStr] = useState('');
  const [closingNotes, setClosingNotes] = useState('');
  const [isConfirmCloseOpen, setIsConfirmCloseOpen] = useState(false);

  // Submission + closed shift audit history
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [recentClosedShifts, setRecentClosedShifts] = useState<PosRegisterShift[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  const safeClose = useCallback(() => {
    if (!isSubmitting) onClose();
  }, [isSubmitting, onClose]);

  useModalLock(isOpen, safeClose);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isConfirmCloseOpen && !isSubmitting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isConfirmCloseOpen, isSubmitting, onClose]);

  const expectedDrawerCashInr = useMemo(() => {
    if (!activeShift) return 0;
    return (
      Math.round(
        (Number(activeShift.opening_cash_inr || 0) +
          Number(activeShift.expected_cash_inr || 0)) *
          100
      ) / 100
    );
  }, [activeShift]);

  const totalShiftSalesInr = useMemo(() => {
    if (!activeShift) return 0;
    return (
      Math.round(
        (Number(activeShift.expected_cash_inr || 0) +
          Number(activeShift.expected_upi_inr || 0) +
          Number(activeShift.expected_card_inr || 0)) *
          100
      ) / 100
    );
  }, [activeShift]);

  // Pre-fill Actual Cash Counted with Expected Drawer Cash when opening reconciliation view
  useEffect(() => {
    if (!isOpen) return;
    if (activeShift) {
      setActualCashStr(String(expectedDrawerCashInr));
      setClosingNotes(activeShift.notes || '');
    } else {
      setOpeningFloatStr('0');
      setOpeningNotes('');
    }
  }, [isOpen, activeShift, expectedDrawerCashInr]);

  // Fetch last 5 closed shifts for quick reconciliation reference
  const loadRecentShifts = useCallback(async () => {
    if (!listingId || !isSupabaseConfigured()) return;
    setIsLoadingHistory(true);
    try {
      const { data, error } = await supabase
        .from('pos_register_shifts')
        .select('*')
        .eq('listing_id', listingId)
        .eq('status', 'closed')
        .order('closed_at', { ascending: false })
        .limit(5);
      if (!error && Array.isArray(data)) {
        setRecentClosedShifts(data as PosRegisterShift[]);
      }
    } finally {
      setIsLoadingHistory(false);
    }
  }, [listingId]);

  useEffect(() => {
    if (isOpen && listingId) {
      void loadRecentShifts();
    }
  }, [isOpen, listingId, loadRecentShifts]);

  const parsedActualCash = useMemo(() => {
    const n = Number(actualCashStr);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
  }, [actualCashStr]);

  const cashVarianceInr = useMemo(() => {
    if (parsedActualCash === null) return null;
    return Math.round((parsedActualCash - expectedDrawerCashInr) * 100) / 100;
  }, [parsedActualCash, expectedDrawerCashInr]);

  const handleKickDrawer = useCallback(async () => {
    try {
      const res = await kickCashDrawer();
      if (res.success) {
        toast.success('Cash drawer opened.');
      } else {
        toast.warning(res.message);
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not open cash drawer.'
      );
    }
  }, []);

  // Action 1: Open New Cash Register Shift
  const handleOpenShift = useCallback(async () => {
    if (!listingId || isSubmitting) return;
    const floatNum = Math.round((Number(openingFloatStr) || 0) * 100) / 100;
    if (!Number.isFinite(floatNum) || floatNum < 0) {
      toast.error('Opening cash float must be ₹0 or greater.');
      return;
    }

    setIsSubmitting(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      const uid = userData?.user?.id;
      if (!uid) {
        throw new Error('Sign in required to open a cash register shift.');
      }

      const { data, error } = await supabase
        .from('pos_register_shifts')
        .insert({
          listing_id: listingId,
          hub_id: hubId,
          opened_by: uid,
          status: 'open',
          opening_cash_inr: floatNum,
          expected_cash_inr: 0,
          expected_upi_inr: 0,
          expected_card_inr: 0,
          sales_count: 0,
          notes: openingNotes.trim() || null,
        })
        .select('*')
        .single();

      if (error || !data) {
        // Handle race condition where shift was already opened by another cashier
        if (error?.code === '23505') {
          const { data: existing } = await supabase
            .from('pos_register_shifts')
            .select('*')
            .eq('listing_id', listingId)
            .eq('status', 'open')
            .maybeSingle();
          if (existing) {
            onShiftUpdated(existing as PosRegisterShift);
            toast.info('Synced already-open cash register shift.');
            onClose();
            return;
          }
        }
        throw new Error(error?.message || 'Unable to open cash register shift.');
      }

      onShiftUpdated(data as PosRegisterShift);
      toast.success(
        `Register shift opened with ${formatPosInr(floatNum)} opening float.`
      );
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to open shift.'
      );
    } finally {
      setIsSubmitting(false);
    }
  }, [
    listingId,
    hubId,
    isSubmitting,
    openingFloatStr,
    openingNotes,
    onShiftUpdated,
    onClose,
  ]);

  // Action 2: Close & Reconcile Active Cash Register Shift
  const handleConfirmCloseShift = useCallback(async () => {
    if (!activeShift || parsedActualCash === null || isSubmitting) return;

    setIsSubmitting(true);
    setIsConfirmCloseOpen(false);
    try {
      const { data: userData } = await supabase.auth.getUser();
      const uid = userData?.user?.id || null;
      const variance =
        Math.round((parsedActualCash - expectedDrawerCashInr) * 100) / 100;

      const { data, error } = await supabase
        .from('pos_register_shifts')
        .update({
          status: 'closed',
          closed_by: uid,
          actual_cash_counted_inr: parsedActualCash,
          cash_variance_inr: variance,
          notes: closingNotes.trim() || null,
          closed_at: new Date().toISOString(),
        })
        .eq('id', activeShift.id)
        .eq('status', 'open')
        .select('*')
        .single();

      if (error || !data) {
        throw new Error(
          error?.message ||
            'Could not reconcile shift. It may already be closed.'
        );
      }

      onShiftUpdated(null);
      const varianceLabel =
        Math.abs(variance) < 0.01
          ? 'Exact match (₹0)'
          : variance > 0
            ? `Over +${formatPosInr(variance)}`
            : `Short -${formatPosInr(Math.abs(variance))}`;
      toast.success(`Shift closed & reconciled · ${varianceLabel}`);
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to close register shift.'
      );
    } finally {
      setIsSubmitting(false);
    }
  }, [
    activeShift,
    parsedActualCash,
    isSubmitting,
    expectedDrawerCashInr,
    closingNotes,
    onShiftUpdated,
    onClose,
  ]);

  if (!isHydrated || !isOpen) return null;

  return createPortal(
    <>
      <AnimatePresence>
        <div
          data-scroll-lock="true"
          role="dialog"
          aria-modal="true"
          aria-label="Cash Register Shift Management"
          className="fixed inset-0 z-[94] flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4 backdrop-blur-xs"
          onClick={safeClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            className="flex flex-col w-full sm:max-w-lg max-h-[92dvh] rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-5 py-3.5">
              <div className="min-w-0">
                <h3 className="text-base font-extrabold text-[var(--ps-text)] truncate">
                  {activeShift
                    ? 'Close & Reconcile Shift'
                    : 'Open Cash Register Shift'}
                </h3>
                <p className="text-xs text-[var(--ps-text-muted)] truncate">
                  {listingTitle}
                </p>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={safeClose}
                aria-label="Close register shift modal"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-4">
              {!activeShift ? (
                /* ========================================================= */
                /* OPEN NEW SHIFT VIEW                                       */
                /* ========================================================= */
                <div className="space-y-4">
                  <div className="rounded-2xl border border-amber-500/30 bg-amber-500/8 p-3.5 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                    <p className="font-bold">Start Drawer Tracking</p>
                    <p className="opacity-90">
                      Enter the starting cash float currently in the counter
                      drawer. Every Cash, UPI QR, Card, and Split sale will
                      auto-tally into this shift until you close and reconcile.
                    </p>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                      Opening Cash Float (₹)
                    </span>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={openingFloatStr}
                      onChange={(e) => setOpeningFloatStr(e.target.value)}
                      data-testid="pos-shift-opening-float-input"
                      className="min-h-[48px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 font-mono text-lg font-extrabold text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                    />
                  </label>

                  <div className="flex flex-wrap gap-1.5">
                    {FLOAT_PRESETS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setOpeningFloatStr(String(amt))}
                        className={`min-h-[40px] rounded-xl border px-3 font-mono text-xs font-bold cursor-pointer transition-colors ${
                          Number(openingFloatStr) === amt
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                        }`}
                      >
                        {formatPosInr(amt)}
                      </button>
                    ))}
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                      Opening Note (Optional)
                    </span>
                    <input
                      type="text"
                      value={openingNotes}
                      onChange={(e) => setOpeningNotes(e.target.value)}
                      placeholder="e.g., Morning shift · 5× ₹100 + 2× ₹500 notes"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                    />
                  </label>
                </div>
              ) : (
                /* ========================================================= */
                /* CLOSE & RECONCILE OPEN SHIFT VIEW                         */
                /* ========================================================= */
                <div className="space-y-4">
                  {/* Shift Timestamp Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-300">
                      <Clock className="h-3.5 w-3.5" />
                      <span>
                        Opened{' '}
                        {new Date(activeShift.opened_at).toLocaleString(
                          'en-IN',
                          {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          }
                        )}
                      </span>
                    </span>
                    <span className="font-mono font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums">
                      {activeShift.sales_count}{' '}
                      {activeShift.sales_count === 1 ? 'Receipt' : 'Receipts'}
                    </span>
                  </div>

                  {/* Live Shift Summary Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-0.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Opening Cash
                      </p>
                      <p className="font-mono text-sm font-black text-[var(--ps-text)] tabular-nums">
                        {formatPosInr(activeShift.opening_cash_inr)}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-0.5">
                      <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        <Banknote className="h-3 w-3" />
                        <span>Cash Sales</span>
                      </p>
                      <p className="font-mono text-sm font-black text-[var(--ps-text)] tabular-nums">
                        {formatPosInr(activeShift.expected_cash_inr)}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-0.5">
                      <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        <QrCode className="h-3 w-3" />
                        <span>UPI Sales</span>
                      </p>
                      <p className="font-mono text-sm font-black text-[var(--ps-text)] tabular-nums">
                        {formatPosInr(activeShift.expected_upi_inr)}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-0.5">
                      <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        <CreditCard className="h-3 w-3" />
                        <span>Card Sales</span>
                      </p>
                      <p className="font-mono text-sm font-black text-[var(--ps-text)] tabular-nums">
                        {formatPosInr(activeShift.expected_card_inr)}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-0.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Total Revenue
                      </p>
                      <p className="font-mono text-sm font-black text-[var(--ps-text)] tabular-nums">
                        {formatPosInr(totalShiftSalesInr)}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 p-3 space-y-0.5">
                      <p className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent)]">
                        <Wallet className="h-3 w-3" />
                        <span>Expected Drawer</span>
                      </p>
                      <p className="font-mono text-sm font-black text-[var(--ps-text)] tabular-nums">
                        {formatPosInr(expectedDrawerCashInr)}
                      </p>
                    </div>
                  </div>

                  {/* Actual Cash Counted Input */}
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="pos-actual-cash-input"
                        className="text-xs font-bold text-[var(--ps-text-muted)]"
                      >
                        Actual Cash Counted in Drawer (₹) *
                      </label>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => void handleKickDrawer()}
                          data-testid="pos-shift-open-drawer-btn"
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          <Wallet className="h-3.5 w-3.5" />
                          <span>Open Drawer</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setActualCashStr(String(expectedDrawerCashInr))
                          }
                          className="text-[11px] font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                        >
                          Match Expected ({formatPosInr(expectedDrawerCashInr)})
                        </button>
                      </div>
                    </div>
                    <input
                      id="pos-actual-cash-input"
                      type="number"
                      min={0}
                      step="any"
                      value={actualCashStr}
                      onChange={(e) => setActualCashStr(e.target.value)}
                      data-testid="pos-shift-actual-cash-input"
                      placeholder="Count physical cash notes & coins…"
                      className="min-h-[48px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 font-mono text-lg font-extrabold text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                    />

                    {/* Live Over / Short Variance Pill */}
                    {cashVarianceInr !== null && (
                      <div
                        data-testid="pos-shift-variance-pill"
                        className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs font-bold ${
                          Math.abs(cashVarianceInr) < 0.01
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : cashVarianceInr > 0
                              ? 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                              : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {Math.abs(cashVarianceInr) < 0.01 ? (
                            <CheckCircle2 className="h-4 w-4" />
                          ) : (
                            <AlertTriangle className="h-4 w-4" />
                          )}
                          <span>Cash Drawer Variance</span>
                        </span>
                        <span className="font-mono text-sm font-black tabular-nums">
                          {Math.abs(cashVarianceInr) < 0.01
                            ? 'Exact ₹0'
                            : cashVarianceInr > 0
                              ? `Over +${formatPosInr(cashVarianceInr)}`
                              : `Short -${formatPosInr(Math.abs(cashVarianceInr))}`}
                        </span>
                      </div>
                    )}
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                      Closing Notes (Optional)
                    </span>
                    <input
                      type="text"
                      value={closingNotes}
                      onChange={(e) => setClosingNotes(e.target.value)}
                      placeholder="e.g., Handed cash drop to owner / petty cash expense noted"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                    />
                  </label>
                </div>
              )}

              {/* Recent Closed Shifts Audit Strip */}
              {(isLoadingHistory || recentClosedShifts.length > 0) && (
                <div className="pt-3 border-t border-[var(--ps-border)] space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    <History className="h-3.5 w-3.5" />
                    <span>Recent Closed Shifts</span>
                  </div>
                  {isLoadingHistory ? (
                    <div className="dd-shimmer h-14 rounded-xl border border-[var(--ps-border)]" />
                  ) : (
                    <div className="space-y-1.5">
                      {recentClosedShifts.map((sh) => {
                        const v = Number(sh.cash_variance_inr || 0);
                        return (
                          <div
                            key={sh.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px]"
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-[var(--ps-text)] tabular-nums">
                                {sh.closed_at
                                  ? new Date(sh.closed_at).toLocaleString(
                                      'en-IN',
                                      {
                                        day: '2-digit',
                                        month: 'short',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      }
                                    )
                                  : 'Closed'}
                                {' · '}
                                {sh.sales_count} bills
                              </p>
                              <p className="text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                                Cash {formatPosInr(sh.expected_cash_inr)} · UPI{' '}
                                {formatPosInr(sh.expected_upi_inr)} · Card{' '}
                                {formatPosInr(sh.expected_card_inr)}
                              </p>
                            </div>
                            <span
                              className={`shrink-0 rounded-lg px-2 py-0.5 font-mono text-[10px] font-extrabold tabular-nums ${
                                Math.abs(v) < 0.01
                                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                  : v > 0
                                    ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300'
                                    : 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                              }`}
                            >
                              {Math.abs(v) < 0.01
                                ? 'Exact ₹0'
                                : v > 0
                                  ? `+${formatPosInr(v)}`
                                  : `-${formatPosInr(Math.abs(v))}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2.5 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-5 py-3.5">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={safeClose}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
              >
                Cancel
              </button>

              {!activeShift ? (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleOpenShift()}
                  data-testid="pos-open-shift-submit-btn"
                  className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-5 text-xs font-extrabold hover:opacity-95 disabled:opacity-45 cursor-pointer"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="h-4 w-4" />
                  )}
                  <span>{isSubmitting ? 'Opening…' : 'Open Register Shift'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={parsedActualCash === null || isSubmitting}
                  onClick={() => setIsConfirmCloseOpen(true)}
                  data-testid="pos-close-shift-trigger-btn"
                  className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl bg-rose-600 text-white px-5 text-xs font-extrabold hover:bg-rose-700 disabled:opacity-45 cursor-pointer"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Square className="h-3.5 w-3.5" />
                  )}
                  <span>Close &amp; Reconcile Shift</span>
                </button>
              )}
            </div>
          </motion.div>
        </div>
      </AnimatePresence>

      <ConfirmDialog
        isOpen={isConfirmCloseOpen}
        title="Close & Reconcile Cash Register Shift?"
        description={
          activeShift && parsedActualCash !== null && cashVarianceInr !== null
            ? `Expected drawer cash: ${formatPosInr(expectedDrawerCashInr)}. Actual counted: ${formatPosInr(parsedActualCash)} (${
                Math.abs(cashVarianceInr) < 0.01
                  ? 'Exact ₹0'
                  : cashVarianceInr > 0
                    ? `Over +${formatPosInr(cashVarianceInr)}`
                    : `Short -${formatPosInr(Math.abs(cashVarianceInr))}`
              }). This locks the shift totals for audit.`
            : 'Lock this cash register shift and record final drawer count?'
        }
        confirmLabel="Confirm & Close Shift"
        variant={
          cashVarianceInr !== null && cashVarianceInr < 0 ? 'danger' : 'warning'
        }
        loading={isSubmitting}
        onConfirm={() => void handleConfirmCloseShift()}
        onCancel={() => setIsConfirmCloseOpen(false)}
      />
    </>,
    document.body
  );
}

export default PosShiftModal;
