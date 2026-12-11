import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import QRCode from 'qrcode';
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
