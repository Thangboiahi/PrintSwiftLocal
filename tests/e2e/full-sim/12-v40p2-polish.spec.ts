import { test, expect, type Page } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { BASE_URL, SIM_PASSWORD } from './helpers/env';
import { flow } from './helpers/ledger';
import { hubId, personaClient, planIdBySlug, sb, teardownE2e, verifyTeardown } from './helpers/supabase-verify';

/**
 * v40-P2 polish check: C11-01 panoramas, D-05 Pick N Drop deep link, C10-02 Sangam,
 * D-16 Civic 12-8-4 cap + pass consumption on activation, #418 on /workspace/advertiser.
 * Throwaway `*.p2.e2e@sim.ddoodle.in` accounts; everything is removed in afterAll.
 *
 *   npx playwright test -c tests/e2e/full-sim 12-v40p2
 */
const CH = 'P2';
const RUN = Date.now().toString(36);
const CIVIC_LISTING_ID = '008db0af-8fa3-4874-b4d1-35c4f8eca3e0';
const PANO_LISTING_ID = '647072af-2309-44d1-8e97-c76599b8d4dd';
const created: string[] = [];
let civicOriginalPublishers: string[] = [];
let civicTouched = false;

test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

async function makeUser(label: string, role?: string) {
  const email = `${label}-${RUN}.p2.e2e@sim.ddoodle.in`;
  const { data, error } = await sb.auth.admin.createUser({ email, password: SIM_PASSWORD, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser ${email}: ${error?.message}`);
  created.push(data.user.id);
  if (role) {
    const { error: rErr } = await sb.from('profiles').update({ role }).eq('id', data.user.id);
    if (rErr) throw new Error(`role ${role}: ${rErr.message}`);
  }
  const { client } = await personaClient(email);
  return { id: data.user.id, email, client };
}

async function uiLogin(page: Page, email: string) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'load' });
  await page.locator('input[type="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(SIM_PASSWORD);
  await page.getByTestId('auth-email-submit-btn').first().click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 90_000 });
  await dismissHub(page);
}

/** New accounts get the one-time "Choose Your Service Hub" welcome modal. */
async function dismissHub(page: Page, timeout = 10_000) {
  const hubPick = page.getByTestId('hub-welcome-select-churachandpur');
  await hubPick.waitFor({ state: 'visible', timeout }).catch(() => undefined);
  if (await hubPick.isVisible()) {
    await hubPick.click();
    await expect(hubPick).toBeHidden({ timeout: 10_000 });
  }
}

function bulletin(authorId: string, hub: string, n: number, images = 1, status = 'published') {
  return {
    author_id: authorId,
    linked_listing_id: CIVIC_LISTING_ID,
    hub_id: hub,
    category: 'notice',
    title: `P2 civic cap notice ${n} ${RUN}`,
    content_json: { type: 'doc', content: [] },
    image_urls: Array.from({ length: images }, (_, i) => `https://example.invalid/p2-${RUN}-${n}-${i}.webp`),
    status,
  };
}

test.afterAll(async () => {
  if (created.length) {
    await sb.from('bulletins').delete().in('author_id', created);
    await sb.from('bulletin_post_passes').delete().in('user_id', created);
    await sb.from('user_subscriptions').delete().in('user_id', created);
  }
  if (civicTouched) {
    await sb
      .from('listing_civic_profiles')
      .update({ authorized_publisher_ids: civicOriginalPublishers })
      .eq('listing_id', CIVIC_LISTING_ID);
  }
  // teardownE2e also removes the profile rows (profiles has no FK to auth.users).
  await teardownE2e(() => undefined, [], created);
  expect(await verifyTeardown(created)).toEqual([]);
});

test('C11-01 sample panoramas load with 0 broken images', async ({ browser }) => {
  for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const ctx = await browser.newContext({ viewport: vp });
    const page = await ctx.newPage();
    const bad: string[] = [];
    page.on('response', (r) => {
      if (/panoramas/.test(r.url()) && r.status() >= 400) bad.push(`${r.status()} ${r.url()}`);
    });
    for (const path of ['/', `/listing/${PANO_LISTING_ID}`]) {
      await page.goto(`${BASE_URL}${path}`, { waitUntil: 'load' });
      await page.waitForTimeout(3500);
      const broken = await page.evaluate(() =>
        [...document.images].filter((i) => /panoramas/.test(i.src) && i.complete && i.naturalWidth === 0).map((i) => i.src)
      );
      expect(broken, `broken panoramas on ${path}`).toEqual([]);
    }
    expect(bad).toEqual([]);
    await ctx.close();
  }
  flow(CH, 'C11-01 panoramas render (mobile + desktop)', 'PASS');
});

test('D-05 /explore?mode=pick_n_drop opens the trip flow for a signed-in customer', async ({ browser }) => {
  const u = await makeUser('pndcust');
  for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const ctx = await browser.newContext({ viewport: vp });
    const page = await ctx.newPage();
    await uiLogin(page, u.email);
    await page.goto(`${BASE_URL}/explore?mode=pick_n_drop`, { waitUntil: 'domcontentloaded' });
    // First visit: the hub welcome picker sits on top; choosing the hub must not reset PnD.
    const hubPick = page.getByTestId('hub-welcome-select-churachandpur');
    await hubPick.waitFor({ state: 'visible', timeout: 15_000 }).catch(() => undefined);
    if (await hubPick.isVisible()) await hubPick.click();
    // Desktop shows the trip form; mobile opens straight into the Pickup (A) pin picker.
    const cta = page.getByTestId(vp.width < 768 ? 'pnd-picker-confirm-btn' : 'pnd-create-order-btn');
    await expect(cta).toBeVisible({ timeout: 30_000 });
    // Hub load / auth hydration must not reset the panel afterwards.
    await page.waitForTimeout(8000);
    await expect(cta).toBeVisible();
    expect(page.url()).toContain('mode=pick_n_drop');
    await ctx.close();
  }
  flow(CH, 'D-05 PnD deep link (signed in, mobile + desktop)', 'PASS');
});

test('C10-02 Sangam area unit saves to the profile and survives reload', async ({ browser }) => {
  const u = await makeUser('sangam');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await uiLogin(page, u.email);
  await page.goto(`${BASE_URL}/settings`, { waitUntil: 'load' });
  await dismissHub(page);
  const btn = page.getByRole('button', { name: /^Sangam/ }).first();
  await btn.scrollIntoViewIfNeeded();
  await btn.click();
  await expect
    .poll(async () => (await sb.from('profiles').select('area_unit').eq('id', u.id).single()).data?.area_unit, {
      timeout: 20_000,
    })
    .toBe('sangam');
  await page.reload({ waitUntil: 'load' });
  await dismissHub(page, 5000);
  await page.waitForTimeout(1500);
  const selected = page.getByRole('button', { name: /^Sangam/ }).first();
  await expect(selected).toHaveClass(/bg-\[var\(--ps-accent\)\]/);
  await ctx.close();
  flow(CH, 'C10-02 Sangam persists', 'PASS');
});

test('D-16 Civic 12-8-4 cap: 5th image, 9th live notice and 13th monthly notice are rejected', async () => {
  const rep = await makeUser('civicrep');
  const hub = await hubId();
  const { data: cp } = await sb
    .from('listing_civic_profiles')
    .select('authorized_publisher_ids')
    .eq('listing_id', CIVIC_LISTING_ID)
    .single();
  civicOriginalPublishers = (cp?.authorized_publisher_ids as string[] | null) ?? [];
  civicTouched = true;
  await sb
    .from('listing_civic_profiles')
    .update({ authorized_publisher_ids: [...civicOriginalPublishers, rep.id] })
    .eq('listing_id', CIVIC_LISTING_ID);

  const c: SupabaseClient = rep.client;
  const five = await c.from('bulletins').insert(bulletin(rep.id, hub, 0, 5)).select('id');
  expect(five.error?.message || '').toMatch(/at most 4 images/i);

  const ids: string[] = [];
  for (let n = 1; n <= 8; n += 1) {
    const r = await c.from('bulletins').insert(bulletin(rep.id, hub, n, n === 1 ? 4 : 1)).select('id').single();
    expect(r.error, `notice ${n}`).toBeNull();
    ids.push(r.data!.id as string);
  }
  const ninth = await c.from('bulletins').insert(bulletin(rep.id, hub, 9)).select('id');
  expect(ninth.error?.message || '').toMatch(/Active official notice cap \(8 live\)/i);

  // Editing a live notice up to 5 images is also blocked.
  const edit = await c.from('bulletins').update({ image_urls: bulletin(rep.id, hub, 1, 5).image_urls }).eq('id', ids[0]).select('id');
  expect(edit.error?.message || '').toMatch(/at most 4 images/i);

  // Archive 4, post 4 more (12 this month), then the 13th is refused on the monthly cap.
  await sb.from('bulletins').update({ status: 'archived' }).in('id', ids.slice(0, 4));
  for (let n = 9; n <= 12; n += 1) {
    const r = await c.from('bulletins').insert(bulletin(rep.id, hub, n)).select('id').single();
    expect(r.error, `notice ${n}`).toBeNull();
  }
  await sb.from('bulletins').update({ status: 'archived' }).in('id', ids.slice(4, 6));
  const thirteenth = await c.from('bulletins').insert(bulletin(rep.id, hub, 13)).select('id');
  expect(thirteenth.error?.message || '').toMatch(/Monthly official notice cap \(12\/month\)/i);
  flow(CH, 'D-16 Civic 12-8-4 cap (DB)', 'PASS');
});

test('D-01 parity: a pay-per pass is consumed once when a pending bulletin activates', async () => {
  const adv = await makeUser('payper');
  const hub = await hubId();
  const { data: pass, error: pErr } = await sb
    .from('bulletin_post_passes')
    .insert({ user_id: adv.id, price_inr: 49, duration_days: 7, status: 'available', hub_id: hub })
    .select('id')
    .single();
  expect(pErr).toBeNull();
  const ins = await adv.client
    .from('bulletins')
    .insert({ ...bulletin(adv.id, hub, 1, 1, 'pending_payment'), linked_listing_id: null, category: 'advertisement' })
    .select('id')
    .single();
  expect(ins.error).toBeNull();
  const before = await sb.from('bulletin_post_passes').select('status').eq('id', pass!.id).single();
  expect(before.data?.status).toBe('available');

  const act = await adv.client.from('bulletins').update({ status: 'pending_review' }).eq('id', ins.data!.id).select('id');
  expect(act.error).toBeNull();
  const after = await sb.from('bulletin_post_passes').select('status, used_bulletin_id').eq('id', pass!.id).single();
  expect(after.data).toEqual({ status: 'used', used_bulletin_id: ins.data!.id });
  flow(CH, 'D-01 pass consumed on activation', 'PASS');
});

test('#418 /workspace/advertiser hydrates with 0 React errors', async ({ browser }) => {
  const adv = await makeUser('advws');
  const { error: subErr } = await sb.from('user_subscriptions').insert({
    user_id: adv.id,
    plan_id: await planIdBySlug('advertiser_bulletin_starter'),
    status: 'active',
    starts_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
  });
  expect(subErr).toBeNull();
  // Match the original sighting: a pay-per advertiser with live notices (non-zero hat count).
  const advHub = await hubId();
  const seeded = await sb
    .from('bulletins')
    .insert([1, 2].map((n) => ({ ...bulletin(adv.id, advHub, n), linked_listing_id: null, category: 'advertisement' })));
  expect(seeded.error).toBeNull();
  for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const ctx = await browser.newContext({ viewport: vp });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && /418|hydrat/i.test(m.text())) errors.push(m.text());
    });
    await uiLogin(page, adv.email);
    for (let i = 0; i < 3; i += 1) {
      await page.goto(`${BASE_URL}/workspace/advertiser`, { waitUntil: 'load' });
      await dismissHub(page, 3000);
      await page.waitForTimeout(4000);
    }
    expect(page.url()).toContain('/workspace/advertiser');
    expect(errors.filter((e) => /418|hydrat/i.test(e))).toEqual([]);
    await ctx.close();
  }
  flow(CH, '#418 advertiser workspace hydration', 'PASS');
});
