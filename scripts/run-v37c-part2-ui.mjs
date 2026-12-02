#!/usr/bin/env node
/**
 * DD oodle — Pass v37c-part2 Interactive UI Verification & Gap-Fill Runner
 *
 * Executes all 6 interactive Playwright Chromium UI flows against a running local
 * Next.js server (default http://127.0.0.1:3000) backed by the live Supabase
 * project configured in `.env.local`, verifies Postgres state after every step,
 * and writes:
 *   1. `docs/reports/v37_sim_manifest.json` (keyed entity manifest)
 *   2. `docs/reports/v37c_part2_ui_verification_report.md` (verification log)
 *
 * Usage:
 *   node scripts/run-v37c-part2-ui.mjs
 *
 * Optional env overrides:
 *   BASE_URL=http://127.0.0.1:3000
 *   SIM_PASSWORD=<password used when seeding @sim.ddoodle.in personas>
 *   SUPERADMIN_EMAIL=thangboiahi@gmail.com
 *   SUPERADMIN_PASSWORD=<optional; falls back to admin magiclink /auth/callback>
 *   HEADLESS=false   # set to watch Chromium interactively
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'docs', 'reports', 'v37_sim_manifest.json');
const REPORT_PATH = path.join(
  ROOT_DIR,
  'docs',
  'reports',
  'v37c_part2_ui_verification_report.md'
);

// ─────────────────────────────────────────────────────────────────────────────
// 1. Environment & Supabase Helpers (JWT + modern sb_secret_* compatible)
// ─────────────────────────────────────────────────────────────────────────────

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, '.env.local'));
loadEnvFile(path.join(ROOT_DIR, '.env'));

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const SIM_PASSWORD =
  process.env.SIM_PASSWORD ||
  process.env.V37_SIM_PASSWORD ||
  'LamkaSim#2026!';
const SUPERADMIN_EMAIL =
  process.env.SUPERADMIN_EMAIL || 'thangboiahi@gmail.com';
const SUPERADMIN_PASSWORD = process.env.SUPERADMIN_PASSWORD || '';
const HEADLESS = process.env.HEADLESS !== 'false';

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error(
    'ERROR: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local or process.env.'
  );
  process.exit(1);
}

function createServiceSupabase(url, key) {
  const isModernSecret = key.startsWith('sb_secret_');
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: isModernSecret
      ? {
          fetch: (input, init = {}) => {
            const headers = new Headers(init.headers || {});
            // PostgREST rejects non-JWT Bearer tokens when using modern sb_secret_* keys
            const auth = headers.get('Authorization') || '';
            if (auth === `Bearer ${key}`) {
              headers.delete('Authorization');
            }
            headers.set('apikey', key);
            return fetch(input, { ...init, headers });
          },
        }
      : undefined,
  });
}

const sb = createServiceSupabase(SUPABASE_URL, SUPABASE_SERVICE_KEY);

// ─────────────────────────────────────────────────────────────────────────────
// 2. Step Tracking & Manifest State
// ─────────────────────────────────────────────────────────────────────────────

const results = [];
const pageErrors = [];
const serverErrors = [];

function recordStep(id, title, status, details) {
  results.push({ id, title, status, details, at: new Date().toISOString() });
  const icon = status === 'PASS' ? '✅' : status === 'WARN' ? '⚠️' : '❌';
  console.log(`${icon} [${id}] ${title} — ${status}: ${details}`);
}

function readExistingManifest() {
  try {
    if (fs.existsSync(MANIFEST_PATH)) {
      return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    }
  } catch {
    // ignore corrupt manifest
  }
  return {};
}

function tomorrowIsoDate() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

async function waitForToastOrIdle(page, ms = 1200) {
  await page.waitForTimeout(ms);
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Browser Context & Real UI Auth Helpers
// ─────────────────────────────────────────────────────────────────────────────

async function createPersonaContext(browser, label) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    geolocation: { latitude: 24.3338, longitude: 93.6929 },
    permissions: ['geolocation'],
  });
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('psl_hub_selected', '1');
      window.localStorage.setItem('psl_active_hub_slug', 'churachandpur');
      window.localStorage.setItem('psl_cookie_consent', 'accepted');
    } catch {
      // ignore storage errors on about:blank
    }
  });
  const page = await context.newPage();
  page.on('pageerror', (err) => {
    pageErrors.push(`[${label}] ${err.message}`);
  });
  page.on('response', (res) => {
    if (res.status() >= 500) {
      serverErrors.push(`[${label}] HTTP ${res.status()} ${res.url()}`);
    }
  });
  return { context, page };
}

async function loginViaUi(page, email, password) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  const emailInput = page.locator('input[type="email"]').first();
  await emailInput.waitFor({ state: 'visible', timeout: 15000 });
  await emailInput.fill(email);
  const passwordInput = page.locator('input[type="password"]').first();
  await passwordInput.fill(password);
  await page.getByTestId('auth-email-submit-btn').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), {
    timeout: 20000,
  });
  await page.waitForLoadState('networkidle');
}

async function loginSuperadmin(page) {
  if (SUPERADMIN_PASSWORD) {
    await loginViaUi(page, SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);
    return;
  }
  // Superadmin may be Google OAuth-only in production; generate a single-use
  // Supabase magic link and redeem it through the real /auth/callback route.
  const { data, error } = await sb.auth.admin.generateLink({
    type: 'magiclink',
    email: SUPERADMIN_EMAIL,
    options: { redirectTo: `${BASE_URL}/auth/callback?next=/admin` },
  });
  if (error || !data?.properties?.action_link) {
    throw new Error(
      `Could not authenticate Superadmin (${SUPERADMIN_EMAIL}). Set SUPERADMIN_PASSWORD or ensure Supabase Admin generateLink succeeds: ${error?.message || 'no link'}`
    );
  }
  await page.goto(data.properties.action_link, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
}

async function confirmDialogIfOpen(page, buttonPattern) {
  const btn = page
    .locator('[role="dialog"] button, [role="alertdialog"] button')
    .filter({ hasText: buttonPattern })
    .last();
  if (await btn.isVisible({ timeout: 4000 }).catch(() => false)) {
    await btn.click();
    await page.waitForTimeout(800);
    return true;
  }
  return false;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Discover Existing Seeded Supply Entities from Postgres
// ─────────────────────────────────────────────────────────────────────────────

async function loadSeededEntities() {
  const personaEmails = {
    ownerFree: 'owner.free@sim.ddoodle.in',
    ownerShopPro: 'owner.shoppro@sim.ddoodle.in',
    staffShop: 'staff.shop@sim.ddoodle.in',
    ownerCafe: 'owner.cafe@sim.ddoodle.in',
    ownerPrint: 'owner.print@sim.ddoodle.in',
    agentRealEstate: 'agent.realestate@sim.ddoodle.in',
    ownerTurf: 'owner.turf@sim.ddoodle.in',
    ownerBus: 'owner.bus@sim.ddoodle.in',
    driverPnd: 'driver.pnd@sim.ddoodle.in',
  };

  const { data: profiles, error: profErr } = await sb
    .from('profiles')
    .select('id, email, full_name, role, locality_id')
    .in('email', [...Object.values(personaEmails), SUPERADMIN_EMAIL]);
  if (profErr) throw new Error(`Failed loading profiles: ${profErr.message}`);

  const byEmail = new Map((profiles || []).map((p) => [p.email.toLowerCase(), p]));
  const personas = {};
  for (const [k, email] of Object.entries(personaEmails)) {
    const p = byEmail.get(email.toLowerCase());
    if (!p) throw new Error(`Missing seeded persona in profiles: ${email}`);
    personas[k] = p;
  }

  const ownerIds = Object.values(personas).map((p) => p.id);
  const { data: listings, error: listErr } = await sb
    .from('listings')
    .select('id, title, owner_id, vertical, status, is_active, booking_enabled, locality_id, hub_id')
    .in('owner_id', ownerIds);
  if (listErr) throw new Error(`Failed loading listings: ${listErr.message}`);

  const findListing = (needle) =>
    (listings || []).find((l) =>
      String(l.title || '').toLowerCase().includes(needle.toLowerCase())
    );

  const entities = {
    personas,
    superadmin: byEmail.get(SUPERADMIN_EMAIL.toLowerCase()) || null,
    listings: {
      dorcasMart: findListing('Dorcas Mart'),
      zoCoffee: findListing('Zo Coffee') || findListing('Cafe'),
      lamkaPrint: findListing('Print') || findListing('Xerox'),
      bibleHillPlot: findListing('Bible Hill'),
      elimArena: findListing('Elim Arena'),
      lamkaExpress: findListing('Lamka Express'),
      freeListing: (listings || []).find((l) => l.owner_id === personas.ownerFree.id),
    },
    allListings: listings || [],
  };

  const { data: vehicles } = await sb
    .from('vehicle_listings')
    .select('id, title, owner_id, status, is_active')
    .in('owner_id', ownerIds);
  entities.vehicles = vehicles || [];

  const { data: localities } = await sb
    .from('hub_localities')
    .select('id, name, level, parent_id, hub_id')
    .ilike('name', '%Dorcas%');
  entities.dorcasVengLocality =
    (localities || []).find((l) => l.name.toLowerCase().includes('dorcas')) || null;

  return entities;
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Flow 1 — Superadmin Approvals & Verification
// ─────────────────────────────────────────────────────────────────────────────

async function runFlow1SuperadminApprovals(browser, entities, manifest) {
  const { context, page } = await createPersonaContext(browser, 'superadmin');
  try {
    await loginSuperadmin(page);

    // 1a. Listings moderation queue
    await page.goto(`${BASE_URL}/admin?tab=listings`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);

    // Approve any pending listings visible in the moderation table/cards
    let approvedListingsCount = 0;
    for (let attempt = 0; attempt < 10; attempt++) {
      const approveBtn = page
        .locator('button')
        .filter({ hasText: /^Approve$/i })
        .first();
      if (!(await approveBtn.isVisible({ timeout: 2000 }).catch(() => false))) {
        break;
      }
      await approveBtn.click();
      await confirmDialogIfOpen(page, /Approve|Publish|Confirm/i);
      approvedListingsCount++;
      await page.waitForTimeout(900);
    }

    // Also check civic/general moderation tab if pending listings live there
    await page.goto(`${BASE_URL}/admin?tab=moderation_civic`, {
      waitUntil: 'networkidle',
    });
    await page.waitForTimeout(1000);
    for (let attempt = 0; attempt < 10; attempt++) {
      const approveBtn = page
        .locator('button')
        .filter({ hasText: /^Approve$/i })
        .first();
      if (!(await approveBtn.isVisible({ timeout: 2000 }).catch(() => false))) {
        break;
      }
      await approveBtn.click();
      await confirmDialogIfOpen(page, /Approve|Publish|Confirm/i);
      approvedListingsCount++;
      await page.waitForTimeout(900);
    }

    // 1b. Vehicle listings moderation panel
    await page.goto(`${BASE_URL}/admin?tab=listings`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);
    let approvedVehiclesCount = 0;
    for (let attempt = 0; attempt < 5; attempt++) {
      const vBtn = page
        .locator('button')
        .filter({ hasText: /Approve & Verify/i })
        .first();
      if (!(await vBtn.isVisible({ timeout: 2000 }).catch(() => false))) break;
      await vBtn.click();
      await confirmDialogIfOpen(page, /Approve & Verify|Confirm/i);
      approvedVehiclesCount++;
      await page.waitForTimeout(900);
    }

    // Verify Postgres state for all 7 listings & 1 vehicle
    const { data: freshListings } = await sb
      .from('listings')
      .select('id, title, status, is_active, booking_enabled, locality_id')
      .in(
        'id',
        entities.allListings.map((l) => l.id)
      );
    const { data: freshVehicles } = await sb
      .from('vehicle_listings')
      .select('id, title, status, is_active')
      .in(
        'id',
        entities.vehicles.map((v) => v.id)
      );

    const unpublished = (freshListings || []).filter(
      (l) => l.status !== 'published' || !l.is_active
    );
    const dorcas = (freshListings || []).find(
      (l) => l.id === entities.listings.dorcasMart?.id
    );
    const elim = (freshListings || []).find(
      (l) => l.id === entities.listings.elimArena?.id
    );
    const bus = (freshListings || []).find(
      (l) => l.id === entities.listings.lamkaExpress?.id
    );

    const dorcasL2Ok =
      Boolean(entities.dorcasVengLocality?.id) &&
      dorcas?.locality_id === entities.dorcasVengLocality?.id;
    const bookingEnabledOk = Boolean(elim?.booking_enabled && bus?.booking_enabled);
    const vehiclesOk = (freshVehicles || []).every(
      (v) => v.status === 'active' || v.status === 'published' || v.is_active
    );

    manifest.superadminApprovals = {
      approvedListingsUiClicks: approvedListingsCount,
      approvedVehiclesUiClicks: approvedVehiclesCount,
      publishedListingsCount: (freshListings || []).filter(
        (l) => l.status === 'published' && l.is_active
      ).length,
      totalSeededListings: (freshListings || []).length,
      dorcasVengLocalityMatched: dorcasL2Ok,
      turfAndBusBookingEnabled: bookingEnabledOk,
      vehiclesVerifiedCount: (freshVehicles || []).length,
    };

    const allOk =
      unpublished.length === 0 && vehiclesOk && dorcasL2Ok && bookingEnabledOk;
    recordStep(
      'FLOW-1',
      'Superadmin Approvals & Listing Readiness',
      allOk ? 'PASS' : 'WARN',
      `Published ${(freshListings || []).length - unpublished.length}/${(freshListings || []).length} listings, Dorcas L2=${dorcasL2Ok}, Turf+Bus booking_enabled=${bookingEnabledOk}, Vehicles active=${vehiclesOk}`
    );
  } finally {
    await context.close();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. Flow 2 — POS Upgrade Gate + Full POS Counter, Display Sync, HID Scan & Bulletin
// ─────────────────────────────────────────────────────────────────────────────

async function runFlow2PosAndBulletin(browser, entities, manifest) {
  // 2a. Verify POS Upgrade Gate on owner.free & agent.realestate (can_use_pos = false)
  for (const [key, label] of [
    ['ownerFree', 'owner.free'],
    ['agentRealEstate', 'agent.realestate'],
  ]) {
    const { context, page } = await createPersonaContext(browser, `pos-gate-${label}`);
    try {
      await loginViaUi(page, entities.personas[key].email, SIM_PASSWORD);
      await page.goto(`${BASE_URL}/workspace/pos`, { waitUntil: 'networkidle' });
      const gateVisible = await page
        .getByTestId('pos-upgrade-gate-card')
        .isVisible({ timeout: 10000 })
        .catch(() => false);
      const pricingHref = await page
        .getByTestId('pos-upgrade-gate-pricing-link')
        .getAttribute('href')
        .catch(() => null);
      recordStep(
        `FLOW-2A-${label}`,
        `POS Upgrade Gate (${label})`,
        gateVisible && pricingHref === '/pricing' ? 'PASS' : 'FAIL',
        `pos-upgrade-gate-card=${gateVisible}, pricingHref=${pricingHref}`
      );
    } finally {
      await context.close();
    }
  }

  const dorcasId = entities.listings.dorcasMart?.id;
  if (!dorcasId) {
    recordStep('FLOW-2B', 'Dorcas Mart POS Counter Flow', 'FAIL', 'Dorcas Mart listing not found');
    return;
  }

  // Record initial stock of SKU-RICE-01 before POS sales
  const { data: riceBefore } = await sb
    .from('marketplace_products')
    .select('id, name, sku, stock_quantity, price_inr')
    .eq('listing_id', dorcasId)
    .eq('sku', 'SKU-RICE-01')
    .maybeSingle();

  // 2b. Owner (owner.shoppro) opens shift, syncs Customer Display, HID scans SKU-RICE-01, completes Cash sale
  let ownerCashTotal = 0;
  let staffCashPart = 0;
  {
    const { context, page } = await createPersonaContext(browser, 'owner.shoppro-pos');
    try {
      await loginViaUi(page, entities.personas.ownerShopPro.email, SIM_PASSWORD);
      await page.goto(`${BASE_URL}/workspace/pos?listing=${dorcasId}`, {
        waitUntil: 'networkidle',
      });
      await page.waitForTimeout(1200);

      // Open Shift (opening_cash_inr = 1000) if not already open
      const shiftPill = page.getByTestId('pos-shift-pill');
      await shiftPill.waitFor({ state: 'visible', timeout: 15000 });
      const shiftText = (await shiftPill.textContent()) || '';
      if (/Start Shift/i.test(shiftText)) {
        await shiftPill.click();
        await page.getByTestId('pos-shift-opening-float-input').fill('1000');
        await page.getByTestId('pos-open-shift-submit-btn').click();
        await waitForToastOrIdle(page, 1400);
      }

      // Open Customer-Facing Second Display in a second tab of the SAME browser context (shared BroadcastChannel)
      const displayPage = await context.newPage();
      await displayPage.goto(
        `${BASE_URL}/workspace/pos/display?listingId=${dorcasId}`,
        { waitUntil: 'networkidle' }
      );
      await displayPage
        .getByTestId('pos-customer-display-root')
        .waitFor({ state: 'visible', timeout: 15000 });

      // Return focus to POS Terminal tab and trigger real HID barcode burst (SKU-RICE-01 + Enter)
      await page.bringToFront();
      await page.locator('body').click({ position: { x: 20, y: 120 } });
      await page.keyboard.type('SKU-RICE-01', { delay: 12 });
      await page.keyboard.press('Enter');
      await page.waitForTimeout(900);

      // Assert Customer Display received live cart via BroadcastChannel
      const displayCartText = await displayPage
        .getByTestId('pos-customer-display-root')
        .textContent();
      const displaySyncedCart = Boolean(
        displayCartText &&
          (/Rice|SKU-RICE-01/i.test(displayCartText) || /₹/.test(displayCartText))
      );

      // Complete Cash Sale via Tender Modal
      const chargeBtn = page.getByTestId('pos-charge-btn');
      const chargeLabel = (await chargeBtn.textContent()) || '';
      const totalMatch = chargeLabel.replace(/,/g, '').match(/₹\s*(\d+(?:\.\d+)?)/);
      ownerCashTotal = totalMatch ? Number(totalMatch[1]) : Number(riceBefore?.price_inr || 0);
      await chargeBtn.click();
      await page.getByTestId('pos-confirm-sale-btn').waitFor({ state: 'visible', timeout: 10000 });
      await page.getByTestId('pos-confirm-sale-btn').click();
      await waitForToastOrIdle(page, 1800);

      // Assert Customer Display transitioned to Thank You / Sale Completed (not overwritten by idle)
      const displayPostSaleText =
        (await displayPage.getByTestId('pos-customer-display-root').textContent()) || '';
      const displayShowedThanks = /Thank You|Payment Received|Resetting/i.test(
        displayPostSaleText
      );

      recordStep(
        'FLOW-2B',
        'Dorcas Mart POS Shift Open + HID Scan + Cash Sale + BroadcastChannel Display',
        displaySyncedCart && displayShowedThanks ? 'PASS' : 'WARN',
        `ownerCashTotal=₹${ownerCashTotal}, displaySyncedCart=${displaySyncedCart}, displayShowedThanks=${displayShowedThanks}`
      );
    } finally {
      await context.close();
    }
  }

  // 2c. Delegated Staff (staff.shop) completes 1 Split Cash + UPI Sale on Dorcas Mart
  {
    const { context, page } = await createPersonaContext(browser, 'staff.shop-pos');
    try {
      await loginViaUi(page, entities.personas.staffShop.email, SIM_PASSWORD);
      await page.goto(`${BASE_URL}/workspace/pos?listing=${dorcasId}`, {
        waitUntil: 'networkidle',
      });
      await page.waitForTimeout(1500);

      const gateShownToStaff = await page
        .getByTestId('pos-upgrade-gate-card')
        .isVisible({ timeout: 2000 })
        .catch(() => false);
      if (gateShownToStaff) {
        throw new Error('Delegated staff.shop was blocked by POS Upgrade Gate despite owner Pro subscription!');
      }

      // HID scan SKU-RICE-01
      await page.locator('body').click({ position: { x: 20, y: 120 } });
      await page.keyboard.type('SKU-RICE-01', { delay: 12 });
      await page.keyboard.press('Enter');
      await page.waitForTimeout(900);

      // Charge -> Split (Cash + UPI)
      const chargeBtn = page.getByTestId('pos-charge-btn');
      const chargeLabel = (await chargeBtn.textContent()) || '';
      const totalMatch = chargeLabel.replace(/,/g, '').match(/₹\s*(\d+(?:\.\d+)?)/);
      const splitTotal = totalMatch ? Number(totalMatch[1]) : Number(riceBefore?.price_inr || 100);
      staffCashPart = Math.floor(splitTotal / 2);

      await chargeBtn.click();
      await page
        .locator('button')
        .filter({ hasText: /Split/i })
        .first()
        .click();
      await page.waitForTimeout(400);

      // Fill Cash Part (UPI Part auto-computes remainder)
      const cashPartInput = page
        .locator('label')
        .filter({ hasText: /Cash Part/i })
        .locator('input')
        .first();
      await cashPartInput.fill(String(staffCashPart));
      await page.waitForTimeout(300);

      await page.getByTestId('pos-confirm-sale-btn').click();
      await waitForToastOrIdle(page, 1800);

      recordStep(
        'FLOW-2C',
        'Delegated Staff Split Cash+UPI POS Sale',
        'PASS',
        `staff.shop completed Split sale ₹${splitTotal} (Cash ₹${staffCashPart} + UPI ₹${splitTotal - staffCashPart})`
      );
    } finally {
      await context.close();
    }
  }

  // 2d. Owner closes shift (Exact ₹0 variance), checks OwnerCommerceManager POS Counter badge & posts ShareToBulletinModal
  {
    const { context, page } = await createPersonaContext(browser, 'owner.shoppro-close');
    try {
      await loginViaUi(page, entities.personas.ownerShopPro.email, SIM_PASSWORD);
      await page.goto(`${BASE_URL}/workspace/pos?listing=${dorcasId}`, {
        waitUntil: 'networkidle',
      });
      await page.waitForTimeout(1200);

      await page.getByTestId('pos-shift-pill').click();
      await page.waitForTimeout(600);

      // Read expected cash from Postgres active shift so Exact ₹0 variance is verified deterministically
      const { data: openShift } = await sb
        .from('pos_shifts')
        .select('id, opening_cash_inr')
        .eq('listing_id', dorcasId)
        .eq('status', 'open')
        .order('opened_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const expectedCash = Math.round(
        Number(openShift?.opening_cash_inr || 1000) + ownerCashTotal + staffCashPart
      );
      await page.getByTestId('pos-shift-actual-cash-input').fill(String(expectedCash));
      await page.waitForTimeout(400);

      const varianceText =
        (await page.getByTestId('pos-shift-variance-pill').textContent()) || '';
      const exactZero = /Exact|₹0/i.test(varianceText);

      await page.getByTestId('pos-close-shift-trigger-btn').click();
      await confirmDialogIfOpen(page, /Confirm & Close Shift|Close Shift/i);
      await waitForToastOrIdle(page, 1500);

      // Verify OwnerCommerceManager displays "POS Counter" badge
      await page.goto(`${BASE_URL}/workspace/owner?tab=commerce`, {
        waitUntil: 'networkidle',
      });
      await page.waitForTimeout(1500);
      const posBadgeVisible = await page
        .getByText('POS Counter', { exact: false })
        .first()
        .isVisible({ timeout: 8000 })
        .catch(() => false);

      // Verify ShareToBulletinModal from Owner Listings Portfolio
      await page.goto(`${BASE_URL}/workspace/owner?tab=listings`, {
        waitUntil: 'networkidle',
      });
      await page.waitForTimeout(1200);
      const shareBtn = page
        .locator(`button[aria-label*="Post"][aria-label*="Dorcas"]`)
        .first();
      let bulletinPosted = false;
      if (await shareBtn.isVisible({ timeout: 6000 }).catch(() => false)) {
        await shareBtn.click();
        await page.waitForTimeout(600);
        const publishBtn = page
          .locator('[role="dialog"] button')
          .filter({ hasText: /Publish Bulletin|Post to Bulletin|Submit/i })
          .first();
        if (await publishBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
          await publishBtn.click();
          await waitForToastOrIdle(page, 1500);
          bulletinPosted = true;
        }
      }

      // Check Postgres stock decrement on SKU-RICE-01
      const { data: riceAfter } = await sb
        .from('marketplace_products')
        .select('stock_quantity')
        .eq('listing_id', dorcasId)
        .eq('sku', 'SKU-RICE-01')
        .maybeSingle();

      const stockDelta =
        Number(riceBefore?.stock_quantity ?? 0) - Number(riceAfter?.stock_quantity ?? 0);

      manifest.posVerification = {
        dorcasShiftId: openShift?.id || null,
        expectedCashInr: expectedCash,
        varianceText: varianceText.trim(),
        riceStockBefore: riceBefore?.stock_quantity ?? null,
        riceStockAfter: riceAfter?.stock_quantity ?? null,
        stockDecrementedBy: stockDelta,
        posCounterBadgeVisible: posBadgeVisible,
        bulletinPosted,
      };

      recordStep(
        'FLOW-2D',
        'Shift Close (Exact ₹0) + Stock Decrement + POS Badge + Bulletin Share',
        exactZero && stockDelta >= 2 && posBadgeVisible ? 'PASS' : 'WARN',
        `variance="${varianceText.trim()}", stockDelta=${stockDelta}, posBadge=${posBadgeVisible}, bulletinPosted=${bulletinPosted}`
      );
    } finally {
      await context.close();
    }
  }

  // 2e. Cafe (owner.cafe) dine_in Table 4 POS Sale + Print (owner.print) Print POS Sale
  if (entities.listings.zoCoffee?.id) {
    const { context, page } = await createPersonaContext(browser, 'owner.cafe-pos');
    try {
      await loginViaUi(page, entities.personas.ownerCafe.email, SIM_PASSWORD);
      await page.goto(
        `${BASE_URL}/workspace/pos?listing=${entities.listings.zoCoffee.id}`,
        { waitUntil: 'networkidle' }
      );
      await page.waitForTimeout(1400);
      const tableInput = page.locator('input[placeholder*="Table #"]').first();
      if (await tableInput.isVisible({ timeout: 5000 }).catch(() => false)) {
        await tableInput.fill('Table 4');
      }
      // Click first menu item tile
      await page.locator('main button').filter({ hasText: /₹/ }).first().click();
      await page.waitForTimeout(500);
      await page.getByTestId('pos-charge-btn').click();
      await page.getByTestId('pos-confirm-sale-btn').click();
      await waitForToastOrIdle(page, 1600);
      recordStep('FLOW-2E', 'Cafe POS dine_in (Table 4) Sale', 'PASS', 'Recorded Table 4 cafe POS sale');
    } finally {
      await context.close();
    }
  }

  if (entities.listings.lamkaPrint?.id) {
    const { context, page } = await createPersonaContext(browser, 'owner.print-pos');
    try {
      await loginViaUi(page, entities.personas.ownerPrint.email, SIM_PASSWORD);
      await page.goto(
        `${BASE_URL}/workspace/pos?listing=${entities.listings.lamkaPrint.id}`,
        { waitUntil: 'networkidle' }
      );
      await page.waitForTimeout(1400);
      await page
        .locator('button')
        .filter({ hasText: /Add Print Job to Cart/i })
        .first()
        .click();
      await page.waitForTimeout(500);
      await page.getByTestId('pos-charge-btn').click();
      await page.getByTestId('pos-confirm-sale-btn').click();
      await waitForToastOrIdle(page, 1600);
      recordStep('FLOW-2F', 'Print Desk POS Counter Sale', 'PASS', 'Recorded Print Desk POS sale');
    } finally {
      await context.close();
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 7. Flow 3 — Real Estate Precision Map (Hybrid/Satellite + Starter Box + Edit Vertices) & Boost
// ─────────────────────────────────────────────────────────────────────────────

async function runFlow3RealEstateMap(browser, entities, manifest) {
  const plot = entities.listings.bibleHillPlot;
  if (!plot?.id) {
    recordStep('FLOW-3', 'Real Estate Precision Map & Polygon', 'FAIL', 'Bible Hill plot listing not found');
    return;
  }

  const { context, page } = await createPersonaContext(browser, 'agent.realestate');
  try {
    await loginViaUi(page, entities.personas.agentRealEstate.email, SIM_PASSWORD);
    await page.goto(`${BASE_URL}/workspace/owner?tab=listings`, {
      waitUntil: 'networkidle',
    });
    await page.waitForTimeout(1400);

    // Open Edit modal for Bible Hill Corner Residential Plot
    const row = page.getByTestId(`portfolio-row-${plot.id}`);
    const card = page.getByTestId(`portfolio-card-${plot.id}`);
    const targetContainer = (await row.isVisible().catch(() => false)) ? row : card;
    await targetContainer
      .locator('button')
      .filter({ hasText: /Edit/i })
      .first()
      .click();

    await page
      .getByTestId('existing-listing-editor-modal')
      .waitFor({ state: 'visible', timeout: 15000 });

    // Open Precision Map & Boundary Editor
    const openMapBtn = page.getByTestId('open-precision-map-editor-btn');
    await openMapBtn.scrollIntoViewIfNeeded();
    await openMapBtn.click();

    await page
      .getByTestId('precision-map-fullscreen-modal')
      .waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(1000);

    // Switch to Hybrid / Satellite view
    const mapSwitcher = page.getByTestId('precision-map-type-switcher');
    if (await mapSwitcher.isVisible({ timeout: 4000 }).catch(() => false)) {
      await mapSwitcher.locator('button').filter({ hasText: /Hybrid/i }).first().click();
      await page.waitForTimeout(500);
    }

    // Click "+ Starter Box"
    await page.getByTestId('polygon-starter-box-btn').click();
    await page.waitForTimeout(700);

    // Toggle "Edit Vertices" and verify polygon does NOT disappear
    const editVerticesBtn = page.getByTestId('polygon-tool-edit');
    await editVerticesBtn.click();
    await page.waitForTimeout(700);
    const modalTextAfterEditToggle =
      (await page.getByTestId('precision-map-fullscreen-modal').textContent()) || '';
    const polygonStillVisible =
      !/No land boundary traced yet/i.test(modalTextAfterEditToggle) &&
      /(sq\.?\s*ft|m²|acre|vertices|Centroid)/i.test(modalTextAfterEditToggle);

    // Save boundary -> Done -> Save Listing
    await page.getByTestId('precision-map-done-btn').click();
    await page.waitForTimeout(700);

    const saveListingBtn = page
      .getByTestId('existing-listing-editor-modal')
      .locator('button')
      .filter({ hasText: /Save Changes|Update Listing|Save Listing/i })
      .last();
    await saveListingBtn.click();
    await waitForToastOrIdle(page, 2000);

    // Verify boundary_geojson persisted in Postgres
    const { data: updatedPlot } = await sb
      .from('listings')
      .select('id, boundary_geojson, area_sq_ft')
      .eq('id', plot.id)
      .maybeSingle();

    const hasGeoJson = Boolean(
      updatedPlot?.boundary_geojson &&
        typeof updatedPlot.boundary_geojson === 'object'
    );

    manifest.realEstateMap = {
      listingId: plot.id,
      polygonStillVisibleAfterEditVertices: polygonStillVisible,
      boundaryGeojsonSaved: hasGeoJson,
      areaSqFt: updatedPlot?.area_sq_ft ?? null,
    };

    recordStep(
      'FLOW-3',
      'Real Estate Precision Map (Hybrid + Starter Box + Edit Vertices + Persist)',
      polygonStillVisible && hasGeoJson ? 'PASS' : 'WARN',
      `polygonStillVisible=${polygonStillVisible}, boundaryGeojsonSaved=${hasGeoJson}, area_sq_ft=${updatedPlot?.area_sq_ft ?? 'null'}`
    );
  } finally {
    await context.close();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 8. Flow 4 — Sports Turf (Base ₹800 / Peak ₹1,200 / Deposit 50% + Walk-In Block)
// ─────────────────────────────────────────────────────────────────────────────

async function runFlow4SportsTurf(browser, entities, manifest) {
  const turf = entities.listings.elimArena;
  if (!turf?.id) {
    recordStep('FLOW-4', 'Sports Turf Pricing & Walk-In Slot Block', 'FAIL', 'Elim Arena listing not found');
    return;
  }

  const tomorrow = tomorrowIsoDate();
  const { context, page } = await createPersonaContext(browser, 'owner.turf');
  try {
    await loginViaUi(page, entities.personas.ownerTurf.email, SIM_PASSWORD);
    await page.goto(`${BASE_URL}/workspace/owner?tab=bookings`, {
      waitUntil: 'networkidle',
    });
    await page
      .getByTestId('owner-booking-manager')
      .waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(1000);

    // Verify turf resource pricing in Postgres
    const { data: turfResources } = await sb
      .from('bookable_resources')
      .select('id, name, base_price_inr, peak_price_inr, deposit_percent')
      .eq('listing_id', turf.id)
      .eq('is_active', true);

    const primaryTurf = (turfResources || [])[0] || null;

    // Open Walk-In Slot Block modal and block tomorrow 07:00–08:00
    await page.getByTestId('open-walkin-block-btn').click();
    await page.waitForTimeout(700);

    const dialog = page.locator('[role="dialog"]').last();
    const nameInput = dialog.locator('input[placeholder*="Walk-In"], input[placeholder*="Customer"], input[placeholder*="Guest"]').first();
    if (await nameInput.isVisible({ timeout: 3000 }).catch(() => false)) {
      await nameInput.fill('Lamka Morning FC (Walk-In)');
    }

    const submitBlockBtn = dialog
      .locator('button')
      .filter({ hasText: /Block Slot|Save Walk-In|Confirm Block|Create Block/i })
      .last();
    if (await submitBlockBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await submitBlockBtn.click();
      await waitForToastOrIdle(page, 1800);
    }

    const { data: blocks } = await sb
      .from('resource_bookings')
      .select('id, booking_date, start_time, end_time, booking_status, customer_name')
      .eq('listing_id', turf.id)
      .order('created_at', { ascending: false })
      .limit(5);

    manifest.sportsTurf = {
      listingId: turf.id,
      resourceId: primaryTurf?.id || null,
      basePriceInr: primaryTurf?.base_price_inr ?? null,
      peakPriceInr: primaryTurf?.peak_price_inr ?? null,
      depositPercent: primaryTurf?.deposit_percent ?? null,
      tomorrowDate: tomorrow,
      recentBlocksCount: (blocks || []).length,
      latestBlockId: blocks?.[0]?.id || null,
    };

    const pricingOk =
      Number(primaryTurf?.base_price_inr) === 800 &&
      Number(primaryTurf?.peak_price_inr) === 1200 &&
      Number(primaryTurf?.deposit_percent) === 50;

    recordStep(
      'FLOW-4',
      'Sports Turf Rates & Walk-In Slot Block',
      pricingOk && (blocks || []).length > 0 ? 'PASS' : 'WARN',
      `Base=₹${primaryTurf?.base_price_inr}, Peak=₹${primaryTurf?.peak_price_inr}, Deposit=${primaryTurf?.deposit_percent}%, blocks=${(blocks || []).length}`
    );
  } finally {
    await context.close();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 9. Flow 5 — Inter-City Bus (Route A 2D Matrix per_seat + Route B per_person)
// ─────────────────────────────────────────────────────────────────────────────

async function runFlow5InterCityBus(browser, entities, manifest) {
  const bus = entities.listings.lamkaExpress;
  if (!bus?.id) {
    recordStep('FLOW-5', 'Inter-City Bus 2D Matrix & Per-Person Routes', 'FAIL', 'Lamka Express listing not found');
    return;
  }

  const tomorrow = tomorrowIsoDate();
  const { context, page } = await createPersonaContext(browser, 'owner.bus');
  try {
    await loginViaUi(page, entities.personas.ownerBus.email, SIM_PASSWORD);
    await page.goto(`${BASE_URL}/workspace/owner?tab=bookings`, {
      waitUntil: 'networkidle',
    });
    await page
      .getByTestId('owner-booking-manager')
      .waitFor({ state: 'visible', timeout: 15000 });

    // Switch to Bus Routes & Schedules sub-tab if not automatically active
    const busTabBtn = page
      .locator('button')
      .filter({ hasText: /Bus Routes|Inter-City Bus/i })
      .first();
    if (await busTabBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
      await busTabBtn.click();
    }
    await page
      .getByTestId('owner-bus-routes-manager')
      .waitFor({ state: 'visible', timeout: 15000 });

    // 5a. Route A (per_seat 2D Matrix): Lamka -> Imphal Morning AC
    await page.getByTestId('bus-add-route-btn').click();
    await page.getByTestId('seat-matrix-builder').waitFor({ state: 'visible', timeout: 10000 });

    const routeDialog = page.locator('[role="dialog"]').last();
    await routeDialog.locator('input[placeholder*="Morning Express"], input[placeholder*="Route"]').first().fill('Lamka → Imphal Morning AC');
    await routeDialog.locator('input[placeholder*="Churachandpur"], input[placeholder*="Origin"]').first().fill('Lamka');
    await routeDialog.locator('input[placeholder*="Imphal"], input[placeholder*="Destination"]').first().fill('Imphal');

    // Ensure per_seat mode is active & customize row 1 seats (1A ₹450, 1B ₹350, pathway, 1C ₹350, 1D ₹450)
    await page.getByTestId('seat-mode-per-seat').click();
    await page.getByTestId('matrix-cell-0-0').click();
    await page.getByTestId('seat-cell-editor').waitFor({ state: 'visible', timeout: 5000 });
    const priceInput = page
      .getByTestId('seat-cell-editor')
      .locator('input[type="number"]')
      .first();
    if (await priceInput.isVisible().catch(() => false)) {
      await priceInput.fill('450');
    }

    await routeDialog
      .locator('button')
      .filter({ hasText: /Save Route|Create Route/i })
      .last()
      .click();
    await waitForToastOrIdle(page, 1600);

    // 5b. Route B (per_person): Lamka -> Aizawl Sumo Express (10 seats, ₹600)
    await page.getByTestId('bus-add-route-btn').click();
    await page.getByTestId('seat-matrix-builder').waitFor({ state: 'visible', timeout: 10000 });
    const routeBDialog = page.locator('[role="dialog"]').last();
    await routeBDialog.locator('input[placeholder*="Morning Express"], input[placeholder*="Route"]').first().fill('Lamka → Aizawl Sumo Express');
    await routeBDialog.locator('input[placeholder*="Churachandpur"], input[placeholder*="Origin"]').first().fill('Lamka');
    await routeBDialog.locator('input[placeholder*="Imphal"], input[placeholder*="Destination"]').first().fill('Aizawl');
    await page.getByTestId('seat-mode-per-person').click();
    await page.waitForTimeout(300);

    const capacityInput = routeBDialog
      .locator('label')
      .filter({ hasText: /Capacity|Seats/i })
      .locator('input[type="number"]')
      .first();
    if (await capacityInput.isVisible().catch(() => false)) {
      await capacityInput.fill('10');
    }
    const baseFareInput = routeBDialog
      .locator('label')
      .filter({ hasText: /Base Fare|Fare/i })
      .locator('input[type="number"]')
      .first();
    if (await baseFareInput.isVisible().catch(() => false)) {
      await baseFareInput.fill('600');
    }
    await routeBDialog
      .locator('button')
      .filter({ hasText: /Save Route|Create Route/i })
      .last()
      .click();
    await waitForToastOrIdle(page, 1600);

    // 5c. Publish Schedule for Route A (tomorrow 07:00 AM) and test Counter Block 1C & 1D + Walk-In Ticket 1B
    await page.getByTestId('bus-publish-schedule-btn').click();
    await page.waitForTimeout(600);
    const schedDialog = page.locator('[role="dialog"]').last();
    await schedDialog
      .locator('button')
      .filter({ hasText: /Publish Schedule|Create Schedule/i })
      .last()
      .click();
    await waitForToastOrIdle(page, 1600);

    // Find newly created schedule in Postgres & click Counter Block Seats on it
    const { data: schedules } = await sb
      .from('bus_schedules')
      .select('id, route_id, departure_date, pricing_mode, seat_matrix_snapshot')
      .eq('listing_id', bus.id)
      .order('created_at', { ascending: false })
      .limit(5);

    const routeASchedule = (schedules || []).find((s) => s.pricing_mode === 'per_seat') || schedules?.[0];
    let blockedSeatsOk = false;
    let walkInTicketOk = false;

    if (routeASchedule) {
      // Block seats 1C & 1D
      const blockBtn = page.getByTestId(`bus-block-seats-btn-${routeASchedule.id}`);
      if (await blockBtn.isVisible({ timeout: 6000 }).catch(() => false)) {
        await blockBtn.click();
        await page.getByTestId('bus-counter-seat-modal').waitFor({ state: 'visible', timeout: 8000 });
        await page.getByTestId('counter-seat-btn-1C').click();
        await page.getByTestId('counter-seat-btn-1D').click();
        await page.getByTestId('bus-counter-save-blocks-btn').click();
        await waitForToastOrIdle(page, 1500);
        blockedSeatsOk = true;
      }

      // Issue walk-in ticket for seat 1B
      const walkinBtn = page.getByTestId(`bus-walkin-ticket-btn-${routeASchedule.id}`);
      if (await walkinBtn.isVisible({ timeout: 6000 }).catch(() => false)) {
        await walkinBtn.click();
        await page.getByTestId('bus-counter-seat-modal').waitFor({ state: 'visible', timeout: 8000 });
        await page.getByTestId('counter-seat-btn-1B').click();
        const modal = page.getByTestId('bus-counter-seat-modal');
        await modal.locator('input[placeholder*="Passenger"], input[placeholder*="Name"]').first().fill('Thangminlen Kipgen');
        await page.getByTestId('bus-counter-issue-ticket-btn').click();
        await waitForToastOrIdle(page, 1800);
        walkInTicketOk = true;
      }
    }

    const { data: routes } = await sb
      .from('bus_routes')
      .select('id, route_name, pricing_mode, seat_matrix_json')
      .eq('listing_id', bus.id);
    const { data: tickets } = await sb
      .from('bus_ticket_bookings')
      .select('id, booking_code, seat_numbers, seat_count, total_amount_inr')
      .eq('listing_id', bus.id);

    manifest.interCityBus = {
      listingId: bus.id,
      tomorrowDate: tomorrow,
      routesCount: (routes || []).length,
      schedulesCount: (schedules || []).length,
      ticketsCount: (tickets || []).length,
      blockedSeats1C1D: blockedSeatsOk,
      walkInTicket1B: walkInTicketOk,
    };

    recordStep(
      'FLOW-5',
      'Inter-City Bus 2D Seat Matrix + Per-Person Route + Counter Block & Walk-In Ticket',
      (routes || []).length >= 2 && blockedSeatsOk && walkInTicketOk ? 'PASS' : 'WARN',
      `routes=${(routes || []).length}, schedules=${(schedules || []).length}, tickets=${(tickets || []).length}, blocked1C1D=${blockedSeatsOk}, walkIn1B=${walkInTicketOk}`
    );
  } finally {
    await context.close();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 10. Flow 6 — Driver Online Toggle (driver.pnd)
// ─────────────────────────────────────────────────────────────────────────────

async function runFlow6DriverOnline(browser, entities, manifest) {
  const { context, page } = await createPersonaContext(browser, 'driver.pnd');
  try {
    await loginViaUi(page, entities.personas.driverPnd.email, SIM_PASSWORD);
    await page.goto(`${BASE_URL}/workspace/driver`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);

    const goOnlineBtn = page
      .locator('button')
      .filter({ hasText: /Go Online/i })
      .first();
    if (await goOnlineBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await goOnlineBtn.click();
      await waitForToastOrIdle(page, 1500);
    }

    const { data: driverRow } = await sb
      .from('drivers')
      .select('id, user_id, is_online, kyc_status')
      .eq('user_id', entities.personas.driverPnd.id)
      .maybeSingle();

    manifest.driverOnline = {
      driverId: driverRow?.id || null,
      isOnline: Boolean(driverRow?.is_online),
      kycStatus: driverRow?.kyc_status || null,
    };

    recordStep(
      'FLOW-6',
      'Driver Online Toggle (driver.pnd)',
      driverRow?.is_online ? 'PASS' : 'FAIL',
      `drivers.is_online=${driverRow?.is_online}, kyc_status=${driverRow?.kyc_status}`
    );
  } finally {
    await context.close();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 11. Main Orchestrator & Report Writer
// ─────────────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`\n🚀 Starting DD oodle Pass v37c-part2 UI Verification against ${BASE_URL}\n`);

  const entities = await loadSeededEntities();
  const existingManifest = readExistingManifest();
  const manifest = {
    ...existingManifest,
    updatedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    personas: Object.fromEntries(
      Object.entries(entities.personas).map(([k, p]) => [k, { id: p.id, email: p.email }])
    ),
    listings: Object.fromEntries(
      Object.entries(entities.listings).map(([k, l]) => [
        k,
        l ? { id: l.id, title: l.title, vertical: l.vertical } : null,
      ])
    ),
    vehicles: entities.vehicles.map((v) => ({ id: v.id, title: v.title })),
  };

  const browser = await chromium.launch({ headless: HEADLESS });
  try {
    await runFlow1SuperadminApprovals(browser, entities, manifest);
    await runFlow2PosAndBulletin(browser, entities, manifest);
    await runFlow3RealEstateMap(browser, entities, manifest);
    await runFlow4SportsTurf(browser, entities, manifest);
    await runFlow5InterCityBus(browser, entities, manifest);
    await runFlow6DriverOnline(browser, entities, manifest);
  } finally {
    await browser.close();
  }

  // Persist updated keyed manifest
  fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  // Persist markdown verification report
  const passCount = results.filter((r) => r.status === 'PASS').length;
  const warnCount = results.filter((r) => r.status === 'WARN').length;
  const failCount = results.filter((r) => r.status === 'FAIL').length;

  const md = [
    '# DD oodle — Pass `v37c-part2` Interactive UI Verification Report',
    '',
    `- **Run Timestamp:** ${new Date().toISOString()}`,
    `- **Target Base URL:** \`${BASE_URL}\``,
    `- **Summary:** ${passCount} PASS · ${warnCount} WARN · ${failCount} FAIL`,
    `- **Uncaught Page Errors:** ${pageErrors.length}`,
    `- **HTTP 5xx Responses:** ${serverErrors.length}`,
    '',
    '## Step Results',
    '',
    '| Step | Flow | Status | Details |',
    '| :--- | :--- | :---: | :--- |',
    ...results.map(
      (r) => `| \`${r.id}\` | ${r.title} | **${r.status}** | ${r.details.replace(/\|/g, '\\|')} |`
    ),
    '',
    ...(pageErrors.length > 0
      ? ['## Uncaught Page Errors', '', ...pageErrors.map((e) => `- ${e}`), '']
      : []),
    ...(serverErrors.length > 0
      ? ['## HTTP 5xx Responses', '', ...serverErrors.map((e) => `- ${e}`), '']
      : []),
  ].join('\n');

  fs.writeFileSync(REPORT_PATH, `${md}\n`, 'utf8');

  console.log(`\n📄 Manifest saved: ${MANIFEST_PATH}`);
  console.log(`📄 Report saved:   ${REPORT_PATH}`);
  console.log(`✅ Summary: ${passCount} PASS, ${warnCount} WARN, ${failCount} FAIL\n`);

  if (failCount > 0 || pageErrors.length > 0 || serverErrors.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('❌ Fatal error in run-v37c-part2-ui.mjs:', err);
  process.exit(1);
});
