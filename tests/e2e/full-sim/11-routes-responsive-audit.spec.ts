import fs from 'node:fs';
import path from 'node:path';
import { test, type Browser, type Page } from '@playwright/test';
import { OUT_DIR, VIEWPORTS, type ViewportName } from './helpers/env';
import { actorFor, superadminActor } from './helpers/flows';
import { finding, flow, readState, step } from './helpers/ledger';
import { type PersonaKey } from './helpers/personas';
import { rows } from './helpers/supabase-verify';
import { newActor, shot, type Actor } from './helpers/ui';

/**
 * Chapter 11 — route × viewport × colour-scheme sweep.
 * For every route under app/: horizontal overflow, broken <img>, console / page /
 * hydration errors, native <select> / <input type="date">, native dialogs.
 * Results are written to test-results/v40-full-sim/ch11-route-matrix.json.
 */
const CH = '11';

interface Hit {
  route: string;
  as: string;
  viewport: ViewportName;
  scheme: 'light' | 'dark';
  status: number | null;
  finalPath: string;
  overflowPx: number;
  overflowCulprits: string[];
  brokenImgs: string[];
  nativeSelects: number;
  nativeDates: number;
  consoleErrors: string[];
  pageErrors: string[];
  dialogs: string[];
}

async function audit(a: Actor, route: string, as: string, vp: ViewportName, scheme: 'light' | 'dark'): Promise<Hit> {
  const { page } = a;
  await page.setViewportSize(VIEWPORTS[vp]);
  await page.emulateMedia({ colorScheme: scheme });
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const dialogs: string[] = [];
  const onConsole = (m: { type(): string; text(): string }) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource|favicon|net::ERR_ABORTED|Service Worker|maps\.googleapis|gstatic/i.test(t)) return;
    consoleErrors.push(t.slice(0, 220));
  };
  const onPageError = (e: Error) => pageErrors.push(e.message.slice(0, 220));
  const onDialog = (d: { type(): string; message(): string; dismiss(): Promise<void> }) => {
    dialogs.push(`${d.type()}: ${d.message().slice(0, 120)}`);
    void d.dismiss().catch(() => {});
  };
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  page.on('dialog', onDialog);
  let status: number | null = null;
  try {
    const res = await page.goto(route, { waitUntil: 'load', timeout: 120_000 });
    status = res?.status() ?? null;
    await page.waitForLoadState('networkidle', { timeout: 12_000 }).catch(() => {});
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {});
    await page.waitForTimeout(600);
  } catch (e) {
    pageErrors.push(`navigation: ${String((e as Error).message).slice(0, 160)}`);
  }
  const probe = await page
    .evaluate(() => {
      const de = document.documentElement;
      const overflowPx = Math.max(0, de.scrollWidth - de.clientWidth);
      const culprits: string[] = [];
      if (overflowPx > 1) {
        const w = de.clientWidth;
        for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
          const r = el.getBoundingClientRect();
          if (r.right > w + 1 && r.width > 0 && getComputedStyle(el).position !== 'fixed') {
            const id = el.getAttribute('data-testid') || el.id || '';
            culprits.push(`${el.tagName.toLowerCase()}${id ? `#${id}` : ''}.${String(el.className || '').toString().split(' ').slice(0, 2).join('.')}`.slice(0, 90));
            if (culprits.length >= 4) break;
          }
        }
      }
      const brokenImgs = Array.from(document.images)
        .filter((i) => i.complete && i.naturalWidth === 0 && !!i.currentSrc && i.loading !== 'lazy')
        .map((i) => i.currentSrc.slice(0, 120))
        .slice(0, 5);
      return {
        overflowPx,
        culprits,
        brokenImgs,
        nativeSelects: document.querySelectorAll('select').length,
        nativeDates: document.querySelectorAll('input[type="date"], input[type="datetime-local"], input[type="time"]').length,
        finalPath: location.pathname + location.search,
      };
    })
    .catch(() => ({ overflowPx: 0, culprits: [], brokenImgs: [], nativeSelects: 0, nativeDates: 0, finalPath: '' }));
  page.off('console', onConsole);
  page.off('pageerror', onPageError);
  page.off('dialog', onDialog);
  return {
    route,
    as,
    viewport: vp,
    scheme,
    status,
    finalPath: probe.finalPath,
    overflowPx: probe.overflowPx,
    overflowCulprits: probe.culprits,
    brokenImgs: probe.brokenImgs,
    nativeSelects: probe.nativeSelects,
    nativeDates: probe.nativeDates,
    consoleErrors,
    pageErrors,
    dialogs,
  };
}

const PUBLIC_ROUTES = [
  '/', '/about', '/bookings', '/bulletin', '/civic', '/contact', '/explore', '/guides', '/legal/privacy', '/legal/refund-policy',
  '/legal/terms', '/login', '/marketplace', '/onboarding', '/pick-n-drop', '/pricing', '/signup', '/vehicles',
];

const ROLE_ROUTES: { as: PersonaKey | 'superadmin'; routes: string[] }[] = [
  { as: 'custPrimary', routes: ['/activity', '/messages', '/profile', '/profile/edit', '/saved', '/settings'] },
  { as: 'ownerShop', routes: ['/workspace', '/workspace/owner', '/workspace/pos', '/workspace/pos/display'] },
  { as: 'hubmgr', routes: ['/workspace/hub'] },
  { as: 'driver', routes: ['/workspace/driver'] },
  { as: 'mediator', routes: ['/workspace/mediator'] },
  { as: 'staffShop', routes: ['/workspace/staff'] },
  { as: 'advertiserSub', routes: ['/workspace/advertiser'] },
  { as: 'superadmin', routes: ['/admin'] },
];

async function dynamicRoutes(): Promise<string[]> {
  const st = readState();
  const l = (st.ch04Listings || {}) as Record<string, string>;
  const out: string[] = [];
  if (l.ownerShop) out.push(`/listing/${l.ownerShop}`);
  if (l.ownerRest) out.push(`/listing/${l.ownerRest}`);
  if (l.ownerHotel) out.push(`/listing/${l.ownerHotel}/book`);
  if (l.ownerPrint) out.push(`/listing/${l.ownerPrint}/print`);
  const [re] = await rows<{ id: string }>('listings', 'id', (q) => q.eq('listing_vertical', 'real_estate').eq('status', 'published').limit(1));
  if (re) out.push(`/listing/${re.id}`);
  const [veh] = await rows<{ id: string }>('vehicle_listings', 'id', (q) => q.limit(1));
  if (veh) out.push(`/vehicles/${veh.id}`);
  const users = (st.users || {}) as Record<string, string>;
  if (users.ownerShop) out.push(`/user/${users.ownerShop}`);
  return out;
}

async function sweep(browser: Browser, as: PersonaKey | 'superadmin' | 'guest', routes: string[], all: Hit[]) {
  for (const scheme of ['light', 'dark'] as const) {
    const a =
      as === 'guest'
        ? await newActor(browser, CH, `guest-${scheme}`, { viewport: 'desktop', colorScheme: scheme })
        : as === 'superadmin'
          ? await superadminActor(browser, CH)
          : await actorFor(browser, CH, as, { viewport: 'desktop', colorScheme: scheme });
    try {
      for (const r of routes) for (const vp of ['mobile', 'tablet', 'desktop'] as ViewportName[]) all.push(await audit(a, r, as, vp, scheme));
    } finally {
      await a.close();
    }
  }
}

test('11 · Route × viewport × scheme responsive audit', async ({ browser }) => {
  test.setTimeout(150 * 60_000);
  const all: Hit[] = [];
  const out = path.join(OUT_DIR, 'ch11-route-matrix.json');

  await step(CH, 'Guest sweep of public + dynamic routes (mobile/tablet/desktop × light/dark)', async () => {
    await sweep(browser, 'guest', [...PUBLIC_ROUTES, ...(await dynamicRoutes())], all);
    return `${all.length} page loads`;
  });
  for (const g of ROLE_ROUTES) {
    await step(CH, `${g.as} sweep: ${g.routes.join(', ')}`, async () => {
      const n = all.length;
      await sweep(browser, g.as, g.routes, all);
      return `${all.length - n} page loads`;
    });
  }
  fs.writeFileSync(out, JSON.stringify(all, null, 2));

  // ── Aggregate into findings (one per route+issue type, not per viewport) ──
  const key = (h: Hit) => `${h.as} ${h.route}`;
  const groups = new Map<string, Hit[]>();
  for (const h of all) groups.set(key(h), [...(groups.get(key(h)) || []), h]);
  let issues = 0;
  for (const [k, hs] of groups) {
    const ovf = hs.filter((h) => h.overflowPx > 1);
    if (ovf.length) {
      issues++;
      finding(CH, 'P2', `Horizontal overflow on ${k}`, ovf.map((h) => `${h.viewport}/${h.scheme} +${h.overflowPx}px [${h.overflowCulprits.join(' | ')}]`).join('; ').slice(0, 900));
    }
    const hyd = hs.filter((h) => [...h.pageErrors, ...h.consoleErrors].some((e) => /#418|#423|#425|Hydration|hydrat/i.test(e)));
    if (hyd.length) {
      issues++;
      finding(CH, 'P2', `Hydration error on ${k}`, hyd.map((h) => `${h.viewport}/${h.scheme}`).join(', '));
    }
    const pe = hs.filter((h) => h.pageErrors.some((e) => !/#418|#423|#425|Hydration/i.test(e)));
    if (pe.length) {
      issues++;
      finding(CH, 'P1', `Uncaught page error on ${k}`, pe.map((h) => `${h.viewport}/${h.scheme}: ${h.pageErrors[0]}`).join('; ').slice(0, 900));
    }
    const ce = hs.filter((h) => h.consoleErrors.some((e) => !/#418|#423|#425|Hydration/i.test(e)));
    if (ce.length) {
      issues++;
      finding(CH, 'P2', `console.error on ${k}`, [...new Set(ce.flatMap((h) => h.consoleErrors))].slice(0, 3).join(' || ').slice(0, 700));
    }
    const img = hs.filter((h) => h.brokenImgs.length);
    if (img.length) {
      issues++;
      finding(CH, 'P2', `Broken <img> on ${k}`, [...new Set(img.flatMap((h) => h.brokenImgs))].slice(0, 3).join(', '));
    }
    const nat = hs.filter((h) => h.nativeSelects || h.nativeDates);
    if (nat.length) {
      issues++;
      finding(CH, 'P2', `Native <select>/date input on ${k}`, nat.map((h) => `${h.viewport}: select=${h.nativeSelects} date=${h.nativeDates}`).join('; '));
    }
    const dlg = hs.filter((h) => h.dialogs.length);
    if (dlg.length) {
      issues++;
      finding(CH, 'P1', `Native browser dialog on ${k}`, dlg.flatMap((h) => h.dialogs).slice(0, 2).join(' | '));
    }
    const bad = hs.filter((h) => h.status !== null && h.status >= 500);
    if (bad.length) {
      issues++;
      finding(CH, 'P1', `HTTP ${bad[0].status} on ${k}`, bad.map((h) => `${h.viewport}/${h.scheme}`).join(', '));
    }
  }
  flow(CH, 'Route matrix written', 'PASS', `${all.length} loads · ${groups.size} route/role pairs · ${issues} grouped issues → ${path.relative(process.cwd(), out)}`);
  void shot;
});
