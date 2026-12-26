import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { createServerSupabaseReadClient } from '@/lib/pick-n-drop/fare';
import { parseQPath } from '@/lib/scanner/parse-scan-payload';
import { QPassLandingClient } from '@/components/scanner/QPassLandingClient';

/**
 * /q/... — the short links printed inside every DD oodle QR (v40-S1).
 * Public storefront kinds redirect to the listing; pass kinds (booking, event,
 * visit, order, staff invite) open a small landing that the venue's staff phone
 * can verify from, while a guest who scans their own pass just sees it.
 */

export const metadata: Metadata = {
  title: 'DD oodle QR',
  robots: { index: false, follow: false },
};

type Search = Record<string, string | string[] | undefined>;

function toSearch(sp: Search): string {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === 'string') out.set(k, v);
    else if (Array.isArray(v) && v[0]) out.set(k, v[0]);
  }
  const s = out.toString();
  return s ? `?${s}` : '';
}

/**
 * `qr=1` (+ the listing's hub) lets the app adopt the hub silently, so a first-time
 * visitor scanning a table tent or signboard is not stopped by the hub popup.
 */
async function qrLandingParams(listingId: string): Promise<string> {
  try {
    const db = createServerSupabaseReadClient();
    const { data } = (await db?.from('listings').select('hub:service_hubs(slug)').eq('id', listingId).maybeSingle()) ?? {};
    const hub = (data as { hub?: { slug?: string } | null } | null | undefined)?.hub?.slug;
    return hub ? `qr=1&hub=${encodeURIComponent(hub)}` : 'qr=1';
  } catch {
    return 'qr=1';
  }
}

export default async function QRoutePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string[] }>;
  searchParams: Promise<Search>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const path = `/q/${(slug || []).map((s) => encodeURIComponent(decodeURIComponent(s))).join('/')}`;
  const intent = parseQPath(path, toSearch(sp));
  if (!intent) notFound();

  const enc = encodeURIComponent;
  switch (intent.kind) {
    case 'listing':
      return redirect(
        `/listing/${enc(intent.listingId)}?${intent.tab ? `t=${enc(intent.tab)}&` : ''}${await qrLandingParams(intent.listingId)}`
      );
    case 'stand':
      return redirect(`/stand/${enc(intent.slug)}?qr=1`);
    case 'civic':
      return redirect(
        `/explore?civic=${enc(intent.listingId)}&${await qrLandingParams(intent.listingId)}`
      );
    case 'table':
      return redirect(
        `/listing/${enc(intent.listingId)}?action=restaurant&table=${enc(intent.table)}&${await qrLandingParams(intent.listingId)}`
      );
    case 'review':
      return redirect(
        `/listing/${enc(intent.listingId)}?tab=reviews&t=review${intent.receiptCode ? `&rc=${enc(intent.receiptCode)}` : ''}&${await qrLandingParams(intent.listingId)}`
      );
    case 'receipt':
      return redirect(`/workspace/pos?listing=${enc(intent.listingId)}&receipt=${enc(intent.receiptCode)}`);
    case 'print_drop':
      return redirect(`/listing/${enc(intent.listingId)}?action=print&${await qrLandingParams(intent.listingId)}`);
    case 'promo':
      return redirect(`/pricing?promo=${enc(intent.code)}&qr=1`);
    default:
      return <QPassLandingClient intent={intent} />;
  }
}
