import { redirect } from 'next/navigation';

interface ListingPrintRedirectPageProps {
  params: Promise<{ id: string }>;
}

/**
 * Compatibility route preserving deep links / SEO links to `/listing/[id]/print`.
 * The print order flow now lives in `UniversalActionHost` (in-map on `/explore`,
 * `UniversalActionModal` elsewhere), so this redirects to `/listing/[id]?action=print`,
 * which auto-opens the same flow. Zero 404s for old links.
 */
export default async function ListingPrintRedirectPage({
  params,
}: ListingPrintRedirectPageProps) {
  const { id } = await params;
  redirect(`/listing/${encodeURIComponent(id)}?action=print`);
}
