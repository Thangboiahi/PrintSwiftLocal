'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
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
  Share2,
  ShieldCheck,
  Trash2,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { LiveTripBroadcastButton } from '@/components/workspaces/shared/LiveTripBroadcastButton';
import {
  buildSeatPreset,
  countSeats,
  matrixCellsToSeatLayout,
  parseSeatLayout,
  seatLayoutToMatrixCells,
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
import {
  VEHICLE_MODAL_STEPS,
  validateVehicleForm,
  type VehicleModalStepId,
} from '@/lib/vehicles/validate-vehicle-form';
import {
  SeatMatrixBuilder,
  findDuplicateSeatLabels,
} from '@/components/workspaces/bookings/SeatMatrixBuilder';
import {
  Vehicle360PreviewPanel,
  type VehiclePanoramaSceneItem,
} from '@/components/workspaces/vehicles/Vehicle360PreviewPanel';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { FormModal } from '@/components/ui/FormModal';
import { ShareSheetModal } from '@/components/ui/ShareSheetModal';
import { normalizeSharePayload } from '@/lib/utils/share';
import {
  ActionMenuDropdown,
  type ActionMenuItem,
} from '@/components/ui/ActionMenuDropdown';
import { OwnerBusRoutesManager } from '@/components/workspaces/bookings/OwnerBusRoutesManager';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import {
  OfflinePaymentStrip,
  type OfflinePaymentValue,
} from '@/components/payments/OfflinePaymentStrip';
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
import {
  StandCounterPicker,
  type CounterCommissionType,
  type StandLocationOptionMeta,
  type StandMode,
} from '@/components/vehicles/StandCounterPicker';
import { PartnerVehiclesBoard } from '@/components/vehicles/PartnerVehiclesBoard';
import { PaidOfflineButton } from '@/components/payments/PaidOfflineButton';
import { toast } from '@/components/ui/ToastProvider';
import { OwnerRouteLibraryPanel } from '@/components/workspaces/owner/OwnerRouteLibraryPanel';

export interface VehicleFleetCalendarManagerProps {
  /** 'listing' | 'calendar' locks to one view (for DriverWorkspace tabs); 'both' renders internal tabs (for OwnerWorkspace) */
  viewMode?: 'listing' | 'calendar' | 'both';
  driverRecordId?: string | null;
  lockedVehicleId?: string | null;
  initialStep?: 1 | 2 | 3 | 4;
  openEditTrigger?: { nonce: number; step: 1 | 2 | 3 | 4 } | null;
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
  'Roof Carrier',
  'Hill Driver',
  'Pushback Seats',
  'Music System',
  'USB Charging',
  'First Aid Kit',
];

const STEP_NUM_TO_ID: Record<1 | 2 | 3 | 4, VehicleModalStepId> = {
  1: 'basics',
  2: 'stand',
  3: 'fares',
  4: 'media',
};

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
  lockedVehicleId = null,
  initialStep,
  openEditTrigger = null,
  onNotice,
}: VehicleFleetCalendarManagerProps) {
  const { user: authUser } = useAuth();
  const { hubs, activeHub } = useHub();
  const [routeLibraryCount, setRouteLibraryCount] = useState<number | null>(null);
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
  const { maxGalleryPhotos, max360Views } = useMemo(() => {
    const entAny = (entitlements ?? null) as {
      is_super_admin_bypass?: boolean;
      max_gallery_photos?: number | null;
      max_360_views?: number | null;
      limits?: {
        max_gallery_photos?: number | null;
        max_media_per_listing?: number | null;
        max_360_views?: number | null;
        max_360_panoramas?: number | null;
      } | null;
    } | null;
    if (entAny?.is_super_admin_bypass) {
      return { maxGalleryPhotos: 15, max360Views: 4 };
    }
    const gRaw =
      entAny?.limits?.max_gallery_photos ??
      entAny?.limits?.max_media_per_listing ??
      entAny?.max_gallery_photos;
    const pRaw =
      entAny?.limits?.max_360_views ??
      entAny?.limits?.max_360_panoramas ??
      entAny?.max_360_views;
    const gallery =
      typeof gRaw === 'number' && gRaw > 0 ? Math.min(20, gRaw) : gRaw === -1 ? 20 : 8;
    const pano =
      typeof pRaw === 'number' && pRaw >= 0 ? Math.min(6, pRaw) : pRaw === -1 ? 6 : 2;
    return { maxGalleryPhotos: gallery, max360Views: pano };
  }, [entitlements]);
  const [innerTab, setInnerTab] = useState<'listing' | 'routes' | 'calendar'>('listing');
  const activeView = viewMode === 'both' ? innerTab : viewMode;
  const [routesRefreshNonce, setRoutesRefreshNonce] = useState(0);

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
  const [modalStep, setModalStep] = useState<VehicleModalStepId>('basics');
  const [attemptedSteps, setAttemptedSteps] = useState<Record<VehicleModalStepId, boolean>>({
    basics: false,
    stand: false,
    fares: false,
    media: false,
  });
  const [submitAllAttempted, setSubmitAllAttempted] = useState(false);
  const [touchedFields, setTouchedFields] = useState<Record<string, boolean>>({});
  const [vehicleFormSnapshot, setVehicleFormSnapshot] = useState('');
  const [shareSheetVehicleOpen, setShareSheetVehicleOpen] = useState(false);
  const modalBodyRef = useRef<HTMLDivElement | null>(null);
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
  const [standLocality, setStandLocality] = useState('');
  const [lat, setLat] = useState('24.3422');
  const [lng, setLng] = useState('93.7048');
  const [standMode, setStandMode] = useState<StandMode>('independent');
  const [transportStandId, setTransportStandId] = useState('');
  const [counterListingId, setCounterListingId] = useState('');
  const [counterLinkStatus, setCounterLinkStatus] = useState<string>('not_required');
  const [allowCounterStaffOps, setAllowCounterStaffOps] = useState(false);
  const [counterCommissionType, setCounterCommissionType] = useState<CounterCommissionType>('');
  const [counterCommissionValue, setCounterCommissionValue] = useState<number>(0);
  const [inviteBusyId, setInviteBusyId] = useState<string | null>(null);
  const [resolvedStandMeta, setResolvedStandMeta] = useState<StandLocationOptionMeta | null>(null);
  const [bookingMode, setBookingMode] =
    useState<VehicleBookingMode>('full_vehicle');
  const [unifiedMode, setUnifiedMode] = useState<
    'intercity_scheduled' | 'local_charter' | 'both'
  >('local_charter');
  const [totalSeats, setTotalSeats] = useState('7');
  const [vehicleRegNo, setVehicleRegNo] = useState('');
  const [operatorPhone, setOperatorPhone] = useState('');
  const [operatorWhatsapp, setOperatorWhatsapp] = useState('');
  const [sameAsPhone, setSameAsPhone] = useState(true);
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
  const [routeOrigin, setRouteOrigin] = useState('');
  const [routeDest, setRouteDest] = useState('');
  const [routeDepartureTime, setRouteDepartureTime] = useState('');
  const [routeFare, setRouteFare] = useState('');
  const [routeFullFare, setRouteFullFare] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [panoramaUrl, setPanoramaUrl] = useState('');
  const [extraPanoramaUrls, setExtraPanoramaUrls] = useState<string[]>([]);
  const [panoramaSceneTitles, setPanoramaSceneTitles] = useState<Record<string, string>>({});
  const [vehicleCategory, setVehicleCategory] =
    useState<VehicleServiceCategory>('local_charter');
  const [paymentPolicy, setPaymentPolicy] =
    useState<VehiclePaymentPolicy>('percentage_escrow');
  const [fixedTokenInr, setFixedTokenInr] = useState('200');
  const [seatLayout, setSeatLayout] = useState<SeatLayout | null>(null);
  const [allowPndEnlistment, setAllowPndEnlistment] = useState(false);
  const [linkedListingId, setLinkedListingId] = useState('');
  const [, setOwnerStorefronts] = useState<
    Array<{ id: string; title: string }>
  >([]);

  // Calendar / Block Busy Dates Modal Draft
  const [isBlockModalOpen, setIsBlockModalOpen] = useState(false);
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
  const [blockOfflinePayment, setBlockOfflinePayment] =
    useState<OfflinePaymentValue>({
      method: 'just_block',
      amountPaid: '',
      externalRef: '',
      notes: '',
    });

  // OTP Verification State per booking
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [stagedCoverFile, setStagedCoverFile] = useState<File | null>(null);
  const stagedGallery = useStagedMedia({ preset: 'gallery', maxFiles: 20 });
  const stagedPanorama = useStagedMedia({ preset: 'panorama', maxFiles: 6 });
  const isUploadingMedia = stagedGallery.isUploading || stagedPanorama.isUploading;
  const setBanner = useToastNotice();

  const clearStagedGallery = stagedGallery.clearAll;
  const clearStagedPanorama = stagedPanorama.clearAll;

  const markTouched = useCallback((field: string) => {
    setTouchedFields((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  }, []);

  const populateFormFromListing = useCallback((row: VehicleListingRecord | null) => {
    setStagedCoverFile(null);
    clearStagedGallery();
    clearStagedPanorama();
    setModalStep('basics');
    setAttemptedSteps({ basics: false, stand: false, fares: false, media: false });
    setSubmitAllAttempted(false);
    setTouchedFields({});
    setResolvedStandMeta(null);
    if (!row) {
      const defaultOrigin = activeHub?.name || hubs[0]?.name || 'Lamka (Churachandpur)';
      setTitle('');
      setDescription('');
      setStandLocality('');
      setLat(String(activeHub?.center_lat || 24.3422));
      setLng(String(activeHub?.center_lng || 93.7048));
      setStandMode('independent');
      setTransportStandId('');
      setCounterListingId('');
      setCounterLinkStatus('not_required');
      setAllowCounterStaffOps(false);
      setCounterCommissionType('');
      setCounterCommissionValue(0);
      setBookingMode('full_vehicle');
      setUnifiedMode('local_charter');
      setTotalSeats('7');
      setVehicleRegNo('');
      setOperatorPhone('');
      setOperatorWhatsapp('');
      setSameAsPhone(true);
      setOriginHubName(defaultOrigin);
      setDestHubNames(
        hubs
          .filter((h) => h.name !== defaultOrigin)
          .slice(0, 1)
          .map((h) => h.name)
      );
      setPricingModel('daily');
      setRateHourly('');
      setRateDaily('3500');
      setRatePerKm('22');
      setAdvancePercent('25');
      setWithDriver(true);
      setIsActiveListing(true);
      setFeatures(['AC', 'Hill Driver']);
      setFixedRoutes([]);
      setRouteOrigin('');
      setRouteDest('');
      setRouteDepartureTime('');
      setRouteFare('');
      setRouteFullFare('');
      setThumbnailUrl('');
      setImageUrls([]);
      setPanoramaUrl('');
      setExtraPanoramaUrls([]);
      setPanoramaSceneTitles({});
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
      operator_phone?: string | null;
      operator_whatsapp?: string | null;
      stand_mode?: StandMode | null;
      transport_stand_id?: string | null;
      counter_listing_id?: string | null;
      counter_link_status?: string | null;
      allow_counter_staff_ops?: boolean | null;
      counter_commission_type?: CounterCommissionType | null;
      counter_commission_value?: number | null;
      counter_link_initiated_by?: string | null;
    };
    const nextCat: VehicleServiceCategory = isVehicleServiceCategory(row.vehicle_category)
      ? row.vehicle_category
      : 'local_charter';
    const nextBookingMode: VehicleBookingMode = row.booking_mode || 'full_vehicle';
    const nextUnifiedMode: 'intercity_scheduled' | 'local_charter' | 'both' =
      nextBookingMode === 'both'
        ? 'both'
        : nextBookingMode === 'per_seat' || isIntercityCategory(nextCat)
          ? 'intercity_scheduled'
          : 'local_charter';
    const nextPhone = rowAny.operator_phone || '';
    const nextWa = rowAny.operator_whatsapp || '';
    const nextSameAsPhone =
      !nextWa || nextWa.replace(/\D/g, '') === nextPhone.replace(/\D/g, '');
    const matchedOriginHub = row.origin_hub_id
      ? hubs.find((h) => h.id === row.origin_hub_id)
      : null;
    const nextOriginName = matchedOriginHub?.name || activeHub?.name || 'Lamka (Churachandpur)';
    const nextDestNames =
      Array.isArray(row.destination_hub_ids) && row.destination_hub_ids.length > 0
        ? row.destination_hub_ids
            .map((id) => hubs.find((h) => h.id === id)?.name)
            .filter((n): n is string => Boolean(n && n !== nextOriginName))
        : [];
    setTitle(row.title || '');
    setDescription(row.description || '');
    setVehicleTypeId(row.vehicle_type_id || '');
    setStandLocality(row.stand_locality || '');
    setLat(String(row.lat || activeHub?.center_lat || 24.3335));
    setLng(String(row.lng || activeHub?.center_lng || 93.6978));
    setStandMode((rowAny.stand_mode as StandMode) || 'independent');
    setTransportStandId(rowAny.transport_stand_id || '');
    setCounterListingId(rowAny.counter_listing_id || '');
    setCounterLinkStatus(rowAny.counter_link_status || 'not_required');
    setAllowCounterStaffOps(Boolean(rowAny.allow_counter_staff_ops));
    setCounterCommissionType((rowAny.counter_commission_type as CounterCommissionType) || '');
    setCounterCommissionValue(Number(rowAny.counter_commission_value || 0));
    setBookingMode(nextBookingMode);
    setUnifiedMode(nextUnifiedMode);
    setTotalSeats(String(row.total_seats || 4));
    setVehicleRegNo(rowAny.vehicle_reg_no || '');
    setOperatorPhone(nextPhone);
    setOperatorWhatsapp(nextSameAsPhone ? nextPhone : nextWa);
    setSameAsPhone(nextSameAsPhone);
    setOriginHubName(nextOriginName);
    setDestHubNames(nextDestNames);
    setPricingModel(row.pricing_model || 'daily');
    setRateHourly(row.rate_hourly_inr != null ? String(row.rate_hourly_inr) : '');
    setRateDaily(row.rate_daily_inr != null ? String(row.rate_daily_inr) : '');
    setRatePerKm(row.rate_per_km_inr != null ? String(row.rate_per_km_inr) : '');
    setAdvancePercent(String(row.advance_percent ?? 25));
    setWithDriver(row.with_driver !== false);
    setIsActiveListing(row.is_active !== false);
    setFeatures(Array.isArray(row.features) ? row.features : []);
    setFixedRoutes(Array.isArray(row.fixed_routes) ? row.fixed_routes : []);
    setRouteOrigin('');
    setRouteDest('');
    setRouteDepartureTime('');
    setRouteFare('');
    setRouteFullFare('');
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
    setPanoramaSceneTitles({});
    setVehicleCategory(nextCat);
    setPaymentPolicy(
      isVehiclePaymentPolicy(row.payment_policy)
        ? row.payment_policy
        : 'percentage_escrow'
    );
    setFixedTokenInr(
      row.fixed_token_inr != null ? String(row.fixed_token_inr) : '200'
    );
    const parsedLayout = parseSeatLayout(row.seat_layout_json);
    const vRow = row as unknown as {
      seat_matrix_rows?: number | null;
      seat_matrix_cols?: number | null;
      seat_matrix_json?: Array<{
        row: number;
        col: number;
        cell_type: 'seat' | 'pathway' | 'driver';
        seat_label: string;
        price_inr?: number;
        tier?: 'standard' | 'front' | 'window' | 'sleeper' | 'vip' | null;
      }> | null;
    };
    if (parsedLayout) {
      setSeatLayout(parsedLayout);
    } else if (Array.isArray(vRow.seat_matrix_json) && vRow.seat_matrix_json.length > 0) {
      const mRows = Math.max(1, Number(vRow.seat_matrix_rows) || Math.max(...vRow.seat_matrix_json.map((c) => c.row + 1)));
      const mCols = Math.max(1, Number(vRow.seat_matrix_cols) || Math.max(...vRow.seat_matrix_json.map((c) => c.col + 1)));
      setSeatLayout(
        matrixCellsToSeatLayout(
          mRows,
          mCols,
          vRow.seat_matrix_json.map((c) => ({ ...c, price_inr: Number(c.price_inr) || 0 })),
          'custom'
        )
      );
    } else {
      setSeatLayout(null);
    }
    setAllowPndEnlistment(row.allow_pnd_enlistment === true);
    setLinkedListingId(row.linked_listing_id || '');
    setSelectedCategoryId(
      String((row as { category_id?: string | null }).category_id || '')
    );
    setSelectedSubcategoryId(
      String((row as { subcategory_id?: string | null }).subcategory_id || '')
    );
  }, [hubs, activeHub, clearStagedGallery, clearStagedPanorama]);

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

  const isAtVehicleQuotaCap =
    maxVehicleListingsLimit >= 0 && myListings.length >= maxVehicleListingsLimit;

  const vehicleCategoriesL2 = useMemo(
    () => vehicleCategories.filter((c) => !c.is_system_root && c.depth === 2),
    [vehicleCategories]
  );

  const vehicleSubcategories = useMemo(
    () =>
      selectedCategoryId
        ? vehicleCategories.filter((c) => c.parent_id === selectedCategoryId)
        : [],
    [vehicleCategories, selectedCategoryId]
  );

  // Build normalized draft key so initial modal open NEVER triggers "Unsaved edits"
  const vehicleFormDraftKey = useMemo(
    () =>
      JSON.stringify({
        selectedListingId,
        title: title.trim(),
        description: description.trim(),
        vehicleTypeId,
        standLocality: standLocality.trim(),
        lat: Number(lat) ? Number(lat).toFixed(5) : '',
        lng: Number(lng) ? Number(lng).toFixed(5) : '',
        standMode,
        transportStandId,
        counterListingId,
        allowCounterStaffOps,
        unifiedMode,
        totalSeats: String(totalSeats).trim(),
        vehicleRegNo: vehicleRegNo.trim().toUpperCase(),
        operatorPhone: operatorPhone.replace(/\D/g, ''),
        operatorWhatsapp: sameAsPhone ? '' : operatorWhatsapp.replace(/\D/g, ''),
        sameAsPhone,
        originHubName: originHubName.trim(),
        destHubNames: [...destHubNames].sort(),
        rateHourly: String(rateHourly).trim(),
        rateDaily: String(rateDaily).trim(),
        ratePerKm: String(ratePerKm).trim(),
        advancePercent: String(advancePercent).trim(),
        withDriver,
        isActiveListing,
        features: [...features].sort(),
        fixedRoutes,
        thumbnailUrl: thumbnailUrl.trim(),
        imageUrls,
        panoramaUrl: panoramaUrl.trim(),
        extraPanoramaUrls,
        panoramaSceneTitles,
        vehicleCategory,
        paymentPolicy,
        fixedTokenInr: String(fixedTokenInr).trim(),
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
      standMode,
      transportStandId,
      counterListingId,
      allowCounterStaffOps,
      unifiedMode,
      totalSeats,
      vehicleRegNo,
      operatorPhone,
      operatorWhatsapp,
      sameAsPhone,
      originHubName,
      destHubNames,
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
      panoramaSceneTitles,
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

  // Capture initial snapshot cleanly after modal open renders settle (zero false dirty)
  const needsInitialSnapshotRef = useRef(false);
  useEffect(() => {
    if (!isVehicleModalOpen) {
      needsInitialSnapshotRef.current = false;
      if (vehicleFormSnapshot !== '') setVehicleFormSnapshot('');
      return;
    }
    if (needsInitialSnapshotRef.current) {
      needsInitialSnapshotRef.current = false;
      const frame = window.requestAnimationFrame(() => {
        setVehicleFormSnapshot(vehicleFormDraftKey);
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (vehicleFormSnapshot === '') {
      setVehicleFormSnapshot(vehicleFormDraftKey);
    }
  }, [isVehicleModalOpen, vehicleFormSnapshot, vehicleFormDraftKey]);

  const isVehicleFormDirty =
    isVehicleModalOpen &&
    vehicleFormSnapshot !== '' &&
    vehicleFormDraftKey !== vehicleFormSnapshot;

  const isSeatBuilderActive =
    canUseSeatBuilder &&
    (unifiedMode === 'intercity_scheduled' || unifiedMode === 'both');

  // Effective stand coords/locality for validation & atomic save
  const effectiveStandLocality =
    standMode === 'independent'
      ? standLocality.trim()
      : resolvedStandMeta?.label || standLocality.trim();
  const effectiveLat =
    standMode === 'independent'
      ? lat
      : resolvedStandMeta?.lat != null
        ? String(resolvedStandMeta.lat)
        : lat;
  const effectiveLng =
    standMode === 'independent'
      ? lng
      : resolvedStandMeta?.lng != null
        ? String(resolvedStandMeta.lng)
        : lng;

  // Live unified panorama scenes array (saved + staged, zero raw path inputs)
  const panoramaScenes = useMemo<VehiclePanoramaSceneItem[]>(() => {
    const savedUrls = Array.from(
      new Set(
        [panoramaUrl.trim(), ...extraPanoramaUrls.map((u) => u.trim())].filter(
          Boolean
        )
      )
    );
    const savedItems: VehiclePanoramaSceneItem[] = savedUrls.map((url, idx) => ({
      id: `saved:${url}`,
      url,
      title: panoramaSceneTitles[`saved:${url}`] ?? (idx === 0 ? 'Cabin Interior' : `View ${idx + 1}`),
      isStaged: false,
    }));
    const stagedItems: VehiclePanoramaSceneItem[] = stagedPanorama.items.map(
      (item, idx) => ({
        id: `staged:${item.id}`,
        url: item.previewUrl,
        title:
          panoramaSceneTitles[`staged:${item.id}`] ??
          `New View ${savedItems.length + idx + 1}`,
        isStaged: true,
        stagedId: item.id,
      })
    );
    return [...savedItems, ...stagedItems];
  }, [panoramaUrl, extraPanoramaUrls, stagedPanorama.items, panoramaSceneTitles]);

  const vehicleValidation = useMemo(
    () =>
      validateVehicleForm({
        hasCategory:
          vehicleCategoriesL2.length > 0
            ? Boolean(selectedCategoryId)
            : Boolean(vehicleTypeId || vehicleTypes[0]?.id),
        requiresSubcategory: vehicleSubcategories.length > 0,
        hasSubcategory: Boolean(selectedSubcategoryId),
        title,
        operatorPhone,
        operatorWhatsapp,
        sameAsPhone,
        standMode,
        transportStandId,
        counterListingId,
        standLocality: effectiveStandLocality,
        lat: effectiveLat,
        lng: effectiveLng,
        unifiedMode,
        paymentPolicy,
        fixedTokenInr,
        advancePercent,
        seatLayout,
        seatBuilderActive: isSeatBuilderActive,
        rateHourly,
        rateDaily,
        ratePerKm,
        fixedRoutes,
        galleryCount: imageUrls.length + stagedGallery.items.length,
        maxGalleryPhotos,
        panoramaCount: panoramaScenes.length,
        max360Views,
        invalidPanoramaUrls: 0,
      }),
    [
      vehicleCategoriesL2.length,
      selectedCategoryId,
      vehicleTypeId,
      vehicleTypes,
      vehicleSubcategories.length,
      selectedSubcategoryId,
      title,
      operatorPhone,
      operatorWhatsapp,
      sameAsPhone,
      standMode,
      transportStandId,
      counterListingId,
      effectiveStandLocality,
      effectiveLat,
      effectiveLng,
      unifiedMode,
      paymentPolicy,
      fixedTokenInr,
      advancePercent,
      seatLayout,
      isSeatBuilderActive,
      rateHourly,
      rateDaily,
      ratePerKm,
      fixedRoutes,
      imageUrls.length,
      stagedGallery.items.length,
      maxGalleryPhotos,
      panoramaScenes.length,
      max360Views,
    ]
  );

  // Sync unifiedMode <-> bookingMode / pricingModel / vehicleCategory
  const handleSelectUnifiedMode = useCallback(
    (nextMode: 'intercity_scheduled' | 'local_charter' | 'both') => {
      setUnifiedMode(nextMode);
      if (nextMode === 'intercity_scheduled') {
        setBookingMode('per_seat');
        setPricingModel('fixed_route');
        if (!isIntercityCategory(vehicleCategory)) {
          setVehicleCategory('intercity_bolero');
        }
        if (!seatLayout) {
          const preset = buildSeatPreset(
            suggestSeatPreset(vehicleCategory, Number(totalSeats) || 9)
          );
          setSeatLayout(preset);
          setTotalSeats(String(countSeats(preset)));
        }
      } else if (nextMode === 'local_charter') {
        setBookingMode('full_vehicle');
        if (pricingModel === 'fixed_route') setPricingModel('daily');
      } else {
        setBookingMode('both');
        if (!seatLayout) {
          const preset = buildSeatPreset(
            suggestSeatPreset(vehicleCategory, Number(totalSeats) || 7)
          );
          setSeatLayout(preset);
          setTotalSeats(String(countSeats(preset)));
        }
      }
    },
    [vehicleCategory, pricingModel, seatLayout, totalSeats]
  );

  const showFieldError = useCallback(
    (step: VehicleModalStepId, field: string): string | null => {
      if (
        submitAllAttempted ||
        attemptedSteps[step] ||
        touchedFields[field]
      ) {
        return vehicleValidation.fieldErrors[field] || null;
      }
      return null;
    },
    [submitAllAttempted, attemptedSteps, touchedFields, vehicleValidation.fieldErrors]
  );

  const scrollToFirstErrorInModal = useCallback(() => {
    window.setTimeout(() => {
      const container = modalBodyRef.current;
      if (!container) return;
      const errEl = container.querySelector('[data-field-error="true"]') as HTMLElement | null;
      if (errEl) {
        errEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        container.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }, 60);
  }, []);

  const handleNextStep = useCallback(() => {
    const order: VehicleModalStepId[] = ['basics', 'stand', 'fares', 'media'];
    const idx = order.indexOf(modalStep);
    const errs = vehicleValidation.stepErrors[modalStep];
    if (errs.length > 0) {
      setAttemptedSteps((prev) => ({ ...prev, [modalStep]: true }));
      toast.error(errs[0]);
      scrollToFirstErrorInModal();
      return;
    }
    if (idx >= 0 && idx < order.length - 1) {
      setModalStep(order[idx + 1]);
      modalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [modalStep, vehicleValidation.stepErrors, scrollToFirstErrorInModal]);

  const handlePrevStep = useCallback(() => {
    const order: VehicleModalStepId[] = ['basics', 'stand', 'fares', 'media'];
    const idx = order.indexOf(modalStep);
    if (idx > 0) {
      setModalStep(order[idx - 1]);
      modalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [modalStep]);

  const handleVehicleSubmitAttempt = useCallback(() => {
    setSubmitAllAttempted(true);
    setAttemptedSteps({ basics: true, stand: true, fares: true, media: true });
    if (vehicleValidation.firstInvalidStep) {
      setModalStep(vehicleValidation.firstInvalidStep);
      toast.error(vehicleValidation.allErrors[0] || 'Please fix highlighted fields.');
      scrollToFirstErrorInModal();
    }
  }, [vehicleValidation.firstInvalidStep, vehicleValidation.allErrors, scrollToFirstErrorInModal]);

  const seatMatrixModel = useMemo(
    () => seatLayoutToMatrixCells(seatLayout, 0),
    [seatLayout]
  );

  const seatMatrixDupes = useMemo(
    () => findDuplicateSeatLabels(seatMatrixModel.cells),
    [seatMatrixModel.cells]
  );

  const isBusCategory =
    vehicleCategory === 'intercity_bus' ||
    vehicleCategoriesL2
      .find((c) => c.id === selectedCategoryId)
      ?.slug.toLowerCase()
      .includes('bus');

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
    needsInitialSnapshotRef.current = true;
    setIsVehicleModalOpen(true);
  };

  const openEditVehicleModal = useCallback(
    (row: VehicleListingRecord, step?: 1 | 2 | 3 | 4) => {
      setBanner(null);
      setShowQuotaUpgradeHint(false);
      setSelectedListingId(row.id);
      populateFormFromListing(row);
      const chosenStep = step ?? initialStep;
      if (chosenStep) {
        setModalStep(STEP_NUM_TO_ID[chosenStep]);
      }
      setVehicleFormSnapshot('');
      needsInitialSnapshotRef.current = true;
      setIsVehicleModalOpen(true);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [initialStep]
  );

  const lastEditTriggerRef = useRef<number>(0);
  useEffect(() => {
    if (!openEditTrigger || openEditTrigger.nonce === lastEditTriggerRef.current) return;
    const targetId = lockedVehicleId || selectedListingId;
    const found = myListings.find((l) => l.id === targetId);
    if (found) {
      lastEditTriggerRef.current = openEditTrigger.nonce;
      openEditVehicleModal(found, openEditTrigger.step);
    }
  }, [openEditTrigger, lockedVehicleId, selectedListingId, myListings, openEditVehicleModal]);

  const closeVehicleModal = () => {
    setIsVehicleModalOpen(false);
    setVehicleFormSnapshot('');
  };

  const handleRequestCloseModal = async () => {
    if (isVehicleFormDirty) {
      const ok = await confirm({
        title: 'Discard unsaved changes?',
        description:
          'You have unsaved edits in this vehicle form. Closing now will discard them.',
        confirmLabel: 'Discard Changes',
        cancelLabel: 'Keep Editing',
        variant: 'danger',
      });
      if (!ok) return;
    }
    closeVehicleModal();
  };

  const charterEligibleListings = useMemo(
    () =>
      myListings.filter(
        (item) => item.booking_mode === 'full_vehicle' || item.booking_mode === 'both'
      ),
    [myListings]
  );

  const blockVehicleOptions = useMemo<CustomSelectOption[]>(
    () =>
      charterEligibleListings.map((item) => ({
        value: item.id,
        label: item.title,
        description: item.stand_locality,
      })),
    [charterEligibleListings]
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
      const savedTours = new Set(
        [panoramaUrl.trim(), ...extraPanoramaUrls.map((u) => u.trim())].filter(Boolean)
      ).size;
      const slots = Math.max(0, max360Views - savedTours - stagedPanorama.items.length);
      if (slots <= 0) {
        toast.info(`360° tour limit reached (${max360Views}). Remove one to add another.`);
        return;
      }
      stagedPanorama.stageFiles(validImages.slice(0, slots));
      return;
    }
    const remainingSlots = Math.max(
      0,
      maxGalleryPhotos - imageUrls.length - stagedGallery.items.length
    );
    if (remainingSlots <= 0) {
      toast.info(`Photo limit reached (${maxGalleryPhotos}). Remove one to add another.`);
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

  // Filter out selected Origin Hub from Served Destination Hubs so "+ Lamka" never duplicates Origin
  const destinationHubOptions = useMemo(
    () =>
      hubOptions.filter(
        (h) => h.value.trim().toLowerCase() !== originHubName.trim().toLowerCase()
      ),
    [hubOptions, originHubName]
  );

  const handleAddFixedRoute = () => {
    const o = routeOrigin.trim() || originHubName.trim();
    const d = routeDest.trim() || destHubNames[0] || '';
    const fare = Number(routeFare);
    const fullFare = Number(routeFullFare);
    if (!o || !d) {
      toast.error('Enter both From and To locations for the fixed route.');
      return;
    }
    const effectiveFare =
      Number.isFinite(fare) && fare > 0
        ? Math.round(fare)
        : Number.isFinite(fullFare) && fullFare > 0
          ? Math.round(fullFare)
          : 0;
    if (effectiveFare <= 0) {
      toast.error('Enter a valid positive fare (₹) for the route.');
      return;
    }
    const depSlot = routeDepartureTime.trim();
    const destLabel = depSlot ? `${d} (${depSlot})` : d;
    setFixedRoutes((prev) => [
      ...prev,
      {
        origin: o,
        destination: destLabel,
        fare_inr:
          unifiedMode === 'both' && Number.isFinite(fare) && fare > 0
            ? Math.round(fare)
            : Number.isFinite(fullFare) && fullFare > 0
              ? Math.round(fullFare)
              : effectiveFare,
        ...(Number.isFinite(fullFare) && fullFare > 0
          ? { full_vehicle_fare_inr: Math.round(fullFare) }
          : {}),
      },
    ]);
    setRouteOrigin('');
    setRouteDest('');
    setRouteDepartureTime('');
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
    if (vehicleValidation.allErrors.length > 0) {
      handleVehicleSubmitAttempt();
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
      const seatMatrixCount =
        isSeatBuilderActive && seatLayout ? countSeats(seatLayout) : 0;
      const parsedTotalSeats = Math.max(
        1,
        Math.min(60, seatMatrixCount > 0 ? seatMatrixCount : Number(totalSeats) || 4)
      );
      const existingRow =
        selectedListingId !== 'new'
          ? (myListings.find((l) => l.id === selectedListingId) as
              | (VehicleListingRecord & {
                  available_seats?: number | null;
                  counter_listing_id?: string | null;
                  counter_link_status?: string | null;
                })
              | undefined)
          : undefined;
      const parsedAvailSeats =
        selectedListingId === 'new'
          ? parsedTotalSeats
          : Math.max(
              0,
              Math.min(
                parsedTotalSeats,
                Number(existingRow?.available_seats ?? parsedTotalSeats)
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
        .filter((name) => name.trim().toLowerCase() !== originHubName.trim().toLowerCase())
        .map(
          (name) =>
            hubs.find((h) => h.name.toLowerCase() === name.trim().toLowerCase())
              ?.id
        )
        .filter((id): id is string => Boolean(id));

      // v42i safety guard: warn when switching a vehicle with upcoming scheduled runs to Local Charter Only
      if (selectedListingId !== 'new' && unifiedMode === 'local_charter') {
        const todayIst = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date());
        const { count: upcomingCount } = await supabase
          .from('bus_schedules')
          .select('id', { count: 'exact', head: true })
          .eq('vehicle_listing_id', selectedListingId)
          .gte('travel_date', todayIst)
          .in('status', ['scheduled', 'boarding']);
        if (typeof upcomingCount === 'number' && upcomingCount > 0) {
          const proceed = await confirm({
            title: 'Switch to Local Charter Only?',
            description: `This vehicle has ${upcomingCount} upcoming scheduled ${
              upcomingCount === 1 ? 'departure' : 'departures'
            }. Existing published departures remain intact with their saved seat maps, but new seat-route publishing will be paused.`,
            confirmLabel: 'Switch Anyway',
            variant: 'warning',
          });
          if (!proceed) return;
        }
      }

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
            resolvedImageUrls = [uploadedCover.url, ...resolvedImageUrls].slice(
              0,
              maxGalleryPhotos
            );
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
          resolvedImageUrls = [...resolvedImageUrls, ...galleryBatch.urls].slice(
            0,
            maxGalleryPhotos
          );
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

      const resolvedWhatsapp = sameAsPhone
        ? operatorPhone.trim() || null
        : operatorWhatsapp.trim() || null;

      const resolvedStandLocalityFinal =
        effectiveStandLocality || resolvedOriginHub?.name || 'Central Lamka';
      const resolvedLatFinal =
        Number(effectiveLat) || resolvedOriginHub?.center_lat || 24.3335;
      const resolvedLngFinal =
        Number(effectiveLng) || resolvedOriginHub?.center_lng || 93.6978;

      const basePayload = {
        owner_id: authUser.id,
        driver_id: driverRecordId || null,
        origin_hub_id: resolvedOriginHub?.id || activeHub?.id || null,
        destination_hub_ids: resolvedDestHubIds,
        vehicle_type_id: resolvedTypeId,
        title: title.trim(),
        description: description.trim() || null,
        stand_locality: resolvedStandLocalityFinal,
        lat: resolvedLatFinal,
        lng: resolvedLngFinal,
        booking_mode: bookingMode,
        total_seats: parsedTotalSeats,
        pricing_model: pricingModel,
        rate_hourly_inr:
          unifiedMode !== 'intercity_scheduled' && rateHourly
            ? Number(rateHourly)
            : null,
        rate_daily_inr:
          unifiedMode !== 'intercity_scheduled' && rateDaily
            ? Number(rateDaily)
            : null,
        rate_per_km_inr:
          unifiedMode !== 'intercity_scheduled' && ratePerKm
            ? Number(ratePerKm)
            : null,
        fixed_routes: fixedRoutes,
        advance_percent:
          paymentPolicy === 'percentage_escrow'
            ? Math.max(5, Math.min(100, Number(advancePercent) || 25))
            : Math.max(0, Math.min(100, Number(advancePercent) || 25)),
        with_driver: isBusCategory ? true : withDriver,
        features,
        thumbnail_url: resolvedThumbUrl || resolvedImageUrls[0] || null,
        image_urls: resolvedImageUrls,
        panorama_url: resolvedPanoramaUrl || null,
        is_active: isActiveListing,
      };
      const parsedTokenInr = Number(fixedTokenInr);
      const nextCounterLinkStatus =
        standMode === 'booking_counter' && counterListingId
          ? existingRow?.counter_listing_id === counterListingId &&
            existingRow?.counter_link_status
            ? existingRow.counter_link_status
            : 'pending_counter_confirm'
          : 'not_required';
      const extendedPayload = {
        ...basePayload,
        panorama_360_urls: Array.from(
          new Set(
            [resolvedPanoramaUrl, ...resolvedExtraPanoramas].filter(
              (u): u is string => Boolean(u && u.trim())
            )
          )
        ).slice(0, max360Views),
        vehicle_category: vehicleCategory,
        payment_policy: paymentPolicy,
        fixed_token_inr:
          paymentPolicy === 'fixed_token_plus_cash' &&
          Number.isFinite(parsedTokenInr) &&
          parsedTokenInr > 0
            ? Math.round(parsedTokenInr)
            : null,
        seat_layout_json: seatLayout,
        seat_matrix_rows: seatMatrixModel.rows,
        seat_matrix_cols: seatMatrixModel.cols,
        seat_matrix_json: seatMatrixModel.cells.map((c) => ({
          row: c.row,
          col: c.col,
          cell_type: c.cell_type,
          seat_label: c.cell_type === 'seat' ? c.seat_label : '',
          tier: c.cell_type === 'seat' ? (c.tier || (c.row === 0 ? 'front' : 'standard')) : null,
        })),
        allow_pnd_enlistment:
          allowPndEnlistment && !isBusCategory,
        linked_listing_id: linkedListingId || null,
        category_id: selectedCategoryId || null,
        subcategory_id: selectedSubcategoryId || null,
        vehicle_reg_no: vehicleRegNo.trim().toUpperCase() || null,
        available_seats: parsedAvailSeats,
        operator_phone: operatorPhone.trim() || null,
        operator_whatsapp: resolvedWhatsapp,
        // v42d: atomic stand & counter persistence inside modal Save
        stand_mode: standMode,
        transport_stand_id: standMode === 'public_stand' ? transportStandId || null : null,
        counter_listing_id: standMode === 'booking_counter' ? counterListingId || null : null,
        counter_link_status: nextCounterLinkStatus,
        allow_counter_staff_ops:
          standMode === 'booking_counter' ? allowCounterStaffOps : false,
        counter_commission_type:
          standMode === 'booking_counter' && counterCommissionType
            ? counterCommissionType
            : null,
        counter_commission_value:
          standMode === 'booking_counter' && counterCommissionType
            ? Math.max(0, Number(counterCommissionValue) || 0)
            : 0,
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

  const handleOpenBlockModal = () => {
    const firstId = charterEligibleListings[0]?.id || '';
    setBlockListingId((prev) =>
      charterEligibleListings.some((v) => v.id === prev) ? prev : firstId
    );
    setBlockStart(formatDateTimeInputDefault(2));
    setBlockEnd(formatDateTimeInputDefault(10));
    setBlockReason('offline_booking');
    setBlockNotes('');
    setBlockOfflinePayment({
      method: 'just_block',
      amountPaid: '',
      externalRef: '',
      notes: '',
    });
    setIsBlockModalOpen(true);
  };

  const handleAddBlock = async () => {
    const targetVehicleId = charterEligibleListings.some((v) => v.id === blockListingId)
      ? blockListingId
      : charterEligibleListings[0]?.id;
    if (!targetVehicleId || !authUser?.id) {
      setBanner({
        type: 'error',
        text: 'Add a charter/hire vehicle (Full Vehicle or Both) before blocking dates.',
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

    const noteParts: string[] = [];
    if (blockNotes.trim()) noteParts.push(blockNotes.trim());
    if (
      blockReason === 'offline_booking' &&
      blockOfflinePayment.method !== 'just_block'
    ) {
      const payLabel = blockOfflinePayment.method.replace(/_/g, ' ');
      const amt = Number(blockOfflinePayment.amountPaid || 0);
      const ref = blockOfflinePayment.externalRef.trim();
      const payBits = [
        `Payment: ${payLabel}`,
        amt > 0 ? `₹${amt.toLocaleString('en-IN')}` : '',
        ref ? `Ref: ${ref}` : '',
        blockOfflinePayment.notes.trim(),
      ].filter(Boolean);
      if (payBits.length > 0) noteParts.push(payBits.join(' · '));
    }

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
          notes: noteParts.length > 0 ? noteParts.join(' | ') : null,
          created_by: authUser.id,
        })
        .select('*')
        .single();

      if (error) throw new Error(error.message);
      setBlocks((prev) => [...prev, data as VehicleAvailabilityBlockRecord]);
      setBlockNotes('');
      setBlockOfflinePayment({
        method: 'just_block',
        amountPaid: '',
        externalRef: '',
        notes: '',
      });
      setIsBlockModalOpen(false);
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
      {/* v42j: Counter-initiated two-way link request banner */}
      {(() => {
        const incomingInvites = myListings.filter((v) => {
          const va = v as VehicleListingRecord & {
            counter_link_status?: string | null;
            counter_link_initiated_by?: string | null;
          };
          return (
            va.counter_link_status === 'pending_counter_confirm' &&
            va.counter_link_initiated_by === 'counter'
          );
        });
        if (incomingInvites.length === 0) return null;
        const respondInvite = async (vehicleId: string, action: 'accept' | 'decline') => {
          setInviteBusyId(vehicleId);
          try {
            const { error } = await supabase.rpc('vehicle_respond_counter_invite', {
              p_vehicle_listing_id: vehicleId,
              p_action: action,
            });
            if (error) {
              toast.error(error.message || 'Could not respond to counter invite.');
              return;
            }
            toast.success(
              action === 'accept'
                ? 'Counter link accepted! Your vehicle now appears on their Departures Board.'
                : 'Counter link request declined.'
            );
            await loadFleetData();
          } finally {
            setInviteBusyId(null);
          }
        };
        return (
          <div data-testid="counter-link-requests-banner" className="space-y-2">
            {incomingInvites.map((v) => (
              <div
                key={v.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5"
              >
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[var(--ps-text)]">
                    Counter Link Request · {v.title}
                  </p>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    A Booking Counter requested to link this vehicle to its Departures Board.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={inviteBusyId === v.id}
                    onClick={() => void respondInvite(v.id, 'accept')}
                    data-testid={`accept-counter-invite-${v.id}`}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-extrabold text-[var(--ps-accent-fg)] disabled:opacity-60 cursor-pointer"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    disabled={inviteBusyId === v.id}
                    onClick={() => void respondInvite(v.id, 'decline')}
                    className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] disabled:opacity-60 cursor-pointer"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        );
      })()}

      {/* v42k: Vehicle Owner partner counter cash & settlement strip */}
      {viewMode !== 'calendar' && (
        <PartnerVehiclesBoard counterListingIds={[]} showVehicleOwnerSummary={true} />
      )}

      {/* Internal tabs when used inside OwnerWorkspace */}
      {viewMode === 'both' && (
        <div className="relative flex items-center justify-between gap-1.5 min-w-0 max-w-full">
          <div className="relative flex-1 min-w-0">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pr-4 pb-0.5">
              <button
                type="button"
                onClick={() => setInnerTab('listing')}
                data-testid="fleet-inner-tab-listing"
                aria-pressed={activeView === 'listing'}
                className={`inline-flex min-h-[44px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg px-2.5 sm:px-3 text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer ${
                  activeView === 'listing'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                }`}
              >
                <Car className="h-3.5 w-3.5 shrink-0" />
                <span>
                  <span className="hidden sm:inline">My </span>Vehicles ({myListings.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setInnerTab('routes')}
                data-testid="fleet-inner-tab-routes"
                aria-pressed={activeView === 'routes'}
                className={`inline-flex min-h-[44px] shrink-0 whitespace-nowrap items-center gap-1 rounded-lg px-2 sm:px-3 text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer ${
                  activeView === 'routes'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                }`}
              >
                <Route className="h-3.5 w-3.5 shrink-0" />
                <span>
                  <span className="sm:hidden">Routes</span>
                  <span className="hidden sm:inline">Route Library</span>
                  {routeLibraryCount !== null ? ` (${routeLibraryCount})` : ''}
                </span>
              </button>
              {charterEligibleListings.length > 0 && (
                <button
                  type="button"
                  onClick={() => setInnerTab('calendar')}
                  data-testid="fleet-inner-tab-calendar"
                  aria-pressed={activeView === 'calendar'}
                  className={`inline-flex min-h-[44px] shrink-0 whitespace-nowrap items-center gap-1 rounded-lg px-2 sm:px-3 text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer ${
                    activeView === 'calendar'
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  <Calendar className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    <span className="hidden sm:inline">All </span>Charters ({bookings.length})
                  </span>
                </button>
              )}
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute right-0 top-0 bottom-0.5 w-5 bg-gradient-to-l from-[var(--ps-bg)] to-transparent"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              void loadFleetData();
              if (activeView === 'routes') {
                setRoutesRefreshNonce((n) => n + 1);
              }
            }}
            aria-label={
              activeView === 'routes'
                ? 'Refresh routes and departures'
                : 'Reload fleet schedule'
            }
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Owner -> Pick N Drop Driver Ultra-Slim Pill (Vehicle Listings tab only) */}
      {viewMode === 'both' && activeView === 'listing' && pndDriverState.checked && (
        <>
          {pndDriverState.hasDriverHat ? (
            <div
              data-testid="owner-pnd-driver-switch-banner"
              className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-1"
            >
              <div className="flex min-w-0 items-center gap-2 text-[11px] font-semibold text-[var(--ps-text)]">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full bg-emerald-500"
                />
                <Truck className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
                <span className="truncate">Pick N Drop Driver · Active</span>
              </div>
              <Link
                href="/workspace/driver"
                data-testid="switch-to-driver-console-link"
                className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors"
              >
                <span>Driver Console</span>
                <ArrowRight className="h-3 w-3 shrink-0" />
              </Link>
            </div>
          ) : pndDriverState.pendingAppCode ? (
            <div
              data-testid="owner-pnd-driver-pending-banner"
              className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-1"
            >
              <div className="flex min-w-0 items-center gap-2 text-[11px] font-semibold text-[var(--ps-text)]">
                <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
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
                className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors"
              >
                <span>View</span>
                <ArrowRight className="h-3 w-3 shrink-0" />
              </Link>
            </div>
          ) : !pndBannerDismissed ? (
            <div
              data-testid="owner-pnd-driver-apply-banner"
              className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-1"
            >
              <div className="flex min-w-0 items-center gap-2 text-[11px] font-semibold text-[var(--ps-text)]">
                <Truck className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
                <span className="truncate">Stack Pick N Drop Driver Access</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Link
                  href="/onboarding?track=driver"
                  data-testid="apply-pnd-driver-crosslink"
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 text-[11px] font-bold text-[var(--ps-accent-fg)] hover:opacity-95"
                >
                  <span>Apply</span>
                  <ArrowRight className="h-3 w-3 shrink-0" />
                </Link>
                <button
                  type="button"
                  onClick={handleDismissPndBanner}
                  aria-label="Dismiss Pick N Drop Driver bar"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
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
                  ...(hasRoutes
                    ? [
                        {
                          id: 'quick-publish',
                          label: 'Quick Publish Departure',
                          icon: <Plus className="h-4 w-4" />,
                          href: `/workspace/owner/vehicles/${encodeURIComponent(veh.id)}?tab=routes&publish=1`,
                        },
                      ]
                    : []),
                  {
                    id: 'share-qr',
                    label: 'Share / QR Card',
                    icon: <QrCode className="h-4 w-4" />,
                    href: `/workspace/owner/vehicles/${encodeURIComponent(veh.id)}?openQr=1`,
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
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <h3 className="truncate text-sm font-bold leading-snug text-[var(--ps-text)]">
                          {veh.title}
                        </h3>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${
                              isActiveVeh
                                ? 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                                : 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`h-1.5 w-1.5 rounded-full ${
                                isActiveVeh ? 'bg-emerald-500' : 'bg-amber-500'
                              }`}
                            />
                            {isActiveVeh ? 'Active' : 'Paused'}
                          </span>
                          {isVerifiedVeh && (
                            <span className="inline-flex items-center gap-0.5 rounded-md border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                              <ShieldCheck className="h-3 w-3 shrink-0" />
                              Verified
                            </span>
                          )}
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
                      <Link
                        href={`/workspace/owner/vehicles/${veh.id}`}
                        data-testid={`fleet-open-workspace-${veh.id}`}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3 text-xs font-extrabold text-[var(--btn-primary-fg)] hover:opacity-95"
                      >
                        <span>Open Workspace →</span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => openEditVehicleModal(veh)}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>Edit</span>
                      </button>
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

          {/* Create / Edit Vehicle 4-Step FormModal Dialog (v42d) */}
          <FormModal
            isOpen={isVehicleModalOpen}
            title={
              selectedListingId === 'new'
                ? 'Add Vehicle Listing'
                : 'Edit Vehicle Listing'
            }
            subtitle="4 quick steps: Basics, Stand, Fares & Seats, and Media & Features."
            isDirty={isVehicleFormDirty}
            isValid={vehicleValidation.allErrors.length === 0}
            validationSummary={
              submitAllAttempted || attemptedSteps[modalStep]
                ? vehicleValidation.stepErrors[modalStep]
                : []
            }
            onSubmitAttempt={handleVehicleSubmitAttempt}
            isSubmitting={busyKey === 'save-listing'}
            submitLabel={
              selectedListingId === 'new' ? 'Publish Vehicle' : 'Save Changes'
            }
            cancelLabel="Cancel"
            confirmSubmitTitle={
              selectedListingId === 'new'
                ? 'Publish Vehicle Listing?'
                : 'Save Vehicle Listing Changes?'
            }
            confirmSubmitDescription={`Save "${title.trim() || 'Vehicle'}" (${effectiveStandLocality || originHubName || 'Lamka'}, ${totalSeats} seats) to the live vehicle booking hub?`}
            maxWidthClassName="max-w-3xl"
            successToastMessage={false}
            bodyRef={modalBodyRef}
            onSubmit={handleSaveListing}
            onClose={closeVehicleModal}
            footerSlot={
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ps-text-muted)]">
                  <span>
                    Step{' '}
                    {VEHICLE_MODAL_STEPS.findIndex((s) => s.id === modalStep) + 1}{' '}
                    of {VEHICLE_MODAL_STEPS.length}
                  </span>
                  <span data-testid="vehicle-modal-dirty-status">
                    {isVehicleFormDirty ? '· Unsaved edits' : 'No unsaved edits'}
                  </span>
                </div>
                <div className="flex items-center gap-2 sm:gap-2.5">
                  {modalStep === 'basics' ? (
                    <button
                      type="button"
                      onClick={() => void handleRequestCloseModal()}
                      disabled={busyKey === 'save-listing'}
                      className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handlePrevStep}
                      disabled={busyKey === 'save-listing'}
                      data-testid="vehicle-modal-back-btn"
                      className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Back</span>
                    </button>
                  )}

                  {modalStep !== 'media' && selectedListingId !== 'new' && (
                    <button
                      key="vehicle-modal-quick-save-btn"
                      type="submit"
                      disabled={busyKey === 'save-listing'}
                      data-testid="vehicle-modal-quick-save-btn"
                      className="hidden sm:inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-accent-soft)] px-4 text-xs font-bold text-[var(--ps-accent)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
                    >
                      {busyKey === 'save-listing' && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      <span>Save Changes</span>
                    </button>
                  )}

                  {modalStep !== 'media' ? (
                    <button
                      key="vehicle-modal-next-btn"
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        handleNextStep();
                      }}
                      disabled={busyKey === 'save-listing'}
                      data-testid="vehicle-modal-next-btn"
                      className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
                    >
                      <span>Next</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <button
                      key="vehicle-modal-submit-btn"
                      type="submit"
                      disabled={busyKey === 'save-listing'}
                      data-testid="vehicle-modal-submit-btn"
                      className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
                    >
                      {busyKey === 'save-listing' && (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      )}
                      <span>
                        {selectedListingId === 'new'
                          ? 'Publish Vehicle'
                          : 'Save Changes'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            }
          >
            {/* 4-Tab Stepper Header */}
            <div
              role="tablist"
              aria-label="Vehicle form steps"
              className="grid grid-cols-4 gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1"
            >
              {VEHICLE_MODAL_STEPS.map((step) => {
                const active = modalStep === step.id;
                const hasErr =
                  (submitAllAttempted || attemptedSteps[step.id]) &&
                  vehicleValidation.stepErrors[step.id].length > 0;
                return (
                  <button
                    key={step.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`vehicle-step-tab-${step.id}`}
                    onClick={() => {
                      setModalStep(step.id);
                      modalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className={`relative flex min-h-[44px] items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-bold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    <span className="sm:hidden truncate">
                      {step.id === 'fares'
                        ? unifiedMode === 'intercity_scheduled'
                          ? 'Seats'
                          : 'Fares'
                        : step.shortLabel}
                    </span>
                    <span className="hidden sm:inline truncate">
                      {step.id === 'fares'
                        ? unifiedMode === 'intercity_scheduled'
                          ? 'Seats & Pay'
                          : 'Seats & Fares'
                        : step.label}
                    </span>
                    {hasErr && (
                      <span
                        data-testid={`vehicle-step-error-dot-${step.id}`}
                        aria-label="Has validation errors"
                        className="h-2 w-2 shrink-0 rounded-full bg-rose-500 ring-2 ring-white/80 dark:ring-slate-900/80"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* ===================================================== */}
            {/* STEP 1: BASICS                                        */}
            {/* ===================================================== */}
            {modalStep === 'basics' && (
              <div data-testid="vehicle-step-panel-basics" className="space-y-4">
                {/* Single Canonical Category -> Subcategory Picker */}
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <CustomSelectModal
                        label="Vehicle Category *"
                        placeholder="Select vehicle category…"
                        options={
                          vehicleCategoriesL2.length > 0
                            ? vehicleCategoriesL2.map((c) => ({
                                value: c.id,
                                label: c.display_name,
                                description: c.slug,
                              }))
                            : vehicleTypes.map((vt) => ({
                                value: vt.id,
                                label: vt.name,
                              }))
                        }
                        value={
                          vehicleCategoriesL2.length > 0
                            ? selectedCategoryId
                            : vehicleTypeId
                        }
                        onChange={(v) => {
                          markTouched('category');
                          if (vehicleCategoriesL2.length > 0) {
                            setSelectedCategoryId(v);
                            setSelectedSubcategoryId('');
                            const picked = vehicleCategories.find((c) => c.id === v);
                            if (picked) {
                              const s = picked.slug.toLowerCase();
                              if (s.includes('bus') || s.includes('coach')) {
                                setVehicleCategory('intercity_bus');
                              } else if (
                                s.includes('sumo') ||
                                s.includes('cruiser') ||
                                s.includes('winger')
                              ) {
                                setVehicleCategory('intercity_sumo');
                              } else if (s.includes('bolero')) {
                                setVehicleCategory('intercity_bolero');
                              } else if (s.includes('rental') || s.includes('self')) {
                                setVehicleCategory('rental');
                              } else {
                                setVehicleCategory('local_charter');
                              }
                              const matchedVt = vehicleTypes.find((vt) =>
                                vt.name.toLowerCase().includes(picked.display_name.toLowerCase().split(' ')[0])
                              );
                              if (matchedVt) setVehicleTypeId(matchedVt.id);
                            }
                          } else {
                            setVehicleTypeId(v);
                          }
                        }}
                        testId="fleet-taxonomy-category-select"
                      />
                      {showFieldError('basics', 'category') && (
                        <p
                          data-field-error="true"
                          className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                        >
                          {showFieldError('basics', 'category')}
                        </p>
                      )}
                    </div>

                    {vehicleCategoriesL2.length > 0 && (
                      <div>
                        <CustomSelectModal
                          label={
                            vehicleSubcategories.length > 0
                              ? 'Vehicle Subcategory *'
                              : 'Vehicle Subcategory'
                          }
                          placeholder={
                            selectedCategoryId
                              ? vehicleSubcategories.length > 0
                                ? 'Select subcategory…'
                                : 'No subcategories'
                              : 'Choose a category first'
                          }
                          options={vehicleSubcategories.map((c) => ({
                            value: c.id,
                            label: c.display_name,
                            description: c.slug,
                          }))}
                          value={selectedSubcategoryId}
                          onChange={(v) => {
                            markTouched('subcategory');
                            setSelectedSubcategoryId(v);
                          }}
                          disabled={
                            !selectedCategoryId || vehicleSubcategories.length === 0
                          }
                          testId="fleet-taxonomy-subcategory-select"
                        />
                        {showFieldError('basics', 'subcategory') && (
                          <p
                            data-field-error="true"
                            className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                          >
                            {showFieldError('basics', 'subcategory')}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setShowSuggestCategory((prev) => !prev)}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-1 text-[11px] font-semibold text-[var(--ps-accent)] hover:underline cursor-pointer"
                      data-testid="fleet-suggest-category-toggle"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Suggest a Vehicle Category</span>
                    </button>
                    {showSuggestCategory && (
                      <div className="flex w-full items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={suggestCategoryName}
                          onChange={(e) => setSuggestCategoryName(e.target.value)}
                          placeholder="e.g. Electric Auto, Tempo Traveller…"
                          className="min-h-[44px] flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                        />
                        <button
                          type="button"
                          disabled={
                            isSuggestingCategory ||
                            suggestCategoryName.trim().length < 2
                          }
                          onClick={async () => {
                            if (!authUser?.id || suggestCategoryName.trim().length < 2) return;
                            setIsSuggestingCategory(true);
                            try {
                              const cleanName = suggestCategoryName.trim();
                              const slug = cleanName
                                .toLowerCase()
                                .replace(/[^a-z0-9]+/g, '-')
                                .replace(/^-|-$/g, '');
                              const rootCat = vehicleCategories.find(
                                (c) => c.is_system_root
                              );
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
                              toast.success('Category suggestion submitted for review.');
                            } catch (err) {
                              toast.error(
                                err instanceof Error
                                  ? err.message
                                  : 'Could not submit category suggestion.'
                              );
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

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Listing Title *
                    </label>
                    <input
                      aria-label="Listing Title"
                      data-testid="fleet-title-input"
                      type="text"
                      value={title}
                      onBlur={() => markTouched('title')}
                      onChange={(e) => {
                        setTitle(e.target.value);
                        markTouched('title');
                      }}
                      placeholder="e.g. Lamka ↔ Aizawl Express AC Coach"
                      className={`min-h-[44px] w-full rounded-xl border bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] ${
                        showFieldError('basics', 'title')
                          ? 'border-rose-500 ring-1 ring-rose-500/30'
                          : 'border-[var(--ps-border)]'
                      }`}
                    />
                    {showFieldError('basics', 'title') && (
                      <p
                        data-field-error="true"
                        data-testid="fleet-title-error"
                        className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                      >
                        {showFieldError('basics', 'title')}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Vehicle Registration No.
                    </label>
                    <input
                      aria-label="Vehicle Registration No."
                      type="text"
                      value={vehicleRegNo}
                      onChange={(e) => setVehicleRegNo(e.target.value.toUpperCase())}
                      placeholder="e.g. MN-02-B-4821"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs uppercase text-[var(--ps-text)]"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                    Description &amp; Terms
                  </label>
                  <textarea
                    aria-label="Description & Terms"
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Luggage capacity, pickup points, night-halt rules, boarding cutoff…"
                    className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs text-[var(--ps-text)] resize-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <PhoneInputWithCountry
                      id="fleet-operator-phone"
                      label="Operator Phone *"
                      value={operatorPhone}
                      onChange={(next) => {
                        markTouched('operatorPhone');
                        setOperatorPhone(next);
                        if (sameAsPhone) setOperatorWhatsapp(next);
                      }}
                      variant="sm"
                      testId="fleet-operator-phone-input"
                    />
                    {showFieldError('basics', 'operatorPhone') && (
                      <p
                        data-field-error="true"
                        className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                      >
                        {showFieldError('basics', 'operatorPhone')}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                        Operator WhatsApp
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={sameAsPhone}
                        data-testid="fleet-whatsapp-same-toggle"
                        onClick={() => {
                          const next = !sameAsPhone;
                          setSameAsPhone(next);
                          if (next) setOperatorWhatsapp(operatorPhone);
                        }}
                        className="inline-flex min-h-[30px] items-center gap-1.5 rounded-full px-1 text-[11px] font-semibold text-[var(--ps-text)] cursor-pointer"
                      >
                        <span
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                            sameAsPhone ? 'bg-[var(--ps-accent)]' : 'bg-[var(--ps-border)]'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                              sameAsPhone ? 'translate-x-4' : 'translate-x-0.5'
                            }`}
                          />
                        </span>
                        <span>Same as Phone</span>
                      </button>
                    </div>
                    {sameAsPhone ? (
                      <div className="flex min-h-[44px] items-center rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 px-3 text-xs text-[var(--ps-text-muted)]">
                        Synced with Operator Phone ({operatorPhone || 'enter phone'})
                      </div>
                    ) : (
                      <>
                        <PhoneInputWithCountry
                          id="fleet-operator-whatsapp"
                          label="WhatsApp Number"
                          value={operatorWhatsapp}
                          onChange={(next) => {
                            markTouched('operatorWhatsapp');
                            setOperatorWhatsapp(next);
                          }}
                          variant="sm"
                          testId="fleet-operator-whatsapp-input"
                        />
                        {showFieldError('basics', 'operatorWhatsapp') && (
                          <p
                            data-field-error="true"
                            className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                          >
                            {showFieldError('basics', 'operatorWhatsapp')}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </div>

                <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)]">
                  <input
                    type="checkbox"
                    checked={isActiveListing}
                    onChange={(e) => setIsActiveListing(e.target.checked)}
                    className="h-4 w-4 rounded accent-emerald-600"
                  />
                  <span>Visible &amp; Bookable on Explore</span>
                </label>
              </div>
            )}

            {/* ===================================================== */}
            {/* STEP 2: STAND & HUBS                                  */}
            {/* ===================================================== */}
            {modalStep === 'stand' && (
              <div data-testid="vehicle-step-panel-stand" className="space-y-4">
                <StandCounterPicker
                  key={selectedListingId}
                  vehicle={{
                    id: selectedListingId,
                    title: title || 'Vehicle',
                    origin_hub_id:
                      hubs.find(
                        (h) =>
                          h.name.toLowerCase() === originHubName.trim().toLowerCase()
                      )?.id || activeHub?.id || null,
                    stand_mode: standMode,
                    transport_stand_id: transportStandId || null,
                    counter_listing_id: counterListingId || null,
                    counter_link_status: counterLinkStatus,
                    allow_counter_staff_ops: allowCounterStaffOps,
                    counter_commission_type: counterCommissionType || null,
                    counter_commission_value: counterCommissionValue,
                  }}
                  controlledValue={{
                    standMode,
                    transportStandId,
                    counterListingId,
                    allowCounterStaffOps,
                    counterCommissionType,
                    counterCommissionValue,
                  }}
                  onControlledChange={(next) => {
                    setStandMode(next.standMode);
                    setTransportStandId(next.transportStandId);
                    setCounterListingId(next.counterListingId);
                    setAllowCounterStaffOps(next.allowCounterStaffOps);
                    setCounterCommissionType(next.counterCommissionType ?? '');
                    setCounterCommissionValue(next.counterCommissionValue ?? 0);
                    markTouched('transportStandId');
                    markTouched('counterListingId');
                  }}
                  onLocationResolved={setResolvedStandMeta}
                  hideSaveButton
                  errorText={
                    standMode === 'public_stand'
                      ? showFieldError('stand', 'transportStandId')
                      : standMode === 'booking_counter'
                        ? showFieldError('stand', 'counterListingId')
                        : null
                  }
                />

                {/* Conditional Manual Locality + Map Picker — ONLY for Independent mode */}
                {standMode === 'independent' && (
                  <div
                    data-testid="vehicle-independent-location-fields"
                    className="space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5"
                  >
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                        Stand Locality *
                      </label>
                      <input
                        aria-label="Stand Locality"
                        data-testid="fleet-stand-locality-input"
                        type="text"
                        value={standLocality}
                        onBlur={() => markTouched('standLocality')}
                        onChange={(e) => {
                          setStandLocality(e.target.value);
                          markTouched('standLocality');
                        }}
                        placeholder="e.g. Tedim Road Junction, New Lamka"
                        className={`min-h-[44px] w-full rounded-xl border bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] ${
                          showFieldError('stand', 'standLocality')
                            ? 'border-rose-500 ring-1 ring-rose-500/30'
                            : 'border-[var(--ps-border)]'
                        }`}
                      />
                      {showFieldError('stand', 'standLocality') && (
                        <p
                          data-field-error="true"
                          className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                        >
                          {showFieldError('stand', 'standLocality')}
                        </p>
                      )}
                    </div>

                    <MapCoordinatePicker
                      mode="point"
                      label="Stand / Boarding Map Coordinates"
                      helperText="Pin your exact boarding location so passengers can navigate directly."
                      coordinates={{
                        lat: Number(lat) || activeHub?.center_lat || 24.3335,
                        lng: Number(lng) || activeHub?.center_lng || 93.6978,
                      }}
                      onChangeCoordinates={(next) => {
                        setLat(String(next.lat));
                        setLng(String(next.lng));
                        markTouched('coords');
                      }}
                      hubCenter={
                        activeHub
                          ? { lat: activeHub.center_lat, lng: activeHub.center_lng }
                          : null
                      }
                      hubLabel={activeHub?.name}
                    />
                    {showFieldError('stand', 'coords') && (
                      <p
                        data-field-error="true"
                        className="text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                      >
                        {showFieldError('stand', 'coords')}
                      </p>
                    )}
                  </div>
                )}

                {/* Origin Hub & Served Destination Hubs (Origin auto-filtered out) */}
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <CustomSelectModal
                      label="Origin Hub"
                      options={hubOptions}
                      value={originHubName}
                      onChange={(val) => {
                        setOriginHubName(val);
                        setDestHubNames((prev) =>
                          prev.filter(
                            (n) => n.trim().toLowerCase() !== val.trim().toLowerCase()
                          )
                        );
                      }}
                      testId="fleet-origin-hub-select"
                    />
                    <div className="space-y-1.5">
                      {destinationHubOptions.length > 0 ? (
                        <>
                          <span className="block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                            Served Destination Hubs
                          </span>
                          <div
                            data-testid="fleet-dest-hub-chips"
                            className="flex flex-wrap gap-1.5"
                          >
                            {destinationHubOptions.map((h) => {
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
                                  }}
                                  className={`min-h-[36px] rounded-lg border px-2.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                                    active
                                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                  }`}
                                >
                                  {active ? '✓ ' : '+ '}
                                  {h.label}
                                </button>
                              );
                            })}
                          </div>
                        </>
                      ) : (
                        <p className="pt-1 text-[11px] text-[var(--ps-text-muted)] leading-snug sm:pt-6">
                          Intercity destinations and stops are configured on your Routes.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ===================================================== */}
            {/* STEP 3: FARES & SEATS                                 */}
            {/* ===================================================== */}
            {modalStep === 'fares' && (
              <div data-testid="vehicle-step-panel-fares" className="space-y-4">
                {/* Unified Service & Booking Mode */}
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                    <Route className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>Service &amp; Booking Mode</span>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="Service and booking mode"
                    className="grid grid-cols-1 gap-1.5 sm:grid-cols-3"
                  >
                    {(
                      [
                        {
                          id: 'intercity_scheduled',
                          label: 'Intercity Scheduled',
                          desc: 'Per-seat tickets on routes',
                        },
                        {
                          id: 'local_charter',
                          label: 'Local Charter / Hire',
                          desc: 'Book the full vehicle',
                        },
                        {
                          id: 'both',
                          label: 'Both',
                          desc: 'Seats + full charter',
                        },
                      ] as const
                    ).map((m) => {
                      const active = unifiedMode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          data-testid={`fleet-unified-mode-${m.id}`}
                          onClick={() => handleSelectUnifiedMode(m.id)}
                          className={`min-h-[44px] rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                            active
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] hover:bg-[var(--ps-surface-alt)]'
                          }`}
                        >
                          <span className="block text-xs font-bold text-[var(--ps-text)]">
                            {m.label}
                          </span>
                          <span className="block text-[10.5px] text-[var(--ps-text-muted)]">
                            {m.desc}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* With Driver / Self-Drive ONLY for non-bus charter/taxi/car/2W */}
                  {!isBusCategory && unifiedMode !== 'intercity_scheduled' && (
                    <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 pt-1 text-xs font-semibold text-[var(--ps-text)]">
                      <input
                        type="checkbox"
                        checked={withDriver}
                        onChange={(e) => setWithDriver(e.target.checked)}
                        className="h-4 w-4 rounded accent-[var(--ps-accent)]"
                      />
                      <span>With Driver (uncheck for Self-Drive)</span>
                    </label>
                  )}
                </div>

                {/* Compact 2×2 How Customers Pay (inline Token / Advance % ONLY when selected) */}
                <div
                  data-testid="fleet-payment-policy"
                  className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                    <Wallet className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>How customers pay</span>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="Payment policy"
                    className="grid grid-cols-2 items-start gap-1.5"
                  >
                    {VEHICLE_PAYMENT_POLICY_OPTIONS.map((opt) => {
                      const isActive = paymentPolicy === opt.value;
                      return (
                        <div
                          key={opt.value}
                          className={`rounded-xl border transition-colors ${
                            isActive
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] hover:bg-[var(--ps-surface-alt)]'
                          }`}
                        >
                          <button
                            type="button"
                            role="radio"
                            aria-checked={isActive}
                            data-testid={`fleet-payment-policy-${opt.value}`}
                            onClick={() => setPaymentPolicy(opt.value)}
                            className="min-h-[44px] w-full px-2.5 py-2 text-left cursor-pointer"
                          >
                            <span className="block text-[11.5px] font-bold leading-tight text-[var(--ps-text)]">
                              {opt.label}
                            </span>
                            <span className="mt-0.5 block text-[10px] leading-snug text-[var(--ps-text-muted)]">
                              {opt.description}
                            </span>
                          </button>

                          {isActive && opt.value === 'fixed_token_plus_cash' && (
                            <div className="border-t border-[var(--ps-accent)]/25 px-2.5 py-2 space-y-1">
                              <label
                                htmlFor="fleet-fixed-token-input"
                                className="block text-[10.5px] font-semibold text-[var(--ps-text-muted)]"
                              >
                                Fixed Token (₹) *
                              </label>
                              <input
                                id="fleet-fixed-token-input"
                                data-testid="fleet-fixed-token-input"
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={5000}
                                value={fixedTokenInr}
                                onBlur={() => markTouched('fixedTokenInr')}
                                onChange={(e) => {
                                  setFixedTokenInr(e.target.value);
                                  markTouched('fixedTokenInr');
                                }}
                                className="min-h-[40px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                              />
                              {showFieldError('fares', 'fixedTokenInr') && (
                                <p
                                  data-field-error="true"
                                  className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400"
                                >
                                  {showFieldError('fares', 'fixedTokenInr')}
                                </p>
                              )}
                            </div>
                          )}

                          {isActive && opt.value === 'percentage_escrow' && (
                            <div className="border-t border-[var(--ps-accent)]/25 px-2.5 py-2 space-y-1">
                              <label
                                htmlFor="fleet-advance-percent-input"
                                className="block text-[10.5px] font-semibold text-[var(--ps-text-muted)]"
                              >
                                Advance (%) *
                              </label>
                              <input
                                id="fleet-advance-percent-input"
                                data-testid="fleet-advance-percent-input"
                                type="number"
                                inputMode="numeric"
                                min={5}
                                max={100}
                                value={advancePercent}
                                onBlur={() => markTouched('advancePercent')}
                                onChange={(e) => {
                                  setAdvancePercent(e.target.value);
                                  markTouched('advancePercent');
                                }}
                                className="min-h-[40px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                              />
                              <span className="block text-[10px] text-[var(--ps-text-muted)]">
                                Protected UPI until completion.
                              </span>
                              {showFieldError('fares', 'advancePercent') && (
                                <p
                                  data-field-error="true"
                                  className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400"
                                >
                                  {showFieldError('fares', 'advancePercent')}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Upgraded 3-State 2D Seat Matrix Builder (for Intercity Scheduled or Both) */}
                {(unifiedMode === 'intercity_scheduled' || unifiedMode === 'both') && (
                  <div data-testid="fleet-seat-matrix-section" className="space-y-2.5">
                    <SeatMatrixBuilder
                      mode="vehicle_layout"
                      pricingMode="per_seat"
                      onPricingModeChange={() => {}}
                      rows={seatMatrixModel.rows}
                      cols={seatMatrixModel.cols}
                      cells={seatMatrixModel.cells}
                      baseFareInr={0}
                      canUseSeatBuilder={canUseSeatBuilder}
                      showPerSeatPrice={false}
                      hideModeSwitcher
                      externalError={
                        seatMatrixDupes.length > 0
                          ? `Duplicate seat name(s): ${seatMatrixDupes.join(', ')}`
                          : showFieldError('fares', 'seatMatrix')
                      }
                      onMatrixChange={(next) => {
                        const converted = matrixCellsToSeatLayout(
                          next.rows,
                          next.cols,
                          next.cells,
                          'custom'
                        );
                        setSeatLayout(converted);
                        if (next.activeSeatCount > 0) {
                          setTotalSeats(String(next.activeSeatCount));
                        }
                        markTouched('seatMatrix');
                      }}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px] text-[var(--ps-text-muted)]">
                      <span>
                        Manage routes, stop fares &amp; departures inside{' '}
                        <strong className="text-[var(--ps-text)]">
                          Routes &amp; Departures
                        </strong>.
                      </span>
                      {selectedListingId !== 'new' && (
                        <button
                          type="button"
                          onClick={() => {
                            closeVehicleModal();
                            setInnerTab('routes');
                          }}
                          className="font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                        >
                          Open Routes →
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Charter / Hire Rates & Labeled Fixed Routes (hidden in Intercity Scheduled per-seat mode) */}
                {(unifiedMode === 'local_charter' || unifiedMode === 'both') && (
                  <div
                    data-testid="fleet-charter-rates-section"
                    className="space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5"
                  >
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {unifiedMode === 'local_charter' && (
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                            Total Seats
                          </label>
                          <input
                            aria-label="Total Seats"
                            type="number"
                            min={1}
                            max={60}
                            value={totalSeats}
                            onChange={(e) => setTotalSeats(e.target.value)}
                            className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                          />
                        </div>
                      )}
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                          Hourly Rate (₹)
                        </label>
                        <input
                          aria-label="Hourly Rate (₹)"
                          type="number"
                          min={0}
                          value={rateHourly}
                          onChange={(e) => setRateHourly(e.target.value)}
                          placeholder="e.g. 300"
                          className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                          Daily Charter (₹)
                        </label>
                        <input
                          aria-label="Daily Charter (₹)"
                          type="number"
                          min={0}
                          value={rateDaily}
                          onChange={(e) => setRateDaily(e.target.value)}
                          placeholder="e.g. 3500"
                          className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                          Per-Km Rate (₹)
                        </label>
                        <input
                          aria-label="Per-Km Rate (₹)"
                          type="number"
                          min={0}
                          value={ratePerKm}
                          onChange={(e) => setRatePerKm(e.target.value)}
                          placeholder="e.g. 22"
                          className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                        />
                      </div>
                    </div>
                    {showFieldError('fares', 'rates') && (
                      <p
                        data-field-error="true"
                        className="text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                      >
                        {showFieldError('fares', 'rates')}
                      </p>
                    )}

                    {/* Properly Labeled Fixed Flat-Rate Routes */}
                    <div className="space-y-2 border-t border-[var(--ps-border)] pt-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[var(--ps-text)]">
                          Fixed Routes ({fixedRoutes.length})
                        </span>
                        <span className="text-[10.5px] text-[var(--ps-text-muted)]">
                          Optional flat point-to-point fares
                        </span>
                      </div>

                      {fixedRoutes.length > 0 && (
                        <div className="space-y-1.5">
                          {fixedRoutes.map((r, idx) => (
                            <div
                              key={`${r.origin}-${r.destination}-${idx}`}
                              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1.5 text-xs"
                            >
                              <span className="font-semibold text-[var(--ps-text)] truncate">
                                {r.origin} ↔ {r.destination}
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-mono font-bold tabular-nums text-[var(--ps-accent)]">
                                  ₹{r.fare_inr}
                                  {r.full_vehicle_fare_inr
                                    ? ` · Charter ₹${r.full_vehicle_fare_inr}`
                                    : ''}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setFixedRoutes((prev) =>
                                      prev.filter((_, i) => i !== idx)
                                    )
                                  }
                                  className="inline-flex h-8 w-8 items-center justify-center text-rose-500 hover:text-rose-600 cursor-pointer"
                                  aria-label="Remove route"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
                        <div>
                          <label className="mb-1 block text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                            From
                          </label>
                          <input
                            type="text"
                            value={routeOrigin}
                            onChange={(e) => setRouteOrigin(e.target.value)}
                            placeholder={originHubName || 'Origin'}
                            className="min-h-[44px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                            To
                          </label>
                          <input
                            type="text"
                            value={routeDest}
                            onChange={(e) => setRouteDest(e.target.value)}
                            placeholder="Destination"
                            className="min-h-[44px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                            Departure (Opt.)
                          </label>
                          <input
                            type="text"
                            value={routeDepartureTime}
                            onChange={(e) => setRouteDepartureTime(e.target.value)}
                            placeholder="06:30 AM"
                            className="min-h-[44px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                            Flat Charter ₹
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={routeFullFare}
                            onChange={(e) => setRouteFullFare(e.target.value)}
                            placeholder="3200"
                            className="min-h-[44px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 font-mono text-xs"
                          />
                        </div>
                        {unifiedMode === 'both' && (
                          <div>
                            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                              Per-Seat Fare ₹
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={routeFare}
                              onChange={(e) => setRouteFare(e.target.value)}
                              placeholder="350"
                              className="min-h-[44px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 font-mono text-xs"
                            />
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={handleAddFixedRoute}
                          className={`inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer ${
                            unifiedMode === 'both' ? 'col-span-2 sm:col-span-1' : 'col-span-2'
                          }`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ===================================================== */}
            {/* STEP 4: MEDIA & FEATURES                              */}
            {/* ===================================================== */}
            {modalStep === 'media' && (
              <div data-testid="vehicle-step-panel-media" className="space-y-4">
                {/* Cover Photo + Gallery Quota */}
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
                      setImageUrls((prev) =>
                        [nextUrl, ...prev].slice(0, maxGalleryPhotos)
                      );
                    }
                  }}
                />

                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-[var(--ps-text)]">
                      Vehicle Photos ({imageUrls.length + stagedGallery.items.length} / {maxGalleryPhotos})
                    </span>
                    <label
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold ${
                        imageUrls.length + stagedGallery.items.length >= maxGalleryPhotos
                          ? 'cursor-not-allowed border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] opacity-60'
                          : 'cursor-pointer bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      }`}
                    >
                      {isUploadingMedia ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ImagePlus className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {imageUrls.length + stagedGallery.items.length >= maxGalleryPhotos
                          ? 'Quota Full'
                          : 'Add Photos'}
                      </span>
                      <input
                        type="file"
                        data-testid="fleet-gallery-file-input"
                        multiple
                        accept="image/jpeg,image/png,image/webp"
                        disabled={
                          imageUrls.length + stagedGallery.items.length >= maxGalleryPhotos
                        }
                        className="hidden"
                        onChange={(e) => {
                          handleStageVehicleMedia(e.target.files, 'gallery');
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                  {(imageUrls.length > 0 || stagedGallery.items.length > 0) && (
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {imageUrls.map((url, idx) => (
                        <div
                          key={`${url}-${idx}`}
                          className="relative h-16 w-24 shrink-0 overflow-hidden rounded-xl border border-[var(--ps-border)]"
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
                              setImageUrls((prev) => prev.filter((_, i) => i !== idx))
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
                          className="relative h-16 w-24 shrink-0 overflow-hidden rounded-xl border border-[var(--ps-accent)]/60"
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
                  {showFieldError('media', 'gallery') && (
                    <p
                      data-field-error="true"
                      className="text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                    >
                      {showFieldError('media', 'gallery')}
                    </p>
                  )}
                </div>

                {/* Real Interactive 360° Interior Tour Preview & Manager */}
                <Vehicle360PreviewPanel
                  scenes={panoramaScenes}
                  maxScenes={max360Views}
                  isUploading={stagedPanorama.isUploading}
                  onSelectFiles={(files) => handleStageVehicleMedia(files, 'panorama')}
                  onRenameScene={(id, nextTitle) => {
                    setPanoramaSceneTitles((prev) => ({ ...prev, [id]: nextTitle }));
                  }}
                  onSetPrimary={(id) => {
                    if (!id.startsWith('saved:')) return;
                    const targetUrl = id.slice('saved:'.length);
                    const allSaved = Array.from(
                      new Set(
                        [panoramaUrl.trim(), ...extraPanoramaUrls.map((u) => u.trim())].filter(
                          Boolean
                        )
                      )
                    );
                    const nextRest = allSaved.filter((u) => u !== targetUrl);
                    setPanoramaUrl(targetUrl);
                    setExtraPanoramaUrls(nextRest);
                  }}
                  onRemoveScene={(scene) => {
                    if (scene.isStaged && scene.stagedId) {
                      stagedPanorama.removeItem(scene.stagedId);
                      return;
                    }
                    const targetUrl = scene.url;
                    if (panoramaUrl.trim() === targetUrl) {
                      const [nextPrimary, ...rest] = extraPanoramaUrls;
                      setPanoramaUrl(nextPrimary || '');
                      setExtraPanoramaUrls(rest);
                    } else {
                      setExtraPanoramaUrls((prev) => prev.filter((u) => u !== targetUrl));
                    }
                  }}
                />
                {showFieldError('media', 'panoramas') && (
                  <p
                    data-field-error="true"
                    className="text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                  >
                    {showFieldError('media', 'panoramas')}
                  </p>
                )}

                {/* Vehicle Features */}
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2">
                  <span className="text-xs font-extrabold text-[var(--ps-text)]">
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
                          className={`min-h-[36px] rounded-lg border px-2.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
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
                        className="min-h-[36px] w-28 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-[11px]"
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
                        className="inline-flex min-h-[36px] items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-semibold cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                </div>

                {/* Standalone Vehicle QR & Share Card (zero storefront contradiction!) */}
                <div
                  data-testid="fleet-vehicle-qr-card"
                  className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5"
                >
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--ps-text)]">
                    <QrCode className="h-4 w-4 text-[var(--ps-accent)]" />
                    <span>Vehicle QR &amp; Share Card</span>
                  </div>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Share a direct QR booking card for this vehicle so passengers can view seats, photos, and book instantly.
                  </p>
                  {selectedListingId !== 'new' ? (
                    <button
                      type="button"
                      data-testid="fleet-vehicle-qr-share-btn"
                      onClick={() => setShareSheetVehicleOpen(true)}
                      className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-4 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/18 cursor-pointer"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      <span>Share / Download Vehicle QR Card</span>
                    </button>
                  ) : (
                    <p className="rounded-lg border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-[11px] text-[var(--ps-text-muted)]">
                      Publish this vehicle first to generate its scannable Vehicle QR &amp; Share Card.
                    </p>
                  )}
                </div>

                {/* Pick N Drop local trip enlistment bridge */}
                {(() => {
                  const vt = vehicleTypes.find((t) => t.id === vehicleTypeId);
                  const pndTier = matchPndTierForVehicle(
                    (vt as { slug?: string | null } | undefined)?.slug,
                    (vt as { name?: string | null } | undefined)?.name ||
                      `${title} ${vehicleCategory === 'intercity_bolero' ? 'bolero' : ''} ${vehicleCategory === 'intercity_sumo' ? 'sumo' : ''}`,
                    vehicleCategory
                  );
                  if (isBusCategory) {
                    return (
                      <p
                        data-testid="fleet-pnd-bridge-excluded"
                        className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px] text-[var(--ps-text-muted)]"
                      >
                        Intercity buses run on fixed routes and are not part of on-demand Pick N Drop trips.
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
                              Use this vehicle for on-demand local rides, parcels &amp; LPG runs when it isn’t booked.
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
            )}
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
            <div className="space-y-4">
              {!lockedVehicleId && (
                <OwnerRouteLibraryPanel
                  ownerId={authUserId || null}
                  refreshNonce={routesRefreshNonce}
                  onCountChange={setRouteLibraryCount}
                  vehicles={myListings.map((l) => ({
                    id: l.id,
                    title: l.title,
                    vehicle_reg_no: l.vehicle_reg_no || null,
                    total_seats: l.total_seats || 4,
                  }))}
                />
              )}
              {lockedVehicleId &&
                (() => {
                  const activeVehicle = myListings.find((l) => l.id === lockedVehicleId);
                  if (!activeVehicle) return null;
                  return (
                    <OwnerBusRoutesManager
                      vehicleListingId={activeVehicle.id}
                      listingId={activeVehicle.linked_listing_id || null}
                      listingTitle={activeVehicle.title}
                      hubId={activeVehicle.origin_hub_id || activeHub?.id || null}
                      canUseSeatBuilder={canUseSeatBuilder}
                      fleetRoutesEnabled={true}
                      fleetRoutesLimit={null}
                      hideHeaderRefresh={viewMode === 'both'}
                      refreshTrigger={routesRefreshNonce}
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
          {/* Charter Bookings & Availability Section */}
          <section className="space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 border-b border-[var(--ps-border)] pb-3">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-[var(--ps-text)]">
                  Charter &amp; Hire Bookings ({bookings.length})
                </h2>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Scan the customer&apos;s Charter Pass QR at pickup, then verify the End OTP on dropoff.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {charterEligibleListings.length > 0 ? (
                  <button
                    type="button"
                    data-testid="fleet-open-block-modal-btn"
                    onClick={handleOpenBlockModal}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                  >
                    <CalendarOff className="h-3.5 w-3.5 shrink-0" />
                    <span>+ Block Busy Dates</span>
                  </button>
                ) : myListings.length > 0 && viewMode === 'both' ? (
                  <button
                    type="button"
                    onClick={() => setInnerTab('routes')}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)] px-3.5 text-xs font-bold text-[var(--ps-accent)] hover:opacity-90 cursor-pointer"
                  >
                    <Route className="h-3.5 w-3.5 shrink-0" />
                    <span>Routes &amp; 2D Seat Matrix →</span>
                  </button>
                ) : null}
                <DeskScannerButton label="Scan pass" mode="continuous" accept={['booking_pass']} testId="fleet-scan-pass-btn" />
              </div>
            </div>

            {/* Compact Active Calendar Blocks List (when any exist) */}
            {blocks.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/70 p-3">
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
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--ps-text)] truncate">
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
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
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

            {bookings.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-[var(--ps-text-muted)]">
                No charter or hire bookings yet.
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

      <FormModal
        isOpen={isBlockModalOpen}
        onClose={() => {
          if (busyKey !== 'add-block') setIsBlockModalOpen(false);
        }}
        title="Block Busy Dates"
        subtitle="Block offline charter trips, servicing, or personal days so customers cannot double-book."
        isDirty={Boolean(blockNotes.trim() || blockOfflinePayment.method !== 'just_block')}
        hideDirtyBadge
        isValid={
          charterEligibleListings.length > 0 &&
          !Number.isNaN(new Date(blockStart).getTime()) &&
          !Number.isNaN(new Date(blockEnd).getTime()) &&
          new Date(blockEnd) > new Date(blockStart)
        }
        validationSummary={
          new Date(blockEnd) <= new Date(blockStart)
            ? ['End date/time must be strictly after start date/time.']
            : charterEligibleListings.length === 0
              ? ['Add a charter/hire vehicle (Full Vehicle or Both) first.']
              : []
        }
        onSubmit={handleAddBlock}
        submitLabel="Block Dates"
        confirmSubmitTitle="Block Busy Dates?"
        confirmSubmitDescription="This marks the selected charter vehicle unavailable during this window on the public booking calendar."
        footerNote="Only Full Vehicle & Both charter vehicles appear here."
        isSubmitting={busyKey === 'add-block'}
        successToastMessage={false}
        maxWidthClassName="max-w-lg"
      >
        <div className="space-y-3 text-xs" data-testid="block-busy-dates-modal-body">
          {blockVehicleOptions.length > 0 && (
            <CustomSelectModal
              label="Charter Vehicle *"
              options={blockVehicleOptions}
              value={
                charterEligibleListings.some((v) => v.id === blockListingId)
                  ? blockListingId
                  : charterEligibleListings[0]?.id || ''
              }
              onChange={setBlockListingId}
              testId="block-vehicle-select"
            />
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <CustomDateTimeInput
              label="Start Date & Time *"
              mode="datetime"
              value={blockStart}
              onChange={(val) => setBlockStart(val)}
              clearable={false}
              testId="fleet-block-start"
            />
            <CustomDateTimeInput
              label="End Date & Time *"
              mode="datetime"
              value={blockEnd}
              onChange={(val) => setBlockEnd(val)}
              clearable={false}
              testId="fleet-block-end"
            />
          </div>

          <CustomSelectModal
            label="Reason *"
            options={BLOCK_REASON_OPTIONS}
            value={blockReason}
            onChange={(v) =>
              setBlockReason(v as 'offline_booking' | 'maintenance' | 'personal')
            }
            testId="block-reason-select"
          />

          {blockReason === 'offline_booking' && (
            <OfflinePaymentStrip
              value={blockOfflinePayment}
              onChange={setBlockOfflinePayment}
              compact
              testIdPrefix="fleet-block-offline-pay"
            />
          )}

          <div>
            <label
              htmlFor="fleet-block-notes"
              className="mb-1 block font-bold text-[var(--ps-text-muted)]"
            >
              Note (Optional)
            </label>
            <input
              id="fleet-block-notes"
              type="text"
              value={blockNotes}
              onChange={(e) => setBlockNotes(e.target.value)}
              placeholder="e.g. Imphal airport pickup for Pu Thang"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
            />
          </div>
        </div>
      </FormModal>

      {confirmDialog}

      <ShareSheetModal
        isOpen={shareSheetVehicleOpen && selectedListingId !== 'new'}
        payload={
          shareSheetVehicleOpen && selectedListingId !== 'new'
            ? normalizeSharePayload({
                title: title.trim() || 'Vehicle Booking',
                text: `${effectiveStandLocality || originHubName || 'DD oodle'} · ${totalSeats} seats`,
                categoryLabel: 'Vehicle Booking',
                locality: effectiveStandLocality || originHubName || undefined,
                url:
                  typeof window !== 'undefined'
                    ? `${window.location.origin}/vehicles/${encodeURIComponent(selectedListingId)}`
                    : `/vehicles/${encodeURIComponent(selectedListingId)}`,
                imageUrl: thumbnailUrl || imageUrls[0] || undefined,
              })
            : null
        }
        onClose={() => setShareSheetVehicleOpen(false)}
      />
    </div>
  );
}

export default VehicleFleetCalendarManager;
