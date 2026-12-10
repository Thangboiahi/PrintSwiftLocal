'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Building2,
  Clock,
  CreditCard,
  Eye,
  FileWarning,
  Flag,
  IndianRupee,
  Layers,
  MapPin,
  MousePointerClick,
  Package,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Sliders,
  Sparkles,
  Store,
  Ticket,
  TrendingUp,
  Truck,
  UserCheck,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import {
  CONSOLIDATED_VERTICAL_SWITCHES,
  isVerticalEnabled,
} from '@/lib/config/service-switches';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

type WindowDays = 7 | 30 | 90;

interface CommandCenterSummary {
  visits: number;
  unique_sessions: number;
  clicks: number;
  leads_whatsapp: number;
  active_bookings_transactions: number;
  verified_escrow_inr: number;
  pending_queues: {
    listings: number;
    partner_applications: number;
    bulletins: number;
    civic_reports: number;
    escrow_disputes: number;
    total: number;
  };
}

interface DailyPoint {
  date: string;
  label: string;
  visits: number;
  clicks: number;
  leads: number;
  transactions: number;
}

interface PillarDailyPoint {
  date: string;
  label: string;
  pick_n_drop: number;
  vehicles: number;
  subscriptions_bulletins: number;
  marketplace_leads: number;
}

interface FeatureShare {
  key: string;
  name: string;
  value: number;
}

interface FunnelStage {
  key: string;
  stage: string;
  count: number;
}

interface TopShortcut {
  target_id: string;
  root_key: string | null;
  clicks: number;
}

interface TopLocality {
  locality: string;
  events: number;
}

interface CommandCenterMetricsPayload {
  window_days: number;
  generated_at: string;
  summary: CommandCenterSummary;
  daily_series: DailyPoint[];
  pillar_breakdown: {
    daily: PillarDailyPoint[];
    totals: {
      pick_n_drop: number;
      vehicles: number;
      subscriptions_bulletins: number;
      marketplace_leads: number;
    };
  };
  feature_distribution: FeatureShare[];
  conversion_funnel: FunnelStage[];
  top_shortcuts: TopShortcut[];
  top_localities: TopLocality[];
  system_health: {
    pod_pending_purge_count: number;
    pending_manual_payments: number;
    total_analytics_rows_90d: number;
    last_event_at: string | null;
  };
}

interface LiveOpsSnapshot {
  pendingPartnerKyc: number;
  pendingListings: number;
  pendingManualUpi: number;
  openReportsDisputes: number;
  pendingBusinessClaims: number;
  expiringSubsSoon: number;
  activePaidBasePlans: number;
  activeStackableAddons: number;
  livePayPerPasses: number;
  activeStorefronts: number;
  pausedPlanLimitStorefronts: number;
  activePickNDropOrders: number;
  totalVerifiedPartners: number;
}

const EMPTY_OPS_SNAPSHOT: LiveOpsSnapshot = {
  pendingPartnerKyc: 0,
  pendingListings: 0,
  pendingManualUpi: 0,
  openReportsDisputes: 0,
  pendingBusinessClaims: 0,
  expiringSubsSoon: 0,
  activePaidBasePlans: 0,
  activeStackableAddons: 0,
  livePayPerPasses: 0,
  activeStorefronts: 0,
  pausedPlanLimitStorefronts: 0,
  activePickNDropOrders: 0,
  totalVerifiedPartners: 0,
};

export interface CommandCenterOverviewProps {
  onNavigate: (tab: string, subView?: string) => void;
  onOpenServiceSwitches?: () => void;
  localPendingCounts?: {
    listings?: number;
    verifications?: number;
    moderation?: number;
    totalListings?: number;
  };
}

const DONUT_COLORS = [
  '#2563EB',
  '#0D9488',
  '#D97706',
  '#7C3AED',
  '#E11D48',
  '#0284C7',
  '#65A30D',
  '#64748B',
];

const FUNNEL_COLORS = ['#2563EB', '#0284C7', '#0D9488', '#16A34A'];

function formatInr(val: number): string {
  return new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 0,
  }).format(Math.round(Number(val) || 0));
}

function formatCompact(val: number): string {
  const n = Number(val) || 0;
  if (n >= 100000) return `${(n / 100000).toFixed(1)}L`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

function buildFallbackMetrics(
  windowDays: WindowDays,
  localPendingCounts?: CommandCenterOverviewProps['localPendingCounts']
): CommandCenterMetricsPayload {
  const listingsPending = localPendingCounts?.listings ?? 0;
  const modPending = localPendingCounts?.moderation ?? 0;
  return {
    window_days: windowDays,
    generated_at: new Date().toISOString(),
    summary: {
      visits: 0,
      unique_sessions: 0,
      clicks: 0,
      leads_whatsapp: 0,
      active_bookings_transactions: 0,
      verified_escrow_inr: 0,
      pending_queues: {
        listings: listingsPending,
        partner_applications: 0,
        bulletins: 0,
        civic_reports: modPending,
        escrow_disputes: 0,
        total: listingsPending + modPending,
      },
    },
    daily_series: [],
    pillar_breakdown: {
      daily: [],
      totals: {
        pick_n_drop: 0,
        vehicles: 0,
        subscriptions_bulletins: 0,
        marketplace_leads: 0,
      },
    },
    feature_distribution: [],
    conversion_funnel: [
      { key: 'visit', stage: 'Page Visits', count: 0 },
      { key: 'listing_view', stage: 'Listing Clicks', count: 0 },
      { key: 'lead', stage: 'Enquiry / WhatsApp', count: 0 },
      { key: 'booking', stage: 'Bookings & Orders', count: 0 },
    ],
    top_shortcuts: [],
    top_localities: [],
    system_health: {
      pod_pending_purge_count: 0,
      pending_manual_payments: 0,
      total_analytics_rows_90d: 0,
      last_event_at: null,
    },
  };
}

async function fetchLiveOpsSnapshot(
  localPendingCounts?: CommandCenterOverviewProps['localPendingCounts']
): Promise<LiveOpsSnapshot> {
  if (!isSupabaseConfigured()) {
    return {
      ...EMPTY_OPS_SNAPSHOT,
      pendingListings: localPendingCounts?.listings ?? 0,
      openReportsDisputes: localPendingCounts?.moderation ?? 0,
      activeStorefronts: localPendingCounts?.totalListings ?? 0,
    };
  }

  const nowIso = new Date().toISOString();
  const threeDaysIso = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();

  const [
    pendingPartnersRes,
    approvedPartnersRes,
    pendingListingsRes,
    activeStorefrontsRes,
    pausedPlanLimitRes,
    pendingClaimsRes,
    pendingPaymentIntentsRes,
    pendingPayPerRes,
    livePayPerRes,
    activeOrdersRes,
    activeSubsRes,
    plansRes,
  ] = await Promise.allSettled([
    supabase
      .from('partner_applications')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending'),
    supabase
      .from('partner_applications')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'approved'),
    supabase
      .from('listings')
      .select('id', { count: 'exact', head: true })
      .in('status', ['pending', 'pending_verification', 'submitted']),
    supabase
      .from('listings')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'published')
      .or('lifecycle_status.is.null,lifecycle_status.in.(active,draining)'),
    supabase
      .from('listings')
      .select('id', { count: 'exact', head: true })
      .eq('lifecycle_status', 'plan_paused'),
    supabase
      .from('listing_claim_requests')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending'),
    supabase
      .from('payment_intents')
      .select('id', { count: 'exact', head: true })
      .in('status', ['pending_manual_review', 'submitted']),
    supabase
      .from('pay_per_orders')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending_verification'),
    supabase
      .from('pay_per_orders')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'paid')
      .neq('pass_status', 'void')
      .or(`paid_until.is.null,paid_until.gt.${nowIso}`),
    supabase
      .from('delivery_orders')
      .select('id', { count: 'exact', head: true })
      .not('status', 'in', '(delivered,completed,cancelled,expired)'),
    supabase
      .from('user_subscriptions')
      .select('id, plan_id, status, expires_at, ends_at')
      .eq('status', 'active')
      .limit(500),
    supabase
      .from('subscription_plans')
      .select('id, is_addon, is_default_free, price_inr')
      .limit(200),
  ]);

  const readCount = (
    res: PromiseSettledResult<{ count: number | null; error: unknown }>
  ): number => {
    if (res.status !== 'fulfilled' || res.value.error) return 0;
    return res.value.count ?? 0;
  };

  const planMetaMap = new Map<
    string,
    { isAddon: boolean; isDefaultFree: boolean; priceInr: number }
  >();
  if (plansRes.status === 'fulfilled' && Array.isArray(plansRes.value.data)) {
    for (const row of plansRes.value.data as Record<string, unknown>[]) {
      const id = String(row.id || '');
      if (!id) continue;
      planMetaMap.set(id, {
        isAddon: Boolean(row.is_addon),
        isDefaultFree: Boolean(row.is_default_free),
        priceInr: Number(row.price_inr) || 0,
      });
    }
  }

  let activePaidBasePlans = 0;
  let activeStackableAddons = 0;
  let expiringSubsSoon = 0;
  const nowMs = Date.now();
  const threeDaysMs = Date.parse(threeDaysIso);

  if (activeSubsRes.status === 'fulfilled' && Array.isArray(activeSubsRes.value.data)) {
    for (const sub of activeSubsRes.value.data as Record<string, unknown>[]) {
      const endRaw = (sub.expires_at ?? sub.ends_at) as string | null | undefined;
      const endMs = endRaw ? Date.parse(endRaw) : null;
      if (endMs !== null && !Number.isNaN(endMs) && endMs <= nowMs) {
        continue;
      }
      if (endMs !== null && !Number.isNaN(endMs) && endMs <= threeDaysMs) {
        expiringSubsSoon += 1;
      }
      const planMeta = planMetaMap.get(String(sub.plan_id || ''));
      if (planMeta?.isAddon) {
        activeStackableAddons += 1;
      } else if (planMeta && !planMeta.isDefaultFree && planMeta.priceInr > 0) {
        activePaidBasePlans += 1;
      }
    }
  }

  return {
    pendingPartnerKyc: readCount(pendingPartnersRes),
    pendingListings: Math.max(
      readCount(pendingListingsRes),
      localPendingCounts?.listings ?? 0
    ),
    pendingManualUpi:
      readCount(pendingPaymentIntentsRes) + readCount(pendingPayPerRes),
    openReportsDisputes: localPendingCounts?.moderation ?? 0,
    pendingBusinessClaims: readCount(pendingClaimsRes),
    expiringSubsSoon,
    activePaidBasePlans,
    activeStackableAddons,
    livePayPerPasses: readCount(livePayPerRes),
    activeStorefronts: readCount(activeStorefrontsRes),
    pausedPlanLimitStorefronts: readCount(pausedPlanLimitRes),
    activePickNDropOrders: readCount(activeOrdersRes),
    totalVerifiedPartners: readCount(approvedPartnersRes),
  };
}

export function CommandCenterOverview({
  onNavigate,
  onOpenServiceSwitches,
  localPendingCounts,
}: CommandCenterOverviewProps) {
  const { operations, paymentConfig } = useAppConfig();
  const [windowDays, setWindowDays] = useState<WindowDays>(30);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [metrics, setMetrics] = useState<CommandCenterMetricsPayload | null>(null);
  const [opsSnapshot, setOpsSnapshot] = useState<LiveOpsSnapshot>(EMPTY_OPS_SNAPSHOT);
  const [rpcNotice, setRpcNotice] = useState<string | null>(null);

  const localPendingCountsRef = useRef(localPendingCounts);
  localPendingCountsRef.current = localPendingCounts;
  const hasLoadedOnceRef = useRef(false);

  const loadMetrics = useCallback(
    async (days: WindowDays, isManualRefresh = false) => {
      if (isManualRefresh || hasLoadedOnceRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setRpcNotice(null);

      if (!isSupabaseConfigured()) {
        setMetrics(buildFallbackMetrics(days, localPendingCountsRef.current));
        setOpsSnapshot(await fetchLiveOpsSnapshot(localPendingCountsRef.current));
        hasLoadedOnceRef.current = true;
        setLoading(false);
        setRefreshing(false);
        return;
      }

      try {
        const [rpcResult, liveSnapshot] = await Promise.all([
          supabase.rpc('get_command_center_metrics', { p_days: days }),
          fetchLiveOpsSnapshot(localPendingCountsRef.current),
        ]);

        setOpsSnapshot(liveSnapshot);

        if (
          rpcResult.error ||
          !rpcResult.data ||
          typeof rpcResult.data !== 'object'
        ) {
          setMetrics(buildFallbackMetrics(days, localPendingCountsRef.current));
          setRpcNotice(
            'Traffic charts are temporarily unavailable. Live operational counters above are up to date.'
          );
        } else {
          setMetrics(rpcResult.data as CommandCenterMetricsPayload);
        }
      } catch {
        setMetrics(buildFallbackMetrics(days, localPendingCountsRef.current));
        setRpcNotice(
          'Unable to load traffic charts right now. Tap Refresh to try again.'
        );
      } finally {
        hasLoadedOnceRef.current = true;
        setLoading(false);
        setRefreshing(false);
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!active) return;
      await loadMetrics(windowDays, false);
    };
    void run();
    return () => {
      active = false;
    };
  }, [windowDays, loadMetrics]);

  const effective = useMemo(
    () => metrics ?? buildFallbackMetrics(windowDays, localPendingCounts),
    [metrics, windowDays, localPendingCounts]
  );

  const pendingCounts = useMemo(() => {
    const partnerKyc = Math.max(
      opsSnapshot.pendingPartnerKyc,
      effective.summary.pending_queues.partner_applications
    );
    const listings = Math.max(
      opsSnapshot.pendingListings,
      effective.summary.pending_queues.listings
    );
    const manualUpi = Math.max(
      opsSnapshot.pendingManualUpi,
      effective.system_health.pending_manual_payments
    );
    const reportsDisputes = Math.max(
      opsSnapshot.openReportsDisputes,
      effective.summary.pending_queues.civic_reports +
        effective.summary.pending_queues.escrow_disputes
    );
    return {
      partnerKyc,
      listings,
      manualUpi,
      reportsDisputes,
      claims: opsSnapshot.pendingBusinessClaims,
      expiringSubs: opsSnapshot.expiringSubsSoon,
      total:
        partnerKyc +
        listings +
        manualUpi +
        reportsDisputes +
        opsSnapshot.pendingBusinessClaims +
        opsSnapshot.expiringSubsSoon,
    };
  }, [opsSnapshot, effective]);

  const featureTotal = useMemo(
    () =>
      effective.feature_distribution.reduce(
        (sum, item) => sum + (Number(item.value) || 0),
        0
      ),
    [effective.feature_distribution]
  );

  const maxShortcutClicks = useMemo(
    () =>
      Math.max(
        1,
        ...effective.top_shortcuts.map((s) => Number(s.clicks) || 0)
      ),
    [effective.top_shortcuts]
  );

  const maxLocalityEvents = useMemo(
    () =>
      Math.max(
        1,
        ...effective.top_localities.map((l) => Number(l.events) || 0)
      ),
    [effective.top_localities]
  );

  const pillarTotals = effective.pillar_breakdown.totals;
  const hasDailyTraffic = effective.daily_series.some(
    (d) => d.visits > 0 || d.clicks > 0 || d.transactions > 0
  );
  const hasPillarData =
    pillarTotals.pick_n_drop +
      pillarTotals.vehicles +
      pillarTotals.subscriptions_bulletins +
      pillarTotals.marketplace_leads >
    0;

  const paymentModeLabel =
    paymentConfig.payment_mode === 'manual_only'
      ? 'Manual UPI'
      : paymentConfig.payment_mode === 'dual'
        ? 'Manual UPI + Razorpay'
        : 'Razorpay Online';

  const attentionItems = useMemo(
    () => [
      {
        id: 'partner_kyc',
        label: 'Pending Partner KYC',
        count: pendingCounts.partnerKyc,
        icon: UserCheck,
        onClick: () => onNavigate('partner_applications'),
      },
      {
        id: 'listings_media',
        label: 'Pending Listings & Media',
        count: pendingCounts.listings,
        icon: Store,
        onClick: () => onNavigate('listings'),
      },
      {
        id: 'manual_upi',
        label: 'Pending Manual UPI Proofs',
        count: pendingCounts.manualUpi,
        icon: CreditCard,
        onClick: () => onNavigate('escrow_disputes'),
      },
      {
        id: 'reports_disputes',
        label: 'Open Reports & Disputes',
        count: pendingCounts.reportsDisputes,
        icon: Flag,
        onClick: () => onNavigate('moderation_civic'),
      },
      {
        id: 'business_claims',
        label: 'Pending Business Claims',
        count: pendingCounts.claims,
        icon: Building2,
        onClick: () => onNavigate('claims'),
      },
      {
        id: 'expiring_subs',
        label: 'Subscriptions Expiring (≤ 3d)',
        count: pendingCounts.expiringSubs,
        icon: Clock,
        onClick: () => onNavigate('subscribers'),
      },
    ],
    [pendingCounts, onNavigate]
  );

  const liveVerticalCount = useMemo(
    () =>
      CONSOLIDATED_VERTICAL_SWITCHES.filter((v) =>
        isVerticalEnabled(operations, v)
      ).length,
    [operations]
  );

  return (
    <div
      data-testid="superadmin-command-center-overview"
      className="space-y-5"
    >
      {/* Top Bar: Title + Window Selector + Refresh */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--ps-accent)] shrink-0" aria-hidden="true" />
            <h2 className="text-base font-bold text-[var(--ps-text)]">
              Command Overview
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
            Pending approvals, active subscriptions, storefronts, service status, and traffic trends.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Analytics time range"
            className="inline-flex rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5"
          >
            {([7, 30, 90] as WindowDays[]).map((days) => {
              const active = windowDays === days;
              return (
                <button
                  key={days}
                  type="button"
                  onClick={() => setWindowDays(days)}
                  aria-pressed={active}
                  className={`h-8 rounded-md px-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {days}d
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => void loadMetrics(windowDays, true)}
            disabled={refreshing}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* 1. ACTION-FIRST: NEEDS ATTENTION STRIP */}
      <section
        data-testid="command-center-needs-attention"
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileWarning
              className={`h-4 w-4 shrink-0 ${
                pendingCounts.total > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
              aria-hidden="true"
            />
            <h3 className="text-sm font-bold text-[var(--ps-text)]">
              Needs Attention
            </h3>
            <span
              className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${
                pendingCounts.total > 0
                  ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {pendingCounts.total > 0 ? `${pendingCounts.total} open` : 'All clear'}
            </span>
          </div>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Tap any queue to review immediately
          </p>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="dd-shimmer h-16 rounded-xl border border-[var(--ps-border)]"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-3">
            {attentionItems.map((item) => {
              const Icon = item.icon;
              const hasPending = item.count > 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  data-testid={`attention-card-${item.id}`}
                  className={`group flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                    hasPending
                      ? 'border-amber-500/40 bg-amber-500/[0.06] hover:border-amber-500'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:border-[var(--ps-accent)]'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          hasPending
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-[var(--ps-text-muted)]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate text-[11px] font-semibold text-[var(--ps-text-muted)] group-hover:text-[var(--ps-text)]">
                        {item.label}
                      </span>
                    </div>
                    <div className="font-mono text-lg font-extrabold leading-tight text-[var(--ps-text)]">
                      {item.count}
                    </div>
                  </div>
                  <ArrowRight
                    className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--ps-accent)]"
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. CONSOLIDATED PLATFORM KPI GRID (2-col mobile / 4-col desktop) */}
      {loading ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-2.5"
            >
              <div className="dd-shimmer h-3.5 w-24 rounded" />
              <div className="dd-shimmer h-7 w-20 rounded" />
              <div className="dd-shimmer h-3 w-32 rounded" />
            </div>
          ))}
        </div>
      ) : (
        <div
          data-testid="command-center-kpi-grid"
          className="grid grid-cols-2 gap-3 lg:grid-cols-4"
        >
          {/* Active Paid Base Plans */}
          <button
            type="button"
            onClick={() => onNavigate('subscribers')}
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ps-text-muted)]">
              <span className="truncate">Active Paid Base Plans</span>
              <Layers className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-[var(--ps-text)]">
              {formatCompact(opsSnapshot.activePaidBasePlans)}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
              Active paid member plans
            </div>
          </button>

          {/* Active Stackable Add-Ons */}
          <button
            type="button"
            onClick={() => onNavigate('subscribers')}
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ps-text-muted)]">
              <span className="truncate">Active Stackable Add-Ons</span>
              <Package className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-[var(--ps-text)]">
              {formatCompact(opsSnapshot.activeStackableAddons)}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
              Boost &amp; capacity add-on packs
            </div>
          </button>

          {/* Live Pay-Per Passes */}
          <button
            type="button"
            onClick={() => onNavigate('pay_per_monetization')}
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ps-text-muted)]">
              <span className="truncate">Live Pay-Per Passes</span>
              <Ticket className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-[var(--ps-text)]">
              {formatCompact(opsSnapshot.livePayPerPasses)}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
              Active single-post &amp; boost passes
            </div>
          </button>

          {/* Active Storefronts */}
          <button
            type="button"
            onClick={() => onNavigate('listings')}
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ps-text-muted)]">
              <span className="truncate">Active Storefronts</span>
              <Store className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-[var(--ps-text)]">
              {formatCompact(opsSnapshot.activeStorefronts)}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-[var(--ps-text-muted)]">
              <span>Live published listings</span>
              {opsSnapshot.pausedPlanLimitStorefronts > 0 && (
                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                  Paused — Plan Limit: {opsSnapshot.pausedPlanLimitStorefronts}
                </span>
              )}
            </div>
          </button>

          {/* Active Pick N Drop Orders */}
          <button
            type="button"
            onClick={() => onNavigate('escrow_disputes')}
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ps-text-muted)]">
              <span className="truncate">Active Pick N Drop Orders</span>
              <Truck className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-[var(--ps-text)]">
              {formatCompact(opsSnapshot.activePickNDropOrders)}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
              Deliveries &amp; rides in progress
            </div>
          </button>

          {/* Total Verified Partners */}
          <button
            type="button"
            onClick={() => onNavigate('partner_applications')}
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ps-text-muted)]">
              <span className="truncate">Total Verified Partners</span>
              <BadgeCheck className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-[var(--ps-text)]">
              {formatCompact(opsSnapshot.totalVerifiedPartners)}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
              Approved merchants, hosts &amp; riders
            </div>
          </button>

          {/* Visits & Clicks */}
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ps-text-muted)]">
              <span className="truncate">Visits ({windowDays}d)</span>
              <Eye className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-[var(--ps-text)]">
              {formatCompact(effective.summary.visits)}
            </div>
            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
              <MousePointerClick className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {formatCompact(effective.summary.clicks)} clicks · {formatCompact(effective.summary.leads_whatsapp)} leads
              </span>
            </div>
          </div>

          {/* Verified Payments */}
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ps-text-muted)]">
              <span className="truncate">Verified Payments ({windowDays}d)</span>
              <IndianRupee className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-[var(--ps-text)]">
              ₹{formatInr(effective.summary.verified_escrow_inr)}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
              {formatCompact(effective.summary.active_bookings_transactions)} orders &amp; bookings
            </div>
          </div>
        </div>
      )}

      {/* 3. SYSTEM HEALTH & LAUNCH MODE CARD */}
      <section
        data-testid="command-center-system-health-strip"
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-[var(--ps-text)]">
                System Health &amp; Launch Mode
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                  operations.hide_sample_data
                    ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300'
                }`}
              >
                <Rocket className="h-3 w-3 shrink-0" aria-hidden="true" />
                {operations.hide_sample_data ? 'Live Launch' : 'Staging / Demo'}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]">
                <CreditCard className="h-3 w-3 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
                {paymentModeLabel}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                  effective.system_health.pod_pending_purge_count > 0
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                }`}
              >
                <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                48h Auto-Cleanup:{' '}
                {effective.system_health.pod_pending_purge_count === 0
                  ? 'Clear'
                  : `${effective.system_health.pod_pending_purge_count} due`}
              </span>
            </div>
            <p className="text-xs text-[var(--ps-text-muted)]">
              {liveVerticalCount} of {CONSOLIDATED_VERTICAL_SWITCHES.length} platform services are live for visitors.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="overview-manage-service-switches-btn"
              onClick={() =>
                onOpenServiceSwitches
                  ? onOpenServiceSwitches()
                  : onNavigate('hubs_brand')
              }
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 transition-opacity cursor-pointer"
            >
              <Sliders className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Manage Service Switches</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('system_health')}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
            >
              <span>System Health</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Live Status Pills for all 7 Consolidated Verticals */}
        <div className="flex flex-wrap gap-1.5 border-t border-[var(--ps-border)] pt-3">
          {CONSOLIDATED_VERTICAL_SWITCHES.map((vertical) => {
            const live = isVerticalEnabled(operations, vertical);
            return (
              <span
                key={vertical.id}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                  live
                    ? 'border-emerald-500/30 bg-emerald-500/8 text-[var(--ps-text)]'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                    live ? 'bg-emerald-500' : 'bg-rose-500'
                  }`}
                />
                <span>{vertical.shortTitle}</span>
                <span className="text-[10px] font-bold uppercase opacity-75">
                  {live ? 'Live' : 'Paused'}
                </span>
              </span>
            );
          })}
        </div>
      </section>

      {rpcNotice && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{rpcNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadMetrics(windowDays, true)}
            disabled={refreshing}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-600/30 bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-60 cursor-pointer shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* 4. CHARTS ROW 1: Daily Traffic AreaChart + Pillar Breakdown Stacked BarChart */}
      {loading ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-4">
            <div className="dd-shimmer h-4 w-48 rounded" />
            <div className="dd-shimmer h-[240px] w-full rounded-xl" />
          </div>
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-4">
            <div className="dd-shimmer h-4 w-52 rounded" />
            <div className="dd-shimmer h-[240px] w-full rounded-xl" />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          {/* AreaChart: Daily Traffic, Visits & Clicks */}
          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-bold text-[var(--ps-text)]">
                  Daily Traffic, Visits &amp; Clicks
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Page views vs feature clicks over the last {windowDays} days
                </p>
              </div>
              <TrendingUp className="h-4 w-4 text-[var(--ps-accent)] shrink-0" aria-hidden="true" />
            </div>

            {effective.daily_series.length === 0 ? (
              <div className="flex h-[240px] items-center justify-center rounded-xl border border-dashed border-[var(--ps-border)] text-xs text-[var(--ps-text-muted)]">
                No traffic recorded yet for this window.
              </div>
            ) : (
              <div className="h-[250px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={effective.daily_series}
                    margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="ccVisitsFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#2563EB" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="ccClicksFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0D9488" stopOpacity={0.26} />
                        <stop offset="95%" stopColor="#0D9488" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11 }}
                      interval="preserveStartEnd"
                      minTickGap={24}
                    />
                    <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '12px',
                        border: '1px solid var(--ps-border)',
                        backgroundColor: 'var(--ps-surface)',
                        color: 'var(--ps-text)',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Area
                      type="monotone"
                      dataKey="visits"
                      name="Visits"
                      stroke="#2563EB"
                      strokeWidth={2}
                      fill="url(#ccVisitsFill)"
                    />
                    <Area
                      type="monotone"
                      dataKey="clicks"
                      name="Feature Clicks"
                      stroke="#0D9488"
                      strokeWidth={2}
                      fill="url(#ccClicksFill)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}

            {!hasDailyTraffic && effective.daily_series.length > 0 && (
              <p className="mt-2 text-[11px] text-[var(--ps-text-muted)]">
                Activity tracking is live — charts fill in automatically as visitors browse and tap shortcuts.
              </p>
            )}
          </section>

          {/* Stacked BarChart: Transactions & Activity by Service */}
          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-bold text-[var(--ps-text)]">
                  Orders &amp; Activity by Service
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Pick N Drop ({pillarTotals.pick_n_drop}) · Vehicles ({pillarTotals.vehicles}) · Plans &amp; Bulletins ({pillarTotals.subscriptions_bulletins}) · Shops &amp; Leads ({pillarTotals.marketplace_leads})
                </p>
              </div>
            </div>

            {effective.pillar_breakdown.daily.length === 0 ? (
              <div className="flex h-[240px] items-center justify-center rounded-xl border border-dashed border-[var(--ps-border)] text-xs text-[var(--ps-text-muted)]">
                No service orders recorded in this window.
              </div>
            ) : (
              <div className="h-[250px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={effective.pillar_breakdown.daily}
                    margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11 }}
                      interval="preserveStartEnd"
                      minTickGap={24}
                    />
                    <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '12px',
                        border: '1px solid var(--ps-border)',
                        backgroundColor: 'var(--ps-surface)',
                        color: 'var(--ps-text)',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar
                      dataKey="pick_n_drop"
                      name="Pick N Drop"
                      stackId="pillar"
                      fill="#2563EB"
                      radius={[0, 0, 0, 0]}
                    />
                    <Bar
                      dataKey="vehicles"
                      name="Vehicles & Buses"
                      stackId="pillar"
                      fill="#0D9488"
                    />
                    <Bar
                      dataKey="subscriptions_bulletins"
                      name="Plans & Bulletins"
                      stackId="pillar"
                      fill="#D97706"
                    />
                    <Bar
                      dataKey="marketplace_leads"
                      name="Shops & Leads"
                      stackId="pillar"
                      fill="#7C3AED"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            {!hasPillarData && effective.pillar_breakdown.daily.length > 0 && (
              <p className="mt-2 text-[11px] text-[var(--ps-text-muted)]">
                No orders, bookings, or enquiries recorded yet in the selected {windowDays}-day period.
              </p>
            )}
          </section>
        </div>
      )}

      {/* 5. CHARTS ROW 2: Feature Distribution Donut + Conversion Funnel */}
      {!loading && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5">
            <div className="mb-4">
              <h3 className="text-sm font-bold text-[var(--ps-text)]">
                Feature Traffic Share
              </h3>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Where visitors spend time across Home, Explore, Pick N Drop, Bookings, Shops &amp; Bulletins
              </p>
            </div>

            {effective.feature_distribution.length === 0 ? (
              <div className="flex h-[220px] items-center justify-center rounded-xl border border-dashed border-[var(--ps-border)] text-xs text-[var(--ps-text-muted)]">
                Feature breakdown will appear once visitor activity is recorded.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-center">
                <div className="h-[210px] w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={effective.feature_distribution}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={52}
                        outerRadius={82}
                        paddingAngle={2}
                      >
                        {effective.feature_distribution.map((entry, idx) => (
                          <Cell
                            key={entry.key}
                            fill={DONUT_COLORS[idx % DONUT_COLORS.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={{
                          borderRadius: '12px',
                          border: '1px solid var(--ps-border)',
                          backgroundColor: 'var(--ps-surface)',
                          color: 'var(--ps-text)',
                          fontSize: '12px',
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="space-y-2">
                  {effective.feature_distribution.map((item, idx) => {
                    const pct =
                      featureTotal > 0
                        ? Math.round((item.value / featureTotal) * 100)
                        : 0;
                    return (
                      <div
                        key={item.key}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{
                              backgroundColor:
                                DONUT_COLORS[idx % DONUT_COLORS.length],
                            }}
                            aria-hidden="true"
                          />
                          <span className="truncate font-medium text-[var(--ps-text)]">
                            {item.name}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] font-semibold text-[var(--ps-text-muted)] shrink-0">
                          {item.value} ({pct}%)
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5">
            <div className="mb-4">
              <h3 className="text-sm font-bold text-[var(--ps-text)]">
                Discovery-to-Booking Funnel
              </h3>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Visit → Listing View → Enquiry / WhatsApp → Bookings &amp; Orders
              </p>
            </div>

            <div className="h-[220px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={effective.conversion_funnel}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 16, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} strokeOpacity={0.2} />
                  <XAxis type="number" tick={{ fontSize: 11 }} allowDecimals={false} />
                  <YAxis
                    type="category"
                    dataKey="stage"
                    width={118}
                    tick={{ fontSize: 11 }}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '12px',
                      border: '1px solid var(--ps-border)',
                      backgroundColor: 'var(--ps-surface)',
                      color: 'var(--ps-text)',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" name="Events" radius={[0, 6, 6, 0]} barSize={24}>
                    {effective.conversion_funnel.map((entry, idx) => (
                      <Cell
                        key={entry.key}
                        fill={FUNNEL_COLORS[idx % FUNNEL_COLORS.length]}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
      )}

      {/* 6. TOP SHORTCUTS & TOP LOCALITIES */}
      {!loading && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
                <h3 className="text-sm font-bold text-[var(--ps-text)]">
                  Top Clicked Shortcuts
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('homepage_builder')}
                className="inline-flex h-8 items-center gap-1 text-xs font-semibold text-[var(--ps-accent)] hover:underline cursor-pointer"
              >
                Edit Shortcuts
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {effective.top_shortcuts.length === 0 ? (
              <p className="text-xs text-[var(--ps-text-muted)] py-4">
                No shortcut clicks recorded yet in the last {windowDays} days.
              </p>
            ) : (
              <div className="space-y-2.5">
                {effective.top_shortcuts.map((row) => {
                  const widthPct = Math.max(
                    8,
                    Math.round((row.clicks / maxShortcutClicks) * 100)
                  );
                  return (
                    <div key={row.target_id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[var(--ps-text)] truncate pr-2">
                          {row.target_id}
                        </span>
                        <span className="font-mono text-[11px] font-bold text-[var(--ps-text-muted)] shrink-0">
                          {row.clicks}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[var(--ps-bg)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[var(--ps-accent)]"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                <h3 className="text-sm font-bold text-[var(--ps-text)]">
                  Top Active Localities
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('hubs_logistics')}
                className="inline-flex h-8 items-center gap-1 text-xs font-semibold text-[var(--ps-accent)] hover:underline cursor-pointer"
              >
                Manage Hubs
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {effective.top_localities.length === 0 ? (
              <p className="text-xs text-[var(--ps-text-muted)] py-4">
                Locality activity will appear as visitors tap neighbourhood chips and listings.
              </p>
            ) : (
              <div className="space-y-2.5">
                {effective.top_localities.map((row) => {
                  const widthPct = Math.max(
                    8,
                    Math.round((row.events / maxLocalityEvents) * 100)
                  );
                  return (
                    <div key={row.locality} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[var(--ps-text)] truncate pr-2">
                          {row.locality}
                        </span>
                        <span className="font-mono text-[11px] font-bold text-[var(--ps-text-muted)] shrink-0">
                          {row.events}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[var(--ps-bg)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-teal-600 dark:bg-teal-400"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

export default CommandCenterOverview;
