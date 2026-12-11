'use client';

import { useEffect, useState } from 'react';

import { supabase } from '@/lib/supabase/client';

/** v40-S1 scanner flags, OR'd server-side across base plan + add-ons + VIP overrides. */
export interface ScannerEntitlements {
  isLoading: boolean;
  counterQrPosters: boolean;
  inventorySkuScan: boolean;
  posBarcodeBilling: boolean;
  qrCheckinGate: boolean;
}

const LOCKED: ScannerEntitlements = {
  isLoading: false,
  counterQrPosters: false,
  inventorySkuScan: false,
  posBarcodeBilling: false,
  qrCheckinGate: false,
};

export function useScannerEntitlements(ownerId: string | null | undefined, listingId?: string | null, isSuperAdmin = false): ScannerEntitlements {
  const [state, setState] = useState<ScannerEntitlements>({ ...LOCKED, isLoading: true });

  useEffect(() => {
    let alive = true;
    if (isSuperAdmin) {
      setState({ isLoading: false, counterQrPosters: true, inventorySkuScan: true, posBarcodeBilling: true, qrCheckinGate: true });
      return;
    }
    if (!ownerId) {
      setState(LOCKED);
      return;
    }
    setState((s) => ({ ...s, isLoading: true }));
    void supabase
      .rpc('get_effective_entitlements', { p_user_id: ownerId, p_listing_id: listingId ?? null })
      .then(({ data, error }) => {
        if (!alive) return;
        if (error || !data) {
          setState(LOCKED);
          return;
        }
        const d = data as Record<string, unknown>;
        const f = (d.features && typeof d.features === 'object' ? d.features : {}) as Record<string, unknown>;
        const pick = (k: string) => d[k] === true || f[k] === true;
        setState({
          isLoading: false,
          counterQrPosters: pick('counter_qr_posters'),
          inventorySkuScan: pick('inventory_sku_scan'),
          posBarcodeBilling: pick('pos_barcode_billing'),
          qrCheckinGate: pick('qr_checkin_gate'),
        });
      });
    return () => {
      alive = false;
    };
  }, [ownerId, listingId, isSuperAdmin]);

  return state;
}
