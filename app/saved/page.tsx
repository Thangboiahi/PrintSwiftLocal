'use client';

import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Building2,
  Car,
  Compass,
  ExternalLink,
  Home,
  Layers,
  MapPin,
  Megaphone,
  MessageCircle,
  Phone,
  RefreshCw,
  Share2,
  ShoppingBag,
  Star,
  Store,
  Trash2,
  Truck,
  UserCheck,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { ListingPrimaryActionButton } from '@/components/actions/ListingPrimaryActionButton';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { ShareButton } from '@/components/ui/ShareButton';
import { useShare } from '@/components/ui/ShareSheetModal';
import { SkeletonCardList } from '@/components/shared/SkeletonCard';
import {
  resolveListingPrimaryAction,
  type ListingPrimaryAction,
} from '@/lib/discovery/listing-actions';
import { formatLocalityBreadcrumb } from '@/lib/geography/localityTree';
import {
  isMatchingSavedItemType,
  useSavedInterests,
} from '@/lib/hooks/useSavedInterests';
import {
  isPrintProfileBusyPaused,
  normalizeClientPrintProfile,
  type PrintProfileBadgeSummary,
} from '@/lib/print-orders/client-helpers';
import { CATEGORY_LABELS } from '@/lib/rules';
import { useAppStore, useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  mapRowToListing,
  type SupabaseListingRow,
} from '@/lib/supabase/listings';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import { Listing } from '@/lib/types';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import {
  buildContextualWhatsAppMessage,
  buildWhatsAppUrl,
  normalizeWhatsAppPhone,
} from '@/lib/utils/whatsapp';
import {
  formatListingPrice,
  getListingNumericPriceInr,
  getListingVerticalConfig,
  isListingPriceOnRequest,
} from '@/lib/verticals/listing-vertical-config';

type SavedHubTab =
  | 'all'
  | 'places'
  | 'properties'
  | 'shop_food'
  | 'bulletins'
  | 'vehicles'
  | 'following';

export type SavedItemLiveStatus =
  | 'Sold / Rented'
  | 'Out of Stock'
  | 'Paused'
  | 'Unavailable'
  | 'Expired'
  | null;

interface HydratedSavedShopFoodItem {
  id: string;
  itemKind: 'product' | 'dish';
  title: string;
  price: number;
  unit: string;
  category: string;
  inStock: boolean;
  thumbnailUrl: string;
  listingId: string;
  shopName: string;
  shopLocality: string;
  shopPhone: string;
  liveStatus: SavedItemLiveStatus;
}

interface HydratedSavedBulletin {
  id: string;
  title: string;
  category: string;
  excerpt: string;
  createdAt: string;
  expiresAt: string | null;
  authorId: string;
  authorName: string;
  linkedListingId: string | null;
  linkedListingName: string | null;
  thumbnailUrl: string | null;
  liveStatus: SavedItemLiveStatus;
}

interface HydratedFollowedShop {
  id: string;
  title: string;
  locality: string;
  category: string;
  coverImage: string;
}

interface HydratedFollowedAuthor {
  id: string;
  name: string;
  role: string;
}

interface HydratedSavedVehicle {
  id: string;
  title: string;
  vehicleType: string;
  routeLabel: string;
  standLocality: string;
  priceInr: number;
  rateLabel: string;
  bookingModes: string[];
  driverName: string;
  contactPhone: string;
  photoUrl: string;
  liveStatus: SavedItemLiveStatus;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(val: string): boolean {
  return UUID_REGEX.test(val.trim());
}

function isPastTimestamp(iso: string | null | undefined): boolean {
  if (!iso || typeof iso !== 'string') return false;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms <= Date.now();
}

function getStatusPillStyle(status: SavedItemLiveStatus): {
  label: string;
  className: string;
} | null {
  if (!status) return null;
  switch (status) {
    case 'Sold / Rented':
      return {
        label: 'Sold / Rented',
        className:
          'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300',
      };
    case 'Out of Stock':
      return {
        label: 'Out of Stock',
        className:
          'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300',
      };
    case 'Paused':
      return {
        label: 'Paused',
        className:
          'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200',
      };
    case 'Expired':
      return {
        label: 'Expired',
        className:
          'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300',
      };
    case 'Unavailable':
    default:
      return {
        label: 'Unavailable',
        className:
          'border-slate-500/40 bg-slate-500/15 text-slate-700 dark:text-slate-300',
      };
  }
}

function SavedStatusPill({ status }: { status: SavedItemLiveStatus }) {
  const pill = getStatusPillStyle(status);
  if (!pill) return null;
  return (
    <span
      data-testid="saved-item-status-pill"
      data-status={pill.label}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider shrink-0 ${pill.className}`}
    >
      <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{pill.label}</span>
    </span>
  );
}

/**
 * Thumbnail component that gracefully falls back to the DD oodle brand mark
 * whenever an image URL is missing or fails to load (`onError`).
 */
function SavedThumbWithBrandFallback({
  src,
  alt,
  className = 'w-16 h-16',
  logoSize = 28,
}: {
  src?: string | null;
  alt: string;
  className?: string;
  logoSize?: number;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const cleanSrc = src?.trim() || '';
  const showFallback = !cleanSrc || failedSrc === cleanSrc;

  return (
    <div
      data-image-fallback={showFallback ? 'true' : 'false'}
      className={`relative rounded-xl overflow-hidden border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] shrink-0 flex items-center justify-center ${className}`}
    >
      {!showFallback ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={cleanSrc}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(cleanSrc)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div
          role="img"
          aria-label={alt}
          data-testid="ddoodle-logo-fallback"
          className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[var(--ps-surface-alt)] to-[var(--ps-bg)] p-2"
        >
          <DDoodleLogo variant="icon" size={logoSize} />
        </div>
      )}
    </div>
  );
}

function isRealEstateListing(listing: Listing): boolean {
  const vertical = String(listing.listing_vertical || '').toLowerCase();
  const rootKey = String(listing.root_key || '').toLowerCase();
  return (
    listing.category === 'real_estate' ||
    vertical === 'real_estate' ||
    rootKey === 'real_estate'
  );
}

function SavedHubContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { listings: storeListings } = useAppStore();
  const { user: authUser } = useAuth();
  const { activeHub, hubLocalities, office } = useAppConfig();
  const { openShareSheet } = useShare();
  const activeHubName = activeHub?.name || 'Churachandpur';
  const activeHubSlug = activeHub?.slug || 'churachandpur';

  const {
    isLoading: isStoreHydrating,
    savedItems,
    follows,
    favoriteLocalities,
    toggleSave,
    toggleFollow,
    refreshSavedInterests,
  } = useSavedInterests();

  const [activeTab, setActiveTab] = useState<SavedHubTab>('all');

  useEffect(() => {
    const requestedTab = (searchParams.get('tab') || '').toLowerCase().trim();
    if (!requestedTab) return;
    if (requestedTab === 'products' || requestedTab === 'shop_food') {
      setActiveTab('shop_food');
      return;
    }
    const validTabs: SavedHubTab[] = [
      'all',
      'places',
      'properties',
      'shop_food',
      'bulletins',
      'vehicles',
      'following',
    ];
    if (validTabs.includes(requestedTab as SavedHubTab)) {
      setActiveTab(requestedTab as SavedHubTab);
    }
  }, [searchParams]);

  const [remoteListings, setRemoteListings] = useState<Listing[]>([]);
  const [listingStatusMap, setListingStatusMap] = useState<
    Record<string, SavedItemLiveStatus>
  >({});
  const [savedShopFoodItems, setSavedShopFoodItems] = useState<
    HydratedSavedShopFoodItem[]
  >([]);
  const [savedBulletins, setSavedBulletins] = useState<HydratedSavedBulletin[]>(
    []
  );
  const [savedVehicles, setSavedVehicles] = useState<HydratedSavedVehicle[]>(
    []
  );
  const [followedShops, setFollowedShops] = useState<HydratedFollowedShop[]>(
    []
  );
  const [followedAuthors, setFollowedAuthors] = useState<
    HydratedFollowedAuthor[]
  >([]);
  const [printProfilesByListingId, setPrintProfilesByListingId] = useState<
    Record<string, PrintProfileBadgeSummary>
  >({});
  const [isHydratingEntities, setIsHydratingEntities] = useState(false);

  const savedListingIds = useMemo(
    () =>
      Array.from(
        new Set(
          savedItems
            .filter((s) => isMatchingSavedItemType(s.item_type, 'listing'))
            .map((s) => s.item_id)
        )
      ),
    [savedItems]
  );

  const savedShopFoodIds = useMemo(
    () =>
      Array.from(
        new Set(
          savedItems
            .filter((s) => isMatchingSavedItemType(s.item_type, 'product'))
            .map((s) => s.item_id)
        )
      ),
    [savedItems]
  );

  const savedBulletinIds = useMemo(
    () =>
      Array.from(
        new Set(
          savedItems
            .filter((s) => s.item_type === 'bulletin')
            .map((s) => s.item_id)
        )
      ),
    [savedItems]
  );

  const savedVehicleIds = useMemo(
    () =>
      Array.from(
        new Set(
          savedItems
            .filter((s) => s.item_type === 'vehicle')
            .map((s) => s.item_id)
        )
      ),
    [savedItems]
  );

  const followedShopIds = useMemo(
    () =>
      follows
        .filter((f) => f.target_type === 'shop_listing')
        .map((f) => f.target_id),
    [follows]
  );

  const followedAuthorIds = useMemo(
    () =>
      follows.filter((f) => f.target_type === 'author').map((f) => f.target_id),
    [follows]
  );

  const hydrateRelatedRecords = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setIsHydratingEntities(true);

    try {
      const uuidListingIds = savedListingIds.filter(isUuid);
      const uuidShopFoodIds = savedShopFoodIds.filter(isUuid);
      const uuidBulletinIds = savedBulletinIds.filter(isUuid);
      const uuidVehicleIds = savedVehicleIds.filter(isUuid);
      const uuidShopFollowIds = followedShopIds.filter(isUuid);
      const uuidAuthorFollowIds = followedAuthorIds.filter(isUuid);

      const [
        listingsRes,
        reProfilesRes,
        productsRes,
        dishesRes,
        bulletinsRes,
        vehiclesRes,
        shopsRes,
        authorsRes,
      ] = await Promise.all([
        uuidListingIds.length > 0
          ? supabase
              .from('listings')
              .select('*, categories(id, name, slug, type, parent_id)')
              .in('id', uuidListingIds)
          : Promise.resolve({ data: [], error: null }),
        uuidListingIds.length > 0
          ? supabase
              .from('listing_real_estate_profiles')
              .select('listing_id, availability_status')
              .in('listing_id', uuidListingIds)
          : Promise.resolve({ data: [], error: null }),
        uuidShopFoodIds.length > 0
          ? supabase
              .from('marketplace_products')
              .select(
                'id, title, price, unit, category, in_stock, is_active, is_published, paid_until, thumbnail_url, image_urls, listing_id, listings(id, title, locality, phone, contact_phone, status, lifecycle_status, paid_until)'
              )
              .in('id', uuidShopFoodIds)
          : Promise.resolve({ data: [], error: null }),
        uuidShopFoodIds.length > 0
          ? supabase
              .from('restaurant_menu_items')
              .select(
                'id, listing_id, name, category_name, base_price_inr, in_stock, image_url, listings(id, title, locality, phone, contact_phone, status, lifecycle_status, paid_until)'
              )
              .in('id', uuidShopFoodIds)
          : Promise.resolve({ data: [], error: null }),
        uuidBulletinIds.length > 0
          ? supabase
              .from('bulletins')
              .select(
                'id, title, category, content_json, excerpt, image_urls, created_at, expires_at, paid_until, status, author_id, linked_listing_id, profiles:author_id(full_name), listings:linked_listing_id(title)'
              )
              .in('id', uuidBulletinIds)
          : Promise.resolve({ data: [], error: null }),
        uuidVehicleIds.length > 0
          ? supabase
              .from('vehicle_listings')
              .select('*')
              .in('id', uuidVehicleIds)
          : Promise.resolve({ data: [], error: null }),
        uuidShopFollowIds.length > 0
          ? supabase
              .from('listings')
              .select(
                'id, title, locality, category, cover_image, status, lifecycle_status'
              )
              .in('id', uuidShopFollowIds)
          : Promise.resolve({ data: [], error: null }),
        uuidAuthorFollowIds.length > 0
          ? supabase
              .from('profiles')
              .select('id, full_name, role')
              .in('id', uuidAuthorFollowIds)
          : Promise.resolve({ data: [], error: null }),
      ]);

      // Build Real Estate availability map
      const reAvailMap: Record<string, string> = {};
      if (!reProfilesRes.error && Array.isArray(reProfilesRes.data)) {
        for (const r of reProfilesRes.data as Array<Record<string, unknown>>) {
          if (typeof r.listing_id === 'string' && typeof r.availability_status === 'string') {
            reAvailMap[r.listing_id] = r.availability_status.toLowerCase();
          }
        }
      }

      // 1. Saved Places & Properties + Status calculation
      if (!listingsRes.error && Array.isArray(listingsRes.data)) {
        const mappedListings: Listing[] = [];
        const nextStatusMap: Record<string, SavedItemLiveStatus> = {};

        for (const rawRow of listingsRes.data as unknown as Array<
          SupabaseListingRow & {
            lifecycle_status?: string | null;
            paid_until?: string | null;
          }
        >) {
          const mapped = mapRowToListing(rawRow);
          mappedListings.push(mapped);

          const rawStatus = String(rawRow.status || 'published').toLowerCase();
          const rawLifecycle = String(
            rawRow.lifecycle_status || 'active'
          ).toLowerCase();
          const reAvail = reAvailMap[mapped.id] || '';
          const isExpired =
            rawStatus === 'expired' || isPastTimestamp(rawRow.paid_until);

          let liveStatus: SavedItemLiveStatus = null;
          if (
            reAvail === 'sold_rented' ||
            reAvail === 'sold' ||
            reAvail === 'rented' ||
            rawStatus === 'sold' ||
            rawStatus === 'rented'
          ) {
            liveStatus = 'Sold / Rented';
          } else if (isExpired) {
            liveStatus = 'Expired';
          } else if (
            rawLifecycle === 'plan_paused' ||
            reAvail === 'paused' ||
            rawStatus === 'paused' ||
            rawStatus === 'suspended'
          ) {
            liveStatus = 'Paused';
          } else if (
            rawStatus === 'archived' ||
            rawStatus === 'rejected' ||
            rawStatus === 'draft' ||
            rawLifecycle === 'archived'
          ) {
            liveStatus = 'Unavailable';
          }
          nextStatusMap[mapped.id] = liveStatus;
        }

        setRemoteListings(mappedListings);
        setListingStatusMap(nextStatusMap);

        const loadedIds = mappedListings.map((l) => l.id).filter(isUuid);
        if (loadedIds.length > 0) {
          const { data: printRows } = await supabase
            .from('listing_print_profiles')
            .select('*')
            .in('listing_id', loadedIds);
          if (Array.isArray(printRows)) {
            const nextMap: Record<string, PrintProfileBadgeSummary> = {};
            const nowMs = Date.now();
            for (const row of printRows as Array<Record<string, unknown>>) {
              const prof = normalizeClientPrintProfile(row);
              if (prof) {
                nextMap[prof.listing_id] = {
                  listingId: prof.listing_id,
                  isFirstParty: prof.is_first_party_printswift,
                  isAcceptingOrders: prof.is_accepting_orders,
                  hasActiveEntitlement: prof.is_accepting_orders,
                  isBusyPaused: isPrintProfileBusyPaused(prof.busy_until, nowMs),
                  turnaroundBadge: prof.turnaround_badge,
                  capabilities: prof.capabilities,
                  verifiedCapabilities: prof.verified_capabilities,
                  rateCard: prof.rate_card,
                  directPayMaxInr: prof.payment_policy.direct_pay_max_inr,
                  shopUpiVerified: prof.payment_policy.shop_upi_verified,
                  allowEscrow: prof.payment_policy.allow_escrow,
                };
              }
            }
            setPrintProfilesByListingId(nextMap);
          }
        }
      }

      // 2. Saved Shop Products + Restaurant Dishes ("Shop & Food")
      const combinedShopFood: HydratedSavedShopFoodItem[] = [];

      let prodRows: unknown = productsRes.data;
      if (productsRes.error) {
        const retry = await supabase
          .from('marketplace_products')
          .select(
            'id, title, price, unit, category, in_stock, thumbnail_url, listing_id, listings(id, title, locality, contact_phone, status, lifecycle_status)'
          )
          .in('id', uuidShopFoodIds);
        prodRows = retry.data;
      }

      if (Array.isArray(prodRows)) {
        for (const r of prodRows as Array<Record<string, unknown>>) {
          const joined = Array.isArray(r.listings)
            ? (r.listings[0] as Record<string, unknown> | undefined)
            : (r.listings as Record<string, unknown> | null);

          const inStock = r.in_stock !== false;
          const isActive = r.is_active !== false;
          const isPublished = r.is_published !== false;
          const itemExpired = isPastTimestamp(
            typeof r.paid_until === 'string' ? r.paid_until : null
          );
          const parentLifecycle = String(
            joined?.lifecycle_status || 'active'
          ).toLowerCase();
          const parentStatus = String(
            joined?.status || 'published'
          ).toLowerCase();
          const parentExpired = isPastTimestamp(
            typeof joined?.paid_until === 'string' ? joined.paid_until : null
          );

          let liveStatus: SavedItemLiveStatus = null;
          if (!inStock) {
            liveStatus = 'Out of Stock';
          } else if (itemExpired || parentExpired) {
            liveStatus = 'Expired';
          } else if (parentLifecycle === 'plan_paused') {
            liveStatus = 'Paused';
          } else if (
            !isActive ||
            !isPublished ||
            parentStatus === 'archived' ||
            parentStatus === 'rejected'
          ) {
            liveStatus = 'Unavailable';
          }

          const imageUrls = Array.isArray(r.image_urls)
            ? (r.image_urls as string[])
            : [];
          const rawThumb =
            (typeof r.thumbnail_url === 'string' && r.thumbnail_url) ||
            imageUrls[0] ||
            '';

          combinedShopFood.push({
            id: String(r.id || ''),
            itemKind: 'product',
            title: String(r.title || 'Saved Product'),
            price: Number(r.price ?? 0),
            unit: String(r.unit || 'piece'),
            category: String(r.category || 'Shop Product'),
            inStock,
            thumbnailUrl: rawThumb ? resolveRemoteMediaUrl(rawThumb) : '',
            listingId: String(r.listing_id || ''),
            shopName: String(
              joined?.title || `Verified ${activeHubName} Shop`
            ).replace(/^\[SAMPLE\]\s*/i, ''),
            shopLocality: String(joined?.locality || activeHubName),
            shopPhone: String(
              joined?.phone || joined?.contact_phone || ''
            ).trim(),
            liveStatus,
          });
        }
      }

      if (!dishesRes.error && Array.isArray(dishesRes.data)) {
        for (const d of dishesRes.data as Array<Record<string, unknown>>) {
          const joined = Array.isArray(d.listings)
            ? (d.listings[0] as Record<string, unknown> | undefined)
            : (d.listings as Record<string, unknown> | null);

          const inStock = d.in_stock !== false;
          const parentLifecycle = String(
            joined?.lifecycle_status || 'active'
          ).toLowerCase();
          const parentStatus = String(
            joined?.status || 'published'
          ).toLowerCase();
          const parentExpired = isPastTimestamp(
            typeof joined?.paid_until === 'string' ? joined.paid_until : null
          );

          let liveStatus: SavedItemLiveStatus = null;
          if (!inStock) {
            liveStatus = 'Out of Stock';
          } else if (parentExpired) {
            liveStatus = 'Expired';
          } else if (parentLifecycle === 'plan_paused') {
            liveStatus = 'Paused';
          } else if (
            parentStatus === 'archived' ||
            parentStatus === 'rejected'
          ) {
            liveStatus = 'Unavailable';
          }

          const rawThumb =
            typeof d.image_url === 'string' && d.image_url ? d.image_url : '';

          combinedShopFood.push({
            id: String(d.id || ''),
            itemKind: 'dish',
            title: String(d.name || 'Saved Dish'),
            price: Number(d.base_price_inr ?? 0),
            unit: 'portion',
            category: String(d.category_name || 'Food & Dining'),
            inStock,
            thumbnailUrl: rawThumb ? resolveRemoteMediaUrl(rawThumb) : '',
            listingId: String(d.listing_id || ''),
            shopName: String(
              joined?.title || `Verified ${activeHubName} Kitchen`
            ).replace(/^\[SAMPLE\]\s*/i, ''),
            shopLocality: String(joined?.locality || activeHubName),
            shopPhone: String(
              joined?.phone || joined?.contact_phone || ''
            ).trim(),
            liveStatus,
          });
        }
      }

      setSavedShopFoodItems(combinedShopFood);

      // 3. Saved Bulletins
      if (!bulletinsRes.error && Array.isArray(bulletinsRes.data)) {
        const mappedBuls: HydratedSavedBulletin[] = [];
        for (const r of bulletinsRes.data as Array<Record<string, unknown>>) {
          const status = String(r.status || 'published').toLowerCase();
          const expIso =
            typeof r.expires_at === 'string' ? r.expires_at : null;
          const paidIso =
            typeof r.paid_until === 'string' ? r.paid_until : null;
          const isExpired =
            status === 'expired' ||
            isPastTimestamp(expIso) ||
            isPastTimestamp(paidIso);

          let liveStatus: SavedItemLiveStatus = null;
          if (isExpired) {
            liveStatus = 'Expired';
          } else if (status === 'paused' || status === 'suspended') {
            liveStatus = 'Paused';
          } else if (status !== 'published' && status !== 'active') {
            liveStatus = 'Unavailable';
          }

          const prof = Array.isArray(r.profiles)
            ? (r.profiles[0] as Record<string, unknown> | undefined)
            : (r.profiles as Record<string, unknown> | null);
          const list = Array.isArray(r.listings)
            ? (r.listings[0] as Record<string, unknown> | undefined)
            : (r.listings as Record<string, unknown> | null);
          const imgList = Array.isArray(r.image_urls)
            ? (r.image_urls as string[])
            : [];
          const thumb = imgList[0] ? resolveRemoteMediaUrl(imgList[0]) : null;

          const rawJson = r.content_json;
          const jsonText =
            rawJson &&
            typeof rawJson === 'object' &&
            'text' in rawJson &&
            typeof (rawJson as { text?: unknown }).text === 'string'
              ? (rawJson as { text: string }).text
              : '';

          mappedBuls.push({
            id: String(r.id || ''),
            title: String(r.title || 'Community Bulletin'),
            category: String(r.category || 'announcement'),
            excerpt: String(jsonText || r.excerpt || '').slice(0, 180),
            createdAt: String(r.created_at || new Date().toISOString()),
            expiresAt: expIso,
            authorId: String(r.author_id || ''),
            authorName: String(prof?.full_name || 'Verified Advertiser'),
            linkedListingId: r.linked_listing_id
              ? String(r.linked_listing_id)
              : null,
            linkedListingName: list?.title ? String(list.title) : null,
            thumbnailUrl: thumb,
            liveStatus,
          });
        }
        setSavedBulletins(mappedBuls);
      } else {
        setSavedBulletins([]);
      }

      // 4. Saved Vehicles
      if (!vehiclesRes.error && Array.isArray(vehiclesRes.data)) {
        const mappedVehicles: HydratedSavedVehicle[] = [];
        for (const r of vehiclesRes.data as Array<Record<string, unknown>>) {
          const isActive = r.is_active !== false;
          const status = String(r.status || 'published').toLowerCase();
          const paidIso =
            typeof r.paid_until === 'string' ? r.paid_until : null;

          let liveStatus: SavedItemLiveStatus = null;
          if (isPastTimestamp(paidIso) || status === 'expired') {
            liveStatus = 'Expired';
          } else if (!isActive || status === 'paused') {
            liveStatus = 'Paused';
          } else if (status === 'archived' || status === 'rejected') {
            liveStatus = 'Unavailable';
          }

          const rawModes = Array.isArray(r.booking_modes)
            ? (r.booking_modes as string[])
            : [];
          const perSeat = Number(r.price_per_seat_inr ?? 0);
          const fullReserve = Number(r.full_reserve_price_inr ?? 0);
          const baseRate = Number(r.base_rate_inr ?? 0);
          const displayPrice =
            perSeat > 0 ? perSeat : fullReserve > 0 ? fullReserve : baseRate;
          const rateLabel =
            perSeat > 0
              ? 'per seat'
              : fullReserve > 0
                ? 'full reserve'
                : 'starting fare';
          const photos = Array.isArray(r.photo_urls)
            ? (r.photo_urls as string[])
            : [];

          mappedVehicles.push({
            id: String(r.id || ''),
            title: String(r.title || r.vehicle_name || 'Saved Vehicle'),
            vehicleType: String(
              r.vehicle_type || 'passenger_service'
            ).replace(/_/g, ' '),
            routeLabel: String(
              r.route_summary || r.route_name || `${activeHubName} Route`
            ),
            standLocality: String(
              r.stand_locality || r.locality || activeHubName
            ),
            priceInr: displayPrice,
            rateLabel,
            bookingModes: rawModes,
            driverName: String(
              r.driver_name || r.operator_name || 'Verified Operator'
            ),
            contactPhone: String(r.contact_phone || r.phone || '').trim(),
            photoUrl: photos[0] ? resolveRemoteMediaUrl(photos[0]) : '',
            liveStatus,
          });
        }
        setSavedVehicles(mappedVehicles);
      } else {
        setSavedVehicles([]);
      }

      // 5. Followed Businesses
      if (!shopsRes.error && Array.isArray(shopsRes.data)) {
        const mappedShops = (shopsRes.data as Array<Record<string, unknown>>)
          .filter(
            (r) =>
              String(r.category || '') !== 'real_estate' &&
              (!r.lifecycle_status || r.lifecycle_status === 'active')
          )
          .map((r) => ({
            id: String(r.id || ''),
            title: String(r.title || 'Local Shop').replace(
              /^\[SAMPLE\]\s*/i,
              ''
            ),
            locality: String(r.locality || activeHubName),
            category: String(r.category || 'business'),
            coverImage: r.cover_image
              ? resolveRemoteMediaUrl(String(r.cover_image))
              : '',
          }));
        setFollowedShops(mappedShops);
      } else {
        setFollowedShops([]);
      }

      // 6. Followed Bulletin Publishers
      if (!authorsRes.error && Array.isArray(authorsRes.data)) {
        const mappedAuthors = (
          authorsRes.data as Array<Record<string, unknown>>
        ).map((r) => ({
          id: String(r.id || ''),
          name: String(r.full_name || 'Community Publisher'),
          role: String(r.role || 'owner'),
        }));
        setFollowedAuthors(mappedAuthors);
      } else {
        setFollowedAuthors([]);
      }
    } finally {
      setIsHydratingEntities(false);
    }
  }, [
    savedListingIds,
    savedShopFoodIds,
    savedBulletinIds,
    savedVehicleIds,
    followedShopIds,
    followedAuthorIds,
    activeHubName,
  ]);

  useEffect(() => {
    void hydrateRelatedRecords();
  }, [hydrateRelatedRecords]);

  // Combine in-memory listings + remote listings for savedListingIds
  const allSavedListings = useMemo(() => {
    const byId = new Map<string, Listing>();
    for (const l of storeListings) {
      byId.set(l.id, l);
    }
    for (const l of remoteListings) {
      byId.set(l.id, l);
    }
    return savedListingIds
      .map((id) => byId.get(id))
      .filter((l): l is Listing => Boolean(l));
  }, [storeListings, remoteListings, savedListingIds]);

  const savedPlaces = useMemo(
    () => allSavedListings.filter((l) => !isRealEstateListing(l)),
    [allSavedListings]
  );

  const savedProperties = useMemo(
    () => allSavedListings.filter((l) => isRealEstateListing(l)),
    [allSavedListings]
  );

  const totalSavedBookmarksCount =
    savedPlaces.length +
    savedProperties.length +
    savedShopFoodItems.length +
    savedBulletins.length +
    savedVehicles.length;

  const tabs: Array<{
    id: SavedHubTab;
    label: string;
    count: number;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'all',
      label: 'All',
      count: totalSavedBookmarksCount,
      icon: Layers,
    },
    {
      id: 'places',
      label: 'Places',
      count: savedPlaces.length,
      icon: MapPin,
    },
    {
      id: 'properties',
      label: 'Properties',
      count: savedProperties.length,
      icon: Home,
    },
    {
      id: 'shop_food',
      label: 'Shop & Food',
      count: savedShopFoodItems.length,
      icon: ShoppingBag,
    },
    {
      id: 'bulletins',
      label: 'Bulletins',
      count: savedBulletins.length,
      icon: Megaphone,
    },
    {
      id: 'vehicles',
      label: 'Vehicles',
      count: savedVehicles.length,
      icon: Car,
    },
    {
      id: 'following',
      label: 'Following',
      count: followedShops.length + followedAuthors.length,
      icon: Users,
    },
  ];

  const renderListingOrPropertyCard = (listing: Listing, isProperty: boolean) => {
    const { title: cleanTitle, isSample } = splitSamplePrefix(listing.title);
    const printProf = printProfilesByListingId[listing.id] ?? null;
    const config = getListingVerticalConfig(listing, {
      printProfile: printProf,
    });
    const primaryAction: ListingPrimaryAction = resolveListingPrimaryAction(
      listing,
      {
        printProfile: printProf,
      }
    );
    const showPrice =
      isProperty ||
      config.vertical === 'real_estate' ||
      isListingPriceOnRequest(listing) ||
      getListingNumericPriceInr(listing, config.vertical) !== null;
    const priceLabel = showPrice
      ? formatListingPrice(listing, { compact: isProperty })
      : null;
    const localityText =
      formatLocalityBreadcrumb(
        listing.locality_id || listing.locality,
        hubLocalities
      ) || listing.locality;
    const liveStatus = listingStatusMap[listing.id] ?? null;
    const isCivic =
      listing.listing_vertical === 'public_civic' ||
      listing.is_civic_record === true ||
      listing.category === 'public_place';

    return (
      <article
        key={listing.id}
        data-testid={`saved-${isProperty ? 'property' : 'place'}-card-${listing.id}`}
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col justify-between gap-3 hover:border-[var(--ps-accent)]/60 transition-colors"
      >
        <div className="flex items-start gap-3">
          <SavedThumbWithBrandFallback
            src={listing.coverImage}
            alt={cleanTitle}
            className="w-20 h-20"
            logoSize={30}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-accent)]">
                  {isProperty
                    ? 'Property'
                    : CATEGORY_LABELS[listing.category] || 'Place'}
                </span>
                {liveStatus && <SavedStatusPill status={liveStatus} />}
              </div>
              {listing.rating > 0 && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-500">
                  <Star
                    className="w-3.5 h-3.5 fill-amber-400"
                    aria-hidden="true"
                  />
                  <span>{listing.rating.toFixed(1)}</span>
                </span>
              )}
            </div>
            <div className="flex items-start gap-1.5">
              <h2 className="text-sm font-bold text-[var(--ps-text)] line-clamp-1 min-w-0">
                {cleanTitle}
              </h2>
              {isSample && (
                <span className="shrink-0 rounded border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[var(--ps-text-muted)]">
                  Sample
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--ps-text-muted)] flex items-center gap-1 truncate">
              <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{localityText}</span>
            </p>
            {priceLabel && (
              <p
                data-testid="saved-place-price"
                className="text-xs font-extrabold text-[var(--ps-accent)] tabular-nums"
              >
                {priceLabel}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--ps-border)]/70">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {isCivic ? (
              <Link
                href={`/explore?civic=${encodeURIComponent(listing.id)}`}
                data-testid={`saved-civic-view-info-${listing.id}`}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity whitespace-nowrap"
              >
                <span>View Info &amp; Map</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            ) : liveStatus === 'Sold / Rented' ||
            liveStatus === 'Unavailable' ||
            liveStatus === 'Expired' ? (
              <Link
                href={`/listing/${encodeURIComponent(listing.id)}`}
                className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:border-[var(--ps-accent)] transition-colors"
              >
                <span>View Details</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            ) : (
              <ListingPrimaryActionButton
                listing={listing}
                action={primaryAction}
                testId={`saved-place-primary-cta-${listing.id}`}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap"
              />
            )}

            <button
              type="button"
              onClick={() =>
                openShareSheet({
                  title: cleanTitle,
                  subtitle: localityText || activeHubName,
                  text: `${cleanTitle}${priceLabel ? ` (${priceLabel})` : ''} in ${localityText || activeHubName} on DD oodle`,
                  url: isCivic
                    ? `/explore?civic=${encodeURIComponent(listing.id)}`
                    : `/listing/${encodeURIComponent(listing.id)}`,
                  imageUrl: listing.coverImage || null,
                  verticalBadge: isCivic
                    ? 'Public & Govt'
                    : isProperty
                      ? 'Real Estate'
                      : 'Local Place',
                  locality: localityText || activeHubName,
                  priceLabel: priceLabel || null,
                })
              }
              aria-label={`Share ${cleanTitle}`}
              data-testid={`saved-share-${listing.id}`}
              className="min-h-[44px] min-w-[44px] h-11 w-11 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-accent)] hover:border-[var(--ps-accent)] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Share2 className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              void toggleSave(isProperty ? 'property' : 'listing', listing.id)
            }
            data-testid={`saved-remove-${listing.id}`}
            className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Remove</span>
          </button>
        </div>
      </article>
    );
  };

  const renderShopFoodCard = (item: HydratedSavedShopFoodItem) => {
    const clean = splitSamplePrefix(item.title);
    const cleanShop = splitSamplePrefix(item.shopName);
    const itemAnchorHref =
      item.itemKind === 'dish'
        ? `/listing/${encodeURIComponent(item.listingId)}?tab=menu&dish=${encodeURIComponent(item.id)}&item=${encodeURIComponent(item.id)}#dish-${encodeURIComponent(item.id)}`
        : `/listing/${encodeURIComponent(item.listingId)}?tab=catalogue&product=${encodeURIComponent(item.id)}&item=${encodeURIComponent(item.id)}#product-${encodeURIComponent(item.id)}`;

    const waDigits = normalizeWhatsAppPhone(item.shopPhone);
    const waHref = waDigits
      ? buildWhatsAppUrl(
          waDigits,
          buildContextualWhatsAppMessage({
            type: 'listing_enquiry',
            listingTitle: cleanShop.title,
            locality: item.shopLocality,
            customNote: `Saw saved ${item.itemKind === 'dish' ? 'dish' : 'product'} "${clean.title}" (₹${item.price.toLocaleString('en-IN')}/${item.unit}) on DD oodle.`,
          })
        )
      : null;

    return (
      <article
        key={`${item.itemKind}:${item.id}`}
        data-testid={`saved-product-card-${item.id}`}
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col justify-between gap-3 hover:border-[var(--ps-accent)]/60 transition-colors"
      >
        <div className="flex items-start gap-3">
          <SavedThumbWithBrandFallback
            src={item.thumbnailUrl}
            alt={clean.title}
            className="w-16 h-16"
            logoSize={26}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-1.5 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ps-accent)]">
                  {item.itemKind === 'dish' ? (
                    <UtensilsCrossed className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <ShoppingBag className="w-3 h-3" aria-hidden="true" />
                  )}
                  <span>{item.category}</span>
                </span>
                {item.liveStatus ? (
                  <SavedStatusPill status={item.liveStatus} />
                ) : (
                  <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                    In Stock
                  </span>
                )}
              </div>
            </div>
            <h2 className="text-sm font-bold text-[var(--ps-text)] line-clamp-1">
              {clean.title}
            </h2>
            <p className="text-sm font-extrabold text-[var(--ps-text)] tabular-nums">
              ₹{item.price.toLocaleString('en-IN')}{' '}
              <span className="text-xs font-normal text-[var(--ps-text-muted)]">
                / {item.unit}
              </span>
            </p>
            <p className="text-xs text-[var(--ps-text-muted)] truncate">
              {cleanShop.title} ·{' '}
              {formatLocalityBreadcrumb(item.shopLocality, hubLocalities) ||
                item.shopLocality}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ps-border)]/70">
          <div className="flex items-center gap-1.5">
            {item.listingId && (
              <Link
                href={itemAnchorHref}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-95"
              >
                <Store className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {item.itemKind === 'dish' ? 'View in Menu' : 'View in Shop'}
                </span>
              </Link>
            )}
            {waHref && (
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] inline-flex items-center gap-1"
              >
                <MessageCircle
                  className="w-3.5 h-3.5 text-emerald-600"
                  aria-hidden="true"
                />
                <span>WhatsApp</span>
              </a>
            )}
            <ShareButton
              compact
              title={clean.title}
              subtitle={cleanShop.title}
              text={`${clean.title} (₹${item.price.toLocaleString('en-IN')}/${item.unit}) at ${cleanShop.title} on DD oodle`}
              url={itemAnchorHref}
              imageUrl={item.thumbnailUrl || null}
              categoryLabel={item.category}
              verticalBadge={
                item.itemKind === 'dish' ? 'Food & Dining' : 'Local Shop'
              }
              locality={item.shopLocality}
              priceLabel={`₹${item.price.toLocaleString('en-IN')} / ${item.unit}`}
              label={`Share ${clean.title}`}
              testId={`saved-share-product-${item.id}`}
              className="min-h-[44px] min-w-[44px] h-11 w-11 rounded-xl"
            />
          </div>

          <button
            type="button"
            onClick={() => void toggleSave(item.itemKind, item.id)}
            data-testid={`saved-remove-product-${item.id}`}
            className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Remove</span>
          </button>
        </div>
      </article>
    );
  };

  const renderBulletinCard = (bul: HydratedSavedBulletin) => (
    <article
      key={bul.id}
      data-testid={`saved-bulletin-card-${bul.id}`}
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col justify-between gap-3 hover:border-[var(--ps-accent)]/60 transition-colors"
    >
      <div className="flex items-start gap-3">
        <SavedThumbWithBrandFallback
          src={bul.thumbnailUrl}
          alt={bul.title}
          className="w-16 h-16"
          logoSize={26}
        />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="px-2 py-0.5 rounded-full bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] text-[11px] font-bold uppercase tracking-wider">
                {bul.category}
              </span>
              {bul.liveStatus && <SavedStatusPill status={bul.liveStatus} />}
            </div>
            <span className="text-[11px] text-[var(--ps-text-muted)]">
              {new Date(bul.createdAt).toLocaleDateString('en-IN', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}
            </span>
          </div>
          <h2 className="text-sm font-bold text-[var(--ps-text)] line-clamp-1">
            {bul.title}
          </h2>
          {bul.excerpt && (
            <p className="text-xs text-[var(--ps-text-muted)] line-clamp-2">
              {bul.excerpt}
            </p>
          )}
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Posted by{' '}
            <strong className="text-[var(--ps-text)]">{bul.authorName}</strong>
            {bul.linkedListingName ? ` · ${bul.linkedListingName}` : ''}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--ps-border)]/70">
        <div className="flex items-center gap-1.5">
          <Link
            href={`/bulletin?post=${encodeURIComponent(bul.id)}`}
            className="min-h-[44px] px-3 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-95"
          >
            <span>Open Bulletin</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
          <ShareButton
            compact
            title={bul.title}
            subtitle={bul.linkedListingName || bul.authorName}
            text={`${bul.title} — ${bul.category} on DD oodle Bulletin`}
            url={`/bulletin?post=${encodeURIComponent(bul.id)}`}
            imageUrl={bul.thumbnailUrl || null}
            verticalBadge="Community Bulletin"
            categoryLabel={bul.category}
            label={`Share ${bul.title}`}
            testId={`saved-share-bulletin-${bul.id}`}
            className="min-h-[44px] min-w-[44px] h-11 w-11 rounded-xl"
          />
        </div>
        <button
          type="button"
          onClick={() => void toggleSave('bulletin', bul.id)}
          data-testid={`saved-remove-bulletin-${bul.id}`}
          className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Remove</span>
        </button>
      </div>
    </article>
  );

  const renderVehicleCard = (vehicle: HydratedSavedVehicle) => {
    const clean = splitSamplePrefix(vehicle.title);
    const waDigits = normalizeWhatsAppPhone(vehicle.contactPhone);
    const waHref = waDigits
      ? buildWhatsAppUrl(
          waDigits,
          buildContextualWhatsAppMessage({
            type: 'listing_enquiry',
            listingTitle: clean.title,
            locality: vehicle.standLocality,
            customNote: `Inquiring about saved vehicle (${vehicle.routeLabel} • ${vehicle.rateLabel}: ₹${vehicle.priceInr.toLocaleString('en-IN')}).`,
          })
        )
      : null;

    return (
      <article
        key={vehicle.id}
        data-testid={`saved-vehicle-card-${vehicle.id}`}
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col justify-between gap-3 hover:border-[var(--ps-accent)]/60 transition-colors"
      >
        <div className="flex items-start gap-3">
          <SavedThumbWithBrandFallback
            src={vehicle.photoUrl}
            alt={clean.title}
            className="w-16 h-16"
            logoSize={26}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-1.5 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-accent)]">
                  {vehicle.vehicleType}
                </span>
                {vehicle.liveStatus && (
                  <SavedStatusPill status={vehicle.liveStatus} />
                )}
              </div>
              {vehicle.priceInr > 0 && (
                <span className="text-xs font-extrabold text-[var(--ps-text)] tabular-nums">
                  ₹{vehicle.priceInr.toLocaleString('en-IN')}{' '}
                  <span className="font-normal text-[var(--ps-text-muted)]">
                    / {vehicle.rateLabel}
                  </span>
                </span>
              )}
            </div>
            <h2 className="text-sm font-bold text-[var(--ps-text)] line-clamp-1">
              {clean.title}
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)] truncate">
              {vehicle.routeLabel}
            </p>
            <p className="text-[11px] text-[var(--ps-text-muted)] flex items-center gap-1 truncate">
              <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {formatLocalityBreadcrumb(
                  vehicle.standLocality,
                  hubLocalities
                ) || vehicle.standLocality}{' '}
                · {vehicle.driverName}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ps-border)]/70">
          <div className="flex items-center gap-1.5">
            <Link
              href={`/vehicles?vehicle=${encodeURIComponent(vehicle.id)}`}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-95"
            >
              <Car className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Book / View</span>
            </Link>
            {waHref && (
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] inline-flex items-center gap-1"
              >
                <MessageCircle
                  className="w-3.5 h-3.5 text-emerald-600"
                  aria-hidden="true"
                />
                <span>WhatsApp</span>
              </a>
            )}
            <ShareButton
              compact
              title={clean.title}
              subtitle={vehicle.routeLabel}
              text={`${clean.title} (${vehicle.routeLabel}) on DD oodle Vehicles`}
              url={`/vehicles?vehicle=${encodeURIComponent(vehicle.id)}`}
              imageUrl={vehicle.photoUrl || null}
              verticalBadge="Vehicles & Rentals"
              locality={vehicle.standLocality}
              priceLabel={
                vehicle.priceInr > 0
                  ? `₹${vehicle.priceInr.toLocaleString('en-IN')} / ${vehicle.rateLabel}`
                  : null
              }
              label={`Share ${clean.title}`}
              testId={`saved-share-vehicle-${vehicle.id}`}
              className="min-h-[44px] min-w-[44px] h-11 w-11 rounded-xl"
            />
          </div>

          <button
            type="button"
            onClick={() => void toggleSave('vehicle', vehicle.id)}
            data-testid={`saved-remove-vehicle-${vehicle.id}`}
            className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Remove</span>
          </button>
        </div>
      </article>
    );
  };

  return (
    <div
      data-testid="saved-hub-page"
      className="mx-auto w-full max-w-6xl px-4 sm:px-6 py-5 sm:py-6 space-y-5 bg-[var(--ps-bg)] text-[var(--ps-text)]"
    >
      {/* Header */}
      <section className="space-y-3 border-b border-[var(--ps-border)] pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--ps-text)] flex items-center gap-2">
              <BookmarkCheck
                className="w-5 h-5 text-[var(--ps-accent)] shrink-0"
                aria-hidden="true"
              />
              <span>Saved Bookmarks</span>
            </h1>
            <p className="text-xs sm:text-sm text-[var(--ps-text-muted)]">
              Your bookmarked places, properties, shop products, dishes,
              bulletins, and vehicles in {activeHubName}.
              {!authUser && (
                <span className="ml-1 font-medium text-[var(--ps-accent)]">
                  (Guest items automatically merge into your account when you
                  sign in.)
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            {favoriteLocalities.length > 0 && (
              <Link
                href="/settings#my-area"
                data-testid="saved-my-area-badge"
                className="min-h-[44px] h-11 px-3 rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 text-xs font-bold text-[var(--ps-accent)] inline-flex items-center gap-1.5 hover:bg-[var(--ps-accent)]/15 transition-colors"
              >
                <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>My Area: {favoriteLocalities.join(', ')}</span>
              </Link>
            )}
            <Link
              href="/activity"
              data-testid="saved-to-activity-link"
              className="min-h-[44px] h-11 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] inline-flex items-center gap-1.5"
            >
              <Activity
                className="w-3.5 h-3.5 text-[var(--ps-accent)]"
                aria-hidden="true"
              />
              <span>Orders &amp; Trips</span>
            </Link>
            <button
              type="button"
              onClick={() => {
                void refreshSavedInterests();
                void hydrateRelatedRecords();
              }}
              aria-label="Refresh saved bookmarks"
              className="min-h-[44px] h-11 px-3.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isHydratingEntities ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Category Tabs: All | Places | Properties | Shop & Food | Bulletins | Vehicles | Following */}
        <div
          role="tablist"
          aria-label="Saved bookmark categories"
          data-testid="saved-category-tabs"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-testid={`saved-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[44px] h-11 px-3.5 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                    : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded text-[11px] font-bold tabular-nums ${
                    isActive
                      ? 'bg-white/20 text-[var(--ps-accent-fg)]'
                      : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {isStoreHydrating || isHydratingEntities ? (
        <SkeletonCardList count={4} />
      ) : (
        <>
          {/* TAB 0: ALL SAVED BOOKMARKS */}
          {activeTab === 'all' && (
            <section data-testid="saved-all-panel" className="space-y-6">
              {totalSavedBookmarksCount === 0 ? (
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-10 text-center space-y-3">
                  <Bookmark className="w-8 h-8 mx-auto text-[var(--ps-text-muted)]" />
                  <h2 className="text-base font-bold text-[var(--ps-text)]">
                    No saved bookmarks yet
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] max-w-md mx-auto">
                    Tap the Bookmark icon on any place, property, shop product,
                    dish, community bulletin, or vehicle to keep it handy here.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <Link
                      href="/explore"
                      className="inline-flex min-h-[44px] h-11 px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold items-center gap-1.5"
                    >
                      <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Explore Map</span>
                    </Link>
                    <Link
                      href="/marketplace"
                      className="inline-flex min-h-[44px] h-11 px-4 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] text-xs font-bold items-center gap-1.5"
                    >
                      <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Browse Shop &amp; Food</span>
                    </Link>
                  </div>
                </div>
              ) : (
                <>
                  {savedPlaces.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Places ({savedPlaces.length})
                        </h2>
                        <button
                          type="button"
                          onClick={() => setActiveTab('places')}
                          className="text-xs font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                        >
                          View all Places →
                        </button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {savedPlaces.map((listing) =>
                          renderListingOrPropertyCard(listing, false)
                        )}
                      </div>
                    </div>
                  )}

                  {savedProperties.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Properties ({savedProperties.length})
                        </h2>
                        <button
                          type="button"
                          onClick={() => setActiveTab('properties')}
                          className="text-xs font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                        >
                          View all Properties →
                        </button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {savedProperties.map((listing) =>
                          renderListingOrPropertyCard(listing, true)
                        )}
                      </div>
                    </div>
                  )}

                  {savedShopFoodItems.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Shop &amp; Food ({savedShopFoodItems.length})
                        </h2>
                        <button
                          type="button"
                          onClick={() => setActiveTab('shop_food')}
                          className="text-xs font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                        >
                          View all Shop &amp; Food →
                        </button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {savedShopFoodItems.map(renderShopFoodCard)}
                      </div>
                    </div>
                  )}

                  {savedBulletins.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Bulletins ({savedBulletins.length})
                        </h2>
                        <button
                          type="button"
                          onClick={() => setActiveTab('bulletins')}
                          className="text-xs font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                        >
                          View all Bulletins →
                        </button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {savedBulletins.map(renderBulletinCard)}
                      </div>
                    </div>
                  )}

                  {savedVehicles.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Vehicles ({savedVehicles.length})
                        </h2>
                        <button
                          type="button"
                          onClick={() => setActiveTab('vehicles')}
                          className="text-xs font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                        >
                          View all Vehicles →
                        </button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {savedVehicles.map(renderVehicleCard)}
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {/* TAB 1: SAVED PLACES */}
          {activeTab === 'places' && (
            <section data-testid="saved-places-panel" className="space-y-4">
              {savedPlaces.length === 0 ? (
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-10 text-center space-y-3">
                  <MapPin className="w-8 h-8 mx-auto text-[var(--ps-text-muted)]" />
                  <h2 className="text-base font-bold text-[var(--ps-text)]">
                    No saved places yet
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] max-w-md mx-auto">
                    Tap the Bookmark icon on any shop, café, hotel, print
                    counter, or venue in {activeHubName} to save it here.
                  </p>
                  <Link
                    href="/explore"
                    className="inline-flex min-h-[44px] h-11 px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold items-center gap-1.5"
                  >
                    <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Explore {activeHubName} Map</span>
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {savedPlaces.map((listing) =>
                    renderListingOrPropertyCard(listing, false)
                  )}
                </div>
              )}
            </section>
          )}

          {/* TAB 2: SAVED PROPERTIES */}
          {activeTab === 'properties' && (
            <section data-testid="saved-properties-panel" className="space-y-4">
              {savedProperties.length === 0 ? (
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-10 text-center space-y-3">
                  <Home className="w-8 h-8 mx-auto text-[var(--ps-text-muted)]" />
                  <h2 className="text-base font-bold text-[var(--ps-text)]">
                    No saved properties yet
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] max-w-md mx-auto">
                    Bookmark plots, homes, rentals, or commercial properties on
                    the Real Estate map to compare them and track their live
                    availability status.
                  </p>
                  <Link
                    href="/explore?vertical=real_estate"
                    className="inline-flex min-h-[44px] h-11 px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold items-center gap-1.5"
                  >
                    <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Browse Real Estate</span>
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {savedProperties.map((listing) =>
                    renderListingOrPropertyCard(listing, true)
                  )}
                </div>
              )}
            </section>
          )}

          {/* TAB 3: SAVED SHOP & FOOD */}
          {activeTab === 'shop_food' && (
            <section data-testid="saved-products-panel" className="space-y-4">
              {savedShopFoodItems.length === 0 ? (
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-10 text-center space-y-3">
                  <ShoppingBag className="w-8 h-8 mx-auto text-[var(--ps-text-muted)]" />
                  <h2 className="text-base font-bold text-[var(--ps-text)]">
                    No saved products or dishes yet
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] max-w-md mx-auto">
                    Save local storefront items or restaurant menu dishes to
                    compare prices, check stock status, or order later.
                  </p>
                  <Link
                    href="/marketplace"
                    className="inline-flex min-h-[44px] h-11 px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold items-center gap-1.5"
                  >
                    <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Browse Shop &amp; Food</span>
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {savedShopFoodItems.map(renderShopFoodCard)}
                </div>
              )}
            </section>
          )}

          {/* TAB 4: SAVED BULLETINS */}
          {activeTab === 'bulletins' && (
            <section data-testid="saved-bulletins-panel" className="space-y-4">
              {savedBulletins.length === 0 ? (
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-10 text-center space-y-3">
                  <Megaphone className="w-8 h-8 mx-auto text-[var(--ps-text-muted)]" />
                  <h2 className="text-base font-bold text-[var(--ps-text)]">
                    No saved bulletins yet
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] max-w-md mx-auto">
                    Bookmark community announcements, job openings, and local
                    events on the Bulletin Board so you can find them even after
                    they expire.
                  </p>
                  <Link
                    href="/bulletin"
                    className="inline-flex min-h-[44px] h-11 px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold items-center gap-1.5"
                  >
                    <Megaphone className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Open Bulletin Board</span>
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {savedBulletins.map(renderBulletinCard)}
                </div>
              )}
            </section>
          )}

          {/* TAB 5: SAVED VEHICLES */}
          {activeTab === 'vehicles' && (
            <section data-testid="saved-vehicles-panel" className="space-y-4">
              {savedVehicles.length === 0 ? (
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-10 text-center space-y-3">
                  <Car className="w-8 h-8 mx-auto text-[var(--ps-text-muted)]" />
                  <h2 className="text-base font-bold text-[var(--ps-text)]">
                    No saved vehicles yet
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] max-w-md mx-auto">
                    Bookmark scheduled line cruisers, passenger Wingers, or
                    cargo pickups from Vehicles &amp; Rentals to book seats or
                    charter trips quickly.
                  </p>
                  <Link
                    href="/vehicles"
                    className="inline-flex min-h-[44px] h-11 px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold items-center gap-1.5"
                  >
                    <Car className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Browse Vehicles &amp; Rentals</span>
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {savedVehicles.map(renderVehicleCard)}
                </div>
              )}
            </section>
          )}

          {/* TAB 6: FOLLOWING (BUSINESSES & BULLETIN PUBLISHERS) */}
          {activeTab === 'following' && (
            <section data-testid="saved-following-panel" className="space-y-4">
              {followedShops.length === 0 && followedAuthors.length === 0 ? (
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-10 text-center space-y-3">
                  <Users className="w-8 h-8 mx-auto text-[var(--ps-text-muted)]" />
                  <h2 className="text-base font-bold text-[var(--ps-text)]">
                    Not following any businesses or publishers yet
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] max-w-md mx-auto">
                    Follow local businesses and bulletin publishers to receive
                    bell notifications whenever they post a new Bulletin, Offer,
                    or Event, and filter feeds with the &ldquo;Following&rdquo;
                    chip.
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Link
                      href="/marketplace"
                      className="inline-flex min-h-[44px] h-11 px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold items-center gap-1.5"
                    >
                      <Store className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Explore Businesses</span>
                    </Link>
                    <Link
                      href="/bulletin"
                      className="inline-flex min-h-[44px] h-11 px-4 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] text-xs font-bold items-center gap-1.5"
                    >
                      <Megaphone className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Explore Bulletins</span>
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {followedShops.length > 0 && (
                    <div className="space-y-2.5">
                      <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Followed Businesses ({followedShops.length})
                      </h2>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {followedShops.map((shop) => (
                          <div
                            key={shop.id}
                            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <SavedThumbWithBrandFallback
                                src={shop.coverImage}
                                alt={shop.title}
                                className="w-11 h-11"
                                logoSize={22}
                              />
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-[var(--ps-text)] truncate">
                                  {shop.title}
                                </p>
                                <p className="text-xs text-[var(--ps-text-muted)] truncate">
                                  {formatLocalityBreadcrumb(
                                    shop.locality,
                                    hubLocalities
                                  ) || shop.locality}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Link
                                href={`/listing/${encodeURIComponent(shop.id)}`}
                                className="min-h-[44px] h-11 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] inline-flex items-center"
                              >
                                View
                              </Link>
                              <button
                                type="button"
                                onClick={() =>
                                  void toggleFollow('shop_listing', shop.id)
                                }
                                className="min-h-[44px] h-11 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <UserCheck
                                  className="w-3.5 h-3.5"
                                  aria-hidden="true"
                                />
                                <span>Unfollow</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {followedAuthors.length > 0 && (
                    <div className="space-y-2.5">
                      <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Followed Bulletin Publishers ({followedAuthors.length})
                      </h2>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {followedAuthors.map((author) => (
                          <div
                            key={author.id}
                            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-xl bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] flex items-center justify-center shrink-0">
                                <DDoodleLogo variant="icon" size={22} />
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-[var(--ps-text)] truncate">
                                  {author.name}
                                </p>
                                <p className="text-xs text-[var(--ps-text-muted)] capitalize">
                                  {author.role.replace(/_/g, ' ')}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void toggleFollow('author', author.id)
                              }
                              className="min-h-[44px] h-11 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                            >
                              <UserCheck
                                className="w-3.5 h-3.5"
                                aria-hidden="true"
                              />
                              <span>Unfollow</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

export default function SavedHubPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 py-6">
          <SkeletonCardList count={4} />
        </div>
      }
    >
      <SavedHubContent />
    </Suspense>
  );
}
