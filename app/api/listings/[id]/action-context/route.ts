import { NextRequest, NextResponse } from 'next/server';
import {
  loadListingActionContext,
  type ListingActionContextKind,
} from '@/lib/actions/load-listing-action-context';

export const dynamic = 'force-dynamic';

const VALID_KINDS = new Set<ListingActionContextKind>([
  'print',
  'restaurant',
  'shop',
  'visit',
]);

/**
 * GET /api/listings/:id/action-context?kind=print|restaurant|shop|visit
 *
 * Read-only (anon/RLS + viewer session) context for the `UniversalActionHost`
 * embedded bodies. Same data the `/listing/[id]` Server Component renders.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const kind = (req.nextUrl.searchParams.get('kind') || '').trim().toLowerCase();
  if (!VALID_KINDS.has(kind as ListingActionContextKind)) {
    return NextResponse.json({ error: 'Invalid action kind' }, { status: 400 });
  }

  try {
    const context = await loadListingActionContext(
      id,
      kind as ListingActionContextKind
    );
    if (!context) {
      return NextResponse.json(
        { error: 'This listing is not available for this action.' },
        { status: 404 }
      );
    }
    return NextResponse.json(context, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch {
    return NextResponse.json(
      { error: 'Could not load this listing right now.' },
      { status: 500 }
    );
  }
}
