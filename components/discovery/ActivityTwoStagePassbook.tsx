'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { InlineQrCode } from '@/components/ui/InlineQrCode';
import Link from 'next/link';
import {
  ArrowUpRight,
  CalendarDays,
  Car,
  CheckCircle2,
  Clock,
  KeyRound,
  QrCode,
  Loader2,
  Printer,
  RotateCcw,
  ShoppingBag,
  Sparkles,
  Star,
  Truck,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type { ResourceBooking } from '@/lib/bookings/types';
import type {
  RestaurantOrder,
  RestaurantTableReservation,
  ShopOrder,
} from '@/lib/commerce/types';
import type { HydratedPrintOrderRow } from '@/components/print-orders/ActivityPrintOrdersSection';
import type { PrintQuoteSnapshot } from '@/lib/print-orders/types';
import type { DeliveryOrderRecord } from '@/lib/pick-n-drop/types';
import type { VehicleBookingRecord } from '@/lib/payments/types';
import { formatBookingInr, formatIstDateTime } from '@/lib/bookings/client-helpers';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { toast } from '@/components/ui/ToastProvider';
import { writePersistedCart } from '@/lib/commerce/cart-store';

export interface PassbookShopOrder extends ShopOrder {
  listingTitle: string;
  listingLocality: string;
}

export interface PassbookRestaurantOrder extends RestaurantOrder {
  listingTitle: string;
  listingLocality: string;
}

export interface PassbookTableReservation extends RestaurantTableReservation {
  listingTitle: string;
  listingLocality: string;
}

export interface PassbookResourceBooking extends ResourceBooking {
  listingTitle: string;
  listingLocality: string;
  resourceName: string;
  resourceVertical: 'booking_venue' | 'hotel_stay';
}

export interface PassbookVehicleBooking extends VehicleBookingRecord {
  vehicleTitle: string;
  standLocality: string;
}

export interface ActivityTwoStagePassbookProps {
  userId: string | null;
  deliveryOrders: DeliveryOrderRecord[];
  deliverySecretsByOrderId: Record<string, { pickup_otp?: string | null; dropoff_otp?: string | null }>;
  shopOrders: PassbookShopOrder[];
  restaurantOrders: PassbookRestaurantOrder[];
  printOrders: HydratedPrintOrderRow[];
  resourceBookings: PassbookResourceBooking[];
  vehicleBookings: PassbookVehicleBooking[];
  tableReservations: PassbookTableReservation[];
  onOpenDeliveryTracker: (orderId: string) => void;
  onPayDeliveryOrder: (order: DeliveryOrderRecord) => void;
  onPayVehicleBooking: (booking: PassbookVehicleBooking) => void;
  onPayResourceBooking: (booking: PassbookResourceBooking) => void;
  onPayShopOrder: (order: PassbookShopOrder) => void;
  onPayFoodOrder: (order: PassbookRestaurantOrder) => void;
}

type PassbookVertical =
  | 'pick_n_drop'
  | 'shop'
  | 'food'
  | 'print'
  | 'booking'
  | 'vehicle';

interface PassbookItem {
  key: string;
  id: string;
  vertical: PassbookVertical;
  code: string;
  title: string;
  subtitle: string;
  statusLabel: string;
  isActive: boolean;
  isCompleted: boolean;
  amountInr: number;
  createdAt: string;
  otpLabel?: string | null;
  otpCode?: string | null;
  /** v40-S1: relative /q path the desk scanner verifies (pass QR). */
  passQrPath?: string | null;
  primaryActionLabel?: string | null;
  primaryActionHref?: string | null;
  onPrimaryAction?: () => void;
  reorderHref?: string | null;
  reorderLabel?: string | null;
  onReorder?: () => void;
  ratingTargetType: 'listing' | 'pnd' | 'vehicle';
  ratingTargetId: string;
}

const PND_QUICK_TAGS = ['Fast', 'Polite', 'Safe Packaging'] as const;
const DISMISSED_PROMPTS_STORAGE_KEY = 'dd_i4_dismissed_rating_prompts_v1';

const ACTIVE_PND_STATUSES = new Set([
  'awaiting_payment',
  'payment_submitted',
  'escrow_held',
  'driver_assigned',
  'picked_up',
  'in_transit',
  'delivered_pending_confirm',
  'return_in_transit',
]);

const COMPLETED_PND_STATUSES = new Set([
  'delivered_confirmed',
  'completed',
]);

const VERTICAL_META: Record<
  PassbookVertical,
  { label: string; icon: React.ElementType; tone: string }
> = {
  pick_n_drop: {
    label: 'Pick N Drop',
    icon: Truck,
    tone: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  shop: {
    label: 'Shop',
    icon: ShoppingBag,
    tone: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
  },
  food: {
    label: 'Food',
    icon: UtensilsCrossed,
    tone: 'border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-300',
  },
  print: {
    label: 'Print',
    icon: Printer,
    tone: 'border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300',
  },
  booking: {
    label: 'Booking',
    icon: CalendarDays,
    tone: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  vehicle: {
    label: 'Vehicle',
    icon: Car,
    tone: 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  },
};

function readDismissedKeys(): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(DISMISSED_PROMPTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, boolean>)
      : {};
  } catch {
    return {};
  }
}

export function ActivityTwoStagePassbook({
  userId,
  deliveryOrders,
  deliverySecretsByOrderId,
  shopOrders,
  restaurantOrders,
  printOrders,
  resourceBookings,
  vehicleBookings,
  tableReservations,
  onOpenDeliveryTracker,
  onPayDeliveryOrder,
  onPayVehicleBooking,
  onPayResourceBooking,
  onPayShopOrder,
  onPayFoodOrder,
}: ActivityTwoStagePassbookProps) {
  const [stage, setStage] = useState<'active' | 'past'>('active');
  const [pastVerticalFilter, setPastVerticalFilter] = useState<
    'all' | PassbookVertical
  >('all');

  // Already-rated lookup maps
  const [ratedListingIds, setRatedListingIds] = useState<Record<string, number>>({});
  const [ratedPndOrderIds, setRatedPndOrderIds] = useState<Record<string, number>>({});
  const [ratedVehicleListingIds, setRatedVehicleListingIds] = useState<Record<string, number>>({});
  const [dismissedKeys, setDismissedKeys] = useState<Record<string, boolean>>(() =>
    readDismissedKeys()
  );

  // Per-item interactive rating draft state
  const [draftStars, setDraftStars] = useState<Record<string, number>>({});
  const [draftTags, setDraftTags] = useState<Record<string, string[]>>({});
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);
  const [ratingNotice, setRatingNotice] = useState<string | null>(null);

  const loadExistingRatings = useCallback(async () => {
    if (!userId || !isSupabaseConfigured()) return;
    try {
      const [revRes, pndRes, vehRes] = await Promise.all([
        Promise.resolve(
          supabase
            .from('reviews')
            .select('listing_id, rating')
            .eq('user_id', userId)
            .limit(200)
        ).catch(() => ({ data: null })),
        Promise.resolve(
          supabase
            .from('pnd_driver_ratings')
            .select('delivery_order_id, rating')
            .eq('customer_id', userId)
            .limit(200)
        ).catch(() => ({ data: null })),
        Promise.resolve(
          supabase
            .from('vehicle_reviews')
            .select('vehicle_listing_id, rating')
            .eq('user_id', userId)
            .limit(200)
        ).catch(() => ({ data: null })),
      ]);

      if (Array.isArray(revRes.data)) {
        const map: Record<string, number> = {};
        for (const r of revRes.data as Array<{ listing_id?: string; rating?: number }>) {
          if (r.listing_id) map[r.listing_id] = Number(r.rating || 5);
        }
        setRatedListingIds(map);
      }
      if (Array.isArray(pndRes.data)) {
        const map: Record<string, number> = {};
        for (const r of pndRes.data as Array<{
          delivery_order_id?: string;
          rating?: number;
        }>) {
          if (r.delivery_order_id) map[r.delivery_order_id] = Number(r.rating || 5);
        }
        setRatedPndOrderIds(map);
      }
      if (Array.isArray(vehRes.data)) {
        const map: Record<string, number> = {};
        for (const r of vehRes.data as Array<{
          vehicle_listing_id?: string;
          rating?: number;
        }>) {
          if (r.vehicle_listing_id) {
            map[r.vehicle_listing_id] = Number(r.rating || 5);
          }
        }
        setRatedVehicleListingIds(map);
      }
    } catch {
      // non-blocking
    }
  }, [userId]);

  useEffect(() => {
    void loadExistingRatings();
  }, [loadExistingRatings]);

  const items = useMemo<PassbookItem[]>(() => {
    const out: PassbookItem[] = [];

    // 1. Pick N Drop Deliveries
    for (const o of deliveryOrders) {
      const st = String(o.status || '').toLowerCase();
      const isActive = ACTIVE_PND_STATUSES.has(st);
      const isCompleted = COMPLETED_PND_STATUSES.has(st);
      const sec = deliverySecretsByOrderId[o.id];
      const otpCode =
        st === 'driver_assigned'
          ? sec?.pickup_otp || null
          : st === 'in_transit' || st === 'picked_up' || st === 'delivered_pending_confirm'
            ? sec?.dropoff_otp || null
            : null;
      out.push({
        key: `pnd:${o.id}`,
        id: o.id,
        vertical: 'pick_n_drop',
        code: o.order_code || o.id.slice(0, 8).toUpperCase(),
        title: `${o.pickup_address} → ${o.dropoff_address}`,
        subtitle: formatIstDateTime(o.created_at),
        statusLabel: st.replace(/_/g, ' '),
        isActive,
        isCompleted,
        amountInr: Number(o.quoted_fare_inr || 0),
        createdAt: o.created_at,
        otpLabel: st === 'driver_assigned' ? 'Pickup OTP' : 'Dropoff OTP',
        otpCode,
        primaryActionLabel:
          st === 'awaiting_payment' ? 'Pay Now' : isActive ? 'Track Live' : null,
        onPrimaryAction:
          st === 'awaiting_payment'
            ? () => onPayDeliveryOrder(o)
            : isActive
              ? () => onOpenDeliveryTracker(o.id)
              : undefined,
        reorderHref: '/explore?mode=pick_n_drop',
        reorderLabel: 'Book Delivery Again',
        ratingTargetType: 'pnd',
        ratingTargetId: o.id,
      });
    }

    const readOrderItemLines = (order: unknown): Array<Record<string, unknown>> => {
      if (!order || typeof order !== 'object') return [];
      const rec = order as Record<string, unknown>;
      const raw =
        rec.items_snapshot ?? rec.items ?? rec.order_items ?? rec.line_items ?? [];
      if (Array.isArray(raw)) {
        return raw.filter(
          (entry): entry is Record<string, unknown> =>
            Boolean(entry && typeof entry === 'object')
        );
      }
      if (typeof raw === 'string' && raw.trim()) {
        try {
          const parsed = JSON.parse(raw);
          return Array.isArray(parsed)
            ? parsed.filter(
                (entry): entry is Record<string, unknown> =>
                  Boolean(entry && typeof entry === 'object')
              )
            : [];
        } catch {
          return [];
        }
      }
      return [];
    };

    // 2. Shop Orders
    for (const o of shopOrders) {
      const rawOrder = o as unknown as Record<string, unknown>;
      const st = String(o.order_status || rawOrder.status || '').toLowerCase();
      const isActive = st !== 'completed' && st !== 'cancelled';
      const isCompleted = st === 'completed';
      const needsPay =
        isActive &&
        o.payment_rail === 'platform_escrow' &&
        (o.payment_status === 'unpaid' || o.payment_status === 'pending_manual_review');
      const itemLines = readOrderItemLines(o);
      const listingBaseHref = `/listing/${encodeURIComponent(o.listing_id)}`;
      out.push({
        key: `shop:${o.id}`,
        id: o.id,
        vertical: 'shop',
        code: o.order_code || o.id.slice(0, 8).toUpperCase(),
        title: o.listingTitle,
        subtitle: `${o.listingLocality || 'Local Shop'} · ${formatIstDateTime(o.created_at)}`,
        statusLabel: st.replace(/_/g, ' '),
        isActive,
        isCompleted,
        amountInr: Number(o.total_amount_inr || 0),
        createdAt: o.created_at,
        otpLabel: 'Pickup OTP',
        otpCode: isActive ? o.pickup_otp_display_for_customer || null : null,
        passQrPath: isActive && o.pickup_otp_display_for_customer ? `/q/o/${encodeURIComponent(o.id)}?o=${encodeURIComponent(o.pickup_otp_display_for_customer)}` : null,
        primaryActionLabel: needsPay ? 'Pay / Upload UTR' : 'View Shop',
        primaryActionHref: needsPay ? null : listingBaseHref,
        onPrimaryAction: needsPay ? () => onPayShopOrder(o) : undefined,
        reorderHref:
          itemLines.length > 0 ? `${listingBaseHref}?reorder=1` : listingBaseHref,
        reorderLabel: 'Reorder',
        onReorder: () => {
          if (itemLines.length > 0) {
            const shopItems: Record<string, number> = {};
            for (const it of itemLines) {
              const pid = String(it.product_id || it.id || '').trim();
              const qty = Number(it.qty ?? it.quantity ?? 0);
              if (pid && qty > 0) {
                shopItems[pid] = qty;
              }
            }
            if (Object.keys(shopItems).length > 0) {
              writePersistedCart(userId, {
                kind: 'shop',
                listingId: o.listing_id,
                listingTitle: o.listingTitle,
                shopItems,
                restaurantLines: [],
                note: '',
              });
            }
          }
          toast.success(`Opening ${o.listingTitle || 'store'} to reorder in 1-tap!`);
        },
        ratingTargetType: 'listing',
        ratingTargetId: o.listing_id,
      });
    }

    // 3. Food / Restaurant Orders
    for (const o of restaurantOrders) {
      const rawOrder = o as unknown as Record<string, unknown>;
      const st = String(o.kitchen_status || rawOrder.status || '').toLowerCase();
      const isActive =
        st !== 'completed' && st !== 'cancelled' && st !== 'rejected';
      const isCompleted = st === 'completed';
      const needsPay =
        isActive &&
        o.payment_rail === 'platform_escrow' &&
        (o.payment_status === 'unpaid' || o.payment_status === 'pending_manual_review');
      const itemLines = readOrderItemLines(o);
      const listingBaseHref = `/listing/${encodeURIComponent(o.listing_id)}`;
      out.push({
        key: `food:${o.id}`,
        id: o.id,
        vertical: 'food',
        code: o.order_code || o.id.slice(0, 8).toUpperCase(),
        title: o.listingTitle,
        subtitle: `${o.listingLocality || 'Kitchen'} · ${formatIstDateTime(o.created_at)}`,
        statusLabel: st.replace(/_/g, ' '),
        isActive,
        isCompleted,
        amountInr: Number(o.total_amount_inr || 0),
        createdAt: o.created_at,
        otpLabel: 'Pickup OTP',
        otpCode: isActive ? o.pickup_otp_display_for_customer || null : null,
        passQrPath: isActive && o.pickup_otp_display_for_customer ? `/q/o/${encodeURIComponent(o.id)}?o=${encodeURIComponent(o.pickup_otp_display_for_customer)}` : null,
        primaryActionLabel: needsPay ? 'Pay / Upload UTR' : 'View Menu',
        primaryActionHref: needsPay ? null : listingBaseHref,
        onPrimaryAction: needsPay ? () => onPayFoodOrder(o) : undefined,
        reorderHref:
          itemLines.length > 0 ? `${listingBaseHref}?reorder=1` : listingBaseHref,
        reorderLabel: 'Reorder',
        onReorder: () => {
          if (itemLines.length > 0) {
            const restaurantLines = itemLines
              .map((it, idx) => {
                const menuItemId = String(
                  it.menu_item_id || it.product_id || it.id || ''
                ).trim();
                const variantKey =
                  typeof it.variant_key === 'string' && it.variant_key.trim()
                    ? it.variant_key
                    : null;
                return {
                  lineKey: `${menuItemId || idx}:${variantKey || 'base'}`,
                  menuItemId,
                  variantKey,
                  variantLabel:
                    typeof it.variant_label === 'string' ? it.variant_label : null,
                  addonKeys: Array.isArray(it.addon_keys)
                    ? (it.addon_keys as string[])
                    : [],
                  addonLabels: Array.isArray(it.addon_labels)
                    ? (it.addon_labels as string[])
                    : [],
                  unitPriceInr: Number(it.unit_price_inr ?? it.price_inr ?? 0),
                  qty: Number(it.qty ?? it.quantity ?? 1),
                };
              })
              .filter((line) => line.menuItemId && line.qty > 0);
            if (restaurantLines.length > 0) {
              writePersistedCart(userId, {
                kind: 'restaurant',
                listingId: o.listing_id,
                listingTitle: o.listingTitle,
                shopItems: {},
                restaurantLines,
                note: '',
              });
            }
          }
          toast.success(`Opening ${o.listingTitle || 'kitchen'} to reorder in 1-tap!`);
        },
        ratingTargetType: 'listing',
        ratingTargetId: o.listing_id,
      });
    }

    // 4. Print Orders
    for (const o of printOrders) {
      const st = String(o.fulfillment_status || '').toLowerCase();
      const isActive =
        st !== 'draft' &&
        st !== 'collected' &&
        st !== 'completed' &&
        st !== 'cancelled';
      const isCompleted = st === 'collected' || st === 'completed';

      let explorePndHref: string | null = null;
      if (
        st === 'ready_for_pickup' &&
        !o.linked_delivery_order_id &&
        typeof o.listingLat === 'number' &&
        Number.isFinite(o.listingLat) &&
        typeof o.listingLng === 'number' &&
        Number.isFinite(o.listingLng)
      ) {
        const params = new URLSearchParams();
        params.set('mode', 'pick_n_drop');
        params.set('serviceType', 'parcel');
        params.set('pickupLat', String(o.listingLat));
        params.set('pickupLng', String(o.listingLng));
        params.set(
          'pickupLabel',
          o.listingLocality
            ? `${o.listingTitle || 'Print Studio'} (${o.listingLocality})`
            : o.listingTitle || 'Print Studio'
        );
        const printSnapshot = (o.quote_snapshot || {}) as Partial<PrintQuoteSnapshot>;
        const savedPnd = printSnapshot.pnd_delivery_preview;
        if (
          savedPnd &&
          typeof savedPnd.dropoff_lat === 'number' &&
          Number.isFinite(savedPnd.dropoff_lat) &&
          typeof savedPnd.dropoff_lng === 'number' &&
          Number.isFinite(savedPnd.dropoff_lng)
        ) {
          params.set('dropoffLat', String(savedPnd.dropoff_lat));
          params.set('dropoffLng', String(savedPnd.dropoff_lng));
          if (savedPnd.dropoff_label) {
            params.set('dropoffLabel', savedPnd.dropoff_label);
          }
        }
        const orderCode = o.order_code || o.id.slice(0, 8).toUpperCase();
        params.set(
          'notes',
          savedPnd?.landmark
            ? `Print Order ${orderCode} · Dropoff landmark: ${savedPnd.landmark}`
            : `Print Order ${orderCode}`
        );
        explorePndHref = `/explore?${params.toString()}`;
      }

      out.push({
        key: `print:${o.id}`,
        id: o.id,
        vertical: 'print',
        code: o.order_code || o.id.slice(0, 8).toUpperCase(),
        title: o.listingTitle || 'Print Studio',
        subtitle: `${o.listingLocality || 'Print & Digital'} · ${formatIstDateTime(o.created_at)}`,
        statusLabel: st.replace(/_/g, ' '),
        isActive,
        isCompleted,
        amountInr: Number(o.quoted_amount_inr || 0),
        createdAt: o.created_at,
        otpLabel: 'Collection Code',
        otpCode: isActive ? o.collection_otp_display_for_customer || null : null,
        passQrPath: isActive && o.collection_otp_display_for_customer ? `/q/o/${encodeURIComponent(o.id)}?o=${encodeURIComponent(o.collection_otp_display_for_customer)}` : null,
        primaryActionLabel: explorePndHref
          ? 'Deliver via Pick N Drop'
          : 'Open Print Studio',
        primaryActionHref:
          explorePndHref ||
          (o.listing_id ? `/listing/${encodeURIComponent(o.listing_id)}` : '/print'),
        reorderHref: o.listing_id
          ? `/listing/${encodeURIComponent(o.listing_id)}`
          : '/print',
        reorderLabel: 'Order Print Again',
        ratingTargetType: 'listing',
        ratingTargetId: o.listing_id || '',
      });
    }

    // 5. Resource / Stay / Venue Bookings
    for (const b of resourceBookings) {
      const st = String(b.booking_status || '').toLowerCase();
      const isActive =
        st !== 'completed' &&
        st !== 'cancelled' &&
        st !== 'no_show' &&
        st !== 'blocked';
      const isCompleted = st === 'completed' || st === 'checked_in';
      const needsPay =
        isActive &&
        (st === 'pending_payment' || b.payment_status === 'pending_manual_review');
      out.push({
        key: `booking:${b.id}`,
        id: b.id,
        vertical: 'booking',
        code: b.booking_code || b.id.slice(0, 8).toUpperCase(),
        title: `${b.listingTitle} · ${b.resourceName}`,
        subtitle: `${b.listingLocality || 'Local Venue'} · ${formatIstDateTime(b.created_at)}`,
        statusLabel: st.replace(/_/g, ' '),
        isActive,
        isCompleted,
        amountInr: Number(b.total_amount_inr || 0),
        createdAt: b.created_at,
        otpLabel: 'Booking Pass',
        otpCode: isActive
          ? b.checkin_otp_display_for_customer || b.checkin_otp || null
          : null,
        passQrPath:
          isActive && b.booking_code
            ? `/q/b/${encodeURIComponent(b.booking_code)}${
                b.checkin_otp_display_for_customer || b.checkin_otp
                  ? `?o=${encodeURIComponent(String(b.checkin_otp_display_for_customer || b.checkin_otp))}`
                  : ''
              }`
            : null,
        primaryActionLabel: needsPay ? 'Pay Advance' : 'View Listing',
        primaryActionHref: needsPay
          ? null
          : `/listing/${encodeURIComponent(b.listing_id)}`,
        onPrimaryAction: needsPay ? () => onPayResourceBooking(b) : undefined,
        reorderHref: `/listing/${encodeURIComponent(b.listing_id)}?book=1`,
        reorderLabel: 'Book Again',
        ratingTargetType: 'listing',
        ratingTargetId: b.listing_id,
      });
    }

    // 6. Table Reservations
    for (const tr of tableReservations) {
      const st = String(tr.status || '').toLowerCase();
      const isActive = st === 'requested' || st === 'confirmed' || st === 'pending';
      const isCompleted = st === 'completed' || st === 'seated';
      out.push({
        key: `table:${tr.id}`,
        id: tr.id,
        vertical: 'booking',
        code: tr.reservation_code || `TBL-${tr.id.slice(0, 6).toUpperCase()}`,
        title: `${tr.listingTitle} (${tr.party_size} guests)`,
        subtitle: `${tr.listingLocality || 'Dining'} · ${formatIstDateTime(tr.reserved_for || tr.created_at)}`,
        statusLabel: st.replace(/_/g, ' '),
        isActive,
        isCompleted,
        amountInr: 0,
        createdAt: tr.created_at,
        primaryActionLabel: 'View Restaurant',
        primaryActionHref: `/listing/${encodeURIComponent(tr.listing_id)}`,
        reorderHref: `/listing/${encodeURIComponent(tr.listing_id)}`,
        reorderLabel: 'Book Table Again',
        ratingTargetType: 'listing',
        ratingTargetId: tr.listing_id,
      });
    }

    // 7. Scheduled Vehicles
    for (const vb of vehicleBookings) {
      const st = String(vb.status || '').toLowerCase();
      const isActive =
        st !== 'completed' && st !== 'cancelled' && st !== 'expired';
      const isCompleted = st === 'completed';
      const needsPay =
        isActive &&
        (st === 'awaiting_advance' || st === 'pending_payment');
      out.push({
        key: `vehicle:${vb.id}`,
        id: vb.id,
        vertical: 'vehicle',
        code: vb.booking_code || vb.id.slice(0, 8).toUpperCase(),
        title: vb.vehicleTitle,
        subtitle: `${vb.standLocality} · ${formatIstDateTime(vb.created_at)}`,
        statusLabel: st.replace(/_/g, ' '),
        isActive,
        isCompleted,
        amountInr: Number(vb.total_fare_inr || 0),
        createdAt: vb.created_at,
        otpLabel: 'Boarding OTP',
        otpCode: isActive ? vb.start_otp || null : null,
        primaryActionLabel: needsPay ? 'Pay Advance' : 'View Vehicles',
        primaryActionHref: needsPay ? null : '/vehicles',
        onPrimaryAction: needsPay ? () => onPayVehicleBooking(vb) : undefined,
        reorderHref: '/vehicles',
        reorderLabel: 'Book Again',
        ratingTargetType: 'vehicle',
        ratingTargetId: vb.vehicle_listing_id || '',
      });
    }

    return out.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [
    deliveryOrders,
    deliverySecretsByOrderId,
    shopOrders,
    restaurantOrders,
    printOrders,
    resourceBookings,
    tableReservations,
    vehicleBookings,
    onOpenDeliveryTracker,
    onPayDeliveryOrder,
    onPayFoodOrder,
    onPayResourceBooking,
    onPayShopOrder,
    onPayVehicleBooking,
    userId,
  ]);

  const activeItems = useMemo(() => items.filter((i) => i.isActive), [items]);
  const pastItems = useMemo(() => items.filter((i) => !i.isActive), [items]);

  const filteredPastItems = useMemo(
    () =>
      pastVerticalFilter === 'all'
        ? pastItems
        : pastItems.filter((i) => i.vertical === pastVerticalFilter),
    [pastItems, pastVerticalFilter]
  );

  const getExistingRating = useCallback(
    (item: PassbookItem): number | null => {
      if (!item.ratingTargetId) return null;
      if (item.ratingTargetType === 'pnd') {
        return ratedPndOrderIds[item.ratingTargetId] ?? null;
      }
      if (item.ratingTargetType === 'vehicle') {
        return ratedVehicleListingIds[item.ratingTargetId] ?? null;
      }
      return ratedListingIds[item.ratingTargetId] ?? null;
    },
    [ratedListingIds, ratedPndOrderIds, ratedVehicleListingIds]
  );

  // Recently completed unrated items eligible for top 1-tap rating prompt
  const pendingRatingPrompts = useMemo(() => {
    const seenTargets = new Set<string>();
    const list: PassbookItem[] = [];
    for (const item of pastItems) {
      if (!item.isCompleted || !item.ratingTargetId) continue;
      if (dismissedKeys[item.key]) continue;
      if (getExistingRating(item) !== null) continue;
      const dedupeKey = `${item.ratingTargetType}:${item.ratingTargetId}`;
      if (seenTargets.has(dedupeKey)) continue;
      seenTargets.add(dedupeKey);
      list.push(item);
      if (list.length >= 3) break;
    }
    return list;
  }, [pastItems, dismissedKeys, getExistingRating]);

  const handleDismissPrompt = (key: string) => {
    setDismissedKeys((prev) => {
      const next = { ...prev, [key]: true };
      try {
        window.localStorage.setItem(
          DISMISSED_PROMPTS_STORAGE_KEY,
          JSON.stringify(next)
        );
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const togglePndTag = (key: string, tag: string) => {
    setDraftTags((prev) => {
      const cur = prev[key] || [];
      const exists = cur.includes(tag);
      return {
        ...prev,
        [key]: exists ? cur.filter((t) => t !== tag) : [...cur, tag],
      };
    });
  };

  const handleSubmitQuickRating = async (item: PassbookItem, starsOverride?: number) => {
    if (!userId || !item.ratingTargetId) return;
    const stars = starsOverride ?? draftStars[item.key] ?? 5;
    setSubmittingKey(item.key);
    setRatingNotice(null);

    try {
      if (item.ratingTargetType === 'pnd') {
        const tags = draftTags[item.key] || [];
        const note = (draftNotes[item.key] || '').trim() || null;
        const { error } = await supabase.rpc('rate_pnd_delivery_i4', {
          p_delivery_order_id: item.ratingTargetId,
          p_rating: stars,
          p_tags: tags,
          p_note: note,
        });
        if (error) throw new Error(error.message);
        setRatedPndOrderIds((prev) => ({ ...prev, [item.ratingTargetId]: stars }));
        setRatingNotice(`Thanks for rating your Pick N Drop delivery (${stars}★)!`);
      } else if (item.ratingTargetType === 'vehicle') {
        const note = (draftNotes[item.key] || '').trim() || null;
        const { data: prof } = await supabase
          .from('profiles')
          .select('full_name')
          .eq('id', userId)
          .maybeSingle();
        const reviewerName =
          (prof?.full_name && String(prof.full_name).trim()) || 'DD oodle Rider';
        const { error } = await supabase.from('vehicle_reviews').upsert(
          {
            vehicle_listing_id: item.ratingTargetId,
            user_id: userId,
            reviewer_name: reviewerName,
            rating: stars,
            comment: note,
          },
          { onConflict: 'vehicle_listing_id,user_id' }
        );
        if (error) throw new Error(error.message);
        setRatedVehicleListingIds((prev) => ({
          ...prev,
          [item.ratingTargetId]: stars,
        }));
        setRatingNotice(`Thanks for rating ${item.title} (${stars}★)!`);
      } else {
        const note = (draftNotes[item.key] || '').trim();
        const { error } = await supabase.rpc('upsert_my_listing_review_i4', {
          p_listing_id: item.ratingTargetId,
          p_rating: stars,
          p_comment: note || `Rated ${stars}/5 after a completed order.`,
          p_reviewer_name: null,
        });
        if (error) throw new Error(error.message);
        setRatedListingIds((prev) => ({ ...prev, [item.ratingTargetId]: stars }));
        setRatingNotice(
          `Verified Customer rating saved for ${item.title} (${stars}★)!`
        );
      }
      emitBadgesRefresh();
    } catch (err) {
      setRatingNotice(
        err instanceof Error ? err.message : 'Could not save rating right now.'
      );
    } finally {
      setSubmittingKey(null);
    }
  };

  const renderInlineRatingControl = (item: PassbookItem, compactTop = false) => {
    if (!userId || !item.isCompleted || !item.ratingTargetId) return null;
    const existingStars = getExistingRating(item);
    if (existingStars !== null) {
      return (
        <div className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>You rated {existingStars}/5 ★</span>
        </div>
      );
    }

    const selectedStars = draftStars[item.key] || 0;
    const selectedTags = draftTags[item.key] || [];
    const isBusy = submittingKey === item.key;

    return (
      <div
        data-testid={`quick-rating-card-${item.key}`}
        className={`rounded-xl border p-3 space-y-2.5 ${
          compactTop
            ? 'border-amber-500/35 bg-amber-500/8'
            : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-[var(--ps-text)] flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-amber-500 shrink-0" />
              <span>Rate Your Experience</span>
            </p>
            {compactTop && (
              <p className="truncate text-[11px] text-[var(--ps-text-muted)]">
                {item.title} · {item.code}
              </p>
            )}
          </div>
          {compactTop && (
            <button
              type="button"
              onClick={() => handleDismissPrompt(item.key)}
              aria-label="Dismiss rating prompt"
              className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 inline-flex items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* 1-Tap Stars */}
        <div className="flex flex-wrap items-center gap-1.5">
          {[1, 2, 3, 4, 5].map((star) => {
            const filled = star <= selectedStars;
            return (
              <button
                key={star}
                type="button"
                disabled={isBusy}
                aria-label={`Rate ${star} star${star > 1 ? 's' : ''}`}
                onClick={() =>
                  setDraftStars((prev) => ({ ...prev, [item.key]: star }))
                }
                className={`h-8 w-8 inline-flex items-center justify-center rounded-lg border transition cursor-pointer ${
                  filled
                    ? 'border-amber-400 bg-amber-500/15'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-amber-400/70'
                }`}
              >
                <Star
                  className={`h-4 w-4 ${
                    filled
                      ? 'fill-amber-400 text-amber-500'
                      : 'text-[var(--ps-text-muted)]'
                  }`}
                />
              </button>
            );
          })}
        </div>

        {/* Pick N Drop quick selectable tags */}
        {item.ratingTargetType === 'pnd' && selectedStars > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {PND_QUICK_TAGS.map((tag) => {
              const active = selectedTags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => togglePndTag(item.key, tag)}
                  className={`h-7 rounded-full border px-2.5 text-[11px] font-bold transition cursor-pointer ${
                    active
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        )}

        {/* Optional short comment + Submit once a star is tapped */}
        {selectedStars > 0 && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              maxLength={240}
              value={draftNotes[item.key] || ''}
              onChange={(e) =>
                setDraftNotes((prev) => ({ ...prev, [item.key]: e.target.value }))
              }
              placeholder={
                item.ratingTargetType === 'pnd'
                  ? 'Optional delivery note...'
                  : 'Add a quick note (optional)...'
              }
              className="h-8 sm:h-9 flex-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
            />
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleSubmitQuickRating(item, selectedStars)}
              className="h-8 sm:h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 disabled:opacity-60 cursor-pointer shrink-0"
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              <span>Submit {selectedStars}★</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  if (!userId) return null;

  return (
    <section
      data-testid="activity-two-stage-passbook"
      className="space-y-4"
    >
      {/* Top 1-Tap Post-Completion Rating Prompts */}
      {pendingRatingPrompts.length > 0 && (
        <div
          data-testid="activity-pending-rating-prompts"
          className="space-y-2.5"
        >
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-amber-700 dark:text-amber-300">
            Recently Completed — Share a 1-Tap Rating
          </p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {pendingRatingPrompts.map((item) => (
              <div key={`prompt-${item.key}`}>
                {renderInlineRatingControl(item, true)}
              </div>
            ))}
          </div>
        </div>
      )}

      {ratingNotice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{ratingNotice}</span>
        </div>
      )}

      {/* Two-Stage Passbook Toggle: Active Now vs Past & Closed */}
      <div
        role="tablist"
        aria-label="Order passbook stage"
        className="flex flex-wrap items-center gap-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={stage === 'active'}
          data-testid="passbook-tab-active"
          onClick={() => setStage('active')}
          className={`h-9 inline-flex items-center gap-2 rounded-lg border px-3.5 text-xs font-bold transition cursor-pointer ${
            stage === 'active'
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
          }`}
        >
          <Clock className="h-3.5 w-3.5" />
          <span>Active Now</span>
          {activeItems.length > 0 && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold tabular-nums ${
                stage === 'active'
                  ? 'bg-white/20 text-[var(--ps-accent-fg)]'
                  : 'bg-rose-600 text-white'
              }`}
            >
              {activeItems.length > 99 ? '99+' : activeItems.length}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={stage === 'past'}
          data-testid="passbook-tab-past"
          onClick={() => setStage('past')}
          className={`h-9 inline-flex items-center gap-2 rounded-lg border px-3.5 text-xs font-bold transition cursor-pointer ${
            stage === 'past'
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
          }`}
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>Past &amp; Closed</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold tabular-nums ${
              stage === 'past'
                ? 'bg-white/20 text-[var(--ps-accent-fg)]'
                : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
            }`}
          >
            {pastItems.length}
          </span>
        </button>
      </div>

      {/* Stage 1: Active Now */}
      {stage === 'active' && (
        <div className="space-y-3" data-testid="passbook-active-list">
          {activeItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
              <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-500" />
              <p className="text-sm font-bold text-[var(--ps-text)]">
                No active orders or trips right now
              </p>
              <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
                Live Shop, Food, Print, Venue/Stay Bookings, Scheduled Vehicles, and Pick N Drop deliveries appear here with OTPs and instant actions.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {activeItems.map((item) => {
                const meta = VERTICAL_META[item.vertical];
                const Icon = meta.icon;
                return (
                  <article
                    key={item.key}
                    className="min-w-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-3.5 space-y-2.5 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${meta.tone}`}
                          >
                            <Icon className="h-3 w-3" />
                            {meta.label}
                          </span>
                          <span className="font-mono text-[10px] font-bold text-[var(--ps-text-muted)]">
                            {item.code}
                          </span>
                        </div>
                        <h3 className="truncate text-sm font-bold text-[var(--ps-text)]">
                          {item.title}
                        </h3>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          {item.subtitle}
                        </p>
                      </div>

                      <div className="text-right shrink-0 space-y-1">
                        {item.amountInr > 0 && (
                          <p className="font-mono text-sm font-extrabold text-[var(--ps-text)] tabular-nums">
                            {formatBookingInr(item.amountInr)}
                          </p>
                        )}
                        <span className="inline-block rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold capitalize text-amber-800 dark:text-amber-300">
                          {item.statusLabel}
                        </span>
                      </div>
                    </div>

                    {item.otpCode && (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-200">
                          <KeyRound className="h-3.5 w-3.5" />
                          {item.otpLabel || 'Pass Code'}
                        </span>
                        <span className="font-mono text-sm font-extrabold tracking-widest text-emerald-800 dark:text-emerald-200">
                          {item.otpCode}
                        </span>
                      </div>
                    )}

                    {item.passQrPath && (
                      <details className="group rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]" data-testid={`activity-pass-qr-${item.id}`}>
                        <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-1.5 px-3 text-xs font-bold text-[var(--ps-text)]">
                          <QrCode className="h-4 w-4 text-[var(--ps-accent)]" />
                          Show pass QR at the counter
                        </summary>
                        <div className="flex flex-col items-center gap-1 px-3 pb-3">
                          <InlineQrCode
                            value={`${process.env.NEXT_PUBLIC_SITE_URL || (typeof window !== 'undefined' ? window.location.origin : 'https://ddoodle.in')}${item.passQrPath}`}
                            size={200}
                            className="rounded-lg bg-white p-2"
                          />
                          <span className="text-[10px] text-[var(--ps-text-muted)]">Staff scan this to check you in. Keep it private.</span>
                        </div>
                      </details>
                    )}

                    {(item.onPrimaryAction || item.primaryActionHref) && (
                      <div className="flex items-center justify-end">
                        {item.onPrimaryAction ? (
                          <button
                            type="button"
                            onClick={item.onPrimaryAction}
                            className="h-8 sm:h-9 inline-flex items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
                          >
                            <span>{item.primaryActionLabel || 'Open'}</span>
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </button>
                        ) : item.primaryActionHref ? (
                          <Link
                            href={item.primaryActionHref}
                            className="h-8 sm:h-9 inline-flex items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95"
                          >
                            <span>{item.primaryActionLabel || 'Open'}</span>
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </Link>
                        ) : null}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Stage 2: Past & Closed */}
      {stage === 'past' && (
        <div className="space-y-3" data-testid="passbook-past-list">
          {/* Vertical Filter Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            {(
              [
                { id: 'all', label: `All (${pastItems.length})` },
                { id: 'pick_n_drop', label: 'Pick N Drop' },
                { id: 'shop', label: 'Shop' },
                { id: 'food', label: 'Food' },
                { id: 'print', label: 'Print' },
                { id: 'booking', label: 'Bookings' },
                { id: 'vehicle', label: 'Vehicles' },
              ] as const
            ).map((chip) => {
              const active = pastVerticalFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setPastVerticalFilter(chip.id)}
                  className={`h-7 shrink-0 rounded-full border px-2.5 text-[11px] font-semibold transition cursor-pointer ${
                    active
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          {filteredPastItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
              No past or closed transactions in this filter yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredPastItems.map((item) => {
                const meta = VERTICAL_META[item.vertical];
                const Icon = meta.icon;
                return (
                  <article
                    key={item.key}
                    className="min-w-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-3.5 space-y-2.5 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${meta.tone}`}
                          >
                            <Icon className="h-3 w-3" />
                            {meta.label}
                          </span>
                          <span className="font-mono text-[10px] font-bold text-[var(--ps-text-muted)]">
                            {item.code}
                          </span>
                        </div>
                        <h3 className="truncate text-sm font-bold text-[var(--ps-text)]">
                          {item.title}
                        </h3>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          {item.subtitle}
                        </p>
                      </div>

                      <div className="text-right shrink-0 space-y-1">
                        {item.amountInr > 0 && (
                          <p className="font-mono text-sm font-extrabold text-[var(--ps-text)] tabular-nums">
                            {formatBookingInr(item.amountInr)}
                          </p>
                        )}
                        <span className="inline-block rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold capitalize text-[var(--ps-text-muted)]">
                          {item.statusLabel}
                        </span>
                      </div>
                    </div>

                    {/* Inline 1-Tap Rating Prompt on completed items */}
                    {renderInlineRatingControl(item, false)}

                    {/* 1-Tap Reorder / Book Again */}
                    {item.reorderHref && (
                      <div className="flex items-center justify-end">
                        <Link
                          href={item.reorderHref}
                          data-testid="passbook-reorder-btn"
                          onClick={() => {
                            if (item.onReorder) {
                              item.onReorder();
                            } else if (item.vertical === 'shop' || item.vertical === 'food') {
                              toast.success(`Opening ${item.title || 'store'} to reorder in 1-tap…`);
                            }
                          }}
                          className="h-8 sm:h-9 inline-flex items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>{item.reorderLabel || 'Reorder / Book Again'}</span>
                        </Link>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default ActivityTwoStagePassbook;
