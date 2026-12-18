import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { getPublicEnv } from '@/lib/env';
import { syncEnvSuperAdminRole } from '@/lib/auth/super-admin-env';

export const dynamic = 'force-dynamic';

function isSameOriginCookieRequest(req: NextRequest): boolean {
  const originHeader = req.headers.get('origin');
  if (!originHeader) return true;
  const expectedHost = (
    req.headers.get('x-forwarded-host') ||
    req.headers.get('host') ||
    ''
  )
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!expectedHost) return true;
  try {
    const parsedOrigin = new URL(originHeader);
    return parsedOrigin.host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

function extractBearerToken(req: NextRequest): string | null {
  const authHeader = req.headers.get('authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

/**
 * POST /api/auth/sync-superadmin
 *
 * Authenticates the caller via server Supabase client (`supabase.auth.getUser()`),
 * invokes `syncEnvSuperAdminRole(user)`, and returns `{ ok: true, promoted: boolean }`.
 * Never reveals the allowlist or env var contents to clients.
 */
export async function POST(req: NextRequest) {
  try {
    const bearerToken = extractBearerToken(req);
    if (!bearerToken && !isSameOriginCookieRequest(req)) {
      return NextResponse.json(
        { ok: false, error: 'Cross-origin request rejected.' },
        { status: 403 }
      );
    }

    const { supabaseUrl, supabaseAnonKey } = getPublicEnv();
    const resolvedUrl = supabaseUrl || process.env.SUPABASE_URL?.trim() || '';
    const resolvedAnonKey =
      supabaseAnonKey || process.env.SUPABASE_ANON_KEY?.trim() || '';

    if (!resolvedUrl || !resolvedAnonKey) {
      return NextResponse.json({ ok: true, promoted: false });
    }

    let authedUser: {
      id: string;
      email?: string | null;
      email_confirmed_at?: string | null;
    } | null = null;

    // 1. Primary path: @supabase/ssr server client reading request cookies
    const ssrSupabase = createServerClient(resolvedUrl, resolvedAnonKey, {
      cookies: {
        getAll() {
          return req.cookies.getAll();
        },
        setAll() {
          // Read-only verification endpoint; no cookie mutation needed
        },
      },
    });

    const { data: cookieUserData } = await ssrSupabase.auth.getUser();
    if (cookieUserData?.user?.id) {
      authedUser = cookieUserData.user;
    }

    // 2. Fallback path: explicit Authorization Bearer token
    if (!authedUser && bearerToken) {
      const tokenClient = createClient(resolvedUrl, resolvedAnonKey, {
        global: {
          headers: {
            Authorization: `Bearer ${bearerToken}`,
          },
        },
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      });
      const { data: tokenUserData } = await tokenClient.auth.getUser(bearerToken);
      if (tokenUserData?.user?.id) {
        authedUser = tokenUserData.user;
      }
    }

    if (!authedUser?.id) {
      return NextResponse.json(
        { ok: false, promoted: false },
        { status: 401 }
      );
    }

    const promoted = await syncEnvSuperAdminRole(authedUser);
    return NextResponse.json({ ok: true, promoted });
  } catch {
    return NextResponse.json({ ok: true, promoted: false });
  }
}
