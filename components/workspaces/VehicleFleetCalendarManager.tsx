'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  CalendarOff,
  Car,
  CheckCircle2,
  Clock,
  Compass,
  Edit3,
  Eye,
  ImagePlus,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  PauseCircle,
  Phone,
  PlayCircle,
  Plus,
  QrCode,
  RefreshCw,
  Route,
  ShieldCheck,
  Trash2,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { VehicleSeatMatrix } from '@/components/vehicles/VehicleSeatMatrix';
import { LiveTripBroadcastButton } from '@/components/workspaces/shared/LiveTripBroadcastButton';
import {
  buildSeatPreset,
  countSeats,
  parseSeatLayout,
  suggestSeatPreset,
  type SeatLayout,
} from '@/lib/vehicles/seat-matrix';
import {
  isIntercityCategory,
  isVehiclePaymentPolicy,
  isVehicleServiceCategory,
  matchPndTierForVehicle,
  VEHICLE_PAYMENT_POLICY_OPTIONS,
  VEHICLE_SERVICE_CATEGORY_OPTIONS,
  type VehiclePaymentPolicy,
  type VehicleServiceCategory,
} from '@/lib/vehicles/vehicle-options';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { FormModal } from '@/components/ui/FormModal';
import {
  ActionMenuDropdown,
  type ActionMenuItem,
} from '@/components/ui/ActionMenuDropdown';
import { OwnerBusRoutesManager } from '@/components/workspaces/bookings/OwnerBusRoutesManager';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import {
  QuickImageUploadField,
  discardUploadedTempPaths,
  uploadQuickImageFile,
} from '@/components/workspaces/shared/QuickImageUploadField';
import {
  useStagedMedia,
  uploadFileViaMediaApi,
} from '@/hooks/useStagedMedia';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { PhoneInputWithCountry } from '@/components/ui/PhoneInputWithCountry';
import { useHub } from '@/components/providers/AppConfigProvider';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import type {
  VehicleAvailabilityBlockRecord,
  VehicleBookingMode,
  VehicleBookingRecord,
  VehicleFixedRoute,
  VehicleListingRecord,
  VehiclePricingModel,
} from '@/lib/payments/types';
import type { VehicleTypeItem } from '@/lib/pick-n-drop/types';
import { useAuth } from '@/lib/store';
import { getVehicleSlotLimit } from '@/lib/subscriptions/feature-catalog';
import { useEffectiveEntitlements } from '@/lib/subscriptions/useEffectiveEntitlements';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import {
  bindEntityMedia,
  mediaStoragePathFromPublicUrl,
} from '@/lib/supabase/storage';
import { guardWrite } from '@/lib/supabase/write-guard';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { DeskScannerButton } from '@/components/scanner/DeskScannerButton';
import { StandCounterPicker } from '@/components/vehicles/StandCounterPicker';
import { PaidOfflineButton } from '@/components/payments/PaidOfflineButton';

export interface VehicleFleetCalendarManagerProps {
  /** 'listing' | 'calendar' locks to one view (for DriverWorkspace tabs); 'both' renders internal tabs (for OwnerWorkspace) */
  viewMode?: 'listing' | 'calendar' | 'both';
  driverRecordId?: string | null;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

interface HydratedBookingRow extends VehicleBookingRecord {
  vehicle_title: string;
  customer_name: string;
  customer_phone: string;
}

const LAMKA_STAND_PRESETS = [
  { label: 'Tuibong Bus Stand', lat: 24.3422, lng: 93.7048 },
  { label: 'Central Lamka / Police Station', lat: 24.3335, lng: 93.6978 },
  { label: 'New Lamka Traffic Point', lat: 24.3248, lng: 93.6921 },
  { label: 'Rengkai Road Stand', lat: 24.3374, lng: 93.7115 },
  { label: 'Zenhang Lamka Stand', lat: 24.3212, lng: 93.6869 },
] as const;

const BOOKING_MODE_OPTIONS: CustomSelectOption[] = [
  {
    value: 'full_vehicle',
    label: 'Full Vehicle Charter Only',
    description: 'Customers reserve the entire vehicle exclusively',
  },
  {
    value: 'per_seat',
    label: 'Per-Seat Shared Service Only',
    description: 'Customers book individual seats on scheduled trips',
  },
  {
    value: 'both',
    label: 'Both Full Vehicle & Per-Seat',
    description: 'Allow either full charter or individual seat reservations',
  },
];

const PRICING_MODEL_OPTIONS: CustomSelectOption[] = [
  {
    value: 'daily',
    label: 'Daily Charter',
    description: 'Ideal for outstation, hills, and full-day bookings',
  },
  {
    value: 'hourly',
    label: 'Hourly Local Hire',
    description: 'Local town trips and short hourly charters',
  },
  {
    value: 'fixed_route',
    label: 'Fixed Route (e.g. Lamka ↔ Imphal)',
    description: 'Predefined origin-destination fares per seat or charter',
  },
  {
    value: 'per_km',
    label: 'Per-Kilometre Rate',
    description: 'Distance-based charter rate per km',
  },
];

const BLOCK_REASON_OPTIONS: CustomSelectOption[] = [
  {
    value: 'offline_booking',
    label: 'Offline Booking',
    description: 'Booked via phone, WhatsApp, or walk-in at the stand',
  },
  {
    value: 'maintenance',
    label: 'Maintenance',
    description: 'Vehicle servicing, tyre check, or repairs',
  },
  {
    value: 'personal',
    label: 'Personal',
    description: 'Driver rest day or personal use',
  },
];

const FEATURE_SUGGESTIONS = [
  'AC',
  '4WD',
  'Luggage Carrier',
  'Doorstep Pickup',
  'Roof Carrier',
  'Hill Driver',
  'Pushback Seats',
  'Music System',
  'USB Charging',
  'First Aid Kit',
];

function formatDateTimeInputDefault(offsetHours: number): string {
  const dt = new Date(Date.now() + offsetHours * 3600000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(
    dt.getHours()
  )}:00`;
}

export function VehicleFleetCalendarManager({
  viewMode = 'both',
  driverRecordId = null,
  onNotice,
}: VehicleFleetCalendarManagerProps) {
  const { user: authUser } = useAuth();
  const { hubs, activeHub } = useHub();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();
  const { entitlements } = useEffectiveEntitlements(authUser?.id, null);
  const maxVehicleListingsLimit = useMemo(() => {
    const entAny = (entitlements ?? null) as {
      max_vehicle_listings?: number | null;
      limits?: {
        max_vehicle_listings?: number | null;
        max_bookable_resources?: number | null;
      } | null;
    } | null;
    const limitVal = entAny?.limits?.max_vehicle_listings;
    if (limitVal !== undefined) {
      if (limitVal === null) return -1;
      if (typeof limitVal === 'number') return limitVal < 0 ? -1 : limitVal;
    }
    const topLevelVal = entAny?.max_vehicle_listings;
    if (topLevelVal !== undefined) {
      if (topLevelVal === null) return -1;
      if (typeof topLevelVal === 'number') {
        return topLevelVal < 0 ? -1 : topLevelVal;
      }
    }
    return getVehicleSlotLimit(entitlements);
  }, [entitlements]);
  const canUseSeatBuilder = Boolean(
    entitlements?.is_super_admin_bypass ||
      (entitlements as { can_use_seat_builder?: boolean | null } | null)
        ?.can_use_seat_builder ||
      (entitlements?.features as Record<string, unknown> | undefined)
        ?.seat_builder
  );
  const [innerTab, setInnerTab] = useState<'listing' | 'routes' | 'calendar'>('listing');
  const activeView = viewMode === 'both' ? innerTab : viewMode;

  // Live Vehicle Taxonomy (public.categories where entity_type = 'vehicle')
  const [vehicleCategories, setVehicleCategories] = useState<
    Array<{
      id: string;
      display_name: string;
      slug: string;
      parent_id: string | null;
      depth: number;
      is_system_root: boolean;
    }>
  >([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<string>('');
  const [suggestCategoryName, setSuggestCategoryName] = useState('');
  const [showSuggestCategory, setShowSuggestCategory] = useState(false);
  const [isSuggestingCategory, setIsSuggestingCategory] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeItem[]>([]);
  const [myListings, setMyListings] = useState<VehicleListingRecord[]>([]);
  const [selectedListingId, setSelectedListingId] = useState<string>('new');
  const [isVehicleModalOpen, setIsVehicleModalOpen] = useState(false);
  const [vehicleFormSnapshot, setVehicleFormSnapshot] = useState('');
  const [showQuotaUpgradeHint, setShowQuotaUpgradeHint] = useState(false);
  const [bookings, setBookings] = useState<HydratedBookingRow[]>([]);
  const [blocks, setBlocks] = useState<VehicleAvailabilityBlockRecord[]>([]);

  // Owner -> Pick N Drop Driver cross-link state (used strictly in viewMode === 'both')
  const [pndDriverState, setPndDriverState] = useState<{
    checked: boolean;
    hasDriverHat: boolean;
    pendingAppCode: string | null;
    pendingAppStatus: string | null;
  }>({
    checked: false,
    hasDriverHat: false,
    pendingAppCode: null,
    pendingAppStatus: null,
  });
  const [pndBannerDismissed, setPndBannerDismissed] = useState(false);

  // Listing Form Draft
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [vehicleTypeId, setVehicleTypeId] = useState('');
  const [standLocality, setStandLocality] = useState('Tuibong Bus Stand');
  const [lat, setLat] = useState('24.3422');
  const [lng, setLng] = useState('93.7048');
  const [bookingMode, setBookingMode] =
    useState<VehicleBookingMode>('full_vehicle');
  const [totalSeats, setTotalSeats] = useState('7');
  const [availableSeats, setAvailableSeats] = useState('7');
  const [vehicleRegNo, setVehicleRegNo] = useState('');
  const [operatorPhone, setOperatorPhone] = useState('');
  const [operatorWhatsapp, setOperatorWhatsapp] = useState('');
  const [originHubName, setOriginHubName] = useState('Lamka (Churachandpur)');
  const [destHubNames, setDestHubNames] = useState<string[]>(['Imphal']);
  const [pricingModel, setPricingModel] =
    useState<VehiclePricingModel>('daily');
  const [rateHourly, setRateHourly] = useState('');
  const [rateDaily, setRateDaily] = useState('3500');
  const [ratePerKm, setRatePerKm] = useState('22');
  const [advancePercent, setAdvancePercent] = useState('25');
  const [withDriver, setWithDriver] = useState(true);
  const [isActiveListing, setIsActiveListing] = useState(true);
  const [features, setFeatures] = useState<string[]>(['AC', 'Hill Driver']);
  const [customFeature, setCustomFeature] = useState('');
  const [fixedRoutes, setFixedRoutes] = useState<VehicleFixedRoute[]>([]);
  const [routeOrigin, setRouteOrigin] = useState('Lamka');
  const [routeDest, setRouteDest] = useState('Imphal');
  const [routeDepartureTime, setRouteDepartureTime] = useState('06:30 AM');
  const [routeFare, setRouteFare] = useState('350');
  const [routeFullFare, setRouteFullFare] = useState('3200');
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [panoramaUrl, setPanoramaUrl] = useState('');
  // v40-U1: storefront parity fields
  const [extraPanoramaUrls, setExtraPanoramaUrls] = useState<string[]>([]);
  const [vehicleCategory, setVehicleCategory] =
    useState<VehicleServiceCategory>('local_charter');
  const [paymentPolicy, setPaymentPolicy] =
    useState<VehiclePaymentPolicy>('percentage_escrow');
  const [fixedTokenInr, setFixedTokenInr] = useState('200');
  const [seatLayout, setSeatLayout] = useState<SeatLayout | null>(null);
  const [allowPndEnlistment, setAllowPndEnlistment] = useState(false);
  const [linkedListingId, setLinkedListingId] = useState('');
  const [ownerStorefronts, setOwnerStorefronts] = useState<
    Array<{ id: string; title: string }>
  >([]);

  // Calendar / Block Busy Dates Draft
  const [blockListingId, setBlockListingId] = useState('');
  const [blockStart, setBlockStart] = useState(() =>
    formatDateTimeInputDefault(2)
  );
  const [blockEnd, setBlockEnd] = useState(() =>
    formatDateTimeInputDefault(10)
  );
  const [blockReason, setBlockReason] = useState<
    'offline_booking' | 'maintenance' | 'personal'
  >('offline_booking');
  const [blockNotes, setBlockNotes] = useState('');

  // OTP Verification State per booking
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [stagedCoverFile, setStagedCoverFile] = useState<File | null>(null);
  const stagedGallery = useStagedMedia({ preset: 'gallery', maxFiles: 8 });
  const stagedPanorama = useStagedMedia({ preset: 'panorama', maxFiles: 2 });
  const isUploadingMedia = stagedGallery.isUploading || stagedPanorama.isUploading;
  const setBanner = useToastNotice();

  const clearStagedGallery = stagedGallery.clearAll;
  const clearStagedPanorama = stagedPanorama.clearAll;

  const populateFormFromListing = useCallback((row: VehicleListingRecord | null) => {
    setStagedCoverFile(null);
    clearStagedGallery();
    clearStagedPanorama();
    if (!row) {
      setTitle('');
      setDescription('');
      setStandLocality('Tuibong Bus Stand');
      setLat('24.3422');
      setLng('93.7048');
      setBookingMode('full_vehicle');
      setTotalSeats('7');
      setAvailableSeats('7');
      setVehicleRegNo('');
      setOperatorPhone('');
      setOperatorWhatsapp('');
      setPricingModel('daily');
      setRateHourly('');
      setRateDaily('3500');
      setRatePerKm('22');
      setAdvancePercent('25');
      setWithDriver(true);
      setIsActiveListing(true);
      setFeatures(['AC', 'Hill Driver']);
      setFixedRoutes([]);
      setThumbnailUrl('');
      setImageUrls([]);
      setPanoramaUrl('');
      setExtraPanoramaUrls([]);
      setVehicleCategory('local_charter');
      setPaymentPolicy('percentage_escrow');
      setFixedTokenInr('200');
      setSeatLayout(null);
      setAllowPndEnlistment(false);
      setLinkedListingId('');
      setSelectedCategoryId('');
      setSelectedSubcategoryId('');
      return;
    }
    const rowAny = row as VehicleListingRecord & {
      vehicle_reg_no?: string | null;
      available_seats?: number | null;
      operator_phone?: string | null;
      operator_whatsapp?: string | null;
    };
    setTitle(row.title || '');
    setDescription(row.description || '');
    setVehicleTypeId(row.vehicle_type_id || '');
    setStandLocality(row.stand_locality || 'Central Lamka');
    setLat(String(row.lat || 24.3335));
    setLng(String(row.lng || 93.6978));
    setBookingMode(row.booking_mode || 'full_vehicle');
    setTotalSeats(String(row.total_seats || 4));
    setAvailableSeats(
      String(rowAny.available_seats ?? row.total_seats ?? 4)
    );
    setVehicleRegNo(rowAny.vehicle_reg_no || '');
    setOperatorPhone(rowAny.operator_phone || '');
    setOperatorWhatsapp(rowAny.operator_whatsapp || '');
    setPricingModel(row.pricing_model || 'daily');
    setRateHourly(row.rate_hourly_inr != null ? String(row.rate_hourly_inr) : '');
    setRateDaily(row.rate_daily_inr != null ? String(row.rate_daily_inr) : '');
    setRatePerKm(row.rate_per_km_inr != null ? String(row.rate_per_km_inr) : '');
    setAdvancePercent(String(row.advance_percent ?? 25));
    setWithDriver(row.with_driver !== false);
    setIsActiveListing(row.is_active !== false);
    setFeatures(Array.isArray(row.features) ? row.features : []);
    setFixedRoutes(Array.isArray(row.fixed_routes) ? row.fixed_routes : []);
    setThumbnailUrl(row.thumbnail_url || '');
    setImageUrls(Array.isArray(row.image_urls) ? row.image_urls : []);
    setPanoramaUrl(row.panorama_url || '');
    {
      const tours = Array.isArray(row.panorama_360_urls)
        ? row.panorama_360_urls.filter(
            (u): u is string => typeof u === 'string' && u.trim().length > 0
          )
        : [];
      setExtraPanoramaUrls(tours.filter((u) => u !== row.panorama_url));
    }
    setVehicleCategory(
      isVehicleServiceCategory(row.vehicle_category)
        ? row.vehicle_category
        : 'local_charter'
    );
    setPaymentPolicy(
      isVehiclePaymentPolicy(row.payment_policy)
        ? row.payment_policy
        : 'percentage_escrow'
    );
    setFixedTokenInr(
      row.fixed_token_inr != null ? String(row.fixed_token_inr) : '200'
    );
    setSeatLayout(parseSeatLayout(row.seat_layout_json));
    setAllowPndEnlistment(row.allow_pnd_enlistment === true);
    setLinkedListingId(row.linked_listing_id || '');
    setSelectedCategoryId(
      String((row as { category_id?: string | null }).category_id || '')
    );
    setSelectedSubcategoryId(
      String((row as { subcategory_id?: string | null }).subcategory_id || '')
    );
    const matchedOriginHub = row.origin_hub_id
      ? hubs.find((h) => h.id === row.origin_hub_id)
      : null;
    if (matchedOriginHub) {
      setOriginHubName(matchedOriginHub.name);
    }
    if (Array.isArray(row.destination_hub_ids) && row.destination_hub_ids.length > 0) {
      const names = row.destination_hub_ids
        .map((id) => hubs.find((h) => h.id === id)?.name)
        .filter((n): n is string => Boolean(n));
      if (names.length > 0) {
        setDestHubNames(names);
      }
    }
  }, [hubs, clearStagedGallery, clearStagedPanorama]);

  const authUserId = authUser?.id || '';

  useEffect(() => {
    if (viewMode !== 'both' || !authUserId || typeof window === 'undefined') {
      return;
    }
    try {
      const dismissed =
        window.localStorage.getItem(
          `dd_owner_pnd_crosslink_dismissed_${authUserId}`
        ) === '1';
      setPndBannerDismissed(dismissed);
    } catch {
      // ignore storage access errors
    }
  }, [authUserId, viewMode]);

  const handleDismissPndBanner = () => {
    setPndBannerDismissed(true);
    if (authUserId && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          `dd_owner_pnd_crosslink_dismissed_${authUserId}`,
          '1'
        );
      } catch {
        // ignore storage access errors
      }
    }
  };

  const loadFleetData = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const uid = session?.user?.id || authUserId;
      if (!uid) {
        setIsLoading(false);
        return;
      }

      const [
        vtRes,
        ownListingsRes,
        driverListingsRes,
        driverHatRes,
        driverAppRes,
      ] = await Promise.all([
        supabase
          .from('vehicle_types')
          .select('*')
          .eq('is_active', true)
          .order('base_fare_inr', { ascending: true }),
        supabase
          .from('vehicle_listings')
          .select('*')
          .eq('owner_id', uid)
          .order('updated_at', { ascending: false }),
        driverRecordId
          ? supabase
              .from('vehicle_listings')
              .select('*')
              .eq('driver_id', driverRecordId)
              .order('updated_at', { ascending: false })
          : Promise.resolve({ data: [] }),
        // v40-U1: always resolve the Driver hat so the per-vehicle PnD bridge works in every view
        supabase
          .from('drivers')
          .select('id, is_active, kyc_status, kyc_verified')
          .eq('profile_id', uid)
          .maybeSingle(),
        supabase
              .from('partner_applications')
              .select('id, application_code, status')
              .eq('applicant_id', uid)
              .eq('application_type', 'driver')
              .in('status', [
                'submitted',
                'under_review',
                'changes_requested',
                'approved',
              ])
              .order('created_at', { ascending: false })
              .limit(1),
      ]);

      {
        const driverRow = driverHatRes.data as {
          id?: string;
          is_active?: boolean;
        } | null;
        const latestDriverApp = Array.isArray(driverAppRes.data)
          ? ((driverAppRes.data[0] as {
              application_code?: string;
              status?: string;
            }) ?? null)
          : null;
        const hasDriverHat = Boolean(
          driverRow?.is_active || latestDriverApp?.status === 'approved'
        );
        const pendingApp =
          !hasDriverHat &&
          latestDriverApp &&
          latestDriverApp.status !== 'approved'
            ? latestDriverApp
            : null;
        setPndDriverState({
          checked: true,
          hasDriverHat,
          pendingAppCode: pendingApp?.application_code || null,
          pendingAppStatus: pendingApp?.status || null,
        });
      }

      const vtList = (vtRes.data || []) as VehicleTypeItem[];
      setVehicleTypes(vtList);

      // v40-U1: owner storefronts that can power the Storefront QR / Check-In Pass
      void Promise.resolve(
        supabase
          .from('listings')
          .select('id, title')
          .eq('owner_id', uid)
          .order('updated_at', { ascending: false })
          .limit(50)
      )
        .then(({ data }) => {
          if (Array.isArray(data)) {
            setOwnerStorefronts(
              (data as Array<{ id: string; title: string | null }>).map((l) => ({
                id: l.id,
                title: l.title || 'Untitled storefront',
              }))
            );
          }
        })
        .catch(() => undefined);

      // v40-V: load live Vehicle Taxonomy (entity_type = 'vehicle')
      void Promise.resolve(
        supabase
          .from('categories')
          .select('id, display_name, slug, parent_id, depth, is_system_root')
          .eq('entity_type', 'vehicle')
          .eq('is_active', true)
          .eq('review_status', 'official')
          .order('sort_order', { ascending: true })
          .order('display_name', { ascending: true })
      )
        .then(({ data }) => {
          if (Array.isArray(data)) {
            setVehicleCategories(
              data.map((c) => ({
                id: String(c.id),
                display_name: String(c.display_name || c.slug || 'Category'),
                slug: String(c.slug || ''),
                parent_id: c.parent_id ? String(c.parent_id) : null,
                depth: Number(c.depth ?? 2),
                is_system_root: Boolean(c.is_system_root),
              }))
            );
          }
        })
        .catch(() => undefined);

      const mergedMap = new Map<string, VehicleListingRecord>();
      for (const row of (ownListingsRes.data || []) as VehicleListingRecord[]) {
        mergedMap.set(row.id, row);
      }
      for (const row of (driverListingsRes.data || []) as VehicleListingRecord[]) {
        mergedMap.set(row.id, row);
      }
      const listingsArr = Array.from(mergedMap.values());
      setMyListings(listingsArr);

      if (listingsArr.length > 0) {
        const first = listingsArr[0];
        setSelectedListingId((prev) =>
          prev !== 'new' && mergedMap.has(prev) ? prev : first.id
        );
        setBlockListingId((prev) => (prev && mergedMap.has(prev) ? prev : first.id));
        const activeRec =
          selectedListingId !== 'new' && mergedMap.has(selectedListingId)
            ? mergedMap.get(selectedListingId)!
            : first;
        populateFormFromListing(activeRec);
      } else {
        setSelectedListingId('new');
        if (vtList[0]?.id) {
          setVehicleTypeId((prev) => prev || vtList[0].id);
        }
      }

      const listingIds = listingsArr.map((l) => l.id);
      if (listingIds.length === 0) {
        setBookings([]);
        setBlocks([]);
        return;
      }

      const [bookingsRes, blocksRes] = await Promise.all([
        supabase
          .from('vehicle_bookings')
          .select('*')
          .in('vehicle_listing_id', listingIds)
          .order('start_time', { ascending: true })
          .limit(100),
        supabase
          .from('vehicle_availability_blocks')
          .select('*')
          .in('vehicle_listing_id', listingIds)
          .order('start_time', { ascending: true })
          .limit(100),
      ]);

      const rawBookings = (bookingsRes.data || []) as VehicleBookingRecord[];
      const customerIds = Array.from(
        new Set(rawBookings.map((b) => b.customer_id).filter(Boolean))
      );
      const customerMap = new Map<
        string,
        { full_name?: string | null; name?: string | null; phone?: string | null }
      >();

      if (customerIds.length > 0) {
        // v21a-r2: `profiles` is row-scoped — booking contacts come from the
        // owner-authorized `get_vehicle_booking_contacts` RPC (name + phone only).
        const { data: contacts } = await supabase.rpc('get_vehicle_booking_contacts', {
          p_booking_ids: rawBookings.map((b) => b.id).filter(Boolean),
        });
        if (Array.isArray(contacts)) {
          for (const c of contacts as Array<Record<string, unknown>>) {
            const id = String(c.customer_id || '');
            if (id && !customerMap.has(id)) {
              customerMap.set(id, {
                full_name: c.customer_name ? String(c.customer_name) : null,
                name: null,
                phone: c.customer_phone ? String(c.customer_phone) : null,
              });
            }
          }
        }
      }

      const hydratedBookings: HydratedBookingRow[] = rawBookings.map((b) => {
        const cust = customerMap.get(b.customer_id);
        const veh = mergedMap.get(b.vehicle_listing_id);
        return {
          ...b,
          total_fare_inr: Number(b.total_fare_inr || 0),
          advance_amount_inr: Number(b.advance_amount_inr || 0),
          balance_due_inr: Number(b.balance_due_inr || 0),
          vehicle_title: veh?.title || 'Vehicle Listing',
          customer_name: cust?.full_name || cust?.name || 'Customer',
          customer_phone: cust?.phone || '',
        };
      });

      setBookings(hydratedBookings);
      setBlocks((blocksRes.data || []) as VehicleAvailabilityBlockRecord[]);
    } catch (err) {
      setBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to load vehicle listings and schedule.',
      });
    } finally {
      setIsLoading(false);
    }
  }, [authUserId, driverRecordId, populateFormFromListing, selectedListingId, setBanner]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadFleetData();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUserId, driverRecordId]);

  const vehicleTypeOptions = useMemo<CustomSelectOption[]>(
    () =>
      vehicleTypes.map((vt) => ({
        value: vt.id,
        label: vt.name,
        description:
          Number(vt.base_fare_inr) > 0 || Number(vt.per_km_rate_inr) > 0
            ? `Base ₹${vt.base_fare_inr} · ₹${vt.per_km_rate_inr}/km`
            : 'Fixed Route Fare',
      })),
    [vehicleTypes]
  );

  const isAtVehicleQuotaCap =
    maxVehicleListingsLimit >= 0 && myListings.length >= maxVehicleListingsLimit;

  const vehicleFormDraftKey = useMemo(
    () =>
      JSON.stringify({
        selectedListingId,
        title,
        description,
        vehicleTypeId,
        standLocality,
        lat,
        lng,
        bookingMode,
        totalSeats,
        availableSeats,
        vehicleRegNo,
        operatorPhone,
        operatorWhatsapp,
        originHubName,
        destHubNames,
        pricingModel,
        rateHourly,
        rateDaily,
        ratePerKm,
        advancePercent,
        withDriver,
        isActiveListing,
        features,
        fixedRoutes,
        thumbnailUrl,
        imageUrls,
        panoramaUrl,
        extraPanoramaUrls,
        vehicleCategory,
        paymentPolicy,
        fixedTokenInr,
        seatLayout,
        allowPndEnlistment,
        linkedListingId,
        selectedCategoryId,
        selectedSubcategoryId,
        stagedCoverName: stagedCoverFile?.name || '',
        stagedGalleryCount: stagedGallery.items.length,
        stagedPanoramaCount: stagedPanorama.items.length,
      }),
    [
      selectedListingId,
      title,
      description,
      vehicleTypeId,
      standLocality,
      lat,
      lng,
      bookingMode,
      totalSeats,
      availableSeats,
      vehicleRegNo,
      operatorPhone,
      operatorWhatsapp,
      originHubName,
      destHubNames,
      pricingModel,
      rateHourly,
      rateDaily,
      ratePerKm,
      advancePercent,
      withDriver,
      isActiveListing,
      features,
      fixedRoutes,
      thumbnailUrl,
      imageUrls,
      panoramaUrl,
      extraPanoramaUrls,
      vehicleCategory,
      paymentPolicy,
      fixedTokenInr,
      seatLayout,
      allowPndEnlistment,
      linkedListingId,
      selectedCategoryId,
      selectedSubcategoryId,
      stagedCoverFile,
      stagedGallery.items.length,
      stagedPanorama.items.length,
    ]
  );

  useEffect(() => {
    if (!isVehicleModalOpen) {
      if (vehicleFormSnapshot !== '') setVehicleFormSnapshot('');
      return;
    }
    if (vehicleFormSnapshot === '') {
      setVehicleFormSnapshot(vehicleFormDraftKey);
    }
  }, [isVehicleModalOpen, vehicleFormSnapshot, vehicleFormDraftKey]);

  const isVehicleFormDirty =
    isVehicleModalOpen &&
    vehicleFormSnapshot !== '' &&
    vehicleFormDraftKey !== vehicleFormSnapshot;

  const vehicleValidationErrors = useMemo(() => {
    const errs: string[] = [];
    if (title.trim().length < 3) {
      errs.push('Listing title must be at least 3 characters.');
    }
    if (!standLocality.trim()) {
      errs.push('Stand locality is required.');
    }
    if (!(vehicleTypeId || vehicleTypes[0]?.id)) {
      errs.push('Select a vehicle category.');
    }
    return errs;
  }, [title, standLocality, vehicleTypeId, vehicleTypes]);

  const openCreateVehicleModal = () => {
    setBanner(null);
    if (isAtVehicleQuotaCap) {
      setShowQuotaUpgradeHint(true);
      setBanner({
        type: 'info',
        text: `Vehicle quota reached (${myListings.length} / ${maxVehicleListingsLimit}). Add Extra Vehicles or upgrade your plan to list more.`,
      });
      return;
    }
    setShowQuotaUpgradeHint(false);
    setSelectedListingId('new');
    populateFormFromListing(null);
    if (vehicleTypes[0]?.id) setVehicleTypeId(vehicleTypes[0].id);
    setVehicleFormSnapshot('');
    setIsVehicleModalOpen(true);
  };

  const openEditVehicleModal = (row: VehicleListingRecord) => {
    setBanner(null);
    setShowQuotaUpgradeHint(false);
    setSelectedListingId(row.id);
    populateFormFromListing(row);
    setVehicleFormSnapshot('');
    setIsVehicleModalOpen(true);
  };

  const closeVehicleModal = () => {
    setIsVehicleModalOpen(false);
    setVehicleFormSnapshot('');
  };

  const blockVehicleOptions = useMemo<CustomSelectOption[]>(
    () =>
      myListings.map((item) => ({
        value: item.id,
        label: item.title,
        description: item.stand_locality,
      })),
    [myListings]
  );

  const handleToggleVehicleActive = async (row: VehicleListingRecord) => {
    const nextActive = row.is_active === false;
    setBusyKey(`toggle-${row.id}`);
    setBanner(null);
    try {
      const { error } = await guardWrite(
        supabase
          .from('vehicle_listings')
          .update({ is_active: nextActive })
          .eq('id', row.id)
          .select('id'),
        'Vehicle listings'
      );
      if (error) throw new Error(error.message);
      setMyListings((prev) =>
        prev.map((v) => (v.id === row.id ? { ...v, is_active: nextActive } : v))
      );
      const msg = nextActive
        ? `Activated "${row.title}". It is now visible on Explore.`
        : `Paused "${row.title}". Hidden from new bookings.`;
      setBanner({ type: 'success', text: msg });
      onNotice?.({ type: 'success', text: msg });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update vehicle status.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteVehicle = async (row: VehicleListingRecord) => {
    const ok = await confirm({
      title: `Delete "${row.title}"?`,
      description:
        'Removes this vehicle listing permanently. Existing booking history remains preserved where linked.',
      confirmLabel: 'Delete Vehicle',
      variant: 'danger',
    });
    if (!ok) return;
    setBusyKey(`delete-${row.id}`);
    setBanner(null);
    try {
      const { error } = await guardWrite(
        supabase
          .from('vehicle_listings')
          .delete()
          .eq('id', row.id)
          .select('id'),
        'Vehicle listings'
      );
      if (error) throw new Error(error.message);
      setMyListings((prev) => {
        const next = prev.filter((v) => v.id !== row.id);
        if (selectedListingId === row.id) {
          setSelectedListingId(next[0]?.id || 'new');
        }
        return next;
      });
      const msg = `Deleted vehicle "${row.title}".`;
      setBanner({ type: 'success', text: msg });
      onNotice?.({ type: 'success', text: msg });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to delete vehicle listing.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleStageVehicleMedia = (
    files: FileList | null,
    target: 'gallery' | 'panorama'
  ) => {
    if (!files || files.length === 0) return;
    const validImages = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (validImages.length === 0) {
      setBanner({ type: 'error', text: 'Choose JPEG, PNG, or WebP images.' });
      return;
    }
    if (target === 'panorama') {
      const savedTours = (panoramaUrl.trim() ? 1 : 0) + extraPanoramaUrls.length;
      const slots = Math.max(0, 2 - savedTours - stagedPanorama.items.length);
      if (slots <= 0) {
        setBanner({
          type: 'info',
          text: 'Up to 2 interior 360° tours per vehicle. Remove one to add another.',
        });
        return;
      }
      stagedPanorama.stageFiles(validImages.slice(0, slots));
      return;
    }
    const remainingSlots = Math.max(0, 8 - imageUrls.length - stagedGallery.items.length);
    if (remainingSlots <= 0) {
      setBanner({ type: 'info', text: 'Maximum 8 vehicle photos reached.' });
      return;
    }
    stagedGallery.stageFiles(validImages.slice(0, remainingSlots));
  };

  const hubOptions = useMemo<CustomSelectOption[]>(() => {
    const base = hubs.map((h) => ({
      value: h.name,
      label: h.name,
      description: h.state || undefined,
    }));
    return base.length > 0
      ? base
      : [
          { value: 'Lamka (Churachandpur)', label: 'Lamka (Churachandpur)' },
          { value: 'Imphal', label: 'Imphal' },
          { value: 'Aizawl', label: 'Aizawl' },
          { value: 'Shillong', label: 'Shillong' },
          { value: 'Guwahati', label: 'Guwahati' },
        ];
  }, [hubs]);

  const handleAddFixedRoute = () => {
    const o = routeOrigin.trim() || originHubName.trim();
    const d = routeDest.trim() || destHubNames[0] || '';
    const fare = Number(routeFare);
    if (!o || !d || !Number.isFinite(fare) || fare <= 0) return;
    const fullFare = Number(routeFullFare);
    const depSlot = routeDepartureTime.trim();
    const destLabel = depSlot ? `${d} (${depSlot})` : d;
    setFixedRoutes((prev) => [
      ...prev,
      {
        origin: o,
        destination: destLabel,
        fare_inr: Math.round(fare),
        ...(Number.isFinite(fullFare) && fullFare > 0
          ? { full_vehicle_fare_inr: Math.round(fullFare) }
          : {}),
      },
    ]);
    setRouteOrigin('');
    setRouteDest('');
    setRouteFare('');
    setRouteFullFare('');
  };

  const handleSaveListing = async () => {
    if (!authUser?.id) {
      setBanner({ type: 'error', text: 'Please sign in first.' });
      return;
    }
    if (
      selectedListingId === 'new' &&
      maxVehicleListingsLimit >= 0 &&
      myListings.length >= maxVehicleListingsLimit
    ) {
      setShowQuotaUpgradeHint(true);
      setBanner({
        type: 'error',
        text: `Vehicle listing quota reached (${maxVehicleListingsLimit}). Upgrade your plan or contact admin.`,
      });
      return;
    }
    if (title.trim().length < 3) {
      setBanner({
        type: 'error',
        text: 'Enter a descriptive vehicle title (at least 3 characters).',
      });
      return;
    }
    const resolvedTypeId = vehicleTypeId || vehicleTypes[0]?.id;
    if (!resolvedTypeId) {
      setBanner({
        type: 'error',
        text: 'Vehicle types are not configured in the database yet.',
      });
      return;
    }

    setBusyKey('save-listing');
    setBanner(null);
    setAppStatus('saving', 'Saving vehicle listing…');

    const uploadedPaths: string[] = [];
    let accessToken: string | null = null;
    try {
      const parsedTotalSeats = Math.max(
        1,
        Math.min(60, Number(totalSeats) || 4)
      );
      const parsedAvailSeats = Math.max(
        0,
        Math.min(
          parsedTotalSeats,
          Number(availableSeats || parsedTotalSeats)
        )
      );
      const resolvedOriginHub =
        hubs.find(
          (h) =>
            h.name.toLowerCase() === originHubName.trim().toLowerCase() ||
            h.id === originHubName
        ) ||
        activeHub ||
        hubs[0] ||
        null;
      const resolvedDestHubIds = destHubNames
        .map(
          (name) =>
            hubs.find((h) => h.name.toLowerCase() === name.trim().toLowerCase())
              ?.id
        )
        .filter((id): id is string => Boolean(id));

      let resolvedThumbUrl = thumbnailUrl.trim();
      let resolvedImageUrls = [...imageUrls];
      let resolvedPanoramaUrl = panoramaUrl.trim();
      let resolvedExtraPanoramas = [...extraPanoramaUrls];

      if (stagedCoverFile || stagedGallery.hasItems || stagedPanorama.hasItems) {
        const { data: sessData } = await supabase.auth.getSession();
        accessToken = sessData.session?.access_token ?? null;
        const targetEntityId =
          selectedListingId !== 'new' ? selectedListingId : authUser.id;
        const targetHubId = resolvedOriginHub?.id || activeHub?.id || null;

        if (stagedCoverFile) {
          const uploadedCover = await uploadQuickImageFile(stagedCoverFile, {
            entityType: 'listing_gallery',
            entityId: targetEntityId,
            hubId: targetHubId,
            accessToken,
          });
          resolvedThumbUrl = uploadedCover.url;
          if (uploadedCover.storagePath) uploadedPaths.push(uploadedCover.storagePath);
          if (!resolvedImageUrls.includes(uploadedCover.url)) {
            resolvedImageUrls = [uploadedCover.url, ...resolvedImageUrls].slice(0, 8);
          }
        }

        if (stagedGallery.hasItems) {
          const galleryBatch = await stagedGallery.uploadAll((prepared) =>
            uploadFileViaMediaApi(prepared, {
              entityType: 'listing_gallery',
              entityId: targetEntityId,
              hubId: targetHubId,
              accessToken,
            })
          );
          uploadedPaths.push(...galleryBatch.storagePaths);
          resolvedImageUrls = [...resolvedImageUrls, ...galleryBatch.urls].slice(0, 8);
          if (!resolvedThumbUrl && resolvedImageUrls[0]) {
            resolvedThumbUrl = resolvedImageUrls[0];
          }
        }

        if (stagedPanorama.hasItems) {
          const panoBatch = await stagedPanorama.uploadAll((prepared) =>
            uploadFileViaMediaApi(prepared, {
              entityType: 'listing_panorama',
              entityId: targetEntityId,
              hubId: targetHubId,
              accessToken,
            })
          );
          uploadedPaths.push(...panoBatch.storagePaths);
          if (panoBatch.urls.length > 0) {
            resolvedExtraPanoramas = [
              ...resolvedExtraPanoramas,
              ...panoBatch.urls,
            ];
            if (!resolvedPanoramaUrl) {
              resolvedPanoramaUrl = resolvedExtraPanoramas.shift() || '';
            }
          }
        }
      }

      const basePayload = {
        owner_id: authUser.id,
        driver_id: driverRecordId || null,
        origin_hub_id: resolvedOriginHub?.id || activeHub?.id || null,
        destination_hub_ids: resolvedDestHubIds,
        vehicle_type_id: resolvedTypeId,
        title: title.trim(),
        description: description.trim() || null,
        stand_locality: standLocality.trim() || 'Central Lamka',
        lat: Number(lat) || 24.3335,
        lng: Number(lng) || 93.6978,
        booking_mode: bookingMode,
        total_seats: parsedTotalSeats,
        pricing_model: pricingModel,
        rate_hourly_inr: rateHourly ? Number(rateHourly) : null,
        rate_daily_inr: rateDaily ? Number(rateDaily) : null,
        rate_per_km_inr: ratePerKm ? Number(ratePerKm) : null,
        fixed_routes: fixedRoutes,
        advance_percent: Math.max(
          0,
          Math.min(100, Number(advancePercent) || 25)
        ),
        with_driver: withDriver,
        features,
        thumbnail_url: resolvedThumbUrl || resolvedImageUrls[0] || null,
        image_urls: resolvedImageUrls,
        panorama_url: resolvedPanoramaUrl || null,
        is_active: isActiveListing,
      };
      const parsedTokenInr = Number(fixedTokenInr);
      const extendedPayload = {
        ...basePayload,
        // v40-U1 storefront parity
        panorama_360_urls: Array.from(
          new Set(
            [resolvedPanoramaUrl, ...resolvedExtraPanoramas].filter(
              (u): u is string => Boolean(u && u.trim())
            )
          )
        ).slice(0, 2),
        vehicle_category: vehicleCategory,
        payment_policy: paymentPolicy,
        fixed_token_inr:
          paymentPolicy === 'fixed_token_plus_cash' &&
          Number.isFinite(parsedTokenInr) &&
          parsedTokenInr >= 0
            ? Math.round(parsedTokenInr)
            : null,
        seat_layout_json: seatLayout,
        allow_pnd_enlistment:
          allowPndEnlistment && vehicleCategory !== 'intercity_bus',
        linked_listing_id: linkedListingId || null,
        category_id: selectedCategoryId || null,
        subcategory_id: selectedSubcategoryId || null,
        vehicle_reg_no: vehicleRegNo.trim().toUpperCase() || null,
        available_seats: parsedAvailSeats,
        operator_phone: operatorPhone.trim() || null,
        operator_whatsapp: operatorWhatsapp.trim() || null,
      };

      const isMissingCol = (msg?: string) =>
        /column|schema cache|42703|PGRST204/i.test(String(msg || ''));

      // v38b (MEDIA-X2): bind every photo the saved vehicle still shows so the daily
      // purge-media cron keeps them (and removed photos are marked for deletion).
      const bindVehiclePhotos = (row: VehicleListingRecord) =>
        bindEntityMedia(
          [
            row.thumbnail_url,
            row.panorama_url,
            ...(Array.isArray(row.panorama_360_urls) ? row.panorama_360_urls : []),
            ...(Array.isArray(row.image_urls) ? row.image_urls : []),
          ]
            .map((u) => mediaStoragePathFromPublicUrl(u))
            .filter((p): p is string => Boolean(p)),
          'vehicle_photo',
          row.id
        );

      if (selectedListingId === 'new') {
        let { data, error } = await supabase
          .from('vehicle_listings')
          .insert(extendedPayload)
          .select('*')
          .single();
        if (error && isMissingCol(error.message)) {
          const retry = await supabase
            .from('vehicle_listings')
            .insert(basePayload)
            .select('*')
            .single();
          data = retry.data;
          error = retry.error;
        }
        if (error) throw new Error(error.message);
        const created = data as VehicleListingRecord;
        await bindVehiclePhotos(created);
        setMyListings((prev) => [created, ...prev]);
        setSelectedListingId(created.id);
        setBlockListingId(created.id);
        setThumbnailUrl(created.thumbnail_url || '');
        setImageUrls(Array.isArray(created.image_urls) ? created.image_urls : []);
        setPanoramaUrl(created.panorama_url || '');
        setExtraPanoramaUrls(
          (created.panorama_360_urls || []).filter(
            (u) => u && u !== created.panorama_url
          )
        );
        setStagedCoverFile(null);
        stagedGallery.clearAll();
        stagedPanorama.clearAll();
        const msg = `Published vehicle listing "${created.title}".`;
        setBanner({ type: 'success', text: msg });
        onNotice?.({ type: 'success', text: msg });
      } else {
        let { data, error } = await guardWrite(supabase
          .from('vehicle_listings')
          .update(extendedPayload)
          .eq('id', selectedListingId)
          .select('*')
          .single(), 'Vehicle listings');
        if (error && isMissingCol(error.message)) {
          const retry = await guardWrite(supabase
            .from('vehicle_listings')
            .update(basePayload)
            .eq('id', selectedListingId)
            .select('*')
            .single(), 'Vehicle listings');
          data = retry.data;
          error = retry.error;
        }
        if (error) throw new Error(error.message);
        const updated = data as VehicleListingRecord;
        await bindVehiclePhotos(updated);
        setMyListings((prev) =>
          prev.map((l) => (l.id === updated.id ? updated : l))
        );
        setThumbnailUrl(updated.thumbnail_url || '');
        setImageUrls(Array.isArray(updated.image_urls) ? updated.image_urls : []);
        setPanoramaUrl(updated.panorama_url || '');
        setExtraPanoramaUrls(
          (updated.panorama_360_urls || []).filter(
            (u) => u && u !== updated.panorama_url
          )
        );
        setStagedCoverFile(null);
        stagedGallery.clearAll();
        stagedPanorama.clearAll();
        const msg = `Saved changes to "${updated.title}".`;
        setBanner({ type: 'success', text: msg });
        onNotice?.({ type: 'success', text: msg });
      }
      setIsVehicleModalOpen(false);
      setVehicleFormSnapshot('');
      setAppStatus('success', 'Vehicle listing saved');
    } catch (err) {
      if (uploadedPaths.length > 0) {
        await discardUploadedTempPaths(uploadedPaths, accessToken);
      }
      await stagedGallery.rollback(undefined, accessToken);
      await stagedPanorama.rollback(undefined, accessToken);
      const msg =
        err instanceof Error ? err.message : 'Failed to save vehicle listing.';
      setBanner({ type: 'error', text: msg });
      setAppStatus('error', 'Save failed');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetVehicleId = blockListingId || myListings[0]?.id;
    if (!targetVehicleId || !authUser?.id) {
      setBanner({
        type: 'error',
        text: 'Create a vehicle listing first before blocking dates.',
      });
      return;
    }
    const startDate = new Date(blockStart);
    const endDate = new Date(blockEnd);
    if (
      Number.isNaN(startDate.getTime()) ||
      Number.isNaN(endDate.getTime()) ||
      endDate <= startDate
    ) {
      setBanner({
        type: 'error',
        text: 'End date/time must be strictly after start date/time.',
      });
      return;
    }

    const ok = await confirm({
      title: 'Block Vehicle Availability Dates?',
      description:
        'This marks the selected vehicle as unavailable during this window on the public booking calendar.',
      confirmLabel: 'Block Dates',
    });
    if (!ok) return;

    setBusyKey('add-block');
    setBanner(null);
    setAppStatus('saving', 'Blocking busy dates…');

    try {
      const { data, error } = await supabase
        .from('vehicle_availability_blocks')
        .insert({
          vehicle_listing_id: targetVehicleId,
          start_time: startDate.toISOString(),
          end_time: endDate.toISOString(),
          reason: blockReason,
          notes: blockNotes.trim() || null,
          created_by: authUser.id,
        })
        .select('*')
        .single();

      if (error) throw new Error(error.message);
      setBlocks((prev) => [...prev, data as VehicleAvailabilityBlockRecord]);
      setBlockNotes('');
      const msg = 'Blocked busy window on your public availability calendar.';
      setBanner({ type: 'success', text: msg });
      onNotice?.({ type: 'success', text: msg });
      setAppStatus('success', 'Dates blocked');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to add availability block.';
      setBanner({ type: 'error', text: msg });
      setAppStatus('error', 'Block failed');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteBlock = async (blockId: string) => {
    const ok = await confirm({
      title: 'Remove Availability Block?',
      description: 'Re-open this blocked time window for online vehicle bookings?',
      confirmLabel: 'Remove Block',
      variant: 'danger',
    });
    if (!ok) return;
    setBusyKey(`del-block-${blockId}`);
    setAppStatus('saving', 'Removing block…');
    try {
      const { error } = await guardWrite(supabase
        .from('vehicle_availability_blocks')
        .delete()
        .eq('id', blockId).select(), 'Vehicle availability blocks');
      if (error) throw new Error(error.message);
      setBlocks((prev) => prev.filter((b) => b.id !== blockId));
      setAppStatus('success', 'Block removed');
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete block.',
      });
      setAppStatus('error', 'Delete failed');
    } finally {
      setBusyKey(null);
    }
  };

  // v40-SIM1: 1-tap confirm / decline for Pay-at-Counter requests (server checks operator rights).
  const handleOwnerDecision = async (booking: HydratedBookingRow, decision: 'confirm' | 'decline') => {
    setBusyKey(`confirm-${booking.id}`);
    setBanner(null);
    try {
      const { data, error } = await supabase.rpc('owner_confirm_vehicle_booking', {
        p_booking_id: booking.id,
        p_decision: decision,
      });
      if (error) throw new Error(error.message);
      const res = (data || {}) as { ok?: boolean; status?: string; error?: string };
      if (!res.ok) throw new Error(res.error || 'Could not update this booking.');
      const nextStatus = (res.status || (decision === 'confirm' ? 'confirmed' : 'cancelled')) as HydratedBookingRow['status'];
      setBookings((prev) => prev.map((b) => (b.id === booking.id ? { ...b, status: nextStatus } : b)));
      const msg = decision === 'confirm' ? `${booking.booking_code} confirmed — collect ₹${booking.balance_due_inr.toLocaleString('en-IN')} at the counter.` : `${booking.booking_code} declined.`;
      setBanner({ type: 'success', text: msg });
      onNotice?.({ type: 'success', text: msg });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Could not update this booking.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleVerifyBookingOtp = async (
    booking: HydratedBookingRow,
    stage: 'start' | 'end'
  ) => {
    const entered = (otpInputs[booking.id] || '').replace(/\D/g, '').trim();
    if (entered.length !== 6) {
      setBanner({
        type: 'error',
        text: `Enter the 6-digit ${stage === 'start' ? 'Start' : 'End'} OTP from the customer.`,
      });
      return;
    }

    setBusyKey(`otp-${booking.id}`);
    setBanner(null);
    setAppStatus('saving', `Verifying ${stage} OTP…`);

    try {
      const { error } = await supabase.rpc('verify_vehicle_booking_otp', {
        p_booking_id: booking.id,
        p_stage: stage === 'start' ? 'pickup' : 'dropoff',
        p_otp: entered,
      });
      if (error) throw new Error(error.message);

      const nextStatus = stage === 'start' ? 'in_progress' : 'completed';
      setBookings((prev) =>
        prev.map((b) =>
          b.id === booking.id ? { ...b, status: nextStatus } : b
        )
      );
      setOtpInputs((prev) => ({ ...prev, [booking.id]: '' }));
      const msg =
        stage === 'start'
          ? `Start OTP verified — ${booking.booking_code} is now In Progress.`
          : `End OTP verified — ${booking.booking_code} marked Completed!`;
      setBanner({ type: 'success', text: msg });
      onNotice?.({ type: 'success', text: msg });
      setAppStatus('success', stage === 'start' ? 'Trip started' : 'Trip completed');
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'OTP verification failed.',
      });
      setAppStatus('error', 'OTP failed');
    } finally {
      setBusyKey(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] py-10 text-xs text-[var(--ps-text-muted)] gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-[var(--ps-accent)]" />
        <span>Loading vehicle listings &amp; schedule…</span>
      </div>
    );
  }

  return (
    <div
      data-testid="vehicle-fleet-calendar-manager"
      className="space-y-4 min-w-0 max-w-full overflow-x-clip text-xs text-[var(--ps-text)]"
    >
      {/* Internal tabs when used inside OwnerWorkspace */}
      {viewMode === 'both' && (
        <div className="flex items-center justify-between gap-2 min-w-0 max-w-full">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 pb-0.5">
            <button
              type="button"
              onClick={() => setInnerTab('listing')}
              data-testid="fleet-inner-tab-listing"
              aria-pressed={activeView === 'listing'}
              className={`inline-flex min-h-[44px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors cursor-pointer ${
                activeView === 'listing'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
              }`}
            >
              <Car className="h-3.5 w-3.5 shrink-0" />
              <span>Vehicle Listings ({myListings.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setInnerTab('routes')}
              data-testid="fleet-inner-tab-routes"
              aria-pressed={activeView === 'routes'}
              className={`inline-flex min-h-[44px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors cursor-pointer ${
                activeView === 'routes'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
              }`}
            >
              <Route className="h-3.5 w-3.5 shrink-0" />
              <span>Routes &amp; 2D Seat Matrix</span>
            </button>
            <button
              type="button"
              onClick={() => setInnerTab('calendar')}
              data-testid="fleet-inner-tab-calendar"
              aria-pressed={activeView === 'calendar'}
              className={`inline-flex min-h-[44px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors cursor-pointer ${
                activeView === 'calendar'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
              }`}
            >
              <Calendar className="h-3.5 w-3.5 shrink-0" />
              <span>Schedule &amp; Calendar ({bookings.length})</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => void loadFleetData()}
            aria-label="Reload fleet schedule"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Owner -> Pick N Drop Rider Compact 1-Line Bar */}
      {viewMode === 'both' && pndDriverState.checked && (
        <>
          {pndDriverState.hasDriverHat ? (
            <div
              data-testid="owner-pnd-driver-switch-banner"
              className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/8 px-3 py-1.5"
            >
              <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-[var(--ps-text)]">
                <Truck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="truncate">Pick N Drop Driver · Active</span>
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              </div>
              <Link
                href="/workspace/driver"
                data-testid="switch-to-driver-console-link"
                className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-[11px] font-bold text-white hover:bg-emerald-700"
              >
                <span>Driver Console</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          ) : pndDriverState.pendingAppCode ? (
            <div
              data-testid="owner-pnd-driver-pending-banner"
              className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/35 bg-sky-500/8 px-3 py-1.5"
            >
              <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-[var(--ps-text)]">
                <Clock className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                <span className="truncate">
                  PnD Driver App ({pndDriverState.pendingAppCode}) ·{' '}
                  {pndDriverState.pendingAppStatus === 'changes_requested'
                    ? 'Changes Requested'
                    : pndDriverState.pendingAppStatus === 'under_review'
                      ? 'Under Review'
                      : 'Pending Review'}
                </span>
              </div>
              <Link
                href="/onboarding?track=driver"
                className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-sky-500/40 bg-[var(--ps-surface)] px-3 text-[11px] font-bold text-sky-700 dark:text-sky-300 hover:bg-[var(--ps-surface-alt)]"
              >
                <span>View</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          ) : !pndBannerDismissed ? (
            <div
              data-testid="owner-pnd-driver-apply-banner"
              className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/6 px-3 py-1.5"
            >
              <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-[var(--ps-text)]">
                <Truck className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
                <span className="truncate">Stack Pick N Drop Driver Access</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Link
                  href="/onboarding?track=driver"
                  data-testid="apply-pnd-driver-crosslink"
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-3 text-[11px] font-bold text-[var(--ps-accent-fg)] hover:opacity-95"
                >
                  <span>Apply</span>
                  <ArrowRight className="h-3 w-3" />
                </Link>
                <button
                  type="button"
                  onClick={handleDismissPndBanner}
                  aria-label="Dismiss Pick N Drop Driver bar"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}

      {/* ================================================================= */}
      {/* VIEW 1: COMPACT VEHICLE LIST + MODAL FORM DIALOG                  */}
      {/* ================================================================= */}
      {activeView === 'listing' && (
        <div className="space-y-3">
          {/* Compact Header */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold text-[var(--ps-text)]">
                  My Vehicles ({myListings.length})
                </h2>
                <span
                  data-testid="fleet-quota-badge"
                  className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold ${
                    isAtVehicleQuotaCap
                      ? 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-200'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {myListings.length} /{' '}
                  {maxVehicleListingsLimit < 0 ? '∞' : maxVehicleListingsLimit}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                Manage standalone vehicles, shared stands, fixed routes, and advance bookings.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateVehicleModal}
              data-testid="fleet-add-vehicle-btn"
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold shadow-xs transition-opacity cursor-pointer ${
                isAtVehicleQuotaCap
                  ? 'border border-amber-500/45 bg-amber-500/12 text-amber-800 dark:text-amber-200 hover:bg-amber-500/20'
                  : 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-95'
              }`}
            >
              <Plus className="h-4 w-4" />
              <span>Add Vehicle</span>
            </button>
          </div>

          {/* Graceful Quota Upgrade Notice */}
          {(isAtVehicleQuotaCap || showQuotaUpgradeHint) && (
            <div
              data-testid="fleet-quota-upgrade-card"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs"
            >
              <div className="min-w-0 text-amber-900 dark:text-amber-200">
                <span className="font-bold">Vehicle limit reached</span> (
                {myListings.length} / {maxVehicleListingsLimit}). Stack an Extra
                Vehicles add-on or upgrade your plan to publish more.
              </div>
              <Link
                href="/pricing?focus=addons#addons"
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-lg bg-amber-600 px-3 text-[11px] font-bold text-white hover:bg-amber-700"
              >
                <span>Upgrade / Add Slots</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          )}

          {/* Empty State OR Compact Vehicle Card Grid */}
          {myListings.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-3">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
                <Car className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[var(--ps-text)]">
                  No vehicles listed yet
                </h3>
                <p className="mt-1 text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
                  Publish your charter taxi, Bolero, Sumo, or intercity bus to receive seat bookings and manage shared stand departures.
                </p>
              </div>
              <button
                type="button"
                onClick={openCreateVehicleModal}
                data-testid="fleet-empty-add-vehicle-btn"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer hover:opacity-95"
              >
                <Plus className="h-4 w-4" />
                <span>Add Your First Vehicle</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {myListings.map((veh) => {
                const thumb = resolveRemoteMediaUrl(
                  veh.thumbnail_url || veh.image_urls?.[0] || ''
                );
                const isActiveVeh = veh.is_active !== false;
                const isVerifiedVeh = Boolean(
                  (veh as VehicleListingRecord & { is_verified?: boolean }).is_verified
                );
                const serviceCatLabel =
                  VEHICLE_SERVICE_CATEGORY_OPTIONS.find(
                    (o) => o.value === veh.vehicle_category
                  )?.label ||
                  vehicleCategories.find(
                    (c) => c.id === (veh as { category_id?: string | null }).category_id
                  )?.display_name ||
                  vehicleTypes.find((t) => t.id === veh.vehicle_type_id)?.name ||
                  'Vehicle';
                const hasRoutes =
                  isIntercityCategory(veh.vehicle_category) ||
                  veh.booking_mode === 'per_seat' ||
                  (Array.isArray(veh.fixed_routes) && veh.fixed_routes.length > 0);
                const rateParts: string[] = [];
                if (veh.rate_hourly_inr && Number(veh.rate_hourly_inr) > 0) {
                  rateParts.push(`₹${Number(veh.rate_hourly_inr).toLocaleString('en-IN')}/hr`);
                }
                if (veh.rate_daily_inr && Number(veh.rate_daily_inr) > 0) {
                  rateParts.push(`₹${Number(veh.rate_daily_inr).toLocaleString('en-IN')}/day`);
                }
                if (veh.rate_per_km_inr && Number(veh.rate_per_km_inr) > 0) {
                  rateParts.push(`₹${Number(veh.rate_per_km_inr).toLocaleString('en-IN')}/km`);
                }
                const lowestRouteFare =
                  Array.isArray(veh.fixed_routes) && veh.fixed_routes.length > 0
                    ? Math.min(
                        ...veh.fixed_routes
                          .map((r) => Number(r.fare_inr || 0))
                          .filter((n) => n > 0)
                      )
                    : 0;
                const pricingSummary = hasRoutes
                  ? Number.isFinite(lowestRouteFare) && lowestRouteFare > 0
                    ? `Per-Seat Route · from ₹${lowestRouteFare.toLocaleString('en-IN')}`
                    : 'Per-Seat Route'
                  : rateParts.length > 0
                    ? rateParts.slice(0, 2).join(' · ')
                    : 'Custom Quote';

                const menuItems: ActionMenuItem[] = [
                  {
                    id: 'edit',
                    label: 'Edit Vehicle',
                    icon: <Edit3 className="h-4 w-4" />,
                    onClick: () => openEditVehicleModal(veh),
                  },
                  {
                    id: 'routes',
                    label: 'Routes & 2D Seats',
                    icon: <Route className="h-4 w-4" />,
                    onClick: () => {
                      setSelectedListingId(veh.id);
                      setInnerTab('routes');
                    },
                  },
                  {
                    id: 'public',
                    label: 'View Public Page',
                    icon: <Eye className="h-4 w-4" />,
                    href: `/vehicles/${encodeURIComponent(veh.id)}`,
                  },
                  {
                    id: 'toggle-active',
                    label: isActiveVeh ? 'Pause Vehicle' : 'Activate Vehicle',
                    icon: isActiveVeh ? (
                      <PauseCircle className="h-4 w-4" />
                    ) : (
                      <PlayCircle className="h-4 w-4" />
                    ),
                    badge: busyKey === `toggle-${veh.id}` ? '…' : undefined,
                    onClick: () => {
                      if (busyKey === `toggle-${veh.id}`) return;
                      void handleToggleVehicleActive(veh);
                    },
                  },
                  {
                    id: 'delete',
                    label: 'Delete',
                    icon: <Trash2 className="h-4 w-4" />,
                    variant: 'danger',
                    badge: busyKey === `delete-${veh.id}` ? '…' : undefined,
                    onClick: () => {
                      if (busyKey === `delete-${veh.id}`) return;
                      void handleDeleteVehicle(veh);
                    },
                  },
                ];

                return (
                  <article
                    key={veh.id}
                    data-testid={`fleet-vehicle-card-${veh.id}`}
                    className="flex flex-col gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 min-w-0"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="relative h-16 w-20 shrink-0 overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] flex items-center justify-center">
                        {thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={thumb}
                            alt={veh.title}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Car className="h-6 w-6 text-[var(--ps-text-muted)]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="truncate text-sm font-bold text-[var(--ps-text)] max-w-full">
                            {veh.title}
                          </h3>
                          <span
                            className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                              isActiveVeh
                                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {isActiveVeh ? 'Active' : 'Paused'}
                          </span>
                          {isVerifiedVeh && (
                            <span className="inline-flex items-center gap-0.5 rounded-md bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                              <ShieldCheck className="h-3 w-3" />
                              Verified
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                          <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                            {serviceCatLabel}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[var(--ps-text-muted)]">
                            <MapPin className="h-3 w-3 shrink-0 text-[var(--ps-accent)]" />
                            <span className="truncate max-w-[140px]">
                              {veh.stand_locality || 'Unassigned Stand'}
                            </span>
                          </span>
                        </div>
                        <p className="text-[11px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
                          {pricingSummary} · {veh.total_seats || 4} seats
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-2.5">
                      {hasRoutes ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedListingId(veh.id);
                            setInnerTab('routes');
                          }}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-3 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/20 cursor-pointer"
                        >
                          <Route className="h-3.5 w-3.5" />
                          <span>Manage Routes</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openEditVehicleModal(veh)}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>Edit</span>
                        </button>
                      )}
                      <ActionMenuDropdown
                        showDotsOnly
                        align="right"
                        triggerLabel={`Actions for ${veh.title}`}
                        items={menuItems}
                        testId={`fleet-vehicle-menu-${veh.id}`}
                      />
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Create / Edit Vehicle FormModal Dialog */}
          <FormModal
            isOpen={isVehicleModalOpen}
            title={
              selectedListingId === 'new'
                ? 'Add Vehicle Listing'
                : 'Edit Vehicle Listing'
            }
            subtitle="Configure vehicle category, stand coordinates, fares, seats, features, and photos."
            isDirty={isVehicleFormDirty}
            isValid={vehicleValidationErrors.length === 0}
            validationSummary={vehicleValidationErrors}
            isSubmitting={busyKey === 'save-listing'}
            submitLabel={
              selectedListingId === 'new'
                ? 'Publish Vehicle'
                : 'Save Changes'
            }
            cancelLabel="Cancel"
            confirmSubmitTitle={
              selectedListingId === 'new'
                ? 'Publish Vehicle Listing?'
                : 'Save Vehicle Listing Changes?'
            }
            confirmSubmitDescription={`Save "${title.trim() || 'Vehicle'}" (${standLocality.trim() || 'Central Lamka'}, ${totalSeats} seats) to the live vehicle booking hub?`}
            maxWidthClassName="max-w-3xl"
            successToastMessage={false}
            onSubmit={handleSaveListing}
            onClose={closeVehicleModal}
          >
            <div className="space-y-4">
              <CustomSelectModal
                label="Vehicle Category *"
                options={vehicleTypeOptions}
                value={vehicleTypeId}
                onChange={setVehicleTypeId}
                placeholder="Choose vehicle type"
                testId="fleet-vehicle-type-select"
              />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                Listing Title *
              </label>
              <input aria-label="Listing Title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Tuibong Stand Bolero 4WD Charter"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                Stand Locality *
              </label>
              <input aria-label="Stand Locality"
                type="text"
                required
                value={standLocality}
                onChange={(e) => setStandLocality(e.target.value)}
                placeholder="e.g. Tuibong Bus Stand"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
              />
            </div>
          </div>

          {/* Quick Lamka Stand Coordinates Presets */}
          <div className="space-y-1.5">
            <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
              Quick Stand Pin Presets (Explore Map Pin):
            </span>
            <div className="flex flex-wrap gap-1.5">
              {LAMKA_STAND_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setStandLocality(preset.label);
                    setLat(String(preset.lat));
                    setLng(String(preset.lng));
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-medium text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                >
                  <MapPin className="h-3 w-3 text-[var(--ps-accent)]" />
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>
          </div>

          <MapCoordinatePicker
            mode="point"
            label="Stand / Boarding Map Coordinates"
            helperText="Pin your exact departure stand so passengers can navigate directly."
            coordinates={{
              lat: Number(lat) || activeHub?.center_lat || 24.3335,
              lng: Number(lng) || activeHub?.center_lng || 93.6978,
            }}
            onChangeCoordinates={(next) => {
              setLat(String(next.lat));
              setLng(String(next.lng));
            }}
            hubCenter={
              activeHub
                ? { lat: activeHub.center_lat, lng: activeHub.center_lng }
                : null
            }
            hubLabel={activeHub?.name}
            quickLocalities={LAMKA_STAND_PRESETS.map((p) => ({
              id: p.label.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
              label: p.label,
              lat: p.lat,
              lng: p.lng,
            }))}
          />

          {/* v41d: Shared Public Stand / Booking Counter assignment */}
          {selectedListingId !== 'new' && (() => {
            const activeVeh = myListings.find((v) => v.id === selectedListingId);
            if (!activeVeh) return null;
            return (
              <StandCounterPicker
                key={activeVeh.id}
                vehicle={{
                  id: activeVeh.id,
                  title: activeVeh.title,
                  origin_hub_id: activeVeh.origin_hub_id,
                  stand_mode: activeVeh.stand_mode,
                  transport_stand_id: activeVeh.transport_stand_id,
                  counter_listing_id: activeVeh.counter_listing_id,
                  counter_link_status: activeVeh.counter_link_status,
                  allow_counter_staff_ops: activeVeh.allow_counter_staff_ops,
                }}
                onUpdated={() => void loadFleetData()}
              />
            );
          })()}

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
              Description &amp; Terms
            </label>
            <textarea aria-label="Description &amp; Terms"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Luggage capacity, route experience, night-halt rules, driver language…"
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs text-[var(--ps-text)] resize-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                Vehicle Registration No.
              </label>
              <input aria-label="Vehicle Registration No."
                type="text"
                value={vehicleRegNo}
                onChange={(e) => setVehicleRegNo(e.target.value.toUpperCase())}
                placeholder="e.g. MN-02-B-4821"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs uppercase text-[var(--ps-text)]"
              />
            </div>
            <div>
              <PhoneInputWithCountry
                id="fleet-operator-phone"
                label="Operator Phone"
                value={operatorPhone}
                onChange={(next) => setOperatorPhone(next)}
                variant="sm"
                testId="fleet-operator-phone-input"
              />
            </div>
            <div>
              <PhoneInputWithCountry
                id="fleet-operator-whatsapp"
                label="Operator WhatsApp"
                value={operatorWhatsapp}
                onChange={(next) => setOperatorWhatsapp(next)}
                variant="sm"
                testId="fleet-operator-whatsapp-input"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <CustomSelectModal
              label="Booking Mode"
              options={BOOKING_MODE_OPTIONS}
              value={bookingMode}
              onChange={(v) => setBookingMode(v as VehicleBookingMode)}
              testId="fleet-booking-mode-select"
            />
            <CustomSelectModal
              label="Primary Pricing Model"
              options={PRICING_MODEL_OPTIONS}
              value={pricingModel}
              onChange={(v) => setPricingModel(v as VehiclePricingModel)}
              testId="fleet-pricing-model-select"
            />
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Total Seats
                </label>
                <input aria-label="Total Seats"
                  type="number"
                  min={1}
                  max={60}
                  value={totalSeats}
                  onChange={(e) => {
                    setTotalSeats(e.target.value);
                    if (!availableSeats) setAvailableSeats(e.target.value);
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Avail. Seats
                </label>
                <input aria-label="Avail. Seats"
                  type="number"
                  min={0}
                  max={60}
                  value={availableSeats}
                  onChange={(e) => setAvailableSeats(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Advance %
                </label>
                <input aria-label="Advance %"
                  type="number"
                  min={0}
                  max={100}
                  value={advancePercent}
                  onChange={(e) => setAdvancePercent(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                />
              </div>
            </div>
          </div>

          {/* v40-U1: Service mode (Intercity fixed-route vs Local charter / rental) */}
          <div
            data-testid="fleet-service-mode"
            className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5"
          >
            <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
              <Route className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Service Type</span>
            </div>
            <div
              role="radiogroup"
              aria-label="Service mode"
              className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1"
            >
              {(['intercity', 'local'] as const).map((mode) => {
                const isActive =
                  (mode === 'intercity') === isIntercityCategory(vehicleCategory);
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    data-testid={`fleet-service-mode-${mode}`}
                    onClick={() => {
                      if (isActive) return;
                      const nextCategory: VehicleServiceCategory =
                        mode === 'intercity' ? 'intercity_bolero' : 'local_charter';
                      setVehicleCategory(nextCategory);
                      if (mode === 'intercity' && bookingMode === 'full_vehicle') {
                        setBookingMode('per_seat');
                      }
                    }}
                    className={`min-h-[44px] rounded-lg px-2 text-xs font-bold transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    {mode === 'intercity' ? 'Intercity Fixed Route' : 'Local Charter / Rental'}
                  </button>
                );
              })}
            </div>
            <CustomSelectModal
              label="Vehicle Service Category"
              options={VEHICLE_SERVICE_CATEGORY_OPTIONS.filter(
                (o) =>
                  (o.mode === 'intercity') === isIntercityCategory(vehicleCategory)
              ).map((o) => ({
                value: o.value,
                label: o.label,
                description: o.description,
              }))}
              value={vehicleCategory}
              onChange={(v) => {
                if (isVehicleServiceCategory(v)) setVehicleCategory(v);
              }}
              testId="fleet-service-category-select"
            />
            {vehicleCategories.filter((c) => !c.is_system_root && c.depth === 2).length > 0 && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <CustomSelectModal
                  label="Vehicle Category (Taxonomy)"
                  placeholder="Select vehicle category…"
                  options={vehicleCategories
                    .filter((c) => !c.is_system_root && c.depth === 2)
                    .map((c) => ({
                      value: c.id,
                      label: c.display_name,
                      description: c.slug,
                    }))}
                  value={selectedCategoryId}
                  onChange={(v) => {
                    setSelectedCategoryId(v);
                    setSelectedSubcategoryId('');
                    const picked = vehicleCategories.find((c) => c.id === v);
                    if (picked) {
                      const s = picked.slug.toLowerCase();
                      if (s.includes('bus') || s.includes('coach')) {
                        setVehicleCategory('intercity_bus');
                      } else if (s.includes('sumo') || s.includes('cruiser') || s.includes('winger')) {
                        setVehicleCategory('intercity_sumo');
                      } else if (s.includes('bolero')) {
                        setVehicleCategory('intercity_bolero');
                      } else {
                        setVehicleCategory('local_charter');
                      }
                    }
                  }}
                  testId="fleet-taxonomy-category-select"
                />
                <CustomSelectModal
                  label="Vehicle Subcategory"
                  placeholder={
                    selectedCategoryId
                      ? 'Select subcategory…'
                      : 'Choose a category first'
                  }
                  options={vehicleCategories
                    .filter(
                      (c) =>
                        selectedCategoryId &&
                        c.parent_id === selectedCategoryId
                    )
                    .map((c) => ({
                      value: c.id,
                      label: c.display_name,
                      description: c.slug,
                    }))}
                  value={selectedSubcategoryId}
                  onChange={(v) => setSelectedSubcategoryId(v)}
                  disabled={
                    !selectedCategoryId ||
                    vehicleCategories.filter(
                      (c) => c.parent_id === selectedCategoryId
                    ).length === 0
                  }
                  testId="fleet-taxonomy-subcategory-select"
                />
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => setShowSuggestCategory((prev) => !prev)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold text-[var(--ps-accent)] hover:underline cursor-pointer"
                data-testid="fleet-suggest-category-toggle"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Suggest a Vehicle Category</span>
              </button>
              {showSuggestCategory && (
                <div className="flex w-full items-center gap-2">
                  <input
                    type="text"
                    value={suggestCategoryName}
                    onChange={(e) => setSuggestCategoryName(e.target.value)}
                    placeholder="e.g. Electric Auto, Tempo Traveller…"
                    className="min-h-[44px] flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                  />
                  <button
                    type="button"
                    disabled={isSuggestingCategory || suggestCategoryName.trim().length < 2}
                    onClick={async () => {
                      if (!authUser?.id || suggestCategoryName.trim().length < 2) return;
                      setIsSuggestingCategory(true);
                      try {
                        const cleanName = suggestCategoryName.trim();
                        const slug = cleanName
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, '-')
                          .replace(/^-|-$/g, '');
                        const rootCat = vehicleCategories.find((c) => c.is_system_root);
                        const { error } = await supabase.from('categories').insert({
                          entity_type: 'vehicle',
                          root_key: 'vehicles',
                          parent_id: selectedCategoryId || rootCat?.id || null,
                          depth: selectedCategoryId ? 3 : 2,
                          is_system_root: false,
                          display_name: cleanName,
                          name: cleanName,
                          slug: `${slug}-${Math.floor(Math.random() * 900 + 100)}`,
                          review_status: 'pending_review',
                          suggested_by: authUser.id,
                          suggested_hub_id: activeHub?.id || null,
                          is_active: false,
                        });
                        if (error) throw error;
                        setSuggestCategoryName('');
                        setShowSuggestCategory(false);
                        setBanner({
                          type: 'success',
                          text: 'Category suggestion submitted for Superadmin review.',
                        });
                      } catch (err) {
                        setBanner({
                          type: 'error',
                          text:
                            err instanceof Error
                              ? err.message
                              : 'Could not submit category suggestion.',
                        });
                      } finally {
                        setIsSuggestingCategory(false);
                      }
                    }}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] disabled:opacity-50 cursor-pointer"
                  >
                    {isSuggestingCategory ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    <span>Submit</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* v40-U1: Flexible payment policy */}
          <div
            data-testid="fleet-payment-policy"
            className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5"
          >
            <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
              <Wallet className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>How customers pay</span>
            </div>
            <div role="radiogroup" aria-label="Payment policy" className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {VEHICLE_PAYMENT_POLICY_OPTIONS.map((opt) => {
                const isActive = paymentPolicy === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    data-testid={`fleet-payment-policy-${opt.value}`}
                    onClick={() => setPaymentPolicy(opt.value)}
                    className={`min-h-[44px] rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/8'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] hover:bg-[var(--ps-surface-alt)]'
                    }`}
                  >
                    <span className="block text-xs font-bold text-[var(--ps-text)]">
                      {opt.label}
                    </span>
                    <span className="block text-[10.5px] leading-snug text-[var(--ps-text-muted)]">
                      {opt.description}
                    </span>
                  </button>
                );
              })}
            </div>
            {paymentPolicy === 'fixed_token_plus_cash' && (
              <div className="flex items-center gap-2">
                <label
                  htmlFor="fleet-fixed-token-input"
                  className="text-[11px] font-semibold text-[var(--ps-text-muted)] shrink-0"
                >
                  Token per booking (₹)
                </label>
                <input
                  id="fleet-fixed-token-input"
                  data-testid="fleet-fixed-token-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={5000}
                  value={fixedTokenInr}
                  onChange={(e) => setFixedTokenInr(e.target.value)}
                  className="min-h-[44px] w-32 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                />
              </div>
            )}
            {paymentPolicy === 'percentage_escrow' && (
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Customers pay {Math.max(0, Math.min(100, Number(advancePercent) || 0))}% now (set
                “Advance %” above); DD oodle holds it safely until the trip is done.
              </p>
            )}
          </div>

          {/* v40-U1: 2D seat matrix builder */}
          <details
            data-testid="fleet-seat-matrix-section"
            open={isIntercityCategory(vehicleCategory) || bookingMode !== 'full_vehicle'}
            className="group rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
          >
            <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 text-xs font-bold text-[var(--ps-text)]">
              <span className="flex items-center gap-1.5">
                {canUseSeatBuilder ? (
                  <Users className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                ) : (
                  <Lock className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                )}
                Seat Matrix{seatLayout ? ` · ${countSeats(seatLayout)} seats` : ''}
              </span>
              <span className="text-[10px] font-semibold text-[var(--ps-text-muted)] group-open:hidden">
                {canUseSeatBuilder ? 'Tap to edit' : 'Locked'}
              </span>
            </summary>
            {canUseSeatBuilder ? (
              <div className="pt-2 space-y-2">
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Customers pick exact seats from this layout. Start from a preset,
                  then tap any seat to turn it into an aisle or gap.
                </p>
                <VehicleSeatMatrix
                  layout={seatLayout}
                  onChange={(next) => {
                    setSeatLayout(next);
                    const seats = countSeats(next);
                    if (seats > 0) {
                      setTotalSeats(String(seats));
                      setAvailableSeats((prev) =>
                        Number(prev) > seats || !prev ? String(seats) : prev
                      );
                    }
                  }}
                  testId="fleet-seat-matrix"
                />
                {!seatLayout && (
                  <button
                    type="button"
                    onClick={() => {
                      const preset = buildSeatPreset(
                        suggestSeatPreset(vehicleCategory, Number(totalSeats) || 0)
                      );
                      setSeatLayout(preset);
                      setTotalSeats(String(countSeats(preset)));
                    }}
                    data-testid="fleet-seat-suggest-btn"
                    className="min-h-[44px] w-full rounded-xl border border-dashed border-[var(--ps-accent)]/50 text-xs font-bold text-[var(--ps-accent)] cursor-pointer"
                  >
                    Suggest a layout for this vehicle
                  </button>
                )}
              </div>
            ) : (
              <div
                data-testid="fleet-seat-matrix-locked"
                className="mt-2 rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <Lock className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)] mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="text-xs font-bold text-[var(--ps-text)]">
                      2D Bus &amp; Coach Seat Map Builder Locked
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Upgrade to a Vehicles &amp; Fleet plan or stack an add-on with Seat Builder enabled to configure custom seat layouts.
                    </p>
                  </div>
                </div>
                <Link
                  href="/pricing"
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-3 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/20 transition-colors"
                >
                  Upgrade Plan →
                </Link>
              </div>
            )}
          </details>

          {/* Rates */}
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                Hourly Rate (₹)
              </label>
              <input aria-label="Hourly Rate (₹)"
                type="number"
                min={0}
                value={rateHourly}
                onChange={(e) => setRateHourly(e.target.value)}
                placeholder="e.g. 300"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 font-mono text-xs tabular-nums text-[var(--ps-text)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                Daily Charter (₹)
              </label>
              <input aria-label="Daily Charter (₹)"
                type="number"
                min={0}
                value={rateDaily}
                onChange={(e) => setRateDaily(e.target.value)}
                placeholder="e.g. 3500"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 font-mono text-xs tabular-nums text-[var(--ps-text)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                Per-Km Rate (₹)
              </label>
              <input aria-label="Per-Km Rate (₹)"
                type="number"
                min={0}
                value={ratePerKm}
                onChange={(e) => setRatePerKm(e.target.value)}
                placeholder="e.g. 22"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 font-mono text-xs tabular-nums text-[var(--ps-text)]"
              />
            </div>
          </div>

          {/* Fixed Routes Builder */}
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[var(--ps-text)]">
                Fixed Routes ({fixedRoutes.length})
              </span>
              <span className="text-[10px] text-[var(--ps-text-muted)]">
                Optional point-to-point fares (e.g. Lamka ↔ Imphal)
              </span>
            </div>

            {fixedRoutes.length > 0 && (
              <div className="space-y-1.5">
                {fixedRoutes.map((r, idx) => (
                  <div
                    key={`${r.origin}-${r.destination}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1.5"
                  >
                    <span className="font-semibold text-[var(--ps-text)]">
                      {r.origin} ↔ {r.destination}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold tabular-nums text-[var(--ps-accent)]">
                        ₹{r.fare_inr}
                        {r.full_vehicle_fare_inr
                          ? ` · Full ₹${r.full_vehicle_fare_inr}`
                          : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setFixedRoutes((prev) =>
                            prev.filter((_, i) => i !== idx)
                          )
                        }
                        className="text-rose-500 hover:text-rose-600"
                        aria-label="Remove route"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-b border-[var(--ps-border)] pb-2.5">
              <CustomSelectModal
                label="Origin Hub"
                options={hubOptions}
                value={originHubName}
                onChange={(val) => {
                  setOriginHubName(val);
                  setRouteOrigin(val);
                }}
              />
              <div className="space-y-1">
                <span className="block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Served Destination Hubs
                </span>
                <div className="flex flex-wrap gap-1">
                  {hubOptions.map((h) => {
                    const active = destHubNames.includes(h.value);
                    return (
                      <button
                        key={h.value}
                        type="button"
                        onClick={() => {
                          setDestHubNames((prev) =>
                            prev.includes(h.value)
                              ? prev.filter((item) => item !== h.value)
                              : [...prev, h.value]
                          );
                          setRouteDest(h.value);
                        }}
                        className={`rounded-lg border px-2 py-1 text-[10px] font-semibold transition-colors ${
                          active
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                        }`}
                      >
                        {active ? '✓ ' : '+ '}
                        {h.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-1.5">
              <input
                type="text"
                value={routeOrigin}
                onChange={(e) => setRouteOrigin(e.target.value)}
                placeholder="Origin"
                className="min-h-[44px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-xs"
              />
              <input
                type="text"
                value={routeDest}
                onChange={(e) => setRouteDest(e.target.value)}
                placeholder="Destination"
                className="min-h-[44px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-xs"
              />
              <input
                type="text"
                value={routeDepartureTime}
                onChange={(e) => setRouteDepartureTime(e.target.value)}
                placeholder="Dep. e.g. 06:30 AM"
                className="min-h-[44px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-xs"
              />
              <input
                type="number"
                value={routeFare}
                onChange={(e) => setRouteFare(e.target.value)}
                placeholder="Fare ₹"
                className="min-h-[44px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 font-mono text-xs"
              />
              <input
                type="number"
                value={routeFullFare}
                onChange={(e) => setRouteFullFare(e.target.value)}
                placeholder="Full Car ₹ (opt)"
                className="min-h-[44px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 font-mono text-xs"
              />
              <button
                type="button"
                onClick={handleAddFixedRoute}
                className="col-span-2 sm:col-span-1 inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 text-xs font-bold text-[var(--ps-accent-fg)]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add</span>
              </button>
            </div>
          </div>

          {/* Toggles + Features */}
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={withDriver}
                onChange={(e) => setWithDriver(e.target.checked)}
                className="h-4 w-4 rounded accent-[var(--ps-accent)]"
              />
              <span>With Driver (uncheck for Self-Drive)</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={isActiveListing}
                onChange={(e) => setIsActiveListing(e.target.checked)}
                className="h-4 w-4 rounded accent-emerald-600"
              />
              <span>Visible &amp; Bookable on Explore</span>
            </label>
          </div>

          <div className="space-y-1.5">
            <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
              Vehicle Features
            </span>
            <div className="flex flex-wrap gap-1.5">
              {FEATURE_SUGGESTIONS.map((feat) => {
                const active = features.includes(feat);
                return (
                  <button
                    key={feat}
                    type="button"
                    onClick={() =>
                      setFeatures((prev) =>
                        prev.includes(feat)
                          ? prev.filter((f) => f !== feat)
                          : [...prev, feat]
                      )
                    }
                    className={`h-7 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                      active
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    {active ? '✓ ' : '+ '}
                    {feat}
                  </button>
                );
              })}
              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  value={customFeature}
                  onChange={(e) => setCustomFeature(e.target.value)}
                  placeholder="Custom…"
                  className="h-7 w-24 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = customFeature.trim();
                    if (clean && !features.includes(clean)) {
                      setFeatures((prev) => [...prev, clean]);
                      setCustomFeature('');
                    }
                  }}
                  className="inline-flex h-7 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-semibold"
                >
                  Add
                </button>
              </div>
            </div>
          </div>

          {/* Photo & 360 Interior Upload */}
          <QuickImageUploadField
            label="Primary Vehicle Cover Photo"
            value={thumbnailUrl}
            entityType="listing_gallery"
            entityId={selectedListingId !== 'new' ? selectedListingId : undefined}
            hubId={activeHub?.id}
            stagedFile={stagedCoverFile}
            onStageFile={setStagedCoverFile}
            onUploaded={(nextUrl) => {
              setThumbnailUrl(nextUrl);
              if (nextUrl && !imageUrls.includes(nextUrl)) {
                setImageUrls((prev) => [nextUrl, ...prev]);
              }
            }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--ps-text)]">
                  Vehicle Photos ({imageUrls.length + stagedGallery.items.length})
                </span>
                <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)]">
                  {isUploadingMedia ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ImagePlus className="h-3.5 w-3.5" />
                  )}
                  <span>Add Photos</span>
                  <input
                    type="file"
                    data-testid="fleet-gallery-file-input"
                    multiple
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      handleStageVehicleMedia(e.target.files, 'gallery');
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              {(imageUrls.length > 0 || stagedGallery.items.length > 0) && (
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {imageUrls.map((url, idx) => (
                    <div
                      key={`${url}-${idx}`}
                      className="relative h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-[var(--ps-border)]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={resolveRemoteMediaUrl(url)}
                        alt={`Vehicle photo ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setImageUrls((prev) =>
                            prev.filter((_, i) => i !== idx)
                          )
                        }
                        aria-label="Remove vehicle photo"
                        className="absolute right-0 top-0 flex h-11 w-11 items-start justify-end p-1 text-white cursor-pointer"
                      >
                        <span className="rounded bg-black/70 p-1">
                          <Trash2 className="h-3 w-3" />
                        </span>
                      </button>
                    </div>
                  ))}
                  {stagedGallery.items.map((item) => (
                    <div
                      key={item.id}
                      className="relative h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-[var(--ps-accent)]/60"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.previewUrl}
                        alt={item.fileName}
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute bottom-0.5 left-0.5 rounded bg-black/70 px-1 text-[9px] font-bold text-white">
                        New
                      </span>
                      <button
                        type="button"
                        onClick={() => stagedGallery.removeItem(item.id)}
                        aria-label="Remove staged vehicle photo"
                        className="absolute right-0 top-0 flex h-11 w-11 items-start justify-end p-1 text-white cursor-pointer"
                      >
                        <span className="rounded bg-black/70 p-1">
                          <Trash2 className="h-3 w-3" />
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1 font-semibold text-[var(--ps-text)]">
                  <Compass className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>360° Interior Tours (up to 2)</span>
                </span>
                <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold">
                  <ImagePlus className="h-3.5 w-3.5" />
                  <span>Choose 360°</span>
                  <input
                    type="file"
                    data-testid="fleet-panorama-file-input"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      handleStageVehicleMedia(e.target.files, 'panorama');
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              {stagedPanorama.items[0] && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ps-accent)]/40 bg-[var(--ps-surface)] px-2.5 py-1.5 text-[11px]">
                  <span className="truncate font-medium text-[var(--ps-text)]">
                    Ready to upload:{' '}
                    {stagedPanorama.items.map((item) => item.fileName).join(', ')}
                  </span>
                  <button
                    type="button"
                    onClick={() => stagedPanorama.clearAll()}
                    className="text-rose-500 font-semibold hover:underline cursor-pointer shrink-0"
                  >
                    Remove
                  </button>
                </div>
              )}
              <input
                type="url"
                value={panoramaUrl}
                onChange={(e) => setPanoramaUrl(e.target.value)}
                placeholder="Or paste 2:1 equirectangular panorama URL"
                className="min-h-[44px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs"
              />
            </div>
          </div>

          {(panoramaUrl.trim() || extraPanoramaUrls.length > 0) && (
            <div
              data-testid="fleet-saved-panoramas"
              className="flex flex-wrap items-center gap-1.5 text-[11px]"
            >
              <span className="font-semibold text-[var(--ps-text-muted)]">
                Saved 360° tours:
              </span>
              {[panoramaUrl.trim(), ...extraPanoramaUrls]
                .filter(Boolean)
                .map((url, idx) => (
                  <span
                    key={url}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-2.5 text-[var(--ps-text)]"
                  >
                    <Compass className="h-3 w-3 text-[var(--ps-accent)]" />
                    Tour {idx + 1}
                    <button
                      type="button"
                      aria-label={`Remove 360° tour ${idx + 1}`}
                      onClick={() => {
                        if (idx === 0 && panoramaUrl.trim()) {
                          const [nextPrimary, ...rest] = extraPanoramaUrls;
                          setPanoramaUrl(nextPrimary || '');
                          setExtraPanoramaUrls(rest);
                        } else {
                          setExtraPanoramaUrls((prev) =>
                            prev.filter((u) => u !== url)
                          );
                        }
                      }}
                      className="inline-flex h-11 w-9 items-center justify-center text-rose-500 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
            </div>
          )}

          {/* v40-U1: Storefront QR & Check-In Pass link */}
          <div
            data-testid="fleet-storefront-qr-card"
            className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2"
          >
            <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
              <QrCode className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Storefront QR &amp; Check-In Pass</span>
            </div>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              Link this vehicle to your storefront so passengers can scan your
              counter poster and show a Check-In Pass QR when boarding.
            </p>
            {ownerStorefronts.length > 0 ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1 min-w-0">
                  <CustomSelectModal
                    label="Linked storefront"
                    options={[
                      { value: '', label: 'Not linked yet' },
                      ...ownerStorefronts.map((l) => ({ value: l.id, label: l.title })),
                    ]}
                    value={linkedListingId}
                    onChange={setLinkedListingId}
                    testId="fleet-linked-storefront-select"
                  />
                </div>
                {linkedListingId && (
                  <Link
                    href={`/q/l/${encodeURIComponent(linkedListingId)}`}
                    target="_blank"
                    data-testid="fleet-storefront-qr-link"
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)]"
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    <span>Open Storefront QR</span>
                  </Link>
                )}
              </div>
            ) : (
              <Link
                href="/onboarding?track=business_owner"
                className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-bold text-[var(--ps-accent)] hover:underline"
              >
                Create a free storefront to get your QR Kit →
              </Link>
            )}
            <p className="text-[10.5px] text-[var(--ps-text-muted)]">
              Print branded posters &amp; table tents from QR Kit Studio in My Listings.
            </p>
          </div>

          {/* v40-U1: Vehicle Owner → Pick N Drop enlistment bridge */}
          {(() => {
            const vt = vehicleTypes.find((t) => t.id === vehicleTypeId);
            const pndTier = matchPndTierForVehicle(
              (vt as { slug?: string | null } | undefined)?.slug,
              (vt as { name?: string | null } | undefined)?.name ||
                `${title} ${vehicleCategory === 'intercity_bolero' ? 'bolero' : ''} ${vehicleCategory === 'intercity_sumo' ? 'sumo' : ''}`,
              vehicleCategory
            );
            if (vehicleCategory === 'intercity_bus') {
              return (
                <p
                  data-testid="fleet-pnd-bridge-excluded"
                  className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px] text-[var(--ps-text-muted)]"
                >
                  Intercity buses run on fixed routes and are not part of on-demand
                  Pick N Drop trips.
                </p>
              );
            }
            if (!pndTier) return null;
            const onboardingHref = `/onboarding?track=driver&vehicle_type=${pndTier}${
              vehicleRegNo.trim()
                ? `&reg=${encodeURIComponent(vehicleRegNo.trim().toUpperCase())}`
                : ''
            }${selectedListingId !== 'new' ? `&vehicle=${encodeURIComponent(selectedListingId)}` : ''}`;
            return (
              <div
                data-testid="fleet-pnd-bridge-card"
                className="rounded-xl border border-emerald-500/30 bg-emerald-500/6 p-3 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0">
                    <Truck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[var(--ps-text)]">
                        Also earn on Pick N Drop local trips
                      </p>
                      <p className="text-[11px] text-[var(--ps-text-muted)] leading-relaxed">
                        Use this vehicle for on-demand local rides, parcels &amp; LPG
                        runs when it isn’t booked.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={allowPndEnlistment}
                    aria-label="Also earn on Pick N Drop local trips"
                    data-testid="fleet-pnd-enlist-toggle"
                    onClick={() => setAllowPndEnlistment((prev) => !prev)}
                    className="inline-flex h-11 w-14 shrink-0 items-center justify-center cursor-pointer"
                  >
                    <span
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                        allowPndEnlistment ? 'bg-emerald-600' : 'bg-[var(--ps-border)]'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                          allowPndEnlistment ? 'translate-x-5' : 'translate-x-0.5'
                        }`}
                      />
                    </span>
                  </button>
                </div>
                {allowPndEnlistment &&
                  (pndDriverState.hasDriverHat ? (
                    <Link
                      href="/workspace/driver"
                      data-testid="fleet-pnd-switch-driver-link"
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700"
                    >
                      Switch to Pick N Drop Driver Console
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  ) : pndDriverState.pendingAppCode ? (
                    <Link
                      href="/onboarding?track=driver"
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-[var(--ps-surface)] px-4 text-xs font-bold text-emerald-700 dark:text-emerald-300"
                    >
                      Driver application {pndDriverState.pendingAppCode} is in review →
                    </Link>
                  ) : (
                    <Link
                      href={onboardingHref}
                      data-testid="fleet-pnd-apply-link"
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700"
                    >
                      Apply as Pick N Drop Driver (pre-filled)
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  ))}
              </div>
            );
          })()}

            </div>
          </FormModal>
        </div>
      )}

      {/* ================================================================= */}
      {/* VIEW 1.5: ROUTES, 2D SEAT MATRIX & COUNTER BOARDING (v40-V)       */}
      {/* ================================================================= */}
      {activeView === 'routes' && (
        <div className="space-y-4">
          {myListings.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center space-y-2">
              <Route className="mx-auto h-6 w-6 text-[var(--ps-text-muted)]" />
              <p className="text-sm font-bold text-[var(--ps-text)]">
                Publish a vehicle first to build routes &amp; 2D seat matrices
              </p>
              <p className="text-xs text-[var(--ps-text-muted)]">
                Save your Interstate Bus or Shared Sumo in Vehicle Listings, then configure exact seat layouts, prices, schedules, and offline counter holds here.
              </p>
              <button
                type="button"
                onClick={() => setInnerTab('listing')}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
              >
                <Car className="h-3.5 w-3.5" />
                <span>Go to Vehicle Listings</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                <CustomSelectModal
                  label="Select Vehicle for Routes & 2D Seat Matrix"
                  options={myListings.map((l) => ({
                    value: l.id,
                    label: l.title,
                    description: `${l.stand_locality || 'Lamka'} · ${l.total_seats || 4} seats`,
                  }))}
                  value={
                    selectedListingId !== 'new' &&
                    myListings.some((l) => l.id === selectedListingId)
                      ? selectedListingId
                      : myListings[0].id
                  }
                  onChange={(v) => setSelectedListingId(v)}
                  testId="fleet-routes-vehicle-select"
                />
              </div>
              {(() => {
                const activeVehicle =
                  myListings.find((l) => l.id === selectedListingId) ||
                  myListings[0];
                return (
                  <OwnerBusRoutesManager
                    vehicleListingId={activeVehicle.id}
                    listingId={activeVehicle.linked_listing_id || null}
                    listingTitle={activeVehicle.title}
                    hubId={activeVehicle.origin_hub_id || activeHub?.id || null}
                    canUseSeatBuilder={canUseSeatBuilder}
                    fleetRoutesEnabled={true}
                    fleetRoutesLimit={null}
                    onNotice={onNotice}
                  />
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* VIEW 2: SCHEDULE, BOOKINGS OTP & BLOCK BUSY DATES                 */}
      {/* ================================================================= */}
      {activeView === 'calendar' && (
        <div className="space-y-4">
          {/* 1-Tap Block Busy Dates Card */}
          <form
            onSubmit={handleAddBlock}
            className="space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-2.5">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-bold text-[var(--ps-text)]">
                  <CalendarOff className="h-4 w-4 text-amber-500" />
                  <span>Block Busy Dates</span>
                </h2>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Instantly block offline walk-in trips, servicing, or personal
                  days so online customers cannot double-book.
                </p>
              </div>
            </div>

            {myListings.length === 0 ? (
              <p className="text-xs text-[var(--ps-text-muted)]">
                Create your vehicle listing first to manage its calendar blocks.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  {myListings.length > 1 && (
                    <CustomSelectModal
                      label="Vehicle"
                      options={blockVehicleOptions}
                      value={blockListingId || myListings[0].id}
                      onChange={setBlockListingId}
                      testId="block-vehicle-select"
                    />
                  )}
                  <CustomDateTimeInput
                    label="Start Date & Time"
                    mode="datetime"
                    value={blockStart}
                    onChange={(val) => setBlockStart(val)}
                    clearable={false}
                    testId="fleet-block-start"
                  />
                  <CustomDateTimeInput
                    label="End Date & Time"
                    mode="datetime"
                    value={blockEnd}
                    onChange={(val) => setBlockEnd(val)}
                    clearable={false}
                    testId="fleet-block-end"
                  />
                  <CustomSelectModal
                    label="Reason"
                    options={BLOCK_REASON_OPTIONS}
                    value={blockReason}
                    onChange={(v) =>
                      setBlockReason(
                        v as 'offline_booking' | 'maintenance' | 'personal'
                      )
                    }
                    testId="block-reason-select"
                  />
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={blockNotes}
                    onChange={(e) => setBlockNotes(e.target.value)}
                    placeholder="Optional note (e.g. Imphal airport pickup for Pu Thang)"
                    className="min-h-[44px] flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
                  />
                  <button
                    type="submit"
                    disabled={busyKey === 'add-block'}
                    data-testid="fleet-add-block-btn"
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    {busyKey === 'add-block' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CalendarOff className="h-3.5 w-3.5" />
                    )}
                    <span>Block Busy Dates</span>
                  </button>
                </div>
              </>
            )}

            {/* Active Blocks List */}
            {blocks.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-[var(--ps-border)]">
                <p className="text-[11px] font-bold text-[var(--ps-text-muted)]">
                  Active Calendar Blocks ({blocks.length})
                </p>
                {blocks.map((blk) => {
                  const veh = myListings.find(
                    (l) => l.id === blk.vehicle_listing_id
                  );
                  return (
                    <div
                      key={blk.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[var(--ps-text)] truncate">
                          {blk.reason.replace(/_/g, ' ')} ·{' '}
                          <span className="font-normal text-[var(--ps-text-muted)]">
                            {veh?.title || 'Vehicle'}
                          </span>
                        </p>
                        <p className="font-mono text-[11px] tabular-nums text-[var(--ps-text-muted)]">
                          {new Date(blk.start_time).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          →{' '}
                          {new Date(blk.end_time).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          {blk.notes ? ` · ${blk.notes}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyKey === `del-block-${blk.id}`}
                        onClick={() => void handleDeleteBlock(blk.id)}
                        aria-label="Delete calendar block"
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20"
                      >
                        {busyKey === `del-block-${blk.id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </form>

          {/* Upcoming Confirmed & Pending Vehicle Bookings */}
          <section className="space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-2.5">
              <div>
                <h2 className="text-sm font-bold text-[var(--ps-text)]">
                  Scheduled Vehicle Bookings ({bookings.length})
                </h2>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Scan the customer&apos;s Check-In Pass at boarding (or type their code), then verify the End OTP on dropoff.
                </p>
              </div>
              <DeskScannerButton label="Scan pass" mode="continuous" accept={['booking_pass']} testId="fleet-scan-pass-btn" />
            </div>

            {bookings.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-[var(--ps-text-muted)]">
                No scheduled vehicle bookings yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {bookings.map((bk) => {
                  const stage: 'start' | 'end' | null =
                    bk.status === 'confirmed'
                      ? 'start'
                      : bk.status === 'in_progress'
                        ? 'end'
                        : null;
                  const isBusy = busyKey === `otp-${bk.id}`;
                  return (
                    <article
                      key={bk.id}
                      data-testid={`vehicle-booking-card-${bk.booking_code}`}
                      className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-extrabold text-[var(--ps-text)]">
                              {bk.booking_code}
                            </span>
                            <span className="text-[11px] font-bold text-[var(--ps-accent)]">
                              {bk.status.replace(/_/g, ' ')}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ps-text-muted)]">
                              <Users className="h-3 w-3" />
                              {bk.booking_mode === 'full_vehicle'
                                ? 'Full Vehicle'
                                : Array.isArray(bk.seat_labels) && bk.seat_labels.length > 0
                                  ? `Seats ${bk.seat_labels.join(', ')}`
                                  : `${bk.seats_booked} Seat(s)`}
                            </span>
                            {bk.payment_policy === 'pay_at_counter' && (
                              <span className="rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                                Pay at Counter
                              </span>
                            )}
                            {bk.checked_in_at && (
                              <span className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                Checked in
                              </span>
                            )}
                          </div>
                          <p className="font-semibold text-[var(--ps-text)]">
                            {bk.vehicle_title}
                          </p>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            {bk.pickup_location}
                            {bk.dropoff_location
                              ? ` → ${bk.dropoff_location}`
                              : ''}
                          </p>
                          <p className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-[var(--ps-text-muted)]">
                            <Clock className="h-3 w-3" />
                            {new Date(bk.start_time).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}{' '}
                            –{' '}
                            {new Date(bk.end_time).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </div>

                        <div className="text-right space-y-1 shrink-0">
                          <p className="font-mono text-sm font-extrabold tabular-nums text-[var(--ps-text)]">
                            ₹{bk.total_fare_inr.toLocaleString('en-IN')}
                          </p>
                          <div className="flex flex-col items-end gap-1">
                            <span className="inline-flex items-center rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                              {bk.status === 'soft_hold' ||
                              bk.status === 'pending_payment_confirm'
                                ? `Advance Pending: ₹${bk.advance_amount_inr.toLocaleString('en-IN')}`
                                : `Advance Paid: ₹${bk.advance_amount_inr.toLocaleString('en-IN')}`}
                            </span>
                            <span className="inline-flex items-center rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold tabular-nums text-amber-700 dark:text-amber-300">
                              Balance to Collect: ₹
                              {bk.balance_due_inr.toLocaleString('en-IN')}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-2 text-[11px]">
                        <span className="text-[var(--ps-text-muted)]">
                          Customer:{' '}
                          <strong className="text-[var(--ps-text)]">
                            {bk.customer_name}
                          </strong>
                        </span>
                        {(bk.status === 'soft_hold' || bk.status === 'pending_payment_confirm') && (
                          <PaidOfflineButton
                            domain="vehicle_booking"
                            recordId={bk.id}
                            recordCode={bk.booking_code}
                            totalAmountInr={Number(bk.total_fare_inr || 0)}
                            onConfirmed={() => void loadFleetData()}
                          />
                        )}
                        {bk.status === 'pending_payment_confirm' && !bk.payment_intent_id && (
                          <span className="flex w-full gap-2 sm:w-auto">
                            <button
                              type="button"
                              disabled={busyKey === `confirm-${bk.id}`}
                              onClick={() => void handleOwnerDecision(bk, 'confirm')}
                              data-testid={`fleet-booking-confirm-${bk.booking_code}`}
                              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-extrabold text-white disabled:opacity-60 sm:flex-none"
                            >
                              {busyKey === `confirm-${bk.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                              Confirm
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `confirm-${bk.id}`}
                              onClick={() => void handleOwnerDecision(bk, 'decline')}
                              data-testid={`fleet-booking-decline-${bk.booking_code}`}
                              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-rose-500/35 px-3 text-xs font-bold text-rose-600 dark:text-rose-400 disabled:opacity-60"
                            >
                              Decline
                            </button>
                          </span>
                        )}
                        {bk.customer_phone && (
                          <a
                            href={`tel:${bk.customer_phone}`}
                            className="inline-flex items-center gap-1 font-mono font-semibold text-[var(--ps-accent)] hover:underline"
                          >
                            <Phone className="h-3 w-3" />
                            {bk.customer_phone}
                          </a>
                        )}
                        {(bk.status === 'confirmed' || bk.status === 'in_progress') && (
                          <LiveTripBroadcastButton
                            entityType="vehicle_booking"
                            entityId={bk.id}
                            activeStage={bk.status === 'in_progress' ? 'en_route' : 'to_pickup'}
                            labelStart="Share Live GPS"
                            labelLive="Live · Stop"
                          />
                        )}
                      </div>

                      {stage && (
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 rounded-lg border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/5 p-2.5">
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--ps-text)] shrink-0">
                            <KeyRound className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                            <span>
                              {stage === 'start' ? 'Start OTP' : 'End OTP'}
                            </span>
                          </div>
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={otpInputs[bk.id] || ''}
                            onChange={(e) =>
                              setOtpInputs((prev) => ({
                                ...prev,
                                [bk.id]: e.target.value.replace(/\D/g, ''),
                              }))
                            }
                            placeholder="6-digit customer OTP"
                            className="min-h-[44px] flex-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 font-mono text-xs font-bold tracking-widest"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleVerifyBookingOtp(bk, stage)
                            }
                            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {stage === 'start' ? 'Start Trip' : 'Finish Trip'}
                            </span>
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {confirmDialog}
    </div>
  );
}

export default VehicleFleetCalendarManager;
