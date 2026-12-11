import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import QRCode from 'qrcode';
import { ean13Svg, normalizeEan13 } from '../../../lib/scanner/ean13';
import { BASE_URL, OUT_DIR, SHOT_DIR, SIM_PASSWORD } from './helpers/env';
import { flow } from './helpers/ledger';
import { hubId, personaClient, planIdBySlug, sb, teardownE2e, verifyTeardown } from './helpers/supabase-verify';

/**
 * v40-S1 Universal POS & QR Scanner suite.
 *  - /q deep-link routing (listing, table, promo, pass landing)
 *  - header scanner: gallery decode of a generated QR PNG + HID wedge (EAN-13)
 *  - event gate: owner admits once, replay is rejected, stranger is forbidden
 *  - staff QR invite claimed in the UI, then the new gate staff can admit
 *  - Verified Counter receipt check rejects unknown receipts
 *  - responsive 390×844 / 1440×900 × light / dark
 *  - bundle isolation: / and /explore load no scanner code, the wasm is self-hosted
 *  - v40-S1b: staff seat guard on invite QR, hub popup skipped on /q links,
 *    review forging blocked, SKU scan + POS barcode plan gates, homepage parity
 * Throwaway `*.qr.e2e@sim.ddoodle.in` accounts; removed in afterAll.
 *
 *   npx playwright test -c tests/e2e/full-sim 13-qr
 */
const CH = 'S1';
const RUN = Date.now().toString(36);
const created: string[] = [];
const createdListings: string[] = [];
const QR_DIR = path.join(OUT_DIR, 'qr');
const fixtures = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'docs/reports/v40s1_qr_fixtures.json'), 'utf8')) as {
  listings: { shop: { id: string }; restaurant: { id: string } };
  skus: string[];
};

let owner: Awaited<ReturnType<typeof makeUser>>;
let eventListingId = '';
let resourceId = '';

test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

async function makeUser(label: string) {
  const email = `${label}-${RUN}.qr.e2e@sim.ddoodle.in`;
  const { data, error } = await sb.auth.admin.createUser({ email, password: SIM_PASSWORD, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser ${email}: ${error?.message}`);
  created.push(data.user.id);
  await sb.from('profiles').update({ full_name: `QR ${label}` }).eq('id', data.user.id);
  const { client } = await personaClient(email);
  return { id: data.user.id, email, client };
}

async function uiLogin(page: Page, email: string, next = '/') {
  await page.goto(`${BASE_URL}/login?next=${encodeURIComponent(next)}`, { waitUntil: 'load' });
  await page.locator('input[type="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(SIM_PASSWORD);
  await page.getByTestId('auth-email-submit-btn').first().click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 90_000 });
  await dismissHub(page);
}

async function dismissHub(page: Page, timeout = 8_000) {
  const hubPick = page.getByTestId('hub-welcome-select-churachandpur');
  await hubPick.waitFor({ state: 'visible', timeout }).catch(() => undefined);
  if (await hubPick.isVisible()) {
    await hubPick.click();
    await expect(hubPick).toBeHidden({ timeout: 10_000 });
  }
}

async function makeTicket(code: string, otp: string) {
  const start = new Date(Date.now() + 3 * 86400000);
  const { error } = await sb.from('resource_bookings').insert({
    booking_code: code,
    hub_id: await hubId(),
    listing_id: eventListingId,
    resource_id: resourceId,
    guest_name: `QR Guest ${code}`,
    start_at: start.toISOString(),
    end_at: new Date(start.getTime() + 3 * 3600000).toISOString(),
    units_booked: 1,
    guests_count: 1,
    total_amount_inr: 100,
    advance_amount_inr: 100,
    balance_due_inr: 0,
    balance_at_venue_inr: 0,
    payment_rail: 'direct_shop_upi',
    booking_status: 'confirmed',
    payment_status: 'paid_direct_confirmed',
    checkin_otp: otp,
  });
  if (error) throw new Error(`ticket ${code}: ${error.message}`);
}

test.beforeAll(async () => {
  fs.mkdirSync(QR_DIR, { recursive: true });
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  owner = await makeUser('owner');
  const { error: subErr } = await sb.from('user_subscriptions').insert({
    user_id: owner.id,
    plan_id: await planIdBySlug('booking_starter'),
    status: 'active',
    starts_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
  });
  if (subErr) throw new Error(`subscription: ${subErr.message}`);
  const hub = await hubId();
  const { data: listing, error } = await sb
    .from('listings')
    .insert({
      title: `QR e2e Gate Night ${RUN}`,
      owner_id: owner.id,
      hub_id: hub,
      status: 'published',
      verification_status: 'approved',
      listing_vertical: 'booking_venue',
      root_key: 'booking_venue',
      category: 'events',
      lat: 24.335,
      lng: 93.699,
      location: 'SRID=4326;POINT(93.699 24.335)',
      custom_tags: ['v40e2e'],
    })
    .select('id')
    .single();
  if (error || !listing) throw new Error(`listing: ${error?.message}`);
  eventListingId = listing.id;
  createdListings.push(listing.id);
  const { data: res, error: rErr } = await sb
    .from('listing_booking_resources')
    .insert({
      listing_id: eventListingId,
      hub_id: hub,
      resource_vertical: 'event_ticket',
      resource_type: 'event_entry',
      name: 'Gate e2e entry',
      booking_unit: 'slot',
      slot_duration_mins: 180,
      total_units: 50,
      base_rate_inr: 100,
      is_active: true,
    })
    .select('id')
    .single();
  if (rErr || !res) throw new Error(`resource: ${rErr?.message}`);
  resourceId = res.id;
});

test.afterAll(async () => {
  if (createdListings.length) {
    for (const table of ['shop_orders', 'pos_register_shifts', 'review_reports', 'reviews', 'merchant_settlements', 'marketplace_products', 'staff_qr_invites', 'staff_delegations', 'listing_shop_profiles']) {
      await sb.from(table).delete().in('listing_id', createdListings);
    }
  }
  if (eventListingId) {
    await sb.from('resource_bookings').delete().eq('listing_id', eventListingId);
    await sb.from('staff_qr_invites').delete().eq('listing_id', eventListingId);
    await sb.from('staff_delegations').delete().eq('listing_id', eventListingId);
    await sb.from('listing_booking_resources').delete().eq('listing_id', eventListingId);
  }
  if (created.length) await sb.from('user_subscriptions').delete().in('user_id', created);
  await teardownE2e(() => undefined, createdListings, created);
  expect(await verifyTeardown(created)).toEqual([]);
  const { count } = await sb.from('listings').select('id', { count: 'exact', head: true }).in('id', createdListings);
  expect(count || 0).toBe(0);
});

test('S1-01 /q deep links route to listing, table, promo and pass landing', async ({ page }) => {
  const shopId = fixtures.listings.shop.id;
  const restId = fixtures.listings.restaurant.id;

  await page.goto(`${BASE_URL}/q/l/${shopId}`);
  await page.waitForURL((u) => u.pathname === `/listing/${shopId}`, { timeout: 60_000 });

  await page.goto(`${BASE_URL}/q/t/${restId}/3`);
  await page.waitForURL((u) => u.pathname === `/listing/${restId}` && u.searchParams.get('table') === '3', { timeout: 60_000 });

  await page.goto(`${BASE_URL}/q/promo/LAMKA50`);
  await page.waitForURL((u) => u.pathname === '/pricing' && u.searchParams.get('promo') === 'LAMKA50', { timeout: 60_000 });
  await expect(page.getByTestId('pricing-pending-promo')).toContainText('LAMKA50');
  expect(await page.evaluate(() => sessionStorage.getItem('dd_pending_promo'))).toBe('LAMKA50');

  await page.goto(`${BASE_URL}/q/e/TKT-NOPE1?o=1234`);
  await expect(page.getByTestId('q-pass-landing')).toHaveAttribute('data-intent', 'event_ticket');
  await expect(page.getByTestId('q-pass-login-btn')).toBeVisible();
  flow(CH, 'S1-01 /q routing', 'PASS', 'listing, table=3, promo stash, anon pass landing');
});

test('S1-02 header scanner decodes a gallery QR PNG and an HID wedge EAN-13', async ({ page }) => {
  const shopId = fixtures.listings.shop.id;
  const png = path.join(QR_DIR, `listing-${RUN}.png`);
  await QRCode.toFile(png, `${BASE_URL}/q/l/${shopId}`, { errorCorrectionLevel: 'H', margin: 4, width: 512 });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE_URL}/explore`, { waitUntil: 'load' });
  await dismissHub(page, 4_000);
  await page.getByTestId('header-scan-btn').first().click();
  await page.getByTestId('scanner-gallery-input').setInputFiles(png);
  await page.waitForURL((u) => u.pathname === `/listing/${shopId}`, { timeout: 60_000 });

  // HID wedge: a USB scanner types the code fast and ends with Enter.
  await page.getByTestId('header-scan-btn').first().click();
  await expect(page.getByTestId('scanner-gallery-input')).toBeAttached();
  await page.waitForTimeout(400);
  const sku = fixtures.skus[0];
  await page.keyboard.type(sku, { delay: 8 });
  await page.keyboard.press('Enter');
  await page.waitForURL((u) => u.pathname === '/explore' && u.searchParams.get('q') === sku, { timeout: 30_000 });
  flow(CH, 'S1-02 header scanner', 'PASS', `gallery QR → /listing; wedge ${sku} → /explore?q=`);
});

test('S1-03 event gate: owner admits once, replay rejected, stranger forbidden', async () => {
  await makeTicket(`TKTQ${RUN}A`.toUpperCase(), '5813');
  const code = `TKTQ${RUN}A`.toUpperCase();

  const wrong = await owner.client.rpc('verify_event_ticket_gate_qr', { p_booking_code: code, p_otp: '0000' });
  expect(wrong.error).toBeNull();
  expect(wrong.data?.code).toBe('wrong_otp');

  const ok = await owner.client.rpc('verify_event_ticket_gate_qr', { p_booking_code: code, p_otp: '5813' });
  expect(ok.error).toBeNull();
  expect(ok.data?.code).toBe('admitted');

  const replay = await owner.client.rpc('verify_event_ticket_gate_qr', { p_booking_code: code, p_otp: '5813' });
  expect(replay.data?.code).toBe('already_admitted');

  const stranger = await makeUser('stranger');
  await makeTicket(`TKTQ${RUN}B`.toUpperCase(), '2468');
  const denied = await stranger.client.rpc('verify_event_ticket_gate_qr', { p_booking_code: `TKTQ${RUN}B`.toUpperCase(), p_otp: '2468' });
  expect(denied.error?.message || '').toMatch(/Forbidden/);

  const { data: secretRead } = await owner.client.from('resource_bookings').select('checkin_otp').eq('booking_code', code).maybeSingle();
  expect(secretRead?.checkin_otp ?? null).toBeNull();
  flow(CH, 'S1-03 event gate RPC', 'PASS', 'wrong_otp → admitted → already_admitted; stranger 42501; plaintext OTP vaulted');
});

test('S1-04 staff QR invite claimed in the UI grants event_gate_scanner', async ({ browser }) => {
  const inv = await owner.client.rpc('create_staff_qr_invite', {
    p_listing_id: eventListingId,
    p_vertical_scopes: ['event_gate_scanner'],
    p_permissions: null,
  });
  expect(inv.error).toBeNull();
  const token = inv.data?.token as string;
  expect(inv.data?.claim_path).toBe(`/q/staff/${token}`);

  const staff = await makeUser('gate');
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await uiLogin(page, staff.email, `/q/staff/${token}`);
  if (!page.url().includes('/q/staff/')) await page.goto(`${BASE_URL}/q/staff/${token}`);
  await expect(page.getByTestId('q-pass-landing')).toHaveAttribute('data-intent', 'staff_invite');
  await dismissHub(page);
  await page.getByTestId('q-pass-verify-btn').click();
  await expect(page.getByTestId('q-pass-result')).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
  await ctx.close();

  const code = `TKTQ${RUN}C`.toUpperCase();
  await makeTicket(code, '7391');
  const admit = await staff.client.rpc('verify_event_ticket_gate_qr', { p_booking_code: code, p_otp: '7391' });
  expect(admit.error).toBeNull();
  expect(admit.data?.code).toBe('admitted');

  const again = await staff.client.rpc('claim_staff_qr_invite', { p_token: token });
  expect(again.data?.ok === true && again.data?.code !== 'already_claimed').toBeFalsy();
  flow(CH, 'S1-04 staff QR invite', 'PASS', 'UI claim → gate staff admits; token single-use');
});

test('S1-05 Verified Counter receipt check rejects unknown receipts', async () => {
  const visitor = await makeUser('buyer');
  const res = await visitor.client.rpc('verify_pos_receipt_for_review', {
    p_listing_id: fixtures.listings.shop.id,
    p_receipt_code: 'RCPT-DOESNOTEXIST',
  });
  expect(res.error).toBeNull();
  expect(res.data?.ok).toBe(false);
  expect(['not_found', 'invalid']).toContain(res.data?.code);
  flow(CH, 'S1-05 verified counter receipt', 'PASS', `unknown receipt → ${res.data?.code}`);
});

test('S1-06 responsive 390/1440 × light/dark: landing + scanner sheet', async ({ browser }) => {
  for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      const ctx = await browser.newContext({ viewport: vp, colorScheme });
      const page = await ctx.newPage();
      const tag = `${vp.width}-${colorScheme}`;

      await page.goto(`${BASE_URL}/q/b/BKQ-${RUN}?o=1234`, { waitUntil: 'load' });
      await expect(page.getByTestId('q-pass-landing')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `landing overflow ${tag}`).toBeLessThanOrEqual(1);
      await page.screenshot({ path: path.join(SHOT_DIR, `s1-landing-${tag}.png`) });

      await page.goto(`${BASE_URL}/`, { waitUntil: 'load' });
      await dismissHub(page, 4_000);
      await page.getByTestId('header-scan-btn').first().click();
      await page.getByTestId('scanner-manual-toggle').click();
      const submit = page.getByTestId('scanner-manual-submit');
      await expect(submit).toBeVisible();
      const box = await submit.boundingBox();
      expect(box?.height || 0, `manual submit target ${tag}`).toBeGreaterThanOrEqual(44);
      const sheetOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(sheetOverflow, `scanner overflow ${tag}`).toBeLessThanOrEqual(1);
      await page.screenshot({ path: path.join(SHOT_DIR, `s1-scanner-${tag}.png`) });
      await ctx.close();
    }
  }
  flow(CH, 'S1-06 responsive', 'PASS', '4 combos, 0 overflow, 44px targets');
});

test('S1-07 bundle isolation: / and /explore ship no scanner code; wasm is self-hosted', async ({ page }) => {
  const scriptBodies: { url: string; hasZxing: boolean }[] = [];
  const wasmUrls: string[] = [];
  page.on('response', async (r) => {
    const url = r.url();
    if (url.endsWith('.wasm')) wasmUrls.push(url);
    if (r.request().resourceType() === 'script' && url.startsWith(BASE_URL)) {
      const body = await r.text().catch(() => '');
      scriptBodies.push({ url, hasZxing: /zxing_reader|prepareZXingModule|BarcodeDetector/.test(body) });
    }
  });

  for (const route of ['/', '/explore']) {
    await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle' });
    await dismissHub(page, 3_000);
  }
  await page.waitForTimeout(1_000);
  const leaked = scriptBodies.filter((s) => s.hasZxing).map((s) => s.url);
  expect(leaked, 'scanner code in public initial bundles').toEqual([]);
  expect(wasmUrls).toEqual([]);

  const png = path.join(QR_DIR, `bundle-${RUN}.png`);
  await QRCode.toFile(png, `${BASE_URL}/q/l/${fixtures.listings.shop.id}`, { margin: 4, width: 400 });
  await page.getByTestId('header-scan-btn').first().click();
  await page.getByTestId('scanner-gallery-input').setInputFiles(png);
  await page.waitForURL((u) => u.pathname.startsWith('/listing/'), { timeout: 60_000 });
  const external = wasmUrls.filter((u) => !u.startsWith(`${BASE_URL}/wasm/`));
  expect(external, 'external wasm fetches').toEqual([]);
  flow(CH, 'S1-07 bundle isolation', 'PASS', `0 scanner bytes on / + /explore; wasm: ${wasmUrls.length ? wasmUrls.join(',') : 'native BarcodeDetector'}`);
});

// ─── v40-S1b ─────────────────────────────────────────────────────────────────

const NO_SEAT_MESSAGE = 'No free staff seats left on your current plan. Upgrade or add a Staff Seats pack first.';

type SimUser = Awaited<ReturnType<typeof makeUser>>;
interface ShopFixture { user: SimUser; listingId: string; subId: string | null; sku: string; productId: string }
const shops: Record<'all' | 'starter' | 'free', ShopFixture> = {} as never;

async function makeShop(label: 'all' | 'starter' | 'free', planSlug: string | null, n: number): Promise<ShopFixture> {
  const user = await makeUser(`shop${label}`);
  let subId: string | null = null;
  if (planSlug) {
    const { data, error } = await sb
      .from('user_subscriptions')
      .insert({
        user_id: user.id,
        plan_id: await planIdBySlug(planSlug),
        status: 'active',
        starts_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
      })
      .select('id')
      .single();
    if (error || !data) throw new Error(`subscription ${planSlug}: ${error?.message}`);
    subId = data.id;
  }
  const hub = await hubId();
  const { data: listing, error } = await sb
    .from('listings')
    .insert({
      title: `QR e2e Shop ${label} ${RUN}`,
      owner_id: user.id,
      hub_id: hub,
      status: 'published',
      verification_status: 'approved',
      listing_vertical: 'shop_catalogue',
      root_key: 'shop_catalogue',
      category: 'shop',
      lat: 24.335,
      lng: 93.699,
      location: 'SRID=4326;POINT(93.699 24.335)',
      custom_tags: ['v40e2e'],
    })
    .select('id')
    .single();
  if (error || !listing) throw new Error(`shop listing: ${error?.message}`);
  createdListings.push(listing.id);
  const prof = await sb.from('listing_shop_profiles').upsert({ listing_id: listing.id, hub_id: hub }, { onConflict: 'listing_id' });
  if (prof.error) throw new Error(`shop profile: ${prof.error.message}`);
  const sku = normalizeEan13(`89${String(Date.now()).slice(-9)}${n}`)!;
  const { data: product, error: pErr } = await sb
    .from('marketplace_products')
    .insert({
      listing_id: listing.id,
      owner_id: user.id,
      title: `QR Rice ${label}`,
      category: 'Groceries & Daily',
      price: 75,
      unit: 'Piece',
      unit_label: '1 kg',
      sku,
      is_published: true,
      is_active: true,
      in_stock: true,
      track_inventory: true,
      stock_quantity: 20,
    })
    .select('id')
    .single();
  if (pErr || !product) throw new Error(`product: ${pErr?.message}`);
  return { user, listingId: listing.id, subId, sku, productId: product.id };
}

async function barcodePng(page: Page, code: string, file: string) {
  const sheet = await page.context().newPage();
  await sheet.setContent(`<body style="margin:0;background:#fff;padding:24px;display:inline-block">${ean13Svg(code, { moduleWidth: 4, height: 160 })}</body>`);
  await sheet.locator('body').screenshot({ path: file });
  await sheet.close();
}

function trackErrors(page: Page, sink: string[]) {
  page.on('pageerror', (e) => sink.push(`pageerror ${e.message.slice(0, 200)}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) sink.push(`console ${m.text().slice(0, 200)}`);
  });
}

async function overflowOf(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

/** Signed-in desk tests start with a hub already chosen so the one-time popup cannot race the clicks. */
async function presetHub(ctx: BrowserContext) {
  await ctx.addInitScript(() => {
    localStorage.setItem('psl_hub_selected', '1');
    localStorage.setItem('psl_active_hub_slug', 'churachandpur');
  });
}

async function openStockDesk(page: Page, listingId: string) {
  await page.goto(`${BASE_URL}/workspace/owner?tab=shop_kitchen&listing=${listingId}`, { waitUntil: 'load' });
  const tab = page.getByRole('button', { name: /^\s*Quick Stock \(/ }).first();
  await tab.click({ timeout: 90_000 });
  await expect(page.getByTestId('inventory-quota-meters')).toBeVisible({ timeout: 45_000 });
}

async function wedge(page: Page, code: string) {
  await page.locator('body').click({ position: { x: 2, y: 2 } });
  await page.keyboard.type(code, { delay: 8 });
  await page.keyboard.press('Enter');
}

test('S1-08 (S1-F1) no free staff seat: invite refused in DB and disabled in the Team tab', async ({ browser }) => {
  // `owner` (booking_starter, 1 seat) used its seat in S1-04.
  const refused = await owner.client.rpc('create_staff_qr_invite', {
    p_listing_id: eventListingId,
    p_vertical_scopes: ['event_gate_scanner'],
    p_permissions: null,
  });
  expect(refused.error?.code).toBe('P0001');
  expect(refused.error?.message).toBe(NO_SEAT_MESSAGE);
  const state = await owner.client.rpc('get_staff_seat_state', { p_listing_id: eventListingId });
  expect(state.data).toMatchObject({ used: 1, limit: 1, has_free_seat: false });

  shops.all = await makeShop('all', 'merchant_all_in_one_starter', 1);
  shops.starter = await makeShop('starter', 'shop_catalogue_starter', 2);
  shops.free = await makeShop('free', null, 3);
  const freeRefused = await shops.free.user.client.rpc('create_staff_qr_invite', {
    p_listing_id: shops.free.listingId,
    p_vertical_scopes: ['enquiries'],
    p_permissions: null,
  });
  expect(freeRefused.error?.message).toBe(NO_SEAT_MESSAGE);
  const allowed = await shops.all.user.client.rpc('create_staff_qr_invite', {
    p_listing_id: shops.all.listingId,
    p_vertical_scopes: ['enquiries'],
    p_permissions: null,
  });
  expect(allowed.error).toBeNull();
  const foreign = await shops.free.user.client.rpc('get_staff_seat_state', { p_listing_id: eventListingId });
  expect(foreign.error?.message || '').toMatch(/Forbidden/);

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await presetHub(ctx);
  const page = await ctx.newPage();
  await uiLogin(page, owner.email);
  await page.goto(`${BASE_URL}/workspace/owner?tab=staff`, { waitUntil: 'load' });
  await expect(page.getByTestId('staff-delegation-manager')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId('staff-qr-seat-hint')).toContainText('1 / 1 seats used', { timeout: 45_000 });
  await expect(page.getByTestId('open-staff-invite-qr-btn')).toBeDisabled();
  await expect(page.getByTestId('open-staff-invite-qr-btn')).toContainText('Show Join Staff QR');
  expect(await overflowOf(page)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.join(SHOT_DIR, 's1b-team-no-seat.png') });
  await ctx.close();
  flow(CH, 'S1-08 staff seat guard', 'PASS', 'P0001 for full + free owners; allowed with a free seat; button disabled with 1/1 hint');
});

test('S1-09 (S1-F2) brand-new visitor on a /q table link gets no hub popup', async ({ browser }) => {
  const restId = fixtures.listings.restaurant.id;
  const popup = (p: Page) => p.getByTestId('hub-welcome-select-churachandpur');

  const control = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const c = await control.newPage();
  await c.goto(`${BASE_URL}/explore`, { waitUntil: 'load' });
  await expect(popup(c)).toBeVisible({ timeout: 30_000 });
  await control.close();

  for (const link of [`/q/l/${restId}?t=menu&table=3`, `/q/t/${restId}/3`, `/q/b/BKQ-${RUN}?o=1234`]) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE_URL}${link}`, { waitUntil: 'load' });
    if (!link.startsWith('/q/b/')) {
      await page.waitForURL((u) => u.pathname === `/listing/${restId}` && u.searchParams.get('table') === '3', { timeout: 60_000 });
    }
    await page.waitForTimeout(6_000);
    await expect(popup(page), link).toHaveCount(0);
    if (!link.startsWith('/q/b/')) {
      expect(await page.evaluate(() => localStorage.getItem('psl_active_hub_slug'))).toBe('churachandpur');
      await page.goto(`${BASE_URL}/explore`, { waitUntil: 'load' });
      await page.waitForTimeout(4_000);
      await expect(popup(page), `${link} then /explore`).toHaveCount(0);
    }
    await ctx.close();
  }
  flow(CH, 'S1-09 /q hub popup', 'PASS', '0 popups on listing/table/pass links; hub remembered; control /explore still asks');
});

test('S1-10 (S1-F3) verified review fields cannot be forged; a real POS receipt earns the badge', async ({ page }) => {
  const shop = shops.all;
  const sale = await shop.user.client.rpc('create_pos_counter_sale', {
    p_listing_id: shop.listingId,
    p_vertical_mode: 'shop',
    p_items: [{ product_id: shop.productId, title: 'QR Rice all', sku: shop.sku, qty: 1, unit_price_inr: 75, is_custom: false }],
    p_payment_method: 'cash',
    p_cash_tendered_inr: 75,
  });
  expect(sale.error).toBeNull();
  const receipt = String(sale.data?.receipt_code || '');
  expect(receipt.length).toBeGreaterThan(3);

  const buyer = await makeUser('forger');
  const forged = {
    verified_purchase_source: 'pos_counter',
    verified_receipt_code: receipt,
    verified_at: new Date().toISOString(),
    is_verified_customer: true,
  };
  const ins = await buyer.client
    .from('reviews')
    .insert({ listing_id: shop.listingId, user_id: buyer.id, reviewer_name: 'Forger', author_name: 'Forger', rating: 4, comment: 'direct insert', ...forged })
    .select('id')
    .single();
  expect(ins.error).toBeNull();
  const reviewId = ins.data!.id as string;
  const read = async () => (await sb.from('reviews').select('*').eq('id', reviewId).single()).data!;
  const clean = { verified_purchase_source: null, verified_receipt_code: null, verified_at: null, is_verified_customer: false };
  expect(await read()).toMatchObject(clean);

  await buyer.client.from('reviews').update({ ...forged, owner_reply: 'forged reply', is_flagged: true }).eq('id', reviewId);
  expect(await read()).toMatchObject({ ...clean, owner_reply: null });
  expect((await read()).is_flagged).not.toBe(true);

  // The listing owner may reply but may not rewrite the customer's rating or text.
  await shop.user.client.from('reviews').update({ rating: 1, comment: 'rewritten', owner_reply: 'Thank you' }).eq('id', reviewId);
  expect(await read()).toMatchObject({ rating: 4, comment: 'direct insert', owner_reply: 'Thank you' });

  // Trusted RPCs still write their own columns.
  const reporter = await makeUser('reporter');
  const rep = await reporter.client.rpc('report_review_i4', { p_review_id: reviewId, p_reason: 'spam_fake' });
  expect(rep.error).toBeNull();
  expect(await read()).toMatchObject({ is_flagged: true, flag_reason: 'spam_fake' });
  const flagged = await shop.user.client.rpc('flag_listing_review', { p_review_id: reviewId, p_reason: 'owner flag test' });
  expect(flagged.error).toBeNull();
  expect(await read()).toMatchObject({ is_flagged: true, flag_reason: 'owner flag test' });
  const replied = await shop.user.client.rpc('reply_to_review_i4', { p_review_id: reviewId, p_reply_text: 'Thanks again' });
  expect(replied.error).toBeNull();
  expect((await read()).owner_reply).toBe('Thanks again');

  const verified = await buyer.client.rpc('submit_verified_counter_review', {
    p_listing_id: shop.listingId,
    p_rating: 5,
    p_comment: 'bought at the counter',
    p_reviewer_name: 'Counter Buyer',
    p_receipt_code: receipt,
  });
  expect(verified.error).toBeNull();
  expect(await read()).toMatchObject({ verified_purchase_source: 'pos_counter', verified_receipt_code: receipt.toUpperCase(), is_verified_customer: true });

  await page.goto(`${BASE_URL}/listing/${shop.listingId}?tab=reviews&hub=churachandpur&qr=1`, { waitUntil: 'load' });
  const badge = page.getByText('Verified Counter Buyer', { exact: true }).first();
  await badge.scrollIntoViewIfNeeded({ timeout: 90_000 });
  await expect(badge).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, 's1b-verified-badge.png') });
  flow(CH, 'S1-10 review integrity', 'PASS', `forged fields dropped; ${receipt} → Verified Counter Buyer; report/flag/reply RPCs still work`);
});

test('S1-11 inventory_sku_scan: gallery barcode fills SKU, quick check restocks, free tier locked', async ({ browser }) => {
  for (const key of ['starter', 'all'] as const) {
    const shop = shops[key];
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await presetHub(ctx);
    const page = await ctx.newPage();
    await uiLogin(page, shop.user.email);
    await openStockDesk(page, shop.listingId);

    const png = path.join(QR_DIR, `sku-${key}-${RUN}.png`);
    await barcodePng(page, shop.sku, png);
    await page.getByTestId('sku-quick-check-btn').click();
    await page.getByTestId('scanner-gallery-input').setInputFiles(png);
    await expect(page.getByTestId('sku-quick-card')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId('sku-quick-price')).toHaveText('₹75');
    await expect(page.getByTestId('sku-quick-status')).toHaveText('Published');
    await expect(page.getByTestId('sku-quick-scanner')).toHaveCount(0, { timeout: 15_000 });
    const stockNow = async () => Number((await sb.from('marketplace_products').select('stock_quantity').eq('id', shop.productId).single()).data?.stock_quantity);
    let expected = await stockNow();
    for (const delta of [1, 5, 10]) {
      await page.getByTestId(`sku-quick-add-${delta}`).click();
      expected += delta;
      await expect(page.getByTestId('sku-quick-stock')).toHaveText(`Stock: ${expected}`);
      expect(await stockNow()).toBe(expected);
    }
    expect(await overflowOf(page)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOT_DIR, `s1b-quick-stock-${key}.png`) });

    // Add Product: the gallery barcode fills the SKU field and it is saved.
    const newSku = normalizeEan13(`88${shop.sku.slice(2, 12)}`)!;
    const newPng = path.join(QR_DIR, `sku-new-${key}-${RUN}.png`);
    await barcodePng(page, newSku, newPng);
    await page.getByRole('button', { name: 'Add Product', exact: true }).first().click();
    await page.getByPlaceholder('e.g. Organic Hill Honey (500g Glass Jar)').fill(`QR Scanned ${key}`);
    await page.getByTestId('sku-field-scan-btn').click();
    await page.getByTestId('scanner-gallery-input').setInputFiles(newPng);
    await expect(page.getByTestId('shop-product-sku-input')).toHaveValue(newSku, { timeout: 45_000 });
    await expect(page.getByTestId('sku-field-scanner')).toHaveCount(0, { timeout: 15_000 });
    await page.getByRole('button', { name: 'Save Product', exact: true }).click();
    await page.getByRole('button', { name: 'Add Product', exact: true }).last().click();
    await expect
      .poll(async () => (await sb.from('marketplace_products').select('sku').eq('listing_id', shop.listingId).eq('title', `QR Scanned ${key}`).maybeSingle()).data?.sku, { timeout: 30_000 })
      .toBe(newSku);
    await ctx.close();
  }

  // Staff on the Quick Stock desk use the owner's entitlement.
  const invite = await shops.all.user.client.rpc('create_staff_qr_invite', {
    p_listing_id: shops.all.listingId,
    p_vertical_scopes: ['kitchen_shop_stock'],
    p_permissions: null,
  });
  expect(invite.error).toBeNull();
  const stocker = await makeUser('stocker');
  const claim = await stocker.client.rpc('claim_staff_qr_invite', { p_token: invite.data.token });
  expect(claim.error).toBeNull();
  const staffCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await presetHub(staffCtx);
  const sp = await staffCtx.newPage();
  await uiLogin(sp, stocker.email);
  await sp.goto(`${BASE_URL}/workspace/staff`, { waitUntil: 'load' });
  await sp.getByTestId('staff-quick-card-quick-stock').click({ timeout: 90_000 });
  await sp.getByTestId('sku-quick-check-btn').click({ timeout: 45_000 });
  await sp.getByTestId('scanner-gallery-input').setInputFiles(path.join(QR_DIR, `sku-all-${RUN}.png`));
  await expect(sp.getByTestId('sku-quick-card')).toBeVisible({ timeout: 45_000 });
  await expect(sp.getByTestId('sku-quick-scanner')).toHaveCount(0, { timeout: 15_000 });
  const before = Number((await sb.from('marketplace_products').select('stock_quantity').eq('id', shops.all.productId).single()).data?.stock_quantity);
  await sp.getByTestId('sku-quick-add-1').click();
  await expect(sp.getByTestId('sku-quick-stock')).toHaveText(`Stock: ${before + 1}`);
  await expect
    .poll(async () => Number((await sb.from('marketplace_products').select('stock_quantity').eq('id', shops.all.productId).single()).data?.stock_quantity))
    .toBe(before + 1);
  await staffCtx.close();

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await presetHub(ctx);
  const page = await ctx.newPage();
  await uiLogin(page, shops.free.user.email);
  await openStockDesk(page, shops.free.listingId);
  await expect(page.getByTestId('sku-quick-check-locked')).toHaveAttribute('href', '/pricing');
  await expect(page.getByTestId('sku-quick-check-btn')).toHaveCount(0);
  await page.getByRole('button', { name: /^\s*Edit\s*$/ }).first().click();
  await expect(page.getByTestId('sku-field-scan-locked')).toBeVisible();
  await expect(page.getByTestId('sku-field-scan-btn')).toHaveCount(0);
  await page.screenshot({ path: path.join(SHOT_DIR, 's1b-sku-locked-free.png') });
  await ctx.close();
  flow(CH, 'S1-11 SKU scan', 'PASS', 'starter + all-in-one: scan → price/status, +1/+5/+10, SKU saved; staff restock; free tier locked');
});

test('S1-12 pos_barcode_billing gates the camera button and the HID wedge', async ({ browser }) => {
  // Shop Starter has no POS; grant POS only, so barcode billing stays off.
  const { error } = await sb.from('user_subscriptions').update({ entitlement_overrides: { features: { can_use_pos: true } } }).eq('id', shops.starter.subId!);
  expect(error).toBeNull();

  for (const [key, allowed] of [['starter', false], ['all', true]] as const) {
    const shop = shops[key];
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await presetHub(ctx);
    const page = await ctx.newPage();
    await uiLogin(page, shop.user.email);
    await page.goto(`${BASE_URL}/workspace/pos?listing=${shop.listingId}`, { waitUntil: 'load' });
    const camera = page.getByTestId('pos-camera-scan-btn');
    const locked = page.getByTestId('pos-camera-scan-locked');
    await expect(allowed ? camera : locked).toBeVisible({ timeout: 90_000 });
    await expect(allowed ? locked : camera).toHaveCount(0);
    const charge = page.getByTestId('pos-charge-btn').filter({ visible: true }).first();
    await expect(charge).toContainText('Add Items to Bill');
    await page.waitForTimeout(1_500);
    await wedge(page, shop.sku);
    if (allowed) {
      await expect(charge).toContainText('Charge', { timeout: 20_000 });
    } else {
      await page.waitForTimeout(2_000);
      await expect(charge).toContainText('Add Items to Bill');
    }
    await page.screenshot({ path: path.join(SHOT_DIR, `s1b-pos-${key}.png`) });
    await ctx.close();
  }
  flow(CH, 'S1-12 POS barcode gate', 'PASS', 'false → locked pill, wedge ignored; true → camera button, wedge adds the item');
});

test('S1-13 homepage plan cards carry the same QR features as the plans (0 overflow, 0 errors)', async ({ browser }) => {
  const keys = ['counter_qr_posters', 'inventory_sku_scan', 'pos_barcode_billing', 'qr_checkin_gate'];
  const { data: plans } = await sb
    .from('subscription_plans')
    .select('slug, features')
    .eq('is_active', true)
    .eq('is_featured', true)
    .eq('is_public_comparison', true)
    .eq('target_scope', 'public');
  const expected = new Map((plans || []).map((p) => [p.slug as string, keys.filter((k) => (p.features as Record<string, unknown>)?.[k] === true)]));

  for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const ctx = await browser.newContext({ viewport: vp });
    const page = await ctx.newPage();
    const errors: string[] = [];
    trackErrors(page, errors);
    await page.goto(`${BASE_URL}/?hub=churachandpur&qr=1`, { waitUntil: 'load' });
    const strip = page.getByTestId('landing-featured-plans-strip');
    await strip.scrollIntoViewIfNeeded({ timeout: 90_000 });
    let checked = 0;
    for (const [slug, flags] of expected) {
      if (!flags.length) continue;
      const got = await strip.getByTestId(`landing-plan-qr-perks-${slug}`).locator('li').evaluateAll((els) => els.map((e) => e.getAttribute('data-perk')));
      expect(got.sort(), `${slug} ${vp.width}`).toEqual([...flags].sort());
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
    expect(await overflowOf(page), `home ${vp.width}`).toBeLessThanOrEqual(1);
    await strip.screenshot({ path: path.join(SHOT_DIR, `s1b-home-plans-${vp.width}.png`) });

    await page.goto(`${BASE_URL}/pricing`, { waitUntil: 'load' });
    await expect(page.getByText('Inventory SKU Barcode Scan & Restock').first()).toBeAttached({ timeout: 90_000 });
    await expect(page.getByText('POS Barcode Billing (camera + USB scanner)').first()).toBeAttached();
    expect(await overflowOf(page), `pricing ${vp.width}`).toBeLessThanOrEqual(1);
    expect(errors, `errors ${vp.width}`).toEqual([]);
    await ctx.close();
  }
  flow(CH, 'S1-13 homepage plan parity', 'PASS', `${[...expected].filter(([, f]) => f.length).length} featured plans match; 390 + 1440, 0 overflow, 0 errors`);
});

test('S1-14 repeat staff QR invite adds desks to active staff without using another seat', async () => {
  const { user: shopOwner, listingId } = shops.all;
  const mint = async (scope: string, perms: string[] | null = null) => {
    const { data, error } = await shopOwner.client.rpc('create_staff_qr_invite', {
      p_listing_id: listingId,
      p_vertical_scopes: [scope],
      p_permissions: perms,
    });
    expect(error).toBeNull();
    return data.token as string;
  };
  const claim = async (who: SimUser, token: string) => {
    const { error } = await who.client.rpc('claim_staff_qr_invite', { p_token: token });
    expect(error).toBeNull();
  };
  const rowOf = async (who: SimUser) =>
    (await sb.from('staff_delegations').select('status, vertical_scopes, permissions').eq('listing_id', listingId).eq('staff_id', who.id).single()).data!;
  const seatsUsed = async () => (await shopOwner.client.rpc('get_staff_seat_state', { p_listing_id: listingId })).data.used as number;

  const stocker = (await sb.from('staff_delegations').select('staff_id').eq('listing_id', listingId).single()).data!.staff_id as string;
  const { data: stockerAuth } = await sb.auth.admin.getUserById(stocker);
  const qrStaff: SimUser = { id: stocker, email: stockerAuth.user!.email!, client: (await personaClient(stockerAuth.user!.email!)).client };
  const listStaff = await makeUser('liststaff');
  const leaver = await makeUser('leaver');

  // Invites are minted while seats are free; the plan (3 seats) is full when they are claimed.
  const forList = await mint('orders', ['can_reply_reviews']);
  const forQr = await mint('orders');
  const forLeaver = await mint('enquiries');
  for (const [who, scope] of [[listStaff, 'enquiries'], [leaver, 'print_ops']] as const) {
    const { error } = await sb.from('staff_delegations').insert({
      listing_id: listingId,
      staff_id: who.id,
      status: 'active',
      vertical_scopes: [scope],
      permissions: { can_reply_enquiries: true, can_reply_reviews: false },
    });
    expect(error).toBeNull();
  }
  expect(await seatsUsed()).toBe(3);

  // Added by name (list of desks) and joined by QR (map of desks) both keep Desk A.
  await claim(listStaff, forList);
  const listRow = await rowOf(listStaff);
  expect(listRow.vertical_scopes).toEqual(['enquiries', 'orders']);
  expect(listRow.permissions).toMatchObject({ can_reply_enquiries: true, can_reply_reviews: true });
  await claim(qrStaff, forQr);
  expect((await rowOf(qrStaff)).vertical_scopes).toEqual({ kitchen_shop_stock: true, orders: true });
  expect(await seatsUsed()).toBe(3);

  // A revoked member rejoins with the new invite only.
  const revoke = await sb.from('staff_delegations').update({ status: 'revoked' }).eq('listing_id', listingId).eq('staff_id', leaver.id);
  expect(revoke.error).toBeNull();
  await claim(leaver, forLeaver);
  const back = await rowOf(leaver);
  expect(back.status).toBe('active');
  expect(back.vertical_scopes).toEqual({ enquiries: true });
  expect(back.permissions).toEqual([]);
  flow(CH, 'S1-14 repeat staff invite', 'PASS', 'list + map staff keep Desk A and gain Desk B; seats stay 3/3; revoked desks do not return');
});
