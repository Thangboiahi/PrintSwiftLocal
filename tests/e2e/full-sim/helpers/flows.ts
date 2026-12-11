import type { Browser } from '@playwright/test';
import type { ViewportName } from './env';
import { emailOf, type PersonaKey } from './personas';
import { loginSuperadmin, loginViaUi, newActor, settle, type Actor } from './ui';

/** New browser context for a persona, signed in through the real /login form. */
export async function actorFor(
  browser: Browser,
  chapter: string,
  key: PersonaKey,
  opts: { viewport?: ViewportName; colorScheme?: 'light' | 'dark' } = {}
): Promise<Actor> {
  const a = await newActor(browser, chapter, key, { viewport: opts.viewport || 'mobile', colorScheme: opts.colorScheme, storageKey: key });
  await loginViaUi(a, emailOf(key));
  return a;
}

export async function superadminActor(browser: Browser, chapter: string, viewport: ViewportName = 'desktop'): Promise<Actor> {
  const a = await newActor(browser, chapter, 'superadmin', { viewport });
  await loginSuperadmin(a);
  return a;
}

/** Opens a section of the /admin console by its sidebar label (desktop layout). */
export async function openAdminSection(a: Actor, label: string) {
  if (!new URL(a.page.url()).pathname.startsWith('/admin')) {
    await a.page.goto('/admin', { waitUntil: 'load' });
    await settle(a.page, 2000);
  }
  for (let i = 0; i < 3; i++) await a.page.keyboard.press('Escape').catch(() => {});
  await a.page
    .getByTestId('superadmin-desktop-sidebar-scroll-body')
    .getByRole('button', { name: new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s*\\d+)?\\s*$`) })
    .first()
    .click();
  await settle(a.page, 1500);
  if (await a.page.getByText(/Something went wrong|Application error|Unhandled Runtime Error/i).count())
    throw new Error(`error boundary visible after opening "${label}"`);
}

/** Opens a Hub Manager desk panel at /workspace/hub. */
export async function openHubPanel(a: Actor, id: string) {
  if (!new URL(a.page.url()).pathname.startsWith('/workspace/hub')) {
    await a.page.goto('/workspace/hub', { waitUntil: 'load' });
    await settle(a.page, 2000);
  }
  const railItem = a.page.getByTestId(`hub-manager-nav-item-${id}`).filter({ visible: true }).first();
  const mobileSelect = a.page.getByTestId('hub-manager-mobile-section-select').filter({ visible: true }).first();
  await railItem.or(mobileSelect).first().waitFor({ timeout: 45_000 });
  if (await railItem.isVisible().catch(() => false)) {
    await railItem.click();
  } else {
    // 390px: sections live in the compact section picker (CustomSelectModal).
    await mobileSelect.click();
    await a.page.getByTestId(`custom-select-option-${id}`).filter({ visible: true }).first().click();
  }
  await settle(a.page, 1500);
}
