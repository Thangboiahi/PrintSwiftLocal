#!/usr/bin/env node
/**
 * DD oodle — Pass v37d-part2 Customer Bookings, Inter-City Bus, Pick N Drop
 * Dispatch & Final Launch Verification — Live Local Playwright run.
 *
 * Every customer booking, seat selection, ride request and driver accept /
 * OTP / POD transition runs in real headless Chromium against BASE_URL.
 * The Supabase service key is used ONLY for pre-flight seeding, DB assertions,
 * payment-desk approval (fulfill_payment_intent) and post-run cleanup.
 * Owner / mediator access goes through persona-scoped RLS sessions.
 *
 * Usage: node scripts/run-v37d-part2-ui.mjs
 * Env:   BASE_URL, SIM_PASSWORD, HEADLESS=false, KEEP_SIM_DATA=true, ONLY=D7,D8,D12
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'docs', 'reports', 'v37_sim_manifest.json');
const REPORT_PATH = path.join(ROOT_DIR, 'docs', 'reports', 'v37d_part2_transport_booking_report.md');
const SHOT_DIR = path.join(ROOT_DIR, 'test-results', 'v37d-part2');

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
const RUN_TAG = 'v37d-part2';
const HUB_ID = 'beee2391-297b-4ba6-8927-f216c4852055';
const CUSTOMER = { id: '8f7808cd-8151-4f19-9c4a-2102c6b06296', email: 'customer.lamka@sim.ddoodle.in' };
const OWNER_TURF = { id: '1a72e285-d886-4155-a964-95fa027634a3', email: 'owner.turf@sim.ddoodle.in' };
const OWNER_BUS = { id: '677061ad-ff81-4bcd-b0a6-e09334002710', email: 'owner.bus@sim.ddoodle.in' };
const DRIVER = { id: 'ea4ada5a-800b-46a7-a086-52cd8dd33be1', profileId: '61d4bc34-2768-48b8-9afb-becbc8d8864a', email: 'driver.pnd@sim.ddoodle.in' };
const MEDIATOR_EMAIL = 'mediator.lamka@sim.ddoodle.in';
const TURF = { listingId: '1782bb39-9595-45c7-98e7-9b6965b08506', resourceId: '50032eda-b7e6-4de9-aee1-7105dc79b246' };
const BUS_LISTING_ID = 'd142b2e3-948a-4e83-8614-19c314c8a40c';
const ROUTE_A_NAME = 'Lamka → Imphal Morning AC';
const ROUTE_B_NAME = 'Lamka → Aizawl Sumo Express';

function istYmd(offsetDays = 0) {
  const d = new Date(Date.now() + 5.5 * 3600 * 1000 + offsetDays * 86400000);
  return d.toISOString().slice(0, 10);
}
const TOMORROW = istYmd(1);
const inr = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const randomUtr = () => `${Date.now()}`.slice(-10) + String(Math.floor(Math.random() * 90) + 10);
const bodyText = async (loc) => ((await loc.textContent().catch(() => '')) || '').replace(/\s+/g, ' ');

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
  context.setDefaultNavigationTimeout(300000);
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
  await emailInput.waitFor({ state: 'visible', timeout: 180000 });
  await emailInput.fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByTestId('auth-email-submit-btn').click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 180000 });
  await page.waitForLoadState('load');
}

async function nativeControlCount(page) {
  return page.evaluate(
    () =>
      document.querySelectorAll('select, input[type="date"], input[type="datetime-local"], input[type="time"]').length
  );
}

function buildRouteAMatrix() {
  const cells = [];
  for (let c = 0; c < 4; c++) cells.push({ row: 0, col: c, cell_type: 'pathway', seat_label: '', price_inr: 0 });
  cells.push({ row: 0, col: 4, cell_type: 'driver', seat_label: 'Driver', price_inr: 0 });
  for (let r = 1; r <= 3; r++) {
    const letters = ['A', 'B', null, 'C', 'D'];
    letters.forEach((L, c) => {
      if (!L) return cells.push({ row: r, col: c, cell_type: 'pathway', seat_label: '', price_inr: 0 });
      const front = r === 1;
      const window = L === 'A' || L === 'D';
      cells.push({ row: r, col: c, cell_type: 'seat', seat_label: `${r}${L}`, price_inr: front || window ? 450 : 350 });
    });
  }
  return cells;
}

// ─── Pre-flight (service key) ───────────────────────────────────────────────
async function preflight() {
  const pf = state.preflight;
  pf.tomorrow = TOMORROW;

  // Customer
  const { data: cust } = await sb.from('profiles').select('id, full_name, phone, onboarding_completed_at').eq('id', CUSTOMER.id).maybeSingle();
  if (!cust) throw new Error('customer.lamka profile missing — run v37d-part1 first');
  await sb.auth.admin.updateUserById(CUSTOMER.id, { password: SIM_PASSWORD, email_confirm: true });
  if (!cust.phone || !cust.onboarding_completed_at) {
    await sb.from('profiles').update({ phone: cust.phone || '+919862000437', onboarding_completed_at: cust.onboarding_completed_at || new Date().toISOString() }).eq('id', CUSTOMER.id);
  }
  pf.customer = { id: CUSTOMER.id, name: cust.full_name, phone: cust.phone || '+919862000437' };

  // Elim Arena turf
  const { data: lst } = await sb.from('listings').select('booking_enabled, booking_mode, status').eq('id', TURF.listingId).single();
  if (!lst.booking_enabled) await sb.from('listings').update({ booking_enabled: true, booking_mode: lst.booking_mode === 'none' ? 'slot_hourly' : lst.booking_mode }).eq('id', TURF.listingId);
  const { data: res0 } = await sb.from('listing_booking_resources').select('base_rate_inr, peak_rate_inr, advance_percent, deposit_percent, is_active').eq('id', TURF.resourceId).single();
  const resPatch = {};
  if (Number(res0.base_rate_inr) !== 800) Object.assign(resPatch, { base_rate_inr: 800, base_hourly_rate_inr: 800 });
  if (Number(res0.peak_rate_inr) !== 1200) Object.assign(resPatch, { peak_rate_inr: 1200, peak_hourly_rate_inr: 1200 });
  if (res0.advance_percent !== 50 || res0.deposit_percent !== 50) Object.assign(resPatch, { advance_percent: 50, deposit_percent: 50 });
  if (!res0.is_active) resPatch.is_active = true;
  if (Object.keys(resPatch).length) {
    const { error } = await sb.from('listing_booking_resources').update(resPatch).eq('id', TURF.resourceId);
    if (error) throw new Error(`turf resource patch: ${error.message}`);
  }
  pf.turf = { before: res0, patched: resPatch, bookingEnabledWas: lst.booking_enabled };
  // Zero conflicting active test bookings tomorrow
  const { data: conflicts } = await sb
    .from('resource_bookings')
    .select('id, booking_code, booking_status, customer_id')
    .eq('resource_id', TURF.resourceId)
    .eq('booking_date', TOMORROW)
    .in('booking_status', ['pending_payment', 'confirmed', 'checked_in', 'blocked']);
  const ours = (conflicts || []).filter((b) => b.customer_id === CUSTOMER.id);
  if (ours.length) {
    const ids = ours.map((b) => b.id);
    await sb.from('merchant_settlements').delete().in('resource_booking_id', ids);
    await sb.from('vertical_order_customer_otps').delete().eq('order_table', 'resource_bookings').in('order_id', ids);
    await sb.from('resource_bookings').delete().in('id', ids);
  }
  pf.turf.conflictsTomorrow = (conflicts || []).length;
  pf.turf.removedStaleTestBookings = ours.length;
  pf.turf.entitlement = (await sb.rpc('has_active_booking_entitlement', { p_listing_id: TURF.listingId, p_vertical: 'booking_venue' })).data;

  // Bus routes: remove leftovers from a previous aborted v37d-part2 run, then seed one clean set
  const { data: busListing } = await sb.from('listings').select('hub_id').eq('id', BUS_LISTING_ID).single();
  const busHub = busListing?.hub_id || HUB_ID;
  const { data: oldRoutes } = await sb.from('bus_routes').select('id').eq('listing_id', BUS_LISTING_ID).in('route_name', [ROUTE_A_NAME, ROUTE_B_NAME]);
  if (oldRoutes?.length) {
    const rids = oldRoutes.map((r) => r.id);
    const { data: oldTix } = await sb.from('bus_ticket_bookings').select('id').in('route_id', rids);
    if (oldTix?.length) await sb.from('payment_intents').delete().in('bus_ticket_booking_id', oldTix.map((t) => t.id));
    await sb.from('bus_routes').delete().in('id', rids);
  }
  const matrix = buildRouteAMatrix();
  const seatCount = matrix.filter((c) => c.cell_type === 'seat').length;
  const { data: routeA, error: raErr } = await sb
    .from('bus_routes')
    .insert({
      listing_id: BUS_LISTING_ID,
      hub_id: busHub,
      route_name: ROUTE_A_NAME,
      origin_city: 'Churachandpur (Lamka)',
      destination_city: 'Imphal',
      vehicle_category: 'ac_bus',
      seat_layout: '2x2_32',
      total_seats: seatCount,
      base_fare_inr: 350,
      estimated_duration_mins: 180,
      boarding_points: [{ name: 'Tuibuang Bus Counter', landmark: 'Near Tuibuang Market' }],
      dropping_points: [{ name: 'Imphal Khwairamband' }],
      amenities: ['AC'],
      is_active: true,
      seat_pricing_mode: 'per_seat',
      seat_matrix_rows: 4,
      seat_matrix_cols: 5,
      seat_matrix_json: matrix,
    })
    .select('id')
    .single();
  if (raErr) throw new Error(`route A seed: ${raErr.message}`);
  const { data: schedA, error: saErr } = await sb
    .from('bus_schedules')
    .insert({
      route_id: routeA.id,
      listing_id: BUS_LISTING_ID,
      hub_id: busHub,
      travel_date: TOMORROW,
      departure_time: '07:00:00',
      arrival_time: '10:00:00',
      fare_inr: 350,
      total_seats: seatCount,
      blocked_seats: ['1C', '1D'],
      status: 'scheduled',
      seat_pricing_mode: 'per_seat',
      seat_matrix_snapshot: matrix,
      notes: RUN_TAG,
    })
    .select('id')
    .single();
  if (saErr) throw new Error(`schedule A seed: ${saErr.message}`);
  const { data: routeB, error: rbErr } = await sb
    .from('bus_routes')
    .insert({
      listing_id: BUS_LISTING_ID,
      hub_id: busHub,
      route_name: ROUTE_B_NAME,
      origin_city: 'Churachandpur (Lamka)',
      destination_city: 'Aizawl',
      vehicle_category: 'sumo_cruiser',
      seat_layout: 'counter_quota',
      total_seats: 10,
      base_fare_inr: 600,
      estimated_duration_mins: 420,
      boarding_points: [{ name: 'Lamka Sumo Stand', landmark: 'Tedim Road' }],
      dropping_points: [{ name: 'Aizawl Chanmari' }],
      amenities: [],
      is_active: true,
      seat_pricing_mode: 'per_person',
      seat_matrix_json: [],
    })
    .select('id')
    .single();
  if (rbErr) throw new Error(`route B seed: ${rbErr.message}`);
  const { data: schedB, error: sbErr } = await sb
    .from('bus_schedules')
    .insert({
      route_id: routeB.id,
      listing_id: BUS_LISTING_ID,
      hub_id: busHub,
      travel_date: TOMORROW,
      departure_time: '06:00:00',
      arrival_time: '13:00:00',
      fare_inr: 600,
      total_seats: 10,
      blocked_seats: [],
      status: 'scheduled',
      seat_pricing_mode: 'per_person',
      seat_matrix_snapshot: [],
      notes: RUN_TAG,
    })
    .select('id')
    .single();
  if (sbErr) throw new Error(`schedule B seed: ${sbErr.message}`);
  state.created.busRouteIds = [routeA.id, routeB.id];
  pf.bus = { hubId: busHub, routeA: routeA.id, scheduleA: schedA.id, seatCountA: seatCount, routeB: routeB.id, scheduleB: schedB.id };

  // Pick N Drop driver
  const { data: drv } = await sb.from('drivers').select('id, profile_id, hub_id, vehicle_type, kyc_status, kyc_verified, is_online, is_active').eq('id', DRIVER.id).single();
  const drvPatch = {};
  if (drv.kyc_status !== 'verified') Object.assign(drvPatch, { kyc_status: 'verified', kyc_verified: true });
  if (!drv.is_online) drvPatch.is_online = true;
  if (!drv.is_active) drvPatch.is_active = true;
  if (Object.keys(drvPatch).length) await sb.from('drivers').update(drvPatch).eq('id', DRIVER.id);
  await sb.auth.admin.updateUserById(DRIVER.profileId, { password: SIM_PASSWORD, email_confirm: true });
  const { data: activeJobs } = await sb.from('delivery_orders').select('id').eq('driver_id', DRIVER.id).not('status', 'in', '(completed,cancelled)');
  pf.driver = { ...drv, patched: drvPatch, activeJobs: (activeJobs || []).length };
  const fleetSlug = { auto: 'e_rickshaw', car: 'mini_van', sedan: 'mini_van', suv: 'mini_van', bike: 'two_wheeler', scooter: 'two_wheeler' }[drv.vehicle_type] || drv.vehicle_type;
  pf.driver.fleetSlug = fleetSlug;

  // Mediator persona (sim) — needed for mediator_* RPCs (they require auth.uid())
  let { data: med } = await sb.from('profiles').select('id, role').eq('email', MEDIATOR_EMAIL).maybeSingle();
  if (!med) {
    const { data, error } = await sb.auth.admin.createUser({ email: MEDIATOR_EMAIL, password: SIM_PASSWORD, email_confirm: true, user_metadata: { full_name: 'Lamka Sim Mediator' } });
    if (error) throw new Error(`mediator createUser: ${error.message}`);
    med = await poll(async () => (await sb.from('profiles').select('id, role').eq('id', data.user.id).maybeSingle()).data, { tries: 10 });
    pf.mediatorCreated = true;
  } else {
    await sb.auth.admin.updateUserById(med.id, { password: SIM_PASSWORD, email_confirm: true });
    pf.mediatorCreated = false;
  }
  if (med.role !== 'mediator') {
    const { error } = await sb.from('profiles').update({ role: 'mediator', full_name: 'Lamka Sim Mediator', default_hub_id: HUB_ID, onboarding_completed_at: new Date().toISOString() }).eq('id', med.id);
    if (error) throw new Error(`mediator role: ${error.message}`);
  }
  pf.mediator = { id: med.id, email: MEDIATOR_EMAIL };
  console.log('Pre-flight:', JSON.stringify(pf));
}

async function submitUtrInPaymentModal(page, label) {
  const modal = page.getByTestId('universal-payment-modal');
  await modal.waitFor({ state: 'visible', timeout: 180000 });
  const manualTab = page.getByTestId('payment-tab-manual-upi');
  if (await manualTab.isVisible().catch(() => false)) await manualTab.click();
  const utr = randomUtr();
  await page.getByTestId('payment-utr-input').click();
  await page.getByTestId('payment-utr-input').fill(utr);
  await shot(page, `${label}-payment`);
  await page.getByTestId('payment-submit-proof-btn').click();
  return utr;
}

async function loadTurfAvailability(page) {
  let latest = null;
  const onResp = async (r) => {
    if (r.url().includes('/api/bookings/availability') && r.status() === 200 && r.url().includes(TOMORROW)) {
      latest = await r.json().catch(() => latest);
    }
  };
  page.on('response', onResp);
  try {
    await page.goto(`${BASE_URL}/listing/${TURF.listingId}/book?checkIn=${TOMORROW}`, { waitUntil: 'load', timeout: 240000 });
    const got = await poll(async () => latest, { tries: 120, delay: 1000 });
    if (!got) throw new Error('availability response never arrived');
    await page.waitForTimeout(500);
    return got;
  } finally {
    page.off('response', onResp);
  }
}

// ─── FLOW-D7 Sports Turf Customer Booking ───────────────────────────────────
async function flowD7(page) {
  const notes = [];
  const ev = (state.flows.d7 = {});
  try {
    const avail = await loadTurfAvailability(page);
    if (await page.getByTestId('booking-gate-notice').isVisible().catch(() => false)) throw new Error('booking gate notice shown');
    const slots = avail.slots || avail.data?.slots || [];
    const slot = slots.find((s) => s.isAvailable && !s.isPeak);
    if (!slot) throw new Error(`no available off-peak slot tomorrow (${slots.length} slots)`);
    ev.slotLabel = slot.label;
    ev.slotRate = slot.rateInr;
    const slotBtn = page.locator('form button', { hasText: slot.label }).first();
    await slotBtn.click();
    const summary = await bodyText(page.locator('body'));
    const rateOk = summary.includes('₹800');
    const depositOk = /Advance via Escrow \(50%\)/.test(summary) && summary.includes('₹400');
    const submit = page.getByTestId('booking-submit-btn');
    const submitText = await bodyText(submit);
    ev.submitText = submitText;
    notes.push(`slot ${slot.label} rate ${inr(slot.rateInr)} (UI ₹800:${rateOk}), 50% deposit ₹400 shown:${depositOk}, CTA "${submitText.trim()}"`);
    ev.nativeControls = await nativeControlCount(page);
    await shot(page, 'd7-quote');
    await submit.click();
    ev.utr = await submitUtrInPaymentModal(page, 'd7');
    const card = page.getByTestId('booking-confirmed-card');
    await card.waitFor({ state: 'visible', timeout: 180000 });
    await shot(page, 'd7-confirmed');

    const booking = await poll(async () => {
      const { data } = await sb.from('resource_bookings').select('*').eq('resource_id', TURF.resourceId).eq('customer_id', CUSTOMER.id).eq('booking_date', TOMORROW).order('created_at', { ascending: false }).limit(1).maybeSingle();
      return data;
    });
    if (!booking) throw new Error('resource_bookings row not found');
    Object.assign(ev, { bookingId: booking.id, code: booking.booking_code, status: booking.booking_status, payment: booking.payment_status, advance: Number(booking.advance_amount_inr), total: Number(booking.total_amount_inr), balance: Number(booking.balance_at_venue_inr) });
    state.created.turfBookingIds = [booking.id];
    const dbOk = booking.booking_source === 'online' && Number(booking.advance_amount_inr) === 400 && Number(booking.balance_at_venue_inr) === 400 && booking.payment_status === 'pending_manual_review';
    notes.push(`DB ${booking.booking_code} ${booking.booking_status}/${booking.payment_status} adv ₹${booking.advance_amount_inr} bal ₹${booking.balance_at_venue_inr} total ₹${booking.total_amount_inr}`);
    const { data: intent } = await sb.from('payment_intents').select('id, intent_code, status, upi_utr_ref, amount_inr').eq('resource_booking_id', booking.id).maybeSingle();
    ev.intent = intent;
    notes.push(`intent ${intent?.intent_code} ${intent?.status} ₹${intent?.amount_inr}`);

    // RLS visibility
    const custC = await personaClient(CUSTOMER.email);
    const ownC = await personaClient(OWNER_TURF.email);
    const custSees = !!(await custC.from('resource_bookings').select('id').eq('id', booking.id).maybeSingle()).data;
    const ownerSees = !!(await ownC.from('resource_bookings').select('id').eq('id', booking.id).maybeSingle()).data;
    notes.push(`RLS customer:${custSees} owner.turf:${ownerSees}`);

    // Double-booking: UI slot disabled + DB trigger rejects overlap
    await loadTurfAvailability(page);
    const again = page.locator('form button', { hasText: slot.label }).first();
    await again.waitFor({ state: 'visible' });
    const disabled = await again.isDisabled();
    const bookedText = /Booked/.test(await bodyText(again));
    await shot(page, 'd7-slot-blocked');
    const { error: dupErr } = await sb.from('resource_bookings').insert({
      booking_code: `${RUN_TAG}-DUP-${Date.now()}`,
      hub_id: booking.hub_id,
      listing_id: TURF.listingId,
      resource_id: TURF.resourceId,
      customer_id: CUSTOMER.id,
      guest_name: 'Double Booking Probe',
      start_at: booking.start_at,
      end_at: booking.end_at,
      booking_status: 'pending_payment',
    });
    const dbBlocks = !!dupErr;
    if (!dupErr) await sb.from('resource_bookings').delete().like('booking_code', `${RUN_TAG}-DUP-%`);
    notes.push(`reload: slot disabled:${disabled} "Booked":${bookedText}; DB overlap insert rejected:${dbBlocks}`);

    const actOk = await activityShows(page, 'vehicles', booking.booking_code);
    notes.push(`/activity Bookings card:${actOk}`);
    const pass = dbOk && custSees && ownerSees && disabled && dbBlocks && rateOk && depositOk;
    record('FLOW-D7', 'Sports Turf Customer Booking (Elim Arena)', pass ? (actOk && bookedText ? 'PASS' : 'WARN') : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(page, 'd7-error');
    record('FLOW-D7', 'Sports Turf Customer Booking (Elim Arena)', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  }
}

async function activityShows(page, tab, code) {
  await page.goto(`${BASE_URL}/activity?tab=${tab}`, { waitUntil: 'load' }).catch(() => {});
  const tabBtn = page.getByTestId(`activity-tab-${tab}`).first();
  await tabBtn.waitFor({ state: 'visible', timeout: 180000 }).catch(() => {});
  await tabBtn.click().catch(() => {});
  const ok = await page.getByText(code).first().waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false);
  await shot(page, `activity-${tab}-${code}`);
  return ok;
}

async function openBusSchedule(page, scheduleId) {
  await page.goto(`${BASE_URL}/bookings?tab=bus`, { waitUntil: 'load' });
  await page.getByTestId('intercity-bus-tab').waitFor({ state: 'visible', timeout: 60000 });
  const card = page.getByTestId(`bus-schedule-card-${scheduleId}`);
  await card.waitFor({ state: 'visible', timeout: 180000 });
  return card;
}

async function ensurePassengerFields(page) {
  const modal = page.getByTestId('bus-seat-booking-modal');
  const name = modal.locator('#bus-passenger-name');
  if (!((await name.inputValue().catch(() => '')) || '').trim()) await name.fill('Lamka Sim Customer');
  const tel = modal.getByTestId('phone-country-input').locator('input[type="tel"]').first();
  if (await tel.isVisible().catch(() => false)) {
    const v = ((await tel.inputValue().catch(() => '')) || '').replace(/\D/g, '');
    if (v.length < 10) {
      await tel.fill('9862000437');
      await tel.blur();
    }
  }
}

// ─── FLOW-D8 Inter-City Bus 2D Seat Matrix ──────────────────────────────────
async function flowD8(page) {
  const notes = [];
  const ev = (state.flows.d8 = {});
  const schedId = state.preflight.bus.scheduleA;
  try {
    const card = await openBusSchedule(page, schedId);
    const seatsPill = await bodyText(card);
    notes.push(`card pill "${(seatsPill.match(/\d+ \/ \d+ Seats Left/) || ['?'])[0]}"`);
    await page.getByTestId(`bus-select-seats-btn-${schedId}`).click();
    const modal = page.getByTestId('bus-seat-booking-modal');
    await modal.waitFor({ state: 'visible' });
    await page.getByTestId('bus-custom-2d-matrix').waitFor({ state: 'visible', timeout: 30000 });
    await page.getByTestId('bus-seat-1A').waitFor({ state: 'visible' });
    const held = [];
    for (const s of ['1C', '1D']) {
      const b = page.getByTestId(`bus-seat-${s}`);
      held.push((await b.isDisabled()) && /Held at Counter/.test((await b.getAttribute('title')) || ''));
    }
    const pathwayDriver = /Driver/.test(await bodyText(page.getByTestId('bus-custom-2d-matrix')));
    const seat1A = page.getByTestId('bus-seat-1A');
    const title1A = (await seat1A.getAttribute('title')) || '';
    await seat1A.click();
    await ensurePassengerFields(page);
    const proceed = page.getByTestId('bus-seat-proceed-payment-btn');
    const proceedText = (await bodyText(proceed)).trim();
    const priceOk = proceedText.includes('₹450') && title1A.includes('₹450');
    notes.push(`1C/1D held+disabled:${held.join('/')}; Driver cell:${pathwayDriver}; 1A "${title1A}"; CTA "${proceedText}"`);
    ev.nativeControls = await nativeControlCount(page);
    await shot(page, 'd8-seat-selected');
    await proceed.click();
    ev.utr = await submitUtrInPaymentModal(page, 'd8');
    await page.getByTestId('bus-boarding-pass-confirmed').waitFor({ state: 'visible', timeout: 180000 });
    await shot(page, 'd8-boarding-pass');

    const tix = await poll(async () => (await sb.from('bus_ticket_bookings').select('*').eq('schedule_id', schedId).eq('user_id', CUSTOMER.id).maybeSingle()).data);
    if (!tix) throw new Error('bus_ticket_bookings row missing');
    Object.assign(ev, { bookingId: tix.id, code: tix.booking_code, seats: tix.seat_numbers, total: Number(tix.total_fare_inr), status: tix.status });
    const dbOk = tix.seat_numbers.join(',') === '1A' && Number(tix.total_fare_inr) === 450;
    const { data: intent } = await sb.from('payment_intents').select('id, intent_code, status, amount_inr').eq('bus_ticket_booking_id', tix.id).maybeSingle();
    ev.intent = intent;
    notes.push(`DB ${tix.booking_code} seats ${tix.seat_numbers} ₹${tix.total_fare_inr} ${tix.status}; intent ${intent?.intent_code} ${intent?.status}`);

    // 1A locked on reload
    await openBusSchedule(page, schedId);
    await page.getByTestId(`bus-select-seats-btn-${schedId}`).click();
    await page.getByTestId('bus-seat-1A').waitFor({ state: 'visible', timeout: 30000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="bus-seat-1A"]')?.hasAttribute('disabled'), null, { timeout: 15000 }).catch(() => {});
    const locked = await page.getByTestId('bus-seat-1A').isDisabled();
    const lockedTitle = (await page.getByTestId('bus-seat-1A').getAttribute('title')) || '';
    await shot(page, 'd8-1a-locked');
    await page.getByLabel('Close seat booking modal').click().catch(() => {});
    notes.push(`reload 1A disabled:${locked} "${lockedTitle}"`);

    // Visibility
    const ownC = await personaClient(OWNER_BUS.email);
    const ownerSees = !!(await ownC.from('bus_ticket_bookings').select('id').eq('id', tix.id).maybeSingle()).data;
    const custC = await personaClient(CUSTOMER.email);
    const custSees = !!(await custC.from('bus_ticket_bookings').select('id').eq('id', tix.id).maybeSingle()).data;
    await page.goto(`${BASE_URL}/bookings?tab=my_tickets`, { waitUntil: 'load' });
    const passOk = await page.getByTestId(`my-bus-pass-${tix.booking_code}`).waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false);
    await shot(page, 'd8-my-tickets');
    const actOk = intent ? await activityShows(page, 'payments', intent.intent_code) : false;
    const { data: ownerNotif } = await sb.from('notifications').select('id').eq('user_id', OWNER_BUS.id).ilike('title', `%${tix.booking_code}%`);
    ev.ownerNotified = (ownerNotif || []).length;
    notes.push(`RLS customer:${custSees} owner.bus:${ownerSees}; My Tickets pass:${passOk}; /activity receipt:${actOk}; owner.bus notified:${ev.ownerNotified}`);
    const pass = dbOk && priceOk && held.every(Boolean) && locked && ownerSees && custSees;
    record('FLOW-D8', 'Inter-City Bus 2D Seat Matrix (Lamka → Imphal Morning AC)', pass ? (passOk && actOk && ev.ownerNotified ? 'PASS' : 'WARN') : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(page, 'd8-error');
    record('FLOW-D8', 'Inter-City Bus 2D Seat Matrix (Lamka → Imphal Morning AC)', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  }
}

// ─── FLOW-D9 Inter-City Bus Per-Person Quota ────────────────────────────────
async function flowD9(page) {
  const notes = [];
  const ev = (state.flows.d9 = {});
  const schedId = state.preflight.bus.scheduleB;
  try {
    const before = (await sb.rpc('get_bus_schedules_seat_counts', { p_schedule_ids: [schedId] })).data?.[0];
    ev.availableBefore = before?.available_count;
    await openBusSchedule(page, schedId);
    await page.getByTestId(`bus-select-seats-btn-${schedId}`).click();
    await page.getByTestId('bus-per-person-selector').waitFor({ state: 'visible', timeout: 30000 });
    const count = page.getByTestId('bus-pax-count');
    for (let i = 0; i < 6 && Number((await count.textContent()) || 0) < 2; i++) await page.getByTestId('bus-pax-plus-btn').click();
    const pax = Number((await count.textContent()) || 0);
    const selectorText = await bodyText(page.getByTestId('bus-per-person-selector'));
    await ensurePassengerFields(page);
    const proceed = page.getByTestId('bus-seat-proceed-payment-btn');
    const proceedText = (await bodyText(proceed)).trim();
    const totalOk = pax === 2 && proceedText.includes('₹1,200');
    notes.push(`stepper ${pax} pax; "${(selectorText.match(/₹600 × 2 = ₹1,200/) || ['line?'])[0]}"; CTA "${proceedText}"`);
    await shot(page, 'd9-stepper');
    await proceed.click();
    ev.utr = await submitUtrInPaymentModal(page, 'd9');
    await page.getByTestId('bus-boarding-pass-confirmed').waitFor({ state: 'visible', timeout: 180000 });
    await shot(page, 'd9-boarding-pass');
    await page.getByRole('button', { name: 'Done' }).click().catch(() => {});

    const tix = await poll(async () => (await sb.from('bus_ticket_bookings').select('*').eq('schedule_id', schedId).eq('user_id', CUSTOMER.id).maybeSingle()).data);
    if (!tix) throw new Error('per-person ticket row missing');
    const after = (await sb.rpc('get_bus_schedules_seat_counts', { p_schedule_ids: [schedId] })).data?.[0];
    Object.assign(ev, { bookingId: tix.id, code: tix.booking_code, seatCount: tix.seat_count, total: Number(tix.total_fare_inr), availableAfter: after?.available_count });
    const dbOk = tix.seat_count === 2 && Number(tix.total_fare_inr) === 1200 && before && after && before.available_count - after.available_count === 2;
    const { data: intent } = await sb.from('payment_intents').select('id, intent_code, status').eq('bus_ticket_booking_id', tix.id).maybeSingle();
    ev.intent = intent;
    notes.push(`DB ${tix.booking_code} seat_count ${tix.seat_count} ₹${tix.total_fare_inr}; availability ${before?.available_count} → ${after?.available_count}`);
    const card = await openBusSchedule(page, schedId);
    const pill = ((await bodyText(card)).match(/\d+ \/ \d+ Seats Left/) || ['?'])[0];
    const pillOk = pill.startsWith(`${after?.available_count} /`);
    const ownC = await personaClient(OWNER_BUS.email);
    const ownerSees = !!(await ownC.from('bus_ticket_bookings').select('id').eq('id', tix.id).maybeSingle()).data;
    await page.goto(`${BASE_URL}/bookings?tab=my_tickets`, { waitUntil: 'load' });
    const passOk = await page.getByTestId(`my-bus-pass-${tix.booking_code}`).waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false);
    const actOk = intent ? await activityShows(page, 'payments', intent.intent_code) : false;
    notes.push(`card pill "${pill}":${pillOk}; owner.bus RLS:${ownerSees}; My Tickets pass:${passOk}; /activity receipt:${actOk}`);
    const pass = dbOk && totalOk && ownerSees;
    record('FLOW-D9', 'Inter-City Bus Per-Person Quota (Lamka → Aizawl Sumo Express)', pass ? (passOk && actOk && pillOk ? 'PASS' : 'WARN') : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(page, 'd9-error');
    record('FLOW-D9', 'Inter-City Bus Per-Person Quota (Lamka → Aizawl Sumo Express)', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  }
}

// ─── FLOW-D10 Pick N Drop Live Dispatch ─────────────────────────────────────
async function confirmFormModalSubmit(page, label) {
  await page.getByRole('button', { name: label }).first().click();
  const confirmBtn = page.getByRole('button', { name: label }).last();
  await page.waitForTimeout(400);
  if ((await page.getByRole('button', { name: label }).count()) > 1) await confirmBtn.click();
}

async function readCustomerOtps(page, code) {
  await page.goto(`${BASE_URL}/activity?tab=pick_n_drop`, { waitUntil: 'load' });
  const card = page.getByTestId(`activity-pnd-card-${code}`);
  await card.waitFor({ state: 'visible', timeout: 180000 });
  const txt = await bodyText(card);
  return {
    pickup: (txt.match(/Sender OTP:\s*(\d{4,6})/) || [])[1] || null,
    dropoff: (txt.match(/Recipient OTP:\s*(\d{4,6})/) || [])[1] || null,
    badge: txt,
  };
}

async function pndStatus(id) {
  return (await sb.from('delivery_orders').select('status').eq('id', id).single()).data?.status;
}

async function flowD10(browser, custPage) {
  const notes = [];
  const ev = (state.flows.d10 = { statusSeen: [] });
  let drvCtx;
  try {
    const slug = state.preflight.driver.fleetSlug;
    const url =
      `${BASE_URL}/explore?mode=pick_n_drop&serviceType=parcel&tripMode=one_way&vehicle=${slug}` +
      `&pickupLat=24.3335&pickupLng=93.6978&pickupLabel=${encodeURIComponent('Lamka Main Bazaar / Police Point')}` +
      `&dropoffLat=24.3412&dropoffLng=93.7024&dropoffLabel=${encodeURIComponent('New Lamka Central')}` +
      `&notes=${encodeURIComponent(`${RUN_TAG} test parcel`)}`;
    await custPage.goto(url, { waitUntil: 'load' });
    const panel = custPage.getByTestId('pick-n-drop-panel');
    await panel.waitFor({ state: 'visible', timeout: 60000 });
    const vCard = custPage.getByTestId(`pnd-vehicle-card-${slug}`);
    await vCard.waitFor({ state: 'visible', timeout: 180000 });
    await vCard.click();
    // A cold dev-server compile can time out the first live quote; use the panel's own Retry like a user would
    for (let attempt = 0; attempt < 3; attempt++) {
      const ok = await custPage.getByTestId('pnd-live-fare-summary').waitFor({ state: 'visible', timeout: 60000 }).then(() => true).catch(() => false);
      if (ok) break;
      ev.quoteRetries = attempt + 1;
      await custPage.getByRole('button', { name: 'Retry' }).first().click().catch(() => {});
      if (attempt === 2) throw new Error('live fare quote never loaded');
    }
    const fareTxt = await bodyText(custPage.getByTestId(`pnd-vehicle-price-${slug}`));
    const sender = custPage.getByTestId('pnd-parcel-sender-phone-digits');
    if (((await sender.inputValue().catch(() => '')) || '').replace(/\D/g, '').length < 10) await sender.fill('9862000437');
    await custPage.getByPlaceholder('Receiver full name').fill('Lamka Sim Recipient');
    await custPage.getByTestId('pnd-parcel-recipient-phone-digits').fill('9862100456');
    const notesBox = custPage.getByTestId('pnd-instructions-textarea');
    if (!((await notesBox.inputValue().catch(() => '')) || '').includes(RUN_TAG)) await notesBox.fill(`${RUN_TAG} test parcel`);
    const waiver = custPage.getByTestId('pnd-prohibited-waiver-checkbox');
    if (!(await waiver.isChecked().catch(() => false))) await waiver.check();
    ev.nativeControls = await nativeControlCount(custPage);
    await shot(custPage, 'd10-request');
    await custPage.getByTestId('pnd-create-order-btn').click();
    ev.utr = await submitUtrInPaymentModal(custPage, 'd10');
    const order = await poll(async () => (await sb.from('delivery_orders').select('*').eq('customer_id', CUSTOMER.id).ilike('instructions', `%${RUN_TAG}%`).order('created_at', { ascending: false }).limit(1).maybeSingle()).data, { tries: 20 });
    if (!order) throw new Error('delivery_orders row missing');
    state.created.pndOrderIds = [order.id];
    Object.assign(ev, { orderId: order.id, code: order.order_code, fare: Number(order.quoted_fare_inr), hubId: order.hub_id });
    // Wait for the customer's UTR submission to land (intent pending_manual + order payment_submitted)
    const submitted = await poll(async () => {
      const { data: pi } = await sb.from('payment_intents').select('status, upi_utr_ref').eq('purpose', 'pick_n_drop').eq('reference_id', order.id).maybeSingle();
      const st = await pndStatus(order.id);
      return pi?.status === 'pending_manual' && st === 'payment_submitted' ? true : null;
    }, { tries: 120, delay: 1000 });
    notes.push(`order ${order.order_code} fare ₹${order.quoted_fare_inr} (UI ${fareTxt.trim()}) → payment_submitted:${!!submitted}`);
    await custPage.getByLabel('Close payment modal').click().catch(() => {});

    // Mediator verifies UPI → escrow_held
    const med = await personaClient(MEDIATOR_EMAIL);
    const { error: vErr } = await med.rpc('mediator_verify_upi_payment', { p_booking_id: order.id, p_decision: 'verify', p_notes: RUN_TAG });
    if (vErr) throw new Error(`mediator_verify_upi_payment: ${vErr.message}`);
    notes.push(`mediator verify → ${await pndStatus(order.id)}`);

    // Customer OTPs from the customer UI (never via driver)
    const otps = await readCustomerOtps(custPage, order.order_code);
    const { data: secrets } = await sb.from('delivery_order_secrets').select('pickup_otp, dropoff_otp').eq('order_id', order.id).single();
    const otpMatch = otps.pickup === secrets.pickup_otp && otps.dropoff === secrets.dropoff_otp;
    notes.push(`customer UI OTPs shown:${!!otps.pickup && !!otps.dropoff} match vault:${otpMatch}`);

    // Driver context
    const d = await newContext(browser, 'driver.pnd');
    drvCtx = d.context;
    const dp = d.page;
    await loginViaUi(dp, DRIVER.email, SIM_PASSWORD);
    await dp.goto(`${BASE_URL}/workspace/driver`, { waitUntil: 'load' });
    const navJob = dp.getByTestId('driver-nav-desktop-sidebar').getByTestId('driver-nav-item-job_board');
    await navJob.waitFor({ state: 'visible', timeout: 60000 });
    await navJob.click();
    const row = dp.locator('tr', { hasText: order.order_code });
    let seen = await row.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false);
    if (!seen) {
      await dp.getByRole('button', { name: /Refresh Pool/ }).click().catch(() => {});
      seen = await row.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false);
    }
    if (!seen) throw new Error('driver did not see the funded job on the pool');
    await shot(dp, 'd10-driver-pool');
    await row.getByRole('button', { name: 'Accept Job' }).click();
    await dp.getByRole('dialog').getByRole('button', { name: 'Confirm & Accept Job' }).click();
    const assigned = await poll(async () => ((await pndStatus(order.id)) === 'driver_assigned' ? true : null), { tries: 20 });
    ev.statusSeen.push('driver_assigned');
    notes.push(`driver saw job & accepted → driver_assigned:${!!assigned}`);

    // Pickup OTP
    const pickupBtn = dp.getByRole('button', { name: 'Verify Pickup OTP' }).first();
    await pickupBtn.waitFor({ state: 'visible', timeout: 30000 });
    await pickupBtn.click();
    await dp.locator('#driver-handover-otp').fill(otps.pickup);
    await confirmFormModalSubmit(dp, 'Verify Pickup Handover');
    const pickedUp = await poll(async () => (['picked_up', 'in_transit'].includes(await pndStatus(order.id)) ? true : null), { tries: 20 });
    ev.statusSeen.push('picked_up');

    // En route
    const enRoute = dp.getByRole('button', { name: 'Start En Route to Dropoff' }).first();
    if (await enRoute.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false)) {
      await enRoute.click();
      await dp.getByRole('button', { name: 'Confirm Update' }).click();
      await poll(async () => ((await pndStatus(order.id)) === 'in_transit' ? true : null), { tries: 15 });
      ev.statusSeen.push('in_transit');
    }
    const custMid = await readCustomerOtps(custPage, order.order_code);
    ev.customerMidBadge = /In Transit|Picked Up/.test(custMid.badge);

    // Dropoff OTP + POD
    const dropBtn = dp.getByRole('button', { name: /Verify Dropoff OTP/ }).first();
    await dropBtn.waitFor({ state: 'visible', timeout: 30000 });
    await dropBtn.click();
    await dp.locator('#driver-handover-otp').fill(otps.dropoff);
    const podPng = await dp.screenshot({ clip: { x: 0, y: 0, width: 320, height: 240 } });
    await dp.locator('input[type=file][accept="image/jpeg,image/png,image/webp"]').setInputFiles({ name: 'pod.png', mimeType: 'image/png', buffer: podPng });
    await dp.getByText(/KB →/).first().waitFor({ state: 'visible', timeout: 30000 });
    await shot(dp, 'd10-driver-pod');
    await confirmFormModalSubmit(dp, 'Verify Dropoff Handover');
    const delivered = await poll(async () => ((await pndStatus(order.id)) === 'delivered_pending_confirm' ? true : null), { tries: 30 });
    ev.statusSeen.push('delivered_pending_confirm');
    const handoverBadge = await dp.getByText(/Handover Complete/).first().waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false);
    await shot(dp, 'd10-driver-done');
    const { data: podRow } = await sb.from('delivery_orders').select('pod_storage_path').eq('id', order.id).single();
    ev.podPath = podRow?.pod_storage_path;
    const podFolder = ev.podPath ? ev.podPath.split('/').slice(0, -1).join('/') : `orders/${order.id}`;
    const { data: podObjs } = await sb.storage.from('delivery-pods').list(podFolder);
    ev.podObjects = (podObjs || []).map((o) => ({ name: o.name, bytes: o.metadata?.size }));
    ev.podStored = !!ev.podPath && ev.podObjects.some((o) => ev.podPath.endsWith(o.name));
    notes.push(`pickup OTP → picked_up:${!!pickedUp}; dropoff OTP+POD → delivered_pending_confirm:${!!delivered} (POD object in private bucket:${ev.podStored} ${ev.podObjects.map((o) => `${o.name} ${o.bytes}B`).join(',')}); driver badge:${handoverBadge}`);

    // Mediator releases escrow → completed
    const { error: rErr } = await med.rpc('mediator_resolve_escrow_payout', { p_booking_id: order.id, p_action: 'release_to_driver', p_reason: null, p_refund_utr_ref: null });
    if (rErr) throw new Error(`mediator_resolve_escrow_payout: ${rErr.message}`);
    const completed = (await pndStatus(order.id)) === 'completed';
    ev.statusSeen.push('completed');
    const fin = await readCustomerOtps(custPage, order.order_code);
    const custCompleted = /Completed/.test(fin.badge);
    await shot(custPage, 'd10-customer-completed');
    const { data: notifs } = await sb.from('notifications').select('title, user_id').ilike('title', `%${order.order_code}%`);
    ev.customerNotifs = (notifs || []).filter((n) => n.user_id === CUSTOMER.id).map((n) => n.title);
    ev.driverNotified = (notifs || []).some((n) => n.user_id === DRIVER.profileId && /Trip Assigned/.test(n.title));
    notes.push(`mediator release → completed:${completed}; customer /activity "Completed":${custCompleted}; customer status notifications ${ev.customerNotifs.length}; driver "Trip Assigned" notified:${ev.driverNotified}`);
    const pass = !!submitted && otpMatch && !!assigned && !!pickedUp && !!delivered && completed && custCompleted && ev.podStored;
    record('FLOW-D10', 'Pick N Drop Live Dispatch (customer.lamka ↔ driver.pnd)', pass ? (ev.driverNotified && ev.customerNotifs.length >= 4 && handoverBadge ? 'PASS' : 'WARN') : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(custPage, 'd10-error-customer');
    record('FLOW-D10', 'Pick N Drop Live Dispatch (customer.lamka ↔ driver.pnd)', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  } finally {
    if (drvCtx) await drvCtx.close().catch(() => {});
  }
}

// ─── FLOW-D12 Payment-hold integrity (15-minute lapse regression) ──────────
// Time-travel via service key (created_at backdated 20 min); assertions run through
// the real customer UI + public RPCs. Must run before D11 (which approves intents).
async function flowD12(page) {
  const notes = [];
  const ev = (state.flows.d12 = {});
  const probes = { rb: [], bus: [] };
  const ago = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  try {
    const d7 = state.flows.d7;
    const d8 = state.flows.d8;
    const d9 = state.flows.d9;
    if (!d7?.bookingId || !d8?.bookingId || !d9?.bookingId) throw new Error('D7/D8/D9 evidence missing');

    // 1. Paid (UTR under review) holds must survive the 15-minute window
    await sb.from('resource_bookings').update({ created_at: ago }).eq('id', d7.bookingId);
    await sb.from('bus_ticket_bookings').update({ created_at: ago }).in('id', [d8.bookingId, d9.bookingId]);
    const avail = await loadTurfAvailability(page);
    const slots = avail.slots || avail.data?.slots || [];
    const paidSlot = slots.find((x) => x.label === d7.slotLabel);
    const slotBtn = page.locator('form button', { hasText: d7.slotLabel }).first();
    const turfHeldUi = (await slotBtn.isDisabled()) && /Booked/.test(await bodyText(slotBtn));
    await shot(page, 'd12-turf-paid-hold');
    const { data: d7row } = await sb.from('resource_bookings').select('start_at, end_at, hub_id').eq('id', d7.bookingId).single();
    const dupCode = `${RUN_TAG}-HOLD-${Date.now()}`;
    const { error: dupErr } = await sb.from('resource_bookings').insert({
      booking_code: dupCode,
      hub_id: d7row.hub_id,
      listing_id: TURF.listingId,
      resource_id: TURF.resourceId,
      customer_id: CUSTOMER.id,
      guest_name: 'Hold Probe',
      start_at: d7row.start_at,
      end_at: d7row.end_at,
      booking_status: 'pending_payment',
    });
    if (!dupErr) await sb.from('resource_bookings').delete().eq('booking_code', dupCode);
    const turfHeldDb = !!dupErr;
    notes.push(`turf UTR-under-review booking aged 20m: API isAvailable=${paidSlot?.isAvailable}, UI Booked+disabled:${turfHeldUi}, DB overlap rejected:${turfHeldDb}`);

    const schedA = state.preflight.bus.scheduleA;
    await openBusSchedule(page, schedA);
    await page.getByTestId(`bus-select-seats-btn-${schedA}`).click();
    await page.getByTestId('bus-seat-1A').waitFor({ state: 'visible', timeout: 60000 });
    await page
      .waitForFunction(() => document.querySelector('[data-testid="bus-seat-1A"]')?.hasAttribute('disabled'), null, { timeout: 15000 })
      .catch(() => {});
    const busHeldUi = await page.getByTestId('bus-seat-1A').isDisabled();
    await shot(page, 'd12-bus-paid-hold');
    await page.getByLabel('Close seat booking modal').click().catch(() => {});
    const schedB = state.preflight.bus.scheduleB;
    const countsB = (await sb.rpc('get_bus_schedules_seat_counts', { p_schedule_ids: [schedB] })).data?.[0];
    const busQuotaHeld = countsB?.available_count === d9.availableAfter;
    notes.push(`bus aged 20m: 1A still disabled in UI:${busHeldUi}; Aizawl quota still ${countsB?.available_count} (expected ${d9.availableAfter}):${busQuotaHeld}`);

    // 2. Abandoned (no UTR) holds must still lapse after 15 minutes
    const free = slots.find((x) => x.isAvailable && !x.isPeak && x.label !== d7.slotLabel);
    let turfReleased = false;
    let trgReleased = false;
    if (free) {
      const { data: abn, error: abnErr } = await sb
        .from('resource_bookings')
        .insert({
          booking_code: `${RUN_TAG}-ABN-${Date.now()}`,
          hub_id: d7row.hub_id,
          listing_id: TURF.listingId,
          resource_id: TURF.resourceId,
          customer_id: CUSTOMER.id,
          guest_name: 'Abandoned Probe',
          start_at: free.startAt,
          end_at: free.endAt,
          booking_status: 'pending_payment',
          created_at: ago,
        })
        .select('id')
        .single();
      if (abnErr) throw new Error(`abandoned probe insert: ${abnErr.message}`);
      probes.rb.push(abn.id);
      const avail2 = await loadTurfAvailability(page);
      const s2 = (avail2.slots || avail2.data?.slots || []).find((x) => x.label === free.label);
      turfReleased = !!s2?.isAvailable && !(await page.locator('form button', { hasText: free.label }).first().isDisabled());
      const { data: abn2, error: abn2Err } = await sb
        .from('resource_bookings')
        .insert({
          booking_code: `${RUN_TAG}-ABN2-${Date.now()}`,
          hub_id: d7row.hub_id,
          listing_id: TURF.listingId,
          resource_id: TURF.resourceId,
          customer_id: CUSTOMER.id,
          guest_name: 'Abandoned Probe 2',
          start_at: free.startAt,
          end_at: free.endAt,
          booking_status: 'pending_payment',
        })
        .select('id')
        .maybeSingle();
      trgReleased = !abn2Err;
      if (abn2?.id) probes.rb.push(abn2.id);
      notes.push(`turf abandoned hold (no UTR, 20m old) on ${free.label}: UI/API free again:${turfReleased}; overlap trigger no longer blocks:${trgReleased}${abn2Err ? ` (${abn2Err.message})` : ''}`);
    } else notes.push('no spare off-peak slot for abandoned-hold probe');

    const { data: probe, error: probeErr } = await sb.rpc('create_bus_ticket_booking', {
      p_schedule_id: schedB,
      p_seat_numbers: ['PAX-1'],
      p_passenger_name: 'Abandoned Probe',
      p_passenger_phone: '+919862000437',
      p_boarding_point: 'Lamka Sumo Stand',
      p_dropping_point: null,
      p_passenger_age: null,
      p_booking_source: 'online',
      p_notes: RUN_TAG,
      p_seat_count: 1,
    });
    if (probeErr) throw new Error(`bus probe: ${probeErr.message}`);
    const probeId = probe?.booking?.id;
    probes.bus.push(probeId);
    const during = (await sb.rpc('get_bus_schedules_seat_counts', { p_schedule_ids: [schedB] })).data?.[0]?.available_count;
    await sb.from('bus_ticket_bookings').update({ created_at: ago }).eq('id', probeId);
    const after = (await sb.rpc('get_bus_schedules_seat_counts', { p_schedule_ids: [schedB] })).data?.[0]?.available_count;
    const busReleased = during === d9.availableAfter - 1 && after === d9.availableAfter;
    notes.push(`bus abandoned hold: quota ${d9.availableAfter} → ${during} while fresh → ${after} after 20m:${busReleased}`);

    Object.assign(ev, { turfHeldUi, turfHeldDb, busHeldUi, busQuotaHeld, turfReleased, trgReleased, busReleased });
    const pass = turfHeldUi && turfHeldDb && busHeldUi && busQuotaHeld && turfReleased && trgReleased && busReleased;
    record('FLOW-D12', 'Payment-Hold Integrity (UTR under review outlives 15-min window; abandoned holds lapse)', pass ? 'PASS' : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(page, 'd12-error');
    record('FLOW-D12', 'Payment-Hold Integrity (UTR under review outlives 15-min window; abandoned holds lapse)', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  } finally {
    await trackProbeCodes('resource_bookings', probes.rb);
    await trackProbeCodes('bus_ticket_bookings', probes.bus.filter(Boolean));
    if (probes.rb.length) await sb.from('resource_bookings').delete().in('id', probes.rb);
    const busIds = probes.bus.filter(Boolean);
    if (busIds.length) {
      await sb.from('payment_intents').delete().in('bus_ticket_booking_id', busIds);
      await sb.from('vertical_order_customer_otps').delete().eq('order_table', 'bus_ticket_bookings').in('order_id', busIds);
      await sb.from('bus_ticket_bookings').delete().in('id', busIds);
    }
  }
}

// ─── FLOW-D11 Notifications, Activity & Runtime Health ──────────────────────
// FLOW-D13 (v37d-part2c): OTP & boarding integrity. Pre-approval half runs while the D7/D8
// bookings are still pending_payment; post-approval half runs after D11 confirms them.
const D13_TITLE = 'OTP & Boarding Integrity (unpaid cannot board; operator cannot read turf OTP or write booking state directly)';
async function flowD13Pre(page) {
  const ev = (state.flows.d13 = { notes: [], ok: true });
  const check = (label, cond) => { ev.notes.push(`${label}:${cond}`); if (!cond) ev.ok = false; };
  try {
    const turfId = state.flows.d7?.bookingId;
    const busId = state.flows.d8?.bookingId;
    if (!turfId || !busId) throw new Error('needs D7 + D8 bookings');
    const ownTurf = await personaClient(OWNER_TURF.email);
    const ownBus = await personaClient(OWNER_BUS.email);
    const custC = await personaClient(CUSTOMER.email);

    // Turf OTP: DB row holds no plaintext; hash + vault present; operator sees neither plaintext nor vault
    const { data: row } = await sb.from('resource_bookings').select('checkin_otp, checkin_otp_hash, checkin_otp_display_for_customer').eq('id', turfId).single();
    const { data: vault } = await sb.from('vertical_order_customer_otps').select('otp_display').eq('order_table', 'resource_bookings').eq('order_id', turfId).maybeSingle();
    ev.turfOtp = vault?.otp_display || null;
    check('turf row has no OTP/plaintext/hash', !!row && !row.checkin_otp && !row.checkin_otp_display_for_customer && !row.checkin_otp_hash);
    const { data: secret } = await sb.from('resource_booking_checkin_secrets').select('otp_hash, failed_attempts').eq('booking_id', turfId).maybeSingle();
    check('private verifier secret present', /^[0-9a-f]{64}$/.test(secret?.otp_hash || ''));
    check('vaulted', /^\d{4,6}$/.test(ev.turfOtp || ''));
    const { data: ownRow } = await ownTurf.from('resource_bookings').select('id, checkin_otp, checkin_otp_hash, checkin_otp_display_for_customer').eq('id', turfId).maybeSingle();
    const ownSecret = await ownTurf.from('resource_booking_checkin_secrets').select('otp_hash').eq('booking_id', turfId);
    check('owner.turf cannot read verifier secret', !!ownSecret.error || (ownSecret.data || []).length === 0);
    // Re-seed attack: operator (holds an UPDATE policy) tries to plant an OTP of their choosing
    const planted = await ownTurf.from('resource_bookings').update({ checkin_otp_display_for_customer: '4242' }).eq('id', turfId).select('id');
    const plantedHash = await ownTurf.from('resource_bookings').update({ checkin_otp_hash: 'f'.repeat(64) }).eq('id', turfId).select('id');
    const { data: secretAfter } = await sb.from('resource_booking_checkin_secrets').select('otp_hash').eq('booking_id', turfId).maybeSingle();
    check('owner.turf cannot re-seed OTP', !!planted.error && !!plantedHash.error && secretAfter?.otp_hash === secret?.otp_hash);
    // v37d-part2d: operator cannot fake check-in / payment / settlement state with a direct PATCH
    const { data: before } = await sb.from('resource_bookings').select('booking_status, payment_status, settlement_status, checked_in_at, total_amount_inr, notes').eq('id', turfId).single();
    const forged = [
      { booking_status: 'checked_in', checked_in_at: new Date().toISOString() },
      { booking_status: 'checked_in' },
      { payment_status: 'paid_direct_confirmed' },
      { settlement_status: 'eligible' },
      { checked_in_at: new Date().toISOString() },
      { total_amount_inr: 1 },
    ];
    const forgedResults = [];
    for (const patch of forged) forgedResults.push(await ownTurf.from('resource_bookings').update(patch).eq('id', turfId).select('id'));
    const { data: afterForge } = await sb.from('resource_bookings').select('booking_status, payment_status, settlement_status, checked_in_at, total_amount_inr').eq('id', turfId).single();
    const unchanged = !!afterForge && ['booking_status', 'payment_status', 'settlement_status', 'checked_in_at', 'total_amount_inr'].every((k) => String(afterForge[k]) === String(before?.[k]));
    check('owner.turf direct status/payment/settlement PATCH rejected', forgedResults.every((r) => !!r.error && /Forbidden/.test(r.error.message)) && unchanged);
    const { data: fakeNotif } = await sb.from('notifications').select('id').eq('user_id', CUSTOMER.id).ilike('title', '%checked in%').gte('created_at', new Date(Date.now() - 60000).toISOString());
    check('no fake "Checked In" notification', (fakeNotif || []).length === 0);
    // Allow-listed cosmetic column still editable by the operator
    const noteEdit = await ownTurf.from('resource_bookings').update({ notes: `${RUN_TAG} operator note` }).eq('id', turfId).select('notes');
    check('owner.turf can still edit notes', !noteEdit.error && noteEdit.data?.[0]?.notes === `${RUN_TAG} operator note`);
    await ownTurf.from('resource_bookings').update({ notes: before?.notes ?? null }).eq('id', turfId);
    check('owner.turf sees row w/o OTP', !!ownRow && !ownRow.checkin_otp && !ownRow.checkin_otp_hash && !ownRow.checkin_otp_display_for_customer);
    const { data: ownVault } = await ownTurf.from('vertical_order_customer_otps').select('otp_display').eq('order_id', turfId);
    check('owner.turf vault rows 0', (ownVault || []).length === 0);
    const { data: custVault } = await custC.from('vertical_order_customer_otps').select('otp_display').eq('order_id', turfId).maybeSingle();
    check('customer vault read', custVault?.otp_display === ev.turfOtp);

    // Customer UI: My Tickets turf card shows the vaulted OTP
    await page.goto(`${BASE_URL}/bookings?tab=my_tickets`, { waitUntil: 'load' });
    const card = page.getByTestId(`my-turf-booking-${state.flows.d7.code}`);
    const cardOk = await card.waitFor({ state: 'visible', timeout: 180000 }).then(() => true).catch(() => false);
    const cardTxt = cardOk ? await bodyText(card) : '';
    check('My Tickets card shows OTP', !!ev.turfOtp && cardTxt.includes(ev.turfOtp));
    await shot(page, 'd13-my-tickets-turf-otp');

    // Bus: unpaid (pending_payment) ticket cannot board even with the correct OTP
    const { data: tix } = await sb.from('bus_ticket_bookings').select('status, boarding_otp').eq('id', busId).single();
    // v37d-part2e: bus boarding OTP lives only in the customer vault + private verifier secret
    const { data: busVault } = await sb.from('vertical_order_customer_otps').select('otp_display, customer_id').eq('order_table', 'bus_ticket_bookings').eq('order_id', busId).maybeSingle();
    ev.busOtp = busVault?.otp_display || null;
    check('bus row has no boarding_otp', !!tix && tix.boarding_otp === null);
    check('bus OTP vaulted for passenger', /^\d{4}$/.test(ev.busOtp || '') && busVault?.customer_id === CUSTOMER.id);
    const { data: busSecret } = await sb.from('bus_ticket_boarding_secrets').select('otp_hash').eq('booking_id', busId).maybeSingle();
    check('bus verifier secret present', /^[0-9a-f]{64}$/.test(busSecret?.otp_hash || ''));
    const { data: ownBusRow } = await ownBus.from('bus_ticket_bookings').select('id, boarding_otp').eq('id', busId).maybeSingle();
    check('owner.bus reads ticket w/o boarding_otp', !!ownBusRow && ownBusRow.boarding_otp === null);
    const ownBusSecret = await ownBus.from('bus_ticket_boarding_secrets').select('otp_hash').eq('booking_id', busId);
    check('owner.bus cannot read boarding secret', !!ownBusSecret.error || (ownBusSecret.data || []).length === 0);
    const { data: ownBusVault } = await ownBus.from('vertical_order_customer_otps').select('otp_display').eq('order_id', busId);
    check('owner.bus vault rows 0', (ownBusVault || []).length === 0);
    const plantedBus = await ownBus.from('bus_ticket_bookings').update({ boarding_otp: '4242' }).eq('id', busId).select('id');
    const { data: busSecretAfter } = await sb.from('bus_ticket_boarding_secrets').select('otp_hash').eq('booking_id', busId).maybeSingle();
    check('owner.bus cannot re-seed boarding OTP', !!plantedBus.error && busSecretAfter?.otp_hash === busSecret?.otp_hash);
    const busCard = page.getByTestId(`my-bus-pass-${state.flows.d8.code}`);
    const busCardOk = await busCard.waitFor({ state: 'visible', timeout: 60000 }).then(() => true).catch(() => false);
    const busCardTxt = busCardOk ? await bodyText(busCard) : '';
    check('My Tickets bus pass shows OTP', !!ev.busOtp && busCardTxt.includes(ev.busOtp));
    await shot(page, 'd13-my-tickets-bus-otp');
    const { error: boardErr } = await ownBus.rpc('verify_bus_boarding_otp', { p_booking_id: busId, p_otp: ev.busOtp });
    const { data: after } = await sb.from('bus_ticket_bookings').select('status').eq('id', busId).single();
    check(`unpaid ${tix?.status} board rejected`, !!boardErr && /Payment not yet confirmed/.test(boardErr.message) && after?.status === 'pending_payment');
  } catch (e) {
    ev.ok = false;
    ev.notes.push(`EXCEPTION ${e.message.split('\n')[0]}`);
  }
}

async function flowD13Post() {
  const ev = state.flows.d13;
  if (!ev) return;
  const check = (label, cond) => { ev.notes.push(`${label}:${cond}`); if (!cond) ev.ok = false; };
  try {
    const ownTurf = await personaClient(OWNER_TURF.email);
    const ownBus = await personaClient(OWNER_BUS.email);
    const turfId = state.flows.d7.bookingId;
    const busId = state.flows.d8.bookingId;
    const wrongOtp = ev.turfOtp === '0000' ? '1111' : '0000';
    const wrong = await ownTurf.rpc('verify_booking_checkin_otp', { p_booking_id: turfId, p_otp: wrongOtp, p_balance_collected: false });
    check('wrong turf OTP rejected (4 attempts left)', !wrong.error && wrong.data?.ok === false && wrong.data?.attempts_remaining === 4);
    // Lockout: simulate 5 failures already spent → even the right OTP is refused until the lock lapses
    await sb.from('resource_booking_checkin_secrets').update({ locked_until: new Date(Date.now() + 15 * 60000).toISOString() }).eq('booking_id', turfId);
    const locked = await ownTurf.rpc('verify_booking_checkin_otp', { p_booking_id: turfId, p_otp: ev.turfOtp, p_balance_collected: false });
    check('locked secret refuses correct OTP', !!locked.error && /Too many/.test(locked.error.message));
    await sb.from('resource_booking_checkin_secrets').update({ locked_until: null }).eq('booking_id', turfId);
    // v37d-part2d: legitimate owner flows go through /api/bookings/[id]/owner-action and must
    // still pass the client-write guard (check-in runs the definer RPC under the owner's JWT).
    let ownerToken = (await ownTurf.auth.getSession()).data?.session?.access_token;
    const ownerAction = async (id, body) => {
      const call = () => fetch(`${BASE_URL}/api/bookings/${id}/owner-action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify(body),
      });
      let res = await call();
      if (res.status === 401) {
        // Transient auth.getUser failure on the dev server: note it, re-sign-in once and retry.
        const firstErr = await res.json().catch(() => ({}));
        ev.notes.push(`${body.action} 401 retry (${firstErr?.error || 'no body'})`);
        ownerToken = (await (await personaClient(OWNER_TURF.email)).auth.getSession()).data?.session?.access_token;
        res = await call();
      }
      const json = await res.json().catch(() => ({}));
      if (res.status !== 200) ev.notes.push(`${body.action} ${res.status}: ${json?.error || 'no body'}`);
      return { status: res.status, json };
    };
    const statusOf = async (id) => (await sb.from('resource_bookings').select('booking_status').eq('id', id).single()).data?.booking_status;
    const ci = await ownerAction(turfId, { action: 'verify_checkin_otp', otp: ev.turfOtp, balanceCollected: false });
    const ciStatus = await statusOf(turfId);
    check(`owner-action check-in with customer OTP → ${ci.status}/${ciStatus}`, ci.status === 200 && ciStatus === 'checked_in');
    const done = await ownerAction(turfId, { action: 'mark_completed', balanceCollected: true });
    const doneStatus = await statusOf(turfId);
    check(`owner-action mark_completed → ${done.status}/${doneStatus}`, done.status === 200 && doneStatus === 'completed');
    // Probe bookings (past slots, confirmed) for no-show and cancel; removed by cleanup()
    const { data: d7row } = await sb.from('resource_bookings').select('hub_id').eq('id', turfId).single();
    const probeAt = (daysAgo) => {
      const s = new Date(Date.now() - daysAgo * 86400000);
      s.setUTCMinutes(0, 0, 0);
      return { start_at: s.toISOString(), end_at: new Date(s.getTime() + 3600000).toISOString() };
    };
    const mkProbe = async (tag, daysAgo) => {
      const { data, error } = await sb.from('resource_bookings').insert({
        booking_code: `${RUN_TAG}-D13-${tag}-${Date.now()}`,
        hub_id: d7row?.hub_id,
        listing_id: TURF.listingId,
        resource_id: TURF.resourceId,
        customer_id: CUSTOMER.id,
        guest_name: `D13 ${tag} Probe`,
        ...probeAt(daysAgo),
        booking_status: 'confirmed',
      }).select('id').single();
      if (error) throw new Error(`probe ${tag}: ${error.message}`);
      (state.created.turfBookingIds ||= []).push(data.id);
      return data.id;
    };
    const noShowId = await mkProbe('NOSHOW', 40);
    const ns = await ownerAction(noShowId, { action: 'mark_no_show' });
    const nsStatus = await statusOf(noShowId);
    check(`owner-action mark_no_show → ${ns.status}/${nsStatus}`, ns.status === 200 && nsStatus === 'no_show');
    const cancelId = await mkProbe('CANCEL', 41);
    const cx = await ownerAction(cancelId, { action: 'cancel_booking', reason: 'D13 guard regression' });
    const cxStatus = await statusOf(cancelId);
    check(`owner-action cancel_booking → ${cx.status}/${cxStatus}`, cx.status === 200 && cxStatus === 'cancelled');
    // v37d-part2e: wrong bus OTP → {ok:false}, counter persists; real OTP then boards
    const wrongBusOtp = ev.busOtp === '0000' ? '1111' : '0000';
    const wrongBus = await ownBus.rpc('verify_bus_boarding_otp', { p_booking_id: busId, p_otp: wrongBusOtp });
    const { data: busSecretWrong } = await sb.from('bus_ticket_boarding_secrets').select('failed_attempts').eq('booking_id', busId).maybeSingle();
    const { data: busStillConfirmed } = await sb.from('bus_ticket_bookings').select('status').eq('id', busId).single();
    check('wrong bus OTP rejected (4 attempts left)', !wrongBus.error && wrongBus.data?.ok === false && wrongBus.data?.attempts_remaining === 4 && busSecretWrong?.failed_attempts === 1 && busStillConfirmed?.status === 'confirmed');
    const { data: boarded, error: bErr } = await ownBus.rpc('verify_bus_boarding_otp', { p_booking_id: busId, p_otp: ev.busOtp });
    const { data: bus } = await sb.from('bus_ticket_bookings').select('status').eq('id', busId).single();
    check(`confirmed ticket boards → ${bus?.status}`, !bErr && bus?.status === 'boarded');
    check('board response omits OTP', !!boarded && !('boarding_otp' in (boarded.booking || {})));
  } catch (e) {
    ev.ok = false;
    ev.notes.push(`EXCEPTION ${e.message.split('\n')[0]}`);
  }
  record('FLOW-D13', D13_TITLE, ev.ok ? 'PASS' : 'FAIL', ev.notes.join('; '));
}

async function flowD11(page) {
  const notes = [];
  const ev = (state.flows.d11 = {});
  try {
    // Payment-desk approval via the real fulfillment RPC (payments desk role) → confirms bookings
    const approve = [state.flows.d7?.intent, state.flows.d8?.intent, state.flows.d9?.intent].filter(Boolean);
    for (const it of approve) {
      const { error } = await sb.rpc('fulfill_payment_intent', { p_intent_id: it.id, p_provider_payment_id: null });
      if (error) notes.push(`fulfill ${it.intent_code}: ${error.message}`);
    }
    const turf = state.flows.d7?.bookingId ? (await sb.from('resource_bookings').select('booking_status, payment_status').eq('id', state.flows.d7.bookingId).single()).data : null;
    const busA = state.flows.d8?.bookingId ? (await sb.from('bus_ticket_bookings').select('status').eq('id', state.flows.d8.bookingId).single()).data : null;
    ev.afterApproval = { turf, busA };
    notes.push(`approved ${approve.length} intents → turf ${turf?.booking_status}/${turf?.payment_status}, bus ${busA?.status}`);

    const codes = [state.flows.d7?.code, state.flows.d8?.code, state.flows.d9?.code, state.flows.d10?.code].filter(Boolean);
    const { data: custNotifs } = await sb.from('notifications').select('id, title').eq('user_id', CUSTOMER.id).gte('created_at', state.runStartedAt);
    const covered = codes.filter((c) => (custNotifs || []).some((n) => n.title.includes(c)));
    ev.customerNotifications = (custNotifs || []).length;
    ev.codesWithNotification = covered;

    await page.goto(`${BASE_URL}/activity`, { waitUntil: 'load' });
    await page.getByTestId('activity-destination-view').waitFor({ state: 'visible', timeout: 180000 });
    await page.getByTestId('header-activity-btn').click();
    const drawer = page.getByTestId('header-notification-dropdown');
    await drawer.waitFor({ state: 'visible', timeout: 20000 });
    await drawer.getByTestId(/^notification-item-/).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    const drawerTxt = await bodyText(drawer);
    const drawerHits = codes.filter((c) => drawerTxt.includes(c));
    await shot(page, 'd11-notification-drawer');
    await page.getByTestId('notification-inbox-close-btn').click().catch(() => page.keyboard.press('Escape'));
    const turfCard = state.flows.d7?.code ? await activityShows(page, 'vehicles', state.flows.d7.code) : false;
    const turfConfirmed = turfCard && /Confirmed/.test(await bodyText(page.getByTestId(`activity-resource-booking-card-${state.flows.d7.code}`)));
    const pndCard = state.flows.d10?.code ? await activityShows(page, 'pick_n_drop', state.flows.d10.code) : false;
    await page.getByTestId('activity-tab-enquiries').click();
    const panel = page.getByTestId('live-notifications-panel');
    const panelOk = await panel.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false);
    const panelTxt = panelOk ? await bodyText(panel) : '';
    const panelHits = codes.filter((c) => panelTxt.includes(c));
    ev.nativeControls = await nativeControlCount(page);
    await shot(page, 'd11-activity-alerts');
    notes.push(`customer notifications this run ${ev.customerNotifications} covering ${covered.length}/${codes.length} codes; drawer shows ${drawerHits.length}; /activity alerts panel shows ${panelHits.length}; turf card Confirmed:${turfConfirmed}; PnD card:${pndCard}`);
    notes.push(`pageErrors ${pageErrors.length}, HTTP 5xx ${serverErrors.length}, native dialogs ${nativeDialogs.length}, native controls ${ev.nativeControls}`);
    const health = pageErrors.length === 0 && serverErrors.length === 0 && nativeDialogs.length === 0 && ev.nativeControls === 0;
    const pass = health && drawerHits.length > 0 && panelOk && pndCard;
    record('FLOW-D11', 'Notifications, Activity & Runtime Health Audit', pass ? (covered.length === codes.length && turfConfirmed ? 'PASS' : 'WARN') : 'FAIL', notes.join('; '));
  } catch (e) {
    await shot(page, 'd11-error');
    record('FLOW-D11', 'Notifications, Activity & Runtime Health Audit', 'FAIL', `${notes.join('; ')} EXCEPTION ${e.message.split('\n')[0]}`);
  }
}

// ─── Cleanup (only v37d-part2 rows) ─────────────────────────────────────────
// Remember booking codes of probe rows before they are deleted, so cleanup() can remove
// the notifications their triggers created (titles carry the booking code).
async function trackProbeCodes(table, ids) {
  if (!ids?.length) return;
  const { data } = await sb.from(table).select('booking_code').in('id', ids);
  (state.created.probeCodes ||= []).push(...(data || []).map((r) => r.booking_code).filter(Boolean));
}

async function cleanup(runStartedAt) {
  const out = [];
  if (process.env.KEEP_SIM_DATA === 'true') return ['KEEP_SIM_DATA=true — cleanup skipped'];
  const del = async (table, filter, label = table) => {
    const { data, error } = await filter(sb.from(table).delete()).select('*');
    const line = error ? `${label}: ERROR ${error.message}` : `${label}: deleted ${(data || []).length}`;
    out.push(line);
    console.log(`cleanup ${line}`);
    return data || [];
  };
  const cid = CUSTOMER.id;
  // Pick N Drop
  const { data: pnd } = await sb.from('delivery_orders').select('id, order_code').eq('customer_id', cid).gte('created_at', runStartedAt);
  const pndIds = (pnd || []).map((o) => o.id);
  if (pndIds.length) {
    for (const id of pndIds) {
      const { data: objs } = await sb.storage.from('delivery-pods').list(`orders/${id}`);
      if (objs?.length) {
        await sb.storage.from('delivery-pods').remove(objs.map((o) => `orders/${id}/${o.name}`));
        out.push(`delivery-pods: removed ${objs.length} POD object(s) for ${id}`);
        console.log(`cleanup ${out[out.length - 1]}`);
      }
    }
    await del('payment_intents', (q) => q.eq('purpose', 'pick_n_drop').in('reference_id', pndIds), 'payment_intents (pick_n_drop)');
    await del('delivery_orders', (q) => q.in('id', pndIds), 'delivery_orders (+cascade secrets/events/transactions)');
  }
  // Turf
  const { data: rbs } = await sb.from('resource_bookings').select('id').eq('customer_id', cid).gte('created_at', runStartedAt);
  const rbIds = [...new Set([...(rbs || []).map((r) => r.id), ...(state.created.turfBookingIds || [])])];
  await trackProbeCodes('resource_bookings', rbIds);
  if (rbIds.length) {
    await del('merchant_settlements', (q) => q.in('resource_booking_id', rbIds));
    await del('vertical_order_customer_otps', (q) => q.eq('order_table', 'resource_bookings').in('order_id', rbIds));
    await del('payment_intents', (q) => q.in('resource_booking_id', rbIds), 'payment_intents (resource_booking)');
    await del('resource_bookings', (q) => q.in('id', rbIds));
  }
  // Bus
  const routeIds = state.created.busRouteIds || [];
  if (routeIds.length) {
    const { data: tix } = await sb.from('bus_ticket_bookings').select('id, booking_code').in('route_id', routeIds);
    const tixIds = (tix || []).map((t) => t.id);
    (state.created.probeCodes ||= []).push(...(tix || []).map((t) => t.booking_code));
    if (tixIds.length) {
      await del('payment_intents', (q) => q.in('bus_ticket_booking_id', tixIds), 'payment_intents (bus_ticket)');
      await del('vertical_order_customer_otps', (q) => q.eq('order_table', 'bus_ticket_bookings').in('order_id', tixIds), 'vertical_order_customer_otps (bus)');
      await del('bus_ticket_bookings', (q) => q.in('id', tixIds), 'bus_ticket_bookings (+cascade boarding secrets)');
    }
    await del('bus_schedules', (q) => q.in('route_id', routeIds));
    await del('bus_routes', (q) => q.in('id', routeIds));
  }
  // Notifications generated by this run's entities
  // Includes D12/D13 probe bookings and every bus ticket on this run's routes, not just the D7–D10 codes.
  const codes = [...new Set([state.flows.d7?.code, state.flows.d8?.code, state.flows.d9?.code, state.flows.d10?.code, ...(state.created.probeCodes || [])].filter(Boolean))];
  for (const c of codes) await del('notifications', (q) => q.ilike('title', `%${c}%`).gte('created_at', runStartedAt), `notifications (${c})`);
  // Restore driver online state only if we changed it (we leave verified/online as required)
  return out;
}

const FINDINGS_MD = "## Bugs Fixed During This Pass\n\n1. **Bus payment modal hidden under seat modal (UI blocker):** `UniversalPaymentModal` overlay was `z-[90]`, below the still-mounted `BusSeatBookingModal` backdrop (`z-[95]`), so the UTR input was unreachable and a click closed the bus modal. Raised to `z-[110]` (`components/payments/UniversalPaymentModal.tsx`; still below `CustomSelectModal` `z-[130]` and `ConfirmDialog` `z-[150]`).\n2. **Turf customers never got status notifications:** `trg_fn_v22a_orders_and_bookings()` read `NEW.status`, but `resource_bookings` only has `booking_status`. Fixed in Migration #83 (`20261208_pass_v37d_part2_booking_dispatch_notification_fixes.sql`).\n3. **Driver never got \"Trip Assigned\":** `trg_fn_v22a_logistics_and_escrow()` notified `delivery_orders.driver_id` (`drivers.id`) instead of `drivers.profile_id`. Fixed in Migration #83. Verified live: driver.pnd received the notification.\n4. **Bus tickets had no notifications:** added `trg_v37d_notify_bus_ticket_bookings` (operator \"New Bus Ticket\", passenger status updates and activity log). Verified live: owner.bus notified on every ticket; the passenger got \"Bus Ticket Confirmed\".\n5. **Elim Arena data drift:** `deposit_percent` was 100 while `advance_percent` was 50 (the v33a sync trigger never reconciles on INSERT because of the column DEFAULT). Reconciled to 50 in pre-flight.\n6. **Double-booking after UTR submit (v37d-part2b):** turf/bus holds lapsed 15 minutes after checkout even when the UTR was already submitted (booking stays `pending_payment` until the payments desk approves), while the turf overlap trigger kept abandoned holds forever. Migration #84 (`20261208_pass_v37d_part2b_payment_hold_integrity.sql`) + `isActiveOccupancyBooking()` / `/api/bookings/availability` now hold while fresh **or** while the proof is `pending_manual`; rejection releases. Verified by FLOW-D12.\n7. **Unpaid passengers could board (v37d-part2c):** `verify_bus_boarding_otp` accepted `pending_payment` tickets. Migration #85 (`20261208_pass_v37d_part2c_otp_and_boarding_integrity.sql`) now requires `confirmed` and gives unpaid tickets a clear \"Payment not yet confirmed\" error. It also strips `boarding_otp` from the RPC response, and the `OwnerBusRoutesManager` manifest offers **Board** only for confirmed tickets. Verified by FLOW-D13.\n8. **Operator could learn the turf check-in OTP (v37d-part2c):** there were three leaks. (a) The plaintext sat in `resource_bookings.checkin_otp`, which the operator can read. (b) `checkin_otp_hash` was an unsalted SHA-256 of a 4-digit code that the operator could also read, so 9,000 guesses brute-forced it offline. (c) `verify_booking_checkin_otp` had no attempt limit. Migration #85 adds a private `resource_booking_checkin_secrets` table (RLS on, no policies, no grants) for the verifier hash and attempt counter. Trigger `trg_vault_resource_booking_checkin_otp_v37d` moves the plaintext into the customer-only `vertical_order_customer_otps` vault, derives the hash from the plaintext, and NULLs `checkin_otp`, `checkin_otp_hash` and `checkin_otp_display_for_customer` on the row. On UPDATE it refuses OTP writes from client roles: operators hold an UPDATE policy on `resource_bookings` and could otherwise plant a code of their choosing. Deriving the hash this way also repairs `create_turf_slot_booking`'s md5 hash, which the verifier could never match. Legacy rows are backfilled. The verifier now enforces a **5-attempt / 15-minute lockout**: a wrong OTP returns `{ok:false, attempts_remaining}` instead of raising, so the counter persists, and `/api/bookings/[id]/owner-action` maps it to 400, or 429 while locked. My Tickets reads the OTP from the vault. Verified by FLOW-D13: the operator sees no OTP, hash or secret; the customer card shows the OTP; a wrong attempt leaves 4; a locked secret refuses even the right OTP; the operator cannot plant their own OTP; and the owner checks in with the OTP the customer gives.\n9. **Operator could board a passenger without them present (v37d-part2e):** the bus boarding OTP sat in plaintext in `bus_ticket_bookings.boarding_otp`, which the operator can read, and `verify_bus_boarding_otp` compared plaintext with no attempt limit. Migration #87 (`20261208_pass_v37d_part2e_bus_boarding_otp_vault.sql`) adds a private `bus_ticket_boarding_secrets` table (RLS on, no policies, no grants) for the sha256 verifier and attempt counter, and lets the customer-only `vertical_order_customer_otps` vault hold `bus_ticket_bookings`. Trigger `trg_vault_bus_ticket_boarding_otp_v37d` vaults the plaintext under the passenger, stores the hash and NULLs `boarding_otp`. On UPDATE it refuses OTP writes from client roles, because the operator's ALL policy would otherwise let them plant a code. `create_bus_ticket_booking` returns the OTP only in its response to the caller (the online passenger, or the counter clerk issuing a walk-in ticket). The verifier enforces a **5-attempt / 15-minute lockout** and returns `{ok:false, attempts_remaining}` on a wrong OTP; the confirmed-only rule is kept. My Tickets and the boarding pass read from the vault, and the owner **Board** flow shows the attempts left. Verified by FLOW-D13: owner.bus sees no OTP, secret or vault row and cannot plant an OTP; My Tickets shows the OTP; a wrong OTP leaves 4; and the confirmed ticket boards with the real OTP.\n10. **Operators could write booking state directly (v37d-part2d, pre-existing P1):** the \"Operators can update resource bookings\" RLS policy had no column limits, so an operator could PATCH `booking_status=checked_in` (and `payment_status`/`settlement_status`/`checked_in_at`/amounts) via PostgREST, skipping the OTP RPC and faking the customer’s \"Checked In\" notification. Escrow was never at risk. Migration #86 (`20261208_pass_v37d_part2d_resource_booking_status_guard.sql`) adds `trg_resource_bookings_client_guard_v37d`: for `authenticated`/`anon` sessions only `notes`, `guest_name`, `guest_phone`, `team_name`, `player_count` and `slot_label` (plus `settlement_status` for super_admin) may change. Definer RPCs and the service-role routes are unaffected. Verified by FLOW-D13: six forged owner PATCHes are rejected with no fake notification, notes stay editable, and owner-action check-in (OTP), mark_completed, no-show and cancel all succeed.\n\n## Remaining Launch Blockers / Follow-ups (not fixed in this pass)\n\n- **P2 — Turf check-in does not require payment approval:** `verify_booking_checkin_otp` only rejects `cancelled`/`no_show`/`completed`, so a `pending_payment` escrow booking can be checked in before the payments desk approves the advance. Decide whether that is intended for the balance-at-venue model.\n- **P2 — `/activity` does not list bus tickets** (only the `payment_intents` receipt). Tickets live under `/bookings?tab=my_tickets`.\n- **P2 — Cosmetic:** the bus modal header and owner schedule card always show `/seat` even in per-person mode, and the InterCityBusTab empty-state link targets `/workspace/owner?tab=bookings_stays` (the owner tab is `bookings`).\n- **Ops:** Pick N Drop requires a mediator (UPI verify, then escrow release) to reach `completed`. The driver path ends at `delivered_pending_confirm` by design. This pass added sim persona `mediator.lamka@sim.ddoodle.in` (kept). The dev server's cold compiles took up to ~100 s per route, so use a production build for launch-day load.\n\n";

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
  manifest.v37dPart2 = {
    runAt: new Date().toISOString(),
    runStartedAt,
    baseUrl: BASE_URL,
    summary: counts,
    customer: { id: CUSTOMER.id, email: CUSTOMER.email },
    personas: { ownerTurf: OWNER_TURF, ownerBus: OWNER_BUS, driverPnd: DRIVER, mediator: state.preflight.mediator },
    preflight: state.preflight,
    flows: results.map((r) => ({ id: r.id, status: r.status, details: r.details })),
    evidence: state.flows,
    pageErrors,
    serverErrors,
    nativeDialogs,
    cleanup: cleanupLines,
  };
  manifest.updatedAt = new Date().toISOString();
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const pf = state.preflight;
  const lines = [
    '# v37d-part2 — Customer Bookings, Inter-City Bus, Pick N Drop Dispatch & Final Launch Verification',
    '',
    `- **Run:** ${new Date().toISOString()} against \`${BASE_URL}\` (headless Chromium, travel date ${TOMORROW} IST)`,
    `- **Summary:** ${counts.PASS} PASS · ${counts.WARN} WARN · ${counts.FAIL} FAIL`,
    `- **Personas:** customer \`${CUSTOMER.email}\`, driver \`${DRIVER.email}\` (separate browser context), owners \`${OWNER_TURF.email}\` / \`${OWNER_BUS.email}\` (RLS sessions), mediator \`${MEDIATOR_EMAIL}\` (RLS session for mediator_* RPCs)`,
    '- **Method:** every customer booking, seat selection, ride request and driver accept/OTP/POD step runs through the real UI. The service key is used only for pre-flight seeding, DB assertions, payment-desk approval via `fulfill_payment_intent`, and cleanup.',
    '',
    '## Pre-flight',
    '',
    `- Elim Arena resource: patched ${JSON.stringify(pf.turf?.patched || {})} (was advance ${pf.turf?.before?.advance_percent}% / deposit ${pf.turf?.before?.deposit_percent}%); active bookings tomorrow before run: ${pf.turf?.conflictsTomorrow}; entitlement ${pf.turf?.entitlement}`,
    `- Lamka Express: seeded \`${ROUTE_A_NAME}\` (per_seat 2D matrix, ${pf.bus?.seatCountA} seats, ₹450 front/window · ₹350 standard, 07:00, 1C+1D held) and \`${ROUTE_B_NAME}\` (per_person, 10 seats, ₹600, 06:00)`,
    `- driver.pnd: kyc ${pf.driver?.kyc_status}, online ${pf.driver?.is_online}, fleet \`${pf.driver?.fleetSlug}\`, hub ${pf.driver?.hub_id}; patched ${JSON.stringify(pf.driver?.patched || {})}`,
    `- Mediator sim persona: ${pf.mediatorCreated ? 'created' : 'existing'} (\`${pf.mediator?.id}\`)`,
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
    FINDINGS_MD,
    '## Cleanup',
    '',
    ...cleanupLines.map((l) => `- ${l}`),
    '',
  ];
  fs.writeFileSync(REPORT_PATH, `${lines.join('\n')}\n`, 'utf8');
  return counts;
}

async function main() {
  console.log(`v37d-part2 against ${BASE_URL} (tomorrow IST ${TOMORROW})`);
  const runStartedAt = new Date(Date.now() - 1000).toISOString();
  state.runStartedAt = runStartedAt;
  await preflight();
  const only = process.env.ONLY;
  const want = (id) => !only || only.split(',').includes(id);
  const browser = await chromium.launch({ headless: HEADLESS });
  let cleanupLines = [];
  try {
    const { context, page } = await newContext(browser, 'customer.lamka');
    try {
      await loginViaUi(page, CUSTOMER.email, SIM_PASSWORD);
      if (want('D7')) await flowD7(page);
      if (want('D8')) await flowD8(page);
      if (want('D9')) await flowD9(page);
      if (want('D12')) await flowD12(page);
      if (want('D13')) await flowD13Pre(page);
      if (want('D10')) await flowD10(browser, page);
      if (want('D11')) await flowD11(page);
      if (want('D13') && want('D11')) await flowD13Post(); // post-half needs D11's payment approval
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
    cleanupLines = await cleanup(runStartedAt);
  }
  const counts = writeOutputs(runStartedAt, cleanupLines);
  console.log(`\nSUMMARY: ${counts.PASS} PASS / ${counts.WARN} WARN / ${counts.FAIL} FAIL; pageErrors=${pageErrors.length}; http5xx=${serverErrors.length}; dialogs=${nativeDialogs.length}`);
  if (pageErrors.length) console.log(pageErrors.join('\n'));
  if (serverErrors.length) console.log(serverErrors.join('\n'));
  process.exit(counts.FAIL ? 1 : 0);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
