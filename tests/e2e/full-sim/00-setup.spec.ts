import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { BASE_URL, LEDGER_PATH } from './helpers/env';
import { flow, readState, writeState } from './helpers/ledger';
import { count, provisionPersonas, sb } from './helpers/supabase-verify';

/** Global tables whose non-e2e totals must be identical after teardown. */
const BASELINE_TABLES = [
  'listings',
  'subscription_plans',
  'service_hubs',
  'hub_localities',
  'categories',
  'listing_civic_profiles',
  'platform_settings',
  'promo_codes',
  'pay_per_pricing_configs',
  'payment_feature_policies',
  'hub_managers',
  'bulletins',
];

test('00 · pre-flight baseline & persona provisioning', async () => {
  if (process.env.FRESH_LEDGER !== 'false' && !readState().runStartedAt) fs.rmSync(LEDGER_PATH, { force: true });

  const ping = await fetch(`${BASE_URL}/`).then((r) => r.status).catch(() => 0);
  expect(ping, `server reachable at ${BASE_URL}`).toBe(200);

  const baseline: Record<string, number | string> = {};
  for (const t of BASELINE_TABLES) {
    try {
      baseline[t] = await count(t, (q) => q);
    } catch (e) {
      baseline[t] = `ERR ${(e as Error).message.slice(0, 80)}`;
    }
  }
  const { data: civic } = await sb.from('listings').select('id', { count: 'exact', head: false }).eq('listing_vertical', 'public_civic');
  baseline.civic_listings = (civic || []).length;
  flow('00', 'baseline snapshot', 'PASS', JSON.stringify(baseline));

  const state = readState();
  const runStartedAt = state.runStartedAt || new Date(Date.now() - 1000).toISOString();
  const users = await provisionPersonas();
  writeState({ runStartedAt, baseline, users: { ...(state.users || {}), ...users } });
  flow('00', 'persona provisioning (admin API, email_confirm)', 'PASS', `${Object.keys(users).length} personas`);
});
