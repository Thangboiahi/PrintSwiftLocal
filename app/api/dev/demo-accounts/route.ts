import { NextResponse } from 'next/server';
import { normalizeOperationsConfig } from '@/lib/config/types';
import {
  V40_DEMO_PERSONAS,
  resolveSimPassword,
  type DemoPersonaRecord,
} from '@/lib/dev/demo-seed-engine';
import { createServerSupabaseReadClient } from '@/lib/pick-n-drop/fare';

export const dynamic = 'force-dynamic';

export type { DemoPersonaRecord };

// Canonical 21 seeded `@sim.ddoodle.in` pilot accounts (docs/reports/v40_sim_manifest.json).
// Never includes personal admin or super_admin accounts.
const DEMO_PERSONAS: DemoPersonaRecord[] = V40_DEMO_PERSONAS;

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

  const simPassword = resolveSimPassword();

  return NextResponse.json(
    {
      enabled: true,
      password: simPassword,
      accounts: DEMO_PERSONAS,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
