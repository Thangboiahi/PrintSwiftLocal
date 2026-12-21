'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Edit3,
  KeyRound,
  Loader2,
  Lock,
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
import {
  CANONICAL_PAYMENT_POLICY_CATALOG,
  findCatalogItemByKey,
  summarizePaymentPolicyPlainEnglish,
} from '@/lib/payments/policy-catalog';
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

type PolicyGroupFilter = 'all' | 'feature' | 'listing_type' | 'protected_hold';

const POLICY_ICON_MAP: Record<string, string> = {
  pnd: 'truck',
  bulletin: 'megaphone',
  vehicles: 'car',
  vehicle_booking: 'car',
  bus_ticket: 'bus',
  print_order: 'printer',
  marketplace: 'shopping-bag',
  subscriptions: 'badge-percent',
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

  // Search & Filter pills
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<PolicyGroupFilter>('all');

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

  const existingKeysSet = useMemo(
    () => new Set(policies.map((p) => p.scope_key.toLowerCase())),
    [policies]
  );

  // Available canonical services/business types not yet present in `policies`
  const availableCatalogOptions = useMemo(() => {
    return CANONICAL_PAYMENT_POLICY_CATALOG.filter(
      (item) => !existingKeysSet.has(item.scope_key.toLowerCase())
    );
  }, [existingKeysSet]);

  const filteredPolicies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return policies.filter((row) => {
      if (groupFilter === 'feature' && row.scope_type !== 'feature') {
        return false;
      }
      if (groupFilter === 'listing_type' && row.scope_type !== 'listing_type') {
        return false;
      }
      if (groupFilter === 'protected_hold' && !row.escrow_required) {
        return false;
      }

      if (!q) return true;
      const cat = findCatalogItemByKey(row.scope_key);
      return (
        row.label.toLowerCase().includes(q) ||
        (cat?.description.toLowerCase().includes(q) ?? false) ||
        (cat?.group_label.toLowerCase().includes(q) ?? false)
      );
    });
  }, [policies, searchQuery, groupFilter]);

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

  const counts = useMemo(() => {
    const features = policies.filter((p) => p.scope_type === 'feature').length;
    const businessTypes = policies.filter(
      (p) => p.scope_type === 'listing_type'
    ).length;
    const protectedHold = policies.filter((p) => p.escrow_required).length;
    return {
      all: policies.length,
      features,
      businessTypes,
      protectedHold,
    };
  }, [policies]);

  const openEditModal = (row: PaymentFeaturePolicyRow) => {
    const nextDraft: PolicyDraft = {
      isNew: false,
      scope_key: row.scope_key,
      scope_type: row.scope_type,
      label: row.label,
      upi_enabled: row.upi_enabled,
      manual_enabled: row.manual_enabled,
      escrow_required: row.upi_enabled ? row.escrow_required : false,
      allow_listing_override: row.allow_listing_override,
    };
    setDraft(nextDraft);
    setOriginalSnapshot(JSON.stringify(nextDraft));
    setTouched({});
    setSubmitAttempted(false);
  };

  const openCreateModal = () => {
    const firstAvailable = availableCatalogOptions[0];
    const nextDraft: PolicyDraft = firstAvailable
      ? {
          isNew: true,
          scope_key: firstAvailable.scope_key,
          scope_type: firstAvailable.scope_type,
          label: firstAvailable.default_label,
          upi_enabled: firstAvailable.defaults.upi_enabled,
          manual_enabled: firstAvailable.defaults.manual_enabled,
          escrow_required: firstAvailable.defaults.escrow_required,
          allow_listing_override: firstAvailable.defaults.allow_listing_override,
        }
      : {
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

  const handleSelectCatalogService = (selectedKey: string) => {
    const item = findCatalogItemByKey(selectedKey);
    if (!item) return;
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            scope_key: item.scope_key,
            scope_type: item.scope_type,
            label: item.default_label,
            upi_enabled: item.defaults.upi_enabled,
            manual_enabled: item.defaults.manual_enabled,
            escrow_required: item.defaults.upi_enabled
              ? item.defaults.escrow_required
              : false,
            allow_listing_override: item.defaults.allow_listing_override,
          }
        : prev
    );
    setTouched((t) => ({ ...t, scope_key: true }));
  };

  const draftErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!draft) return errs;
    if (!draft.scope_key.trim()) {
      errs.scope_key = 'Please choose a service or business type.';
    } else if (
      draft.isNew &&
      existingKeysSet.has(draft.scope_key.trim().toLowerCase())
    ) {
      errs.scope_key =
        'A payment policy already exists for this service or business type.';
    }
    if (!draft.label.trim()) {
      errs.label = 'Display Name is required.';
    }
    return errs;
  }, [draft, existingKeysSet]);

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
        ? `Turn On Payments for "${row.label}"?`
        : `Turn Off All Payments for "${row.label}"?`,
      description: nextActive
        ? 'Restores both Online Payment and Cash / Direct payment options for customers immediately.'
        : 'Turns off both Online Payment and Cash / Direct payment for this category — customers will not be able to complete orders until at least one option is turned back on.',
      caution: !nextActive
        ? 'Platform-level payment rules apply to all businesses and subscriptions in this category.'
        : undefined,
      impactSummary: [
        `Category: ${row.label}`,
        nextActive
          ? 'Turns ON Online Payment and Cash / Direct Payment'
          : 'Turns OFF Online Payment and Cash / Direct Payment',
      ],
      confirmLabel: nextActive ? 'Turn On Payments' : 'Turn Off Payments',
      variant: nextActive ? 'info' : 'danger',
    });
    if (!ok) return;

    const nextPayload = nextActive
      ? { upi_enabled: true, manual_enabled: true }
      : { upi_enabled: false, manual_enabled: false, escrow_required: false };

    setSavingKey(`toggle:${row.scope_key}`);
    const prev = policies;
    setPolicies((curr) =>
      curr.map((p) =>
        p.scope_key === row.scope_key ? { ...p, ...nextPayload } : p
      )
    );

    if (!isSupabaseConfigured() || isUsingFallback) {
      setSavingKey(null);
      notify('info', `Updated "${row.label}" locally.`);
      return;
    }

    try {
      const { data: savedRow, error } = await guardWrite(
        supabase
          .from('payment_feature_policies')
          .update(nextPayload)
          .eq('scope_key', row.scope_key)
          .select('*')
          .single(),
        'Payment policies'
      );
      if (error || !savedRow) {
        throw new Error(error?.message || 'Could not update payment policy.');
      }
      setPolicies((curr) =>
        curr.map((p) =>
          p.scope_key === row.scope_key
            ? (savedRow as PaymentFeaturePolicyRow)
            : p
        )
      );
      notify(
        'success',
        `${nextActive ? 'Turned on' : 'Turned off'} payments for "${row.label}".`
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

    const cleanKey = draft.scope_key.trim().toLowerCase();
    const cleanLabel = draft.label.trim();
    const cleanProtectedHold = draft.upi_enabled ? draft.escrow_required : false;

    setSavingKey(`modal:${cleanKey}`);
    const payload: PaymentFeaturePolicyRow = {
      scope_key: cleanKey,
      scope_type: draft.scope_type,
      label: cleanLabel,
      upi_enabled: draft.upi_enabled,
      manual_enabled: draft.manual_enabled,
      escrow_required: cleanProtectedHold,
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
      notify('info', `Saved "${cleanLabel}" locally.`);
      return;
    }

    try {
      if (draft.isNew) {
        const { data: createdRow, error } = await guardWrite(
          supabase
            .from('payment_feature_policies')
            .insert(payload)
            .select('*')
            .single(),
          'Payment policies'
        );
        if (error || !createdRow) {
          throw new Error(error?.message || 'Could not create payment policy.');
        }
      } else {
        const { data: updatedRow, error } = await guardWrite(
          supabase
            .from('payment_feature_policies')
            .update({
              label: cleanLabel,
              scope_type: draft.scope_type,
              upi_enabled: draft.upi_enabled,
              manual_enabled: draft.manual_enabled,
              escrow_required: cleanProtectedHold,
              allow_listing_override: draft.allow_listing_override,
            })
            .eq('scope_key', cleanKey)
            .select('*')
            .single(),
          'Payment policies'
        );
        if (error || !updatedRow) {
          throw new Error(error?.message || 'Could not save payment policy.');
        }
      }

      setDraft(null);
      notify(
        'success',
        `${draft.isNew ? 'Added' : 'Saved'} payment policy for "${cleanLabel}".`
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
      title: 'Turn Off Online Payments Across All Services & Business Types?',
      description:
        'This emergency switch turns off Online Payment (UPI / Card) across every service and business type on the platform. All customer orders will use Cash or Direct Shop Payment until Online Payment is turned back on.',
      caution:
        'Use during payment gateway maintenance or outages. You can turn Online Payment back on for each service individually whenever ready.',
      impactSummary: [
        `Turns off Online Payment across ${enabledCount} active service${enabledCount === 1 ? '' : 's'} immediately`,
        'Applies across all business plans and store settings',
      ],
      confirmLabel: 'Turn Off Online Payments Everywhere',
      variant: 'danger',
    });
    if (!ok) return;

    setIsBulkDisablingUpi(true);
    const prevPolicies = policies;
    setPolicies((current) =>
      current.map((p) => ({
        ...p,
        upi_enabled: false,
        escrow_required: false,
      }))
    );

    try {
      if (isSupabaseConfigured() && !isUsingFallback) {
        const { error } = await guardWrite(
          supabase
            .from('payment_feature_policies')
            .update({ upi_enabled: false, escrow_required: false })
            .eq('upi_enabled', true)
            .select('scope_key'),
          'Turn off online payments globally'
        );
        if (error) throw new Error(error.message);
      }
      notify(
        'info',
        'Online payments turned off across all platform services and business types.'
      );
    } catch (err) {
      setPolicies(prevPolicies);
      notify(
        'error',
        err instanceof Error
          ? err.message
          : 'Failed to turn off online payments globally.'
      );
    } finally {
      setIsBulkDisablingUpi(false);
    }
  };

  const renderPolicyCard = (row: PaymentFeaturePolicyRow) => {
    const isActive = row.upi_enabled || row.manual_enabled;
    const isToggling = savingKey === `toggle:${row.scope_key}`;
    const catalogItem = findCatalogItemByKey(row.scope_key);
    const iconKey =
      catalogItem?.icon_name || POLICY_ICON_MAP[row.scope_key] || 'credit-card';
    const plainSummary = summarizePaymentPolicyPlainEnglish(row);

    return (
      <article
        key={row.scope_key}
        data-testid={`payment-policy-card-${row.scope_key}`}
        className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 transition hover:border-[var(--ps-accent)]/50"
      >
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                <DynamicLucideIcon name={iconKey} className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    {row.scope_type === 'feature'
                      ? 'Platform Service'
                      : 'Business Type'}
                  </span>
                </div>
                <h4 className="mt-0.5 truncate text-sm font-bold text-[var(--ps-text)]">
                  {row.label}
                </h4>
                {catalogItem?.description ? (
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)] line-clamp-1">
                    {catalogItem.description}
                  </p>
                ) : null}
              </div>
            </div>

            {/* Quick Active Toggle Switch */}
            <button
              type="button"
              role="switch"
              aria-checked={isActive}
              aria-label={`Toggle payments for ${row.label}`}
              disabled={isToggling}
              onClick={() => void handleQuickTogglePolicyActive(row)}
              className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-lg border px-2.5 text-[11px] font-bold transition cursor-pointer disabled:opacity-50 ${
                isActive
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {isToggling ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <span
                  className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                    isActive ? 'bg-emerald-600' : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3 w-3 rounded-full bg-white shadow transition-transform ${
                      isActive ? 'translate-x-3.5' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              )}
              <span className="hidden sm:inline">
                {isActive ? 'Active' : 'Off'}
              </span>
            </button>
          </div>

          {/* Crisp Plain-English Rule Chips */}
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <span
              className={`rounded-md border px-2 py-0.5 font-semibold ${
                row.upi_enabled
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
              }`}
            >
              Online UPI: {row.upi_enabled ? 'ON' : 'OFF'}
            </span>
            <span
              className={`rounded-md border px-2 py-0.5 font-semibold ${
                row.manual_enabled
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
              }`}
            >
              Cash / Direct: {row.manual_enabled ? 'ON' : 'OFF'}
            </span>
            <span
              className={`rounded-md border px-2 py-0.5 font-semibold ${
                row.escrow_required
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
              }`}
            >
              Protected Hold: {row.escrow_required ? 'ON' : 'OFF'}
            </span>
            <span
              className={`rounded-md border px-2 py-0.5 font-semibold ${
                row.allow_listing_override
                  ? 'border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
              }`}
            >
              Owner Choice: {row.allow_listing_override ? 'Allowed' : 'Fixed'}
            </span>
          </div>

          {/* Plain-English 1-Line Summary */}
          <p className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 py-1.5 text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
            {plainSummary}
          </p>
        </div>

        <div className="border-t border-[var(--ps-border)] pt-3">
          <button
            type="button"
            data-testid={`edit-payment-policy-${row.scope_key}`}
            onClick={() => openEditModal(row)}
            className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
          >
            <Edit3 className="h-3.5 w-3.5" />
            <span>Edit Payment Rules</span>
          </button>
        </div>
      </article>
    );
  };

  const selectedCatalogItem = draft
    ? findCatalogItemByKey(draft.scope_key)
    : undefined;

  return (
    <section
      data-testid="superadmin-payment-methods-matrix"
      className="space-y-4 pb-16"
    >
      {dialog}

      {/* Top Bar: Header, Search, Filter Pills & Actions */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
              <h2 className="text-sm font-bold text-[var(--ps-text)]">
                Payment Policies ({filteredPolicies.length})
              </h2>
            </div>
            <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
              Control how customers are allowed to pay across platform services
              and business types — Online UPI, Cash / Direct to Shop, Protected
              UPI Hold, and whether business owners can customize their store
              checkout.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="open-gateway-upi-drawer-btn"
              onClick={() => setGatewayDrawerOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <KeyRound className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Gateway &amp; UPI Keys</span>
            </button>
            <button
              type="button"
              onClick={() => void loadPolicies()}
              disabled={isLoading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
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
              disabled={availableCatalogOptions.length === 0}
              title={
                availableCatalogOptions.length === 0
                  ? 'All 14 platform services and business types already have a payment policy.'
                  : 'Add a payment policy for a service or business type'
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-90 disabled:opacity-45 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Policy</span>
            </button>
            <button
              type="button"
              data-testid="disable-upi-globally-btn"
              disabled={!anyUpiEnabled || isBulkDisablingUpi}
              onClick={() => void handleDisableUpiGlobally()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-500/20 disabled:opacity-45 dark:text-rose-300 cursor-pointer"
            >
              {isBulkDisablingUpi ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5" />
              )}
              <span>Turn Off Online Payments Everywhere</span>
            </button>
          </div>
        </div>

        {/* Search + Clean Filter Pills (All · Platform Services · Business Types · Protected Hold) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search service or business type…"
              aria-label="Search payment policies"
              className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-7 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
            {(
              [
                { id: 'all', label: `All (${counts.all})` },
                {
                  id: 'feature',
                  label: `Platform Services (${counts.features})`,
                },
                {
                  id: 'listing_type',
                  label: `Business Types (${counts.businessTypes})`,
                },
                {
                  id: 'protected_hold',
                  label: `Protected Hold (${counts.protectedHold})`,
                },
              ] as Array<{ id: PolicyGroupFilter; label: string }>
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setGroupFilter(pill.id)}
                className={`h-7 rounded-md px-2.5 text-xs font-semibold transition cursor-pointer ${
                  groupFilter === pill.id
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>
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
            Try clearing your search or switching the filter pill back to All.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {featurePolicies.length > 0 ? (
            <div className="space-y-2.5">
              <div className="px-1">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                  Platform Services ({featurePolicies.length})
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Pick N Drop deliveries, Vehicles, Inter-City Bus Tickets, Print
                  Hub, Marketplace, Community Bulletins, and Partner Plans.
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
                  Business Types ({listingTypePolicies.length})
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Every subcategory automatically follows its main Business
                  Type&apos;s payment rules.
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
          Changes take effect immediately across customer checkouts and are
          automatically recorded in the platform activity log.
        </span>
      </div>

      {/* Modal: Edit / Add Payment Policy */}
      <FormModal
        isOpen={Boolean(draft)}
        onClose={() => setDraft(null)}
        title={
          draft?.isNew
            ? 'Add Payment Policy'
            : `Edit Payment Policy — ${draft?.label || ''}`
        }
        subtitle="Control how customers are allowed to pay for this service or business type."
        isDirty={isDraftDirty}
        isValid={draftErrorList.length === 0}
        validationSummary={draftErrorList}
        onSubmitAttempt={() => setSubmitAttempted(true)}
        confirmSubmitTitle={
          draft?.isNew
            ? 'Add Payment Policy?'
            : `Save Payment Rules for "${draft?.label}"?`
        }
        confirmSubmitDescription={
          draft && !draft.upi_enabled && !draft.manual_enabled
            ? 'Warning: Both Online Payment and Cash / Direct Payment are turned off — customers will not be able to complete orders for this category until at least one payment option is enabled.'
            : draft
              ? summarizePaymentPolicyPlainEnglish({
                  upi_enabled: draft.upi_enabled,
                  manual_enabled: draft.manual_enabled,
                  escrow_required: draft.upi_enabled
                    ? draft.escrow_required
                    : false,
                  allow_listing_override: draft.allow_listing_override,
                })
              : ''
        }
        confirmSubmitVariant={
          draft && !draft.upi_enabled && !draft.manual_enabled
            ? 'danger'
            : 'info'
        }
        maxWidthClassName="max-w-lg"
        onSubmit={handleSaveDraftPolicy}
        isSubmitting={Boolean(
          draft && savingKey === `modal:${draft.scope_key.trim().toLowerCase()}`
        )}
        submitLabel={draft?.isNew ? 'Add Policy' : 'Save Policy'}
      >
        {draft ? (
          <div className="space-y-4">
            {/* Service / Business Type Selector (Add mode) OR Locked Badge (Edit mode) */}
            {draft.isNew ? (
              <div>
                <CustomSelectModal
                  label="Service or Business Type *"
                  value={draft.scope_key}
                  onChange={handleSelectCatalogService}
                  options={availableCatalogOptions.map((item) => ({
                    value: item.scope_key,
                    label: `${item.group_label}: ${item.default_label}`,
                  }))}
                  placeholder="Choose a platform service or business type"
                />
                {selectedCatalogItem ? (
                  <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                    {selectedCatalogItem.description}
                  </p>
                ) : null}
                {(touched.scope_key || submitAttempted) &&
                draftErrors.scope_key ? (
                  <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                    {draftErrors.scope_key}
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    {draft.scope_type === 'feature'
                      ? 'Platform Service'
                      : 'Business Type'}
                  </div>
                  <div className="truncate text-xs font-bold text-[var(--ps-text)]">
                    {selectedCatalogItem?.default_label || draft.label}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                  <Lock className="h-3 w-3" />
                  <span>Locked Category</span>
                </span>
              </div>
            )}

            {/* Display Name */}
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                Display Name *
              </label>
              <input
                type="text"
                value={draft.label}
                onChange={(e) => {
                  const nextLabel = e.target.value;
                  setDraft((prev) =>
                    prev ? { ...prev, label: nextLabel } : prev
                  );
                  setTouched((t) => ({ ...t, label: true }));
                }}
                onBlur={() => setTouched((t) => ({ ...t, label: true }))}
                placeholder="e.g. Print Hub & Document Printing"
                className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
              />
              {(touched.label || submitAttempted) && draftErrors.label ? (
                <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                  {draftErrors.label}
                </p>
              ) : null}
            </div>

            {/* 4 Plain-English Payment Option Toggles */}
            <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3">
              {/* 1. Online Payment (UPI / Card) */}
              <button
                type="button"
                role="switch"
                aria-checked={draft.upi_enabled}
                onClick={() =>
                  setDraft((prev) => {
                    if (!prev) return prev;
                    const nextUpi = !prev.upi_enabled;
                    return {
                      ...prev,
                      upi_enabled: nextUpi,
                      escrow_required: nextUpi ? prev.escrow_required : false,
                    };
                  })
                }
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5 text-left transition hover:border-[var(--ps-accent)]/60 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--ps-text)]">
                    Online Payment (UPI / Card)
                  </div>
                  <div className="text-[11px] text-[var(--ps-text-muted)]">
                    Let customers pay online through DD oodle when the business
                    plan allows it.
                  </div>
                </div>
                <span
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    draft.upi_enabled ? 'bg-emerald-600' : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                      draft.upi_enabled ? 'translate-x-4.5' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>

              {/* 2. Cash or Pay Shop Directly */}
              <button
                type="button"
                role="switch"
                aria-checked={draft.manual_enabled}
                onClick={() =>
                  setDraft((prev) =>
                    prev
                      ? { ...prev, manual_enabled: !prev.manual_enabled }
                      : prev
                  )
                }
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5 text-left transition hover:border-[var(--ps-accent)]/60 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--ps-text)]">
                    Cash or Pay Shop Directly
                  </div>
                  <div className="text-[11px] text-[var(--ps-text-muted)]">
                    Let customers pay cash on pickup/delivery or directly to the
                    business&apos;s own UPI.
                  </div>
                </div>
                <span
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    draft.manual_enabled
                      ? 'bg-emerald-600'
                      : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                      draft.manual_enabled
                        ? 'translate-x-4.5'
                        : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>

              {/* 3. Protected UPI Hold (Auto-disabled if Online Payment is OFF) */}
              <button
                type="button"
                role="switch"
                aria-checked={draft.upi_enabled && draft.escrow_required}
                disabled={!draft.upi_enabled}
                onClick={() =>
                  setDraft((prev) =>
                    prev && prev.upi_enabled
                      ? { ...prev, escrow_required: !prev.escrow_required }
                      : prev
                  )
                }
                className={`flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5 text-left transition ${
                  draft.upi_enabled
                    ? 'hover:border-[var(--ps-accent)]/60 cursor-pointer'
                    : 'opacity-50 cursor-not-allowed'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                    <span>Protected UPI Hold</span>
                    {!draft.upi_enabled ? (
                      <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                        Requires Online Payment
                      </span>
                    ) : null}
                  </div>
                  <div className="text-[11px] text-[var(--ps-text-muted)]">
                    Hold customer payments safely with DD oodle until handover
                    or OTP verification is completed.
                  </div>
                </div>
                <span
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    draft.upi_enabled && draft.escrow_required
                      ? 'bg-emerald-600'
                      : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                      draft.upi_enabled && draft.escrow_required
                        ? 'translate-x-4.5'
                        : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>

              {/* 4. Let Business Owners Choose */}
              <button
                type="button"
                role="switch"
                aria-checked={draft.allow_listing_override}
                onClick={() =>
                  setDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          allow_listing_override: !prev.allow_listing_override,
                        }
                      : prev
                  )
                }
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5 text-left transition hover:border-[var(--ps-accent)]/60 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--ps-text)]">
                    Let Business Owners Choose
                  </div>
                  <div className="text-[11px] text-[var(--ps-text-muted)]">
                    Allow each business owner to pick Online Only, Cash/Direct
                    Only, or Both in their store settings.
                  </div>
                </div>
                <span
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    draft.allow_listing_override
                      ? 'bg-emerald-600'
                      : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                      draft.allow_listing_override
                        ? 'translate-x-4.5'
                        : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>
            </div>

            {/* Validation Warning Guard if BOTH Online Payment and Cash/Direct are OFF */}
            {!draft.upi_enabled && !draft.manual_enabled ? (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Turn on at least one payment option so customers can complete
                  orders.
                </span>
              </div>
            ) : null}

            {/* Live Plain-English Summary Card (Bottom of Modal) */}
            <div className="rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)]/40 p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--ps-accent)]">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>How Checkout Will Work</span>
              </div>
              <p className="text-xs font-medium leading-relaxed text-[var(--ps-text)]">
                {summarizePaymentPolicyPlainEnglish({
                  upi_enabled: draft.upi_enabled,
                  manual_enabled: draft.manual_enabled,
                  escrow_required: draft.upi_enabled
                    ? draft.escrow_required
                    : false,
                  allow_listing_override: draft.allow_listing_override,
                })}
              </p>
            </div>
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
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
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
