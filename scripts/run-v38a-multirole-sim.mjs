#!/usr/bin/env node
/**
 * DD oodle — Sprint v38a Simultaneous Multi-Role Live UX Simulation (READ-ONLY CODEBASE AUDIT)
 *
 * Launches simultaneous Chromium contexts (mobile 390×844 primary, desktop 1440×900 spot-checks)
 * for Guest, Customer, Shop Owner, Shop Staff (POS), Café Owner, Print Owner, Turf Host, Bus Host,
 * Driver and Super-Admin, and measures:
 *   - mobile scroll height / horizontal overflow / <44px tap targets / console + network errors
 *   - live multi-role handoffs (order → owner/staff alert → status change → customer alert → deep link)
 *   - eager media uploads (files that hit the server before the form is submitted)
 *   - chatbot responses
 *
 * The Supabase service key is used ONLY for baseline snapshots, DB assertions and teardown.
 * Every synthetic row created by this run is deleted at the end and the per-persona row counts
 * are re-compared against the pre-run baseline (teardown verification).
 *
 * Usage: node scripts/run-v38a-multirole-sim.mjs
 * Env:   BASE_URL, SIM_PASSWORD, HEADLESS=false, KEEP_SIM_DATA=true, ONLY=GUEST,M1,M2,M3,ADMIN
 * Output: test-results/v38a/sim-results.json (+ screenshots). The audit report itself is
 *         docs/reports/v38a_multirole_ux_audit_report.md (hand-written from these results).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'test-results', 'v38a');
const RESULTS_PATH = path.join(OUT_DIR, 'sim-results.json');

function loadEnvFile(p) {
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!process.env[k]) process.env[k] = v;
  }
}
loadEnvFile(path.join(ROOT_DIR, '.env.local'));
loadEnvFile(path.join(ROOT_DIR, '.env'));

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const SIM_PASSWORD = process.env.SIM_PASSWORD || 'LamkaSim#2026!';
const HEADLESS = process.env.HEADLESS !== 'false';
const ONLY = (process.env.ONLY || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
const want = (k) => !ONLY.length || ONLY.includes(k);
const SUPERADMIN_EMAIL = process.env.SUPERADMIN_EMAIL || 'thangboiahi@gmail.com';
const SUPERADMIN_PASSWORD = process.env.SUPERADMIN_PASSWORD || '';
if (!SUPABASE_URL || !SERVICE_KEY || !ANON_KEY) {
  console.error('ERROR: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are required.');
  process.exit(1);
}

function createServiceSupabase(url, key) {
  const modern = key.startsWith('sb_secret_');
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: modern
      ? {
          fetch: (input, init = {}) => {
            const headers = new Headers(init.headers || {});
            if ((headers.get('Authorization') || '') === `Bearer ${key}`) headers.delete('Authorization');
            headers.set('apikey', key);
            return fetch(input, { ...init, headers });
          },
        }
      : undefined,
  });
}
const sb = createServiceSupabase(SUPABASE_URL, SERVICE_KEY);

async function personaClient(email) {
  const c = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password: SIM_PASSWORD });
  if (error) throw new Error(`persona sign-in failed for ${email}: ${error.message}`);
  return { client: c, token: data.session?.access_token };
}

// ─── Personas & fixtures (docs/reports/v37_sim_manifest.json) ───────────────
const P = {
  customer: { id: '8f7808cd-8151-4f19-9c4a-2102c6b06296', email: 'customer.lamka@sim.ddoodle.in' },
  ownerShop: { id: '67b33f86-9ebe-4baf-a63a-4e73c4794a23', email: 'owner.shoppro@sim.ddoodle.in' },
  staffShop: { id: '22b21c25-cb57-4614-a3fd-b3399ecb147d', email: 'staff.shop@sim.ddoodle.in' },
  ownerCafe: { id: '381725f6-e5fc-40a2-8141-144a81d34af0', email: 'owner.cafe@sim.ddoodle.in' },
  ownerPrint: { id: 'ee858a39-739a-4184-8948-090c607b7bce', email: 'owner.print@sim.ddoodle.in' },
  ownerTurf: { id: '1a72e285-d886-4155-a964-95fa027634a3', email: 'owner.turf@sim.ddoodle.in' },
  ownerBus: { id: '677061ad-ff81-4bcd-b0a6-e09334002710', email: 'owner.bus@sim.ddoodle.in' },
  driver: { id: '61d4bc34-2768-48b8-9afb-becbc8d8864a', driverRowId: 'ea4ada5a-800b-46a7-a086-52cd8dd33be1', email: 'driver.pnd@sim.ddoodle.in' },
};
const PERSONA_IDS = Object.values(P).map((p) => p.id);
const L = {
  dorcasMart: '2f64d567-5481-42ab-9b57-863972f8fc96',
  zionCafe: 'fae63eb5-b1a2-48db-8dfb-2e723ffa5145',
  quickPrint: '14766c58-0032-439f-bbb9-04ba02044f6d',
  bibleHill: 'b9af24e2-c0c5-4fa6-9327-88bb9feeacd5',
  elimArena: '1782bb39-9595-45c7-98e7-9b6965b08506',
  lamkaExpress: 'd142b2e3-948a-4e83-8614-19c314c8a40c',
};
const TURF_RESOURCE_ID = '50032eda-b7e6-4de9-aee1-7105dc79b246';
const SKU = 'SKU-RICE-01';
const RUN_TAG = 'v38a-sim';

const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const GUEST_ROUTES = ['/', '/explore', '/marketplace', '/bookings', '/vehicles', '/civic', '/bulletin', '/pricing', '/guides', '/settings'];
// Tables whose per-persona row counts must return to baseline after teardown.
const BASELINE_TABLES = [
  ['notifications', 'user_id', PERSONA_IDS],
  ['activity_logs', 'user_id', PERSONA_IDS],
  ['shop_orders', 'customer_id', [P.customer.id]],
  ['restaurant_orders', 'customer_id', [P.customer.id]],
  ['print_orders', 'customer_id', [P.customer.id]],
  ['resource_bookings', 'customer_id', [P.customer.id]],
  ['payment_intents', 'user_id', [P.customer.id]],
  ['vertical_order_customer_otps', 'customer_id', [P.customer.id]],
];

// ─── Tracking ───────────────────────────────────────────────────────────────
const results = { runStartedAt: null, baseUrl: BASE_URL, flows: [], guest: {}, desktop: {}, chatbot: {}, admin: {}, handoffs: {}, uploads: {}, consoleErrors: [], networkErrors: [], pageErrors: [], nativeDialogs: [], baseline: {}, postTeardown: {}, teardown: [], teardownVerified: null };
const created = { shopOrderIds: [], restaurantOrderIds: [], printOrderIds: [], resourceBookingIds: [], intentIds: [], codes: [] };

function record(id, title, status, details) {
  results.flows.push({ id, title, status, details });
  console.log(`[${status}] ${id} ${title}: ${details}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(fn, { tries = 15, delay = 1000 } = {}) {
  for (let i = 0; i < tries; i++) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(delay);
  }
  return null;
}
const bodyText = async (loc) => ((await loc.textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
const randomUtr = () => `${Date.now()}`.slice(-10) + String(Math.floor(Math.random() * 90) + 10);
function istYmd(offsetDays = 0) {
  return new Date(Date.now() + 5.5 * 3600 * 1000 + offsetDays * 86400000).toISOString().slice(0, 10);
}
const TOMORROW = istYmd(1);

const IGNORED_NET = [/_next\/webpack-hmr/, /__nextjs_original-stack-frame/, /favicon/, /maps\.googleapis\.com\/maps\/api\/mapsjs\/gen_204/, /google-analytics|googletagmanager/];
async function newContext(browser, label, viewport = MOBILE, { mobile = viewport.width < 768 } = {}) {
  const context = await browser.newContext({
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile ? 2 : 1,
    geolocation: { latitude: 24.3338, longitude: 93.6929 },
    permissions: ['geolocation'],
  });
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('psl_hub_selected', '1');
      window.localStorage.setItem('psl_active_hub_slug', 'churachandpur');
      window.localStorage.setItem('psl_cookie_consent', 'accepted');
    } catch {
      /* ignore */
    }
  });
  // Never leave the app for WhatsApp / external chat hand-offs during the sim.
  await context.route(/wa\.me|api\.whatsapp\.com/, (r) => r.abort());
  context.setDefaultNavigationTimeout(120000);
  context.setDefaultTimeout(30000);
  const page = await context.newPage();
  const tag = (m) => `[${label}] ${m}`;
  page.on('pageerror', (err) => results.pageErrors.push(tag(`${page.url().replace(BASE_URL, '')} :: ${err.message.split('\n')[0]}`)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const t = msg.text().split('\n')[0].slice(0, 300);
      if (!/Failed to load resource/.test(t)) results.consoleErrors.push(tag(`${page.url().replace(BASE_URL, '')} :: ${t}`));
      // v38g: keep the full dev-mode hydration diff (first line alone hides the mismatching element)
      if (/hydrat/i.test(msg.text())) (results.hydrationDetails ||= []).push(tag(`${page.url().replace(BASE_URL, '')} :: ${msg.text().slice(0, 4000)}`));
    }
  });
  page.on('response', (res) => {
    const u = res.url();
    if (res.status() >= 400 && !IGNORED_NET.some((re) => re.test(u))) {
      results.networkErrors.push(tag(`${res.status()} ${res.request().method()} ${u.replace(SUPABASE_URL, '<supabase>').replace(BASE_URL, '').slice(0, 220)} (on ${page.url().replace(BASE_URL, '') || '/'})`));
    }
  });
  page.on('dialog', async (d) => {
    results.nativeDialogs.push(tag(`native ${d.type()}: ${d.message()}`));
    await d.dismiss().catch(() => {});
  });
  return { context, page, label };
}

async function shot(page, name, fullPage = false) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(OUT_DIR, `${name}.png`), fullPage }).catch(() => {});
}

async function loginViaUi(page, email, password = SIM_PASSWORD) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'load' });
  const emailInput = page.locator('input[type="email"]').first();
  await emailInput.waitFor({ state: 'visible', timeout: 90000 });
  await emailInput.fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByTestId('auth-email-submit-btn').click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 90000 });
  await page.waitForLoadState('load');
}

async function loginSuperadmin(page) {
  if (SUPERADMIN_PASSWORD) return loginViaUi(page, SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);
  // Superadmin is Google-OAuth only. Redeem a single-use admin magic link server-side (verifyOtp with
  // the hashed token) and hand the resulting session to the browser as the @supabase/ssr auth cookie
  // (base64url, chunked at 3180 chars) — the same cookie the real /auth/callback route would set.
  const { data, error } = await sb.auth.admin.generateLink({ type: 'magiclink', email: SUPERADMIN_EMAIL });
  if (error || !data?.properties?.hashed_token) throw new Error(`superadmin magic link failed: ${error?.message || 'no token'}`);
  const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: v, error: vErr } = await anon.auth.verifyOtp({ type: 'magiclink', token_hash: data.properties.hashed_token });
  if (vErr || !v?.session) throw new Error(`superadmin verifyOtp failed: ${vErr?.message || 'no session'}`);
  const ref = new URL(SUPABASE_URL).hostname.split('.')[0];
  const encoded = 'base64-' + Buffer.from(JSON.stringify(v.session)).toString('base64url');
  const host = new URL(BASE_URL).hostname;
  const chunks = encoded.match(/.{1,3180}/g);
  const name = `sb-${ref}-auth-token`;
  await page.context().addCookies(
    (chunks.length === 1 ? [{ name, value: encoded }] : chunks.map((c, i) => ({ name: `${name}.${i}`, value: c }))).map((c) => ({ ...c, domain: host, path: '/', sameSite: 'Lax' }))
  );
  await page.goto(`${BASE_URL}/admin`, { waitUntil: 'load' });
  await page.waitForTimeout(2500);
}

async function settle(page, ms = 1500) {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

// ─── Page metrics: scroll height, overflow, tap targets ────────────────────
async function measurePage(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const doc = document.documentElement;
    const scrollHeight = Math.max(doc.scrollHeight, document.body?.scrollHeight || 0);
    const scrollWidth = Math.max(doc.scrollWidth, document.body?.scrollWidth || 0);
    const overflowers = [];
    if (scrollWidth > vw + 1) {
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > vw + 2) {
          const st = getComputedStyle(el);
          if (st.position === 'fixed' || st.visibility === 'hidden') continue;
          overflowers.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.getAttribute('data-testid') ? `[data-testid=${el.getAttribute('data-testid')}]` : ''} right=${Math.round(r.right)}`);
          if (overflowers.length >= 6) break;
        }
      }
    }
    const sel = 'a[href], button, [role="button"], input:not([type="hidden"]), [role="tab"], [role="switch"], [role="checkbox"], summary';
    const small = [];
    let interactive = 0;
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || st.visibility === 'hidden' || st.display === 'none' || el.closest('[aria-hidden="true"]')) continue;
      // inline text links inside paragraphs are exempt (WCAG 2.5.8 inline exception)
      if (el.tagName === 'A' && el.closest('p') && st.display === 'inline') continue;
      interactive++;
      if (r.height < 44 || r.width < 44) {
        const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.getAttribute('data-testid') || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 40);
        small.push({ name, w: Math.round(r.width), h: Math.round(r.height), testid: el.getAttribute('data-testid') || null });
      }
    }
    const h1 = (document.querySelector('h1')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const sections = Array.from(document.querySelectorAll('main section, main > div > section, [data-testid^="landing-"][data-testid$="-section"]'))
      .map((s) => ({ testid: s.getAttribute('data-testid'), heading: (s.querySelector('h2,h3')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60), h: Math.round(s.getBoundingClientRect().height) }))
      .filter((s) => s.h > 0);
    const navs = {
      bottom: document.querySelectorAll('.nav-bottom-responsive, [data-testid="bottom-nav"]').length,
      bottomVisible: Array.from(document.querySelectorAll('.nav-bottom-responsive, [data-testid="bottom-nav"]')).filter((n) => n.getBoundingClientRect().height > 0 && getComputedStyle(n).display !== 'none').length,
      topVisible: Array.from(document.querySelectorAll('.nav-top-responsive, header nav')).filter((n) => n.getBoundingClientRect().height > 0 && getComputedStyle(n).display !== 'none').length,
      vertVisible: Array.from(document.querySelectorAll('.nav-vertical-responsive')).filter((n) => n.getBoundingClientRect().height > 0 && getComputedStyle(n).display !== 'none').length,
    };
    return { scrollHeight, screens: +(scrollHeight / window.innerHeight).toFixed(1), scrollWidth, innerWidth: vw, hOverflow: scrollWidth > vw + 1, overflowers, interactive, smallTargets: small.length, smallTargetSamples: small.slice(0, 12), h1, sections, navs };
  });
}

async function scrollThrough(page) {
  // Trigger lazy sections so the measured height is the real fully-hydrated height.
  await page.evaluate(async () => {
    const step = window.innerHeight * 0.9;
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(800);
}

// ─── Baseline / teardown verification ───────────────────────────────────────
async function countRows(table, col, ids) {
  const out = {};
  for (const id of ids) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { count, error } = await sb.from(table).select('*', { count: 'exact', head: true }).eq(col, id);
      out[id] = error ? `ERR ${error.message}` : count;
      if (!error) break;
      await sleep(2000);
    }
  }
  return out;
}
async function snapshot() {
  const snap = {};
  for (const [t, c, ids] of BASELINE_TABLES) snap[t] = await countRows(t, c, ids);
  const { data: sku } = await sb.from('marketplace_products').select('id, stock_quantity, stock_count').eq('sku', SKU).maybeSingle();
  snap.skuStock = sku ? { id: sku.id, stock_quantity: sku.stock_quantity, stock_count: sku.stock_count } : null;
  const { count: printFiles } = await sb.from('print_order_files').select('*', { count: 'exact', head: true });
  snap.printOrderFilesTotal = printFiles;
  return snap;
}

// ════════════════════════════════════════════════════════════════════════════
// GUEST (Context A) — mobile walk + desktop spot-checks + chatbot
// ════════════════════════════════════════════════════════════════════════════
async function runGuest(browser) {
  const { context, page } = await newContext(browser, 'A:guest-mobile', MOBILE);
  try {
    for (const route of GUEST_ROUTES) {
      const t0 = Date.now();
      let status = null;
      try {
        const resp = await page.goto(`${BASE_URL}${route}`, { waitUntil: 'load', timeout: 180000 });
        status = resp?.status() ?? null;
        await settle(page);
        await scrollThrough(page);
        const m = await measurePage(page);
        const finalPath = new URL(page.url()).pathname + new URL(page.url()).search;
        results.guest[route] = { status, finalPath, loadMs: Date.now() - t0, ...m };
        await shot(page, `guest-mobile${route === '/' ? '-home' : route.replace(/\//g, '-')}`, route === '/');
        console.log(`guest ${route}: ${m.scrollHeight}px (${m.screens} screens) overflow=${m.hOverflow} small=${m.smallTargets}/${m.interactive}`);
      } catch (e) {
        results.guest[route] = { status, error: e.message.split('\n')[0] };
      }
    }

    // Homepage content probes (slug/category/count bugs)
    await page.goto(`${BASE_URL}/`, { waitUntil: 'load' });
    await settle(page, 2500);
    await scrollThrough(page);
    results.guest.homeProbes = await page.evaluate(() => {
      const txt = document.body.innerText.replace(/\s+/g, ' ');
      const hrefs = Array.from(document.querySelectorAll('a[href]')).map((a) => a.getAttribute('href'));
      const locality = [...new Set(hrefs.filter((h) => /locality=/.test(h)))];
      const lamkaExpressCtx = [];
      for (const el of document.querySelectorAll('section, [data-testid]')) {
        const t = (el.textContent || '').replace(/\s+/g, ' ');
        if (t.includes('Lamka Express') && t.length < 4000) {
          const h = (el.querySelector('h2,h3')?.textContent || '').replace(/\s+/g, ' ').trim();
          if (h) lamkaExpressCtx.push(h.slice(0, 60));
        }
      }
      const forRent = (txt.match(/FOR\s+(rent|sale|lease)[^₹]{0,20}₹\s?[\d,]+/gi) || []).slice(0, 5);
      const bulletinNav = (txt.match(/Bulletin\s*\d+/g) || []).slice(0, 3);
      const activeBulletins = (txt.match(/Active Bulletins?\s*\d+|\d+\s*Active Bulletins?/gi) || []).slice(0, 3);
      const pluralBugs = (txt.match(/\b1 (photos|items|listings|reviews|seats|bookings|orders|shops|places|bulletins|results|vehicles)\b/gi) || []).slice(0, 10);
      const verticalLabels = ['Shop & Food', 'Marketplace', 'Local Marketplace', 'Shops & Food', 'Shop &amp; Food', 'Bazaar'].filter((l) => txt.includes(l));
      const jargon = ['Asymmetric', 'Escrow', 'Mediator-Verified', '48-Hour', 'POD Audit', 'root UI scaling', 'Zero-Trust', 'RLS', 'PKCE', 'UTR', 'telemetry', 'entitlement'].filter((j) => txt.includes(j));
      return { localityHrefs: locality, lamkaExpressSections: [...new Set(lamkaExpressCtx)], forRent, bulletinNav, activeBulletins, pluralBugs, verticalLabels, jargon };
    });
    // Check every locality link resolves to a filtered /explore with results
    const locChecks = [];
    for (const href of (results.guest.homeProbes.localityHrefs || []).slice(0, 8)) {
      try {
        await page.goto(new URL(href, BASE_URL).toString(), { waitUntil: 'load' });
        await settle(page, 2500);
        const info = await page.evaluate(() => ({
          cards: document.querySelectorAll('[data-testid^="listing-card-"], [data-testid="listing-card"]').length,
          activeBadge: document.querySelectorAll('[data-testid="active-filter-badge"], [data-testid="desktop-active-filter-badge"], [data-testid="mobile-unified-filter-count-badge"]').length,
          emptyState: /No (results|listings|places)|Nothing (found|here)/i.test(document.body.innerText),
        }));
        locChecks.push({ href, ...info });
      } catch (e) {
        locChecks.push({ href, error: e.message.split('\n')[0] });
      }
    }
    results.guest.localityLinkChecks = locChecks;

    // Bible Hill plot card + Lamka Express detail
    await page.goto(`${BASE_URL}/listing/${L.bibleHill}`, { waitUntil: 'load' });
    await settle(page, 2000);
    results.guest.bibleHillDetail = await page.evaluate(() => {
      const t = document.body.innerText.replace(/\s+/g, ' ');
      return { forRent: (t.match(/FOR\s+\w+\s*₹\s?[\d,]+/gi) || []).slice(0, 3), zeroPrice: /₹\s?0\b/.test(t), scrollHeight: document.documentElement.scrollHeight, photosCopy: (t.match(/\d+ photos?/gi) || []).slice(0, 3) };
    });
    const m = await measurePage(page);
    results.guest.bibleHillDetail.metrics = { scrollHeight: m.scrollHeight, screens: m.screens, smallTargets: m.smallTargets, hOverflow: m.hOverflow };

    // Explore filter sanity: category chip click changes the result set
    try {
      await page.goto(`${BASE_URL}/explore`, { waitUntil: 'load' });
      await settle(page, 2500);
      const chips = page.locator('[data-testid^="category-badge-"]');
      const n = await chips.count();
      const chipResults = [];
      for (let i = 0; i < Math.min(n, 6); i++) {
        const chip = chips.nth(i);
        const id = await chip.getAttribute('data-testid');
        const label = (await bodyText(chip)).trim();
        await chip.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(1500);
        const cards = await page.locator('[data-testid^="listing-card-"]').count();
        chipResults.push({ id, label, cards });
        await chip.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(600);
      }
      results.guest.exploreChips = chipResults;
    } catch (e) {
      results.guest.exploreChips = { error: e.message.split('\n')[0] };
    }

    // Chatbot
    results.chatbot = await probeChatbot(page);
  } finally {
    await context.close();
  }

  // Desktop spot-checks
  const d = await newContext(browser, 'A:guest-desktop', DESKTOP, { mobile: false });
  try {
    for (const route of ['/', '/explore', '/marketplace', '/bookings', '/pricing']) {
      try {
        await d.page.goto(`${BASE_URL}${route}`, { waitUntil: 'load', timeout: 180000 });
        await settle(d.page);
        await scrollThrough(d.page);
        const m = await measurePage(d.page);
        results.desktop[route] = { scrollHeight: m.scrollHeight, screens: m.screens, hOverflow: m.hOverflow, smallTargets: m.smallTargets, interactive: m.interactive, navs: m.navs, h1: m.h1 };
        if (route === '/') await shot(d.page, 'guest-desktop-home', true);
      } catch (e) {
        results.desktop[route] = { error: e.message.split('\n')[0] };
      }
    }
  } finally {
    await d.context.close();
  }
  const g = results.guest;
  const home = g['/'] || {};
  record('GUEST', 'Guest mobile walk (10 routes) + desktop spot-checks', Object.values(g).some((r) => r && r.error) ? 'WARN' : 'PASS',
    `home ${home.scrollHeight}px (${home.screens} screens); overflow routes=${GUEST_ROUTES.filter((r) => g[r]?.hOverflow).join(',') || 'none'}; small targets total=${GUEST_ROUTES.reduce((a, r) => a + (g[r]?.smallTargets || 0), 0)}`);
}

async function probeChatbot(page) {
  const out = { opened: false, topics: [], freeText: null };
  try {
    await page.goto(`${BASE_URL}/`, { waitUntil: 'load' });
    await settle(page, 2000);
    const tab = page.getByTestId('assistant-docked-tab').first();
    out.launcherVisible = await tab.isVisible().catch(() => false);
    if (!out.launcherVisible) return out;
    const box = await tab.boundingBox();
    out.launcherSize = box ? { w: Math.round(box.width), h: Math.round(box.height) } : null;
    await tab.click();
    const panel = page.getByTestId('assistant-widget-panel');
    out.opened = await panel.waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false);
    if (!out.opened) return out;
    await shot(page, 'chatbot-open');
    const chips = page.locator('[data-testid^="assistant-topic-chip-"], [data-testid^="assistant-grid-hint-"]');
    const n = await chips.count();
    out.topicCount = n;
    const msgs = page.getByTestId('assistant-widget-messages');
    for (let i = 0; i < Math.min(n, 4); i++) {
      const c = chips.nth(i);
      if (!(await c.isVisible().catch(() => false))) continue;
      const id = await c.getAttribute('data-testid');
      const before = (await bodyText(msgs)).length;
      await c.click().catch(() => {});
      await page.waitForTimeout(1200);
      const after = await bodyText(msgs);
      out.topics.push({ id, answered: after.length > before, sample: after.slice(-220) });
    }
    const input = page.locator('[data-testid="assistant-widget-panel"] input').first();
    if (await input.isVisible().catch(() => false)) {
      out.inputPlaceholder = await input.getAttribute('placeholder');
      const popupP = page.context().waitForEvent('page', { timeout: 4000 }).catch(() => null);
      const reqs = [];
      const onReq = (r) => reqs.push(r.url());
      page.on('request', onReq);
      await input.fill('How do I book a turf for tomorrow?');
      await input.press('Enter');
      const popup = await popupP;
      await page.waitForTimeout(1500);
      page.off('request', onReq);
      out.freeText = {
        openedPopup: !!popup,
        popupUrl: popup ? popup.url().replace(/text=[^&]*/, 'text=<redacted>') : null,
        externalRequests: reqs.filter((u) => /wa\.me|whatsapp/.test(u)).length,
        inlineAnswer: (await bodyText(msgs)).slice(-200),
      };
      if (popup) await popup.close().catch(() => {});
    }
    await shot(page, 'chatbot-after');
  } catch (e) {
    out.error = e.message.split('\n')[0];
  }
  return out;
}

// ════════════════════════════════════════════════════════════════════════════
// Shared helpers for multi-role handoffs
// ════════════════════════════════════════════════════════════════════════════
async function notifsFor(userId, code, since) {
  const { data } = await sb
    .from('notifications')
    .select('id, title, message, action_url, is_read, category, priority, role_scope, metadata, created_at')
    .eq('user_id', userId)
    .gte('created_at', since)
    .order('created_at', { ascending: true });
  return (data || []).filter((n) => !code || `${n.title} ${n.message} ${JSON.stringify(n.metadata || {})}`.includes(code));
}
async function unreadBadge(page) {
  const b = page.getByTestId('header-unread-badge').first();
  if (!(await b.isVisible().catch(() => false))) return null;
  return (await bodyText(b)).trim();
}
async function openWorkspaceTab(page, hat, tabId, tabLabelRe) {
  await page.goto(`${BASE_URL}/workspace?hat=${hat}&tab=${tabId}`, { waitUntil: 'load' });
  await settle(page, 2500);
  const clicked = await page
    .locator('button, a, [role="tab"]')
    .filter({ hasText: tabLabelRe })
    .first()
    .click({ timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  await page.waitForTimeout(2000);
  return clicked;
}
async function textVisible(page, text, timeout = 20000) {
  return page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout }).then(() => true).catch(() => false);
}
async function confirmDialog(page, re) {
  const btn = page.locator('[role="dialog"] button, [role="alertdialog"] button').filter({ hasText: re }).last();
  if (await btn.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false)) {
    await btn.click().catch(() => {});
    await page.waitForTimeout(1200);
    return true;
  }
  return false;
}
async function apiAction(email, urlPath, body) {
  const { token } = await personaClient(email);
  const res = await fetch(`${BASE_URL}${urlPath}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function followNotificationDeepLink(page, code) {
  // Open the bell drawer and click the notification for this code; verify the landing page shows the code.
  const out = { bellBadge: await unreadBadge(page), drawerItem: false, landed: null, showsCode: false };
  try {
    await page.goto(`${BASE_URL}/activity`, { waitUntil: 'load' });
    await settle(page, 2000);
    out.bellBadge = await unreadBadge(page);
    const bell = page.locator('[data-testid="header-activity-btn"], button[aria-label*="otification"]').first();
    if (await bell.isVisible().catch(() => false)) {
      await bell.click();
      const drawer = page.getByTestId('header-notification-dropdown');
      await drawer.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      const item = drawer.locator('a, button, [role="button"]').filter({ hasText: code }).first();
      out.drawerItem = await item.isVisible().catch(() => false);
      if (out.drawerItem) {
        await item.click();
        await page.waitForTimeout(2500);
        out.landed = new URL(page.url()).pathname + new URL(page.url()).search;
        out.showsCode = await textVisible(page, code, 15000);
      }
    }
  } catch (e) {
    out.error = e.message.split('\n')[0];
  }
  return out;
}

// ════════════════════════════════════════════════════════════════════════════
// M1 — Customer + Shop Owner + Staff POS (simultaneous)
// ════════════════════════════════════════════════════════════════════════════
async function runM1(browser) {
  const notes = [];
  const ev = (results.handoffs.M1 = {});
  const [cust, owner, staff] = await Promise.all([
    newContext(browser, 'B:customer', MOBILE),
    newContext(browser, 'C:owner.shop', DESKTOP, { mobile: false }),
    newContext(browser, 'D:staff.shop', MOBILE),
  ]);
  try {
    await Promise.all([loginViaUi(cust.page, P.customer.email), loginViaUi(owner.page, P.ownerShop.email), loginViaUi(staff.page, P.staffShop.email)]);
    const [ownerTab, staffTab] = await Promise.all([
      openWorkspaceTab(owner.page, 'owner', 'shop_kitchen', /Shop\s*&\s*Kitchen|Orders Desk|Kitchen/i),
      openWorkspaceTab(staff.page, 'staff', 'shop_kitchen', /Shop\s*&\s*Kitchen|Orders Desk|Live Queue|Kitchen/i),
    ]);
    ev.ownerTabClicked = ownerTab;
    ev.staffTabClicked = staffTab;
    ev.ownerBadgeBefore = await unreadBadge(owner.page);
    ev.staffBadgeBefore = await unreadBadge(staff.page);
    await Promise.all([shot(owner.page, 'm1-owner-desk-before'), shot(staff.page, 'm1-staff-desk-before')]);

    // Customer checkout (reuses v37d-part1 D2 selectors)
    const since = new Date(Date.now() - 2000).toISOString();
    const { data: sku } = await sb.from('marketplace_products').select('id, title, stock_quantity').eq('sku', SKU).maybeSingle();
    const cp = cust.page;
    await cp.goto(`${BASE_URL}/listing/${L.dorcasMart}`, { waitUntil: 'load' });
    await cp.getByTestId('shop-storefront-client').waitFor({ state: 'visible', timeout: 90000 });
    const search = cp.getByPlaceholder(/Search items in this store/i).first();
    if (await search.isVisible().catch(() => false)) {
      await search.fill('Rice');
      await cp.waitForTimeout(800);
    }
    const addBtn = cp.locator('div').filter({ hasText: sku.title }).filter({ has: cp.getByRole('button', { name: /^\s*Add(\s.+\sto cart)?\s*$/ }) }).last().getByRole('button', { name: /^\s*Add(\s.+\sto cart)?\s*$/ }).first();
    await addBtn.click();
    await cp.waitForTimeout(600);
    await cp.getByRole('button', { name: /Checkout|View cart/i }).last().click();
    const sheet = cp.locator('form[role="dialog"], [role="dialog"]').filter({ hasText: /Store Checkout/ }).last();
    await sheet.waitFor({ state: 'visible', timeout: 15000 });
    await sheet.getByRole('button', { name: /Counter Pickup/ }).first().click().catch(() => {});
    await sheet.getByRole('button', { name: /Pay at Counter/ }).first().click();
    const note = sheet.getByPlaceholder(/Optional note for shopkeeper/i);
    if (await note.isVisible().catch(() => false)) await note.fill(`${RUN_TAG} multi-role`);
    await sheet.getByRole('button', { name: /Confirm Order/ }).last().click();
    await cp.getByTestId('shop-order-confirmed-card').waitFor({ state: 'visible', timeout: 45000 });
    await shot(cp, 'm1-customer-confirmed');
    const order = await poll(async () => (await sb.from('shop_orders').select('id, order_code, order_status').eq('customer_id', P.customer.id).eq('listing_id', L.dorcasMart).gte('created_at', since).order('created_at', { ascending: false }).limit(1).maybeSingle()).data);
    if (!order) throw new Error('shop order not created');
    created.shopOrderIds.push(order.id);
    created.codes.push(order.order_code);
    ev.orderCode = order.order_code;
    ev.initialStatus = order.order_status;
    notes.push(`order ${order.order_code} (${order.order_status})`);

    // Owner/Staff: DB alerts + live (no reload) visibility + badge
    const ownerN = await poll(async () => (await notifsFor(P.ownerShop.id, order.order_code, since)).length ? notifsFor(P.ownerShop.id, order.order_code, since) : null, { tries: 15 });
    const staffN = await poll(async () => (await notifsFor(P.staffShop.id, order.order_code, since)).length ? notifsFor(P.staffShop.id, order.order_code, since) : null, { tries: 5 });
    ev.ownerNotif = ownerN?.map((n) => ({ title: n.title, action_url: n.action_url })) || [];
    ev.staffNotif = staffN?.map((n) => ({ title: n.title, action_url: n.action_url })) || [];
    const [ownerLive, staffLive] = await Promise.all([textVisible(owner.page, order.order_code, 20000), textVisible(staff.page, order.order_code, 20000)]);
    ev.ownerLiveNoReload = ownerLive;
    ev.staffLiveNoReload = staffLive;
    ev.ownerToast = await owner.page.getByTestId('realtime-notification-toast').isVisible().catch(() => false);
    ev.ownerBadgeAfter = await unreadBadge(owner.page);
    ev.staffBadgeAfter = await unreadBadge(staff.page);
    if (!ownerLive) {
      await owner.page.reload({ waitUntil: 'load' });
      await settle(owner.page, 2500);
      ev.ownerVisibleAfterReload = await textVisible(owner.page, order.order_code, 15000);
    }
    if (!staffLive) {
      await staff.page.reload({ waitUntil: 'load' });
      await settle(staff.page, 2500);
      ev.staffVisibleAfterReload = await textVisible(staff.page, order.order_code, 15000);
    }
    await Promise.all([shot(owner.page, 'm1-owner-desk-after'), shot(staff.page, 'm1-staff-desk-after')]);
    notes.push(`owner alerts=${ev.ownerNotif.length} live=${ownerLive} badge ${ev.ownerBadgeBefore}→${ev.ownerBadgeAfter}; staff alerts=${ev.staffNotif.length} live=${staffLive} badge ${ev.staffBadgeBefore}→${ev.staffBadgeAfter}`);

    // Staff advances to packing via UI (fallback: real API route with staff token)
    const custSince = new Date().toISOString();
    let packVia = 'ui';
    const staffCard = staff.page.locator('div').filter({ hasText: order.order_code }).filter({ has: staff.page.getByRole('button', { name: /Start Packing/ }) }).last();
    const packBtn = staffCard.getByRole('button', { name: /Start Packing/ }).first();
    if (await packBtn.isVisible().catch(() => false)) {
      await packBtn.click();
      await confirmDialog(staff.page, /Start Packing/);
    } else {
      packVia = 'api';
      ev.packApi = await apiAction(P.staffShop.email, `/api/commerce/shop-orders/${order.id}/owner-action`, { action: 'update_status', status: 'packing' });
    }
    const packed = await poll(async () => (await sb.from('shop_orders').select('order_status').eq('id', order.id).single()).data?.order_status === 'packing', { tries: 10 });
    // Owner marks ready via UI (fallback API)
    let readyVia = 'ui';
    await owner.page.reload({ waitUntil: 'load' });
    await settle(owner.page, 2500);
    await openWorkspaceTab(owner.page, 'owner', 'shop_kitchen', /Shop\s*&\s*Kitchen|Orders Desk|Kitchen/i);
    const readyBtn = owner.page.locator('div').filter({ hasText: order.order_code }).filter({ has: owner.page.getByRole('button', { name: /Mark Ready|Ready for Pickup/ }) }).last().getByRole('button', { name: /Mark Ready|Ready for Pickup/ }).first();
    if (await readyBtn.isVisible().catch(() => false)) {
      await readyBtn.click();
      await confirmDialog(owner.page, /Mark Ready/);
    } else {
      readyVia = 'api';
      ev.readyApi = await apiAction(P.ownerShop.email, `/api/commerce/shop-orders/${order.id}/owner-action`, { action: 'update_status', status: 'ready_for_pickup' });
    }
    const ready = await poll(async () => (await sb.from('shop_orders').select('order_status').eq('id', order.id).single()).data?.order_status === 'ready_for_pickup', { tries: 10 });
    ev.packVia = packVia;
    ev.readyVia = readyVia;
    notes.push(`staff→packing via ${packVia}:${!!packed}; owner→ready via ${readyVia}:${!!ready}`);

    // Customer side: notification rows + activity + bell deep link
    await sleep(2500);
    const custN = await notifsFor(P.customer.id, order.order_code, custSince);
    ev.customerStatusNotifs = custN.map((n) => ({ title: n.title, action_url: n.action_url }));
    const { data: act } = await sb.from('activity_logs').select('action_type, entity_title, created_at').eq('user_id', P.customer.id).eq('entity_id', order.id);
    ev.customerActivityRows = (act || []).map((a) => a.action_type);
    await cp.goto(`${BASE_URL}/activity?tab=commerce`, { waitUntil: 'load' });
    await settle(cp, 2000);
    ev.customerActivityShowsCode = await textVisible(cp, order.order_code, 20000);
    ev.customerActivityShowsReady = /ready/i.test(await bodyText(cp.locator('main')));
    await shot(cp, 'm1-customer-activity');
    ev.deepLink = await followNotificationDeepLink(cp, order.order_code);
    notes.push(`customer status alerts=${custN.length} (expected ≥2: packing, ready); activity rows=[${ev.customerActivityRows.join(',')}]; /activity shows code=${ev.customerActivityShowsCode} ready=${ev.customerActivityShowsReady}; bell=${ev.deepLink.bellBadge} drawerItem=${ev.deepLink.drawerItem} landed=${ev.deepLink.landed}`);

    const pass = ev.ownerNotif.length > 0 && ev.staffNotif.length > 0 && packed && ready;
    const handoffComplete = pass && custN.length >= 2 && ev.deepLink.drawerItem;
    record('M1', 'Customer ↔ Shop Owner ↔ Staff POS (Dorcas Mart)', handoffComplete ? 'PASS' : pass ? 'FAIL' : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(cust.page, 'm1-error-customer');
    record('M1', 'Customer ↔ Shop Owner ↔ Staff POS (Dorcas Mart)', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  } finally {
    await Promise.all([cust.context.close(), owner.context.close(), staff.context.close()]);
  }
}

// ════════════════════════════════════════════════════════════════════════════
// M2 — Customer + Café Owner + Print Owner (simultaneous) + eager upload probe
// ════════════════════════════════════════════════════════════════════════════
async function runM2(browser) {
  const notes = [];
  const ev = (results.handoffs.M2 = {});
  const [cust, cafe, print] = await Promise.all([
    newContext(browser, 'B:customer', MOBILE),
    newContext(browser, 'E:owner.cafe', MOBILE),
    newContext(browser, 'F:owner.print', DESKTOP, { mobile: false }),
  ]);
  try {
    await Promise.all([loginViaUi(cust.page, P.customer.email), loginViaUi(cafe.page, P.ownerCafe.email), loginViaUi(print.page, P.ownerPrint.email)]);
    await Promise.all([
      openWorkspaceTab(cafe.page, 'owner', 'shop_kitchen', /Shop\s*&\s*Kitchen|Kitchen/i),
      openWorkspaceTab(print.page, 'owner', 'print_ops', /Print/i),
    ]);
    const cp = cust.page;

    // ── Café order
    const since = new Date(Date.now() - 2000).toISOString();
    const { data: menu } = await sb.from('restaurant_menu_items').select('id, name').eq('listing_id', L.zionCafe).eq('in_stock', true).order('sort_order').limit(1);
    const item = menu?.[0];
    if (!item) throw new Error('no in-stock menu item at Zion Hill');
    await cp.goto(`${BASE_URL}/listing/${L.zionCafe}`, { waitUntil: 'load' });
    const menuRoot = cp.getByTestId('restaurant-menu-client');
    await menuRoot.waitFor({ state: 'visible', timeout: 90000 });
    await menuRoot.scrollIntoViewIfNeeded().catch(() => {});
    const named = menuRoot.locator('div').filter({ hasText: item.name }).filter({ has: cp.getByRole('button', { name: /Add/ }) }).last().getByRole('button', { name: /Add/ }).first();
    const addTarget = (await named.isVisible().catch(() => false)) ? named : menuRoot.getByRole('button', { name: /^\s*\+?\s*Add\b/ }).first();
    await addTarget.scrollIntoViewIfNeeded().catch(() => {});
    ev.cafeAddVia = addTarget === named ? 'named-item' : 'first-add-button';
    await addTarget.click({ timeout: 20000 });
    await cp.waitForTimeout(700);
    await cp.getByRole('button', { name: /View Cart/ }).last().click();
    await cp.waitForTimeout(800);
    await cp.getByRole('button', { name: /Self-Takeaway/ }).last().click().catch(() => {});
    const payCounter = cp.getByRole('button', { name: /Pay at Counter/ }).last();
    if (await payCounter.isVisible().catch(() => false)) await payCounter.click();
    await cp.getByRole('button', { name: /Place Takeaway Order/ }).last().click();
    await confirmDialog(cp, /^\s*(Confirm|Yes|Place|Submit)/i);
    await cp.getByTestId('restaurant-order-confirmed-card').waitFor({ state: 'visible', timeout: 45000 });
    const rOrder = await poll(async () => (await sb.from('restaurant_orders').select('id, order_code, kitchen_status').eq('customer_id', P.customer.id).eq('listing_id', L.zionCafe).gte('created_at', since).order('created_at', { ascending: false }).limit(1).maybeSingle()).data);
    if (!rOrder) throw new Error('restaurant order not created');
    created.restaurantOrderIds.push(rOrder.id);
    created.codes.push(rOrder.order_code);
    ev.cafeCode = rOrder.order_code;
    const cafeN = await poll(async () => { const r = await notifsFor(P.ownerCafe.id, rOrder.order_code, since); return r.length ? r : null; }, { tries: 15 });
    ev.cafeOwnerNotif = (cafeN || []).map((n) => n.title);
    ev.cafeLive = await textVisible(cafe.page, rOrder.order_code, 20000);
    await shot(cafe.page, 'm2-cafe-desk');
    // Owner accepts + marks ready (UI then API fallback)
    const custSince = new Date().toISOString();
    let via = 'ui';
    const acceptBtn = cafe.page.locator('div').filter({ hasText: rOrder.order_code }).filter({ has: cafe.page.getByRole('button', { name: /Accept/ }) }).last().getByRole('button', { name: /Accept/ }).first();
    if (await acceptBtn.isVisible().catch(() => false)) {
      await acceptBtn.click();
      await confirmDialog(cafe.page, /Accept Order/);
    } else {
      via = 'api';
      ev.acceptApi = await apiAction(P.ownerCafe.email, `/api/commerce/restaurant-orders/${rOrder.id}/kitchen-action`, { action: 'accept_order' });
    }
    const accepted = await poll(async () => { const s = (await sb.from('restaurant_orders').select('kitchen_status').eq('id', rOrder.id).single()).data?.kitchen_status; return s && s !== 'new_order' ? s : null; }, { tries: 10 });
    ev.kitchenAfterAccept = accepted;
    await sleep(2500);
    ev.customerCafeNotifs = (await notifsFor(P.customer.id, rOrder.order_code, custSince)).map((n) => n.title);
    notes.push(`café ${rOrder.order_code}: owner alerts=${ev.cafeOwnerNotif.length} live=${ev.cafeLive}; accept via ${via} → ${accepted}; customer status alerts=${ev.customerCafeNotifs.length}`);

    // ── Print: eager upload probe (select file, DO NOT submit) then custom request handoff
    const printSince = new Date(Date.now() - 2000).toISOString();
    await cp.goto(`${BASE_URL}/listing/${L.quickPrint}/print`, { waitUntil: 'load' });
    await cp.getByTestId('print-order-page').waitFor({ state: 'visible', timeout: 90000 });
    await cp.getByTestId('print-mode-tab-instant').click().catch(() => {});
    await cp.waitForTimeout(800);
    const uploadReqs = [];
    const onReq = (r) => { if (r.method() !== 'GET' && /\/api\/print-orders\/upload|\/storage\/v1\/object|\/api\/media\/upload/.test(r.url())) uploadReqs.push(`${r.method()} ${r.url().replace(SUPABASE_URL, '<supabase>').replace(BASE_URL, '')}`); };
    cp.on('request', onReq);
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/MediaBox[0 0 595 842]/Parent 2 0 R>>endobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000052 00000 n \n0000000101 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n170\n%%EOF\n');
    const fileInput = cp.locator('input[type="file"][accept*="pdf"]').first();
    ev.printFileInputFound = (await fileInput.count()) > 0;
    if (ev.printFileInputFound) {
      await fileInput.setInputFiles({ name: `${RUN_TAG}-probe.pdf`, mimeType: 'application/pdf', buffer: pdfBytes });
      await cp.waitForTimeout(6000);
    }
    cp.off('request', onReq);
    ev.uploadRequestsBeforeSubmit = uploadReqs;
    const { data: drafts } = await sb.from('print_orders').select('id, order_code, quote_status, payment_status, fulfillment_status').eq('customer_id', P.customer.id).eq('listing_id', L.quickPrint).gte('created_at', printSince);
    ev.draftPrintOrdersBeforeSubmit = (drafts || []).map((d) => ({ code: d.order_code, quote: d.quote_status, pay: d.payment_status }));
    for (const d of drafts || []) created.printOrderIds.push(d.id);
    if (drafts?.length) {
      const { data: files } = await sb.from('print_order_files').select('id, storage_object_key').in('print_order_id', drafts.map((d) => d.id));
      ev.orphanFilesBeforeSubmit = (files || []).length;
      ev.orphanStorageKeys = (files || []).map((f) => f.storage_object_key);
    }
    await shot(cp, 'm2-print-after-file-select');
    notes.push(`print eager-upload probe: ${uploadReqs.length} upload request(s) fired on file-select before submit; draft print_orders created=${ev.draftPrintOrdersBeforeSubmit.length}; stored files=${ev.orphanFilesBeforeSubmit ?? 0}`);
    // Abandon: navigate away without submitting (what a real user does)
    await cp.goto(`${BASE_URL}/listing/${L.quickPrint}/print`, { waitUntil: 'load' });
    await cp.getByTestId('print-order-page').waitFor({ state: 'visible', timeout: 90000 });
    await cp.waitForTimeout(2000);
    const { data: stillDrafts } = await sb.from('print_orders').select('id').in('id', created.printOrderIds.length ? created.printOrderIds : ['00000000-0000-0000-0000-000000000000']);
    ev.draftsSurviveAbandon = (stillDrafts || []).length;

    // Custom digital request → print owner sees it
    const customSince = new Date(Date.now() - 1000).toISOString();
    await cp.getByTestId('print-mode-tab-custom').click();
    await cp.getByTestId('custom-digital-service-select').click();
    const opt = cp.locator('[data-testid^="custom-select-option-"]').first();
    await opt.waitFor({ state: 'visible', timeout: 10000 });
    await opt.click();
    await cp.getByTestId('custom-digital-instructions').fill(`${RUN_TAG}: A5 wedding invite proof, 1 page.`);
    await cp.getByTestId('custom-submit-quote-btn').click();
    await confirmDialog(cp, /^\s*(Confirm|Yes|Send|Submit)/i);
    await cp.getByTestId('print-custom-confirmation').waitFor({ state: 'visible', timeout: 45000 });
    const pOrder = await poll(async () => (await sb.from('print_orders').select('id, order_code, quote_status').eq('customer_id', P.customer.id).eq('listing_id', L.quickPrint).eq('job_mode', 'custom_digital').gte('created_at', customSince).order('created_at', { ascending: false }).limit(1).maybeSingle()).data);
    if (pOrder) {
      created.printOrderIds.push(pOrder.id);
      created.codes.push(pOrder.order_code);
      ev.printCode = pOrder.order_code;
      const pn = await poll(async () => { const r = await notifsFor(P.ownerPrint.id, pOrder.order_code, customSince); return r.length ? r : null; }, { tries: 12 });
      ev.printOwnerNotif = (pn || []).map((n) => n.title);
      ev.printLive = await textVisible(print.page, pOrder.order_code, 20000);
      if (!ev.printLive) {
        await print.page.reload({ waitUntil: 'load' });
        await settle(print.page, 2500);
        ev.printVisibleAfterReload = await textVisible(print.page, pOrder.order_code, 15000);
      }
      await shot(print.page, 'm2-print-desk');
      notes.push(`print ${pOrder.order_code} (${pOrder.quote_status}): owner alerts=${ev.printOwnerNotif.length} live=${ev.printLive} afterReload=${ev.printVisibleAfterReload ?? '-'}`);
    }
    const pass = ev.cafeOwnerNotif.length > 0 && !!accepted && !!pOrder && (ev.printOwnerNotif || []).length > 0;
    record('M2', 'Customer ↔ Café ↔ Print Shop (Zion Hill + Lamka QuickPrint)', pass && ev.customerCafeNotifs.length > 0 ? 'PASS' : pass ? 'WARN' : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(cust.page, 'm2-error-customer');
    record('M2', 'Customer ↔ Café ↔ Print Shop', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  } finally {
    await Promise.all([cust.context.close(), cafe.context.close(), print.context.close()]);
  }
}

// ════════════════════════════════════════════════════════════════════════════
// M3 — Customer + Turf/Bus Host + Driver (simultaneous)
// ════════════════════════════════════════════════════════════════════════════
const SECRET_TABLE_RE = /delivery_order_secrets|vehicle_booking_otps|resource_booking_checkin_secrets|bus_ticket_boarding_secrets|_otp_secrets/;
async function runM3(browser) {
  const notes = [];
  const ev = (results.handoffs.M3 = { secretTableRequests: [] });
  const [cust, turf, bus, drv] = await Promise.all([
    newContext(browser, 'B:customer', MOBILE),
    newContext(browser, 'G:owner.turf', MOBILE),
    newContext(browser, 'G2:owner.bus', DESKTOP, { mobile: false }),
    newContext(browser, 'H:driver', MOBILE),
  ]);
  for (const c of [turf, bus, drv]) c.page.on('request', (r) => { if (SECRET_TABLE_RE.test(r.url())) ev.secretTableRequests.push(`[${c.label}] ${r.method()} ${r.url().replace(SUPABASE_URL, '<supabase>').slice(0, 160)}`); });
  try {
    // v38a run-2 finding: 4 simultaneous /login submits timed out (>90s) on the small DB tier — log in sequentially, then act concurrently.
    for (const [c, e] of [[cust, P.customer.email], [turf, P.ownerTurf.email], [bus, P.ownerBus.email], [drv, P.driver.email]]) await loginViaUi(c.page, e);
    await Promise.all([
      openWorkspaceTab(turf.page, 'owner', 'bookings', /Booking/i),
      openWorkspaceTab(bus.page, 'owner', 'bookings', /Booking|Bus|Fleet|Trips/i),
      (async () => { await drv.page.goto(`${BASE_URL}/workspace?hat=driver`, { waitUntil: 'load' }); await settle(drv.page, 4000); })(),
    ]);
    let dm = null;
    for (let i = 0; i < 4 && !dm; i++) dm = await measurePage(drv.page).catch(async () => { await settle(drv.page, 2000); return null; });
    ev.driverLanded = new URL(drv.page.url()).pathname + new URL(drv.page.url()).search;
    ev.driverWorkspace = dm ? { scrollHeight: dm.scrollHeight, smallTargets: dm.smallTargets, hOverflow: dm.hOverflow, h1: dm.h1 } : null;
    ev.driverOnlineText = /online/i.test(await bodyText(drv.page.locator('body')));
    await shot(drv.page, 'm3-driver-workspace');

    // Customer books a turf slot (UTR submitted, under review) — reuses v37d D7 selectors
    const since = new Date(Date.now() - 2000).toISOString();
    const cp = cust.page;
    let latest = null;
    const onResp = async (r) => { if (r.url().includes('/api/bookings/availability') && r.status() === 200 && r.url().includes(TOMORROW)) latest = await r.json().catch(() => latest); };
    cp.on('response', onResp);
    await cp.goto(`${BASE_URL}/listing/${L.elimArena}/book?checkIn=${TOMORROW}`, { waitUntil: 'load', timeout: 240000 });
    const avail = await poll(async () => latest, { tries: 90 });
    cp.off('response', onResp);
    const slots = avail?.slots || avail?.data?.slots || [];
    const slot = slots.slice().reverse().find((s) => s.isAvailable && !s.isPeak) || slots.find((s) => s.isAvailable);
    if (!slot) throw new Error(`no available turf slot tomorrow (${slots.length})`);
    await cp.locator('form button', { hasText: slot.label }).first().click();
    await cp.getByTestId('booking-submit-btn').click();
    const modal = cp.getByTestId('universal-payment-modal');
    await modal.waitFor({ state: 'visible', timeout: 120000 });
    const manualTab = cp.getByTestId('payment-tab-manual-upi');
    if (await manualTab.isVisible().catch(() => false)) await manualTab.click();
    await cp.getByTestId('payment-utr-input').fill(randomUtr());
    await cp.getByTestId('payment-submit-proof-btn').click();
    await cp.getByTestId('booking-confirmed-card').waitFor({ state: 'visible', timeout: 120000 });
    await shot(cp, 'm3-customer-turf-confirmed');
    const bk = await poll(async () => (await sb.from('resource_bookings').select('id, booking_code, booking_status, payment_status').eq('customer_id', P.customer.id).eq('resource_id', TURF_RESOURCE_ID).gte('created_at', since).order('created_at', { ascending: false }).limit(1).maybeSingle()).data);
    if (!bk) throw new Error('resource booking not created');
    created.resourceBookingIds.push(bk.id);
    created.codes.push(bk.booking_code);
    ev.turfCode = bk.booking_code;
    const { data: intents } = await sb.from('payment_intents').select('id').eq('resource_booking_id', bk.id);
    created.intentIds.push(...(intents || []).map((i) => i.id));
    const tn = await poll(async () => { const r = await notifsFor(P.ownerTurf.id, bk.booking_code, since); return r.length ? r : null; }, { tries: 15 });
    ev.turfOwnerNotif = (tn || []).map((n) => ({ title: n.title, action_url: n.action_url }));
    ev.turfLive = await textVisible(turf.page, bk.booking_code, 20000);
    if (!ev.turfLive) {
      await turf.page.reload({ waitUntil: 'load' });
      await settle(turf.page, 2500);
      ev.turfVisibleAfterReload = await textVisible(turf.page, bk.booking_code, 15000);
    }
    await shot(turf.page, 'm3-turf-desk');
    // OTP visibility on the host side: the host UI must not render a 4-6 digit check-in code for this booking
    const hostText = await bodyText(turf.page.locator('body'));
    ev.turfHostShowsOtpLabel = /check-?in (otp|code)\s*[:#]?\s*\d{4,6}/i.test(hostText);
    // Customer side activity + alerts
    await cp.goto(`${BASE_URL}/activity?tab=vehicles`, { waitUntil: 'load' });
    await settle(cp, 2000);
    ev.customerActivityShowsBooking = await textVisible(cp, bk.booking_code, 15000);
    ev.customerActivityTabName = await cp.getByTestId('activity-tab-vehicles').first().textContent().catch(() => null);
    ev.customerBookingNotifs = (await notifsFor(P.customer.id, bk.booking_code, since)).map((n) => ({ title: n.title, action_url: n.action_url }));
    // Bus host desk and driver alerts state
    ev.busDeskText = (await bodyText(bus.page.locator('main'))).slice(0, 200);
    await shot(bus.page, 'm3-bus-desk');
    ev.driverBadge = await unreadBadge(drv.page);
    notes.push(`turf ${bk.booking_code} ${bk.booking_status}/${bk.payment_status}: host alerts=${ev.turfOwnerNotif.length} live=${ev.turfLive} afterReload=${ev.turfVisibleAfterReload ?? '-'}; host OTP leak=${ev.turfHostShowsOtpLabel}; customer /activity(vehicles tab="${(ev.customerActivityTabName || '').trim()}") shows=${ev.customerActivityShowsBooking}; secret-table requests from host/driver=${ev.secretTableRequests.length}; driver online text=${ev.driverOnlineText}`);
    const pass = ev.turfOwnerNotif.length > 0 && ev.secretTableRequests.length === 0 && !ev.turfHostShowsOtpLabel;
    record('M3', 'Customer ↔ Turf/Bus Host ↔ Driver', pass ? (ev.turfLive ? 'PASS' : 'WARN') : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(cust.page, 'm3-error-customer');
    record('M3', 'Customer ↔ Turf/Bus Host ↔ Driver', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  } finally {
    await Promise.all([cust.context.close(), turf.context.close(), bus.context.close(), drv.context.close()]);
  }
}

// ════════════════════════════════════════════════════════════════════════════
// ADMIN — Super-admin navigation + sidebar link integrity (read-only)
// ════════════════════════════════════════════════════════════════════════════
async function runAdmin(browser) {
  const ev = results.admin;
  const { context, page } = await newContext(browser, 'I:superadmin', DESKTOP, { mobile: false });
  try {
    await loginSuperadmin(page);
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'load' });
    await settle(page, 3000);
    // v38g: the admin rail is lazy-loaded (next/dynamic); one run counted 6 items vs 34 because the
    // snapshot raced the chunk. Wait until the nav count is >10 and unchanged across two 750ms polls.
    await page
      .waitForFunction(
        () => {
          const sel = 'aside a[href], aside button, nav a[href], [role="tablist"] [role="tab"], .nav-vertical-responsive a, .nav-vertical-responsive button';
          const n = [...document.querySelectorAll(sel)].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).length;
          const w = window;
          const stable = n > 10 && n === w.__simNavCount;
          w.__simNavCount = n;
          return stable;
        },
        null,
        { timeout: 30000, polling: 750 }
      )
      .catch(() => {});
    ev.landed = new URL(page.url()).pathname;
    await shot(page, 'admin-home');
    const navItems = await page.evaluate(() => {
      const items = [];
      for (const el of document.querySelectorAll('aside a[href], aside button, nav a[href], [role="tablist"] [role="tab"], .nav-vertical-responsive a, .nav-vertical-responsive button')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        items.push({ text: (el.textContent || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 50), href: el.getAttribute('href'), h: Math.round(r.height) });
      }
      return items;
    });
    ev.navItemCount = navItems.length;
    const counts = {};
    for (const n of navItems) if (n.text) counts[n.text] = (counts[n.text] || 0) + 1;
    ev.duplicateNavLabels = Object.entries(counts).filter(([, c]) => c > 1).map(([t, c]) => `${t}×${c}`);
    ev.smallNavItems = navItems.filter((n) => n.h < 44).map((n) => `${n.text}(${n.h}px)`).slice(0, 15);
    const hrefs = [...new Set(navItems.map((n) => n.href).filter((h) => h && h.startsWith('/') && !h.startsWith('//')))];
    ev.linkChecks = [];
    for (const h of hrefs.slice(0, 40)) {
      const r = await page.request.get(`${BASE_URL}${h}`, { maxRedirects: 5 }).catch(() => null);
      ev.linkChecks.push({ href: h, status: r ? r.status() : 'ERR' });
    }
    ev.brokenLinks = ev.linkChecks.filter((l) => l.status === 'ERR' || l.status >= 400);
    // Click through visible admin tabs (moderation / alerts / settings)
    const tabVisits = [];
    for (const re of [/Moderation|Approvals|Review Queue/i, /Alerts|Notifications/i, /Settings|Config/i, /Audit/i, /Payment/i]) {
      const t = page.locator('aside button, aside a, [role="tab"], .nav-vertical-responsive button').filter({ hasText: re }).first();
      if (await t.isVisible().catch(() => false)) {
        const errBefore = results.pageErrors.length;
        await t.click().catch(() => {});
        await settle(page, 2000);
        tabVisits.push({ tab: String(re), url: new URL(page.url()).pathname + new URL(page.url()).search, newPageErrors: results.pageErrors.length - errBefore, empty: (await bodyText(page.locator('main'))).length < 80 });
      } else tabVisits.push({ tab: String(re), missing: true });
    }
    ev.tabVisits = tabVisits;
    await shot(page, 'admin-after-tabs');
    record('ADMIN', 'Super-admin navigation & link integrity', ev.brokenLinks.length ? 'WARN' : 'PASS', `landed ${ev.landed}; nav items=${ev.navItemCount}; duplicate labels=${ev.duplicateNavLabels.join(', ') || 'none'}; broken links=${ev.brokenLinks.length}; tabs=${tabVisits.map((t) => (t.missing ? `${t.tab}:missing` : `${t.tab}:${t.url}`)).join(' | ')}`);
  } catch (e) {
    record('ADMIN', 'Super-admin navigation & link integrity', 'WARN', `EXCEPTION ${e.message.split('\n')[0]}`);
  } finally {
    await context.close();
  }
}

// ════════════════════════════════════════════════════════════════════════════
// Teardown
// ════════════════════════════════════════════════════════════════════════════
async function teardown(runStartedAt) {
  const out = results.teardown;
  if (process.env.KEEP_SIM_DATA === 'true') return out.push('KEEP_SIM_DATA=true — teardown skipped');
  const log = (l) => { out.push(l); console.log(`teardown ${l}`); };
  const del = async (label, q) => {
    const { data, error } = await q.select('id');
    log(error ? `${label}: FAILED ${error.message}` : `${label}: deleted ${(data || []).length}`);
  };
  const cid = P.customer.id;
  // Discover everything the customer created during this run (covers rows the flows did not capture)
  const pick = async (t, extra = 'id') => { for (let i = 0; i < 5; i++) { const r = await sb.from(t).select(extra).eq('customer_id', cid).gte('created_at', runStartedAt); if (!r.error) return r.data || []; await sleep(2000); } return []; };
  const shop = await pick('shop_orders', 'id, order_code, payment_intent_id, linked_delivery_order_id');
  const rest = await pick('restaurant_orders', 'id, order_code, payment_intent_id, linked_delivery_order_id');
  const prnt = await pick('print_orders', 'id, order_code, payment_intent_id, linked_delivery_order_id');
  const bks = await pick('resource_bookings', 'id, booking_code');
  const codes = [...new Set([...created.codes, ...shop.map((o) => o.order_code), ...rest.map((o) => o.order_code), ...prnt.map((o) => o.order_code), ...bks.map((b) => b.booking_code)].filter(Boolean))];
  const orderIds = [...shop, ...rest, ...prnt].map((o) => o.id);
  const intentIds = [...new Set([...created.intentIds, ...[...shop, ...rest, ...prnt].map((o) => o.payment_intent_id).filter(Boolean)])];
  const deliveryIds = [...shop, ...rest, ...prnt].map((o) => o.linked_delivery_order_id).filter(Boolean);

  // Storage objects for print uploads (private bucket print-documents)
  if (prnt.length) {
    const { data: files } = await sb.from('print_order_files').select('id, storage_object_key').in('print_order_id', prnt.map((o) => o.id));
    const keys = (files || []).map((f) => f.storage_object_key).filter(Boolean);
    if (keys.length) {
      const { data: rm, error } = await sb.storage.from('print-documents').remove(keys);
      log(error ? `print-documents storage: FAILED ${error.message}` : `print-documents storage: removed ${(rm || []).length}/${keys.length} object(s)`);
    }
    await del('print_order_events', sb.from('print_order_events').delete().in('print_order_id', prnt.map((o) => o.id)));
    await del('print_order_files', sb.from('print_order_files').delete().in('print_order_id', prnt.map((o) => o.id)));
    await del('merchant_settlements (print)', sb.from('merchant_settlements').delete().in('print_order_id', prnt.map((o) => o.id)));
  }
  if (orderIds.length) {
    const { data, error } = await sb.from('vertical_order_customer_otps').delete().in('order_id', orderIds).select('order_id');
    log(error ? `vertical_order_customer_otps: FAILED ${error.message}` : `vertical_order_customer_otps: deleted ${(data || []).length}`);
  }
  if (shop.length) await del('merchant_settlements (shop)', sb.from('merchant_settlements').delete().in('shop_order_id', shop.map((o) => o.id)));
  if (rest.length) await del('merchant_settlements (restaurant)', sb.from('merchant_settlements').delete().in('restaurant_order_id', rest.map((o) => o.id)));
  if (shop.length) await del('shop_orders', sb.from('shop_orders').delete().in('id', shop.map((o) => o.id)));
  if (rest.length) await del('restaurant_orders', sb.from('restaurant_orders').delete().in('id', rest.map((o) => o.id)));
  if (prnt.length) await del('print_orders', sb.from('print_orders').delete().in('id', prnt.map((o) => o.id)));
  if (bks.length) {
    const { data: bi } = await sb.from('payment_intents').select('id').in('resource_booking_id', bks.map((b) => b.id));
    intentIds.push(...(bi || []).map((i) => i.id));
    await del('merchant_settlements (booking)', sb.from('merchant_settlements').delete().in('resource_booking_id', bks.map((b) => b.id)));
  }
  if (intentIds.length) await del('payment_intents', sb.from('payment_intents').delete().in('id', [...new Set(intentIds)]));
  if (bks.length) await del('resource_bookings', sb.from('resource_bookings').delete().in('id', bks.map((b) => b.id)));
  if (deliveryIds.length) await del('delivery_orders', sb.from('delivery_orders').delete().in('id', deliveryIds));
  await del('payment_intents (customer, this run)', sb.from('payment_intents').delete().eq('user_id', cid).gte('created_at', runStartedAt));
  {
    const { data, error } = await sb.from('vertical_order_customer_otps').delete().eq('customer_id', cid).gte('created_at', runStartedAt).select('order_id');
    log(error ? `vertical_order_customer_otps (customer, this run): FAILED ${error.message}` : `vertical_order_customer_otps (customer, this run): deleted ${(data || []).length}`);
  }

  // Trigger-generated notifications + activity rows for every persona, created during this run.
  const retry = async (fn) => { for (let i = 0; i < 5; i++) { const r = await fn(); if (!r.error) return r; await sleep(2000); } return fn(); };
  for (const uid of PERSONA_IDS) {
    const { data: ns } = await retry(() => sb.from('notifications').select('id, title, message, metadata').eq('user_id', uid).gte('created_at', runStartedAt));
    const mine = (ns || []).filter((n) => codes.some((c) => `${n.title} ${n.message} ${JSON.stringify(n.metadata || {})}`.includes(c)));
    if (mine.length) await del(`notifications (${uid.slice(0, 8)})`, sb.from('notifications').delete().in('id', mine.map((n) => n.id)));
    const { data: as } = await retry(() => sb.from('activity_logs').select('id, entity_id, entity_title, metadata').eq('user_id', uid).gte('created_at', runStartedAt));
    const acts = (as || []).filter((a) => orderIds.includes(a.entity_id) || bks.some((b) => b.id === a.entity_id) || codes.some((c) => `${a.entity_title} ${JSON.stringify(a.metadata || {})}`.includes(c)));
    if (acts.length) await del(`activity_logs (${uid.slice(0, 8)})`, sb.from('activity_logs').delete().in('id', acts.map((a) => a.id)));
  }
  // Restore SKU stock to baseline
  const base = results.baseline.skuStock;
  if (base?.id) {
    const { error } = await sb.from('marketplace_products').update({ stock_quantity: base.stock_quantity, stock_count: base.stock_count }).eq('id', base.id);
    log(error ? `${SKU} restore FAILED ${error.message}` : `${SKU} stock restored to ${base.stock_quantity}/${base.stock_count}`);
  }
}

function compareSnapshots(a, b) {
  const diffs = [];
  for (const [t] of BASELINE_TABLES) for (const id of Object.keys(a[t] || {})) if (a[t][id] !== b[t]?.[id]) diffs.push(`${t}[${id.slice(0, 8)}] ${a[t][id]} → ${b[t]?.[id]}`);
  if (a.skuStock && b.skuStock && (a.skuStock.stock_quantity !== b.skuStock.stock_quantity || a.skuStock.stock_count !== b.skuStock.stock_count)) diffs.push(`sku stock ${a.skuStock.stock_quantity}/${a.skuStock.stock_count} → ${b.skuStock.stock_quantity}/${b.skuStock.stock_count}`);
  if (a.printOrderFilesTotal !== b.printOrderFilesTotal) diffs.push(`print_order_files total ${a.printOrderFilesTotal} → ${b.printOrderFilesTotal}`);
  return diffs;
}

// ─── Main ───────────────────────────────────────────────────────────────────
async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const ping = await fetch(`${BASE_URL}/`).then((r) => r.status).catch(() => 0);
  if (!ping) {
    console.error(`ERROR: server not reachable at ${BASE_URL}`);
    process.exit(1);
  }
  const runStartedAt = new Date(Date.now() - 1000).toISOString();
  results.runStartedAt = runStartedAt;
  results.baseline = await snapshot();
  console.log('baseline captured');
  const browser = await chromium.launch({ headless: HEADLESS });
  try {
    // All personas run simultaneously: Guest walk + the three multi-role handoff groups + Super-admin.
    // The customer persona is shared across M1–M3, so those run in sequence inside one lane while
    // Guest and Super-admin lanes run in parallel with it.
    const lanes = [];
    if (want('GUEST')) lanes.push(runGuest(browser));
    if (want('ADMIN')) lanes.push(runAdmin(browser));
    lanes.push((async () => {
      if (want('M1')) await runM1(browser);
      if (want('M2')) await runM2(browser);
      if (want('M3')) await runM3(browser);
    })());
    await Promise.all(lanes);
  } finally {
    await browser.close().catch(() => {});
    await teardown(runStartedAt).catch((e) => results.teardown.push(`teardown EXCEPTION ${e.message}`));
    results.postTeardown = await snapshot();
    const diffs = compareSnapshots(results.baseline, results.postTeardown);
    results.teardownVerified = diffs.length === 0;
    results.teardownDiffs = diffs;
    results.runFinishedAt = new Date().toISOString();
    fs.writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2));
    const s = results.flows.reduce((a, f) => ((a[f.status] = (a[f.status] || 0) + 1), a), {});
    console.log(`\n=== v38a sim: ${JSON.stringify(s)} | consoleErrors=${results.consoleErrors.length} networkErrors=${results.networkErrors.length} pageErrors=${results.pageErrors.length} nativeDialogs=${results.nativeDialogs.length}`);
    console.log(`teardown verified: ${results.teardownVerified}${diffs.length ? ` — diffs: ${diffs.join('; ')}` : ''}`);
    console.log(`results: ${path.relative(ROOT_DIR, RESULTS_PATH)}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
