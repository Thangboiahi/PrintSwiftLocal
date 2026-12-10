import { defineConfig } from '@playwright/test';
import path from 'node:path';

/**
 * v40s focused e2e: Master Layout / Consecutive Plot Splitter.
 *
 *   npm run build && npx next start -H 127.0.0.1 -p 3000
 *   npx playwright test -c tests/e2e/layout-splitter
 *
 * Uses one isolated `layoutagent-v40s.e2e@sim.ddoodle.in` account that is
 * provisioned and torn down (and verified gone) by the spec itself.
 */
const ROOT = path.resolve(__dirname, '../../..');
export const OUT_DIR = path.join(ROOT, 'test-results', 'v40s-layout-splitter');

export default defineConfig({
  testDir: __dirname,
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 10 * 60_000,
  expect: { timeout: 20_000 },
  outputDir: path.join(OUT_DIR, 'artifacts'),
  reporter: [['list'], ['json', { outputFile: path.join(OUT_DIR, 'report.json') }]],
  use: {
    baseURL: (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, ''),
    headless: process.env.HEADLESS !== 'false',
    trace: 'off',
    screenshot: 'only-on-failure',
    actionTimeout: 25_000,
    navigationTimeout: 120_000,
  },
});
