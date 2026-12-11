import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { ANON_KEY, BASE_URL, OUT_DIR, SHOT_DIR, SIM_PASSWORD, SUPABASE_URL, SUPERADMIN_EMAIL, VIEWPORTS, type ViewportName } from './env';
import { attachGuard, measurePage } from './console-network-guard';
import { finding, ledger } from './ledger';
import { sb } from './supabase-verify';

const STORAGE_DIR = path.join(OUT_DIR, 'auth');
fs.mkdirSync(STORAGE_DIR, { recursive: true });

/**
 * Headless Chromium on Windows occasionally dies mid-chapter ("Target crashed"),
 * which used to fail every later step. Recover by relaunching a private browser
 * and using it for this and all later actors.
 */
let spareBrowser: Browser | null = null;
async function contextFor(browser: Browser, options: BrowserContextOptions): Promise<BrowserContext> {
  const b = spareBrowser && spareBrowser.isConnected() ? spareBrowser : browser;
  try {
    return await b.newContext(options);
  } catch (e) {
    if (!/crashed|closed|disconnected/i.test(String((e as Error)?.message || e))) throw e;
    ledger({ kind: 'note', chapter: 'XX', title: 'browser crashed; relaunching a fresh Chromium', detail: String((e as Error)?.message || e).slice(0, 120) });
    await spareBrowser?.close().catch(() => {});
    spareBrowser = await chromium.launch({ headless: process.env.HEADLESS !== 'false' });
    return spareBrowser.newContext(options);
  }
}

export interface Actor {
  context: BrowserContext;
  page: Page;
  label: string;
  chapter: string;
  close: () => Promise<void>;
}

export async function newActor(
  browser: Browser,
  chapter: string,
  label: string,
  opts: { viewport?: ViewportName; colorScheme?: 'light' | 'dark'; storageKey?: string } = {}
): Promise<Actor> {
  const vpName = opts.viewport || 'mobile';
  const viewport = VIEWPORTS[vpName];
  const mobile = viewport.width < 768;
  const storagePath = opts.storageKey ? path.join(STORAGE_DIR, `${opts.storageKey}.json`) : undefined;
  const context = await contextFor(browser, {
    baseURL: BASE_URL,
    viewport,
    isMobile: mobile,
    hasTouch: mobile || vpName === 'tablet',
    deviceScaleFactor: 1,
    colorScheme: opts.colorScheme || 'light',
    geolocation: { latitude: 24.3338, longitude: 93.6929 },
    permissions: ['geolocation', 'clipboard-read', 'clipboard-write'],
    serviceWorkers: 'block',
    storageState: storagePath && fs.existsSync(storagePath) ? storagePath : undefined,
  });
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('psl_hub_selected', '1');
      window.localStorage.setItem('psl_active_hub_slug', 'churachandpur');
      window.localStorage.setItem('psl_cookie_consent', 'accepted');
    } catch {
      /* ignore */
    }
  });
  await context.route(/wa\.me|api\.whatsapp\.com/, (r) => r.abort());
  context.setDefaultNavigationTimeout(120_000);
  context.setDefaultTimeout(25_000);
  const page = await context.newPage();
  attachGuard(page, chapter, `${label}@${vpName}`);
  return {
    context,
    page,
    label,
    chapter,
    close: async () => {
      if (storagePath) await context.storageState({ path: storagePath }).catch(() => {});
      await context.close().catch(() => {});
    },
  };
}

export async function settle(page: Page, ms = 1200) {
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

export async function shot(page: Page, name: string, fullPage = false): Promise<string> {
  const file = path.join(SHOT_DIR, `${name.replace(/[^a-z0-9._-]+/gi, '_')}.png`);
  await page.screenshot({ path: file, fullPage }).catch(() => {});
  return path.relative(path.resolve(OUT_DIR, '../..'), file).replace(/\\/g, '/');
}

export const failShot = (a: Actor, name: string) => async () => shot(a.page, `FAIL_${a.chapter}_${name}`);

/** Real UI login through /login (email + password form). */
export async function loginViaUi(a: Actor, email: string, password = SIM_PASSWORD) {
  const { page } = a;
  await page.goto('/login', { waitUntil: 'load' });
  // Already signed in (storage state)? /login redirects away.
  await page.waitForTimeout(800);
  if (!new URL(page.url()).pathname.startsWith('/login')) return;
  const emailInput = page.locator('input[type="email"]').first();
  await emailInput.waitFor({ state: 'visible', timeout: 90_000 });
  await emailInput.fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByTestId('auth-email-submit-btn').first().click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 90_000 });
  await page.waitForLoadState('load');
}

/**
 * Superadmin is Google-OAuth only and the DB enforces a single super_admin, so a
 * dedicated test superadmin cannot exist. Redeem a single-use magic link
 * server-side and set the @supabase/ssr cookie (same as the v39 harness).
 */
async function superadminEmail(): Promise<string> {
  if (SUPERADMIN_EMAIL) return SUPERADMIN_EMAIL;
  const { data, error } = await sb.from('profiles').select('id').eq('role', 'super_admin');
  if (error || !data || data.length !== 1) throw new Error(`expected exactly one DB super_admin, got ${data?.length ?? 0} ${error?.message || ''}`);
  const { data: u, error: uErr } = await sb.auth.admin.getUserById(data[0].id as string);
  if (uErr || !u.user?.email) throw new Error(`super_admin auth lookup failed: ${uErr?.message || 'no email'}`);
  return u.user.email;
}

export async function loginSuperadmin(a: Actor) {
  const { data, error } = await sb.auth.admin.generateLink({ type: 'magiclink', email: await superadminEmail() });
  if (error || !data?.properties?.hashed_token) throw new Error(`superadmin magic link failed: ${error?.message || 'no token'}`);
  const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: v, error: vErr } = await anon.auth.verifyOtp({ type: 'magiclink', token_hash: data.properties.hashed_token });
  if (vErr || !v?.session) throw new Error(`superadmin verifyOtp failed: ${vErr?.message || 'no session'}`);
  ledger({ kind: 'auth-helper', chapter: a.chapter, title: 'superadmin magic-link session (server-minted)', detail: 'single super_admin is OAuth-only' });
  const ref = new URL(SUPABASE_URL).hostname.split('.')[0];
  const encoded = 'base64-' + Buffer.from(JSON.stringify(v.session)).toString('base64url');
  const host = new URL(BASE_URL).hostname;
  const chunks = encoded.match(/.{1,3180}/g)!;
  const name = `sb-${ref}-auth-token`;
  await a.context.addCookies(
    (chunks.length === 1 ? [{ name, value: encoded }] : chunks.map((c, i) => ({ name: `${name}.${i}`, value: c }))).map((c) => ({
      ...c,
      domain: host,
      path: '/',
      sameSite: 'Lax' as const,
    }))
  );
}

/**
 * Picks an option in either select primitive:
 *  - <CustomSelectModal/> (trigger aria-haspopup=dialog → role=radio options), or
 *  - <CustomSelect/> (role=combobox → optional search input → role=option).
 * `trigger` = testid, aria-label, or a Locator. `search` types into the search box first.
 */
export async function pickCustomSelect(page: Page, trigger: string | Locator, optionText: string | RegExp, search?: string) {
  const t =
    typeof trigger === 'string'
      ? page
          .locator(
            `[data-testid="${trigger}"], [aria-haspopup="dialog"][aria-label="${trigger}"], [role="combobox"][aria-label="${trigger}"]`
          )
          .first()
      : trigger;
  await t.scrollIntoViewIfNeeded().catch(() => {});
  await t.click();
  await page.waitForTimeout(300);
  // Prefer options inside the open picker portal so inline radio cards on the page never match.
  const portal = page.locator('[data-custom-select-portal="true"]').filter({ visible: true }).last();
  const optionLoc = (await portal.count()) ? portal.locator('[role="radio"], [role="option"]') : page.locator('[role="radio"], [role="option"]');
  if (search) {
    const box = page.locator('input[type="text"]:focus, [role="dialog"] input[type="text"], [role="listbox"] ~ * input, input[placeholder^="Search"]').last();
    await box.fill(search).catch(() => {});
    await page.waitForTimeout(300);
  }
  const opt = optionLoc.filter({ hasText: optionText }).first();
  await opt.waitFor({ state: 'visible', timeout: 10_000 });
  await opt.scrollIntoViewIfNeeded().catch(() => {});
  await opt.click();
  await page.waitForTimeout(300);
}

/** Clicks the confirm button of the open <ConfirmDialog/> (last dialog's primary action). */
export async function confirmDialog(page: Page, label?: string | RegExp) {
  await page.waitForTimeout(400);
  const dlg = page.locator('[role="alertdialog"][aria-modal="true"], [role="dialog"][aria-modal="true"]').filter({ visible: true }).last();
  await dlg.waitFor({ state: 'visible' });
  const btn = label
    ? dlg.getByRole('button', { name: label }).filter({ visible: true }).last()
    : dlg.getByRole('button').filter({ visible: true }).last();
  await btn.click();
}

/** Responsive/design checkpoint: screenshot + overflow / broken img / native select / tiny target checks. */
export async function designCheck(a: Actor, chapter: string, name: string, file?: string) {
  const vw = a.page.viewportSize()?.width || 0;
  const vp = vw < 768 ? '390×844' : vw < 1200 ? '768×1024' : '1440×900';
  const m = await measurePage(a.page).catch(() => null);
  const s = await shot(a.page, `${chapter}_${name}_${vw}`);
  if (!m) return null;
  if (m.overflow)
    finding(chapter, 'P2', `Horizontal overflow on ${name}`, `scrollWidth ${m.scrollWidth} > ${m.viewportWidth}: ${m.overflowers.join(' | ')}`, { viewport: vp, shot: s, file });
  if (m.brokenImages.length) finding(chapter, 'P2', `Broken images on ${name}`, m.brokenImages.join(' | '), { viewport: vp, shot: s, file });
  if (m.nativeSelects) finding(chapter, 'P2', `Native <select> visible on ${name}`, `${m.nativeSelects} native select(s) — AGENTS.md requires CustomSelectModal`, { viewport: vp, shot: s, file });
  if (m.smallTargets.length >= 3)
    finding(chapter, 'P2', `Touch targets under 32px on ${name}`, m.smallTargets.join(', '), { viewport: vp, shot: s, file });
  return m;
}

/** Waits for a toast/banner text anywhere on the page. */
export async function expectText(page: Page, re: RegExp, timeout = 20_000) {
  await page.getByText(re).first().waitFor({ state: 'visible', timeout });
}

export const testId = (page: Page, id: string) => page.getByTestId(id);
