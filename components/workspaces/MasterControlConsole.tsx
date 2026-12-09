'use client';

import React, { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  BadgePercent,
  Bot,
  Building2,
  Compass,
  CreditCard,
  Crown,
  Gift,
  Globe,
  Landmark,
  LifeBuoy,
  Megaphone,
  Power,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Archive,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  notifyAppConfigUpdated,
  useAppConfig,
  useHub,
} from '@/components/providers/AppConfigProvider';
import {
  WorkspaceHeaderSkeleton,
  WorkspaceKpiGridSkeleton,
} from '@/components/shared/Skeletons';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

const SubTabSkeleton = () => (
  <div className="space-y-3 py-2">
    <div className="dd-shimmer h-24 w-full rounded-2xl border border-[var(--ps-border)]" />
    <div className="dd-shimmer h-64 w-full rounded-2xl border border-[var(--ps-border)]" />
  </div>
);

const BannersOffersTab = dynamic(
  () =>
    import('./master-control/BannersOffersTab').then((m) => m.BannersOffersTab),
  { ssr: false, loading: SubTabSkeleton }
);
const BrandOfficeLegalTab = dynamic(
  () =>
    import('./master-control/BrandOfficeLegalTab').then(
      (m) => m.BrandOfficeLegalTab
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const HelpbotFaqTab = dynamic(
  () =>
    import('./master-control/HelpbotAndOpsTabs').then((m) => m.HelpbotFaqTab),
  { ssr: false, loading: SubTabSkeleton }
);
const OperationsSwitchesTab = dynamic(
  () =>
    import('./master-control/HelpbotAndOpsTabs').then(
      (m) => m.OperationsSwitchesTab
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const HubsAndRatesTab = dynamic(
  () =>
    import('./master-control/HubsAndRatesTab').then((m) => m.HubsAndRatesTab),
  { ssr: false, loading: SubTabSkeleton }
);
const PaymentsGatewayTab = dynamic(
  () =>
    import('./master-control/PaymentsGatewayTab').then(
      (m) => m.PaymentsGatewayTab
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const PricingSubsPromosTab = dynamic(
  () =>
    import('./master-control/PricingSubsPromosTab').then(
      (m) => m.PricingSubsPromosTab
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const PrintAndSettlementsTab = dynamic(
  () =>
    import('./master-control/PrintAndSettlementsTab').then(
      (m) => m.PrintAndSettlementsTab
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const OfficialAssetsTab = dynamic(
  () =>
    import('./master-control/OfficialAssetsTab').then(
      (m) => m.OfficialAssetsTab
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const TaxonomyGeofenceTab = dynamic(
  () =>
    import('./master-control/TaxonomyGeofenceTab').then(
      (m) => m.TaxonomyGeofenceTab
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const LooseEndsAndMediaTab = dynamic(
  () =>
    import('./master-control/LooseEndsAndMediaTab').then(
      (m) => m.LooseEndsAndMediaTab
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const UsersDriversManagersTab = dynamic(
  () =>
    import('./master-control/UsersDriversManagersTab').then(
      (m) => m.UsersDriversManagersTab
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const CivicDirectoryManager = dynamic(
  () =>
    import('./civic/CivicDirectoryManager').then(
      (m) => m.CivicDirectoryManager
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const PartnerApplicationsPanel = dynamic(
  () =>
    import('./governance/PartnerApplicationsPanel').then(
      (m) => m.PartnerApplicationsPanel
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const ReferralsTrackingPanel = dynamic(
  () =>
    import('./governance/ReferralsTrackingPanel').then(
      (m) => m.ReferralsTrackingPanel
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const FeaturedPlacementsPanel = dynamic(
  () =>
    import('./governance/FeaturedPlacementsPanel').then(
      (m) => m.FeaturedPlacementsPanel
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const ListingReviewsPanel = dynamic(
  () =>
    import('./shared/ListingReviewsPanel').then((m) => m.ListingReviewsPanel),
  { ssr: false, loading: SubTabSkeleton }
);
const BusinessClaimsTab = dynamic(
  () =>
    import('./master-control/BusinessClaimsTab').then(
      (m) => m.BusinessClaimsTab
    ),
  { ssr: false, loading: SubTabSkeleton }
);
const SupportAndIdeasTab = dynamic(
  () =>
    import('./master-control/SupportAndIdeasTab').then(
      (m) => m.SupportAndIdeasTab
    ),
  { ssr: false, loading: SubTabSkeleton }
);

export type MasterControlSubTab =
  | 'official_assets'
  | 'hubs_rates'
  | 'partner_applications'
  | 'listing_reviews'
  | 'referrals'
  | 'featured_placements'
  | 'payments'
  | 'print_settlements'
  | 'loose_ends_media'
  | 'users_drivers_managers'
  | 'public_civic'
  | 'brand_legal'
  | 'taxonomy'
  | 'pricing_subs'
  | 'helpbot'
  | 'operations'
  | 'banners_offers'
  | 'claims'
  | 'support_ideas';

interface MasterControlConsoleProps {
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
  controlledSubTab?: MasterControlSubTab;
  hideChrome?: boolean;
  serverVerifiedSuperAdmin?: boolean;
}

const SUB_TABS: Array<{
  id: MasterControlSubTab;
  label: string;
  icon: typeof CreditCard;
}> = [
  { id: 'brand_legal', label: 'Brand & Legal', icon: Building2 },
  { id: 'hubs_rates', label: 'Localities & Hub Rates', icon: Globe },
  { id: 'taxonomy', label: 'Categories & Fields', icon: Compass },
  { id: 'pricing_subs', label: 'Plans & Pricing', icon: BadgePercent },
  { id: 'payments', label: 'Treasury & Payments', icon: CreditCard },
  { id: 'listing_reviews', label: 'Reports & Reviews', icon: ShieldCheck },
  { id: 'claims', label: 'Claims', icon: ShieldAlert },
  { id: 'support_ideas', label: 'Support & Ideas', icon: LifeBuoy },
  { id: 'official_assets', label: 'Official Assets', icon: Sparkles },
  { id: 'partner_applications', label: 'Partner Apps & KYC', icon: UserCheck },
  { id: 'referrals', label: 'Referrals & Fees', icon: Gift },
  { id: 'featured_placements', label: 'Featured Slots', icon: Sparkles },
  { id: 'print_settlements', label: 'Escrow Settlements', icon: Printer },
  { id: 'loose_ends_media', label: 'Loose-Ends & Media', icon: Archive },
  { id: 'users_drivers_managers', label: 'Users, Drivers & Managers', icon: Users },
  { id: 'public_civic', label: 'Public, Govt & Schools', icon: Landmark },
  { id: 'helpbot', label: 'Helpbot Q&A', icon: Bot },
  { id: 'operations', label: 'Operations & Switches', icon: Power },
  { id: 'banners_offers', label: 'Banners & Offers', icon: Megaphone },
];

export function MasterControlConsole({
  onNotice,
  controlledSubTab,
  hideChrome = false,
  serverVerifiedSuperAdmin,
}: MasterControlConsoleProps) {
  const { user, realRole, actual_role, isLoading: authLoading } = useAuth();
  const { hubs } = useHub();
  const {
    identity,
    office,
    paymentConfig,
    operations,
    surcharges,
    legal,
    isLoading: configLoading,
    refreshConfig,
  } = useAppConfig();

  const [internalSubTab, setInternalSubTab] =
    useState<MasterControlSubTab>(controlledSubTab || 'payments');
  const activeSubTab: MasterControlSubTab = controlledSubTab || internalSubTab;
  const setActiveSubTab = setInternalSubTab;
  const isClientRoleVerified =
    serverVerifiedSuperAdmin === true ||
    realRole === 'super_admin' ||
    actual_role === 'super_admin' ||
    realRole === 'admin' ||
    actual_role === 'admin';
  const [verifiedSuperAdmin, setVerifiedSuperAdmin] = useState<boolean | null>(
    isClientRoleVerified ? true : null
  );
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyNonce, setVerifyNonce] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Strict DB verification for super_admin / admin gate (always settles in try/catch/finally)
  useEffect(() => {
    let active = true;
    const verify = async () => {
      setVerifyError(null);
      if (
        serverVerifiedSuperAdmin === true ||
        realRole === 'super_admin' ||
        actual_role === 'super_admin' ||
        realRole === 'admin' ||
        actual_role === 'admin'
      ) {
        if (active) setVerifiedSuperAdmin(true);
        return;
      }

      if (authLoading) {
        return;
      }

      try {
        if (!isSupabaseConfigured()) {
          if (active) setVerifiedSuperAdmin(true);
          return;
        }

        let targetUserId = user?.id || null;
        if (!targetUserId) {
          const { data: sessionRes } = await supabase.auth.getSession();
          targetUserId = sessionRes?.session?.user?.id || null;
        }

        if (!targetUserId) {
          if (active) setVerifiedSuperAdmin(false);
          return;
        }

        const { data, error } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', targetUserId)
          .maybeSingle();
        if (!active) return;
        if (error) {
          setVerifyError(error.message || 'Unable to verify Super-Admin access.');
          setVerifiedSuperAdmin(false);
          return;
        }
        const row = (data || {}) as {
          role?: string | null;
          admin_role?: string | null;
          is_super_admin?: boolean | null;
        };
        const resolvedRole = String(row.admin_role || row.role || '')
          .trim()
          .toLowerCase();
        setVerifiedSuperAdmin(
          row.is_super_admin === true ||
            resolvedRole === 'super_admin' ||
            resolvedRole === 'admin'
        );
      } catch (err) {
        if (!active) return;
        setVerifyError(
          err instanceof Error
            ? err.message
            : 'Unable to verify Super-Admin access.'
        );
        setVerifiedSuperAdmin(false);
      }
    };
    void verify();
    return () => {
      active = false;
    };
  }, [
    user?.id,
    realRole,
    actual_role,
    authLoading,
    serverVerifiedSuperAdmin,
    verifyNonce,
  ]);

  const handleRefreshGlobal = useCallback(async () => {
    setIsRefreshing(true);
    try {
      notifyAppConfigUpdated();
      await refreshConfig(true);
    } finally {
      setIsRefreshing(false);
    }
  }, [refreshConfig]);

  const userId = user?.id ?? null;

  const handleSavePlatformSetting = useCallback(
    async (
      key: string,
      value: unknown,
      successMessage: string
    ): Promise<boolean> => {
      setAppStatus('saving', 'Saving platform configuration...');
      try {
        const { error } = await guardWrite(supabase.from('platform_settings').upsert(
          {
            key,
            value,
            updated_by: userId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'key' }
        ).select(), 'Platform settings');

        if (error) {
          setAppStatus('error', error.message);
          onNotice?.({ type: 'error', text: error.message });
          return false;
        }

        notifyAppConfigUpdated();
        await refreshConfig(true);
        setAppStatus('success', successMessage);
        onNotice?.({ type: 'success', text: successMessage });
        return true;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to save setting.';
        setAppStatus('error', msg);
        onNotice?.({ type: 'error', text: msg });
        return false;
      }
    },
    [userId, refreshConfig, onNotice]
  );

  if (verifiedSuperAdmin === null) {
    return (
      <div className="space-y-3">
        <WorkspaceHeaderSkeleton />
        <WorkspaceKpiGridSkeleton count={4} />
      </div>
    );
  }

  if (!verifiedSuperAdmin) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4 sm:p-6 text-center dark:border-rose-900/60 dark:bg-rose-950/20 space-y-2.5">
        <ShieldAlert className="mx-auto h-7 w-7 text-rose-500" />
        <h3 className="text-sm font-bold text-rose-900 dark:text-rose-200">
          {verifyError ? 'Unable to Verify Super-Admin Access' : 'Super-Admin Access Required'}
        </h3>
        <p className="text-xs text-rose-700 dark:text-rose-300">
          {verifyError ||
            'Master Control settings are restricted strictly to the Super-Admin account.'}
        </p>
        <div className="pt-1">
          <button
            type="button"
            onClick={() => {
              setVerifiedSuperAdmin(null);
              setVerifyNonce((n) => n + 1);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-4 text-xs font-semibold text-[var(--btn-primary-fg)] hover:opacity-90 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry Verification</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3.5 min-w-0 max-w-full overflow-x-clip">
      {!hideChrome && (
        <>
          {/* Compact Mobile-First Header Strip */}
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 sm:p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:bg-amber-500/20 dark:text-amber-400">
                  <Crown className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="text-sm sm:text-base font-bold leading-tight truncate text-[var(--ps-text)]">
                      Master Control
                    </h2>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${
                        operations.hide_sample_data
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          operations.hide_sample_data ? 'bg-emerald-500' : 'bg-amber-500'
                        }`}
                      />
                      {operations.hide_sample_data ? 'Live' : 'Staging'}
                    </span>
                    <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)] shrink-0">
                      {paymentConfig.payment_mode === 'manual_only'
                        ? 'Manual UPI'
                        : paymentConfig.payment_mode === 'dual'
                          ? 'UPI + Razorpay'
                          : 'Razorpay'}
                    </span>
                  </div>
                  <p className="hidden sm:block mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    App-wide content, payment modes, plans, categories &amp; service switches.
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={isRefreshing || configLoading}
                onClick={() => void handleRefreshGlobal()}
                aria-label="Refresh live settings"
                className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] transition hover:bg-[var(--ps-surface-alt)] disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    isRefreshing || configLoading ? 'animate-spin' : ''
                  }`}
                />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>

            {/* Mobile (< md): Integrated Single Section Picker */}
            <div className="md:hidden">
              <CustomSelectModal
                value={activeSubTab}
                onChange={(val) => {
                  if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('dd:console-nav-interact'));
                  }
                  setActiveSubTab(val as MasterControlSubTab);
                }}
                label="Master Control Section"
                hideLabel
                placeholder="Select section"
                options={SUB_TABS.map((tab) => ({
                  value: tab.id,
                  label: tab.label,
                }))}
              />
            </div>
          </div>

          {/* Desktop/Tablet (md+): Compact Horizontally Scrollable Sub-Tabs */}
          <div
            data-console-nav="true"
            className="hidden md:flex no-scrollbar w-full max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-1"
          >
            {SUB_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeSubTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    if (typeof window !== 'undefined') {
                      window.dispatchEvent(new CustomEvent('dd:console-nav-interact'));
                    }
                    setActiveSubTab(tab.id);
                  }}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Active Tab Content */}
      <div className="min-w-0 max-w-full">
        {activeSubTab === 'official_assets' && (
          <OfficialAssetsTab onNotify={onNotice} />
        )}

        {activeSubTab === 'hubs_rates' && (
          <HubsAndRatesTab
            onSavePlatformSetting={handleSavePlatformSetting}
            onNotify={onNotice}
            refreshGlobalConfig={handleRefreshGlobal}
          />
        )}

        {activeSubTab === 'partner_applications' && (
          <PartnerApplicationsPanel
            hubId={null}
            hubs={hubs}
            isSuperAdmin={true}
            onNotice={onNotice}
          />
        )}

        {activeSubTab === 'referrals' && (
          <ReferralsTrackingPanel
            hubId={null}
            hubs={hubs}
            isSuperAdmin={true}
            onSavePlatformSetting={handleSavePlatformSetting}
            onNotice={onNotice}
          />
        )}

        {activeSubTab === 'featured_placements' && (
          <FeaturedPlacementsPanel
            scopeHubId={null}
            scopeHubName="All Hubs"
            onNotice={onNotice}
          />
        )}

        {activeSubTab === 'payments' && (
          <PaymentsGatewayTab
            initialPaymentConfig={paymentConfig}
            onSavePlatformSetting={handleSavePlatformSetting}
            onNotify={onNotice}
            refreshGlobalConfig={handleRefreshGlobal}
          />
        )}

        {activeSubTab === 'print_settlements' && (
          <PrintAndSettlementsTab
            onSavePlatformSetting={handleSavePlatformSetting}
            onNotify={onNotice}
            refreshGlobalConfig={handleRefreshGlobal}
          />
        )}

        {activeSubTab === 'loose_ends_media' && (
          <LooseEndsAndMediaTab
            onJumpToSettlements={() => setActiveSubTab('print_settlements')}
          />
        )}

        {activeSubTab === 'users_drivers_managers' && (
          <UsersDriversManagersTab />
        )}

        {activeSubTab === 'public_civic' && (
          <CivicDirectoryManager
            hubs={hubs}
            isSuperAdmin={true}
            onNotice={onNotice}
          />
        )}

        {activeSubTab === 'brand_legal' && (
          <BrandOfficeLegalTab
            initialIdentity={identity}
            initialOffice={office}
            initialLegal={legal}
            onSavePlatformSetting={handleSavePlatformSetting}
            onNotify={onNotice}
            refreshGlobalConfig={handleRefreshGlobal}
          />
        )}

        {activeSubTab === 'taxonomy' && (
          <TaxonomyGeofenceTab
            initialOperations={operations}
            onSavePlatformSetting={handleSavePlatformSetting}
            onNotify={onNotice}
            refreshGlobalConfig={handleRefreshGlobal}
          />
        )}

        {activeSubTab === 'pricing_subs' && (
          <PricingSubsPromosTab
            initialSurcharges={surcharges}
            onSavePlatformSetting={handleSavePlatformSetting}
            onNotify={onNotice}
            refreshGlobalConfig={handleRefreshGlobal}
          />
        )}

        {activeSubTab === 'helpbot' && (
          <HelpbotFaqTab
            onSavePlatformSetting={handleSavePlatformSetting}
            onNotify={onNotice}
            refreshGlobalConfig={handleRefreshGlobal}
          />
        )}

        {activeSubTab === 'operations' && (
          <OperationsSwitchesTab
            initialOperations={operations}
            onSavePlatformSetting={handleSavePlatformSetting}
            onNotify={onNotice}
            refreshGlobalConfig={handleRefreshGlobal}
          />
        )}

        {activeSubTab === 'banners_offers' && (
          <BannersOffersTab
            onSavePlatformSetting={handleSavePlatformSetting}
            onNotify={onNotice}
            refreshGlobalConfig={handleRefreshGlobal}
          />
        )}

        {activeSubTab === 'listing_reviews' && (
          <ListingReviewsPanel
            onReviewCompleted={() =>
              onNotice?.({
                type: 'success',
                text: 'Listing review completed and media lifecycle updated.',
              })
            }
          />
        )}

        {activeSubTab === 'claims' && (
          <BusinessClaimsTab />
        )}

        {activeSubTab === 'support_ideas' && (
          <SupportAndIdeasTab />
        )}
      </div>
    </div>
  );
}
