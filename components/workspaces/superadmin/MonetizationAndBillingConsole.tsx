'use client';

import React, { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  BadgePercent,
  CreditCard,
  IndianRupee,
  TicketPercent,
} from 'lucide-react';
import { supabase, isSupabaseConfigured } from '@/lib/supabase/client';
import { ScrollableTabRail } from '@/components/workspaces/superadmin/ScrollableTabRail';

export type MonetizationSubTab =
  | 'plans'
  | 'pay_per'
  | 'payment_policies'
  | 'promo_codes';

function MonetizationSubTabSkeleton() {
  return (
    <div
      className="space-y-4 py-1"
      aria-busy="true"
      aria-label="Loading monetization workspace"
    >
      <div className="dd-shimmer h-20 w-full rounded-2xl border border-[var(--ps-border)]" />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="dd-shimmer h-44 w-full rounded-2xl border border-[var(--ps-border)]" />
        <div className="dd-shimmer h-44 w-full rounded-2xl border border-[var(--ps-border)]" />
      </div>
    </div>
  );
}

const SubscriptionPlansBuilder = dynamic(
  () =>
    import('@/components/workspaces/superadmin/SubscriptionPlansBuilder').then(
      (m) => m.SubscriptionPlansBuilder
    ),
  { ssr: false, loading: MonetizationSubTabSkeleton }
);

const PayPerMonetizationStudio = dynamic(
  () =>
    import('@/components/workspaces/superadmin/PayPerMonetizationStudio').then(
      (m) => m.PayPerMonetizationStudio
    ),
  { ssr: false, loading: MonetizationSubTabSkeleton }
);

const PaymentMethodsMatrix = dynamic(
  () =>
    import('@/components/workspaces/superadmin/PaymentMethodsMatrix').then(
      (m) => m.PaymentMethodsMatrix
    ),
  { ssr: false, loading: MonetizationSubTabSkeleton }
);

const PromoCodesManager = dynamic(
  () =>
    import('@/components/workspaces/superadmin/PromoCodesManager').then(
      (m) => m.PromoCodesManager
    ),
  { ssr: false, loading: MonetizationSubTabSkeleton }
);

export interface MonetizationAndBillingConsoleProps {
  initialSubTab?: MonetizationSubTab;
  initialSubTabNonce?: number;
  initialOpenGatewayDrawer?: boolean;
  gatewayDrawerNonce?: number;
  initialOpenPayPerOrdersDrawer?: boolean;
  payPerOrdersDrawerNonce?: number;
  initialPendingPayPerOrders?: number;
  serverVerifiedSuperAdmin?: boolean;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

/**
 * Sprint v29d — Unified Superadmin Tab 4: Monetization & Billing
 *
 * Consolidates all revenue, pricing, payment policy, and coupon controls:
 * 1. Subscription Plans (`subscription_plans`, `subscription_plan_prices`, `shop_inventory_defaults`)
 * 2. Pay-Per Slabs (`pay_per_pricing_configs` + `pay_per_orders` queue drawer)
 * 3. Payment Policies (`payment_feature_policies` + Gateway & UPI Keys drawer)
 * 4. Promo Codes (`promo_codes`)
 */
export function MonetizationAndBillingConsole({
  initialSubTab = 'plans',
  initialSubTabNonce = 0,
  initialOpenGatewayDrawer = false,
  gatewayDrawerNonce = 0,
  initialOpenPayPerOrdersDrawer = false,
  payPerOrdersDrawerNonce = 0,
  initialPendingPayPerOrders = 0,
  serverVerifiedSuperAdmin = true,
  onNotice,
}: MonetizationAndBillingConsoleProps) {
  const [activeSubTab, setActiveSubTab] =
    useState<MonetizationSubTab>(initialSubTab);
  const [pendingPayPerOrders, setPendingPayPerOrders] = useState(
    initialPendingPayPerOrders
  );
  const [activePromosCount, setActivePromosCount] = useState<number>(0);

  useEffect(() => {
    queueMicrotask(() => setActiveSubTab(initialSubTab));
  }, [initialSubTab, initialSubTabNonce]);

  useEffect(() => {
    if (initialPendingPayPerOrders > 0) {
      queueMicrotask(() => setPendingPayPerOrders(initialPendingPayPerOrders));
    }
  }, [initialPendingPayPerOrders]);

  const refreshRailBadges = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    try {
      const [ordersRes, promosRes] = await Promise.all([
        supabase
          .from('pay_per_orders')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending_verification'),
        supabase
          .from('promo_codes')
          .select('id', { count: 'exact', head: true })
          .eq('is_active', true),
      ]);
      if (!ordersRes.error && typeof ordersRes.count === 'number') {
        setPendingPayPerOrders(ordersRes.count);
      }
      if (!promosRes.error && typeof promosRes.count === 'number') {
        setActivePromosCount(promosRes.count);
      }
    } catch {
      // Non-fatal badge fetch
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void refreshRailBadges();
    });
    return () => {
      active = false;
    };
  }, [refreshRailBadges]);

  return (
    <div className="space-y-4">
      <ScrollableTabRail
        ariaLabel="Monetization and billing sections"
        testId="monetization-billing-subtab-rail"
        activeId={activeSubTab}
        onSelect={setActiveSubTab}
        items={[
          {
            id: 'plans',
            label: 'Subscription Plans',
            icon: BadgePercent,
          },
          {
            id: 'pay_per',
            label: 'Pay-Per Slabs',
            icon: IndianRupee,
            badge:
              pendingPayPerOrders > 0 ? pendingPayPerOrders : undefined,
          },
          {
            id: 'payment_policies',
            label: 'Payment Policies',
            icon: CreditCard,
          },
          {
            id: 'promo_codes',
            label: 'Promo Codes',
            icon: TicketPercent,
            badge: activePromosCount > 0 ? activePromosCount : undefined,
          },
        ]}
      />

      {activeSubTab === 'plans' && (
        <SubscriptionPlansBuilder onNotice={onNotice} />
      )}

      {activeSubTab === 'pay_per' && (
        <PayPerMonetizationStudio
          key={`pay-per-${payPerOrdersDrawerNonce}`}
          onNotice={onNotice}
          initialOpenOrdersDrawer={initialOpenPayPerOrdersDrawer}
          onPendingOrdersCountChange={setPendingPayPerOrders}
        />
      )}

      {activeSubTab === 'payment_policies' && (
        <PaymentMethodsMatrix
          key={`payment-policies-${gatewayDrawerNonce}`}
          onNotice={onNotice}
          serverVerifiedSuperAdmin={serverVerifiedSuperAdmin}
          initialOpenGatewayDrawer={initialOpenGatewayDrawer}
        />
      )}

      {activeSubTab === 'promo_codes' && (
        <PromoCodesManager onNotice={onNotice} />
      )}
    </div>
  );
}
