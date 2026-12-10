'use client';

import React, { useState } from 'react';
import { XCircle } from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { setAppStatus } from '@/lib/hooks/useAppStatus';

/**
 * v40-Q2 (C8-01): customer self-cancel for unpaid Shop / Food orders.
 * Server route: POST /api/commerce/orders/customer-cancel.
 */

const SHOP_CANCELLABLE = ['pending_payment', 'confirmed'];
const FOOD_CANCELLABLE = ['pending_payment', 'new_order'];

export function isCustomerCancellable(
  kind: 'shop' | 'food',
  status: string,
  paymentStatus: string
): boolean {
  if (paymentStatus !== 'unpaid') return false;
  return (kind === 'shop' ? SHOP_CANCELLABLE : FOOD_CANCELLABLE).includes(status);
}

interface CustomerCancelOrderButtonProps {
  kind: 'shop' | 'food';
  orderId: string;
  orderCode: string;
  onCancelled: () => void | Promise<void>;
}

export function CustomerCancelOrderButton({
  kind,
  orderId,
  orderCode,
  onCancelled,
}: CustomerCancelOrderButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const reasonOk = reason.trim().length >= 5;

  const close = () => {
    setIsOpen(false);
    setReason('');
    setTouched(false);
    setServerError(null);
  };

  const submit = async () => {
    if (!reasonOk) {
      setTouched(true);
      return;
    }
    setSubmitting(true);
    setServerError(null);
    setAppStatus('saving', `Cancelling ${orderCode}...`);
    try {
      const res = await fetch('/api/commerce/orders/customer-cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, orderId, reason: reason.trim() }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Could not cancel this order.');
      setAppStatus('success', `Cancelled ${orderCode}`);
      emitBadgesRefresh('customer_order_cancelled');
      close();
      await onCancelled();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not cancel this order.';
      setServerError(msg);
      setAppStatus('error', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        data-testid={`customer-cancel-order-btn-${orderId}`}
        onClick={() => setIsOpen(true)}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-bold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300 cursor-pointer"
      >
        <XCircle className="h-3.5 w-3.5" />
        <span>Cancel Order</span>
      </button>

      <FormModal
        isOpen={isOpen}
        title={`Cancel ${orderCode}?`}
        subtitle="Unpaid orders can be cancelled until the store starts preparing them."
        isDirty={reason.trim().length > 0}
        isValid={reasonOk}
        validationSummary={
          touched && !reasonOk ? ['Tell the store why you are cancelling (at least 5 characters).'] : undefined
        }
        onSubmitAttempt={() => setTouched(true)}
        submitLabel="Cancel Order"
        confirmSubmitVariant="danger"
        isSubmitting={submitting}
        onSubmit={submit}
        onClose={close}
        successToastMessage={false}
      >
        <div className="space-y-2">
          <label
            htmlFor={`cancel-reason-${orderId}`}
            className="block text-xs font-bold text-[var(--ps-text)]"
          >
            Reason *
          </label>
          <textarea
            id={`cancel-reason-${orderId}`}
            data-testid="customer-cancel-reason-input"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onBlur={() => setTouched(true)}
            placeholder="e.g. Ordered the wrong item"
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
          />
          {touched && !reasonOk && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
              Reason must be at least 5 characters.
            </p>
          )}
          {serverError && (
            <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2 text-xs font-medium text-rose-700 dark:text-rose-300">
              {serverError}
            </p>
          )}
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Already paid? Ask the store to cancel. Refunds are issued by DD oodle Treasury to your original payment method.
          </p>
        </div>
      </FormModal>
    </>
  );
}
