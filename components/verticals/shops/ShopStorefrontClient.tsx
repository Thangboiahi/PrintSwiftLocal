'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  BadgeCheck,
  Bookmark,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Loader2,
  MapPin,
  Minus,
  Navigation,
  Package,
  Phone,
  Play,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Store,
  Truck,
  X,
  Youtube,
} from 'lucide-react';
import { YouTubeFacadePlayer } from '@/components/media/YouTubeFacadePlayer';
import { parseYouTubeVideoId } from '@/lib/media/youtube';
import { UniversalPaymentModal } from '@/components/payments/UniversalPaymentModal';
import { AvailableOffersPicker } from '@/components/payments/AvailableOffersPicker';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { CheckoutPolicyAcceptance } from '@/components/commerce/CheckoutPolicyAcceptance';
import { useUniversalAction } from '@/components/actions/UniversalActionProvider';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { ShareButton } from '@/components/ui/ShareButton';
import {
  clearPersistedCart,
  getConflictingCartListing,
  mergeGuestCartOnSignIn,
  readPersistedCart,
  writePersistedCart,
  type PersistedCartSnapshot,
} from '@/lib/commerce/cart-store';
import { estimateLocalDeliveryFee } from '@/lib/commerce/pricing-engine';
import type {
  CommercePaymentRail,
  ListingShopProfile,
  ShopHandoverMode,
  ShopOrder,
} from '@/lib/commerce/types';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import type { PaymentIntentRecord } from '@/lib/payments/types';
import { useAuth } from '@/lib/store';
import { supabase } from '@/lib/supabase/client';
import { emitBadgesRefresh, setCartCount } from '@/lib/badges/badge-bus';
import { formatPriceOrRequest } from '@/lib/verticals/listing-vertical-config';

export interface StorefrontProductItem {
  id: string;
  title: string;
  description: string | null;
  price: number;
  unit: string | null;
  unit_label: string | null;
  shop_category_tag: string | null;
  in_stock: boolean;
  /** v38d: first product photo (`marketplace_products.image_urls[0]`) for the 52px thumb. */
  image_url?: string | null;
  /** v38d: tracked stock count (only when `track_inventory`), else null. */
  stock_quantity?: number | null;
  payment_refund_policy?: string | null;
  use_custom_refund_policy?: boolean | null;
  /** Optional YouTube demo/unboxing video URL (only rendered when entitled). */
  youtube_url?: string | null;
}

function formatStockLabel(prod: StorefrontProductItem): string {
  if (!prod.in_stock) return 'Out of stock';
  if (typeof prod.stock_quantity === 'number' && prod.stock_quantity > 0) {
    return prod.stock_quantity <= 5
      ? `Only ${prod.stock_quantity} left`
      : `${prod.stock_quantity} in stock`;
  }
  return 'In stock';
}

/** 52×52 product thumbnail with DD oodle brand logo fallback (and broken-image recovery). */
function StorefrontThumb({ src, title }: { src: string | null | undefined; title: string }) {
  const [failed, setFailed] = useState(false);
  const url = src?.trim() || '';
  if (!url || failed) {
    return (
      <div
        aria-hidden="true"
        data-testid="storefront-thumb-ddoodle-fallback"
        className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]"
      >
        <DDoodleLogo variant="icon" size={26} />
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt={title}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-[52px] w-[52px] shrink-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] object-cover"
    />
  );
}

export interface ShopStorefrontClientProps {
  listingId: string;
  listingTitle: string;
  listingLocality: string;
  listingLat: number;
  listingLng: number;
  contactPhone: string | null;
  profile: ListingShopProfile;
  products: StorefrontProductItem[];
  hasActiveEntitlement: boolean;
  isModuleEnabled: boolean;
  canPayUpi?: boolean;
  canPayManual?: boolean;
  canDispatchPnd?: boolean;
  escrowRequired?: boolean;
  listingRefundPolicy?: string | null;
  isTemporarilyClosed?: boolean;
  temporaryClosedLabel?: string | null;
  /** Whether parent listing is entitled to display public YouTube product videos. */
  canShowYouTube?: boolean;
  /** Compact embedded mode inside Explore drawer, Fullscreen HUD, or UniversalActionModal. */
  embedded?: boolean;
}

export function ShopStorefrontClient({
  listingId,
  listingTitle,
  listingLocality,
  listingLat,
  listingLng,
  contactPhone,
  profile,
  products,
  hasActiveEntitlement,
  isModuleEnabled,
  canPayUpi = true,
  canPayManual = true,
  canDispatchPnd = true,
  escrowRequired = false,
  listingRefundPolicy = null,
  isTemporarilyClosed = false,
  temporaryClosedLabel = null,
  canShowYouTube = false,
  embedded = false,
}: ShopStorefrontClientProps) {
  const { user } = useAuth();
  const { setStatus } = useAppStatus();
  const { setActionDirty } = useUniversalAction();
  const { isSaved, toggleSave } = useSavedInterests();
  const { activeHub } = useAppConfig();

  const isHydrated = useHydrated();
  const [appliedPromoCode, setAppliedPromoCode] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(null);
  const [mountNowMs, setMountNowMs] = useState<number>(0);

  const [fetchedListingPolicy, setFetchedListingPolicy] = useState<string | null>(
    null
  );
  const [policyAccepted, setPolicyAccepted] = useState(false);
  const effectiveListingPolicy = listingRefundPolicy || fetchedListingPolicy;

  useEffect(() => {
    queueMicrotask(() => setMountNowMs(Date.now()));
  }, []);

  useEffect(() => {
    if (listingRefundPolicy) return;
    let active = true;
    void supabase
      .from('listings')
      .select('payment_refund_policy')
      .eq('id', listingId)
      .maybeSingle()
      .then(({ data }) => {
        if (!active || !data) return;
        const val = (data as { payment_refund_policy?: string | null })
          .payment_refund_policy;
        if (typeof val === 'string') setFetchedListingPolicy(val);
      });
    return () => {
      active = false;
    };
  }, [listingId, listingRefundPolicy]);

  // Basket: productId -> qty
  const [cart, setCart] = useState<Record<string, number>>({});
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [activeVideoProduct, setActiveVideoProduct] =
    useState<StorefrontProductItem | null>(null);
  // v38d: Android back / swipe-back closes the active sheet (LIFO modal back stack).
  useModalLock(Boolean(isCheckoutOpen || activeVideoProduct), () => {
    if (activeVideoProduct) {
      setActiveVideoProduct(null);
      return;
    }
    setIsCheckoutOpen(false);
  });
  const allowPickNDrop = Boolean(profile.allow_pick_n_drop && canDispatchPnd);
  const [handoverMode, setHandoverMode] = useState<ShopHandoverMode>(
    profile.allow_counter_pickup || !allowPickNDrop
      ? 'counter_pickup'
      : 'pick_n_drop'
  );
  const [paymentRail, setPaymentRail] = useState<CommercePaymentRail>(
    canPayUpi ? 'platform_escrow' : 'direct_counter'
  );
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [dropoffCoords, setDropoffCoords] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [customerNote, setCustomerNote] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeIntent, setActiveIntent] = useState<PaymentIntentRecord | null>(
    null
  );
  const [pendingOrderDraft, setPendingOrderDraft] = useState<{
    order: ShopOrder;
    pickupOtp: string;
  } | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<{
    order: ShopOrder;
    pickupOtp: string;
    shopUpi?: { upiId: string; payeeName: string; verified: boolean } | null;
  } | null>(null);
  const [copiedOtp, setCopiedOtp] = useState(false);
  const [cartRestoredForScope, setCartRestoredForScope] = useState<string | null>(
    null
  );
  const [cartSwitchConflict, setCartSwitchConflict] = useState<{
    conflict: PersistedCartSnapshot;
    pendingProductId: string;
    pendingDelta: number;
  } | null>(null);

  const prevShopUserIdRef = React.useRef<string>(user?.id || '');
  useEffect(() => {
    const nextUserId = user?.id || '';
    const prevUserId = prevShopUserIdRef.current;
    prevShopUserIdRef.current = nextUserId;

    if (nextUserId && !prevUserId) {
      setErrorMsg((prev) => (prev && /sign in/i.test(prev) ? null : prev));
      const merged = mergeGuestCartOnSignIn(nextUserId);
      if (merged && merged.kind === 'shop' && merged.listingId === listingId) {
        setCart(merged.shopItems);
        if (merged.note) setCustomerNote((prev) => prev || merged.note);
      }
      setCartRestoredForScope(`${listingId}:${nextUserId}`);
    } else if (!nextUserId && prevUserId) {
      setIsCheckoutOpen(false);
      setActiveIntent(null);
      setPendingOrderDraft(null);
      setConfirmedOrder(null);
      setCart({});
      setCartCount(0);
      clearPersistedCart(prevUserId, listingId);
      setDropoffAddress('');
      setDropoffCoords(null);
      setCustomerNote('');
      setErrorMsg(null);
      setCartRestoredForScope(`${listingId}:guest`);
    }
  }, [user?.id, listingId]);

  // Hydrate persisted shop cart on mount / listing change
  useEffect(() => {
    if (!isHydrated) return;
    const scopeKey = `${listingId}:${user?.id || 'guest'}`;
    if (cartRestoredForScope === scopeKey) return;
    const snap = user?.id
      ? mergeGuestCartOnSignIn(user.id) || readPersistedCart(user.id)
      : readPersistedCart(null);
    if (snap && snap.kind === 'shop' && snap.listingId === listingId) {
      setCart(snap.shopItems);
      if (snap.note) setCustomerNote((prev) => prev || snap.note);
    }
    setCartRestoredForScope(scopeKey);
  }, [isHydrated, listingId, user?.id, cartRestoredForScope]);

  // Persist shop cart whenever quantities or note change after initial restore
  useEffect(() => {
    if (!isHydrated) return;
    const scopeKey = `${listingId}:${user?.id || 'guest'}`;
    if (cartRestoredForScope !== scopeKey) return;
    writePersistedCart(user?.id ?? null, {
      kind: 'shop',
      listingId,
      listingTitle,
      shopItems: cart,
      restaurantLines: [],
      note: customerNote,
    });
  }, [
    isHydrated,
    cartRestoredForScope,
    listingId,
    listingTitle,
    user?.id,
    cart,
    customerNote,
  ]);

  const isBusyPaused = Boolean(
    mountNowMs > 0 &&
      profile.busy_until &&
      !Number.isNaN(Date.parse(profile.busy_until)) &&
      Date.parse(profile.busy_until) > mountNowMs
  );
  const canOrderOnline =
    isModuleEnabled &&
    hasActiveEntitlement &&
    profile.is_accepting_orders &&
    !isBusyPaused &&
    !isTemporarilyClosed;

  // Pass V9-B & v21b & Phase I-1: Deep-link ?item=<id> / ?product=<id> / #product-<id> smooth scroll + highlight
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const hashId = window.location.hash.startsWith('#product-')
      ? decodeURIComponent(window.location.hash.slice('#product-'.length)).trim()
      : '';
    const itemParam =
      params.get('product')?.trim() ||
      params.get('item')?.trim() ||
      hashId;
    const checkoutParam = params.get('checkout')?.trim().toLowerCase();
    if (!itemParam) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setHighlightedItemId(itemParam);
      if (checkoutParam === 'upi' && canOrderOnline) {
        setCart((prev) => (prev[itemParam] ? prev : { ...prev, [itemParam]: 1 }));
        setPaymentRail('platform_escrow');
        setIsCheckoutOpen(true);
      }
    });
    const el =
      document.getElementById(`product-${itemParam}`) ||
      document.querySelector<HTMLElement>(
        `[data-item-id="${CSS.escape(itemParam)}"]`
      );
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const timer = window.setTimeout(() => {
      if (active) setHighlightedItemId(null);
    }, 2800);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [canOrderOnline]);

  // v38d: Escape closes the checkout sheet or product video modal.
  useEffect(() => {
    if ((!isCheckoutOpen && !activeVideoProduct) || typeof window === 'undefined') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (activeVideoProduct) {
        setActiveVideoProduct(null);
        return;
      }
      if (!isSubmitting) setIsCheckoutOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCheckoutOpen, activeVideoProduct, isSubmitting]);

  const categoryTags = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      if (p.shop_category_tag?.trim()) set.add(p.shop_category_tag.trim());
    }
    return Array.from(set);
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (inStockOnly && !p.in_stock) return false;
      if (selectedTag !== 'all' && p.shop_category_tag !== selectedTag) {
        return false;
      }
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q) ||
        (p.shop_category_tag || '').toLowerCase().includes(q)
      );
    });
  }, [products, searchQuery, selectedTag, inStockOnly]);

  const cartEntries = useMemo(() => {
    const map = new Map(products.map((p) => [p.id, p]));
    return Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => ({ product: map.get(id), qty }))
      .filter(
        (e): e is { product: StorefrontProductItem; qty: number } =>
          Boolean(e.product)
      );
  }, [cart, products]);

  const totalItems = cartEntries.reduce((s, e) => s + e.qty, 0);
  useEffect(() => {
    setCartCount(totalItems);
  }, [totalItems]);

  const isStorefrontDirty =
    !confirmedOrder &&
    (totalItems > 0 ||
      Boolean(pendingOrderDraft) ||
      customerNote.trim().length > 0 ||
      dropoffAddress.trim().length > 0);
  useEffect(() => {
    setActionDirty(isStorefrontDirty);
    return () => setActionDirty(false);
  }, [isStorefrontDirty, setActionDirty]);

  // v38d: while the floating cart bar is mounted, flag <html> so the AssistantWidget
  // launcher (z-[55], docks on either edge near the bottom) hides instead of covering it.
  const isFloatingCartVisible = canOrderOnline && totalItems > 0;
  useEffect(() => {
    if (embedded || !isFloatingCartVisible || typeof document === 'undefined') return;
    const root = document.documentElement;
    root.setAttribute('data-floating-cart-open', 'true');
    return () => {
      root.removeAttribute('data-floating-cart-open');
    };
  }, [embedded, isFloatingCartVisible]);

  const subtotalInr = cartEntries.reduce(
    (s, e) => s + e.product.price * e.qty,
    0
  );
  const effectiveHandoverMode: ShopHandoverMode = allowPickNDrop
    ? handoverMode
    : 'counter_pickup';

  const deliveryEst = useMemo(() => {
    if (effectiveHandoverMode !== 'pick_n_drop') return { distanceKm: 0, deliveryFeeInr: 0 };
    const lat = dropoffCoords?.lat ?? listingLat + 0.008;
    const lng = dropoffCoords?.lng ?? listingLng + 0.008;
    return estimateLocalDeliveryFee(listingLat, listingLng, lat, lng);
  }, [effectiveHandoverMode, dropoffCoords, listingLat, listingLng]);

  const packagingFeeInr = Math.max(0, Number(profile.packaging_fee_inr || 0));
  const totalAmountInr =
    subtotalInr + packagingFeeInr + deliveryEst.deliveryFeeInr;

  const directPayMax = Number(profile.payment_policy?.direct_pay_max_inr ?? 500);
  const forcesEscrow =
    canPayUpi &&
    (escrowRequired ||
      effectiveHandoverMode === 'pick_n_drop' ||
      !profile.payment_policy?.allow_direct_pay ||
      totalAmountInr > directPayMax ||
      !canPayManual);

  const effectiveRail: CommercePaymentRail = !canPayUpi
    ? 'direct_counter'
    : forcesEscrow
      ? 'platform_escrow'
      : !canPayManual && paymentRail === 'direct_counter'
        ? 'platform_escrow'
        : paymentRail;

  const meetsMinOrder = subtotalInr >= Number(profile.min_order_inr || 0);

  const applyQtyDelta = (productId: string, delta: number) => {
    setCart((prev) => {
      const next = Math.max(0, Math.min(50, (prev[productId] || 0) + delta));
      if (next === 0) {
        const clone = { ...prev };
        delete clone[productId];
        return clone;
      }
      return { ...prev, [productId]: next };
    });
  };

  const adjustQty = (productId: string, delta: number) => {
    if (delta > 0 && totalItems === 0) {
      const conflict = getConflictingCartListing(user?.id ?? null, listingId);
      if (conflict) {
        setCartSwitchConflict({
          conflict,
          pendingProductId: productId,
          pendingDelta: delta,
        });
        return;
      }
    }
    applyQtyDelta(productId, delta);
  };

  const handleConfirmSwitchShopCart = () => {
    if (!cartSwitchConflict) return;
    const { conflict, pendingProductId, pendingDelta } = cartSwitchConflict;
    if (conflict.listingId && !isSaved('listing', conflict.listingId)) {
      void toggleSave('listing', conflict.listingId);
    }
    clearPersistedCart(user?.id ?? null);
    setCartSwitchConflict(null);
    applyQtyDelta(pendingProductId, pendingDelta);
  };

  const handleUseCurrentLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    setStatus('locating', 'Detecting dropoff location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setDropoffCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        if (!dropoffAddress.trim()) {
          setDropoffAddress(`Near ${listingLocality} (GPS pinned)`);
        }
        setStatus('success', 'Dropoff location pinned');
      },
      () => {
        setStatus('error', 'Could not detect GPS location');
      }
    );
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!user) {
      setErrorMsg('Please sign in to place your order.');
      return;
    }
    if (!meetsMinOrder) {
      setErrorMsg(`Minimum order amount is ₹${profile.min_order_inr}.`);
      return;
    }
    if (effectiveHandoverMode === 'pick_n_drop' && !dropoffAddress.trim()) {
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
    setStatus('saving', 'Placing shop order...');

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Please sign in again.');

      const res = await fetch('/api/commerce/shop-orders/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          listingId,
          items: cartEntries.map((c) => ({
            productId: c.product.id,
            qty: c.qty,
          })),
          handoverMode: effectiveHandoverMode,
          paymentRail: effectiveRail,
          dropoffAddress:
            effectiveHandoverMode === 'pick_n_drop'
              ? dropoffAddress.trim()
              : undefined,
          dropoffLat: dropoffCoords?.lat,
          dropoffLng: dropoffCoords?.lng,
          customerNote: customerNote.trim() || undefined,
          promoCode: appliedPromoCode || undefined,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        order?: ShopOrder;
        paymentIntent?: PaymentIntentRecord;
        pickupOtp?: string;
        shopUpi?: { upiId: string; payeeName: string; verified: boolean } | null;
        error?: string;
      };

      if (!res.ok || !json.order) {
        throw new Error(json.error || 'Could not place shop order.');
      }

      const otp = json.pickupOtp || json.order.pickup_otp_display_for_customer || '----';
      setIsCheckoutOpen(false);
      setCart({});
      setCartCount(0);
      clearPersistedCart(user?.id ?? null, listingId);
      emitBadgesRefresh('shop_order_placed');

      if (json.paymentIntent) {
        setPendingOrderDraft({ order: json.order, pickupOtp: otp });
        setActiveIntent(json.paymentIntent);
        setStatus('idle');
      } else {
        setConfirmedOrder({
          order: json.order,
          pickupOtp: otp,
          shopUpi: json.shopUpi,
        });
        setStatus('success', 'Order confirmed!');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Order failed.';
      setErrorMsg(msg);
      setStatus('error', 'Order failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section
      data-testid="shop-storefront-client"
      className={
        embedded
          ? 'w-full min-w-0 max-w-none overflow-x-hidden rounded-2xl border border-sky-500/30 bg-[var(--ps-surface)] p-3 sm:p-4 shadow-xs space-y-3'
          : 'rounded-2xl border border-sky-500/30 bg-[var(--ps-surface)] p-3 sm:p-5 shadow-xs space-y-4'
      }
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-700 dark:text-sky-300">
            <ShoppingBag className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
                Storefront Catalogue
              </h2>
              {profile.store_verified && (
                <span className="inline-flex items-center gap-0.5 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-bold text-blue-700 dark:text-blue-300">
                  <BadgeCheck className="h-3 w-3" />
                  Verified Store
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                  canOrderOnline
                    ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                }`}
              >
                <Clock className="h-3 w-3" />
                {canOrderOnline
                  ? `Open · ~${profile.prep_time_mins}m prep`
                  : isTemporarilyClosed
                    ? temporaryClosedLabel || 'Temporarily Closed'
                    : !hasActiveEntitlement
                      ? 'Showcase Only'
                      : 'Ordering Paused'}
              </span>
            </div>
            <p className="text-xs text-[var(--ps-text-muted)]">
              {profile.allow_counter_pickup && 'Counter Pickup'}
              {profile.allow_counter_pickup && profile.allow_pick_n_drop && ' · '}
              {profile.allow_pick_n_drop && 'Pick N Drop Delivery'}
              {profile.min_order_inr > 0 && ` · Min order ₹${profile.min_order_inr}`}
            </p>
          </div>
        </div>
      </div>

      {/* Confirmed Order Card */}
      {confirmedOrder && (
        <div
          data-testid="shop-order-confirmed-card"
          className="rounded-2xl border border-emerald-500/35 bg-emerald-500/8 p-4 space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-extrabold text-[var(--ps-text)]">
                  Order Confirmed ·{' '}
                  <span className="font-mono">{confirmedOrder.order.order_code}</span>
                </p>
                <p className="text-xs text-[var(--ps-text-muted)]">
                  Share this 4-digit Pickup OTP at the counter (or with your rider).
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-[var(--ps-surface)] px-3 py-1.5">
              <KeyRound className="h-4 w-4 text-emerald-600" />
              <span className="font-mono text-lg font-black tracking-[0.2em]">
                {confirmedOrder.pickupOtp}
              </span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(confirmedOrder.pickupOtp);
                  setCopiedOtp(true);
                  window.setTimeout(() => setCopiedOtp(false), 1500);
                }}
                className="text-emerald-700 dark:text-emerald-300"
              >
                {copiedOtp ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          {confirmedOrder.shopUpi && (
            <p className="text-xs text-[var(--ps-text)]">
              Direct Shop UPI:{' '}
              <strong className="font-mono">{confirmedOrder.shopUpi.upiId}</strong>{' '}
              ({confirmedOrder.shopUpi.payeeName})
            </p>
          )}

          <Link
            href="/activity?tab=commerce"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white"
          >
            <span>Track in My Activity</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* Search & Filters (Subscribed) */}
      {hasActiveEntitlement && (
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search items in this store…"
              aria-label="Search items in this store"
              className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>
          {/* v38d: In Stock toggle + horizontally scrollable category chips (single row) */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              role="switch"
              aria-checked={inStockOnly}
              onClick={() => setInStockOnly((v) => !v)}
              data-testid="shop-in-stock-toggle"
              className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                inStockOnly
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
              }`}
            >
              {inStockOnly ? (
                <Check className="h-3 w-3" aria-hidden="true" />
              ) : (
                <Package className="h-3 w-3 text-[var(--ps-text-muted)]" aria-hidden="true" />
              )}
              <span>In Stock Only</span>
            </button>
            {categoryTags.length > 0 && (
              <>
                <span aria-hidden="true" className="h-5 w-px shrink-0 bg-[var(--ps-border)]" />
                <div
                  role="group"
                  aria-label="Filter by category"
                  data-testid="shop-category-chips"
                  className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar"
                >
                  {['all', ...categoryTags].map((tag) => {
                    const active = selectedTag === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelectedTag(tag)}
                        className={`inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        {tag === 'all' ? 'All' : tag}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* v38d: compact catalogue rows (max 8 read-only if !hasActiveEntitlement) */}
      {(() => {
        const visibleProducts = hasActiveEntitlement
          ? filteredProducts
          : products.slice(0, 8);
        if (visibleProducts.length === 0) {
          return (
            <p
              data-testid="shop-catalogue-empty"
              className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 py-6 text-center text-xs text-[var(--ps-text-muted)]"
            >
              {products.length === 0
                ? 'This store has not published catalogue items yet.'
                : 'No items match your filters.'}
            </p>
          );
        }
        return (
          <ul
            data-testid="shop-catalogue-list"
            className="divide-y divide-[var(--ps-border)] overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]"
          >
            {visibleProducts.map((prod) => {
              const qty = cart[prod.id] || 0;
              const unitText = prod.unit_label || prod.unit || 'Unit';
              const stockText = formatStockLabel(prod);
              const prodSaved = isSaved('product', prod.id);
              const hasProductVideo = Boolean(
                canShowYouTube && parseYouTubeVideoId(prod.youtube_url)
              );
              return (
                <li
                  key={prod.id}
                  id={`product-${prod.id}`}
                  data-item-id={prod.id}
                  className={`flex items-center gap-2.5 px-2.5 sm:px-3 py-2 transition-colors duration-300 ${
                    highlightedItemId === prod.id
                      ? 'bg-[var(--ps-accent)]/10 ring-2 ring-inset ring-[var(--ps-accent)]'
                      : ''
                  }`}
                >
                  <div className={!prod.in_stock ? 'opacity-60' : ''}>
                    <StorefrontThumb src={prod.image_url} title={prod.title} />
                  </div>

                  <div className={`min-w-0 flex-1 ${!prod.in_stock ? 'opacity-70' : ''}`}>
                    <p
                      className="truncate text-xs font-extrabold text-[var(--ps-text)]"
                      title={prod.description ? `${prod.title} — ${prod.description}` : prod.title}
                    >
                      {prod.title}
                    </p>
                    <p className="truncate text-[11px] font-medium text-[var(--ps-text-muted)]">
                      <span>{unitText}</span>
                      <span aria-hidden="true"> · </span>
                      <span
                        className={
                          prod.in_stock
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-rose-700 dark:text-rose-300'
                        }
                      >
                        {stockText}
                      </span>
                    </p>
                    <p className="font-mono text-xs font-extrabold text-[var(--ps-text)] tabular-nums">
                      {formatPriceOrRequest(prod.price)}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {hasProductVideo && (
                      <button
                        type="button"
                        onClick={() => setActiveVideoProduct(prod)}
                        aria-label={`Watch video for ${prod.title}`}
                        title="Watch product video"
                        data-testid={`video-shop-item-${prod.id}`}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 text-[11px] font-bold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300 transition-colors cursor-pointer"
                      >
                        <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                        <span className="hidden sm:inline">Video</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void toggleSave('product', prod.id)}
                      aria-label={prodSaved ? `Remove ${prod.title} from saved` : `Save ${prod.title}`}
                      title={prodSaved ? 'Saved' : 'Save item'}
                      data-testid={`save-shop-item-${prod.id}`}
                      className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg transition-colors cursor-pointer ${
                        prodSaved
                          ? 'text-[var(--ps-accent)]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-accent)]'
                      }`}
                    >
                      <Bookmark
                        className={`h-3.5 w-3.5 ${prodSaved ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                    <ShareButton
                      compact
                      title={prod.title}
                      subtitle={listingTitle}
                      text={`${prod.title} (${formatPriceOrRequest(prod.price)}) at ${listingTitle} on DD oodle`}
                      url={`/listing/${encodeURIComponent(listingId)}?tab=catalogue&product=${encodeURIComponent(prod.id)}&item=${encodeURIComponent(prod.id)}#product-${encodeURIComponent(prod.id)}`}
                      imageUrl={prod.image_url || null}
                      categoryLabel={prod.shop_category_tag || 'Shop Item'}
                      verticalBadge="Local Shop"
                      locality={listingLocality}
                      priceLabel={formatPriceOrRequest(prod.price)}
                      label={`Share ${prod.title}`}
                      testId={`share-shop-item-${prod.id}`}
                    />
                    {canDispatchPnd && qty === 0 && (
                      <Link
                        href={`/explore?mode=pick_n_drop&pickupListingId=${encodeURIComponent(listingId)}&itemId=${encodeURIComponent(prod.id)}&itemTitle=${encodeURIComponent(prod.title)}&serviceType=parcel`}
                        title={`Pick N Drop ${prod.title}`}
                        aria-label={`Book Pick N Drop for ${prod.title}`}
                        data-testid={`pnd-shop-item-${prod.id}`}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-accent)] transition-colors"
                      >
                        <Truck className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    )}
                    {canOrderOnline &&
                      (!prod.in_stock ? (
                        <span className="inline-flex h-8 items-center px-1.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                          Sold out
                        </span>
                      ) : qty === 0 ? (
                        <button
                          type="button"
                          onClick={() => adjustQty(prod.id, 1)}
                          aria-label={`Add ${prod.title} to cart`}
                          data-testid={`shop-add-${prod.id}`}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] px-2.5 text-[11px] font-extrabold text-[var(--btn-primary-fg)] transition-opacity hover:opacity-90 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Add</span>
                        </button>
                      ) : (
                        <div
                          role="group"
                          aria-label={`${prod.title} quantity`}
                          className="inline-flex items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)]"
                        >
                          <button
                            type="button"
                            onClick={() => adjustQty(prod.id, -1)}
                            aria-label={`Decrease ${prod.title} quantity`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-l-lg text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                          >
                            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <span
                            aria-live="polite"
                            className="min-w-[20px] text-center font-mono text-xs font-extrabold tabular-nums text-[var(--ps-text)]"
                          >
                            {qty}
                          </span>
                          <button
                            type="button"
                            onClick={() => adjustQty(prod.id, 1)}
                            aria-label={`Increase ${prod.title} quantity`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-r-lg text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                  </div>
                </li>
              );
            })}
          </ul>
        );
      })()}

      {/* Free Basic Listing Call/Enquire Strip */}
      {!hasActiveEntitlement && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs">
          <span className="text-[var(--ps-text-muted)]">
            Showcase catalogue — call or enquire below to order directly from{' '}
            <strong className="text-[var(--ps-text)]">{listingTitle}</strong>.
          </span>
          {contactPhone && (
            <a
              href={`tel:${contactPhone.replace(/[^+\d]/g, '')}`}
              className="inline-flex h-8 sm:h-9 items-center gap-1.5 rounded-lg bg-sky-600 px-3 text-xs font-bold text-white"
            >
              <Phone className="h-3.5 w-3.5" />
              <span>Call Store</span>
            </a>
          )}
        </div>
      )}

      {/* v38d: floating cart bar — sits above the portrait BottomNav (56px incl. safe area;
          bar bottom = 4rem + safe area, so it clears it); in landscape (no bottom nav) it drops
          to the viewport edge, and on compact landscape (<1024px) it is inset past the 78px
          vertical nav rail. While mounted it sets html[data-floating-cart-open] so the
          AssistantWidget launcher hides instead of covering View Cart. Opens the existing checkout. */}
      {isFloatingCartVisible && (
        <div
          data-testid="shop-floating-cart-bar"
          className={
            embedded
              ? 'sticky bottom-2 z-20 flex w-full justify-center'
              : 'pointer-events-none fixed inset-x-0 z-[45] flex justify-center px-3 bottom-[calc(4rem+env(safe-area-inset-bottom))] landscape:bottom-[calc(1rem+env(safe-area-inset-bottom))] [@media(orientation:landscape)_and_(max-width:1023px)]:pl-[90px]'
          }
        >
          <button
            type="button"
            onClick={() => setIsCheckoutOpen(true)}
            aria-label={`View cart: ${totalItems} ${totalItems === 1 ? 'item' : 'items'}, ${formatPriceOrRequest(subtotalInr)}`}
            className="pointer-events-auto flex min-h-[52px] w-full max-w-xl items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-950 px-4 py-2 text-left text-white shadow-xl transition-colors hover:bg-slate-900 cursor-pointer"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10">
                <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                <span className="absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-black text-white tabular-nums">
                  {totalItems}
                </span>
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs font-extrabold">
                  View Cart ·{' '}
                  {[
                    profile.allow_counter_pickup || !allowPickNDrop
                      ? 'Counter Pickup'
                      : null,
                    allowPickNDrop ? 'Pick N Drop' : null,
                  ]
                    .filter(Boolean)
                    .join(' / ')}
                </span>
                <span className="block truncate text-[10px] text-slate-200">
                  {meetsMinOrder
                    ? `${totalItems} ${totalItems === 1 ? 'item' : 'items'} in cart`
                    : `Add ₹${Math.ceil(profile.min_order_inr - subtotalInr).toLocaleString('en-IN')} more to meet min order`}
                </span>
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-sm font-extrabold tabular-nums">
              {formatPriceOrRequest(subtotalInr)}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </span>
          </button>
        </div>
      )}

      {/* Checkout Sheet Modal (z-[105]) */}
      {isHydrated &&
        isCheckoutOpen &&
        createPortal(
          <div
            onClick={() => !isSubmitting && setIsCheckoutOpen(false)}
            data-scroll-lock="true"
            className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4 backdrop-blur-xs overscroll-contain"
          >
            <form
              role="dialog"
              aria-modal="true"
              onSubmit={handlePlaceOrder}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[88vh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-4 shadow-2xl text-xs"
            >
              <div className="flex items-center justify-between border-b border-[var(--ps-border)] pb-2.5">
                <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                  Store Checkout · {listingTitle}
                </h3>
                <button
                  type="button"
                  aria-label="Close store checkout"
                  onClick={() => setIsCheckoutOpen(false)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Handover Mode Toggle */}
              <div className={`grid gap-2 ${allowPickNDrop ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {(profile.allow_counter_pickup || !allowPickNDrop) && (
                  <button
                    type="button"
                    onClick={() => setHandoverMode('counter_pickup')}
                    className={`h-9 rounded-lg border px-3 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      effectiveHandoverMode === 'counter_pickup'
                        ? 'border-sky-600 bg-sky-600 text-white'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                    }`}
                  >
                    <Store className="h-3.5 w-3.5" />
                    <span>Counter Pickup</span>
                  </button>
                )}
                {allowPickNDrop && (
                  <button
                    type="button"
                    onClick={() => setHandoverMode('pick_n_drop')}
                    className={`h-9 rounded-lg border px-3 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      effectiveHandoverMode === 'pick_n_drop'
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                    }`}
                  >
                    <Truck className="h-3.5 w-3.5" />
                    <span>Pick N Drop</span>
                  </button>
                )}
              </div>

              {effectiveHandoverMode === 'counter_pickup' && profile.pickup_instructions && (
                <p className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px] text-[var(--ps-text-muted)]">
                  <strong className="text-[var(--ps-text)]">Pickup:</strong>{' '}
                  {profile.pickup_instructions}
                </p>
              )}

              {effectiveHandoverMode === 'pick_n_drop' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[var(--ps-text)]">
                      Delivery Address *
                    </span>
                    <button
                      type="button"
                      onClick={handleUseCurrentLocation}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-600 hover:underline"
                    >
                      <Navigation className="h-3 w-3" />
                      <span>Use GPS</span>
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    value={dropoffAddress}
                    onChange={(e) => setDropoffAddress(e.target.value)}
                    placeholder="House no., Veng / Landmark, Street"
                    className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3"
                  />
                </div>
              )}

              {/* Dual-Rail Payment Selector */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[var(--ps-text)]">
                    Payment Method
                  </span>
                  {forcesEscrow && (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                      Online Pay Required (
                      {effectiveHandoverMode === 'pick_n_drop'
                        ? 'Rider Delivery'
                        : `> ₹${directPayMax}`}
                      )
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {canPayUpi && (
                    <button
                      type="button"
                      onClick={() => setPaymentRail('platform_escrow')}
                      className={`flex h-9 items-center justify-between rounded-lg border px-3 font-bold cursor-pointer ${
                        effectiveRail === 'platform_escrow'
                          ? 'border-emerald-600 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                        Protected Online Pay (UPI)
                      </span>
                      {effectiveRail === 'platform_escrow' && (
                        <Check className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  {(!forcesEscrow || !canPayUpi) && (
                    <>
                      {canPayManual && (
                        <button
                          type="button"
                          onClick={() => setPaymentRail('direct_counter')}
                          className={`flex h-9 items-center justify-between rounded-lg border px-3 font-bold cursor-pointer ${
                            effectiveRail === 'direct_counter'
                              ? 'border-sky-600 bg-sky-500/10'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                          }`}
                        >
                          <span>Pay at Counter</span>
                          {effectiveRail === 'direct_counter' && (
                            <Check className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                      {canPayUpi && profile.payment_policy?.shop_upi_id && (
                        <button
                          type="button"
                          onClick={() => setPaymentRail('direct_shop_upi')}
                          className={`flex h-9 items-center justify-between rounded-lg border px-3 font-bold cursor-pointer ${
                            effectiveRail === 'direct_shop_upi'
                              ? 'border-sky-600 bg-sky-500/10'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                          }`}
                        >
                          <span>Direct Shop UPI</span>
                          {effectiveRail === 'direct_shop_upi' && (
                            <Check className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </>
                  )}
                </div>
                {!canPayUpi && (
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Pay at Counter / direct settlement is available for this store.
                  </p>
                )}
              </div>

              <input
                type="text"
                value={customerNote}
                onChange={(e) => setCustomerNote(e.target.value)}
                placeholder="Optional note for shopkeeper…"
                className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3"
              />

              {/* Promo & Available Offers */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[var(--ps-text)]">
                    Offers &amp; Promo
                  </span>
                  {appliedPromoCode && (
                    <button
                      type="button"
                      onClick={() => setAppliedPromoCode(null)}
                      className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                    >
                      Remove ({appliedPromoCode})
                    </button>
                  )}
                </div>
                <AvailableOffersPicker
                  hubId={activeHub?.id || null}
                  listingId={listingId}
                  amountInr={subtotalInr}
                  appliedCode={appliedPromoCode}
                  onApplyCode={(code) => {
                    setAppliedPromoCode(code);
                  }}
                />
              </div>

              {/* Totals */}
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-[var(--ps-text-muted)]">
                    Items Subtotal ({totalItems})
                  </span>
                  <span className="font-mono font-bold">
                    ₹{Math.round(subtotalInr).toLocaleString('en-IN')}
                  </span>
                </div>
                {packagingFeeInr > 0 && (
                  <div className="flex justify-between">
                    <span className="text-[var(--ps-text-muted)]">
                      Packaging Fee
                    </span>
                    <span className="font-mono font-bold">
                      ₹{Math.round(packagingFeeInr).toLocaleString('en-IN')}
                    </span>
                  </div>
                )}
                {effectiveHandoverMode === 'pick_n_drop' && (
                  <div className="flex justify-between">
                    <span className="text-[var(--ps-text-muted)]">
                      Pick N Drop Delivery (~{deliveryEst.distanceKm} km)
                    </span>
                    <span className="font-mono font-bold">
                      ₹{Math.round(deliveryEst.deliveryFeeInr).toLocaleString('en-IN')}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-1.5 border-t border-[var(--ps-border)] text-sm font-extrabold">
                  <span>Total</span>
                  <span className="font-mono text-sky-700 dark:text-sky-300">
                    ₹{Math.round(totalAmountInr).toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              <CheckoutPolicyAcceptance
                listingTitle={listingTitle}
                listingPolicy={effectiveListingPolicy}
                items={cartEntries.map((c) => ({
                  name: c.product.title,
                  payment_refund_policy: c.product.payment_refund_policy,
                  use_custom_refund_policy: c.product.use_custom_refund_policy,
                }))}
                isNonEscrow={effectiveRail !== 'platform_escrow'}
                accepted={policyAccepted}
                onAcceptedChange={setPolicyAccepted}
              />

              {errorMsg && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-2.5 text-rose-700 dark:text-rose-300">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {!user ? (
                <button
                  type="button"
                  data-testid="shop-checkout-signin-btn"
                  onClick={() => {
                    if (typeof window !== 'undefined') {
                      window.dispatchEvent(
                        new CustomEvent('printswift:open-auth-modal')
                      );
                    }
                  }}
                  className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-sky-600 hover:bg-sky-700 font-bold text-white cursor-pointer"
                >
                  Sign In to Place Order
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={
                    isSubmitting ||
                    !meetsMinOrder ||
                    (effectiveRail !== 'platform_escrow' && !policyAccepted)
                  }
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-sky-600 hover:bg-sky-700 font-bold text-white disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Package className="h-4 w-4" />
                  )}
                  <span>
                    {effectiveRail === 'platform_escrow'
                      ? `Pay ₹${Math.round(totalAmountInr).toLocaleString('en-IN')} Online`
                      : 'Confirm Order'}
                  </span>
                </button>
              )}
            </form>
          </div>,
          document.body
        )}

      {/* UniversalPaymentModal (z-[90]) */}
      <UniversalPaymentModal
        open={Boolean(activeIntent)}
        intent={activeIntent}
        title={`Shop Order · ${listingTitle}`}
        subtitle={
          pendingOrderDraft
            ? `Order ${pendingOrderDraft.order.order_code}`
            : listingLocality
        }
        onSubmitted={() => {
          setActiveIntent(null);
          if (pendingOrderDraft) {
            setConfirmedOrder({
              order: pendingOrderDraft.order,
              pickupOtp: pendingOrderDraft.pickupOtp,
            });
            setPendingOrderDraft(null);
          }
        }}
        onClose={() => setActiveIntent(null)}
      />

      {/* Product Video Facade Modal (z-[96]) */}
      {isHydrated &&
        activeVideoProduct &&
        activeVideoProduct.youtube_url &&
        createPortal(
          <div
            onClick={() => setActiveVideoProduct(null)}
            data-scroll-lock="true"
            className="fixed inset-0 z-[96] flex items-end sm:items-center justify-center bg-slate-950/75 p-0 sm:p-4 backdrop-blur-xs overscroll-contain"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Product video for ${activeVideoProduct.title}`}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg max-h-[88vh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <Youtube className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                  <h3 className="truncate text-sm font-extrabold text-[var(--ps-text)]">
                    {activeVideoProduct.title}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close product video"
                  onClick={() => setActiveVideoProduct(null)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <YouTubeFacadePlayer
                url={activeVideoProduct.youtube_url}
                title={activeVideoProduct.title}
                compact
              />
              {activeVideoProduct.description && (
                <p className="text-xs text-[var(--ps-text-muted)]">
                  {activeVideoProduct.description}
                </p>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Phase C-1: Single-Shop-Per-Checkout guard */}
      <ConfirmDialog
        isOpen={Boolean(cartSwitchConflict)}
        title={`Switch cart to ${listingTitle}?`}
        description={
          cartSwitchConflict
            ? `Your cart has items from ${cartSwitchConflict.conflict.listingTitle}. Switch cart to ${listingTitle} (saving ${cartSwitchConflict.conflict.listingTitle} to Saved) or keep ${cartSwitchConflict.conflict.listingTitle}?`
            : undefined
        }
        confirmLabel={`Switch to ${listingTitle}`}
        cancelLabel={
          cartSwitchConflict
            ? `Keep ${cartSwitchConflict.conflict.listingTitle}`
            : 'Keep Existing Cart'
        }
        variant="warning"
        onConfirm={handleConfirmSwitchShopCart}
        onCancel={() => setCartSwitchConflict(null)}
      />
    </section>
  );
}

export default ShopStorefrontClient;
