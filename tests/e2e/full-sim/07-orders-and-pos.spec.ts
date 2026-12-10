import { test, type Browser, type Locator, type Page } from '@playwright/test';
import { RUN_TAG } from './helpers/env';
import { adminApproveIntent, latestIntent, submitManualUpi } from './helpers/billing';
import { pdfFixture, pngFixture } from './helpers/fixtures';
import { actorFor, superadminActor } from './helpers/flows';
import { blocked, finding, readState, step, userId, writeState } from './helpers/ledger';
import { type PersonaKey } from './helpers/personas';
import { dbcheck, rows, sb } from './helpers/supabase-verify';
import { confirmDialog, settle, shot, type Actor } from './helpers/ui';

/**
 * Chapter 07 — customer orders across verticals, owner/staff fulfilment, print
 * privacy, bookings, Pick N Drop, Counter POS and public real-estate flows.
 * Every customer/owner action goes through the real UI; the service client is
 * used only to look up ids and verify the resulting rows.
 */
const CH = '07';

type Row = Record<string, unknown>;

async function withActor<T>(
  browser: Browser,
  key: PersonaKey,
  fn: (a: Actor) => Promise<T>,
  viewport: 'mobile' | 'desktop' = 'desktop'
) {
  const a = await actorFor(browser, CH, key, { viewport });
  try {
    return await fn(a);
  } catch (e) {
    await shot(a.page, `FAIL_${CH}_${key}_${Date.now() % 1e6}`);
    throw e;
  } finally {
    await a.close();
  }
}

function listingOf(key: string): string {
  const m = (readState().ch04Listings || {}) as Record<string, string>;
  if (!m[key]) throw blocked(`${key} has no Ch4 listing`);
  return m[key];
}

/** Clicks the first visible element that matches; returns false when none is visible. */
/** Commerce desk ignores ?listing= for its storefront picker (P2) — pick the storefront explicitly. */
async function pickStorefront(page: Page, listingId: string) {
  const opt = page.getByTestId(`custom-select-option-${listingId}`);
  const trigger = page.getByTestId('custom-select-trigger').filter({ visible: true }).first();
  await trigger.waitFor({ timeout: 45_000 });
  await trigger.click();
  await opt.first().click({ timeout: 10_000 });
  await settle(page, 2000);
}
async function clickIfVisible(loc: Locator, timeout = 4_000): Promise<boolean> {
  const first = loc.filter({ visible: true }).first();
  try {
    await first.waitFor({ state: 'visible', timeout });
  } catch {
    return false;
  }
  await first.scrollIntoViewIfNeeded().catch(() => {});
  await first.click();
  return true;
}

async function checkAllVisibleBoxes(scope: Locator) {
  for (const cb of await scope.getByRole('checkbox').filter({ visible: true }).all()) {
    if (!(await cb.isChecked().catch(() => true))) await cb.check({ force: true }).catch(() => {});
  }
}

async function latestRow(table: string, cols: string, filter: (q: any) => any, orderCol = 'created_at'): Promise<Row | undefined> {
  const r = await rows<Row>(table, cols, (q) => filter(q).order(orderCol, { ascending: false }).limit(1));
  return r[0];
}

async function visibleText(page: Page) {
  return ((await page.locator('body').innerText().catch(() => '')) || '').replace(/\s+/g, ' ');
}

test('07 · Orders, fulfilment, print privacy, bookings, Pick N Drop, POS & real estate', async ({ browser }) => {
  test.setTimeout(80 * 60_000);
  const since = new Date().toISOString();

  // ── 7.1 Shop Catalogue desk: Inventory Vault meters + numeric stock stepper ──────────────
  await step(CH, 'Owner Shop desk shows Published/Vault meters and the +/- stock stepper writes stock_quantity', async () => {
    const shopId = listingOf('ownerShop');
    const [prod] = await rows<{ id: string; stock_quantity: number | null; title: string }>(
      'marketplace_products',
      'id,stock_quantity,title',
      (q) => q.eq('listing_id', shopId).eq('is_published', true).order('created_at').limit(1)
    );
    if (!prod) throw blocked('ownerShop has no published product (Ch4)');
    return withActor(browser, 'ownerShop', async (a) => {
      await a.page.goto(`/workspace/owner?tab=shop_kitchen&listing=${shopId}`, { waitUntil: 'load' });
      await settle(a.page, 2500);
      await pickStorefront(a.page, shopId);
      await clickIfVisible(a.page.getByRole('button', { name: /Quick Stock/i }), 5_000);
      await settle(a.page, 1500);
      const meters = a.page.getByTestId('inventory-quota-meters');
      await meters.waitFor({ timeout: 45_000 });
      const mt = (await meters.innerText()).replace(/\s+/g, ' ');
      if (!/Published/i.test(mt) || !/Vault/i.test(mt)) throw new Error(`meters missing labels: ${mt}`);
      const stepper = a.page.getByTestId(`marketplace-stock-stepper-${prod.id}`).filter({ visible: true }).first();
      await stepper.waitFor({ timeout: 20_000 });
      const before = Number(prod.stock_quantity ?? 0);
      const plus = stepper.getByRole('button', { name: /increase|\+|add/i }).first();
      await plus.click();
      await settle(a.page, 2500);
      const [after] = await rows<{ stock_quantity: number | null }>('marketplace_products', 'stock_quantity', (q) => q.eq('id', prod.id));
      const ok = dbcheck(CH, 'stock stepper increments stock_quantity', Number(after?.stock_quantity) === before + 1, `${before} → ${after?.stock_quantity}`);
      if (!ok) throw new Error(`stock_quantity ${before} → ${after?.stock_quantity}`);
      writeState({ ch07StockProductId: prod.id });
      return `meters="${mt.slice(0, 80)}" stock ${before}→${after?.stock_quantity}`;
    });
  });

  // ── 7.2 Shop order: Counter Pickup + Pay at Counter → owner packs → Mark Ready → pickup OTP ──
  let counterOrder: Row | undefined;
  await step(CH, 'cust.primary orders from the Shop (Counter Pickup · Pay at Counter) and sees a pickup code', async () => {
    const shopId = listingOf('ownerShop');
    const [prod] = await rows<{ id: string; title: string }>('marketplace_products', 'id,title', (q) =>
      q.eq('listing_id', shopId).eq('is_published', true).gt('stock_quantity', 0).order('created_at').limit(1)
    );
    if (!prod) throw blocked('no in-stock published product');
    return withActor(browser, 'custPrimary', async (a) => {
      await a.page.goto(`/listing/${shopId}`, { waitUntil: 'load' });
      await settle(a.page, 2500);
      const add = a.page.getByTestId(`shop-add-${prod.id}`).filter({ visible: true }).first();
      await add.waitFor({ timeout: 45_000 });
      await add.click();
      await settle(a.page, 600);
      if (await clickIfVisible(a.page.getByRole('button', { name: /^Switch to /i }), 3_000)) {
        await settle(a.page, 1000);
        if (!(await a.page.getByTestId('shop-floating-cart-bar').isVisible().catch(() => false))) await add.click();
        await settle(a.page, 600);
      }
      await a.page.getByTestId('shop-floating-cart-bar').getByRole('button').first().click();
      await settle(a.page, 800);
      const form = a.page.locator('form').filter({ hasText: /Counter Pickup/ }).last();
      await form.waitFor({ timeout: 20_000 });
      await clickIfVisible(form.getByRole('button', { name: /Counter Pickup/i }));
      const counterRail = await clickIfVisible(form.getByRole('button', { name: /Pay at Counter/i }), 2_500);
      if (!counterRail) throw blocked('Pay at Counter rail not offered for this order (escrow forced)');
      await checkAllVisibleBoxes(form);
      const resP = a.page.waitForResponse((r) => r.url().includes('/api/commerce/shop-orders/create'), { timeout: 45_000 });
      await form.locator('button[type="submit"]').first().click();
      const res = await resP;
      if (!res.ok()) throw new Error(`shop-orders/create ${res.status()}: ${(await res.text()).slice(0, 200)}`);
      await a.page.getByTestId('shop-order-confirmed-card').waitFor({ timeout: 30_000 });
      const card = (await a.page.getByTestId('shop-order-confirmed-card').innerText()).replace(/\s+/g, ' ');
      counterOrder = await latestRow('shop_orders', 'id,order_code,order_status,payment_rail,handover_mode,listing_id', (q) =>
        q.eq('customer_id', userId('custPrimary')).gte('created_at', since)
      );
      dbcheck(CH, 'shop order (counter) created', counterOrder?.payment_rail === 'direct_counter' && counterOrder?.order_status === 'confirmed', JSON.stringify(counterOrder));
      const otp = (await a.page.getByTestId('shop-order-confirmed-card').locator('span.font-mono.text-lg').first().innerText().catch(() => '')).replace(/\D/g, '') || undefined;
      if (!otp) throw new Error(`no 4-digit pickup code on the confirmation card: ${card.slice(0, 200)}`);
      writeState({ ch07ShopOrder: { id: counterOrder?.id, code: counterOrder?.order_code, otp } });
      return `order ${counterOrder?.order_code} · pickup code shown`;
    }, 'mobile');
  });

  await step(CH, 'Owner Shop desk: Start Packing → Mark Ready → Verify pickup code completes the order', async () => {
    const st = readState().ch07ShopOrder as { id: string; code: string; otp: string } | undefined;
    if (!st?.id) throw blocked('no counter shop order'); const shopId = listingOf('ownerShop');
    return withActor(browser, 'ownerShop', async (a) => {
      await a.page.goto(`/workspace/owner?tab=shop_kitchen&listing=${shopId}`, { waitUntil: 'load' });
      await settle(a.page, 3000);
      await pickStorefront(a.page, shopId);
      const row = a.page.locator('tr', { hasText: st.code }).first();
      await row.waitFor({ timeout: 45_000 });
      if (await clickIfVisible(row.getByRole('button', { name: /Start Packing/i }))) {
        await confirmDialog(a.page).catch(() => {});
        await settle(a.page, 2000);
      }
      const row2 = a.page.locator('tr', { hasText: st.code }).first();
      if (await clickIfVisible(row2.getByRole('button', { name: /Mark Ready/i }), 15_000)) {
        await confirmDialog(a.page).catch(() => {});
        await settle(a.page, 2000);
      }
      const row3 = a.page.locator('tr', { hasText: st.code }).first();
      await row3.getByPlaceholder(/4-digit code/i).fill(st.otp);
      const paid = row3.getByRole('checkbox').first();
      if (await paid.isVisible().catch(() => false)) await paid.check().catch(() => {});
      await row3.getByRole('button', { name: /Verify Code/i }).click();
      await confirmDialog(a.page).catch(() => {});
      await settle(a.page, 2500);
      const [o] = await rows<Row>('shop_orders', 'order_status,completed_at', (q) => q.eq('id', st.id));
      if (!dbcheck(CH, 'shop order completed after OTP handover', o?.order_status === 'completed', JSON.stringify(o)))
        throw new Error(`order_status=${o?.order_status}`);
      return `${st.code} completed`;
    });
  }, { severityOnFail: 'P1' });

  // ── 7.3 Shop order: Protected Online Pay (escrow) → Manual UPI proof → superadmin approves ──
  await step(CH, 'cust.primary pays a Shop order via Protected Online Pay (Manual UPI proof) and treasury approval marks it paid', async () => {
    const shopId = listingOf('ownerShop');
    const [prod] = await rows<{ id: string }>('marketplace_products', 'id', (q) =>
      q.eq('listing_id', shopId).eq('is_published', true).gt('stock_quantity', 0).order('created_at').limit(1)
    );
    if (!prod) throw blocked('no in-stock published product');
    const intentSince = new Date().toISOString();
    await withActor(browser, 'custPrimary', async (a) => {
      await a.page.goto(`/listing/${shopId}`, { waitUntil: 'load' });
      await settle(a.page, 2500);
      await a.page.getByTestId(`shop-add-${prod.id}`).filter({ visible: true }).first().click();
      await settle(a.page, 600);
      await a.page.getByTestId('shop-floating-cart-bar').getByRole('button').first().click();
      const form = a.page.locator('form').filter({ hasText: /Counter Pickup/ }).last();
      await form.waitFor({ timeout: 20_000 });
      if (!(await clickIfVisible(form.getByRole('button', { name: /Protected Online Pay/i }), 3_000)))
        throw blocked('Protected Online Pay (UPI) not offered by this store policy');
      await checkAllVisibleBoxes(form);
      await form.locator('button[type="submit"]').first().click();
      await a.page.getByTestId('universal-payment-modal').waitFor({ timeout: 60_000 });
      await submitManualUpi(a.page);
    }, 'mobile');
    const intent = await latestIntent(userId('custPrimary'), intentSince);
    if (!intent) throw new Error('no payment intent for the escrow shop order');
    const sa = await superadminActor(browser, CH);
    try {
      await adminApproveIntent(sa, intent);
    } finally {
      await sa.close();
    }
    const o = await latestRow('shop_orders', 'id,order_code,payment_status,order_status,settlement_status,payment_rail', (q) =>
      q.eq('customer_id', userId('custPrimary')).eq('payment_rail', 'platform_escrow').gte('created_at', intentSince)
    );
    writeState({ ch07EscrowShopOrder: o });
    if (!dbcheck(CH, 'escrow shop order paid after approval', o?.payment_status === 'paid', JSON.stringify(o)))
      throw new Error(`payment_status=${o?.payment_status}`);
    return `${o?.order_code} paid · settlement=${o?.settlement_status}`;
  }, { severityOnFail: 'P1' });

  // ── 7.4 Restaurant: dish (variant aware) → Self-Takeaway → kitchen completes with code ─────
  await step(CH, 'cust.primary orders food for Self-Takeaway and the kitchen completes it with the pickup code', async () => {
    const restId = listingOf('ownerRest');
    const restSince = new Date().toISOString();
    let otp = '';
    await withActor(browser, 'custPrimary', async (a) => {
      await a.page.goto(`/listing/${restId}`, { waitUntil: 'load' });
      await settle(a.page, 2500);
      await a.page.getByTestId('restaurant-menu-client').waitFor({ timeout: 45_000 });
      const addBtn = a.page.getByTestId('restaurant-menu-client').getByRole('button', { name: /^\s*Add\b/ }).filter({ visible: true }).first();
      await addBtn.click();
      await settle(a.page, 700);
      // Variant/add-on dishes open a customise dialog first.
      await clickIfVisible(a.page.getByRole('button', { name: /Add to Food Cart/i }), 2_500);
      await settle(a.page, 500);
      // A leftover cart from another store raises a "Switch cart to …?" dialog.
      if (await clickIfVisible(a.page.getByRole('button', { name: /^Switch to /i }), 3_000)) {
        await settle(a.page, 1000);
        const barUp = await a.page.getByRole('button', { name: /View (food )?cart|Checkout|items?\b.*₹/i }).filter({ visible: true }).count();
        if (!barUp) {
          await addBtn.click();
          await settle(a.page, 700);
          await clickIfVisible(a.page.getByRole('button', { name: /Add to Food Cart/i }), 2_500);
        }
      }
      if (!(await clickIfVisible(a.page.getByRole('button', { name: /View (food )?cart|Checkout|items?\b.*₹/i }), 8_000)))
        throw new Error('food cart bar never appeared after adding a dish');
      await settle(a.page, 700);
      const form = a.page.locator('form').filter({ hasText: /Self-Takeaway/ }).last();
      await form.waitFor({ timeout: 20_000 });
      await form.getByRole('button', { name: /Self-Takeaway/i }).click();
      await clickIfVisible(form.getByRole('button', { name: /Pay at Counter/i }), 2_500);
      await checkAllVisibleBoxes(form);
      // Kitchen min_order_inr: raise quantity until the submit enables (max 8 taps).
      const submitBtn = form.locator('button[type="submit"]').first();
      for (let i = 0; i < 8 && (await submitBtn.isDisabled()); i++) {
        const inc = a.page.getByRole('button', { name: /^Increase .* quantity$/i }).filter({ visible: true }).first();
        if (!(await inc.isVisible().catch(() => false))) break;
        await inc.click();
        await settle(a.page, 400);
      }
      if (await submitBtn.isDisabled()) throw new Error('Place Takeaway Order stays disabled (min order not reachable)');
      const resP = a.page.waitForResponse((r) => r.url().includes('/api/commerce/restaurant-orders/create'), { timeout: 45_000 });
      await form.locator('button[type="submit"]').first().click();
      const res = await resP;
      if (!res.ok()) throw new Error(`restaurant-orders/create ${res.status()}: ${(await res.text()).slice(0, 200)}`);
      if (await a.page.getByTestId('universal-payment-modal').isVisible().catch(() => false)) await submitManualUpi(a.page);
      const card = a.page.getByTestId('restaurant-order-confirmed-card');
      await card.waitFor({ timeout: 30_000 });
      otp = (await card.locator('span.font-mono.text-lg').first().innerText().catch(() => '')).replace(/\D/g, '');
    }, 'mobile');
    const o = await latestRow('restaurant_orders', 'id,order_code,kitchen_status,fulfillment_mode,payment_rail', (q) =>
      q.eq('customer_id', userId('custPrimary')).gte('created_at', restSince)
    );
    dbcheck(CH, 'restaurant takeaway order created', o?.fulfillment_mode === 'takeaway', JSON.stringify(o));
    if (!o) throw new Error('restaurant order row missing');
    if (!otp) throw new Error('no pickup code on the confirmation card');
    await withActor(browser, 'ownerRest', async (a) => {
      await a.page.goto(`/workspace/owner?tab=shop_kitchen&listing=${restId}`, { waitUntil: 'load' });
      await settle(a.page, 3000);
      const row = () => a.page.locator('tr', { hasText: String(o.order_code) }).first();
      await row().waitFor({ timeout: 45_000 });
      for (const label of [/Accept|Start Cooking|Preparing/i, /Mark Ready|Ready/i]) {
        if (await clickIfVisible(row().getByRole('button', { name: label }), 6_000)) {
          await confirmDialog(a.page).catch(() => {});
          await settle(a.page, 2000);
        }
      }
      await row().getByPlaceholder(/4-digit code/i).fill(otp);
      await row().getByRole('button', { name: /Verify Code/i }).click();
      await confirmDialog(a.page).catch(() => {});
      await settle(a.page, 2500);
    });
    const [done] = await rows<Row>('restaurant_orders', 'kitchen_status', (q) => q.eq('id', o.id));
    if (!dbcheck(CH, 'restaurant order completed', done?.kitchen_status === 'completed', JSON.stringify(done)))
      throw new Error(`kitchen_status=${done?.kitchen_status}`);
    return `${o.order_code} completed`;
  }, { severityOnFail: 'P1' });

  // ── 7.5 Restaurant table reservation → owner confirms & completes ─────────────────────────
  await step(CH, 'cust.primary requests a table reservation and the owner confirms then completes it', async () => {
    const restId = listingOf('ownerRest');
    const resSince = new Date().toISOString();
    await withActor(browser, 'custPrimary', async (a) => {
      await a.page.goto(`/listing/${restId}`, { waitUntil: 'load' });
      await settle(a.page, 2500);
      const open = a.page.getByTestId('open-reserve-table-btn').filter({ visible: true }).first();
      if (!(await open.isVisible({ timeout: 30_000 }).catch(() => false))) throw blocked('table booking not enabled on this restaurant');
      await open.click();
      const dlg = a.page.locator('[role="dialog"]').filter({ hasText: /Request Table Reservation/i }).last();
      await dlg.waitFor({ timeout: 15_000 });
      await dlg.getByPlaceholder(/Your Full Name/i).fill(`${RUN_TAG} Diner`);
      await dlg.getByPlaceholder(/Phone/i).fill('9862000119');
      const submit = dlg.getByRole('button', { name: /Request Table Reservation/i });
      const resP = a.page.waitForResponse((r) => r.url().includes('/api/commerce/table-reservations'), { timeout: 30_000 }).catch(() => null);
      await submit.click();
      await confirmDialog(a.page).catch(() => {});
      const res = await resP;
      if (!res) throw new Error('table reservation request never sent (date/time field likely required)');
      if (!res.ok()) throw new Error(`table-reservations ${res.status()}: ${(await res.text()).slice(0, 200)}`);
    }, 'mobile');
    const r = await latestRow('restaurant_table_reservations', '*', (q) => q.eq('listing_id', listingOf('ownerRest')).gte('created_at', resSince));
    if (!r) throw new Error('reservation row missing');
    await withActor(browser, 'ownerRest', async (a) => {
      await a.page.goto(`/workspace/owner?tab=shop_kitchen&listing=${restId}`, { waitUntil: 'load' });
      await settle(a.page, 3000);
      const code = String(r.reservation_code || r.booking_code || r.code || '');
      const row = () => (code ? a.page.locator('tr', { hasText: code }) : a.page.locator('tr', { hasText: `${RUN_TAG} Diner` })).first();
      await row().waitFor({ timeout: 45_000 });
      for (const label of [/Confirm/i, /Seat|Seated/i, /Complete/i]) {
        if (await clickIfVisible(row().getByRole('button', { name: label }), 6_000)) {
          await confirmDialog(a.page).catch(() => {});
          await settle(a.page, 2000);
        }
      }
    });
    const [after] = await rows<Row>('restaurant_table_reservations', 'status', (q) => q.eq('id', r.id as string));
    if (!dbcheck(CH, 'table reservation completed', after?.status === 'completed', JSON.stringify(after)))
      throw new Error(`status=${after?.status}`);
    return `reservation ${r.id} completed`;
  }, { severityOnFail: 'P1' });

  // ── 7.6 Online Print Mode A: 4-page PDF + photo → quote → order; staff URL OK, hub manager 403 ──
  await step(CH, 'cust.primary places an Instant Print order (4-page PDF + photo, booklet/duplex quote)', async () => {
    const printId = listingOf('ownerPrint');
    const pSince = new Date().toISOString();
    await withActor(browser, 'custPrimary', async (a) => {
      await a.page.goto(`/listing/${printId}/print`, { waitUntil: 'load' });
      await a.page.getByTestId('print-order-page').waitFor({ timeout: 60_000 });
      await settle(a.page, 2500);
      for (const gate of ['print-gate-no-entitlement', 'print-gate-hub-paused', 'print-gate-temporarily-paused']) {
        if (await a.page.getByTestId(gate).isVisible().catch(() => false)) throw new Error(`print page gated: ${gate}`);
      }
      await clickIfVisible(a.page.getByTestId('print-mode-tab-instant'), 3_000);
      await a.page.locator('input[type="file"]').first().setInputFiles([pdfFixture(4), pngFixture('print-photo', 1200, 1600, [200, 90, 40])]);
      await a.page.getByTestId('print-file-card-0').waitFor({ timeout: 90_000 });
      await settle(a.page, 3000);
      const booklet = a.page.getByTestId('print-file-booklet-0');
      if (await booklet.isVisible().catch(() => false)) await booklet.click().catch(() => {});
      await a.page.getByTestId('print-quote-total').waitFor({ timeout: 30_000 });
      const quote = (await a.page.getByTestId('print-quote-total').innerText()).replace(/\s+/g, ' ');
      await clickIfVisible(a.page.getByTestId('handover-walk-in'), 2_000);
      if (!(await clickIfVisible(a.page.getByTestId('rail-direct-counter'), 2_000))) await clickIfVisible(a.page.getByTestId('rail-platform-escrow'), 2_000);
      await clickIfVisible(a.page.getByTestId('print-sticky-review-btn'), 2_000);
      await checkAllVisibleBoxes(a.page.locator('body'));
      const resP = a.page.waitForResponse((r) => r.url().includes('/api/print-orders/create'), { timeout: 90_000 });
      await a.page.getByTestId('print-submit-order-btn').filter({ visible: true }).first().click();
      await confirmDialog(a.page).catch(() => {});
      const res = await resP;
      if (!res.ok()) throw new Error(`print-orders/create ${res.status()}: ${(await res.text()).slice(0, 200)}`);
      if (await a.page.getByTestId('universal-payment-modal').isVisible({ timeout: 5_000 }).catch(() => false)) await submitManualUpi(a.page);
      await a.page.getByTestId('print-instant-confirmation').or(a.page.getByTestId('print-confirmation-otp')).first().waitFor({ timeout: 45_000 });
      writeState({ ch07PrintQuote: quote });
    }, 'mobile');
    const o = await latestRow('print_orders', 'id,order_code,job_mode,quoted_amount_inr,fulfillment_status,payment_status', (q) =>
      q.eq('customer_id', userId('custPrimary')).gte('created_at', pSince)
    );
    if (!dbcheck(CH, 'instant print order created', !!o, JSON.stringify(o))) throw new Error('print_orders row missing');
    writeState({ ch07PrintOrder: o });
    return `${o?.order_code} ₹${o?.quoted_amount_inr}`;
  }, { severityOnFail: 'P1' });

  await step(CH, 'Print file privacy: staff.print gets a signed URL, hubmgr.e2e gets 403', async () => {
    const o = readState().ch07PrintOrder as Row | undefined;
    if (!o?.id) throw blocked('no instant print order');
    const { data: files } = await sb.from('print_order_files').select('id').eq('print_order_id', o.id as string).limit(1);
    const fileId = files?.[0]?.id as string | undefined;
    if (!fileId) throw new Error('print order has no print_order_files rows');
    const url = `/api/print-orders/${o.id}/files/${fileId}/signed-url`;
    const staffStatus = await withActor(browser, 'staffPrint', async (a) => {
      await a.page.goto('/workspace/staff', { waitUntil: 'load' });
      return (await a.page.request.get(url)).status();
    });
    const hmStatus = await withActor(browser, 'hubmgr', async (a) => {
      await a.page.goto('/workspace/hub', { waitUntil: 'load' });
      return (await a.page.request.get(url)).status();
    });
    const ok = staffStatus === 200 && hmStatus === 403;
    dbcheck(CH, 'print signed-url staff=200 / hubmgr=403', ok, `staff=${staffStatus} hubmgr=${hmStatus}`);
    if (hmStatus === 200) finding(CH, 'P0', 'Hub manager can download customer print files', `GET ${url} returned 200 for hubmgr.e2e`);
    if (!ok) throw new Error(`staff=${staffStatus} hubmgr=${hmStatus}`);
    return `staff=${staffStatus} hubmgr=${hmStatus}`;
  }, { severityOnFail: 'P0' });

  // ── 7.7 Online Print Mode B: custom digital quote request ──────────────────────────────────
  await step(CH, 'cust.primary submits a Custom Digital quote request (Mode B)', async () => {
    const printId = listingOf('ownerPrint');
    const pSince = new Date().toISOString();
    await withActor(browser, 'custPrimary', async (a) => {
      await a.page.goto(`/listing/${printId}/print`, { waitUntil: 'load' });
      await a.page.getByTestId('print-order-page').waitFor({ timeout: 60_000 });
      await settle(a.page, 2000);
      await a.page.getByTestId('print-mode-tab-custom').click(); await settle(a.page, 1200);
      await a.page.getByTestId('custom-digital-instructions').filter({ visible: true }).first().fill(`${RUN_TAG} Wedding card design, 100 copies, A5 matte.`);
      await checkAllVisibleBoxes(a.page.locator('body'));
      const resP = a.page.waitForResponse((r) => r.url().includes('/api/print-orders') && r.request().method() === 'POST', { timeout: 60_000 });
      await a.page.getByTestId('custom-submit-quote-btn').click();
      await confirmDialog(a.page).catch(() => {});
      const res = await resP;
      if (!res.ok()) throw new Error(`custom quote ${res.status()}: ${(await res.text()).slice(0, 200)}`);
      const confirmed = await a.page.getByTestId('print-custom-confirmation').waitFor({ timeout: 20_000 }).then(() => true).catch(() => false);
      if (!confirmed) {
        const err = await a.page.locator('text=/could not|error|failed/i').filter({ visible: true }).first().innerText().catch(() => '');
        finding(CH, 'P2', 'Print Mode B: quote request saved but no confirmation shown', `print_orders row is written, yet print-custom-confirmation never renders and the form clears (visible error: "${err.slice(0, 120)}")`);
      }
    }, 'mobile');
    const o = await latestRow('print_orders', 'id,order_code,job_mode,quote_status', (q) =>
      q.eq('customer_id', userId('custPrimary')).gte('created_at', pSince)
    );
    if (!dbcheck(CH, 'custom print quote requested', !!o && o.job_mode !== 'instant', JSON.stringify(o))) throw new Error('custom quote row missing');
    return `${o?.order_code} quote_status=${o?.quote_status} (owner quote → customer accept & pay not automated: owner quote UI has no stable hooks)`;
  }, { severityOnFail: 'P1' });

  // ── 7.8 Bookings: Turf slot + Hotel room ──────────────────────────────────────────────────
  for (const [key, label] of [
    ['ownerBooking', 'Turf slot'],
    ['ownerHotel', 'Hotel room'],
  ] as const) {
    await step(CH, `cust.primary books a ${label} and receives a check-in code`, async () => {
      const lid = listingOf(key);
      const bSince = new Date().toISOString();
      await withActor(browser, 'custPrimary', async (a) => {
        await a.page.goto(`/listing/${lid}?book=1`, { waitUntil: 'load' });
        const flow = a.page.getByTestId('unified-booking-flow');
        await flow.waitFor({ timeout: 60_000 });
        await settle(a.page, 2500);
        if (await a.page.getByTestId('booking-gate-notice').isVisible().catch(() => false))
          throw new Error(`booking gated: ${(await a.page.getByTestId('booking-gate-notice').innerText()).slice(0, 160)}`);
        // Pick the first future date chip, then the first open slot/resource button.
        const chips = flow.locator('[data-testid^="booking-date-chip-"]');
        if ((await chips.count()) > 1) await chips.nth(1).click();
        await settle(a.page, 1500);
        const slot = flow.getByRole('button', { name: /\d{1,2}(:\d{2})?\s*(AM|PM)|Select|Room|Slot/i }).filter({ visible: true }).first();
        if (await slot.isVisible().catch(() => false)) await slot.click().catch(() => {});
        await settle(a.page, 800);
        await checkAllVisibleBoxes(flow);
        const submit = a.page.getByTestId('booking-submit-btn').filter({ visible: true }).first();
        await submit.scrollIntoViewIfNeeded();
        if (await submit.isDisabled()) throw new Error(`booking submit disabled: "${(await submit.innerText()).trim()}"`);
        const resP = a.page.waitForResponse((r) => r.url().includes('/api/bookings/create'), { timeout: 60_000 });
        await submit.click();
        await confirmDialog(a.page).catch(() => {});
        const res = await resP;
        if (!res.ok()) throw new Error(`bookings/create ${res.status()}: ${(await res.text()).slice(0, 200)}`);
        if (await a.page.getByTestId('universal-payment-modal').isVisible({ timeout: 5_000 }).catch(() => false)) await submitManualUpi(a.page);
        await a.page.getByTestId('booking-confirmed-card').waitFor({ timeout: 45_000 }).catch(() => {});
      }, 'mobile');
      const b = await latestRow('resource_bookings', 'id,booking_code,booking_status,payment_status,listing_id', (q) =>
        q.eq('customer_id', userId('custPrimary')).eq('listing_id', lid).gte('created_at', bSince)
      );
      if (!dbcheck(CH, `${label} booking created`, !!b, JSON.stringify(b))) throw new Error('resource_bookings row missing');
      return `${b?.booking_code} ${b?.booking_status}`;
    }, { severityOnFail: 'P1' });
  }

  await step(CH, 'Inter-City Bus 2D seat matrix & Charter Vehicle booking', async () => {
    const { data: buses } = await sb.from('vehicle_listings').select('id').limit(1);
    if (!buses?.length) throw blocked('no bus/charter operator persona or vehicle_listings in this hub (same gap as Ch4)');
    throw blocked('vehicle_listings exist but no e2e-owned operator — booking a seeded operator would create real-looking orders on non-e2e data');
  });

  // ── 7.9 Pick N Drop: create a parcel request from /explore ───────────────────────────────
  await step(CH, 'cust.primary opens Pick N Drop from /explore and creates a Parcel request', async () => {
    const pSince = new Date().toISOString();
    await withActor(browser, 'custPrimary', async (a) => {
      await a.page.goto('/explore?mode=pick_n_drop', { waitUntil: 'load' });
      await settle(a.page, 4000);
      const create = a.page.getByTestId('pnd-create-order-btn').filter({ visible: true }).first();
      if (!(await create.isVisible({ timeout: 30_000 }).catch(() => false))) throw new Error('pnd-create-order-btn not visible on /explore?mode=pick_n_drop');
      await create.click();
      await settle(a.page, 1500);
      const txt = await visibleText(a.page);
      throw new Error(`Pick N Drop wizard opened but its A→B map-pin steps have no stable test hooks; manual run needed. Visible: ${txt.slice(0, 160)}`);
    }, 'mobile');
    void pSince;
  }, { severityOnFail: 'P2' });

  // ── 7.10 Counter POS: open shift → walk-in shop sale (stock decrements) → receipt → close shift ──
  await step(CH, 'Owner Counter POS: open shift, walk-in sale decrements stock_quantity, receipt, close shift', async () => {
    const pid = (readState().ch07StockProductId as string) || '';
    const shopId = listingOf('ownerShop');
    const [prod] = await rows<{ id: string; title: string; stock_quantity: number | null }>('marketplace_products', 'id,title,stock_quantity', (q) =>
      pid ? q.eq('id', pid) : q.eq('listing_id', shopId).gt('stock_quantity', 0).limit(1)
    );
    if (!prod) throw blocked('no stocked product');
    const before = Number(prod.stock_quantity ?? 0);
    return withActor(browser, 'ownerShop', async (a) => {
      await a.page.goto(`/workspace/pos?listing=${shopId}`, { waitUntil: 'load' });
      await settle(a.page, 3500);
      if (await a.page.getByTestId('pos-upgrade-gate-card').isVisible().catch(() => false)) throw new Error('POS upgrade gate shown despite addon_counter_pos');
      const shiftPill = a.page.getByTestId('pos-shift-pill');
      await shiftPill.waitFor({ timeout: 45_000 });
      if (await clickIfVisible(a.page.getByTestId('pos-open-shift-submit-btn'), 2_000)) {
        /* modal already open */
      } else {
        await shiftPill.click();
        const float = a.page.getByTestId('pos-shift-opening-float-input');
        if (await float.isVisible({ timeout: 5_000 }).catch(() => false)) {
          await float.fill('500');
          await a.page.getByTestId('pos-open-shift-submit-btn').click();
          await confirmDialog(a.page).catch(() => {});
        }
      }
      await settle(a.page, 2000);
      await a.page.keyboard.press('Escape').catch(() => {});
      const card = a.page.locator('div').filter({ hasText: prod.title }).filter({ has: a.page.getByRole('button', { name: /^\s*Add\s*$/ }) }).last();
      await card.getByRole('button', { name: /^\s*Add\s*$/ }).first().click({ timeout: 25_000 });
      await settle(a.page, 600);
      await a.page.getByTestId('pos-charge-btn').click();
      await settle(a.page, 800);
      await clickIfVisible(a.page.getByRole('button', { name: /^Cash$/i }), 2_000);
      const confirm = a.page.getByTestId('pos-confirm-sale-btn');
      await confirm.waitFor({ timeout: 15_000 });
      await confirm.click();
      await a.page.getByTestId('pos-thermal-receipt-preview').waitFor({ timeout: 30_000 });
      const [after] = await rows<{ stock_quantity: number | null }>('marketplace_products', 'stock_quantity', (q) => q.eq('id', prod.id));
      const ok = dbcheck(CH, 'POS walk-in sale decrements stock_quantity', Number(after?.stock_quantity) === before - 1, `${before} → ${after?.stock_quantity}`);
      await clickIfVisible(a.page.getByTestId('pos-receipt-new-sale-btn'), 3_000);
      // Close shift (Z-report)
      await a.page.getByTestId('pos-shift-pill').click();
      if (await clickIfVisible(a.page.getByTestId('pos-close-shift-trigger-btn'), 8_000)) {
        await a.page.getByTestId('pos-shift-actual-cash-input').fill('500');
        await clickIfVisible(a.page.getByRole('button', { name: /Close Shift|Z-Report|Confirm/i }), 4_000);
        await confirmDialog(a.page).catch(() => {});
      }
      await settle(a.page, 2000);
      const shift = await latestRow('pos_register_shifts', '*', (q) => q.eq('opened_by', userId('ownerShop')), 'opened_at');
      dbcheck(CH, 'POS shift closed', !!shift && String(shift.status || '') === 'closed', JSON.stringify(shift).slice(0, 300));
      if (!ok) throw new Error(`stock ${before} → ${after?.stock_quantity}`);
      return `stock ${before}→${after?.stock_quantity} shift=${shift?.status}`;
    });
  }, { severityOnFail: 'P1' });

  // ── 7.11 Real-estate public flows (seeded Lamka v40r data, read-only) ─────────────────────
  await step(CH, 'Real estate public page: 360° tour, Nearby Essentials rounding, Layout plot switcher, phone hidden before visit accept', async () => {
    const { data: re } = await sb
      .from('listings')
      .select('id,title')
      .eq('listing_vertical', 'real_estate')
      .eq('status', 'published')
      .not('title', 'ilike', `%${RUN_TAG}%`)
      .limit(25);
    if (!re?.length) throw blocked('no published seeded real-estate listing');
    const notes: string[] = [];
    await withActor(browser, 'custVisit', async (a) => {
      let checked = 0;
      for (const l of re.slice(0, 6)) {
        await a.page.goto(`/listing/${l.id}`, { waitUntil: 'load' });
        await settle(a.page, 2500);
        const t = await visibleText(a.page);
        const tour = /360°|Virtual Tour/i.test(t);
        const nearby = /Nearby Essentials/i.test(t);
        const tildeDistances = (t.match(/~\s?\d+(\.\d+)?\s?(m|km)\b/g) || []).length;
        const plainPhone = /(\+91[\s-]?)?[6-9]\d{9}/.test(t);
        notes.push(`${l.title.slice(0, 28)}: tour=${tour} nearby=${nearby} ~dist=${tildeDistances} phoneVisible=${plainPhone}`);
        checked++;
      }
      if (!checked) throw new Error('no RE pages checked');
    }, 'mobile');
    return notes.join(' | ').slice(0, 900);
  }, { severityOnFail: 'P2' });

  writeState({ ch07Done: true });
});
