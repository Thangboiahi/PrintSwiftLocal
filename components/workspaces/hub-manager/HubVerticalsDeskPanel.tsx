'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  Printer,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  ShoppingBag,
} from 'lucide-react';
import { ResponsiveTableScroll } from '@/components/ui/ResponsiveTableWrapper';
import { toast } from '@/components/ui/ToastProvider';
import { HubCommerceGovernancePanel } from '@/components/workspaces/commerce/HubCommerceGovernancePanel';
import { HubBookingsGovernancePanel } from '@/components/workspaces/bookings/HubBookingsGovernancePanel';
import { isRealHubUuid, type ServiceHubRecord } from '@/lib/config/types';
import {
  isPrintProfileBusyPaused,
  normalizeClientPrintProfile,
} from '@/lib/print-orders/client-helpers';
import type {
  ListingPrintProfile,
  PrintCapabilities,
  PrintOrder,
} from '@/lib/print-orders/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

export type HubVerticalsTabId =
  | 'print_digital'
  | 'shop_food'
  | 'bookings_stays_bus';

export interface HubVerticalsDeskPanelProps {
  selectedHub: ServiceHubRecord;
  initialSubTab?: HubVerticalsTabId;
  onActivePrintCountChange?: (count: number) => void;
}

interface HubPrintShopRow {
  profile: ListingPrintProfile;
  listingTitle: string;
  listingLocality: string;
  draftVerified: Partial<Record<keyof PrintCapabilities, boolean>>;
  draftUpiVerified: boolean;
}

interface HubPrintOrderSlaRow
  extends Pick<
    PrintOrder,
    | 'id'
    | 'order_code'
    | 'listing_id'
    | 'job_mode'
    | 'payment_rail'
    | 'quoted_amount_inr'
    | 'payment_status'
    | 'fulfillment_status'
    | 'purge_status'
    | 'created_at'
    | 'updated_at'
  > {
  shopName: string;
}

const PRINT_CAPABILITY_CHIPS: Array<{
  key: keyof PrintCapabilities;
  label: string;
}> = [
  { key: 'bw_a4', label: 'B&W A4' },
  { key: 'color_a4', label: 'Color A4' },
  { key: 'duplex', label: 'Duplex' },
  { key: 'a3_large', label: 'A3' },
  { key: 'legal_paper', label: 'Legal Paper' },
  { key: 'booklet_printing', label: 'Booklet Printing' },
  { key: 'spiral_binding', label: 'Spiral & Hard Binding' },
  { key: 'lamination', label: 'Lamination' },
  { key: 'custom_digital_jobs', label: 'Custom Digital & Design' },
  { key: 'sealed_envelope', label: 'Sealed Privacy Envelope' },
];

const SLA_DELAY_MS = 24 * 60 * 60 * 1000;

function formatInr(amount: number | null | undefined): string {
  const n = Number(amount ?? 0);
  if (!Number.isFinite(n)) return '₹0';
  return `₹${n.toLocaleString('en-IN', {
    minimumFractionDigits: n % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatPaymentRailLabel(rail: string): string {
  switch (rail) {
    case 'platform_escrow':
      return 'Protected UPI';
    case 'direct_shop_upi':
      return 'Direct Shop UPI';
    case 'direct_counter':
      return 'Pay at Counter';
    default:
      return rail.replace(/_/g, ' ');
  }
}

function formatPurgeStatusLabel(status: string): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'purged':
      return {
        label: 'Auto-Cleaned (48h)',
        className:
          'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
      };
    case 'scheduled':
      return {
        label: 'Cleanup Queued',
        className:
          'border-amber-500/30 bg-amber-500/12 text-amber-800 dark:text-amber-300',
      };
    default:
      return {
        label: 'Encrypted Active (48h TTL)',
        className:
          'border-sky-500/30 bg-sky-500/12 text-sky-700 dark:text-sky-300',
      };
  }
}

function hasPendingPrintVerification(row: HubPrintShopRow): boolean {
  const caps = row.profile.capabilities;
  const verified = row.profile.verified_capabilities || {};
  const hasUnverifiedCap = PRINT_CAPABILITY_CHIPS.some(
    ({ key }) => Boolean(caps[key]) && !Boolean(verified[key])
  );
  const hasUnverifiedUpi =
    Boolean(row.profile.payment_policy.shop_upi_id) &&
    !row.profile.payment_policy.shop_upi_verified;
  return hasUnverifiedCap || hasUnverifiedUpi;
}

export function HubVerticalsDeskPanel({
  selectedHub,
  initialSubTab = 'print_digital',
  onActivePrintCountChange,
}: HubVerticalsDeskPanelProps) {
  const [activeSubTab, setActiveSubTab] =
    useState<HubVerticalsTabId>(initialSubTab);

  useEffect(() => {
    setActiveSubTab(initialSubTab);
  }, [initialSubTab]);

  const [shopRows, setShopRows] = useState<HubPrintShopRow[]>([]);
  const [printOrders, setPrintOrders] = useState<HubPrintOrderSlaRow[]>([]);
  const [loadingPrint, setLoadingPrint] = useState(true);
  const [savingShopId, setSavingShopId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(0);

  // Filters for Print & Digital Section A
  const [shopSearch, setShopSearch] = useState('');
  const [shopFilter, setShopFilter] = useState<
    'all' | 'needs_verification' | 'accepting' | 'paused'
  >('all');

  // Filters for Print & Digital Section B
  const [orderSearch, setOrderSearch] = useState('');
  const [orderFilter, setOrderFilter] = useState<
    'all' | 'sla_delay' | 'in_progress' | 'ready' | 'completed'
  >('all');

  useEffect(() => {
    queueMicrotask(() => {
      setNowMs(Date.now());
    });
  }, []);

  const loadPrintGovernance = useCallback(async () => {
    const hubId = selectedHub.id;
    if (!hubId || !isRealHubUuid(hubId) || !isSupabaseConfigured()) {
      setLoadingPrint(false);
      return;
    }

    setLoadingPrint(true);
    try {
      // Metadata-only queries: listing_print_profiles, print_orders (metadata columns only), listings.
      const [profilesRes, ordersRes, listingsRes] = await Promise.all([
        Promise.resolve(
          supabase
            .from('listing_print_profiles')
            .select('*, listings:listing_id(id, title, locality)')
            .eq('hub_id', hubId)
            .order('updated_at', { ascending: false })
            .limit(120)
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('print_orders')
            .select(
              'id, order_code, listing_id, job_mode, payment_rail, quoted_amount_inr, payment_status, fulfillment_status, purge_status, created_at, updated_at'
            )
            .eq('hub_id', hubId)
            .order('created_at', { ascending: false })
            .limit(150)
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('listings')
            .select('id, title, locality')
            .eq('hub_id', hubId)
            .limit(250)
        ).catch(() => ({ data: [] })),
      ]);

      const listingMap = new Map<
        string,
        { title: string; locality: string }
      >();
      if (Array.isArray(listingsRes.data)) {
        for (const l of listingsRes.data as Array<Record<string, unknown>>) {
          const id = String(l.id || '');
          if (id) {
            listingMap.set(id, {
              title: String(l.title || 'Print Counter').replace(
                /^\[SAMPLE\]\s*/i,
                ''
              ),
              locality: String(l.locality || selectedHub.name),
            });
          }
        }
      }

      const mappedShops: HubPrintShopRow[] = [];
      if (Array.isArray(profilesRes.data)) {
        for (const raw of profilesRes.data as Array<Record<string, unknown>>) {
          const normalized = normalizeClientPrintProfile(raw);
          if (!normalized) continue;
          const joined = Array.isArray(raw.listings)
            ? (raw.listings[0] as Record<string, unknown> | undefined)
            : (raw.listings as Record<string, unknown> | undefined);
          const fallback = listingMap.get(normalized.listing_id);
          const title = String(
            joined?.title || fallback?.title || 'Local Print Shop'
          ).replace(/^\[SAMPLE\]\s*/i, '');
          const locality = String(
            joined?.locality || fallback?.locality || selectedHub.name
          );

          listingMap.set(normalized.listing_id, { title, locality });

          mappedShops.push({
            profile: normalized,
            listingTitle: title,
            listingLocality: locality,
            draftVerified: { ...(normalized.verified_capabilities || {}) },
            draftUpiVerified: Boolean(
              normalized.payment_policy.shop_upi_verified
            ),
          });
        }
      }
      setShopRows(mappedShops);

      const mappedOrders: HubPrintOrderSlaRow[] = [];
      if (Array.isArray(ordersRes.data)) {
        for (const raw of ordersRes.data as Array<Record<string, unknown>>) {
          const listingId = String(raw.listing_id || '');
          const shopName =
            listingMap.get(listingId)?.title || 'Local Print Counter';
          mappedOrders.push({
            id: String(raw.id || ''),
            order_code: String(raw.order_code || ''),
            listing_id: listingId,
            job_mode:
              raw.job_mode === 'custom_digital'
                ? 'custom_digital'
                : 'instant_print',
            payment_rail:
              raw.payment_rail === 'platform_escrow' ||
              raw.payment_rail === 'direct_shop_upi'
                ? raw.payment_rail
                : 'direct_counter',
            quoted_amount_inr: Number(raw.quoted_amount_inr ?? 0),
            payment_status: String(
              raw.payment_status || 'unpaid'
            ) as PrintOrder['payment_status'],
            fulfillment_status: String(
              raw.fulfillment_status || 'confirmed'
            ) as PrintOrder['fulfillment_status'],
            purge_status: String(
              raw.purge_status || 'active'
            ) as PrintOrder['purge_status'],
            created_at: String(raw.created_at || ''),
            updated_at: String(raw.updated_at || raw.created_at || ''),
            shopName,
          });
        }
      }
      setPrintOrders(mappedOrders);
      setNowMs(Date.now());

      const activePrintCount = mappedOrders.filter((o) =>
        ['confirmed', 'printing', 'ready_for_pickup'].includes(
          o.fulfillment_status
        )
      ).length;
      onActivePrintCountChange?.(activePrintCount);
    } finally {
      setLoadingPrint(false);
    }
  }, [selectedHub.id, selectedHub.name, onActivePrintCountChange]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void loadPrintGovernance();
      }
    });
    return () => {
      active = false;
    };
  }, [loadPrintGovernance]);

  const handleToggleDraftCapability = (
    listingId: string,
    key: keyof PrintCapabilities
  ) => {
    setShopRows((prev) =>
      prev.map((row) => {
        if (row.profile.listing_id !== listingId) return row;
        return {
          ...row,
          draftVerified: {
            ...row.draftVerified,
            [key]: !row.draftVerified[key],
          },
        };
      })
    );
  };

  const handleToggleDraftUpiVerified = (listingId: string) => {
    setShopRows((prev) =>
      prev.map((row) =>
        row.profile.listing_id === listingId
          ? { ...row, draftUpiVerified: !row.draftUpiVerified }
          : row
      )
    );
  };

  const handleSaveShopPrintVerification = async (row: HubPrintShopRow) => {
    setSavingShopId(row.profile.listing_id);
    try {
      const nextPaymentPolicy = {
        ...row.profile.payment_policy,
        shop_upi_verified: row.draftUpiVerified,
      };
      const nowIso = new Date().toISOString();

      if (isSupabaseConfigured()) {
        const { error } = await guardWrite(
          supabase
            .from('listing_print_profiles')
            .update({
              verified_capabilities: row.draftVerified,
              payment_policy: nextPaymentPolicy,
              updated_at: nowIso,
            })
            .eq('listing_id', row.profile.listing_id)
            .eq('hub_id', selectedHub.id)
            .select(),
          'Print shop profile'
        );
        if (error) throw new Error(error.message);
      }

      setShopRows((prev) =>
        prev.map((item) =>
          item.profile.listing_id === row.profile.listing_id
            ? {
                ...item,
                profile: {
                  ...item.profile,
                  verified_capabilities: { ...row.draftVerified },
                  payment_policy: nextPaymentPolicy,
                  updated_at: nowIso,
                },
              }
            : item
        )
      );

      toast.success(
        `Saved capability & UPI verification for ${row.listingTitle}.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to save print shop verification.'
      );
    } finally {
      setSavingShopId(null);
    }
  };

  const isOrderSlaDelayed = useCallback(
    (order: HubPrintOrderSlaRow): boolean => {
      if (!['confirmed', 'printing'].includes(order.fulfillment_status)) {
        return false;
      }
      const createdMs = Date.parse(order.created_at);
      if (Number.isNaN(createdMs) || nowMs <= 0) return false;
      return nowMs - createdMs > SLA_DELAY_MS;
    },
    [nowMs]
  );

  const filteredPrintShops = useMemo(() => {
    const q = shopSearch.trim().toLowerCase();
    return shopRows.filter((row) => {
      const paused =
        !row.profile.is_accepting_orders ||
        isPrintProfileBusyPaused(row.profile.busy_until, nowMs);
      if (
        shopFilter === 'needs_verification' &&
        !hasPendingPrintVerification(row)
      ) {
        return false;
      }
      if (shopFilter === 'accepting' && paused) return false;
      if (shopFilter === 'paused' && !paused) return false;
      if (!q) return true;
      return (
        row.listingTitle.toLowerCase().includes(q) ||
        row.listingLocality.toLowerCase().includes(q) ||
        (row.profile.payment_policy.shop_upi_id || '')
          .toLowerCase()
          .includes(q)
      );
    });
  }, [shopRows, shopFilter, shopSearch, nowMs]);

  const filteredPrintOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return printOrders.filter((ord) => {
      if (orderFilter === 'sla_delay' && !isOrderSlaDelayed(ord)) return false;
      if (
        orderFilter === 'in_progress' &&
        !['confirmed', 'printing'].includes(ord.fulfillment_status)
      ) {
        return false;
      }
      if (
        orderFilter === 'ready' &&
        !['ready_for_pickup', 'handed_to_rider'].includes(
          ord.fulfillment_status
        )
      ) {
        return false;
      }
      if (
        orderFilter === 'completed' &&
        ord.fulfillment_status !== 'collected'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        ord.order_code.toLowerCase().includes(q) ||
        ord.shopName.toLowerCase().includes(q) ||
        ord.fulfillment_status.toLowerCase().includes(q)
      );
    });
  }, [printOrders, orderFilter, orderSearch, isOrderSlaDelayed]);

  const slaDelayedOrdersCount = useMemo(
    () => printOrders.filter((o) => isOrderSlaDelayed(o)).length,
    [printOrders, isOrderSlaDelayed]
  );

  const needsVerificationCount = useMemo(
    () => shopRows.filter((r) => hasPendingPrintVerification(r)).length,
    [shopRows]
  );

  return (
    <div
      data-testid="hub-manager-panel-verticals"
      className="space-y-4 w-full min-w-0 max-w-full overflow-x-hidden"
    >
      {/* Top 3-Pill Segmented Switcher */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="hub-verticals-tab-print-digital"
            onClick={() => setActiveSubTab('print_digital')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold border transition-colors cursor-pointer ${
              activeSubTab === 'print_digital'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent shadow-2xs'
                : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <Printer className="h-3.5 w-3.5 shrink-0" />
            <span>Print &amp; Digital</span>
            {(needsVerificationCount > 0 || slaDelayedOrdersCount > 0) && (
              <span
                className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-md px-1 text-[10px] font-extrabold tabular-nums ${
                  activeSubTab === 'print_digital'
                    ? 'bg-white/20 text-[var(--btn-primary-fg)]'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {needsVerificationCount + slaDelayedOrdersCount}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="hub-verticals-tab-shop-food"
            onClick={() => setActiveSubTab('shop_food')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold border transition-colors cursor-pointer ${
              activeSubTab === 'shop_food'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent shadow-2xs'
                : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
            <span>Shop &amp; Food</span>
          </button>

          <button
            type="button"
            data-testid="hub-verticals-tab-bookings-stays-bus"
            onClick={() => setActiveSubTab('bookings_stays_bus')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold border transition-colors cursor-pointer ${
              activeSubTab === 'bookings_stays_bus'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent shadow-2xs'
                : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <Calendar className="h-3.5 w-3.5 shrink-0" />
            <span>Bookings, Stays &amp; Bus</span>
          </button>
        </div>

        {activeSubTab === 'print_digital' && (
          <button
            type="button"
            onClick={() => void loadPrintGovernance()}
            disabled={loadingPrint}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loadingPrint ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        )}
      </div>

      {/* =====================================================================
          PILL 1: PRINT & DIGITAL (Metadata-Only — Strict Document Blindness)
          ===================================================================== */}
      {activeSubTab === 'print_digital' && (
        <div className="space-y-4">
          {/* Calm Privacy Banner */}
          <div
            data-testid="hub-print-privacy-banner"
            className="flex items-center gap-2.5 rounded-xl border border-indigo-500/25 bg-indigo-500/8 px-3.5 py-2.5 text-xs text-indigo-950 dark:text-indigo-200"
          >
            <Lock className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <span className="font-semibold">
              Customer print documents are privately encrypted and cannot be
              viewed by Hub Managers.
            </span>
          </div>

          {/* Section A: Local Print Shops & Capabilities */}
          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <h3 className="text-sm font-bold text-[var(--ps-text)]">
                    Local Print Shops &amp; Capabilities ({shopRows.length})
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Verify physical printing equipment, finishing capabilities,
                    and shop UPI handles in {selectedHub.name}.
                  </p>
                </div>
              </div>
            </div>

            {/* Filter Pills + Search */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: `All (${shopRows.length})` },
                    {
                      id: 'needs_verification',
                      label: `Needs Verification (${needsVerificationCount})`,
                    },
                    { id: 'accepting', label: 'Accepting Orders' },
                    { id: 'paused', label: 'Paused' },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    data-testid={`hub-print-shop-filter-${pill.id}`}
                    onClick={() => setShopFilter(pill.id)}
                    className={`h-8 rounded-lg px-2.5 text-xs font-bold border transition-colors cursor-pointer ${
                      shopFilter === pill.id
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent'
                        : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              <div className="relative sm:w-64">
                <Search className="h-3.5 w-3.5 text-[var(--ps-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={shopSearch}
                  onChange={(e) => setShopSearch(e.target.value)}
                  placeholder="Search print shop, locality or UPI…"
                  data-testid="hub-print-shop-search-input"
                  className="w-full h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-2.5 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
              </div>
            </div>

            {loadingPrint ? (
              <div className="space-y-2 py-2">
                <div className="dd-shimmer h-24 w-full rounded-xl border border-[var(--ps-border)]" />
                <div className="dd-shimmer h-24 w-full rounded-xl border border-[var(--ps-border)]" />
              </div>
            ) : filteredPrintShops.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--ps-border)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
                No local print shops match this filter in {selectedHub.name}.
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredPrintShops.map((row) => {
                  const isPaused =
                    !row.profile.is_accepting_orders ||
                    isPrintProfileBusyPaused(row.profile.busy_until, nowMs);
                  const isSaving = savingShopId === row.profile.listing_id;

                  return (
                    <div
                      key={row.profile.listing_id}
                      data-testid={`hub-print-shop-card-${row.profile.listing_id}`}
                      className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-bold text-[var(--ps-text)]">
                              {row.listingTitle}
                            </span>
                            <span className="rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                              {row.listingLocality}
                            </span>
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                                isPaused
                                  ? 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
                                  : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {isPaused ? 'Paused' : 'Accepting Orders'}
                            </span>
                          </div>
                          <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                            Shop UPI:{' '}
                            <span className="font-mono font-semibold text-[var(--ps-text)]">
                              {row.profile.payment_policy.shop_upi_id ||
                                'Not configured'}
                            </span>
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={!row.profile.payment_policy.shop_upi_id}
                            data-testid={`hub-print-upi-toggle-${row.profile.listing_id}`}
                            onClick={() =>
                              handleToggleDraftUpiVerified(
                                row.profile.listing_id
                              )
                            }
                            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-40 ${
                              row.draftUpiVerified
                                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            <BadgeCheck className="h-3.5 w-3.5" />
                            <span>
                              {row.draftUpiVerified
                                ? 'Shop UPI Verified ✓'
                                : 'Verify Shop UPI'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={isSaving}
                            data-testid={`hub-print-save-btn-${row.profile.listing_id}`}
                            onClick={() =>
                              void handleSaveShopPrintVerification(row)
                            }
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-3 text-xs font-bold text-[var(--btn-primary-fg)] shadow-2xs hover:opacity-95 cursor-pointer disabled:opacity-50"
                          >
                            {isSaving ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Save className="h-3.5 w-3.5" />
                            )}
                            <span>Save Verification</span>
                          </button>
                        </div>
                      </div>

                      {/* 10 Declared / Verified Print Capabilities */}
                      <div className="space-y-1.5">
                        <span className="block text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Declared Print &amp; Finishing Capabilities (Click to
                          Toggle Verification)
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {PRINT_CAPABILITY_CHIPS.map(({ key, label }) => {
                            const isClaimed = Boolean(
                              row.profile.capabilities[key]
                            );
                            const isVerified = Boolean(row.draftVerified[key]);
                            return (
                              <button
                                key={key}
                                type="button"
                                data-testid={`hub-print-cap-${row.profile.listing_id}-${key}`}
                                onClick={() =>
                                  handleToggleDraftCapability(
                                    row.profile.listing_id,
                                    key
                                  )
                                }
                                className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition-colors cursor-pointer ${
                                  isVerified
                                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                                    : isClaimed
                                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] opacity-65'
                                }`}
                              >
                                {isVerified ? (
                                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                                ) : isClaimed ? (
                                  <Clock className="h-3 w-3 shrink-0" />
                                ) : (
                                  <Check className="h-3 w-3 shrink-0 opacity-40" />
                                )}
                                <span>{label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section B: Hub Print Orders SLA Monitor (Metadata-Only) */}
          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Printer className="h-4 w-4 text-theme-primary" />
                <div>
                  <h3 className="text-sm font-bold text-[var(--ps-text)]">
                    Hub Print Orders SLA Monitor — Metadata-Only (
                    {printOrders.length})
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Track turnaround SLA and automatic 48h document cleanup
                    status without viewing private customer files.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: `All (${printOrders.length})` },
                    {
                      id: 'sla_delay',
                      label: `> 24h Delay (${slaDelayedOrdersCount})`,
                    },
                    { id: 'in_progress', label: 'Confirmed / Printing' },
                    { id: 'ready', label: 'Ready / Handed' },
                    { id: 'completed', label: 'Collected' },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    data-testid={`hub-print-order-filter-${pill.id}`}
                    onClick={() => setOrderFilter(pill.id)}
                    className={`h-8 rounded-lg px-2.5 text-xs font-bold border transition-colors cursor-pointer ${
                      orderFilter === pill.id
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent'
                        : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              <div className="relative sm:w-64">
                <Search className="h-3.5 w-3.5 text-[var(--ps-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Search order code or print shop…"
                  data-testid="hub-print-order-search-input"
                  className="w-full h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-2.5 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
              </div>
            </div>

            <ResponsiveTableScroll stackOnMobile>
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--ps-border)] text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    <th className="py-2.5 pr-3">Order Code</th>
                    <th className="py-2.5 pr-3">Shop</th>
                    <th className="py-2.5 pr-3">Job Type</th>
                    <th className="py-2.5 pr-3">Payment Method</th>
                    <th className="py-2.5 pr-3">Amount</th>
                    <th className="py-2.5 pr-3">Order Status</th>
                    <th className="py-2.5 pr-3">File Cleanup Status</th>
                    <th className="py-2.5">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ps-border)]/70">
                  {filteredPrintOrders.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="py-8 text-center text-xs text-[var(--ps-text-muted)]"
                      >
                        No print orders match this filter in {selectedHub.name}.
                      </td>
                    </tr>
                  ) : (
                    filteredPrintOrders.map((ord) => {
                      const delayed = isOrderSlaDelayed(ord);
                      const purgeMeta = formatPurgeStatusLabel(
                        ord.purge_status
                      );

                      return (
                        <tr
                          key={ord.id}
                          data-testid={`hub-print-order-row-${ord.order_code}`}
                          className="hover:bg-[var(--ps-bg)]/50"
                        >
                          <td className="py-2.5 pr-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-[var(--ps-text)]">
                                {ord.order_code}
                              </span>
                              {delayed && (
                                <span
                                  data-testid={`hub-print-sla-badge-${ord.order_code}`}
                                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-800 dark:text-amber-300"
                                >
                                  <AlertTriangle className="h-3 w-3" />
                                  <span>&gt; 24h Delay</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 font-semibold text-[var(--ps-text)]">
                            {ord.shopName}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span className="rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                              {ord.job_mode === 'custom_digital'
                                ? 'Custom Digital'
                                : 'Instant Print'}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-[var(--ps-text-muted)] font-semibold">
                            {formatPaymentRailLabel(ord.payment_rail)}
                          </td>
                          <td className="py-2.5 pr-3 font-mono font-bold text-[var(--ps-text)]">
                            {formatInr(ord.quoted_amount_inr)}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--ps-text)]">
                              {ord.fulfillment_status.replace(/_/g, ' ')}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${purgeMeta.className}`}
                            >
                              {purgeMeta.label}
                            </span>
                          </td>
                          <td className="py-2.5 whitespace-nowrap text-[11px] text-[var(--ps-text-muted)]">
                            {formatDateTime(ord.created_at)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </ResponsiveTableScroll>
          </section>
        </div>
      )}

      {/* =====================================================================
          PILL 2: SHOP & FOOD
          ===================================================================== */}
      {activeSubTab === 'shop_food' && (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs">
          <HubCommerceGovernancePanel
            hubId={selectedHub.id}
            hubName={selectedHub.name}
          />
        </div>
      )}

      {/* =====================================================================
          PILL 3: BOOKINGS, STAYS & BUS
          ===================================================================== */}
      {activeSubTab === 'bookings_stays_bus' && (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs">
          <HubBookingsGovernancePanel
            hubId={selectedHub.id}
            hubName={selectedHub.name}
          />
        </div>
      )}
    </div>
  );
}
