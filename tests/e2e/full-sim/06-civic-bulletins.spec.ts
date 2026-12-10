import { test, expect } from '@playwright/test';
import { RUN_TAG } from './helpers/env';
import { latestIntent, submitManualUpi } from './helpers/billing';
import { actorFor, openHubPanel, superadminActor } from './helpers/flows';
import { finding, flow, pushState, readState, step, userId, writeState } from './helpers/ledger';
import { dbcheck, hubId, rows, sb } from './helpers/supabase-verify';
import { confirmDialog, failShot, settle, shot, type Actor } from './helpers/ui';

const CH = '06';

async function fillBulletinAndSubmit(
  a: Actor,
  opts: { title: string; body: string; categoryLabel?: string; officialInstitutionTitle?: string }
) {
  const dlg = a.page.locator('[role="dialog"][aria-modal="true"]').filter({ visible: true }).last();
  await dlg.waitFor({ timeout: 30_000 });
  await settle(a.page, 800);

  if (opts.officialInstitutionTitle) {
    const instSelect = dlg.getByTestId('bulletin-official-institution-select').first();
    if (await instSelect.isVisible().catch(() => false)) {
      const text = ((await instSelect.textContent()) || '').trim();
      if (!text.includes(opts.officialInstitutionTitle)) {
        // CustomSelectModal puts the testId on the trigger button itself; options render in `${testId}-modal`.
        await instSelect.click();
        await settle(a.page, 400);
        await a.page
          .getByTestId('bulletin-official-institution-select-modal')
          .getByText(new RegExp(opts.officialInstitutionTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))
          .first()
          .click();
        await settle(a.page, 400);
      }
    }
  }

  if (opts.categoryLabel) {
    const catBtn = dlg.getByRole('button', { name: new RegExp(`^${opts.categoryLabel}$`, 'i') }).first();
    if (await catBtn.isVisible().catch(() => false)) await catBtn.click();
  }

  await dlg.locator('#bulletin-title-input').fill(opts.title);
  await dlg.locator('#bulletin-body-input').fill(opts.body);

  const submitBtn = dlg.locator('button[type="submit"]').first();
  await submitBtn.scrollIntoViewIfNeeded();
  await submitBtn.click();
  await settle(a.page, 500);

  // FormModal opens <ConfirmDialog role="dialog" aria-modal="true"> at z-[150]
  await confirmDialog(a.page);
  await settle(a.page, 2200);
}

test('06 · Civic Directory, Quick-Dials, Corrections & Bulletins', async ({ browser }) => {
  const hId = await hubId();
  let civicListingId = '';
  let repBulletinId = '';
  let payPerIntentId = '';
  let payPerOrderId = '';
  // Per-run suffix: earlier attempts may leave same-titled civic rows behind, and the hub
  // table is located by title, so a shared title would target a stale row.
  const runSfx = Date.now().toString(36).slice(-4).toUpperCase();
  const civicTitle = `${RUN_TAG} Lamka Civic Grievance Cell ${runSfx}`;
  const civicEditedTitle = `${RUN_TAG} Lamka Civic Grievance Cell ${runSfx} (Updated)`;
  const repNoticeTitle = `${RUN_TAG} Rep Official Water Notice`;
  const laneABulletinTitle = `${RUN_TAG} Hub Official Immunization Drive`;
  const subBulletinTitle = `${RUN_TAG} Subscribed Tuition Batch`;
  const subBulletinEditedTitle = `${RUN_TAG} Subscribed Tuition Batch Edited`;
  const payPerBulletinTitle = `${RUN_TAG} PayPer Weekend Bazar Notice`;
  const payPerBulletinEditedTitle = `${RUN_TAG} PayPer Weekend Bazar Notice Edited`;

  // Snapshot original Lamka Quick-Dials so we can restore cleanly after verifying /civic
  const [hubRow] = await rows<{ civic_quick_dials: unknown[] }>('service_hubs', 'civic_quick_dials', (q) => q.eq('id', hId));
  if (hubRow && !readState().originalCivicQuickDials) {
    writeState({ originalCivicQuickDials: hubRow.civic_quick_dials || [] });
  }

  // ── 1. Hub Manager: Civic Directory CRUD + Alert + Quick-Dial Strip + Lane A + Lane B ──
  await step(CH, 'Hub Manager adds & edits a v40e2e civic office in /workspace/hub', async () => {
    const hm = await actorFor(browser, CH, 'hubmgr', { viewport: 'desktop' });
    try {
      await openHubPanel(hm, 'civic');
      await hm.page.getByTestId('civic-add-office-btn').waitFor({ timeout: 30_000 });
      await hm.page.getByTestId('civic-add-office-btn').click();

      const modal = hm.page.locator('[role="dialog"][aria-modal="true"]').filter({ visible: true }).last();
      await modal.waitFor();
      await modal.getByPlaceholder(/District Hospital/i).fill(civicTitle);
      await modal.getByPlaceholder(/Building, road name/i).fill('Near Tuibong Peace Ground, Lamka');
      await modal.getByPlaceholder(/Mon–Fri/i).fill('Mon–Sat 9:30 AM – 4:00 PM');

      // Add a helpline so CivicSummaryModal renders Quick-Dial Helplines
      const addHelplineBtn = modal.getByRole('button', { name: /Add Helpline/i }).first();
      if (await addHelplineBtn.isVisible().catch(() => false)) {
        await addHelplineBtn.click();
        await settle(hm.page, 300);
        await modal.getByPlaceholder(/Label|Desk|Control/i).last().fill('Grievance Desk').catch(() => {});
        const phoneInp = modal.locator('input[type="tel"], input[placeholder*="9862"], input[placeholder*="phone"]').last();
        if (await phoneInp.isVisible().catch(() => false)) await phoneInp.fill('9862000901');
      }

      const createBtn = modal.getByRole('button', { name: /Create Civic Office/i });
      const resP = hm.page.waitForResponse((r) => r.url().includes('/api/civic/manage') && r.request().method() === 'POST', { timeout: 30_000 });
      await createBtn.click();
      await settle(hm.page, 400);
      await confirmDialog(hm.page);
      const res = await resP;
      if (!res.ok()) throw new Error(`upsert_civic_listing HTTP ${res.status()}: ${await res.text()}`);
      await settle(hm.page, 1800);

      const [created] = await rows<{ id: string; title: string }>('listings', 'id,title', (q) =>
        q.eq('listing_vertical', 'public_civic').eq('title', civicTitle).order('created_at', { ascending: false }).limit(1)
      );
      if (!dbcheck(CH, 'civic listing created', !!created?.id, JSON.stringify(created ?? null))) {
        throw new Error('civic listing not found in DB');
      }
      civicListingId = created.id;
      pushState('listingIds', civicListingId);

      // Edit the civic office
      const row = hm.page.locator('tr', { hasText: civicTitle }).first();
      await row.getByRole('button', { name: /^Edit$/i }).click();
      const editModal = hm.page.locator('[role="dialog"][aria-modal="true"]').filter({ visible: true }).last();
      await editModal.waitFor();
      await editModal.getByPlaceholder(/District Hospital/i).fill(civicEditedTitle);
      const saveP = hm.page.waitForResponse((r) => r.url().includes('/api/civic/manage') && r.request().method() === 'POST', { timeout: 30_000 });
      await editModal.getByRole('button', { name: /Save Changes/i }).click();
      await settle(hm.page, 400);
      await confirmDialog(hm.page);
      const saveRes = await saveP;
      if (!saveRes.ok()) throw new Error(`edit civic HTTP ${saveRes.status()}`);
      await settle(hm.page, 1500);

      const [updated] = await rows<{ title: string }>('listings', 'title', (q) => q.eq('id', civicListingId));
      dbcheck(CH, 'civic listing edited', updated?.title === civicEditedTitle, updated?.title || '');
      return `id=${civicListingId}`;
    } finally {
      await hm.close();
    }
  }, { severityOnFail: 'P1', onFail: async () => undefined });

  await step(CH, 'Hub Manager pins Live Civic Alert & edits Hub Quick-Dial Strip (live on /civic)', async () => {
    if (!civicListingId) throw new Error('BLOCKED: no civic listing');
    const hm = await actorFor(browser, CH, 'hubmgr', { viewport: 'desktop' });
    try {
      await openHubPanel(hm, 'civic');
      const row = hm.page.locator('tr', { hasText: civicEditedTitle }).first();
      await row.waitFor({ timeout: 30_000 });

      // Pin Live Civic Alert
      await row.getByRole('button', { name: /^Alert$/i }).click();
      const alertDlg = hm.page.locator('[role="dialog"][aria-modal="true"][aria-label="Live Civic Alert"]').last();
      await alertDlg.waitFor();
      await alertDlg.locator('textarea').fill(`${RUN_TAG} Counter 2 open till 5 PM today.`);
      await alertDlg.getByRole('button', { name: /Pin Alert/i }).click();
      await settle(hm.page, 400);
      await confirmDialog(hm.page);
      await settle(hm.page, 1800);

      const [cp] = await rows<{ live_civic_alert: string | null }>('listing_civic_profiles', 'live_civic_alert', (q) =>
        q.eq('listing_id', civicListingId)
      );
      if (!dbcheck(CH, 'live_civic_alert saved', !!cp?.live_civic_alert?.includes(RUN_TAG), JSON.stringify(cp ?? null))) {
        throw new Error(`live_civic_alert missing: ${JSON.stringify(cp)}`);
      }

      // Edit Hub Quick-Dial Strip
      await hm.page.getByTestId('civic-subtab-quick-dials').click();
      await hm.page.getByTestId('civic-quickdials-panel').waitFor();
      await hm.page.getByTestId('civic-add-quickdial-btn').click();
      await settle(hm.page, 400);
      const lastCard = hm.page.locator('[data-testid^="civic-quickdial-editor-"]').last();
      await lastCard.getByPlaceholder(/112 Emergency/i).fill(`${RUN_TAG} Desk`);
      await lastCard.locator('input[type="tel"], input[placeholder*="112, 100"]').first().fill('1800123456');

      const qdSaveP = hm.page.waitForResponse((r) => r.url().includes('/api/civic/manage'), { timeout: 30_000 });
      await hm.page.getByTestId('civic-save-quickdial-btn').click();
      await settle(hm.page, 400);
      if (await hm.page.locator('[role="alertdialog"]').filter({ visible: true }).count()) {
        await confirmDialog(hm.page);
      }
      const qdRes = await qdSaveP;
      if (!qdRes.ok()) throw new Error(`quickdial save HTTP ${qdRes.status()}`);
      await settle(hm.page, 1500);

      // Verify live on /civic
      await hm.page.goto('/civic', { waitUntil: 'load' });
      await settle(hm.page, 2000);
      const liveText = await hm.page.getByText(new RegExp(`${RUN_TAG} Desk`, 'i')).first().isVisible().catch(() => false);
      if (!liveText) {
        await shot(hm.page, 'FAIL_06_civic_quickdial_not_visible');
        throw new Error('New quick-dial label not visible on /civic');
      }
      dbcheck(CH, 'quick-dial strip live on /civic', liveText, `${RUN_TAG} Desk visible`);

      // Restore original quick-dials in DB via service role? No — restore via UI by deleting the added card and saving!
      await openHubPanel(hm, 'civic');
      await hm.page.getByTestId('civic-subtab-quick-dials').click();
      await hm.page.getByTestId('civic-quickdials-panel').waitFor();
      const addedCard = hm.page.locator('[data-testid^="civic-quickdial-editor-"]', { hasText: `${RUN_TAG} Desk` }).first();
      if (await addedCard.isVisible().catch(() => false)) {
        await addedCard.getByRole('button', { name: /Delete/i }).click();
        await settle(hm.page, 300);
        await confirmDialog(hm.page);
        await settle(hm.page, 400);
        await hm.page.getByTestId('civic-save-quickdial-btn').click();
        await settle(hm.page, 1500);
      }
      return 'alert + quick-dial live on /civic + restored';
    } finally {
      await hm.close();
    }
  }, { severityOnFail: 'P1' });

  await step(CH, 'Hub Manager posts Official Bulletin (Lane A)', async () => {
    if (!civicListingId) throw new Error('BLOCKED: no civic listing');
    const hm = await actorFor(browser, CH, 'hubmgr', { viewport: 'desktop' });
    try {
      await openHubPanel(hm, 'civic');
      await hm.page.getByTestId(`civic-post-bulletin-btn-${civicListingId}`).waitFor({ timeout: 30_000 });

      // Lane A: Official Bulletin
      await hm.page.getByTestId(`civic-post-bulletin-btn-${civicListingId}`).click();
      const postResP = hm.page.waitForResponse((r) => r.url().includes('/rest/v1/bulletins') && r.request().method() === 'POST', { timeout: 20_000 }).catch(() => null);
      await fillBulletinAndSubmit(hm, {
        title: laneABulletinTitle,
        body: 'Free district immunization camp at Tuibong Peace Ground from 10 AM to 3 PM.',
        categoryLabel: 'Announcement',
      });
      const postRes = await postResP;
      await settle(hm.page, 1500);

      const [laneABul] = await rows<{ id: string; status: string; linked_listing_id: string | null }>('bulletins', 'id,status,linked_listing_id', (q) =>
        q.eq('title', laneABulletinTitle).order('created_at', { ascending: false }).limit(1)
      );
      if (!laneABul && postRes && postRes.status() >= 400) {
        const bodyTxt = await postRes.text().catch(() => '');
        const s = await shot(hm.page, 'FAIL_06_laneA_bulletin_400');
        finding(CH, 'P0', 'All bulletin inserts fail with column hm.user_id does not exist (trg_enforce_bulletin_quota)', `POST /rest/v1/bulletins returned ${postRes.status()}: ${bodyTxt.slice(0, 220)}. Trigger enforce_bulletin_quota() queries hub_managers.user_id instead of hub_managers.profile_id.`, { file: 'public.enforce_bulletin_quota()', shot: s });
      }
      if (!dbcheck(CH, 'Lane A official bulletin published', laneABul?.status === 'published' && laneABul?.linked_listing_id === civicListingId, JSON.stringify(laneABul ?? null))) {
        throw new Error(`Lane A bulletin state=${JSON.stringify(laneABul)}`);
      }
      return `laneA=${laneABul.id}`;
    } finally {
      await hm.close();
    }
  }, { severityOnFail: 'P1' });

  await step(CH, 'Hub Manager links civicrep.e2e via Reps modal (Lane B)', async () => {
    if (!civicListingId) throw new Error('BLOCKED: no civic listing');
    const hm = await actorFor(browser, CH, 'hubmgr', { viewport: 'desktop' });
    try {
      await openHubPanel(hm, 'civic');
      await hm.page.getByTestId(`civic-reps-btn-${civicListingId}`).waitFor({ timeout: 30_000 });

      // Lane B: Link civicrep.e2e via Reps modal
      const repsBtn = hm.page.getByTestId(`civic-reps-btn-${civicListingId}`);
      await repsBtn.scrollIntoViewIfNeeded();
      await repsBtn.click();
      const repsDlg = hm.page.locator('[role="dialog"][aria-label="Authorized Institutional Bulletin Representatives"]').last();
      await repsDlg.waitFor({ timeout: 25_000 });
      await repsDlg.getByPlaceholder(/Search by @username, name, or phone/i).fill('9862000118');
      await repsDlg.getByRole('button', { name: /^Search$/i }).click();
      await settle(hm.page, 1500);
      const linkBtn = repsDlg.getByRole('button', { name: /Link Rep/i }).filter({ visible: true }).first();
      await linkBtn.waitFor({ timeout: 15_000 });
      await linkBtn.click();
      await settle(hm.page, 1800);
      await repsDlg.getByLabel('Close representatives dialog').click();

      const repUid = userId('civicRep');
      const [cp] = await rows<{ authorized_publisher_ids: string[] }>('listing_civic_profiles', 'authorized_publisher_ids', (q) =>
        q.eq('listing_id', civicListingId)
      );
      const linked = Array.isArray(cp?.authorized_publisher_ids) && cp.authorized_publisher_ids.includes(repUid);
      const [subRow] = await rows<{ status: string; subscription_plans?: { slug?: string } | null }>(
        'user_subscriptions',
        'status,subscription_plans(slug)',
        (q) => q.eq('user_id', repUid).eq('status', 'active')
      );
      dbcheck(CH, 'civicrep linked + civic_institution_free active', linked && subRow?.subscription_plans?.slug === 'civic_institution_free', JSON.stringify({ linked, subRow }));
      if (!linked) throw new Error('civicrep not in authorized_publisher_ids');
      return `rep=${repUid}`;
    } finally {
      await hm.close();
    }
  }, { severityOnFail: 'P1' });

  // ── 2. civicrep.e2e unlocks Advertiser Desk on ₹0 plan, submits Official Notice, HM approves, /bulletin Official badge ──
  await step(CH, 'civicrep.e2e unlocks Advertiser Desk (civic_institution_free ₹0) & submits Official Notice', async () => {
    if (!civicListingId) throw new Error('BLOCKED: no civic listing');
    const rep = await actorFor(browser, CH, 'civicRep', { viewport: 'desktop' });
    try {
      await rep.page.goto('/workspace/advertiser', { waitUntil: 'load' });
      await settle(rep.page, 2500);
      await rep.page.getByRole('button', { name: /My Bulletins/i }).first().click();
      await settle(rep.page, 1200);
      await rep.page.getByTestId('shared-bulletin-open-composer-btn').waitFor({ timeout: 45_000 });
      const deskTxt = await rep.page.getByTestId('advertiser-workspace-root').innerText();
      const hasFreeBanner = /Official Public & Institution|Official Institutional Access|₹0/i.test(deskTxt);
      dbcheck(CH, 'civicrep Advertiser Desk shows ₹0 institutional access', hasFreeBanner, deskTxt.slice(0, 200));

      await rep.page.getByTestId('shared-bulletin-open-composer-btn').click();
      await fillBulletinAndSubmit(rep, {
        title: repNoticeTitle,
        body: 'Scheduled water supply maintenance across Central Lamka tomorrow from 6 AM to 11 AM.',
        categoryLabel: 'Announcement',
        officialInstitutionTitle: civicEditedTitle,
      });
      await settle(rep.page, 2000);

      const [bul] = await rows<{ id: string; status: string; linked_listing_id: string | null }>('bulletins', 'id,status,linked_listing_id', (q) =>
        q.eq('author_id', userId('civicRep')).eq('title', repNoticeTitle).order('created_at', { ascending: false }).limit(1)
      );
      if (!dbcheck(CH, 'rep official notice created for review', !!bul?.id && bul.linked_listing_id === civicListingId, JSON.stringify(bul ?? null))) {
        throw new Error(`rep bulletin missing or unlinked: ${JSON.stringify(bul ?? null)}`);
      }
      repBulletinId = bul.id;
      return `repBulletin=${repBulletinId} status=${bul.status}`;
    } finally {
      await rep.close();
    }
  }, { severityOnFail: 'P1' });

  await step(CH, 'Hub Manager approves civicrep Official Notice → /bulletin Official badge routes to /explore?civic=<id> & /listing/<id> redirects cleanly', async () => {
    if (!repBulletinId || !civicListingId) throw new Error('BLOCKED: missing rep bulletin');
    const hm = await actorFor(browser, CH, 'hubmgr', { viewport: 'desktop' });
    try {
      await openHubPanel(hm, 'bulletins');
      const row = hm.page.getByTestId(`hub-bulletin-row-${repBulletinId}`);
      await row.waitFor({ timeout: 30_000 });
      const approveBtn = row.getByRole('button', { name: /^Approve$/i });
      if (await approveBtn.isVisible().catch(() => false)) {
        await approveBtn.click();
        await settle(hm.page, 400);
        if (await hm.page.locator('[role="alertdialog"]').filter({ visible: true }).count()) {
          await confirmDialog(hm.page);
        }
        await settle(hm.page, 2000);
      }
      const [bul] = await rows<{ status: string }>('bulletins', 'status', (q) => q.eq('id', repBulletinId));
      if (!dbcheck(CH, 'rep bulletin published after HM approval', bul?.status === 'published', JSON.stringify(bul))) {
        throw new Error(`status=${bul?.status}`);
      }
    } finally {
      await hm.close();
    }

    // Public verification on /bulletin and /listing/<civicId>
    const cust = await actorFor(browser, CH, 'custPrimary', { viewport: 'mobile' });
    try {
      await cust.page.goto('/bulletin', { waitUntil: 'load' });
      await settle(cust.page, 2500);
      const badge = cust.page.getByTestId(`bulletin-official-institution-badge-${repBulletinId}`);
      await badge.scrollIntoViewIfNeeded();
      await badge.waitFor({ timeout: 20_000 });

      const chip = cust.page.getByTestId(`bulletin-linked-entity-chip-${repBulletinId}`);
      await chip.getByRole('link', { name: /View on Map/i }).click();
      await cust.page.waitForURL((u) => u.pathname === '/explore' && u.searchParams.get('civic') === civicListingId, { timeout: 30_000 });
      await cust.page.getByTestId('civic-summary-modal').waitFor({ timeout: 30_000 });
      const alertVisible = await cust.page.getByTestId('civic-live-alert').isVisible().catch(() => false);
      const fullDetailsCount = await cust.page.getByTestId('civic-summary-modal').getByRole('link', { name: /Full Details/i }).count();
      if (fullDetailsCount > 0) {
        finding(CH, 'P1', 'CivicSummaryModal shows Full Details button', `count=${fullDetailsCount}`);
      }
      dbcheck(CH, 'Official badge routes to /explore?civic=<id> with alert & 0 Full Details', alertVisible && fullDetailsCount === 0, `alert=${alertVisible} fullDetails=${fullDetailsCount}`);
      return `/bulletin badge -> /explore?civic=${civicListingId}`;
    } finally {
      await cust.close();
    }
  }, { severityOnFail: 'P1' });

  await step(CH, '/listing/<civicId> redirects cleanly to /explore?civic=<id> with 0 Full Details button', async () => {
    if (!civicListingId) throw new Error('BLOCKED: no civic listing');
    const custPub = await actorFor(browser, CH, 'custPrimary', { viewport: 'mobile' });
    try {
      await custPub.page.goto(`/listing/${civicListingId}`, { waitUntil: 'load' });
      await custPub.page.waitForURL((u) => u.pathname === '/explore' && u.searchParams.get('civic') === civicListingId, { timeout: 30_000 });
      await custPub.page.getByTestId('civic-summary-modal').waitFor({ timeout: 30_000 });
      const alertVisible = await custPub.page.getByTestId('civic-live-alert').isVisible().catch(() => false);
      const fullDetailsCount = await custPub.page.getByTestId('civic-summary-modal').getByRole('link', { name: /Full Details/i }).count();
      dbcheck(CH, '/listing/<civicId> redirects to /explore?civic=<id> with alert & 0 Full Details', alertVisible && fullDetailsCount === 0, `alert=${alertVisible} fullDetails=${fullDetailsCount}`);
      expect(fullDetailsCount).toBe(0);
      return `redirected cleanly with alert=${alertVisible}`;
    } finally {
      await custPub.close();
    }
  }, { severityOnFail: 'P1' });

  // ── 3. advertiser.sub.e2e and advertiser.payper.e2e publish, edit, and delete commercial bulletins ──
  await step(CH, 'advertiser.sub.e2e activates advertiser_bulletin_starter & publishes/edits/deletes commercial bulletin', async () => {
    const adv = await actorFor(browser, CH, 'advertiserSub', { viewport: 'desktop' });
    try {
      await adv.page.goto('/workspace/advertiser', { waitUntil: 'load' });
      await settle(adv.page, 2000);

      // Check if subscription is already active; if not, subscribe via Plans tab -> UPI -> HM approve
      const activeSubs = await rows<{ id: string }>('user_subscriptions', 'id', (q) =>
        q.eq('user_id', userId('advertiserSub')).in('status', ['active', 'trialing'])
      );
      if (!activeSubs.length) {
        await adv.page.getByRole('button', { name: /Plans & Pay-Per Passes/i }).first().click();
        await settle(adv.page, 1200);
        const starterCard = adv.page.locator('div', { hasText: /Bulletin Advertiser Starter/i }).filter({ has: adv.page.getByRole('button', { name: /Subscribe via UPI/i }) }).first();
        await starterCard.getByRole('button', { name: /Subscribe via UPI/i }).first().click();
        await settle(adv.page, 400);
        await confirmDialog(adv.page);
        await adv.page.getByTestId('universal-payment-modal').waitFor({ timeout: 30_000 });
        await submitManualUpi(adv.page);
        await settle(adv.page, 1000);

        const intent = await latestIntent(userId('advertiserSub'));
        if (!intent) throw new Error('No payment_intent created for advertiserSub');
        const hm = await actorFor(browser, CH, 'hubmgr', { viewport: 'desktop' });
        try {
          await openHubPanel(hm, 'payments');
          await hm.page.getByTestId(`hub-payment-approve-${intent.id}`).waitFor({ timeout: 30_000 });
          await hm.page.getByTestId(`hub-payment-approve-${intent.id}`).click();
          await settle(hm.page, 400);
          await confirmDialog(hm.page);
          await settle(hm.page, 2500);
        } finally {
          await hm.close();
        }
        await adv.page.reload({ waitUntil: 'load' });
        await settle(adv.page, 2000);
      }

      await adv.page.getByRole('button', { name: /My Bulletins/i }).first().click();
      await settle(adv.page, 1200);
      await adv.page.getByTestId('shared-bulletin-open-composer-btn').click();
      await fillBulletinAndSubmit(adv, {
        title: subBulletinTitle,
        body: 'Weekend coaching batch open for Class 10 & 12 Science in New Lamka.',
        categoryLabel: 'Announcement',
      });
      await settle(adv.page, 2000);

      const [bul] = await rows<{ id: string; title: string }>('bulletins', 'id,title', (q) =>
        q.eq('author_id', userId('advertiserSub')).eq('title', subBulletinTitle).order('created_at', { ascending: false }).limit(1)
      );
      if (!bul) throw new Error('subscribed advertiser bulletin not created');

      // Edit
      await adv.page.getByRole('button', { name: /My Bulletins/i }).first().click().catch(() => {});
      await settle(adv.page, 1000);
      const card = adv.page.getByTestId(`shared-bulletin-card-${bul.id}`).or(adv.page.locator('tr', { hasText: subBulletinTitle })).first();
      await card.getByRole('button', { name: /^Edit$/i }).click();
      await fillBulletinAndSubmit(adv, {
        title: subBulletinEditedTitle,
        body: 'Weekend coaching batch open for Class 10 & 12 Science in New Lamka (updated timings).',
      });
      await settle(adv.page, 1500);
      const [edited] = await rows<{ title: string }>('bulletins', 'title', (q) => q.eq('id', bul.id));
      dbcheck(CH, 'advertiser.sub edited commercial bulletin', edited?.title === subBulletinEditedTitle, edited?.title || '');

      // Delete
      const editedCard = adv.page.getByTestId(`shared-bulletin-card-${bul.id}`).or(adv.page.locator('tr', { hasText: subBulletinEditedTitle })).first();
      await editedCard.getByRole('button', { name: new RegExp(`Delete`, 'i') }).click();
      await settle(adv.page, 400);
      await confirmDialog(adv.page);
      await settle(adv.page, 1500);
      const remaining = await rows<{ id: string }>('bulletins', 'id', (q) => q.eq('id', bul.id));
      dbcheck(CH, 'advertiser.sub deleted commercial bulletin', remaining.length === 0, `remaining=${remaining.length}`);
      return `sub bulletin publish→edit→delete OK`;
    } finally {
      await adv.close();
    }
  }, { severityOnFail: 'P1' });

  await step(CH, 'advertiser.payper.e2e publishes via Pay-Per Pass, gets approved, edits & deletes commercial bulletin', async () => {
    const adv = await actorFor(browser, CH, 'advertiserPayPer', { viewport: 'desktop' });
    try {
      await adv.page.goto('/workspace/advertiser', { waitUntil: 'load' });
      await settle(adv.page, 2000);
      await adv.page.getByRole('button', { name: /My Bulletins/i }).first().click();
      await settle(adv.page, 1200);
      await adv.page.getByTestId('shared-bulletin-open-composer-btn').click();
      // Verify known P1: Advertisement ('ad') triggers bulletins_category_check 400, then complete Pay-Per flow using 'Notice'
      const adResP = adv.page.waitForResponse((r) => r.url().includes('/rest/v1/bulletins') && r.request().method() === 'POST', { timeout: 15_000 }).catch(() => null);
      await fillBulletinAndSubmit(adv, {
        title: payPerBulletinTitle,
        body: 'Flash clearance sale at Tedim Road Bazar stall this Saturday only.',
        categoryLabel: 'Advertisement',
      });
      const adRes = await adResP;
      if (adRes && adRes.status() >= 400) {
        const s = await shot(adv.page, '06_bulletin_ad_category_400');
        finding(CH, 'P1', 'BulletinComposerModal "Advertisement" category sends invalid "ad" value (HTTP 400)', `POST /rest/v1/bulletins returned ${adRes.status()} — BULLETIN_CATEGORY_OPTIONS uses value: "ad" while bulletins_category_check only allows "advertisement".`, { file: 'components/bulletin/BulletinComposerModal.tsx', shot: s });
        // Switch category to Notice in the still-open modal and re-submit to exercise Pay-Per checkout + edit + delete
        const dlg = adv.page.locator('[role="dialog"][aria-modal="true"]').filter({ visible: true }).last();
        await dlg.getByRole('button', { name: /^Notice$/i }).first().click();
        await dlg.locator('button[type="submit"]').first().click();
        await settle(adv.page, 600);
        await confirmDialog(adv.page);
      }
      await settle(adv.page, 1500);

      // PayPerCheckoutModal opens directly with Manual UPI / Counter options inside its FormModal
      const payPerDlg = adv.page.locator('[role="dialog"][aria-modal="true"]').filter({ hasText: /Pay-Per Publish|Select Payment Method/i }).last();
      await payPerDlg.waitFor({ timeout: 30_000 });
      const utrInput = payPerDlg.getByPlaceholder('e.g., 432918472910');
      if (!(await utrInput.isVisible().catch(() => false))) {
        const upiBtn = payPerDlg.getByRole('button', { name: /Direct UPI Transfer/i }).first();
        if (await upiBtn.isVisible().catch(() => false)) await upiBtn.click();
      }
      if (await utrInput.isVisible().catch(() => false)) {
        const { fakeUtr } = await import('./helpers/fixtures');
        await utrInput.fill(fakeUtr());
      } else {
        const manualBtn = payPerDlg.getByRole('button', { name: /Office \/ Counter Desk Payment/i }).first();
        if (await manualBtn.isVisible().catch(() => false)) await manualBtn.click();
      }
      await payPerDlg.locator('button[type="submit"]').first().click();
      await confirmDialog(adv.page);
      await settle(adv.page, 2500);

      const intent = await latestIntent(userId('advertiserPayPer'));
      const [ppo] = await rows<{ id: string; status: string }>('pay_per_orders', 'id,status', (q) =>
        q.eq('user_id', userId('advertiserPayPer')).order('created_at', { ascending: false }).limit(1)
      );
      payPerIntentId = intent?.id || '';
      payPerOrderId = ppo?.id || '';
      dbcheck(CH, 'advertiser.payper order pending verification', !!payPerOrderId || !!payPerIntentId, JSON.stringify({ payPerIntentId, payPerOrderId }));

      // Approve via Superadmin Pay-Per Orders (or Hub Manager if pay_per_order)
      if (payPerOrderId) {
        const sa = await superadminActor(browser, CH);
        try {
          await sa.page.goto('/admin?tab=pay_per_orders', { waitUntil: 'load' });
          await settle(sa.page, 2500);
          const approve = sa.page.getByRole('button', { name: /Approve & Activate/i }).filter({ visible: true }).first();
          await approve.waitFor({ timeout: 30_000 });
          await approve.click();
          await settle(sa.page, 400);
          if (await sa.page.locator('[role="alertdialog"]').filter({ visible: true }).count()) {
            await confirmDialog(sa.page);
          }
          await settle(sa.page, 2000);
        } finally {
          await sa.close();
        }
      }

      await adv.page.reload({ waitUntil: 'load' });
      await settle(adv.page, 2000);
      await adv.page.getByRole('button', { name: /My Bulletins/i }).first().click().catch(() => {});
      await settle(adv.page, 1000);
      const [bul] = await rows<{ id: string; status: string }>('bulletins', 'id,status', (q) =>
        q.eq('author_id', userId('advertiserPayPer')).eq('title', payPerBulletinTitle).order('created_at', { ascending: false }).limit(1)
      );
      if (!bul) throw new Error('payper bulletin missing in DB');

      // Edit
      const card = adv.page.getByTestId(`shared-bulletin-card-${bul.id}`).or(adv.page.locator('tr', { hasText: payPerBulletinTitle })).first();
      await card.getByRole('button', { name: /^Edit$/i }).click();
      await fillBulletinAndSubmit(adv, {
        title: payPerBulletinEditedTitle,
        body: 'Flash clearance sale at Tedim Road Bazar stall (updated timings).',
      });
      await settle(adv.page, 1500);
      const [edited] = await rows<{ title: string }>('bulletins', 'title', (q) => q.eq('id', bul.id));
      dbcheck(CH, 'advertiser.payper edited commercial bulletin', edited?.title === payPerBulletinEditedTitle, edited?.title || '');

      // Delete
      const editedCard = adv.page.getByTestId(`shared-bulletin-card-${bul.id}`).or(adv.page.locator('tr', { hasText: payPerBulletinEditedTitle })).first();
      await editedCard.getByRole('button', { name: /Delete/i }).click();
      await settle(adv.page, 400);
      await confirmDialog(adv.page);
      await settle(adv.page, 1500);
      const remaining = await rows<{ id: string }>('bulletins', 'id', (q) => q.eq('id', bul.id));
      dbcheck(CH, 'advertiser.payper deleted commercial bulletin', remaining.length === 0, `remaining=${remaining.length}`);
      return `payper bulletin publish→edit→delete OK`;
    } finally {
      await adv.close();
    }
  }, { severityOnFail: 'P1' });

  // ── 4. cust.primary.e2e submits Civic Correction Report; Hub Manager approves ──
  await step(CH, 'cust.primary.e2e submits Civic Correction Report in CivicSummaryModal & Hub Manager approves it', async () => {
    if (!civicListingId) throw new Error('BLOCKED: no civic listing');
    const cust = await actorFor(browser, CH, 'custPrimary', { viewport: 'mobile' });
    try {
      await cust.page.goto(`/explore?civic=${civicListingId}`, { waitUntil: 'load' });
      const modal = cust.page.getByTestId('civic-summary-modal');
      await modal.waitFor({ timeout: 30_000 });
      await modal.getByTestId('civic-toggle-report-btn').click();
      await settle(cust.page, 500);
      await modal.getByPlaceholder(/Share the corrected phone number/i).fill(`${RUN_TAG} Counter closes at 4:30 PM on Saturdays.`);
      await modal.getByRole('button', { name: /Submit Update/i }).click();
      await confirmDialog(cust.page, /Confirm & Submit/i);
      await modal.getByText(/Thank you! Your update has been sent/i).waitFor({ timeout: 20_000 });
    } finally {
      await cust.close();
    }

    const [repRow] = await rows<{ id: string; status: string }>('civic_correction_reports', 'id,status', (q) =>
      q.eq('listing_id', civicListingId).order('created_at', { ascending: false }).limit(1)
    );
    if (!dbcheck(CH, 'civic correction report pending', repRow?.status === 'pending', JSON.stringify(repRow ?? null))) {
      throw new Error(`correction report state=${JSON.stringify(repRow ?? null)}`);
    }

    const hm = await actorFor(browser, CH, 'hubmgr', { viewport: 'desktop' });
    try {
      await openHubPanel(hm, 'civic');
      await hm.page.getByTestId('civic-subtab-corrections').click();
      await settle(hm.page, 1200);
      const row = hm.page.locator('tr', { hasText: `${RUN_TAG} Counter closes at 4:30 PM` }).first();
      await row.waitFor({ timeout: 30_000 });
      await row.getByRole('button', { name: /^Approve$/i }).click();
      const reviewDlg = hm.page.locator('[role="dialog"][aria-label="Review Correction Report"]').last();
      await reviewDlg.waitFor();
      await reviewDlg.locator('textarea').fill('Verified Saturday timing update.');
      await reviewDlg.getByRole('button', { name: /Confirm Approval/i }).click();
      await confirmDialog(hm.page, /Approve Correction/i);
      await settle(hm.page, 2000);

      const [approvedRow] = await rows<{ status: string }>('civic_correction_reports', 'status', (q) => q.eq('id', repRow.id));
      if (!dbcheck(CH, 'civic correction report approved', approvedRow?.status === 'approved', JSON.stringify(approvedRow))) {
        throw new Error(`correction approval state=${approvedRow?.status}`);
      }
      return `report=${repRow.id} approved`;
    } finally {
      await hm.close();
    }
  }, { severityOnFail: 'P1' });

  flow(CH, 'chapter 06 complete', 'PASS', `civic=${civicListingId}`);
  void sb;
});
