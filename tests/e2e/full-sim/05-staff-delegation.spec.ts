import { test, type Browser } from '@playwright/test';
import { RUN_TAG } from './helpers/env';
import { actorFor } from './helpers/flows';
import { finding, flow, step, userId, writeState } from './helpers/ledger';
import { emailOf, type PersonaKey } from './helpers/personas';
import { dbcheck, personaClient, rows, sb } from './helpers/supabase-verify';
import { confirmDialog, settle, shot, type Actor } from './helpers/ui';

const CH = '05';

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

async function firstListing(key: PersonaKey) {
  const r = await rows<{ id: string; title: string; status: string }>('listings', 'id,title,status', async (q) =>
    q.eq('owner_id', await userId(key)).ilike('title', `%${RUN_TAG}%`).neq('listing_vertical', 'real_estate').order('created_at')
  );
  if (!r.length) throw new Error(`BLOCKED: ${key} has no ${RUN_TAG} listing (Ch4)`);
  return r.find((x) => x.status === 'published') || r[0];
}

async function delegation(owner: PersonaKey, staff: PersonaKey) {
  const [d] = await rows<{ id: string; status: string; vertical_scopes: unknown; permissions: unknown; assigned_listing_ids: unknown }>(
    'staff_delegations',
    'id,status,vertical_scopes,permissions,assigned_listing_ids',
    async (q) => q.eq('owner_id', await userId(owner)).eq('staff_id', await userId(staff)).order('invited_at', { ascending: false })
  );
  return d;
}

const PAIRS: { owner: PersonaKey; staff: PersonaKey }[] = [
  { owner: 'ownerShop', staff: 'staffShop' },
  { owner: 'ownerPrint', staff: 'staffPrint' },
];

test('05 · Staff delegation & scope isolation', async ({ browser }) => {
  test.setTimeout(40 * 60_000);
  for (const { owner, staff } of PAIRS) {
    await step(CH, `${owner} invites ${staff} by email (Owner › Staff › Invite / Delegate Staff)`, async () => {
      const l = await firstListing(owner);
      const existing = await delegation(owner, staff);
      if (existing && /pending|invited|active/.test(existing.status))
        throw new Error(`BLOCKED: re-run — delegation ${existing.status} from an earlier attempt (invite UI passed then)`);
      return withActor(browser, owner, async (a) => {
        await a.page.goto('/workspace/owner?tab=staff', { waitUntil: 'load' });
        await a.page.getByTestId('staff-delegation-manager').waitFor({ timeout: 60_000 });
        await settle(a.page, 2500);
        const seats = ((await a.page.getByTestId('staff-seat-meter').innerText().catch(() => '')) || '').replace(/\s+/g, ' ');
        const open = a.page.getByTestId('open-invite-staff-modal-btn');
        if (await open.isDisabled().catch(() => false)) throw new Error(`invite disabled — seats: ${seats}`);
        await open.click();
        const dlg = a.page.getByRole('dialog', { name: /Invite \/ Delegate Staff Member/ }).last();
        await dlg.waitFor();
        const target = dlg.getByText('Target Business Listing *');
        if (await target.count()) {
          await target.locator('xpath=following::button[1]').click();
          // CustomSelectModal options are role="radio" (multi-listing owners since C4-01).
          const name = new RegExp(l.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
          await a.page.getByRole('radio', { name }).or(a.page.getByRole('button', { name })).last().click();
        }
        await dlg.getByRole('button', { name: 'Lookup by Email' }).click();
        await dlg.getByPlaceholder('staff@example.com').fill(emailOf(staff));
        await dlg.getByRole('button', { name: /Find Account/ }).click();
        const submit = dlg.getByRole('button', { name: /^Delegate @/ });
        await submit.waitFor({ timeout: 20_000 });
        // Grant every operational scope offered for this vertical.
        const boxes = dlg.locator('input[type="checkbox"]');
        for (let i = 0; i < (await boxes.count()); i++) {
          const b = boxes.nth(i);
          if (!(await b.isChecked()) && (await b.isEnabled())) await b.check({ force: true });
        }
        const label = ((await submit.textContent()) || '').trim();
        await submit.click();
        await confirmDialog(a.page, label);
        await settle(a.page, 3000);
        await shot(a.page, `05_${owner}_invited`);
        const d = await delegation(owner, staff);
        const ok = !!d && /pending|invited/.test(d.status);
        dbcheck(CH, `${staff} delegation pending`, ok, JSON.stringify(d));
        if (!ok) throw new Error(`delegation=${JSON.stringify(d)} seats="${seats}"`);
        return `seats: ${seats}`;
      });
    });

    await step(CH, `${staff} accepts the invitation in /workspace/staff`, async () => {
      const pending = await delegation(owner, staff);
      await withActor(browser, staff, async (a) => {
        await a.page.goto('/workspace/staff', { waitUntil: 'load' });
        await settle(a.page, 3000);
        // A not-yet-staff user is redirected to the /workspace hub, where PendingStaffInvitesPanel offers "Accept Role".
        const hubAccept = a.page.getByTestId(`staff-invite-accept-${pending?.id}`).filter({ visible: true }).first();
        const banner = a.page.getByTestId('staff-pending-invitations-banner');
        await hubAccept.or(banner).first().waitFor({ timeout: 45_000 });
        if (await hubAccept.isVisible().catch(() => false)) {
          const resp = a.page.waitForResponse((r) => /respond_to_staff_delegation|staff/.test(r.url()) && r.request().method() !== 'GET', { timeout: 15_000 }).catch(() => null);
          await hubAccept.click();
          const r = await resp;
          const body = r ? `${r.status()} ${r.url().replace(/^.*\/(rest|api)\//, '/$1/')} ${(await r.text().catch(() => '')).slice(0, 200)}` : 'no mutation request observed';
          await settle(a.page, 1500);
          await shot(a.page, `05_${staff}_after_accept_click`);
          flow(CH, `${staff} Accept Role response`, r && r.ok() ? 'PASS' : 'FAIL', body);
          if (/seats are not enabled on your current subscription plan/i.test(body))
            finding(CH, 'P1', 'Staff invite to a draft listing can be sent but never accepted', `Owner-level entitlements show staffing enabled (seat meter 0/1) so the invite is allowed, but enforce_and_audit_staff_delegation_v18a checks get_effective_entitlements(owner, listing_id), which returns staffing.enabled=false for a draft listing. The staff member sees "Delegated staff seats are not enabled on your current subscription plan". ${body.slice(0, 160)}`, { file: 'DB enforce_and_audit_staff_delegation_v18a / get_effective_entitlements; components/workspaces/**/StaffDelegationManager (target listing picker)' });
        } else {
          await banner.getByRole('button', { name: /Accept (Invitation|Role)/ }).first().click();
          await confirmDialog(a.page).catch(() => {});
        }
        await settle(a.page, 3500);
        await a.page.goto('/workspace/staff', { waitUntil: 'load' });
        await settle(a.page, 3000);
        await a.page.getByTestId('staff-active-assignment-card').waitFor({ timeout: 30_000 });
        await shot(a.page, `05_${staff}_accepted`);
      });
      const d = await delegation(owner, staff);
      dbcheck(CH, `${staff} delegation active`, d?.status === 'active', JSON.stringify(d));
      if (d?.status !== 'active') throw new Error(`status=${d?.status}`);
    });
  }

  await step(CH, 'staff.shop updates stock status on the owner\'s tracked product from the staff desk', async () => {
    const l = await firstListing('ownerShop');
    const [p] = await rows<{ id: string; title: string; in_stock: boolean }>('marketplace_products', 'id,title,in_stock', (q) =>
      q.eq('listing_id', l.id).eq('track_inventory', true)
    );
    if (!p) throw new Error('BLOCKED: no tracked product (Ch4)');
    await withActor(browser, 'staffShop', async (a) => {
      await a.page.goto('/workspace/staff', { waitUntil: 'load' });
      await settle(a.page, 2500);
      await a.page.getByTestId('staff-quick-card-shop-kitchen').or(a.page.getByTestId('staff-quick-card-quick-stock')).first().click();
      await settle(a.page, 3000);
      await a.page.getByRole('button', { name: /^\s*Quick Stock/ }).or(a.page.getByRole('tab', { name: /^\s*Quick Stock/ })).filter({ visible: true }).first().click();
      const row = a.page.getByRole('row').filter({ hasText: p.title });
      await row.getByRole('button', { name: /^(In Stock|Out of Stock)$/ }).click();
      const confirm = a.page.locator('[role="alertdialog"]').filter({ visible: true });
      if (await confirm.waitFor({ timeout: 4000 }).then(() => true, () => false)) await confirmDialog(a.page);
      await settle(a.page, 2500);
      await shot(a.page, '05_staff_shop_stock');
    });
    const [after] = await rows<{ in_stock: boolean }>('marketplace_products', 'in_stock', (q) => q.eq('id', p.id));
    dbcheck(CH, 'stock status toggled by staff', after?.in_stock === !p.in_stock, `${p.in_stock} → ${after?.in_stock}`);
    if (after?.in_stock !== !p.in_stock) throw new Error(`in_stock ${p.in_stock} → ${after?.in_stock}`);
  });

  await step(CH, 'staff.print opens the delegated Print Queue', async () => {
    await withActor(browser, 'staffPrint', async (a) => {
      await a.page.goto('/workspace/staff', { waitUntil: 'load' });
      await settle(a.page, 2500);
      const card = a.page.getByTestId('staff-quick-card-print-queue');
      await card.waitFor({ timeout: 30_000 });
      await card.click();
      await settle(a.page, 3000);
      await shot(a.page, '05_staff_print_queue');
      const body = ((await a.page.locator('main').innerText().catch(() => '')) || '').replace(/\s+/g, ' ');
      if (!/print|queue|job/i.test(body)) throw new Error('print queue did not render');
    });
  });

  // ── Negative probes: normal user JWT (anon key + password sign-in), never service-role ──
  await step(CH, 'staff RLS probes: cannot delete listings, self-delegate, touch billing or another owner\'s listing', async () => {
    const shopL = await firstListing('ownerShop');
    const restL = await firstListing('ownerRest');
    const { client, userId: sid } = await personaClient(emailOf('staffShop'));
    const out: string[] = [];
    let leaks = 0;

    const del = await client.from('listings').delete().eq('id', shopL.id).select('id');
    const stillThere = (await rows('listings', 'id', (q) => q.eq('id', shopL.id))).length === 1;
    out.push(`delete listing: rows=${del.data?.length ?? 0} err=${del.error?.code || '-'} survives=${stillThere}`);
    if (!stillThere) leaks++;

    const ins = await client
      .from('staff_delegations')
      .insert({ owner_id: await userId('ownerShop'), staff_id: await userId('staffPrint'), listing_id: shopL.id, status: 'active', permissions: {} })
      .select('id');
    out.push(`insert staff_delegations: ${ins.error ? `refused (${ins.error.code})` : `ACCEPTED ${JSON.stringify(ins.data)}`}`);
    if (!ins.error) {
      leaks++;
      for (const r of ins.data || []) await sb.from('staff_delegations').delete().eq('id', (r as { id: string }).id);
    }

    const before = await rows<{ status: string }>('staff_delegations', 'status', async (q) => q.eq('staff_id', sid));
    const rev = await client.from('staff_delegations').update({ status: 'revoked' }).eq('staff_id', await userId('staffPrint')).select('id');
    out.push(`revoke other staff: rows=${rev.data?.length ?? 0} err=${rev.error?.code || '-'}`);
    if ((rev.data?.length ?? 0) > 0) leaks++;
    void before;

    const restTitle = `${RUN_TAG} HACKED by staff`;
    const upd = await client.from('listings').update({ title: restTitle }).eq('id', restL.id).select('id');
    const [r2] = await rows<{ title: string }>('listings', 'title', (q) => q.eq('id', restL.id));
    out.push(`update other owner's listing: rows=${upd.data?.length ?? 0} title_unchanged=${r2?.title !== restTitle}`);
    if (r2?.title === restTitle) {
      leaks++;
      await sb.from('listings').update({ title: restL.title }).eq('id', restL.id);
    }

    const pi = await client.from('payment_intents').select('id').eq('user_id', await userId('ownerShop'));
    out.push(`read owner's payment_intents: rows=${pi.data?.length ?? 0}`);
    if ((pi.data?.length ?? 0) > 0) leaks++;

    const sub = await client.from('user_subscriptions').update({ status: 'cancelled' }).eq('user_id', await userId('ownerShop')).select('id');
    out.push(`cancel owner's subscription: rows=${sub.data?.length ?? 0} err=${sub.error?.code || '-'}`);
    if ((sub.data?.length ?? 0) > 0) leaks++;

    await client.auth.signOut();
    dbcheck(CH, 'staff RLS negative probes', leaks === 0, out.join(' · '));
    if (leaks) {
      finding(CH, 'P0', 'Staff JWT can perform owner-only mutations', out.join(' · '));
      throw new Error(out.join(' · '));
    }
    return out.join(' · ');
  });

  await step(CH, 'staff.shop UI: no billing, delete or staff-invite controls', async () => {
    const shopL = await firstListing('ownerShop');
    await withActor(browser, 'staffShop', async (a) => {
      await a.page.goto('/workspace/owner?tab=billing', { waitUntil: 'load' });
      await settle(a.page, 3000);
      const url = a.page.url();
      const invite = await a.page.getByTestId('open-invite-staff-modal-btn').filter({ visible: true }).count();
      const del = await a.page.getByTestId(`owner-delete-listing-${shopL.id}`).count();
      const plan = await a.page.getByTestId('owner-active-plan-and-quotas-card').filter({ visible: true }).count();
      await shot(a.page, '05_staff_owner_route');
      const leaks = invite + del;
      flow(CH, 'staff on /workspace/owner', leaks === 0 ? 'PASS' : 'FAIL', `url=${url} invite=${invite} delete=${del} planCard=${plan}`);
      if (leaks) throw new Error(`invite=${invite} delete=${del}`);
      if (plan) finding(CH, 'P2', 'Staff can view owner billing / plan card', `/workspace/owner?tab=billing as staff.shop shows owner-active-plan-and-quotas-card (read-only)`);
    });
  });

  await step(CH, 'ownerShop suspends staff.shop → immediate lockout (UI + RLS)', async () => {
    const d = await delegation('ownerShop', 'staffShop');
    if (!d) throw new Error('BLOCKED');
    await withActor(browser, 'ownerShop', async (a) => {
      await a.page.goto('/workspace/owner?tab=staff', { waitUntil: 'load' });
      const row = a.page.getByTestId(`delegation-row-${d.id}`);
      await row.waitFor({ timeout: 60_000 });
      await row.getByRole('button', { name: /^\s*Suspend\s*$/ }).click();
      await confirmDialog(a.page, 'Suspend Staff');
      await settle(a.page, 2500);
      await shot(a.page, '05_staff_suspended');
    });
    const d2 = await delegation('ownerShop', 'staffShop');
    dbcheck(CH, 'delegation suspended', d2?.status === 'suspended', JSON.stringify(d2));
    if (d2?.status !== 'suspended') throw new Error(`status=${d2?.status}`);

    const l = await firstListing('ownerShop');
    const [p] = await rows<{ id: string; stock_quantity: number }>('marketplace_products', 'id,stock_quantity', (q) => q.eq('listing_id', l.id).eq('track_inventory', true));
    let rlsLocked = true;
    let rlsNote = 'no tracked product (Ch4 ownerShop blocked) — probed listings.update instead';
    const { client } = await personaClient(emailOf('staffShop'));
    if (p) {
      await client.from('marketplace_products').update({ stock_quantity: 999 }).eq('id', p.id);
      const [p2] = await rows<{ stock_quantity: number }>('marketplace_products', 'stock_quantity', (q) => q.eq('id', p.id));
      rlsLocked = p2.stock_quantity !== 999;
      rlsNote = `stock ${p.stock_quantity} → ${p2.stock_quantity}`;
      if (!rlsLocked) await sb.from('marketplace_products').update({ stock_quantity: p.stock_quantity }).eq('id', p.id);
    } else {
      const probe = `${RUN_TAG} suspended-staff probe`;
      await client.from('listings').update({ short_description: probe }).eq('id', l.id);
      const [l2] = await rows<{ short_description: string | null }>('listings', 'short_description', (q) => q.eq('id', l.id));
      rlsLocked = l2?.short_description !== probe;
    }
    await client.auth.signOut();

    const uiLocked = await withActor(browser, 'staffShop', async (a) => {
      await a.page.goto('/workspace/staff', { waitUntil: 'load' });
      await settle(a.page, 3500);
      await shot(a.page, '05_staff_after_suspend');
      const active = await a.page.getByTestId('staff-active-assignment-card').filter({ visible: true }).count();
      return active === 0;
    });
    dbcheck(CH, 'suspended staff locked out', rlsLocked && uiLocked, `rlsLocked=${rlsLocked} (${rlsNote}) uiLocked=${uiLocked}`);
    if (!rlsLocked) finding(CH, 'P0', 'Suspended staff can still mutate owner inventory', 'staff_delegations.status=suspended, staff JWT update marketplace_products.stock_quantity succeeded');
    if (!rlsLocked || !uiLocked) throw new Error(`rlsLocked=${rlsLocked} uiLocked=${uiLocked}`);
  });

  writeState({ ch05Done: true });
});
