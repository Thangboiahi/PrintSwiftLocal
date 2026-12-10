'use client';

import { useEffect, useState } from 'react';
import {
  fetchNearbyEssentials,
  getCachedNearby,
  type NearbyEssentialsResult,
} from '@/lib/real-estate/nearby';

/** v40r: Batched + memoized nearby essentials for a real-estate listing. */
export function useNearbyEssentials(
  listingId: string | null | undefined,
  enabled = true
): NearbyEssentialsResult | null {
  const [state, setState] = useState<{ id: string | null; data: NearbyEssentialsResult | null }>(
    () => ({ id: listingId ?? null, data: listingId ? getCachedNearby(listingId) : null })
  );

  useEffect(() => {
    if (!enabled || !listingId) return;
    let cancelled = false;
    fetchNearbyEssentials(listingId)
      .then((data) => {
        if (!cancelled) setState({ id: listingId, data });
      })
      .catch(() => {
        // Nearby essentials are an enhancement; ignore failures.
      });
    return () => {
      cancelled = true;
    };
  }, [listingId, enabled]);

  if (!listingId || state.id !== listingId) {
    return listingId ? getCachedNearby(listingId) : null;
  }
  return state.data;
}
