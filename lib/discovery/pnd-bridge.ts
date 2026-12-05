/**
 * Deep-link builder for 1-tap Pick N Drop Ride handoff from confirmed bookings,
 * boarding passes, and active passes in /activity.
 * Matches the exact URL query parameters hydrated by DiscoveryWorkspace.tsx.
 */
export interface PickNDropRideBridgeParams {
  dropoffListingId?: string | null;
  dropoffLat?: number | null;
  dropoffLng?: number | null;
  dropoffLabel?: string | null;
  notes?: string | null;
}

export function buildPickNDropRideHref(
  params: PickNDropRideBridgeParams
): string {
  const qs = new URLSearchParams();
  qs.set('mode', 'pick_n_drop');
  qs.set('serviceType', 'ride');

  if (params.dropoffListingId && params.dropoffListingId.trim()) {
    qs.set('dropoffListingId', params.dropoffListingId.trim());
  }
  if (
    typeof params.dropoffLat === 'number' &&
    typeof params.dropoffLng === 'number' &&
    Number.isFinite(params.dropoffLat) &&
    Number.isFinite(params.dropoffLng)
  ) {
    qs.set('dropoffLat', params.dropoffLat.toFixed(6));
    qs.set('dropoffLng', params.dropoffLng.toFixed(6));
  }
  if (params.dropoffLabel && params.dropoffLabel.trim()) {
    qs.set('dropoffLabel', params.dropoffLabel.trim().slice(0, 120));
  }
  if (params.notes && params.notes.trim()) {
    qs.set('notes', params.notes.trim().slice(0, 160));
  }

  return `/explore?${qs.toString()}`;
}
