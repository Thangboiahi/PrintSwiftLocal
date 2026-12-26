'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { showToast } from '@/components/ui/ToastProvider';
import {
  friendlyListingSaveError,
  stripAdminOnlyListingFields,
} from '@/lib/listings/save-errors';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Info,
  ChevronDown,
  Clock,
  Compass,
  CreditCard,
  Eye,
  ExternalLink,
  Landmark,
  Layers,
  Loader2,
  Lock,
  MapPin,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { MapCardRegistry } from '@/components/verticals/MapCardRegistry';
import type { PrintProfileBadgeSummary } from '@/lib/print-orders/client-helpers';
import { ConsoleLivePreviewModal } from '@/components/workspaces/shared/ConsoleLivePreviewModal';
import { PayPerCheckoutModal } from '@/components/monetization/PayPerCheckoutModal';
import {
  calculateClientPayPerQuote,
  convertSqftToUnit,
  DEFAULT_PAY_PER_CONFIGS,
  evaluateOwnerQuotaStatus,
  fetchPayPerPricingConfig,
  formatAreaEquivalentHint,
  type OwnerQuotaEvaluation,
  type PayPerModuleKey,
  type PayPerPricingConfig,
} from '@/lib/monetization/pay-per';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { SuggestLocalityModal } from '@/components/shared/SuggestLocalityModal';
import { toast } from '@/components/ui/ToastProvider';
import { DaywiseHoursEditor } from '@/components/shared/DaywiseHoursEditor';
import {
  normalizeDaywiseHours,
  type DaywiseHoursMap,
} from '@/lib/hours/daywise';
import type { ListingBookingMode } from '@/lib/bookings/bus-types';
import { PhoneInputWithCountry } from '@/components/ui/PhoneInputWithCountry';
import { RichTextEditor } from '@/components/ui/RichTextEditor';
import { ScrollableTabRail } from '@/components/workspaces/superadmin/ScrollableTabRail';
import { resolveLocalityCoordinates } from '@/lib/geography/localityTree';
import { useAuth } from '@/lib/auth';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import {
  fetchPaymentPolicyForScope,
  normalizePaymentMode,
  type PaymentFeaturePolicyRow,
  type PaymentMode,
} from '@/lib/payments/resolver';
import { isUuid } from '@/lib/payments/types';
import { formatIndianPropertyPrice } from '@/lib/real-estate/helpers';
import { calculateListingCompleteness } from '@/lib/rules';
import {
  useEntitlements,
  useOwnerCapabilities,
} from '@/lib/subscriptions/entitlements';
import { useEffectiveEntitlements } from '@/lib/subscriptions/useEffectiveEntitlements';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { addDelegateByUserId } from '@/lib/supabase/delegations';
import type {
  LatLngPoint,
  Listing,
  ListingStatus,
  PropertyType,
} from '@/lib/types';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { stripRichTextToPlain } from '@/lib/utils/sanitize-rich-text';
import {
  getCategoryBreadcrumbPath,
  resolveListingRootKey,
} from '@/lib/taxonomy/categories';
import type { ListingVertical } from '@/lib/verticals/types';
import {
  StaffDelegationManager,
  type StagedStaffDelegation,
} from '../StaffDelegationManager';
import {
  ListingMediaEditor,
  revokeMediaDraftPreviews,
  uploadStagedListingMedia,
  type ListingMediaDraft,
  type StagedPanorama360View,
} from './ListingMediaEditor';
import { YouTubeUrlInputSection } from '@/components/media/YouTubeUrlInputSection';
import { extractValidYouTubeUrls } from '@/lib/media/youtube';
import { ListingVerticalFieldsSection } from './ListingVerticalFieldsSection';
import {
  buildVerticalSummary,
  createInitialVerticalBundle,
  fetchConfiguredBookingUnitsCount,
  hydrateVerticalProfileFromSupabase,
  saveVerticalProfileToSupabase,
  VERTICAL_OPTIONS,
  verticalToLegacyCategory,
  type VerticalFormBundle,
} from './listingVerticalProfiles';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { guardWrite } from '@/lib/supabase/write-guard';
import { discardStagedStoragePaths } from '@/hooks/useStagedMedia';
import { FeatureSwitchboardGrid } from '@/components/workspaces/owner/ListingFeatureSwitchboardModal';
import {
  COMMERCIAL_VERTICAL_LABELS,
  FREE_DIRECTORY_LIMITS,
  PAID_LISTING_FEATURE_KEYS,
  VERTICAL_STARTER_PLAN_LABELS,
  isCommercialVertical,
  mergeVerticalEntitlementInputs,
  resolveListingFormEntitlements,
  resolveVerticalPlanBadge,
  sanitizeListingFeatureConfig,
  type ListingFormEntitlements,
} from '@/lib/entitlements/vertical-feature-matrix';
import {
  BOOKING_SUB_MODULE_KEYS_CAP,
  normalizeFeatureConfig,
  resolveActiveCustomerModules,
  resolveListingCapabilities,
  resolvePrimaryCtaLabel,
  type BookingSubModuleKey,
  type ListingFeatureConfig,
  type OwnerPlanEntitlementSnapshot,
  type ResolvedBookingSubModulesMap,
} from '@/lib/listings/resolve-capabilities';
import {
  BookingSubModulesStep3SetupCard,
  deriveBookingModeFromSubModules,
  getActiveBookingSubModuleKeys,
  getDefaultBookingSubModuleForVertical,
} from './ListingBookingSubModulesCard';

export interface ListingEditorModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  initialListing?: Listing | null;
  defaultHubId?: string | null;
  defaultVertical?: ListingVertical;
  isStaffMode?: boolean;
  activePlanName?: string;
  activeAddOns?: string[];
  usedStorefrontsCount?: number;
  maxStorefrontsCount?: number | null;
  onClose: () => void;
  onSaved?: (
    savedListingId: string,
    savedStatus: ListingStatus
  ) => void | Promise<void>;
}

type EditorStepId = 'core' | 'features' | 'vertical' | 'media_hours';

const HOURS_PRESETS: Array<{ label: string; value: string }> = [
  { label: 'Mon–Sat 9 AM – 6 PM', value: 'Mon–Sat: 9:00 AM – 6:00 PM' },
  { label: 'Daily 8 AM – 9 PM', value: 'Daily: 8:00 AM – 9:00 PM' },
  { label: '24×7 Open', value: 'Open 24 Hours (24×7)' },
  { label: 'Mon–Fri Office Hours', value: 'Mon–Fri: 9:30 AM – 5:00 PM' },
];

const STEP_ITEMS: Array<{ id: EditorStepId; label: string; testId: string }> = [
  {
    id: 'core',
    label: '1. Identity',
    testId: 'editor-step-tab-core',
  },
  {
    id: 'features',
    label: '2. Features',
    testId: 'editor-step-tab-features',
  },
  {
    id: 'vertical',
    label: '3. Setup',
    testId: 'editor-step-tab-vertical',
  },
  {
    id: 'media_hours',
    label: '4. Media & Hours',
    testId: 'editor-step-tab-media_hours',
  },
];

const VERTICAL_SUBCATEGORY_CATALOG: Record<ListingVertical, string[]> = {
  print_digital: [
    'Xerox & Document Printing',
    'Digital Press & Flex Banner',
    'Photo Studio & ID Prints',
    'Cyber Café & Form Filling',
    'Spiral Binding & Lamination',
    'Stationery & Print Counter',
  ],
  restaurant_food: [
    'Restaurant & Dining',
    'Café & Coffee House',
    'Bakery & Confectionery',
    'Fast Food & Momos',
    'Traditional / Local Kitchen',
    'Cloud Kitchen & Takeaway',
  ],
  shop_catalogue: [
    'Grocery & Daily Needs',
    'Pharmacy & Medical Store',
    'Electronics & Mobile Shop',
    'Hardware & Building Materials',
    'Clothing, Fashion & Tailoring',
    'Bookstore & Stationery',
  ],
  booking_venue: [
    'Football & Futsal Turf',
    'Badminton / Indoor Court',
    'Community Hall & Auditorium',
    'Conference & Event Venue',
    'Recording / Photography Studio',
    'Gym & Fitness Arena',
  ],
  hotel_stay: [
    'Homestay & Guest House',
    'Hotel & Suites',
    'Traveller Lodge',
    'Resort & Farm Stay',
    'Service Apartment',
  ],
  real_estate: [
    'Residential Plot / Land',
    'Independent House / Villa',
    'Apartment / Flat',
    'Commercial Shop / Office',
    'PG / Hostel Room',
    'Agricultural / Farm Land',
  ],
  general: [
    'Local Retail & Services',
    'Clinic & Healthcare',
    'Coaching & Tuition Center',
    'Salon, Spa & Grooming',
    'Auto Workshop & Garage',
    'Home Repair & Technician',
  ],
  public_civic: [
    'Government Office',
    'Hospital & Emergency',
    'Police & Fire Station',
    'Bank & ATM',
    'School & College',
    'Transport Terminal',
  ],
};

interface SerializedSessionDraft {
  activeStep: EditorStepId;
  vertical: ListingVertical;
  featureConfig?: ListingFeatureConfig;
  title: string;
  subcategory: string;
  shortDescription: string;
  description: string;
  contactPhone: string;
  whatsapp: string;
  sameAsPhone: boolean;
  contactEmail: string;
  hubId: string;
  localityId: string | null;
  localityName: string;
  address: string;
  tagsText: string;
  coordinates: LatLngPoint;
  openingHours: string;
  bundle: VerticalFormBundle;
  stagedStaff: StagedStaffDelegation[];
  paymentMode?: PaymentMode;
  savedAt: string;
}


const INPUT_CLASS =
  'w-full px-3 py-2 rounded-xl bg-[var(--ps-bg)] border border-[var(--ps-border)] text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]';
const LABEL_CLASS =
  'block text-[11px] font-semibold text-[var(--ps-text-muted)] mb-1';

function extractExistingLogoUrl(listing?: Listing | null): string | null {
  if (!listing) return null;
  const rec = listing as unknown as Record<string, unknown>;
  const summary = (listing.vertical_summary || {}) as Record<string, unknown>;
  const candidate =
    rec.logo_url ||
    rec.logoUrl ||
    summary.logo_url ||
    summary.brand_logo_url ||
    null;
  return typeof candidate === 'string' && candidate.trim()
    ? candidate.trim()
    : null;
}

function extractExistingPanoramas360(
  listing?: Listing | null
): StagedPanorama360View[] {
  if (!listing) return [];
  if (Array.isArray(listing.panoramas_360) && listing.panoramas_360.length > 0) {
    return listing.panoramas_360
      .filter((p) => Boolean(p?.url?.trim()))
      .map((p, idx) => ({
        id: p.id || `pano-${idx + 1}`,
        label: p.label || `360° View ${idx + 1}`,
        item: {
          previewUrl: p.url,
          width: p.width || 2048,
          height: p.height || 1024,
          isStagedNew: false,
        },
        aspectRatioLabel: '2:1 Equirectangular',
      }));
  }
  const rePanos = listing.realEstateDetails?.panoramas || [];
  if (rePanos.length > 0) {
    return rePanos
      .filter((p) => Boolean(p?.imageUrl?.trim()))
      .map((p, idx) => ({
        id: p.id || `pano-${idx + 1}`,
        label: p.name || `360° View ${idx + 1}`,
        item: {
          previewUrl: p.imageUrl,
          width: p.width || 2048,
          height: p.height || 1024,
          isStagedNew: false,
        },
        aspectRatioLabel: '2:1 Equirectangular',
      }));
  }
  const singleUrl = listing.realEstateDetails?.panoramaUrl;
  if (singleUrl && singleUrl.trim()) {
    return [
      {
        id: 'pano-primary',
        label: 'Main 360° View',
        item: {
          previewUrl: singleUrl.trim(),
          width: 2048,
          height: 1024,
          isStagedNew: false,
        },
        aspectRatioLabel: '2:1 Equirectangular',
      },
    ];
  }
  return [];
}

function summarizeActiveVerticalFeatures(
  vertical: ListingVertical,
  bundle: VerticalFormBundle
): string[] {
  if (vertical === 'print_digital') {
    const list: string[] = [];
    if (bundle.print.isAcceptingOrders) list.push('Online Print Ordering');
    if (bundle.print.turnaroundBadge === 'express_30m')
      list.push('Express 30m SLA');
    if (bundle.print.supportsPickNDrop) list.push('Pick N Drop Dispatch');
    return list.length > 0 ? list : ['Directory Print Listing'];
  }
  if (vertical === 'restaurant_food') {
    const list: string[] = [];
    if (bundle.restaurant.isKitchenOpen) list.push('Online Menu Ordering');
    if (bundle.restaurant.allowTableBooking) list.push('Table Reservations');
    if (bundle.restaurant.allowPickNDrop) list.push('Pick N Drop Food Delivery');
    return list.length > 0 ? list : ['Food & Café Directory Card'];
  }
  if (vertical === 'shop_catalogue') {
    const list: string[] = [];
    if (bundle.shop.isAcceptingOrders) list.push('Online Basket Checkout');
    if (bundle.shop.allowCounterPickup) list.push('Counter Pickup & Stock Sync');
    if (bundle.shop.allowPickNDrop) list.push('Pick N Drop Dispatch');
    return list.length > 0 ? list : ['Retail Storefront Card'];
  }
  if (vertical === 'booking_venue') {
    const list: string[] = [];
    if (bundle.booking.isActive) {
      list.push('Online Slot Booking Calendar');
      list.push('Listed in /bookings Hub');
    }
    return list.length > 0 ? list : ['Venue Directory Card'];
  }
  if (vertical === 'hotel_stay') {
    const list: string[] = [];
    if (bundle.hotel.isAcceptingBookings) {
      list.push('Online Room & Stay Booking');
      list.push('Listed in /bookings Hub');
    }
    if (bundle.hotel.starterTotalRooms > 1) {
      list.push(`${bundle.hotel.starterTotalRooms} Rooms Inventory`);
    }
    return list.length > 0 ? list : ['Stay Directory Card'];
  }
  if (vertical === 'real_estate') {
    const list: string[] = [];
    if (bundle.realEstate.boundaryPolygon.length >= 3) {
      list.push('Zoom-In Interactive Plot Polygon');
    }
    if (bundle.realEstate.contactRevealPolicy === 'after_visit_accept') {
      list.push('Gated Site Visit Queue');
    } else {
      list.push('Direct Owner Call');
    }
    if (!bundle.realEstate.showExactPin) {
      list.push('Approx Locality Privacy Halo');
    }
    return list;
  }
  if (vertical === 'public_civic') {
    return [
      bundle.civic.is24x7 ? '24×7 Civic Helpline' : 'Civic Directory Record',
      `${bundle.civic.helplines.length} Helpline(s)`,
    ];
  }
  return ['Direct Phone & WhatsApp Callback', 'Pick N Drop Pin Snap'];
}

export function ListingEditorModal({
  isOpen,
  mode,
  initialListing,
  defaultHubId,
  defaultVertical = 'general',
  isStaffMode = false,
  activePlanName,
  activeAddOns,
  usedStorefrontsCount,
  maxStorefrontsCount,
  onClose,
  onSaved,
}: ListingEditorModalProps) {
  const mounted = useHydrated();
  useModalLock(Boolean(isOpen));

  const { user, session, role: authRole, fullName: authFullName } = useAuth();
  const { setStatus } = useAppStatus();
  const { hubs, activeHub, hubLocalities, categoriesFlat } = useAppConfig();

  const userRoleLower = String(
    authRole || user?.user_metadata?.role || ''
  ).toLowerCase();
  const isSuperAdmin =
    userRoleLower === 'super_admin' || userRoleLower === 'admin';
  const isHubManager = userRoleLower === 'hub_manager';
  const isPrivilegedOfficialRole = isSuperAdmin || isHubManager;
  const resolvedActorName =
    authFullName ||
    String(
      user?.user_metadata?.full_name ||
        user?.email?.split('@')[0] ||
        'Business Partner'
    );

  const existingListingId =
    mode === 'edit' && initialListing?.id && isUuid(initialListing.id)
      ? initialListing.id
      : null;
  const entitlementOwnerId = initialListing?.ownerId || user?.id || null;
  const storedVertical = resolveListingRootKey(
    initialListing?.root_key || initialListing?.listing_vertical || defaultVertical,
    initialListing?.category,
    initialListing?.is_civic_record
  );
  const [vertical, setVertical] = useState<ListingVertical>(storedVertical);
  // v40q1 (C4-04): listing-scoped entitlements follow the listing's STORED root key.
  // Once the owner switches business type (e.g. a General Store draft -> Print & Digital),
  // resolve owner-level entitlements exactly like a new listing; the DB binding trigger
  // still re-validates feature_config against the saved vertical.
  const entitlementListingId =
    existingListingId && vertical === storedVertical ? existingListingId : null;
  const {
    limit,
    can,
    entitlements: serverEffectiveEntitlements,
    loading: serverEntitlementsLoading,
  } = useEffectiveEntitlements(entitlementOwnerId, entitlementListingId);
  const {
    hasFeature: hasV15bFeature,
    entitlements: v15bEntitlements,
    canUseCategory,
  } = useEntitlements(entitlementOwnerId, entitlementListingId);
  const ownerCaps = useOwnerCapabilities(
    entitlementOwnerId,
    existingListingId,
    isSuperAdmin
  );

  // v17c Real Estate Quota vs. Pay-Per state
  const [reQuotaEval, setReQuotaEval] =
    useState<OwnerQuotaEvaluation | null>(null);
  const [rePricingConfig, setRePricingConfig] = useState<PayPerPricingConfig>(
    () => DEFAULT_PAY_PER_CONFIGS.real_estate_sale
  );
  const [rePayPerSelectedDays, setRePayPerSelectedDays] = useState<number>(30);
  const [optInRealEstatePayPer, setOptInRealEstatePayPer] =
    useState<boolean>(false);
  const [pendingPayPerCheckout, setPendingPayPerCheckout] = useState<{
    listingId: string;
    listingTitle: string;
    savedStatus: ListingStatus;
    moduleKey: PayPerModuleKey;
    priceInr: number;
    areaSqft: number;
  } | null>(null);
  const ownerOnlinePaymentEntitled =
    isSuperAdmin ||
    v15bEntitlements.is_super_admin_bypass ||
    hasV15bFeature('online_payment');

  const hasActiveListingPaidPass = Boolean(
    initialListing?.paid_until &&
      Number.isFinite(Date.parse(initialListing.paid_until)) &&
      Date.parse(initialListing.paid_until) > Date.now()
  );
  const ownerYoutubeEntitled = Boolean(
    isSuperAdmin ||
      isPrivilegedOfficialRole ||
      v15bEntitlements.is_super_admin_bypass ||
      v15bEntitlements.allow_listing_youtube ||
      ownerCaps.allowListingYoutube ||
      can('listing_youtube_embeds') ||
      hasActiveListingPaidPass
  );
  const planYoutubeVideosQuota = useMemo<number | null>(() => {
    if (
      isSuperAdmin ||
      isPrivilegedOfficialRole ||
      v15bEntitlements.is_super_admin_bypass
    ) {
      return null;
    }
    if (!ownerYoutubeEntitled) return 0;
    if (v15bEntitlements.max_youtube_videos_per_listing === null) return null;
    if (ownerCaps.maxYoutubeVideosPerListing === null) return null;
    const effLim = limit('max_youtube_videos_per_listing');
    if (effLim < 0) return null;
    const candidate = Math.max(
      Number(v15bEntitlements.max_youtube_videos_per_listing || 0),
      Number(ownerCaps.maxYoutubeVideosPerListing || 0),
      effLim
    );
    if (candidate > 0) return candidate;
    return hasActiveListingPaidPass ? 3 : 2;
  }, [
    isSuperAdmin,
    isPrivilegedOfficialRole,
    v15bEntitlements.is_super_admin_bypass,
    v15bEntitlements.max_youtube_videos_per_listing,
    ownerCaps.maxYoutubeVideosPerListing,
    ownerYoutubeEntitled,
    hasActiveListingPaidPass,
    limit,
  ]);
  const [youtubeUrls, setYoutubeUrls] = useState<string[]>(() =>
    extractValidYouTubeUrls(initialListing?.youtube_urls)
  );

  // v31a: Plan-backed storage-saving caps (Free=4/0, Starter=8/2, Pro=12/5, Admin=15/8)
  const [missingPopoverOpen, setMissingPopoverOpen] = useState(false);

  const draftStorageKey = useMemo(
    () => `dd_listing_draft_${user?.id || 'anon'}_${existingListingId || 'new'}`,
    [user?.id, existingListingId]
  );

  const [activeStep, setActiveStep] = useState<EditorStepId>('core');

  const [lockedVerticalNotice, setLockedVerticalNotice] = useState<string | null>(
    null
  );
  const [workspaceQuotaSummary, setWorkspaceQuotaSummary] = useState<{
    usedStorefronts: number;
    maxStorefronts: number | null;
    basePlanName: string;
    activeAddOns: string[];
  } | null>(null);

  const isCivicBlockedEdit = Boolean(
    initialListing &&
      (initialListing.listing_vertical === 'public_civic' ||
        initialListing.is_civic_record === true ||
        initialListing.category === 'public_place')
  );

  const isVerticalEntitled = useCallback(
    (v: ListingVertical): boolean => {
      if (v === 'public_civic') return false;
      // v40-N1: every commercial type is open (Free Directory Mode when not covered).
      if (isCommercialVertical(v)) return true;
      if (
        isSuperAdmin ||
        isPrivilegedOfficialRole ||
        v15bEntitlements.is_super_admin_bypass
      ) {
        return true;
      }
      const rootKeys = v15bEntitlements.allowed_root_keys || [];
      if (rootKeys.includes('*')) return true;
      return (
        rootKeys.includes(v) ||
        (v15bEntitlements.allowed_listing_types || []).includes(v)
      );
    },
    [
      isSuperAdmin,
      isPrivilegedOfficialRole,
      v15bEntitlements.is_super_admin_bypass,
      v15bEntitlements.allowed_root_keys,
      v15bEntitlements.allowed_listing_types,
    ]
  );

  const ownerPlanTierLabel = useMemo(() => {
    if (isPrivilegedOfficialRole || v15bEntitlements.is_super_admin_bypass) {
      return 'Admin Override';
    }
    const rpcName = workspaceQuotaSummary?.basePlanName?.trim();
    if (rpcName) return rpcName;
    const propName = activePlanName?.trim();
    if (propName) return propName;
    if (
      v15bEntitlements.has_active_subscription &&
      !v15bEntitlements.is_free_baseline
    ) {
      return 'Active Paid Plan';
    }
    return 'Default Free Tier';
  }, [
    isPrivilegedOfficialRole,
    v15bEntitlements.is_super_admin_bypass,
    v15bEntitlements.has_active_subscription,
    v15bEntitlements.is_free_baseline,
    workspaceQuotaSummary?.basePlanName,
    activePlanName,
  ]);

  const resolvedUsedStorefronts =
    workspaceQuotaSummary?.usedStorefronts ??
    (typeof usedStorefrontsCount === 'number' ? usedStorefrontsCount : 0);

  const resolvedMaxStorefronts: number | null =
    isPrivilegedOfficialRole || v15bEntitlements.is_super_admin_bypass
      ? null
      : workspaceQuotaSummary
        ? workspaceQuotaSummary.maxStorefronts
        : maxStorefrontsCount !== undefined
          ? maxStorefrontsCount
          : v15bEntitlements.max_listings;

  const resolvedActiveAddOns = useMemo(() => {
    if (workspaceQuotaSummary && workspaceQuotaSummary.activeAddOns.length > 0) {
      return workspaceQuotaSummary.activeAddOns;
    }
    return Array.isArray(activeAddOns) ? activeAddOns.filter(Boolean) : [];
  }, [workspaceQuotaSummary, activeAddOns]);

  const isAtStorefrontCreateCap = Boolean(
    mode === 'create' &&
      !isPrivilegedOfficialRole &&
      !isStaffMode &&
      resolvedMaxStorefronts !== null &&
      resolvedUsedStorefronts >= resolvedMaxStorefronts
  );

  const planMediaQuota = useMemo(() => {
    if (isPrivilegedOfficialRole || v15bEntitlements.is_super_admin_bypass) {
      return 15;
    }
    if (v15bEntitlements.max_gallery_photos === null) return 15;
    if (
      v15bEntitlements.has_active_subscription &&
      !v15bEntitlements.is_free_baseline
    ) {
      const explicit = v15bEntitlements.max_gallery_photos;
      if (typeof explicit === 'number' && explicit > 0) {
        return Math.min(15, explicit);
      }
      return vertical === 'real_estate' ? 12 : 8;
    }
    const eff = limit('max_gallery_photos');
    return eff > 0 ? Math.min(15, eff) : 4;
  }, [isPrivilegedOfficialRole, v15bEntitlements, vertical, limit]);

  const plan360Quota = useMemo(() => {
    if (isPrivilegedOfficialRole || v15bEntitlements.is_super_admin_bypass) {
      return 8;
    }
    if (v15bEntitlements.max_360_views === null) return 8;
    if (
      v15bEntitlements.has_active_subscription &&
      !v15bEntitlements.is_free_baseline
    ) {
      const explicit = v15bEntitlements.max_360_views;
      if (typeof explicit === 'number' && explicit > 0) {
        return Math.min(8, explicit);
      }
      return vertical === 'real_estate' ? 5 : 2;
    }
    return 0;
  }, [isPrivilegedOfficialRole, v15bEntitlements, vertical]);

  // v40-N1: Subscription × Business-type binding. Any of the 6 commercial types can be
  // listed; a type the paid plan does not cover runs in Free Directory Mode.
  const verticalMatrixInput = useMemo(
    () =>
      mergeVerticalEntitlementInputs(
        v15bEntitlements,
        serverEffectiveEntitlements,
        Boolean(isSuperAdmin || isPrivilegedOfficialRole)
      ),
    [v15bEntitlements, serverEffectiveEntitlements, isSuperAdmin, isPrivilegedOfficialRole]
  );
  const formEntitlements: ListingFormEntitlements | null = useMemo(
    () =>
      isCommercialVertical(vertical)
        ? resolveListingFormEntitlements(verticalMatrixInput, vertical)
        : null,
    [verticalMatrixInput, vertical]
  );
  const isFreeDirectoryMode = Boolean(
    formEntitlements &&
      formEntitlements.mode === 'free_directory_mode' &&
      !formEntitlements.isAdminBypass
  );
  const mediaLimitContextLabel = isFreeDirectoryMode
    ? 'Free Directory Mode'
    : ownerPlanTierLabel;
  const maxMediaQuota = isFreeDirectoryMode
    ? FREE_DIRECTORY_LIMITS.maxPhotos
    : planMediaQuota;
  const max360Quota = isFreeDirectoryMode ? FREE_DIRECTORY_LIMITS.max360 : plan360Quota;
  const effectiveYoutubeEntitled = Boolean(
    !isFreeDirectoryMode && ownerYoutubeEntitled
  );
  const maxYoutubeVideosQuota: number | null = isFreeDirectoryMode
    ? FREE_DIRECTORY_LIMITS.maxYoutube
    : planYoutubeVideosQuota;
  const matrixReady = Boolean(serverEffectiveEntitlements) && !serverEntitlementsLoading;
  const sanitizeFeatureConfigForSave = useCallback(
    (cfg: ListingFeatureConfig): ListingFeatureConfig =>
      matrixReady && isCommercialVertical(vertical)
        ? (sanitizeListingFeatureConfig(
            cfg as unknown as Record<string, unknown>,
            verticalMatrixInput,
            vertical
          ) as unknown as ListingFeatureConfig)
        : cfg,
    [matrixReady, vertical, verticalMatrixInput]
  );
  const [categoryId, setCategoryId] = useState<string | null>(
    initialListing?.category_id ?? null
  );
  const [isBookingCounter, setIsBookingCounter] = useState<boolean>(
    Boolean(initialListing?.is_booking_counter)
  );
  const [paymentMode, setPaymentMode] = useState<PaymentMode>(
    normalizePaymentMode(initialListing?.payment_mode)
  );
  const [verticalPaymentPolicy, setVerticalPaymentPolicy] =
    useState<PaymentFeaturePolicyRow | null>(null);
  const [title, setTitle] = useState(initialListing?.title || '');
  const [subcategory, setSubcategory] = useState(
    initialListing?.subcategory ||
      VERTICAL_SUBCATEGORY_CATALOG[
        initialListing?.listing_vertical || defaultVertical
      ]?.[0] ||
      'General'
  );
  const [shortDescription, setShortDescription] = useState(
    initialListing?.shortDescription || ''
  );
  const [description, setDescription] = useState(
    initialListing?.description || ''
  );
  const [paymentRefundPolicy, setPaymentRefundPolicy] = useState(
    initialListing?.payment_refund_policy || ''
  );
  const [contactPhone, setContactPhone] = useState(
    initialListing?.contactPhone || ''
  );
  const [whatsapp, setWhatsapp] = useState(initialListing?.whatsapp || '');
  const [sameAsPhone, setSameAsPhone] = useState(false);
  const [contactEmail, setContactEmail] = useState(
    initialListing?.contactEmail || ''
  );
  const [hubId, setHubId] = useState<string>(
    initialListing?.hub_id || defaultHubId || activeHub?.id || ''
  );
  const [localityId, setLocalityId] = useState<string | null>(
    initialListing?.locality_id ?? null
  );
  const [localityName, setLocalityName] = useState<string>(
    initialListing?.locality || ''
  );
  const [suggestLocalityOpen, setSuggestLocalityOpen] = useState(false);
  const [localityCoords, setLocalityCoords] = useState<LatLngPoint | null>(
    null
  );
  const [address, setAddress] = useState(initialListing?.address || '');
  const [tagsText, setTagsText] = useState(
    (initialListing?.custom_tags || []).join(', ')
  );
  const [coordinates, setCoordinates] = useState<LatLngPoint>(
    initialListing?.coordinates || {
      lat: activeHub?.center_lat || 24.3335,
      lng: activeHub?.center_lng || 93.6978,
    }
  );
  const [openingHours, setOpeningHours] = useState(
    initialListing?.opening_hours ||
      initialListing?.businessDetails?.openingHours ||
      initialListing?.serviceDetails?.workingHours ||
      initialListing?.sportsDetails?.openingHours ||
      initialListing?.publicPlaceDetails?.openingHours ||
      'Mon–Sat: 9:00 AM – 6:00 PM'
  );
  const [daywiseHours, setDaywiseHours] = useState<DaywiseHoursMap>(() =>
    normalizeDaywiseHours(
      initialListing?.daywise_hours,
      initialListing?.opening_hours ||
        initialListing?.businessDetails?.openingHours ||
        initialListing?.serviceDetails?.workingHours ||
        initialListing?.sportsDetails?.openingHours ||
        initialListing?.publicPlaceDetails?.openingHours ||
        null
    )
  );
  const [bookingEnabled, setBookingEnabled] = useState<boolean>(() => {
    if (typeof initialListing?.booking_enabled === 'boolean') {
      return initialListing.booking_enabled;
    }
    const initVert = initialListing?.listing_vertical || defaultVertical;
    return initVert === 'booking_venue' || initVert === 'hotel_stay';
  });
  const [bookingMode, setBookingMode] = useState<ListingBookingMode>(() => {
    const raw = String(initialListing?.booking_mode || '');
    const valid: ListingBookingMode[] = [
      'none',
      'slot_hourly',
      'day_hall',
      'nightly_stay',
      'per_seat_matrix',
      'per_person',
      'appointment_slot',
    ];
    if (valid.includes(raw as ListingBookingMode) && raw !== 'none') {
      return raw as ListingBookingMode;
    }
    const initVert = initialListing?.listing_vertical || defaultVertical;
    if (initVert === 'hotel_stay') return 'nightly_stay';
    if (initVert === 'booking_venue') return 'slot_hourly';
    return 'none';
  });

  const [bundle, setBundle] = useState<VerticalFormBundle>(() =>
    createInitialVerticalBundle(initialListing)
  );
  const [featureConfig, setFeatureConfig] = useState<ListingFeatureConfig>(() =>
    normalizeFeatureConfig(
      initialListing?.feature_config,
      initialListing?.listing_vertical || defaultVertical,
      Boolean(initialListing?.booking_enabled)
    )
  );
  const [mediaDraft, setMediaDraft] = useState<ListingMediaDraft>({
    logo: null,
    cover: null,
    gallery: [],
    panorama: null,
    panoramas360: [],
  });
  const [stagedStaff, setStagedStaff] = useState<StagedStaffDelegation[]>([]);

  const [isDirty, setIsDirty] = useState(false);
  // v26a: set immediately on successful submit so no close path can show the discard guard
  const bypassDirtyGuardRef = useRef(false);
  useEffect(() => {
    if (isOpen) bypassDirtyGuardRef.current = false;
  }, [isOpen]);
  const [resumedDraftNotice, setResumedDraftNotice] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);

  const [isHydratingVertical, setIsHydratingVertical] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // v40q1 (C4-01 UX): always bring a save error into view (the body may be scrolled down).
    if (errorBanner) {
      errorBannerRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [errorBanner]);
  const [confirmAction, setConfirmAction] = useState<{
    targetStatus: ListingStatus;
    title: string;
    description: string;
    confirmLabel: string;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Pass v17a: User-suggested leaf categories (pending_review) scoped to current user
  const [userPendingCategories, setUserPendingCategories] = useState<
    Array<{
      id: string;
      root_key: string;
      parent_id: string | null;
      depth: number;
      slug: string;
      display_name: string;
      review_status: 'pending_review' | 'official';
    }>
  >([]);
  const [showSuggestLeafForm, setShowSuggestLeafForm] = useState(false);
  const [suggestLeafParentId, setSuggestLeafParentId] = useState<string>('');
  const [suggestLeafName, setSuggestLeafName] = useState('');
  const [suggestLeafTouched, setSuggestLeafTouched] = useState(false);
  const [suggestLeafSubmitted, setSuggestLeafSubmitted] = useState(false);
  const [suggestLeafBusy, setSuggestLeafBusy] = useState(false);
  const [suggestLeafServerError, setSuggestLeafServerError] = useState<
    string | null
  >(null);

  const markDirty = useCallback(() => {
    setIsDirty(true);
  }, []);

  const handleFeatureConfigChange = useCallback(
    (nextConfig: ListingFeatureConfig) => {
      const bookingsOn = Boolean(nextConfig.bookings);
      const syncedBookingModules: Partial<Record<BookingSubModuleKey, boolean>> =
        bookingsOn
          ? { ...(nextConfig.booking_modules || {}) }
          : {
              turfs_courts: false,
              halls_venues: false,
              study_desks: false,
              hotel_rooms: false,
              ticketed_events: false,
            };

      const sanitizedNext: ListingFeatureConfig = {
        ...nextConfig,
        bookings: bookingsOn,
        booking_modules: syncedBookingModules,
      };

      setFeatureConfig(sanitizedNext);
      setBookingEnabled(bookingsOn);
      if (!bookingsOn) {
        setBookingMode('none');
      } else {
        const activeSubKeys = BOOKING_SUB_MODULE_KEYS_CAP.filter(
          (k) => syncedBookingModules[k] === true
        );
        if (activeSubKeys.length > 0) {
          const derived = deriveBookingModeFromSubModules(
            activeSubKeys,
            vertical,
            bookingMode
          );
          setBookingMode(derived.bookingMode);
        } else if (bookingMode === 'none') {
          setBookingMode(
            vertical === 'hotel_stay'
              ? 'nightly_stay'
              : vertical === 'booking_venue'
                ? 'slot_hourly'
                : 'appointment_slot'
          );
        }
      }
      setBundle((prev) => ({
        ...prev,
        shop: {
          ...prev.shop,
          isAcceptingOrders: Boolean(sanitizedNext.shop_catalogue),
          allowPickNDrop: Boolean(sanitizedNext.pick_n_drop),
        },
        restaurant: {
          ...prev.restaurant,
          isKitchenOpen: Boolean(sanitizedNext.restaurant_food),
          allowPickNDrop: Boolean(sanitizedNext.pick_n_drop),
        },
        print: {
          ...prev.print,
          isAcceptingOrders: Boolean(sanitizedNext.print_order),
          supportsPickNDrop: Boolean(sanitizedNext.pick_n_drop),
        },
        booking: {
          ...prev.booking,
          isActive: bookingsOn,
        },
        hotel: {
          ...prev.hotel,
          isAcceptingBookings: Boolean(
            bookingsOn &&
              (syncedBookingModules.hotel_rooms || vertical === 'hotel_stay')
          ),
        },
      }));
      markDirty();
    },
    [bookingMode, markDirty, vertical]
  );

  const handleToggleBookingSubModule = useCallback(
    (
      key: BookingSubModuleKey,
      nextEnabled: boolean,
      planModules: ReturnType<typeof resolveListingCapabilities>['bookingModules']
    ) => {
      const currentActive = getActiveBookingSubModuleKeys(
        featureConfig,
        planModules,
        vertical
      );
      const nextModules: Partial<Record<BookingSubModuleKey, boolean>> = {
        ...(featureConfig.booking_modules || {}),
      };
      for (const k of currentActive) {
        nextModules[k] = true;
      }
      nextModules[key] = nextEnabled;
      const nextActiveKeys = (
        Object.entries(nextModules) as Array<[BookingSubModuleKey, boolean | undefined]>
      )
        .filter(([, val]) => val === true)
        .map(([k]) => k);

      const derived = deriveBookingModeFromSubModules(
        nextActiveKeys,
        vertical,
        bookingMode
      );

      setBookingEnabled(derived.bookingEnabled);
      setBookingMode(derived.bookingMode);
      setFeatureConfig((prev) => ({
        ...prev,
        bookings: derived.bookingEnabled,
        booking_modules: nextModules,
      }));
      setBundle((prev) => ({
        ...prev,
        booking: {
          ...prev.booking,
          isActive: derived.bookingEnabled,
        },
        hotel: {
          ...prev.hotel,
          isAcceptingBookings: Boolean(
            nextModules.hotel_rooms || (vertical === 'hotel_stay' && derived.bookingEnabled)
          ),
        },
      }));
      markDirty();
    },
    [bookingMode, featureConfig, markDirty, vertical]
  );

  // Keep Step 3 vertical switches bidirectionally synced with Step 2 Feature Switchboard.
  const handleBundleChange = useCallback(
    (nextBundle: VerticalFormBundle) => {
      const prev = bundle;
      const patch: Partial<ListingFeatureConfig> = {};
      if (nextBundle.shop.isAcceptingOrders !== prev.shop.isAcceptingOrders) {
        patch.shop_catalogue = Boolean(nextBundle.shop.isAcceptingOrders);
      }
      if (nextBundle.restaurant.isKitchenOpen !== prev.restaurant.isKitchenOpen) {
        patch.restaurant_food = Boolean(nextBundle.restaurant.isKitchenOpen);
      }
      if (nextBundle.print.isAcceptingOrders !== prev.print.isAcceptingOrders) {
        patch.print_order = Boolean(nextBundle.print.isAcceptingOrders);
      }
      let nextBookingsValue: boolean | null = null;
      if (
        nextBundle.booking.isActive !== prev.booking.isActive ||
        nextBundle.hotel.isAcceptingBookings !== prev.hotel.isAcceptingBookings
      ) {
        nextBookingsValue =
          nextBundle.booking.isActive !== prev.booking.isActive
            ? Boolean(nextBundle.booking.isActive)
            : Boolean(nextBundle.hotel.isAcceptingBookings);
        patch.bookings = nextBookingsValue;
        if (!nextBookingsValue) {
          patch.booking_modules = {
            turfs_courts: false,
            halls_venues: false,
            study_desks: false,
            hotel_rooms: false,
            ticketed_events: false,
          };
        }
      }
      if (
        nextBundle.shop.allowPickNDrop !== prev.shop.allowPickNDrop ||
        nextBundle.restaurant.allowPickNDrop !== prev.restaurant.allowPickNDrop ||
        nextBundle.print.supportsPickNDrop !== prev.print.supportsPickNDrop
      ) {
        const nextPnd =
          nextBundle.shop.allowPickNDrop !== prev.shop.allowPickNDrop
            ? Boolean(nextBundle.shop.allowPickNDrop)
            : nextBundle.restaurant.allowPickNDrop !== prev.restaurant.allowPickNDrop
              ? Boolean(nextBundle.restaurant.allowPickNDrop)
              : Boolean(nextBundle.print.supportsPickNDrop);
        patch.pick_n_drop = nextPnd;
      }

      setBundle(nextBundle);
      if (nextBookingsValue !== null) {
        setBookingEnabled(nextBookingsValue);
        if (!nextBookingsValue) {
          setBookingMode('none');
        } else if (bookingMode === 'none') {
          setBookingMode(
            vertical === 'hotel_stay'
              ? 'nightly_stay'
              : vertical === 'booking_venue'
                ? 'slot_hourly'
                : 'appointment_slot'
          );
        }
      }
      if (Object.keys(patch).length > 0) {
        setFeatureConfig((curr) => ({ ...curr, ...patch }));
      }
      markDirty();
    },
    [bookingMode, bundle, markDirty, vertical]
  );

  // Load owner workspace quota summary (Base Plan + Active Add-Ons + Storefront usage)
  useEffect(() => {
    if (!isOpen || !entitlementOwnerId || !isSupabaseConfigured()) return;
    let active = true;
    queueMicrotask(() => {
      void supabase
        .rpc('get_owner_workspace_summary', {
          p_target_owner_id: entitlementOwnerId,
        })
        .then(({ data }) => {
          if (!active || !data || typeof data !== 'object') return;
          const rec = data as Record<string, unknown>;
          const quotaUsage = (rec.quota_usage || rec.quotas || {}) as Record<
            string,
            unknown
          >;
          const listingsQuota = (quotaUsage.listings ||
            quotaUsage.permanent_listings ||
            {}) as Record<string, unknown>;
          const activeSub = (rec.active_subscription ||
            rec.plan ||
            {}) as Record<string, unknown>;
          const addOnsRaw = Array.isArray(rec.active_addons)
            ? (rec.active_addons as Array<Record<string, unknown>>)
            : [];
          const rawLimit =
            listingsQuota.limit !== undefined
              ? listingsQuota.limit
              : listingsQuota.max;
          const parsedLimit =
            rawLimit === null || rawLimit === undefined
              ? isPrivilegedOfficialRole
                ? null
                : maxStorefrontsCount !== undefined
                  ? maxStorefrontsCount
                  : v15bEntitlements.max_listings
              : Number(rawLimit);
          const resolvedName = String(
            activeSub.plan_name ||
              activeSub.name ||
              activePlanName ||
              'Default Free Tier'
          ).trim();
          setWorkspaceQuotaSummary({
            usedStorefronts: Number(
              listingsQuota.used ?? usedStorefrontsCount ?? 0
            ),
            maxStorefronts: parsedLimit,
            basePlanName: resolvedName || 'Default Free Tier',
            activeAddOns: addOnsRaw
              .map((a) => String(a.plan_name || a.name || a.slug || '').trim())
              .filter(Boolean),
          });
        });
    });
    return () => {
      active = false;
    };
  }, [
    isOpen,
    entitlementOwnerId,
    isPrivilegedOfficialRole,
    activePlanName,
    usedStorefrontsCount,
    maxStorefrontsCount,
    v15bEntitlements.max_listings,
  ]);

  // Load current user's own pending_review listing categories so they remain selectable
  useEffect(() => {
    if (!isOpen || !user?.id || !isSupabaseConfigured()) return;
    let active = true;
    queueMicrotask(() => {
      void supabase
        .from('categories')
        .select('id, root_key, parent_id, depth, slug, display_name, review_status')
        .eq('entity_type', 'listing')
        .eq('review_status', 'pending_review')
        .eq('suggested_by', user.id)
        .then(({ data }) => {
          if (!active || !Array.isArray(data)) return;
          setUserPendingCategories(
            data.map((r) => ({
              id: String(r.id),
              root_key: String(r.root_key || ''),
              parent_id: r.parent_id ? String(r.parent_id) : null,
              depth: Number(r.depth ?? 2),
              slug: String(r.slug || ''),
              display_name: String(r.display_name || r.slug || ''),
              review_status: 'pending_review',
            }))
          );
        });
    });
    return () => {
      active = false;
    };
  }, [isOpen, user?.id]);

  // Load 3-tier system payment policy for the selected listing vertical
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    queueMicrotask(() => {
      void fetchPaymentPolicyForScope(vertical).then((policy) => {
        if (active) setVerticalPaymentPolicy(policy);
      });
    });
    return () => {
      active = false;
    };
  }, [isOpen, vertical]);

  // Enforce strict payment_mode <-> booking deposit policy reactive sync
  useEffect(() => {
    if (!isOpen) return;
    setBundle((prev) => {
      const curr = Math.round(Number(prev.booking.advancePercent) || 0);
      if (paymentMode === 'manual') {
        if (curr === 0) return prev;
        return {
          ...prev,
          booking: { ...prev.booking, advancePercent: 0 },
        };
      }
      if (paymentMode === 'upi' && curr <= 0) {
        return {
          ...prev,
          booking: { ...prev.booking, advancePercent: 100 },
        };
      }
      return prev;
    });
  }, [isOpen, paymentMode]);

  // Initialize state cleanly once per modal open + target listing so background
  // context refreshes (hubs, activeHub, entitlements, parent re-renders) never
  // wipe a user's selected vertical, category, or typed fields while editing.
  const initializedForKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isOpen) {
      initializedForKeyRef.current = null;
      return;
    }
    const targetKey = `${mode}:${initialListing?.id ?? 'new'}:${defaultVertical}`;
    if (initializedForKeyRef.current === targetKey) {
      return;
    }
    let active = true;

    queueMicrotask(() => {
      if (!active) return;
      initializedForKeyRef.current = targetKey;

      setErrorBanner(null);
      setConfirmAction(null);
      setShowLeaveConfirm(false);

      const initVertical =
        initialListing?.listing_vertical || defaultVertical || 'general';
      const selectedHubObj =
        hubs.find(
          (h) =>
            h.id === (initialListing?.hub_id || defaultHubId || activeHub?.id)
        ) || activeHub;

      // Check if an unsaved temporary draft exists in sessionStorage
      if (typeof window !== 'undefined') {
        try {
          const rawSaved = window.sessionStorage.getItem(draftStorageKey);
          if (rawSaved) {
            const parsed = JSON.parse(rawSaved) as SerializedSessionDraft;
            if (
              parsed &&
              typeof parsed === 'object' &&
              (parsed.title?.trim() ||
                parsed.description?.trim() ||
                parsed.address?.trim() ||
                (parsed.stagedStaff && parsed.stagedStaff.length > 0))
            ) {
              const normalizedSavedStep: EditorStepId =
                parsed.activeStep === 'features' ||
                parsed.activeStep === 'vertical' ||
                parsed.activeStep === 'media_hours'
                  ? parsed.activeStep
                  : (parsed.activeStep as string) === 'staff_preview'
                    ? 'media_hours'
                    : 'core';
              setActiveStep(normalizedSavedStep);
              setVertical(parsed.vertical || initVertical);
              setFeatureConfig(
                normalizeFeatureConfig(
                  parsed.featureConfig || initialListing?.feature_config,
                  parsed.vertical || initVertical,
                  Boolean(initialListing?.booking_enabled)
                )
              );
              setTitle(parsed.title || '');
              setSubcategory(
                parsed.subcategory ||
                  VERTICAL_SUBCATEGORY_CATALOG[parsed.vertical || initVertical]?.[0] ||
                  'General'
              );
              setShortDescription(parsed.shortDescription || '');
              setDescription(parsed.description || '');
              setContactPhone(parsed.contactPhone || '');
              setWhatsapp(parsed.whatsapp || '');
              setSameAsPhone(Boolean(parsed.sameAsPhone));
              setContactEmail(parsed.contactEmail || '');
              setHubId(
                parsed.hubId ||
                  initialListing?.hub_id ||
                  defaultHubId ||
                  selectedHubObj?.id ||
                  ''
              );
              setLocalityId(parsed.localityId ?? null);
              setLocalityName(parsed.localityName || '');
              setAddress(parsed.address || '');
              setTagsText(parsed.tagsText || '');
              setCoordinates(
                parsed.coordinates || {
                  lat: selectedHubObj?.center_lat || 24.3335,
                  lng: selectedHubObj?.center_lng || 93.6978,
                }
              );
              const restoredHoursText =
                parsed.openingHours || 'Mon–Sat: 9:00 AM – 6:00 PM';
              setOpeningHours(restoredHoursText);
              setDaywiseHours(
                normalizeDaywiseHours(
                  (parsed as { daywiseHours?: unknown }).daywiseHours ??
                    initialListing?.daywise_hours,
                  restoredHoursText
                )
              );
              setBundle(
                parsed.bundle || createInitialVerticalBundle(initialListing)
              );
              setPaymentMode(
                normalizePaymentMode(
                  parsed.paymentMode || initialListing?.payment_mode
                )
              );
              setStagedStaff(
                Array.isArray(parsed.stagedStaff) ? parsed.stagedStaff : []
              );
              setIsDirty(true);
              setResumedDraftNotice(true);
              return;
            }
          }
        } catch {
          // Ignore malformed sessionStorage draft
        }
      }

      setActiveStep('core');
      setResumedDraftNotice(false);
      setIsDirty(false);
      setVertical(initVertical);
      setFeatureConfig(
        normalizeFeatureConfig(
          initialListing?.feature_config,
          initVertical,
          Boolean(initialListing?.booking_enabled)
        )
      );
      setCategoryId(initialListing?.category_id ?? null);
      setIsBookingCounter(Boolean(initialListing?.is_booking_counter));
      setTitle(initialListing?.title || '');
      setSubcategory(
        initialListing?.subcategory ||
          VERTICAL_SUBCATEGORY_CATALOG[initVertical]?.[0] ||
          'General'
      );
      setShortDescription(initialListing?.shortDescription || '');
      setDescription(initialListing?.description || '');
      setPaymentRefundPolicy(initialListing?.payment_refund_policy || '');
      setContactPhone(initialListing?.contactPhone || '');
      setWhatsapp(initialListing?.whatsapp || '');
      setSameAsPhone(
        Boolean(
          initialListing?.contactPhone &&
            initialListing?.whatsapp &&
            initialListing.contactPhone === initialListing.whatsapp
        )
      );
      setContactEmail(initialListing?.contactEmail || '');
      setHubId(
        initialListing?.hub_id || defaultHubId || selectedHubObj?.id || ''
      );
      setLocalityId(initialListing?.locality_id ?? null);
      setLocalityName(initialListing?.locality || '');
      setLocalityCoords(null);
      setAddress(initialListing?.address || '');
      setTagsText((initialListing?.custom_tags || []).join(', '));
      setCoordinates(
        initialListing?.coordinates || {
          lat: selectedHubObj?.center_lat || 24.3335,
          lng: selectedHubObj?.center_lng || 93.6978,
        }
      );
      const resetHoursText =
        initialListing?.opening_hours ||
        initialListing?.businessDetails?.openingHours ||
        initialListing?.serviceDetails?.workingHours ||
        initialListing?.sportsDetails?.openingHours ||
        initialListing?.publicPlaceDetails?.openingHours ||
        'Mon–Sat: 9:00 AM – 6:00 PM';
      setOpeningHours(resetHoursText);
      setDaywiseHours(
        normalizeDaywiseHours(initialListing?.daywise_hours, resetHoursText)
      );
      setPaymentMode(normalizePaymentMode(initialListing?.payment_mode));
      setStagedStaff([]);

      const existingLogo = extractExistingLogoUrl(initialListing);
      const existingCover = initialListing?.coverImage || null;
      const existingPanos = extractExistingPanoramas360(initialListing);

      setMediaDraft((prev) => {
        revokeMediaDraftPreviews(prev);
        return {
          logo: existingLogo
            ? { previewUrl: existingLogo, isStagedNew: false }
            : null,
          cover: existingCover
            ? { previewUrl: existingCover, isStagedNew: false }
            : null,
          gallery: (initialListing?.galleryImages || [])
            .filter(Boolean)
            .map((url) => ({ previewUrl: url, isStagedNew: false })),
          panorama: existingPanos[0]?.item || null,
          panoramas360: existingPanos,
        };
      });
      setYoutubeUrls(extractValidYouTubeUrls(initialListing?.youtube_urls));

      const baseBundle = createInitialVerticalBundle(initialListing);
      setBundle(baseBundle);

      if (
        mode === 'edit' &&
        initialListing?.id &&
        isUuid(initialListing.id) &&
        isSupabaseConfigured()
      ) {
        setIsHydratingVertical(true);
        void Promise.all([
          hydrateVerticalProfileFromSupabase(
            supabase,
            initialListing.id,
            initVertical,
            baseBundle
          ),
          fetchConfiguredBookingUnitsCount(supabase, initialListing.id),
        ])
          .then(([hydrated, unitsCount]) => {
            if (active) {
              setBundle({
                ...hydrated,
                booking: {
                  ...hydrated.booking,
                  configuredUnitsCount:
                    unitsCount !== null
                      ? unitsCount
                      : hydrated.booking.configuredUnitsCount,
                },
              });
            }
          })
          .finally(() => {
            if (active) setIsHydratingVertical(false);
          });
      }
    });

    return () => {
      active = false;
    };
  }, [
    isOpen,
    mode,
    initialListing,
    defaultHubId,
    defaultVertical,
    hubs,
    activeHub,
    draftStorageKey,
  ]);

  // Persist structured draft to sessionStorage whenever dirty state or step changes
  useEffect(() => {
    if (!isOpen || !isDirty || typeof window === 'undefined') return;
    try {
      const payload: SerializedSessionDraft = {
        activeStep,
        vertical,
        featureConfig,
        title,
        subcategory,
        shortDescription,
        description,
        contactPhone,
        whatsapp: sameAsPhone ? contactPhone : whatsapp,
        sameAsPhone,
        contactEmail,
        hubId,
        localityId,
        localityName,
        address,
        tagsText,
        coordinates,
        openingHours,
        bundle,
        stagedStaff,
        paymentMode,
        savedAt: new Date().toISOString(),
      };
      window.sessionStorage.setItem(draftStorageKey, JSON.stringify(payload));
    } catch {
      // Ignore sessionStorage quota errors
    }
  }, [
    isOpen,
    isDirty,
    paymentMode,
    activeStep,
    vertical,
    featureConfig,
    title,
    subcategory,
    shortDescription,
    description,
    contactPhone,
    whatsapp,
    sameAsPhone,
    contactEmail,
    hubId,
    localityId,
    localityName,
    address,
    tagsText,
    coordinates,
    openingHours,
    bundle,
    stagedStaff,
    draftStorageKey,
  ]);

  // Browser beforeunload guard when dirty
  useEffect(() => {
    if (!isOpen || !isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isOpen, isDirty]);

  // v17c: Load Real Estate quota & dynamic pricing rules when vertical === 'real_estate'
  const reModuleKey: PayPerModuleKey =
    bundle.realEstate.dealType === 'rent'
      ? 'real_estate_rent'
      : 'real_estate_sale';

  useEffect(() => {
    if (!isOpen || vertical !== 'real_estate') return;
    let active = true;
    void Promise.all([
      evaluateOwnerQuotaStatus(entitlementOwnerId, reModuleKey),
      fetchPayPerPricingConfig(reModuleKey),
    ]).then(([quotaRes, cfgRes]) => {
      if (!active) return;
      setReQuotaEval(quotaRes);
      setRePricingConfig(cfgRes);
      const popular =
        cfgRes.duration_slabs.find((s) => s.is_popular) ||
        cfgRes.duration_slabs[0];
      if (popular) setRePayPerSelectedDays(popular.days);
      if (mode === 'create' && !quotaRes.hasRemainingQuota) {
        setOptInRealEstatePayPer(true);
      }
    });
    return () => {
      active = false;
    };
  }, [isOpen, vertical, entitlementOwnerId, reModuleKey, mode]);

  const resolvedReAreaSqft = useMemo(() => {
    const explicitSqft = Number(bundle.realEstate.areaSqft) || 0;
    if (explicitSqft > 0) return explicitSqft;
    const plotSqm = Number(bundle.realEstate.plotAreaSqm) || 0;
    return plotSqm > 0 ? Math.round(plotSqm * 10.7639104) : 0;
  }, [bundle.realEstate.areaSqft, bundle.realEstate.plotAreaSqm]);

  const liveRealEstateQuote = useMemo(() => {
    return calculateClientPayPerQuote(rePricingConfig, {
      durationDays: rePayPerSelectedDays,
      propertyPriceInr: Number(bundle.realEstate.priceInr) || 0,
      areaValue: resolvedReAreaSqft,
      areaUnit: 'sqft',
    });
  }, [
    rePricingConfig,
    rePayPerSelectedDays,
    bundle.realEstate.priceInr,
    resolvedReAreaSqft,
  ]);

  // Escape key guard
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // v40q1 (C4-07): an overlay above the editor (Live Preview) already handled it.
      if (e.defaultPrevented) return;
      if (e.key === 'Escape' && !confirmAction && !showLeaveConfirm) {
        if (isDirty && !bypassDirtyGuardRef.current) {
          setShowLeaveConfirm(true);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isDirty, confirmAction, showLeaveConfirm, onClose]);

  // Clean up un-uploaded memory blobs on unmount
  useEffect(() => {
    return () => {
      revokeMediaDraftPreviews(mediaDraft);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearSessionDraft = useCallback(() => {
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(draftStorageKey);
      } catch {
        // Ignore
      }
    }
  }, [draftStorageKey]);

  const handleDiscardResumedDraft = () => {
    clearSessionDraft();
    revokeMediaDraftPreviews(mediaDraft);
    const initVertical =
      initialListing?.listing_vertical || defaultVertical || 'general';
    const selectedHubObj =
      hubs.find(
        (h) =>
          h.id === (initialListing?.hub_id || defaultHubId || activeHub?.id)
      ) || activeHub;
    setVertical(initVertical);
    setFeatureConfig(normalizeFeatureConfig(null, initVertical, false));
    setTitle('');
    setSubcategory(VERTICAL_SUBCATEGORY_CATALOG[initVertical]?.[0] || 'General');
    setShortDescription('');
    setDescription('');
    setPaymentRefundPolicy('');
    setContactPhone('');
    setWhatsapp('');
    setSameAsPhone(false);
    setContactEmail('');
    setHubId(selectedHubObj?.id || '');
    setLocalityId(null);
    setLocalityName('');
    setAddress('');
    setTagsText('');
    setCoordinates({
      lat: selectedHubObj?.center_lat || 24.3335,
      lng: selectedHubObj?.center_lng || 93.6978,
    });
    setOpeningHours('Mon–Sat: 9:00 AM – 6:00 PM');
    setBundle(createInitialVerticalBundle(null));
    setMediaDraft({
      logo: null,
      cover: null,
      gallery: [],
      panorama: null,
      panoramas360: [],
    });
    setStagedStaff([]);
    setResumedDraftNotice(false);
    setIsDirty(false);
  };

  const handleAttemptClose = useCallback(() => {
    if (isSubmitting) return;
    if (bypassDirtyGuardRef.current) {
      onClose();
      return;
    }
    if (isDirty) {
      setShowLeaveConfirm(true);
      return;
    }
    revokeMediaDraftPreviews(mediaDraft);
    onClose();
  }, [isSubmitting, isDirty, mediaDraft, onClose]);

  const handleConfirmDiscardAndLeave = useCallback(() => {
    clearSessionDraft();
    revokeMediaDraftPreviews(mediaDraft);
    setShowLeaveConfirm(false);
    setIsDirty(false);
    onClose();
  }, [clearSessionDraft, mediaDraft, onClose]);

  const isEditVerticalLocked = Boolean(
    mode === 'edit' &&
      !isPrivilegedOfficialRole &&
      !isStaffMode &&
      !isVerticalEntitled(vertical)
  );

  const bookingModulesRef = useRef<ResolvedBookingSubModulesMap | null>(null);

  const handleSwitchVertical = (nextVal: string) => {
    const nextVertical = nextVal as ListingVertical;
    if (nextVertical === 'public_civic') {
      return;
    }
    if (isEditVerticalLocked && nextVertical !== vertical) {
      setLockedVerticalNotice(
        'This storefront keeps its saved business type while paid tools are paused until renewed.'
      );
      return;
    }
    if (!isVerticalEntitled(nextVertical)) {
      const targetMeta = VERTICAL_OPTIONS.find((v) => v.value === nextVertical);
      setLockedVerticalNotice(
        `${targetMeta?.label || 'This business type'} is not included in your current ${ownerPlanTierLabel}. Upgrade or choose a matching plan to unlock it.`
      );
      return;
    }
    setLockedVerticalNotice(null);
    setVertical(nextVertical);
    setCategoryId(null);
    const nextTypeAllowed = isCommercialVertical(nextVertical)
      ? resolveListingFormEntitlements(verticalMatrixInput, nextVertical).allowedModules
      : null;

    let nextBookingsEnabled =
      nextVertical === 'booking_venue' || nextVertical === 'hotel_stay'
        ? true
        : Boolean(featureConfig.bookings);
    if (nextTypeAllowed && !nextTypeAllowed.bookings) {
      nextBookingsEnabled = false;
    }

    const emptyBookingSubModules: Record<BookingSubModuleKey, boolean> = {
      turfs_courts: false,
      halls_venues: false,
      study_desks: false,
      hotel_rooms: false,
      ticketed_events: false,
    };

    let nextBookingSubModules: Partial<Record<BookingSubModuleKey, boolean>> =
      emptyBookingSubModules;
    let nextBookingModeValue: ListingBookingMode = 'none';

    if (nextBookingsEnabled) {
      if (nextVertical === 'booking_venue' || nextVertical === 'hotel_stay') {
        const defaultSub = bookingModulesRef.current
          ? getDefaultBookingSubModuleForVertical(
              nextVertical,
              bookingModulesRef.current,
              isPrivilegedOfficialRole
            )
          : nextVertical === 'hotel_stay'
            ? 'hotel_rooms'
            : 'turfs_courts';
        nextBookingSubModules = {
          ...emptyBookingSubModules,
          ...(defaultSub ? { [defaultSub]: true } : {}),
        };
        const derived = deriveBookingModeFromSubModules(
          defaultSub ? [defaultSub] : [],
          nextVertical,
          'none'
        );
        nextBookingModeValue = derived.bookingMode;
      } else {
        nextBookingSubModules = { ...(featureConfig.booking_modules || {}) };
        nextBookingModeValue =
          bookingMode === 'none' ? 'appointment_slot' : bookingMode;
      }
    }

    setBookingEnabled(nextBookingsEnabled);
    setBookingMode(nextBookingModeValue);

    setFeatureConfig((prev) => {
      const next: ListingFeatureConfig = {
        ...prev,
        shop_catalogue:
          nextVertical === 'shop_catalogue' ? true : Boolean(prev.shop_catalogue),
        restaurant_food:
          nextVertical === 'restaurant_food'
            ? true
            : Boolean(prev.restaurant_food),
        print_order:
          nextVertical === 'print_digital' ? true : Boolean(prev.print_order),
        bookings: nextBookingsEnabled,
        booking_modules: nextBookingSubModules,
        enquiries: true,
      };
      if (!nextTypeAllowed) return next;
      for (const k of PAID_LISTING_FEATURE_KEYS) {
        if (!nextTypeAllowed[k]) next[k] = false;
      }
      if (!next.bookings) {
        next.booking_modules = { ...emptyBookingSubModules };
      }
      return next;
    });
    markDirty();
    const catalogForNext = VERTICAL_SUBCATEGORY_CATALOG[nextVertical] || [];
    const allKnownCatalogSubcats = Object.values(
      VERTICAL_SUBCATEGORY_CATALOG
    ).flat();
    if (
      !subcategory.trim() ||
      subcategory === 'General' ||
      allKnownCatalogSubcats.includes(subcategory)
    ) {
      setSubcategory(catalogForNext[0] || 'General');
    }
  };

  // v16b + v17a: Active L2 & L3 categories strictly scoped to the selected immutable L1 root_key (`vertical`),
  // plus the current user's own pending_review leaf suggestions under this root.
  const scopedRootTaxonomy = useMemo(() => {
    const listingNodes = (categoriesFlat || []).filter(
      (n) =>
        n.entity_type === 'listing' &&
        n.is_active &&
        n.slug !== 'inter-city-bus-transport' &&
        (n.root_key || (!n.parent_id ? n.slug : '')) !== 'vehicle_fleet' &&
        (n.root_key || (!n.parent_id ? n.slug : '')) !== 'vehicles' &&
        (n.root_key || (!n.parent_id ? n.slug : '')) === vertical
    );
    const rootNode =
      listingNodes.find((n) => !n.parent_id || n.depth === 1) ?? null;
    const descendants = listingNodes
      .filter((n) => n.parent_id !== null)
      .sort(
        (a, b) =>
          a.depth - b.depth ||
          a.sort_order - b.sort_order ||
          a.display_name.localeCompare(b.display_name)
      );

    const officialIds = new Set(listingNodes.map((n) => n.id));
    const pendingForRoot = userPendingCategories.filter(
      (p) => p.root_key === vertical && !officialIds.has(p.id)
    );
    const pendingIdSet = new Set(pendingForRoot.map((p) => p.id));

    const permittedOptions: CustomSelectOption[] = [];
    let restrictedCount = 0;

    for (const node of descendants) {
      const allowed = isSuperAdmin || canUseCategory(node);
      if (!allowed) {
        restrictedCount += 1;
        continue;
      }
      const trail = getCategoryBreadcrumbPath(categoriesFlat, node.id);
      const label =
        trail.length >= 3
          ? `${trail[1].display_name} › ${trail[2].display_name}`
          : node.display_name;
      permittedOptions.push({
        value: node.id,
        label,
        description: `Level-${Math.max(2, trail.length)} · /${node.slug}`,
      });
    }

    for (const pCat of pendingForRoot) {
      const parentNode = pCat.parent_id
        ? listingNodes.find((n) => n.id === pCat.parent_id)
        : null;
      const label =
        parentNode && parentNode.depth === 2
          ? `${parentNode.display_name} › ${pCat.display_name} (Pending Review)`
          : `${pCat.display_name} (Pending Review)`;
      permittedOptions.push({
        value: pCat.id,
        label,
        description: `Level-${pCat.depth} · Pending Superadmin Review`,
      });
    }

    // Valid parents for suggesting a new leaf (L1 Root + active L2 nodes under this vertical)
    const suggestParentOptions: CustomSelectOption[] = [];
    if (rootNode) {
      suggestParentOptions.push({
        value: rootNode.id,
        label: `${rootNode.display_name} (Root — creates Level-2)`,
        description: `/${rootNode.slug}`,
      });
    }
    for (const node of descendants) {
      if (node.depth === 2) {
        suggestParentOptions.push({
          value: node.id,
          label: `${node.display_name} (Level-2 — creates Level-3)`,
          description: `/${node.slug}`,
        });
      }
    }

    return {
      rootNode,
      descendants,
      pendingForRoot,
      pendingIdSet,
      permittedOptions,
      suggestParentOptions,
      restrictedCount,
    };
  }, [
    categoriesFlat,
    vertical,
    isSuperAdmin,
    canUseCategory,
    userPendingCategories,
  ]);

  const isSelectedCategoryPending = Boolean(
    categoryId && scopedRootTaxonomy.pendingIdSet.has(categoryId)
  );

  // Default parent for "+ Suggest a new category under [Selected Parent]"
  const defaultSuggestParentNode = useMemo(() => {
    if (categoryId) {
      const selected = scopedRootTaxonomy.descendants.find(
        (n) => n.id === categoryId
      );
      if (selected) {
        if (selected.depth === 2) return selected;
        if (selected.depth === 3 && selected.parent_id) {
          const l2Parent = scopedRootTaxonomy.descendants.find(
            (n) => n.id === selected.parent_id
          );
          if (l2Parent) return l2Parent;
        }
      }
    }
    return scopedRootTaxonomy.rootNode;
  }, [categoryId, scopedRootTaxonomy]);

  const suggestLeafFieldError = useMemo(() => {
    const clean = suggestLeafName.trim().replace(/\s+/g, ' ');
    if (clean.length < 2) {
      return 'Category name must be at least 2 characters.';
    }
    if (clean.length > 60) {
      return 'Category name must be 60 characters or fewer.';
    }
    return null;
  }, [suggestLeafName]);

  const handleOpenSuggestLeaf = useCallback(() => {
    setSuggestLeafParentId(
      defaultSuggestParentNode?.id || scopedRootTaxonomy.rootNode?.id || ''
    );
    setSuggestLeafName('');
    setSuggestLeafTouched(false);
    setSuggestLeafSubmitted(false);
    setSuggestLeafServerError(null);
    setShowSuggestLeafForm(true);
  }, [defaultSuggestParentNode, scopedRootTaxonomy.rootNode]);

  const handleSubmitSuggestLeaf = useCallback(async () => {
    setSuggestLeafSubmitted(true);
    if (suggestLeafFieldError) return;
    const targetParentId =
      suggestLeafParentId ||
      defaultSuggestParentNode?.id ||
      scopedRootTaxonomy.rootNode?.id;
    if (!targetParentId) {
      setSuggestLeafServerError('Select a parent category first.');
      return;
    }

    const cleanName = suggestLeafName.trim().replace(/\s+/g, ' ');
    setSuggestLeafBusy(true);
    setSuggestLeafServerError(null);
    setStatus('saving', 'Suggesting new category…');
    try {
      const { data, error } = await supabase.rpc('suggest_leaf_category', {
        p_parent_id: targetParentId,
        p_name: cleanName,
        p_hub_id: hubId || null,
      });
      if (error) {
        throw new Error(error.message);
      }
      const payload = (data || {}) as { category?: Record<string, unknown> };
      const cat = payload.category;
      if (!cat || !cat.id) {
        throw new Error('Could not create suggested category.');
      }

      const newId = String(cat.id);
      const newName = String(cat.display_name || cleanName);
      const newSlug = String(cat.slug || '');
      const reviewStatus =
        String(cat.review_status || 'pending_review') === 'official'
          ? 'official'
          : 'pending_review';

      if (reviewStatus === 'pending_review') {
        setUserPendingCategories((prev) =>
          prev.some((p) => p.id === newId)
            ? prev
            : [
                ...prev,
                {
                  id: newId,
                  root_key: String(cat.root_key || vertical),
                  parent_id: cat.parent_id ? String(cat.parent_id) : targetParentId,
                  depth: Number(cat.depth ?? 2),
                  slug: newSlug,
                  display_name: newName,
                  review_status: 'pending_review',
                },
              ]
        );
      }

      setCategoryId(newId);
      setSubcategory(newName);
      markDirty();
      setShowSuggestLeafForm(false);
      setSuggestLeafName('');
      setSuggestLeafTouched(false);
      setSuggestLeafSubmitted(false);
      setStatus(
        'success',
        reviewStatus === 'official'
          ? `Selected existing category "${newName}".`
          : `Suggested "${newName}" (Pending Superadmin Review).`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to suggest category.';
      setSuggestLeafServerError(msg);
      setStatus('error', msg);
    } finally {
      setSuggestLeafBusy(false);
    }
  }, [
    defaultSuggestParentNode,
    markDirty,
    scopedRootTaxonomy.rootNode,
    setStatus,
    suggestLeafFieldError,
    suggestLeafName,
    suggestLeafParentId,
    vertical,
  ]);

  const selectedHubObj = useMemo(
    () => hubs.find((h) => h.id === hubId) || activeHub || null,
    [hubs, hubId, activeHub]
  );

  const hubCenter = useMemo<LatLngPoint | null>(() => {
    if (!selectedHubObj) return null;
    return {
      lat: selectedHubObj.center_lat,
      lng: selectedHubObj.center_lng,
    };
  }, [selectedHubObj]);

  const legacyCategory = useMemo(
    () => verticalToLegacyCategory(vertical, { subcategory, title }),
    [vertical, subcategory, title]
  );

  const subcategoryOptions: CustomSelectOption[] = useMemo(() => {
    const base = VERTICAL_SUBCATEGORY_CATALOG[vertical] || ['General'];
    const opts: CustomSelectOption[] = base.map((item) => ({
      value: item,
      label: item,
    }));
    if (subcategory.trim() && !base.includes(subcategory.trim())) {
      opts.unshift({
        value: subcategory.trim(),
        label: `${subcategory.trim()} (Custom)`,
      });
    }
    return opts;
  }, [vertical, subcategory]);

  const mappedUiPropertyType: PropertyType = useMemo(() => {
    const pt = bundle.realEstate.propertyType;
    if (pt === 'house') return 'house_with_plot';
    if (pt === 'apartment') return 'apartment';
    if (pt === 'commercial_shop') return 'commercial';
    if (pt === 'room_pg') return 'room_pg';
    return 'plot_land';
  }, [bundle.realEstate.propertyType]);

  // Live completeness report + live preview model synthesized from current editor form state
  const liveEditorSnapshot = useMemo(() => {
    const mappedAvailability: Listing['realEstateDetails'] extends infer R
      ? R extends { availability: infer A }
        ? A
        : 'available'
      : 'available' =
      bundle.realEstate.availabilityStatus === 'sold_rented'
        ? bundle.realEstate.dealType === 'rent'
          ? 'rented'
          : 'sold'
        : bundle.realEstate.availabilityStatus === 'under_offer'
          ? 'under_negotiation'
          : bundle.realEstate.availabilityStatus === 'paused'
            ? 'withdrawn'
            : 'available';

    const plainDesc = stripRichTextToPlain(description);
    const liveTitle = title.trim() || 'Your Business Name';
    const hubLabel = selectedHubObj?.name?.trim() || '';
    const locTrimmed = localityName.trim();
    const liveLocality = locTrimmed
      ? hubLabel && !locTrimmed.toLowerCase().includes(hubLabel.toLowerCase())
        ? `${locTrimmed} · ${hubLabel}`
        : locTrimmed
      : hubLabel || 'Select Locality';
    const liveAddress = address.trim() || liveLocality;
    const rawCover = (
      mediaDraft.cover?.previewUrl ||
      initialListing?.coverImage ||
      ''
    ).trim();
    const liveCoverUrl = rawCover.length > 0 ? rawCover : undefined;
    const rawLogo = (
      mediaDraft.logo?.previewUrl ||
      initialListing?.logo_url ||
      ''
    ).trim();
    const liveLogoUrl: string | null = rawLogo.length > 0 ? rawLogo : null;
    const liveGalleryUrls = mediaDraft.gallery.map((g) => g.previewUrl);

    const liveSummary = buildVerticalSummary(
      vertical,
      bundle,
      liveLogoUrl,
      contactPhone.trim(),
      paymentMode
    );

    const mockListing: Listing = {
      id: existingListingId || 'draft',
      hub_id: hubId || selectedHubObj?.id || null,
      category_id: categoryId ?? null,
      locality_id: localityId,
      root_key: vertical,
      listing_vertical: vertical,
      title: liveTitle,
      category: legacyCategory,
      subcategory: subcategory.trim() || 'General',
      shortDescription: shortDescription.trim(),
      description: plainDesc,
      locality: liveLocality,
      address: liveAddress,
      coordinates,
      status: 'published',
      lifecycle_status: 'active',
      verificationStatus: initialListing?.verificationStatus || 'pending_review',
      is_verified: initialListing?.is_verified,
      is_founding_partner: initialListing?.is_founding_partner,
      founding_partner_number: initialListing?.founding_partner_number,
      paid_until: initialListing?.paid_until ?? null,
      ownerId: entitlementOwnerId || '',
      ownerName: resolvedActorName || 'Owner',
      assignedStaffIds: [],
      contactPhone: contactPhone.trim(),
      whatsapp: whatsapp.trim() || undefined,
      contactEmail: contactEmail.trim(),
      payment_mode: paymentMode,
      logo_url: liveLogoUrl,
      coverImage: liveCoverUrl as unknown as string,
      galleryImages: liveGalleryUrls,
      panoramas_360: (mediaDraft.panoramas360 || [])
        .map((p, idx) => ({
          id: p.id || `draft-pano-${idx}`,
          label: p.label,
          url: (p.item?.previewUrl || '').trim(),
          width: p.item?.width,
          height: p.item?.height,
        }))
        .filter((p) => p.url.length > 0),
      opening_hours: openingHours,
      daywise_hours: daywiseHours,
      booking_enabled: bookingEnabled,
      booking_mode: bookingEnabled
        ? bookingMode === 'none'
          ? vertical === 'hotel_stay'
            ? 'nightly_stay'
            : 'slot_hourly'
          : bookingMode
        : 'none',
      feature_config: Object.fromEntries(
        Object.entries(sanitizeFeatureConfigForSave(featureConfig)).filter(
          (entry): entry is [string, boolean] => typeof entry[1] === 'boolean'
        )
      ),
      vertical_summary: liveSummary,
      rating: 5,
      reviewCount: 0,
      viewsCount: 0,
      mapImpressionsCount: 0,
      detailVisitsCount: 0,
      followsCount: 0,
      enquiriesCount: 0,
      directionClicksCount: 0,
      updatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      versionHistory: [],
      businessDetails:
        legacyCategory === 'business'
          ? {
              subcategory,
              openingHours,
              priceRange: bundle.general.priceRange,
              deliveryInfo: bundle.general.deliveryInfo,
              establishedYear: 2024,
              highlights: [],
              catalogue: [
                {
                  id: '1',
                  listingId: 'draft',
                  name: 'Sample',
                  category: subcategory,
                  description: '',
                  price: 0,
                  variants: [],
                  availability: 'in_stock',
                  imageUrl: '',
                },
              ],
            }
          : undefined,
      serviceDetails:
        legacyCategory === 'service'
          ? {
              serviceType: subcategory,
              areasServed: bundle.general.serviceAreasText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
              workingHours: openingHours,
              availabilityStatus: 'Available Today',
              startingPrice: bundle.general.startingPriceInr,
              priceRangeText: '',
              experienceYears: bundle.general.experienceYears,
              workSamples: [],
              certificationsLabel: '',
            }
          : undefined,
      realEstateDetails:
        legacyCategory === 'real_estate'
          ? {
              propertyType: mappedUiPropertyType,
              hasAssociatedPlot: bundle.realEstate.propertyType === 'plot_land',
              availability: mappedAvailability,
              askingPrice: bundle.realEstate.priceInr,
              priceLabel: formatIndianPropertyPrice(
                bundle.realEstate.priceInr,
                bundle.realEstate.pricePeriod
              ),
              plotAreaSqm: bundle.realEstate.plotAreaSqm,
              boundaryPolygon: bundle.realEstate.boundaryPolygon,
              utilities: [],
              amenities: [],
              panoramas: [],
              streetViewAvailable: false,
            }
          : undefined,
    };
    return {
      completeness: calculateListingCompleteness(mockListing),
      previewListing: mockListing,
    };
  }, [
    existingListingId,
    hubId,
    selectedHubObj?.id,
    selectedHubObj?.name,
    categoryId,
    localityId,
    vertical,
    title,
    legacyCategory,
    subcategory,
    shortDescription,
    description,
    localityName,
    address,
    coordinates,
    entitlementOwnerId,
    resolvedActorName,
    contactPhone,
    whatsapp,
    contactEmail,
    paymentMode,
    bookingEnabled,
    bookingMode,
    featureConfig,
    sanitizeFeatureConfigForSave,
    mediaDraft.logo?.previewUrl,
    mediaDraft.cover?.previewUrl,
    mediaDraft.gallery,
    mediaDraft.panoramas360,
    initialListing?.coverImage,
    initialListing?.logo_url,
    initialListing?.verificationStatus,
    initialListing?.is_verified,
    initialListing?.is_founding_partner,
    initialListing?.founding_partner_number,
    initialListing?.paid_until,
    openingHours,
    daywiseHours,
    bundle,
    mappedUiPropertyType,
  ]);

  const liveCompleteness = liveEditorSnapshot.completeness;
  const livePreviewListing = liveEditorSnapshot.previewListing;
  const isNewBookingListing = Boolean(
    !existingListingId && (featureConfig.bookings || bookingEnabled)
  );

  const previewPrintProfile = useMemo<PrintProfileBadgeSummary | null>(() => {
    if (vertical !== 'print_digital') return null;
    return {
      listingId: existingListingId || 'draft',
      isFirstParty: Boolean(bundle.print.isOfficialPrintswift),
      isAcceptingOrders: Boolean(bundle.print.isAcceptingOrders),
      hasActiveEntitlement: true,
      isBusyPaused: false,
      turnaroundBadge: bundle.print.turnaroundBadge,
      capabilities: bundle.print.capabilities,
      verifiedCapabilities: bundle.print.capabilities,
      rateCard: {
        bw_a4_single_inr: bundle.print.bwA4SingleInr,
        bw_a4_duplex_inr: bundle.print.bwA4DuplexInr,
        color_a4_single_inr: bundle.print.colorA4SingleInr,
        color_a4_duplex_inr: bundle.print.colorA4DuplexInr,
        spiral_binding_inr: bundle.print.spiralBindingInr,
        lamination_per_sheet_inr: bundle.print.laminationPerSheetInr,
        a3_bw_inr: bundle.print.a3BwInr,
        a3_color_inr: bundle.print.a3ColorInr,
        sealed_envelope_inr: bundle.print.sealedEnvelopeInr,
        custom_digital_note: bundle.print.customDigitalNote,
      },
      directPayMaxInr: bundle.print.directPayMaxInr,
      shopUpiVerified: Boolean(bundle.print.shopUpiId),
      allowEscrow: bundle.print.allowEscrow,
    };
  }, [vertical, existingListingId, bundle.print]);
  const [isLivePreviewOpen, setIsLivePreviewOpen] = useState(false);

  const jumpToMissingSection = (section: string) => {
    if (section === 'core' || section === 'location') setActiveStep('core');
    else if (section === 'category') setActiveStep('vertical');
    else if (section === 'media' || section === 'catalogue')
      setActiveStep('media_hours');
    else setActiveStep('core');
  };

  const validateBeforeConfirm = (targetStatus?: ListingStatus): string | null => {
    if (!title.trim() || title.trim().length < 3) {
      return 'Please enter a valid listing title (minimum 3 characters).';
    }
    if (!hubId) {
      return 'Please select a Service Hub.';
    }
    if (!localityName.trim()) {
      return 'Please select or enter a Locality name.';
    }
    if (!contactPhone.trim()) {
      return 'A contact phone number is required before submitting.';
    }
    if (isCivicBlockedEdit || vertical === 'public_civic') {
      return 'Public, Govt & Schools records are managed separately inside Public, Govt & Schools.';
    }
    if (
      mode === 'create' &&
      targetStatus !== 'draft' &&
      !isVerticalEntitled(vertical)
    ) {
      return 'Your current plan does not cover this business type. Switch to an included business type or upgrade your plan.';
    }
    if (targetStatus !== 'draft' && isAtStorefrontCreateCap) {
      return `Storefront limit reached (${resolvedUsedStorefronts} / ${resolvedMaxStorefronts} used). Stack +1 Extra Storefront, upgrade your plan, or save this listing as a Draft.`;
    }
    if (mediaDraft.gallery.length > maxMediaQuota) {
      return `Gallery photo limit exceeded (${mediaDraft.gallery.length} / ${maxMediaQuota} allowed on ${mediaLimitContextLabel}). Remove extra photos or upgrade.`;
    }
    if ((mediaDraft.panoramas360 || []).length > max360Quota) {
      return `360° view limit exceeded (${(mediaDraft.panoramas360 || []).length} / ${max360Quota} allowed on ${mediaLimitContextLabel}). Remove extra views or upgrade.`;
    }
    if (
      maxYoutubeVideosQuota !== null &&
      youtubeUrls.length > maxYoutubeVideosQuota
    ) {
      return `YouTube video limit exceeded (${youtubeUrls.length} / ${maxYoutubeVideosQuota} allowed on ${mediaLimitContextLabel}). Remove extra videos or upgrade.`;
    }
    const unnamedPano = (mediaDraft.panoramas360 || []).find(
      (v) => !v.label || !v.label.trim()
    );
    if (unnamedPano) {
      return 'Please enter a Custom View Name for every 360° panorama view in Step 4.';
    }
    return null;
  };

  // v26a: per-step validation for the combined `Save & Next` action
  const validateStep = (stepId: EditorStepId): string | null => {
    if (stepId === 'core') {
      if (!title.trim() || title.trim().length < 3) {
        return 'Please enter a valid listing title (minimum 3 characters).';
      }
      if (!hubId) return 'Please select a Service Hub.';
      if (!localityName.trim()) return 'Please select or enter a Locality name.';
      if (!contactPhone.trim()) {
        return 'A contact phone number is required before continuing.';
      }
      if (isCivicBlockedEdit || vertical === 'public_civic') {
        return 'Public, Govt & Schools records are managed separately inside Public, Govt & Schools.';
      }
    }
    if (stepId === 'media_hours') {
      const unnamed = (mediaDraft.panoramas360 || []).find(
        (v) => !v.label || !v.label.trim()
      );
      if (unnamed) {
        return 'Please enter a Custom View Name for every 360° panorama view.';
      }
    }
    return null;
  };

  const planEntitlementSnapshot = useMemo<OwnerPlanEntitlementSnapshot>(() => {
    const canCheck = (k: string) =>
      isPrivilegedOfficialRole ||
      can(k as Parameters<typeof can>[0]) ||
      hasV15bFeature(k as Parameters<typeof hasV15bFeature>[0]);
    // v40-N1: every paid engine is additionally bound to the business type.
    const allowedByType = (k: keyof ListingFormEntitlements['allowedModules']) =>
      !formEntitlements || formEntitlements.allowedModules[k] === true;
    const bound = {
      canShopCheckout: allowedByType('shop_catalogue'),
      canKitchenOrdering: allowedByType('restaurant_food'),
      canPrintOrders: allowedByType('print_order'),
      canAcceptBookings: allowedByType('bookings'),
      canUsePos: allowedByType('pos_counter'),
      canDelegateStaff: allowedByType('staffing'),
      canDispatchPickNDrop: allowedByType('pick_n_drop'),
    };
    const rawServerEnt = serverEffectiveEntitlements as unknown as Record<string, unknown> | null;
    const rawV15bEnt = v15bEntitlements as unknown as Record<string, unknown> | null;
    return {
      isSuperAdminBypass:
        !formEntitlements &&
        (isPrivilegedOfficialRole || Boolean(v15bEntitlements.is_super_admin_bypass)),
      isOfficialBypass: vertical === 'public_civic' && isPrivilegedOfficialRole,
      planName: workspaceQuotaSummary?.basePlanName || ownerPlanTierLabel,
      bookings:
        (rawServerEnt?.bookings as OwnerPlanEntitlementSnapshot['bookings']) ??
        (rawV15bEnt?.bookings as OwnerPlanEntitlementSnapshot['bookings']) ??
        null,
      features:
        (verticalMatrixInput.features as OwnerPlanEntitlementSnapshot['features']) ??
        null,
      limits:
        (verticalMatrixInput.limits as OwnerPlanEntitlementSnapshot['limits']) ??
        null,
      can_accept_bookings:
        bound.canAcceptBookings &&
        (ownerCaps.canAcceptBookings ||
          canCheck('booking_slots') ||
          canCheck('hotel_multi_room') ||
          canCheck('restaurant_table_booking')),
      can_use_seat_builder: Boolean(
        isPrivilegedOfficialRole || ownerCaps.canUseSeatBuilder || canCheck('seat_builder')
      ),
      max_bookable_resources:
        typeof ownerCaps.maxBookableResources === 'number'
          ? ownerCaps.maxBookableResources
          : null,
      canShopCheckout:
        bound.canShopCheckout &&
        (canCheck('shop_basket_checkout') || canCheck('can_sell_products')),
      canKitchenOrdering:
        bound.canKitchenOrdering &&
        (canCheck('restaurant_menu_ordering') || canCheck('can_sell_products')),
      canPrintOrders:
        bound.canPrintOrders &&
        (canCheck('print_online_orders') || canCheck('print_custom_digital')),
      canAcceptBookings:
        bound.canAcceptBookings &&
        (ownerCaps.canAcceptBookings ||
          canCheck('booking_slots') ||
          canCheck('hotel_multi_room') ||
          canCheck('restaurant_table_booking')),
      canUsePos:
        bound.canUsePos &&
        (ownerCaps.canUsePos ||
          Boolean(v15bEntitlements.can_use_pos) ||
          canCheck('pos_counter') ||
          canCheck('pos_barcode_billing')),
      canPostBulletins: canCheck('bulletin_posting'),
      canDelegateStaff:
        bound.canDelegateStaff &&
        (isPrivilegedOfficialRole ||
          (v15bEntitlements.staffing?.max_staff ?? 0) > 0 ||
          canCheck('staff_delegation')),
      canDispatchPickNDrop:
        bound.canDispatchPickNDrop &&
        (Boolean(v15bEntitlements.pnd_dispatch?.enabled) ||
          canCheck('pick_n_drop_merchant_dispatch') ||
          canCheck('pick_n_drop_dispatch')),
    };
  }, [
    formEntitlements,
    isPrivilegedOfficialRole,
    can,
    hasV15bFeature,
    v15bEntitlements,
    serverEffectiveEntitlements,
    verticalMatrixInput,
    vertical,
    workspaceQuotaSummary?.basePlanName,
    ownerPlanTierLabel,
    ownerCaps.canAcceptBookings,
    ownerCaps.canUsePos,
    ownerCaps.canUseSeatBuilder,
    ownerCaps.maxBookableResources,
  ]);

  const setupReadiness = useMemo(
    () => ({
      hasShopProfileOrItems: true,
      hasRestaurantProfileOrMenu: true,
      hasPrintProfileOrRates: true,
      hasBookingProfileOrRooms: true,
      hasActiveStaff: stagedStaff.length > 0 || Boolean(existingListingId),
    }),
    [stagedStaff.length, existingListingId]
  );

  const resolvedCapabilities = useMemo(
    () =>
      resolveListingCapabilities({
        listingId: existingListingId || 'draft',
        listingVertical: vertical,
        status: 'published',
        lifecycleStatus: 'active',
        isOfficial: vertical === 'public_civic',
        bookingEnabled,
        featureConfig,
        planSnapshot: planEntitlementSnapshot,
        setupReadiness,
      }),
    [
      existingListingId,
      vertical,
      bookingEnabled,
      featureConfig,
      planEntitlementSnapshot,
      setupReadiness,
    ]
  );

  useEffect(() => {
    bookingModulesRef.current = resolvedCapabilities.bookingModules;
  }, [resolvedCapabilities.bookingModules]);

  const visitorPrimaryCtaLabel = useMemo(
    () => resolvePrimaryCtaLabel(resolvedCapabilities),
    [resolvedCapabilities]
  );

  const visitorSecondaryModules = useMemo(
    () => resolveActiveCustomerModules(resolvedCapabilities),
    [resolvedCapabilities]
  );

  const activeFeaturesList = useMemo(() => {
    const base = summarizeActiveVerticalFeatures(vertical, bundle);
    const extra = visitorSecondaryModules.map((m) => m.label);
    return Array.from(new Set([...base, ...extra]));
  }, [vertical, bundle, visitorSecondaryModules]);

  const cleanPreviewTitle = useMemo(() => {
    const raw = title.trim() || initialListing?.title || '';
    if (!raw) return 'Your Listing Title';
    return splitSamplePrefix(raw).title || raw;
  }, [title, initialListing?.title]);

  const requestConfirmSubmit = (targetStatus: ListingStatus) => {
    const err = validateBeforeConfirm(targetStatus);
    if (err) {
      setErrorBanner(err);
      if (
        err.includes('360°') ||
        err.includes('Gallery photo') ||
        err.includes('YouTube video')
      ) {
        setActiveStep('media_hours');
      } else {
        setActiveStep('core');
      }
      return;
    }
    setErrorBanner(null);

    const panoCount = (mediaDraft.panoramas360 || []).length;
    const mediaSummaryParts: string[] = [];
    if (mediaDraft.logo) mediaSummaryParts.push('1 Logo');
    if (mediaDraft.cover) mediaSummaryParts.push('1 Cover');
    if (mediaDraft.gallery.length > 0)
      mediaSummaryParts.push(`${mediaDraft.gallery.length} Gallery photo(s)`);
    if (panoCount > 0) mediaSummaryParts.push(`${panoCount} Named 360° view(s)`);
    const mediaSummary =
      mediaSummaryParts.length > 0
        ? mediaSummaryParts.join(', ')
        : 'No custom photos attached';

    const hubSummary = `${localityName.trim()}, ${
      selectedHubObj?.name || 'Selected Hub'
    } (${coordinates.lat.toFixed(4)}, ${coordinates.lng.toFixed(4)})`;

    const staffSummary =
      mode === 'create' && stagedStaff.length > 0
        ? ` • Team: ${stagedStaff
            .map((s) => `@${s.staff_username}`)
            .join(', ')}`
        : '';

    if (targetStatus === 'draft') {
      setConfirmAction({
        targetStatus: 'draft',
        title: 'Save Listing as Draft?',
        description: `"${cleanPreviewTitle}" will be saved in Draft status in ${hubSummary} without going live. You can submit it once you expand your storefront quota.`,
        confirmLabel: 'Save as Draft',
      });
    } else if (mode === 'create') {
      setConfirmAction({
        targetStatus,
        title:
          targetStatus === 'published' && isPrivilegedOfficialRole
            ? 'Create & Publish Listing Live?'
            : 'Submit Listing for Verification?',
        description: `Vertical: ${vertical.replace(
          /_/g,
          ' '
        )} (${subcategory}) • Location: ${hubSummary} • Media: ${mediaSummary} • Features: ${activeFeaturesList.join(
          ', '
        )}${staffSummary}. Staged photos will be uploaded under temporary 14-day pending-verification storage until approved.`,
        confirmLabel:
          targetStatus === 'published' && isPrivilegedOfficialRole
            ? 'Confirm & Publish Live'
            : 'Submit Listing for Verification',
      });
    } else {
      setConfirmAction({
        targetStatus,
        title: 'Save & Update Listing?',
        description: `Update "${cleanPreviewTitle}" (${vertical.replace(
          /_/g,
          ' '
        )}) in ${hubSummary} • Media: ${mediaSummary} • Features: ${activeFeaturesList.join(
          ', '
        )}.`,
        confirmLabel: 'Save & Update Listing',
      });
    }
  };

  const executeSaveConfirmed = async () => {
    if (!confirmAction || isSubmitting) return;
    if (!isSupabaseConfigured()) {
      setErrorBanner('Supabase is not configured in this environment.');
      return;
    }

    const desiredStatus = confirmAction.targetStatus;
    setIsSubmitting(true);
    setStatus('saving');
    setErrorBanner(null);

    let newlyUploadedPaths: string[] = [];
    let mediaUploadCommitted = false;
    let sessionAccessToken: string | undefined;

    try {
      const effectiveOwnerId =
        initialListing?.ownerId && isUuid(initialListing.ownerId)
          ? initialListing.ownerId
          : user?.id || null;

      if (!effectiveOwnerId) {
        throw new Error('You must be signed in to save a listing.');
      }

      const cleanTags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const finalWhatsapp = (sameAsPhone ? contactPhone : whatsapp).trim();

      const resolvedRealEstateJson =
        vertical === 'real_estate'
          ? {
              ...(initialListing?.realEstateDetails || {}),
              propertyType: mappedUiPropertyType,
              hasAssociatedPlot: bundle.realEstate.propertyType === 'plot_land',
              availability:
                bundle.realEstate.availabilityStatus === 'sold_rented'
                  ? bundle.realEstate.dealType === 'rent'
                    ? ('rented' as const)
                    : ('sold' as const)
                  : bundle.realEstate.availabilityStatus === 'under_offer'
                    ? ('under_negotiation' as const)
                    : bundle.realEstate.availabilityStatus === 'paused'
                      ? ('withdrawn' as const)
                      : ('available' as const),
              askingPrice: bundle.realEstate.priceInr,
              priceLabel: formatIndianPropertyPrice(
                bundle.realEstate.priceInr,
                bundle.realEstate.pricePeriod
              ),
              plotAreaSqm: bundle.realEstate.plotAreaSqm,
              dimensionsText: bundle.realEstate.landAreaText,
              bedrooms: bundle.realEstate.bedrooms,
              bathrooms: bundle.realEstate.bathrooms,
              furnishingStatus:
                bundle.realEstate.furnishing === 'furnished'
                  ? ('Fully Furnished' as const)
                  : bundle.realEstate.furnishing === 'semi_furnished'
                    ? ('Semi-Furnished' as const)
                    : ('Unfurnished' as const),
              parking: bundle.realEstate.parkingAvailable ? 'Yes' : 'No',
              boundaryPolygon: bundle.realEstate.boundaryPolygon,
              panoramaUrl:
                mediaDraft.panorama?.previewUrl ||
                initialListing?.realEstateDetails?.panoramaUrl ||
                '',
              utilities: initialListing?.realEstateDetails?.utilities || [],
              amenities: initialListing?.realEstateDetails?.amenities || [],
              panoramas: initialListing?.realEstateDetails?.panoramas || [],
              streetViewAvailable: false,
            }
          : initialListing?.realEstateDetails ?? null;

      const resolvedBusinessJson =
        legacyCategory === 'business'
          ? {
              ...(initialListing?.businessDetails || {}),
              subcategory: subcategory.trim() || 'General',
              openingHours: openingHours.trim(),
              priceRange: bundle.general.priceRange,
              deliveryInfo: bundle.general.deliveryInfo.trim(),
              establishedYear:
                initialListing?.businessDetails?.establishedYear || 2024,
              highlights: bundle.general.highlightsText
                .split(',')
                .map((h) => h.trim())
                .filter(Boolean),
              catalogue: initialListing?.businessDetails?.catalogue || [],
            }
          : initialListing?.businessDetails ?? null;

      const resolvedServiceDetailsJson =
        vertical === 'general'
          ? {
              ...(initialListing?.serviceDetails || {}),
              areasServed: bundle.general.serviceAreasText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
              startingPrice:
                bundle.general.startingPriceInr > 0
                  ? bundle.general.startingPriceInr
                  : null,
              experienceYears:
                bundle.general.experienceYears > 0
                  ? bundle.general.experienceYears
                  : 0,
              priceRange: bundle.general.priceRange,
              deliveryInfo: bundle.general.deliveryInfo.trim() || null,
              highlights: bundle.general.highlightsText
                .split(',')
                .map((h) => h.trim())
                .filter(Boolean),
            }
          : initialListing?.serviceDetails ?? null;

      // Resolve canonical category_id (selected L2/L3 within root, or L1 system root fallback)
      const resolvedCategoryId =
        categoryId && isUuid(categoryId)
          ? categoryId
          : scopedRootTaxonomy.rootNode && isUuid(scopedRootTaxonomy.rootNode.id)
            ? scopedRootTaxonomy.rootNode.id
            : initialListing?.category_id ?? null;

      // STEP A: Obtain genuine PostgreSQL UUID ONLY now on confirmed submit!
      let targetListingId = existingListingId;
      if (!targetListingId) {
        const insertPayload: Record<string, unknown> = {
          owner_id: effectiveOwnerId,
          owner_name: resolvedActorName,
          hub_id: hubId,
          category_id: resolvedCategoryId,
          root_key: vertical,
          locality_id: localityId,
          custom_tags: cleanTags,
          listing_vertical: vertical,
          feature_config: sanitizeFeatureConfigForSave(featureConfig),
          is_civic_record: vertical === 'public_civic',
          is_booking_counter:
            vertical !== 'public_civic' && vertical !== 'real_estate'
              ? isBookingCounter
              : false,
          lifecycle_status: 'active',
          title: title.trim(),
          category: legacyCategory,
          subcategory: subcategory.trim() || 'General',
          status:
            desiredStatus === 'published' && isPrivilegedOfficialRole
              ? 'pending_verification'
              : desiredStatus,
          short_description: shortDescription.trim(),
          description: description.trim(),
          locality: localityName.trim(),
          address: address.trim(),
          contact_phone: contactPhone.trim(),
          whatsapp: finalWhatsapp || null,
          contact_email: contactEmail.trim() || null,
          opening_hours: openingHours.trim() || null,
          daywise_hours: daywiseHours,
          booking_enabled: bookingEnabled,
          booking_mode: bookingEnabled
            ? bookingMode === 'none'
              ? vertical === 'hotel_stay'
                ? 'nightly_stay'
                : 'slot_hourly'
              : bookingMode
            : 'none',
          lat: coordinates.lat,
          lng: coordinates.lng,
          coordinates,
          business_details: resolvedBusinessJson,
          real_estate_details: resolvedRealEstateJson,
          service_details: resolvedServiceDetailsJson,
        };

        // v40q1 (C4-01): owners never send admin-only placement/payment columns.
        if (!isSuperAdmin) stripAdminOnlyListingFields(insertPayload);

        let { data: insertedRow, error: insertErr } = await supabase
          .from('listings')
          .insert(insertPayload)
          .select('id')
          .single();

        if (
          insertErr &&
          /root_key|daywise_hours|booking_enabled|booking_mode|feature_config/i.test(
            insertErr.message
          )
        ) {
          delete insertPayload.root_key;
          delete insertPayload.daywise_hours;
          delete insertPayload.booking_enabled;
          delete insertPayload.booking_mode;
          delete insertPayload.feature_config;
          const retry = await supabase
            .from('listings')
            .insert(insertPayload)
            .select('id')
            .single();
          insertedRow = retry.data;
          insertErr = retry.error;
        }

        if (insertErr || !insertedRow?.id) {
          throw new Error(
            insertErr?.message || 'Failed to create listing row.'
          );
        }
        targetListingId = String(insertedRow.id);
      }

      // STEP B: Upload ONLY newly staged media blobs (held ephemeral 14d pending verification)
      sessionAccessToken = session?.access_token;
      const uploadResult = await uploadStagedListingMedia({
        draft: mediaDraft,
        listingId: targetListingId,
        hubId,
        accessToken: sessionAccessToken,
        retentionClass: 'ephemeral_ttl',
        mediaStatus: 'pending_verification',
        ttlDays: 14,
      });

      newlyUploadedPaths = uploadResult.uploadedPaths || [];

      if (uploadResult.errors.length > 0) {
        throw new Error(uploadResult.errors[0]);
      }

      const finalLogoUrl = uploadResult.logoUrl || null;
      const finalCoverUrl = uploadResult.coverImage || '';
      const finalGalleryUrls = uploadResult.galleryImages;
      const finalPanoramaUrl = uploadResult.panoramaUrl || '';
      const finalPanoramas360 = uploadResult.panoramas360 || [];

      const nextRealEstateWithPano =
        resolvedRealEstateJson && finalPanoramas360.length > 0
          ? {
              ...resolvedRealEstateJson,
              panoramaUrl: finalPanoramaUrl,
              panoramas: finalPanoramas360.map((p, idx) => ({
                id: p.id || `pano-${idx + 1}`,
                name: p.label || `360° View ${idx + 1}`,
                imageUrl: p.url,
                width: p.width || 2048,
                height: p.height || 1024,
                isEquirectangular: true,
                isSyntheticDemo: false,
                isPrimary: idx === 0,
                order: idx + 1,
                sceneType: 'interior' as const,
              })),
            }
          : resolvedRealEstateJson;

      const resolvedPaymentMode: 'manual' | 'upi' | 'both' =
        verticalPaymentPolicy &&
        (!verticalPaymentPolicy.upi_enabled || !ownerOnlinePaymentEntitled) &&
        (paymentMode === 'upi' || paymentMode === 'both')
          ? 'manual'
          : paymentMode;

      const summary = buildVerticalSummary(
        vertical,
        bundle,
        finalLogoUrl,
        contactPhone.trim(),
        resolvedPaymentMode
      );

      // STEP C: Update listings core record with resolved media URLs + vertical summary + panoramas_360 + category_id + root_key
      const baseUpdatePayload: Record<string, unknown> = {
        hub_id: hubId,
        category_id: resolvedCategoryId,
        root_key: vertical,
        locality_id: localityId,
        custom_tags: cleanTags,
        listing_vertical: vertical,
        feature_config: sanitizeFeatureConfigForSave(featureConfig),
        is_civic_record: vertical === 'public_civic',
        is_booking_counter:
          vertical !== 'public_civic' && vertical !== 'real_estate'
            ? isBookingCounter
            : false,
        vertical_summary: summary,
        payment_mode: resolvedPaymentMode,
        title: title.trim(),
        category: legacyCategory,
        subcategory: subcategory.trim() || 'General',
        status:
          desiredStatus === 'published' && isPrivilegedOfficialRole
            ? 'pending_verification'
            : desiredStatus,
        short_description: shortDescription.trim(),
        description: description.trim(),
        payment_refund_policy: paymentRefundPolicy.trim() || null,
        locality: localityName.trim(),
        address: address.trim(),
        contact_phone: contactPhone.trim(),
        whatsapp: finalWhatsapp || null,
        contact_email: contactEmail.trim() || null,
        opening_hours: openingHours.trim() || null,
        daywise_hours: daywiseHours,
        booking_enabled: bookingEnabled,
        booking_mode: bookingEnabled
          ? bookingMode === 'none'
            ? vertical === 'hotel_stay'
              ? 'nightly_stay'
              : 'slot_hourly'
            : bookingMode
          : 'none',
        lat: coordinates.lat,
        lng: coordinates.lng,
        coordinates,
        logo_url: finalLogoUrl,
        cover_image: finalCoverUrl,
        // v21a (P0-07): `listings.thumbnail_url` does not exist — cover_image/logo_url are canonical.
        gallery_images: finalGalleryUrls,
        panoramas_360: finalPanoramas360,
        ...(effectiveYoutubeEntitled
          ? {
              youtube_urls: extractValidYouTubeUrls(
                youtubeUrls,
                maxYoutubeVideosQuota
              ),
            }
          : {}),
        business_details: resolvedBusinessJson,
        real_estate_details: nextRealEstateWithPano,
        service_details: resolvedServiceDetailsJson,
        updated_at: new Date().toISOString(),
      };

      // v21a (P0-18): owner-only placement/payment fields are never written from Staff mode
      // (the DB guard `guard_staff_listing_mutations_v18a` rejects staff changes to them).
      if (!isSuperAdmin) stripAdminOnlyListingFields(baseUpdatePayload);
      if (isStaffMode) {
        delete baseUpdatePayload.payment_mode;
        delete baseUpdatePayload.listing_vertical;
        delete baseUpdatePayload.root_key;
        delete baseUpdatePayload.is_civic_record;
        delete baseUpdatePayload.hub_id;
        delete baseUpdatePayload.feature_config;
      }

      const { error: updateErr } = await guardWrite(supabase
        .from('listings')
        .update(baseUpdatePayload)
        .eq('id', targetListingId).select(), 'Listings');

      if (updateErr) {
        // Retry ONLY for schema drift (PostgREST PGRST204 "column not found"), stripping the
        // optional v15b/v16b columns that may be missing on older databases.
        const isMissingColumn =
          updateErr.code === 'PGRST204' ||
          /could not find the .* column|column .* does not exist/i.test(
            updateErr.message || ''
          );
        if (!isMissingColumn) {
          throw new Error(updateErr.message || 'Failed updating listing details.');
        }
        delete baseUpdatePayload.panoramas_360;
        delete baseUpdatePayload.youtube_urls;
        delete baseUpdatePayload.payment_mode;
        delete baseUpdatePayload.root_key;
        delete baseUpdatePayload.daywise_hours;
        delete baseUpdatePayload.booking_enabled;
        delete baseUpdatePayload.booking_mode;
        delete baseUpdatePayload.feature_config;
        delete baseUpdatePayload.payment_refund_policy;
        const { error: retryErr } = await guardWrite(supabase
          .from('listings')
          .update(baseUpdatePayload)
          .eq('id', targetListingId).select(), 'Listings');
        if (retryErr) {
          throw new Error(
            retryErr.message || 'Failed updating listing details.'
          );
        }
      }
      mediaUploadCommitted = true;

      // STEP D: Save schema-backed vertical table(s) for primary vertical + enabled hybrid modules
      const verticalsToSave = new Set<ListingVertical>([vertical]);
      if (featureConfig.shop_catalogue) verticalsToSave.add('shop_catalogue');
      if (featureConfig.restaurant_food) verticalsToSave.add('restaurant_food');
      if (featureConfig.print_order) verticalsToSave.add('print_digital');
      if (featureConfig.bookings && vertical !== 'hotel_stay') {
        verticalsToSave.add('booking_venue');
      }

      for (const vToSave of verticalsToSave) {
        const verticalErr = await saveVerticalProfileToSupabase({
          supabase,
          listingId: targetListingId,
          hubId,
          vertical: vToSave,
          bundle,
          isPrivilegedOfficialRole,
        });
        if (verticalErr) {
          console.warn(`Vertical profile (${vToSave}) save notice:`, verticalErr);
        }
      }

      // STEP E: Persist any staged staff delegations (for newly created listings)
      if (!existingListingId && stagedStaff.length > 0) {
        for (const staffItem of stagedStaff) {
          try {
            await addDelegateByUserId(
              targetListingId,
              {
                id: staffItem.staff_id,
                username: staffItem.staff_username,
                full_name: staffItem.staff_name,
                avatar_url: staffItem.staff_avatar_url,
              },
              staffItem.permissions,
              staffItem.vertical_scopes
            );
          } catch (staffErr) {
            console.warn('Staged staff delegation notice:', staffErr);
          }
        }
      }

      // STEP F: If Admin / Hub Manager chose immediate Publish, invoke server review approval
      if (desiredStatus === 'published' && isPrivilegedOfficialRole) {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (session?.access_token) {
          headers.Authorization = `Bearer ${session.access_token}`;
        }
        const approveRes = await fetch('/api/listings/review', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            listingId: targetListingId,
            action: 'approve',
            reviewerNotes: 'Published via authorized Workspace Listing Editor',
          }),
        });
        if (!approveRes.ok) {
          const j = (await approveRes.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(
            j?.error || 'Listing saved, but auto-publish approval failed.'
          );
        }
      }

      bypassDirtyGuardRef.current = true;
      clearSessionDraft();
      revokeMediaDraftPreviews(mediaDraft);
      setIsDirty(false);
      setStatus('success');
      showToast({
        type: 'success',
        message:
          mode === 'create' ? 'Listing submitted successfully.' : 'Listing saved successfully.',
      });
      setConfirmAction(null);

      const requiresOrChosePayPer =
        vertical === 'real_estate' &&
        !isPrivilegedOfficialRole &&
        (optInRealEstatePayPer ||
          (mode === 'create' && reQuotaEval && !reQuotaEval.hasRemainingQuota));

      if (requiresOrChosePayPer) {
        setPendingPayPerCheckout({
          listingId: targetListingId,
          listingTitle: title.trim(),
          savedStatus: desiredStatus,
          moduleKey: reModuleKey,
          priceInr: Number(bundle.realEstate.priceInr) || 0,
          areaSqft: resolvedReAreaSqft,
        });
        return;
      }

      await onSaved?.(targetListingId, desiredStatus);
      onClose();
    } catch (err) {
      if (!mediaUploadCommitted && newlyUploadedPaths.length > 0) {
        await discardStagedStoragePaths(newlyUploadedPaths, sessionAccessToken);
      }
      setStatus('error');
      const friendly = friendlyListingSaveError(err, 'Unable to save listing. Please try again.');
      setErrorBanner(friendly);
      showToast({
        type: 'error',
        message: friendly,
      });
      setConfirmAction(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!mounted || !isOpen) return null;

  if (isCivicBlockedEdit) {
    return createPortal(
      <div
        className="fixed inset-0 z-[88] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overscroll-none"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          data-testid="listing-editor-civic-guard"
          aria-label="Manage in Public, Govt & Schools"
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl p-5 space-y-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                <Landmark className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                  Managed in Public, Govt &amp; Schools
                </h2>
                <p className="text-xs text-[var(--ps-text-muted)] mt-1 leading-relaxed">
                  <strong>{cleanPreviewTitle}</strong> is an official Public, Government, or School directory record. Commercial storefront tools do not apply here — please open the <strong>Public, Govt &amp; Schools</strong> manager in Hub Manager or Master Control to edit it.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notice"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] px-4 text-xs font-bold cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  }

  // Exclude real_estate, public_civic, and vehicle_fleet from commercial storefront form
  const selectableVerticals = VERTICAL_OPTIONS.filter(
    (opt) =>
      (opt.value !== 'real_estate' ||
        initialListing?.listing_vertical === 'real_estate') &&
      opt.value !== 'public_civic' &&
      (opt.value as string) !== 'vehicle_fleet'
  );

  const activeVerticalMeta =
    selectableVerticals.find((v) => v.value === vertical) ||
    VERTICAL_OPTIONS[0];

  const stepIdx = STEP_ITEMS.findIndex((s) => s.id === activeStep);

  return createPortal(
    <div
      className="fixed inset-0 z-[88] bg-black/60 backdrop-blur-xs flex items-center justify-center sm:p-4 overscroll-none"
      onClick={(e) => {
        // v26a: only a direct backdrop tap closes. Clicks inside nested confirm
        // modals bubble through the React tree and used to trigger the false
        // "Leave Listing Form?" prompt right after a successful submit.
        if (e.target !== e.currentTarget) return;
        handleAttemptClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="existing-listing-editor-modal"
        aria-label={mode === 'create' ? 'Create Listing' : 'Edit Listing'}
        onClick={(e) => e.stopPropagation()}
        className="h-[100dvh] sm:h-[min(92dvh,880px)] w-full sm:max-w-4xl flex flex-col overflow-hidden bg-[var(--ps-surface)] sm:rounded-2xl border border-[var(--ps-border)] shadow-2xl text-[var(--ps-text)]"
      >
        {/* SHRINK-0 COMPACT MOBILE-FIRST TOP HEADER + COMPLETENESS POPOVER + 4-STEP SCROLLABLE TAB RAIL */}
        <header className="shrink-0 bg-[var(--ps-surface)] border-b border-[var(--ps-border)]">
          {/* Row 1: concise title + compact Preview pill + close (single row, zero wrap) */}
          <div className="px-3.5 sm:px-5 pt-2.5 flex items-center gap-2">
            <h2
              className="min-w-0 flex-1 truncate text-base font-extrabold tracking-tight"
              title={mode === 'create' ? 'Add Business' : `Edit: ${cleanPreviewTitle}`}
            >
              {mode === 'create'
                ? 'Add Business'
                : cleanPreviewTitle
                  ? <>
                      <span className="sm:hidden">Edit Business</span>
                      <span className="hidden sm:inline">Edit: {cleanPreviewTitle}</span>
                    </>
                  : 'Edit Business'}
            </h2>
            <button
              type="button"
              onClick={() => setIsLivePreviewOpen(true)}
              data-testid="listing-editor-live-preview-btn"
              title="Preview live unsaved changes without leaving the editor"
              className="min-h-[44px] shrink-0 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-[var(--ps-accent)]" aria-hidden="true" />
              <span>Preview</span>
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleAttemptClose}
              aria-label="Close listing editor"
              data-testid="listing-editor-close-btn"
              className="flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer disabled:opacity-50"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Row 2: single-line vertical badge + slim progress + missing-fields pill */}
          <div className="px-3.5 sm:px-5 pt-1.5 pb-2 flex items-center gap-2 min-w-0">
            <span
              data-testid="editor-header-vertical-badge"
              title={activeVerticalMeta.label}
              className="min-w-0 max-w-[55%] truncate whitespace-nowrap px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-[var(--ps-accent)]/15 text-[var(--ps-accent)] border border-[var(--ps-accent)]/30"
            >
              {activeVerticalMeta.label}
            </span>
            <div
              className="min-w-[2.5rem] flex-1 h-1.5 rounded-full bg-[var(--ps-bg)] border border-[var(--ps-border)] overflow-hidden"
              role="progressbar"
              aria-label="Listing completeness"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={liveCompleteness.score}
            >
              <div
                className={`h-full transition-all ${
                  liveCompleteness.score >= 90
                    ? 'bg-emerald-500'
                    : liveCompleteness.score >= 65
                      ? 'bg-amber-500'
                      : 'bg-rose-500'
                }`}
                style={{ width: `${liveCompleteness.score}%` }}
              />
            </div>
            <div className="relative shrink-0">
              {liveCompleteness.missingItems.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setMissingPopoverOpen((prev) => !prev)}
                  data-testid="missing-fields-popover-trigger"
                  aria-expanded={missingPopoverOpen}
                  className="inline-flex items-center gap-1 whitespace-nowrap px-2 py-1 rounded-full bg-amber-500/12 border border-amber-500/35 font-mono text-[10.5px] font-bold tabular-nums text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                >
                  <span>
                    {liveCompleteness.score}% · {liveCompleteness.missingItems.length} left
                  </span>
                  <ChevronDown className="w-3 h-3" aria-hidden="true" />
                </button>
              ) : (
                <span className="inline-flex items-center whitespace-nowrap px-2 py-1 rounded-full bg-emerald-500/12 border border-emerald-500/35 font-mono text-[10.5px] font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                  {liveCompleteness.score}% · ready
                </span>
              )}

                    {missingPopoverOpen && liveCompleteness.missingItems.length > 0 && (
                      <div
                        data-testid="missing-fields-popover-list"
                        className="absolute right-0 top-full mt-1.5 z-40 w-60 max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2 shadow-xl space-y-1"
                      >
                        <div className="flex items-center justify-between px-1.5 py-0.5">
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                            Missing Recommended Fields
                          </span>
                          <button
                            type="button"
                            onClick={() => setMissingPopoverOpen(false)}
                            className="p-0.5 text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                        {liveCompleteness.missingItems.map((item) => (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => {
                              jumpToMissingSection(item.section);
                              setMissingPopoverOpen(false);
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="truncate">+ {item.label}</span>
                            <ArrowRight className="w-3 h-3 shrink-0" />
                          </button>
                        ))}
                      </div>
                    )}
            </div>
          </div>

          {/* Row 3: 4-step horizontally scrollable tab rail (fade edges built in) */}
          <div className="px-3.5 sm:px-5 pb-2">
            <ScrollableTabRail<EditorStepId>
              items={STEP_ITEMS}
              activeId={activeStep}
              onSelect={(nextId) => setActiveStep(nextId)}
              ariaLabel="Listing wizard steps"
              testId="listing-editor-step-rail"
            />
          </div>
        </header>

        {/* SCROLLABLE BODY (flex-1 min-h-0 overflow-y-auto) */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
          {/* Resumed Temporary Draft Banner */}
          {resumedDraftNotice && (
            <div
              data-testid="resumed-draft-banner"
              className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200"
            >
              <div className="flex items-center gap-2 font-semibold">
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Resumed your unfinished draft</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDiscardResumedDraft}
                  data-testid="discard-resumed-draft-btn"
                  className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-300 font-bold text-[11px] hover:bg-rose-500/25 cursor-pointer"
                >
                  Discard Draft
                </button>
                <button
                  type="button"
                  onClick={() => setResumedDraftNotice(false)}
                  className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
                  aria-label="Dismiss resumed draft notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {errorBanner && (
            <div
              ref={errorBannerRef}
              role="alert"
              data-testid="listing-save-error-banner"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 flex items-start gap-2.5 text-xs text-rose-600 dark:text-rose-300"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="flex-1">{errorBanner}</div>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* STEP 1: IDENTITY, PRIMARY TYPE & PIN */}
          {activeStep === 'core' && (
            <div className="space-y-4">
              {/* Top Quota & Plan Bar: Storefronts: X / Y used · [Base Plan] + [Active Add-Ons] */}
              <div
                data-testid="step1-quota-plan-bar"
                className="rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/8 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider">
                    <Sparkles className="w-3 h-3" />
                    {resolvedMaxStorefronts === null
                      ? `Storefronts: ${resolvedUsedStorefronts} / Unlimited`
                      : `Storefronts: ${resolvedUsedStorefronts} / ${resolvedMaxStorefronts} used`}
                  </span>
                  <span className="text-[11px] text-[var(--ps-text-muted)]">
                    <strong className="text-[var(--ps-text)]">
                      {ownerPlanTierLabel}
                    </strong>
                    {resolvedActiveAddOns.length > 0
                      ? ` + ${resolvedActiveAddOns.join(' + ')}`
                      : ''}
                  </span>
                </div>
                {mode === 'create' && isAtStorefrontCreateCap && (
                  <Link
                    href="/pricing?focus=addons#addons"
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 border border-amber-500/35 px-2.5 py-1 text-[11px] font-bold text-amber-800 dark:text-amber-200 hover:underline"
                  >
                    <span>Stack +1 Extra Storefront →</span>
                  </Link>
                )}
              </div>

              {isAtStorefrontCreateCap && (
                <div
                  data-testid="step1-storefront-cap-banner"
                  className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-300" />
                    <div className="min-w-0">
                      <p className="font-extrabold text-amber-900 dark:text-amber-100">
                        Storefront Limit Reached ({resolvedUsedStorefronts} /{' '}
                        {resolvedMaxStorefronts} used)
                      </p>
                      <p className="text-[11px] text-amber-800 dark:text-amber-200">
                        Live submission is paused at your current cap. You can
                        save this listing as a Draft or add another slot anytime.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Link
                      href="/pricing?focus=addons#addons"
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-3 text-[11px] font-extrabold text-[var(--ps-accent-fg)]"
                    >
                      <span>Stack +1 Extra Storefront</span>
                    </Link>
                    <Link
                      href="/pricing"
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-500/40 bg-[var(--ps-surface)] px-3 text-[11px] font-bold text-[var(--ps-text)]"
                    >
                      <span>Upgrade Plan →</span>
                    </Link>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-4 space-y-3.5">
                {/* Quick 1-Tap Vertical Switcher Pills (Owner / Admin only; locked in Staff mode or downgraded edit) */}
                {!isStaffMode ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[var(--ps-text)]">
                        Primary Business Type (Sets Primary Visitor CTA &amp; Map Pin) *
                      </span>
                      <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                        You can mix hybrid modules in Step 2 (Feature Switchboard)
                      </span>
                    </div>
                    {isEditVerticalLocked && (
                      <div
                        data-testid="edit-vertical-paused-notice"
                        className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-200"
                      >
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <Lock className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Paid tools paused until renewed — saved business
                            type is kept intact.
                          </span>
                        </span>
                        <Link
                          href="/pricing"
                          className="font-extrabold text-[var(--ps-accent)] hover:underline"
                        >
                          Renew / Upgrade →
                        </Link>
                      </div>
                    )}
                    <div
                      role="radiogroup"
                      aria-label="Listing Vertical Quick Switcher"
                      className="flex flex-wrap gap-1.5"
                    >
                      {selectableVerticals.map((v) => {
                        const active = vertical === v.value;
                        const entitled = isVerticalEntitled(v.value);
                        const lockedForSelection =
                          !entitled ||
                          (isEditVerticalLocked && v.value !== vertical);
                        return (
                          <button
                            key={v.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            aria-disabled={lockedForSelection}
                            data-testid={`vertical-pill-${v.value}`}
                            onClick={() => handleSwitchVertical(v.value)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                              active
                                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent shadow-xs'
                                : lockedForSelection
                                  ? 'bg-[var(--ps-bg)]/60 text-[var(--ps-text-muted)] border-dashed border-[var(--ps-border)] opacity-75 hover:border-amber-500/60'
                                  : 'bg-[var(--ps-surface)] text-[var(--ps-text)] border-[var(--ps-border)] hover:border-[var(--ps-accent)]'
                            }`}
                          >
                            <span>{v.label}</span>
                            {isCommercialVertical(v.value) &&
                              !isPrivilegedOfficialRole &&
                              !isSuperAdmin &&
                              (() => {
                                const badge = resolveVerticalPlanBadge(
                                  verticalMatrixInput,
                                  v.value
                                );
                                const included = badge.mode === 'included_in_plan';
                                return (
                                  <span
                                    data-testid={`vertical-plan-badge-${v.value}`}
                                    className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                                      active
                                        ? 'bg-[var(--btn-primary-fg)]/20 text-[var(--btn-primary-fg)]'
                                        : included
                                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                          : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                                    }`}
                                  >
                                    {included && <CheckCircle2 className="w-2.5 h-2.5" />}
                                    <span>{badge.label}</span>
                                  </span>
                                );
                              })()}
                            {!entitled && !active && !isCommercialVertical(v.value) && (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-700 dark:text-amber-300">
                                <Lock className="w-2.5 h-2.5" />
                                <span>Upgrade</span>
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <div
                      data-testid="step1-vehicle-fleet-handoff"
                      className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="font-medium text-[var(--ps-text-muted)]">
                        Listing a Bus, Sumo, Cruiser, or Charter Vehicle?
                      </span>
                      <Link
                        href="/workspace/owner?tab=vehicles"
                        onClick={() => onClose()}
                        className="inline-flex items-center gap-1 font-extrabold text-[var(--ps-accent)] hover:underline whitespace-nowrap"
                      >
                        <span>Open Vehicles &amp; Fleet Schedule →</span>
                      </Link>
                    </div>
                    {isFreeDirectoryMode && formEntitlements && (
                      <div
                        data-testid="free-directory-mode-notice"
                        className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ps-text)]"
                      >
                        <span className="inline-flex items-start gap-1.5 font-semibold">
                          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--ps-text-muted)]" />
                          <span>
                            Listed in Free Directory Mode (1 photo · Call &amp; Enquiry only).{' '}
                            {formEntitlements.coveredVerticals[0]
                              ? `Your ${
                                  VERTICAL_STARTER_PLAN_LABELS[formEntitlements.coveredVerticals[0]] ||
                                  'plan'
                                } tools activate only on a ${
                                  COMMERCIAL_VERTICAL_LABELS[formEntitlements.coveredVerticals[0]]
                                } listing.`
                              : formEntitlements.vertical === 'general'
                                ? 'Pick a specific business type to use paid tools.'
                                : `Upgrade to ${
                                    VERTICAL_STARTER_PLAN_LABELS[formEntitlements.vertical] ||
                                    'a matching plan'
                                  } to unlock ordering, bookings and more photos.`}
                          </span>
                        </span>
                        <Link
                          href="/pricing"
                          className="font-extrabold text-[var(--ps-accent)] hover:underline"
                        >
                          View Plans →
                        </Link>
                      </div>
                    )}
                    {lockedVerticalNotice && (
                      <div
                        data-testid="locked-vertical-callout"
                        className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-200"
                      >
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <Lock className="w-3.5 h-3.5 shrink-0" />
                          <span>{lockedVerticalNotice}</span>
                        </span>
                        <Link
                          href="/pricing"
                          className="font-extrabold text-[var(--ps-accent)] hover:underline"
                        >
                          View Plans →
                        </Link>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[var(--ps-text-muted)]">
                      Business Type (Owner Locked)
                    </span>
                    <span className="font-extrabold text-[var(--ps-text)]">
                      {activeVerticalMeta.label}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 pt-1">
                  <div className="space-y-1.5">
                    {scopedRootTaxonomy.permittedOptions.length > 0 ? (
                      <>
                        <CustomSelectModal
                          label={`Category (L2 / L3 under ${scopedRootTaxonomy.rootNode?.display_name || vertical}) *`}
                          value={categoryId || ''}
                          onChange={(nextCatId) => {
                            setCategoryId(nextCatId || null);
                            const matched =
                              scopedRootTaxonomy.descendants.find(
                                (n) => n.id === nextCatId
                              ) ||
                              scopedRootTaxonomy.pendingForRoot.find(
                                (n) => n.id === nextCatId
                              );
                            if (matched) {
                              setSubcategory(matched.display_name);
                              if (matched.slug === 'travel_booking_counter') {
                                setIsBookingCounter(true);
                              }
                            }
                            markDirty();
                          }}
                          testId="listing-editor-taxonomy-category-select"
                          options={scopedRootTaxonomy.permittedOptions}
                          placeholder="Select Level-2 or Level-3 category..."
                        />

                        {isSelectedCategoryPending && (
                          <div
                            data-testid="listing-editor-pending-category-pill"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
                          >
                            <Clock className="h-3.5 w-3.5 shrink-0" />
                            <span>Pending Superadmin Review</span>
                          </div>
                        )}

                        {scopedRootTaxonomy.restrictedCount > 0 && (
                          <p className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1">
                            <Lock className="h-3 w-3 shrink-0" />
                            <span>
                              {scopedRootTaxonomy.restrictedCount} category
                              option
                              {scopedRootTaxonomy.restrictedCount === 1
                                ? ''
                                : 's'}{' '}
                              require an upgraded subscription plan.
                            </span>
                          </p>
                        )}
                      </>
                    ) : (
                      <CustomSelectModal
                        label="Subcategory Tag *"
                        value={subcategory}
                        onChange={(nextSub) => {
                          setSubcategory(nextSub);
                          markDirty();
                        }}
                        testId="listing-editor-subcategory-select"
                        options={subcategoryOptions}
                      />
                    )}

                    {/* Pass v17a: User-Suggested Leaf Category Action (Owner/Admin only) */}
                    {!isStaffMode && scopedRootTaxonomy.rootNode && isSupabaseConfigured() && (
                      <div className="pt-0.5">
                        {!showSuggestLeafForm ? (
                          <button
                            type="button"
                            data-testid="suggest-leaf-category-btn"
                            onClick={handleOpenSuggestLeaf}
                            className="inline-flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50 px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-1.5 truncate">
                              <Sparkles className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                              <span className="truncate">
                                + Suggest a new category under{' '}
                                {defaultSuggestParentNode?.display_name ||
                                  scopedRootTaxonomy.rootNode.display_name}
                              </span>
                            </span>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
                          </button>
                        ) : (
                          <div
                            data-testid="suggest-leaf-category-panel"
                            className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50 p-3 space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold text-[var(--ps-text)]">
                                Suggest New Leaf Category
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowSuggestLeafForm(false)}
                                className="text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>

                            <CustomSelectModal
                              label="Parent Category (Level-1 or Level-2)"
                              value={suggestLeafParentId}
                              onChange={setSuggestLeafParentId}
                              options={scopedRootTaxonomy.suggestParentOptions}
                              placeholder="Choose parent category..."
                            />

                            <div className="space-y-1">
                              <input
                                type="text"
                                value={suggestLeafName}
                                onChange={(e) => {
                                  setSuggestLeafName(e.target.value);
                                  setSuggestLeafTouched(true);
                                  setSuggestLeafServerError(null);
                                }}
                                onBlur={() => setSuggestLeafTouched(true)}
                                maxLength={60}
                                placeholder="e.g. Solar Inverter Repair"
                                data-testid="suggest-leaf-category-input"
                                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
                              />
                              {(suggestLeafTouched || suggestLeafSubmitted) &&
                                suggestLeafFieldError && (
                                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                                    {suggestLeafFieldError}
                                  </p>
                                )}
                              {suggestLeafServerError && (
                                <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                                  {suggestLeafServerError}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] text-[var(--ps-text-muted)]">
                                Usable immediately — Superadmin reviews later.
                              </span>
                              <button
                                type="button"
                                disabled={suggestLeafBusy}
                                onClick={() => void handleSubmitSuggestLeaf()}
                                data-testid="suggest-leaf-category-submit"
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-90 disabled:opacity-50 cursor-pointer shrink-0"
                              >
                                {suggestLeafBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Plus className="h-3.5 w-3.5" />
                                )}
                                <span>Add &amp; Select</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <label className={LABEL_CLASS}>Business / Place Title *</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      markDirty();
                    }}
                    placeholder="Official storefront or landmark name"
                    data-testid="listing-editor-title-input"
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={LABEL_CLASS}>Short One-Line Pitch</label>
                    <input
                      type="text"
                      maxLength={140}
                      value={shortDescription}
                      onChange={(e) => {
                        setShortDescription(e.target.value);
                        markDirty();
                      }}
                      placeholder="Shown on compact search & map popups"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>
                      Search Tags (Comma-Separated)
                    </label>
                    <input
                      type="text"
                      value={tagsText}
                      onChange={(e) => {
                        setTagsText(e.target.value);
                        markDirty();
                      }}
                      placeholder="e.g., 24x7, spiral binding, student discount"
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                {/* Custom-UI Rich Text Editor for Full Description */}
                <div>
                  <RichTextEditor
                    id="listing-editor-rich-description"
                    label="Full Description / Business Info"
                    value={description}
                    onChange={(html) => {
                      setDescription(html);
                      markDirty();
                    }}
                    placeholder="Detailed services, landmarks, accepted payment methods, special highlights..."
                    minRows={4}
                    testId="listing-editor-rich-text"
                  />
                </div>

                {/* Payment, Cancellation & Refund Policy (inherited by all purchasable items) */}
                <div>
                  <RichTextEditor
                    id="listing-editor-refund-policy"
                    label="Payment, Cancellation & Refund Policy (Default for All Items)"
                    value={paymentRefundPolicy}
                    onChange={(html) => {
                      setPaymentRefundPolicy(html);
                      markDirty();
                    }}
                    placeholder="Explain advance payment rules, cancellation deadlines, returns, or refund policy. All products, menu dishes, print services, and bookings under this business inherit this policy unless overridden per item."
                    minRows={3}
                    maxLength={2500}
                    helperText="Shown to customers before confirming orders or bookings. Individual items can override this with a custom policy."
                    testId="listing-editor-refund-policy-editor"
                  />
                </div>

                {/* Country Code Phone Inputs + Same as Contact Phone Toggle */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <PhoneInputWithCountry
                      id="listing-editor-contact-phone"
                      label="Contact Phone"
                      required
                      value={contactPhone}
                      onChange={(nextPhone) => {
                        setContactPhone(nextPhone);
                        if (sameAsPhone) setWhatsapp(nextPhone);
                        markDirty();
                      }}
                      testId="listing-editor-phone-input"
                    />
                  </div>
                  <div>
                    <PhoneInputWithCountry
                      id="listing-editor-whatsapp"
                      label="WhatsApp Number"
                      value={sameAsPhone ? contactPhone : whatsapp}
                      onChange={(nextWa) => {
                        setWhatsapp(nextWa);
                        markDirty();
                      }}
                      sameAsPhoneChecked={sameAsPhone}
                      onSameAsPhoneChange={(checked) => {
                        setSameAsPhone(checked);
                        if (checked) setWhatsapp(contactPhone);
                        markDirty();
                      }}
                      sameAsPhoneLabel="Same as Phone"
                      sourcePhoneValue={contactPhone}
                      testId="listing-editor-whatsapp-input"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-[var(--text-primary,var(--ps-text))]">
                      Contact Email
                    </label>
                    <input
                      type="email"
                      value={contactEmail}
                      onChange={(e) => {
                        setContactEmail(e.target.value);
                        markDirty();
                      }}
                      placeholder="desk@business.in"
                      className="w-full h-10 px-3 rounded-xl bg-[var(--ps-bg)] border border-[var(--ps-border)] text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]"
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-4 space-y-3.5">
                {/* Hub + 2-Level Nested LocalityTreeSelect + Summary-Only MapCoordinatePicker */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <CustomSelectModal
                    label={
                      isStaffMode ? 'Service Hub (Owner Locked)' : 'Service Hub *'
                    }
                    value={hubId}
                    disabled={isStaffMode}
                    onChange={(nextHubId) => {
                      setHubId(nextHubId);
                      markDirty();
                      const matched = hubs.find((h) => h.id === nextHubId);
                      if (matched) {
                        setCoordinates({
                          lat: matched.center_lat,
                          lng: matched.center_lng,
                        });
                      }
                    }}
                    options={hubs.map((h) => ({
                      value: h.id,
                      label: `${h.name}${h.state ? ` (${h.state})` : ''}`,
                    }))}
                  />
                  <div>
                    <LocalityTreeSelect
                      label="Locality / Veng / Area (2-Level Tree) *"
                      hubId={hubId || null}
                      value={localityId || localityName || ''}
                      valueMode="display_name"
                      showSuggestCta={true}
                      placeholder="Select L1 Area or L2 Sub-Locality..."
                      testId="listing-editor-locality-tree-select"
                      onChange={(selectedVal, node) => {
                        setLocalityId(node?.id ?? null);
                        setLocalityName(node?.display_name || selectedVal);
                        markDirty();
                        const resolvedCoords = resolveLocalityCoordinates(
                          node || selectedVal,
                          hubLocalities,
                          selectedHubObj
                        );
                        if (resolvedCoords) {
                          const nextPt = {
                            lat: resolvedCoords.lat,
                            lng: resolvedCoords.lng,
                          };
                          setLocalityCoords(nextPt);
                          setCoordinates(nextPt);
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setSuggestLocalityOpen(true)}
                      className="mt-1 inline-flex min-h-[34px] items-center gap-1 text-[11px] font-semibold text-[var(--ps-accent)] hover:underline cursor-pointer"
                    >
                      Can&apos;t find your locality? Suggest a Locality
                    </button>
                  </div>
                </div>

                <div>
                  <label className={LABEL_CLASS}>
                    Street Address / Landmark *
                  </label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => {
                      setAddress(e.target.value);
                      markDirty();
                    }}
                    placeholder="Building floor, opposite landmark, road name..."
                    className={INPUT_CLASS}
                  />
                </div>

                {/* v31a: Lightweight Location & Plot Summary Card — full map opens in 100dvh modal */}
                <MapCoordinatePicker
                  summaryOnly={true}
                  mode={
                    vertical === 'real_estate' &&
                    bundle.realEstate.boundaryPolygon.length >= 3
                      ? 'polygon'
                      : 'point'
                  }
                  coordinates={coordinates}
                  onChangeCoordinates={(nextCoords) => {
                    setCoordinates(nextCoords);
                    markDirty();
                  }}
                  hubCenter={hubCenter}
                  hubLabel={selectedHubObj?.name}
                  localityCenter={
                    localityCoords ||
                    resolveLocalityCoordinates(
                      localityId || localityName,
                      hubLocalities,
                      selectedHubObj
                    )
                  }
                  localityLabel={localityName}
                  listingVertical={vertical}
                  propertyType={mappedUiPropertyType}
                  hasAssociatedPlot={true}
                  boundaryPolygon={bundle.realEstate.boundaryPolygon}
                  onChangeBoundaryPolygon={(poly, areaSqm, areaSqft) => {
                    markDirty();
                    setBundle((prev) => ({
                      ...prev,
                      realEstate: {
                        ...prev.realEstate,
                        boundaryPolygon: poly,
                        plotAreaSqm: areaSqm,
                        areaSqft:
                          areaSqft > 0 ? areaSqft : prev.realEstate.areaSqft,
                        areaValue:
                          areaSqft > 0
                            ? convertSqftToUnit(areaSqft, prev.realEstate.areaUnit)
                            : prev.realEstate.areaValue,
                      },
                    }));
                  }}
                  showExactPin={bundle.realEstate.showExactPin}
                  onChangeShowExactPin={(val) => {
                    markDirty();
                    setBundle((prev) => ({
                      ...prev,
                      realEstate: { ...prev.realEstate, showExactPin: val },
                    }));
                  }}
                />
              </div>
            </div>
          )}

          {/* STEP 2: HYBRID FEATURE SWITCHBOARD */}
          {activeStep === 'features' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                      <Layers className="w-4 h-4 text-[var(--ps-accent)]" />
                      <span>Hybrid Feature Switchboard (Customer Modules &amp; Owner Desks)</span>
                    </h4>
                    <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                      Toggle customer-facing ordering/booking modules and owner operational tools. Only modules toggled ON here will show setup panels in Step 3.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)]/15 border border-[var(--ps-accent)]/30 px-2.5 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent)]">
                    Primary CTA: {visitorPrimaryCtaLabel}
                  </span>
                </div>

                <FeatureSwitchboardGrid
                  vertical={vertical}
                  featureConfig={featureConfig}
                  onChange={handleFeatureConfigChange}
                  planSnapshot={planEntitlementSnapshot}
                  formEntitlements={formEntitlements}
                  planBookingModules={resolvedCapabilities.bookingModules}
                  planName={workspaceQuotaSummary?.basePlanName || ownerPlanTierLabel}
                  hideBookingSubModules={
                    vertical === 'public_civic' || vertical === 'real_estate'
                  }
                  onToggleBookingSubModule={(key, nextEnabled) =>
                    handleToggleBookingSubModule(
                      key,
                      nextEnabled,
                      resolvedCapabilities.bookingModules
                    )
                  }
                  setupReadiness={setupReadiness}
                  isOfficialListing={vertical === 'public_civic'}
                  isSuperAdmin={isPrivilegedOfficialRole}
                  disabled={isStaffMode}
                />
              </div>

              {vertical !== 'public_civic' && vertical !== 'real_estate' && (
                <div
                  data-testid="booking-counter-toggle-card"
                  className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-4"
                >
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isBookingCounter}
                    disabled={isStaffMode}
                    onClick={() => {
                      setIsBookingCounter((prev) => !prev);
                      markDirty();
                    }}
                    data-testid="is-booking-counter-toggle"
                    className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left cursor-pointer disabled:opacity-60"
                  >
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
                        Acts as a Ticket / Travel Booking Counter
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                        Lets partner bus, sumo, and taxi operators link their vehicles here so your counter appears in booking counter pickers and displays live departures.
                      </p>
                    </div>
                    <span
                      className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors ${
                        isBookingCounter
                          ? 'bg-[var(--ps-accent)]'
                          : 'bg-[var(--ps-border)]'
                      }`}
                    >
                      <span
                        className={`block h-5 w-5 rounded-full bg-[var(--ps-surface)] shadow-xs transition-transform ${
                          isBookingCounter ? 'translate-x-5' : ''
                        }`}
                      />
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* STEP 3: DYNAMIC MODULE SETUP PANELS (ONLY FOR ENABLED MODULES) */}
          {activeStep === 'vertical' && (
            <div className="space-y-4">
              {/* v31a: Compact Owner Plan Strip */}
              <div
                data-testid="owner-plan-entitlement-strip"
                className="rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/8 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider">
                    <Sparkles className="w-3 h-3" />
                    {workspaceQuotaSummary?.basePlanName || ownerPlanTierLabel}
                  </span>
                  <span className="text-[11px] text-[var(--ps-text-muted)]">
                    Active Hybrid Modules:{' '}
                    <strong className="text-[var(--ps-text)]">
                      {visitorSecondaryModules.length > 0
                        ? visitorSecondaryModules.map((m) => m.label).join(' · ')
                        : activeVerticalMeta.label}
                    </strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveStep('features')}
                  className="text-[11px] font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                >
                  ← Edit Feature Switchboard
                </button>
              </div>

              {/* Listing-Level Payment Mode (Owner/Admin only; Staff cannot mutate payment modes) */}
              {isStaffMode ? (
                <div
                  data-testid="listing-editor-payment-mode-staff-locked"
                  className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-4 py-3 flex items-center gap-2.5 text-xs text-[var(--ps-text-muted)]"
                >
                  <Lock className="w-4 h-4 shrink-0 text-[var(--ps-accent)]" />
                  <span>
                    Checkout payment mode is locked to{' '}
                    <strong className="text-[var(--ps-text)] uppercase">
                      {paymentMode}
                    </strong>{' '}
                    and can only be changed by the business owner.
                  </span>
                </div>
              ) : (
                <div
                  data-testid="listing-editor-payment-mode-card"
                  className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                        <CreditCard className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
                        Listing Checkout Payment Mode
                      </h4>
                      <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                        Choose how customers pay this listing. Options blocked by platform policy or your active subscription are automatically locked.
                      </p>
                    </div>
                    {verticalPaymentPolicy?.escrow_required && (
                      <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">
                        Protected UPI Required
                      </span>
                    )}
                  </div>

                  {verticalPaymentPolicy &&
                  !verticalPaymentPolicy.allow_listing_override ? (
                    <div className="flex items-center gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-[11px] text-[var(--ps-text-muted)]">
                      <Lock className="w-3.5 h-3.5 shrink-0 text-[var(--ps-accent)]" />
                      <span>
                        System policy locks payment methods for{' '}
                        <strong className="text-[var(--ps-text)]">
                          {verticalPaymentPolicy.label}
                        </strong>{' '}
                        (Manual:{' '}
                        {verticalPaymentPolicy.manual_enabled ? 'ON' : 'OFF'} ·
                        UPI: {verticalPaymentPolicy.upi_enabled ? 'ON' : 'OFF'}).
                      </span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {(
                        [
                          {
                            id: 'manual',
                            label: 'Manual Only',
                            desc: 'Pay in-person, cash, or manual bank/UPI confirmation.',
                          },
                          {
                            id: 'upi',
                            label: 'UPI Online Only',
                            desc: 'Instant digital UPI checkout on DD oodle.',
                          },
                          {
                            id: 'both',
                            label: 'UPI + Manual',
                            desc: 'Offer both online UPI and manual payment.',
                          },
                        ] as const
                      ).map((opt) => {
                        const sysUpiOn =
                          verticalPaymentPolicy?.upi_enabled ?? true;
                        const sysManualOn =
                          verticalPaymentPolicy?.manual_enabled ?? true;
                        const needsUpi = opt.id === 'upi' || opt.id === 'both';
                        const needsManual =
                          opt.id === 'manual' || opt.id === 'both';

                        let disabledReason: string | null = null;
                        if (needsUpi && !sysUpiOn) {
                          disabledReason = 'UPI disabled by platform policy';
                        } else if (needsUpi && !ownerOnlinePaymentEntitled) {
                          disabledReason = 'Requires plan with Online UPI';
                        } else if (needsManual && !sysManualOn) {
                          disabledReason = 'Manual disabled by platform policy';
                        }

                        const isSelected = paymentMode === opt.id;
                        const isDisabled = Boolean(disabledReason);

                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={isDisabled}
                            data-testid={`listing-payment-mode-${opt.id}`}
                            onClick={() => {
                              setPaymentMode(opt.id);
                              markDirty();
                              if (opt.id === 'manual') {
                                if (bundle.booking.advancePercent !== 0) {
                                  setBundle((prev) => ({
                                    ...prev,
                                    booking: {
                                      ...prev.booking,
                                      advancePercent: 0,
                                    },
                                  }));
                                }
                              } else if (opt.id === 'upi') {
                                if (bundle.booking.advancePercent <= 0) {
                                  setBundle((prev) => ({
                                    ...prev,
                                    booking: {
                                      ...prev.booking,
                                      advancePercent: 100,
                                    },
                                  }));
                                }
                              }
                            }}
                            className={`flex min-h-[44px] flex-col items-start justify-between rounded-xl border p-3 text-left transition ${
                              isSelected
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-text)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                            } ${
                              isDisabled
                                ? 'cursor-not-allowed opacity-55'
                                : 'cursor-pointer hover:border-[var(--ps-accent)]/60'
                            }`}
                          >
                            <div className="flex w-full items-center justify-between gap-1.5">
                              <span className="text-xs font-bold">
                                {opt.label}
                              </span>
                              {isDisabled ? (
                                <Lock className="w-3.5 h-3.5 text-[var(--ps-text-muted)] shrink-0" />
                              ) : isSelected ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                              ) : null}
                            </div>
                            <span className="mt-1 text-[10px] leading-snug text-[var(--ps-text-muted)]">
                              {disabledReason || opt.desc}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {isHydratingVertical ? (
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-8 flex items-center justify-center gap-2 text-xs text-[var(--ps-text-muted)]">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading saved {vertical.replace(/_/g, ' ')} profile...
                </div>
              ) : (
                <>
                  {(() => {
                    const bookingsActive = Boolean(featureConfig.bookings);
                    const activeBookingSubKeys = bookingsActive
                      ? getActiveBookingSubModuleKeys(
                          featureConfig,
                          resolvedCapabilities.bookingModules,
                          vertical
                        )
                      : [];
                    const hasVenueBookingSubModule = activeBookingSubKeys.some(
                      (k) => k !== 'hotel_rooms'
                    );
                    const hasHotelBookingSubModule =
                      activeBookingSubKeys.includes('hotel_rooms');

                    const showPrimaryVerticalSection =
                      vertical === 'booking_venue'
                        ? Boolean(
                            bookingsActive &&
                              (hasVenueBookingSubModule ||
                                activeBookingSubKeys.length === 0)
                          )
                        : vertical === 'hotel_stay'
                          ? Boolean(
                              bookingsActive &&
                                (hasHotelBookingSubModule ||
                                  activeBookingSubKeys.length === 0)
                            )
                          : vertical === 'shop_catalogue'
                            ? Boolean(featureConfig.shop_catalogue)
                            : vertical === 'restaurant_food'
                              ? Boolean(featureConfig.restaurant_food)
                              : vertical === 'print_digital'
                                ? Boolean(featureConfig.print_order)
                                : true;

                    const showBookingSubModulesCard = Boolean(
                      vertical !== 'public_civic' &&
                        vertical !== 'real_estate' &&
                        bookingsActive
                    );
                    const showHybridShop = Boolean(
                      featureConfig.shop_catalogue &&
                        vertical !== 'shop_catalogue'
                    );
                    const showHybridRestaurant = Boolean(
                      featureConfig.restaurant_food &&
                        vertical !== 'restaurant_food'
                    );
                    const showHybridPrint = Boolean(
                      featureConfig.print_order &&
                        vertical !== 'print_digital'
                    );
                    const showHybridBookingVenue = Boolean(
                      bookingsActive &&
                        vertical !== 'booking_venue' &&
                        hasVenueBookingSubModule
                    );
                    const showHybridHotelStay = Boolean(
                      bookingsActive &&
                        vertical !== 'hotel_stay' &&
                        hasHotelBookingSubModule
                    );
                    const hasAnySetupPanel = Boolean(
                      showBookingSubModulesCard ||
                        showPrimaryVerticalSection ||
                        showHybridShop ||
                        showHybridRestaurant ||
                        showHybridPrint ||
                        showHybridBookingVenue ||
                        showHybridHotelStay ||
                        (featureConfig.staffing && !isStaffMode)
                    );

                    return (
                      <>
                        {/* Dynamic Booking Sub-Modules Setup Panel (renders ONLY when Online Bookings & sub-modules are ON) */}
                        {showBookingSubModulesCard && (
                          <BookingSubModulesStep3SetupCard
                            vertical={vertical}
                            featureConfig={featureConfig}
                            planBookingModules={resolvedCapabilities.bookingModules}
                            bookingEnabled={bookingEnabled}
                            isSuperAdmin={isPrivilegedOfficialRole}
                            isFreeDirectoryMode={isFreeDirectoryMode}
                            planName={
                              workspaceQuotaSummary?.basePlanName ||
                              ownerPlanTierLabel
                            }
                            onJumpToStep2={() => setActiveStep('features')}
                          />
                        )}

                        {/* Primary Vertical Setup Panel (strictly gated by its Step 2 parent module toggle) */}
                        {showPrimaryVerticalSection && (
                          <ListingVerticalFieldsSection
                            vertical={vertical}
                            bundle={bundle}
                            onChangeBundle={handleBundleChange}
                            isPrivilegedOfficialRole={isPrivilegedOfficialRole}
                            canUseFeature={(featureKey) =>
                              can(featureKey as Parameters<typeof can>[0])
                            }
                            hubId={hubId}
                            isFreeDirectoryMode={isFreeDirectoryMode}
                            editorMode={mode}
                            listingId={existingListingId}
                            configuredBookingUnitsCount={
                              bundle.booking.configuredUnitsCount ?? null
                            }
                            paymentMode={paymentMode}
                          />
                        )}

                        {/* Dynamic Hybrid Secondary Module Setup Panels (rendered only when toggled ON in Step 2) */}
                        {showHybridShop && (
                          <div className="space-y-2 pt-2 border-t border-[var(--ps-border)]">
                            <div className="flex items-center justify-between gap-2 px-1">
                              <span className="text-xs font-extrabold text-[var(--ps-accent)] uppercase tracking-wider">
                                Hybrid Module: Shop Catalogue &amp; Basket Setup
                              </span>
                            </div>
                            <ListingVerticalFieldsSection
                              vertical="shop_catalogue"
                              bundle={bundle}
                              onChangeBundle={handleBundleChange}
                              isPrivilegedOfficialRole={isPrivilegedOfficialRole}
                              canUseFeature={(featureKey) =>
                                can(featureKey as Parameters<typeof can>[0])
                              }
                              hubId={hubId}
                              isFreeDirectoryMode={isFreeDirectoryMode}
                              editorMode={mode}
                              listingId={existingListingId}
                              configuredBookingUnitsCount={
                                bundle.booking.configuredUnitsCount ?? null
                              }
                              paymentMode={paymentMode}
                            />
                          </div>
                        )}

                        {showHybridRestaurant && (
                          <div className="space-y-2 pt-2 border-t border-[var(--ps-border)]">
                            <div className="flex items-center justify-between gap-2 px-1">
                              <span className="text-xs font-extrabold text-[var(--ps-accent)] uppercase tracking-wider">
                                Hybrid Module: Restaurant &amp; Food Menu Setup
                              </span>
                            </div>
                            <ListingVerticalFieldsSection
                              vertical="restaurant_food"
                              bundle={bundle}
                              onChangeBundle={handleBundleChange}
                              isPrivilegedOfficialRole={isPrivilegedOfficialRole}
                              canUseFeature={(featureKey) =>
                                can(featureKey as Parameters<typeof can>[0])
                              }
                              hubId={hubId}
                              isFreeDirectoryMode={isFreeDirectoryMode}
                              editorMode={mode}
                              listingId={existingListingId}
                              configuredBookingUnitsCount={
                                bundle.booking.configuredUnitsCount ?? null
                              }
                              paymentMode={paymentMode}
                            />
                          </div>
                        )}

                        {showHybridPrint && (
                          <div className="space-y-2 pt-2 border-t border-[var(--ps-border)]">
                            <div className="flex items-center justify-between gap-2 px-1">
                              <span className="text-xs font-extrabold text-[var(--ps-accent)] uppercase tracking-wider">
                                Hybrid Module: Print &amp; Digital Rate Card Setup
                              </span>
                            </div>
                            <ListingVerticalFieldsSection
                              vertical="print_digital"
                              bundle={bundle}
                              onChangeBundle={handleBundleChange}
                              isPrivilegedOfficialRole={isPrivilegedOfficialRole}
                              canUseFeature={(featureKey) =>
                                can(featureKey as Parameters<typeof can>[0])
                              }
                              hubId={hubId}
                              isFreeDirectoryMode={isFreeDirectoryMode}
                              editorMode={mode}
                              listingId={existingListingId}
                              configuredBookingUnitsCount={
                                bundle.booking.configuredUnitsCount ?? null
                              }
                              paymentMode={paymentMode}
                            />
                          </div>
                        )}

                        {showHybridBookingVenue && (
                          <div className="space-y-2 pt-2 border-t border-[var(--ps-border)]">
                            <div className="flex items-center justify-between gap-2 px-1">
                              <span className="text-xs font-extrabold text-[var(--ps-accent)] uppercase tracking-wider">
                                Online Booking Policy &amp; Pricing Setup
                              </span>
                            </div>
                            <ListingVerticalFieldsSection
                              vertical="booking_venue"
                              bundle={bundle}
                              onChangeBundle={handleBundleChange}
                              isPrivilegedOfficialRole={isPrivilegedOfficialRole}
                              canUseFeature={(featureKey) =>
                                can(featureKey as Parameters<typeof can>[0])
                              }
                              hubId={hubId}
                              isFreeDirectoryMode={isFreeDirectoryMode}
                              editorMode={mode}
                              listingId={existingListingId}
                              configuredBookingUnitsCount={
                                bundle.booking.configuredUnitsCount ?? null
                              }
                              paymentMode={paymentMode}
                            />
                          </div>
                        )}

                        {showHybridHotelStay && (
                          <div className="space-y-2 pt-2 border-t border-[var(--ps-border)]">
                            <div className="flex items-center justify-between gap-2 px-1">
                              <span className="text-xs font-extrabold text-[var(--ps-accent)] uppercase tracking-wider">
                                Hotel Room Types &amp; Stay Setup
                              </span>
                            </div>
                            <ListingVerticalFieldsSection
                              vertical="hotel_stay"
                              bundle={bundle}
                              onChangeBundle={handleBundleChange}
                              isPrivilegedOfficialRole={isPrivilegedOfficialRole}
                              canUseFeature={(featureKey) =>
                                can(featureKey as Parameters<typeof can>[0])
                              }
                              hubId={hubId}
                              isFreeDirectoryMode={isFreeDirectoryMode}
                              editorMode={mode}
                              listingId={existingListingId}
                              configuredBookingUnitsCount={
                                bundle.booking.configuredUnitsCount ?? null
                              }
                              paymentMode={paymentMode}
                            />
                          </div>
                        )}

                        {!hasAnySetupPanel && (
                          <div
                            data-testid="step3-no-modules-empty-state"
                            className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="space-y-0.5">
                              <p className="text-xs font-bold text-[var(--ps-text)]">
                                No extra module setup needed
                              </p>
                              <p className="text-[11px] text-[var(--ps-text-muted)]">
                                Direct Call, WhatsApp &amp; Enquiries is active. Turn modules ON in Step 2 whenever you want to configure online orders, menus, or bookings.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setActiveStep('features')}
                              className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                            >
                              ← Edit Features in Step 2
                            </button>
                          </div>
                        )}
                      </>
                    );
                  })()}

                  {featureConfig.staffing && !isStaffMode && (
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2 min-w-0">
                        <span className="flex items-start gap-1.5 min-w-0 text-xs font-extrabold text-[var(--ps-text)] break-words">
                          <Users className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
                          <span className="min-w-0">
                            Staff Delegation Setup{' '}
                            <span className="font-semibold text-[var(--ps-text-muted)]">
                              (Enabled in Switchboard)
                            </span>
                          </span>
                        </span>
                        <span className="pl-5 sm:pl-0 text-[11px] text-[var(--ps-text-muted)] sm:shrink-0">
                          {stagedStaff.length > 0
                            ? `${stagedStaff.length} team member(s) staged`
                            : 'Search by @username'}
                        </span>
                      </div>
                      <StaffDelegationManager
                        listingId={existingListingId}
                        listingTitle={cleanPreviewTitle}
                        listingVertical={vertical}
                        stagedStaff={stagedStaff}
                        onChangeStagedStaff={(nextStaged) => {
                          setStagedStaff(nextStaged);
                          markDirty();
                        }}
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* STEP 4 (FINAL STEP): MEDIA, NAMED MULTI-360° VIEWS, OPERATING HOURS & VISITOR PREVIEW */}
          {activeStep === 'media_hours' && (
            <div className="space-y-4">
              {/* v31a: Compact Owner Plan Strip */}
              <div
                data-testid="owner-plan-entitlement-strip-step3"
                className="rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/8 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider">
                    <Sparkles className="w-3 h-3" />
                    {ownerPlanTierLabel}
                  </span>
                  <span className="text-[11px] text-[var(--ps-text-muted)]">
                    Gallery Quota:{' '}
                    <strong className="text-[var(--ps-text)]">
                      {mediaDraft.gallery.length} / {maxMediaQuota} photos (4:3 WebP)
                    </strong>{' '}
                    · 360° Quota:{' '}
                    <strong className="text-[var(--ps-text)]">
                      {(mediaDraft.panoramas360 || []).length} / {max360Quota} views (2:1 WebP)
                    </strong>
                  </span>
                </div>
                {ownerPlanTierLabel !== 'Admin Override' && (
                  <Link
                    href="/pricing"
                    className="text-[11px] font-bold text-[var(--ps-accent)] hover:underline"
                  >
                    Upgrade Plan →
                  </Link>
                )}
              </div>

              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-4 space-y-3">
                <DaywiseHoursEditor
                  value={daywiseHours}
                  fallbackText={openingHours}
                  onChange={(nextHours, summaryText) => {
                    setDaywiseHours(nextHours);
                    setOpeningHours(summaryText);
                    markDirty();
                  }}
                />
              </div>

              <ListingMediaEditor
                draft={mediaDraft}
                onChange={(nextDraft) => {
                  setMediaDraft(nextDraft);
                  markDirty();
                }}
                maxMediaLimit={maxMediaQuota}
                max360Limit={max360Quota}
                planName={ownerPlanTierLabel}
                showPanoramaSection={true}
                listingTitle={cleanPreviewTitle}
              />

              <YouTubeUrlInputSection
                mode="multi"
                urls={youtubeUrls}
                onChange={(nextUrls) => {
                  setYoutubeUrls(nextUrls);
                  markDirty();
                }}
                maxVideos={maxYoutubeVideosQuota}
                entitled={effectiveYoutubeEntitled}
                entitlementLoading={ownerCaps.isLoading}
                disabled={isSubmitting}
              />

              {/* Live Visitor Preview: Real Explore Card via MapCardRegistry */}
              <div
                data-testid="step4-visitor-preview-card"
                className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
                    Visitor Preview
                  </h4>
                  <span className="text-[11px] font-mono text-[var(--ps-text-muted)]">
                    {coordinates.lat.toFixed(4)}, {coordinates.lng.toFixed(4)}
                  </span>
                </div>

                <div className="pointer-events-none select-none">
                  <MapCardRegistry
                    item={livePreviewListing}
                    printProfile={previewPrintProfile}
                    isSaved={false}
                    isHovered={false}
                    isSelected={false}
                    isInlineHighlighted={false}
                    isMobileLandscape={false}
                    areaUnit="sqft"
                    onMouseEnter={() => {}}
                    onMouseLeave={() => {}}
                    onSelect={() => {}}
                    onCenterOnMap={() => {}}
                    onToggleSave={() => {}}
                    onExpandDetails={() => {}}
                    onOpenSummary={() => {}}
                    onZoomToItem={() => {}}
                    onGetDirections={() => {}}
                    onStartPickNDrop={() => {}}
                    onBook={() => {}}
                    onClearSelection={() => {}}
                    onDismiss={() => {}}
                  />
                </div>

                <p
                  data-testid="step4-visitor-preview-caption"
                  className="text-[11px] text-[var(--ps-text-muted)]"
                >
                  Exact card visitors see on Explore.
                  {isNewBookingListing
                    ? ' Online Bookings activates once you add ≥1 unit in Bookings & Fleet.'
                    : ''}
                </p>
              </div>

            </div>
          )}
        </div>

        {/* SHRINK-0 STICKY MODAL FOOTER (Single clean horizontal row on all steps) */}
        <footer className="shrink-0 px-3 sm:px-5 py-3 border-t border-[var(--ps-border)] bg-[var(--ps-bg)] flex flex-nowrap items-center justify-between gap-2 overflow-x-auto">
          <div className="flex flex-nowrap items-center gap-2 shrink-0">
            {stepIdx > 0 && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setActiveStep(STEP_ITEMS[stepIdx - 1].id)}
                data-testid="listing-editor-back-btn"
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-semibold text-[var(--ps-text)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" /> Back
              </button>
            )}
            {stepIdx < STEP_ITEMS.length - 1 && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  markDirty();
                  showToast({
                    type: 'info',
                    message: 'Draft saved in session memory.',
                  });
                }}
                data-testid="listing-editor-save-draft-btn"
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[var(--ps-border)] bg-transparent text-xs font-medium text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5 shrink-0" /> Save Draft
              </button>
            )}
          </div>

          <div className="flex flex-nowrap items-center justify-end gap-2 shrink-0">
            {stepIdx < STEP_ITEMS.length - 1 ? (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  const stepErr = validateStep(activeStep);
                  if (stepErr) {
                    setErrorBanner(stepErr);
                    return;
                  }
                  setErrorBanner(null);
                  setActiveStep(STEP_ITEMS[stepIdx + 1].id);
                }}
                data-testid="listing-editor-next-btn"
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
              >
                Save &amp; Next <ArrowRight className="w-3.5 h-3.5 shrink-0" />
              </button>
            ) : mode === 'create' ? (
              isAtStorefrontCreateCap ? (
                <>
                  <Link
                    href="/pricing"
                    data-testid="listing-editor-cap-upgrade-link"
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-200 text-xs font-bold whitespace-nowrap shrink-0"
                  >
                    <span>Upgrade Plan →</span>
                  </Link>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => requestConfirmSubmit('draft')}
                    data-testid="listing-editor-save-draft-submit-btn"
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 shadow-xs"
                  >
                    <Save className="w-3.5 h-3.5 shrink-0" />
                    <span>Save as Draft</span>
                  </button>
                </>
              ) : (
                <>
                  {isPrivilegedOfficialRole && (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => requestConfirmSubmit('published')}
                      data-testid="listing-editor-publish-live-btn"
                      className="min-h-[44px] inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">
                        Publish Live (Admin)
                      </span>
                      <span className="sm:hidden">Publish Live</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => requestConfirmSubmit('pending_verification')}
                    data-testid="listing-editor-submit-verification-btn"
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 shadow-xs"
                  >
                    <Send className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">
                      Submit for Verification
                    </span>
                    <span className="sm:hidden">Submit</span>
                  </button>
                </>
              )
            ) : (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() =>
                  requestConfirmSubmit(
                    isPrivilegedOfficialRole
                      ? 'published'
                      : initialListing?.status === 'published'
                        ? 'published'
                        : 'pending_verification'
                  )
                }
                data-testid="listing-editor-save-update-btn"
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-bold cursor-pointer disabled:opacity-50 shadow-xs"
              >
                <Save className="w-3.5 h-3.5" /> Save &amp; Update Listing
              </button>
            )}
          </div>
        </footer>
      </div>

      {/* Explicit Submission / Update Confirmation Gate (z-[95]) */}
      <ConfirmDialog
        isOpen={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        description={confirmAction?.description}
        confirmLabel={confirmAction?.confirmLabel || 'Confirm'}
        loading={isSubmitting}
        onConfirm={() => void executeSaveConfirmed()}
        onCancel={() => {
          if (!isSubmitting) setConfirmAction(null);
        }}
      />

      {/* Unsaved Leave / Close Confirmation Guard (z-[95]) */}
      <ConfirmDialog
        isOpen={showLeaveConfirm}
        title="Leave Listing Form?"
        description="Your changes are only saved temporarily and have not been submitted yet. Would you like to continue editing or discard this draft?"
        confirmLabel="Discard & Leave"
        cancelLabel="Continue Editing"
        variant="danger"
        onConfirm={handleConfirmDiscardAndLeave}
        onCancel={() => setShowLeaveConfirm(false)}
      />

      {pendingPayPerCheckout ? (
        <PayPerCheckoutModal
          open={Boolean(pendingPayPerCheckout)}
          onClose={() => {
            const snap = pendingPayPerCheckout;
            setPendingPayPerCheckout(null);
            if (snap) {
              void onSaved?.(snap.listingId, snap.savedStatus);
            }
            onClose();
          }}
          moduleKey={pendingPayPerCheckout.moduleKey}
          targetTable="listings"
          targetId={pendingPayPerCheckout.listingId}
          targetTitle={pendingPayPerCheckout.listingTitle}
          initialDurationDays={rePayPerSelectedDays}
          initialPropertyPriceInr={pendingPayPerCheckout.priceInr}
          initialAreaValue={pendingPayPerCheckout.areaSqft}
          initialAreaUnit="sqft"
          onSuccess={() => {
            const snap = pendingPayPerCheckout;
            setPendingPayPerCheckout(null);
            if (snap) {
              void onSaved?.(snap.listingId, snap.savedStatus);
            }
            onClose();
          }}
        />
      ) : null}

      <SuggestLocalityModal
        open={suggestLocalityOpen}
        onClose={() => setSuggestLocalityOpen(false)}
        defaultHubId={hubId || null}
      />

      <ConsoleLivePreviewModal
        target={
          isLivePreviewOpen
            ? {
                kind: 'listing',
                listing: livePreviewListing,
                printProfile: previewPrintProfile,
                isNewBookingListing,
                isDraft: true,
                subtitle: `${livePreviewListing.title} · ${activeVerticalMeta.label}`,
              }
            : null
        }
        onClose={() => setIsLivePreviewOpen(false)}
      />
    </div>,
    document.body
  );
}
