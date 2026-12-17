'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ChevronDown,
  Grid2X2,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Store,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { PromoBannerSlot } from '@/components/ui/PromoBannerSlot';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { DietIndicatorSquare } from '@/components/verticals/restaurants/RestaurantSummaryModal';
import { MarketplaceTabView } from '@/components/marketplace/MarketplaceTabView';
import { ProductQuickViewSheet } from '@/components/marketplace/ProductQuickViewSheet';
import { MenusTabView } from '@/components/marketplace/MenusTabView';
import {
  DishCustomizeSheet,
  KitchenMenuQuickSheet,
} from '@/components/marketplace/KitchenMenuQuickSheet';
import { PrintTabView } from '@/components/marketplace/PrintTabView';
import { FloatingCommerceCartBar } from '@/components/marketplace/FloatingCommerceCartBar';
import { CommerceCheckoutSheet } from '@/components/marketplace/CommerceCheckoutSheet';
import { PayPerProductSlabDialog } from '@/components/marketplace/PayPerProductSlabDialog';
import {
  MENU_CRAVING_CHIPS,
  PRINT_CAPABILITY_CHIPS,
  computeDistanceMeters,
  getCartTotals,
  isRealHubUuid,
  matchesCravingFilter,
  normalizeClientMenuItem,
  normalizeClientRestaurantProfile,
  normalizeClientShopProfile,
  parseTabFromSearchParam,
  type ActiveCommerceCart,
  type CommerceHubTab,
  type CommerceKitchenCard,
  type CommercePrintProvider,
  type CommerceProductItem,
  type CommerceShopGroup,
  type MarketplaceBrowseMode,
  type MarketplaceSortOption,
  type MarketplaceSourceFilter,
  type MenuCravingFilter,
  type MenuFulfillmentFilter,
  type PrintCapabilityChipKey,
  type RestaurantCartDishLine,
  type UserGeoCoords,
} from '@/components/marketplace/commerce-hub-types';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import {
  fetchHideSampleDataFlag,
  isSampleTitle,
} from '@/lib/supabase/platform-settings';
import {
  DEFAULT_LISTING_PUBLIC_CAPABILITIES,
  fetchListingPublicCapabilities,
  type ListingPublicCapabilities,
} from '@/lib/subscriptions/public-capabilities';
import {
  TURNAROUND_BADGE_LABELS,
  isListingInPrintingDigitalDomain,
  isPrintProfileBusyPaused,
  normalizeClientPrintProfile,
} from '@/lib/print-orders/client-helpers';
import { getListingTemporaryClosedState } from '@/lib/listings/availability';
import { matchesLocalityKeyword } from '@/lib/geography/localityTree';
import {
  clearPersistedCart,
  writePersistedCart,
} from '@/lib/commerce/cart-store';
import { setCartCount } from '@/lib/badges/badge-bus';
import type {
  ListingShopProfile,
  MenuAddonOption,
  MenuVariantOption,
  RestaurantMenuItem,
} from '@/lib/commerce/types';

const PAGE_SIZE = 24;

const HUB_TABS: Array<{
  id: CommerceHubTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'marketplace', label: 'Shop', icon: Store },
  { id: 'menus', label: 'Menus', icon: UtensilsCrossed },
  { id: 'print', label: 'Print', icon: Printer },
];

const SORT_OPTIONS: CustomSelectOption[] = [
  { value: 'newest', label: 'Newest First', triggerLabel: 'Newest' },
  { value: 'nearest', label: 'Nearest First', triggerLabel: 'Nearest' },
  {
    value: 'price_asc',
    label: 'Price: Low to High',
    triggerLabel: 'Low–High',
  },
  {
    value: 'price_desc',
    label: 'Price: High to Low',
    triggerLabel: 'High–Low',
  },
];

function isHubModuleSwitchEnabled(
  switches: unknown,
  key: 'shop_orders' | 'food_orders' | 'print_orders'
): boolean {
  if (!switches || typeof switches !== 'object' || Array.isArray(switches)) {
    return true;
  }
  const raw = (switches as Record<string, unknown>)[key];
  if (raw === false) return false;
  if (
    raw &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    (raw as Record<string, unknown>).enabled === false
  ) {
    return false;
  }
  return true;
}

export function CommerceHubClient() {
  const { setStatus } = useAppStatus();
  const { user } = useAuth();
  const { isSaved, toggleSave } = useSavedInterests();
  const {
    activeHub,
    office,
    operations,
    hubLocalities,
    categoriesByEntity,
    getCategorySubtreeSlugsOrIds,
  } = useAppConfig();

  const activeHubId = activeHub?.id || null;
  const activeHubSlug = activeHub?.slug || null;
  const activeHubName = activeHub?.name || 'Churachandpur';
  const validHubId = isRealHubUuid(activeHubId) ? activeHubId : null;

  const shopOrdersEnabled =
    isHubModuleSwitchEnabled(operations?.module_switches, 'shop_orders') &&
    isHubModuleSwitchEnabled(activeHub?.module_switches, 'shop_orders');
  const foodOrdersEnabled =
    isHubModuleSwitchEnabled(operations?.module_switches, 'food_orders') &&
    isHubModuleSwitchEnabled(activeHub?.module_switches, 'food_orders');
  const printOrdersEnabled =
    isHubModuleSwitchEnabled(operations?.module_switches, 'print_orders') &&
    isHubModuleSwitchEnabled(activeHub?.module_switches, 'print_orders');

  // Command header state
  const [activeTab, setActiveTab] = useState<CommerceHubTab>('marketplace');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [payPerDialogOpen, setPayPerDialogOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [sortBy, setSortBy] = useState<MarketplaceSortOption>('newest');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const didAutoOpenPayPerRef = useRef(false);

  // User geolocation (passive best-effort for distance cues)
  const [userCoords, setUserCoords] = useState<UserGeoCoords | null>(null);

  // Tab 1: Marketplace filter state
  const [sourceFilter, setSourceFilter] =
    useState<MarketplaceSourceFilter>('all');
  const [browseMode, setBrowseMode] = useState<MarketplaceBrowseMode>('items');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [inStockOnly, setInStockOnly] = useState<boolean>(false);
  const [shopsOpenNowOnly, setShopsOpenNowOnly] = useState<boolean>(false);

  // Tab 2: Menus filter state
  const [menuFulfillment, setMenuFulfillment] =
    useState<MenuFulfillmentFilter>('all');
  const [vegOnly, setVegOnly] = useState<boolean>(false);
  const [kitchensOpenNow, setKitchensOpenNow] = useState<boolean>(false);
  const [selectedCraving, setSelectedCraving] =
    useState<MenuCravingFilter>('all');

  // Tab 3: Print filter state
  const [printFilter, setPrintFilter] = useState<PrintCapabilityChipKey>('all');

  // Loaded data state
  const [rawProducts, setRawProducts] = useState<CommerceProductItem[]>([]);
  const [shopProfilesMap, setShopProfilesMap] = useState<
    Record<string, ListingShopProfile>
  >({});
  const [shopCapsMap, setShopCapsMap] = useState<
    Record<string, ListingPublicCapabilities>
  >({});
  const [shopMetaMap, setShopMetaMap] = useState<
    Record<
      string,
      {
        logoUrl: string;
        coverImage: string;
        isTemporarilyClosed: boolean;
        closedLabel: string | null;
        refundPolicy: string | null;
      }
    >
  >({});
  const [availableCategories, setAvailableCategories] = useState<string[]>([
    'All',
  ]);
  const [isLoadingProducts, setIsLoadingProducts] = useState<boolean>(true);
  const [isLoadingMoreProducts, setIsLoadingMoreProducts] =
    useState<boolean>(false);
  const [productsOffset, setProductsOffset] = useState<number>(0);
  const [hasMoreProducts, setHasMoreProducts] = useState<boolean>(false);
  const [productsError, setProductsError] = useState<string | null>(null);

  const [kitchens, setKitchens] = useState<CommerceKitchenCard[]>([]);
  const [isLoadingKitchens, setIsLoadingKitchens] = useState<boolean>(false);
  const [kitchensLoadedHub, setKitchensLoadedHub] = useState<string | null>(null);

  const [printProviders, setPrintProviders] = useState<CommercePrintProvider[]>(
    []
  );
  const [isLoadingPrint, setIsLoadingPrint] = useState<boolean>(false);
  const [printLoadedHub, setPrintLoadedHub] = useState<string | null>(null);

  // Quick sheets & customization
  const [quickViewProduct, setQuickViewProduct] =
    useState<CommerceProductItem | null>(null);
  const [activeFullMenuKitchen, setActiveFullMenuKitchen] =
    useState<CommerceKitchenCard | null>(null);
  const [customizingDishCtx, setCustomizingDishCtx] = useState<{
    kitchen: CommerceKitchenCard;
    dish: RestaurantMenuItem;
  } | null>(null);

  // Unified Single-Vendor Active Cart + Replace Confirmation Guard
  const [activeCart, setActiveCart] = useState<ActiveCommerceCart | null>(null);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [replaceConflict, setReplaceConflict] = useState<{
    existingVendorName: string;
    nextVendorName: string;
    applyPending: () => void;
  } | null>(null);

  // Read initial URL params (?tab=shop|marketplace|menus|print, legacy shops|products|food, ?q=)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const parsedTab = parseTabFromSearchParam(params.get('tab'));
    setActiveTab(parsedTab);
    const q = params.get('q')?.trim();
    if (q) {
      setSearchInput(q);
      setDebouncedSearch(q);
      setSearchOpen(true);
    }
  }, []);

  // Auto-open Pay-Per Product Slab dialog when returning from sign-in via ?post=payper
  useEffect(() => {
    if (typeof window === 'undefined' || !user?.id || didAutoOpenPayPerRef.current) {
      return;
    }
    const url = new URL(window.location.href);
    if (url.searchParams.get('post')?.toLowerCase() === 'payper') {
      didAutoOpenPayPerRef.current = true;
      setPayPerDialogOpen(true);
      url.searchParams.delete('post');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }, [user?.id]);

  // Passive hub/browser coords for honest distance labels
  useEffect(() => {
    if (
      typeof activeHub?.center_lat === 'number' &&
      typeof activeHub?.center_lng === 'number' &&
      Number.isFinite(activeHub.center_lat) &&
      Number.isFinite(activeHub.center_lng)
    ) {
      setUserCoords((prev) =>
        prev || { lat: activeHub.center_lat as number, lng: activeHub.center_lng as number }
      );
    }
    if (
      typeof navigator !== 'undefined' &&
      navigator.permissions &&
      typeof navigator.permissions.query === 'function'
    ) {
      void navigator.permissions
        .query({ name: 'geolocation' as PermissionName })
        .then((perm) => {
          if (perm.state === 'granted' && navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
              (pos) => {
                setUserCoords({
                  lat: pos.coords.latitude,
                  lng: pos.coords.longitude,
                });
              },
              () => {
                // Keep hub center fallback
              },
              { maximumAge: 180000, timeout: 4000 }
            );
          }
        })
        .catch(() => {
          // Ignore unsupported Permissions API
        });
    }
  }, [activeHub?.center_lat, activeHub?.center_lng]);

  // Debounce search query
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Focus search input when expanded
  useEffect(() => {
    if (searchOpen) {
      const id = window.setTimeout(() => searchInputRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [searchOpen]);

  // Sync ?tab= URL parameter cleanly without clobbering existing query params
  const handleSelectTab = useCallback((nextTab: CommerceHubTab) => {
    setActiveTab(nextTab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', nextTab === 'marketplace' ? 'shop' : nextTab);
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);

  // Persist cart snapshot + global badge count whenever activeCart changes
  useEffect(() => {
    const { itemCount } = getCartTotals(activeCart);
    setCartCount(itemCount);
    if (!activeCart || itemCount === 0) {
      return;
    }
    if (activeCart.kind === 'shop') {
      const shopItems: Record<string, number> = {};
      for (const line of activeCart.shopLines) {
        if (line.qty > 0) shopItems[line.product.id] = line.qty;
      }
      writePersistedCart(user?.id ?? null, {
        kind: 'shop',
        listingId: activeCart.listingId,
        listingTitle: activeCart.listingTitle,
        shopItems,
        restaurantLines: [],
        note: '',
      });
    } else {
      writePersistedCart(user?.id ?? null, {
        kind: 'restaurant',
        listingId: activeCart.listingId,
        listingTitle: activeCart.listingTitle,
        shopItems: {},
        restaurantLines: activeCart.restaurantLines.map((l) => ({
          lineKey: l.lineKey,
          menuItemId: l.menuItem.id,
          variantKey: l.variantKey,
          variantLabel: l.variantLabel,
          addonKeys: l.addonKeys,
          addonLabels: l.addonLabels,
          unitPriceInr: l.unitPriceInr,
          qty: l.qty,
        })),
        note: '',
      });
    }
  }, [activeCart, user?.id]);

  // ---------------------------------------------------------------------------
  // DATA LOADER 1: Marketplace Products + Batched Shop Profiles & Capabilities
  // ---------------------------------------------------------------------------
  const fetchProductsPage = useCallback(
    async (nextOffset: number, append: boolean) => {
      if (append) {
        setIsLoadingMoreProducts(true);
        setStatus('loading_more');
      } else {
        setIsLoadingProducts(true);
        setProductsError(null);
        setStatus('fetching_listings');
      }

      try {
        const hideSampleData = await fetchHideSampleDataFlag();
        if (!isSupabaseConfigured()) {
          if (!append) setRawProducts([]);
          setHasMoreProducts(false);
          return;
        }

        const nowIso = new Date().toISOString();
        const runQuery = async (
          extended: boolean,
          usePhoneCol: boolean,
          usePaidUntil: boolean
        ) => {
          const phoneField = usePhoneCol ? 'phone' : 'contact_phone';
          const paidField = usePaidUntil ? ', paid_until' : '';
          const listingSelect = extended
            ? `listings(id, title, locality, ${phoneField}, lat, lng, logo_url, cover_image, status, lifecycle_status, is_temporarily_closed, temporary_closed_until, temporary_closed_reason, payment_refund_policy${paidField})`
            : `listings(id, title, locality, ${phoneField}, lat, lng, cover_image, lifecycle_status${paidField})`;

          const selectStr = extended
            ? `*, ${listingSelect}`
            : `id, title, price, unit, category, in_stock, stock_quantity, is_published, thumbnail_url, listing_id, created_at${paidField}, ${listingSelect}`;

          let query = supabase
            .from('marketplace_products')
            .select(selectStr)
            .eq('is_active', true)
            .order('created_at', { ascending: false })
            .range(nextOffset, nextOffset + PAGE_SIZE * 2 - 1);

          if (usePaidUntil) {
            query = query.or(`paid_until.is.null,paid_until.gt.${nowIso}`);
          }
          if (extended && validHubId) {
            query = query.eq('hub_id', validHubId);
          }
          if (hideSampleData) {
            query = query.not('title', 'ilike', '[SAMPLE]%');
          }
          return query;
        };

        let { data, error } = await runQuery(true, true, true);
        if (
          error &&
          /(logo_url|is_temporarily_closed|payment_refund_policy|paid_until|hub_id|status)/i.test(
            error.message || ''
          )
        ) {
          const paidErr = /paid_until/i.test(error.message || '');
          const retry = await runQuery(false, true, !paidErr);
          data = retry.data;
          error = retry.error;
        }
        if (error && /phone/i.test(error.message || '')) {
          const retry = await runQuery(false, false, false);
          data = retry.data;
          error = retry.error;
        }

        if (error) {
          if (
            error.code === '42P01' ||
            error.code === 'PGRST205' ||
            /marketplace_products/i.test(error.message || '')
          ) {
            if (!append) setRawProducts([]);
            setHasMoreProducts(false);
            return;
          }
          throw new Error(error.message || 'Unable to load marketplace items.');
        }

        const nowMs = Date.now();
        const rows = ((data || []) as unknown as Array<Record<string, unknown>>).filter(
          (r) => r.is_published !== false
        );

        const nextMeta: Record<
          string,
          {
            logoUrl: string;
            coverImage: string;
            isTemporarilyClosed: boolean;
            closedLabel: string | null;
            refundPolicy: string | null;
          }
        > = {};

        const mapped: CommerceProductItem[] = [];
        const foundShopIds = new Set<string>();

        for (const row of rows) {
          // Soft-expiry check
          if (typeof row.paid_until === 'string' && row.paid_until) {
            const expMs = Date.parse(row.paid_until);
            if (Number.isFinite(expMs) && expMs <= nowMs) continue;
          }

          const joinedRaw = Array.isArray(row.listings)
            ? (row.listings[0] as Record<string, unknown> | undefined)
            : (row.listings as Record<string, unknown> | undefined);

          if (joinedRaw) {
            if (
              joinedRaw.status &&
              String(joinedRaw.status).toLowerCase() !== 'published'
            ) {
              continue;
            }
            if (
              joinedRaw.lifecycle_status &&
              String(joinedRaw.lifecycle_status).toLowerCase() !== 'active'
            ) {
              continue;
            }
            if (typeof joinedRaw.paid_until === 'string' && joinedRaw.paid_until) {
              const shopExpMs = Date.parse(joinedRaw.paid_until);
              if (Number.isFinite(shopExpMs) && shopExpMs <= nowMs) continue;
            }
          }

          const titleStr = String(row.title || 'Local Item').trim();
          const shopTitleStr = joinedRaw?.title
            ? String(joinedRaw.title).trim()
            : '';

          if (hideSampleData) {
            if (isSampleTitle(titleStr)) continue;
            if (shopTitleStr && isSampleTitle(shopTitleStr)) continue;
          }

          const rowHubId = typeof row.hub_id === 'string' ? row.hub_id : null;
          if (validHubId && rowHubId && rowHubId !== validHubId) continue;

          const listingId =
            typeof row.listing_id === 'string' && isRealHubUuid(row.listing_id)
              ? row.listing_id
              : null;

          if (listingId && joinedRaw) {
            foundShopIds.add(listingId);
            const closedState = getListingTemporaryClosedState(
              joinedRaw as {
                is_temporarily_closed?: boolean | null;
                temporary_closed_until?: string | null;
                temporary_closed_reason?: string | null;
              },
              nowMs
            );
            nextMeta[listingId] = {
              logoUrl:
                typeof joinedRaw.logo_url === 'string' && joinedRaw.logo_url
                  ? resolveRemoteMediaUrl(joinedRaw.logo_url)
                  : '',
              coverImage:
                typeof joinedRaw.cover_image === 'string' && joinedRaw.cover_image
                  ? resolveRemoteMediaUrl(joinedRaw.cover_image)
                  : '',
              isTemporarilyClosed: closedState.isTemporarilyClosed,
              closedLabel: closedState.reopensLabel,
              refundPolicy:
                typeof joinedRaw.payment_refund_policy === 'string'
                  ? joinedRaw.payment_refund_policy
                  : null,
            };
          }

          const rawImages: string[] = [];
          if (Array.isArray(row.image_urls)) {
            for (const u of row.image_urls) {
              if (typeof u === 'string' && u.trim()) {
                rawImages.push(resolveRemoteMediaUrl(u.trim()));
              }
            }
          }
          const thumb =
            typeof row.thumbnail_url === 'string' && row.thumbnail_url.trim()
              ? resolveRemoteMediaUrl(row.thumbnail_url.trim())
              : rawImages[0] || '';
          if (thumb && !rawImages.includes(thumb)) {
            rawImages.unshift(thumb);
          }

          const customTags = Array.isArray(row.custom_tags)
            ? row.custom_tags.map((t) => String(t || '').trim()).filter(Boolean)
            : [];

          const isTaggedP2P = customTags.some((t) =>
            /^(p2p|classified|used|pre-owned|individual|personal|second[\s-]?hand)$/i.test(
              t
            )
          );
          const conditionTag =
            customTags.find((t) =>
              /^(new|like new|gently used|used|pre-owned|refurbished)$/i.test(t)
            ) || null;

          const isIndividualSeller = !listingId || !joinedRaw || isTaggedP2P;

          const rawLat =
            joinedRaw?.lat !== undefined && joinedRaw?.lat !== null
              ? Number(joinedRaw.lat)
              : NaN;
          const rawLng =
            joinedRaw?.lng !== undefined && joinedRaw?.lng !== null
              ? Number(joinedRaw.lng)
              : NaN;
          const stockQty =
            typeof row.stock_quantity === 'number' &&
            Number.isFinite(row.stock_quantity)
              ? row.stock_quantity
              : null;
          const effectiveInStock =
            row.track_inventory === true && stockQty !== null
              ? stockQty > 0
              : row.in_stock !== false;

          mapped.push({
            id: String(row.id || ''),
            title: titleStr,
            description: String(row.description || '').trim(),
            price: Number.isFinite(Number(row.price)) ? Number(row.price) : 0,
            unit: String(row.unit || row.unit_label || 'piece').trim(),
            category: String(row.category || 'General').trim(),
            categoryId: typeof row.category_id === 'string' ? row.category_id : null,
            customTags,
            hubId: rowHubId,
            inStock: effectiveInStock,
            stockQuantity: stockQty,
            thumbnailUrl: thumb,
            galleryUrls: rawImages,
            listingId,
            isIndividualSeller,
            conditionLabel: conditionTag,
            shopName: isIndividualSeller
              ? shopTitleStr || 'Individual Seller'
              : shopTitleStr || `Local Shop in ${activeHubName}`,
            shopLogoUrl:
              !isIndividualSeller && listingId
                ? nextMeta[listingId]?.logoUrl || null
                : null,
            shopLocality:
              (joinedRaw?.locality ? String(joinedRaw.locality) : '') ||
              activeHubName,
            shopPhone: String(
              joinedRaw?.phone || joinedRaw?.contact_phone || ''
            ).trim(),
            shopLat: Number.isFinite(rawLat) ? rawLat : null,
            shopLng: Number.isFinite(rawLng) ? rawLng : null,
            shopVerified: false,
            shopOpen: listingId ? !nextMeta[listingId]?.isTemporarilyClosed : true,
            canOrderOnline: false,
            canDispatchPnd: false,
            createdAt: typeof row.created_at === 'string' ? row.created_at : null,
            paymentRefundPolicy:
              typeof row.payment_refund_policy === 'string'
                ? row.payment_refund_policy
                : null,
            useCustomRefundPolicy: Boolean(row.use_custom_refund_policy),
          });
        }

        setShopMetaMap((prev) => ({ ...prev, ...nextMeta }));
        setRawProducts((prev) => {
          if (!append) return mapped;
          const seen = new Set(prev.map((p) => p.id));
          return [...prev, ...mapped.filter((p) => !seen.has(p.id))];
        });
        setProductsOffset(nextOffset);
        setHasMoreProducts(rows.length >= PAGE_SIZE);

        if (mapped.length > 0) {
          setAvailableCategories((prev) => {
            const set = new Set(prev);
            for (const p of mapped) {
              if (p.category) set.add(p.category);
            }
            return Array.from(set);
          });
        }

        // Batched hydration of listing_shop_profiles + public capabilities for linked shops
        const shopIds = Array.from(foundShopIds);
        if (shopIds.length > 0) {
          const [profRes, ...capResults] = await Promise.all([
            supabase
              .from('listing_shop_profiles')
              .select('*')
              .in('listing_id', shopIds),
            ...shopIds.map(async (sid) => ({
              sid,
              res: await fetchListingPublicCapabilities(supabase, sid),
            })),
          ]);

          if (!profRes.error && Array.isArray(profRes.data)) {
            const nextProfiles: Record<string, ListingShopProfile> = {};
            for (const pr of profRes.data as Array<Record<string, unknown>>) {
              const norm = normalizeClientShopProfile(pr);
              if (norm.listing_id) nextProfiles[norm.listing_id] = norm;
            }
            setShopProfilesMap((prev) => ({ ...prev, ...nextProfiles }));
          }

          const nextCaps: Record<string, ListingPublicCapabilities> = {};
          for (const cr of capResults) {
            if (cr && cr.sid) {
              nextCaps[cr.sid] = cr.res.capabilities;
            }
          }
          setShopCapsMap((prev) => ({ ...prev, ...nextCaps }));
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to load marketplace items.';
        setProductsError(msg);
      } finally {
        setIsLoadingProducts(false);
        setIsLoadingMoreProducts(false);
        setStatus('idle');
      }
    },
    [validHubId, activeHubName, setStatus]
  );

  // Trigger Marketplace load on hub change
  useEffect(() => {
    setAvailableCategories(['All']);
    setSelectedCategory('All');
    void fetchProductsPage(0, false);
  }, [fetchProductsPage]);

  // ---------------------------------------------------------------------------
  // DATA LOADER 2: Menus Tab (Restaurants, Cafés & Bakeries + Grouped Dishes)
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (activeTab !== 'menus' || !isSupabaseConfigured()) return;
    const hubKey = validHubId || 'default';
    if (kitchensLoadedHub === hubKey && kitchens.length > 0) return;

    let active = true;
    const loadKitchens = async () => {
      setIsLoadingKitchens(true);
      try {
        const hideSampleData = await fetchHideSampleDataFlag();
        const [profRes, menuRes] = await Promise.all([
          supabase
            .from('listing_restaurant_profiles')
            .select(
              '*, listings!inner(id, hub_id, title, locality, cover_image, phone, lat, lng, status, lifecycle_status, paid_until, is_temporarily_closed, temporary_closed_until, temporary_closed_reason, payment_refund_policy)'
            )
            .limit(80),
          supabase
            .from('restaurant_menu_items')
            .select(
              'id, listing_id, hub_id, category_name, name, description, diet_type, base_price_inr, variants, addons, meal_slot, is_bestseller, is_spicy, in_stock, image_url, sort_order, payment_refund_policy, use_custom_refund_policy'
            )
            .eq('in_stock', true)
            .order('is_bestseller', { ascending: false })
            .order('sort_order', { ascending: true })
            .limit(400),
        ]);

        if (!active) return;

        const nowMs = Date.now();
        const menuByListing = new Map<string, RestaurantMenuItem[]>();
        if (!menuRes.error && Array.isArray(menuRes.data)) {
          for (const row of menuRes.data as Array<Record<string, unknown>>) {
            const dish = normalizeClientMenuItem(row, resolveRemoteMediaUrl);
            if (!dish.id || !dish.listing_id) continue;
            if (hideSampleData && isSampleTitle(dish.name)) continue;
            const arr = menuByListing.get(dish.listing_id) || [];
            arr.push(dish);
            menuByListing.set(dish.listing_id, arr);
          }
        }

        const profileRows =
          !profRes.error && Array.isArray(profRes.data)
            ? (profRes.data as Array<Record<string, unknown>>)
            : [];

        const eligibleProfiles: Array<{
          listingId: string;
          listing: Record<string, unknown>;
          profile: ReturnType<typeof normalizeClientRestaurantProfile>;
          dishes: RestaurantMenuItem[];
        }> = [];

        for (const row of profileRows) {
          const listing = Array.isArray(row.listings)
            ? (row.listings[0] as Record<string, unknown> | undefined)
            : (row.listings as Record<string, unknown> | undefined);
          if (!listing) continue;
          if (
            listing.status &&
            String(listing.status).toLowerCase() !== 'published'
          ) {
            continue;
          }
          if (
            listing.lifecycle_status &&
            String(listing.lifecycle_status).toLowerCase() !== 'active'
          ) {
            continue;
          }
          if (typeof listing.paid_until === 'string' && listing.paid_until) {
            const expMs = Date.parse(listing.paid_until);
            if (Number.isFinite(expMs) && expMs <= nowMs) continue;
          }
          const listingHubId =
            typeof listing.hub_id === 'string' ? listing.hub_id : null;
          if (validHubId && listingHubId && listingHubId !== validHubId) continue;

          const title = String(listing.title || 'Local Kitchen').trim();
          if (hideSampleData && isSampleTitle(title)) continue;

          const lid = String(row.listing_id || listing.id || '');
          if (!lid) continue;

          const dishes = menuByListing.get(lid) || [];
          const profile = normalizeClientRestaurantProfile(row);
          eligibleProfiles.push({ listingId: lid, listing, profile, dishes });
        }

        const capChecks = await Promise.allSettled(
          eligibleProfiles.map(async (item) => ({
            listingId: item.listingId,
            res: await fetchListingPublicCapabilities(supabase, item.listingId),
          }))
        );
        if (!active) return;

        const capMap = new Map<string, ListingPublicCapabilities>();
        for (const c of capChecks) {
          if (c.status === 'fulfilled') {
            capMap.set(c.value.listingId, c.value.res.capabilities);
          }
        }

        const cards: CommerceKitchenCard[] = eligibleProfiles.map(
          ({ listingId, listing, profile, dishes }) => {
            const caps =
              capMap.get(listingId) || DEFAULT_LISTING_PUBLIC_CAPABILITIES;
            const closedState = getListingTemporaryClosedState(
              listing as {
                is_temporarily_closed?: boolean | null;
                temporary_closed_until?: string | null;
                temporary_closed_reason?: string | null;
              },
              nowMs
            );
            const isKitchenPaused = Boolean(
              profile.kitchen_paused_until &&
                !Number.isNaN(Date.parse(profile.kitchen_paused_until)) &&
                Date.parse(profile.kitchen_paused_until) > nowMs
            );
            const canOrderOnline =
              foodOrdersEnabled &&
              profile.is_kitchen_open &&
              !isKitchenPaused &&
              !closedState.isTemporarilyClosed &&
              dishes.length > 0;

            const popularDishes = [...dishes]
              .sort((a, b) => {
                if (a.is_bestseller !== b.is_bestseller) {
                  return a.is_bestseller ? -1 : 1;
                }
                return a.sort_order - b.sort_order;
              })
              .slice(0, 6);

            const rawLat =
              listing.lat !== undefined && listing.lat !== null
                ? Number(listing.lat)
                : NaN;
            const rawLng =
              listing.lng !== undefined && listing.lng !== null
                ? Number(listing.lng)
                : NaN;
            const rawRating =
              listing.rating !== undefined && listing.rating !== null
                ? Number(listing.rating)
                : NaN;

            return {
              listingId,
              title: String(listing.title || 'Local Kitchen').trim(),
              locality: String(listing.locality || activeHubName),
              coverImage:
                typeof listing.cover_image === 'string' && listing.cover_image
                  ? resolveRemoteMediaUrl(listing.cover_image)
                  : '',
              phone: String(listing.phone || '').trim(),
              lat: Number.isFinite(rawLat) ? rawLat : null,
              lng: Number.isFinite(rawLng) ? rawLng : null,
              rating:
                Number.isFinite(rawRating) && rawRating > 0 ? rawRating : null,
              reviewCount: Number(listing.review_count || 0) || 0,
              isVerified: Boolean(profile.fssai_verified || caps.has_auto_verified),
              isTemporarilyClosed: closedState.isTemporarilyClosed,
              closedLabel: closedState.reopensLabel,
              isKitchenOpen: profile.is_kitchen_open && !closedState.isTemporarilyClosed,
              isKitchenPaused,
              canOrderOnline,
              canDispatchPnd: Boolean(
                profile.allow_pick_n_drop && caps.can_dispatch_pnd
              ),
              canBookTable: Boolean(
                profile.allow_table_booking && !closedState.isTemporarilyClosed
              ),
              allowTakeaway: profile.allow_takeaway,
              allowDineIn: Boolean(profile.allow_table_booking || profile.allow_takeaway),
              profile,
              capabilities: caps,
              refundPolicy:
                typeof listing.payment_refund_policy === 'string'
                  ? listing.payment_refund_policy
                  : null,
              cuisines: profile.cuisines,
              avgCostForTwo: profile.avg_cost_for_two_inr,
              prepTimeMins: profile.prep_time_mins,
              isPureVeg: profile.is_pure_veg,
              menuItems: dishes,
              popularDishes,
            };
          }
        );

        // Sort open kitchens with popular dishes first
        cards.sort((a, b) => {
          if (a.canOrderOnline !== b.canOrderOnline) {
            return a.canOrderOnline ? -1 : 1;
          }
          return b.menuItems.length - a.menuItems.length;
        });

        setKitchens(cards);
        setKitchensLoadedHub(hubKey);
      } catch {
        // Non-blocking
      } finally {
        if (active) setIsLoadingKitchens(false);
      }
    };

    void loadKitchens();
    return () => {
      active = false;
    };
  }, [
    activeTab,
    validHubId,
    activeHubName,
    foodOrdersEnabled,
    kitchensLoadedHub,
    kitchens.length,
  ]);

  // ---------------------------------------------------------------------------
  // DATA LOADER 3: Print Tab (listing_print_profiles + basic print listings)
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (activeTab !== 'print' || !isSupabaseConfigured()) return;
    const hubKey = validHubId || 'default';
    if (printLoadedHub === hubKey && printProviders.length > 0) return;

    let active = true;
    const loadPrintProviders = async () => {
      setIsLoadingPrint(true);
      try {
        const hideSampleData = await fetchHideSampleDataFlag();
        let listingsQuery = supabase
          .from('listings')
          .select(
            'id, hub_id, title, locality, cover_image, phone, lat, lng, category, subcategory, custom_tags, status, lifecycle_status, paid_until, is_temporarily_closed, temporary_closed_until, temporary_closed_reason'
          )
          .eq('status', 'published')
          .eq('lifecycle_status', 'active')
          .limit(120);

        if (validHubId) {
          listingsQuery = listingsQuery.eq('hub_id', validHubId);
        }

        const [printProfRes, domainListingsRes] = await Promise.all([
          supabase
            .from('listing_print_profiles')
            .select(
              '*, listings!inner(id, hub_id, title, locality, cover_image, phone, lat, lng, status, lifecycle_status, paid_until, is_temporarily_closed, temporary_closed_until, temporary_closed_reason)'
            )
            .limit(60),
          listingsQuery,
        ]);

        if (!active) return;
        const nowMs = Date.now();
        const providersById = new Map<string, CommercePrintProvider>();

        // 1. Configured print profiles (with entitlement check)
        if (!printProfRes.error && Array.isArray(printProfRes.data)) {
          const rows = printProfRes.data as Array<Record<string, unknown>>;
          const entitlementChecks = await Promise.allSettled(
            rows.map(async (row) => {
              const prof = normalizeClientPrintProfile(row);
              if (!prof) return null;
              if (prof.is_first_party_printswift) {
                return { listingId: prof.listing_id, entitled: true };
              }
              const rpc = await supabase.rpc('has_active_print_entitlement', {
                p_listing_id: prof.listing_id,
              });
              const entitled = typeof rpc.data === 'boolean' ? rpc.data : false;
              return { listingId: prof.listing_id, entitled };
            })
          );

          const entitledMap = new Map<string, boolean>();
          for (const res of entitlementChecks) {
            if (res.status === 'fulfilled' && res.value) {
              entitledMap.set(res.value.listingId, res.value.entitled);
            }
          }

          for (const row of rows) {
            const prof = normalizeClientPrintProfile(row);
            const listing = Array.isArray(row.listings)
              ? (row.listings[0] as Record<string, unknown> | undefined)
              : (row.listings as Record<string, unknown> | undefined);
            if (!prof || !listing) continue;

            if (
              listing.status &&
              String(listing.status).toLowerCase() !== 'published'
            ) {
              continue;
            }
            if (
              listing.lifecycle_status &&
              String(listing.lifecycle_status).toLowerCase() !== 'active'
            ) {
              continue;
            }
            if (typeof listing.paid_until === 'string' && listing.paid_until) {
              const expMs = Date.parse(listing.paid_until);
              if (Number.isFinite(expMs) && expMs <= nowMs) continue;
            }
            const hubId =
              typeof listing.hub_id === 'string' ? listing.hub_id : null;
            if (validHubId && hubId && hubId !== validHubId) continue;

            const title = String(listing.title || 'Print Counter').trim();
            if (hideSampleData && isSampleTitle(title)) continue;

            const closedState = getListingTemporaryClosedState(
              listing as {
                is_temporarily_closed?: boolean | null;
                temporary_closed_until?: string | null;
                temporary_closed_reason?: string | null;
              },
              nowMs
            );
            const isBusy = isPrintProfileBusyPaused(prof.busy_until, nowMs);
            const isEntitled = Boolean(
              prof.is_first_party_printswift || entitledMap.get(prof.listing_id)
            );
            const canOrderOnlinePrint =
              printOrdersEnabled &&
              isEntitled &&
              prof.is_accepting_orders &&
              !isBusy &&
              !closedState.isTemporarilyClosed;

            const caps = prof.capabilities;
            const bwRate =
              typeof prof.rate_card.bw_a4_single_inr === 'number' &&
              prof.rate_card.bw_a4_single_inr > 0
                ? prof.rate_card.bw_a4_single_inr
                : null;
            const colorRate =
              typeof prof.rate_card.color_a4_single_inr === 'number' &&
              prof.rate_card.color_a4_single_inr > 0
                ? prof.rate_card.color_a4_single_inr
                : null;

            const chips: string[] = [];
            if (bwRate !== null) {
              chips.push(`B&W ₹${bwRate}/pg`);
            } else if (caps.bw_a4) {
              chips.push('B&W PDF');
            }
            if (colorRate !== null) {
              chips.push(`Color ₹${colorRate}/pg`);
            } else if (caps.color_a4) {
              chips.push('Color');
            }
            if (caps.duplex) chips.push('Duplex');
            if (caps.spiral_binding) chips.push('Spiral Binding');
            if (caps.lamination) chips.push('Lamination');
            if (caps.custom_digital_jobs) chips.push('Custom Design');
            if (canOrderOnlinePrint) chips.push('48h Auto-Purge');

            const rawLat =
              listing.lat !== undefined && listing.lat !== null
                ? Number(listing.lat)
                : NaN;
            const rawLng =
              listing.lng !== undefined && listing.lng !== null
                ? Number(listing.lng)
                : NaN;

            providersById.set(prof.listing_id, {
              listingId: prof.listing_id,
              title,
              locality: String(listing.locality || activeHubName),
              coverImage:
                typeof listing.cover_image === 'string' && listing.cover_image
                  ? resolveRemoteMediaUrl(listing.cover_image)
                  : '',
              phone: String(listing.phone || '').trim(),
              lat: Number.isFinite(rawLat) ? rawLat : null,
              lng: Number.isFinite(rawLng) ? rawLng : null,
              isFirstParty: prof.is_first_party_printswift,
              isVerified: isEntitled || prof.is_first_party_printswift,
              isTemporarilyClosed: closedState.isTemporarilyClosed,
              closedLabel: closedState.reopensLabel,
              isAccepting: prof.is_accepting_orders,
              isBusy,
              isOpenNow:
                prof.is_accepting_orders &&
                !isBusy &&
                !closedState.isTemporarilyClosed,
              canOrderOnlinePrint,
              supportsPickNDrop: Boolean(prof.supports_pick_n_drop),
              turnaroundLabel:
                TURNAROUND_BADGE_LABELS[prof.turnaround_badge]?.shortLabel || null,
              bwRateInr: bwRate,
              colorRateInr: colorRate,
              capabilityChips: chips,
              hasBw: Boolean(caps.bw_a4 || bwRate !== null),
              hasColor: Boolean(caps.color_a4 || colorRate !== null),
              hasDuplex: Boolean(caps.duplex),
              hasBindingLamination: Boolean(
                caps.spiral_binding || caps.lamination
              ),
              hasCustomDesign: Boolean(caps.custom_digital_jobs),
              hasAutoPurge: canOrderOnlinePrint,
              hubId,
            });
          }
        }

        // 2. Basic/independent print-category listings without online print profiles
        if (!domainListingsRes.error && Array.isArray(domainListingsRes.data)) {
          for (const listing of domainListingsRes.data as Array<
            Record<string, unknown>
          >) {
            const lid = String(listing.id || '');
            if (!lid || providersById.has(lid)) continue;
            if (typeof listing.paid_until === 'string' && listing.paid_until) {
              const expMs = Date.parse(listing.paid_until);
              if (Number.isFinite(expMs) && expMs <= nowMs) continue;
            }
            const title = String(listing.title || '').trim();
            if (!title || (hideSampleData && isSampleTitle(title))) continue;

            const customTags = Array.isArray(listing.custom_tags)
              ? listing.custom_tags.map((t) => String(t || ''))
              : [];
            const inDomain = isListingInPrintingDigitalDomain({
              categorySlug:
                typeof listing.category === 'string' ? listing.category : null,
              subcategory:
                typeof listing.subcategory === 'string'
                  ? listing.subcategory
                  : null,
              title,
              customTags,
            });
            if (!inDomain) continue;

            const closedState = getListingTemporaryClosedState(
              listing as {
                is_temporarily_closed?: boolean | null;
                temporary_closed_until?: string | null;
                temporary_closed_reason?: string | null;
              },
              nowMs
            );
            const rawLat =
              listing.lat !== undefined && listing.lat !== null
                ? Number(listing.lat)
                : NaN;
            const rawLng =
              listing.lng !== undefined && listing.lng !== null
                ? Number(listing.lng)
                : NaN;

            const lowerHay = `${title} ${String(listing.subcategory || '')} ${customTags.join(' ')}`.toLowerCase();
            const hasBinding = /(binding|lamination)/.test(lowerHay);
            const hasDesign = /(design|dtp|graphic|banner|flex|cyber|form)/.test(
              lowerHay
            );
            const chips: string[] = [];
            if (/(xerox|photocopy|print)/.test(lowerHay)) chips.push('Walk-in Print');
            if (hasBinding) chips.push('Binding / Lamination');
            if (hasDesign) chips.push('Custom Design');

            providersById.set(lid, {
              listingId: lid,
              title,
              locality: String(listing.locality || activeHubName),
              coverImage:
                typeof listing.cover_image === 'string' && listing.cover_image
                  ? resolveRemoteMediaUrl(listing.cover_image)
                  : '',
              phone: String(listing.phone || '').trim(),
              lat: Number.isFinite(rawLat) ? rawLat : null,
              lng: Number.isFinite(rawLng) ? rawLng : null,
              isFirstParty: false,
              isVerified: false,
              isTemporarilyClosed: closedState.isTemporarilyClosed,
              closedLabel: closedState.reopensLabel,
              isAccepting: false,
              isBusy: false,
              isOpenNow: !closedState.isTemporarilyClosed,
              canOrderOnlinePrint: false,
              supportsPickNDrop: false,
              turnaroundLabel: null,
              bwRateInr: null,
              colorRateInr: null,
              capabilityChips: chips,
              hasBw: /(xerox|photocopy|print|b&w)/.test(lowerHay),
              hasColor: /(color|colour|photo)/.test(lowerHay),
              hasDuplex: false,
              hasBindingLamination: hasBinding,
              hasCustomDesign: hasDesign,
              hasAutoPurge: false,
              hubId: typeof listing.hub_id === 'string' ? listing.hub_id : null,
            });
          }
        }

        const list = Array.from(providersById.values()).sort((a, b) => {
          if (a.isFirstParty !== b.isFirstParty) return a.isFirstParty ? -1 : 1;
          if (a.canOrderOnlinePrint !== b.canOrderOnlinePrint) {
            return a.canOrderOnlinePrint ? -1 : 1;
          }
          if (a.isOpenNow !== b.isOpenNow) return a.isOpenNow ? -1 : 1;
          return a.title.localeCompare(b.title);
        });

        setPrintProviders(list);
        setPrintLoadedHub(hubKey);
      } catch {
        // Non-blocking
      } finally {
        if (active) setIsLoadingPrint(false);
      }
    };

    void loadPrintProviders();
    return () => {
      active = false;
    };
  }, [
    activeTab,
    validHubId,
    activeHubName,
    printOrdersEnabled,
    printLoadedHub,
    printProviders.length,
  ]);

  // ---------------------------------------------------------------------------
  // ENRICHED & FILTERED LISTS
  // ---------------------------------------------------------------------------
  const enrichedProducts = useMemo<CommerceProductItem[]>(() => {
    const nowMs = Date.now();
    return rawProducts.map((p) => {
      if (!p.listingId || p.isIndividualSeller) {
        return p;
      }
      const profile = shopProfilesMap[p.listingId];
      const caps = shopCapsMap[p.listingId];
      const meta = shopMetaMap[p.listingId];
      const isBusy = Boolean(
        profile?.busy_until &&
          !Number.isNaN(Date.parse(profile.busy_until)) &&
          Date.parse(profile.busy_until) > nowMs
      );
      const isTempClosed = Boolean(meta?.isTemporarilyClosed);
      const isOpen =
        !isTempClosed &&
        !isBusy &&
        (profile ? profile.is_accepting_orders : true);
      const canOrderOnline = Boolean(
        shopOrdersEnabled &&
          profile &&
          profile.is_accepting_orders &&
          !isBusy &&
          !isTempClosed
      );
      const canDispatchPnd = Boolean(
        profile
          ? profile.allow_pick_n_drop && (caps ? caps.can_dispatch_pnd : true)
          : caps?.can_dispatch_pnd
      );
      const shopVerified = Boolean(
        profile?.store_verified || caps?.has_auto_verified
      );
      return {
        ...p,
        shopVerified,
        shopOpen: isOpen,
        canOrderOnline,
        canDispatchPnd,
      };
    });
  }, [rawProducts, shopProfilesMap, shopCapsMap, shopMetaMap, shopOrdersEnabled]);

  const productCategoryChips = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const node of categoriesByEntity?.product || []) {
      if (node.display_name) set.add(node.display_name);
    }
    for (const cat of availableCategories) {
      if (cat) set.add(cat);
    }
    return Array.from(set).slice(0, 14);
  }, [categoriesByEntity, availableCategories]);

  const filteredProducts = useMemo(() => {
    const q = debouncedSearch.toLowerCase();
    const catSubtree =
      selectedCategory !== 'All'
        ? new Set<string>([
            selectedCategory.toLowerCase(),
            ...getCategorySubtreeSlugsOrIds(selectedCategory, 'product').ids.map(
              (s) => s.toLowerCase()
            ),
            ...getCategorySubtreeSlugsOrIds(selectedCategory, 'product').slugs.map(
              (s) => s.toLowerCase()
            ),
          ])
        : null;

    const list = enrichedProducts.filter((item) => {
      if (sourceFilter === 'shops' && item.isIndividualSeller) return false;
      if (sourceFilter === 'sellers' && !item.isIndividualSeller) return false;
      if (inStockOnly && !item.inStock) return false;
      if (shopsOpenNowOnly && !item.shopOpen) return false;

      if (catSubtree) {
        const directMatch =
          catSubtree.has(item.category.toLowerCase()) ||
          (item.categoryId && catSubtree.has(item.categoryId.toLowerCase()));
        const tagMatch = item.customTags.some((t) =>
          catSubtree.has(t.toLowerCase())
        );
        if (!directMatch && !tagMatch) return false;
      }

      if (q) {
        const hay =
          `${item.title} ${item.description} ${item.category} ${item.shopName} ${item.customTags.join(' ')}`.toLowerCase();
        const locMatch = matchesLocalityKeyword(
          { locality: item.shopLocality },
          q,
          hubLocalities
        );
        if (!hay.includes(q) && !locMatch) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortBy === 'price_asc') {
      sorted.sort((a, b) => a.price - b.price);
    } else if (sortBy === 'price_desc') {
      sorted.sort((a, b) => b.price - a.price);
    } else if (sortBy === 'nearest' && userCoords) {
      sorted.sort((a, b) => {
        const da =
          computeDistanceMeters(userCoords, a.shopLat, a.shopLng) ?? 9999999;
        const db =
          computeDistanceMeters(userCoords, b.shopLat, b.shopLng) ?? 9999999;
        return da - db;
      });
    }
    return sorted;
  }, [
    enrichedProducts,
    sourceFilter,
    inStockOnly,
    shopsOpenNowOnly,
    selectedCategory,
    debouncedSearch,
    hubLocalities,
    sortBy,
    userCoords,
    getCategorySubtreeSlugsOrIds,
  ]);

  const groupedShops = useMemo<CommerceShopGroup[]>(() => {
    const nowMs = Date.now();
    const map = new Map<string, CommerceShopGroup>();
    for (const item of filteredProducts) {
      if (item.isIndividualSeller || !item.listingId) continue;
      const existing = map.get(item.listingId);
      if (existing) {
        existing.items.push(item);
        continue;
      }
      const profile = shopProfilesMap[item.listingId] || null;
      const caps =
        shopCapsMap[item.listingId] || DEFAULT_LISTING_PUBLIC_CAPABILITIES;
      const meta = shopMetaMap[item.listingId];
      const isBusyPaused = Boolean(
        profile?.busy_until &&
          !Number.isNaN(Date.parse(profile.busy_until)) &&
          Date.parse(profile.busy_until) > nowMs
      );
      map.set(item.listingId, {
        listingId: item.listingId,
        title: item.shopName,
        locality: item.shopLocality,
        logoUrl: meta?.logoUrl || null,
        coverImage: meta?.coverImage || item.thumbnailUrl,
        phone: item.shopPhone,
        lat: item.shopLat,
        lng: item.shopLng,
        isVerified: item.shopVerified,
        isTemporarilyClosed: Boolean(meta?.isTemporarilyClosed),
        closedLabel: meta?.closedLabel || null,
        isBusyPaused,
        isOpen: item.shopOpen,
        canOrderOnline: item.canOrderOnline,
        canDispatchPnd: item.canDispatchPnd,
        prepTimeMins: profile?.prep_time_mins || 15,
        minOrderInr: profile?.min_order_inr || 0,
        profile,
        capabilities: caps,
        refundPolicy: meta?.refundPolicy || null,
        items: [item],
      });
    }
    const groups = Array.from(map.values());
    if (sortBy === 'nearest' && userCoords) {
      groups.sort((a, b) => {
        const da = computeDistanceMeters(userCoords, a.lat, a.lng) ?? 9999999;
        const db = computeDistanceMeters(userCoords, b.lat, b.lng) ?? 9999999;
        return da - db;
      });
    }
    return groups;
  }, [filteredProducts, shopProfilesMap, shopCapsMap, shopMetaMap, sortBy, userCoords]);

  const filteredKitchens = useMemo(() => {
    const q = debouncedSearch.toLowerCase();
    const list = kitchens.filter((k) => {
      if (kitchensOpenNow && !k.canOrderOnline) return false;
      if (menuFulfillment === 'delivery' && !k.canDispatchPnd) return false;
      if (menuFulfillment === 'takeaway' && !k.allowTakeaway) return false;
      if (menuFulfillment === 'dine_in' && !k.canBookTable) return false;
      if (vegOnly) {
        const hasVeg = k.isPureVeg || k.menuItems.some((m) => m.diet_type === 'veg');
        if (!hasVeg) return false;
      }
      if (!matchesCravingFilter(k, selectedCraving)) return false;

      if (q) {
        const hay = [
          k.title,
          ...k.cuisines,
          ...k.menuItems.map((m) => `${m.name} ${m.category_name}`),
        ]
          .join(' ')
          .toLowerCase();
        const locMatch = matchesLocalityKeyword(
          { locality: k.locality },
          q,
          hubLocalities
        );
        if (!hay.includes(q) && !locMatch) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortBy === 'price_asc') {
      sorted.sort((a, b) => (a.avgCostForTwo || 9999) - (b.avgCostForTwo || 9999));
    } else if (sortBy === 'price_desc') {
      sorted.sort((a, b) => b.avgCostForTwo - a.avgCostForTwo);
    } else if (sortBy === 'nearest' && userCoords) {
      sorted.sort((a, b) => {
        const da = computeDistanceMeters(userCoords, a.lat, a.lng) ?? 9999999;
        const db = computeDistanceMeters(userCoords, b.lat, b.lng) ?? 9999999;
        return da - db;
      });
    }
    return sorted;
  }, [
    kitchens,
    kitchensOpenNow,
    menuFulfillment,
    vegOnly,
    selectedCraving,
    debouncedSearch,
    hubLocalities,
    sortBy,
    userCoords,
  ]);

  const filteredPrintProviders = useMemo(() => {
    const q = debouncedSearch.toLowerCase();
    const list = printProviders.filter((p) => {
      if (printFilter === 'bw_pdf' && !p.hasBw) return false;
      if (printFilter === 'color' && !p.hasColor) return false;
      if (printFilter === 'binding_lamination' && !p.hasBindingLamination) {
        return false;
      }
      if (printFilter === 'custom_design' && !p.hasCustomDesign) return false;
      if (printFilter === 'open_now' && !p.isOpenNow) return false;

      if (q) {
        const hay = `${p.title} ${p.capabilityChips.join(' ')}`.toLowerCase();
        const locMatch = matchesLocalityKeyword(
          { locality: p.locality },
          q,
          hubLocalities
        );
        if (!hay.includes(q) && !locMatch) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortBy === 'price_asc') {
      sorted.sort((a, b) => (a.bwRateInr ?? 999) - (b.bwRateInr ?? 999));
    } else if (sortBy === 'price_desc') {
      sorted.sort((a, b) => (b.bwRateInr ?? 0) - (a.bwRateInr ?? 0));
    } else if (sortBy === 'nearest' && userCoords) {
      sorted.sort((a, b) => {
        const da = computeDistanceMeters(userCoords, a.lat, a.lng) ?? 9999999;
        const db = computeDistanceMeters(userCoords, b.lat, b.lng) ?? 9999999;
        return da - db;
      });
    }
    return sorted;
  }, [printProviders, printFilter, debouncedSearch, hubLocalities, sortBy, userCoords]);

  // ---------------------------------------------------------------------------
  // UNIFIED SINGLE-VENDOR CART ACTIONS
  // ---------------------------------------------------------------------------
  const runWithSingleVendorGuard = useCallback(
    (
      targetListingId: string,
      targetVendorTitle: string,
      applyAction: () => void
    ) => {
      const { itemCount } = getCartTotals(activeCart);
      if (
        activeCart &&
        itemCount > 0 &&
        activeCart.listingId !== targetListingId
      ) {
        setReplaceConflict({
          existingVendorName: activeCart.listingTitle,
          nextVendorName: targetVendorTitle,
          applyPending: () => {
            clearPersistedCart(user?.id ?? null);
            setActiveCart(null);
            applyAction();
          },
        });
        return;
      }
      applyAction();
    },
    [activeCart, user?.id]
  );

  const handleAdjustShopProductQty = useCallback(
    (product: CommerceProductItem, delta: number) => {
      if (!product.listingId || product.isIndividualSeller) return;
      const listingId = product.listingId;

      const applyShopDelta = () => {
        setActiveCart((prev) => {
          const isSame = prev && prev.kind === 'shop' && prev.listingId === listingId;
          const prevLines = isSame ? prev.shopLines : [];
          const existing = prevLines.find((l) => l.product.id === product.id);
          const nextQty = Math.max(0, Math.min(50, (existing?.qty || 0) + delta));

          let nextLines;
          if (nextQty === 0) {
            nextLines = prevLines.filter((l) => l.product.id !== product.id);
          } else if (existing) {
            nextLines = prevLines.map((l) =>
              l.product.id === product.id ? { ...l, qty: nextQty } : l
            );
          } else {
            nextLines = [...prevLines, { product, qty: nextQty }];
          }

          if (nextLines.length === 0) {
            clearPersistedCart(user?.id ?? null, listingId);
            return null;
          }

          return {
            kind: 'shop',
            listingId,
            listingTitle: product.shopName,
            listingLocality: product.shopLocality,
            listingLat: product.shopLat,
            listingLng: product.shopLng,
            shopLines: nextLines,
            restaurantLines: [],
            shopProfile: shopProfilesMap[listingId] || null,
            restaurantProfile: null,
            capabilities:
              shopCapsMap[listingId] || DEFAULT_LISTING_PUBLIC_CAPABILITIES,
            refundPolicy: shopMetaMap[listingId]?.refundPolicy || null,
          };
        });
      };

      if (delta > 0) {
        runWithSingleVendorGuard(listingId, product.shopName, applyShopDelta);
      } else {
        applyShopDelta();
      }
    },
    [
      runWithSingleVendorGuard,
      shopProfilesMap,
      shopCapsMap,
      shopMetaMap,
      user?.id,
    ]
  );

  const commitRestaurantDishAdd = useCallback(
    (
      kitchen: CommerceKitchenCard,
      dish: RestaurantMenuItem,
      variant: MenuVariantOption | null,
      addons: MenuAddonOption[]
    ) => {
      const sortedAddonKeys = addons.map((a) => a.key).sort();
      const lineKey = `${dish.id}::${variant?.key || ''}::${sortedAddonKeys.join(',')}`;
      const basePrice = variant ? variant.price_inr : dish.base_price_inr;
      const addonsPrice = addons.reduce((s, a) => s + a.price_inr, 0);
      const unitPriceInr = basePrice + addonsPrice;

      const applyAdd = () => {
        setActiveCart((prev) => {
          const isSame =
            prev &&
            prev.kind === 'restaurant' &&
            prev.listingId === kitchen.listingId;
          const prevLines: RestaurantCartDishLine[] = isSame
            ? prev.restaurantLines
            : [];
          const existing = prevLines.find((l) => l.lineKey === lineKey);
          const nextLines: RestaurantCartDishLine[] = existing
            ? prevLines.map((l) =>
                l.lineKey === lineKey
                  ? { ...l, qty: Math.min(30, l.qty + 1) }
                  : l
              )
            : [
                ...prevLines,
                {
                  lineKey,
                  menuItem: dish,
                  variantKey: variant?.key || null,
                  variantLabel: variant?.label || null,
                  addonKeys: sortedAddonKeys,
                  addonLabels: addons.map((a) => a.label),
                  unitPriceInr,
                  qty: 1,
                },
              ];

          return {
            kind: 'restaurant',
            listingId: kitchen.listingId,
            listingTitle: kitchen.title,
            listingLocality: kitchen.locality,
            listingLat: kitchen.lat,
            listingLng: kitchen.lng,
            shopLines: [],
            restaurantLines: nextLines,
            shopProfile: null,
            restaurantProfile: kitchen.profile,
            capabilities: kitchen.capabilities,
            refundPolicy: kitchen.refundPolicy,
          };
        });
      };

      runWithSingleVendorGuard(kitchen.listingId, kitchen.title, applyAdd);
    },
    [runWithSingleVendorGuard]
  );

  const handleQuickAddDish = useCallback(
    (kitchen: CommerceKitchenCard, dish: RestaurantMenuItem) => {
      if (!kitchen.canOrderOnline || !dish.in_stock) return;
      if (dish.variants.length > 0 || dish.addons.length > 0) {
        setCustomizingDishCtx({ kitchen, dish });
        return;
      }
      commitRestaurantDishAdd(kitchen, dish, null, []);
    },
    [commitRestaurantDishAdd]
  );

  const handleDecrementDish = useCallback(
    (kitchen: CommerceKitchenCard, dish: RestaurantMenuItem) => {
      setActiveCart((prev) => {
        if (
          !prev ||
          prev.kind !== 'restaurant' ||
          prev.listingId !== kitchen.listingId
        ) {
          return prev;
        }
        // Decrement the most recently added matching line for this dish
        const idx = [...prev.restaurantLines]
          .reverse()
          .findIndex((l) => l.menuItem.id === dish.id);
        if (idx === -1) return prev;
        const realIdx = prev.restaurantLines.length - 1 - idx;
        const target = prev.restaurantLines[realIdx];
        const nextLines =
          target.qty <= 1
            ? prev.restaurantLines.filter((_, i) => i !== realIdx)
            : prev.restaurantLines.map((l, i) =>
                i === realIdx ? { ...l, qty: l.qty - 1 } : l
              );

        if (nextLines.length === 0) {
          clearPersistedCart(user?.id ?? null, kitchen.listingId);
          return null;
        }
        return { ...prev, restaurantLines: nextLines };
      });
    },
    [user?.id]
  );

  const handleAdjustCartShopLine = useCallback(
    (productId: string, delta: number) => {
      if (!activeCart || activeCart.kind !== 'shop') return;
      const line = activeCart.shopLines.find((l) => l.product.id === productId);
      if (!line) return;
      handleAdjustShopProductQty(line.product, delta);
    },
    [activeCart, handleAdjustShopProductQty]
  );

  const handleAdjustCartRestaurantLine = useCallback(
    (lineKey: string, delta: number) => {
      setActiveCart((prev) => {
        if (!prev || prev.kind !== 'restaurant') return prev;
        const nextLines = prev.restaurantLines
          .map((l) =>
            l.lineKey === lineKey
              ? { ...l, qty: Math.max(0, Math.min(30, l.qty + delta)) }
              : l
          )
          .filter((l) => l.qty > 0);
        if (nextLines.length === 0) {
          clearPersistedCart(user?.id ?? null, prev.listingId);
          return null;
        }
        return { ...prev, restaurantLines: nextLines };
      });
    },
    [user?.id]
  );

  const handleClearCart = useCallback(() => {
    if (activeCart) {
      clearPersistedCart(user?.id ?? null, activeCart.listingId);
    }
    setActiveCart(null);
    setCartCount(0);
  }, [activeCart, user?.id]);

  // Qty lookup helpers
  const getShopItemCartQty = useCallback(
    (productId: string): number => {
      if (!activeCart || activeCart.kind !== 'shop') return 0;
      return (
        activeCart.shopLines.find((l) => l.product.id === productId)?.qty || 0
      );
    },
    [activeCart]
  );

  const getDishTotalQty = useCallback(
    (listingId: string, dishId: string): number => {
      if (
        !activeCart ||
        activeCart.kind !== 'restaurant' ||
        activeCart.listingId !== listingId
      ) {
        return 0;
      }
      return activeCart.restaurantLines
        .filter((l) => l.menuItem.id === dishId)
        .reduce((sum, l) => sum + l.qty, 0);
    },
    [activeCart]
  );

  const { itemCount: cartItemCount, subtotalInr: cartSubtotalInr } =
    getCartTotals(activeCart);

  const moreFromQuickViewShop = useMemo(() => {
    if (!quickViewProduct || !quickViewProduct.listingId) return [];
    return enrichedProducts
      .filter(
        (p) =>
          p.listingId === quickViewProduct.listingId &&
          p.id !== quickViewProduct.id
      )
      .slice(0, 6);
  }, [quickViewProduct, enrichedProducts]);

  const activeKitchenCartCount =
    activeFullMenuKitchen &&
    activeCart?.kind === 'restaurant' &&
    activeCart.listingId === activeFullMenuKitchen.listingId
      ? cartItemCount
      : 0;
  const activeKitchenCartSubtotal =
    activeFullMenuKitchen &&
    activeCart?.kind === 'restaurant' &&
    activeCart.listingId === activeFullMenuKitchen.listingId
      ? cartSubtotalInr
      : 0;

  const activeFilterCount = useMemo(() => {
    let count = sortBy !== 'newest' ? 1 : 0;
    if (activeTab === 'marketplace') {
      if (sourceFilter !== 'all') count += 1;
      if (browseMode === 'shops') count += 1;
      if (selectedCategory !== 'All') count += 1;
      if (inStockOnly) count += 1;
      if (shopsOpenNowOnly) count += 1;
    } else if (activeTab === 'menus') {
      if (menuFulfillment !== 'all') count += 1;
      if (vegOnly) count += 1;
      if (kitchensOpenNow) count += 1;
      if (selectedCraving !== 'all') count += 1;
    } else if (activeTab === 'print') {
      if (printFilter !== 'all') count += 1;
    }
    return count;
  }, [
    activeTab,
    sortBy,
    sourceFilter,
    browseMode,
    selectedCategory,
    inStockOnly,
    shopsOpenNowOnly,
    menuFulfillment,
    vegOnly,
    kitchensOpenNow,
    selectedCraving,
    printFilter,
  ]);

  const hasActiveSearchOrFilter = Boolean(
    activeFilterCount > 0 || debouncedSearch
  );

  const handleResetActiveTabFilters = useCallback(() => {
    setSortBy('newest');
    setSearchInput('');
    if (activeTab === 'marketplace') {
      setSourceFilter('all');
      setBrowseMode('items');
      setSelectedCategory('All');
      setInStockOnly(false);
      setShopsOpenNowOnly(false);
    } else if (activeTab === 'menus') {
      setMenuFulfillment('all');
      setVegOnly(false);
      setKitchensOpenNow(false);
      setSelectedCraving('all');
    } else if (activeTab === 'print') {
      setPrintFilter('all');
    }
  }, [activeTab]);

  return (
    <div
      data-testid="commerce-hub-root"
      className="min-h-dvh w-full bg-[var(--ps-bg)] text-[var(--ps-text)]"
    >
      {/* =====================================================================
          SLEEK 1-ROW STICKY COMMAND HEADER + COLLAPSIBLE FILTER/SORT TRAY
         ===================================================================== */}
      <div
        data-testid="commerce-hub-sticky-header"
        className="sticky top-[var(--header-visible-height,56px)] z-[35] border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/95 backdrop-blur-md transition-[top] duration-200"
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 space-y-2">
          {/* SINGLE COMPACT TOP ROW: Shop | Menus | Print + [Search] [+] [ChevronDown] */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            {/* 3-Way Fluid Segmented Pill Switcher */}
            <div
              role="tablist"
              aria-label="Marketplace sections"
              className="relative flex items-center p-1 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] min-w-0 flex-1 sm:flex-initial"
            >
              {HUB_TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-testid={`commerce-tab-${tab.id}`}
                    onClick={() => handleSelectTab(tab.id)}
                    className={`relative flex-1 sm:flex-initial min-h-[40px] px-2 sm:px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'text-[var(--ps-accent-fg)]'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="commerce-hub-tab"
                        transition={{
                          type: 'spring',
                          stiffness: 480,
                          damping: 36,
                        }}
                        className="absolute inset-0 rounded-xl bg-[var(--ps-accent)] shadow-xs"
                      />
                    )}
                    <Icon
                      className="relative z-10 w-3.5 h-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Right Utility Trio: Search, (+) Post Product, Collapsible Filters/Sort Chevron */}
            <div className="flex items-center gap-1.5 shrink-0">
              {/* 1. Search Toggle */}
              <button
                type="button"
                onClick={() => setSearchOpen((prev) => !prev)}
                aria-label="Toggle search"
                aria-expanded={searchOpen}
                data-testid="commerce-search-toggle"
                className={`h-11 w-11 rounded-xl border inline-flex items-center justify-center transition-colors cursor-pointer ${
                  searchOpen || searchInput
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                {searchOpen ? (
                  <X className="w-4 h-4" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
              </button>

              {/* 2. (+) Post / Sell Product Trigger */}
              <button
                type="button"
                onClick={() => setPayPerDialogOpen(true)}
                aria-label="Sell or post product"
                data-testid="commerce-post-product-btn"
                className="h-11 w-11 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>

              {/* 3. Collapsible Filters & Sort Chevron */}
              <button
                type="button"
                onClick={() => setFiltersOpen((prev) => !prev)}
                aria-label="Toggle filters and sort"
                aria-expanded={filtersOpen}
                data-testid="commerce-filters-toggle"
                className={`relative h-11 w-11 rounded-xl border inline-flex items-center justify-center transition-colors cursor-pointer ${
                  filtersOpen
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                <motion.span
                  animate={{ rotate: filtersOpen ? 180 : 0 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className="inline-flex items-center justify-center"
                >
                  <ChevronDown className="w-4 h-4" />
                </motion.span>
                {activeFilterCount > 0 && (
                  <span
                    data-testid="commerce-active-filter-badge"
                    className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[10px] font-extrabold leading-none inline-flex items-center justify-center ring-2 ring-[var(--ps-bg)] tabular-nums"
                  >
                    {activeFilterCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Smooth Inline Expandable Search Bar */}
          <AnimatePresence initial={false}>
            {searchOpen && (
              <motion.div
                key="commerce-search-bar"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="overflow-hidden"
              >
                <div className="relative flex items-center">
                  <Search
                    className="w-4 h-4 text-[var(--ps-text-muted)] absolute left-3.5 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={
                      activeTab === 'menus'
                        ? `Search momos, thali, cafés in ${activeHubName}...`
                        : activeTab === 'print'
                          ? `Search print counters, binding, xerox in ${activeHubName}...`
                          : `Search products, local shops, sellers in ${activeHubName}...`
                    }
                    data-testid="commerce-search-input"
                    className="w-full min-h-[44px] pl-10 pr-10 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs sm:text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      onClick={() => setSearchInput('')}
                      aria-label="Clear search query"
                      className="absolute right-2 h-8 w-8 rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] inline-flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* COLLAPSIBLE FILTER & SORT TRAY (Default Collapsed) */}
          <AnimatePresence initial={false}>
            {filtersOpen && (
              <motion.div
                key="commerce-collapsible-filters"
                data-testid="commerce-filters-tray"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
                className="overflow-hidden"
              >
                <div className="pt-1 pb-0.5 space-y-2 border-t border-[var(--ps-border)]/70">
                  {/* Context-Adaptive Filter Chips */}
                  {activeTab === 'marketplace' && (
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar overscroll-contain -mx-3 px-3 sm:mx-0 sm:px-0 py-0.5">
                      {/* Source Switcher Pills: All · Local Shops · Sellers */}
                      <div className="inline-flex items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5 shrink-0">
                        {(
                          [
                            { id: 'all', label: 'All' },
                            { id: 'shops', label: 'Local Shops' },
                            { id: 'sellers', label: 'Sellers' },
                          ] as const
                        ).map((src) => (
                          <button
                            key={src.id}
                            type="button"
                            onClick={() => {
                              setSourceFilter(src.id);
                              if (src.id === 'sellers') setBrowseMode('items');
                            }}
                            className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors cursor-pointer ${
                              sourceFilter === src.id
                                ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                            }`}
                          >
                            {src.label}
                          </button>
                        ))}
                      </div>

                      {/* Items | Shops View Toggle */}
                      <div className="inline-flex items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setBrowseMode('items')}
                          className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                            browseMode === 'items'
                              ? 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                              : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                          }`}
                        >
                          <Grid2X2 className="w-3 h-3" />
                          <span>Items</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setBrowseMode('shops');
                            if (sourceFilter === 'sellers')
                              setSourceFilter('all');
                          }}
                          className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                            browseMode === 'shops'
                              ? 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                              : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                          }`}
                        >
                          <Store className="w-3 h-3" />
                          <span>Shops</span>
                        </button>
                      </div>

                      {/* Quick Chips: In Stock & Open Now */}
                      <button
                        type="button"
                        onClick={() => setInStockOnly((v) => !v)}
                        className={`min-h-[38px] px-3 rounded-xl border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          inStockOnly
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        In Stock
                      </button>
                      <button
                        type="button"
                        onClick={() => setShopsOpenNowOnly((v) => !v)}
                        className={`min-h-[38px] px-3 rounded-xl border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          shopsOpenNowOnly
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        Open Now
                      </button>

                      {/* Scrollable Category Chips */}
                      {productCategoryChips.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setSelectedCategory(cat)}
                          className={`min-h-[38px] px-3 rounded-xl border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                            selectedCategory === cat
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-text)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  )}

                  {activeTab === 'menus' && (
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar overscroll-contain -mx-3 px-3 sm:mx-0 sm:px-0 py-0.5">
                      {(
                        [
                          { id: 'delivery', label: 'Delivery' },
                          { id: 'takeaway', label: 'Takeaway' },
                          { id: 'dine_in', label: 'Dine-In' },
                        ] as const
                      ).map((f) => {
                        const active = menuFulfillment === f.id;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() =>
                              setMenuFulfillment((prev) =>
                                prev === f.id ? 'all' : f.id
                              )
                            }
                            className={`min-h-[38px] px-3 rounded-xl border text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                              active
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                            }`}
                          >
                            {f.label}
                          </button>
                        );
                      })}

                      <button
                        type="button"
                        onClick={() => setVegOnly((v) => !v)}
                        className={`min-h-[38px] px-3 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          vegOnly
                            ? 'border-emerald-600 bg-emerald-600/12 text-emerald-700 dark:text-emerald-300'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        <DietIndicatorSquare diet="veg" />
                        <span>Veg Only</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setKitchensOpenNow((v) => !v)}
                        className={`min-h-[38px] px-3 rounded-xl border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          kitchensOpenNow
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        Open Now
                      </button>

                      {MENU_CRAVING_CHIPS.map((chip) => (
                        <button
                          key={chip.key}
                          type="button"
                          onClick={() => setSelectedCraving(chip.key)}
                          className={`min-h-[38px] px-3 rounded-xl border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                            selectedCraving === chip.key
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-text)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                          }`}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {activeTab === 'print' && (
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar overscroll-contain -mx-3 px-3 sm:mx-0 sm:px-0 py-0.5">
                      {PRINT_CAPABILITY_CHIPS.map((chip) => (
                        <button
                          key={chip.key}
                          type="button"
                          onClick={() => setPrintFilter(chip.key)}
                          className={`min-h-[38px] px-3 rounded-xl border text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                            printFilter === chip.key
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                          }`}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Integrated Sort Selector (CustomSelectModal) + 1-Tap Reset */}
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--ps-border)]/60">
                    <div className="flex items-center gap-2 min-w-0 flex-1 max-w-[230px]">
                      <span className="text-[11px] font-bold text-[var(--ps-text-muted)] shrink-0">
                        Sort
                      </span>
                      <div className="flex-1 min-w-0">
                        <CustomSelectModal
                          options={SORT_OPTIONS}
                          value={sortBy}
                          onChange={(val) =>
                            setSortBy(val as MarketplaceSortOption)
                          }
                          label="Sort Results"
                          hideLabel
                          testId="commerce-sort-select"
                          triggerClassName="!min-h-[44px] !px-3 !bg-[var(--ps-surface)]"
                        />
                      </div>
                    </div>

                    {(activeFilterCount > 0 || Boolean(searchInput)) && (
                      <button
                        type="button"
                        onClick={handleResetActiveTabFilters}
                        data-testid="commerce-filters-reset-btn"
                        className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-[var(--ps-accent)] text-xs font-bold text-[var(--ps-text)] inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reset</span>
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* =====================================================================
          MAIN HUB BODY
         ===================================================================== */}
      <main
        className={`max-w-7xl mx-auto px-3 sm:px-6 pt-3.5 sm:pt-5 space-y-4 ${
          cartItemCount > 0 ? 'pb-36 sm:pb-24' : 'pb-24 sm:pb-14'
        }`}
      >
        <PromoBannerSlot placement="marketplace_top" />

        {/* Whisper-thin 1-line result count ONLY when actively searching or filtering */}
        {hasActiveSearchOrFilter && (
          <div
            data-testid="commerce-active-results-line"
            className="flex items-center justify-between gap-2 text-[11px] text-[var(--ps-text-muted)] tabular-nums"
          >
            <span className="truncate">
              {activeTab === 'marketplace'
                ? browseMode === 'shops'
                  ? `${groupedShops.length} ${groupedShops.length === 1 ? 'shop' : 'shops'} found`
                  : `${filteredProducts.length} ${filteredProducts.length === 1 ? 'item' : 'items'} found`
                : activeTab === 'menus'
                  ? `${filteredKitchens.length} ${filteredKitchens.length === 1 ? 'kitchen' : 'kitchens'} found`
                  : `${filteredPrintProviders.length} print ${filteredPrintProviders.length === 1 ? 'counter' : 'counters'} found`}
            </span>
            <button
              type="button"
              onClick={handleResetActiveTabFilters}
              className="text-[11px] font-semibold text-[var(--ps-accent)] hover:underline shrink-0 cursor-pointer"
            >
              Clear all
            </button>
          </div>
        )}

        {/* Error banner for Marketplace tab */}
        {activeTab === 'marketplace' && productsError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300 font-medium">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{productsError}</span>
            </div>
            <button
              type="button"
              onClick={() => void fetchProductsPage(0, false)}
              className="min-h-[40px] px-3 rounded-xl bg-[var(--ps-surface)] border border-[var(--ps-border)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>
        )}

        {/* Active Tab View */}
        {activeTab === 'marketplace' && (
          <MarketplaceTabView
            browseMode={browseMode}
            products={filteredProducts}
            shops={groupedShops}
            isLoading={isLoadingProducts}
            isLoadingMore={isLoadingMoreProducts}
            hasMore={hasMoreProducts && browseMode === 'items'}
            activeHubName={activeHubName}
            hubLocalities={hubLocalities}
            userCoords={userCoords}
            hasActiveFilters={Boolean(
              sourceFilter !== 'all' ||
                selectedCategory !== 'All' ||
                inStockOnly ||
                shopsOpenNowOnly ||
                debouncedSearch
            )}
            getItemCartQty={getShopItemCartQty}
            isProductSaved={(id) => isSaved('product', id)}
            onToggleSaveProduct={(id) => void toggleSave('product', id)}
            onAdjustCartQty={handleAdjustShopProductQty}
            onOpenQuickView={(product) => setQuickViewProduct(product)}
            onLoadMore={() =>
              void fetchProductsPage(productsOffset + PAGE_SIZE, true)
            }
            onResetFilters={() => {
              setSourceFilter('all');
              setSelectedCategory('All');
              setInStockOnly(false);
              setShopsOpenNowOnly(false);
              setSearchInput('');
            }}
          />
        )}

        {activeTab === 'menus' && (
          <MenusTabView
            kitchens={filteredKitchens}
            isLoading={isLoadingKitchens}
            activeHubName={activeHubName}
            hubLocalities={hubLocalities}
            userCoords={userCoords}
            vegOnly={vegOnly}
            hasActiveFilters={Boolean(
              menuFulfillment !== 'all' ||
                vegOnly ||
                kitchensOpenNow ||
                selectedCraving !== 'all' ||
                debouncedSearch
            )}
            getDishTotalQty={getDishTotalQty}
            onQuickAddDish={handleQuickAddDish}
            onDecrementDish={handleDecrementDish}
            onOpenFullMenu={(kitchen) => setActiveFullMenuKitchen(kitchen)}
            onResetFilters={() => {
              setMenuFulfillment('all');
              setVegOnly(false);
              setKitchensOpenNow(false);
              setSelectedCraving('all');
              setSearchInput('');
            }}
          />
        )}

        {activeTab === 'print' && (
          <PrintTabView
            providers={filteredPrintProviders}
            isLoading={isLoadingPrint}
            activeHubName={activeHubName}
            hubLocalities={hubLocalities}
            userCoords={userCoords}
            hasActiveFilters={Boolean(printFilter !== 'all' || debouncedSearch)}
            onResetFilters={() => {
              setPrintFilter('all');
              setSearchInput('');
            }}
          />
        )}
      </main>

      {/* =====================================================================
          OVERLAYS, SHEETS, FLOATING CART BAR & SINGLE-VENDOR CONFIRM GUARD
         ===================================================================== */}
      <ProductQuickViewSheet
        product={quickViewProduct}
        moreFromShop={moreFromQuickViewShop}
        cartQty={quickViewProduct ? getShopItemCartQty(quickViewProduct.id) : 0}
        isSaved={quickViewProduct ? isSaved('product', quickViewProduct.id) : false}
        hubSlug={activeHubSlug}
        hubLocalities={hubLocalities}
        whatsappTemplate={office.whatsapp_enquiry_template}
        userCoords={userCoords}
        onClose={() => setQuickViewProduct(null)}
        onSelectProduct={(p) => setQuickViewProduct(p)}
        onToggleSave={(id) => void toggleSave('product', id)}
        onAdjustCartQty={handleAdjustShopProductQty}
      />

      <KitchenMenuQuickSheet
        kitchen={activeFullMenuKitchen}
        hubLocalities={hubLocalities}
        getDishTotalQty={getDishTotalQty}
        activeCartCountForKitchen={activeKitchenCartCount}
        activeCartSubtotalForKitchen={activeKitchenCartSubtotal}
        onClose={() => setActiveFullMenuKitchen(null)}
        onQuickAddDish={handleQuickAddDish}
        onDecrementDish={handleDecrementDish}
        onOpenCheckout={() => setIsCheckoutOpen(true)}
      />

      <DishCustomizeSheet
        kitchen={customizingDishCtx?.kitchen || null}
        dish={customizingDishCtx?.dish || null}
        onClose={() => setCustomizingDishCtx(null)}
        onConfirmAdd={commitRestaurantDishAdd}
      />

      <FloatingCommerceCartBar
        cart={activeCart}
        onOpenCheckout={() => setIsCheckoutOpen(true)}
        onClearCart={handleClearCart}
        onAdjustShopItem={handleAdjustCartShopLine}
        onAdjustRestaurantLine={handleAdjustCartRestaurantLine}
      />

      <CommerceCheckoutSheet
        isOpen={isCheckoutOpen}
        cart={activeCart}
        onClose={() => setIsCheckoutOpen(false)}
        onOrderCompleted={() => {
          if (activeCart) {
            clearPersistedCart(user?.id ?? null, activeCart.listingId);
          }
          setActiveCart(null);
          setIsCheckoutOpen(false);
        }}
      />

      <PayPerProductSlabDialog
        open={payPerDialogOpen}
        onClose={() => setPayPerDialogOpen(false)}
        activeHubId={validHubId}
        activeHubName={activeHubName}
        onProductPosted={() => void fetchProductsPage(0, false)}
      />

      <ConfirmDialog
        isOpen={Boolean(replaceConflict)}
        title="Replace current basket?"
        description={
          replaceConflict
            ? `Replace current basket from ${replaceConflict.existingVendorName} with ${replaceConflict.nextVendorName}?`
            : undefined
        }
        confirmLabel="Replace Basket"
        cancelLabel="Keep Current"
        variant="warning"
        onConfirm={() => {
          const action = replaceConflict?.applyPending;
          setReplaceConflict(null);
          action?.();
        }}
        onCancel={() => setReplaceConflict(null)}
      />
    </div>
  );
}
