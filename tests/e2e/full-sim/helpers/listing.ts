import type { Page, Request } from '@playwright/test';
import { photoFixture } from './fixtures';
import { userId } from './ledger';
import { rows } from './supabase-verify';
import { confirmDialog, settle, type Actor } from './ui';

export const EDITOR = 'existing-listing-editor-modal';

export interface ListingRow {
  id: string;
  title: string;
  status: string;
  listing_vertical: string | null;
  verification_status: string | null;
  gallery_images: unknown;
  cover_image: string | null;
  business_details: Record<string, unknown> | null;
  service_details: Record<string, unknown> | null;
  feature_config: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
}

export const LISTING_COLS =
  'id,title,status,listing_vertical,verification_status,gallery_images,cover_image,business_details,service_details,feature_config,metadata';

export async function ownerListings(key: string) {
  return rows<ListingRow>('listings', LISTING_COLS, (q) => q.eq('owner_id', userId(key)).order('created_at', { ascending: true }));
}

export async function mediaRows(key: string) {
  return rows<{ id: string; bucket_id: string; storage_path: string; status: string; retention_class: string | null; entity_id: string | null; is_temporary: boolean | null }>(
    'media_assets',
    'id,bucket_id,storage_path,status,retention_class,entity_id,is_temporary',
    (q) => q.eq('uploaded_by', userId(key))
  );
}

/** Counts Storage / media-upload requests a page makes (deferred-upload law). */
export function uploadSpy(page: Page) {
  const hits: string[] = [];
  const on = (r: Request) => {
    const u = r.url();
    if (r.method() !== 'GET' && (/\/storage\/v1\/object\//.test(u) || u.includes('/api/media/upload'))) hits.push(`${r.method()} ${u.slice(0, 140)}`);
  };
  page.on('request', on);
  return { hits, stop: () => page.off('request', on) };
}

/** /workspace/owner › Listings › "Add Business / Place" → editor open. */
export async function openNewListing(a: Actor) {
  await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
  await settle(a.page, 2000);
  await a.page.getByTestId('create-new-listing-btn').filter({ visible: true }).first().click();
  await a.page.getByTestId(EDITOR).waitFor({ timeout: 45_000 });
  await settle(a.page, 1200);
}

/** Opens an existing listing's editor from the owner portfolio. */
export async function openEditListing(a: Actor, listingId: string) {
  await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
  await settle(a.page, 2000);
  // Row "Edit" button has no testid: scope it to the portfolio row/card.
  await cardAction(a, listingId, /^\s*Edit( Business)?\s*$/);
  await a.page.getByTestId(EDITOR).waitFor({ timeout: 45_000 });
  await settle(a.page, 1200);
}

/** Mobile portfolio cards reveal their action row (Edit Business, Resubmit, …) after a tap. */
export async function cardAction(a: Actor, listingId: string, name: RegExp) {
  const row = a.page.locator(`[data-testid="portfolio-row-${listingId}"], [data-testid="portfolio-card-${listingId}"]`).filter({ visible: true }).first();
  await row.waitFor({ timeout: 30_000 });
  const btn = a.page.getByRole('button', { name }).filter({ visible: true }).first();
  if (!(await btn.isVisible().catch(() => false))) {
    await row.click();
    await settle(a.page, 800);
  }
  await btn.click();
}

/** Draft → pending_verification via the portfolio card's "Resubmit" action. */
export async function resubmitListing(a: Actor, listingId: string) {
  await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
  await settle(a.page, 2000);
  await cardAction(a, listingId, /^\s*(Resubmit|Submit for Verification)\s*$/);
  await confirmDialog(a.page).catch(() => {});
  await settle(a.page, 2500);
}

export async function pickVertical(page: Page, vertical: string) {
  const pill = page.getByTestId(`vertical-pill-${vertical}`);
  await pill.scrollIntoViewIfNeeded();
  await pill.click();
  await settle(page, 700);
  return (await pill.getAttribute('aria-checked')) === 'true';
}

export async function pickLocality(page: Page, name: string) {
  const trigger = page.getByTestId('listing-editor-locality-tree-select');
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  const dlg = page.getByRole('dialog', { name: /Locality \/ Veng \/ Area/ }).last();
  await dlg.waitFor();
  await dlg.getByPlaceholder(/Search area or veng/).fill(name);
  await page.waitForTimeout(500);
  await dlg.getByRole('button', { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().click();
  await settle(page, 500);
}

export interface CoreInput {
  vertical: string;
  title: string;
  phone: string;
  locality?: string;
  pitch?: string;
}

export async function fillCore(page: Page, c: CoreInput) {
  await pickVertical(page, c.vertical);
  await page.getByTestId('listing-editor-title-input').fill(c.title);
  if (c.pitch) await page.getByPlaceholder('Shown on compact search & map popups').fill(c.pitch);
  await page.getByTestId('listing-editor-phone-input-digits').fill(c.phone);
  await pickLocality(page, c.locality || 'Dorcas Veng');
}

export async function nextStep(page: Page) {
  await page.getByTestId('listing-editor-next-btn').click();
  await settle(page, 1200);
}

export async function gotoStep(page: Page, id: 'core' | 'features' | 'vertical' | 'media_hours') {
  await page.getByTestId(`editor-step-tab-${id}`).click();
  await settle(page, 900);
}

/** Gallery "+ Add 4:3 Photo" → crop modal (optional 90° rotate) → "Apply Crop to Memory" per file. */
export async function addGalleryPhotos(page: Page, n: number, opts: { rotate?: boolean; seed?: number } = {}) {
  const modal = page.getByTestId(EDITOR);
  const files = Array.from({ length: n }, (_, i) => photoFixture((opts.seed || 1) + i));
  await modal.locator('input[type="file"][multiple]').first().setInputFiles(files);
  for (let i = 0; i < n; i++) {
    const apply = page.getByRole('button', { name: /Apply Crop to Memory/ }).last();
    const ok = await apply.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false);
    if (!ok) return i; // cap reached / cropper refused
    if (opts.rotate) {
      const rotate = page.locator('input[type="range"]').last().locator('xpath=following::button[1]');
      await rotate.click().catch(() => {});
      await page.waitForTimeout(300);
    }
    await apply.click();
    await page.waitForTimeout(900);
  }
  return n;
}

export async function addCover(page: Page, seed = 7) {
  const modal = page.getByTestId(EDITOR);
  // Hidden inputs order: logo, cover, gallery (multiple), panorama (multiple).
  await modal.locator('input[type="file"]:not([multiple])').nth(1).setInputFiles(photoFixture(seed));
  const apply = page.getByRole('button', { name: /Apply Crop to Memory/ }).last();
  await apply.waitFor({ state: 'visible', timeout: 15_000 });
  await apply.click();
  await page.waitForTimeout(900);
}

/** Final step submit → ConfirmDialog → editor closes. */
export async function submitForVerification(page: Page) {
  await page.getByTestId('listing-editor-submit-verification-btn').click();
  await confirmDialog(page, 'Submit Listing for Verification');
  const closed = await page.getByTestId(EDITOR).waitFor({ state: 'detached', timeout: 90_000 }).then(() => true).catch(() => false);
  if (!closed) {
    const alerts = (await page.locator('[role="alert"]').filter({ visible: true }).allInnerTexts().catch(() => [])).join(' | ').replace(/s+/g, ' ');
    throw new Error(`editor stayed open after Submit — ${alerts.slice(0, 300) || 'no visible error'}`);
  }
  await settle(page, 1500);
}

export async function saveUpdate(page: Page) {
  await page.getByTestId('listing-editor-save-update-btn').click();
  await confirmDialog(page, 'Save & Update Listing');
  await page.getByTestId(EDITOR).waitFor({ state: 'detached', timeout: 90_000 });
  await settle(page, 1500);
}

/** Close an unsaved editor like a user: X → "Discard & Leave". */
export async function discardEditor(page: Page) {
  await page.getByTestId('listing-editor-close-btn').click();
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: /Leave Listing Form/ })).last();
  if (await dlg.isVisible().catch(() => false)) await confirmDialog(page, 'Discard & Leave');
  await page.getByTestId(EDITOR).waitFor({ state: 'detached', timeout: 20_000 });
  await settle(page, 1500);
}

/** Error-boundary / crash text visible anywhere. */
export async function crashed(page: Page) {
  return (await page.getByText(/Something went wrong|Application error|Unhandled Runtime Error|origOffsetX/i).count()) > 0;
}
