import { NextRequest, NextResponse } from 'next/server';
import { getServerSessionContext } from '@/lib/auth-server';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const supabaseAdmin = createServerSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json(
        { error: 'Supabase admin client is not configured.' },
        { status: 503 }
      );
    }

    let userId: string | null = null;
    const token = extractSupabaseAccessToken(req);
    if (token) {
      const { data, error } = await supabaseAdmin.auth.getUser(token);
      if (!error && data?.user?.id) {
        userId = data.user.id;
      }
    }
    if (!userId) {
      const sessionCtx = await getServerSessionContext();
      if (sessionCtx.profile?.id) {
        userId = String(sessionCtx.profile.id);
      }
    }

    if (!userId) {
      return NextResponse.json(
        { error: 'Authentication required.' },
        { status: 401 }
      );
    }

    const body = (await req.json().catch(() => null)) as {
      storagePaths?: unknown;
      paths?: unknown;
    } | null;

    const candidateList = Array.isArray(body?.storagePaths)
      ? body.storagePaths
      : Array.isArray(body?.paths)
        ? body.paths
        : [];

    const rawPaths = Array.from(
      new Set(
        candidateList
          .filter((p): p is string => typeof p === 'string')
          .map((p) => p.trim().replace(/^\/+/, ''))
          .filter((p) => p.length > 0 && !p.includes('..'))
      )
    ).slice(0, 50);

    if (rawPaths.length === 0) {
      return NextResponse.json({ ok: true, deletedCount: 0 });
    }

    // Verify ownership (uploaded_by = userId AND status in pending states)
    const { data: ownedAssets, error: queryErr } = await supabaseAdmin
      .from('media_assets')
      .select('id, bucket_id, storage_path')
      .eq('uploaded_by', userId)
      .in('status', ['pending_attach', 'pending_verification'])
      .in('storage_path', rawPaths);

    if (queryErr) {
      return NextResponse.json(
        { error: queryErr.message || 'Failed to verify temporary media assets.' },
        { status: 400 }
      );
    }

    const rows = Array.isArray(ownedAssets)
      ? (ownedAssets as Array<{
          id: string;
          bucket_id: string | null;
          storage_path: string;
        }>)
      : [];

    if (rows.length === 0) {
      return NextResponse.json({ ok: true, deletedCount: 0 });
    }

    const ALLOWED_BUCKETS = new Set([
      'media',
      'kyc-documents',
      'payment-proofs',
      'print-documents',
      'delivery-pods',
      'avatars',
    ]);

    const byBucket = new Map<string, Array<{ id: string; storage_path: string }>>();
    for (const row of rows) {
      const bucket = (row.bucket_id || 'media').trim() || 'media';
      if (!ALLOWED_BUCKETS.has(bucket)) continue;
      if (!byBucket.has(bucket)) byBucket.set(bucket, []);
      byBucket.get(bucket)!.push({ id: row.id, storage_path: row.storage_path });
    }

    let deletedCount = 0;
    const deletedRowIds: string[] = [];
    for (const [bucket, entries] of byBucket.entries()) {
      const paths = entries.map((e) => e.storage_path);
      const { error: rmErr } = await supabaseAdmin.storage
        .from(bucket)
        .remove(paths);
      if (!rmErr) {
        deletedCount += paths.length;
        for (const e of entries) deletedRowIds.push(e.id);
      }
    }

    if (deletedRowIds.length > 0) {
      await supabaseAdmin
        .from('media_assets')
        .delete()
        .in('id', deletedRowIds);
    }

    return NextResponse.json({
      ok: true,
      deletedCount,
    });
  } catch (err) {
    console.error('[POST /api/media/discard-temp] Unexpected error:', err);
    return NextResponse.json(
      { error: 'Unexpected error while discarding temporary media.' },
      { status: 500 }
    );
  }
}
