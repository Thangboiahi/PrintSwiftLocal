'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { ShareButton } from '@/components/ui/ShareButton';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import { PhoneInput, isValidCountryPhone } from '@/components/ui/PhoneInput';

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const istMs = date.getTime() + 330 * 60 * 1000;
  const d = new Date(istMs);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
import { createPortal } from 'react-dom';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  Bookmark,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Flame,
  KeyRound,
  Loader2,
  Minus,
  Navigation,
  Phone,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Store,
  Truck,
  UtensilsCrossed,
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
import { DietIndicatorSquare } from '@/components/verticals/restaurants/RestaurantSummaryModal';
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
  ListingRestaurantProfile,
  MenuDietType,
  MenuMealSlot,
  RestaurantFulfillmentMode,
  RestaurantMenuItem,
  RestaurantOrder,
  RestaurantTableReservation,
} from '@/lib/commerce/types';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import type { PaymentIntentRecord } from '@/lib/payments/types';
import { useAuth } from '@/lib/store';
import { supabase } from '@/lib/supabase/client';
import { emitBadgesRefresh, setCartCount } from '@/lib/badges/badge-bus';
import { formatPriceOrRequest } from '@/lib/verticals/listing-vertical-config';

function MenuDishThumb({ src, name }: { src: string | null | undefined; name: string }) {
  const [failed, setFailed] = useState(false);
  const url = src?.trim() || '';
  if (!url || failed) {
    return (
      <div
        aria-hidden="true"
        data-testid="menu-dish-thumb-ddoodle-fallback"
        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]"
      >
        <DDoodleLogo variant="icon" size={24} />
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt={name}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-12 w-12 shrink-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] object-cover"
    />
  );
}

export interface RestaurantMenuClientProps {
  listingId: string;
  listingTitle: string;
  listingLocality: string;
  listingLat: number;
  listingLng: number;
  contactPhone: string | null;
  profile: ListingRestaurantProfile;
  menuItems: RestaurantMenuItem[];
  hasActiveEntitlement: boolean;
  isModuleEnabled: boolean;
  canPayUpi?: boolean;
  canPayManual?: boolean;
  canDispatchPnd?: boolean;
  canBookTable?: boolean;
  escrowRequired?: boolean;
  listingRefundPolicy?: string | null;
  isTemporarilyClosed?: boolean;
  temporaryClosedLabel?: string | null;
  /** UniversalActionHost entry view: 'reserve' auto-opens the table reservation modal. */
  initialView?: 'menu' | 'reserve' | null;
  /** Whether parent listing is entitled to display public YouTube dish videos. */
  canShowYouTube?: boolean;
  /** Compact embedded mode inside Explore drawer, Fullscreen HUD, or UniversalActionModal. */
  embedded?: boolean;
}

interface CartDishLine {
  lineKey: string;
  menuItem: RestaurantMenuItem;
  variantKey: string | null;
  variantLabel: string | null;
  addonKeys: string[];
  addonLabels: string[];
  unitPriceInr: number;
  qty: number;
}

export function RestaurantMenuClient({
  listingId,
  listingTitle,
  listingLocality,
  listingLat,
  listingLng,
  contactPhone,
  profile,
  menuItems,
  hasActiveEntitlement,
  isModuleEnabled,
  canPayUpi = true,
  canPayManual = true,
  canDispatchPnd = true,
  canBookTable = true,
  escrowRequired = false,
  listingRefundPolicy = null,
  isTemporarilyClosed = false,
  temporaryClosedLabel = null,
  initialView = null,
  canShowYouTube = false,
  embedded = false,
}: RestaurantMenuClientProps) {
  const { user, fullName, phone: authPhone } = useAuth();
  const { setStatus } = useAppStatus();
  const { setActionDirty } = useUniversalAction();
  const { isSaved, toggleSave } = useSavedInterests();

  const [searchQuery, setSearchQuery] = useState('');
  const [dietFilter, setDietFilter] = useState<'all' | MenuDietType>('all');
  const [mealFilter, setMealFilter] = useState<'all' | MenuMealSlot>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const [cartLines, setCartLines] = useState<CartDishLine[]>([]);
  const [cartRestoredForScope, setCartRestoredForScope] = useState<string | null>(
    null
  );
  const [cartSwitchConflict, setCartSwitchConflict] = useState<{
    conflict: PersistedCartSnapshot;
    pendingAction: () => void;
  } | null>(null);

  // Customize Dish Modal (z-[105])
  const [customizingItem, setCustomizingItem] =
    useState<RestaurantMenuItem | null>(null);
  const [selectedVariantKey, setSelectedVariantKey] = useState<string>('');
  const [selectedAddonKeys, setSelectedAddonKeys] = useState<string[]>([]);

  const allowPickNDrop = Boolean(profile.allow_pick_n_drop && canDispatchPnd);
  const allowTableBooking = Boolean(
    profile.allow_table_booking && canBookTable && !isTemporarilyClosed
  );

  // Checkout Modal (z-[105])
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [fulfillmentMode, setFulfillmentMode] =
    useState<RestaurantFulfillmentMode>(
      profile.allow_takeaway || !allowPickNDrop ? 'takeaway' : 'pick_n_drop'
    );
  const [paymentRail, setPaymentRail] = useState<CommercePaymentRail>(
    canPayUpi ? 'platform_escrow' : 'direct_counter'
  );
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [dropoffCoords, setDropoffCoords] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const { activeHub } = useAppConfig();
  const [appliedPromoCode, setAppliedPromoCode] = useState<string | null>(null);
  // v40-S1: table QR (/q/t/<listing>/<n> → ?table=<n>) turns the order into online dine-in.
  const [scannedTable, setScannedTable] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = new URLSearchParams(window.location.search).get('table');
    if (t && /^[A-Za-z0-9][A-Za-z0-9 -]{0,11}$/.test(t.trim())) setScannedTable(t.trim());
  }, []);
  const [cookingInstructions, setCookingInstructions] = useState('');
  const [fetchedListingPolicy, setFetchedListingPolicy] = useState<string | null>(
    null
  );
  const [policyAccepted, setPolicyAccepted] = useState(false);
  const effectiveListingPolicy = listingRefundPolicy || fetchedListingPolicy;
  const [isSubmitting, setIsSubmitting] = useState(false);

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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeIntent, setActiveIntent] = useState<PaymentIntentRecord | null>(
    null
  );
  const [pendingOrderDraft, setPendingOrderDraft] = useState<{
    order: RestaurantOrder;
    pickupOtp: string;
  } | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<{
    order: RestaurantOrder;
    pickupOtp: string;
  } | null>(null);
  const [copiedOtp, setCopiedOtp] = useState(false);

  const isHydrated = useHydrated();
  // Table Reservation Modal (z-[105])
  const [isTableModalOpen, setIsTableModalOpen] = useState(false);
  const [activeVideoDish, setActiveVideoDish] =
    useState<RestaurantMenuItem | null>(null);

  useModalLock(
    Boolean(
      customizingItem || isCheckoutOpen || isTableModalOpen || activeVideoDish
    ),
    () => {
      if (activeVideoDish) {
        setActiveVideoDish(null);
      } else if (customizingItem) {
        setCustomizingItem(null);
      } else if (isTableModalOpen) {
        setIsTableModalOpen(false);
      } else if (isCheckoutOpen && !isSubmitting) {
        setIsCheckoutOpen(false);
      }
    }
  );

  useEffect(() => {
    if (!activeVideoDish || typeof window === 'undefined') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setActiveVideoDish(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeVideoDish]);
  const [partySize, setPartySize] = useState(2);
  const [reservedFor, setReservedFor] = useState('');
  const [guestName, setGuestName] = useState(fullName || '');
  const [guestPhone, setGuestPhone] = useState('');
  const [specialRequest, setSpecialRequest] = useState('');
  const [diningPref, setDiningPref] = useState('');
  const [isSubmittingTable, setIsSubmittingTable] = useState(false);
  const [tableConfirmed, setTableConfirmed] =
    useState<RestaurantTableReservation | null>(null);
  const [tableError, setTableError] = useState<string | null>(null);
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(null);
  const [mountNowMs, setMountNowMs] = useState<number>(0);

  useEffect(() => {
    queueMicrotask(() => {
      const now = Date.now();
      setMountNowMs(now);
      setReservedFor(
        (prev) => prev || toLocalDateTimeInputValue(new Date(now + 2 * 60 * 60 * 1000))
      );
    });
  }, []);

  // Pass V9-B & Phase I-1: Deep-link ?item=<dishId> / ?dish=<dishId> / #dish-<dishId> smooth scroll + highlight
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const hashId = window.location.hash.startsWith('#dish-')
      ? decodeURIComponent(window.location.hash.slice('#dish-'.length)).trim()
      : '';
    const itemParam =
      params.get('dish')?.trim() ||
      params.get('item')?.trim() ||
      hashId;
    if (!itemParam) return;
    let active = true;
    queueMicrotask(() => {
      if (active) setHighlightedItemId(itemParam);
    });
    const el =
      document.getElementById(`dish-${itemParam}`) ||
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
  }, []);

  // Open table modal automatically on #reserve-table hash
  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      (window.location.hash === '#reserve-table' || initialView === 'reserve') &&
      allowTableBooking
    ) {
      let active = true;
      queueMicrotask(() => {
        if (active) setIsTableModalOpen(true);
      });
      return () => {
        active = false;
      };
    }
  }, [allowTableBooking, initialView]);

  const prevRestaurantUserIdRef = React.useRef<string>(user?.id || '');

  useEffect(() => {
    if (fullName) {
      let active = true;
      queueMicrotask(() => {
        if (active) setGuestName((prev) => prev || fullName);
      });
      return () => {
        active = false;
      };
    }
  }, [fullName]);

  useEffect(() => {
    if (authPhone) {
      let active = true;
      queueMicrotask(() => {
        if (active) setGuestPhone((prev) => prev || authPhone);
      });
      return () => {
        active = false;
      };
    }
  }, [authPhone]);

  useEffect(() => {
    const nextUserId = user?.id || '';
    const prevUserId = prevRestaurantUserIdRef.current;
    prevRestaurantUserIdRef.current = nextUserId;

    if (!nextUserId) {
      if (prevUserId) {
        setIsCheckoutOpen(false);
        setIsTableModalOpen(false);
        setActiveIntent(null);
        setPendingOrderDraft(null);
        setConfirmedOrder(null);
        setTableConfirmed(null);
        setCartLines([]);
        setCartCount(0);
        clearPersistedCart(prevUserId, listingId);
        setDropoffAddress('');
        setDropoffCoords(null);
        setCookingInstructions('');
        setGuestName('');
        setGuestPhone('');
        setSpecialRequest('');
        setDiningPref('');
        setErrorMsg(null);
        setTableError(null);
        setCartRestoredForScope(`${listingId}:guest`);
      }
      return;
    }

    if (!prevUserId) {
      setErrorMsg((prev) => (prev && /sign in/i.test(prev) ? null : prev));
      setTableError((prev) => (prev && /sign in/i.test(prev) ? null : prev));
      const merged = mergeGuestCartOnSignIn(nextUserId);
      if (merged && merged.kind === 'restaurant' && merged.listingId === listingId) {
        const byId = new Map(menuItems.map((m) => [m.id, m]));
        const hydratedLines: CartDishLine[] = [];
        for (const l of merged.restaurantLines) {
          const item = byId.get(l.menuItemId);
          if (!item) continue;
          hydratedLines.push({
            lineKey: l.lineKey,
            menuItem: item,
            variantKey: l.variantKey,
            variantLabel: l.variantLabel,
            addonKeys: l.addonKeys,
            addonLabels: l.addonLabels,
            unitPriceInr: l.unitPriceInr,
            qty: l.qty,
          });
        }
        if (hydratedLines.length > 0) setCartLines(hydratedLines);
        if (merged.note) setCookingInstructions((prev) => prev || merged.note);
      }
      setCartRestoredForScope(`${listingId}:${nextUserId}`);
    }

    let active = true;
    supabase
      .from('profiles')
      .select('full_name, phone')
      .eq('id', nextUserId)
      .maybeSingle()
      .then(({ data }) => {
        if (!active || !data) return;
        const row = data as { full_name?: string | null; phone?: string | null };
        if (row.full_name) {
          setGuestName((prev) => prev || row.full_name || '');
        }
        if (row.phone) {
          setGuestPhone((prev) => prev || row.phone || '');
        }
      });
    return () => {
      active = false;
    };
  }, [user?.id, listingId, menuItems]);

  // Hydrate persisted restaurant cart on mount / listing change
  useEffect(() => {
    if (!isHydrated) return;
    const scopeKey = `${listingId}:${user?.id || 'guest'}`;
    if (cartRestoredForScope === scopeKey) return;
    const snap = user?.id
      ? mergeGuestCartOnSignIn(user.id) || readPersistedCart(user.id)
      : readPersistedCart(null);
    if (snap && snap.kind === 'restaurant' && snap.listingId === listingId) {
      const byId = new Map(menuItems.map((m) => [m.id, m]));
      const hydratedLines: CartDishLine[] = [];
      for (const l of snap.restaurantLines) {
        const item = byId.get(l.menuItemId);
        if (!item) continue;
        hydratedLines.push({
          lineKey: l.lineKey,
          menuItem: item,
          variantKey: l.variantKey,
          variantLabel: l.variantLabel,
          addonKeys: l.addonKeys,
          addonLabels: l.addonLabels,
          unitPriceInr: l.unitPriceInr,
          qty: l.qty,
        });
      }
      if (hydratedLines.length > 0) setCartLines(hydratedLines);
      if (snap.note) setCookingInstructions((prev) => prev || snap.note);
    }
    setCartRestoredForScope(scopeKey);
  }, [isHydrated, listingId, user?.id, menuItems, cartRestoredForScope]);

  // Persist restaurant cart whenever lines or cooking instructions change
  useEffect(() => {
    if (!isHydrated) return;
    const scopeKey = `${listingId}:${user?.id || 'guest'}`;
    if (cartRestoredForScope !== scopeKey) return;
    writePersistedCart(user?.id ?? null, {
      kind: 'restaurant',
      listingId,
      listingTitle,
      shopItems: {},
      restaurantLines: cartLines.map((l) => ({
        lineKey: l.lineKey,
        menuItemId: l.menuItem.id,
        variantKey: l.variantKey,
        variantLabel: l.variantLabel,
        addonKeys: l.addonKeys,
        addonLabels: l.addonLabels,
        unitPriceInr: l.unitPriceInr,
        qty: l.qty,
      })),
      note: cookingInstructions,
    });
  }, [
    isHydrated,
    cartRestoredForScope,
    listingId,
    listingTitle,
    user?.id,
    cartLines,
    cookingInstructions,
  ]);

  const isKitchenPaused = Boolean(
    mountNowMs > 0 &&
      profile.kitchen_paused_until &&
      !Number.isNaN(Date.parse(profile.kitchen_paused_until)) &&
      Date.parse(profile.kitchen_paused_until) > mountNowMs
  );
  const canOrderOnline =
    isModuleEnabled &&
    hasActiveEntitlement &&
    profile.is_kitchen_open &&
    !isKitchenPaused &&
    !isTemporarilyClosed;

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of menuItems) set.add(item.category_name || 'Mains');
    return Array.from(set);
  }, [menuItems]);

  const filteredMenu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((m) => {
      if (dietFilter !== 'all' && m.diet_type !== dietFilter) return false;
      if (mealFilter !== 'all' && m.meal_slot !== mealFilter && m.meal_slot !== 'all_day') {
        return false;
      }
      if (categoryFilter !== 'all' && m.category_name !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q) ||
        m.category_name.toLowerCase().includes(q)
      );
    });
  }, [menuItems, searchQuery, dietFilter, mealFilter, categoryFilter]);

  const totalItems = cartLines.reduce((s, l) => s + l.qty, 0);
  useEffect(() => {
    setCartCount(totalItems);
  }, [totalItems]);

  const isRestaurantDirty =
    (!confirmedOrder &&
      (totalItems > 0 ||
        Boolean(pendingOrderDraft) ||
        cookingInstructions.trim().length > 0 ||
        dropoffAddress.trim().length > 0)) ||
    (isTableModalOpen &&
      !tableConfirmed &&
      (guestPhone.trim().length > 0 || specialRequest.trim().length > 0));
  useEffect(() => {
    setActionDirty(isRestaurantDirty);
    return () => setActionDirty(false);
  }, [isRestaurantDirty, setActionDirty]);

  const subtotalInr = cartLines.reduce((s, l) => s + l.unitPriceInr * l.qty, 0);
  const packagingFeeInr = Math.max(0, Number(profile.packaging_fee_inr || 0));

  const effectiveFulfillmentMode: RestaurantFulfillmentMode = allowPickNDrop
    ? fulfillmentMode
    : 'takeaway';

  const deliveryEst = useMemo(() => {
    if (effectiveFulfillmentMode !== 'pick_n_drop') {
      return { distanceKm: 0, deliveryFeeInr: 0 };
    }
    const lat = dropoffCoords?.lat ?? listingLat + 0.008;
    const lng = dropoffCoords?.lng ?? listingLng + 0.008;
    return estimateLocalDeliveryFee(listingLat, listingLng, lat, lng);
  }, [effectiveFulfillmentMode, dropoffCoords, listingLat, listingLng]);

  const totalAmountInr =
    subtotalInr + packagingFeeInr + deliveryEst.deliveryFeeInr;
  const directPayMax = Number(profile.payment_policy?.direct_pay_max_inr ?? 400);
  const forcesEscrow =
    canPayUpi &&
    (escrowRequired ||
      effectiveFulfillmentMode === 'pick_n_drop' ||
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

  const commitSimpleDish = (item: RestaurantMenuItem) => {
    const lineKey = item.id;
    setCartLines((prev) => {
      const existing = prev.find((l) => l.lineKey === lineKey);
      if (existing) {
        return prev.map((l) =>
          l.lineKey === lineKey ? { ...l, qty: Math.min(30, l.qty + 1) } : l
        );
      }
      return [
        ...prev,
        {
          lineKey,
          menuItem: item,
          variantKey: null,
          variantLabel: null,
          addonKeys: [],
          addonLabels: [],
          unitPriceInr: item.base_price_inr,
          qty: 1,
        },
      ];
    });
  };

  const addSimpleOrCustomize = (item: RestaurantMenuItem) => {
    if (!item.in_stock) return;
    if (item.variants.length > 0 || item.addons.length > 0) {
      setCustomizingItem(item);
      setSelectedVariantKey(item.variants[0]?.key || '');
      setSelectedAddonKeys([]);
      return;
    }
    if (totalItems === 0) {
      const conflict = getConflictingCartListing(user?.id ?? null, listingId);
      if (conflict) {
        setCartSwitchConflict({
          conflict,
          pendingAction: () => commitSimpleDish(item),
        });
        return;
      }
    }
    commitSimpleDish(item);
  };

  const confirmCustomizedDish = () => {
    if (!customizingItem) return;
    const itemSnap = customizingItem;
    const variant = itemSnap.variants.find(
      (v) => v.key === selectedVariantKey
    );
    const baseP = variant ? variant.price_inr : itemSnap.base_price_inr;
    const addons = itemSnap.addons.filter((a) =>
      selectedAddonKeys.includes(a.key)
    );
    const addonSum = addons.reduce((s, a) => s + a.price_inr, 0);
    const sortedAddons = [...selectedAddonKeys].sort().join(',');
    const lineKey = `${itemSnap.id}::${variant?.key || ''}::${sortedAddons}`;

    const commitCustomized = () => {
      setCartLines((prev) => {
        const existing = prev.find((l) => l.lineKey === lineKey);
        if (existing) {
          return prev.map((l) =>
            l.lineKey === lineKey ? { ...l, qty: Math.min(30, l.qty + 1) } : l
          );
        }
        return [
          ...prev,
          {
            lineKey,
            menuItem: itemSnap,
            variantKey: variant?.key || null,
            variantLabel: variant?.label || null,
            addonKeys: addons.map((a) => a.key),
            addonLabels: addons.map((a) => a.label),
            unitPriceInr: baseP + addonSum,
            qty: 1,
          },
        ];
      });
    };

    setCustomizingItem(null);

    if (totalItems === 0) {
      const conflict = getConflictingCartListing(user?.id ?? null, listingId);
      if (conflict) {
        setCartSwitchConflict({
          conflict,
          pendingAction: commitCustomized,
        });
        return;
      }
    }
    commitCustomized();
  };

  const handleConfirmSwitchRestaurantCart = () => {
    if (!cartSwitchConflict) return;
    const { conflict, pendingAction } = cartSwitchConflict;
    if (conflict.listingId && !isSaved('listing', conflict.listingId)) {
      void toggleSave('listing', conflict.listingId);
    }
    clearPersistedCart(user?.id ?? null);
    setCartSwitchConflict(null);
    pendingAction();
  };

  const adjustLineQty = (lineKey: string, delta: number) => {
    setCartLines((prev) =>
      prev
        .map((l) =>
          l.lineKey === lineKey ? { ...l, qty: l.qty + delta } : l
        )
        .filter((l) => l.qty > 0)
    );
  };

  const handlePlaceFoodOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!user) {
      setErrorMsg('Please sign in to place your food order.');
      return;
    }
    if (!meetsMinOrder) {
      setErrorMsg(`Minimum order amount is ₹${profile.min_order_inr}.`);
      return;
    }
    if (effectiveFulfillmentMode === 'pick_n_drop' && !dropoffAddress.trim()) {
      setErrorMsg('Please enter your delivery address.');
      return;
    }
    if (effectiveRail !== 'platform_escrow' && !policyAccepted) {
      setErrorMsg(
        'Please read and accept the payment, cancellation & refund terms before confirming.'
      );
      return;
    }

    setIsSubmitting(true);
    setStatus('saving', 'Sending order to kitchen...');

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Please sign in again.');

      const res = await fetch('/api/commerce/restaurant-orders/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          listingId,
          items: cartLines.map((l) => ({
            menuItemId: l.menuItem.id,
            qty: l.qty,
            variantKey: l.variantKey,
            addonKeys: l.addonKeys,
          })),
          fulfillmentMode: effectiveFulfillmentMode,
          paymentRail: effectiveRail,
          dropoffAddress:
            effectiveFulfillmentMode === 'pick_n_drop'
              ? dropoffAddress.trim()
              : undefined,
          dropoffLat: dropoffCoords?.lat,
          dropoffLng: dropoffCoords?.lng,
          cookingInstructions: cookingInstructions.trim() || undefined,
          promoCode: appliedPromoCode || undefined,
          tableLabel: effectiveFulfillmentMode !== 'pick_n_drop' ? scannedTable || undefined : undefined,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        order?: RestaurantOrder;
        paymentIntent?: PaymentIntentRecord;
        pickupOtp?: string;
        error?: string;
      };

      if (!res.ok || !json.order) {
        throw new Error(json.error || 'Could not place food order.');
      }

      const otp = json.pickupOtp || json.order.pickup_otp_display_for_customer || '----';
      setIsCheckoutOpen(false);
      setCartLines([]);
      setCartCount(0);
      clearPersistedCart(user?.id ?? null, listingId);
      emitBadgesRefresh('restaurant_order_placed');

      if (json.paymentIntent) {
        setPendingOrderDraft({ order: json.order, pickupOtp: otp });
        setActiveIntent(json.paymentIntent);
        setStatus('idle');
      } else {
        setConfirmedOrder({ order: json.order, pickupOtp: otp });
        setStatus('success', 'Order sent to kitchen!');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Order failed.';
      setErrorMsg(msg);
      setStatus('error', 'Order failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReserveTable = async (e: React.FormEvent) => {
    e.preventDefault();
    setTableError(null);
    if (!user) {
      setTableError('Please sign in to reserve a table.');
      return;
    }
    if (guestName.trim().length < 2) {
      setTableError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (guestPhone.trim() && !isValidCountryPhone(guestPhone)) {
      setTableError('Please enter a valid 10-digit Indian mobile number (+91).');
      return;
    }
    const parsedTime = new Date(reservedFor);
    if (!reservedFor || Number.isNaN(parsedTime.getTime()) || parsedTime.getTime() < Date.now() - 60_000) {
      setTableError('Please choose a valid future date and time.');
      return;
    }
    setIsSubmittingTable(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Please sign in again.');

      const res = await fetch('/api/commerce/table-reservations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'create',
          listingId,
          partySize,
          reservedFor: new Date(reservedFor).toISOString(),
          guestName: guestName.trim() || 'Guest',
          guestPhone: guestPhone.trim() || undefined,
          specialRequest:
            [diningPref, specialRequest.trim()].filter(Boolean).join(' · ') || undefined,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reservation?: RestaurantTableReservation;
        error?: string;
      };
      if (!res.ok || !json.reservation) {
        throw new Error(json.error || 'Could not submit table reservation.');
      }
      setTableConfirmed(json.reservation);
      setStatus('success', 'Table reservation requested!');
    } catch (err) {
      setTableError(
        err instanceof Error ? err.message : 'Table reservation failed.'
      );
    } finally {
      setIsSubmittingTable(false);
    }
  };

  return (
    <section
      id="reserve-table"
      data-testid="restaurant-menu-client"
      className={
        embedded
          ? 'w-full min-w-0 max-w-none overflow-x-hidden rounded-2xl border border-orange-500/30 bg-[var(--ps-surface)] p-3 sm:p-3.5 shadow-xs space-y-3'
          : 'rounded-2xl border border-orange-500/30 bg-[var(--ps-surface)] p-3.5 sm:p-4 shadow-xs space-y-4'
      }
    >
      {scannedTable && (
        <div
          data-testid="restaurant-table-banner"
          className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl bg-orange-500/12 px-3 text-xs font-bold text-orange-800 dark:text-orange-200"
        >
          <span>
            Ordering for {/^\d+$/.test(scannedTable) ? `Table ${scannedTable}` : scannedTable} · served at your table
          </span>
          <button
            type="button"
            onClick={() => setScannedTable(null)}
            className="inline-flex min-h-[44px] items-center px-2 underline cursor-pointer"
          >
            Not at a table
          </button>
        </div>
      )}
      {/* Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500/15 text-orange-700 dark:text-orange-300">
            <UtensilsCrossed className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
                Digital Menu &amp; Ordering
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                  canOrderOnline
                    ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                }`}
              >
                <Clock className="h-3 w-3" />
                {canOrderOnline
                  ? `Accepting Orders · ~${profile.prep_time_mins}m`
                  : isTemporarilyClosed
                    ? temporaryClosedLabel || 'Temporarily Closed'
                    : !hasActiveEntitlement
                      ? 'Menu Preview'
                      : 'Kitchen Paused'}
              </span>
              {profile.is_pure_veg && (
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-300">
                  Pure Veg
                </span>
              )}
              {profile.fssai_verified && (
                <span className="inline-flex items-center gap-0.5 rounded bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-bold text-orange-800 dark:text-orange-300">
                  <ShieldCheck className="h-3 w-3" />
                  FSSAI Verified ✓
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--ps-text-muted)]">
              {profile.cuisines.join(' · ')} · Avg ₹{profile.avg_cost_for_two_inr}{' '}
              for 2
            </p>
          </div>
        </div>

        {allowTableBooking && (
          <button
            type="button"
            onClick={() => {
              setTableConfirmed(null);
              setIsTableModalOpen(true);
            }}
            data-testid="open-reserve-table-btn"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-orange-500/40 bg-orange-500/10 hover:bg-orange-500/15 px-3 text-xs font-bold text-orange-800 dark:text-orange-200 cursor-pointer"
          >
            <CalendarDays className="h-3.5 w-3.5" />
            <span>Reserve a Table</span>
          </button>
        )}
      </div>

      {/* Confirmed Order Banner */}
      {confirmedOrder && (
        <div
          data-testid="restaurant-order-confirmed-card"
          className="rounded-2xl border border-emerald-500/35 bg-emerald-500/8 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-extrabold text-[var(--ps-text)]">
                Food Order Confirmed ·{' '}
                <span className="font-mono">{confirmedOrder.order.order_code}</span>
              </p>
              <p className="text-xs text-[var(--ps-text-muted)]">
                Est. prep ~{confirmedOrder.order.estimated_prep_mins}m · Share
                4-digit Pickup OTP at takeaway counter or with rider.
              </p>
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
              >
                {copiedOtp ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
          <Link
            href="/activity?tab=commerce"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white"
          >
            <span>Track in My Activity</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* Search & Diet / Meal / Category Filters */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search dishes, momos, beverages…"
              className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-3 text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'veg', label: 'Veg Only' },
                { id: 'egg', label: 'Egg' },
                { id: 'non_veg', label: 'Non-Veg' },
              ] as const
            ).map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setDietFilter(d.id)}
                className={`h-7 rounded-full px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  dietFilter === d.id
                    ? 'bg-[#c2410c] text-white'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All Day' },
              { id: 'breakfast', label: 'Breakfast' },
              { id: 'lunch', label: 'Lunch' },
              { id: 'dinner', label: 'Dinner' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMealFilter(m.id)}
              className={`h-7 rounded-full px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                mealFilter === m.id
                  ? 'bg-[#0f172a] text-white dark:bg-[#c2410c] dark:text-white'
                  : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
              }`}
            >
              {m.label}
            </button>
          ))}
          {categories.length > 1 && (
            <>
              <span className="text-[var(--ps-border)]">|</span>
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`h-7 rounded-full px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  categoryFilter === 'all'
                    ? 'bg-[#c2410c] text-white'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                All Sections
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`h-7 rounded-full px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    categoryFilter === cat
                      ? 'bg-[#c2410c] text-white'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </>
          )}
        </div>
      </div>

      {/* Menu Grid */}
      <div className={embedded ? 'grid grid-cols-1 gap-2.5' : 'grid grid-cols-1 sm:grid-cols-2 gap-3'}>
        {filteredMenu.map((item) => {
          const itemCartQty = cartLines
            .filter((l) => l.menuItem.id === item.id)
            .reduce((s, l) => s + l.qty, 0);
          const dishSaved = isSaved('dish', item.id);

          return (
            <div
              key={item.id}
              id={`dish-${item.id}`}
              data-item-id={item.id}
              className={`rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 sm:p-3 flex items-start justify-between gap-2.5 min-w-0 transition-all duration-300 ${
                !item.in_stock ? 'opacity-60' : ''
              } ${
                highlightedItemId === item.id
                  ? 'ring-2 ring-[var(--ps-accent)] bg-[var(--ps-accent)]/8'
                  : ''
              }`}
            >
              <MenuDishThumb src={item.image_url} name={item.name} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <DietIndicatorSquare diet={item.diet_type} />
                  <p className="text-xs font-extrabold text-[var(--ps-text)]">
                    {item.name}
                  </p>
                  {item.is_bestseller && (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-amber-800 dark:text-amber-300">
                      Bestseller
                    </span>
                  )}
                  {item.is_spicy && (
                    <Flame className="h-3 w-3 text-rose-500" />
                  )}
                  <div className="ml-auto flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void toggleSave('dish', item.id)}
                      aria-label={
                        dishSaved
                          ? `Remove ${item.name} from saved`
                          : `Save ${item.name}`
                      }
                      title={dishSaved ? 'Saved' : 'Save dish'}
                      data-testid={`save-menu-item-${item.id}`}
                      className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border transition-colors cursor-pointer ${
                        dishSaved
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-accent)]'
                      }`}
                    >
                      <Bookmark
                        className={`h-3.5 w-3.5 ${dishSaved ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                    {canDispatchPnd && (
                      <Link
                        href={`/explore?mode=pick_n_drop&pickupListingId=${encodeURIComponent(listingId)}&itemId=${encodeURIComponent(item.id)}&itemTitle=${encodeURIComponent(item.name)}&serviceType=parcel`}
                        title={`Pick N Drop ${item.name}`}
                        aria-label={`Book Pick N Drop for ${item.name}`}
                        data-testid={`pnd-menu-item-${item.id}`}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)] transition-colors"
                      >
                        <Truck className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    )}
                    <ShareButton
                      compact
                      title={item.name}
                      subtitle={listingTitle}
                      text={`${item.name}${Number(item.base_price_inr) > 0 ? ` (${formatPriceOrRequest(item.base_price_inr)})` : ''} at ${listingTitle} on DD oodle`}
                      url={`/listing/${encodeURIComponent(listingId)}?tab=menu&dish=${encodeURIComponent(item.id)}&item=${encodeURIComponent(item.id)}#dish-${encodeURIComponent(item.id)}`}
                      imageUrl={item.image_url || null}
                      categoryLabel={item.category_name || 'Dish'}
                      verticalBadge="Food & Dining"
                      locality={listingLocality}
                      priceLabel={formatPriceOrRequest(item.base_price_inr)}
                      label={`Share ${item.name}`}
                      testId={`share-menu-item-${item.id}`}
                      className="min-h-[44px] min-w-[44px]"
                    />
                  </div>
                </div>
                {item.description && (
                  <p className="text-[11px] text-[var(--ps-text-muted)] line-clamp-2">
                    {item.description}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-mono text-xs font-extrabold text-orange-700 dark:text-orange-300">
                    {formatPriceOrRequest(item.base_price_inr, {
                      onRequestLabel: item.variants.length > 0 ? 'See options' : undefined,
                    })}
                    {item.variants.length > 0 && (
                      <span className="ml-1 font-sans text-[10px] font-normal text-[var(--ps-text-muted)]">
                        · Customizable
                      </span>
                    )}
                  </p>
                  {canShowYouTube && parseYouTubeVideoId(item.youtube_url) && (
                    <button
                      type="button"
                      onClick={() => setActiveVideoDish(item)}
                      aria-label={`Watch video for ${item.name}`}
                      title="Watch dish video"
                      data-testid={`video-menu-item-${item.id}`}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 text-[11px] font-bold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300 transition-colors cursor-pointer"
                    >
                      <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                      <span>Video</span>
                    </button>
                  )}
                </div>
              </div>

              {canOrderOnline && (
                <div className="shrink-0">
                  {!item.in_stock ? (
                    <span className="rounded-md bg-rose-500/15 px-2 py-1 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                      Sold Out Today
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => addSimpleOrCustomize(item)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg bg-[#c2410c] hover:bg-[#9a3412] px-3.5 text-xs font-bold text-white cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{itemCartQty > 0 ? `Add (${itemCartQty})` : 'Add'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Free Basic Listing Strip */}
      {!hasActiveEntitlement && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs">
          <span className="text-[var(--ps-text-muted)]">
            View-only menu preview — call or enquire directly to order.
          </span>
          {contactPhone && (
            <a
              href={`tel:${contactPhone.replace(/[^+\d]/g, '')}`}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#c2410c] hover:bg-[#9a3412] px-3.5 text-xs font-bold text-white"
            >
              <Phone className="h-3.5 w-3.5" />
              <span>Call Kitchen</span>
            </a>
          )}
        </div>
      )}

      {/* Sticky Bottom Food Cart Bar */}
      {canOrderOnline && totalItems > 0 && (
        <div
          className={
            embedded
              ? 'sticky bottom-2 z-20 flex items-center justify-between gap-2.5 rounded-2xl border border-orange-500/40 bg-slate-950 px-3.5 py-2 text-white shadow-xl'
              : 'sticky bottom-16 lg:bottom-4 z-30 flex items-center justify-between gap-3 rounded-2xl border border-orange-500/40 bg-slate-950 px-4 py-2.5 text-white shadow-xl'
          }
        >
          <div>
            <p className="text-xs font-extrabold">
              {totalItems} {totalItems === 1 ? 'dish' : 'dishes'} ·{' '}
              <span className="font-mono">
                ₹{Math.round(subtotalInr).toLocaleString('en-IN')}
              </span>
            </p>
            <p className="text-[10px] text-slate-300">
              {meetsMinOrder
                ? 'Takeaway or Hot-Food Pick N Drop ready'
                : `Add ₹${Math.ceil(profile.min_order_inr - subtotalInr)} more to meet min order`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsCheckoutOpen(true)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-orange-500 hover:bg-orange-400 px-3.5 text-xs font-extrabold text-slate-950 cursor-pointer"
          >
            <span>View Cart</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Customize Dish Modal (z-[105]) */}
      {isHydrated &&
        customizingItem &&
        createPortal(
          <div
            onClick={() => setCustomizingItem(null)}
            data-scroll-lock="true"
            className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4 backdrop-blur-xs overscroll-contain"
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[88vh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-4 shadow-2xl text-xs"
            >
              <div className="flex items-center justify-between border-b border-[var(--ps-border)] pb-2.5">
                <div className="flex items-center gap-2">
                  <DietIndicatorSquare diet={customizingItem.diet_type} />
                  <h3 className="text-sm font-extrabold">
                    Customize {customizingItem.name}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close customize dish dialog"
                  onClick={() => setCustomizingItem(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {canShowYouTube &&
                parseYouTubeVideoId(customizingItem.youtube_url) && (
                  <YouTubeFacadePlayer
                    url={customizingItem.youtube_url}
                    title={customizingItem.name}
                    compact
                  />
                )}

              {customizingItem.variants.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-bold text-[var(--ps-text-muted)] uppercase text-[10px]">
                    Choose Portion / Variant
                  </p>
                  {customizingItem.variants.map((v, idx) => (
                    <label
                      key={v.key || `var-${idx}`}
                      className="flex items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 cursor-pointer"
                    >
                      <span className="flex items-center gap-2 font-bold">
                        <input
                          type="radio"
                          name="dish-variant"
                          checked={selectedVariantKey === v.key}
                          onChange={() => setSelectedVariantKey(v.key)}
                        />
                        {v.label}
                      </span>
                      <span className="font-mono font-extrabold text-orange-700 dark:text-orange-300">
                        ₹{v.price_inr}
                      </span>
                    </label>
                  ))}
                </div>
              )}

              {customizingItem.addons.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-bold text-[var(--ps-text-muted)] uppercase text-[10px]">
                    Optional Add-Ons
                  </p>
                  {customizingItem.addons.map((a, idx) => {
                    const checked = selectedAddonKeys.includes(a.key);
                    return (
                      <label
                        key={a.key || `addon-${idx}`}
                        className="flex items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 cursor-pointer"
                      >
                        <span className="flex items-center gap-2 font-bold">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedAddonKeys((prev) =>
                                checked
                                  ? prev.filter((k) => k !== a.key)
                                  : [...prev, a.key]
                              )
                            }
                          />
                          {a.label}
                        </span>
                        <span className="font-mono font-bold">
                          +₹{a.price_inr}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                onClick={confirmCustomizedDish}
                className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-orange-600 hover:bg-orange-700 font-bold text-white cursor-pointer"
              >
                Add to Food Cart
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* Food Cart Checkout Modal (z-[105]) */}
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
              onSubmit={handlePlaceFoodOrder}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[88vh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-4 shadow-2xl text-xs"
            >
              <div className="flex items-center justify-between border-b border-[var(--ps-border)] pb-2.5">
                <h3 className="text-sm font-extrabold">
                  Food Cart · {listingTitle}
                </h3>
                <button
                  type="button"
                  aria-label="Close food cart"
                  onClick={() => setIsCheckoutOpen(false)}
                  className="inline-flex h-11 w-11 -mr-2 items-center justify-center rounded-lg border border-[var(--ps-border)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {scannedTable && effectiveFulfillmentMode !== 'pick_n_drop' && (
                <div
                  data-testid="restaurant-checkout-table-pill"
                  className="flex min-h-[40px] items-center justify-between gap-2 rounded-xl border border-orange-500/35 bg-orange-500/12 px-3 text-xs font-bold text-orange-800 dark:text-orange-200"
                >
                  <span>
                    Ordering for {/^\d+$/.test(scannedTable) ? `Table ${scannedTable}` : scannedTable} · served at your table
                  </span>
                </div>
              )}

              {/* Cart Items */}
              <div className="space-y-1.5">
                {cartLines.map((line) => (
                  <div
                    key={line.lineKey}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="font-bold truncate">
                        {line.menuItem.name}
                        {line.variantLabel ? ` (${line.variantLabel})` : ''}
                      </p>
                      {line.addonLabels.length > 0 && (
                        <p className="text-[10px] text-[var(--ps-text-muted)] truncate">
                          + {line.addonLabels.join(', ')}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        aria-label={`Decrease ${line.menuItem.name} quantity`}
                        onClick={() => adjustLineQty(line.lineKey, -1)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--ps-border)] cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="min-w-[18px] text-center font-mono font-bold">{line.qty}</span>
                      <button
                        type="button"
                        aria-label={`Increase ${line.menuItem.name} quantity`}
                        onClick={() => adjustLineQty(line.lineKey, 1)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--ps-border)] cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <span className="font-mono font-extrabold w-12 text-right">
                        ₹{Math.round(line.unitPriceInr * line.qty)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Fulfillment Toggle */}
              <div className={`grid gap-2 ${allowPickNDrop ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {(profile.allow_takeaway || !allowPickNDrop) && (
                  <button
                    type="button"
                    onClick={() => setFulfillmentMode('takeaway')}
                    className={`h-9 rounded-lg border px-3 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      effectiveFulfillmentMode === 'takeaway'
                        ? 'border-orange-600 bg-orange-600 text-white'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                    }`}
                  >
                    <Store className="h-3.5 w-3.5" />
                    <span>Self-Takeaway</span>
                  </button>
                )}
                {allowPickNDrop && (
                  <button
                    type="button"
                    onClick={() => setFulfillmentMode('pick_n_drop')}
                    className={`h-9 rounded-lg border px-3 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      effectiveFulfillmentMode === 'pick_n_drop'
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                    }`}
                  >
                    <Truck className="h-3.5 w-3.5" />
                    <span>Pick N Drop</span>
                  </button>
                )}
              </div>

              {effectiveFulfillmentMode === 'pick_n_drop' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold">Delivery Address *</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.geolocation?.getCurrentPosition((pos) => {
                          setDropoffCoords({
                            lat: pos.coords.latitude,
                            lng: pos.coords.longitude,
                          });
                          if (!dropoffAddress) {
                            setDropoffAddress(`Near ${listingLocality} (GPS)`);
                          }
                        });
                      }}
                      className="inline-flex h-7 items-center gap-1 px-2 text-[11px] font-bold text-orange-600 cursor-pointer"
                    >
                      <Navigation className="h-3 w-3" />
                      Use GPS
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    value={dropoffAddress}
                    onChange={(e) => setDropoffAddress(e.target.value)}
                    placeholder="House no., Veng, Landmark"
                    className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3"
                  />
                </div>
              )}

              <input
                type="text"
                value={cookingInstructions}
                onChange={(e) => setCookingInstructions(e.target.value)}
                placeholder="Cooking instructions (e.g., less spicy, no onions)…"
                className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3"
              />

              {canPayUpi && !forcesEscrow && (
                <div className={`grid gap-1.5 ${canPayManual ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  <button
                    type="button"
                    onClick={() => setPaymentRail('platform_escrow')}
                    className={`h-9 rounded-lg border font-bold cursor-pointer ${
                      effectiveRail === 'platform_escrow'
                        ? 'border-emerald-600 bg-emerald-500/12'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                    }`}
                  >
                    Protected Online Pay
                  </button>
                  {canPayManual && (
                    <button
                      type="button"
                      onClick={() => setPaymentRail('direct_counter')}
                      className={`h-9 rounded-lg border font-bold cursor-pointer ${
                        effectiveRail === 'direct_counter'
                          ? 'border-orange-600 bg-orange-500/12'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                      }`}
                    >
                      Pay at Counter
                    </button>
                  )}
                </div>
              )}
              {!canPayUpi && (
                <p className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px] text-[var(--ps-text-muted)]">
                  Pay at Counter settlement is available for this kitchen.
                </p>
              )}

              {/* Offers & Promo */}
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

              {/* Breakdown */}
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-[var(--ps-text-muted)]">
                    Food Subtotal
                  </span>
                  <span className="font-mono font-bold">
                    ₹{Math.round(subtotalInr)}
                  </span>
                </div>
                {packagingFeeInr > 0 && (
                  <div className="flex justify-between">
                    <span className="text-[var(--ps-text-muted)]">
                      Kitchen Packaging
                    </span>
                    <span className="font-mono font-bold">
                      ₹{Math.round(packagingFeeInr)}
                    </span>
                  </div>
                )}
                {effectiveFulfillmentMode === 'pick_n_drop' && (
                  <div className="flex justify-between">
                    <span className="text-[var(--ps-text-muted)]">
                      Hot-Food Pick N Drop (~{deliveryEst.distanceKm} km)
                    </span>
                    <span className="font-mono font-bold">
                      ₹{Math.round(deliveryEst.deliveryFeeInr)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-1.5 border-t border-[var(--ps-border)] text-sm font-extrabold">
                  <span>Total</span>
                  <span className="font-mono text-orange-700 dark:text-orange-300">
                    ₹{Math.round(totalAmountInr)}
                  </span>
                </div>
              </div>

              <CheckoutPolicyAcceptance
                listingTitle={listingTitle}
                listingPolicy={effectiveListingPolicy}
                items={cartLines.map((l) => ({
                  name: l.menuItem.name,
                  payment_refund_policy: l.menuItem.payment_refund_policy,
                  use_custom_refund_policy: l.menuItem.use_custom_refund_policy,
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
                  data-testid="restaurant-checkout-signin-btn"
                  onClick={() => {
                    if (typeof window !== 'undefined') {
                      window.dispatchEvent(
                        new CustomEvent('printswift:open-auth-modal')
                      );
                    }
                  }}
                  className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-orange-600 hover:bg-orange-700 font-bold text-white cursor-pointer"
                >
                  Sign In to Order Food
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={
                    isSubmitting ||
                    !meetsMinOrder ||
                    cartLines.length === 0 ||
                    (effectiveRail !== 'platform_escrow' && !policyAccepted)
                  }
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-orange-600 hover:bg-orange-700 font-bold text-white disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <UtensilsCrossed className="h-4 w-4" />
                  )}
                  <span>
                    {effectiveRail === 'platform_escrow'
                      ? `Pay ₹${Math.round(totalAmountInr)} Online`
                      : 'Place Takeaway Order'}
                  </span>
                </button>
              )}
            </form>
          </div>,
          document.body
        )}

      {/* Table Reservation Modal (z-[105]) */}
      {isHydrated &&
        isTableModalOpen &&
        createPortal(
          <div
            onClick={() => !isSubmittingTable && setIsTableModalOpen(false)}
            data-scroll-lock="true"
            role="dialog"
            aria-modal="true"
            aria-label="Reserve a table"
            className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4 backdrop-blur-xs overscroll-contain"
          >
            <div
              data-testid="restaurant-table-modal"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[88vh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-4 shadow-2xl text-xs"
            >
              <div className="flex items-center justify-between border-b border-[var(--ps-border)] pb-2.5">
                <h3 className="text-sm font-extrabold">
                  Reserve a Table · {listingTitle}
                </h3>
                <button
                  type="button"
                  aria-label="Close table reservation dialog"
                  onClick={() => setIsTableModalOpen(false)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--ps-border)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {tableConfirmed ? (
                <div className="space-y-3 text-center py-2">
                  <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
                  <p className="text-sm font-extrabold">
                    Reservation Requested ·{' '}
                    <span className="font-mono">
                      {tableConfirmed.reservation_code}
                    </span>
                  </p>
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    Party of {tableConfirmed.party_size} · Track confirmation in
                    My Activity.
                  </p>
                  <Link
                    href="/activity?tab=commerce"
                    onClick={() => setIsTableModalOpen(false)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 text-xs font-bold text-white"
                  >
                    <span>View in My Activity</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              ) : (
                <form data-testid="restaurant-table-form" onSubmit={handleReserveTable} className="space-y-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <span className="font-bold text-[var(--ps-text-muted)]">
                        Guests (max {profile.max_table_party_size})
                      </span>
                      <div className="flex h-11 items-center justify-between rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-0.5">
                        <button
                          type="button"
                          aria-label="Decrease guests"
                          onClick={() => setPartySize((p) => Math.max(1, p - 1))}
                          className="inline-flex h-11 w-11 items-center justify-center rounded-md cursor-pointer"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="font-mono font-extrabold">
                          {partySize}
                        </span>
                        <button
                          type="button"
                          aria-label="Increase guests"
                          onClick={() =>
                            setPartySize((p) =>
                              Math.min(profile.max_table_party_size, p + 1)
                            )
                          }
                          className="inline-flex h-11 w-11 items-center justify-center rounded-md cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <CustomDateTimeInput
                      label="Date & Time *"
                      mode="datetime"
                      value={reservedFor}
                      onChange={(val) => {
                        if (!val) return;
                        const minVal =
                          mountNowMs > 0
                            ? toLocalDateTimeInputValue(new Date(mountNowMs))
                            : '';
                        setReservedFor(minVal && val < minVal ? minVal : val);
                      }}
                      clearable={false}
                      testId="restaurant-reservation-datetime"
                    />
                  </div>

                  <input
                    type="text"
                    required
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="Your Full Name *"
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3"
                  />
                  <PhoneInput
                    variant="sm"
                    value={guestPhone}
                    onChange={setGuestPhone}
                    placeholder="Phone / WhatsApp Number"
                  />
                  <div role="group" aria-label="Dining preference" className="space-y-1">
                    <span className="font-bold text-[var(--ps-text-muted)]">
                      Seating preference (optional)
                    </span>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                      {['Indoor', 'Outdoor', 'Family section', 'Window seat'].map((pref) => (
                        <button
                          key={pref}
                          type="button"
                          aria-pressed={diningPref === pref}
                          onClick={() => setDiningPref((cur) => (cur === pref ? '' : pref))}
                          className={`min-h-[44px] rounded-lg border px-2 text-xs font-semibold cursor-pointer ${
                            diningPref === pref
                              ? 'border-orange-600 bg-orange-600/12 text-[var(--ps-text)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          {pref}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={specialRequest}
                    onChange={(e) => setSpecialRequest(e.target.value)}
                    placeholder="Special request (e.g., birthday, high chair)"
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3"
                  />

                  {tableError && (
                    <p className="text-xs font-semibold text-rose-600">
                      {tableError}
                    </p>
                  )}

                  {!user ? (
                    <button
                      type="button"
                      data-testid="restaurant-table-signin-btn"
                      onClick={() => {
                        if (typeof window !== 'undefined') {
                          window.dispatchEvent(
                            new CustomEvent('printswift:open-auth-modal')
                          );
                        }
                      }}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 font-bold text-white cursor-pointer"
                    >
                      <span>Sign In to Reserve Table</span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={isSubmittingTable}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 font-bold text-white disabled:opacity-50 cursor-pointer"
                    >
                      {isSubmittingTable && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      <span>Request Table Reservation</span>
                    </button>
                  )}
                </form>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* UniversalPaymentModal (z-[90]) */}
      <UniversalPaymentModal
        open={Boolean(activeIntent)}
        intent={activeIntent}
        title={`Food Order · ${listingTitle}`}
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

      {/* Dish Video Facade Modal (z-[96]) */}
      {isHydrated &&
        activeVideoDish &&
        activeVideoDish.youtube_url &&
        createPortal(
          <div
            onClick={() => setActiveVideoDish(null)}
            data-scroll-lock="true"
            className="fixed inset-0 z-[96] flex items-end sm:items-center justify-center bg-slate-950/75 p-0 sm:p-4 backdrop-blur-xs overscroll-contain"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Dish video for ${activeVideoDish.name}`}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg max-h-[88vh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <Youtube className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                  <h3 className="truncate text-sm font-extrabold text-[var(--ps-text)]">
                    {activeVideoDish.name}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close dish video"
                  onClick={() => setActiveVideoDish(null)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <YouTubeFacadePlayer
                url={activeVideoDish.youtube_url}
                title={activeVideoDish.name}
                compact
              />
              {activeVideoDish.description && (
                <p className="text-xs text-[var(--ps-text-muted)]">
                  {activeVideoDish.description}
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
        onConfirm={handleConfirmSwitchRestaurantCart}
        onCancel={() => setCartSwitchConflict(null)}
      />
    </section>
  );
}

export default RestaurantMenuClient;
