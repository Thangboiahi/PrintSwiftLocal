import type { OperationsConfig } from '@/lib/config/types';

export type ModuleSwitchKey = keyof OperationsConfig['module_switches'];

export interface ConsolidatedVerticalSwitch {
  id:
    | 'explore'
    | 'shops_food_marketplace'
    | 'print_hub'
    | 'bookings_stays_buses'
    | 'pick_n_drop'
    | 'real_estate'
    | 'bulletin';
  title: string;
  shortTitle: string;
  description: string;
  keys: ModuleSwitchKey[];
}

/**
 * Canonical 7 consolidated platform verticals for the Command Overview
 * and Service Switches modal. Toggling a consolidated vertical keeps all
 * underlying `operations_config.module_switches` keys synchronized without
 * changing the database schema.
 */
export const CONSOLIDATED_VERTICAL_SWITCHES: ConsolidatedVerticalSwitch[] = [
  {
    id: 'explore',
    title: 'Explore Map & Directory',
    shortTitle: 'Explore Map',
    description:
      'Local places, verified businesses, schools, churches, and the interactive town map.',
    keys: ['explore'],
  },
  {
    id: 'shops_food_marketplace',
    title: 'Shops, Food & Marketplace',
    shortTitle: 'Shops & Food',
    description:
      'Local shop storefronts, product catalogs, restaurant menus, takeaway, and food orders.',
    keys: ['marketplace', 'shop_orders', 'food_orders'],
  },
  {
    id: 'print_hub',
    title: 'Print Hub & Document Orders',
    shortTitle: 'Print Hub',
    description:
      'Online PDF & photo printing, custom print quotes, and the Official DD oodle Print Hub.',
    keys: ['print_orders'],
  },
  {
    id: 'bookings_stays_buses',
    title: 'Bookings, Stays & Bus Tickets',
    shortTitle: 'Bookings & Buses',
    description:
      'Turf & venue slots, hotels & homestays, and inter-city bus or charter vehicle bookings.',
    keys: ['booking_venues', 'hotel_stays', 'vehicle_bookings'],
  },
  {
    id: 'pick_n_drop',
    title: 'Pick N Drop Deliveries & Rides',
    shortTitle: 'Pick N Drop',
    description:
      'On-demand parcel delivery, quick errands, LPG cylinder runs, and local rides.',
    keys: ['pick_n_drop'],
  },
  {
    id: 'real_estate',
    title: 'Real Estate & Property Listings',
    shortTitle: 'Real Estate',
    description:
      'Homes, land plots, commercial rentals, site visits, and verified property listings.',
    keys: ['real_estate'],
  },
  {
    id: 'bulletin',
    title: 'Community Bulletin',
    shortTitle: 'Bulletin',
    description:
      'Local announcements, district events, job openings, and community updates.',
    keys: ['bulletin'],
  },
];

export function isVerticalEnabled(
  ops: OperationsConfig,
  vertical: ConsolidatedVerticalSwitch
): boolean {
  return vertical.keys.every((k) => ops.module_switches[k]?.enabled !== false);
}

export function getVerticalPauseMessage(
  ops: OperationsConfig,
  vertical: ConsolidatedVerticalSwitch
): string {
  for (const k of vertical.keys) {
    const msg = ops.module_switches[k]?.pause_message;
    if (typeof msg === 'string' && msg.trim().length > 0) return msg;
  }
  return ops.module_switches[vertical.keys[0]]?.pause_message || '';
}

export function applyVerticalSwitchToggle(
  ops: OperationsConfig,
  vertical: ConsolidatedVerticalSwitch,
  nextEnabled: boolean
): OperationsConfig {
  const nextSwitches = { ...ops.module_switches };
  for (const k of vertical.keys) {
    nextSwitches[k] = {
      ...nextSwitches[k],
      enabled: nextEnabled,
    };
  }
  return {
    ...ops,
    module_switches: nextSwitches,
    shop_orders: nextSwitches.shop_orders.enabled,
    food_orders: nextSwitches.food_orders.enabled,
  };
}

export function applyVerticalPauseMessage(
  ops: OperationsConfig,
  vertical: ConsolidatedVerticalSwitch,
  message: string
): OperationsConfig {
  const nextSwitches = { ...ops.module_switches };
  for (const k of vertical.keys) {
    nextSwitches[k] = {
      ...nextSwitches[k],
      pause_message: message,
    };
  }
  return {
    ...ops,
    module_switches: nextSwitches,
  };
}
