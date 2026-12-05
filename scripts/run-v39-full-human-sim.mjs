#!/usr/bin/env node
/**
 * DD oodle — v39 Master Full-App Human Simulation & Inter-Role Audit (READ-ONLY CODEBASE AUDIT)
 *
 * Extends scripts/run-v38a-multirole-sim.mjs + docs/reports/v37_sim_manifest.json.
 *
 *  Phase 2  Guest crawl of every public/utility route in Mobile (390×844, touch) and Desktop (1440×900),
 *           Light AND Dark (prefers-color-scheme), recording console/pageerror/hydration (#418/#423),
 *           HTTP >= 400, horizontal overflow, broken images, unreadable text (contrast), scroll height,
 *           protected-route redirects, guest-only probes (reviews read-only, civic, share sheet, ⌘K leaks,
 *           chatbot visitor-safe channels, guest bookmarks/cart, explore desktop pill duplicates, map POIs).
 *  Phase 3  Multi-role handoffs with simultaneous browser contexts + persona Supabase clients:
 *           T2 guest→sign-in merge, single-shop guard, follow → bulletin alert, My Area
 *           T3 deferred media, master pause switch, staff two-way consent, business claim, deactivation guard
 *           T4 shop order + policy gate + pickup OTP + stock parity, PND OTP isolation, hub/print privacy,
 *              booking → PND bridge, QR poster, /activity passbook + offline + PWA
 *           T5 enquiries / visits / support & ideas channels with FAB badge clearing, reviews, issue reports,
 *              bell filter chips
 *  Teardown Every synthetic row is deleted and per-persona row counts + SKU stock are re-compared to baseline.
 *
 * The Supabase service key is used ONLY for baseline snapshots, DB assertions, temporary fixture flips
 * (restored) and teardown.
 *
 * Usage: node scripts/run-v39-full-human-sim.mjs
 * Env:   BASE_URL, SIM_PASSWORD, HEADLESS=false, KEEP_SIM_DATA=true, ONLY=CRAWL,GUEST,T2,T3,T4,T5,ADMIN
 * Output: test-results/v39/sim-results.json (+ screenshots in test-results/v39/shots).
 *         Defect screenshots copied to docs/reports/v39_defects/ by the report author.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'test-results', 'v39');
const SHOT_DIR = path.join(OUT_DIR, 'shots');
const RESULTS_PATH = path.join(OUT_DIR, process.env.RESULTS_FILE || 'sim-results.json');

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
const personaCache = new Map();
async function personaClient(email) {
  if (personaCache.has(email)) return personaCache.get(email);
  const c = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password: SIM_PASSWORD });
  if (error) throw new Error(`persona sign-in failed for ${email}: ${error.message}`);
  const out = { client: c, token: data.session?.access_token, userId: data.user?.id };
  personaCache.set(email, out);
  return out;
}

// ─── Personas & fixtures (docs/reports/v37_sim_manifest.json) ───────────────
const P = {
  customer: { id: '8f7808cd-8151-4f19-9c4a-2102c6b06296', email: 'customer.lamka@sim.ddoodle.in' },
  ownerFree: { id: '405bb89f-7fe2-4631-8563-12f9876e9181', email: 'owner.free@sim.ddoodle.in' },
  ownerShop: { id: '67b33f86-9ebe-4baf-a63a-4e73c4794a23', email: 'owner.shoppro@sim.ddoodle.in' },
  staffShop: { id: '22b21c25-cb57-4614-a3fd-b3399ecb147d', email: 'staff.shop@sim.ddoodle.in' },
  ownerCafe: { id: '381725f6-e5fc-40a2-8141-144a81d34af0', email: 'owner.cafe@sim.ddoodle.in' },
  ownerPrint: { id: 'ee858a39-739a-4184-8948-090c607b7bce', email: 'owner.print@sim.ddoodle.in' },
  agentRE: { id: '28a10e72-5056-43ba-8b45-34e46026ed8d', email: 'agent.realestate@sim.ddoodle.in' },
  ownerTurf: { id: '1a72e285-d886-4155-a964-95fa027634a3', email: 'owner.turf@sim.ddoodle.in' },
  ownerBus: { id: '677061ad-ff81-4bcd-b0a6-e09334002710', email: 'owner.bus@sim.ddoodle.in' },
  driver: { id: '61d4bc34-2768-48b8-9afb-becbc8d8864a', email: 'driver.pnd@sim.ddoodle.in' },
  mediator: { id: 'f505422c-ebe4-4ba9-8180-be5b057b0a45', email: 'mediator.lamka@sim.ddoodle.in' },
};
const PERSONA_IDS = Object.values(P).map((p) => p.id);
const L = {
  dorcasMart: '2f64d567-5481-42ab-9b57-863972f8fc96',
  zionCafe: 'fae63eb5-b1a2-48db-8dfb-2e723ffa5145',
  quickPrint: '14766c58-0032-439f-bbb9-04ba02044f6d',
  officialPrint: '4fd6e29f-61f5-45ee-ab51-85f688d888ea',
  bibleHill: 'b9af24e2-c0c5-4fa6-9327-88bb9feeacd5',
  elimArena: '1782bb39-9595-45c7-98e7-9b6965b08506',
  lamkaExpress: 'd142b2e3-948a-4e83-8614-19c314c8a40c',
  ngaihteFree: '1b382b89-9ceb-468d-bd2b-645c14e4598b',
};
const SKU = 'SKU-RICE-01';
const RUN_TAG = 'v39-sim';

const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const PUBLIC_ROUTES = [
  '/', '/explore', '/explore?mode=pick_n_drop', '/marketplace', '/bookings', '/vehicles', '/civic', '/bulletin', '/pricing', '/guides',
  '/saved', '/about', '/contact', '/settings', '/login', '/signup', '/legal/terms', '/legal/privacy', '/legal/refund-policy', '/activity', '/pick-n-drop',
];
const LISTING_ROUTES = Object.entries(L).map(([k, id]) => [k, `/listing/${id}`]);
const PROTECTED_ROUTES = ['/workspace', '/workspace/owner', '/workspace/staff', '/workspace/driver', '/workspace/mediator', '/workspace/hub', '/workspace/advertiser', '/workspace/pos', '/admin'];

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
  ['user_saved_items', 'user_id', [P.customer.id]],
  ['user_follows', 'follower_id', [P.customer.id]],
  ['enquiries', 'sender_id', [P.customer.id]],
  ['property_visit_requests', 'requester_id', [P.customer.id]],
  ['contact_messages', 'user_id', [P.customer.id]],
  ['reviews', 'user_id', [P.customer.id]],
  ['review_reports', 'reporter_id', [P.customer.id]],
  ['listing_issue_reports', 'reporter_id', [P.customer.id]],
  ['listing_claim_requests', 'claimant_id', [P.customer.id]],
  ['staff_delegations', 'staff_id', [P.customer.id, P.staffShop.id]],
  ['bulletins', 'author_id', [P.ownerShop.id]],
];

// ─── Tracking ───────────────────────────────────────────────────────────────
const results = {
  runStartedAt: null, baseUrl: BASE_URL, flows: [], crawl: {}, guest: {}, protected: {}, handoffs: {}, admin: {},
  consoleErrors: [], networkErrors: [], pageErrors: [], hydration: [], nativeDialogs: [], popups: [],
  baseline: {}, postTeardown: {}, teardown: [], teardownVerified: null, fixtureFlips: [],
};
const created = { shopOrderIds: [], codes: [], enquiryIds: [], visitIds: [], contactIds: [], reviewIds: [], reviewReportIds: [], issueIds: [], claimIds: [], delegationIds: [], bulletinIds: [], followIds: [], savedIds: [] };

function record(id, title, status, details, extra = {}) {
  results.flows.push({ id, title, status, details, ...extra });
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
const errMsg = (e) => String(e?.message || e).split('\n')[0].slice(0, 240);

const IGNORED_NET = [/favicon/, /maps\.googleapis\.com\/maps\/api\/mapsjs\/gen_204/, /google-analytics|googletagmanager/, /wa\.me|whatsapp/];
async function newContext(browser, label, viewport = MOBILE, { mobile = viewport.width < 768, colorScheme = 'light', offlineCapable = false } = {}) {
  const context = await browser.newContext({
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile ? 2 : 1,
    colorScheme,
    geolocation: { latitude: 24.3338, longitude: 93.6929 },
    permissions: ['geolocation', 'clipboard-read', 'clipboard-write'],
    serviceWorkers: offlineCapable ? 'allow' : 'block',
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
  await context.route(/wa\.me|api\.whatsapp\.com/, (r) => r.abort());
  context.setDefaultNavigationTimeout(120000);
  context.setDefaultTimeout(30000);
  context.on('page', (p) => results.popups.push(`[${label}] popup ${p.url().slice(0, 120)}`));
  const page = await context.newPage();
  attachListeners(page, label);
  return { context, page, label };
}
function attachListeners(page, label) {
  const tag = (m) => `[${label}] ${m}`;
  const here = () => page.url().replace(BASE_URL, '') || '/';
  page.on('pageerror', (err) => results.pageErrors.push(tag(`${here()} :: ${err.message.split('\n')[0].slice(0, 300)}`)));
  page.on('console', (msg) => {
    const t = msg.text();
    if (/hydrat|#418|#423|#425|did not match/i.test(t)) results.hydration.push(tag(`${here()} :: ${t.slice(0, 600)}`));
    if (msg.type() === 'error' && !/Failed to load resource/.test(t)) results.consoleErrors.push(tag(`${here()} :: ${t.split('\n')[0].slice(0, 300)}`));
  });
  page.on('response', (res) => {
    const u = res.url();
    if (res.status() >= 400 && !IGNORED_NET.some((re) => re.test(u))) {
      results.networkErrors.push(tag(`${res.status()} ${res.request().method()} ${u.replace(SUPABASE_URL, '<supabase>').replace(BASE_URL, '').slice(0, 220)} (on ${here()})`));
    }
  });
  page.on('dialog', async (d) => {
    results.nativeDialogs.push(tag(`native ${d.type()}: ${d.message().slice(0, 160)} (on ${here()})`));
    await d.dismiss().catch(() => {});
  });
}

async function shot(page, name, fullPage = false) {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage }).catch(() => {});
}
async function settle(page, ms = 1500) {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(ms);
}
async function loginViaUi(page, email, password = SIM_PASSWORD) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'load' });
  const emailInput = page.locator('input[type="email"]').first();
  await emailInput.waitFor({ state: 'visible', timeout: 90000 });
  await emailInput.fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByTestId('auth-email-submit-btn').first().click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 90000 });
  await page.waitForLoadState('load');
}
async function loginSuperadmin(page) {
  // Superadmin is Google-OAuth only: redeem a single-use magic link server-side and set the @supabase/ssr cookie.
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

// ─── Page metrics ───────────────────────────────────────────────────────────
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
          overflowers.push(`${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[data-testid=${el.getAttribute('data-testid')}]` : ''}.${(el.className?.baseVal ?? el.className ?? '').toString().split(' ').slice(0, 3).join('.')} right=${Math.round(r.right)}`);
          if (overflowers.length >= 6) break;
        }
      }
    }
    // Broken images
    const broken = Array.from(document.images)
      .filter((img) => img.complete && img.naturalWidth === 0 && img.getBoundingClientRect().width > 0 && !/^data:/.test(img.src))
      .map((img) => img.src.slice(0, 140));
    // Unreadable text: contrast < 2.2 between text color and nearest opaque background
    const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map((x) => parseFloat(x)); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
    const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const bgOf = (el) => { let e = el; while (e) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0.85) return c; if (getComputedStyle(e).backgroundImage !== 'none') return null; e = e.parentElement; } return parse(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255 }; };
    const lowContrast = [];
    let checked = 0;
    for (const el of document.querySelectorAll('h1,h2,h3,h4,p,span,a,button,label,li,td')) {
      if (checked > 1500) break;
      const t = (el.childNodes.length && Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 1)) ? el.textContent.trim() : '';
      if (!t) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const st = getComputedStyle(el);
      if (st.visibility === 'hidden' || parseFloat(st.opacity) < 0.3) continue;
      checked++;
      const fg = parse(st.color);
      const bg = bgOf(el);
      if (!fg || !bg) continue;
      const L1 = lum(fg), L2 = lum(bg);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      if (ratio < 2.2) lowContrast.push({ text: t.slice(0, 40), ratio: +ratio.toFixed(2), testid: el.closest('[data-testid]')?.getAttribute('data-testid') || null });
      if (lowContrast.length >= 10) break;
    }
    const sel = 'a[href], button, [role="button"], input:not([type="hidden"]), [role="tab"], [role="switch"], [role="checkbox"], summary';
    const small = [];
    let interactive = 0;
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || st.visibility === 'hidden' || st.display === 'none' || el.closest('[aria-hidden="true"]')) continue;
      if (el.tagName === 'A' && el.closest('p') && st.display === 'inline') continue;
      interactive++;
      if (r.height < 44 || r.width < 44) small.push({ name: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('data-testid') || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 40), w: Math.round(r.width), h: Math.round(r.height), testid: el.getAttribute('data-testid') || null });
    }
    const spinners = document.querySelectorAll('.animate-spin').length;
    const txt = document.body.innerText;
    return {
      scrollHeight, screens: +(scrollHeight / window.innerHeight).toFixed(1), scrollWidth, innerWidth: vw, hOverflow: scrollWidth > vw + 1, overflowers,
      brokenImages: broken, lowContrast, interactive, smallTargets: small.length, smallTargetSamples: small.slice(0, 8), spinners,
      h1: (document.querySelector('h1')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      staleBrand: /PrintSwift/i.test(txt) ? (txt.match(/.{0,40}PrintSwift.{0,40}/i) || [''])[0].replace(/\s+/g, ' ') : null,
      errorBoundary: /Something went wrong|Application error|This page could not be found|404/i.test(txt.slice(0, 3000)),
      dark: document.documentElement.classList.contains('dark'),
    };
  });
}
async function scrollThrough(page) {
  await page.evaluate(async () => {
    const step = window.innerHeight * 0.9;
    for (let y = 0; y < document.documentElement.scrollHeight && y < 40000; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 100));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(700);
}

// ─── Baseline / teardown verification ───────────────────────────────────────
async function countRows(table, col, ids) {
  const out = {};
  for (const id of ids) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { count, error } = await sb.from(table).select('*', { count: 'exact', head: true }).eq(col, id);
      out[id] = error ? `ERR ${error.message}` : count;
      if (!error) break;
      await sleep(1500);
    }
  }
  return out;
}
async function snapshot() {
  const snap = {};
  for (const [t, c, ids] of BASELINE_TABLES) snap[t] = await countRows(t, c, ids);
  const { data: sku } = await sb.from('marketplace_products').select('id, stock_quantity, stock_count').eq('sku', SKU).maybeSingle();
  snap.skuStock = sku ? { id: sku.id, stock_quantity: sku.stock_quantity, stock_count: sku.stock_count } : null;
  const { data: ls } = await sb.from('listings').select('id, is_temporarily_closed, temporary_closed_until, is_unclaimed, claim_status, owner_id, follows_count, rating, review_count').in('id', Object.values(L));
  snap.listings = Object.fromEntries((ls || []).map((l) => [l.id, l]));
  const { data: prof } = await sb.from('profiles').select('id, is_active, role').in('id', PERSONA_IDS);
  snap.profiles = Object.fromEntries((prof || []).map((p) => [p.id, { is_active: p.is_active, role: p.role }]));
  const { count: printFiles } = await sb.from('print_order_files').select('*', { count: 'exact', head: true });
  snap.printOrderFilesTotal = printFiles;
  const { count: mediaAssets } = await sb.from('media_assets').select('*', { count: 'exact', head: true });
  snap.mediaAssetsTotal = mediaAssets;
  return snap;
}

// ════════════════════════════════════════════════════════════════════════════
// PHASE 2 — Complete guest crawl: Mobile + Desktop × Light + Dark
// ════════════════════════════════════════════════════════════════════════════
async function crawlCombo(browser, vpName, viewport, scheme) {
  const label = `crawl-${vpName}-${scheme}`;
  const { context, page } = await newContext(browser, label, viewport, { colorScheme: scheme });
  const out = {};
  try {
    for (const [name, route] of [...PUBLIC_ROUTES.map((r) => [r, r]), ...LISTING_ROUTES.map(([k, r]) => [`/listing:${k}`, r])]) {
      const t0 = Date.now();
      const errBefore = results.consoleErrors.length + results.pageErrors.length;
      const netBefore = results.networkErrors.length;
      const hydBefore = results.hydration.length;
      try {
        const resp = await page.goto(`${BASE_URL}${route}`, { waitUntil: 'load', timeout: 120000 });
        await settle(page, 1200);
        await scrollThrough(page);
        const m = await measurePage(page);
        const u = new URL(page.url());
        out[name] = {
          status: resp?.status() ?? null, finalPath: u.pathname + u.search, loadMs: Date.now() - t0, ...m,
          newConsoleOrPageErrors: results.consoleErrors.length + results.pageErrors.length - errBefore,
          newNetErrors: results.networkErrors.length - netBefore,
          newHydration: results.hydration.length - hydBefore,
        };
        if (m.hOverflow || m.brokenImages.length || out[name].newHydration || m.errorBoundary) await shot(page, `${label}${route.replace(/[/?=&]/g, '_')}`);
        if (route === '/' && vpName === 'mobile') await shot(page, `${label}-home-full`, true);
      } catch (e) {
        out[name] = { error: errMsg(e) };
      }
    }
  } finally {
    await context.close();
  }
  results.crawl[`${vpName}-${scheme}`] = out;
  const issues = Object.entries(out).filter(([, v]) => v.error || v.hOverflow || v.brokenImages?.length || v.newHydration || v.errorBoundary || (v.status && v.status >= 400));
  console.log(`crawl ${vpName}-${scheme}: ${Object.keys(out).length} routes, ${issues.length} with issues`);
}

// ════════════════════════════════════════════════════════════════════════════
// Guest probes
// ════════════════════════════════════════════════════════════════════════════
async function runGuestProbes(browser) {
  const g = results.guest;
  // Protected routes
  {
    const { context, page } = await newContext(browser, 'guest-protected', MOBILE);
    for (const r of PROTECTED_ROUTES) {
      try {
        const resp = await page.goto(`${BASE_URL}${r}`, { waitUntil: 'load' });
        await settle(page, 1500);
        const u = new URL(page.url());
        const txt = (await page.locator('body').innerText().catch(() => '')).slice(0, 4000);
        const leaked = /Executive Overview|Treasury|Orders Desk|Go Online|Verification Queue|Hub Manager Console|Advertiser|POS Counter/i.test(txt) && !/sign in|log in/i.test(txt);
        results.protected[r] = { status: resp?.status(), finalPath: u.pathname + u.search, redirectedToLogin: u.pathname.startsWith('/login'), leakedPartnerUi: leaked };
      } catch (e) {
        results.protected[r] = { error: errMsg(e) };
      }
    }
    // API probes unauthenticated
    for (const api of ['/api/admin/users', '/api/print-orders', '/api/media/upload', '/api/pick-n-drop/orders']) {
      const res = await fetch(`${BASE_URL}${api}`, { method: 'GET' }).catch(() => null);
      results.protected[`GET ${api}`] = { status: res?.status ?? null };
    }
    const blocked = Object.entries(results.protected).filter(([k, v]) => !k.startsWith('GET ') && (v.redirectedToLogin || !v.leakedPartnerUi)).length;
    const total = PROTECTED_ROUTES.length;
    record('G-PROT', 'Protected routes block/redirect guests', blocked === total ? 'PASS' : 'FAIL', `${blocked}/${total} blocked; ${PROTECTED_ROUTES.map((r) => `${r}→${results.protected[r]?.finalPath}`).join(', ')}`);
    await context.close();
  }

  const { context, page } = await newContext(browser, 'guest-probes', MOBILE);
  try {
    // Reviews read-only + civic
    await page.goto(`${BASE_URL}/listing/${L.dorcasMart}`, { waitUntil: 'load' });
    await settle(page, 2500);
    await scrollThrough(page);
    g.reviews = {
      section: await page.getByTestId('listing-review-section').count(),
      submitBtnVisible: await page.getByTestId('review-submit-btn').isVisible().catch(() => false),
      signinPrompt: await page.getByTestId('review-signin-prompt').count(),
      textareaCount: await page.locator('[data-testid="listing-review-section"] textarea').count(),
    };
    record('G-REV', 'Guest reviews are read-only', !g.reviews.submitBtnVisible && g.reviews.textareaCount === 0 ? 'PASS' : 'FAIL', JSON.stringify(g.reviews));

    // Guest bookmark (localStorage)
    const saveBtn = page.getByTestId('listing-detail-save-btn').first();
    g.bookmark = { visible: await saveBtn.isVisible().catch(() => false) };
    if (g.bookmark.visible) {
      await saveBtn.click().catch((e) => (g.bookmark.clickErr = errMsg(e)));
      await page.waitForTimeout(1200);
      g.bookmark.loginRedirect = new URL(page.url()).pathname.startsWith('/login');
      g.bookmark.queue = await page.evaluate(() => window.localStorage.getItem('printswift_guest_saved_queue_v1') || window.localStorage.getItem('printswift_saved_interests_v1'));
      g.bookmark.modalOpened = await page.locator('[role="dialog"]').count();
    }
    record('G-BKM', 'Guest bookmark works (localStorage, no crash)', g.bookmark.visible && !g.bookmark.loginRedirect && g.bookmark.queue ? 'PASS' : 'WARN', JSON.stringify({ ...g.bookmark, queue: (g.bookmark.queue || '').slice(0, 160) }));

    // Share sheet
    const share = page.getByTestId('listing-hero-share-btn').first();
    g.share = { visible: await share.isVisible().catch(() => false) };
    if (g.share.visible) {
      await page.evaluate(() => { try { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); } catch { /* */ } });
      await share.click().catch(() => {});
      await page.waitForTimeout(1200);
      const dlg = page.locator('[role="dialog"]').last();
      g.share.dialog = await dlg.isVisible().catch(() => false);
      g.share.whatsappHref = await dlg.locator('a[href*="wa.me"], a[href*="whatsapp"]').first().getAttribute('href').catch(() => null);
      g.share.copyBtn = await dlg.getByRole('button', { name: /copy/i }).count().catch(() => 0);
      g.share.logo = (await page.getByTestId('share-card-brand-logo').count()) + (await page.getByTestId('share-card-brand-logo-fallback').count());
      await shot(page, 'guest-share-sheet');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      g.share.closedByEscape = !(await dlg.isVisible().catch(() => false));
    }
    record('G-SHARE', 'Share sheet (WhatsApp prefill + Copy + logo)', g.share.dialog && g.share.whatsappHref && g.share.copyBtn ? 'PASS' : 'FAIL', JSON.stringify({ ...g.share, whatsappHref: g.share.whatsappHref ? g.share.whatsappHref.slice(0, 80) : null }));

    // Guest cart (Dorcas) + single-shop guard (Ngaihte as second shop)
    g.cart = {};
    try {
      const add = page.getByRole('button', { name: /^\s*Add(\s.+\sto cart)?\s*$/ }).first();
      g.cart.addVisible = await add.isVisible().catch(() => false);
      if (g.cart.addVisible) {
        await add.click();
        await page.waitForTimeout(800);
        g.cart.floatingBar = await page.getByTestId('shop-floating-cart-bar').isVisible().catch(() => false);
        g.cart.guestKey = await page.evaluate(() => window.localStorage.getItem('dd_cart_v1:guest'));
      }
      await page.goto(`${BASE_URL}/listing/${L.ngaihteFree}`, { waitUntil: 'load' });
      await settle(page, 2000);
      const add2 = page.getByRole('button', { name: /^\s*Add(\s.+\sto cart)?\s*$/ }).first();
      g.cart.secondShopAddVisible = await add2.isVisible().catch(() => false);
      if (g.cart.secondShopAddVisible) {
        await add2.click();
        await page.waitForTimeout(1000);
        const dlgText = await bodyText(page.locator('[role="dialog"], [role="alertdialog"]').last());
        g.cart.guardDialog = /another|different|one shop|replace|clear|start a new/i.test(dlgText) ? dlgText.slice(0, 160) : null;
        await shot(page, 'guest-second-shop-guard');
        await page.keyboard.press('Escape');
      }
    } catch (e) {
      g.cart.error = errMsg(e);
    }
    record('G-CART', 'Guest cart (localStorage) + Single-Shop-Per-Checkout guard', g.cart.guestKey && (g.cart.guardDialog || !g.cart.secondShopAddVisible) ? (g.cart.guardDialog ? 'PASS' : 'WARN') : 'FAIL', JSON.stringify({ ...g.cart, guestKey: (g.cart.guestKey || '').slice(0, 120) }));

    // Official Print Hub logo
    await page.goto(`${BASE_URL}/listing/${L.officialPrint}`, { waitUntil: 'load' });
    await settle(page, 2000);
    g.officialPrint = await page.evaluate(() => {
      const imgs = Array.from(document.images).filter((i) => i.getBoundingClientRect().width > 0).slice(0, 8).map((i) => ({ src: i.src.slice(0, 120), alt: i.alt, ok: i.naturalWidth > 0 }));
      const t = document.body.innerText;
      return { h1: document.querySelector('h1')?.textContent?.trim(), imgs, mentionsPrintSwift: /PrintSwift/i.test(t), mentionsDdoodle: /DD\s?oodle/i.test(t), officialBadge: !!document.querySelector('[data-testid="listing-detail-official-badge"]') };
    });
    record('G-PRINTHUB', 'Official DD oodle Print Hub renders DD oodle branding/logo', g.officialPrint.mentionsPrintSwift ? 'FAIL' : g.officialPrint.imgs.some((i) => /logo|ddoodle|dd-oodle/i.test(i.src + i.alt)) ? 'PASS' : 'WARN', JSON.stringify(g.officialPrint).slice(0, 600));

    // Global search leaks (⌘K) for guests
    await page.goto(`${BASE_URL}/`, { waitUntil: 'load' });
    await settle(page, 2000);
    g.search = {};
    const searchTrigger = page.locator('[data-testid*="search"]').filter({ hasNot: page.locator('input') }).first();
    await page.keyboard.press('Control+k').catch(() => {});
    await page.waitForTimeout(800);
    let input = page.locator('[role="dialog"] input').first();
    if (!(await input.isVisible().catch(() => false))) {
      await searchTrigger.click().catch(() => {});
      await page.waitForTimeout(800);
      input = page.locator('[role="dialog"] input, input[type="search"]').first();
    }
    g.search.opened = await input.isVisible().catch(() => false);
    if (g.search.opened) {
      const leaks = {};
      for (const q of ['admin', 'workspace', 'treasury', 'pos', 'driver', 'moderation', 'hub']) {
        await input.fill(q);
        await page.waitForTimeout(700);
        const t = await bodyText(page.locator('[role="dialog"]').last());
        leaks[q] = (t.match(/(Admin[^.]{0,30}|Workspace[^.]{0,20}|Treasury|POS Counter|Driver Console|Moderation[^.]{0,20}|Hub Manager[^.]{0,20})/g) || []).slice(0, 4);
      }
      g.search.leaks = leaks;
      await shot(page, 'guest-search-admin');
      await page.keyboard.press('Escape');
    }
    const leakCount = Object.values(g.search.leaks || {}).flat().length;
    record('G-SEARCH', 'Global Search (⌘K) never leaks admin/partner shortcuts to guests', !g.search.opened ? 'WARN' : leakCount ? 'FAIL' : 'PASS', JSON.stringify(g.search));

    // Chatbot visitor-safe
    g.chatbot = await probeChatbot(page, 'guest');
    const opsLeak = /moderation|treasury|kyc queue|escrow queue|mediator|hub manager|dispatch/i.test(g.chatbot.panelText || '');
    record('G-BOT', 'Chatbot shows only visitor-safe channels/guides (guest)', g.chatbot.opened && !opsLeak ? (g.chatbot.windowOpen ? 'WARN' : 'PASS') : 'FAIL', JSON.stringify({ ...g.chatbot, panelText: (g.chatbot.panelText || '').slice(0, 300) }));

    // Desktop explore duplicate category pills
    const d = await newContext(browser, 'guest-desktop-explore', DESKTOP, { mobile: false });
    try {
      await d.page.goto(`${BASE_URL}/explore`, { waitUntil: 'load' });
      await settle(d.page, 3000);
      const expand = d.page.getByRole('button', { name: /more filters|all filters|filters|expand/i }).first();
      if (await expand.isVisible().catch(() => false)) {
        await expand.click().catch(() => {});
        await d.page.waitForTimeout(1000);
      }
      g.explorePills = await d.page.evaluate(() => {
        const labels = Array.from(document.querySelectorAll('[data-testid^="category-badge-"], [data-testid*="category-pill"], [data-testid*="filter-chip"]'))
          .filter((e) => e.getBoundingClientRect().width > 0)
          .map((e) => e.textContent.replace(/\s+/g, ' ').trim());
        const counts = {};
        for (const l of labels) counts[l] = (counts[l] || 0) + 1;
        return { total: labels.length, duplicates: Object.entries(counts).filter(([, c]) => c > 1) };
      });
      await shot(d.page, 'desktop-explore-expanded');
      // Map POI style: inspect map styles set on the google map instance via the DOM-mounted config
      g.mapStyle = await d.page.evaluate(() => {
        const scripts = Array.from(document.querySelectorAll('script[src*="maps.googleapis"]')).map((s) => s.src.replace(/key=[^&]+/, 'key=<k>').slice(0, 160));
        const mapDivs = document.querySelectorAll('.gm-style').length;
        return { scripts, mapDivs };
      });
    } finally {
      await d.context.close();
    }
    record('G-EXPLORE-PILLS', 'Desktop Explore filter bar has no duplicated category pills', g.explorePills.duplicates.length ? 'FAIL' : 'PASS', JSON.stringify(g.explorePills));

    // Civic: reviews hidden
    await page.goto(`${BASE_URL}/civic`, { waitUntil: 'load' });
    await settle(page, 2000);
    const civicHref = await page.locator('a[href^="/listing/"]').first().getAttribute('href').catch(() => null);
    if (civicHref) {
      await page.goto(`${BASE_URL}${civicHref}`, { waitUntil: 'load' });
      await settle(page, 2000);
      g.civic = { href: civicHref, reviewSection: await page.getByTestId('listing-review-section').count() };
      record('G-CIVIC', 'Reviews hidden on Civic listings', g.civic.reviewSection ? 'FAIL' : 'PASS', JSON.stringify(g.civic));
    } else {
      record('G-CIVIC', 'Reviews hidden on Civic listings', 'WARN', 'no civic listing links on /civic (no published is_civic_record listing in DB) — untestable live');
    }

    // Referral capture ?ref=
    await page.goto(`${BASE_URL}/?ref=SIMTEST1`, { waitUntil: 'load' });
    await settle(page, 1500);
    g.referral = await page.evaluate(() => ({ ls: window.localStorage.getItem('dd_pending_ref_code'), cookie: document.cookie.includes('ref') }));
    record('G-REF', 'Referral ?ref=CODE captured for later sign-up', g.referral.ls || g.referral.cookie ? 'PASS' : 'FAIL', JSON.stringify(g.referral));
    await page.evaluate(() => window.localStorage.removeItem('dd_pending_ref_code'));

    // Mobile home scroll height (C-3 compaction)
    await page.goto(`${BASE_URL}/`, { waitUntil: 'load' });
    await settle(page, 2500);
    await scrollThrough(page);
    const hm = await measurePage(page);
    g.homeMobile = { scrollHeight: hm.scrollHeight, screens: hm.screens };
    record('G-HOME-H', 'Mobile / scroll height (C-3 compaction)', hm.screens <= 9 ? 'PASS' : 'WARN', `${hm.scrollHeight}px = ${hm.screens} screens`);

    // Body scroll lock behind modal: open chatbot / share and test
    await page.goto(`${BASE_URL}/listing/${L.dorcasMart}`, { waitUntil: 'load' });
    await settle(page, 2000);
    if (await page.getByTestId('listing-hero-share-btn').isVisible().catch(() => false)) {
      await page.getByTestId('listing-hero-share-btn').click().catch(() => {});
      await page.waitForTimeout(800);
      g.scrollLock = await page.evaluate(async () => {
        const before = window.scrollY;
        window.scrollBy(0, 400);
        await new Promise((r) => setTimeout(r, 200));
        return { overflow: getComputedStyle(document.body).overflow, htmlOverflow: getComputedStyle(document.documentElement).overflow, scrolled: window.scrollY - before };
      });
      await page.keyboard.press('Escape');
      record('G-LOCK', 'Body scroll locked behind open modal', g.scrollLock.scrolled === 0 || g.scrollLock.overflow === 'hidden' ? 'PASS' : 'FAIL', JSON.stringify(g.scrollLock));
    }
  } catch (e) {
    record('G-ERR', 'Guest probes exception', 'FAIL', errMsg(e));
  } finally {
    await context.close();
  }
}

async function probeChatbot(page, who) {
  const out = { opened: false, channels: [], topics: [] };
  try {
    await page.goto(`${BASE_URL}/`, { waitUntil: 'load' });
    await settle(page, 2000);
    const tab = page.getByTestId('assistant-docked-tab').first();
    if (!(await tab.isVisible().catch(() => false))) return out;
    await tab.click();
    const panel = page.getByTestId('assistant-widget-panel');
    out.opened = await panel.waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false);
    if (!out.opened) return out;
    out.channels = (await page.locator('[data-testid="assistant-channel-tabs"] button, [data-testid="assistant-channel-tabs"] [role="tab"]').allTextContents().catch(() => [])).map((s) => s.trim());
    out.panelText = await bodyText(panel);
    const input = page.getByTestId('assistant-widget-input');
    const msgs = page.getByTestId('assistant-widget-messages');
    const questions = ['How do I set My Area?', 'What is the refund policy?', 'How does the Pick N Drop OTP work?', 'What is POS?', 'Are my print files deleted after 48 hours?'];
    const popupP = page.context().waitForEvent('page', { timeout: 2000 }).catch(() => null);
    for (const q of who === 'guest' ? questions : questions.slice(0, 2)) {
      if (!(await input.isVisible().catch(() => false))) break;
      const before = (await bodyText(msgs)).length;
      await input.fill(q);
      await input.press('Enter');
      await page.waitForTimeout(1600);
      const after = await bodyText(msgs);
      const ans = after.slice(before);
      out.topics.push({ q, answered: after.length > before, guideCard: await page.getByTestId('assistant-embedded-guide-card').count(), jargon: ['RLS', 'PKCE', 'Escrow', 'Zero-Trust', 'telemetry', 'entitlement', 'Asymmetric', 'SECURITY DEFINER', 'UTR'].filter((j) => ans.includes(j)), sample: ans.slice(0, 160) });
    }
    out.windowOpen = !!(await popupP);
    out.whatsappLink = await page.getByTestId('assistant-whatsapp-handoff-link').first().getAttribute('href').catch(() => null);
    out.fabBadge = await page.getByTestId('assistant-fab-unread-badge').isVisible().catch(() => false);
    await shot(page, `chatbot-${who}`);
    await page.getByTestId('assistant-widget-close-btn').click().catch(() => page.keyboard.press('Escape'));
  } catch (e) {
    out.error = errMsg(e);
  }
  return out;
}

// ════════════════════════════════════════════════════════════════════════════
// Shared helpers
// ════════════════════════════════════════════════════════════════════════════
async function notifsFor(userId, since, match) {
  const { data } = await sb.from('notifications').select('id, title, message, action_url, is_read, category, metadata, created_at').eq('user_id', userId).gte('created_at', since).order('created_at', { ascending: true });
  return (data || []).filter((n) => !match || match.test(`${n.title} ${n.message} ${JSON.stringify(n.metadata || {})}`));
}
async function headerBadge(page) {
  const b = page.getByTestId('header-unread-badge').first();
  if (!(await b.isVisible().catch(() => false))) return null;
  return (await bodyText(b)).trim();
}
async function fabBadge(page) {
  const b = page.getByTestId('assistant-fab-unread-badge').first();
  if (!(await b.isVisible().catch(() => false))) return null;
  return (await bodyText(b)).trim() || 'dot';
}
async function apiAction(email, urlPath, body, method = 'POST') {
  const { token } = await personaClient(email);
  const res = await fetch(`${BASE_URL}${urlPath}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function rpcAs(email, fn, args) {
  const { client } = await personaClient(email);
  const { data, error } = await client.rpc(fn, args);
  return { data, error: error ? `${error.code || ''} ${error.message}` : null };
}
async function flip(table, id, patch) {
  const { data: before } = await sb.from(table).select(Object.keys(patch).join(',')).eq('id', id).single();
  results.fixtureFlips.push({ table, id, before, patch });
  const { error } = await sb.from(table).update(patch).eq('id', id);
  if (error) throw new Error(`fixture flip ${table} failed: ${error.message}`);
  return before;
}
async function restoreFlips() {
  for (const f of [...results.fixtureFlips].reverse()) {
    if (f.restored) continue;
    const { error } = await sb.from(f.table).update(f.before).eq('id', f.id);
    f.restored = !error;
    results.teardown.push(`restore ${f.table}[${f.id.slice(0, 8)}] ${JSON.stringify(f.before)}: ${error ? 'FAILED ' + error.message : 'ok'}`);
  }
}

// ════════════════════════════════════════════════════════════════════════════
// T2 — guest → sign-in merge, follow → bulletin alert, My Area
// ════════════════════════════════════════════════════════════════════════════
async function runT2(browser, since) {
  const ev = (results.handoffs.T2 = {});
  const cust = await newContext(browser, 'T2:guest→customer', MOBILE);
  const owner = await newContext(browser, 'T2:owner.shop', DESKTOP, { mobile: false });
  try {
    const cp = cust.page;
    // 1) Guest bookmarks listing + bulletin, cart item
    await cp.goto(`${BASE_URL}/listing/${L.elimArena}`, { waitUntil: 'load' });
    await settle(cp, 2500);
    await cp.getByTestId('listing-detail-save-btn').first().click().catch(() => {});
    await cp.waitForTimeout(800);
    await cp.goto(`${BASE_URL}/listing/${L.dorcasMart}`, { waitUntil: 'load' });
    await settle(cp, 2500);
    await cp.getByRole('button', { name: /^\s*Add(\s.+\sto cart)?\s*$/ }).first().click().catch(() => {});
    await cp.waitForTimeout(800);
    ev.guestQueue = await cp.evaluate(() => window.localStorage.getItem('printswift_guest_saved_queue_v1'));
    ev.guestCart = await cp.evaluate(() => window.localStorage.getItem('dd_cart_v1:guest'));
    // 2) Sign in → merge
    await loginViaUi(cp, P.customer.email);
    await settle(cp, 3000);
    const savedRow = await poll(async () => (await sb.from('user_saved_items').select('id, item_type, item_id').eq('user_id', P.customer.id).eq('item_id', L.elimArena).gte('created_at', since).maybeSingle()).data, { tries: 10 });
    ev.mergedSaved = !!savedRow;
    if (savedRow) created.savedIds.push(savedRow.id);
    ev.userCart = await cp.evaluate((uid) => window.localStorage.getItem(`dd_cart_v1:user:${uid}`), P.customer.id);
    ev.guestCartAfter = await cp.evaluate(() => window.localStorage.getItem('dd_cart_v1:guest'));
    await cp.goto(`${BASE_URL}/saved`, { waitUntil: 'load' });
    await settle(cp, 2500);
    ev.savedPageShowsElim = await cp.getByText(/Elim Arena/).first().isVisible().catch(() => false);
    ev.statusPills = await cp.getByTestId('saved-item-status-pill').count();
    await shot(cp, 't2-saved-after-merge');
    record('T2-MERGE', 'Guest bookmarks + cart auto-merge on sign-in', ev.mergedSaved && ev.savedPageShowsElim && ev.userCart ? 'PASS' : ev.mergedSaved ? 'WARN' : 'FAIL',
      `guestQueue=${!!ev.guestQueue} merged=${ev.mergedSaved} /saved shows=${ev.savedPageShowsElim} pills=${ev.statusPills} userCart=${(ev.userCart || 'none').slice(0, 80)} guestCartCleared=${!ev.guestCartAfter}`);

    // 3) Follow Dorcas → owner publishes bulletin → follower bell + Following chip
    await cp.goto(`${BASE_URL}/listing/${L.dorcasMart}`, { waitUntil: 'load' });
    await settle(cp, 2500);
    const followBtn = cp.getByTestId('listing-detail-follow-btn').first();
    ev.followBtn = await followBtn.isVisible().catch(() => false);
    const followTxtBefore = ev.followBtn ? (await bodyText(followBtn)).trim() : null;
    if (ev.followBtn && !/following/i.test(followTxtBefore)) await followBtn.click();
    const fol = await poll(async () => (await sb.from('user_follows').select('id, target_type, target_id').eq('follower_id', P.customer.id).eq('target_id', L.dorcasMart).maybeSingle()).data, { tries: 8 });
    ev.followRow = fol;
    if (fol && !/following/i.test(followTxtBefore || '')) created.followIds.push(fol.id);
    const badgeBefore = await headerBadge(cp);
    const bulletinSince = new Date().toISOString();
    const { client: oc } = await personaClient(P.ownerShop.email);
    const title = `${RUN_TAG} Fresh Rice Offer ${Date.now() % 100000}`;
    const { data: bl, error: bErr } = await oc.from('bulletins').insert({
      author_id: P.ownerShop.id, linked_listing_id: L.dorcasMart, category: 'announcement', title, excerpt: 'Sim offer', content_json: { type: 'doc', content: [] }, status: 'published', is_global: false,
    }).select('id').single();
    ev.bulletinInsert = bErr ? `ERR ${bErr.message}` : bl.id;
    if (bl?.id) created.bulletinIds.push(bl.id);
    const fNotif = await poll(async () => { const n = await notifsFor(P.customer.id, bulletinSince, new RegExp(title.slice(-12))); return n.length ? n : null; }, { tries: 12 });
    ev.followerNotif = fNotif?.map((n) => n.title) || [];
    await cp.waitForTimeout(3000);
    const badgeAfter = await headerBadge(cp);
    ev.badgeLive = `${badgeBefore}→${badgeAfter}`;
    await cp.goto(`${BASE_URL}/bulletin`, { waitUntil: 'load' });
    await settle(cp, 2500);
    const folChip = cp.getByTestId('bulletin-filter-following').first();
    ev.followingChip = await folChip.isVisible().catch(() => false);
    if (ev.followingChip) {
      await folChip.click();
      await cp.waitForTimeout(1500);
      ev.followingShowsPost = await cp.getByText(title).first().isVisible().catch(() => false);
    }
    await shot(cp, 't2-bulletin-following');
    record('T2-FOLLOW', 'Follow business → new bulletin → follower bell + Following chip', ev.followerNotif.length && ev.followingShowsPost ? (badgeBefore !== badgeAfter ? 'PASS' : 'WARN') : 'FAIL',
      `followRow=${!!fol} bulletin=${ev.bulletinInsert} followerNotif=${ev.followerNotif.length} bellLive=${ev.badgeLive} chip=${ev.followingChip} chipShowsPost=${ev.followingShowsPost}`);

    // 4) My Area
    await cp.goto(`${BASE_URL}/settings`, { waitUntil: 'load' });
    await settle(cp, 2500);
    ev.myAreaSettings = await cp.getByTestId('settings-my-area-favorite-localities').isVisible().catch(() => false);
    await cp.goto(`${BASE_URL}/explore`, { waitUntil: 'load' });
    await settle(cp, 2500);
    ev.exploreMyAreaPill = (await cp.getByTestId('explore-my-area-filter-pill').count()) + (await cp.getByTestId('desktop-filter-my-area').count());
    await cp.goto(`${BASE_URL}/bulletin`, { waitUntil: 'load' });
    await settle(cp, 2000);
    ev.bulletinMyAreaPill = await cp.getByTestId('bulletin-my-area-filter-pill').count();
    record('T2-MYAREA', '"My Area" favourite localities → /explore & /bulletin pills', ev.myAreaSettings && ev.exploreMyAreaPill && ev.bulletinMyAreaPill ? 'PASS' : 'WARN', `settings=${ev.myAreaSettings} explorePill=${ev.exploreMyAreaPill} bulletinPill=${ev.bulletinMyAreaPill} (selection not persisted to avoid persona mutation)`);
  } catch (e) {
    await shot(cust.page, 't2-error');
    record('T2-ERR', 'Track 2 exception', 'FAIL', errMsg(e));
  } finally {
    await Promise.all([cust.context.close(), owner.context.close()]);
  }
}

// ════════════════════════════════════════════════════════════════════════════
// T3 — deferred media, master pause, staff consent, claim, deactivation guard
// ════════════════════════════════════════════════════════════════════════════
async function runT3(browser, since) {
  const ev = (results.handoffs.T3 = {});
  // 3a Master pause switch (owner RPC) → visitor sees Temporarily Closed and cannot order
  const visitor = await newContext(browser, 'T3:visitor', MOBILE);
  const owner = await newContext(browser, 'T3:owner.shop', DESKTOP, { mobile: false });
  try {
    await loginViaUi(owner.page, P.ownerShop.email);
    await owner.page.goto(`${BASE_URL}/workspace?hat=owner`, { waitUntil: 'load' });
    await settle(owner.page, 3000);
    const sw = owner.page.getByTestId('business-availability-switch-btn').first();
    ev.ownerSwitchVisible = await sw.isVisible().catch(() => false);
    let via = 'ui';
    if (ev.ownerSwitchVisible) {
      await sw.click();
      const modal = owner.page.getByTestId('business-availability-modal');
      await modal.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      await shot(owner.page, 't3-owner-availability-modal');
      const opt = modal.getByRole('button', { name: /pause.*1\s*h|1 hour/i }).first();
      if (await opt.isVisible().catch(() => false)) {
        await opt.click();
        await owner.page.waitForTimeout(800);
        const confirm = owner.page.locator('[role="dialog"] button, [role="alertdialog"] button').filter({ hasText: /confirm|pause|apply|save/i }).last();
        if (await confirm.isVisible().catch(() => false)) await confirm.click().catch(() => {});
      } else via = 'rpc';
    } else via = 'rpc';
    await owner.page.waitForTimeout(1500);
    let { data: lst } = await sb.from('listings').select('is_temporarily_closed, temporary_closed_until').eq('id', L.dorcasMart).single();
    if (!lst?.is_temporarily_closed) {
      via = via === 'ui' ? 'ui-failed→rpc' : via;
      ev.pauseRpc = await rpcAs(P.ownerShop.email, 'set_listing_availability_status_c1', { p_listing_id: L.dorcasMart, p_mode: 'pause_1h', p_reason: RUN_TAG });
      ({ data: lst } = await sb.from('listings').select('is_temporarily_closed, temporary_closed_until').eq('id', L.dorcasMart).single());
    }
    ev.pausedDb = lst;
    ev.pauseVia = via;
    await visitor.page.goto(`${BASE_URL}/listing/${L.dorcasMart}`, { waitUntil: 'load' });
    await settle(visitor.page, 2500);
    ev.visitorBanner = await visitor.page.getByTestId('listing-temporarily-closed-banner').isVisible().catch(() => false);
    const add = visitor.page.getByRole('button', { name: /^\s*Add(\s.+\sto cart)?\s*$/ }).first();
    ev.visitorAddEnabled = (await add.isVisible().catch(() => false)) && (await add.isEnabled().catch(() => false));
    await shot(visitor.page, 't3-visitor-paused');
    // Server-side enforcement: try to place order as customer via API while paused
    const { data: sku } = await sb.from('marketplace_products').select('id, price').eq('sku', SKU).maybeSingle();
    ev.serverOrderWhilePaused = await apiAction(P.customer.email, '/api/commerce/shop-orders', { listingId: L.dorcasMart, listing_id: L.dorcasMart, items: [{ productId: sku?.id, product_id: sku?.id, quantity: 1 }], fulfillmentMethod: 'pickup', fulfillment_method: 'pickup', paymentMethod: 'pay_at_counter', payment_method: 'pay_at_counter', policyAccepted: true, notes: RUN_TAG });
    const sneaked = await sb.from('shop_orders').select('id, order_code').eq('customer_id', P.customer.id).eq('listing_id', L.dorcasMart).gte('created_at', since);
    for (const o of sneaked.data || []) { created.shopOrderIds.push(o.id); created.codes.push(o.order_code); }
    ev.ordersCreatedWhilePaused = (sneaked.data || []).length;
    // Staff can also flip? (RPC as staff)
    ev.staffFlip = await rpcAs(P.staffShop.email, 'set_listing_availability_status_c1', { p_listing_id: L.dorcasMart, p_mode: 'open', p_reason: RUN_TAG });
    const { data: after } = await sb.from('listings').select('is_temporarily_closed').eq('id', L.dorcasMart).single();
    ev.reopenedByStaff = after?.is_temporarily_closed === false;
    if (!ev.reopenedByStaff) await rpcAs(P.ownerShop.email, 'set_listing_availability_status_c1', { p_listing_id: L.dorcasMart, p_mode: 'open', p_reason: RUN_TAG });
    await visitor.page.reload({ waitUntil: 'load' });
    await settle(visitor.page, 2000);
    ev.visitorBannerAfterOpen = await visitor.page.getByTestId('listing-temporarily-closed-banner').isVisible().catch(() => false);
    const serverBlocked = ev.ordersCreatedWhilePaused === 0;
    record('T3-PAUSE', 'Master Open/Temporarily-Closed switch (owner + staff)', ev.pausedDb?.is_temporarily_closed && ev.visitorBanner && !ev.visitorAddEnabled && serverBlocked && !ev.visitorBannerAfterOpen ? 'PASS' : 'FAIL',
      `via=${via} db=${JSON.stringify(ev.pausedDb)} banner=${ev.visitorBanner} addEnabled=${ev.visitorAddEnabled} serverOrderWhilePaused=${ev.serverOrderWhilePaused.status}/${JSON.stringify(ev.serverOrderWhilePaused.body).slice(0, 120)} created=${ev.ordersCreatedWhilePaused} staffReopen=${ev.reopenedByStaff}(${ev.staffFlip.error || 'ok'}) bannerAfterOpen=${ev.visitorBannerAfterOpen}`);

    // 3b Deferred media: open editors and select a file; count upload requests
    const uploads = [];
    const onReq = (r) => { if (/\/api\/media\/upload|\/storage\/v1\/object/.test(r.url()) && r.method() !== 'GET') uploads.push(`${r.method()} ${r.url().replace(SUPABASE_URL, '<sb>').replace(BASE_URL, '').slice(0, 120)}`); };
    owner.page.on('request', onReq);
    const png = path.join(OUT_DIR, 'sim-pixel.png');
    fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    ev.deferred = {};
    for (const [tab, label] of [['listings', 'listing editor'], ['shop_kitchen', 'product editor'], ['bulletins', 'bulletin composer']]) {
      try {
        await owner.page.goto(`${BASE_URL}/workspace?hat=owner&tab=${tab}`, { waitUntil: 'load' });
        await settle(owner.page, 2500);
        const byId = { listings: '[data-testid="portfolio-edit-listing-btn"], button:has-text("Edit")', shop_kitchen: '[data-testid="marketplace-add-product-btn"]', bulletins: 'button:has-text("New Bulletin"), button:has-text("Post Bulletin"), button:has-text("Compose")' }[tab];
        const opener = owner.page.locator(byId).first();
        if (await opener.isVisible().catch(() => false)) {
          await opener.click().catch(() => {});
          await owner.page.waitForTimeout(2000);
        }
        const fileInputs = owner.page.locator('input[type="file"]');
        // Wizard editors hide the photo step: walk "Next" up to 6 times until a file input appears.
        for (let i = 0; i < 6 && !(await fileInputs.count()); i++) {
          const nxt = owner.page.locator('[data-testid="listing-editor-next-btn"]').first();
          if (!(await nxt.isVisible().catch(() => false))) break;
          await nxt.click().catch(() => {});
          await owner.page.waitForTimeout(900);
        }
        const n = await fileInputs.count();
        const before = uploads.length;
        if (n) {
          await fileInputs.first().setInputFiles(png).catch(() => {});
          await owner.page.waitForTimeout(3000);
        }
        ev.deferred[label] = { fileInputs: n, uploadsBeforeSubmit: uploads.length - before };
        await owner.page.keyboard.press('Escape');
        await owner.page.waitForTimeout(500);
        const discard = owner.page.locator('[role="dialog"] button, [role="alertdialog"] button').filter({ hasText: /discard|leave|close without/i }).last();
        if (await discard.isVisible().catch(() => false)) await discard.click().catch(() => {});
      } catch (e) {
        ev.deferred[label] = { error: errMsg(e) };
      }
    }
    owner.page.off('request', onReq);
    const eager = Object.values(ev.deferred).filter((d) => d.uploadsBeforeSubmit > 0).length;
    const tested = Object.values(ev.deferred).filter((d) => d.fileInputs > 0).length;
    record('T3-MEDIA', 'Deferred media: 0 uploads before Submit (owner editors)', eager ? 'FAIL' : tested ? 'PASS' : 'WARN', `${JSON.stringify(ev.deferred)} requests=${JSON.stringify(uploads.slice(0, 4))}`);

    // 3c Feature switchboard → public CTAs (read-only observation of current config)
    const { data: fc } = await sb.from('listings').select('id, title, feature_config, booking_enabled').in('id', [L.dorcasMart, L.zionCafe, L.quickPrint, L.elimArena]);
    ev.featureConfigs = (fc || []).map((r) => ({ title: r.title, keys: r.feature_config ? Object.keys(r.feature_config).slice(0, 10) : null, booking_enabled: r.booking_enabled }));
  } catch (e) {
    record('T3-ERR1', 'Track 3 (pause/media) exception', 'FAIL', errMsg(e));
    await rpcAs(P.ownerShop.email, 'set_listing_availability_status_c1', { p_listing_id: L.dorcasMart, p_mode: 'open', p_reason: RUN_TAG }).catch(() => {});
  } finally {
    await Promise.all([visitor.context.close(), owner.context.close()]);
  }

  // 3d Staff two-way consent: owner.shoppro invites customer.lamka on Dorcas
  try {
    const { client: oc } = await personaClient(P.ownerShop.email);
    const { data: inv, error: invErr } = await oc.from('staff_delegations').insert({ listing_id: L.dorcasMart, staff_id: P.customer.id, status: 'active', permissions: { can_manage_orders: true }, vertical_scopes: ['enquiries'], staff_name: 'Sim Customer' }).select('id, status').single();
    ev.invite = inv || { error: invErr?.message };
    if (inv?.id) created.delegationIds.push(inv.id);
    // Can owner force-activate without consent?
    if (inv?.id) {
      const { data: forced, error: fErr } = await oc.from('staff_delegations').update({ status: 'active' }).eq('id', inv.id).select('status').maybeSingle();
      ev.ownerForceActivate = forced?.status || `blocked: ${fErr?.message || 'no row'}`;
      if (forced?.status === 'active') await sb.from('staff_delegations').update({ status: 'pending' }).eq('id', inv.id);
    }
    const ownerNotifSince = new Date().toISOString();
    const pend = await rpcAs(P.customer.email, 'get_my_pending_staff_invites', {});
    ev.pendingForInvitee = Array.isArray(pend.data) ? pend.data.length : pend.error;
    ev.inviteeNotif = (await notifsFor(P.customer.id, since, /staff|team|invite/i)).map((n) => n.title);
    // Invitee UI: pending card + no staff workspace yet
    const c = await newContext(browser, 'T3:invitee', MOBILE);
    try {
      await loginViaUi(c.page, P.customer.email);
      await c.page.goto(`${BASE_URL}/workspace/staff`, { waitUntil: 'load' });
      await settle(c.page, 2500);
      ev.staffWsBeforeAccept = { path: new URL(c.page.url()).pathname, ordersDesk: /Orders Desk|Live Queue|Dorcas/i.test(await bodyText(c.page.locator('main'))) };
      await c.page.goto(`${BASE_URL}/profile`, { waitUntil: 'load' });
      await settle(c.page, 2500);
      ev.pendingCardUi = await c.page.getByTestId('pending-staff-invites').isVisible().catch(() => false);
      if (!ev.pendingCardUi) {
        await c.page.goto(`${BASE_URL}/workspace`, { waitUntil: 'load' });
        await settle(c.page, 2500);
        ev.pendingCardUi = (await c.page.getByTestId('pending-staff-invites').isVisible().catch(() => false)) ? 'on /workspace' : false;
      }
      await shot(c.page, 't3-invitee-pending');
      let acceptVia = 'ui';
      const acc = c.page.getByTestId('pending-staff-invites').getByRole('button', { name: /accept/i }).first();
      if (await acc.isVisible().catch(() => false)) {
        await acc.click();
        await c.page.waitForTimeout(800);
        await c.page.locator('[role="dialog"] button, [role="alertdialog"] button').filter({ hasText: /accept|confirm|join/i }).last().click({ timeout: 3000 }).catch(() => {});
        await c.page.waitForTimeout(2000);
      }
      let { data: st } = await sb.from('staff_delegations').select('status').eq('id', inv?.id).maybeSingle();
      if (st?.status !== 'active' && inv?.id) {
        acceptVia = 'rpc';
        ev.acceptRpc = await rpcAs(P.customer.email, 'respond_staff_invite', { p_delegation_id: inv.id, p_action: 'accept' });
        ({ data: st } = await sb.from('staff_delegations').select('status').eq('id', inv.id).maybeSingle());
      }
      ev.acceptVia = acceptVia;
      ev.statusAfterAccept = st?.status;
      ev.ownerNotifAccept = (await poll(async () => { const n = await notifsFor(P.ownerShop.id, ownerNotifSince, /staff|team|accept|joined/i); return n.length ? n : null; }, { tries: 6 }))?.map((n) => n.title) || [];
      await c.page.goto(`${BASE_URL}/workspace?hat=staff`, { waitUntil: 'load' });
      await settle(c.page, 3000);
      const leave = c.page.getByTestId('staff-leave-business-btn').first();
      ev.leaveBtn = await leave.isVisible().catch(() => false);
      await shot(c.page, 't3-staff-after-accept');
      const leaveSince = new Date().toISOString();
      let leaveVia = 'ui';
      if (ev.leaveBtn) {
        await leave.click();
        await c.page.waitForTimeout(800);
        await c.page.locator('[role="dialog"] button, [role="alertdialog"] button').filter({ hasText: /leave/i }).last().click({ timeout: 4000 }).catch(() => {});
        await c.page.waitForTimeout(2000);
      }
      ({ data: st } = await sb.from('staff_delegations').select('status').eq('id', inv?.id).maybeSingle());
      if (st?.status === 'active' && inv?.id) {
        leaveVia = 'rpc';
        ev.leaveRpc = await rpcAs(P.customer.email, 'leave_staff_assignment', { p_delegation_id: inv.id });
        ({ data: st } = await sb.from('staff_delegations').select('status').eq('id', inv.id).maybeSingle());
      }
      ev.leaveVia = leaveVia;
      ev.statusAfterLeave = st?.status;
      ev.ownerNotifLeave = (await poll(async () => { const n = await notifsFor(P.ownerShop.id, leaveSince, /staff|team|left|leave/i); return n.length ? n : null; }, { tries: 6 }))?.map((n) => n.title) || [];
      await c.page.goto(`${BASE_URL}/workspace/staff`, { waitUntil: 'load' });
      await settle(c.page, 2000);
      ev.staffWsAfterLeave = new URL(c.page.url()).pathname;
    } finally {
      await c.context.close();
    }
    const consentOk = ev.invite?.status === 'pending' && /blocked/.test(ev.ownerForceActivate || '');
    record('T3-STAFF', 'Staff two-way consent: invite → accept → leave', consentOk && ev.statusAfterAccept === 'active' && ev.ownerNotifAccept.length && ev.statusAfterLeave !== 'active' && ev.ownerNotifLeave.length ? 'PASS' : 'FAIL',
      `insertStatus(requested active)=${ev.invite?.status || ev.invite?.error} ownerForceActivate=${ev.ownerForceActivate} pendingRpc=${ev.pendingForInvitee} inviteeNotif=${ev.inviteeNotif.length} staffWsBefore=${JSON.stringify(ev.staffWsBeforeAccept)} pendingCardUi=${ev.pendingCardUi} accept=${ev.acceptVia}→${ev.statusAfterAccept} ownerNotifAccept=${ev.ownerNotifAccept.length} leaveBtn=${ev.leaveBtn} leave=${ev.leaveVia}→${ev.statusAfterLeave} ownerNotifLeave=${ev.ownerNotifLeave.length} staffWsAfterLeave=${ev.staffWsAfterLeave}`);
  } catch (e) {
    record('T3-STAFF', 'Staff two-way consent', 'FAIL', `${JSON.stringify(ev.invite)} EXCEPTION ${errMsg(e)}`);
  }

  // 3e Business claim on an unclaimed listing (temporary flip of Ngaihte → unclaimed, restored at teardown)
  try {
    await flip('listings', L.ngaihteFree, { is_unclaimed: true, claim_status: 'unclaimed' });
    const c = await newContext(browser, 'T3:claimant', MOBILE);
    try {
      await loginViaUi(c.page, P.customer.email);
      await c.page.goto(`${BASE_URL}/listing/${L.ngaihteFree}`, { waitUntil: 'load' });
      await settle(c.page, 2500);
      ev.claimBanner = await c.page.getByTestId('claim-business-banner').isVisible().catch(() => false);
      const open = c.page.getByTestId('open-claim-business-btn').first();
      ev.claimOpen = await open.isVisible().catch(() => false);
      if (ev.claimOpen) {
        await open.click();
        const modal = c.page.getByTestId('claim-business-modal');
        await modal.waitFor({ state: 'visible', timeout: 8000 });
        // fresh-open validation law: no red errors before input
        ev.claimRedOnOpen = await modal.locator('[role="alert"], .text-red-500, .text-red-600, .text-destructive').count();
        const inputs = modal.locator('input:not([type="file"]):not([type="checkbox"]), textarea');
        const n = await inputs.count();
        for (let i = 0; i < n; i++) {
          const inp = inputs.nth(i);
          const ph = `${(await inp.getAttribute('placeholder')) || ''} ${(await inp.getAttribute('name')) || ''} ${(await inp.getAttribute('type')) || ''}`.toLowerCase();
          const val = /phone|tel|mobile/.test(ph) ? '9876543210' : /mail/.test(ph) ? 'customer.lamka@sim.ddoodle.in' : /name/.test(ph) ? 'Sim Claimant' : `${RUN_TAG} I own this store (proof: trade licence)`;
          await inp.fill(val).catch(() => {});
        }
        const boxes = modal.locator('input[type="checkbox"]');
        for (let i = 0; i < (await boxes.count()); i++) await boxes.nth(i).check().catch(() => {});
        await shot(c.page, 't3-claim-modal');
        await c.page.getByTestId('submit-claim-business-btn').click().catch(() => {});
        await c.page.waitForTimeout(800);
        await c.page.locator('[role="dialog"] button, [role="alertdialog"] button').filter({ hasText: /confirm|submit|yes/i }).last().click({ timeout: 3000 }).catch(() => {});
        await c.page.waitForTimeout(2500);
      }
      const claim = await poll(async () => (await sb.from('listing_claim_requests').select('id, status').eq('claimant_id', P.customer.id).eq('listing_id', L.ngaihteFree).gte('created_at', since).maybeSingle()).data, { tries: 6 });
      ev.claim = claim;
      if (claim?.id) created.claimIds.push(claim.id);
    } finally {
      await c.context.close();
    }
    // Moderation queue visibility (superadmin)
    const a = await newContext(browser, 'T3:superadmin', DESKTOP, { mobile: false });
    try {
      await loginSuperadmin(a.page);
      for (const url of ['/admin?tab=moderation', '/admin?tab=claims', '/admin']) {
        await a.page.goto(`${BASE_URL}${url}`, { waitUntil: 'load' });
        await settle(a.page, 2500);
        const claimsTab = a.page.locator('button, a, [role="tab"]').filter({ hasText: /Business Claims|Claims/i }).first();
        if (await claimsTab.isVisible().catch(() => false)) { await claimsTab.click().catch(() => {}); await a.page.waitForTimeout(2000); }
        ev.claimQueuePanel = await a.page.getByTestId('business-claims-queue-panel').isVisible().catch(() => false);
        if (ev.claimQueuePanel) break;
      }
      ev.claimInQueue = await a.page.getByText(/Ngaihte General Stores/).first().isVisible().catch(() => false);
      await shot(a.page, 't3-admin-claims-queue');
    } finally {
      await a.context.close();
    }
    record('T3-CLAIM', '"Own this business? Claim it" → admin claims queue', ev.claimBanner && ev.claim && ev.claimInQueue ? (ev.claimRedOnOpen ? 'WARN' : 'PASS') : 'FAIL',
      `banner=${ev.claimBanner} open=${ev.claimOpen} redOnOpen=${ev.claimRedOnOpen} claimRow=${JSON.stringify(ev.claim)} queuePanel=${ev.claimQueuePanel} inQueue=${ev.claimInQueue}`);
  } catch (e) {
    record('T3-CLAIM', 'Business claim', 'FAIL', `EXCEPTION ${errMsg(e)}`);
  } finally {
    await restoreFlips();
  }
}

// ════════════════════════════════════════════════════════════════════════════
// T4 — shop order + policy gate + OTP + stock parity; deactivation guard (with in-flight order);
//      PND OTP isolation; print privacy; booking → PND bridge; QR poster; passbook/offline/PWA
// ════════════════════════════════════════════════════════════════════════════
async function runT4(browser, since) {
  const ev = (results.handoffs.T4 = {});
  const cust = await newContext(browser, 'T4:customer', MOBILE, { offlineCapable: true });
  const owner = await newContext(browser, 'T4:owner.shop', DESKTOP, { mobile: false });
  const staff = await newContext(browser, 'T4:staff.shop', MOBILE);
  let order = null;
  try {
    await Promise.all([loginViaUi(cust.page, P.customer.email), loginViaUi(owner.page, P.ownerShop.email), loginViaUi(staff.page, P.staffShop.email)]);
    await Promise.all([
      owner.page.goto(`${BASE_URL}/workspace?hat=owner&tab=shop_kitchen`, { waitUntil: 'load' }).then(() => settle(owner.page, 2500)),
      staff.page.goto(`${BASE_URL}/workspace?hat=staff&tab=shop_kitchen`, { waitUntil: 'load' }).then(() => settle(staff.page, 2500)),
    ]);
    ev.ownerBadgeBefore = await headerBadge(owner.page);
    const { data: skuBefore } = await sb.from('marketplace_products').select('id, title, stock_quantity, stock_count').eq('sku', SKU).maybeSingle();
    ev.stockBefore = skuBefore?.stock_quantity;
    const cp = cust.page;
    await cp.evaluate((uid) => { window.localStorage.removeItem(`dd_cart_v1:user:${uid}`); window.localStorage.removeItem('dd_cart_v1:guest'); }, P.customer.id);
    await cp.goto(`${BASE_URL}/listing/${L.dorcasMart}`, { waitUntil: 'load' });
    await cp.getByTestId('shop-storefront-client').waitFor({ state: 'visible', timeout: 90000 });
    const search = cp.getByPlaceholder(/Search items in this store/i).first();
    if (await search.isVisible().catch(() => false)) { await search.fill('Rice'); await cp.waitForTimeout(800); }
    const addBtn = cp.locator('div').filter({ hasText: skuBefore.title }).filter({ has: cp.getByRole('button', { name: /^\s*Add(\s.+\sto cart)?\s*$/ }) }).last().getByRole('button', { name: /^\s*Add(\s.+\sto cart)?\s*$/ }).first();
    await addBtn.click();
    await cp.waitForTimeout(600);
    await cp.getByRole('button', { name: /Checkout|View cart/i }).last().click();
    const sheet = cp.locator('form[role="dialog"], [role="dialog"]').filter({ hasText: /Checkout/ }).last();
    await sheet.waitFor({ state: 'visible', timeout: 15000 });
    await sheet.getByRole('button', { name: /Counter Pickup/ }).first().click().catch(() => {});
    await sheet.getByRole('button', { name: /Pay at Counter/ }).first().click().catch(() => {});
    ev.policyBlock = await sheet.getByTestId('checkout-policy-acceptance').isVisible().catch(() => false);
    ev.nonEscrowBanner = await cp.getByTestId('non-escrow-disclaimer-banner').isVisible().catch(() => false);
    ev.offersPicker = await sheet.getByTestId('available-offers-picker').isVisible().catch(() => false);
    const confirmBtn = sheet.getByRole('button', { name: /Confirm Order|Place Order/ }).last();
    const box = sheet.getByTestId('non-escrow-policy-checkbox').first();
    ev.policyCheckbox = await box.count();
    if (ev.policyCheckbox) {
      ev.confirmDisabledBeforeCheck = await confirmBtn.isDisabled().catch(() => null);
      if (!ev.confirmDisabledBeforeCheck) {
        await confirmBtn.click().catch(() => {});
        await cp.waitForTimeout(1500);
        const o = await sb.from('shop_orders').select('id').eq('customer_id', P.customer.id).gte('created_at', since);
        ev.orderPlacedWithoutPolicy = (o.data || []).length;
      }
      await box.check({ force: true }).catch(() => box.click({ force: true }));
    }
    await shot(cp, 't4-checkout-policy');
    const note = sheet.getByPlaceholder(/Optional note/i);
    if (await note.isVisible().catch(() => false)) await note.fill(`${RUN_TAG} order`, { timeout: 5000 }).catch(() => {});
    const tPlace = Date.now();
    await confirmBtn.click();
    await cp.getByTestId('shop-order-confirmed-card').waitFor({ state: 'visible', timeout: 45000 }).catch(() => {});
    await shot(cp, 't4-order-confirmed');
    order = await poll(async () => (await sb.from('shop_orders').select('id, order_code, order_status').eq('customer_id', P.customer.id).eq('listing_id', L.dorcasMart).gte('created_at', since).order('created_at', { ascending: false }).limit(1).maybeSingle()).data);
    if (!order) throw new Error('shop order not created');
    created.shopOrderIds.push(order.id);
    created.codes.push(order.order_code);
    // Live owner/staff
    const [ownerLive, staffLive] = await Promise.all([
      owner.page.getByText(order.order_code).first().waitFor({ state: 'visible', timeout: 20000 }).then(() => Date.now() - tPlace).catch(() => false),
      staff.page.getByText(order.order_code).first().waitFor({ state: 'visible', timeout: 20000 }).then(() => Date.now() - tPlace).catch(() => false),
    ]);
    ev.ownerLiveMs = ownerLive;
    ev.staffLiveMs = staffLive;
    ev.ownerBadgeAfter = await headerBadge(owner.page);
    ev.ownerNotif = (await notifsFor(P.ownerShop.id, since, new RegExp(order.order_code))).length;
    ev.staffNotif = (await notifsFor(P.staffShop.id, since, new RegExp(order.order_code))).length;
    record('T4-POLICY', 'Checkout policy + non-escrow acceptance gate', ev.policyCheckbox && (ev.confirmDisabledBeforeCheck || ev.orderPlacedWithoutPolicy === 0) ? 'PASS' : 'FAIL',
      `policyBlock=${ev.policyBlock} nonEscrowBanner=${ev.nonEscrowBanner} checkbox=${ev.policyCheckbox} confirmDisabledBeforeCheck=${ev.confirmDisabledBeforeCheck} placedWithoutPolicy=${ev.orderPlacedWithoutPolicy ?? 'n/a'} offersPicker=${ev.offersPicker}`);

    // Deactivation guard while order is in-flight (RPC + UI)
    {
      const r = await rpcAs(P.customer.email, 'request_account_deactivation', { p_reason: `${RUN_TAG} guard probe` });
      ev.deactivationRpc = r.data || r.error;
      const { data: prof } = await sb.from('profiles').select('is_active').eq('id', P.customer.id).single();
      ev.deactivatedAccidentally = prof?.is_active === false;
      if (ev.deactivatedAccidentally) await sb.from('profiles').update({ is_active: true, deactivated_at: null, deactivation_reason: null }).eq('id', P.customer.id);
      await cp.goto(`${BASE_URL}/settings`, { waitUntil: 'load' });
      await settle(cp, 2500);
      ev.deactivateCard = await cp.getByTestId('account-deactivation-card').isVisible().catch(() => false);
      record('T4-DEACT', 'Account deactivation blocked while an order is in flight', r.data?.blocked && !ev.deactivatedAccidentally ? 'PASS' : 'FAIL', `rpc=${JSON.stringify(ev.deactivationRpc).slice(0, 260)} accidentallyDeactivated=${ev.deactivatedAccidentally} settingsCard=${ev.deactivateCard}`);
    }

    // Lifecycle: packing → ready → pickup OTP → completed
    const steps = {};
    steps.packing = await apiAction(P.staffShop.email, `/api/commerce/shop-orders/${order.id}/owner-action`, { action: 'update_status', status: 'packing' });
    steps.ready = await apiAction(P.ownerShop.email, `/api/commerce/shop-orders/${order.id}/owner-action`, { action: 'update_status', status: 'ready_for_pickup' });
    const { client: cc } = await personaClient(P.customer.email);
    const otpRow = await cc.from('vertical_order_customer_otps').select('*').eq('order_id', order.id).maybeSingle();
    const otp = otpRow.data ? (otpRow.data.otp_code || otpRow.data.pickup_otp || otpRow.data.otp || Object.values(otpRow.data).find((v) => typeof v === 'string' && /^\d{4,6}$/.test(v))) : null;
    ev.customerCanReadOwnOtp = !!otp;
    // Wrong OTP then right OTP via owner-action
    steps.wrongOtp = await apiAction(P.ownerShop.email, `/api/commerce/shop-orders/${order.id}/owner-action`, { action: 'verify_otp_handover', otp: '0000', directPaymentConfirmed: true });
    steps.rightOtp = otp ? await apiAction(P.ownerShop.email, `/api/commerce/shop-orders/${order.id}/owner-action`, { action: 'verify_otp_handover', otp, directPaymentConfirmed: true }) : null;
    let { data: fin } = await sb.from('shop_orders').select('order_status').eq('id', order.id).single();
    if (fin?.order_status !== 'completed') {
      steps.complete = await apiAction(P.ownerShop.email, `/api/commerce/shop-orders/${order.id}/owner-action`, { action: 'update_status', status: 'completed', otp, pickup_otp: otp });
      ({ data: fin } = await sb.from('shop_orders').select('order_status').eq('id', order.id).single());
    }
    ev.lifecycle = Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, v ? `${v.status} ${JSON.stringify(v.body).slice(0, 100)}` : null]));
    ev.finalStatus = fin?.order_status;
    const { data: skuAfter } = await sb.from('marketplace_products').select('stock_quantity, stock_count').eq('sku', SKU).maybeSingle();
    ev.stockAfter = skuAfter?.stock_quantity;
    ev.customerNotifs = (await notifsFor(P.customer.id, since, new RegExp(order.order_code))).map((n) => n.title);
    record('T4-SHOP', 'Shop order lifecycle: packing → ready → pickup OTP → completed + stock decrement', ev.finalStatus === 'completed' && ev.stockAfter === ev.stockBefore - 1 && ev.customerNotifs.length >= 2 ? 'PASS' : ev.finalStatus === 'completed' ? 'WARN' : 'FAIL',
      `order=${order.order_code} ownerLive=${ownerLive}ms staffLive=${staffLive}ms ownerBadge ${ev.ownerBadgeBefore}→${ev.ownerBadgeAfter} ownerNotif=${ev.ownerNotif} staffNotif=${ev.staffNotif} custOwnOtp=${ev.customerCanReadOwnOtp} lifecycle=${JSON.stringify(ev.lifecycle)} final=${ev.finalStatus} stock ${ev.stockBefore}→${ev.stockAfter} custNotifs=${ev.customerNotifs.length}`);

    // Post-order rating prompt + Verified Customer review
    await cp.goto(`${BASE_URL}/activity`, { waitUntil: 'load' });
    await settle(cp, 3000);
    ev.ratingPrompt = await cp.getByTestId('activity-pending-rating-prompts').isVisible().catch(() => false);
    const tabs = await cp.locator('[role="tab"], button').filter({ hasText: /Active Now|Past & Closed/i }).allTextContents().catch(() => []);
    ev.passbookTabs = tabs.map((t) => t.trim());
    const past = cp.locator('[role="tab"], button').filter({ hasText: /Past & Closed/i }).first();
    if (await past.isVisible().catch(() => false)) { await past.click(); await cp.waitForTimeout(1500); }
    ev.pastShowsOrder = await cp.getByText(order.order_code).first().isVisible().catch(() => false);
    ev.reorderBtn = await cp.getByRole('button', { name: /reorder|order again|book again/i }).count();
    await shot(cp, 't4-activity-past');
    record('T4-PASSBOOK', '/activity Active Now vs Past & Closed + Reorder + Rate prompt', ev.passbookTabs.length >= 2 && ev.pastShowsOrder ? (ev.reorderBtn && ev.ratingPrompt ? 'PASS' : 'WARN') : 'FAIL', `tabs=${JSON.stringify(ev.passbookTabs)} pastShowsOrder=${ev.pastShowsOrder} reorder=${ev.reorderBtn} ratePrompt=${ev.ratingPrompt}`);

    // Review (verified customer stamp) via UI on listing
    await cp.goto(`${BASE_URL}/listing/${L.dorcasMart}`, { waitUntil: 'load' });
    await settle(cp, 2500);
    await scrollThrough(cp);
    const revSec = cp.getByTestId('listing-review-section');
    ev.reviewForm = await revSec.locator('textarea').count();
    if (ev.reviewForm) {
      const stars = revSec.locator('button[aria-label*="star" i], [role="radio"]');
      if (await stars.count()) await stars.nth(Math.min(4, (await stars.count()) - 1)).click().catch(() => {});
      const nameIn = cp.locator('#review-reviewer-name'); if (await nameIn.isVisible().catch(() => false) && !(await nameIn.inputValue().catch(() => ''))) await nameIn.fill('Sim Customer', { timeout: 5000 }).catch(() => {});
      await cp.getByTestId('review-star-btn-5').click({ timeout: 3000 }).catch(() => {});
      await revSec.locator('textarea').first().fill(`${RUN_TAG} Great rice, fast packing.`, { timeout: 5000 }).catch(() => {});
      await cp.getByTestId('review-submit-btn').click().catch(() => {});
      await cp.waitForTimeout(800);
      await cp.locator('[role="dialog"] button, [role="alertdialog"] button').filter({ hasText: /submit|post|confirm/i }).last().click({ timeout: 3000 }).catch(() => {});
      await cp.waitForTimeout(2500);
    }
    const rev = await poll(async () => (await sb.from('reviews').select('id, is_verified_customer, rating').eq('user_id', P.customer.id).eq('listing_id', L.dorcasMart).gte('created_at', since).maybeSingle()).data, { tries: 6 });
    ev.review = rev;
    if (rev?.id) created.reviewIds.push(rev.id);
    // duplicate review should be rejected
    if (rev?.id) {
      const { client } = await personaClient(P.customer.email);
      const dup = await client.from('reviews').insert({ listing_id: L.dorcasMart, user_id: P.customer.id, rating: 1, comment: `${RUN_TAG} dup` }).select('id').maybeSingle();
      ev.duplicateReview = dup.error ? `blocked: ${dup.error.message.slice(0, 80)}` : 'ALLOWED';
      if (dup.data?.id) created.reviewIds.push(dup.data.id);
      // report review (customer reporting own? use owner reporting)
      const rr = await rpcAs(P.ownerShop.email, 'flag_listing_review', { p_review_id: rev.id, p_reason: `${RUN_TAG} test report` });
      ev.reportReview = rr.error || 'ok';
      const { data: rrRows } = await sb.from('review_reports').select('id').eq('review_id', rev.id);
      for (const x of rrRows || []) created.reviewReportIds.push(x.id);
      ev.reviewReportRows = (rrRows || []).length;
    }
    record('T4-REVIEW', 'Verified Customer review stamp + 1-per-user + Report Review', rev?.is_verified_customer && /blocked/.test(ev.duplicateReview || '') ? 'PASS' : rev ? 'WARN' : 'FAIL',
      `form=${ev.reviewForm} review=${JSON.stringify(rev)} duplicate=${ev.duplicateReview} report=${ev.reportReview} reportRows=${ev.reviewReportRows}`);

    // Owner Review Manager
    await owner.page.goto(`${BASE_URL}/workspace?hat=owner&tab=enquiries`, { waitUntil: 'load' });
    await settle(owner.page, 2500);
    ev.ownerReviewsPanel = await owner.page.getByTestId('owner-reviews-panel').isVisible().catch(() => false);
    if (!ev.ownerReviewsPanel) {
      const t = owner.page.locator('button, [role="tab"], a').filter({ hasText: /Reviews/i }).first();
      if (await t.isVisible().catch(() => false)) { await t.click(); await owner.page.waitForTimeout(2000); }
      ev.ownerReviewsPanel = await owner.page.getByTestId('owner-reviews-panel').isVisible().catch(() => false);
    }
    ev.ownerSeesReview = await owner.page.getByText(/Great rice, fast packing/).first().isVisible().catch(() => false);
    await shot(owner.page, 't4-owner-review-manager');
    record('T4-REVMGR', 'Owner Review Manager shows new review', ev.ownerReviewsPanel && ev.ownerSeesReview ? 'PASS' : 'WARN', `panel=${ev.ownerReviewsPanel} seesReview=${ev.ownerSeesReview}`);

    // Offline passbook + PWA
    await cp.goto(`${BASE_URL}/civic`, { waitUntil: 'load' });
    await settle(cp, 2500);
    await cp.goto(`${BASE_URL}/activity`, { waitUntil: 'load' });
    await settle(cp, 2500);
    ev.swRegistered = await cp.evaluate(async () => ((await navigator.serviceWorker?.getRegistrations?.()) || []).length);
    await cust.context.setOffline(true);
    await cp.waitForTimeout(1500);
    ev.offlineBanner = await cp.getByTestId('offline-status-banner').isVisible().catch(() => false);
    const offlineCivic = await cp.goto(`${BASE_URL}/civic`, { waitUntil: 'domcontentloaded', timeout: 20000 }).then((r) => r?.status() ?? 'sw').catch((e) => `ERR ${errMsg(e).slice(0, 60)}`);
    ev.offlineCivic = offlineCivic;
    ev.offlineCivicHasHelpline = /100|108|112|helpline|police|ambulance/i.test(await cp.locator('body').innerText().catch(() => ''));
    await shot(cp, 't4-offline-civic');
    await cust.context.setOffline(false);
    await cp.goto(`${BASE_URL}/settings`, { waitUntil: 'load' });
    await settle(cp, 2000);
    ev.pwaSettingsCard = await cp.getByTestId('pwa-install-settings-card').isVisible().catch(() => false);
    record('T4-OFFLINE', 'Offline banner + cached /civic helplines + PWA install UI', ev.offlineBanner && ev.offlineCivicHasHelpline && ev.pwaSettingsCard ? 'PASS' : 'WARN',
      `sw=${ev.swRegistered} offlineBanner=${ev.offlineBanner} offline /civic=${ev.offlineCivic} helplines=${ev.offlineCivicHasHelpline} pwaSettingsCard=${ev.pwaSettingsCard}`);
  } catch (e) {
    await shot(cust.page, 't4-error');
    record('T4-ERR', 'Track 4 shop exception', 'FAIL', errMsg(e));
  } finally {
    await cust.context.setOffline(false).catch(() => {});
    await Promise.all([cust.context.close(), owner.context.close(), staff.context.close()]);
  }

  // OTP isolation: driver & mediator cannot read secrets
  try {
    const out = {};
    for (const who of ['driver', 'mediator']) {
      const { client } = await personaClient(P[who].email);
      for (const t of ['delivery_order_secrets', 'vehicle_booking_otps', 'vertical_order_customer_otps', 'bus_ticket_boarding_secrets']) {
        const { data, error } = await client.from(t).select('*').limit(3);
        out[`${who}:${t}`] = error ? `denied(${error.code})` : `${(data || []).length} rows`;
      }
      const { data: dord, error: dErr } = await client.from('delivery_orders').select('*').limit(2);
      out[`${who}:delivery_orders.otpCols`] = dErr ? `denied(${dErr.code})` : Object.keys(dord?.[0] || {}).filter((k) => /otp|secret|pin/i.test(k)).join(',') || 'none';
    }
    results.handoffs.otpIsolation = out;
    const leaks = Object.entries(out).filter(([k, v]) => /rows$/.test(v) && !/^0 rows/.test(v) || (k.endsWith('otpCols') && v !== 'none' && !/denied/.test(v)));
    record('T4-OTP', 'Driver/Mediator cannot read OTP secrets (DB)', leaks.length ? 'FAIL' : 'PASS', JSON.stringify(out));
  } catch (e) {
    record('T4-OTP', 'OTP isolation', 'FAIL', errMsg(e));
  }

  // Booking → PND bridge + QR poster
  const c2 = await newContext(browser, 'T4:pnd-bridge', MOBILE);
  try {
    await c2.page.goto(`${BASE_URL}/listing/${L.dorcasMart}`, { waitUntil: 'load' });
    await settle(c2.page, 2500);
    const pndLink = c2.page.locator('a[href*="mode=pick_n_drop"], a[href*="pick-n-drop"], [data-testid="summary-sheet-pnd-btn"]').first();
    ev.pndFromShop = { visible: await pndLink.isVisible().catch(() => false), href: await pndLink.getAttribute('href').catch(() => null) };
    if (ev.pndFromShop.visible) {
      await pndLink.click().catch(() => {});
      await settle(c2.page, 3000);
      ev.pndFromShop.landed = new URL(c2.page.url()).pathname + new URL(c2.page.url()).search;
      ev.pndFromShop.dropoffEmpty = !(await c2.page.getByTestId('pnd-dropoff-marker').isVisible().catch(() => false));
      await shot(c2.page, 't4-pnd-from-shop');
    }
    const res = await fetch(`${BASE_URL}/pick-n-drop?dropoff_lat=24.33&dropoff_lng=93.69`, { redirect: 'manual' });
    ev.legacyPndRoute = { status: res.status, location: res.headers.get('location') };
    record('T4-PND-BRIDGE', 'Pick N Drop launch from shop (Point B empty) + legacy /pick-n-drop route', ev.pndFromShop.visible ? (ev.pndFromShop.dropoffEmpty ? 'PASS' : 'FAIL') : 'WARN', JSON.stringify(ev));
  } catch (e) {
    record('T4-PND-BRIDGE', 'PND bridge', 'FAIL', errMsg(e));
  } finally {
    await c2.context.close();
  }
  const turf = await newContext(browser, 'T4:owner.turf', DESKTOP, { mobile: false });
  try {
    await loginViaUi(turf.page, P.ownerTurf.email);
    await turf.page.goto(`${BASE_URL}/workspace?hat=owner`, { waitUntil: 'load' });
    await settle(turf.page, 3000);
    let btn = turf.page.getByTestId('open-counter-qr-poster-btn').first();
    if (!(await btn.isVisible().catch(() => false))) {
      for (const tab of ['bookings', 'listings', 'overview', 'settings']) {
        await turf.page.goto(`${BASE_URL}/workspace?hat=owner&tab=${tab}`, { waitUntil: 'load' });
        await settle(turf.page, 2000);
        btn = turf.page.getByTestId('open-counter-qr-poster-btn').first();
        if (await btn.isVisible().catch(() => false)) break;
      }
    }
    ev.qrBtn = await btn.isVisible().catch(() => false);
    if (ev.qrBtn) {
      await btn.click();
      ev.qrModal = await turf.page.getByTestId('counter-qr-poster-modal').waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false);
      ev.qrHasCanvasOrImg = await turf.page.locator('[data-testid="counter-qr-poster-modal"] canvas, [data-testid="counter-qr-poster-modal"] svg, [data-testid="counter-qr-poster-modal"] img').count();
      await shot(turf.page, 't4-qr-poster');
    }
    record('T4-QR', 'Owner "Download / Print Counter QR Poster"', ev.qrBtn && ev.qrModal && ev.qrHasCanvasOrImg ? 'PASS' : 'FAIL', `btn=${ev.qrBtn} modal=${ev.qrModal} visual=${ev.qrHasCanvasOrImg}`);
  } catch (e) {
    record('T4-QR', 'QR poster', 'FAIL', errMsg(e));
  } finally {
    await turf.context.close();
  }

  // Print privacy: non-owner (customer, driver) cannot fetch a print signed URL; bucket private
  try {
    const { data: bucket } = await sb.storage.getBucket('print-documents');
    const { data: anyFile } = await sb.from('print_order_files').select('id, print_order_id, storage_object_key').limit(1).maybeSingle();
    ev.printBucketPublic = bucket?.public;
    if (anyFile) {
      const pub = await fetch(`${SUPABASE_URL}/storage/v1/object/public/print-documents/${anyFile.storage_object_key}`);
      ev.printPublicUrlStatus = pub.status;
      ev.printSignedAsDriver = await apiAction(P.driver.email, `/api/print-orders/${anyFile.print_order_id}/files/${anyFile.id}/signed-url`, null, 'GET').catch((e) => ({ status: errMsg(e) }));
    }
    record('T4-PRINT-PRIV', 'print-documents private; unrelated roles cannot sign print files', ev.printBucketPublic === false && (!anyFile || (ev.printPublicUrlStatus >= 400 && (ev.printSignedAsDriver?.status >= 400))) ? 'PASS' : 'FAIL',
      `bucketPublic=${ev.printBucketPublic} file=${!!anyFile} publicUrl=${ev.printPublicUrlStatus} driverSigned=${ev.printSignedAsDriver?.status} (no hub_manager persona exists → Hub-Manager-403 untestable live)`);
  } catch (e) {
    record('T4-PRINT-PRIV', 'Print privacy', 'FAIL', errMsg(e));
  }
}

// ════════════════════════════════════════════════════════════════════════════
// T5 — Chatbot channels (Enquiries / Visits / Support & Ideas) + badges; issue reports; bell chips
// ════════════════════════════════════════════════════════════════════════════
async function runT5(browser, since) {
  const ev = (results.handoffs.T5 = {});
  const cust = await newContext(browser, 'T5:customer', MOBILE);
  try {
    const cp = cust.page;
    await loginViaUi(cp, P.customer.email);
    ev.botCustomer = await probeChatbot(cp, 'customer');
    record('T5-BOT-CH', 'Chatbot 4 channels for signed-in customer', ev.botCustomer.channels.length >= 4 ? 'PASS' : 'FAIL', `channels=${JSON.stringify(ev.botCustomer.channels)} whatsapp=${ev.botCustomer.whatsappLink ? 'a[href]' : 'none'} windowOpen=${ev.botCustomer.windowOpen}`);

    // ── Enquiry: customer → owner reply → FAB badge → resolve → clear
    await cp.goto(`${BASE_URL}/listing/${L.zionCafe}`, { waitUntil: 'load' });
    await settle(cp, 2500);
    await scrollThrough(cp);
    const formSec = cp.getByTestId('listing-enquiry-form-section');
    ev.enqForm = await formSec.isVisible().catch(() => false);
    if (ev.enqForm) {
      const ta = formSec.locator('textarea').first();
      await ta.fill(`${RUN_TAG} Do you have a table for 4 tonight?`).catch(() => {});
      const inputs = formSec.locator('input:not([type="hidden"])');
      for (let i = 0; i < (await inputs.count()); i++) { const v = await inputs.nth(i).inputValue().catch(() => ''); if (!v) await inputs.nth(i).fill(/phone|tel/i.test((await inputs.nth(i).getAttribute('type')) || '') ? '9876543210' : 'Sim Customer').catch(() => {}); }
      await cp.getByTestId('enquiry-submit-btn').click().catch(() => {});
      await cp.waitForTimeout(800);
      await cp.locator('[role="dialog"] button, [role="alertdialog"] button').filter({ hasText: /send|submit|confirm/i }).last().click({ timeout: 3000 }).catch(() => {});
      await cp.waitForTimeout(2500);
    }
    const enq = await poll(async () => (await sb.from('enquiries').select('id, status, owner_id').eq('sender_id', P.customer.id).eq('listing_id', L.zionCafe).gte('created_at', since).order('created_at', { ascending: false }).limit(1).maybeSingle()).data, { tries: 8 });
    ev.enquiry = enq;
    if (enq?.id) {
      created.enquiryIds.push(enq.id);
      ev.ownerEnqNotif = (await poll(async () => { const n = await notifsFor(P.ownerCafe.id, since, /enquir|message|question/i); return n.length ? n : null; }, { tries: 8 }))?.length || 0;
      const fabBefore = await fabBadge(cp);
      ev.replyRpc = await rpcAs(P.ownerCafe.email, 'reply_to_enquiry', { p_enquiry_id: enq.id, p_reply_text: 'Yes! Table for 4 at 7pm is free.', p_status: 'replied' });
      const badges = await poll(async () => { const r = await rpcAs(P.customer.email, 'get_assistant_channel_badges', {}); return r.data ? r : null; }, { tries: 5 });
      ev.channelBadgesAfterReply = badges?.data;
      const fabLive = await poll(async () => (await fabBadge(cp)) || null, { tries: 12 });
      ev.fabBadge = `${fabBefore}→${fabLive}`;
      await shot(cp, 't5-fab-badge-after-reply');
      // open channel, follow up, resolve
      await cp.getByTestId('assistant-docked-tab').first().click().catch(() => {});
      await cp.getByTestId('assistant-widget-panel').waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      await cp.getByTestId('assistant-channel-tabs').locator('button, [role="tab"]').filter({ hasText: /Enquir/i }).first().click().catch(() => {});
      await cp.waitForTimeout(2500);
      ev.enqChannelShowsReply = await cp.getByText(/Table for 4 at 7pm/).first().isVisible().catch(() => false);
      ev.continueWhatsApp = await cp.getByTestId('assistant-enquiries-channel').locator('a[href*="wa.me"], a[href*="whatsapp"]').count();
      await shot(cp, 't5-enquiries-channel');
      const followup = await rpcAs(P.customer.email, 'append_enquiry_reply', { p_enquiry_id: enq.id, p_message: `${RUN_TAG} Great, see you then`, p_mark_resolved: true });
      ev.followupResolve = followup.error || 'ok';
      await cp.waitForTimeout(1500);
      await cp.getByTestId('assistant-widget-close-btn').click().catch(() => cp.keyboard.press('Escape'));
      const fabAfter = await poll(async () => ((await fabBadge(cp)) ? null : 'cleared'), { tries: 8 });
      ev.fabAfterResolve = fabAfter || (await fabBadge(cp));
      const { data: enqFinal } = await sb.from('enquiries').select('status, resolved_at, customer_last_read_at').eq('id', enq.id).single();
      ev.enquiryFinal = enqFinal;
    }
    record('T5-ENQ', 'Enquiry: customer → owner alert → reply → FAB badge → follow-up/resolve → badge clears', enq && ev.ownerEnqNotif && /null→/.test(ev.fabBadge || '') && !/→null$/.test(ev.fabBadge || '') && ev.enqChannelShowsReply && ev.fabAfterResolve === 'cleared' ? 'PASS' : enq ? 'FAIL' : 'FAIL',
      `form=${ev.enqForm} enquiry=${JSON.stringify(ev.enquiry)} ownerNotif=${ev.ownerEnqNotif} reply=${ev.replyRpc?.error || 'ok'} badgesRpc=${JSON.stringify(ev.channelBadgesAfterReply)} fab=${ev.fabBadge} channelShowsReply=${ev.enqChannelShowsReply} whatsapp=${ev.continueWhatsApp} resolve=${ev.followupResolve} fabAfterResolve=${ev.fabAfterResolve} final=${JSON.stringify(ev.enquiryFinal)}`);

    // ── Visit: customer requests → owner proposes time → buyer badge → accept → phone unlock
    await cp.goto(`${BASE_URL}/listing/${L.bibleHill}`, { waitUntil: 'load' });
    await settle(cp, 2500);
    const visitBtn = cp.getByTestId('universal-action-visit').first();
    ev.visitBtn = await visitBtn.isVisible().catch(() => false);
    if (ev.visitBtn) {
      await visitBtn.click();
      await cp.waitForTimeout(1500);
      const dlg = cp.locator('[role="dialog"]').last();
      const date = dlg.locator('input[type="date"]').first();
      if (await date.isVisible().catch(() => false)) await date.fill(new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)).catch(() => {});
      const slot = dlg.getByRole('button', { name: /morning|afternoon|evening|am|pm/i }).first();
      if (await slot.isVisible().catch(() => false)) await slot.click().catch(() => {});
      const inputs = dlg.locator('input[type="text"], input[type="tel"], textarea');
      for (let i = 0; i < (await inputs.count()); i++) { const v = await inputs.nth(i).inputValue().catch(() => ''); if (!v) await inputs.nth(i).fill(/tel/.test((await inputs.nth(i).getAttribute('type')) || '') ? '9876543210' : `${RUN_TAG} visit`).catch(() => {}); }
      await shot(cp, 't5-visit-request');
      await dlg.getByRole('button', { name: /request|send|submit|book/i }).last().click().catch(() => {});
      await cp.waitForTimeout(800);
      await cp.locator('[role="dialog"] button, [role="alertdialog"] button').filter({ hasText: /confirm|send|yes/i }).last().click({ timeout: 3000 }).catch(() => {});
      await cp.waitForTimeout(2500);
    }
    let visit = await poll(async () => (await sb.from('property_visit_requests').select('id, status, contact_revealed').eq('requester_id', P.customer.id).eq('listing_id', L.bibleHill).gte('created_at', since).maybeSingle()).data, { tries: 6 });
    ev.visitVia = 'ui';
    if (!visit) {
      ev.visitVia = 'api';
      ev.visitApi = await apiAction(P.customer.email, '/api/real-estate/visit-requests', { listingId: L.bibleHill, listing_id: L.bibleHill, preferredDate: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10), preferred_date: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10), preferredSlot: 'morning', preferred_slot: 'morning', name: 'Sim Customer', phone: '9876543210', message: `${RUN_TAG} visit` });
      visit = await poll(async () => (await sb.from('property_visit_requests').select('id, status, contact_revealed').eq('requester_id', P.customer.id).eq('listing_id', L.bibleHill).gte('created_at', since).maybeSingle()).data, { tries: 5 });
    }
    ev.visit = visit;
    if (visit?.id) {
      created.visitIds.push(visit.id);
      ev.ownerVisitNotif = (await poll(async () => { const n = await notifsFor(P.agentRE.id, since, /visit/i); return n.length ? n : null; }, { tries: 6 }))?.length || 0;
      const fabBefore = await fabBadge(cp);
      ev.propose = await rpcAs(P.agentRE.email, 'owner_respond_property_visit', { p_visit_id: visit.id, p_action: 'propose_time', p_proposed_visit_at: new Date(Date.now() + 3 * 86400000).toISOString(), p_note: `${RUN_TAG} how about Thursday?` });
      const fabLive = await poll(async () => (await fabBadge(cp)) || null, { tries: 12 });
      ev.visitFab = `${fabBefore}→${fabLive}`;
      await cp.getByTestId('assistant-docked-tab').first().click().catch(() => {});
      await cp.getByTestId('assistant-widget-panel').waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      await cp.getByTestId('assistant-channel-tabs').locator('button, [role="tab"]').filter({ hasText: /Visit/i }).first().click().catch(() => {});
      await cp.waitForTimeout(2500);
      ev.newTimeProposedUi = await cp.getByText(/New Time Proposed|proposed/i).first().isVisible().catch(() => false);
      const acc = cp.getByTestId('assistant-visits-channel').getByRole('button', { name: /accept/i }).first();
      ev.acceptVia = 'ui';
      if (await acc.isVisible().catch(() => false)) { await acc.click(); await cp.waitForTimeout(2500); }
      let { data: vv } = await sb.from('property_visit_requests').select('status, contact_revealed').eq('id', visit.id).single();
      if (!['accepted', 'rescheduled'].includes(vv?.status)) {
        ev.acceptVia = 'rpc';
        ev.acceptRpc = await rpcAs(P.customer.email, 'buyer_respond_property_visit', { p_visit_id: visit.id, p_action: 'accept_proposed' });
        ({ data: vv } = await sb.from('property_visit_requests').select('status, contact_revealed').eq('id', visit.id).single());
      }
      ev.visitFinal = vv;
      ev.phoneUnlockedUi = await cp.locator('[data-testid="assistant-visits-channel"] a[href^="tel:"]').count();
      await shot(cp, 't5-visits-channel-after-accept');
      await cp.getByTestId('assistant-widget-close-btn').click().catch(() => cp.keyboard.press('Escape'));
      ev.visitFabAfter = (await poll(async () => ((await fabBadge(cp)) ? null : 'cleared'), { tries: 8 })) || (await fabBadge(cp));
    }
    record('T5-VISIT', 'Visit: request → owner "Suggest Another Time" → buyer badge → Accept → phone unlock → badge clears',
      visit && ev.visitFinal?.contact_revealed && ev.newTimeProposedUi && ev.visitFabAfter === 'cleared' && !/→null$/.test(ev.visitFab || '') ? 'PASS' : 'FAIL',
      `via=${ev.visitVia} visit=${JSON.stringify(ev.visit)} api=${ev.visitApi ? ev.visitApi.status + ' ' + JSON.stringify(ev.visitApi.body).slice(0, 100) : '-'} ownerNotif=${ev.ownerVisitNotif} propose=${ev.propose?.error || 'ok'} fab=${ev.visitFab} newTimeUi=${ev.newTimeProposedUi} accept=${ev.acceptVia}${ev.acceptRpc?.error ? ' ' + ev.acceptRpc.error : ''} final=${JSON.stringify(ev.visitFinal)} telLink=${ev.phoneUnlockedUi} fabAfter=${ev.visitFabAfter}`);

    // ── Support & Ideas
    ev.support = {};
    for (const mode of ['support', 'suggestion']) {
      await cp.goto(`${BASE_URL}/explore`, { waitUntil: 'load' });
      await settle(cp, 2000);
      await cp.getByTestId('assistant-docked-tab').first().click().catch(() => {});
      await cp.getByTestId('assistant-widget-panel').waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      await cp.getByTestId('assistant-channel-tabs').locator('button, [role="tab"]').filter({ hasText: /Support|Ideas/i }).first().click().catch(() => {});
      await cp.waitForTimeout(1200);
      await cp.getByTestId(mode === 'support' ? 'assistant-support-mode-btn' : 'assistant-suggestion-mode-btn').click().catch(() => {});
      const ctxToggle = await cp.getByTestId('assistant-support-context-toggle').isVisible().catch(() => false);
      const ch = cp.getByTestId('assistant-support-channel');
      const ta = ch.locator('textarea').first();
      await ta.fill(`${RUN_TAG} ${mode === 'support' ? 'Map pins overlap on Explore' : 'Please add dark map toggle'}`).catch(() => {});
      const inputs = ch.locator('input[type="text"], input[type="email"]');
      for (let i = 0; i < (await inputs.count()); i++) { const v = await inputs.nth(i).inputValue().catch(() => ''); if (!v) await inputs.nth(i).fill(/mail/.test((await inputs.nth(i).getAttribute('type')) || '') ? 'customer.lamka@sim.ddoodle.in' : 'Sim Customer').catch(() => {}); }
      await cp.getByTestId('assistant-support-submit-btn').click().catch(() => {});
      await cp.waitForTimeout(3000);
      const ticketUi = await bodyText(cp.getByTestId('assistant-support-ticket-created'));
      ev.support[mode] = { ctxToggle, ticketUi: ticketUi.slice(0, 80) };
      await shot(cp, `t5-support-${mode}`);
      await cp.getByTestId('assistant-widget-close-btn').click().catch(() => cp.keyboard.press('Escape'));
    }
    const { data: tickets } = await sb.from('contact_messages').select('id, ticket_code, submission_type, page_path, status').eq('user_id', P.customer.id).gte('created_at', since);
    for (const t of tickets || []) created.contactIds.push(t.id);
    ev.support.rows = tickets;
    const sup = (tickets || []).find((t) => /^SUP-/.test(t.ticket_code || ''));
    const idea = (tickets || []).find((t) => /^IDEA-/.test(t.ticket_code || ''));
    if (sup) {
      // admin reply (service, simulating admin queue action) → customer badge
      await sb.from('contact_messages').update({ admin_reply: 'Thanks — fixed in next release.', admin_replied_at: new Date().toISOString(), status: 'resolved' }).eq('id', sup.id);
      const fab = await poll(async () => (await fabBadge(cp)) || null, { tries: 12 });
      ev.support.fabAfterAdminReply = fab;
      const r = await rpcAs(P.customer.email, 'mark_contact_message_read', { p_message_id: sup.id });
      ev.support.markRead = r.error || 'ok';
      const cleared = await poll(async () => ((await fabBadge(cp)) ? null : 'cleared'), { tries: 10 });
      ev.support.fabAfterRead = cleared || (await fabBadge(cp));
    }
    // admin queue separation
    const a = await newContext(browser, 'T5:superadmin', DESKTOP, { mobile: false });
    try {
      await loginSuperadmin(a.page);
      const txt = async () => bodyText(a.page.locator('main'));
      for (const url of ['/admin?tab=support', '/admin?tab=inbox', '/admin']) {
        await a.page.goto(`${BASE_URL}${url}`, { waitUntil: 'load' });
        await settle(a.page, 2500);
        const t = a.page.locator('button, a, [role="tab"]').filter({ hasText: /Support|Inbox|Ideas/i }).first();
        if (await t.isVisible().catch(() => false)) { await t.click().catch(() => {}); await a.page.waitForTimeout(2000); }
        if (sup && (await txt()).includes(sup.ticket_code)) break;
      }
      const body = await txt();
      ev.support.adminSeesSup = sup ? body.includes(sup.ticket_code) : false;
      ev.support.adminSeesIdea = idea ? body.includes(idea.ticket_code) : false;
      ev.support.adminSeparated = /Suggestion|Ideas/i.test(body) && /Problem|Support/i.test(body);
      await shot(a.page, 't5-admin-support-queue');
      // Admin bell chips for comparison & Executive overview sanity
      results.admin.superadminLanded = new URL(a.page.url()).pathname;
    } finally {
      await a.context.close();
    }
    record('T5-SUPPORT', 'Support & Ideas: SUP-/IDEA- tickets → admin queue → reply → customer badge clears',
      sup && idea && ev.support.adminSeesSup && ev.support.fabAfterAdminReply && ev.support.fabAfterRead === 'cleared' ? 'PASS' : sup || idea ? 'FAIL' : 'FAIL',
      `rows=${JSON.stringify((tickets || []).map((t) => [t.ticket_code, t.submission_type, t.page_path]))} ui=${JSON.stringify([ev.support.support, ev.support.suggestion])} adminSees SUP=${ev.support.adminSeesSup} IDEA=${ev.support.adminSeesIdea} separated=${ev.support.adminSeparated} fabAfterReply=${ev.support.fabAfterAdminReply} markRead=${ev.support.markRead} fabAfterRead=${ev.support.fabAfterRead}`);

    // ── 4-reason listing issue report → resolve → submitter bell
    await cp.goto(`${BASE_URL}/listing/${L.elimArena}`, { waitUntil: 'load' });
    await settle(cp, 2500);
    const rep = cp.getByTestId('listing-hero-report-issue-btn').first();
    ev.reportBtn = await rep.isVisible().catch(() => false);
    if (ev.reportBtn) {
      await rep.click();
      await cp.waitForTimeout(1200);
      const dlg = cp.locator('[role="dialog"]').last();
      ev.reportReasons = (await dlg.locator('button, label, [role="radio"]').allTextContents()).map((s) => s.trim()).filter((s) => s && s.length < 60).slice(0, 10);
      await dlg.locator('[role="radio"], input[type="radio"], button').filter({ hasText: /closed|wrong|incorrect|phone|location/i }).first().click().catch(() => {});
      await dlg.locator('textarea').first().fill(`${RUN_TAG} phone number wrong`).catch(() => {});
      await shot(cp, 't5-report-issue');
      await dlg.getByRole('button', { name: /submit|send|report/i }).last().click().catch(() => {});
      await cp.waitForTimeout(800);
      await cp.locator('[role="dialog"] button, [role="alertdialog"] button').filter({ hasText: /confirm|submit|yes/i }).last().click({ timeout: 3000 }).catch(() => {});
      await cp.waitForTimeout(2000);
    }
    let issue = await poll(async () => (await sb.from('listing_issue_reports').select('id, reason, status').eq('reporter_id', P.customer.id).eq('listing_id', L.elimArena).gte('created_at', since).maybeSingle()).data, { tries: 6 });
    if (!issue) {
      ev.issueViaRpc = await rpcAs(P.customer.email, 'submit_listing_issue_report_i4', { p_listing_id: L.elimArena, p_reason: 'wrong_phone', p_note: `${RUN_TAG} rpc` });
      issue = (await sb.from('listing_issue_reports').select('id, reason, status').eq('reporter_id', P.customer.id).eq('listing_id', L.elimArena).gte('created_at', since).maybeSingle()).data;
    }
    ev.issue = issue;
    if (issue?.id) {
      created.issueIds.push(issue.id);
      const resolveSince = new Date().toISOString();
      // superadmin resolves via RPC using the superadmin session (magic link)
      const { data: link } = await sb.auth.admin.generateLink({ type: 'magiclink', email: SUPERADMIN_EMAIL });
      const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
      await anon.auth.verifyOtp({ type: 'magiclink', token_hash: link.properties.hashed_token });
      const rr = await anon.rpc('resolve_listing_issue_report_i4', { p_report_id: issue.id, p_status: 'resolved', p_reviewer_note: `${RUN_TAG} fixed phone` });
      ev.resolve = rr.error ? rr.error.message : 'ok';
      ev.resolutionNotif = (await poll(async () => { const n = await notifsFor(P.customer.id, resolveSince, /report|issue|resolved|fixed/i); return n.length ? n : null; }, { tries: 8 }))?.map((n) => n.title) || [];
    }
    record('T5-ISSUE', '4-reason "Report an Issue" → admin resolves → submitter bell notification', issue && ev.resolutionNotif?.length ? 'PASS' : 'FAIL',
      `btn=${ev.reportBtn} reasons=${JSON.stringify(ev.reportReasons)} issue=${JSON.stringify(issue)} viaRpc=${ev.issueViaRpc ? ev.issueViaRpc.error || 'ok' : 'no'} resolve=${ev.resolve} notif=${JSON.stringify(ev.resolutionNotif)}`);

    // ── Bell drawer chips for regular customer + badge cap/hide
    await cp.goto(`${BASE_URL}/activity`, { waitUntil: 'load' });
    await settle(cp, 2000);
    const bell = cp.locator('[data-testid="header-activity-btn"], button[aria-label*="otification"]').first();
    if (await bell.isVisible().catch(() => false)) {
      await bell.click();
      const dd = cp.getByTestId('header-notification-dropdown');
      await dd.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      const t = await bodyText(dd);
      ev.bellChips = (await dd.locator('button').allTextContents()).map((s) => s.trim()).filter(Boolean).slice(0, 20);
      ev.partnerChipsLeak = /moderation|kyc|billing|trial|team|staff/i.test(ev.bellChips.join(' '));
      await shot(cp, 't5-bell-drawer-customer');
      ev.markAll = await cp.getByTestId('notification-mark-all-read-btn').isVisible().catch(() => false);
      if (ev.markAll) {
        // do not actually mark persona notifications read (would mutate baseline) — just check presence
      }
      void t;
    }
    ev.badgeTexts = await cp.evaluate(() => Array.from(document.querySelectorAll('[data-testid$="badge"]')).filter((e) => e.getBoundingClientRect().width > 0).map((e) => `${e.getAttribute('data-testid')}=${e.textContent.trim()}`).slice(0, 20));
    const zeroBadges = ev.badgeTexts.filter((b) => /=0$/.test(b));
    const overCap = ev.badgeTexts.filter((b) => { const n = parseInt(b.split('=')[1], 10); return n > 99; });
    record('T5-BELL', 'Bell drawer has no partner/admin chips for customers; badges hidden at 0 & capped at 99+', !ev.partnerChipsLeak && !zeroBadges.length && !overCap.length ? 'PASS' : 'FAIL', `chips=${JSON.stringify(ev.bellChips)} badges=${JSON.stringify(ev.badgeTexts)}`);
  } catch (e) {
    await shot(cust.page, 't5-error');
    record('T5-ERR', 'Track 5 exception', 'FAIL', errMsg(e));
  } finally {
    await cust.context.close();
  }
}

// ════════════════════════════════════════════════════════════════════════════
// Track 1 — Superadmin + onboarding + referrals (read-only UI walk)
// ════════════════════════════════════════════════════════════════════════════
async function runAdmin(browser) {
  const a = await newContext(browser, 'T1:superadmin', DESKTOP, { mobile: false });
  const ev = results.admin;
  try {
    await loginSuperadmin(a.page);
    ev.landed = new URL(a.page.url()).pathname;
    const navItems = await a.page.locator('nav button, nav a, aside button, aside a, [role="tab"]').allTextContents();
    ev.navItems = [...new Set(navItems.map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s && s.length < 40))];
    const wanted = ['Overview', 'Brand', 'Homepage', 'Explore', 'Localities', 'Categories', 'Plans', 'Subscribers', 'Treasury', 'Escrow', 'Referrals', 'Moderation', 'Reports', 'Claims', 'Support'];
    ev.sectionsFound = wanted.filter((w) => ev.navItems.some((n) => n.toLowerCase().includes(w.toLowerCase())));
    ev.sectionsMissing = wanted.filter((w) => !ev.sectionsFound.includes(w));
    // Walk each nav item and capture errors
    const walk = [];
    for (const label of ev.navItems.slice(0, 40)) {
      const errB = results.pageErrors.length + results.consoleErrors.length;
      const netB = results.networkErrors.length;
      try {
        await a.page.locator('nav button, nav a, aside button, aside a, [role="tab"]').filter({ hasText: label }).first().click({ timeout: 5000 });
        await settle(a.page, 1200);
        const m = await measurePage(a.page);
        walk.push({ label, errs: results.pageErrors.length + results.consoleErrors.length - errB, net: results.networkErrors.length - netB, spinners: m.spinners, errorBoundary: m.errorBoundary, h1: m.h1 });
        if (m.errorBoundary) await shot(a.page, `t1-admin-${label.replace(/\W+/g, '_')}`);
      } catch (e) {
        walk.push({ label, error: errMsg(e).slice(0, 80) });
      }
    }
    ev.walk = walk;
    const bad = walk.filter((w) => w.errs || w.net || w.errorBoundary || w.error);
    record('T1-ADMIN', 'Superadmin console sections render without errors', bad.length ? 'WARN' : 'PASS', `landed=${ev.landed} sections=${ev.sectionsFound.length}/${wanted.length} missing=${JSON.stringify(ev.sectionsMissing)} problemTabs=${JSON.stringify(bad.slice(0, 10))}`);
    // Referral mode toggle presence
    ev.referralToggle = (await a.page.getByTestId('referral-mode-manual-btn').count()) + (await a.page.getByTestId('superadmin-referral-reward-mode').count());
    // Plan enforcement: single default free plan
    const { data: plans } = await sb.from('subscription_plans').select('id, slug, is_default_free').eq('is_default_free', true);
    ev.defaultFreePlans = plans?.length ?? 'n/a';
    record('T1-PLANS', 'Single immutable is_default_free plan', ev.defaultFreePlans === 1 ? 'PASS' : 'FAIL', `defaultFree=${ev.defaultFreePlans} ${JSON.stringify(plans)}`);
  } catch (e) {
    record('T1-ADMIN', 'Superadmin console', 'FAIL', errMsg(e));
  } finally {
    await a.context.close();
  }
  // Onboarding tracks as owner.cafe (owner hat) — driver track visible?
  const o = await newContext(browser, 'T1:onboarding-owner', MOBILE);
  try {
    await loginViaUi(o.page, P.ownerCafe.email);
    await o.page.goto(`${BASE_URL}/onboarding`, { waitUntil: 'load' });
    await settle(o.page, 2500);
    const t = await bodyText(o.page.locator('main'));
    ev.onboarding = { business: /business/i.test(t), driver: /driver/i.test(t), advertiser: /advertis/i.test(t), path: new URL(o.page.url()).pathname };
    await shot(o.page, 't1-onboarding-owner');
    await o.page.goto(`${BASE_URL}/profile`, { waitUntil: 'load' });
    await settle(o.page, 2500);
    ev.referralTracker = await o.page.getByTestId('referral-milestone-tracker').isVisible().catch(() => false);
    ev.referralCard = await o.page.getByTestId('profile-referral-card').isVisible().catch(() => false);
    const r = await rpcAs(P.ownerCafe.email, 'get_my_referral_milestones', {});
    ev.referralRpc = r.error || 'ok';
    record('T1-ONBOARD', 'Onboarding 3 tracks visible to an owner (stackable driver hat) + referral milestones', ev.onboarding.business && ev.onboarding.driver && ev.onboarding.advertiser ? 'PASS' : 'FAIL',
      `${JSON.stringify(ev.onboarding)} referralCard=${ev.referralCard} tracker=${ev.referralTracker} rpc=${ev.referralRpc}`);
  } catch (e) {
    record('T1-ONBOARD', 'Onboarding', 'FAIL', errMsg(e));
  } finally {
    await o.context.close();
  }
}

// ════════════════════════════════════════════════════════════════════════════
// Teardown
// ════════════════════════════════════════════════════════════════════════════
async function teardown(runStartedAt) {
  const out = results.teardown;
  if (process.env.KEEP_SIM_DATA === 'true') return out.push('KEEP_SIM_DATA=true — teardown skipped');
  const log = (l) => { out.push(l); console.log(`teardown ${l}`); };
  const del = async (label, q) => { const { data, error } = await q.select('id'); log(error ? `${label}: FAILED ${error.message}` : `${label}: deleted ${(data || []).length}`); };
  const cid = P.customer.id;
  await restoreFlips();
  // Ensure Dorcas open
  await sb.from('listings').update({ is_temporarily_closed: results.baseline.listings?.[L.dorcasMart]?.is_temporarily_closed ?? false, temporary_closed_until: results.baseline.listings?.[L.dorcasMart]?.temporary_closed_until ?? null }).eq('id', L.dorcasMart);
  const { data: shop } = await sb.from('shop_orders').select('id, order_code, payment_intent_id, linked_delivery_order_id').eq('customer_id', cid).gte('created_at', runStartedAt);
  const orderIds = [...new Set([...(shop || []).map((o) => o.id), ...created.shopOrderIds])];
  const codes = [...new Set([...created.codes, ...(shop || []).map((o) => o.order_code)])];
  if (orderIds.length) {
    const { data, error } = await sb.from('vertical_order_customer_otps').delete().in('order_id', orderIds).select('order_id');
    log(error ? `vertical_order_customer_otps: FAILED ${error.message}` : `vertical_order_customer_otps: deleted ${(data || []).length}`);
    await del('merchant_settlements (shop)', sb.from('merchant_settlements').delete().in('shop_order_id', orderIds));
    await del('pos/shop order events', sb.from('shop_order_events').delete().in('shop_order_id', orderIds)).catch(() => {});
    await del('shop_orders', sb.from('shop_orders').delete().in('id', orderIds));
  }
  const intents = (shop || []).map((o) => o.payment_intent_id).filter(Boolean);
  if (intents.length) await del('payment_intents', sb.from('payment_intents').delete().in('id', intents));
  await del('payment_intents (customer, run)', sb.from('payment_intents').delete().eq('user_id', cid).gte('created_at', runStartedAt));
  await del('review_reports', sb.from('review_reports').delete().gte('created_at', runStartedAt).in('review_id', created.reviewIds.length ? created.reviewIds : ['00000000-0000-0000-0000-000000000000']));
  await del('reviews', sb.from('reviews').delete().eq('user_id', cid).gte('created_at', runStartedAt));
  await del('enquiries', sb.from('enquiries').delete().eq('sender_id', cid).gte('created_at', runStartedAt));
  await del('property_visit_requests', sb.from('property_visit_requests').delete().eq('requester_id', cid).gte('created_at', runStartedAt));
  await del('contact_messages', sb.from('contact_messages').delete().eq('user_id', cid).gte('created_at', runStartedAt));
  await del('listing_issue_reports', sb.from('listing_issue_reports').delete().eq('reporter_id', cid).gte('created_at', runStartedAt));
  await del('listing_claim_requests', sb.from('listing_claim_requests').delete().eq('claimant_id', cid).gte('created_at', runStartedAt));
  await del('staff_delegations', sb.from('staff_delegations').delete().eq('staff_id', cid).gte('granted_at', runStartedAt));
  if (created.delegationIds.length) await del('staff_delegations (tracked)', sb.from('staff_delegations').delete().in('id', created.delegationIds));
  await del('user_follows', sb.from('user_follows').delete().eq('follower_id', cid).gte('created_at', runStartedAt));
  await del('user_saved_items', sb.from('user_saved_items').delete().eq('user_id', cid).gte('created_at', runStartedAt));
  if (created.bulletinIds.length) await del('bulletins', sb.from('bulletins').delete().in('id', created.bulletinIds));
  await del('bulletins (owner, run)', sb.from('bulletins').delete().eq('author_id', P.ownerShop.id).gte('created_at', runStartedAt));
  // media_assets staged during deferred-media probe
  await del('media_assets (run)', sb.from('media_assets').delete().gte('created_at', runStartedAt).in('uploaded_by', PERSONA_IDS)).catch(() => {});
  // All notifications + activity rows created for personas during the run (trigger-generated)
  for (const uid of PERSONA_IDS) {
    await del(`notifications (${uid.slice(0, 8)})`, sb.from('notifications').delete().eq('user_id', uid).gte('created_at', runStartedAt));
    await del(`activity_logs (${uid.slice(0, 8)})`, sb.from('activity_logs').delete().eq('user_id', uid).gte('created_at', runStartedAt));
  }
  void codes;
  // Restore SKU stock + listing counters + profiles
  const base = results.baseline;
  if (base.skuStock?.id) {
    const { error } = await sb.from('marketplace_products').update({ stock_quantity: base.skuStock.stock_quantity, stock_count: base.skuStock.stock_count }).eq('id', base.skuStock.id);
    log(error ? `${SKU} restore FAILED ${error.message}` : `${SKU} stock restored to ${base.skuStock.stock_quantity}/${base.skuStock.stock_count}`);
  }
  for (const [id, l] of Object.entries(base.listings || {})) {
    const { error } = await sb.from('listings').update({ is_temporarily_closed: l.is_temporarily_closed, temporary_closed_until: l.temporary_closed_until, is_unclaimed: l.is_unclaimed, claim_status: l.claim_status, owner_id: l.owner_id, follows_count: l.follows_count, rating: l.rating, review_count: l.review_count }).eq('id', id);
    if (error) log(`listing ${id.slice(0, 8)} restore FAILED ${error.message}`);
  }
  for (const [id, p] of Object.entries(base.profiles || {})) {
    const { error } = await sb.from('profiles').update({ is_active: p.is_active }).eq('id', id);
    if (error) log(`profile ${id.slice(0, 8)} restore FAILED ${error.message}`);
  }
  log('listing counters / profiles restored to baseline');
}

function compareSnapshots(a, b) {
  const diffs = [];
  for (const [t] of BASELINE_TABLES) for (const id of Object.keys(a[t] || {})) if (a[t][id] !== b[t]?.[id]) diffs.push(`${t}[${id.slice(0, 8)}] ${a[t][id]} → ${b[t]?.[id]}`);
  if (a.skuStock && b.skuStock && (a.skuStock.stock_quantity !== b.skuStock.stock_quantity || a.skuStock.stock_count !== b.skuStock.stock_count)) diffs.push(`sku stock ${a.skuStock.stock_quantity}/${a.skuStock.stock_count} → ${b.skuStock.stock_quantity}/${b.skuStock.stock_count}`);
  for (const id of Object.keys(a.listings || {})) if (JSON.stringify(a.listings[id]) !== JSON.stringify(b.listings?.[id])) diffs.push(`listing ${id.slice(0, 8)} ${JSON.stringify(a.listings[id])} → ${JSON.stringify(b.listings?.[id])}`);
  for (const id of Object.keys(a.profiles || {})) if (JSON.stringify(a.profiles[id]) !== JSON.stringify(b.profiles?.[id])) diffs.push(`profile ${id.slice(0, 8)} changed`);
  if (a.printOrderFilesTotal !== b.printOrderFilesTotal) diffs.push(`print_order_files total ${a.printOrderFilesTotal} → ${b.printOrderFilesTotal}`);
  if (a.mediaAssetsTotal !== b.mediaAssetsTotal) diffs.push(`media_assets total ${a.mediaAssetsTotal} → ${b.mediaAssetsTotal}`);
  return diffs;
}

// ─── Main ───────────────────────────────────────────────────────────────────
async function main() {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const ping = await fetch(`${BASE_URL}/`).then((r) => r.status).catch(() => 0);
  if (!ping) {
    console.error(`ERROR: server not reachable at ${BASE_URL}`);
    process.exit(1);
  }
  const hdr = await fetch(`${BASE_URL}/`);
  results.prodHeaders = Object.fromEntries(['x-powered-by', 'content-security-policy', 'strict-transport-security', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'cache-control'].map((h) => [h, hdr.headers.get(h)]));
  // Recovery mode: RUN_STARTED_AT re-sweeps an interrupted run's window; BASELINE_FROM reuses a clean prior baseline.
  const runStartedAt = process.env.RUN_STARTED_AT || new Date(Date.now() - 1000).toISOString();
  results.runStartedAt = runStartedAt;
  results.baseline = process.env.BASELINE_FROM
    ? JSON.parse(fs.readFileSync(path.resolve(ROOT_DIR, process.env.BASELINE_FROM), 'utf8')).baseline
    : await snapshot();
  console.log('baseline captured');
  const browser = await chromium.launch({ headless: HEADLESS });
  try {
    // Strictly sequential (single-threaded): avoids T3-PAUSE colliding with G-CART and lane contention timeouts.
    if (want('CRAWL')) {
      for (const [n, vp] of [['mobile', MOBILE], ['desktop', DESKTOP]]) for (const th of ['light', 'dark']) await crawlCombo(browser, n, vp, th);
    }
    if (want('T2')) await runT2(browser, runStartedAt).catch((e) => record('T2', 'T2 lane', 'FAIL', errMsg(e)));
    if (want('T3')) await runT3(browser, runStartedAt).catch((e) => record('T3', 'T3 lane', 'FAIL', errMsg(e)));
    if (want('GUEST')) await runGuestProbes(browser).catch((e) => record('GUEST', 'Guest lane', 'FAIL', errMsg(e)));
    if (want('T4')) await runT4(browser, runStartedAt).catch((e) => record('T4', 'T4 lane', 'FAIL', errMsg(e)));
    if (want('T5')) await runT5(browser, runStartedAt).catch((e) => record('T5', 'T5 lane', 'FAIL', errMsg(e)));
    if (want('ADMIN')) await runAdmin(browser).catch((e) => record('ADMIN', 'Admin lane', 'FAIL', errMsg(e)));
  } finally {
    await browser.close().catch(() => {});
    await teardown(runStartedAt).catch((e) => results.teardown.push(`teardown EXCEPTION ${e.message}`));
    await sleep(3000); // let late trigger rows land, then sweep once more
    for (const uid of PERSONA_IDS) {
      await sb.from('notifications').delete().eq('user_id', uid).gte('created_at', runStartedAt);
      await sb.from('activity_logs').delete().eq('user_id', uid).gte('created_at', runStartedAt);
    }
    results.postTeardown = await snapshot();
    const diffs = compareSnapshots(results.baseline, results.postTeardown);
    results.teardownVerified = diffs.length === 0;
    results.teardownDiffs = diffs;
    results.runFinishedAt = new Date().toISOString();
    fs.writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2));
    const s = results.flows.reduce((a, f) => ((a[f.status] = (a[f.status] || 0) + 1), a), {});
    console.log(`\n=== v39 sim: ${JSON.stringify(s)} | console=${results.consoleErrors.length} net=${results.networkErrors.length} pageErrors=${results.pageErrors.length} hydration=${results.hydration.length} nativeDialogs=${results.nativeDialogs.length}`);
    console.log(`teardown verified: ${results.teardownVerified}${diffs.length ? ` — diffs: ${diffs.join('; ')}` : ''}`);
    console.log(`results: ${path.relative(ROOT_DIR, RESULTS_PATH)}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
