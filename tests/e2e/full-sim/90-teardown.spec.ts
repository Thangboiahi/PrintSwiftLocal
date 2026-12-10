import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { OUT_DIR, STATE_PATH } from './helpers/env';
import { ledger, readState } from './helpers/ledger';
import { countTaggedGlobals, listE2eUsers, teardownE2e, teardownTaggedGlobals, verifyTeardown } from './helpers/supabase-verify';

/**
 * Removes every *.e2e@sim.ddoodle.in auth user, every row keyed to them, their
 * Storage blobs, and run-tagged global rows (E2E promo codes, v40e2e categories /
 * localities). Non-e2e accounts are never matched. `audit_logs` rows are
 * immutable by design (trg_audit_logs_immutable) and are left in place.
 *
 * Run alone: npx playwright test -c tests/e2e/full-sim 90-teardown
 * Skipped when KEEP_SIM_DATA=true.
 */
test('90 · e2e teardown (users, rows, blobs, tagged globals)', async () => {
  test.skip(process.env.KEEP_SIM_DATA === 'true', 'KEEP_SIM_DATA=true');
  const lines: string[] = [];
  const log = (l: string) => {
    lines.push(l);
    console.log(`[teardown] ${l}`);
  };
  const before = await listE2eUsers();
  const formerIds = [...new Set([...before.map((u) => u.id), ...Object.values(readState().users || {})])];
  const tracked = (readState().listingIds as string[] | undefined) || [];

  await teardownTaggedGlobals(log);
  const res = await teardownE2e(log, tracked, formerIds);
  await teardownTaggedGlobals(log); // categories freed once their listings are gone

  const leftovers = [...(await verifyTeardown(formerIds)), ...(await countTaggedGlobals())];
  ledger({ kind: 'teardown', chapter: '90', title: 'e2e teardown', status: leftovers.length ? 'FAIL' : 'PASS', detail: `users ${res.users}; ${lines.join(' | ').slice(0, 1500)}; leftovers: ${leftovers.join(', ') || 'none'}` });

  // Start the next run from a clean slate: drop ids/sessions of deleted users.
  if (!leftovers.length) {
    fs.rmSync(STATE_PATH, { force: true });
    fs.rmSync(path.join(OUT_DIR, 'auth'), { recursive: true, force: true });
  }
  expect(leftovers, 'post-teardown leftovers').toEqual([]);
});
