'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Bus, Car, Globe, Sparkles, Truck } from 'lucide-react';
import { ScrollableTabRail } from '@/components/workspaces/superadmin/ScrollableTabRail';
import { HubsAndLocalitiesSubTab } from '@/components/workspaces/superadmin/HubsAndLocalitiesSubTab';
import { FleetClassesAndModesManager } from '@/components/workspaces/superadmin/FleetClassesAndModesManager';
import { HubFleetRatesSubTab } from '@/components/workspaces/superadmin/HubFleetRatesSubTab';
import { LocalitySuggestionsSubTab } from '@/components/workspaces/superadmin/LocalitySuggestionsSubTab';
import { TransportStandsManager } from '@/components/vehicles/TransportStandsManager';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

/**
 * v29b + v30b + v42b — Superadmin Tab 2: Hubs & Logistics
 *
 * Single unified geographic & Pick N Drop fleet management console with
 * 5 single-row horizontally scrollable sub-tabs via <ScrollableTabRail />:
 *   1. Service Hubs & Localities (`service_hubs`, `hub_localities`, `popular_localities`, `app_localities`)
 *   2. Shared Transport Stands (`transport_stands`)
 *   3. Vehicle Classes & Modes (`pnd_service_modes`, `vehicle_types`)
 *   4. Hub Fleet Rates & Availability (`hub_vehicle_rates`, `service_hubs.pnd_enabled_modes`)
 *   5. Locality Suggestions (`locality_suggestions`) with live Pending badge count
 */

export type HubsLogisticsSubTab =
  | 'hubs_localities'
  | 'transport_stands'
  | 'vehicle_classes'
  | 'hub_fleet_rates'
  | 'locality_suggestions';

export interface HubsAndLogisticsConsoleProps {
  initialSubTab?: HubsLogisticsSubTab;
}

export function HubsAndLogisticsConsole({
  initialSubTab = 'hubs_localities',
}: HubsAndLogisticsConsoleProps) {
  const { hubs } = useAppConfig();
  const [activeSubTab, setActiveSubTab] =
    useState<HubsLogisticsSubTab>(initialSubTab);
  const [pendingSuggestionsCount, setPendingSuggestionsCount] = useState<number>(0);

  useEffect(() => {
    setActiveSubTab(initialSubTab);
  }, [initialSubTab]);

  const fetchPendingSuggestionsCount = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    try {
      const { count, error } = await supabase
        .from('locality_suggestions')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending');
      if (!error && typeof count === 'number') {
        setPendingSuggestionsCount(count);
      }
    } catch {
      // Table may not be migrated yet
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void fetchPendingSuggestionsCount();
    });
  }, [fetchPendingSuggestionsCount]);

  return (
    <div className="space-y-4" data-testid="hubs-and-logistics-console">
      {/* Compact Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-[var(--ps-text)]">
              <Globe className="h-4 w-4 text-[var(--ps-accent)]" />
              <span>Hubs &amp; Logistics</span>
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Unified control over regional service hubs, neighborhood localities, global Pick N Drop modes, vehicle classes, per-hub rate cards, and community locality suggestions.
            </p>
          </div>
        </div>

        <ScrollableTabRail<HubsLogisticsSubTab>
          ariaLabel="Hubs and logistics sections"
          testId="hubs-logistics-subtab-rail"
          activeId={activeSubTab}
          onSelect={setActiveSubTab}
          items={[
            {
              id: 'hubs_localities',
              label: 'Service Hubs & Localities',
              icon: Building2,
            },
            {
              id: 'transport_stands',
              label: 'Transport Stands',
              icon: Bus,
            },
            {
              id: 'vehicle_classes',
              label: 'Vehicle Classes & Modes',
              icon: Car,
            },
            {
              id: 'hub_fleet_rates',
              label: 'Hub Fleet Rates & Availability',
              icon: Truck,
            },
            {
              id: 'locality_suggestions',
              label: 'Locality Suggestions',
              icon: Sparkles,
              badge:
                pendingSuggestionsCount > 0 ? pendingSuggestionsCount : undefined,
            },
          ]}
        />
      </div>

      {activeSubTab === 'hubs_localities' && <HubsAndLocalitiesSubTab />}
      {activeSubTab === 'transport_stands' && (
        <TransportStandsManager hubs={hubs} />
      )}
      {activeSubTab === 'vehicle_classes' && (
        <FleetClassesAndModesManager
          onJumpToHubRates={() => setActiveSubTab('hub_fleet_rates')}
        />
      )}
      {activeSubTab === 'hub_fleet_rates' && <HubFleetRatesSubTab />}
      {activeSubTab === 'locality_suggestions' && (
        <LocalitySuggestionsSubTab
          onPendingCountChange={setPendingSuggestionsCount}
        />
      )}
    </div>
  );
}

export default HubsAndLogisticsConsole;
