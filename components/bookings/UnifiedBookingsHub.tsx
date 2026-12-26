'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  BedDouble,
  Building2,
  Bus,
  CalendarDays,
  Minus,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Ticket,
  Trophy,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { BookingsGridSkeleton } from '@/components/shared/Skeletons';
import { BookingsClockFilterPopover } from '@/components/bookings/BookingsClockFilterPopover';
import {
  BookingsDatePickerModal,
  type BookingsDatePickerMode,
} from '@/components/bookings/BookingsDatePickerModal';
import { BookingListingCard } from '@/components/bookings/BookingListingCard';
import { DirectBookingSheet } from '@/components/bookings/DirectBookingSheet';
import {
  TIMELINE_HOURS,
  buildRollingDateStrip,
  computeItemHourlyCells,
  formatNavigatorDate,
  formatShortRangeDates,
  getCurrentIstNow,
  isDateWithinEventsHorizon,
  isStudyHallResource,
  parseRecurrencePassRules,
  type BookingCapabilityUnit,
  type BookingsHubVertical,
  type BookingsViewMode,
  type DirectBookingRequest,
  type EventsHorizonFilter,
  type HallDurationFilter,
  type ListingResourceSummary,
  type MyScheduleStripItem,
  type ResourceOccupancySlice,
  type ResourceSubtype,
  type TableMealBand,
  type TimeWindowFilter,
  type TravelModeFilter,
  type UnifiedScheduleItem,
  type VehicleSubTypeFilter,
} from '@/components/bookings/bookings-schedule-types';
import {
  addDaysToYmd,
  diffYmdDays,
  formatIstDateTime,
  getTodayIstYmd,
} from '@/lib/bookings/client-helpers';
import {
  formatClockTime12h,
  matchesCorridorSearch,
  normalizeBusRoutePoints,
  normalizeBusRouteWaypoints,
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

const MyTicketsPassesTab = dynamic(
  () =>
    import('@/components/verticals/bookings/MyTicketsPassesTab').then(
      (m) => m.MyTicketsPassesTab
    ),
  { ssr: false }
);

export type BookingsHubTab =
  | 'all'
  | 'turfs'
  | 'turfs_venues'
  | 'halls'
  | 'venues'
  | 'stays'
  | 'travel'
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

const VERTICAL_TABS: ReadonlyArray<{
  id: BookingsHubVertical;
  label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'turfs', label: 'Turfs' },
  { id: 'stays', label: 'Stays' },
  { id: 'travel', label: 'Travel' },
  { id: 'halls', label: 'Halls' },
  { id: 'tables', label: 'Tables' },
  { id: 'events', label: 'Events' },
];

const SORT_OPTIONS: CustomSelectOption[] = [
  { value: 'featured', label: 'Featured First', triggerLabel: 'Featured' },
  { value: 'lowest_price', label: 'Lowest Price', triggerLabel: 'Price ↑' },
  { value: 'top_rated', label: 'Top Rated', triggerLabel: 'Rated ★' },
];

const TURF_SPORTS_PATTERN =
  /\b(turf|futsal|football|cricket|badminton|pickleball|tennis|court|arena|sports|stadium|ground|pitch)\b/i;

const STUDY_HALL_LISTING_PATTERN =
  /\b(study\s*hall|reading\s*room|library|study\s*cabin|co-?study)\b/i;

const TICKETED_EVENT_PATTERN =
  /\b(concert|music\s+fest|festival|live\s+show|charity\s+match|night\s+show|ticketed|comedy\s+night|expo|cultural\s+night|gala|summit|conference|tournament|workshop|event\s+pass)\b/i;

const REAL_ESTATE_LEAKAGE_PATTERN =
  /\b(patta|plot\s+for\s+sale|land\s+for\s+sale|house\s+for\s+sale|flat\s+for\s+sale|for\s+sale|1\s*bhk|2\s*bhk|3\s*bhk|4\s*bhk|duplex\s+house|apartment\s+for\s+rent|house\s+for\s+rent|flat\s+for\s+rent|residential\s+plot|commercial\s+plot|real\s+estate)\b/i;

const STAY_MONTHLY_PATTERN =
  /\b(pg|hostel|paying\s+guest|monthly|dorm|coliving|co-living|boarding)\b/i;

function normalizeInitialVertical(tab: BookingsHubTab): BookingsHubVertical {
  switch (tab) {
    case 'turfs':
    case 'turfs_venues':
      return 'turfs';
    case 'halls':
    case 'venues':
      return 'halls';
    case 'stays':
      return 'stays';
    case 'travel':
    case 'bus_vehicles':
    case 'buses':
    case 'vehicles':
      return 'travel';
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

function isRealEstateLeakage(
  listing: Listing,
  raw: Record<string, unknown>
): boolean {
  const rawVertical = String(raw.listing_vertical || listing.listing_vertical || '')
    .trim()
    .toLowerCase();
  const rawCategory = String(raw.category || listing.category || '')
    .trim()
    .toLowerCase();
  if (rawVertical === 'real_estate' || rawCategory === 'real_estate') {
    return true;
  }
  // Explicitly verified hospitality/dining/sports/venue verticals remain allowed unless property sale/rent leaked
  const hay = `${listing.title || ''} ${listing.subcategory || ''} ${raw.short_description || ''}`;
  const isHospitalityOrVenue =
    rawVertical === 'hotel_stay' ||
    rawVertical === 'restaurant_food' ||
    rawVertical === 'sports' ||
    rawVertical === 'booking_venue';
  if (!isHospitalityOrVenue && REAL_ESTATE_LEAKAGE_PATTERN.test(hay)) {
    return true;
  }
  if (
    rawVertical === 'booking_venue' &&
    REAL_ESTATE_LEAKAGE_PATTERN.test(`${listing.title || ''} ${listing.subcategory || ''}`)
  ) {
    return true;
  }
  return false;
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

function isTicketedEventListing(
  listing: Listing,
  raw: Record<string, unknown>,
  resources: ListingResourceSummary[]
): boolean {
  const rawCategory = String(raw.category || listing.category || '')
    .trim()
    .toLowerCase();
  const rawSub = String(listing.subcategory || '').trim().toLowerCase();
  if (rawCategory === 'event' || rawCategory === 'events' || rawSub === 'event' || rawSub === 'events') {
    return true;
  }
  const tags = Array.isArray(raw.custom_tags)
    ? (raw.custom_tags as unknown[]).map((t) => String(t || '')).join(' ')
    : '';
  const titleAndSub = `${listing.title || ''} ${listing.subcategory || ''} ${tags}`;
  // Do not misclassify an actual turf/hall with hourly/half_day/full_day rental resources as an event
  const hasVenueRentalResources = resources.some(
    (r) =>
      r.booking_unit === 'hourly' ||
      r.booking_unit === 'half_day' ||
      r.booking_unit === 'full_day'
  );
  if (hasVenueRentalResources && /\b(hall|venue|turf|ground|court|studio|banquet)\b/i.test(titleAndSub)) {
    return false;
  }
  return TICKETED_EVENT_PATTERN.test(titleAndSub);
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
  hourlyRate: number | null;
  dailyRate: number | null;
} {
  const routes = Array.isArray(row.fixed_routes)
    ? (row.fixed_routes as Array<{
        fare_inr?: number;
        full_vehicle_fare_inr?: number;
      }>)
    : [];
  const bookingMode = String(row.booking_mode || 'full_vehicle');
  const daily = Number(row.rate_daily_inr ?? 0);
  const hourly = Number(row.rate_hourly_inr ?? 0);
  const dailyRate = Number.isFinite(daily) && daily > 0 ? daily : null;
  const hourlyRate = Number.isFinite(hourly) && hourly > 0 ? hourly : null;

  if (routes.length > 0) {
    const fares = routes
      .map((r) => Number(r.fare_inr || r.full_vehicle_fare_inr || 0))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (fares.length > 0) {
      const minFare = Math.min(...fares);
      return {
        label: `From ₹${minFare.toLocaleString('en-IN')}${bookingMode === 'per_seat' ? '/seat' : '/trip'}`,
        numeric: minFare,
        hourlyRate,
        dailyRate,
      };
    }
  }
  if (dailyRate) {
    return {
      label: `₹${Math.round(dailyRate).toLocaleString('en-IN')}/day`,
      numeric: dailyRate,
      hourlyRate,
      dailyRate,
    };
  }
  if (hourlyRate) {
    return {
      label: `₹${Math.round(hourlyRate).toLocaleString('en-IN')}/hr`,
      numeric: hourlyRate,
      hourlyRate,
      dailyRate,
    };
  }
  const perKm = Number(row.rate_per_km_inr ?? 0);
  if (Number.isFinite(perKm) && perKm > 0) {
    return {
      label: `₹${Math.round(perKm).toLocaleString('en-IN')}/km`,
      numeric: perKm,
      hourlyRate,
      dailyRate,
    };
  }
  return {
    label: 'Quote on Request',
    numeric: 999999,
    hourlyRate,
    dailyRate,
  };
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

function getTabIcon(tab: BookingsHubVertical) {
  switch (tab) {
    case 'turfs':
      return <Trophy className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'stays':
      return <BedDouble className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'travel':
      return <Bus className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'halls':
      return <Building2 className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'tables':
      return <UtensilsCrossed className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'events':
      return <Ticket className="h-3.5 w-3.5" aria-hidden="true" />;
    default:
      return null;
  }
}

export function UnifiedBookingsHub({
  initialTab = 'all',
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
  const { isSaved, toggleSave } = useSavedInterests();
  const liveBadges = useLiveNavBadges({ userId: user?.id || null });

  const todayYmd = useMemo(() => getTodayIstYmd(), []);
  const tomorrowYmd = useMemo(() => addDaysToYmd(todayYmd, 1), [todayYmd]);
  const [nowIst, setNowIst] = useState(() => getCurrentIstNow());

  // Navigation & context-adaptive filter state
  const [activeVertical, setActiveVertical] = useState<BookingsHubVertical>(() =>
    normalizeInitialVertical(initialTab)
  );
  const [selectedDate, setSelectedDate] = useState<string>(todayYmd);
  const [stayCheckOut, setStayCheckOut] = useState<string>(() =>
    addDaysToYmd(todayYmd, 2)
  );
  const [guestsCount, setGuestsCount] = useState<number>(2);
  const [timeWindow, setTimeWindow] = useState<TimeWindowFilter>({
    band: 'all',
    startHour: 6,
    endHour: 23,
  });
  const [travelModeFilter, setTravelModeFilter] = useState<TravelModeFilter>('all');
  const [routeOrTypeFilter, setRouteOrTypeFilter] = useState<string>(() => {
    const clean = (initialType || '').toLowerCase();
    if (
      clean === 'cruiser_sumo' ||
      clean === 'cab_sedan' ||
      clean === 'mini_van' ||
      clean === 'two_wheeler'
    ) {
      return `type:${clean}`;
    }
    return 'all';
  });
  const [hallDuration, setHallDuration] = useState<HallDurationFilter>('any');
  const [tableMealBand, setTableMealBand] = useState<TableMealBand>('any');
  const [tableCustomHour] = useState<number | null>(null);
  const [eventsHorizon, setEventsHorizon] =
    useState<EventsHorizonFilter>('upcoming');

  // Inline expandable search/filter bar
  const [showSearchBar, setShowSearchBar] = useState<boolean>(
    Boolean(initialQuery.trim())
  );
  const [searchInput, setSearchInput] = useState<string>(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState<string>(initialQuery);
  const [localityFilter, setLocalityFilter] = useState<string>('all');
  const [sortMode, setSortMode] = useState<SortMode>('featured');

  // My Passes slim slide-down drawer (signed-in users ONLY)
  const [showMyPasses, setShowMyPasses] = useState<boolean>(
    initialTab === 'my_tickets'
  );
  const [myScheduleItems, setMyScheduleItems] = useState<MyScheduleStripItem[]>([]);
  const [isLoadingMySchedule, setIsLoadingMySchedule] = useState<boolean>(false);

  // Custom Date / Range / Per-Venue Calendar Modal
  const [calendarModal, setCalendarModal] = useState<{
    open: boolean;
    mode: BookingsDatePickerMode;
    venueItem?: UnifiedScheduleItem | null;
    venueResourceId?: string | null;
  }>({ open: false, mode: 'single' });

  // Live datasets
  const [items, setItems] = useState<UnifiedScheduleItem[]>([]);
  const [occupancyByResource, setOccupancyByResource] = useState<
    Map<string, ResourceOccupancySlice[]>
  >(() => new Map());
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [bookingRequest, setBookingRequest] =
    useState<DirectBookingRequest | null>(null);

  // Hide mobile Assistant FAB cleanly on /bookings (< 768px) to prevent overlapping bottom-right Details buttons
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-bookings-fab-hidden', 'true');
    return () => {
      document.documentElement.removeAttribute('data-bookings-fab-hidden');
    };
  }, []);

  // Keep IST clock fresh every minute
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowIst(getCurrentIstNow());
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Sync URL query params if initial props change
  useEffect(() => {
    setActiveVertical(normalizeInitialVertical(initialTab));
    if (initialTab === 'my_tickets') setShowMyPasses(true);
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

  // Load user's active upcoming passes for signed-in users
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
            href: '/bookings?tab=my_tickets',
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
  }, [user]);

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

      // Strictly excludes real_estate at the query layer!
      let bookableListingsQ = supabase
        .from('listings')
        .select(
          'id, hub_id, category_id, root_key, locality_id, listing_vertical, vertical_summary, lifecycle_status, paid_until, feature_config, official_asset_type, booking_mode, booking_enabled, title, category, subcategory, custom_tags, locality, address, short_description, contact_phone, price, lat, lng, cover_image, logo_url, rating, review_count, owner_id, status, created_at'
        )
        .eq('status', 'published')
        .eq('lifecycle_status', 'active')
        .neq('listing_vertical', 'real_estate')
        .or(
          'listing_vertical.in.(booking_venue,hotel_stay,restaurant_food,sports),root_key.eq.booking_venue,category.eq.sports,subcategory.ilike.%turf%,subcategory.ilike.%futsal%,subcategory.ilike.%football%,subcategory.ilike.%badminton%,subcategory.ilike.%sports%,subcategory.ilike.%study%,subcategory.ilike.%library%,title.ilike.%turf%,title.ilike.%futsal%,title.ilike.%arena%,title.ilike.%study hall%,title.ilike.%reading room%'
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
            listings ( id, title, locality, is_verified, phone ),
            vehicle_listings ( id, title, stand_locality, is_verified, operator_phone, contact_phone, thumbnail_url )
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

      // 1. Travel — Scheduled Inter-City Buses (batched get_bus_schedules_seat_counts)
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
          const rawVehicle = (
            Array.isArray(rawRoute.vehicle_listings)
              ? rawRoute.vehicle_listings[0]
              : rawRoute.vehicle_listings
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
            waypoints: normalizeBusRouteWaypoints(rawRoute.waypoints),
            corridor_stops: Array.isArray(rawRoute.corridor_stops)
              ? (rawRoute.corridor_stops as string[]).map(String)
              : [],
            supports_reverse_leg: Boolean(rawRoute.supports_reverse_leg),
            return_route_id: rawRoute.return_route_id ? String(rawRoute.return_route_id) : null,
            vehicle_category: String(
              rawRoute.vehicle_category || 'ac_bus'
            ) as BusRouteRecord['vehicle_category'],
            seat_layout: String(
              rawRoute.seat_layout || '2x2_32'
            ) as BusRouteRecord['seat_layout'],
            seat_pricing_mode: String(
              rawRoute.seat_pricing_mode || 'per_seat'
            ) as SeatPricingMode,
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
            vehicle_listing_id: rawRoute.vehicle_listing_id
              ? String(rawRoute.vehicle_listing_id)
              : null,
            listing_title:
              typeof rawListing?.title === 'string'
                ? rawListing.title
                : typeof rawVehicle?.title === 'string'
                  ? rawVehicle.title
                  : String(rawRoute.route_name || ''),
            listing_locality:
              typeof rawListing?.locality === 'string'
                ? rawListing.locality
                : typeof rawVehicle?.stand_locality === 'string'
                  ? rawVehicle.stand_locality
                  : activeHubName,
            listing_verified: Boolean(
              rawListing?.is_verified || rawVehicle?.is_verified
            ),
            listing_phone:
              typeof rawListing?.phone === 'string'
                ? rawListing.phone
                : typeof rawVehicle?.operator_phone === 'string'
                  ? rawVehicle.operator_phone
                  : typeof rawVehicle?.contact_phone === 'string'
                    ? rawVehicle.contact_phone
                    : null,
            vehicle_thumbnail_url:
              typeof rawVehicle?.thumbnail_url === 'string'
                ? rawVehicle.thumbnail_url
                : null,
            custom_pickup_enabled: Boolean(rawRoute.custom_pickup_enabled),
            custom_pickup_fee_inr: Number(rawRoute.custom_pickup_fee_inr ?? 0),
            custom_pickup_fee_mode:
              rawRoute.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
            custom_pickup_radius_km:
              rawRoute.custom_pickup_radius_km != null
                ? Number(rawRoute.custom_pickup_radius_km)
                : null,
            custom_pickup_area_note:
              typeof rawRoute.custom_pickup_area_note === 'string'
                ? rawRoute.custom_pickup_area_note
                : null,
            custom_dropoff_enabled: Boolean(rawRoute.custom_dropoff_enabled),
            custom_dropoff_fee_inr: Number(rawRoute.custom_dropoff_fee_inr ?? 0),
            custom_dropoff_fee_mode:
              rawRoute.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
            custom_dropoff_radius_km:
              rawRoute.custom_dropoff_radius_km != null
                ? Number(rawRoute.custom_dropoff_radius_km)
                : null,
            custom_dropoff_area_note:
              typeof rawRoute.custom_dropoff_area_note === 'string'
                ? rawRoute.custom_dropoff_area_note
                : null,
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
            custom_pickup_enabled: Boolean(
              row.custom_pickup_enabled ?? rawRoute.custom_pickup_enabled
            ),
            custom_pickup_fee_inr: Number(
              row.custom_pickup_fee_inr ?? rawRoute.custom_pickup_fee_inr ?? 0
            ),
            custom_pickup_fee_mode:
              (row.custom_pickup_fee_mode || rawRoute.custom_pickup_fee_mode) === 'per_seat'
                ? 'per_seat'
                : 'per_booking',
            custom_dropoff_enabled: Boolean(
              row.custom_dropoff_enabled ?? rawRoute.custom_dropoff_enabled
            ),
            custom_dropoff_fee_inr: Number(
              row.custom_dropoff_fee_inr ?? rawRoute.custom_dropoff_fee_inr ?? 0
            ),
            custom_dropoff_fee_mode:
              (row.custom_dropoff_fee_mode || rawRoute.custom_dropoff_fee_mode) === 'per_seat'
                ? 'per_seat'
                : 'per_booking',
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
            entityId: route.vehicle_listing_id || route.listing_id || route.id,
            kind: 'bus',
            verticalGroup: 'travel',
            bookingUnits: ['seat'],
            travelMode: 'scheduled',
            title,
            isSample,
            categoryPill: 'Scheduled Bus',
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
            thumbnailUrl: route.vehicle_thumbnail_url || null,
            phone: route.listing_phone || null,
            hubId: route.hub_id,
            entitled: true,
            hasResources: true,
            resources: [],
            busSchedule: first,
            busSchedules: schedules,
            primaryCtaLabel: 'Select Seat',
            primaryHref: route.vehicle_listing_id
              ? `/vehicles/${encodeURIComponent(route.vehicle_listing_id)}`
              : route.listing_id
                ? `/listing/${encodeURIComponent(route.listing_id)}?book=1`
                : '/bookings?tab=vehicles',
            mapFocusHref: route.vehicle_listing_id
              ? `/explore?vertical=vehicle_fleet`
              : route.listing_id
                ? `/explore?focusListing=${encodeURIComponent(route.listing_id)}`
                : null,
            pickNDropHref: route.listing_id
              ? `/explore?mode=pick_n_drop&dropoffListingId=${encodeURIComponent(route.listing_id)}`
              : null,
            shareUrl: route.vehicle_listing_id
              ? `/vehicles/${encodeURIComponent(route.vehicle_listing_id)}`
              : '/bookings?tab=vehicles',
            sortRank: 8,
          });
        }
      }

      // 2. Travel — Scheduled Sumos/Cruisers & Private Vehicle Charters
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
          const isScheduledVehicle =
            fixedRoutes.length > 0 || bookingMode === 'per_seat';

          const bookingUnits: BookingCapabilityUnit[] = isScheduledVehicle
            ? ['seat']
            : price.hourlyRate && price.dailyRate
            ? ['full_day', 'hourly']
            : price.hourlyRate
            ? ['hourly']
            : ['full_day'];

          const firstDep =
            typeof fixedRoutes[0]?.departure_time === 'string' &&
            fixedRoutes[0].departure_time.trim()
              ? `Departs ${fixedRoutes[0].departure_time.trim()}`
              : isScheduledVehicle
              ? `${seats} seats · Daily schedule`
              : `${seats} seats · Private charter`;

          const lat = Number(raw.lat ?? NaN);
          const lng = Number(raw.lng ?? NaN);
          const hasCoords =
            Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);

          nextItems.push({
            id: `veh-${id}`,
            entityId: id,
            kind: 'vehicle',
            verticalGroup: 'travel',
            bookingUnits,
            travelMode: isScheduledVehicle ? 'scheduled' : 'charter',
            charterHourlyRate: price.hourlyRate,
            charterDailyRate: price.dailyRate,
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
            primaryCtaLabel: isScheduledVehicle ? 'Book Seat' : 'Book Charter',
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

      // 3. Bookable Listings (Strictly Turfs, Stays, Halls, Tables, Event Listings — ZERO Real Estate!)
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

        const mappedListings = rawRows
          .map((row) => ({
            raw: row,
            listing: buildListingFromRow(row),
          }))
          .filter(({ listing, raw }) => !isRealEstateLeakage(listing, raw));

        const bookingCandidates = mappedListings.filter(
          ({ listing, raw }) =>
            listing.listing_vertical === 'booking_venue' ||
            listing.listing_vertical === 'hotel_stay' ||
            isTurfOrSportsListing(listing, raw) ||
            STUDY_HALL_LISTING_PATTERN.test(
              `${listing.title || ''} ${listing.subcategory || ''}`
            )
        );

        const resourcesByListing = new Map<string, ListingResourceSummary[]>();
        const minRatesMap = new Map<string, { rate: number; unit: string }>();
        const bookingEntitledSet = new Set<string>();

        if (bookingCandidates.length > 0) {
          const candidateIds = bookingCandidates.map((c) => c.listing.id);
          // Preserved batched RPC — NEVER per-listing fan-out
          const [resRows, entRes] = await Promise.all([
            supabase
              .from('listing_booking_resources')
              .select(
                'id, listing_id, name, booking_unit, base_rate_inr, peak_rate_inr, peak_start_hour, peak_end_hour, open_hour, close_hour, total_units, advance_percent, weekly_off_days, closed_weekdays, blackout_dates, slot_pricing_rules, allowed_booking_units, half_day_rate_inr, full_day_rate_inr, payment_policy_mode, sport_type, is_active, supports_recurrence, recurrence_pass_rules, seat_matrix_json, resource_subtype, floor_label, room_name, desk_amenities, seat_pricing_mode, seat_matrix_rows, seat_matrix_cols, daily_rate_inr, weekly_rate_inr, monthly_rate_inr'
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

              const rawSubtype =
                typeof rr.resource_subtype === 'string'
                  ? rr.resource_subtype.trim().toLowerCase()
                  : '';
              const validSubtype: ResourceSubtype | null =
                rawSubtype === 'turf' ||
                rawSubtype === 'court' ||
                rawSubtype === 'study_hall' ||
                rawSubtype === 'hall' ||
                rawSubtype === 'room' ||
                rawSubtype === 'desk'
                  ? rawSubtype
                  : null;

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
                  : Array.isArray(rr.closed_weekdays)
                    ? (rr.closed_weekdays as number[]).map(Number)
                    : [],
                closed_weekdays: Array.isArray(rr.closed_weekdays)
                  ? (rr.closed_weekdays as number[]).map(Number)
                  : Array.isArray(rr.weekly_off_days)
                    ? (rr.weekly_off_days as number[]).map(Number)
                    : [],
                blackout_dates: Array.isArray(rr.blackout_dates)
                  ? (rr.blackout_dates as string[]).map(String)
                  : [],
                slot_pricing_rules: Array.isArray(rr.slot_pricing_rules)
                  ? (rr.slot_pricing_rules as Array<{ start_hour: number; end_hour: number; rate_inr: number; label?: string | null }>)
                  : [],
                allowed_booking_units: Array.isArray(rr.allowed_booking_units)
                  ? (rr.allowed_booking_units as string[])
                  : [String(rr.booking_unit || 'hourly')],
                half_day_rate_inr:
                  rr.half_day_rate_inr !== null && rr.half_day_rate_inr !== undefined
                    ? Number(rr.half_day_rate_inr)
                    : null,
                full_day_rate_inr:
                  rr.full_day_rate_inr !== null && rr.full_day_rate_inr !== undefined
                    ? Number(rr.full_day_rate_inr)
                    : null,
                payment_policy_mode:
                  rr.payment_policy_mode === 'pay_at_venue' ||
                  rr.payment_policy_mode === 'full_prepaid_upi' ||
                  rr.payment_policy_mode === 'deposit_upi'
                    ? rr.payment_policy_mode
                    : Number(rr.advance_percent ?? 20) <= 0
                      ? 'pay_at_venue'
                      : Number(rr.advance_percent ?? 20) >= 100
                        ? 'full_prepaid_upi'
                        : 'deposit_upi',
                sport_type: rr.sport_type ? String(rr.sport_type) : null,
                is_active: rr.is_active !== false,
                supports_recurrence: rr.supports_recurrence !== false,
                recurrence_pass_rules: parseRecurrencePassRules(
                  rr.recurrence_pass_rules
                ),
                seat_matrix_json: rr.seat_matrix_json ?? null,
                seat_pricing_mode:
                  rr.seat_pricing_mode === 'per_desk' ? 'per_desk' : 'pool',
                seat_matrix_rows:
                  typeof rr.seat_matrix_rows === 'number' ? rr.seat_matrix_rows : null,
                seat_matrix_cols:
                  typeof rr.seat_matrix_cols === 'number' ? rr.seat_matrix_cols : null,
                floor_label: rr.floor_label ? String(rr.floor_label) : null,
                room_name: rr.room_name ? String(rr.room_name) : null,
                desk_amenities: Array.isArray(rr.desk_amenities)
                  ? (rr.desk_amenities as string[])
                  : [],
                daily_rate_inr:
                  rr.daily_rate_inr !== null && rr.daily_rate_inr !== undefined
                    ? Number(rr.daily_rate_inr)
                    : null,
                weekly_rate_inr:
                  rr.weekly_rate_inr !== null && rr.weekly_rate_inr !== undefined
                    ? Number(rr.weekly_rate_inr)
                    : null,
                monthly_rate_inr:
                  rr.monthly_rate_inr !== null && rr.monthly_rate_inr !== undefined
                    ? Number(rr.monthly_rate_inr)
                    : null,
                resource_subtype: validSubtype,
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

          if (allResourceIds.length > 0) {
            const occStartIso = `${addDaysToYmd(todayYmd, -1)}T00:00:00+05:30`;
            const occEndIso = `${addDaysToYmd(todayYmd, 35)}T23:59:59+05:30`;
            const { data: occRows } = await supabase.rpc(
              'get_public_resource_occupancy',
              {
                p_resource_ids: allResourceIds,
                p_start_at: occStartIso,
                p_end_at: occEndIso,
              }
            );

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
                  booked_seat_labels: Array.isArray(oc.booked_seat_labels)
                    ? (oc.booked_seat_labels as string[]).map((s) => String(s).trim().toUpperCase()).filter(Boolean)
                    : [],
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
          const resources = resourcesByListing.get(listing.id) || [];
          const isTicketEvent = isTicketedEventListing(listing, raw, resources);
          const isTurf = !isTicketEvent && isTurfOrSportsListing(listing, raw);
          const hasVirtualTour = Boolean(
            summary.has_virtual_tour ||
              summary.virtual_tour_enabled ||
              summary.panorama_count
          );
          const virtualTourHref = hasVirtualTour
            ? `/listing/${encodeURIComponent(listing.id)}#tour`
            : null;

          // 3A. Ticketed Event listing -> ALWAYS routed to Events (never Turfs / never hourly!)
          if (isTicketEvent) {
            const ticketPrice = Number(
              summary.starting_rate_inr ?? raw.price ?? 0
            );
            const eventDateRaw =
              typeof summary.event_date === 'string' ? summary.event_date : null;
            nextItems.push({
              id: `evt-lst-${listing.id}`,
              entityId: listing.id,
              kind: 'event',
              verticalGroup: 'events',
              bookingUnits: ['ticket'],
              title,
              isSample,
              categoryPill: listing.subcategory || 'Event',
              locality: listing.locality,
              routeLine: listing.address || listing.locality,
              priceLabel:
                ticketPrice > 0
                  ? `From ₹${Math.round(ticketPrice).toLocaleString('en-IN')}`
                  : 'Open Entry',
              eventEntryLabel:
                ticketPrice > 0
                  ? `From ₹${Math.round(ticketPrice).toLocaleString('en-IN')}`
                  : 'Open Entry',
              numericPrice: ticketPrice > 0 ? ticketPrice : 0,
              scheduleLine: eventDateRaw || 'Upcoming Event',
              eventDateYmd: eventDateRaw,
              eventHour: 18,
              eventTimeLabel: '6:00 PM',
              rating: listing.rating || 4.7,
              reviewCount: listing.reviewCount || 0,
              verified: Boolean(summary.is_verified),
              thumbnailUrl: img,
              phone: listing.contactPhone || null,
              hubId: listing.hub_id || null,
              entitled: true,
              hasResources: true,
              resources: [],
              hasVirtualTour,
              virtualTourHref,
              primaryCtaLabel: 'Get Tickets',
              primaryHref: `/listing/${encodeURIComponent(listing.id)}`,
              mapFocusHref: `/explore?focusListing=${encodeURIComponent(listing.id)}`,
              pickNDropHref: `/explore?mode=pick_n_drop&dropoffListingId=${encodeURIComponent(listing.id)}`,
              shareUrl: `/listing/${encodeURIComponent(listing.id)}`,
              sortRank: 15,
            });
            continue;
          }

          // 3B. Turfs & Sports Courts vs Study Halls & Venues
          const matchesStudyHall =
            resources.some((r) => isStudyHallResource(r)) ||
            STUDY_HALL_LISTING_PATTERN.test(
              `${title} ${listing.subcategory || ''}`
            );
          if (
            (isTurf || vert === 'booking_venue' || matchesStudyHall) &&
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

            // Classify strictly as Turf vs Study Hall / Hall based on sports/study_hall/hourly vs half_day/full_day
            const isStudyHall =
              resources.some((r) => isStudyHallResource(r)) ||
              /\b(study\s*hall|reading\s*room|library|study\s*cabin)\b/i.test(
                `${title} ${listing.subcategory || ''}`
              );
            const hasOnlyDayResources =
              resources.length > 0 &&
              resources.every(
                (r) =>
                  r.booking_unit === 'half_day' ||
                  r.booking_unit === 'full_day'
              );
            const resolvedAsTurf = isTurf && !isStudyHall && !hasOnlyDayResources;

            const derivedUnits = new Set<BookingCapabilityUnit>();
            if (isStudyHall) {
              derivedUnits.add('hourly');
            }
            for (const r of resources) {
              if (r.booking_unit === 'hourly' || r.booking_unit === 'slot') {
                derivedUnits.add('hourly');
              } else if (r.booking_unit === 'half_day') {
                derivedUnits.add('half_day');
              } else if (r.booking_unit === 'full_day') {
                derivedUnits.add('full_day');
              }
            }
            if (derivedUnits.size === 0) {
              if (resolvedAsTurf || isStudyHall) {
                derivedUnits.add('hourly');
              } else {
                derivedUnits.add('half_day');
                derivedUnits.add('full_day');
              }
            }

            const studyPassInr = resources
              .map((r) => r.recurrence_pass_rules?.monthly_pass_inr ?? 0)
              .find((n) => n > 0);
            const unitLabel =
              resolvedAsTurf || isStudyHall || derivedUnits.has('hourly')
                ? '/hr'
                : '/day';

            nextItems.push({
              id: `${resolvedAsTurf ? 'turf' : 'hall'}-${listing.id}`,
              entityId: listing.id,
              kind: resolvedAsTurf ? 'turf' : 'hall',
              verticalGroup: resolvedAsTurf ? 'turfs' : 'halls',
              bookingUnits: Array.from(derivedUnits),
              title,
              isSample,
              categoryPill: isStudyHall
                ? 'Study Hall'
                : listing.subcategory ||
                  (resolvedAsTurf ? 'Turf & Sports' : 'Hall & Venue'),
              locality: listing.locality,
              routeLine: listing.address || listing.locality,
              priceLabel:
                isStudyHall && studyPassInr
                  ? `Pass ₹${Math.round(studyPassInr).toLocaleString('en-IN')}/mo`
                  : rate > 0
                  ? `From ₹${Math.round(rate).toLocaleString('en-IN')}${unitLabel}`
                  : resolvedAsTurf
                  ? 'Hourly Slot Booking'
                  : isStudyHall
                  ? 'Shift & Desk Pass'
                  : 'Half & Full-Day Venue',
              numericPrice: rate > 0 ? rate : 999999,
              scheduleLine: liveSlotReady
                ? isStudyHall
                  ? 'Live shift & desk seats'
                  : resolvedAsTurf
                  ? 'Live hourly availability'
                  : 'Morning · Evening · Full Day'
                : 'Direct call & enquiry',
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
              primaryCtaLabel: liveSlotReady ? 'Book Slot' : 'Call / Enquire',
              primaryHref: liveSlotReady
                ? `/listing/${encodeURIComponent(listing.id)}?book=1`
                : `/listing/${encodeURIComponent(listing.id)}#enquire`,
              mapFocusHref: `/explore?focusListing=${encodeURIComponent(listing.id)}`,
              pickNDropHref: `/explore?mode=pick_n_drop&dropoffListingId=${encodeURIComponent(listing.id)}`,
              shareUrl: liveSlotReady
                ? `/listing/${encodeURIComponent(listing.id)}?book=1`
                : `/listing/${encodeURIComponent(listing.id)}`,
              sortRank: resolvedAsTurf ? 11 : isStudyHall ? 12 : 13,
            });
          } else if (
            vert === 'hotel_stay' &&
            isHubSwitchActive(moduleSwitches, 'hotel_stays')
          ) {
            if (summary.is_accepting_bookings === false) continue;
            const hasRooms =
              resources.length > 0 ||
              Number(
                summary.active_resources_count ?? summary.room_count ?? 0
              ) > 0;
            const entitled =
              bookingEntitledSet.has(listing.id) || caps.canBookVenueOrStay;
            const liveStayReady = entitled && hasRooms;

            const rateMeta = minRatesMap.get(listing.id);
            const fallbackRate = Number(
              summary.starting_rate_inr ?? raw.price ?? 0
            );
            const nightlyRate =
              rateMeta?.rate ?? (fallbackRate > 0 ? fallbackRate : null);
            const monthlyExplicit = Number(summary.monthly_rate_inr ?? 0);
            const isPgOrMonthly = STAY_MONTHLY_PATTERN.test(
              `${title} ${listing.subcategory || ''} ${raw.short_description || ''}`
            );
            const monthlyRate =
              monthlyExplicit > 0
                ? monthlyExplicit
                : isPgOrMonthly && nightlyRate
                ? Math.round(nightlyRate * 25)
                : null;

            const stayUnits: BookingCapabilityUnit[] = [];
            if (nightlyRate || !isPgOrMonthly) stayUnits.push('nightly');
            if (monthlyRate || isPgOrMonthly) stayUnits.push('monthly');
            if (stayUnits.length === 0) stayUnits.push('nightly');

            nextItems.push({
              id: `stay-${listing.id}`,
              entityId: listing.id,
              kind: 'stay',
              verticalGroup: 'stays',
              bookingUnits: stayUnits,
              nightlyRateInr: nightlyRate,
              monthlyRateInr: monthlyRate,
              title,
              isSample,
              categoryPill: listing.subcategory || 'Stay',
              locality: listing.locality,
              routeLine: listing.address || listing.locality,
              priceLabel: nightlyRate
                ? `₹${Math.round(nightlyRate).toLocaleString('en-IN')}/night`
                : monthlyRate
                ? `₹${Math.round(monthlyRate).toLocaleString('en-IN')}/mo`
                : 'Check room rates',
              numericPrice: nightlyRate || monthlyRate || 999999,
              scheduleLine: liveStayReady
                ? 'Live room inventory'
                : 'Direct call & enquiry',
              rating: listing.rating || 4.6,
              reviewCount: listing.reviewCount || 0,
              verified: Boolean(liveStayReady || summary.is_verified),
              thumbnailUrl: img,
              phone: listing.contactPhone || null,
              hubId: listing.hub_id || null,
              entitled: liveStayReady,
              hasResources: hasRooms,
              resources,
              hasVirtualTour,
              virtualTourHref,
              primaryCtaLabel: liveStayReady ? 'Select Room' : 'Call / Enquire',
              primaryHref: `/listing/${encodeURIComponent(listing.id)}?book=1`,
              mapFocusHref: `/explore?focusListing=${encodeURIComponent(listing.id)}`,
              pickNDropHref: `/explore?mode=pick_n_drop&dropoffListingId=${encodeURIComponent(listing.id)}`,
              shareUrl: `/listing/${encodeURIComponent(listing.id)}?book=1`,
              sortRank: 12,
            });
          } else if (
            vert === 'restaurant_food' &&
            isHubSwitchActive(moduleSwitches, 'food_orders')
          ) {
            const canTable =
              caps.canReserveTable ||
              restaurantTableEnabled.has(listing.id) ||
              (caps.canOrderFood && summary.allow_table_booking === true);
            if (!canTable) continue;

            nextItems.push({
              id: `tbl-${listing.id}`,
              entityId: listing.id,
              kind: 'table',
              verticalGroup: 'tables',
              bookingUnits: ['table_slot'],
              title,
              isSample,
              categoryPill: 'Dining Table',
              locality: listing.locality,
              routeLine: listing.address || listing.locality,
              priceLabel: 'Free Table Hold',
              numericPrice: 0,
              scheduleLine: 'Lunch 12p–2:30p · Dinner 6:30p–9:30p',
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
              primaryCtaLabel: 'Reserve Table',
              primaryHref: `/listing/${encodeURIComponent(listing.id)}`,
              mapFocusHref: `/explore?focusListing=${encodeURIComponent(listing.id)}`,
              pickNDropHref: `/explore?mode=pick_n_drop&dropoffListingId=${encodeURIComponent(listing.id)}`,
              shareUrl: `/listing/${encodeURIComponent(listing.id)}`,
              sortRank: 16,
            });
          }
        }
      }

      // 4. Community Events (Bulletins category='event')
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
              weekday: 'short',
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
            bookingUnits: ['ticket'],
            title,
            isSample,
            categoryPill: 'Community Event',
            locality: activeHubName,
            routeLine: String(raw.excerpt || `Hosted in ${activeHubName}`),
            priceLabel: 'Open Entry',
            eventEntryLabel: 'Open Entry',
            numericPrice: 0,
            scheduleLine: `${formattedDate} · 6:00 PM`,
            eventDateYmd,
            eventHour: 18,
            eventTimeLabel: '6:00 PM',
            rating: 4.8,
            reviewCount: 0,
            verified: true,
            thumbnailUrl: imgs[0] ? resolveRemoteMediaUrl(imgs[0]) : null,
            phone: null,
            hubId: activeHubId || null,
            entitled: true,
            hasResources: true,
            resources: [],
            primaryCtaLabel: 'Get Tickets',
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

  // Live counts per vertical tab
  const verticalCounts = useMemo(() => {
    const counts: Record<BookingsHubVertical, number> = {
      all: items.length,
      turfs: 0,
      stays: 0,
      travel: 0,
      halls: 0,
      tables: 0,
      events: 0,
    };
    for (const item of items) {
      counts[item.verticalGroup] += 1;
    }
    return counts;
  }, [items]);

  // Travel route/vehicle filter options (supports /vehicles?type=... AND live routes)
  const travelFilterOptions = useMemo<CustomSelectOption[]>(() => {
    const opts: CustomSelectOption[] = [
      { value: 'all', label: 'All Routes & Vehicles', triggerLabel: 'All Routes' },
      { value: 'type:bus', label: 'Inter-City Buses', triggerLabel: 'Buses' },
      { value: 'type:cruiser_sumo', label: 'Sumo & Cruisers', triggerLabel: 'Sumo/Cruiser' },
      { value: 'type:cab_sedan', label: 'Cabs & Sedans', triggerLabel: 'Cabs' },
      { value: 'type:mini_van', label: 'Mini Vans & Pickups', triggerLabel: 'Vans' },
      { value: 'type:two_wheeler', label: 'Two Wheelers', triggerLabel: '2-Wheelers' },
    ];
    const seenRoutes = new Set<string>();
    for (const item of items) {
      if (item.verticalGroup !== 'travel' || !item.routeLine) continue;
      const route = item.routeLine.trim();
      if (!route || seenRoutes.has(route)) continue;
      seenRoutes.add(route);
      if (seenRoutes.size <= 10) {
        opts.push({
          value: `route:${route}`,
          label: route,
          triggerLabel: route,
        });
      }
    }
    return opts;
  }, [items]);

  // Filtered & sorted items
  const visibleItems = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    const filtered = items.filter((item) => {
      if (activeVertical !== 'all' && item.verticalGroup !== activeVertical) {
        return false;
      }

      if (activeVertical === 'travel') {
        if (
          travelModeFilter !== 'all' &&
          item.travelMode &&
          item.travelMode !== travelModeFilter
        ) {
          return false;
        }
        if (routeOrTypeFilter !== 'all') {
          if (routeOrTypeFilter === 'type:bus' && item.kind !== 'bus') {
            return false;
          } else if (routeOrTypeFilter.startsWith('type:')) {
            const sub = routeOrTypeFilter.slice(5);
            if (item.kind !== 'vehicle' || item.vehicleSubType !== sub) {
              return false;
            }
          } else if (routeOrTypeFilter.startsWith('route:')) {
            const targetRoute = routeOrTypeFilter.slice(6);
            if ((item.routeLine || '').trim() !== targetRoute) {
              return false;
            }
          }
        }
      }

      if (activeVertical === 'events') {
        if (!isDateWithinEventsHorizon(item.eventDateYmd, eventsHorizon, todayYmd)) {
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
        const stopTokens = item.busSchedule?.route
          ? [
              ...(item.busSchedule.route.corridor_stops || []),
              ...(item.busSchedule.route.waypoints || []).map((w) => w.stop_name),
            ].join(' ')
          : Array.isArray(item.vehicleRaw?.corridor_stops)
            ? (item.vehicleRaw.corridor_stops as string[]).join(' ')
            : '';
        const hay = `${item.title} ${item.categoryPill} ${item.locality} ${item.routeLine || ''} ${item.scheduleLine} ${stopTokens}`.toLowerCase();
        if (!hay.includes(q) && !(item.busSchedule?.route && matchesCorridorSearch(item.busSchedule.route, q, ''))) {
          return false;
        }
      }
      return true;
    });

    const sorted = [...filtered];
    if (sortMode === 'lowest_price') {
      sorted.sort((a, b) => a.numericPrice - b.numericPrice);
    } else if (sortMode === 'top_rated') {
      sorted.sort((a, b) => b.rating - a.rating);
    } else {
      sorted.sort((a, b) => {
        if (a.entitled !== b.entitled) return a.entitled ? -1 : 1;
        if (a.sortRank !== b.sortRank) return a.sortRank - b.sortRank;
        return b.rating - a.rating;
      });
    }
    return sorted;
  }, [
    items,
    activeVertical,
    travelModeFilter,
    routeOrTypeFilter,
    eventsHorizon,
    todayYmd,
    localityFilter,
    hubLocalities,
    debouncedQuery,
    sortMode,
  ]);

  // Open counts per hour for Turfs Clock Filter Popover
  const openCountsByHour = useMemo(() => {
    const counts = new Map<number, number>();
    for (const h of TIMELINE_HOURS) counts.set(h, 0);
    for (const item of visibleItems) {
      if (item.kind !== 'turf' || !item.entitled) continue;
      const cells = computeItemHourlyCells(
        item,
        selectedDate,
        occupancyByResource,
        nowIst
      );
      for (const c of cells) {
        if (c.status === 'available' || c.status === 'limited') {
          counts.set(c.hour, (counts.get(c.hour) || 0) + 1);
        }
      }
    }
    return counts;
  }, [visibleItems, selectedDate, occupancyByResource, nowIst]);

  const rollingDateStrip = useMemo(
    () => buildRollingDateStrip(todayYmd, selectedDate, 7),
    [todayYmd, selectedDate]
  );

  const safeCheckOut =
    stayCheckOut > selectedDate ? stayCheckOut : addDaysToYmd(selectedDate, 1);
  const nightsCount = diffYmdDays(selectedDate, safeCheckOut);

  const myPassesCount = Math.max(
    myScheduleItems.length,
    (liveBadges.bookingsActive || 0) + (liveBadges.vehiclesActive || 0)
  );

  const hasActiveSearchFilters = Boolean(
    debouncedQuery.trim() || localityFilter !== 'all' || sortMode !== 'featured'
  );

  const getSavedItemType = (item: UnifiedScheduleItem): SavedItemType => {
    if (item.kind === 'vehicle') return 'vehicle';
    if (item.kind === 'event') return 'bulletin';
    return 'listing';
  };

  const handleToggleSave = (item: UnifiedScheduleItem) => {
    void toggleSave(getSavedItemType(item), item.entityId);
  };

  const handleSelectSingleDate = (ymd: string) => {
    setSelectedDate(ymd);
    if (stayCheckOut <= ymd) {
      setStayCheckOut(addDaysToYmd(ymd, 1));
    }
  };

  const handleSelectStayRange = (checkInYmd: string, checkOutYmd: string) => {
    setSelectedDate(checkInYmd);
    setStayCheckOut(
      checkOutYmd > checkInYmd ? checkOutYmd : addDaysToYmd(checkInYmd, 1)
    );
  };

  return (
    <div className="min-h-dvh w-full overflow-x-clip bg-[var(--ps-bg)] text-[var(--ps-text)]">
      {/* SLEEK 2-ROW STICKY COMMAND HEADER */}
      <div className="sticky top-[var(--header-visible-height,56px)] z-30 border-b border-[var(--ps-border)] bg-[var(--ps-surface)]/95 backdrop-blur-md transition-[top] duration-300 ease-out">
        <div className="mx-auto max-w-6xl px-3 sm:px-5">
          {/* ROW 1: 6-Vertical Tabs + Separated Right Utility Cluster (My Passes + Search) */}
          <div className="flex items-center gap-2 py-2">
            <div
              role="tablist"
              aria-label="Booking categories"
              className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overscroll-contain pr-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {VERTICAL_TABS.map((tab) => {
                const count = verticalCounts[tab.id];
                const isActive = activeVertical === tab.id;
                const isEmpty = !isLoading && tab.id !== 'all' && count === 0;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveVertical(tab.id)}
                    className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border px-2.5 lg:px-3 text-xs font-extrabold transition ${
                      isActive
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                        : isEmpty
                        ? 'border-transparent bg-transparent text-[var(--ps-text-muted)] opacity-50 hover:opacity-80'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-text)]/35'
                    }`}
                  >
                    {getTabIcon(tab.id)}
                    <span>{tab.label}</span>
                    {count > 0 && (
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-black leading-none ${
                          isActive
                            ? 'bg-black/15 text-[var(--ps-accent-fg)] dark:bg-white/15'
                            : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Separated Right Utility Cluster */}
            <div className="flex shrink-0 items-center gap-1.5 border-l border-[var(--ps-border)] pl-2">
              {user?.id && (
                <button
                  type="button"
                  onClick={() => setShowMyPasses((prev) => !prev)}
                  aria-expanded={showMyPasses}
                  className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-extrabold transition ${
                    showMyPasses
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-text)]/35'
                  }`}
                >
                  <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">My Passes</span>
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-md bg-black/10 px-1 text-[10px] font-black dark:bg-white/15">
                    {myPassesCount}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowSearchBar((prev) => !prev)}
                aria-label="Toggle search and filters"
                aria-expanded={showSearchBar}
                className={`relative flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl border transition ${
                  showSearchBar || hasActiveSearchFilters
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-text)]/35'
                }`}
              >
                {showSearchBar ? (
                  <X className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Search className="h-4 w-4" aria-hidden="true" />
                )}
                {!showSearchBar && hasActiveSearchFilters && (
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-500" />
                )}
              </button>
            </div>
          </div>

          {/* ROW 2: CONTEXT-ADAPTIVE TIME BAR (Strictly Changes Per Active Tab) */}
          <div className="flex items-center gap-2 border-t border-[var(--ps-border)]/70 py-2">
            {/* ALL: 7-day rolling strip + Calendar button */}
            {activeVertical === 'all' && (
              <>
                <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {rollingDateStrip.map((day) => {
                    const isActive = day.ymd === selectedDate;
                    return (
                      <button
                        key={day.ymd}
                        type="button"
                        onClick={() => handleSelectSingleDate(day.ymd)}
                        className={`inline-flex min-h-[38px] shrink-0 items-center rounded-xl border px-3 text-xs font-extrabold transition ${
                          isActive
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-text)]/35'
                        }`}
                      >
                        {day.topLabel}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => setCalendarModal({ open: true, mode: 'single' })}
                  aria-label="Open calendar to jump to any date"
                  className="flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
                >
                  <CalendarDays className="h-4 w-4" aria-hidden="true" />
                </button>
              </>
            )}

            {/* TURFS: 7-day strip + single Time-of-Day clock chip + Calendar icon */}
            {activeVertical === 'turfs' && (
              <>
                <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {rollingDateStrip.map((day) => {
                    const isActive = day.ymd === selectedDate;
                    return (
                      <button
                        key={day.ymd}
                        type="button"
                        onClick={() => handleSelectSingleDate(day.ymd)}
                        className={`inline-flex min-h-[38px] shrink-0 items-center rounded-xl border px-2.5 text-xs font-extrabold transition ${
                          isActive
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-text)]/35'
                        }`}
                      >
                        {day.topLabel}
                      </button>
                    );
                  })}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <BookingsClockFilterPopover
                    value={timeWindow}
                    onChange={setTimeWindow}
                    openCountsByHour={openCountsByHour}
                  />
                  <button
                    type="button"
                    onClick={() => setCalendarModal({ open: true, mode: 'single' })}
                    aria-label="Pick another turf date"
                    className="flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
                  >
                    <CalendarDays className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </>
            )}

            {/* STAYS: Check-in → Check-out Range Pill + Compact Guests Stepper */}
            {activeVertical === 'stays' && (
              <div className="flex w-full items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setCalendarModal({ open: true, mode: 'range' })}
                  className="inline-flex min-h-[40px] min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 text-left text-xs font-extrabold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] sm:max-w-xs"
                >
                  <CalendarDays className="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
                  <span className="truncate">
                    {formatShortRangeDates(selectedDate, safeCheckOut)}
                  </span>
                  <span className="ml-auto shrink-0 rounded-md bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-black text-[var(--ps-text-muted)]">
                    {nightsCount}n
                  </span>
                </button>

                <div className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5">
                  <button
                    type="button"
                    onClick={() => setGuestsCount((g) => Math.max(1, g - 1))}
                    aria-label="Decrease guests"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text)] hover:bg-[var(--ps-surface)]"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="inline-flex items-center gap-1 px-1 text-xs font-extrabold text-[var(--ps-text)]">
                    <Users className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
                    {guestsCount}
                    <span className="hidden xs:inline">
                      Guest{guestsCount === 1 ? '' : 's'}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setGuestsCount((g) => Math.min(12, g + 1))}
                    aria-label="Increase guests"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text)] hover:bg-[var(--ps-surface)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* TRAVEL: 7-day strip + Scheduled|Charter pill + Route/Vehicle filter */}
            {activeVertical === 'travel' && (
              <div className="flex w-full items-center gap-1.5 overflow-x-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {rollingDateStrip.slice(0, 5).map((day) => {
                  const isActive = day.ymd === selectedDate;
                  return (
                    <button
                      key={day.ymd}
                      type="button"
                      onClick={() => handleSelectSingleDate(day.ymd)}
                      className={`inline-flex min-h-[38px] shrink-0 items-center rounded-xl border px-2.5 text-xs font-extrabold transition ${
                        isActive
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-text)]/35'
                      }`}
                    >
                      {day.topLabel}
                    </button>
                  );
                })}

                <div className="inline-flex shrink-0 items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-0.5">
                  {(['all', 'scheduled', 'charter'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setTravelModeFilter(mode)}
                      className={`min-h-[32px] rounded-lg px-2.5 text-[11px] font-extrabold capitalize transition ${
                        travelModeFilter === mode
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>

                <div className="w-[140px] shrink-0">
                  <CustomSelectModal
                    label="Route or Vehicle"
                    hideLabel
                    value={routeOrTypeFilter}
                    onChange={setRouteOrTypeFilter}
                    options={travelFilterOptions}
                    triggerClassName="!min-h-[38px] !h-[38px] !rounded-xl !px-2.5 !text-xs !font-bold"
                  />
                </div>
              </div>
            )}

            {/* HALLS: Month Date Picker Pill + Any | Half-Day | Full-Day */}
            {activeVertical === 'halls' && (
              <div className="flex w-full items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setCalendarModal({ open: true, mode: 'single' })}
                  className="inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 text-xs font-extrabold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
                >
                  <CalendarDays className="h-4 w-4 opacity-75" aria-hidden="true" />
                  <span>{formatNavigatorDate(selectedDate)}</span>
                </button>

                <div className="inline-flex items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-0.5">
                  {(
                    [
                      { id: 'any', label: 'Any' },
                      { id: 'half_day', label: 'Half-Day' },
                      { id: 'full_day', label: 'Full-Day' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setHallDuration(opt.id)}
                      className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-extrabold transition ${
                        hallDuration === opt.id
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* TABLES: Today | Tomorrow | Date + Meal chip + Guests stepper */}
            {activeVertical === 'tables' && (
              <div className="flex w-full items-center gap-1.5 overflow-x-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <div className="inline-flex shrink-0 items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-0.5">
                  <button
                    type="button"
                    onClick={() => handleSelectSingleDate(todayYmd)}
                    className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-extrabold transition ${
                      selectedDate === todayYmd
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectSingleDate(tomorrowYmd)}
                    className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-extrabold transition ${
                      selectedDate === tomorrowYmd
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    Tomorrow
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalendarModal({ open: true, mode: 'single' })}
                    className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-extrabold transition ${
                      selectedDate !== todayYmd && selectedDate !== tomorrowYmd
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    <CalendarDays className="h-3 w-3" aria-hidden="true" />
                    {selectedDate !== todayYmd && selectedDate !== tomorrowYmd
                      ? formatNavigatorDate(selectedDate)
                      : 'Date'}
                  </button>
                </div>

                <div className="inline-flex shrink-0 items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-0.5">
                  {(
                    [
                      { id: 'any', label: 'All' },
                      { id: 'lunch', label: 'Lunch' },
                      { id: 'dinner', label: 'Dinner' },
                    ] as const
                  ).map((meal) => (
                    <button
                      key={meal.id}
                      type="button"
                      onClick={() => setTableMealBand(meal.id)}
                      className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-extrabold transition ${
                        tableMealBand === meal.id
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {meal.label}
                    </button>
                  ))}
                </div>

                <div className="ml-auto inline-flex min-h-[38px] shrink-0 items-center gap-0.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1">
                  <button
                    type="button"
                    onClick={() => setGuestsCount((g) => Math.max(1, g - 1))}
                    aria-label="Decrease dining guests"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text)] hover:bg-[var(--ps-surface)]"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="inline-flex items-center gap-1 px-1 text-xs font-extrabold text-[var(--ps-text)]">
                    <Users className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
                    {guestsCount}
                  </span>
                  <button
                    type="button"
                    onClick={() => setGuestsCount((g) => Math.min(16, g + 1))}
                    aria-label="Increase dining guests"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text)] hover:bg-[var(--ps-surface)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* EVENTS: Upcoming | This Week | This Month (Zero hourly/clock controls) */}
            {activeVertical === 'events' && (
              <div className="flex w-full items-center gap-1.5 overflow-x-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {(
                  [
                    { id: 'upcoming', label: 'Upcoming' },
                    { id: 'this_week', label: 'This Week' },
                    { id: 'this_month', label: 'This Month' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setEventsHorizon(opt.id)}
                    className={`inline-flex min-h-[38px] shrink-0 items-center rounded-xl border px-3.5 text-xs font-extrabold transition ${
                      eventsHorizon === opt.id
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-text)]/35'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* EXPANDABLE INLINE SEARCH + LOCALITY + SORT BAR (Revealed on Search Tap) */}
          <AnimatePresence initial={false}>
            {showSearchBar && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="overflow-hidden border-t border-[var(--ps-border)]/70"
              >
                <div className="grid grid-cols-1 gap-2 py-2.5 sm:grid-cols-[1fr_180px_140px]">
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Search turfs, stays, buses, halls, tables..."
                      className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] pl-9 pr-9 text-xs font-semibold text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                    {searchInput && (
                      <button
                        type="button"
                        onClick={() => setSearchInput('')}
                        aria-label="Clear search"
                        className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <LocalityTreeSelect
                    value={localityFilter}
                    onChange={setLocalityFilter}
                    includeAllOption
                    allOptionValue="all"
                    allOptionLabel="All Localities"
                    compact
                    hideLabel
                    label="Locality"
                  />

                  <CustomSelectModal
                    label="Sort"
                    hideLabel
                    value={sortMode}
                    onChange={(v) => setSortMode((v as SortMode) || 'featured')}
                    options={SORT_OPTIONS}
                    triggerClassName="!min-h-[44px] !h-11 !rounded-xl !text-xs !font-bold"
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* SLIM SLIDE-DOWN MY PASSES DRAWER (Signed-in Users Only) */}
          <AnimatePresence initial={false}>
            {user?.id && showMyPasses && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="overflow-hidden border-t border-[var(--ps-border)]/70"
              >
                <div className="py-2.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Active Passes &amp; Upcoming Bookings
                    </span>
                    <Link
                      href="/activity"
                      className="inline-flex items-center gap-1 text-xs font-extrabold text-[var(--ps-accent)] hover:underline"
                    >
                      All QR Passes
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </div>

                  {isLoadingMySchedule ? (
                    <div className="flex gap-2 overflow-hidden">
                      <div className="dd-shimmer h-14 w-56 rounded-xl" />
                      <div className="dd-shimmer h-14 w-56 rounded-xl" />
                    </div>
                  ) : myScheduleItems.length === 0 ? (
                    <p className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 px-3 py-2.5 text-xs font-medium text-[var(--ps-text-muted)]">
                      No upcoming confirmed passes yet. Tap any slot or departure below to book instantly.
                    </p>
                  ) : (
                    <div className="flex items-center gap-2 overflow-x-auto pb-0.5 overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                      {myScheduleItems.map((pass) => (
                        <Link
                          key={pass.id}
                          href={pass.href}
                          className="flex min-w-[220px] max-w-[260px] shrink-0 items-center justify-between gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 py-2 transition hover:border-[var(--ps-accent)]"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-extrabold text-[var(--ps-text)]">
                              {pass.title}
                            </p>
                            <p className="truncate text-[11px] font-medium text-[var(--ps-text-muted)]">
                              {pass.whenLabel} · {pass.subtitle}
                            </p>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2 py-1 text-[10px] font-black text-[var(--ps-accent-fg)]">
                            <QrCode className="h-3 w-3" aria-hidden="true" />
                            QR
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* MAIN CONTENT GRID WITH GENEROUS BOTTOM CLEARANCE */}
      <div className="mx-auto max-w-6xl px-3 pb-36 pt-4 sm:px-5 sm:pb-28">
        {user?.id && showMyPasses && (
          <section
            aria-label="My Boarding Passes and Bookings"
            className="mb-6 rounded-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 shadow-xs"
          >
            <div className="mb-3 flex items-center justify-between gap-3 border-b border-[var(--ps-border)]/70 pb-3">
              <div className="flex items-center gap-2 min-w-0">
                <Ticket className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
                <span className="truncate text-sm font-black text-[var(--ps-text)]">
                  My Passes &amp; Boarding OTPs
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowMyPasses(false)}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hide Passes</span>
              </button>
            </div>
            <MyTicketsPassesTab />
          </section>
        )}

        {errorMessage && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs font-bold text-rose-700 dark:text-rose-300">
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => void loadBookingsData()}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-rose-500/40 px-3 text-xs font-extrabold"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        )}

        {isLoading ? (
          <BookingsGridSkeleton />
        ) : visibleItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-6 py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]">
              <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="mt-3 text-base font-black text-[var(--ps-text)]">
              No matching bookings found
            </h2>
            <p className="mt-1 max-w-sm text-xs font-medium text-[var(--ps-text-muted)]">
              Try switching to another category, picking a different date, or clearing active filters.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {activeVertical !== 'all' && (
                <button
                  type="button"
                  onClick={() => setActiveVertical('all')}
                  className="inline-flex min-h-[42px] items-center rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-extrabold text-[var(--ps-accent-fg)]"
                >
                  View All Categories
                </button>
              )}
              {(hasActiveSearchFilters ||
                travelModeFilter !== 'all' ||
                routeOrTypeFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedQuery('');
                    setLocalityFilter('all');
                    setSortMode('featured');
                    setTravelModeFilter('all');
                    setRouteOrTypeFilter('all');
                    setTimeWindow({ band: 'all', startHour: 6, endHour: 23 });
                    setHallDuration('any');
                    setTableMealBand('any');
                    setEventsHorizon('upcoming');
                  }}
                  className="inline-flex min-h-[42px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-4 text-xs font-extrabold text-[var(--ps-text)]"
                >
                  Reset Filters
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
            {visibleItems.map((item) => (
              <BookingListingCard
                key={item.id}
                item={item}
                selectedDate={selectedDate}
                stayCheckOut={safeCheckOut}
                guestsCount={guestsCount}
                timeWindow={timeWindow}
                hallDuration={hallDuration}
                tableMealBand={tableMealBand}
                tableCustomHour={tableCustomHour}
                occupancyByResource={occupancyByResource}
                nowIst={nowIst}
                isSaved={isSaved(getSavedItemType(item), item.entityId)}
                onToggleSave={handleToggleSave}
                onDirectBook={(req) => setBookingRequest(req)}
                onJumpToDate={handleSelectSingleDate}
                onOpenVenueCalendar={(venueItem, resourceId) =>
                  setCalendarModal({
                    open: true,
                    mode: 'venue_calendar',
                    venueItem,
                    venueResourceId: resourceId ?? null,
                  })
                }
              />
            ))}
          </div>
        )}
      </div>

      {/* CUSTOM MONTH DATE / STAY RANGE / PER-VENUE AVAILABILITY CALENDAR MODAL */}
      <BookingsDatePickerModal
        open={calendarModal.open}
        mode={calendarModal.mode}
        selectedDate={selectedDate}
        checkOutDate={safeCheckOut}
        venueItem={calendarModal.venueItem ?? null}
        venueResourceId={calendarModal.venueResourceId ?? null}
        occupancyByResource={occupancyByResource}
        nowIst={nowIst}
        onClose={() => setCalendarModal((prev) => ({ ...prev, open: false }))}
        onSelectDate={handleSelectSingleDate}
        onSelectRange={handleSelectStayRange}
        onPickVenueDate={(venueItem, ymd, resourceId) => {
          handleSelectSingleDate(ymd);
          if (venueItem.entitled) {
            setBookingRequest({
              item: venueItem,
              dateYmd: ymd,
              checkOutYmd:
                venueItem.kind === 'stay' ? addDaysToYmd(ymd, 1) : null,
              guests: guestsCount,
              resourceId: resourceId ?? venueItem.resources[0]?.id ?? null,
            });
          }
        }}
      />

      {/* DIRECT IN-PAGE BOOKING SHEET */}
      <DirectBookingSheet
        request={bookingRequest}
        occupancyByResource={occupancyByResource}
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
