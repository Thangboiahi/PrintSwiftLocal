import { test } from '@playwright/test';
import { actorFor, openAdminSection, superadminActor } from './helpers/flows';
import { blocked, finding, readState, step, userId } from './helpers/ledger';
import { dbcheck, rows } from './helpers/supabase-verify';
import { confirmDialog, settle, shot } from './helpers/ui';

/**
 * Chapter 08 — customer cancel / refund requests, superadmin refund processing,
 * escrow settlement release, and /activity ↔ DB parity.
 */
const CH = '08';

test('08 · Refunds, cancellations & settlements', async ({ browser }) => {
  test.setTimeout(30 * 60_000);

  await step(CH, 'cust.primary can cancel an unpaid order / request a refund on a paid order from /activity', async () => {
    const escrow = readState().ch07EscrowShopOrder as { order_code?: string } | undefined;
    const a = await actorFor(browser, CH, 'custPrimary', { viewport: 'mobile' });
    try {
      await a.page.goto('/activity', { waitUntil: 'load' });
      await a.page.getByRole('button', { name: /^By Category$/i }).first().click({ timeout: 20_000 }).catch(() => {});
      await settle(a.page, 1500);
      await settle(a.page, 3500);
      const commerce = a.page.getByTestId('activity-commerce-section');
      const tab = a.page.locator('[data-testid^="activity-tab-"]').filter({ hasText: /Orders|Shop|Commerce/i }).first();
      if (await tab.isVisible().catch(() => false)) await tab.click();
      await settle(a.page, 1500);
      const txt = ((await a.page.locator('body').innerText()) || '').replace(/\s+/g, ' ');
      const hasOrder = escrow?.order_code ? txt.includes(escrow.order_code) : /SHP-|Shop Order/i.test(txt);
      const controls = await a.page.getByRole('button', { name: /Cancel( Order)?|Request Refund|Cancel & Request Refund/i }).filter({ visible: true }).count();
      const s = await shot(a.page, '08_activity_commerce');
      if (!hasOrder) throw new Error(`shop order not listed in /activity (commerce visible=${await commerce.isVisible().catch(() => false)})`);
      if (!controls) {
        finding(CH, 'P1', 'No customer cancel / refund-request control for shop, food, print or booking orders',
          '/activity lists commerce orders but offers no Cancel or Request Refund action; only Pick N Drop (OrderTrackerModal) supports it. lib/guides/registry.ts tells customers to "tap Request Refund" in My Orders & Activity.',
          { file: 'components/discovery/ActivityPanel.tsx', shot: s });
        throw new Error('order listed but no Cancel / Request Refund control');
      }
      return `controls=${controls}`;
    } finally {
      await a.close();
    }
  }, { severityOnFail: 'P1' });

  await step(CH, 'Superadmin processes a refund on a verified payment (Treasury & Payments)', async () => {
    const sa = await superadminActor(browser, CH);
    try {
      await openAdminSection(sa, 'Treasury & Disputes');
      const tab = sa.page.getByRole('tab', { name: /Payment Verification Queue/ }).or(sa.page.getByRole('button', { name: /Payment Verification Queue/ })).filter({ visible: true }).first();
      if (await tab.isVisible().catch(() => false)) await tab.click();
      await sa.page.getByTestId('admin-payment-verification-queue').waitFor({ timeout: 45_000 });
      await settle(sa.page, 2000);
      const refundCtl = await sa.page.getByRole('button', { name: /Refund/i }).filter({ visible: true }).count();
      const s = await shot(sa.page, '08_admin_treasury_refund');
      if (!refundCtl) {
        finding(CH, 'P1', 'No live refund action anywhere in the admin consoles',
          'POST /api/payments/refund (refund_payment_intent) has no UI caller. The only component that called refund_payment_intent, UnifiedPaymentsQueue, is not mounted anywhere since v21a. PaymentVerificationQueue only displays the "Refunded" status.',
          { file: 'components/workspaces/superadmin/PaymentVerificationQueue.tsx', shot: s });
        throw new Error('no refund control in the payment verification queue');
      }
      return `refund controls=${refundCtl}`;
    } finally {
      await sa.close();
    }
  }, { severityOnFail: 'P1' });

  await step(CH, 'Superadmin releases an eligible escrow settlement with a payout UTR (Escrow Settlements)', async () => {
    const owners = ['ownerShop', 'ownerRest', 'ownerPrint', 'ownerBooking', 'ownerHotel'].map((k) => {
      try {
        return userId(k);
      } catch {
        return '';
      }
    }).filter(Boolean);
    const elig = await rows<{ id: string; status: string; net_payable_inr: number }>('merchant_settlements', 'id,status,net_payable_inr', (q) =>
      q.in('owner_id', owners).eq('status', 'eligible').limit(1)
    );
    const locked = await rows<{ id: string; status: string }>('merchant_settlements', 'id,status', (q) => q.in('owner_id', owners));
    if (!elig.length) throw blocked(`no eligible e2e settlement (e2e settlements: ${locked.map((r) => r.status).join(',') || 'none'}) — escrow orders must be completed first`);
    const sa = await superadminActor(browser, CH);
    try {
      await openAdminSection(sa, 'Escrow Settlements');
      await settle(sa.page, 2500);
      const btn = sa.page.getByRole('button', { name: /Mark Settled|Settle|Release/i }).filter({ visible: true }).first();
      await btn.click();
      await sa.page.getByPlaceholder(/UTR|Reference/i).filter({ visible: true }).first().fill('E2E' + Date.now().toString().slice(-9));
      await confirmDialog(sa.page).catch(() => {});
      await settle(sa.page, 2500);
      const [after] = await rows<{ status: string }>('merchant_settlements', 'status', (q) => q.eq('id', elig[0].id));
      if (!dbcheck(CH, 'settlement released', after?.status === 'settled', JSON.stringify(after))) throw new Error(`status=${after?.status}`);
      return `settlement ${elig[0].id} settled`;
    } finally {
      await sa.close();
    }
  }, { severityOnFail: 'P1' });

  await step(CH, '/activity payments ledger matches payment_intents for cust.primary', async () => {
    const intents = await rows<{ intent_code: string; status: string }>('payment_intents', 'intent_code,status', (q) =>
      q.eq('user_id', userId('custPrimary')).order('created_at', { ascending: false }).limit(10)
    );
    if (!intents.length) throw blocked('cust.primary has no payment intents');
    const a = await actorFor(browser, CH, 'custPrimary', { viewport: 'mobile' });
    try {
      await a.page.goto('/activity', { waitUntil: 'load' });
      await a.page.getByRole('button', { name: /^By Category$/i }).first().click({ timeout: 20_000 }).catch(() => {});
      await settle(a.page, 1500);
      await settle(a.page, 3500);
      const tab = a.page.locator('[data-testid^="activity-tab-"]').filter({ hasText: /Payments|Receipts/i }).first();
      if (await tab.isVisible().catch(() => false)) await tab.click();
      await settle(a.page, 2000);
      const shown = await a.page.locator('[data-testid^="payment-receipt-"]').count();
      const missing: string[] = [];
      for (const i of intents) if (!(await a.page.getByTestId(`payment-receipt-${i.intent_code}`).count())) missing.push(`${i.intent_code}:${i.status}`);
      dbcheck(CH, '/activity receipts ⊇ latest DB intents', missing.length === 0, `db=${intents.length} shown=${shown} missing=${missing.join(',')}`);
      if (missing.length) throw new Error(`missing receipts: ${missing.join(', ')}`);
      return `${intents.length} intents all listed`;
    } finally {
      await a.close();
    }
  }, { severityOnFail: 'P2' });
});
