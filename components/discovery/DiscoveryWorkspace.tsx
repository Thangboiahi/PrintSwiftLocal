'use client';

import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Map as GoogleMap,
  Marker as LegacyMarker,
  useMap,
} from '@vis.gl/react-google-maps';
import { MarkerClusterer, type Marker } from '@googlemaps/markerclusterer';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowUpDown,
  BedDouble,
  Bookmark,
  Briefcase,
  Building2,
  Bus,
  Calendar,
  CalendarDays,
  Car,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Coffee,
  Compass,
  Copy,
  Crosshair,
  Expand,
  Filter,
  Globe,
  GripVertical,
  HeartPulse,
  Home,
  Landmark,
  List,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  Navigation,
  Package,
  PanelRightOpen,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  Sparkles,
  Star,
  Trophy,
  Truck,
  UserCheck,
  Users,
  UtensilsCrossed,
  Wrench,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  formatIndianPropertyPrice,
  getApproximatePinCoords,
} from '@/lib/real-estate/helpers';
import {
  getVerticalRankingBoost,
  isOfficialPrintSwiftListing,
  inferVerticalFromAttributes,
  isRealEstateBoostActive,
  matchesCrossVerticalSearch,
  matchesVerticalAttributeFilter,
  type ExploreVerticalFilter,
} from '@/lib/verticals/filter-catalog';
import { isValidListingVertical } from '@/lib/verticals/types';
import { isListingOpenNowIST } from '@/lib/hours/daywise';
import { resolveListingVertical } from '@/components/verticals/MapCardRegistry';
import { PromoBannerSlot } from '@/components/ui/PromoBannerSlot';
import { AppBrandLoader } from '@/components/ui/AppBrandLoader';
import { getIconByKey } from '@/lib/icons/registry';
import {
  collectHierarchicalCategoryDescendantFilter,
  getCategoryBreadcrumbPath,
  resolveEffectiveCategoryAccentColor,
  resolveEffectiveCategoryIconKey,
} from '@/lib/taxonomy/categories';
import type { NestedCategoryNode } from '@/lib/config/types';
import {
  buildCategoryPinSvgIcon,
  buildClusterBadgeSvgIcon,
  buildPricePillSvgIcon,
  buildRouteBadgeSvgIcon,
  resolveListingBadgeIcon,
  toSvgDataUri,
  type EncodedSvgMarkerIcon,
} from '@/lib/map/category-pin-icons';
import {
  findLocalityNode,
  formatLocalityBreadcrumb,
  matchesLocalityFilter,
  matchesLocalityKeyword,
  normalizeLocalityNodes,
  resolveLocalityCoordinates,
} from '@/lib/geography/localityTree';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import {
  CATEGORY_LABELS,
  PROPERTY_TYPE_LABELS,
  ResponsiveLayoutProfileResult,
  applyDrawnGeometryToListingDraft,
  calculateCircleMetrics,
  calculateDistanceMeters,
  calculateLineSegmentsMeters,
  calculatePolygonMetrics,
  canUserCreateListingFromGeometry,
  clampSplitListingPercentage,
  computeClusterExpansionCamera,
  computeClusterSummary,
  computeDefaultViewportBounds,
  filterDiscoveryListings,
  formatArea,
  getAreaUnitSymbol,
  getListingNumericPrice,
  getListingPriceLabel,
  hasMeaningfulViewportChange,
  hasValidListingCoordinates,
  isPointInViewport,
  resolveResponsiveLayoutProfile,
  resolveSelectedListingOverlayLayout,
  shouldShowPlotAndBoundary,
} from '@/lib/rules';
import { generateCoverImageDataUri } from '@/lib/media-generator';
import {
  DEFAULT_FALLBACK_MAP_ID,
  PRINTSWIFT_MIDNIGHT_DISCOVERY_STYLE,
  PRINTSWIFT_NEUTRAL_DISCOVERY_STYLE,
  resolveCloudMapConfiguration,
  sanitizeMapId,
} from '@/lib/map-cloud-styles';
import { CHURACHANDPUR_LOCALITIES, CHURACHANDPUR_SAMPLE_CENTER } from '@/lib/seed-data';
import {
  useAppStore,
  useExploreMapPreset,
  useRealEstateMode,
  useSimpleMode,
  setMapStatusStore,
} from '@/lib/store';
import { clearAppStatus, setAppStatus } from '@/lib/hooks/useAppStatus';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { fetchHideSampleDataFlag } from '@/lib/supabase/platform-settings';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import type { VehicleListingRecord } from '@/lib/payments/types';
import {
  isPrintProfileBusyPaused,
  isPrintingDigitalCategorySlug,
  matchesPrintCapabilityFilter,
  normalizeClientPrintProfile,
  PRINT_CAPABILITY_FILTER_OPTIONS,
  type PrintCapabilityFilterKey,
  type PrintProfileBadgeSummary,
} from '@/lib/print-orders/client-helpers';
import {
  fetchPublishedCivicListings,
  fetchPublishedListings,
  mapRowToListing,
  normalizeListingCoordinates,
  type SupabaseListingRow,
} from '@/lib/supabase/listings';
import {
  AreaUnit,
  DiscoverySearchScope,
  DiscoverySortOption,
  DrawnShape,
  LatLngPoint,
  Listing,
  ListingCategory,
  MapAppearanceVariant,
  MapToolbarPosition,
  MapViewportBounds,
  MobileSheetState,
  PropertyType,
  ResponsiveLayoutProfile,
} from '@/lib/types';
import {
  ListingThumbnail,
  SelectedListingCard,
  SelectedVehiclePreviewCard,
} from './SelectedListingCard';
import { ListingSummarySheetActionsContext } from './ListingSummarySheetShell';
import { buildInAppDirectionsUrl } from '@/lib/map/directions';
import { formatShortIstDate, getTodayIstYmd } from '@/lib/bookings/client-helpers';
import { isDepartureInPastIst } from '@/lib/bookings/schedule-time';
import { toast } from '@/components/ui/ToastProvider';
import {
  formatClockTime12h,
  normalizeBusRoutePoints,
  normalizeBusRouteWaypoints,
  normalizeSeatMatrix,
  type BusRouteRecord,
  type BusScheduleRecord,
  type BusVehicleCategory,
  type SeatPricingMode,
} from '@/lib/bookings/bus-types';

const LazyBusSeatBookingModal = dynamic(
  () =>
    import('@/components/verticals/bookings/BusSeatBookingModal').then(
      (m) => m.BusSeatBookingModal
    ),
  { ssr: false }
);
import { ListingFeed } from '@/components/listings/ListingFeed';
import { InteractiveVectorMap } from '@/components/shared/InteractiveVectorMap';
import {
  EmptyState,
  ErrorState,
} from '@/components/shared/StateFeedback';
import { SkeletonCardList } from '@/components/shared/SkeletonCard';
import {
  isTopmostActiveModal,
  useModalFocusManagement,
} from '@/components/shared/ThemeSettingsModal';
import { FloatingMapToolbar } from './FloatingMapToolbar';
import { DraggablePickNDropHandle } from './DraggablePickNDropHandle';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  VehicleStandDrawer,
  type StandDrawerVehicle,
} from '@/components/vehicles/VehicleStandDrawer';
import { BrandStatusLogo } from '@/components/ui/BrandStatusLogo';
import { ActiveDrawTool, DrawMeasureToolbox } from './DrawMeasureToolbox';
import { MapActivityStatus } from '@/components/shared/GlobalStatusPill';
import {
  GeolocationPrompt,
  YouAreHereMarker,
  getSavedGeolocationPreference,
} from './GeolocationPrompt';
import { LocationPickerModal } from '@/components/map/LocationPickerModal';
import {
  MAP_SETTINGS_COOKIE_NAME,
  STORAGE_KEY_MAP_PROMPT_DISMISSED,
  parseMapSettings,
} from '@/lib/map-settings';
import { CategoryPillIcon, FilterBar } from './FilterBar';
import { MapCardRegistry } from '@/components/verticals/MapCardRegistry';
import { SummaryModalRegistry } from '@/components/verticals/SummaryModalRegistry';
import {
  RouteEstimateSummary,
  RouteRenderer,
  buildLamkaRoadRoutePath,
} from './RouteRenderer';
import {
  LiveNavigationHud,
  LiveNavigationMapLayer,
  type NavigationCameraMode,
  type NavMapStyleId,
} from './LiveNavigationHud';
import {
  requestCompassPermissionSafe,
  useNavigationHeading,
} from '@/hooks/useNavigationHeading';
import {
  LiveTrackingMapLayer,
  LiveTrackingOverlay,
  type LiveTrackingPayload,
} from './LiveTrackingOverlay';
import {
  buildStepsFromPath,
  computeBearingDegrees,
  computeRouteForwardBearing,
  estimateEtaSeconds,
  haversineDistanceMeters,
  parseTrackQueryParam,
  type ActiveNavigationSession,
  type LiveTrackingEntityType,
  type NavigationTravelMode,
} from '@/lib/map/live-navigation';
import { useLiveTelemetryBroadcaster } from '@/hooks/useLiveTelemetryBroadcaster';
import {
  FilterDrawerModal,
  PRICE_RANGE_LABELS,
  PriceRangeFilterOption,
} from './FilterDrawerModal';
import {
  ExploreUnifiedSheet,
  type ExploreSheetSize,
} from './ExploreUnifiedSheet';
import { ExploreRouteMapLayer } from './ExploreRouteMapLayer';
import { UniversalActionHostOverride } from '@/components/actions/UniversalActionProvider';
import { getUniversalActionSubtitle } from '@/components/actions/action-icons';
import type { UniversalActionTarget } from '@/lib/discovery/listing-actions';
import type { UnifiedBookingLiveSummary } from '@/components/bookings/UnifiedBookingFlow';
import { PickNDropCrosshairPicker } from '@/components/pickndrop/PickNDropCrosshairPicker';
import {
  PickNDropRouteLayer,
  type PickNDropRouteMetrics,
} from '@/components/pickndrop/PickNDropRouteLayer';
import {
  resolveListingLiveCapabilities,
  toLightweightLogoSrc,
} from '@/lib/verticals/capabilities';
import {
  MapLongPressMenu,
  type MapLongPressTarget,
} from './MapLongPressMenu';
import {
  MapJourneyStudio,
  type JourneyTabMode,
  type JourneyTravelMode,
  type JourneyTurnStep,
} from './MapJourneyStudio';
import {
  RealEstateZoomPolygonsLayer,
  extractExactRealEstatePolygon,
  fitMapToPlotPolygon,
} from './RealEstateZoomPolygonsLayer';
import { MapLayerModeController } from './MapLayerModeController';
import { RealEstateEssentialsOverlayLayer } from './RealEstateEssentialsOverlayLayer';
import {
  MAP_LAYER_MODE_STORAGE_KEY,
  isMapLayerMode,
  type MapLayerMode,
} from '@/lib/maps/layer-mode';
import {
  formatListingPrice as formatPlotPriceLabel,
  PRICE_ON_REQUEST_LABEL,
} from '@/lib/verticals/listing-vertical-config';
import {
  patchPickNDropDraft,
  readPickNDropDraft,
  resolveCoordinateLocalityAsync,
  resolveInstantCoordinateLabel,
  type CustomMapMarker,
} from '@/lib/pick-n-drop/draft-context';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import {
  HIGH_ACCURACY_GPS_OPTIONS,
  resolveClientPointToLatLng,
  resolvePixelOffsetLatLng,
  roundCoord,
} from '@/lib/maps/coordinates';
import {
  clampDeepLinkZoom,
  DEEP_LINK_ZOOM_MAX,
  DEEP_LINK_ZOOM_MIN,
} from '@/lib/maps/deep-link-zoom';
import type {
  DeliveryServiceMode,
  DeliveryTripType,
  PickNDropPoint,
} from '@/lib/pick-n-drop/types';
import { FLOATING_DOCK_SYNC_EVENT } from '@/lib/map/floating-dock';

const CATEGORY_COLORS: Record<
  ListingCategory,
  { bg: string; border: string; text: string }
> = {
  business: { bg: '#0284c7', border: '#075985', text: '#ffffff' },
  service: { bg: '#7c3aed', border: '#4c1d95', text: '#ffffff' },
  real_estate: { bg: '#059669', border: '#064e3b', text: '#ffffff' },
  sports: { bg: '#ea580c', border: '#9a3412', text: '#ffffff' },
  public_place: { bg: '#dc2626', border: '#991b1b', text: '#ffffff' },
};

const DEFAULT_CATEGORY_COLOR = {
  bg: '#3b82f6',
  border: '#1d4ed8',
  text: '#ffffff',
};

type ExploreVehicleRow = VehicleListingRecord & {
  vehicle_reg_no?: string | null;
  available_seats?: number | null;
  destination_hub_ids?: string[] | null;
  features?: string[] | null;
  category_id?: string | null;
  subcategory_id?: string | null;
  vehicle_category?: string | null;
  resolvedCategoryLabel?: string | null;
  liveCorridorLabel?: string | null;
  livePinCorridorLabel?: string | null;
  liveRouteId?: string | null;
  liveRouteDistanceKm?: number | null;
  liveMinFareInr?: number | null;
  nextDepartureLabel?: string | null;
  nextScheduleId?: string | null;
  openSeatsCount?: number | null;
  homePickupEnabled?: boolean;
  corridorDestinations?: string[];
  seatPricingMode?: 'per_seat' | 'per_person';
};

type ExploreDirectoryListing = Listing & {
  entityKind?: 'listing' | 'vehicle';
  detailHref?: string;
  price?: number;
  vehicleData?: ExploreVehicleRow;
};

const EXPLORE_VEHICLE_CATEGORY_LABELS: Record<string, string> = {
  ac_bus: 'AC Coach Bus',
  non_ac_bus: 'Intercity Bus',
  semi_sleeper: 'Semi-Sleeper Bus',
  sumo_cruiser: 'Intercity Sumo',
  winger_van: 'Winger / Traveller',
  bolero_4wd: 'Bolero 4WD',
  cab_sedan: 'Cab / Sedan',
  two_wheeler: 'Two-Wheeler',
  per_seat: 'Per-Seat Scheduled',
  full_vehicle: 'Private Charter',
  both: 'Scheduled & Charter',
};

function isExploreBusVehicle(veh: ExploreVehicleRow | null | undefined): boolean {
  if (!veh) return false;
  const cat = String(veh.vehicle_category || '').toLowerCase();
  if (cat === 'ac_bus' || cat === 'non_ac_bus' || cat === 'semi_sleeper') {
    return true;
  }
  if (Number(veh.total_seats || 0) >= 14) return true;
  const hay = `${veh.title || ''} ${veh.resolvedCategoryLabel || ''}`.toLowerCase();
  return /\b(bus|coach|sleeper|volvo|traveller)\b/.test(hay);
}

function humanizeExploreVehicleCategory(
  veh: ExploreVehicleRow,
  categoryNameById?: Map<string, string>
): string {
  if (veh.subcategory_id && categoryNameById) {
    const subName = categoryNameById.get(veh.subcategory_id);
    if (subName && !/\b(mini\s*van|alto)\b/i.test(subName)) {
      return subName;
    }
  }
  const vcKey = String(veh.vehicle_category || '').trim().toLowerCase();
  if (vcKey && EXPLORE_VEHICLE_CATEGORY_LABELS[vcKey]) {
    return EXPLORE_VEHICLE_CATEGORY_LABELS[vcKey];
  }
  if (veh.category_id && categoryNameById) {
    const catName = categoryNameById.get(veh.category_id);
    if (
      catName &&
      !/\b(mini\s*van|alto)\b/i.test(catName) &&
      !/^(vehicles?\s*&\s*fleet|vehicles?|travel)$/i.test(catName.trim())
    ) {
      return catName;
    }
  }
  const t = String(veh.title || '').toLowerCase();
  if (/\b(bus|coach|sleeper|volvo)\b/.test(t) || Number(veh.total_seats || 0) >= 18) {
    return 'Intercity Bus';
  }
  if (/\b(sumo|cruiser)\b/.test(t)) return 'Intercity Sumo';
  if (/\bbolero\b/.test(t)) return 'Bolero 4WD';
  if (/\b(winger|traveller|tempo|force)\b/.test(t)) return 'Winger / Traveller';
  const modeKey = String(veh.booking_mode || '').toLowerCase();
  return EXPLORE_VEHICLE_CATEGORY_LABELS[modeKey] || 'Fleet Vehicle';
}

function isVehicleFleetListing(item: Listing | null | undefined): boolean {
  if (!item) return false;
  const ext = item as ExploreDirectoryListing;
  return (
    ext.entityKind === 'vehicle' ||
    (item.listing_vertical as string) === 'vehicle_fleet'
  );
}

function hasValidVehicleCoords(lat: unknown, lng: unknown): boolean {
  if (lat === null || lat === undefined || lng === null || lng === undefined) {
    return false;
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  return (
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    Math.abs(nLat) > 0.0001 &&
    Math.abs(nLng) > 0.0001 &&
    Math.abs(nLat) <= 90 &&
    Math.abs(nLng) <= 180
  );
}

function formatVehicleRateShort(veh: ExploreVehicleRow): string {
  const isPerSeat = veh.booking_mode === 'per_seat';
  const liveFare =
    veh.liveMinFareInr && Number(veh.liveMinFareInr) > 0
      ? Math.round(Number(veh.liveMinFareInr))
      : Array.isArray(veh.fixed_routes) &&
          veh.fixed_routes.length > 0 &&
          Number(veh.fixed_routes[0]?.fare_inr) > 0
        ? Math.round(Number(veh.fixed_routes[0].fare_inr))
        : null;
  const seatUnit = veh.seatPricingMode === 'per_person' ? 'person' : 'seat';

  if (isPerSeat) {
    if (liveFare) {
      return `From ₹${liveFare.toLocaleString('en-IN')}/${seatUnit}`;
    }
    return 'Per-Seat Scheduled';
  }
  if (veh.rate_daily_inr && Number(veh.rate_daily_inr) > 0) {
    return `₹${Math.round(Number(veh.rate_daily_inr)).toLocaleString('en-IN')}/day`;
  }
  if (veh.rate_hourly_inr && Number(veh.rate_hourly_inr) > 0) {
    return `₹${Math.round(Number(veh.rate_hourly_inr)).toLocaleString('en-IN')}/hr`;
  }
  if (veh.rate_per_km_inr && Number(veh.rate_per_km_inr) > 0) {
    return `₹${Math.round(Number(veh.rate_per_km_inr)).toLocaleString('en-IN')}/km`;
  }
  if (liveFare) {
    return `From ₹${liveFare.toLocaleString('en-IN')}/${seatUnit}`;
  }
  return 'Private Charter';
}

const DESKTOP_PANEL_OPEN_STORAGE_KEY =
  'printswift_local_desktop_panel_open_v1';
const SPLIT_PCT_STORAGE_KEY = 'printswift_local_split_pct_v1';
const PSL_LISTINGS_CACHE_PREFIX = 'psl_listings_cache_';
const PSL_MAP_STATE_PREFIX = 'psl_map_state_';
const STORAGE_KEY_AUTO_SEARCH_AREA = 'ddoodle_explore_auto_search_area_v1';

function getHubListingsCacheKey(hubSlug: string): string {
  return `${PSL_LISTINGS_CACHE_PREFIX}${(hubSlug || 'churachandpur').trim().toLowerCase()}`;
}

function readHubListingsCache(hubSlug: string): Listing[] | null {
  if (typeof window === 'undefined' || !hubSlug) return null;
  try {
    const key = getHubListingsCacheKey(hubSlug);
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.hubSlug === hubSlug.toLowerCase() &&
      Array.isArray(parsed.items) &&
      Date.now() - (parsed.cachedAt || 0) < 15 * 60 * 1000
    ) {
      const items = (parsed.items as Listing[]).filter(
        (item) =>
          item &&
          !/^f0000000-0000-4000-8000-/i.test(String(item.id || '')) &&
          !/^\s*\[sample\]/i.test(String(item.title || ''))
      );
      return items;
    }
    return null;
  } catch {
    return null;
  }
}

function writeHubListingsCache(hubSlug: string, items: Listing[]): void {
  if (typeof window === 'undefined' || !hubSlug || !Array.isArray(items)) return;
  try {
    const key = getHubListingsCacheKey(hubSlug);
    const sanitizedItems = items.slice(0, 60).map((item) => ({
      ...item,
      id: item.id,
      hub_id: item.hub_id,
      title: item.title,
      category: item.category,
      subcategory: item.subcategory,
      locality: item.locality,
      locality_id: item.locality_id,
      category_id: item.category_id,
      coordinates: item.coordinates,
      coverImage: item.coverImage,
      status: item.status,
      rating: item.rating,
      reviewCount: item.reviewCount,
      shortDescription: item.shortDescription,
    }));
    window.localStorage.setItem(
      key,
      JSON.stringify({
        hubSlug: hubSlug.toLowerCase(),
        cachedAt: Date.now(),
        items: sanitizedItems,
      })
    );
  } catch {
    // Ignore quota errors
  }
}

function getHubMapStateKey(hubSlug: string): string {
  return `${PSL_MAP_STATE_PREFIX}${(hubSlug || 'churachandpur').trim().toLowerCase()}`;
}

function readHubMapState(
  hubSlug: string
): { center: LatLngPoint; zoom: number } | null {
  if (typeof window === 'undefined' || !hubSlug) return null;
  try {
    const raw = window.localStorage.getItem(getHubMapStateKey(hubSlug));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.lat === 'number' &&
      typeof parsed.lng === 'number' &&
      !isNaN(parsed.lat) &&
      !isNaN(parsed.lng)
    ) {
      return {
        center: { lat: parsed.lat, lng: parsed.lng },
        zoom: typeof parsed.zoom === 'number' ? parsed.zoom : 14,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeHubMapState(
  hubSlug: string,
  center: LatLngPoint,
  zoom: number
): void {
  if (typeof window === 'undefined' || !hubSlug) return;
  try {
    window.localStorage.setItem(
      getHubMapStateKey(hubSlug),
      JSON.stringify({
        lat: Number(center.lat.toFixed(6)),
        lng: Number(center.lng.toFixed(6)),
        zoom: Math.round(zoom),
        updatedAt: Date.now(),
      })
    );
  } catch {
    // Ignore quota errors
  }
}

const SORT_OPTIONS: Array<{
  id: DiscoverySortOption;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: 'relevance',
    label: 'Relevance',
    shortLabel: 'Relevance',
    description: 'Featured listings & highest community relevance',
  },
  {
    id: 'distance',
    label: 'Nearest Distance',
    shortLabel: 'Distance',
    description: 'Closest to current Churachandpur map centre',
  },
  {
    id: 'rating',
    label: 'Highest Rating',
    shortLabel: 'Top Rated',
    description: 'Ordered by star rating and review count',
  },
  {
    id: 'updated',
    label: 'Recently Updated',
    shortLabel: 'Updated',
    description: 'Newest directory modifications first',
  },
  {
    id: 'price_asc',
    label: 'Price: Low to High',
    shortLabel: 'Price ↑',
    description: 'Lowest price or starting rate first',
  },
  {
    id: 'price_desc',
    label: 'Price: High to Low',
    shortLabel: 'Price ↓',
    description: 'Highest property or item price first',
  },
];

/**
 * Pass V7: Canonical Icon-Family Comparator for Smart Map Marker Deduplication.
 * Prevents redundant identical sub-category micro-badges (e.g. wrench-on-wrench,
 * building-on-building, store-on-store, printer-on-printer) on non-logo markers,
 * while preserving genuinely distinct sub-badges (e.g. Red Civic Shield + White Medical Cross,
 * Orange Restaurant + Coffee Cup for Café, Event Venue + Trophy for Sports Turf) and all logo badges.
 */
export function getIconFamily(iconKey: string): string {
  const normalized = (iconKey || '').trim().toLowerCase();
  switch (normalized) {
    case 'wrench':
    case 'service':
    case 'tool':
      return 'service';
    case 'building':
    case 'building2':
    case 'landmark':
    case 'civic':
    case 'public_place':
    case 'shield_civic':
      return 'civic';
    case 'store':
    case 'shop':
    case 'shopping_bag':
    case 'briefcase':
    case 'business':
      return 'shop';
    case 'printer':
    case 'print':
    case 'print_digital':
      return 'print';
    case 'utensils':
    case 'food':
    case 'restaurant':
    case 'restaurant_food':
      return 'food';
    case 'coffee':
    case 'cafe':
    case 'bakery':
      return 'cafe';
    case 'calendar':
    case 'venue':
    case 'booking_venue':
      return 'venue';
    case 'trophy':
    case 'sports':
      return 'sports';
    case 'medical':
    case 'heart_pulse':
    case 'hospital':
      return 'medical';
    case 'home':
    case 'real_estate':
      return 'real_estate';
    default:
      return normalized || 'generic';
  }
}

function CategoryMarkerIcon({
  category,
  className = 'w-3.5 h-3.5',
}: {
  category: ListingCategory;
  className?: string;
}) {
  switch (category) {
    case 'business':
      return <Briefcase className={className} />;
    case 'service':
      return <Wrench className={className} />;
    case 'real_estate':
      return <Home className={className} />;
    case 'sports':
      return <Trophy className={className} />;
    case 'public_place':
      return <Landmark className={className} />;
    default:
      return <Building2 className={className} />;
  }
}

function hasValidRealEstatePolygon(listing: Listing): boolean {
  if (listing.category !== 'real_estate' || !listing.realEstateDetails) {
    return false;
  }
  const re = listing.realEstateDetails;
  return (
    shouldShowPlotAndBoundary(re.propertyType, re.hasAssociatedPlot) &&
    Array.isArray(re.boundaryPolygon) &&
    re.boundaryPolygon.length >= 3
  );
}

function getPolygonCentroid(polygon: LatLngPoint[]): LatLngPoint {
  if (!polygon || polygon.length === 0) {
    return CHURACHANDPUR_SAMPLE_CENTER;
  }
  const sum = polygon.reduce(
    (acc, pt) => ({ lat: acc.lat + pt.lat, lng: acc.lng + pt.lng }),
    { lat: 0, lng: 0 }
  );
  return {
    lat: Number((sum.lat / polygon.length).toFixed(6)),
    lng: Number((sum.lng / polygon.length).toFixed(6)),
  };
}

function getRealEstatePolygonLabel(
  listing: Listing,
  areaUnit: AreaUnit
): string {
  const re = listing.realEstateDetails;
  if (!re) return listing.title;
  const parts: string[] = [];
  // v38d: never surface the stale '₹0' realEstateDetails.priceLabel — shared formatter
  // returns 'Price on Req' for price <= 0 / price_on_request.
  parts.push(formatPlotPriceLabel(listing, { compact: true }));
  if (typeof re.plotAreaSqm === 'number' && re.plotAreaSqm > 0) {
    parts.push(formatArea(re.plotAreaSqm, areaUnit));
  }
  return parts.length > 0 ? parts.join(' • ') : listing.title;
}

function padViewportBounds(
  bounds: MapViewportBounds,
  padFraction = 0.12
): MapViewportBounds {
  const latSpan = Math.max(0.002, Math.abs(bounds.north - bounds.south));
  const lngSpan = Math.max(0.002, Math.abs(bounds.east - bounds.west));
  const latPad = latSpan * padFraction;
  const lngPad = lngSpan * padFraction;
  return {
    north: Math.min(85, bounds.north + latPad),
    south: Math.max(-85, bounds.south - latPad),
    east: Math.min(180, bounds.east + lngPad),
    west: Math.max(-180, bounds.west - lngPad),
  };
}

interface MapGeometryAndViewportSyncProps {
  selectedListing: Listing | null;
  isRealEstateMode: boolean;
  filteredListings: Listing[];
  onSelectListing: (listingId: string) => void;
  drawnShapes: DrawnShape[];
  inProgressPoints: LatLngPoint[];
  selectedShapeId: string | null;
  onSelectShape: (shapeId: string) => void;
  onViewportChange: (
    bounds: MapViewportBounds,
    center: LatLngPoint,
    zoom: number,
    isUserInteraction?: boolean
  ) => void;
  recenterTrigger: number;
  isDesktopPanelOpen: boolean;
  layoutResizeKey: string;
  clusterExpansionTarget: {
    center: LatLngPoint;
    zoom: number;
    bounds: MapViewportBounds;
    seq: number;
    fitBounds?: boolean;
  } | null;
  zoomCommand: { targetZoom: number; seq: number } | null;
  defaultCenter?: LatLngPoint;
  onMapActivityStatusChange?: (status: MapActivityStatus) => void;
  onMapDragPanVisibilityChange?: (visible: boolean) => void;
  suppressNextIdleRef?: React.MutableRefObject<boolean>;
  onDebouncedMapIdle?: (cam: {
    bounds: MapViewportBounds;
    center: LatLngPoint;
    zoom: number;
  }) => void;
  onLayoutResizeBoundsSync?: (cam: {
    bounds: MapViewportBounds;
    center: LatLngPoint;
    zoom: number;
  }) => void;
  /** Listing IDs whose polygons are already drawn by RealEstateZoomPolygonsLayer */
  activeZoomPolygonIds?: Set<string>;
}

function ExploreGoogleMapRefBridge({
  mapRef,
  clientStyles,
}: {
  mapRef: React.MutableRefObject<google.maps.Map | null>;
  clientStyles?: google.maps.MapTypeStyle[] | null;
}) {
  const map = useMap();
  const lastAppliedStylesRef = useRef<{
    map: google.maps.Map;
    styles: google.maps.MapTypeStyle[];
  } | null>(null);
  useEffect(() => {
    mapRef.current = map ?? null;
    return () => {
      if (mapRef.current === map) {
        mapRef.current = null;
      }
    };
  }, [map, mapRef]);
  useEffect(() => {
    if (!map) return;
    const baseOpts = {
      clickableIcons: false,
      keyboardShortcuts: false,
      rotateControl: false,
      cameraControl: false,
    } as google.maps.MapOptions;
    map.setOptions(baseOpts);
    if (!clientStyles || clientStyles.length === 0) return;
    if (
      lastAppliedStylesRef.current?.map === map &&
      lastAppliedStylesRef.current?.styles === clientStyles
    ) {
      return;
    }
    lastAppliedStylesRef.current = { map, styles: clientStyles };
    map.setOptions({
      ...baseOpts,
      styles: clientStyles,
    });
  }, [map, clientStyles]);
  return null;
}

function MapGeometryAndViewportSync({
  selectedListing,
  isRealEstateMode,
  filteredListings,
  onSelectListing,
  drawnShapes,
  inProgressPoints,
  selectedShapeId,
  onSelectShape,
  onViewportChange,
  recenterTrigger,
  isDesktopPanelOpen,
  layoutResizeKey,
  clusterExpansionTarget,
  zoomCommand,
  defaultCenter,
  onMapActivityStatusChange,
  onMapDragPanVisibilityChange,
  suppressNextIdleRef,
  onDebouncedMapIdle,
  onLayoutResizeBoundsSync,
  activeZoomPolygonIds,
}: MapGeometryAndViewportSyncProps) {
  const map = useMap();
  const overlaysRef = useRef<
    Array<google.maps.Polygon | google.maps.Polyline | google.maps.Circle>
  >([]);
  const propPolygonsRef = useRef<
    Map<
      string,
      {
        poly: google.maps.Polygon;
        listener: google.maps.MapsEventListener | null;
      }
    >
  >(new Map());
  const onSelectListingRef = useRef(onSelectListing);
  useEffect(() => {
    onSelectListingRef.current = onSelectListing;
  }, [onSelectListing]);

  const onViewportChangeRef = useRef(onViewportChange);
  useEffect(() => {
    onViewportChangeRef.current = onViewportChange;
  }, [onViewportChange]);

  const onMapActivityStatusChangeRef = useRef(onMapActivityStatusChange);
  useEffect(() => {
    onMapActivityStatusChangeRef.current = onMapActivityStatusChange;
  }, [onMapActivityStatusChange]);

  const onMapDragPanVisibilityChangeRef = useRef(onMapDragPanVisibilityChange);
  useEffect(() => {
    onMapDragPanVisibilityChangeRef.current = onMapDragPanVisibilityChange;
  }, [onMapDragPanVisibilityChange]);

  const onDebouncedMapIdleRef = useRef(onDebouncedMapIdle);
  useEffect(() => {
    onDebouncedMapIdleRef.current = onDebouncedMapIdle;
  }, [onDebouncedMapIdle]);

  const onLayoutResizeBoundsSyncRef = useRef(onLayoutResizeBoundsSync);
  useEffect(() => {
    onLayoutResizeBoundsSyncRef.current = onLayoutResizeBoundsSync;
  }, [onLayoutResizeBoundsSync]);

  // Track last fetched/settled center+zoom so passive container resizes never trigger updating_map loops
  const lastBoundsRef = useRef<{ lat: number; lng: number; zoom: number } | null>(
    null
  );
  const programmaticMoveUntilRef = useRef<number>(0);

  // Recalculate usable Google Map dimensions when split-screen, sheet height, fullscreen, or orientation changes
  // and re-sync live bounds so Auto-mode and visible markers stay accurate after layout resize.
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.event) return;
    programmaticMoveUntilRef.current = Date.now() + 450;
    if (suppressNextIdleRef) {
      suppressNextIdleRef.current = true;
    }
    const centerBefore = map.getCenter();
    google.maps.event.trigger(map, 'resize');
    if (centerBefore) {
      map.panTo(centerBefore);
    }
    const syncTimer = setTimeout(() => {
      const b = map.getBounds();
      const c = map.getCenter();
      const z = map.getZoom() ?? 14;
      if (!b || !c) return;
      const ne = b.getNorthEast();
      const sw = b.getSouthWest();
      const cam = {
        bounds: {
          north: ne.lat(),
          south: sw.lat(),
          east: ne.lng(),
          west: sw.lng(),
        },
        center: { lat: c.lat(), lng: c.lng() },
        zoom: z,
      };
      lastBoundsRef.current = {
        lat: cam.center.lat,
        lng: cam.center.lng,
        zoom: cam.zoom,
      };
      onViewportChangeRef.current(cam.bounds, cam.center, cam.zoom, false);
      onLayoutResizeBoundsSyncRef.current?.(cam);
    }, 150);
    return () => clearTimeout(syncTimer);
  }, [map, layoutResizeKey, isDesktopPanelOpen, suppressNextIdleRef]);

  // Smooth 60fps interaction: zero setState during drag/pinch-zoom (`center_changed`, `bounds_changed`, `zoom_changed`).
  // Run viewport sync, bounds filtering, and Auto-mode fetches strictly on Google Maps `idle` (~150ms debounce).
  useEffect(() => {
    if (!map) return;
    let initialDragLat: number | null = null;
    let idleSnapDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    let hasSeededInitial = false;

    const readCamera = () => {
      const b = map.getBounds();
      const c = map.getCenter();
      const z = map.getZoom() ?? 14;
      if (!b || !c) return null;
      const ne = b.getNorthEast();
      const sw = b.getSouthWest();
      return {
        bounds: {
          north: ne.lat(),
          south: sw.lat(),
          east: ne.lng(),
          west: sw.lng(),
        },
        center: { lat: c.lat(), lng: c.lng() },
        zoom: z,
      };
    };

    const handleDragStart = () => {
      programmaticMoveUntilRef.current = 0;
      if (suppressNextIdleRef) {
        suppressNextIdleRef.current = false;
      }
      const center = map.getCenter();
      initialDragLat = center ? center.lat() : null;
      if (idleSnapDebounceTimer) {
        clearTimeout(idleSnapDebounceTimer);
        idleSnapDebounceTimer = null;
      }
    };

    const handleDragEnd = () => {
      const center = map.getCenter();
      if (center && initialDragLat !== null) {
        const deltaLat = center.lat() - initialDragLat;
        // Header pan threshold evaluated strictly on dragend
        if (Math.abs(deltaLat) > 0.012) {
          onMapDragPanVisibilityChangeRef.current?.(deltaLat > 0);
        }
      }
      initialDragLat = null;
    };

    const handleIdle = () => {
      initialDragLat = null;
      if (idleSnapDebounceTimer) {
        clearTimeout(idleSnapDebounceTimer);
        idleSnapDebounceTimer = null;
      }
      const cam = readCamera();
      if (!cam) return;
      const wasProgrammaticIdle =
        Boolean(suppressNextIdleRef?.current) ||
        Date.now() < programmaticMoveUntilRef.current;
      if (suppressNextIdleRef?.current) {
        suppressNextIdleRef.current = false;
      }
      if (!hasSeededInitial) {
        hasSeededInitial = true;
        lastBoundsRef.current = {
          lat: cam.center.lat,
          lng: cam.center.lng,
          zoom: cam.zoom,
        };
        onViewportChangeRef.current(cam.bounds, cam.center, cam.zoom, false);
        return;
      }
      if (wasProgrammaticIdle) {
        lastBoundsRef.current = {
          lat: cam.center.lat,
          lng: cam.center.lng,
          zoom: cam.zoom,
        };
        onViewportChangeRef.current(cam.bounds, cam.center, cam.zoom, false);
        return;
      }

      idleSnapDebounceTimer = setTimeout(() => {
        idleSnapDebounceTimer = null;
        const settledCam = readCamera() || cam;
        lastBoundsRef.current = {
          lat: settledCam.center.lat,
          lng: settledCam.center.lng,
          zoom: settledCam.zoom,
        };
        onViewportChangeRef.current(
          settledCam.bounds,
          settledCam.center,
          settledCam.zoom,
          true
        );
        onDebouncedMapIdleRef.current?.(settledCam);
        onMapActivityStatusChangeRef.current?.('idle');
        setMapStatusStore({ isPanning: false, isLoading: false });
        clearAppStatus();
      }, 150);
    };

    const dragStartListener = map.addListener('dragstart', handleDragStart);
    const dragEndListener = map.addListener('dragend', handleDragEnd);
    const idleListener = map.addListener('idle', handleIdle);

    const initialCam = readCamera();
    if (initialCam) {
      hasSeededInitial = true;
      lastBoundsRef.current = {
        lat: initialCam.center.lat,
        lng: initialCam.center.lng,
        zoom: initialCam.zoom,
      };
      onViewportChangeRef.current(
        initialCam.bounds,
        initialCam.center,
        initialCam.zoom,
        false
      );
    }

    return () => {
      if (idleSnapDebounceTimer) {
        clearTimeout(idleSnapDebounceTimer);
      }
      dragStartListener.remove();
      dragEndListener.remove();
      idleListener.remove();
      clearAppStatus();
    };
  }, [map, suppressNextIdleRef]);

  // Smoothly pan to selected listing without forcing an aggressive zoom-in that shrinks map bounds.
  // v38d: real-estate plots with a polygon instead fit the boundary (mobile-aware padding)
  // and cap the zoom adaptively by plot area (see fitMapToPlotPolygon).
  const prevSelectedIdRef = useRef<string | null>(null);
  const plotFitCleanupRef = useRef<(() => void) | null>(null);
  const plotFitRef = useRef<{ listingId: string; at: number } | null>(null);
  const selectedListingRef = useRef<Listing | null>(selectedListing);
  useEffect(() => {
    selectedListingRef.current = selectedListing;
  }, [selectedListing]);
  useEffect(() => {
    return () => {
      plotFitCleanupRef.current?.();
      plotFitCleanupRef.current = null;
    };
  }, []);
  /** Fits the selected plot polygon; returns false when the listing has no valid ring. */
  const fitSelectedPlot = useCallback(
    (listing: Listing): boolean => {
      if (!map) return false;
      const plotRing = extractExactRealEstatePolygon(listing);
      if (!plotRing) return false;
      plotFitCleanupRef.current?.();
      plotFitCleanupRef.current = null;
      const cleanup = fitMapToPlotPolygon(map, plotRing);
      if (!cleanup) return false;
      plotFitCleanupRef.current = cleanup;
      plotFitRef.current = { listingId: listing.id, at: Date.now() };
      programmaticMoveUntilRef.current = Date.now() + 2000;
      if (suppressNextIdleRef) {
        suppressNextIdleRef.current = true;
      }
      return true;
    },
    [map, suppressNextIdleRef]
  );
  useEffect(() => {
    if (!map) return;
    const nextId = selectedListing?.id || null;
    if (nextId && nextId !== prevSelectedIdRef.current && selectedListing) {
      prevSelectedIdRef.current = nextId;
      plotFitCleanupRef.current?.();
      plotFitCleanupRef.current = null;
      if (suppressNextIdleRef) {
        suppressNextIdleRef.current = true;
      }
      // Plot polygon → fitBounds + adaptive zoom cap; otherwise a plain pan.
      if (!fitSelectedPlot(selectedListing)) {
        programmaticMoveUntilRef.current = Date.now() + 650;
        map.panTo(selectedListing.coordinates);
      }
    } else if (!nextId) {
      prevSelectedIdRef.current = null;
    }
  }, [map, selectedListing, isDesktopPanelOpen, suppressNextIdleRef, fitSelectedPlot]);

  // Recenter trigger
  useEffect(() => {
    if (!map || recenterTrigger === 0) return;
    programmaticMoveUntilRef.current = Date.now() + 650;
    if (suppressNextIdleRef) {
      suppressNextIdleRef.current = true;
    }
    const target = defaultCenter || CHURACHANDPUR_SAMPLE_CENTER;
    lastBoundsRef.current = { lat: target.lat, lng: target.lng, zoom: 14 };
    map.panTo(target);
    map.setZoom(14);
  }, [map, recenterTrigger, defaultCenter, suppressNextIdleRef]);

  // Cluster expansion and quick zoom to item camera sync (fluid panTo + setZoom)
  const prevClusterSeqRef = useRef<number>(0);
  useEffect(() => {
    if (!map || !clusterExpansionTarget) return;
    if (clusterExpansionTarget.seq === prevClusterSeqRef.current) return;
    prevClusterSeqRef.current = clusterExpansionTarget.seq;
    // v38d: centre-on-listing / zoom-to-item requests for the selected plot use the
    // polygon fit (+ adaptive zoom cap) instead of a flat panTo + setZoom that would
    // undo the fit performed by the selection effect above.
    const selectedForPlot = selectedListingRef.current;
    const plotRing = selectedForPlot
      ? extractExactRealEstatePolygon(selectedForPlot)
      : null;
    if (selectedForPlot && plotRing) {
      const near = (a: LatLngPoint, b: LatLngPoint) =>
        Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lng - b.lng) < 1e-5;
      const lats = plotRing.map((pt) => pt.lat);
      const lngs = plotRing.map((pt) => pt.lng);
      const bboxCenter = {
        lat: (Math.min(...lats) + Math.max(...lats)) / 2,
        lng: (Math.min(...lngs) + Math.max(...lngs)) / 2,
      };
      const targetsSelectedPlot =
        near(clusterExpansionTarget.center, selectedForPlot.coordinates) ||
        near(clusterExpansionTarget.center, bboxCenter);
      if (targetsSelectedPlot) {
        const recentFit = plotFitRef.current;
        const alreadyFitting =
          recentFit?.listingId === selectedForPlot.id &&
          Date.now() - recentFit.at < 1500;
        if (alreadyFitting || fitSelectedPlot(selectedForPlot)) return;
      }
    }
    programmaticMoveUntilRef.current = Date.now() + 650;
    if (suppressNextIdleRef) {
      suppressNextIdleRef.current = true;
    }
    lastBoundsRef.current = {
      lat: clusterExpansionTarget.center.lat,
      lng: clusterExpansionTarget.center.lng,
      zoom: clusterExpansionTarget.zoom,
    };
    map.panTo(clusterExpansionTarget.center);
    map.setZoom(clusterExpansionTarget.zoom);
  }, [map, clusterExpansionTarget, suppressNextIdleRef, fitSelectedPlot]);

  // Zoom +/- button sync
  const prevZoomSeqRef = useRef<number>(0);
  useEffect(() => {
    if (!map || !zoomCommand) return;
    if (zoomCommand.seq === prevZoomSeqRef.current) return;
    prevZoomSeqRef.current = zoomCommand.seq;
    const clampedZoom = Math.max(10, Math.min(19, zoomCommand.targetZoom));
    programmaticMoveUntilRef.current = Date.now() + 650;
    if (suppressNextIdleRef) {
      suppressNextIdleRef.current = true;
    }
    map.setZoom(clampedZoom);
  }, [map, zoomCommand, suppressNextIdleRef]);

  // Clean up persistent property polygons on map swap / unmount
  useEffect(() => {
    const cache = propPolygonsRef.current;
    return () => {
      cache.forEach((rec) => {
        rec.listener?.remove();
        rec.poly.setMap(null);
      });
      cache.clear();
    };
  }, [map]);

  // 1. Persistent diff-only fallback property boundary polygons (never destroy/recreate on pan/select)
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    const cache = propPolygonsRef.current;
    const desired = new Map<
      string,
      { boundary: LatLngPoint[]; isSelected: boolean; clickable: boolean }
    >();

    if (isRealEstateMode) {
      filteredListings.forEach((listing) => {
        if (activeZoomPolygonIds?.has(listing.id)) return;
        if (!hasValidRealEstatePolygon(listing)) return;
        const boundary = listing.realEstateDetails?.boundaryPolygon;
        if (!boundary || boundary.length < 3) return;
        desired.set(listing.id, {
          boundary,
          isSelected: selectedListing?.id === listing.id,
          clickable: true,
        });
      });
    } else if (
      selectedListing &&
      !activeZoomPolygonIds?.has(selectedListing.id) &&
      hasValidRealEstatePolygon(selectedListing) &&
      selectedListing.realEstateDetails?.boundaryPolygon
    ) {
      desired.set(selectedListing.id, {
        boundary: selectedListing.realEstateDetails.boundaryPolygon,
        isSelected: true,
        clickable: false,
      });
    }

    // Remove only polygons no longer in desired set
    cache.forEach((rec, id) => {
      if (!desired.has(id)) {
        rec.listener?.remove();
        rec.poly.setMap(null);
        cache.delete(id);
      }
    });

    // Diff-add new polygons & update existing via setOptions
    desired.forEach((spec, id) => {
      const opts = {
        strokeColor: spec.isSelected ? '#10b981' : '#ffffff',
        strokeOpacity: spec.isSelected ? 1 : 0.9,
        strokeWeight: spec.isSelected ? 3 : 1.75,
        fillColor: spec.isSelected ? '#10b981' : '#ffffff',
        fillOpacity: spec.isSelected ? 0.22 : 0.08,
        zIndex: spec.isSelected ? 60 : 30,
        clickable: spec.clickable,
      };
      const existing = cache.get(id);
      if (existing) {
        existing.poly.setOptions(opts);
      } else {
        const poly = new google.maps.Polygon({
          paths: spec.boundary,
          ...opts,
          map,
        });
        const listener = spec.clickable
          ? poly.addListener('click', () => onSelectListingRef.current(id))
          : null;
        cache.set(id, { poly, listener });
      }
    });
  }, [
    map,
    selectedListing,
    isRealEstateMode,
    filteredListings,
    activeZoomPolygonIds,
  ]);

  // 2. User drawn shapes & in-progress drawing vertices (isolated from property polygons)
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    overlaysRef.current.forEach((o) => o.setMap(null));
    overlaysRef.current = [];

    drawnShapes
      .filter((s) => s.visible !== false)
      .forEach((shape) => {
        const isSelectedShape = shape.id === selectedShapeId;
        const strokeColor = isSelectedShape ? '#f59e0b' : '#0284c7';
        const fillColor = isSelectedShape ? '#fbbf24' : '#38bdf8';

        if (
          (shape.type === 'polygon' || shape.type === 'rectangle') &&
          shape.coordinates.length >= 3
        ) {
          const poly = new google.maps.Polygon({
            paths: shape.coordinates,
            strokeColor,
            strokeOpacity: 0.9,
            strokeWeight: isSelectedShape ? 3 : 2,
            fillColor,
            fillOpacity: 0.22,
            map,
            clickable: true,
          });
          poly.addListener('click', () => onSelectShape(shape.id));
          overlaysRef.current.push(poly);
        } else if (shape.type === 'line' && shape.coordinates.length >= 2) {
          const line = new google.maps.Polyline({
            path: shape.coordinates,
            strokeColor,
            strokeOpacity: 0.95,
            strokeWeight: isSelectedShape ? 4 : 3,
            map,
            clickable: true,
          });
          line.addListener('click', () => onSelectShape(shape.id));
          overlaysRef.current.push(line);
        } else if (
          shape.type === 'circle' &&
          shape.center &&
          shape.radiusMeters
        ) {
          const circle = new google.maps.Circle({
            center: shape.center,
            radius: shape.radiusMeters,
            strokeColor,
            strokeOpacity: 0.9,
            strokeWeight: isSelectedShape ? 3 : 2,
            fillColor,
            fillOpacity: 0.2,
            map,
            clickable: true,
          });
          circle.addListener('click', () => onSelectShape(shape.id));
          overlaysRef.current.push(circle);
        }
      });

    if (inProgressPoints.length >= 2) {
      const draftLine = new google.maps.Polyline({
        path: inProgressPoints,
        strokeColor: '#f59e0b',
        strokeOpacity: 0.9,
        strokeWeight: 2.5,
        map,
      });
      overlaysRef.current.push(draftLine);
    }

    return () => {
      overlaysRef.current.forEach((o) => o.setMap(null));
      overlaysRef.current = [];
    };
  }, [map, drawnShapes, inProgressPoints, selectedShapeId, onSelectShape]);

  return null;
}

interface ClusteredMarkerItemProps {
  listing: Listing;
  isSelected: boolean;
  isHovered: boolean;
  isRealEstateMode?: boolean;
  printProfile?: PrintProfileBadgeSummary | null;
  categoriesById?: Map<string, NestedCategoryNode>;
  onSelectListing: (listingId: string) => void;
  onHoverListing: (listingId: string | null) => void;
  onLongPressListing?: (
    listing: Listing,
    clientX: number,
    clientY: number
  ) => void;
  setMarkerRef: (marker: Marker | null, key: string) => void;
}

function toGoogleMarkerIcon(
  spec: EncodedSvgMarkerIcon
): google.maps.Icon | string {
  if (
    typeof google !== 'undefined' &&
    google.maps?.Size &&
    google.maps?.Point
  ) {
    return {
      url: spec.url,
      scaledSize: new google.maps.Size(spec.width, spec.height),
      anchor: new google.maps.Point(spec.anchorX, spec.anchorY),
    };
  }
  return spec.url;
}

const ClusteredMarkerItem = React.memo(function ClusteredMarkerItem({
  listing,
  isSelected,
  isHovered,
  isRealEstateMode = false,
  printProfile = null,
  categoriesById,
  onSelectListing,
  onHoverListing,
  onLongPressListing,
  setMarkerRef,
}: ClusteredMarkerItemProps) {
  const map = useMap();
  const markerInstanceRef = useRef<google.maps.Marker | null>(null);

  const onSelectRef = useRef(onSelectListing);
  onSelectRef.current = onSelectListing;
  const onHoverRef = useRef(onHoverListing);
  onHoverRef.current = onHoverListing;
  const onLongPressRef = useRef(onLongPressListing);
  onLongPressRef.current = onLongPressListing;
  const listingRef = useRef(listing);
  listingRef.current = listing;

  const colors = CATEGORY_COLORS[listing.category] ?? DEFAULT_CATEGORY_COLOR;
  const bgColor = colors?.bg || '#3b82f6';
  const categoryLabel =
    CATEGORY_LABELS[listing.category] || String(listing.category || 'Listing');
  const normalizedMarkerCoords = normalizeListingCoordinates(listing);
  const rawLat = normalizedMarkerCoords?.lat ?? 24.3335;
  const rawLng = normalizedMarkerCoords?.lng ?? 93.6978;
  const summary = useMemo(
    () => (listing.vertical_summary || {}) as Record<string, unknown>,
    [listing.vertical_summary]
  );
  const caps = resolveListingLiveCapabilities(listing, printProfile);
  const resolvedVertical = caps.vertical;

  const isVehiclePin = isVehicleFleetListing(listing);
  const isRealEstatePin =
    !isVehiclePin && (isRealEstateMode || resolvedVertical === 'real_estate');
  const showExactPin = summary.show_exact_pin !== false;
  const isApproxRealEstatePin = isRealEstatePin && !showExactPin;
  const safePosition = useMemo(
    () =>
      isApproxRealEstatePin
        ? getApproximatePinCoords(listing.id, rawLat, rawLng, false)
        : { lat: rawLat, lng: rawLng },
    [isApproxRealEstatePin, listing.id, rawLat, rawLng]
  );

  const { iconSpec, markerTitle, markerZIndex } = useMemo(() => {
    const cleanTitle = listing.title.replace(/^\[SAMPLE\]\s*/i, '');

    if (isVehiclePin) {
      const extListing = listing as ExploreDirectoryListing;
      const veh = extListing.vehicleData;
      const isStandCluster = listing.id.startsWith('stand:');
      const isPerSeat = String(veh?.booking_mode || '').toLowerCase() === 'per_seat';
      const liveFare =
        veh?.liveMinFareInr && Number(veh.liveMinFareInr) > 0
          ? Math.round(Number(veh.liveMinFareInr))
          : Array.isArray(veh?.fixed_routes) &&
              veh.fixed_routes.length > 0 &&
              Number(veh.fixed_routes[0]?.fare_inr) > 0
            ? Math.round(Number(veh.fixed_routes[0].fare_inr))
            : extListing.price && Number(extListing.price) > 0
              ? Math.round(Number(extListing.price))
              : null;
      const corridorLead = veh?.livePinCorridorLabel || veh?.liveCorridorLabel || cleanTitle;

      let pinText: string;
      let shortRate: string;
      if (isStandCluster) {
        shortRate = liveFare ? `From ₹${liveFare.toLocaleString('en-IN')}` : 'Shared Stand';
        pinText = liveFare
          ? `${cleanTitle.slice(0, 20)} · ₹${liveFare.toLocaleString('en-IN')}`
          : cleanTitle.slice(0, 24);
      } else if (isPerSeat) {
        shortRate = liveFare ? `₹${liveFare.toLocaleString('en-IN')}` : 'Per-Seat';
        pinText = `${corridorLead.slice(0, 22)} · ${shortRate}`;
      } else {
        shortRate = veh
          ? veh.rate_daily_inr && Number(veh.rate_daily_inr) > 0
            ? `₹${Math.round(Number(veh.rate_daily_inr)).toLocaleString('en-IN')}/d`
            : veh.rate_hourly_inr && Number(veh.rate_hourly_inr) > 0
              ? `₹${Math.round(Number(veh.rate_hourly_inr)).toLocaleString('en-IN')}/h`
              : veh.rate_per_km_inr && Number(veh.rate_per_km_inr) > 0
                ? `₹${Math.round(Number(veh.rate_per_km_inr)).toLocaleString('en-IN')}/km`
                : liveFare
                  ? `₹${liveFare.toLocaleString('en-IN')}`
                  : 'Charter'
          : 'Charter';
        pinText = `${cleanTitle.slice(0, 14)} · ${shortRate}`;
      }

      return {
        iconSpec: buildPricePillSvgIcon({
          text: pinText,
          iconKey: 'car',
          fillColor: isSelected
            ? '#0f172a'
            : isHovered
              ? '#ffffff'
              : '#18181b',
          textColor: isSelected
            ? '#ffffff'
            : isHovered
              ? '#0f172a'
              : '#f8fafc',
          borderColor: isSelected
            ? '#ffffff'
            : isHovered
              ? '#0f172a'
              : '#e2e8f0',
          ringColor: isSelected
            ? 'rgba(15,23,42,0.45)'
            : veh?.is_verified
              ? 'rgba(148,163,184,0.45)'
              : null,
          isSelected,
          isHovered,
        }),
        markerTitle: `${cleanTitle} — ${listing.locality} (${shortRate})`,
        markerZIndex: isSelected ? 999 : isHovered ? 850 : 620,
      };
    }

    if (isRealEstatePin) {
      const rawRec = listing as unknown as Record<string, unknown>;
      const summaryPrice = Number(
        summary.price_inr ?? rawRec.price_inr ?? rawRec.price ?? 0
      );
      const summaryPeriod =
        summary.price_period === 'monthly' || summary.price_period === 'yearly'
          ? summary.price_period
          : 'total';
      const sharedPlotPrice = formatPlotPriceLabel(listing, { compact: true });
      const priceBubbleText =
        Number.isFinite(summaryPrice) && summaryPrice > 0
          ? formatIndianPropertyPrice(summaryPrice, summaryPeriod)
          : sharedPlotPrice !== PRICE_ON_REQUEST_LABEL
            ? sharedPlotPrice
            : null;
      const isBoosted = caps.isBoostedRealEstate;

      return {
        iconSpec: buildPricePillSvgIcon({
          text: priceBubbleText || 'Price on Req',
          iconKey: priceBubbleText ? null : 'home',
          fillColor: isSelected
            ? '#020617'
            : isHovered
              ? '#ffffff'
              : '#6d28d9',
          textColor: isSelected
            ? '#fcd34d'
            : isHovered
              ? '#020617'
              : '#ffffff',
          borderColor: isSelected
            ? '#fbbf24'
            : isHovered
              ? '#020617'
              : isBoosted
                ? '#fcd34d'
                : '#ffffff',
          ringColor: isSelected
            ? 'rgba(251,191,36,0.75)'
            : isBoosted
              ? 'rgba(251,191,36,0.7)'
              : isApproxRealEstatePin
                ? 'rgba(139,92,246,0.35)'
                : null,
          isSelected,
          isHovered,
        }),
        markerTitle: `${cleanTitle} — ${priceBubbleText || 'Price on Request'}${isApproxRealEstatePin ? ' (Approx. neighborhood)' : ''}`,
        markerZIndex: isSelected ? 999 : isHovered ? 850 : isBoosted ? 520 : 400,
      };
    }

    if (resolvedVertical === 'hotel_stay') {
      const rate = Number(
        summary.min_rate_inr ?? summary.starting_price_inr ?? 0
      );
      const shortRate =
        Number.isFinite(rate) && rate > 0
          ? rate >= 1000
            ? `₹${(rate / 1000).toFixed(rate % 1000 === 0 ? 0 : 1)}k`
            : `₹${rate}`
          : 'Stay';

      return {
        iconSpec: buildPricePillSvgIcon({
          text: shortRate,
          iconKey: 'bed',
          fillColor: isSelected
            ? '#fbbf24'
            : isHovered
              ? '#020617'
              : '#4338ca',
          textColor: isSelected ? '#020617' : '#ffffff',
          borderColor: isSelected ? '#020617' : '#ffffff',
          ringColor: isSelected
            ? 'rgba(251,191,36,0.7)'
            : caps.canBookVenueOrStay
              ? 'rgba(52,211,153,0.85)'
              : null,
          dotColor: caps.canBookVenueOrStay ? '#34d399' : null,
          isSelected,
          isHovered,
        }),
        markerTitle: `${cleanTitle} — ${shortRate}/night`,
        markerZIndex: isSelected ? 999 : isHovered ? 840 : 340,
      };
    }

    const isCivicPin = resolvedVertical === 'public_civic';
    const civicHasAlert = Boolean(
      summary.has_active_alert ||
        (typeof summary.live_civic_alert === 'string' &&
          summary.live_civic_alert.trim().length > 0)
    );
    const isOfficialPrintSwift = caps.isOfficialPrintSwift;
    const hasLiveProRing = Boolean(
      !isCivicPin &&
        !isOfficialPrintSwift &&
        (caps.canOrderPrint ||
          caps.canBookVenueOrStay ||
          caps.canOrderShop ||
          caps.canOrderFood)
    );
    const badgeMeta = resolveListingBadgeIcon(listing, categoriesById);
    const pinFill = isOfficialPrintSwift
      ? '#0f766e'
      : badgeMeta.colorHex || bgColor;
    const pinBorder = isCivicPin
      ? '#e2e8f0'
      : isOfficialPrintSwift
        ? '#fbbf24'
        : hasLiveProRing
          ? '#10b981'
          : '#ffffff';
    const pinRing = isCivicPin
      ? 'rgba(148,163,184,0.55)'
      : isOfficialPrintSwift
        ? 'rgba(251,191,36,0.75)'
        : hasLiveProRing
          ? 'rgba(16,185,129,0.75)'
          : null;
    const hasProCue = Boolean(
      !isCivicPin &&
        (caps.canOrderPrint ||
          caps.canBookVenueOrStay ||
          caps.canOrderShop ||
          caps.canOrderFood ||
          caps.supportsPickNDrop)
    );
    const proCueColor = !hasProCue
      ? null
      : isOfficialPrintSwift
        ? '#fbbf24'
        : caps.canOrderPrint || caps.canBookVenueOrStay
          ? '#10b981'
          : caps.canOrderFood || caps.canOrderShop
            ? '#f97316'
            : '#0ea5e9';

    const title = isCivicPin
      ? `${cleanTitle} — ${badgeMeta.label}`
      : isOfficialPrintSwift
        ? `${cleanTitle} — Official DD oodle Print`
        : caps.canOrderPrint
          ? `${cleanTitle} — Online Print Counter`
          : `${cleanTitle} (${badgeMeta.label || categoryLabel})`;

    return {
      iconSpec: buildCategoryPinSvgIcon({
        iconKey: badgeMeta.iconKey,
        fillColor: pinFill,
        borderColor: pinBorder,
        ringColor: pinRing,
        isSelected,
        isHovered,
        alertDotColor: isCivicPin && civicHasAlert ? '#fbbf24' : null,
        proCueColor,
      }),
      markerTitle: title,
      markerZIndex: isSelected
        ? 999
        : isHovered
          ? 800
          : isCivicPin
            ? 360
            : isOfficialPrintSwift
              ? 350
              : hasLiveProRing
                ? 260
                : 200,
    };
  }, [
    listing,
    summary,
    caps,
    resolvedVertical,
    isVehiclePin,
    isRealEstatePin,
    isApproxRealEstatePin,
    isSelected,
    isHovered,
    categoriesById,
    bgColor,
    categoryLabel,
  ]);

  const initialPosRef = useRef(safePosition);
  initialPosRef.current = safePosition;
  const initialIconRef = useRef(iconSpec);
  initialIconRef.current = iconSpec;
  const initialTitleRef = useRef(markerTitle);
  initialTitleRef.current = markerTitle;
  const initialZIndexRef = useRef(markerZIndex);
  initialZIndexRef.current = markerZIndex;

  // Create & clean up standard google.maps.Marker (works with zero mapId + MarkerClusterer)
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.Marker) {
      return;
    }

    const marker = new google.maps.Marker({
      position: initialPosRef.current,
      map: isSelected ? map : null,
      icon: toGoogleMarkerIcon(initialIconRef.current),
      title: initialTitleRef.current,
      zIndex: initialZIndexRef.current,
      optimized: false,
    });

    markerInstanceRef.current = marker;

    const clickListener = marker.addListener('click', () => {
      onSelectRef.current(listingRef.current.id);
    });
    const overListener = marker.addListener('mouseover', () => {
      onHoverRef.current(listingRef.current.id);
    });
    const outListener = marker.addListener('mouseout', () => {
      onHoverRef.current(null);
    });
    const rightClickListener = marker.addListener(
      'rightclick',
      (ev: google.maps.MapMouseEvent) => {
        if (!onLongPressRef.current) return;
        const domEvent = ev.domEvent as MouseEvent | undefined;
        const cx =
          typeof domEvent?.clientX === 'number'
            ? domEvent.clientX
            : typeof window !== 'undefined'
              ? window.innerWidth / 2
              : 0;
        const cy =
          typeof domEvent?.clientY === 'number'
            ? domEvent.clientY
            : typeof window !== 'undefined'
              ? window.innerHeight / 2
              : 0;
        onLongPressRef.current(listingRef.current, cx, cy);
      }
    );

    if (!isSelected) {
      setMarkerRef(marker, listing.id);
    }

    return () => {
      clickListener.remove();
      overListener.remove();
      outListener.remove();
      rightClickListener.remove();
      if (!isSelected) {
        setMarkerRef(null, listing.id);
      }
      marker.setMap(null);
      markerInstanceRef.current = null;
    };
  }, [map, listing.id, isSelected, setMarkerRef]);

  // Lightweight live sync of icon / hover / position without destroying marker instance
  useEffect(() => {
    const marker = markerInstanceRef.current;
    if (!marker) return;
    marker.setIcon(toGoogleMarkerIcon(iconSpec));
    marker.setPosition(safePosition);
    marker.setZIndex(markerZIndex);
    marker.setTitle(markerTitle);
  }, [iconSpec, safePosition, markerZIndex, markerTitle]);

  return null;
});

interface ClusteredListingMarkersProps {
  listings: Listing[];
  selectedListing: Listing | null;
  selectedListingId: string | null;
  hoveredListingId: string | null;
  isRealEstateMode?: boolean;
  printProfilesByListingId?: Record<string, PrintProfileBadgeSummary>;
  categoriesById?: Map<string, NestedCategoryNode>;
  onSelectListing: (listingId: string) => void;
  onHoverListing: (listingId: string | null) => void;
  onLongPressListing?: (
    listing: Listing,
    clientX: number,
    clientY: number
  ) => void;
  /** Listing IDs whose duplicate standard point markers are suppressed because an active polygon badge is shown */
  suppressedListingIds?: Set<string>;
  hasValidMapId?: boolean;
  layoutResizeKey?: string;
}

const ClusteredListingMarkers = React.memo(function ClusteredListingMarkers({
  listings,
  selectedListing,
  selectedListingId,
  hoveredListingId,
  isRealEstateMode = false,
  printProfilesByListingId,
  categoriesById,
  onSelectListing,
  onHoverListing,
  onLongPressListing,
  suppressedListingIds,
}: ClusteredListingMarkersProps) {
  const map = useMap();
  const markersRef = useRef<Map<string, Marker>>(new Map());
  const addedToClustererRef = useRef<Map<string, Marker>>(new Map());
  const clustererRef = useRef<MarkerClusterer | null>(null);
  const activeSelectedId = selectedListing?.id ?? selectedListingId ?? null;
  const activeSelectedIdRef = useRef<string | null>(activeSelectedId);
  const [themeRevision, setThemeRevision] = useState(0);

  useEffect(() => {
    activeSelectedIdRef.current = activeSelectedId;
  }, [activeSelectedId]);

  const clusterableListings = useMemo(
    () =>
      listings.filter(
        (item) =>
          item.id !== selectedListing?.id &&
          item.id !== selectedListingId &&
          !suppressedListingIds?.has(item.id)
      ),
    [listings, selectedListing?.id, selectedListingId, suppressedListingIds]
  );

  const clusterableIdsKey = useMemo(
    () => clusterableListings.map((item) => item.id).join('|'),
    [clusterableListings]
  );

  // Re-render cluster pins dynamically whenever the user toggles Dark/Light mode or theme preset
  useEffect(() => {
    if (
      typeof document === 'undefined' ||
      typeof MutationObserver === 'undefined'
    ) {
      return;
    }
    const observer = new MutationObserver(() => {
      setThemeRevision((prev) => prev + 1);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme-preset'],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.Marker) return;

    const clusterClickCleanups: Array<() => void> = [];
    const isDarkTheme =
      typeof document !== 'undefined' &&
      document.documentElement.classList.contains('dark');

    const clusterer = new MarkerClusterer({
      map,
      onClusterClick: () => {
        // Click expansion is bound directly via clusterMarker.addListener('click', ...)
      },
      renderer: {
        render: ({ count, position }) => {
          const handleClusterClick = () => {
            if (position) {
              map.panTo(position);
            }
            map.setZoom((map.getZoom() || 14) + 2);
          };

          const rootStyles =
            typeof window !== 'undefined' && typeof document !== 'undefined'
              ? window.getComputedStyle(document.documentElement)
              : null;
          const surfaceHex = isDarkTheme
            ? '#111827'
            : rootStyles?.getPropertyValue('--ps-surface').trim() || '#ffffff';
          const accentHex = isDarkTheme
            ? '#2dd4bf'
            : rootStyles?.getPropertyValue('--ps-accent').trim() || '#0f766e';
          const textHex = isDarkTheme
            ? '#f8fafc'
            : rootStyles?.getPropertyValue('--ps-text').trim() || '#0f172a';

          const badgeSpec = buildClusterBadgeSvgIcon({
            count,
            isDark: isDarkTheme,
            surfaceColor: surfaceHex,
            accentColor: accentHex,
            textColor: textHex,
          });

          const clusterMarker = new google.maps.Marker({
            position,
            icon: toGoogleMarkerIcon(badgeSpec),
            title: `Cluster of ${count} listings — click to zoom in`,
            zIndex: 500 + count,
            optimized: false,
          });
          const clickListener = clusterMarker.addListener(
            'click',
            handleClusterClick
          );
          clusterClickCleanups.push(() => {
            clickListener.remove();
          });
          return clusterMarker;
        },
      },
    });

    clustererRef.current = clusterer;
    const addedMap = addedToClustererRef.current;
    addedMap.clear();
    const initialMarkers: Marker[] = [];
    markersRef.current.forEach((marker, id) => {
      if (id !== activeSelectedIdRef.current) {
        addedMap.set(id, marker);
        initialMarkers.push(marker);
      }
    });
    if (initialMarkers.length > 0) {
      clusterer.addMarkers(initialMarkers);
    }

    return () => {
      clusterClickCleanups.forEach((cleanup) => cleanup());
      addedMap.clear();
      clusterer.clearMarkers();
      clusterer.setMap(null);
      clustererRef.current = null;
    };
  }, [map, themeRevision]);

  // Diff-only MarkerClusterer reconciliation: NEVER calls clusterer.clearMarkers() on pan/zoom/filter updates.
  // Existing markers remain completely untouched so pins never blink or flicker.
  useEffect(() => {
    const clusterer = clustererRef.current;
    if (!clusterer) return;

    const validIds = new Set(clusterableListings.map((item) => item.id));
    const addedMap = addedToClustererRef.current;
    const toRemove: Marker[] = [];
    const toAdd: Marker[] = [];

    addedMap.forEach((marker, id) => {
      const currentMarker = markersRef.current.get(id);
      if (
        !validIds.has(id) ||
        id === selectedListing?.id ||
        id === activeSelectedId ||
        !currentMarker ||
        currentMarker !== marker
      ) {
        toRemove.push(marker);
        addedMap.delete(id);
      }
    });

    markersRef.current.forEach((marker, id) => {
      if (
        validIds.has(id) &&
        id !== selectedListing?.id &&
        id !== activeSelectedId &&
        !addedMap.has(id)
      ) {
        toAdd.push(marker);
        addedMap.set(id, marker);
      }
    });

    if (toRemove.length > 0) {
      clusterer.removeMarkers(toRemove, true);
    }
    if (toAdd.length > 0) {
      clusterer.addMarkers(toAdd, true);
    }
    if (toRemove.length > 0 || toAdd.length > 0) {
      clusterer.render();
    }
  }, [clusterableIdsKey, clusterableListings, selectedListing?.id, activeSelectedId]);

  const setMarkerRef = useCallback((marker: Marker | null, key: string) => {
    const addedMap = addedToClustererRef.current;
    const clusterer = clustererRef.current;

    if (key === activeSelectedIdRef.current) {
      const existingAdded = addedMap.get(key);
      if (existingAdded && clusterer) {
        clusterer.removeMarker(existingAdded);
      }
      addedMap.delete(key);
      markersRef.current.delete(key);
      return;
    }

    const existing = markersRef.current.get(key);
    if (marker && existing === marker) return;
    if (!marker && !existing) return;

    if (marker) {
      const prevAdded = addedMap.get(key);
      if (prevAdded && clusterer) {
        clusterer.removeMarker(prevAdded, true);
        addedMap.delete(key);
      }
      markersRef.current.set(key, marker);
      if (clusterer) {
        addedMap.set(key, marker);
        clusterer.addMarker(marker);
      }
    } else {
      markersRef.current.delete(key);
      const prevAdded = addedMap.get(key);
      if (prevAdded) {
        addedMap.delete(key);
        if (clusterer) {
          clusterer.removeMarker(prevAdded);
        }
      }
    }
  }, []);

  const noopSetMarkerRef = useCallback(() => {
    // Selected listing marker is rendered independently and never passed to MarkerClusterer
  }, []);

  return (
    <>
      {clusterableListings.map((listing) => (
        <ClusteredMarkerItem
          key={listing.id}
          listing={listing}
          isSelected={false}
          isHovered={listing.id === hoveredListingId}
          isRealEstateMode={isRealEstateMode}
          printProfile={printProfilesByListingId?.[listing.id] ?? null}
          categoriesById={categoriesById}
          onSelectListing={onSelectListing}
          onHoverListing={onHoverListing}
          onLongPressListing={onLongPressListing}
          setMarkerRef={setMarkerRef}
        />
      ))}
      {selectedListing &&
        !suppressedListingIds?.has(selectedListing.id) &&
        !extractExactRealEstatePolygon(selectedListing) && (
          <ClusteredMarkerItem
            key={`selected-independent-${selectedListing.id}`}
            listing={selectedListing}
            isSelected={true}
            isHovered={selectedListing.id === hoveredListingId}
            isRealEstateMode={isRealEstateMode}
            printProfile={printProfilesByListingId?.[selectedListing.id] ?? null}
            categoriesById={categoriesById}
            onSelectListing={onSelectListing}
            onHoverListing={onHoverListing}
            onLongPressListing={onLongPressListing}
            setMarkerRef={noopSetMarkerRef}
          />
        )}
    </>
  );
});

function ExploreUrlSearchSync({
  onSearchChange,
}: {
  onSearchChange: (searchStr: string) => void;
}) {
  const searchParams = useSearchParams();
  const str = searchParams?.toString() || '';
  useEffect(() => {
    onSearchChange(str);
  }, [str, onSearchChange]);
  return null;
}

export interface DiscoveryWorkspaceProps {
  apiKeyAvailable: boolean;
  isActiveView?: boolean;
  onOpenFullDetailPage: (listingId: string) => void;
  onFullscreenMapChange?: (isFullscreen: boolean) => void;
  selectedLocalityOverride?: string;
  onSelectLocalityOverride?: (locality: string) => void;
  onInitiateListingFromGeometry?: (draftListing: Listing) => void;
  layoutProfile?: ResponsiveLayoutProfileResult;
  pendingMapFocusRequest?: { listingId: string; seq: number } | null;
  onSearchFocusChange?: (focused: boolean) => void;
  onListScrollDirectionChange?: (direction: 'up' | 'down') => void;
  headerHeight?: number;
  isHeaderHidden?: boolean;
}


/** v27a: equirectangular distance in metres (fine for < 1 km guards). */
function approxDistanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const R = 6371000;
  const cosLat = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  const dx = (((b.lng - a.lng) * Math.PI) / 180) * cosLat * R;
  const dy = (((b.lat - a.lat) * Math.PI) / 180) * R;
  return Math.sqrt(dx * dx + dy * dy);
}

export function DiscoveryWorkspace({
  apiKeyAvailable,
  isActiveView = true,
  onOpenFullDetailPage,
  onFullscreenMapChange,
  selectedLocalityOverride,
  onSelectLocalityOverride,
  onInitiateListingFromGeometry,
  layoutProfile: externalLayoutProfile,
  pendingMapFocusRequest,
  onSearchFocusChange,
  onListScrollDirectionChange,
  headerHeight = 56,
  isHeaderHidden: externalIsHeaderHidden,
}: DiscoveryWorkspaceProps) {
  const router = useRouter();
  const {
    currentUser,
    staffDelegations,
    listings,
    isLoading,
    error,
    retryFetchListings,
    savedListingIds,
    toggleSavedListing,
    recordListingInteraction,
    mapStyle,
    setMapStyle,
    mapAppearance,
    setMapAppearance,
    configuredMapId,
    configuredLightMapId,
    configuredDarkMapId,
    setConfiguredMapIds,
    mapCloudFallbackNotice,
    useVectorStylePreview,
    setUseVectorStylePreview,
    areaUnit,
    drawnShapes,
    setDrawnShapes,
    undoDrawnShapes,
    redoDrawnShapes,
    canUndoDrawing,
    canRedoDrawing,
    customDefaultCenter,
    customDefaultZoom,
    effectiveDefaultCenter,
    currentMapCenter,
    setCurrentMapCenter,
    setIsFetching,
    setIsMoving,
  } = useAppStore();
  const [simpleMode] = useSimpleMode();
  const [isRealEstateMode] = useRealEstateMode();
  const [exploreMapPreset] = useExploreMapPreset();

  const {
    categories: appConfigCategories,
    categoriesFlat,
    categoriesByEntity,
    getCategorySubtreeSlugsOrIds,
    localities: appConfigLocalities,
    hubLocalities,
    operations: appConfigOperations,
    activeHub,
    hubs,
  } = useAppConfig();

  const categoriesById = useMemo(() => {
    const map = new Map<string, NestedCategoryNode>();
    for (const node of categoriesFlat || []) {
      if (node?.id) map.set(node.id, node);
    }
    return map;
  }, [categoriesFlat]);

  const activeHubId = activeHub?.id || '';
  const activeHubSlug = activeHub?.slug || 'churachandpur';
  const activeHubName = activeHub?.name || 'Churachandpur';
  const activeHubCenterLat = activeHub?.center_lat ?? CHURACHANDPUR_SAMPLE_CENTER.lat;
  const activeHubCenterLng = activeHub?.center_lng ?? CHURACHANDPUR_SAMPLE_CENTER.lng;
  const activeHubDefaultZoom = activeHub?.default_zoom ?? 14;

  const [hasLoadedLivePayload, setHasLoadedLivePayload] = useState<boolean>(false);

  // Phase 5: Live Supabase published listings state synchronized with Discovery Map
  const [livePublishedPayload, setLivePublishedPayload] = useState<Listing[]>(
    []
  );
  // v40-M7: Dedicated full civic map feed (independent of commercial list pagination)
  const [civicMapListings, setCivicMapListings] = useState<Listing[]>([]);
  const [isLiveFetching, setIsLiveFetching] = useState<boolean>(false);
  const [liveFetchError, setLiveFetchError] = useState<string | null>(null);

  const loadLiveDiscoveryData = useCallback(async () => {
    setIsLiveFetching(true);
    setLiveFetchError(null);
    try {
      const [remoteData, civicData] = await Promise.all([
        fetchPublishedListings(undefined, {
          hubId: activeHubId || null,
          hubSlug: activeHubSlug || null,
        }),
        fetchPublishedCivicListings({
          hubId: activeHubId || null,
          hubSlug: activeHubSlug || null,
          limit: 500,
        }),
      ]);
      setLivePublishedPayload(remoteData);
      setCivicMapListings(civicData);
      setHasLoadedLivePayload(true);
      if (activeHubSlug) {
        writeHubListingsCache(activeHubSlug, remoteData);
      }
    } catch (err) {
      setLiveFetchError(
        err instanceof Error
          ? err.message
          : 'Failed to fetch published listings from Supabase.'
      );
    } finally {
      setIsLiveFetching(false);
    }
  }, [activeHubId, activeHubSlug]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const cached = activeHubSlug ? readHubListingsCache(activeHubSlug) : null;
      if (cached && cached.length > 0) {
        setLivePublishedPayload(cached);
        setHasLoadedLivePayload(true);
        setIsLiveFetching(false);
      } else {
        setIsLiveFetching(true);
      }
    });

    Promise.all([
      fetchPublishedListings(undefined, {
        hubId: activeHubId || null,
        hubSlug: activeHubSlug || null,
      }),
      fetchPublishedCivicListings({
        hubId: activeHubId || null,
        hubSlug: activeHubSlug || null,
        limit: 500,
      }).catch(() => [] as Listing[]),
    ])
      .then(([remoteData, civicData]) => {
        if (!active) return;
        setLivePublishedPayload(remoteData);
        setCivicMapListings(civicData);
        setHasLoadedLivePayload(true);
        setLiveFetchError(null);
        setIsLiveFetching(false);
        if (activeHubSlug) {
          writeHubListingsCache(activeHubSlug, remoteData);
        }
      })
      .catch((err) => {
        if (!active) return;
        setLiveFetchError(
          err instanceof Error
            ? err.message
            : 'Failed to fetch published listings from Supabase.'
        );
        setIsLiveFetching(false);
      });
    return () => {
      active = false;
    };
  }, [activeHubId, activeHubSlug]);

  // Dynamic Categories fetched directly from Supabase `categories` table
  const [dynamicCategories, setDynamicCategories] = useState<
    Array<{
      id: string;
      name: string;
      slug?: string | null;
      type?: string | null;
    }>
  >([]);
  const [isCategoriesLoading, setIsCategoriesLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    async function fetchLiveCategories() {
      if (!isSupabaseConfigured()) {
        if (active) setIsCategoriesLoading(false);
        return;
      }
      setIsCategoriesLoading(true);
      try {
        const { data, error: catError } = await supabase
          .from('categories')
          .select('*');
        if (!catError && Array.isArray(data) && active) {
          setDynamicCategories(
            data as Array<{
              id: string;
              name: string;
              slug?: string | null;
              type?: string | null;
            }>
          );
        }
      } catch {
        // Fallback safely if categories table is unreachable
      } finally {
        if (active) setIsCategoriesLoading(false);
      }
    }
    void fetchLiveCategories();
    return () => {
      active = false;
    };
  }, []);

  const effectiveIsLoading =
    (isLoading || isLiveFetching) &&
    livePublishedPayload.length === 0 &&
    listings.length === 0;
  const effectiveError = liveFetchError || error;
  const handleRetryDiscoveryFetch = useCallback(async () => {
    await Promise.all([retryFetchListings(), loadLiveDiscoveryData()]);
  }, [retryFetchListings, loadLiveDiscoveryData]);

  // Cloud Map Configuration
  const cloudMapConfig = useMemo(
    () =>
      resolveCloudMapConfiguration({
        mapStyle,
        mapAppearance,
        configuredMapId,
        configuredLightMapId,
        configuredDarkMapId,
      }),
    [
      mapStyle,
      mapAppearance,
      configuredMapId,
      configuredLightMapId,
      configuredDarkMapId,
    ]
  );

  const isSatelliteOrHybrid =
    cloudMapConfig.mapTypeId === 'satellite' ||
    cloudMapConfig.mapTypeId === 'hybrid';

  const activeMapId = useMemo(() => {
    if (!isSatelliteOrHybrid) return undefined;
    const sanitized = sanitizeMapId(cloudMapConfig.mapId);
    if (!sanitized || sanitized === DEFAULT_FALLBACK_MAP_ID) return undefined;
    return sanitized;
  }, [isSatelliteOrHybrid, cloudMapConfig.mapId]);
  const hasValidMapId = Boolean(activeMapId);

  // Cloud Style Spec Modal State
  const [isCloudStyleModalOpen, setIsCloudStyleModalOpen] = useState(false);
  const [draftPrimaryMapId, setDraftPrimaryMapId] = useState(configuredMapId);
  const [draftLightMapId, setDraftLightMapId] = useState(configuredLightMapId);
  const [draftDarkMapId, setDraftDarkMapId] = useState(configuredDarkMapId);
  const [copiedStyleVariant, setCopiedStyleVariant] =
    useState<MapAppearanceVariant | null>(null);

  // Discovery Mode ('map' | 'list')
  const [discoveryMode, setDiscoveryMode] = useState<'map' | 'list'>('map');

  // Search & Suggestions & Recent Searches (Section 2 & Phase 26)
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchFocused, setIsSearchFocusedState] = useState(false);
  const setIsSearchFocused = useCallback(
    (nextFocused: boolean) => {
      setIsSearchFocusedState(nextFocused);
      onSearchFocusChange?.(nextFocused);
    },
    [onSearchFocusChange]
  );
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const searchPlaceholders = appConfigOperations.search_placeholders;
  useEffect(() => {
    if (searchPlaceholders.length <= 1) return;
    const timer = window.setInterval(() => {
      setPlaceholderIndex((prev) => (prev + 1) % searchPlaceholders.length);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [searchPlaceholders.length]);

  const [recentSearches, setRecentSearches] = useState<string[]>([
    'Tuibong',
    'Plot',
    'New Lamka',
    'Stationery',
  ]);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  // Filters & Sorting (Sections 3 & 4 & Part H)
  const [selectedCategory, setSelectedCategory] = useState<
    ListingCategory | 'all' | 'vehicles'
  >('all');
  const [vehicleListings, setVehicleListings] = useState<ExploreVehicleRow[]>(
    []
  );
  const [corridorDestFilter, setCorridorDestFilter] = useState<string>('all');
  const [exploreBusBookingSchedule, setExploreBusBookingSchedule] =
    useState<BusScheduleRecord | null>(null);
  const [transportStandsById, setTransportStandsById] = useState<
    Record<string, { id: string; slug?: string | null; name: string; address: string | null; lat: number; lng: number }>
  >({});
  const [activeStandDrawer, setActiveStandDrawer] = useState<{
    standName: string;
    standAddress?: string | null;
    standPageHref?: string | null;
    standPageLabel?: string | null;
    lat: number;
    lng: number;
    vehicles: StandDrawerVehicle[];
  } | null>(null);
  const standClustersByIdRef = useRef<
    Map<
      string,
      {
        standName: string;
        standAddress?: string | null;
        standPageHref?: string | null;
        standPageLabel?: string | null;
        lat: number;
        lng: number;
        vehicles: StandDrawerVehicle[];
      }
    >
  >(new Map());
  const [isVehiclesLoading, setIsVehiclesLoading] = useState<boolean>(false);

  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<
    string | null
  >(null);
  const [selectedPrintCapability, setSelectedPrintCapability] =
    useState<PrintCapabilityFilterKey>('all');
  // Pass R3: Cross-Vertical Quick-Pill Rail, Dynamic Attribute Chips & Map Pin Layer Toggles
  const [selectedVertical, setSelectedVertical] =
    useState<ExploreVerticalFilter>('all');
  const [activeVerticalAttributes, setActiveVerticalAttributes] = useState<
    string[]
  >([]);
  // v40r: Map Layers (Automatic / Map (Data Saver) / Satellite) + RE toolbox overlays
  const [mapLayerMode, setMapLayerModeState] = useState<MapLayerMode>('auto');
  const [showEssentialsOverlay, setShowEssentialsOverlay] = useState(false);
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(MAP_LAYER_MODE_STORAGE_KEY);
      if (isMapLayerMode(stored) && stored !== 'auto') {
        queueMicrotask(() => setMapLayerModeState(stored));
      }
    } catch {
      // storage unavailable
    }
  }, []);
  const setMapLayerMode = useCallback((mode: MapLayerMode) => {
    setMapLayerModeState(mode);
    try {
      window.localStorage.setItem(MAP_LAYER_MODE_STORAGE_KEY, mode);
    } catch {
      // storage unavailable
    }
  }, []);
  // Task 2 (v40-M6): Independent Civic Map & List toggles + remembered last active state
  const [showCivicOnMap, setShowCivicOnMap] = useState<boolean>(true);
  const [showCivicInList, setShowCivicInList] = useState<boolean>(false);
  const lastCivicOnStateRef = useRef<{ map: boolean; list: boolean }>({
    map: true,
    list: false,
  });

  useEffect(() => {
    if (showCivicOnMap || showCivicInList) {
      lastCivicOnStateRef.current = {
        map: showCivicOnMap,
        list: showCivicInList,
      };
    }
  }, [showCivicOnMap, showCivicInList]);

  const handleChangeCivicVisibility = useCallback(
    (next: { map: boolean; list: boolean }) => {
      if (next.map || next.list) {
        lastCivicOnStateRef.current = { map: next.map, list: next.list };
      }
      setShowCivicOnMap(next.map);
      setShowCivicInList(next.list);
    },
    []
  );

  const toggleCivicQuick = useCallback(() => {
    if (showCivicOnMap || showCivicInList) {
      lastCivicOnStateRef.current = {
        map: showCivicOnMap,
        list: showCivicInList,
      };
      setShowCivicOnMap(false);
      setShowCivicInList(false);
    } else {
      const prev = lastCivicOnStateRef.current;
      const restoreMap = prev.map || prev.list ? prev.map : true;
      const restoreList = prev.map || prev.list ? prev.list : false;
      setShowCivicOnMap(restoreMap);
      setShowCivicInList(restoreList);
    }
  }, [showCivicOnMap, showCivicInList]);

  useEffect(() => {
    if (
      (selectedCategory as string) === 'public_place' ||
      (selectedCategory as string) === 'public_govt_services' ||
      selectedVertical === 'public_civic'
    ) {
      setShowCivicInList(true);
    }
  }, [selectedCategory, selectedVertical]);
  const [verifiedBoostedOnly, setVerifiedBoostedOnly] =
    useState<boolean>(false);
  const [openNowOnly, setOpenNowOnly] = useState<boolean>(false);
  // Pass V3-A: Icon & Layer Visibility Controls
  const [hideOtherVerticalPins, setHideOtherVerticalPins] =
    useState<boolean>(false);
  const [hideAllListingPins, setHideAllListingPins] = useState<boolean>(false);
  const [showCustomUserMarkers, setShowCustomUserMarkers] =
    useState<boolean>(true);

  const handleSelectVertical = useCallback((nextVertical: ExploreVerticalFilter) => {
    setSelectedVertical(nextVertical);
    setActiveVerticalAttributes([]);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (nextVertical === 'all') {
        url.searchParams.delete('vertical');
      } else {
        url.searchParams.set('vertical', nextVertical);
      }
      window.history.replaceState({}, '', url.toString());
    }
  }, []);

  const handleToggleVerticalAttribute = useCallback((attrKey: string) => {
    setActiveVerticalAttributes((prev) => {
      if (prev.includes(attrKey)) {
        return prev.filter((k) => k !== attrKey);
      }
      // On vehicle_fleet, Fixed Route & Charter / Hire are mutually exclusive so tapping both never zeroes out results
      if (attrKey === 'fixed_route') {
        return [...prev.filter((k) => k !== 'charter_hire'), attrKey];
      }
      if (attrKey === 'charter_hire') {
        return [...prev.filter((k) => k !== 'fixed_route'), attrKey];
      }
      return [...prev, attrKey];
    });
  }, []);

  const [printProfilesByListingId, setPrintProfilesByListingId] = useState<
    Record<string, PrintProfileBadgeSummary>
  >({});

  // Phase 71-D: Lightweight fetch of listing_print_profiles keyed by listing_id for active hub
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let active = true;
    const loadPrintProfiles = async () => {
      try {
        const { data, error } = await supabase
          .from('listing_print_profiles')
          .select('*')
          .limit(150);

        if (!active || error || !Array.isArray(data) || data.length === 0) {
          return;
        }

        const nowMs = Date.now();
        const normalizedRows = (data as Array<Record<string, unknown>>)
          .map((row) => normalizeClientPrintProfile(row))
          .filter((p): p is NonNullable<typeof p> => Boolean(p));

        const entitlementChecks = await Promise.allSettled(
          normalizedRows.map(async (profile) => {
            if (
              profile.is_official_printswift ||
              profile.is_first_party_printswift
            ) {
              return { profile, entitled: true };
            }
            const rpcRes = await supabase.rpc('has_active_print_entitlement', {
              p_listing_id: profile.listing_id,
            });
            return {
              profile,
              entitled:
                typeof rpcRes.data === 'boolean'
                  ? rpcRes.data
                  : profile.is_accepting_orders,
            };
          })
        );

        if (!active) return;
        const nextMap: Record<string, PrintProfileBadgeSummary> = {};
        for (const check of entitlementChecks) {
          if (check.status !== 'fulfilled') continue;
          const { profile, entitled } = check.value;
          nextMap[profile.listing_id] = {
            listingId: profile.listing_id,
            isFirstParty: profile.is_first_party_printswift,
            isAcceptingOrders: profile.is_accepting_orders,
            hasActiveEntitlement: entitled,
            isBusyPaused: isPrintProfileBusyPaused(profile.busy_until, nowMs),
            turnaroundBadge: profile.turnaround_badge,
            capabilities: profile.capabilities,
            verifiedCapabilities: profile.verified_capabilities,
            rateCard: profile.rate_card,
            directPayMaxInr: profile.payment_policy.direct_pay_max_inr,
            shopUpiVerified: profile.payment_policy.shop_upi_verified,
            allowEscrow: profile.payment_policy.allow_escrow,
          };
        }
        setPrintProfilesByListingId(nextMap);
      } catch {
        // Non-blocking when table/RPC is not yet migrated
      }
    };
    void loadPrintProfiles();
    return () => {
      active = false;
    };
  }, [activeHubId]);

  // Load active Vehicle Listings scoped to activeHub using live columns only (never paid_until)
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let active = true;
    const loadVehicles = async () => {
      setIsVehiclesLoading(true);
      try {
        const todayYmd = getTodayIstYmd();
        let vehicleQuery = supabase
          .from('vehicle_listings')
          .select(
            'id, title, description, stand_locality, lat, lng, booking_mode, total_seats, pricing_model, rate_hourly_inr, rate_daily_inr, rate_per_km_inr, fixed_routes, corridor_stops, advance_percent, with_driver, thumbnail_url, image_urls, is_active, is_verified, origin_hub_id, vehicle_reg_no, available_seats, owner_id, stand_mode, transport_stand_id, counter_listing_id, counter_link_status, category_id, subcategory_id, vehicle_category'
          )
          .eq('is_active', true);

        if (activeHubId && !activeHubId.startsWith('fallback-')) {
          vehicleQuery = vehicleQuery.eq('origin_hub_id', activeHubId);
        }

        const [hideSample, res, standsRes, routesRes, schedRes] = await Promise.all([
          fetchHideSampleDataFlag(),
          vehicleQuery
            .order('is_verified', { ascending: false })
            .order('title', { ascending: true })
            .limit(80),
          supabase
            .from('transport_stands')
            .select('id, slug, name, address, lat, lng')
            .eq('is_active', true),
          supabase
            .from('bus_routes')
            .select(
              'id, vehicle_listing_id, route_name, origin_city, destination_city, base_fare_inr, route_distance_km, seat_pricing_mode, vehicle_category, waypoints, custom_pickup_enabled, is_active'
            )
            .eq('is_active', true)
            .is('archived_at', null)
            .limit(120),
          supabase
            .from('bus_schedules')
            .select(
              'id, route_id, vehicle_listing_id, travel_date, departure_time, fare_inr, seat_pricing_mode, status, total_seats'
            )
            .in('status', ['scheduled', 'boarding'])
            .is('archived_at', null)
            .gte('travel_date', todayYmd)
            .order('travel_date', { ascending: true })
            .order('departure_time', { ascending: true })
            .limit(160),
        ]);
        if (active && !standsRes.error && Array.isArray(standsRes.data)) {
          const map: Record<string, { id: string; slug?: string | null; name: string; address: string | null; lat: number; lng: number }> = {};
          for (const st of standsRes.data as Array<{ id: string; slug?: string | null; name: string; address: string | null; lat: number; lng: number }>) {
            map[st.id] = { id: st.id, slug: st.slug ?? null, name: st.name, address: st.address, lat: Number(st.lat), lng: Number(st.lng) };
          }
          setTransportStandsById(map);
        }
        if (!active || res.error) return;

        const shortStopToken = (raw: string): string => {
          const clean = raw.replace(/\([^)]*\)/g, '').trim();
          const firstWord = clean.split(/\s+/)[0] || clean;
          if (/^churachandpur$/i.test(firstWord)) return 'Lamka';
          if (/^lengpui$/i.test(firstWord)) return 'Lengpui';
          return firstWord.slice(0, 12);
        };
        const isOutboundRoute = (r: { route_name?: string; origin_city: string }): boolean => {
          if (/\(return\)/i.test(r.route_name || '')) return false;
          const orig = r.origin_city.toLowerCase();
          return orig.includes('lamka') || orig.includes('churachandpur') || (activeHubName ? orig.includes(activeHubName.toLowerCase().split(/\s+/)[0]) : false);
        };

        // Index active bus_routes by route id and vehicle_listing_id
        const routeById = new Map<
          string,
          {
            id: string;
            vehicle_listing_id: string;
            route_name: string;
            origin_city: string;
            destination_city: string;
            base_fare_inr: number;
            route_distance_km: number | null;
            seat_pricing_mode: 'per_seat' | 'per_person';
            vehicle_category: string | null;
            custom_pickup_enabled: boolean;
            majorStops: string[];
          }
        >();
        const routesByVehicleId = new Map<
          string,
          Array<{
            id: string;
            route_name: string;
            origin_city: string;
            destination_city: string;
            base_fare_inr: number;
            route_distance_km: number | null;
            seat_pricing_mode: 'per_seat' | 'per_person';
            vehicle_category: string | null;
            custom_pickup_enabled: boolean;
            majorStops: string[];
          }>
        >();
        if (!routesRes.error && Array.isArray(routesRes.data)) {
          for (const rr of routesRes.data as Array<Record<string, unknown>>) {
            const rid = String(rr.id || '');
            const vid = rr.vehicle_listing_id ? String(rr.vehicle_listing_id) : '';
            if (!rid || !vid) continue;
            const wps = normalizeBusRouteWaypoints(rr.waypoints);
            const majorStops = wps
              .filter((w) => w.is_major_endpoint)
              .map((w) => shortStopToken(w.stop_name))
              .filter(Boolean);
            const rec = {
              id: rid,
              vehicle_listing_id: vid,
              route_name: String(rr.route_name || ''),
              origin_city: String(rr.origin_city || ''),
              destination_city: String(rr.destination_city || ''),
              base_fare_inr: Number(rr.base_fare_inr ?? 0),
              route_distance_km: rr.route_distance_km != null ? Number(rr.route_distance_km) : null,
              seat_pricing_mode: (
                String(rr.seat_pricing_mode || '') === 'per_person'
                  ? 'per_person'
                  : 'per_seat'
              ) as 'per_seat' | 'per_person',
              vehicle_category: rr.vehicle_category ? String(rr.vehicle_category) : null,
              custom_pickup_enabled: Boolean(rr.custom_pickup_enabled),
              majorStops,
            };
            routeById.set(rid, rec);
            const list = routesByVehicleId.get(vid) || [];
            list.push(rec);
            routesByVehicleId.set(vid, list);
          }
        }

        const nextScheduleByVehicleId = new Map<
          string,
          {
            schedule_id: string;
            route_id: string | null;
            travel_date: string;
            departure_time: string;
            fare_inr: number;
            total_seats: number;
            corridor: string | null;
            seat_pricing_mode: 'per_seat' | 'per_person';
          }
        >();
        const minSchedFareByVehicleId = new Map<string, number>();

        if (!schedRes.error && Array.isArray(schedRes.data)) {
          for (const sr of schedRes.data as Array<Record<string, unknown>>) {
            const travelDate = String(sr.travel_date || '');
            const depTime = String(sr.departure_time || '');
            // Strictly filter out already-departed trips in IST!
            if (isDepartureInPastIst(travelDate, depTime)) continue;
            const rid = sr.route_id ? String(sr.route_id) : '';
            const linkedRoute = rid ? routeById.get(rid) : undefined;
            const vid = sr.vehicle_listing_id
              ? String(sr.vehicle_listing_id)
              : linkedRoute?.vehicle_listing_id || '';
            if (!vid) continue;
            const fare = Number(sr.fare_inr ?? linkedRoute?.base_fare_inr ?? 0);
            if (Number.isFinite(fare) && fare > 0) {
              const prevMin = minSchedFareByVehicleId.get(vid);
              if (!prevMin || fare < prevMin) {
                minSchedFareByVehicleId.set(vid, fare);
              }
            }
            if (!nextScheduleByVehicleId.has(vid)) {
              const corridor =
                linkedRoute?.origin_city && linkedRoute?.destination_city
                  ? `${linkedRoute.origin_city} → ${linkedRoute.destination_city}`
                  : null;
              nextScheduleByVehicleId.set(vid, {
                schedule_id: String(sr.id || ''),
                route_id: rid || null,
                travel_date: travelDate,
                departure_time: depTime,
                fare_inr: fare,
                total_seats: Number(sr.total_seats ?? 0),
                corridor,
                seat_pricing_mode:
                  String(sr.seat_pricing_mode || linkedRoute?.seat_pricing_mode || '') ===
                  'per_person'
                    ? 'per_person'
                    : 'per_seat',
              });
            }
          }
        }

        // Batch-fetch live open seat counts for each vehicle's next upcoming departure
        const nextSchedIds = Array.from(nextScheduleByVehicleId.values())
          .map((ns) => ns.schedule_id)
          .filter(Boolean);
        const openSeatsBySchedId = new Map<string, number>();
        if (nextSchedIds.length > 0) {
          const { data: seatCounts } = await supabase.rpc('get_bus_schedules_seat_counts', {
            p_schedule_ids: nextSchedIds,
          });
          if (Array.isArray(seatCounts)) {
            for (const sc of seatCounts as Array<{ schedule_id: string; available_count: number }>) {
              openSeatsBySchedId.set(String(sc.schedule_id), Number(sc.available_count));
            }
          }
        }

        const rows = ((res.data || []) as unknown as ExploreVehicleRow[]).filter(
          (v) =>
            !hideSample || !String(v.title || '').trim().toUpperCase().startsWith('[SAMPLE]')
        );
        setVehicleListings(
          rows.map((v) => {
            const vRoutes = routesByVehicleId.get(v.id) || [];
            // ALWAYS prefer the Outbound route starting from this hub for pin & preview
            const preferredRoute =
              vRoutes.find((r) => isOutboundRoute(r)) || vRoutes[0] || null;
            const nextSched = nextScheduleByVehicleId.get(v.id);
            const routeMinFare = vRoutes
              .map((r) => r.base_fare_inr)
              .filter((n) => Number.isFinite(n) && n > 0)
              .reduce((min, n) => (min === 0 || n < min ? n : min), 0);
            const schedMinFare = minSchedFareByVehicleId.get(v.id) || 0;
            const fixedMinFare = Array.isArray(v.fixed_routes)
              ? v.fixed_routes
                  .map((fr) => Number(fr?.fare_inr || 0))
                  .filter((n) => Number.isFinite(n) && n > 0)
                  .reduce((min, n) => (min === 0 || n < min ? n : min), 0)
              : 0;
            const liveMinFareInr =
              schedMinFare > 0
                ? schedMinFare
                : routeMinFare > 0
                  ? routeMinFare
                  : fixedMinFare > 0
                    ? fixedMinFare
                    : null;
            const hasReturnPair = vRoutes.length >= 2;
            const liveCorridorLabel =
              preferredRoute?.origin_city && preferredRoute?.destination_city
                ? `${shortStopToken(preferredRoute.origin_city)} ${hasReturnPair ? '↔' : '→'} ${preferredRoute.destination_city}`
                : nextSched?.corridor ||
                  (Array.isArray(v.fixed_routes) &&
                      v.fixed_routes[0]?.origin &&
                      v.fixed_routes[0]?.destination
                    ? `${v.fixed_routes[0].origin} → ${v.fixed_routes[0].destination}`
                    : null);
            const livePinCorridorLabel =
              preferredRoute?.origin_city && preferredRoute?.destination_city
                ? `${shortStopToken(preferredRoute.origin_city)} ${hasReturnPair ? '↔' : '→'} ${shortStopToken(preferredRoute.destination_city)}`
                : liveCorridorLabel;
            const nextDepartureLabel =
              nextSched?.travel_date && nextSched?.departure_time
                ? `${formatShortIstDate(nextSched.travel_date)} · ${formatClockTime12h(nextSched.departure_time)}`
                : null;
            const seatPricingMode: 'per_seat' | 'per_person' =
              nextSched?.seat_pricing_mode ||
              preferredRoute?.seat_pricing_mode ||
              'per_seat';

            const corridorDestSet = new Set<string>();
            for (const vr of vRoutes) {
              if (vr.destination_city) corridorDestSet.add(shortStopToken(vr.destination_city));
              for (const ms of vr.majorStops) corridorDestSet.add(ms);
            }
            const homePickupEnabled = vRoutes.some((vr) => vr.custom_pickup_enabled);
            const openSeatsCount = nextSched?.schedule_id
              ? (openSeatsBySchedId.get(nextSched.schedule_id) ?? (nextSched.total_seats || null))
              : null;

            return {
              ...v,
              lat: hasValidVehicleCoords(v.lat, v.lng) ? Number(v.lat) : 0,
              lng: hasValidVehicleCoords(v.lat, v.lng) ? Number(v.lng) : 0,
              total_seats: Number(v.total_seats || 4),
              advance_percent: Number(v.advance_percent || 20),
              vehicle_category: v.vehicle_category || preferredRoute?.vehicle_category || null,
              liveMinFareInr,
              liveCorridorLabel,
              livePinCorridorLabel,
              liveRouteId: preferredRoute?.id || nextSched?.route_id || null,
              liveRouteDistanceKm: preferredRoute?.route_distance_km ?? null,
              nextDepartureLabel,
              nextScheduleId: nextSched?.schedule_id || null,
              openSeatsCount,
              homePickupEnabled,
              corridorDestinations: Array.from(corridorDestSet),
              seatPricingMode,
            };
          })
        );
      } catch {
        // Non-blocking
      } finally {
        if (active) setIsVehiclesLoading(false);
      }
    };
    void loadVehicles();
    return () => {
      active = false;
    };
  }, [activeHubId]);
  const [isDesktopCategoriesExpanded, setIsDesktopCategoriesExpanded] =
    useState(false);
  const [selectedPropertyType, setSelectedPropertyType] = useState<
    PropertyType | 'all'
  >('all');
  const [internalLocality, setInternalLocality] = useState<string>('all');
  const selectedLocality =
    selectedLocalityOverride !== undefined
      ? selectedLocalityOverride
      : internalLocality;
  const setSelectedLocality = useCallback(
    (nextLoc: string) => {
      setInternalLocality(nextLoc);
      onSelectLocalityOverride?.(nextLoc);
    },
    [onSelectLocalityOverride]
  );
  const [minRating, setMinRating] = useState<number>(0);
  const [verifiedOnly, setVerifiedOnly] = useState<boolean>(false);
  const [priceRangeFilter, setPriceRangeFilter] =
    useState<PriceRangeFilterOption>('all');
  const [availableOnly, setAvailableOnly] = useState<boolean>(false);
  const [has360Only, setHas360Only] = useState<boolean>(false);
  const [hasCatalogueOnly, setHasCatalogueOnly] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<DiscoverySortOption>('relevance');
  const [isSortPopoverOpen, setIsSortPopoverOpen] = useState<boolean>(false);
  const sortContainerRef = useRef<HTMLDivElement | null>(null);
  const [isLocalityPopoverOpen, setIsLocalityPopoverOpen] =
    useState<boolean>(false);
  const localityContainerRef = useRef<HTMLDivElement | null>(null);
  const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);
  const [activeSpatialFilterShapeId, setActiveSpatialFilterShapeId] = useState<
    string | null
  >(null);
  const { favoriteLocalities, isFollowing } = useSavedInterests();
  const [myAreaOnly, setMyAreaOnly] = useState<boolean>(false);
  const [pickNDropReadyOnly, setPickNDropReadyOnly] = useState<boolean>(false);
  const [followingOnly, setFollowingOnly] = useState<boolean>(false);

  // Collapsible Discovery Controls & Desktop Contextual Panel Preferences (Hydration-Safe)
  // Pass V7: Default collapsed (true) so mobile starts strictly as ONE compact ~44px pill row
  const [isDiscoveryCollapsed, setIsDiscoveryCollapsed] =
    useState<boolean>(true);
  const [isDesktopPanelOpen, setIsDesktopPanelOpen] = useState<boolean>(true);
  const suppressNextCameraMoveRef = useRef<boolean>(false);
  const suppressNextIdleRef = useRef<boolean>(false);
  const hasUrlDeepLinkCameraRef = useRef<boolean>(false);
  // v40s: last URL deep-link camera (?lat=&lng=&zoom=) so a late hub hydration does not override it.
  const urlDeepLinkCameraRef = useRef<{ center: LatLngPoint; zoom: number } | null>(null);
  const onSettledVectorCenterRef = useRef<((pt: LatLngPoint) => void) | null>(
    null
  );

  useEffect(() => {
    if (!isLocalityPopoverOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (
        localityContainerRef.current &&
        !localityContainerRef.current.contains(ev.target as Node)
      ) {
        setIsLocalityPopoverOpen(false);
      }
    };
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setIsLocalityPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isLocalityPopoverOpen]);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const savedDesktopPanel = localStorage.getItem(
          DESKTOP_PANEL_OPEN_STORAGE_KEY
        );
        if (savedDesktopPanel === 'true' || savedDesktopPanel === 'false') {
          setIsDesktopPanelOpen(savedDesktopPanel === 'true');
        }
      } catch {
        // ignore storage errors
      }
    });
  }, []);

  const updateDiscoveryCollapsed = useCallback((nextCollapsed: boolean) => {
    setIsDiscoveryCollapsed(nextCollapsed);
    if (nextCollapsed) {
      setIsSearchFocused(false);
      setIsSortPopoverOpen(false);
    }
  }, [setIsSearchFocused]);

  const updateDesktopPanelOpen = useCallback((nextOpen: boolean) => {
    suppressNextCameraMoveRef.current = true;
    setIsDesktopPanelOpen(nextOpen);
    try {
      localStorage.setItem(
        DESKTOP_PANEL_OPEN_STORAGE_KEY,
        nextOpen ? 'true' : 'false'
      );
    } catch {
      // ignore
    }
  }, []);

  const activeSortOption = useMemo(
    () => SORT_OPTIONS.find((o) => o.id === sortBy) || SORT_OPTIONS[0],
    [sortBy]
  );

  // Step 4B: Search Scope ('map_area' = Visible Map Area by default, 'global' = Entire Directory)
  const [searchScope, setSearchScope] =
    useState<DiscoverySearchScope>('map_area');
  const [autoSearchArea, setAutoSearchArea] = useState<boolean>(false);
  const autoSearchAreaRef = useRef<boolean>(false);
  useEffect(() => {
    autoSearchAreaRef.current = autoSearchArea;
  }, [autoSearchArea]);
  const [autoSearchFlashCount, setAutoSearchFlashCount] = useState<number | null>(
    null
  );
  const autoSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSearchFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  useEffect(() => {
    queueMicrotask(() => {
      try {
        if (window.localStorage.getItem(STORAGE_KEY_AUTO_SEARCH_AREA) === '1') {
          setAutoSearchArea(true);
        }
      } catch {
        // ignore storage errors
      }
    });
    return () => {
      if (autoSearchTimerRef.current) {
        clearTimeout(autoSearchTimerRef.current);
        autoSearchTimerRef.current = null;
      }
      if (autoSearchFlashTimerRef.current) {
        clearTimeout(autoSearchFlashTimerRef.current);
        autoSearchFlashTimerRef.current = null;
      }
    };
  }, []);

  // Step 4F-B: Geolocation & Configurable Default Map Centre State
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [locationStatus, setLocationStatus] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
    timestamp: number;
  } | null>(null);
  const hasUserPannedOrZoomedRef = useRef<boolean>(false);

  // Viewport & Camera State (Committed appliedViewportBounds vs live camera bounds)
  const initialDefaultBounds = useMemo(
    () => computeDefaultViewportBounds(effectiveDefaultCenter, 14),
    [effectiveDefaultCenter]
  );
  const [appliedViewportBounds, setAppliedViewportBounds] =
    useState<MapViewportBounds>(initialDefaultBounds);
  const [liveViewportBounds, setLiveViewportBounds] =
    useState<MapViewportBounds>(initialDefaultBounds);
  const [appliedMapZoom, setAppliedMapZoom] = useState<number>(14);
  const [hasCameraMoved, setHasCameraMoved] = useState<boolean>(false);
  const [recenterTrigger, setRecenterTrigger] = useState<number>(0);
  const [mapZoomLevel, setMapZoomLevel] = useState<number>(14);
  const [mapCenter, setMapCenter] = useState<LatLngPoint>(
    effectiveDefaultCenter
  );
  const [clusterExpansionTarget, setClusterExpansionTarget] = useState<{
    center: LatLngPoint;
    zoom: number;
    bounds: MapViewportBounds;
    seq: number;
    fitBounds?: boolean;
  } | null>(null);
  const [zoomCommand, setZoomCommand] = useState<{
    targetZoom: number;
    seq: number;
  } | null>(null);

  const appliedBoundsRef = useRef<MapViewportBounds>(initialDefaultBounds);
  const liveMapBoundsRef = useRef<MapViewportBounds>(initialDefaultBounds);
  const appliedZoomRef = useRef<number>(14);
  const lastFetchedCameraRef = useRef<{ lat: number; lng: number; zoom: number }>(
    {
      lat: effectiveDefaultCenter.lat,
      lng: effectiveDefaultCenter.lng,
      zoom: 14,
    }
  );
  const hasInitializedBoundsRef = useRef<boolean>(false);
  const cameraDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchAreaDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [universalMapStatus, setUniversalMapStatus] =
    useState<MapActivityStatus>('idle');
  const universalStatusTimeoutRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);

  useEffect(() => {
    setIsFetching(isLiveFetching || universalMapStatus === 'loading');
    setIsMoving(universalMapStatus === 'moving');
    setMapStatusStore({
      isLoading: isLiveFetching || universalMapStatus === 'loading',
      isPanning: universalMapStatus === 'moving',
    });

    if (isLiveFetching) {
      setAppStatus('fetching_listings');
    } else if (universalMapStatus === 'idle') {
      clearAppStatus();
    }

    return () => {
      setIsFetching(false);
      setIsMoving(false);
      setMapStatusStore({ isLoading: false, isPanning: false });
    };
  }, [isLiveFetching, universalMapStatus, setIsFetching, setIsMoving]);

  useEffect(() => {
    appliedBoundsRef.current = appliedViewportBounds;
  }, [appliedViewportBounds]);

  useEffect(() => {
    appliedZoomRef.current = appliedMapZoom;
  }, [appliedMapZoom]);

  // Dismiss successful location notification automatically after 6 seconds
  useEffect(() => {
    if (!locationStatus || locationStatus.type !== 'success') return;
    const timer = setTimeout(() => {
      setLocationStatus(null);
    }, 6000);
    return () => clearTimeout(timer);
  }, [locationStatus]);

  // Sync initial center on mount or when effectiveDefaultCenter changes before user interaction
  useEffect(() => {
    if (
      !hasCameraMoved &&
      !hasUserPannedOrZoomedRef.current &&
      !hasUrlDeepLinkCameraRef.current
    ) {
      const isCustomWithinActiveHub =
        customDefaultCenter &&
        Math.abs(customDefaultCenter.lat - activeHubCenterLat) <= 0.35 &&
        Math.abs(customDefaultCenter.lng - activeHubCenterLng) <= 0.35;

      const cachedMapState = activeHubSlug
        ? readHubMapState(activeHubSlug)
        : null;

      const targetZoom = cachedMapState
        ? cachedMapState.zoom
        : isCustomWithinActiveHub
        ? customDefaultZoom
        : activeHubDefaultZoom;

      const hubCenterPt: LatLngPoint = cachedMapState
        ? cachedMapState.center
        : isCustomWithinActiveHub
        ? effectiveDefaultCenter
        : { lat: activeHubCenterLat, lng: activeHubCenterLng };

      setMapCenter(hubCenterPt);
      setCurrentMapCenter(hubCenterPt);
      setMapZoomLevel(targetZoom);
      setAppliedMapZoom(targetZoom);
      appliedZoomRef.current = targetZoom;
      const b = computeDefaultViewportBounds(hubCenterPt, targetZoom);
      setAppliedViewportBounds(b);
      setLiveViewportBounds(b);
      appliedBoundsRef.current = b;
    }
  }, [
    effectiveDefaultCenter,
    customDefaultCenter,
    customDefaultZoom,
    activeHubCenterLat,
    activeHubCenterLng,
    activeHubDefaultZoom,
    activeHubSlug,
    hasCameraMoved,
    setCurrentMapCenter,
  ]);

  const [isLocationPickerModalOpen, setIsLocationPickerModalOpen] =
    useState(false);
  const [showFirstVisitLocationToast, setShowFirstVisitLocationToast] =
    useState(false);

  // Prompt user non-intrusively on /explore if default map center has not been configured yet
  useEffect(() => {
    if (!isActiveView || typeof window === 'undefined') return;
    if (customDefaultCenter) {
      queueMicrotask(() => setShowFirstVisitLocationToast(false));
      return;
    }
    try {
      const dismissed =
        window.localStorage.getItem(STORAGE_KEY_MAP_PROMPT_DISMISSED) === '1';
      if (dismissed) return;

      const cookieMatch = document.cookie
        .split('; ')
        .find((row) => row.startsWith(`${MAP_SETTINGS_COOKIE_NAME}=`));
      if (cookieMatch) {
        const cookieSettings = parseMapSettings(
          decodeURIComponent(cookieMatch.split('=')[1] || '')
        );
        if (cookieSettings?.configured) return;
      }
    } catch {
      // ignore storage errors
    }

    const timer = window.setTimeout(() => {
      setShowFirstVisitLocationToast(true);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [isActiveView, customDefaultCenter]);

  // Pass 3 (P0): on the mobile bottom-sheet layout the bottom-anchored toast covered the sheet
  // size controls and the first card CTAs. Anchor it to the top edge of the map viewport instead.
  const [locationToastTopPx, setLocationToastTopPx] = useState<number | null>(
    null
  );

  useEffect(() => {
    return () => {
      if (cameraDebounceRef.current) {
        clearTimeout(cameraDebounceRef.current);
      }
      if (searchAreaDebounceRef.current) {
        clearTimeout(searchAreaDebounceRef.current);
      }
    };
  }, []);

  const handleViewportSync = useCallback(
    (
      bounds: MapViewportBounds,
      centerPt: LatLngPoint,
      z: number,
      isUserInteraction = false
    ) => {
      const distFromInitialCenter = calculateDistanceMeters(
        centerPt,
        effectiveDefaultCenter
      );

      const hasRealBounds =
        bounds &&
        Number.isFinite(bounds.north) &&
        Number.isFinite(bounds.south) &&
        Number.isFinite(bounds.east) &&
        Number.isFinite(bounds.west) &&
        bounds.north > bounds.south &&
        bounds.east > bounds.west;
      const canonicalBounds = hasRealBounds
        ? bounds
        : computeDefaultViewportBounds(centerPt, z);

      // Ignore the initial mount idle callback so initial bounds stay deterministic across all viewports
      if (
        !hasInitializedBoundsRef.current &&
        distFromInitialCenter < 100 &&
        Math.abs(z - 14) < 0.25
      ) {
        hasInitializedBoundsRef.current = true;
        liveMapBoundsRef.current = canonicalBounds;
        lastFetchedCameraRef.current = {
          lat: centerPt.lat,
          lng: centerPt.lng,
          zoom: z,
        };
        return;
      }
      hasInitializedBoundsRef.current = true;

      if (cameraDebounceRef.current) {
        clearTimeout(cameraDebounceRef.current);
        cameraDebounceRef.current = null;
      }

      const commitSync = () => {
        liveMapBoundsRef.current = canonicalBounds;
        setLiveViewportBounds(canonicalBounds);
        setCurrentMapCenter(centerPt);
        setMapCenter((prev) => {
          if (
            Math.abs(prev.lat - centerPt.lat) < 0.00005 &&
            Math.abs(prev.lng - centerPt.lng) < 0.00005
          ) {
            return prev;
          }
          return centerPt;
        });
        setMapZoomLevel((prev) => (Math.abs(prev - z) < 0.05 ? prev : z));

        if (suppressNextCameraMoveRef.current) {
          suppressNextCameraMoveRef.current = false;
          return;
        }

        // Only mark the map area dirty when triggered by genuine user interaction AND exceeding meaningful center/zoom threshold
        if (isUserInteraction) {
          if (activeHubSlug) {
            writeHubMapState(activeHubSlug, centerPt, z);
          }
          const prevCam = lastFetchedCameraRef.current;
          const exceededCameraThreshold =
            Math.abs(centerPt.lat - prevCam.lat) > 0.0015 ||
            Math.abs(centerPt.lng - prevCam.lng) > 0.0015 ||
            Math.abs(z - prevCam.zoom) >= 0.5;

          if (
            exceededCameraThreshold ||
            hasMeaningfulViewportChange(
              appliedBoundsRef.current,
              canonicalBounds,
              appliedZoomRef.current,
              z
            )
          ) {
            hasUserPannedOrZoomedRef.current = true;
            setHasCameraMoved(true);
          }
        }

        if (universalStatusTimeoutRef.current) {
          clearTimeout(universalStatusTimeoutRef.current);
        }
        universalStatusTimeoutRef.current = setTimeout(() => {
          setUniversalMapStatus('idle');
          if (useVectorStylePreview || !apiKeyAvailable) {
            onSettledVectorCenterRef.current?.(centerPt);
          }
        }, 120);
      };

      // Google Maps already debounces on `idle` (~150ms); commit immediately without double-delaying.
      if (useVectorStylePreview || !apiKeyAvailable) {
        cameraDebounceRef.current = setTimeout(commitSync, 150);
      } else {
        commitSync();
      }
    },
    [
      effectiveDefaultCenter,
      setCurrentMapCenter,
      activeHubSlug,
      useVectorStylePreview,
      apiKeyAvailable,
    ]
  );

  const [userLocation, setUserLocation] = useState<LatLngPoint | null>(null);
  const [isGeolocationPromptOpen, setIsGeolocationPromptOpen] = useState(false);
  const [activeRouteTarget, setActiveRouteTarget] = useState<Listing | null>(
    null
  );
  const [isSettingManualOrigin, setIsSettingManualOrigin] =
    useState<boolean>(false);
  const [activeRouteEstimate, setActiveRouteEstimate] =
    useState<RouteEstimateSummary | null>(null);
  const pendingRouteListingRef = useRef<Listing | null>(null);

  // v42c: Google Maps-style Live Navigation & Uber-style Live Trip Tracking
  const enableLiveNavigation =
    appConfigOperations?.enable_live_navigation !== false;
  const enableLiveTracking =
    appConfigOperations?.enable_live_tracking !== false;
  const [activeLiveNav, setActiveLiveNav] =
    useState<ActiveNavigationSession | null>(null);
  const [liveNavPosition, setLiveNavPosition] = useState<LatLngPoint | null>(
    null
  );
  const [liveNavHeading, setLiveNavHeading] = useState<number>(0);
  const [liveNavRawGpsHeading, setLiveNavRawGpsHeading] = useState<number | null>(null);
  const [liveNavSpeedMps, setLiveNavSpeedMps] = useState<number | null>(null);
  const [liveNavSpeedKmh, setLiveNavSpeedKmh] = useState<number | null>(null);
  const [liveNavAccuracyM, setLiveNavAccuracyM] = useState<number | null>(null);
  const [liveNavFollow, setLiveNavFollow] = useState<boolean>(true);
  const [liveNavHeadingUp, setLiveNavHeadingUp] = useState<boolean>(true);
  const [liveNavCameraMode, setLiveNavCameraMode] =
    useState<NavigationCameraMode>('follow_heading');
  const [liveNavVectorRotateSupported, setLiveNavVectorRotateSupported] =
    useState<boolean>(true);
  const [is3DTilt, setIs3DTilt] = useState<boolean>(false);
  const [is3dNav, setIs3dNav] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('dd_nav_3d_enabled') === '1';
    } catch {
      return false;
    }
  });
  const handleToggle3dNav = useCallback(() => {
    setIs3dNav((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('dd_nav_3d_enabled', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);
  const [liveNavRerouting, setLiveNavRerouting] = useState<boolean>(false);
  const [liveNavGpsWarning, setLiveNavGpsWarning] = useState<string | null>(
    null
  );
  const [liveNavEtaMins, setLiveNavEtaMins] = useState<number | null>(null);
  const [liveNavDistRemKm, setLiveNavDistRemKm] = useState<number | null>(null);
  const [routeAutoStarted, setRouteAutoStarted] = useState<boolean>(false);
  const prevLiveNavPosRef = useRef<LatLngPoint | null>(null);

  const { heading: fusedLiveNavHeading } = useNavigationHeading({
    enabled: Boolean(activeLiveNav),
    position: liveNavPosition,
    gpsHeading: liveNavRawGpsHeading,
    gpsSpeedMps: liveNavSpeedMps,
    path: activeLiveNav?.path ?? [],
    destination: activeLiveNav?.destination ?? null,
    alpha: 0.22,
  });

  useEffect(() => {
    if (activeLiveNav && Number.isFinite(fusedLiveNavHeading)) {
      setLiveNavHeading(fusedLiveNavHeading);
    }
  }, [activeLiveNav, fusedLiveNavHeading]);

  // Distraction-free chrome toggle while Live Navigation is active
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (activeLiveNav) {
      document.body.classList.add('dd-live-nav-active');
    } else {
      document.body.classList.remove('dd-live-nav-active');
    }
    return () => {
      document.body.classList.remove('dd-live-nav-active');
    };
  }, [activeLiveNav]);

  // Hide floating assistant FAB during Route Preview so it never overlaps the bottom-left Route Dock
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (activeRouteTarget && !activeLiveNav) {
      document.body.classList.add('dd-route-preview-active');
    } else {
      document.body.classList.remove('dd-route-preview-active');
    }
    return () => {
      document.body.classList.remove('dd-route-preview-active');
    };
  }, [activeRouteTarget, activeLiveNav]);

  const [activeTrackTarget, setActiveTrackTarget] = useState<{
    entityType: LiveTrackingEntityType;
    entityId: string;
  } | null>(null);
  const [activeTrackPayload, setActiveTrackPayload] =
    useState<LiveTrackingPayload | null>(null);

  const handleStartLiveNavigation = useCallback(
    (session: ActiveNavigationSession) => {
      if (!enableLiveNavigation) return;
      void requestCompassPermissionSafe();
      const startPos = userLocation || session.origin;
      const originDriftM = haversineDistanceMeters(session.origin, startPos);
      const effectivePath =
        session.path.length >= 2 && originDriftM <= 25
          ? session.path
          : buildLamkaRoadRoutePath(startPos, session.destination);
      const effectiveDistM =
        originDriftM <= 25
          ? session.totalDistanceMeters
          : effectivePath.reduce(
              (acc, pt, i) =>
                i === 0 ? 0 : acc + haversineDistanceMeters(effectivePath[i - 1], pt),
              0
            );
      const effectiveSession: ActiveNavigationSession = {
        ...session,
        origin: startPos,
        path: effectivePath,
        steps:
          originDriftM <= 25
            ? session.steps
            : buildStepsFromPath(effectivePath, session.destinationTitle),
        totalDistanceMeters: effectiveDistM,
        totalDurationSeconds: estimateEtaSeconds(effectiveDistM, session.travelMode),
      };
      setActiveTrackTarget(null);
      setActiveTrackPayload(null);
      setActiveLiveNav(effectiveSession);
      setLiveNavPosition(startPos);
      prevLiveNavPosRef.current = startPos;
      setLiveNavRawGpsHeading(null);
      setLiveNavSpeedMps(null);
      setLiveNavHeading(
        computeRouteForwardBearing(startPos, effectivePath, effectiveSession.destination)
      );
      setLiveNavFollow(true);
      setLiveNavCameraMode('follow_heading');
      setLiveNavGpsWarning(null);
    },
    [enableLiveNavigation, userLocation]
  );

  const handleExitLiveNavigation = useCallback(() => {
    setActiveLiveNav(null);
    setLiveNavCameraMode('follow_heading');
    setLiveNavRawGpsHeading(null);
    setLiveNavSpeedMps(null);
    setLiveNavRerouting(false);
    setLiveNavGpsWarning(null);
  }, []);

  const handleChangeLiveNavTravelMode = useCallback(
    (mode: NavigationTravelMode) => {
      setActiveLiveNav((prev) => {
        if (!prev || prev.travelMode === mode) return prev;
        return {
          ...prev,
          travelMode: mode,
          totalDurationSeconds: estimateEtaSeconds(prev.totalDistanceMeters, mode),
        };
      });
    },
    []
  );

  const handleLiveNavTelemetrySnap = useCallback(
    (snap: { etaMins: number | null; distanceRemainingKm: number | null }) => {
      setLiveNavEtaMins(snap.etaMins);
      setLiveNavDistRemKm(snap.distanceRemainingKm);
    },
    []
  );

  // Stream throttled GPS telemetry automatically when Driver Desk launches in-app nav for an active PnD order
  useLiveTelemetryBroadcaster({
    entityType: 'pnd_delivery',
    entityId: activeLiveNav?.pndOrderId ?? null,
    enabled: Boolean(activeLiveNav?.pndOrderId && enableLiveTracking),
    activeStage: activeLiveNav?.pndStage ?? null,
    etaMins: liveNavEtaMins,
    distanceRemainingKm: liveNavDistRemKm,
    externalPosition:
      activeLiveNav?.pndOrderId && liveNavPosition
        ? {
            lat: liveNavPosition.lat,
            lng: liveNavPosition.lng,
            heading: fusedLiveNavHeading,
            speedKmh: liveNavSpeedKmh,
            accuracyM: liveNavAccuracyM,
          }
        : null,
  });

  // Live watchPosition ONLY while Live Navigation HUD is active
  useEffect(() => {
    if (!activeLiveNav) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLiveNavGpsWarning('GPS unavailable — showing planned route');
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const nextPt = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        const speedMps =
          typeof pos.coords.speed === 'number' &&
          Number.isFinite(pos.coords.speed) &&
          pos.coords.speed >= 0
            ? pos.coords.speed
            : null;
        setLiveNavSpeedMps(speedMps);
        setLiveNavSpeedKmh(speedMps !== null ? speedMps * 3.6 : null);

        if (
          typeof pos.coords.heading === 'number' &&
          Number.isFinite(pos.coords.heading) &&
          pos.coords.heading >= 0
        ) {
          setLiveNavRawGpsHeading(pos.coords.heading);
        } else {
          setLiveNavRawGpsHeading(null);
          const prevPt = prevLiveNavPosRef.current;
          if (
            prevPt &&
            speedMps !== null &&
            speedMps >= 1.2 &&
            haversineDistanceMeters(prevPt, nextPt) >= 4
          ) {
            setLiveNavRawGpsHeading(computeBearingDegrees(prevPt, nextPt));
          }
        }
        prevLiveNavPosRef.current = nextPt;
        setLiveNavPosition(nextPt);
        setUserLocation(nextPt);
        setLiveNavAccuracyM(pos.coords.accuracy ?? null);
        setLiveNavGpsWarning(null);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setLiveNavGpsWarning('Location permission denied — tap Google Maps ↗ or allow GPS');
        } else {
          setLiveNavGpsWarning('Weak GPS signal — retrying…');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 2_500,
        timeout: 12_000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [activeLiveNav]);

  // Phase 60-C / Explore Inline Booking: Docked panel mode inside Listings side panel / bottom sheet
  const [panelMode, setPanelMode] = useState<
    'listings' | 'pick_n_drop' | 'action'
  >('listings');
  const isPickNDropOpen = panelMode === 'pick_n_drop';
  const panelModeRef = useRef(panelMode);
  useEffect(() => {
    panelModeRef.current = panelMode;
  }, [panelMode]);
  // UniversalActionHost (Pass 1): ONE target for booking / print / restaurant / shop /
  // visit / enquiry. Rendered inside ExploreUnifiedSheet in normal & fullscreen modes.
  const [activeActionTarget, setActiveActionTarget] =
    useState<UniversalActionTarget | null>(null);
  const [isActionDirty, setIsActionDirty] = useState<boolean>(false);
  const isActionDirtyRef = useRef<boolean>(false);
  useEffect(() => {
    isActionDirtyRef.current = isActionDirty;
  }, [isActionDirty]);
  const [pendingSwitchListing, setPendingSwitchListing] =
    useState<Listing | null>(null);
  // Sheet state saved when an action or fullscreen mode overrides the list view.
  const sheetStateBeforeActionRef = useRef<MobileSheetState | null>(null);
  const sheetStateBeforeFullscreenRef = useRef<MobileSheetState | null>(null);
  const selectedListingIdBeforeActionRef = useRef<string | null>(null);

  // Fullscreen Map State (Native Fullscreen API + Graceful Viewport-Fill CSS Fallback on iOS/WebViews)
  const [isFullscreenMap, setIsFullscreenMap] = useState<boolean>(false);
  const onFullscreenMapChangeRef = useRef(onFullscreenMapChange);
  onFullscreenMapChangeRef.current = onFullscreenMapChange;

  // Never keep fullscreen active across view deactivation or component unmount
  useEffect(() => {
    if (!isActiveView) {
      setIsFullscreenMap(false);
      onFullscreenMapChangeRef.current?.(false);
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
    }
  }, [isActiveView]);

  useEffect(() => {
    return () => {
      onFullscreenMapChangeRef.current?.(false);
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
    };
  }, []);

  // Unified Sheet 3-State Size ('collapsed' | 'partial' | 'expanded') & Scroll Preservation
  const [mobileSheetState, setMobileSheetState] =
    useState<MobileSheetState>('partial');
  const [bookingLiveSummary, setBookingLiveSummary] =
    useState<UnifiedBookingLiveSummary | null>(null);
  const bookingLiveSummaryRef = useRef<UnifiedBookingLiveSummary | null>(null);
  const isActionOpen =
    panelMode === 'action' && Boolean(activeActionTarget);
  const handleBookingLiveSummaryChange = useCallback(
    (summary: UnifiedBookingLiveSummary) => {
      bookingLiveSummaryRef.current = summary;
      setBookingLiveSummary(summary);
    },
    []
  );
  const [pndPickup, setPndPickup] = useState<PickNDropPoint | null>(null);
  const [pndDropoff, setPndDropoff] = useState<PickNDropPoint | null>(null);
  const [pndPinTarget, setPndPinTarget] = useState<
    'pickup' | 'dropoff' | null
  >(null);
  const [pndTripType, setPndTripType] = useState<DeliveryTripType>('one_way');
  const [pndServiceType, setPndServiceType] =
    useState<DeliveryServiceMode>('parcel');
  const [pndVehicleSlug, setPndVehicleSlug] = useState<string | null>(null);
  const [pndRouteMetrics, setPndRouteMetrics] =
    useState<PickNDropRouteMetrics | null>(null);
  // v27a: live fare reported by PickNDropPanel for the map pill stage text
  const [pndActiveFareInr, setPndActiveFareInr] = useState<number | null>(null);
  const [pndIsRouting, setPndIsRouting] = useState<boolean>(false);
  const [pndRouteError, setPndRouteError] = useState<string | null>(null);
  const [pndRouteRetrySeq, setPndRouteRetrySeq] = useState<number>(0);
  const [copiedCoordsToast, setCopiedCoordsToast] = useState<string | null>(
    null
  );
  const [pndAttachedItem, setPndAttachedItem] = useState<{
    id?: string;
    title: string;
    qty?: number;
  } | null>(null);
  const [pndInitialNotes, setPndInitialNotes] = useState<string>('');
  // v26b: header-bar Reload for the Explore feed (replaces the "Showing 1–N | Reload" sub-row)
  const [feedReloadSeq, setFeedReloadSeq] = useState<number>(0);
  const [isFeedRefreshing, setIsFeedRefreshing] = useState<boolean>(false);
  const [urlSearchStr, setUrlSearchStr] = useState<string | null>(null);
  const isRoutePreviewActive = useMemo(
    () => Boolean(urlSearchStr && new URLSearchParams(urlSearchStr).get('showRoute')),
    [urlSearchStr]
  );
  const [customMapMarkers, setCustomMapMarkers] = useState<CustomMapMarker[]>(
    () => readPickNDropDraft().customMarkers
  );
  const [longPressTarget, setLongPressTarget] =
    useState<MapLongPressTarget | null>(null);
  const [pendingFocusListingId, setPendingFocusListingId] = useState<
    string | null
  >(null);
  // Pass V5: Guided Center-Crosshair Pick N Drop Route Picker (A <-> B)
  const [isPndPickerMode, setIsPndPickerMode] = useState<boolean>(false);
  const [pndPickerStep, setPndPickerStep] = useState<
    'pickup' | 'dropoff' | 'ready'
  >('pickup');
  const [pndPickerCenterLabel, setPndPickerCenterLabel] = useState<string>(
    'Pan map to center pin'
  );
  const [pndPickerSnappedListing, setPndPickerSnappedListing] =
    useState<Listing | null>(null);

  // Pass V10: Unified Route, Directions & Pick N Drop Journey Studio state
  const [isJourneyStudioOpen, setIsJourneyStudioOpen] = useState<boolean>(false);
  const [journeyTab, setJourneyTab] = useState<JourneyTabMode>('directions');
  const [journeyTravelMode, setJourneyTravelMode] =
    useState<JourneyTravelMode>('DRIVING');
  const [journeySteps, setJourneySteps] = useState<JourneyTurnStep[]>([]);
  const exploreGoogleMapRef = useRef<google.maps.Map | null>(null);
  const suppressNextMapClickAfterLongPressRef = useRef<boolean>(false);
  const suppressLongPressClearTimerRef = useRef<number | null>(null);
  const copiedToastTimerRef = useRef<number | null>(null);
  const mapLongPressTimerRef = useRef<number | null>(null);
  const mapLongPressRingTimerRef = useRef<number | null>(null);
  const mapLongPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const [longPressRingPoint, setLongPressRingPoint] = useState<{
    x: number;
    y: number;
  } | null>(null);

  const triggerCopyCoordsToast = useCallback((formattedCoords: string) => {
    setCopiedCoordsToast(formattedCoords);
    if (copiedToastTimerRef.current !== null) {
      window.clearTimeout(copiedToastTimerRef.current);
    }
    copiedToastTimerRef.current = window.setTimeout(() => {
      setCopiedCoordsToast(null);
      copiedToastTimerRef.current = null;
    }, 2600);
  }, []);

  const handlePndRoutingStateChange = useCallback(
    (state: { isRouting: boolean; error: string | null }) => {
      setPndIsRouting(state.isRouting);
      setPndRouteError(state.error);
    },
    []
  );

  const handleRetryPndRoute = useCallback(() => {
    setPndRouteError(null);
    setPndRouteRetrySeq((s) => s + 1);
  }, []);

  const handleClosePickNDrop = useCallback(() => {
    setPanelMode('listings');
    setPndPinTarget(null);
    setIsPndPickerMode(false);
    setPndPickerSnappedListing(null);
    patchPickNDropDraft({ activePinTarget: null });
    if (isFullscreenMap) {
      setMobileSheetState('collapsed');
    }
  }, [isFullscreenMap]);

  // Pass V3-B: Keep shared cross-page Pick N Drop draft & custom markers in sync
  const updatePndPickup = useCallback((next: PickNDropPoint | null) => {
    setPndPickup(next);
    patchPickNDropDraft({ pickup: next });
  }, []);

  const updatePndDropoff = useCallback((next: PickNDropPoint | null) => {
    setPndDropoff(next);
    patchPickNDropDraft({ dropoff: next });
  }, []);

  // v26a: `X` on the Pick N Drop pill / drawer = full reset (A, B, route, parcel prefill) + exit
  const handleResetAndClosePickNDrop = useCallback(() => {
    setPndPickup(null);
    setPndDropoff(null);
    setPndRouteMetrics(null);
    setPndRouteError(null);
    setPndIsRouting(false);
    setPndAttachedItem(null);
    setPndInitialNotes('');
    setPndActiveFareInr(null);
    setPndPickerStep('pickup');
    patchPickNDropDraft({ pickup: null, dropoff: null, activePinTarget: null });
    handleClosePickNDrop();
  }, [handleClosePickNDrop]);

  const handleMovePickup = useCallback(
    (coords: { lat: number; lng: number }) => {
      const instant = resolveInstantCoordinateLabel(
        coords.lat,
        coords.lng,
        appConfigLocalities
      );
      updatePndPickup({ lat: coords.lat, lng: coords.lng, label: instant });
      void resolveCoordinateLocalityAsync(
        coords.lat,
        coords.lng,
        appConfigLocalities
      ).then((resolved) => {
        setPndPickup((prev) => {
          if (
            !prev ||
            prev.lat !== coords.lat ||
            prev.lng !== coords.lng
          ) {
            return prev;
          }
          const updated = { ...prev, label: resolved };
          patchPickNDropDraft({ pickup: updated });
          return updated;
        });
      });
    },
    [appConfigLocalities, updatePndPickup]
  );

  const handleMoveDropoff = useCallback(
    (coords: { lat: number; lng: number }) => {
      const instant = resolveInstantCoordinateLabel(
        coords.lat,
        coords.lng,
        appConfigLocalities
      );
      updatePndDropoff({ lat: coords.lat, lng: coords.lng, label: instant });
      void resolveCoordinateLocalityAsync(
        coords.lat,
        coords.lng,
        appConfigLocalities
      ).then((resolved) => {
        setPndDropoff((prev) => {
          if (
            !prev ||
            prev.lat !== coords.lat ||
            prev.lng !== coords.lng
          ) {
            return prev;
          }
          const updated = { ...prev, label: resolved };
          patchPickNDropDraft({ dropoff: updated });
          return updated;
        });
      });
    },
    [appConfigLocalities, updatePndDropoff]
  );

  const handleSaveCustomMarker = useCallback(
    (lat: number, lng: number, label: string) => {
      const nextMarker: CustomMapMarker = {
        id: `cm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        lat,
        lng,
        label: label.trim() || `Marked Point (${lat.toFixed(4)}°, ${lng.toFixed(4)}°)`,
        createdAt: Date.now(),
      };
      setShowCustomUserMarkers(true);
      setCustomMapMarkers((prev) => {
        const next = [nextMarker, ...prev].slice(0, 25);
        patchPickNDropDraft({ customMarkers: next });
        return next;
      });
    },
    []
  );

  const handleMoveCustomMarker = useCallback(
    (id: string, coords: { lat: number; lng: number }) => {
      setCustomMapMarkers((prev) => {
        const next = prev.map((m) =>
          m.id === id ? { ...m, lat: coords.lat, lng: coords.lng } : m
        );
        patchPickNDropDraft({ customMarkers: next });
        return next;
      });
    },
    []
  );

  const handleRemoveCustomMarker = useCallback((id: string) => {
    setCustomMapMarkers((prev) => {
      const next = prev.filter((m) => m.id !== id);
      patchPickNDropDraft({ customMarkers: next });
      return next;
    });
  }, []);

  const handleOpenPickNDropDrawer = useCallback(() => {
    setPanelMode('pick_n_drop');
    setIsDrawToolboxOpen(false);
    setActiveDrawTool('none');
    setIsFullscreenMap(false);
    onFullscreenMapChange?.(false);
    if (typeof window !== 'undefined') {
      const profile = resolveResponsiveLayoutProfile(
        window.innerWidth,
        window.innerHeight
      );
      if (profile.isSplitScreen) {
        updateDesktopPanelOpen(true);
      } else {
        setMobileSheetState('expanded');
      }
    }
  }, [onFullscreenMapChange, updateDesktopPanelOpen]);

  const handleBookPickNDropForRoute = useCallback(
    (
      originPt: { lat: number; lng: number; label: string },
      destPt: { lat: number; lng: number; label: string }
    ) => {
      updatePndPickup(originPt);
      updatePndDropoff(destPt);
      setActiveRouteTarget(null);
      setActiveRouteEstimate(null);
      setIsSettingManualOrigin(false);
      handleOpenPickNDropDrawer();
    },
    [handleOpenPickNDropDrawer, updatePndDropoff, updatePndPickup]
  );

  const handleLongPressListing = useCallback(
    (listing: Listing, clientX: number, clientY: number) => {
      const rect = mapViewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(18);
      }
      setLongPressTarget({
        kind: 'listing',
        lat: listing.coordinates.lat,
        lng: listing.coordinates.lng,
        label: listing.title,
        screenX: clientX - rect.left,
        screenY: clientY - rect.top,
        listing,
      });
    },
    []
  );

  const openMapLongPressAtClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      const rect = mapViewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      const screenX = clientX - rect.left;
      const screenY = clientY - rect.top;
      const exactPoint = resolveClientPointToLatLng(
        exploreGoogleMapRef.current,
        rect,
        clientX,
        clientY,
        liveViewportBounds,
        mapCenter
      );
      const lat = exactPoint.lat;
      const lng = exactPoint.lng;
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(18);
      }
      const instantLabel = resolveInstantCoordinateLabel(
        lat,
        lng,
        appConfigLocalities
      );
      setLongPressTarget({
        kind: 'map',
        lat,
        lng,
        label: instantLabel,
        screenX,
        screenY,
      });
      void resolveCoordinateLocalityAsync(lat, lng, appConfigLocalities).then(
        (resolved) => {
          setLongPressTarget((prev) =>
            prev && prev.kind === 'map' && prev.lat === lat && prev.lng === lng
              ? { ...prev, label: resolved }
              : prev
          );
        }
      );
    },
    [appConfigLocalities, liveViewportBounds, mapCenter]
  );

  const clearMapLongPressTimer = useCallback(() => {
    if (mapLongPressTimerRef.current !== null) {
      window.clearTimeout(mapLongPressTimerRef.current);
      mapLongPressTimerRef.current = null;
    }
    if (mapLongPressRingTimerRef.current !== null) {
      window.clearTimeout(mapLongPressRingTimerRef.current);
      mapLongPressRingTimerRef.current = null;
    }
    mapLongPressOriginRef.current = null;
    setLongPressRingPoint(null);
  }, []);

  const handleUserLocationResolved = useCallback(
    (userLoc: LatLngPoint) => {
      const targetZoom = 15;
      const newBounds = computeDefaultViewportBounds(userLoc, targetZoom);

      suppressNextCameraMoveRef.current = true;
      suppressNextIdleRef.current = true;
      hasUserPannedOrZoomedRef.current = true;
      setUserLocation(userLoc);
      setIsSettingManualOrigin(false);
      setMapCenter(userLoc);
      setCurrentMapCenter(userLoc);
      setMapZoomLevel(targetZoom);
      setLiveViewportBounds(newBounds);
      setAppliedViewportBounds(newBounds);
      appliedBoundsRef.current = newBounds;
      setAppliedMapZoom(targetZoom);
      appliedZoomRef.current = targetZoom;
      setHasCameraMoved(true);
      setSearchScope('map_area');

      setClusterExpansionTarget({
        center: userLoc,
        zoom: targetZoom,
        bounds: newBounds,
        seq: Date.now(),
        fitBounds: false,
      });

      if (pendingRouteListingRef.current) {
        setActiveRouteTarget(pendingRouteListingRef.current);
        pendingRouteListingRef.current = null;
      }

      setLocationStatus({
        type: 'success',
        message: `Centred map on your current device location (${userLoc.lat.toFixed(4)}°, ${userLoc.lng.toFixed(4)}°).`,
        timestamp: Date.now(),
      });
    },
    [setCurrentMapCenter]
  );

  // Step 4F-B & Phase 17 & Phase 25-B: Geolocation Locate Me Handler with Manual Center-Pin Fallback
  const handleLocateMe = useCallback(() => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      if (pendingRouteListingRef.current) {
        setActiveRouteTarget(pendingRouteListingRef.current);
        setIsSettingManualOrigin(true);
        pendingRouteListingRef.current = null;
      }
      setLocationStatus({
        type: 'error',
        message: 'Geolocation is not supported by your current browser environment.',
        timestamp: Date.now(),
      });
      return;
    }

    const savedPref = getSavedGeolocationPreference();
    if (savedPref === 'denied' && pendingRouteListingRef.current) {
      setActiveRouteTarget(pendingRouteListingRef.current);
      setIsSettingManualOrigin(true);
      pendingRouteListingRef.current = null;
      return;
    }

    if (savedPref !== 'granted') {
      setIsGeolocationPromptOpen(true);
      return;
    }

    setIsLocating(true);
    setLocationStatus(null);
    setAppStatus('locating');

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocating(false);
        clearAppStatus();
        const { latitude, longitude } = pos.coords;
        const userLoc: LatLngPoint = {
          lat: Number(latitude.toFixed(6)),
          lng: Number(longitude.toFixed(6)),
        };
        handleUserLocationResolved(userLoc);
      },
      (err) => {
        setIsLocating(false);
        setAppStatus('error', 'Location error');
        if (pendingRouteListingRef.current) {
          setActiveRouteTarget(pendingRouteListingRef.current);
          setIsSettingManualOrigin(true);
          pendingRouteListingRef.current = null;
        }
        let msg = 'Unable to determine your current location.';
        if (err.code === 1) {
          // PERMISSION_DENIED
          msg = 'Location access was denied. Pan the map to set your starting point manually.';
        } else if (err.code === 2) {
          // POSITION_UNAVAILABLE
          msg = 'Your location is currently unavailable. Pan the map to set your starting point manually.';
        } else if (err.code === 3) {
          // TIMEOUT
          msg = 'Location request timed out. Pan the map to set your starting point manually.';
        }
        setLocationStatus({
          type: 'error',
          message: msg,
          timestamp: Date.now(),
        });
      },
      HIGH_ACCURACY_GPS_OPTIONS
    );
  }, [handleUserLocationResolved]);

  const handleGetDirectionsToListing = useCallback(
    (targetListing: Listing) => {
      setDiscoveryMode('map');
      setIsSettingManualOrigin(false);
      setActiveRouteTarget(targetListing);
    },
    []
  );

  const handleBoundsOnlySync = useCallback((bounds: MapViewportBounds) => {
    if (!hasInitializedBoundsRef.current) {
      hasInitializedBoundsRef.current = true;
      return;
    }
    setUniversalMapStatus('moving');
    clearMapLongPressTimer();
    if (universalStatusTimeoutRef.current) {
      clearTimeout(universalStatusTimeoutRef.current);
    }
    universalStatusTimeoutRef.current = setTimeout(() => {
      setUniversalMapStatus('idle');
    }, 260);
    setLiveViewportBounds((prev) => {
      if (
        Math.abs(prev.north - bounds.north) < 0.00005 &&
        Math.abs(prev.south - bounds.south) < 0.00005 &&
        Math.abs(prev.east - bounds.east) < 0.00005 &&
        Math.abs(prev.west - bounds.west) < 0.00005
      ) {
        return prev;
      }
      liveMapBoundsRef.current = bounds;
      return bounds;
    });
  }, [clearMapLongPressTimer]);

  // Selected & Hovered Listing State (Parts F & G + Phase 50-B Single-Listing Full Fetch)
  const [selectedListingId, setSelectedListingId] = useState<string | null>(
    null
  );
  // v38d: publish "explore has a selected listing" so AppShell can auto-hide the
  // GlobalAnnouncementBar (same window-event pattern as dd:console-drawer-change).
  const hasExploreSelection = Boolean(selectedListingId);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const publish = (selected: boolean) => {
      if (selected) root.dataset.exploreListingSelected = 'true';
      else delete root.dataset.exploreListingSelected;
      window.dispatchEvent(new Event('dd:explore-selection-change'));
    };
    publish(hasExploreSelection);
    return () => publish(false);
  }, [hasExploreSelection]);
  const [selectedFullListingsById, setSelectedFullListingsById] = useState<
    Record<string, Listing>
  >({});
  const [isLoadingSelectedDetails, setIsLoadingSelectedDetails] =
    useState<boolean>(false);
  const [hoveredListingId, setHoveredListingId] = useState<string | null>(null);
  const [summaryModalListing, setSummaryModalListing] =
    useState<Listing | null>(null);

  // Suppress SelectedListingCard whenever Pick N Drop or Explore Booking mode becomes active
  useEffect(() => {
    if (!isPickNDropOpen && !isActionOpen) return;
    if (isPickNDropOpen) {
      selectedListingIdBeforeActionRef.current = null;
    }
    setSelectedListingId(null);
    setSummaryModalListing(null);
  }, [isPickNDropOpen, isActionOpen]);
  const [pendingCivicDeepLinkId, setPendingCivicDeepLinkId] = useState<
    string | null
  >(null);

  // Hovered or Tapped Cluster Summary State (Part G)
  const [activeClusterSummary, setActiveClusterSummary] = useState<{
    id: string;
    center: LatLngPoint;
    items: Listing[];
  } | null>(null);

  // Scroll Preservation Refs
  const unifiedSheetScrollRef = useRef<HTMLDivElement | null>(null);
  const unifiedSheetScrollTopRef = useRef<number>(0);
  const listModeContainerRef = useRef<HTMLDivElement | null>(null);
  const listModeScrollTopRef = useRef<number>(0);
  const lastAutoScrolledListingIdRef = useRef<string | null>(null);
  const lastHandledFocusSeqRef = useRef<number | null>(null);
  const sheetDragStartYRef = useRef<number | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const lastAppliedSearchRef = useRef<string | null>(null);
  const consumedPndParamsKeyRef = useRef<string | null>(null);
  const prevUrlModeRef = useRef<string>('');
  const latestListingsPoolRef = useRef<Listing[]>([]);

  useEffect(() => {
    latestListingsPoolRef.current = [...livePublishedPayload, ...listings];
  }, [livePublishedPayload, listings]);

  // Phase 68-B & 70-B: Smoothly pan & zoom map camera, clear previous hub filters/payloads, and isolate cache whenever activeHub.id changes
  const prevActiveHubIdRef = useRef<string>(activeHubId);
  useEffect(() => {
    if (!activeHubId) return;
    if (
      prevActiveHubIdRef.current &&
      prevActiveHubIdRef.current !== activeHubId
    ) {
      prevActiveHubIdRef.current = activeHubId;

      // 1. Cancel pending map/search debouncers
      if (cameraDebounceRef.current) {
        clearTimeout(cameraDebounceRef.current);
        cameraDebounceRef.current = null;
      }
      if (searchAreaDebounceRef.current) {
        clearTimeout(searchAreaDebounceRef.current);
        searchAreaDebounceRef.current = null;
      }

      // 2. Read hub map state cache or fallback to active hub center & zoom
      const cachedMapState = activeHubSlug ? readHubMapState(activeHubSlug) : null;
      // v40s: an explicit URL deep link inside this hub wins over the hub default
      // (the hub id hydrates after mount, which used to reset ?lat=&lng=&zoom=).
      const deepLinkCam = urlDeepLinkCameraRef.current;
      const keepDeepLink =
        deepLinkCam !== null &&
        Math.abs(deepLinkCam.center.lat - activeHubCenterLat) <= 0.35 &&
        Math.abs(deepLinkCam.center.lng - activeHubCenterLng) <= 0.35;
      const nextCenter: LatLngPoint =
        keepDeepLink && deepLinkCam
          ? deepLinkCam.center
          : cachedMapState
          ? cachedMapState.center
          : {
              lat: activeHubCenterLat,
              lng: activeHubCenterLng,
            };
      const nextZoom =
        keepDeepLink && deepLinkCam
          ? deepLinkCam.zoom
          : cachedMapState?.zoom || activeHubDefaultZoom || 14;
      const nextBounds = computeDefaultViewportBounds(nextCenter, nextZoom);

      suppressNextCameraMoveRef.current = true;
      suppressNextIdleRef.current = true;
      hasUserPannedOrZoomedRef.current = false;
      hasUrlDeepLinkCameraRef.current = keepDeepLink;
      if (!keepDeepLink) urlDeepLinkCameraRef.current = null;

      queueMicrotask(() => {
        // Hydrate cached listings for the new hub or clear immediately to avoid cross-hub leak
        const cachedListings = activeHubSlug ? readHubListingsCache(activeHubSlug) : null;
        if (cachedListings && cachedListings.length > 0) {
          setLivePublishedPayload(cachedListings);
          setHasLoadedLivePayload(true);
          setIsLiveFetching(false);
        } else {
          setLivePublishedPayload([]);
          setHasLoadedLivePayload(false);
          setIsLiveFetching(true);
        }

        // Reset vehicle listings and set loading
        setVehicleListings([]);
        setIsVehiclesLoading(true);

        setSelectedLocality('all');
        setSelectedSubcategoryId(null);
        setSelectedListingId(null);
        setSelectedPropertyType('all');
        setMinRating(0);
        setVerifiedOnly(false);
        setPriceRangeFilter('all');
        setAvailableOnly(false);
        setHas360Only(false);
        setHasCatalogueOnly(false);
        setActiveSpatialFilterShapeId(null);
        setSummaryModalListing(null);
        setActiveClusterSummary(null);
        setMapCenter(nextCenter);
        setCurrentMapCenter(nextCenter);
        setMapZoomLevel(nextZoom);
        setAppliedMapZoom(nextZoom);
        appliedZoomRef.current = nextZoom;
        setLiveViewportBounds(nextBounds);
        setAppliedViewportBounds(nextBounds);
        appliedBoundsRef.current = nextBounds;
        setHasCameraMoved(false);
        setClusterExpansionTarget({
          center: nextCenter,
          zoom: nextZoom,
          bounds: nextBounds,
          seq: Date.now(),
          fitBounds: false,
        });
      });
    } else {
      prevActiveHubIdRef.current = activeHubId;
    }
  }, [
    activeHubId,
    activeHubSlug,
    activeHubCenterLat,
    activeHubCenterLng,
    activeHubDefaultZoom,
    setSelectedLocality,
    setCurrentMapCenter,
  ]);

  // Phase 61-B, 65-B & Pass V11-A: Reactive URL deep-link hydration (?q=, ?vertical=, ?attr=, ?category=, ?locality=, ?mode=pick_n_drop, ?pnd=, ?pickupListingId=, ?listingId=, ?itemId=, ?itemTitle=, ?parcel=, ?serviceType=)
  useEffect(() => {
    if (typeof window === 'undefined' || urlSearchStr === null) return;
    if (lastAppliedSearchRef.current === urlSearchStr) return;

    const params = new URLSearchParams(urlSearchStr);
    const savedDraft = readPickNDropDraft();
    const civicParam = params.get('civic')?.trim();
    const focusListingParam =
      params.get('focusListing')?.trim() || params.get('listing')?.trim();
    // v21a (P0-23): map legacy/obsolete vertical aliases onto canonical listing_vertical keys
    const rawVerticalParam = params.get('vertical')?.trim().toLowerCase();
    const LEGACY_VERTICAL_ALIASES: Record<string, string> = {
      shop_retail: 'shop_catalogue',
      civic_public: 'public_civic',
      general_service: 'general',
      healthcare: 'public_civic',
      atm_bank: 'public_civic',
      govt_office: 'public_civic',
      school_college: 'public_civic',
      sports_turf: 'booking_venue',
      print_studio: 'print_digital',
      property_rental: 'real_estate',
      tourist_spot: 'general',
      fuel_ev: 'general',
    };
    const verticalParam = rawVerticalParam
      ? LEGACY_VERTICAL_ALIASES[rawVerticalParam] || rawVerticalParam
      : rawVerticalParam;
    const attrParamRaw = params.get('attr')?.trim() || '';
    const layerParam = params.get('layer')?.trim().toLowerCase() || '';
    const qParam = params.get('q')?.trim();
    const categoryParam = params.get('category')?.trim().toLowerCase();
    const rawLocalityParam = params.get('locality')?.trim();
    const localityParam = rawLocalityParam
      ? rawLocalityParam.replace(/_/g, '-')
      : undefined;
    const modeParam = params.get('mode')?.trim().toLowerCase() || '';
    const openNowParamRaw = (
      params.get('openNow') ||
      params.get('open_now') ||
      ''
    )
      .trim()
      .toLowerCase();
    const hasOpenNowParam =
      openNowParamRaw === '1' ||
      openNowParamRaw === 'true' ||
      openNowParamRaw === 'yes';
    const pndFlagParam = params.get('pnd')?.trim().toLowerCase() || '';
    const isPndFlagTrue =
      pndFlagParam === '1' || pndFlagParam === 'true' || pndFlagParam === 'yes';
    const pinTargetParam = params.get('pinTarget')?.trim().toLowerCase();
    const serviceTypeParam = params.get('serviceType')?.trim().toLowerCase();
    const tripModeParam = params.get('tripMode')?.trim().toLowerCase();
    const vehicleParam = params.get('vehicle')?.trim();
    const pickupListingIdParam =
      params.get('pickupListingId')?.trim() ||
      params.get('listingId')?.trim() ||
      '';
    const dropoffListingIdParam = params.get('dropoffListingId')?.trim() || '';
    const itemIdParam = params.get('itemId')?.trim() || '';
    const itemTitleParam =
      params.get('itemTitle')?.trim() || params.get('parcel')?.trim() || '';
    const itemQtyRaw = params.get('itemQty')?.trim() || '';
    const notesParam = params.get('notes')?.trim() || '';
    const focusLatRaw = params.get('focusLat') || params.get('lat');
    const focusLngRaw = params.get('focusLng') || params.get('lng');
    const zoomRaw = params.get('zoom');
    // v40s: fractional deep-link zoom (e.g. `zoom=17.5` from "Open Layout on Map"),
    // clamped to the 10–21 parcel / auto-satellite range.
    const requestedZoom = clampDeepLinkZoom(zoomRaw, 15);
    const pickupLatRaw = params.get('pickupLat');
    const pickupLngRaw = params.get('pickupLng');
    const pickupLabelParam = params.get('pickupLabel')?.trim();
    const dropoffLatRaw = params.get('dropoffLat');
    const dropoffLngRaw = params.get('dropoffLng');
    const dropoffLabelParam = params.get('dropoffLabel')?.trim();

    const prevMode = prevUrlModeRef.current;

    const parseCoord = (
      latStr: string | null,
      lngStr: string | null
    ): { lat: number; lng: number } | null => {
      if (!latStr || !lngStr) return null;
      const lat = Number.parseFloat(latStr);
      const lng = Number.parseFloat(lngStr);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        return null;
      }
      return { lat, lng };
    };

    const focusCoord = parseCoord(focusLatRaw, focusLngRaw);
    const routeToRaw = params.get('routeTo') || '';
    const routeNameParam = (params.get('routeName') || '').trim();
    const trackParam = parseTrackQueryParam(params.get('track'));
    const autoNavParam = params.get('nav') === '1' || params.get('nav') === 'true';
    const pndOrderParam = (params.get('pndOrder') || '').trim() || null;
    const pndStageRaw = (params.get('pndStage') || '').trim();
    const pndStageParam =
      pndStageRaw === 'to_pickup' || pndStageRaw === 'to_dropoff' || pndStageRaw === 'returning'
        ? pndStageRaw
        : null;
    const travelModeParam: NavigationTravelMode =
      (params.get('travelMode') || '').toUpperCase() === 'WALKING' ? 'WALKING' : 'DRIVING';
    const routeToParts = routeToRaw ? routeToRaw.split(',') : [];
    const routeToCoord =
      routeToParts.length === 2
        ? parseCoord(routeToParts[0].trim(), routeToParts[1].trim())
        : null;
    const pickupCoord = parseCoord(pickupLatRaw, pickupLngRaw);
    const dropoffCoord = parseCoord(dropoffLatRaw, dropoffLngRaw);

    const hasDraftPnd =
      (modeParam === 'pick_n_drop' || isPndFlagTrue) &&
      Boolean(
        savedDraft.pickup ||
          savedDraft.dropoff ||
          savedDraft.activePinTarget ||
          pinTargetParam === 'pickup' ||
          pinTargetParam === 'dropoff'
      );

    const hasPickNDropIntent =
      modeParam === 'pick_n_drop' ||
      isPndFlagTrue ||
      Boolean(
        pickupListingIdParam ||
          dropoffListingIdParam ||
          itemTitleParam ||
          pickupCoord ||
          dropoffCoord ||
          hasDraftPnd
      );

    const pndParamsKey = hasPickNDropIntent
      ? JSON.stringify([
          modeParam,
          pndFlagParam,
          pinTargetParam || '',
          serviceTypeParam || '',
          tripModeParam || '',
          vehicleParam || '',
          pickupListingIdParam,
          dropoffListingIdParam,
          pickupLatRaw || '',
          pickupLngRaw || '',
          pickupLabelParam || '',
          dropoffLatRaw || '',
          dropoffLngRaw || '',
          dropoffLabelParam || '',
          itemIdParam,
          itemTitleParam,
          itemQtyRaw,
          notesParam,
        ])
      : null;

    // If switching from /explore?mode=pick_n_drop back to /explore, cleanly exit Pick N Drop panel mode
    if (prevMode === 'pick_n_drop' && !hasPickNDropIntent) {
      prevUrlModeRef.current = modeParam;
      lastAppliedSearchRef.current = urlSearchStr;
      consumedPndParamsKeyRef.current = null;
      queueMicrotask(() => {
        handleClosePickNDrop();
      });
      return;
    }

    if (
      !civicParam &&
      !focusListingParam &&
      !verticalParam &&
      !attrParamRaw &&
      !qParam &&
      !categoryParam &&
      !localityParam &&
      !focusCoord &&
      !routeToCoord &&
      !trackParam &&
      !hasPickNDropIntent &&
      !hasOpenNowParam
    ) {
      prevUrlModeRef.current = modeParam;
      lastAppliedSearchRef.current = urlSearchStr;
      consumedPndParamsKeyRef.current = null;
      return;
    }

    const parsedAttrs = attrParamRaw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
      .map((a) => {
        if (a === 'rent') return 'for_rent';
        if (a === 'hourly') return 'hourly_turf';
        return a;
      });

    let cancelled = false;

    const resolveListingPoint = async (
      listingId: string
    ): Promise<PickNDropPoint | null> => {
      if (!listingId) return null;
      const inMem = latestListingsPoolRef.current.find((l) => l.id === listingId);
      if (
        inMem &&
        inMem.coordinates &&
        Number.isFinite(inMem.coordinates.lat) &&
        Number.isFinite(inMem.coordinates.lng)
      ) {
        const cleanName = splitSamplePrefix(inMem.title).title || inMem.title;
        return {
          lat: inMem.coordinates.lat,
          lng: inMem.coordinates.lng,
          label: inMem.locality ? `${cleanName} (${inMem.locality})` : cleanName,
        };
      }
      if (!isSupabaseConfigured()) return null;
      try {
        const { data } = await supabase
          .from('listings')
          .select('id, title, locality, lat, lng')
          .eq('id', listingId)
          .maybeSingle();
        if (!data) return null;
        const row = data as {
          title?: string | null;
          locality?: string | null;
          lat?: number | null;
          lng?: number | null;
        };
        const lat = Number(row.lat);
        const lng = Number(row.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const cleanName =
          splitSamplePrefix(row.title).title || row.title || 'Selected Place';
        return {
          lat,
          lng,
          label: row.locality ? `${cleanName} (${row.locality})` : cleanName,
        };
      } catch {
        return null;
      }
    };

    queueMicrotask(() => {
      if (cancelled) return;
      prevUrlModeRef.current = modeParam;
      lastAppliedSearchRef.current = urlSearchStr;

      if (civicParam) {
        setPendingCivicDeepLinkId(civicParam);
      }
      if (focusListingParam) {
        setPendingFocusListingId(focusListingParam);
      }
      // v42c: ?track=pnd:<id>|bus:<id>|vehicle:<id> activates Uber-style live tracker
      if (trackParam && enableLiveTracking) {
        setDiscoveryMode('map');
        setActiveLiveNav(null);
        setActiveRouteTarget(null);
        setActiveTrackTarget({
          entityType: trackParam.entityType,
          entityId: trackParam.entityId,
        });
      }
      // v42a/v42c: ?routeTo=lat,lng&routeName=... opens the in-app Explore Route Dock automatically
      if (routeToCoord) {
        const destTitle = routeNameParam || 'Selected Destination';
        setDiscoveryMode('map');
        setIsSettingManualOrigin(false);
        setActiveTrackTarget(null);
        setJourneyTab('directions');
        setActiveRouteTarget({
          id: focusListingParam || civicParam || `route-${routeToCoord.lat}-${routeToCoord.lng}`,
          title: destTitle,
          locality: routeNameParam || activeHubName || 'Lamka',
          address: routeNameParam || activeHubName || 'Lamka',
          category: 'public_place' as ListingCategory,
          subcategory: 'Directions Destination',
          coordinates: routeToCoord,
          shortDescription: '',
          fullDescription: '',
          status: 'published',
          verificationStatus: 'verified_demo',
          rating: 0,
          reviewCount: 0,
          price: 0,
          ownerId: '',
        } as unknown as Listing);

        if (autoNavParam && enableLiveNavigation && !routeAutoStarted) {
          const originPt = userLocation || effectiveDefaultCenter;
          const path = buildLamkaRoadRoutePath(originPt, routeToCoord);
          const distMeters = path.reduce(
            (acc, pt, i) => (i === 0 ? 0 : acc + haversineDistanceMeters(path[i - 1], pt)),
            0
          );
          setRouteAutoStarted(true);
          setActiveLiveNav({
            origin: originPt,
            destination: routeToCoord,
            originLabel: 'My Location',
            destinationTitle: destTitle,
            travelMode: travelModeParam,
            path,
            steps: buildStepsFromPath(path, destTitle),
            totalDistanceMeters: distMeters,
            totalDurationSeconds: estimateEtaSeconds(distMeters, travelModeParam),
            pndOrderId: pndOrderParam,
            pndStage: pndStageParam,
          });
          setLiveNavPosition(originPt);
          prevLiveNavPosRef.current = originPt;
          setLiveNavHeading(computeBearingDegrees(originPt, routeToCoord));
          setLiveNavFollow(true);
        }
      }
      if (hasOpenNowParam) {
        setOpenNowOnly(true);
      }
      if (
        Boolean(civicParam) ||
        layerParam === 'civic' ||
        verticalParam === 'public_civic' ||
        categoryParam === 'public_govt_services' ||
        categoryParam === 'public_place'
      ) {
        setShowCivicOnMap(true);
        setShowCivicInList(true);
      }
      if (
        verticalParam &&
        (isValidListingVertical(verticalParam) ||
          verticalParam === 'vehicle_fleet')
      ) {
        setSelectedVertical(verticalParam as ExploreVerticalFilter);
        setActiveVerticalAttributes(parsedAttrs);
      } else if (parsedAttrs.length > 0) {
        // F3: `?attr=for_rent` without `vertical` → infer the owning vertical so the
        // filter really applies (ambiguous attrs are dropped: no ghost badge count).
        const inferredVertical = inferVerticalFromAttributes(parsedAttrs);
        if (inferredVertical) {
          setSelectedVertical(inferredVertical);
          setActiveVerticalAttributes(parsedAttrs);
        }
      }

      if (qParam) {
        setSearchQuery(qParam);
        setSearchScope('global');
      }

      if (categoryParam) {
        if (
          categoryParam === 'vehicles_rentals' ||
          categoryParam === 'vehicles'
        ) {
          setSelectedCategory('vehicles');
        } else if (
          categoryParam === 'printing_digital_services' ||
          isPrintingDigitalCategorySlug(categoryParam)
        ) {
          setSelectedCategory('service');
          setSelectedSubcategoryId(categoryParam);
        } else if (
          categoryParam === 'hotels_homestays' ||
          categoryParam === 'hotel_stay'
        ) {
          setSelectedVertical('hotel_stay');
        } else if (categoryParam === 'public_govt_services') {
          setSelectedCategory('public_place');
        } else if (
          categoryParam === 'all' ||
          categoryParam === 'business' ||
          categoryParam === 'service' ||
          categoryParam === 'real_estate' ||
          categoryParam === 'public_place' ||
          categoryParam === 'sports'
        ) {
          setSelectedCategory(categoryParam);
        }
      }

      let cameraTarget: { lat: number; lng: number } | null = focusCoord;

      if (localityParam) {
        const localityPool =
          hubLocalities.length > 0 ? hubLocalities : appConfigLocalities;
        const matchedLoc =
          findLocalityNode(localityParam, localityPool) ||
          (rawLocalityParam && rawLocalityParam !== localityParam
            ? findLocalityNode(rawLocalityParam, localityPool)
            : null);
        const resolvedName =
          matchedLoc?.display_name ||
          localityParam
            .replace(/[-_]+/g, ' ')
            .replace(/\b\w/g, (ch) => ch.toUpperCase());
        setSelectedLocality(resolvedName);
        if (!cameraTarget) {
          const resolvedCam = resolveLocalityCoordinates(
            matchedLoc || localityParam,
            localityPool,
            activeHub
          );
          cameraTarget = { lat: resolvedCam.lat, lng: resolvedCam.lng };
        }
      }

      const panMapTo = (pt: { lat: number; lng: number }, zoomOverride?: number) => {
        const targetZoom =
          typeof zoomOverride === 'number' && Number.isFinite(zoomOverride)
            ? Math.max(DEEP_LINK_ZOOM_MIN, Math.min(DEEP_LINK_ZOOM_MAX, zoomOverride))
            : 15;
        const nextBounds = computeDefaultViewportBounds(pt, targetZoom);
        hasUrlDeepLinkCameraRef.current = true;
        urlDeepLinkCameraRef.current = { center: pt, zoom: targetZoom };
        suppressNextCameraMoveRef.current = true;
        suppressNextIdleRef.current = true;
        setMapCenter(pt);
        setMapZoomLevel(targetZoom);
        setLiveViewportBounds(nextBounds);
        setClusterExpansionTarget({
          center: pt,
          zoom: targetZoom,
          bounds: nextBounds,
          seq: Date.now(),
        });
      };

      const shouldHydratePndOnce =
        Boolean(hasPickNDropIntent && pndParamsKey) &&
        consumedPndParamsKeyRef.current !== pndParamsKey;

      if (shouldHydratePndOnce && pndParamsKey) {
        consumedPndParamsKeyRef.current = pndParamsKey;

        // v27a: a contextual launch (product / listing / summary / detail / print /
        // homepage shortcut) is always a FRESH start: wipe the previous A, B, route,
        // parcel prefill and vehicle tier before applying the new launch params, and
        // never resurrect a stale Point B from the saved cross-page draft.
        const isContextualLaunch = Boolean(
          pickupListingIdParam || pickupCoord || itemTitleParam
        );
        if (isContextualLaunch) {
          setPndRouteMetrics(null);
          setPndRouteError(null);
          setPndIsRouting(false);
          setPndActiveFareInr(null);
          setPndAttachedItem(null);
          setPndInitialNotes('');
          if (!dropoffCoord && !dropoffListingIdParam) {
            updatePndDropoff(null);
          }
          if (!pickupCoord) {
            updatePndPickup(null);
          }
        }

        const resolvedPickup = pickupCoord
          ? {
              lat: pickupCoord.lat,
              lng: pickupCoord.lng,
              label: pickupLabelParam || 'Selected Pickup Location',
            }
          : (modeParam === 'pick_n_drop' || isPndFlagTrue) &&
              !pickupListingIdParam
            ? savedDraft.pickup
            : null;

        const resolvedDropoff = dropoffCoord
          ? {
              lat: dropoffCoord.lat,
              lng: dropoffCoord.lng,
              label: dropoffLabelParam || 'Selected Dropoff Location',
            }
          : (modeParam === 'pick_n_drop' || isPndFlagTrue) &&
              !dropoffListingIdParam &&
              !isContextualLaunch
            ? savedDraft.dropoff
            : null;

        if (resolvedPickup) {
          updatePndPickup(resolvedPickup);
          if (!cameraTarget) {
            cameraTarget = { lat: resolvedPickup.lat, lng: resolvedPickup.lng };
          }
        }

        if (resolvedDropoff) {
          updatePndDropoff(resolvedDropoff);
          if (!cameraTarget) {
            cameraTarget = {
              lat: resolvedDropoff.lat,
              lng: resolvedDropoff.lng,
            };
          }
        }

        const resolvedServiceType: DeliveryServiceMode =
          serviceTypeParam === 'passenger' || serviceTypeParam === 'ride'
            ? 'passenger'
            : serviceTypeParam === 'gas' || serviceTypeParam === 'lpg'
              ? 'gas'
              : serviceTypeParam === 'parcel' || isContextualLaunch
                ? 'parcel'
                : savedDraft.serviceType;
        const resolvedTripMode: DeliveryTripType =
          tripModeParam === 'two_way'
            ? 'two_way'
            : isContextualLaunch
              ? 'one_way'
              : savedDraft.tripMode;
        const resolvedVehicleSlug =
          vehicleParam || (isContextualLaunch ? null : savedDraft.vehicleTypeSlug);
        setPndServiceType(resolvedServiceType);
        setPndTripType(resolvedTripMode);
        setPndVehicleSlug(resolvedVehicleSlug);

        if (itemTitleParam) {
          const parsedQty = Number.parseInt(itemQtyRaw, 10);
          setPndAttachedItem({
            id: itemIdParam || undefined,
            title: splitSamplePrefix(itemTitleParam).title || itemTitleParam,
            qty: Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1,
          });
        }
        if (notesParam) {
          setPndInitialNotes(notesParam);
        }

        const resolvedPinTarget: 'pickup' | 'dropoff' | null =
          pinTargetParam === 'pickup' || pinTargetParam === 'dropoff'
            ? pinTargetParam
            : (modeParam === 'pick_n_drop' || isPndFlagTrue) &&
                !pickupListingIdParam &&
                !itemTitleParam
              ? savedDraft.activePinTarget
              : null;

        setPanelMode('pick_n_drop');
        setIsFullscreenMap(false);
        setIsJourneyStudioOpen(false);
        if (resolvedPinTarget) {
          setPndPinTarget(resolvedPinTarget);
          setIsPndPickerMode(true);
          setPndPickerStep(resolvedPinTarget);
        } else if (
          (pickupListingIdParam || pickupCoord) &&
          !resolvedDropoff &&
          !dropoffListingIdParam
        ) {
          // v26a: contextual launch (product / listing / featured) → Point A prefilled, focus Point B
          setPndPinTarget('dropoff');
          setIsPndPickerMode(true);
          setPndPickerStep('dropoff');
        } else if (
          !pickupListingIdParam &&
          !itemTitleParam &&
          (!resolvedPickup || !resolvedDropoff)
        ) {
          setIsPndPickerMode(true);
          setPndPickerStep(!resolvedPickup ? 'pickup' : 'dropoff');
        } else {
          setIsPndPickerMode(false);
        }
        const profile = resolveResponsiveLayoutProfile(
          window.innerWidth,
          window.innerHeight
        );
        if (profile.isSplitScreen) {
          updateDesktopPanelOpen(true);
        } else {
          setMobileSheetState(
            resolvedPinTarget ||
              ((pickupListingIdParam || pickupCoord) &&
                !resolvedDropoff &&
                !dropoffListingIdParam) ||
              (!pickupListingIdParam &&
                !itemTitleParam &&
                (!resolvedPickup || !resolvedDropoff))
              ? 'collapsed'
              : 'expanded'
          );
        }

        if (pickupListingIdParam && !(pickupCoord && pickupLabelParam)) {
          void resolveListingPoint(pickupListingIdParam).then((pt) => {
            if (cancelled || !pt) return;
            updatePndPickup(pt);
            if (!cameraTarget) {
              panMapTo({ lat: pt.lat, lng: pt.lng });
            }
          });
        }
        if (dropoffListingIdParam && !(dropoffCoord && dropoffLabelParam)) {
          void resolveListingPoint(dropoffListingIdParam).then((pt) => {
            if (cancelled || !pt) return;
            updatePndDropoff(pt);
            if (!cameraTarget && !pickupListingIdParam) {
              panMapTo({ lat: pt.lat, lng: pt.lng });
            }
          });
        }
      } else if (!hasPickNDropIntent) {
        consumedPndParamsKeyRef.current = null;
      }

      if (cameraTarget) {
        panMapTo(cameraTarget, requestedZoom);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    appConfigLocalities,
    handleClosePickNDrop,
    setSelectedLocality,
    updateDesktopPanelOpen,
    updatePndDropoff,
    updatePndPickup,
    urlSearchStr,
  ]);

  // Step 4C: Track viewport dimensions & responsive layout profile (Hydration-Safe)
  const [viewportDims, setViewportDims] = useState<{
    width: number;
    height: number;
  }>({ width: 1440, height: 900 });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let prevSplit = resolveResponsiveLayoutProfile(
      window.innerWidth,
      window.innerHeight
    ).isSplitScreen;
    const syncViewport = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      setViewportDims((prev) =>
        prev.width === w && prev.height === h ? prev : { width: w, height: h }
      );
      const nextProfile = resolveResponsiveLayoutProfile(w, h);
      suppressNextCameraMoveRef.current = true;
      if (prevSplit && !nextProfile.isSplitScreen) {
        setMobileSheetState((prev) =>
          selectedListingId ? 'collapsed' : prev === 'expanded' ? 'partial' : prev
        );
      }
      prevSplit = nextProfile.isSplitScreen;
    };
    queueMicrotask(syncViewport);
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
    };
  }, [selectedListingId]);

  const activeLayoutProfile = useMemo(
    () =>
      externalLayoutProfile ||
      resolveResponsiveLayoutProfile(viewportDims.width, viewportDims.height),
    [externalLayoutProfile, viewportDims.width, viewportDims.height]
  );

  const isSplitScreen = activeLayoutProfile.isSplitScreen;
  const isMobileLandscape = activeLayoutProfile.isMobileLandscape;
  const isTabletPortrait = activeLayoutProfile.isTabletPortrait;
  const isDesktopViewport = activeLayoutProfile.isDesktop;

  const handleSetHeaderVisibleRef = useRef<
    ((visible: boolean, force?: boolean) => void) | null
  >(null);
  const fullscreenHistoryPushedRef = useRef<boolean>(false);

  const exitFullscreenMap = useCallback(
    (options?: { fromPopstate?: boolean }) => {
      suppressNextCameraMoveRef.current = true;
      if (panelMode === 'listings') {
        if (isSplitScreen) {
          updateDesktopPanelOpen(true);
          if (mobileSheetState === 'collapsed') {
            setMobileSheetState('partial');
          }
        } else if (sheetStateBeforeFullscreenRef.current) {
          if (mobileSheetState === 'collapsed') {
            setMobileSheetState(sheetStateBeforeFullscreenRef.current);
          }
        }
        sheetStateBeforeFullscreenRef.current = null;
      } else if (isSplitScreen) {
        updateDesktopPanelOpen(true);
      }

      setIsFullscreenMap(false);
      onFullscreenMapChange?.(false);
      handleSetHeaderVisibleRef.current?.(true, true);

      if (typeof document !== 'undefined') {
        try {
          const docWithWebkit = document as Document & {
            webkitFullscreenElement?: Element | null;
            webkitExitFullscreen?: () => Promise<void> | void;
          };
          if (document.fullscreenElement && document.exitFullscreen) {
            void document.exitFullscreen().catch(() => {});
          } else if (
            docWithWebkit.webkitFullscreenElement &&
            docWithWebkit.webkitExitFullscreen
          ) {
            void docWithWebkit.webkitExitFullscreen();
          }
        } catch {
          // ignore fullscreen exit errors
        }
      }

      if (
        !options?.fromPopstate &&
        fullscreenHistoryPushedRef.current &&
        typeof window !== 'undefined'
      ) {
        fullscreenHistoryPushedRef.current = false;
        try {
          if (window.history.state?.ddFullscreenMap) {
            window.history.back();
          }
        } catch {
          // ignore history errors
        }
      } else {
        fullscreenHistoryPushedRef.current = false;
      }

      if (typeof window !== 'undefined') {
        const triggerMapResize = () => {
          const gMap = exploreGoogleMapRef.current;
          if (gMap && typeof google !== 'undefined' && google.maps?.event) {
            google.maps.event.trigger(gMap, 'resize');
          }
        };
        window.requestAnimationFrame(triggerMapResize);
        window.setTimeout(triggerMapResize, 160);
      }
    },
    [
      panelMode,
      mobileSheetState,
      isSplitScreen,
      onFullscreenMapChange,
      updateDesktopPanelOpen,
    ]
  );

  const toggleFullscreenMap = useCallback(() => {
    if (isFullscreenMap) {
      exitFullscreenMap();
      return;
    }
    suppressNextCameraMoveRef.current = true;
    if (panelMode === 'listings') {
      sheetStateBeforeFullscreenRef.current = mobileSheetState;
      setMobileSheetState('collapsed');
    } else if (panelMode === 'pick_n_drop' && isSplitScreen && !isPndPickerMode) {
      setMobileSheetState('partial');
    } else if (panelMode === 'action' && isSplitScreen) {
      setMobileSheetState('expanded');
    }
    setIsFullscreenMap(true);
    onFullscreenMapChange?.(true);

    if (typeof window !== 'undefined') {
      try {
        window.history.pushState(
          { ...(window.history.state || {}), ddFullscreenMap: true },
          ''
        );
        fullscreenHistoryPushedRef.current = true;
      } catch {
        fullscreenHistoryPushedRef.current = false;
      }
      const triggerMapResize = () => {
        const gMap = exploreGoogleMapRef.current;
        if (gMap && typeof google !== 'undefined' && google.maps?.event) {
          google.maps.event.trigger(gMap, 'resize');
        }
      };
      window.requestAnimationFrame(triggerMapResize);
      window.setTimeout(triggerMapResize, 140);
    }
  }, [
    isFullscreenMap,
    exitFullscreenMap,
    panelMode,
    mobileSheetState,
    isSplitScreen,
    isPndPickerMode,
    onFullscreenMapChange,
  ]);

  // Listen to native fullscreenchange / webkitfullscreenchange, Escape key, and Android back gesture (popstate)
  useEffect(() => {
    if (!isFullscreenMap || typeof window === 'undefined') return;

    const handleNativeFullscreenChange = () => {
      const docWithWebkit = document as Document & {
        webkitFullscreenElement?: Element | null;
      };
      if (!document.fullscreenElement && !docWithWebkit.webkitFullscreenElement) {
        exitFullscreenMap();
      }
    };

    const handlePopState = () => {
      if (fullscreenHistoryPushedRef.current) {
        fullscreenHistoryPushedRef.current = false;
        exitFullscreenMap({ fromPopstate: true });
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        exitFullscreenMap();
      }
    };

    document.addEventListener('fullscreenchange', handleNativeFullscreenChange);
    document.addEventListener(
      'webkitfullscreenchange',
      handleNativeFullscreenChange
    );
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener(
        'fullscreenchange',
        handleNativeFullscreenChange
      );
      document.removeEventListener(
        'webkitfullscreenchange',
        handleNativeFullscreenChange
      );
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isFullscreenMap, exitFullscreenMap]);

  // Always collapse the filter/category tray on route entry, query navigation,
  // or short mobile landscape viewports so it never persists open across page loads.
  useEffect(() => {
    if (!isActiveView && !isMobileLandscape) return;
    queueMicrotask(() => {
      setIsDiscoveryCollapsed(true);
      setIsDesktopCategoriesExpanded(false);
    });
  }, [isActiveView, urlSearchStr, isMobileLandscape]);

  const pndCrosshairOffsetYpx = useMemo(() => {
    if (!isPickNDropOpen || !isPndPickerMode || pndPickerStep === 'ready') {
      return 0;
    }
    return isSplitScreen ? -28 : -44;
  }, [isPickNDropOpen, isPndPickerMode, pndPickerStep, isSplitScreen]);

  const [projectedPndCrosshairCoords, setProjectedPndCrosshairCoords] =
    useState<LatLngPoint | null>(null);
  const pndLocalityTimerRef = useRef<number | null>(null);
  const mapCenterRef = useRef<LatLngPoint>(mapCenter);
  useEffect(() => {
    mapCenterRef.current = mapCenter;
  }, [mapCenter]);

  const resolvedPndCrosshairCoords = useMemo<LatLngPoint>(() => {
    if (
      isPndPickerMode &&
      pndPickerStep !== 'ready' &&
      projectedPndCrosshairCoords
    ) {
      return projectedPndCrosshairCoords;
    }
    return {
      lat: roundCoord(mapCenter.lat, 6),
      lng: roundCoord(mapCenter.lng, 6),
    };
  }, [
    isPndPickerMode,
    pndPickerStep,
    projectedPndCrosshairCoords,
    mapCenter.lat,
    mapCenter.lng,
  ]);

  // Step 4C Part A & C + Step 4D DEF-04: Split-Screen Proportions + LocalStorage Persistence & Demo Reset
  const [customSplitByProfile, setCustomSplitByProfile] = useState<
    Partial<Record<ResponsiveLayoutProfile, number>>
  >({});
  const [isResizingSplit, setIsResizingSplit] = useState<boolean>(false);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const savedSplitRaw = localStorage.getItem(SPLIT_PCT_STORAGE_KEY);
        if (savedSplitRaw) {
          const parsed = JSON.parse(savedSplitRaw);
          if (parsed && typeof parsed === 'object') {
            const validSplit: Partial<
              Record<ResponsiveLayoutProfile, number>
            > = {};
            (
              [
                'mobile-landscape',
                'tablet-landscape',
                'desktop',
              ] as ResponsiveLayoutProfile[]
            ).forEach((prof) => {
              const val = (parsed as Record<string, unknown>)[prof];
              if (typeof val === 'number' && Number.isFinite(val)) {
                validSplit[prof] = val;
              }
            });
            setCustomSplitByProfile(validSplit);
          }
        }
      } catch {
        // ignore storage errors
      }
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleDemoReset = () => {
      setCustomSplitByProfile({});
      try {
        localStorage.removeItem(SPLIT_PCT_STORAGE_KEY);
      } catch {
        // ignore
      }
    };
    window.addEventListener('printswift:reset-demo-data', handleDemoReset);
    return () => {
      window.removeEventListener('printswift:reset-demo-data', handleDemoReset);
    };
  }, []);

  const updateCustomSplitForProfile = useCallback(
    (profile: ResponsiveLayoutProfile, nextPct: number) => {
      setCustomSplitByProfile((prev) => {
        const updated = {
          ...prev,
          [profile]: nextPct,
        };
        try {
          localStorage.setItem(SPLIT_PCT_STORAGE_KEY, JSON.stringify(updated));
        } catch {
          // ignore storage errors
        }
        return updated;
      });
    },
    []
  );

  const splitContainerWidth = useMemo(
    () =>
      activeLayoutProfile.useVerticalNavRail
        ? Math.max(480, viewportDims.width - 56)
        : viewportDims.width,
    [activeLayoutProfile.useVerticalNavRail, viewportDims.width]
  );

  const effectiveListingSplitPct = useMemo(() => {
    const rawPct =
      customSplitByProfile[activeLayoutProfile.profile] ??
      activeLayoutProfile.defaultListingSplitPct;
    return clampSplitListingPercentage(
      rawPct,
      splitContainerWidth,
      activeLayoutProfile
    );
  }, [
    customSplitByProfile,
    activeLayoutProfile,
    splitContainerWidth,
  ]);

  const splitDividerAriaMetrics = useMemo(() => {
    const minListingPct = clampSplitListingPercentage(
      0,
      splitContainerWidth,
      activeLayoutProfile
    );
    const maxListingPct = clampSplitListingPercentage(
      100,
      splitContainerWidth,
      activeLayoutProfile
    );
    const mapPct = Math.round(100 - effectiveListingSplitPct);
    const listingPct = 100 - mapPct;
    const minMapPct = Math.round(100 - maxListingPct);
    const maxMapPct = Math.round(100 - minListingPct);
    return {
      valueNow: mapPct,
      valueMin: minMapPct,
      valueMax: maxMapPct,
      listingPct,
      valueText: `${mapPct}% Map, ${listingPct}% Listings`,
    };
  }, [effectiveListingSplitPct, splitContainerWidth, activeLayoutProfile]);

  const handleResizeSplitStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isSplitScreen) return;
      e.preventDefault();
      e.stopPropagation();
      setIsResizingSplit(true);
      suppressNextCameraMoveRef.current = true;

      const handlePointerMove = (moveEv: PointerEvent) => {
        const container = splitContainerRef.current;
        if (!container) return;
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0) return;
        const listingWidthPx = rect.right - moveEv.clientX;
        const requestedPct = (listingWidthPx / rect.width) * 100;
        const clamped = clampSplitListingPercentage(
          requestedPct,
          rect.width,
          activeLayoutProfile
        );
        suppressNextCameraMoveRef.current = true;
        updateCustomSplitForProfile(activeLayoutProfile.profile, clamped);
      };

      const handlePointerUp = () => {
        setIsResizingSplit(false);
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
      };

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
    },
    [isSplitScreen, activeLayoutProfile, updateCustomSplitForProfile]
  );

  const handleResizeSplitKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!isSplitScreen) return;
      const containerWidth =
        splitContainerRef.current?.clientWidth || splitContainerWidth;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextPct = clampSplitListingPercentage(
          effectiveListingSplitPct + 2,
          containerWidth,
          activeLayoutProfile
        );
        suppressNextCameraMoveRef.current = true;
        updateCustomSplitForProfile(activeLayoutProfile.profile, nextPct);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const nextPct = clampSplitListingPercentage(
          effectiveListingSplitPct - 2,
          containerWidth,
          activeLayoutProfile
        );
        suppressNextCameraMoveRef.current = true;
        updateCustomSplitForProfile(activeLayoutProfile.profile, nextPct);
      } else if (e.key === 'Home' || e.key === 'Enter') {
        e.preventDefault();
        suppressNextCameraMoveRef.current = true;
        updateCustomSplitForProfile(
          activeLayoutProfile.profile,
          activeLayoutProfile.defaultListingSplitPct
        );
      } else if (e.key === 'End') {
        e.preventDefault();
        const minListingPct = clampSplitListingPercentage(
          0,
          containerWidth,
          activeLayoutProfile
        );
        suppressNextCameraMoveRef.current = true;
        updateCustomSplitForProfile(
          activeLayoutProfile.profile,
          minListingPct
        );
      }
    },
    [
      isSplitScreen,
      splitContainerWidth,
      effectiveListingSplitPct,
      activeLayoutProfile,
      updateCustomSplitForProfile,
    ]
  );

  // Restore unified sheet scroll position when returning to listings mode
  useEffect(() => {
    if (!isActiveView || discoveryMode !== 'map' || panelMode !== 'listings') return;
    if (
      (isSplitScreen && !isFullscreenMap && isDesktopPanelOpen) ||
      ((!isSplitScreen || isFullscreenMap) && mobileSheetState !== 'collapsed')
    ) {
      if (unifiedSheetScrollRef.current) {
        const savedTop = unifiedSheetScrollTopRef.current;
        unifiedSheetScrollRef.current.scrollTop = savedTop;
        const rafId = requestAnimationFrame(() => {
          if (unifiedSheetScrollRef.current) {
            unifiedSheetScrollRef.current.scrollTop = savedTop;
          }
        });
        return () => cancelAnimationFrame(rafId);
      }
    }
  }, [
    isActiveView,
    discoveryMode,
    panelMode,
    mobileSheetState,
    isSplitScreen,
    isFullscreenMap,
    isDesktopPanelOpen,
  ]);

  // Step 4D DEF-01 & DEF-03: Restore List mode scroll position when returning to List mode or Explore
  useEffect(() => {
    if (!isActiveView || discoveryMode !== 'list') return;
    if (listModeContainerRef.current) {
      const savedTop = listModeScrollTopRef.current;
      listModeContainerRef.current.scrollTop = savedTop;
      const rafId = requestAnimationFrame(() => {
        if (listModeContainerRef.current) {
          listModeContainerRef.current.scrollTop = savedTop;
        }
      });
      return () => cancelAnimationFrame(rafId);
    }
  }, [isActiveView, discoveryMode]);

  // Draw & Measure State (Part D)
  const [isDrawToolboxOpen, setIsDrawToolboxOpen] = useState<boolean>(false);
  const [activeDrawTool, setActiveDrawTool] = useState<ActiveDrawTool>('none');
  const [inProgressPoints, setInProgressPoints] = useState<LatLngPoint[]>([]);
  const [circleRadiusDraft, setCircleRadiusDraft] = useState<number>(350);
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const [mapToolbarPosition, setMapToolbarPosition] =
    useState<MapToolbarPosition>('top-right');
  const [drawToolboxPosition, setDrawToolboxPosition] =
    useState<MapToolbarPosition>('top-left');

  const mapViewportRef = useRef<HTMLDivElement | null>(null);

  // Close search suggestions or sort popover on outside click or Escape
  useEffect(() => {
    if (!isSearchFocused && !isSortPopoverOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (
        isSearchFocused &&
        searchContainerRef.current &&
        !searchContainerRef.current.contains(ev.target as Node)
      ) {
        setIsSearchFocused(false);
      }
      if (
        isSortPopoverOpen &&
        sortContainerRef.current &&
        !sortContainerRef.current.contains(ev.target as Node)
      ) {
        setIsSortPopoverOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        setIsSearchFocused(false);
        setIsSortPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSearchFocused, isSortPopoverOpen, setIsSearchFocused]);

  const cloudStyleModalRef = useRef<HTMLDivElement | null>(null);

  // Step 4D Package 2A: Escape key dismissal for Cloud Style modal
  useEffect(() => {
    if (!isCloudStyleModalOpen) return;
    const handleModalEscape = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      // Defer if an AppShell-level modal is open on top
      if (
        document.getElementById('theme-settings-title') ||
        document.getElementById('reset-demo-modal-title')
      ) {
        return;
      }
      if (
        isCloudStyleModalOpen &&
        isTopmostActiveModal('cloud-style-modal')
      ) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        setIsCloudStyleModalOpen(false);
      }
    };
    document.addEventListener('keydown', handleModalEscape);
    return () => {
      document.removeEventListener('keydown', handleModalEscape);
    };
  }, [isCloudStyleModalOpen]);

  // Phase 68-B & v30c: Populate 2-level localities strictly from verified hubLocalities for activeHub.id
  const activeHubLocalityNodes = useMemo(() => {
    const verifiedForHub = hubLocalities.filter(
      (loc) =>
        loc.is_active &&
        loc.status === 'verified' &&
        loc.display_name.trim() &&
        (!activeHubId ||
          activeHubId.startsWith('fallback-') ||
          !loc.hub_id ||
          loc.hub_id === activeHubId)
    );
    if (verifiedForHub.length > 0) {
      return normalizeLocalityNodes(verifiedForHub).allNodes;
    }
    const dynamicActive = appConfigLocalities.filter(
      (loc) => loc.is_active && loc.display_name.trim()
    );
    return normalizeLocalityNodes(dynamicActive).allNodes;
  }, [hubLocalities, activeHubId, appConfigLocalities]);

  const configuredLocalityNames = useMemo(() => {
    if (activeHubLocalityNodes.length > 0) {
      return Array.from(
        new Set(activeHubLocalityNodes.map((loc) => loc.display_name.trim()))
      );
    }
    return CHURACHANDPUR_LOCALITIES;
  }, [activeHubLocalityNodes]);

  const localities = useMemo(() => {
    return ['all', ...configuredLocalityNames];
  }, [configuredLocalityNames]);

  // v30c: Resolve active L1 Area & its L2 Sub-Localities for the 1-tap drill-down chip strip on /explore
  const activeLocalityNode = useMemo(() => {
    if (!selectedLocality || selectedLocality === 'all') return null;
    return findLocalityNode(selectedLocality, activeHubLocalityNodes);
  }, [selectedLocality, activeHubLocalityNodes]);

  const activeL1AreaForDrilldown = useMemo(() => {
    if (!activeLocalityNode) return null;
    if (activeLocalityNode.depth === 1) {
      const children = activeHubLocalityNodes.filter(
        (n) =>
          n.parent_locality_id === activeLocalityNode.id &&
          n.is_active !== false
      );
      return children.length > 0
        ? { l1: activeLocalityNode, children }
        : null;
    }
    if (activeLocalityNode.parent_locality_id) {
      const parentL1 = activeHubLocalityNodes.find(
        (n) => n.id === activeLocalityNode.parent_locality_id
      );
      if (parentL1) {
        const children = activeHubLocalityNodes.filter(
          (n) => n.parent_locality_id === parentL1.id && n.is_active !== false
        );
        return children.length > 0 ? { l1: parentL1, children } : null;
      }
    }
    return null;
  }, [activeLocalityNode, activeHubLocalityNodes]);

  const handleSelectLocalityWithCamera = useCallback(
    (nextLoc: string) => {
      setSelectedLocality(nextLoc);
      setIsLocalityPopoverOpen(false);
      const resolved = resolveLocalityCoordinates(
        nextLoc === 'all' ? null : nextLoc,
        activeHubLocalityNodes,
        activeHub
      );
      const pt = { lat: resolved.lat, lng: resolved.lng };
      const targetZoom = Math.round(resolved.zoom);
      const nextBounds = computeDefaultViewportBounds(pt, targetZoom);
      suppressNextCameraMoveRef.current = true;
      suppressNextIdleRef.current = true;
      setMapCenter(pt);
      setMapZoomLevel(targetZoom);
      setAppliedMapZoom(targetZoom);
      setAppliedViewportBounds(nextBounds);
      setLiveViewportBounds(nextBounds);
      setHasCameraMoved(false);
      setClusterExpansionTarget({
        center: pt,
        zoom: targetZoom,
        bounds: nextBounds,
        seq: Date.now(),
      });
    },
    [
      setSelectedLocality,
      activeHubLocalityNodes,
      activeHub,
      setMapCenter,
      setMapZoomLevel,
      setAppliedMapZoom,
      setAppliedViewportBounds,
      setLiveViewportBounds,
      setHasCameraMoved,
      setClusterExpansionTarget,
    ]
  );

  const activeFilterShape = useMemo(
    () =>
      drawnShapes.find((s) => s.id === activeSpatialFilterShapeId) || null,
    [drawnShapes, activeSpatialFilterShapeId]
  );

  // Phase 5 & 68-B & v40-M7: Synchronize live Supabase published listings + dedicated civic map pool (strictly scoped to activeHub)
  const activeDirectoryListings = useMemo(() => {
    const baseListings =
      livePublishedPayload.length > 0
        ? livePublishedPayload
        : activeHubSlug !== 'churachandpur'
          ? hasLoadedLivePayload
            ? livePublishedPayload
            : []
          : listings;

    if (civicMapListings.length === 0) {
      return baseListings;
    }

    const byId = new Map<string, Listing>();
    for (const item of baseListings) {
      if (item?.id) byId.set(item.id, item);
    }
    for (const civicItem of civicMapListings) {
      if (civicItem?.id && !byId.has(civicItem.id)) {
        byId.set(civicItem.id, civicItem);
      }
    }
    return Array.from(byId.values());
  }, [
    hasLoadedLivePayload,
    livePublishedPayload,
    civicMapListings,
    activeHubSlug,
    listings,
  ]);

  // Published listings with valid geographic coordinates (Step 4B Requirement 7 coordinate guard + Step 4F-D1 Real Estate Mode)
  const publishedListings = useMemo(
    () =>
      activeDirectoryListings.filter(
        (l) =>
          l &&
          l.status === 'published' &&
          hasValidListingCoordinates(l) &&
          (!isRealEstateMode ||
            l.category === 'real_estate' ||
            (l.category as string) === 'real-estate')
      ),
    [activeDirectoryListings, isRealEstateMode]
  );

  // Phase 25-A: Category Quantities & Descending Sort Order
  const categoryQuantities = useMemo(() => {
    const counts: Record<string, number> = {
      business: 0,
      service: 0,
      real_estate: 0,
      sports: 0,
      public_place: 0,
    };
    for (const item of publishedListings) {
      const normalized = String(item.category || 'business').replace(/-/g, '_');
      counts[normalized] = (counts[normalized] || 0) + 1;
    }
    return counts;
  }, [publishedListings]);

  const sortedDynamicCategories = useMemo(() => {
    const slugToListingCategory = (slugRaw: string): ListingCategory | null => {
      const norm = slugRaw.trim().toLowerCase().replace(/-/g, '_');
      if (norm === 'vehicles_rentals' || norm === 'vehicles') return null;
      if (
        norm === 'business' ||
        norm === 'businesses_shops' ||
        norm === 'retail_shopping'
      ) {
        return 'business';
      }
      if (norm === 'service' || norm === 'services' || norm === 'print_digital') {
        return 'service';
      }
      if (norm === 'real_estate') return 'real_estate';
      if (norm === 'sports') return 'sports';
      if (norm === 'public_place' || norm === 'public_community') {
        return 'public_place';
      }
      return norm as ListingCategory;
    };

    const configExploreCats = appConfigCategories.filter(
      (c) => c.module === 'explore' && c.is_active
    );

    if (configExploreCats.length > 0) {
      const seen = new Set<string>();
      const mapped: Array<{
        cat: { id: string; name: string; slug: string };
        catKey: ListingCategory;
        catLabel: string;
        count: number;
      }> = [];
      for (const cfg of configExploreCats) {
        const mappedKey = slugToListingCategory(cfg.slug);
        if (!mappedKey || seen.has(mappedKey)) continue;
        seen.add(mappedKey);
        mapped.push({
          cat: { id: cfg.slug, name: cfg.display_name, slug: cfg.slug },
          catKey: mappedKey,
          catLabel: cfg.display_name || CATEGORY_LABELS[mappedKey] || cfg.slug,
          count: categoryQuantities[mappedKey] ?? 0,
        });
      }
      if (mapped.length > 0) {
        return mapped;
      }
    }

    const sourceCategories =
      dynamicCategories && dynamicCategories.length > 0
        ? dynamicCategories
        : [
            { id: 'business', name: CATEGORY_LABELS.business, slug: 'business' },
            { id: 'service', name: CATEGORY_LABELS.service, slug: 'service' },
            {
              id: 'real_estate',
              name: CATEGORY_LABELS.real_estate,
              slug: 'real_estate',
            },
            { id: 'sports', name: CATEGORY_LABELS.sports, slug: 'sports' },
            {
              id: 'public_place',
              name: CATEGORY_LABELS.public_place,
              slug: 'public_place',
            },
          ];
    return [...sourceCategories]
      .map((cat) => {
        const catKey = (cat.slug || cat.type || cat.id || 'business')
          .toString()
          .replace(/-/g, '_') as ListingCategory;
        const catLabel = cat.name || CATEGORY_LABELS[catKey] || catKey;
        const count = categoryQuantities[catKey] ?? 0;
        return { cat, catKey, catLabel, count };
      })
      .sort((a, b) => b.count - a.count);
  }, [appConfigCategories, dynamicCategories, categoryQuantities]);

  const desktopSortedCategories = useMemo(
    () =>
      [...sortedDynamicCategories].sort((a, b) => {
        const aMatchesActive =
          selectedCategory !== 'all' &&
          (a.catKey === selectedCategory || a.cat.id === selectedCategory);
        const bMatchesActive =
          selectedCategory !== 'all' &&
          (b.catKey === selectedCategory || b.cat.id === selectedCategory);
        if (aMatchesActive && !bMatchesActive) return -1;
        if (!aMatchesActive && bMatchesActive) return 1;
        return b.count - a.count;
      }),
    [sortedDynamicCategories, selectedCategory]
  );

  const handleSelectDiscoveryCategory = useCallback(
    (cat: ListingCategory | 'all' | 'vehicles') => {
      setSelectedCategory(cat);
      if ((selectedVertical as string) === 'vehicle_fleet') {
        setSelectedVertical('all');
        setActiveVerticalAttributes([]);
      }
      setSelectedSubcategoryId(null);
      setSelectedPrintCapability('all');
      setSelectedListingId(null);
      setSummaryModalListing(null);
      setActiveClusterSummary(null);
      if (cat !== 'real_estate') {
        setSelectedPropertyType('all');
      }
    },
    [selectedVertical]
  );

  // v16b: Resolve active L1 System Root node from selectedVertical (preferred) or legacy selectedCategory
  const activeRootCategoryNode = useMemo(() => {
    const listingTree = categoriesByEntity?.listing || [];
    if (listingTree.length === 0) return null;

    if (selectedVertical !== 'all') {
      const byRootKey = listingTree.find(
        (node) =>
          (node.root_key || node.slug).toLowerCase() ===
          selectedVertical.toLowerCase()
      );
      if (byRootKey) return byRootKey;
    }

    if (selectedCategory === 'all' || selectedCategory === 'vehicles') {
      return null;
    }

    return (
      listingTree.find((node) => {
        const s = (node.root_key || node.slug).toLowerCase().replace(/-/g, '_');
        if (selectedCategory === 'business') {
          return (
            s === 'shop_catalogue' ||
            s === 'general' ||
            s === 'business' ||
            s === 'businesses_shops' ||
            s === 'retail_shopping'
          );
        }
        if (selectedCategory === 'service') {
          return (
            s === 'print_digital' ||
            s === 'general' ||
            s === 'service' ||
            s === 'services' ||
            s === 'services_repairs'
          );
        }
        if (selectedCategory === 'real_estate') {
          return s === 'real_estate' || s === 'real_estate_rentals';
        }
        if (selectedCategory === 'public_place') {
          return (
            s === 'public_civic' ||
            s === 'public_place' ||
            s === 'public_community' ||
            s === 'public_places_institutions'
          );
        }
        if (selectedCategory === 'sports') {
          return (
            s === 'booking_venue' ||
            s === 'sports' ||
            s === 'sports_recreation'
          );
        }
        return s === selectedCategory;
      }) || null
    );
  }, [selectedVertical, selectedCategory, categoriesByEntity]);

  // Task 3: Tabbed L2 and L3 categories resolution under the active L1 Root
  const directL2Categories = useMemo(() => {
    if (!activeRootCategoryNode || !Array.isArray(activeRootCategoryNode.children)) {
      return [];
    }
    return activeRootCategoryNode.children.filter((c) => c.is_active);
  }, [activeRootCategoryNode]);

  const selectedL2Node = useMemo(() => {
    if (!selectedSubcategoryId || !directL2Categories.length) return null;
    const directMatch = directL2Categories.find(
      (c) => c.id === selectedSubcategoryId || c.slug === selectedSubcategoryId
    );
    if (directMatch) return directMatch;
    for (const l2 of directL2Categories) {
      if (Array.isArray(l2.children)) {
        if (
          l2.children.some(
            (l3) =>
              l3.id === selectedSubcategoryId || l3.slug === selectedSubcategoryId
          )
        ) {
          return l2;
        }
      }
    }
    return null;
  }, [selectedSubcategoryId, directL2Categories]);

  const directL3Categories = useMemo(() => {
    if (!selectedL2Node || !Array.isArray(selectedL2Node.children)) return [];
    return selectedL2Node.children.filter((c) => c.is_active);
  }, [selectedL2Node]);

  // v16b: Resolve L2 and L3 chips under the active L1 Root with inherited parent/root icons & colors
  const activeRootCategorySubcategories = useMemo(() => {
    if (!activeRootCategoryNode || !Array.isArray(activeRootCategoryNode.children)) {
      return [];
    }
    const flattened: Array<{
      id: string;
      slug: string;
      display_name: string;
      depth: number;
      icon?: string;
      color_hex?: string;
      icon_key?: string | null;
      accent_color?: string | null;
    }> = [];
    for (const child of activeRootCategoryNode.children) {
      if (!child.is_active) continue;
      const childIcon = resolveEffectiveCategoryIconKey(child, categoriesFlat);
      const childColor = resolveEffectiveCategoryAccentColor(
        child,
        categoriesFlat
      );
      flattened.push({
        id: child.id,
        slug: child.slug,
        display_name: child.display_name,
        depth: 2,
        icon: childIcon,
        color_hex: childColor,
        icon_key: childIcon,
        accent_color: childColor,
      });
      if (Array.isArray(child.children)) {
        for (const grandChild of child.children) {
          if (!grandChild.is_active) continue;
          const grandIcon = resolveEffectiveCategoryIconKey(
            grandChild,
            categoriesFlat
          );
          const grandColor = resolveEffectiveCategoryAccentColor(
            grandChild,
            categoriesFlat
          );
          flattened.push({
            id: grandChild.id,
            slug: grandChild.slug,
            display_name: `${child.display_name} › ${grandChild.display_name}`,
            depth: 3,
            icon: grandIcon,
            color_hex: grandColor,
            icon_key: grandIcon,
            accent_color: grandColor,
          });
        }
      }
    }
    return flattened;
  }, [activeRootCategoryNode, categoriesFlat]);

  // v16b: Interactive [L1 › L2 › L3] breadcrumb path for active selection
  const activeCategoryBreadcrumb = useMemo(() => {
    const target = selectedSubcategoryId || activeRootCategoryNode?.id || null;
    if (!target) return [];
    const trail = getCategoryBreadcrumbPath(categoriesFlat, target);
    return trail.map((node, idx) => ({
      id: node.id,
      slug: node.slug,
      display_name: node.display_name,
      depth: Math.min(3, Math.max(1, idx + 1)) as 1 | 2 | 3,
    }));
  }, [categoriesFlat, selectedSubcategoryId, activeRootCategoryNode]);

  const activeCategorySubtreeIdsOrSlugs = useMemo(() => {
    if (selectedSubcategoryId) {
      const hierarchical = collectHierarchicalCategoryDescendantFilter(
        categoriesFlat,
        selectedSubcategoryId,
        'listing'
      );
      if (hierarchical.ids.length > 0) {
        return [...hierarchical.ids, ...hierarchical.slugs];
      }
      const subtree = getCategorySubtreeSlugsOrIds(selectedSubcategoryId, 'listing');
      return [...subtree.ids, ...subtree.slugs];
    }
    if (activeRootCategoryNode) {
      const hierarchical = collectHierarchicalCategoryDescendantFilter(
        categoriesFlat,
        activeRootCategoryNode.id,
        'listing'
      );
      return [
        ...hierarchical.ids,
        ...hierarchical.slugs,
        ...(hierarchical.rootKey ? [hierarchical.rootKey] : []),
      ];
    }
    if (selectedCategory !== 'all' && selectedCategory !== 'vehicles') {
      const subtree = getCategorySubtreeSlugsOrIds(selectedCategory, 'listing');
      return [...subtree.ids, ...subtree.slugs];
    }
    return [];
  }, [
    selectedSubcategoryId,
    activeRootCategoryNode,
    selectedCategory,
    categoriesFlat,
    getCategorySubtreeSlugsOrIds,
  ]);

  const isVehicleFleetVertical =
    (selectedVertical as string) === 'vehicle_fleet';

  const vehicleIdSet = useMemo(
    () => new Set(vehicleListings.map((v) => v.id)),
    [vehicleListings]
  );

  const isVehicleId = useCallback(
    (id: string | null | undefined) =>
      Boolean(id && (vehicleIdSet.has(id) || id.startsWith('stand:'))),
    [vehicleIdSet]
  );

  const navigateToVehicleDetail = useCallback(
    (id: string) => {
      const standCluster = standClustersByIdRef.current.get(id);
      if (standCluster) {
        setActiveStandDrawer(standCluster);
        return;
      }
      router.push(`/vehicles/${encodeURIComponent(id)}`);
    },
    [router]
  );

  const vehicleCorridorChips = useMemo(() => {
    const destSet = new Set<string>();
    const originShort = shortHubTokenForCorridor(activeHubName);
    for (const v of vehicleListings) {
      for (const d of v.corridorDestinations || []) {
        if (d && d.toLowerCase() !== originShort.toLowerCase()) {
          destSet.add(d);
        }
      }
    }
    const chips: Array<{ key: string; label: string }> = [
      { key: 'all', label: 'All Vehicles' },
      ...Array.from(destSet)
        .slice(0, 6)
        .map((city) => ({ key: `dest:${city.toLowerCase()}`, label: `To ${city}` })),
      { key: 'charter_only', label: 'Charter Only' },
    ];
    return chips;
    function shortHubTokenForCorridor(raw: string): string {
      const clean = (raw || '').replace(/\([^)]*\)/g, '').trim();
      const first = clean.split(/\s+/)[0] || clean;
      return /^churachandpur$/i.test(first) ? 'Lamka' : first;
    }
  }, [vehicleListings, activeHubName]);

  const handleOpenInPlaceBusBooking = useCallback(async (scheduleId: string) => {
    try {
      const { data: sr, error } = await supabase
        .from('bus_schedules')
        .select(
          `*, bus_routes!inner ( *, listings!bus_routes_listing_id_fkey ( id, title, locality, is_verified, phone ), vehicle_listings ( id, title, stand_locality, is_verified, operator_phone, contact_phone ) )`
        )
        .eq('id', scheduleId)
        .maybeSingle();
      if (error || !sr) throw error || new Error('Schedule not found.');
      const nextRow = sr as Record<string, unknown>;
      const rawRoute = nextRow.bus_routes as Record<string, unknown>;
      const rawListing = rawRoute.listings as Record<string, unknown> | null;
      const rawVehicle = rawRoute.vehicle_listings as Record<string, unknown> | null;
      const baseFare = Number(rawRoute.base_fare_inr ?? 0);
      const schedFare = Number(nextRow.fare_inr ?? baseFare ?? 0);
      const mappedRoute: BusRouteRecord = {
        id: String(rawRoute.id),
        listing_id: rawRoute.listing_id ? String(rawRoute.listing_id) : null,
        vehicle_listing_id: rawRoute.vehicle_listing_id ? String(rawRoute.vehicle_listing_id) : null,
        hub_id: rawRoute.hub_id ? String(rawRoute.hub_id) : null,
        route_name: String(rawRoute.route_name || ''),
        origin_city: String(rawRoute.origin_city || ''),
        destination_city: String(rawRoute.destination_city || ''),
        boarding_points: normalizeBusRoutePoints(rawRoute.boarding_points),
        dropping_points: normalizeBusRoutePoints(rawRoute.dropping_points),
        waypoints: normalizeBusRouteWaypoints(rawRoute.waypoints),
        vehicle_category: String(rawRoute.vehicle_category || 'ac_bus') as BusVehicleCategory,
        seat_layout: String(rawRoute.seat_layout || '2x2_32') as BusRouteRecord['seat_layout'],
        seat_pricing_mode: (String(rawRoute.seat_pricing_mode || '') === 'per_person' ? 'per_person' : 'per_seat') as SeatPricingMode,
        seat_matrix_json: normalizeSeatMatrix(rawRoute.seat_matrix_json, baseFare),
        tier_fares_json: (rawRoute.tier_fares_json && typeof rawRoute.tier_fares_json === 'object' ? rawRoute.tier_fares_json : {}) as BusRouteRecord['tier_fares_json'],
        min_segment_fare_inr: rawRoute.min_segment_fare_inr != null ? Number(rawRoute.min_segment_fare_inr) : 100,
        stop_pair_fares_json:
          rawRoute.stop_pair_fares_json && typeof rawRoute.stop_pair_fares_json === 'object'
            ? (rawRoute.stop_pair_fares_json as Record<string, number>)
            : {},
        allow_segment_seat_reuse: rawRoute.allow_segment_seat_reuse !== false,
        route_distance_km: rawRoute.route_distance_km != null ? Number(rawRoute.route_distance_km) : null,
        total_seats: Number(rawRoute.total_seats ?? 32),
        base_fare_inr: baseFare,
        estimated_duration_mins: rawRoute.estimated_duration_mins ? Number(rawRoute.estimated_duration_mins) : null,
        custom_pickup_enabled: Boolean(rawRoute.custom_pickup_enabled),
        custom_pickup_fee_inr: Number(rawRoute.custom_pickup_fee_inr ?? 0),
        custom_pickup_fee_mode: rawRoute.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
        custom_dropoff_enabled: Boolean(rawRoute.custom_dropoff_enabled),
        custom_dropoff_fee_inr: Number(rawRoute.custom_dropoff_fee_inr ?? 0),
        custom_dropoff_fee_mode: rawRoute.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
        amenities: Array.isArray(rawRoute.amenities) ? (rawRoute.amenities as string[]) : [],
        is_active: rawRoute.is_active !== false,
        listing_title: rawListing?.title ? String(rawListing.title) : rawVehicle?.title ? String(rawVehicle.title) : undefined,
        listing_verified: Boolean(rawListing?.is_verified || rawVehicle?.is_verified),
      };
      setExploreBusBookingSchedule({
        id: String(nextRow.id),
        route_id: String(nextRow.route_id),
        listing_id: nextRow.listing_id ? String(nextRow.listing_id) : null,
        vehicle_listing_id: nextRow.vehicle_listing_id ? String(nextRow.vehicle_listing_id) : mappedRoute.vehicle_listing_id,
        hub_id: nextRow.hub_id ? String(nextRow.hub_id) : null,
        travel_date: String(nextRow.travel_date || ''),
        departure_time: String(nextRow.departure_time || ''),
        arrival_time: nextRow.arrival_time ? String(nextRow.arrival_time) : null,
        vehicle_reg_no: nextRow.vehicle_reg_no ? String(nextRow.vehicle_reg_no) : null,
        driver_name: nextRow.driver_name ? String(nextRow.driver_name) : null,
        driver_phone: nextRow.driver_phone ? String(nextRow.driver_phone) : null,
        fare_inr: schedFare,
        total_seats: Number(nextRow.total_seats ?? mappedRoute.total_seats),
        seat_pricing_mode: (String(nextRow.seat_pricing_mode || mappedRoute.seat_pricing_mode) === 'per_person' ? 'per_person' : 'per_seat') as SeatPricingMode,
        seat_matrix_snapshot: normalizeSeatMatrix(nextRow.seat_matrix_snapshot ?? rawRoute.seat_matrix_json, schedFare),
        blocked_seats: Array.isArray(nextRow.blocked_seats) ? (nextRow.blocked_seats as string[]) : [],
        status: String(nextRow.status || 'scheduled') as BusScheduleRecord['status'],
        custom_pickup_enabled: Boolean(nextRow.custom_pickup_enabled),
        custom_pickup_fee_inr: Number(nextRow.custom_pickup_fee_inr ?? 0),
        custom_pickup_fee_mode: nextRow.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
        custom_dropoff_enabled: Boolean(nextRow.custom_dropoff_enabled),
        custom_dropoff_fee_inr: Number(nextRow.custom_dropoff_fee_inr ?? 0),
        custom_dropoff_fee_mode: nextRow.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
        notes: nextRow.notes ? String(nextRow.notes) : null,
        route: mappedRoute,
      });
    } catch {
      toast.error('Unable to load seat map for this departure.');
    }
  }, []);

  // Filtered Vehicle Listings (by search query, locality, verified, corridor chip, and vehicle_fleet quick chips)
  const filteredVehicleListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return vehicleListings.filter((v) => {
      if (isVehicleFleetVertical && corridorDestFilter !== 'all') {
        if (corridorDestFilter === 'charter_only') {
          if (String(v.booking_mode || '').toLowerCase() !== 'full_vehicle') {
            return false;
          }
        } else if (corridorDestFilter.startsWith('dest:')) {
          const target = corridorDestFilter.slice(5);
          const matchesDest =
            (v.corridorDestinations || []).some((d) => d.toLowerCase().includes(target)) ||
            String(v.liveCorridorLabel || '').toLowerCase().includes(target);
          if (!matchesDest) return false;
        }
      }
      if (myAreaOnly && favoriteLocalities.length > 0) {
        const standLoc = String(v.stand_locality || '').toLowerCase();
        const matchesFav = favoriteLocalities.some((fav) =>
          standLoc.includes(fav.trim().toLowerCase())
        );
        if (!matchesFav) return false;
      }
      if (
        selectedLocality !== 'all' &&
        !String(v.stand_locality || '')
          .toLowerCase()
          .includes(selectedLocality.toLowerCase())
      ) {
        return false;
      }
      if ((verifiedOnly || verifiedBoostedOnly) && !v.is_verified) {
        return false;
      }
      if (isVehicleFleetVertical && activeVerticalAttributes.length > 0) {
        for (const attrKey of activeVerticalAttributes) {
          if (attrKey === 'verified' && !v.is_verified) {
            return false;
          }
          if (
            attrKey === 'fixed_route' &&
            v.booking_mode !== 'per_seat' &&
            v.booking_mode !== 'both' &&
            !(Array.isArray(v.fixed_routes) && v.fixed_routes.length > 0)
          ) {
            return false;
          }
          if (
            attrKey === 'charter_hire' &&
            v.booking_mode !== 'full_vehicle' &&
            v.booking_mode !== 'both' &&
            v.pricing_model !== 'hourly' &&
            v.pricing_model !== 'daily' &&
            v.pricing_model !== 'per_km'
          ) {
            return false;
          }
        }
      }
      if (!q) return true;
      return (
        String(v.title || '').toLowerCase().includes(q) ||
        String(v.stand_locality || '').toLowerCase().includes(q) ||
        String(v.description || '').toLowerCase().includes(q) ||
        String(v.vehicle_reg_no || '').toLowerCase().includes(q) ||
        (Array.isArray((v as unknown as { corridor_stops?: string[] }).corridor_stops) &&
          (v as unknown as { corridor_stops: string[] }).corridor_stops.some((s) =>
            String(s || '').toLowerCase().includes(q)
          )) ||
        (Array.isArray(v.fixed_routes) &&
          v.fixed_routes.some((r) => {
            const rec = r as unknown as Record<string, unknown>;
            return [
              r?.origin,
              r?.destination,
              r?.duration_label,
              typeof rec.from === 'string' ? rec.from : '',
              typeof rec.to === 'string' ? rec.to : '',
              typeof rec.label === 'string' ? rec.label : '',
              typeof rec.route_name === 'string' ? rec.route_name : '',
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase()
              .includes(q);
          })) ||
        (Array.isArray(v.features) &&
          v.features.some((f) => String(f || '').toLowerCase().includes(q)))
      );
    });
  }, [
    vehicleListings,
    searchQuery,
    selectedLocality,
    myAreaOnly,
    favoriteLocalities,
    verifiedOnly,
    verifiedBoostedOnly,
    isVehicleFleetVertical,
    corridorDestFilter,
    activeVerticalAttributes,
  ]);

  const vehicleCategoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categoriesFlat || []) {
      if (c?.id && c?.display_name) {
        map.set(c.id, c.display_name);
      }
    }
    return map;
  }, [categoriesFlat]);

  const normalizedVehicleDirectoryListings = useMemo<ExploreDirectoryListing[]>(
    () => {
      const validVehicles = filteredVehicleListings.filter((v) =>
        hasValidVehicleCoords(v.lat, v.lng)
      );
      const groups = new Map<string, ExploreVehicleRow[]>();
      const standalone: ExploreVehicleRow[] = [];
      for (const v of validVehicles) {
        const key =
          v.stand_mode === 'public_stand' && v.transport_stand_id
            ? `pub:${v.transport_stand_id}`
            : v.stand_mode === 'booking_counter' &&
                v.counter_listing_id &&
                v.counter_link_status === 'confirmed_by_counter'
              ? `cnt:${v.counter_listing_id}`
              : null;
        if (key) {
          const list = groups.get(key) || [];
          list.push(v);
          groups.set(key, list);
        } else {
          standalone.push(v);
        }
      }

      const clustersMap = new Map<
        string,
        {
          standName: string;
          standAddress?: string | null;
          standPageHref?: string | null;
          standPageLabel?: string | null;
          lat: number;
          lng: number;
          vehicles: StandDrawerVehicle[];
        }
      >();
      const output: ExploreDirectoryListing[] = [];

      const mapSingleVehicle = (v: ExploreVehicleRow): ExploreDirectoryListing => {
        const thumbUrl = v.thumbnail_url
          ? resolveRemoteMediaUrl(v.thumbnail_url) || undefined
          : undefined;
        const gallery = Array.isArray(v.image_urls)
          ? v.image_urls
              .map((u) => resolveRemoteMediaUrl(u))
              .filter((u): u is string => Boolean(u))
          : [];
        const resolvedCat = humanizeExploreVehicleCategory(v, vehicleCategoryNameById);
        const enrichedVeh: ExploreVehicleRow = {
          ...v,
          resolvedCategoryLabel: resolvedCat,
        };
        const numericPrice = Number(
          v.liveMinFareInr ||
            v.rate_daily_inr ||
            v.rate_hourly_inr ||
            v.rate_per_km_inr ||
            (Array.isArray(v.fixed_routes) && v.fixed_routes[0]?.fare_inr
              ? v.fixed_routes[0].fare_inr
              : 0)
        );
        return {
          id: v.id,
          hub_id: v.origin_hub_id || activeHubId || undefined,
          ownerId: v.owner_id || '',
          title: v.title || 'Vehicle',
          category: 'Vehicles & Fleet' as unknown as ListingCategory,
          subcategory: resolvedCat,
          listing_vertical:
            'vehicle_fleet' as unknown as Listing['listing_vertical'],
          locality: v.stand_locality || activeHubName,
          address: v.stand_locality || activeHubName,
          coordinates: { lat: Number(v.lat), lng: Number(v.lng) },
          shortDescription: v.description || formatVehicleRateShort(enrichedVeh),
          fullDescription: v.description || '',
          coverImage: thumbUrl,
          galleryImages: gallery,
          status: 'published',
          verificationStatus: v.is_verified ? 'verified_demo' : 'unverified',
          rating: 0,
          reviewCount: 0,
          price: Number.isFinite(numericPrice) ? numericPrice : 0,
          entityKind: 'vehicle',
          detailHref: `/vehicles/${encodeURIComponent(v.id)}`,
          vehicleData: enrichedVeh,
        } as unknown as ExploreDirectoryListing;
      };

      for (const [key, group] of groups.entries()) {
        if (group.length < 2) {
          output.push(mapSingleVehicle(group[0]));
          continue;
        }
        const first = group[0];
        const pubStand =
          key.startsWith('pub:') && first.transport_stand_id
            ? transportStandsById[first.transport_stand_id]
            : null;
        const standName =
          pubStand?.name || first.stand_locality || 'Shared Transport Stand';
        const lat = pubStand?.lat ?? Number(first.lat);
        const lng = pubStand?.lng ?? Number(first.lng);
        const clusterId = `stand:${key}`;
        const minFare = group.reduce((min, v) => {
          const fare = Number(
            v.liveMinFareInr ||
              (Array.isArray(v.fixed_routes) && v.fixed_routes[0]?.fare_inr) ||
              v.rate_hourly_inr ||
              v.rate_daily_inr ||
              0
          );
          if (fare > 0 && (min === 0 || fare < min)) return fare;
          return min;
        }, 0);
        clustersMap.set(clusterId, {
          standName,
          standAddress: pubStand?.address || first.stand_locality || null,
          standPageHref: pubStand?.slug
            ? `/stand/${encodeURIComponent(pubStand.slug)}`
            : key.startsWith('cnt:') && first.counter_listing_id
              ? `/listing/${encodeURIComponent(first.counter_listing_id)}`
              : null,
          standPageLabel: pubStand?.slug
            ? 'View Stand Page'
            : key.startsWith('cnt:')
              ? 'View Counter'
              : null,
          lat,
          lng,
          vehicles: group.map((v) => ({
            id: v.id,
            title: v.title || 'Vehicle',
            category: humanizeExploreVehicleCategory(v, vehicleCategoryNameById),
            priceLabel: formatVehicleRateShort(v),
            seats: v.total_seats,
            routeLine: v.liveCorridorLabel || null,
            nextDepartureLabel: v.nextDepartureLabel || null,
            nextScheduleId: v.nextScheduleId || null,
            openSeatsCount: v.openSeatsCount ?? null,
            homePickupEnabled: Boolean(v.homePickupEnabled),
            thumbnailUrl: v.thumbnail_url ? resolveRemoteMediaUrl(v.thumbnail_url) || null : null,
            liveRouteId: v.liveRouteId || null,
          })),
        });
        output.push({
          id: clusterId,
          hub_id: first.origin_hub_id || activeHubId || undefined,
          ownerId: first.owner_id || '',
          title: `${standName} · ${group.length} Vehicles`,
          category: 'Vehicles & Fleet' as unknown as ListingCategory,
          subcategory:
            minFare > 0
              ? `Shared Stand · From ₹${Math.round(minFare).toLocaleString('en-IN')}`
              : 'Shared Stand',
          listing_vertical:
            'vehicle_fleet' as unknown as Listing['listing_vertical'],
          locality: standName,
          address: pubStand?.address || first.stand_locality || activeHubName,
          coordinates: { lat, lng },
          shortDescription: `${group.length} vehicles departing from ${standName}. Tap to pick a vehicle.`,
          fullDescription: '',
          coverImage: first.thumbnail_url
            ? resolveRemoteMediaUrl(first.thumbnail_url) || undefined
            : undefined,
          galleryImages: [],
          status: 'published',
          verificationStatus: 'verified_demo',
          rating: 0,
          reviewCount: 0,
          price: minFare,
          entityKind: 'vehicle',
          vehicleData: first,
        } as unknown as ExploreDirectoryListing);
      }

      for (const v of standalone) {
        output.push(mapSingleVehicle(v));
      }
      standClustersByIdRef.current = clustersMap;
      return output;
    },
    [
      filteredVehicleListings,
      activeHubId,
      activeHubName,
      transportStandsById,
      vehicleCategoryNameById,
    ]
  );

  // Search Suggestions (listings, categories, localities across published directory)
  const searchSuggestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const matchedListings = publishedListings
      .filter(
        (l) =>
          l.title.toLowerCase().includes(q) ||
          l.subcategory.toLowerCase().includes(q) ||
          l.locality.toLowerCase().includes(q) ||
          (CATEGORY_LABELS[l.category] || String(l.category || ''))
            .toLowerCase()
            .includes(q)
      )
      .slice(0, 5);
    return matchedListings;
  }, [publishedListings, searchQuery]);

  const effectiveAppliedViewportBounds = useMemo<MapViewportBounds>(() => {
    if (!hasCameraMoved && activeDirectoryListings.length > 0) {
      let north = appliedViewportBounds.north;
      let south = appliedViewportBounds.south;
      let east = appliedViewportBounds.east;
      let west = appliedViewportBounds.west;
      for (const item of activeDirectoryListings) {
        if (hasValidListingCoordinates(item)) {
          north = Math.max(north, item.coordinates.lat + 0.002);
          south = Math.min(south, item.coordinates.lat - 0.002);
          east = Math.max(east, item.coordinates.lng + 0.002);
          west = Math.min(west, item.coordinates.lng - 0.002);
        }
      }
      return { north, south, east, west };
    }
    return appliedViewportBounds;
  }, [hasCameraMoved, activeDirectoryListings, appliedViewportBounds]);

  // Phase 71-D: Detect when Printing & Digital Services (or any child subcategory) is active
  const isPrintingCategoryActive = useMemo(() => {
    if (selectedPrintCapability !== 'all') return true;
    if (selectedSubcategoryId) {
      if (isPrintingDigitalCategorySlug(selectedSubcategoryId)) return true;
      const matchedSub = activeRootCategorySubcategories.find(
        (sub) =>
          sub.id === selectedSubcategoryId || sub.slug === selectedSubcategoryId
      );
      if (
        matchedSub &&
        (isPrintingDigitalCategorySlug(matchedSub.slug) ||
          isPrintingDigitalCategorySlug(matchedSub.display_name))
      ) {
        return true;
      }
    }
    return false;
  }, [
    selectedPrintCapability,
    selectedSubcategoryId,
    activeRootCategorySubcategories,
  ]);

  // Decoupled Hub-Wide Filtered Pool for Map Markers & Polygons:
  // Keeps ALL filtered hub listings mounted steadily on the map without viewport-bounds cropping
  // or mapCenter re-sorting, so panning NEVER unmounts/remounts unchanged map markers or polygons.
  const filteredHubListings = useMemo(() => {
    if (selectedCategory === 'vehicles' || isVehicleFleetVertical) {
      return normalizedVehicleDirectoryListings;
    }
    const activeLifecyclePool = publishedListings.filter(
      (l) => !l.lifecycle_status || l.lifecycle_status === 'active'
    );
    const baseFiltered = filterDiscoveryListings(activeLifecyclePool, {
      searchQuery: '',
      searchScope: 'global',
      appliedViewportBounds: null,
      selectedCategory: isRealEstateMode ? 'real_estate' : selectedCategory,
      selectedSubcategoryId,
      categorySubtreeIdsOrSlugs: activeCategorySubtreeIdsOrSlugs,
      hubId:
        activeHubId && !activeHubId.startsWith('fallback-')
          ? activeHubId
          : null,
      selectedPropertyType,
      selectedLocality,
      minRating,
      verifiedOnly,
      availableOnly,
      has360Only,
      hasCatalogueOnly,
      priceRangeFilter,
      activeFilterShape,
      sortBy,
      mapCenter: CHURACHANDPUR_SAMPLE_CENTER,
    });

    const trimmedQuery = searchQuery.trim();
    const matchedListings = baseFiltered.filter((l) => {
      const printProf = printProfilesByListingId[l.id] ?? null;
      const vertical = resolveListingVertical(l, Boolean(printProf));

      if (myAreaOnly && favoriteLocalities.length > 0) {
        const matchesFav = favoriteLocalities.some(
          (favLoc) =>
            matchesLocalityFilter(l, favLoc, activeHubLocalityNodes) ||
            matchesLocalityKeyword(l, favLoc, activeHubLocalityNodes)
        );
        if (!matchesFav) return false;
      }
      if (
        pickNDropReadyOnly &&
        !resolveListingLiveCapabilities(l, printProf).supportsPickNDrop
      ) {
        return false;
      }
      if (followingOnly && !isFollowing('shop_listing', l.id)) {
        return false;
      }
      if (trimmedQuery && !matchesCrossVerticalSearch(l, trimmedQuery)) {
        return false;
      }
      if (selectedVertical !== 'all' && vertical !== selectedVertical) {
        return false;
      }
      if (!showCivicInList && vertical === 'public_civic') {
        return false;
      }
      if (verifiedBoostedOnly) {
        const isBoostedOrVerified =
          l.verificationStatus === 'verified_demo' ||
          isRealEstateBoostActive(l.vertical_summary) ||
          isOfficialPrintSwiftListing(l, printProf?.isFirstParty);
        if (!isBoostedOrVerified) return false;
      }
      if (
        selectedPrintCapability !== 'all' &&
        !matchesPrintCapabilityFilter(printProf, selectedPrintCapability)
      ) {
        return false;
      }
      if (openNowOnly) {
        if (l.vertical_summary?.is_kitchen_paused) return false;
        const isOpen = isListingOpenNowIST(
          l.daywise_hours,
          l.opening_hours ||
            l.businessDetails?.openingHours ||
            l.sportsDetails?.openingHours ||
            null,
          Boolean(l.vertical_summary?.is_24x7)
        );
        if (!isOpen) return false;
      }
      if (selectedVertical !== 'all' && activeVerticalAttributes.length > 0) {
        for (const attrKey of activeVerticalAttributes) {
          if (
            !matchesVerticalAttributeFilter(l, selectedVertical, attrKey, printProf)
          ) {
            return false;
          }
        }
      }
      return true;
    });

    if (
      !isRealEstateMode &&
      selectedCategory === 'all' &&
      selectedVertical === 'all' &&
      !selectedSubcategoryId &&
      selectedPrintCapability === 'all' &&
      !has360Only &&
      !hasCatalogueOnly &&
      !pickNDropReadyOnly &&
      !followingOnly &&
      !openNowOnly &&
      minRating === 0 &&
      selectedPropertyType === 'all' &&
      normalizedVehicleDirectoryListings.length > 0
    ) {
      return [...matchedListings, ...normalizedVehicleDirectoryListings];
    }

    return matchedListings;
  }, [
    publishedListings,
    isRealEstateMode,
    isVehicleFleetVertical,
    normalizedVehicleDirectoryListings,
    searchQuery,
    selectedCategory,
    selectedSubcategoryId,
    activeCategorySubtreeIdsOrSlugs,
    activeHubId,
    selectedPropertyType,
    selectedLocality,
    minRating,
    verifiedOnly,
    availableOnly,
    has360Only,
    hasCatalogueOnly,
    priceRangeFilter,
    activeFilterShape,
    sortBy,
    selectedPrintCapability,
    printProfilesByListingId,
    selectedVertical,
    activeVerticalAttributes,
    showCivicInList,
    verifiedBoostedOnly,
    openNowOnly,
    myAreaOnly,
    pickNDropReadyOnly,
    followingOnly,
    isFollowing,
    favoriteLocalities,
    activeHubLocalityNodes,
  ]);

  // Bottom-Sheet & Feed Listings: applies Visible Map Area bounds cropping & proximity/selection sort
  // strictly for the list UI without touching mounted map markers.
  const filteredListings = useMemo(() => {
    const scopedPool =
      searchScope === 'map_area' && effectiveAppliedViewportBounds
        ? filteredHubListings.filter((l) =>
            isPointInViewport(l.coordinates, effectiveAppliedViewportBounds)
          )
        : filteredHubListings;

    const anchorListing = selectedListingId
      ? scopedPool.find((l) => l.id === selectedListingId) ||
        publishedListings.find((l) => l.id === selectedListingId) ||
        null
      : null;

    const nowMs = Date.now();
    return [...scopedPool].sort((a, b) => {
      if (anchorListing) {
        if (a.id === anchorListing.id) return -1;
        if (b.id === anchorListing.id) return 1;
        const distA = calculateDistanceMeters(
          anchorListing.coordinates,
          a.coordinates
        );
        const distB = calculateDistanceMeters(
          anchorListing.coordinates,
          b.coordinates
        );
        if (Math.abs(distA - distB) > 1) return distA - distB;
      } else {
        const aInView = isPointInViewport(
          a.coordinates,
          effectiveAppliedViewportBounds
        );
        const bInView = isPointInViewport(
          b.coordinates,
          effectiveAppliedViewportBounds
        );
        if (aInView !== bInView) return aInView ? -1 : 1;
      }

      const boostDiff =
        getVerticalRankingBoost(
          b,
          selectedVertical,
          Boolean(printProfilesByListingId[b.id]?.isFirstParty),
          nowMs
        ) -
        getVerticalRankingBoost(
          a,
          selectedVertical,
          Boolean(printProfilesByListingId[a.id]?.isFirstParty),
          nowMs
        );
      if (boostDiff !== 0) return boostDiff;

      if (!anchorListing && sortBy === 'relevance') {
        const distA = calculateDistanceMeters(mapCenter, a.coordinates);
        const distB = calculateDistanceMeters(mapCenter, b.coordinates);
        return distA - distB;
      }
      return 0;
    });
  }, [
    filteredHubListings,
    publishedListings,
    searchScope,
    effectiveAppliedViewportBounds,
    selectedListingId,
    selectedVertical,
    printProfilesByListingId,
    sortBy,
    mapCenter,
  ]);

  const totalCivicPinsCount = useMemo(
    () =>
      publishedListings.filter(
        (l) =>
          (!l.lifecycle_status || l.lifecycle_status === 'active') &&
          (l.listing_vertical === 'public_civic' ||
            l.is_civic_record === true ||
            l.category === 'public_place')
      ).length,
    [publishedListings]
  );

  const hiddenCivicMatchCount = useMemo(() => {
    if (showCivicInList || selectedCategory === 'vehicles' || isVehicleFleetVertical) {
      return 0;
    }
    const civicPool = publishedListings.filter(
      (l) =>
        (!l.lifecycle_status || l.lifecycle_status === 'active') &&
        (l.listing_vertical === 'public_civic' ||
          l.is_civic_record === true ||
          l.category === 'public_place')
    );
    if (civicPool.length === 0) return 0;
    const baseCivic = filterDiscoveryListings(civicPool, {
      searchQuery: '',
      searchScope,
      appliedViewportBounds: effectiveAppliedViewportBounds,
      selectedCategory: isRealEstateMode ? 'real_estate' : selectedCategory,
      selectedSubcategoryId,
      categorySubtreeIdsOrSlugs: activeCategorySubtreeIdsOrSlugs,
      hubId:
        activeHubId && !activeHubId.startsWith('fallback-')
          ? activeHubId
          : null,
      selectedPropertyType,
      selectedLocality,
      minRating,
      verifiedOnly,
      availableOnly,
      has360Only,
      hasCatalogueOnly,
      priceRangeFilter,
      activeFilterShape,
      sortBy,
      mapCenter,
    });
    const trimmedQuery = searchQuery.trim();
    return baseCivic.filter((l) => {
      if (selectedVertical !== 'all' && selectedVertical !== 'public_civic') {
        return false;
      }
      if (trimmedQuery && !matchesCrossVerticalSearch(l, trimmedQuery)) {
        return false;
      }
      return true;
    }).length;
  }, [
    showCivicInList,
    selectedCategory,
    publishedListings,
    searchScope,
    effectiveAppliedViewportBounds,
    isRealEstateMode,
    selectedSubcategoryId,
    activeCategorySubtreeIdsOrSlugs,
    activeHubId,
    selectedPropertyType,
    selectedLocality,
    minRating,
    verifiedOnly,
    availableOnly,
    has360Only,
    hasCatalogueOnly,
    priceRangeFilter,
    activeFilterShape,
    sortBy,
    mapCenter,
    searchQuery,
    selectedVertical,
    isVehicleFleetVertical,
  ]);

  // Live area match count preview for the "Search This Area" button when camera has moved
  const liveAreaMatchCount = useMemo(() => {
    if (selectedCategory === 'vehicles' || isVehicleFleetVertical) {
      return filteredVehicleListings.length;
    }
    if (!hasCameraMoved) return filteredListings.length;
    const base = filterDiscoveryListings(publishedListings, {
      searchQuery,
      searchScope: 'map_area',
      appliedViewportBounds: liveViewportBounds,
      selectedCategory: isRealEstateMode ? 'real_estate' : selectedCategory,
      selectedSubcategoryId,
      categorySubtreeIdsOrSlugs: activeCategorySubtreeIdsOrSlugs,
      hubId:
        activeHubId && !activeHubId.startsWith('fallback-')
          ? activeHubId
          : null,
      selectedPropertyType,
      selectedLocality,
      minRating,
      verifiedOnly,
      availableOnly,
      has360Only,
      hasCatalogueOnly,
      priceRangeFilter,
      activeFilterShape,
      sortBy,
      mapCenter,
    });
    if (selectedPrintCapability === 'all') return base.length;
    return base.filter((l) =>
      matchesPrintCapabilityFilter(
        printProfilesByListingId[l.id],
        selectedPrintCapability
      )
    ).length;
  }, [
    hasCameraMoved,
    filteredListings.length,
    filteredVehicleListings.length,
    publishedListings,
    isRealEstateMode,
    searchQuery,
    liveViewportBounds,
    selectedCategory,
    selectedSubcategoryId,
    activeCategorySubtreeIdsOrSlugs,
    activeHubId,
    selectedPropertyType,
    selectedLocality,
    minRating,
    verifiedOnly,
    availableOnly,
    has360Only,
    hasCatalogueOnly,
    priceRangeFilter,
    activeFilterShape,
    sortBy,
    mapCenter,
    selectedPrintCapability,
    printProfilesByListingId,
    isVehicleFleetVertical,
  ]);

  const computeMatchingListingIdsForBounds = useCallback(
    (targetBounds: MapViewportBounds): string[] => {
      if (selectedCategory === 'vehicles' || isVehicleFleetVertical) return [];
      const activeLifecyclePool = publishedListings.filter(
        (l) => !l.lifecycle_status || l.lifecycle_status === 'active'
      );
      const base = filterDiscoveryListings(activeLifecyclePool, {
        searchQuery: '',
        searchScope: 'map_area',
        appliedViewportBounds: targetBounds,
        selectedCategory: isRealEstateMode ? 'real_estate' : selectedCategory,
        selectedSubcategoryId,
        categorySubtreeIdsOrSlugs: activeCategorySubtreeIdsOrSlugs,
        hubId:
          activeHubId && !activeHubId.startsWith('fallback-')
            ? activeHubId
            : null,
        selectedPropertyType,
        selectedLocality,
        minRating,
        verifiedOnly,
        availableOnly,
        has360Only,
        hasCatalogueOnly,
        priceRangeFilter,
        activeFilterShape,
        sortBy,
        mapCenter,
      });

      const trimmedQuery = searchQuery.trim();
      return base
        .filter((l) => {
          const printProf = printProfilesByListingId[l.id] ?? null;
          const vertical = resolveListingVertical(l, Boolean(printProf));
          if (myAreaOnly && favoriteLocalities.length > 0) {
            const matchesFav = favoriteLocalities.some(
              (favLoc) =>
                matchesLocalityFilter(l, favLoc, activeHubLocalityNodes) ||
                matchesLocalityKeyword(l, favLoc, activeHubLocalityNodes)
            );
            if (!matchesFav) return false;
          }
          if (trimmedQuery && !matchesCrossVerticalSearch(l, trimmedQuery)) {
            return false;
          }
          if (selectedVertical !== 'all' && vertical !== selectedVertical) {
            return false;
          }
          if (!showCivicInList && vertical === 'public_civic') {
            return false;
          }
          if (verifiedBoostedOnly) {
            const isBoostedOrVerified =
              l.verificationStatus === 'verified_demo' ||
              isRealEstateBoostActive(l.vertical_summary) ||
              isOfficialPrintSwiftListing(l, printProf?.isFirstParty);
            if (!isBoostedOrVerified) return false;
          }
          if (
            selectedPrintCapability !== 'all' &&
            !matchesPrintCapabilityFilter(printProf, selectedPrintCapability)
          ) {
            return false;
          }
          if (openNowOnly) {
            if (l.vertical_summary?.is_kitchen_paused) return false;
            const isOpen = isListingOpenNowIST(
              l.daywise_hours,
              l.opening_hours ||
                l.businessDetails?.openingHours ||
                l.sportsDetails?.openingHours ||
                null,
              Boolean(l.vertical_summary?.is_24x7)
            );
            if (!isOpen) return false;
          }
          if (selectedVertical !== 'all' && activeVerticalAttributes.length > 0) {
            for (const attrKey of activeVerticalAttributes) {
              if (
                !matchesVerticalAttributeFilter(
                  l,
                  selectedVertical,
                  attrKey,
                  printProf
                )
              ) {
                return false;
              }
            }
          }
          return true;
        })
        .map((l) => l.id);
    },
    [
      selectedCategory,
      publishedListings,
      isRealEstateMode,
      selectedSubcategoryId,
      activeCategorySubtreeIdsOrSlugs,
      activeHubId,
      selectedPropertyType,
      selectedLocality,
      minRating,
      verifiedOnly,
      availableOnly,
      has360Only,
      hasCatalogueOnly,
      priceRangeFilter,
      activeFilterShape,
      sortBy,
      mapCenter,
      searchQuery,
      printProfilesByListingId,
      selectedVertical,
      showCivicInList,
      verifiedBoostedOnly,
      selectedPrintCapability,
      openNowOnly,
      activeVerticalAttributes,
      myAreaOnly,
      favoriteLocalities,
      activeHubLocalityNodes,
      isVehicleFleetVertical,
    ]
  );

  const renderVehicleFeedSection = (gridClassName: string) => {
    if (isVehiclesLoading) {
      return (
        <AppBrandLoader
          mode="inline"
          message="Loading available vehicles & charters…"
          className="col-span-full min-h-[260px] py-8"
        />
      );
    }
    if (filteredVehicleListings.length === 0) {
      return (
        <div className="col-span-full rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center space-y-2">
          <Car className="mx-auto h-6 w-6 text-[var(--ps-text-muted)]" />
          <p className="text-xs font-bold text-[var(--ps-text)]">
            No matching vehicles found
          </p>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Try clearing your search or locality filter to view all Lamka stand rentals &amp; charters.
          </p>
        </div>
      );
    }
    return (
      <div className={`col-span-full ${gridClassName}`}>
        {filteredVehicleListings.map((veh) => {
          const thumb = veh.thumbnail_url
            ? resolveRemoteMediaUrl(veh.thumbnail_url) || undefined
            : undefined;
          const cleanTitle = veh.title.replace(/^\[SAMPLE\]\s*/i, '');
          const categoryLabel = humanizeExploreVehicleCategory(
            veh,
            vehicleCategoryNameById
          );
          const rateLabel = formatVehicleRateShort(veh);
          const isBus = isExploreBusVehicle(veh);
          const showDriverBadge = !isBus && veh.booking_mode !== 'per_seat';
          const interhubLabel = (() => {
            if (veh.liveCorridorLabel) return veh.liveCorridorLabel;
            if (
              Array.isArray(veh.destination_hub_ids) &&
              veh.destination_hub_ids.length > 0
            ) {
              const originHubObj = hubs.find((h) => h.id === veh.origin_hub_id);
              const destNames = veh.destination_hub_ids
                .map((dId) => hubs.find((h) => h.id === dId)?.name)
                .filter(Boolean);
              if (destNames.length > 0) {
                return `${originHubObj?.name || activeHubName} ↔ ${destNames.join(', ')}`;
              }
            }
            return null;
          })();
          const isPerSeatMode = veh.booking_mode === 'per_seat';

          return (
            <Link
              key={veh.id}
              href={`/vehicles/${encodeURIComponent(veh.id)}`}
              data-testid={`explore-vehicle-card-${veh.id}`}
              className="group overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-[var(--ps-accent)] transition-all shadow-2xs p-3 flex flex-col gap-2.5"
            >
              {/* Compact Horizontal Thumbnail + Identity Row */}
              <div className="flex items-start gap-3 min-w-0">
                <div className="relative h-20 w-20 sm:h-[84px] sm:w-[84px] shrink-0 overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] flex items-center justify-center">
                  {thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={thumb}
                      alt={cleanTitle}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                  ) : (
                    <Bus
                      className="h-6 w-6 text-[var(--ps-accent)]"
                      aria-hidden="true"
                    />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)] whitespace-nowrap">
                      <Bus
                        className="h-2.5 w-2.5 text-[var(--ps-accent)] shrink-0"
                        aria-hidden="true"
                      />
                      <span>{categoryLabel}</span>
                    </span>
                    {showDriverBadge && (
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)] whitespace-nowrap">
                        {veh.with_driver ? 'With Driver' : 'Self-Drive'}
                      </span>
                    )}
                    {veh.is_verified && (
                      <span className="inline-flex items-center gap-0.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-accent)] whitespace-nowrap">
                        <ShieldCheck className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                        <span>Verified</span>
                      </span>
                    )}
                  </div>

                  <h3 className="text-sm font-bold text-[var(--ps-text)] truncate group-hover:text-[var(--ps-accent)] transition-colors">
                    {cleanTitle}
                  </h3>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    <span className="inline-flex items-center gap-1 min-w-0 max-w-full">
                      <MapPin
                        className="h-3 w-3 text-[var(--ps-accent)] shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate">{veh.stand_locality}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 shrink-0 tabular-nums">
                      <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{veh.total_seats} seats</span>
                    </span>
                  </div>

                  {interhubLabel && (
                    <div
                      data-testid={`explore-vehicle-interhub-badge-${veh.id}`}
                      className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)]"
                    >
                      <ArrowLeftRight
                        className="h-2.5 w-2.5 text-[var(--ps-accent)] shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate">{interhubLabel}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Compact Bottom Strip: Real Fare + Next Departure + Action */}
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--ps-border)]/75 text-[11px]">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-extrabold text-[var(--ps-text)] tabular-nums truncate">
                    {rateLabel}
                  </div>
                  {veh.nextDepartureLabel ? (
                    <div className="inline-flex max-w-full items-center gap-1 text-[10px] font-semibold text-[var(--ps-accent)]">
                      <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">Next: {veh.nextDepartureLabel}</span>
                    </div>
                  ) : isPerSeatMode ? (
                    <div className="text-[10px] font-medium text-[var(--ps-text-muted)] truncate">
                      Scheduled route
                    </div>
                  ) : null}
                </div>
                <span className="inline-flex min-h-[36px] shrink-0 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 text-[11px] font-bold text-[var(--ps-accent)] group-hover:border-[var(--ps-accent)]">
                  {isPerSeatMode ? 'Select Seats →' : 'View & Book →'}
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    );
  };

  // Phase 50-B: Trigger targeted single-listing full fetch when a marker or list item is selected
  useEffect(() => {
    if (!selectedListingId || isVehicleId(selectedListingId)) {
      return;
    }
    const selectedId = selectedListingId;
    if (selectedFullListingsById[selectedId]) {
      return;
    }

    let cancelled = false;

    async function loadSingleListingFullDetails() {
      setIsLoadingSelectedDetails(true);
      try {
        if (isSupabaseConfigured()) {
          const { data } = await supabase
            .from('listings')
            .select('*')
            .eq('id', selectedId)
            .single();

          if (!cancelled && data) {
            const fullMapped = mapRowToListing(
              data as unknown as SupabaseListingRow
            );
            setSelectedFullListingsById((prev) => ({
              ...prev,
              [selectedId]: fullMapped,
            }));
          }
        }
      } catch {
        // Keep brief listing data in memory if single-row fetch fails
      } finally {
        if (!cancelled) {
          setIsLoadingSelectedDetails(false);
        }
      }
    }

    void loadSingleListingFullDetails();
    return () => {
      cancelled = true;
    };
  }, [selectedListingId, selectedFullListingsById, isVehicleId]);

  const combinedDirectoryLookupPool = useMemo(
    () => [...activeDirectoryListings, ...normalizedVehicleDirectoryListings],
    [activeDirectoryListings, normalizedVehicleDirectoryListings]
  );

  const selectedListing = useMemo(() => {
    const baseMatch =
      combinedDirectoryLookupPool.find(
        (l) =>
          l &&
          l.id === selectedListingId &&
          hasValidListingCoordinates(l) &&
          (!isRealEstateMode ||
            l.category === 'real_estate' ||
            (l.category as string) === 'real-estate')
      ) || null;
    if (!baseMatch) return null;
    if (isVehicleFleetListing(baseMatch)) return baseMatch;
    const fullRecord = selectedListingId
      ? selectedFullListingsById[selectedListingId]
      : undefined;
    return fullRecord ? { ...baseMatch, ...fullRecord } : baseMatch;
  }, [
    combinedDirectoryLookupPool,
    selectedListingId,
    isRealEstateMode,
    selectedFullListingsById,
  ]);

  useModalFocusManagement({
    id: 'filter-drawer-modal',
    open: isFilterModalOpen,
    dialogSelector: '[data-testid="filter-drawer-modal"]',
  });

  useModalFocusManagement({
    id: 'cloud-style-modal',
    open: isCloudStyleModalOpen,
    dialogRef: cloudStyleModalRef,
    fallbackTriggerSelector: '[data-testid="map-toolbar-style-btn"]',
  });

  const hoveredListing = useMemo(
    () =>
      combinedDirectoryLookupPool.find(
        (l) => l && l.id === hoveredListingId && hasValidListingCoordinates(l)
      ) || null,
    [combinedDirectoryLookupPool, hoveredListingId]
  );

  // Map listings derive from filteredHubListings (decoupled from viewport bounds cropping)
  // so panning NEVER unmounts/remounts unchanged map markers.
  const filteredMapListings = useMemo(() => {
    if (!showCivicOnMap) {
      return filteredHubListings.filter((l) => {
        const printProf = printProfilesByListingId[l.id] ?? null;
        return resolveListingVertical(l, Boolean(printProf)) !== 'public_civic';
      });
    }

    const mergedById = new Map<string, Listing>();
    for (const item of filteredHubListings) {
      if (item?.id && normalizeListingCoordinates(item)) {
        mergedById.set(item.id, item);
      }
    }

    const hasExplicitCivicSubFilter =
      selectedVertical === 'public_civic' &&
      (selectedSubcategoryId !== null ||
        activeVerticalAttributes.length > 0 ||
        selectedLocality !== 'all' ||
        verifiedOnly ||
        availableOnly);

    if (
      !isRealEstateMode &&
      selectedCategory !== 'vehicles' &&
      !isVehicleFleetVertical &&
      !hasExplicitCivicSubFilter
    ) {
      const trimmedQuery = searchQuery.trim();
      const civicSource =
        civicMapListings.length > 0 ? civicMapListings : publishedListings;

      for (const l of civicSource) {
        if (!l?.id || mergedById.has(l.id)) continue;
        if (l.lifecycle_status && l.lifecycle_status !== 'active') continue;
        const coords = normalizeListingCoordinates(l);
        if (!coords) continue;
        const printProf = printProfilesByListingId[l.id] ?? null;
        const vertical = resolveListingVertical(l, Boolean(printProf));
        if (vertical !== 'public_civic') continue;
        if (trimmedQuery && !matchesCrossVerticalSearch(l, trimmedQuery)) continue;
        mergedById.set(l.id, {
          ...l,
          coordinates: coords,
        });
      }
    }

    return Array.from(mergedById.values());
  }, [
    filteredHubListings,
    showCivicOnMap,
    civicMapListings,
    publishedListings,
    printProfilesByListingId,
    searchQuery,
    isRealEstateMode,
    selectedCategory,
    selectedVertical,
    selectedSubcategoryId,
    activeVerticalAttributes,
    selectedLocality,
    verifiedOnly,
    availableOnly,
    isVehicleFleetVertical,
  ]);

  // Separate array strictly for @googlemaps/markerclusterer (excludes selectedListing?.id so active pin is never swallowed by a cluster bubble)
  const clusteredMapListings = useMemo(
    () =>
      filteredMapListings.filter((l) => l.id !== selectedListing?.id),
    [filteredMapListings, selectedListing?.id]
  );

  // Clustering calculation for zoomed-out map states (with duplicate-marker prevention)
  const { clusters, unclusteredListings } = useMemo(() => {
    const shouldIncludeSelectedPin =
      selectedListing &&
      (searchScope === 'global' ||
        isPointInViewport(selectedListing.coordinates, appliedViewportBounds));

    if (mapZoomLevel >= 14) {
      if (
        shouldIncludeSelectedPin &&
        selectedListing &&
        !filteredMapListings.some((l) => l.id === selectedListing.id)
      ) {
        return {
          clusters: [],
          unclusteredListings: [selectedListing, ...filteredMapListings],
        };
      }
      return { clusters: [], unclusteredListings: filteredMapListings };
    }
    const gridSize = mapZoomLevel <= 11 ? 0.018 : 0.009;
    const buckets = new Map<string, Listing[]>();

    filteredMapListings.forEach((item) => {
      if (item.id === selectedListingId) return;
      const latKey = Math.floor(item.coordinates.lat / gridSize);
      const lngKey = Math.floor(item.coordinates.lng / gridSize);
      const key = `${latKey}:${lngKey}`;
      const existing = buckets.get(key) || [];
      existing.push(item);
      buckets.set(key, existing);
    });

    const clusterList: Array<{
      id: string;
      center: LatLngPoint;
      items: Listing[];
    }> = [];
    const singles: Listing[] = [];

    if (shouldIncludeSelectedPin && selectedListing) {
      singles.push(selectedListing);
    }

    buckets.forEach((group, key) => {
      if (group.length >= 3) {
        const avgLat =
          group.reduce((sum, l) => sum + l.coordinates.lat, 0) / group.length;
        const avgLng =
          group.reduce((sum, l) => sum + l.coordinates.lng, 0) / group.length;
        clusterList.push({
          id: `cluster-${key}`,
          center: { lat: avgLat, lng: avgLng },
          items: group,
        });
      } else {
        singles.push(...group);
      }
    });

    return { clusters: clusterList, unclusteredListings: singles };
  }, [
    filteredMapListings,
    mapZoomLevel,
    selectedListingId,
    selectedListing,
    searchScope,
    appliedViewportBounds,
  ]);

  // Step 4B & Phase 57: Confirm "Search This Area" to update viewport-based results with 250ms debounce and guaranteed clearAppStatus() in finally
  const applyAreaBoundsAndFetch = useCallback(
    (
      targetBounds: MapViewportBounds,
      targetZoom: number,
      targetCenter: LatLngPoint,
      options?: { preserveSelection?: boolean; isAuto?: boolean }
    ) => {
      if (cameraDebounceRef.current) {
        clearTimeout(cameraDebounceRef.current);
        cameraDebounceRef.current = null;
      }
      if (searchAreaDebounceRef.current) {
        clearTimeout(searchAreaDebounceRef.current);
        searchAreaDebounceRef.current = null;
      }

      const isAuto = Boolean(options?.isAuto);
      const preserveSelection = Boolean(options?.preserveSelection);
      const effectiveBounds = isAuto
        ? padViewportBounds(targetBounds, 0.12)
        : targetBounds;

      suppressNextCameraMoveRef.current = true;
      setAppliedViewportBounds(effectiveBounds);
      appliedBoundsRef.current = effectiveBounds;
      setAppliedMapZoom(targetZoom);
      appliedZoomRef.current = targetZoom;
      lastFetchedCameraRef.current = {
        lat: targetCenter.lat,
        lng: targetCenter.lng,
        zoom: targetZoom,
      };
      setSearchScope('map_area');
      setHasCameraMoved(false);

      if (
        !preserveSelection &&
        selectedListing &&
        !isPointInViewport(selectedListing.coordinates, effectiveBounds)
      ) {
        setSelectedListingId(null);
        setSummaryModalListing(null);
      }

      if (isAuto) {
        const matchedCount =
          selectedCategory === 'vehicles'
            ? filteredVehicleListings.length
            : computeMatchingListingIdsForBounds(effectiveBounds).length;
        setAutoSearchFlashCount(matchedCount);
        if (autoSearchFlashTimerRef.current) {
          clearTimeout(autoSearchFlashTimerRef.current);
        }
        autoSearchFlashTimerRef.current = setTimeout(() => {
          autoSearchFlashTimerRef.current = null;
          setAutoSearchFlashCount(null);
        }, 3000);
      } else {
        setIsLiveFetching(true);
        setLiveFetchError(null);
        setUniversalMapStatus('loading');
        setAppStatus('updating_map');
      }

      const runFetch = () => {
        void fetchPublishedListings(effectiveBounds, {
          hubId: activeHub?.id || null,
          hubSlug: activeHub?.slug || null,
        })
          .then((remoteData) => {
            setLivePublishedPayload(remoteData);
            setHasLoadedLivePayload(true);
            const currentSlug = activeHub?.slug || activeHubSlug;
            if (currentSlug) {
              writeHubListingsCache(currentSlug, remoteData);
            }
          })
          .catch((err) => {
            if (!isAuto) {
              setLiveFetchError(
                err instanceof Error
                  ? err.message
                  : 'Failed to fetch published listings from Supabase.'
              );
            }
          })
          .finally(() => {
            if (!isAuto) {
              setIsLiveFetching(false);
              setUniversalMapStatus('idle');
              clearAppStatus();
            }
          });
      };

      if (isAuto) {
        runFetch();
      } else {
        searchAreaDebounceRef.current = setTimeout(runFetch, 250);
      }
    },
    [
      selectedListing,
      selectedCategory,
      filteredVehicleListings.length,
      computeMatchingListingIdsForBounds,
      activeHub?.id,
      activeHub?.slug,
      activeHubSlug,
    ]
  );

  const handleSearchThisArea = useCallback(() => {
    const gMap = exploreGoogleMapRef.current;
    const liveGoogleBounds = gMap?.getBounds();
    const targetBounds = liveGoogleBounds
      ? {
          north: liveGoogleBounds.getNorthEast().lat(),
          south: liveGoogleBounds.getSouthWest().lat(),
          east: liveGoogleBounds.getNorthEast().lng(),
          west: liveGoogleBounds.getSouthWest().lng(),
        }
      : liveMapBoundsRef.current || liveViewportBounds;
    applyAreaBoundsAndFetch(targetBounds, mapZoomLevel, mapCenter, {
      preserveSelection: false,
      isAuto: false,
    });
  }, [applyAreaBoundsAndFetch, liveViewportBounds, mapZoomLevel, mapCenter]);

  const toggleAutoSearchArea = useCallback(
    (next: boolean) => {
      setAutoSearchArea(next);
      autoSearchAreaRef.current = next;
      try {
        window.localStorage.setItem(
          STORAGE_KEY_AUTO_SEARCH_AREA,
          next ? '1' : '0'
        );
      } catch {
        // ignore storage errors
      }
      if (!next) {
        if (autoSearchTimerRef.current) {
          clearTimeout(autoSearchTimerRef.current);
          autoSearchTimerRef.current = null;
        }
        if (autoSearchFlashTimerRef.current) {
          clearTimeout(autoSearchFlashTimerRef.current);
          autoSearchFlashTimerRef.current = null;
        }
        setAutoSearchFlashCount(null);
        return;
      }
      if (panelModeRef.current !== 'pick_n_drop') {
        const gMap = exploreGoogleMapRef.current;
        const liveGoogleBounds = gMap?.getBounds();
        const gCenter = gMap?.getCenter();
        const targetBounds = liveGoogleBounds
          ? {
              north: liveGoogleBounds.getNorthEast().lat(),
              south: liveGoogleBounds.getSouthWest().lat(),
              east: liveGoogleBounds.getNorthEast().lng(),
              west: liveGoogleBounds.getSouthWest().lng(),
            }
          : liveMapBoundsRef.current || liveViewportBounds;
        const targetCenter = gCenter
          ? { lat: gCenter.lat(), lng: gCenter.lng() }
          : mapCenter;
        const targetZoom = gMap?.getZoom() ?? mapZoomLevel;
        applyAreaBoundsAndFetch(targetBounds, targetZoom, targetCenter, {
          preserveSelection: true,
          isAuto: true,
        });
      }
    },
    [
      liveViewportBounds,
      mapZoomLevel,
      mapCenter,
      applyAreaBoundsAndFetch,
    ]
  );

  const evaluateAutoSearchOnIdle = useCallback(
    (cam: { bounds: MapViewportBounds; center: LatLngPoint; zoom: number }) => {
      if (!autoSearchAreaRef.current || panelModeRef.current === 'pick_n_drop') {
        return;
      }
      if (autoSearchTimerRef.current) {
        clearTimeout(autoSearchTimerRef.current);
      }
      autoSearchTimerRef.current = setTimeout(() => {
        autoSearchTimerRef.current = null;
        if (
          !autoSearchAreaRef.current ||
          panelModeRef.current === 'pick_n_drop'
        ) {
          return;
        }
        const gMap = exploreGoogleMapRef.current;
        const liveGoogleBounds = gMap?.getBounds();
        const rawBounds = liveGoogleBounds
          ? {
              north: liveGoogleBounds.getNorthEast().lat(),
              south: liveGoogleBounds.getSouthWest().lat(),
              east: liveGoogleBounds.getNorthEast().lng(),
              west: liveGoogleBounds.getSouthWest().lng(),
            }
          : cam.bounds;
        const paddedBounds = padViewportBounds(rawBounds, 0.12);
        const prevIds = computeMatchingListingIdsForBounds(
          appliedBoundsRef.current
        );
        const nextIds = computeMatchingListingIdsForBounds(paddedBounds);
        const prevSet = new Set(prevIds);
        const idsChanged =
          prevIds.length !== nextIds.length ||
          nextIds.some((id) => !prevSet.has(id));
        const prevCam = lastFetchedCameraRef.current;
        const cameraShifted =
          Math.abs(cam.center.lat - prevCam.lat) > 0.0008 ||
          Math.abs(cam.center.lng - prevCam.lng) > 0.0008 ||
          Math.abs(cam.zoom - prevCam.zoom) >= 0.4;
        const boundsShifted = hasMeaningfulViewportChange(
          appliedBoundsRef.current,
          paddedBounds,
          appliedZoomRef.current,
          cam.zoom
        );
        if (idsChanged || cameraShifted || boundsShifted) {
          applyAreaBoundsAndFetch(rawBounds, cam.zoom, cam.center, {
            preserveSelection: true,
            isAuto: true,
          });
        }
      }, 40);
    },
    [computeMatchingListingIdsForBounds, applyAreaBoundsAndFetch]
  );

  // Step 4B Requirement 5 & 7: Switch between Visible Map Area and Entire Directory without clearing query or filters
  const handleSwitchSearchScope = useCallback(
    (nextScope: DiscoverySearchScope) => {
      if (cameraDebounceRef.current) {
        clearTimeout(cameraDebounceRef.current);
        cameraDebounceRef.current = null;
      }
      setSearchScope(nextScope);
      if (nextScope === 'map_area') {
        const targetBounds = liveMapBoundsRef.current || liveViewportBounds;
        suppressNextCameraMoveRef.current = true;
        setAppliedViewportBounds(targetBounds);
        appliedBoundsRef.current = targetBounds;
        setAppliedMapZoom(mapZoomLevel);
        appliedZoomRef.current = mapZoomLevel;
        setHasCameraMoved(false);
        if (
          selectedListing &&
          !isPointInViewport(selectedListing.coordinates, targetBounds)
        ) {
          setSelectedListingId(null);
          setSummaryModalListing(null);
        }
      } else {
        setHasCameraMoved(false);
        void loadLiveDiscoveryData();
      }
    },
    [liveViewportBounds, loadLiveDiscoveryData, mapZoomLevel, selectedListing]
  );

  // Center map on a specific listing (Step 4A & 4B)
  const handleCenterOnListing = useCallback(
    (target: Listing) => {
      if (!hasValidListingCoordinates(target)) return;
      const nextZoom = Math.max(14, mapZoomLevel);
      const nextBounds = computeDefaultViewportBounds(
        target.coordinates,
        nextZoom
      );
      suppressNextCameraMoveRef.current = true;
      suppressNextIdleRef.current = true;
      setMapCenter(target.coordinates);
      setMapZoomLevel(nextZoom);
      setLiveViewportBounds(nextBounds);
      setClusterExpansionTarget({
        center: target.coordinates,
        zoom: nextZoom,
        bounds: nextBounds,
        seq: Date.now(),
      });
    },
    [mapZoomLevel]
  );

  // Pass 1 UniversalActionHost — ONE entry for every in-map action (booking, print,
  // restaurant, shop, visit, enquiry; `pnd` is routed into the Pick N Drop panel).
  //  - fullscreen map  → ExploreActionFullscreenHud (expand signal)
  //  - split / desktop → sidebar `panelMode === 'action'`
  //  - mobile sheet    → expand (saving the previous sheet state for restore on close)
  const startPndFromListingRef = useRef<((listing: Listing) => void) | null>(null);
  const handleStartExploreAction = useCallback(
    (target: UniversalActionTarget) => {
      if (
        isVehicleId(target.listingId) ||
        (target.listingVertical as string) === 'vehicle_fleet'
      ) {
        navigateToVehicleDetail(target.listingId);
        return;
      }
      if (target.kind === 'pnd') {
        const pool = latestListingsPoolRef.current;
        const listing = pool.find((l) => l.id === target.listingId) ?? null;
        if (listing && startPndFromListingRef.current) {
          startPndFromListingRef.current(listing);
        }
        return;
      }

      // Mutual exclusion: exit PnD panel/picker, dismiss SelectedListingCard, summary sheet & draw tools
      setPndPinTarget(null);
      setIsPndPickerMode(false);
      setPndPickerSnappedListing(null);
      patchPickNDropDraft({ activePinTarget: null });
      if (
        selectedListingIdBeforeActionRef.current === null &&
        selectedListingId
      ) {
        selectedListingIdBeforeActionRef.current = selectedListingId;
      }
      setSelectedListingId(null);
      setSummaryModalListing(null);
      setActiveClusterSummary(null);
      setIsDrawToolboxOpen(false);
      setActiveDrawTool('none');

      setIsActionDirty(false);
      setPendingSwitchListing(null);
      setBookingLiveSummary(null);
      bookingLiveSummaryRef.current = null;
      setActiveActionTarget(target);
      setPanelMode('action');
      setDiscoveryMode('map');

      if (isFullscreenMap) {
        if (
          sheetStateBeforeActionRef.current === null &&
          panelMode !== 'action'
        ) {
          sheetStateBeforeActionRef.current = mobileSheetState;
        }
        setMobileSheetState('expanded');
      } else if (isSplitScreen) {
        updateDesktopPanelOpen(true);
      } else {
        if (
          sheetStateBeforeActionRef.current === null &&
          panelMode !== 'action' &&
          mobileSheetState !== 'expanded'
        ) {
          sheetStateBeforeActionRef.current = mobileSheetState;
        }
        setMobileSheetState('expanded');
      }
    },
    [
      selectedListingId,
      isFullscreenMap,
      isSplitScreen,
      panelMode,
      mobileSheetState,
      updateDesktopPanelOpen,
      setIsDrawToolboxOpen,
      setActiveDrawTool,
      setMobileSheetState,
      isVehicleId,
      navigateToVehicleDetail,
    ]
  );

  const handleCloseExploreBooking = useCallback(() => {
    setIsActionDirty(false);
    setPendingSwitchListing(null);
    setPanelMode('listings');
    setActiveActionTarget(null);
    setBookingLiveSummary(null);
    bookingLiveSummaryRef.current = null;
    const restoreSheetState = sheetStateBeforeActionRef.current;
    sheetStateBeforeActionRef.current = null;
    if (restoreSheetState) {
      setMobileSheetState(restoreSheetState);
    } else if (isFullscreenMap) {
      setMobileSheetState('collapsed');
    }
    const restoreSelectedId = selectedListingIdBeforeActionRef.current;
    selectedListingIdBeforeActionRef.current = null;
    if (restoreSelectedId) {
      setSelectedListingId(restoreSelectedId);
    }
  }, [isFullscreenMap, setMobileSheetState]);

  // Legacy booking entry (summary sheets / selected card) → generic action host.
  const handleOpenExploreBooking = useCallback(
    (target: Omit<UniversalActionTarget, 'kind'>) => {
      handleStartExploreAction({ ...target, kind: 'booking' });
    },
    [handleStartExploreAction]
  );

  // Summary sheet header actions (Recenter + Explore inline/HUD booking handoff)
  const summarySheetActions = useMemo(
    () => ({
      onRecenterListing: handleCenterOnListing,
      onStartInlineBooking: ({
        listing,
        initialResourceId,
        initialCheckIn,
        initialCheckOut,
      }: {
        listing: Listing;
        initialResourceId?: string | null;
        initialCheckIn?: string | null;
        initialCheckOut?: string | null;
      }) => {
        const cleanTitle = splitSamplePrefix(listing.title).title || listing.title;
        handleOpenExploreBooking({
          listingId: listing.id,
          listingTitle: cleanTitle,
          listingVertical:
            listing.listing_vertical ||
            resolveListingVertical(
              listing,
              Boolean(printProfilesByListingId[listing.id])
            ),
          initialMode: listing.booking_mode || null,
          initialResourceId: initialResourceId ?? null,
          initialCheckIn: initialCheckIn ?? null,
          initialCheckOut: initialCheckOut ?? null,
        });
      },
    }),
    [handleCenterOnListing, handleOpenExploreBooking, printProfilesByListingId]
  );

  // Zoom to Item: For listings with area geometry, fit the map to that geometry; for point-only listings, centre the point and use an appropriate zoom (Step 4F-A)
  const handleZoomToItem = useCallback((target: Listing) => {
    if (!hasValidListingCoordinates(target)) return;
    const re =
      target.category === 'real_estate' ? target.realEstateDetails : undefined;
    const hasAreaPoly =
      re &&
      shouldShowPlotAndBoundary(re.propertyType, re.hasAssociatedPlot) &&
      re.boundaryPolygon &&
      re.boundaryPolygon.length >= 3;

    if (hasAreaPoly && re?.boundaryPolygon) {
      let minLat = 90;
      let maxLat = -90;
      let minLng = 180;
      let maxLng = -180;
      re.boundaryPolygon.forEach((pt) => {
        minLat = Math.min(minLat, pt.lat);
        maxLat = Math.max(maxLat, pt.lat);
        minLng = Math.min(minLng, pt.lng);
        maxLng = Math.max(maxLng, pt.lng);
      });
      const center: LatLngPoint = {
        lat: (minLat + maxLat) / 2,
        lng: (minLng + maxLng) / 2,
      };
      const bounds: MapViewportBounds = {
        north: maxLat + 0.0003,
        south: minLat - 0.0003,
        east: maxLng + 0.0003,
        west: minLng - 0.0003,
      };
      suppressNextCameraMoveRef.current = true;
      suppressNextIdleRef.current = true;
      setMapCenter(center);
      setMapZoomLevel(17);
      setLiveViewportBounds(bounds);
      setClusterExpansionTarget({
        center,
        zoom: 17,
        bounds,
        seq: Date.now(),
        fitBounds: false,
      });
    } else {
      const targetZoom = Math.max(mapZoomLevel, 14);
      suppressNextCameraMoveRef.current = true;
      suppressNextIdleRef.current = true;
      setMapCenter(target.coordinates);
      setClusterExpansionTarget({
        center: target.coordinates,
        zoom: targetZoom,
        bounds: liveViewportBounds,
        seq: Date.now(),
        fitBounds: false,
      });
    }
  }, [mapZoomLevel, liveViewportBounds]);

  // v26a: Auto-lock a listed item as the active Point A / Point B (tap pin/card OR crosshair over marker)
  const applyPndListingSnap = useCallback(
    (listing: Listing) => {
      if (!hasValidListingCoordinates(listing)) return;
      const cleanTitle = listing.title.replace(/^\[SAMPLE\]\s*/i, '');
      const pt: PickNDropPoint = {
        lat: roundCoord(listing.coordinates.lat, 6),
        lng: roundCoord(listing.coordinates.lng, 6),
        label: listing.locality ? `${cleanTitle} (${listing.locality})` : cleanTitle,
      };
      setPndPickerSnappedListing(null);
      const targetSlot: 'pickup' | 'dropoff' =
        pndPinTarget === 'pickup' ||
        (pndPinTarget !== 'dropoff' && (pndPickerStep === 'pickup' || !pndPickup))
          ? 'pickup'
          : 'dropoff';

      // v27a: never auto-snap Point B onto Point A (same shop / < 15 m)
      if (
        targetSlot === 'dropoff' &&
        pndPickup &&
        approxDistanceMeters(pndPickup, pt) < 15
      ) {
        return;
      }
      if (targetSlot === 'pickup') {
        updatePndPickup(pt);
        patchPickNDropDraft({ pickup: { ...pt, listingId: listing.id } });
        if (!pndDropoff) {
          setPndPickerStep('dropoff');
          setPndPinTarget('dropoff');
        } else {
          setPndPickerStep('ready');
          setPndPinTarget(null);
        }
      } else {
        updatePndDropoff(pt);
        patchPickNDropDraft({ dropoff: { ...pt, listingId: listing.id } });
        if (!pndPickup) {
          setPndPickerStep('pickup');
          setPndPinTarget('pickup');
        } else {
          setPndPickerStep('ready');
          setPndPinTarget(null);
        }
      }
    },
    [
      pndPinTarget,
      pndPickerStep,
      pndPickup,
      pndDropoff,
      updatePndPickup,
      updatePndDropoff,
    ]
  );

  // v26a: nearest listing marker within ~30 m of the crosshair (equirectangular approx.)
  const findListingUnderCrosshair = useCallback(
    (lat: number, lng: number): Listing | null => {
      const R = 6371000;
      const cosLat = Math.cos((lat * Math.PI) / 180);
      let best: Listing | null = null;
      let bestDist = 30;
      const guardPickup = pndPickerStep !== 'pickup' ? pndPickup : null;
      for (const l of activeDirectoryListings) {
        if (!l || !hasValidListingCoordinates(l)) continue;
        // v27a: while picking Point B, ignore the Point A listing itself (< 15 m)
        if (guardPickup && approxDistanceMeters(guardPickup, l.coordinates) < 15) continue;
        const dx = ((l.coordinates.lng - lng) * Math.PI) / 180 * cosLat * R;
        const dy = ((l.coordinates.lat - lat) * Math.PI) / 180 * R;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < bestDist) {
          bestDist = d;
          best = l;
        }
      }
      return best;
    },
    [activeDirectoryListings, pndPickerStep, pndPickup]
  );

  // Sync crosshair coordinates, locality label, and nearby listing snap chip strictly on settled map idle / step activation
  const syncCrosshairAtCenter = useCallback(
    (centerPt: LatLngPoint) => {
      if (!isPickNDropOpen || !isPndPickerMode || pndPickerStep === 'ready') {
        return;
      }
      const exact =
        pndCrosshairOffsetYpx !== 0
          ? resolvePixelOffsetLatLng(
              exploreGoogleMapRef.current,
              centerPt,
              0,
              pndCrosshairOffsetYpx
            )
          : {
              lat: roundCoord(centerPt.lat, 6),
              lng: roundCoord(centerPt.lng, 6),
            };

      setProjectedPndCrosshairCoords((prev) => {
        if (
          prev &&
          Math.abs(prev.lat - exact.lat) < 1e-6 &&
          Math.abs(prev.lng - exact.lng) < 1e-6
        ) {
          return prev;
        }
        return exact;
      });

      const instantLabel = resolveInstantCoordinateLabel(
        exact.lat,
        exact.lng,
        appConfigLocalities
      );
      setPndPickerCenterLabel((prev) =>
        prev === instantLabel ? prev : instantLabel
      );

      if (pndLocalityTimerRef.current !== null) {
        window.clearTimeout(pndLocalityTimerRef.current);
        pndLocalityTimerRef.current = null;
      }
      pndLocalityTimerRef.current = window.setTimeout(() => {
        pndLocalityTimerRef.current = null;
        void resolveCoordinateLocalityAsync(
          exact.lat,
          exact.lng,
          appConfigLocalities
        ).then((resolved) => {
          setPndPickerCenterLabel((prev) =>
            prev === resolved ? prev : resolved
          );
        });
      }, 280);

      const matchedListing = findListingUnderCrosshair(exact.lat, exact.lng);
      setPndPickerSnappedListing((prev) =>
        prev?.id === matchedListing?.id ? prev : matchedListing
      );
    },
    [
      isPickNDropOpen,
      isPndPickerMode,
      pndPickerStep,
      pndCrosshairOffsetYpx,
      appConfigLocalities,
      findListingUnderCrosshair,
    ]
  );

  const handleExploreDebouncedMapIdle = useCallback(
    (cam: { bounds: MapViewportBounds; center: LatLngPoint; zoom: number }) => {
      syncCrosshairAtCenter(cam.center);
      evaluateAutoSearchOnIdle(cam);
    },
    [syncCrosshairAtCenter, evaluateAutoSearchOnIdle]
  );

  const handleLayoutResizeBoundsSync = useCallback(
    (cam: { bounds: MapViewportBounds; center: LatLngPoint; zoom: number }) => {
      if (autoSearchAreaRef.current && panelModeRef.current !== 'pick_n_drop') {
        applyAreaBoundsAndFetch(cam.bounds, cam.zoom, cam.center, {
          preserveSelection: true,
          isAuto: true,
        });
      }
    },
    [applyAreaBoundsAndFetch]
  );

  useEffect(() => {
    onSettledVectorCenterRef.current = syncCrosshairAtCenter;
    return () => {
      onSettledVectorCenterRef.current = null;
    };
  }, [syncCrosshairAtCenter]);

  useEffect(() => {
    if (!isPickNDropOpen || !isPndPickerMode || pndPickerStep === 'ready') {
      if (pndLocalityTimerRef.current !== null) {
        window.clearTimeout(pndLocalityTimerRef.current);
        pndLocalityTimerRef.current = null;
      }
      queueMicrotask(() => {
        setProjectedPndCrosshairCoords(null);
      });
      return;
    }
    const gCenter = exploreGoogleMapRef.current?.getCenter();
    const initialCenter = gCenter
      ? { lat: gCenter.lat(), lng: gCenter.lng() }
      : mapCenterRef.current;
    queueMicrotask(() => {
      syncCrosshairAtCenter(initialCenter);
    });
  }, [isPickNDropOpen, isPndPickerMode, pndPickerStep, syncCrosshairAtCenter]);

  const handlePndRouteCameraMove = useCallback(() => {
    suppressNextIdleRef.current = true;
    suppressNextCameraMoveRef.current = true;
  }, []);

  const applySwitchToListing = useCallback(
    (target: Listing) => {
      selectedListingIdBeforeActionRef.current = null;
      setIsActionDirty(false);
      setPendingSwitchListing(null);
      setPanelMode('listings');
      setActiveActionTarget(null);
      setBookingLiveSummary(null);
      bookingLiveSummaryRef.current = null;
      sheetStateBeforeActionRef.current = null;
      setDiscoveryMode('map');
      setSelectedListingId(target.id);
      setActiveClusterSummary(null);
      setMobileSheetState('collapsed');
      recordListingInteraction(target.id, 'viewsCount');
      handleCenterOnListing(target);
      // Marker/polygon tap ONLY highlights the pin/plot and opens the compact bottom preview card
      setSummaryModalListing(null);
    },
    [handleCenterOnListing, recordListingInteraction, setMobileSheetState]
  );

  // Select Listing Handler: highlights pin/plot and opens compact SelectedListingCard ONLY (never auto-opens Summary modal)
  const handleSelectListing = useCallback(
    (listingId: string) => {
      if (suppressNextMapClickAfterLongPressRef.current) return;
      // v41d: Clicking a clustered Shared Stand / Counter pin opens the Stand Drawer directly
      const standCluster = standClustersByIdRef.current.get(listingId);
      if (standCluster && !(isPickNDropOpen || (isPndPickerMode && pndPickerStep !== 'ready'))) {
        setActiveStandDrawer(standCluster);
        return;
      }
      const target = combinedDirectoryLookupPool.find(
        (l) => l && l.id === listingId && hasValidListingCoordinates(l)
      );
      if (!target) return;
      const targetIsVehicle = isVehicleFleetListing(target);
      // While Pick N Drop mode is active, tapping any listing marker routes directly into Point A / Point B and never opens SelectedListingCard
      if (isPickNDropOpen || (isPndPickerMode && pndPickerStep !== 'ready')) {
        setSelectedListingId(null);
        setSummaryModalListing(null);
        handleCenterOnListing(target);
        applyPndListingSnap(target);
        return;
      }
      // Guard active inline/HUD listing action when user taps another map pin
      if (panelMode === 'action' && activeActionTarget) {
        if (listingId === activeActionTarget.listingId) {
          handleCenterOnListing(target);
          return;
        }
        if (!isActionDirtyRef.current) {
          applySwitchToListing(target);
          return;
        }
        if (typeof document !== 'undefined' && document.fullscreenElement) {
          void document.exitFullscreen?.().catch(() => {});
        }
        setPendingSwitchListing(target);
        return;
      }
      setDiscoveryMode('map');
      setSelectedListingId(listingId);
      setSummaryModalListing(null);
      setActiveClusterSummary(null);
      setMobileSheetState('collapsed');
      if (!targetIsVehicle) {
        recordListingInteraction(listingId, 'viewsCount');
      }
      handleCenterOnListing(target);
    },
    [
      recordListingInteraction,
      combinedDirectoryLookupPool,
      handleCenterOnListing,
      isPickNDropOpen,
      isPndPickerMode,
      pndPickerStep,
      panelMode,
      activeActionTarget,
      applySwitchToListing,
      setMobileSheetState,
      applyPndListingSnap,
    ]
  );

  // Phase 72-B: Auto-open CivicSummaryModal when arriving via /explore?civic=<id>
  useEffect(() => {
    if (!pendingCivicDeepLinkId) return;
    let active = true;

    const existing = activeDirectoryListings.find(
      (l) => l && l.id === pendingCivicDeepLinkId
    );
    if (existing) {
      queueMicrotask(() => {
        if (!active) return;
        setSelectedListingId(existing.id);
        setSummaryModalListing(existing);
        setPendingCivicDeepLinkId(null);
        if (hasValidListingCoordinates(existing)) {
          handleCenterOnListing(existing);
        }
      });
      return () => {
        active = false;
      };
    }

    if (!isSupabaseConfigured()) return;
    const fetchCivicTarget = async () => {
      try {
        const { data } = await supabase
          .from('listings')
          .select('*')
          .eq('id', pendingCivicDeepLinkId)
          .maybeSingle();
        if (!active) return;
        if (data) {
          const mapped = mapRowToListing(
            data as Parameters<typeof mapRowToListing>[0]
          );
          setSelectedListingId(mapped.id);
          setSummaryModalListing(mapped);
          if (hasValidListingCoordinates(mapped)) {
            handleCenterOnListing(mapped);
          }
        }
      } finally {
        if (active) setPendingCivicDeepLinkId(null);
      }
    };
    void fetchCivicTarget();
    return () => {
      active = false;
    };
  }, [pendingCivicDeepLinkId, activeDirectoryListings, handleCenterOnListing]);

  // Pass V3-B: Hydrate ?focusListing=<id> deep-link from Homepage or shared links
  useEffect(() => {
    if (!pendingFocusListingId) return;
    const match = activeDirectoryListings.find(
      (l) => l.id === pendingFocusListingId
    );
    if (!match) return;
    setSelectedListingId(match.id);
    if (hasValidListingCoordinates(match)) {
      handleCenterOnListing(match);
    }
    setPendingFocusListingId(null);
  }, [pendingFocusListingId, activeDirectoryListings, handleCenterOnListing]);

  const handleClearSelection = useCallback(() => {
    selectedListingIdBeforeActionRef.current = null;
    setSelectedListingId(null);
    setSummaryModalListing(null);
  }, []);

  // Step 4D DEF-05: Handle target-aware "Locate on Map" requests from Workspaces, Saved, and Full Detail View
  useEffect(() => {
    if (!pendingMapFocusRequest) return;
    if (lastHandledFocusSeqRef.current === pendingMapFocusRequest.seq) {
      return;
    }
    lastHandledFocusSeqRef.current = pendingMapFocusRequest.seq;

    const target = activeDirectoryListings.find(
      (l) =>
        l &&
        l.id === pendingMapFocusRequest.listingId &&
        hasValidListingCoordinates(l)
    );
    if (!target) return;

    queueMicrotask(() => {
      if (isFullscreenMap) {
        setIsFullscreenMap(false);
        onFullscreenMapChange?.(false);
      }
      setDiscoveryMode('map');
      setSummaryModalListing(null);
      setActiveClusterSummary(null);

      if (isSplitScreen && !isDesktopPanelOpen) {
        updateDesktopPanelOpen(true);
      } else if (!isSplitScreen) {
        setMobileSheetState('collapsed');
      }

      const nextZoom = Math.max(15, mapZoomLevel);
      const nextBounds = computeDefaultViewportBounds(
        target.coordinates,
        nextZoom
      );
      suppressNextCameraMoveRef.current = true;
      setMapCenter(target.coordinates);
      setMapZoomLevel(nextZoom);
      setLiveViewportBounds(nextBounds);
      setAppliedViewportBounds(nextBounds);
      appliedBoundsRef.current = nextBounds;
      setAppliedMapZoom(nextZoom);
      appliedZoomRef.current = nextZoom;
      setHasCameraMoved(false);
      setClusterExpansionTarget({
        center: target.coordinates,
        zoom: nextZoom,
        bounds: nextBounds,
        seq: Date.now(),
      });

      lastAutoScrolledListingIdRef.current = null;
      setSelectedListingId(target.id);
      recordListingInteraction(target.id, 'viewsCount');
    });
  }, [
    pendingMapFocusRequest,
    activeDirectoryListings,
    isFullscreenMap,
    onFullscreenMapChange,
    isSplitScreen,
    isDesktopPanelOpen,
    updateDesktopPanelOpen,
    mapZoomLevel,
    recordListingInteraction,
  ]);

  // Cluster Click Handler: On desktop zooms in immediately; on mobile shows cluster summary with "Zoom into cluster" button
  const handleClusterActivate = useCallback(
    (
      cluster: { id: string; center: LatLngPoint; items: Listing[] },
      forceZoom = false
    ) => {
      const isMobileViewport =
        typeof window !== 'undefined' && window.innerWidth < 1024;
      if (isMobileViewport && !forceZoom) {
        setSelectedListingId(null);
        setActiveClusterSummary(cluster);
        return;
      }
      const expansion = computeClusterExpansionCamera(
        cluster.items,
        mapZoomLevel
      );
      setMapCenter(expansion.center);
      setMapZoomLevel(expansion.zoom);
      setLiveViewportBounds(expansion.bounds);
      setAppliedViewportBounds(expansion.bounds);
      appliedBoundsRef.current = expansion.bounds;
      setAppliedMapZoom(expansion.zoom);
      appliedZoomRef.current = expansion.zoom;
      setHasCameraMoved(false);
      setClusterExpansionTarget({
        ...expansion,
        seq: Date.now(),
      });
      setActiveClusterSummary(null);
    },
    [mapZoomLevel]
  );

  // Map Click LatLng Handler for Drawing Tools (Part D) & Pick N Drop Pin A/B (Phase 60-B)
  const handleMapClickLatLng = useCallback(
    (pt: LatLngPoint) => {
      if (isPickNDropOpen && pndPinTarget) {
        const coords = {
          lat: Number(pt.lat.toFixed(6)),
          lng: Number(pt.lng.toFixed(6)),
        };
        if (pndPinTarget === 'pickup') {
          handleMovePickup(coords);
          if (isSplitScreen) {
            const nextTarget = pndDropoff ? null : 'dropoff';
            setPndPinTarget(nextTarget);
            setPndPickerStep(nextTarget ?? 'ready');
          } else {
            setPndPinTarget(null);
            setPndPickerStep(pndDropoff ? 'ready' : 'dropoff');
            setMobileSheetState('expanded');
          }
        } else {
          handleMoveDropoff(coords);
          setPndPinTarget(null);
          setPndPickerStep(pndPickup ? 'ready' : 'pickup');
          if (!isSplitScreen) {
            setMobileSheetState('expanded');
          }
        }
        return;
      }

      if (activeDrawTool === 'none') return;

      if (activeDrawTool === 'point') {
        const shapeId = `shape-pt-${Date.now()}`;
        const newShape: DrawnShape = {
          id: shapeId,
          type: 'point',
          label: `Pin #${drawnShapes.filter((s) => s.type === 'point').length + 1}`,
          description: 'Custom field pin in Churachandpur',
          categoryNote: 'Survey Pin',
          visible: true,
          coordinates: [pt],
          center: pt,
          createdAt: new Date().toISOString(),
        };
        setDrawnShapes((prev) => [newShape, ...prev]);
        setSelectedShapeId(shapeId);
        setActiveDrawTool('none');
      } else if (activeDrawTool === 'circle') {
        const shapeId = `shape-cir-${Date.now()}`;
        const metrics = calculateCircleMetrics(circleRadiusDraft);
        const newShape: DrawnShape = {
          id: shapeId,
          type: 'circle',
          label: `Radius (${circleRadiusDraft}m)`,
          visible: true,
          coordinates: [pt],
          center: pt,
          radiusMeters: metrics.radiusMeters,
          diameterMeters: metrics.diameterMeters,
          circumferenceMeters: metrics.circumferenceMeters,
          areaSqm: metrics.areaSqm,
          perimeterMeters: metrics.perimeterMeters,
          createdAt: new Date().toISOString(),
        };
        setDrawnShapes((prev) => [newShape, ...prev]);
        setSelectedShapeId(shapeId);
        setActiveSpatialFilterShapeId(shapeId);
        setActiveDrawTool('none');
      } else if (activeDrawTool === 'rectangle') {
        if (inProgressPoints.length === 0) {
          setInProgressPoints([pt]);
        } else {
          const p1 = inProgressPoints[0];
          const p2 = pt;
          const rectCoords: LatLngPoint[] = [
            { lat: p1.lat, lng: p1.lng },
            { lat: p1.lat, lng: p2.lng },
            { lat: p2.lat, lng: p2.lng },
            { lat: p2.lat, lng: p1.lng },
          ];
          const metrics = calculatePolygonMetrics(rectCoords);
          const shapeId = `shape-rect-${Date.now()}`;
          const newShape: DrawnShape = {
            id: shapeId,
            type: 'rectangle',
            label: `Rectangle #${drawnShapes.filter((s) => s.type === 'rectangle').length + 1}`,
            visible: true,
            coordinates: rectCoords,
            areaSqm: metrics.areaSqm,
            perimeterMeters: metrics.perimeterMeters,
            createdAt: new Date().toISOString(),
          };
          setDrawnShapes((prev) => [newShape, ...prev]);
          setSelectedShapeId(shapeId);
          setActiveSpatialFilterShapeId(shapeId);
          setInProgressPoints([]);
          setActiveDrawTool('none');
        }
      } else if (activeDrawTool === 'line' || activeDrawTool === 'polygon') {
        setInProgressPoints((prev) => [...prev, pt]);
      }
    },
    [
      isPickNDropOpen,
      isSplitScreen,
      pndPinTarget,
      pndPickup,
      pndDropoff,
      handleMovePickup,
      handleMoveDropoff,
      setMobileSheetState,
      activeDrawTool,
      setActiveDrawTool,
      circleRadiusDraft,
      inProgressPoints,
      drawnShapes,
      setDrawnShapes,
    ]
  );

  const finishMultiPointDrawing = () => {
    if (activeDrawTool === 'line' && inProgressPoints.length >= 2) {
      const segs = calculateLineSegmentsMeters(inProgressPoints);
      const shapeId = `shape-line-${Date.now()}`;
      const newShape: DrawnShape = {
        id: shapeId,
        type: 'line',
        label: `Line #${drawnShapes.filter((s) => s.type === 'line').length + 1}`,
        visible: true,
        coordinates: inProgressPoints,
        distanceMeters: segs.totalMeters,
        segmentDistancesMeters: segs.segments,
        createdAt: new Date().toISOString(),
      };
      setDrawnShapes((prev) => [newShape, ...prev]);
      setSelectedShapeId(shapeId);
    } else if (activeDrawTool === 'polygon' && inProgressPoints.length >= 3) {
      const metrics = calculatePolygonMetrics(inProgressPoints);
      const shapeId = `shape-poly-${Date.now()}`;
      const newShape: DrawnShape = {
        id: shapeId,
        type: 'polygon',
        label: `Polygon #${drawnShapes.filter((s) => s.type === 'polygon').length + 1}`,
        visible: true,
        coordinates: inProgressPoints,
        areaSqm: metrics.areaSqm,
        perimeterMeters: metrics.perimeterMeters,
        createdAt: new Date().toISOString(),
      };
      setDrawnShapes((prev) => [newShape, ...prev]);
      setSelectedShapeId(shapeId);
      setActiveSpatialFilterShapeId(shapeId);
    }
    setInProgressPoints([]);
    setActiveDrawTool('none');
  };

  const handleUpdateShape = useCallback(
    (updated: DrawnShape) => {
      setDrawnShapes((prev) =>
        prev.map((s) => (s.id === updated.id ? updated : s))
      );
    },
    [setDrawnShapes]
  );

  const handleDeleteShape = useCallback(
    (shapeId: string) => {
      setDrawnShapes((prev) => prev.filter((s) => s.id !== shapeId));
      if (selectedShapeId === shapeId) setSelectedShapeId(null);
      if (activeSpatialFilterShapeId === shapeId)
        setActiveSpatialFilterShapeId(null);
    },
    [selectedShapeId, activeSpatialFilterShapeId, setDrawnShapes]
  );

  // Role-aware permission check for "Create Listing Here"
  const geometryCreationPermission = useMemo(
    () => canUserCreateListingFromGeometry(currentUser, staffDelegations),
    [currentUser, staffDelegations]
  );

  const handleCreateListingFromShape = useCallback(
    (
      shape: DrawnShape,
      category: ListingCategory,
      propertyType: PropertyType,
      commercialHasPlot: boolean
    ) => {
      if (!geometryCreationPermission.allowed || !onInitiateListingFromGeometry) {
        return;
      }

      const res = applyDrawnGeometryToListingDraft({
        shape,
        category,
        propertyType,
        commercialHasPlot,
        user: currentUser,
        staffDelegations,
        defaultLocality:
          selectedLocality !== 'all'
            ? selectedLocality
            : activeHubName || 'Churachandpur',
      });

      if (!res.ok || !res.draft) return;

      const withImages: Listing = {
        ...res.draft,
        coverImage: generateCoverImageDataUri(
          res.draft.title || 'Draft Listing from Geometry',
          category,
          res.draft.locality,
          1
        ),
        galleryImages: [
          generateCoverImageDataUri(
            `${res.draft.title || 'Draft Listing'} — Exterior`,
            category,
            res.draft.locality,
            2
          ),
        ],
      };

      onInitiateListingFromGeometry(withImages);
    },
    [
      geometryCreationPermission.allowed,
      onInitiateListingFromGeometry,
      currentUser,
      staffDelegations,
      selectedLocality,
      activeHubName,
    ]
  );

  // F4: civic has no "zoom out" fix when the hub has zero civic records
  const exploreEmptyStateTitle =
    selectedVertical === 'public_civic'
      ? 'Public services for this hub are being added.'
      : 'No listings found in this area. Try zooming out or clearing your filters.';

  const resetAllFilters = () => {
    setSearchQuery('');
    setSelectedCategory('all');
    setSelectedSubcategoryId(null);
    setSelectedPrintCapability('all');
    setSelectedPropertyType('all');
    setSelectedLocality('all');
    setMinRating(0);
    setVerifiedOnly(false);
    setPriceRangeFilter('all');
    setAvailableOnly(false);
    setHas360Only(false);
    setHasCatalogueOnly(false);
    setActiveSpatialFilterShapeId(null);
    setSelectedListingId(null);
    setSummaryModalListing(null);
    setActiveClusterSummary(null);
    // F2/F3: deep-link filters also reset (state + URL)
    setOpenNowOnly(false);
    setMyAreaOnly(false);
    setPickNDropReadyOnly(false);
    setFollowingOnly(false);
    setSelectedVertical('all');
    setActiveVerticalAttributes([]);
    setCorridorDestFilter('all');
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      ['openNow', 'open_now', 'attr', 'vertical'].forEach((k) =>
        url.searchParams.delete(k)
      );
      window.history.replaceState({}, '', url.toString());
    }
  };

  const clearOpenNowOnly = useCallback(() => {
    setOpenNowOnly(false);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('openNow');
      url.searchParams.delete('open_now');
      window.history.replaceState({}, '', url.toString());
    }
  }, []);

  // Count of active non-default filters
  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (selectedCategory !== 'all') count++;
    if (selectedSubcategoryId) count++;
    if (selectedPrintCapability !== 'all') count++;
    if (selectedPropertyType !== 'all') count++;
    if (selectedLocality !== 'all') count++;
    if (minRating > 0) count++;
    if (verifiedOnly) count++;
    if (priceRangeFilter !== 'all') count++;
    if (availableOnly) count++;
    if (has360Only) count++;
    if (hasCatalogueOnly) count++;
    if (activeSpatialFilterShapeId) count++;
    if (openNowOnly) count++;
    if (myAreaOnly) count++;
    if (pickNDropReadyOnly) count++;
    if (followingOnly) count++;
    return count;
  }, [
    openNowOnly,
    myAreaOnly,
    pickNDropReadyOnly,
    followingOnly,
    selectedCategory,
    selectedSubcategoryId,
    selectedPrintCapability,
    selectedPropertyType,
    selectedLocality,
    minRating,
    verifiedOnly,
    priceRangeFilter,
    availableOnly,
    has360Only,
    hasCatalogueOnly,
    activeSpatialFilterShapeId,
  ]);

  const handleCopyCloudJson = (variant: MapAppearanceVariant) => {
    const spec =
      variant === 'dark'
        ? PRINTSWIFT_MIDNIGHT_DISCOVERY_STYLE
        : PRINTSWIFT_NEUTRAL_DISCOVERY_STYLE;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(JSON.stringify(spec, null, 2));
      setCopiedStyleVariant(variant);
      setTimeout(() => setCopiedStyleVariant(null), 2000);
    }
  };

  // Mobile Bottom Sheet Drag Gesture Handlers
  const handleSheetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    sheetDragStartYRef.current = e.clientY;
  };

  const handleSheetPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (sheetDragStartYRef.current === null) return;
    const dy = e.clientY - sheetDragStartYRef.current;
    sheetDragStartYRef.current = null;
    if (Math.abs(dy) < 18) {
      // Tap on handle cycles state
      setMobileSheetState((prev) =>
        prev === 'collapsed'
          ? 'partial'
          : prev === 'partial'
            ? 'expanded'
            : 'collapsed'
      );
      return;
    }
    if (dy < -30) {
      // Swiped up
      setMobileSheetState((prev) =>
        prev === 'collapsed' ? 'partial' : 'expanded'
      );
    } else if (dy > 30) {
      // Swiped down
      setMobileSheetState((prev) =>
        prev === 'expanded' ? 'partial' : 'collapsed'
      );
    }
  };

  // Fullscreen Pick N Drop / Action HUD owns the bottom of the map while active
  const isPndHudVisible =
    isActiveView &&
    isFullscreenMap &&
    ((isPickNDropOpen && !isPndPickerMode) || isActionOpen);

  const hasFullscreenBottomListBar =
    isActiveView &&
    isFullscreenMap &&
    panelMode === 'listings' &&
    mobileSheetState === 'collapsed' &&
    !isSplitScreen;

  const isFullscreenListSheetOpen =
    isActiveView &&
    isFullscreenMap &&
    panelMode === 'listings' &&
    mobileSheetState !== 'collapsed' &&
    (!isSplitScreen || mobileSheetState === 'expanded');

  const isUnifiedSheetExpanded =
    mobileSheetState === 'expanded' && (!isSplitScreen || isFullscreenMap);

  const selectedOverlayLayout = useMemo(
    () =>
      resolveSelectedListingOverlayLayout({
        hasSelectedListing:
          Boolean(selectedListing) &&
          !isPickNDropOpen &&
          !isActionOpen &&
          !isUnifiedSheetExpanded,
        isFullscreenMap,
        isDesktopViewport,
        isSplitScreen,
        isMobileLandscape,
        isDesktopPanelOpen,
        mobileSheetState,
        mapToolbarPosition,
        drawToolboxPosition,
        isDrawToolboxOpen,
        isPndHudVisible,
        hasFullscreenBottomListBar,
        isFullscreenListSheetOpen,
      }),
    [
      selectedListing,
      isPickNDropOpen,
      isActionOpen,
      isUnifiedSheetExpanded,
      isFullscreenMap,
      isDesktopViewport,
      isSplitScreen,
      isMobileLandscape,
      isDesktopPanelOpen,
      mobileSheetState,
      mapToolbarPosition,
      drawToolboxPosition,
      isDrawToolboxOpen,
      isPndHudVisible,
      hasFullscreenBottomListBar,
      isFullscreenListSheetOpen,
    ]
  );

  const mobileToolbarBottomOffsetClass =
    selectedOverlayLayout.toolbarBottomOffsetClass;

  // Auto-scroll selected listing card into view ONLY when selectedListingId actually changes
  useEffect(() => {
    if (!selectedListingId) {
      lastAutoScrolledListingIdRef.current = null;
      return;
    }
    if (lastAutoScrolledListingIdRef.current === selectedListingId) {
      return;
    }
    lastAutoScrolledListingIdRef.current = selectedListingId;

    const rafId = requestAnimationFrame(() => {
      if (
        (selectedOverlayLayout.shouldHighlightInSidebar ||
          selectedOverlayLayout.shouldHighlightInMobileSheet) &&
        unifiedSheetScrollRef.current
      ) {
        const cardEl = unifiedSheetScrollRef.current.querySelector<HTMLElement>(
          `[data-testid="listing-card-${selectedListingId}"]`
        );
        if (cardEl) {
          cardEl.scrollIntoView({ block: 'nearest' });
          unifiedSheetScrollTopRef.current =
            unifiedSheetScrollRef.current.scrollTop;
        }
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [
    selectedListingId,
    selectedOverlayLayout.shouldHighlightInSidebar,
    selectedOverlayLayout.shouldHighlightInMobileSheet,
  ]);

  // Render Reusable Listing Card for Split Sidebar, Portrait Bottom Sheet, and List Mode
  // Pass 1: shared PnD start (per-card pill, Shop card "Pick N Drop" pill, startAction({kind:'pnd'}))
  const handleStartPickNDropFromListing = (item: Listing) => {
    const cleanTitle = splitSamplePrefix(item.title).title || item.title;
    // v27a: fresh start — clear the previous B, route, fare, parcel prefill & tier
    updatePndDropoff(null);
    setPndRouteMetrics(null);
    setPndRouteError(null);
    setPndIsRouting(false);
    setPndActiveFareInr(null);
    setPndInitialNotes('');
    setPndVehicleSlug(null);
    setPndTripType('one_way');
    updatePndPickup({
      lat: item.coordinates.lat,
      lng: item.coordinates.lng,
      label: `${cleanTitle}${item.locality ? ` (${item.locality})` : ''}`,
    });
    patchPickNDropDraft({
      pickup: {
        lat: item.coordinates.lat,
        lng: item.coordinates.lng,
        label: `${cleanTitle}${item.locality ? ` (${item.locality})` : ''}`,
        listingId: item.id,
      },
      dropoff: null,
    });
    setPndAttachedItem(null);
    setActiveActionTarget(null);
    setBookingLiveSummary(null);
    bookingLiveSummaryRef.current = null;
    setPanelMode('pick_n_drop');
    setIsFullscreenMap(false);
    // v26a/v27a: Point A locked to this listing → Point B stays empty and focused
    setIsPndPickerMode(true);
    setPndPickerStep('dropoff');
    setPndPinTarget('dropoff');
    if (isSplitScreen) {
      updateDesktopPanelOpen(true);
    } else {
      setMobileSheetState('collapsed');
    }
    handleCenterOnListing(item);
  };
  useEffect(() => {
    startPndFromListingRef.current = handleStartPickNDropFromListing;
  });

  const renderListingResultCard = (
    item: Listing,
    isCompactGrid = false,
    context: 'desktop-sidebar' | 'mobile-sheet' | 'list-grid' = 'list-grid'
  ) => {
    const isSaved = savedListingIds.includes(item.id);
    const isHovered = hoveredListingId === item.id;
    const isSelected = selectedListingId === item.id;

    if (isVehicleFleetListing(item)) {
      const extItem = item as ExploreDirectoryListing;
      const veh = extItem.vehicleData;
      const cleanTitle = splitSamplePrefix(item.title).title || item.title;
      const rawThumb = veh?.thumbnail_url || item.coverImage || undefined;
      const safeThumb = rawThumb
        ? resolveRemoteMediaUrl(rawThumb) || undefined
        : undefined;
      const rateLabel = veh ? formatVehicleRateShort(veh) : 'View rates';
      const standLabel = veh?.stand_locality || item.locality || activeHubName;
      const isStandCluster = item.id.startsWith('stand:');
      const categoryBadgeLabel = isStandCluster
        ? 'Shared Stand'
        : veh
          ? veh.resolvedCategoryLabel ||
            humanizeExploreVehicleCategory(veh, vehicleCategoryNameById)
          : 'Fleet Vehicle';
      const isVehVerified = Boolean(
        veh?.is_verified ?? item.verificationStatus === 'verified_demo'
      );
      const seatCount =
        !isStandCluster &&
        typeof veh?.total_seats === 'number' &&
        veh.total_seats > 0
          ? veh.total_seats
          : null;
      const detailHref =
        extItem.detailHref || `/vehicles/${encodeURIComponent(item.id)}`;

      return (
        <div
          key={item.id}
          data-testid={`vehicle-directory-card-${item.id}`}
          onMouseEnter={() => setHoveredListingId(item.id)}
          onMouseLeave={() => setHoveredListingId(null)}
          onClick={() => handleSelectListing(item.id)}
          className={`group rounded-2xl border bg-[var(--ps-surface)] p-3 transition-all cursor-pointer ${
            isSelected
              ? 'border-[var(--ps-accent)] ring-2 ring-[var(--ps-accent)]/25 shadow-md'
              : isHovered
                ? 'border-[var(--ps-accent)]/60 shadow-sm'
                : 'border-[var(--ps-border)] hover:border-[var(--ps-accent)]/40'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] flex items-center justify-center">
              {safeThumb ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={safeThumb}
                  alt={cleanTitle}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <Bus
                  className="h-6 w-6 text-[var(--ps-accent)]"
                  aria-hidden="true"
                />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)] whitespace-nowrap">
                  <Bus
                    className="h-2.5 w-2.5 text-[var(--ps-accent)] shrink-0"
                    aria-hidden="true"
                  />
                  <span>{categoryBadgeLabel}</span>
                </span>
                {isVehVerified && (
                  <span className="inline-flex items-center gap-0.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-accent)] whitespace-nowrap">
                    <ShieldCheck className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                    <span>Verified</span>
                  </span>
                )}
              </div>
              <h3 className="text-sm font-bold text-[var(--ps-text)] truncate">
                {cleanTitle}
              </h3>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ps-text-muted)]">
                <span className="inline-flex items-center gap-1 truncate max-w-full">
                  <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {veh?.liveCorridorLabel || standLabel}
                  </span>
                </span>
                {seatCount !== null && (
                  <span className="inline-flex items-center gap-1 shrink-0 tabular-nums">
                    <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{seatCount} seats</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="mt-2.5 pt-2.5 border-t border-[var(--ps-border)]/70 flex items-center justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs font-extrabold text-[var(--ps-text)] tabular-nums truncate">
                {rateLabel}
              </div>
              {veh?.nextDepartureLabel ? (
                <div className="inline-flex max-w-full items-center gap-1 text-[10px] font-semibold text-[var(--ps-accent)]">
                  <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">Next: {veh.nextDepartureLabel}</span>
                </div>
              ) : veh?.vehicle_reg_no ? (
                <div className="text-[10px] font-mono text-[var(--ps-text-muted)] truncate">
                  {veh.vehicle_reg_no}
                </div>
              ) : null}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {hasValidListingCoordinates(item) && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCenterOnListing(item);
                  }}
                  aria-label={`Locate ${cleanTitle} on map`}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 transition-colors cursor-pointer"
                >
                  <Crosshair className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              {item.id.startsWith('stand:') ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const cluster = standClustersByIdRef.current.get(item.id);
                    if (cluster) setActiveStandDrawer(cluster);
                  }}
                  data-testid={`vehicle-card-view-link-${item.id}`}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 transition-opacity whitespace-nowrap cursor-pointer"
                >
                  <span>View Vehicles</span>
                </button>
              ) : (
                <Link
                  href={detailHref}
                  onClick={(e) => e.stopPropagation()}
                  data-testid={`vehicle-card-view-link-${item.id}`}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 transition-opacity whitespace-nowrap"
                >
                  <span>View Vehicle</span>
                </Link>
              )}
            </div>
          </div>
        </div>
      );
    }
    const isInlineHighlighted =
      isSelected &&
      ((context === 'desktop-sidebar' &&
        selectedOverlayLayout.shouldHighlightInSidebar) ||
        (context === 'mobile-sheet' &&
          selectedOverlayLayout.shouldHighlightInMobileSheet));
    const showOutsideViewportBadge =
      searchScope === 'global' &&
      !isPointInViewport(item.coordinates, liveViewportBounds);

    const anchorForDist =
      selectedListing && selectedListing.id !== item.id
        ? selectedListing.coordinates
        : null;
    const rawMeters = anchorForDist
      ? calculateDistanceMeters(anchorForDist, item.coordinates)
      : !selectedListing
        ? calculateDistanceMeters(mapCenter, item.coordinates)
        : null;
    const distanceFromAnchorKm =
      typeof rawMeters === 'number' && Number.isFinite(rawMeters)
        ? rawMeters / 1000
        : null;
    const distanceAnchorLabel =
      distanceFromAnchorKm !== null
        ? distanceFromAnchorKm < 1
          ? `${Math.max(10, Math.round(distanceFromAnchorKm * 1000))} m ${anchorForDist ? 'from selected' : 'away'}`
          : `${distanceFromAnchorKm.toFixed(1)} km ${anchorForDist ? 'from selected' : 'away'}`
        : null;

    return (
      <MapCardRegistry
        key={item.id}
        item={item}
        isSaved={isSaved}
        isHovered={isHovered}
        isSelected={isSelected}
        isPinnedSelected={isSelected}
        distanceFromAnchorKm={distanceFromAnchorKm}
        distanceAnchorLabel={distanceAnchorLabel}
        isInlineHighlighted={isInlineHighlighted}
        isMobileLandscape={isMobileLandscape}
        isCompactGrid={isCompactGrid}
        context={context}
        areaUnit={areaUnit}
        showOutsideViewportBadge={showOutsideViewportBadge}
        activeRouteEstimate={
          activeRouteTarget?.id === item.id ? activeRouteEstimate : null
        }
        onMouseEnter={() => setHoveredListingId(item.id)}
        onMouseLeave={() => setHoveredListingId(null)}
        onSelect={() => handleSelectListing(item.id)}
        onCenterOnMap={() => handleCenterOnListing(item)}
        onToggleSave={() => toggleSavedListing(item.id)}
        onExpandDetails={() => setSummaryModalListing(item)}
        onOpenSummary={(target) => {
          setSelectedListingId(target.id);
          setSummaryModalListing(target);
          if (hasValidListingCoordinates(target)) {
            handleCenterOnListing(target);
          }
        }}
        onZoomToItem={() => handleZoomToItem(item)}
        onGetDirections={() => {
          recordListingInteraction(item.id, 'directionClicksCount');
          handleGetDirectionsToListing(item);
        }}
        onStartPickNDrop={() => handleStartPickNDropFromListing(item)}
        onBook={() => {
          const cleanTitle = splitSamplePrefix(item.title).title || item.title;
          if (hasValidListingCoordinates(item)) {
            handleCenterOnListing(item);
          }
          handleOpenExploreBooking({
            listingId: item.id,
            listingTitle: cleanTitle,
            listingVertical:
              item.listing_vertical ||
              resolveListingVertical(
                item,
                Boolean(printProfilesByListingId[item.id])
              ),
            initialMode: item.booking_mode || null,
          });
        }}
        onClearSelection={handleClearSelection}
        printProfile={printProfilesByListingId[item.id] ?? null}
      />
    );
  };

  const [unifiedHeaderSlot, setUnifiedHeaderSlot] =
    useState<HTMLElement | null>(null);
  const [internalHeaderVisible, setInternalHeaderVisible] =
    useState<boolean>(true);
  const isHeaderVisible =
    typeof externalIsHeaderHidden === 'boolean'
      ? !externalIsHeaderHidden
      : internalHeaderVisible;
  const isHidden = !isHeaderVisible;

  // Sync DraggablePickNDropHandle & FloatingMapToolbar with sticky header / layout transitions
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const dispatchSync = () => {
      window.dispatchEvent(
        new CustomEvent(FLOATING_DOCK_SYNC_EVENT, {
          detail: { sourceId: 'discovery-header-sync' },
        })
      );
    };
    const raf = window.requestAnimationFrame(dispatchSync);
    const midTimer = window.setTimeout(dispatchSync, 180);
    const settleTimer = window.setTimeout(dispatchSync, 360);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(midTimer);
      window.clearTimeout(settleTimer);
    };
  }, [
    isHeaderVisible,
    headerHeight,
    isFullscreenMap,
    isSplitScreen,
    isDesktopPanelOpen,
    mobileSheetState,
    isPickNDropOpen,
    isPndPickerMode,
  ]);
  const mapOverlayFrameRef = useRef<HTMLDivElement | null>(null);
  const feedScrollStateRef = useRef<
    WeakMap<HTMLElement, { lastY: number; anchorY: number; dir: 'up' | 'down' | null }>
  >(new WeakMap());
  const lastHeaderVisibilityToggleAtRef = useRef<number>(0);

  // Re-acquire the header portal slot whenever fullscreen exits or /explore becomes active,
  // because AppShell unmounts & remounts <Header /> around fullscreen transitions.
  useEffect(() => {
    if (typeof document === 'undefined' || !isActiveView || isFullscreenMap) {
      return;
    }
    const resolveSlot = () => {
      const el = document.getElementById('unified-header-discovery-slot');
      setUnifiedHeaderSlot((prev) => (prev === el ? prev : el));
    };
    resolveSlot();
    const rafId = window.requestAnimationFrame(resolveSlot);
    const t1 = window.setTimeout(resolveSlot, 80);
    const t2 = window.setTimeout(resolveSlot, 220);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [isActiveView, isFullscreenMap]);

  const handleSetHeaderVisible = useCallback(
    (visible: boolean, force = false) => {
      const now = Date.now();
      if (!force && now - lastHeaderVisibilityToggleAtRef.current < 350) {
        return;
      }
      lastHeaderVisibilityToggleAtRef.current = now;
      setInternalHeaderVisible(visible);
      onListScrollDirectionChange?.(visible ? 'up' : 'down');
    },
    [onListScrollDirectionChange]
  );

  useEffect(() => {
    handleSetHeaderVisibleRef.current = handleSetHeaderVisible;
  }, [handleSetHeaderVisible]);

  // Calm, 3x less sensitive scroll evaluator for #explore-scroll-container:
  // Ignore deltas < 18px & elastic overscroll; never hide below scrollTop 120;
  // require 288px cumulative downward scroll to hide, 168px upward scroll to reveal,
  // with directional accumulator reset on direction reversal and 350ms cooldown.
  const handleExploreFeedScroll = useCallback(
    (el: HTMLElement) => {
      if (el.clientHeight <= 0) return;
      if (el.scrollHeight <= el.clientHeight + 240) return;
      const currentScrollY = el.scrollTop;
      const maxScrollY = Math.max(0, el.scrollHeight - el.clientHeight);
      if (currentScrollY < 0 || (maxScrollY > 0 && currentScrollY > maxScrollY)) {
        return;
      }

      const state = feedScrollStateRef.current.get(el) || {
        lastY: currentScrollY,
        anchorY: currentScrollY,
        dir: null,
      };

      const stepDelta = currentScrollY - state.lastY;
      if (Math.abs(stepDelta) < 18 && currentScrollY >= 120) {
        return;
      }

      const now = Date.now();
      const canToggle = now - lastHeaderVisibilityToggleAtRef.current >= 350;

      if (currentScrollY < 120) {
        state.lastY = currentScrollY;
        state.anchorY = currentScrollY;
        state.dir = 'up';
        feedScrollStateRef.current.set(el, state);
        if (!isHeaderVisible && canToggle) {
          handleSetHeaderVisible(true);
        }
        return;
      }

      if (currentScrollY < state.lastY) {
        if (state.dir !== 'up') {
          state.dir = 'up';
          state.anchorY = state.lastY;
        }
        if (state.anchorY - currentScrollY >= 168 && canToggle) {
          handleSetHeaderVisible(true);
          state.anchorY = currentScrollY;
        }
      } else if (currentScrollY > state.lastY) {
        if (state.dir !== 'down') {
          state.dir = 'down';
          state.anchorY = state.lastY;
        }
        const deltaY = currentScrollY - state.anchorY;
        if (
          currentScrollY >= 120 &&
          deltaY >= 288 &&
          !isSearchFocused &&
          canToggle
        ) {
          handleSetHeaderVisible(false);
          state.anchorY = currentScrollY;
        }
      }

      state.lastY = currentScrollY;
      feedScrollStateRef.current.set(el, state);
    },
    [handleSetHeaderVisible, isHeaderVisible, isSearchFocused]
  );

  const discoveryControlsInner = (
    <div
      data-testid="external-discovery-controls"
      data-tour="explore-categories"
      data-collapsed={isDiscoveryCollapsed ? 'true' : 'false'}
      data-header-visible={isHeaderVisible ? 'true' : 'false'}
      data-mobile-hidden={!isHeaderVisible ? 'true' : 'false'}
      className={`bg-[var(--ps-surface)]/95 backdrop-blur-md ${
        isMobileLandscape
          ? 'px-2 py-0.5'
          : 'px-3 sm:px-4 py-1.5 sm:py-2'
      } shrink-0 z-30`}
    >
      <div
        ref={sortContainerRef}
        className="max-w-[1600px] mx-auto space-y-1 lg:space-y-0"
      >
            {/* ===============================================================
                ROW 1 (PERSISTENT AT ALL TIMES):
                Location/Cluster Selector + Main Search Bar (with inner Scope Toggle)
                + Desktop Merged Active Filters (Map/List, Filters, Relevance)
                + Desktop Inline Scrollable Categories + Expand Chevron (lg+)
                + Mobile/Tablet Row 2 Collapse Chevron (<lg)
               =============================================================== */}
            {/* Task 3: Desktop Consolidated Explore Bar: Locality + Search (Left), Root Categories (Center), Views/Sort/Filters (Right) */}
            <div
              data-testid="discovery-controls-bar"
              className="relative flex flex-nowrap lg:flex-row lg:items-center items-center justify-between gap-1.5 sm:gap-2 min-w-0 h-10 lg:h-12 py-1 lg:py-1.5"
            >
              {/* Left (shrink-0): Location Selector + Compact Search Bar (w-56 xl:w-64) */}
              <div className="flex flex-1 lg:flex-none items-center gap-1.5 sm:gap-2 min-w-0 transition-all duration-200">
                {/* Location / Cluster Selector (LocalityTreeSelect) */}
                <div
                  ref={localityContainerRef}
                  className={`relative shrink-0 transition-all duration-200 ${
                    isSearchFocused ? 'hidden sm:block' : 'block'
                  }`}
                >
                  <LocalityTreeSelect
                    value={selectedLocality}
                    onChange={(nextLoc) => handleSelectLocalityWithCamera(nextLoc)}
                    localities={activeHubLocalityNodes}
                    hubId={activeHubId}
                    hubName={activeHubName}
                    includeAllOption={true}
                    allOptionLabel={`All ${activeHubName}`}
                    allOptionValue="all"
                    valueFormat="display_name"
                    allowSuggestLocality={true}
                    compact={true}
                    testId="header-locality-selector"
                    className="max-w-[130px] sm:max-w-[180px] lg:max-w-[140px] xl:max-w-[160px]"
                  />
                </div>

                {/* Main Search Bar DIV */}
                <div
                  ref={searchContainerRef}
                  data-testid="main-search-bar-container"
                  data-search-focused={isSearchFocused ? 'true' : 'false'}
                  className={`relative flex-1 lg:flex-none lg:w-56 xl:w-64 min-w-0 flex items-center transition-all duration-200 ${
                    isMobileLandscape ? 'h-8' : 'h-8 sm:h-9'
                  } rounded-lg bg-[var(--ps-bg)] border ${
                    isSearchFocused
                      ? 'border-[var(--ps-accent)] ring-2 ring-[var(--ps-ring)] shadow-sm'
                      : 'border-[var(--ps-border)]'
                  } focus-within:ring-2 focus-within:ring-[var(--ps-ring)] focus-within:border-[var(--ps-accent)] pr-0`}
                >
                  <Search className="w-3.5 h-3.5 text-[var(--ps-text-muted)] ml-2.5 shrink-0 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onFocus={() => setIsSearchFocused(true)}
                    onBlur={() => {
                      setTimeout(() => {
                        if (
                          searchContainerRef.current &&
                          !searchContainerRef.current.contains(
                            document.activeElement
                          )
                        ) {
                          setIsSearchFocused(false);
                        }
                      }, 120);
                    }}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setIsSearchFocused(false);
                        e.currentTarget.blur();
                      } else if (e.key === 'Enter') {
                        const trimmed = searchQuery.trim();
                        if (trimmed) {
                          setRecentSearches((prev) => [
                            trimmed,
                            ...prev
                              .filter(
                                (item) =>
                                  item.toLowerCase() !== trimmed.toLowerCase()
                              )
                              .slice(0, 4),
                          ]);
                        }
                        setIsSearchFocused(false);
                        e.currentTarget.blur();
                      }
                    }}
                    placeholder={
                      searchPlaceholders.length > 0
                        ? searchPlaceholders[
                            placeholderIndex % searchPlaceholders.length
                          ]
                        : 'Search places, plots...'
                    }
                    aria-label="Search Churachandpur listings, keywords, categories, or localities"
                    data-testid="explore-search-input"
                    className="min-w-0 flex-1 w-full h-full bg-transparent px-2 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none transition-all duration-200"
                  />

                  {searchQuery && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search query"
                      data-testid="explore-search-clear"
                      className="h-6 w-6 flex items-center justify-center mr-1 rounded-md text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {/* Embedded Trailing Segmented Scope Toggle Inside Main Search Bar DIV on Desktop (lg+) */}
                  <div
                    role="group"
                    aria-label="Search scope selector"
                    data-testid="search-scope-selector"
                    data-active-scope={searchScope}
                    className="hidden lg:inline-flex items-center p-0.5 mr-1 rounded-md border border-[var(--ps-border)]/80 shrink-0 transition-all duration-200"
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleSwitchSearchScope('map_area')}
                      aria-pressed={searchScope === 'map_area'}
                      data-testid="search-scope-map-area-btn"
                      title="Filter results to Visible Map Area"
                      className={`h-6 px-1.5 text-[10px] leading-tight flex-shrink-0 flex items-center justify-center rounded gap-1 font-semibold transition-all duration-200 whitespace-nowrap cursor-pointer ${
                        searchScope === 'map_area'
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span>Map</span>
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleSwitchSearchScope('global')}
                      aria-pressed={searchScope === 'global'}
                      data-testid="search-scope-global-btn"
                      title="Search across Entire Directory"
                      className={`h-6 px-1.5 text-[10px] leading-tight flex-shrink-0 flex items-center justify-center rounded gap-1 font-semibold transition-all duration-200 whitespace-nowrap cursor-pointer ${
                        searchScope === 'global'
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      <Globe className="w-3 h-3 shrink-0" />
                      <span>All</span>
                    </button>
                  </div>

                  {/* Quick & Recent Searches Dropdown Overlay (Phase 26) */}
                  {isSearchFocused && (
                    <div
                      data-testid="search-suggestions-popover"
                      onMouseDown={(e) => e.preventDefault()}
                      className="absolute left-0 right-0 top-full mt-1.5 max-h-64 overflow-y-auto rounded-2xl bg-[var(--ps-surface)] border border-[var(--ps-border)] shadow-xl p-2.5 z-50 space-y-2.5 text-xs"
                    >
                      {searchSuggestions.length > 0 ? (
                        <div className="space-y-1">
                          <div className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                            Matching Listings
                          </div>
                          {searchSuggestions.map((sug) => (
                            <button
                              key={sug.id}
                              type="button"
                              onClick={() => {
                                setSearchQuery(sug.title);
                                if (
                                  searchScope === 'map_area' &&
                                  !isPointInViewport(
                                    sug.coordinates,
                                    appliedViewportBounds
                                  )
                                ) {
                                  setSearchScope('global');
                                }
                                handleSelectListing(sug.id);
                                setIsSearchFocused(false);
                              }}
                              className="w-full rounded-xl hover:bg-[var(--ps-surface-alt)] text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                            >
                              <div className="min-w-0">
                                <div className="font-semibold text-[var(--ps-text)] truncate">
                                  {sug.title}
                                </div>
                                <div className="text-[10px] text-[var(--ps-text-muted)] truncate">
                                  {CATEGORY_LABELS[sug.category] ||
                                    String(sug.category || 'Listing')}{' '}
                                  · {sug.locality}
                                </div>
                              </div>
                              <span className="text-[10px] font-bold text-amber-500 shrink-0 tabular-nums">
                                ★ {sug.rating}
                              </span>
                            </button>
                          ))}
                        </div>
                      ) : null}

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between px-2 py-0.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                            Trending &amp; Recent Searches
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 px-1">
                          {Array.from(
                            new Set([
                              ...appConfigOperations.trending_suggestions,
                              ...recentSearches,
                            ])
                          )
                            .slice(0, 8)
                            .map((term) => (
                              <button
                                key={term}
                                type="button"
                                onClick={() => {
                                  setSearchQuery(term);
                                  setIsSearchFocused(false);
                                }}
                                className="px-2 py-1 rounded-lg bg-[var(--ps-bg)] border border-[var(--ps-border)] text-[11px] font-medium text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] hover:border-[var(--ps-accent)]/50 transition-colors cursor-pointer"
                              >
                                {term}
                              </button>
                            ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Center (Desktop lg+ ONLY): ONLY Root Category tabs horizontally scrollable */}
              <div
                role="tablist"
                aria-label="Discovery categories"
                data-testid="desktop-inline-categories-row"
                className="hidden lg:flex flex-1 min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedCategory === 'all' && !isVehicleFleetVertical}
                  data-testid="desktop-category-chip-all"
                  onClick={() => handleSelectDiscoveryCategory('all')}
                  className={`h-7 px-2.5 text-[11px] font-medium flex items-center justify-center rounded-full leading-tight flex-shrink-0 gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                    selectedCategory === 'all' && !isVehicleFleetVertical
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs font-semibold'
                      : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  <span>All</span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-[10px] font-bold tabular-nums ${
                      selectedCategory === 'all' && !isVehicleFleetVertical
                        ? 'bg-[var(--ps-accent-fg)]/15 text-[var(--ps-accent-fg)]'
                        : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                    }`}
                  >
                    ({publishedListings.length})
                  </span>
                </button>

                {isCategoriesLoading ? (
                  <div
                    data-testid="desktop-category-chips-loading"
                    className="h-7 px-2.5 text-[11px] font-medium flex items-center justify-center rounded-full leading-tight flex-shrink-0 gap-1.5 bg-[var(--ps-bg)] border border-[var(--ps-border)]/80 text-[var(--ps-text-muted)]"
                  >
                    <Loader2 className="w-3 h-3 animate-spin text-[var(--ps-accent)]" />
                    <span>Loading...</span>
                  </div>
                ) : (
                  <>
                    {desktopSortedCategories.map(({ cat, catKey, catLabel, count }) => {
                      const isActive =
                        selectedCategory === catKey || selectedCategory === cat.id;
                      return (
                        <button
                          key={cat.id || catKey}
                          type="button"
                          role="tab"
                          aria-selected={isActive}
                          data-testid={`desktop-category-chip-${catKey}`}
                          data-category-count={count}
                          onClick={() => handleSelectDiscoveryCategory(catKey)}
                          className={`h-7 px-2.5 text-[11px] font-medium flex items-center justify-center rounded-full leading-tight flex-shrink-0 gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                            isActive
                              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs font-semibold'
                              : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                          }`}
                        >
                          <CategoryPillIcon category={catKey} className="w-3 h-3" />
                          <span>{catLabel}</span>
                          <span
                            className={`px-1.5 py-0.2 rounded text-[10px] font-bold tabular-nums ${
                              isActive
                                ? 'bg-[var(--ps-accent-fg)]/15 text-[var(--ps-accent-fg)]'
                                : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            ({count})
                          </span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selectedCategory === 'vehicles'}
                      data-testid="desktop-category-chip-vehicles"
                      data-category-count={filteredVehicleListings.length}
                      onClick={() => handleSelectDiscoveryCategory('vehicles')}
                      className={`h-7 px-2.5 text-[11px] font-medium flex items-center justify-center rounded-full leading-tight flex-shrink-0 gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                        selectedCategory === 'vehicles'
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs font-semibold'
                          : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                      }`}
                    >
                      <Car className="w-3 h-3" />
                      <span>Vehicles &amp; Rentals</span>
                      <span
                        className={`px-1.5 py-0.2 rounded text-[10px] font-bold tabular-nums ${
                          selectedCategory === 'vehicles'
                            ? 'bg-[var(--ps-accent-fg)]/15 text-[var(--ps-accent-fg)]'
                            : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                        }`}
                      >
                        ({filteredVehicleListings.length})
                      </span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isVehicleFleetVertical}
                      data-testid="desktop-vertical-chip-vehicle_fleet"
                      data-category-count={filteredVehicleListings.length}
                      onClick={() => {
                        if (isVehicleFleetVertical) {
                          handleSelectVertical('all');
                        } else {
                          setSelectedCategory('all');
                          setSelectedSubcategoryId(null);
                          setSelectedListingId(null);
                          setSummaryModalListing(null);
                          setActiveClusterSummary(null);
                          handleSelectVertical('vehicle_fleet' as ExploreVerticalFilter);
                        }
                      }}
                      className={`h-7 px-2.5 text-[11px] font-medium flex items-center justify-center rounded-full leading-tight flex-shrink-0 gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                        isVehicleFleetVertical
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs font-semibold'
                          : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                      }`}
                    >
                      <Bus className="w-3 h-3" />
                      <span>Vehicles &amp; Fleet</span>
                      <span
                        className={`px-1.5 py-0.2 rounded text-[10px] font-bold tabular-nums ${
                          isVehicleFleetVertical
                            ? 'bg-[var(--ps-accent-fg)]/15 text-[var(--ps-accent-fg)]'
                            : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                        }`}
                      >
                        ({filteredVehicleListings.length})
                      </span>
                    </button>
                  </>
                )}
              </div>

              {/* Right (shrink-0): [Map|List] · [Sort ▾] · [Filters ▾] */}
              <div
                data-testid="desktop-merged-active-filters"
                className="hidden lg:flex items-center gap-1.5 shrink-0"
              >
                {/* Map / List Segmented Toggle */}
                <div
                  className="inline-flex items-center p-0.5 rounded-lg bg-[var(--ps-bg)] border border-[var(--ps-border)] shrink-0"
                  role="group"
                  aria-label="Discovery view mode"
                >
                  <button
                    type="button"
                    onClick={() => setDiscoveryMode('map')}
                    aria-pressed={discoveryMode === 'map'}
                    aria-label="Map View"
                    title="Map View"
                    data-testid="desktop-mode-map-btn"
                    className={`h-7 px-2.5 text-xs leading-tight flex-shrink-0 flex items-center justify-center gap-1.5 rounded-md font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      discoveryMode === 'map'
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    <MapIcon className="w-3.5 h-3.5 shrink-0" />
                    <span>Map</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiscoveryMode('list')}
                    aria-pressed={discoveryMode === 'list'}
                    aria-label="List View"
                    title="List View"
                    data-testid="desktop-mode-list-btn"
                    className={`h-7 px-2.5 text-xs leading-tight flex-shrink-0 flex items-center justify-center gap-1.5 rounded-md font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      discoveryMode === 'list'
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    <List className="w-3.5 h-3.5 shrink-0" />
                    <span>List</span>
                  </button>
                </div>

                {/* Sort / Relevance Popover Trigger */}
                <button
                  type="button"
                  onClick={() => setIsSortPopoverOpen((prev) => !prev)}
                  aria-haspopup="listbox"
                  aria-expanded={isSortPopoverOpen}
                  aria-label={`Sort discovery results (currently ${activeSortOption.label})`}
                  title={`Sort: ${activeSortOption.label}`}
                  data-testid="desktop-explore-sort-trigger"
                  className={`h-7 sm:h-8 px-2 text-xs font-semibold rounded-lg leading-tight flex-shrink-0 flex items-center justify-center gap-1 border transition-colors whitespace-nowrap cursor-pointer ${
                    isSortPopoverOpen || sortBy !== 'relevance'
                      ? 'bg-[var(--ps-surface-alt)] border-[var(--ps-accent)] text-[var(--ps-text)]'
                      : 'bg-[var(--ps-bg)] border-[var(--ps-border)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  <ArrowUpDown className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                  <span>Sort: {activeSortOption.shortLabel}</span>
                </button>

                {/* Filters Button */}
                <button
                  type="button"
                  onClick={() => {
                    setIsSortPopoverOpen(false);
                    setIsDesktopCategoriesExpanded((prev) => !prev);
                  }}
                  aria-expanded={isDesktopCategoriesExpanded}
                  aria-label={
                    activeFilterCount > 0
                      ? `Filters (${activeFilterCount} active)`
                      : 'Toggle Filters'
                  }
                  title="Toggle secondary filters tray"
                  data-testid="desktop-open-filter-modal-btn"
                  className={`h-7 sm:h-8 px-2.5 text-xs font-semibold rounded-lg leading-tight flex-shrink-0 flex items-center justify-center gap-1.5 border transition-colors whitespace-nowrap cursor-pointer ${
                    isDesktopCategoriesExpanded || activeFilterCount > 0
                      ? 'bg-[var(--ps-accent)]/10 border-[var(--ps-accent)] text-[var(--ps-text)]'
                      : 'bg-[var(--ps-bg)] border-[var(--ps-border)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  <Filter className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                  <span>Filters</span>
                  {activeFilterCount > 0 && (
                    <span
                      data-testid="desktop-active-filter-badge"
                      className="min-w-[16px] h-4 px-1 rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums"
                    >
                      {activeFilterCount}
                    </span>
                  )}
                  {isDesktopCategoriesExpanded ? (
                    <ChevronUp className="w-3 h-3 text-[var(--ps-text-muted)] shrink-0" />
                  ) : (
                    <ChevronDown className="w-3 h-3 text-[var(--ps-text-muted)] shrink-0" />
                  )}
                </button>
              </div>

              {/* Mobile (<lg) Unified Expand Button */}
              <div className="flex lg:hidden items-center justify-end shrink-0">
                {(() => {
                  const mobileUnifiedBadgeCount =
                    activeFilterCount +
                    (selectedVertical !== 'all' ? 1 : 0) +
                    (selectedVertical !== 'all'
                      ? activeVerticalAttributes.length
                      : 0);
                  return (
                    <button
                      type="button"
                      onClick={() =>
                        updateDiscoveryCollapsed(!isDiscoveryCollapsed)
                      }
                      aria-expanded={!isDiscoveryCollapsed}
                      aria-label={
                        isDiscoveryCollapsed
                          ? 'Expand filters and categories tray'
                          : 'Collapse filters and categories tray'
                      }
                      title={
                        isDiscoveryCollapsed
                          ? 'Expand filters & categories'
                          : 'Collapse filters & categories'
                      }
                      data-testid="toggle-discovery-controls-btn"
                      className={`h-8 sm:h-9 px-2.5 rounded-lg border flex items-center justify-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                        !isDiscoveryCollapsed || mobileUnifiedBadgeCount > 0
                          ? 'border-[var(--ps-accent)]/60 bg-[var(--ps-accent)]/10 text-[var(--ps-text)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                      }`}
                    >
                      <Sliders className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                      {mobileUnifiedBadgeCount > 0 && (
                        <span
                          data-testid="mobile-unified-filter-count-badge"
                          className="min-w-[16px] h-4 px-1 rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[10px] font-bold inline-flex items-center justify-center tabular-nums"
                        >
                          {mobileUnifiedBadgeCount}
                        </span>
                      )}
                      {isDiscoveryCollapsed ? (
                        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                      )}
                    </button>
                  );
                })()}
              </div>
            </div>

            {/* Tabbed L2 Subcategories Bar (Expanded directly below on Desktop) */}
            {selectedCategory !== 'all' && directL2Categories.length > 0 && (
              <div
                role="tablist"
                aria-label="Desktop L2 Subcategories"
                data-testid="desktop-l2-subcategories-bar"
                className="hidden lg:flex items-center gap-1.5 px-3 py-1 mt-1 overflow-x-auto no-scrollbar border-t border-[var(--ps-border)]/50 bg-[var(--ps-surface-alt)]/40 text-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={!selectedSubcategoryId}
                  onClick={() => setSelectedSubcategoryId(null)}
                  className={`h-6 px-2.5 rounded-full font-semibold flex items-center justify-center shrink-0 transition-colors whitespace-nowrap cursor-pointer ${
                    !selectedSubcategoryId
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                      : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface)]'
                  }`}
                >
                  All {activeRootCategoryNode?.display_name || (selectedCategory === 'vehicles' ? 'Vehicles & Rentals' : (CATEGORY_LABELS as Record<string, string>)[selectedCategory] || selectedCategory)}
                </button>
                {directL2Categories.map((l2) => {
                  const isL2Active =
                    selectedL2Node?.id === l2.id || selectedL2Node?.slug === l2.slug;
                  const L2Icon = getIconByKey(l2.icon_key || l2.icon);
                  return (
                    <button
                      key={l2.id}
                      type="button"
                      role="tab"
                      aria-selected={isL2Active}
                      data-testid={`desktop-l2-chip-${l2.slug}`}
                      onClick={() =>
                        setSelectedSubcategoryId(isL2Active ? null : l2.id)
                      }
                      className={`h-6 px-2.5 rounded-full font-medium flex items-center justify-center gap-1.5 shrink-0 transition-colors whitespace-nowrap cursor-pointer ${
                        isL2Active
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs font-semibold'
                          : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface)]'
                      }`}
                    >
                      <L2Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{l2.display_name}</span>
                      {Array.isArray(l2.children) && l2.children.filter((c) => c.is_active).length > 0 && (
                        <span className="text-[10px] opacity-70">▾</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Tabbed L3 Subcategories Strip (Expanded directly below L2 when an L2 with children is clicked) */}
            {selectedCategory !== 'all' && selectedL2Node && directL3Categories.length > 0 && (
              <div
                role="tablist"
                aria-label="Desktop L3 Subcategories"
                data-testid="desktop-l3-subcategories-strip"
                className="hidden lg:flex items-center gap-1.5 px-4 py-1 overflow-x-auto no-scrollbar border-t border-[var(--ps-border)]/40 bg-[var(--ps-surface-alt)]/20 text-[11px]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={
                    selectedSubcategoryId === selectedL2Node.id ||
                    selectedSubcategoryId === selectedL2Node.slug
                  }
                  onClick={() => setSelectedSubcategoryId(selectedL2Node.id)}
                  className={`h-5.5 px-2 rounded-full font-semibold flex items-center justify-center shrink-0 transition-colors whitespace-nowrap cursor-pointer ${
                    selectedSubcategoryId === selectedL2Node.id ||
                    selectedSubcategoryId === selectedL2Node.slug
                      ? 'bg-[var(--ps-text)] text-[var(--ps-bg)] shadow-2xs'
                      : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface)]'
                  }`}
                >
                  All {selectedL2Node.display_name}
                </button>
                {directL3Categories.map((l3) => {
                  const isL3Active =
                    selectedSubcategoryId === l3.id || selectedSubcategoryId === l3.slug;
                  const L3Icon = getIconByKey(l3.icon_key || l3.icon);
                  return (
                    <button
                      key={l3.id}
                      type="button"
                      role="tab"
                      aria-selected={isL3Active}
                      data-testid={`desktop-l3-chip-${l3.slug}`}
                      onClick={() =>
                        setSelectedSubcategoryId(isL3Active ? selectedL2Node.id : l3.id)
                      }
                      className={`h-5.5 px-2 rounded-full font-medium flex items-center justify-center gap-1 shrink-0 transition-colors whitespace-nowrap cursor-pointer ${
                        isL3Active
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs font-semibold'
                          : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface)]'
                      }`}
                    >
                      <L3Icon className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                      <span>{l3.display_name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Phase I-3: EXPANDED DESKTOP FILTER TRAY (lg+ ONLY) — Strictly Secondary/Advanced Filters (NEVER repeats root categories) */}
            <AnimatePresence initial={false}>
              {isDesktopCategoriesExpanded && (
                <motion.div
                  key="desktop-secondary-filters-tray"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  data-testid="desktop-expanded-filters-tray"
                  className="hidden lg:block overflow-hidden"
                >
                  <div className="pt-2.5 mt-2 border-t border-[var(--ps-border)]/70 space-y-2">
                    {/* Contextual Sub-categories for the selected root category */}
                    {selectedCategory !== 'all' &&
                      selectedCategory !== 'vehicles' &&
                      activeRootCategorySubcategories.length > 0 && (
                        <div
                          role="tablist"
                          aria-label="Desktop subcategory filter"
                          data-testid="desktop-nested-subcategory-strip"
                          className="flex flex-wrap items-center gap-1.5"
                        >
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)] pr-1">
                            Sub-categories:
                          </span>
                          {activeCategoryBreadcrumb.length > 1 && (
                            <nav
                              aria-label="Category breadcrumb"
                              data-testid="desktop-category-breadcrumb"
                              className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 text-[11px] font-medium text-[var(--ps-text-muted)] shrink-0 whitespace-nowrap"
                            >
                              {activeCategoryBreadcrumb.map((crumb, idx) => {
                                const isLast =
                                  idx === activeCategoryBreadcrumb.length - 1;
                                return (
                                  <React.Fragment key={crumb.id}>
                                    {idx > 0 && (
                                      <span className="opacity-50" aria-hidden="true">
                                        ›
                                      </span>
                                    )}
                                    {isLast ? (
                                      <span className="font-semibold text-[var(--ps-text)]">
                                        {crumb.display_name}
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setSelectedSubcategoryId(
                                            crumb.depth === 1 ? null : crumb.id
                                          )
                                        }
                                        className="hover:text-[var(--ps-text)] hover:underline cursor-pointer"
                                      >
                                        {crumb.display_name}
                                      </button>
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </nav>
                          )}
                          <button
                            type="button"
                            role="tab"
                            aria-selected={!selectedSubcategoryId}
                            onClick={() => setSelectedSubcategoryId(null)}
                            className={`h-7 px-2.5 text-xs font-semibold rounded-full flex items-center justify-center shrink-0 transition-colors whitespace-nowrap cursor-pointer ${
                              !selectedSubcategoryId
                                ? 'bg-[var(--ps-text)] text-[var(--ps-bg)] shadow-2xs'
                                : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] border border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                            }`}
                          >
                            All{' '}
                            {activeRootCategoryNode?.display_name ||
                              CATEGORY_LABELS[selectedCategory]}
                          </button>
                          {activeRootCategorySubcategories.map((sub) => {
                            const isSubActive =
                              selectedSubcategoryId === sub.id ||
                              selectedSubcategoryId === sub.slug;
                            const SubIcon = getIconByKey(sub.icon_key || sub.icon);
                            const subAccent = sub.accent_color || sub.color_hex;
                            return (
                              <button
                                key={sub.id}
                                type="button"
                                role="tab"
                                aria-selected={isSubActive}
                                data-testid={`desktop-subcategory-chip-${sub.slug}`}
                                onClick={() =>
                                  setSelectedSubcategoryId(
                                    isSubActive ? null : sub.id
                                  )
                                }
                                className={`h-7 px-2.5 text-xs font-medium rounded-full flex items-center justify-center gap-1.5 shrink-0 transition-colors whitespace-nowrap cursor-pointer ${
                                  isSubActive
                                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs font-semibold'
                                    : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                                }`}
                              >
                                <SubIcon
                                  className="h-3 w-3 shrink-0"
                                  style={
                                    !isSubActive && subAccent
                                      ? { color: subAccent }
                                      : undefined
                                  }
                                  aria-hidden="true"
                                />
                                <span>
                                  {sub.depth === 3
                                    ? `↳ ${sub.display_name}`
                                    : sub.display_name}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                    {/* Quick Filter Toggles + Reset Filters */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          aria-pressed={myAreaOnly}
                          data-testid="desktop-filter-my-area"
                          onClick={() => {
                            if (!myAreaOnly && favoriteLocalities.length === 0) {
                              setAppStatus(
                                'idle',
                                'Pick 1–3 Favorite Localities in Settings → My Area to filter by your neighborhood'
                              );
                            }
                            setMyAreaOnly((prev) => !prev);
                          }}
                          className={`h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                            myAreaOnly
                              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)] shadow-2xs font-semibold'
                              : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:border-[var(--ps-accent)]/60'
                          }`}
                        >
                          <Compass className="w-3 h-3 shrink-0" />
                          <span>My Area</span>
                        </button>

                        <button
                          type="button"
                          aria-pressed={openNowOnly}
                          data-testid="desktop-filter-open-now"
                          onClick={() => setOpenNowOnly((prev) => !prev)}
                          className={`h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                            openNowOnly
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs font-semibold'
                              : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:border-emerald-500/60'
                          }`}
                        >
                          <Clock className="w-3 h-3 shrink-0" />
                          <span>Open Now</span>
                        </button>

                        <button
                          type="button"
                          aria-pressed={verifiedOnly}
                          data-testid="desktop-filter-verified"
                          onClick={() => setVerifiedOnly((prev) => !prev)}
                          className={`h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                            verifiedOnly
                              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)] shadow-2xs font-semibold'
                              : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:border-[var(--ps-accent)]/60'
                          }`}
                        >
                          <ShieldCheck className="w-3 h-3 shrink-0" />
                          <span>Verified Only</span>
                        </button>

                        <button
                          type="button"
                          aria-pressed={pickNDropReadyOnly}
                          data-testid="desktop-filter-pnd-ready"
                          onClick={() => setPickNDropReadyOnly((prev) => !prev)}
                          className={`h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                            pickNDropReadyOnly
                              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)] shadow-2xs font-semibold'
                              : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:border-[var(--ps-accent)]/60'
                          }`}
                        >
                          <Truck className="w-3 h-3 shrink-0" />
                          <span>Pick N Drop Ready</span>
                        </button>

                        <button
                          type="button"
                          aria-pressed={followingOnly}
                          data-testid="desktop-filter-following"
                          onClick={() => setFollowingOnly((prev) => !prev)}
                          className={`h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                            followingOnly
                              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)] shadow-2xs font-semibold'
                              : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:border-[var(--ps-accent)]/60'
                          }`}
                        >
                          <UserCheck className="w-3 h-3 shrink-0" />
                          <span>Following</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setIsFilterModalOpen(true)}
                          className="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
                        >
                          <Sliders className="w-3 h-3 shrink-0" />
                          <span>More Filters</span>
                        </button>
                      </div>

                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          onClick={resetAllFilters}
                          data-testid="desktop-reset-filters-btn"
                          className="h-7 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/15 transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3 shrink-0" />
                          <span>Reset Filters</span>
                        </button>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Contextual Quick Filter Strip for Vehicles & Fleet (Desktop + Mobile Corridor Rail) */}
            {isVehicleFleetVertical && (
              <div
                data-testid="desktop-vehicle-fleet-chip-strip"
                className="flex w-full items-center gap-1.5 overflow-x-auto no-scrollbar hide-scrollbar pt-1.5"
              >
                <span className="hidden sm:inline-flex h-7 items-center gap-1 rounded-full bg-[var(--ps-accent)]/10 px-2.5 text-[11px] font-bold text-[var(--ps-accent)] shrink-0 whitespace-nowrap">
                  <Bus className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Corridors:</span>
                </span>
                {vehicleCorridorChips.map((chip) => {
                  const active = corridorDestFilter === chip.key;
                  return (
                    <button
                      key={chip.key}
                      type="button"
                      aria-pressed={active}
                      data-testid={`vehicle-corridor-chip-${chip.key}`}
                      onClick={() => setCorridorDestFilter(chip.key)}
                      className={`h-8 sm:h-7 px-3 sm:px-2.5 text-xs font-semibold rounded-full flex items-center justify-center shrink-0 transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                          : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:border-[var(--ps-accent)]/50 hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {chip.label}
                    </button>
                  );
                })}
                <span aria-hidden="true" className="h-4 w-px bg-[var(--ps-border)] shrink-0 mx-0.5" />
                {[
                  {
                    key: 'fixed_route',
                    label: 'Fixed Route',
                    active: activeVerticalAttributes.includes('fixed_route'),
                    onClick: () => handleToggleVerticalAttribute('fixed_route'),
                  },
                  {
                    key: 'verified',
                    label: 'Verified',
                    active: Boolean(verifiedOnly),
                    onClick: () => setVerifiedOnly((prev) => !prev),
                  },
                ].map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    aria-pressed={chip.active}
                    data-testid={`desktop-vehicle-fleet-chip-${chip.key}`}
                    onClick={chip.onClick}
                    className={`h-8 sm:h-7 px-3 sm:px-2.5 text-xs font-semibold rounded-full flex items-center justify-center shrink-0 transition-colors whitespace-nowrap cursor-pointer ${
                      chip.active
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                        : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:border-[var(--ps-accent)]/50 hover:text-[var(--ps-text)]'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}

            {/* Phase 71-D: Desktop Verified Print Capability Chip Bar (lg+) when Printing & Digital Services is active */}
            {isPrintingCategoryActive && (
              <div
                data-testid="desktop-print-capability-strip"
                className="hidden lg:flex w-full items-center gap-1.5 overflow-x-auto no-scrollbar hide-scrollbar pt-1.5"
              >
                <span className="inline-flex h-7 items-center gap-1 rounded-full bg-theme-primary/10 px-2.5 text-[11px] font-bold text-theme-primary shrink-0 whitespace-nowrap">
                  <Printer className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Verified Print:</span>
                </span>
                {PRINT_CAPABILITY_FILTER_OPTIONS.map((opt) => {
                  const isActive = selectedPrintCapability === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      data-testid={`desktop-print-capability-chip-${opt.key}`}
                      onClick={() =>
                        setSelectedPrintCapability(isActive ? 'all' : opt.key)
                      }
                      className={`h-7 px-2.5 text-xs font-semibold rounded-full flex items-center justify-center shrink-0 transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))] shadow-2xs'
                          : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:border-theme-primary/50 hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* v30c: 1-Tap L2 Sub-Locality Drill-Down Chip Strip when an L1 Area with children is active */}
            {activeL1AreaForDrilldown && (
              <div
                data-testid="l2-sublocality-drilldown-strip"
                className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar no-scrollbar pt-1"
              >
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] shrink-0 pr-0.5">
                  <MapPin className="w-3 h-3 text-theme-primary" />
                  {activeL1AreaForDrilldown.l1.display_name}:
                </span>
                <button
                  type="button"
                  onClick={() =>
                    handleSelectLocalityWithCamera(
                      activeL1AreaForDrilldown.l1.display_name
                    )
                  }
                  className={`h-7 px-2.5 text-xs font-semibold rounded-full flex items-center justify-center shrink-0 transition-colors whitespace-nowrap ${
                    activeLocalityNode?.id === activeL1AreaForDrilldown.l1.id
                      ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))] shadow-2xs'
                      : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:border-theme-primary/50 hover:text-[var(--ps-text)]'
                  }`}
                >
                  All {activeL1AreaForDrilldown.l1.display_name}
                </button>
                {activeL1AreaForDrilldown.children.map((child) => {
                  const isChildActive = activeLocalityNode?.id === child.id;
                  return (
                    <button
                      key={child.id}
                      type="button"
                      onClick={() =>
                        handleSelectLocalityWithCamera(
                          isChildActive
                            ? activeL1AreaForDrilldown.l1.display_name
                            : child.display_name
                        )
                      }
                      className={`h-7 px-2.5 text-xs font-semibold rounded-full flex items-center justify-center shrink-0 transition-colors whitespace-nowrap ${
                        isChildActive
                          ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))] shadow-2xs'
                          : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]/80 hover:border-theme-primary/50 hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {child.display_name}
                    </button>
                  );
                })}
              </div>
            )}

            {/* ===============================================================
                PHASE 29 & 57-B & 68-B: MOBILE/TABLET CATEGORY + FILTER ROW (<lg),
                NESTED SUBCATEGORY STRIP, SORT MODAL PORTAL, & ACTIVE FILTER CHIPS ROW
               =============================================================== */}
            <FilterBar
              isDiscoveryCollapsed={isDiscoveryCollapsed}
              isMobileLandscape={isMobileLandscape}
              isCategoriesLoading={isCategoriesLoading}
              totalListingsCount={publishedListings.length}
              categories={sortedDynamicCategories}
              selectedCategory={selectedCategory}
              onSelectCategory={handleSelectDiscoveryCategory}
              subcategories={activeRootCategorySubcategories}
              selectedSubcategoryId={selectedSubcategoryId}
              onSelectSubcategory={setSelectedSubcategoryId}
              categoryBreadcrumb={activeCategoryBreadcrumb}
              activeRootCategoryLabel={
                activeRootCategoryNode?.display_name ||
                (selectedCategory !== 'all' && selectedCategory !== 'vehicles'
                  ? CATEGORY_LABELS[selectedCategory]
                  : undefined)
              }
              vehicleListingsCount={filteredVehicleListings.length}
              discoveryMode={discoveryMode}
              onSelectDiscoveryMode={setDiscoveryMode}
              onOpenFilterModal={() => setIsFilterModalOpen(true)}
              sortBy={sortBy}
              onSelectSortBy={setSortBy}
              isSortPopoverOpen={isSortPopoverOpen}
              onToggleSortPopover={() => setIsSortPopoverOpen((prev) => !prev)}
              onCloseSortPopover={() => setIsSortPopoverOpen(false)}
              selectedLocality={selectedLocality}
              selectedLocalityLabel={
                selectedLocality !== 'all'
                  ? formatLocalityBreadcrumb(
                      selectedLocality,
                      activeHubLocalityNodes
                    )
                  : undefined
              }
              onClearLocality={() => setSelectedLocality('all')}
              selectedPropertyType={selectedPropertyType}
              onClearPropertyType={() => setSelectedPropertyType('all')}
              minRating={minRating}
              onClearMinRating={() => setMinRating(0)}
              priceRangeFilter={priceRangeFilter}
              onClearPriceRange={() => setPriceRangeFilter('all')}
              verifiedOnly={verifiedOnly}
              onClearVerifiedOnly={() => setVerifiedOnly(false)}
              has360Only={has360Only}
              onClearHas360Only={() => setHas360Only(false)}
              openNowOnly={openNowOnly}
              onClearOpenNowOnly={clearOpenNowOnly}
              hasCatalogueOnly={hasCatalogueOnly}
              onClearHasCatalogueOnly={() => setHasCatalogueOnly(false)}
              activeFilterShape={activeFilterShape}
              onClearSpatialFilterShape={() =>
                setActiveSpatialFilterShapeId(null)
              }
              activeFilterCount={activeFilterCount}
              onResetAllFilters={resetAllFilters}
              hideDesktopPrimaryControls
              hideDesktopBar
              showPrintCapabilityBar={isPrintingCategoryActive}
              selectedPrintCapability={selectedPrintCapability}
              onSelectPrintCapability={setSelectedPrintCapability}
              selectedVertical={selectedVertical}
              onSelectVertical={handleSelectVertical}
              activeVerticalAttributes={activeVerticalAttributes}
              onToggleVerticalAttribute={handleToggleVerticalAttribute}
              moduleSwitches={activeHub?.module_switches}
              searchScope={searchScope}
              onSwitchSearchScope={handleSwitchSearchScope}
              onCollapsePanel={() => updateDiscoveryCollapsed(true)}
              activeHubName={activeHubName}
              myAreaLocalities={favoriteLocalities}
              myAreaOnly={myAreaOnly}
              onToggleMyArea={() => {
                if (!myAreaOnly && favoriteLocalities.length === 0) {
                  setAppStatus(
                    'idle',
                    'Pick 1–3 Favorite Localities in Settings → My Area to filter by your neighborhood'
                  );
                }
                setMyAreaOnly((prev) => !prev);
              }}
              showCivicPins={showCivicInList}
              onToggleCivicPins={() => setShowCivicInList((prev) => !prev)}
              civicPinsCount={totalCivicPinsCount}
            />
      </div>
    </div>
  );

  const isPndDrawerVisibleForFab =
    isActiveView &&
    !isFullscreenMap &&
    panelMode === 'pick_n_drop' &&
    ((isSplitScreen && isDesktopPanelOpen) || !isSplitScreen);

  // Park / hide the Assistant FAB whenever an active Explore mobile surface would collide with it:
  // Pick N Drop (including Confirm Pickup picker), inline/fullscreen Action mode, SelectedListingCard,
  // or a fully expanded mobile bottom sheet.
  const isExploreFabSuppressed =
    isActiveView &&
    ((!isSplitScreen &&
      (panelMode === 'action' ||
        panelMode === 'pick_n_drop' ||
        isPndPickerMode ||
        Boolean(selectedListingId) ||
        mobileSheetState === 'expanded')) ||
      (isFullscreenMap && (panelMode === 'action' || panelMode === 'pick_n_drop')));

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isPndDrawerVisibleForFab) {
      document.documentElement.setAttribute('data-pnd-drawer-open', 'true');
    } else {
      document.documentElement.removeAttribute('data-pnd-drawer-open');
    }
    if (isExploreFabSuppressed) {
      document.documentElement.setAttribute('data-explore-fab-hidden', 'true');
    } else {
      document.documentElement.removeAttribute('data-explore-fab-hidden');
    }
    return () => {
      document.documentElement.removeAttribute('data-pnd-drawer-open');
      document.documentElement.removeAttribute('data-explore-fab-hidden');
    };
  }, [isPndDrawerVisibleForFab, isExploreFabSuppressed]);

  // Notify floating AssistantWidget whenever sheet height, split panel, or selection shifts
  useEffect(() => {
    if (
      !showFirstVisitLocationToast ||
      isSplitScreen ||
      typeof window === 'undefined'
    ) {
      queueMicrotask(() => setLocationToastTopPx(null));
      return;
    }
    const measure = () => {
      // The map viewport can extend underneath the fixed app top chrome, so anchor
      // below whichever edge is lower.
      const mapTop = mapViewportRef.current?.getBoundingClientRect().top;
      const chromeBottom = document
        .querySelector('[data-testid="app-top-chrome"]')
        ?.getBoundingClientRect().bottom;
      const top = Math.max(
        typeof mapTop === 'number' && Number.isFinite(mapTop) ? mapTop : 0,
        typeof chromeBottom === 'number' && Number.isFinite(chromeBottom)
          ? chromeBottom
          : 0
      );
      setLocationToastTopPx(Math.max(0, Math.round(top)) + 12);
    };
    const raf = window.requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
    };
  }, [showFirstVisitLocationToast, isSplitScreen, isDiscoveryCollapsed]);

  useEffect(() => {
    if (!isActiveView || typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('dd:explore-selection-change'));
  }, [
    isActiveView,
    mobileSheetState,
    panelMode,
    selectedListingId,
    isSplitScreen,
    isDesktopPanelOpen,
    isFullscreenMap,
    isDiscoveryCollapsed,
  ]);

  const [activeZoomPolygonIds, setActiveZoomPolygonIds] = useState<Set<string>>(
    () => new Set()
  );

  const handleVisibleZoomPolygonIdsChange = useCallback((ids: string[]) => {
    setActiveZoomPolygonIds((prev) => {
      if (prev.size === ids.length && ids.every((id) => prev.has(id))) {
        return prev;
      }
      return new Set(ids);
    });
  }, []);

  const suppressedPointMarkerIds = useMemo(() => {
    const set = new Set<string>(activeZoomPolygonIds);
    if (isRealEstateMode) {
      for (const item of filteredHubListings) {
        if (hasValidRealEstatePolygon(item)) {
          set.add(item.id);
        }
      }
    }
    return set;
  }, [activeZoomPolygonIds, isRealEstateMode, filteredHubListings]);

  const realEstatePolygonLabelMarkers = useMemo(() => {
    if (!isRealEstateMode) return null;
    return filteredHubListings
      .filter(
        (item) =>
          hasValidRealEstatePolygon(item) &&
          !activeZoomPolygonIds.has(item.id) &&
          !(
            item.id === selectedListingId &&
            extractExactRealEstatePolygon(item) !== null
          )
      )
      .map((item) => {
        const boundary = item.realEstateDetails!.boundaryPolygon!;
        const centroid = getPolygonCentroid(boundary);
        const isSelected = item.id === selectedListingId;
        const isHovered = item.id === hoveredListingId;
        const labelText = isSelected
          ? getRealEstatePolygonLabel(item, areaUnit)
          : formatPlotPriceLabel(item, { compact: true });
        const iconSpec = buildPricePillSvgIcon({
          text: labelText,
          fillColor: isSelected
            ? '#10b981'
            : isHovered
              ? '#ffffff'
              : '#0f172a',
          textColor: isSelected
            ? '#ffffff'
            : isHovered
              ? '#020617'
              : '#ffffff',
          borderColor: isSelected
            ? '#ffffff'
            : isHovered
              ? '#020617'
              : 'rgba(255,255,255,0.85)',
          dotColor: null,
          ringColor: isSelected ? 'rgba(16,185,129,0.55)' : null,
          isSelected,
          isHovered,
          compact: !isSelected,
        });
        return (
          <LegacyMarker
            key={`re-poly-label-${item.id}`}
            position={centroid}
            zIndex={isSelected ? 1020 : isHovered ? 860 : 650}
            icon={toGoogleMarkerIcon(iconSpec)}
            title={`${item.title}: ${labelText}`}
            onClick={() => handleSelectListing(item.id)}
            onMouseOver={() => setHoveredListingId(item.id)}
            onMouseOut={() => setHoveredListingId(null)}
          />
        );
      });
  }, [
    isRealEstateMode,
    filteredHubListings,
    activeZoomPolygonIds,
    selectedListingId,
    hoveredListingId,
    areaUnit,
    handleSelectListing,
  ]);

  // Vehicle stand pins are normalized into the main directory feed so they cluster
  // cleanly inside ClusteredListingMarkers & InteractiveVectorMap without double-pinning.
  const vehicleStandMarkers = null;

  const draftVertexMarkers = useMemo(() => {
    const dotSvg = toSvgDataUri(
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="#fbbf24" stroke="#020617" stroke-width="2"/></svg>'
    );
    const dotIcon = toGoogleMarkerIcon({
      url: dotSvg,
      width: 16,
      height: 16,
      anchorX: 8,
      anchorY: 8,
    });
    return inProgressPoints.map((pt, idx) => (
      <LegacyMarker
        key={`draft-pt-${idx}`}
        position={pt}
        zIndex={960}
        icon={dotIcon}
      />
    ));
  }, [inProgressPoints]);

  const customPointMarkers = useMemo(
    () =>
      drawnShapes
        .filter(
          (s) => s.type === 'point' && s.visible !== false && s.coordinates[0]
        )
        .map((shape) => {
          const isSel = shape.id === selectedShapeId;
          const iconSpec = buildRouteBadgeSvgIcon({
            badge: '★',
            label: shape.label || 'Point',
            fillColor: isSel ? '#d97706' : '#0d9488',
            isDragging: isSel,
          });
          return (
            <LegacyMarker
              key={shape.id}
              position={shape.coordinates[0]}
              zIndex={isSel ? 950 : 600}
              icon={toGoogleMarkerIcon(iconSpec)}
              title={shape.label}
              onClick={() => {
                setSelectedShapeId(shape.id);
                setIsDrawToolboxOpen(true);
              }}
            />
          );
        }),
    [drawnShapes, selectedShapeId, setIsDrawToolboxOpen]
  );

  const selectedClusterMarkerListing = useMemo(
    () =>
      selectedListing &&
      (searchScope === 'global' ||
        isPointInViewport(selectedListing.coordinates, appliedViewportBounds))
        ? selectedListing
        : null,
    [selectedListing, searchScope, appliedViewportBounds]
  );

  const connectedHeaderSlot =
    unifiedHeaderSlot && unifiedHeaderSlot.isConnected
      ? unifiedHeaderSlot
      : null;

  const discoveryControlsContent =
    isActiveView && !isFullscreenMap && !activeLiveNav && !activeRouteTarget ? (
      connectedHeaderSlot ? (
        discoveryControlsInner
      ) : (
        <motion.header
          initial={false}
          animate={{ y: isHeaderVisible || isSearchFocused ? '0%' : '-100%' }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          className="fixed top-0 inset-x-0 z-[50] bg-[var(--ps-surface)]/95 border-b border-[var(--ps-border)]/80 shadow-2xs"
        >
          {discoveryControlsInner}
        </motion.header>
      )
    ) : null;

  const activeActionSubtitle = activeActionTarget
    ? getUniversalActionSubtitle(activeActionTarget)
    : 'Booking';

  return (
    <UniversalActionHostOverride
      startAction={handleStartExploreAction}
      isActionDirty={isActionDirty}
      onActionDirtyChange={setIsActionDirty}
    >
    <div
      data-layout-profile={activeLayoutProfile.profile}
      className={`${
        !isActiveView
          ? 'hidden'
          : 'flex flex-col lg:flex-row w-full h-full flex-1 min-h-0 overflow-hidden'
      } bg-[var(--ps-bg)] ${
        isFullscreenMap
          ? 'fixed inset-0 z-[70] h-dvh w-screen overflow-hidden'
          : isMobileLandscape
            ? 'h-[calc(100dvh-var(--app-header-height,52px))]'
            : ''
      }`}
    >
      {/* =====================================================================
          UNIFIED SMART MOTION HEADER CONTROLS:
          Portaled directly into the fixed <motion.header> wrapper in Header.tsx
          so Logo/Profile Navbar, Search Input row, and Category Filter row
          animate with spring physics on list scroll and map drag.
         ===================================================================== */}
      {isActiveView && !isFullscreenMap
        ? connectedHeaderSlot
          ? createPortal(discoveryControlsContent, connectedHeaderSlot)
          : discoveryControlsContent
        : null}

      {/* =====================================================================
          SECTION 5: MAIN DISCOVERY WORKSPACE (MAP MODE OR LIST MODE)
         ===================================================================== */}
      {discoveryMode === 'list' && !isFullscreenMap ? (
        /* LIST MODE: Full listing results as main content, map completely hidden */
        <motion.div
          id="explore-scroll-container"
          data-explore-scroll="true"
          ref={listModeContainerRef}
          initial={false}
          animate={{ paddingTop: isHeaderVisible ? headerHeight + 16 : 16 }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          onScroll={(e) => {
            handleExploreFeedScroll(e.currentTarget);
            listModeScrollTopRef.current = e.currentTarget.scrollTop;
          }}
          data-testid="explore-list-mode-container"
          className={`relative z-10 bg-[var(--ps-bg)] flex-1 overflow-y-auto px-3 sm:px-6 pb-4 ${
            activeLayoutProfile.useBottomNav ? 'pb-20' : 'pb-6'
          } max-w-[1600px] w-full mx-auto`}
        >
          <PromoBannerSlot
            placement="explore_top"
            compact
            className="mb-3"
            hidden={Boolean(selectedListingId) || isFullscreenMap}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-[var(--ps-text)]">
                  {selectedCategory === 'vehicles' || isVehicleFleetVertical
                    ? `Vehicles & Fleet (${filteredVehicleListings.length})`
                    : `Churachandpur Directory Results (${filteredListings.length})`}
                </h2>
                <span
                  data-testid="active-search-scope-badge"
                  data-scope={searchScope}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold border ${
                    searchScope === 'global'
                      ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
                      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  {searchScope === 'global' ? (
                    <Globe className="w-3 h-3" />
                  ) : (
                    <MapPin className="w-3 h-3" />
                  )}
                  <span>
                    {searchScope === 'global'
                      ? 'Entire Directory'
                      : 'Visible Map Area'}
                  </span>
                </span>
              </div>
              <p className="text-xs text-[var(--ps-text-muted)]">
                Showing{' '}
                {isVehicleFleetVertical
                  ? 'Vehicles & Fleet'
                  : selectedCategory === 'all'
                    ? 'all categories'
                    : selectedCategory === 'vehicles'
                      ? 'Vehicles & Rentals'
                      : CATEGORY_LABELS[selectedCategory] ||
                        String(selectedCategory)}{' '}
                · Scope:{' '}
                {searchScope === 'global'
                  ? 'Entire Churachandpur Directory'
                  : 'Current Visible Map Area'}{' '}
                · Area unit: {getAreaUnitSymbol(areaUnit)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDiscoveryMode('map')}
              className="h-9 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-semibold shadow-xs cursor-pointer"
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>Switch to Map View</span>
            </button>
          </div>

          {!showCivicInList && hiddenCivicMatchCount > 0 && (
            <div
              data-testid="hidden-civic-matches-banner"
              className="mb-3 rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ps-text)]">
                <Landmark className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" aria-hidden="true" />
                <span>
                  {hiddenCivicMatchCount} Public &amp; Govt{' '}
                  {hiddenCivicMatchCount === 1 ? 'match' : 'matches'} hidden
                </span>
              </span>
              <button
                type="button"
                onClick={() => setShowCivicInList(true)}
                className="h-7 px-2.5 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[11px] font-bold cursor-pointer"
              >
                Show in list
              </button>
            </div>
          )}

          <Suspense
            fallback={
              <SkeletonCardList
                count={6}
                className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 items-start"
              />
            }
          >
            {selectedCategory === 'vehicles' || isVehicleFleetVertical ? (
              renderVehicleFeedSection(
                'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 items-start'
              )
            ) : effectiveIsLoading ? (
              <SkeletonCardList
                count={6}
                className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 items-start"
              />
            ) : effectiveError !== null ? (
              <ErrorState
                description={effectiveError}
                retry={handleRetryDiscoveryFetch}
                onRetry={handleRetryDiscoveryFetch}
              />
            ) : filteredListings.length === 0 ? (
              <EmptyState
                title={exploreEmptyStateTitle}
                description={
                  searchScope === 'map_area'
                    ? 'Search across the entire Churachandpur directory or clear active filters.'
                    : 'Try clearing one or more active filters or searching a broader Churachandpur locality.'
                }
                actions={
                  <>
                    {searchScope === 'map_area' && (
                      <button
                        type="button"
                        onClick={() => handleSwitchSearchScope('global')}
                        data-testid="empty-state-search-global-btn"
                        className="h-9 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-semibold cursor-pointer"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Search Entire Directory</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      data-testid="empty-state-reset-filters-btn"
                      className="h-9 inline-flex items-center justify-center px-3.5 rounded-lg bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] text-[var(--ps-text)] text-xs font-semibold cursor-pointer"
                    >
                      Reset All Filters
                    </button>
                  </>
                }
              />
            ) : (
              <ListingFeed
                initialItems={filteredListings}
                bounds={liveViewportBounds}
                isLoading={effectiveIsLoading}
                onSelectListing={handleSelectListing}
                onReloadFeed={handleRetryDiscoveryFetch}
                gridClassName="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5 items-start"
                renderCard={(item) =>
                  renderListingResultCard(item, true, 'list-grid')
                }
              />
            )}
          </Suspense>
        </motion.div>
      ) : (
        /* MAP MODE: Adaptive Split-Screen (Mobile Landscape, Tablet Landscape, Desktop) or Portrait Bottom Sheet (Mobile Portrait, Tablet Portrait) */
        <div
          ref={splitContainerRef}
          data-testid="explore-split-container"
          data-split-mode={isSplitScreen ? 'split' : 'sheet'}
          className={`flex-1 flex ${
            isSplitScreen
              ? 'flex-row'
              : 'flex-col lg:flex-row [@media(max-height:500px)_and_(min-width:600px)]:flex-row'
          } relative overflow-hidden min-h-0 w-full ${
            isFullscreenMap ? 'h-dvh' : 'h-full'
          }`}
        >
          {/* MAP VIEWPORT CONTAINER */}
          <div
            ref={mapViewportRef}
            data-testid="explore-map-viewport"
            data-tour="explore-map-canvas"
            data-map-preset={exploreMapPreset}
            data-map-center={`${mapCenter.lat.toFixed(5)},${mapCenter.lng.toFixed(5)}`}
            data-selected-listing-id={selectedListingId || ''}
            data-plot-polygon-count={activeZoomPolygonIds.size}
            onContextMenu={(e) => {
              const targetEl = e.target as HTMLElement | null;
              if (
                targetEl?.closest(
                  'button, a, input, textarea, [data-map-pin="true"], [data-testid="map-long-press-menu"]'
                )
              ) {
                return;
              }
              e.preventDefault();
              clearMapLongPressTimer();
              openMapLongPressAtClientPoint(e.clientX, e.clientY);
            }}
            onPointerDown={(e) => {
              if (e.button === 2 || activeDrawTool !== 'none' || !e.isPrimary) {
                clearMapLongPressTimer();
                return;
              }
              const targetEl = e.target as HTMLElement | null;
              if (
                targetEl?.closest(
                  'button, a, input, textarea, [data-map-pin="true"], [data-testid="map-long-press-menu"], [data-testid="pnd-pickup-marker"], [data-testid="pnd-dropoff-marker"]'
                )
              ) {
                return;
              }
              clearMapLongPressTimer();
              mapLongPressOriginRef.current = { x: e.clientX, y: e.clientY };
              const cx = e.clientX;
              const cy = e.clientY;
              const rect = mapViewportRef.current?.getBoundingClientRect();
              const localX = rect ? cx - rect.left : cx;
              const localY = rect ? cy - rect.top : cy;
              mapLongPressRingTimerRef.current = window.setTimeout(() => {
                setLongPressRingPoint({ x: localX, y: localY });
              }, 300);
              mapLongPressTimerRef.current = window.setTimeout(() => {
                setLongPressRingPoint(null);
                suppressNextMapClickAfterLongPressRef.current = true;
                if (suppressLongPressClearTimerRef.current !== null) {
                  window.clearTimeout(suppressLongPressClearTimerRef.current);
                }
                suppressLongPressClearTimerRef.current = window.setTimeout(() => {
                  suppressNextMapClickAfterLongPressRef.current = false;
                  suppressLongPressClearTimerRef.current = null;
                }, 480);
                openMapLongPressAtClientPoint(cx, cy);
              }, 850);
            }}
            onPointerMove={(e) => {
              if (!mapLongPressOriginRef.current) return;
              if (!e.isPrimary) {
                clearMapLongPressTimer();
                return;
              }
              const dx = e.clientX - mapLongPressOriginRef.current.x;
              const dy = e.clientY - mapLongPressOriginRef.current.y;
              if (Math.hypot(dx, dy) > 4) {
                clearMapLongPressTimer();
              }
            }}
            onPointerUp={() => {
              clearMapLongPressTimer();
              if (suppressNextMapClickAfterLongPressRef.current) {
                if (suppressLongPressClearTimerRef.current !== null) {
                  window.clearTimeout(suppressLongPressClearTimerRef.current);
                }
                suppressLongPressClearTimerRef.current = window.setTimeout(() => {
                  suppressNextMapClickAfterLongPressRef.current = false;
                  suppressLongPressClearTimerRef.current = null;
                }, 380);
              }
            }}
            onPointerCancel={clearMapLongPressTimer}
            onClickCapture={(e) => {
              if (suppressNextMapClickAfterLongPressRef.current) {
                e.stopPropagation();
                e.preventDefault();
                suppressNextMapClickAfterLongPressRef.current = false;
              }
            }}
            onTouchStart={(e) => {
              if (e.touches.length > 1) {
                clearMapLongPressTimer();
              }
            }}
            onTouchMove={(e) => {
              if (e.touches.length > 1) {
                clearMapLongPressTimer();
              }
            }}
            className={
              activeLiveNav
                ? 'fixed inset-0 z-[60] w-full h-[100dvh] overflow-hidden'
                : 'relative flex-1 min-w-0 w-full h-full min-h-[50vh] lg:min-h-0 overflow-hidden'
            }
            style={{ backgroundColor: cloudMapConfig.backgroundColor }}
          >
            {/* Non-Blocking Hold-to-Copy Coordinates Toast Confirmation */}
            {copiedCoordsToast && (
              <div
                data-testid="map-copy-coords-toast"
                role="status"
                aria-live="polite"
                className="pointer-events-none fixed bottom-24 left-1/2 -translate-x-1/2 z-[72] inline-flex items-center gap-2 rounded-full border border-emerald-500/40 bg-slate-950/92 px-3.5 py-2 text-xs font-bold text-emerald-200 shadow-2xl backdrop-blur-md whitespace-nowrap"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-mono">Copied {copiedCoordsToast}</span>
              </div>
            )}

            {/* Pass V7: Subtle 300ms->850ms Long-Press Visual Progress Ring Affordance */}
            {longPressRingPoint && (
              <div
                data-testid="map-long-press-progress-ring"
                aria-hidden="true"
                style={{
                  left: `${longPressRingPoint.x}px`,
                  top: `${longPressRingPoint.y}px`,
                }}
                className="pointer-events-none absolute z-[29] -translate-x-1/2 -translate-y-1/2 w-11 h-11 rounded-full border-2 border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 shadow-md animate-ping"
              />
            )}

            {/* Pass V3-B: Press-and-Hold / Right-Click Map & Listing Quick-Action Menu */}
            <MapLongPressMenu
              target={longPressTarget}
              containerRef={mapViewportRef}
              isSavedListing={Boolean(
                longPressTarget?.listing &&
                  savedListingIds.includes(longPressTarget.listing.id)
              )}
              onClose={() => setLongPressTarget(null)}
              onCopyCoordinates={(formatted) => {
                triggerCopyCoordsToast(formatted);
              }}
              onSetPickup={(t) => {
                updatePndPickup({
                  lat: t.lat,
                  lng: t.lng,
                  label: t.label,
                });
                handleOpenPickNDropDrawer();
              }}
              onSetDropoff={(t) => {
                updatePndDropoff({
                  lat: t.lat,
                  lng: t.lng,
                  label: t.label,
                });
                handleOpenPickNDropDrawer();
              }}
              onDirectionsHere={(t) => {
                const originPt: PickNDropPoint = userLocation
                  ? {
                      lat: userLocation.lat,
                      lng: userLocation.lng,
                      label: 'My Location',
                    }
                  : {
                      lat: mapCenter.lat,
                      lng: mapCenter.lng,
                      label: resolveInstantCoordinateLabel(
                        mapCenter.lat,
                        mapCenter.lng,
                        appConfigLocalities
                      ),
                    };
                const destPt: PickNDropPoint = {
                  lat: t.lat,
                  lng: t.lng,
                  label: t.label,
                };
                updatePndPickup(originPt);
                updatePndDropoff(destPt);
                setJourneyTab('directions');
                setIsJourneyStudioOpen(true);
                setIsPndPickerMode(false);
              }}
              onSaveCustomMarker={handleSaveCustomMarker}
              onMeasureFromHere={(lat, lng) => {
                setPanelMode('listings');
                setIsDrawToolboxOpen(true);
                setActiveDrawTool('line');
                setInProgressPoints([{ lat, lng }]);
              }}
              onViewListingSummary={(listing) => {
                if (isVehicleFleetListing(listing)) {
                  navigateToVehicleDetail(listing.id);
                  return;
                }
                setSelectedListingId(listing.id);
                setSummaryModalListing(listing);
              }}
              onToggleSaveListing={toggleSavedListing}
            />

            {/* Pass V5 + v16a: Pixel-Accurate Guided Crosshair Pick N Drop Picker (A <-> B) */}
            <PickNDropCrosshairPicker
              isOpen={isPickNDropOpen && isPndPickerMode}
              activeStep={pndPickerStep}
              pickup={pndPickup}
              dropoff={pndDropoff}
              liveCenterCoords={resolvedPndCrosshairCoords}
              liveCenterLabel={pndPickerCenterLabel}
              isMapMoving={universalMapStatus === 'moving'}
              isRouting={pndIsRouting}
              routeError={pndRouteError}
              verticalOffsetPx={pndCrosshairOffsetYpx}
              topOffsetPx={
                isHeaderVisible && !isFullscreenMap
                  ? headerHeight + 12
                  : isFullscreenMap
                    ? 60
                    : 12
              }
              routeMetrics={pndRouteMetrics}
              snappedListing={pndPickerSnappedListing}
              onSelectStep={(step) => {
                setPndPickerStep(step);
                setPndPinTarget(step);
                setPndPickerSnappedListing(null);
                const existing = step === 'pickup' ? pndPickup : pndDropoff;
                if (existing && exploreGoogleMapRef.current) {
                  suppressNextIdleRef.current = true;
                  exploreGoogleMapRef.current.panTo({
                    lat: existing.lat,
                    lng: existing.lng,
                  });
                }
              }}
              onConfirmCurrentCenter={() => {
                const centerNow = exploreGoogleMapRef.current?.getCenter();
                const baseCenter = centerNow
                  ? { lat: centerNow.lat(), lng: centerNow.lng() }
                  : mapCenter;
                const exact = resolvePixelOffsetLatLng(
                  exploreGoogleMapRef.current,
                  baseCenter,
                  0,
                  pndCrosshairOffsetYpx
                );
                const underCrosshair = findListingUnderCrosshair(exact.lat, exact.lng);
                if (underCrosshair) {
                  applyPndListingSnap(underCrosshair);
                  return;
                }
                const pt: PickNDropPoint = {
                  lat: exact.lat,
                  lng: exact.lng,
                  label: pndPickerCenterLabel,
                };
                if (pndPickerStep === 'pickup') {
                  updatePndPickup(pt);
                  setPndPickerSnappedListing(null);
                  if (!pndDropoff) {
                    setPndPickerStep('dropoff');
                    setPndPinTarget('dropoff');
                  } else {
                    setPndPickerStep('ready');
                    setPndPinTarget(null);
                  }
                } else {
                  updatePndDropoff(pt);
                  setPndPickerSnappedListing(null);
                  if (!pndPickup) {
                    setPndPickerStep('pickup');
                    setPndPinTarget('pickup');
                  } else {
                    setPndPickerStep('ready');
                    setPndPinTarget(null);
                  }
                }
              }}
              onSnapListing={applyPndListingSnap}
              onDismissSnapListing={() => setPndPickerSnappedListing(null)}
              onUseMyGps={handleLocateMe}
              onSwapPoints={() => {
                const prevA = pndPickup;
                const prevB = pndDropoff;
                updatePndPickup(prevB);
                updatePndDropoff(prevA);
              }}
              onRetryRoute={handleRetryPndRoute}
              onContinueToBooking={() => {
                setIsPndPickerMode(false);
                setPndPinTarget(null);
                setPndPickerSnappedListing(null);
                if (isSplitScreen) {
                  updateDesktopPanelOpen(true);
                } else {
                  setMobileSheetState('partial');
                }
              }}
              onExitPickerMode={() => {
                setIsPndPickerMode(false);
                setPndPinTarget(null);
                setPndPickerSnappedListing(null);
                if (pndPickup && pndDropoff) {
                  setIsJourneyStudioOpen(true);
                }
              }}
            />

            {/* Pass V10: Unified Route, Directions & Pick N Drop Journey Studio */}
            <MapJourneyStudio
              open={
                isJourneyStudioOpen &&
                !isPndPickerMode &&
                Boolean(pndPickup || pndDropoff)
              }
              journeyTab={journeyTab}
              onChangeJourneyTab={setJourneyTab}
              travelMode={journeyTravelMode}
              onChangeTravelMode={setJourneyTravelMode}
              origin={pndPickup}
              destination={pndDropoff}
              routeMetrics={pndRouteMetrics}
              isRouting={pndIsRouting}
              routeError={pndRouteError}
              onRetryRoute={handleRetryPndRoute}
              steps={journeySteps}
              onStartCrosshairPick={(target) => {
                setIsJourneyStudioOpen(false);
                setPanelMode('pick_n_drop');
                setIsPndPickerMode(true);
                setPndPickerStep(target);
                setPndPinTarget(target);
                const existing = target === 'pickup' ? pndPickup : pndDropoff;
                if (existing && exploreGoogleMapRef.current) {
                  suppressNextIdleRef.current = true;
                  exploreGoogleMapRef.current.panTo({
                    lat: existing.lat,
                    lng: existing.lng,
                  });
                }
              }}
              onSwapPoints={() => {
                const prevA = pndPickup;
                const prevB = pndDropoff;
                updatePndPickup(prevB);
                updatePndDropoff(prevA);
              }}
              onContinueToPickNDropBooking={() => {
                setIsJourneyStudioOpen(false);
                setPanelMode('pick_n_drop');
                setIsPndPickerMode(false);
                if (isSplitScreen) {
                  updateDesktopPanelOpen(true);
                } else {
                  setMobileSheetState('partial');
                }
              }}
              onClose={() => {
                setIsJourneyStudioOpen(false);
              }}
            />
            {/* Active Drawing Click Capture Layer (Prevents markers/POIs from intercepting clicks while drawing) */}
            {!simpleMode && activeDrawTool !== 'none' && (
              <div
                data-testid="active-drawing-capture-layer"
                aria-label={`Click map to place ${activeDrawTool}`}
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const rx = Math.max(
                    0,
                    Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
                  );
                  const ry = Math.max(
                    0,
                    Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height))
                  );
                  const b = liveViewportBounds || {
                    north: mapCenter.lat + 0.025,
                    south: mapCenter.lat - 0.025,
                    east: mapCenter.lng + 0.035,
                    west: mapCenter.lng - 0.035,
                  };
                  const lat = Number(
                    (b.north - ry * (b.north - b.south)).toFixed(6)
                  );
                  const lng = Number(
                    (b.west + rx * (b.east - b.west)).toFixed(6)
                  );
                  handleMapClickLatLng({ lat, lng });
                }}
                className="absolute inset-0 z-10 cursor-crosshair"
              />
            )}

            {/* Phase 57: Header-synced Map Overlay Frame — glides in lockstep with sticky header without resizing Google Maps */}
            <motion.div
              ref={mapOverlayFrameRef}
              initial={false}
              animate={{
                top: isHeaderVisible && !isFullscreenMap ? headerHeight : 0,
              }}
              transition={{ duration: 0.3, ease: 'easeOut' }}
              className="pointer-events-none absolute inset-x-0 bottom-0 z-20"
            >
            {/* Phase 57: Unified Top Overlay Row Inside Synced Map Overlay Frame
                Anchors Icon-Only Map Logo (when header is hidden) & Compact Non-Colliding Centered "Search area" Pill */}
            <div
              data-testid="map-top-overlay-row"
              className="relative w-full pointer-events-none"
            >
              {(isHidden || isFullscreenMap) && (
                <>
                  <div
                    data-testid="floating-minimized-logo"
                    style={
                      isFullscreenMap
                        ? { top: 'max(10px, env(safe-area-inset-top, 10px))' }
                        : undefined
                    }
                    className="absolute left-2.5 top-2.5 z-20 pointer-events-auto h-9 flex items-center"
                  >
                    <BrandStatusLogo
                      hideTextOnIdle
                      asButton
                      onClick={() => {
                        if (isFullscreenMap) {
                          exitFullscreenMap();
                          return;
                        }
                        handleSetHeaderVisible(true, true);
                      }}
                      className="h-9 min-w-9 p-0.5 rounded-full bg-[var(--ps-surface)]/92 backdrop-blur-md border border-[var(--ps-border)] shadow-md text-[var(--ps-text)] hover:scale-105 transition-all"
                    />
                  </div>

                </>
              )}

              {isPickNDropOpen ? (
                !isPndPickerMode &&
                mobileSheetState === 'collapsed' &&
                pndPickup &&
                pndDropoff &&
                pndRouteMetrics ? (
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => setMobileSheetState('partial')}
                    data-testid="pnd-collapsed-route-summary-pill"
                    style={
                      isFullscreenMap
                        ? { top: 'max(10px, env(safe-area-inset-top, 10px))' }
                        : undefined
                    }
                    className="pointer-events-auto absolute top-2.5 left-1/2 -translate-x-1/2 z-[28] max-w-[calc(100%-128px)] h-8 px-3 rounded-full bg-[var(--ps-surface)]/95 text-[var(--ps-text)] border border-[var(--ps-border)] shadow-lg backdrop-blur-md text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer hover:bg-[var(--ps-surface-alt)]"
                  >
                    <span className="tabular-nums">
                      {pndRouteMetrics.distanceKm.toFixed(1)} km · ~
                      {pndRouteMetrics.durationMin} min
                    </span>
                  </button>
                ) : pndPinTarget && !isPndPickerMode ? (
                  <div
                    data-testid="pnd-map-pin-banner"
                    style={
                      isFullscreenMap
                        ? { top: 'max(10px, env(safe-area-inset-top, 10px))' }
                        : undefined
                    }
                    className="pointer-events-auto absolute top-2.5 left-1/2 -translate-x-1/2 z-[28] max-w-[calc(100%-112px)] flex items-center gap-2 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 px-3 py-1.5 text-[11px] font-semibold text-[var(--ps-text)] shadow-xl backdrop-blur-md whitespace-nowrap"
                  >
                    <span
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-extrabold text-[hsl(var(--color-primary-foreground))] bg-theme-primary`}
                    >
                      {pndPinTarget === 'pickup' ? 'A' : 'B'}
                    </span>
                    <span className="truncate">
                      Tap map for{' '}
                      {pndPinTarget === 'pickup' ? 'Pickup' : 'Dropoff'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPndPinTarget(null);
                        if (!isSplitScreen) {
                          setMobileSheetState('expanded');
                        }
                      }}
                      className="ml-0.5 rounded-full bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] hover:opacity-80 shrink-0 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : null
              ) : !autoSearchArea &&
                  hasCameraMoved &&
                  !activeRouteTarget &&
                  !activeLiveNav &&
                  !activeTrackTarget &&
                  !isRoutePreviewActive ? (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={handleSearchThisArea}
                  data-testid="search-this-area-btn"
                  aria-label="Search this visible map area"
                  style={
                    isFullscreenMap
                      ? { top: 'max(10px, env(safe-area-inset-top, 10px))' }
                      : undefined
                  }
                  className="pointer-events-auto absolute top-2.5 left-1/2 -translate-x-1/2 z-[28] min-h-[38px] px-4 rounded-full bg-[var(--ps-surface)]/95 text-[var(--ps-text)] border border-[var(--ps-border)] shadow-lg backdrop-blur-md text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer hover:border-theme-primary/50 transition-colors"
                >
                  <Sparkles
                    className="w-3.5 h-3.5 text-theme-primary shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate tabular-nums">
                    Search this area
                    {liveAreaMatchCount > 0 ? ` (${liveAreaMatchCount})` : ''}
                  </span>
                </button>
              ) : null}
            </div>

            {/* Step 4F-B & B-26: Geolocation Status Notification Banner */}
            {locationStatus && (
              <div
                data-testid="location-status-banner"
                role="status"
                aria-live="polite"
                className={`absolute ${
                  (isPickNDropOpen
                    ? (!isPndPickerMode &&
                        mobileSheetState === 'collapsed' &&
                        Boolean(pndPickup && pndDropoff && pndRouteMetrics)) ||
                      (Boolean(pndPinTarget) && !isPndPickerMode)
                    : true)
                    ? 'top-14'
                    : 'top-2.5'
                } left-1/2 -translate-x-1/2 z-20 pointer-events-auto max-w-[calc(100vw-32px)] sm:max-w-md w-max px-3.5 py-2 rounded-xl text-xs shadow-xl backdrop-blur-md flex items-center gap-2.5 ${
                  locationStatus.type === 'success'
                    ? 'bg-emerald-950/90 text-emerald-100 border border-emerald-500/50'
                    : locationStatus.type === 'error'
                      ? 'bg-rose-950/90 text-rose-100 border border-rose-500/50'
                      : 'bg-[var(--ps-surface)]/95 text-[var(--ps-text)] border border-[var(--ps-border)]'
                }`}
              >
                {locationStatus.type === 'success' ? (
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span className="text-[11px] sm:text-xs leading-snug">
                  {locationStatus.message}
                </span>
                <button
                  type="button"
                  onClick={() => setLocationStatus(null)}
                  aria-label="Dismiss location status"
                  className="p-1 -mr-1 rounded-lg hover:bg-white/10 text-white/70 hover:text-white shrink-0 w-7 h-7 flex items-center justify-center"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* PART C: Floating Map Toolbar (hidden during Route Preview & Live Navigation) */}
            {!activeLiveNav && !activeRouteTarget && (
            <FloatingMapToolbar
              mapViewportRef={mapOverlayFrameRef}
              mapAppearance={cloudMapConfig.variant}
              onChangeMapAppearance={(variant) => setMapAppearance(variant)}
              baseMapType={cloudMapConfig.mapTypeId}
              onChangeBaseMapType={(style) => setMapStyle(style)}
              autoSearchArea={autoSearchArea}
              onToggleAutoSearchArea={toggleAutoSearchArea}
              is3DTilt={is3DTilt}
              onToggle3DTilt={() => setIs3DTilt((prev) => !prev)}
              useVectorStylePreview={useVectorStylePreview}
              onToggleVectorStylePreview={() =>
                setUseVectorStylePreview(!useVectorStylePreview)
              }
              onOpenCloudConfigModal={() => {
                setDraftPrimaryMapId(configuredMapId);
                setDraftLightMapId(configuredLightMapId);
                setDraftDarkMapId(configuredDarkMapId);
                setIsCloudStyleModalOpen(true);
              }}
              isDrawToolboxOpen={isDrawToolboxOpen}
              onToggleDrawToolbox={() =>
                setIsDrawToolboxOpen((prev) => !prev)
              }
              drawnShapesCount={drawnShapes.length}
              isFullscreenMap={isFullscreenMap}
              onToggleFullscreenMap={toggleFullscreenMap}
              onLocateMe={handleLocateMe}
              isLocating={isLocating}
              hasCustomDefaultCenter={Boolean(customDefaultCenter)}
              verifiedBoostedOnly={verifiedBoostedOnly}
              onToggleVerifiedBoostedOnly={() =>
                setVerifiedBoostedOnly((prev) => !prev)
              }
              selectedVertical={selectedVertical}
              hideOtherVerticalPins={hideOtherVerticalPins}
              onToggleHideOtherVerticalPins={() =>
                setHideOtherVerticalPins((prev) => !prev)
              }
              hideAllListingPins={hideAllListingPins}
              onToggleHideAllListingPins={() =>
                setHideAllListingPins((prev) => !prev)
              }
              showCustomUserMarkers={showCustomUserMarkers}
              onToggleShowCustomUserMarkers={() =>
                setShowCustomUserMarkers((prev) => !prev)
              }
              showCivicOnMap={showCivicOnMap}
              showCivicInList={showCivicInList}
              totalCivicPinsCount={totalCivicPinsCount}
              onChangeCivicVisibility={handleChangeCivicVisibility}
              activeVerticalAttributes={activeVerticalAttributes}
              onToggleVerticalAttribute={handleToggleVerticalAttribute}
              onLocateNearestEmergency={() => {
                const emergencyList = publishedListings.filter(
                  (l) =>
                    (l.is_civic_record ||
                      l.listing_vertical === 'public_civic') &&
                    (l.vertical_summary?.department_type ===
                      'emergency_medical' ||
                      l.vertical_summary?.is_24x7 === true)
                );
                if (emergencyList.length > 0) {
                  const sorted = [...emergencyList].sort(
                    (a, b) =>
                      calculateDistanceMeters(mapCenter, a.coordinates) -
                      calculateDistanceMeters(mapCenter, b.coordinates)
                  );
                  handleSelectListing(sorted[0].id);
                  handleCenterOnListing(sorted[0]);
                }
              }}
              mobileBottomOffsetClass={mobileToolbarBottomOffsetClass}
              mobileSheetState={mobileSheetState}
              isMobileLandscape={isMobileLandscape}
              isSplitScreen={activeLayoutProfile.isSplitScreen}
              hasSelectedListing={Boolean(selectedListing)}
              hasActivePolygonEdits={
                activeDrawTool !== 'none' ||
                inProgressPoints.length > 0 ||
                Boolean(selectedShapeId) ||
                (isRealEstateMode &&
                  Boolean(
                    selectedListing?.realEstateDetails?.boundaryPolygon?.length
                  ))
              }
              isHidden={!isHeaderVisible}
              isDesktopSidebarCollapsed={
                !isFullscreenMap && isSplitScreen && !isDesktopPanelOpen
              }
              onPositionChange={setMapToolbarPosition}
              layerMode={mapLayerMode}
              onChangeLayerMode={setMapLayerMode}
              showEssentialsOverlay={showEssentialsOverlay}
              onToggleEssentialsOverlay={() => setShowEssentialsOverlay((v) => !v)}
              onOpenFilterModal={() => setIsFilterModalOpen(true)}
              activeFilterCount={activeFilterCount}
              isPickNDropOpen={isPickNDropOpen}
              onTogglePickNDrop={() => {
                selectedListingIdBeforeActionRef.current = null;
                setSelectedListingId(null);
                setSummaryModalListing(null);
                setPanelMode('pick_n_drop');
                setIsDrawToolboxOpen(false);
                setActiveDrawTool('none');
                if (isFullscreenMap) {
                  setIsPndPickerMode(false);
                  setMobileSheetState('partial');
                  return;
                }
                if (isSplitScreen) {
                  setIsPndPickerMode(false);
                  updateDesktopPanelOpen(true);
                } else {
                  setIsPndPickerMode(false);
                  setMobileSheetState('expanded');
                }
              }}
            />
            )}

            {/* Pass V7 + v40-M3: Unified Fixed Top-Left Map Utility Stack (hidden during Route Preview & Live Navigation) */}
            {!activeLiveNav && !activeRouteTarget && (
            <div
              data-testid="map-top-right-utility-stack"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              style={
                isFullscreenMap
                  ? {
                      top: 'calc(max(10px, env(safe-area-inset-top, 10px)) + 48px)',
                    }
                  : undefined
              }
              className={`pointer-events-auto absolute left-2.5 sm:left-3 ${
                isHidden || isFullscreenMap ? 'top-14' : 'top-2.5 sm:top-3'
              } z-[28] w-11 sm:w-10 rounded-2xl bg-[var(--ps-surface)]/92 backdrop-blur-md border border-[var(--ps-border)] shadow-md flex flex-col items-center divide-y divide-[var(--ps-border)] overflow-hidden transition-[top] duration-300 ease-out`}
            >
              {/* 1. Fullscreen / Exit Fullscreen */}
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={toggleFullscreenMap}
                title={
                  isFullscreenMap
                    ? 'Exit full-screen map'
                    : 'Enter full-screen map'
                }
                aria-label={
                  isFullscreenMap
                    ? 'Exit full-screen map'
                    : 'Enter full-screen map'
                }
                aria-pressed={isFullscreenMap}
                data-testid="map-extracted-fullscreen-btn"
                className="w-11 h-11 sm:w-10 sm:h-9 flex items-center justify-center text-[var(--ps-text)] hover:text-[var(--ps-accent)] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                {isFullscreenMap ? (
                  <Minimize2 className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Maximize2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>

              {/* 2. Zoom In (+) */}
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => {
                  if (cameraDebounceRef.current) {
                    clearTimeout(cameraDebounceRef.current);
                    cameraDebounceRef.current = null;
                  }
                  suppressNextCameraMoveRef.current = true;
                  const nextZ = Math.min(18, Number((mapZoomLevel + 1).toFixed(1)));
                  const nextB = computeDefaultViewportBounds(mapCenter, nextZ);
                  setMapZoomLevel(nextZ);
                  setLiveViewportBounds(nextB);
                  setHasCameraMoved(true);
                  setZoomCommand({ targetZoom: nextZ, seq: Date.now() });
                  evaluateAutoSearchOnIdle({
                    center: mapCenter,
                    zoom: nextZ,
                    bounds: nextB,
                  });
                }}
                title="Zoom in"
                aria-label="Zoom in"
                data-testid="map-toolbar-zoom-in-btn"
                className="w-11 h-11 sm:w-10 sm:h-9 flex items-center justify-center text-[var(--ps-text)] hover:text-[var(--ps-accent)] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
              </button>

              {/* 3. Zoom Out (−) */}
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => {
                  if (cameraDebounceRef.current) {
                    clearTimeout(cameraDebounceRef.current);
                    cameraDebounceRef.current = null;
                  }
                  suppressNextCameraMoveRef.current = true;
                  const nextZ = Math.max(10, Number((mapZoomLevel - 1).toFixed(1)));
                  const nextB = computeDefaultViewportBounds(mapCenter, nextZ);
                  setMapZoomLevel(nextZ);
                  setLiveViewportBounds(nextB);
                  setHasCameraMoved(true);
                  setZoomCommand({ targetZoom: nextZ, seq: Date.now() });
                  evaluateAutoSearchOnIdle({
                    center: mapCenter,
                    zoom: nextZ,
                    bounds: nextB,
                  });
                }}
                title="Zoom out"
                aria-label="Zoom out"
                data-testid="map-toolbar-zoom-out-btn"
                className="w-11 h-11 sm:w-10 sm:h-9 flex items-center justify-center text-[var(--ps-text)] hover:text-[var(--ps-accent)] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <Minus className="w-4 h-4" aria-hidden="true" />
              </button>

              {/* 4. My Location (GPS) */}
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={handleLocateMe}
                disabled={isLocating}
                title="My Location (GPS)"
                aria-label="Center map on my current GPS location"
                data-testid="map-top-right-locate-btn"
                className={`w-11 h-11 sm:w-10 sm:h-9 flex items-center justify-center transition-colors cursor-pointer ${
                  isLocating
                    ? 'text-[var(--ps-accent)] bg-[var(--ps-accent)]/10 animate-pulse'
                    : userLocation
                      ? 'text-[var(--ps-accent)] hover:bg-black/5 dark:hover:bg-white/10'
                      : 'text-[var(--ps-text)] hover:text-[var(--ps-accent)] hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <LocateFixed
                  className={`w-4 h-4 ${isLocating ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
            )}

            {/* Pass V7: Compact Horizontal Corner-Docking Pick N Drop Handle (hidden during PnD, Route Preview & Live Navigation) */}
            {!isPickNDropOpen && !activeLiveNav && !activeRouteTarget && !isRoutePreviewActive && (
            <DraggablePickNDropHandle
              mapViewportRef={mapOverlayFrameRef}
              isOpen={isPickNDropOpen}
              hasActivePins={Boolean(pndPickup || pndDropoff)}
              stageLabel={
                !pndPickup
                  ? 'Pin Pickup (A)'
                  : !pndDropoff
                    ? 'Pin Dropoff (B)'
                    : pndActiveFareInr !== null
                      ? `Route Ready · ₹${pndActiveFareInr}`
                      : 'Route Ready'
              }
              isHeaderHiddenOrFullscreen={isHidden || isFullscreenMap}
              isDesktopSidebarCollapsed={
                !isFullscreenMap && isSplitScreen && !isDesktopPanelOpen
              }
              onClear={handleResetAndClosePickNDrop}
              onToggle={() => {
                const wasAlreadyOpen = false;
                selectedListingIdBeforeActionRef.current = null;
                setSelectedListingId(null);
                setSummaryModalListing(null);
                setActiveActionTarget(null);
                setBookingLiveSummary(null);
                bookingLiveSummaryRef.current = null;
                setPanelMode('pick_n_drop');
                setIsDrawToolboxOpen(false);
                setActiveDrawTool('none');

                // Clicking the PnD floating icon NEVER clears selections; it opens/expands the PnD interface
                if (isFullscreenMap) {
                  if (wasAlreadyOpen || (pndPickup && pndDropoff)) {
                    setIsPndPickerMode(false);
                    setMobileSheetState('partial');
                  } else {
                    setIsPndPickerMode(true);
                    const nextStep = !pndPickup ? 'pickup' : 'dropoff';
                    setPndPickerStep(nextStep);
                    setPndPinTarget(nextStep);
                  }
                  return;
                }

                if (wasAlreadyOpen || (pndPickup && pndDropoff)) {
                  setIsPndPickerMode(false);
                  if (isSplitScreen) {
                    updateDesktopPanelOpen(true);
                  } else {
                    setMobileSheetState('expanded');
                  }
                  return;
                }

                // Fresh open without both points set: activate A/B picker on mobile or open desktop drawer
                setIsPndPickerMode(true);
                const nextStep = !pndPickup ? 'pickup' : 'dropoff';
                setPndPickerStep(nextStep);
                setPndPinTarget(nextStep);
                if (isSplitScreen) {
                  updateDesktopPanelOpen(true);
                } else {
                  setMobileSheetState('collapsed');
                }
              }}
            />
            )}

            {/* PART D: Contextual Draw & Measure Toolbox (Inside Map Viewport) */}
            {!simpleMode && isDrawToolboxOpen && (
              <DrawMeasureToolbox
                activeTool={activeDrawTool}
                onSelectTool={(tool) => {
                  setActiveDrawTool(tool);
                  setInProgressPoints([]);
                }}
                draftPoints={inProgressPoints}
                circleRadiusDraft={circleRadiusDraft}
                onChangeCircleRadiusDraft={setCircleRadiusDraft}
                onFinishDraft={finishMultiPointDrawing}
                onCancelDraft={() => {
                  setInProgressPoints([]);
                  setActiveDrawTool('none');
                }}
                drawnShapes={drawnShapes}
                selectedShapeId={selectedShapeId}
                onSelectShape={setSelectedShapeId}
                onUpdateShape={handleUpdateShape}
                onDeleteShape={handleDeleteShape}
                onClearAllShapes={() => {
                  setDrawnShapes([]);
                  setSelectedShapeId(null);
                  setActiveSpatialFilterShapeId(null);
                  setInProgressPoints([]);
                }}
                activeSpatialFilterShapeId={activeSpatialFilterShapeId}
                onToggleSpatialFilterShape={setActiveSpatialFilterShapeId}
                canUndo={canUndoDrawing}
                canRedo={canRedoDrawing}
                onUndo={undoDrawnShapes}
                onRedo={redoDrawnShapes}
                areaUnit={areaUnit}
                onCloseToolbox={() => {
                  setIsDrawToolboxOpen(false);
                  setActiveDrawTool('none');
                  setInProgressPoints([]);
                }}
                onCenterOnShape={(shape) => {
                  const pt = shape.center || shape.coordinates[0];
                  if (pt) {
                    setMapCenter(pt);
                    setClusterExpansionTarget({
                      center: pt,
                      zoom: Math.max(15, mapZoomLevel),
                      bounds: liveViewportBounds || {
                        north: pt.lat + 0.005,
                        south: pt.lat - 0.005,
                        east: pt.lng + 0.005,
                        west: pt.lng - 0.005,
                      },
                      seq: Date.now(),
                    });
                  }
                }}
                canCreateListing={geometryCreationPermission.allowed}
                createPermissionReason={geometryCreationPermission.reason}
                onCreateListingFromShape={handleCreateListingFromShape}
                mapViewportRef={mapOverlayFrameRef}
                mapToolbarPosition={mapToolbarPosition}
                mobileBottomOffsetClass={mobileToolbarBottomOffsetClass}
                mobileSheetState={mobileSheetState}
                hasSelectedListing={Boolean(selectedListing)}
                hasActiveClusterSummary={Boolean(activeClusterSummary)}
                hasHoveredListingPreview={Boolean(
                  hoveredListing &&
                    hoveredListing.id !== selectedListingId &&
                    !activeClusterSummary
                )}
                hasCameraMoved={hasCameraMoved}
                isFullscreenMap={isFullscreenMap}
                isSplitScreen={isSplitScreen}
                isMobileLandscape={isMobileLandscape}
                onPositionChange={setDrawToolboxPosition}
              />
            )}

            {/* PART G: Individual Marker Hover / Focus Preview Card (Inside Map Viewport) */}
            {hoveredListing &&
              !selectedListing &&
              hoveredListing.id !== selectedListingId &&
              !activeClusterSummary && (
                <div
                  data-testid="marker-hover-preview"
                  className="hidden sm:flex absolute bottom-4 left-4 z-20 max-w-xs rounded-2xl bg-[var(--ps-surface)]/95 backdrop-blur-md border border-[var(--ps-border)] shadow-2xl p-2.5 items-center gap-2.5 pointer-events-none"
                >
                  {hoveredListing.listing_vertical !== 'real_estate' &&
                    hoveredListing.category !== 'real_estate' && (
                      <ListingThumbnail
                        src={hoveredListing.coverImage || undefined}
                        alt={hoveredListing.title}
                        category={hoveredListing.category}
                        className="w-14 h-14"
                      />
                    )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded bg-[var(--ps-surface-alt)] text-[var(--ps-accent)] truncate">
                        {isVehicleFleetListing(hoveredListing)
                          ? 'Vehicles & Fleet'
                          : CATEGORY_LABELS[hoveredListing.category] ||
                            String(hoveredListing.category || 'Listing')}
                      </span>
                      <span className="text-[10px] font-bold text-amber-500 tabular-nums shrink-0">
                        ★ {hoveredListing.rating}
                      </span>
                      {(() => {
                        const hp = printProfilesByListingId[hoveredListing.id];
                        if (!hp) return null;
                        if (hp.isFirstParty) {
                          return (
                            <span className="inline-flex items-center gap-0.5 rounded bg-theme-primary px-1.5 py-0.5 text-[9px] font-bold text-[hsl(var(--color-primary-foreground))] shrink-0">
                              <Printer className="h-2.5 w-2.5" />
                              <span>DD oodle Print</span>
                            </span>
                          );
                        }
                        if (
                          hp.hasActiveEntitlement &&
                          hp.isAcceptingOrders &&
                          !hp.isBusyPaused
                        ) {
                          return (
                            <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700 dark:text-emerald-300 shrink-0">
                              <Printer className="h-2.5 w-2.5" />
                              <span>Online Print</span>
                            </span>
                          );
                        }
                        return null;
                      })()}
                    </div>
                    <div className="text-xs font-bold text-[var(--ps-text)] truncate mt-0.5">
                      {hoveredListing.title}
                    </div>
                    <div className="text-[10px] text-[var(--ps-text-muted)] truncate">
                      {hoveredListing.locality}
                      {(() => {
                        // Safe label: never '₹0' (zero/missing/on-request → 'Price on Req' or hidden).
                        const hoverPriceLabel = getListingPriceLabel(hoveredListing);
                        return hoverPriceLabel ? ` · ${hoverPriceLabel}` : '';
                      })()}
                    </div>
                  </div>
                </div>
              )}

            {/* PART G: Dynamic Cluster Hover / Tap Summary Card (Inside Map Viewport) */}
            {activeClusterSummary && (
              <div
                data-testid="cluster-hover-summary"
                className={`absolute top-2.5 lg:top-auto lg:bottom-4 left-2.5 right-16 sm:right-auto sm:w-80 max-w-[calc(100%-76px)] sm:max-w-[calc(100%-76px)] ${
                  !activeLayoutProfile.isSplitScreen && !isFullscreenMap
                    ? mobileSheetState === 'expanded'
                      ? 'max-h-[calc(20%-12px)]'
                      : mobileSheetState === 'partial'
                        ? 'max-h-[calc(57%-18px)]'
                        : 'max-h-[calc(100%-104px)]'
                    : 'max-h-[calc(100%-24px)]'
                } overflow-y-auto overscroll-contain z-30 rounded-2xl bg-[var(--ps-surface)]/98 backdrop-blur-md border border-[var(--ps-border)] shadow-2xl p-3.5 space-y-2.5 text-xs pointer-events-auto`}
              >
                {(() => {
                  const summary = computeClusterSummary(
                    activeClusterSummary.items
                  );
                  return (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                          <span className="w-6 h-6 rounded-full bg-slate-900 text-white text-[11px] font-bold flex items-center justify-center">
                            {summary.count}
                          </span>
                          <span>Cluster Summary ({summary.count} Listings)</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveClusterSummary(null)}
                          aria-label="Close cluster summary"
                          className="w-7 h-7 flex items-center justify-center p-1 rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Category Breakdown */}
                      <div className="flex flex-wrap gap-1">
                        {(
                          Object.entries(summary.categoryBreakdown) as Array<
                            [ListingCategory, number]
                          >
                        )
                          .filter(([, cnt]) => cnt > 0)
                          .map(([cat, cnt]) => (
                            <span
                              key={cat}
                              className="px-2 py-0.5 rounded-md bg-[var(--ps-surface-alt)] text-[var(--ps-text)] text-[10px] font-semibold border border-[var(--ps-border)]"
                            >
                              {CATEGORY_LABELS[cat] || String(cat || 'Listing')}:{' '}
                              {cnt}
                            </span>
                          ))}
                      </div>

                      {/* 3 Representative Listing Names */}
                      <div className="space-y-1">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Representative Listings:
                        </div>
                        <ul className="space-y-0.5 text-[11px] font-medium text-[var(--ps-text)]">
                          {summary.representativeNames.map((name, i) => (
                            <li key={i} className="truncate">
                              • {name}
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Relevant Price Range */}
                      {summary.priceRangeLabel && (
                        <div className="pt-1.5 border-t border-[var(--ps-border)] flex items-center justify-between text-[11px]">
                          <span className="text-[var(--ps-text-muted)]">
                            Price Range:
                          </span>
                          <span className="font-bold text-[var(--ps-text)] tabular-nums">
                            {summary.priceRangeLabel}
                          </span>
                        </div>
                      )}

                      {/* Explicit Zoom Into Cluster Action */}
                      <button
                        type="button"
                        onClick={() =>
                          handleClusterActivate(activeClusterSummary, true)
                        }
                        data-testid="zoom-into-cluster-btn"
                        className="w-full h-9 py-1.5 px-3 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold hover:opacity-95 flex items-center justify-center gap-1.5"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                        <span>Zoom into cluster</span>
                      </button>
                    </>
                  );
                })()}
              </div>
            )}
            </motion.div>

            {/* GOOGLE MAPS OR VECTOR CLOUD STYLE MAP RENDERER (v42g Dual-Engine Auto-Rotate Stage) */}
            {(() => {
              const isNativeVectorRotatable = Boolean(
                activeLiveNav &&
                  apiKeyAvailable &&
                  !useVectorStylePreview &&
                  liveNavVectorRotateSupported &&
                  cloudMapConfig.mapTypeId === 'roadmap'
              );
              const useCssStageRotate = Boolean(
                activeLiveNav && !isNativeVectorRotatable
              );
              const cssStageTransform =
                useCssStageRotate && liveNavCameraMode === 'follow_heading'
                  ? `translate(-50%, -50%) translateY(${is3dNav ? '10vh' : '15vh'}) perspective(1000px) rotateX(${is3dNav ? 42 : 0}deg) scale(${is3dNav ? 1.48 : 1}) rotate(${-liveNavHeading}deg)`
                  : 'translate(-50%, -50%) translateY(0vh) perspective(1000px) rotateX(0deg) scale(1) rotate(0deg)';
              return (
            <div
              data-testid={activeLiveNav ? 'live-nav-map-stage' : undefined}
              data-nav-engine={
                activeLiveNav
                  ? isNativeVectorRotatable
                    ? 'vector_native'
                    : 'css_stage'
                  : undefined
              }
              data-stage-heading={
                activeLiveNav ? String(Math.round(liveNavHeading)) : undefined
              }
              data-stage-3d={
                activeLiveNav ? (is3dNav ? 'true' : 'false') : undefined
              }
              style={
                useCssStageRotate
                  ? {
                      position: 'absolute',
                      left: '50%',
                      top: '50%',
                      width: '220vmax',
                      height: '220vmax',
                      transform: cssStageTransform,
                      transformOrigin: 'center center',
                      transition:
                        liveNavCameraMode === 'follow_heading'
                          ? 'transform 260ms ease-out'
                          : 'transform 280ms ease-out',
                      willChange: 'transform',
                    }
                  : undefined
              }
              className={`${useCssStageRotate ? '' : 'w-full h-full'} ${
                !activeLiveNav && !isSplitScreen && !(isPickNDropOpen && isPndPickerMode)
                  ? isFullscreenMap
                    ? 'pb-[calc(52px+env(safe-area-inset-bottom,0px))]'
                    : 'pb-[60px]'
                  : ''
              }`}
            >
            {apiKeyAvailable && !useVectorStylePreview ? (
              <GoogleMap
                key={`explore-gmap-${activeMapId ? `cloud-${activeMapId}` : 'dd-styled'}-${cloudMapConfig.variant}`}
                defaultCenter={effectiveDefaultCenter}
                defaultZoom={14}
                mapId={activeMapId}
                styles={cloudMapConfig.clientStyles}
                mapTypeId={cloudMapConfig.mapTypeId}
                colorScheme={undefined}
                backgroundColor={cloudMapConfig.backgroundColor}
                gestureHandling="greedy"
                disableDefaultUI={true}
                zoomControl={false}
                mapTypeControl={false}
                streetViewControl={false}
                fullscreenControl={false}
                rotateControl={false}
                mapTypeControlOptions={{
                  position:
                    typeof google !== 'undefined' &&
                    google.maps?.ControlPosition
                      ? google.maps.ControlPosition.TOP_RIGHT
                      : (3 as google.maps.ControlPosition),
                }}
                clickableIcons={false}
                keyboardShortcuts={false}
                controlSize={28}
                internalUsageAttributionIds={[
                  'gmp_mcp_codeassist_v1_aistudio',
                ]}
                onClick={(e) => {
                  if (suppressNextMapClickAfterLongPressRef.current) return;
                  if (
                    (activeDrawTool !== 'none' ||
                      (isPickNDropOpen && pndPinTarget !== null)) &&
                    e.detail.latLng
                  ) {
                    handleMapClickLatLng({
                      lat: e.detail.latLng.lat,
                      lng: e.detail.latLng.lng,
                    });
                  }
                }}
                className="w-full h-full"
              >
                <ExploreGoogleMapRefBridge
                  mapRef={exploreGoogleMapRef}
                  clientStyles={
                    cloudMapConfig.useClientStyles
                      ? cloudMapConfig.clientStyles
                      : null
                  }
                />
                <MapGeometryAndViewportSync
                  selectedListing={selectedListing}
                  isRealEstateMode={isRealEstateMode}
                  filteredListings={filteredHubListings}
                  onSelectListing={handleSelectListing}
                  drawnShapes={drawnShapes}
                  inProgressPoints={inProgressPoints}
                  selectedShapeId={selectedShapeId}
                  onSelectShape={setSelectedShapeId}
                  onViewportChange={handleViewportSync}
                  recenterTrigger={recenterTrigger}
                  defaultCenter={effectiveDefaultCenter}
                  isDesktopPanelOpen={!isFullscreenMap && isDesktopPanelOpen}
                  layoutResizeKey={`${activeLayoutProfile.profile}-${effectiveListingSplitPct}-${viewportDims.width}x${viewportDims.height}-${isFullscreenMap ? 'fs' : 'norm'}-${mobileSheetState}`}
                  clusterExpansionTarget={clusterExpansionTarget}
                  zoomCommand={zoomCommand}
                  onMapActivityStatusChange={setUniversalMapStatus}
                  onMapDragPanVisibilityChange={handleSetHeaderVisible}
                  suppressNextIdleRef={suppressNextIdleRef}
                  onDebouncedMapIdle={handleExploreDebouncedMapIdle}
                  onLayoutResizeBoundsSync={handleLayoutResizeBoundsSync}
                  activeZoomPolygonIds={activeZoomPolygonIds}
                />

                {/* Step 4F-D2 & Phase 25-B: Zillow-Emulation Real Estate Mode Price Bubbles on Property Polygons */}
                {!activeLiveNav && realEstatePolygonLabelMarkers}

                {/* Phase 63-B: Active Vehicle Rental Stand Hub Pins */}
                {!activeLiveNav && vehicleStandMarkers}

                {/* In-progress draft vertices for Line, Polygon, or Rectangle */}
                {!activeLiveNav && draftVertexMarkers}

                {/* Custom User-Drawn Point Markers (Draggable & Visually Distinct) */}
                {!activeLiveNav && customPointMarkers}

                {/* Standard Point Markers with Dynamic Geospatial Clustering (Zillow Price Bubbles in Real Estate Mode) */}
                {!activeLiveNav && !isRoutePreviewActive && (
                <ClusteredListingMarkers
                  listings={hideAllListingPins ? [] : clusteredMapListings}
                  selectedListing={selectedClusterMarkerListing}
                  selectedListingId={selectedListingId}
                  hoveredListingId={hoveredListingId}
                  isRealEstateMode={isRealEstateMode}
                  printProfilesByListingId={printProfilesByListingId}
                  categoriesById={categoriesById}
                  onSelectListing={handleSelectListing}
                  onHoverListing={setHoveredListingId}
                  onLongPressListing={handleLongPressListing}
                  suppressedListingIds={suppressedPointMarkerIds}
                  hasValidMapId={hasValidMapId}
                  layoutResizeKey={`${activeLayoutProfile.profile}-${isFullscreenMap ? 'fs' : 'norm'}-${mobileSheetState}`}
                />
                )}

                {/* Phase 17 & 25-B: Pulsing "You Are Here" User Location Marker (hidden during Live Navigation) */}
                {userLocation && !activeLiveNav && (
                  <YouAreHereMarker
                    position={userLocation}
                    hasValidMapId={hasValidMapId}
                  />
                )}
                {activeRouteTarget && !activeLiveNav && !activeTrackTarget && (
                  <RouteRenderer
                    origin={userLocation}
                    destination={activeRouteTarget.coordinates}
                    destinationTitle={activeRouteTarget.title}
                    mapCenter={mapCenter}
                    isSettingOrigin={isSettingManualOrigin}
                    onSetOriginHere={(originCoords) => {
                      setUserLocation(originCoords);
                      setIsSettingManualOrigin(false);
                    }}
                    onCancelSetOrigin={() => {
                      setIsSettingManualOrigin(false);
                      setActiveRouteTarget(null);
                      setActiveRouteEstimate(null);
                      pendingRouteListingRef.current = null;
                    }}
                    onClearRoute={() => {
                      setIsSettingManualOrigin(false);
                      setActiveRouteTarget(null);
                      setActiveRouteEstimate(null);
                      pendingRouteListingRef.current = null;
                    }}
                    onRouteCalculated={setActiveRouteEstimate}
                    onBookPickNDropForRoute={handleBookPickNDropForRoute}
                    onStartNavigation={handleStartLiveNavigation}
                    enableLiveNavigation={enableLiveNavigation}
                  />
                )}
                {activeLiveNav && liveNavPosition && (
                  <LiveNavigationMapLayer
                    session={activeLiveNav}
                    livePosition={liveNavPosition}
                    liveHeading={liveNavHeading}
                    accuracyMeters={liveNavAccuracyM}
                    cameraMode={liveNavCameraMode}
                    is3dNav={is3dNav}
                    isNativeVectorRotatable={isNativeVectorRotatable}
                    onUserPanAway={() => {
                      setLiveNavFollow(false);
                      setLiveNavCameraMode('free_camera');
                    }}
                    onSessionUpdate={setActiveLiveNav}
                    onRerouteStateChange={setLiveNavRerouting}
                    onVectorRotateSupportChange={setLiveNavVectorRotateSupported}
                  />
                )}
                {activeTrackTarget && activeTrackPayload && (
                  <LiveTrackingMapLayer tracking={activeTrackPayload} />
                )}
                {isRoutePreviewActive && <ExploreRouteMapLayer />}
                {/* Persistent Real Estate Plot Polygons + Smooth Pill <-> Embedded Label Morph + High-Zoom Edge Chips */}
                {!activeLiveNav && !isRoutePreviewActive && (
                <RealEstateZoomPolygonsLayer
                  listings={hideAllListingPins ? [] : filteredHubListings}
                  selectedListingId={selectedListingId}
                  hoveredListingId={hoveredListingId}
                  areaUnit={areaUnit}
                  onSelectListing={handleSelectListing}
                  onHoverListing={setHoveredListingId}
                  onVisiblePolygonIdsChange={handleVisibleZoomPolygonIdsChange}
                  hasValidMapId={hasValidMapId}
                />
                )}
                <MapLayerModeController
                  mode={mapLayerMode}
                  baseMapType={cloudMapConfig.mapTypeId}
                  isRealEstate={isRealEstateMode || selectedVertical === 'real_estate'}
                  is3DTilt={is3DTilt}
                  suppressTilt={Boolean(activeLiveNav)}
                />
                {!activeLiveNav && !isRoutePreviewActive && (
                <RealEstateEssentialsOverlayLayer
                  listings={activeDirectoryListings}
                  enabled={
                    showEssentialsOverlay &&
                    (isRealEstateMode || selectedVertical === 'real_estate')
                  }
                  onSelectListing={handleSelectListing}
                />
                )}

                {(((isPickNDropOpen || isJourneyStudioOpen) &&
                  (pndPickup || pndDropoff)) ||
                  (showCustomUserMarkers && customMapMarkers.length > 0)) && (
                  <PickNDropRouteLayer
                    hasValidMapId={hasValidMapId}
                    pickup={
                      isPickNDropOpen || isJourneyStudioOpen ? pndPickup : null
                    }
                    dropoff={
                      isPickNDropOpen || isJourneyStudioOpen ? pndDropoff : null
                    }
                    isTwoWay={pndTripType === 'two_way'}
                    travelMode={journeyTravelMode}
                    topOffsetPx={
                      isHeaderVisible && !isFullscreenMap
                        ? headerHeight + 12
                        : isFullscreenMap
                          ? 60
                          : 12
                    }
                    activeEditingTarget={
                      isPndPickerMode && pndPickerStep !== 'ready'
                        ? pndPickerStep
                        : null
                    }
                    retrySeq={pndRouteRetrySeq}
                    onProgrammaticCameraMove={handlePndRouteCameraMove}
                    onSelectMarker={(target) => {
                      setIsJourneyStudioOpen(false);
                      setPanelMode('pick_n_drop');
                      setIsPndPickerMode(true);
                      setPndPickerStep(target);
                      setPndPinTarget(target);
                      const existing =
                        target === 'pickup' ? pndPickup : pndDropoff;
                      if (existing && exploreGoogleMapRef.current) {
                        suppressNextIdleRef.current = true;
                        exploreGoogleMapRef.current.panTo({
                          lat: existing.lat,
                          lng: existing.lng,
                        });
                      }
                    }}
                    bottomPaddingPx={
                      !isSplitScreen &&
                      panelMode === 'pick_n_drop' &&
                      !isPndPickerMode &&
                      mobileSheetState === 'partial'
                        ? Math.round((viewportDims.height || 720) * 0.5)
                        : 140
                    }
                    onMovePickup={handleMovePickup}
                    onMoveDropoff={handleMoveDropoff}
                    customMarkers={customMapMarkers}
                    showCustomMarkers={showCustomUserMarkers}
                    onMoveCustomMarker={handleMoveCustomMarker}
                    onRemoveCustomMarker={handleRemoveCustomMarker}
                    onRouteMetrics={setPndRouteMetrics}
                    onRouteSteps={setJourneySteps}
                    onRoutingStateChange={handlePndRoutingStateChange}
                    onRetryRoute={handleRetryPndRoute}
                  />
                )}
              </GoogleMap>
            ) : (
              <>
                <InteractiveVectorMap
                  listings={unclusteredListings}
                  clusters={clusters}
                  selectedListing={selectedListing}
                  hoveredListingId={hoveredListingId}
                  printProfilesByListingId={printProfilesByListingId}
                  categoriesById={categoriesById}
                  onSelectListing={handleSelectListing}
                  onHoverListing={setHoveredListingId}
                  onClusterClick={(items) => {
                    const matchedCluster = clusters.find(
                      (c) => c.items === items
                    ) || {
                      id: 'cluster-tap',
                      center: items[0]?.coordinates || CHURACHANDPUR_SAMPLE_CENTER,
                      items,
                    };
                    handleClusterActivate(matchedCluster);
                  }}
                  onHoverCluster={(c) => {
                    if (
                      c &&
                      typeof window !== 'undefined' &&
                      window.innerWidth >= 1024
                    ) {
                      setActiveClusterSummary(c);
                    }
                  }}
                  mapStyle={mapStyle}
                  mapAppearance={cloudMapConfig.variant}
                  center={mapCenter}
                  zoom={mapZoomLevel}
                  onCameraChange={(c, z, b) => handleViewportSync(b, c, z)}
                  onViewportChange={handleBoundsOnlySync}
                  onMapIdle={(c, z, b) => {
                    handleViewportSync(b, c, z, true);
                    evaluateAutoSearchOnIdle({ center: c, zoom: z, bounds: b });
                  }}
                  drawnShapes={drawnShapes}
                  inProgressPoints={inProgressPoints}
                  selectedShapeId={selectedShapeId}
                  onSelectShape={(id) => {
                    setSelectedShapeId(id);
                    setIsDrawToolboxOpen(true);
                  }}
                  onMapClickLatLng={handleMapClickLatLng}
                  recenterTrigger={recenterTrigger}
                  isRealEstateMode={isRealEstateMode}
                  realEstateListings={filteredListings}
                  areaUnit={areaUnit}
                  hasActivePolygonEdits={
                    activeDrawTool !== 'none' ||
                    inProgressPoints.length > 0 ||
                    Boolean(selectedShapeId) ||
                    (isRealEstateMode &&
                      Boolean(
                        selectedListing?.realEstateDetails?.boundaryPolygon
                          ?.length
                      ))
                  }
                  onTogglePolygonEditTools={() =>
                    setIsDrawToolboxOpen((prev) => !prev)
                  }
                  routeOrigin={
                    isPickNDropOpen && pndPickup
                      ? { lat: pndPickup.lat, lng: pndPickup.lng }
                      : userLocation
                  }
                  routeDestination={
                    isPickNDropOpen && pndDropoff
                      ? { lat: pndDropoff.lat, lng: pndDropoff.lng }
                      : activeRouteTarget?.coordinates || null
                  }
                  highlightPolygon={
                    selectedListing?.category === 'real_estate' &&
                    selectedListing.realEstateDetails &&
                    shouldShowPlotAndBoundary(
                      selectedListing.realEstateDetails.propertyType,
                      selectedListing.realEstateDetails.hasAssociatedPlot
                    )
                      ? selectedListing.realEstateDetails.boundaryPolygon
                      : undefined
                  }
                  showPolygon={true}
                  hideBuiltInControls={true}
                  defaultCenter={effectiveDefaultCenter}
                  isNavigating={Boolean(activeLiveNav)}
                  isRoutePreview={Boolean(activeRouteTarget && !activeLiveNav)}
                  liveNavPath={activeLiveNav?.path ?? []}
                  liveNavPosition={liveNavPosition}
                  liveNavDestination={activeLiveNav?.destination ?? null}
                  liveNavHeading={liveNavHeading}
                  liveNavCameraMode={liveNavCameraMode}
                  onUserPanStart={() => {
                    if (liveNavCameraMode !== 'free_camera') {
                      setLiveNavFollow(false);
                      setLiveNavCameraMode('free_camera');
                    }
                  }}
                />
                {activeRouteTarget && !activeLiveNav && !activeTrackTarget && (
                  <RouteRenderer
                    origin={userLocation}
                    destination={activeRouteTarget.coordinates}
                    destinationTitle={activeRouteTarget.title}
                    mapCenter={mapCenter}
                    isSettingOrigin={isSettingManualOrigin}
                    onSetOriginHere={(originCoords) => {
                      setUserLocation(originCoords);
                      setIsSettingManualOrigin(false);
                    }}
                    onCancelSetOrigin={() => {
                      setIsSettingManualOrigin(false);
                      setActiveRouteTarget(null);
                      setActiveRouteEstimate(null);
                      pendingRouteListingRef.current = null;
                    }}
                    onClearRoute={() => {
                      setIsSettingManualOrigin(false);
                      setActiveRouteTarget(null);
                      setActiveRouteEstimate(null);
                      pendingRouteListingRef.current = null;
                    }}
                    onRouteCalculated={setActiveRouteEstimate}
                    onBookPickNDropForRoute={handleBookPickNDropForRoute}
                    onStartNavigation={handleStartLiveNavigation}
                    enableLiveNavigation={enableLiveNavigation}
                  />
                )}
              </>
            )}
            </div>
              );
            })()}

            {/* v42g: Full-Bleed Dual-Engine Cockpit Live Navigation HUD */}
            {enableLiveNavigation && activeLiveNav && liveNavPosition && (
              <LiveNavigationHud
                session={activeLiveNav}
                livePosition={liveNavPosition}
                liveHeading={liveNavHeading}
                liveSpeedKmh={liveNavSpeedKmh}
                cameraMode={liveNavCameraMode}
                is3dNav={is3dNav}
                useCssStagePuck={
                  !(
                    apiKeyAvailable &&
                    !useVectorStylePreview &&
                    liveNavVectorRotateSupported &&
                    cloudMapConfig.mapTypeId === 'roadmap'
                  )
                }
                currentMapStyle={
                  (cloudMapConfig.mapTypeId === 'satellite' ||
                  cloudMapConfig.mapTypeId === 'hybrid'
                    ? cloudMapConfig.mapTypeId
                    : 'roadmap') as NavMapStyleId
                }
                recalculating={liveNavRerouting}
                gpsWarning={liveNavGpsWarning}
                onRecenter={() => {
                  setLiveNavFollow(true);
                  setLiveNavCameraMode('follow_heading');
                }}
                onToggleOverview={() =>
                  setLiveNavCameraMode((prev) =>
                    prev === 'overview' ? 'follow_heading' : 'overview'
                  )
                }
                onToggle3dNav={handleToggle3dNav}
                onSelectMapStyle={(style) => {
                  if (style === 'roadmap') {
                    setMapStyle(cloudMapConfig.variant === 'dark' ? 'dark' : 'roadmap');
                  } else {
                    setMapStyle(style);
                  }
                }}
                onChangeTravelMode={handleChangeLiveNavTravelMode}
                onExit={handleExitLiveNavigation}
                onTelemetrySnapshot={handleLiveNavTelemetrySnap}
              />
            )}

            {/* v42c: Uber-Style Live Vehicle / Delivery Tracker Overlay */}
            {enableLiveTracking && activeTrackTarget && !activeLiveNav && (
              <LiveTrackingOverlay
                entityType={activeTrackTarget.entityType}
                entityId={activeTrackTarget.entityId}
                onDataChange={setActiveTrackPayload}
                onClose={() => {
                  setActiveTrackTarget(null);
                  setActiveTrackPayload(null);
                }}
              />
            )}

            {/* ===============================================================
                STEP 4A: UNIFIED FLOATING SELECTED LISTING OVERLAY
                Hidden whenever PnD/Action is open or list sheet is expanded;
                clears collapsed fullscreen pill on portrait screens.
               =============================================================== */}
            {!isPickNDropOpen &&
              !isActionOpen &&
              !isRoutePreviewActive &&
              !isUnifiedSheetExpanded &&
              selectedListing &&
              selectedOverlayLayout.shouldRenderFloatingOverlay && (
                <div
                  data-testid="floating-selected-listing-overlay"
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  className={`absolute ${selectedOverlayLayout.positionClasses} z-30 pointer-events-auto ps-animate-in-card`}
                >
                  {isVehicleFleetListing(selectedListing) ? (
                    (() => {
                      const extSel = selectedListing as ExploreDirectoryListing;
                      const veh = extSel.vehicleData;
                      const isStandCluster = selectedListing.id.startsWith('stand:');
                      const cleanTitle =
                        splitSamplePrefix(selectedListing.title).title ||
                        selectedListing.title;
                      const rawThumb =
                        veh?.thumbnail_url ||
                        selectedListing.coverImage ||
                        undefined;
                      const safeThumb = rawThumb
                        ? resolveRemoteMediaUrl(rawThumb) || undefined
                        : undefined;
                      const standLabel =
                        veh?.stand_locality ||
                        selectedListing.locality ||
                        activeHubName;
                      const rateLabel = isStandCluster
                        ? extSel.price && Number(extSel.price) > 0
                          ? `From ₹${Math.round(Number(extSel.price)).toLocaleString('en-IN')}`
                          : 'Shared Stand'
                        : veh
                          ? formatVehicleRateShort(veh)
                          : 'View rates';
                      const categoryLabel = isStandCluster
                        ? 'Shared Stand'
                        : veh
                          ? veh.resolvedCategoryLabel ||
                            humanizeExploreVehicleCategory(veh, vehicleCategoryNameById)
                          : 'Fleet Vehicle';
                      const modePillLabel =
                        !isStandCluster && veh
                          ? veh.booking_mode === 'per_seat'
                            ? 'Per-Seat Scheduled'
                            : veh.booking_mode === 'both'
                              ? 'Scheduled & Charter'
                              : 'Private Charter'
                          : null;
                      const isVehVerified = Boolean(
                        veh?.is_verified ??
                          selectedListing.verificationStatus === 'verified_demo'
                      );
                      const detailHref =
                        extSel.detailHref ||
                        `/vehicles/${encodeURIComponent(selectedListing.id)}`;

                      const liveRouteId = !isStandCluster ? veh?.liveRouteId || null : null;
                      const isCharterOnly = Boolean(
                        !isStandCluster &&
                          veh &&
                          String(veh.booking_mode || '').toLowerCase() === 'full_vehicle'
                      );

                      return (
                        <SelectedVehiclePreviewCard
                          title={cleanTitle}
                          categoryLabel={categoryLabel}
                          standLabel={standLabel}
                          rateLabel={rateLabel}
                          modePillLabel={modePillLabel}
                          routeLine={isStandCluster ? null : veh?.liveCorridorLabel || null}
                          routeDistanceKm={
                            isStandCluster ? null : veh?.liveRouteDistanceKm ?? null
                          }
                          nextDepartureLabel={
                            isStandCluster ? null : veh?.nextDepartureLabel || null
                          }
                          openSeatsCount={isStandCluster ? null : veh?.openSeatsCount ?? null}
                          homePickupEnabled={isStandCluster ? false : Boolean(veh?.homePickupEnabled)}
                          thumbnailUrl={safeThumb}
                          isVerified={isVehVerified}
                          isCharterOnly={isCharterOnly}
                          detailHref={detailHref}
                          isStandCluster={isStandCluster}
                          onBookSeats={
                            !isStandCluster && !isCharterOnly && veh?.nextScheduleId
                              ? () => void handleOpenInPlaceBusBooking(veh.nextScheduleId!)
                              : undefined
                          }
                          onShowRoute={
                            liveRouteId && veh?.id
                              ? () => {
                                  router.replace(
                                    `/explore?showRoute=${encodeURIComponent(liveRouteId)}&vehicle=${encodeURIComponent(veh.id)}`,
                                    { scroll: false }
                                  );
                                }
                              : undefined
                          }
                          onOpenStandDrawer={
                            isStandCluster
                              ? () => {
                                  const cluster = standClustersByIdRef.current.get(
                                    selectedListing.id
                                  );
                                  if (cluster) setActiveStandDrawer(cluster);
                                }
                              : undefined
                          }
                          onDirections={() =>
                            handleGetDirectionsToListing(selectedListing)
                          }
                          onClearSelection={handleClearSelection}
                        />
                      );
                    })()
                  ) : (
                    <SelectedListingCard
                      listing={selectedListing}
                      printProfile={
                        printProfilesByListingId[selectedListing.id] ?? null
                      }
                      isSaved={savedListingIds.includes(selectedListing.id)}
                      onToggleSave={() => toggleSavedListing(selectedListing.id)}
                      variant="mobile-overlay"
                      isLoadingDetails={isLoadingSelectedDetails}
                      onClearSelection={handleClearSelection}
                      onZoomToItem={() => handleZoomToItem(selectedListing)}
                      onGetDirections={handleGetDirectionsToListing}
                      routeEstimate={
                        activeRouteTarget?.id === selectedListing.id
                          ? activeRouteEstimate
                          : null
                      }
                      onExpandDetails={() => {
                        if (isVehicleFleetListing(selectedListing)) {
                          navigateToVehicleDetail(selectedListing.id);
                          return;
                        }
                        if (
                          typeof document !== 'undefined' &&
                          document.fullscreenElement
                        ) {
                          void document.exitFullscreen?.().catch(() => {});
                        }
                        setSummaryModalListing(selectedListing);
                      }}
                      onOpenBooking={(target) => {
                        if (isVehicleFleetListing(target)) {
                          navigateToVehicleDetail(target.id);
                          return;
                        }
                        const cleanTitle =
                          splitSamplePrefix(target.title).title || target.title;
                        handleOpenExploreBooking({
                          listingId: target.id,
                          listingTitle: cleanTitle,
                          listingVertical:
                            target.listing_vertical ||
                            resolveListingVertical(
                              target,
                              Boolean(printProfilesByListingId[target.id])
                            ),
                          initialMode: target.booking_mode || null,
                        });
                      }}
                      onOpenFullPage={(id) => {
                        if (isVehicleId(id)) {
                          navigateToVehicleDetail(id);
                          return;
                        }
                        onOpenFullDetailPage(id);
                      }}
                      showReopenSidebarAction={
                        selectedOverlayLayout.showReopenSidebarAction
                      }
                      onReopenDesktopSidebar={() => updateDesktopPanelOpen(true)}
                    />
                  )}
                </div>
              )}

            {/* Split-Screen Subtle Minimal Window Edge Tab when Contextual Panel is Collapsed */}
            {!isFullscreenMap && isSplitScreen && !isDesktopPanelOpen && (
              <motion.button
                type="button"
                initial={false}
                animate={{
                  top: (isHeaderVisible ? headerHeight : 0) + 12,
                }}
                transition={{ duration: 0.3, ease: 'easeOut' }}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => updateDesktopPanelOpen(true)}
                aria-label="Expand contextual listing panel"
                title="Expand Contextual Listing Panel"
                data-testid="desktop-sidebar-expand-edge-btn"
                className="inline-flex h-8 items-center gap-1.5 absolute right-3 z-30 px-2.5 rounded-lg bg-[var(--ps-surface)]/95 backdrop-blur-md border border-[var(--ps-border)] shadow-md text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface)] transition-colors cursor-pointer"
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    panelMode === 'pick_n_drop' || panelMode === 'action'
                      ? 'bg-emerald-500'
                      : 'bg-sky-500/80'
                  }`}
                />
                <PanelRightOpen className="w-3.5 h-3.5 stroke-[1.5]" />
                <span className="tabular-nums">
                  {panelMode === 'pick_n_drop'
                    ? 'Pick N Drop'
                    : panelMode === 'action'
                      ? activeActionSubtitle
                      : `(${filteredListings.length})`}
                </span>
              </motion.button>
            )}
          </div>

          {/* Interactive Split-Screen Resize Handle */}
          {!isFullscreenMap && isSplitScreen && isDesktopPanelOpen && (
            <div
              key="split-screen-resize-handle"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize map and listing panel split"
              aria-valuenow={splitDividerAriaMetrics.valueNow}
              aria-valuemin={splitDividerAriaMetrics.valueMin}
              aria-valuemax={splitDividerAriaMetrics.valueMax}
              aria-valuetext={splitDividerAriaMetrics.valueText}
              data-map-split-pct={splitDividerAriaMetrics.valueNow}
              data-listing-split-pct={splitDividerAriaMetrics.listingPct}
              tabIndex={0}
              title="Drag to resize map and listing split (Double-click to reset default proportions)"
              data-testid="split-screen-resize-handle"
              onPointerDown={handleResizeSplitStart}
              onKeyDown={handleResizeSplitKeyDown}
              onDoubleClick={() => {
                suppressNextCameraMoveRef.current = true;
                updateCustomSplitForProfile(
                  activeLayoutProfile.profile,
                  activeLayoutProfile.defaultListingSplitPct
                );
              }}
              className={`w-2 shrink-0 bg-[var(--ps-surface-alt)]/60 hover:bg-[var(--ps-accent)]/20 border-l border-[var(--ps-border)] cursor-col-resize flex flex-col items-center justify-center z-20 transition-colors select-none touch-none ${
                isResizingSplit ? 'bg-[var(--ps-accent)]/30' : ''
              }`}
            >
              <GripVertical className="w-3 h-3 text-[var(--ps-text-muted)]/60" />
            </div>
          )}

          {/* ONE UNIFIED EXPLORE SHEET (stays mounted across normal <-> fullscreen and list <-> pnd <-> action) */}
          <ExploreUnifiedSheet
            key="explore-unified-sheet"
            isActiveView={
              isActiveView &&
              !activeLiveNav &&
              !activeTrackTarget &&
              !activeRouteTarget &&
              !isRoutePreviewActive
            }
            presentation={
              isFullscreenMap
                ? 'fullscreen-floating'
                : isSplitScreen
                  ? 'sidebar'
                  : 'drawer'
            }
            mode={
              panelMode === 'pick_n_drop'
                ? 'pnd'
                : panelMode === 'action'
                  ? 'action'
                  : 'list'
            }
            sheetSize={
              mobileSheetState === 'partial' ? 'half' : mobileSheetState
            }
            onChangeSheetSize={(nextSize: ExploreSheetSize) => {
              setActiveClusterSummary(null);
              if (!isFullscreenMap && isSplitScreen) {
                if (nextSize === 'collapsed') {
                  updateDesktopPanelOpen(false);
                } else {
                  updateDesktopPanelOpen(true);
                  setMobileSheetState(
                    nextSize === 'half' ? 'partial' : 'expanded'
                  );
                }
              } else {
                setMobileSheetState(
                  nextSize === 'half' ? 'partial' : nextSize
                );
              }
            }}
            isSuppressed={
              (isFullscreenMap || !isSplitScreen) &&
              isPickNDropOpen &&
              isPndPickerMode
            }
            isSidebarOpen={isDesktopPanelOpen}
            isHeaderVisible={isHeaderVisible && !isFullscreenMap}
            headerHeight={headerHeight}
            sidebarStyle={{
              width: `${effectiveListingSplitPct}%`,
              minWidth: `${activeLayoutProfile.minListingWidthPx}px`,
              maxWidth: '50%',
            }}
            layoutProfileName={activeLayoutProfile.profile}
            listingSplitPct={effectiveListingSplitPct}
            mapSplitPct={Number((100 - effectiveListingSplitPct).toFixed(1))}
            isMobileLandscape={isMobileLandscape}
            filteredListingsCount={
              selectedCategory === 'vehicles' || isVehicleFleetVertical
                ? filteredVehicleListings.length
                : filteredListings.length
            }
            searchScope={searchScope}
            onSwitchSearchScope={handleSwitchSearchScope}
            isFeedRefreshing={isFeedRefreshing}
            onReloadFeed={() => setFeedReloadSeq((n) => n + 1)}
            listBody={(() => {
              const isSidebarContext = !isFullscreenMap && isSplitScreen;
              const cardContext = isSidebarContext
                ? 'desktop-sidebar'
                : 'mobile-sheet';
              const gridClass = isSidebarContext
                ? isMobileLandscape
                  ? 'space-y-2'
                  : 'space-y-3'
                : isFullscreenMap && isSplitScreen
                  ? 'col-span-full space-y-2.5'
                  : 'grid grid-cols-1 md:grid-cols-2 gap-2.5 content-start items-start';
              return (
                <>
                  <PromoBannerSlot
                    placement="explore_top"
                    compact
                    className={isSidebarContext ? '' : 'col-span-full'}
                    hidden={Boolean(selectedListingId) || isFullscreenMap}
                  />
                  {!showCivicInList && hiddenCivicMatchCount > 0 && (
                    <div
                      data-testid="sheet-hidden-civic-matches-banner"
                      className={`${isSidebarContext ? '' : 'col-span-full'} rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs`}
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ps-text)]">
                        <Landmark className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" aria-hidden="true" />
                        <span>
                          {hiddenCivicMatchCount} Public &amp; Govt{' '}
                          {hiddenCivicMatchCount === 1 ? 'match' : 'matches'}{' '}
                          hidden
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowCivicInList(true)}
                        className="h-7 px-2.5 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[11px] font-bold cursor-pointer"
                      >
                        Show in list
                      </button>
                    </div>
                  )}
                  {selectedListing &&
                    !filteredListings.some((l) => l.id === selectedListing.id) &&
                    renderListingResultCard(
                      selectedListing,
                      false,
                      cardContext
                    )}
                  <Suspense
                    fallback={
                      <SkeletonCardList
                        count={4}
                        compact={isSidebarContext && isMobileLandscape}
                        className={
                          isSidebarContext
                            ? isMobileLandscape
                              ? 'space-y-2'
                              : 'space-y-3'
                            : 'col-span-full grid grid-cols-1 md:grid-cols-2 gap-2.5'
                        }
                      />
                    }
                  >
                    {effectiveIsLoading ? (
                      <SkeletonCardList
                        count={4}
                        compact={isSidebarContext && isMobileLandscape}
                        className={
                          isSidebarContext
                            ? isMobileLandscape
                              ? 'space-y-2'
                              : 'space-y-3'
                            : 'col-span-full grid grid-cols-1 md:grid-cols-2 gap-2.5'
                        }
                      />
                    ) : effectiveError !== null ? (
                      <ErrorState
                        compact
                        className={isSidebarContext ? '' : 'col-span-full'}
                        description={effectiveError}
                        retry={handleRetryDiscoveryFetch}
                        onRetry={handleRetryDiscoveryFetch}
                      />
                    ) : selectedCategory === 'vehicles' || isVehicleFleetVertical ? (
                      renderVehicleFeedSection(gridClass)
                    ) : filteredListings.length === 0 ? (
                      <EmptyState
                        compact
                        className={isSidebarContext ? '' : 'col-span-full'}
                        title={exploreEmptyStateTitle}
                        actions={
                          <>
                            {searchScope === 'map_area' && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleSwitchSearchScope('global')
                                }
                                data-testid="empty-state-search-global-btn"
                                className="h-9 inline-flex items-center justify-center gap-1.5 px-3 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-semibold cursor-pointer"
                              >
                                <Globe className="w-3.5 h-3.5" />
                                <span>Search Entire Directory</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={resetAllFilters}
                              data-testid="empty-state-reset-filters-btn"
                              className="h-9 inline-flex items-center justify-center gap-1.5 px-3 rounded-lg bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] text-[var(--ps-text)] text-xs font-semibold cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Reset All Filters</span>
                            </button>
                          </>
                        }
                      />
                    ) : (
                      <ListingFeed
                        initialItems={filteredListings}
                        bounds={liveViewportBounds}
                        isLoading={effectiveIsLoading}
                        onSelectListing={handleSelectListing}
                        onReloadFeed={handleRetryDiscoveryFetch}
                        hideReloadBar
                        reloadSignal={feedReloadSeq}
                        onRefreshingChange={setIsFeedRefreshing}
                        className={isSidebarContext ? '' : 'col-span-full'}
                        gridClassName={gridClass}
                        renderCard={(item) =>
                          renderListingResultCard(item, false, cardContext)
                        }
                      />
                    )}
                  </Suspense>
                </>
              );
            })()}
            pndPanelProps={{
              isActive: isPickNDropOpen,
              onBackToListings: handleClosePickNDrop,
              pickup: pndPickup,
              dropoff: pndDropoff,
              onChangePickup: updatePndPickup,
              onChangeDropoff: updatePndDropoff,
              onSwapPoints: () => {
                const prevA = pndPickup;
                const prevB = pndDropoff;
                updatePndPickup(prevB);
                updatePndDropoff(prevA);
              },
              activePinTarget: pndPinTarget,
              onSelectPinTarget: (target) => {
                setPndPinTarget(target);
                patchPickNDropDraft({ activePinTarget: target });
                if (target) {
                  setIsPndPickerMode(true);
                  setPndPickerStep(target);
                  if (!isSplitScreen || isFullscreenMap) {
                    setMobileSheetState('collapsed');
                  }
                }
              },
              onTripTypeChange: setPndTripType,
              initialServiceMode: pndServiceType,
              initialTripType: pndTripType,
              initialVehicleSlug: pndVehicleSlug,
              routeMetrics: pndRouteMetrics,
              isRouting: pndIsRouting,
              routeError: pndRouteError,
              onRetryRoute: handleRetryPndRoute,
              showReturnToFullFormLink: true,
              attachedItem: pndAttachedItem,
              onDismissAttachedItem: () => setPndAttachedItem(null),
              initialNotes: pndInitialNotes,
              onActiveFareChange: setPndActiveFareInr,
            }}
            pndActiveFareInr={pndActiveFareInr}
            onClosePnd={handleClosePickNDrop}
            onResetAndClosePnd={handleResetAndClosePickNDrop}
            onPndServiceModeChange={setPndServiceType}
            onPndVehicleSlugChange={setPndVehicleSlug}
            actionTarget={activeActionTarget}
            actionSubtitle={activeActionSubtitle}
            onCloseAction={handleCloseExploreBooking}
            bookingLiveSummary={bookingLiveSummary}
            onBookingLiveSummaryChange={handleBookingLiveSummaryChange}
            scrollContainerRef={unifiedSheetScrollRef}
            onScrollBody={(el) => {
              if (
                isActiveView &&
                !summaryModalListing &&
                panelMode === 'listings' &&
                el.clientHeight > 0
              ) {
                unifiedSheetScrollTopRef.current = el.scrollTop;
              }
            }}
            onHandlePointerDown={handleSheetPointerDown}
            onHandlePointerUp={handleSheetPointerUp}
          />
        </div>
      )}

      {/* =====================================================================
          PART H: RESPONSIVE FILTER DRAWER / BOTTOM SHEET MODAL
         ===================================================================== */}
      <FilterDrawerModal
        open={isActiveView && isFilterModalOpen}
        onClose={() => setIsFilterModalOpen(false)}
        selectedCategory={
          selectedCategory === 'vehicles' ? 'all' : selectedCategory
        }
        onSelectCategory={(cat) => {
          setSelectedCategory(cat);
          setSelectedSubcategoryId(null);
          setSelectedListingId(null);
          setSummaryModalListing(null);
          setActiveClusterSummary(null);
          if (cat !== 'real_estate' && cat !== 'all') {
            setSelectedPropertyType('all');
          }
        }}
        selectedLocality={selectedLocality}
        onSelectLocality={handleSelectLocalityWithCamera}
        localities={localities}
        localityNodes={activeHubLocalityNodes}
        hubName={activeHubName}
        hubId={activeHubId}
        selectedPropertyType={selectedPropertyType}
        onSelectPropertyType={setSelectedPropertyType}
        minRating={minRating}
        onChangeMinRating={setMinRating}
        verifiedOnly={verifiedOnly}
        onChangeVerifiedOnly={setVerifiedOnly}
        priceRangeFilter={priceRangeFilter}
        onChangePriceRangeFilter={setPriceRangeFilter}
        availableOnly={availableOnly}
        onChangeAvailableOnly={setAvailableOnly}
        has360Only={has360Only}
        onChangeHas360Only={setHas360Only}
        hasCatalogueOnly={hasCatalogueOnly}
        onChangeHasCatalogueOnly={setHasCatalogueOnly}
        onClearAll={resetAllFilters}
        matchingCount={
          selectedCategory === 'vehicles' || isVehicleFleetVertical
            ? filteredVehicleListings.length
            : filteredListings.length
        }
        selectedVertical={selectedVertical}
        onSelectVertical={(v) => {
          if (v === 'vehicle_fleet') {
            setSelectedCategory('all');
            setSelectedSubcategoryId(null);
            setSelectedListingId(null);
            setSummaryModalListing(null);
            setActiveClusterSummary(null);
          }
          handleSelectVertical(v as ExploreVerticalFilter);
        }}
        activeVerticalAttributes={activeVerticalAttributes}
        onToggleVerticalAttribute={handleToggleVerticalAttribute}
      />

      {/* Phase 72-B: Polymorphic Summary Modal Registry (Portal z-[85], terminal for public_civic) */}
      {isActiveView && (
        <ListingSummarySheetActionsContext.Provider
          value={summarySheetActions}
        >
        <SummaryModalRegistry
          listing={
            summaryModalListing && !isVehicleFleetListing(summaryModalListing)
              ? summaryModalListing
              : null
          }
          printProfile={
            summaryModalListing && !isVehicleFleetListing(summaryModalListing)
              ? (printProfilesByListingId[summaryModalListing.id] ?? null)
              : null
          }
          onClose={() => setSummaryModalListing(null)}
          onOpenFullDetailPage={(id) => {
            setSummaryModalListing(null);
            if (isVehicleId(id)) {
              navigateToVehicleDetail(id);
              return;
            }
            onOpenFullDetailPage(id);
          }}
          onCenterOnMap={(target) => {
            handleCenterOnListing(target);
          }}
          onGetDirections={(target) => {
            recordListingInteraction(target.id, 'directionClicksCount');
            handleGetDirectionsToListing(target);
          }}
        />
        </ListingSummarySheetActionsContext.Provider>
      )}

      {/* =====================================================================
          GOOGLE MAPS CLOUD STYLE & MAP ID CONFIGURATION MODAL
         ===================================================================== */}
      {isActiveView && isCloudStyleModalOpen && (
        <div
          ref={cloudStyleModalRef}
          tabIndex={-1}
          className="fixed inset-0 z-[85] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto outline-none"
          role="dialog"
          aria-modal="true"
          aria-label="Google Maps Cloud-Based Styling and Map ID Configuration"
          data-testid="cloud-style-modal"
        >
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl bg-[var(--ps-surface)] text-[var(--ps-text)] border border-[var(--ps-border)] shadow-2xl">
            <div className="px-5 py-4 border-b border-[var(--ps-border)] bg-[var(--ps-surface-alt)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-[var(--ps-accent)]" />
                <div>
                  <h3 tabIndex={-1} className="text-sm font-bold outline-none">
                    Google Maps Cloud-Based Styling &amp; Map IDs
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    DD oodle Neutral Discovery (Light) &amp; DD oodle Midnight Discovery (Dark)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCloudStyleModalOpen(false)}
                aria-label="Close Cloud Map ID settings"
                className="p-1.5 rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
              {mapCloudFallbackNotice && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px]">
                  {mapCloudFallbackNotice}
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-[var(--ps-bg)] border border-[var(--ps-border)] space-y-3">
                <div className="font-bold text-[var(--ps-text)]">
                  Configurable Google Maps Map IDs
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="cloud-primary-map-id"
                      className="block text-[11px] font-semibold text-[var(--ps-text-muted)] mb-1"
                    >
                      Primary / Shared Map ID
                    </label>
                    <input
                      id="cloud-primary-map-id"
                      type="text"
                      value={draftPrimaryMapId}
                      onChange={(e) => setDraftPrimaryMapId(e.target.value)}
                      placeholder="DEMO_MAP_ID"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--ps-surface)] border border-[var(--ps-border)] text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cloud-light-map-id"
                      className="block text-[11px] font-semibold text-[var(--ps-text-muted)] mb-1"
                    >
                      Light Style Map ID (Optional)
                    </label>
                    <input
                      id="cloud-light-map-id"
                      type="text"
                      value={draftLightMapId}
                      onChange={(e) => setDraftLightMapId(e.target.value)}
                      placeholder="Neutral Discovery Map ID"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--ps-surface)] border border-[var(--ps-border)] text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cloud-dark-map-id"
                      className="block text-[11px] font-semibold text-[var(--ps-text-muted)] mb-1"
                    >
                      Dark Style Map ID (Optional)
                    </label>
                    <input
                      id="cloud-dark-map-id"
                      type="text"
                      value={draftDarkMapId}
                      onChange={(e) => setDraftDarkMapId(e.target.value)}
                      placeholder="Midnight Discovery Map ID"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--ps-surface)] border border-[var(--ps-border)] text-xs font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] space-y-2">
                  <div className="font-bold">DD oodle Neutral Discovery</div>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    20 cloud rules · Canvas #F7F8F6 · Muted POIs #9AA59E
                  </p>
                  <button
                    type="button"
                    onClick={() => handleCopyCloudJson('light')}
                    className="w-full py-1.5 px-2.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[11px] font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    {copiedStyleVariant === 'light' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Copied Light JSON</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Neutral Discovery JSON</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="p-3.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] space-y-2">
                  <div className="font-bold">DD oodle Midnight Discovery</div>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    20 cloud rules · Canvas #171D1A · Muted POIs #77887F
                  </p>
                  <button
                    type="button"
                    onClick={() => handleCopyCloudJson('dark')}
                    className="w-full py-1.5 px-2.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[11px] font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    {copiedStyleVariant === 'dark' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Copied Dark JSON</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Midnight Discovery JSON</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[var(--ps-border)] bg-[var(--ps-surface-alt)] flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setDraftPrimaryMapId('');
                  setDraftLightMapId('');
                  setDraftDarkMapId('');
                  setConfiguredMapIds({
                    mapId: '',
                    lightMapId: '',
                    darkMapId: '',
                  });
                }}
                className="px-3 py-1.5 rounded-lg border border-[var(--ps-border)] text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
              >
                Reset to Fallback
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsCloudStyleModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-lg border border-[var(--ps-border)] text-xs font-semibold text-[var(--ps-text)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfiguredMapIds({
                      mapId: draftPrimaryMapId,
                      lightMapId: draftLightMapId,
                      darkMapId: draftDarkMapId,
                    });
                    setIsCloudStyleModalOpen(false);
                  }}
                  className="px-4 py-1.5 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-semibold"
                >
                  Apply Map IDs
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Phase 17 & 25-B: Custom Geolocation Permission Prompt Modal with Manual Center-Pin Fallback */}
      <GeolocationPrompt
        open={isGeolocationPromptOpen}
        onClose={() => {
          setIsGeolocationPromptOpen(false);
          if (pendingRouteListingRef.current) {
            setActiveRouteTarget(pendingRouteListingRef.current);
            setIsSettingManualOrigin(true);
            pendingRouteListingRef.current = null;
          }
        }}
        onLocationResolved={handleUserLocationResolved}
        onLocationError={(msg) => {
          if (pendingRouteListingRef.current) {
            setActiveRouteTarget(pendingRouteListingRef.current);
            setIsSettingManualOrigin(true);
            pendingRouteListingRef.current = null;
          }
          setLocationStatus({
            type: 'error',
            message: msg,
            timestamp: Date.now(),
          });
        }}
      />

      {/* Phase 49-Y: First-Visit Non-Intrusive Toast to Configure Default Map Location */}
      <AnimatePresence>
        {showFirstVisitLocationToast &&
          isActiveView &&
          !isLocationPickerModalOpen &&
          !activeRouteTarget &&
          !activeLiveNav &&
          !activeTrackTarget &&
          !isRoutePreviewActive &&
          (isSplitScreen || mobileSheetState !== 'expanded') && (
            <motion.div
              key="explore-set-location-toast"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              transition={{ duration: 0.2 }}
              data-testid="explore-set-location-toast"
              style={
                locationToastTopPx !== null
                  ? { top: locationToastTopPx, bottom: 'auto' }
                  : undefined
              }
              className={`fixed ${
                locationToastTopPx !== null
                  ? 'max-w-[min(24rem,calc(100vw-88px))]'
                  : 'bottom-20 lg:bottom-6 max-w-xs sm:max-w-sm'
              } left-4 z-30 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 backdrop-blur-md shadow-xl p-3.5 text-xs flex items-start gap-2.5`}
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400">
                <Compass className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="font-bold text-[var(--ps-text)] leading-snug">
                  Set your default map area
                </div>
                <p className="text-[11px] text-[var(--ps-text-muted)] leading-relaxed">
                  Choose a starting center &amp; zoom for whenever you open Explore.
                </p>
                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    data-testid="explore-set-location-toast-btn"
                    onClick={() => {
                      setShowFirstVisitLocationToast(false);
                      setIsLocationPickerModalOpen(true);
                    }}
                    className="min-h-[36px] rounded-lg bg-[#1d4ed8] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#1e40af] transition-colors cursor-pointer"
                  >
                    Set Location
                  </button>
                  <button
                    type="button"
                    data-testid="explore-set-location-toast-later"
                    onClick={() => {
                      setShowFirstVisitLocationToast(false);
                      try {
                        window.localStorage.setItem(
                          STORAGE_KEY_MAP_PROMPT_DISMISSED,
                          '1'
                        );
                      } catch {
                        // ignore
                      }
                    }}
                    className="rounded-lg px-2 py-1 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
              <button
                type="button"
                aria-label="Dismiss location prompt"
                data-testid="explore-set-location-toast-dismiss"
                onClick={() => {
                  setShowFirstVisitLocationToast(false);
                  try {
                    window.localStorage.setItem(
                      STORAGE_KEY_MAP_PROMPT_DISMISSED,
                      '1'
                    );
                  } catch {
                    // ignore
                  }
                }}
                className="p-1 rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          )}
      </AnimatePresence>

      {/* Phase 49-Y: Interactive Mini-Map Default Location Picker Modal */}
      <LocationPickerModal
        open={isLocationPickerModalOpen}
        onClose={() => setIsLocationPickerModalOpen(false)}
        initialCenter={mapCenter}
        initialZoom={mapZoomLevel}
        onSaved={(saved) => {
          const nextCenter = { lat: saved.lat, lng: saved.lng };
          const nextZoom = saved.zoom;
          const nextBounds = computeDefaultViewportBounds(nextCenter, nextZoom);
          suppressNextCameraMoveRef.current = true;
          hasUserPannedOrZoomedRef.current = false;
          setMapCenter(nextCenter);
          setCurrentMapCenter(nextCenter);
          setMapZoomLevel(nextZoom);
          setLiveViewportBounds(nextBounds);
          setAppliedViewportBounds(nextBounds);
          appliedBoundsRef.current = nextBounds;
          setAppliedMapZoom(nextZoom);
          appliedZoomRef.current = nextZoom;
          setClusterExpansionTarget({
            center: nextCenter,
            zoom: nextZoom,
            bounds: nextBounds,
            seq: Date.now() + Math.random(),
          });
          setShowFirstVisitLocationToast(false);
        }}
      />
      <ConfirmDialog
        isOpen={Boolean(pendingSwitchListing)}
        title="Discard current progress?"
        description={
          pendingSwitchListing
            ? `You have unsaved changes for "${
                activeActionTarget?.listingTitle || 'this listing'
              }". Switch to "${
                splitSamplePrefix(pendingSwitchListing.title).title ||
                pendingSwitchListing.title
              }" and discard them?`
            : ''
        }
        cancelLabel="Keep Editing"
        confirmLabel="Discard & Switch"
        variant="warning"
        onCancel={() => setPendingSwitchListing(null)}
        onConfirm={() => {
          const nextTarget = pendingSwitchListing;
          setPendingSwitchListing(null);
          if (nextTarget) {
            applySwitchToListing(nextTarget);
          }
        }}
      />
      <Suspense fallback={null}>
        <ExploreUrlSearchSync onSearchChange={setUrlSearchStr} />
      </Suspense>
      {/* v41d: Shared Vehicle Stand / Booking Counter Drawer */}
      <VehicleStandDrawer
        open={Boolean(activeStandDrawer)}
        standName={activeStandDrawer?.standName || ''}
        standAddress={activeStandDrawer?.standAddress}
        standPageHref={activeStandDrawer?.standPageHref}
        standPageLabel={activeStandDrawer?.standPageLabel}
        lat={activeStandDrawer?.lat ?? 24.3335}
        lng={activeStandDrawer?.lng ?? 93.6978}
        vehicles={activeStandDrawer?.vehicles || []}
        onBookSeats={(_vehicleId, scheduleId) => {
          void handleOpenInPlaceBusBooking(scheduleId);
        }}
        onShowRoute={(routeId, vehicleId) => {
          router.replace(
            `/explore?showRoute=${encodeURIComponent(routeId)}&vehicle=${encodeURIComponent(vehicleId)}`,
            { scroll: false }
          );
        }}
        onClose={() => setActiveStandDrawer(null)}
      />
      {exploreBusBookingSchedule && (
        <LazyBusSeatBookingModal
          open={Boolean(exploreBusBookingSchedule)}
          schedule={exploreBusBookingSchedule}
          onClose={() => setExploreBusBookingSchedule(null)}
          onViewMyPasses={() => {
            setExploreBusBookingSchedule(null);
            router.push('/bookings?tab=my_tickets');
          }}
        />
      )}
    </div>
    </UniversalActionHostOverride>
  );
}
