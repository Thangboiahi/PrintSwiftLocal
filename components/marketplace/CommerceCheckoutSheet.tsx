'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Navigation,
  QrCode,
  ShieldCheck,
  Store,
  Truck,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { UniversalPaymentModal } from '@/components/payments/UniversalPaymentModal';
import { AvailableOffersPicker } from '@/components/payments/AvailableOffersPicker';
import { CheckoutPolicyAcceptance } from '@/components/commerce/CheckoutPolicyAcceptance';
import { estimateLocalDeliveryFee } from '@/lib/commerce/pricing-engine';
import type {
  CommercePaymentRail,
  RestaurantFulfillmentMode,
  RestaurantOrder,
  ShopHandoverMode,
  ShopOrder,
} from '@/lib/commerce/types';
import type { PaymentIntentRecord } from '@/lib/payments/types';
import { useAuth } from '@/lib/store';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { supabase } from '@/lib/supabase/client';
import { emitBadgesRefresh, setCartCount } from '@/lib/badges/badge-bus';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import {
  formatInr,
  getCartTotals,
  type ActiveCommerceCart,
} from '@/components/marketplace/commerce-hub-types';

export interface CommerceCheckoutSheetProps {
  isOpen: boolean;
  cart: ActiveCommerceCart | null;
  onClose: () => void;
  onOrderCompleted: () => void;
}

interface ConfirmedOrderReceipt {
  kind: 'shop' | 'restaurant';
  orderCode: string;
  totalAmountInr: number;
  pickupOtp: string;
  listingTitle: string;
  fulfillmentLabel: string;
  shopUpi?: { upiId: string; payeeName: string; verified: boolean } | null;
}

export function CommerceCheckoutSheet({
  isOpen,
  cart,
  onClose,
  onOrderCompleted,
}: CommerceCheckoutSheetProps) {
  const isMounted = useHydrated();
  const { user } = useAuth();
  const { activeHub } = useAppConfig();
  const { setStatus } = useAppStatus();

  const [shopHandover, setShopHandover] =
    useState<ShopHandoverMode>('counter_pickup');
  const [restaurantFulfillment, setRestaurantFulfillment] =
    useState<RestaurantFulfillmentMode>('takeaway');
  const [tableLabel, setTableLabel] = useState('');
  const [paymentRail, setPaymentRail] =
    useState<CommercePaymentRail>('platform_escrow');
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [dropoffCoords, setDropoffCoords] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [orderNote, setOrderNote] = useState('');
  const [appliedPromoCode, setAppliedPromoCode] = useState<string | null>(null);
  const [policyAccepted, setPolicyAccepted] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeIntent, setActiveIntent] = useState<PaymentIntentRecord | null>(
    null
  );
  const [pendingReceipt, setPendingReceipt] =
    useState<ConfirmedOrderReceipt | null>(null);
  const [confirmedReceipt, setConfirmedReceipt] =
    useState<ConfirmedOrderReceipt | null>(null);
  const [copiedOtp, setCopiedOtp] = useState(false);

  const anySheetOpen = Boolean(isOpen || activeIntent || confirmedReceipt);
  useModalLock(anySheetOpen, () => {
    if (activeIntent) {
      setActiveIntent(null);
      return;
    }
    if (confirmedReceipt) {
      setConfirmedReceipt(null);
      onClose();
      return;
    }
    if (!isSubmitting) onClose();
  });

  // Reset form defaults cleanly when opening for a cart
  useEffect(() => {
    if (!isOpen || !cart) return;
    setErrorMsg(null);
    setPolicyAccepted(false);
    setAppliedPromoCode(null);
    const canPayUpi = cart.capabilities ? cart.capabilities.can_pay_upi : true;
    setPaymentRail(canPayUpi ? 'platform_escrow' : 'direct_counter');

    if (cart.kind === 'shop') {
      const allowPickup = cart.shopProfile?.allow_counter_pickup !== false;
      const allowPnd = Boolean(
        cart.shopProfile?.allow_pick_n_drop &&
          (cart.capabilities ? cart.capabilities.can_dispatch_pnd : true)
      );
      setShopHandover(allowPickup || !allowPnd ? 'counter_pickup' : 'pick_n_drop');
    } else {
      const allowTakeaway = cart.restaurantProfile?.allow_takeaway !== false;
      const allowPnd = Boolean(
        cart.restaurantProfile?.allow_pick_n_drop &&
          (cart.capabilities ? cart.capabilities.can_dispatch_pnd : true)
      );
      setRestaurantFulfillment(
        allowTakeaway || !allowPnd ? 'takeaway' : 'pick_n_drop'
      );
    }
  }, [isOpen, cart?.listingId, cart?.kind, cart]);

  useEffect(() => {
    if (!isOpen && !confirmedReceipt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting && !activeIntent) {
        e.preventDefault();
        if (confirmedReceipt) setConfirmedReceipt(null);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, confirmedReceipt, isSubmitting, activeIntent, onClose]);

  const { itemCount, subtotalInr } = getCartTotals(cart);

  const allowPickNDrop = useMemo(() => {
    if (!cart) return false;
    const capOk = cart.capabilities ? cart.capabilities.can_dispatch_pnd : true;
    if (cart.kind === 'shop') {
      return Boolean(cart.shopProfile?.allow_pick_n_drop !== false && capOk);
    }
    return Boolean(cart.restaurantProfile?.allow_pick_n_drop !== false && capOk);
  }, [cart]);

  const effectiveShopMode: ShopHandoverMode = allowPickNDrop
    ? shopHandover
    : 'counter_pickup';

  const effectiveRestaurantMode: RestaurantFulfillmentMode = allowPickNDrop
    ? restaurantFulfillment
    : restaurantFulfillment === 'dine_in'
      ? 'dine_in'
      : 'takeaway';

  const isDelivery =
    cart?.kind === 'shop'
      ? effectiveShopMode === 'pick_n_drop'
      : effectiveRestaurantMode === 'pick_n_drop';

  const deliveryEst = useMemo(() => {
    if (!cart || !isDelivery) return { distanceKm: 0, deliveryFeeInr: 0 };
    const originLat = cart.listingLat ?? 24.3333;
    const originLng = cart.listingLng ?? 93.6833;
    const targetLat = dropoffCoords?.lat ?? originLat + 0.008;
    const targetLng = dropoffCoords?.lng ?? originLng + 0.008;
    return estimateLocalDeliveryFee(originLat, originLng, targetLat, targetLng);
  }, [cart, isDelivery, dropoffCoords]);

  const packagingFeeInr = Math.max(
    0,
    Number(
      cart?.kind === 'shop'
        ? cart.shopProfile?.packaging_fee_inr || 0
        : cart?.restaurantProfile?.packaging_fee_inr || 0
    )
  );
  const minOrderInr = Math.max(
    0,
    Number(
      cart?.kind === 'shop'
        ? cart.shopProfile?.min_order_inr || 0
        : cart?.restaurantProfile?.min_order_inr || 0
    )
  );
  const totalAmountInr =
    subtotalInr + packagingFeeInr + deliveryEst.deliveryFeeInr;
  const meetsMinOrder = subtotalInr >= minOrderInr;

  const canPayUpi = cart?.capabilities ? cart.capabilities.can_pay_upi : true;
  const canPayManual = cart?.capabilities
    ? cart.capabilities.can_pay_manual
    : true;
  const escrowRequired = Boolean(cart?.capabilities?.escrow_required);
  const paymentPolicy =
    cart?.kind === 'shop'
      ? cart.shopProfile?.payment_policy
      : cart?.restaurantProfile?.payment_policy;
  const directPayMax = Number(
    paymentPolicy?.direct_pay_max_inr ?? (cart?.kind === 'shop' ? 500 : 400)
  );

  const forcesEscrow =
    canPayUpi &&
    (escrowRequired ||
      isDelivery ||
      paymentPolicy?.allow_direct_pay === false ||
      totalAmountInr > directPayMax ||
      !canPayManual);

  const effectiveRail: CommercePaymentRail = !canPayUpi
    ? 'direct_counter'
    : forcesEscrow
      ? 'platform_escrow'
      : !canPayManual && paymentRail === 'direct_counter'
        ? 'platform_escrow'
        : paymentRail;

  const offerPurpose =
    cart?.kind === 'shop'
      ? isDelivery
        ? 'shop_order_with_delivery'
        : 'shop_order'
      : isDelivery
        ? 'restaurant_order_with_delivery'
        : 'restaurant_order';

  const handleDetectGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation || !cart) {
      return;
    }
    setStatus('locating', 'Pinning dropoff location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setDropoffCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        if (!dropoffAddress.trim()) {
          setDropoffAddress(`Near ${cart.listingLocality} (GPS pinned)`);
        }
        setStatus('success', 'Dropoff location pinned');
      },
      () => {
        setStatus('error', 'Could not detect GPS location');
      }
    );
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cart) return;
    setErrorMsg(null);

    if (!user) {
      setErrorMsg('Please sign in to place your order.');
      return;
    }
    if (!meetsMinOrder) {
      setErrorMsg(`Minimum order amount is ${formatInr(minOrderInr)}.`);
      return;
    }
    if (isDelivery && !dropoffAddress.trim()) {
      setErrorMsg('Please enter your delivery address for Pick N Drop.');
      return;
    }
    if (effectiveRail !== 'platform_escrow' && !policyAccepted) {
      setErrorMsg(
        'Please read and accept the payment, cancellation & refund terms before confirming.'
      );
      return;
    }

    setIsSubmitting(true);
    setStatus(
      'saving',
      cart.kind === 'shop' ? 'Placing shop order...' : 'Sending order to kitchen...'
    );

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Please sign in again to place your order.');

      const endpoint =
        cart.kind === 'shop'
          ? '/api/commerce/shop-orders/create'
          : '/api/commerce/restaurant-orders/create';

      const payload =
        cart.kind === 'shop'
          ? {
              listingId: cart.listingId,
              items: cart.shopLines.map((l) => ({
                productId: l.product.id,
                qty: l.qty,
              })),
              handoverMode: effectiveShopMode,
              paymentRail: effectiveRail,
              dropoffAddress: isDelivery ? dropoffAddress.trim() : undefined,
              dropoffLat: dropoffCoords?.lat,
              dropoffLng: dropoffCoords?.lng,
              customerNote: orderNote.trim() || undefined,
              promoCode: appliedPromoCode || undefined,
            }
          : {
              listingId: cart.listingId,
              items: cart.restaurantLines.map((l) => ({
                menuItemId: l.menuItem.id,
                qty: l.qty,
                variantKey: l.variantKey,
                addonKeys: l.addonKeys,
              })),
              fulfillmentMode:
                effectiveRestaurantMode === 'pick_n_drop'
                  ? 'pick_n_drop'
                  : 'takeaway',
              tableLabel:
                effectiveRestaurantMode === 'dine_in'
                  ? tableLabel.trim() || 'Dine-In'
                  : undefined,
              paymentRail: effectiveRail,
              dropoffAddress: isDelivery ? dropoffAddress.trim() : undefined,
              dropoffLat: dropoffCoords?.lat,
              dropoffLng: dropoffCoords?.lng,
              cookingInstructions: orderNote.trim() || undefined,
              promoCode: appliedPromoCode || undefined,
            };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const json = (await res.json().catch(() => ({}))) as {
        order?: ShopOrder | RestaurantOrder;
        paymentIntent?: PaymentIntentRecord;
        pickupOtp?: string;
        shopUpi?: { upiId: string; payeeName: string; verified: boolean } | null;
        error?: string;
      };

      if (!res.ok || !json.order) {
        throw new Error(json.error || 'Could not place order.');
      }

      const otp =
        json.pickupOtp || json.order.pickup_otp_display_for_customer || '----';
      const fulfillmentLabel =
        cart.kind === 'shop'
          ? effectiveShopMode === 'pick_n_drop'
            ? 'Pick N Drop Delivery'
            : 'Counter Pickup'
          : effectiveRestaurantMode === 'pick_n_drop'
            ? 'Pick N Drop Delivery'
            : effectiveRestaurantMode === 'dine_in'
              ? `Dine-In${tableLabel.trim() ? ` (${tableLabel.trim()})` : ''}`
              : 'Takeaway';

      const receipt: ConfirmedOrderReceipt = {
        kind: cart.kind,
        orderCode: json.order.order_code,
        totalAmountInr: Number(json.order.total_amount_inr || totalAmountInr),
        pickupOtp: otp,
        listingTitle: splitSamplePrefix(cart.listingTitle).title,
        fulfillmentLabel,
        shopUpi: json.shopUpi,
      };

      setCartCount(0);
      emitBadgesRefresh(
        cart.kind === 'shop' ? 'shop_order_placed' : 'restaurant_order_placed'
      );
      onOrderCompleted();

      if (json.paymentIntent) {
        setPendingReceipt(receipt);
        setActiveIntent(json.paymentIntent);
        setStatus('idle');
      } else {
        setConfirmedReceipt(receipt);
        setStatus('success', 'Order confirmed!');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Order placement failed.';
      setErrorMsg(msg);
      setStatus('error', msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isMounted) return null;

  const cleanVendor = cart ? splitSamplePrefix(cart.listingTitle).title : '';

  return (
    <>
      {createPortal(
        <AnimatePresence>
          {isOpen && cart && itemCount > 0 && !confirmedReceipt && !activeIntent && (
            <div
              className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center sm:p-4 overscroll-none"
              role="dialog"
              aria-modal="true"
              aria-label={`Checkout for ${cleanVendor}`}
              data-testid="commerce-checkout-sheet"
            >
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                onClick={() => {
                  if (!isSubmitting) onClose();
                }}
                className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs touch-none"
              />

              <motion.div
                initial={{ opacity: 0, y: 28, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 28, scale: 0.98 }}
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                className="relative z-10 flex flex-col w-full sm:max-w-lg h-auto max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl overflow-hidden"
              >
                {/* Header */}
                <div className="px-4 py-3.5 border-b border-[var(--ps-border)] flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="h-9 w-9 rounded-xl bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] flex items-center justify-center text-[var(--ps-accent)] shrink-0">
                      {cart.kind === 'restaurant' ? (
                        <UtensilsCrossed className="w-4 h-4" />
                      ) : (
                        <Store className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold text-[var(--ps-text)] truncate">
                        {cleanVendor}
                      </h2>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        {itemCount} {itemCount === 1 ? 'item' : 'items'} ·{' '}
                        {cart.listingLocality}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={isSubmitting}
                    aria-label="Close checkout"
                    className="h-11 w-11 -mr-1.5 rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-bg)] hover:text-[var(--ps-text)] inline-flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Form Body */}
                <form
                  onSubmit={handleSubmitOrder}
                  className="flex flex-col flex-1 min-h-0"
                >
                  <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4">
                    {/* Error Banner */}
                    {errorMsg && (
                      <div
                        role="alert"
                        className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 flex items-start gap-2 text-xs font-medium text-rose-700 dark:text-rose-300"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{errorMsg}</span>
                      </div>
                    )}

                    {/* Fulfillment Mode Selector */}
                    <div className="space-y-2">
                      <p className="text-xs font-bold text-[var(--ps-text)]">
                        How would you like to receive this order?
                      </p>
                      {cart.kind === 'shop' ? (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setShopHandover('counter_pickup')}
                            className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                              effectiveShopMode === 'counter_pickup'
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                            }`}
                          >
                            <Store className="w-3.5 h-3.5" />
                            <span>Counter Pickup</span>
                          </button>
                          <button
                            type="button"
                            disabled={!allowPickNDrop}
                            onClick={() => setShopHandover('pick_n_drop')}
                            className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 cursor-pointer ${
                              effectiveShopMode === 'pick_n_drop'
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                            }`}
                          >
                            <Truck className="w-3.5 h-3.5" />
                            <span>Pick N Drop</span>
                          </button>
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-2">
                          <button
                            type="button"
                            onClick={() => setRestaurantFulfillment('takeaway')}
                            className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                              effectiveRestaurantMode === 'takeaway'
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                            }`}
                          >
                            <span>Takeaway</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setRestaurantFulfillment('dine_in')}
                            className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                              effectiveRestaurantMode === 'dine_in'
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                            }`}
                          >
                            <span>Dine-In</span>
                          </button>
                          <button
                            type="button"
                            disabled={!allowPickNDrop}
                            onClick={() => setRestaurantFulfillment('pick_n_drop')}
                            className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors disabled:opacity-45 cursor-pointer ${
                              effectiveRestaurantMode === 'pick_n_drop'
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                            }`}
                          >
                            <Truck className="w-3.5 h-3.5" />
                            <span>Delivery</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Optional Table Number for Dine-In */}
                    {cart.kind === 'restaurant' &&
                      effectiveRestaurantMode === 'dine_in' && (
                        <div className="space-y-1">
                          <label className="block text-xs font-semibold text-[var(--ps-text)]">
                            Table Number (Optional)
                          </label>
                          <input
                            type="text"
                            maxLength={12}
                            value={tableLabel}
                            onChange={(e) => setTableLabel(e.target.value)}
                            placeholder="e.g. Table 4"
                            className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                          />
                        </div>
                      )}

                    {/* Delivery Address for Pick N Drop */}
                    {isDelivery && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs font-semibold text-[var(--ps-text)]">
                            Delivery Address (Pick N Drop)
                          </label>
                          <button
                            type="button"
                            onClick={handleDetectGps}
                            className="text-[11px] font-bold text-[var(--ps-accent)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Navigation className="w-3 h-3" />
                            <span>Use GPS</span>
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={dropoffAddress}
                          onChange={(e) => setDropoffAddress(e.target.value)}
                          placeholder="House / landmark / locality for rider dropoff..."
                          className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                        />
                        {deliveryEst.deliveryFeeInr > 0 && (
                          <p className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                            Est. local rider fee: {formatInr(deliveryEst.deliveryFeeInr)} (~
                            {deliveryEst.distanceKm} km)
                          </p>
                        )}
                      </div>
                    )}

                    {/* Payment Method */}
                    {canPayUpi && !forcesEscrow && canPayManual && (
                      <div className="space-y-2">
                        <p className="text-xs font-bold text-[var(--ps-text)]">
                          Payment Method
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setPaymentRail('platform_escrow')}
                            className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                              effectiveRail === 'platform_escrow'
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                            }`}
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Escrow UPI</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setPaymentRail('direct_counter')}
                            className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                              effectiveRail === 'direct_counter'
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                            }`}
                          >
                            <span>Pay at Counter</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Note */}
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-[var(--ps-text)]">
                        {cart.kind === 'restaurant'
                          ? 'Cooking Instructions (Optional)'
                          : 'Order Note (Optional)'}
                      </label>
                      <input
                        type="text"
                        value={orderNote}
                        onChange={(e) => setOrderNote(e.target.value)}
                        placeholder={
                          cart.kind === 'restaurant'
                            ? 'Less spicy, extra chutney, no onion...'
                            : 'Preferred color, size, or counter instructions...'
                        }
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                      />
                    </div>

                    {/* Promo Offers Picker */}
                    <AvailableOffersPicker
                      hubId={activeHub?.id || null}
                      purpose={offerPurpose}
                      amountInr={totalAmountInr}
                      listingId={cart.listingId}
                      appliedCode={appliedPromoCode}
                      onApplyCode={(code) => setAppliedPromoCode(code)}
                    />

                    {/* Bill Summary */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-1.5 text-xs tabular-nums">
                      <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
                        <span>Items Subtotal ({itemCount})</span>
                        <span>{formatInr(subtotalInr)}</span>
                      </div>
                      {packagingFeeInr > 0 && (
                        <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
                          <span>Packaging</span>
                          <span>{formatInr(packagingFeeInr)}</span>
                        </div>
                      )}
                      {deliveryEst.deliveryFeeInr > 0 && (
                        <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
                          <span>Pick N Drop Delivery</span>
                          <span>{formatInr(deliveryEst.deliveryFeeInr)}</span>
                        </div>
                      )}
                      {appliedPromoCode && (
                        <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400 font-semibold">
                          <span>Promo ({appliedPromoCode})</span>
                          <span>Applied on create</span>
                        </div>
                      )}
                      <div className="pt-2 mt-1 border-t border-[var(--ps-border)] flex items-center justify-between text-sm font-extrabold text-[var(--ps-text)]">
                        <span>Total Payable</span>
                        <span>{formatInr(totalAmountInr)}</span>
                      </div>
                    </div>

                    {/* Policy Acceptance */}
                    <CheckoutPolicyAcceptance
                      listingTitle={cleanVendor}
                      listingPolicy={cart.refundPolicy}
                      isNonEscrow={effectiveRail !== 'platform_escrow'}
                      accepted={policyAccepted}
                      onAcceptedChange={setPolicyAccepted}
                    />
                  </div>

                  {/* Sticky Submit Footer */}
                  <div className="border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 shrink-0">
                    <button
                      type="submit"
                      disabled={isSubmitting || !meetsMinOrder}
                      data-testid="confirm-commerce-checkout-btn"
                      className="w-full min-h-[44px] rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 transition-opacity disabled:opacity-50 cursor-pointer tabular-nums"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Placing Order...</span>
                        </>
                      ) : (
                        <>
                          <span>
                            {effectiveRail === 'platform_escrow'
                              ? `Proceed to Pay · ${formatInr(totalAmountInr)}`
                              : `Confirm Order · ${formatInr(totalAmountInr)}`}
                          </span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </motion.div>
            </div>
          )}

          {/* Confirmed Order Receipt Modal */}
          {confirmedReceipt && (
            <div
              className="fixed inset-0 z-[140] flex items-end sm:items-center justify-center sm:p-4 overscroll-none"
              role="dialog"
              aria-modal="true"
              aria-label="Order Confirmed"
              data-testid="commerce-order-confirmed-modal"
            >
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => {
                  setConfirmedReceipt(null);
                  onClose();
                }}
                className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs touch-none"
              />
              <motion.div
                initial={{ opacity: 0, y: 24, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 24, scale: 0.97 }}
                className="relative z-10 w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] p-5 shadow-2xl space-y-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="h-10 w-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-bold text-[var(--ps-text)]">
                        Order Placed
                      </h2>
                      <p className="text-xs text-[var(--ps-text-muted)]">
                        {confirmedReceipt.listingTitle} ·{' '}
                        {confirmedReceipt.fulfillmentLabel}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmedReceipt(null);
                      onClose();
                    }}
                    aria-label="Close confirmation"
                    className="h-10 w-10 rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-bg)] inline-flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--ps-text-muted)]">Order Code</span>
                    <span className="font-mono font-bold text-[var(--ps-text)]">
                      {confirmedReceipt.orderCode}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--ps-text-muted)]">Total</span>
                    <span className="font-extrabold text-[var(--ps-text)] tabular-nums">
                      {formatInr(confirmedReceipt.totalAmountInr)}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-[var(--ps-border)] flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ps-text)]">
                      <KeyRound className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
                      <span>Pickup / Collection PIN</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof navigator !== 'undefined' && navigator.clipboard) {
                          void navigator.clipboard.writeText(
                            confirmedReceipt.pickupOtp
                          );
                          setCopiedOtp(true);
                          window.setTimeout(() => setCopiedOtp(false), 1800);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 font-mono font-extrabold text-sm tracking-widest cursor-pointer"
                    >
                      <span>{confirmedReceipt.pickupOtp}</span>
                      {copiedOtp ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-[var(--ps-text-muted)]" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmedReceipt(null);
                      onClose();
                    }}
                    className="min-h-[44px] px-4 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                  >
                    Keep Browsing
                  </button>
                  <Link
                    href="/activity"
                    onClick={() => {
                      setConfirmedReceipt(null);
                      onClose();
                    }}
                    className="flex-1 min-h-[44px] px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95"
                  >
                    <QrCode className="w-4 h-4" />
                    <span>Live Tracking &amp; QR Pass</span>
                  </Link>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Escrow Universal Payment Modal */}
      <UniversalPaymentModal
        open={Boolean(activeIntent)}
        intent={activeIntent}
        title={pendingReceipt ? `Pay ${pendingReceipt.listingTitle}` : 'Complete Payment'}
        subtitle={
          pendingReceipt
            ? `Order ${pendingReceipt.orderCode} · ${pendingReceipt.fulfillmentLabel}`
            : undefined
        }
        refundPolicyHtml={cart?.refundPolicy || null}
        onSubmitted={() => {
          setActiveIntent(null);
          if (pendingReceipt) {
            setConfirmedReceipt(pendingReceipt);
            setPendingReceipt(null);
          }
          setStatus('success', 'Payment submitted — order confirmed!');
        }}
        onClose={() => {
          setActiveIntent(null);
          setPendingReceipt(null);
          onClose();
        }}
      />
    </>
  );
}
