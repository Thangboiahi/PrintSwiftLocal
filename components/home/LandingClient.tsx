'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { useHydrated } from '@/hooks/useHydrated';
import {
  ArrowLeftRight,
  ArrowRight,
  BadgeCheck,
  Bike,
  Building2,
  Car,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  KeyRound,
  Languages,
  Loader2,
  Lock,
  MapPin,
  Megaphone,
  Package,
  Palette,
  Pin,
  PlayCircle,
  Printer,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  Sparkles,
  Star,
  Store,
  Truck,
  Users,
  Wallet,
  Wifi,
  QrCode,
} from 'lucide-react';
import {
  FALLBACK_VEHICLE_TYPES,
  type DeliveryServiceMode,
  type VehicleTypeItem,
} from '@/lib/pick-n-drop/types';
import {
  ROUTES,
  buildBulletinRoute,
  buildVehicleDetailRoute,
} from '@/lib/routes';
import {
  ACTIVE_BULLETIN_STATUSES,
  buildActiveBulletinOrFilter,
} from '@/lib/bulletins/active-filter';
import { useAppConfig, useHub } from '@/components/providers/AppConfigProvider';
import {
  DEFAULT_APP_IDENTITY,
  DEFAULT_OFFICE_AND_CONTACT,
  DEFAULT_OPERATIONS_CONFIG,
  DEFAULT_SERVICE_HUB,
  isRealHubUuid,
} from '@/lib/config/types';
import { PromoBannerSlot } from '@/components/ui/PromoBannerSlot';
import { ShareButton } from '@/components/ui/ShareButton';
import type { FeaturedSlotSection } from '@/components/home/GetFeaturedModal';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import {
  DAYS_PER_MONTH,
  computeSavingsVsMonthlyPerDay,
  formatPerDayPrice,
  formatPeriodCycleSuffix,
  isStrictPublicBasePlan,
  normalizeStandardDurationDays,
  type PlanDisplayPerk,
} from '@/lib/subscriptions/plan-perks';
import {
  EMPTY_PUBLIC_USER_PLAN_SNAPSHOT,
  sortPublicBasePlansForUser,
  type PublicUserPlanSnapshot,
} from '@/lib/subscriptions/public-plan-state';
import { authedRpc } from '@/lib/supabase/authed-rpc';

const GetFeaturedModal = dynamic(
  () =>
    import('@/components/home/GetFeaturedModal').then(
      (m) => m.GetFeaturedModal
    ),
  { ssr: false }
);
const UniversalPaymentModal = dynamic(
  () =>
    import('@/components/payments/UniversalPaymentModal').then(
      (m) => m.UniversalPaymentModal
    ),
  { ssr: false }
);
import { useHomepageDirectSubscribe } from '@/components/home/useHomepageDirectSubscribe';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import {
  formatStartingRateLabel,
  getVerifiedCapabilityChipLabels,
  isPrintProfileBusyPaused,
  normalizeClientPrintProfile,
  TURNAROUND_BADGE_LABELS,
  type PrintSpotlightItem,
} from '@/lib/print-orders/client-helpers';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import { useAuth } from '@/lib/store';
import type {
  LandingCivicAlertItem,
  LandingCivicHighlightItem,
  LandingDishPreviewItem,
  LandingFoodShopItem,
  LandingRealEstateItem,
  LandingVenueStayItem,
} from '@/lib/home/landing-types';
import { UniversalAppSearch } from '@/components/home/UniversalAppSearch';
import {
  HubServiceLauncherAndCivicStrip,
  HubVerticalSpotlights,
  isHubModuleEnabled,
} from '@/components/home/LandingLaunchpadSections';
import { getIconByKey } from '@/lib/icons/registry';
import {
  type HomepageContainerRecord,
  type HomepageItemRecord,
  type PopularLocalityRecord,
} from '@/lib/home/homepage-config';
import { attachPublicAuthorProfiles } from '@/lib/supabase/public-profiles';
import {
  formatPriceOrRequest,
  getListingVerticalConfig,
} from '@/lib/verticals/listing-vertical-config';
import type { Listing, ListingCategory } from '@/lib/types';
import type { ListingVertical } from '@/lib/verticals/types';

export interface LandingListingPreview {
  id: string;
  title: string;
  category: string;
  subcategory: string;
  listingVertical?: string | null;
  /** Raw `listings.vertical_summary` — lets cards resolve the shared vertical config. */
  verticalSummary?: Record<string, unknown> | null;
  isBusTravel?: boolean;
  locality: string;
  address: string;
  rating: number;
  reviewCount: number;
  imageUrl: string | null;
}

export interface LandingMarketPreview {
  id: string;
  listingId?: string;
  title: string;
  price: number;
  unit: string;
  category: string;
  inStock: boolean;
  thumbnailUrl: string | null;
  shopName: string;
  shopLocality: string;
}

export interface LandingBulletinPreview {
  id: string;
  title: string;
  excerpt: string;
  category: string;
  isPinned: boolean;
  hasVideo: boolean;
  authorName: string;
  createdAt: string;
  linkedListingId?: string | null;
  linkedProductId?: string | null;
  linkedUrl?: string | null;
}

export interface LandingFeaturedPlanPriceSlab {
  id: string;
  billing_cycle?: string | null;
  duration_label: string;
  duration_days: number;
  price_inr: number;
  is_default?: boolean;
}

export interface LandingFeaturedPlanPreview {
  id: string;
  slug: string;
  title: string;
  info: string | null;
  priceInr: number;
  durationDays: number;
  trialDays: number;
  isDefaultFree?: boolean;
  isPopular?: boolean;
  isActive?: boolean;
  isArchived?: boolean;
  isAddon?: boolean;
  planScope?: string | null;
  sortOrder?: number;
  prices?: LandingFeaturedPlanPriceSlab[];
  roleBadge?: string;
  displayPerks?: PlanDisplayPerk[];
  maxListings: number | null;
  maxMarketplaceItems: number | null;
  monthlyBulletinPosts: number;
  canPostBulletin?: boolean;
  canAcceptBookings?: boolean;
  canUseSeatBuilder?: boolean;
  maxBookableResources?: number;
  maxGalleryPhotos: number;
  max360Views: number;
  canUsePos?: boolean;
}

export interface LandingVehiclePreview {
  id: string;
  originHubId?: string | null;
  destinationHubIds?: string[];
  title: string;
  standLocality: string;
  bookingMode: 'full_vehicle' | 'per_seat' | 'both';
  totalSeats: number;
  startingPriceInr: number;
  startingPriceUnit: string;
  advancePercent: number;
  withDriver: boolean;
  isVerified: boolean;
  thumbnailUrl: string | null;
}

export interface LandingSnapshot {
  ssrHubId?: string | null;
  counts: {
    listings: number;
    marketplaceProducts: number;
    bulletins: number;
    vehicleTypes: number;
    vehicleListings?: number;
  };
  featuredListings: LandingListingPreview[];
  latestProducts: LandingMarketPreview[];
  latestBulletins: LandingBulletinPreview[];
  featuredVehicles?: LandingVehiclePreview[];
  vehicleTypes: VehicleTypeItem[];
  printSpotlight?: {
    officialPrintSwift: PrintSpotlightItem | null;
    printProShops: PrintSpotlightItem[];
  };
  civicAlerts?: LandingCivicAlertItem[];
  civicHighlights?: LandingCivicHighlightItem[];
  foodAndShops?: LandingFoodShopItem[];
  venuesAndStays?: LandingVenueStayItem[];
  featuredRealEstate?: LandingRealEstateItem[];
  popularDishes?: LandingDishPreviewItem[];
  homepageContainers?: HomepageContainerRecord[];
  homepageShortcuts?: HomepageItemRecord[];
  homepageQuickJumps?: HomepageItemRecord[];
  homepageBanners?: HomepageItemRecord[];
  popularLocalities?: PopularLocalityRecord[];
  featuredPlans?: LandingFeaturedPlanPreview[];
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

const SECTION_VIEWPORT = { once: true, amount: 0.16 } as const;

const CONTAINER_VARIANTS = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.07,
      delayChildren: 0.04,
    },
  },
};

const ITEM_VARIANTS = {
  hidden: { opacity: 0, y: 14 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.42,
      ease: EASE_OUT_EXPO,
    },
  },
};

const POPULAR_LOCALITIES = [
  'New Lamka',
  'Tuibong',
  'Rengkai',
  'Zenhang Lamka',
  'Central Lamka',
];

const PICK_N_DROP_MODES: {
  id: DeliveryServiceMode;
  label: string;
  shortDesc: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'parcel',
    label: 'Parcel',
    shortDesc: 'Documents, shop orders, boxes & bulk sacks across town',
    icon: Package,
  },
  {
    id: 'passenger',
    label: 'Ride (Taxi)',
    shortDesc: 'Point-to-point passenger rides with transparent local fares',
    icon: Car,
  },
  {
    id: 'gas',
    label: 'LPG Gas',
    shortDesc: 'Safe domestic cylinder pickup, refill & return to doorstep',
    icon: Flame,
  },
];

const LANDING_BUS_TRAVEL_RE =
  /\b(bus|buses|travel|travels|shuttle|coach|transport|sumo|winger|inter-?city|inter-?hub)\b/i;

function formatCategoryLabel(raw: string): string {
  return raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function resolveListingHumanLabel(listing: LandingListingPreview): string {
  if (
    listing.isBusTravel ||
    LANDING_BUS_TRAVEL_RE.test(`${listing.subcategory || ''} ${listing.title || ''}`)
  ) {
    return 'Bus & Travel';
  }
  // Shared vertical config: most specific human eyebrow (subcategory → property /
  // stay type → vertical name), never 'General'. Preview rows are a partial Listing.
  try {
    const pseudoListing = {
      id: listing.id,
      title: listing.title,
      category: (listing.category || 'business') as ListingCategory,
      subcategory: listing.subcategory || '',
      listing_vertical: (listing.listingVertical || null) as ListingVertical | null,
      vertical_summary: listing.verticalSummary || null,
      locality: listing.locality,
      address: listing.address,
    } as unknown as Listing;
    const eyebrow = getListingVerticalConfig(pseudoListing).eyebrowLabel;
    if (eyebrow) return eyebrow;
  } catch {
    // fall through to the legacy label below
  }
  const sub = String(listing.subcategory || '').trim();
  if (sub && sub.toLowerCase() !== 'general') {
    return formatCategoryLabel(sub);
  }
  return formatCategoryLabel(listing.category || 'Local Place');
}

function formatShortDate(iso: string): string {
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return 'Recent';
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      timeZone: 'Asia/Kolkata',
    }).format(date);
  } catch {
    return 'Recent';
  }
}

function renderVehicleIcon(slug: string, className = 'h-4 w-4') {
  const s = slug.toLowerCase();
  if (s.includes('scooty') || s.includes('bike') || s.includes('cycle')) {
    return <Bike className={className} />;
  }
  if (s.includes('pickup') || s.includes('bolero') || s.includes('van')) {
    return <Truck className={className} />;
  }
  return <Car className={className} />;
}

interface ResilientThumbProps {
  src: string | null;
  alt: string;
  fallbackIcon: React.ReactNode;
  /** Optional vertical label shown under the icon when there is no cover. */
  fallbackLabel?: string | null;
  className?: string;
}

function ResilientThumb({
  src,
  alt,
  fallbackIcon,
  fallbackLabel,
  className = 'h-32 w-full',
}: ResilientThumbProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    // High-contrast no-cover fallback: white icon + slate-200 label on a dark gradient.
    return (
      <div
        className={`relative flex flex-col items-center justify-center gap-1.5 overflow-hidden bg-gradient-to-br from-slate-800 via-slate-900 to-slate-950 text-white ${className}`}
      >
        <div
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-white shadow-xs"
          aria-hidden="true"
        >
          {fallbackIcon}
        </div>
        {fallbackLabel && (
          <span className="max-w-[90%] truncate px-2 text-[10px] font-bold uppercase tracking-wider text-slate-200">
            {fallbackLabel}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden bg-slate-100 dark:bg-slate-800 ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
      />
    </div>
  );
}

const EMPTY_HUB_LOCALITIES: ReturnType<typeof useAppConfig>['hubLocalities'] = [];
const EMPTY_HUB_VEHICLE_RATES: ReturnType<typeof useAppConfig>['hubVehicleRates'] = [];

export default function LandingClient({
  snapshot,
  initialUserPlanSnapshot = EMPTY_PUBLIC_USER_PLAN_SNAPSHOT,
}: {
  snapshot: LandingSnapshot;
  initialUserPlanSnapshot?: PublicUserPlanSnapshot;
}) {
  const isHydrated = useHydrated();
  const router = useRouter();
  const {
    identity: liveIdentity,
    office: liveOffice,
    operations: liveOperations,
    hubLocalities: liveHubLocalities,
    hubVehicleRates: liveHubVehicleRates,
  } = useAppConfig();
  const { activeHub: liveActiveHub, hubs } = useHub();
  const { user: liveAuthUser, role: liveAuthRole } = useAuth();

  const identity = isHydrated ? liveIdentity : DEFAULT_APP_IDENTITY;
  const office = isHydrated ? liveOffice : DEFAULT_OFFICE_AND_CONTACT;
  const operations = isHydrated ? liveOperations : DEFAULT_OPERATIONS_CONFIG;
  const hubLocalities = isHydrated ? liveHubLocalities : EMPTY_HUB_LOCALITIES;
  const hubVehicleRates = isHydrated ? liveHubVehicleRates : EMPTY_HUB_VEHICLE_RATES;
  const activeHub = isHydrated ? liveActiveHub : DEFAULT_SERVICE_HUB;
  const authUser = isHydrated ? liveAuthUser : null;
  const authRole = isHydrated ? liveAuthRole : 'visitor';
  const isPartnerRole =
    authRole === 'owner' ||
    authRole === 'staff' ||
    authRole === 'driver' ||
    authRole === 'hub_manager' ||
    authRole === 'admin' ||
    authRole === 'super_admin';
  const activeHubId = activeHub?.id || '';
  const activeHubName = activeHub?.name || 'Churachandpur';
  const activeHubSlug = activeHub?.slug || 'churachandpur';
  const activeHubState = activeHub?.state || 'Manipur';

  // Pass V9-A: Auth-aware partner hats, pending applications & Featured Modal state
  const [userHats, setUserHats] = useState<{
    hasOwnerHat: boolean;
    hasDriverHat: boolean;
    hasAdvertiserHat: boolean;
  }>({ hasOwnerHat: false, hasDriverHat: false, hasAdvertiserHat: false });
  const [pendingAppTracks, setPendingAppTracks] = useState<{
    business: boolean;
    driver: boolean;
    advertiser: boolean;
  }>({ business: false, driver: false, advertiser: false });
  const [featuredModalOpen, setFeaturedModalOpen] = useState(false);
  const [featuredModalSection, setFeaturedModalSection] =
    useState<FeaturedSlotSection>('featured_places');
  const homepageSubscribe = useHomepageDirectSubscribe(
    authUser?.id ?? null,
    authRole,
    initialUserPlanSnapshot,
    isHydrated
  );

  useEffect(() => {
    if (!authUser?.id || !isSupabaseConfigured()) {
      queueMicrotask(() => {
        setUserHats({
          hasOwnerHat: false,
          hasDriverHat: false,
          hasAdvertiserHat: false,
        });
        setPendingAppTracks({
          business: false,
          driver: false,
          advertiser: false,
        });
      });
      return;
    }
    let active = true;
    const loadPartnerStatus = async () => {
      try {
        const [hatsRes, appsRes] = await Promise.all([
          authedRpc('get_user_operational_hats', {
            p_user_id: authUser.id,
          }),
          supabase
            .from('partner_applications')
            .select('application_type, status')
            .eq('applicant_id', authUser.id)
            .in('status', ['submitted', 'under_review', 'changes_requested']),
        ]);
        if (!active) return;

        const hatsObj =
          hatsRes.data && typeof hatsRes.data === 'object'
            ? (hatsRes.data as Record<string, unknown>)
            : {};
        const ownedCount = Number(hatsObj.owned_listings_count ?? 0);
        const hasDriver =
          hatsObj.is_driver === true ||
          String(authRole || '').toLowerCase() === 'driver';
        const hasOwner =
          ownedCount > 0 ||
          ['owner', 'hub_manager', 'admin', 'super_admin'].includes(
            String(authRole || '').toLowerCase()
          );
        const hasAdvertiser =
          ['advertiser', 'owner', 'hub_manager', 'admin', 'super_admin'].includes(
            String(authRole || '').toLowerCase()
          ) ||
          String(hatsObj.platform_role || '').toLowerCase() === 'advertiser';
        setUserHats({
          hasOwnerHat: hasOwner,
          hasDriverHat: hasDriver,
          hasAdvertiserHat: hasAdvertiser,
        });

        const apps = Array.isArray(appsRes.data)
          ? (appsRes.data as Array<{ application_type?: string }>)
          : [];
        setPendingAppTracks({
          business: apps.some((a) => a.application_type === 'business_owner'),
          driver: apps.some((a) => a.application_type === 'driver'),
          advertiser: apps.some((a) => a.application_type === 'advertiser'),
        });
      } catch {
        // Non-blocking fallback
      }
    };
    void loadPartnerStatus();
    return () => {
      active = false;
    };
  }, [authUser?.id, authRole]);

  const [liveSnapshot, setLiveSnapshot] = useState<LandingSnapshot>(snapshot);
  const [heroQuery, setHeroQuery] = useState('');
  const [activePndMode, setActivePndMode] =
    useState<DeliveryServiceMode>('parcel');

  const hubNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of hubs) {
      map.set(h.id, h.name);
    }
    return map;
  }, [hubs]);

  const formatInterHubRouteBadge = useCallback(
    (originHubId?: string | null, destinationHubIds?: string[]) => {
      if (!Array.isArray(destinationHubIds) || destinationHubIds.length === 0) {
        return null;
      }
      const originName =
        (originHubId && hubNameById.get(originHubId)) || activeHubName;
      const destNames = destinationHubIds
        .map((id) => hubNameById.get(id))
        .filter((n): n is string => Boolean(n && n !== originName));
      if (destNames.length === 0) return null;
      return `${originName} ↔ ${destNames.join(' / ')}`;
    },
    [hubNameById, activeHubName]
  );

  // Convert hubVehicleRates to VehicleTypeItem[] and ensure Churachandpur includes all 5 fleet tiers (including cycle_rickshaw)
  const hubScopedVehicleTypes = useMemo<VehicleTypeItem[]>(() => {
    const enabledRates = hubVehicleRates.filter(
      (r) => r.is_enabled_in_hub !== false
    );
    let resolved: VehicleTypeItem[];
    if (enabledRates.length > 0) {
      resolved = enabledRates.map((r) => {
        const validModes: DeliveryServiceMode[] = ['parcel', 'passenger', 'gas'];
        const rawModes = Array.isArray(r.supported_modes)
          ? r.supported_modes.filter((m: string): m is DeliveryServiceMode =>
              validModes.includes(m as DeliveryServiceMode)
            )
          : [];
        return {
          id: r.vehicle_type_id || r.id,
          slug: r.slug,
          name: r.name,
          icon: r.icon,
          base_fare_inr: Number(r.base_fare_inr) || 40,
          per_km_rate_inr: Number(r.per_km_rate_inr) || 12,
          wait_per_10min_inr: Number(r.wait_per_10min_inr) || 15,
          free_wait_minutes: Number(r.free_wait_minutes) || 10,
          two_way_multiplier: Number(r.two_way_multiplier) || 1.7,
          max_weight_kg: Number(r.max_weight_kg) || 25,
          max_dimensions: r.max_dimensions,
          // v28a/v28b: modes this class serves in the active hub
          supported_modes: (() => {
            const hubModes = Array.isArray(r.enabled_modes)
              ? r.enabled_modes.filter((m: string): m is DeliveryServiceMode =>
                  validModes.includes(m as DeliveryServiceMode)
                )
              : null;
            const base = rawModes.length > 0 ? rawModes : (['parcel'] as DeliveryServiceMode[]);
            return hubModes ? base.filter((m) => hubModes.includes(m)) : base;
          })(),
          is_active: true,
        };
      });
    } else {
      resolved = liveSnapshot.vehicleTypes;
    }

    // v28b: seed classes only when the hub has no configured fleet at all
    if (
      activeHubSlug === 'churachandpur' &&
      enabledRates.length === 0 &&
      resolved.length < FALLBACK_VEHICLE_TYPES.length
    ) {
      const existingSlugs = new Set(resolved.map((v) => v.slug || v.id));
      const missing = FALLBACK_VEHICLE_TYPES.filter(
        (fb) => !existingSlugs.has(fb.slug) && !existingSlugs.has(fb.id)
      );
      resolved = [...resolved, ...missing].sort((a, b) => a.base_fare_inr - b.base_fare_inr);
    }
    return resolved;
  }, [hubVehicleRates, liveSnapshot.vehicleTypes, activeHubSlug]);

  // Client re-sync effect whenever activeHub.id changes from SSR hub
  useEffect(() => {
    if (!isRealHubUuid(activeHubId) || !isSupabaseConfigured()) return;
    if (snapshot.ssrHubId && activeHubId === snapshot.ssrHubId) {
      queueMicrotask(() => {
        setLiveSnapshot(snapshot);
      });
      return;
    }

    let cancelled = false;
    async function resyncForHub() {
      try {
        const hideSamples = Boolean(operations?.hide_sample_data);
        const nowIso = new Date().toISOString();

        let listingsCountQ = supabase
          .from('listings')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'published')
          .eq('hub_id', activeHubId)
          .or(`paid_until.is.null,paid_until.gt.${nowIso}`);
        let marketCountQ = supabase
          .from('marketplace_products')
          .select('id', { count: 'exact', head: true })
          .eq('is_active', true)
          .eq('hub_id', activeHubId)
          .or(`paid_until.is.null,paid_until.gt.${nowIso}`);
        const bulletinOrFilter = buildActiveBulletinOrFilter(nowIso, activeHubId);
        const vehicleOrFilter = `and(or(paid_until.is.null,paid_until.gt.${nowIso}),or(origin_hub_id.eq.${activeHubId},destination_hub_ids.cs.{${activeHubId}}))`;

        let bulletinsCountQ = supabase
          .from('bulletins')
          .select('id', { count: 'exact', head: true })
          .in('status', [...ACTIVE_BULLETIN_STATUSES])
          .or(bulletinOrFilter);
        let vehiclesCountQ = supabase
          .from('vehicle_listings')
          .select('id', { count: 'exact', head: true })
          .eq('is_active', true)
          .or(vehicleOrFilter);

        let featuredListingsQ = supabase
          .from('listings')
          .select(
            'id, title, category, subcategory, listing_vertical, vertical_summary, locality, address, rating, review_count, cover_image, logo_url'
          )
          .eq('status', 'published')
          .eq('hub_id', activeHubId)
          .or(`paid_until.is.null,paid_until.gt.${nowIso}`)
          .order('rating', { ascending: false, nullsFirst: false })
          .order('created_at', { ascending: false })
          .limit(10);

        let latestProductsQ = supabase
          .from('marketplace_products')
          .select('*, listings(id, title, locality)')
          .eq('is_active', true)
          .eq('hub_id', activeHubId)
          .or(`paid_until.is.null,paid_until.gt.${nowIso}`)
          .order('created_at', { ascending: false })
          .limit(8);

        let latestBulletinsQ = supabase
          .from('bulletins')
          .select(
            // v21a (P0-16): bylines come from public_profiles (profiles is not public)
            'id, author_id, title, excerpt, category, is_pinned, youtube_video_id, created_at'
          )
          .in('status', [...ACTIVE_BULLETIN_STATUSES])
          .or(bulletinOrFilter)
          .order('is_pinned', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(3);

        let featuredVehiclesQ = supabase
          .from('vehicle_listings')
          .select(
            'id, origin_hub_id, destination_hub_ids, title, stand_locality, booking_mode, total_seats, rate_hourly_inr, rate_daily_inr, rate_per_km_inr, fixed_routes, advance_percent, with_driver, thumbnail_url, is_verified'
          )
          .eq('is_active', true)
          .or(vehicleOrFilter)
          .order('is_verified', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(4);

        if (hideSamples) {
          listingsCountQ = listingsCountQ.not('title', 'ilike', '[SAMPLE]%');
          marketCountQ = marketCountQ.not('title', 'ilike', '[SAMPLE]%');
          bulletinsCountQ = bulletinsCountQ.not('title', 'ilike', '[SAMPLE]%');
          vehiclesCountQ = vehiclesCountQ.not('title', 'ilike', '[SAMPLE]%');
          featuredListingsQ = featuredListingsQ.not('title', 'ilike', '[SAMPLE]%');
          latestProductsQ = latestProductsQ.not('title', 'ilike', '[SAMPLE]%');
          latestBulletinsQ = latestBulletinsQ.not('title', 'ilike', '[SAMPLE]%');
          featuredVehiclesQ = featuredVehiclesQ.not('title', 'ilike', '[SAMPLE]%');
        }

        const [
          lCount,
          mCount,
          bCount,
          vCount,
          fListings,
          lProducts,
          lBulletins,
          fVehicles,
        ] = await Promise.all([
          listingsCountQ,
          marketCountQ,
          bulletinsCountQ,
          vehiclesCountQ,
          featuredListingsQ,
          latestProductsQ,
          latestBulletinsQ,
          featuredVehiclesQ,
        ]);

        if (cancelled) return;

        const mappedListings: LandingListingPreview[] = Array.isArray(
          fListings.data
        )
          ? (fListings.data as Array<Record<string, unknown>>).map((row) => {
              const vs =
                row.vertical_summary && typeof row.vertical_summary === 'object'
                  ? (row.vertical_summary as Record<string, unknown>)
                  : {};
              const titleStr = String(row.title || 'Local Place');
              const subStr = String(row.subcategory || 'General');
              return {
                id: String(row.id || ''),
                title: titleStr,
                category: String(row.category || 'business'),
                subcategory: subStr,
                listingVertical: row.listing_vertical
                  ? String(row.listing_vertical)
                  : null,
                verticalSummary: vs,
                isBusTravel:
                  vs.booking_mode === 'per_seat' ||
                  Boolean(vs.has_bus_routes) ||
                  Boolean(vs.is_bus_operator) ||
                  Number(vs.bus_routes_count ?? 0) > 0 ||
                  LANDING_BUS_TRAVEL_RE.test(`${subStr} ${titleStr}`),
                locality: String(row.locality || activeHubName),
                address: String(row.address || activeHubName),
                rating:
                  typeof row.rating === 'number' && Number.isFinite(row.rating)
                    ? row.rating
                    : 0,
                reviewCount:
                  typeof row.review_count === 'number' ? row.review_count : 0,
                imageUrl:
                  resolveRemoteMediaUrl(
                    typeof row.cover_image === 'string'
                      ? row.cover_image
                      : typeof row.logo_url === 'string'
                        ? row.logo_url
                        : ''
                  ) || null,
              };
            })
          : [];

        const mappedProducts: LandingMarketPreview[] = Array.isArray(
          lProducts.data
        )
          ? (lProducts.data as Array<Record<string, unknown>>)
              .filter((row) => row.is_published !== false) // v28b: published only
              .slice(0, 4)
              .map((row) => {
              const shopRaw = Array.isArray(row.listings)
                ? (row.listings[0] as Record<string, unknown> | undefined)
                : (row.listings as Record<string, unknown> | undefined);
              return {
                id: String(row.id || ''),
                listingId: shopRaw?.id ? String(shopRaw.id) : undefined,
                title: String(row.title || 'Local Product'),
                price: Number(row.price) || 0,
                unit: String(row.unit || 'piece'),
                category: String(row.category || 'General'),
                inStock: row.in_stock !== false,
                thumbnailUrl:
                  resolveRemoteMediaUrl(
                    typeof row.thumbnail_url === 'string'
                      ? row.thumbnail_url
                      : ''
                  ) || null,
                shopName: String(shopRaw?.title || 'Local Shop'),
                shopLocality: String(shopRaw?.locality || activeHubName),
              };
            })
          : [];

        const bulletinRowsWithAuthors = await attachPublicAuthorProfiles(
          supabase,
          (lBulletins.data as Array<Record<string, unknown>> | null) || []
        );
        if (cancelled) return;
        const mappedBulletins: LandingBulletinPreview[] =
          bulletinRowsWithAuthors.length > 0
          ? bulletinRowsWithAuthors.map((row) => {
              const authorRaw = Array.isArray(row.profiles)
                ? (row.profiles[0] as Record<string, unknown> | undefined)
                : (row.profiles as Record<string, unknown> | undefined);
              return {
                id: String(row.id || ''),
                title: String(row.title || 'Community Notice'),
                excerpt: String(row.excerpt || ''),
                category: String(row.category || 'announcement'),
                isPinned: Boolean(row.is_pinned),
                hasVideo: Boolean(row.youtube_video_id),
                authorName: String(
                  authorRaw?.full_name ||
                    authorRaw?.name ||
                    'Verified Publisher'
                ),
                createdAt: String(row.created_at || new Date().toISOString()),
              };
            })
          : [];

        const mappedVehicles: LandingVehiclePreview[] = Array.isArray(
          fVehicles.data
        )
          ? (fVehicles.data as Array<Record<string, unknown>>).map((row) => {
              const routes = Array.isArray(row.fixed_routes)
                ? (row.fixed_routes as Array<{
                    fare_inr?: number;
                    full_vehicle_fare_inr?: number;
                  }>)
                : [];
              const firstSeatFare = routes
                .map((r) => Number(r?.fare_inr))
                .find((n) => Number.isFinite(n) && n > 0);
              const hourly = Number(row.rate_hourly_inr);
              const daily = Number(row.rate_daily_inr);
              const perKm = Number(row.rate_per_km_inr);
              const firstFullFare = routes
                .map((r) => Number(r?.full_vehicle_fare_inr))
                .find((n) => Number.isFinite(n) && n > 0);

              let price = 0;
              let unit = '';
              if (firstSeatFare && row.booking_mode !== 'full_vehicle') {
                price = Math.round(firstSeatFare);
                unit = '/seat';
              } else if (Number.isFinite(hourly) && hourly > 0) {
                price = Math.round(hourly);
                unit = '/hr';
              } else if (Number.isFinite(daily) && daily > 0) {
                price = Math.round(daily);
                unit = '/day';
              } else if (Number.isFinite(perKm) && perKm > 0) {
                price = Math.round(perKm);
                unit = '/km';
              } else if (firstFullFare) {
                price = Math.round(firstFullFare);
                unit = '/trip';
              }

              return {
                id: String(row.id || ''),
                originHubId:
                  typeof row.origin_hub_id === 'string'
                    ? row.origin_hub_id
                    : null,
                destinationHubIds: Array.isArray(row.destination_hub_ids)
                  ? (row.destination_hub_ids as unknown[]).filter(
                      (id): id is string => typeof id === 'string'
                    )
                  : [],
                title: String(row.title || 'Local Charter Vehicle').replace(
                  /^\[SAMPLE\]\s*/i,
                  ''
                ),
                standLocality: String(row.stand_locality || activeHubName),
                bookingMode:
                  row.booking_mode === 'per_seat'
                    ? 'per_seat'
                    : row.booking_mode === 'both'
                      ? 'both'
                      : 'full_vehicle',
                totalSeats: Number(row.total_seats) || 4,
                startingPriceInr: price,
                startingPriceUnit: unit,
                advancePercent: Number(row.advance_percent) || 20,
                withDriver: row.with_driver !== false,
                isVerified: Boolean(row.is_verified),
                thumbnailUrl:
                  resolveRemoteMediaUrl(
                    typeof row.thumbnail_url === 'string'
                      ? row.thumbnail_url
                      : ''
                  ) || null,
              };
            })
          : [];

        // Phase 71-D: Re-sync hub-scoped Official PrintSwift + Print Pro spotlight
        let officialPrintSwift: PrintSpotlightItem | null = null;
        const printProShops: PrintSpotlightItem[] = [];
        try {
          const { data: rawPrintRows, error: printErr } = await supabase
            .from('listing_print_profiles')
            .select(
              'listing_id, hub_id, is_first_party_printswift, is_accepting_orders, busy_until, turnaround_badge, capabilities, verified_capabilities, rate_card, payment_policy, listings!inner(id, title, locality, address, hub_id, status, cover_image, logo_url)'
            )
            .limit(20);

          if (
            !cancelled &&
            !printErr &&
            Array.isArray(rawPrintRows) &&
            rawPrintRows.length > 0
          ) {
            const nowMs = Date.now();
            const candidates: Array<{
              rawId: string;
              item: PrintSpotlightItem;
            }> = [];

            for (const row of rawPrintRows as Array<Record<string, unknown>>) {
              const joined = Array.isArray(row.listings)
                ? (row.listings[0] as Record<string, unknown> | undefined)
                : (row.listings as Record<string, unknown> | undefined);
              if (!joined) continue;
              const status = String(joined.status || '').toLowerCase();
              if (status !== 'published' && status !== 'active') continue;
              const listingHubId = joined.hub_id ? String(joined.hub_id) : null;
              if (listingHubId && listingHubId !== activeHubId) continue;
              const title = String(joined.title || 'Print Counter');
              if (
                hideSamples &&
                title.trim().toUpperCase().startsWith('[SAMPLE]')
              ) {
                continue;
              }
              const normalized = normalizeClientPrintProfile(row);
              if (!normalized) continue;
              candidates.push({
                rawId: normalized.listing_id,
                item: {
                  listingId: normalized.listing_id,
                  title: title.replace(/^\[SAMPLE\]\s*/i, ''),
                  locality: String(joined.locality || activeHubName),
                  address: joined.address ? String(joined.address) : null,
                  coverImage:
                    resolveRemoteMediaUrl(
                      String(joined.cover_image || joined.logo_url || '')
                    ) || null,
                  hubId: listingHubId,
                  isFirstParty: normalized.is_first_party_printswift,
                  isAcceptingOrders: normalized.is_accepting_orders,
                  isBusyPaused: isPrintProfileBusyPaused(
                    normalized.busy_until,
                    nowMs
                  ),
                  turnaroundBadge: normalized.turnaround_badge,
                  capabilities: normalized.capabilities,
                  verifiedCapabilities: normalized.verified_capabilities,
                  rateCard: normalized.rate_card,
                  directPayMaxInr: normalized.payment_policy.direct_pay_max_inr,
                  allowEscrow: normalized.payment_policy.allow_escrow,
                },
              });
            }

            const entitlementChecks = await Promise.allSettled(
              candidates.map(async ({ rawId, item }) => {
                if (item.isFirstParty) return { item, entitled: true };
                const rpcRes = await supabase.rpc(
                  'has_active_print_entitlement',
                  { p_listing_id: rawId }
                );
                return {
                  item,
                  entitled:
                    typeof rpcRes.data === 'boolean'
                      ? rpcRes.data
                      : item.isAcceptingOrders,
                };
              })
            );

            for (const check of entitlementChecks) {
              if (check.status !== 'fulfilled') continue;
              const { item, entitled } = check.value;
              if (item.isFirstParty) {
                if (!officialPrintSwift) officialPrintSwift = item;
              } else if (
                entitled &&
                item.isAcceptingOrders &&
                !item.isBusyPaused
              ) {
                if (printProShops.length < 4) {
                  printProShops.push(item);
                }
              }
            }
          }
        } catch {
          // Non-blocking if print tables are absent
        }

        if (cancelled) return;

        setLiveSnapshot((prev) => ({
          ...prev,
          ssrHubId: activeHubId,
          counts: {
            listings:
              typeof lCount.count === 'number'
                ? lCount.count
                : mappedListings.length,
            marketplaceProducts:
              typeof mCount.count === 'number'
                ? mCount.count
                : mappedProducts.length,
            bulletins:
              typeof bCount.count === 'number'
                ? bCount.count
                : mappedBulletins.length,
            vehicleTypes: hubScopedVehicleTypes.length,
            vehicleListings:
              typeof vCount.count === 'number'
                ? vCount.count
                : mappedVehicles.length,
          },
          featuredListings: mappedListings,
          latestProducts: mappedProducts,
          latestBulletins: mappedBulletins,
          featuredVehicles: mappedVehicles,
          printSpotlight: {
            officialPrintSwift,
            printProShops,
          },
        }));
      } catch {
        // Keep current snapshot on transient network error
      }
    }

    void resyncForHub();
    return () => {
      cancelled = true;
    };
  }, [
    activeHubId,
    activeHubName,
    snapshot,
    operations?.hide_sample_data,
    hubScopedVehicleTypes.length,
  ]);

  const deduplicatedFeaturedListings = useMemo(() => {
    const spotlightIds = new Set<string>();
    for (const item of liveSnapshot.foodAndShops || []) spotlightIds.add(item.id);
    for (const item of liveSnapshot.venuesAndStays || []) spotlightIds.add(item.id);
    for (const item of liveSnapshot.featuredRealEstate || []) spotlightIds.add(item.id);
    const unique = liveSnapshot.featuredListings.filter(
      (item) => !spotlightIds.has(item.id)
    );
    return (unique.length > 0 ? unique : liveSnapshot.featuredListings).slice(0, 4);
  }, [
    liveSnapshot.featuredListings,
    liveSnapshot.foodAndShops,
    liveSnapshot.venuesAndStays,
    liveSnapshot.featuredRealEstate,
  ]);

  const strictFeaturedPlans = useMemo(() => {
    const raw = Array.isArray(liveSnapshot.featuredPlans)
      ? liveSnapshot.featuredPlans
      : [];
    const eligible = raw.filter((p) =>
      isStrictPublicBasePlan({
        is_active: p.isActive !== false,
        is_archived: Boolean(p.isArchived),
        is_addon: Boolean(p.isAddon),
        is_default_free: Boolean(p.isDefaultFree),
        plan_scope: p.planScope ?? null,
        slug: p.slug,
        title: p.title,
      })
    );
    return sortPublicBasePlansForUser(
      eligible,
      homepageSubscribe.activeBasePlanIds,
      homepageSubscribe.pendingBasePlanIds,
      (p) => ({
        id: p.id,
        isDefaultFree: Boolean(p.isDefaultFree),
        sortOrder: p.sortOrder ?? 999,
        priceInr: p.priceInr,
      })
    );
  }, [
    liveSnapshot.featuredPlans,
    homepageSubscribe.activeBasePlanIds,
    homepageSubscribe.pendingBasePlanIds,
  ]);

  const [selectedPlanSlabById, setSelectedPlanSlabById] = useState<
    Record<string, string>
  >({});

  const lowestPaidPlanPrice = useMemo(() => {
    const paid = strictFeaturedPlans
      .map((p) => p.priceInr)
      .filter((n) => Number.isFinite(n) && n > 0);
    return paid.length > 0 ? Math.min(...paid) : 499;
  }, [strictFeaturedPlans]);

  const plansRailRef = useRef<HTMLDivElement | null>(null);
  const scrollPlansRail = useCallback((direction: 'left' | 'right') => {
    const el = plansRailRef.current;
    if (!el) return;
    el.scrollBy({
      left: direction === 'left' ? -340 : 340,
      behavior: 'smooth',
    });
  }, []);

  const filteredVehicles = useMemo(() => {
    const matches = hubScopedVehicleTypes.filter((vehicle) =>
      Array.isArray(vehicle.supported_modes)
        ? vehicle.supported_modes.includes(activePndMode)
        : true
    );
    return matches.length > 0 ? matches : hubScopedVehicleTypes;
  }, [hubScopedVehicleTypes, activePndMode]);

  const activeModeMeta =
    PICK_N_DROP_MODES.find((m) => m.id === activePndMode) ??
    PICK_N_DROP_MODES[0];

  const currentYear = isHydrated
    ? new Intl.DateTimeFormat('en-IN', {
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      }).format(new Date())
    : '2026';

  const liveStats = [
    {
      label: 'Verified Places',
      value: liveSnapshot.counts.listings,
      suffix: liveSnapshot.counts.listings > 0 ? '+' : '',
      icon: MapPin,
      href: `/explore?hub=${encodeURIComponent(activeHubSlug)}`,
    },
    {
      label: 'Marketplace Items',
      value: liveSnapshot.counts.marketplaceProducts,
      suffix: '',
      icon: ShoppingBag,
      href: `/marketplace?hub=${encodeURIComponent(activeHubSlug)}`,
    },
    {
      label: 'Active Bulletins',
      value: liveSnapshot.counts.bulletins,
      suffix: '',
      icon: Megaphone,
      href: `/bulletin?hub=${encodeURIComponent(activeHubSlug)}`,
    },
    {
      label: 'Vehicle Types',
      value: hubScopedVehicleTypes.length,
      suffix: '',
      icon: Truck,
      href: `/explore?hub=${encodeURIComponent(activeHubSlug)}&mode=pick_n_drop`,
    },
  ];

  return (
    <div className="w-full overflow-x-clip bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* ================================================================= */}
      {/* 1. HERO SECTION (ABOVE THE FOLD)                                   */}
      {/* ================================================================= */}
      <section className="relative z-30 overflow-visible border-b border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-950">
        {/* Subtle low-opacity ambient radial mesh glow — never a solid color wall */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          <motion.div
            animate={{
              x: [0, 18, -10, 0],
              y: [0, -14, 10, 0],
              opacity: [0.7, 1, 0.7],
            }}
            transition={{
              duration: 14,
              repeat: Infinity,
              ease: 'easeInOut',
            }}
            className="absolute -top-24 left-1/4 h-72 w-72 sm:h-96 sm:w-96 rounded-full bg-theme-primary/[0.06] dark:bg-theme-primary/[0.12] blur-3xl"
          />
          <motion.div
            animate={{
              x: [0, -20, 12, 0],
              y: [0, 16, -12, 0],
              opacity: [0.6, 0.95, 0.6],
            }}
            transition={{
              duration: 18,
              repeat: Infinity,
              ease: 'easeInOut',
            }}
            className="absolute -bottom-28 right-1/5 h-72 w-72 sm:h-96 sm:w-96 rounded-full bg-theme-accent/[0.06] dark:bg-theme-accent/[0.10] blur-3xl"
          />
        </div>

        <div className="relative mx-auto max-w-6xl px-4 pt-6 pb-8 sm:px-6 sm:pt-10 sm:pb-12 lg:px-8">
          <motion.div
            initial="hidden"
            animate="visible"
            variants={CONTAINER_VARIANTS}
            className="mx-auto max-w-3xl text-center"
          >
            {/* Live District Status Pill */}
            <motion.div
              variants={ITEM_VARIANTS}
              className="mb-4 flex justify-center"
            >
              <div
                data-testid="landing-hub-pulse-badge"
                className="inline-flex items-center gap-2 rounded-full border border-slate-200/80 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-900 px-3 py-1 text-[11px] font-semibold text-slate-800 dark:text-slate-200 shadow-xs"
              >
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
                <span>{activeHubName} Hub • Live</span>
              </div>
            </motion.div>

            {/* Editorial Display Headline */}
            <motion.h1
              variants={ITEM_VARIANTS}
              data-testid="landing-hero-headline"
              className="text-balance text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-5xl sm:leading-[1.08]"
            >
              Discover, trade, and move across{' '}
              <span className="text-theme-primary">{activeHubName}</span>.
            </motion.h1>

            <motion.p
              variants={ITEM_VARIANTS}
              className="mx-auto mt-2.5 max-w-2xl text-pretty text-xs leading-relaxed text-slate-600 dark:text-slate-400 sm:text-sm"
            >
              {identity.tagline &&
              identity.tagline !==
                'Discover, trade, and move across Churachandpur.'
                ? identity.tagline
                : `One local app for nearby places, shops & food, print hubs, rides, community notices, and Pick N Drop delivery in ${activeHubName}.`}
            </motion.p>

            {/* Universal Live Zero-Submit Command Search */}
            <motion.div
              variants={ITEM_VARIANTS}
              className="relative z-30 mx-auto mt-4 sm:mt-5 max-w-2xl"
            >
              <UniversalAppSearch
                query={heroQuery}
                onQueryChange={setHeroQuery}
                placeholder={`Search places, shops, food, rides or helplines in ${activeHubName}...`}
                activeHubId={activeHubId}
                activeHubName={activeHubName}
                activeHubSlug={activeHubSlug}
                localities={
                  hubLocalities && hubLocalities.length > 0
                    ? hubLocalities.map((l) => l.display_name)
                    : POPULAR_LOCALITIES
                }
                places={liveSnapshot.featuredListings}
                foodAndShops={liveSnapshot.foodAndShops || []}
                venuesAndStays={liveSnapshot.venuesAndStays || []}
                realEstate={liveSnapshot.featuredRealEstate || []}
                civicHighlights={liveSnapshot.civicHighlights || []}
                products={liveSnapshot.latestProducts}
                dishes={liveSnapshot.popularDishes || []}
                vehicles={liveSnapshot.featuredVehicles || []}
                bulletins={liveSnapshot.latestBulletins || []}
                moduleSwitches={activeHub?.module_switches}
                onOpenAuthModal={() => {
                  if (typeof window !== 'undefined') {
                    window.dispatchEvent(
                      new CustomEvent('printswift:open-auth-modal')
                    );
                  }
                }}
              />
            </motion.div>
          </motion.div>

          {/* Compact Live KPI Strip */}
          <motion.div
            initial="hidden"
            animate="visible"
            variants={CONTAINER_VARIANTS}
            className="mt-5 grid grid-cols-2 gap-2 sm:mt-7 sm:gap-2.5 lg:grid-cols-4"
          >
            {liveStats.map((stat) => {
              const Icon = stat.icon;
              return (
                <motion.div key={stat.label} variants={ITEM_VARIANTS}>
                  <Link
                    href={stat.href}
                    className="group flex min-h-[44px] items-center justify-between rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/80 px-3 py-2 sm:px-3.5 sm:py-2.5 shadow-sm transition-all hover:border-theme-primary/40"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                        {stat.label}
                      </p>
                      <p className="mt-0.5 text-base font-extrabold tracking-tight tabular-nums text-slate-900 dark:text-white sm:text-xl">
                        {stat.value.toLocaleString('en-IN')}
                        {stat.suffix}
                      </p>
                    </div>
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-theme-primary/10 text-theme-primary transition-transform duration-200 group-hover:scale-105">
                      <Icon className="h-4 w-4" />
                    </div>
                  </Link>
                </motion.div>
              );
            })}
          </motion.div>
        </div>
      </section>

      <PromoBannerSlot
        placement="landing_top"
        className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 lg:px-8"
      />

      {/* Pass V11-A + v15c: Dynamic Superadmin Service Launcher, Quick Jumps, Localities & Civic Strip */}
      <HubServiceLauncherAndCivicStrip
        activeHubName={activeHubName}
        activeHubSlug={activeHubSlug}
        moduleSwitches={activeHub?.module_switches}
        civicAlerts={liveSnapshot.civicAlerts || []}
        homepageContainers={liveSnapshot.homepageContainers}
        homepageShortcuts={liveSnapshot.homepageShortcuts}
        homepageQuickJumps={liveSnapshot.homepageQuickJumps}
        homepageBanners={liveSnapshot.homepageBanners}
        popularLocalities={liveSnapshot.popularLocalities}
        isAuthenticated={Boolean(authUser?.id)}
        onOpenAuthModal={() => {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('printswift:open-auth-modal'));
          }
        }}
      />

      {/* Pass R4: Cohesive Hub Vertical Spotlights (Food/Shops, Venues/Stays, Real Estate, Partner CTA) */}
      <HubVerticalSpotlights
        activeHubName={activeHubName}
        moduleSwitches={activeHub?.module_switches}
        foodAndShops={liveSnapshot.foodAndShops || []}
        venuesAndStays={liveSnapshot.venuesAndStays || []}
        realEstate={liveSnapshot.featuredRealEstate || []}
        isPartnerUser={isPartnerRole}
      />

      {/* Phase C-3: Retired static 4-pillar marketing bento; Service Launcher & Vertical Spotlights lead directly into live hub content */}

      {/* ================================================================= */}
      {/* 2B. PRINT & DIGITAL HUB SPOTLIGHT (Auto-hides cleanly when empty or paused in hub) */}
      {/* ================================================================= */}
      {isHubModuleEnabled(activeHub?.module_switches, 'print_orders') &&
        (liveSnapshot.printSpotlight?.officialPrintSwift ||
          (liveSnapshot.printSpotlight?.printProShops?.length ?? 0) > 0) && (
        <section
          data-testid="landing-print-digital-spotlight"
          className="mx-auto max-w-6xl px-4 pb-9 sm:px-6 sm:pb-12 lg:px-8"
        >
          <motion.div
            initial="hidden"
            whileInView="visible"
            viewport={SECTION_VIEWPORT}
            variants={CONTAINER_VARIANTS}
            className="space-y-4"
          >
            <motion.div
              variants={ITEM_VARIANTS}
              className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between"
            >
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-theme-primary">
                  Files auto-deleted after 48h
                </p>
                <h2 className="mt-0.5 text-xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
                  Print &amp; Digital Hub in {activeHubName}
                </h2>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Upload PDFs or phone photos, see instant prices, and collect
                  with a pickup code or Pick N Drop delivery.
                </p>
              </div>
              <Link
                href={`/explore?hub=${encodeURIComponent(activeHubSlug)}&vertical=print_digital`}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors hover:border-theme-primary hover:text-theme-primary sm:self-auto"
              >
                <Printer className="h-3.5 w-3.5 text-theme-primary" />
                <span>All Print Shops</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </motion.div>

            {/* Official First-Party PrintSwift Spotlight Card */}
            {liveSnapshot.printSpotlight?.officialPrintSwift &&
              (() => {
                const official =
                  liveSnapshot.printSpotlight!.officialPrintSwift!;
                const isLive =
                  official.isAcceptingOrders && !official.isBusyPaused;
                const caps = getVerifiedCapabilityChipLabels(
                  {
                    capabilities: official.capabilities,
                    verified_capabilities: official.verifiedCapabilities,
                    is_first_party_printswift: true,
                  },
                  false
                );
                const rateSummary = formatStartingRateLabel(official.rateCard);
                const turnaround =
                  TURNAROUND_BADGE_LABELS[official.turnaroundBadge];

                return (
                  <motion.div
                    variants={ITEM_VARIANTS}
                    data-testid="landing-official-printswift-card"
                    className="overflow-hidden rounded-2xl border-2 border-theme-primary/45 bg-white dark:bg-slate-900 shadow-sm"
                  >
                    <div className="flex flex-col justify-between gap-4 p-4 sm:p-5 lg:flex-row lg:items-center">
                      <div className="space-y-2.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-theme-primary/25 bg-slate-50 dark:bg-slate-950">
                            <DDoodleLogo variant="mark" size={22} />
                          </div>
                          <span className="inline-flex items-center gap-1 rounded-md bg-theme-primary px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[hsl(var(--color-primary-foreground))]">
                            <BadgeCheck className="h-3 w-3" />
                            <span>OFFICIAL DD OODLE PRINT</span>
                          </span>
                          {isLive ? (
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${turnaround.className}`}
                            >
                              <Clock className="h-3 w-3" />
                              <span>{turnaround.label}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                              <Clock className="h-3 w-3" />
                              <span>Pre-Launch Preview</span>
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <Lock className="h-2.5 w-2.5" />
                            <span>48h Auto-Delete</span>
                          </span>
                        </div>

                        <div>
                          <h3 className="text-base font-bold text-slate-900 dark:text-white">
                            {official.title}
                          </h3>
                          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                            {official.locality}
                            {rateSummary ? ` • ${rateSummary}` : ''}
                          </p>
                        </div>

                        {caps.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {caps.slice(0, 6).map((c) => (
                              <span
                                key={c}
                                className="rounded-md border border-theme-primary/20 bg-theme-primary/8 px-2 py-0.5 text-[10px] font-semibold text-slate-800 dark:text-slate-200"
                              >
                                {c}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {isLive ? (
                          <Link
                            href={`/listing/${encodeURIComponent(official.listingId)}?action=print`}
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-bold text-[hsl(var(--color-primary-foreground))] shadow-xs transition-opacity hover:opacity-90"
                          >
                            <Printer className="h-3.5 w-3.5" />
                            <span>Start a Print Order</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        ) : (
                          <>
                            <span className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 text-xs font-bold text-amber-800 dark:text-amber-300">
                              <Clock className="h-3.5 w-3.5" />
                              <span>Ordering Opening Soon</span>
                            </span>
                            <Link
                              href={`/listing/${encodeURIComponent(official.listingId)}`}
                              className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-theme-primary hover:text-theme-primary"
                            >
                              <span>Preview</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Link>
                          </>
                        )}
                      </div>
                    </div>
                  </motion.div>
                );
              })()}

            {/* Local Subscribed Print Pro Shops (Mobile snap-rail, Desktop grid) */}
            {(liveSnapshot.printSpotlight?.printProShops?.length ?? 0) > 0 && (
              <div className="flex gap-3 overflow-x-auto pb-1 snap-x snap-mandatory md:grid md:grid-cols-2 lg:grid-cols-4 md:overflow-visible md:pb-0">
                {liveSnapshot.printSpotlight!.printProShops.map((shop) => {
                  const turnaround =
                    TURNAROUND_BADGE_LABELS[shop.turnaroundBadge];
                  const chips = getVerifiedCapabilityChipLabels(
                    {
                      capabilities: shop.capabilities,
                      verified_capabilities: shop.verifiedCapabilities,
                      is_first_party_printswift: false,
                    },
                    false
                  );
                  const rateSummary = formatStartingRateLabel(shop.rateCard);

                  return (
                    <motion.div
                      key={shop.listingId}
                      variants={ITEM_VARIANTS}
                      className="flex w-[248px] shrink-0 snap-start md:w-auto flex-col justify-between rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-sm transition-colors hover:border-theme-primary/45"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${turnaround.className}`}
                          >
                            <Clock className="h-2.5 w-2.5" />
                            <span>{turnaround.shortLabel}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-theme-primary">
                            <Sparkles className="h-2.5 w-2.5" />
                            <span>Print Pro</span>
                          </span>
                        </div>

                        <div>
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-1">
                            {shop.title}
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {shop.locality}
                          </p>
                        </div>

                        {rateSummary && (
                          <p className="text-[11px] font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                            {rateSummary}
                          </p>
                        )}

                        {chips.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {chips.slice(0, 4).map((chip) => (
                              <span
                                key={chip}
                                className="rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:text-slate-300"
                              >
                                {chip}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 pt-2.5">
                        <Link
                          href={`/listing/${encodeURIComponent(shop.listingId)}`}
                          className="inline-flex min-h-[44px] items-center text-[11px] font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                        >
                          Shop Details
                        </Link>
                        <Link
                          href={`/listing/${encodeURIComponent(shop.listingId)}?action=print`}
                          className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-theme-primary px-3 text-[11px] font-bold text-[hsl(var(--color-primary-foreground))] transition-opacity hover:opacity-90"
                        >
                          <span>Order Online</span>
                          <ArrowRight className="h-3 w-3" />
                        </Link>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            )}
          </motion.div>
        </section>
      )}

      {/* ================================================================= */}
      {/* 3. INTERACTIVE PICK N DROP MODE SHOWCASE                           */}
      {/* ================================================================= */}
      <section className="border-y border-slate-200/70 dark:border-slate-800/70 bg-white dark:bg-slate-900/40">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10 lg:px-8">
          <motion.div
            initial="hidden"
            whileInView="visible"
            viewport={SECTION_VIEWPORT}
            variants={CONTAINER_VARIANTS}
          >
            <motion.div
              variants={ITEM_VARIANTS}
              className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"
            >
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-theme-primary">
                  Deliveries &amp; Rides
                </p>
                <h2 className="mt-0.5 text-lg font-bold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
                  Pick N Drop — Clear Local Fares
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  {activeModeMeta.shortDesc}
                </p>
              </div>

              {/* 3-Tab Mode Switcher */}
              <div
                role="tablist"
                aria-label="Pick N Drop Service Modes"
                className="inline-flex rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-900 p-1 shadow-xs"
              >
                {PICK_N_DROP_MODES.map((mode) => {
                  const Icon = mode.icon;
                  const isActive = activePndMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActivePndMode(mode.id)}
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-all cursor-pointer ${
                        isActive
                          ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))] shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </motion.div>

            {/* Mobile: Compact Horizontal Mini Fare Pills; Desktop: Full Cards Grid */}
            <div className="mt-4 sm:mt-5">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activePndMode}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
                >
                  {/* Mobile compact horizontal mini fare pills */}
                  <div className="flex gap-2 overflow-x-auto pb-1 snap-x snap-mandatory md:hidden">
                    {filteredVehicles.map((vehicle) => {
                      const oneWayStart = Math.round(vehicle.base_fare_inr);
                      return (
                        <Link
                          key={vehicle.id}
                          href={`/explore?hub=${encodeURIComponent(activeHubSlug)}&mode=pick_n_drop&serviceType=${encodeURIComponent(activePndMode)}`}
                          className="flex shrink-0 snap-start items-center gap-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5 shadow-2xs"
                        >
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-theme-primary/10 text-theme-primary">
                            {renderVehicleIcon(vehicle.slug, 'h-4 w-4')}
                          </div>
                          <div className="whitespace-nowrap">
                            <p className="text-xs font-bold text-slate-900 dark:text-white">
                              {vehicle.name}
                            </p>
                            <p className="text-[11px] font-semibold tabular-nums text-slate-600 dark:text-slate-400">
                              {oneWayStart > 0 || Number(vehicle.per_km_rate_inr) > 0
                                ? `₹${oneWayStart} base · ₹${vehicle.per_km_rate_inr}/km`
                                : 'Fixed Route Fare'}
                            </p>
                          </div>
                        </Link>
                      );
                    })}
                  </div>

                  {/* Desktop full fare cards */}
                  <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {filteredVehicles.map((vehicle) => {
                      const oneWayStart = Math.round(vehicle.base_fare_inr);
                      const twoWayStart = Math.round(
                        vehicle.base_fare_inr * (vehicle.two_way_multiplier || 1.7)
                      );
                      return (
                        <div
                          key={vehicle.id}
                          className="flex flex-col justify-between rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm transition-colors hover:border-theme-primary/40"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-theme-primary/10 text-theme-primary">
                                {renderVehicleIcon(vehicle.slug, 'h-4 w-4')}
                              </div>
                              <div>
                                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                                  {vehicle.name}
                                </h3>
                                <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                                  Up to {vehicle.max_weight_kg} kg • ₹
                                  {vehicle.per_km_rate_inr}/km
                                </p>
                              </div>
                            </div>
                            {vehicle.max_dimensions && (
                              <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:text-slate-300">
                                {vehicle.max_dimensions}
                              </span>
                            )}
                          </div>

                          <div className="mt-3.5 grid grid-cols-2 gap-2 border-t border-slate-200/70 dark:border-slate-800 pt-3">
                            <div className="rounded-lg bg-slate-100/90 dark:bg-slate-800/80 px-2.5 py-1.5">
                              <p className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                One-Way Base
                              </p>
                              <p className="mt-0.5 text-sm font-extrabold tabular-nums text-slate-900 dark:text-white">
                                ₹{oneWayStart}
                              </p>
                            </div>
                            <div className="rounded-lg bg-theme-primary/10 px-2.5 py-1.5">
                              <p className="text-[10px] font-medium uppercase tracking-wide text-theme-primary">
                                Two-Way Base
                              </p>
                              <p className="mt-0.5 text-sm font-extrabold tabular-nums text-theme-primary">
                                ₹{twoWayStart}
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>

            <motion.div
              variants={ITEM_VARIANTS}
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 sm:px-4 sm:py-3"
            >
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Drop Pickup &amp; Dropoff pins on the map for instant fare calculation.
              </p>
              <Link
                href={`/explore?hub=${encodeURIComponent(activeHubSlug)}&mode=pick_n_drop&serviceType=${encodeURIComponent(activePndMode)}`}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-bold text-[hsl(var(--color-primary-foreground))] shadow-xs transition-opacity hover:opacity-90 shrink-0"
              >
                <span>Check Fare &amp; Book</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </motion.div>
          </motion.div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* 4. LIVE DISTRICT FEED PREVIEWS                                     */}
      {/* ================================================================= */}
      <section className="mx-auto max-w-6xl space-y-9 px-4 py-9 sm:px-6 sm:py-12 lg:px-8">
        {/* 4A. Featured Places */}
        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={SECTION_VIEWPORT}
          variants={CONTAINER_VARIANTS}
        >
          <motion.div
            variants={ITEM_VARIANTS}
            className="mb-3.5 flex items-center justify-between gap-2"
          >
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-theme-primary">
                Live Directory
              </p>
              <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white sm:text-xl">
                Featured Places
              </h2>
            </div>
            <Link
              href="/explore"
              className="inline-flex items-center gap-1 text-xs font-medium text-theme-primary hover:underline"
            >
              <span>View All</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </motion.div>

          {deduplicatedFeaturedListings.length > 0 ? (
            <div className="flex gap-3 overflow-x-auto pb-2 snap-x snap-mandatory md:grid md:grid-cols-2 lg:grid-cols-4 md:overflow-visible md:pb-0">
              {deduplicatedFeaturedListings.map((listing) => {
                const clean = splitSamplePrefix(listing.title);
                const catLabel = resolveListingHumanLabel(listing);
                return (
                  <motion.div
                    key={listing.id}
                    variants={ITEM_VARIANTS}
                    className="w-[248px] shrink-0 snap-start md:w-auto"
                  >
                    <article className="group flex h-full flex-col overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-xs transition-colors hover:border-[var(--ps-accent)]/50">
                      <Link
                        href={`/listing/${encodeURIComponent(listing.id)}`}
                        className="flex flex-1 flex-col"
                      >
                        <ResilientThumb
                          src={listing.imageUrl}
                          alt={clean.title}
                          fallbackIcon={<Building2 className="h-4 w-4" />}
                          fallbackLabel={catLabel}
                          className="h-28 w-full"
                        />
                        <div className="flex flex-1 flex-col justify-between p-3 pb-2">
                          <div>
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate text-[10px] font-semibold uppercase tracking-wide text-[var(--ps-accent)]">
                                {catLabel}
                              </span>
                              {listing.rating > 0 && (
                                <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-bold tabular-nums text-[var(--ps-text)]">
                                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                                  {listing.rating.toFixed(1)}
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex items-center gap-1.5 min-w-0">
                              <h3 className="line-clamp-2 text-xs font-bold text-[var(--ps-text)] group-hover:text-[var(--ps-accent)] transition-colors sm:text-sm min-w-0 leading-snug">
                                {clean.title}
                              </h3>
                              {clean.isSample && (
                                <span className="shrink-0 rounded border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[var(--ps-text-muted)]">
                                  Sample
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </Link>
                      <div className="flex items-center justify-between gap-2 border-t border-[var(--ps-border)]/70 px-3 py-1.5">
                        <p className="flex items-center gap-1 truncate text-[11px] text-[var(--ps-text-muted)] min-w-0">
                          <MapPin className="h-3 w-3 shrink-0 text-[var(--ps-accent)]" />
                          <span className="truncate">{listing.locality}</span>
                        </p>
                        <ShareButton
                          compact
                          title={clean.title}
                          subtitle={`${catLabel} · ${listing.locality}`}
                          category={catLabel}
                          categoryLabel={catLabel}
                          locality={listing.locality}
                          rating={listing.rating > 0 ? listing.rating : null}
                          imageUrl={listing.imageUrl || null}
                          url={`/listing/${encodeURIComponent(listing.id)}`}
                          label={`Share ${clean.title}`}
                          testId={`landing-share-listing-${listing.id}`}
                        />
                      </div>
                    </article>
                  </motion.div>
                );
              })}
            </div>
          ) : (
            <div
              data-testid="get-featured-places-empty-card"
              className="rounded-2xl border border-dashed border-amber-500/40 bg-amber-500/5 dark:bg-amber-500/8 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                  <Sparkles className="w-3 h-3" />
                  <span>
                    {liveSnapshot.counts.listings === 0
                      ? `Freshly launched in ${activeHubName} — List your business`
                      : `Get Featured in ${activeHubName}`}
                  </span>
                </span>
                <p className="text-xs text-slate-700 dark:text-slate-300">
                  {liveSnapshot.counts.listings === 0
                    ? `Be one of the first places locals discover in ${activeHubName}. Listing is free to start.`
                    : `Spotlight your verified business right at the top of the ${activeHubName} homepage.`}
                </p>
              </div>
              {liveSnapshot.counts.listings === 0 ? (
                <Link
                  href="/onboarding"
                  data-testid="landing-list-your-business-cta"
                  className="h-11 px-4 rounded-xl bg-theme-primary text-[hsl(var(--color-primary-foreground))] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 hover:opacity-95"
                >
                  <span>List your business</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              ) : (
              <button
                type="button"
                onClick={() => {
                  setFeaturedModalSection('featured_places');
                  setFeaturedModalOpen(true);
                }}
                className="h-9 px-4 rounded-xl bg-theme-primary text-[hsl(var(--color-primary-foreground))] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 hover:opacity-95"
              >
                <span>Get Featured</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              )}
            </div>
          )}
        </motion.div>

        {/* 4B. Fresh on Marketplace */}
        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={SECTION_VIEWPORT}
          variants={CONTAINER_VARIANTS}
        >
          <motion.div
            variants={ITEM_VARIANTS}
            className="mb-3.5 flex items-center justify-between gap-2"
          >
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-theme-primary">
                Local Shops &amp; Menus
              </p>
              <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white sm:text-xl">
                Fresh on Marketplace
              </h2>
            </div>
            <Link
              href={`/marketplace?hub=${encodeURIComponent(activeHubSlug)}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-theme-primary hover:underline"
            >
              <span>View All</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </motion.div>

          {liveSnapshot.latestProducts.length > 0 ? (
            <div className="flex gap-3 overflow-x-auto pb-2 snap-x snap-mandatory md:grid md:grid-cols-2 lg:grid-cols-4 md:overflow-visible md:pb-0">
              {liveSnapshot.latestProducts.map((product) => {
                const clean = splitSamplePrefix(product.title);
                const cleanShop = splitSamplePrefix(product.shopName).title;
                const productHref = product.listingId
                  ? `/listing/${encodeURIComponent(product.listingId)}`
                  : `/marketplace?hub=${encodeURIComponent(activeHubSlug)}&q=${encodeURIComponent(product.title)}`;
                // Shared formatter: price <= 0 / missing → 'Price on Req' (never '₹0').
                const hasProductPrice = Number(product.price) > 0;
                const productPriceLabel = formatPriceOrRequest(product.price);
                const priceText =
                  hasProductPrice && product.unit
                    ? `${productPriceLabel} / ${product.unit}`
                    : productPriceLabel;
                return (
                  <motion.div
                    key={product.id}
                    variants={ITEM_VARIANTS}
                    className="w-[248px] shrink-0 snap-start md:w-auto"
                  >
                    <article className="group flex h-full flex-col overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-xs transition-colors hover:border-[var(--ps-accent)]/50">
                      <Link href={productHref} className="flex flex-1 flex-col">
                        <ResilientThumb
                          src={product.thumbnailUrl}
                          alt={clean.title}
                          fallbackIcon={<ShoppingBag className="h-4 w-4" />}
                          className="h-28 w-full"
                        />
                        <div className="flex flex-1 flex-col justify-between p-3 pb-2">
                          <div>
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate text-[10px] font-semibold uppercase tracking-wide text-[var(--ps-text-muted)]">
                                {product.category}
                              </span>
                              <span
                                className={`shrink-0 text-[10px] font-semibold ${
                                  product.inStock
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {product.inStock ? 'In Stock' : 'Check Stock'}
                              </span>
                            </div>
                            <div className="mt-1 flex items-center gap-1.5 min-w-0">
                              <h3 className="line-clamp-2 text-xs font-bold text-[var(--ps-text)] group-hover:text-[var(--ps-accent)] transition-colors sm:text-sm min-w-0 leading-snug">
                                {clean.title}
                              </h3>
                              {clean.isSample && (
                                <span className="shrink-0 rounded border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[var(--ps-text-muted)]">
                                  Sample
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-sm font-extrabold tabular-nums text-[var(--ps-accent)] leading-snug pb-0.5">
                              {productPriceLabel}
                              {hasProductPrice && product.unit ? (
                                <span className="text-[11px] font-normal text-[var(--ps-text-muted)] leading-snug">
                                  {' '}
                                  / {product.unit}
                                </span>
                              ) : null}
                            </p>
                          </div>
                        </div>
                      </Link>
                      <div className="flex items-center justify-between gap-2 border-t border-[var(--ps-border)]/70 px-3 py-1.5">
                        <p className="flex items-center gap-1 truncate text-[11px] text-[var(--ps-text-muted)] min-w-0">
                          <Store className="h-3 w-3 shrink-0 text-[var(--ps-accent)]" />
                          <span className="truncate">
                            {cleanShop} · {product.shopLocality}
                          </span>
                        </p>
                        <ShareButton
                          compact
                          title={clean.title}
                          subtitle={`${cleanShop} · ${product.shopLocality}`}
                          category={product.category}
                          categoryLabel={product.category}
                          verticalBadge="Local Shop"
                          locality={product.shopLocality}
                          priceText={priceText}
                          priceLabel={priceText}
                          imageUrl={product.thumbnailUrl || null}
                          url={productHref}
                          label={`Share ${clean.title}`}
                          testId={`landing-share-product-${product.id}`}
                        />
                      </div>
                    </article>
                  </motion.div>
                );
              })}
            </div>
          ) : (
            <div
              data-testid="get-featured-products-empty-card"
              className="rounded-2xl border border-dashed border-amber-500/40 bg-amber-500/5 dark:bg-amber-500/8 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                  <Sparkles className="w-3 h-3" />
                  <span>Feature Your Products in {activeHubName}</span>
                </span>
                <p className="text-xs text-slate-700 dark:text-slate-300">
                  Put your best-selling shop items or menu dishes on the{' '}
                  {activeHubName} homepage spotlight.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFeaturedModalSection('featured_products');
                  setFeaturedModalOpen(true);
                }}
                className="h-9 px-4 rounded-xl bg-theme-primary text-[hsl(var(--color-primary-foreground))] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 hover:opacity-95"
              >
                <span>Get Featured</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </motion.div>

        {/* 4C. Latest Bulletins */}
        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={SECTION_VIEWPORT}
          variants={CONTAINER_VARIANTS}
        >
          <motion.div
            variants={ITEM_VARIANTS}
            className="mb-3.5 flex items-center justify-between gap-2"
          >
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-theme-primary">
                Community Notices
              </p>
              <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white sm:text-xl">
                Latest Bulletins
              </h2>
            </div>
            <Link
              href={`/bulletin?hub=${encodeURIComponent(activeHubSlug)}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-theme-primary hover:underline"
            >
              <span>View All</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </motion.div>

          {liveSnapshot.latestBulletins.length > 0 ? (
            <div className="flex gap-3 overflow-x-auto pb-2 snap-x snap-mandatory md:grid md:grid-cols-3 md:overflow-visible md:pb-0">
              {liveSnapshot.latestBulletins.map((bulletin) => (
                <motion.div
                  key={bulletin.id}
                  variants={ITEM_VARIANTS}
                  className="w-[268px] shrink-0 snap-start md:w-auto"
                >
                  <Link
                    href={`/bulletin?hub=${encodeURIComponent(activeHubSlug)}&post=${encodeURIComponent(bulletin.id)}`}
                    className="group flex h-full flex-col justify-between rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm transition-colors hover:border-theme-primary/40"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          {bulletin.isPinned && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-theme-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-theme-primary">
                              <Pin className="h-2.5 w-2.5" />
                              Pinned
                            </span>
                          )}
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            {formatCategoryLabel(bulletin.category)}
                          </span>
                        </div>
                        {bulletin.hasVideo && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-theme-primary">
                            <PlayCircle className="h-3 w-3" />
                            Video
                          </span>
                        )}
                      </div>

                      <h3 className="mt-2 line-clamp-2 text-sm font-semibold text-slate-900 dark:text-white group-hover:text-theme-primary transition-colors">
                        {bulletin.title}
                      </h3>
                      {bulletin.excerpt && (
                        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                          {bulletin.excerpt}
                        </p>
                      )}
                      {(bulletin.linkedListingId || bulletin.linkedProductId || bulletin.linkedUrl) && (
                        <div className="mt-2">
                          <span className="inline-flex items-center gap-1 rounded-md border border-theme-primary/25 bg-theme-primary/10 px-2 py-0.5 text-[10px] font-bold text-theme-primary">
                            {bulletin.linkedListingId
                              ? 'View Listing →'
                              : bulletin.linkedProductId
                                ? 'View Product →'
                                : 'View Offer →'}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-slate-200/70 dark:border-slate-800 pt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="truncate font-medium">
                        {bulletin.authorName}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {formatShortDate(bulletin.createdAt)}
                      </span>
                    </div>
                  </Link>
                </motion.div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 text-center text-xs text-slate-600 dark:text-slate-400">
              Stay updated with verified job posts, district events, and
              official announcements on the Bulletin board.
            </div>
          )}
        </motion.div>

        {/* 4D. Scheduled Vehicles & Charters */}
        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={SECTION_VIEWPORT}
          variants={CONTAINER_VARIANTS}
          data-testid="landing-scheduled-vehicles"
        >
          <motion.div
            variants={ITEM_VARIANTS}
            className="mb-3.5 flex items-end justify-between gap-3"
          >
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-theme-primary">
                Scheduled Vehicles &amp; Charters
              </p>
              <h2 className="mt-0.5 text-lg font-bold tracking-tight text-slate-900 dark:text-white sm:text-xl">
                Book verified taxis, SUVs &amp; inter-hub seats
                {(liveSnapshot.counts.vehicleListings ?? 0) > 0 && (
                  <span className="ml-2 text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                    ({liveSnapshot.counts.vehicleListings} active)
                  </span>
                )}
              </h2>
            </div>
            <Link
              href="/bookings?tab=vehicles"
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors hover:border-theme-primary hover:text-theme-primary"
            >
              <span>Browse All Vehicles</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </motion.div>

          {liveSnapshot.featuredVehicles &&
          liveSnapshot.featuredVehicles.length > 0 ? (
            <div className="flex gap-3 overflow-x-auto pb-2 snap-x snap-mandatory md:grid md:grid-cols-2 lg:grid-cols-4 md:overflow-visible md:pb-0">
              {liveSnapshot.featuredVehicles.map((vehicle) => {
                const modeLabel =
                  vehicle.bookingMode === 'per_seat'
                    ? 'Per Seat'
                    : vehicle.bookingMode === 'both'
                      ? 'Full / Seat'
                      : 'Full Vehicle';
                const interHubBadge = formatInterHubRouteBadge(
                  vehicle.originHubId,
                  vehicle.destinationHubIds
                );
                return (
                  <motion.div
                    key={vehicle.id}
                    variants={ITEM_VARIANTS}
                    className="w-[256px] shrink-0 snap-start md:w-auto"
                  >
                    <Link
                      href={buildVehicleDetailRoute(vehicle.id)}
                      className="group flex h-full flex-col overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-theme-primary/40 hover:shadow-md"
                    >
                      <div className="relative">
                        <ResilientThumb
                          src={vehicle.thumbnailUrl}
                          alt={vehicle.title}
                          fallbackIcon={<Car className="h-4 w-4" />}
                          className="h-28 w-full"
                        />
                        <span className="absolute top-2 left-2 rounded-md bg-slate-950/75 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-xs">
                          {modeLabel}
                        </span>
                        <span className="absolute top-2 right-2 rounded-md bg-emerald-600/90 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white">
                          {vehicle.advancePercent}% adv
                        </span>
                      </div>
                      <div className="flex flex-1 flex-col p-3">
                        <div className="flex items-center justify-between gap-2 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1 truncate">
                            <MapPin className="h-3 w-3 shrink-0 text-theme-primary" />
                            <span className="truncate">{vehicle.standLocality}</span>
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {vehicle.totalSeats} seats
                          </span>
                        </div>
                        {interHubBadge && (
                          <div className="mt-1.5">
                            <span
                              data-testid={`landing-vehicle-route-badge-${vehicle.id}`}
                              className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300"
                            >
                              <ArrowLeftRight className="h-2.5 w-2.5 shrink-0" />
                              <span>{interHubBadge}</span>
                            </span>
                          </div>
                        )}
                        <h3 className="mt-1 line-clamp-1 text-sm font-semibold text-slate-900 dark:text-white group-hover:text-theme-primary transition-colors">
                          {vehicle.title}
                        </h3>
                        <div className="mt-auto flex items-center justify-between pt-2.5 text-xs">
                          {vehicle.startingPriceInr > 0 ? (
                            <span className="font-extrabold tabular-nums text-slate-900 dark:text-white">
                              ₹{vehicle.startingPriceInr.toLocaleString('en-IN')}
                              <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                {vehicle.startingPriceUnit}
                              </span>
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold text-theme-primary">
                              View Rates
                            </span>
                          )}
                          <span className="text-[10px] font-semibold text-theme-primary">
                            Reserve →
                          </span>
                        </div>
                      </div>
                    </Link>
                  </motion.div>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 text-xs text-slate-600 dark:text-slate-400">
              <span>
                Reserve verified local taxis, Bolero charters, and inter-hub
                seats with instant calendar locks.
              </span>
              <Link
                href="/bookings?tab=vehicles"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-theme-primary px-3 text-xs font-semibold text-[hsl(var(--color-primary-foreground))] hover:opacity-90"
              >
                <Car className="h-3.5 w-3.5" />
                <span>Open Vehicles Map</span>
              </Link>
            </div>
          )}
        </motion.div>
      </section>

      {/* ================================================================= */}
      {/* 5. TRUST & SAFETY BADGE STRIP                                      */}
      {/* ================================================================= */}
      <section className="border-y border-slate-200/70 dark:border-slate-800/70 bg-white dark:bg-slate-900/40">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-9 lg:px-8">
          <motion.div
            initial="hidden"
            whileInView="visible"
            viewport={SECTION_VIEWPORT}
            variants={CONTAINER_VARIANTS}
          >
            <motion.div variants={ITEM_VARIANTS} className="mb-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-theme-primary">
                Trust &amp; Safety
              </p>
              <h2 className="mt-0.5 text-lg font-bold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
                Verified handovers and protected local payments
              </h2>
            </motion.div>

            <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4 lg:gap-3">
              {[
                {
                  icon: BadgeCheck,
                  title: 'Verified Local Businesses',
                  desc: `Real ${activeHubName} owners, direct contacts & accurate map pins.`,
                },
                {
                  icon: KeyRound,
                  title: 'Safe Pickup & Drop Codes',
                  desc: 'Private handover codes verified only when you meet.',
                },
                {
                  icon: Wallet,
                  title: 'Protected UPI Payments',
                  desc: 'Prepaid fares are checked and released after safe delivery.',
                },
                {
                  icon: ShieldCheck,
                  title: 'Private Delivery Photos',
                  desc: 'Proof photos stay private and auto-delete after 48 hours.',
                },
              ].map((pillar) => {
                const Icon = pillar.icon;
                return (
                  <motion.div
                    key={pillar.title}
                    variants={ITEM_VARIANTS}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-sm"
                  >
                    <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-theme-primary/10 text-theme-primary">
                      <Icon className="h-4 w-4" />
                    </div>
                    <h3 className="mt-2 text-xs sm:text-sm font-semibold text-slate-900 dark:text-white leading-snug">
                      {pillar.title}
                    </h3>
                    <p className="mt-1 text-[11px] sm:text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {pillar.desc}
                    </p>
                  </motion.div>
                );
              })}
            </div>
          </motion.div>
        </div>
      </section>

      <PromoBannerSlot
        placement="landing_mid"
        className="mx-auto max-w-6xl px-4 pt-8 sm:px-6 lg:px-8"
      />

      {/* ================================================================= */}
      {/* 6. PARTNER & ROLE FUNNELS ("BUILT FOR EVERY LOCAL ROLE")           */}
      {/* ================================================================= */}
      <section className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10 lg:px-8">
        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={SECTION_VIEWPORT}
          variants={CONTAINER_VARIANTS}
        >
          <motion.div variants={ITEM_VARIANTS} className="mb-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-theme-primary">
              Partner With DD oodle
            </p>
            <h2 className="mt-0.5 text-lg font-bold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
              Built for every local role
            </h2>
          </motion.div>

          {/* Mobile: Compact 3-CTA Partner Strip */}
          {(() => {
            const isSignedIn = Boolean(authUser?.id);
            const ownerHref = !isSignedIn
              ? `/login?next=${encodeURIComponent('/onboarding?track=business')}`
              : userHats.hasOwnerHat
                ? '/workspace/owner'
                : '/onboarding?track=business';
            const driverHref = !isSignedIn
              ? `/login?next=${encodeURIComponent('/onboarding?track=driver')}`
              : userHats.hasDriverHat
                ? '/workspace/driver'
                : '/onboarding?track=driver';
            const bulletinHref = !isSignedIn
              ? `/login?next=${encodeURIComponent('/onboarding?track=advertiser')}`
              : userHats.hasAdvertiserHat
                ? '/workspace/advertiser'
                : '/bulletin';

            return (
              <div className="space-y-3 md:hidden">
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-sm space-y-2.5">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Grow your shop, drive locally, or post community notices in {activeHubName}.
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    <Link
                      href={ownerHref}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl bg-theme-primary px-2.5 text-xs font-bold text-[hsl(var(--color-primary-foreground))] text-center"
                    >
                      <Store className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">List Business</span>
                    </Link>
                    <Link
                      href={driverHref}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-bold text-slate-800 dark:text-slate-100 text-center"
                    >
                      <Truck className="h-3.5 w-3.5 shrink-0 text-theme-primary" />
                      <span className="truncate">Drive</span>
                    </Link>
                    <Link
                      href={bulletinHref}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-bold text-slate-800 dark:text-slate-100 text-center"
                    >
                      <Megaphone className="h-3.5 w-3.5 shrink-0 text-theme-primary" />
                      <span className="truncate">Post Notice</span>
                    </Link>
                  </div>
                </div>

                {/* Mobile Compact Pricing Summary Bar */}
                {Array.isArray(liveSnapshot.featuredPlans) &&
                  liveSnapshot.featuredPlans.length > 0 && (
                    <div
                      data-testid="landing-mobile-pricing-summary"
                      className="flex items-center justify-between gap-3 rounded-2xl border border-theme-primary/25 bg-theme-primary/5 px-3.5 py-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white">
                          Business Plans
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400">
                          Start free · Paid plans from ₹{lowestPaidPlanPrice.toLocaleString('en-IN')}/mo
                        </p>
                      </div>
                      <Link
                        href="/pricing"
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl bg-theme-primary px-3.5 text-xs font-bold text-[hsl(var(--color-primary-foreground))]"
                      >
                        <span>Compare Plans</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  )}
              </div>
            );
          })()}

          {/* Desktop: 3 Full Partner Role Cards */}
          <div className="hidden md:grid grid-cols-1 gap-3.5 md:grid-cols-3">
            {(() => {
              const isSignedIn = Boolean(authUser?.id);
              const ownerPrimary = !isSignedIn
                ? {
                    label: 'Sign In to List Business',
                    href: `/login?next=${encodeURIComponent('/onboarding?track=business')}`,
                  }
                : userHats.hasOwnerHat
                  ? {
                      label: 'Open Business Workspace',
                      href: '/workspace/owner',
                    }
                  : pendingAppTracks.business
                    ? {
                        label: 'View Application Status',
                        href: '/onboarding?track=business',
                      }
                    : {
                        label: 'Apply as Business Partner',
                        href: '/onboarding?track=business',
                      };

              const driverPrimary = !isSignedIn
                ? {
                    label: 'Sign In to Apply as Driver',
                    href: `/login?next=${encodeURIComponent('/onboarding?track=driver')}`,
                  }
                : userHats.hasDriverHat
                  ? {
                      label: 'Open Driver Desk',
                      href: '/workspace/driver',
                    }
                  : pendingAppTracks.driver
                    ? {
                        label: 'Driver Application In Review',
                        href: '/onboarding?track=driver',
                      }
                    : {
                        label: 'Apply as Driver',
                        href: '/onboarding?track=driver',
                      };

              return [
                {
                  icon: Store,
                  badge: 'Businesses',
                  title: 'Shop & Business Owners',
                  desc: 'Launch your Local Map Storefront with direct Print, Food, Shop & Booking tools plus integrated Pick N Drop rider dispatch.',
                  primaryLabel: ownerPrimary.label,
                  primaryHref: ownerPrimary.href,
                  secondaryLabel: null as string | null,
                  secondaryHref: null as string | null,
                },
                {
                  icon: Truck,
                  badge: 'Drivers',
                  title: 'Local Drivers & Riders',
                  desc: 'Join the DD oodle Vehicle Pool with your Scooty, Cycle Rickshaw, E-Rickshaw, Van, or Pickup for steady jobs and clear payouts.',
                  primaryLabel: driverPrimary.label,
                  primaryHref: driverPrimary.href,
                  secondaryLabel: null as string | null,
                  secondaryHref: null as string | null,
                },
                {
                  icon: Users,
                  badge: 'Publishers',
                  title: 'Advertisers & Organizers',
                  desc: 'Publish local notices, job listings, and YouTube video updates directly to Community Bulletin readers.',
                  primaryLabel: 'Compare Plans',
                  primaryHref: '/pricing',
                  secondaryLabel: !isSignedIn
                    ? 'Sign In to Apply'
                    : userHats.hasAdvertiserHat
                      ? 'Open Advertiser Desk'
                      : pendingAppTracks.advertiser
                        ? 'Application In Review'
                        : 'Apply as Advertiser',
                  secondaryHref: !isSignedIn
                    ? `/login?next=${encodeURIComponent('/onboarding?track=advertiser')}`
                    : userHats.hasAdvertiserHat
                      ? '/workspace/advertiser'
                      : `${ROUTES.onboarding}?track=advertiser`,
                },
              ];
            })().map((role) => {
              const Icon = role.icon;
              return (
                <motion.div
                  key={role.title}
                  variants={ITEM_VARIANTS}
                  whileHover={{ y: -2 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm transition-colors hover:border-theme-primary/40"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-theme-primary/10 text-theme-primary">
                        <Icon className="h-4 w-4" />
                      </div>
                      <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                        {role.badge}
                      </span>
                    </div>
                    <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
                      {role.title}
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {role.desc}
                    </p>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2 pt-2">
                    <Link
                      href={role.primaryHref}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-theme-primary px-3.5 text-xs font-semibold text-[hsl(var(--color-primary-foreground))] transition-opacity hover:opacity-90"
                    >
                      <span>{role.primaryLabel}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                    {role.secondaryLabel && role.secondaryHref && (
                      <Link
                        href={role.secondaryHref}
                        className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors hover:border-theme-primary hover:text-theme-primary"
                      >
                        {role.secondaryLabel}
                      </Link>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </div>
        </motion.div>

        {/* 6B. FEATURED PLANS COMPARE RAIL (Single-row horizontal snap-scroll rail across all breakpoints) */}
        {strictFeaturedPlans.length > 0 && (
          <motion.div
            initial={false}
            animate="visible"
            variants={CONTAINER_VARIANTS}
            className="mt-6 md:mt-8 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 shadow-2xs"
            data-testid="landing-featured-plans-strip"
          >
            <motion.div
              initial={false}
              animate="visible"
              variants={ITEM_VARIANTS}
              className="mb-4 flex flex-wrap items-end justify-between gap-3"
            >
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-accent)]">
                  Partner Plans
                </p>
                <h2 className="text-lg font-bold tracking-tight text-[var(--ps-text)] sm:text-xl">
                  Grow Your Business on DD oodle
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
                  Compare transparent period totals &amp; per-day value (1 month = 30 days · 1 year = 360 days).
                </p>
              </div>
              <div className="flex items-center gap-2">
                {strictFeaturedPlans.length > 3 && (
                  <div className="hidden md:inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => scrollPlansRail('left')}
                      aria-label="Scroll featured plans left"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => scrollPlansRail('right')}
                      aria-label="Scroll featured plans right"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                )}
                <Link
                  href="/pricing"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-3.5 text-xs font-bold text-[var(--ps-accent)] transition-colors hover:bg-[var(--ps-accent)]/18"
                >
                  <span>Compare All Plans →</span>
                </Link>
              </div>
            </motion.div>

            {homepageSubscribe.statusMessage && (
              <div
                role="status"
                className={`mb-3 flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
                  homepageSubscribe.statusMessage.type === 'success'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                }`}
              >
                <span>{homepageSubscribe.statusMessage.text}</span>
                <button
                  type="button"
                  onClick={homepageSubscribe.clearStatusMessage}
                  className="text-[11px] font-bold underline cursor-pointer shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div
              ref={plansRailRef}
              className="flex flex-nowrap overflow-x-auto snap-x snap-mandatory gap-3.5 pb-3 -mx-1 px-1"
            >
              {strictFeaturedPlans.map((plan) => {
                const isFree = Boolean(plan.isDefaultFree || plan.priceInr === 0);
                const showPopular = !isFree && Boolean(plan.isPopular);
                const activeSlabs = !isFree && Array.isArray(plan.prices)
                  ? plan.prices
                      .filter((s) => Number(s.price_inr) > 0 && Number(s.duration_days) > 0)
                      .sort(
                        (a, b) =>
                          normalizeStandardDurationDays(a.duration_days, a.duration_label) -
                          normalizeStandardDurationDays(b.duration_days, b.duration_label)
                      )
                  : [];

                const monthlyBaselineSlab =
                  activeSlabs.find(
                    (s) =>
                      s.billing_cycle === 'monthly' ||
                      normalizeStandardDurationDays(s.duration_days, s.duration_label) ===
                        DAYS_PER_MONTH
                  ) ?? null;
                const monthlyBaselinePrice = monthlyBaselineSlab
                  ? monthlyBaselineSlab.price_inr
                  : plan.durationDays === DAYS_PER_MONTH
                    ? plan.priceInr
                    : 0;

                const selectedSlabId = selectedPlanSlabById[plan.id];
                const activeSlab =
                  activeSlabs.find((s) => s.id === selectedSlabId) ??
                  activeSlabs.find((s) => s.is_default) ??
                  monthlyBaselineSlab ??
                  activeSlabs[0] ??
                  null;

                const activePriceInr = isFree
                  ? 0
                  : activeSlab
                    ? activeSlab.price_inr
                    : plan.priceInr;
                const activeDurationDays = isFree
                  ? DAYS_PER_MONTH
                  : activeSlab
                    ? normalizeStandardDurationDays(
                        activeSlab.duration_days,
                        activeSlab.duration_label
                      )
                    : normalizeStandardDurationDays(plan.durationDays);
                const periodSuffix = formatPeriodCycleSuffix(
                  activeDurationDays,
                  activeSlab?.duration_label,
                  isFree
                );
                const perDayLabel = isFree
                  ? '₹0 / day'
                  : formatPerDayPrice(
                      activePriceInr,
                      activeDurationDays,
                      activeSlab?.duration_label
                    );
                const activeSavings =
                  !isFree &&
                  monthlyBaselinePrice > 0 &&
                  activeDurationDays > DAYS_PER_MONTH
                    ? computeSavingsVsMonthlyPerDay(
                        activePriceInr,
                        activeDurationDays,
                        monthlyBaselinePrice,
                        DAYS_PER_MONTH,
                        activeSlab?.duration_label
                      )
                    : 0;

                const cycleQueryParam =
                  activeDurationDays >= 350
                    ? 'yearly'
                    : activeDurationDays >= 80 && activeDurationDays <= 100
                      ? 'quarterly'
                      : 'monthly';

                // QR & scanner capabilities get their own compact chip row so the
                // 6-line cap never hides them (parity with /pricing).
                const allPerks = Array.isArray(plan.displayPerks) ? plan.displayPerks : [];
                const perks = allPerks.filter((p) => p.category !== 'qr').slice(0, 6);
                const qrPerks = allPerks.filter((p) => p.category === 'qr');

                const isActivePlanCard =
                  !isFree &&
                  homepageSubscribe.activeBasePlanIds.includes(plan.id);
                const pendingPlanInfo =
                  !isActivePlanCard && !isFree
                    ? (homepageSubscribe.pendingPlansByPlanId[plan.id] ?? null)
                    : null;
                const isPendingPlanCard = Boolean(pendingPlanInfo);
                const pendingRefCode =
                  pendingPlanInfo?.intentCode || pendingPlanInfo?.utrRef || null;
                const hasAnySubscribedOrPendingPaid =
                  homepageSubscribe.activeBasePlanIds.length > 0 ||
                  homepageSubscribe.pendingBasePlanIds.length > 0;

                return (
                  <motion.div
                    key={plan.id}
                    initial={false}
                    animate="visible"
                    variants={ITEM_VARIANTS}
                    className={`flex w-[290px] sm:w-[310px] lg:w-[325px] shrink-0 snap-start flex-col justify-between rounded-xl border p-4 transition-colors ${
                      isActivePlanCard
                        ? 'border-2 border-emerald-500/70 bg-[var(--ps-bg)] shadow-xs'
                        : isPendingPlanCard
                          ? 'border-2 border-amber-500/75 bg-[var(--ps-bg)] shadow-xs'
                          : showPopular
                            ? 'border-2 border-[var(--ps-accent)] bg-[var(--ps-bg)] shadow-xs'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)]/80'
                    }`}
                  >
                    <div>
                      {/* Card Header */}
                      <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                        {plan.roleBadge && (
                          <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                            {plan.roleBadge}
                          </span>
                        )}
                        {isActivePlanCard ? (
                          <span
                            data-testid={`landing-plan-active-badge-${plan.slug}`}
                            className="inline-flex items-center gap-0.5 rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-extrabold text-white"
                          >
                            <CheckCircle2 className="h-2.5 w-2.5" />
                            <span>Current Plan ✓</span>
                          </span>
                        ) : isPendingPlanCard ? (
                          <span
                            data-testid={`landing-plan-pending-badge-${plan.slug}`}
                            className="inline-flex items-center gap-0.5 rounded-md bg-amber-600 px-2 py-0.5 text-[10px] font-extrabold text-white"
                          >
                            <Clock className="h-2.5 w-2.5" />
                            <span>Pending Approval</span>
                          </span>
                        ) : (
                          showPopular && (
                            <span className="inline-flex items-center gap-0.5 rounded-md bg-[var(--ps-accent)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent-fg)]">
                              <Star className="h-2.5 w-2.5 fill-current" />
                              <span>Popular</span>
                            </span>
                          )
                        )}
                        {isPendingPlanCard && pendingRefCode && (
                          <span className="rounded-md border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300">
                            Ref: {pendingRefCode}
                          </span>
                        )}
                        {!isFree &&
                          !isActivePlanCard &&
                          !isPendingPlanCard &&
                          !hasAnySubscribedOrPendingPaid &&
                          plan.trialDays > 0 && (
                            <span className="rounded-md bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                              {plan.trialDays}d Trial
                            </span>
                          )}
                      </div>

                      <h3 className="text-sm font-extrabold text-[var(--ps-text)] leading-snug">
                        {plan.title}
                      </h3>
                      {plan.info && (
                        <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--ps-text-muted)] leading-relaxed">
                          {plan.info}
                        </p>
                      )}

                      {/* Price Block: Period Total Primary Headline + Per-Day Secondary Sub-line + Per-Card Period Pills */}
                      <div className="mt-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-baseline gap-1.5">
                            <span className="font-mono text-2xl font-extrabold tabular-nums tracking-tight text-[var(--ps-text)]">
                              {isFree
                                ? 'Free'
                                : `₹${activePriceInr.toLocaleString('en-IN')}`}
                            </span>
                            <span className="text-xs font-medium text-[var(--ps-text-muted)]">
                              {periodSuffix}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-bold text-[var(--ps-accent)]">
                              {perDayLabel}
                            </span>
                            {activeSavings > 0 && (
                              <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                                -{activeSavings}%
                              </span>
                            )}
                          </div>
                        </div>

                        {!isFree && activeSlabs.length >= 2 && (
                          <div
                            role="group"
                            aria-label={`${plan.title} billing periods`}
                            className="flex flex-wrap items-center gap-1 pt-1 border-t border-[var(--ps-border)]/70"
                          >
                            {activeSlabs.map((slab) => {
                              const days = normalizeStandardDurationDays(
                                slab.duration_days,
                                slab.duration_label
                              );
                              const isSelected = activeSlab?.id === slab.id;
                              const slabSave =
                                monthlyBaselinePrice > 0 && days > DAYS_PER_MONTH
                                  ? computeSavingsVsMonthlyPerDay(
                                      slab.price_inr,
                                      days,
                                      monthlyBaselinePrice,
                                      DAYS_PER_MONTH,
                                      slab.duration_label
                                    )
                                  : 0;
                              return (
                                <button
                                  key={slab.id}
                                  type="button"
                                  onClick={() =>
                                    setSelectedPlanSlabById((prev) => ({
                                      ...prev,
                                      [plan.id]: slab.id,
                                    }))
                                  }
                                  className={`h-7 rounded-lg px-2 text-[10.5px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                    isSelected
                                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                                      : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                  }`}
                                >
                                  <span>{days}d</span>
                                  {slabSave > 0 && (
                                    <span
                                      className={`text-[9.5px] font-extrabold ${
                                        isSelected
                                          ? 'opacity-90'
                                          : 'text-emerald-700 dark:text-emerald-300'
                                      }`}
                                    >
                                      -{slabSave}%
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Dynamic Enabled Perks Only (max 6 + QR chips) */}
                      {perks.length > 0 && (
                        <ul className="mt-3 space-y-1.5 border-t border-[var(--ps-border)]/70 pt-2.5 text-[11.5px] text-[var(--ps-text)]">
                          {perks.map((perk) => (
                            <li key={perk.key} className="flex items-start gap-1.5">
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              <span className="leading-snug">{perk.text}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {qrPerks.length > 0 && (
                        <ul
                          aria-label="QR and scanner features"
                          data-testid={`landing-plan-qr-perks-${plan.slug}`}
                          className="mt-2.5 flex flex-wrap gap-1"
                        >
                          {qrPerks.map((perk) => (
                            <li
                              key={perk.key}
                              data-perk={perk.key}
                              title={perk.text}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--ps-text)]"
                            >
                              <QrCode className="h-3 w-3 shrink-0 text-[var(--ps-accent)]" />
                              <span>{perk.label}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="mt-4 pt-2">
                      {(() => {
                        const isSignedInUser = Boolean(authUser?.id);
                        const isVerifiedUser = homepageSubscribe.eligibility.isKycVerified;
                        const isCurrentUserPlan = isActivePlanCard;
                        const isTrialAction = Boolean(
                          isSignedInUser &&
                            isVerifiedUser &&
                            !isFree &&
                            !isPendingPlanCard &&
                            plan.trialDays > 0 &&
                            homepageSubscribe.isTrialEligible &&
                            !hasAnySubscribedOrPendingPaid
                        );
                        const isCardBusy = homepageSubscribe.busyPlanId === plan.id;

                        if (isPendingPlanCard) {
                          return (
                            <Link
                              href="/activity?tab=payments"
                              data-testid={`landing-plan-pending-cta-${plan.slug}`}
                              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/12 px-3 text-xs font-bold text-amber-800 dark:text-amber-200 transition-colors hover:bg-amber-500/20"
                            >
                              <Clock className="h-3.5 w-3.5 shrink-0" />
                              <span>Pending Approval · View Status →</span>
                            </Link>
                          );
                        }

                        const ctaLabel = isCurrentUserPlan
                          ? 'Current Plan ✓'
                          : !isSignedInUser
                            ? isFree
                              ? 'Get Started'
                              : plan.trialDays > 0
                                ? `Start ${plan.trialDays}d Trial`
                                : `Subscribe ₹${activePriceInr.toLocaleString('en-IN')}`
                            : !isVerifiedUser
                              ? isFree
                                ? 'Verify & Get Started'
                                : 'Verify & Subscribe'
                              : isFree
                                ? hasAnySubscribedOrPendingPaid
                                  ? 'Included Free'
                                  : 'Open Workspace'
                                : isTrialAction
                                  ? `Start ${plan.trialDays}d Free Trial`
                                  : `Subscribe ₹${activePriceInr.toLocaleString('en-IN')}`;

                        return (
                          <button
                            type="button"
                            disabled={isCardBusy}
                            data-testid={`landing-plan-cta-${plan.slug}`}
                            onClick={() =>
                              void homepageSubscribe.handleDirectPlanAction(
                                {
                                  id: plan.id,
                                  slug: plan.slug,
                                  title: plan.title,
                                  priceInr: plan.priceInr,
                                  trialDays: plan.trialDays,
                                  isDefaultFree: plan.isDefaultFree,
                                  roleBadge: plan.roleBadge,
                                },
                                cycleQueryParam,
                                activePriceInr,
                                activeDurationDays
                              )
                            }
                            className={`inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-opacity hover:opacity-92 cursor-pointer disabled:opacity-60 ${
                              isCurrentUserPlan
                                ? 'border border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                : showPopular
                                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                                  : 'border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 text-[var(--ps-accent)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)]'
                            }`}
                          >
                            {isCardBusy && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            )}
                            <span>{ctaLabel}</span>
                            {!isCurrentUserPlan && (
                              <ArrowRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                        );
                      })()}
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </motion.div>
        )}
      </section>

      {/* ================================================================= */}
      {/* 7. REGIONAL ACCESSIBILITY & CUSTOMIZATION STRIP (Desktop only)     */}
      {/* ================================================================= */}
      <section className="hidden md:block mx-auto max-w-6xl px-4 pb-9 sm:px-6 sm:pb-12 lg:px-8">
        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={SECTION_VIEWPORT}
          variants={ITEM_VARIANTS}
          className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm"
        >
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-xl">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-theme-primary">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Made for Everyday Comfort</span>
              </div>
              <h2 className="mt-1 text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                Your language, theme, and text size
              </h2>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <Languages className="h-3.5 w-3.5 shrink-0 text-theme-primary" />
                  <span>English, Paite &amp; Mizo interface support</span>
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <Palette className="h-3.5 w-3.5 shrink-0 text-theme-primary" />
                  <span>Custom color themes &amp; dark mode</span>
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <Sliders className="h-3.5 w-3.5 shrink-0 text-theme-primary" />
                  <span>Adjustable text size for comfortable reading</span>
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <Wifi className="h-3.5 w-3.5 shrink-0 text-theme-primary" />
                  <span>Fast on mobile networks</span>
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Link
                href="/settings"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/90 dark:bg-slate-800 px-4 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors hover:border-theme-primary hover:text-theme-primary"
              >
                <Palette className="h-3.5 w-3.5 text-theme-primary" />
                <span>Customize in Settings</span>
              </Link>
            </div>
          </div>
        </motion.div>
      </section>

      {/* ================================================================= */}
      {/* 8. COMMERCIAL DISTRICT FOOTER                                      */}
      {/* ================================================================= */}
      <footer className="border-t border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-900/60 pt-7 pb-20 sm:pt-10 landscape:pb-8 lg:pb-10">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
            {/* Brand Block */}
            <div className="md:col-span-5">
              <DDoodleLogo variant="full" size={32} />
              <p className="mt-2.5 max-w-sm text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                {identity.tagline ||
                  'Your local app for nearby places, shop & food orders, community notices, and Pick N Drop delivery.'}
              </p>
              {(office.address || office.phone) && (
                <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                  {[office.address, office.phone]
                    .filter(Boolean)
                    .join(' • ')}
                </p>
              )}
              {/* Mobile 1-line Settings & Preferences link */}
              <Link
                href="/settings"
                className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-theme-primary hover:underline md:hidden"
              >
                <Palette className="h-3.5 w-3.5" />
                <span>Language, Theme &amp; Text Size</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            {/* Quick Navigation */}
            <div className="md:col-span-4">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-900 dark:text-white">
                Explore
              </h3>
              <ul className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                {[
                  { label: 'Explore Map', href: '/explore' },
                  { label: 'Marketplace', href: '/marketplace' },
                  { label: 'Bookings & Stays', href: '/bookings' },
                  { label: 'Vehicles & Rides', href: '/bookings?tab=vehicles' },
                  { label: 'Pick N Drop', href: '/explore?mode=pick_n_drop' },
                  { label: 'Community Bulletin', href: '/bulletin' },
                  { label: 'Plans & Pricing', href: '/pricing' },
                  { label: 'Civic & Helplines', href: '/civic' },
                  { label: 'User Guide', href: '/guides' },
                  { label: 'Settings', href: '/settings' },
                ].map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className="transition-colors hover:text-theme-primary"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            {/* Legal & Support */}
            <div className="md:col-span-3">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-900 dark:text-white">
                Company &amp; Policies
              </h3>
              <ul className="mt-2.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                {[
                  { label: 'About Us', href: '/about' },
                  { label: 'Contact Support', href: '/contact' },
                  { label: 'Terms & Conditions', href: '/legal/terms' },
                  { label: 'Privacy Policy', href: '/legal/privacy' },
                  {
                    label: 'Refund & Cancellation',
                    href: '/legal/refund-policy',
                  },
                ].map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className="transition-colors hover:text-theme-primary"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-2 border-t border-slate-200/70 dark:border-slate-800 pt-4 text-[11px] text-slate-500 dark:text-slate-400 sm:flex-row sm:items-center sm:justify-between">
            <p>
              © {currentYear} {identity.app_name || 'DD oodle'} • {activeHubName} Hub,{' '}
              {activeHubState}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Built for {activeHubName}
            </p>
          </div>
        </div>
      </footer>

      {featuredModalOpen && (
        <GetFeaturedModal
          open={featuredModalOpen}
          onClose={() => setFeaturedModalOpen(false)}
          hubId={activeHubId || null}
          hubName={activeHubName}
          defaultSection={featuredModalSection}
          onRequireSignIn={() => router.push('/login?next=/')}
        />
      )}

      {homepageSubscribe.paymentIntent && homepageSubscribe.paymentModalMeta && (
        <UniversalPaymentModal
          open={Boolean(homepageSubscribe.paymentIntent)}
          intent={homepageSubscribe.paymentIntent}
          upiId={homepageSubscribe.paymentModalMeta.upiId}
          upiPayeeName={homepageSubscribe.paymentModalMeta.upiPayeeName}
          title={homepageSubscribe.paymentModalMeta.title}
          subtitle={homepageSubscribe.paymentModalMeta.subtitle}
          onSubmitted={() => {
            void homepageSubscribe.handlePaymentSubmitted();
          }}
          onClose={homepageSubscribe.handleClosePaymentModal}
        />
      )}
    </div>
  );
}
