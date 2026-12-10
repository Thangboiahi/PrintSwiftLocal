import { defineConfig } from '@playwright/test';
import path from 'node:path';

/**
 * v40 Full Multi-Role Human-UI Simulation.
 *
 * Chapters run strictly sequentially (workers: 1) because each chapter's UI
 * output (approved partners, plans, listings, orders) feeds the next one,
 * exactly like a real launch. Run against a production build:
 *
 *   npm run build && npx next start -H 127.0.0.1 -p 3000
 *   npx playwright test -c tests/e2e/full-sim
 *
 * Env: BASE_URL (default http://127.0.0.1:3000), SIM_PASSWORD, ONLY_CH=01,02,
 *      KEEP_SIM_DATA=true (skip teardown), HEADLESS=false.
 */
const ROOT = path.resolve(__dirname, '../../..');
export const OUT_DIR = path.join(ROOT, 'test-results', 'v40-full-sim');

export default defineConfig({
  testDir: __dirname,
  testMatch: /\d\d-.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 15 * 60_000,
  expect: { timeout: 20_000 },
  outputDir: path.join(OUT_DIR, 'artifacts'),
  reporter: [
    ['list'],
    ['json', { outputFile: path.join(OUT_DIR, 'playwright-report.json') }],
  ],
  use: {
    baseURL: (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, ''),
    headless: process.env.HEADLESS !== 'false',
    trace: 'off',
    screenshot: 'only-on-failure',
    actionTimeout: 25_000,
    navigationTimeout: 120_000,
  },
});
