import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { BASE_URL, OUT_DIR, SIM_PASSWORD, type ViewportName } from './helpers/env';
import { applyPromo, closePaymentModal, hubApproveIntent, latestIntent, startPricingCheckout, submitManualUpi } from './helpers/billing';
import { guardTotals } from './helpers/console-network-guard';
import { kycFixture, photoFixture, pngFixture } from './helpers/fixtures';
import { openHubPanel } from './helpers/flows';
import { addGalleryPhotos, fillCore, nextStep, openEditListing, resubmitListing, saveUpdate } from './helpers/listing';
import { finding, flow } from './helpers/ledger';
import { sb, teardownE2e, verifyTeardown } from './helpers/supabase-verify';
import { confirmDialog, designCheck, loginViaUi, newActor, pickCustomSelect, settle, shot, type Actor } from './helpers/ui';

/**
 * v40-SIM2 · Turfs, Hotels, Halls & Table Reservations — 100% through the real web UI.
 *
 *  1. Four partners: signup → Business KYC → Hub Manager approval (390) → /pricing plan via simple UPI →
 *     hub approval → storefront photos + 360° → hub publishes (390) → bell
 *  2. Bookable spaces: turf (peak pricing, weekly off-day, blackout, walk-in, staff QR), hotel (2 room tiers),
 *     hall (full + half day), restaurant (table reservations)
 *  3. Customers: QR Kit (incl. WhatsApp Status slot poster) → header scanner + /q/l → /bookings & /explore →
 *     turf / hotel / hall / table bookings → hub + owner confirm → bells, /activity, pass QRs
 *  4. Day-of: staff scan, replay, stranger blocked, hotel balance collect, hall manual code, table seating,
 *     Verified review + bookmark + share
 *  5. PWA install unification, responsive/dark sweep, teardown (0 leftovers)
 *
 *   npx playwright test -c tests/e2e/full-sim 15-venues
 */
const CH = 'SIM2';
const STATE = path.join(OUT_DIR, 'sim2-state.json');
const DL_DIR = path.join(OUT_DIR, 'sim2-qr');
const HUBMGR = 'hubmanager.lamka@sim.ddoodle.in';

const P = {
  turfowner: { email: 'turfowner.sim2.e2e@sim.ddoodle.in', name: 'Sim2 Turf Owner', phone: '9862002501' },
  turfstaff: { email: 'turfstaff.sim2.e2e@sim.ddoodle.in', name: 'Sim2 Turf Staff', phone: '9862002502' },
  hotelowner: { email: 'hotelowner.sim2.e2e@sim.ddoodle.in', name: 'Sim2 Hotel Owner', phone: '9862002503' },
  hallowner: { email: 'hallowner.sim2.e2e@sim.ddoodle.in', name: 'Sim2 Hall Owner', phone: '9862002504' },
  tableowner: { email: 'tableowner.sim2.e2e@sim.ddoodle.in', name: 'Sim2 Table Owner', phone: '9862002505' },
  cust1: { email: 'bkcust1.sim2.e2e@sim.ddoodle.in', name: 'Sim2 Customer One', phone: '9862002506' },
  cust2: { email: 'bkcust2.sim2.e2e@sim.ddoodle.in', name: 'Sim2 Customer Two', phone: '9862002507' },
  stranger: { email: 'bkstranger.sim2.e2e@sim.ddoodle.in', name: 'Sim2 Stranger', phone: '9862002508' },
} as const;
type PKey = keyof typeof P;

type VKey = 'turf' | 'hotel' | 'hall' | 'table';
const VENUES: Record<VKey, { owner: PKey; biz: string; kyc: RegExp; vertical: string; plan: string; pitch: string }> = {
  turf: { owner: 'turfowner', biz: 'Sim2 Hilltown Turf Arena', kyc: /Sports Turf/, vertical: 'booking_venue', plan: 'booking_starter', pitch: '5v5 floodlit turf · sim2' },
  hotel: { owner: 'hotelowner', biz: 'Sim2 Zogam Valley Homestay', kyc: /Hotel \/ Homestay/, vertical: 'hotel_stay', plan: 'hotel_stay_starter', pitch: 'Hill-view rooms · sim2' },
  hall: { owner: 'hallowner', biz: 'Sim2 Lamka Community Hall', kyc: /Sports Turf/, vertical: 'booking_venue', plan: 'booking_starter', pitch: 'Weddings & community functions · sim2' },
  table: { owner: 'tableowner', biz: 'Sim2 Teddim Road Kitchen', kyc: /Restaurant/, vertical: 'restaurant_food', plan: 'restaurant_starter', pitch: 'Family dining with table booking · sim2' },
};
const VKEYS = Object.keys(VENUES) as VKey[];

// ─── state ───────────────────────────────────────────────────────────────────
type S = {
  users: Partial<Record<PKey, string>>;
  apps: Partial<Record<VKey, string>>;
  listings: Partial<Record<VKey, string>>;
  bookings: Partial<Record<VKey, string>>;
  dates?: { play: string; offDay: number; blackout: string };
};
const read = (): S => {
  try {
    return JSON.parse(fs.readFileSync(STATE, 'utf8'));
  } catch {
    return { users: {}, apps: {}, listings: {}, bookings: {} };
  }
};
const save = (patch: Partial<S>) => fs.writeFileSync(STATE, JSON.stringify({ ...read(), ...patch }, null, 2));
const log = (title: string, detail = '') => flow(CH, title, 'PASS', detail);

test.describe.configure({ mode: 'serial' });
test.setTimeout(25 * 60_000);

// ─── dates (IST) ─────────────────────────────────────────────────────────────
const istYmd = (offsetDays: number) => new Date(Date.now() + 330 * 60_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);
const ymdDate = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
const weekdayOf = (ymd: string) => new Date(`${ymd}T12:00:00Z`).getUTCDay();
const istMs = (ymd: string, hour: number) => Date.parse(`${ymd}T${String(hour).padStart(2, '0')}:00:00+05:30`);
const dates = () => {
  let d = read().dates;
  if (!d) {
    d = { play: istYmd(1), offDay: weekdayOf(istYmd(2)), blackout: istYmd(4) };
    save({ dates: d });
  }
  return d;
};

// ─── UI helpers ──────────────────────────────────────────────────────────────
async function actor(browser: Browser, who: PKey | 'hubmgr', vp: ViewportName = 'mobile', colorScheme: 'light' | 'dark' = 'light') {
  const email = who === 'hubmgr' ? HUBMGR : P[who].email;
  const a = await newActor(browser, CH, `sim2-${who}`, { viewport: vp, colorScheme, storageKey: `sim2-${who}-${vp}` });
  await loginViaUi(a, email);
  await settle(a.page, 1000);
  return a;
}

async function withActor<T>(browser: Browser, who: PKey | 'hubmgr', fn: (a: Actor) => Promise<T>, vp: ViewportName = 'mobile') {
  const a = await actor(browser, who, vp);
  try {
    return await fn(a);
  } catch (e) {
    await shot(a.page, `FAIL_sim2_${who}`);
    throw e;
  } finally {
    await a.close();
  }
}

async function uiSignup(browser: Browser, who: PKey) {
  const p = P[who];
  const find = async () => (await sb.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === p.email);
  const existing = await find();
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
    if (await a.page.getByTestId('auth-error-banner').isVisible().catch(() => false)) {
      const message = (await a.page.getByTestId('auth-error-banner').textContent()) || '';
      // A resent POST on a dropped connection reports "already exists" although this signup created the account.
      if (!/already exists/i.test(message) || !(await find())) throw new Error(`signup error: ${message}`);
      flow(CH, 'signup retried', 'WARN', `${p.email}: ${message}`);
    }
    await settle(a.page, 1500);
  } finally {
    await a.close();
  }
  const created = await find();
  if (!created) throw new Error(`signup did not create ${p.email}`);
  // Service key only to complete email verification (allowed by the sim law).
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
  await page.waitForTimeout(400);
  if (await done.isVisible().catch(() => false)) await done.click({ timeout: 5000 }).catch((e) => {
    // date-only pickers close on selection; a datetime picker must offer a reachable Done button.
    if (/outside of the viewport/.test(String(e))) throw e;
  });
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

const notes = async (userId: string) =>
  ((await sb.from('notifications').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(40)).data || []) as Record<string, unknown>[];
const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const listingStatus = async (id: string) => (await sb.from('listings').select('status').eq('id', id).single()).data?.status as string;

async function approveIntentFor(h: Actor, intentId: string | null) {
  if (!intentId) return;
  const { data: pi } = await sb.from('payment_intents').select('id,intent_code,status').eq('id', intentId).single();
  if (pi?.status === 'pending_manual') await hubApproveIntent(h, pi as never);
}

const booking = async (customer: string, listing: string) =>
  (
    await sb
      .from('resource_bookings')
      .select('id,booking_code,booking_status,payment_status,start_at,end_at,total_amount_inr,advance_amount_inr,balance_at_venue_inr,payment_intent_id,guests_count,checked_in_at,checkin_otp_display_for_customer')
      .eq('customer_id', customer)
      .eq('listing_id', listing)
      .neq('booking_status', 'blocked')
      .order('created_at', { ascending: false })
      .limit(1)
  ).data?.[0] ?? null;

// ─── teardown ────────────────────────────────────────────────────────────────
test.afterAll(async () => {
  if (process.env.KEEP_SIM_DATA === 'true') return;
  const s = read();
  const ids = Object.values(s.users).filter(Boolean) as string[];
  if (!ids.length) return;
  const lines: string[] = [];
  await teardownE2e((l) => lines.push(l), Object.values(s.listings).filter(Boolean) as string[], ids);
  const left = await verifyTeardown(ids);
  flow(CH, 'teardown', left.length ? 'FAIL' : 'PASS', left.length ? left.join('; ') : `0 leftovers · ${lines.length} ops`);
  if (!left.length) fs.rmSync(STATE, { force: true });
});

// ─── 1. Partner onboarding ───────────────────────────────────────────────────
test('SIM2-01 signups + 4 Business KYC → Hub Manager approves at 390', async ({ browser }) => {
  const s = read();
  for (const k of Object.keys(P) as PKey[]) s.users[k] = await uiSignup(browser, k);
  save({ users: s.users });
  log('UI signups', Object.keys(P).join(', '));

  for (const key of VKEYS) {
    const v = VENUES[key];
    if (s.apps[key]) continue;
    await withActor(browser, v.owner, async (a) => {
      await completeSetupWizard(a, v.owner);
      await a.page.goto('/onboarding?track=business', { waitUntil: 'load' });
      await settle(a.page, 1500);
      const card = a.page.getByTestId('onboarding-track-card-business');
      if (await card.count()) await card.click();
      const name = a.page.locator('#onboarding-full-name');
      if (!(await name.inputValue())) await name.fill(P[v.owner].name);
      const digits = a.page.getByTestId('onboarding-phone-input-digits');
      if ((await digits.count()) && !(await digits.inputValue()).replace(/\D/g, '')) await digits.fill(P[v.owner].phone);
      const hub = a.page.getByTestId('onboarding-hub-select');
      if (/Select Service Hub/i.test((await hub.textContent()) || '')) await pickCustomSelect(a.page, hub, /Lamka|Churachandpur/);
      const loc = a.page.locator('#partner-onboarding-locality');
      if (await loc.count()) {
        await loc.fill('Tuibong');
        await a.page.waitForTimeout(900);
        const opt = a.page.locator('[role="option"]').filter({ visible: true }).first();
        if (await opt.count()) await opt.click();
      }
      await a.page.locator('#onboarding-business-name').fill(v.biz);
      await pickCustomSelect(a.page, a.page.getByTestId('onboarding-business-vertical'), v.kyc);
      for (const d of ['gov_id', 'storefront_photo', 'trade_license', 'fssai_license']) {
        const slot = a.page.getByTestId(`kyc-upload-slot-${d}`);
        if (await slot.count()) await slot.locator('input[type="file"]').setInputFiles(kycFixture(d));
        await a.page.waitForTimeout(400);
      }
      await designCheck(a, CH, `sim2-onboarding-${key}`);
      const ack = a.page.getByTestId('onboarding-fee-ack-checkbox');
      if ((await ack.count()) && !(await ack.isChecked())) await ack.check({ force: true });
      await a.page.getByTestId('onboarding-submit-btn').click();
      await confirmIn(a.page, /submit|confirm|send/i);
      await a.page.getByTestId('onboarding-submit-success').or(a.page.getByTestId('selected-track-pending-guard')).first().waitFor({ timeout: 90_000 });
    });
    const { data } = await sb.from('partner_applications').select('application_code,status').eq('applicant_id', s.users[v.owner]!).order('created_at', { ascending: false }).limit(1);
    expect(data?.[0]?.status).toBe('submitted');
    s.apps[key] = data![0].application_code;
    save({ apps: s.apps });
    log(`${key} KYC submitted`, s.apps[key]);
  }

  await withActor(browser, 'hubmgr', async (h) => {
    for (const key of VKEYS) {
      const code = s.apps[key]!;
      const appStatus = async () => (await sb.from('partner_applications').select('status').eq('application_code', code).single()).data?.status;
      if ((await appStatus()) === 'approved') continue;
      await openHubPanel(h, 'partners');
      await h.page.getByTestId('partner-apps-search-input').filter({ visible: true }).first().fill(code);
      await settle(h.page, 1000);
      await h.page.getByTestId(`review-partner-app-${code}`).or(h.page.getByTestId(`review-partner-app-mobile-${code}`)).filter({ visible: true }).first().click();
      await h.page.getByTestId('partner-app-approve-btn').waitFor();
      const planSel = h.page.getByTestId('partner-approve-starting-plan-select');
      if (await planSel.isVisible().catch(() => false)) await pickCustomSelect(h.page, planSel, /Default Free|Free/).catch(() => {});
      await h.page.locator('#partner-reviewer-notes').fill('sim2 · KYC verified on mobile by hub manager');
      await designCheck(h, CH, `sim2-hub-kyc-review-${key}`);
      await h.page.getByTestId('partner-app-approve-btn').click();
      await confirmIn(h.page, /approve|confirm/i);
      await expect.poll(appStatus, { timeout: 90_000 }).toBe('approved');
      log(`hub approved ${key} KYC at 390`, code);
    }
  });

  for (const key of VKEYS) {
    const { data } = await sb.from('listings').select('id').eq('owner_id', s.users[VENUES[key].owner]!).order('created_at').limit(1);
    expect(data?.[0]?.id, `${key} storefront draft`).toBeTruthy();
    s.listings[key] = data![0].id;
  }
  save({ listings: s.listings });
  await withActor(browser, 'turfowner', (a) => bellShows(a, /approved|welcome|application/i));
});

test('SIM2-02 /pricing plan per partner via 2-step UPI → hub approves', async ({ browser }) => {
  const s = read();
  const h = await actor(browser, 'hubmgr');
  try {
    for (const key of VKEYS) {
      const v = VENUES[key];
      const uid = s.users[v.owner]!;
      const active = async () => {
        const { data } = await sb.from('user_subscriptions').select('status,subscription_plans:plan_id(slug)').eq('user_id', uid);
        return (data || []).some((r) => (r as unknown as { status: string; subscription_plans: { slug: string } | null }).subscription_plans?.slug === v.plan && r.status === 'active');
      };
      if (await active()) continue;
      const since = new Date().toISOString();
      await withActor(browser, v.owner, async (o) => {
        await startPricingCheckout(o, v.plan);
        await designCheck(o, CH, `sim2-checkout-${key}`);
        await submitManualUpi(o.page);
        await closePaymentModal(o.page);
      });
      const intent = await latestIntent(uid, since);
      expect(intent?.status).toBe('pending_manual');
      await hubApproveIntent(h, intent!);
      await expect.poll(active, { timeout: 60_000 }).toBe(true);
      log(`${key} plan ${v.plan} active`, intent!.intent_code);
    }
  } finally {
    await h.close();
  }
});

test('SIM2-03 storefronts: photos + 360° → submit → hub publishes at 390 → owner bells', async ({ browser }) => {
  const s = read();
  for (const key of VKEYS) {
    const v = VENUES[key];
    const id = s.listings[key]!;
    if ((await listingStatus(id)) !== 'draft') continue;
    await withActor(browser, v.owner, async (o) => {
      await openEditListing(o, id);
      await fillCore(o.page, { vertical: v.vertical, title: v.biz, phone: P[v.owner].phone, pitch: v.pitch });
      await nextStep(o.page);
      await nextStep(o.page);
      await nextStep(o.page);
      await addGalleryPhotos(o.page, 2, { seed: 51 + VKEYS.indexOf(key) * 3 });
      if (key === 'turf' || key === 'hotel') {
        const add = o.page.getByTestId('add-360-view-btn');
        await add.scrollIntoViewIfNeeded();
        await expect(add).toBeEnabled({ timeout: 30_000 });
        const [chooser] = await Promise.all([o.page.waitForEvent('filechooser'), add.click()]);
        await chooser.setFiles(pngFixture(`sim2-pano-${key}`, 2048, 1024, key === 'turf' ? [40, 130, 70] : [120, 100, 80]));
        await shot(o.page, `sim2-pano-after-pick-${key}`);
        const apply = o.page.getByRole('button', { name: /Apply Crop to Memory/ }).last();
        await apply.click();
        const label = o.page.getByTestId('pano-360-label-input-0');
        await label.waitFor({ timeout: 30_000 });
        await label.fill(key === 'turf' ? 'Turf Pitch' : 'Deluxe Room');
      }
      await designCheck(o, CH, `sim2-editor-media-${key}`);
      await saveUpdate(o.page);
      if ((await listingStatus(id)) === 'draft') await resubmitListing(o, id);
    });
    expect(await listingStatus(id), `${key} submitted`).not.toBe('draft');
  }

  await withActor(browser, 'hubmgr', async (h) => {
    for (const key of VKEYS) {
      const id = s.listings[key]!;
      if ((await listingStatus(id)) === 'published') continue;
      await openHubPanel(h, 'listings');
      const sub = h.page.getByTestId('hub-moderation-subtab-listings');
      await h.page.evaluate(() => window.scrollTo(0, 0));
      await settle(h.page, 600);
      if (await sub.count()) await sub.click();
      await settle(h.page, 1200);
      const cards = h.page.getByTestId('hub-listings-view-cards');
      if (await cards.count()) await cards.click();
      await h.page.getByTestId('hub-listings-search-input').filter({ visible: true }).first().fill(VENUES[key].biz);
      await settle(h.page, 1200);
      const card = h.page.getByTestId(`hub-listing-card-${id}`).filter({ visible: true }).first();
      await card.waitFor({ timeout: 30_000 });
      await designCheck(h, CH, `sim2-hub-listing-${key}`);
      await card.getByRole('button', { name: /^\s*Approve\s*$/ }).first().click();
      await confirmDialog(h.page);
      await expect.poll(() => listingStatus(id), { timeout: 60_000 }).toBe('published');
      log(`hub published ${key} at 390`, id);
    }
  });

  for (const key of VKEYS) {
    await withActor(browser, VENUES[key].owner, (o) => bellShows(o, /published|approved|live|verified/i));
  }
  const { data } = await sb.from('listings').select('id,panoramas_360').in('id', [s.listings.turf!, s.listings.hotel!]);
  for (const r of data || []) expect((r.panoramas_360 as unknown[] | null)?.length || 0, '360° saved').toBeGreaterThan(0);
});

// ─── 2. Bookable spaces ──────────────────────────────────────────────────────
interface ResourceInput {
  name: string;
  unit?: RegExp;
  rate: number;
  peak?: { rate: number; start: number; end: number };
  guests?: number;
  advance?: number;
  hours?: [number, number];
  offDay?: number;
  blackout?: string;
}

async function openDesk(a: Actor, listingId: string) {
  await a.page.goto(`/workspace/owner?tab=bookings_stays&listingId=${listingId}`, { waitUntil: 'load' });
  await a.page.getByTestId('owner-booking-manager').waitFor({ timeout: 90_000 });
  await settle(a.page, 2000);
}

/** Owner turns on "Enable Online Bookings" with the right booking mode and saves. */
async function enableOnlineBookings(a: Actor, listingId: string, mode: RegExp) {
  const on = async () => (await sb.from('listings').select('booking_enabled').eq('id', listingId).single()).data?.booking_enabled === true;
  if (await on()) return;
  await openDesk(a, listingId);
  await openSpacesTab(a);
  const box = a.page.locator('label').filter({ hasText: 'Enable Online Bookings' }).locator('input[type="checkbox"]').first();
  await box.scrollIntoViewIfNeeded();
  if (!(await box.isChecked())) await box.check();
  await pickCustomSelect(a.page, a.page.getByTestId('owner-listing-booking-mode-select'), mode);
  await a.page.getByTestId('owner-save-booking-mode-btn').click();
  await confirmIn(a.page, /save|confirm|enable|update/i);
  await expect.poll(on, { timeout: 45_000 }).toBe(true);
  await designCheck(a, CH, `sim2-booking-mode-${listingId.slice(0, 8)}`);
}

async function openSpacesTab(a: Actor) {
  const name = /^\s*(Rooms & Rules|Turf Pitches & Rates)/;
  await a.page.getByRole('button', { name }).or(a.page.getByRole('tab', { name })).filter({ visible: true }).first().click();
  await settle(a.page, 1000);
}

const field = (form: Locator, label: RegExp, nth = 0) => form.locator('label').filter({ hasText: label }).first().locator('input').nth(nth);

async function addResource(a: Actor, listingId: string, r: ResourceInput) {
  const exists = async () => Boolean((await sb.from('listing_booking_resources').select('id').eq('listing_id', listingId).eq('name', r.name)).data?.length);
  if (await exists()) return;
  const page = a.page;
  await page.getByRole('button', { name: /^\s*(Add Room Type|Add Space)\s*$/ }).filter({ visible: true }).first().click();
  const form = page.locator('form').filter({ hasText: 'Add Space / Room Type' }).last();
  await form.waitFor();
  await field(form, /^\s*Name \*/).fill(r.name);
  if (r.unit) await pickCustomSelect(page, form.getByText('Booking Unit', { exact: true }).locator('xpath=following::button[1]'), r.unit);
  await field(form, /Base Rate \(₹\) \*/).fill(String(r.rate));
  if (r.peak) {
    await field(form, /Peak Rate/).fill(String(r.peak.rate));
    await field(form, /Peak Window/, 0).fill(String(r.peak.start));
    await field(form, /Peak Window/, 1).fill(String(r.peak.end));
  }
  if (r.guests) await field(form, /Max Guests/).fill(String(r.guests));
  if (r.hours) {
    await field(form, /Open \/ Close Hours/, 0).fill(String(r.hours[0]));
    await field(form, /Open \/ Close Hours/, 1).fill(String(r.hours[1]));
  }
  if (r.advance !== undefined) await field(form, /Advance %/, 0).fill(String(r.advance));
  if (r.offDay !== undefined) await form.getByTestId(`resource-off-day-${r.offDay}`).click();
  if (r.blackout) await pickDay(page, form.getByTestId('resource-blackout-date'), ymdDate(r.blackout));
  await designCheck(a, CH, `sim2-resource-form-${r.name.replace(/\W+/g, '-')}`);
  await form.getByRole('button', { name: /^\s*Save Resource\s*$/ }).click();
  await confirmDialog(page, 'Create Resource');
  await expect.poll(exists, { timeout: 45_000 }).toBe(true);
  await settle(page, 1500);
}

test('SIM2-04 turf peak pricing + off-day + blackout + walk-in; hotel room tiers; hall modes; table setup', async ({ browser }) => {
  const s = read();
  const d = dates();

  await withActor(browser, 'turfowner', async (a) => {
    await openDesk(a, s.listings.turf!);
    await openSpacesTab(a);
    await addResource(a, s.listings.turf!, { name: 'Sim2 5v5 Pitch A', rate: 600, peak: { rate: 900, start: 18, end: 22 }, guests: 12, advance: 100, hours: [6, 22], offDay: d.offDay, blackout: d.blackout });
    // Walk-in / phone booking: the form opens on 4–5 PM; move it to the play day.
    const blocked = async () => (await sb.from('resource_bookings').select('start_at').eq('listing_id', s.listings.turf!).eq('booking_status', 'blocked')).data || [];
    if (!(await blocked()).length) {
      await openDesk(a, s.listings.turf!);
      await a.page.getByTestId('open-walkin-block-btn').click();
      await pickCustomSelect(a.page, a.page.getByText('Select Space / Room to Block').locator('xpath=following::button[1]'), /Sim2 5v5 Pitch A/);
      await pickDay(a.page, a.page.getByTestId('owner-walkin-start'), ymdDate(d.play));
      await pickDay(a.page, a.page.getByTestId('owner-walkin-end'), ymdDate(d.play));
      await a.page.getByPlaceholder('e.g., Phone Booking — Lalram').fill('Phone Booking · sim2');
      await designCheck(a, CH, 'sim2-walkin-modal');
      await a.page.getByRole('button', { name: /Lock Slot \/ Room/ }).click();
      await confirmIn(a.page, /lock|block|confirm/i);
      await expect.poll(async () => (await blocked()).length, { timeout: 45_000 }).toBe(1);
    }
    expect(Date.parse((await blocked())[0].start_at as string)).toBe(istMs(d.play, 16));
    await enableOnlineBookings(a, s.listings.turf!, /Hourly \/ Slot/);
  });
  const { data: turfRes } = await sb.from('listing_booking_resources').select('weekly_off_days,blackout_dates,peak_rate_inr').eq('listing_id', s.listings.turf!).eq('name', 'Sim2 5v5 Pitch A');
  expect(turfRes?.[0]?.weekly_off_days).toEqual([d.offDay]);
  expect(turfRes?.[0]?.blackout_dates).toEqual([d.blackout]);
  log('turf pitch: peak ₹900 18–22h, weekly off-day, blackout, walk-in 4–5 PM');

  await withActor(browser, 'hotelowner', async (a) => {
    await openDesk(a, s.listings.hotel!);
    await openSpacesTab(a);
    await addResource(a, s.listings.hotel!, { name: 'Sim2 Standard Room', rate: 1200, guests: 2, advance: 30 });
    await addResource(a, s.listings.hotel!, { name: 'Sim2 Deluxe Room', rate: 2000, guests: 3, advance: 30 });
    await enableOnlineBookings(a, s.listings.hotel!, /Nightly Stay/);
  });
  await withActor(browser, 'hallowner', async (a) => {
    await openDesk(a, s.listings.hall!);
    await openSpacesTab(a);
    await addResource(a, s.listings.hall!, { name: 'Sim2 Main Hall · Full Day', unit: /Full Day/, rate: 8000, guests: 300, advance: 25 });
    await addResource(a, s.listings.hall!, { name: 'Sim2 Main Hall · Half Day', unit: /Half-Day/, rate: 4500, guests: 300, advance: 25 });
    await enableOnlineBookings(a, s.listings.hall!, /Full-Day Hall/);
  });
  log('hotel 2 room tiers + hall full/half day created');

  await withActor(browser, 'tableowner', async (a) => {
    const on = async () => (await sb.from('listing_restaurant_profiles').select('allow_table_booking').eq('listing_id', s.listings.table!).maybeSingle()).data?.allow_table_booking === true;
    await a.page.goto(`/workspace/owner?tab=shop_kitchen&listingId=${s.listings.table!}`, { waitUntil: 'load' });
    await settle(a.page, 3000);
    await a.page.getByRole('button', { name: /Setup & Settlements/ }).filter({ visible: true }).first().click();
    await settle(a.page, 1000);
    const box = a.page.getByTestId('rest-setup-allow_table_booking');
    if (!(await box.isChecked())) await box.check();
    await designCheck(a, CH, 'sim2-restaurant-setup');
    await a.page.getByTestId('rest-setup-save').click();
    await confirmIn(a.page, /save|confirm|update/i);
    await expect.poll(on, { timeout: 45_000 }).toBe(true);
  });
  log('restaurant table reservations enabled');
});

test('SIM2-05 Join Staff QR (booking_checkin) claimed by turfstaff', async ({ browser }) => {
  const s = read();
  const granted = async () => JSON.stringify((await sb.from('staff_delegations').select('*').eq('staff_id', s.users.turfstaff!).eq('listing_id', s.listings.turf!)).data || []).includes('booking_checkin');
  if (await granted()) return;
  let url = '';
  await withActor(browser, 'turfowner', async (o) => {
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
    await modal.getByTestId('staff-invite-qr-create-btn').click();
    await modal.getByTestId('staff-invite-qr-image').waitFor({ timeout: 30_000 });
    url = ((await modal.getByTestId('staff-invite-qr-url').textContent()) || '').trim();
  });
  await withActor(browser, 'turfstaff', async (st) => {
    await completeSetupWizard(st, 'turfstaff');
    await st.page.goto(`${BASE_URL}${url.replace(/^.*?\/q\/staff\//, '/q/staff/')}`, { waitUntil: 'load' });
    await st.page.getByTestId('q-pass-verify-btn').click();
    await expect(st.page.getByTestId('q-pass-result')).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
  });
  expect(await granted()).toBe(true);
  log('turf staff joined via QR with booking_checkin');
});

// ─── 3. Discovery & bookings ─────────────────────────────────────────────────
async function downloadFrom(a: Actor, file: string) {
  const [dl] = await Promise.all([a.page.waitForEvent('download'), a.page.getByTestId('qr-kit-download-btn').click()]);
  fs.mkdirSync(DL_DIR, { recursive: true });
  const out = path.join(DL_DIR, file);
  await dl.saveAs(out);
  return out;
}

test('SIM2-06 QR Kit (incl. WhatsApp Status slot poster) → header scanner + /q/l → /bookings & /explore', async ({ browser }) => {
  const s = read();
  for (const key of VKEYS) {
    await withActor(browser, VENUES[key].owner, async (o) => {
      const id = s.listings[key]!;
      await o.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
      await settle(o.page, 2000);
      const mobileBtn = o.page.getByTestId(`owner-counter-qr-mobile-btn-${id}`);
      if (!(await mobileBtn.isVisible().catch(() => false))) {
        await o.page.getByTestId(`portfolio-card-${id}`).filter({ visible: true }).first().click();
        await settle(o.page, 800);
      }
      await mobileBtn.click();
      await o.page.getByTestId('qr-kit-preview').waitFor({ timeout: 45_000 });
      const png = await downloadFrom(o, `${key}.png`);
      expect(fs.statSync(png).size).toBeGreaterThan(5_000);
      if (key === 'turf') {
        await o.page.getByTestId('qr-kit-tab-branded').click();
        await o.page.getByTestId('qr-kit-template-status_slots').click();
        const preview = o.page.getByTestId('qr-kit-preview');
        await preview.waitFor({ timeout: 45_000 });
        const size = await preview.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]);
        expect(size).toEqual([1080, 1920]);
        await designCheck(o, CH, 'sim2-qr-status-poster');
        await downloadFrom(o, 'turf-status.png');
        log('WhatsApp Status slot poster 1080×1920');
      }
      await o.page.getByTestId('qr-kit-close-btn').click();
    });
  }

  await withActor(browser, 'cust1', async (c) => {
    await completeSetupWizard(c, 'cust1');
    await c.page.goto('/', { waitUntil: 'load' });
    await settle(c.page, 1500);
    await c.page.getByTestId('header-scan-btn').filter({ visible: true }).first().click();
    await c.page.getByTestId('scanner-gallery-input').setInputFiles(path.join(DL_DIR, 'turf.png'));
    await c.page.waitForURL(new RegExp(`/(listing|q/l)/.*`), { timeout: 45_000 });
    await settle(c.page, 1500);
    await expect(c.page.getByTestId('listing-detail-identity')).toContainText(VENUES.turf.biz, { timeout: 30_000 });
    log('header scanner gallery decode → turf storefront');
    for (const key of VKEYS) {
      await c.page.goto(`/q/l/${s.listings[key]}`, { waitUntil: 'load' });
      await expect(c.page.getByTestId('listing-detail-identity')).toContainText(VENUES[key].biz, { timeout: 30_000 });
      expect(await c.page.getByTestId('hub-welcome-modal').isVisible().catch(() => false), 'hub popup on /q/l').toBe(false);
    }
    log('/q/l/<id> opens all 4 storefronts without hub popup');

    await c.page.goto(`/listing/${s.listings.turf}`, { waitUntil: 'load' });
    await settle(c.page, 1500);
    const aboutTab = c.page.locator('[data-testid^="listing-detail-tab-about"]').first();
    if (await aboutTab.count()) await aboutTab.click();
    const tour = c.page.getByTestId('listing-about-360-open-btn');
    await tour.scrollIntoViewIfNeeded();
    await tour.click();
    await expect(c.page.getByTestId('listing-about-360').locator('canvas').first()).toBeVisible({ timeout: 30_000 });
    await designCheck(c, CH, 'sim2-turf-360');
    log('360° viewer renders on turf storefront');

    const errors: string[] = [];
    c.page.on('response', (r) => {
      if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`);
    });
    await c.page.goto('/bookings', { waitUntil: 'load' });
    await c.page.getByTestId('unified-bookings-hub').waitFor({ timeout: 45_000 });
    await settle(c.page, 3000);
    await c.page.getByTestId('bookings-search-input').filter({ visible: true }).first().fill('Sim2');
    for (const key of ['turf', 'hotel', 'hall'] as const) await expect(c.page.getByText(VENUES[key].biz).first()).toBeVisible({ timeout: 30_000 });
    await designCheck(c, CH, 'sim2-bookings-hub');
    expect(errors, '0 server errors on /bookings').toEqual([]);
    log('/bookings lists turf, hotel & hall with 0 5xx');

    await c.page.goto(`/explore?q=${encodeURIComponent(VENUES.turf.biz)}`, { waitUntil: 'load' });
    await settle(c.page, 4000);
    await expect(c.page.getByText(VENUES.turf.biz).first()).toBeAttached({ timeout: 30_000 });
    await designCheck(c, CH, 'sim2-explore-turf');
    log('/explore finds the turf');
  });
});

async function openBooking(a: Actor, listingId: string) {
  await a.page.goto(`/listing/${listingId}`, { waitUntil: 'load' });
  await settle(a.page, 1500);
  const cta = a.page.locator('[data-testid="listing-detail-primary-cta"][data-cta-kind="book_slot"], [data-testid="listing-detail-primary-cta"][data-cta-kind^="book"]');
  await cta.or(a.page.getByTestId('listing-detail-book-now-btn')).filter({ visible: true }).first().click();
  await a.page.getByTestId('unified-booking-flow').waitFor({ timeout: 60_000 });
  await settle(a.page, 1500);
}

const slotAt = async (page: Page, ymd: string, hour: number) => {
  const slots = page.getByTestId('booking-slot');
  await slots.first().waitFor({ timeout: 30_000 });
  for (const slot of await slots.all()) if (Date.parse((await slot.getAttribute('data-start'))!) === istMs(ymd, hour)) return slot;
  throw new Error(`no slot ${ymd} ${hour}:00`);
};

const pickChip = async (page: Page, ymd: string) => {
  await page.getByTestId(`booking-date-chip-${ymd}`).click();
  await settle(page, 1500);
};

async function submitBooking(a: Actor, who: PKey, promo?: string) {
  const page = a.page;
  const flowEl = page.getByTestId('unified-booking-flow');
  const name = flowEl.getByPlaceholder('Your full name');
  if (!(await name.inputValue())) await name.fill(P[who].name);
  const phone = flowEl.locator('[data-testid$="-digits"]').filter({ visible: true }).first();
  if ((await phone.count()) && !(await phone.inputValue()).replace(/\D/g, '')) await phone.fill(P[who].phone);
  const anchor = page.getByTestId('booking-checkout-anchor');
  for (const cb of await anchor.getByRole('checkbox').filter({ visible: true }).all()) {
    const text = (await cb.locator('xpath=ancestor::label[1]').textContent().catch(() => '')) || '';
    if (!/Pay 100%/.test(text) && !(await cb.isChecked())) await cb.check({ force: true }).catch(() => {});
  }
  await designCheck(a, CH, `sim2-checkout-summary-${who}`);
  await page.getByTestId('booking-submit-btn').click();
  await page.getByTestId('universal-payment-modal').waitFor({ timeout: 60_000 });
  if (promo) {
    const res = await applyPromo(page, promo);
    flow(CH, `promo ${promo}`, res.ok ? 'PASS' : 'WARN', res.text);
  }
  await submitManualUpi(page);
  await closePaymentModal(page);
}

test('SIM2-07 turf: closed days & walk-in locked; cust1 books 2 hours with promo → confirmed; cust2 locked out', async ({ browser }) => {
  const s = read();
  const d = dates();
  const turf = s.listings.turf!;
  await withActor(browser, 'cust1', async (c) => {
    if (!(await booking(s.users.cust1!, turf))) {
      await openBooking(c, turf);
      await c.page.getByTestId('unified-booking-flow').getByText('Sim2 5v5 Pitch A').first().click();
      const offDate = [2, 3, 4, 5, 6, 7, 8].map(istYmd).find((y) => weekdayOf(y) === d.offDay)!;
      for (const closed of [offDate, d.blackout]) {
        await pickChip(c.page, closed);
        const slots = c.page.getByTestId('booking-slot');
        await slots.first().waitFor();
        expect(await slots.count()).toBeGreaterThan(0);
        for (const slot of await slots.all()) await expect(slot).toBeDisabled();
        await expect(slots.first()).toContainText(/Closed/);
      }
      log('weekly off-day and blackout date show every slot Closed');
      await pickChip(c.page, d.play);
      await expect(await slotAt(c.page, d.play, 16)).toBeDisabled();
      log('walk-in hour (4 PM) cannot be booked');
      await (await slotAt(c.page, d.play, 17)).click();
      await (await slotAt(c.page, d.play, 18)).click();
      await designCheck(c, CH, 'sim2-turf-slots');
      await submitBooking(c, 'cust1', 'LAMKA10');
    }
  });
  const b = await booking(s.users.cust1!, turf);
  expect(Date.parse(b!.start_at as string)).toBe(istMs(d.play, 17));
  expect(Date.parse(b!.end_at as string)).toBe(istMs(d.play, 19));
  await withActor(browser, 'hubmgr', (h) => approveIntentFor(h, b!.payment_intent_id as string));
  await expect.poll(async () => (await booking(s.users.cust1!, turf))?.booking_status, { timeout: 60_000 }).toBe('confirmed');
  s.bookings.turf = b!.booking_code as string;
  save({ bookings: s.bookings });
  log('turf 5–7 PM confirmed', `${b!.booking_code} total ₹${b!.total_amount_inr}`);

  await withActor(browser, 'cust2', async (c) => {
    await completeSetupWizard(c, 'cust2');
    await openBooking(c, turf);
    await c.page.getByTestId('unified-booking-flow').getByText('Sim2 5v5 Pitch A').first().click();
    await pickChip(c.page, d.play);
    await expect(await slotAt(c.page, d.play, 17)).toBeDisabled();
    await expect(await slotAt(c.page, d.play, 18)).toBeDisabled();
    log('same hours locked for cust2');
  });
});

test('SIM2-08 hotel 2-night stay (cust2), hall full day (cust1), table for 4 (cust2) → confirmed', async ({ browser }) => {
  const s = read();
  const d = dates();
  const hotel = s.listings.hotel!;
  const hall = s.listings.hall!;
  const table = s.listings.table!;

  if (!(await booking(s.users.cust2!, hotel))) {
    await withActor(browser, 'cust2', async (c) => {
      await openBooking(c, hotel);
      await c.page.getByTestId('unified-booking-flow').getByText('Sim2 Deluxe Room').first().click();
      const inT = c.page.getByTestId('booking-hotel-checkin');
      const outT = c.page.getByTestId('booking-hotel-checkout');
      await pickDay(c.page, inT, ymdDate(istYmd(2)));
      // Same-day checkout is not accepted: the form moves it back to one night.
      await pickDay(c.page, outT, ymdDate(istYmd(2)));
      await expect(c.page.getByText(/Check-Out \(1n\)/)).toBeVisible();
      const bad = await c.page.request.get(`/api/bookings/availability?listingId=${hotel}&checkIn=${istYmd(3)}&checkOut=${istYmd(2)}`);
      expect(bad.status()).toBe(400);
      await pickDay(c.page, outT, ymdDate(istYmd(4)));
      await expect(c.page.getByText(/Check-Out \(2n\)/)).toBeVisible();
      const more = c.page.getByRole('button', { name: 'Increase guests' });
      for (let i = 0; i < 6; i++) if (await more.isEnabled().catch(() => false)) await more.click();
      const summary = c.page.getByTestId('booking-checkout-anchor');
      await expect(summary).toContainText(/3 guests/);
      await expect(summary).toContainText(/Balance Payable at Venue/);
      await designCheck(c, CH, 'sim2-hotel-flow');
      log('hotel: bad checkout rejected, guests capped at 3, deposit + balance shown');
      await submitBooking(c, 'cust2');
    });
  }
  if (!(await booking(s.users.cust1!, hall))) {
    await withActor(browser, 'cust1', async (c) => {
      await openBooking(c, hall);
      await c.page.getByTestId('unified-booking-flow').getByText('Sim2 Main Hall · Full Day').first().click();
      await pickChip(c.page, istYmd(5));
      await designCheck(c, CH, 'sim2-hall-flow');
      await submitBooking(c, 'cust1');
    });
  }
  const bh = await booking(s.users.cust2!, hotel);
  const bl = await booking(s.users.cust1!, hall);
  expect(Number(bh!.balance_at_venue_inr)).toBeGreaterThan(0);
  expect(Number(bl!.balance_at_venue_inr)).toBeGreaterThan(0);
  await withActor(browser, 'hubmgr', async (h) => {
    await approveIntentFor(h, bh!.payment_intent_id as string);
    await approveIntentFor(h, bl!.payment_intent_id as string);
  });
  await expect.poll(async () => (await booking(s.users.cust2!, hotel))?.booking_status, { timeout: 60_000 }).toBe('confirmed');
  await expect.poll(async () => (await booking(s.users.cust1!, hall))?.booking_status, { timeout: 60_000 }).toBe('confirmed');
  s.bookings.hotel = bh!.booking_code as string;
  s.bookings.hall = bl!.booking_code as string;
  save({ bookings: s.bookings });
  log('hotel + hall confirmed', `${s.bookings.hotel} bal ₹${bh!.balance_at_venue_inr} · ${s.bookings.hall} bal ₹${bl!.balance_at_venue_inr}`);

  const reservation = async () =>
    (await sb.from('restaurant_table_reservations').select('reservation_code,status,party_size,special_request').eq('listing_id', table).order('created_at', { ascending: false }).limit(1)).data?.[0] ?? null;
  if (!(await reservation())) {
    await withActor(browser, 'cust2', async (c) => {
      await c.page.goto(`/listing/${table}`, { waitUntil: 'load' });
      await settle(c.page, 2000);
      const open = c.page.getByTestId('open-reserve-table-btn').filter({ visible: true }).first();
      await open.scrollIntoViewIfNeeded();
      await open.click();
      const modal = c.page.getByTestId('restaurant-table-modal');
      await modal.waitFor();
      const inc = modal.getByRole('button', { name: 'Increase guests' });
      const count = inc.locator('xpath=preceding-sibling::span[1]');
      while (Number(await count.textContent()) < 4) await inc.click();
      while (Number(await count.textContent()) > 4) await modal.getByRole('button', { name: 'Decrease guests' }).click();
      await pickDay(c.page, modal.getByTestId('restaurant-reservation-datetime'), ymdDate(d.play));
      await modal.getByRole('button', { name: 'Family section' }).click();
      const name = modal.getByPlaceholder('Your Full Name *');
      if (!(await name.inputValue())) await name.fill(P.cust2.name);
      const phone = modal.locator('[data-testid$="-digits"], input[type="tel"]').first();
      if (!(await phone.inputValue()).replace(/\D/g, '')) await phone.fill(P.cust2.phone);
      await designCheck(c, CH, 'sim2-table-modal');
      await modal.getByRole('button', { name: /Request Table Reservation/ }).click();
      await expect.poll(async () => (await reservation())?.status, { timeout: 45_000 }).toBeTruthy();
      await settle(c.page, 1500);
    });
  }
  const r = (await reservation())!;
  expect(r.party_size).toBe(4);
  expect(r.special_request).toContain('Family section');
  s.bookings.table = r.reservation_code as string;
  save({ bookings: s.bookings });
  await withActor(browser, 'tableowner', async (o) => {
    if ((await reservation())?.status !== 'requested') return;
    await bellShows(o, /table/i);
    await o.page.goto(`/workspace/owner?tab=shop_kitchen&listingId=${table}`, { waitUntil: 'load' });
    await settle(o.page, 3000);
    await o.page.getByRole('button', { name: /^\s*Tables \(/ }).filter({ visible: true }).first().click();
    const row = o.page.getByTestId(`owner-table-row-${s.bookings.table}`);
    await row.waitFor({ timeout: 45_000 });
    await row.getByRole('button', { name: 'Confirm' }).click();
    await confirmIn(o.page, /confirm/i);
    await designCheck(o, CH, 'sim2-owner-tables');
  });
  await expect.poll(async () => (await reservation())?.status, { timeout: 45_000 }).toBe('confirmed');
  log('table for 4 accepted by owner', s.bookings.table);
});

test('SIM2-09 notifications with deep links + /activity statuses, balance and Check-In Pass QRs', async ({ browser }) => {
  const s = read();
  const urlOf = (n: Record<string, unknown>) => String(n.action_url || n.link_url || n.url || n.href || (n.metadata as { url?: string } | null)?.url || '');
  for (const who of ['turfowner', 'turfstaff', 'hotelowner', 'hallowner', 'tableowner', 'cust1', 'cust2'] as PKey[]) {
    const list = await notes(s.users[who]!);
    const booked = list.filter((n) => /book|reserv|table|stay|slot/i.test(`${n.title} ${n.message ?? n.body ?? ''}`));
    flow(CH, `${who} booking notifications`, booked.length ? 'PASS' : 'FAIL', booked.slice(0, 3).map((n) => `${n.title} → ${urlOf(n)}`).join(' | '));
    expect(booked.length, `${who} has booking notifications`).toBeGreaterThan(0);
    for (const n of booked) expect(urlOf(n), `${who}: ${n.title}`).not.toContain('hat=driver');
  }
  await withActor(browser, 'turfstaff', (a) => bellShows(a, /book|slot/i));
  await withActor(browser, 'cust2', (a) => bellShows(a, /table/i));

  const passes: [PKey, string, string, string, string][] = [
    ['cust1', '/activity?tab=vehicles', 'booking-checkin-pass', s.bookings.turf!, 'activity-resource-booking-card'],
    ['cust1', '/activity?tab=vehicles', 'booking-checkin-pass', s.bookings.hall!, 'activity-resource-booking-card'],
    ['cust2', '/activity?tab=vehicles', 'booking-checkin-pass', s.bookings.hotel!, 'activity-resource-booking-card'],
    ['cust2', '/activity?tab=commerce', 'table-checkin-pass', s.bookings.table!, 'activity-table-card'],
  ];
  for (const [who, url, kind, code, cardId] of passes) {
    await withActor(browser, who, async (c) => {
      await c.page.goto(url, { waitUntil: 'load' });
      await settle(c.page, 2500);
      const card = c.page.getByTestId(`${cardId}-${code}`);
      await card.waitFor({ timeout: 45_000 });
      await expect(card).toContainText(/confirmed/i);
      await c.page.getByTestId(`${kind}-toggle-${code}`).click();
      await expect(c.page.getByTestId(`${kind}-img-${code}`)).toBeVisible({ timeout: 20_000 });
      if (code === s.bookings.hotel) await expect(c.page.getByTestId(`${kind}-${code}`)).toContainText(/₹/);
      await designCheck(c, CH, `sim2-activity-${code}`);
    });
  }
  log('all 4 bookings in /activity with live status and pass QR');
});

// ─── 4. Day-of ───────────────────────────────────────────────────────────────
/** The pass URL as encoded on the customer's own phone (code from their private OTP vault). */
async function passFor(code: string) {
  const { data: bk } = await sb.from('resource_bookings').select('id').eq('booking_code', code).single();
  const { data } = await sb.from('vertical_order_customer_otps').select('otp_display').eq('order_table', 'resource_bookings').eq('order_id', bk!.id).single();
  const otp = String(data?.otp_display || '');
  expect(otp, `customer check-in code for ${code}`).toMatch(/^\d{4,6}$/);
  return { otp, url: `/q/b/${code}?o=${otp}` };
}

async function scan(a: Actor, url: string) {
  await a.page.goto(url, { waitUntil: 'load' });
  await settle(a.page, 1500);
  await a.page.getByTestId('q-pass-verify-btn').click();
  const result = a.page.getByTestId('q-pass-result');
  await expect(result).toBeVisible({ timeout: 30_000 });
  return result;
}

const checkedIn = async (code: string) => Boolean((await sb.from('resource_bookings').select('checked_in_at').eq('booking_code', code).single()).data?.checked_in_at);

test('SIM2-10 check-ins: turf staff green/replay red, stranger blocked, hotel balance, hall code, table seated', async ({ browser }) => {
  const s = read();
  const turf = await passFor(s.bookings.turf!);
  const hotel = await passFor(s.bookings.hotel!);
  const hall = await passFor(s.bookings.hall!);

  await withActor(browser, 'stranger', async (x) => {
    for (const url of [hotel.url, `/q/b/${s.bookings.table}`]) {
      const r = await scan(x, url);
      await expect(r).toHaveAttribute('data-tone', /warning|error/);
      await expect(r).toContainText(/Only the seller or their staff|not allowed|Forbidden/i);
    }
    log('stranger blocked on hotel & table passes');
  });

  await withActor(browser, 'turfstaff', async (st) => {
    if (!(await checkedIn(s.bookings.turf!))) {
      const r = await scan(st, turf.url);
      await expect(r).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
      await expect(r).toContainText(/Valid · Paid/);
      await designCheck(st, CH, 'sim2-turf-valid');
    }
    const again = await scan(st, turf.url);
    await expect(again).toHaveAttribute('data-tone', 'error', { timeout: 30_000 });
    await expect(again).toContainText(/Already checked in/);
    log('turf staff: Valid · Paid, replay Already checked in');
  });

  await withActor(browser, 'hotelowner', async (o) => {
    if (await checkedIn(s.bookings.hotel!)) return;
    const r = await scan(o, hotel.url);
    await expect(r).toHaveAttribute('data-tone', 'warning', { timeout: 30_000 });
    await expect(r).toContainText(/Collect ₹[\d,]+ balance at check-in/i);
    await designCheck(o, CH, 'sim2-hotel-balance');
    await o.page.getByTestId('q-pass-collected-checkin-btn').click();
    await expect(r).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
    log('hotel: amber balance → collected → checked in');
  });

  await withActor(browser, 'hallowner', async (o) => {
    if (await checkedIn(s.bookings.hall!)) return;
    await o.page.goto(`/q/b/${s.bookings.hall}`, { waitUntil: 'load' });
    await settle(o.page, 1500);
    await o.page.getByTestId('q-pass-manual-code-input').fill(hall.otp);
    await o.page.getByTestId('q-pass-verify-btn').click();
    const r = o.page.getByTestId('q-pass-result');
    await expect(r).toHaveAttribute('data-tone', /warning|success/, { timeout: 30_000 });
    if ((await r.getAttribute('data-tone')) === 'warning') {
      await o.page.getByTestId('q-pass-collected-checkin-btn').click();
      await expect(r).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
    }
    log('hall: manual 4-digit code check-in');
  });

  await withActor(browser, 'tableowner', async (o) => {
    const status = async () => (await sb.from('restaurant_table_reservations').select('status').eq('reservation_code', s.bookings.table!).single()).data?.status;
    if ((await status()) === 'confirmed') {
      const r = await scan(o, `/q/b/${s.bookings.table}`);
      await expect(r).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
      await expect(r).toContainText(/Seated/);
    }
    expect(await status()).toBe('seated');
    log('table QR → seated');
  });
  for (const code of [s.bookings.turf!, s.bookings.hotel!, s.bookings.hall!]) expect(await checkedIn(code), code).toBe(true);
});

test('SIM2-11 Verified Customer 5★ review + bookmark + share', async ({ browser }) => {
  const s = read();
  await withActor(browser, 'cust1', async (c) => {
    const turf = s.listings.turf!;
    const uid = s.users.cust1!;
    await c.page.goto(`/listing/${turf}`, { waitUntil: 'load' });
    await settle(c.page, 2000);
    const savedCount = async () => (await sb.from('user_saved_items').select('*', { count: 'exact', head: true }).eq('user_id', uid)).count || 0;
    if (!(await savedCount())) {
      await c.page.getByTestId('listing-detail-save-btn').filter({ visible: true }).first().click();
      await expect.poll(savedCount, { timeout: 20_000 }).toBeGreaterThan(0);
    }
    await c.page.getByTestId('listing-hero-share-btn').filter({ visible: true }).first().click();
    await settle(c.page, 1000);
    await designCheck(c, CH, 'sim2-share');
    await c.page.keyboard.press('Escape');

    const reviews = async () => (await sb.from('reviews').select('*').eq('listing_id', turf).eq('user_id', uid)).data || [];
    if (!(await reviews()).length) {
      const section = c.page.getByTestId('listing-review-section');
      if (!(await section.isVisible().catch(() => false))) await c.page.locator('[data-testid^="listing-detail-tab-reviews"]').first().click();
      await c.page.getByTestId('review-star-btn-5').scrollIntoViewIfNeeded();
      await c.page.getByTestId('review-star-btn-5').click();
      await section.locator('textarea').first().fill('Great pitch, staff checked us in by QR in seconds. sim2');
      // The bill-code field is for shop counter receipts only; booking customers are verified server-side.
      await c.page.getByTestId('review-submit-btn').click();
      await confirmIn(c.page, /post|submit|confirm/i);
      await expect.poll(async () => (await reviews()).length, { timeout: 30_000 }).toBe(1);
      await settle(c.page, 2000);
      await designCheck(c, CH, 'sim2-review');
    }
    const rev = (await reviews())[0] as Record<string, unknown>;
    const verified = Boolean(rev.is_verified_customer);
    flow(CH, 'turf review', verified ? 'PASS' : 'FAIL', `rating ${rev.rating}, verified=${verified}`);
    expect(verified, 'review carries the Verified Customer badge').toBe(true);
  });
});

// ─── 5. PWA + sweep ──────────────────────────────────────────────────────────
test('SIM2-12 PWA: manifest + one shared install prompt for sidebar and Explore banner', async ({ browser }) => {
  for (const vp of ['mobile', 'desktop'] as ViewportName[]) {
    const a = await newActor(browser, CH, `sim2-pwa-${vp}`, { viewport: vp });
    try {
      const manifest = await (await a.page.request.get('/manifest.json')).json();
      expect(manifest).toMatchObject({ id: '/', start_url: '/', scope: '/', display: 'standalone' });
      for (const size of ['192x192', '512x512']) {
        for (const purpose of ['any', 'maskable']) {
          const icon = manifest.icons.find((i: { sizes: string; purpose?: string; type: string }) => i.sizes === size && i.type === 'image/png' && (i.purpose || 'any').includes(purpose));
          expect(icon, `${size} ${purpose} PNG`).toBeTruthy();
          expect((await a.page.request.get(icon.src)).status()).toBe(200);
        }
      }
      await a.page.goto('/explore', { waitUntil: 'load' });
      await settle(a.page, 3000);
      const fire = () =>
        a.page.evaluate(() => {
          const w = window as unknown as { __prompts?: number };
          w.__prompts = w.__prompts || 0;
          const ev = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
          ev.prompt = async () => {
            w.__prompts = (w.__prompts || 0) + 1;
          };
          ev.userChoice = Promise.resolve({ outcome: 'dismissed' });
          window.dispatchEvent(ev);
        });
      const prompts = () => a.page.evaluate(() => (window as unknown as { __prompts?: number }).__prompts || 0);
      await fire();
      await a.page.getByTestId('pwa-install-btn-banner').click();
      await expect.poll(prompts).toBe(1);
      await fire();
      const drawerBtn = a.page.getByTestId('pwa-install-btn-drawer');
      if (!(await drawerBtn.isVisible().catch(() => false))) {
        await a.page.getByRole('button', { name: /open (main )?menu|menu/i }).filter({ visible: true }).first().click();
      }
      await drawerBtn.click();
      await expect.poll(prompts).toBe(2);
      await a.page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
      await expect(a.page.getByTestId('pwa-install-banner')).toHaveCount(0);
      await expect(a.page.getByTestId('pwa-install-btn-drawer')).toHaveCount(0);
      log(`PWA unified prompt @${vp}`);
    } catch (e) {
      await shot(a.page, `FAIL_sim2_pwa_${vp}`);
      throw e;
    } finally {
      await a.close();
    }
  }
});

test('SIM2-13 390 & 1440 × light & dark: no overflow, no 5xx, no page or hydration errors', async ({ browser }) => {
  const s = read();
  const issues: string[] = [];
  const before = { ...guardTotals };
  for (const vp of ['mobile', 'desktop'] as ViewportName[]) {
    for (const scheme of ['light', 'dark'] as const) {
      const sweep = async (who: PKey, urls: string[]) => {
        const a = await actor(browser, who, vp, scheme);
        a.page.on('response', (r) => {
          if (r.status() >= 500) issues.push(`${r.status()} ${r.url()}`);
        });
        try {
          for (const url of urls) {
            await a.page.goto(url, { waitUntil: 'load' });
            await settle(a.page, 1500);
            const ov = await overflowX(a.page);
            if (ov > 1) issues.push(`${url}@${vp}/${scheme}: overflow ${ov}px`);
            await shot(a.page, `sim2_${vp}_${scheme}_${who}_${url.replace(/[0-9a-f-]{36}/g, 'id').replace(/\W+/g, '_')}`);
          }
        } finally {
          await a.close();
        }
      };
      await sweep('cust1', ['/bookings', `/listing/${s.listings.turf}`, `/listing/${s.listings.hotel}`, `/listing/${s.listings.table}`, '/activity?tab=vehicles', '/activity?tab=commerce']);
      await sweep('turfowner', [`/workspace/owner?tab=bookings_stays&listingId=${s.listings.turf}`, '/workspace/owner?tab=listings']);
      await sweep('tableowner', ['/workspace/owner?tab=shop_kitchen']);
    }
  }
  const pageErrors = guardTotals.pageErrors - before.pageErrors;
  const hydration = guardTotals.hydration - before.hydration;
  const consoleErrors = guardTotals.consoleErrors - before.consoleErrors;
  const native = guardTotals.nativeDialogs;
  flow(CH, 'responsive sweep', issues.length ? 'FAIL' : 'PASS', issues.join('; ') || `0 overflow · pageErrors ${pageErrors} · hydration ${hydration} · console ${consoleErrors}`);
  expect(issues).toEqual([]);
  expect({ pageErrors, hydration, consoleErrors, native }).toEqual({ pageErrors: 0, hydration: 0, consoleErrors: 0, native: 0 });
});
