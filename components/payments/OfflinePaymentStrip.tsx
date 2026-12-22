'use client';

import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';

export type OfflinePaymentMethod =
  | 'just_block'
  | 'cash'
  | 'direct_upi'
  | 'bank_transfer'
  | 'card'
  | 'comp_free'
  | 'external_paper'
  | 'unpaid_due';

export interface OfflinePaymentValue {
  method: OfflinePaymentMethod;
  amountPaid: string;
  externalRef: string;
  notes: string;
}

const PILLS: Array<{ id: OfflinePaymentMethod; label: string }> = [
  { id: 'just_block', label: 'Just Block' },
  { id: 'cash', label: 'Cash' },
  { id: 'direct_upi', label: 'Direct UPI' },
  { id: 'card', label: 'Partial / Card' },
  { id: 'unpaid_due', label: 'Pay at Venue' },
  { id: 'external_paper', label: 'External / Paper' },
];

export function OfflinePaymentStrip({
  value,
  onChange,
  defaultAmount = '',
  compact = false,
  testIdPrefix = 'offline-pay',
}: {
  value: OfflinePaymentValue;
  onChange: (next: OfflinePaymentValue) => void;
  defaultAmount?: string | number;
  compact?: boolean;
  testIdPrefix?: string;
}) {
  const showExtras =
    value.method === 'cash' ||
    value.method === 'direct_upi' ||
    value.method === 'card' ||
    value.method === 'bank_transfer' ||
    value.method === 'external_paper';

  const pickMethod = (method: OfflinePaymentMethod) => {
    const nextAmount =
      method === 'just_block' || method === 'unpaid_due' || method === 'comp_free'
        ? '0'
        : value.amountPaid && Number(value.amountPaid) > 0
          ? value.amountPaid
          : String(defaultAmount || '');
    onChange({ ...value, method, amountPaid: nextAmount });
  };

  return (
    <div
      data-testid={`${testIdPrefix}-strip`}
      className="space-y-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-extrabold text-[var(--ps-text)]">
          Payment Record (Optional)
        </span>
        <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
          Direct &amp; Offline Bucket
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {PILLS.map((pill) => {
          const active = value.method === pill.id;
          return (
            <button
              key={pill.id}
              type="button"
              onClick={() => pickMethod(pill.id)}
              data-testid={`${testIdPrefix}-pill-${pill.id}`}
              className={`relative inline-flex min-h-[38px] items-center rounded-full border px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                active
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              {pill.label}
            </button>
          );
        })}
      </div>

      <AnimatePresence initial={false}>
        {showExtras && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className={`grid grid-cols-1 gap-2 pt-1 ${compact ? '' : 'sm:grid-cols-2'}`}>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                  Amount Paid (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step="1"
                  value={value.amountPaid}
                  onChange={(e) => onChange({ ...value, amountPaid: e.target.value })}
                  placeholder="0"
                  data-testid={`${testIdPrefix}-amount-input`}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-mono text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                  Ref / UTR / Slip # (Optional)
                </label>
                <input
                  type="text"
                  value={value.externalRef}
                  onChange={(e) => onChange({ ...value, externalRef: e.target.value })}
                  placeholder="e.g. UPI ref or receipt no."
                  data-testid={`${testIdPrefix}-ref-input`}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
              </div>
              <div className={compact ? '' : 'sm:col-span-2'}>
                <input
                  type="text"
                  value={value.notes}
                  onChange={(e) => onChange({ ...value, notes: e.target.value })}
                  placeholder="Optional note (e.g. paid balance to front desk)"
                  data-testid={`${testIdPrefix}-notes-input`}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
