'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Banknote,
  Clock,
  CreditCard,
  ExternalLink,
  Lock,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Sparkles,
  Store,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react';
import {
  CustomSelect,
  type CustomSelectOptionItem,
} from '@/components/ui/CustomSelect';
import { PosReceiptModal } from '@/components/workspaces/pos/PosReceiptModal';
import { PosRecentReceiptsDrawer } from '@/components/workspaces/pos/PosRecentReceiptsDrawer';
import { PosShiftModal } from '@/components/workspaces/pos/PosShiftModal';
import {
  formatPosInr,
  inferDefaultPosVertical,
  type PosCompletedSalePayload,
  type PosRegisterShift,
  type PosVerticalMode,
} from '@/lib/pos/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { useOwnerCapabilities } from '@/lib/subscriptions/entitlements';

export interface OwnerPosListingRef {
  id: string;
  title: string;
  locality?: string;
  hubId?: string | null;
  listingVertical?: string | null;
  phone?: string | null;
  ownerId?: string | null;
}

export interface OwnerPosLauncherPanelProps {
  listings: OwnerPosListingRef[];
  operatorName: string;
  isStaffMode?: boolean;
  initialListingId?: string | null;
  ownerId?: string | null;
  isSuperAdmin?: boolean;
  onUpgradePlan?: () => void;
}

export function OwnerPosLauncherPanel({
  listings,
  operatorName,
  isStaffMode = false,
  initialListingId = null,
  ownerId = null,
  isSuperAdmin = false,
  onUpgradePlan,
}: OwnerPosLauncherPanelProps) {
  const [selectedListingId, setSelectedListingId] = useState<string>(() => {
    if (
      initialListingId &&
      listings.some((l) => l.id === initialListingId)
    ) {
      return initialListingId;
    }
    return listings[0]?.id || '';
  });

  const activeListing = useMemo(
    () => listings.find((l) => l.id === selectedListingId) || listings[0] || null,
    [listings, selectedListingId]
  );

  const effectiveOwnerId = activeListing?.ownerId ?? ownerId ?? null;
  const ownerCaps = useOwnerCapabilities(
    effectiveOwnerId,
    activeListing?.id ?? null,
    Boolean(isSuperAdmin)
  );
  const canUsePos = Boolean(isSuperAdmin) || ownerCaps.canUsePos;

  const [activeShift, setActiveShift] = useState<PosRegisterShift | null>(null);
  const [todayReceiptsCount, setTodayReceiptsCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState(false);

  const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
  const [isReceiptsDrawerOpen, setIsReceiptsDrawerOpen] = useState(false);
  const [viewingReceipt, setViewingReceipt] =
    useState<PosCompletedSalePayload | null>(null);

  const loadPosOverview = useCallback(async (listingId: string) => {
    if (!listingId || !isSupabaseConfigured()) return;
    setIsLoading(true);
    try {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      const sinceIso = startOfDay.toISOString();

      const [shiftRes, shopCnt, restCnt, printCnt] = await Promise.all([
        supabase
          .from('pos_register_shifts')
          .select('*')
          .eq('listing_id', listingId)
          .eq('status', 'open')
          .maybeSingle(),
        supabase
          .from('shop_orders')
          .select('id', { count: 'exact', head: true })
          .eq('listing_id', listingId)
          .eq('order_source', 'pos_counter')
          .gte('created_at', sinceIso),
        supabase
          .from('restaurant_orders')
          .select('id', { count: 'exact', head: true })
          .eq('listing_id', listingId)
          .eq('order_source', 'pos_counter')
          .gte('created_at', sinceIso),
        supabase
          .from('print_orders')
          .select('id', { count: 'exact', head: true })
          .eq('listing_id', listingId)
          .eq('order_source', 'pos_counter')
          .gte('created_at', sinceIso),
      ]);

      setActiveShift(
        !shiftRes.error && shiftRes.data
          ? (shiftRes.data as PosRegisterShift)
          : null
      );
      setTodayReceiptsCount(
        (shopCnt.count || 0) + (restCnt.count || 0) + (printCnt.count || 0)
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeListing?.id && canUsePos) {
      void loadPosOverview(activeListing.id);
    }
  }, [activeListing?.id, canUsePos, loadPosOverview]);

  const listingOptions: CustomSelectOptionItem[] = useMemo(
    () =>
      listings.map((l) => ({
        value: l.id,
        label: l.title,
        description: l.locality || 'Lamka',
      })),
    [listings]
  );

  const defaultMode: PosVerticalMode = useMemo(
    () => inferDefaultPosVertical(activeListing?.listingVertical),
    [activeListing?.listingVertical]
  );

  const expectedDrawerCashInr = useMemo(() => {
    if (!activeShift) return 0;
    return (
      Math.round(
        (Number(activeShift.opening_cash_inr || 0) +
          Number(activeShift.expected_cash_inr || 0)) *
          100
      ) / 100
    );
  }, [activeShift]);

  const buildPosHref = (mode?: PosVerticalMode) => {
    const qs = new URLSearchParams();
    if (activeListing?.id) qs.set('listing', activeListing.id);
    if (mode) qs.set('mode', mode);
    const query = qs.toString();
    return query ? `/workspace/pos?${query}` : '/workspace/pos';
  };

  if (!ownerCaps.isLoading && !canUsePos) {
    return (
      <div
        data-testid="owner-pos-upgrade-gate-card"
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 sm:p-8 text-center space-y-4"
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/12 text-amber-600 dark:text-amber-400">
          <Lock className="h-6 w-6" />
        </div>
        <div className="space-y-1.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
            Active Plan: {ownerCaps.planName}
          </span>
          <h3 className="text-base sm:text-lg font-extrabold text-[var(--ps-text)]">
            Point of Sale (POS) Counter Locked
          </h3>
          <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] max-w-md mx-auto">
            {isStaffMode
              ? 'Managed by Business Owner — Contact owner to upgrade plan so staff can bill walk-ins on the POS counter, scan barcodes, and print 80mm thermal receipts.'
              : 'Upgrade your subscription plan to unlock the Point of Sale (POS) Counter, HID barcode scanning, cash drawer shift reconciliation, and 80mm / WhatsApp receipts.'}
          </p>
        </div>
        {!isStaffMode && (
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {onUpgradePlan ? (
              <button
                type="button"
                onClick={onUpgradePlan}
                data-testid="owner-pos-upgrade-btn"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-4 text-xs font-extrabold shadow-xs hover:opacity-95 cursor-pointer"
              >
                <Sparkles className="h-4 w-4" />
                <span>Upgrade Plan or Start Free Trial</span>
              </button>
            ) : null}
            <Link
              href="/pricing"
              data-testid="owner-pos-pricing-link"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
            >
              <span>Compare Plans on /pricing</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}
      </div>
    );
  }

  if (!activeListing) {
    return (
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center space-y-2">
        <Store className="mx-auto h-7 w-7 text-[var(--ps-text-muted)]" />
        <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
          No Active Business Linked Yet
        </h3>
        <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
          {isStaffMode
            ? 'Accept an active business staff delegation invite to operate the Point-of-Sale counter.'
            : 'Create a Shop, Restaurant, or Print listing first to bill walk-in customers on the POS terminal.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Action Bar */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-base font-extrabold text-[var(--ps-text)]">
              Unified Multi-Vertical POS Counter
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)]">
              Launch full-screen billing for zero-cramp mobile &amp; tablet
              counter checkout, manage cash drawer shifts, and reprint 80mm /
              WhatsApp receipts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadPosOverview(activeListing.id)}
              disabled={isLoading}
              aria-label="Refresh POS status"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`}
              />
            </button>
            <Link
              href={buildPosHref(defaultMode)}
              data-testid="owner-launch-fullscreen-pos-btn"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-4 text-xs font-extrabold shadow-xs hover:opacity-95"
            >
              <ExternalLink className="h-4 w-4" />
              <span>Open Full-Screen POS</span>
            </Link>
          </div>
        </div>

        {listings.length > 1 && (
          <div className="max-w-sm">
            <CustomSelect
              options={listingOptions}
              value={activeListing.id}
              onChange={setSelectedListingId}
              ariaLabel="Select business for POS operations"
              placeholder="Select Business…"
              size="sm"
            />
          </div>
        )}
      </div>

      {/* Live Cash Register Shift & Quick Actions */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                activeShift ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
              {activeShift
                ? 'Cash Register Shift Open'
                : 'No Cash Register Shift Open'}
            </h3>
            {activeShift && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                <Clock className="h-3 w-3" />
                <span>
                  Since{' '}
                  {new Date(activeShift.opened_at).toLocaleTimeString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsShiftModalOpen(true)}
              data-testid="owner-pos-shift-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-extrabold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <Wallet className="h-4 w-4 text-[var(--ps-accent)]" />
              <span>
                {activeShift ? 'Close & Reconcile Shift' : 'Open Register Shift'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIsReceiptsDrawerOpen(true)}
              data-testid="owner-pos-receipts-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-extrabold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <Receipt className="h-4 w-4 text-[var(--ps-accent)]" />
              <span>Recent Receipts ({todayReceiptsCount} today)</span>
            </button>
          </div>
        </div>

        {activeShift && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
              <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                <Banknote className="h-3 w-3" />
                <span>Expected Drawer</span>
              </p>
              <p className="mt-0.5 font-mono text-base font-black text-[var(--ps-text)] tabular-nums">
                {formatPosInr(expectedDrawerCashInr)}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
              <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                <QrCode className="h-3 w-3" />
                <span>UPI Sales</span>
              </p>
              <p className="mt-0.5 font-mono text-base font-black text-[var(--ps-text)] tabular-nums">
                {formatPosInr(activeShift.expected_upi_inr)}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
              <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                <CreditCard className="h-3 w-3" />
                <span>Card Sales</span>
              </p>
              <p className="mt-0.5 font-mono text-base font-black text-[var(--ps-text)] tabular-nums">
                {formatPosInr(activeShift.expected_card_inr)}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
              <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                <Receipt className="h-3 w-3" />
                <span>Shift Receipts</span>
              </p>
              <p className="mt-0.5 font-mono text-base font-black text-[var(--ps-text)] tabular-nums">
                {activeShift.sales_count}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Mode Quick-Launch Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {(
          [
            {
              mode: 'shop' as const,
              title: 'Retail Shop POS',
              desc: '1-tap catalogue & vault billing with atomic live stock deduction.',
              icon: Store,
            },
            {
              mode: 'restaurant' as const,
              title: 'Restaurant & Café POS',
              desc: 'Dine-In / Takeaway toggle, table/token tags & fast menu billing.',
              icon: UtensilsCrossed,
            },
            {
              mode: 'print' as const,
              title: 'Print Desk POS',
              desc: 'Walk-in pages × copies, B&W/Color, duplex, binding & lamination.',
              icon: Printer,
            },
          ] as const
        ).map((card) => {
          const Icon = card.icon;
          const isPrimary = defaultMode === card.mode;
          return (
            <Link
              key={card.mode}
              href={buildPosHref(card.mode)}
              className={`group flex flex-col justify-between gap-3 rounded-2xl border p-4 transition-colors ${
                isPrimary
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-surface)] ring-1 ring-[var(--ps-accent)]/25'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-[var(--ps-accent)]'
              }`}
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
                    <Icon className="h-5 w-5" />
                  </span>
                  {isPrimary && (
                    <span className="rounded-full bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent)]">
                      Default
                    </span>
                  )}
                </div>
                <h4 className="text-sm font-extrabold text-[var(--ps-text)]">
                  {card.title}
                </h4>
                <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                  {card.desc}
                </p>
              </div>
              <div className="inline-flex min-h-[40px] items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] group-hover:border-[var(--ps-accent)]/50 group-hover:text-[var(--ps-accent)]">
                <span>Launch Counter</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </div>
            </Link>
          );
        })}
      </div>

      {/* Shift Modal, Recent Receipts Drawer & Receipt Reprint Modal */}
      <PosShiftModal
        isOpen={isShiftModalOpen}
        onClose={() => setIsShiftModalOpen(false)}
        listingId={activeListing.id}
        listingTitle={activeListing.title}
        hubId={activeListing.hubId ?? null}
        activeShift={activeShift}
        onShiftUpdated={(next) => setActiveShift(next)}
      />

      <PosRecentReceiptsDrawer
        isOpen={isReceiptsDrawerOpen}
        onClose={() => setIsReceiptsDrawerOpen(false)}
        listingId={activeListing.id}
        listingTitle={activeListing.title}
        listingLocality={activeListing.locality}
        listingPhone={activeListing.phone ?? null}
        cashierName={operatorName}
        onSelectReceipt={(sale) => {
          setViewingReceipt(sale);
        }}
      />

      <PosReceiptModal
        sale={viewingReceipt}
        mode="reprint"
        onClose={() => setViewingReceipt(null)}
      />
    </div>
  );
}

export default OwnerPosLauncherPanel;
