'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Calculator,
  CheckCircle2,
  Clock,
  Edit3,
  IndianRupee,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { toast } from '@/components/ui/ToastProvider';
import { useModalLock } from '@/hooks/useModalLock';
import { ScrollableTabRail } from '@/components/workspaces/superadmin/ScrollableTabRail';
import { DynamicLucideIcon } from '@/components/ui/DynamicLucideIcon';
import {
  calculateClientPayPerQuote,
  DEFAULT_PAY_PER_CONFIGS,
  fetchAllPayPerPricingConfigs,
  formatAreaEquivalentHint,
  PAY_PER_AREA_UNIT_LABELS,
  PAY_PER_MODULE_LABELS,
  toDbAreaBands,
  toDbPriceBands,
  type PayPerAddon,
  type PayPerAreaBandSqft,
  type PayPerAreaUnit,
  type PayPerDurationSlab,
  type PayPerModuleKey,
  type PayPerOrderRow,
  type PayPerOrderStatus,
  type PayPerPriceBand,
  type PayPerPricingConfig,
} from '@/lib/monetization/pay-per';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { guardWrite } from '@/lib/supabase/write-guard';

const MODULE_ORDER: PayPerModuleKey[] = [
  'marketplace_item',
  'bulletin_post',
  'real_estate_sale',
  'real_estate_rent',
];

const MODULE_ICON_MAP: Record<PayPerModuleKey, string> = {
  marketplace_item: 'shopping-bag',
  bulletin_post: 'megaphone',
  real_estate_sale: 'landmark',
  real_estate_rent: 'home',
};

const MODULE_DESC_MAP: Record<PayPerModuleKey, string> = {
  marketplace_item:
    'Pay-per-item storefront visibility passes for products outside subscription publish quota.',
  bulletin_post:
    'Single-post paid passes and visibility boosts for local community announcements.',
  real_estate_sale:
    'Duration slabs plus Churachandpur property sale value & land/plot area (Sangam / Acre / sq.ft) bands.',
  real_estate_rent:
    'Duration slabs plus monthly rent tier & floor/plot area bands for lease listings.',
};

type StatusFilter = 'all' | 'enabled' | 'disabled';
type DrawerTab = 'rules' | 'simulator';

export interface PayPerMonetizationStudioProps {
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
  initialOpenOrdersDrawer?: boolean;
  onPendingOrdersCountChange?: (count: number) => void;
}

export function PayPerMonetizationStudio({
  onNotice,
  initialOpenOrdersDrawer = false,
  onPendingOrdersCountChange,
}: PayPerMonetizationStudioProps) {
  const [configs, setConfigs] = useState<
    Record<PayPerModuleKey, PayPerPricingConfig>
  >(() => ({
    marketplace_item: { ...DEFAULT_PAY_PER_CONFIGS.marketplace_item },
    bulletin_post: { ...DEFAULT_PAY_PER_CONFIGS.bulletin_post },
    real_estate_sale: { ...DEFAULT_PAY_PER_CONFIGS.real_estate_sale },
    real_estate_rent: { ...DEFAULT_PAY_PER_CONFIGS.real_estate_rent },
  }));
  const [isLoadingConfigs, setIsLoadingConfigs] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  // Top-bar filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  // Slide-over Config + Simulator Drawer state
  const [editingModuleKey, setEditingModuleKey] =
    useState<PayPerModuleKey | null>(null);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('rules');
  const [draftConfig, setDraftConfig] = useState<PayPerPricingConfig | null>(
    null
  );
  const [configTouched, setConfigTouched] = useState<Record<string, boolean>>(
    {}
  );
  const [configSubmitAttempted, setConfigSubmitAttempted] = useState(false);

  // Live Quote Simulator state (inside drawer)
  const [simDurationDays, setSimDurationDays] = useState<number>(30);
  const [simPriceInr, setSimPriceInr] = useState<string>('2500000');
  const [simAreaValue, setSimAreaValue] = useState<string>('0.5');
  const [simAreaUnit, setSimAreaUnit] = useState<PayPerAreaUnit>('sangam');
  const [simAddonIds, setSimAddonIds] = useState<string[]>([]);

  // Slide-over Orders Queue Drawer state
  const [ordersDrawerOpen, setOrdersDrawerOpen] = useState(
    initialOpenOrdersDrawer
  );
  const [orders, setOrders] = useState<PayPerOrderRow[]>([]);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [orderStatusFilter, setOrderStatusFilter] = useState<
    PayPerOrderStatus | 'all'
  >('pending_verification');
  const [isReviewingOrder, setIsReviewingOrder] = useState(false);

  // Reject Order Modal state
  const [rejectingOrder, setRejectingOrder] = useState<PayPerOrderRow | null>(
    null
  );
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectionTouched, setRejectionTouched] = useState(false);
  const [rejectionSubmitAttempted, setRejectionSubmitAttempted] =
    useState(false);

  const { confirm, dialog: confirmDialogNode } = useConfirmDialogState();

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

  const loadConfigs = useCallback(async () => {
    setIsLoadingConfigs(true);
    try {
      const loaded = await fetchAllPayPerPricingConfigs();
      setConfigs(loaded);
    } catch (err) {
      notify(
        'error',
        err instanceof Error
          ? err.message
          : 'Failed to load Pay-Per pricing configurations.'
      );
    } finally {
      setIsLoadingConfigs(false);
    }
  }, [notify]);

  const loadOrders = useCallback(async () => {
    setIsLoadingOrders(true);
    try {
      if (!isSupabaseConfigured()) {
        setOrders([]);
        return;
      }
      const { data, error } = await supabase
        .from('pay_per_orders')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);

      if (error) throw new Error(error.message);
      setOrders(Array.isArray(data) ? (data as PayPerOrderRow[]) : []);
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to load Pay-Per orders.'
      );
    } finally {
      setIsLoadingOrders(false);
    }
  }, [notify]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadConfigs();
      void loadOrders();
    });
  }, [loadConfigs, loadOrders]);

  useEffect(() => {
    if (initialOpenOrdersDrawer) {
      queueMicrotask(() => setOrdersDrawerOpen(true));
    }
  }, [initialOpenOrdersDrawer]);

  const pendingOrderCount = useMemo(
    () => orders.filter((o) => o.status === 'pending_verification').length,
    [orders]
  );

  useEffect(() => {
    onPendingOrdersCountChange?.(pendingOrderCount);
  }, [pendingOrderCount, onPendingOrdersCountChange]);

  const isDrawerDirty = useMemo(
    () => Object.keys(configTouched).length > 0,
    [configTouched]
  );

  const closeConfigDrawerImmediate = useCallback(() => {
    setEditingModuleKey(null);
    setDraftConfig(null);
    setConfigTouched({});
    setConfigSubmitAttempted(false);
  }, []);

  const requestCloseConfigDrawer = useCallback(() => {
    if (!isDrawerDirty) {
      closeConfigDrawerImmediate();
      return;
    }
    void (async () => {
      const discard = await confirm({
        title: 'Discard Unsaved Pay-Per Changes?',
        description:
          'You have unsaved edits to slabs, bands, caps, or add-ons. Leave without saving?',
        confirmLabel: 'Discard Changes',
        cancelLabel: 'Keep Editing',
        variant: 'warning',
      });
      if (discard) closeConfigDrawerImmediate();
    })();
  }, [isDrawerDirty, confirm, closeConfigDrawerImmediate]);

  const closeOrdersDrawer = useCallback(() => {
    setOrdersDrawerOpen(false);
  }, []);

  useModalLock(Boolean(editingModuleKey && draftConfig), requestCloseConfigDrawer);
  useModalLock(ordersDrawerOpen && !rejectingOrder, closeOrdersDrawer);

  // Filtered preview cards
  const visibleModules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return MODULE_ORDER.map((key) => configs[key]).filter((cfg) => {
      if (statusFilter === 'enabled' && !cfg.is_enabled) return false;
      if (statusFilter === 'disabled' && cfg.is_enabled) return false;
      if (!q) return true;
      const hay = [
        cfg.label,
        cfg.module_key,
        PAY_PER_MODULE_LABELS[cfg.module_key],
        MODULE_DESC_MAP[cfg.module_key],
        ...cfg.duration_slabs.map((s) => s.label),
        ...cfg.addons.map((a) => a.label),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [configs, searchQuery, statusFilter]);

  const openEditDrawer = (
    moduleKey: PayPerModuleKey,
    initialTab: DrawerTab = 'rules'
  ) => {
    const source = configs[moduleKey];
    setEditingModuleKey(moduleKey);
    setDrawerTab(initialTab);
    setDraftConfig({
      ...source,
      duration_slabs: source.duration_slabs.map((s) => ({ ...s })),
      addons: source.addons.map((a) => ({ ...a })),
      price_bands: source.price_bands.map((p) => ({ ...p })),
      area_bands_sqft: source.area_bands_sqft.map((a) => ({ ...a })),
    });
    setConfigTouched({});
    setConfigSubmitAttempted(false);
    setSimDurationDays(source.duration_slabs[0]?.days ?? 30);
    setSimPriceInr(moduleKey === 'real_estate_rent' ? '15000' : '2500000');
    setSimAreaValue('0.5');
    setSimAreaUnit('sangam');
    setSimAddonIds([]);
  };

  const draftValidationErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!draftConfig) return errs;
    if (!draftConfig.label.trim()) {
      errs.label = 'Module display label is required.';
    }
    if (draftConfig.duration_slabs.length === 0) {
      errs.duration_slabs = 'At least one duration slab is required.';
    }
    for (const slab of draftConfig.duration_slabs) {
      if (!slab.label.trim() || slab.days < 1 || slab.price_inr < 0) {
        errs.duration_slabs =
          'Every duration slab must have a label, days >= 1, and fee >= ₹0.';
      }
    }
    if (draftConfig.min_cap_inr < 0) {
      errs.min_cap_inr = 'Minimum cap must be ₹0 or higher.';
    }
    if (
      draftConfig.max_cap_inr !== null &&
      draftConfig.max_cap_inr < draftConfig.min_cap_inr
    ) {
      errs.max_cap_inr =
        'Maximum cap must be greater than or equal to the minimum cap.';
    }
    return errs;
  }, [draftConfig]);

  const draftValidationMessages = useMemo(
    () => Object.values(draftValidationErrors),
    [draftValidationErrors]
  );

  // Live quote simulator uses draftConfig live so admin can test edits before saving!
  const simQuote = useMemo(() => {
    if (!draftConfig) return null;
    return calculateClientPayPerQuote(draftConfig, {
      durationDays: simDurationDays,
      propertyPriceInr: Number(simPriceInr) || 0,
      areaValue: Number(simAreaValue) || 0,
      areaUnit: simAreaUnit,
      addonIds: simAddonIds,
    });
  }, [
    draftConfig,
    simDurationDays,
    simPriceInr,
    simAreaValue,
    simAreaUnit,
    simAddonIds,
  ]);

  const handleToggleModuleEnabled = async (targetKey: PayPerModuleKey) => {
    const targetCfg = configs[targetKey];
    const nextEnabled = !targetCfg.is_enabled;

    const accepted = await confirm({
      title: `${nextEnabled ? 'Enable' : 'Disable'} ${targetCfg.label}?`,
      description: nextEnabled
        ? `Allow owners and advertisers to submit Pay-Per orders for ${targetCfg.label} when outside subscription quota.`
        : `Pause new Pay-Per order submissions for ${targetCfg.label}. Existing paid items remain live until paid_until expires.`,
      confirmLabel: nextEnabled ? 'Enable Pay-Per' : 'Disable Pay-Per',
      variant: nextEnabled ? 'info' : 'warning',
    });
    if (!accepted) return;

    setSavingKey(`toggle:${targetKey}`);
    try {
      if (isSupabaseConfigured()) {
        const { error } = await guardWrite(
          supabase
            .from('pay_per_pricing_configs')
            .upsert(
              {
                module_key: targetKey,
                label: targetCfg.label,
                is_enabled: nextEnabled,
                duration_slabs: targetCfg.duration_slabs,
                addons: targetCfg.addons,
                price_bands: toDbPriceBands(targetCfg.price_bands),
                area_bands_sqft: toDbAreaBands(targetCfg.area_bands_sqft),
                min_cap_inr: targetCfg.min_cap_inr,
                max_cap_inr: targetCfg.max_cap_inr,
              },
              { onConflict: 'module_key' }
            )
            .select('module_key'),
          'Pay-Per pricing configs'
        );
        if (error) throw new Error(error.message);
      }

      setConfigs((prev) => ({
        ...prev,
        [targetKey]: { ...prev[targetKey], is_enabled: nextEnabled },
      }));
      notify(
        'success',
        `${targetCfg.label} Pay-Per ${nextEnabled ? 'enabled' : 'disabled'}.`
      );
    } catch (err) {
      notify(
        'error',
        err instanceof Error
          ? err.message
          : 'Unable to update Pay-Per module status.'
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveDraftConfig = async () => {
    if (!draftConfig || !editingModuleKey) return;
    setConfigSubmitAttempted(true);
    if (draftValidationMessages.length > 0) return;

    const ok = await confirm({
      title: `Save ${draftConfig.label.trim()} Pricing Rules?`,
      description:
        'All slab, band, add-on, and cap updates persist to pay_per_pricing_configs, are logged to audit_logs, and take effect immediately for new Pay-Per quotes.',
      impactSummary: [
        `Module: ${editingModuleKey}`,
        `Duration Slabs: ${draftConfig.duration_slabs.length}`,
        `Add-ons: ${draftConfig.addons.length}`,
        `Caps: Min ₹${draftConfig.min_cap_inr.toLocaleString('en-IN')} / Max ${
          draftConfig.max_cap_inr !== null
            ? `₹${draftConfig.max_cap_inr.toLocaleString('en-IN')}`
            : 'Uncapped'
        }`,
      ],
      confirmLabel: 'Save Configuration',
      variant: 'info',
    });
    if (!ok) return;

    setSavingKey(`save:${editingModuleKey}`);
    try {
      const normalizedDraft: PayPerPricingConfig = {
        ...draftConfig,
        label: draftConfig.label.trim(),
      };
      if (isSupabaseConfigured()) {
        const { error } = await guardWrite(
          supabase
            .from('pay_per_pricing_configs')
            .upsert(
              {
                module_key: editingModuleKey,
                label: normalizedDraft.label,
                is_enabled: normalizedDraft.is_enabled,
                duration_slabs: normalizedDraft.duration_slabs,
                addons: normalizedDraft.addons,
                price_bands: toDbPriceBands(normalizedDraft.price_bands),
                area_bands_sqft: toDbAreaBands(normalizedDraft.area_bands_sqft),
                min_cap_inr: normalizedDraft.min_cap_inr,
                max_cap_inr: normalizedDraft.max_cap_inr,
              },
              { onConflict: 'module_key' }
            )
            .select('module_key'),
          'Pay-Per pricing configs'
        );
        if (error) throw new Error(error.message);
      }

      setConfigs((prev) => ({
        ...prev,
        [editingModuleKey]: normalizedDraft,
      }));
      closeConfigDrawerImmediate();
      notify(
        'success',
        `Saved ${normalizedDraft.label} Pay-Per configuration.`
      );
    } catch (err) {
      notify(
        'error',
        err instanceof Error
          ? err.message
          : 'Failed to save Pay-Per configuration.'
      );
    } finally {
      setSavingKey(null);
    }
  };

  // Pay-Per Order Review handlers
  const handleApproveOrder = async (order: PayPerOrderRow) => {
    const accepted = await confirm({
      title: 'Approve & Activate Pay-Per Order?',
      description: `Verify ₹${Number(order.amount_inr).toLocaleString('en-IN')} payment (${order.payment_method.toUpperCase()}${
        order.upi_utr_ref ? ` · UTR: ${order.upi_utr_ref}` : ''
      }) and activate target ${order.target_table} record for ${order.duration_days} days?`,
      confirmLabel: 'Approve & Activate',
      variant: 'info',
    });
    if (!accepted) return;

    setIsReviewingOrder(true);
    try {
      if (isSupabaseConfigured()) {
        const { error } = await supabase.rpc('review_pay_per_order', {
          p_order_id: order.id,
          p_decision: 'approve',
          p_notes: null,
        });
        if (error) throw new Error(error.message);
      }
      await loadOrders();
      emitBadgesRefresh('pay_per_approved');
      notify(
        'success',
        `Approved Pay-Per order (${order.duration_days} days active window stamped).`
      );
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to approve Pay-Per order.'
      );
    } finally {
      setIsReviewingOrder(false);
    }
  };

  const handleOpenRejectModal = (order: PayPerOrderRow) => {
    setRejectingOrder(order);
    setRejectionReason('');
    setRejectionTouched(false);
    setRejectionSubmitAttempted(false);
  };

  const executeRejectOrder = async () => {
    if (!rejectingOrder) return;
    const trimmed = rejectionReason.trim();
    if (trimmed.length < 4) return;

    setIsReviewingOrder(true);
    try {
      if (isSupabaseConfigured()) {
        const { error } = await supabase.rpc('review_pay_per_order', {
          p_order_id: rejectingOrder.id,
          p_decision: 'reject',
          p_notes: trimmed,
        });
        if (error) throw new Error(error.message);
      }
      await loadOrders();
      emitBadgesRefresh('pay_per_rejected');
      setRejectingOrder(null);
      notify('info', 'Pay-Per order rejected and logged to audit trail.');
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to reject Pay-Per order.'
      );
    } finally {
      setIsReviewingOrder(false);
    }
  };

  const filteredOrders = useMemo(() => {
    if (orderStatusFilter === 'all') return orders;
    return orders.filter((o) => o.status === orderStatusFilter);
  }, [orders, orderStatusFilter]);

  const isRealEstateDraft =
    editingModuleKey === 'real_estate_sale' ||
    editingModuleKey === 'real_estate_rent';

  return (
    <section
      data-testid="superadmin-pay-per-studio"
      className="space-y-4 pb-16"
    >
      {confirmDialogNode}

      {/* Top Bar: Search, Status Filter, Refresh & Orders Queue Drawer Trigger */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <IndianRupee className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
              <h2 className="text-sm font-bold text-[var(--ps-text)]">
                Pay-Per Slabs &amp; Dynamic Fee Modules ({visibleModules.length})
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Preview-first pay-per-item, pay-per-post, and Real Estate fee
              slabs. Open any module drawer to configure slabs, bands, boost
              add-ons, caps, or run the live quote simulator.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="open-pay-per-orders-drawer-btn"
              onClick={() => setOrdersDrawerOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4 text-[var(--ps-accent)]" />
              <span>Pay-Per Orders</span>
              {pendingOrderCount > 0 ? (
                <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-[var(--ps-accent)] px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent-fg)]">
                  {pendingOrderCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => {
                void loadConfigs();
                void loadOrders();
              }}
              disabled={isLoadingConfigs}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoadingConfigs ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <div className="relative sm:col-span-8">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Pay-Per modules, slabs, or add-ons…"
              aria-label="Search Pay-Per modules"
              className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
            />
          </div>
          <div className="sm:col-span-4">
            <CustomSelectModal
              label="Status"
              hideLabel
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as StatusFilter)}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'enabled', label: 'Enabled Only' },
                { value: 'disabled', label: 'Disabled Only' },
              ]}
              placeholder="Filter status"
            />
          </div>
        </div>
      </div>

      {/* Preview-First Module Cards */}
      {isLoadingConfigs ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="dd-shimmer h-56 w-full rounded-2xl border border-[var(--ps-border)]"
            />
          ))}
        </div>
      ) : visibleModules.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center">
          <p className="text-sm font-bold text-[var(--ps-text)]">
            No Pay-Per modules match your filter
          </p>
          <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
            Clear your search query or switch the status filter back to All.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visibleModules.map((cfg) => {
            const isRealEstate =
              cfg.module_key === 'real_estate_sale' ||
              cfg.module_key === 'real_estate_rent';
            const isToggling = savingKey === `toggle:${cfg.module_key}`;
            return (
              <article
                key={cfg.module_key}
                data-testid={`pay-per-module-card-${cfg.module_key}`}
                className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 transition hover:border-[var(--ps-accent)]/50"
              >
                <div className="space-y-3">
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                        <DynamicLucideIcon
                          name={MODULE_ICON_MAP[cfg.module_key]}
                          className="h-5 w-5"
                        />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-sm font-bold text-[var(--ps-text)]">
                            {cfg.label}
                          </h3>
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
                              cfg.is_enabled
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            {cfg.is_enabled ? 'ENABLED' : 'DISABLED'}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
                          <code className="rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ps-text)]">
                            {cfg.module_key}
                          </code>
                          <span className="rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text)]">
                            Min ₹{cfg.min_cap_inr.toLocaleString('en-IN')} · Max{' '}
                            {cfg.max_cap_inr !== null
                              ? `₹${cfg.max_cap_inr.toLocaleString('en-IN')}`
                              : 'Uncapped'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Quick Enable/Disable Switch */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={cfg.is_enabled}
                      aria-label={`${cfg.is_enabled ? 'Disable' : 'Enable'} ${cfg.label} Pay-Per`}
                      disabled={isToggling}
                      onClick={() =>
                        void handleToggleModuleEnabled(cfg.module_key)
                      }
                      className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-xl border px-2.5 text-[11px] font-bold transition cursor-pointer disabled:opacity-50 ${
                        cfg.is_enabled
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      {isToggling ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <span
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                            cfg.is_enabled
                              ? 'bg-emerald-600'
                              : 'bg-[var(--ps-border)]'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                              cfg.is_enabled
                                ? 'translate-x-4.5'
                                : 'translate-x-1'
                            }`}
                          />
                        </span>
                      )}
                      <span className="hidden sm:inline">
                        {cfg.is_enabled ? 'On' : 'Off'}
                      </span>
                    </button>
                  </div>

                  <p className="text-xs leading-relaxed text-[var(--ps-text-muted)]">
                    {MODULE_DESC_MAP[cfg.module_key]}
                  </p>

                  {/* Compact Read-Only Summary: Duration Slabs */}
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Duration Slabs ({cfg.duration_slabs.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {cfg.duration_slabs.map((slab) => (
                        <span
                          key={slab.id}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 text-[11px] font-semibold text-[var(--ps-text)]"
                        >
                          <span>{slab.days}d</span>
                          <span className="opacity-40">·</span>
                          <span className="font-bold text-[var(--ps-accent)]">
                            ₹{slab.price_inr.toLocaleString('en-IN')}
                          </span>
                          {slab.is_popular ? (
                            <span className="rounded bg-[var(--ps-accent-soft)] px-1 text-[9px] font-extrabold text-[var(--ps-accent)]">
                              ★
                            </span>
                          ) : null}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Real Estate Bands + Boost Add-ons Compact Summary */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {isRealEstate ? (
                      <>
                        <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                          {cfg.price_bands.length} Price Bands
                        </span>
                        <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                          {cfg.area_bands_sqft.length} Area Bands (sq.ft / Sangam)
                        </span>
                      </>
                    ) : null}
                    <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                      <Sparkles className="h-3 w-3 text-[var(--ps-accent)]" />
                      <span>
                        {cfg.addons.length} Boost Add-on
                        {cfg.addons.length === 1 ? '' : 's'}
                      </span>
                    </span>
                    {cfg.addons.slice(0, 2).map((addon) => (
                      <span
                        key={addon.id}
                        className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--ps-text-muted)]"
                      >
                        {addon.label} (+₹{addon.price_inr})
                      </span>
                    ))}
                    {cfg.addons.length > 2 ? (
                      <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                        +{cfg.addons.length - 2} more
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Card Footer Actions */}
                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--ps-border)] pt-3">
                  <button
                    type="button"
                    data-testid={`configure-pay-per-${cfg.module_key}`}
                    onClick={() => openEditDrawer(cfg.module_key, 'rules')}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] transition hover:opacity-90 cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Configure Slabs, Bands &amp; Add-ons</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditDrawer(cfg.module_key, 'simulator')}
                    title="Open Live Quote Simulator"
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
                  >
                    <Calculator className="h-3.5 w-3.5" />
                    <span>Simulate</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Slide-Over Drawer 1: Configure Slabs, Bands, Add-ons, Caps & Live Quote Simulator */}
      <AnimatePresence>
        {editingModuleKey && draftConfig ? (
          <div
            className="fixed inset-0 z-[90] flex justify-end overscroll-none"
            role="dialog"
            aria-modal="true"
            aria-label={`Configure ${draftConfig.label}`}
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={requestCloseConfigDrawer}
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
              {/* Drawer Header */}
              <div className="flex items-start justify-between gap-3 border-b border-[var(--ps-border)] px-4 py-3.5 sm:px-5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                      <DynamicLucideIcon
                        name={MODULE_ICON_MAP[editingModuleKey]}
                        className="h-4 w-4"
                      />
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-bold text-[var(--ps-text)]">
                        {draftConfig.label}
                      </h3>
                      <p className="font-mono text-[10px] text-[var(--ps-text-muted)]">
                        {editingModuleKey} · pay_per_pricing_configs
                      </p>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={requestCloseConfigDrawer}
                  aria-label="Close configuration drawer"
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Drawer Mode Rail */}
              <div className="border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/50 px-4 py-2.5 sm:px-5">
                <ScrollableTabRail
                  ariaLabel="Pay-Per configuration sections"
                  activeId={drawerTab}
                  onSelect={setDrawerTab}
                  items={[
                    { id: 'rules', label: 'Slabs, Bands & Add-ons' },
                    { id: 'simulator', label: 'Live Quote Simulator' },
                  ]}
                />
              </div>

              {/* Drawer Scrollable Body */}
              <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 space-y-5">
                {drawerTab === 'rules' ? (
                  <>
                    {configSubmitAttempted &&
                    draftValidationMessages.length > 0 ? (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs font-medium text-rose-700 dark:text-rose-300"
                      >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <ul className="list-disc pl-4 space-y-0.5">
                          {draftValidationMessages.map((m, i) => (
                            <li key={i}>{m}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {/* Label & Min/Max Caps */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          Display Label *
                        </label>
                        <input
                          type="text"
                          value={draftConfig.label}
                          onChange={(e) => {
                            setDraftConfig({
                              ...draftConfig,
                              label: e.target.value,
                            });
                            setConfigTouched((p) => ({ ...p, label: true }));
                          }}
                          className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                        />
                        {(configTouched.label || configSubmitAttempted) &&
                        draftValidationErrors.label ? (
                          <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                            {draftValidationErrors.label}
                          </p>
                        ) : null}
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          Minimum Fee Cap (₹) *
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={draftConfig.min_cap_inr}
                          onChange={(e) => {
                            setDraftConfig({
                              ...draftConfig,
                              min_cap_inr: Math.max(
                                0,
                                Number(e.target.value) || 0
                              ),
                            });
                            setConfigTouched((p) => ({
                              ...p,
                              min_cap_inr: true,
                            }));
                          }}
                          className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          Maximum Fee Cap (₹)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={draftConfig.max_cap_inr ?? ''}
                          placeholder="Uncapped"
                          onChange={(e) => {
                            setDraftConfig({
                              ...draftConfig,
                              max_cap_inr:
                                e.target.value === ''
                                  ? null
                                  : Math.max(0, Number(e.target.value) || 0),
                            });
                            setConfigTouched((p) => ({
                              ...p,
                              max_cap_inr: true,
                            }));
                          }}
                          className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold tabular-nums text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
                        />
                        {(configTouched.max_cap_inr || configSubmitAttempted) &&
                        draftValidationErrors.max_cap_inr ? (
                          <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                            {draftValidationErrors.max_cap_inr}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    {/* Duration Slabs Editor */}
                    <div className="space-y-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                          Duration Slabs ({draftConfig.duration_slabs.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const nextSlab: PayPerDurationSlab = {
                              id: `slab_${Date.now()}`,
                              label: '45 Days Pass',
                              days: 45,
                              price_inr: 149,
                              is_popular: false,
                            };
                            setDraftConfig({
                              ...draftConfig,
                              duration_slabs: [
                                ...draftConfig.duration_slabs,
                                nextSlab,
                              ],
                            });
                            setConfigTouched((p) => ({ ...p, slabs: true }));
                          }}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add Slab</span>
                        </button>
                      </div>

                      <div className="space-y-2">
                        {draftConfig.duration_slabs.map((slab, idx) => (
                          <div
                            key={slab.id}
                            className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:grid-cols-12 sm:items-center"
                          >
                            <div className="sm:col-span-5">
                              <input
                                type="text"
                                value={slab.label}
                                onChange={(e) => {
                                  const next = [...draftConfig.duration_slabs];
                                  next[idx] = {
                                    ...slab,
                                    label: e.target.value,
                                  };
                                  setDraftConfig({
                                    ...draftConfig,
                                    duration_slabs: next,
                                  });
                                  setConfigTouched((p) => ({
                                    ...p,
                                    slabs: true,
                                  }));
                                }}
                                placeholder="Label (e.g. 15 Days Pass)"
                                aria-label="Slab label"
                                className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-2 sm:col-span-5">
                              <input
                                type="number"
                                min={1}
                                value={slab.days}
                                onChange={(e) => {
                                  const next = [...draftConfig.duration_slabs];
                                  next[idx] = {
                                    ...slab,
                                    days: Math.max(
                                      1,
                                      Number(e.target.value) || 1
                                    ),
                                  };
                                  setDraftConfig({
                                    ...draftConfig,
                                    duration_slabs: next,
                                  });
                                  setConfigTouched((p) => ({
                                    ...p,
                                    slabs: true,
                                  }));
                                }}
                                placeholder="Days"
                                aria-label="Duration days"
                                className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                              />
                              <input
                                type="number"
                                min={0}
                                value={slab.price_inr}
                                onChange={(e) => {
                                  const next = [...draftConfig.duration_slabs];
                                  next[idx] = {
                                    ...slab,
                                    price_inr: Math.max(
                                      0,
                                      Number(e.target.value) || 0
                                    ),
                                  };
                                  setDraftConfig({
                                    ...draftConfig,
                                    duration_slabs: next,
                                  });
                                  setConfigTouched((p) => ({
                                    ...p,
                                    slabs: true,
                                  }));
                                }}
                                placeholder="Fee ₹"
                                aria-label="Slab fee INR"
                                className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                              />
                            </div>
                            <div className="flex items-center justify-end gap-1.5 sm:col-span-2">
                              <button
                                type="button"
                                title="Toggle popular badge"
                                onClick={() => {
                                  const next = draftConfig.duration_slabs.map(
                                    (s, i) => ({
                                      ...s,
                                      is_popular:
                                        i === idx
                                          ? !s.is_popular
                                          : s.is_popular,
                                    })
                                  );
                                  setDraftConfig({
                                    ...draftConfig,
                                    duration_slabs: next,
                                  });
                                  setConfigTouched((p) => ({
                                    ...p,
                                    slabs: true,
                                  }));
                                }}
                                className={`inline-flex h-11 w-11 items-center justify-center rounded-lg text-xs font-bold cursor-pointer ${
                                  slab.is_popular
                                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                    : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                }`}
                              >
                                ★
                              </button>
                              {draftConfig.duration_slabs.length > 1 ? (
                                <button
                                  type="button"
                                  aria-label="Remove slab"
                                  onClick={() => {
                                    const next =
                                      draftConfig.duration_slabs.filter(
                                        (_, i) => i !== idx
                                      );
                                    setDraftConfig({
                                      ...draftConfig,
                                      duration_slabs: next,
                                    });
                                    setConfigTouched((p) => ({
                                      ...p,
                                      slabs: true,
                                    }));
                                  }}
                                  className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 cursor-pointer"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Real Estate Price & Area Bands */}
                    {isRealEstateDraft ? (
                      <>
                        {/* Property Price Bands */}
                        <div className="space-y-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                              Property Value Bands (₹)
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const nextBand: PayPerPriceBand = {
                                  id: `pband_${Date.now()}`,
                                  label: 'Custom Value Band',
                                  min_price_inr: 0,
                                  max_price_inr: null,
                                  fee_inr: 150,
                                };
                                setDraftConfig({
                                  ...draftConfig,
                                  price_bands: [
                                    ...draftConfig.price_bands,
                                    nextBand,
                                  ],
                                });
                                setConfigTouched((p) => ({
                                  ...p,
                                  price_bands: true,
                                }));
                              }}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>Add Band</span>
                            </button>
                          </div>

                          <div className="space-y-2">
                            {draftConfig.price_bands.map((band, idx) => (
                              <div
                                key={band.id}
                                className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:grid-cols-12 sm:items-center"
                              >
                                <div className="sm:col-span-4">
                                  <input
                                    type="text"
                                    value={band.label}
                                    onChange={(e) => {
                                      const next = [...draftConfig.price_bands];
                                      next[idx] = {
                                        ...band,
                                        label: e.target.value,
                                      };
                                      setDraftConfig({
                                        ...draftConfig,
                                        price_bands: next,
                                      });
                                      setConfigTouched((p) => ({
                                        ...p,
                                        price_bands: true,
                                      }));
                                    }}
                                    placeholder="Band Label"
                                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                  />
                                </div>
                                <div className="grid grid-cols-2 gap-2 sm:col-span-5">
                                  <input
                                    type="number"
                                    min={0}
                                    value={band.min_price_inr}
                                    onChange={(e) => {
                                      const next = [...draftConfig.price_bands];
                                      next[idx] = {
                                        ...band,
                                        min_price_inr: Math.max(
                                          0,
                                          Number(e.target.value) || 0
                                        ),
                                      };
                                      setDraftConfig({
                                        ...draftConfig,
                                        price_bands: next,
                                      });
                                      setConfigTouched((p) => ({
                                        ...p,
                                        price_bands: true,
                                      }));
                                    }}
                                    placeholder="Min ₹"
                                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                  />
                                  <input
                                    type="number"
                                    min={0}
                                    value={band.max_price_inr ?? ''}
                                    onChange={(e) => {
                                      const next = [...draftConfig.price_bands];
                                      next[idx] = {
                                        ...band,
                                        max_price_inr:
                                          e.target.value === ''
                                            ? null
                                            : Math.max(
                                                0,
                                                Number(e.target.value) || 0
                                              ),
                                      };
                                      setDraftConfig({
                                        ...draftConfig,
                                        price_bands: next,
                                      });
                                      setConfigTouched((p) => ({
                                        ...p,
                                        price_bands: true,
                                      }));
                                    }}
                                    placeholder="Max ₹"
                                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
                                  />
                                </div>
                                <div className="flex items-center gap-1.5 sm:col-span-3">
                                  <input
                                    type="number"
                                    min={0}
                                    value={band.fee_inr}
                                    onChange={(e) => {
                                      const next = [...draftConfig.price_bands];
                                      next[idx] = {
                                        ...band,
                                        fee_inr: Math.max(
                                          0,
                                          Number(e.target.value) || 0
                                        ),
                                      };
                                      setDraftConfig({
                                        ...draftConfig,
                                        price_bands: next,
                                      });
                                      setConfigTouched((p) => ({
                                        ...p,
                                        price_bands: true,
                                      }));
                                    }}
                                    placeholder="+Fee ₹"
                                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                  />
                                  <button
                                    type="button"
                                    aria-label="Remove price band"
                                    onClick={() => {
                                      const next =
                                        draftConfig.price_bands.filter(
                                          (_, i) => i !== idx
                                        );
                                      setDraftConfig({
                                        ...draftConfig,
                                        price_bands: next,
                                      });
                                      setConfigTouched((p) => ({
                                        ...p,
                                        price_bands: true,
                                      }));
                                    }}
                                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 cursor-pointer"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Area Bands (sq.ft / Sangam) */}
                        <div className="space-y-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                                Land / Plot Area Bands (sq.ft)
                              </span>
                              <p className="text-[11px] text-[var(--ps-text-muted)]">
                                1 Sangam = 27,225 sq.ft · 1 Acre = 43,560 sq.ft
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const nextArea: PayPerAreaBandSqft = {
                                  id: `aband_${Date.now()}`,
                                  label: 'Custom Area Band',
                                  min_sqft: 0,
                                  max_sqft: null,
                                  fee_inr: 100,
                                };
                                setDraftConfig({
                                  ...draftConfig,
                                  area_bands_sqft: [
                                    ...draftConfig.area_bands_sqft,
                                    nextArea,
                                  ],
                                });
                                setConfigTouched((p) => ({
                                  ...p,
                                  area_bands: true,
                                }));
                              }}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>Add Band</span>
                            </button>
                          </div>

                          <div className="space-y-2">
                            {draftConfig.area_bands_sqft.map((band, idx) => (
                              <div
                                key={band.id}
                                className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:grid-cols-12 sm:items-center"
                              >
                                <div className="sm:col-span-4">
                                  <input
                                    type="text"
                                    value={band.label}
                                    onChange={(e) => {
                                      const next = [
                                        ...draftConfig.area_bands_sqft,
                                      ];
                                      next[idx] = {
                                        ...band,
                                        label: e.target.value,
                                      };
                                      setDraftConfig({
                                        ...draftConfig,
                                        area_bands_sqft: next,
                                      });
                                      setConfigTouched((p) => ({
                                        ...p,
                                        area_bands: true,
                                      }));
                                    }}
                                    placeholder="Area Band Label"
                                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                  />
                                </div>
                                <div className="grid grid-cols-2 gap-2 sm:col-span-5">
                                  <input
                                    type="number"
                                    min={0}
                                    value={band.min_sqft}
                                    onChange={(e) => {
                                      const next = [
                                        ...draftConfig.area_bands_sqft,
                                      ];
                                      next[idx] = {
                                        ...band,
                                        min_sqft: Math.max(
                                          0,
                                          Number(e.target.value) || 0
                                        ),
                                      };
                                      setDraftConfig({
                                        ...draftConfig,
                                        area_bands_sqft: next,
                                      });
                                      setConfigTouched((p) => ({
                                        ...p,
                                        area_bands: true,
                                      }));
                                    }}
                                    placeholder="Min sq.ft"
                                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                  />
                                  <input
                                    type="number"
                                    min={0}
                                    value={band.max_sqft ?? ''}
                                    onChange={(e) => {
                                      const next = [
                                        ...draftConfig.area_bands_sqft,
                                      ];
                                      next[idx] = {
                                        ...band,
                                        max_sqft:
                                          e.target.value === ''
                                            ? null
                                            : Math.max(
                                                0,
                                                Number(e.target.value) || 0
                                              ),
                                      };
                                      setDraftConfig({
                                        ...draftConfig,
                                        area_bands_sqft: next,
                                      });
                                      setConfigTouched((p) => ({
                                        ...p,
                                        area_bands: true,
                                      }));
                                    }}
                                    placeholder="Max sq.ft"
                                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
                                  />
                                </div>
                                <div className="flex items-center gap-1.5 sm:col-span-3">
                                  <input
                                    type="number"
                                    min={0}
                                    value={band.fee_inr}
                                    onChange={(e) => {
                                      const next = [
                                        ...draftConfig.area_bands_sqft,
                                      ];
                                      next[idx] = {
                                        ...band,
                                        fee_inr: Math.max(
                                          0,
                                          Number(e.target.value) || 0
                                        ),
                                      };
                                      setDraftConfig({
                                        ...draftConfig,
                                        area_bands_sqft: next,
                                      });
                                      setConfigTouched((p) => ({
                                        ...p,
                                        area_bands: true,
                                      }));
                                    }}
                                    placeholder="+Fee ₹"
                                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                                  />
                                  <button
                                    type="button"
                                    aria-label="Remove area band"
                                    onClick={() => {
                                      const next =
                                        draftConfig.area_bands_sqft.filter(
                                          (_, i) => i !== idx
                                        );
                                      setDraftConfig({
                                        ...draftConfig,
                                        area_bands_sqft: next,
                                      });
                                      setConfigTouched((p) => ({
                                        ...p,
                                        area_bands: true,
                                      }));
                                    }}
                                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 cursor-pointer"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </>
                    ) : null}

                    {/* Optional Visibility Add-ons */}
                    <div className="space-y-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                          Optional Boost Add-ons ({draftConfig.addons.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const nextAddon: PayPerAddon = {
                              id: `addon_${Date.now()}`,
                              label: 'Featured Boost',
                              price_inr: 49,
                              description: 'Priority spotlight badge',
                            };
                            setDraftConfig({
                              ...draftConfig,
                              addons: [...draftConfig.addons, nextAddon],
                            });
                            setConfigTouched((p) => ({ ...p, addons: true }));
                          }}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add Add-on</span>
                        </button>
                      </div>

                      <div className="space-y-2">
                        {draftConfig.addons.map((addon, idx) => (
                          <div
                            key={addon.id}
                            className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:grid-cols-12 sm:items-center"
                          >
                            <div className="sm:col-span-4">
                              <input
                                type="text"
                                value={addon.label}
                                onChange={(e) => {
                                  const next = [...draftConfig.addons];
                                  next[idx] = {
                                    ...addon,
                                    label: e.target.value,
                                  };
                                  setDraftConfig({
                                    ...draftConfig,
                                    addons: next,
                                  });
                                  setConfigTouched((p) => ({
                                    ...p,
                                    addons: true,
                                  }));
                                }}
                                placeholder="Add-on Label"
                                className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                              />
                            </div>
                            <div className="sm:col-span-5">
                              <input
                                type="text"
                                value={addon.description || ''}
                                onChange={(e) => {
                                  const next = [...draftConfig.addons];
                                  next[idx] = {
                                    ...addon,
                                    description: e.target.value,
                                  };
                                  setDraftConfig({
                                    ...draftConfig,
                                    addons: next,
                                  });
                                  setConfigTouched((p) => ({
                                    ...p,
                                    addons: true,
                                  }));
                                }}
                                placeholder="Short description"
                                className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                              />
                            </div>
                            <div className="flex items-center gap-1.5 sm:col-span-3">
                              <input
                                type="number"
                                min={0}
                                value={addon.price_inr}
                                onChange={(e) => {
                                  const next = [...draftConfig.addons];
                                  next[idx] = {
                                    ...addon,
                                    price_inr: Math.max(
                                      0,
                                      Number(e.target.value) || 0
                                    ),
                                  };
                                  setDraftConfig({
                                    ...draftConfig,
                                    addons: next,
                                  });
                                  setConfigTouched((p) => ({
                                    ...p,
                                    addons: true,
                                  }));
                                }}
                                placeholder="Fee ₹"
                                className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                              />
                              <button
                                type="button"
                                aria-label="Remove add-on"
                                onClick={() => {
                                  const next = draftConfig.addons.filter(
                                    (_, i) => i !== idx
                                  );
                                  setDraftConfig({
                                    ...draftConfig,
                                    addons: next,
                                  });
                                  setConfigTouched((p) => ({
                                    ...p,
                                    addons: true,
                                  }));
                                }}
                                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  /* Drawer Tab 2: Live Quote Simulator (Matches calculate_pay_per_quote 1:1) */
                  <div className="space-y-4">
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 text-xs text-[var(--ps-text-muted)]">
                      Tests your current draft configuration live (including
                      unsaved slab, band, and cap edits) against{' '}
                      <code className="font-mono text-[var(--ps-text)]">
                        calculate_pay_per_quote
                      </code>{' '}
                      rules.
                    </div>

                    <div className="space-y-3">
                      <CustomSelectModal
                        label="Duration Slab"
                        value={String(simDurationDays)}
                        onChange={(v) => setSimDurationDays(Number(v) || 30)}
                        options={draftConfig.duration_slabs.map((slab) => ({
                          value: String(slab.days),
                          label: `${slab.label} (${slab.days}d — ₹${slab.price_inr.toLocaleString('en-IN')})`,
                        }))}
                        placeholder="Select duration slab"
                      />

                      {isRealEstateDraft ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                              {editingModuleKey === 'real_estate_rent'
                                ? 'Monthly Rent (₹)'
                                : 'Sale Price (₹)'}
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={simPriceInr}
                              onChange={(e) => setSimPriceInr(e.target.value)}
                              className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                              Land / Floor Area
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={simAreaValue}
                              onChange={(e) => setSimAreaValue(e.target.value)}
                              className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                            />
                          </div>
                          <CustomSelectModal
                            label="Area Unit"
                            value={simAreaUnit}
                            onChange={(v) =>
                              setSimAreaUnit(v as PayPerAreaUnit)
                            }
                            options={(
                              Object.keys(
                                PAY_PER_AREA_UNIT_LABELS
                              ) as PayPerAreaUnit[]
                            ).map((u) => ({
                              value: u,
                              label: PAY_PER_AREA_UNIT_LABELS[u],
                            }))}
                            placeholder="Unit"
                          />
                        </div>
                      ) : null}

                      {draftConfig.addons.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="text-xs font-semibold text-[var(--ps-text)]">
                            Optional Boost Add-ons
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {draftConfig.addons.map((addon) => {
                              const selected = simAddonIds.includes(addon.id);
                              return (
                                <button
                                  key={addon.id}
                                  type="button"
                                  onClick={() =>
                                    setSimAddonIds((prev) =>
                                      selected
                                        ? prev.filter((id) => id !== addon.id)
                                        : [...prev, addon.id]
                                    )
                                  }
                                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition cursor-pointer ${
                                    selected
                                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                                  }`}
                                >
                                  <span>{addon.label}</span>
                                  <span>+₹{addon.price_inr}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                    </div>

                    {simQuote ? (
                      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-4 space-y-2.5 text-xs">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text)]">
                          Simulated Quote Breakdown
                        </div>
                        <div className="flex justify-between text-[var(--ps-text-muted)]">
                          <span>Base Slab ({simQuote.duration_slab_label})</span>
                          <span className="font-semibold tabular-nums text-[var(--ps-text)]">
                            ₹{simQuote.base_slab_inr.toLocaleString('en-IN')}
                          </span>
                        </div>
                        {isRealEstateDraft ? (
                          <>
                            <div className="flex justify-between text-[var(--ps-text-muted)]">
                              <span>
                                Price Band ({simQuote.price_band_label || 'None'})
                              </span>
                              <span className="font-semibold tabular-nums text-[var(--ps-text)]">
                                +₹
                                {simQuote.price_band_inr.toLocaleString('en-IN')}
                              </span>
                            </div>
                            <div className="flex justify-between text-[var(--ps-text-muted)]">
                              <span>
                                Area Band ({simQuote.area_band_label || 'None'})
                              </span>
                              <span className="font-semibold tabular-nums text-[var(--ps-text)]">
                                +₹
                                {simQuote.area_band_inr.toLocaleString('en-IN')}
                              </span>
                            </div>
                            <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px] text-[var(--ps-text-muted)]">
                              Normalized Area:{' '}
                              <strong className="text-[var(--ps-text)]">
                                {formatAreaEquivalentHint(
                                  simQuote.normalized_area_sqft
                                )}
                              </strong>
                            </div>
                          </>
                        ) : null}
                        {simQuote.addons_inr > 0 ? (
                          <div className="flex justify-between text-[var(--ps-text-muted)]">
                            <span>Selected Boost Add-ons</span>
                            <span className="font-semibold tabular-nums text-[var(--ps-text)]">
                              +₹{simQuote.addons_inr.toLocaleString('en-IN')}
                            </span>
                          </div>
                        ) : null}
                        <div className="flex items-center justify-between border-t border-[var(--ps-border)] pt-3">
                          <span className="text-xs font-bold text-[var(--ps-text)]">
                            Final Computed Fee
                          </span>
                          <span className="text-xl font-extrabold tabular-nums text-[var(--ps-accent)]">
                            ₹{simQuote.total_inr.toLocaleString('en-IN')}
                          </span>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Drawer Sticky Footer */}
              <div className="flex items-center justify-between gap-2 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 sm:px-5">
                <button
                  type="button"
                  onClick={requestCloseConfigDrawer}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingKey === `save:${editingModuleKey}`}
                  onClick={() => void handleSaveDraftConfig()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {savingKey === `save:${editingModuleKey}` ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  <span>Save Configuration</span>
                </button>
              </div>
            </motion.aside>
          </div>
        ) : null}
      </AnimatePresence>

      {/* Slide-Over Drawer 2: Pay-Per Orders Verification Queue */}
      <AnimatePresence>
        {ordersDrawerOpen ? (
          <div
            className="fixed inset-0 z-[88] flex justify-end overscroll-none"
            role="dialog"
            aria-modal="true"
            aria-label="Pay-Per Orders Verification Queue"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closeOrdersDrawer}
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
                <div>
                  <h3 className="text-sm font-bold text-[var(--ps-text)]">
                    Pay-Per Orders Verification Queue ({pendingOrderCount}{' '}
                    pending)
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    Verify UPI UTR references or Hub Desk payments to stamp{' '}
                    <code className="font-mono">paid_until</code> and activate
                    target records.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeOrdersDrawer}
                  aria-label="Close orders drawer"
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/50 px-4 py-2.5 sm:px-5">
                <ScrollableTabRail
                  ariaLabel="Pay-Per order status filters"
                  activeId={orderStatusFilter}
                  onSelect={setOrderStatusFilter}
                  items={[
                    {
                      id: 'pending_verification',
                      label: 'Pending Review',
                      badge: pendingOrderCount,
                    },
                    { id: 'paid', label: 'Approved & Active' },
                    { id: 'rejected', label: 'Rejected' },
                    { id: 'all', label: 'All Orders' },
                  ]}
                />
              </div>

              <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 space-y-3">
                {isLoadingOrders ? (
                  <div className="space-y-2.5">
                    <div className="dd-shimmer h-20 w-full rounded-xl" />
                    <div className="dd-shimmer h-20 w-full rounded-xl" />
                  </div>
                ) : filteredOrders.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-8 text-center">
                    <Clock className="mx-auto h-7 w-7 text-[var(--ps-text-muted)]" />
                    <div className="mt-2 text-sm font-bold text-[var(--ps-text)]">
                      No Pay-Per Orders in This View
                    </div>
                    <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
                      Submitted Marketplace, Bulletin, and Real Estate Pay-Per
                      orders appear here for 1-click UTR approval.
                    </p>
                  </div>
                ) : (
                  filteredOrders.map((order) => {
                    const qb = (order.quote_breakdown || {}) as Record<
                      string,
                      unknown
                    >;
                    return (
                      <div
                        key={order.id}
                        className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5"
                      >
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-md bg-[var(--ps-accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--ps-accent)]">
                              {PAY_PER_MODULE_LABELS[order.module_key] ||
                                order.module_key}
                            </span>
                            <span className="font-mono text-[11px] text-[var(--ps-text-muted)]">
                              {order.target_table} · {order.target_id.slice(0, 8)}
                            </span>
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                                order.status === 'paid'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : order.status === 'rejected'
                                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {order.status.replace('_', ' ')}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5 text-xs text-[var(--ps-text-muted)]">
                            <span className="font-extrabold text-[var(--ps-text)]">
                              ₹{Number(order.amount_inr).toLocaleString('en-IN')}
                            </span>
                            <span>· {order.duration_days}d Pass</span>
                            <span>
                              ·{' '}
                              <strong className="uppercase text-[var(--ps-text)]">
                                {order.payment_method}
                              </strong>
                            </span>
                            {order.upi_utr_ref ? (
                              <span className="rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--ps-text)]">
                                UTR: {order.upi_utr_ref}
                              </span>
                            ) : null}
                          </div>

                          {qb.price_band_label || qb.area_band_label ? (
                            <div className="text-[11px] text-[var(--ps-text-muted)]">
                              Base ₹{String(qb.base_slab_inr ?? 0)}
                              {qb.price_band_label
                                ? ` + Price (${String(qb.price_band_label)}: ₹${String(qb.price_band_inr ?? 0)})`
                                : ''}
                              {qb.area_band_label
                                ? ` + Area (${String(qb.area_band_label)}: ₹${String(qb.area_band_inr ?? 0)})`
                                : ''}
                            </div>
                          ) : null}

                          {order.rejection_reason ? (
                            <div className="text-xs font-medium text-rose-600 dark:text-rose-400">
                              Reason: {order.rejection_reason}
                            </div>
                          ) : null}
                        </div>

                        {order.status === 'pending_verification' ? (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={isReviewingOrder}
                              onClick={() => void handleApproveOrder(order)}
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                            >
                              <CheckCircle2 className="h-4 w-4" />
                              <span>Approve &amp; Activate</span>
                            </button>
                            <button
                              type="button"
                              disabled={isReviewingOrder}
                              onClick={() => handleOpenRejectModal(order)}
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                            >
                              <XCircle className="h-4 w-4" />
                              <span>Reject</span>
                            </button>
                          </div>
                        ) : order.ends_at ? (
                          <div className="text-[11px] text-[var(--ps-text-muted)]">
                            Paid Until:{' '}
                            {new Date(order.ends_at).toLocaleDateString('en-IN')}
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
            </motion.aside>
          </div>
        ) : null}
      </AnimatePresence>

      {/* Modal: Reject Pay-Per Order */}
      <FormModal
        isOpen={Boolean(rejectingOrder)}
        onClose={() => setRejectingOrder(null)}
        title="Reject Pay-Per Order"
        subtitle={
          rejectingOrder
            ? `Order ₹${Number(rejectingOrder.amount_inr).toLocaleString('en-IN')} (${rejectingOrder.payment_method.toUpperCase()}${
                rejectingOrder.upi_utr_ref
                  ? ` · UTR: ${rejectingOrder.upi_utr_ref}`
                  : ''
              })`
            : ''
        }
        isDirty={rejectionReason.trim().length > 0}
        isValid={rejectionReason.trim().length >= 4}
        validationSummary={
          rejectionReason.trim().length < 4
            ? ['Please provide a clear rejection reason (at least 4 characters).']
            : []
        }
        onSubmitAttempt={() => setRejectionSubmitAttempted(true)}
        confirmSubmitTitle="Reject Pay-Per Order?"
        confirmSubmitDescription={`Mark this order as rejected with reason: "${rejectionReason.trim()}"?`}
        confirmSubmitVariant="danger"
        maxWidthClassName="max-w-md"
        onSubmit={executeRejectOrder}
        isSubmitting={isReviewingOrder}
        submitLabel="Reject Order"
      >
        <div className="space-y-3">
          <label className="block text-xs font-semibold text-[var(--ps-text)]">
            Rejection Reason (Minimum 4 characters) *
          </label>
          <textarea
            rows={3}
            value={rejectionReason}
            onChange={(e) => {
              setRejectionReason(e.target.value);
              setRejectionTouched(true);
            }}
            onBlur={() => setRejectionTouched(true)}
            placeholder="e.g., UTR not found in bank statement or amount mismatch."
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
          />
          {(rejectionTouched || rejectionSubmitAttempted) &&
          rejectionReason.trim().length < 4 ? (
            <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
              Please provide a clear rejection reason (at least 4 characters).
            </p>
          ) : null}
        </div>
      </FormModal>
    </section>
  );
}
