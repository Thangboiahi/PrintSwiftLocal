'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowRight,
  BedDouble,
  Bookmark,
  Bus,
  Calendar,
  CalendarDays,
  Car,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  ExternalLink,
  LayoutGrid,
  List,
  Navigation,
  Phone,
  QrCode,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Ticket,
  Trophy,
  UtensilsCrossed,
  View,
  X,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { ShareButton } from '@/components/ui/ShareButton';
import { BookingsGridSkeleton } from '@/components/shared/Skeletons';
import { BookingsClockFilterPopover } from '@/components/bookings/BookingsClockFilterPopover';
import { BookingsHourlyTimeline } from '@/components/bookings/BookingsHourlyTimeline';
import { BookingsWeekPlanner } from '@/components/bookings/BookingsWeekPlanner';
import { BookingsMonthCalendar } from '@/components/bookings/BookingsMonthCalendar';
import { DirectBookingSheet } from '@/components/bookings/DirectBookingSheet';
import {
  TIMELINE_HOURS,
  computeItemHourlyCells,
  computeStayNightlyAvailability,
  formatHourCompact,
  formatNavigatorDate,
  getCurrentIstNow,
  type BookingsHubVertical,
  type BookingsViewMode,
  type DirectBookingRequest,
  type ListingResourceSummary,
  type MyScheduleStripItem,
  type ResourceOccupancySlice,
  type TimeWindowFilter,
  type UnifiedScheduleItem,
  type VehicleSubTypeFilter,
} from '@/components/bookings/bookings-schedule-types';
import {
  addDaysToYmd,
  formatIstDateTime,
  getTodayIstYmd,
} from '@/lib/bookings/client-helpers';
import {
  formatClockTime12h,
  normalizeBusRoutePoints,
  normalizeSeatMatrix,
  type BusRouteRecord,
  type BusScheduleRecord,
  type SeatPricingMode,
} from '@/lib/bookings/bus-types';
import {
  matchesLocalityFilter,
  matchesLocalityKeyword,
} from '@/lib/geography/localityTree';
import { useLiveNavBadges } from '@/lib/hooks/useLiveNavBadges';
import {
  useSavedInterests,
  type SavedItemType,
} from '@/lib/hooks/useSavedInterests';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import {
  resolveListingLiveCapabilities,
  type HubModuleSwitchFlags,
} from '@/lib/verticals/capabilities';
import type { Listing } from '@/lib/types';

export type BookingsHubTab =
  | 'all'
  | 'turfs_venues'
  | 'turfs'
  | 'venues'
  | 'stays'
  | 'bus_vehicles'
  | 'buses'
  | 'vehicles'
  | 'tables'
  | 'events'
  | 'my_tickets';

type SortMode = 'featured' | 'lowest_price' | 'top_rated';

export interface UnifiedBookingsHubProps {
  initialTab?: BookingsHubTab;
  initialView?: BookingsViewMode;
  initialQuery?: string;
  initialType?: string;
}

const VERTICAL_PILLS: ReadonlyArray<{
  id: BookingsHubVertical;
  label: string;
  shortLabel: string;
}> = [
  { id: 'all', label: 'All', shortLabel: 'All' },
  { id: 'turfs_venues', label: 'Turfs & Venues', shortLabel: 'Turfs' },
  { id: 'stays', label: 'Hotels & Stays', shortLabel: 'Stays' },
  { id: 'bus_vehicles', label: 'Bus & Vehicles', shortLabel: 'Transport' },
  { id: 'tables', label: 'Tables', shortLabel: 'Tables' },
  { id: 'events', label: 'Events', shortLabel: 'Events' },
];

const VIEW_MODES: ReadonlyArray<{
  id: BookingsViewMode;
  label: string;
}> = [
  { id: 'hourly', label: 'Hourly' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'list', label: 'List' },
];

const SORT_OPTIONS: CustomSelectOption[] = [
  { value: 'featured', label: 'Featured First', triggerLabel: 'Featured' },
  { value: 'lowest_price', label: 'Lowest Price', triggerLabel: 'Price ↑' },
  { value: 'top_rated', label: 'Top Rated', triggerLabel: 'Rated ★' },
];

const TURF_SPORTS_PATTERN =
  /\b(turf|futsal|football|cricket|badminton|pickleball|tennis|court|arena|sports|stadium|ground|pitch)\b/i;

function normalizeInitialVertical(tab: BookingsHubTab): BookingsHubVertical {
  switch (tab) {
    case 'turfs_venues':
    case 'turfs':
    case 'venues':
      return 'turfs_venues';
    case 'stays':
      return 'stays';
    case 'bus_vehicles':
    case 'buses':
    case 'vehicles':
      return 'bus_vehicles';
    case 'tables':
      return 'tables';
    case 'events':
      return 'events';
    default:
      return 'all';
  }
}

function isHubSwitchActive(
  switches: HubModuleSwitchFlags | Record<string, unknown> | undefined | null,
  key: string
): boolean {
  if (!switches) return true;
  const raw = (switches as Record<string, unknown>)[key];
  if (raw === false) return false;
  if (
    raw &&
    typeof raw === 'object' &&
    (raw as { enabled?: unknown }).enabled === false
  ) {
    return false;
  }
  return true;
}

function isTurfOrSportsListing(
  listing: Listing,
  raw: Record<string, unknown>
): boolean {
  const rawVertical = String(raw.listing_vertical || '').trim().toLowerCase();
  if (rawVertical === 'sports') return true;
  const rawCategory = String(raw.category || listing.category || '')
    .trim()
    .toLowerCase();
  if (rawCategory === 'sports') return true;
  const tags = Array.isArray(raw.custom_tags)
    ? (raw.custom_tags as unknown[]).map((t) => String(t || '')).join(' ')
    : '';
  const hay = `${listing.title || ''} ${listing.subcategory || ''} ${raw.short_description || ''} ${tags}`;
  return TURF_SPORTS_PATTERN.test(hay);
}

function classifyVehicleSubType(
  slug: string,
  typeName: string,
  title: string,
  tags: string[],
  seats: number
): VehicleSubTypeFilter {
  const hay = `${slug} ${typeName} ${title} ${tags.join(' ')}`.toLowerCase();
  if (
    hay.includes('two_wheeler') ||
    hay.includes('scooter') ||
    hay.includes('bike') ||
    hay.includes('2-wheeler') ||
    hay.includes('activa')
  ) {
    return 'two_wheeler';
  }
  if (
    hay.includes('mini_van') ||
    hay.includes('pickup') ||
    hay.includes('cargo') ||
    hay.includes('shifting') ||
    hay.includes('van') ||
    hay.includes('bolero')
  ) {
    return 'mini_van';
  }
  if (
    hay.includes('sumo') ||
    hay.includes('cruiser') ||
    hay.includes('suv') ||
    hay.includes('force') ||
    seats >= 7
  ) {
    return 'cruiser_sumo';
  }
  return 'cab_sedan';
}

function computeVehiclePrice(row: Record<string, unknown>): {
  label: string;
  numeric: number;
} {
  const routes = Array.isArray(row.fixed_routes)
    ? (row.fixed_routes as Array<{
        fare_inr?: number;
        full_vehicle_fare_inr?: number;
      }>)
    : [];
  const bookingMode = String(row.booking_mode || 'full_vehicle');
  if (routes.length > 0) {
    const fares = routes
      .map((r) => Number(r.fare_inr || r.full_vehicle_fare_inr || 0))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (fares.length > 0) {
      const minFare = Math.min(...fares);
      return {
        label: `From ₹${minFare.toLocaleString('en-IN')}${bookingMode === 'per_seat' ? '/seat' : '/trip'}`,
        numeric: minFare,
      };
    }
  }
  const daily = Number(row.rate_daily_inr ?? 0);
  if (Number.isFinite(daily) && daily > 0) {
    return {
      label: `₹${Math.round(daily).toLocaleString('en-IN')}/day`,
      numeric: daily,
    };
  }
  const hourly = Number(row.rate_hourly_inr ?? 0);
  if (Number.isFinite(hourly) && hourly > 0) {
    return {
      label: `₹${Math.round(hourly).toLocaleString('en-IN')}/hr`,
      numeric: hourly,
    };
  }
  const perKm = Number(row.rate_per_km_inr ?? 0);
  if (Number.isFinite(perKm) && perKm > 0) {
    return {
      label: `₹${Math.round(perKm).toLocaleString('en-IN')}/km`,
      numeric: perKm,
    };
  }
  return { label: 'Quote on Request', numeric: 999999 };
}

function buildListingFromRow(raw: Record<string, unknown>): Listing {
  const lat = Number(raw.lat ?? 24.333);
  const lng = Number(raw.lng ?? 93.679);
  const summary =
    raw.vertical_summary && typeof raw.vertical_summary === 'object'
      ? (raw.vertical_summary as Listing['vertical_summary'])
      : null;

  return {
    id: String(raw.id || ''),
    hub_id: typeof raw.hub_id === 'string' ? raw.hub_id : null,
    category_id: typeof raw.category_id === 'string' ? raw.category_id : null,
    locality_id: typeof raw.locality_id === 'string' ? raw.locality_id : null,
    listing_vertical: (typeof raw.listing_vertical === 'string'
      ? raw.listing_vertical
      : 'general') as Listing['listing_vertical'],
    vertical_summary: summary,
    lifecycle_status: (typeof raw.lifecycle_status === 'string'
      ? raw.lifecycle_status
      : 'active') as Listing['lifecycle_status'],
    feature_config:
      raw.feature_config &&
      typeof raw.feature_config === 'object' &&
      !Array.isArray(raw.feature_config)
        ? (raw.feature_config as Record<string, boolean>)
        : null,
    official_asset_type:
      typeof raw.official_asset_type === 'string'
        ? raw.official_asset_type
        : null,
    booking_mode:
      typeof raw.booking_mode === 'string' ? raw.booking_mode : null,
    booking_enabled:
      typeof raw.booking_enabled === 'boolean' ? raw.booking_enabled : null,
    title: String(raw.title || 'Service'),
    category: (typeof raw.category === 'string'
      ? raw.category
      : 'business') as Listing['category'],
    subcategory: String(raw.subcategory || 'General'),
    status: 'published',
    locality: String(raw.locality || 'Central'),
    address: String(raw.address || raw.locality || ''),
    coordinates: {
      lat: Number.isFinite(lat) ? lat : 24.333,
      lng: Number.isFinite(lng) ? lng : 93.679,
    },
    shortDescription: String(raw.short_description || ''),
    description: String(raw.short_description || ''),
    verificationStatus: 'verified_demo',
    contactPhone: typeof raw.contact_phone === 'string' ? raw.contact_phone : '',
    contactEmail: '',
    ownerId: typeof raw.owner_id === 'string' ? raw.owner_id : '',
    ownerName: 'Partner',
    assignedStaffIds: [],
    coverImage: String(raw.thumbnail_url || raw.cover_image || ''),
    galleryImages: [],
    rating: Number(raw.rating ?? 0),
    reviewCount: Number(raw.review_count ?? 0),
    viewsCount: 0,
    mapImpressionsCount: 0,
    detailVisitsCount: 0,
    followsCount: 0,
    enquiriesCount: 0,
    directionClicksCount: 0,
    versionHistory: [],
    createdAt: String(raw.created_at || new Date().toISOString()),
    updatedAt: String(raw.created_at || new Date().toISOString()),
  };
}

function getKindIcon(kind: UnifiedScheduleItem['kind']) {
  switch (kind) {
    case 'turf':
      return <Trophy className="h-4 w-4" aria-hidden="true" />;
    case 'stay':
      return <BedDouble className="h-4 w-4" aria-hidden="true" />;
    case 'bus':
      return <Bus className="h-4 w-4" aria-hidden="true" />;
    case 'vehicle':
      return <Car className="h-4 w-4" aria-hidden="true" />;
    case 'table':
      return <UtensilsCrossed className="h-4 w-4" aria-hidden="true" />;
    case 'event':
      return <Ticket className="h-4 w-4" aria-hidden="true" />;
    default:
      return <CalendarDays className="h-4 w-4" aria-hidden="true" />;
  }
}

function ListCardThumb({
  src,
  alt,
  fallback,
}: {
  src?: string | null;
  alt: string;
  fallback: React.ReactNode;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const trimmed = src?.trim() || '';
  if (!trimmed || failedSrc === trimmed) {
    return (
      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
        {fallback}
      </div>
    );
  }
  return (
    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={trimmed}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailedSrc(trimmed)}
        className="h-full w-full object-cover"
      />
    </div>
  );
}

export function UnifiedBookingsHub({
  initialTab = 'all',
  initialView = 'hourly',
  initialQuery = '',
  initialType = 'all',
}: UnifiedBookingsHubProps) {
  const { activeHub, hubs, hubLocalities } = useAppConfig();
  const activeHubId = activeHub?.id || '';
  const activeHubName = activeHub?.name || 'Churachandpur';
  const moduleSwitches = activeHub?.module_switches as
    | Record<string, unknown>
    | undefined;

  const { user } = useAuth();
  const prefersReducedMotion = useReducedMotion();
  const { isSaved, toggleSave } = useSavedInterests();
  const liveBadges = useLiveNavBadges({ userId: user?.id || null });

  const todayYmd = useMemo(() => getTodayIstYmd(), []);
  const [nowIst, setNowIst] = useState(() => getCurrentIstNow());

  // Navigation & filter state
  const [activeVertical, setActiveVertical] = useState<BookingsHubVertical>(() =>
    normalizeInitialVertical(initialTab)
  );
  const [viewMode, setViewMode] = useState<BookingsViewMode>(initialView);
  const [selectedDate, setSelectedDate] = useState<string>(todayYmd);
  const [stayCheckOut, setStayCheckOut] = useState<string>(() =>
    addDaysToYmd(todayYmd, 1)
  );
  const [timeWindow, setTimeWindow] = useState<TimeWindowFilter>({
    band: 'all',
    startHour: 6,
    endHour: 23,
  });
  const [searchInput, setSearchInput] = useState<string>(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState<string>(initialQuery);
  const [localityFilter, setLocalityFilter] = useState<string>('all');
  const [sortMode, setSortMode] = useState<SortMode>('featured');
  const [transportFilter, setTransportFilter] = useState<
    'all' | 'bus' | VehicleSubTypeFilter
  >(() => {
    const clean = (initialType || '').toLowerCase();
    if (
      clean === 'cruiser_sumo' ||
      clean === 'cab_sedan' ||
      clean === 'mini_van' ||
      clean === 'two_wheeler'
    ) {
      return clean;
    }
    return 'all';
  });

  const [showMySchedule, setShowMySchedule] = useState<boolean>(
    initialTab === 'my_tickets'
  );
  const [myScheduleItems, setMyScheduleItems] = useState<MyScheduleStripItem[]>([]);
  const [isLoadingMySchedule, setIsLoadingMySchedule] = useState<boolean>(false);

  // Live datasets
  const [items, setItems] = useState<UnifiedScheduleItem[]>([]);
  const [occupancyByResource, setOccupancyByResource] = useState<
    Map<string, ResourceOccupancySlice[]>
  >(() => new Map());
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [bookingRequest, setBookingRequest] =
    useState<DirectBookingRequest | null>(null);

  // Keep live "Now" indicator accurate every minute
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowIst(getCurrentIstNow());
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Sync URL query params if initial props change
  useEffect(() => {
    setActiveVertical(normalizeInitialVertical(initialTab));
    if (initialTab === 'my_tickets') setShowMySchedule(true);
  }, [initialTab]);

  // 160ms search debounce
  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQuery(searchInput);
    }, 160);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const hubNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of hubs) {
      map.set(h.id, h.name);
    }
    return map;
  }, [hubs]);

  // Load user's active upcoming bookings for "My Schedule (N)" slide-down strip
  const loadMySchedule = useCallback(async () => {
    if (!user?.id || !isSupabaseConfigured()) {
      setMyScheduleItems([]);
      return;
    }
    setIsLoadingMySchedule(true);
    try {
      const [resBookingsRes, busTicketsRes, tableRes] = await Promise.allSettled([
        supabase
          .from('resource_bookings')
          .select(
            'id, booking_code, start_at, booking_status, listings(title), listing_booking_resources(name)'
          )
          .eq('customer_id', user.id)
          .in('booking_status', ['confirmed', 'checked_in', 'pending_payment'])
          .order('start_at', { ascending: true })
          .limit(6),
        supabase
          .from('bus_ticket_bookings')
          .select(
            'id, booking_code, status, seat_count, bus_schedules(travel_date, departure_time), bus_routes(route_name)'
          )
          .eq('user_id', user.id)
          .in('status', ['confirmed', 'boarded', 'pending_payment'])
          .order('created_at', { ascending: false })
          .limit(6),
        supabase
          .from('restaurant_table_reservations')
          .select(
            'id, reservation_code, party_size, reserved_for, status, listings(title)'
          )
          .eq('customer_id', user.id)
          .in('status', ['pending', 'confirmed', 'seated'])
          .order('reserved_for', { ascending: true })
          .limit(6),
      ]);

      const next: MyScheduleStripItem[] = [];

      if (
        resBookingsRes.status === 'fulfilled' &&
        Array.isArray(resBookingsRes.value.data)
      ) {
        for (const row of resBookingsRes.value.data as Array<
          Record<string, unknown>
        >) {
          const lObj = Array.isArray(row.listings)
            ? (row.listings[0] as Record<string, unknown> | undefined)
            : (row.listings as Record<string, unknown> | undefined);
          const rObj = Array.isArray(row.listing_booking_resources)
            ? (row.listing_booking_resources[0] as
                | Record<string, unknown>
                | undefined)
            : (row.listing_booking_resources as
                | Record<string, unknown>
                | undefined);
          next.push({
            id: `rb-${String(row.id)}`,
            kind: 'resource',
            title: String(lObj?.title || 'Venue / Stay Booking'),
            subtitle: String(rObj?.name || 'Reserved Slot'),
            whenLabel: formatIstDateTime(String(row.start_at || '')),
            status: String(row.booking_status || 'confirmed'),
            code: String(row.booking_code || '').slice(0, 12) || 'PASS',
            href: '/activity',
          });
        }
      }

      if (
        busTicketsRes.status === 'fulfilled' &&
        Array.isArray(busTicketsRes.value.data)
      ) {
        for (const row of busTicketsRes.value.data as Array<
          Record<string, unknown>
        >) {
          const sObj = Array.isArray(row.bus_schedules)
            ? (row.bus_schedules[0] as Record<string, unknown> | undefined)
            : (row.bus_schedules as Record<string, unknown> | undefined);
          const rtObj = Array.isArray(row.bus_routes)
            ? (row.bus_routes[0] as Record<string, unknown> | undefined)
            : (row.bus_routes as Record<string, unknown> | undefined);
          next.push({
            id: `bt-${String(row.id)}`,
            kind: 'bus',
            title: String(rtObj?.route_name || 'Inter-City Bus Ticket'),
            subtitle: `${Number(row.seat_count || 1)} seat(s)`,
            whenLabel: sObj?.travel_date
              ? `${String(sObj.travel_date)} · ${formatClockTime12h(String(sObj.departure_time || ''))}`
              : 'Upcoming Trip',
            status: String(row.status || 'confirmed'),
            code: String(row.booking_code || '').slice(0, 12) || 'BUS',
            href: '/activity',
          });
        }
      }

      if (tableRes.status === 'fulfilled' && Array.isArray(tableRes.value.data)) {
        for (const row of tableRes.value.data as Array<Record<string, unknown>>) {
          const lObj = Array.isArray(row.listings)
            ? (row.listings[0] as Record<string, unknown> | undefined)
            : (row.listings as Record<string, unknown> | undefined);
          next.push({
            id: `tr-${String(row.id)}`,
            kind: 'table',
            title: String(lObj?.title || 'Table Reservation'),
            subtitle: `Party of ${Number(row.party_size || 2)}`,
            whenLabel: formatIstDateTime(String(row.reserved_for || '')),
            status: String(row.status || 'confirmed'),
            code: String(row.reservation_code || '').slice(0, 12) || 'TABLE',
            href: '/activity',
          });
        }
      }

      setMyScheduleItems(next);
    } catch {
      // Non-blocking
    } finally {
      setIsLoadingMySchedule(false);
    }
  }, [user?.id]);

  // Main batched Bookings Hub data loader (preserves get_active_booking_entitlements_batch!)
  const loadBookingsData = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);

    if (!isSupabaseConfigured()) {
      setItems([]);
      setOccupancyByResource(new Map());
      setIsLoading(false);
      return;
    }

    try {
      const hasHubFilter = Boolean(
        activeHubId && !activeHubId.startsWith('fallback-')
      );

      let vehiclesQ = supabase
        .from('vehicle_listings')
        .select('*, vehicle_types(slug, name)')
        .eq('is_active', true)
        .order('is_verified', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(60);

      let bookableListingsQ = supabase
        .from('listings')
        .select(
          'id, hub_id, category_id, root_key, locality_id, listing_vertical, vertical_summary, lifecycle_status, paid_until, feature_config, official_asset_type, booking_mode, booking_enabled, title, category, subcategory, custom_tags, locality, address, short_description, contact_phone, price, lat, lng, cover_image, logo_url, rating, review_count, owner_id, status, created_at'
        )
        .eq('status', 'published')
        .eq('lifecycle_status', 'active')
        .or(
          'listing_vertical.in.(booking_venue,hotel_stay,restaurant_food,real_estate,sports),root_key.eq.booking_venue,category.eq.sports,subcategory.ilike.%turf%,subcategory.ilike.%futsal%,subcategory.ilike.%football%,subcategory.ilike.%badminton%,subcategory.ilike.%sports%,title.ilike.%turf%,title.ilike.%futsal%,title.ilike.%arena%'
        )
        .order('rating', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(100);

      let busSchedulesQ = supabase
        .from('bus_schedules')
        .select(
          `
          *,
          bus_routes!inner (
            *,
            listings ( id, title, locality, is_verified, phone )
          )
        `
        )
        .in('status', ['scheduled', 'boarding'])
        .gte('travel_date', todayYmd)
        .order('travel_date', { ascending: true })
        .order('departure_time', { ascending: true })
        .limit(80);

      let eventsQ = supabase
        .from('bulletins')
        .select(
          'id, title, excerpt, category, image_urls, expires_at, paid_until, created_at, is_global, target_hub_ids, linked_listing_id'
        )
        .eq('category', 'event')
        .in('status', ['published', 'active'])
        .order('created_at', { ascending: false })
        .limit(30);

      if (hasHubFilter) {
        vehiclesQ = vehiclesQ.or(
          `origin_hub_id.eq.${activeHubId},destination_hub_ids.cs.{${activeHubId}}`
        );
        bookableListingsQ = bookableListingsQ.eq('hub_id', activeHubId);
        eventsQ = eventsQ.or(
          `is_global.eq.true,target_hub_ids.cs.{${activeHubId}}`
        );
      }

      const [vehRes, listRes, busRes, evtRes] = await Promise.allSettled([
        isHubSwitchActive(moduleSwitches, 'scheduled_vehicles')
          ? vehiclesQ
          : Promise.resolve({ data: [], error: null }),
        bookableListingsQ,
        isHubSwitchActive(moduleSwitches, 'scheduled_vehicles')
          ? busSchedulesQ
          : Promise.resolve({ data: [], error: null }),
        eventsQ,
      ]);

      const nowMs = Date.now();
      const nextItems: UnifiedScheduleItem[] = [];
      const nextOccupancy = new Map<string, ResourceOccupancySlice[]>();

      // 1. Inter-City Bus Schedules (with ONE batched get_bus_schedules_seat_counts call)
      if (
        busRes.status === 'fulfilled' &&
        !busRes.value.error &&
        Array.isArray(busRes.value.data) &&
        busRes.value.data.length > 0
      ) {
        const rawSchedules = busRes.value.data as Array<Record<string, unknown>>;
        const schedIds = rawSchedules
          .map((s) => String(s.id || ''))
          .filter(Boolean);
        const countMap = new Map<
          string,
          { booked: number; blocked: number; available: number }
        >();

        if (schedIds.length > 0) {
          const { data: countsData } = await supabase.rpc(
            'get_bus_schedules_seat_counts',
            { p_schedule_ids: schedIds }
          );
          if (Array.isArray(countsData)) {
            for (const c of countsData as Array<{
              schedule_id: string;
              booked_count: number;
              blocked_count: number;
              available_count: number;
            }>) {
              countMap.set(c.schedule_id, {
                booked: Number(c.booked_count || 0),
                blocked: Number(c.blocked_count || 0),
                available: Number(c.available_count || 0),
              });
            }
          }
        }

        // Group hydrated BusScheduleRecord by route_id
        const groupedByRoute = new Map<
          string,
          { route: BusRouteRecord; schedules: BusScheduleRecord[] }
        >();

        for (const row of rawSchedules) {
          const rawRoute = (
            Array.isArray(row.bus_routes) ? row.bus_routes[0] : row.bus_routes
          ) as Record<string, unknown> | undefined;
          if (!rawRoute) continue;
          const rawListing = (
            Array.isArray(rawRoute.listings)
              ? rawRoute.listings[0]
              : rawRoute.listings
          ) as Record<string, unknown> | undefined;

          const baseFare = Number(rawRoute.base_fare_inr ?? 0);
          const routeRec: BusRouteRecord = {
            id: String(rawRoute.id || ''),
            listing_id: String(rawRoute.listing_id || ''),
            hub_id: typeof rawRoute.hub_id === 'string' ? rawRoute.hub_id : null,
            route_name: String(rawRoute.route_name || 'Inter-City Coach'),
            origin_city: String(rawRoute.origin_city || activeHubName),
            destination_city: String(rawRoute.destination_city || 'Imphal'),
            boarding_points: normalizeBusRoutePoints(rawRoute.boarding_points),
            dropping_points: normalizeBusRoutePoints(rawRoute.dropping_points),
            vehicle_category: (String(
              rawRoute.vehicle_category || 'ac_bus'
            ) as BusRouteRecord['vehicle_category']),
            seat_layout: (String(
              rawRoute.seat_layout || '2x2_32'
            ) as BusRouteRecord['seat_layout']),
            seat_pricing_mode: (String(
              rawRoute.seat_pricing_mode || 'per_seat'
            ) as SeatPricingMode),
            seat_matrix_rows: Number(rawRoute.seat_matrix_rows || 0) || undefined,
            seat_matrix_cols: Number(rawRoute.seat_matrix_cols || 0) || undefined,
            seat_matrix_json: normalizeSeatMatrix(
              rawRoute.seat_matrix_json,
              baseFare
            ),
            total_seats: Number(rawRoute.total_seats || 32),
            base_fare_inr: baseFare,
            estimated_duration_mins:
              typeof rawRoute.estimated_duration_mins === 'number'
                ? rawRoute.estimated_duration_mins
                : null,
            amenities: Array.isArray(rawRoute.amenities)
              ? (rawRoute.amenities as string[])
              : [],
            is_active: rawRoute.is_active !== false,
            listing_title:
              typeof rawListing?.title === 'string'
                ? rawListing.title
                : String(rawRoute.route_name || ''),
            listing_locality:
              typeof rawListing?.locality === 'string'
                ? rawListing.locality
                : activeHubName,
            listing_verified: Boolean(rawListing?.is_verified),
            listing_phone:
              typeof rawListing?.phone === 'string' ? rawListing.phone : null,
          };

          const schedId = String(row.id || '');
          const counts = countMap.get(schedId);
          const totalSeats = Number(row.total_seats ?? routeRec.total_seats ?? 32);
          const schedFare = Number(row.fare_inr ?? baseFare ?? 0);
          const availSeats =
            counts !== undefined
              ? counts.available
              : Math.max(0, totalSeats - Number(row.booked_seats_count || 0));

          const schedRec: BusScheduleRecord = {
            id: schedId,
            route_id: routeRec.id,
            listing_id: routeRec.listing_id,
            hub_id: routeRec.hub_id,
            travel_date: String(row.travel_date || todayYmd),
            departure_time: String(row.departure_time || '06:00:00'),
            arrival_time:
              typeof row.arrival_time === 'string' ? row.arrival_time : null,
            vehicle_reg_no:
              typeof row.vehicle_reg_no === 'string' ? row.vehicle_reg_no : null,
            driver_name:
              typeof row.driver_name === 'string' ? row.driver_name : null,
            driver_phone:
              typeof row.driver_phone === 'string' ? row.driver_phone : null,
            fare_inr: schedFare,
            total_seats: totalSeats,
            seat_pricing_mode: String(
              row.seat_pricing_mode || routeRec.seat_pricing_mode || 'per_seat'
            ) as SeatPricingMode,
            seat_matrix_snapshot: normalizeSeatMatrix(
              row.seat_matrix_snapshot ?? rawRoute.seat_matrix_json,
              schedFare
            ),
            blocked_seats: Array.isArray(row.blocked_seats)
              ? (row.blocked_seats as string[]).map(String)
              : [],
            status: String(
              row.status || 'scheduled'
            ) as BusScheduleRecord['status'],
            notes: typeof row.notes === 'string' ? row.notes : null,
            available_seats_count: availSeats,
            booked_seats_count: counts?.booked ?? 0,
            route: routeRec,
          };

          const bucket = groupedByRoute.get(routeRec.id);
          if (bucket) {
            bucket.schedules.push(schedRec);
          } else {
            groupedByRoute.set(routeRec.id, {
              route: routeRec,
              schedules: [schedRec],
            });
          }
        }

        for (const { route, schedules } of groupedByRoute.values()) {
          const first = schedules[0];
          const minFare = Math.min(
            ...schedules
              .map((s) => Number(s.fare_inr || route.base_fare_inr || 0))
              .filter((n) => n > 0),
            route.base_fare_inr || 999999
          );
          const { title, isSample } = splitSamplePrefix(
            route.route_name || `${route.origin_city} → ${route.destination_city}`
          );
          nextItems.push({
            id: `bus-${route.id}`,
            entityId: route.listing_id || route.id,
            kind: 'bus',
            verticalGroup: 'bus_vehicles',
            title,
            isSample,
            categoryPill: 'Inter-City Bus',
            locality: route.listing_locality || route.origin_city,
            routeLine: `${route.origin_city} → ${route.destination_city}`,
            priceLabel:
              minFare < 999999 && minFare > 0
                ? `₹${Math.round(minFare).toLocaleString('en-IN')}/seat`
                : 'Seat Booking',
            numericPrice: minFare > 0 ? minFare : 999999,
            scheduleLine: `${schedules.length} departure${schedules.length === 1 ? '' : 's'} · Next ${formatClockTime12h(first.departure_time)}`,
            rating: 4.8,
            reviewCount: 0,
            verified: Boolean(route.listing_verified),
            thumbnailUrl: null,
            phone: route.listing_phone || null,
            hubId: route.hub_id,
            entitled: true,
            hasResources: true,
            resources: [],
            busSchedule: first,
            busSchedules: schedules,
            primaryCtaLabel: 'Select Seat →',
            primaryHref: route.listing_id
              ? `/listing/${encodeURIComponent(route.listing_id)}?book=1`
              : '/bookings?tab=bus_vehicles',
            mapFocusHref: route.listing_id
              ? `/explore?focusListing=${encodeURIComponent(route.listing_id)}`
              : null,
            pickNDropHref: route.listing_id
              ? `/explore?mode=pick_n_drop&dropoffListingId=${encodeURIComponent(route.listing_id)}`
              : null,
            shareUrl: '/bookings?tab=bus_vehicles',
            sortRank: 8,
          });
        }
      }

      // 2. Scheduled Vehicles
      if (
        vehRes.status === 'fulfilled' &&
        !vehRes.value.error &&
        Array.isArray(vehRes.value.data)
      ) {
        for (const raw of vehRes.value.data as Array<Record<string, unknown>>) {
          const id = String(raw.id || '');
          if (!id) continue;
          if (typeof raw.paid_until === 'string' && raw.paid_until) {
            const paidUntilMs = Date.parse(raw.paid_until);
            if (!Number.isNaN(paidUntilMs) && paidUntilMs <= nowMs) continue;
          }
          const vtJoin = Array.isArray(raw.vehicle_types)
            ? (raw.vehicle_types[0] as Record<string, unknown> | undefined)
            : (raw.vehicle_types as Record<string, unknown> | undefined);
          const slug = String(vtJoin?.slug || '');
          const typeName = String(vtJoin?.name || 'Vehicle');
          const { title, isSample } = splitSamplePrefix(
            String(raw.title || 'Scheduled Ride')
          );
          const standLoc = String(raw.stand_locality || activeHubName).trim();
          const standBase =
            standLoc.replace(/\s*stand$/i, '').trim() || standLoc;
          const destIds = Array.isArray(raw.destination_hub_ids)
            ? (raw.destination_hub_ids as string[])
            : [];
          const originName =
            (typeof raw.origin_hub_id === 'string' &&
              hubNameById.get(raw.origin_hub_id)) ||
            activeHubName;
          const destNames = destIds
            .map((did) => hubNameById.get(did))
            .filter((n): n is string => Boolean(n && n !== originName));
          const routeLine =
            destNames.length > 0
              ? `${originName} ↔ ${destNames.join(' / ')}`
              : `${standBase} Stand`;
          const price = computeVehiclePrice(raw);
          const seats = Number(raw.total_seats ?? 4);
          const bookingMode = String(raw.booking_mode || 'full_vehicle');
          const fixedRoutes = Array.isArray(raw.fixed_routes)
            ? (raw.fixed_routes as Array<{ departure_time?: string }>)
            : [];
          const firstDep =
            typeof fixedRoutes[0]?.departure_time === 'string' &&
            fixedRoutes[0].departure_time.trim()
              ? `Departs ${fixedRoutes[0].departure_time.trim()}`
              : bookingMode === 'per_seat'
                ? `${seats} seats · Daily schedule`
                : `${seats} seats · Full vehicle charter`;

          const lat = Number(raw.lat ?? NaN);
          const lng = Number(raw.lng ?? NaN);
          const hasCoords =
            Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);

          nextItems.push({
            id: `veh-${id}`,
            entityId: id,
            kind: 'vehicle',
            verticalGroup: 'bus_vehicles',
            title,
            isSample,
            categoryPill: typeName,
            locality: standLoc,
            routeLine,
            priceLabel: price.label,
            numericPrice: price.numeric,
            scheduleLine: firstDep,
            rating: Number(raw.is_verified ? 4.8 : 4.5),
            reviewCount: 0,
            verified: Boolean(raw.is_verified),
            thumbnailUrl:
              typeof raw.thumbnail_url === 'string'
                ? resolveRemoteMediaUrl(raw.thumbnail_url)
                : null,
            phone:
              typeof raw.contact_phone === 'string' ? raw.contact_phone : null,
            hubId:
              typeof raw.origin_hub_id === 'string'
                ? raw.origin_hub_id
                : activeHubId || null,
            entitled: true,
            hasResources: true,
            resources: [],
            vehicleRaw: raw,
            vehicleSubType: classifyVehicleSubType(
              slug,
              typeName,
              title,
              Array.isArray(raw.custom_tags)
                ? (raw.custom_tags as string[])
                : [],
              seats
            ),
            primaryCtaLabel:
              bookingMode === 'per_seat' ? 'Book Seat →' : 'Book Vehicle →',
            primaryHref: `/vehicles/${encodeURIComponent(id)}`,
            mapFocusHref: hasCoords
              ? `/explore?focusLat=${encodeURIComponent(String(lat))}&focusLng=${encodeURIComponent(String(lng))}`
              : null,
            pickNDropHref: hasCoords
              ? `/explore?mode=pick_n_drop&dropoffLat=${encodeURIComponent(String(lat))}&dropoffLng=${encodeURIComponent(String(lng))}&dropoffLabel=${encodeURIComponent(title)}`
              : null,
            shareUrl: `/vehicles/${encodeURIComponent(id)}`,
            sortRank: raw.is_verified ? 10 : 20,
          });
        }
      }

      // 3. Bookable Listings (Turfs, Venues, Stays, Restaurant Tables, Property Visits)
      if (
        listRes.status === 'fulfilled' &&
        !listRes.value.error &&
        Array.isArray(listRes.value.data)
      ) {
        const rawRows = (
          listRes.value.data as Array<Record<string, unknown>>
        ).filter((row) => {
          if (typeof row.paid_until === 'string' && row.paid_until) {
            const paidUntilMs = Date.parse(row.paid_until);
            if (!Number.isNaN(paidUntilMs) && paidUntilMs <= nowMs) return false;
          }
          return true;
        });
        const mappedListings = rawRows.map((row) => ({
          raw: row,
          listing: buildListingFromRow(row),
        }));

        const bookingCandidates = mappedListings.filter(
          ({ listing, raw }) =>
            listing.listing_vertical === 'booking_venue' ||
            listing.listing_vertical === 'hotel_stay' ||
            isTurfOrSportsListing(listing, raw)
        );

        const resourcesByListing = new Map<string, ListingResourceSummary[]>();
        const minRatesMap = new Map<string, { rate: number; unit: string }>();
        const bookingEntitledSet = new Set<string>();

        if (bookingCandidates.length > 0) {
          const candidateIds = bookingCandidates.map((c) => c.listing.id);
          // Preserved batched RPC: NEVER per-listing fan-out!
          const [resRows, entRes] = await Promise.all([
            supabase
              .from('listing_booking_resources')
              .select(
                'id, listing_id, name, booking_unit, base_rate_inr, peak_rate_inr, peak_start_hour, peak_end_hour, open_hour, close_hour, total_units, advance_percent, weekly_off_days, blackout_dates, is_active'
              )
              .in('listing_id', candidateIds)
              .eq('is_active', true),
            supabase.rpc('get_active_booking_entitlements_batch', {
              p_listing_ids: candidateIds,
            }),
          ]);

          const allResourceIds: string[] = [];

          if (Array.isArray(resRows.data)) {
            for (const rr of resRows.data as Array<Record<string, unknown>>) {
              const id = String(rr.id || '');
              const lid = String(rr.listing_id || '');
              if (!id || !lid) continue;
              allResourceIds.push(id);

              const parsed: ListingResourceSummary = {
                id,
                listing_id: lid,
                name: String(rr.name || 'Slot'),
                booking_unit: String(rr.booking_unit || 'hourly'),
                base_rate_inr: Number(rr.base_rate_inr ?? 0),
                peak_rate_inr:
                  rr.peak_rate_inr !== null && rr.peak_rate_inr !== undefined
                    ? Number(rr.peak_rate_inr)
                    : null,
                peak_start_hour:
                  rr.peak_start_hour !== null &&
                  rr.peak_start_hour !== undefined
                    ? Number(rr.peak_start_hour)
                    : null,
                peak_end_hour:
                  rr.peak_end_hour !== null && rr.peak_end_hour !== undefined
                    ? Number(rr.peak_end_hour)
                    : null,
                open_hour: Number.isFinite(Number(rr.open_hour))
                  ? Number(rr.open_hour)
                  : 6,
                close_hour: Number.isFinite(Number(rr.close_hour))
                  ? Number(rr.close_hour)
                  : 22,
                total_units: Math.max(1, Number(rr.total_units ?? 1)),
                advance_percent: Number(rr.advance_percent ?? 20),
                weekly_off_days: Array.isArray(rr.weekly_off_days)
                  ? (rr.weekly_off_days as number[]).map(Number)
                  : [],
                blackout_dates: Array.isArray(rr.blackout_dates)
                  ? (rr.blackout_dates as string[]).map(String)
                  : [],
                is_active: rr.is_active !== false,
              };

              const listArr = resourcesByListing.get(lid) || [];
              listArr.push(parsed);
              resourcesByListing.set(lid, listArr);

              if (parsed.base_rate_inr > 0) {
                const prev = minRatesMap.get(lid);
                if (!prev || parsed.base_rate_inr < prev.rate) {
                  minRatesMap.set(lid, {
                    rate: parsed.base_rate_inr,
                    unit: parsed.booking_unit,
                  });
                }
              }
            }
          }

          // One batched occupancy window query (today-1d .. today+35d) for timeline, week & month calendars
          if (allResourceIds.length > 0) {
            const occStartIso = `${addDaysToYmd(todayYmd, -1)}T00:00:00+05:30`;
            const occEndIso = `${addDaysToYmd(todayYmd, 35)}T23:59:59+05:30`;
            const { data: occRows } = await supabase
              .from('resource_bookings')
              .select('resource_id, start_at, end_at, units_booked, booking_status')
              .in('resource_id', allResourceIds)
              .in('booking_status', [
                'confirmed',
                'checked_in',
                'blocked',
                'pending_payment',
              ])
              .gte('end_at', occStartIso)
              .lte('start_at', occEndIso)
              .limit(600);

            if (Array.isArray(occRows)) {
              for (const oc of occRows as Array<Record<string, unknown>>) {
                const rid = String(oc.resource_id || '');
                if (!rid) continue;
                const slice: ResourceOccupancySlice = {
                  resource_id: rid,
                  start_at: String(oc.start_at || ''),
                  end_at: String(oc.end_at || ''),
                  units_booked: Math.max(1, Number(oc.units_booked || 1)),
                  booking_status: String(oc.booking_status || 'confirmed'),
                };
                const arr = nextOccupancy.get(rid) || [];
                arr.push(slice);
                nextOccupancy.set(rid, arr);
              }
            }
          }

          const entitledIds = new Set(
            (
              (entRes.data || []) as Array<{
                listing_id: string;
                entitled: boolean;
              }>
            )
              .filter((row) => row.entitled === true)
              .map((row) => row.listing_id)
          );

          for (const { listing } of bookingCandidates) {
            const summary = (listing.vertical_summary || {}) as Record<
              string,
              unknown
            >;
            if (
              entitledIds.has(listing.id) ||
              summary.has_active_entitlement === true ||
              summary.booking_slots === true ||
              summary.hotel_multi_room === true ||
              summary.is_booking_enabled === true
            ) {
              bookingEntitledSet.add(listing.id);
            }
          }
        }

        const restaurantCandidates = mappedListings.filter(
          ({ listing }) => listing.listing_vertical === 'restaurant_food'
        );
        const restaurantTableEnabled = new Set<string>();
        if (restaurantCandidates.length > 0) {
          const restIds = restaurantCandidates.map((r) => r.listing.id);
          const { data: restProfiles } = await supabase
            .from('listing_restaurant_profiles')
            .select('listing_id, allow_table_booking')
            .in('listing_id', restIds)
            .eq('allow_table_booking', true);
          if (Array.isArray(restProfiles)) {
            for (const rp of restProfiles as Array<Record<string, unknown>>) {
              if (rp.listing_id) {
                restaurantTableEnabled.add(String(rp.listing_id));
              }
            }
          }
        }

        const hubFlagInput = (moduleSwitches ||
          null) as HubModuleSwitchFlags | null;

        for (const { listing, raw } of mappedListings) {
          const { title, isSample } = splitSamplePrefix(listing.title);
          const summary = (listing.vertical_summary || {}) as Record<
            string,
            unknown
          >;
          const caps = resolveListingLiveCapabilities(
            listing,
            null,
            hubFlagInput
          );
          const img = listing.coverImage
            ? resolveRemoteMediaUrl(listing.coverImage) || null
            : null;
          const vert = listing.listing_vertical;
          const isTurf = isTurfOrSportsListing(listing, raw);
          const resources = resourcesByListing.get(listing.id) || [];
          const hasVirtualTour = Boolean(
            summary.has_virtual_tour ||
              summary.virtual_tour_enabled ||
              summary.panorama_count
          );
          const virtualTourHref = hasVirtualTour
            ? `/listing/${encodeURIComponent(listing.id)}#tour`
            : null;

          if (
            (isTurf || vert === 'booking_venue') &&
            isHubSwitchActive(moduleSwitches, 'booking_venues')
          ) {
            if (summary.is_accepting_bookings === false) continue;
            const hasResources =
              resources.length > 0 ||
              Number(summary.active_resources_count ?? 0) > 0;
            const entitled =
              bookingEntitledSet.has(listing.id) || caps.canBookVenueOrStay;
            const liveSlotReady = hasResources && entitled;
            const rateMeta = minRatesMap.get(listing.id);
            const fallbackRate = Number(
              summary.starting_rate_inr ?? raw.price ?? 0
            );
            const rate =
              rateMeta?.rate ?? (fallbackRate > 0 ? fallbackRate : 0);
            const unitLabel = rateMeta?.unit === 'full_day' ? '/day' : '/hr';

            nextItems.push({
              id: `${isTurf ? 'turf' : 'ven'}-${listing.id}`,
              entityId: listing.id,
              kind: isTurf ? 'turf' : 'venue',
              verticalGroup: 'turfs_venues',
              title,
              isSample,
              categoryPill:
                listing.subcategory ||
                (isTurf ? 'Turf & Sports' : 'Hall & Venue'),
              locality: listing.locality,
              routeLine: listing.address || listing.locality,
              priceLabel:
                rate > 0
                  ? `From ₹${Math.round(rate).toLocaleString('en-IN')}${unitLabel}`
                  : 'Hourly / Slot Booking',
              numericPrice: rate > 0 ? rate : 999999,
              scheduleLine: liveSlotReady
                ? 'Live hourly slot calendar'
                : 'Direct call & slot enquiry',
              rating: listing.rating || 4.6,
              reviewCount: listing.reviewCount || 0,
              verified: Boolean(liveSlotReady || summary.is_verified),
              thumbnailUrl: img,
              phone: listing.contactPhone || null,
              hubId: listing.hub_id || null,
              entitled: liveSlotReady,
              hasResources,
              resources,
              hasVirtualTour,
              virtualTourHref,
              primaryCtaLabel: liveSlotReady
                ? 'Book Slot →'
                : 'Call / Enquire →',
              primaryHref: liveSlotReady
                ? `/listing/${encodeURIComponent(listing.id)}?book=1`
                : `/listing/${encodeURIComponent(listing.id)}#enquire`,
              mapFocusHref: `/explore?focusListing=${encodeURIComponent(listing.id)}`,
              pickNDropHref: `/explore?mode=pick_n_drop&dropoffListingId=${encodeURIComponent(listing.id)}`,
              shareUrl: liveSlotReady
                ? `/listing/${encodeURIComponent(listing.id)}?book=1`
                : `/listing/${encodeURIComponent(listing.id)}`,
              sortRank: isTurf ? 11 : 12,
            });
          } else if (
            vert === 'hotel_stay' &&
            isHubSwitchActive(moduleSwitches, 'hotel_stays')
          ) {
            const hasRooms =
              resources.length > 0 ||
              Number(
                summary.active_resources_count ?? summary.room_count ?? 0
              ) > 0;
            const entitled =
              bookingEntitledSet.has(listing.id) || caps.canBookVenueOrStay;
            if (
              !entitled ||
              !hasRooms ||
              summary.is_accepting_bookings === false
            ) {
              continue;
            }
            const rateMeta = minRatesMap.get(listing.id);
            const fallbackRate = Number(summary.starting_rate_inr ?? 0);
            const rate =
              rateMeta?.rate ?? (fallbackRate > 0 ? fallbackRate : 0);

            nextItems.push({
              id: `stay-${listing.id}`,
              entityId: listing.id,
              kind: 'stay',
              verticalGroup: 'stays',
              title,
              isSample,
              categoryPill: listing.subcategory || 'Hotel & Stay',
              locality: listing.locality,
              routeLine: listing.address || listing.locality,
              priceLabel:
                rate > 0
                  ? `From ₹${Math.round(rate).toLocaleString('en-IN')}/night`
                  : 'Check room rates',
              numericPrice: rate > 0 ? rate : 999999,
              scheduleLine: 'Instant nightly check-in calendar',
              rating: listing.rating || 4.6,
              reviewCount: listing.reviewCount || 0,
              verified: true,
              thumbnailUrl: img,
              phone: listing.contactPhone || null,
              hubId: listing.hub_id || null,
              entitled: true,
              hasResources: true,
              resources,
              hasVirtualTour,
              virtualTourHref,
              primaryCtaLabel: 'Book Room →',
              primaryHref: `/listing/${encodeURIComponent(listing.id)}?book=1`,
              mapFocusHref: `/explore?focusListing=${encodeURIComponent(listing.id)}`,
              pickNDropHref: `/explore?mode=pick_n_drop&dropoffListingId=${encodeURIComponent(listing.id)}`,
              shareUrl: `/listing/${encodeURIComponent(listing.id)}?book=1`,
              sortRank: 14,
            });
          } else if (
            vert === 'restaurant_food' &&
            isHubSwitchActive(moduleSwitches, 'food_orders')
          ) {
            const canTable =
              caps.canReserveTable ||
              (restaurantTableEnabled.has(listing.id) &&
                Boolean(
                  summary.has_active_entitlement === true ||
                    summary.restaurant_table_booking === true
                ));
            if (!canTable) continue;

            nextItems.push({
              id: `tbl-${listing.id}`,
              entityId: listing.id,
              kind: 'table',
              verticalGroup: 'tables',
              title,
              isSample,
              categoryPill: 'Table Reservation',
              locality: listing.locality,
              routeLine: listing.address || listing.locality,
              priceLabel: 'Free Table Hold',
              numericPrice: 0,
              scheduleLine: 'Lunch 11a–3p · Dinner 6p–10p',
              rating: listing.rating || 4.5,
              reviewCount: listing.reviewCount || 0,
              verified: true,
              thumbnailUrl: img,
              phone: listing.contactPhone || null,
              hubId: listing.hub_id || null,
              entitled: true,
              hasResources: true,
              resources: [],
              hasVirtualTour,
              virtualTourHref,
              primaryCtaLabel: 'Reserve Table →',
              primaryHref: `/listing/${encodeURIComponent(listing.id)}`,
              mapFocusHref: `/explore?focusListing=${encodeURIComponent(listing.id)}`,
              pickNDropHref: `/explore?mode=pick_n_drop&dropoffListingId=${encodeURIComponent(listing.id)}`,
              shareUrl: `/listing/${encodeURIComponent(listing.id)}`,
              sortRank: 16,
            });
          } else if (
            vert === 'real_estate' &&
            isHubSwitchActive(moduleSwitches, 'real_estate')
          ) {
            const acceptsVisits = summary.accepts_site_visits !== false;
            if (!acceptsVisits) continue;
            const rawPrice = Number(summary.price_inr ?? 0);
            nextItems.push({
              id: `vis-${listing.id}`,
              entityId: listing.id,
              kind: 'visit',
              verticalGroup: 'tables',
              title,
              isSample,
              categoryPill: 'Property Visit',
              locality: listing.locality,
              routeLine: listing.address || listing.locality,
              priceLabel:
                rawPrice > 0
                  ? `₹${Math.round(rawPrice).toLocaleString('en-IN')}`
                  : 'Verified Property',
              numericPrice: rawPrice > 0 ? rawPrice : 999999,
              scheduleLine: 'Guided site viewing slot',
              rating: listing.rating || 4.5,
              reviewCount: listing.reviewCount || 0,
              verified: Boolean(summary.patta_verified || summary.site_verified),
              thumbnailUrl: img,
              phone: listing.contactPhone || null,
              hubId: listing.hub_id || null,
              entitled: false,
              hasResources: false,
              resources: [],
              hasVirtualTour,
              virtualTourHref,
              primaryCtaLabel: 'Schedule Visit →',
              primaryHref: `/listing/${encodeURIComponent(listing.id)}`,
              mapFocusHref: `/explore?focusListing=${encodeURIComponent(listing.id)}`,
              pickNDropHref: `/explore?mode=pick_n_drop&dropoffListingId=${encodeURIComponent(listing.id)}`,
              shareUrl: `/listing/${encodeURIComponent(listing.id)}`,
              sortRank: 24,
            });
          }
        }
      }

      // 4. Upcoming Events
      if (
        evtRes.status === 'fulfilled' &&
        !evtRes.value.error &&
        Array.isArray(evtRes.value.data)
      ) {
        for (const raw of evtRes.value.data as Array<Record<string, unknown>>) {
          const id = String(raw.id || '');
          if (!id) continue;
          const expiresRaw =
            typeof raw.expires_at === 'string' ? raw.expires_at : null;
          const expiresMs = expiresRaw ? Date.parse(expiresRaw) : NaN;
          if (Number.isFinite(expiresMs) && expiresMs < nowMs) continue;

          const { title, isSample } = splitSamplePrefix(
            String(raw.title || 'Community Event')
          );
          const imgs = Array.isArray(raw.image_urls)
            ? (raw.image_urls as string[]).filter(Boolean)
            : [];
          const eventDateMs = Number.isFinite(expiresMs)
            ? expiresMs
            : Date.parse(String(raw.created_at || '')) || nowMs;
          const istDate = new Date(eventDateMs + 330 * 60 * 1000);
          const eventDateYmd = `${istDate.getUTCFullYear()}-${String(
            istDate.getUTCMonth() + 1
          ).padStart(2, '0')}-${String(istDate.getUTCDate()).padStart(2, '0')}`;
          const formattedDate = new Date(eventDateMs).toLocaleDateString(
            'en-IN',
            {
              day: 'numeric',
              month: 'short',
              timeZone: 'Asia/Kolkata',
            }
          );
          const linkedListing =
            typeof raw.linked_listing_id === 'string'
              ? raw.linked_listing_id
              : null;

          nextItems.push({
            id: `evt-${id}`,
            entityId: id,
            kind: 'event',
            verticalGroup: 'events',
            title,
            isSample,
            categoryPill: 'Event & RSVP',
            locality: activeHubName,
            routeLine: String(raw.excerpt || `Hosted in ${activeHubName}`),
            priceLabel: 'Open Entry / RSVP',
            numericPrice: 0,
            scheduleLine: `Scheduled · ${formattedDate}`,
            rating: 4.8,
            reviewCount: 0,
            verified: true,
            thumbnailUrl: imgs[0] ? resolveRemoteMediaUrl(imgs[0]) : null,
            phone: null,
            hubId: activeHubId || null,
            entitled: true,
            hasResources: true,
            resources: [],
            eventDateYmd,
            eventHour: 17,
            primaryCtaLabel: 'RSVP Pass →',
            primaryHref: '/bulletin',
            mapFocusHref: linkedListing
              ? `/explore?focusListing=${encodeURIComponent(linkedListing)}`
              : null,
            pickNDropHref: linkedListing
              ? `/explore?mode=pick_n_drop&dropoffListingId=${encodeURIComponent(linkedListing)}`
              : null,
            shareUrl: '/bulletin',
            dateTimestamp: eventDateMs,
            sortRank: 15,
          });
        }
      }

      setItems(nextItems);
      setOccupancyByResource(nextOccupancy);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Could not load scheduled bookings.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [activeHubId, activeHubName, hubNameById, moduleSwitches, todayYmd]);

  useEffect(() => {
    void loadBookingsData();
  }, [loadBookingsData]);

  useEffect(() => {
    void loadMySchedule();
  }, [loadMySchedule]);

  // Vertical counts for pills
  const verticalCounts = useMemo(() => {
    const counts: Record<BookingsHubVertical, number> = {
      all: items.length,
      turfs_venues: 0,
      stays: 0,
      bus_vehicles: 0,
      tables: 0,
      events: 0,
    };
    for (const item of items) {
      counts[item.verticalGroup] += 1;
    }
    return counts;
  }, [items]);

  // Filter items by vertical, transport subtype, locality, and query
  const baseFilteredItems = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (activeVertical !== 'all' && item.verticalGroup !== activeVertical) {
        return false;
      }
      if (activeVertical === 'bus_vehicles' && transportFilter !== 'all') {
        if (transportFilter === 'bus' && item.kind !== 'bus') return false;
        if (
          transportFilter !== 'bus' &&
          (item.kind !== 'vehicle' || item.vehicleSubType !== transportFilter)
        ) {
          return false;
        }
      }
      if (localityFilter && localityFilter !== 'all') {
        const locRecord = {
          locality: item.locality,
          address: item.routeLine,
        };
        const locOk =
          matchesLocalityFilter(locRecord, localityFilter, hubLocalities) ||
          matchesLocalityKeyword(locRecord, localityFilter, hubLocalities);
        if (!locOk) return false;
      }
      if (q) {
        const hay = `${item.title} ${item.categoryPill} ${item.locality} ${item.routeLine || ''} ${item.scheduleLine}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    items,
    activeVertical,
    transportFilter,
    localityFilter,
    hubLocalities,
    debouncedQuery,
  ]);

  // Compute live open-slot counts by hour for Clock Filter Popover
  const openCountsByHour = useMemo(() => {
    const counts = new Map<number, number>();
    for (const h of TIMELINE_HOURS) counts.set(h, 0);
    for (const item of baseFilteredItems) {
      if (item.kind === 'stay') continue;
      const cells = computeItemHourlyCells(
        item,
        selectedDate,
        occupancyByResource,
        nowIst
      );
      for (const c of cells) {
        if (
          c.status === 'available' ||
          c.status === 'limited' ||
          c.status === 'departure' ||
          c.status === 'event'
        ) {
          counts.set(c.hour, (counts.get(c.hour) || 0) + 1);
        }
      }
    }
    return counts;
  }, [baseFilteredItems, selectedDate, occupancyByResource, nowIst]);

  // Apply time-window filter + sort mode
  const filteredItems = useMemo(() => {
    const afterTime =
      timeWindow.band === 'all'
        ? baseFilteredItems
        : baseFilteredItems.filter((item) => {
            if (item.kind === 'stay') return true;
            const cells = computeItemHourlyCells(
              item,
              selectedDate,
              occupancyByResource,
              nowIst
            );
            return cells.some(
              (c) =>
                c.hour >= timeWindow.startHour &&
                c.hour <= timeWindow.endHour &&
                (c.status === 'available' ||
                  c.status === 'limited' ||
                  c.status === 'departure' ||
                  c.status === 'event')
            );
          });

    const sorted = [...afterTime];
    if (sortMode === 'lowest_price') {
      sorted.sort((a, b) => a.numericPrice - b.numericPrice);
    } else if (sortMode === 'top_rated') {
      sorted.sort((a, b) => b.rating - a.rating);
    } else {
      sorted.sort((a, b) => {
        if (a.sortRank !== b.sortRank) return a.sortRank - b.sortRank;
        return b.rating - a.rating;
      });
    }
    return sorted;
  }, [
    baseFilteredItems,
    timeWindow,
    selectedDate,
    occupancyByResource,
    nowIst,
    sortMode,
  ]);

  const myScheduleCount = Math.max(
    myScheduleItems.length,
    (liveBadges?.bookingsActive ?? 0) + (liveBadges?.vehiclesActive ?? 0)
  );

  const handleDateChange = (nextYmd: string) => {
    setSelectedDate(nextYmd);
    if (stayCheckOut <= nextYmd) {
      setStayCheckOut(addDaysToYmd(nextYmd, 1));
    }
  };

  return (
    <div className="min-h-screen bg-[var(--ps-bg)] text-[var(--ps-text)] pb-24">
      {/* COMPACT STICKY SCHEDULING COMMAND BAR */}
      <div className="sticky top-0 z-30 border-b border-[var(--ps-border)] bg-[var(--ps-surface)]/95 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-3 sm:px-5 py-2.5 space-y-2">
          {/* Row 1: Vertical Switcher Pills (Framer Motion layoutId) + Right-Side My Schedule (N) */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overscroll-contain no-scrollbar py-0.5">
              {VERTICAL_PILLS.map((pill) => {
                const active = activeVertical === pill.id;
                const count = verticalCounts[pill.id];
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setActiveVertical(pill.id)}
                    className={`relative shrink-0 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-xs font-extrabold transition-colors cursor-pointer ${
                      active
                        ? 'text-[var(--btn-primary-fg)]'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId={
                          prefersReducedMotion
                            ? undefined
                            : 'bookings-vertical-pill'
                        }
                        transition={{
                          type: 'spring',
                          stiffness: 420,
                          damping: 32,
                        }}
                        className="absolute inset-0 rounded-xl bg-[var(--btn-primary-bg)]"
                      />
                    )}
                    <span className="relative z-10 hidden sm:inline">
                      {pill.label}
                    </span>
                    <span className="relative z-10 sm:hidden">
                      {pill.shortLabel}
                    </span>
                    <span
                      className={`relative z-10 rounded-md px-1.5 py-0.5 text-[10px] font-black ${
                        active
                          ? 'bg-white/20 text-[var(--btn-primary-fg)]'
                          : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowMySchedule((v) => !v)}
                aria-expanded={showMySchedule}
                data-testid="my-schedule-toggle"
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-extrabold transition-colors whitespace-nowrap cursor-pointer ${
                  showMySchedule
                    ? 'border-[var(--ps-accent)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                }`}
              >
                <QrCode className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden xs:inline">My Schedule</span>
                <span className="rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-black text-[var(--ps-text)]">
                  {myScheduleCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  void loadBookingsData();
                  void loadMySchedule();
                }}
                aria-label="Refresh live schedules"
                className="inline-flex h-10 w-10 min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <RefreshCw
                  className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {/* Slim Slide-Down "My Schedule" Strip */}
          <AnimatePresence initial={false}>
            {showMySchedule && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="overflow-hidden"
              >
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Active Bookings &amp; Passes
                    </span>
                    <div className="flex items-center gap-2">
                      <Link
                        href="/activity"
                        className="inline-flex items-center gap-1 text-xs font-extrabold text-[var(--ps-accent)] hover:underline"
                      >
                        Open All in Activity
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => setShowMySchedule(false)}
                        aria-label="Hide my schedule strip"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--ps-border)] text-[var(--ps-text-muted)] cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {!user ? (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-xs">
                      <span className="text-[var(--ps-text-muted)]">
                        Sign in to see your active QR passes, bus seats &amp; turf slots.
                      </span>
                      <Link
                        href="/login?next=/bookings"
                        className="shrink-0 rounded-lg bg-[var(--btn-primary-bg)] px-3 py-1.5 text-[11px] font-extrabold text-[var(--btn-primary-fg)]"
                      >
                        Sign In
                      </Link>
                    </div>
                  ) : isLoadingMySchedule ? (
                    <div className="h-12 rounded-xl dd-shimmer" />
                  ) : myScheduleItems.length === 0 ? (
                    <p className="px-1 py-1 text-xs text-[var(--ps-text-muted)]">
                      No upcoming active bookings yet — tap any open green slot below to book instantly.
                    </p>
                  ) : (
                    <div className="flex gap-2 overflow-x-auto overscroll-contain pb-0.5 no-scrollbar">
                      {myScheduleItems.map((entry) => (
                        <Link
                          key={entry.id}
                          href={entry.href}
                          className="flex min-w-[230px] max-w-[260px] shrink-0 items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 hover:border-[var(--ps-accent)] transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-black text-[var(--ps-text)]">
                              {entry.title}
                            </p>
                            <p className="truncate text-[10px] text-[var(--ps-text-muted)]">
                              {entry.whenLabel} · {entry.subtitle}
                            </p>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--btn-primary-bg)] px-2 py-1 text-[10px] font-extrabold text-[var(--btn-primary-fg)]">
                            <QrCode className="h-3 w-3" aria-hidden="true" />
                            Pass
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Row 2: View Switcher + Compact Date Navigator + Clock Filter + Search / Locality / Sort */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Segmented View Switcher: Hourly | Week | Month | List */}
            <div className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
              {VIEW_MODES.map((m) => {
                const active = viewMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setViewMode(m.id)}
                    className={`inline-flex min-h-[40px] items-center gap-1 rounded-lg px-2.5 sm:px-3 text-xs font-extrabold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    {m.id === 'hourly' && (
                      <Clock className="h-3.5 w-3.5 hidden sm:block" aria-hidden="true" />
                    )}
                    {m.id === 'week' && (
                      <LayoutGrid className="h-3.5 w-3.5 hidden sm:block" aria-hidden="true" />
                    )}
                    {m.id === 'month' && (
                      <Calendar className="h-3.5 w-3.5 hidden sm:block" aria-hidden="true" />
                    )}
                    {m.id === 'list' && (
                      <List className="h-3.5 w-3.5 hidden sm:block" aria-hidden="true" />
                    )}
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Compact Date Navigator: < · Wed, 16 Dec · > + Today */}
            <div className="inline-flex items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
              <button
                type="button"
                onClick={() => handleDateChange(addDaysToYmd(selectedDate, -1))}
                aria-label="Previous day"
                className="inline-flex h-10 w-9 items-center justify-center rounded-lg text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('month')}
                title="Open month calendar"
                className="inline-flex min-h-[40px] items-center gap-1 px-2 text-xs font-black text-[var(--ps-text)] hover:text-[var(--ps-accent)] whitespace-nowrap cursor-pointer"
              >
                <CalendarDays className="h-3.5 w-3.5 text-[var(--ps-accent)]" aria-hidden="true" />
                <span>{formatNavigatorDate(selectedDate)}</span>
              </button>
              <button
                type="button"
                onClick={() => handleDateChange(addDaysToYmd(selectedDate, 1))}
                aria-label="Next day"
                className="inline-flex h-10 w-9 items-center justify-center rounded-lg text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
              {selectedDate !== todayYmd && (
                <button
                  type="button"
                  onClick={() => handleDateChange(todayYmd)}
                  className="mr-0.5 rounded-lg bg-[var(--ps-surface-alt)] px-2 py-1.5 text-[11px] font-extrabold text-[var(--ps-text)] hover:bg-[var(--btn-primary-bg)] hover:text-[var(--btn-primary-fg)] cursor-pointer"
                >
                  Today
                </button>
              )}
            </div>

            {/* Interactive Clock / Time Window Popover Trigger */}
            <BookingsClockFilterPopover
              value={timeWindow}
              onChange={setTimeWindow}
              openCountsByHour={openCountsByHour}
            />

            {/* Compact Search + Locality + Sort */}
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <div className="relative min-w-[140px] flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search turf, hotel, bus, café..."
                  className="h-11 min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-8 text-xs font-medium text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => setSearchInput('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="w-[136px] sm:w-[155px] shrink-0">
                <LocalityTreeSelect
                  value={localityFilter}
                  onChange={(val) => setLocalityFilter(val || 'all')}
                  includeAllOption
                  allOptionValue="all"
                  allOptionLabel="All Areas"
                  compact
                  hideLabel
                  label="Filter Locality"
                />
              </div>

              <div className="w-[104px] sm:w-[120px] shrink-0">
                <CustomSelectModal
                  label="Sort Listings"
                  hideLabel
                  value={sortMode}
                  onChange={(v) => setSortMode(v as SortMode)}
                  options={SORT_OPTIONS}
                />
              </div>
            </div>
          </div>

          {/* Bus & Vehicles Sub-Filter Chips (preserves /vehicles?type=... backward compatibility) */}
          {activeVertical === 'bus_vehicles' && (
            <div className="flex items-center gap-1.5 overflow-x-auto overscroll-contain no-scrollbar pt-0.5">
              {(
                [
                  { id: 'all', label: 'All Transport' },
                  { id: 'bus', label: 'Inter-City Buses' },
                  { id: 'cruiser_sumo', label: 'Sumo / Cruiser' },
                  { id: 'cab_sedan', label: 'Cab / Sedan' },
                  { id: 'mini_van', label: 'Bolero / Van' },
                  { id: 'two_wheeler', label: '2-Wheeler' },
                ] as const
              ).map((chip) => {
                const active = transportFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setTransportFilter(chip.id)}
                    className={`shrink-0 inline-flex min-h-[36px] items-center rounded-lg border px-2.5 text-[11px] font-extrabold transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--ps-accent)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* MAIN INTERACTIVE SCHEDULING STAGE */}
      <main className="mx-auto max-w-7xl px-3 sm:px-5 pt-4 space-y-4">
        {errorMessage && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => void loadBookingsData()}
              className="rounded-lg border border-rose-500/40 px-2.5 py-1 text-[11px] font-extrabold cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {isLoading ? (
          <BookingsGridSkeleton />
        ) : viewMode === 'hourly' ? (
          <BookingsHourlyTimeline
            items={filteredItems}
            selectedDate={selectedDate}
            stayCheckOut={stayCheckOut}
            timeWindow={timeWindow}
            occupancyByResource={occupancyByResource}
            nowIst={nowIst}
            onSelectSlot={(req) => setBookingRequest(req)}
          />
        ) : viewMode === 'week' ? (
          <BookingsWeekPlanner
            items={filteredItems}
            selectedDate={selectedDate}
            onChangeDate={handleDateChange}
            onJumpToHourly={(ymd) => {
              handleDateChange(ymd);
              setViewMode('hourly');
            }}
            onDirectBook={(req) => setBookingRequest(req)}
            occupancyByResource={occupancyByResource}
            nowIst={nowIst}
          />
        ) : viewMode === 'month' ? (
          <BookingsMonthCalendar
            items={filteredItems}
            activeVertical={activeVertical}
            selectedDate={selectedDate}
            stayCheckOut={stayCheckOut}
            onSelectDate={handleDateChange}
            onSelectStayRange={(ci, co) => {
              setSelectedDate(ci);
              setStayCheckOut(co);
            }}
            onJumpToHourly={(ymd) => {
              handleDateChange(ymd);
              setViewMode('hourly');
            }}
            onDirectBook={(req) => setBookingRequest(req)}
            occupancyByResource={occupancyByResource}
            nowIst={nowIst}
          />
        ) : (
          /* UPGRADED COMPACT LIST VIEW WITH INLINE NEXT 3-4 AVAILABLE HOURS BAR */
          <div className="space-y-3">
            {filteredItems.length === 0 ? (
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
                <p className="text-sm font-black text-[var(--ps-text)]">
                  No bookable listings match your current filters
                </p>
                <p className="text-xs text-[var(--ps-text-muted)]">
                  Clear your search, clock window, or locality filter to view all live schedules.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {filteredItems.map((item) => {
                  const cells =
                    item.kind === 'stay'
                      ? []
                      : computeItemHourlyCells(
                          item,
                          selectedDate,
                          occupancyByResource,
                          nowIst
                        );
                  const nextOpenCells = cells
                    .filter(
                      (c) =>
                        c.status === 'available' ||
                        c.status === 'limited' ||
                        c.status === 'departure' ||
                        c.status === 'event'
                    )
                    .slice(0, 4);
                  const stayTonight =
                    item.kind === 'stay'
                      ? computeStayNightlyAvailability(
                          item,
                          selectedDate,
                          stayCheckOut,
                          occupancyByResource
                        )
                      : null;
                  const savedType: SavedItemType =
                    item.kind === 'vehicle'
                      ? 'vehicle'
                      : item.kind === 'event'
                        ? 'bulletin'
                        : 'listing';
                  const saved = isSaved(savedType, item.entityId);

                  return (
                    <article
                      key={item.id}
                      className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 transition-colors hover:border-[var(--ps-accent)]/60"
                    >
                      {/* Top Header */}
                      <div className="flex items-start gap-3">
                        <ListCardThumb
                          src={item.thumbnailUrl}
                          alt={item.title}
                          fallback={getKindIcon(item.kind)}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-text-muted)]">
                              {item.categoryPill}
                            </span>
                            {item.rating > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-[11px] font-extrabold text-[var(--ps-text)]">
                                <Star
                                  className="h-3 w-3 fill-amber-400 text-amber-400"
                                  aria-hidden="true"
                                />
                                {item.rating.toFixed(1)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 min-w-0">
                            <h3 className="truncate text-sm font-black text-[var(--ps-text)]">
                              {item.title}
                            </h3>
                            {item.verified && (
                              <CheckCircle2
                                className="h-3.5 w-3.5 shrink-0 text-emerald-500"
                                aria-hidden="true"
                              />
                            )}
                          </div>
                          <p className="truncate text-xs text-[var(--ps-text-muted)]">
                            {item.locality}
                            {item.routeLine && item.routeLine !== item.locality
                              ? ` · ${item.routeLine}`
                              : ''}
                          </p>
                        </div>
                      </div>

                      {/* Price & Inline Next 3-4 Available Hours Bar */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-black text-[var(--ps-text)]">
                            {item.priceLabel}
                          </span>
                          <span className="truncate text-[11px] text-[var(--ps-text-muted)]">
                            {item.scheduleLine}
                          </span>
                        </div>

                        {item.kind === 'stay' && stayTonight && (
                          <button
                            type="button"
                            onClick={() =>
                              setBookingRequest({
                                item,
                                dateYmd: selectedDate,
                                checkOutYmd: stayCheckOut,
                              })
                            }
                            className="inline-flex min-h-[36px] w-full items-center justify-between gap-2 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3 text-[11px] font-extrabold text-indigo-800 dark:text-indigo-200 hover:border-indigo-500 cursor-pointer"
                          >
                            <span>
                              {stayTonight.isClosed
                                ? 'Closed on selected date'
                                : stayTonight.remainingRooms > 0
                                  ? `${stayTonight.remainingRooms} room${stayTonight.remainingRooms === 1 ? '' : 's'} free tonight`
                                  : 'Sold out tonight'}
                            </span>
                            {stayTonight.ratePerNight ? (
                              <span>
                                ₹{Math.round(stayTonight.ratePerNight).toLocaleString('en-IN')}/nt
                              </span>
                            ) : null}
                          </button>
                        )}

                        {item.kind !== 'stay' &&
                          item.entitled &&
                          nextOpenCells.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {nextOpenCells.map((cell) => (
                                <button
                                  key={cell.hour}
                                  type="button"
                                  onClick={() =>
                                    setBookingRequest({
                                      item,
                                      dateYmd: selectedDate,
                                      hour: cell.hour,
                                      resourceId: cell.resourceId || null,
                                      busSchedule: cell.busSchedule || null,
                                    })
                                  }
                                  className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-extrabold cursor-pointer ${
                                    cell.status === 'departure'
                                      ? 'border-sky-500/35 bg-sky-500/12 text-sky-800 dark:text-sky-300 hover:border-sky-500'
                                      : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 hover:border-emerald-500 hover:bg-emerald-500/20'
                                  }`}
                                >
                                  <span>
                                    {cell.busSchedule
                                      ? formatClockTime12h(cell.busSchedule.departure_time)
                                      : formatHourCompact(cell.hour)}
                                  </span>
                                  {cell.busSchedule && cell.remainingUnits !== null ? (
                                    <span className="opacity-85">
                                      · {cell.remainingUnits}st
                                    </span>
                                  ) : cell.rateInr && cell.rateInr > 0 ? (
                                    <span className="opacity-80">
                                      ₹{Math.round(cell.rateInr).toLocaleString('en-IN')}
                                    </span>
                                  ) : null}
                                </button>
                              ))}
                            </div>
                          )}
                      </div>

                      {/* Footer Actions: Primary Direct Book + Map / 360° / Pick N Drop / Share / Save / Full Page */}
                      <div className="space-y-2 border-t border-[var(--ps-border)]/70 pt-2.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setBookingRequest({
                                item,
                                dateYmd: selectedDate,
                                checkOutYmd:
                                  item.kind === 'stay' ? stayCheckOut : null,
                                hour: nextOpenCells[0]?.hour ?? null,
                                resourceId: nextOpenCells[0]?.resourceId || null,
                                busSchedule:
                                  nextOpenCells[0]?.busSchedule ||
                                  item.busSchedule ||
                                  null,
                              })
                            }
                            className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-extrabold transition-colors cursor-pointer ${
                              !item.entitled &&
                              (item.kind === 'turf' || item.kind === 'venue')
                                ? 'border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                                : 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] hover:opacity-95'
                            }`}
                          >
                            {!item.entitled &&
                            (item.kind === 'turf' || item.kind === 'venue') ? (
                              <>
                                <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                                Call / Enquire
                              </>
                            ) : (
                              <>
                                {item.primaryCtaLabel.replace(/\s*→$/, '')}
                                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              void toggleSave(savedType, item.entityId)
                            }
                            aria-label={saved ? 'Remove saved' : 'Save listing'}
                            className={`inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                              saved
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)]'
                            }`}
                          >
                            <Bookmark
                              className={`h-4 w-4 ${saved ? 'fill-current' : ''}`}
                              aria-hidden="true"
                            />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.mapFocusHref && (
                            <Link
                              href={item.mapFocusHref}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-bold text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)]"
                            >
                              <Compass className="h-3 w-3" aria-hidden="true" />
                              Map
                            </Link>
                          )}
                          {item.hasVirtualTour && item.virtualTourHref && (
                            <Link
                              href={item.virtualTourHref}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-bold text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)]"
                            >
                              <View className="h-3 w-3" aria-hidden="true" />
                              360°
                            </Link>
                          )}
                          {item.pickNDropHref && (
                            <Link
                              href={item.pickNDropHref}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-bold text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)]"
                            >
                              <Navigation className="h-3 w-3" aria-hidden="true" />
                              Pick N Drop
                            </Link>
                          )}
                          <ShareButton
                            title={item.title}
                            url={item.shareUrl}
                            locality={item.locality}
                            priceLabel={item.priceLabel}
                            compact
                            className="!min-h-[36px] !h-9"
                          />
                          <Link
                            href={item.primaryHref}
                            className="ml-auto inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                          >
                            <Sparkles className="h-3 w-3 text-[var(--ps-accent)]" aria-hidden="true" />
                            Full Page
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </Link>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* DIRECT IN-PAGE BOOKING SHEET CONTROLLER */}
      <DirectBookingSheet
        request={bookingRequest}
        onClose={() => setBookingRequest(null)}
        onBooked={() => {
          void loadBookingsData();
          void loadMySchedule();
        }}
      />
    </div>
  );
}

export default UnifiedBookingsHub;
