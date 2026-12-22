'use client';

import React from 'react';
import { ShieldCheck, Wallet } from 'lucide-react';

export function TwoBucketLedgerStrip({
  protectedUpiTotalInr,
  offlineCashInr,
  offlineUpiInr,
  offlineOtherInr,
}: {
  protectedUpiTotalInr: number;
  offlineCashInr: number;
  offlineUpiInr: number;
  offlineOtherInr: number;
}) {
  const offlineTotal = Math.max(0, offlineCashInr + offlineUpiInr + offlineOtherInr);

  return (
    <div
      data-testid="two-bucket-ledger-strip"
      className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
    >
      <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/8 px-3.5 py-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>Protected UPI (DD oodle Settled)</span>
          </p>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Verified via platform payout ledger
          </p>
        </div>
        <span className="font-mono text-base sm:text-lg font-black text-emerald-700 dark:text-emerald-300 shrink-0">
          ₹{Math.round(protectedUpiTotalInr).toLocaleString('en-IN')}
        </span>
      </div>

      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/8 px-3.5 py-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-amber-800 dark:text-amber-300">
            <Wallet className="h-3.5 w-3.5 shrink-0" />
            <span>Direct &amp; Offline Collected</span>
          </p>
          <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
            Cash ₹{Math.round(offlineCashInr).toLocaleString('en-IN')} · UPI ₹{Math.round(offlineUpiInr).toLocaleString('en-IN')}
            {offlineOtherInr > 0 ? ` · Other ₹${Math.round(offlineOtherInr).toLocaleString('en-IN')}` : ''}
          </p>
        </div>
        <span className="font-mono text-base sm:text-lg font-black text-amber-700 dark:text-amber-300 shrink-0">
          ₹{Math.round(offlineTotal).toLocaleString('en-IN')}
        </span>
      </div>
    </div>
  );
}
