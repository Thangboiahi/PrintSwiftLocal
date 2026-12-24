import React from 'react';
import { RecipientTrackView } from '@/components/discovery/RecipientTrackView';

export const dynamic = 'force-dynamic';

export default async function TrackPage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string; token?: string }>;
}) {
  const sp = await searchParams;
  const shareToken = String(sp?.t || sp?.token || '').trim();
  return <RecipientTrackView shareToken={shareToken} />;
}
