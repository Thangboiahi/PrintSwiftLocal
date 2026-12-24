import { sanitizeSvgMarkup } from '@/lib/brand/sanitize-svg';

export type AnnouncementVariant = 'info' | 'warning' | 'success' | 'urgent';
export type BrandLogoMode = 'default' | 'svg' | 'image_url';

export interface AppIdentityConfig {
  app_name: string;
  short_name: string;
  tagline: string;
  logo_mode?: BrandLogoMode;
  custom_logo_svg?: string | null;
  custom_icon_svg?: string | null;
  logo_url?: string | null;
  logo_light_url: string | null;
  logo_dark_url: string | null;
  favicon_url: string | null;
  announcement_bar: {
    enabled: boolean;
    text: string;
    link_url: string;
    variant: AnnouncementVariant;
  };
}

export interface OfficeAndContactConfig {
  address: string;
  lat: number;
  lng: number;
  phone: string;
  whatsapp: string;
  email: string;
  operating_hours: string;
  whatsapp_enquiry_template: string;
}

export type PaymentGatewayMode = 'manual_only' | 'dual' | 'razorpay_only';
export type PaymentDefaultMethod = 'manual_upi' | 'razorpay';

export interface PaymentConfig {
  payment_mode: PaymentGatewayMode;
  razorpay_enabled: boolean;
  manual_upi_enabled: boolean;
  default_method: PaymentDefaultMethod;
  razorpay_key_id: string;
  upi_id: string;
  upi_payee_name: string;
  online_convenience_fee_pct: number;
  pick_n_drop_commission_pct: number;
  vehicle_booking_commission_pct: number;
  default_advance_pct: number;
  soft_hold_minutes: number;
  pod_purge_hours: number;
}

export interface ModuleSwitchItem {
  enabled: boolean;
  pause_message: string;
}

export interface OperationsConfig {
  hide_sample_data: boolean;
  enable_demo_login?: boolean;
  enable_live_navigation?: boolean;
  enable_live_tracking?: boolean;
  geofence: {
    center_lat: number;
    center_lng: number;
    default_zoom: number;
    service_radius_km: number;
  };
  search_placeholders: string[];
  trending_suggestions: string[];
  prohibited_items: string[];
  module_switches: {
    explore: ModuleSwitchItem;
    marketplace: ModuleSwitchItem;
    bulletin: ModuleSwitchItem;
    pick_n_drop: ModuleSwitchItem;
    vehicle_bookings: ModuleSwitchItem;
    print_orders: ModuleSwitchItem;
    booking_venues: ModuleSwitchItem;
    hotel_stays: ModuleSwitchItem;
    shop_orders: ModuleSwitchItem;
    food_orders: ModuleSwitchItem;
    real_estate: ModuleSwitchItem;
  };
  shop_orders?: boolean;
  food_orders?: boolean;
}

export interface PricingSurchargesConfig {
  fragile_crate_inr: number;
  bulk_sack_inr: number;
  extra_cylinder_inr: number;
  bulletin_single_post_inr: number;
  bulletin_single_post_days: number;
}

export interface LegalPagesConfig {
  terms_md: string;
  privacy_md: string;
  refund_policy_md: string;
  updated_at: string;
}

export interface OnboardingAndReferralsConfig {
  driver_registration_fee_inr: number;
  business_registration_fee_inr: number;
  advertiser_registration_fee_inr: number;
  registration_fee_note: string;
  referrals_enabled: boolean;
  referral_reward_summary: string;
  default_referral_credit_inr: number;
  support_whatsapp?: string;
}

export type AppCategoryModule = 'explore' | 'marketplace' | 'bulletin';

export type CategoryEntityType = 'listing' | 'product' | 'bulletin' | 'vehicle';

export interface NestedCategoryNode {
  id: string;
  entity_type: CategoryEntityType;
  root_key?: string | null;
  parent_id: string | null;
  depth: number;
  path_ids?: string[];
  is_system_root?: boolean;
  slug: string;
  display_name: string;
  description?: string | null;
  icon: string;
  color_hex: string;
  icon_key?: string | null;
  accent_color?: string | null;
  sort_order: number;
  is_active: boolean;
  children: NestedCategoryNode[];
}

export type CategoriesByEntityMap = Record<
  CategoryEntityType,
  NestedCategoryNode[]
>;

export const EMPTY_CATEGORIES_BY_ENTITY: CategoriesByEntityMap = {
  listing: [],
  product: [],
  bulletin: [],
  vehicle: [],
};

export interface AppCategoryRecord {
  id?: string;
  slug: string;
  module: AppCategoryModule;
  display_name: string;
  icon: string;
  color_hex: string;
  icon_key?: string | null;
  accent_color?: string | null;
  sort_order: number;
  is_active: boolean;
  updated_at?: string;
}

export type HubLocalityStatus = 'verified' | 'pending' | 'merged';

export interface HubLocalityItem {
  id: string;
  hub_id: string;
  parent_locality_id?: string | null;
  depth?: 1 | 2;
  slug: string;
  display_name: string;
  aliases: string[];
  lat: number | null;
  lng: number | null;
  latitude?: number | null;
  longitude?: number | null;
  status: HubLocalityStatus;
  usage_count: number;
  sort_order?: number;
  is_active?: boolean;
  is_popular?: boolean;
  parent_display_name?: string | null;
  breadcrumb?: string;
}

export interface AppLocalityRecord {
  id?: string;
  hub_id?: string | null;
  parent_locality_id?: string | null;
  depth?: 1 | 2;
  slug: string;
  display_name: string;
  aliases?: string[];
  lat: number;
  lng: number;
  latitude?: number | null;
  longitude?: number | null;
  status?: string;
  sort_order: number;
  is_active: boolean;
  is_popular?: boolean;
  parent_display_name?: string | null;
  breadcrumb?: string;
  updated_at?: string;
}

export interface HelpbotFaqRecord {
  id: string;
  category: string;
  question: string;
  answer: string;
  keywords: string[];
  deep_link_url: string | null;
  sort_order: number;
  is_active: boolean;
  updated_at?: string;
}

export type TargetScopeType =
  | 'all'
  | 'hubs'
  | 'localities'
  | 'categories'
  | 'listings'
  | 'products';

export interface PromoCodeRecord {
  id: string;
  code: string;
  description: string | null;
  discount_type: 'flat' | 'percent';
  discount_value: number;
  max_discount_inr: number | null;
  min_order_inr: number;
  applies_to: string[];
  max_uses: number | null;
  used_count: number;
  starts_at: string;
  expires_at: string | null;
  is_active: boolean;
  target_scope?: TargetScopeType;
  target_hub_ids?: string[];
  target_locality_ids?: string[];
  target_category_ids?: string[];
  target_listing_ids?: string[];
  target_product_ids?: string[];
  is_global?: boolean;
  created_at: string;
}

export type AppAnnouncementType =
  | 'offer'
  | 'festive'
  | 'info'
  | 'announcement'
  | 'alert';

export type LinkedEntityDestinationType =
  | 'route'
  | 'listing'
  | 'product'
  | 'bulletin'
  | 'external';

export interface AppAnnouncementRecord {
  id: string;
  type: AppAnnouncementType;
  badge_label: string | null;
  message: string;
  promo_code: string | null;
  cta_label: string | null;
  cta_url: string | null;
  linked_entity_type?: LinkedEntityDestinationType;
  linked_listing_id?: string | null;
  linked_product_id?: string | null;
  linked_bulletin_id?: string | null;
  starts_at: string | null;
  expires_at: string | null;
  priority: number;
  is_dismissible: boolean;
  is_active: boolean;
  target_scope?: TargetScopeType;
  target_hub_ids?: string[];
  target_locality_ids?: string[];
  target_category_ids?: string[];
  target_listing_ids?: string[];
  target_product_ids?: string[];
  is_global?: boolean;
  created_by?: string | null;
  created_at?: string;
}

export type AppBannerPlacement =
  | 'landing_top'
  | 'landing_mid'
  | 'explore_top'
  | 'marketplace_top'
  | 'bulletin_top';

export type AppBannerThemeStyle = 'clean' | 'primary' | 'festive' | 'dark';

export interface AppBannerRecord {
  id: string;
  title: string;
  subtitle: string | null;
  badge_text: string | null;
  image_url: string | null;
  cta_label: string | null;
  target_url: string;
  promo_code: string | null;
  linked_entity_type?: LinkedEntityDestinationType;
  linked_listing_id?: string | null;
  linked_product_id?: string | null;
  linked_bulletin_id?: string | null;
  placement: AppBannerPlacement;
  theme_style: AppBannerThemeStyle;
  sponsor_name: string | null;
  starts_at: string | null;
  expires_at: string | null;
  sort_order: number;
  impressions_count: number;
  clicks_count: number;
  is_active: boolean;
  target_scope?: TargetScopeType;
  target_hub_ids?: string[];
  target_locality_ids?: string[];
  target_category_ids?: string[];
  target_listing_ids?: string[];
  target_product_ids?: string[];
  is_global?: boolean;
  created_by?: string | null;
  created_at?: string;
}

export type ServiceHubStatus = 'active' | 'coming_soon' | 'paused';

export interface ServiceHubManualUpiOverride {
  upi_id?: string | null;
  upi_payee_name?: string | null;
}

export type CivicQuickDialVariant = 'emergency' | 'primary' | 'neutral';

export interface CivicQuickDialItem {
  id: string;
  label: string;
  phone: string;
  icon: string;
  variant: CivicQuickDialVariant;
  is_whatsapp: boolean;
  is_active: boolean;
  sort_order: number;
}

export const DEFAULT_CIVIC_QUICK_DIALS: CivicQuickDialItem[] = [
  {
    id: 'dial-112-emergency',
    label: '112 Emergency',
    phone: '112',
    icon: 'phone-call',
    variant: 'emergency',
    is_whatsapp: false,
    is_active: true,
    sort_order: 10,
  },
  {
    id: 'dial-100-police',
    label: '100 Police',
    phone: '100',
    icon: 'shield-alert',
    variant: 'primary',
    is_whatsapp: false,
    is_active: true,
    sort_order: 20,
  },
  {
    id: 'dial-101-fire',
    label: '101 Fire',
    phone: '101',
    icon: 'flame',
    variant: 'primary',
    is_whatsapp: false,
    is_active: true,
    sort_order: 30,
  },
  {
    id: 'dial-108-ambulance',
    label: '108 Ambulance',
    phone: '108',
    icon: 'ambulance',
    variant: 'neutral',
    is_whatsapp: false,
    is_active: true,
    sort_order: 40,
  },
];

export interface ServiceHubRecord {
  id: string;
  slug: string;
  name: string;
  state: string;
  center_lat: number;
  center_lng: number;
  service_radius_km: number;
  default_zoom: number;
  supported_languages: string[];
  default_language: string;
  office_contact: Partial<OfficeAndContactConfig>;
  civic_quick_dials?: CivicQuickDialItem[];
  manual_upi_override: ServiceHubManualUpiOverride | null;
  module_switches: Partial<
    Record<
      | keyof OperationsConfig['module_switches']
      | 'shop_orders'
      | 'food_orders'
      | 'real_estate',
      Partial<ModuleSwitchItem>
    >
  >;
  status: ServiceHubStatus;
  is_default: boolean;
  sort_order: number;
}

export interface HubVehicleRateItem {
  id: string;
  hub_id: string | null;
  vehicle_type_id: string;
  slug: string;
  name: string;
  icon: string | null;
  is_enabled_in_hub: boolean;
  base_fare_inr: number;
  per_km_rate_inr: number;
  wait_per_10min_inr: number;
  free_wait_minutes: number;
  two_way_multiplier: number;
  max_weight_kg: number;
  max_dimensions: string | null;
  supported_modes: string[];
  /**
   * v28a: modes this class is actually bookable for in the active hub
   * (class `supported_modes` ∩ hub-rate `enabled_modes` ∩ hub / global mode switches).
   */
  enabled_modes?: string[];
  surcharges_override: Record<string, unknown>;
}

/** v28a: Pick N Drop service modes (global `pnd_service_modes` + hub `pnd_enabled_modes`). */
export type PndServiceModeKey = 'parcel' | 'passenger' | 'gas';

export interface PndModeAvailability {
  mode: PndServiceModeKey;
  label: string;
  description: string | null;
  /** Bookable right now in the active hub. */
  enabled: boolean;
  /** Why it is unavailable (`global` switch off, `hub` switch off, or `no_vehicle`). */
  unavailable_reason: 'global' | 'hub' | 'no_vehicle' | null;
  disabled_note: string | null;
}

export const PND_SERVICE_MODE_KEYS: readonly PndServiceModeKey[] = ['parcel', 'passenger', 'gas'];

export const PND_SERVICE_MODE_LABELS: Record<PndServiceModeKey, string> = {
  parcel: 'Parcel',
  passenger: 'Ride (Taxi)',
  gas: 'LPG Gas',
};

export function normalizePndModeList(raw: unknown, fallback: readonly string[] = PND_SERVICE_MODE_KEYS): PndServiceModeKey[] {
  const source = Array.isArray(raw) ? raw : fallback;
  const out: PndServiceModeKey[] = [];
  for (const item of source) {
    const v = String(item || '').trim().toLowerCase();
    const mapped = v === 'ride' || v === 'taxi' ? 'passenger' : v === 'lpg' ? 'gas' : v === 'delivery' ? 'parcel' : v;
    if ((mapped === 'parcel' || mapped === 'passenger' || mapped === 'gas') && !out.includes(mapped)) {
      out.push(mapped);
    }
  }
  return out;
}

export interface AppConfig {
  hubs: ServiceHubRecord[];
  activeHub: ServiceHubRecord;
  hubVehicleRates: HubVehicleRateItem[];
  /** v28a: live Pick N Drop mode availability for the active hub. */
  pndModes?: PndModeAvailability[];
  app_identity: AppIdentityConfig;
  office_and_contact: OfficeAndContactConfig;
  payment_config: PaymentConfig;
  operations_config: OperationsConfig;
  pricing_surcharges: PricingSurchargesConfig;
  legal_pages: LegalPagesConfig;
  onboarding_and_referrals: OnboardingAndReferralsConfig;
  categories: AppCategoryRecord[];
  categoriesFlat: NestedCategoryNode[];
  categoriesByEntity: CategoriesByEntityMap;
  localities: AppLocalityRecord[];
  hubLocalities: HubLocalityItem[];
  helpbot_faqs: HelpbotFaqRecord[];
  announcements: AppAnnouncementRecord[];
  banners: AppBannerRecord[];
  fetched_at: string;
}

const HUB_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRealHubUuid(id: string | null | undefined): id is string {
  return typeof id === 'string' && HUB_UUID_RE.test(id.trim());
}

export const DEFAULT_SERVICE_HUB: ServiceHubRecord = {
  id: 'fallback-churachandpur',
  slug: 'churachandpur',
  name: 'Churachandpur',
  state: 'Manipur',
  center_lat: 24.3333,
  center_lng: 93.6833,
  service_radius_km: 25,
  default_zoom: 14,
  supported_languages: ['en', 'paite', 'lus'],
  default_language: 'en',
  office_contact: {
    address: 'Central Lamka, Churachandpur, Manipur 795128',
    operating_hours: 'Mon–Sat, 8:00 AM – 8:00 PM',
  },
  civic_quick_dials: DEFAULT_CIVIC_QUICK_DIALS,
  manual_upi_override: null,
  module_switches: {},
  status: 'active',
  is_default: true,
  sort_order: 1,
};

export function normalizeCivicQuickDials(
  raw: unknown
): CivicQuickDialItem[] {
  if (!Array.isArray(raw)) return [];
  const out: CivicQuickDialItem[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < Math.min(raw.length, 16); i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const label = String(obj.label || '').trim().slice(0, 60);
    const phone = String(obj.phone || '').trim().slice(0, 24);
    const digitsCount = phone.replace(/\D/g, '').length;
    if (!label || digitsCount < 2) continue;

    let id = String(obj.id || '').trim().slice(0, 64);
    if (!id || seenIds.has(id)) {
      id = `dial-${i + 1}-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`;
    }
    if (seenIds.has(id)) {
      id = `${id}-${i + 1}`;
    }
    seenIds.add(id);

    const rawVariant = String(obj.variant || 'neutral').trim().toLowerCase();
    const variant: CivicQuickDialVariant =
      rawVariant === 'emergency' || rawVariant === 'primary'
        ? rawVariant
        : 'neutral';

    const icon =
      String(obj.icon || 'phone-call')
        .trim()
        .slice(0, 48) || 'phone-call';

    const sortOrderNum = Number(obj.sort_order);
    const sort_order = Number.isFinite(sortOrderNum)
      ? Math.round(sortOrderNum)
      : (i + 1) * 10;

    out.push({
      id,
      label,
      phone,
      icon,
      variant,
      is_whatsapp: Boolean(obj.is_whatsapp),
      is_active: obj.is_active === undefined ? true : Boolean(obj.is_active),
      sort_order,
    });
  }

  out.sort((a, b) => a.sort_order - b.sort_order);
  return out;
}

export const DEFAULT_APP_IDENTITY: AppIdentityConfig = {
  app_name: 'DD oodle',
  short_name: 'DD oodle',
  tagline: 'Your Daily Discovery',
  logo_mode: 'default',
  custom_logo_svg: null,
  custom_icon_svg: null,
  logo_url: null,
  logo_light_url: null,
  logo_dark_url: null,
  favicon_url: null,
  announcement_bar: {
    enabled: false,
    text: '',
    link_url: '',
    variant: 'info',
  },
};

export const DEFAULT_OFFICE_AND_CONTACT: OfficeAndContactConfig = {
  address: 'Central Lamka, Churachandpur, Manipur 795128',
  lat: 24.3333,
  lng: 93.6833,
  phone: '',
  whatsapp: '',
  email: '',
  operating_hours: 'Mon–Sat, 8:00 AM – 8:00 PM',
  whatsapp_enquiry_template: 'Hi, I found your listing on DD oodle: {{title}}',
};

export const DEFAULT_PAYMENT_CONFIG: PaymentConfig = {
  payment_mode: 'manual_only',
  razorpay_enabled: false,
  manual_upi_enabled: true,
  default_method: 'manual_upi',
  razorpay_key_id: '',
  upi_id: '',
  upi_payee_name: 'DD oodle',
  online_convenience_fee_pct: 0,
  pick_n_drop_commission_pct: 12,
  vehicle_booking_commission_pct: 10,
  default_advance_pct: 25,
  soft_hold_minutes: 20,
  pod_purge_hours: 48,
};

export const DEFAULT_OPERATIONS_CONFIG: OperationsConfig = {
  hide_sample_data: false,
  enable_demo_login: true,
  enable_live_navigation: true,
  enable_live_tracking: true,
  geofence: {
    center_lat: 24.3333,
    center_lng: 93.6833,
    default_zoom: 14,
    service_radius_km: 25,
  },
  search_placeholders: [
    'Search shops, pharmacies, Tuibong...',
    'Find Bolero rentals or LPG pickup...',
  ],
  trending_suggestions: [
    'New Lamka',
    'Pharmacy',
    'Printing',
    'Real Estate',
    'Taxi',
  ],
  prohibited_items: [
    'Cash & Jewelry',
    'Illegal or Restricted Substances',
    'Flammable Fuels (excluding sealed LPG)',
    'Live Animals',
  ],
  module_switches: {
    explore: { enabled: true, pause_message: '' },
    marketplace: { enabled: true, pause_message: '' },
    bulletin: { enabled: true, pause_message: '' },
    pick_n_drop: { enabled: true, pause_message: '' },
    vehicle_bookings: { enabled: true, pause_message: '' },
    print_orders: { enabled: true, pause_message: '' },
    booking_venues: { enabled: true, pause_message: '' },
    hotel_stays: { enabled: true, pause_message: '' },
    shop_orders: { enabled: true, pause_message: '' },
    food_orders: { enabled: true, pause_message: '' },
    real_estate: { enabled: true, pause_message: '' },
  },
  shop_orders: true,
  food_orders: true,
};

export const DEFAULT_PRICING_SURCHARGES: PricingSurchargesConfig = {
  fragile_crate_inr: 30,
  bulk_sack_inr: 50,
  extra_cylinder_inr: 20,
  bulletin_single_post_inr: 79,
  bulletin_single_post_days: 7,
};

export const DEFAULT_LEGAL_PAGES: LegalPagesConfig = {
  terms_md: `# Terms & Conditions

**Effective Date:** December 2026  
**Platform:** DD oodle ("Your Daily Discovery") — Churachandpur & Manipur Multi-Hub Local Super-App

Welcome to **DD oodle**. By accessing or using our website, Progressive Web App (PWA), local directory, marketplace storefronts, Pick N Drop dispatch, vehicle charters, bookings, or community bulletin services, you agree to be bound by these Terms & Conditions.

---

## 1. Platform Scope & Eligibility
- **Local Multi-Hub Platform:** DD oodle connects residents, visitors, local merchants, print hubs, venue hosts, fleet operators, drivers, and community advertisers across Churachandpur (Lamka) and connected Manipur hubs.
- **Eligibility & Account Integrity:** You must provide accurate registration information and maintain an active account. Accounts flagged for fraud, impersonation, or deactivated by platform administrators (\`is_active = false\`) are barred from sign-in and workspace operations.
- **Role Separation:** Owner, Staff, Driver, Mediator, Hub Manager, Advertiser, and Admin workspaces are strictly provisioned via verified role grants, KYC review, or owner-approved delegations.

## 2. Directory Listings, Real Estate & Ownership Claims
- **Accuracy of Information:** Business owners, service providers, and real estate listers must publish truthful pricing, operating hours, locality details, and media.
- **Ownership Claims & Moderation:** Unclaimed listings may be claimed through our verification workflow with supporting proof. Platform admins and hub managers reserve the right to pause, drain, or unpublish listings that violate safety or accuracy standards.
- **Listing Lifecycle & Paid Visibility:** Monetized featured placements, vehicle listings, and plans obey active validity windows (\`paid_until\`). Expired or paused listings remain hidden from public discovery feeds until renewed.

## 3. Marketplace Shops, Restaurants, Express Print & Bookings
- **Merchant Fulfillment:** Retail shops, restaurants, and Express Print Hubs are solely responsible for product quality, food hygiene, inventory counts, tax compliance, and timely preparation.
- **Express Print Vault:** Print documents (PDFs/images) uploaded for counter or delivery fulfillment must not contain illegal or copyright-infringing material. Files are stored privately and automatically purged **48 hours** after order completion or cancellation.
- **Bookings & Vehicle Charters:** Venue slots, hotel stays, and commuter/charter vehicle seats are subject to operator availability and displayed cancellation cutoffs.

## 4. Pick N Drop Delivery, Escrow & Zero-Trust OTP Handover
- **Transparent Quotes:** Delivery fares are calculated transparently by hub vehicle class, route distance, round-trip multipliers, and declared surcharges (fragile, bulk, or extra cylinder).
- **In-Person OTP Verification:** Pickup and drop-off confirmation codes (OTPs) are confidential handover secrets. **Never share your Delivery or Handover OTP over phone/chat before physically inspecting your parcel or completing handover.** Repeated invalid OTP attempts trigger automatic security lockout.
- **Prohibited Cargo:** Cash, narcotics, weapons, explosives, stolen property, or hazardous materials are strictly prohibited in Pick N Drop parcels.

## 5. Manual UPI Payments, Escrow & Anti-Replay Policy
- **Verified UTR Submissions:** Payments made via Manual UPI require submitting an authentic, unique 12-digit UTR / transaction reference.
- **Zero UTR Replay:** Reusing, fabricating, or altering UTR references across orders, subscriptions, or passes is strictly enforced by database uniqueness locks and will result in immediate rejection and account suspension.

## 6. Community Bulletins & Civic Submissions
- Community notices, job openings, events, deals, and civic reports must remain lawful, respectful, and relevant to the local hub. Duplicate spam, hate speech, or unverified financial solicitations are removed without refund.

## 7. Limitation of Liability & Governing Law
- DD oodle acts as a local discovery, dispatch coordination, and escrow facilitation platform. To the maximum extent permitted by Indian law, DD oodle is not liable for indirect losses arising from third-party merchant goods or force majeure road/weather disruptions.
- These Terms are governed by the laws of **India**, with local dispute jurisdiction in **Churachandpur, Manipur**.`,
  privacy_md: `# Privacy Policy

**Effective Date:** December 2026  
**Platform:** DD oodle — Your Daily Discovery

DD oodle respects your privacy and follows data minimization, private-bucket isolation, and automated 48-hour document/proof purging across all local services.

---

## 1. Information We Collect
- **Account & Profile Data:** Full name, email address, phone number (with country code), selected local hub, theme/accessibility preferences, and saved interests/bookmarks.
- **Transaction & Order Records:** Marketplace carts, restaurant orders, Express Print jobs, slot/hotel/vehicle bookings, Pick N Drop routes, and Manual UPI payment reference codes (UTRs) needed for fulfillment and accounting.
- **Location & Map Coordinates:** When you grant browser GPS permission or select a pickup/drop-off/property pin on Google Maps, we store those coordinates strictly to calculate delivery distance, show nearby places, and guide assigned riders.

## 2. How We Use Your Information
- Coordinate active deliveries, print pickups, table/venue bookings, and property site visits.
- Verify merchant/driver KYC onboarding and prevent duplicate UTR payment fraud.
- Deliver in-app notifications, booking updates, and support ticket replies from our Lamka Hub desk.
- **We never sell, rent, or broker your personal phone number, location history, or order data to third-party ad networks.**

## 3. Private Storage Buckets & Automated 48-Hour Purge
- **Express Print Documents (\`print-documents\`):** Stored in a private, non-public storage bucket accessible only via short-lived signed URLs during fulfillment. All uploaded files are **automatically purged 48 hours** after order collection/cancellation (and abandoned drafts within 24 hours).
- **Proof of Delivery Photos (\`delivery-pods\`):** Stored privately for dispute protection and **automatically purged 48 hours** after delivery completion (unless frozen under an active, open dispute until resolved).
- **KYC & Payment Receipts (\`kyc-documents\`):** Verification documents and UPI receipts are stored privately and reviewed strictly by authorized hub managers and platform administrators via time-limited signed URLs.

## 4. Data Sharing Boundaries
- Contact numbers and pickup/drop-off coordinates for an active order are shared solely with the assigned merchant, driver, or hub mediator during active fulfillment.
- Infrastructure providers (Supabase for authenticated database/storage and Google Maps for interactive mapping) process requests strictly to operate DD oodle features.

## 5. Security, Cookies & Account Rights
- Authentication uses HTTP-only/secure session cookies (\`@supabase/ssr\`) and asymmetric handover OTP verification.
- You may update your profile details, clear saved interests, or request account deactivation/data assistance at any time through **Profile & Settings** or our **Contact & Support Desk**.`,
  refund_policy_md: `# Refund & Cancellation Policy

**Effective Date:** December 2026  
**Platform:** DD oodle — Your Daily Discovery

This policy governs cancellations, escrow holds, and refunds across Pick N Drop deliveries, Marketplace & Food orders, Express Print jobs, Bookings, Vehicle Charters, and Subscriptions on DD oodle.

---

## 1. Pick N Drop Deliveries & Escrow Disputes
- **Before Driver Assignment:** Orders cancelled before a driver accepts or begins pickup are eligible for a **100% refund** to the original UPI/payment source.
- **After Pickup / In-Transit:** Once a parcel is picked up via Pickup OTP verification, delivery fees are non-refundable unless the order is undelivered due to driver/platform failure.
- **Escrow Disputes:** If you raise a dispute before handover completion or within the dispute window, escrow settlement is **frozen** and Proof of Delivery (POD) retention is preserved while our Churachandpur Hub Manager / Admin team reviews evidence before releasing payout or issuing a refund.

## 2. Shop, Restaurant & Express Print Orders
- **Shop & Restaurant Orders:** Cancellations requested **before** the merchant accepts or starts preparing/packing are eligible for a full refund. Once prepared, perishable food and packed orders are non-refundable unless items are missing, spoiled, or incorrect upon verified handover.
- **Express Print Hub:** Orders cancelled or rejected **before printing starts** receive a full refund. Once documents are printed or bound, custom print jobs are non-refundable unless there is a verified print/binding defect caused by the counter.

## 3. Venue Slots, Hotels & Vehicle Bookings
- **Vehicle Charters & Commuter Seats:** Cancellations made at least **12 hours** prior to scheduled departure qualify for a full refund of the advance deposit/fare. Operator-initiated cancellations always receive a **100% refund**.
- **Venue & Hotel Bookings:** Refunds follow the cancellation notice window shown at checkout; no-shows after the scheduled check-in/slot time are non-refundable.

## 4. Subscriptions, Featured Boosts & Bulletin Passes
- **Single-Post Bulletin Passes:** Unused passes whose posts are rejected during pre-publication moderation are eligible for a **full refund**.
- **Creator/Business Plans & Add-Ons:** Active subscription cycles and activated featured boosts are non-refundable once published quota or visibility benefits are consumed, except in verified cases of duplicate payment or technical billing failure.
- **Free Trial Integrity:** One-time trial eligibility applies once per account (\`trial_used_at\`).

## 5. Refund Timelines & Support Escalation
- Approved UPI/gateway refunds are processed within **3 to 7 business days** to the original payment method.
- To request a cancellation review or raise a payment/UTR dispute, submit a ticket via **[/contact](/contact)** or reach the **Lamka Hub Support Desk** with your order code and transaction UTR.`,
  updated_at: '2026-12-05T00:00:00Z',
};

export const DEFAULT_ONBOARDING_AND_REFERRALS: OnboardingAndReferralsConfig = {
  driver_registration_fee_inr: 199,
  business_registration_fee_inr: 0,
  advertiser_registration_fee_inr: 499,
  registration_fee_note:
    'One-time manual KYC verification & onboarding fee. Collected only after initial document review.',
  referrals_enabled: true,
  referral_reward_summary:
    'Invite friends, drivers, or local shops to DD oodle and earn referral credit once they qualify.',
  default_referral_credit_inr: 50,
  support_whatsapp: '',
};

function asObj(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function asStr(val: unknown, fallback: string): string {
  return typeof val === 'string' ? val : fallback;
}

function asNullableStr(val: unknown, fallback: string | null): string | null {
  if (val === null) return null;
  if (typeof val === 'string') return val.trim() ? val : null;
  return fallback;
}

function asNum(val: unknown, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function asBool(val: unknown, fallback: boolean): boolean {
  return typeof val === 'boolean' ? val : fallback;
}

function asStringArray(val: unknown, fallback: string[]): string[] {
  if (!Array.isArray(val)) return [...fallback];
  return val
    .filter((v): v is string => typeof v === 'string')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function normalizeAppIdentity(raw: unknown): AppIdentityConfig {
  const obj = asObj(raw);
  const bar = asObj(obj.announcement_bar);
  const variantRaw = asStr(bar.variant, 'info');
  const variant: AnnouncementVariant =
    variantRaw === 'warning' ||
    variantRaw === 'success' ||
    variantRaw === 'urgent'
      ? variantRaw
      : 'info';

  const rawLogoSvg = asNullableStr(obj.custom_logo_svg, null);
  const rawIconSvg = asNullableStr(obj.custom_icon_svg, null);
  const customLogoSvg = rawLogoSvg ? sanitizeSvgMarkup(rawLogoSvg) : null;
  const customIconSvg = rawIconSvg ? sanitizeSvgMarkup(rawIconSvg) : null;
  const logoUrl = asNullableStr(obj.logo_url, null);
  const logoLightUrl = asNullableStr(obj.logo_light_url, null);
  const logoDarkUrl = asNullableStr(obj.logo_dark_url, null);

  const rawLogoMode = asStr(obj.logo_mode, '').trim().toLowerCase();
  let logoMode: BrandLogoMode = 'default';
  if (
    rawLogoMode === 'default' ||
    rawLogoMode === 'svg' ||
    rawLogoMode === 'image_url'
  ) {
    logoMode = rawLogoMode;
  } else if (customLogoSvg || customIconSvg) {
    logoMode = 'svg';
  } else if (logoUrl || logoLightUrl || logoDarkUrl) {
    logoMode = 'image_url';
  }

  return {
    app_name: asStr(obj.app_name, DEFAULT_APP_IDENTITY.app_name),
    short_name: asStr(obj.short_name, DEFAULT_APP_IDENTITY.short_name),
    tagline: asStr(obj.tagline, DEFAULT_APP_IDENTITY.tagline),
    logo_mode: logoMode,
    custom_logo_svg: customLogoSvg,
    custom_icon_svg: customIconSvg,
    logo_url: logoUrl,
    logo_light_url: logoLightUrl,
    logo_dark_url: logoDarkUrl,
    favicon_url: asNullableStr(obj.favicon_url, null),
    announcement_bar: {
      enabled: asBool(bar.enabled, false),
      text: asStr(bar.text, ''),
      link_url: asStr(bar.link_url, ''),
      variant,
    },
  };
}

export function normalizeOfficeAndContact(
  raw: unknown
): OfficeAndContactConfig {
  const obj = asObj(raw);
  return {
    address: asStr(obj.address, DEFAULT_OFFICE_AND_CONTACT.address),
    lat: asNum(obj.lat, DEFAULT_OFFICE_AND_CONTACT.lat),
    lng: asNum(obj.lng, DEFAULT_OFFICE_AND_CONTACT.lng),
    phone: asStr(obj.phone, DEFAULT_OFFICE_AND_CONTACT.phone),
    whatsapp: asStr(obj.whatsapp, DEFAULT_OFFICE_AND_CONTACT.whatsapp),
    email: asStr(obj.email, DEFAULT_OFFICE_AND_CONTACT.email),
    operating_hours: asStr(
      obj.operating_hours,
      DEFAULT_OFFICE_AND_CONTACT.operating_hours
    ),
    whatsapp_enquiry_template: asStr(
      obj.whatsapp_enquiry_template,
      DEFAULT_OFFICE_AND_CONTACT.whatsapp_enquiry_template
    ),
  };
}

export function normalizePaymentConfig(raw: unknown): PaymentConfig {
  const obj = asObj(raw);
  const rawMode = asStr(obj.payment_mode, DEFAULT_PAYMENT_CONFIG.payment_mode);
  const payment_mode: PaymentGatewayMode =
    rawMode === 'dual' || rawMode === 'razorpay_only' ? rawMode : 'manual_only';

  const rawDefault = asStr(
    obj.default_method,
    DEFAULT_PAYMENT_CONFIG.default_method
  );
  const default_method: PaymentDefaultMethod =
    rawDefault === 'razorpay' ? 'razorpay' : 'manual_upi';

  // SECURITY: Whitelist only public/non-secret payment config fields
  return {
    payment_mode,
    razorpay_enabled: asBool(
      obj.razorpay_enabled,
      DEFAULT_PAYMENT_CONFIG.razorpay_enabled
    ),
    manual_upi_enabled: asBool(
      obj.manual_upi_enabled,
      DEFAULT_PAYMENT_CONFIG.manual_upi_enabled
    ),
    default_method,
    razorpay_key_id: asStr(
      obj.razorpay_key_id,
      DEFAULT_PAYMENT_CONFIG.razorpay_key_id
    ).trim(),
    upi_id: asStr(obj.upi_id, DEFAULT_PAYMENT_CONFIG.upi_id).trim(),
    upi_payee_name: asStr(
      obj.upi_payee_name,
      DEFAULT_PAYMENT_CONFIG.upi_payee_name
    ).trim(),
    online_convenience_fee_pct: Math.max(
      0,
      asNum(
        obj.online_convenience_fee_pct,
        DEFAULT_PAYMENT_CONFIG.online_convenience_fee_pct
      )
    ),
    pick_n_drop_commission_pct: Math.max(
      0,
      asNum(
        obj.pick_n_drop_commission_pct,
        DEFAULT_PAYMENT_CONFIG.pick_n_drop_commission_pct
      )
    ),
    vehicle_booking_commission_pct: Math.max(
      0,
      asNum(
        obj.vehicle_booking_commission_pct,
        DEFAULT_PAYMENT_CONFIG.vehicle_booking_commission_pct
      )
    ),
    default_advance_pct: Math.min(
      100,
      Math.max(
        0,
        asNum(obj.default_advance_pct, DEFAULT_PAYMENT_CONFIG.default_advance_pct)
      )
    ),
    soft_hold_minutes: Math.max(
      1,
      Math.round(
        asNum(obj.soft_hold_minutes, DEFAULT_PAYMENT_CONFIG.soft_hold_minutes)
      )
    ),
    pod_purge_hours: Math.max(
      1,
      Math.round(
        asNum(obj.pod_purge_hours, DEFAULT_PAYMENT_CONFIG.pod_purge_hours)
      )
    ),
  };
}

function normalizeSwitch(raw: unknown): ModuleSwitchItem {
  if (typeof raw === 'boolean') {
    return {
      enabled: raw,
      pause_message: '',
    };
  }
  const obj = asObj(raw);
  return {
    enabled: asBool(obj.enabled, true),
    pause_message: asStr(obj.pause_message, ''),
  };
}

export function normalizeOperationsConfig(
  raw: unknown,
  legacyHideSampleRaw?: unknown
): OperationsConfig {
  const obj = asObj(raw);
  const geo = asObj(obj.geofence);
  const switches = asObj(obj.module_switches);
  const legacyHideObj = asObj(legacyHideSampleRaw);

  const hideSampleData =
    typeof obj.hide_sample_data === 'boolean'
      ? obj.hide_sample_data
      : typeof legacyHideObj.enabled === 'boolean'
        ? legacyHideObj.enabled
        : DEFAULT_OPERATIONS_CONFIG.hide_sample_data;

  const enableDemoLogin = hideSampleData
    ? false
    : typeof obj.enable_demo_login === 'boolean'
      ? obj.enable_demo_login
      : true;

  return {
    hide_sample_data: hideSampleData,
    enable_demo_login: enableDemoLogin,
    enable_live_navigation:
      typeof obj.enable_live_navigation === 'boolean'
        ? obj.enable_live_navigation
        : true,
    enable_live_tracking:
      typeof obj.enable_live_tracking === 'boolean'
        ? obj.enable_live_tracking
        : true,
    geofence: {
      center_lat: asNum(
        geo.center_lat,
        DEFAULT_OPERATIONS_CONFIG.geofence.center_lat
      ),
      center_lng: asNum(
        geo.center_lng,
        DEFAULT_OPERATIONS_CONFIG.geofence.center_lng
      ),
      default_zoom: asNum(
        geo.default_zoom,
        DEFAULT_OPERATIONS_CONFIG.geofence.default_zoom
      ),
      service_radius_km: Math.max(
        1,
        asNum(
          geo.service_radius_km,
          DEFAULT_OPERATIONS_CONFIG.geofence.service_radius_km
        )
      ),
    },
    search_placeholders: asStringArray(
      obj.search_placeholders,
      DEFAULT_OPERATIONS_CONFIG.search_placeholders
    ),
    trending_suggestions: asStringArray(
      obj.trending_suggestions,
      DEFAULT_OPERATIONS_CONFIG.trending_suggestions
    ),
    prohibited_items: asStringArray(
      obj.prohibited_items,
      DEFAULT_OPERATIONS_CONFIG.prohibited_items
    ),
    module_switches: {
      explore: normalizeSwitch(switches.explore),
      marketplace: normalizeSwitch(switches.marketplace),
      bulletin: normalizeSwitch(switches.bulletin),
      pick_n_drop: normalizeSwitch(switches.pick_n_drop),
      vehicle_bookings: normalizeSwitch(switches.vehicle_bookings),
      print_orders: normalizeSwitch(switches.print_orders),
      booking_venues: normalizeSwitch(switches.booking_venues),
      hotel_stays: normalizeSwitch(switches.hotel_stays),
      shop_orders: normalizeSwitch(switches.shop_orders),
      food_orders: normalizeSwitch(switches.food_orders),
      real_estate: normalizeSwitch(switches.real_estate),
    },
    shop_orders: normalizeSwitch(switches.shop_orders ?? obj.shop_orders).enabled,
    food_orders: normalizeSwitch(switches.food_orders ?? obj.food_orders).enabled,
  };
}

export function normalizePricingSurcharges(
  raw: unknown,
  legacyBulletinPassRaw?: unknown
): PricingSurchargesConfig {
  const obj = asObj(raw);
  const legacyObj = asObj(legacyBulletinPassRaw);

  return {
    fragile_crate_inr: Math.max(
      0,
      asNum(obj.fragile_crate_inr, DEFAULT_PRICING_SURCHARGES.fragile_crate_inr)
    ),
    bulk_sack_inr: Math.max(
      0,
      asNum(obj.bulk_sack_inr, DEFAULT_PRICING_SURCHARGES.bulk_sack_inr)
    ),
    extra_cylinder_inr: Math.max(
      0,
      asNum(
        obj.extra_cylinder_inr,
        DEFAULT_PRICING_SURCHARGES.extra_cylinder_inr
      )
    ),
    bulletin_single_post_inr: Math.max(
      1,
      Math.round(
        asNum(
          obj.bulletin_single_post_inr ?? legacyObj.price_inr,
          DEFAULT_PRICING_SURCHARGES.bulletin_single_post_inr
        )
      )
    ),
    bulletin_single_post_days: Math.max(
      1,
      Math.round(
        asNum(
          obj.bulletin_single_post_days ?? legacyObj.duration_days,
          DEFAULT_PRICING_SURCHARGES.bulletin_single_post_days
        )
      )
    ),
  };
}

export function normalizeLegalPages(raw: unknown): LegalPagesConfig {
  const obj = asObj(raw);
  return {
    terms_md: asStr(obj.terms_md, DEFAULT_LEGAL_PAGES.terms_md),
    privacy_md: asStr(obj.privacy_md, DEFAULT_LEGAL_PAGES.privacy_md),
    refund_policy_md: asStr(
      obj.refund_policy_md,
      DEFAULT_LEGAL_PAGES.refund_policy_md
    ),
    updated_at: asStr(obj.updated_at, DEFAULT_LEGAL_PAGES.updated_at),
  };
}

export function normalizeOnboardingAndReferrals(
  raw: unknown,
  fallbackSupportWhatsapp?: string
): OnboardingAndReferralsConfig {
  const obj = asObj(raw);
  const rawSupportWa = asStr(obj.support_whatsapp, '').trim();
  const fallbackWa = (fallbackSupportWhatsapp || '').trim();
  return {
    driver_registration_fee_inr: Math.max(
      0,
      Math.round(
        asNum(
          obj.driver_registration_fee_inr,
          DEFAULT_ONBOARDING_AND_REFERRALS.driver_registration_fee_inr
        )
      )
    ),
    business_registration_fee_inr: Math.max(
      0,
      Math.round(
        asNum(
          obj.business_registration_fee_inr,
          DEFAULT_ONBOARDING_AND_REFERRALS.business_registration_fee_inr
        )
      )
    ),
    advertiser_registration_fee_inr: Math.max(
      0,
      Math.round(
        asNum(
          obj.advertiser_registration_fee_inr,
          DEFAULT_ONBOARDING_AND_REFERRALS.advertiser_registration_fee_inr
        )
      )
    ),
    registration_fee_note: asStr(
      obj.registration_fee_note,
      DEFAULT_ONBOARDING_AND_REFERRALS.registration_fee_note
    ),
    referrals_enabled: asBool(
      obj.referrals_enabled,
      DEFAULT_ONBOARDING_AND_REFERRALS.referrals_enabled
    ),
    referral_reward_summary: asStr(
      obj.referral_reward_summary,
      DEFAULT_ONBOARDING_AND_REFERRALS.referral_reward_summary
    ),
    default_referral_credit_inr: Math.max(
      0,
      Math.round(
        asNum(
          obj.default_referral_credit_inr,
          DEFAULT_ONBOARDING_AND_REFERRALS.default_referral_credit_inr
        )
      )
    ),
    support_whatsapp: rawSupportWa || fallbackWa,
  };
}

/**
 * Builds pre-sorted nested 3-level category trees grouped by `entity_type`.
 */
export function buildNestedCategoryTrees(
  flatNodes: Array<Omit<NestedCategoryNode, 'children'> | NestedCategoryNode>
): CategoriesByEntityMap {
  const result: CategoriesByEntityMap = {
    listing: [],
    product: [],
    bulletin: [],
    vehicle: [],
  };

  const nodeMap = new Map<string, NestedCategoryNode>();
  for (const raw of flatNodes) {
    if (!raw || !raw.id) continue;
    const iconKey =
      typeof raw.icon_key === 'string' && raw.icon_key.trim()
        ? raw.icon_key.trim()
        : raw.icon || 'tag';
    const accentColor =
      typeof raw.accent_color === 'string' && raw.accent_color.trim()
        ? raw.accent_color.trim()
        : raw.color_hex || '#2563EB';
    nodeMap.set(raw.id, {
      id: raw.id,
      entity_type: raw.entity_type,
      root_key:
        typeof raw.root_key === 'string' && raw.root_key.trim()
          ? raw.root_key.trim()
          : !raw.parent_id
            ? raw.slug
            : null,
      parent_id: raw.parent_id ?? null,
      depth: Number(raw.depth ?? (raw.parent_id ? 2 : 1)),
      path_ids: Array.isArray(raw.path_ids)
        ? raw.path_ids.map((id) => String(id))
        : [],
      is_system_root: Boolean(raw.is_system_root ?? false),
      slug: raw.slug,
      display_name: raw.display_name,
      description:
        typeof raw.description === 'string' ? raw.description : null,
      icon: iconKey,
      color_hex: accentColor,
      icon_key: iconKey,
      accent_color: accentColor,
      sort_order: Number(raw.sort_order ?? 0),
      is_active: Boolean(raw.is_active ?? true),
      children: [],
    });
  }

  for (const node of nodeMap.values()) {
    if (node.parent_id && nodeMap.has(node.parent_id)) {
      const parent = nodeMap.get(node.parent_id)!;
      if (parent.entity_type === node.entity_type) {
        parent.children.push(node);
        continue;
      }
    }
    if (result[node.entity_type]) {
      result[node.entity_type].push(node);
    }
  }

  const normalizeAndSortRecursive = (
    nodes: NestedCategoryNode[],
    ancestorPath: string[],
    inheritedRootKey: string | null
  ) => {
    nodes.sort((a, b) => {
      if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
      return a.display_name.localeCompare(b.display_name);
    });
    for (const node of nodes) {
      const computedPath = [...ancestorPath, node.id];
      const computedRootKey =
        node.root_key || inheritedRootKey || node.slug;
      node.root_key = computedRootKey;
      node.depth = Math.min(3, Math.max(1, computedPath.length));
      if (!node.path_ids || node.path_ids.length === 0) {
        node.path_ids = computedPath;
      }
      if (node.children.length > 0) {
        normalizeAndSortRecursive(
          node.children,
          computedPath,
          computedRootKey
        );
      }
    }
  };

  normalizeAndSortRecursive(result.listing, [], null);
  normalizeAndSortRecursive(result.product, [], null);
  normalizeAndSortRecursive(result.bulletin, [], null);
  normalizeAndSortRecursive(result.vehicle, [], null);

  return result;
}

/**
 * Resolves a category's own ID & slug plus all active descendants' IDs & slugs
 * so filtering by any parent category automatically matches its nested children.
 * Supports `path_ids` materialized paths (v16b) as well as parent_id traversal.
 */
export function collectCategorySubtree(
  flatNodes: NestedCategoryNode[],
  categoryIdOrSlug: string | null | undefined,
  entityType?: CategoryEntityType
): { ids: string[]; slugs: string[]; rootKey: string | null } {
  const needle = (categoryIdOrSlug || '').trim();
  if (!needle || flatNodes.length === 0) {
    return { ids: [], slugs: [], rootKey: null };
  }

  const scoped = entityType
    ? flatNodes.filter((n) => n.entity_type === entityType && n.is_active)
    : flatNodes.filter((n) => n.is_active);

  const needleLower = needle.toLowerCase();
  const root =
    scoped.find((n) => n.id === needle) ||
    scoped.find((n) => n.slug.toLowerCase() === needleLower) ||
    scoped.find(
      (n) =>
        !n.parent_id &&
        typeof n.root_key === 'string' &&
        n.root_key.toLowerCase() === needleLower
    );

  if (!root) {
    return { ids: [], slugs: [needle], rootKey: null };
  }

  const childrenByParent = new Map<string, NestedCategoryNode[]>();
  for (const node of scoped) {
    if (!node.parent_id) continue;
    const list = childrenByParent.get(node.parent_id) || [];
    list.push(node);
    childrenByParent.set(node.parent_id, list);
  }

  const ids: string[] = [];
  const slugs: string[] = [];
  const visited = new Set<string>();
  const queue: NestedCategoryNode[] = [root];

  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (visited.has(curr.id)) continue;
    visited.add(curr.id);
    ids.push(curr.id);
    slugs.push(curr.slug);
    const kids = childrenByParent.get(curr.id);
    if (kids && kids.length > 0) {
      queue.push(...kids);
    }
  }

  // Also include any node whose materialized path_ids includes root.id
  for (const node of scoped) {
    if (
      !visited.has(node.id) &&
      Array.isArray(node.path_ids) &&
      node.path_ids.includes(root.id)
    ) {
      visited.add(node.id);
      ids.push(node.id);
      slugs.push(node.slug);
    }
  }

  return {
    ids,
    slugs,
    rootKey: root.root_key ?? (!root.parent_id ? root.slug : null),
  };
}
