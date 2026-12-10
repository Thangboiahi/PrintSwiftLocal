'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Building2,
  Calculator,
  CheckCircle2,
  Clock,
  Home,
  IndianRupee,
  Layers,
  Loader2,
  Megaphone,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  Sparkles,
  Tag,
  X,
  XCircle,
} from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { showToast, type ToastType } from '@/components/ui/ToastProvider';
import { useModalLock } from '@/hooks/useModalLock';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import FormModal from '@/components/ui/FormModal';
import ScrollableTabRail from '@/components/ui/ScrollableTabRail';
import PayPerConfigEditorModal, {
  type PayPerEditorSectionId,
} from '@/components/workspaces/superadmin/PayPerConfigEditorModal';
import {
  DEFAULT_PAY_PER_CONFIGS,
  fetchAllPayPerPricingConfigs,
  normalizePayPerPricingConfig,
  PAY_PER_MODULE_LABELS,
  type PayPerModuleKey,
  type PayPerOrderRow,
  type PayPerPricingConfig,
  serializePayPerConfigForDb,
  summarizePayPerIncludedFeatures,
} from '@/lib/monetization/pay-per';

const MODULE_ORDER: PayPerModuleKey[] = [
  'marketplace_item',
  'bulletin_post',
  'real_estate_sale',
  'real_estate_rent',
];

const MODULE_SUBSCRIPTION_TRIGGERS: Record<PayPerModuleKey, string> = {
  marketplace_item: 'Available above plan item quota or on the Free Plan',
  bulletin_post: 'Available above monthly post allowance or on the Free Plan',
  real_estate_sale: 'Single-property pass without an Agent Plan',
  real_estate_rent: 'Single-property pass without an Agent Plan',
};

type ModuleStatusFilter = 'all' | 'enabled' | 'disabled';

interface FreeTierSynergySnapshot {
  planName: string;
  maxMarketplaceItems: number;
  monthlyBulletinPosts: number;
  maxRealEstateListings: number;
}

export interface PayPerMonetizationStudioProps {
  onNotice?: (notice: {
    type: 'error' | 'info' | 'success';
    text: string;
  }) => void;
  initialOpenOrdersDrawer?: boolean;
  onPendingOrdersCountChange?: (count: number) => void;
}

function getModuleIcon(moduleKey: PayPerModuleKey) {
  switch (moduleKey) {
    case 'marketplace_item':
      return <ShoppingBag className="h-4 w-4 text-[var(--ps-accent)]" />;
    case 'bulletin_post':
      return <Megaphone className="h-4 w-4 text-[var(--ps-accent)]" />;
    case 'real_estate_sale':
      return <Building2 className="h-4 w-4 text-[var(--ps-accent)]" />;
    case 'real_estate_rent':
      return <Home className="h-4 w-4 text-[var(--ps-accent)]" />;
  }
}

function formatSlabRangeSummary(config: PayPerPricingConfig): string {
  if (!config.duration_slabs || config.duration_slabs.length === 0) {
    return '0 Durations';
  }
  const sorted = [...config.duration_slabs].sort((a, b) => a.days - b.days);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (sorted.length === 1) {
    return `1 Duration (${first.days}d ₹${first.price_inr.toLocaleString('en-IN')})`;
  }
  return `${sorted.length} Durations (${first.days}d ₹${first.price_inr.toLocaleString('en-IN')} – ${last.days}d ₹${last.price_inr.toLocaleString('en-IN')})`;
}

export function PayPerMonetizationStudio({
  onNotice,
  initialOpenOrdersDrawer = false,
  onPendingOrdersCountChange,
}: PayPerMonetizationStudioProps = {}) {
  const notify = useCallback(
    (message: string, type: ToastType = 'info') => {
      showToast({ type, message });
      if (onNotice) {
        const mappedType: 'error' | 'info' | 'success' =
          type === 'error' ? 'error' : type === 'success' ? 'success' : 'info';
        onNotice({ type: mappedType, text: message });
      }
    },
    [onNotice]
  );

  const [configs, setConfigs] = useState<
    Record<PayPerModuleKey, PayPerPricingConfig>
  >(DEFAULT_PAY_PER_CONFIGS);
  const [freeTierSnapshot, setFreeTierSnapshot] =
    useState<FreeTierSynergySnapshot>({
      planName: 'Default Free Plan',
      maxMarketplaceItems: 5,
      monthlyBulletinPosts: 1,
      maxRealEstateListings: 0,
    });
  const [isLoading, setIsLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  // Overview search & filter pills
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ModuleStatusFilter>('all');

  // Quick toggle confirmation dialog
  const [pendingToggleModule, setPendingToggleModule] =
    useState<PayPerModuleKey | null>(null);

  // 4-Section Pay-Per Editor Modal state
  const [editingModuleKey, setEditingModuleKey] =
    useState<PayPerModuleKey | null>(null);
  const [editorInitialSection, setEditorInitialSection] =
    useState<PayPerEditorSectionId>('basics');

  // Slide-over drawer for Pay-Per Orders Queue
  const [ordersDrawerOpen, setOrdersDrawerOpen] = useState(
    initialOpenOrdersDrawer
  );
  const [orders, setOrders] = useState<PayPerOrderRow[]>([]);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [orderStatusFilter, setOrderStatusFilter] = useState<
    'pending_verification' | 'paid' | 'rejected' | 'all'
  >('pending_verification');

  // Reject order modal state
  const [rejectingOrder, setRejectingOrder] =
    useState<PayPerOrderRow | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectionTouched, setRejectionTouched] = useState(false);
  const [rejectionSubmitAttempted, setRejectionSubmitAttempted] =
    useState(false);
  const [isReviewingOrder, setIsReviewingOrder] = useState(false);

  const ordersDrawerPushedRef = useRef(false);

  const loadConfigsAndSynergy = useCallback(async () => {
    setIsLoading(true);
    try {
      const [map, freePlanRes, shopDefaultsRes] = await Promise.all([
        fetchAllPayPerPricingConfigs(),
        supabase
          .from('subscription_plans')
          .select(
            'name, monthly_bulletin_posts, entitlements'
          )
          .or('is_default_free.eq.true,slug.eq.default_free_tier')
          .limit(1)
          .maybeSingle(),
        supabase
          .from('platform_settings')
          .select('value')
          .eq('key', 'shop_inventory_defaults')
          .maybeSingle(),
      ]);

      setConfigs(map);

      let defaultMpLimit = 5;
      if (
        shopDefaultsRes.data?.value &&
        typeof shopDefaultsRes.data.value === 'object'
      ) {
        const valObj = shopDefaultsRes.data.value as Record<string, unknown>;
        if (typeof valObj.free_tier_limit === 'number') {
          defaultMpLimit = valObj.free_tier_limit;
        } else if (typeof valObj.max_marketplace_items === 'number') {
          defaultMpLimit = valObj.max_marketplace_items;
        }
      }

      if (freePlanRes.data) {
        const row = freePlanRes.data as Record<string, unknown>;
        // max_marketplace_items / max_real_estate_listings live in entitlements (no such columns).
        const ent =
          row.entitlements && typeof row.entitlements === 'object'
            ? (row.entitlements as Record<string, unknown>)
            : {};
        setFreeTierSnapshot({
          planName: String(row.name || 'Default Free Plan'),
          maxMarketplaceItems:
            typeof ent.max_marketplace_items === 'number'
              ? ent.max_marketplace_items
              : defaultMpLimit,
          monthlyBulletinPosts:
            typeof row.monthly_bulletin_posts === 'number'
              ? row.monthly_bulletin_posts
              : 1,
          maxRealEstateListings:
            typeof ent.max_real_estate_listings === 'number'
              ? ent.max_real_estate_listings
              : 0,
        });
      }
    } catch {
      notify('Could not refresh Pay-Per configurations.', 'error');
    } finally {
      setIsLoading(false);
    }
  }, [notify]);

  const loadOrders = useCallback(async () => {
    setIsLoadingOrders(true);
    try {
      const { data, error } = await supabase
        .from('pay_per_orders')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);

      if (!error && Array.isArray(data)) {
        const normalized: PayPerOrderRow[] = data.map((raw) => {
          const row = raw as Record<string, unknown>;
          return {
            id: String(row.id || ''),
            user_id: String(row.user_id || ''),
            module_key: (row.module_key as PayPerModuleKey) || 'marketplace_item',
            target_table:
              (row.target_table as PayPerOrderRow['target_table']) ||
              'marketplace_products',
            target_id: String(row.target_id || ''),
            duration_days: Number(row.duration_days) || 7,
            quote_breakdown: (row.quote_breakdown ||
              {}) as unknown as PayPerOrderRow['quote_breakdown'],
            amount_inr: Number(row.amount_inr) || 0,
            payment_method:
              row.payment_method === 'manual' ? 'manual' : 'upi',
            upi_utr_ref: row.upi_utr_ref ? String(row.upi_utr_ref) : null,
            status:
              (row.status as PayPerOrderRow['status']) ||
              'pending_verification',
            starts_at: row.starts_at ? String(row.starts_at) : null,
            ends_at:
              row.ends_at
                ? String(row.ends_at)
                : row.paid_until
                  ? String(row.paid_until)
                  : null,
            reviewed_by: row.reviewed_by ? String(row.reviewed_by) : null,
            reviewed_at: row.reviewed_at ? String(row.reviewed_at) : null,
            rejection_reason:
              row.rejection_reason
                ? String(row.rejection_reason)
                : row.review_notes
                  ? String(row.review_notes)
                  : null,
            created_at: String(row.created_at || new Date().toISOString()),
            updated_at: String(row.updated_at || row.created_at || new Date().toISOString()),
          };
        });
        setOrders(normalized);
      }
    } catch {
      // Non-blocking if table not yet queried
    } finally {
      setIsLoadingOrders(false);
    }
  }, []);

  useEffect(() => {
    void loadConfigsAndSynergy();
    void loadOrders();
  }, [loadConfigsAndSynergy, loadOrders]);

  useEffect(() => {
    if (initialOpenOrdersDrawer) {
      setOrdersDrawerOpen(true);
    }
  }, [initialOpenOrdersDrawer]);

  const closeOrdersDrawer = useCallback(() => {
    setOrdersDrawerOpen(false);
  }, []);

  useModalLock(ordersDrawerOpen, closeOrdersDrawer);

  // Android / mobile back-button guard for Orders drawer
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (ordersDrawerOpen && !ordersDrawerPushedRef.current) {
      window.history.pushState({ ddPayPerOrdersDrawer: true }, '');
      ordersDrawerPushedRef.current = true;
    } else if (!ordersDrawerOpen && ordersDrawerPushedRef.current) {
      ordersDrawerPushedRef.current = false;
    }

    const onPopState = () => {
      if (ordersDrawerOpen) {
        ordersDrawerPushedRef.current = false;
        setOrdersDrawerOpen(false);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [ordersDrawerOpen]);

  const executeToggleModuleEnabled = async (moduleKey: PayPerModuleKey) => {
    const current = configs[moduleKey];
    const nextEnabled = !current.is_enabled;
    setSavingKey(`toggle:${moduleKey}`);

    try {
      const payload = {
        ...serializePayPerConfigForDb({
          ...current,
          is_enabled: nextEnabled,
        }),
        updated_at: new Date().toISOString(),
      };

      const { data: savedRow, error } = await supabase
        .from('pay_per_pricing_configs')
        .upsert(payload, { onConflict: 'module_key' })
        .select('*')
        .single();

      if (error || !savedRow) {
        notify(
          error?.message ||
            'Failed to update Pay-Per module status.',
          'error'
        );
        return;
      }

      const normalizedSaved = normalizePayPerPricingConfig(
        savedRow as Record<string, unknown>,
        moduleKey
      );
      setConfigs((prev) => ({
        ...prev,
        [moduleKey]: normalizedSaved,
      }));
      notify(
        `${PAY_PER_MODULE_LABELS[moduleKey]} ${
          nextEnabled ? 'enabled' : 'disabled'
        }.`,
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Error updating module status.',
        'error'
      );
    } finally {
      setSavingKey(null);
      setPendingToggleModule(null);
    }
  };

  const handleSaveEditedConfig = async (updatedConfig: PayPerPricingConfig) => {
    const moduleKey = updatedConfig.module_key;
    setSavingKey(`save:${moduleKey}`);

    try {
      const payload = {
        ...serializePayPerConfigForDb(updatedConfig),
        updated_at: new Date().toISOString(),
      };

      const { data: savedRow, error } = await supabase
        .from('pay_per_pricing_configs')
        .upsert(payload, { onConflict: 'module_key' })
        .select('*')
        .single();

      if (error || !savedRow) {
        notify(
          error?.message ||
            'Failed to save Pay-Per configuration.',
          'error'
        );
        return;
      }

      const normalizedSaved = normalizePayPerPricingConfig(
        savedRow as Record<string, unknown>,
        moduleKey
      );
      setConfigs((prev) => ({
        ...prev,
        [moduleKey]: normalizedSaved,
      }));
      notify(
        `Saved Pay-Per rules for ${normalizedSaved.label}.`,
        'success'
      );
      setEditingModuleKey(null);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Unexpected error saving Pay-Per configuration.',
        'error'
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleApproveOrder = async (order: PayPerOrderRow) => {
    setIsReviewingOrder(true);
    try {
      const { error } = await supabase.rpc('review_pay_per_order', {
        p_order_id: order.id,
        p_decision: 'approve',
        p_notes: null,
      });

      if (error) {
        notify(error.message || 'Could not approve Pay-Per order.', 'error');
        return;
      }

      notify(
        `Order approved! Pass unlocked for ${order.duration_days} days.`,
        'success'
      );
      await loadOrders();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Error approving order.',
        'error'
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
    setRejectionSubmitAttempted(true);
    const trimmed = rejectionReason.trim();
    if (trimmed.length < 4) return;

    setIsReviewingOrder(true);
    try {
      const { error } = await supabase.rpc('review_pay_per_order', {
        p_order_id: rejectingOrder.id,
        p_decision: 'reject',
        p_notes: trimmed,
      });

      if (error) {
        notify(error.message || 'Could not reject order.', 'error');
        return;
      }

      notify('Pay-Per order rejected.', 'info');
      setRejectingOrder(null);
      await loadOrders();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Error rejecting order.',
        'error'
      );
    } finally {
      setIsReviewingOrder(false);
    }
  };

  const pendingOrderCount = useMemo(
    () => orders.filter((o) => o.status === 'pending_verification').length,
    [orders]
  );

  useEffect(() => {
    onPendingOrdersCountChange?.(pendingOrderCount);
  }, [pendingOrderCount, onPendingOrdersCountChange]);

  const filteredModules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return MODULE_ORDER.filter((moduleKey) => {
      const cfg = configs[moduleKey];
      if (statusFilter === 'enabled' && !cfg.is_enabled) return false;
      if (statusFilter === 'disabled' && cfg.is_enabled) return false;
      if (!q) return true;
      const haystack = `${cfg.label} ${
        MODULE_SUBSCRIPTION_TRIGGERS[moduleKey]
      }`.toLowerCase();
      return haystack.includes(q);
    });
  }, [configs, searchQuery, statusFilter]);

  const filteredOrders = useMemo(() => {
    if (orderStatusFilter === 'all') return orders;
    return orders.filter((o) => o.status === orderStatusFilter);
  }, [orders, orderStatusFilter]);

  const enabledCount = useMemo(
    () => MODULE_ORDER.filter((k) => configs[k]?.is_enabled).length,
    [configs]
  );

  return (
    <section
      aria-label="Pay-Per Slabs & Plan Synergy Studio"
      className="space-y-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 shadow-xs"
    >
      {/* 1. Consolidated Plan Synergy Strip (Top of Sub-Tab) */}
      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--ps-accent)]" />
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
              How Single-Item Passes Work With Subscriptions
            </span>
          </div>
          <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ps-text-muted)]">
            {freeTierSnapshot.planName} Baseline:{' '}
            <strong className="text-[var(--ps-text)]">
              {freeTierSnapshot.maxMarketplaceItems}
            </strong>{' '}
            Shop Items ·{' '}
            <strong className="text-[var(--ps-text)]">
              {freeTierSnapshot.monthlyBulletinPosts}
            </strong>{' '}
            Bulletin/mo ·{' '}
            <strong className="text-[var(--ps-text)]">
              {freeTierSnapshot.maxRealEstateListings}
            </strong>{' '}
            Properties
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
          <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-xs">
            <div className="flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>Quota-Free</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
              Active single-item passes never use up a business owner&apos;s
              monthly subscription slots for shop items, community bulletins, or
              property listings.
            </p>
          </div>

          <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-xs">
            <div className="flex items-center gap-1.5 font-bold text-[var(--ps-accent)]">
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span>Expiry-Safe</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
              Paid single-item passes stay publicly visible until their full
              paid duration ends, even if the owner&apos;s main subscription plan
              expires.
            </p>
          </div>

          <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-xs">
            <div className="flex items-center gap-1.5 font-bold text-amber-700 dark:text-amber-300">
              <Tag className="h-3.5 w-3.5 shrink-0" />
              <span>One Pass Per Property</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
              Marking a Pay-Per Real Estate listing{' '}
              <strong className="text-[var(--ps-text)]">Sold</strong> or{' '}
              <strong className="text-[var(--ps-text)]">Rented</strong> closes
              that single-property pass so it cannot be reused on a different plot.
            </p>
          </div>
        </div>
      </div>

      {/* 2. Search + Filter Pills + Refresh + Orders Queue Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-1 flex-wrap items-center gap-2 min-w-[240px]">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Pay-Per modules..."
              aria-label="Search Pay-Per modules"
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

          <div className="inline-flex items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
            {(
              [
                { id: 'all', label: `All (${MODULE_ORDER.length})` },
                { id: 'enabled', label: `Enabled (${enabledCount})` },
                {
                  id: 'disabled',
                  label: `Disabled (${MODULE_ORDER.length - enabledCount})`,
                },
              ] as Array<{ id: ModuleStatusFilter; label: string }>
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`h-7 rounded-md px-2.5 text-xs font-semibold transition cursor-pointer ${
                  statusFilter === pill.id
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOrdersDrawerOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition cursor-pointer"
          >
            <Clock className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>Pay-Per Orders</span>
            {pendingOrderCount > 0 ? (
              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-extrabold text-black">
                {pendingOrderCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => {
              void loadConfigsAndSynergy();
              void loadOrders();
            }}
            disabled={isLoading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* 3. Sleek Preview-First Module Cards (Responsive Fluid Grid) */}
      {isLoading ? (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="dd-shimmer h-56 w-full rounded-2xl" />
          ))}
        </div>
      ) : filteredModules.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-8 text-center">
          <p className="text-xs font-semibold text-[var(--ps-text)]">
            No Pay-Per modules match your current filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setStatusFilter('all');
            }}
            className="mt-2 inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {filteredModules.map((moduleKey) => {
            const cfg = configs[moduleKey];
            const isRealEstate =
              moduleKey === 'real_estate_sale' ||
              moduleKey === 'real_estate_rent';
            const isToggling = savingKey === `toggle:${moduleKey}`;
            const enabledBoostCount = cfg.addons.filter(
              (a) => a.enabled !== false
            ).length;
            const featureChips = summarizePayPerIncludedFeatures(
              moduleKey,
              cfg.included_features
            );

            // Dynamic trigger detail with live Free Tier quota when applicable
            const dynamicTriggerTag =
              moduleKey === 'marketplace_item'
                ? `${MODULE_SUBSCRIPTION_TRIGGERS[moduleKey]} (> ${freeTierSnapshot.maxMarketplaceItems} items)`
                : moduleKey === 'bulletin_post'
                  ? `${MODULE_SUBSCRIPTION_TRIGGERS[moduleKey]} (> ${freeTierSnapshot.monthlyBulletinPosts}/mo)`
                  : MODULE_SUBSCRIPTION_TRIGGERS[moduleKey];

            return (
              <div
                key={moduleKey}
                className="flex min-w-0 flex-col justify-between rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-4 transition hover:border-[var(--ps-accent)]/50"
              >
                <div className="space-y-3">
                  {/* Card Header: Icon + Title + Status pill + Quick Toggle */}
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)]">
                        {getModuleIcon(moduleKey)}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                              cfg.is_enabled
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {cfg.is_enabled ? 'ENABLED' : 'DISABLED'}
                          </span>
                        </div>
                        <h3 className="mt-1 truncate text-sm font-bold text-[var(--ps-text)]">
                          {cfg.label}
                        </h3>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isToggling}
                      onClick={() => setPendingToggleModule(moduleKey)}
                      aria-label={`Toggle ${cfg.label}`}
                      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-bold transition cursor-pointer ${
                        cfg.is_enabled
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {isToggling ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <span
                          className={`h-2 w-2 rounded-full ${
                            cfg.is_enabled ? 'bg-emerald-500' : 'bg-neutral-400'
                          }`}
                        />
                      )}
                      <span>{cfg.is_enabled ? 'Active' : 'Enable'}</span>
                    </button>
                  </div>

                  {/* Subscription Trigger Tag */}
                  <div className="flex items-center gap-1.5 rounded-lg border border-[var(--ps-accent)]/25 bg-[var(--ps-accent-soft)]/50 px-2.5 py-1.5 text-[11px] font-semibold text-[var(--ps-text)]">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
                    <span className="truncate">{dynamicTriggerTag}</span>
                  </div>

                  {/* Compact Read-Only Summary Chips */}
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-1 font-medium text-[var(--ps-text)]">
                      <Clock className="h-3 w-3 text-[var(--ps-accent)]" />
                      <span>{formatSlabRangeSummary(cfg)}</span>
                    </span>

                    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-1 font-medium text-[var(--ps-text)]">
                      <IndianRupee className="h-3 w-3 text-[var(--ps-accent)]" />
                      <span>
                        Price Limits: ₹{cfg.min_cap_inr.toLocaleString('en-IN')} –{' '}
                        {cfg.max_cap_inr != null
                          ? `₹${cfg.max_cap_inr.toLocaleString('en-IN')}`
                          : 'No Max'}
                      </span>
                    </span>

                    {isRealEstate ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-1 font-medium text-[var(--ps-text)]">
                        <Layers className="h-3 w-3 text-[var(--ps-accent)]" />
                        <span>
                          {cfg.price_bands.length} Value ·{' '}
                          {cfg.area_bands_sqft.length} Area Bands
                        </span>
                      </span>
                    ) : null}

                    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-1 font-medium text-[var(--ps-text)]">
                      <Sparkles className="h-3 w-3 text-[var(--ps-accent)]" />
                      <span>
                        {enabledBoostCount} Add-On Extra
                        {enabledBoostCount === 1 ? '' : 's'}
                      </span>
                    </span>
                  </div>

                  {/* Compact Included Features & Limits Summary Strip */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Included Features &amp; Limits
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditorInitialSection('included_features');
                          setEditingModuleKey(moduleKey);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                      >
                        <Sliders className="h-3 w-3" />
                        <span>Edit Features</span>
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {featureChips.map((chip) => (
                        <span
                          key={chip}
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="h-3 w-3 shrink-0" />
                          <span>{chip}</span>
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Compact Duration Slab Pills Preview */}
                  <div className="flex flex-wrap gap-1.5">
                    {cfg.duration_slabs.map((slab) => {
                      const isDef = Boolean(slab.is_default ?? slab.is_popular);
                      return (
                        <span
                          key={slab.id || slab.days}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] ${
                            isDef
                              ? 'border-[var(--ps-accent)]/40 bg-[var(--ps-surface)] font-bold text-[var(--ps-text)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          <span>{slab.days}d:</span>
                          <strong className="font-mono text-[var(--ps-text)]">
                            ₹{slab.price_inr.toLocaleString('en-IN')}
                          </strong>
                        </span>
                      );
                    })}
                  </div>
                </div>

                {/* Action Footer */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      setEditorInitialSection('simulator');
                      setEditingModuleKey(moduleKey);
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition cursor-pointer"
                  >
                    <Calculator className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>Price Preview</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEditorInitialSection('basics');
                      setEditingModuleKey(moduleKey);
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-90 transition cursor-pointer"
                  >
                    <Settings2 className="h-3.5 w-3.5" />
                    <span>Configure Pass Rules</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Quick Enable/Disable ConfirmDialog */}
      <ConfirmDialog
        isOpen={Boolean(pendingToggleModule)}
        title={
          pendingToggleModule
            ? `${
                configs[pendingToggleModule]?.is_enabled ? 'Disable' : 'Enable'
              } ${configs[pendingToggleModule]?.label}?`
            : 'Toggle Pay-Per Module?'
        }
        description={
          pendingToggleModule
            ? configs[pendingToggleModule]?.is_enabled
              ? `Disabling ${configs[pendingToggleModule]?.label} prevents new single-item pass purchases for this category. Existing paid passes stay live until their paid duration finishes.`
              : `Enabling ${configs[pendingToggleModule]?.label} allows owners to buy single-item passes using your configured durations, included features, and price limits.`
            : ''
        }
        confirmLabel={
          pendingToggleModule && configs[pendingToggleModule]?.is_enabled
            ? 'Disable Module'
            : 'Enable Module'
        }
        cancelLabel="Cancel"
        variant={
          pendingToggleModule && configs[pendingToggleModule]?.is_enabled
            ? 'danger'
            : 'info'
        }
        loading={
          pendingToggleModule
            ? savingKey === `toggle:${pendingToggleModule}`
            : false
        }
        onConfirm={() => {
          if (pendingToggleModule) {
            void executeToggleModuleEnabled(pendingToggleModule);
          }
        }}
        onCancel={() => setPendingToggleModule(null)}
      />

      {/* Renovated 4-Section Pay-Per Editor Modal */}
      <PayPerConfigEditorModal
        isOpen={Boolean(editingModuleKey)}
        config={editingModuleKey ? configs[editingModuleKey] : null}
        initialSection={editorInitialSection}
        isSaving={
          editingModuleKey ? savingKey === `save:${editingModuleKey}` : false
        }
        onClose={() => setEditingModuleKey(null)}
        onSave={handleSaveEditedConfig}
      />

      {/* Slide-Over Drawer: Pay-Per Orders Verification Queue */}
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
                    Verify payment references or Hub Desk cash receipts to
                    activate single-item passes immediately.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeOrdersDrawer}
                  aria-label="Close orders drawer"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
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
                      Submitted Marketplace, Bulletin, and Real Estate single-item
                      pass orders appear here for 1-click approval.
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
                              {order.target_id
                                ? `Item #${order.target_id.slice(0, 8)}`
                                : 'Property Pass · not used yet'}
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
                                Ref: {order.upi_utr_ref}
                              </span>
                            ) : null}
                          </div>

                          {qb.price_band_label || qb.area_band_label ? (
                            <div className="text-[11px] text-[var(--ps-text-muted)]">
                              Base ₹{String(qb.base_slab_inr ?? 0)}
                              {qb.price_band_label
                                ? ` + Value (${String(qb.price_band_label)}: ₹${String(qb.price_band_inr ?? 0)})`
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
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Approve &amp; Activate</span>
                            </button>
                            <button
                              type="button"
                              disabled={isReviewingOrder}
                              onClick={() => handleOpenRejectModal(order)}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              <span>Reject</span>
                            </button>
                          </div>
                        ) : order.ends_at ? (
                          <div className="text-[11px] text-[var(--ps-text-muted)]">
                            Active Until:{' '}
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
                  ? ` · Ref: ${rejectingOrder.upi_utr_ref}`
                  : ''
              })`
            : ''
        }
        isDirty={rejectionReason.trim().length > 0}
        isValid={rejectionReason.trim().length >= 4}
        validationSummary={
          rejectionReason.trim().length < 4
            ? [
                'Please provide a clear rejection reason (at least 4 characters).',
              ]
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
            placeholder="e.g., Payment reference not found in bank statement or amount mismatch."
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

export default PayPerMonetizationStudio;
