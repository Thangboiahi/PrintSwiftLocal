'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  CreditCard,
  Edit3,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { FormModal } from '@/components/ui/FormModal';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { toast } from '@/components/ui/ToastProvider';
import { useModalLock } from '@/hooks/useModalLock';
import { DynamicLucideIcon } from '@/components/ui/DynamicLucideIcon';
import {
  DEFAULT_PAYMENT_POLICIES,
  type PaymentFeaturePolicyRow,
  type PaymentPolicyScopeType,
} from '@/lib/payments/resolver';
import { guardWrite } from '@/lib/supabase/write-guard';

const MasterControlConsole = dynamic(
  () =>
    import('@/components/workspaces/MasterControlConsole').then(
      (m) => m.MasterControlConsole
    ),
  {
    ssr: false,
    loading: () => (
      <div className="space-y-3 py-4">
        <div className="dd-shimmer h-24 w-full rounded-2xl border border-[var(--ps-border)]" />
        <div className="dd-shimmer h-56 w-full rounded-2xl border border-[var(--ps-border)]" />
      </div>
    ),
  }
);

export interface PaymentMethodsMatrixProps {
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
  serverVerifiedSuperAdmin?: boolean;
  initialOpenGatewayDrawer?: boolean;
}

type PolicyStatusFilter = 'all' | 'enabled' | 'disabled';
type PolicyModeFilter = 'all' | 'upi' | 'manual_only' | 'escrow';

const POLICY_ICON_MAP: Record<string, string> = {
  pnd: 'truck',
  bulletin: 'megaphone',
  vehicles: 'car',
  bus_ticket: 'bus',
  print_order: 'printer',
  marketplace: 'shopping-bag',
  general: 'store',
  print_digital: 'printer',
  booking_venue: 'calendar',
  shop_catalogue: 'shopping-cart',
  real_estate: 'landmark',
  restaurant_food: 'utensils',
  hotel_stay: 'bed',
  public_civic: 'building-2',
};

interface PolicyDraft {
  isNew: boolean;
  scope_key: string;
  scope_type: PaymentPolicyScopeType;
  label: string;
  upi_enabled: boolean;
  manual_enabled: boolean;
  escrow_required: boolean;
  allow_listing_override: boolean;
}

function slugifyScopeKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

function PaymentMatrixSkeleton() {
  return (
    <div
      className="grid grid-cols-1 gap-3 md:grid-cols-2"
      aria-busy="true"
      aria-label="Loading payment policies"
    >
      {[1, 2, 3, 4, 5, 6].map((idx) => (
        <div
          key={idx}
          className="dd-shimmer h-40 w-full rounded-2xl border border-[var(--ps-border)]"
        />
      ))}
    </div>
  );
}

export function PaymentMethodsMatrix({
  onNotice,
  serverVerifiedSuperAdmin = true,
  initialOpenGatewayDrawer = false,
}: PaymentMethodsMatrixProps) {
  const { confirm, dialog } = useConfirmDialogState();

  const [policies, setPolicies] = useState<PaymentFeaturePolicyRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isUsingFallback, setIsUsingFallback] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [isBulkDisablingUpi, setIsBulkDisablingUpi] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<PolicyStatusFilter>('all');
  const [modeFilter, setModeFilter] = useState<PolicyModeFilter>('all');

  // Edit / Create Policy Modal
  const [draft, setDraft] = useState<PolicyDraft | null>(null);
  const [originalSnapshot, setOriginalSnapshot] = useState<string>('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);

  // Gateway & UPI Keys Slide-Over Drawer
  const [gatewayDrawerOpen, setGatewayDrawerOpen] = useState(
    initialOpenGatewayDrawer
  );

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      if (onNotice) {
        onNotice({ type, text });
      } else if (type === 'success') {
        toast.success(text);
      } else if (type === 'error') {
        toast.error(text);
      } else {
        toast.info(text);
      }
    },
    [onNotice]
  );

  const closeGatewayDrawer = useCallback(() => {
    setGatewayDrawerOpen(false);
  }, []);

  useModalLock(gatewayDrawerOpen, closeGatewayDrawer);

  useEffect(() => {
    if (initialOpenGatewayDrawer) {
      queueMicrotask(() => setGatewayDrawerOpen(true));
    }
  }, [initialOpenGatewayDrawer]);

  const loadPolicies = useCallback(async () => {
    setIsLoading(true);
    setIsUsingFallback(false);
    if (!isSupabaseConfigured()) {
      setPolicies(DEFAULT_PAYMENT_POLICIES);
      setIsUsingFallback(true);
      setIsLoading(false);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('payment_feature_policies')
        .select(
          'scope_key, scope_type, label, upi_enabled, manual_enabled, escrow_required, allow_listing_override, updated_at'
        )
        .order('scope_type', { ascending: true })
        .order('label', { ascending: true });

      if (error || !Array.isArray(data) || data.length === 0) {
        setPolicies(DEFAULT_PAYMENT_POLICIES);
        setIsUsingFallback(true);
      } else {
        setPolicies(data as PaymentFeaturePolicyRow[]);
      }
    } catch {
      setPolicies(DEFAULT_PAYMENT_POLICIES);
      setIsUsingFallback(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadPolicies();
    });
  }, [loadPolicies]);

  const filteredPolicies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return policies.filter((row) => {
      const isPolicyEnabled = row.upi_enabled || row.manual_enabled;
      if (statusFilter === 'enabled' && !isPolicyEnabled) return false;
      if (statusFilter === 'disabled' && isPolicyEnabled) return false;

      if (modeFilter === 'upi' && !row.upi_enabled) return false;
      if (
        modeFilter === 'manual_only' &&
        (row.upi_enabled || !row.manual_enabled)
      ) {
        return false;
      }
      if (modeFilter === 'escrow' && !row.escrow_required) return false;

      if (!q) return true;
      return (
        row.label.toLowerCase().includes(q) ||
        row.scope_key.toLowerCase().includes(q) ||
        row.scope_type.toLowerCase().includes(q)
      );
    });
  }, [policies, searchQuery, statusFilter, modeFilter]);

  const featurePolicies = useMemo(
    () => filteredPolicies.filter((p) => p.scope_type === 'feature'),
    [filteredPolicies]
  );

  const listingTypePolicies = useMemo(
    () => filteredPolicies.filter((p) => p.scope_type === 'listing_type'),
    [filteredPolicies]
  );

  const anyUpiEnabled = useMemo(
    () => policies.some((p) => p.upi_enabled),
    [policies]
  );

  const openEditModal = (row: PaymentFeaturePolicyRow) => {
    const nextDraft: PolicyDraft = {
      isNew: false,
      scope_key: row.scope_key,
      scope_type: row.scope_type,
      label: row.label,
      upi_enabled: row.upi_enabled,
      manual_enabled: row.manual_enabled,
      escrow_required: row.escrow_required,
      allow_listing_override: row.allow_listing_override,
    };
    setDraft(nextDraft);
    setOriginalSnapshot(JSON.stringify(nextDraft));
    setTouched({});
    setSubmitAttempted(false);
  };

  const openCreateModal = () => {
    const nextDraft: PolicyDraft = {
      isNew: true,
      scope_key: '',
      scope_type: 'feature',
      label: '',
      upi_enabled: true,
      manual_enabled: true,
      escrow_required: false,
      allow_listing_override: true,
    };
    setDraft(nextDraft);
    setOriginalSnapshot(JSON.stringify(nextDraft));
    setTouched({});
    setSubmitAttempted(false);
  };

  const draftErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!draft) return errs;
    if (!draft.label.trim()) {
      errs.label = 'Policy display label is required.';
    }
    const cleanKey = slugifyScopeKey(draft.scope_key);
    if (!cleanKey) {
      errs.scope_key = 'Scope key is required (lowercase letters, numbers, underscores).';
    } else if (
      draft.isNew &&
      policies.some((p) => p.scope_key.toLowerCase() === cleanKey)
    ) {
      errs.scope_key = `A policy with scope key "${cleanKey}" already exists.`;
    }
    return errs;
  }, [draft, policies]);

  const draftErrorList = useMemo(
    () => Object.values(draftErrors),
    [draftErrors]
  );

  const isDraftDirty = useMemo(
    () => (draft ? JSON.stringify(draft) !== originalSnapshot : false),
    [draft, originalSnapshot]
  );

  // Quick Active switch on card (toggles checkout availability cleanly)
  const handleQuickTogglePolicyActive = async (
    row: PaymentFeaturePolicyRow
  ) => {
    const currentlyActive = row.upi_enabled || row.manual_enabled;
    const nextActive = !currentlyActive;

    const ok = await confirm({
      title: nextActive
        ? `Enable Checkout Payments for "${row.label}"?`
        : `Disable All Payments for "${row.label}"?`,
      description: nextActive
        ? 'Restores Manual & Online UPI checkout methods for this scope immediately.'
        : 'Turns OFF both System UPI and Manual settlement for this scope — customers will be blocked from checking out under this scope until re-enabled.',
      caution: !nextActive
        ? 'Layer 1 system policies override all subscription and listing payment settings.'
        : undefined,
      impactSummary: [
        `Scope: ${row.label} (${row.scope_key})`,
        nextActive
          ? 'Sets upi_enabled = true, manual_enabled = true'
          : 'Sets upi_enabled = false, manual_enabled = false',
        'Recorded in public.audit_logs',
      ],
      confirmLabel: nextActive ? 'Enable Scope Payments' : 'Disable Payments',
      variant: nextActive ? 'info' : 'danger',
    });
    if (!ok) return;

    const nextPayload = nextActive
      ? { upi_enabled: true, manual_enabled: true }
      : { upi_enabled: false, manual_enabled: false };

    setSavingKey(`toggle:${row.scope_key}`);
    const prev = policies;
    setPolicies((curr) =>
      curr.map((p) =>
        p.scope_key === row.scope_key ? { ...p, ...nextPayload } : p
      )
    );

    if (!isSupabaseConfigured() || isUsingFallback) {
      setSavingKey(null);
      notify(
        'info',
        `Updated "${row.label}" locally — apply v15b SQL migration to persist to Supabase.`
      );
      return;
    }

    try {
      const { error } = await guardWrite(
        supabase
          .from('payment_feature_policies')
          .update(nextPayload)
          .eq('scope_key', row.scope_key)
          .select('scope_key'),
        'Payment feature policies'
      );
      if (error) throw new Error(error.message);
      notify(
        'success',
        `${nextActive ? 'Enabled' : 'Disabled'} checkout payments for "${row.label}".`
      );
    } catch (err) {
      setPolicies(prev);
      notify(
        'error',
        err instanceof Error
          ? err.message
          : `Failed to update "${row.label}" payment policy.`
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveDraftPolicy = async () => {
    if (!draft) return;
    setSubmitAttempted(true);
    if (draftErrorList.length > 0) return;

    const cleanKey = slugifyScopeKey(draft.scope_key);
    const cleanLabel = draft.label.trim();

    setSavingKey(`modal:${cleanKey}`);
    const payload: PaymentFeaturePolicyRow = {
      scope_key: cleanKey,
      scope_type: draft.scope_type,
      label: cleanLabel,
      upi_enabled: draft.upi_enabled,
      manual_enabled: draft.manual_enabled,
      escrow_required: draft.escrow_required,
      allow_listing_override: draft.allow_listing_override,
    };

    if (!isSupabaseConfigured() || isUsingFallback) {
      setPolicies((curr) =>
        draft.isNew
          ? [...curr, payload]
          : curr.map((p) => (p.scope_key === cleanKey ? payload : p))
      );
      setDraft(null);
      setSavingKey(null);
      notify(
        'info',
        `Saved "${cleanLabel}" locally — apply v15b migration to persist.`
      );
      return;
    }

    try {
      if (draft.isNew) {
        const { error } = await guardWrite(
          supabase
            .from('payment_feature_policies')
            .insert(payload)
            .select('scope_key'),
          'Payment feature policies'
        );
        if (error) throw new Error(error.message);
      } else {
        const { error } = await guardWrite(
          supabase
            .from('payment_feature_policies')
            .update({
              label: cleanLabel,
              scope_type: draft.scope_type,
              upi_enabled: draft.upi_enabled,
              manual_enabled: draft.manual_enabled,
              escrow_required: draft.escrow_required,
              allow_listing_override: draft.allow_listing_override,
            })
            .eq('scope_key', cleanKey)
            .select('scope_key'),
          'Payment feature policies'
        );
        if (error) throw new Error(error.message);
      }

      setDraft(null);
      notify(
        'success',
        `${draft.isNew ? 'Created' : 'Updated'} payment policy "${cleanLabel}" (audited).`
      );
      await loadPolicies();
    } catch (err) {
      notify(
        'error',
        err instanceof Error
          ? err.message
          : `Failed to save payment policy "${cleanLabel}".`
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleDisableUpiGlobally = async () => {
    const enabledCount = policies.filter((p) => p.upi_enabled).length;
    const ok = await confirm({
      title: 'Disable UPI Globally Across All Features & Listing Types?',
      description:
        'This emergency kill-switch sets upi_enabled = false across every row in payment_feature_policies. All checkouts fall back to Manual payment until UPI is re-enabled.',
      caution:
        'Use during payment gateway outages or compliance incidents. Re-enable each vertical individually once service resumes.',
      impactSummary: [
        `Affects ${enabledCount} active UPI policy scope${enabledCount === 1 ? '' : 's'} immediately`,
        'Overrides all L2 Subscription and L3 Listing payment settings',
        'Recorded in public.audit_logs',
      ],
      confirmLabel: 'Disable UPI Everywhere',
      variant: 'danger',
    });
    if (!ok) return;

    setIsBulkDisablingUpi(true);
    const prevPolicies = policies;
    setPolicies((current) =>
      current.map((p) => ({ ...p, upi_enabled: false }))
    );

    try {
      if (isSupabaseConfigured() && !isUsingFallback) {
        const { error } = await guardWrite(
          supabase
            .from('payment_feature_policies')
            .update({ upi_enabled: false })
            .eq('upi_enabled', true)
            .select('scope_key'),
          'Disable UPI globally'
        );
        if (error) throw new Error(error.message);
      }
      notify(
        'info',
        'Global UPI kill-switch applied across all payment feature policies (logged to audit trail).'
      );
    } catch (err) {
      setPolicies(prevPolicies);
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to disable UPI globally.'
      );
    } finally {
      setIsBulkDisablingUpi(false);
    }
  };

  const renderPolicyCard = (row: PaymentFeaturePolicyRow) => {
    const isActive = row.upi_enabled || row.manual_enabled;
    const isToggling = savingKey === `toggle:${row.scope_key}`;
    const iconKey = POLICY_ICON_MAP[row.scope_key] || 'credit-card';

    return (
      <article
        key={row.scope_key}
        data-testid={`payment-policy-card-${row.scope_key}`}
        className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 transition hover:border-[var(--ps-accent)]/50"
      >
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                <DynamicLucideIcon name={iconKey} className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h4 className="truncate text-sm font-bold text-[var(--ps-text)]">
                  {row.label}
                </h4>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                  <code className="rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ps-text-muted)]">
                    {row.scope_key}
                  </code>
                  <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                    {row.scope_type === 'feature' ? 'Feature' : 'L1 Root'}
                  </span>
                </div>
              </div>
            </div>

            {/* Quick Active Toggle Switch */}
            <button
              type="button"
              role="switch"
              aria-checked={isActive}
              aria-label={`Toggle checkout payments for ${row.label}`}
              disabled={isToggling}
              onClick={() => void handleQuickTogglePolicyActive(row)}
              className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-xl border px-2.5 text-[11px] font-bold transition cursor-pointer disabled:opacity-50 ${
                isActive
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {isToggling ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <span
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                    isActive ? 'bg-emerald-600' : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                      isActive ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </span>
              )}
              <span className="hidden sm:inline">
                {isActive ? 'Active' : 'Off'}
              </span>
            </button>
          </div>

          {/* Compact Read-Only Rule Chips */}
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <span
              className={`rounded-lg border px-2 py-0.5 font-semibold ${
                row.upi_enabled
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
              }`}
            >
              Online UPI: {row.upi_enabled ? 'ON' : 'OFF'}
            </span>
            <span
              className={`rounded-lg border px-2 py-0.5 font-semibold ${
                row.manual_enabled
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
              }`}
            >
              Manual / Cash: {row.manual_enabled ? 'ON' : 'OFF'}
            </span>
            <span
              className={`rounded-lg border px-2 py-0.5 font-semibold ${
                row.escrow_required
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
              }`}
            >
              {row.escrow_required ? 'Escrow Required' : 'Direct Settlement'}
            </span>
            <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 font-semibold text-[var(--ps-text-muted)]">
              Listing Override: {row.allow_listing_override ? 'Allowed' : 'Locked'}
            </span>
          </div>
        </div>

        <div className="border-t border-[var(--ps-border)] pt-3">
          <button
            type="button"
            data-testid={`edit-payment-policy-${row.scope_key}`}
            onClick={() => openEditModal(row)}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
          >
            <Edit3 className="h-3.5 w-3.5" />
            <span>Edit Policy</span>
          </button>
        </div>
      </article>
    );
  };

  return (
    <section
      data-testid="superadmin-payment-methods-matrix"
      className="space-y-4 pb-16"
    >
      {dialog}

      {/* Top Bar: Header, Search, Filters & Actions */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
              <h2 className="text-sm font-bold text-[var(--ps-text)]">
                Payment Policies &amp; Checkout Cascade ({filteredPolicies.length})
              </h2>
            </div>
            <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
              Layer 1 (<code className="font-mono">payment_feature_policies</code>)
              → Layer 2 (Subscription) → Layer 3 (Listing Mode). Click{' '}
              <strong>Edit Policy</strong> to modify UPI, Manual, Escrow, or
              override rules.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="open-gateway-upi-drawer-btn"
              onClick={() => setGatewayDrawerOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <KeyRound className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Gateway &amp; UPI Keys</span>
            </button>
            <button
              type="button"
              onClick={() => void loadPolicies()}
              disabled={isLoading}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              data-testid="add-payment-policy-btn"
              onClick={openCreateModal}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-90 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Add Policy</span>
            </button>
            <button
              type="button"
              data-testid="disable-upi-globally-btn"
              disabled={!anyUpiEnabled || isBulkDisablingUpi}
              onClick={() => void handleDisableUpiGlobally()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 text-xs font-semibold text-rose-700 hover:bg-rose-500/20 disabled:opacity-45 dark:text-rose-300 cursor-pointer"
            >
              {isBulkDisablingUpi ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldAlert className="h-4 w-4" />
              )}
              <span>Disable UPI Globally</span>
            </button>
          </div>
        </div>

        {/* Search + Filter Dropdowns */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <div className="relative sm:col-span-6">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search feature or vertical policy…"
              aria-label="Search payment policies"
              className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
            />
          </div>
          <div className="sm:col-span-3">
            <CustomSelectModal
              label="Status"
              hideLabel
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as PolicyStatusFilter)}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'enabled', label: 'Enabled' },
                { value: 'disabled', label: 'Disabled' },
              ]}
              placeholder="Status"
            />
          </div>
          <div className="sm:col-span-3">
            <CustomSelectModal
              label="Mode"
              hideLabel
              value={modeFilter}
              onChange={(v) => setModeFilter(v as PolicyModeFilter)}
              options={[
                { value: 'all', label: 'All Modes' },
                { value: 'upi', label: 'UPI Enabled' },
                { value: 'manual_only', label: 'Manual Only' },
                { value: 'escrow', label: 'Escrow Required' },
              ]}
              placeholder="Settlement Mode"
            />
          </div>
        </div>

        {isUsingFallback ? (
          <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Showing default policy matrix. Apply{' '}
              <code className="font-mono">
                20261124_pass_v15b_subscriptions_and_payments.sql
              </code>{' '}
              to persist live changes in Supabase.
            </span>
          </div>
        ) : null}
      </div>

      {/* Preview-First Policy Card Grids */}
      {isLoading ? (
        <PaymentMatrixSkeleton />
      ) : filteredPolicies.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center">
          <p className="text-sm font-bold text-[var(--ps-text)]">
            No payment policies match your filter
          </p>
          <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
            Try clearing your search or switching Status / Mode back to All.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {featurePolicies.length > 0 ? (
            <div className="space-y-2.5">
              <div className="px-1">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                  Platform Features ({featurePolicies.length})
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Pick N Drop logistics, Vehicles, Bulletins, Print Orders, and
                  Marketplace services.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {featurePolicies.map(renderPolicyCard)}
              </div>
            </div>
          ) : null}

          {listingTypePolicies.length > 0 ? (
            <div className="space-y-2.5">
              <div className="px-1">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                  Listing Types — Fixed Level-1 Roots ({listingTypePolicies.length})
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  All Level-2 and Level-3 subcategories inherit their parent
                  L1 Root&apos;s payment, escrow, and listing-override rules.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {listingTypePolicies.map(renderPolicyCard)}
              </div>
            </div>
          ) : null}
        </div>
      )}

      <div className="flex items-center gap-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 text-[11px] text-[var(--ps-text-muted)]">
        <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
        <span>
          Every policy update is enforced by{' '}
          <code className="font-mono">super_admin</code> RLS and automatically
          logged to <code className="font-mono">public.audit_logs</code>.
        </span>
      </div>

      {/* Modal: Edit / Add Payment Policy */}
      <FormModal
        isOpen={Boolean(draft)}
        onClose={() => setDraft(null)}
        title={
          draft?.isNew
            ? 'Add Payment Feature Policy'
            : `Edit Policy — ${draft?.label || ''}`
        }
        subtitle="Configures Layer 1 system payment rules on public.payment_feature_policies."
        isDirty={isDraftDirty}
        isValid={draftErrorList.length === 0}
        validationSummary={draftErrorList}
        onSubmitAttempt={() => setSubmitAttempted(true)}
        confirmSubmitTitle={
          draft?.isNew
            ? 'Create Payment Feature Policy?'
            : `Save Policy for "${draft?.label}"?`
        }
        confirmSubmitDescription={
          draft && !draft.upi_enabled && !draft.manual_enabled
            ? 'Warning: Both Online UPI and Manual payments are OFF — checkouts under this scope will be blocked until at least one method is enabled.'
            : 'Updates apply immediately across the 3-tier checkout cascade and are recorded in audit_logs.'
        }
        confirmSubmitVariant={
          draft && !draft.upi_enabled && !draft.manual_enabled
            ? 'danger'
            : 'info'
        }
        maxWidthClassName="max-w-lg"
        onSubmit={handleSaveDraftPolicy}
        isSubmitting={Boolean(
          draft && savingKey === `modal:${slugifyScopeKey(draft.scope_key)}`
        )}
        submitLabel={draft?.isNew ? 'Create Policy' : 'Save Policy'}
      >
        {draft ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                  Display Label *
                </label>
                <input
                  type="text"
                  value={draft.label}
                  onChange={(e) => {
                    const nextLabel = e.target.value;
                    setDraft((prev) =>
                      prev
                        ? {
                            ...prev,
                            label: nextLabel,
                            scope_key:
                              prev.isNew && !touched.scope_key
                                ? slugifyScopeKey(nextLabel)
                                : prev.scope_key,
                          }
                        : prev
                    );
                    setTouched((t) => ({ ...t, label: true }));
                  }}
                  onBlur={() => setTouched((t) => ({ ...t, label: true }))}
                  placeholder="e.g. Print & Digital Orders"
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                />
                {(touched.label || submitAttempted) && draftErrors.label ? (
                  <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                    {draftErrors.label}
                  </p>
                ) : null}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                  Scope Key *
                </label>
                <input
                  type="text"
                  value={draft.scope_key}
                  disabled={!draft.isNew}
                  onChange={(e) => {
                    setDraft((prev) =>
                      prev
                        ? { ...prev, scope_key: slugifyScopeKey(e.target.value) }
                        : prev
                    );
                    setTouched((t) => ({ ...t, scope_key: true }));
                  }}
                  onBlur={() => setTouched((t) => ({ ...t, scope_key: true }))}
                  placeholder="e.g. print_order"
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] disabled:opacity-65 outline-none focus:border-[var(--ps-accent)]"
                />
                {(touched.scope_key || submitAttempted) &&
                draftErrors.scope_key ? (
                  <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                    {draftErrors.scope_key}
                  </p>
                ) : null}
              </div>
            </div>

            <CustomSelectModal
              label="Scope Type"
              value={draft.scope_type}
              onChange={(v) =>
                setDraft((prev) =>
                  prev
                    ? { ...prev, scope_type: v as PaymentPolicyScopeType }
                    : prev
                )
              }
              options={[
                { value: 'feature', label: 'Platform Feature' },
                { value: 'listing_type', label: 'Listing Type (L1 Root)' },
              ]}
              placeholder="Select scope type"
            />

            {/* Rule Switches */}
            <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5">
              {(
                [
                  {
                    field: 'upi_enabled',
                    title: 'Online System UPI',
                    desc: 'Allows online UPI / Razorpay checkout when owner subscription permits.',
                  },
                  {
                    field: 'manual_enabled',
                    title: 'Manual / Cash / Direct Settlement',
                    desc: 'Allows offline cash or direct manual UPI UTR checkout.',
                  },
                  {
                    field: 'escrow_required',
                    title: 'Escrow Protection Required',
                    desc: 'Holds customer funds in platform escrow until OTP / delivery completion.',
                  },
                  {
                    field: 'allow_listing_override',
                    title: 'Allow Per-Listing Payment Override',
                    desc: 'Lets listing owners choose manual / upi / both inside Layer 3 settings.',
                  },
                ] as const
              ).map((item) => {
                const checked = draft[item.field];
                return (
                  <button
                    key={item.field}
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    onClick={() =>
                      setDraft((prev) =>
                        prev ? { ...prev, [item.field]: !prev[item.field] } : prev
                      )
                    }
                    className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5 text-left transition hover:border-[var(--ps-accent)]/60 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[var(--ps-text)]">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-[var(--ps-text-muted)]">
                        {item.desc}
                      </div>
                    </div>
                    <span
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        checked ? 'bg-emerald-600' : 'bg-[var(--ps-border)]'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                          checked ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </span>
                  </button>
                );
              })}
            </div>

            {!draft.upi_enabled && !draft.manual_enabled ? (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Both Online UPI and Manual payments are OFF — checkout will be
                  blocked for this scope until at least one method is enabled.
                </span>
              </div>
            ) : null}
          </div>
        ) : null}
      </FormModal>

      {/* Slide-Over Drawer: Gateway & UPI Keys (PaymentsGatewayTab) */}
      <AnimatePresence>
        {gatewayDrawerOpen ? (
          <div
            className="fixed inset-0 z-[88] flex justify-end overscroll-none"
            role="dialog"
            aria-modal="true"
            aria-label="Payment Gateway and UPI Keys"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closeGatewayDrawer}
              onWheel={(e) => e.preventDefault()}
              className="fixed inset-0 bg-black/55 backdrop-blur-xs touch-none"
            />
            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 34 }}
              className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overscroll-contain"
            >
              <div className="flex items-start justify-between gap-3 border-b border-[var(--ps-border)] px-4 py-3.5 sm:px-5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                    <KeyRound className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-[var(--ps-text)]">
                      Payment Gateway &amp; UPI Keys
                    </h3>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Razorpay live/manual switch, platform UPI QR, commission &amp;
                      settlement settings.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeGatewayDrawer}
                  aria-label="Close gateway drawer"
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
                <MasterControlConsole
                  controlledSubTab="payments"
                  hideChrome={true}
                  serverVerifiedSuperAdmin={serverVerifiedSuperAdmin}
                  onNotice={onNotice}
                />
              </div>
            </motion.aside>
          </div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}
