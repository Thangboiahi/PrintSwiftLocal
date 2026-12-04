'use client';

/**
 * Pass 1: `/listing/[id]?action=print|restaurant|shop|visit|enquiry|pnd` opens the
 * UniversalActionModal once on mount (booking keeps the hero's own auto-open via
 * `?book=1` / `?action=booking`). The `action` / `view` params are stripped
 * afterwards so a reload or Back does not re-open it.
 */

import { useEffect, useRef } from 'react';
import { useUniversalAction } from '@/components/actions/UniversalActionProvider';
import type { UniversalActionTarget } from '@/lib/discovery/listing-actions';

export function ListingActionAutoOpen({ target }: { target: UniversalActionTarget }) {
  const { startAction } = useUniversalAction();
  const firedRef = useRef(false);

  useEffect(() => {
    if (firedRef.current) return;
    firedRef.current = true;
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('action');
      url.searchParams.delete('view');
      window.history.replaceState(window.history.state, '', url.toString());
    }
    startAction(target);
  }, [startAction, target]);

  return null;
}

export default ListingActionAutoOpen;
