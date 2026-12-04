import { redirect } from 'next/navigation';

interface ListingBookRedirectPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    checkIn?: string;
    checkOut?: string;
    resourceId?: string;
    scheduleId?: string;
  }>;
}

/**
 * Compatibility route preserving deep links to `/listing/[id]/book`.
 * Redirects to `/listing/[id]?book=1` (forwarding any date/resource/schedule params)
 * so the unified booking modal opens automatically without 404ing shared links.
 */
export default async function ListingBookRedirectPage({
  params,
  searchParams,
}: ListingBookRedirectPageProps) {
  const { id } = await params;
  const resolvedSearch = await searchParams;

  const qs = new URLSearchParams({ book: '1' });
  if (resolvedSearch?.checkIn && resolvedSearch.checkIn.trim()) {
    qs.set('checkIn', resolvedSearch.checkIn.trim());
  }
  if (resolvedSearch?.checkOut && resolvedSearch.checkOut.trim()) {
    qs.set('checkOut', resolvedSearch.checkOut.trim());
  }
  if (resolvedSearch?.resourceId && resolvedSearch.resourceId.trim()) {
    qs.set('resourceId', resolvedSearch.resourceId.trim());
  }
  if (resolvedSearch?.scheduleId && resolvedSearch.scheduleId.trim()) {
    qs.set('scheduleId', resolvedSearch.scheduleId.trim());
  }

  redirect(`/listing/${encodeURIComponent(id)}?${qs.toString()}`);
}
