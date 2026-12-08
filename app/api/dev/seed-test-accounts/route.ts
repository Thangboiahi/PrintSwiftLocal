import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getServerSessionContext } from '@/lib/auth-server';
import { isVerifiedSuperAdmin } from '@/lib/auth/super-admin';
import {
  classifySupabaseAdminKey,
  createSupabaseAdminClientForSeed,
  decodeJwtRole,
  normalizeEnvString,
  resolveSimPassword,
  runV40CompleteDemoSeed,
} from '@/lib/dev/demo-seed-engine';
import { extractSupabaseAccessToken } from '@/lib/pick-n-drop/fare';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
};

function hasValidSeedSecret(req: NextRequest): boolean {
  const configuredSecret = normalizeEnvString(process.env.SEED_SECRET);
  if (!configuredSecret) return false;
  const providedSecret = req.headers.get('x-seed-secret')?.trim();
  if (!providedSecret) return false;
  const expectedBuf = Buffer.from(configuredSecret, 'utf8');
  const providedBuf = Buffer.from(providedSecret, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

function isSameOriginCookieRequest(req: NextRequest): boolean {
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (!origin || !host) return true;
  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.host === host) return true;
    const configuredAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (configuredAppUrl) {
      const parsedApp = new URL(configuredAppUrl);
      if (parsedOrigin.host === parsedApp.host) return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function isAuthenticatedSuperAdmin(
  req: NextRequest,
  supabaseAdmin: ReturnType<typeof createSupabaseAdminClientForSeed>
): Promise<boolean> {
  let userId: string | null = null;
  let authEmail: string | null = null;
  let authSource: 'bearer' | 'cookie' = 'bearer';

  const token = extractSupabaseAccessToken(req);
  if (token) {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (!error && data?.user?.id) {
      userId = data.user.id;
      authEmail = data.user.email ?? null;
      authSource = 'bearer';
    }
  }

  if (!userId) {
    if (!isSameOriginCookieRequest(req)) return false;
    const sessionCtx = await getServerSessionContext();
    if (sessionCtx.profile?.id) {
      userId = String(sessionCtx.profile.id);
      authEmail = sessionCtx.profile.email ? String(sessionCtx.profile.email) : null;
      authSource = 'cookie';
    }
  }

  if (!userId) return false;
  if (authSource === 'cookie' && !isSameOriginCookieRequest(req)) return false;

  const { data: profile, error: profileErr } = await supabaseAdmin
    .from('profiles')
    .select('id, email, role, is_super_admin')
    .eq('id', userId)
    .maybeSingle();

  if (profileErr || !profile?.id) return false;

  const resolvedEmail = (profile.email ? String(profile.email) : null) || authEmail;
  return isVerifiedSuperAdmin(
    resolvedEmail,
    profile.role ? String(profile.role) : null,
    profile.is_super_admin === true
  );
}

/**
 * POST /api/dev/seed-test-accounts
 *
 * Idempotently provisions / resets all 21 `@sim.ddoodle.in` demo personas,
 * plan tiers, co-termed add-ons, listings, products, menus, booking resources,
 * bus seat matrix, real-estate polygon, bulletins, staff delegations, 5 fleet
 * drivers, and Lamka Hub Manager via `lib/dev/demo-seed-engine.ts`.
 *
 * Security Gate:
 *   Requires EITHER a valid `x-seed-secret` header matching `process.env.SEED_SECRET`
 *   (constant-time compare) OR an authenticated DB-verified `super_admin` session.
 */
export async function POST(req: NextRequest) {
  const supabaseUrl = normalizeEnvString(
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  );
  const serviceRoleKey = normalizeEnvString(
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY
  );

  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      {
        error:
          'Demo account reseeding requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the server.',
        missingServiceKey: true,
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const keyKind = classifySupabaseAdminKey(serviceRoleKey);
  if (keyKind === 'placeholder' || keyKind === 'sb_publishable' || keyKind === 'unknown') {
    return NextResponse.json(
      {
        error:
          'SUPABASE_SERVICE_ROLE_KEY is misconfigured on the server. Set it to your Supabase service_role JWT or sb_secret_ key.',
        keyKind,
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  if (keyKind === 'jwt') {
    const jwtRole = decodeJwtRole(serviceRoleKey);
    if (jwtRole && jwtRole !== 'service_role') {
      return NextResponse.json(
        {
          error: `SUPABASE_SERVICE_ROLE_KEY has JWT role "${jwtRole}" instead of "service_role".`,
          keyKind,
        },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }
  }

  const supabaseAdmin = createSupabaseAdminClientForSeed(supabaseUrl, serviceRoleKey);

  const validSecret = hasValidSeedSecret(req);
  const validSuperAdmin = validSecret
    ? false
    : await isAuthenticatedSuperAdmin(req, supabaseAdmin);

  if (!validSecret && !validSuperAdmin) {
    return NextResponse.json(
      {
        error:
          'Unauthorized. Provide a valid x-seed-secret header or sign in with a verified super_admin session.',
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const simPassword = resolveSimPassword();
    const result = await runV40CompleteDemoSeed(supabaseAdmin, { simPassword });

    return NextResponse.json(
      {
        ...result,
        provisioned: Object.values(result.personas).map((p) => ({
          email: p.email,
          role: p.role,
          userId: p.id,
        })),
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error('[seed-test-accounts] Error:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to provision demo accounts' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
