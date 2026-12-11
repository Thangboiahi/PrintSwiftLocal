import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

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
      return redirect(`/listing/${enc(intent.listingId)}`);
    case 'table':
      return redirect(`/listing/${enc(intent.listingId)}?action=restaurant&table=${enc(intent.table)}`);
    case 'review':
      return redirect(
        `/listing/${enc(intent.listingId)}?tab=reviews&t=review${intent.receiptCode ? `&rc=${enc(intent.receiptCode)}` : ''}`
      );
    case 'print_drop':
      return redirect(`/listing/${enc(intent.listingId)}?action=print`);
    case 'promo':
      return redirect(`/pricing?promo=${enc(intent.code)}`);
    default:
      return <QPassLandingClient intent={intent} />;
  }
}
