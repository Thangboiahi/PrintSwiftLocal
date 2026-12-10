import { test, type Browser } from '@playwright/test';
import {
  adminApproveIntent,
  applyPromo,
  closePaymentModal,
  hubApproveIntent,
  latestIntent,
  ownerPlanView,
  profilePlanView,
  startPricingCheckout,
  submitManualUpi,
  type Cycle,
  type IntentRow,
} from './helpers/billing';
import { fakeUtr } from './helpers/fixtures';
import { actorFor, openAdminSection, superadminActor } from './helpers/flows';
import { finding, flow, readState, step, userId, writeState } from './helpers/ledger';
import { emailOf, type PersonaKey } from './helpers/personas';
import { dbcheck, personaClient, rows } from './helpers/supabase-verify';
import { confirmDialog, designCheck, failShot, settle, shot, type Actor } from './helpers/ui';

const CH = '03';
const PROMO = 'E2EPCT15'; // 15% off, ₹100 cap, ₹200 minimum order (created in Ch 01)

interface Purchase {
  key: PersonaKey;
  slug: string;
  cycle: Cycle;
  addon?: boolean;
  /** true = promo must apply; false = promo must be refused (below ₹200 min order). */
  promo?: boolean;
  expectBase: number;
  approver: 'hub' | 'admin';
}

// Server-authoritative prices from subscription_plan_prices (checked in pre-flight).
const PURCHASES: Purchase[] = [
  { key: 'ownerShop', slug: 'shop_catalogue_starter', cycle: 'quarterly', promo: true, expectBase: 809, approver: 'hub' },
  { key: 'ownerShop', slug: 'addon_extra_storefront', cycle: 'monthly', addon: true, promo: false, expectBase: 149, approver: 'admin' },
  { key: 'ownerShop', slug: 'addon_counter_pos', cycle: 'monthly', addon: true, expectBase: 199, approver: 'admin' },
  { key: 'ownerRest', slug: 'restaurant_starter', cycle: 'monthly', promo: true, expectBase: 399, approver: 'hub' },
  { key: 'ownerPrint', slug: 'print_digital_starter', cycle: 'yearly', expectBase: 2880, approver: 'admin' },
  { key: 'ownerBooking', slug: 'booking_starter', cycle: 'monthly', expectBase: 399, approver: 'admin' },
  { key: 'ownerHotel', slug: 'hotel_stay_starter', cycle: 'quarterly', expectBase: 1349, approver: 'admin' },
  { key: 'ownerExpiry', slug: 'shop_catalogue_starter', cycle: 'monthly', expectBase: 299, approver: 'admin' },
  { key: 'ownerRealEstate', slug: 'agent_realestate_starter', cycle: 'monthly', expectBase: 999, approver: 'admin' },
  { key: 'ownerRealEstate', slug: 'addon_property_pack_5', cycle: 'monthly', addon: true, expectBase: 499, approver: 'admin' },
  { key: 'ownerAllInOne', slug: 'addon_extra_staff_3', cycle: 'monthly', addon: true, promo: false, expectBase: 99, approver: 'admin' },
];

const DAYS: Record<Cycle, number> = { monthly: 30, quarterly: 90, yearly: 360 };

async function planId(slug: string) {
  const [p] = await rows<{ id: string; title: string }>('subscription_plans', 'id,title', (q) => q.eq('slug', slug));
  return p;
}

async function activeSubs(key: PersonaKey) {
  return rows<{ id: string; plan_id: string; status: string; starts_at: string; expires_at: string | null; stack_quantity: number | null; parent_subscription_id: string | null }>(
    'user_subscriptions',
    'id,plan_id,status,starts_at,expires_at,stack_quantity,parent_subscription_id',
    (q) => q.eq('user_id', userId(key)).in('status', ['active', 'trialing'])
  );
}

/** Persona buys a plan/add-on through /pricing → promo → Manual UPI proof. Returns the pending intent. */
async function buy(browser: Browser, p: Purchase): Promise<IntentRow> {
  const a = await actorFor(browser, CH, p.key);
  const since = new Date(Date.now() - 5000).toISOString();
  try {
    await startPricingCheckout(a, p.slug, { cycle: p.cycle, addon: p.addon });
    if (p.key === 'ownerShop' && !p.addon) await designCheck(a, CH, 'pricing-payment-modal');
    const before = await latestIntent(userId(p.key), since);
    if (!before) throw new Error('no payment_intents row after opening checkout');
    dbcheck(CH, `${p.key} ${p.slug} intent base amount = ₹${p.expectBase} (${p.cycle})`, Number(before.base_amount_inr ?? before.amount_inr) === p.expectBase, JSON.stringify({ base: before.base_amount_inr, amount: before.amount_inr }));
    if (Number(before.base_amount_inr ?? before.amount_inr) !== p.expectBase)
      finding(CH, 'P1', `Checkout amount for ${p.slug} (${p.cycle}) does not match the published slab`, `expected ₹${p.expectBase}, intent has base ₹${before.base_amount_inr} / amount ₹${before.amount_inr}`, { file: 'app/api/payments/create-intent/route.ts' });

    if (p.promo !== undefined) {
      const r = await applyPromo(a.page, PROMO);
      const after = await latestIntent(userId(p.key), since);
      if (p.promo) {
        const expectDiscount = Math.min(100, Math.round(p.expectBase * 0.15 * 100) / 100);
        const ok = r.ok && Math.abs(Number(after?.discount_inr || 0) - expectDiscount) < 1 && !!after?.promo_code_id;
        dbcheck(CH, `${PROMO} applied on ₹${p.expectBase}: discount ₹${expectDiscount}`, ok, `ui="${r.text}" discount=${after?.discount_inr} amount=${after?.amount_inr}`);
        // Record and keep going: the subscription purchase itself is still under test.
        if (!ok) finding(CH, 'P1', `${PROMO} did not apply to an eligible ${p.slug} checkout`, `ui="${r.text}" discount=${after?.discount_inr}`, { file: 'app/api/payments/apply-promo/route.ts' });
      } else {
        const refused = !r.ok && !Number(after?.discount_inr || 0);
        dbcheck(CH, `${PROMO} refused below ₹200 min order (₹${p.expectBase})`, refused, `ui="${r.text}" discount=${after?.discount_inr}`);
        if (!refused) finding(CH, 'P1', 'Promo minimum-order rule not enforced', `${PROMO} (min ₹200) applied to a ₹${p.expectBase} ${p.slug} checkout: discount ₹${after?.discount_inr}`, { file: 'app/api/payments/apply-promo/route.ts' });
        else if (!/minimum|min\.? order|at least|₹\s?200/i.test(r.text))
          finding(CH, 'P2', 'Promo min-order refusal message does not state the minimum', `UI said: "${r.text}"`, { file: 'components/payments/UniversalPaymentModal.tsx' });
      }
    }
    const utr = await submitManualUpi(a.page);
    await shot(a.page, `03_${p.key}_${p.slug}_proof_submitted`);
    await closePaymentModal(a.page);
    const it = await latestIntent(userId(p.key), since);
    if (!it) throw new Error('intent vanished after proof submit');
    const ok = it.status === 'pending_manual' && it.upi_utr_ref === utr && !!it.payment_proof_path;
    dbcheck(CH, `${p.key} ${p.slug}: intent pending_manual with UTR + private receipt path`, ok, JSON.stringify({ status: it.status, utr: it.upi_utr_ref, proof: it.payment_proof_path }));
    if (!ok) throw new Error(`intent status ${it.status}`);
    return it;
  } finally {
    await a.close();
  }
}

async function verifyActivated(p: Purchase, it: IntentRow) {
  const [fresh] = await rows<{ status: string }>('payment_intents', 'status', (q) => q.eq('id', it.id));
  const plan = await planId(p.slug);
  const subs = await activeSubs(p.key);
  const sub = subs.find((s) => s.plan_id === plan.id);
  const days = sub?.expires_at ? Math.round((Date.parse(sub.expires_at) - Date.parse(sub.starts_at)) / 86_400_000) : null;
  const ok = fresh?.status === 'succeeded' && !!sub;
  dbcheck(CH, `${p.key} ${p.slug}: intent succeeded + subscription active`, ok, JSON.stringify({ intent: fresh?.status, sub: sub ? { days, stack: sub.stack_quantity, parent: sub.parent_subscription_id } : null }));
  if (!ok) throw new Error(`intent ${fresh?.status}, subscription ${sub ? 'present' : 'missing'}`);
  if (days !== null && Math.abs(days - DAYS[p.cycle]) > 1)
    finding(CH, 'P1', `${p.slug} ${p.cycle} subscription term is ${days}d, expected ${DAYS[p.cycle]}d`, `starts ${sub!.starts_at} expires ${sub!.expires_at}`, { file: 'fulfill_payment_intent (SQL)' });
}

test('03 · Subscriptions, add-ons, promo codes & pay-per slot unlock', async ({ browser }) => {
  const intents: { p: Purchase; it: IntentRow }[] = [];

  // ── Ch01 created E2EPCT15 with the editor's default service scope (orders/rides only), which
  //    correctly refuses subscriptions. Superadmin widens it to "Partner Subscriptions" via the UI. ──
  await step(CH, `Superadmin edits ${PROMO}: enable "Partner Subscriptions" service group`, async () => {
    const sa = await superadminActor(browser, CH);
    try {
      await openAdminSection(sa, 'Plans & Monetization');
      await sa.page.getByTestId('monetization-billing-subtab-rail').filter({ visible: true }).getByRole('tab', { name: /^Promo Codes/ }).click();
      await settle(sa.page);
      await sa.page.getByTestId(`edit-promo-${PROMO}`).first().click();
      const dlg = sa.page.getByRole('dialog', { name: new RegExp(`Edit Promo Code ${PROMO}`) });
      await dlg.waitFor();
      await dlg.getByRole('button', { name: /Where It Works & Schedule/ }).or(dlg.getByRole('tab', { name: /Where It Works & Schedule/ })).first().click();
      await settle(sa.page, 500);
      const sw =dlg.getByRole('switch', { name: /Partner Subscriptions/ }).first();
      await sw.scrollIntoViewIfNeeded();
      if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click();
      await dlg.getByRole('button', { name: 'Save Promo Code' }).last().click();
      await confirmDialog(sa.page, 'Save Promo Code');
      await settle(sa.page, 2500);
      const [promo] = await rows<{ applies_to: string[] }>('promo_codes', 'applies_to', (q) => q.eq('code', PROMO));
      const ok = !!promo?.applies_to?.includes('bulletin_subscription');
      dbcheck(CH, `${PROMO}.applies_to includes subscriptions`, ok, JSON.stringify(promo?.applies_to));
      if (!ok) throw new Error('applies_to not updated');
    } finally {
      await sa.close();
    }
  });

  // ── Free-tier baseline parity BEFORE any purchase (owner.free) ──
  await step(CH, 'owner.free (Default Free Tier): /profile ↔ /workspace/owner plan parity + Counter POS locked', async () => {
    const a = await actorFor(browser, CH, 'ownerFree');
    try {
      const prof = await profilePlanView(a);
      const own = await ownerPlanView(a);
      await designCheck(a, CH, 'owner-overview-free-tier');
      writeState({ parityFree: { profile: prof.text.slice(0, 600), owner: own.text.slice(0, 600), posLocked: own.posLocked } });
      const profFree = /Free/i.test(prof.text);
      const ownFree = /Free/i.test(own.text);
      dbcheck(CH, 'both surfaces say Free tier', profFree && ownFree, `profile="${prof.text.slice(0, 160)}" | owner="${own.text.slice(0, 160)}"`);
      if (own.posLocked !== true) throw new Error(`Counter POS nav lock for free tier = ${own.posLocked}`);
      if (!profFree || !ownFree) throw new Error('free tier not shown on both surfaces');
    } finally {
      await a.close();
    }
  }, { severityOnFail: 'P1' });

  // ── Purchases through /pricing (Monthly / Quarterly / Annual slabs, promo, manual UPI) ──
  for (const p of PURCHASES) {
    await step(CH, `${p.key} buys ${p.slug} (${p.cycle}${p.promo === true ? ', promo' : p.promo === false ? ', promo below min' : ''}) via /pricing → Manual UPI proof`, async () => {
      const it = await buy(browser, p);
      intents.push({ p, it });
      return `${it.intent_code} ₹${it.amount_inr}`;
    }, { severityOnFail: 'P0' });
  }
  writeState({ ch03Intents: intents.map((x) => ({ key: x.p.key, slug: x.p.slug, id: x.it.id, code: x.it.intent_code })) });

  // ── UTR replay: the same UTR on a second checkout must be refused ──
  await step(CH, 'UTR replay guard: re-using an already-submitted UTR is refused', async () => {
    const first = intents.find((x) => x.p.key === 'ownerShop' && x.p.slug === 'addon_extra_storefront');
    if (!first?.it.upi_utr_ref) throw new Error('BLOCKED: no earlier UTR to replay');
    const a = await actorFor(browser, CH, 'ownerBooking');
    const since = new Date(Date.now() - 5000).toISOString();
    try {
      await startPricingCheckout(a, 'addon_extra_staff_3', { cycle: 'monthly', addon: true });
      const modal = a.page.getByTestId('universal-payment-modal');
      await modal.getByTestId('payment-tab-manual-upi').click().catch(() => {});
      await modal.getByTestId('payment-utr-input').fill(first.it.upi_utr_ref);
      await modal.getByTestId('payment-submit-proof-btn').click();
      await settle(a.page, 3000);
      const it = await latestIntent(userId('ownerBooking'), since);
      const refused = it?.status !== 'pending_manual';
      const msg = ((await modal.locator('[role="alert"]').filter({ visible: true }).first().textContent().catch(() => '')) || '').trim();
      dbcheck(CH, 'replayed UTR not accepted', refused, `status=${it?.status} ui="${msg.slice(0, 160)}"`);
      await shot(a.page, '03_utr_replay_refused');
      if (!refused) throw new Error('duplicate UTR accepted');
      await closePaymentModal(a.page);
    } finally {
      await a.close();
    }
  }, { severityOnFail: 'P0' });

  // ── Hub Manager approvals (Payment Proofs desk) ──
  const hubOnes = intents.filter((x) => x.p.approver === 'hub');
  const hm = await actorFor(browser, CH, 'hubmgr', { viewport: 'desktop' });
  try {
    for (const { p, it } of hubOnes) {
      await step(CH, `Hub Manager approves ${it.intent_code} (${p.slug}) in Payments › Payment Proofs`, async () => {
        try {
          await hubApproveIntent(hm, it);
        } catch (e) {
          const list = await hm.page.locator('[data-testid^="hub-payment-intent-row-"]').count();
          const s = await shot(hm.page, `03_hub_payments_missing_${it.intent_code}`);
          finding(CH, 'P1', 'Hub Manager Payment Proofs list never shows pending manual-UPI intents', `Intent ${it.intent_code} (hub ${it.hub_id}, pending_manual) is not listed; ${list} rows rendered. HubPaymentsPanel selects the nonexistent payment_intents.proof_image_url column; Supabase returns {error} (no throw) so the .catch() fallback never runs and the list is always empty. Hub managers with can_confirm_manual_payments cannot approve anything.`, { file: 'components/workspaces/hub-manager/HubPaymentsPanel.tsx', shot: s });
          p.approver = 'admin'; // superadmin queue picks it up below
          throw e;
        }
        await verifyActivated(p, it);
      }, { onFail: failShot(hm, `hub-approve-${it.intent_code}`) });
    }
  } finally {
    await hm.close();
  }

  // ── Superadmin approvals (Treasury & Disputes › Payment Verification Queue) ──
  const sa = await superadminActor(browser, CH);
  try {
    await sa.page.goto('/admin', { waitUntil: 'load' });
    await settle(sa.page, 2500);
    for (const { p, it } of intents.filter((x) => x.p.approver === 'admin')) {
      await step(CH, `Superadmin approves ${it.intent_code} (${p.key} · ${p.slug}) in Payment Verification Queue`, async () => {
        const [cur] = await rows<{ status: string }>('payment_intents', 'status', (q) => q.eq('id', it.id));
        if (cur?.status !== 'succeeded') await adminApproveIntent(sa, it);
        await verifyActivated(p, it);
      }, { onFail: failShot(sa, `admin-approve-${it.intent_code}`), severityOnFail: 'P0' });
    }
    await designCheck(sa, CH, 'admin-payment-verification-queue');
  } finally {
    await sa.close();
  }

  // ── Additive add-on quotas (entitlements resolved by the DB, shown in the workspace) ──
  await step(CH, 'Stacked add-ons are additive: Shop 1+1 storefronts, POS unlocked; Real Estate 5+5 property slots; All-in-One 3+3 staff', async () => {
    const out: string[] = [];
    for (const [key, field, expect] of [
      ['ownerShop', 'max_listings', 2],
      ['ownerRealEstate', 'max_real_estate_listings', 10],
      ['ownerAllInOne', 'max_staff', 6],
    ] as [PersonaKey, string, number][]) {
      const { client } = await personaClient(emailOf(key));
      const { data, error } = await client.rpc('get_effective_entitlements', { p_user_id: userId(key) });
      if (error) {
        out.push(`${key}: rpc error ${error.message.slice(0, 80)}`);
        continue;
      }
      const j = JSON.stringify(data);
      const m = j.match(new RegExp(`"${field}"\\s*:\\s*(\\d+)`));
      out.push(`${key}.${field}=${m?.[1] ?? '?'} (expect ${expect})`);
      if (m && Number(m[1]) !== expect) finding(CH, 'P1', `Add-on quota not additive for ${key}`, `${field}=${m[1]}, expected ${expect}`, { file: 'SQL entitlement resolver' });
    }
    return out.join('; ');
  });

  // ── /profile ↔ /workspace/owner parity for subscribed accounts ──
  for (const [key, planSlug, addonSlugs, posExpectLocked] of [
    ['ownerShop', 'shop_catalogue_starter', ['addon_extra_storefront', 'addon_counter_pos'], false],
    ['ownerRealEstate', 'agent_realestate_starter', ['addon_property_pack_5'], true],
    ['ownerAllInOne', 'merchant_all_in_one_starter', ['addon_extra_staff_3'], false],
    ['ownerPrint', 'print_digital_starter', [], true],
  ] as [PersonaKey, string, string[], boolean][]) {
    await step(CH, `${key}: /profile "My Plan, Add-Ons & Passes" ↔ /workspace/owner "Overview & Plan" match (plan, add-ons, POS lock)`, async () => {
      const a = await actorFor(browser, CH, key);
      try {
        const plan = await planId(planSlug);
        const addons = await Promise.all(addonSlugs.map(planId));
        const prof = await profilePlanView(a);
        await shot(a.page, `03_${key}_profile_plan_card`);
        const own = await ownerPlanView(a);
        await designCheck(a, CH, `owner-overview-${key}`);
        const short = (t: string) => t.replace(/\s*\(.*\)$/, '').slice(0, 24);
        const miss: string[] = [];
        for (const [label, t] of [['profile', prof.text], ['owner', own.text]] as const) {
          if (!t.includes(short(plan.title))) miss.push(`${label}: plan "${plan.title}"`);
          for (const ad of addons) if (!t.includes(short(ad.title))) miss.push(`${label}: add-on "${ad.title}"`);
        }
        const posOk = own.posLocked === posExpectLocked;
        dbcheck(CH, `${key} parity`, !miss.length && posOk, `missing=[${miss.join('; ')}] posLocked=${own.posLocked} (expect ${posExpectLocked})`);
        if (miss.length) finding(CH, 'P1', `/profile and /workspace/owner disagree for ${key}`, `Missing: ${miss.join('; ')}. profile="${prof.text.slice(0, 200)}" owner="${own.text.slice(0, 200)}"`, { file: 'app/profile/page.tsx, components/workspaces/shared/OwnerOverviewAndPlanPanel.tsx' });
        if (!posOk) finding(CH, 'P1', `Counter POS lock state wrong for ${key}`, `nav shows locked=${own.posLocked}, expected ${posExpectLocked}`, { file: 'components/workspaces/OwnerStaffWorkspace.tsx' });
        if (miss.length || !posOk) throw new Error(`parity mismatch: ${miss.join('; ')} pos=${own.posLocked}`);
      } finally {
        await a.close();
      }
    }, { severityOnFail: 'P1' });
  }

  // ── Slot-first Pay-Per Property Unlock (owner.print has 0 real-estate slots) ──
  let passOrderId = '';
  await step(CH, 'owner.print: Post Property [Pay-Per] → slot-unlock checkout → UTR submitted (pass pending)', async () => {
    const a = await actorFor(browser, CH, 'ownerPrint');
    try {
      await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
      const btn = a.page.getByTestId('create-new-property-btn').filter({ visible: true }).first();
      await btn.waitFor({ timeout: 60_000 });
      await settle(a.page, 2000);
      const kase = await btn.getAttribute('data-post-property-case');
      dbcheck(CH, 'Post Property case = pay_per for a print owner', kase === 'pay_per', String(kase));
      if (kase !== 'pay_per') throw new Error(`Post Property case is ${kase}`);
      await btn.click();
      const dlg = a.page.locator('[role="dialog"][aria-modal="true"]').filter({ visible: true }).last();
      await dlg.waitFor();
      await a.page.getByTestId('slot-unlock-deal-real_estate_sale').click();
      await dlg.locator('input[type="number"]').nth(0).fill('2500000');
      await dlg.locator('input[type="number"]').nth(1).fill('2400');
      await a.page.getByTestId('slot-unlock-included-limits').waitFor().catch(() => {});
      await designCheck(a, CH, 'payper-slot-unlock-checkout');
      const utrBox = dlg.getByPlaceholder('e.g., 432918472910');
      await utrBox.waitFor({ timeout: 8_000 }).catch(() => {});
      if (!(await utrBox.isVisible().catch(() => false))) {
        const upiBtn = dlg.getByRole('button', { name: /UPI/ }).filter({ hasNotText: /Counter|Office/ });
        if (await upiBtn.count()) await upiBtn.first().click();
      }
      if (await utrBox.isVisible().catch(() => false)) {
        await utrBox.fill(fakeUtr());
      } else {
        const methods = (await dlg.getByRole('button').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).filter((t) => /Payment|UPI|Counter/i.test(t));
        finding(
          CH,
          'P1',
          'Property Pay-Per pass checkout offers no UPI / UTR option',
          `/workspace/owner?tab=listings → Post Property [Pay-Per] → For Sale: payment methods = ${JSON.stringify(methods)}. The manual-UPI UTR path for the slot-first unlock is unavailable (pay-per payment policy upi_enabled=false for real_estate_sale), so the pass can only be paid at the hub counter.`,
          { file: 'components/monetization/PayPerCheckoutModal.tsx' }
        );
        await dlg.getByRole('button', { name: /Office \/ Counter Desk Payment/ }).first().click();
      }
      await dlg.getByRole('button', { name: /Pay & Submit/ }).click();
      const rpcResp = a.page
        .waitForResponse((r) => /\/rest\/v1\/(rpc\/[a-z_]*pay_per|pay_per_orders)/.test(r.url()) && r.request().method() === 'POST', { timeout: 20_000 })
        .catch(() => null);
      const confirmBox = a.page.locator('[role="alertdialog"], [role="dialog"]').filter({ hasText: /Confirm Property Pass Payment/ }).last();
      const confirmed = await confirmBox.waitFor({ timeout: 10_000 }).then(() => true).catch(() => false);
      if (confirmed) await confirmBox.getByRole('button', { name: /confirm|submit|pay/i }).last().click();
      const resp = await rpcResp;
      const respTxt = resp ? `${resp.status()} ${(await resp.text().catch(() => '')).slice(0, 240)}` : 'no pay-per request sent';
      await settle(a.page, 3000);
      const alerts = (await a.page.locator('[role="alert"]').filter({ visible: true }).allInnerTexts().catch(() => [])).join(' | ').replace(/\s+/g, ' ').slice(0, 300);
      await shot(a.page, '03_payper_after_submit');
      const [o] = await rows<{ id: string; status: string; pass_status: string | null; duration_days: number; amount_inr: number; module_key: string; quote_breakdown: unknown }>(
        'pay_per_orders',
        'id,status,pass_status,duration_days,amount_inr,module_key,quote_breakdown',
        (q) => q.eq('user_id', userId('ownerPrint')).order('created_at', { ascending: false }).limit(1)
      );
      if (!dbcheck(CH, 'pay_per_orders row pending', !!o && /pending/.test(o.status), `${JSON.stringify(o ?? null).slice(0, 300)} confirm=${confirmed} resp=${respTxt} alerts=${alerts}`)) throw new Error(`no pending order — confirm=${confirmed} resp=${respTxt} alerts=${alerts}`);
      passOrderId = o.id;
      writeState({ payPerOrderId: o.id });
      const label = JSON.stringify(o.quote_breakdown || {}).match(/"label"\s*:\s*"([^"]+)"/)?.[1] || '';
      const labelled = Number(label.match(/(\d+)\s*Days/i)?.[1] || 0);
      if (labelled && labelled !== o.duration_days)
        finding(CH, 'P1', 'Real-estate Pay-Per slab grants fewer days than its label', `Selected "${label}" but pay_per_orders.duration_days = ${o.duration_days}. pay_per_pricing_configs.real_estate_sale slabs: "15 Days Listing" → days 7, "30 Days Standard" → days 14.`, { file: 'pay_per_pricing_configs (data) / PayPerMonetizationStudio' });
      const ban = a.page.getByText(/Payment submitted/i).first();
      await ban.waitFor({ timeout: 10_000 }).catch(() => {});
      const kase2 = await a.page.getByTestId('create-new-property-btn').filter({ visible: true }).first().getAttribute('data-post-property-case');
      dbcheck(CH, 'Post Property case = verifying after submit', kase2 === 'verifying', String(kase2));
    } finally {
      await a.close();
    }
  }, { severityOnFail: 'P0' });

  await step(CH, 'Superadmin approves the property pass in Pay-Per Orders (Approve & Activate)', async () => {
    if (!passOrderId) {
      // Targeted rerun (STEP_ONLY): reuse owner.print's pending pass order from the DB.
      const [pending] = await rows<{ id: string }>('pay_per_orders', 'id', (q) =>
        q.eq('user_id', userId('ownerPrint')).eq('status', 'pending_verification').order('created_at', { ascending: false }).limit(1));
      passOrderId = pending?.id || '';
    }
    if (!passOrderId) throw new Error('BLOCKED: no pay-per order');
    const s2 = await superadminActor(browser, CH);
    try {
      await s2.page.goto('/admin?tab=pay_per_orders', { waitUntil: 'load' });
      await settle(s2.page, 3000);
      const approve = s2.page.getByRole('button', { name: /Approve & Activate/ }).filter({ visible: true }).first();
      await approve.waitFor({ timeout: 30_000 });
      await designCheck(s2, CH, 'admin-pay-per-orders');
      await approve.click();
      await settle(s2.page, 3000);
      const confirmVisible = await s2.page.locator('[role="alertdialog"]').filter({ visible: true }).count();
      if (confirmVisible) await s2.page.locator('[role="alertdialog"]').filter({ visible: true }).last().getByRole('button').last().click();
      else finding(CH, 'P2', 'Pay-Per "Approve & Activate" has no confirmation step', 'One click calls review_pay_per_order(approve) directly; AGENTS.md requires <ConfirmDialog/> for impactful actions.', { file: 'components/workspaces/superadmin/PayPerMonetizationStudio.tsx' });
      await settle(s2.page, 2000);
      const [o] = await rows<{ status: string; pass_status: string | null; paid_until: string | null }>('pay_per_orders', 'status,pass_status,paid_until', (q) => q.eq('id', passOrderId));
      if (!dbcheck(CH, 'pass available after approval', o?.pass_status === 'available', JSON.stringify(o))) throw new Error(`pass ${o?.pass_status}`);
    } finally {
      await s2.close();
    }
  }, { severityOnFail: 'P0' });

  await step(CH, 'owner.print sees "Pass Ready (1)" → opens clamped PropertyEditorModal (no save yet)', async () => {
    const a = await actorFor(browser, CH, 'ownerPrint');
    try {
      await a.page.goto('/workspace/owner?tab=listings', { waitUntil: 'load' });
      const btn = a.page.getByTestId('create-new-property-btn').filter({ visible: true }).first();
      await btn.waitFor({ timeout: 60_000 });
      await settle(a.page, 2500);
      const txt = ((await btn.textContent()) || '').replace(/\s+/g, ' ');
      if (!/Pass Ready \(1\)/.test(txt)) throw new Error(`button reads "${txt}"`);
      await btn.click();
      const dlg = a.page.locator('[role="dialog"][aria-modal="true"]').filter({ visible: true }).last();
      await dlg.waitFor();
      await settle(a.page, 1500);
      const body = ((await dlg.innerText()) || '').replace(/\s+/g, ' ');
      await designCheck(a, CH, 'property-editor-pass-bound');
      const clampHint = /pass|Pay-Per|For Sale|locked|2,?5|25,00,000|1[05] photos|10 photo/i.test(body);
      dbcheck(CH, 'editor shows pass-bound limits', clampHint, body.slice(0, 300));
      // Close without saving: Chapter 4 consumes the pass.
      await a.page.keyboard.press('Escape');
      await settle(a.page, 800);
      const discard = a.page.getByRole('button', { name: /discard|leave|close without/i }).filter({ visible: true }).first();
      if (await discard.count()) await discard.click();
    } finally {
      await a.close();
    }
  }, { severityOnFail: 'P1' });

  // ── Pending vs approved views for the profile card (owner.print pass row) ──
  await step(CH, 'owner.print /profile lists the available pay-per pass', async () => {
    const a = await actorFor(browser, CH, 'ownerPrint');
    try {
      const prof = await profilePlanView(a);
      const row = a.page.getByTestId('profile-pay-per-passes-row');
      const has = await row.isVisible().catch(() => false);
      dbcheck(CH, 'profile-pay-per-passes-row visible', has, prof.text.slice(0, 300));
      if (!has) throw new Error('no pay-per pass row on /profile');
    } finally {
      await a.close();
    }
  }, { severityOnFail: 'P2' });

  flow(CH, 'chapter 03 complete', 'PASS', `${intents.length} intents`);
  void readState;
});
