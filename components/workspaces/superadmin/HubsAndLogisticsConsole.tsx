'use client';

import React, { useEffect, useState } from 'react';
import { Building2, Car, Globe, Truck } from 'lucide-react';
import { ScrollableTabRail } from '@/components/workspaces/superadmin/ScrollableTabRail';
import { HubsAndLocalitiesSubTab } from '@/components/workspaces/superadmin/HubsAndLocalitiesSubTab';
import { FleetClassesAndModesManager } from '@/components/workspaces/superadmin/FleetClassesAndModesManager';
import { HubFleetRatesSubTab } from '@/components/workspaces/superadmin/HubFleetRatesSubTab';

/**
 * v29b — Superadmin Tab 2: Hubs & Logistics
 *
 * Single unified geographic & Pick N Drop fleet management console with
 * 3 single-row horizontally scrollable sub-tabs via <ScrollableTabRail />:
 *   1. Service Hubs & Localities (`service_hubs`, `hub_localities`, `popular_localities`, `app_localities`)
 *   2. Vehicle Classes & Modes (`pnd_service_modes`, `vehicle_types`)
 *   3. Hub Fleet Rates & Availability (`hub_vehicle_rates`, `service_hubs.pnd_enabled_modes`)
 */

export type HubsLogisticsSubTab =
  | 'hubs_localities'
  | 'vehicle_classes'
  | 'hub_fleet_rates';

export interface HubsAndLogisticsConsoleProps {
  initialSubTab?: HubsLogisticsSubTab;
}

export function HubsAndLogisticsConsole({
  initialSubTab = 'hubs_localities',
}: HubsAndLogisticsConsoleProps) {
  const [activeSubTab, setActiveSubTab] =
    useState<HubsLogisticsSubTab>(initialSubTab);

  useEffect(() => {
    setActiveSubTab(initialSubTab);
  }, [initialSubTab]);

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
              Unified control over regional service hubs, neighborhood localities, global Pick N Drop modes, vehicle classes, and per-hub rate cards.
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
              id: 'vehicle_classes',
              label: 'Vehicle Classes & Modes',
              icon: Car,
            },
            {
              id: 'hub_fleet_rates',
              label: 'Hub Fleet Rates & Availability',
              icon: Truck,
            },
          ]}
        />
      </div>

      {activeSubTab === 'hubs_localities' && <HubsAndLocalitiesSubTab />}
      {activeSubTab === 'vehicle_classes' && <FleetClassesAndModesManager />}
      {activeSubTab === 'hub_fleet_rates' && <HubFleetRatesSubTab />}
    </div>
  );
}

export default HubsAndLogisticsConsole;
