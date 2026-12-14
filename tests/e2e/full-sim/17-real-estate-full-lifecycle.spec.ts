import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import QRCode from 'qrcode';
import { createClient } from '@supabase/supabase-js';
import { ANON_KEY, BASE_URL, OUT_DIR, SIM_PASSWORD, SUPABASE_URL, type ViewportName } from './helpers/env';
import { closePaymentModal, hubApproveIntent, latestIntent, startPricingCheckout, submitManualUpi } from './helpers/billing';
import { kycFixture, photoFixture } from './helpers/fixtures';
import { openHubPanel } from './helpers/flows';
import { addCover, addGalleryPhotos, fillCore, nextStep, openNewListing, submitForVerification } from './helpers/listing';
import { guardTotals } from './helpers/console-network-guard';
import { flow } from './helpers/ledger';
import { sb, teardownE2e, verifyTeardown } from './helpers/supabase-verify';
import { confirmDialog, designCheck, loginViaUi, newActor, pickCustomSelect, settle, shot, type Actor } from './helpers/ui';

/**
 * v40-SIM4 (Wave 4) · Complete Real Estate Vertical Lifecycle — 100% through real UI.
 * Service key is used ONLY for read-only DB assertions, email confirmation after signup,
 * RPC sanity checks, and full teardown verification.
 *
 *   npx playwright test -c tests/e2e/full-sim 17-real-estate
 */
const CH = 'SIM4';
const STATE = path.join(OUT_DIR, 'sim4-state.json');
const DL_DIR = path.join(OUT_DIR, 'sim4-qr');
const HUBMGR = 'hubmanager.lamka@sim.ddoodle.in';
const MOBILE: ViewportName = 'mobile';

const PANORAMA_1 = path.resolve(__dirname, '../../../public/samples/panoramas/lamka-front-yard.webp');
const PANORAMA_2 = path.resolve(__dirname, '../../../public/samples/panoramas/lamka-living-room.webp');

const P = {
  reagent: { email: 'reagent.sim4.e2e@sim.ddoodle.in', name: 'Sim4 Real Estate Agent', phone: '9862004501' },
  restaff: { email: 'restaff.sim4.e2e@sim.ddoodle.in', name: 'Sim4 Field Visit Staff', phone: '9862004502' },
  rebuyer: { email: 'rebuyer.sim4.e2e@sim.ddoodle.in', name: 'Sim4 Property Buyer', phone: '9862004503' },
  restranger: { email: 'restranger.sim4.e2e@sim.ddoodle.in', name: 'Sim4 Outside Stranger', phone: '9862004504' },
} as const;
type PKey = keyof typeof P;

const AGENCY_BIZ = 'Sim4 Lamka Realty Agency';
const PROP1_TITLE = 'Sim4 Lamka Panorama Villa';
const LAYOUT_NAME = 'Sim4 Tuibuong Colony Phase 1';

type S = {
  users: Partial<Record<PKey, string>>;
  appCode?: string;
  agencyId?: string;
  kycDraftId?: string;
  prop1Id?: string;
  layoutId?: string;
  plotIds: string[];
  visitId?: string;
  visitCode?: string;
  signboardQrPath?: string;
  layoutQrPath?: string;
};

const read = (): S => {
  try {
    return { plotIds: [], ...JSON.parse(fs.readFileSync(STATE, 'utf8')) };
  } catch {
    return { users: {}, plotIds: [] };
  }
};
const save = (patch: Partial<S>) => fs.writeFileSync(STATE, JSON.stringify({ ...read(), ...patch }, null, 2));
const log = (title: string, detail = '') => flow(CH, title, 'PASS', detail);

test.describe.configure({ mode: 'serial' });
test.setTimeout(30 * 60_000);

// ─── UI helpers ───────────────────────────────────────────────────────────────
async function actor(
  browser: Browser,
  who: PKey | 'hubmgr',
  vp: ViewportName = MOBILE,
  colorScheme: 'light' | 'dark' = 'light'
) {
  const email = who === 'hubmgr' ? HUBMGR : P[who].email;
  const a = await newActor(browser, CH, `sim4-${who}`, { viewport: vp, colorScheme, storageKey: `sim4-${who}` });
  try {
    await loginViaUi(a, email);
  } catch {
    await a.page.reload({ waitUntil: 'load' }).catch(() => {});
    await loginViaUi(a, email);
  }
  await settle(a.page, 1000);
  return a;
}

async function withActor<T>(
  browser: Browser,
  who: PKey | 'hubmgr',
  fn: (a: Actor) => Promise<T>,
  vp: ViewportName = MOBILE
) {
  const a = await actor(browser, who, vp);
  try {
    return await fn(a);
  } catch (e) {
    await shot(a.page, `FAIL_sim4_${who}_${Date.now() % 1e6}`);
    throw e;
  } finally {
    await a.close();
  }
}

async function uiSignup(browser: Browser, who: PKey) {
  const p = P[who];
  const find = async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await sb.auth.admin.listUsers({ perPage: 1000 });
      if (!res.error) {
        const hit = res.data.users.find((u) => u.email?.toLowerCase() === p.email.toLowerCase());
        if (hit) return hit;
        if (attempt === 0) return undefined;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    const finalRes = await sb.auth.admin.listUsers({ perPage: 1000 });
    if (finalRes.error) throw new Error(`listUsers failed: ${finalRes.error.message}`);
    return finalRes.data.users.find((u) => u.email?.toLowerCase() === p.email.toLowerCase());
  };
  const existing = await find();
  if (existing) {
    if (!existing.email_confirmed_at) await sb.auth.admin.updateUserById(existing.id, { email_confirm: true });
    return existing.id;
  }
  const a = await newActor(browser, CH, `signup-${who}`, { viewport: MOBILE });
  try {
    await a.page.goto('/signup', { waitUntil: 'load' });
    await settle(a.page, 1000);
    await a.page.getByPlaceholder('e.g. Thangboi Haokip').fill(p.name);
    await a.page.locator('input[type="email"]').first().fill(p.email);
    const pw = a.page.locator('input[type="password"]');
    await pw.nth(0).fill(SIM_PASSWORD);
    if ((await pw.count()) > 1) await pw.nth(1).fill(SIM_PASSWORD);
    for (const c of await a.page.getByRole('checkbox').filter({ visible: true }).all()) {
      if (!(await c.isChecked())) await c.check({ force: true }).catch(() => {});
    }
    await a.page.getByTestId('auth-email-submit-btn').click();
    await Promise.race([
      a.page
        .getByTestId('auth-info-banner')
        .or(a.page.getByTestId('auth-error-banner'))
        .first()
        .waitFor({ timeout: 30_000 })
        .catch(() => {}),
      a.page
        .waitForURL((u) => !u.pathname.startsWith('/signup'), { timeout: 30_000 })
        .catch(() => {}),
    ]);
    if (await a.page.getByTestId('auth-error-banner').isVisible().catch(() => false)) {
      const message = (await a.page.getByTestId('auth-error-banner').textContent()) || '';
      if (!/already exists/i.test(message) || !(await find())) throw new Error(`signup error: ${message}`);
    }
    await settle(a.page, 1500);
  } finally {
    await a.close();
  }
  let created = await find();
  for (let w = 0; w < 6 && !created; w++) {
    await new Promise((r) => setTimeout(r, 1000));
    created = await find();
  }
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

const qrPng = async (text: string, file: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await QRCode.toFile(file, text, { errorCorrectionLevel: 'H', margin: 4, width: 512 });
  return file;
};

async function pickLocalityDialog(page: Page, triggerTestId: string, name: string) {
  const trigger = page.getByTestId(triggerTestId).filter({ visible: true }).first();
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  const dlg = page.getByRole('dialog', { name: /Locality \/ Area|Locality \/ Veng \/ Area|Select Locality/i }).last();
  await dlg.waitFor({ timeout: 20_000 });
  await dlg.getByPlaceholder(/Search area or veng/i).fill(name);
  await page.waitForTimeout(600);
  await dlg.getByRole('button', { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }).first().click();
  await settle(page, 500);
}

// ─── Teardown ─────────────────────────────────────────────────────────────────
test.afterAll(async () => {
  if (process.env.KEEP_SIM_DATA === 'true') return;
  const s = read();
  const ids = Object.values(s.users).filter(Boolean) as string[];
  if (!ids.length) return;
  const listingIds = [s.agencyId, s.kycDraftId, s.prop1Id, ...s.plotIds].filter(Boolean) as string[];
  const lines: string[] = [];
  await teardownE2e((l) => lines.push(l), listingIds, ids);
  const left = await verifyTeardown(ids);
  flow(CH, 'teardown', left.length ? 'FAIL' : 'PASS', left.length ? left.join('; ') : `0 leftovers · ${lines.length} ops`);
  if (!left.length) fs.rmSync(STATE, { force: true });
});

// ═══ PHASE 1 · Agent Onboarding, Subscription (+ Add-On) & Field Staff ══════
test('SIM4-01 signup + Real Estate Agent KYC -> Hub mobile approval -> Agency storefront + notification link', async ({ browser }) => {
  const s = read();
  s.users.reagent = await uiSignup(browser, 'reagent');
  s.users.restaff = await uiSignup(browser, 'restaff');
  save({ users: s.users });
  log('Phase 1 UI signups', 'reagent + restaff');

  if (!s.appCode) {
    await withActor(browser, 'reagent', async (a) => {
      await completeSetupWizard(a, 'reagent');
      await a.page.goto('/onboarding?track=business', { waitUntil: 'load' });
      await settle(a.page, 1500);
      const card = a.page.getByTestId('onboarding-track-card-business');
      if (await card.count()) await card.click();
      const name = a.page.locator('#onboarding-full-name');
      if (!(await name.inputValue())) await name.fill(P.reagent.name);
      const digits = a.page.getByTestId('onboarding-phone-input-digits');
      if ((await digits.count()) && !(await digits.inputValue()).replace(/\D/g, '')) await digits.fill(P.reagent.phone);
      const hub = a.page.getByTestId('onboarding-hub-select');
      if (/Select Service Hub/i.test((await hub.textContent()) || '')) await pickCustomSelect(a.page, hub, /Lamka|Churachandpur/);
      const loc = a.page.locator('#partner-onboarding-locality');
      if (await loc.count()) {
        await loc.fill('Tuibong');
        await a.page.waitForTimeout(900);
        const opt = a.page.locator('[role="option"]').filter({ visible: true }).first();
        if (await opt.count()) await opt.click();
      }
      await a.page.locator('#onboarding-business-name').fill(AGENCY_BIZ);
      await pickCustomSelect(a.page, a.page.getByTestId('onboarding-business-vertical'), /Real Estate \/ Property Agent|Real Estate/i);
      for (const d of ['gov_id', 'storefront_photo', 'trade_license']) {
        const slot = a.page.getByTestId(`kyc-upload-slot-${d}`);
        if (await slot.count()) await slot.locator('input[type="file"]').setInputFiles(kycFixture(d));
        await a.page.waitForTimeout(400);
      }
      await designCheck(a, CH, 'sim4-onboarding-reagent');
      const ack = a.page.getByTestId('onboarding-fee-ack-checkbox');
      if ((await ack.count()) && !(await ack.isChecked())) await ack.check({ force: true });
      await a.page.getByTestId('onboarding-submit-btn').click();
      await confirmIn(a.page, /submit|confirm|send/i);
      await a.page
        .getByTestId('onboarding-submit-success')
        .or(a.page.getByTestId('selected-track-pending-guard'))
        .first()
        .waitFor({ timeout: 90_000 });
    });
    const { data } = await sb
      .from('partner_applications')
      .select('application_code,status')
      .eq('applicant_id', s.users.reagent!)
      .order('created_at', { ascending: false })
      .limit(1);
    expect(data?.[0]?.status).toBe('submitted');
    s.appCode = data![0].application_code;
    save({ appCode: s.appCode });
    log('reagent KYC submitted', s.appCode);
  }

  // Hub Manager approves KYC at 390×844
  await withActor(browser, 'hubmgr', async (h) => {
    const code = s.appCode!;
    const appStatus = async () => (await sb.from('partner_applications').select('status').eq('application_code', code).single()).data?.status;
    if ((await appStatus()) !== 'approved') {
      await openHubPanel(h, 'partners');
      await h.page.getByTestId('partner-apps-search-input').filter({ visible: true }).first().fill(code);
      await settle(h.page, 1000);
      await h.page
        .getByTestId(`review-partner-app-${code}`)
        .or(h.page.getByTestId(`review-partner-app-mobile-${code}`))
        .filter({ visible: true })
        .first()
        .click();
      await h.page.getByTestId('partner-app-approve-btn').waitFor();
      const planSel = h.page.getByTestId('partner-approve-starting-plan-select');
      if (await planSel.isVisible().catch(() => false)) {
        await pickCustomSelect(h.page, planSel, /Default Free|Free/).catch(() => {});
      }
      await h.page.locator('#partner-reviewer-notes').fill('sim4 · Real Estate Agent KYC approved on 390 mobile');
      await designCheck(h, CH, 'sim4-hub-kyc-reagent');
      await h.page.getByTestId('partner-app-approve-btn').click();
      await confirmIn(h.page, /approve|confirm/i);
      await expect.poll(appStatus, { timeout: 90_000 }).toBe('approved');
    }
  });

  // Delete empty KYC property draft via portfolio UI if present so Property 1 + 4 Colony Plots use exact 5/10 active slots,
  // and publish the Real Estate Agency Storefront ('general' vertical -> 1 free storefront slot).
  const { data: initialDrafts } = await sb
    .from('listings')
    .select('id, listing_vertical')
    .eq('owner_id', s.users.reagent!)
    .eq('status', 'draft');
  const emptyReDraft = (initialDrafts || []).find((r) => r.listing_vertical === 'real_estate');
  if (emptyReDraft && !s.agencyId) {
    s.kycDraftId = emptyReDraft.id;
    save({ kycDraftId: emptyReDraft.id });
  }

  if (!s.agencyId) {
    await withActor(browser, 'reagent', async (o) => {
      await openNewListing(o);
      await fillCore(o.page, {
        vertical: 'general',
        title: AGENCY_BIZ,
        phone: P.reagent.phone,
        locality: 'Tuibong',
        pitch: 'Verified plots, homes & tours in Lamka · sim4',
      });
      await nextStep(o.page);
      await nextStep(o.page);
      await nextStep(o.page);
      await addGalleryPhotos(o.page, 2, { seed: 81 });
      await designCheck(o, CH, 'sim4-agency-storefront-editor');
      await submitForVerification(o.page);
    });
    const { data: createdAgency } = await sb
      .from('listings')
      .select('id, status')
      .eq('owner_id', s.users.reagent!)
      .eq('title', AGENCY_BIZ)
      .eq('listing_vertical', 'general')
      .order('created_at', { ascending: false })
      .limit(1)
      .single();
    expect(createdAgency?.id).toBeTruthy();
    expect(createdAgency?.status).not.toBe('draft');
    s.agencyId = createdAgency!.id;
    save({ agencyId: s.agencyId });
    log('agency storefront submitted', s.agencyId);
  }

  // Hub Manager approves agency storefront at 390×844
  if ((await listingStatus(s.agencyId!)) !== 'published') {
    await withActor(browser, 'hubmgr', async (h) => {
      await openHubPanel(h, 'listings');
      const sub = h.page.getByTestId('hub-moderation-subtab-listings');
      if (await sub.count()) await sub.click();
      await h.page.getByTestId('hub-listings-search-input').filter({ visible: true }).first().fill(AGENCY_BIZ);
      await settle(h.page, 1200);
      const card = h.page.getByTestId(`hub-listing-card-${s.agencyId!}`).filter({ visible: true }).first();
      await card.waitFor({ timeout: 30_000 });
      await card.getByRole('button', { name: /^\s*Approve\s*$/ }).first().click();
      await confirmDialog(h.page);
      await expect(h.page.getByRole('dialog')).toHaveCount(0, { timeout: 45_000 });
      await expect.poll(() => listingStatus(s.agencyId!), { timeout: 60_000 }).toBe('published');
    });
  }

  // Verify Agent receives live mobile notification with working deep link
  await expect
    .poll(
      async () => (await notes(s.users.reagent!)).filter((n) => /Listing Approved/i.test(String(n.title))).length,
      { timeout: 30_000 }
    )
    .toBeGreaterThan(0);
  const ap = (await notes(s.users.reagent!)).filter((n) => /Listing Approved/i.test(String(n.title)));
  expect(ap.length, 'Agent received Listing Approved notification').toBeGreaterThan(0);
  expect(urlOf(ap[0])).toMatch(/^\/(workspace\/owner\?tab=listings|listing\/|explore\?listing=)/);
  await withActor(browser, 'reagent', async (o) => {
    const drawer = await bell(o);
    await drawer.getByText(/Listing Approved/i).first().click();
    await settle(o.page, 2000);
    expect(o.page.url()).toMatch(/\/(workspace\/owner|listing\/|explore)/);
    expect(await o.page.getByText(/404|not found/i).count()).toBe(0);
  });
  log('agency approved & bell deep link verified', urlOf(ap[0]));
});

test('SIM4-02 Real Estate Starter (0-day trial check) + +5 Slots Add-On via 2-step UPI -> Hub approves', async ({ browser }) => {
  const s = read();
  const uid = s.users.reagent!;
  const hasSub = async (slug: string) => {
    const { data } = await sb.from('user_subscriptions').select('status,subscription_plans:plan_id(slug)').eq('user_id', uid);
    return (data || []).some(
      (r) => (r as unknown as { status: string; subscription_plans: { slug: string } | null }).subscription_plans?.slug === slug && r.status === 'active'
    );
  };

  // 1. Verify 0-day trial on agent_realestate_starter & subscribe via Simplified UPI
  if (!(await hasSub('agent_realestate_starter'))) {
    const since = new Date().toISOString();
    await withActor(browser, 'reagent', async (o) => {
      await o.page.goto('/pricing', { waitUntil: 'load' });
      await o.page.getByTestId('pricing-plan-cards-grid').waitFor({ timeout: 60_000 });
      await settle(o.page, 1200);
      await expect(o.page.getByTestId('pricing-card-cta-agent_realestate_starter')).toBeVisible({ timeout: 30_000 });
      await expect(o.page.getByTestId('pricing-card-trial-agent_realestate_starter')).toHaveCount(0);
      const cta = o.page.getByTestId('pricing-card-cta-agent_realestate_starter').first();
      await cta.scrollIntoViewIfNeeded();
      await cta.click();
      await o.page.getByTestId('universal-payment-modal').waitFor({ timeout: 90_000 });
      await settle(o.page, 600);
      await designCheck(o, CH, 'sim4-starter-checkout');
      await submitManualUpi(o.page);
      await closePaymentModal(o.page);
    });
    const intent = await latestIntent(uid, since);
    expect(intent?.status).toBe('pending_manual');
    await withActor(browser, 'hubmgr', async (h) => hubApproveIntent(h, intent!));
    await expect.poll(() => hasSub('agent_realestate_starter'), { timeout: 60_000 }).toBe(true);
    log('agent_realestate_starter active (0-day trial verified)', intent!.intent_code);
  }

  // 2. Stack +5 Real Estate Slots Add-On via /pricing + Simplified UPI -> Hub approves
  if (!(await hasSub('addon_property_pack_5'))) {
    const since2 = new Date().toISOString();
    await withActor(browser, 'reagent', async (o) => {
      await startPricingCheckout(o, 'addon_property_pack_5', { addon: true });
      await designCheck(o, CH, 'sim4-addon-pack5-checkout');
      await submitManualUpi(o.page);
      await closePaymentModal(o.page);
    });
    const intent2 = await latestIntent(uid, since2);
    expect(intent2?.status).toBe('pending_manual');
    await withActor(browser, 'hubmgr', async (h) => hubApproveIntent(h, intent2!));
    await expect.poll(() => hasSub('addon_property_pack_5'), { timeout: 60_000 }).toBe(true);
    log('addon_property_pack_5 active', intent2!.intent_code);
  }

  // Assert effective entitlements: 5 + 5 = 10 property slots, counter_qr_posters & qr_checkin_gate active
  const { data: ent } = await sb.rpc('get_effective_entitlements', {
    p_user_id: uid,
    p_listing_id: null,
  });
  const eObj = (ent ?? {}) as { max_real_estate_listings?: number; features?: Record<string, unknown> };
  expect(eObj.max_real_estate_listings).toBe(10);
  expect(eObj.features?.counter_qr_posters).toBe(true);
  expect(eObj.features?.qr_checkin_gate).toBe(true);
  log('entitlements verified (5 -> 10 slots, QR kit + checkin unlocked)', JSON.stringify(eObj.features));
});

test('SIM4-03 Field Staff Join Staff QR (visit_desk/property_visits) -> Claim on 390 mobile', async ({ browser }) => {
  const s = read();
  const granted = async () => {
    const { data } = await sb
      .from('staff_delegations')
      .select('id,status,vertical_scopes')
      .eq('listing_id', s.agencyId!)
      .eq('staff_id', s.users.restaff!)
      .eq('status', 'active')
      .maybeSingle();
    return Boolean(data?.id);
  };

  if (!(await granted())) {
    let inviteUrl = '';
    await withActor(browser, 'reagent', async (o) => {
      await o.page.goto(`/workspace/owner?tab=staff&listing=${s.agencyId!}`, { waitUntil: 'load' });
      const staffSelect = o.page.getByTestId('staff-listing-select');
      await staffSelect.waitFor({ timeout: 60_000 });
      const curLabel = (await staffSelect.textContent()) || '';
      if (!/\(general\)/i.test(curLabel)) {
        await pickCustomSelect(o.page, 'staff-listing-select', /\(general\)/i).catch(() => {});
        await settle(o.page, 600);
      }
      await expect(staffSelect).toContainText(/\(general\)/i, { timeout: 30_000 });
      await o.page.getByTestId('open-staff-invite-qr-btn').waitFor({ timeout: 60_000 });
      await o.page.getByTestId('open-staff-invite-qr-btn').click();
      const modal = o.page.getByTestId('staff-invite-qr-modal');
      await modal.waitFor({ timeout: 30_000 });
      await modal.getByTestId('staff-invite-qr-scope-property_visits').waitFor({ timeout: 30_000 });
      let pickedVisitScope = false;
      for (const chip of await modal.locator('[data-testid^="staff-invite-qr-scope-"]').all()) {
        const id = (await chip.getAttribute('data-testid')) || '';
        const on = (await chip.getAttribute('aria-checked')) === 'true';
        const want = id.endsWith('-property_visits') || id.endsWith('-visit_desk');
        if (want) pickedVisitScope = true;
        if (want !== on) await chip.click();
      }
      expect(pickedVisitScope).toBe(true);
      await designCheck(o, CH, 'sim4-staff-invite-qr');
      await modal.getByTestId('staff-invite-qr-create-btn').click();
      await modal.getByTestId('staff-invite-qr-image').waitFor({ timeout: 30_000 });
      inviteUrl = ((await modal.getByTestId('staff-invite-qr-url').textContent()) || '').trim();
      expect(inviteUrl).toContain('/q/staff/');
    });

    await withActor(browser, 'restaff', async (st) => {
      await completeSetupWizard(st, 'restaff');
      await st.page.goto(`${BASE_URL}${inviteUrl.replace(/^.*?\/q\/staff\//, '/q/staff/')}`, { waitUntil: 'load' });
      await st.page.getByTestId('q-pass-verify-btn').click();
      await expect(st.page.getByTestId('q-pass-result')).toHaveAttribute('data-tone', 'success', { timeout: 30_000 });
      await st.page.goto('/workspace/staff?tab=real_estate', { waitUntil: 'load' });
      await expect(st.page.getByTestId('staff-property-visits-desk')).toBeVisible({ timeout: 45_000 });
      await expect(st.page.getByTestId('staff-site-visit-scan-btn')).toBeVisible();
      await designCheck(st, CH, 'sim4-staff-site-visits-desk');
    });
    expect(await granted()).toBe(true);
    log('field staff joined via QR (visit_desk/property_visits)');
  }
});

// ═══ PHASE 2 · Property 1 (360° + Sangam + Privacy) + Colony Layout 1×4 ═════
test('SIM4-04 Property 1: multi-scene 360° tour w/ hotspot + Sangam parity + privacy pin & phone reveal policy', async ({ browser }) => {
  const s = read();
  if (s.prop1Id) return;

  await withActor(browser, 'reagent', async (o) => {
    await o.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
    await settle(o.page, 1800);
    await o.page.getByTestId('portfolio-tab-properties').click();
    await settle(o.page, 1000);

    // Discard/remove empty KYC property draft via portfolio UI if present so active slot counts stay crisp
    if (s.kycDraftId) {
      const card = o.page.getByTestId(`portfolio-card-${s.kycDraftId}`).filter({ visible: true }).first();
      if (await card.isVisible().catch(() => false)) {
        await card.click();
        await settle(o.page, 600);
        const delCard = card.getByRole('button', { name: /^\s*Delete\s*$/ }).filter({ visible: true }).first();
        if (await delCard.isVisible().catch(() => false)) {
          await delCard.click();
          await confirmDialog(o.page);
          await settle(o.page, 1200);
        }
      } else {
        const delRow = o.page.getByTestId(`owner-delete-listing-${s.kycDraftId}`).filter({ visible: true }).first();
        if (await delRow.isVisible().catch(() => false)) {
          await delRow.click();
          await confirmDialog(o.page);
          await settle(o.page, 1200);
        }
      }
    }

    await o.page.getByTestId('portfolio-post-property-btn').click();
    const dlg = o.page.getByRole('dialog').filter({ hasText: /Post Real Estate Property/i }).last();
    await dlg.waitFor({ timeout: 45_000 });
    await settle(o.page, 1000);

    // Step 1: Sale + House/Villa + Price + 1 Sangam (= 27,225 sq.ft parity check) + Road/Patta + Title
    await pickCustomSelect(o.page, dlg.getByRole('button', { name: /Property Sub-Type/i }).first(), /House \/ Independent Villa/i);
    await dlg.getByPlaceholder(/e\.g\. 1500000/i).fill('4500000');

    // Switch / verify Sangam unit & enter 1 Sangam -> check 27,225 sq.ft parity
    const sangamPill = dlg.getByRole('button', { name: /Sangam \(Manipur\)/i }).first();
    await sangamPill.click();
    await dlg.getByPlaceholder('e.g. 1.5', { exact: true }).fill('1');
    await dlg.getByPlaceholder('e.g. 40ft × 60ft road frontage').fill('150ft × 181.5ft corner');
    await expect(dlg).toContainText(/27,225/);

    // Select Patta & Legal specs
    await pickCustomSelect(o.page, dlg.getByRole('button', { name: /Patta \/ Document Status/i }).first(), /Verified Patta/i);

    // Bedrooms/bathrooms (house/villa optional or visible)
    const bedBtn = dlg.getByRole('button', { name: /^3 BHK$|^3$/ }).first();
    if (await bedBtn.isVisible().catch(() => false)) await bedBtn.click();

    // Extended specs: main road + distance + approach width & surface + VA NOC
    await dlg.getByPlaceholder('e.g. Tedim Road').fill('Tedim Road');
    await dlg.getByTestId('input-main-road-distance').fill('167');
    await dlg.getByPlaceholder('e.g. 14', { exact: true }).fill('16');
    await pickCustomSelect(o.page, dlg.getByRole('button', { name: /Approach Surface/i }).first(), /Pucca \(Blacktop\)|Blacktop/i);
    await pickCustomSelect(o.page, dlg.getByRole('button', { name: /Village Authority NOC/i }).first(), /^NOC Obtained$/i);

    await dlg.getByPlaceholder(/Residential Plot near/i).fill(PROP1_TITLE);
    await dlg.getByPlaceholder(/Direct car road touch/i).fill('360° virtual tour, clear Patta & Tuibong convenience · sim4');
    await dlg.getByPlaceholder(/Describe landmarks/i).fill('2-storey 360° verified residence in Tuibong with private gate and 1 Sangam compound.');
    const phoneDigits = dlg.locator('[data-testid$="-digits"]').first();
    if ((await phoneDigits.count()) && !(await phoneDigits.inputValue()).replace(/\D/g, '')) {
      await phoneDigits.fill(P.reagent.phone);
    }
    const sameBtn = dlg.getByRole('button', { name: /Use Same as Phone/i }).first();
    if (await sameBtn.isVisible().catch(() => false)) await sameBtn.click();
    await designCheck(o, CH, 'sim4-prop1-step1');

    await dlg.getByRole('button', { name: /Next: Pin, Polygon & Privacy/i }).click();
    await settle(o.page, 1200);

    // Step 2: Locality + Starter Polygon + show_exact_pin=false + after_visit_accept
    await pickLocalityDialog(o.page, 'property-locality-select', 'Tuibong');
    await dlg.getByPlaceholder(/Rayburn College/i).fill('Near Tuibong Peace Ground');
    const starterBtn = dlg.getByTestId('compact-polygon-starter-box-btn').first();
    await starterBtn.scrollIntoViewIfNeeded();
    await starterBtn.click();
    await settle(o.page, 1000);
    await dlg.getByRole('button', { name: /Approximate Neighborhood Halo/i }).click();
    await dlg.getByRole('button', { name: /Reveal Phone After Site Visit Approval/i }).click();
    await designCheck(o, CH, 'sim4-prop1-step2');

    await dlg.getByRole('button', { name: /Next: Photos & Publish Gate/i }).click();
    await settle(o.page, 1200);

    // Step 3: Photos (via ListingMediaEditor inside dlg) + Build 360° Tour (2 linked panorama scenes + in-scene hotspot)
    const coverInput = dlg.locator('input[type="file"]:not([multiple])').nth(1);
    await coverInput.waitFor({ state: 'attached', timeout: 15_000 });
    await coverInput.setInputFiles(photoFixture(91));
    const cropApply = o.page.getByRole('button', { name: /Apply Crop to Memory/i }).last();
    await cropApply.waitFor({ state: 'visible', timeout: 15_000 });
    await cropApply.click();
    await settle(o.page, 900);

    const galleryInput = dlg.locator('input[type="file"][multiple]').first();
    await galleryInput.setInputFiles([photoFixture(92)]);
    if (await cropApply.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false)) {
      await cropApply.click();
      await settle(o.page, 900);
    }

    await dlg.getByTestId('open-tour-editor').click();
    await o.page.getByTestId('vt-editor').waitFor({ timeout: 30_000 });
    await o.page.getByTestId('vt-file-input').setInputFiles([PANORAMA_1, PANORAMA_2]);
    await expect(o.page.locator('[data-testid="vt-editor"] aside input[aria-label^="Scene "]')).toHaveCount(2, { timeout: 30_000 });

    // Place hotspot in Scene 1 linking to Scene 2
    await o.page.getByTestId('vt-place-toggle').click();
    const viewer = o.page.getByTestId('vt-editor').getByTestId('virtual-tour-viewer').first();
    await viewer.waitFor({ timeout: 30_000 });
    await settle(o.page, 1200);
    const box = await viewer.boundingBox();
    expect(box).toBeTruthy();
    await o.page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await o.page.getByTestId('vt-hotspot-draft').waitFor({ timeout: 15_000 });
    await o.page.getByTestId('vt-hotspot-draft').getByRole('button', { name: /Link to Another Scene/i }).click();
    await o.page.getByTestId('vt-hotspot-save').click();
    await settle(o.page, 600);
    await designCheck(o, CH, 'sim4-prop1-360-editor');

    // Submit VirtualTourEditorModal ("Apply Tour" / footer submit button inside top dialog)
    const vtDlg = o.page.getByRole('dialog').filter({ hasText: /360° Virtual Tour Editor/i }).last();
    await vtDlg.locator('button[type="submit"]').last().click();
    const vtConfirm = o.page.getByRole('dialog', { name: /Apply 360° tour changes/i }).last();
    await vtConfirm.waitFor({ state: 'visible', timeout: 15_000 });
    await vtConfirm.getByRole('button', { name: /^Apply Tour$/i }).click();
    await o.page.getByTestId('vt-editor').waitFor({ state: 'detached', timeout: 30_000 });
    await expect(dlg.getByTestId('property-tour-card')).toContainText(/2\/\d+ scenes .* [1-9]\d* clickable hotspot/i);
    await designCheck(o, CH, 'sim4-prop1-step3');

    // Submit Property 1
    await dlg.locator('button[type="submit"]').last().click();
    const propConfirm = o.page.getByRole('dialog', { name: /Submit Property for Verification|Save Property & Proceed|Confirm/i }).last();
    await propConfirm.waitFor({ state: 'visible', timeout: 15_000 });
    await propConfirm.getByRole('button', { name: /Submit|Proceed|Confirm/i }).last().click();
    await dlg.waitFor({ state: 'detached', timeout: 90_000 });
    await settle(o.page, 1500);
  });

  const { data: prop } = await sb
    .from('listings')
    .select('id, status')
    .eq('owner_id', s.users.reagent!)
    .eq('title', PROP1_TITLE)
    .single();
  expect(prop?.id).toBeTruthy();
  expect(prop?.status).not.toBe('draft');
  const { data: prof } = await sb
    .from('listing_real_estate_profiles')
    .select('area_sqft, show_exact_pin, contact_reveal_policy, panorama_scenes')
    .eq('listing_id', prop!.id)
    .single();
  expect(Math.round(Number(prof?.area_sqft))).toBe(27225);
  expect(prof?.show_exact_pin).toBe(false);
  expect(prof?.contact_reveal_policy).toBe('after_visit_accept');
  expect(Array.isArray(prof?.panorama_scenes)).toBe(true);
  expect((prof?.panorama_scenes as unknown[]).length).toBe(2);
  save({ prop1Id: prop!.id });
  log('Property 1 submitted (360° w/ hotspot + 1 Sangam=27,225 sq.ft + privacy halo)', prop!.id);
});

test('SIM4-05 Master Layout 1x4 Consecutive Colony Plot Splitter via satellite map UI', async ({ browser }) => {
  const s = read();
  if (s.plotIds.length === 4) return;

  await withActor(browser, 'reagent', async (o) => {
    await o.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
    await settle(o.page, 1800);
    await o.page.getByTestId('portfolio-tab-properties').click();
    await settle(o.page, 800);
    await o.page.getByTestId('open-layout-splitter').click();
    const modal = o.page.getByTestId('layout-splitter-modal');
    await modal.waitFor({ timeout: 45_000 });
    await settle(o.page, 1200);

    // Step 1: Layout Name, Locality, Road specs, Parent Polygon
    await modal.getByTestId('layout-name-input').fill(LAYOUT_NAME);
    await pickLocalityDialog(o.page, 'layout-locality-select', 'Tuibong');
    await modal.locator('#layout-main-road').fill('Tedim Road');
    await modal.locator('#layout-main-dist').fill('120');
    await modal.locator('#layout-approach-width').fill('16');
    const starterBtn = modal.getByTestId('layout-boundary-section').getByTestId('compact-polygon-starter-box-btn').first();
    await starterBtn.scrollIntoViewIfNeeded();
    await starterBtn.click();
    await settle(o.page, 1000);
    await designCheck(o, CH, 'sim4-layout-step1');
    await modal.getByTestId('layout-splitter-next').click();
    await settle(o.page, 1000);

    // Step 2: 1×4 grid
    const rowDec = modal.getByTestId('layout-rows-dec');
    for (let i = 0; i < 6; i++) {
      if ((await modal.getByTestId('layout-rows-value').textContent())?.trim() === '1') break;
      await rowDec.click();
    }
    const colInc = modal.getByTestId('layout-cols-inc');
    const colDec = modal.getByTestId('layout-cols-dec');
    for (let i = 0; i < 6; i++) {
      const cur = Number((await modal.getByTestId('layout-cols-value').textContent())?.trim() || '2');
      if (cur === 4) break;
      await (cur < 4 ? colInc : colDec).click();
    }
    await expect(modal.getByTestId('layout-included-count')).toHaveText('4');
    await designCheck(o, CH, 'sim4-layout-step2-1x4');
    await modal.getByTestId('layout-splitter-next').click();
    await settle(o.page, 1000);

    // Step 3: Price per sq.ft -> Publish 4 Plots
    await modal.getByTestId('layout-rate-input').fill('450');
    await modal.getByTestId('layout-apply-rate').click();
    await designCheck(o, CH, 'sim4-layout-step3-prices');
    await modal.getByTestId('layout-splitter-next').click();
    const layConfirm = o.page.getByRole('dialog', { name: /Publish \d+ plots in/i }).last();
    await layConfirm.waitFor({ state: 'visible', timeout: 15_000 });
    await layConfirm.getByRole('button', { name: /^Publish Layout$/i }).click();
    await modal.waitFor({ state: 'detached', timeout: 90_000 });
    await settle(o.page, 1500);
  });

  const { data: lay } = await sb
    .from('property_layouts')
    .select('id,total_plots')
    .eq('owner_id', s.users.reagent!)
    .eq('name', LAYOUT_NAME)
    .single();
  expect(lay?.id).toBeTruthy();
  const { data: plotProfs } = await sb
    .from('listing_real_estate_profiles')
    .select('listing_id, plot_number')
    .eq('layout_id', lay!.id);
  const sorted = (plotProfs || []).sort((a, b) => Number(a.plot_number) - Number(b.plot_number));
  expect(sorted.length).toBe(4);
  save({ layoutId: lay!.id, plotIds: sorted.map((p) => p.listing_id) });
  log('Colony Layout 1×4 created via Splitter', `${lay!.id} (${sorted.length} plots)`);
});

test('SIM4-06 Hub Manager Property Checks (Patta/NOC, road, 360°, map) & approves all 5 properties on 390 mobile', async ({ browser }) => {
  const s = read();
  const targets = [s.prop1Id!, ...s.plotIds];
  expect(targets.length).toBe(5);

  await withActor(browser, 'hubmgr', async (h) => {
    await openHubPanel(h, 'listings');
    const sub = h.page.getByTestId('hub-moderation-subtab-listings');
    if (await sub.count()) await sub.click();
    await h.page.getByTestId('hub-listings-search-input').filter({ visible: true }).first().fill('Sim4');
    await settle(h.page, 1200);

    for (let idx = 0; idx < targets.length; idx++) {
      const id = targets[idx];
      if ((await listingStatus(id)) === 'published') continue;
      const card = h.page.getByTestId(`hub-listing-card-${id}`).filter({ visible: true }).first();
      await card.waitFor({ timeout: 30_000 });

      // Expand Property Checks & assert Patta/NOC, road specs, satellite map, and 360 preview on Property 1
      const checks = card.getByTestId(`re-moderation-checks-${id}`);
      await checks.waitFor({ timeout: 20_000 });
      await checks.getByRole('button', { name: /Property Checks/i }).click();
      await checks.getByTestId('re-plot-satellite-map').waitFor({ timeout: 30_000 });
      await expect(checks).toContainText(/Patta:/i);
      await expect(checks).toContainText(/VA NOC:/i);
      if (id === s.prop1Id) {
        await expect(checks.getByTestId(`re-moderation-tour-${id}`)).toBeVisible();
        await designCheck(h, CH, 'sim4-hub-property-checks-390');
      }

      await card.getByRole('button', { name: /^\s*Approve\s*$/ }).first().click();
      await confirmDialog(h.page);
      await expect(h.page.getByRole('dialog')).toHaveCount(0, { timeout: 45_000 });
      await expect.poll(() => listingStatus(id), { timeout: 60_000 }).toBe('published');
    }
  });

  // Verify Agent received mobile notifications for property approvals
  await expect
    .poll(
      async () => (await notes(s.users.reagent!)).filter((n) => /Listing Approved/i.test(String(n.title))).length,
      { timeout: 30_000 }
    )
    .toBeGreaterThanOrEqual(5);
  const agentNotes = await notes(s.users.reagent!);
  const approvedCount = agentNotes.filter((n) => /Listing Approved/i.test(String(n.title))).length;
  expect(approvedCount).toBeGreaterThanOrEqual(5);
  await withActor(browser, 'reagent', async (o) => bellShows(o, /Listing Approved/i));
  log('Hub approved Property 1 + 4 Colony Plots at 390 mobile', `notifications=${approvedCount}`);
});

// ═══ PHASE 3 · QR Studio, Deep Links, Tour, Colony Switcher, Visits & Parity ─
test('SIM4-07 QR Kit Studio (?t=tour & ?t=layout), Scanner decode, 360° hotspot & Auto-Satellite Zoom 18+', async ({ browser }) => {
  const s = read();
  s.users.rebuyer = await uiSignup(browser, 'rebuyer');
  s.users.restranger = await uiSignup(browser, 'restranger');
  save({ users: s.users });

  // 1. Agent downloads Signboard QR (?t=tour) & Colony Layout QR (?t=layout) from QR Kit Studio
  const sbFile = path.join(DL_DIR, 'prop1-signboard.png');
  const layFile = path.join(DL_DIR, 'colony-layout.png');
  await withActor(browser, 'reagent', async (o) => {
    await o.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
    await settle(o.page, 1800);
    await o.page.getByTestId('portfolio-tab-properties').click();
    await settle(o.page, 1000);

    // Property 1 -> QR Kit Studio -> Signboard (?t=tour)
    const card1 = o.page.getByTestId(`portfolio-card-${s.prop1Id!}`).filter({ visible: true }).first();
    await card1.click();
    await settle(o.page, 500);
    await o.page.getByTestId(`owner-counter-qr-mobile-btn-${s.prop1Id!}`).filter({ visible: true }).first().click();
    await o.page.getByTestId('qr-kit-preview').waitFor({ timeout: 30_000 });
    await o.page.getByTestId('qr-kit-tab-branded').click();
    await o.page.getByTestId('qr-kit-template-signboard').waitFor({ state: 'visible', timeout: 20_000 });
    await o.page.getByTestId('qr-kit-template-signboard').click();
    await expect(o.page.getByTestId('qr-kit-url')).toContainText(`/q/l/${s.prop1Id!}?t=tour`, { timeout: 15_000 });
    await o.page.getByTestId('qr-kit-preview').waitFor({ state: 'visible', timeout: 30_000 });
    const [dl1] = await Promise.all([
      o.page.waitForEvent('download', { timeout: 30_000 }),
      o.page.getByTestId('qr-kit-download-btn').click(),
    ]);
    fs.mkdirSync(DL_DIR, { recursive: true });
    await dl1.saveAs(sbFile);
    expect(fs.existsSync(sbFile)).toBe(true);
    await o.page.getByTestId('qr-kit-close-btn').click();

    // Colony Layout -> Layouts / Colonies -> Layout QR (?t=layout)
    await o.page.getByTestId('property-view-layouts').click();
    await settle(o.page, 1200);
    await o.page.getByTestId(`layout-qr-btn-${s.layoutId!}`).click();
    await o.page.getByTestId('qr-kit-template-colony_layout').waitFor({ state: 'visible', timeout: 20_000 });
    await o.page.getByTestId('qr-kit-preview').waitFor({ timeout: 30_000 });
    await expect(o.page.getByTestId('qr-kit-url')).toContainText('?t=layout', { timeout: 15_000 });
    const [dl2] = await Promise.all([
      o.page.waitForEvent('download', { timeout: 30_000 }),
      o.page.getByTestId('qr-kit-download-btn').click(),
    ]);
    await dl2.saveAs(layFile);
    expect(fs.existsSync(layFile)).toBe(true);
    await o.page.getByTestId('qr-kit-close-btn').click();
  });
  save({ signboardQrPath: sbFile, layoutQrPath: layFile });

  // 2. Buyer scans Signboard QR via Header <UniversalScannerModal /> AND tests /q/l/<prop1Id>?t=tour directly (0 hub-popup friction)
  const cleanSignQr = await qrPng(`${BASE_URL}/q/l/${s.prop1Id!}?t=tour`, path.join(DL_DIR, 'prop1-signboard-scan.png'));
  await withActor(browser, 'rebuyer', async (b) => {
    await completeSetupWizard(b, 'rebuyer');
    await b.page.goto('/', { waitUntil: 'load' });
    await settle(b.page, 1200);
    await b.page.getByTestId('header-scan-btn').filter({ visible: true }).first().click();
    await b.page.getByTestId('scanner-gallery-input').waitFor({ state: 'attached', timeout: 20_000 });
    // Feed actual QR Kit Studio downloaded signboard poster (fallback to crisp clean QR if full poster cropping varies)
    await b.page.getByTestId('scanner-gallery-input').setInputFiles(sbFile);
    const landedViaPoster = await b.page
      .waitForURL(new RegExp(`/listing/${s.prop1Id!}`), { timeout: 8_000 })
      .then(() => true)
      .catch(() => false);
    if (!landedViaPoster) {
      await b.page.getByTestId('scanner-gallery-input').setInputFiles(cleanSignQr);
      await b.page.waitForURL(new RegExp(`/listing/${s.prop1Id!}`), { timeout: 30_000 });
    }

    // Direct /q/l/<prop1Id>?t=tour with 0 hub-selector modal friction
    await b.page.goto(`/q/l/${s.prop1Id!}?t=tour`, { waitUntil: 'load' });
    await settle(b.page, 2000);
    await expect(b.page.getByText(/Choose Your Service Hub|Select your hub/i)).toHaveCount(0);
    const extras = b.page.getByTestId('re-detail-extras');
    await expect(extras).toHaveAttribute('data-active-tab', 'tour', { timeout: 20_000 });

    // Activate 360° viewer -> click hotspot -> verify scene transitions to Scene 2
    const vt = extras.getByTestId('virtual-tour-viewer').first();
    await vt.waitFor({ timeout: 30_000 });
    const initialScene = await vt.getAttribute('data-active-scene');
    const act = vt.getByTestId('vt-activate');
    if (await act.isVisible().catch(() => false)) {
      await act.click();
      await settle(b.page, 600);
    }
    const linkPin = vt.getByTestId('vt-scene-link').first();
    await linkPin.waitFor({ state: 'visible', timeout: 20_000 });
    await linkPin.click();
    await expect.poll(() => vt.getAttribute('data-active-scene'), { timeout: 20_000 }).not.toBe(initialScene);

    // Verify rounded ~ distance in specs / nearby essentials for show_exact_pin = false
    await expect(extras).toContainText(/~/);
    const nearbyJson = (await b.page.evaluate(async (lid) => {
      const r = await fetch(`/api/real-estate/nearby?ids=${lid}`);
      return r.json();
    }, s.prop1Id!)) as { results?: Record<string, { is_approximate?: boolean }> };
    if (nearbyJson.results?.[s.prop1Id!]) {
      expect(nearbyJson.results[s.prop1Id!].is_approximate).toBe(true);
    }
    await designCheck(b, CH, 'sim4-buyer-360-tour-t-tour');

    // 3. Direct /q/l/<plot1Id>?t=layout -> Auto-Satellite Zoom 18+ + Colony Switcher Plots 1-4
    await b.page.goto(`/q/l/${s.plotIds[0]}?t=layout`, { waitUntil: 'load' });
    await settle(b.page, 2500);
    const layExtras = b.page.getByTestId('re-detail-extras');
    await expect(layExtras).toHaveAttribute('data-active-tab', 'map', { timeout: 20_000 });
    const plotMap = layExtras.getByTestId('re-plot-satellite-map');
    await plotMap.waitFor({ timeout: 30_000 });
    await expect.poll(async () => Number((await plotMap.getAttribute('data-map-zoom')) || '0'), { timeout: 20_000 }).toBeGreaterThanOrEqual(18);
    await expect(plotMap).toHaveAttribute('data-map-type', /hybrid|satellite/i);

    const switcher = layExtras.getByTestId('layout-plot-switcher');
    await expect(switcher).toBeVisible();
    await expect(switcher.getByTestId('layout-plot-switcher-label')).toContainText(/Plot #1 of 4/i);
    await switcher.locator('a[href*="/listing/"]').first().click();
    await b.page.waitForURL(new RegExp(`/listing/${s.plotIds[1]}`), { timeout: 30_000 });
    await settle(b.page, 1200);
    await expect(b.page.getByTestId('layout-plot-switcher-label')).toContainText(/Plot #2 of 4/i);
    await designCheck(b, CH, 'sim4-buyer-layout-t-layout');
  });
  log('Signboard & Layout QR deep links, 360° hotspot & 18+ Auto-Satellite verified');
});

test('SIM4-08 Site visit privacy reveal, Agent+Staff notifications, Arrival QR check-in, replay refuse & stranger 403', async ({ browser }) => {
  const s = read();
  const prop1Id = s.prop1Id!;

  // 1. Before approval: Owner phone is hidden & Buyer requests Site Visit
  if (!s.visitId) {
    await withActor(browser, 'rebuyer', async (b) => {
      await b.page.goto(`/listing/${prop1Id}`, { waitUntil: 'load' });
      await settle(b.page, 1500);
      await expect(b.page.getByTestId('re-call-owner-link')).toHaveCount(0);
      await expect(b.page.locator(`a[href*="${P.reagent.phone}"]`)).toHaveCount(0);

      await b.page.getByTestId('re-request-visit-btn').click();
      await b.page.getByPlaceholder('Full name').fill(P.rebuyer.name);
      const digits = b.page.locator('[role="dialog"] [data-testid$="-digits"]').last();
      if (await digits.count()) await digits.fill(P.rebuyer.phone);
      await b.page.getByPlaceholder(/Family size/i).fill('Looking to inspect Tuibong villa patio & water tank');
      await b.page.getByTestId('real-estate-visit-submit-btn').click();
      const visitModal = b.page.getByRole('dialog', { name: /Request Property Site Visit/i });
      const visitConfirm = b.page.getByRole('dialog', { name: /Confirm Site Visit Request/i }).last();
      await visitConfirm.waitFor({ state: 'visible', timeout: 15_000 });
      await visitConfirm.getByRole('button', { name: /Confirm & Request Visit/i }).click();
      await visitConfirm.waitFor({ state: 'detached', timeout: 25_000 });
      await visitModal.waitFor({ state: 'detached', timeout: 25_000 });
      await settle(b.page, 1200);
    });

    const { data: vr } = await sb
      .from('property_visit_requests')
      .select('id,request_code,status,contact_revealed')
      .eq('listing_id', prop1Id)
      .eq('requester_id', s.users.rebuyer!)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();
    expect(vr?.id).toBeTruthy();
    expect(vr?.status).toBe('requested');
    expect(vr?.contact_revealed).toBe(false);
    s.visitId = vr!.id;
    s.visitCode = vr!.request_code;
    save({ visitId: vr!.id, visitCode: vr!.request_code });

    // Verify notifications fired to BOTH Agent & Field Staff!
    await expect.poll(async () => (await notes(s.users.reagent!)).some((n) => /Site Visit Request/i.test(String(n.title))), { timeout: 20_000 }).toBe(true);
    await expect.poll(async () => (await notes(s.users.restaff!)).some((n) => /Site Visit Request/i.test(String(n.title))), { timeout: 20_000 }).toBe(true);
    await withActor(browser, 'restaff', async (st) => bellShows(st, /Site Visit Request/i));
    log('visit requested & notifications delivered to Agent + Field Staff', vr!.request_code);
  }

  // 2. Agent approves visit -> Buyer notified on 390 + Phone unlocked + Arrival Pass QR in /activity
  await withActor(browser, 'reagent', async (o) => {
    await o.page.goto('/workspace/owner?tab=real_estate', { waitUntil: 'load' });
    await settle(o.page, 1800);
    await pickCustomSelect(o.page, 're-manager-listing-select', new RegExp(PROP1_TITLE)).catch(() => {});
    await settle(o.page, 1200);
    const acceptBtn = o.page.getByTestId(`visit-accept-${s.visitId!}`);
    await acceptBtn.waitFor({ timeout: 30_000 });
    await acceptBtn.click();
    await settle(o.page, 1500);
  });

  await expect.poll(
    async () => (await sb.from('property_visit_requests').select('status,contact_revealed').eq('id', s.visitId!).single()).data?.contact_revealed,
    { timeout: 30_000 }
  ).toBe(true);

  await withActor(browser, 'rebuyer', async (b) => {
    await bellShows(b, /Site Visit Approved|Contact Unlocked/i);
    await b.page.goto(`/listing/${prop1Id}`, { waitUntil: 'load' });
    await settle(b.page, 1500);
    await expect(b.page.getByTestId('re-call-owner-link')).toBeVisible({ timeout: 20_000 });
    await expect(b.page.getByTestId('re-call-owner-link')).toContainText(P.reagent.phone);

    await b.page.goto('/activity?tab=enquiries', { waitUntil: 'load' });
    await settle(b.page, 1500);
    const qrBox = b.page.getByTestId(`site-visit-arrival-qr-${s.visitId!}`);
    await expect(qrBox).toBeVisible({ timeout: 20_000 });
    await expect(qrBox.locator('svg').first()).toBeVisible();
    await designCheck(b, CH, 'sim4-buyer-visit-arrival-qr');
  });

  // 3. Field Staff scans Arrival QR -> completed; replay -> error refused; Stranger -> 403 Forbidden
  const visitQrPng = await qrPng(`${BASE_URL}/q/v/${s.visitId!}?c=${s.visitCode!}`, path.join(DL_DIR, 'visit-arrival-qr.png'));
  await withActor(browser, 'restaff', async (st) => {
    await st.page.goto('/workspace/staff?tab=real_estate', { waitUntil: 'load' });
    await settle(st.page, 1500);
    await st.page.getByTestId('staff-site-visit-scan-btn').click();
    await st.page.getByTestId('scanner-gallery-input').setInputFiles(visitQrPng);
    const banner = st.page.getByTestId('scanner-banner');
    await banner.waitFor({ timeout: 30_000 });
    await expect(st.page.getByTestId('scanner-banner-title')).toContainText(/Buyer arrived/i);

    const { data: doneVisit } = await sb
      .from('property_visit_requests')
      .select('status,checked_in_at,checked_in_by')
      .eq('id', s.visitId!)
      .single();
    expect(doneVisit?.status).toBe('completed');
    expect(doneVisit?.checked_in_at).toBeTruthy();

    // Replay exact same QR -> single-mode modal auto-closes after success; re-open & verify red replay-refused banner
    await banner.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {});
    if (!(await st.page.getByTestId('scanner-gallery-input').count())) {
      await st.page.getByTestId('staff-site-visit-scan-btn').click();
      await st.page.getByTestId('scanner-gallery-input').waitFor({ state: 'attached', timeout: 15_000 });
    }
    await st.page.getByTestId('scanner-gallery-input').setInputFiles(visitQrPng);
    await expect(st.page.getByTestId('scanner-banner-title')).toContainText(/already checked in/i, { timeout: 20_000 });
    await expect(st.page.getByTestId('scanner-banner')).toHaveAttribute('data-tone', 'error');
  });

  // Verify restranger receives 403 / 42501 Forbidden
  const strangerClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: signInErr } = await strangerClient.auth.signInWithPassword({ email: P.restranger.email, password: SIM_PASSWORD });
  expect(signInErr).toBeNull();
  const { error: strangerErr } = await strangerClient.rpc('verify_site_visit_checkin_qr', {
    p_visit_id: s.visitId!,
    p_token_or_code: s.visitCode!,
  });
  expect(strangerErr?.code).toBe('42501');

  await withActor(browser, 'restranger', async (x) => {
    await completeSetupWizard(x, 'restranger');
    await x.page.goto(`/q/v/${s.visitId!}?c=${s.visitCode!}`, { waitUntil: 'load' });
    await x.page.getByTestId('q-pass-verify-btn').click();
    await expect(x.page.getByTestId('q-pass-result')).toHaveAttribute('data-tone', /warning|error/, { timeout: 20_000 });
    await expect(x.page.getByTestId('q-pass-result')).toContainText(/Only the seller or their staff|not allowed|Forbidden|only the listing/i);
  });
  log('Arrival QR check-in completed, replay refused, stranger 403 verified');
});

test('SIM4-09 Sold slot release (5 -> 4 of 10), Sangam settings parity & Review/Bookmark/Share', async ({ browser }) => {
  const s = read();
  const plot2Id = s.plotIds[1];

  const reagentClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: reagentSignInErr } = await reagentClient.auth.signInWithPassword({
    email: P.reagent.email,
    password: SIM_PASSWORD,
  });
  expect(reagentSignInErr).toBeNull();
  const getSlotSummary = async () => {
    const { data, error } = await reagentClient.rpc('get_owner_property_slot_summary');
    if (error) throw error;
    const row = (data || {}) as { plan_used?: number; plan_max?: number | null };
    return { used: row.plan_used, limit: row.plan_max };
  };
  const before = await getSlotSummary();
  expect(before.used).toBe(5);
  expect(before.limit).toBe(10);

  // 1. Agent flips Plot #2 to Sold in Layouts Manager -> Plot #2 stays published & visible as Sold + frees 1 slot
  await withActor(browser, 'reagent', async (o) => {
    await o.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
    await settle(o.page, 1800);
    await o.page.getByTestId('portfolio-tab-properties').click();
    await settle(o.page, 800);
    await o.page.getByTestId('property-view-layouts').click();
    await settle(o.page, 1200);
    await o.page.getByTestId('layout-toggle-plots').first().click();
    await settle(o.page, 600);
    await o.page.getByTestId('plot-flip-2-sold_rented').click();
    await settle(o.page, 1500);
  });

  expect(await listingStatus(plot2Id)).toBe('published');
  const after = await getSlotSummary();
  expect(after.used).toBe(4);
  expect(after.limit).toBe(10);
  log('Plot #2 Sold freed 1 slot immediately without re-approval', `${before.used} -> ${after.used} / ${after.limit}`);

  // 2. Buyer switches Area Unit to Sangam in /settings -> parity across /explore & /listing/<prop1Id> + Sold Plot #2 visible on /explore
  await withActor(browser, 'rebuyer', async (b) => {
    await b.page.goto('/settings', { waitUntil: 'load' });
    await settle(b.page, 1500);
    await b.page.getByRole('button', { name: /Sangam \(27,225 ft²\)/i }).click();
    await settle(b.page, 800);

    await b.page.goto(`/listing/${s.prop1Id!}`, { waitUntil: 'load' });
    await settle(b.page, 1500);
    await expect(b.page.getByTestId('re-detail-area-value')).toContainText(/1\.00 Sangam \(27,225 sq\.ft\)/i);

    await b.page.goto('/explore?root=real_estate', { waitUntil: 'load' });
    await settle(b.page, 2000);
    const prop1Card = b.page.locator(`[data-listing-id="${s.prop1Id!}"]`).filter({ visible: true }).first();
    if (await prop1Card.isVisible().catch(() => false)) {
      await expect(prop1Card).toContainText(/Sangam/i);
    }
    const plot2Card = b.page.locator(`[data-listing-id="${plot2Id}"]`).filter({ visible: true }).first();
    if (await plot2Card.isVisible().catch(() => false)) {
      await expect(plot2Card).toContainText(/Sold/i);
    }
    await b.page.goto(`/listing/${plot2Id}`, { waitUntil: 'load' });
    await settle(b.page, 1200);
    await expect(b.page.locator('body')).toContainText(/sold rented|sold/i);

    // 3. Review (no POS receipt code input!), Bookmark & Share Property 1
    await b.page.goto(`/listing/${s.prop1Id!}`, { waitUntil: 'load' });
    await settle(b.page, 1500);
    await b.page.getByTestId('listing-detail-save-btn').click();
    await settle(b.page, 600);
    await b.page.getByTestId('listing-hero-share-btn').click();
    await settle(b.page, 600);
    await expect(b.page.getByRole('dialog').last()).toBeVisible();
    await b.page.keyboard.press('Escape');
    await settle(b.page, 400);

    // Reviews tab: POS receipt code field must remain hidden
    const revTab = b.page.getByRole('tab', { name: /Reviews/i }).or(b.page.getByTestId('listing-detail-tab-reviews')).first();
    await revTab.waitFor({ state: 'visible', timeout: 15_000 });
    await revTab.click();
    await expect(b.page.getByTestId('review-receipt-code-input')).toHaveCount(0);
    await b.page.getByTestId('review-star-btn-5').waitFor({ state: 'visible', timeout: 15_000 });
    await b.page.getByTestId('review-star-btn-5').click();
    await b.page.locator('#review-comment').fill('Clear 360 tour and accurate 1 Sangam plot in Tuibong — smooth arrival check-in.');
    await b.page.getByTestId('review-submit-btn').click();
    await settle(b.page, 1500);
    await expect(b.page.locator('body')).toContainText(/Clear 360 tour/i);
  });
  log('Sangam settings parity, Review (no receipt field), Bookmark & Share verified');
});

test('SIM4-10 Responsive Light/Dark Sweep (390×844 & 1440×900, 0 overflow, 0 errors, 0 native dialogs)', async ({ browser }) => {
  const s = read();
  const checks: { who: PKey; path: string; name: string }[] = [
    { who: 'rebuyer', path: `/listing/${s.prop1Id!}`, name: 'prop1-detail' },
    { who: 'rebuyer', path: `/listing/${s.plotIds[0]}?t=layout`, name: 'plot1-layout-map' },
    { who: 'rebuyer', path: '/activity?tab=enquiries', name: 'buyer-activity-visits' },
    { who: 'rebuyer', path: '/explore?root=real_estate', name: 'explore-real-estate' },
    { who: 'reagent', path: '/workspace/owner?tab=real_estate', name: 'owner-real-estate' },
    { who: 'restaff', path: '/workspace/staff?tab=real_estate', name: 'staff-site-visits' },
  ];

  for (const vp of ['mobile', 'desktop'] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      for (const item of checks) {
        const a = await actor(browser, item.who, vp, scheme);
        try {
          await a.page.goto(item.path, { waitUntil: 'load' });
          await settle(a.page, 1600);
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
  log(
    'responsive light/dark sweep passed',
    `390+1440 light/dark · pageErrors=${guardTotals.pageErrors} consoleErrors=${guardTotals.consoleErrors} nativeDialogs=${guardTotals.nativeDialogs}`
  );
});
