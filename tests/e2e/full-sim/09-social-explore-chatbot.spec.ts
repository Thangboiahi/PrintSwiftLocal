import { expect, test } from '@playwright/test';
import { RUN_TAG } from './helpers/env';
import { actorFor } from './helpers/flows';
import { blocked, readState, step, userId } from './helpers/ledger';
import { count, dbcheck, rows } from './helpers/supabase-verify';
import { confirmDialog, failShot, newActor, settle, shot, type Actor } from './helpers/ui';

/**
 * Chapter 9 — social graph, discovery & assistant.
 * custPrimary follows / saves / shares / reviews / flags a Ch4 listing, then exercises
 * /explore search + filters + map toolbox, the ⌘K universal search and the AssistantWidget.
 */
const CH = '09';

function targetListing(): string {
  const l = (readState().ch04Listings || {}) as Record<string, string>;
  const id = l.ownerShop || l.ownerRest || l.ownerAllInOne;
  if (!id) throw blocked('No Ch4 listing id in state.json (run 04 first)');
  return id;
}

test.describe.serial('09 · Social, explore & chatbot', () => {
  let cust: Actor;
  let listingId = '';
  let custId = '';

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(10 * 60_000);
    listingId = targetListing();
    custId = userId('custPrimary');
    cust = await actorFor(browser, CH, 'custPrimary', { viewport: 'desktop' });
  });
  test.afterAll(async () => {
    await cust?.close();
  });

  test('9.1 Follow, bookmark & share a listing', async () => {
    test.setTimeout(6 * 60_000);
    const { page } = cust;
    await step(
      CH,
      'custPrimary follows the shop listing (user_follows row + follower count)',
      async () => {
        await page.goto(`/listing/${listingId}`, { waitUntil: 'load' });
        await settle(page, 2000);
        const btn = page.getByTestId('listing-detail-follow-btn').first();
        await btn.waitFor({ state: 'visible', timeout: 30_000 });
        const before = await count('user_follows', (q) => q.eq('follower_id', custId).eq('target_id', listingId));
        if (before > 0) {
          await btn.click(); // reset to unfollowed first
          await settle(page, 1500);
        }
        await btn.click();
        await settle(page, 2500);
        const after = await count('user_follows', (q) => q.eq('follower_id', custId).eq('target_id', listingId));
        dbcheck(CH, 'user_follows row exists after Follow', after === 1, `rows=${after}`);
        if (after !== 1) throw new Error(`expected 1 user_follows row, got ${after}`);
        const label = (await btn.innerText()).trim();
        return `button="${label}" rows=${after}`;
      },
      { onFail: failShot(cust, '9_1_follow') }
    );
    await step(
      CH,
      'custPrimary bookmarks the listing → user_saved_items + /saved shows it',
      async () => {
        const btn = page.getByTestId('listing-detail-save-btn').first();
        const before = await count('user_saved_items', (q) => q.eq('user_id', custId).eq('item_id', listingId));
        if (before > 0) {
          await btn.click();
          await settle(page, 1500);
        }
        await btn.click();
        await settle(page, 2500);
        const after = await count('user_saved_items', (q) => q.eq('user_id', custId).eq('item_id', listingId));
        dbcheck(CH, 'user_saved_items row after Save', after === 1, `rows=${after}`);
        if (after !== 1) throw new Error(`expected 1 saved row, got ${after}`);
        await page.goto('/saved', { waitUntil: 'load' });
        await settle(page, 2500);
        const [l] = await rows<{ title: string }>('listings', 'title', (q) => q.eq('id', listingId));
        const visible = l?.title ? await page.getByText(l.title, { exact: false }).first().isVisible().catch(() => false) : false;
        dbcheck(CH, '/saved renders the bookmarked listing', visible, `title=${l?.title}`);
        await shot(page, `${CH}_saved`);
        if (!visible) throw new Error(`/saved does not show "${l?.title}"`);
        return `saved & visible on /saved`;
      },
      { onFail: failShot(cust, '9_1_save') }
    );
    await step(
      CH,
      'Share button produces a shareable listing URL (Web Share / clipboard fallback)',
      async () => {
        await page.goto(`/listing/${listingId}`, { waitUntil: 'load' });
        await settle(page, 1500);
        await page.evaluate(() => {
          // Force the clipboard fallback so the test is deterministic in desktop Chromium.
          (navigator as unknown as { share?: unknown }).share = undefined;
        });
        await page.getByTestId('listing-hero-share-btn').first().click();
        await settle(page, 1500);
        const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
        const sheet = await page.locator('[role="dialog"]').filter({ visible: true }).count();
        const ok = clip.includes(listingId) || sheet > 0;
        if (!ok) throw new Error(`no clipboard URL and no share sheet (clipboard="${clip.slice(0, 80)}")`);
        await page.keyboard.press('Escape').catch(() => {});
        return clip ? `clipboard=${clip.slice(0, 100)}` : 'share sheet opened';
      },
      { onFail: failShot(cust, '9_1_share') }
    );
  });

  test('9.2 Review & flag a listing', async () => {
    test.setTimeout(6 * 60_000);
    const { page } = cust;
    const comment = `${RUN_TAG} review — friendly staff and quick counter pickup ${Date.now().toString(36)}`;
    await step(
      CH,
      'custPrimary submits a 4★ review (reviews row, moderation status)',
      async () => {
        await page.goto(`/listing/${listingId}`, { waitUntil: 'load' });
        await settle(page, 2000);
        const sec = page.getByTestId('listing-review-section').first();
        await sec.scrollIntoViewIfNeeded().catch(() => {});
        await settle(page, 1500);
        const write = sec.getByRole('button', { name: /Write a Review|Edit Your Review/i }).first();
        if (await write.isVisible().catch(() => false)) await write.click();
        const star = page.getByTestId('review-star-btn-4').first();
        await page.getByRole('tab', { name: /^Reviews/i }).or(page.getByRole('button', { name: /^Reviews(\s*\d+)?$/i })).first().click({ timeout: 10_000 }).catch(() => {});
        await settle(page, 1500);
        await star.scrollIntoViewIfNeeded().catch(() => {});
        await star.waitFor({ state: 'visible', timeout: 25_000 }).catch(() => {});
        if (!(await star.isVisible().catch(() => false))) {
          const gate = (await sec.innerText()).replace(/\s+/g, ' ').slice(0, 200);
          throw blocked(`review form not available to custPrimary: "${gate}"`);
        }
        await star.click();
        await sec.locator('textarea').first().fill(comment);
        await page.getByTestId('review-submit-btn').first().click();
        await settle(page, 3000);
        const err = await page.getByTestId('review-submit-error').first().innerText().catch(() => '');
        const r = await rows<{ id: string; rating: number; moderation_status: string }>('reviews', 'id,rating,moderation_status', (q) =>
          q.eq('listing_id', listingId).ilike('comment', `%${RUN_TAG} review%`).order('created_at', { ascending: false }).limit(1)
        );
        dbcheck(CH, 'reviews row created', r.length === 1, JSON.stringify(r[0] || { err }));
        if (!r.length) throw new Error(`no reviews row; UI error="${err}"`);
        return `rating=${r[0].rating} moderation=${r[0].moderation_status}`;
      },
      { onFail: failShot(cust, '9_2_review') }
    );
    await step(
      CH,
      'custPrimary flags the listing via Report an Issue → listing_issue_reports pending',
      async () => {
        await page.goto(`/listing/${listingId}`, { waitUntil: 'load' });
        await settle(page, 1500);
        await page.getByTestId('listing-hero-report-issue-btn').first().click();
        await page.getByTestId('listing-issue-reason-wrong_map_pin_or_address').first().click();
        await page.locator('[role="dialog"] textarea').filter({ visible: true }).first().fill(`${RUN_TAG} pin is two lanes off the real shopfront`);
        await page.getByRole('button', { name: /Submit Report/i }).filter({ visible: true }).last().click();
        await confirmDialog(page, /Submit Report|Confirm|Submit/i).catch(() => {});
        await page.getByTestId('report-listing-issue-success').first().waitFor({ timeout: 20_000 });
        const r = await rows<{ id: string; status: string }>('listing_issue_reports', 'id,status', (q) =>
          q.eq('listing_id', listingId).eq('reporter_id', custId).order('created_at', { ascending: false }).limit(1)
        );
        dbcheck(CH, 'listing_issue_reports row', r.length === 1, JSON.stringify(r[0] || {}));
        if (!r.length) throw new Error('no listing_issue_reports row');
        return `report ${r[0].id} status=${r[0].status}`;
      },
      { onFail: failShot(cust, '9_2_flag') }
    );
  });

  test('9.3 Explore search, filters & map toolbox', async () => {
    test.setTimeout(6 * 60_000);
    const { page } = cust;
    const [l] = await rows<{ title: string }>('listings', 'title', (q) => q.eq('id', listingId));
    const term = (l?.title || 'Lamka').split(/\s+/).slice(0, 2).join(' ');
    await step(
      CH,
      `/explore search "${term}" returns the Ch4 listing`,
      async () => {
        await page.goto('/explore', { waitUntil: 'load' });
        await settle(page, 3000);
        const input = page.getByTestId('explore-search-input').first();
        await input.waitFor({ state: 'visible', timeout: 30_000 });
        await input.fill(term);
        await input.press('Enter');
        await settle(page, 3000);
        const hit = await page.getByText(l?.title || term, { exact: false }).first().isVisible().catch(() => false);
        await shot(page, `${CH}_explore_search`);
        if (!hit) throw new Error(`"${l?.title}" not visible after searching "${term}"`);
        await page.getByTestId('explore-search-clear').first().click().catch(() => {});
        return 'listing visible in results';
      },
      { onFail: failShot(cust, '9_3_search') }
    );
    await step(
      CH,
      '/explore filters tray: Verified chip applies and resets',
      async () => {
        if (!/\/explore/.test(page.url())) { await page.goto('/explore', { waitUntil: 'load' }); await settle(page, 4000); }
        const open = page.getByTestId('desktop-open-filter-modal-btn').first();
        await open.click({ timeout: 15_000 });
        await page.getByTestId('desktop-expanded-filters-tray').first().waitFor({ timeout: 10_000 }).catch(() => {});
        await settle(page, 600);
        const verified = page.getByTestId('desktop-filter-verified').first();
        await verified.click({ timeout: 10_000 });
        await settle(page, 1500);
        const badge = await page.getByTestId('desktop-active-filter-badge').first().isVisible().catch(() => false);
        const reset = page.getByTestId('desktop-reset-filters-btn').first();
        if (await reset.isVisible().catch(() => false)) await reset.click();
        else await verified.click();
        await settle(page, 1000);
        return `filter applied (badge=${badge}) and reset`;
      },
      { onFail: failShot(cust, '9_3_filters') }
    );
    await step(
      CH,
      '/explore draw & measure toolbox opens/collapses',
      async () => {
        if (!/\/explore/.test(page.url())) { await page.goto('/explore', { waitUntil: 'load' }); await settle(page, 4000); }
        const tb = page.getByTestId('draw-measure-toolbox').first();
        if (!(await tb.isVisible().catch(() => false))) {
          if (!(await page.getByTestId('map-toolbar-draw-btn').first().isVisible().catch(() => false)))
            await page.getByTestId('map-toolbar-expand-btn').first().click({ timeout: 15_000 }).catch(() => {});
          await page.getByTestId('map-toolbar-draw-btn').first().click({ timeout: 15_000 });
        }
        await tb.waitFor({ state: 'visible', timeout: 15_000 });
        const collapse = page.getByTestId('draw-toolbox-collapse-btn').first();
        if (await collapse.isVisible().catch(() => false)) {
          await collapse.click();
          await settle(page, 600);
          await page.getByTestId('draw-toolbox-expand-btn').first().click();
          await settle(page, 600);
        }
        await shot(page, `${CH}_toolbox`);
        return 'toolbox visible & toggles';
      },
      { onFail: failShot(cust, '9_3_toolbox') }
    );
  });

  test('9.4 ⌘K universal search & AssistantWidget', async ({ browser }) => {
    test.setTimeout(6 * 60_000);
    const { page } = cust;
    await step(
      CH,
      'Ctrl+K opens the universal search dropdown from the landing page',
      async () => {
        await page.goto('/', { waitUntil: 'load' });
        await settle(page, 2500);
        await page.locator('body').click({ position: { x: 5, y: 300 } }).catch(() => {});
        await page.keyboard.press('Control+k');
        await settle(page, 800);
        const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
        await page.keyboard.type('print', { delay: 40 });
        await settle(page, 2000);
        const dd = await page.getByTestId('universal-search-dropdown-desktop').first().isVisible().catch(() => false);
        await shot(page, `${CH}_cmdk`);
        if (!dd && focused !== 'landing-hero-search-input') throw new Error(`Ctrl+K did not focus search (active=${focused})`);
        await page.keyboard.press('Escape');
        return `focused=${focused} dropdown=${dd}`;
      },
      { onFail: failShot(cust, '9_4_cmdk') }
    );
    const guest = await newActor(browser, CH, 'guest-assistant', { viewport: 'mobile' });
    try {
      await step(
        CH,
        'AssistantWidget (guest, mobile) opens, answers a topic question, closes',
        async () => {
          const p = guest.page;
          await p.goto('/', { waitUntil: 'load' });
          await settle(p, 2500);
          await p.getByTestId('assistant-docked-tab').first().click({ timeout: 20_000 });
          const panel = p.getByTestId('assistant-widget-panel').first();
          await panel.waitFor({ state: 'visible', timeout: 15_000 });
          const msgs = p.getByTestId('assistant-widget-messages').first();
          const before = (await msgs.innerText().catch(() => '')).length;
          await p.getByTestId('assistant-widget-input').first().fill('How do I print a document?');
          await p.getByTestId('assistant-widget-send-btn').first().click();
          await expect.poll(async () => (await msgs.innerText().catch(() => '')).length, { timeout: 25_000 }).toBeGreaterThan(before + 30);
          await shot(p, `${CH}_assistant`);
          await p.getByTestId('assistant-widget-close-btn').first().click();
          await panel.waitFor({ state: 'hidden', timeout: 10_000 });
          return 'assistant replied & closed';
        },
        { onFail: failShot(guest, '9_4_assistant') }
      );
    } finally {
      await guest.close();
    }
  });
});
