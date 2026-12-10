import { test, type Browser, type Page } from '@playwright/test';
import { RUN_TAG, SIM_PASSWORD } from './helpers/env';
import { kycFixture } from './helpers/fixtures';
import { actorFor, openAdminSection, openHubPanel, superadminActor } from './helpers/flows';
import { finding, flow, readState, step, userId, writeState } from './helpers/ledger';
import { emailOf, persona, type PersonaKey } from './helpers/personas';
import { dbcheck, rows, sb } from './helpers/supabase-verify';
import { designCheck, failShot, loginViaUi, newActor, pickCustomSelect, settle, type Actor } from './helpers/ui';
import { ledger } from './helpers/ledger';

const CH = '02';

interface BizApp {
  key: PersonaKey;
  vertical: string; // CustomSelectModal option label
  business: string;
}
const BUSINESS_APPS: BizApp[] = [
  { key: 'ownerShop', vertical: 'Local Shop / Retail Store', business: `${RUN_TAG} Lamka General Store` },
  { key: 'ownerRest', vertical: 'Restaurant / Café / Bakery', business: `${RUN_TAG} Tuibong Kitchen` },
  { key: 'ownerPrint', vertical: 'Print & Digital Services', business: `${RUN_TAG} Lamka Print Studio` },
  { key: 'ownerBooking', vertical: 'Sports Turf / Event Hall / Venue', business: `${RUN_TAG} Hiangtam Turf` },
  { key: 'ownerHotel', vertical: 'Hotel / Homestay / Lodge', business: `${RUN_TAG} Lamka Homestay` },
  { key: 'ownerRealEstate', vertical: 'Real Estate / Property Agent', business: `${RUN_TAG} Lamka Realty` },
  { key: 'ownerAllInOne', vertical: 'General Business / Service', business: `${RUN_TAG} Lamka Mega Mart` },
  { key: 'ownerExpiry', vertical: 'Local Shop / Retail Store', business: `${RUN_TAG} Expiry Corner Shop` },
  { key: 'ownerFree', vertical: 'General Business / Service', business: `${RUN_TAG} Free Tier Tailor` },
  { key: 'ownerRejected', vertical: 'Local Shop / Retail Store', business: `${RUN_TAG} Rejected Stall` },
];

async function fillCommon(page: Page, key: PersonaKey) {
  const p = persona(key);
  const name = page.locator('#onboarding-full-name');
  if (!(await name.inputValue())) await name.fill(p.fullName);
  const phoneDigits = page.getByTestId('onboarding-phone-input-digits');
  if (await phoneDigits.count()) {
    if (!(await phoneDigits.inputValue()).replace(/\D/g, '')) await phoneDigits.fill(p.phone);
  }
  const hubTrigger = page.getByTestId('onboarding-hub-select');
  if (/Select Service Hub/i.test((await hubTrigger.textContent()) || '')) await pickCustomSelect(page, hubTrigger, /Lamka|Churachandpur/);
  const loc = page.locator('#partner-onboarding-locality');
  if (await loc.count()) {
    await loc.fill('Tuibong');
    await page.waitForTimeout(900);
    const opt = page.locator('[role="option"]').filter({ visible: true }).first();
    if (await opt.count()) await opt.click();
  }
}

async function uploadKyc(page: Page, docTypes: string[]) {
  for (const d of docTypes) {
    const slot = page.getByTestId(`kyc-upload-slot-${d}`);
    if (!(await slot.count())) continue;
    await slot.locator('input[type="file"]').setInputFiles(kycFixture(d));
    await page.waitForTimeout(500);
  }
}

async function submitAndConfirm(page: Page) {
  const ack = page.getByTestId('onboarding-fee-ack-checkbox');
  if ((await ack.count()) && !(await ack.isChecked())) await ack.check({ force: true });
  await page.getByTestId('onboarding-submit-btn').click();
  // Pre-submit ConfirmDialog, if any.
  const dlg = page.locator('[role="dialog"][aria-modal="true"]').filter({ visible: true }).last();
  if (await dlg.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) {
    const btn = dlg.getByRole('button', { name: /submit|confirm|send/i }).last();
    if (await btn.count()) await btn.click();
  }
  const form = page.locator('#partner-onboarding-form');
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (await page.getByTestId('onboarding-submit-success').or(page.getByTestId('selected-track-pending-guard')).first().isVisible().catch(() => false)) return;
    const alert = form.locator('[role="alert"]').filter({ visible: true }).first();
    if (await alert.isVisible().catch(() => false)) {
      const busy = await page.getByTestId('onboarding-submit-btn').isDisabled().catch(() => false);
      if (!busy) throw new Error(`onboarding validation/submit error: ${(await alert.textContent())?.trim().slice(0, 300)}`);
    }
    await page.waitForTimeout(700);
  }
  await page.screenshot({ path: `test-results/v40-full-sim/shots/FAIL_02_submit_${Date.now()}.png`, fullPage: true }).catch(() => {});
  throw new Error('submit produced neither success state nor error banner within 90s');
}

async function applyBusiness(browser: Browser, app: BizApp) {
  const a = await actorFor(browser, CH, app.key);
  try {
    await a.page.goto('/onboarding?track=business', { waitUntil: 'load' });
    await settle(a.page, 1500);
    const card = a.page.getByTestId('onboarding-track-card-business');
    if (await card.count()) await card.click();
    await fillCommon(a.page, app.key);
    await a.page.locator('#onboarding-business-name').fill(app.business);
    await pickCustomSelect(a.page, a.page.getByTestId('onboarding-business-vertical'), app.vertical);
    await uploadKyc(a.page, ['gov_id', 'storefront_photo', 'trade_license']);
    if (app.key === 'ownerShop') await designCheck(a, CH, 'onboarding-business-form');
    await submitAndConfirm(a.page);
    const [row] = await rows<{ status: string; application_code: string; kyc_documents: unknown }>('partner_applications', 'status,application_code,kyc_documents', (q) =>
      q.eq('applicant_id', userId(app.key)).order('created_at', { ascending: false }).limit(1)
    );
    if (!dbcheck(CH, `partner_applications row for ${app.key}`, row?.status === 'submitted', JSON.stringify(row))) throw new Error('application not persisted as submitted');
    const docs = JSON.stringify(row.kyc_documents || []);
    dbcheck(CH, `${app.key} kyc_documents has 3 docs`, (docs.match(/doc_type/g) || []).length >= 3, docs.slice(0, 300));
    return row.application_code;
  } finally {
    await a.close();
  }
}

async function openReview(a: Actor, code: string) {
  const search = a.page.getByTestId('partner-apps-search-input').filter({ visible: true }).first();
  await search.fill(code);
  await settle(a.page, 1000);
  await a.page.getByTestId(`review-partner-app-${code}`).or(a.page.getByTestId(`review-partner-app-mobile-${code}`)).filter({ visible: true }).first().click();
  await a.page.getByTestId('partner-app-approve-btn').waitFor();
}

async function review(a: Actor, code: string, action: 'approve' | 'reject' | 'request-changes', notes: string, startingPlan?: RegExp) {
  await openReview(a, code);
  if (startingPlan) await pickCustomSelect(a.page, a.page.getByTestId('partner-approve-starting-plan-select'), startingPlan);
  await a.page.locator('#partner-reviewer-notes').fill(notes);
  await a.page.getByTestId(`partner-app-${action}-btn`).click();
  const dlg = a.page.locator('[role="dialog"][aria-modal="true"]').filter({ hasText: /confirm|approve|reject|changes/i }).filter({ visible: true }).last();
  if (await dlg.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) {
    const btn = dlg.getByRole('button', { name: /approve|reject|request|confirm|send/i }).last();
    if (await btn.count()) await btn.click();
  }
  await settle(a.page, 2500);
  for (let i = 0; i < 2; i++) await a.page.keyboard.press('Escape').catch(() => {});
}

async function appStatus(key: PersonaKey) {
  const [r] = await rows<{ status: string; reviewer_notes: string | null }>('partner_applications', 'status,reviewer_notes', (q) =>
    q.eq('applicant_id', userId(key)).order('created_at', { ascending: false }).limit(1)
  );
  return r;
}

test('02 · Onboarding, referrals & KYC', async ({ browser }) => {
  const codes: Record<string, string> = { ...(readState().appCodes as Record<string, string> | undefined) };

  // ── Referral: owner.shop shares code → cust.referred signs up through the real /signup UI ──
  let refCode = '';
  await step(CH, 'owner.shop reads own referral code on /profile', async () => {
    const a = await actorFor(browser, CH, 'ownerShop');
    try {
      await a.page.goto('/profile', { waitUntil: 'load' });
      await settle(a.page, 2000);
      const v = a.page.getByTestId('my-referral-code-value').first();
      await v.waitFor();
      refCode = ((await v.textContent()) || '').trim();
      if (!/^[A-Z0-9_-]{4,24}$/.test(refCode)) throw new Error(`unexpected referral code "${refCode}"`);
      writeState({ refCode });
      await designCheck(a, CH, 'profile-referral-card');
    } finally {
      await a.close();
    }
  }, { severityOnFail: 'P1' });

  await step(CH, 'cust.referred: guest opens ?ref link → signs up via /signup UI → confirms → applies referral', async () => {
    if (!refCode) throw new Error('BLOCKED: no referral code from previous step');
    const email = emailOf('custReferred');
    const existing = (await sb.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === email);
    const a = await newActor(browser, CH, 'custReferred', { viewport: 'mobile', storageKey: 'custReferred' });
    try {
      await a.page.goto(`/?ref=${refCode}`, { waitUntil: 'load' });
      await settle(a.page, 1500);
      const stored = await a.page.evaluate(() => window.localStorage.getItem('dd_pending_ref_code'));
      dbcheck(CH, 'pending referral captured in localStorage', !!stored && stored.includes(refCode), String(stored));
      if (!existing) {
        await a.page.goto('/signup', { waitUntil: 'load' });
        await settle(a.page, 1200);
        await a.page.getByPlaceholder('e.g. Thangboi Haokip').fill(persona('custReferred').fullName);
        await a.page.locator('input[type="email"]').first().fill(email);
        const pw = a.page.locator('input[type="password"]');
        await pw.nth(0).fill(SIM_PASSWORD);
        if ((await pw.count()) > 1) await pw.nth(1).fill(SIM_PASSWORD);
        const terms = a.page.getByRole('checkbox').filter({ visible: true });
        for (const c of await terms.all()) if (!(await c.isChecked())) await c.check({ force: true }).catch(() => {});
        await a.page.getByTestId('auth-email-submit-btn').click();
        await a.page
          .getByTestId('auth-info-banner')
          .or(a.page.getByTestId('auth-error-banner'))
          .first()
          .waitFor({ timeout: 20_000 })
          .catch(() => {});
        if (await a.page.getByTestId('auth-error-banner').isVisible().catch(() => false))
          throw new Error(`signup error: ${await a.page.getByTestId('auth-error-banner').textContent()}`);
        await settle(a.page, 1500);
        await designCheck(a, CH, 'signup-after-submit');
      }
      const created = (await sb.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === email);
      if (!created) throw new Error('signUp did not create auth user');
      if (created.email_confirmed_at && !(await a.page.getByTestId('auth-info-banner').isVisible().catch(() => false)))
        finding(CH, 'P2', 'Email confirmation is disabled on the Supabase project', `UI signup for ${email} was auto-confirmed immediately (email_confirmed_at set at creation); anyone can register with an address they do not own. The "Confirmation link sent" path in AuthModal is dead.`, { file: 'Supabase Auth settings' });
      else if (!created.email_confirmed_at) {
        await sb.auth.admin.updateUserById(created.id, { email_confirm: true });
        ledger({ kind: 'auth-helper', chapter: CH, title: 'admin email_confirm after real UI signup', detail: email });
      }
      const users = (readState().users as Record<string, string>) || {};
      users.custReferred = created.id;
      writeState({ users });
      // Real UI login.
      await loginViaUi(a, email);
      await settle(a.page, 2500);
      flow(CH, 'post-signup landing', 'PASS', a.page.url());
      await designCheck(a, CH, 'post-signup-landing');
      // Complete the 2-step setup if the wizard shows.
      const nameField = a.page.getByPlaceholder(/Thangboi/).filter({ visible: true }).first();
      if (await nameField.count()) {
        if (!(await nameField.inputValue())) await nameField.fill(persona('custReferred').fullName);
        const digits = a.page.locator('[data-testid$="-digits"]').filter({ visible: true }).first();
        if (await digits.count()) await digits.fill(persona('custReferred').phone);
        const next = a.page.getByRole('button', { name: /continue|next|save|finish|get started/i }).filter({ visible: true }).last();
        if (await next.count()) await next.click();
        await settle(a.page, 2000);
      }
      const [prof0] = await rows<{ referred_by_user_id: string | null }>('profiles', 'referred_by_user_id', (q) => q.eq('id', userId('custReferred')));
      if (!prof0?.referred_by_user_id) {
        finding(CH, 'P2', 'Referral link is not applied automatically at signup', 'A ?ref= code is captured in localStorage, but signUp/onboarding does not call apply_referral_code; the referred user must find the Referral card on /profile and click Apply manually.', { file: 'components/auth/AuthModal.tsx' });
        await a.page.goto('/profile', { waitUntil: 'load' });
        await settle(a.page, 2000);
        const input = a.page.getByTestId('friend-referral-code-input');
        await input.waitFor();
        if (!(await input.inputValue())) await input.fill(refCode);
        await a.page.getByTestId('apply-friend-referral-btn').click();
        await settle(a.page, 2500);
      }
      const [prof] = await rows<{ referred_by_user_id: string | null }>('profiles', 'referred_by_user_id', (q) => q.eq('id', userId('custReferred')));
      if (!dbcheck(CH, 'profiles.referred_by_user_id = owner.shop', prof?.referred_by_user_id === userId('ownerShop'), String(prof?.referred_by_user_id))) throw new Error('referral not attributed');
      const refRows = await rows('referrals', '*', (q) => q.eq('referred_user_id', userId('custReferred'))).catch(() => []);
      dbcheck(CH, 'referrals ledger row created', refRows.length > 0, `${refRows.length} row(s)`);
    } finally {
      await a.close();
    }
  }, { severityOnFail: 'P1' });

  // ── Business applications (10 owners) via real /onboarding form ──
  for (const app of BUSINESS_APPS.filter((x) => !process.env.ONLY || x.key === process.env.ONLY)) {
    if (codes[app.key]) continue;
    await step(CH, `${app.key} submits Business onboarding (${app.vertical}) with 3 KYC docs`, async () => {
      codes[app.key] = await applyBusiness(browser, app);
      writeState({ appCodes: codes });
    }, { severityOnFail: 'P0' });
  }
  if (process.env.ONLY) return;

  // ── Driver & advertisers ──
  if (!codes.driver)
    await step(CH, 'driver submits Driver onboarding (Scooty tier, DL + RC + photo)', async () => {
      const a = await actorFor(browser, CH, 'driver');
      try {
        await a.page.goto('/onboarding?track=driver', { waitUntil: 'load' });
        await settle(a.page, 1500);
        const card = a.page.getByTestId('onboarding-track-card-driver');
        if (await card.count()) await card.click();
        await fillCommon(a.page, 'driver');
        await pickCustomSelect(a.page, a.page.getByTestId('onboarding-vehicle-type'), 'Scooty / Two-Wheeler');
        await a.page.locator('#onboarding-vehicle-reg').fill('MN02E2E0115');
        await a.page.locator('#onboarding-license-no').fill('MN0220260000115');
        await uploadKyc(a.page, ['gov_id', 'driving_license', 'vehicle_rc', 'driver_photo']);
        await designCheck(a, CH, 'onboarding-driver-form');
        await submitAndConfirm(a.page);
        const [row] = await rows<{ status: string; application_code: string }>('partner_applications', 'status,application_code', (q) => q.eq('applicant_id', userId('driver')).limit(1));
        if (!dbcheck(CH, 'driver application submitted', row?.status === 'submitted', JSON.stringify(row))) throw new Error('not persisted');
        codes.driver = row.application_code;
        writeState({ appCodes: codes });
      } finally {
        await a.close();
      }
    }, { severityOnFail: 'P0' });

  for (const key of ['advertiserSub', 'advertiserPayPer'] as PersonaKey[]) {
    if (codes[key]) continue;
    await step(CH, `${key} submits Advertiser onboarding`, async () => {
      const a = await actorFor(browser, CH, key);
      try {
        await a.page.goto('/onboarding?track=advertiser', { waitUntil: 'load' });
        await settle(a.page, 1500);
        const card = a.page.getByTestId('onboarding-track-card-advertiser');
        if (await card.count()) await card.click();
        await fillCommon(a.page, key);
        await a.page.locator('#onboarding-org-name').fill(`${RUN_TAG} ${persona(key).fullName} Media`);
        await uploadKyc(a.page, ['gov_id', 'auth_letter']);
        await submitAndConfirm(a.page);
        const [row] = await rows<{ status: string; application_code: string }>('partner_applications', 'status,application_code', (q) => q.eq('applicant_id', userId(key)).limit(1));
        if (!dbcheck(CH, `${key} application submitted`, row?.status === 'submitted', JSON.stringify(row))) throw new Error('not persisted');
        codes[key] = row.application_code;
        writeState({ appCodes: codes });
      } finally {
        await a.close();
      }
    }, { severityOnFail: 'P0' });
  }

  // ── Review: hub manager (scoped) handles driver + advertiser KYC ──
  await step(CH, 'Hub Manager approves driver + advertiser applications in /workspace/hub › Partner KYC', async () => {
    const a = await actorFor(browser, CH, 'hubmgr', { viewport: 'desktop' });
    try {
      await a.page.goto('/workspace/hub', { waitUntil: 'load' });
      await settle(a.page, 2500);
      const { error: claimErr } = await sb.from('listing_claim_requests').select('id').limit(1);
      if (claimErr)
        finding(CH, 'P1', 'Hub Manager "Pending Business Claims" source table is unreadable', `HubManagerWorkspace counts public.listing_claim_requests, which failed: ${claimErr.message}`, { file: 'components/workspaces/HubManagerWorkspace.tsx' });
      await openHubPanel(a, 'partners');
      await designCheck(a, CH, 'hub-partner-kyc');
      for (const key of ['driver', 'advertiserSub', 'advertiserPayPer'] as PersonaKey[]) {
        if (!codes[key]) continue;
        if ((await appStatus(key))?.status === 'approved') continue;
        await review(a, codes[key], 'approve', `${RUN_TAG} docs verified by hub manager`);
        const s = await appStatus(key);
        if (!dbcheck(CH, `${key} approved by hub manager`, s?.status === 'approved', s?.status)) throw new Error(`${key} status ${s?.status}`);
      }
    } finally {
      await a.close();
    }
  }, { severityOnFail: 'P0' });

  const sa = await superadminActor(browser, CH);
  try {
    await sa.page.goto('/admin', { waitUntil: 'load' });
    await settle(sa.page, 2500);
    await step(CH, 'Superadmin opens Partners › applications queue', async () => {
      await openAdminSection(sa, 'Partners');
      await sa.page.getByTestId('partner-applications-panel').filter({ visible: true }).first().waitFor();
      await designCheck(sa, CH, 'admin-partner-applications');
    }, { onFail: failShot(sa, 'partners-queue') });

    await step(CH, 'KYC reject: owner.rejected rejected with reviewer notes', async () => {
      if ((await appStatus('ownerRejected'))?.status !== 'rejected')
        await review(sa, codes.ownerRejected, 'reject', `${RUN_TAG} trade license unreadable — rejected`);
      const s = await appStatus('ownerRejected');
      if (!dbcheck(CH, 'owner.rejected status = rejected + notes', s?.status === 'rejected' && !!s.reviewer_notes, JSON.stringify(s))) throw new Error(`status ${s?.status}`);
      // v40q1 (F-04): row kept, KYC purged, real reviewer stamped, actor audit row written.
      const [kept] = await rows<{ id: string; kyc_documents: unknown; reviewer_id: string | null; reviewed_at: string | null }>(
        'partner_applications', 'id,kyc_documents,reviewer_id,reviewed_at', (q) => q.eq('application_code', codes.ownerRejected)
      );
      dbcheck(CH, 'F-04 rejected application row kept with kyc_documents=[] + reviewer_id + reviewed_at',
        !!kept && Array.isArray(kept.kyc_documents) && (kept.kyc_documents as unknown[]).length === 0 && !!kept.reviewer_id && !!kept.reviewed_at,
        JSON.stringify(kept));
      let audits: { action: string; actor_id: string | null }[] = [];
      for (let i = 0; kept && i < 6 && !audits.length; i++) {
        if (i) await sa.page.waitForTimeout(1000);
        audits = await rows<{ action: string; actor_id: string | null }>('audit_logs', 'action,actor_id', (q) =>
          q.eq('target_table', 'partner_applications').eq('target_id', kept.id).eq('action', 'partner_application.review_rejected'));
      }
      dbcheck(CH, 'F-04 audit_logs row for the rejection (actor recorded)', audits.length > 0 && !!audits[0].actor_id, JSON.stringify(audits));
      const kycMedia = kept ? await rows<{ id: string }>('media_assets', 'id', (q) => q.eq('entity_id', kept.id)) : [];
      dbcheck(CH, 'F-04 KYC media_assets rows purged', kycMedia.length === 0, `remaining=${kycMedia.length}`);
    }, { onFail: failShot(sa, 'reject'), severityOnFail: 'P0' });

    await step(CH, 'KYC changes requested: owner.free gets "Request Changes"', async () => {
      const cur = (await appStatus('ownerFree'))?.status;
      if (cur === 'submitted') await review(sa, codes.ownerFree, 'request-changes', `${RUN_TAG} please re-upload a clearer Gov ID`);
      const s = await appStatus('ownerFree');
      if (!dbcheck(CH, 'owner.free status = changes_requested', s?.status === 'changes_requested' || s?.status === 'approved', JSON.stringify(s))) throw new Error(`status ${s?.status}`);
    }, { onFail: failShot(sa, 'request-changes'), severityOnFail: 'P0' });

    await step(CH, 'owner.free sees "changes requested" → Re-upload Docs & Resubmit', async () => {
      if ((await appStatus('ownerFree'))?.status !== 'changes_requested') return;
      const a = await actorFor(browser, CH, 'ownerFree');
      try {
        await a.page.goto('/onboarding', { waitUntil: 'load' });
        await settle(a.page, 2000);
        await a.page.getByTestId(`my-application-card-${codes.ownerFree}`).waitFor();
        await a.page.getByText(`${RUN_TAG} please re-upload a clearer Gov ID`).first().waitFor({ timeout: 10_000 }).catch(() =>
          finding(CH, 'P2', 'Reviewer notes not shown to applicant on changes_requested card', 'Applicant cannot see why changes were requested.', { file: 'components/onboarding/PartnerOnboardingClient.tsx' })
        );
        await a.page.getByRole('button', { name: 'Re-upload Docs & Resubmit' }).click();
        await settle(a.page, 1000);
        await uploadKyc(a.page, ['gov_id']);
        await submitAndConfirm(a.page);
        const s = await appStatus('ownerFree');
        if (!dbcheck(CH, 'owner.free resubmitted', s?.status === 'submitted', s?.status)) throw new Error(`status ${s?.status}`);
      } finally {
        await a.close();
      }
    }, { severityOnFail: 'P1' });

    await step(CH, 'owner.rejected attempts to reapply after rejection', async () => {
      const a = await actorFor(browser, CH, 'ownerRejected');
      try {
        await a.page.goto('/onboarding?track=business', { waitUntil: 'load' });
        await settle(a.page, 2000);
        await a.page.getByTestId(`my-application-card-${codes.ownerRejected}`).waitFor();
        await designCheck(a, CH, 'onboarding-rejected-state');
        const card = a.page.getByTestId('onboarding-track-card-business');
        if (await card.count()) await card.click();
        const formVisible = await a.page.locator('#onboarding-business-name').isVisible().catch(() => false);
        flow(CH, 'rejected applicant can open a fresh business application form', formVisible ? 'PASS' : 'FAIL');
        if (!formVisible) throw new Error('no path to reapply after rejection');
        await fillCommon(a.page, 'ownerRejected');
        await a.page.locator('#onboarding-business-name').fill(`${RUN_TAG} Rejected Stall (reapply)`);
        await pickCustomSelect(a.page, a.page.getByTestId('onboarding-business-vertical'), 'Local Shop / Retail Store');
        await uploadKyc(a.page, ['gov_id', 'storefront_photo', 'trade_license']);
        await submitAndConfirm(a.page);
        const s = await appStatus('ownerRejected');
        if (!dbcheck(CH, 'owner.rejected reapplication persisted', s?.status === 'submitted', s?.status)) throw new Error(`status ${s?.status}`);
        const [latest] = await rows<{ application_code: string }>('partner_applications', 'application_code', (q) => q.eq('applicant_id', userId('ownerRejected')).order('created_at', { ascending: false }).limit(1));
        codes.ownerRejectedReapply = latest.application_code;
        writeState({ appCodes: codes });
      } finally {
        await a.close();
      }
    }, { severityOnFail: 'P1' });

    await step(CH, 'Superadmin rejects owner.rejected reapplication (stays a non-partner for loophole tests)', async () => {
      const code = codes.ownerRejectedReapply;
      if (!code) throw new Error('BLOCKED: no reapplication');
      await sa.page.reload({ waitUntil: 'load' });
      await settle(sa.page, 2000);
      await openAdminSection(sa, 'Partners');
      await review(sa, code, 'reject', `${RUN_TAG} second rejection — duplicate stall`);
      const s = await appStatus('ownerRejected');
      if (!dbcheck(CH, 'owner.rejected re-rejected', s?.status === 'rejected', s?.status)) throw new Error(`status ${s?.status}`);
    }, { onFail: failShot(sa, 'rereject') });

    await step(CH, 'Approve + Assign Starting Plan: owner.allinone → Merchant All-in-One', async () => {
      if ((await appStatus('ownerAllInOne'))?.status !== 'approved')
        await review(sa, codes.ownerAllInOne, 'approve', `${RUN_TAG} approved with starting plan`, /All[- ]in[- ]One/i);
      const s = await appStatus('ownerAllInOne');
      if (!dbcheck(CH, 'owner.allinone approved', s?.status === 'approved', s?.status)) throw new Error(`status ${s?.status}`);
      const [plan] = await rows<{ id: string }>('subscription_plans', 'id', (q) => q.eq('slug', 'merchant_all_in_one_starter'));
      // The panel assigns the plan with a second API call AFTER the review resolves (a few seconds later).
      let subs: { status: string; plan_id: string }[] = [];
      for (let i = 0; i < 30 && !subs.some((x) => x.plan_id === plan?.id); i++) {
        if (i) await sa.page.waitForTimeout(1000);
        subs = await rows<{ status: string; plan_id: string }>('user_subscriptions', 'status,plan_id', (q) => q.eq('user_id', userId('ownerAllInOne')).in('status', ['active', 'trialing']));
      }
      if (!dbcheck(CH, 'starting plan subscription active', subs.some((x) => x.plan_id === plan?.id), JSON.stringify(subs))) throw new Error('starting plan not applied');
    }, { onFail: failShot(sa, 'approve-plan'), severityOnFail: 'P0' });

    for (const key of ['ownerShop', 'ownerRest', 'ownerPrint', 'ownerBooking', 'ownerHotel', 'ownerRealEstate', 'ownerExpiry', 'ownerFree'] as PersonaKey[]) {
      await step(CH, `Superadmin approves ${key} (Default Free Tier start)`, async () => {
        if (!codes[key]) throw new Error('BLOCKED: application missing');
        if ((await appStatus(key))?.status !== 'approved') await review(sa, codes[key], 'approve', `${RUN_TAG} KYC verified`);
        const s = await appStatus(key);
        if (!dbcheck(CH, `${key} approved`, s?.status === 'approved', s?.status)) throw new Error(`status ${s?.status}`);
        const [p] = await rows<{ role: string }>('profiles', 'role', (q) => q.eq('id', userId(key)));
        dbcheck(CH, `${key} profile role after approval`, p?.role === 'owner', p?.role);
      }, { onFail: failShot(sa, `approve-${key}`), severityOnFail: 'P0' });
    }
  } finally {
    await sa.close();
  }

  await step(CH, 'Approved owner sees "Open My Workspace" + workspace hat', async () => {
    const a = await actorFor(browser, CH, 'ownerShop');
    try {
      await a.page.goto('/onboarding', { waitUntil: 'load' });
      await settle(a.page, 2000);
      await a.page.getByTestId(`open-approved-workspace-${codes.ownerShop}`).click();
      await a.page.waitForURL(/\/workspace/, { timeout: 60_000 });
      await settle(a.page, 2000);
      await designCheck(a, CH, 'owner-workspace-first-open');
    } finally {
      await a.close();
    }
  }, { severityOnFail: 'P1' });

  await step(CH, 'Driver KYC: driver row verified after approval', async () => {
    const d = await rows<{ kyc_verified: boolean; kyc_status: string }>('drivers', 'kyc_verified,kyc_status', (q) => q.eq('profile_id', userId('driver')));
    if (!dbcheck(CH, 'drivers row exists for approved driver', d.length > 0, JSON.stringify(d))) throw new Error('no drivers row after approval');
  }, { severityOnFail: 'P1' });
});
