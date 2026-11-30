'use client';

import React from 'react';
import { HubsAndLogisticsConsole } from '@/components/workspaces/superadmin/HubsAndLogisticsConsole';
import type { MasterControlTabSharedProps } from './PaymentsGatewayTab';

/**
 * v29b — Delegates legacy MasterControlConsole `hubs_rates` tab to the unified
 * Superadmin Tab 2 (`HubsAndLogisticsConsole`) so zero duplicate inline forms remain.
 */
export function HubsAndRatesTab(_props: MasterControlTabSharedProps) {
  void _props;
  return <HubsAndLogisticsConsole />;
}

export default HubsAndRatesTab;
