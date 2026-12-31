import { timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getServerSessionContext } from '@/lib/auth-server';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';

function safeSecretMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

async function isAuthorizedArchiver(req: NextRequest): Promise<boolean> {
  // Fails closed: when CRON_SECRET is unset only an authenticated super_admin passes.
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  const authHeader = (req.headers.get('authorization') || '').trim();
  const bearerValue = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  if (cronSecret && bearerValue && safeSecretMatch(bearerValue, cronSecret)) {
    return true;
  }

  try {
    const supabaseAdmin = createServerSupabaseAdminClient();
    const token = extractSupabaseAccessToken(req);

    let userId: string | null = null;
    if (token) {
      const { data } = await supabaseAdmin.auth.getUser(token);
      if (data?.user?.id) userId = data.user.id;
    }

    if (!userId) {
      const ctx = await getServerSessionContext();
      if (ctx.profile?.id) userId = String(ctx.profile.id);
    }

    if (!userId) return false;

    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .maybeSingle();

    return String(profile?.role || '').trim().toLowerCase() === 'super_admin';
  } catch {
    return false;
  }
}

/**
 * POST /api/system/archive-legacy-routes
 * Daily auto-archiver for completed/past bus schedules and inactive legacy routes.
 * Authorized strictly via CRON_SECRET bearer token or verified Super-Admin session.
 */
export async function POST(req: NextRequest) {
  try {
    const authorized = await isAuthorizedArchiver(req);
    if (!authorized) {
      return NextResponse.json(
        { error: 'Unauthorized: Valid CRON_SECRET or Super-Admin session required.' },
        { status: 401 }
      );
    }

    const supabaseAdmin = createServerSupabaseAdminClient();
    const { data, error } = await supabaseAdmin.rpc(
      'archive_legacy_bus_schedules_and_routes',
      {
        p_vehicle_listing_id: null,
        p_inactive_route_days: 90,
      }
    );

    if (error) {
      return NextResponse.json(
        { error: error.message || 'Failed to archive legacy routes and schedules.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      result: data,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Unexpected error during legacy route archiving.',
      },
      { status: 500 }
    );
  }
}

// Vercel Cron invokes GET with `Authorization: Bearer ${CRON_SECRET}`
export async function GET(req: NextRequest) {
  return POST(req);
}
