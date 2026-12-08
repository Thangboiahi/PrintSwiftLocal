import { NextResponse } from 'next/server';
import { normalizeOperationsConfig } from '@/lib/config/types';
import { createServerSupabaseReadClient } from '@/lib/pick-n-drop/fare';

export const dynamic = 'force-dynamic';

export interface DemoPersonaRecord {
  id: string;
  roleBadge: string;
  name: string;
  email: string;
  group: string;
  summary: string;
}

// Verified seeded @sim.ddoodle.in pilot accounts (docs/reports/v37_sim_manifest.json).
// Never includes personal admin or super_admin accounts.
const DEMO_PERSONAS: DemoPersonaRecord[] = [
  {
    id: 'customer',
    roleBadge: 'Customer',
    name: 'Lamka Customer',
    email: 'customer.lamka@sim.ddoodle.in',
    group: 'Public',
    summary: 'Browse directory, shop, food, print, bookings & Pick N Drop',
  },
  {
    id: 'owner_shop',
    roleBadge: 'Shop Owner',
    name: 'Dorcas Mart',
    email: 'owner.shoppro@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Retail storefront, inventory, Counter POS & orders',
  },
  {
    id: 'owner_cafe',
    roleBadge: 'Café Owner',
    name: 'Zion Café',
    email: 'owner.cafe@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Food menu, kitchen orders & table bookings',
  },
  {
    id: 'owner_print',
    roleBadge: 'Print Shop Owner',
    name: 'Lamka QuickPrint',
    email: 'owner.print@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Document print queue, custom quotes & pickup handovers',
  },
  {
    id: 'owner_turf',
    roleBadge: 'Turf / Venue Owner',
    name: 'Elim Arena',
    email: 'owner.turf@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Hourly slot calendar, advance deposits & check-in verification',
  },
  {
    id: 'owner_bus',
    roleBadge: 'Travel Operator',
    name: 'Lamka Express',
    email: 'owner.bus@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Inter-city routes, seat layouts & boarding verification',
  },
  {
    id: 'agent_re',
    roleBadge: 'Real Estate Agent',
    name: 'Bible Hill Estates',
    email: 'agent.realestate@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Plot boundaries, 360° views & property visit requests',
  },
  {
    id: 'owner_free',
    roleBadge: 'Free Tier Owner',
    name: 'Ngaihte General Stores',
    email: 'owner.free@sim.ddoodle.in',
    group: 'Business Owners',
    summary: 'Default Free Tier merchant account for upgrade testing',
  },
  {
    id: 'staff_shop',
    roleBadge: 'Delegated Staff',
    name: 'Dorcas Counter Staff',
    email: 'staff.shop@sim.ddoodle.in',
    group: 'Staff & Logistics',
    summary: 'Counter operator with delegated storefront permissions',
  },
  {
    id: 'driver_pnd',
    roleBadge: 'Pick N Drop Driver',
    name: 'Lamka Delivery Rider',
    email: 'driver.pnd@sim.ddoodle.in',
    group: 'Staff & Logistics',
    summary: 'Verified two-wheeler driver for parcel & ride dispatch',
  },
  {
    id: 'mediator',
    roleBadge: 'Dispatch Mediator',
    name: 'Lamka Hub Mediator',
    email: 'mediator.lamka@sim.ddoodle.in',
    group: 'Staff & Logistics',
    summary: 'Hub dispatch coordinator & manual payment verification desk',
  },
];

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
};

function disabledResponse() {
  return NextResponse.json(
    { enabled: false, accounts: [], password: null },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * GET /api/dev/demo-accounts
 *
 * Server-gated staging/demo account directory & unified SIM_PASSWORD resolver.
 * Keeps demo credentials out of client bundles and immediately disables itself
 * whenever Live Launch Mode (`hide_sample_data === true`) or `enable_demo_login === false`.
 */
export async function GET() {
  const isProd = process.env.NODE_ENV === 'production';
  const envDemoAuthEnabled =
    (process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH || '').trim() === 'true';

  let hideSampleData = false;
  let enableDemoLogin = true;
  let hasLiveSettings = false;

  try {
    const supabase = createServerSupabaseReadClient();
    if (supabase) {
      const { data, error } = await supabase
        .from('platform_settings')
        .select('key, value')
        .in('key', ['operations_config', 'hide_sample_data', 'feature_flags']);

      if (!error && Array.isArray(data)) {
        hasLiveSettings = true;
        const map = new Map<string, unknown>();
        for (const row of data as Array<{ key?: string; value?: unknown }>) {
          if (row.key) map.set(row.key, row.value);
        }

        const ops = normalizeOperationsConfig(
          map.get('operations_config'),
          map.get('hide_sample_data')
        );
        const featureFlags = asRecord(map.get('feature_flags'));

        hideSampleData =
          ops.hide_sample_data === true ||
          featureFlags.hide_sample_data === true;

        const featureDemoFlag =
          typeof featureFlags.enable_demo_login === 'boolean'
            ? featureFlags.enable_demo_login
            : undefined;

        enableDemoLogin =
          !hideSampleData &&
          ops.enable_demo_login !== false &&
          featureDemoFlag !== false;
      }
    }
  } catch {
    // If settings cannot be read in production, fail closed below.
    hasLiveSettings = false;
  }

  // Live Launch Mode or explicit Demo Login disable always shuts off demo credentials.
  if (hideSampleData || !enableDemoLogin) {
    return disabledResponse();
  }

  // In production, require either NEXT_PUBLIC_ENABLE_DEMO_AUTH === 'true'
  // OR confirmed live platform_settings with hide_sample_data === false AND enable_demo_login === true.
  if (isProd) {
    const allowedInProd =
      envDemoAuthEnabled ||
      (hasLiveSettings && !hideSampleData && enableDemoLogin);
    if (!allowedInProd) {
      return disabledResponse();
    }
  }

  const simPassword = process.env.SIM_PASSWORD || 'LamkaSim#2026!';

  return NextResponse.json(
    {
      enabled: true,
      password: simPassword,
      accounts: DEMO_PERSONAS,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
