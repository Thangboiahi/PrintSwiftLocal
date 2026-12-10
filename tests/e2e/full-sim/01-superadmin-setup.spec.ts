import { test } from '@playwright/test';
import { RUN_TAG } from './helpers/env';
import { finding, step, writeState, userId } from './helpers/ledger';
import { emailOf } from './helpers/personas';
import { dbcheck, hubId, rows, sb } from './helpers/supabase-verify';
import { confirmDialog, designCheck, failShot, loginSuperadmin, newActor, pickCustomSelect, settle, type Actor } from './helpers/ui';

const CH = '01';
export const E2E_PROMO = 'E2EPCT15';

async function openAdminSection(a: Actor, label: string) {
  // A failed earlier step may leave a modal open; close it like a user would.
  for (let i = 0; i < 3; i++) await a.page.keyboard.press('Escape').catch(() => {});
  const nav = a.page.getByTestId('superadmin-desktop-sidebar-scroll-body').getByRole('button', { name: label, exact: true }).first();
  await nav.click();
  await settle(a.page, 1500);
  const crash = await a.page.getByText(/Something went wrong|Application error|Unhandled Runtime Error/i).count();
  if (crash) throw new Error(`error boundary visible after opening "${label}"`);
}

async function setRole(a: Actor, email: string, roleLabel: string) {
  const { page } = a;
  const search = page.getByPlaceholder('Search user name, email, or role…');
  await search.fill(email);
  await settle(page, 1200);
  const row = page.getByText(email, { exact: false }).filter({ visible: true }).first();
  await row.waitFor({ state: 'visible' });
  const container = row.locator('xpath=ancestor::*[.//*[@data-testid="custom-select-trigger"]][1]');
  const trigger = container.getByTestId('custom-select-trigger').first();
  if (((await trigger.textContent()) || '').trim() === roleLabel) return 'already had role';
  await pickCustomSelect(page, trigger, roleLabel);
  await confirmDialog(page, /Confirm Role Grant|Confirm Demotion/);
  await settle(page, 1500);
  return 'granted via ConfirmDialog';
}

test('01 · Superadmin platform setup via /admin', async ({ browser }) => {
  const a = await newActor(browser, CH, 'superadmin', { viewport: 'desktop' });
  await loginSuperadmin(a);
  await a.page.goto('/admin', { waitUntil: 'load' });
  await settle(a.page, 2500);

  await step(CH, 'Command Overview renders with Needs-Attention queues & KPIs', async () => {
    await a.page.getByTestId('superadmin-command-center-overview').waitFor();
    await a.page.getByTestId('command-center-kpi-grid').waitFor();
    await designCheck(a, CH, 'admin-command-overview');
    // Live Pay-Per KPI query: verify the column the UI filters on actually exists.
    const { error } = await sb.from('pay_per_orders').select('id').limit(1).gt('expires_at', new Date().toISOString());
    if (error)
      finding(CH, 'P1', 'Command Overview "Live Pay-Per Passes" KPI query 400s', `pay_per_orders has no expires_at column (${error.message}); KPI permanently shows 0. Filter should use paid_until / pass_status.`, {
        file: 'components/workspaces/superadmin/CommandCenterOverview.tsx',
      });
  }, { onFail: failShot(a, 'overview') });

  await step(CH, 'Users & Roles: promote hubmgr.e2e → Hub Manager', async () => {
    await openAdminSection(a, 'Users & Roles');
    await setRole(a, emailOf('hubmgr'), 'Hub Manager');
    const [p] = await rows<{ role: string }>('profiles', 'role', (q) => q.eq('id', userId('hubmgr')));
    if (!dbcheck(CH, 'profiles.role = hub_manager', p?.role === 'hub_manager', `role=${p?.role}`)) throw new Error(`role is ${p?.role}`);
  }, { onFail: failShot(a, 'role-hubmgr') });

  await step(CH, 'Users & Roles: promote mediator.e2e → Dispatch Mediator', async () => {
    await setRole(a, emailOf('mediator'), 'Dispatch Mediator');
    const [p] = await rows<{ role: string }>('profiles', 'role', (q) => q.eq('id', userId('mediator')));
    if (!dbcheck(CH, 'profiles.role = mediator', p?.role === 'mediator', `role=${p?.role}`)) throw new Error(`role is ${p?.role}`);
    await designCheck(a, CH, 'admin-users-roles');
  }, { onFail: failShot(a, 'role-mediator') });

  await step(CH, 'Localities & Hubs: assign hubmgr.e2e to Lamka hub (confirm manual payments)', async () => {
    await openAdminSection(a, 'Localities & Hubs');
    await a.page.getByRole('button', { name: /^Managers \(\d+\)$/ }).first().click();
    const dlg = a.page.getByRole('dialog', { name: 'Hub Managers' });
    await dlg.waitFor();
    await pickCustomSelect(a.page, dlg.getByRole('combobox', { name: 'Select User' }), /E2E Hub Manager/, 'E2E Hub');
    await pickCustomSelect(a.page, dlg.getByRole('combobox', { name: 'Select Hub' }), /Lamka|Churachandpur/);
    const cb = dlg.getByLabel('Confirm manual payments');
    if (!(await cb.isChecked())) await cb.check();
    await dlg.getByRole('button', { name: 'Assign', exact: true }).click();
    await settle(a.page, 2000);
    const hm = await rows<{ hub_id: string; is_active: boolean; can_confirm_manual_payments: boolean }>('hub_managers', 'hub_id,is_active,can_confirm_manual_payments', (q) => q.eq('profile_id', userId('hubmgr')));
    const ok = hm.some((r) => r.is_active && r.can_confirm_manual_payments);
    dbcheck(CH, 'hub_managers row active w/ manual-payment permission', ok, JSON.stringify(hm));
    if (!ok) throw new Error('hub_managers row missing');
    if (hm[0]?.hub_id !== (await hubId())) throw new Error('assigned to wrong hub');
    await dlg.getByRole('button', { name: 'Close Hub Managers' }).click();
  }, { onFail: failShot(a, 'assign-hubmgr') });

  await step(CH, `Plans & Monetization: create promo ${E2E_PROMO} (15% off, ₹100 cap, ₹200 min order)`, async () => {
    await openAdminSection(a, 'Plans & Monetization');
    await a.page.getByTestId('monetization-billing-subtab-rail').filter({ visible: true }).getByRole('tab', { name: /^Promo Codes/ }).click();
    await settle(a.page);
    await a.page.getByTestId('add-promo-code-btn').click();
    await a.page.getByPlaceholder('e.g. LAMKA50').fill(E2E_PROMO);
    await a.page.getByPlaceholder('e.g. Flat ₹50 off local deliveries and orders in Lamka').fill(`${RUN_TAG} 15% e2e promo`);
    await a.page.getByRole('button', { name: 'Percentage Off (%)' }).click();
    const promoDlg = a.page.getByRole('dialog', { name: 'Create Promo Code' });
    const nums = promoDlg.locator('input[type="number"]');
    await nums.first().fill('15');
    // switch[0]=Offer Active, [1]=max cap, [2]=min order.
    const switches = promoDlg.getByRole('switch');
    const swCount = await switches.count();
    if (swCount < 3) throw new Error(`expected cap + min-order switches, found ${swCount}`);
    // F-07 (v40q1): every switch needs an accessible name (aria-label / labelledby / own text).
    const unnamed: number[] = [];
    for (let i = 0; i < swCount; i++) {
      const sw = switches.nth(i);
      const named = (await sw.getAttribute('aria-label')) || (await sw.getAttribute('aria-labelledby')) || ((await sw.innerText().catch(() => '')) || '').trim();
      if (!named) unnamed.push(i);
    }
    if (unnamed.length)
      finding(CH, 'P2', 'Promo editor toggle switches have no accessible name', `role="switch" indexes ${unnamed.join(', ')} of ${swCount} have no aria-label, aria-labelledby or text; screen readers announce "switch" only.`, { file: 'components/workspaces/superadmin/PromoCodeEditorModal.tsx' });
    if ((await switches.nth(1).getAttribute('aria-checked')) !== 'true') await switches.nth(1).click();
    if ((await switches.nth(2).getAttribute('aria-checked')) !== 'true') await switches.nth(2).click();
    await settle(a.page, 400);
    const allNums = await nums.filter({ visible: true }).all();
    if (allNums.length < 3) throw new Error(`expected 3 numeric inputs after toggles, found ${allNums.length}`);
    await allNums[1].fill('100');
    await allNums[2].fill('200');
    await promoDlg.getByRole('button', { name: 'Create Promo Code' }).last().click();
    await confirmDialog(a.page, 'Create Promo Code');
    await settle(a.page, 2500);
    const [promo] = await rows<Record<string, unknown>>('promo_codes', '*', (q) => q.eq('code', E2E_PROMO));
    dbcheck(CH, 'promo_codes row persisted', !!promo, JSON.stringify(promo || {}).slice(0, 300));
    if (!promo) throw new Error('promo not persisted');
    writeState({ promoCode: E2E_PROMO });
    const capOk = Number(promo.max_discount_inr) === 100 && Number(promo.min_order_inr) === 200;
    if (!capOk) finding(CH, 'P1', 'Promo editor did not persist cap/min-order toggles as entered', `max_discount_inr=${promo.max_discount_inr} min_order_inr=${promo.min_order_inr}`, { file: 'components/workspaces/superadmin/PromoCodeEditorModal.tsx' });
  }, { onFail: failShot(a, 'promo') });

  for (const sub of ['Pay-Per Slabs', 'Payment Policies', 'Subscription Plans']) {
    await step(CH, `Plans & Monetization › ${sub} renders`, async () => {
      await a.page.getByTestId('monetization-billing-subtab-rail').filter({ visible: true }).getByRole('tab', { name: sub }).click();
      await settle(a.page);
      await designCheck(a, CH, `admin-monetization-${sub}`);
    }, { onFail: failShot(a, `mon-${sub}`) });
  }
  await step(CH, 'Base plans + stackable add-ons all listed', async () => {
    for (const slug of ['default-free-tier', 'shop_catalogue_starter', 'print_digital_starter', 'merchant_all_in_one_starter', 'civic_institution_free']) {
      if (slug === 'default-free-tier') await a.page.getByTestId('pinned-default-free-plan-card').waitFor();
      else await a.page.getByTestId(`plan-card-${slug}`).waitFor();
    }
    await a.page.getByTestId('primary-tab-addon-packs').click();
    await a.page.getByText('Counter POS Desk').first().waitFor();
    await a.page.getByText('+5 Real Estate Property Slots').first().waitFor();
  }, { onFail: failShot(a, 'plans-list') });

  for (const section of ['Categories & Fields', 'Brand & Homepage', 'Public, Govt & Schools', 'Treasury & Disputes', 'Official Assets', 'Subscribers & Referrals', 'Support & Ideas', 'CSV / Excel Import-Export', 'Approvals & Reports', 'Listings', 'Partners', 'Bulletins', 'Business Claims']) {
    await step(CH, `Admin section "${section}" renders without error boundary`, async () => {
      await openAdminSection(a, section);
      await designCheck(a, CH, `admin-${section}`);
    }, { onFail: failShot(a, `section-${section}`) });
  }

  await step(CH, 'Mobile 390px: /admin console usable (drawer nav, no overflow)', async () => {
    await a.page.setViewportSize({ width: 390, height: 844 });
    await a.page.goto('/admin', { waitUntil: 'load' });
    await settle(a.page, 2000);
    await designCheck(a, CH, 'admin-mobile');
    await a.page.setViewportSize({ width: 1440, height: 900 });
  }, { onFail: failShot(a, 'admin-mobile') });

  await a.close();
});
