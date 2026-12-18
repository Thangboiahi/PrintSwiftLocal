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
        const lim = (d.limits && typeof d.limits === 'object' ? d.limits : {}) as Record<string, unknown>;
        const pick = (k: string) => d[k] === true || f[k] === true;
        const pickMod = (k: string) => {
          const mod = d[k];
          if (mod === true) return true;
          return Boolean(
            mod &&
              typeof mod === 'object' &&
              (mod as { enabled?: unknown }).enabled === true
          );
        };
        const hasQuota = (k: string) => {
          for (const src of [lim, d]) {
            if (k in src) {
              const v = src[k];
              if (v === null) return true;
              if (typeof v === 'number' && Number.isFinite(v) && (v > 0 || v < 0)) {
                return true;
              }
            }
          }
          return false;
        };

        const canUsePos =
          pick('can_use_pos') || pick('pos_counter') || pickMod('pos_counter');
        const hasShop =
          pick('shop_basket_checkout') ||
          pick('shop_catalogue') ||
          pick('can_sell_products') ||
          pickMod('shop_catalogue') ||
          hasQuota('max_marketplace_items') ||
          hasQuota('max_catalogue_items');
        const hasBookings =
          pick('can_accept_bookings') ||
          pick('booking_slots') ||
          pick('hotel_multi_room') ||
          pickMod('bookings') ||
          hasQuota('max_bookable_resources') ||
          hasQuota('max_booking_resources');
        const hasRestaurant =
          pick('restaurant_menu_ordering') ||
          pick('restaurant_table_booking') ||
          pickMod('restaurant_menu') ||
          hasQuota('max_menu_items');
        const hasPrint =
          pick('print_order') || pick('print_online_orders') || pickMod('print_order');
        const hasRealEstate = hasQuota('max_real_estate_listings');

        setState({
          isLoading: false,
          counterQrPosters: pick('counter_qr_posters'),
          inventorySkuScan: pick('inventory_sku_scan') || hasShop,
          posBarcodeBilling: pick('pos_barcode_billing') || canUsePos,
          qrCheckinGate:
            pick('qr_checkin_gate') ||
            hasBookings ||
            hasShop ||
            hasRestaurant ||
            hasPrint ||
            hasRealEstate,
        });
      });
    return () => {
      alive = false;
    };
  }, [ownerId, listingId, isSuperAdmin]);

  return state;
}
