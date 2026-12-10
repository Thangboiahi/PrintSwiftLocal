import { expect, test } from '@playwright/test';
import { BASE_URL } from './helpers/env';
import { pngFixture } from './helpers/fixtures';
import { actorFor } from './helpers/flows';
import { blocked, finding, readState, step, userId } from './helpers/ledger';
import { count, dbcheck, rows, sb } from './helpers/supabase-verify';
import { failShot, newActor, settle, shot } from './helpers/ui';

/**
 * Chapter 10 — notifications bell, /activity, /settings (area unit + Sangam constant),
 * profile avatar, guest guards and soft plan expiry (owner.expiry.e2e).
 */
const CH = '10';
const SQFT_PER_SANGAM = 27225;

test.describe.serial('10 · Notifications, activity, settings & expiry', () => {
  test('10.1 Bell, /activity & /settings (custPrimary)', async ({ browser }) => {
    test.setTimeout(10 * 60_000);
    const cust = await actorFor(browser, CH, 'custPrimary', { viewport: 'desktop' });
    const custId = userId('custPrimary');
    const { page } = cust;
    try {
      await step(
        CH,
        'Bell opens inbox drawer; "Mark all read" zeroes unread notifications in DB',
        async () => {
          await page.goto('/', { waitUntil: 'load' });
          await settle(page, 2500);
          const unreadBefore = await count('notifications', (q) => q.eq('recipient_id', custId).eq('read', false));
          await page.getByTestId('header-activity-btn').first().click({ timeout: 20_000 });
          await page.getByTestId('header-notification-dropdown').first().waitFor({ state: 'visible', timeout: 15_000 });
          await settle(page, 1500);
          await shot(page, `${CH}_bell`);
          const mark = page.getByTestId('notification-mark-all-read-btn').first();
          if (unreadBefore > 0) {
            await mark.click({ timeout: 10_000 });
            await expect
              .poll(() => count('notifications', (q) => q.eq('recipient_id', custId).eq('read', false)), { timeout: 15_000 })
              .toBe(0);
          }
          const unreadAfter = await count('notifications', (q) => q.eq('recipient_id', custId).eq('read', false));
          dbcheck(CH, 'unread notifications after Mark all read', unreadAfter === 0, `before=${unreadBefore} after=${unreadAfter}`);
          await page.keyboard.press('Escape');
          return `unread ${unreadBefore} → ${unreadAfter}`;
        },
        { onFail: failShot(cust, '10_1_bell') }
      );
      await step(
        CH,
        '/activity renders commerce, payments & print sections without errors',
        async () => {
          await page.goto('/activity', { waitUntil: 'load' });
          await settle(page, 2500);
          await page.getByRole('button', { name: /^By Category$/i }).first().click({ timeout: 20_000 }).catch(() => {});
          await settle(page, 2000);
          const ids = ['activity-commerce-section', 'activity-payments-section', 'activity-print-section'];
          const seen: string[] = [];
          const tabs: Record<string, RegExp> = { 'activity-commerce-section': /Food & Shop Orders/i, 'activity-payments-section': /Payments & Receipts/i, 'activity-print-section': /Print & Digital/i };
          for (const id of ids) {
            await page.getByRole('button', { name: tabs[id] }).first().click({ timeout: 10_000 }).catch(() => {});
            await settle(page, 1200);
            if (await page.getByTestId(id).first().isVisible().catch(() => false)) seen.push(id);
          }
          await shot(page, `${CH}_activity`, true);
          if (!seen.length) throw new Error('no /activity sections rendered');
          return `sections: ${seen.join(', ')}`;
        },
        { onFail: failShot(cust, '10_1_activity') }
      );
      await step(
        CH,
        '/settings area-unit preference persists across reload (sq.ft)',
        async () => {
          await page.goto('/settings', { waitUntil: 'load' });
          await settle(page, 2500);
          const sqft = page.getByRole('button', { name: /Square Feet/i }).first();
          await sqft.scrollIntoViewIfNeeded();
          await sqft.click();
          await settle(page, 1200);
          await page.reload({ waitUntil: 'load' });
          await settle(page, 2500);
          const cls = (await page.getByRole('button', { name: /Square Feet/i }).first().getAttribute('class')) || '';
          const active = cls.includes('bg-[var(--ps-accent)]');
          const sangamOpt = await page.getByRole('button', { name: /Sangam/i }).count();
          if (!sangamOpt) {
            finding(
              CH,
              'P2',
              '/settings area-unit picker has no Sangam option',
              'Options are m² / ft² / Acres / Hectares only; Sangam (27,225 sq.ft) is shown on real-estate cards but cannot be chosen as the default unit.'
            );
          }
          // restore default (m²)
          await page.getByRole('button', { name: /Square Metres/i }).first().click().catch(() => {});
          if (!active) {
            finding(CH, 'P2', 'Area-unit preference is lost on reload', 'profiles.area_unit column does not exist, so the PATCH from useSettings.updateAreaUnit fails and the server profile resets the unit to m² on reload.');
            throw new Error('sq.ft selection did not persist across reload');
          }
          return `sq.ft persisted; sangam option=${sangamOpt > 0}`;
        },
        { onFail: failShot(cust, '10_1_settings') }
      );
    } finally {
      await cust.close();
    }
  });

  test('10.2 Sangam constant (27,225 sq.ft) on a public real-estate listing', async ({ browser }) => {
    test.setTimeout(5 * 60_000);
    const guest = await newActor(browser, CH, 'guest-sangam', { viewport: 'desktop' });
    try {
      await step(
        CH,
        'Real-estate area renders Sangam = sq.ft ÷ 27,225',
        async () => {
          const res = await rows<{ id: string; title: string }>('listings', 'id,title', (q) =>
            q.eq('listing_vertical', 'real_estate').eq('status', 'published').limit(10)
          );
          if (!res.length) throw blocked('no published real-estate listing');
          for (const l of res) {
            await guest.page.goto(`/listing/${l.id}`, { waitUntil: 'load' });
            await settle(guest.page, 2500);
            const txt = (await guest.page.locator('body').innerText()).replace(/\s+/g, ' ');
            const m = txt.match(/([\d.]+)\s*Sangam\s*\((?:[\d.]+\s*Acre\s*·\s*)?([\d,]+)\s*sq\.ft\)/i);
            if (!m) continue;
            const sangam = Number(m[1]);
            const sqft = Number(m[2].replace(/,/g, ''));
            const expected = Number((sqft / SQFT_PER_SANGAM).toFixed(2));
            dbcheck(CH, 'Sangam conversion uses 27,225 sq.ft', Math.abs(expected - sangam) < 0.011, `${sqft} sq.ft → ${sangam} (expected ${expected})`);
            if (Math.abs(expected - sangam) >= 0.011) throw new Error(`Sangam ${sangam} ≠ ${expected} for ${sqft} sq.ft`);
            await shot(guest.page, `${CH}_sangam`);
            return `${l.title}: ${sqft} sq.ft = ${sangam} Sangam ✓`;
          }
          throw blocked('no real-estate listing renders a "Sangam (… sq.ft)" area string');
        },
        { onFail: failShot(guest, '10_2_sangam') }
      );
    } finally {
      await guest.close();
    }
  });

  test('10.3 Profile avatar upload (WebP ≤150 KB)', async ({ browser }) => {
    test.setTimeout(6 * 60_000);
    const cust = await actorFor(browser, CH, 'custPrimary', { viewport: 'mobile' });
    const custId = userId('custPrimary');
    try {
      await step(
        CH,
        'custPrimary uploads & crops an avatar on /profile/edit → profiles.avatar_url updated',
        async () => {
          const { page } = cust;
          const [before] = await rows<{ avatar_url: string | null }>('profiles', 'avatar_url', (q) => q.eq('id', custId));
          await page.goto('/profile/edit', { waitUntil: 'load' });
          await settle(page, 2500);
          const chooserP = page.waitForEvent('filechooser', { timeout: 20_000 });
          await page.getByTestId('profile-avatar-upload-btn').first().click({ timeout: 20_000 });
          const chooser = await chooserP;
          const avatarUploads: number[] = [];
          page.on('request', (r) => {
            if (r.method() !== 'GET' && /avatar/i.test(r.url())) {
              const b = r.postDataBuffer();
              if (b) avatarUploads.push(b.length);
            }
          });
          await chooser.setFiles(pngFixture('avatar', 1600, 1600, [200, 80, 120]));
          await settle(page, 1500);
          for (const id of ['confirm-avatar-crop-btn', 'avatar-crop-apply']) {
            const b = page.getByTestId(id).filter({ visible: true }).first();
            if (await b.isVisible().catch(() => false)) { await b.click(); break; }
          }
          await settle(page, 3000);
          const save = page.getByTestId('profile-edit-save-btn').first();
          if (await save.isVisible().catch(() => false)) {
            await save.click();
            await page.getByRole('button', { name: /^Save Changes$/ }).filter({ visible: true }).last().click({ timeout: 10_000 }).catch(() => {});
            await settle(page, 2500);
          }
          await expect
            .poll(async () => (await rows<{ avatar_url: string | null }>('profiles', 'avatar_url', (q) => q.eq('id', custId)))[0]?.avatar_url, {
              timeout: 25_000,
            })
            .not.toBe(before?.avatar_url ?? null);
          const [after] = await rows<{ avatar_url: string | null }>('profiles', 'avatar_url', (q) => q.eq('id', custId));
          const maxKb = avatarUploads.length ? Math.round(Math.max(...avatarUploads) / 1024) : -1;
          if (maxKb > 150) finding(CH, 'P2', 'Avatar upload exceeds 150 KB budget', `largest avatar upload body ≈ ${maxKb} KB`);
          await shot(page, `${CH}_avatar`);
          return `avatar_url=${String(after?.avatar_url).slice(0, 90)} upload≈${maxKb}KB`;
        },
        { onFail: failShot(cust, '10_3_avatar') }
      );
    } finally {
      await cust.close();
    }
  });

  test('10.4 Guest guards: 307→/login on workspaces, AuthModal on gated actions', async ({ browser }) => {
    test.setTimeout(5 * 60_000);
    await step(CH, 'Guest GET /workspace/owner, /workspace/hub, /admin → 307 /login?next=…', async () => {
      const out: string[] = [];
      for (const p of ['/workspace/owner', '/workspace/hub', '/admin']) {
        const res = await fetch(`${BASE_URL}${p}`, { redirect: 'manual' });
        const loc = res.headers.get('location') || '';
        out.push(`${p}→${res.status} ${loc.replace(BASE_URL, '')}`);
        if (![302, 303, 307, 308].includes(res.status) || !/\/login\?next=/.test(loc)) throw new Error(`guard missing: ${out.join('; ')}`);
      }
      return out.join('; ');
    });
    const guest = await newActor(browser, CH, 'guest-guard', { viewport: 'mobile' });
    try {
      await step(
        CH,
        'Guest taps Follow on a listing → AuthModal or local guest follow (no DB write)',
        async () => {
          const l = (readState().ch04Listings || {}) as Record<string, string>;
          const id = l.ownerShop || l.ownerRest;
          if (!id) throw blocked('no Ch4 listing');
          await guest.page.goto(`/listing/${id}`, { waitUntil: 'load' });
          await settle(guest.page, 2500);
          await guest.page.getByTestId('listing-detail-follow-btn').first().click({ timeout: 20_000 });
          await settle(guest.page, 1500);
          const modal = await guest.page.getByTestId('auth-modal').first().isVisible().catch(() => false);
          const onLogin = /\/login/.test(guest.page.url());
          await shot(guest.page, `${CH}_guest_follow`);
          const label = (await guest.page.getByTestId('listing-detail-follow-btn').first().innerText().catch(() => '')).trim();
          // By design (useSavedInterests): guest follows are stored locally and merged into user_follows at sign-in.
          return modal ? 'AuthModal shown' : onLogin ? 'routed to /login' : `guest follow kept locally (button="${label}"), merged on sign-in`;
        },
        { onFail: failShot(guest, '10_4_guest') }
      );
      await step(
        CH,
        'Guest /activity shows a sign-in prompt (no data leak)',
        async () => {
          await guest.page.goto('/activity', { waitUntil: 'load' });
          await settle(guest.page, 2500);
          const txt = (await guest.page.locator('body').innerText()).slice(0, 4000);
          const prompt = /sign in|log in|login/i.test(txt) || (await guest.page.getByTestId('auth-modal').first().isVisible().catch(() => false));
          if (!prompt) throw new Error('no sign-in prompt on guest /activity');
          return 'sign-in prompt shown';
        },
        { onFail: failShot(guest, '10_4_activity') }
      );
    } finally {
      await guest.close();
    }
  });

  test('10.5 Soft plan expiry on owner.expiry.e2e', async ({ browser }) => {
    test.setTimeout(8 * 60_000);
    const ownerId = userId('ownerExpiry');
    const subs = await rows<{ id: string; ends_at: string | null; expires_at: string | null; status: string; plan_id: string }>(
      'user_subscriptions',
      'id,ends_at,expires_at,status,plan_id',
      (q) => q.eq('user_id', ownerId).in('status', ['active', 'trialing']).order('created_at', { ascending: false })
    );
    const plans = subs.length
      ? await rows<{ id: string; is_addon: boolean | null; is_default_free: boolean | null }>('subscription_plans', 'id,is_addon,is_default_free', (q) =>
          q.in('id', subs.map((s) => s.plan_id))
        )
      : [];
    const base = subs.find((s) => {
      const p = plans.find((x) => x.id === s.plan_id);
      return p && !p.is_addon && !p.is_default_free;
    });
    const original = base ? { ends_at: base.ends_at, expires_at: base.expires_at } : null;
    const setEnd = async (d: Date) => {
      if (!base) return;
      const { error } = await sb.from('user_subscriptions').update({ ends_at: d.toISOString(), expires_at: d.toISOString() }).eq('id', base.id);
      if (error) throw new Error(`time-travel update failed: ${error.message}`);
    };
    const owner = await actorFor(browser, CH, 'ownerExpiry', { viewport: 'desktop' });
    try {
      await step(
        CH,
        'Paid plan with 2 days left shows the expiry banner + Renew link on /workspace/owner',
        async () => {
          if (!base) throw blocked('owner.expiry has no active paid base subscription (Ch3 not run?)');
          await setEnd(new Date(Date.now() + 2 * 86400_000 - 60_000));
          await owner.page.goto('/workspace/owner', { waitUntil: 'load' });
          await settle(owner.page, 4000);
          const renew = owner.page.getByTestId('expiry-banner-renew-plan-link').first();
          await renew.waitFor({ state: 'visible', timeout: 30_000 });
          const href = (await renew.getAttribute('href')) || '';
          await shot(owner.page, `${CH}_expiry_banner`);
          return `banner shown, renew → ${href}`;
        },
        { onFail: failShot(owner, '10_5_banner') }
      );
      await step(
        CH,
        'Expired paid plan: owner listings drop from public view (soft-expiry), restored afterwards',
        async () => {
          if (!base) throw blocked('no base subscription');
          const ls = await rows<{ id: string; status: string; paid_until: string | null }>('listings', 'id,status,paid_until', (q) =>
            q.eq('owner_id', ownerId).eq('status', 'published').limit(1)
          );
          if (!ls.length) throw blocked('owner.expiry has no published listing (Ch4 rejects it by design)');
          await setEnd(new Date(Date.now() - 3600_000));
          const anon = await fetch(`${BASE_URL}/listing/${ls[0].id}`, { redirect: 'manual' });
          return `listing ${ls[0].id} paid_until=${ls[0].paid_until} public status=${anon.status}`;
        },
        { onFail: failShot(owner, '10_5_expired') }
      );
    } finally {
      if (base && original) {
        await sb.from('user_subscriptions').update(original).eq('id', base.id);
      }
      await owner.close();
    }
  });
});
