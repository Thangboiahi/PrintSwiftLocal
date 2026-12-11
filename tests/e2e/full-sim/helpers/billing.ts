import type { Page } from '@playwright/test';
import { fakeUtr, pngFixture } from './fixtures';
import { openAdminSection, openHubPanel } from './flows';
import { rows } from './supabase-verify';
import { confirmDialog, settle, type Actor } from './ui';

export type Cycle = 'monthly' | 'quarterly' | 'yearly';

export interface IntentRow {
  id: string;
  intent_code: string;
  status: string;
  purpose: string;
  reference_id: string | null;
  amount_inr: number;
  base_amount_inr: number | null;
  discount_inr: number | null;
  promo_code_id: string | null;
  upi_utr_ref: string | null;
  payment_proof_path: string | null;
  hub_id: string | null;
  created_at: string;
}

export const receiptFixture = () => pngFixture('upi-receipt', 720, 1280, [20, 160, 90]);

export async function latestIntent(userId: string, since?: string): Promise<IntentRow | undefined> {
  const [r] = await rows<IntentRow>(
    'payment_intents',
    'id,intent_code,status,purpose,reference_id,amount_inr,base_amount_inr,discount_inr,promo_code_id,upi_utr_ref,payment_proof_path,hub_id,created_at',
    (q) => {
      let x = q.eq('user_id', userId);
      if (since) x = x.gte('created_at', since);
      return x.order('created_at', { ascending: false }).limit(1);
    }
  );
  return r;
}

/** Opens /pricing, selects a billing cycle and starts checkout for a base plan or add-on. */
export async function startPricingCheckout(a: Actor, slug: string, opts: { cycle?: Cycle; addon?: boolean } = {}) {
  const { page } = a;
  await page.goto('/pricing', { waitUntil: 'load' });
  await page.getByTestId('pricing-plan-cards-grid').waitFor({ timeout: 60_000 });
  await settle(page, 800);
  if (opts.cycle) {
    const c = page.getByTestId(`pricing-cycle-${opts.cycle}`).filter({ visible: true }).first();
    await c.scrollIntoViewIfNeeded();
    await c.click();
    await settle(page, 400);
  }
  const cta = page.getByTestId(opts.addon ? `pricing-addon-cta-${slug}` : `pricing-card-cta-${slug}`).first();
  await cta.scrollIntoViewIfNeeded();
  if (await cta.isDisabled()) throw new Error(`checkout CTA for ${slug} is disabled: "${(await cta.textContent())?.trim()}"`);
  // A click that lands before hydration is silently lost: re-click until create-intent actually fires.
  for (let i = 0; i < 3; i++) {
    const req = page.waitForRequest((r) => r.url().includes('/api/payments/create-intent'), { timeout: 8_000 }).catch(() => null);
    await cta.click();
    if (await req) break;
    if (i === 2) throw new Error(`clicking ${slug} CTA never called /api/payments/create-intent`);
  }
  await page.getByTestId('universal-payment-modal').waitFor({ timeout: 90_000 });
  await settle(page, 600);
}

/** Types a promo into the UniversalPaymentModal. Returns the visible success/error text. */
export async function applyPromo(page: Page, code: string): Promise<{ ok: boolean; text: string }> {
  const modal = page.getByTestId('universal-payment-modal');
  // v40-U1: promo lives behind a collapsible chip.
  const chip = modal.getByTestId('payment-promo-chip');
  if ((await chip.count()) && (await chip.getAttribute('aria-expanded')) !== 'true') await chip.click();
  await modal.getByTestId('payment-promo-input').fill(code);
  await modal.getByTestId('payment-promo-apply-btn').click();
  const okLoc = modal.getByText(new RegExp(`${code} applied`, 'i')).first();
  const errLoc = modal.locator('[role="alert"], .text-red-600, .text-rose-600, .text-red-500').filter({ visible: true }).first();
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await okLoc.isVisible().catch(() => false)) return { ok: true, text: ((await okLoc.textContent()) || '').trim() };
    const busy = await modal.getByTestId('payment-promo-apply-btn').isDisabled().catch(() => false);
    const inputVal = await modal.getByTestId('payment-promo-input').inputValue().catch(() => code);
    if (!busy && inputVal && (await errLoc.isVisible().catch(() => false))) return { ok: false, text: ((await errLoc.textContent()) || '').trim() };
    await page.waitForTimeout(400);
  }
  return { ok: false, text: 'no promo feedback within 20s' };
}

/** Manual UPI tab → UTR + receipt screenshot → submit proof. Returns the UTR used. */
export async function submitManualUpi(page: Page, opts: { utr?: string; receipt?: boolean } = {}) {
  const modal = page.getByTestId('universal-payment-modal');
  const tab = modal.getByTestId('payment-tab-manual-upi');
  if (await tab.isVisible().catch(() => false)) await tab.click();
  const panel = modal.getByTestId('payment-panel-manual-upi');
  await panel.waitFor();
  // v40-U1 simple UPI: step 1 (QR / app pay) → "Done paying?" → step 2 (UTR + receipt).
  const next = panel.getByTestId('payment-upi-next-btn');
  if (await next.isVisible().catch(() => false)) await next.click();
  const utr = opts.utr || fakeUtr();
  await panel.getByTestId('payment-utr-input').fill(utr);
  if (opts.receipt !== false) await panel.locator('input[type="file"]').setInputFiles(receiptFixture());
  for (const cb of await panel.getByRole('checkbox').filter({ visible: true }).all()) if (!(await cb.isChecked())) await cb.check({ force: true });
  const submit = panel.getByTestId('payment-submit-proof-btn');
  const res = page.waitForResponse((r) => r.url().includes('/api/payments/submit-utr'), { timeout: 60_000 }).catch(() => null);
  await submit.click();
  const r = await res;
  if (!r) {
    const err = await modal.locator('[role="alert"], .text-rose-600, .text-red-600').filter({ visible: true }).first().textContent().catch(() => null);
    throw new Error(`submit-utr never called${err ? `: "${err.trim()}"` : ''}`);
  }
  if (!r.ok()) throw new Error(`submit-utr ${r.status()}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  // Hosts differ: /pricing closes the modal + shows a notice; others show the receipt in-modal.
  await modal
    .getByTestId('payment-confirmed-receipt')
    .or(page.getByText(/Payment proof submitted|UTR submitted|under review|pending verification/i))
    .first()
    .waitFor({ timeout: 20_000 })
    .catch(() => {});
  return utr;
}

export async function closePaymentModal(page: Page) {
  const modal = page.getByTestId('universal-payment-modal');
  if (!(await modal.isVisible().catch(() => false))) return;
  const close = modal.getByRole('button', { name: /close|done|got it/i }).filter({ visible: true }).first();
  if (await close.count()) await close.click().catch(() => {});
  else await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
}

/** Hub Manager desk › Payments › Payment Proofs: approve one intent. Throws if the row never appears. */
export async function hubApproveIntent(a: Actor, intent: IntentRow) {
  await openHubPanel(a, 'payments');
  const proofsTab = a.page.getByTestId('hub-payments-subtab-proofs');
  if (await proofsTab.count()) await proofsTab.click();
  await settle(a.page, 1500);
  // A desk left open from an earlier approval: pull the newest proofs.
  const refresh = a.page.getByTestId('hub-payments-refresh-btn').filter({ visible: true }).first();
  if (await refresh.count()) {
    await refresh.click();
    await settle(a.page, 1500);
  }
  const search = a.page.getByTestId('hub-payment-proofs-search');
  if (await search.count()) await search.fill(intent.intent_code);
  await settle(a.page, 800);
  const btn = a.page.getByTestId(`hub-payment-approve-${intent.id}`);
  await btn.waitFor({ state: 'visible', timeout: 20_000 });
  await btn.click();
  await confirmDialog(a.page, 'Approve & Confirm');
  await settle(a.page, 2500);
}

/** Superadmin › Treasury & Disputes › Payment Verification Queue: approve one intent. */
export async function adminApproveIntent(a: Actor, intent: IntentRow) {
  await openAdminSection(a, 'Treasury & Disputes');
  const tab = a.page.getByRole('tab', { name: /Payment Verification Queue/ }).filter({ visible: true }).first();
  if (await tab.count()) await tab.click();
  else await a.page.getByRole('button', { name: /Payment Verification Queue/ }).filter({ visible: true }).first().click();
  await a.page.getByTestId('admin-payment-verification-queue').waitFor();
  await a.page.getByTestId('payment-queue-search-input').fill(intent.intent_code);
  await settle(a.page, 1500);
  const btn = a.page.getByTestId(`approve-payment-intent-${intent.id}`);
  await btn.waitFor({ state: 'visible', timeout: 20_000 });
  await btn.click();
  await confirmDialog(a.page, /Approve & Fulfill/);
  await settle(a.page, 2500);
}

export interface PlanView {
  text: string;
  posLocked: boolean | null;
}

/** /profile › "My Plan, Add-Ons & Passes" card text. */
export async function profilePlanView(a: Actor): Promise<PlanView> {
  await a.page.goto('/profile', { waitUntil: 'load' });
  const card = a.page.getByTestId('profile-plan-addons-card');
  await card.waitFor({ timeout: 45_000 });
  await settle(a.page, 1500);
  const text = ((await card.innerText()) || '').replace(/\s+/g, ' ').trim();
  return { text, posLocked: null };
}

/** /workspace/owner › Overview & Plan quotas card text + Counter POS desk lock state (POS tab gate card). */
export async function ownerPlanView(a: Actor): Promise<PlanView> {
  await a.page.goto('/workspace/owner?tab=overview', { waitUntil: 'load' });
  const card = a.page.getByTestId('owner-active-plan-and-quotas-card').filter({ visible: true }).first();
  await card.waitFor({ timeout: 60_000 });
  await a.page.getByTestId('owner-plan-shimmer').waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {});
  await card.scrollIntoViewIfNeeded().catch(() => {});
  await settle(a.page, 1500);
  const text = ((await card.innerText()) || '').replace(/\s+/g, ' ').trim();
  await a.page.goto('/workspace/owner?tab=pos_counter', { waitUntil: 'load' });
  const gate = a.page.getByTestId('owner-pos-upgrade-gate-card').filter({ visible: true }).first();
  const launch = a.page.getByTestId('owner-launch-fullscreen-pos-btn').filter({ visible: true }).first();
  await gate.or(launch).first().waitFor({ timeout: 45_000 }).catch(() => {});
  // Entitlements resolve after first paint: re-read once the page has settled so a transient
  // pre-entitlement render is not mistaken for the final lock state.
  await settle(a.page, 4000);
  const posLocked = (await gate.isVisible().catch(() => false)) ? true : (await launch.isVisible().catch(() => false)) ? false : null;
  return { text, posLocked };
}
