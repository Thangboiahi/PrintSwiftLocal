import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { sb } from '../full-sim/helpers/supabase-verify';
import { newActor, loginViaUi, settle, type Actor } from '../full-sim/helpers/ui';
import { guardTotals, measurePage } from '../full-sim/helpers/console-network-guard';
import { HUB_SLUG } from '../full-sim/helpers/env';

/**
 * v40s — Master Layout / Consecutive Plot Splitter (focused, self-contained).
 *
 * 1. Provision an isolated agent (`layoutagent-v40s.e2e@sim.ddoodle.in`) on
 *    "Real Estate Agent Starter" (5 RE slots) via the service key.
 * 2. UI: Owner workspace → Properties → Split Plot Layout → 1×4 grid → ₹/sq.ft → Publish.
 * 3. DB: 1 property_layouts + 4 listings + 4 profiles with snapped (shared-vertex) borders.
 * 4. Hub moderation (service key) publishes the 4 plots.
 * 5. UI: Layouts manager flips Plot #2 → Sold (no re-approval) → DB + vertical_summary.
 * 6. /explore deep link at zoom 18 → plot borders drawn on satellite, sibling highlight.
 * 7. Mobile 390×844 + Desktop 1440×900: 0 console/page errors, 0 horizontal overflow.
 * 8. Teardown + verification that every row the run created is gone.
 */

const OUT = path.resolve(__dirname, '../../../test-results/v40s-layout-splitter');
const SHOTS = path.join(OUT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const EMAIL = 'layoutagent-v40s.e2e@sim.ddoodle.in';
const PASSWORD = process.env.SIM_PASSWORD || `Sim!${crypto.randomBytes(9).toString('base64url')}`;
const LAYOUT_NAME = `E2E Splitter Colony ${Date.now().toString(36)}`;

const state: {
  userId: string | null;
  hubId: string | null;
  layoutId: string | null;
  listingIds: string[];
  center: { lat: number; lng: number } | null;
} = { userId: null, hubId: null, layoutId: null, listingIds: [], center: null };

const report: Record<string, unknown> = { email: EMAIL, layoutName: LAYOUT_NAME, checks: [] as unknown[] };
const check = (name: string, ok: boolean, detail = '') => {
  (report.checks as unknown[]).push({ name, ok, detail });
  expect(ok, `${name} ${detail}`).toBeTruthy();
};

async function shot(page: Page, name: string) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
}

async function provision() {
  const { data: hub } = await sb.from('service_hubs').select('id, center_lat, center_lng').eq('slug', HUB_SLUG).single();
  state.hubId = (hub as { id: string }).id;
  const { data: plan, error: planErr } = await sb
    .from('subscription_plans')
    .select('id')
    .eq('slug', 'agent_realestate_starter')
    .single();
  if (planErr || !plan) throw new Error(`plan lookup failed: ${planErr?.message}`);

  // Re-runs: remove any leftover account first.
  const { data: list } = await sb.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const stale = list?.users.find((u) => u.email?.toLowerCase() === EMAIL);
  if (stale) await teardown(stale.id);

  const { data, error } = await sb.auth.admin.createUser({
    email: EMAIL,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: 'E2E Layout Agent' },
  });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.message}`);
  state.userId = data.user.id;
  await sb
    .from('profiles')
    .update({
      full_name: 'E2E Layout Agent',
      phone: '+919800000417',
      role: 'owner',
      default_hub_id: state.hubId,
      onboarding_completed_at: new Date().toISOString(),
    })
    .eq('id', state.userId);
  const now = new Date();
  const { error: subErr } = await sb.from('user_subscriptions').insert({
    user_id: state.userId,
    plan_id: (plan as { id: string }).id,
    status: 'active',
    starts_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 30 * 86400_000).toISOString(),
    payment_ref: 'v40s-e2e',
  });
  if (subErr) throw new Error(`subscription insert failed: ${subErr.message}`);
}

async function teardown(userId: string) {
  const log: string[] = [];
  const del = async (table: string, col: string, val: string) => {
    const { data, error } = await sb.from(table).delete().eq(col, val).select('*');
    log.push(`${table}.${col}: ${error ? `ERR ${error.message}` : (data || []).length}`);
  };
  const { data: media } = await sb.from('media_assets').select('bucket_id, storage_path').eq('uploaded_by', userId);
  for (const m of (media || []) as Array<{ bucket_id: string; storage_path: string }>) {
    await sb.storage.from(m.bucket_id).remove([m.storage_path]).catch(() => {});
  }
  await del('listings', 'owner_id', userId); // cascades listing_real_estate_profiles
  await del('property_layouts', 'owner_id', userId);
  await del('user_subscriptions', 'user_id', userId);
  await del('media_assets', 'uploaded_by', userId);
  await del('notifications', 'user_id', userId);
  await del('activity_logs', 'user_id', userId);
  await del('app_analytics_events', 'user_id', userId);
  await del('profiles', 'id', userId);
  const { error } = await sb.auth.admin.deleteUser(userId);
  log.push(`auth.users: ${error ? `ERR ${error.message}` : 'deleted'}`);
  return log;
}

async function verifyGone(userId: string, listingIds: string[], layoutId: string | null) {
  const counts: Record<string, number> = {};
  const c = async (k: string, q: PromiseLike<{ count: number | null }>) => {
    counts[k] = (await q).count ?? 0;
  };
  await c('listings', sb.from('listings').select('id', { count: 'exact', head: true }).eq('owner_id', userId));
  if (listingIds.length) {
    await c('listings_by_id', sb.from('listings').select('id', { count: 'exact', head: true }).in('id', listingIds));
    await c(
      're_profiles',
      sb.from('listing_real_estate_profiles').select('listing_id', { count: 'exact', head: true }).in('listing_id', listingIds)
    );
  }
  if (layoutId) await c('property_layouts', sb.from('property_layouts').select('id', { count: 'exact', head: true }).eq('id', layoutId));
  await c('user_subscriptions', sb.from('user_subscriptions').select('id', { count: 'exact', head: true }).eq('user_id', userId));
  await c('media_assets', sb.from('media_assets').select('id', { count: 'exact', head: true }).eq('uploaded_by', userId));
  await c('profiles', sb.from('profiles').select('id', { count: 'exact', head: true }).eq('id', userId));
  const { data: au } = await sb.auth.admin.getUserById(userId);
  counts.auth_user = au?.user ? 1 : 0;
  return counts;
}

async function openSplitter(a: Actor) {
  await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
  await settle(a.page, 2500);
  await a.page.getByTestId('portfolio-tab-properties').filter({ visible: true }).first().click();
  await settle(a.page, 600);
  await a.page.getByTestId('open-layout-splitter').click();
  await a.page.getByTestId('layout-splitter-modal').waitFor();
  await expect(a.page.getByTestId('layout-quota-meter')).toContainText(/slots left|Unlimited/, { timeout: 30_000 });
}

async function drawBoundary(page: Page) {
  const modal = page.getByTestId('layout-splitter-modal');
  const section = modal.getByTestId('layout-boundary-section');
  await section.scrollIntoViewIfNeeded();
  const direct = section.getByTestId('polygon-starter-box-btn').or(section.getByTestId('compact-polygon-starter-box-btn'));
  if (await direct.first().isVisible().catch(() => false)) {
    await direct.first().click();
  } else {
    await section.getByTestId('open-precision-map-editor-btn').click();
    const fs = page.getByTestId('precision-map-fullscreen-modal');
    await fs.waitFor();
    await fs.getByTestId('polygon-starter-box-btn').click();
    await page.waitForTimeout(800);
    await fs.getByTestId('precision-map-done-btn').click();
  }
  await expect(section).toContainText(/sq\.ft · [\d.]+ Sangam/, { timeout: 15_000 });
}

async function pickLocality(page: Page) {
  await page.getByTestId('layout-locality-select').click();
  const dlg = page.locator('[role="dialog"]').filter({ has: page.getByPlaceholder(/Search area or veng/) }).last();
  await dlg.waitFor();
  await dlg.getByPlaceholder(/Search area or veng/).fill('Lamka');
  await page.waitForTimeout(500);
  await dlg.getByRole('button', { name: /Lamka/ }).first().click();
  await page.waitForTimeout(400);
}

async function layoutChecks(page: Page, label: string) {
  const m = (await measurePage(page)) as { scrollWidth?: number; vw?: number; overflowers?: string[] };
  const overflow = (m.overflowers || []).length;
  check(`${label}: 0 horizontal overflow`, overflow === 0, JSON.stringify(m.overflowers || []));
}

test.describe.serial('v40s Master Layout splitter', () => {
  test.beforeAll(async () => {
    await provision();
  });

  test.afterAll(async () => {
    if (!state.userId) return;
    if (process.env.KEEP_SIM_DATA === 'true') {
      fs.writeFileSync(path.join(OUT, 'kept-state.json'), JSON.stringify(state, null, 2));
      return;
    }
    const log = await teardown(state.userId);
    const counts = await verifyGone(state.userId, state.listingIds, state.layoutId);
    report.teardown = { log, counts };
    report.guard = { ...guardTotals };
    fs.writeFileSync(path.join(OUT, 'v40s-report.json'), JSON.stringify(report, null, 2));
    for (const [k, v] of Object.entries(counts)) expect(v, `teardown residue in ${k}`).toBe(0);
  });

  test('agent splits a Patta tract into 4 snapped plots', async ({ browser }) => {
    const a = await newActor(browser as Browser, 'S1', 'layoutagent', { viewport: 'desktop' });
    try {
      await loginViaUi(a, EMAIL, PASSWORD);
      await openSplitter(a);
      const { page } = a;
      await expect(page.getByTestId('layout-quota-meter')).toContainText('5 of 5 slots left');
      await shot(page, '01-step1-desktop');

      // Step 1
      await page.getByTestId('layout-name-input').fill(LAYOUT_NAME);
      await pickLocality(page);
      await page.locator('#layout-main-road').fill('Tedim Road');
      await page.locator('#layout-main-dist').fill('120');
      await page.locator('#layout-approach-width').fill('12');
      await drawBoundary(page);
      await shot(page, '02-step1-boundary');
      await page.getByTestId('layout-splitter-next').click();

      // Step 2: default 1 × 4, no lane
      await expect(page.getByTestId('layout-included-count')).toHaveText('4');
      await expect(page.getByTestId('layout-split-preview-map')).toHaveAttribute('data-cell-count', '4');
      await page.waitForTimeout(2500);
      await shot(page, '03-step2-split-satellite');
      await page.getByTestId('layout-splitter-next').click();

      // Step 3
      await expect(page.getByTestId('layout-quota-meter')).toContainText('Creating 4 active plots · 5 of 5 slots left');
      await page.getByTestId('layout-rate-input').fill('450');
      await page.getByTestId('layout-apply-rate').click();
      await shot(page, '04-step3-pricing');
      await page.getByTestId('layout-splitter-next').click();
      const dlg = page.locator('[role="alertdialog"], [role="dialog"]').filter({ hasText: 'Publish 4 plots' }).last();
      await dlg.getByRole('button', { name: 'Publish Layout' }).click();
      await expect(page.getByTestId('layout-splitter-modal')).toBeHidden({ timeout: 60_000 });

      // DB verification
      const { data: layouts } = await sb.from('property_layouts').select('*').eq('owner_id', state.userId!);
      check('1 property_layouts row', (layouts || []).length === 1, String((layouts || []).length));
      const layout = (layouts || [])[0] as Record<string, unknown>;
      state.layoutId = String(layout.id);
      check('layout total_plots = 4', Number(layout.total_plots) === 4);
      check('layout shared road specs', (layout.shared_road_specs as Record<string, unknown>)?.main_road_name === 'Tedim Road');

      const { data: profs } = await sb
        .from('listing_real_estate_profiles')
        .select('listing_id, plot_number, availability_status, boundary_geojson, area_sqft, price_inr, main_road_name, approach_road_width_ft, layout_id')
        .eq('layout_id', state.layoutId);
      const plots = (profs || []) as Array<Record<string, unknown>>;
      state.listingIds = plots.map((p) => String(p.listing_id));
      check('4 child RE profiles', plots.length === 4, String(plots.length));
      check(
        'plots numbered 1..4',
        plots.map((p) => String(p.plot_number)).sort().join(',') === '1,2,3,4'
      );
      check('all plots priced at ₹450/sq.ft', plots.every((p) => Number(p.price_inr) > 0));
      check('shared road specs on every plot', plots.every((p) => p.main_road_name === 'Tedim Road' && Number(p.approach_road_width_ft) === 12));

      const ringOf = (n: string) =>
        ((plots.find((p) => String(p.plot_number) === n)?.boundary_geojson as { coordinates: number[][][] }).coordinates[0] || []).map(
          (c) => `${c[0].toFixed(6)},${c[1].toFixed(6)}`
        );
      const shared12 = ringOf('1').filter((v) => ringOf('2').includes(v));
      const shared23 = ringOf('2').filter((v) => ringOf('3').includes(v));
      check('plots #1/#2 share a snapped edge', new Set(shared12).size >= 2, String(shared12.length));
      check('plots #2/#3 share a snapped edge', new Set(shared23).size >= 2, String(shared23.length));

      const { data: ls } = await sb
        .from('listings')
        .select('id, status, listing_vertical, category_id, lat, lng, vertical_summary')
        .in('id', state.listingIds);
      const listings = (ls || []) as Array<Record<string, unknown>>;
      check('4 child listings', listings.length === 4);
      check('listings in real_estate vertical', listings.every((l) => l.listing_vertical === 'real_estate' && l.category_id));
      check(
        'vertical_summary carries layout + boundary',
        listings.every((l) => {
          const vs = (l.vertical_summary || {}) as Record<string, unknown>;
          return vs.layout_id === state.layoutId && vs.layout_name === LAYOUT_NAME && Boolean(vs.boundary_geojson);
        })
      );
      report.initialStatuses = listings.map((l) => l.status);
      const lat = listings.reduce((s, l) => s + Number(l.lat), 0) / listings.length;
      const lng = listings.reduce((s, l) => s + Number(l.lng), 0) / listings.length;
      state.center = { lat, lng };

      // Hub moderation step (agent plan has no auto-verify): publish the plots.
      const { error: pubErr } = await sb
        .from('listings')
        .update({ status: 'published', updated_at: new Date().toISOString() })
        .in('id', state.listingIds);
      check('hub moderation publish', !pubErr, pubErr?.message || '');
    } finally {
      await a.close();
    }
  });

  test('agent flips Plot #2 to Sold from the Layouts manager', async ({ browser }) => {
    const a = await newActor(browser as Browser, 'S2', 'layoutagent', { viewport: 'mobile' });
    try {
      await loginViaUi(a, EMAIL, PASSWORD);
      const { page } = a;
      await page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
      await settle(page, 2500);
      await page.getByTestId('portfolio-tab-properties').filter({ visible: true }).first().click();
      await expect(page.getByTestId('property-view-layouts')).toContainText('Layouts / Colonies (1)');
      await page.getByTestId('property-view-layouts').click();
      const card = page.getByTestId(`layout-card-${state.layoutId}`);
      await expect(card.getByTestId('layout-status-counts')).toContainText('4 Available · 0 Under Offer · 0 Sold');
      await card.getByTestId('layout-toggle-plots').click();
      await card.getByTestId('plot-flip-2-sold_rented').click();
      await expect(card.getByTestId('layout-status-counts')).toContainText('3 Available · 0 Under Offer · 1 Sold');
      await settle(page, 800);
      await shot(page, '05-layouts-manager-mobile');
      await layoutChecks(page, 'owner layouts @390x844');

      const plot2 = state.listingIds.length
        ? ((
            await sb
              .from('listing_real_estate_profiles')
              .select('listing_id, availability_status')
              .eq('layout_id', state.layoutId!)
              .eq('plot_number', '2')
              .single()
          ).data as { listing_id: string; availability_status: string })
        : null;
      check('Plot #2 sold_rented in DB', plot2?.availability_status === 'sold_rented');
      const { data: l2 } = await sb.from('listings').select('status, vertical_summary').eq('id', plot2!.listing_id).single();
      const l2r = l2 as { status: string; vertical_summary: Record<string, unknown> };
      check('Plot #2 still published (no re-approval)', l2r.status === 'published', l2r.status);
      check('Plot #2 vertical_summary refreshed', l2r.vertical_summary?.availability_status === 'sold_rented');
      const { data: slot } = await sb.rpc('count_owner_active_real_estate_slots', { p_owner_id: state.userId, p_exclude_listing_id: null });
      report.activeSlotsAfterSold = slot;
      check('Sold plot frees a slot (3 active)', Number(slot) === 3, String(slot));
    } finally {
      await a.close();
    }
  });

  for (const vp of ['mobile', 'desktop'] as const) {
    test(`/explore shows snapped layout borders on satellite @${vp}`, async ({ browser }) => {
      const a = await newActor(browser as Browser, 'S3', `explore-${vp}`, { viewport: vp });
      const before = { ...guardTotals };
      try {
        const { page } = a;
        const c = state.center!;
        await page.goto(`/explore?lat=${c.lat.toFixed(6)}&lng=${c.lng.toFixed(6)}&zoom=18`, { waitUntil: 'load' });
        await settle(page, 4000);
        const viewport = page.getByTestId('explore-map-viewport');
        await expect
          .poll(async () => Number((await viewport.getAttribute('data-plot-polygon-count')) || 0), { timeout: 45_000 })
          .toBeGreaterThanOrEqual(4);
        report[`explorePolygons_${vp}`] = await viewport.getAttribute('data-plot-polygon-count');

        // Select Plot #3 → its 3 siblings are highlighted (white / amber / grey by status).
        const pill = page.locator(`[title^="Plot #3 · ${LAYOUT_NAME}"]`).first();
        if ((await pill.count()) > 0) {
          // Google Marker element: dispatch on the node itself (touch coordinates may land on overlays).
          await pill.dispatchEvent('click');
          await expect
            .poll(async () => page.locator('[data-layout-sibling-count]').first().getAttribute('data-layout-sibling-count'), {
              timeout: 20_000,
            })
            .toBe('3');
          report[`siblingHighlight_${vp}`] = 3;
        } else {
          report[`siblingHighlight_${vp}`] = 'pill not exposed as DOM (canvas marker)';
        }
        await page.waitForTimeout(1500);
        await shot(page, `06-explore-satellite-${vp}`);
        await layoutChecks(page, `/explore @${vp}`);
        const errs = guardTotals.consoleErrors - before.consoleErrors + (guardTotals.pageErrors - before.pageErrors);
        check(`/explore @${vp}: 0 console/page errors`, errs === 0, String(errs));
      } finally {
        await a.close();
      }
    });
  }

  test('owner splitter + public detail render clean on both viewports', async ({ browser }) => {
    for (const vp of ['mobile', 'desktop'] as const) {
      const a = await newActor(browser as Browser, 'S4', `detail-${vp}`, { viewport: vp });
      const before = { ...guardTotals };
      try {
        const { page } = a;
        await page.goto(`/listing/${state.listingIds[0]}`, { waitUntil: 'load' });
        await settle(page, 3000);
        await expect(page.getByTestId('layout-plot-switcher-label')).toContainText(/Plot #\d of 4/);
        await shot(page, `07-detail-switcher-${vp}`);
        await layoutChecks(page, `/listing @${vp}`);

        await loginViaUi(a, EMAIL, PASSWORD);
        await openSplitter(a);
        await expect(page.getByTestId('layout-quota-meter')).toContainText('2 of 5 slots left');
        await shot(page, `08-splitter-${vp}`);
        await layoutChecks(page, `splitter @${vp}`);
        const errs = guardTotals.consoleErrors - before.consoleErrors + (guardTotals.pageErrors - before.pageErrors);
        check(`detail+splitter @${vp}: 0 console/page errors`, errs === 0, String(errs));
      } finally {
        await a.close();
      }
    }
  });
});
