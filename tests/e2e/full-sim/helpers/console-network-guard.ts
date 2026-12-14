import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { BASE_URL, OUT_DIR, SUPABASE_URL } from './env';
import { ledger } from './ledger';

const IGNORED_NET = [
  /favicon/,
  /maps\.googleapis\.com\/maps\/api\/mapsjs\/gen_204/,
  /google-analytics|googletagmanager/,
  /wa\.me|whatsapp/,
  /_next\/static\/.*\.map$/,
];
const IGNORED_CONSOLE = [/Failed to load resource/, /Download the React DevTools/];

export interface GuardCounts {
  consoleErrors: number;
  pageErrors: number;
  hydration: number;
  network: number;
  nativeDialogs: number;
}
export const guardTotals: GuardCounts = { consoleErrors: 0, pageErrors: 0, hydration: 0, network: 0, nativeDialogs: 0 };

/**
 * Records every console.error, uncaught pageerror, hydration mismatch
 * (#418/#423/#425), HTTP >= 400 and native dialog (alert/confirm/prompt,
 * which AGENTS.md forbids) into the ledger, de-duplicated per page+message.
 */
export function attachGuard(page: Page, chapter: string, label: string) {
  const seen = new Set<string>();
  const here = () => page.url().replace(BASE_URL, '') || '/';
  const once = (k: string) => (seen.has(k) ? false : (seen.add(k), true));
  const tag = `${label}`;
  const stackLogPath = path.join(OUT_DIR, 'pageerror-stacks.log');

  page.on('pageerror', (err) => {
    const curUrl = here();
    try {
      fs.mkdirSync(path.dirname(stackLogPath), { recursive: true });
      fs.appendFileSync(
        stackLogPath,
        JSON.stringify({
          at: new Date().toISOString(),
          kind: 'pageerror',
          tag,
          url: curUrl,
          message: err.message,
          stack: err.stack || '',
        }) + '\n'
      );
      void page
        .evaluate(() => ({
          readyState: document.readyState,
          hasWorkspaceSkeleton: !!document.querySelector('[data-testid="workspace-route-skeleton"]'),
          hasBrandLoader: !!document.querySelector('[data-testid="app-brand-loader"]'),
          hasHeaderSkeleton: !!document.querySelector('[data-testid="header-auth-skeleton"]'),
          hasErrorBoundary: !!document.querySelector('[data-testid="global-error-boundary-fallback"]'),
          headChildCount: document.head?.children?.length ?? 0,
        }))
        .then((domState) => {
          fs.appendFileSync(
            stackLogPath,
            JSON.stringify({
              at: new Date().toISOString(),
              kind: 'domState',
              tag,
              url: curUrl,
              domState,
            }) + '\n'
          );
        })
        .catch(() => {});
    } catch {
      // ignore logging error
    }
    const m = err.message.split('\n')[0].slice(0, 300);
    if (!once(`pe:${curUrl}:${m}`)) return;
    guardTotals.pageErrors++;
    ledger({ kind: 'guard', chapter, title: 'pageerror', detail: `[${tag}] ${curUrl} :: ${m}` });
  });
  page.on('console', (msg) => {
    const t = msg.text();
    if (/hydrat|Minified React error #4(18|23|25)|did not match/i.test(t)) {
      if (!once(`hy:${here()}:${t.slice(0, 120)}`)) return;
      guardTotals.hydration++;
      ledger({ kind: 'guard', chapter, title: 'hydration', detail: `[${tag}] ${here()} :: ${t.slice(0, 400)}` });
      return;
    }
    if (msg.type() !== 'error' || IGNORED_CONSOLE.some((r) => r.test(t))) return;
    const m = t.split('\n')[0].slice(0, 300);
    if (!once(`ce:${here()}:${m}`)) return;
    guardTotals.consoleErrors++;
    ledger({ kind: 'guard', chapter, title: 'console.error', detail: `[${tag}] ${here()} :: ${m}` });
  });
  page.on('response', (res) => {
    const u = res.url();
    if (res.status() < 400 || IGNORED_NET.some((r) => r.test(u))) return;
    const clean = u.replace(SUPABASE_URL, '<supabase>').replace(BASE_URL, '').replace(/([?&](apikey|token)=)[^&]+/g, '$1…').slice(0, 220);
    if (!once(`net:${res.status()}:${clean}`)) return;
    guardTotals.network++;
    ledger({ kind: 'guard', chapter, title: `http ${res.status()}`, detail: `[${tag}] ${res.request().method()} ${clean} (on ${here()})` });
  });
  page.on('dialog', async (d) => {
    guardTotals.nativeDialogs++;
    ledger({ kind: 'guard', chapter, title: 'native dialog', detail: `[${tag}] native ${d.type()}: ${d.message().slice(0, 160)} (on ${here()})` });
    await d.dismiss().catch(() => {});
  });
}

/** Horizontal overflow + broken images + undersized touch targets on the current page. */
export async function measurePage(page: Page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const doc = document.documentElement;
    const scrollWidth = Math.max(doc.scrollWidth, document.body?.scrollWidth || 0);
    const overflowers: string[] = [];
    if (scrollWidth > vw + 1) {
      for (const el of Array.from(document.querySelectorAll('body *'))) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > vw + 2) {
          const st = getComputedStyle(el);
          if (st.position === 'fixed' || st.visibility === 'hidden') continue;
          const tid = el.getAttribute('data-testid');
          const cls = String((el as HTMLElement).className?.toString?.() || '').split(' ').slice(0, 3).join('.');
          overflowers.push(`${el.tagName.toLowerCase()}${tid ? `[data-testid=${tid}]` : ''}.${cls} right=${Math.round(r.right)}`);
          if (overflowers.length >= 5) break;
        }
      }
    }
    const brokenImages = Array.from(document.images)
      .filter((img) => img.complete && img.naturalWidth === 0 && img.getBoundingClientRect().width > 0 && !/^data:/.test(img.src))
      .map((img) => img.src.slice(0, 140));
    const nativeSelects = Array.from(document.querySelectorAll('select')).filter((s) => (s as HTMLElement).offsetParent !== null).length;
    const smallTargets: string[] = [];
    if (vw < 768) {
      for (const el of Array.from(document.querySelectorAll('button, a[href], [role="button"], input:not([type="hidden"])'))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > window.innerHeight) continue;
        if (r.height < 32 && r.width < 32) {
          const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('data-testid') || el.tagName).trim().slice(0, 40);
          smallTargets.push(`${label} (${Math.round(r.width)}×${Math.round(r.height)})`);
          if (smallTargets.length >= 8) break;
        }
      }
    }
    return {
      scrollWidth,
      viewportWidth: vw,
      overflow: scrollWidth > vw + 1,
      overflowers,
      brokenImages,
      nativeSelects,
      smallTargets,
      title: document.title,
      h1: document.querySelector('h1')?.textContent?.trim().slice(0, 80) || null,
    };
  });
}
