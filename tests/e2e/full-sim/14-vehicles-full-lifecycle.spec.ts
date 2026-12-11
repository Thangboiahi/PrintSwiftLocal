import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { parseSeatLayout } from '../../../lib/vehicles/seat-matrix';
import { BASE_URL, OUT_DIR, SIM_PASSWORD, type ViewportName } from './helpers/env';
import { adminApproveIntent, applyPromo, closePaymentModal, hubApproveIntent, latestIntent, profilePlanView, ownerPlanView, startPricingCheckout, submitManualUpi } from './helpers/billing';
import { kycFixture, photoFixture, pngFixture } from './helpers/fixtures';
import { openHubPanel, superadminActor } from './helpers/flows';
import { addGalleryPhotos, fillCore, nextStep, openEditListing, resubmitListing, saveUpdate } from './helpers/listing';
import { finding, flow } from './helpers/ledger';
import { sb, teardownE2e, verifyTeardown } from './helpers/supabase-verify';
import { confirmDialog, designCheck, loginViaUi, newActor, pickCustomSelect, settle, shot, type Actor } from './helpers/ui';

/**
 * v40-SIM1 · Complete Vehicle Booking Lifecycle — 100% through the real web UI.
 *
 *  1. Owner signs up → Business KYC on /onboarding → Hub Manager approves at 390×844 → bell
 *     → /pricing Vehicle & Fleet Starter + "+3 Vehicles & Routes Pack" with simple UPI → hub approves
 *     → entitlements on /profile + /workspace/owner → staff joins via Join Staff QR (booking_checkin)
 *  2. Owner builds 4 vehicles (Bus / Bolero / Sumo / Local Charter) with photos, 360° tour, seat matrix,
 *     payment policy, linked storefront → Hub Manager verifies each at 390 (360° + seat preview)
 *  3. Customers discover via storefront QR (/q/l/<id>, no hub popup) → book Bus (2 seats, LAMKA10, ₹100 token),
 *     Bolero (front seat, full UPI), Sumo (full charter, escrow) and Charter (blocked date refused, Pay at Counter)
 *  4. Day-of: staff scan → amber "Collect ₹X" → "Cash/UPI Collected → Check In"; owner scan → green; replay red;
 *     stranger blocked; charter via manual boarding code; Verified Customer review, bookmark, share
 *  5. Responsive/dark sweep, teardown (0 leftovers)
 *
 * Personas: `*.sim1.e2e@sim.ddoodle.in` (removed in afterAll unless KEEP_SIM_DATA=true).
 * Seeded staff personas reused read-write: hubmanager.lamka@ / mediator.lamka@sim.ddoodle.in.
 *
 *   npx playwright test -c tests/e2e/full-sim 14-vehicles
 */
const CH = 'SIM1';
const STATE = path.join(OUT_DIR, 'sim1-state.json');
const HUBMGR = 'hubmanager.lamka@sim.ddoodle.in';
const MEDIATOR = 'mediator.lamka@sim.ddoodle.in';
const BIZ = 'Lamka Express Travels';

const P = {
  owner: { email: 'vehowner.sim1.e2e@sim.ddoodle.in', name: 'Sim1 Vehicle Owner', phone: '9862001401' },
  staff: { email: 'vehstaff.sim1.e2e@sim.ddoodle.in', name: 'Sim1 Counter Staff', phone: '9862001402' },
  cust1: { email: 'vehcust1.sim1.e2e@sim.ddoodle.in', name: 'Sim1 Customer One', phone: '9862001403' },
  cust2: { email: 'vehcust2.sim1.e2e@sim.ddoodle.in', name: 'Sim1 Customer Two', phone: '9862001404' },
  stranger: { email: 'vehstranger.sim1.e2e@sim.ddoodle.in', name: 'Sim1 Stranger', phone: '9862001405' },
} as const;
type PKey = keyof typeof P;

type VKey = 'bus' | 'bolero' | 'sumo' | 'charter';
interface VehicleSpec {
  key: VKey;
  title: string;
  type: RegExp;
  mode: 'intercity' | 'local';
  category: RegExp;
  booking: RegExp;
  pricing: RegExp;
  policy: 'fixed_token_plus_cash' | 'full_online' | 'percentage_escrow' | 'pay_at_counter';
  token?: number;
  advance?: number;
  route?: { from: string; to: string; dep: string; fare: number; full?: number };
  daily?: number;
  hourly?: number;
  seats: boolean;
}
const VEHICLES: VehicleSpec[] = [
  { key: 'bus', title: 'Lamka Express · Lamka ↔ Aizawl / Sairang', type: /Bus/, mode: 'intercity', category: /Intercity Bus/, booking: /Per-Seat Shared Service Only/, pricing: /Fixed Route/, policy: 'fixed_token_plus_cash', token: 100, route: { from: 'Lamka', to: 'Aizawl (Sairang)', dep: '06:30 AM', fare: 900 }, seats: true },
  { key: 'bolero', title: 'Lamka ↔ Imphal Express Bolero', type: /Pickup \/ Bolero/, mode: 'intercity', category: /Intercity Bolero/, booking: /Per-Seat Shared Service Only/, pricing: /Fixed Route/, policy: 'full_online', route: { from: 'Lamka', to: 'Imphal', dep: '07:00 AM', fare: 450 }, seats: true },
  { key: 'sumo', title: 'Lamka ↔ Silchar Gold Sumo', type: /Pickup \/ Bolero/, mode: 'intercity', category: /Intercity Sumo/, booking: /Both Full Vehicle & Per-Seat/, pricing: /Fixed Route/, policy: 'percentage_escrow', advance: 30, route: { from: 'Lamka', to: 'Silchar', dep: '05:30 AM', fare: 1100, full: 8500 }, seats: true },
  { key: 'charter', title: 'Lamka Wedding & Hill Bolero', type: /Pickup \/ Bolero/, mode: 'local', category: /Local Charter/, booking: /Full Vehicle Charter Only/, pricing: /Daily Charter/, policy: 'pay_at_counter', daily: 3500, hourly: 450, seats: false },
];

// ─── state ───────────────────────────────────────────────────────────────────
type S = {
  users: Partial<Record<PKey, string>>;
  appCode?: string;
  listingId?: string;
  vehicles: Partial<Record<VKey, string>>;
  bookings: Record<string, string>;
  blockedDay?: string;
};
const read = (): S => {
  try {
    return JSON.parse(fs.readFileSync(STATE, 'utf8'));
  } catch {
    return { users: {}, vehicles: {}, bookings: {} };
  }
};
const save = (patch: Partial<S>) => fs.writeFileSync(STATE, JSON.stringify({ ...read(), ...patch }, null, 2));

const log = (title: string, detail = '') => flow(CH, title, 'PASS', detail);

test.describe.configure({ mode: 'serial' });
test.setTimeout(20 * 60_000);

// ─── UI helpers ──────────────────────────────────────────────────────────────
async function actor(browser: Browser, who: PKey | 'hubmgr' | 'mediator', vp: ViewportName = 'mobile', colorScheme: 'light' | 'dark' = 'light') {
  const email = who === 'hubmgr' ? HUBMGR : who === 'mediator' ? MEDIATOR : P[who].email;
  const a = await newActor(browser, CH, `sim1-${who}`, { viewport: vp, colorScheme, storageKey: `sim1-${who}-${vp}` });
  await loginViaUi(a, email);
  await settle(a.page, 1200);
  return a;
}

async function uiSignup(browser: Browser, who: PKey) {
  const p = P[who];
  const existing = (await sb.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === p.email);
  if (existing) return existing.id;
  const a = await newActor(browser, CH, `signup-${who}`, { viewport: 'mobile' });
  try {
    await a.page.goto('/signup', { waitUntil: 'load' });
    await settle(a.page, 1000);
    await a.page.getByPlaceholder('e.g. Thangboi Haokip').fill(p.name);
    await a.page.locator('input[type="email"]').first().fill(p.email);
    const pw = a.page.locator('input[type="password"]');
    await pw.nth(0).fill(SIM_PASSWORD);
    if ((await pw.count()) > 1) await pw.nth(1).fill(SIM_PASSWORD);
    for (const c of await a.page.getByRole('checkbox').filter({ visible: true }).all()) if (!(await c.isChecked())) await c.check({ force: true }).catch(() => {});
    await a.page.getByTestId('auth-email-submit-btn').click();
    await a.page.getByTestId('auth-info-banner').or(a.page.getByTestId('auth-error-banner')).first().waitFor({ timeout: 30_000 }).catch(() => {});
    if (await a.page.getByTestId('auth-error-banner').isVisible().catch(() => false)) throw new Error(`signup error: ${await a.page.getByTestId('auth-error-banner').textContent()}`);
    await settle(a.page, 1500);
  } finally {
    await a.close();
  }
  const created = (await sb.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === p.email);
  if (!created) throw new Error(`signup did not create ${p.email}`);
  // Service key only to read/complete email verification (allowed by the sim law).
  if (!created.email_confirmed_at) await sb.auth.admin.updateUserById(created.id, { email_confirm: true });
  return created.id;
}

/** Post-signup 2-step profile wizard, if it shows. */
async function completeSetupWizard(a: Actor, who: PKey) {
  const name = a.page.getByPlaceholder(/Thangboi/).filter({ visible: true }).first();
  if (!(await name.count())) return;
  if (!(await name.inputValue())) await name.fill(P[who].name);
  const digits = a.page.locator('[data-testid$="-digits"]').filter({ visible: true }).first();
  if ((await digits.count()) && !(await digits.inputValue())) await digits.fill(P[who].phone);
  const next = a.page.getByRole('button', { name: /continue|next|save|finish|get started/i }).filter({ visible: true }).last();
  if (await next.count()) await next.click();
  await settle(a.page, 1500);
  const next2 = a.page.getByRole('button', { name: /continue|finish|get started|done|skip/i }).filter({ visible: true }).last();
  if (await next2.count()) await next2.click().catch(() => {});
  await settle(a.page, 1500);
}

async function dismissHubPopup(page: Page) {
  const pick = page.getByTestId('hub-welcome-select-churachandpur');
  if (await pick.isVisible().catch(() => false)) {
    await pick.click();
    return true;
  }
  return false;
}

async function confirmIn(page: Page, name: RegExp) {
  const dlg = page.locator('[role="dialog"][aria-modal="true"], [role="alertdialog"]').filter({ visible: true }).last();
  if (await dlg.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) {
    const btn = dlg.getByRole('button', { name }).last();
    if (await btn.count()) await btn.click();
  }
}

/** Opens a CustomDateTimeInput and picks a calendar day (keeps the time). */
async function pickDay(page: Page, trigger: Locator, day: Date) {
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  const done = page.getByTestId('custom-datetime-done-btn').filter({ visible: true }).last();
  await done.waitFor();
  const pop = done.locator('xpath=ancestor::div[.//button[@aria-label="Next month"]][1]');
  const want = day.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  for (let i = 0; i < 3; i++) {
    if (((await pop.textContent()) || '').includes(want)) break;
    await pop.getByRole('button', { name: 'Next month' }).click();
  }
  await pop.getByRole('button', { name: String(day.getDate()), exact: true }).first().click();
  if (await done.isVisible().catch(() => false)) await done.click();
  await page.waitForTimeout(300);
}

async function bellShows(a: Actor, re: RegExp) {
  await a.page.goto('/', { waitUntil: 'load' });
  await settle(a.page, 1500);
  await a.page.getByTestId('header-activity-btn').filter({ visible: true }).first().click();
  const drawer = a.page.locator('[data-notification-inbox-root="true"]').filter({ visible: true }).last();
  await drawer.waitFor({ timeout: 20_000 });
  await expect(drawer).toContainText(re, { timeout: 30_000 });
  await a.page.keyboard.press('Escape');
}

async function overflowX(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

// ─── teardown ────────────────────────────────────────────────────────────────
test.afterAll(async () => {
  if (process.env.KEEP_SIM_DATA === 'true') return;
  const s = read();
  const ids = Object.values(s.users).filter(Boolean) as string[];
  const lines: string[] = [];
  await teardownE2e((l) => lines.push(l), s.listingId ? [s.listingId] : [], ids);
  const left = await verifyTeardown(ids);
  flow(CH, 'teardown', left.length ? 'FAIL' : 'PASS', left.length ? left.join('; ') : `0 leftovers · ${lines.length} ops`);
  if (!left.length) fs.rmSync(STATE, { force: true });
});

// ─── 1. Owner onboarding, plan & staff ───────────────────────────────────────
test('SIM1-01 owner signup → KYC → hub approval (390) → bell', async ({ browser }) => {
  const s = read();
  for (const k of Object.keys(P) as PKey[]) s.users[k] = await uiSignup(browser, k);
  save({ users: s.users });
  log('UI signups', Object.keys(P).join(', '));

  if (!s.appCode) {
    const a = await actor(browser, 'owner');
    try {
      await completeSetupWizard(a, 'owner');
      await a.page.goto('/onboarding?track=business', { waitUntil: 'load' });
      await settle(a.page, 1500);
      const card = a.page.getByTestId('onboarding-track-card-business');
      if (await card.count()) await card.click();
      const name = a.page.locator('#onboarding-full-name');
      if (!(await name.inputValue())) await name.fill(P.owner.name);
      const digits = a.page.getByTestId('onboarding-phone-input-digits');
      if ((await digits.count()) && !(await digits.inputValue()).replace(/\D/g, '')) await digits.fill(P.owner.phone);
      const hub = a.page.getByTestId('onboarding-hub-select');
      if (/Select Service Hub/i.test((await hub.textContent()) || '')) await pickCustomSelect(a.page, hub, /Lamka|Churachandpur/);
      const loc = a.page.locator('#partner-onboarding-locality');
      if (await loc.count()) {
        await loc.fill('Tuibong');
        await a.page.waitForTimeout(900);
        const opt = a.page.locator('[role="option"]').filter({ visible: true }).first();
        if (await opt.count()) await opt.click();
      }
      await a.page.locator('#onboarding-business-name').fill(BIZ);
      await pickCustomSelect(a.page, a.page.getByTestId('onboarding-business-vertical'), 'General Business / Service');
      for (const d of ['gov_id', 'storefront_photo', 'trade_license']) {
        const slot = a.page.getByTestId(`kyc-upload-slot-${d}`);
        if (await slot.count()) await slot.locator('input[type="file"]').setInputFiles(kycFixture(d));
        await a.page.waitForTimeout(400);
      }
      await designCheck(a, CH, 'sim1-onboarding-business');
      const ack = a.page.getByTestId('onboarding-fee-ack-checkbox');
      if ((await ack.count()) && !(await ack.isChecked())) await ack.check({ force: true });
      await a.page.getByTestId('onboarding-submit-btn').click();
      await confirmIn(a.page, /submit|confirm|send/i);
      await a.page.getByTestId('onboarding-submit-success').or(a.page.getByTestId('selected-track-pending-guard')).first().waitFor({ timeout: 90_000 });
    } finally {
      await a.close();
    }
    const { data } = await sb.from('partner_applications').select('application_code,status').eq('applicant_id', s.users.owner!).order('created_at', { ascending: false }).limit(1);
    expect(data?.[0]?.status).toBe('submitted');
    save({ appCode: data![0].application_code });
    log('owner Business KYC submitted', data![0].application_code);
  }

  const code = read().appCode!;
  const { data: app0 } = await sb.from('partner_applications').select('status').eq('application_code', code).single();
  if (app0?.status !== 'approved') {
    const h = await actor(browser, 'hubmgr', 'mobile');
    try {
      await openHubPanel(h, 'partners');
      await designCheck(h, CH, 'sim1-hub-partner-kyc-390');
      const search = h.page.getByTestId('partner-apps-search-input').filter({ visible: true }).first();
      await search.fill(code);
      await settle(h.page, 1000);
      await h.page.getByTestId(`review-partner-app-${code}`).or(h.page.getByTestId(`review-partner-app-mobile-${code}`)).filter({ visible: true }).first().click();
      await h.page.getByTestId('partner-app-approve-btn').waitFor();
      const planSel = h.page.getByTestId('partner-approve-starting-plan-select');
      if (await planSel.isVisible().catch(() => false)) await pickCustomSelect(h.page, planSel, /Default Free|Free/).catch(() => {});
      await h.page.locator('#partner-reviewer-notes').fill('sim1 · KYC verified on mobile by hub manager');
      await h.page.getByTestId('partner-app-approve-btn').click();
      await confirmIn(h.page, /approve|confirm/i);
      // Approval provisions the storefront too; wait for it instead of a fixed pause.
      await expect
        .poll(async () => (await sb.from('partner_applications').select('status').eq('application_code', code).single()).data?.status, { timeout: 90_000 })
        .toBe('approved');
    } finally {
      await h.close();
    }
  }
  const { data: app } = await sb.from('partner_applications').select('status').eq('application_code', code).single();
  expect(app?.status).toBe('approved');
  const { data: lst } = await sb.from('listings').select('id,title').eq('owner_id', read().users.owner!).order('created_at').limit(1);
  expect(lst?.[0]?.id).toBeTruthy();
  save({ listingId: lst![0].id });
  log('hub manager approved owner KYC at 390', `listing ${lst![0].id}`);

  const o = await actor(browser, 'owner');
  try {
    await bellShows(o, /approved|welcome|application/i);
    log('owner bell shows approval');
  } finally {
    await o.close();
  }
});

test('SIM1-01b owner completes the KYC draft storefront in the 4-step editor → hub publishes it (390)', async ({ browser }) => {
  const s = read();
  const status = async () => (await sb.from('listings').select('status').eq('id', s.listingId!).single()).data?.status as string;
  if ((await status()) === 'draft') {
    const o = await actor(browser, 'owner');
    try {
      await openEditListing(o, s.listingId!);
      await fillCore(o.page, { vertical: 'general', title: BIZ, phone: P.owner.phone, pitch: 'Lamka bus, Bolero & Sumo bookings · sim1' });
      await nextStep(o.page);
      await nextStep(o.page);
      await nextStep(o.page);
      await addGalleryPhotos(o.page, 1, { seed: 41 });
      await designCheck(o, CH, 'sim1-storefront-editor-media');
      await saveUpdate(o.page);
      if ((await status()) === 'draft') await resubmitListing(o, s.listingId!);
    } finally {
      await o.close();
    }
  }
  expect(await status()).not.toBe('draft');
  log('owner submitted storefront', await status());
  if ((await status()) !== 'published') {
    const h = await actor(browser, 'hubmgr', 'mobile');
    try {
      await openHubPanel(h, 'listings');
      const sub = h.page.getByTestId('hub-moderation-subtab-listings');
      if (await sub.count()) await sub.click();
      await settle(h.page, 1200);
      const cards = h.page.getByTestId('hub-listings-view-cards');
      if (await cards.count()) await cards.click();
      await h.page.getByTestId('hub-listings-search-input').filter({ visible: true }).first().fill(BIZ);
      await settle(h.page, 1200);
      const card = h.page.getByTestId(`hub-listing-card-${s.listingId}`).filter({ visible: true }).first();
      await card.waitFor({ timeout: 30_000 });
      await card.getByRole('button', { name: /^\s*Approve\s*$/ }).first().click();
      await confirmDialog(h.page);
      const until = Date.now() + 45_000;
      while (Date.now() < until && (await status()) !== 'published') await h.page.waitForTimeout(1500);
    } finally {
      await h.close();
    }
  }
  expect(await status()).toBe('published');
  log('hub published storefront at 390', s.listingId);
});

test('SIM1-02 /pricing Vehicle & Fleet Starter + "+3 Vehicles & Routes Pack" via simple UPI → hub approves', async ({ browser }) => {
  const s = read();
  const o = await actor(browser, 'owner');
  const h = await actor(browser, 'hubmgr', 'mobile');
  try {
    for (const [slug, addon] of [['vehicle_booking_starter', false], ['addon_extra_vehicles', true]] as const) {
      const { data: subs } = await sb.from('user_subscriptions').select('id,status,subscription_plans:plan_id(slug)').eq('user_id', s.users.owner!);
      if ((subs || []).some((r) => (r as unknown as { status: string; subscription_plans: { slug: string } | null }).subscription_plans?.slug === slug && r.status === 'active')) continue;
      const since = new Date().toISOString();
      await startPricingCheckout(o, slug, { addon });
      await designCheck(o, CH, `sim1-pricing-checkout-${slug}`);
      const modal = o.page.getByTestId('universal-payment-modal');
      await expect(modal).toContainText(/Plan Subscription|Vehicle & Fleet Starter|\+3 Vehicles/);
      await expect(modal).not.toContainText(/Bulletin Subscription/);
      await submitManualUpi(o.page);
      await closePaymentModal(o.page);
      const intent = await latestIntent(s.users.owner!, since);
      expect(intent?.status).toBe('pending_manual');
      await hubApproveIntent(h, intent!);
      const { data: pi } = await sb.from('payment_intents').select('status').eq('id', intent!.id).single();
      expect(pi?.status).toMatch(/succeeded|fulfilled|approved|paid|completed/);
      log(`plan ${slug} paid + hub-approved`, intent!.intent_code);
    }
    const prof = await profilePlanView(o);
    expect(prof.text).toMatch(/Vehicle & Fleet Starter/);
    expect(prof.text).toMatch(/\+3 Vehicles/);
    const own = await ownerPlanView(o);
    log('entitlements visible', `${prof.text.slice(0, 120)} | ${own.text.slice(0, 120)}`);
    await o.page.goto('/activity', { waitUntil: 'load' });
    await settle(o.page, 2000);
    const body = await o.page.locator('main').innerText();
    if (/Bulletin Subscription/.test(body)) finding(CH, 'P1', '/activity still labels vehicle plan as Bulletin Subscription', body.slice(0, 200));
    expect(body).not.toMatch(/Bulletin Subscription/);
  } finally {
    await o.close();
    await h.close();
  }
});

test('SIM1-03 Join Staff QR (booking_checkin) claimed by vehstaff', async ({ browser }) => {
  const s = read();
  const { data: del } = await sb.from('staff_delegations').select('id,vertical_scopes,permissions').eq('staff_id', s.users.staff!).eq('listing_id', s.listingId!);
  if (JSON.stringify(del || []).includes('booking_checkin')) return;
  const o = await actor(browser, 'owner');
  let url = '';
  try {
    await o.page.goto('/workspace/owner?tab=staff', { waitUntil: 'load' });
    await o.page.getByTestId('staff-delegation-manager').waitFor({ timeout: 90_000 });
    await settle(o.page, 1500);
    await o.page.getByTestId('open-staff-invite-qr-btn').click();
    const modal = o.page.getByTestId('staff-invite-qr-modal');
    await modal.waitFor();
    for (const chip of await modal.locator('[data-testid^="staff-invite-qr-scope-"]').all()) {
      const id = (await chip.getAttribute('data-testid')) || '';
      const on = (await chip.getAttribute('aria-checked')) === 'true';
      if (id.endsWith('-booking_checkin') !== on) await chip.click();
    }
    await designCheck(o, CH, 'sim1-staff-invite-qr');
    await modal.getByTestId('staff-invite-qr-create-btn').click();
    await modal.getByTestId('staff-invite-qr-image').waitFor({ timeout: 30_000 });
    url = ((await modal.getByTestId('staff-invite-qr-url').textContent()) || '').trim();
    expect(url).toMatch(/\/q\/staff\//);
  } finally {
    await o.close();
  }
  const st = await actor(browser, 'staff');
  try {
    await completeSetupWizard(st, 'staff');
    // The printed QR targets the public site; the sim always stays on localhost (same path).
    await st.page.goto(`${BASE_URL}${url.replace(/^.*?\/q\/staff\//, '/q/staff/')}`, { waitUntil: 'load' });
    await expect(st.page.getByTestId('q-pass-landing')).toHaveAttribute('data-intent', 'staff_invite');
    const hubPopup = await dismissHubPopup(st.page);
    if (hubPopup) finding(CH, 'P2', 'Hub popup shown on /q/staff link', url);
    await st.page.getByTestId('q-pass-verify-btn').click();
    await expect(st.page.getByTestId('q-pass-result')).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
  } finally {
    await st.close();
  }
  const { data: d2 } = await sb.from('staff_delegations').select('vertical_scopes,permissions,status').eq('staff_id', s.users.staff!).eq('listing_id', s.listingId!);
  expect(JSON.stringify(d2)).toContain('booking_checkin');
  log('staff joined via QR with booking_checkin');
});

// ─── 2. Vehicles ─────────────────────────────────────────────────────────────
async function openFleet(a: Actor) {
  await a.page.goto('/workspace/owner?tab=vehicles', { waitUntil: 'load' });
  const mgr = a.page.getByTestId('vehicle-fleet-calendar-manager');
  if (!(await mgr.waitFor({ timeout: 45_000 }).then(() => true, () => false))) {
    await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
    await a.page.getByTestId('owner-listings-subview-vehicles').click();
    await mgr.waitFor({ timeout: 60_000 });
  }
  await settle(a.page, 1500);
}

async function createVehicle(a: Actor, v: VehicleSpec, listingTitle: string) {
  const page = a.page;
  await pickCustomSelect(page, page.getByTestId('fleet-listing-selector'), '+ Create New Vehicle Listing');
  await pickCustomSelect(page, page.getByTestId('fleet-vehicle-type-select'), v.type);
  await page.getByLabel('Listing Title').fill(v.title);
  await page.getByLabel('Stand Locality').fill('Tuibong Bus Stand');
  await page.getByLabel('Vehicle Registration No.').fill(`MN-02-S1-${Math.floor(1000 + Math.random() * 8999)}`);
  await page.getByLabel('Description & Terms').fill(`${v.title} · sim1 · luggage on roof, no smoking.`);
  await page.getByTestId(`fleet-service-mode-${v.mode}`).click();
  await pickCustomSelect(page, page.getByTestId('fleet-service-category-select'), v.category);
  await pickCustomSelect(page, page.getByTestId('fleet-booking-mode-select'), v.booking);
  await pickCustomSelect(page, page.getByTestId('fleet-pricing-model-select'), v.pricing);
  await page.getByTestId(`fleet-payment-policy-${v.policy}`).click();
  if (v.token) await page.getByTestId('fleet-fixed-token-input').fill(String(v.token));
  if (v.advance) await page.getByLabel('Advance %').fill(String(v.advance));
  if (v.daily) await page.getByLabel('Daily Charter (₹)').fill(String(v.daily));
  if (v.hourly) await page.getByLabel('Hourly Rate (₹)').fill(String(v.hourly));
  if (v.route) {
    await page.getByPlaceholder('Origin').fill(v.route.from);
    await page.getByPlaceholder('Destination').fill(v.route.to);
    await page.getByPlaceholder('Dep. e.g. 06:30 AM').fill(v.route.dep);
    await page.getByPlaceholder('Fare ₹').fill(String(v.route.fare));
    if (v.route.full) await page.getByPlaceholder('Full Car ₹ (opt)').fill(String(v.route.full));
    await page.getByPlaceholder('Full Car ₹ (opt)').locator('xpath=following-sibling::button[1]').click();
  }
  if (v.seats) {
    const sec = page.getByTestId('fleet-seat-matrix-section');
    if (!(await sec.getAttribute('open').then((x) => x !== null))) await sec.locator('summary').click();
    const suggest = page.getByTestId('fleet-seat-suggest-btn');
    if (await suggest.isVisible().catch(() => false)) await suggest.click();
  }
  await page.getByTestId('fleet-gallery-file-input').setInputFiles([photoFixture(11), photoFixture(12)]);
  await page.getByTestId('fleet-panorama-file-input').setInputFiles(pngFixture(`pano-${v.key}`, 2048, 1024, [60, 110, 150]));
  await pickCustomSelect(page, page.getByTestId('fleet-linked-storefront-select'), listingTitle);
  if (v.key === 'charter') {
    const enlist = page.getByTestId('fleet-pnd-bridge-card');
    if (await enlist.isVisible().catch(() => false)) {
      const apply = page.getByTestId('fleet-pnd-apply-link');
      flow(CH, 'PnD bridge card visible on charter', 'PASS', (await apply.isVisible().catch(() => false)) ? 'apply-as-driver link shown (no driver KYC yet)' : 'enlist toggle shown');
    }
  }
  await designCheck(a, CH, `sim1-fleet-editor-${v.key}`);
  await page.getByTestId('fleet-save-listing-btn').click();
  await confirmIn(page, /save|publish|confirm/i);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const { data } = await sb.from('vehicle_listings').select('id').eq('owner_id', read().users.owner!).eq('title', v.title).limit(1);
    if (data?.[0]?.id) return data[0].id as string;
    await page.waitForTimeout(1500);
  }
  const err = await page.locator('[role="alert"]').filter({ visible: true }).first().textContent().catch(() => '');
  throw new Error(`vehicle ${v.key} not saved ${err ? `: ${err}` : ''}`);
}

test('SIM1-04 owner creates 4 vehicles (photos, 360°, seat matrix, policy, storefront link) + maintenance block', async ({ browser }) => {
  const s = read();
  const a = await actor(browser, 'owner', 'mobile');
  try {
    await openFleet(a);
    await designCheck(a, CH, 'sim1-fleet-manager-390');
    const createdNow = new Set<string>();
    for (const v of VEHICLES) {
      if (s.vehicles[v.key]) continue;
      s.vehicles[v.key] = await createVehicle(a, v, BIZ);
      createdNow.add(s.vehicles[v.key]!);
      save({ vehicles: s.vehicles });
      log(`vehicle ${v.key} created`, s.vehicles[v.key]);
      await openFleet(a);
    }
    const { data: rows } = await sb.from('vehicle_listings').select('id,title,payment_policy,fixed_token_inr,seat_layout_json,panorama_360_urls,image_urls,linked_listing_id,is_verified').in('id', Object.values(s.vehicles));
    for (const r of rows || []) {
      expect((r.panorama_360_urls || []).length, `${r.title} 360°`).toBeGreaterThan(0);
      expect((r.image_urls || []).length, `${r.title} photos`).toBeGreaterThan(0);
      expect(r.linked_listing_id, `${r.title} storefront link`).toBe(s.listingId);
      if (createdNow.has(r.id)) expect(r.is_verified, `${r.title} cannot self-verify`).toBe(false);
    }
    expect(rows?.find((r) => r.id === s.vehicles.bus)?.fixed_token_inr).toBe(100);
    expect(parseSeatLayout(rows?.find((r) => r.id === s.vehicles.bus)?.seat_layout_json)).not.toBeNull();

    // Maintenance block on the charter: start day +3, end day +5 → the whole of day +4 is blocked
    // whatever times the picker keeps.
    const blocked = new Date();
    blocked.setDate(blocked.getDate() + 3);
    const middle = new Date(blocked);
    middle.setDate(middle.getDate() + 1);
    const covers = async () => {
      const from = new Date(middle);
      from.setHours(9, 0, 0, 0);
      const to = new Date(middle);
      to.setHours(17, 0, 0, 0);
      const { count } = await sb.from('vehicle_availability_blocks').select('*', { count: 'exact', head: true }).eq('vehicle_listing_id', s.vehicles.charter!).lte('start_time', from.toISOString()).gte('end_time', to.toISOString());
      return Boolean(count);
    };
    if (!(await covers())) {
      await a.page.getByTestId('fleet-inner-tab-calendar').click();
      await a.page.getByTestId('fleet-add-block-btn').scrollIntoViewIfNeeded();
      await pickCustomSelect(a.page, a.page.getByTestId('block-vehicle-select'), VEHICLES[3].title);
      await pickDay(a.page, a.page.getByTestId('fleet-block-start'), blocked);
      const end = new Date(blocked);
      end.setDate(end.getDate() + 2);
      await pickDay(a.page, a.page.getByTestId('fleet-block-end'), end);
      await pickCustomSelect(a.page, a.page.getByTestId('block-reason-select'), 'Maintenance');
      await a.page.getByTestId('fleet-add-block-btn').click();
      await confirmIn(a.page, /Block Dates/);
      await settle(a.page, 2500);
    }
    expect(await covers(), 'maintenance block covers the whole middle day').toBe(true);
    const { data: blk } = await sb.from('vehicle_availability_blocks').select('start_time,end_time,reason').eq('vehicle_listing_id', s.vehicles.charter!).order('start_time');
    save({ blockedDay: middle.toISOString() });
    log('maintenance block saved', JSON.stringify(blk));
  } finally {
    await a.close();
  }
});

test('SIM1-05 hub manager verifies all 4 vehicles at 390 (360° + seat preview)', async ({ browser }) => {
  const s = read();
  const h = await actor(browser, 'hubmgr', 'mobile');
  try {
    await openHubPanel(h, 'verticals');
    await h.page.getByTestId('hub-verticals-tab-bookings-stays-bus').click();
    await h.page.getByTestId('hub-bookings-governance-panel').waitFor({ timeout: 45_000 });
    await settle(h.page, 2000);
    await designCheck(h, CH, 'sim1-hub-vehicles-390');
    for (const v of VEHICLES) {
      const id = s.vehicles[v.key]!;
      const prev = h.page.getByTestId(`hub-vehicle-preview-${id}`);
      await prev.scrollIntoViewIfNeeded();
      await prev.locator('summary').click();
      await expect(prev).toContainText(/1 tour|2 tours/);
      if (v.seats) await expect(prev).toContainText(/-seat map/);
      const btn = h.page.getByTestId(`hub-vehicle-toggle-${id}`);
      const label = ((await btn.textContent()) || '').trim();
      if (/Verify/.test(label)) {
        await btn.click();
        await expect(btn).toContainText(/Pause Stand/, { timeout: 20_000 });
      }
      log(`hub verified ${v.key}`, label);
    }
  } finally {
    await h.close();
  }
  const { data } = await sb.from('vehicle_listings').select('is_active,is_verified').in('id', Object.values(s.vehicles));
  expect(data?.every((r) => r.is_active && r.is_verified)).toBe(true);
});

// ─── 3. Customers ────────────────────────────────────────────────────────────
async function openVehicle(a: Actor, id: string) {
  await a.page.goto(`/vehicles/${id}`, { waitUntil: 'load' });
  await settle(a.page, 1500);
  await dismissHubPopup(a.page);
}

async function reserve(a: Actor, opts: { seats?: number; full?: boolean; day?: Date; expectError?: RegExp }) {
  const page = a.page;
  // 1) Booking card on the page: mode → dates → seats.
  if (opts.full) {
    const fullOpt = page.getByRole('button', { name: /^\s*Full Vehicle/i }).filter({ visible: true }).first();
    if (await fullOpt.isEnabled().catch(() => false)) await fullOpt.click();
  }
  if (opts.day) {
    await pickDay(page, page.getByTestId('vehicle-booking-start'), opts.day);
    await pickDay(page, page.getByTestId('vehicle-booking-end'), opts.day);
  }
  const picked: string[] = [];
  if (opts.seats) {
    const free = page.getByTestId('vehicle-seat-picker').locator('[data-testid^="seat-pick-"]:not([disabled])');
    await free.first().waitFor({ timeout: 20_000 });
    for (let i = 0; i < opts.seats; i++) {
      const seat = free.nth(i);
      picked.push(((await seat.getAttribute('data-testid')) || '').replace('seat-pick-', ''));
    }
    for (const l of picked) await page.getByTestId(`seat-pick-${l}`).click();
  }
  const btn = page.getByTestId('vehicle-reserve-btn').filter({ visible: true }).first();
  if (opts.expectError) {
    const card = btn.locator('xpath=ancestor::form[1]');
    await expect(card).toContainText(opts.expectError, { timeout: 15_000 });
    await expect(btn).toBeDisabled();
    return { picked, refused: true };
  }
  await designCheck(a, CH, `sim1-booking-card-${a.label}`);
  // 2) Reserve modal: pickup + phone, then submit + confirm.
  await btn.click();
  const dialog = page.locator('[role="dialog"]').filter({ hasText: /Reserve / }).filter({ visible: true }).last();
  await dialog.waitFor();
  if (picked.length) await expect(dialog).toContainText(`Seats ${picked.join(', ')}`);
  const phone = dialog.locator('[data-testid$="-digits"]').filter({ visible: true }).first();
  if ((await phone.count()) && !(await phone.inputValue()).replace(/\D/g, '')) await phone.fill(P.cust1.phone);
  await designCheck(a, CH, `sim1-reserve-${a.label}`);
  await dialog.locator('button[type="submit"]').last().click();
  await confirmIn(page, /Lock Slot|Send Booking Request|Confirm/i);
  return { picked, refused: false };
}

test('SIM1-06 storefront QR → /q/l (no hub popup) → bus 2 seats + LAMKA10 + ₹100 token; seats locked for cust2', async ({ browser }) => {
  const s = read();
  const c1 = await actor(browser, 'cust1');
  try {
    await completeSetupWizard(c1, 'cust1');
    await c1.context.addInitScript(() => {
      try {
        window.localStorage.removeItem('psl_hub_selected');
      } catch {
        /* ignore */
      }
    });
    await c1.page.goto(`/q/l/${s.listingId}`, { waitUntil: 'load' });
    await settle(c1.page, 2000);
    expect(await c1.page.getByTestId('hub-welcome-modal').isVisible().catch(() => false), 'hub popup on /q/l').toBe(false);
    const strip = c1.page.getByTestId('listing-linked-vehicles');
    await expect(strip).toBeVisible({ timeout: 30_000 });
    await designCheck(c1, CH, 'sim1-storefront-linked-vehicles');
    await strip.getByTestId(`listing-linked-vehicle-${s.vehicles.bus}`).click();
    await c1.page.waitForURL(/\/vehicles\//);
    await settle(c1.page, 1500);
    log('QR → storefront → bus', c1.page.url());

    const { picked } = await reserve(c1, { seats: 2 });
    await c1.page.getByTestId('universal-payment-modal').waitFor({ timeout: 60_000 });
    const promo = await applyPromo(c1.page, 'LAMKA10');
    log('promo LAMKA10', JSON.stringify(promo));
    await submitManualUpi(c1.page);
    await closePaymentModal(c1.page);
    const { data: bk } = await sb.from('vehicle_bookings').select('id,booking_code,seat_labels,advance_amount_inr,balance_due_inr,payment_intent_id,status').eq('customer_id', s.users.cust1!).eq('vehicle_listing_id', s.vehicles.bus!).order('created_at', { ascending: false }).limit(1);
    const b = bk![0];
    expect(b.seat_labels.sort()).toEqual(picked.sort());
    expect(Number(b.advance_amount_inr)).toBe(100);
    s.bookings.bus = b.booking_code;
    save({ bookings: s.bookings });
    // Owner side: the payments desk approves the UPI token (hub manager).
    const { data: pi } = await sb.from('payment_intents').select('id,intent_code,status,amount_inr,user_id').eq('id', b.payment_intent_id).single();
    const h = await actor(browser, 'hubmgr', 'mobile');
    try {
      await hubApproveIntent(h, pi as never);
    } finally {
      await h.close();
    }
    const { data: b2 } = await sb.from('vehicle_bookings').select('status').eq('id', b.id).single();
    expect(b2?.status).toBe('confirmed');
    log('bus booking confirmed', `${b.booking_code} seats ${picked.join(',')} token ₹${b.advance_amount_inr} intent ₹${(pi as { amount_inr: number }).amount_inr}`);
  } finally {
    await c1.close();
  }

  const c2 = await actor(browser, 'cust2');
  try {
    await completeSetupWizard(c2, 'cust2');
    await openVehicle(c2, s.vehicles.bus!);
    const { data: bk } = await sb.from('vehicle_bookings').select('seat_labels').eq('booking_code', s.bookings.bus).single();
    for (const l of bk!.seat_labels as string[]) await expect(c2.page.getByTestId(`seat-pick-${l}`)).toBeDisabled({ timeout: 20_000 });
    log('bus seats locked for cust2', (bk!.seat_labels as string[]).join(','));
  } finally {
    await c2.close();
  }
});

async function latestBooking(customer: string, vehicle: string) {
  const { data } = await sb.from('vehicle_bookings').select('id,booking_code,status,booking_mode,total_fare_inr,advance_amount_inr,balance_due_inr,payment_intent_id').eq('customer_id', customer).eq('vehicle_listing_id', vehicle).order('created_at', { ascending: false }).limit(1);
  return data?.[0] ?? null;
}

async function approveIfPending(h: Actor, intentId: string | null) {
  if (!intentId) return;
  const { data: pi } = await sb.from('payment_intents').select('id,intent_code,status').eq('id', intentId).single();
  if (pi?.status === 'pending_manual') await hubApproveIntent(h, pi as never);
}

test('SIM1-07 Bolero front seat full UPI (cust2) · Sumo full charter escrow (cust1) · Charter blocked date refused → Pay at Counter', async ({ browser }) => {
  const s = read();
  const h = await actor(browser, 'hubmgr', 'mobile');
  try {
    // Bolero — cust2, first seat, full fare online.
    if (!(await latestBooking(s.users.cust2!, s.vehicles.bolero!))) {
    const c2 = await actor(browser, 'cust2');
    try {
      await openVehicle(c2, s.vehicles.bolero!);
      await expect(c2.page.getByTestId('vehicle-payment-policy-title')).toContainText('Full Fare Online');
      await reserve(c2, { seats: 1 });
      await c2.page.getByTestId('universal-payment-modal').waitFor({ timeout: 60_000 });
      await submitManualUpi(c2.page);
      await closePaymentModal(c2.page);
    } finally {
      await c2.close();
    }
    }
    const { data: bo } = await sb.from('vehicle_bookings').select('id,booking_code,total_fare_inr,advance_amount_inr,balance_due_inr,payment_intent_id').eq('customer_id', s.users.cust2!).eq('vehicle_listing_id', s.vehicles.bolero!).order('created_at', { ascending: false }).limit(1);
    expect(Number(bo![0].balance_due_inr)).toBe(0);
    await approveIfPending(h, bo![0].payment_intent_id);
    s.bookings.bolero = bo![0].booking_code;

    // Sumo — cust1, full vehicle, escrow advance; approved by admin desk (mediator has no UPI desk).
    if (!(await latestBooking(s.users.cust1!, s.vehicles.sumo!))) {
    const c1 = await actor(browser, 'cust1');
    try {
      await openVehicle(c1, s.vehicles.sumo!);
      await reserve(c1, { full: true });
      await c1.page.getByTestId('universal-payment-modal').waitFor({ timeout: 60_000 });
      await submitManualUpi(c1.page);
      await closePaymentModal(c1.page);
    } finally {
      await c1.close();
    }
    }
    const { data: su } = await sb.from('vehicle_bookings').select('id,booking_code,booking_mode,advance_amount_inr,total_fare_inr,payment_intent_id').eq('customer_id', s.users.cust1!).eq('vehicle_listing_id', s.vehicles.sumo!).order('created_at', { ascending: false }).limit(1);
    expect(su![0].booking_mode).toBe('full_vehicle');
    await approveIfPending(h, su![0].payment_intent_id);
    s.bookings.sumo = su![0].booking_code;

    // Charter — cust1: blocked day refused in the form, open day booked with Pay at Counter.
    if (!(await latestBooking(s.users.cust1!, s.vehicles.charter!))) {
    const c1b = await actor(browser, 'cust1');
    try {
      await openVehicle(c1b, s.vehicles.charter!);
      await expect(c1b.page.getByTestId('vehicle-payment-policy-title')).toContainText('Pay at Counter');
      const blocked = new Date(s.blockedDay!);
      await reserve(c1b, { day: blocked, expectError: /overlaps a driver block|owner blocked this date/i });
      const open = new Date(blocked);
      open.setDate(open.getDate() + 4);
      await reserve(c1b, { day: open });
      await expect(c1b.page.getByTestId('vehicle-receipt-status')).toContainText(/waiting for the owner/i, { timeout: 30_000 });
    } finally {
      await c1b.close();
    }
    }
    const { data: ch } = await sb.from('vehicle_bookings').select('id,booking_code,status,payment_intent_id').eq('customer_id', s.users.cust1!).eq('vehicle_listing_id', s.vehicles.charter!).order('created_at', { ascending: false }).limit(1);
    expect(ch![0].status).toMatch(/pending_payment_confirm|confirmed/);
    expect(ch![0].payment_intent_id).toBeNull();
    s.bookings.charter = ch![0].booking_code;
    save({ bookings: s.bookings });
  } finally {
    await h.close();
  }

  // Owner confirms the counter request in one tap.
  const o = await actor(browser, 'owner');
  try {
    await openFleet(o);
    await o.page.getByTestId('fleet-inner-tab-calendar').click();
    await settle(o.page, 1500);
    await designCheck(o, CH, 'sim1-owner-bookings-390');
    const btn = o.page.getByTestId(`fleet-booking-confirm-${s.bookings.charter}`);
    if ((await latestBooking(s.users.cust1!, s.vehicles.charter!))?.status !== 'confirmed') {
      await btn.scrollIntoViewIfNeeded();
      await btn.click();
      await expect(btn).toBeHidden({ timeout: 20_000 });
    }
  } finally {
    await o.close();
  }
  const { data: all } = await sb.from('vehicle_bookings').select('booking_code,status').in('booking_code', Object.values(s.bookings));
  for (const r of all || []) expect(r.status, r.booking_code).toBe('confirmed');
  log('bolero / sumo / charter confirmed', JSON.stringify(all));
});

test('SIM1-08 bells for owner/staff/customer + /activity shows seats, balance & Check-In Pass QR', async ({ browser }) => {
  const s = read();
  const o = await actor(browser, 'owner');
  try {
    await bellShows(o, /Vehicle Booking/i);
  } finally {
    await o.close();
  }
  const c1 = await actor(browser, 'cust1');
  try {
    await bellShows(c1, /confirm/i);
    await c1.page.goto('/activity?tab=bookings', { waitUntil: 'load' });
    await settle(c1.page, 2500);
    const card = c1.page.getByTestId(`activity-vehicle-card-${s.bookings.bus}`);
    await card.waitFor({ timeout: 45_000 });
    await expect(card).toContainText(/Seats /);
    await c1.page.getByTestId(`vehicle-checkin-pass-toggle-${s.bookings.bus}`).click();
    await expect(c1.page.getByTestId(`vehicle-checkin-pass-img-${s.bookings.bus}`)).toBeVisible({ timeout: 20_000 });
    await expect(c1.page.getByTestId(`vehicle-checkin-pass-${s.bookings.bus}`)).toContainText(/at boarding/);
    await designCheck(c1, CH, 'sim1-activity-pass-390');
    log('activity pass QR + seats + balance');
  } finally {
    await c1.close();
  }
  const { count } = await sb.from('notifications').select('*', { count: 'exact', head: true }).eq('user_id', s.users.staff!);
  flow(CH, 'staff notifications', count ? 'PASS' : 'WARN', `${count || 0} notification(s) for staff`);
});

// ─── 4. Day-of check-in ──────────────────────────────────────────────────────
async function passUrl(code: string) {
  const { data } = await sb.from('vehicle_bookings').select('id').eq('booking_code', code).single();
  const { data: otp } = await sb.from('vehicle_booking_otps').select('pickup_otp').eq('booking_id', data!.id).single();
  return { url: `/q/b/${code}?o=${otp!.pickup_otp}`, otp: otp!.pickup_otp as string };
}

test('SIM1-09 QR check-in: staff collects bus balance, owner scans bolero, replay red, stranger blocked, charter manual code', async ({ browser }) => {
  const s = read();
  // The customer shows the pass; the operator opens it (same as scanning the QR).
  const bus = await passUrl(s.bookings.bus);
  const checkedIn = async (code: string) => Boolean((await sb.from('vehicle_bookings').select('checked_in_at').eq('booking_code', code).single()).data?.checked_in_at);
  const st = await actor(browser, 'staff');
  try {
    if (!(await checkedIn(s.bookings.bus))) {
    await st.page.goto(bus.url, { waitUntil: 'load' });
    await settle(st.page, 1500);
    await st.page.getByTestId('q-pass-verify-btn').click();
    const res = st.page.getByTestId('q-pass-result');
    await expect(res).toHaveAttribute('data-tone', 'warning', { timeout: 30_000 });
    await expect(res).toContainText(/Collect ₹[\d,]+ balance at boarding/);
    await designCheck(st, CH, 'sim1-staff-balance-due');
    await st.page.getByTestId('q-pass-collected-checkin-btn').click();
    await expect(res).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
    await expect(res).toContainText(/Checked in/);
    log('staff: amber balance → collected → checked in');
    }
    // Replay.
    await st.page.goto(bus.url, { waitUntil: 'load' });
    await settle(st.page, 1500);
    await st.page.getByTestId('q-pass-verify-btn').click();
    await expect(st.page.getByTestId('q-pass-result')).toHaveAttribute('data-tone', 'error', { timeout: 30_000 });
    await expect(st.page.getByTestId('q-pass-result')).toContainText(/Already checked in/);
    log('replay → red Already checked in');
  } finally {
    await st.close();
  }

  const bo = await passUrl(s.bookings.bolero);
  const o = await actor(browser, 'owner');
  try {
    if (!(await checkedIn(s.bookings.bolero))) {
    await o.page.goto(bo.url, { waitUntil: 'load' });
    await settle(o.page, 1500);
    await o.page.getByTestId('q-pass-verify-btn').click();
    await expect(o.page.getByTestId('q-pass-result')).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
    await expect(o.page.getByTestId('q-pass-result')).toContainText(/Valid · Paid/);
    await designCheck(o, CH, 'sim1-owner-valid-paid');
    }
    // Charter: manual boarding code (no QR on the phone).
    const ch = await passUrl(s.bookings.charter);
    if (!(await checkedIn(s.bookings.charter))) {
    await o.page.goto(`/q/b/${s.bookings.charter}`, { waitUntil: 'load' });
    await settle(o.page, 1500);
    await o.page.getByTestId('q-pass-manual-code-input').fill(ch.otp);
    await o.page.getByTestId('q-pass-verify-btn').click();
    const r = o.page.getByTestId('q-pass-result');
    await expect(r).toHaveAttribute('data-tone', /warning|success/, { timeout: 30_000 });
    if ((await r.getAttribute('data-tone')) === 'warning') {
      await o.page.getByTestId('q-pass-collected-checkin-btn').click();
      await expect(r).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
    }
    }
    log('owner: bolero green; charter manual code checked in');
  } finally {
    await o.close();
  }

  const su = await passUrl(s.bookings.sumo);
  const x = await actor(browser, 'stranger');
  try {
    await x.page.goto(su.url, { waitUntil: 'load' });
    await settle(x.page, 1500);
    await x.page.getByTestId('q-pass-verify-btn').click();
    // Non-operators are refused server-side (403) and told to show the pass to staff.
    await expect(x.page.getByTestId('q-pass-result')).toHaveAttribute('data-tone', /warning|error/, { timeout: 30_000 });
    await expect(x.page.getByTestId('q-pass-result')).toContainText(/Only the seller or their staff|not allowed|Forbidden/i);
    log('stranger blocked', ((await x.page.getByTestId('q-pass-result').textContent()) || '').slice(0, 120));
  } finally {
    await x.close();
  }
  const { data } = await sb.from('vehicle_bookings').select('booking_code,checked_in_at,balance_collected_at').in('booking_code', [s.bookings.bus, s.bookings.bolero, s.bookings.charter]);
  for (const r of data || []) expect(r.checked_in_at, r.booking_code).toBeTruthy();
  expect(data?.find((r) => r.booking_code === s.bookings.bus)?.balance_collected_at).toBeTruthy();
  const { data: sumo } = await sb.from('vehicle_bookings').select('checked_in_at').eq('booking_code', s.bookings.sumo).single();
  expect(sumo?.checked_in_at).toBeNull();
});

test('SIM1-10 customer: Verified Customer review, bookmark & share on the bus', async ({ browser }) => {
  const s = read();
  const c1 = await actor(browser, 'cust1');
  try {
    await openVehicle(c1, s.vehicles.bus!);
    const savedCount = async () => (await sb.from('user_saved_items').select('*', { count: 'exact', head: true }).eq('user_id', s.users.cust1!)).count || 0;
    if (!(await savedCount())) {
      await c1.page.getByTestId('vehicle-save-btn').click();
      await expect.poll(savedCount, { timeout: 20_000 }).toBeGreaterThan(0);
    }
    await c1.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await c1.page.getByTestId('vehicle-share-btn').click();
    await settle(c1.page, 800);
    await c1.page.keyboard.press('Escape');
    const { count: before } = await sb.from('vehicle_reviews').select('*', { count: 'exact', head: true }).eq('user_id', s.users.cust1!);
    if (!before) {
      await c1.page.getByTestId('vehicle-review-star-5').scrollIntoViewIfNeeded();
      await c1.page.getByTestId('vehicle-review-star-5').click();
      await c1.page.getByTestId('vehicle-review-input').fill('Smooth Lamka to Aizawl ride, staff checked us in by QR in seconds. sim1');
      await c1.page.getByTestId('vehicle-review-submit').click();
      await expect(c1.page.getByTestId('vehicle-review-success')).toBeVisible({ timeout: 30_000 });
      await designCheck(c1, CH, 'sim1-vehicle-review-posted');
    }
    const { count: rev } = await sb.from('vehicle_reviews').select('*', { count: 'exact', head: true }).eq('user_id', s.users.cust1!);
    const { count: saved } = await sb.from('user_saved_items').select('*', { count: 'exact', head: true }).eq('user_id', s.users.cust1!);
    flow(CH, 'vehicle review', rev ? 'PASS' : 'FAIL', `${rev || 0} review row(s)`);
    flow(CH, 'vehicle bookmark', saved ? 'PASS' : 'FAIL', `${saved ?? 'n/a'} saved row(s)`);
    expect(rev).toBeGreaterThan(0);
    expect(saved).toBeGreaterThan(0);
  } finally {
    await c1.close();
  }
});

// ─── 5. Responsive / dark sweep ──────────────────────────────────────────────
test('SIM1-11 390 & 1440 × light & dark: vehicle page, /activity, fleet manager — 0 overflow', async ({ browser }) => {
  const s = read();
  const issues: string[] = [];
  for (const vp of ['mobile', 'desktop'] as ViewportName[]) {
    for (const scheme of ['light', 'dark'] as const) {
      const c = await actor(browser, 'cust1', vp, scheme);
      try {
        for (const url of [`/vehicles/${s.vehicles.bus}`, `/vehicles/${s.vehicles.charter}`, '/activity?tab=bookings', `/listing/${s.listingId}`, '/bookings']) {
          await c.page.goto(url, { waitUntil: 'load' });
          await settle(c.page, 1500);
          const ov = await overflowX(c.page);
          if (ov > 1) issues.push(`${url}@${vp}/${scheme}: overflow ${ov}px`);
          await shot(c.page, `sim1_${vp}_${scheme}_${url.replace(/\W+/g, '_')}`);
        }
      } finally {
        await c.close();
      }
      const o = await actor(browser, 'owner', vp, scheme);
      try {
        await openFleet(o);
        const ov = await overflowX(o.page);
        if (ov > 1) issues.push(`fleet@${vp}/${scheme}: overflow ${ov}px`);
        await shot(o.page, `sim1_${vp}_${scheme}_fleet`);
      } finally {
        await o.close();
      }
    }
  }
  flow(CH, 'responsive sweep', issues.length ? 'FAIL' : 'PASS', issues.join('; ') || '0 overflow');
  expect(issues).toEqual([]);
});

// Admin plan render check (pre-check #2) — read-only.
test('SIM1-00 /admin Plans renders Vehicle & Fleet Starter + "+3 Vehicles & Routes Pack"', async ({ browser }) => {
  test.skip(process.env.SIM1_ADMIN_CHECK !== 'true', 'needs SIM1_ADMIN_CHECK=true (signs in as the real super admin)');
  const a = await superadminActor(browser, CH);
  try {
    await a.page.goto('/admin', { waitUntil: 'load' });
    await settle(a.page, 2000);
    await a.page.getByTestId('superadmin-desktop-sidebar-scroll-body').getByRole('button', { name: /Pricing|Plans/ }).first().click();
    await settle(a.page, 2500);
    await expect(a.page.getByRole('heading', { name: 'Vehicle & Fleet Starter' }).first()).toBeVisible({ timeout: 30_000 });
    expect(await overflowX(a.page)).toBeLessThanOrEqual(1);
    await designCheck(a, CH, 'sim1-admin-base-plans');
    // Add-on packs live under their own "Stackable Add-Ons" sub-tab.
    await a.page.getByRole('tab', { name: /Stackable Add-Ons/ }).first().click();
    await settle(a.page, 1500);
    await expect(a.page.getByText('+3 Vehicles & Routes Pack').first()).toBeVisible({ timeout: 30_000 });
    expect(await overflowX(a.page)).toBeLessThanOrEqual(1);
    await designCheck(a, CH, 'sim1-admin-addon-packs');
    flow(CH, 'admin plans', 'PASS', 'Vehicle & Fleet Starter + "+3 Vehicles & Routes Pack" render, 0 overflow');
  } finally {
    await a.close();
  }
});

void adminApproveIntent;
