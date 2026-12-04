#!/usr/bin/env node
/**
 * DD oodle — Pass v37d-part1 Customer Discovery, Commerce, Print, Real Estate &
 * Bulletin — Live Local Playwright Verification.
 *
 * Every customer interaction runs in real headless Chromium against BASE_URL.
 * The Supabase service key is used ONLY for pre-flight setup, DB assertions and
 * post-run cleanup. Owner/customer visibility is asserted through RLS with a
 * persona-scoped anon client (signInWithPassword), never the service key.
 *
 * Usage: node scripts/run-v37d-part1-ui.mjs
 * Env:   BASE_URL, SIM_PASSWORD, HEADLESS=false, KEEP_SIM_DATA=true
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'docs', 'reports', 'v37_sim_manifest.json');
const REPORT_PATH = path.join(ROOT_DIR, 'docs', 'reports', 'v37d_part1_customer_report.md');
const SHOT_DIR = path.join(ROOT_DIR, 'test-results', 'v37d-part1');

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
  const { error } = await c.auth.signInWithPassword({ email, password: SIM_PASSWORD });
  if (error) throw new Error(`persona sign-in failed for ${email}: ${error.message}`);
  return c;
}

// ─── Constants ──────────────────────────────────────────────────────────────
const CUSTOMER_EMAIL = 'customer.lamka@sim.ddoodle.in';
const HUB_ID = 'beee2391-297b-4ba6-8927-f216c4852055';
const DORCAS_VENG_ID = 'd890159b-a82f-432a-a997-7c92955ab8b9';
const IDS = {
  dorcasMart: '2f64d567-5481-42ab-9b57-863972f8fc96',
  zionCafe: 'fae63eb5-b1a2-48db-8dfb-2e723ffa5145',
  quickPrint: '14766c58-0032-439f-bbb9-04ba02044f6d',
  bibleHill: 'b9af24e2-c0c5-4fa6-9327-88bb9feeacd5',
};
const PERSONAS = {
  ownerShopPro: { id: '67b33f86-9ebe-4baf-a63a-4e73c4794a23', email: 'owner.shoppro@sim.ddoodle.in' },
  ownerCafe: { id: '381725f6-e5fc-40a2-8141-144a81d34af0', email: 'owner.cafe@sim.ddoodle.in' },
  ownerPrint: { id: 'ee858a39-739a-4184-8948-090c607b7bce', email: 'owner.print@sim.ddoodle.in' },
  agentRealEstate: { id: '28a10e72-5056-43ba-8b45-34e46026ed8d', email: 'agent.realestate@sim.ddoodle.in' },
};
const SKU = 'SKU-RICE-01';
const MENU_ITEM_NAME = 'Zion Pork Momos (8 pcs)';
const RUN_TAG = 'v37d-part1';

// ─── Tracking ───────────────────────────────────────────────────────────────
const results = [];
const pageErrors = [];
const serverErrors = [];
const nativeDialogs = [];
const state = { preflight: {}, created: {}, flows: {} };

function record(id, title, status, details) {
  results.push({ id, title, status, details });
  console.log(`[${status}] ${id} ${title}: ${details}`);
}

async function poll(fn, { tries = 12, delay = 1000 } = {}) {
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, delay));
  }
  return null;
}

async function newContext(browser, label) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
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
  context.setDefaultNavigationTimeout(120000);
  context.setDefaultTimeout(30000);
  const page = await context.newPage();
  page.on('pageerror', (err) => pageErrors.push(`[${label}] ${err.message}`));
  page.on('response', (res) => {
    if (res.status() >= 500) serverErrors.push(`[${label}] HTTP ${res.status()} ${res.url()}`);
  });
  page.on('dialog', async (d) => {
    nativeDialogs.push(`[${label}] native ${d.type()}: ${d.message()}`);
    await d.dismiss().catch(() => {});
  });
  return { context, page };
}

async function shot(page, name) {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: false }).catch(() => {});
}

async function loginViaUi(page, email, password) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'load' });
  const emailInput = page.locator('input[type="email"]').first();
  await emailInput.waitFor({ state: 'visible', timeout: 60000 });
  await emailInput.fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByTestId('auth-email-submit-btn').click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 60000 });
  await page.waitForLoadState('load');
}

async function nativeControlCount(page) {
  return page.evaluate(
    () =>
      document.querySelectorAll('select, input[type="date"], input[type="datetime-local"], input[type="time"]').length
  );
}

// ─── Pre-flight (service key) ───────────────────────────────────────────────
async function preflight() {
  const pf = state.preflight;

  // 1. Customer account
  const { data: existingProfile } = await sb.from('profiles').select('id').eq('email', CUSTOMER_EMAIL).maybeSingle();
  let customerId = existingProfile?.id || null;
  if (!customerId) {
    const { data, error } = await sb.auth.admin.createUser({
      email: CUSTOMER_EMAIL,
      password: SIM_PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: 'Lamka Sim Customer' },
    });
    if (error) throw new Error(`createUser failed: ${error.message}`);
    customerId = data.user.id;
    pf.customerCreated = true;
    await poll(async () => (await sb.from('profiles').select('id').eq('id', customerId).maybeSingle()).data, { tries: 10 });
  } else {
    await sb.auth.admin.updateUserById(customerId, { password: SIM_PASSWORD, email_confirm: true });
    pf.customerCreated = false;
  }
  const { error: profErr } = await sb
    .from('profiles')
    .update({
      full_name: 'Lamka Sim Customer',
      phone: '+919862000437',
      default_hub_id: HUB_ID,
      locality_id: DORCAS_VENG_ID,
      default_locality_id: DORCAS_VENG_ID,
      preferred_locality: 'Dorcas Veng',
      onboarding_completed_at: new Date().toISOString(),
    })
    .eq('id', customerId);
  if (profErr) throw new Error(`customer profile update failed: ${profErr.message}`);
  pf.customerId = customerId;

  // 2. SKU-RICE-01 stock + Dorcas Veng L2 locality link
  const { data: prod, error: prodErr } = await sb
    .from('marketplace_products')
    .select('id, title, price, stock_quantity, stock_count, track_inventory, locality_id')
    .eq('listing_id', IDS.dorcasMart)
    .eq('sku', SKU)
    .maybeSingle();
  if (prodErr || !prod) throw new Error(`SKU ${SKU} not found: ${prodErr?.message || ''}`);
  pf.sku = { id: prod.id, title: prod.title, price: Number(prod.price), originalStockQuantity: prod.stock_quantity, originalStockCount: prod.stock_count };
  const target = Math.max(20, Number(prod.stock_quantity || 0));
  await sb
    .from('marketplace_products')
    .update({ stock_quantity: target, stock_count: Math.max(20, Number(prod.stock_count || 0)), in_stock: true, locality_id: prod.locality_id || DORCAS_VENG_ID })
    .eq('id', prod.id);
  pf.sku.baselineStock = target;

  const { data: dorcas } = await sb.from('listings').select('id, locality, locality_id').eq('id', IDS.dorcasMart).maybeSingle();
  if (dorcas && dorcas.locality_id !== DORCAS_VENG_ID) {
    await sb.from('listings').update({ locality_id: DORCAS_VENG_ID }).eq('id', IDS.dorcasMart);
    pf.dorcasLocalityLinked = 'set listings.locality_id -> Dorcas Veng';
  } else pf.dorcasLocalityLinked = 'already linked';
  const { data: loc } = await sb.from('hub_localities').select('id, display_name, depth, parent_locality_id, is_active').eq('id', DORCAS_VENG_ID).maybeSingle();
  pf.dorcasVengLocality = loc;

  // 2b. v16b taxonomy: storefront/menu UI binds to the L1 root_key, which a trigger
  // derives from category_id. Seeded supply sat under the `general` root, so the
  // listing detail page never mounted the shop/kitchen clients.
  const taxonomyFix = [
    { id: IDS.dorcasMart, categoryId: '329a36f8-cf75-4359-868f-2bf1d17b7e97', root: 'shop_catalogue' },
    { id: IDS.zionCafe, categoryId: '43b06d59-e05b-4870-9ec2-fcea0ce964d3', root: 'restaurant_food' },
  ];
  pf.taxonomy = [];
  for (const t of taxonomyFix) {
    const { data: cur } = await sb.from('listings').select('root_key, category_id').eq('id', t.id).maybeSingle();
    if (cur?.root_key !== t.root) {
      const { data: upd, error } = await sb
        .from('listings')
        .update({ category_id: t.categoryId, listing_vertical: t.root })
        .eq('id', t.id)
        .select('root_key, category_id')
        .maybeSingle();
      if (error) throw new Error(`taxonomy fix ${t.id}: ${error.message}`);
      pf.taxonomy.push({ id: t.id, from: cur, to: upd });
    } else pf.taxonomy.push({ id: t.id, from: cur, to: 'unchanged' });
  }

  // 3. Storefront / kitchen / print profiles (supply seed, kept)
  const ensure = async (table, row, label) => {
    const { data } = await sb.from(table).select('listing_id').eq('listing_id', row.listing_id).maybeSingle();
    if (data) {
      const { error } = await sb.from(table).update(row.__update || {}).eq('listing_id', row.listing_id);
      if (error && Object.keys(row.__update || {}).length) throw new Error(`${table} update: ${error.message}`);
      return `${label}: existing (ensured open)`;
    }
    const insertRow = { ...row };
    delete insertRow.__update;
    const { error } = await sb.from(table).insert(insertRow);
    if (error) throw new Error(`${table} insert: ${error.message}`);
    return `${label}: seeded`;
  };
  pf.shopProfile = await ensure(
    'listing_shop_profiles',
    { listing_id: IDS.dorcasMart, hub_id: HUB_ID, is_accepting_orders: true, allow_counter_pickup: true, allow_pick_n_drop: true, __update: { is_accepting_orders: true, busy_until: null } },
    'listing_shop_profiles'
  );
  pf.restaurantProfile = await ensure(
    'listing_restaurant_profiles',
    { listing_id: IDS.zionCafe, hub_id: HUB_ID, is_kitchen_open: true, allow_takeaway: true, cuisines: ['Local', 'Momos'], __update: { is_kitchen_open: true, kitchen_paused_until: null } },
    'listing_restaurant_profiles'
  );
  pf.printProfile = await ensure(
    'listing_print_profiles',
    {
      listing_id: IDS.quickPrint,
      hub_id: HUB_ID,
      is_accepting_orders: true,
      capabilities: { bw_a4: true, color_a4: true, duplex: true, a3_large: false, spiral_binding: true, lamination: true, custom_digital_jobs: true, sealed_envelope: true },
      __update: { is_accepting_orders: true, busy_until: null },
    },
    'listing_print_profiles'
  );

  // Café menu
  const { data: menu } = await sb.from('restaurant_menu_items').select('id, name, in_stock').eq('listing_id', IDS.zionCafe).eq('in_stock', true);
  if (!menu || menu.length === 0) {
    const { error } = await sb.from('restaurant_menu_items').insert([
      { listing_id: IDS.zionCafe, hub_id: HUB_ID, category_name: 'Momos', name: MENU_ITEM_NAME, diet_type: 'non_veg', base_price_inr: 120, meal_slot: 'all_day', is_bestseller: true, sort_order: 1 },
      { listing_id: IDS.zionCafe, hub_id: HUB_ID, category_name: 'Beverages', name: 'Lamka Black Tea', diet_type: 'veg', base_price_inr: 30, meal_slot: 'all_day', is_bestseller: false, sort_order: 2 },
    ]);
    if (error) throw new Error(`menu seed: ${error.message}`);
    pf.menuSeeded = 2;
  } else pf.menuSeeded = 0;
  const { data: menuAfter } = await sb.from('restaurant_menu_items').select('id, name, base_price_inr').eq('listing_id', IDS.zionCafe).eq('in_stock', true).order('sort_order');
  pf.activeMenuItems = (menuAfter || []).length;
  pf.menuTarget = (menuAfter || [])[0] || null;

  const { data: listings } = await sb.from('listings').select('id, title, status, lifecycle_status, owner_id').in('id', Object.values(IDS));
  pf.listings = listings;

  // Entitlements
  pf.entitlements = {
    shop: (await sb.rpc('has_active_commerce_entitlement', { p_listing_id: IDS.dorcasMart, p_vertical: 'shop_catalogue' })).data,
    food: (await sb.rpc('has_active_commerce_entitlement', { p_listing_id: IDS.zionCafe, p_vertical: 'restaurant_food' })).data,
    print: (await sb.rpc('has_active_print_entitlement', { p_listing_id: IDS.quickPrint })).data,
  };

  // 4. Bulletin
  const nowIso = new Date().toISOString();
  const { data: bulletins } = await sb
    .from('bulletins')
    .select('id, title, expires_at, paid_until, hub_id, is_global, target_hub_ids')
    .eq('status', 'published')
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .or(`paid_until.is.null,paid_until.gt.${nowIso}`);
  pf.bulletins = (bulletins || []).length;
  pf.bulletinTarget = (bulletins || []).find((b) => b.hub_id === HUB_ID || b.is_global) || (bulletins || [])[0] || null;
  if (!pf.bulletinTarget) throw new Error('No live published bulletin available');

  console.log('Pre-flight:', JSON.stringify({ ...pf, listings: pf.listings?.map((l) => `${l.title}:${l.status}/${l.lifecycle_status}`) }, null, 0));
}

// ─── FLOW-D1 Guest Discovery & Map ──────────────────────────────────────────
async function flowD1(browser) {
  const errStart = pageErrors.length;
  const fiveStart = serverErrors.length;
  const { context, page } = await newContext(browser, 'guest');
  const notes = [];
  let ok = true;
  try {
    await page.goto(`${BASE_URL}/`, { waitUntil: 'load' });
    await page.getByTestId('app-brand-header').first().waitFor({ state: 'visible', timeout: 60000 });
    await page.waitForTimeout(1500);
    const guestMenu = await page.getByTestId('header-guest-menu-btn').count();
    const hamburger = await page.getByTestId('header-hamburger-btn').count();
    const consoleText = await page.locator('header').getByText(/Console/).count();
    const consoleHidden = hamburger === 0 && consoleText === 0;
    notes.push(`home: guestMenu=${guestMenu}, hamburger=${hamburger}, consoleText=${consoleText}`);
    if (!consoleHidden) ok = false;

    await page.goto(`${BASE_URL}/explore`, { waitUntil: 'load' });
    await page.getByTestId('explore-map-viewport').first().waitFor({ state: 'visible', timeout: 90000 });
    await page.waitForTimeout(4000);
    const pins = await page.locator('[data-testid="explore-map-viewport"] gmp-advanced-marker, [data-testid="explore-map-viewport"] [role="button"][aria-label], [data-testid^="marker-"]').count();
    const cards = await page.locator('[data-testid^="listing-card-"]').count();
    notes.push(`explore: markers~${pins}, listingCards=${cards}`);
    await shot(page, 'd1-explore');

    // Search
    const search = page.getByTestId('explore-search-input').first();
    await search.click();
    await search.fill('Dorcas');
    await page.waitForTimeout(2500);
    const dorcasCard = await page.getByTestId(`listing-card-${IDS.dorcasMart}`).count();
    const cardsAfter = await page.locator('[data-testid^="listing-card-"]').count();
    notes.push(`search "Dorcas": dorcasCard=${dorcasCard}, cards=${cardsAfter}`);
    const dorcasText = await page.getByText('Dorcas Mart & Essentials', { exact: false }).count();
    notes.push(`dorcasTextMatches=${dorcasText}`);
    const searchOk = dorcasCard > 0 || dorcasText > 0;
    if (!searchOk) ok = false;
    const clear = page.getByTestId('explore-search-clear').first();
    if (await clear.isVisible().catch(() => false)) await clear.click();
    else await search.fill('');
    await page.waitForTimeout(1500);

    // Locality filter
    let localityOk = false;
    const openFilter = page.getByTestId('desktop-open-filter-modal-btn').first();
    if (await openFilter.isVisible().catch(() => false)) {
      await openFilter.click();
      await page.getByTestId('filter-drawer-modal').waitFor({ state: 'visible', timeout: 15000 });
      await page.getByTestId('filter-locality-select').first().click();
      await page.waitForTimeout(600);
      let picked = null;
      const locSearch = page.getByPlaceholder(/Search area or veng/i).first();
      const n = await locSearch.count();
      if (n) {
        await locSearch.fill('Dorcas');
        await page.waitForTimeout(600);
        const opt = page.getByText('Dorcas Veng', { exact: true }).first();
        if (await opt.isVisible().catch(() => false)) {
          await opt.click();
          picked = 'Dorcas Veng';
        }
      }
      await page.waitForTimeout(500);
      const apply = page.getByTestId('filter-modal-apply');
      if (await apply.isVisible().catch(() => false)) await apply.click();
      await page.waitForTimeout(2500);
      const filteredCards = await page.locator('[data-testid^="listing-card-"]').count();
      const badge = await page.getByTestId('desktop-active-filter-badge').count();
      notes.push(`locality filter "${picked}" options=${n}: cards=${filteredCards}, activeBadge=${badge}`);
      const dorcasUnderFilter = await page.getByText('Dorcas Mart & Essentials', { exact: false }).first().isVisible().catch(() => false);
      notes.push(`dorcasVisibleUnderFilter=${dorcasUnderFilter}`);
      localityOk = Boolean(picked) && dorcasUnderFilter;
      await shot(page, 'd1-locality-filter');
      // reset
      const reset = page.getByTestId('empty-state-reset-filters-btn');
      if (await reset.isVisible().catch(() => false)) await reset.click();
      else {
        await openFilter.click().catch(() => {});
        const clr = page.getByTestId('filter-modal-clear-all');
        if (await clr.isVisible().catch(() => false)) await clr.click();
        const ap = page.getByTestId('filter-modal-apply');
        if (await ap.isVisible().catch(() => false)) await ap.click();
        else await page.getByTestId('filter-modal-close').click().catch(() => {});
      }
      await page.waitForTimeout(1500);
    } else notes.push('filter button not visible');
    if (!localityOk) ok = false;

    // Real-estate polygon: enter real estate category then look for polygon label
    let polygonOk = false;
    const reChip = page.locator('[data-testid^="desktop-category-chip-"]').filter({ hasText: /Real Estate|Property|Land/i }).first();
    if (await reChip.isVisible().catch(() => false)) {
      await reChip.click();
      await page.waitForTimeout(4000);
    }
    const polyLabel = page
      .getByTestId(`real-estate-polygon-label-${IDS.bibleHill}`)
      .or(page.getByTestId(`re-zoom-plot-pill-${IDS.bibleHill}`));
    polygonOk = await polyLabel.first().waitFor({ state: 'attached', timeout: 10000 }).then(() => true).catch(() => false);
    if (!polygonOk) {
      // Zoom the map onto the plot via the card's "center on map" control (zoom >= 16 renders the boundary)
      const center = page.getByTestId(`center-on-map-${IDS.bibleHill}`).first();
      if (await center.isVisible().catch(() => false)) {
        await center.click();
        await page.waitForTimeout(3000);
        polygonOk = await polyLabel.first().waitFor({ state: 'attached', timeout: 15000 }).then(() => true).catch(() => false);
      } else notes.push('center-on-map control not visible');
    }
    const planCard = await page.getByTestId(`listing-card-${IDS.bibleHill}`).count();
    notes.push(`realEstate chip=${await reChip.count()}, polygonLabel=${polygonOk}, bibleHillCard=${planCard}`);
    await shot(page, 'd1-real-estate-polygon');
    if (!polygonOk) ok = false;
  } catch (e) {
    ok = false;
    notes.push(`EXCEPTION ${e.message.split('\n')[0]}`);
    await shot(page, 'd1-error');
  } finally {
    await context.close();
  }
  const errs = pageErrors.length - errStart;
  const fives = serverErrors.length - fiveStart;
  notes.push(`pageErrors=${errs}, http5xx=${fives}`);
  record('FLOW-D1', 'Guest Discovery & Map', ok && errs === 0 && fives === 0 ? 'PASS' : 'FAIL', notes.join('; '));
}

// ─── Customer session (shared for D2-D6) ────────────────────────────────────
async function flowD2(page) {
  const notes = [];
  const sku = state.preflight.sku;
  try {
    const { data: before } = await sb.from('marketplace_products').select('stock_quantity').eq('id', sku.id).single();
    await page.goto(`${BASE_URL}/listing/${IDS.dorcasMart}`, { waitUntil: 'load' });
    await page.getByTestId('shop-storefront-client').waitFor({ state: 'visible', timeout: 90000 });
    const search = page.getByPlaceholder(/Search items in this store/i).first();
    if (await search.isVisible().catch(() => false)) {
      await search.fill('Rice');
      await page.waitForTimeout(800);
    }
    const addBtn = page
      .locator('div')
      .filter({ hasText: sku.title })
      .filter({ has: page.getByRole('button', { name: /^\s*Add(\s.+\sto cart)?\s*$/ }) })
      .last()
      .getByRole('button', { name: /^\s*Add(\s.+\sto cart)?\s*$/ })
      .first();
    await addBtn.waitFor({ state: 'visible', timeout: 30000 });
    await addBtn.click();
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: /Checkout|View cart/i }).last().click();
    const sheet = page.locator('form[role="dialog"], [role="dialog"]').filter({ hasText: /Store Checkout/ }).last();
    await sheet.waitFor({ state: 'visible', timeout: 15000 });
    const nativeInSheet = await nativeControlCount(page);
    await sheet.getByRole('button', { name: /Counter Pickup/ }).first().click().catch(() => {});
    await sheet.getByRole('button', { name: /Pay at Counter/ }).first().click();
    const note = sheet.getByPlaceholder(/Optional note for shopkeeper/i);
    if (await note.isVisible().catch(() => false)) await note.fill(`${RUN_TAG} UI checkout`);
    await shot(page, 'd2-checkout-sheet');
    await sheet.getByRole('button', { name: /Confirm Order/ }).last().click();
    await page.getByTestId('shop-order-confirmed-card').waitFor({ state: 'visible', timeout: 45000 });
    await shot(page, 'd2-confirmed');

    const order = await poll(async () => {
      const { data } = await sb
        .from('shop_orders')
        .select('id, order_code, customer_id, listing_id, payment_rail, order_status, items_snapshot, total_amount_inr')
        .eq('customer_id', state.preflight.customerId)
        .eq('listing_id', IDS.dorcasMart)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      return data;
    });
    if (!order) throw new Error('shop_orders row not found');
    state.created.shopOrderId = order.id;
    const line = (order.items_snapshot || []).find((it) => it.product_id === sku.id);
    const { data: after } = await sb.from('marketplace_products').select('stock_quantity').eq('id', sku.id).single();
    const decremented = Number(before.stock_quantity) - Number(after.stock_quantity) === Number(line?.qty || 1);

    const cust = await personaClient(CUSTOMER_EMAIL);
    const custSees = (await cust.from('shop_orders').select('id').eq('id', order.id)).data?.length === 1;
    const owner = await personaClient(PERSONAS.ownerShopPro.email);
    const ownerSees = (await owner.from('shop_orders').select('id').eq('id', order.id)).data?.length === 1;

    // Customer UI visibility (My Activity)
    let custUi = false;
    custUi = await activityShows(page, 'commerce', order.order_code);

    state.flows.d2 = { orderId: order.id, orderCode: order.order_code, rail: order.payment_rail, status: order.order_status, stockBefore: before.stock_quantity, stockAfter: after.stock_quantity, custSees, ownerSees, custUi, nativeInSheet };
    notes.push(`order ${order.order_code} rail=${order.payment_rail} status=${order.order_status} total=₹${order.total_amount_inr}`);
    notes.push(`stock ${before.stock_quantity}->${after.stock_quantity} decremented=${decremented}`);
    notes.push(`RLS customerSees=${custSees}, owner.shoppro sees=${ownerSees}, /activity shows code=${custUi}, nativeControls=${nativeInSheet}`);
    const pass = decremented && custSees && ownerSees && nativeInSheet === 0;
    record('FLOW-D2', 'Marketplace Checkout (Dorcas Mart, Pay at Counter)', pass ? (custUi ? 'PASS' : 'WARN') : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(page, 'd2-error');
    record('FLOW-D2', 'Marketplace Checkout (Dorcas Mart, Pay at Counter)', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  }
}

async function activityShows(page, tab, code) {
  await page.goto(`${BASE_URL}/activity`, { waitUntil: 'load' }).catch(() => {});
  const tabBtn = page.getByTestId(`activity-tab-${tab}`).first();
  await tabBtn.waitFor({ state: 'visible', timeout: 45000 }).catch(() => {});
  await tabBtn.click().catch(() => {});
  const ok = await page.getByText(code).first().waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false);
  await shot(page, `activity-${tab}-${code}`);
  return ok;
}

async function flowD3(page) {
  const notes = [];
  const item = state.preflight.menuTarget;
  try {
    await page.goto(`${BASE_URL}/listing/${IDS.zionCafe}`, { waitUntil: 'load' });
    await page.getByTestId('restaurant-menu-client').waitFor({ state: 'visible', timeout: 90000 });
    const addBtn = page
      .locator('div')
      .filter({ hasText: item.name })
      .filter({ has: page.getByRole('button', { name: /^\s*Add(\s.+\sto cart)?\s*$/ }) })
      .last()
      .getByRole('button', { name: /^\s*Add(\s.+\sto cart)?\s*$/ })
      .first();
    await addBtn.waitFor({ state: 'visible', timeout: 30000 });
    await addBtn.click();
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: /View Cart/ }).last().click();
    await page.waitForTimeout(800);
    const nativeInCart = await nativeControlCount(page);
    await page.getByRole('button', { name: /Self-Takeaway/ }).last().click().catch(() => {});
    const notesBox = page.getByPlaceholder(/Cooking instructions/i);
    if (await notesBox.isVisible().catch(() => false)) await notesBox.fill(`${RUN_TAG} less spicy`);
    const payCounter = page.getByRole('button', { name: /Pay at Counter/ }).last();
    if (await payCounter.isVisible().catch(() => false)) await payCounter.click();
    await shot(page, 'd3-cart');
    await page.getByRole('button', { name: /Place Takeaway Order/ }).last().click();
    await acceptConfirmIfAny(page);
    await page.getByTestId('restaurant-order-confirmed-card').waitFor({ state: 'visible', timeout: 45000 });
    await shot(page, 'd3-confirmed');
    const order = await poll(async () => {
      const { data } = await sb
        .from('restaurant_orders')
        .select('id, order_code, payment_rail, kitchen_status, total_amount_inr, items_snapshot')
        .eq('customer_id', state.preflight.customerId)
        .eq('listing_id', IDS.zionCafe)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      return data;
    });
    if (!order) throw new Error('restaurant_orders row not found');
    state.created.restaurantOrderId = order.id;
    const owner = await personaClient(PERSONAS.ownerCafe.email);
    const ownerSees = (await owner.from('restaurant_orders').select('id').eq('id', order.id)).data?.length === 1;
    const custUi = await activityShows(page, 'commerce', order.order_code);
    state.flows.d3 = { orderId: order.id, orderCode: order.order_code, rail: order.payment_rail, kitchenStatus: order.kitchen_status, ownerSees, nativeInCart, custUi };
    notes.push(`/activity shows code=${custUi}`);
    notes.push(`order ${order.order_code} rail=${order.payment_rail} kitchen=${order.kitchen_status} total=₹${order.total_amount_inr} items=${(order.items_snapshot || []).length}`);
    notes.push(`owner.cafe sees=${ownerSees}, nativeControls=${nativeInCart}`);
    record('FLOW-D3', 'Café Food Order (Zion Hill)', ownerSees && nativeInCart === 0 ? 'PASS' : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(page, 'd3-error');
    record('FLOW-D3', 'Café Food Order (Zion Hill)', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  }
}

async function acceptConfirmIfAny(page, timeout = 3000) {
  const btn = page
    .locator('[role="dialog"] button, [role="alertdialog"] button')
    .filter({ hasText: /^\s*(Confirm|Yes|Place|Send|Submit)/i })
    .last();
  if (await btn.waitFor({ state: 'visible', timeout }).then(() => true).catch(() => false)) {
    const txt = (await btn.textContent()) || '';
    if (/Place Takeaway Order|Confirm Order|Confirm Visit Request/.test(txt)) return false;
    await btn.click().catch(() => {});
    return true;
  }
  return false;
}

async function flowD4(page) {
  const notes = [];
  try {
    await page.goto(`${BASE_URL}/listing/${IDS.quickPrint}/print`, { waitUntil: 'load' });
    await page.getByTestId('print-order-page').waitFor({ state: 'visible', timeout: 90000 });
    for (const g of ['print-gate-no-entitlement', 'print-gate-hub-paused', 'print-gate-prelaunch-preview', 'print-gate-temporarily-paused']) {
      if (await page.getByTestId(g).count()) notes.push(`gate:${g}`);
    }
    await page.getByTestId('print-mode-tab-custom').click();
    await page.getByTestId('custom-digital-service-select').click();
    const opt = page.locator('[data-testid^="custom-select-option-"]').first();
    await opt.waitFor({ state: 'visible', timeout: 10000 });
    const optLabel = ((await opt.textContent()) || '').trim();
    await opt.click();
    await page.getByTestId('custom-digital-instructions').fill(`${RUN_TAG}: A4 church programme layout, 2 pages, English + Thadou text, needed by Friday.`);
    const nativeCount = await nativeControlCount(page);
    await shot(page, 'd4-custom-form');
    await page.getByTestId('custom-submit-quote-btn').click();
    await acceptConfirmIfAny(page);
    await page.getByTestId('print-custom-confirmation').waitFor({ state: 'visible', timeout: 45000 });
    await shot(page, 'd4-confirmed');
    const order = await poll(async () => {
      const { data } = await sb
        .from('print_orders')
        .select('id, order_code, job_mode, service_category_slug, quote_status, payment_rail, customer_instructions')
        .eq('customer_id', state.preflight.customerId)
        .eq('listing_id', IDS.quickPrint)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      return data;
    });
    if (!order) throw new Error('print_orders row not found');
    state.created.printOrderId = order.id;
    const owner = await personaClient(PERSONAS.ownerPrint.email);
    const ownerSees = (await owner.from('print_orders').select('id').eq('id', order.id)).data?.length === 1;
    const custUi = await activityShows(page, 'print', order.order_code);
    notes.push(`/activity print card=${custUi}`);
    state.flows.d4 = { custUi,  orderId: order.id, orderCode: order.order_code, jobMode: order.job_mode, service: order.service_category_slug, quoteStatus: order.quote_status, ownerSees, nativeCount };
    notes.push(`service="${optLabel}" order ${order.order_code} job_mode=${order.job_mode} slug=${order.service_category_slug} quote_status=${order.quote_status}`);
    notes.push(`owner.print sees=${ownerSees}, tagged=${String(order.customer_instructions).includes(RUN_TAG)}, nativeControls=${nativeCount}`);
    record('FLOW-D4', 'Print & Digital Custom Request (Lamka QuickPrint)', ownerSees && nativeCount === 0 ? 'PASS' : 'WARN', notes.join('; '));
  } catch (e) {
    await shot(page, 'd4-error');
    record('FLOW-D4', 'Print & Digital Custom Request (Lamka QuickPrint)', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  }
}

async function flowD5(page) {
  const notes = [];
  try {
    await page.goto(`${BASE_URL}/listing/${IDS.bibleHill}`, { waitUntil: 'load' });
    await page.getByTestId('real-estate-pro-detail').waitFor({ state: 'visible', timeout: 90000 });
    const mapSection = page.getByTestId('listing-location-map').first();
    await mapSection.scrollIntoViewIfNeeded().catch(() => {});
    const mapOk = await mapSection.waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false);
    const polyBadge = await page.getByTestId('map-polygon-badge').count();
    const areaBadge = await page.getByTestId('map-area-patta-badge').count();
    const bodyText = (await page.getByTestId('real-estate-pro-detail').textContent()) || '';
    const areaText = /17,?296|sq\.?\s*ft/i.test(bodyText);
    notes.push(`map=${mapOk}, polygonBadge=${polyBadge}, areaBadge=${areaBadge}, areaText=${areaText}`);
    await shot(page, 'd5-detail');

    await page.getByRole('button', { name: /Schedule Site Visit|Request Site Visit to Unlock Contact/ }).first().click();
    const modal = page.locator('[aria-label="Request Property Site Visit"]').first();
    await modal.waitFor({ state: 'visible', timeout: 15000 });
    const nativeCount = await nativeControlCount(page);
    await modal.getByPlaceholder('Full name').fill('Lamka Sim Customer');
    const phone = modal.getByPlaceholder('98620 00000');
    await phone.fill('9862000437');
    await modal.getByPlaceholder(/Family size/).fill(`${RUN_TAG}: family of 4, keen on corner plot, weekend visit preferred.`);
    await shot(page, 'd5-visit-modal');
    await modal.getByRole('button', { name: /Confirm Visit Request/ }).click();
    const confirmBtn = page.getByRole('button', { name: /Confirm & Request Visit/ }).last();
    await confirmBtn.waitFor({ state: 'visible', timeout: 10000 });
    await confirmBtn.click();
    const req = await poll(async () => {
      const { data } = await sb
        .from('property_visit_requests')
        .select('id, request_code, listing_id, requester_id, preferred_date, preferred_slot, status, message')
        .eq('requester_id', state.preflight.customerId)
        .eq('listing_id', IDS.bibleHill)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      return data;
    }, { tries: 20 });
    if (!req) throw new Error('property_visit_requests row not found');
    state.created.visitRequestId = req.id;
    const trackUi = await page.getByText(new RegExp(`Track Visit|${req.request_code}`)).first().waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false);
    await shot(page, 'd5-after');
    const agent = await personaClient(PERSONAS.agentRealEstate.email);
    const agentSees = (await agent.from('property_visit_requests').select('id').eq('id', req.id)).data?.length === 1;
    state.flows.d5 = { requestId: req.id, requestCode: req.request_code, date: req.preferred_date, slot: req.preferred_slot, status: req.status, agentSees, mapOk, polyBadge, areaBadge, nativeCount, trackUi };
    notes.push(`visit ${req.request_code} ${req.preferred_date}/${req.preferred_slot} status=${req.status}; agent.realestate sees=${agentSees}; trackUi=${trackUi}; nativeControls=${nativeCount}`);
    const pass = mapOk && agentSees && nativeCount === 0;
    const full = pass && polyBadge > 0 && trackUi;
    record('FLOW-D5', 'Real Estate Detail & Site-Visit Lead (Bible Hill)', full ? 'PASS' : pass ? 'WARN' : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(page, 'd5-error');
    record('FLOW-D5', 'Real Estate Detail & Site-Visit Lead (Bible Hill)', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  }
}

async function flowD6(page) {
  const notes = [];
  const b = state.preflight.bulletinTarget;
  try {
    await page.goto(`${BASE_URL}/bulletin`, { waitUntil: 'load' });
    await page.getByTestId('bulletin-route-page').waitFor({ state: 'visible', timeout: 90000 });
    const card = page.getByTestId(`bulletin-card-${b.id}`).first();
    await card.waitFor({ state: 'visible', timeout: 45000 });
    const cards = await page.locator('[data-testid^="bulletin-card-"]').count();
    const save = page.getByTestId(`bulletin-save-card-${b.id}`).first();
    const before = await save.getAttribute('aria-label');
    await save.click();
    await page.waitForTimeout(1500);
    const after = await save.getAttribute('aria-label');
    await shot(page, 'd6-saved');
    const row = await poll(async () => {
      const { data } = await sb
        .from('user_saved_items')
        .select('id, item_type, item_id')
        .eq('user_id', state.preflight.customerId)
        .eq('item_type', 'bulletin')
        .eq('item_id', b.id)
        .maybeSingle();
      return data;
    });
    if (row) state.created.savedItemId = row.id;
    state.flows.d6 = { bulletinId: b.id, title: b.title, cards, ariaBefore: before, ariaAfter: after, savedRow: Boolean(row) };
    notes.push(`feed cards=${cards}; save aria "${before}" -> "${after}"; user_saved_items row=${Boolean(row)}`);
    record('FLOW-D6', 'Bulletin Feed & Bookmark', row ? 'PASS' : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(page, 'd6-error');
    record('FLOW-D6', 'Bulletin Feed & Bookmark', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  }
}

// ─── Cleanup (only v37d-part1 customer rows) ────────────────────────────────
async function cleanup(runStartedAt) {
  const out = [];
  const cid = state.preflight.customerId;
  if (!cid) return out;
  if (process.env.KEEP_SIM_DATA === 'true') return ['KEEP_SIM_DATA=true — cleanup skipped'];
  const del = async (table, build, col = 'id') => {
    const { data, error } = await build(sb.from(table).delete()).select(col);
    const line = error ? `${table}: cleanup failed — ${error.message}` : `${table}: deleted ${(data || []).length}`;
    out.push(line);
    console.log(`cleanup ${line}`);
  };
  const { data: shopOrders } = await sb.from('shop_orders').select('id, payment_intent_id, linked_delivery_order_id').eq('customer_id', cid).gte('created_at', runStartedAt);
  const { data: restOrders } = await sb.from('restaurant_orders').select('id, payment_intent_id, linked_delivery_order_id').eq('customer_id', cid).gte('created_at', runStartedAt);
  const { data: printOrders } = await sb.from('print_orders').select('id, payment_intent_id, linked_delivery_order_id').eq('customer_id', cid).gte('created_at', runStartedAt);
  const all = [...(shopOrders || []), ...(restOrders || []), ...(printOrders || [])];
  const orderIds = all.map((o) => o.id);
  const intentIds = all.map((o) => o.payment_intent_id).filter(Boolean);
  const deliveryIds = all.map((o) => o.linked_delivery_order_id).filter(Boolean);
  if (orderIds.length) await del('vertical_order_customer_otps', (q) => q.in('order_id', orderIds), 'order_id');
  if (printOrders?.length) await del('print_order_files', (q) => q.in('print_order_id', printOrders.map((o) => o.id)));
  if (shopOrders?.length) await del('merchant_settlements', (q) => q.in('shop_order_id', shopOrders.map((o) => o.id)));
  if (printOrders?.length) await del('merchant_settlements', (q) => q.in('print_order_id', printOrders.map((o) => o.id)));
  await del('shop_orders', (q) => q.eq('customer_id', cid).gte('created_at', runStartedAt));
  await del('restaurant_orders', (q) => q.eq('customer_id', cid).gte('created_at', runStartedAt));
  await del('print_orders', (q) => q.eq('customer_id', cid).gte('created_at', runStartedAt));
  if (intentIds.length) await del('payment_intents', (q) => q.in('id', intentIds));
  await del('payment_intents', (q) => q.eq('user_id', cid).gte('created_at', runStartedAt));
  if (deliveryIds.length) await del('delivery_orders', (q) => q.in('id', deliveryIds));
  await del('vertical_order_customer_otps', (q) => q.eq('customer_id', cid).gte('created_at', runStartedAt), 'order_id');
  await del('property_visit_requests', (q) => q.eq('requester_id', cid).gte('created_at', runStartedAt));
  await del('enquiries', (q) => q.eq('sender_id', cid).gte('created_at', runStartedAt));
  await del('user_saved_items', (q) => q.eq('user_id', cid).gte('created_at', runStartedAt));
  await del('bulletin_reports', (q) => q.eq('reporter_id', cid).gte('created_at', runStartedAt));

  const base = state.preflight.sku?.baselineStock;
  if (state.preflight.sku?.id && base != null) {
    const { error } = await sb.from('marketplace_products').update({ stock_quantity: base, stock_count: Math.max(20, Number(state.preflight.sku.originalStockCount || 0)) }).eq('id', state.preflight.sku.id);
    const line = error ? `${SKU} restore failed — ${error.message}` : `${SKU} stock_quantity restored to pre-run baseline ${base}`;
    out.push(line);
    console.log(`cleanup ${line}`);
  }
  return out;
}

// ─── Report ─────────────────────────────────────────────────────────────────
function writeOutputs(runStartedAt, cleanupLines) {
  const counts = { PASS: 0, WARN: 0, FAIL: 0 };
  for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
  let manifest = {};
  try {
    manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  } catch {
    manifest = {};
  }
  manifest.v37dPart1 = {
    runAt: new Date().toISOString(),
    runStartedAt,
    baseUrl: BASE_URL,
    summary: counts,
    customer: { id: state.preflight.customerId, email: CUSTOMER_EMAIL, created: state.preflight.customerCreated },
    preflight: {
      sku: state.preflight.sku,
      dorcasLocalityLinked: state.preflight.dorcasLocalityLinked,
      taxonomyFix: state.preflight.taxonomy,
      dorcasVengLocalityId: DORCAS_VENG_ID,
      shopProfile: state.preflight.shopProfile,
      restaurantProfile: state.preflight.restaurantProfile,
      printProfile: state.preflight.printProfile,
      menuSeeded: state.preflight.menuSeeded,
      activeMenuItems: state.preflight.activeMenuItems,
      entitlements: state.preflight.entitlements,
      bulletinTarget: state.preflight.bulletinTarget && { id: state.preflight.bulletinTarget.id, title: state.preflight.bulletinTarget.title },
    },
    flows: results.map((r) => ({ id: r.id, status: r.status, details: r.details })),
    evidence: state.flows,
    pageErrors,
    serverErrors,
    nativeDialogs,
    cleanup: cleanupLines,
  };
  manifest.updatedAt = new Date().toISOString();
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const lines = [
    '# v37d-part1 — Customer Discovery, Commerce, Print, Real Estate & Bulletin (Live Local Playwright)',
    '',
    `- **Run:** ${new Date().toISOString()} against \`${BASE_URL}\` (headless Chromium)`,
    `- **Summary:** ${counts.PASS} PASS · ${counts.WARN} WARN · ${counts.FAIL} FAIL`,
    `- **Customer persona:** \`${CUSTOMER_EMAIL}\` (\`${state.preflight.customerId}\`), locality Dorcas Veng, onboarding completed`,
    '- **Method:** every customer action through the real UI; service key used only for pre-flight, DB assertions and cleanup; owner/agent visibility asserted via persona-scoped RLS sessions.',
    '',
    '## Pre-flight',
    '',
    `- \`${SKU}\` (${state.preflight.sku?.title}): original stock_quantity=${state.preflight.sku?.originalStockQuantity}, stock_count=${state.preflight.sku?.originalStockCount} → topped up to ${state.preflight.sku?.baselineStock}`,
    `- Dorcas Mart L2 locality: ${state.preflight.dorcasLocalityLinked} (\`${DORCAS_VENG_ID}\`, depth ${state.preflight.dorcasVengLocality?.depth})`,
    `- ${state.preflight.shopProfile}; ${state.preflight.restaurantProfile}; ${state.preflight.printProfile}`,
    `- Zion Hill menu: seeded ${state.preflight.menuSeeded}, active items ${state.preflight.activeMenuItems}`,
    `- Entitlements: ${JSON.stringify(state.preflight.entitlements)}`,
    `- Live published bulletins: ${state.preflight.bulletins} (target \`${state.preflight.bulletinTarget?.id}\`)`,
    '',
    '## Flow Results',
    '',
    '| Flow | Title | Status | Evidence |',
    '| --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.id} | ${r.title} | **${r.status}** | ${r.details.replace(/\|/g, '/')} |`),
    '',
    '## Runtime Health',
    '',
    `- Uncaught page errors: ${pageErrors.length}${pageErrors.length ? `\n${pageErrors.map((e) => `  - ${e}`).join('\n')}` : ''}`,
    `- HTTP 5xx responses: ${serverErrors.length}${serverErrors.length ? `\n${serverErrors.map((e) => `  - ${e}`).join('\n')}` : ''}`,
    `- Native browser dialogs: ${nativeDialogs.length}`,
    '',
    '## Cleanup',
    '',
    ...cleanupLines.map((l) => `- ${l}`),
    '',
  ];
  fs.writeFileSync(REPORT_PATH, `${lines.join('\n')}\n`, 'utf8');
  return counts;
}

async function main() {
  console.log(`v37d-part1 against ${BASE_URL}`);
  await preflight();
  const runStartedAt = new Date().toISOString();
  const browser = await chromium.launch({ headless: HEADLESS });
  let cleanupLines = [];
  try {
    if (!process.env.ONLY || process.env.ONLY.includes('D1')) await flowD1(browser);
    const { context, page } = await newContext(browser, 'customer.lamka');
    try {
      await loginViaUi(page, CUSTOMER_EMAIL, SIM_PASSWORD);
      const only = process.env.ONLY;
      if (!only || only.includes('D2')) await flowD2(page);
      if (!only || only.includes('D3')) await flowD3(page);
      if (!only || only.includes('D4')) await flowD4(page);
      if (!only || only.includes('D5')) await flowD5(page);
      if (!only || only.includes('D6')) await flowD6(page);
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
    cleanupLines = await cleanup(runStartedAt);
  }
  const counts = writeOutputs(runStartedAt, cleanupLines);
  console.log(`\nSUMMARY: ${counts.PASS} PASS / ${counts.WARN} WARN / ${counts.FAIL} FAIL; pageErrors=${pageErrors.length}; http5xx=${serverErrors.length}`);
  if (pageErrors.length) console.log(pageErrors.join('\n'));
  if (serverErrors.length) console.log(serverErrors.join('\n'));
  process.exit(counts.FAIL ? 1 : 0);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
