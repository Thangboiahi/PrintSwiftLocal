import { test } from '@playwright/test';
import { emailOf, type PersonaKey } from './helpers/personas';
import { loginSuperadmin, loginViaUi, newActor, settle, shot } from './helpers/ui';

/**
 * Developer probe (not a chapter): dumps visible testids/buttons for a route.
 * EXPLORE=1 AS=superadmin|<personaKey>|guest ROUTE=/admin CLICKS="testid1,text:Foo" VP=mobile
 */
test('explore', async ({ browser }) => {
  test.skip(!process.env.EXPLORE, 'probe only');
  const as = process.env.AS || 'guest';
  const a = await newActor(browser, 'XX', as, { viewport: (process.env.VP as 'mobile') || 'desktop', storageKey: as === 'guest' ? undefined : as });
  if (as === 'superadmin') await loginSuperadmin(a);
  else if (as !== 'guest') await loginViaUi(a, emailOf(as as PersonaKey));
  a.page.on('console', (m) => { if (process.env.CONSOLE) console.log('CONSOLE', m.type(), m.text().slice(0, 200)); });
  a.page.on('request', (r) => { if (process.env.NET && r.url().includes(process.env.NET)) console.log('REQ', r.method(), r.url().slice(0, 160)); });
  a.page.on('response', (r) => { if (process.env.NET && r.url().includes(process.env.NET)) console.log('RES', r.status(), r.url().slice(0, 160)); });
  await a.page.goto(process.env.ROUTE || '/', { waitUntil: 'load' });
  await settle(a.page, 2500);
  for (const c of (process.env.CLICKS || '').split(',').filter(Boolean)) {
    const loc = c.startsWith('text:') ? a.page.getByText(c.slice(5), { exact: false }).first() : a.page.getByTestId(c).first();
    await loc.click({ timeout: 15000 }).catch((e) => console.log('CLICK FAIL', c, String(e).slice(0, 120)));
    await settle(a.page, 1500);
  }
  if (process.env.WAIT) await a.page.waitForTimeout(Number(process.env.WAIT));
  const dump = await a.page.evaluate(() => {
    const vis = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const tids = Array.from(document.querySelectorAll('[data-testid]'))
      .filter(vis)
      .map((e) => `${e.getAttribute('data-testid')} :: ${(e.textContent || (e as HTMLInputElement).placeholder || '').replace(/\s+/g, ' ').trim().slice(0, 70)}`);
    const inputs = Array.from(document.querySelectorAll('input,textarea,[aria-haspopup="dialog"]'))
      .filter(vis)
      .map((e) => `${e.tagName} type=${e.getAttribute('type')} name=${e.getAttribute('name')} ph=${e.getAttribute('placeholder')} aria=${e.getAttribute('aria-label')} tid=${e.getAttribute('data-testid')}`);
    const buttons = Array.from(document.querySelectorAll('button,a[href]'))
      .filter(vis)
      .filter((e) => !e.getAttribute('data-testid'))
      .map((e) => `${e.tagName}${e.getAttribute('href') ? ` href=${e.getAttribute('href')}` : ''} :: ${(e.textContent || e.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 60)}`);
    return { url: location.pathname + location.search, tids: [...new Set(tids)], inputs, buttons: [...new Set(buttons)] };
  });
  console.log(JSON.stringify(dump, null, 1).slice(0, Number(process.env.MAX || 14000)));
  await shot(a.page, `explore_${as}_${(process.env.ROUTE || '/').replace(/\W+/g, '_')}`, process.env.FULL === '1');
  await a.close();
});
