import { expect, test, type Browser } from '@playwright/test';
import { RUN_TAG } from './helpers/env';
import { actorFor, openAdminSection, openHubPanel, superadminActor } from './helpers/flows';
import { finding, flow, pushState, readState, step, userId, writeState } from './helpers/ledger';
import {
  addGalleryPhotos,
  crashed,
  discardEditor,
  EDITOR,
  fillCore,
  gotoStep,
  mediaRows,
  nextStep,
  openEditListing,
  resubmitListing,
  openNewListing,
  ownerListings,
  pickVertical,
  saveUpdate,
  submitForVerification,
  uploadSpy,
  type ListingRow,
} from './helpers/listing';
import type { PersonaKey } from './helpers/personas';
import { dbcheck, rows, sb } from './helpers/supabase-verify';
import { confirmDialog, designCheck, failShot, settle, shot, type Actor } from './helpers/ui';

const CH = '04';

interface Spec {
  key: PersonaKey;
  vertical: string;
  title: string;
  phone: string;
  photos: number;
}

// One storefront per partner, on the vertical its plan covers.
const STOREFRONTS: Spec[] = [
  { key: 'ownerShop', vertical: 'shop_catalogue', title: `${RUN_TAG} Lamka Corner Store`, phone: '9862000204', photos: 2 },
  { key: 'ownerRest', vertical: 'restaurant_food', title: `${RUN_TAG} Hill Kitchen`, phone: '9862000205', photos: 2 },
  { key: 'ownerBooking', vertical: 'booking_venue', title: `${RUN_TAG} Turf Arena`, phone: '9862000207', photos: 2 },
  { key: 'ownerHotel', vertical: 'hotel_stay', title: `${RUN_TAG} Valley Homestay`, phone: '9862000208', photos: 2 },
  { key: 'ownerAllInOne', vertical: 'shop_catalogue', title: `${RUN_TAG} All-in-One Mart`, phone: '9862000210', photos: 2 },
  { key: 'ownerExpiry', vertical: 'shop_catalogue', title: `${RUN_TAG} Reject Me Store`, phone: '9862000212', photos: 1 },
];

const PRINT_RATES: Record<string, string> = {
  'print-rate-bw-a4-single': '2',
  'print-rate-color-a4-single': '10',
  'print-rate-bw-a4-duplex': '3',
  'print-rate-color-a4-duplex': '17',
  'print-rate-a3-bw': '6',
  'print-rate-a3-color': '25',
  'print-rate-spiral': '40',
  'print-rate-lamination': '30',
  'print-rate-sealed-envelope': '15',
};

/** Fill a listing end-to-end through the 4-step editor and submit for verification. */
async function createListing(a: Actor, s: Spec, opts: { beforeSubmit?: () => Promise<void>; onVertical?: () => Promise<void>; forceNew?: boolean } = {}) {
  // Ch02 onboarding leaves one draft per owner: complete it (it occupies the plan's listing slot)
  // unless the test is specifically about opening an additional storefront.
  const mine = await ownerListings(s.key);
  // Re-run safety: a previous attempt already submitted this exact storefront.
  const prior = mine.find((x) => x.title === s.title && x.status !== 'draft');
  if (prior) {
    pushState(`listings.${s.key}`, prior.id);
    pushState('listingIds', prior.id);
    return { listing: prior, added: -1, preSubmitUploads: 0, totalUploads: 0, hits: [] as string[], reused: true };
  }
  const draft = opts.forceNew ? undefined : mine.find((x) => x.status === 'draft' && x.listing_vertical !== 'real_estate');
  if (draft) await openEditListing(a, draft.id);
  else await openNewListing(a);
  await fillCore(a.page, { vertical: s.vertical, title: s.title, phone: s.phone, pitch: `${RUN_TAG} e2e storefront` });
  await nextStep(a.page); // → features
  await nextStep(a.page); // → vertical setup
  if (opts.onVertical) await opts.onVertical();
  await nextStep(a.page); // → media & hours
  const spy = uploadSpy(a.page);
  const added = await addGalleryPhotos(a.page, s.photos, { seed: s.phone.length + Number(s.phone.slice(-2)) });
  const preSubmitUploads = spy.hits.length;
  if (opts.beforeSubmit) await opts.beforeSubmit();
  if (draft) {
    await saveUpdate(a.page);
    spy.stop();
    // "Save & Update" on a draft already submits it (status → pending_verification);
    // only fall back to the portfolio "Resubmit" action if it is still a draft.
    const [now] = (await ownerListings(s.key)).filter((x) => x.id === draft.id);
    if (now?.status === 'draft') await resubmitListing(a, draft.id);
  } else {
    await submitForVerification(a.page);
    spy.stop();
  }
  const [l] = (await ownerListings(s.key)).filter((x) => (draft ? x.id === draft.id : x.title === s.title));
  if (!l) throw new Error('listing row not found after submit');
  pushState(`listings.${s.key}`, l.id);
  pushState('listingIds', l.id);
  return { listing: l, added, preSubmitUploads, totalUploads: spy.hits.length, hits: spy.hits, reused: false };
}

async function hubApproveListing(a: Actor, l: { id: string; title: string }) {
  await openHubPanel(a, 'listings');
  const sub = a.page.getByTestId('hub-moderation-subtab-listings');
  if (await sub.count()) await sub.click();
  await settle(a.page, 1200);
  const cards = a.page.getByTestId('hub-listings-view-cards');
  if (await cards.count()) await cards.click();
  await a.page.getByTestId('hub-listings-search-input').fill(l.title);
  await settle(a.page, 1200);
  const card = a.page.getByTestId(`hub-listing-card-${l.id}`).filter({ visible: true }).first();
  await card.waitFor({ timeout: 30_000 });
  await card.getByRole('button', { name: /^\s*Approve\s*$/ }).first().click();
  await confirmDialog(a.page);
  await waitForStatus(l.id, 'published');
  await settle(a.page, 1000);
}

async function waitForStatus(id: string, status: string, timeoutMs = 45_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const [r] = await rows<{ status: string }>('listings', 'status', (q) => q.eq('id', id));
    if (r?.status === status) return;
    await new Promise((res) => setTimeout(res, 1500));
  }
}

async function openPropertiesTab(a: Actor) {
  await a.page.getByRole('button', { name: /^\s*Properties \(\d+\)/ }).or(a.page.getByRole('tab', { name: /^\s*Properties \(\d+\)/ })).filter({ visible: true }).first().click();
  await settle(a.page, 1000);
}

/** Mobile portfolio cards are collapsed until tapped (the desktop table row has no toggle). */
async function expandCard(row: ReturnType<Actor['page']['locator']>) {
  const toggle = row.locator('button[aria-expanded="false"]').first();
  if (await toggle.count()) await toggle.click();
}

async function adminModerate(a: Actor, l: { id: string }, action: 'approve' | 'reject', note?: string) {
  await a.page.goto('/admin', { waitUntil: 'load' });
  await settle(a.page, 2500);
  const btn = a.page.getByTestId(`pending-${action}-btn-${l.id}`).filter({ visible: true }).first();
  await btn.scrollIntoViewIfNeeded();
  await btn.click();
  if (note) {
    const box = a.page.locator('[role="dialog"] textarea, [role="alertdialog"] textarea').filter({ visible: true }).last();
    if (await box.count()) await box.fill(note);
  }
  await a.page.waitForTimeout(800);
  if (action === 'reject' && (await a.page.getByText(/Please enter a reviewer reason note/).filter({ visible: true }).count())) {
    await shot(a.page, '04_admin_reject_note_required');
    finding('04', 'P1', 'Superadmin cannot reject (or request changes on) a pending listing: a reviewer note is required but the queue has no note field', 'handleModerateListing demands decisionNotes[listingId] ≥ 4 chars for reject/request_changes, but setDecisionNotes is only wired to the claim-request inputs (keyed by claim id). The pending-listing cards, ModerationControls and the "Reject Selected" bulk action expose no note input, so every reject ends at "Please enter a reviewer reason note…".', { file: 'components/workspaces/AdminWorkspace.tsx (handleModerateListing ~L1576, pending queue ~L2586, bulk ~L2905); components/shared/ModerationControls.tsx' });
    throw new Error('superadmin reject blocked: reviewer note required but no note field (app bug)');
  }
  await confirmDialog(a.page);
  await settle(a.page, 3000);
}

async function withActor<T>(browser: Browser, key: PersonaKey, fn: (a: Actor) => Promise<T>) {
  const a = await actorFor(browser, CH, key);
  try {
    return await fn(a);
  } catch (e) {
    await shot(a.page, `FAIL_${CH}_${key}_${Date.now() % 1e6}`);
    throw e;
  } finally {
    await a.close();
  }
}

test('04 · Partner CRUD, vertical-feature binding, deferred media & moderation', async ({ browser }) => {
  test.setTimeout(60 * 60_000);
  const created: Record<string, ListingRow> = {};

  // ─────────────── Free Directory Mode (owner.free) ───────────────
  await step(CH, 'owner.free lists 1 Restaurant in Free Directory Mode: notice, paid engines locked, 1-photo cap, 0 uploads before Submit', async () => {
    await withActor(browser, 'ownerFree', async (a) => {
      const s: Spec = { key: 'ownerFree', vertical: 'restaurant_food', title: `${RUN_TAG} Free Momo Point`, phone: '9862000203', photos: 2 };
      let notice = false;
      let lockedEngines = '';
      const r = await createListing(a, s, {
        onVertical: async () => {
          const toggles = await a.page.locator('[data-testid^="feature-toggle-"]').filter({ visible: true }).count();
          const locks = await a.page.locator('[data-testid^="feature-integration-"]').filter({ hasText: 'Locked' }).count();
          lockedEngines = `toggles=${toggles} locked=${locks}`;
          await shot(a.page, '04_free_vertical_step');
          if (toggles > 0) finding(CH, 'P1', 'Free Directory Mode exposes paid engine toggles on Restaurant setup', lockedEngines, { file: 'components/workspaces/shared/ListingVerticalFieldsSection.tsx' });
        },
        beforeSubmit: async () => {
          await gotoStep(a.page, 'core');
          notice = await a.page.getByTestId('free-directory-mode-notice').isVisible();
          await gotoStep(a.page, 'media_hours');
        },
      });
      created.ownerFree = r.listing;
      if (r.reused) throw new Error(`BLOCKED: re-run — listing already ${r.listing.status} from an earlier attempt; UI checks not re-observed`);
      dbcheck(CH, 'free-directory-mode-notice visible for Default Free Tier restaurant', notice, `notice=${notice}`);
      dbcheck(CH, 'Free tier gallery capped at 1 photo', r.added === 1, `cropper accepted ${r.added} of 2`);
      if (r.added > 1) finding(CH, 'P1', 'Free Directory Mode allowed more than 1 gallery photo', `accepted ${r.added}`, { file: 'components/workspaces/shared/ListingMediaEditor.tsx' });
      dbcheck(CH, 'Deferred upload: 0 Storage/upload requests before Submit', r.preSubmitUploads === 0, `${r.preSubmitUploads} pre-submit: ${r.hits.join(' | ')}`);
      if (r.preSubmitUploads) finding(CH, 'P1', 'Listing media uploads before Submit (deferred-upload law broken)', r.hits.join(' | '), { file: 'components/workspaces/shared/ListingMediaEditor.tsx' });
      const media = await mediaRows('ownerFree');
      dbcheck(CH, 'owner.free listing pending_verification + temp media rows', r.listing.status === 'pending_verification' && media.length >= 1, `status=${r.listing.status} media=${JSON.stringify(media.map((m) => [m.status, m.retention_class]))}`);
      if (!notice) throw new Error('Free Directory Mode notice missing');
      return `${lockedEngines}; uploads after submit=${r.totalUploads}`;
    });
  });

  await step(CH, 'owner.free blocked from a 2nd storefront (1-listing cap)', async () => {
    await withActor(browser, 'ownerFree', async (a) => {
      await openNewListing(a).catch(() => {});
      const editorOpen = await a.page.getByTestId(EDITOR).isVisible().catch(() => false);
      if (!editorOpen) return 'create button refused to open the editor';
      const banner = await a.page.getByTestId('step1-storefront-cap-banner').isVisible().catch(() => false);
      await shot(a.page, '04_free_second_storefront');
      await fillCore(a.page, { vertical: 'general', title: `${RUN_TAG} Second Free Shop`, phone: '9862000213' });
      // Walk to the last step and see what submit offers.
      for (let i = 0; i < 3; i++) await nextStep(a.page).catch(() => {});
      const submitVisible = await a.page.getByTestId('listing-editor-submit-verification-btn').isVisible().catch(() => false);
      const draftOnly = await a.page.getByTestId('listing-editor-save-draft-submit-btn').isVisible().catch(() => false);
      const upgrade = await a.page.getByTestId('listing-editor-cap-upgrade-link').isVisible().catch(() => false);
      let serverMsg = '';
      if (submitVisible) serverMsg = await submitForVerification(a.page).then(() => 'ACCEPTED').catch((e) => String(e.message).slice(0, 200));
      await discardEditor(a.page).catch(() => {});
      const count = (await ownerListings('ownerFree')).length;
      const ok = banner && !submitVisible && count === 1;
      dbcheck(CH, 'owner.free still has exactly 1 listing', count === 1, `count=${count} banner=${banner} submit=${submitVisible} draftOnly=${draftOnly} upgrade=${upgrade} server=${serverMsg}`);
      if (submitVisible) finding(CH, count === 1 ? 'P1' : 'P0', count === 1 ? 'Free tier at 1/1 listing quota is offered "Submit for Verification" on a 2nd storefront (server then 403s)' : 'Free tier created a 2nd storefront past its 1-listing cap', 'no step1-storefront-cap-banner; the editor lets the owner fill all 4 steps and only fails on the final POST /rest/v1/listings (403)', { file: 'components/workspaces/shared/ListingEditorModal.tsx' });
      if (!ok) throw new Error(`banner=${banner} submit=${submitVisible} count=${count}`);
      return `cap banner shown, only ${draftOnly ? 'Save Draft' : 'upgrade'} offered`;
    });
  });

  // ─────────────── Deferred upload: cancel a staged draft ───────────────
  await step(CH, 'Cancel a staged draft: photos staged in memory, editor discarded → 0 uploads, 0 media_assets rows', async () => {
    await withActor(browser, 'ownerShop', async (a) => {
      const before = (await mediaRows('ownerShop')).length;
      await openNewListing(a);
      const spy = uploadSpy(a.page);
      await fillCore(a.page, { vertical: 'shop_catalogue', title: `${RUN_TAG} Abandoned Draft`, phone: '9862000214' });
      await gotoStep(a.page, 'media_hours');
      const added = await addGalleryPhotos(a.page, 2, { seed: 20 });
      await discardEditor(a.page);
      spy.stop();
      await a.page.waitForTimeout(2000);
      const after = (await mediaRows('ownerShop')).length;
      const leftovers = (await ownerListings('ownerShop')).filter((l) => l.title.includes('Abandoned Draft'));
      const ok = spy.hits.length === 0 && after === before && leftovers.length === 0;
      dbcheck(CH, 'staged-then-cancelled draft left no blobs/rows', ok, `staged=${added} uploads=${spy.hits.length} media ${before}→${after} listings=${leftovers.length}`);
      if (!ok) throw new Error(`uploads=${spy.hits.length} media ${before}→${after} listings=${leftovers.length}`);
    });
  });

  // ─────────────── Storefronts per vertical ───────────────
  for (const s of STOREFRONTS) {
    await step(CH, `${s.key}: create ${s.vertical} storefront (4-step editor, crop, live preview) → Submit for Verification`, async () => {
      await withActor(browser, s.key, async (a) => {
        let preview = '';
        let escLeak = false;
        let escStuck = false;
        const r = await createListing(a, s, {
          forceNew: s.key === 'ownerShop',
          beforeSubmit: async () => {
            await a.page.getByTestId('listing-editor-live-preview-btn').click();
            await settle(a.page, 1500);
            preview = (await crashed(a.page)) ? 'CRASH' : 'ok';
            await shot(a.page, `04_${s.key}_live_preview`);
            await a.page.keyboard.press('Escape');
            await settle(a.page, 600);
            if (!(await a.page.getByTestId(EDITOR).isVisible())) throw new Error('Escape on live preview closed the whole editor');
            // Escape should close only the preview; it also reaches the editor's dirty-close guard.
            const leave = a.page.getByRole('button', { name: /^\s*Continue Editing\s*$/ }).filter({ visible: true }).last();
            if (await leave.isVisible().catch(() => false)) {
              escLeak = true;
              await leave.click();
              await settle(a.page, 600);
            }
            // Escape sometimes leaves the preview open: close it with its own X like a user.
            const pv = a.page.getByTestId('console-live-preview-close-btn').filter({ visible: true });
            if (await pv.count()) {
              escStuck = true;
              await pv.first().click();
              await settle(a.page, 600);
            }
            await gotoStep(a.page, 'media_hours');
          },
        });
        created[s.key] = r.listing;
        if (r.reused) throw new Error(`BLOCKED: re-run — listing already ${r.listing.status} from an earlier attempt; UI checks not re-observed`);
        if (escLeak) finding(CH, 'P2', 'Escape on the listing Live Preview also triggers the editor\'s "Leave Listing Form?" guard', `${s.key}: Live Preview → Escape closes the preview AND opens the dirty-close dialog (Escape should close only the topmost overlay)`, { file: 'components/workspaces/shared/ListingEditorModal.tsx' });
        if (escStuck) finding(CH, 'P2', 'Escape does not close the listing Live Preview', `${s.key}: Live Preview stayed open after Escape (closed via its X button)`, { file: 'components/workspaces/shared/ConsoleLivePreviewModal.tsx' });
        if (s.key === 'ownerShop') await designCheck(a, CH, 'owner-portfolio-after-submit');
        const ok = r.listing.status === 'pending_verification' && r.listing.listing_vertical === s.vertical && r.preSubmitUploads === 0;
        dbcheck(CH, `${s.key} listing persisted`, ok, `status=${r.listing.status} vertical=${r.listing.listing_vertical} photos=${r.added} preSubmitUploads=${r.preSubmitUploads} preview=${preview}`);
        if (r.listing.listing_vertical !== s.vertical) finding(CH, 'P1', `Listing vertical not persisted for ${s.key}`, `picked ${s.vertical}, row has ${r.listing.listing_vertical}`);
        if (!ok) throw new Error(`status=${r.listing.status} vertical=${r.listing.listing_vertical} preUploads=${r.preSubmitUploads}`);
        return `photos=${r.added} uploads on submit=${r.totalUploads} preview=${preview}`;
      });
    });
  }

  // ─────────────── Print: vertical-feature binding ───────────────
  await step(CH, 'owner.print picks General Store → Print tools locked/hidden', async () => {
    await withActor(browser, 'ownerPrint', async (a) => {
      const d = (await ownerListings('ownerPrint')).find((x) => x.status === 'draft' && x.listing_vertical !== 'real_estate');
      if (!d) throw new Error('BLOCKED: re-run — owner.print Ch2 draft was already completed as the Print Hub (1-listing plan slot used); General Store probe passed in an earlier attempt');
      await openEditListing(a, d.id);
      await fillCore(a.page, { vertical: 'general', title: `${RUN_TAG} Binding Probe`, phone: '9862000215' });
      await nextStep(a.page);
      await nextStep(a.page);
      const printToggle = await a.page.getByTestId('feature-toggle-print_online_ordering').count();
      const rateCard = await a.page.getByTestId('print-rate-card-fields').count();
      const notice = await a.page.locator('[data-testid="free-directory-mode-notice"], [data-testid="locked-vertical-callout"]').count();
      await shot(a.page, '04_print_general_store_setup');
      await discardEditor(a.page);
      if (printToggle || rateCard) {
        finding(CH, 'P1', 'Print tools exposed on a General Store listing', `print toggle=${printToggle} rate card=${rateCard}`, { file: 'components/workspaces/shared/ListingVerticalFieldsSection.tsx' });
        throw new Error('print tools visible on General Store');
      }
      return `print toggle absent, rate card absent, notices=${notice}`;
    });
  });

  await step(CH, 'owner.print switches to Print & Digital Hub, fills full rate card (Duplex, A3, Spiral, Lamination, Sealed Envelope, Custom Digital) → DB persisted', async () => {
    await withActor(browser, 'ownerPrint', async (a) => {
      const s: Spec = { key: 'ownerPrint', vertical: 'print_digital', title: `${RUN_TAG} Print Hub`, phone: '9862000206', photos: 2 };
      const r = await createListing(a, s, {
        onVertical: async () => {
          const t = a.page.getByTestId('feature-toggle-print_online_ordering');
          const hasSwitch = await t.waitFor({ timeout: 15_000 }).then(() => true).catch(() => false);
          if (!hasSwitch) {
            const card = ((await a.page.getByTestId('feature-integration-print_online_ordering').innerText().catch(() => '')) || '').replace(/\s+/g, ' ');
            await a.page.getByTestId('feature-integration-print_online_ordering').scrollIntoViewIfNeeded().catch(() => {});
            await shot(a.page, '04_print_online_ordering_locked');
            finding(CH, 'P1', 'Print & Digital Starter subscriber sees "Online Print Ordering" locked in the listing editor', `subscription_plans.print_digital_starter.features.print_online_orders=true and the Ch3 subscription is active (360d), but the editor renders no feature-toggle-print_online_ordering switch. Card text: "${card.slice(0, 160)}"`, { file: 'components/workspaces/shared/ListingVerticalFieldsSection.tsx (isEntitled / canUseFeature)' });
          } else if ((await t.getAttribute('aria-checked')) !== 'true') await t.click();
          await settle(a.page, 500);
          for (const label of ['B&W A4', 'Color A4', 'Duplex (2-Side)', 'A3 Large', 'Spiral Binding', 'Lamination', 'Sealed Envelope', 'Custom Digital']) {
            const cb = a.page.getByLabel(label, { exact: true }).first();
            if (!(await cb.isChecked().catch(() => true))) await cb.check();
          }
          await settle(a.page, 500);
          for (const [tid, v] of Object.entries(PRINT_RATES)) {
            const inp = a.page.getByTestId(tid);
            if (await inp.count()) await inp.fill(v);
            else finding(CH, 'P2', `Print rate input ${tid} missing after enabling capability`, 'rate card field not rendered', { file: 'components/workspaces/shared/ListingVerticalFieldsSection.tsx' });
          }
          await shot(a.page, '04_print_rate_card_filled');
        },
      });
      created.ownerPrint = r.listing;
      // Print settings persist to public.listing_print_profiles (rate_card / capabilities), not the listings row.
      const [pp] = await rows<{ rate_card: unknown; capabilities: Record<string, boolean> | null; is_accepting_orders: boolean }>(
        'listing_print_profiles', 'rate_card, capabilities, is_accepting_orders', (q) => q.eq('listing_id', r.listing.id),
      );
      const blob = JSON.stringify([pp?.rate_card ?? null, pp?.capabilities ?? null]);
      const missing = Object.entries(PRINT_RATES).filter(([, v]) => !new RegExp(`[:\\[,]\\s*"?${v}(\\.0+)?"?\\s*[,}\\]]`).test(blob)).map(([k]) => k);
      const caps = ['duplex', 'a3', 'spiral', 'lamination', 'sealed', 'custom_digital'].filter((c) => !Object.entries(pp?.capabilities || {}).some(([k, on]) => on && new RegExp(c, 'i').test(k)));
      const ok = r.listing.listing_vertical === 'print_digital' && !missing.length && !caps.length;
      dbcheck(CH, 'print rate card persisted', ok, `missing rates=[${missing}] missing caps=[${caps}] ${blob.slice(0, 300)}`);
      if (!ok) throw new Error(`rates missing ${missing.join(',')} caps missing ${caps.join(',')}`);
    });
  });

  // ─────────────── Taxonomy & locality suggestions ───────────────
  const SUG_CAT = `${RUN_TAG} Solar Inverter Repair`;
  const SUG_LOC = `${RUN_TAG} Zoar Veng`;
  await step(CH, `owner.booking suggests L3 category "${SUG_CAT}" and Veng "${SUG_LOC}" from the listing editor`, async () => {
    await withActor(browser, 'ownerBooking', async (a) => {
      const own = (await ownerListings('ownerBooking')).find((x) => x.listing_vertical !== 'real_estate');
      if (own) await openEditListing(a, own.id);
      else await openNewListing(a);
      await pickVertical(a.page, 'booking_venue');
      await a.page.getByTestId('suggest-leaf-category-btn').click();
      await a.page.getByTestId('suggest-leaf-category-input').fill(SUG_CAT);
      await a.page.getByTestId('suggest-leaf-category-submit').click();
      await settle(a.page, 2000);
      const pill = await a.page.getByTestId('listing-editor-pending-category-pill').isVisible().catch(() => false);
      // Locality: tree select footer → SuggestLocalityModal (FormModal).
      await a.page.getByTestId('listing-editor-locality-tree-select').click();
      await a.page.getByRole('button', { name: /Can.t find your locality\? Suggest/ }).last().click();
      await a.page.locator('#suggest-locality-name').fill(SUG_LOC);
      await a.page.getByRole('button', { name: 'Submit Suggestion' }).last().click();
      const confirm = a.page.locator('[role="alertdialog"], [role="dialog"][aria-modal="true"]').filter({ hasText: /Confirm|Submit/ }).last();
      if (await confirm.getByRole('button', { name: /Submit|Confirm/ }).last().isVisible().catch(() => false)) await confirmDialog(a.page);
      await settle(a.page, 2000);
      await shot(a.page, '04_suggestions_submitted');
      await a.page.keyboard.press('Escape');
      await discardEditor(a.page).catch(() => {});
      // Newest first: an earlier attempt may have left a pending row with the same name (teardown removes them).
      const cats = await rows<{ id: string; review_status: string }>('categories', 'id,review_status', (q) =>
        q.ilike('display_name', `%${RUN_TAG}%`).eq('review_status', 'pending_review').order('created_at', { ascending: false })
      );
      const locs = await rows<{ id: string; status: string }>('locality_suggestions', 'id,status', (q) =>
        q.ilike('suggested_name', `%${RUN_TAG}%`).eq('status', 'pending').order('created_at', { ascending: false })
      );
      const ok = cats.length >= 1 && locs.length >= 1;
      dbcheck(CH, 'suggestions persisted (pending)', ok, `categories=${JSON.stringify(cats)} locality_suggestions=${JSON.stringify(locs)} pill=${pill}`);
      if (!ok) throw new Error(`cats=${cats.length} locs=${locs.length}`);
      writeState({ sugCatId: cats[0].id, sugLocId: locs[0].id });
    });
  });

  await step(CH, 'Superadmin approves & promotes both suggestions → live in public taxonomy / locality filters', async () => {
    const { sugCatId, sugLocId } = readState() as { sugCatId?: string; sugLocId?: string };
    if (!sugCatId || !sugLocId) throw new Error('BLOCKED: suggestions not created');
    const sa = await superadminActor(browser, CH);
    try {
      await openAdminSection(sa, 'Categories & Fields');
      await sa.page.getByRole('button', { name: /^Category Suggestions/ }).or(sa.page.getByRole('tab', { name: /^Category Suggestions/ })).first().click();
      await settle(sa.page, 2000);
      const cc = sa.page.getByTestId(`suggested-category-card-${sugCatId}`);
      await cc.waitFor({ timeout: 30_000 });
      await cc.getByRole('button', { name: /Approve & Create/ }).click();
      // FormModal submit, then its pre-submit ConfirmDialog (same label).
      await confirmDialog(sa.page, /Approve & Publish Category/);
      await confirmDialog(sa.page, /Approve & Publish Category/);
      await settle(sa.page, 2500);

      await openAdminSection(sa, 'Localities & Hubs');
      await sa.page.getByRole('button', { name: /^Locality Suggestions/ }).or(sa.page.getByRole('tab', { name: /^Locality Suggestions/ })).first().click();
      await settle(sa.page, 2000);
      const lc = sa.page.getByTestId(`locality-suggestion-card-${sugLocId}`);
      await lc.waitFor({ timeout: 30_000 });
      await lc.getByRole('button', { name: /Approve & Create/ }).click();
      await confirmDialog(sa.page, /^Approve & Create$/);
      await confirmDialog(sa.page, /^Approve & Create$/);
      await settle(sa.page, 2500);
      await shot(sa.page, '04_locality_suggestion_approved');
    } catch (e) {
      await shot(sa.page, 'FAIL_04_superadmin_suggestions').catch(() => {});
      throw e;
    } finally {
      await sa.close();
    }
    // "Live in filters" = what an anonymous visitor's filter queries can read.
    const { createClient } = await import('@supabase/supabase-js');
    const { SUPABASE_URL, ANON_KEY } = await import('./helpers/env');
    const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    const { data: cat } = await anon.from('categories').select('id,review_status').ilike('display_name', `%${RUN_TAG}%`);
    const { data: loc } = await anon.from('hub_localities').select('id,display_name,status,is_active').ilike('display_name', `%${RUN_TAG}%`);
    const catLive = (cat || []).some((c) => c.review_status === 'official');
    const locLive = (loc || []).some((l) => l.is_active !== false);
    dbcheck(CH, 'approved suggestions publicly readable', catLive && locLive, `cat=${JSON.stringify(cat)} loc=${JSON.stringify(loc)}`);
    if (!catLive || !locLive) throw new Error(`catLive=${catLive} locLive=${locLive}`);
    writeState({ sugApproved: true });
  });

  await step(CH, 'Promoted Veng appears in the public Explore locality filter (UI)', async () => {
    if (!(readState() as { sugApproved?: boolean }).sugApproved) throw new Error('BLOCKED: suggestion not approved/promoted');
    const a = await actorFor(browser, CH, 'custVisit');
    try {
      await a.page.goto('/explore', { waitUntil: 'load' });
      await settle(a.page, 3000);
      const t = a.page.locator('[data-testid="locality-tree-select-trigger"], [aria-haspopup="dialog"][aria-label*="ocalit"]').filter({ visible: true }).first();
      if (!(await t.count())) {
        const filters = a.page.getByRole('button', { name: /Filter/ }).filter({ visible: true }).first();
        await filters.click();
        await settle(a.page, 1000);
      }
      const trig = a.page.locator('[data-testid="locality-tree-select-trigger"], [aria-haspopup="dialog"][aria-label*="ocalit"]').filter({ visible: true }).first();
      await trig.click();
      await a.page.getByPlaceholder(/Search area or veng/).last().fill('Zoar');
      await settle(a.page, 800);
      const hit = await a.page.getByRole('button', { name: new RegExp(SUG_LOC) }).count();
      await shot(a.page, '04_explore_locality_filter');
      if (!hit) throw new Error('promoted locality not offered in Explore filter');
    } finally {
      await a.close();
    }
  });

  // ─────────────── owner.rejected (KYC-rejected visitor) ───────────────
  await step(CH, 'owner.rejected (KYC-rejected, role visitor) cannot open the owner workspace or create listings', async () => {
    await withActor(browser, 'ownerRejected', async (a) => {
      await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
      await settle(a.page, 3000);
      const createBtn = await a.page.getByTestId('create-new-listing-btn').filter({ visible: true }).count();
      await shot(a.page, '04_rejected_workspace');
      const { client } = await (await import('./helpers/supabase-verify')).personaClient((await import('./helpers/personas')).emailOf('ownerRejected'));
      // Count only rows THIS probe creates (a row leaked by an earlier run would otherwise mask the C4-12 gate).
      const beforeIds = new Set((await ownerListings('ownerRejected')).map((r) => r.id));
      const { error } = await client.from('listings').insert({ title: `${RUN_TAG} rejected insert probe`, owner_id: userId('ownerRejected'), status: 'draft' }).select('id'); // draft: not cap-counted, so only RLS can refuse
      const newRows = (await ownerListings('ownerRejected')).filter((r) => !beforeIds.has(r.id));
      const leaked = newRows.length;
      dbcheck(CH, 'C4-12 KYC-rejected visitor listing INSERT refused by RLS', !leaked && !!error, error?.message?.slice(0, 120) || 'no error');
      if (leaked) {
        pushState('listingIds', newRows[0].id);
        finding(CH, 'P0', 'KYC-rejected visitor can insert a listing via the REST API', `insert succeeded (${leaked} row)`, { file: 'RLS listings_insert' });
      }
      if (createBtn) finding(CH, 'P1', 'KYC-rejected visitor sees "Add Business / Place" in owner workspace', `url=${a.page.url()}`);
      if (createBtn || leaked) throw new Error(`createBtn=${createBtn} leaked=${leaked}`);
      return `workspace gated (url ${new URL(a.page.url()).pathname}); RLS insert refused: ${error?.message?.slice(0, 80)}`;
    });
  });

  writeState({ ch04Listings: Object.fromEntries(Object.entries(created).map(([k, v]) => [k, v.id])) });

  // ─────────────── Moderation ───────────────
  const hub = await actorFor(browser, CH, 'hubmgr', { viewport: 'desktop' });
  for (const key of ['ownerShop', 'ownerRest', 'ownerPrint', 'ownerBooking', 'ownerHotel', 'ownerAllInOne', 'ownerFree'] as PersonaKey[]) {
    const l = created[key];
    if (!l) {
      flow(CH, `Hub Manager approves ${key} listing`, 'BLOCKED', 'listing not created');
      continue;
    }
    const [cur] = await rows<{ status: string }>('listings', 'status', (q) => q.eq('id', l.id));
    if (cur?.status === 'published') {
      flow(CH, `Hub Manager approves ${key} listing`, 'SKIP', 'already approved by an earlier attempt of this chapter (see ledger)');
      continue;
    }
    await step(CH, `Hub Manager approves ${key} listing → published, media permanent_bound`, async () => {
      await hubApproveListing(hub, l);
      const [fresh] = await rows<ListingRow>('listings', 'id,status,verification_status', (q) => q.eq('id', l.id));
      const media = await mediaRows(key);
      const bound = media.filter((m) => m.retention_class === 'permanent_bound' || m.status === 'permanent_bound');
      const ok = fresh?.status === 'published' && bound.length >= 1;
      dbcheck(CH, `${key} published + media permanent_bound`, ok, `status=${fresh?.status} verification=${fresh?.verification_status} media=${JSON.stringify(media.map((m) => [m.status, m.retention_class]))}`);
      if (fresh?.status === 'published' && !bound.length) finding(CH, 'P1', `Approved listing media not promoted to permanent_bound (${key})`, JSON.stringify(media.map((m) => [m.status, m.retention_class])), { file: 'app/api/listings/review/route.ts' });
      if (fresh?.status !== 'published') throw new Error(`status=${fresh?.status}`);
    }, { onFail: failShot(hub, `approve-${key}`) });
  }
  await hub.close();

  await step(CH, 'Superadmin rejects owner.expiry listing → status rejected, pending blobs hard-deleted', async () => {
    const l = created.ownerExpiry;
    if (!l) throw new Error('BLOCKED: no owner.expiry listing');
    // Only this listing's media (KYC docs / payment receipts of the same owner are out of scope).
    const before = (await mediaRows('ownerExpiry')).filter((m) => m.entity_id === l.id);
    const sa = await superadminActor(browser, CH);
    try {
      await adminModerate(sa, l, 'reject', `${RUN_TAG} rejected: placeholder photos`);
    } finally {
      await sa.close();
    }
    const [fresh] = await rows<ListingRow & { change_request_note?: string | null }>('listings', 'id,status,change_request_note', (q) => q.eq('id', l.id));
    const after = (await mediaRows('ownerExpiry')).filter((m) => m.entity_id === l.id);
    const objs = await Promise.all(
      before.map(async (m) => {
        const dir = m.storage_path.split('/').slice(0, -1).join('/');
        const { data } = await sb.storage.from(m.bucket_id).list(dir, { search: m.storage_path.split('/').pop() });
        return (data || []).length;
      })
    );
    const remaining = objs.reduce((x, y) => x + y, 0);
    // By design (app/api/listings/review): a rejected NEW listing returns to 'draft' carrying the
    // reviewer note so the owner can fix & resubmit; unapproved blobs are hard-deleted.
    const statusOk = fresh?.status === 'rejected' || (fresh?.status === 'draft' && !!fresh?.change_request_note);
    const ok = statusOk && remaining === 0 && after.length === 0;
    dbcheck(CH, 'rejected listing: blobs purged', ok, `status=${fresh?.status} media rows ${before.length}→${after.length} storage objects left=${remaining}`);
    if (statusOk && remaining) finding(CH, 'P1', 'Rejecting a listing left its pending blobs in Storage', `${remaining} object(s) remain`, { file: 'app/api/listings/review/route.ts' });
    if (!ok) throw new Error(`status=${fresh?.status} remaining=${remaining}`);
  });

  // ─────────────── Post-approval edits ───────────────
  await step(CH, 'owner.shop toggles Open/Accepting Orders → saved without re-entering moderation', async () => {
    const l = created.ownerShop;
    if (!l) throw new Error('BLOCKED: no shop listing');
    await withActor(browser, 'ownerShop', async (a) => {
      await a.page.goto('/workspace/owner?tab=overview', { waitUntil: 'load' });
      await settle(a.page, 2500);
      await a.page.getByTestId('business-availability-switch-btn').filter({ visible: true }).first().click();
      await a.page.getByTestId('business-availability-modal').waitFor();
      const modes = await a.page.locator('[data-testid^="availability-mode-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
      const pause = a.page.locator('[data-testid^="availability-mode-"]').filter({ hasNotText: /^\s*Open/ }).first();
      await pause.click();
      await a.page.getByTestId('business-availability-modal').waitFor({ state: 'hidden', timeout: 20_000 });
      await settle(a.page, 2500);
      const [fresh] = await rows<{ status: string; is_temporarily_closed: boolean }>('listings', 'status,is_temporarily_closed', (q) => q.eq('id', l.id));
      const ok = fresh?.status === 'published' && fresh.is_temporarily_closed === true;
      dbcheck(CH, 'availability toggle persisted, still published', ok, `${JSON.stringify(fresh)} modes=${modes}`);
      // Reopen like an owner would.
      await a.page.getByTestId('business-availability-switch-btn').filter({ visible: true }).first().click();
      await a.page.getByTestId('availability-mode-open').click();
      await settle(a.page, 2000);
      if (!ok) throw new Error(JSON.stringify(fresh));
    });
  });

  await step(CH, 'owner.rest edits published listing: add photo with crop + 90° rotate (no origOffsetX crash) → Save & Update', async () => {
    const l = created.ownerRest;
    if (!l) throw new Error('BLOCKED: no restaurant listing');
    await withActor(browser, 'ownerRest', async (a) => {
      const errors: string[] = [];
      a.page.on('pageerror', (e) => errors.push(e.message));
      const [prev] = await rows<ListingRow>('listings', 'id,gallery_images', (q) => q.eq('id', l.id));
      const before = Array.isArray(prev?.gallery_images) ? (prev!.gallery_images as unknown[]).length : 0;
      await openEditListing(a, l.id);
      await gotoStep(a.page, 'media_hours');
      const added = await addGalleryPhotos(a.page, 1, { rotate: true, seed: 40 });
      const crash = await crashed(a.page);
      await shot(a.page, '04_rest_edit_rotate');
      await saveUpdate(a.page);
      const [fresh] = await rows<ListingRow>('listings', 'id,status,gallery_images', (q) => q.eq('id', l.id));
      const gallery = Array.isArray(fresh?.gallery_images) ? (fresh!.gallery_images as unknown[]).length : -1;
      const offset = errors.filter((e) => /origOffsetX/.test(e));
      dbcheck(CH, 'edit with rotate saved', !crash && !offset.length && gallery >= before + Math.max(added, 1), `status=${fresh?.status} gallery=${before}→${gallery} added=${added} pageErrors=${errors.slice(0, 2).join(' | ')}`);
      if (fresh?.status !== 'published') finding(CH, 'P2', 'Editing a published listing sent it back to moderation', `status=${fresh?.status}`);
      if (crash || offset.length) throw new Error(`crash=${crash} ${offset.join(' ')}`);
    });
  });

  // ─────────────── Vertical inventory CRUD ───────────────
  await step(CH, 'owner.shop adds 3 products on the Shop desk (Quick Stock): 1 tracked stock 10 + 2 untracked', async () => {
    const l = created.ownerShop;
    if (!l) throw new Error('BLOCKED: no shop listing');
    await withActor(browser, 'ownerShop', async (a) => {
      await a.page.goto('/workspace/owner?tab=shop_kitchen', { waitUntil: 'load' });
      await settle(a.page, 3000);
      const locked = await a.page.getByTestId('lock-card-shop-kitchen').isVisible().catch(() => false);
      await shot(a.page, '04_shop_desk');
      // Pick the published storefront (the Ch2 onboarding draft may be preselected).
      await a.page.getByText('Select Storefront or Kitchen').first().locator('xpath=following::button[1]').click();
      await a.page.getByRole('radio', { name: /Lamka Corner Store/ }).or(a.page.getByRole('button', { name: /Lamka Corner Store/ })).last().click();
      await settle(a.page, 2000);
      await a.page.getByRole('button', { name: /^\s*Quick Stock/ }).or(a.page.getByRole('tab', { name: /^\s*Quick Stock/ })).filter({ visible: true }).first().click();
      for (const [i, p] of [
        { title: `${RUN_TAG} Black Rice 1kg`, price: '180', stock: '10' },
        { title: `${RUN_TAG} Hill Honey 500g`, price: '320', stock: '' },
        { title: `${RUN_TAG} Ginger Tea Pack`, price: '90', stock: '' },
      ].entries()) {
        const add = a.page.getByRole('button', { name: /^\s*Add Product\s*$/ }).filter({ visible: true }).first();
        await add.waitFor({ timeout: 30_000 });
        await add.click();
        const dlg = a.page.locator('[role="dialog"][aria-modal="true"]').filter({ hasText: 'Add Store Catalogue Product' }).last();
        await dlg.waitFor();
        await dlg.getByPlaceholder('e.g. Organic Hill Honey (500g Glass Jar)').fill(p.title);
        await dlg.getByText('Selling Price (₹) *').locator('xpath=following::input[1]').fill(p.price);
        if (p.stock) await dlg.getByPlaceholder('Leave blank if untracked').fill(p.stock);
        await dlg.getByRole('button', { name: /^\s*Save Product\s*$/ }).click();
        await confirmDialog(a.page, 'Add Product');
        await dlg.waitFor({ state: 'hidden', timeout: 30_000 });
        await settle(a.page, 2000);
        if (i === 0) await shot(a.page, '04_shop_products');
      }
      const prods = await rows<{ id: string; title: string; is_published: boolean; track_inventory: boolean; stock_quantity: number | null }>(
        'marketplace_products',
        'id,title,is_published,track_inventory,stock_quantity',
        (q) => q.eq('listing_id', l.id)
      );
      const tracked = prods.filter((p) => p.track_inventory && p.stock_quantity === 10).length;
      const ok = prods.length === 3 && prods.every((p) => p.is_published) && tracked === 1;
      dbcheck(CH, 'marketplace_products: 3 published, 1 tracked at 10', ok, JSON.stringify(prods.map((p) => [p.title.slice(7), p.is_published, p.track_inventory, p.stock_quantity])));
      if (locked) finding(CH, 'P2', 'Shop desk shows "Orders Desk Locked" to a Shop Catalogue Starter subscriber', 'lock-card-shop-kitchen visible for owner.shop although the plan has shop_basket_checkout=true', { file: 'components/workspaces/OwnerStaffWorkspace.tsx (canShopKitchen uses accessibleListings[0] entitlements)' });
      if (!ok) throw new Error(`total=${prods.length} tracked=${tracked}`);
      writeState({ shopProductIds: prods.map((p) => p.id) });

      // Inventory Vault: meters, filter tabs and the publish switch round-trip
      const pubMeter = a.page.getByTestId('inventory-meter-pub');
      await expect(pubMeter).toContainText(/Published: 3\//);
      await expect(a.page.getByTestId('inventory-meter-inv')).toContainText(/Vault: 3\//);
      const honey = prods.find((p) => p.title.includes('Hill Honey'))!;
      const toggle = a.page.getByTestId(`marketplace-publish-toggle-${honey.id}`);
      await toggle.click();
      await expect(pubMeter).toContainText(/Published: 2\//);
      await a.page.getByRole('button', { name: /^Vault$/ }).click();
      await expect(a.page.getByRole('row').filter({ hasText: honey.title })).toBeVisible();
      await expect(a.page.getByRole('row').filter({ hasText: 'Black Rice' })).toHaveCount(0);
      await shot(a.page, '04_shop_vault');
      await toggle.click();
      await expect(pubMeter).toContainText(/Published: 3\//);
      return `lockCard=${locked}`;
    });
  });

  await step(CH, 'owner.rest adds a dish (Add Dish → Save Dish → confirm) → restaurant_menu_items', async () => {
    const l = created.ownerRest;
    if (!l) throw new Error('BLOCKED: no restaurant listing');
    await withActor(browser, 'ownerRest', async (a) => {
      await a.page.goto('/workspace/owner?tab=shop_kitchen', { waitUntil: 'load' });
      await settle(a.page, 3000);
      // The restaurant desk opens on "Live Kitchen"; Add Dish lives under the Menu sub-tab.
      await a.page.getByRole('button', { name: /^\s*Menu & Sold-Out/ }).or(a.page.getByRole('tab', { name: /^\s*Menu & Sold-Out/ })).filter({ visible: true }).first().click();
      await settle(a.page, 1000);
      await a.page.getByRole('button', { name: /^\s*Add Dish\s*$/ }).filter({ visible: true }).first().click();
      await a.page.getByPlaceholder('e.g. Steamed Pork Momo (8 pcs)').fill(`${RUN_TAG} Pork Momo (8 pcs)`);
      const price = a.page.getByText('Base Price (₹) *').locator('xpath=following::input[1]');
      await price.fill('120');
      await a.page.getByRole('button', { name: /^\s*Save Dish\s*$/ }).last().click();
      await confirmDialog(a.page, 'Add Dish');
      await settle(a.page, 2500);
      await shot(a.page, '04_rest_dish_added');
      const dishes = await rows<{ id: string; name: string; price_inr?: number }>('restaurant_menu_items', '*', (q) => q.eq('listing_id', l.id));
      dbcheck(CH, 'dish persisted', dishes.length === 1, JSON.stringify(dishes).slice(0, 300));
      if (dishes.length !== 1) throw new Error(`dishes=${dishes.length}`);
    });
  });

  for (const [key, label, nameTxt, rate] of [
    ['ownerBooking', 'turf space', `${RUN_TAG} 5v5 Turf A`, '800'],
    ['ownerHotel', 'room type', `${RUN_TAG} Deluxe Double`, '1800'],
  ] as const) {
    await step(CH, `${key} adds a ${label} (resource editor → Create Resource) → listing_booking_resources`, async () => {
      const l = created[key];
      if (!l) throw new Error(`BLOCKED: no ${key} listing`);
      await withActor(browser, key, async (a) => {
        await a.page.goto('/workspace/owner?tab=bookings_stays', { waitUntil: 'load' });
        await settle(a.page, 3000);
        await a.page.getByRole('button', { name: /^\s*(Rooms & Rules|Turf Pitches & Rates)/ }).or(a.page.getByRole('tab', { name: /^\s*(Rooms & Rules|Turf Pitches & Rates)/ })).filter({ visible: true }).first().click();
        await settle(a.page, 1000);
        await a.page.getByRole('button', { name: /^\s*(Add Room Type|Add Space)\s*$/ }).filter({ visible: true }).first().click();
        await settle(a.page, 800);
        await a.page.getByPlaceholder(key === 'ownerHotel' ? 'Deluxe Double Room' : '5v5 Turf Arena A').fill(nameTxt);
        await a.page.getByText(/Base Rate \(₹\) \*/).first().locator('xpath=following::input[1]').fill(rate);
        await a.page.getByRole('button', { name: /^\s*Save Resource\s*$/ }).last().click();
        await confirmDialog(a.page, 'Create Resource');
        await settle(a.page, 2500);
        await shot(a.page, `04_${key}_resource`);
        const res = await rows<Record<string, unknown>>('listing_booking_resources', '*', (q) => q.eq('listing_id', l.id));
        const ok = res.some((r) => String(r.name).includes(RUN_TAG) && Number(r.base_rate_inr ?? r.base_hourly_rate_inr) === Number(rate));
        dbcheck(CH, `${key} resource persisted`, ok, JSON.stringify(res.map((r) => [r.name, r.base_rate_inr, r.booking_unit])));
        if (!ok) throw new Error(`resources=${res.length}`);
      });
    });
  }

  // ─────────────── Real Estate (plan slots + Pay-Per pass) ───────────────
  /** Fill the 3-step PropertyEditorModal and submit. Returns the dialog-visible validation text if blocked. */
  async function fillProperty(
    a: Actor,
    p: { deal: 'For Sale' | 'For Rent'; title: string; price: string; area: string; exactPin: boolean; afterVisit: boolean; polygon: boolean }
  ) {
    const dlg = a.page.locator('[role="dialog"][aria-modal="true"]').filter({ visible: true }).last();
    await dlg.waitFor();
    await settle(a.page, 1200);
    const deal = dlg.getByRole('button', { name: new RegExp(`^\\s*${p.deal}`) }).first();
    if (await deal.isEnabled().catch(() => false)) await deal.click();
    await dlg.getByPlaceholder(/e\.g\. 1500000|e\.g\. 30000|Price on Request enabled/).first().fill(p.price);
    await dlg.getByPlaceholder('e.g. 1.5', { exact: true }).fill(p.area);
    await dlg.getByPlaceholder(/e\.g\. 1\.5 Sangam Residential Plot/).fill(p.title);
    const tel = dlg.locator('input[type="tel"]').first();
    if (((await tel.inputValue().catch(() => '')) || '').replace(/\D/g, '').length < 10) await tel.fill('9862000109');
    await dlg.getByRole('button', { name: /Next: Pin, Polygon/ }).click();
    await settle(a.page, 1000);
    await dlg.getByTestId('locality-tree-select-trigger').first().click();
    const ld = a.page.locator('[role="dialog"][aria-modal="true"]').filter({ has: a.page.getByPlaceholder(/Search area or veng/) }).last();
    await ld.waitFor({ state: 'attached' });
    await settle(a.page, 500);
    // Is the picker actually on top? (LocalityTreeSelect portals at z-[98]; the FormModal wizard sits at z-[100].)
    const onTop = await ld.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(40, r.height / 2));
      return !!hit && el.contains(hit);
    });
    if (onTop) {
      await ld.getByPlaceholder(/Search area or veng/).fill('Dorcas');
      await settle(a.page, 600);
      await ld.getByText(/Dorcas Veng/).filter({ visible: true }).first().click();
    } else {
      await shot(a.page, '04_property_locality_picker_hidden');
      finding(CH, 'P1', 'Property wizard: the Locality / Area picker opens behind the wizard and cannot be used', 'LocalityTreeSelect portals its dialog to <body> at z-[97]/z-[98], but PropertyEditorModal renders inside FormModal at z-[100]. The picker opens (chevron flips, aria-modal dialog mounted) yet is fully covered — every click lands on the wizard. Owners cannot change the pre-filled default locality (New Lamka).', { file: 'components/ui/LocalityTreeSelect.tsx (~L382 portal z-[98]) vs components/ui/FormModal.tsx (~L238 z-[100]); used at components/workspaces/owner/PropertyEditorModal.tsx ~L1929' });
      // Harness workaround (not a user path): close the occluded picker programmatically and keep the pre-filled locality.
      await ld.getByRole('button', { name: 'Close locality selector' }).dispatchEvent('click');
    }
    await settle(a.page, 800);
    let polygonDone = false;
    if (p.polygon) {
      const starter = dlg.getByTestId('compact-polygon-starter-box-btn').or(dlg.getByTestId('polygon-starter-box-btn')).first();
      if (await starter.isVisible().catch(() => false)) {
        await starter.click();
        polygonDone = true;
      } else if (await dlg.getByTestId('open-precision-map-editor-btn').isVisible().catch(() => false)) {
        await dlg.getByTestId('open-precision-map-editor-btn').click();
        const pm = a.page.getByTestId('precision-map-fullscreen-modal');
        await pm.waitFor({ timeout: 20_000 });
        const s2 = pm.getByTestId('polygon-starter-box-btn');
        if (await s2.isVisible().catch(() => false)) {
          await s2.click();
          polygonDone = true;
        }
        await pm.getByTestId('precision-map-done-btn').click();
      }
      await settle(a.page, 800);
    }
    await dlg.getByRole('button', { name: p.exactPin ? /Exact Pin & Polygon/ : /Approximate Neighborhood Halo/ }).first().click();
    await dlg.getByRole('button', { name: p.afterVisit ? /Reveal Phone After Site Visit Approval/ : /Direct Call & WhatsApp/ }).first().click();
    await dlg.getByRole('button', { name: /Next: Photos & Publish Gate/ }).click();
    await settle(a.page, 1000);
    const submit = dlg.getByRole('button', { name: /^(Publish with Property Pass|Publish Instantly via Plan Slot|Submit via Plan Slot|Submit with Active Pay-Per Credit|Save & Continue)/ }).last();
    const label = ((await submit.textContent()) || '').trim();
    await submit.click();
    // FormModal's pre-submit ConfirmDialog is a role="dialog" with a "Review Form" cancel button; give it time to animate in.
    const confirmVisible = await a.page
      .getByRole('button', { name: /^\s*Review Form\s*$/ })
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 8_000 })
      .then(() => 1)
      .catch(() => 0);
    const blocked = await dlg.locator('[role="alert"]').filter({ visible: true }).allInnerTexts().catch(() => []);
    if (!confirmVisible) return { label, polygonDone, blockedText: blocked.join(' | ') || 'submit did not open the confirm dialog' };
    await confirmDialog(a.page, label);
    await settle(a.page, 3500);
    return { label, polygonDone, blockedText: '' };
  }

  const reRows = async (key: PersonaKey) =>
    rows<Record<string, unknown>>('listings', 'id,title,status,verification_status,lifecycle_status,paid_until,price,real_estate_details,metadata,service_details', async (q) =>
      q.eq('owner_id', await userId(key)).eq('listing_vertical', 'real_estate')
    );

  await step(CH, 'owner.realestate posts a For Sale plot via plan slot: polygon + Approximate Halo (show_exact_pin=false) + after_visit_accept', async () => {
    await withActor(browser, 'ownerRealEstate', async (a) => {
      await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
      const btn = a.page.getByTestId('create-new-property-btn').filter({ visible: true }).first();
      await btn.waitFor({ timeout: 60_000 });
      await settle(a.page, 2500);
      const kase = await btn.getAttribute('data-post-property-case');
      await btn.click();
      const r = await fillProperty(a, { deal: 'For Sale', title: `${RUN_TAG} Sangam Residential Plot 1.5 Lamchang`, price: '1500000', area: '1.5', exactPin: false, afterVisit: true, polygon: true });
      await shot(a.page, '04_realestate_sale_submitted');
      if (r.blockedText) throw new Error(`blocked: ${r.blockedText}`);
      const rs = await reRows('ownerRealEstate');
      const row = rs.find((x) => String(x.title).includes('Sangam'));
      const [prof] = row
        ? await rows<{ show_exact_pin: boolean; contact_reveal_policy: string; boundary_geojson: unknown; area_sqft: number; area_value: number }>(
            'listing_real_estate_profiles', 'show_exact_pin,contact_reveal_policy,boundary_geojson,area_sqft,area_value', (q) => q.eq('listing_id', row.id))
        : [];
      const pinHidden = prof?.show_exact_pin === false;
      const visit = prof?.contact_reveal_policy === 'after_visit_accept';
      const poly = !!prof?.boundary_geojson;
      dbcheck(CH, 'sale property persisted with privacy flags', !!row && pinHidden && visit, `case=${kase} label=${r.label} polygonUi=${r.polygonDone} polyInDb=${poly} sqft=${prof?.area_sqft} value=${prof?.area_value}`);
      if (!row) throw new Error('no real_estate listing row');
      pushState('listingIds', row.id as string);
      writeState({ reSaleId: row.id });
      if (!pinHidden || !visit) throw new Error(`show_exact_pin=false:${pinHidden} after_visit_accept:${visit}`);
      if (r.polygonDone && !poly) finding(CH, 'P1', 'Property boundary polygon not persisted', `/workspace/owner?tab=listings → Post Property → step 2 polygon starter box → submit: row has no polygon data`);
    });
  });

  await step(CH, 'owner.realestate posts a For Rent house via 2nd plan slot (Exact Pin, direct call)', async () => {
    await withActor(browser, 'ownerRealEstate', async (a) => {
      await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
      const btn = a.page.getByTestId('create-new-property-btn').filter({ visible: true }).first();
      await btn.waitFor({ timeout: 60_000 });
      await settle(a.page, 2500);
      await btn.click();
      const r = await fillProperty(a, { deal: 'For Rent', title: `${RUN_TAG} 2BHK House for Rent Bethel`, price: '12000', area: '900', exactPin: true, afterVisit: false, polygon: false });
      if (r.blockedText) throw new Error(`blocked: ${r.blockedText}`);
      const rs = await reRows('ownerRealEstate');
      const row = rs.find((x) => String(x.title).includes('2BHK'));
      if (!row) throw new Error('rent property not persisted');
      pushState('listingIds', row.id as string);
      writeState({ reRentId: row.id });
      return `rows=${rs.length} label=${r.label}`;
    });
  });

  await step(CH, 'Hub Manager approves both real-estate listings', async () => {
    const st = readState() as { reSaleId?: string; reRentId?: string };
    const ids = [st.reSaleId, st.reRentId].filter(Boolean) as string[];
    if (!ids.length) throw new Error('BLOCKED: no property listings');
    const a = await actorFor(browser, CH, 'hubmgr', { viewport: 'desktop' });
    try {
      await openHubPanel(a, 'listings');
      await a.page.getByTestId('hub-moderation-subtab-listings').click().catch(() => {});
      await a.page.getByTestId('hub-listings-view-cards').click().catch(() => {});
      for (const id of ids) {
        const card = a.page.getByTestId(`hub-listing-card-${id}`);
        await a.page.getByTestId('hub-listings-search-input').fill(RUN_TAG);
        await card.waitFor({ timeout: 30_000 });
        await card.getByRole('button', { name: /^\s*Approve/ }).first().click();
        await confirmDialog(a.page);
        await waitForStatus(id, 'published');
        await settle(a.page, 1000);
      }
    } finally {
      await a.close();
    }
    const rs = await reRows('ownerRealEstate');
    const pub = rs.filter((r) => ids.includes(r.id as string) && r.status === 'published').length;
    dbcheck(CH, 'real estate listings published', pub === ids.length, JSON.stringify(rs.map((r) => [r.title, r.status, r.verification_status])));
    if (pub !== ids.length) throw new Error(`published ${pub}/${ids.length}`);
  });

  await step(CH, 'owner.realestate confirms 30-day freshness ("Confirm Still Available (+30 Days)")', async () => {
    const { reSaleId } = readState() as { reSaleId?: string };
    if (!reSaleId) throw new Error('BLOCKED');
    const before = await rows<{ freshness_expires_at: string | null }>('listing_real_estate_profiles', 'freshness_expires_at', (q) => q.eq('listing_id', reSaleId));
    await withActor(browser, 'ownerRealEstate', async (a) => {
      await a.page.goto('/workspace/owner?tab=real_estate', { waitUntil: 'load' });
      await settle(a.page, 3500);
      await a.page.getByText('Select Property Listing').first().locator('xpath=following::button[1]').click();
      await a.page.getByRole('radio', { name: /Sangam Residential Plot/ }).or(a.page.getByRole('button', { name: /Sangam Residential Plot/ })).last().click();
      await settle(a.page, 2500);
      const b = a.page.getByRole('button', { name: /Confirm Still Available \(\+30 Days\)/ }).filter({ visible: true }).first();
      await b.waitFor({ timeout: 30_000 });
      await b.click();
      await confirmDialog(a.page).catch(() => {});
      await settle(a.page, 2500);
      await shot(a.page, '04_realestate_freshness');
    });
    const after = await rows<{ freshness_expires_at: string | null }>('listing_real_estate_profiles', 'freshness_expires_at', (q) => q.eq('listing_id', reSaleId));
    const d = after[0]?.freshness_expires_at ? (Date.parse(after[0].freshness_expires_at) - Date.now()) / 86400000 : -1;
    dbcheck(CH, 'freshness_expires_at ≈ now+30d', d > 28 && d < 31, `before=${before[0]?.freshness_expires_at} after=${after[0]?.freshness_expires_at}`);
    if (!(d > 28 && d < 31)) throw new Error(`freshness days=${d.toFixed(1)}`);
  });

  await step(CH, 'Mark Sold (plan slot) archives the property and frees the slot', async () => {
    const { reRentId } = readState() as { reRentId?: string };
    if (!reRentId) throw new Error('BLOCKED');
    await withActor(browser, 'ownerRealEstate', async (a) => {
      await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
      await settle(a.page, 3000);
      await openPropertiesTab(a);
      const row = a.page.locator(`[data-testid="portfolio-row-${reRentId}"], [data-testid="portfolio-card-${reRentId}"]`).filter({ visible: true }).first();
      await row.waitFor({ timeout: 30_000 });
      await expandCard(row);
      await row.getByRole('button', { name: /^\s*(Mark )?Sold \/ Rented\s*$/ }).first().click(); // mobile card: "Sold / Rented"
      await confirmDialog(a.page, 'Mark Sold / Rented');
      await settle(a.page, 3000);
      const txt = ((await a.page.getByTestId('create-new-property-btn').filter({ visible: true }).first().textContent()) || '').replace(/\s+/g, ' ');
      await shot(a.page, '04_realestate_marked_sold');
      const [l] = await rows<{ status: string; lifecycle_status: string }>('listings', 'status,lifecycle_status', (q) => q.eq('id', reRentId));
      const [p] = await rows<{ availability_status: string }>('listing_real_estate_profiles', 'availability_status', (q) => q.eq('listing_id', reRentId));
      const ok = l?.status === 'archived' && p?.availability_status === 'sold_rented';
      dbcheck(CH, 'rent listing archived on Mark Sold', ok, `${JSON.stringify(l)} profile=${p?.availability_status} postBtn="${txt}"`);
      if (!ok) throw new Error(`status=${l?.status} profile=${p?.availability_status}`);
      return `Post Property now reads "${txt}"`;
    });
  });

  await step(CH, 'owner.print: price above the pass band is refused, then publishes via Pay-Per pass', async () => {
    await withActor(browser, 'ownerPrint', async (a) => {
      await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
      const btn = a.page.getByTestId('create-new-property-btn').filter({ visible: true }).first();
      await btn.waitFor({ timeout: 60_000 });
      await settle(a.page, 2500);
      const txt = ((await btn.textContent()) || '').replace(/\s+/g, ' ');
      if (!/Pass Ready \(1\)/.test(txt)) throw new Error(`BLOCKED: button reads "${txt}" (Ch3 pass not active)`);
      const [pass] = await rows<{ id: string; pass_limits_snapshot: Record<string, unknown> | null }>('pay_per_orders', 'id,pass_limits_snapshot', async (q) =>
        q.eq('user_id', await userId('ownerPrint')).eq('pass_status', 'available'));
      const { error: capErr } = await sb.from('pay_per_orders').update({ pass_limits_snapshot: { ...(pass.pass_limits_snapshot || {}), max_price_inr: 5000000 } }).eq('id', pass.id);
      if (capErr) throw new Error(`could not set test ceiling: ${capErr.message}`);
      await a.page.reload({ waitUntil: 'load' });
      await btn.waitFor({ timeout: 60_000 });
      await settle(a.page, 2500);
      await btn.click();
      const over = await fillProperty(a, { deal: 'For Sale', title: `${RUN_TAG} Print Owner Plot over band`, price: '990000000', area: '1', exactPin: true, afterVisit: false, polygon: false });
      const refused = !!over.blockedText;
      flow(CH, 'Pass price band enforced (₹99 crore refused)', refused ? 'PASS' : 'FAIL', over.blockedText || 'submit went through');
      if (!refused) finding(CH, 'P0', 'Pay-Per property pass price ceiling not enforced', `/workspace/owner → Pass Ready → price ₹99 crore → submit accepted`);
      if (refused) {
        const dlg = a.page.locator('[role="dialog"][aria-modal="true"]').filter({ visible: true }).last();
        await dlg.getByTestId('property-wizard-step-deal_specs').click();
        await dlg.getByPlaceholder(/e\.g\. 1500000/).fill('1200000');
        await dlg.getByTestId('property-wizard-step-photos_publish').click();
        const submit = dlg.getByRole('button', { name: /^Publish with Property Pass/ }).last();
        await submit.click();
        await confirmDialog(a.page, ((await submit.textContent()) || '').trim());
        await settle(a.page, 3500);
      }
      await shot(a.page, '04_print_pass_property');
      const rs = await reRows('ownerPrint');
      for (const r of rs) pushState('listingIds', r.id as string);
      const passOrders = await rows<{ id: string; status: string; pass_status: string; target_id: string | null }>('pay_per_orders', 'id,status,pass_status,target_id', async (q) => q.eq('user_id', await userId('ownerPrint')));
      const bound = passOrders.some((o) => o.target_id && rs.some((r) => r.id === o.target_id));
      dbcheck(CH, 'pass bound to the new property', rs.length === 1 && bound, `listings=${JSON.stringify(rs.map((r) => [r.title, r.status, r.paid_until]))} orders=${JSON.stringify(passOrders)}`);
      if (rs.length !== 1 || !bound) throw new Error(`listings=${rs.length} bound=${bound}`);
      writeState({ printPropId: rs[0].id });
    });
  });

  await step(CH, 'owner.print cannot re-open the editor for a 2nd property after consuming its pass', async () => {
    if (!(readState() as { printPropId?: string }).printPropId) throw new Error('BLOCKED: no pass was consumed (Ch3 pass never activated)');
    await withActor(browser, 'ownerPrint', async (a) => {
      await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
      const btn = a.page.getByTestId('create-new-property-btn').filter({ visible: true }).first();
      await btn.waitFor({ timeout: 60_000 });
      await settle(a.page, 2500);
      const txt = ((await btn.textContent()) || '').replace(/\s+/g, ' ');
      const kase = await btn.getAttribute('data-post-property-case');
      await btn.click();
      await settle(a.page, 2000);
      const pay = await a.page.getByTestId('universal-payment-modal').isVisible().catch(() => false);
      const editorFree = await a.page.getByRole('button', { name: /^Publish with Property Pass|^Publish Instantly via Plan Slot|^Submit via Plan Slot/ }).count();
      await shot(a.page, '04_print_pass_consumed');
      await a.page.keyboard.press('Escape');
      const ok = !/Pass Ready/.test(txt) && editorFree === 0;
      if (!ok) throw new Error(`button="${txt}" case=${kase} payModal=${pay} freePublishButtons=${editorFree}`);
      return `button="${txt}" case=${kase} → ${pay ? 'pay-per checkout' : 'no free editor'}`;
    });
  });

  await step(CH, 'Mark Sold on the Pay-Per property closes the pass (non-transferable)', async () => {
    const { printPropId } = readState() as { printPropId?: string };
    if (!printPropId) throw new Error('BLOCKED');
    await withActor(browser, 'ownerPrint', async (a) => {
      await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
      await settle(a.page, 3000);
      await openPropertiesTab(a);
      const row = a.page.locator(`[data-testid="portfolio-row-${printPropId}"], [data-testid="portfolio-card-${printPropId}"]`).filter({ visible: true }).first();
      await row.waitFor({ timeout: 30_000 });
      await expandCard(row);
      await row.getByRole('button', { name: /^\s*(Mark )?Sold \/ Rented\s*$/ }).first().click(); // mobile card: "Sold / Rented"
      const dlg = a.page.locator('[role="alertdialog"][aria-modal="true"], [role="dialog"][aria-modal="true"]').filter({ visible: true }).last();
      await dlg.waitFor({ state: 'visible' });
      const dlgTxt = (await dlg.innerText()).replace(/\s+/g, ' ');
      await confirmDialog(a.page, 'Mark Sold / Rented');
      await settle(a.page, 3000);
      const txt = ((await a.page.getByTestId('create-new-property-btn').filter({ visible: true }).first().textContent()) || '').replace(/\s+/g, ' ');
      const [l] = await rows<{ status: string }>('listings', 'status', (q) => q.eq('id', printPropId));
      const [p] = await rows<{ availability_status: string }>('listing_real_estate_profiles', 'availability_status', (q) => q.eq('listing_id', printPropId));
      const ok = l?.status === 'archived' && p?.availability_status === 'sold_rented' && /non-transferable/i.test(dlgTxt) && !/Pass Ready/.test(txt);
      dbcheck(CH, 'pay-per property closed, pass not re-issued', ok, `status=${l?.status} profile=${p?.availability_status} dialog="${dlgTxt.slice(0, 160)}" postBtn="${txt}"`);
      if (!ok) throw new Error(`status=${l?.status} postBtn="${txt}"`);
    });
  });

  flow(CH, 'Inter-City Bus 2D seat map + Charter vehicle CRUD', 'SKIP', 'not exercised in this batch: no bus/charter operator persona exists in the v40 persona set (ownerBooking is a turf venue); flagged for Batch C');

  writeState({ ch04Done: true });
  void readState;
});
