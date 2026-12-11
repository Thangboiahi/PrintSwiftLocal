'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  FileCheck2,
  IndianRupee,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import { guardWrite } from '@/lib/supabase/write-guard';
import { isRealHubUuid, type ServiceHubRecord } from '@/lib/config/types';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useModalLock } from '@/hooks/useModalLock';
import { toast } from '@/components/ui/ToastProvider';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';

export type HubPaymentsSubTab = 'proofs' | 'settlements';

interface PaymentIntentRecord {
  id: string;
  intent_code: string;
  user_id: string;
  hub_id?: string | null;
  purpose: string;
  reference_id: string;
  amount_inr: number;
  base_amount_inr?: number | null;
  discount_inr?: number | null;
  convenience_fee_inr?: number | null;
  provider: string;
  upi_utr_ref?: string | null;
  proof_image_url?: string | null;
  status: string;
  created_at?: string | null;
  profile_name?: string | null;
  profile_phone?: string | null;
  profile_email?: string | null;
}

interface MerchantSettlementRecord {
  id: string;
  hub_id?: string | null;
  listing_id?: string | null;
  order_id?: string | null;
  gross_amount_inr: number;
  platform_fee_inr: number;
  net_payout_inr: number;
  settlement_status: string;
  payout_utr_ref?: string | null;
  settled_at?: string | null;
  created_at?: string | null;
  listing_title?: string | null;
}

export interface HubPaymentsPanelProps {
  selectedHub: ServiceHubRecord;
  canConfirmManualPayments: boolean;
  isSuperAdmin: boolean;
  initialSubTab?: HubPaymentsSubTab;
  onCountsChange?: (counts: { pendingProofsCount: number }) => void;
  onDataChanged?: () => void;
}

const STATUS_FILTER_OPTIONS: CustomSelectOption[] = [
  { value: 'all', label: 'All Statuses' },
  { value: 'pending', label: 'Pending Verification' },
  { value: 'verified', label: 'Verified & Fulfilled' },
  { value: 'rejected', label: 'Rejected / Cancelled' },
];

const SETTLEMENT_STATUS_OPTIONS: CustomSelectOption[] = [
  { value: 'all', label: 'All Settlement States' },
  { value: 'locked', label: 'Held (Order In Progress)' },
  { value: 'eligible', label: 'Ready for Payout' },
  { value: 'settled', label: 'Settled' },
];

function formatPurposePlainEnglish(purpose: string): string {
  const key = (purpose || '').toLowerCase();
  if (key.includes('subscription') || key.includes('plan')) {
    return 'Subscription';
  }
  if (key.includes('addon') || key.includes('add_on')) {
    return 'Add-On';
  }
  if (key.includes('pay_per') || key.includes('pass')) {
    return 'Pay-Per Pass';
  }
  if (key.includes('delivery') || key.includes('pick_n_drop') || key.includes('pnd')) {
    return 'Pick N Drop';
  }
  if (
    key.includes('booking') ||
    key.includes('vehicle') ||
    key.includes('stay') ||
    key.includes('venue')
  ) {
    return 'Booking';
  }
  if (key.includes('print')) {
    return 'Print Order';
  }
  if (key.includes('commerce') || key.includes('shop') || key.includes('food')) {
    return 'Shop & Food Order';
  }
  return purpose
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatProviderPlainEnglish(provider: string): string {
  const key = (provider || '').toLowerCase();
  if (key.includes('upi') || key.includes('manual')) {
    return 'Protected UPI';
  }
  if (key.includes('razorpay')) {
    return 'Instant Gateway';
  }
  if (key.includes('cash') || key.includes('cod')) {
    return 'Direct Collection';
  }
  return 'Protected UPI';
}

function formatIntentStatusBadge(status: string): {
  label: string;
  className: string;
} {
  const key = (status || '').toLowerCase();
  if (key === 'succeeded' || key === 'fulfilled' || key === 'paid' || key === 'verified') {
    return {
      label: 'Verified',
      className:
        'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    };
  }
  if (key === 'failed' || key === 'rejected' || key === 'cancelled') {
    return {
      label: 'Rejected',
      className:
        'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    };
  }
  return {
    label: 'Pending Verification',
    className:
      'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  };
}

function formatSettlementStatusBadge(status: string): {
  label: string;
  className: string;
} {
  const key = (status || '').toLowerCase();
  if (key === 'settled') {
    return {
      label: 'Settled',
      className:
        'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    };
  }
  if (key === 'eligible') {
    return {
      label: 'Ready for Payout',
      className:
        'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
    };
  }
  if (key === 'reversed') {
    return {
      label: 'Reversed',
      className:
        'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    };
  }
  return {
    label: 'Held',
    className:
      'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  };
}

export function HubPaymentsPanel({
  selectedHub,
  canConfirmManualPayments,
  isSuperAdmin,
  initialSubTab = 'proofs',
  onCountsChange,
  onDataChanged,
}: HubPaymentsPanelProps) {
  const [activeSubTab, setActiveSubTab] =
    useState<HubPaymentsSubTab>(initialSubTab);

  useEffect(() => {
    setActiveSubTab(initialSubTab);
  }, [initialSubTab]);

  const canApprovePayments = canConfirmManualPayments || isSuperAdmin;

  const [intents, setIntents] = useState<PaymentIntentRecord[]>([]);
  const [settlements, setSettlements] = useState<MerchantSettlementRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Filters
  const [proofSearch, setProofSearch] = useState('');
  const [proofStatusFilter, setProofStatusFilter] = useState('all');
  const [settlementSearch, setSettlementSearch] = useState('');
  const [settlementStatusFilter, setSettlementStatusFilter] = useState('all');

  // Proof Image Preview Modal
  const [previewIntent, setPreviewIntent] =
    useState<PaymentIntentRecord | null>(null);
  const [previewResolvedUrl, setPreviewResolvedUrl] = useState<string | null>(
    null
  );
  const [isResolvingProof, setIsResolvingProof] = useState(false);

  // Approve / Reject Confirmation & Modals
  const [confirmApproveIntent, setConfirmApproveIntent] =
    useState<PaymentIntentRecord | null>(null);
  const [rejectTargetIntent, setRejectTargetIntent] =
    useState<PaymentIntentRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyIntentId, setBusyIntentId] = useState<string | null>(null);

  useModalLock(Boolean(previewIntent || rejectTargetIntent));

  const loadPaymentsData = useCallback(async () => {
    const hubId = selectedHub.id;
    if (!hubId || !isRealHubUuid(hubId) || !isSupabaseConfigured()) return;

    setIsLoading(true);
    try {
      const [intentsRes, settlementsRes] = await Promise.all([
        Promise.resolve(
          supabase
            .from('payment_intents')
            .select(
              // v40q1 (C3-03): the live proof column is payment_proof_path (a private
              // payment-proofs bucket path, signed on demand via resolveRemoteMediaUrl).
              'id, intent_code, user_id, hub_id, purpose, reference_id, amount_inr, base_amount_inr, discount_inr, convenience_fee_inr, provider, upi_utr_ref, payment_proof_path, status, created_at'
            )
            .eq('hub_id', hubId)
            .order('created_at', { ascending: false })
            .limit(120)
        ).catch(() => ({ data: [] as Array<Record<string, unknown>>, error: null })),
        Promise.resolve(
          supabase
            .from('merchant_settlements')
            .select(
              'id, hub_id, listing_id, print_order_id, shop_order_id, restaurant_order_id, resource_booking_id, gross_amount_inr, platform_fee_inr, net_payable_inr, status, payout_reference, settled_at, created_at'
            )
            .eq('hub_id', hubId)
            .order('created_at', { ascending: false })
            .limit(120)
        ).catch(() => ({ data: [] })),
      ]);

      const rawIntents = Array.isArray(intentsRes?.data)
        ? (intentsRes.data as Array<Record<string, unknown>>)
        : [];
      const rawSettlements = Array.isArray(
        (settlementsRes as { data?: unknown[] })?.data
      )
        ? ((settlementsRes as { data: unknown[] }).data as Array<
            Record<string, unknown>
          >)
        : [];

      // Hydrate profiles for intents
      const userIds = Array.from(
        new Set(
          rawIntents
            .map((r) => (typeof r.user_id === 'string' ? r.user_id : ''))
            .filter(Boolean)
        )
      );
      const profileById = new Map<
        string,
        { full_name?: string | null; phone?: string | null; email?: string | null }
      >();

      if (userIds.length > 0) {
        const profilesRes = await Promise.resolve(
          supabase
            .from('profiles')
            .select('id, full_name, phone, email')
            .in('id', userIds)
        ).catch(() => ({ data: [] }));

        if (Array.isArray(profilesRes.data)) {
          for (const p of profilesRes.data as Array<{
            id: string;
            full_name?: string | null;
            phone?: string | null;
            email?: string | null;
          }>) {
            profileById.set(p.id, p);
          }
        }
      }

      // Hydrate listing titles for settlements
      const listingIds = Array.from(
        new Set(
          rawSettlements
            .map((s) =>
              typeof s.listing_id === 'string' ? s.listing_id : ''
            )
            .filter(Boolean)
        )
      );
      const listingTitleById = new Map<string, string>();
      if (listingIds.length > 0) {
        const listingsRes = await Promise.resolve(
          supabase.from('listings').select('id, title').in('id', listingIds)
        ).catch(() => ({ data: [] }));
        if (Array.isArray(listingsRes.data)) {
          for (const l of listingsRes.data as Array<{
            id: string;
            title?: string | null;
          }>) {
            listingTitleById.set(l.id, l.title || 'Local Partner Business');
          }
        }
      }

      const normalizedIntents: PaymentIntentRecord[] = rawIntents.map((r) => {
        const uid = typeof r.user_id === 'string' ? r.user_id : '';
        const prof = profileById.get(uid);
        return {
          id: String(r.id || ''),
          intent_code: String(r.intent_code || String(r.id || '').slice(0, 8)),
          user_id: uid,
          hub_id: typeof r.hub_id === 'string' ? r.hub_id : null,
          purpose: String(r.purpose || 'payment'),
          reference_id: String(r.reference_id || ''),
          amount_inr: Number(r.amount_inr || 0),
          base_amount_inr:
            r.base_amount_inr != null ? Number(r.base_amount_inr) : null,
          discount_inr: r.discount_inr != null ? Number(r.discount_inr) : null,
          convenience_fee_inr:
            r.convenience_fee_inr != null ? Number(r.convenience_fee_inr) : null,
          provider: String(r.provider || 'manual_upi'),
          upi_utr_ref:
            typeof r.upi_utr_ref === 'string' ? r.upi_utr_ref : null,
          proof_image_url:
            typeof r.payment_proof_path === 'string' && r.payment_proof_path
              ? r.payment_proof_path
              : null,
          status: String(r.status || 'pending_manual'),
          created_at:
            typeof r.created_at === 'string' ? r.created_at : null,
          profile_name: prof?.full_name || null,
          profile_phone: prof?.phone || null,
          profile_email: prof?.email || null,
        };
      });

      const normalizedSettlements: MerchantSettlementRecord[] =
        rawSettlements.map((s) => {
          const lid = typeof s.listing_id === 'string' ? s.listing_id : '';
          return {
            id: String(s.id || ''),
            hub_id: typeof s.hub_id === 'string' ? s.hub_id : null,
            listing_id: lid || null,
            order_id:
              [s.shop_order_id, s.restaurant_order_id, s.print_order_id, s.resource_booking_id].find(
                (v): v is string => typeof v === 'string'
              ) ?? null,
            gross_amount_inr: Number(s.gross_amount_inr || 0),
            platform_fee_inr: Number(s.platform_fee_inr || 0),
            net_payout_inr: Number(s.net_payable_inr || 0),
            settlement_status: String(s.status || 'locked'),
            payout_utr_ref:
              typeof s.payout_reference === 'string' ? s.payout_reference : null,
            settled_at:
              typeof s.settled_at === 'string' ? s.settled_at : null,
            created_at:
              typeof s.created_at === 'string' ? s.created_at : null,
            listing_title: lid
              ? listingTitleById.get(lid) || 'Local Partner Business'
              : 'Local Partner Business',
          };
        });

      setIntents(normalizedIntents);
      setSettlements(normalizedSettlements);

      const pendingProofsCount = normalizedIntents.filter(
        (pi) =>
          pi.status === 'pending_manual' || pi.status === 'awaiting_payment'
      ).length;
      onCountsChange?.({ pendingProofsCount });
    } finally {
      setIsLoading(false);
    }
  }, [selectedHub.id, onCountsChange]);

  useEffect(() => {
    void loadPaymentsData();
  }, [loadPaymentsData]);

  // v40-SIM1: new UPI proofs must surface without a manual refresh — reload on focus/visibility
  // and every 45s while the desk is visible.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadPaymentsData();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(onVisible, 45_000);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [loadPaymentsData]);

  // Filtered payment proofs
  const filteredIntents = useMemo(() => {
    const q = proofSearch.trim().toLowerCase();
    return intents.filter((pi) => {
      if (proofStatusFilter === 'pending') {
        if (
          pi.status !== 'pending_manual' &&
          pi.status !== 'awaiting_payment'
        ) {
          return false;
        }
      } else if (proofStatusFilter === 'verified') {
        if (
          pi.status !== 'succeeded' &&
          pi.status !== 'fulfilled' &&
          pi.status !== 'paid' &&
          pi.status !== 'verified'
        ) {
          return false;
        }
      } else if (proofStatusFilter === 'rejected') {
        if (
          pi.status !== 'failed' &&
          pi.status !== 'rejected' &&
          pi.status !== 'cancelled'
        ) {
          return false;
        }
      }

      if (!q) return true;
      return (
        pi.intent_code.toLowerCase().includes(q) ||
        (pi.upi_utr_ref || '').toLowerCase().includes(q) ||
        (pi.profile_name || '').toLowerCase().includes(q) ||
        (pi.profile_phone || '').toLowerCase().includes(q) ||
        formatPurposePlainEnglish(pi.purpose).toLowerCase().includes(q)
      );
    });
  }, [intents, proofSearch, proofStatusFilter]);

  // Filtered merchant settlements
  const filteredSettlements = useMemo(() => {
    const q = settlementSearch.trim().toLowerCase();
    return settlements.filter((s) => {
      if (
        settlementStatusFilter !== 'all' &&
        s.settlement_status !== settlementStatusFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        (s.listing_title || '').toLowerCase().includes(q) ||
        (s.order_id || '').toLowerCase().includes(q) ||
        (s.payout_utr_ref || '').toLowerCase().includes(q)
      );
    });
  }, [settlements, settlementSearch, settlementStatusFilter]);

  // Settlement KPI totals
  const settlementKpis = useMemo(() => {
    let heldTotal = 0;
    let readyTotal = 0;
    let settledTotal = 0;
    for (const s of settlements) {
      const amt = Number(s.net_payout_inr || 0);
      if (s.settlement_status === 'locked') {
        heldTotal += amt;
      } else if (s.settlement_status === 'eligible') {
        readyTotal += amt;
      } else if (s.settlement_status === 'settled') {
        settledTotal += amt;
      }
    }
    return { heldTotal, readyTotal, settledTotal };
  }, [settlements]);

  // Open In-App Proof Preview Modal
  const handleOpenProofPreview = async (intent: PaymentIntentRecord) => {
    setPreviewIntent(intent);
    setPreviewResolvedUrl(null);
    if (!intent.proof_image_url) return;

    setIsResolvingProof(true);
    try {
      const url = await resolveRemoteMediaUrl(intent.proof_image_url);
      setPreviewResolvedUrl(url || intent.proof_image_url);
    } catch {
      setPreviewResolvedUrl(intent.proof_image_url);
    } finally {
      setIsResolvingProof(false);
    }
  };

  // Approve & Confirm Payment Intent
  const handleApproveIntent = async (intent: PaymentIntentRecord) => {
    if (!canApprovePayments) {
      toast.error(
        `Delegated payment confirmation is disabled for ${selectedHub.name}.`
      );
      return;
    }

    setBusyIntentId(intent.id);
    try {
      if (isSupabaseConfigured()) {
        const { error: rpcError } = await supabase.rpc(
          'fulfill_payment_intent',
          {
            p_intent_id: intent.id,
            p_provider_payment_id: intent.upi_utr_ref || null,
          }
        );
        if (rpcError) throw new Error(rpcError.message);
      }

      setIntents((prev) => {
        const next = prev.map((item) =>
          item.id === intent.id ? { ...item, status: 'succeeded' } : item
        );
        onCountsChange?.({
          pendingProofsCount: next.filter(
            (p) =>
              p.status === 'pending_manual' || p.status === 'awaiting_payment'
          ).length,
        });
        return next;
      });

      setConfirmApproveIntent(null);
      emitBadgesRefresh();
      onDataChanged?.();
      toast.success(
        `Approved & confirmed payment ${intent.intent_code} (₹${intent.amount_inr.toLocaleString(
          'en-IN'
        )}) in ${selectedHub.name}.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to approve payment proof.'
      );
    } finally {
      setBusyIntentId(null);
    }
  };

  // Reject Payment Intent with Reason
  const handleRejectIntent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTargetIntent || !canApprovePayments) return;
    const cleanReason = rejectReason.trim();
    if (!cleanReason) {
      toast.error('Please enter a short reason before rejecting.');
      return;
    }

    setBusyIntentId(rejectTargetIntent.id);
    try {
      if (isSupabaseConfigured()) {
        const { error } = await guardWrite(
          supabase
            .from('payment_intents')
            .update({
              status: 'failed',
              updated_at: new Date().toISOString(),
            })
            .eq('id', rejectTargetIntent.id)
            .eq('hub_id', selectedHub.id)
            .select(),
          'Payment intents'
        );
        if (error) throw new Error(error.message);

        if (rejectTargetIntent.user_id) {
          await supabase
            .from('notifications')
            .insert({
              user_id: rejectTargetIntent.user_id,
              title: `Payment Verification Update (${selectedHub.name})`,
              message: `Your payment proof for ${rejectTargetIntent.intent_code} could not be verified: ${cleanReason}`,
              type: 'payment_alert',
              is_read: false,
            })
            .then(() => null, () => null);
        }
      }

      const targetId = rejectTargetIntent.id;
      const targetCode = rejectTargetIntent.intent_code;
      setIntents((prev) => {
        const next = prev.map((item) =>
          item.id === targetId ? { ...item, status: 'failed' } : item
        );
        onCountsChange?.({
          pendingProofsCount: next.filter(
            (p) =>
              p.status === 'pending_manual' || p.status === 'awaiting_payment'
          ).length,
        });
        return next;
      });

      setRejectTargetIntent(null);
      setRejectReason('');
      emitBadgesRefresh();
      onDataChanged?.();
      toast.info(`Rejected payment proof ${targetCode} and notified customer.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to reject payment proof.'
      );
    } finally {
      setBusyIntentId(null);
    }
  };

  const pendingProofsTotal = useMemo(
    () =>
      intents.filter(
        (pi) =>
          pi.status === 'pending_manual' || pi.status === 'awaiting_payment'
      ).length,
    [intents]
  );

  return (
    <div
      data-testid="hub-manager-panel-payments"
      className="space-y-4 text-[var(--ps-text)]"
    >
      {/* Top Payment Authority Banner */}
      {canApprovePayments ? (
        <div
          data-testid="hub-payment-authority-enabled"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs font-medium text-emerald-900 dark:text-emerald-200"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>
              <strong>
                Delegated Payment Approval Enabled for {selectedHub.name}
              </strong>{' '}
              — You may verify pending Manual UPI proofs below.
            </span>
          </div>
          <span className="inline-flex items-center rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
            Approval Active
          </span>
        </div>
      ) : (
        <div
          data-testid="hub-payment-authority-readonly"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs font-medium text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>Read-Only Financial View</strong> — Manual UPI
              confirmations and central payouts are managed by Superadmin for{' '}
              {selectedHub.name}.
            </span>
          </div>
          <span className="inline-flex items-center rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
            View Only
          </span>
        </div>
      )}

      {/* Clean 2-Pill Switcher + Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="hub-payments-subtab-proofs"
            onClick={() => setActiveSubTab('proofs')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors cursor-pointer ${
              activeSubTab === 'proofs'
                ? 'border-transparent bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-2xs'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <CreditCard className="h-3.5 w-3.5" />
            <span>Payment Proofs &amp; History</span>
            {pendingProofsTotal > 0 && (
              <span
                className={`ml-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-md px-1 text-[10px] font-extrabold ${
                  activeSubTab === 'proofs'
                    ? 'bg-white/20 text-[var(--btn-primary-fg)]'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {pendingProofsTotal}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="hub-payments-subtab-settlements"
            onClick={() => setActiveSubTab('settlements')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors cursor-pointer ${
              activeSubTab === 'settlements'
                ? 'border-transparent bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-2xs'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <Store className="h-3.5 w-3.5" />
            <span>Merchant Settlements (Read-Only)</span>
            <span className="ml-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-md bg-[var(--ps-surface-alt)] px-1 text-[10px] font-bold text-[var(--ps-text-muted)]">
              {settlements.length}
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadPaymentsData()}
          disabled={isLoading}
          data-testid="hub-payments-refresh-btn"
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
          />
          <span>Refresh</span>
        </button>
      </div>

      {/* =====================================================================
          PILL 1: PAYMENT PROOFS & HISTORY
          ===================================================================== */}
      {activeSubTab === 'proofs' && (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
          {/* Search & Status Filter Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
              <input
                type="text"
                value={proofSearch}
                onChange={(e) => setProofSearch(e.target.value)}
                placeholder="Search payment reference, customer name, phone, or purpose..."
                data-testid="hub-payment-proofs-search"
                className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
            </div>

            <CustomSelectModal
              options={STATUS_FILTER_OPTIONS}
              value={proofStatusFilter}
              onChange={setProofStatusFilter}
              placeholder="Filter Status"
              testId="hub-payment-status-filter"
              className="[&>button]:min-h-[36px] [&>button]:h-9 [&>button]:py-1.5"
            />
          </div>

          {isLoading ? (
            <div className="space-y-2 py-2">
              <div className="dd-shimmer h-16 w-full rounded-xl border border-[var(--ps-border)]" />
              <div className="dd-shimmer h-16 w-full rounded-xl border border-[var(--ps-border)]" />
            </div>
          ) : filteredIntents.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--ps-border)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
              No payment records match your filter for {selectedHub.name}.
            </div>
          ) : (
            <div className="divide-y divide-[var(--ps-border)] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
              {filteredIntents.map((pi) => {
                const badge = formatIntentStatusBadge(pi.status);
                const isPending =
                  pi.status === 'pending_manual' ||
                  pi.status === 'awaiting_payment';
                const isBusy = busyIntentId === pi.id;

                return (
                  <div
                    key={pi.id}
                    data-testid={`hub-payment-intent-row-${pi.id}`}
                    className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3.5"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-extrabold font-mono text-[var(--ps-text)]">
                          {pi.intent_code}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        <span className="inline-flex items-center rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                          {formatPurposePlainEnglish(pi.purpose)}
                        </span>
                        <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                          {formatProviderPlainEnglish(pi.provider)}
                        </span>
                        <span className="text-xs font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                          ₹{Number(pi.amount_inr || 0).toLocaleString('en-IN')}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--ps-text-muted)]">
                        {pi.profile_name && (
                          <span className="inline-flex items-center gap-1 font-medium text-[var(--ps-text)]">
                            <User className="h-3 w-3 text-[var(--ps-text-muted)]" />
                            {pi.profile_name}
                            {pi.profile_phone ? ` (${pi.profile_phone})` : ''}
                          </span>
                        )}
                        <span>
                          <strong>Payment Reference:</strong>{' '}
                          <span className="font-mono text-[var(--ps-text)]">
                            {pi.upi_utr_ref || 'Not submitted'}
                          </span>
                        </span>
                        {pi.created_at && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {new Date(pi.created_at).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleOpenProofPreview(pi)}
                        data-testid={`hub-payment-view-proof-${pi.id}`}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Inspect Proof</span>
                      </button>

                      {canApprovePayments && isPending && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmApproveIntent(pi)}
                            data-testid={`hub-payment-approve-${pi.id}`}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            <span>Approve &amp; Confirm</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectTargetIntent(pi);
                              setRejectReason('');
                            }}
                            data-testid={`hub-payment-reject-${pi.id}`}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer disabled:opacity-50"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>Reject</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          PILL 2: MERCHANT SETTLEMENTS (READ-ONLY)
          ===================================================================== */}
      {activeSubTab === 'settlements' && (
        <div className="space-y-3">
          {/* KPI Summary Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                  Held (Order Active)
                </span>
                <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </div>
              <p className="mt-1 text-lg font-extrabold text-[var(--ps-text)] tabular-nums">
                ₹{settlementKpis.heldTotal.toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Protected until order delivery or service completion
              </p>
            </div>

            <div className="rounded-2xl border border-blue-500/30 bg-blue-500/5 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-800 dark:text-blue-300">
                  Ready for Payout
                </span>
                <IndianRupee className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              </div>
              <p className="mt-1 text-lg font-extrabold text-[var(--ps-text)] tabular-nums">
                ₹{settlementKpis.readyTotal.toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Queued for central Superadmin disbursement
              </p>
            </div>

            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                  Settled to Partners
                </span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <p className="mt-1 text-lg font-extrabold text-[var(--ps-text)] tabular-nums">
                ₹{settlementKpis.settledTotal.toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Disbursed to verified {selectedHub.name} businesses
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="relative sm:col-span-2">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                <input
                  type="text"
                  value={settlementSearch}
                  onChange={(e) => setSettlementSearch(e.target.value)}
                  placeholder="Search merchant business name, order ID, or payout reference..."
                  className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
              </div>

              <CustomSelectModal
                options={SETTLEMENT_STATUS_OPTIONS}
                value={settlementStatusFilter}
                onChange={setSettlementStatusFilter}
                placeholder="Filter Settlement State"
                testId="hub-settlements-status-filter"
                className="[&>button]:min-h-[36px] [&>button]:h-9 [&>button]:py-1.5"
              />
            </div>

            {filteredSettlements.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--ps-border)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
                No merchant settlements recorded for {selectedHub.name} yet.
              </div>
            ) : (
              <div className="divide-y divide-[var(--ps-border)] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
                {filteredSettlements.map((s) => {
                  const badge = formatSettlementStatusBadge(
                    s.settlement_status
                  );
                  return (
                    <div
                      key={s.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3.5"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-[var(--ps-text)] truncate">
                            {s.listing_title || 'Local Partner Business'}
                          </span>
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          {s.order_id && (
                            <span className="text-[11px] font-mono text-[var(--ps-text-muted)]">
                              Order #{s.order_id.slice(0, 8)}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Gross: ₹
                          {Number(s.gross_amount_inr || 0).toLocaleString(
                            'en-IN'
                          )}{' '}
                          · Platform Fee: ₹
                          {Number(s.platform_fee_inr || 0).toLocaleString(
                            'en-IN'
                          )}
                          {s.payout_utr_ref
                            ? ` · Payout Reference: ${s.payout_utr_ref}`
                            : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <div className="text-xs font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                            Net ₹
                            {Number(s.net_payout_inr || 0).toLocaleString(
                              'en-IN'
                            )}
                          </div>
                          {s.settled_at ? (
                            <div className="text-[10px] text-[var(--ps-text-muted)]">
                              Settled{' '}
                              {new Date(s.settled_at).toLocaleDateString(
                                'en-IN',
                                {
                                  day: '2-digit',
                                  month: 'short',
                                }
                              )}
                            </div>
                          ) : (
                            <div className="text-[10px] text-[var(--ps-text-muted)]">
                              Read-only status
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          IN-APP PAYMENT PROOF PREVIEW MODAL
          ===================================================================== */}
      {previewIntent &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[94] flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hub-payment-proof-modal-title"
          >
            <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overscroll-contain">
              <div className="flex items-center justify-between border-b border-[var(--ps-border)] px-4 py-3">
                <div className="flex items-center gap-2 min-w-0">
                  <FileCheck2 className="h-4 w-4 shrink-0 text-theme-primary" />
                  <h3
                    id="hub-payment-proof-modal-title"
                    className="text-sm font-bold text-[var(--ps-text)] truncate"
                  >
                    Payment Proof · {previewIntent.intent_code}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewIntent(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3 overscroll-contain">
                <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                      Amount
                    </span>
                    <p className="font-extrabold text-emerald-600 dark:text-emerald-400">
                      ₹
                      {Number(previewIntent.amount_inr || 0).toLocaleString(
                        'en-IN'
                      )}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                      Purpose
                    </span>
                    <p className="font-bold text-[var(--ps-text)]">
                      {formatPurposePlainEnglish(previewIntent.purpose)}
                    </p>
                  </div>
                  <div className="col-span-2">
                    <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                      Submitted Payment Reference (12-Digit UPI Reference)
                    </span>
                    <p className="font-mono font-bold text-[var(--ps-text)]">
                      {previewIntent.upi_utr_ref ||
                        'No reference string submitted'}
                    </p>
                  </div>
                  {previewIntent.profile_name && (
                    <div className="col-span-2">
                      <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                        Customer
                      </span>
                      <p className="font-semibold text-[var(--ps-text)]">
                        {previewIntent.profile_name}
                        {previewIntent.profile_phone
                          ? ` · ${previewIntent.profile_phone}`
                          : ''}
                      </p>
                    </div>
                  )}
                </div>

                {isResolvingProof ? (
                  <div className="flex h-52 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
                    <Loader2 className="h-5 w-5 animate-spin text-[var(--ps-text-muted)]" />
                  </div>
                ) : previewResolvedUrl ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[var(--ps-text-muted)]">
                      <span>Uploaded Receipt Screenshot</span>
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                        Private · In-App View
                      </span>
                    </div>
                    <div className="overflow-hidden rounded-xl border border-[var(--ps-border)] bg-black/5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={previewResolvedUrl}
                        alt={`Payment proof for ${previewIntent.intent_code}`}
                        className="max-h-[360px] w-full object-contain"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-[var(--ps-border)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
                    No receipt image attachment was uploaded for this payment.
                    Verify using the 12-digit Payment Reference above.
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[var(--ps-border)] px-4 py-3">
                {canApprovePayments &&
                  (previewIntent.status === 'pending_manual' ||
                    previewIntent.status === 'awaiting_payment') && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = previewIntent;
                        setPreviewIntent(null);
                        setConfirmApproveIntent(target);
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Approve &amp; Confirm</span>
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => setPreviewIntent(null)}
                  className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* =====================================================================
          APPROVE PAYMENT CONFIRM DIALOG
          ===================================================================== */}
      <ConfirmDialog
        isOpen={Boolean(confirmApproveIntent)}
        title="Confirm & Fulfill Payment Proof"
        description={
          confirmApproveIntent
            ? `Verify payment ${confirmApproveIntent.intent_code} of ₹${Number(
                confirmApproveIntent.amount_inr || 0
              ).toLocaleString('en-IN')} (${formatPurposePlainEnglish(
                confirmApproveIntent.purpose
              )}, Reference: ${
                confirmApproveIntent.upi_utr_ref || 'Manual'
              })? This will immediately unlock the customer's order or pass in ${
                selectedHub.name
              }.`
            : ''
        }
        confirmLabel="Approve & Confirm"
        variant="info"
        loading={Boolean(
          confirmApproveIntent && busyIntentId === confirmApproveIntent.id
        )}
        onCancel={() => setConfirmApproveIntent(null)}
        onConfirm={() => {
          if (confirmApproveIntent) {
            void handleApproveIntent(confirmApproveIntent);
          }
        }}
      />

      {/* =====================================================================
          REJECT PAYMENT REASON MODAL
          ===================================================================== */}
      {rejectTargetIntent &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hub-reject-payment-title"
          >
            <form
              onSubmit={(e) => void handleRejectIntent(e)}
              className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overscroll-contain"
            >
              <div className="flex items-center justify-between border-b border-[var(--ps-border)] px-4 py-3">
                <h3
                  id="hub-reject-payment-title"
                  className="text-sm font-bold text-[var(--ps-text)]"
                >
                  Reject Payment Proof · {rejectTargetIntent.intent_code}
                </h3>
                <button
                  type="button"
                  onClick={() => setRejectTargetIntent(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="p-4 space-y-3">
                <p className="text-xs text-[var(--ps-text-muted)]">
                  Provide a clear reason so the customer knows why their payment
                  reference ({rejectTargetIntent.upi_utr_ref || 'unlisted'})
                  could not be verified.
                </p>
                <textarea
                  rows={3}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g., Reference number does not match our bank statement or amount mismatch..."
                  required
                  className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[var(--ps-border)] px-4 py-3">
                <button
                  type="button"
                  onClick={() => setRejectTargetIntent(null)}
                  className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyIntentId === rejectTargetIntent.id}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-bold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-50"
                >
                  {busyIntentId === rejectTargetIntent.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  <span>Confirm Reject</span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </div>
  );
}
