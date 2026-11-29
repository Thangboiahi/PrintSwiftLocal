/**
 * v26a — Full client + server sign-out helpers.
 *
 * Every Sign Out button routes through `useAuth().signOut()` (lib/auth.ts), which:
 *   1. `await supabase.auth.signOut({ scope: 'local' })`
 *   2. `await fetch('/api/auth/signout', { method: 'POST', credentials: 'include' })`
 *   3. wipes auth/profile/role-override/OTP cache keys from local + session storage
 *   4. `window.location.replace('/')` (hard reload → no stale signed-in UI)
 */

/** Storage keys that hold auth, profile, role-override, OTP or per-user cache state. */
const AUTH_STORAGE_KEY_PATTERNS: readonly RegExp[] = [
  /^sb-/i,
  /supabase/i,
  /auth/i,
  /session/i,
  /profile/i,
  /role/i,
  /otp/i,
  /onboarding/i,
  /cart/i,
  /^printswift_local_/i,
  /preview_hub_slug/i,
];

/** UI preference keys we deliberately keep across sign-out (theme, scale, locale, etc.). */
const PRESERVED_KEY_PATTERNS: readonly RegExp[] = [
  /theme/i,
  /ui[_-]?scale/i,
  /locale/i,
  /splash/i,
  /telemetry/i,
];

function shouldWipeKey(key: string): boolean {
  if (PRESERVED_KEY_PATTERNS.some((re) => re.test(key))) return false;
  return AUTH_STORAGE_KEY_PATTERNS.some((re) => re.test(key));
}

function wipeStorage(storage: Storage | undefined): void {
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && shouldWipeKey(key)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Private mode / storage access errors are non-fatal
  }
}

/** Removes every auth/profile/role-override/OTP cache key from local + session storage. */
export function wipeClientAuthStorage(): void {
  if (typeof window === 'undefined') return;
  wipeStorage(window.localStorage);
  wipeStorage(window.sessionStorage);
}

/** Calls the server route that revokes the session and expires all `sb-*` + override cookies. */
export async function requestServerSignOut(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await fetch('/api/auth/signout', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
    });
  } catch {
    // Network failure must never block local sign-out
  }
}

/** Hard reload to `/` so header, profile, and workspaces never retain stale signed-in UI. */
export function hardReloadToHome(): void {
  if (typeof window === 'undefined') return;
  window.location.replace('/');
}
