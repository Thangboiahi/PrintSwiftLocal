import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { getPublicEnv } from '@/lib/env';
import {
  ACTIVE_HUB_SLUG_COOKIE_NAME,
  PREVIEW_HUB_SLUG_COOKIE_NAME,
  VIEW_AS_ROLE_COOKIE_NAME,
} from '@/lib/role-override';

/**
 * v26a — Full server-side sign-out (`POST /api/auth/signout`).
 *
 * 1. Calls `supabase.auth.signOut()` on an `@supabase/ssr` server client so the
 *    refresh token is revoked server-side when a cookie session exists.
 * 2. Explicitly expires every `sb-*` auth cookie (including chunked `.0`/`.1`
 *    variants) plus role/hub override cookies, in BOTH the default
 *    `SameSite=Lax` and the embedded `SameSite=None; Secure; Partitioned` forms.
 */

const OVERRIDE_COOKIE_NAMES = [
  VIEW_AS_ROLE_COOKIE_NAME,
  'dd_view_as_role',
  'psl_view_as_role',
  PREVIEW_HUB_SLUG_COOKIE_NAME,
  ACTIVE_HUB_SLUG_COOKIE_NAME,
] as const;

const EXPIRED = 'Thu, 01 Jan 1970 00:00:00 GMT';

function appendExpiredCookie(res: NextResponse, name: string, httpsCapable: boolean) {
  res.headers.append(
    'Set-Cookie',
    `${name}=; Path=/; Expires=${EXPIRED}; Max-Age=0; SameSite=Lax`
  );
  if (httpsCapable) {
    res.headers.append(
      'Set-Cookie',
      `${name}=; Path=/; Expires=${EXPIRED}; Max-Age=0; SameSite=None; Secure; Partitioned`
    );
  }
}

export async function POST(req: NextRequest) {
  const requestCookieNames = req.cookies.getAll().map((c) => c.name);
  const httpsCapable =
    req.nextUrl.protocol === 'https:' ||
    req.headers.get('x-forwarded-proto') === 'https';

  let serverSignOutOk = false;
  const { supabaseUrl, supabaseAnonKey } = getPublicEnv();
  if (supabaseUrl && supabaseAnonKey) {
    try {
      const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
        cookies: {
          getAll() {
            return req.cookies.getAll();
          },
          setAll() {
            // Cookies are expired explicitly on the response below.
          },
        },
      });
      const { error } = await supabase.auth.signOut();
      serverSignOutOk = !error;
    } catch {
      serverSignOutOk = false;
    }
  }

  const res = NextResponse.json(
    { success: true, serverSignOut: serverSignOutOk },
    { headers: { 'Cache-Control': 'no-store' } }
  );

  const names = new Set<string>(OVERRIDE_COOKIE_NAMES);
  for (const name of requestCookieNames) {
    if (name.startsWith('sb-')) names.add(name);
  }
  for (const name of names) {
    appendExpiredCookie(res, name, httpsCapable);
  }

  return res;
}
