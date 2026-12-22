'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Lock,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FormModal } from '@/components/ui/FormModal';
import { useModalLock } from '@/hooks/useModalLock';
import {
  computeUpiSlaStatus,
  formatFleetClassLabel,
  type MediatorDomainFilter,
  type MediatorPaymentQueueItem,
} from '@/lib/mediator/types';

export interface MediatorVerificationQueueProps {
  items: MediatorPaymentQueueItem[];
  loading: boolean;
  busyId: string | null;
  onRefresh: () => void;
  onVerify: (item: MediatorPaymentQueueItem, note?: string) => Promise<void>;
  onReject: (item: MediatorPaymentQueueItem, reason: string) => Promise<void>;
  onOpenProofSignedUrl: (proofPath: string) => Promise<string | null>;
}

const DOMAIN_FILTERS: Array<{ id: MediatorDomainFilter; label: string }> = [
  { id: 'all', label: 'All Proofs' },
  { id: 'pick_n_drop', label: 'Pick N Drop Trips' },
  { id: 'shop_order', label: 'Shop Orders' },
  { id: 'restaurant_order', label: 'Food Orders' },
  { id: 'print_order', label: 'Print Orders' },
  { id: 'event_ticket', label: 'Event Tickets' },
  { id: 'vehicle_booking', label: 'Scheduled Vehicle Bookings' },
  { id: 'bus_ticket', label: 'Bus & Sumo Tickets' },
  { id: 'resource_booking', label: 'Turf & Venue Bookings' },
];

export function MediatorVerificationQueue({
  items,
  loading,
  busyId,
  onRefresh,
  onVerify,
  onReject,
  onOpenProofSignedUrl,
}: MediatorVerificationQueueProps) {
  const [domainFilter, setDomainFilter] = useState<MediatorDomainFilter>('all');
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  //Hydration-safe live 10-minute SLA ticker
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState<number>(0);

  useEffect(() => {
    const initTimer = window.setTimeout(() => {
      setMounted(true);
      setNowMs(Date.now());
    }, 0);
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
    };
  }, []);

  // Verify ConfirmDialog target
  const [verifyTarget, setVerifyTarget] =
    useState<MediatorPaymentQueueItem | null>(null);

  // Reject FormModal state (mandatory reason)
  const [rejectTarget, setRejectTarget] =
    useState<MediatorPaymentQueueItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectTouched, setRejectTouched] = useState(false);
  const [rejectSubmitAttempted, setRejectSubmitAttempted] = useState(false);

  // In-app Payment Proof Preview Modal state
  const [proofPreview, setProofPreview] = useState<{
    item: MediatorPaymentQueueItem;
    signedUrl: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [proofZoomed, setProofZoomed] = useState(false);

  const closeProofPreview = useCallback(() => {
    setProofPreview(null);
    setProofZoomed(false);
  }, []);

  useModalLock(Boolean(proofPreview), closeProofPreview);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (domainFilter !== 'all' && item.domain !== domainFilter) {
        return false;
      }
      if (onlyOverdue && mounted && nowMs > 0) {
        const sla = computeUpiSlaStatus(item.submittedAt, nowMs);
        if (!sla.isOverdue) return false;
      }
      if (!q) return true;
      return (
        item.code.toLowerCase().includes(q) ||
        (item.utrRef || '').toLowerCase().includes(q) ||
        item.customerName.toLowerCase().includes(q) ||
        item.customerPhone.toLowerCase().includes(q) ||
        item.routeSummary.toLowerCase().includes(q)
      );
    });
  }, [items, domainFilter, onlyOverdue, searchQuery, mounted, nowMs]);

  const handleOpenProofModal = async (item: MediatorPaymentQueueItem) => {
    if (!item.proofPath) return;
    setProofZoomed(false);
    setProofPreview({
      item,
      signedUrl: null,
      loading: true,
      error: null,
    });

    try {
      const signedUrl = await onOpenProofSignedUrl(item.proofPath);
      if (!signedUrl) {
        setProofPreview({
          item,
          signedUrl: null,
          loading: false,
          error:
            'Could not generate a short-lived preview link for this payment receipt.',
        });
        return;
      }
      setProofPreview({
        item,
        signedUrl,
        loading: false,
        error: null,
      });
    } catch (err) {
      setProofPreview({
        item,
        signedUrl: null,
        loading: false,
        error:
          err instanceof Error
            ? err.message
            : 'Unable to load payment receipt preview.',
      });
    }
  };

  const trimmedRejectReason = rejectReason.trim();
  const isRejectValid = trimmedRejectReason.length >= 4;
  const rejectReasonError = !isRejectValid
    ? 'A clear rejection reason (minimum 4 characters) is required so the customer knows what to fix.'
    : null;

  const closeRejectModal = () => {
    setRejectTarget(null);
    setRejectReason('');
    setRejectTouched(false);
    setRejectSubmitAttempted(false);
  };

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-4">
      {/* Header + Filter Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-[var(--ps-text)]">
                Payment Proofs (10m SLA)
              </h2>
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                <Lock className="h-3 w-3" />
                Protected UPI · Private 60s Preview
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Verify submitted payment references and screenshot receipts within
              the 10-minute target to release paid trips to live dispatch.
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
            Refresh Queue
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          {/* Domain Pill Filter (horizontal scrollable rail, zero wrapping clutter) */}
          <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar overscroll-x-contain pb-0.5 max-w-full">
            {DOMAIN_FILTERS.map((f) => {
              const active = domainFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setDomainFilter(f.id)}
                  className={`inline-flex min-h-[38px] shrink-0 items-center rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-xs'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setOnlyOverdue((v) => !v)}
              className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                onlyOverdue
                  ? 'border-rose-500 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Overdue SLA (&gt;10m)
            </button>
          </div>

          {/* Search Input */}
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search order code, payment ref, customer..."
              aria-label="Search payment proof queue"
              className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>
        </div>
      </div>

      {/* Queue List */}
      {loading && items.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="dd-shimmer h-32 w-full rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]"
            />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] px-6 py-10 text-center">
          <ShieldCheck className="h-9 w-9 text-emerald-500/80 mb-2.5" />
          <h3 className="text-sm font-bold text-[var(--ps-text)]">
            All Payment Proofs Verified
          </h3>
          <p className="mt-1 max-w-md text-xs text-[var(--ps-text-muted)]">
            No pending UPI payment proofs match your current filters. New
            Pick N Drop and Scheduled Vehicle receipts appear here in real time.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredItems.map((item) => {
            const sla =
              mounted && nowMs > 0
                ? computeUpiSlaStatus(item.submittedAt, nowMs)
                : {
                    elapsedMinutes: 0,
                    elapsedSeconds: 0,
                    severity: 'normal' as const,
                    label: 'Checking SLA...',
                    isOverdue: false,
                  };
            const isBusy = busyId === item.id;
            const amountMismatch =
              item.submittedAmountInr > 0 &&
              item.expectedAmountInr > 0 &&
              Math.round(item.submittedAmountInr) !==
                Math.round(item.expectedAmountInr);

            return (
              <div
                key={`${item.domain}-${item.id}`}
                data-testid={`mediator-upi-card-${item.code}`}
                className={`rounded-2xl border bg-[var(--ps-surface)] p-4 transition-colors ${
                  sla.severity === 'urgent'
                    ? 'border-rose-500/60 ring-1 ring-rose-500/20'
                    : sla.severity === 'warning'
                      ? 'border-amber-500/50'
                      : 'border-[var(--ps-border)]'
                }`}
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  {/* Left: Booking & Payment Reference */}
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-md bg-[var(--ps-bg)] px-2.5 py-1 font-mono text-xs font-bold text-[var(--ps-text)] border border-[var(--ps-border)]">
                        {item.code}
                      </span>

                      <span
                        className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          item.domain === 'pick_n_drop'
                            ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300'
                            : item.domain === 'bus_ticket'
                              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                              : item.domain === 'shop_order'
                                ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                                : item.domain === 'restaurant_order'
                                  ? 'bg-orange-500/12 text-orange-800 dark:text-orange-300'
                                  : item.domain === 'print_order'
                                    ? 'bg-cyan-500/12 text-cyan-800 dark:text-cyan-300'
                                    : item.domain === 'event_ticket'
                                      ? 'bg-violet-500/12 text-violet-800 dark:text-violet-300'
                                      : item.domain === 'resource_booking'
                                    ? 'bg-teal-500/12 text-teal-800 dark:text-teal-300'
                                    : 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                        }`}
                      >
                        {item.domain === 'pick_n_drop'
                          ? 'Pick N Drop Trip'
                          : item.domain === 'bus_ticket'
                            ? 'Bus & Sumo Ticket'
                            : item.domain === 'shop_order'
                              ? 'Shop Order'
                              : item.domain === 'restaurant_order'
                                ? 'Food Order'
                                : item.domain === 'print_order'
                                  ? 'Print Order'
                                  : item.domain === 'event_ticket'
                                    ? 'Event Ticket'
                                    : item.domain === 'resource_booking'
                                  ? 'Turf & Venue Booking'
                                  : 'Scheduled Vehicle Booking'}
                      </span>

                      <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                        {item.vehicleClassName ||
                          formatFleetClassLabel(item.vehicleClassSlug)}
                      </span>

                      {/* Live 10m SLA Countdown Badge */}
                      <span
                        data-testid={`sla-badge-${item.code}`}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-[11px] font-bold ${
                          sla.severity === 'urgent'
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 animate-pulse'
                            : sla.severity === 'warning'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        <Clock className="h-3 w-3" />
                        {sla.label}
                        {sla.isOverdue ? ' · Overdue SLA' : ' · 10m SLA'}
                      </span>
                    </div>

                    <p className="text-xs font-medium text-[var(--ps-text)] break-words">
                      {item.routeSummary}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ps-text-muted)]">
                      <span>
                        Customer:{' '}
                        <strong className="text-[var(--ps-text)]">
                          {item.customerName}
                        </strong>
                      </span>
                      {item.customerPhone && (
                        <a
                          href={`tel:${item.customerPhone}`}
                          className="inline-flex items-center gap-1 font-mono text-[var(--ps-accent)] hover:underline"
                        >
                          <Phone className="h-3 w-3" />
                          {item.customerPhone}
                        </a>
                      )}
                      <span>
                        Payment Reference:{' '}
                        <strong className="font-mono text-[var(--ps-text)]">
                          {item.utrRef || 'Not entered'}
                        </strong>
                      </span>
                    </div>

                    {item.cancellationRequest && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-xl border border-amber-500/50 bg-amber-500/15 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200"
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        <div>
                          <span className="font-bold">
                            Customer requested cancellation before verification:
                          </span>{' '}
                          {item.cancellationRequest}. Confirm in your bank app
                          whether funds arrived and process a refund if needed
                          instead of releasing to dispatch.
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Middle: Expected vs Submitted Amount */}
                  <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5">
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Expected Fare
                      </div>
                      <div className="font-mono text-sm font-bold text-[var(--ps-text)]">
                        ₹{item.expectedAmountInr.toLocaleString('en-IN')}
                      </div>
                    </div>

                    <div className="h-7 w-px bg-[var(--ps-border)]" />

                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Submitted Paid
                      </div>
                      <div
                        className={`font-mono text-sm font-bold ${
                          amountMismatch
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        ₹{item.submittedAmountInr.toLocaleString('en-IN')}
                      </div>
                    </div>

                    {amountMismatch && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                        <AlertTriangle className="h-3 w-3" />
                        Mismatch
                      </span>
                    )}
                  </div>

                  {/* Right: Actions (Compact h-8 / h-9 buttons) */}
                  <div className="flex flex-wrap items-center gap-2">
                    {item.proofPath ? (
                      <button
                        type="button"
                        onClick={() => void handleOpenProofModal(item)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 transition-colors cursor-pointer"
                      >
                        <Eye className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                        View Receipt
                      </button>
                    ) : (
                      <span className="inline-flex h-9 items-center rounded-lg border border-dashed border-[var(--ps-border)] px-3 text-[11px] text-[var(--ps-text-muted)]">
                        Reference Only (No Image)
                      </span>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setVerifyTarget(item)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-500 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Verify &amp; Release to Dispatch
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setRejectTarget(item);
                        setRejectReason('');
                        setRejectTouched(false);
                        setRejectSubmitAttempted(false);
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject Proof
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Verify & Confirm / Release ConfirmDialog */}
      <ConfirmDialog
        isOpen={Boolean(verifyTarget)}
        title={
          verifyTarget?.domain === 'bus_ticket'
            ? `Verify Payment & Confirm Ticket (${verifyTarget.code})?`
            : verifyTarget?.domain === 'shop_order' || verifyTarget?.domain === 'restaurant_order'
              ? `Verify Protected UPI & Release Order (${verifyTarget.code})?`
              : verifyTarget?.domain === 'resource_booking'
                ? `Verify Protected UPI & Confirm Booking (${verifyTarget.code})?`
                : `Verify & Release to Dispatch (${verifyTarget?.code || ''})?`
        }
        description={
          verifyTarget?.domain === 'bus_ticket'
            ? "Confirm that the customer's payment reference matches the amount received in the collection account. This confirms the bus/Sumo seats and activates the passenger's boarding pass."
            : verifyTarget?.domain === 'shop_order' || verifyTarget?.domain === 'restaurant_order' || verifyTarget?.domain === 'print_order'
              ? "Confirm that the customer's payment reference matches the amount received in the collection account. This confirms the order for the store/kitchen/print shop and releases any linked Pick N Drop trip."
              : verifyTarget?.domain === 'resource_booking'
                ? "Confirm that the customer's payment reference matches the amount received in the collection account. This confirms the booking slot and activates the check-in pass."
                : "Confirm that the customer's payment reference matches the amount received in the collection account. This releases the booking to live rider dispatch."
        }
        caution={
          verifyTarget?.domain === 'bus_ticket'
            ? 'Never confirm a ticket before verifying the payment reference and amount.'
            : 'Never confirm or release an order before verifying the payment reference and amount.'
        }
        impactSummary={
          verifyTarget
            ? [
                `Reference: ${verifyTarget.code} (${
                  verifyTarget.domain === 'pick_n_drop'
                    ? 'Pick N Drop Trip'
                    : verifyTarget.domain === 'bus_ticket'
                      ? 'Bus & Sumo Ticket'
                      : verifyTarget.domain === 'shop_order'
                        ? 'Shop Order'
                        : verifyTarget.domain === 'restaurant_order'
                          ? 'Food Order'
                          : verifyTarget.domain === 'print_order'
                            ? 'Print Order'
                            : verifyTarget.domain === 'event_ticket'
                              ? 'Event Ticket'
                              : verifyTarget.domain === 'resource_booking'
                            ? 'Turf & Venue Booking'
                            : 'Scheduled Vehicle Booking'
                })`,
                `Payment Reference: ${verifyTarget.utrRef || 'N/A'}`,
                `Verified Amount: ₹${verifyTarget.expectedAmountInr.toLocaleString('en-IN')}`,
                verifyTarget.domain === 'bus_ticket'
                  ? 'Next State: Ticket Confirmed & Ready for Boarding'
                  : verifyTarget.domain === 'shop_order'
                    ? 'Next State: Shop Order Confirmed (Protected UPI Held)'
                    : verifyTarget.domain === 'restaurant_order'
                      ? 'Next State: Kitchen Notified (Protected UPI Held)'
                      : verifyTarget.domain === 'print_order'
                        ? 'Next State: Print Shop Confirmed (Protected UPI Held)'
                        : verifyTarget.domain === 'event_ticket'
                          ? 'Next State: Event Pass Confirmed & Gate QR Active'
                          : verifyTarget.domain === 'resource_booking'
                        ? 'Next State: Slot Confirmed & Check-In Pass Active'
                        : 'Next State: Released to Live Dispatch Pool',
              ]
            : undefined
        }
        confirmLabel={
          verifyTarget?.domain === 'bus_ticket'
            ? 'Verify & Confirm Ticket'
            : verifyTarget?.domain === 'shop_order' || verifyTarget?.domain === 'restaurant_order' || verifyTarget?.domain === 'print_order'
              ? 'Verify & Confirm Order'
              : verifyTarget?.domain === 'resource_booking'
                ? 'Verify & Confirm Booking'
                : 'Verify & Release to Dispatch'
        }
        cancelLabel="Cancel"
        variant="info"
        loading={Boolean(verifyTarget && busyId === verifyTarget.id)}
        onConfirm={async () => {
          if (!verifyTarget) return;
          const target = verifyTarget;
          await onVerify(target);
          setVerifyTarget(null);
        }}
        onCancel={() => setVerifyTarget(null)}
      />

      {/* Reject Payment Proof FormModal (mandatory reason) */}
      <FormModal
        isOpen={Boolean(rejectTarget)}
        title={`Reject Payment Proof (${rejectTarget?.code || ''})`}
        subtitle="Provide a clear reason so the customer knows why their payment reference was declined."
        hints={[
          'Common reasons: invalid payment reference, screenshot unclear, or amount mismatch.',
          'Rejecting unlocks the reference so the customer can submit a corrected payment proof.',
        ]}
        cautions={[
          'Every rejection is recorded in your activity log with your name and reason.',
        ]}
        isDirty={rejectReason.trim().length > 0}
        isValid={isRejectValid}
        validationSummary={rejectReasonError ? [rejectReasonError] : []}
        onSubmitAttempt={() => {
          setRejectTouched(true);
          setRejectSubmitAttempted(true);
        }}
        submitLabel="Reject Proof"
        confirmSubmitTitle="Confirm Proof Rejection"
        confirmSubmitDescription={
          rejectTarget
            ? `Reject the payment proof for ${rejectTarget.code}?`
            : undefined
        }
        confirmSubmitVariant="danger"
        isSubmitting={Boolean(rejectTarget && busyId === rejectTarget.id)}
        maxWidthClassName="max-w-lg"
        onSubmit={async () => {
          if (!rejectTarget || !isRejectValid) return;
          await onReject(rejectTarget, trimmedRejectReason);
          closeRejectModal();
        }}
        onClose={closeRejectModal}
      >
        {rejectTarget && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[var(--ps-text)]">
                  {rejectTarget.code} · {rejectTarget.customerName}
                </span>
                <span className="font-mono font-bold text-[var(--ps-text)]">
                  ₹{rejectTarget.expectedAmountInr.toLocaleString('en-IN')}
                </span>
              </div>
              <div className="text-[var(--ps-text-muted)]">
                Submitted Payment Reference:{' '}
                <span className="font-mono text-[var(--ps-text)]">
                  {rejectTarget.utrRef || 'None'}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="mediator-reject-reason"
                className="block text-xs font-bold text-[var(--ps-text)]"
              >
                Rejection Reason <span className="text-rose-600">*</span>
              </label>
              <textarea
                id="mediator-reject-reason"
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                onBlur={() => setRejectTouched(true)}
                placeholder="e.g. Payment reference not found in bank statement, or screenshot shows an incomplete transfer..."
                className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
              {(rejectTouched || rejectSubmitAttempted) &&
                rejectReasonError && (
                  <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    {rejectReasonError}
                  </p>
                )}
            </div>
          </div>
        )}
      </FormModal>

      {/* In-App Private Payment Proof Preview Modal */}
      {proofPreview && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-4 overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-label="Private Payment Proof Preview"
          onClick={closeProofPreview}
        >
          <div
            className="w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl overscroll-contain"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--ps-border)] px-5 py-3.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold text-[var(--ps-text)] truncate">
                    Payment Receipt · {proofPreview.item.code}
                  </h3>
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                    <Lock className="h-3 w-3" />
                    Private · Link expires in 1 min
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                  Payment Ref: {proofPreview.item.utrRef || 'Not entered'} ·
                  Expected ₹
                  {proofPreview.item.expectedAmountInr.toLocaleString('en-IN')}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {proofPreview.signedUrl && (
                  <button
                    type="button"
                    onClick={() => setProofZoomed((z) => !z)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 cursor-pointer"
                  >
                    {proofZoomed ? (
                      <>
                        <ZoomOut className="h-3.5 w-3.5" />
                        100%
                      </>
                    ) : (
                      <>
                        <ZoomIn className="h-3.5 w-3.5" />
                        Zoom
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeProofPreview}
                  aria-label="Close payment receipt preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-3">
              {proofPreview.loading ? (
                <div className="dd-shimmer h-72 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]" />
              ) : proofPreview.error ? (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300">
                  {proofPreview.error}
                </div>
              ) : proofPreview.signedUrl ? (
                <div className="overflow-auto rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={proofPreview.signedUrl}
                    alt={`Payment receipt for ${proofPreview.item.code}`}
                    referrerPolicy="no-referrer"
                    className={`mx-auto transition-transform duration-200 object-contain ${
                      proofZoomed
                        ? 'max-h-[640px] scale-125 cursor-zoom-out'
                        : 'max-h-96 w-full cursor-zoom-in'
                    }`}
                    onClick={() => setProofZoomed((z) => !z)}
                  />
                </div>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-[var(--ps-border)] bg-[var(--ps-bg)]/60 px-5 py-3">
              <span className="text-[11px] text-[var(--ps-text-muted)]">
                Customer: {proofPreview.item.customerName}
              </span>
              <button
                type="button"
                onClick={closeProofPreview}
                className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
