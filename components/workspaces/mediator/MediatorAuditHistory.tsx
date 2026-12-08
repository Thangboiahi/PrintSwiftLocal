'use client';

import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type { MediatorAuditLogRow } from '@/lib/mediator/types';

export interface MediatorAuditHistoryProps {
  logs: MediatorAuditLogRow[];
  loading: boolean;
  onRefresh: () => void;
}

const ACTION_META: Record<
  string,
  {
    label: string;
    badgeClass: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  mediator_verify_payment_approved: {
    label: 'Payment Proof Verified',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    icon: CheckCircle2,
  },
  mediator_verify_payment_rejected: {
    label: 'Payment Proof Rejected',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    icon: XCircle,
  },
  mediator_dispatch_driver_assigned: {
    label: 'Rider Assigned',
    badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
    icon: UserCheck,
  },
  mediator_dispatch_driver_reassigned: {
    label: 'Rider Reassigned',
    badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
    icon: UserCheck,
  },
  mediator_escrow_released_to_driver: {
    label: 'Rider Payout Released',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    icon: CheckCircle2,
  },
  mediator_escrow_frozen_dispute: {
    label: 'Held for Dispute',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    icon: ShieldAlert,
  },
  mediator_escrow_refunded_customer: {
    label: 'Customer Refunded',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    icon: RotateCcw,
  },
};

function formatFriendlyTargetLabel(rawTable: string | null | undefined): string {
  const clean = String(rawTable || '')
    .trim()
    .toLowerCase();
  if (clean.includes('delivery_order')) return 'Pick N Drop Trip';
  if (clean.includes('vehicle_booking')) return 'Scheduled Vehicle Booking';
  if (clean.includes('payment_intent') || clean.includes('delivery_transaction'))
    return 'UPI Payment Proof';
  if (clean.includes('driver')) return 'Rider Profile';
  return 'Dispatch Record';
}

export function MediatorAuditHistory({
  logs,
  loading,
  onRefresh,
}: MediatorAuditHistoryProps) {
  const [actionFilter, setActionFilter] = useState<
    'all' | 'upi' | 'dispatch' | 'payouts'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((row) => {
      if (
        actionFilter === 'upi' &&
        !row.action.includes('verify_payment')
      ) {
        return false;
      }
      if (
        actionFilter === 'dispatch' &&
        !row.action.includes('dispatch_driver')
      ) {
        return false;
      }
      if (actionFilter === 'payouts' && !row.action.includes('escrow')) {
        return false;
      }
      if (!q) return true;
      return (
        row.action.toLowerCase().includes(q) ||
        (row.target_name || '').toLowerCase().includes(q) ||
        (row.details || '').toLowerCase().includes(q) ||
        (row.actor_name || '').toLowerCase().includes(q)
      );
    });
  }, [logs, actionFilter, searchQuery]);

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[var(--ps-text)]">
              My Activity Log
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Timestamped record of your recent payment proof verifications,
              rider assignments, payout releases, and dispute decisions.
            </p>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            Refresh Log
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Actions' },
                { id: 'upi', label: 'Payment Proofs' },
                { id: 'dispatch', label: 'Rider Assignments' },
                { id: 'payouts', label: 'Payouts & Disputes' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setActionFilter(f.id)}
                className={`inline-flex h-8 items-center rounded-lg px-3 text-xs font-semibold transition-colors cursor-pointer ${
                  actionFilter === f.id
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-xs'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search booking code, note, dispatcher..."
              aria-label="Search my activity log"
              className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>
        </div>
      </div>

      {loading && logs.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="dd-shimmer h-20 w-full rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]"
            />
          ))}
        </div>
      ) : filteredLogs.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] px-6 py-10 text-center">
          <FileText className="h-9 w-9 text-[var(--ps-text-muted)] mb-2.5" />
          <h3 className="text-sm font-bold text-[var(--ps-text)]">
            No Activity Entries Found
          </h3>
          <p className="mt-1 max-w-md text-xs text-[var(--ps-text-muted)]">
            Every payment verification, rider dispatch, and payout decision you
            make is recorded here automatically.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredLogs.map((row) => {
            const meta = ACTION_META[row.action] || {
              label: row.action
                .replace(/^mediator_/, '')
                .replace(/escrow/gi, 'payout')
                .replace(/_/g, ' '),
              badgeClass:
                'bg-[var(--ps-bg)] text-[var(--ps-text)] border border-[var(--ps-border)]',
              icon: FileText,
            };
            const Icon = meta.icon;
            const metaReason =
              typeof row.metadata?.reason === 'string'
                ? row.metadata.reason
                : typeof row.metadata?.note === 'string'
                  ? row.metadata.note
                  : null;

            return (
              <div
                key={row.id}
                data-testid={`mediator-audit-row-${row.id}`}
                className="flex flex-col gap-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-[11px] font-bold capitalize ${meta.badgeClass}`}
                    >
                      <Icon className="h-3 w-3" />
                      {meta.label}
                    </span>

                    {row.target_name && (
                      <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-xs font-bold text-[var(--ps-text)]">
                        {row.target_name}
                      </span>
                    )}

                    {row.target_table && (
                      <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                        · {formatFriendlyTargetLabel(row.target_table)}
                      </span>
                    )}
                  </div>

                  {row.details && (
                    <p className="text-xs text-[var(--ps-text)]">
                      {row.details.replace(/escrow/gi, 'payout').replace(/UTR/g, 'reference')}
                    </p>
                  )}

                  {metaReason && metaReason !== row.details && (
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Reason / Note: {metaReason}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 flex-col items-start sm:items-end text-[11px] text-[var(--ps-text-muted)]">
                  <span className="font-semibold text-[var(--ps-text)]">
                    {row.actor_name || 'Dispatcher'}
                  </span>
                  <span>
                    {new Date(row.created_at).toLocaleString('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
