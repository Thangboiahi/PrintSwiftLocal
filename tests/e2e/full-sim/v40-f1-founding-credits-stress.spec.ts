import crypto from 'node:crypto';
import { test, expect } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SIM_PASSWORD } from './helpers/env';
import { flow } from './helpers/ledger';
import { personaClient, sb } from './helpers/supabase-verify';

/**
 * v40-F1 stress: Founding Partner slot cap, closed-loop DD oodle Credits and
 * prepaid bonus days, exercised directly against the live SQL contract with
 * throwaway `*.f1stress@sim.ddoodle.in` accounts (deleted in afterAll).
 *
 *   npx playwright test -c tests/e2e/full-sim v40-f1
 */
const CH = 'F1';
const DOMAIN = 'f1stress@sim.ddoodle.in';
const RUN = Date.now().toString(36);
const created: string[] = [];
let savedProgram: unknown = null;

test.describe.configure({ mode: 'serial' });

async function makeUser(label: string): Promise<{ id: string; email: string; client: SupabaseClient }> {
  const email = `${label}-${RUN}.${DOMAIN}`;
  const { data, error } = await sb.auth.admin.createUser({ email, password: SIM_PASSWORD, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser ${email}: ${error?.message}`);
  created.push(data.user.id);
  const { client } = await personaClient(email);
  return { id: data.user.id, email, client };
}

async function balance(userId: string): Promise<number> {
  const { data } = await sb.from('profiles').select('credit_balance_inr').eq('id', userId).single();
  return Number(data?.credit_balance_inr ?? 0);
}

async function grant(userId: string, amount: number, sourceId = crypto.randomUUID()) {
  const { data, error } = await sb.rpc('grant_ecosystem_credits', {
    p_user_id: userId,
    p_amount_inr: amount,
    p_source_type: 'f1_stress',
    p_source_id: sourceId,
    p_note: 'F1 stress grant',
  });
  if (error) throw error;
  return data as boolean;
}

async function intent(userId: string, purpose: string, amount: number, extra: Record<string, unknown> = {}) {
  const { data, error } = await sb
    .from('payment_intents')
    .insert({
      intent_code: `F1S-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      user_id: userId,
      purpose,
      reference_id: crypto.randomUUID(),
      amount_inr: amount,
      base_amount_inr: amount,
      provider: 'manual_upi',
      status: 'awaiting_payment',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      ...extra,
    })
    .select('*')
    .single();
  if (error) throw new Error(`intent insert (${purpose}): ${error.message}`);
  return data as { id: string; amount_inr: number };
}

async function pendingSub(userId: string, planId: string, spanDays: number) {
  const now = Date.now();
  const { data, error } = await sb
    .from('user_subscriptions')
    .insert({
      user_id: userId,
      plan_id: planId,
      status: 'pending_payment',
      starts_at: new Date(now).toISOString(),
      expires_at: new Date(now + spanDays * 86400_000).toISOString(),
    })
    .select('id, expires_at')
    .single();
  if (error) throw new Error(`sub insert: ${error.message}`);
  return data as { id: string; expires_at: string };
}

async function setProgram(patch: Record<string, unknown>) {
  const { data } = await sb.from('platform_settings').select('value').eq('key', 'founding_partner_program').single();
  if (savedProgram === null) savedProgram = data?.value;
  const next = { ...(data?.value as Record<string, unknown>), ...patch };
  const { error } = await sb.from('platform_settings').update({ value: next }).eq('key', 'founding_partner_program');
  if (error) throw error;
}

async function restoreProgram() {
  if (savedProgram !== null) {
    await sb.from('platform_settings').update({ value: savedProgram }).eq('key', 'founding_partner_program');
    savedProgram = null;
  }
}

test.afterAll(async () => {
  await restoreProgram();
  for (const id of created) {
    await sb.from('payment_intents').delete().eq('user_id', id);
    await sb.from('user_subscriptions').delete().eq('user_id', id);
    await sb.from('notifications').delete().eq('user_id', id);
    await sb.from('ecosystem_credit_ledger').delete().eq('user_id', id);
    await sb.from('profiles').delete().eq('id', id);
    await sb.auth.admin.deleteUser(id);
  }
  const { data } = await sb.auth.admin.listUsers({ perPage: 1000 });
  const left = (data?.users || []).filter((u) => (u.email || '').endsWith(DOMAIN));
  const { count: profilesLeft } = await sb.from('profiles').select('id', { count: 'exact', head: true }).in('id', created.length ? created : ['00000000-0000-0000-0000-000000000000']);
  flow(CH, 'F1 stress teardown', left.length || profilesLeft ? 'FAIL' : 'PASS', `auth users left ${left.length}, profiles left ${profilesLeft ?? 0}`);
});

test('F1-1 · concurrent enrollments never exceed the slot cap', async () => {
  const { count: before } = await sb.from('profiles').select('id', { count: 'exact', head: true }).eq('is_founding_partner', true);
  const cap = Number(before || 0) + 3;
  await setProgram({ max_slots: cap, enabled: true });
  try {
    const users = await Promise.all([0, 1, 2, 3, 4].map((i) => makeUser(`slot${i}`)));
    const results = await Promise.all(
      users.map((u) => sb.rpc('grant_founding_partner_status', { p_user_id: u.id, p_notes: 'F1 stress' }))
    );
    const granted = results.filter((r) => !r.error && (r.data as { granted?: boolean })?.granted);
    const rejected = results.filter((r) => r.error);
    if (granted.length !== 3) console.log("[F1] grant errors", JSON.stringify(results.map((r) => r.error?.message || r.data)));
    const { data: rows } = await sb
      .from('profiles')
      .select('founding_partner_number')
      .in('id', users.map((u) => u.id))
      .eq('is_founding_partner', true);
    const numbers = (rows || []).map((r) => r.founding_partner_number);
    flow(CH, 'Slot cap under 5 parallel grants', granted.length === 3 ? 'PASS' : 'FAIL', `granted ${granted.length}, rejected ${rejected.length}, numbers ${numbers.join(',')}`);
    expect(granted.length).toBe(3);
    expect(rejected.length).toBe(2);
    expect(new Set(numbers).size).toBe(3);
    // Welcome credits granted exactly once per enrolled user.
    const balances = await Promise.all(users.map((u) => balance(u.id)));
    expect(balances.filter((b) => b === 150).length).toBe(3);
    // Re-granting an existing partner is a no-op.
    const enrolledUser = users[balances.findIndex((b) => b === 150)];
    const again = await sb.rpc('grant_founding_partner_status', { p_user_id: enrolledUser.id });
    expect((again.data as { already?: boolean })?.already).toBe(true);
    expect(await balance(enrolledUser.id)).toBe(150);
  } finally {
    await restoreProgram();
  }
});

test('F1-2 · credits: first-party whitelist, 50% cap, idempotent grants', async () => {
  const u = await makeUser('wallet');
  const src = crypto.randomUUID();
  expect(await grant(u.id, 500, src)).toBe(true);
  expect(await grant(u.id, 500, src)).toBe(false); // same source → no double grant
  expect(await balance(u.id)).toBe(500);

  const merchant = await intent(u.id, 'shop_order', 400);
  const blockedRes = await u.client.rpc('apply_ecosystem_credits_to_intent', { p_intent_id: merchant.id });
  expect(blockedRes.error?.code).toBe('P0001');

  const plan = await intent(u.id, 'bulletin_subscription', 299);
  const ok = await u.client.rpc('apply_ecosystem_credits_to_intent', { p_intent_id: plan.id });
  expect(ok.error).toBeNull();
  const applied = Number((ok.data as { applied_inr: number }).applied_inr);
  expect(applied).toBe(149);
  const { data: after } = await sb.from('payment_intents').select('amount_inr, credit_applied_inr, base_amount_inr').eq('id', plan.id).single();
  expect(Number(after?.amount_inr)).toBe(150);
  expect(Number(after?.credit_applied_inr)).toBe(149);
  expect(await balance(u.id)).toBe(351);

  const twice = await u.client.rpc('apply_ecosystem_credits_to_intent', { p_intent_id: plan.id });
  expect(twice.error?.code).toBe('P0001');

  // Another user cannot spend on someone else's intent.
  const other = await makeUser('thief');
  const steal = await other.client.rpc('apply_ecosystem_credits_to_intent', { p_intent_id: plan.id });
  expect(steal.error?.code).toBe('42501');
  flow(CH, 'Credits whitelist + cap + idempotency', 'PASS', `applied ₹${applied} on ₹299, merchant intent refused, re-apply refused`);
});

test('F1-3 · parallel redemptions cannot overspend a balance', async () => {
  const u = await makeUser('race');
  await grant(u.id, 100);
  const intents = await Promise.all([0, 1, 2, 3].map(() => intent(u.id, 'bulletin_post_pass', 400)));
  const res = await Promise.all(intents.map((i) => u.client.rpc('apply_ecosystem_credits_to_intent', { p_intent_id: i.id })));
  const total = res.reduce((s, r) => s + Number((r.data as { applied_inr?: number } | null)?.applied_inr || 0), 0);
  const { data: ledger } = await sb.from('ecosystem_credit_ledger').select('amount_inr').eq('user_id', u.id).eq('entry_type', 'redeem');
  const ledgerTotal = (ledger || []).reduce((s, r) => s + Number(r.amount_inr), 0);
  flow(CH, 'Parallel redemption race', total === 100 && ledgerTotal === 100 ? 'PASS' : 'FAIL', `redeemed ₹${total} across 4 parallel intents; ledger ₹${ledgerTotal}; balance ₹${await balance(u.id)}`);
  expect(total).toBe(100);
  expect(ledgerTotal).toBe(100);
  expect(await balance(u.id)).toBe(0);
});

test('F1-4 · rejected payments release credits once; clients cannot tamper', async () => {
  const u = await makeUser('release');
  await grant(u.id, 200);
  const i = await intent(u.id, 'real_estate_boost_30d', 300);
  await u.client.rpc('apply_ecosystem_credits_to_intent', { p_intent_id: i.id });
  expect(await balance(u.id)).toBe(50);

  await sb.from('payment_intents').update({ status: 'rejected' }).eq('id', i.id);
  expect(await balance(u.id)).toBe(200);
  await sb.from('payment_intents').update({ status: 'failed' }).eq('id', i.id);
  expect(await balance(u.id)).toBe(200); // second terminal status does not release twice

  const tamper = await u.client.from('profiles').update({ credit_balance_inr: 99999 }).eq('id', u.id).select('id');
  expect(tamper.error?.code).toBe('42501');
  const fp = await u.client.from('profiles').update({ is_founding_partner: true }).eq('id', u.id).select('id');
  expect(fp.error?.code).toBe('42501');
  const grantDirect = await u.client.rpc('grant_ecosystem_credits', {
    p_user_id: u.id,
    p_amount_inr: 1000,
    p_source_type: 'hack',
    p_source_id: crypto.randomUUID(),
  });
  expect(grantDirect.error).not.toBeNull();
  const selfEnroll = await u.client.rpc('grant_founding_partner_status', { p_user_id: u.id });
  expect(selfEnroll.error?.code).toBe('42501');
  expect(await balance(u.id)).toBe(200);
  flow(CH, 'Release on reject + tamper guards', 'PASS', 'release once; balance/founding writes, direct grant and self-enroll refused');
});

test('F1-5 · prepaid bonus days: founding quarterly +30, standard first plan +14', async () => {
  const { data: plan } = await sb
    .from('subscription_plans')
    .select('id, duration_days')
    .eq('is_active', true)
    .eq('is_default_free', false)
    .eq('is_addon', false)
    .gt('price_inr', 0)
    .eq('duration_days', 30)
    .limit(1)
    .single();
  expect(plan?.id).toBeTruthy();

  // Founding Partner via a quarterly (90-day) first plan payment.
  const f = await makeUser('fpq');
  const fSub = await pendingSub(f.id, plan!.id, 90);
  const fIntent = await intent(f.id, 'bulletin_subscription', 807, { reference_id: fSub.id, founding_enrollment_requested: true });
  const up1 = await sb.from('payment_intents').update({ status: 'succeeded' }).eq('id', fIntent.id);
  expect(up1.error).toBeNull();
  const { data: fAfter } = await sb.from('payment_intents').select('bonus_days_granted').eq('id', fIntent.id).single();
  const { data: fProfile } = await sb.from('profiles').select('is_founding_partner, founding_partner_number, credit_balance_inr').eq('id', f.id).single();
  const { data: fSubAfter } = await sb.from('user_subscriptions').select('expires_at').eq('id', fSub.id).single();
  const fDelta = Math.round((Date.parse(fSubAfter!.expires_at) - Date.parse(fSub.expires_at)) / 86400_000);
  expect(fAfter?.bonus_days_granted).toBe(30);
  expect(fProfile?.is_founding_partner).toBe(true);
  expect(Number(fProfile?.credit_balance_inr)).toBe(150);
  expect(fDelta).toBe(30);

  // Monthly payment that asks to enroll: not eligible → standard 14 days, no badge.
  const m = await makeUser('std');
  const mSub = await pendingSub(m.id, plan!.id, 30);
  const mIntent = await intent(m.id, 'bulletin_subscription', 299, { reference_id: mSub.id, founding_enrollment_requested: true });
  await sb.from('payment_intents').update({ status: 'succeeded' }).eq('id', mIntent.id);
  const { data: mAfter } = await sb.from('payment_intents').select('bonus_days_granted').eq('id', mIntent.id).single();
  const { data: mProfile } = await sb.from('profiles').select('is_founding_partner').eq('id', m.id).single();
  expect(mAfter?.bonus_days_granted).toBe(14);
  expect(mProfile?.is_founding_partner).toBe(false);

  // Second paid plan for the same user: no further bonus.
  const mSub2 = await pendingSub(m.id, plan!.id, 30);
  const mIntent2 = await intent(m.id, 'bulletin_subscription', 299, { reference_id: mSub2.id });
  await sb.from('payment_intents').update({ status: 'succeeded' }).eq('id', mIntent2.id);
  const { data: m2 } = await sb.from('payment_intents').select('bonus_days_granted').eq('id', mIntent2.id).single();
  expect(m2?.bonus_days_granted).toBe(0);

  flow(CH, 'Prepaid bonus days', 'PASS', `founding quarterly +${fAfter?.bonus_days_granted}d (#${fProfile?.founding_partner_number}), monthly first plan +14d, second plan +0d`);
});
