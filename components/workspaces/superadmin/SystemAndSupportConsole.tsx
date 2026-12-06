'use client';

import React, { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Activity,
  Bot,
  Languages,
  LifeBuoy,
  SlidersHorizontal,
} from 'lucide-react';
import {
  ScrollableTabRail,
  type ScrollableTabItem,
} from '@/components/workspaces/superadmin/ScrollableTabRail';

export type SystemSupportSubTab =
  | 'support_ideas'
  | 'settings'
  | 'helpbot'
  | 'translations'
  | 'audit_health';

function SystemSubTabSkeleton() {
  return (
    <div
      className="space-y-4 py-1"
      aria-busy="true"
      aria-label="Loading system and support section"
    >
      <div className="dd-shimmer h-20 w-full rounded-2xl border border-[var(--ps-border)]" />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="dd-shimmer h-40 w-full rounded-2xl border border-[var(--ps-border)]" />
        <div className="dd-shimmer h-40 w-full rounded-2xl border border-[var(--ps-border)]" />
      </div>
    </div>
  );
}

const PlatformSettingsConsole = dynamic(
  () =>
    import('@/components/workspaces/superadmin/PlatformSettingsConsole').then(
      (m) => m.PlatformSettingsConsole
    ),
  { ssr: false, loading: SystemSubTabSkeleton }
);

const HelpbotFaqsManager = dynamic(
  () =>
    import('@/components/workspaces/superadmin/HelpbotFaqsManager').then(
      (m) => m.HelpbotFaqsManager
    ),
  { ssr: false, loading: SystemSubTabSkeleton }
);

const TranslationsManager = dynamic(
  () =>
    import('@/components/workspaces/superadmin/TranslationsManager').then(
      (m) => m.TranslationsManager
    ),
  { ssr: false, loading: SystemSubTabSkeleton }
);

const AuditAndHealthSubTab = dynamic(
  () =>
    import('@/components/workspaces/superadmin/AuditAndHealthSubTab').then(
      (m) => m.AuditAndHealthSubTab
    ),
  { ssr: false, loading: SystemSubTabSkeleton }
);

const SupportAndIdeasTab = dynamic(
  () =>
    import('@/components/workspaces/master-control/SupportAndIdeasTab').then(
      (m) => m.SupportAndIdeasTab
    ),
  { ssr: false, loading: SystemSubTabSkeleton }
);

export interface SystemAndSupportConsoleProps {
  initialSubTab?: SystemSupportSubTab;
  initialSubTabNonce?: number;
  initialOpenMediaDrawer?: boolean;
  mediaDrawerNonce?: number;
  initialOpenFeatureFlags?: boolean;
  featureFlagsNonce?: number;
  isSuperAdminExclusive?: boolean;
  canManageTranslations?: boolean;
  onJumpToMonetization?: (target: 'plans' | 'payment_policies_gateway') => void;
  onJumpToAnnouncements?: () => void;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

/**
 * Sprint v29e — Unified Superadmin Tab 5: System & Support
 *
 * Consolidates:
 * 1. Platform & App Settings (`platform_settings` + `app_settings` categorized preview cards)
 * 2. HelpBot FAQs (`helpbot_faqs` drag-and-drop preview cards + modal CRUD)
 * 3. Translations (`translations` preview cards + modal CRUD with fallback)
 * 4. Audit & Health (`audit_logs` cards + JSON detail drawer + runtime diagnostics + POD purge + Media/Custody drawer)
 */
export function SystemAndSupportConsole({
  initialSubTab = 'settings',
  initialSubTabNonce = 0,
  initialOpenMediaDrawer = false,
  mediaDrawerNonce = 0,
  initialOpenFeatureFlags = false,
  featureFlagsNonce = 0,
  isSuperAdminExclusive = true,
  canManageTranslations = true,
  onJumpToMonetization,
  onJumpToAnnouncements,
  onNotice,
}: SystemAndSupportConsoleProps) {
  const railItems = useMemo<ScrollableTabItem<SystemSupportSubTab>[]>(() => {
    const list: ScrollableTabItem<SystemSupportSubTab>[] = [];
    if (isSuperAdminExclusive) {
      list.push(
        {
          id: 'settings',
          label: 'Platform & App Settings',
          icon: SlidersHorizontal,
        },
        {
          id: 'helpbot',
          label: 'HelpBot FAQs',
          icon: Bot,
        }
      );
    }
    list.push(
      {
        id: 'support_ideas',
        label: 'Support & Ideas',
        icon: LifeBuoy,
      },
      {
        id: 'translations',
        label: 'Translations',
        icon: Languages,
      },
      {
        id: 'audit_health',
        label: 'Audit & Health',
        icon: Activity,
      }
    );
    return list;
  }, [isSuperAdminExclusive]);

  const defaultTab: SystemSupportSubTab = useMemo(() => {
    if (railItems.some((item) => item.id === initialSubTab)) {
      return initialSubTab;
    }
    return railItems[0]?.id ?? 'support_ideas';
  }, [initialSubTab, railItems]);

  const [activeSubTab, setActiveSubTab] =
    useState<SystemSupportSubTab>(defaultTab);

  useEffect(() => {
    queueMicrotask(() => setActiveSubTab(defaultTab));
  }, [defaultTab, initialSubTabNonce]);

  return (
    <div className="space-y-4">
      <ScrollableTabRail
        ariaLabel="System and support sections"
        testId="system-support-subtab-rail"
        activeId={activeSubTab}
        onSelect={setActiveSubTab}
        items={railItems}
      />

      {activeSubTab === 'support_ideas' && (
        <SupportAndIdeasTab />
      )}

      {activeSubTab === 'settings' && isSuperAdminExclusive && (
        <PlatformSettingsConsole
          onNotice={onNotice}
          onJumpToMonetization={onJumpToMonetization}
          onJumpToAnnouncements={onJumpToAnnouncements}
          initialOpenFeatureFlags={initialOpenFeatureFlags}
          featureFlagsNonce={featureFlagsNonce}
        />
      )}

      {activeSubTab === 'helpbot' && isSuperAdminExclusive && (
        <HelpbotFaqsManager onNotice={onNotice} />
      )}

      {activeSubTab === 'translations' && (
        <TranslationsManager
          canManageTranslations={canManageTranslations || isSuperAdminExclusive}
          onNotice={onNotice}
        />
      )}

      {activeSubTab === 'audit_health' && (
        <AuditAndHealthSubTab
          key={`audit-health-${mediaDrawerNonce}`}
          initialOpenMediaDrawer={initialOpenMediaDrawer}
          onNotice={onNotice}
        />
      )}
    </div>
  );
}
