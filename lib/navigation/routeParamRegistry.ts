import { ROUTES } from '@/lib/routes';
import type { CustomSelectOption } from '@/components/ui/CustomSelect';
import {
  PND_SERVICE_MODE_KEYS,
  PND_SERVICE_MODE_LABELS,
  type PndServiceModeKey,
} from '@/lib/config/types';

/**
 * v30a — Canonical Route & Query Parameter Registry
 *
 * Single source of truth for allowed internal routes, allowed query parameter
 * keys, and live schema-synced option sources consumed by HomepageBuilder
 * Shortcut Cards & Quick Jump Chips.
 *
 * Every route and parameter here maps 1:1 to actual query parameters parsed by:
 *   - /explore      (DiscoveryWorkspace.tsx)
 *   - /bookings     (app/bookings/page.tsx)
 *   - /marketplace  (app/marketplace/page.tsx)
 *   - /vehicles     (VehiclesDirectoryClient.tsx)
 *   - /bulletin     (app/bulletin/page.tsx)
 *   - /civic        (app/civic/page.tsx)
 *   - /pick-n-drop  (PickNDropPanel)
 *   - /onboarding   (Partner Onboarding)
 *   - /workspace    (Partner Workspace)
 *
 * Only `q` (keyword search) accepts free-text input. All other parameters are
 * strictly schema-synced selects or strict enums.
 */

export type RouteParamSource =
  | 'enum'
  | 'categories'
  | 'hubs'
  | 'localities'
  | 'pnd_modes'
  | 'attributes'
  | 'search_text';

export interface RouteParamDefinition {
  key: string;
  label: string;
  description: string;
  source: RouteParamSource;
  placeholder: string;
  enumOptions?: CustomSelectOption[];
}

export interface RouteRegistrySpec {
  key: keyof typeof ROUTES;
  label: string;
  basePath: string;
  params: RouteParamDefinition[];
}

export interface LiveCategoryOptionItem {
  id?: string;
  slug: string;
  name: string;
  depth?: number;
  pathLabel?: string;
}

export interface LiveHubOptionItem {
  id: string;
  slug: string;
  name: string;
  state?: string;
}

export interface LiveLocalityOptionItem {
  id?: string;
  slug: string;
  name: string;
  hubName?: string;
  depth?: 1 | 2;
  parentLocalityId?: string | null;
  parentName?: string | null;
  childCount?: number;
}

export interface LiveServiceModeOptionItem {
  mode: PndServiceModeKey;
  label: string;
  is_enabled?: boolean;
}

export interface LiveDynamicFieldOptionItem {
  name: string;
  label: string;
  category?: string;
  is_filterable?: boolean;
}

export interface RouteParamLiveContext {
  categories?: LiveCategoryOptionItem[];
  hubs?: LiveHubOptionItem[];
  localities?: LiveLocalityOptionItem[];
  serviceModes?: LiveServiceModeOptionItem[];
  dynamicFields?: LiveDynamicFieldOptionItem[];
}

// =============================================================================
// STRICT CANONICAL ENUMS (MATCHING ACTUAL PAGE PARSERS)
// =============================================================================

export const CANONICAL_VERTICAL_OPTIONS: CustomSelectOption[] = [
  { value: 'print_digital', label: 'Print & Digital', description: 'Print studios, Xerox & digital centers' },
  { value: 'restaurant_food', label: 'Food & Cafes', description: 'Restaurants, bakeries & cafes' },
  { value: 'shop_catalogue', label: 'Shops & Retail', description: 'Retail stores, kirana & electronics' },
  { value: 'booking_venue', label: 'Turfs & Venues', description: 'Sports turfs, halls & bookable venues' },
  { value: 'hotel_stay', label: 'Hotels & Stays', description: 'Hotels, homestays & lodges' },
  { value: 'vehicle_fleet', label: 'Vehicles & Fleet', description: 'Buses, Sumo, cruisers & charter vehicles' },
  { value: 'real_estate', label: 'Real Estate', description: 'Rentals, sales & plots' },
  { value: 'public_civic', label: 'Civic & Public', description: 'Hospitals, offices & utilities' },
  { value: 'general', label: 'Local Services', description: 'General businesses & professionals' },
];

export const VERIFIED_EXPLORE_ATTR_OPTIONS: CustomSelectOption[] = [
  // Print & Digital
  { value: 'order_online', label: 'Online Print Ordering', badge: 'Print' },
  { value: 'verified_color', label: 'Verified Color Laser', badge: 'Print' },
  { value: 'duplex', label: 'Duplex Printing', badge: 'Print' },
  { value: 'binding', label: 'Spiral & Book Binding', badge: 'Print' },
  { value: 'custom_digital', label: 'Custom Digital Services', badge: 'Print' },
  // Restaurant & Food
  { value: 'pure_veg', label: 'Pure Veg', badge: 'Food' },
  { value: 'delivery_ready', label: 'Delivery Ready', badge: 'Food' },
  { value: 'table_booking', label: 'Table Booking', badge: 'Food' },
  { value: 'fssai_verified', label: 'FSSAI Verified', badge: 'Food' },
  { value: 'open_now', label: 'Open Now', badge: 'Food' },
  // Shops
  { value: 'pick_n_drop_ready', label: 'Pick N Drop Ready', badge: 'Shops' },
  { value: 'verified_store', label: 'Verified Store', badge: 'Shops' },
  // Venues & Turfs
  { value: 'hourly_turf', label: 'Hourly Turf Booking', badge: 'Venues' },
  { value: 'hall_day', label: 'Full-Day Hall', badge: 'Venues' },
  { value: 'instant_book', label: 'Instant Booking', badge: 'Venues' },
  { value: 'floodlights', label: 'Night Floodlights', badge: 'Venues' },
  // Hotels
  { value: 'wifi', label: 'Free Wi-Fi', badge: 'Stays' },
  { value: 'hot_water', label: 'Hot Water', badge: 'Stays' },
  { value: 'power_backup', label: 'Power Backup', badge: 'Stays' },
  { value: 'parking', label: 'Parking Available', badge: 'Stays' },
  // Real Estate
  { value: 'for_rent', label: 'For Rent', badge: 'Property' },
  { value: 'for_sale', label: 'For Sale', badge: 'Property' },
  { value: 'for_lease', label: 'For Lease', badge: 'Property' },
  { value: 'patta_verified', label: 'Patta Verified', badge: 'Property' },
  { value: 'water_24x7', label: '24×7 Water', badge: 'Property' },
  { value: 'car_road', label: 'Car Road Access', badge: 'Property' },
  // Public & Civic
  { value: 'open_24x7', label: 'Open 24×7', badge: 'Civic' },
  { value: 'emergency_medical', label: 'Emergency Medical', badge: 'Civic' },
  { value: 'government_office', label: 'Government Office', badge: 'Civic' },
  { value: 'utility_power_water', label: 'Power & Water Utility', badge: 'Civic' },
  { value: 'active_alert', label: 'Active Civic Alert', badge: 'Civic' },
];

export const BULLETIN_CATEGORY_OPTIONS: CustomSelectOption[] = [
  { value: 'jobs', label: 'Jobs & Hiring' },
  { value: 'events', label: 'Local Events' },
  { value: 'notices', label: 'Public Notices' },
  { value: 'offers', label: 'Deals & Offers' },
  { value: 'announcements', label: 'Announcements' },
  { value: 'community', label: 'Community Updates' },
  { value: 'real_estate', label: 'Housing & Rentals' },
  { value: 'services', label: 'Local Services' },
];

export const VEHICLE_TYPE_FILTER_OPTIONS: CustomSelectOption[] = [
  { value: 'all', label: 'All Vehicle Types' },
  { value: 'cruiser_sumo', label: 'Cruiser / Sumo' },
  { value: 'cab_sedan', label: 'Cab / Sedan' },
  { value: 'mini_van', label: 'Mini Van / Winger' },
  { value: 'two_wheeler', label: 'Two-Wheeler' },
];

export const VEHICLE_SCOPE_FILTER_OPTIONS: CustomSelectOption[] = [
  { value: 'all', label: 'All Scopes' },
  { value: 'inter_hub', label: 'Inter-Hub Routes' },
  { value: 'per_seat', label: 'Per-Seat Sharing' },
  { value: 'full_vehicle', label: 'Full Vehicle Reserve' },
];

// =============================================================================
// CANONICAL ROUTE REGISTRY
// =============================================================================

export const ROUTE_PARAM_REGISTRY: RouteRegistrySpec[] = [
  {
    key: 'explore',
    label: 'Explore Map & Directory (/explore)',
    basePath: ROUTES.explore,
    params: [
      {
        key: 'vertical',
        label: 'Business Vertical',
        description: 'Filters Explore listings by canonical listing_vertical.',
        source: 'enum',
        placeholder: 'Select vertical…',
        enumOptions: CANONICAL_VERTICAL_OPTIONS,
      },
      {
        key: 'category',
        label: 'Category (L1–L3)',
        description: 'Live taxonomy slug from public.categories.',
        source: 'categories',
        placeholder: 'Select live category…',
      },
      {
        key: 'mode',
        label: 'Map Mode',
        description: 'Switches /explore directly into Pick N Drop logistics.',
        source: 'enum',
        placeholder: 'Standard directory',
        enumOptions: [{ value: 'pick_n_drop', label: 'Pick N Drop Logistics' }],
      },
      {
        key: 'serviceType',
        label: 'Pick N Drop Service',
        description: 'Pre-selects a live pnd_service_modes tab.',
        source: 'pnd_modes',
        placeholder: 'Select service mode…',
      },
      {
        key: 'attr',
        label: 'Attribute Filter',
        description: 'Verified /explore attribute chip or filterable dynamic field.',
        source: 'attributes',
        placeholder: 'Select attribute filter…',
      },
      {
        key: 'hub',
        label: 'Service Hub',
        description: 'Scopes /explore to a live service_hubs slug.',
        source: 'hubs',
        placeholder: 'Active user hub',
      },
      {
        key: 'locality',
        label: 'Locality / Area',
        description: 'Centers /explore on a live hub locality.',
        source: 'localities',
        placeholder: 'Select locality…',
      },
      {
        key: 'openNow',
        label: 'Open Now Filter',
        description: 'Show only businesses currently open.',
        source: 'enum',
        placeholder: 'Any hours',
        enumOptions: [{ value: 'true', label: 'Open Now Only (true)' }],
      },
      {
        key: 'verified',
        label: 'Verified Filter',
        description: 'Show only verified listings.',
        source: 'enum',
        placeholder: 'All listings',
        enumOptions: [{ value: 'true', label: 'Verified Only (true)' }],
      },
      {
        key: 'q',
        label: 'Keyword Search',
        description: 'Pre-fills the /explore search bar.',
        source: 'search_text',
        placeholder: 'e.g. clinic, bakery, xerox',
      },
    ],
  },
  {
    key: 'bookings',
    label: 'Bookings Hub (/bookings)',
    basePath: ROUTES.bookings,
    params: [
      {
        key: 'tab',
        label: 'Bookings Tab',
        description: 'Opens a specific Bookings Hub category tab.',
        source: 'enum',
        placeholder: 'All bookings',
        enumOptions: [
          { value: 'all', label: 'All Bookings' },
          { value: 'turfs', label: 'Sports Turfs' },
          { value: 'venues', label: 'Event Venues & Halls' },
          { value: 'stays', label: 'Hotels & Stays' },
          { value: 'tables', label: 'Restaurant Tables' },
          { value: 'events', label: 'Ticketed Events' },
          { value: 'vehicles', label: 'Scheduled Vehicles' },
        ],
      },
      {
        key: 'type',
        label: 'Vehicle Type',
        description: 'Optional filter when Bookings tab is Vehicles.',
        source: 'enum',
        placeholder: 'Any type',
        enumOptions: VEHICLE_TYPE_FILTER_OPTIONS,
      },
      {
        key: 'q',
        label: 'Keyword Search',
        description: 'Pre-fills the Bookings search box.',
        source: 'search_text',
        placeholder: 'e.g. futsal, banquet, suite',
      },
    ],
  },
  {
    key: 'marketplace',
    label: 'Local Marketplace (/marketplace)',
    basePath: ROUTES.marketplace,
    params: [
      {
        key: 'tab',
        label: 'Marketplace Tab',
        description: 'Switches between Shops, Food & Print.',
        source: 'enum',
        placeholder: 'Default tab',
        enumOptions: [
          { value: 'shops', label: 'Shops & Products' },
          { value: 'food', label: 'Food & Popular Dishes' },
          { value: 'print', label: 'Print & Digital Services' },
        ],
      },
      {
        key: 'hub',
        label: 'Service Hub',
        description: 'Scopes Marketplace to a specific hub.',
        source: 'hubs',
        placeholder: 'Active user hub',
      },
      {
        key: 'q',
        label: 'Keyword Search',
        description: 'Pre-fills the Marketplace search bar.',
        source: 'search_text',
        placeholder: 'e.g. stationery, momo, rice',
      },
    ],
  },
  {
    key: 'vehicles',
    label: 'Scheduled Vehicles (/vehicles)',
    basePath: ROUTES.vehicles,
    params: [
      {
        key: 'type',
        label: 'Vehicle Type',
        description: 'Filters scheduled vehicles by fleet class.',
        source: 'enum',
        placeholder: 'All vehicle types',
        enumOptions: VEHICLE_TYPE_FILTER_OPTIONS,
      },
      {
        key: 'scope',
        label: 'Booking Scope',
        description: 'Filters by inter-hub, per-seat, or full vehicle.',
        source: 'enum',
        placeholder: 'All scopes',
        enumOptions: VEHICLE_SCOPE_FILTER_OPTIONS,
      },
      {
        key: 'hub',
        label: 'Service Hub',
        description: 'Scopes departures to a specific hub.',
        source: 'hubs',
        placeholder: 'Active user hub',
      },
      {
        key: 'q',
        label: 'Route / Stand Search',
        description: 'Pre-fills the vehicle route search bar.',
        source: 'search_text',
        placeholder: 'e.g. Imphal, Lamka, Tuibong',
      },
    ],
  },
  {
    key: 'bulletin',
    label: 'Community Bulletin (/bulletin)',
    basePath: ROUTES.bulletin,
    params: [
      {
        key: 'category',
        label: 'Bulletin Category',
        description: 'Filters bulletin board posts by topic.',
        source: 'enum',
        placeholder: 'All categories',
        enumOptions: BULLETIN_CATEGORY_OPTIONS,
      },
      {
        key: 'plans',
        label: 'Open Plans Modal',
        description: 'Opens bulletin advertiser pricing plans directly.',
        source: 'enum',
        placeholder: 'Normal feed',
        enumOptions: [{ value: '1', label: 'Open Bulletin Plans (1)' }],
      },
      {
        key: 'compose',
        label: 'Open Composer',
        description: 'Opens the bulletin post composer modal.',
        source: 'enum',
        placeholder: 'Normal feed',
        enumOptions: [{ value: '1', label: 'Open Post Composer (1)' }],
      },
      {
        key: 'hub',
        label: 'Service Hub',
        description: 'Scopes bulletin feed to a hub.',
        source: 'hubs',
        placeholder: 'Active user hub',
      },
      {
        key: 'q',
        label: 'Keyword Search',
        description: 'Pre-fills the bulletin search bar.',
        source: 'search_text',
        placeholder: 'e.g. teacher, tuition, seminar',
      },
    ],
  },
  {
    key: 'civic',
    label: 'Civic Directory & Helplines (/civic)',
    basePath: ROUTES.civic,
    params: [
      {
        key: 'tab',
        label: 'Civic Tab',
        description: 'Opens Emergency Helplines or Public Offices.',
        source: 'enum',
        placeholder: 'Default tab',
        enumOptions: [
          { value: 'helplines', label: 'Emergency Helplines' },
          { value: 'directory', label: 'Public Offices Directory' },
        ],
      },
      {
        key: 'q',
        label: 'Keyword Search',
        description: 'Pre-fills Civic Directory search.',
        source: 'search_text',
        placeholder: 'e.g. hospital, fire, police',
      },
    ],
  },
  {
    key: 'pickNDrop',
    label: 'Pick N Drop Direct (/pick-n-drop)',
    basePath: ROUTES.pickNDrop,
    params: [
      {
        key: 'serviceType',
        label: 'Service Mode',
        description: 'Opens Pick N Drop on Parcel, Taxi Ride, or LPG Gas.',
        source: 'pnd_modes',
        placeholder: 'Select service mode…',
      },
    ],
  },
  {
    key: 'onboarding',
    label: 'Partner Onboarding (/onboarding)',
    basePath: ROUTES.onboarding,
    params: [
      {
        key: 'track',
        label: 'Partner Track',
        description: 'Pre-selects the onboarding application track.',
        source: 'enum',
        placeholder: 'Choose track…',
        enumOptions: [
          { value: 'business', label: 'Business Owner' },
          { value: 'driver', label: 'Driver / Fleet Partner' },
          { value: 'advertiser', label: 'Bulletin Advertiser' },
        ],
      },
    ],
  },
  {
    key: 'workspace',
    label: 'Partner Workspace (/workspace)',
    basePath: ROUTES.workspace,
    params: [
      {
        key: 'hat',
        label: 'Workspace Role Tab',
        description: 'Opens a specific partner workspace hat.',
        source: 'enum',
        placeholder: 'Default hat',
        enumOptions: [
          { value: 'owner', label: 'Business Owner' },
          { value: 'driver', label: 'Driver Console' },
          { value: 'advertiser', label: 'Advertiser Studio' },
          { value: 'hub_manager', label: 'Hub Manager' },
          { value: 'staff', label: 'Staff Desk' },
        ],
      },
    ],
  },
  {
    key: 'activity',
    label: 'My Activity & Orders (/activity)',
    basePath: ROUTES.activity,
    params: [],
  },
  {
    key: 'saved',
    label: 'Saved Places (/saved)',
    basePath: ROUTES.saved,
    params: [],
  },
  {
    key: 'contact',
    label: 'Contact Support (/contact)',
    basePath: ROUTES.contact,
    params: [],
  },
];

export function getRouteRegistrySpec(routeKey: string): RouteRegistrySpec {
  const clean = String(routeKey || '').trim();
  const normalized = clean === 'pick_n_drop' ? 'pickNDrop' : clean;
  return (
    ROUTE_PARAM_REGISTRY.find((r) => r.key === normalized) ||
    ROUTE_PARAM_REGISTRY[0]
  );
}

export function getRouteParamOptions(
  param: RouteParamDefinition,
  liveCtx?: RouteParamLiveContext
): CustomSelectOption[] {
  if (param.source === 'enum') {
    return param.enumOptions || [];
  }

  if (param.source === 'categories') {
    const cats = liveCtx?.categories || [];
    const seen = new Set<string>();
    const out: CustomSelectOption[] = [];
    for (const c of cats) {
      const slug = c.slug.trim();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      out.push({
        value: slug,
        label: c.pathLabel || c.name || slug,
        description: slug,
        badge: c.depth ? `L${c.depth}` : undefined,
      });
    }
    return out;
  }

  if (param.source === 'hubs') {
    return (liveCtx?.hubs || []).map((h) => ({
      value: h.slug,
      label: h.name,
      description: h.state ? `${h.slug} · ${h.state}` : h.slug,
    }));
  }

  if (param.source === 'localities') {
    const seen = new Set<string>();
    const out: CustomSelectOption[] = [];
    for (const loc of liveCtx?.localities || []) {
      const slug = loc.slug.trim();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      const isL2 = loc.depth === 2 || Boolean(loc.parentLocalityId);
      const hasChildren = !isL2 && (loc.childCount ?? 0) > 0;
      const label = isL2
        ? `↳ ${loc.name}${loc.parentName ? `, ${loc.parentName}` : ''}`
        : hasChildren
          ? `${loc.name} (All)`
          : loc.name;
      out.push({
        value: slug,
        label,
        description: loc.hubName ? `${slug} · ${loc.hubName}` : slug,
        badge: isL2
          ? 'L2'
          : hasChildren
            ? `L1 · +${loc.childCount}`
            : 'L1',
      });
    }
    return out;
  }

  if (param.source === 'pnd_modes') {
    const liveModes = liveCtx?.serviceModes;
    if (liveModes && liveModes.length > 0) {
      return liveModes.map((m) => ({
        value: m.mode,
        label: m.label || PND_SERVICE_MODE_LABELS[m.mode],
        badge: m.is_enabled === false ? 'Paused' : undefined,
      }));
    }
    return PND_SERVICE_MODE_KEYS.map((mode) => ({
      value: mode,
      label: PND_SERVICE_MODE_LABELS[mode],
    }));
  }

  if (param.source === 'attributes') {
    const seen = new Set<string>();
    const out: CustomSelectOption[] = [];
    for (const opt of VERIFIED_EXPLORE_ATTR_OPTIONS) {
      seen.add(opt.value);
      out.push(opt);
    }
    for (const field of liveCtx?.dynamicFields || []) {
      const name = field.name.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push({
        value: name,
        label: field.label || name,
        description: field.category ? `Dynamic field · ${field.category}` : 'Dynamic field',
        badge: 'Field',
      });
    }
    return out;
  }

  return [];
}

export interface RouteParamValidationCheck {
  isValid: boolean;
  isLegacyOrInvalid: boolean;
  reason?: string;
}

/**
 * Validates a saved `(key, value)` pair against the canonical route registry
 * and live database options so stale or legacy saved query params can be
 * surfaced with an amber warning pill and 1-click remove action.
 */
export function inspectRouteParam(
  routeKey: string,
  paramKey: string,
  paramValue: string,
  liveCtx?: RouteParamLiveContext
): RouteParamValidationCheck {
  const spec = getRouteRegistrySpec(routeKey);
  const key = paramKey.trim();
  const val = String(paramValue ?? '').trim();

  const paramDef = spec.params.find((p) => p.key === key);
  if (!paramDef) {
    return {
      isValid: false,
      isLegacyOrInvalid: true,
      reason: `"${key}" is not parsed by ${spec.basePath}`,
    };
  }

  if (!val) {
    return {
      isValid: false,
      isLegacyOrInvalid: true,
      reason: `Empty value for "${key}"`,
    };
  }

  if (paramDef.source === 'search_text') {
    return { isValid: true, isLegacyOrInvalid: false };
  }

  const options = getRouteParamOptions(paramDef, liveCtx);
  // If live DB options haven't loaded yet for DB-backed sources, don't false-flag
  if (
    options.length === 0 &&
    (paramDef.source === 'categories' ||
      paramDef.source === 'hubs' ||
      paramDef.source === 'localities')
  ) {
    return { isValid: true, isLegacyOrInvalid: false };
  }

  const matched = options.some(
    (o) => o.value.toLowerCase() === val.toLowerCase()
  );
  if (!matched) {
    return {
      isValid: false,
      isLegacyOrInvalid: true,
      reason: `"${val}" is not an active ${paramDef.label.toLowerCase()} option`,
    };
  }

  return { isValid: true, isLegacyOrInvalid: false };
}
