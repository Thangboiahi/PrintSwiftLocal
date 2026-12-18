'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Loader2,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { useHub } from '@/components/providers/AppConfigProvider';
import { useAuth } from '@/lib/auth';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomSelect, type CustomSelectOptionItem } from '@/components/ui/CustomSelect';
import { FormModal } from '@/components/ui/FormModal';
import { ScrollableTabRail } from '@/components/workspaces/superadmin/ScrollableTabRail';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import type { PaymentIntentRecord } from '@/lib/payments/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import {
  resolveIntentPurposeLabel,
  usePlanNamesForIntents,
} from '@/lib/payments/plan-intent-labels';
import { isSubscriptionPaymentPurpose } from '@/lib/admin/user-roles-and-subs';

type StatusFilter =
  | 'pending_manual'
  | 'succeeded'
  | 'rejected'
  | 'refunded'
  | 'all';

interface HydratedPaymentIntent extends PaymentIntentRecord {
  customer_name: string;
  customer_phone: string;
  customer_email: string;
}

export interface PaymentVerificationQueueProps {
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

const PURPOSE_META: Record<string, { label: string; cls: string }> = {
  pick_n_drop: {
    label: 'Pick N Drop',
    cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/12 border-emerald-500/30',
  },
  vehicle_booking: {
    label: 'Vehicle Booking',
    cls: 'text-sky-700 dark:text-sky-300 bg-sky-500/12 border-sky-500/30',
  },
  bulletin_subscription: {
    label: 'Plan Subscription',
    cls: 'text-amber-700 dark:text-amber-300 bg-amber-500/12 border-amber-500/30',
  },
  bulletin_post_pass: {
    label: 'Bulletin Pass',
    cls: 'text-indigo-700 dark:text-indigo-300 bg-indigo-500/12 border-indigo-500/30',
  },
  print_order: {
    label: 'Print Order',
    cls: 'text-teal-700 dark:text-teal-300 bg-teal-500/12 border-teal-500/30',
  },
  print_order_with_delivery: {
    label: 'Print + Delivery',
    cls: 'text-cyan-700 dark:text-cyan-300 bg-cyan-500/12 border-cyan-500/30',
  },
  print_pro_subscription: {
    label: 'Print Pro Plan',
    cls: 'text-violet-700 dark:text-violet-300 bg-violet-500/12 border-violet-500/30',
  },
  resource_booking: {
    label: 'Venue / Stay Booking',
    cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/12 border-emerald-500/30',
  },
  bus_ticket: {
    label: 'Inter-City Bus Ticket',
    cls: 'text-indigo-700 dark:text-indigo-300 bg-indigo-500/12 border-indigo-500/30',
  },
  booking_pro_subscription: {
    label: 'Booking Pro Plan',
    cls: 'text-green-700 dark:text-green-300 bg-green-500/12 border-green-500/30',
  },
  stay_pro_subscription: {
    label: 'Stay Pro Plan',
    cls: 'text-indigo-700 dark:text-indigo-300 bg-indigo-500/12 border-indigo-500/30',
  },
  shop_order: {
    label: 'Shop Order',
    cls: 'text-sky-700 dark:text-sky-300 bg-sky-500/12 border-sky-500/30',
  },
  shop_order_with_delivery: {
    label: 'Shop + Delivery',
    cls: 'text-sky-700 dark:text-sky-300 bg-sky-500/12 border-sky-500/30',
  },
  restaurant_order: {
    label: 'Food Order',
    cls: 'text-orange-700 dark:text-orange-300 bg-orange-500/12 border-orange-500/30',
  },
  restaurant_order_with_delivery: {
    label: 'Food + Delivery',
    cls: 'text-orange-700 dark:text-orange-300 bg-orange-500/12 border-orange-500/30',
  },
  catalogue_pro_subscription: {
    label: 'Catalogue Pro Plan',
    cls: 'text-blue-700 dark:text-blue-300 bg-blue-500/12 border-blue-500/30',
  },
  restaurant_pro_subscription: {
    label: 'Restaurant Pro Plan',
    cls: 'text-amber-700 dark:text-amber-300 bg-amber-500/12 border-amber-500/30',
  },
  real_estate_boost_30d: {
    label: 'Property Boost (30d)',
    cls: 'text-purple-700 dark:text-purple-300 bg-purple-500/12 border-purple-500/30',
  },
  agent_pro_subscription: {
    label: 'Agent Pro Plan',
    cls: 'text-violet-700 dark:text-violet-300 bg-violet-500/12 border-violet-500/30',
  },
};

const STATUS_META: Record<
  PaymentIntentRecord['status'],
  { label: string; badgeCls: string }
> = {
  awaiting_payment: {
    label: 'Awaiting Payment',
    badgeCls: 'border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300',
  },
  pending_manual: {
    label: 'Pending Review',
    badgeCls: 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  succeeded: {
    label: 'Approved',
    badgeCls: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  failed: {
    label: 'Failed / Expired',
    badgeCls: 'border-slate-500/30 bg-slate-500/10 text-slate-600 dark:text-slate-400',
  },
  rejected: {
    label: 'Rejected',
    badgeCls: 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
  },
  refunded: {
    label: 'Refunded',
    badgeCls: 'border-indigo-500/35 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300',
  },
};

export function PaymentVerificationQueue({
  onNotice,
}: PaymentVerificationQueueProps) {
  const isHydrated = useHydrated();
  const { hubs } = useHub();
  const { user, isLoading: authLoading } = useAuth();
  const toastNotice = useToastNotice();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [intents, setIntents] = useState<HydratedPaymentIntent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] =
    useState<StatusFilter>('pending_manual');
  const [purposeFilter, setPurposeFilter] = useState<string>('all');
  const [hubFilter, setHubFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [rejectTarget, setRejectTarget] =
    useState<HydratedPaymentIntent | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectTouched, setRejectTouched] = useState(false);

  // v40-Q2 (C8-02): super-admin refund of a verified payment
  const [refundTarget, setRefundTarget] =
    useState<HydratedPaymentIntent | null>(null);
  const [refundUtr, setRefundUtr] = useState('');
  const [refundNotes, setRefundNotes] = useState('');
  const [refundTouched, setRefundTouched] = useState(false);

  const [previewProofUrl, setPreviewProofUrl] = useState<string | null>(null);
  useModalLock(Boolean(previewProofUrl), () => setPreviewProofUrl(null));

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      onNotice?.({ type, text });
      toastNotice({ type, text });
    },
    [onNotice, toastNotice]
  );

  const hubNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of hubs) {
      map.set(h.id, h.name);
    }
    return map;
  }, [hubs]);

  const loadPayments = useCallback(
    async (silent = false) => {
      if (!isSupabaseConfigured()) {
        setIsLoading(false);
        return;
      }
      if (!silent) setIsLoading(true);
      else setIsRefreshing(true);

      try {
        await supabase.auth.getSession();
        const { data: rows, error } = await supabase
          .from('payment_intents')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(200);

        if (error) throw new Error(error.message);

        const rawIntents = (rows || []) as PaymentIntentRecord[];
        const userIds = Array.from(
          new Set(rawIntents.map((r) => r.user_id).filter(Boolean))
        );

        const profilesById = new Map<
          string,
          {
            full_name?: string | null;
            name?: string | null;
            phone?: string | null;
            email?: string | null;
          }
        >();

        if (userIds.length > 0) {
          const { data: profiles } = await supabase
            .from('profiles')
            .select('id, full_name, name, phone, email')
            .in('id', userIds);

          if (Array.isArray(profiles)) {
            for (const p of profiles as Array<Record<string, unknown>>) {
              const id = String(p.id || '');
              if (id) {
                profilesById.set(id, {
                  full_name: p.full_name ? String(p.full_name) : null,
                  name: p.name ? String(p.name) : null,
                  phone: p.phone ? String(p.phone) : null,
                  email: p.email ? String(p.email) : null,
                });
              }
            }
          }
        }

        const hydrated: HydratedPaymentIntent[] = rawIntents.map((row) => {
          const p = profilesById.get(row.user_id);
          return {
            ...row,
            amount_inr: Number(row.amount_inr || 0),
            customer_name:
              p?.full_name || p?.name || p?.email || 'Registered User',
            customer_phone: p?.phone || '',
            customer_email: p?.email || '',
          };
        });

        setIntents(hydrated);
      } catch (err) {
        notify(
          'error',
          err instanceof Error
            ? err.message
            : 'Unable to load payment verification queue.'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    if (authLoading) return;
    queueMicrotask(() => {
      void loadPayments(false);
    });
  }, [authLoading, user?.id, loadPayments]);

  const counts = useMemo(() => {
    let pending = 0;
    let pendingSum = 0;
    let succeeded = 0;
    let succeededSum = 0;
    let rejected = 0;
    let refunded = 0;

    for (const item of intents) {
      if (item.status === 'pending_manual') {
        pending += 1;
        pendingSum += item.amount_inr;
      } else if (item.status === 'succeeded') {
        succeeded += 1;
        succeededSum += item.amount_inr;
      } else if (item.status === 'rejected') {
        rejected += 1;
      } else if (item.status === 'refunded') {
        refunded += 1;
      }
    }

    return { pending, pendingSum, succeeded, succeededSum, rejected, refunded };
  }, [intents]);

  const purposeOptions = useMemo<CustomSelectOptionItem[]>(() => {
    const present = Array.from(new Set(intents.map((i) => i.purpose))).sort();
    return [
      { value: 'all', label: 'All Payment Purposes' },
      ...present.map((p) => ({
        value: p,
        label: PURPOSE_META[p]?.label || p,
      })),
    ];
  }, [intents]);

  const hubOptions = useMemo<CustomSelectOptionItem[]>(() => {
    return [
      { value: 'all', label: 'All Hubs' },
      ...hubs.map((h) => ({ value: h.id, label: h.name })),
    ];
  }, [hubs]);

  const intentPlanNames = usePlanNamesForIntents(intents);
  const filteredIntents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return intents.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (purposeFilter !== 'all' && item.purpose !== purposeFilter) {
        return false;
      }
      if (hubFilter !== 'all' && item.hub_id !== hubFilter) return false;
      if (!q) return true;
      return (
        item.intent_code.toLowerCase().includes(q) ||
        (item.upi_utr_ref || '').toLowerCase().includes(q) ||
        item.customer_name.toLowerCase().includes(q) ||
        item.customer_email.toLowerCase().includes(q) ||
        item.customer_phone.toLowerCase().includes(q)
      );
    });
  }, [hubFilter, intents, purposeFilter, searchQuery, statusFilter]);

  const handleApproveIntent = async (item: HydratedPaymentIntent) => {
    const purposeLabel = resolveIntentPurposeLabel(
      item,
      PURPOSE_META[item.purpose]?.label || item.purpose,
      intentPlanNames
    );
    const ok = await confirm({
      title: `Approve ₹${item.amount_inr.toLocaleString('en-IN')} (${item.intent_code})?`,
      description: `Marks UTR ${item.upi_utr_ref || 'Manual UPI'} as verified and runs atomic server fulfillment for ${purposeLabel} (${item.customer_email || item.customer_name}).`,
      impactSummary: [
        `Intent: ${item.intent_code}`,
        `Customer: ${item.customer_name}${item.customer_email ? ` (${item.customer_email})` : ''}`,
        `UTR Ref: ${item.upi_utr_ref || '—'}`,
      ],
      confirmLabel: 'Approve & Fulfill',
      variant: 'info',
    });
    if (!ok) return;

    setBusyId(item.id);
    setAppStatus('saving', `Fulfilling ${item.intent_code}...`);
    try {
      const { error } = await supabase.rpc('fulfill_payment_intent', {
        p_intent_id: item.id,
        p_provider_payment_id: item.upi_utr_ref || null,
        p_provider: item.provider || 'manual_upi',
      });
      if (error) throw new Error(error.message);

      // Reconcile any earlier open/unverified intents and pending subscriptions for the same (user_id, plan_id)
      if (
        isSubscriptionPaymentPurpose(item.purpose) &&
        item.user_id &&
        item.reference_id
      ) {
        try {
          const { data: fulfilledSub } = await supabase
            .from('user_subscriptions')
            .select('id, plan_id')
            .eq('id', item.reference_id)
            .maybeSingle();

          const resolvedPlanId = fulfilledSub?.plan_id
            ? String(fulfilledSub.plan_id)
            : null;
          if (resolvedPlanId) {
            const nowIso = new Date().toISOString();
            const { data: siblingSubs } = await supabase
              .from('user_subscriptions')
              .select('id, status')
              .eq('user_id', item.user_id)
              .eq('plan_id', resolvedPlanId)
              .neq('id', item.reference_id);

            const siblingSubIds = new Set<string>();
            const pendingSiblingIds: string[] = [];
            for (const s of siblingSubs ?? []) {
              const sid = String(s.id || '');
              if (!sid) continue;
              siblingSubIds.add(sid);
              const st = String(s.status || '').trim().toLowerCase();
              if (
                st === 'pending' ||
                st === 'pending_payment' ||
                st === 'pending_verification'
              ) {
                pendingSiblingIds.push(sid);
              }
            }

            if (pendingSiblingIds.length > 0) {
              await supabase
                .from('user_subscriptions')
                .update({
                  status: 'cancelled',
                  admin_notes: `Superseded by verified payment ${item.intent_code}.`,
                  updated_at: nowIso,
                })
                .in('id', pendingSiblingIds);
            }

            const { data: otherOpenIntents } = await supabase
              .from('payment_intents')
              .select('id, purpose, reference_id')
              .eq('user_id', item.user_id)
              .neq('id', item.id)
              .in('status', ['awaiting_payment', 'pending_manual']);

            const staleIntentIds: string[] = [];
            for (const other of otherOpenIntents ?? []) {
              if (!isSubscriptionPaymentPurpose(String(other.purpose || ''))) {
                continue;
              }
              const otherRef = String(other.reference_id || '').trim();
              if (
                otherRef === resolvedPlanId ||
                (otherRef !== '' && siblingSubIds.has(otherRef))
              ) {
                if (other.id) staleIntentIds.push(String(other.id));
              }
            }

            if (staleIntentIds.length > 0) {
              await supabase
                .from('payment_intents')
                .update({
                  status: 'failed',
                  refund_notes: `Superseded by verified payment ${item.intent_code}.`,
                  updated_at: nowIso,
                })
                .in('id', staleIntentIds);
            }
          }
        } catch {
          // Non-blocking reconciliation
        }
      }

      setAppStatus('success', `Approved ${item.intent_code}`);
      notify(
        'success',
        `Verified & fulfilled ${item.intent_code} (UTR: ${item.upi_utr_ref || 'Manual UPI'}).`
      );
      emitBadgesRefresh('admin_payment_intent_fulfilled');
      await loadPayments(true);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to approve payment intent.';
      setAppStatus('error', msg);
      notify('error', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenRejectModal = (item: HydratedPaymentIntent) => {
    setRejectTarget(item);
    setRejectReason('');
    setRejectTouched(false);
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget) return;
    const reasonClean = rejectReason.trim();
    if (reasonClean.length < 4) {
      setRejectTouched(true);
      return;
    }

    setBusyId(rejectTarget.id);
    setAppStatus('saving', `Rejecting ${rejectTarget.intent_code}...`);
    try {
      const { error } = await supabase.rpc('reject_payment_intent', {
        p_intent_id: rejectTarget.id,
        p_reason: reasonClean,
      });
      if (error) throw new Error(error.message);

      setAppStatus('success', `Rejected ${rejectTarget.intent_code}`);
      notify(
        'info',
        `Rejected ${rejectTarget.intent_code} (${rejectTarget.upi_utr_ref || 'no UTR'}).`
      );
      setRejectTarget(null);
      setRejectReason('');
      emitBadgesRefresh('admin_payment_intent_rejected');
      await loadPayments(true);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to reject payment intent.';
      setAppStatus('error', msg);
      notify('error', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmRefund = async () => {
    if (!refundTarget) return;
    const utrClean = refundUtr.trim();
    if (utrClean.length < 4) {
      setRefundTouched(true);
      return;
    }
    setBusyId(refundTarget.id);
    setAppStatus('saving', `Refunding ${refundTarget.intent_code}...`);
    try {
      const { error } = await supabase.rpc('refund_payment_intent', {
        p_intent_id: refundTarget.id,
        p_refund_utr: utrClean,
        p_notes: refundNotes.trim() || null,
      });
      if (error) throw new Error(error.message);
      setAppStatus('success', `Refunded ${refundTarget.intent_code}`);
      notify('success', `Refund recorded for ${refundTarget.intent_code} (ref ${utrClean}).`);
      setRefundTarget(null);
      setRefundUtr('');
      setRefundNotes('');
      emitBadgesRefresh('admin_payment_intent_refunded');
      await loadPayments(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to refund payment.';
      setAppStatus('error', msg);
      notify('error', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenProof = async (proofPath: string) => {
    try {
      const cleaned = proofPath.trim();
      if (!cleaned) {
        notify('info', 'No readable proof URL found for this path.');
        return;
      }
      if (/^https?:\/\//i.test(cleaned) || cleaned.startsWith('data:')) {
        setPreviewProofUrl(cleaned);
        return;
      }
      const { data: signedData } = await supabase.storage
        .from('payment-proofs')
        .createSignedUrl(cleaned.replace(/^\/+/, ''), 180);
      const resolved = signedData?.signedUrl || resolveRemoteMediaUrl(cleaned);
      if (resolved) {
        setPreviewProofUrl(resolved);
      } else {
        notify('info', 'No readable proof URL found for this path.');
      }
    } catch {
      notify('error', 'Unable to resolve signed proof screenshot URL.');
    }
  };

  return (
    <section
      data-testid="admin-payment-verification-queue"
      aria-label="Payment Verification Queue"
      className="space-y-4"
    >
      {confirmDialog}

      {/* Header & KPI Strip */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4 shadow-2xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--ps-accent)]" />
              <h2 className="text-base font-extrabold text-[var(--ps-text)]">
                Payment Verification Queue (Subscriptions, Boosts &amp; Intents)
              </h2>
            </div>
            <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
              Inspect submitted 12-digit UPI UTR references and fulfill or reject payment intents atomically via Postgres{' '}
              <code className="font-mono">fulfill_payment_intent</code>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadPayments(true)}
            disabled={isLoading || isRefreshing}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
            />
            <span>Refresh Queue</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/8 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
              <Clock className="h-3.5 w-3.5" />
              <span>Pending Review</span>
            </div>
            <div className="mt-1 font-mono text-lg font-extrabold tabular-nums text-[var(--ps-text)]">
              {counts.pending}{' '}
              <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                (₹{counts.pendingSum.toLocaleString('en-IN')})
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/8 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Approved Total</span>
            </div>
            <div className="mt-1 font-mono text-lg font-extrabold tabular-nums text-[var(--ps-text)]">
              {counts.succeeded}{' '}
              <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                (₹{counts.succeededSum.toLocaleString('en-IN')})
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-rose-500/25 bg-rose-500/8 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-rose-700 dark:text-rose-300">
              <XCircle className="h-3.5 w-3.5" />
              <span>Rejected</span>
            </div>
            <div className="mt-1 font-mono text-lg font-extrabold tabular-nums text-[var(--ps-text)]">
              {counts.rejected}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--ps-text-muted)]">
              <Wallet className="h-3.5 w-3.5" />
              <span>Refunded / Loaded</span>
            </div>
            <div className="mt-1 font-mono text-lg font-extrabold tabular-nums text-[var(--ps-text)]">
              {counts.refunded} / {intents.length}
            </div>
          </div>
        </div>
      </div>

      {/* Filters */}
      <ScrollableTabRail
        ariaLabel="Payment intent status filters"
        testId="payment-queue-status-rail"
        activeId={statusFilter}
        onSelect={setStatusFilter}
        variant="subtle"
        items={[
          {
            id: 'pending_manual',
            label: 'Pending Review',
            badge: counts.pending > 0 ? counts.pending : undefined,
          },
          { id: 'succeeded', label: 'Approved', badge: counts.succeeded || undefined },
          { id: 'rejected', label: 'Rejected' },
          { id: 'refunded', label: 'Refunded' },
          { id: 'all', label: 'All Intents', badge: intents.length || undefined },
        ]}
      />

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search UTR, intent code, email, phone..."
            aria-label="Search payment intents"
            data-testid="payment-queue-search-input"
            className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-10 pr-3.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
          />
        </div>

        <CustomSelect
          label="Purpose Filter"
          hideLabel
          value={purposeFilter}
          onChange={setPurposeFilter}
          options={purposeOptions}
          testId="payment-queue-purpose-select"
        />

        <CustomSelect
          label="Hub Filter"
          hideLabel
          value={hubFilter}
          onChange={setHubFilter}
          options={hubOptions}
          testId="payment-queue-hub-select"
        />
      </div>

      {/* Queue List */}
      {isLoading ? (
        <div className="space-y-2.5">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="dd-shimmer h-28 w-full rounded-2xl border border-[var(--ps-border)]"
            />
          ))}
        </div>
      ) : filteredIntents.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center">
          <p className="text-sm font-bold text-[var(--ps-text)]">
            No payment intents in &ldquo;{statusFilter.replace('_', ' ')}&rdquo;
          </p>
          <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
            Switch status tabs or clear search filters to inspect other transactions.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredIntents.map((item) => {
            const pMeta = PURPOSE_META[item.purpose] || {
              label: item.purpose,
              cls: 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)]',
            };
            const sMeta = STATUS_META[item.status] || STATUS_META.pending_manual;
            const hubName = item.hub_id ? hubNameById.get(item.hub_id) : null;
            const isBusy = busyId === item.id;

            return (
              <div
                key={item.id}
                data-testid={`payment-intent-row-${item.id}`}
                data-utr={item.upi_utr_ref || ''}
                data-intent-code={item.intent_code}
                className="flex flex-col gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0 space-y-1.5 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-extrabold text-[var(--ps-text)]">
                      {item.intent_code}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${pMeta.cls}`}
                    >
                      {resolveIntentPurposeLabel(item, pMeta.label, intentPlanNames)}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${sMeta.badgeCls}`}
                    >
                      {sMeta.label}
                    </span>
                    {hubName && (
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                        {hubName}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                    <span className="font-mono font-extrabold text-[var(--ps-accent)]">
                      ₹{item.amount_inr.toLocaleString('en-IN')}
                    </span>
                    <span className="text-[var(--ps-text-muted)]">
                      UTR:{' '}
                      <strong className="font-mono text-[var(--ps-text)]">
                        {item.upi_utr_ref || 'Not submitted yet'}
                      </strong>
                    </span>
                    <span className="text-[var(--ps-text-muted)]">
                      Customer:{' '}
                      <strong className="text-[var(--ps-text)]">
                        {item.customer_name}
                      </strong>
                      {item.customer_email ? ` (${item.customer_email})` : ''}
                    </span>
                    {item.customer_phone && (
                      <span className="inline-flex items-center gap-1 text-[var(--ps-text-muted)]">
                        <Phone className="h-3 w-3" />
                        <span>{item.customer_phone}</span>
                      </span>
                    )}
                  </div>

                  <div className="text-[11px] text-[var(--ps-text-muted)]">
                    Created{' '}
                    {new Date(item.created_at).toLocaleString('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                    {item.refund_notes ? ` · Note: ${item.refund_notes}` : ''}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {item.payment_proof_path && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleOpenProof(String(item.payment_proof_path))
                      }
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      <span>View Proof</span>
                    </button>
                  )}

                  {item.status === 'pending_manual' && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        data-testid={`approve-payment-intent-${item.id}`}
                        onClick={() => void handleApproveIntent(item)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        <span>Approve &amp; Fulfill</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        data-testid={`reject-payment-intent-${item.id}`}
                        onClick={() => handleOpenRejectModal(item)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Reject</span>
                      </button>
                    </>
                  )}

                  {item.status === 'succeeded' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      data-testid={`refund-payment-intent-${item.id}`}
                      onClick={() => {
                        setRefundTarget(item);
                        setRefundUtr('');
                        setRefundNotes('');
                        setRefundTouched(false);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>Refund</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Reject Reason Modal (FormModal + useModalLock) */}
      <FormModal
        isOpen={Boolean(rejectTarget)}
        title={`Reject Payment ${rejectTarget?.intent_code || ''}`}
        subtitle={
          rejectTarget
            ? `Customer ${rejectTarget.customer_email || rejectTarget.customer_name} • UTR ${rejectTarget.upi_utr_ref || '—'}`
            : undefined
        }
        isDirty={rejectReason.trim().length > 0}
        isValid={rejectReason.trim().length >= 4}
        validationSummary={
          rejectTouched && rejectReason.trim().length < 4
            ? ['Provide at least 4 characters explaining why this UTR could not be verified.']
            : undefined
        }
        onSubmitAttempt={() => setRejectTouched(true)}
        submitLabel="Reject Payment"
        confirmSubmitVariant="danger"
        isSubmitting={Boolean(rejectTarget && busyId === rejectTarget.id)}
        onSubmit={handleConfirmReject}
        onClose={() => {
          setRejectTarget(null);
          setRejectReason('');
        }}
        successToastMessage={false}
      >
        <div className="space-y-2">
          <label
            htmlFor="reject-utr-reason-textarea"
            className="block text-xs font-bold text-[var(--ps-text)]"
          >
            Rejection Reason *
          </label>
          <textarea
            id="reject-utr-reason-textarea"
            rows={3}
            value={rejectReason}
            onChange={(e) => {
              setRejectReason(e.target.value);
              setRejectTouched(true);
            }}
            placeholder="e.g. UTR not found on bank statement or mismatched amount."
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
          />
          {rejectTouched && rejectReason.trim().length < 4 && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
              Enter a clear rejection reason (minimum 4 characters).
            </p>
          )}
        </div>
      </FormModal>

      {/* v40-Q2 (C8-02): Refund Modal */}
      <FormModal
        isOpen={Boolean(refundTarget)}
        title={`Refund Payment ${refundTarget?.intent_code || ''}`}
        subtitle={
          refundTarget
            ? `₹${Number(refundTarget.amount_inr || 0).toLocaleString('en-IN')} • ${refundTarget.customer_email || refundTarget.customer_name} • Paid UTR ${refundTarget.upi_utr_ref || '—'}`
            : undefined
        }
        isDirty={refundUtr.trim().length > 0 || refundNotes.trim().length > 0}
        isValid={refundUtr.trim().length >= 4}
        validationSummary={
          refundTouched && refundUtr.trim().length < 4
            ? ['Enter the UTR / reference of the refund you sent back to the customer.']
            : undefined
        }
        onSubmitAttempt={() => setRefundTouched(true)}
        submitLabel="Record Refund"
        confirmSubmitVariant="danger"
        isSubmitting={Boolean(refundTarget && busyId === refundTarget.id)}
        onSubmit={handleConfirmRefund}
        onClose={() => {
          setRefundTarget(null);
          setRefundUtr('');
          setRefundNotes('');
        }}
        successToastMessage={false}
      >
        <div className="space-y-3">
          <p className="text-xs text-[var(--ps-text-muted)]">
            Send the money back first (UPI / bank), then record its reference here. This marks the payment refunded and cancels the linked order or plan where supported.
          </p>
          <div className="space-y-1.5">
            <label htmlFor="refund-utr-input" className="block text-xs font-bold text-[var(--ps-text)]">
              Refund UTR / Reference *
            </label>
            <input
              id="refund-utr-input"
              data-testid="refund-utr-input"
              value={refundUtr}
              onChange={(e) => setRefundUtr(e.target.value)}
              onBlur={() => setRefundTouched(true)}
              placeholder="e.g. 412345678901"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
            />
            {refundTouched && refundUtr.trim().length < 4 && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                Refund reference must be at least 4 characters.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="refund-notes-textarea" className="block text-xs font-bold text-[var(--ps-text)]">
              Notes (optional)
            </label>
            <textarea
              id="refund-notes-textarea"
              rows={2}
              value={refundNotes}
              onChange={(e) => setRefundNotes(e.target.value)}
              placeholder="e.g. Order cancelled by store — out of stock."
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
            />
          </div>
        </div>
      </FormModal>

      {/* Proof Image Lightbox Modal */}
      {isHydrated &&
        previewProofUrl &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Payment Proof Preview"
            className="fixed inset-0 z-[105] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
            onClick={() => setPreviewProofUrl(null)}
          >
            <div
              className="relative max-h-[90dvh] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-bold text-[var(--ps-text)]">
                  Payment Proof Receipt
                </h3>
                <button
                  type="button"
                  onClick={() => setPreviewProofUrl(null)}
                  aria-label="Close proof modal"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewProofUrl}
                alt="Customer UPI payment proof"
                className="mx-auto max-h-[70dvh] rounded-xl object-contain"
              />
            </div>
          </div>,
          document.body
        )}
    </section>
  );
}
