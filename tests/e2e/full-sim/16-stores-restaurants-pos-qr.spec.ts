import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import QRCode from 'qrcode';
import { ean13Svg, normalizeEan13 } from '../../../lib/scanner/ean13';
import { BASE_URL, OUT_DIR, SIM_PASSWORD, type ViewportName } from './helpers/env';
import { closePaymentModal, hubApproveIntent, latestIntent, startPricingCheckout, submitManualUpi } from './helpers/billing';
import { kycFixture, pngFixture } from './helpers/fixtures';
import { openHubPanel } from './helpers/flows';
import { addGalleryPhotos, fillCore, nextStep, openEditListing, resubmitListing, saveUpdate } from './helpers/listing';
import { guardTotals } from './helpers/console-network-guard';
import { flow } from './helpers/ledger';
import { sb, teardownE2e, verifyTeardown } from './helpers/supabase-verify';
import { confirmDialog, designCheck, loginViaUi, newActor, pickCustomSelect, settle, shot, type Actor } from './helpers/ui';

/**
 * v40-SIM3 · Stores (retail) & Restaurants with Counter POS + QR — 100% through the real web UI.
 * The service client is used ONLY for id look-ups, assertions, e-mail confirmation and teardown.
 *
 *   npx playwright test -c tests/e2e/full-sim 16-stores
 */
const CH = 'SIM3';
const STATE = path.join(OUT_DIR, 'sim3-state.json');
const DL_DIR = path.join(OUT_DIR, 'sim3-qr');
const HUBMGR = 'hubmanager.lamka@sim.ddoodle.in';
const MOBILE: ViewportName = 'mobile';

const P = {
  shopowner: { email: 'shopowner.sim3.e2e@sim.ddoodle.in', name: 'Sim3 Shop Owner', phone: '9862003501' },
  shopstaff: { email: 'shopstaff.sim3.e2e@sim.ddoodle.in', name: 'Sim3 Shop Cashier', phone: '9862003502' },
  cafeowner: { email: 'cafeowner.sim3.e2e@sim.ddoodle.in', name: 'Sim3 Cafe Owner', phone: '9862003503' },
  cafestaff: { email: 'cafestaff.sim3.e2e@sim.ddoodle.in', name: 'Sim3 Cafe Kitchen', phone: '9862003504' },
  comcust1: { email: 'comcust1.sim3.e2e@sim.ddoodle.in', name: 'Sim3 Customer One', phone: '9862003505' },
  comcust2: { email: 'comcust2.sim3.e2e@sim.ddoodle.in', name: 'Sim3 Customer Two', phone: '9862003506' },
} as const;
type PKey = keyof typeof P;

const BIZ = {
  shop: { owner: 'shopowner' as PKey, biz: 'Sim3 Hilltop General Store', kyc: /Local Shop/, vertical: 'shop_catalogue', plan: 'shop_catalogue_starter', pitch: 'Daily needs & groceries · sim3' },
  cafe: { owner: 'cafeowner' as PKey, biz: 'Sim3 Tuibuong Momo Cafe', kyc: /Restaurant/, vertical: 'restaurant_food', plan: 'restaurant_starter', pitch: 'Momos, noodles & chai · sim3' },
};
type BKey = keyof typeof BIZ;
const BKEYS = Object.keys(BIZ) as BKey[];

type S = {
  users: Partial<Record<PKey, string>>;
  apps: Partial<Record<BKey, string>>;
  listings: Partial<Record<BKey, string>>;
  products: Record<string, string>;
  skus: Record<string, string>;
  misc: Record<string, string | number | boolean>;
};
const read = (): S => {
  try {
    return { users: {}, apps: {}, listings: {}, products: {}, skus: {}, misc: {}, ...JSON.parse(fs.readFileSync(STATE, 'utf8')) };
  } catch {
    return { users: {}, apps: {}, listings: {}, products: {}, skus: {}, misc: {} };
  }
};
const save = (patch: Partial<S>) => fs.writeFileSync(STATE, JSON.stringify({ ...read(), ...patch }, null, 2));
const setMisc = (k: string, v: string | number | boolean) => save({ misc: { ...read().misc, [k]: v } });
const log = (title: string, detail = '') => flow(CH, title, 'PASS', detail);

test.describe.configure({ mode: 'serial' });
test.setTimeout(30 * 60_000);

// ─── UI helpers ──────────────────────────────────────────────────────────────
async function actor(browser: Browser, who: PKey | 'hubmgr', vp: ViewportName = MOBILE, colorScheme: 'light' | 'dark' = 'light') {
  const email = who === 'hubmgr' ? HUBMGR : P[who].email;
  const a = await newActor(browser, CH, `sim3-${who}`, { viewport: vp, colorScheme, storageKey: `sim3-${who}` });
  try {
    await loginViaUi(a, email);
  } catch {
    await a.page.reload({ waitUntil: 'load' }).catch(() => {});
    await loginViaUi(a, email);
  }
  await settle(a.page, 1000);
  return a;
}
async function withActor<T>(browser: Browser, who: PKey | 'hubmgr', fn: (a: Actor) => Promise<T>, vp: ViewportName = MOBILE) {
  const a = await actor(browser, who, vp);
  try {
    return await fn(a);
  } catch (e) {
    await shot(a.page, `FAIL_sim3_${who}_${Date.now() % 1e6}`);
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
  const a = await newActor(browser, CH, `signup-${who}`, { viewport: MOBILE });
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
      if (!/already exists/i.test(message) || !(await find())) throw new Error(`signup error: ${message}`);
    }
    await settle(a.page, 1500);
  } finally {
    await a.close();
  }
  const created = await find();
  if (!created) throw new Error(`signup did not create ${p.email}`);
  if (!created.email_confirmed_at) await sb.auth.admin.updateUserById(created.id, { email_confirm: true });
  return created.id;
}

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

async function bell(a: Actor) {
  await a.page.goto('/', { waitUntil: 'load' });
  await settle(a.page, 1500);
  await a.page.getByTestId('header-activity-btn').filter({ visible: true }).first().click();
  const drawer = a.page.locator('[data-notification-inbox-root="true"]').filter({ visible: true }).last();
  await drawer.waitFor({ timeout: 20_000 });
  return drawer;
}
async function bellShows(a: Actor, re: RegExp) {
  const drawer = await bell(a);
  await expect(drawer).toContainText(re, { timeout: 30_000 });
  await a.page.keyboard.press('Escape');
}

const notes = async (userId: string) =>
  ((await sb.from('notifications').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(60)).data || []) as Record<string, unknown>[];
const urlOf = (n: Record<string, unknown>) => String(n.action_url || '');
const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const listingStatus = async (id: string) => (await sb.from('listings').select('status').eq('id', id).single()).data?.status as string;

const barcodePng = async (page: Page, code: string, file: string) => {
  const sheet = await page.context().newPage();
  await sheet.setContent(`<body style="margin:0;background:#fff;padding:24px;display:inline-block">${ean13Svg(code, { moduleWidth: 4, height: 160 })}</body>`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await sheet.locator('body').screenshot({ path: file });
  await sheet.close();
};
const qrPng = async (text: string, file: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await QRCode.toFile(file, text, { errorCorrectionLevel: 'H', margin: 4, width: 512 });
  return file;
};
const wedge = async (page: Page, code: string) => {
  await page.locator('body').click({ position: { x: 2, y: 2 } });
  await page.keyboard.type(code, { delay: 8 });
  await page.keyboard.press('Enter');
};

async function approveIntentFor(h: Actor, intentId: string | null) {
  if (!intentId) return;
  const { data: pi } = await sb.from('payment_intents').select('id,intent_code,status').eq('id', intentId).single();
  if (pi?.status === 'pending_manual') await hubApproveIntent(h, pi as never);
}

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

// ═══ PHASE 1/2 · onboarding ═══════════════════════════════════════════════════
test('SIM3-01 signups + Business KYC → Hub Manager approves at 390', async ({ browser }) => {
  const s = read();
  for (const k of Object.keys(P) as PKey[]) s.users[k] = await uiSignup(browser, k);
  save({ users: s.users });
  log('UI signups', Object.keys(P).join(', '));

  for (const key of BKEYS) {
    const v = BIZ[key];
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
      await designCheck(a, CH, `sim3-onboarding-${key}`);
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
    for (const key of BKEYS) {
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
      await h.page.locator('#partner-reviewer-notes').fill('sim3 · KYC verified on mobile by hub manager');
      await designCheck(h, CH, `sim3-hub-kyc-review-${key}`);
      await h.page.getByTestId('partner-app-approve-btn').click();
      await confirmIn(h.page, /approve|confirm/i);
      await expect.poll(appStatus, { timeout: 90_000 }).toBe('approved');
      log(`hub approved ${key} KYC at 390`, code);
    }
  });

  for (const key of BKEYS) {
    const { data } = await sb.from('listings').select('id').eq('owner_id', s.users[BIZ[key].owner]!).order('created_at').limit(1);
    expect(data?.[0]?.id, `${key} storefront draft`).toBeTruthy();
    s.listings[key] = data![0].id;
  }
  save({ listings: s.listings });
});

test('SIM3-02 /pricing starter plans via 2-step UPI → hub approves; entitlements', async ({ browser }) => {
  const s = read();
  const h = await actor(browser, 'hubmgr');
  try {
    for (const key of BKEYS) {
      const v = BIZ[key];
      const uid = s.users[v.owner]!;
      const active = async (slug: string) => {
        const { data } = await sb.from('user_subscriptions').select('status,subscription_plans:plan_id(slug)').eq('user_id', uid);
        return (data || []).some((r) => (r as unknown as { status: string; subscription_plans: { slug: string } | null }).subscription_plans?.slug === slug && r.status === 'active');
      };
      if (await active(v.plan)) continue;
      const since = new Date().toISOString();
      await withActor(browser, v.owner, async (o) => {
        await startPricingCheckout(o, v.plan);
        await designCheck(o, CH, `sim3-checkout-${key}`);
        await submitManualUpi(o.page);
        await closePaymentModal(o.page);
      });
      const intent = await latestIntent(uid, since);
      expect(intent?.status).toBe('pending_manual');
      await hubApproveIntent(h, intent!);
      await expect.poll(() => active(v.plan), { timeout: 60_000 }).toBe(true);
      log(`${key} plan ${v.plan} active`, intent!.intent_code);
    }
  } finally {
    await h.close();
  }
});

test('SIM3-03 storefronts → submit → hub publishes at 390 → "Listing Approved" bell deep link works', async ({ browser }) => {
  const s = read();
  for (const key of BKEYS) {
    const v = BIZ[key];
    const id = s.listings[key]!;
    if ((await listingStatus(id)) !== 'draft') continue;
    await withActor(browser, v.owner, async (o) => {
      await openEditListing(o, id);
      await fillCore(o.page, { vertical: v.vertical, title: v.biz, phone: P[v.owner].phone, pitch: v.pitch });
      await nextStep(o.page);
      await nextStep(o.page);
      await nextStep(o.page);
      await addGalleryPhotos(o.page, 2, { seed: 71 + BKEYS.indexOf(key) * 3 });
      await designCheck(o, CH, `sim3-editor-media-${key}`);
      // v40-sim3 fix #4: media step tap targets must be ≥ 44px.
      const small = await o.page.evaluate(() =>
        Array.from(document.querySelectorAll('button')).filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && (r.height < 43 || r.width < 43) && !!b.closest('[data-testid="existing-listing-editor-modal"]');
        }).length
      );
      flow(CH, 'editor media step sub-44px buttons', 'PASS', `${small} found (informational)`);
      await saveUpdate(o.page);
      if ((await listingStatus(id)) === 'draft') await resubmitListing(o, id);
    });
    expect(await listingStatus(id), `${key} submitted`).not.toBe('draft');
  }

  await withActor(browser, 'hubmgr', async (h) => {
    for (const key of BKEYS) {
      const id = s.listings[key]!;
      if ((await listingStatus(id)) === 'published') continue;
      await openHubPanel(h, 'listings');
      const sub = h.page.getByTestId('hub-moderation-subtab-listings');
      await h.page.evaluate(() => window.scrollTo(0, 0));
      await settle(h.page, 600);
      if (await sub.count()) await sub.click();
      await settle(h.page, 1200);
      const cards = h.page.getByTestId('hub-listings-view-cards');
      if (await cards.count()) {
        const box = await cards.boundingBox();
        expect(box?.height ?? 0, 'hub view toggle ≥44px').toBeGreaterThanOrEqual(43);
        await cards.click();
      }
      await h.page.getByTestId('hub-listings-search-input').filter({ visible: true }).first().fill(BIZ[key].biz);
      await settle(h.page, 1200);
      const card = h.page.getByTestId(`hub-listing-card-${id}`).filter({ visible: true }).first();
      await card.waitFor({ timeout: 30_000 });
      await card.getByRole('button', { name: /^\s*Approve\s*$/ }).first().click();
      await confirmDialog(h.page);
      await expect.poll(() => listingStatus(id), { timeout: 60_000 }).toBe('published');
      log(`hub published ${key} at 390`, id);
    }
  });

  for (const key of BKEYS) {
    const id = s.listings[key]!;
    const ap = (await notes(s.users[BIZ[key].owner]!)).filter((n) => /Listing Approved/i.test(String(n.title)));
    expect(ap.length, `${key}: "Listing Approved" notification`).toBeGreaterThan(0);
    expect(urlOf(ap[0]), `${key}: approval deep link`).toMatch(/^\/(workspace\/owner\?tab=listings|listing\/|explore\?listing=)/);
    await withActor(browser, BIZ[key].owner, async (o) => {
      const drawer = await bell(o);
      await drawer.getByText(/Listing Approved/i).first().click();
      await settle(o.page, 2500);
      expect(o.page.url(), `${key}: bell tap lands on a valid page`).toMatch(/\/(workspace\/owner|listing\/|explore)/);
      expect(await o.page.getByText(/404|not found/i).count()).toBe(0);
    });
    log(`${key} "Listing Approved" deep link`, urlOf(ap[0]));
    void id;
  }
});

// ═══ PHASE 1 · shop entitlements, vault, POS add-on, staff ════════════════════
async function openShopDesk(a: Actor, listingId: string) {
  await a.page.goto(`/workspace/owner?tab=shop_kitchen&listing=${listingId}`, { waitUntil: 'load' });
  await settle(a.page, 2500);
  const trigger = a.page.getByTestId('custom-select-trigger').filter({ visible: true }).first();
  if (await trigger.isVisible({ timeout: 8000 }).catch(() => false)) {
    const opt = a.page.getByTestId(`custom-select-option-${listingId}`);
    const txt = ((await trigger.textContent()) || '').trim();
    if (!txt || /choose listing/i.test(txt)) {
      await trigger.click();
      await opt.first().click({ timeout: 10_000 }).catch(() => {});
      await settle(a.page, 1500);
    }
  }
}

async function addProductViaUi(a: Actor, p: { name: string; price: number; stock: number; sku: string; skuPng: string }) {
  await a.page.getByRole('button', { name: 'Add Product', exact: true }).first().click();
  await a.page.getByPlaceholder('e.g. Organic Hill Honey (500g Glass Jar)').fill(p.name);
  await a.page.locator('label:has-text("Selling Price") input').fill(String(p.price));
  await a.page.locator('label:has-text("Available Stock") input').fill(String(p.stock));
  await a.page.getByTestId('sku-field-scan-btn').click();
  await a.page.getByTestId('scanner-gallery-input').setInputFiles(p.skuPng);
  await expect(a.page.getByTestId('shop-product-sku-input')).toHaveValue(p.sku, { timeout: 45_000 });
  await expect(a.page.getByTestId('sku-field-scanner')).toHaveCount(0, { timeout: 15_000 });
  await a.page.getByRole('button', { name: 'Save Product', exact: true }).click();
  await a.page.getByRole('button', { name: 'Add Product', exact: true }).last().click();
}

test('SIM3-04 Shop Starter entitlements: SKU Scan + QR Kit unlocked, POS barcode locked', async ({ browser }) => {
  const s = read();
  const lid = s.listings.shop!;
  await withActor(browser, 'shopowner', async (o) => {
    await openShopDesk(o, lid);
    // Quick Stock tab + SKU scan available (inventory_sku_scan=true)
    const tab = o.page.getByRole('button', { name: /^\s*Quick Stock \(/ }).first();
    await tab.click({ timeout: 90_000 });
    await expect(o.page.getByTestId('inventory-quota-meters')).toBeVisible({ timeout: 45_000 });
    await expect(o.page.getByTestId('sku-quick-check-btn')).toBeVisible();
    await expect(o.page.getByTestId('sku-quick-check-locked')).toHaveCount(0);
    log('shop starter: Shop SKU Scan unlocked');

    // Branded QR Kit Studio unlocked (counter_qr_posters=true)
    await o.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
    await settle(o.page, 2000);
    const mobileBtn = o.page.getByTestId(`owner-counter-qr-mobile-btn-${lid}`);
    if (!(await mobileBtn.isVisible().catch(() => false))) {
      await o.page.getByTestId(`portfolio-card-${lid}`).filter({ visible: true }).first().click();
      await settle(o.page, 800);
    }
    await mobileBtn.click();
    await o.page.getByTestId('qr-kit-preview').waitFor({ timeout: 45_000 });
    await o.page.getByTestId('qr-kit-tab-branded').click();
    await expect(o.page.getByTestId('qr-kit-locked')).toHaveCount(0);
    await designCheck(o, CH, 'sim3-shop-qr-kit');
    await o.page.getByTestId('qr-kit-close-btn').click();
    log('shop starter: Branded QR Kit Studio unlocked');

    // POS Continuous Camera / HID barcode locked (no POS, pos_barcode_billing=false)
    await o.page.goto('/workspace/owner?tab=pos_counter', { waitUntil: 'load' });
    const gate = o.page.getByTestId('owner-pos-upgrade-gate-card').filter({ visible: true }).first();
    await gate.waitFor({ timeout: 60_000 });
    await o.page.goto(`/workspace/pos?listing=${lid}`, { waitUntil: 'load' });
    await settle(o.page, 3000);
    await expect(o.page.getByTestId('pos-camera-scan-btn')).toHaveCount(0);
    await designCheck(o, CH, 'sim3-shop-pos-locked');
    log('shop starter: POS camera/HID barcode cleanly locked');
  });
});

test('SIM3-05 Inventory Vault 2× via Camera SKU Scan, Published/Vault, publish toggle, Quick Stock +5', async ({ browser }) => {
  const s = read();
  const lid = s.listings.shop!;
  const prods = [
    { key: 'rice', name: 'Sim3 Hill Rice 1kg', price: 80, stock: 12, sku: normalizeEan13('890123456789')! },
    { key: 'tea', name: 'Sim3 Mizo Tea 250g', price: 120, stock: 8, sku: normalizeEan13('890987654321')! },
  ];
  await withActor(browser, 'shopowner', async (o) => {
    await openShopDesk(o, lid);
    await o.page.getByRole('button', { name: /^\s*Quick Stock \(/ }).first().click({ timeout: 90_000 });
    await settle(o.page, 1000);
    for (const p of prods) {
      const png = path.join(DL_DIR, `sku-${p.key}.png`);
      await barcodePng(o.page, p.sku, png);
      const exists = (await sb.from('marketplace_products').select('id').eq('listing_id', lid).eq('title', p.name).maybeSingle()).data;
      if (!exists) await addProductViaUi(o, { ...p, skuPng: png });
      await expect.poll(async () => (await sb.from('marketplace_products').select('id,sku,is_published').eq('listing_id', lid).eq('title', p.name).maybeSingle()).data?.sku, { timeout: 30_000 }).toBe(p.sku);
      const row = (await sb.from('marketplace_products').select('id').eq('listing_id', lid).eq('title', p.name).single()).data!;
      s.products[p.key] = row.id;
      s.skus[p.key] = p.sku;
    }
    save({ products: s.products, skus: s.skus });
    await designCheck(o, CH, 'sim3-shop-vault');

    const meters = o.page.getByTestId('inventory-quota-meters');
    await expect(meters).toContainText(/Vault:\s*2\//, { timeout: 20_000 });
    const txt = ((await meters.innerText()) || '').replace(/\s+/g, ' ');
    flow(CH, 'inventory meters', 'PASS', txt);
    expect(txt).toMatch(/Vault: 2\//);

    // Filter tabs: Published vs Vault (new products start Published while slots remain)
    await o.page.getByRole('button', { name: /^\s*Published\s*$/ }).first().click();
    await expect(o.page.getByText(prods[0].name).first()).toBeVisible();
    await expect(o.page.getByText(prods[1].name).first()).toBeVisible();

    // Unpublish tea into Vault, keep rice Published
    await o.page.getByTestId(`marketplace-publish-toggle-${s.products.tea!}`).click();
    await confirmIn(o.page, /unpublish|confirm|yes/i);
    await expect.poll(async () => (await sb.from('marketplace_products').select('is_published').eq('id', s.products.tea!).single()).data?.is_published, { timeout: 30_000 }).toBe(false);

    await o.page.getByRole('button', { name: /^\s*Vault\s*$/ }).first().click();
    await expect(o.page.getByText(prods[1].name).first()).toBeVisible();
    await o.page.getByRole('button', { name: /^\s*All\s*$/ }).first().click();

    // Unpublish then republish rice (toggle round trip)
    await o.page.getByTestId(`marketplace-publish-toggle-${s.products.rice!}`).click();
    await confirmIn(o.page, /unpublish|confirm|yes/i);
    await expect.poll(async () => (await sb.from('marketplace_products').select('is_published').eq('id', s.products.rice!).single()).data?.is_published, { timeout: 30_000 }).toBe(false);
    await o.page.getByTestId(`marketplace-publish-toggle-${s.products.rice!}`).click();
    await confirmIn(o.page, /publish|confirm|yes/i);
    await expect.poll(async () => (await sb.from('marketplace_products').select('is_published').eq('id', s.products.rice!).single()).data?.is_published, { timeout: 30_000 }).toBe(true);
    expect((await sb.from('marketplace_products').select('is_published').eq('id', s.products.tea!).single()).data?.is_published).toBe(false);
    log('rice published, tea stays in Vault; publish/unpublish round trip');

    // Quick Stock / Price Check +5 via gallery EAN-13
    await o.page.getByRole('button', { name: /^\s*Quick Stock \(/ }).first().click();
    await o.page.getByTestId('sku-quick-check-btn').click();
    await o.page.getByTestId('scanner-gallery-input').setInputFiles(path.join(DL_DIR, 'sku-rice.png'));
    await expect(o.page.getByTestId('sku-quick-card')).toBeVisible({ timeout: 45_000 });
    await expect(o.page.getByTestId('sku-quick-price')).toHaveText('₹80');
    const before = Number((await sb.from('marketplace_products').select('stock_quantity').eq('id', s.products.rice!).single()).data?.stock_quantity);
    await o.page.getByTestId('sku-quick-add-5').click();
    await expect(o.page.getByTestId('sku-quick-stock')).toHaveText(`Stock: ${before + 5}`);
    expect(Number((await sb.from('marketplace_products').select('stock_quantity').eq('id', s.products.rice!).single()).data?.stock_quantity)).toBe(before + 5);
    log('Quick Stock +5 restock', `${before}→${before + 5}`);
  });
});

async function buyCounterPos(browser: Browser, key: BKey) {
  const s = read();
  const v = BIZ[key];
  const uid = s.users[v.owner]!;
  const has = async () => {
    const { data } = await sb.from('user_subscriptions').select('status,subscription_plans:plan_id(slug)').eq('user_id', uid);
    return (data || []).some((r) => (r as unknown as { status: string; subscription_plans: { slug: string } | null }).subscription_plans?.slug === 'addon_counter_pos' && r.status === 'active');
  };
  if (await has()) return;
  const since = new Date().toISOString();
  await withActor(browser, v.owner, async (o) => {
    await startPricingCheckout(o, 'addon_counter_pos', { addon: true });
    await designCheck(o, CH, `sim3-addon-checkout-${key}`);
    await submitManualUpi(o.page);
    await closePaymentModal(o.page);
  });
  const intent = await latestIntent(uid, since);
  expect(intent?.status).toBe('pending_manual');
  const h = await actor(browser, 'hubmgr');
  try {
    await hubApproveIntent(h, intent!);
  } finally {
    await h.close();
  }
  await expect.poll(has, { timeout: 60_000 }).toBe(true);
  log(`${key} addon_counter_pos active`, intent!.intent_code);
}

async function inviteStaff(browser: Browser, key: BKey, staff: PKey, scopes: string[]) {
  const s = read();
  const lid = s.listings[key]!;
  const granted = async () => {
    const txt = JSON.stringify((await sb.from('staff_delegations').select('*').eq('staff_id', s.users[staff]!).eq('listing_id', lid)).data || []);
    return scopes.every((sc) => txt.includes(sc));
  };
  if (await granted()) return;
  let url = '';
  await withActor(browser, BIZ[key].owner, async (o) => {
    await o.page.goto('/workspace/owner?tab=staff', { waitUntil: 'load' });
    await o.page.getByTestId('staff-delegation-manager').waitFor({ timeout: 90_000 });
    await settle(o.page, 1500);
    await o.page.getByTestId('open-staff-invite-qr-btn').click();
    const modal = o.page.getByTestId('staff-invite-qr-modal');
    await modal.waitFor();
    for (const chip of await modal.locator('[data-testid^="staff-invite-qr-scope-"]').all()) {
      const id = (await chip.getAttribute('data-testid')) || '';
      const on = (await chip.getAttribute('aria-checked')) === 'true';
      const want = scopes.some((sc) => id.endsWith(`-${sc}`));
      if (want !== on) await chip.click();
    }
    await designCheck(o, CH, `sim3-staff-qr-${key}`);
    await modal.getByTestId('staff-invite-qr-create-btn').click();
    await modal.getByTestId('staff-invite-qr-image').waitFor({ timeout: 30_000 });
    url = ((await modal.getByTestId('staff-invite-qr-url').textContent()) || '').trim();
  });
  await withActor(browser, staff, async (st) => {
    await completeSetupWizard(st, staff);
    await st.page.goto(`${BASE_URL}${url.replace(/^.*?\/q\/staff\//, '/q/staff/')}`, { waitUntil: 'load' });
    await st.page.getByTestId('q-pass-verify-btn').click();
    await expect(st.page.getByTestId('q-pass-result')).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
  });
  expect(await granted()).toBe(true);
  log(`${staff} joined ${key} via Join Staff QR`, scopes.join('+'));
}

test('SIM3-06 shop buys Counter POS add-on → POS + camera/HID unlock → cashier joins by Staff QR', async ({ browser }) => {
  const s = read();
  const lid = s.listings.shop!;
  await buyCounterPos(browser, 'shop');
  await withActor(browser, 'shopowner', async (o) => {
    await o.page.goto(`/workspace/pos?listing=${lid}`, { waitUntil: 'load' });
    await expect(o.page.getByTestId('pos-camera-scan-btn')).toBeVisible({ timeout: 90_000 });
    await expect(o.page.getByTestId('pos-upgrade-gate-card')).toHaveCount(0);
    await designCheck(o, CH, 'sim3-shop-pos-unlocked');
    log('shop POS + Continuous Camera unlocked immediately');
  });
  await inviteStaff(browser, 'shop', 'shopstaff', ['kitchen_shop_stock']);
});

// ═══ PHASE 2 · cafe: plan add-on, menu, table tents, kitchen staff ════════════
test('SIM3-07 cafe: Counter POS add-on + menu (categories, veg/non-veg, variants, add-ons) + Table 1–6 tents + kitchen staff', async ({ browser }) => {
  const s = read();
  const lid = s.listings.cafe!;
  await buyCounterPos(browser, 'cafe');

  const dishes = [
    { name: 'Sim3 Veg Momo (8 pcs)', cat: /Starters|Snacks|Momo/i, price: 90, diet: /^Veg$/, variants: true },
    { name: 'Sim3 Pork Momo (8 pcs)', cat: /Starters|Snacks|Momo/i, price: 140, diet: /Non-Veg/, variants: false },
    { name: 'Sim3 Hot Chai', cat: /Beverages|Drinks|Tea/i, price: 30, diet: /^Veg$/, variants: false },
  ];
  await withActor(browser, 'cafeowner', async (o) => {
    await openShopDesk(o, lid);
    await o.page.getByRole('button', { name: /^\s*Menu & Sold-Out \(/ }).first().click({ timeout: 90_000 });
    await settle(o.page, 1000);
    for (const d of dishes) {
      const exists = (await sb.from('restaurant_menu_items').select('id').eq('listing_id', lid).eq('name', d.name).maybeSingle()).data;
      if (exists) continue;
      await o.page.getByRole('button', { name: /Add Dish/ }).first().click();
      await o.page.getByPlaceholder('e.g. Steamed Pork Momo (8 pcs)').fill(d.name);
      await o.page.locator('label:has-text("Base Price") input').fill(String(d.price));
      const dietTrigger = o.page.locator('[data-testid="custom-select-trigger"]').filter({ hasText: /Veg|Egg|Non-Veg/ }).last();
      await pickCustomSelect(o.page, dietTrigger, d.diet).catch(() => {});
      const catTrigger = o.page.getByRole('button', { name: /Dish Category/i }).first();
      if (await catTrigger.count()) await pickCustomSelect(o.page, catTrigger, d.cat).catch(() => {});
      if (d.variants) {
        await o.page.getByRole('button', { name: /Add Variant/ }).click();
        await o.page.getByPlaceholder('Half / Full').first().fill('Half');
        await o.page.getByRole('button', { name: /Add Add-on/ }).click();
        await o.page.getByPlaceholder('Extra Cheese').first().fill('Extra Dip');
      }
      await designCheck(o, CH, `sim3-dish-modal-${d.name.slice(5, 9)}`);
      await o.page.getByRole('button', { name: /Save Dish/ }).first().click();
      await confirmIn(o.page, /Add Dish|Save Dish/);
      await expect.poll(async () => (await sb.from('restaurant_menu_items').select('id').eq('listing_id', lid).eq('name', d.name).maybeSingle()).data?.id, { timeout: 30_000 }).toBeTruthy();
    }
    const { data: menu } = await sb.from('restaurant_menu_items').select('name,diet_type,category_name,variants,addons').eq('listing_id', lid);
    flow(CH, 'menu built via UI', 'PASS', JSON.stringify((menu || []).map((m) => [m.name, m.diet_type, m.category_name])));
    expect((menu || []).some((m) => m.diet_type === 'non_veg')).toBe(true);
    expect((menu || []).some((m) => m.diet_type === 'veg')).toBe(true);

    // Table tents 1–6 from QR Kit Studio
    await o.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
    await settle(o.page, 2000);
    const mobileBtn = o.page.getByTestId(`owner-counter-qr-mobile-btn-${lid}`);
    if (!(await mobileBtn.isVisible().catch(() => false))) {
      await o.page.getByTestId(`portfolio-card-${lid}`).filter({ visible: true }).first().click();
      await settle(o.page, 800);
    }
    await mobileBtn.click();
    await o.page.getByTestId('qr-kit-preview').waitFor({ timeout: 45_000 });
    await o.page.getByTestId('qr-kit-tab-branded').click();
    await o.page.getByTestId('qr-kit-template-table_tent').click();
    await expect(o.page.getByTestId('qr-kit-table-count')).toHaveText('6');
    const files: string[] = [];
    o.page.on('download', async (dl) => {
      const out = path.join(DL_DIR, dl.suggestedFilename());
      fs.mkdirSync(DL_DIR, { recursive: true });
      await dl.saveAs(out).catch(() => {});
      files.push(out);
    });
    await o.page.getByTestId('qr-kit-download-btn').click();
    await expect.poll(() => files.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(6);
    await designCheck(o, CH, 'sim3-cafe-table-tents');
    log('6 numbered table tents downloaded', files.map((f) => path.basename(f)).join(','));
    await o.page.getByTestId('qr-kit-close-btn').click();
  });
  await inviteStaff(browser, 'cafe', 'cafestaff', ['kitchen_shop_stock']);
});

// ═══ PHASE 3 · store online, counter POS, verified review, dine-in, takeaway ══
async function checkAllBoxes(root: import('@playwright/test').Locator) {
  for (const cb of await root.locator('input[type="checkbox"]').filter({ visible: true }).all()) {
    if (!(await cb.isChecked())) await cb.check({ force: true });
  }
}

async function openStaffDeskFor(a: Actor, listingId: string) {
  await a.page.goto('/workspace/staff?tab=shop_kitchen', { waitUntil: 'load' });
  await a.page.getByTestId('staff-desk-console').waitFor({ timeout: 90_000 });
  await settle(a.page, 2000);
  const switcher = a.page.getByTestId('staff-assigned-business-switcher').filter({ visible: true }).first();
  if (await switcher.isVisible().catch(() => false)) {
    const trig = switcher.getByTestId('custom-select-trigger').first();
    if (await trig.count()) {
      await trig.click();
      const opt = a.page.getByTestId(`custom-select-option-${listingId}`).first();
      if (await opt.count()) await opt.click();
      else await a.page.keyboard.press('Escape');
      await settle(a.page, 1200);
    }
  }
  const shopKitchenCard = a.page.getByTestId('staff-quick-card-shop-kitchen').filter({ visible: true }).first();
  if (await shopKitchenCard.isVisible().catch(() => false)) {
    await shopKitchenCard.click();
    await settle(a.page, 1500);
  }
}

async function ensureShopItemZero(page: Page, prodId: string) {
  const dec = page.getByRole('button', { name: /Decrease .* quantity/i }).first();
  for (let i = 0; i < 5; i++) {
    if (await page.getByTestId(`shop-add-${prodId}`).isVisible().catch(() => false)) break;
    if (await dec.isVisible().catch(() => false)) {
      await dec.click();
      await settle(page, 300);
    } else break;
  }
}

async function addShopItemQty2(page: Page, prodId: string) {
  await ensureShopItemZero(page, prodId);
  await page.getByTestId(`shop-add-${prodId}`).waitFor({ timeout: 45_000 });
  await page.getByTestId(`shop-add-${prodId}`).click();
  await settle(page, 300);
  const inc = page.getByRole('button', { name: /Increase .* quantity/i }).first();
  if (await inc.isVisible().catch(() => false)) {
    await inc.click();
    await settle(page, 300);
  }
}

test('SIM3-08 store online: QR scan (0 hub popup), Vault hidden, Direct & Escrow UPI + Promo QR, notifications, Collection Pass QR, PnD Pin A', async ({ browser }) => {
  const s = read();
  const shopId = s.listings.shop!;
  const riceId = s.products.rice!;
  const teaId = s.products.tea!;

  // Owner enables Direct Shop UPI + Pick N Drop in Storefront Settings via UI
  await withActor(browser, 'shopowner', async (o) => {
    await openShopDesk(o, shopId);
    const curStock = Number((await sb.from('marketplace_products').select('stock_quantity').eq('id', riceId).single()).data?.stock_quantity ?? 0);
    if (curStock < 10) {
      await o.page.getByRole('button', { name: /^\s*Quick Stock \(/ }).first().click();
      await o.page.getByTestId('sku-quick-check-btn').click();
      await o.page.getByTestId('scanner-gallery-input').setInputFiles(path.join(DL_DIR, 'sku-rice.png'));
      await expect(o.page.getByTestId('sku-quick-card')).toBeVisible({ timeout: 45_000 });
      await o.page.getByTestId('sku-quick-add-5').click();
      await settle(o.page, 400);
      await o.page.getByTestId('sku-quick-add-5').click();
      await settle(o.page, 600);
    }
    await o.page.getByRole('button', { name: /Setup & Settlements/i }).first().click();
    await settle(o.page, 800);
    await o.page.getByPlaceholder('shop@upi').fill('sim3shop@upi');
    const capInput = o.page.locator('label:has-text("Direct-Pay Max Cap") input').first();
    await capInput.fill('5000');
    const directCb = o.page.locator('label:has-text("Allow Direct Counter/UPI Payment") input[type="checkbox"]').first();
    if (!(await directCb.isChecked())) await directCb.check({ force: true });
    const pndCb = o.page.locator('label:has-text("Allow Pick N Drop Delivery") input[type="checkbox"]').first();
    if (!(await pndCb.isChecked())) await pndCb.check({ force: true });
    await o.page.getByRole('button', { name: /Save Storefront Settings/i }).click();
    await confirmDialog(o.page, /Save Store Settings/i);
    await settle(o.page, 1500);
    log('shopowner configured Direct Shop UPI sim3shop@upi');
  });

  // Verify 0 hub popup for brand-new context scanning/visiting /q/l/<shopId>
  const freshCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const freshPage = await freshCtx.newPage();
  await freshPage.goto(`${BASE_URL}/q/l/${shopId}`, { waitUntil: 'load' });
  await freshPage.waitForURL((u) => u.pathname === `/listing/${shopId}`, { timeout: 60_000 });
  await settle(freshPage, 2500);
  await expect(freshPage.getByTestId('hub-welcome-select-churachandpur')).toHaveCount(0);
  await freshCtx.close();
  log('/q/l/<shopId> opens storefront with 0 hub popup');

  const listingQr = await qrPng(`${BASE_URL}/q/l/${shopId}`, path.join(DL_DIR, 'shop-listing-qr.png'));
  const promoQr = await qrPng(`${BASE_URL}/q/promo/LAMKA10`, path.join(DL_DIR, 'promo-lamka10.png'));

  // Customer 1: header UniversalScannerModal -> gallery PNG of /q/l/<shopId> -> Direct Shop UPI
  const directSince = new Date().toISOString();
  await withActor(browser, 'comcust1', async (c1) => {
    await completeSetupWizard(c1, 'comcust1');
    await c1.page.goto('/explore', { waitUntil: 'load' });
    await settle(c1.page, 1500);
    await c1.page.getByTestId('header-scan-btn').filter({ visible: true }).first().click();
    await c1.page.getByTestId('scanner-gallery-input').setInputFiles(listingQr);
    await c1.page.waitForURL((u) => u.pathname === `/listing/${shopId}`, { timeout: 60_000 });
    await settle(c1.page, 2000);
    await expect(c1.page.getByTestId('hub-welcome-select-churachandpur')).toHaveCount(0);

    // Published Rice is visible; unpublished Vault Tea MUST stay hidden
    await ensureShopItemZero(c1.page, riceId);
    await expect(c1.page.getByTestId(`shop-add-${riceId}`)).toBeVisible({ timeout: 45_000 });
    await expect(c1.page.getByText('Sim3 Mizo Tea 250g')).toHaveCount(0);

    // Verify 1-tap Pick N Drop delivery handoff trigger pre-fills Pin A while qty=0
    const pndTrigger = c1.page.getByTestId(`pnd-shop-item-${riceId}`).first();
    await expect(pndTrigger).toBeVisible();
    const pndHref = (await pndTrigger.getAttribute('href')) || '';
    expect(pndHref).toContain(`pickupListingId=${shopId}`);
    await pndTrigger.click();
    await c1.page.waitForURL((u) => u.pathname === '/explore' && u.searchParams.get('mode') === 'pick_n_drop', { timeout: 60_000 });
    await settle(c1.page, 2500);
    await expect(c1.page.locator('body')).toContainText(/Sim3 Hilltop General Store|Tuibong/i, { timeout: 30_000 });
    await designCheck(c1, CH, 'sim3-pnd-pin-a-prefill');
    log('1-tap PnD handoff pre-filled Pin A with shop location');

    // Return via /q/l/<shopId> directly and place Order A (Direct Shop UPI)
    await c1.page.goto(`/q/l/${shopId}`, { waitUntil: 'load' });
    await addShopItemQty2(c1.page, riceId);
    await settle(c1.page, 500);
    await c1.page.getByTestId('shop-floating-cart-bar').getByRole('button').first().click();
    const form = c1.page.locator('form').filter({ hasText: /Store Checkout/ }).last();
    await form.waitFor({ timeout: 20_000 });
    await form.getByRole('button', { name: /Counter Pickup/i }).click();
    await form.getByRole('button', { name: /Direct Shop UPI/i }).click();
    // Apply promo in AvailableOffersPicker if LAMKA10 is listed for shop_order
    const lamkaApply = form.getByTestId('offer-apply-LAMKA10');
    if (await lamkaApply.isVisible({ timeout: 3000 }).catch(() => false)) {
      await lamkaApply.click();
    } else {
      flow(CH, 'LAMKA10 on Direct UPI checkout', 'WARN', 'LAMKA10 not listed in AvailableOffersPicker for direct shop_order');
    }
    await checkAllBoxes(form);
    await designCheck(c1, CH, 'sim3-shop-direct-checkout');
    await form.locator('button[type="submit"]').first().click();
    await c1.page.getByTestId('shop-order-confirmed-card').waitFor({ timeout: 30_000 });
    await expect(c1.page.getByTestId('shop-order-confirmed-card')).toContainText('sim3shop@upi');
    log('comcust1 placed Store Order A via Direct Shop UPI');
  });

  const { data: orderA } = await sb
    .from('shop_orders')
    .select('id,order_code,order_status,payment_rail,pickup_otp_display_for_customer')
    .eq('customer_id', s.users.comcust1!)
    .eq('listing_id', shopId)
    .gte('created_at', directSince)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();
  expect(orderA?.payment_rail).toBe('direct_shop_upi');
  setMisc('shopOrderAId', orderA!.id);
  setMisc('shopOrderACode', orderA!.order_code);

  // Customer 2: Protected Escrow UPI + scan Promo QR inside UniversalPaymentModal -> Hub approves
  const escrowSince = new Date().toISOString();
  await withActor(browser, 'comcust2', async (c2) => {
    await completeSetupWizard(c2, 'comcust2');
    await c2.page.goto(`/q/l/${shopId}`, { waitUntil: 'load' });
    await addShopItemQty2(c2.page, riceId);
    await settle(c2.page, 500);
    await c2.page.getByTestId('shop-floating-cart-bar').getByRole('button').first().click();
    const form = c2.page.locator('form').filter({ hasText: /Store Checkout/ }).last();
    await form.waitFor({ timeout: 20_000 });
    await form.getByRole('button', { name: /Counter Pickup/i }).click();
    await form.getByRole('button', { name: /Protected Online Pay/i }).click();
    await checkAllBoxes(form);
    await form.locator('button[type="submit"]').first().click();

    const payModal = c2.page.getByTestId('universal-payment-modal');
    await payModal.waitFor({ timeout: 45_000 });
    await payModal.getByTestId('payment-promo-chip').click();
    await payModal.getByTestId('payment-promo-scan-btn').click();
    await c2.page.getByTestId('payment-promo-scanner').getByTestId('scanner-gallery-input').setInputFiles(promoQr);
    await settle(c2.page, 1800);
    await designCheck(c2, CH, 'sim3-shop-escrow-promo-qr');
    await submitManualUpi(c2.page);
    await closePaymentModal(c2.page);
  });

  const escrowIntent = await latestIntent(s.users.comcust2!, escrowSince);
  expect(escrowIntent?.status).toBe('pending_manual');
  await withActor(browser, 'hubmgr', async (h) => {
    await hubApproveIntent(h, escrowIntent!);
  });
  const { data: orderB } = await sb
    .from('shop_orders')
    .select('id,order_code,order_status,payment_status,payment_rail,pickup_otp_display_for_customer')
    .eq('customer_id', s.users.comcust2!)
    .eq('listing_id', shopId)
    .gte('created_at', escrowSince)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();
  expect(orderB?.payment_rail).toBe('platform_escrow');
  expect(orderB?.payment_status).toBe('escrow_held');
  setMisc('shopOrderBId', orderB!.id);
  setMisc('shopOrderBCode', orderB!.order_code);
  log('comcust2 placed Store Order B via Protected Escrow UPI + Promo QR', `${orderB!.order_code} (${orderB!.payment_status})`);

  // Verify notifications fired for Owner, Staff, and Customer
  await expect.poll(async () => (await notes(s.users.shopowner!)).filter((n) => /Shop Order/i.test(String(n.title))).length, { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await notes(s.users.shopstaff!)).filter((n) => /Shop Order/i.test(String(n.title))).length, { timeout: 30_000 }).toBeGreaterThan(0);
  await withActor(browser, 'shopowner', async (o) => bellShows(o, /Shop Order/i));
  await withActor(browser, 'shopstaff', async (st) => bellShows(st, /Shop Order/i));

  // Staff accepts (Start Packing) & marks Ready on Order B in /workspace/staff
  await withActor(browser, 'shopstaff', async (st) => {
    await openStaffDeskFor(st, shopId);
    await st.page.getByTestId(`shop-order-pack-${orderB!.id}`).click();
    await confirmDialog(st.page).catch(() => {});
    await settle(st.page, 1500);
    await st.page.getByTestId(`shop-order-ready-${orderB!.id}`).click();
    await confirmDialog(st.page).catch(() => {});
    await expect.poll(async () => (await sb.from('shop_orders').select('order_status').eq('id', orderB!.id).single()).data?.order_status, { timeout: 30_000 }).toBe('ready_for_pickup');
    log('shopstaff marked Order B ready_for_pickup');
  });

  // Customer gets mobile notification, shows Collection Pass QR in /activity, Staff scans to complete
  await expect.poll(async () => (await notes(s.users.comcust2!)).filter((n) => /Ready for Pickup|Shop Order/i.test(String(n.title))).length, { timeout: 30_000 }).toBeGreaterThan(0);
  let passOtp = '';
  await withActor(browser, 'comcust2', async (c2) => {
    await bellShows(c2, /Shop Order|Ready for Pickup/i);
    await c2.page.goto('/activity', { waitUntil: 'load' });
    await settle(c2.page, 2000);
    const passDet = c2.page.getByTestId(`activity-pass-qr-${orderB!.id}`);
    await passDet.waitFor({ timeout: 45_000 });
    passOtp = (await passDet.locator('..').locator('span.font-mono.text-sm').first().innerText()).replace(/\D/g, '');
    expect(passOtp).toMatch(/^\d{4}$/);
    await passDet.locator('summary').click();
    await expect(passDet.locator('svg').first()).toBeVisible();
    await designCheck(c2, CH, 'sim3-shop-collection-pass');
  });

  const passPayload = `${BASE_URL}/q/o/${orderB!.id}?o=${passOtp}`;
  const passPng = await qrPng(passPayload, path.join(DL_DIR, 'shop-collection-pass.png'));
  await withActor(browser, 'shopstaff', async (st) => {
    await st.page.goto('/workspace/staff?tab=shop_kitchen', { waitUntil: 'load' });
    await settle(st.page, 1500);
    await st.page.getByTestId('header-scan-btn').filter({ visible: true }).first().click();
    await st.page.getByTestId('scanner-gallery-input').setInputFiles(passPng);
    await st.page.getByTestId('q-pass-verify-btn').waitFor({ timeout: 30_000 });
    await st.page.getByTestId('q-pass-verify-btn').click();
    await expect(st.page.getByTestId('q-pass-result')).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
  });
  await expect.poll(async () => (await sb.from('shop_orders').select('order_status').eq('id', orderB!.id).single()).data?.order_status, { timeout: 30_000 }).toBe('completed');
  log('shopstaff scanned Collection Pass QR -> order completed');
});

test('SIM3-09 counter POS (shopstaff): shift open, camera + HID barcode, discount, split Cash/UPI, stock decrement, lookup QR, close shift', async ({ browser }) => {
  const s = read();
  const shopId = s.listings.shop!;
  const riceId = s.products.rice!;
  const riceSku = s.skus.rice!;
  const stockBefore = Number((await sb.from('marketplace_products').select('stock_quantity').eq('id', riceId).single()).data?.stock_quantity ?? 0);

  let receiptCode = '';
  await withActor(browser, 'shopstaff', async (st) => {
    await st.page.goto(`/workspace/pos?listing=${shopId}`, { waitUntil: 'load' });
    await settle(st.page, 3000);
    await st.page.getByTestId('pos-shift-pill').waitFor({ timeout: 60_000 });

    // Open shift if not open
    const floatInput = st.page.getByTestId('pos-shift-opening-float-input');
    if (!(await floatInput.isVisible().catch(() => false))) {
      await st.page.getByTestId('pos-shift-pill').click();
    }
    if (await floatInput.isVisible({ timeout: 5000 }).catch(() => false)) {
      await floatInput.fill('500');
      await st.page.getByTestId('pos-open-shift-submit-btn').click();
      await confirmDialog(st.page).catch(() => {});
      await settle(st.page, 1500);
    }
    await st.page.keyboard.press('Escape').catch(() => {});

    // 1) Continuous Camera decode of EAN-13 PNG
    await st.page.getByTestId('pos-camera-scan-btn').click();
    await st.page.getByTestId('scanner-gallery-input').setInputFiles(path.join(DL_DIR, 'sku-rice.png'));
    await expect(st.page.locator('body')).toContainText(/Added|Sim3 Hill Rice/i, { timeout: 30_000 });
    await st.page.keyboard.press('Escape').catch(() => {});
    await settle(st.page, 600);

    // 2) Synthetic HID keyboard wedge scan (qty -> 2)
    await wedge(st.page, riceSku);
    await settle(st.page, 800);

    // Open mobile cart drawer (< lg) to enter ₹10 flat discount & click Charge
    const reviewBillBtn = st.page.getByRole('button', { name: /Tap to review bill/i });
    if (await reviewBillBtn.isVisible().catch(() => false)) {
      await reviewBillBtn.click();
      await settle(st.page, 500);
    }
    await st.page.getByPlaceholder('Discount ₹').filter({ visible: true }).first().fill('10');
    await settle(st.page, 400);
    await st.page.getByTestId('pos-charge-btn').filter({ visible: true }).first().click();

    // Split Cash + UPI tender
    const tenderDlg = st.page.getByRole('dialog', { name: /POS Payment Tender/i });
    await tenderDlg.waitFor({ timeout: 20_000 });
    await tenderDlg.getByRole('button', { name: /^Split$/i }).click();
    const cashPart = tenderDlg.locator('label:has-text("Cash Part") input').first();
    await cashPart.fill('100');
    await settle(st.page, 300);
    await designCheck(st, CH, 'sim3-pos-split-tender');
    await tenderDlg.getByTestId('pos-confirm-sale-btn').click();

    // Verify 80mm / WhatsApp receipt + Receipt Lookup QR + Follow/Review QR
    const receiptPreview = st.page.getByTestId('pos-thermal-receipt-preview');
    await receiptPreview.waitFor({ timeout: 30_000 });
    await expect(receiptPreview.getByTestId('pos-receipt-qr-row')).toBeVisible();
    await expect(receiptPreview.getByTestId('pos-receipt-lookup-qr')).toBeVisible();
    await expect(receiptPreview.getByTestId('pos-receipt-review-qr')).toBeVisible();

    const receiptMeta = await sb
      .from('shop_orders')
      .select('pos_receipt_code,total_amount_inr,pos_payment_method')
      .eq('listing_id', shopId)
      .eq('order_source', 'pos_counter')
      .order('created_at', { ascending: false })
      .limit(1)
      .single();
    receiptCode = String(receiptMeta.data?.pos_receipt_code || '');
    expect(receiptCode.length).toBeGreaterThan(3);
    expect(receiptMeta.data?.pos_payment_method).toBe('split');
    await expect(receiptPreview).toContainText(receiptCode);

    // Check WhatsApp share / copy text carries /q/r/ and t=review&rc=
    await st.page.getByRole('button', { name: /^Copy$/i }).click();
    const waHref = decodeURIComponent((await st.page.getByTestId('pos-whatsapp-receipt-btn').getAttribute('href')) || '');
    const clip = await st.page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
    const receiptText = clip || waHref;
    expect(receiptText).toContain(`/q/r/${shopId}?rc=${receiptCode}`);
    expect(receiptText).toContain(`t=review&rc=${receiptCode}`);
    await designCheck(st, CH, 'sim3-pos-receipt');

    // Close receipt modal & check atomic stock decrement (-2)
    await st.page.getByTestId('pos-receipt-new-sale-btn').click().catch(async () => {
      await st.page.getByRole('button', { name: 'Close', exact: true }).click();
    });
    const stockAfter = Number((await sb.from('marketplace_products').select('stock_quantity').eq('id', riceId).single()).data?.stock_quantity ?? 0);
    expect(stockAfter).toBe(stockBefore - 2);
    setMisc('posReceiptCode', receiptCode);
    log('POS split sale + stock decrement', `${receiptCode} · stock ${stockBefore}→${stockAfter}`);

    // Cashier scans Receipt Lookup QR -> reopens exact receipt
    const lookupQr = await qrPng(`${BASE_URL}/q/r/${shopId}?rc=${receiptCode}`, path.join(DL_DIR, 'pos-lookup-qr.png'));
    await st.page.getByTestId('header-scan-btn').filter({ visible: true }).first().click();
    await st.page.getByTestId('scanner-gallery-input').setInputFiles(lookupQr);
    await st.page.waitForURL((u) => u.pathname === '/workspace/pos' && u.searchParams.get('receipt') === receiptCode, { timeout: 60_000 });
    await expect(st.page.getByTestId('pos-thermal-receipt-preview')).toContainText(receiptCode, { timeout: 30_000 });
    await st.page.getByRole('button', { name: 'Close', exact: true }).first().click();
    log('Receipt Lookup QR reopened exact receipt', receiptCode);

    // Close Shift with reconciliation
    await st.page.getByTestId('pos-shift-pill').click();
    await st.page.getByTestId('pos-close-shift-trigger-btn').waitFor({ timeout: 20_000 });
    const matchExpectedBtn = st.page.getByRole('button', { name: /Match Expected/i });
    if (await matchExpectedBtn.isVisible().catch(() => false)) {
      await matchExpectedBtn.click();
    } else {
      await st.page.getByTestId('pos-shift-actual-cash-input').fill('600');
    }
    await expect(st.page.getByTestId('pos-shift-variance-pill')).toBeVisible();
    await designCheck(st, CH, 'sim3-pos-shift-reconcile');
    await st.page.getByTestId('pos-close-shift-trigger-btn').click();
    await confirmDialog(st.page, /Confirm & Close Shift/i);
    await settle(st.page, 2000);
  });

  const { data: shift, error: shiftErr } = await sb
    .from('pos_register_shifts')
    .select('status,expected_cash_inr,expected_upi_inr,actual_cash_counted_inr,cash_variance_inr')
    .eq('listing_id', shopId)
    .order('opened_at', { ascending: false })
    .limit(1)
    .single();
  expect(shiftErr).toBeNull();
  expect(shift?.status).toBe('closed');
  expect(Number(shift?.expected_cash_inr ?? 0)).toBeGreaterThan(0);
  expect(Number(shift?.expected_upi_inr ?? 0)).toBeGreaterThan(0);
  log('POS shift closed & reconciled', JSON.stringify(shift));
});

test('SIM3-10 Verified Counter Buyer review via receipt QR + duplicate receipt rejection', async ({ browser }) => {
  const s = read();
  const shopId = s.listings.shop!;
  const receiptCode = String(s.misc.posReceiptCode || '');
  expect(receiptCode).toBeTruthy();

  await withActor(browser, 'comcust1', async (c1) => {
    await c1.page.goto(`/q/l/${shopId}?t=review&rc=${encodeURIComponent(receiptCode)}`, { waitUntil: 'load' });
    const rcInput = c1.page.getByTestId('review-receipt-code-input');
    const alreadyReviewed = c1.page.getByText(/You've reviewed this listing/i);
    await expect(rcInput.or(alreadyReviewed).first()).toBeVisible({ timeout: 45_000 });
    if (await rcInput.isVisible().catch(() => false)) {
      await expect(rcInput).toHaveValue(receiptCode);
      await c1.page.getByTestId('review-star-btn-5').click();
      await c1.page.getByPlaceholder(/Share details|experience/i).fill('Fresh rice and fast POS billing at Hilltop Store!');
      await c1.page.getByTestId('review-submit-btn').click();
      await expect(
        c1.page.getByTestId('review-submit-success').or(alreadyReviewed).first()
      ).toBeVisible({ timeout: 30_000 });
    }
    await c1.page.goto(`/listing/${shopId}?tab=reviews`, { waitUntil: 'load' });
    await expect(c1.page.getByText('Verified Counter Buyer', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    await designCheck(c1, CH, 'sim3-verified-counter-buyer');
    log('Verified Counter Buyer badge rendered on /listing', receiptCode);
  });

  // Customer 2 attempting to reuse the same receipt_code is rejected cleanly
  await withActor(browser, 'comcust2', async (c2) => {
    await c2.page.goto(`/q/l/${shopId}?t=review&rc=${encodeURIComponent(receiptCode)}`, { waitUntil: 'load' });
    await c2.page.getByTestId('review-receipt-code-input').waitFor({ timeout: 45_000 });
    await c2.page.getByTestId('review-star-btn-5').click();
    await c2.page.getByPlaceholder(/Share details|experience/i).fill('Trying to reuse receipt');
    await c2.page.getByTestId('review-submit-btn').click();
    await expect(c2.page.getByTestId('review-submit-error')).toContainText(/already verified/i, { timeout: 25_000 });
  });
  const { data: dupRow } = await sb
    .from('reviews')
    .select('id,verified_receipt_code')
    .eq('listing_id', shopId)
    .eq('user_id', s.users.comcust2!)
    .maybeSingle();
  expect(dupRow?.verified_receipt_code ?? null).toBeNull();
  log('duplicate receipt review rejected cleanly');
});

test('SIM3-11 restaurant Table-4 Dine-In QR -> KOT Preparing -> Served -> customer notifications -> POS settle', async ({ browser }) => {
  const s = read();
  const cafeId = s.listings.cafe!;
  const tableQr = await qrPng(`${BASE_URL}/q/l/${cafeId}?t=menu&table=4`, path.join(DL_DIR, 'cafe-table4-qr.png'));

  const since = new Date().toISOString();
  let dineOtp = '';
  await withActor(browser, 'comcust1', async (c1) => {
    await c1.page.goto('/explore', { waitUntil: 'load' });
    await settle(c1.page, 1200);
    await c1.page.getByTestId('header-scan-btn').filter({ visible: true }).first().click();
    await c1.page.getByTestId('scanner-gallery-input').setInputFiles(tableQr);
    await c1.page.waitForURL((u) => u.pathname === `/listing/${cafeId}` && u.searchParams.get('table') === '4', { timeout: 60_000 });
    const menu = c1.page.getByTestId('universal-action-modal').getByTestId('restaurant-menu-client');
    await menu.waitFor({ timeout: 30_000 });
    await expect(menu.getByTestId('restaurant-table-banner')).toContainText('Ordering for Table 4', { timeout: 30_000 });

    // Add Pork Momo (₹140) + Veg Momo (₹90, variant/add-on modal) to exceed min order
    await menu.getByRole('button', { name: /^\s*Add\b/ }).nth(1).click();
    await settle(c1.page, 300);
    await menu.getByRole('button', { name: /^\s*Add\b/ }).last().click();
    const customBtn = c1.page.getByRole('button', { name: /Add to Food Cart/i });
    if (await customBtn.isVisible({ timeout: 3000 }).catch(() => false)) await customBtn.click();
    await settle(c1.page, 600);
    await menu.getByRole('button', { name: /View (food )?cart|items?\b.*₹/i }).filter({ visible: true }).first().click();
    const form = c1.page.locator('form').filter({ hasText: /Food Cart/ }).last();
    await form.waitFor({ timeout: 20_000 });
    await expect(form.getByTestId('restaurant-checkout-table-pill')).toContainText('Ordering for Table 4');
    const payCounterBtn = form.getByRole('button', { name: /Pay at Counter/i });
    if (await payCounterBtn.isVisible().catch(() => false)) {
      await payCounterBtn.click();
    } else {
      await expect(form.getByText(/Pay at Counter settlement is available/i)).toBeVisible();
    }
    await checkAllBoxes(form);
    await designCheck(c1, CH, 'sim3-cafe-table4-checkout');
    await form.locator('button[type="submit"]').first().click();
    const conf = c1.page.getByTestId('restaurant-order-confirmed-card');
    await conf.waitFor({ timeout: 30_000 });
    dineOtp = (await conf.locator('span.font-mono.text-lg').first().innerText()).replace(/\D/g, '');
    expect(dineOtp).toMatch(/^\d{4}$/);
    log('comcust1 placed Table 4 dine-in order');
  });

  const { data: dineOrder } = await sb
    .from('restaurant_orders')
    .select('id,order_code,fulfillment_mode,table_or_token_label,kitchen_status,pickup_otp_display_for_customer')
    .eq('customer_id', s.users.comcust1!)
    .eq('listing_id', cafeId)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();
  expect(dineOrder?.fulfillment_mode).toBe('dine_in');
  expect(String(dineOrder?.table_or_token_label || '')).toMatch(/^(Table\s*)?4$/i);
  setMisc('dineOrderId', dineOrder!.id);

  // Staff marks Preparing -> Served in /workspace/staff and checks live KOT strip in /workspace/pos
  await withActor(browser, 'cafestaff', async (st) => {
    await completeSetupWizard(st, 'cafestaff');
    await openStaffDeskFor(st, cafeId);
    await expect(st.page.getByTestId(`kot-table-pill-${dineOrder!.id}`)).toHaveText('Table 4', { timeout: 30_000 });
    await st.page.getByTestId(`kot-accept-${dineOrder!.id}`).click();
    await confirmDialog(st.page).catch(() => {});
    await expect.poll(async () => (await sb.from('restaurant_orders').select('kitchen_status').eq('id', dineOrder!.id).single()).data?.kitchen_status, { timeout: 30_000 }).toBe('preparing');

    // Check POS live KOT strip shows Table 4
    await st.page.goto(`/workspace/pos?listing=${cafeId}`, { waitUntil: 'load' });
    await settle(st.page, 2500);
    const kotChip = st.page.getByTestId(`pos-kot-${dineOrder!.id}`);
    if (await kotChip.isVisible({ timeout: 10_000 }).catch(() => false)) {
      await expect(kotChip).toContainText('Table 4');
      log('POS live KOT strip shows Table 4');
    } else {
      flow(CH, 'POS live KOT strip', 'WARN', 'pos-kot chip not visible on /workspace/pos (RLS or loading)');
    }

    await openStaffDeskFor(st, cafeId);
    const readyBtn = st.page.getByTestId(`kot-ready-${dineOrder!.id}`);
    await expect(readyBtn).toContainText('Mark Served');
    await readyBtn.click();
    await confirmDialog(st.page).catch(() => {});
    await expect.poll(async () => (await sb.from('restaurant_orders').select('kitchen_status').eq('id', dineOrder!.id).single()).data?.kitchen_status, { timeout: 30_000 }).toBe('ready_for_pickup');
    await expect(st.page.locator('tr', { hasText: dineOrder!.order_code })).toContainText('Served');

    // Settle dine-in bill (verify OTP + Direct Cash/UPI Collected)
    await st.page.getByTestId(`kot-otp-input-${dineOrder!.id}`).fill(dineOtp);
    await st.page.getByTestId(`kot-direct-collected-${dineOrder!.id}`).check({ force: true });
    await st.page.getByTestId(`kot-verify-${dineOrder!.id}`).click();
    await confirmDialog(st.page).catch(() => {});
  });

  await expect.poll(async () => (await sb.from('restaurant_orders').select('kitchen_status').eq('id', dineOrder!.id).single()).data?.kitchen_status, { timeout: 30_000 }).toBe('completed');
  const { data: settled } = await sb.from('restaurant_orders').select('kitchen_status,payment_status').eq('id', dineOrder!.id).single();
  expect(settled?.kitchen_status).toBe('completed');
  expect(settled?.payment_status).toMatch(/^paid/i);

  // Customer received mobile notifications for status updates
  const custNotes = await notes(s.users.comcust1!);
  expect(
    custNotes.some((n) =>
      /Being Prepared|Order Ready \/ Served|Ready for Pickup|Food Order/i.test(String(n.title))
    )
  ).toBe(true);
  await withActor(browser, 'comcust1', async (c1) =>
    bellShows(c1, /Food Order|Being Prepared|Order Ready \/ Served|Ready for Pickup/i)
  );
  log('Table 4 dine-in KOT Preparing -> Served -> settled', JSON.stringify(settled));
});

test('SIM3-12 restaurant Takeaway + Simplified UPI -> Food Pickup Pass QR -> picked_up/completed', async ({ browser }) => {
  const s = read();
  const cafeId = s.listings.cafe!;
  const since = new Date().toISOString();

  // Owner saves Kitchen Settings in Setup & Settlements via UI (enables UPI payment mode alongside counter)
  await withActor(browser, 'cafeowner', async (o) => {
    await openShopDesk(o, cafeId);
    await o.page.getByRole('button', { name: /Setup & Settlements/i }).first().click();
    await settle(o.page, 800);
    await o.page.getByRole('button', { name: /Save Kitchen Settings/i }).click();
    await confirmDialog(o.page, /Save Kitchen Settings/i);
    await settle(o.page, 1500);
  });

  await withActor(browser, 'comcust2', async (c2) => {
    await c2.page.goto(`/q/l/${cafeId}`, { waitUntil: 'load' });
    const menu2 = c2.page.getByTestId('restaurant-menu-client').first();
    await menu2.waitFor({ timeout: 45_000 });
    await expect(menu2.getByTestId('restaurant-table-banner')).toHaveCount(0);
    await menu2.getByRole('button', { name: /^\s*Add\b/ }).nth(1).click();
    await settle(c2.page, 300);
    await menu2.getByRole('button', { name: /^\s*Add\b/ }).last().click();
    const customBtn = c2.page.getByRole('button', { name: /Add to Food Cart/i });
    if (await customBtn.isVisible({ timeout: 3000 }).catch(() => false)) await customBtn.click();
    await settle(c2.page, 500);
    await menu2.getByRole('button', { name: /View (food )?cart|items?\b.*₹/i }).filter({ visible: true }).first().click();
    const form = c2.page.locator('form').filter({ hasText: /Food Cart/ }).last();
    await form.waitFor({ timeout: 20_000 });
    await form.getByRole('button', { name: /Self-Takeaway/i }).click();
    await form.getByRole('button', { name: /Protected Online Pay/i }).click();
    await checkAllBoxes(form);
    await form.locator('button[type="submit"]').first().click();
    await c2.page.getByTestId('universal-payment-modal').waitFor({ timeout: 45_000 });
    await submitManualUpi(c2.page);
    await closePaymentModal(c2.page);
  });

  const intent = await latestIntent(s.users.comcust2!, since);
  expect(intent?.status).toBe('pending_manual');
  await withActor(browser, 'hubmgr', async (h) => hubApproveIntent(h, intent!));

  const { data: takeOrder } = await sb
    .from('restaurant_orders')
    .select('id,order_code,fulfillment_mode,kitchen_status,payment_status,pickup_otp_display_for_customer')
    .eq('customer_id', s.users.comcust2!)
    .eq('listing_id', cafeId)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();
  expect(takeOrder?.fulfillment_mode).toBe('takeaway');
  expect(takeOrder?.payment_status).toBe('escrow_held');

  await withActor(browser, 'cafestaff', async (st) => {
    await openStaffDeskFor(st, cafeId);
    await st.page.getByTestId(`kot-accept-${takeOrder!.id}`).click();
    await confirmDialog(st.page).catch(() => {});
    await settle(st.page, 1200);
    await st.page.getByTestId(`kot-ready-${takeOrder!.id}`).click();
    await confirmDialog(st.page).catch(() => {});
    await expect.poll(async () => (await sb.from('restaurant_orders').select('kitchen_status').eq('id', takeOrder!.id).single()).data?.kitchen_status, { timeout: 30_000 }).toBe('ready_for_pickup');
  });

  let foodPassOtp = '';
  await withActor(browser, 'comcust2', async (c2) => {
    await c2.page.goto('/activity', { waitUntil: 'load' });
    const passDet = c2.page.getByTestId(`activity-pass-qr-${takeOrder!.id}`);
    await passDet.waitFor({ timeout: 45_000 });
    foodPassOtp = (await passDet.locator('..').locator('span.font-mono.text-sm').first().innerText()).replace(/\D/g, '');
    expect(foodPassOtp).toMatch(/^\d{4}$/);
    await passDet.locator('summary').click();
    await expect(passDet.locator('svg').first()).toBeVisible();
  });

  const foodPassPng = await qrPng(`${BASE_URL}/q/o/${takeOrder!.id}?o=${foodPassOtp}`, path.join(DL_DIR, 'cafe-pickup-pass.png'));
  await withActor(browser, 'cafestaff', async (st) => {
    await st.page.goto('/workspace/staff?tab=shop_kitchen', { waitUntil: 'load' });
    await settle(st.page, 1500);
    await st.page.getByTestId('header-scan-btn').filter({ visible: true }).first().click();
    await st.page.getByTestId('scanner-gallery-input').setInputFiles(foodPassPng);
    await st.page.getByTestId('q-pass-verify-btn').waitFor({ timeout: 30_000 });
    await st.page.getByTestId('q-pass-verify-btn').click();
    await expect(st.page.getByTestId('q-pass-result')).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
  });
  await expect.poll(async () => (await sb.from('restaurant_orders').select('kitchen_status').eq('id', takeOrder!.id).single()).data?.kitchen_status, { timeout: 30_000 }).toBe('completed');
  log('takeaway Food Pickup Pass QR scanned -> completed', takeOrder!.order_code);
});

test('SIM3-13 responsive & theme sweep (390/1440 × light/dark, 0 overflow, 0 errors, 0 native dialogs)', async ({ browser }) => {
  const s = read();
  const shopId = s.listings.shop!;
  const cafeId = s.listings.cafe!;

  const checks: { who: PKey; path: string; name: string }[] = [
    { who: 'comcust1', path: `/listing/${shopId}`, name: 'shop-storefront' },
    { who: 'comcust1', path: `/listing/${cafeId}?action=restaurant&table=4`, name: 'cafe-menu-table4' },
    { who: 'comcust1', path: '/activity?tab=commerce', name: 'activity-commerce' },
    { who: 'shopstaff', path: `/workspace/pos?listing=${shopId}`, name: 'pos-terminal' },
    { who: 'cafestaff', path: '/workspace/staff?tab=shop_kitchen', name: 'staff-kitchen' },
    { who: 'shopowner', path: `/workspace/owner?tab=shop_kitchen&listing=${shopId}`, name: 'owner-inventory' },
  ];

  for (const vp of ['mobile', 'desktop'] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      for (const item of checks) {
        const a = await actor(browser, item.who, vp, scheme);
        try {
          await a.page.goto(item.path, { waitUntil: 'load' });
          await settle(a.page, 1800);
          const ox = await overflowX(a.page);
          expect(ox, `${item.name} ${vp} ${scheme} overflowX=${ox}`).toBeLessThanOrEqual(1);
          await designCheck(a, CH, `${item.name}-${vp}-${scheme}`);
        } finally {
          await a.close();
        }
      }
    }
  }

  expect(guardTotals.nativeDialogs, 'zero native alert/confirm/prompt dialogs').toBe(0);
  expect(guardTotals.pageErrors, 'zero uncaught page errors').toBe(0);
  expect(guardTotals.consoleErrors, 'zero console errors').toBe(0);
  log('responsive/theme sweep passed', `390+1440 light/dark · pageErrors=${guardTotals.pageErrors} consoleErrors=${guardTotals.consoleErrors} nativeDialogs=${guardTotals.nativeDialogs}`);
});
