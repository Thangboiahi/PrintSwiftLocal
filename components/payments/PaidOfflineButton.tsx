'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, Loader2, Wallet, X } from 'lucide-react';
import {
  OfflinePaymentStrip,
  type OfflinePaymentValue,
} from '@/components/payments/OfflinePaymentStrip';
import { toast } from '@/components/ui/ToastProvider';
import { useModalLock } from '@/hooks/useModalLock';
import { supabase } from '@/lib/supabase/client';

export type OfflineConfirmDomain =
  | 'resource_booking'
  | 'bus_ticket'
  | 'vehicle_booking'
  | 'event_ticket';

export function PaidOfflineButton({
  domain,
  recordId,
  recordCode,
  totalAmountInr,
  isStaffMode = false,
  onConfirmed,
  compact = true,
}: {
  domain: OfflineConfirmDomain;
  recordId: string;
  recordCode: string;
  totalAmountInr: number;
  isStaffMode?: boolean;
  onConfirmed?: () => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pay, setPay] = useState<OfflinePaymentValue>({
    method: 'cash',
    amountPaid: String(Math.max(0, Math.round(totalAmountInr || 0))),
    externalRef: '',
    notes: '',
  });

  useModalLock(open, () => !saving && setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving]);

  // Strict UI mirror of DB RBAC: delegated staff cannot confirm online bookings paid offline.
  if (isStaffMode) return null;

  const handleConfirm = async () => {
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc('confirm_booking_paid_offline', {
        p_domain: domain,
        p_record_id: recordId,
        p_method: pay.method,
        p_amount_paid_inr:
          pay.method === 'just_block' || pay.method === 'unpaid_due' || pay.method === 'comp_free'
            ? 0
            : Math.max(0, Number(pay.amountPaid) || 0),
        p_external_ref: pay.externalRef.trim() || null,
        p_notes: pay.notes.trim() || null,
      });
      if (error) {
        toast.error(error.message || 'Could not confirm offline payment.');
        return;
      }
      const rows = Number((data as { rows_updated?: number } | null)?.rows_updated || 1);
      toast.success(
        rows > 1
          ? `Confirmed ${rows} bookings in series paid offline (${recordCode}).`
          : `Confirmed ${recordCode} paid offline.`
      );
      setOpen(false);
      onConfirmed?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid={`paid-offline-btn-${recordCode}`}
        className={`inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/10 font-bold text-amber-800 hover:bg-amber-500/15 dark:text-amber-300 cursor-pointer ${
          compact ? 'min-h-[36px] px-2.5 text-[11px]' : 'min-h-[44px] px-3.5 text-xs'
        }`}
      >
        <Wallet className="h-3.5 w-3.5 shrink-0" />
        <span>Paid Offline</span>
      </button>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Confirm Paid Offline"
                data-testid="paid-offline-modal"
                className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center p-0 sm:p-4"
              >
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => !saving && setOpen(false)}
                  className="absolute inset-0 bg-slate-950/60 backdrop-blur-xs"
                />
                <motion.div
                  initial={{ y: 20, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 20, opacity: 0 }}
                  transition={{ duration: 0.18 }}
                  className="relative z-10 w-full max-w-md max-h-[85dvh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-extrabold truncate">
                        Confirm Paid Offline
                      </h3>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        {recordCode} · Cancels pending online proof &amp; sets zero DD oodle payout liability.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => !saving && setOpen(false)}
                      aria-label="Close"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
                    <OfflinePaymentStrip
                      value={pay}
                      onChange={setPay}
                      defaultAmount={Math.max(0, Math.round(totalAmountInr || 0))}
                      compact
                      testIdPrefix="confirm-offline"
                    />
                  </div>

                  <div className="border-t border-[var(--ps-border)] p-3 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setOpen(false)}
                      className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleConfirm()}
                      data-testid="confirm-paid-offline-submit"
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                    >
                      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      <span>Confirm Offline</span>
                    </button>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}
