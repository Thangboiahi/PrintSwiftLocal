'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { useHydrated } from '@/hooks/useHydrated';
import { getActiveModalLockCount, useModalLock } from '@/hooks/useModalLock';
import { PhoneInput } from '@/components/ui/PhoneInput';
import {
  AlertCircle,
  BadgeCheck,
  BedDouble,
  Bus,
  CalendarDays,
  CheckCircle2,
  Clock,
  CreditCard,
  Edit3,
  Eye,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Trophy,
  Unlock,
  Wallet,
  X,
} from 'lucide-react';
import { UniversalPaymentModal } from '@/components/payments/UniversalPaymentModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { FormModal } from '@/components/ui/FormModal';
import { ItemRefundPolicyField } from '@/components/commerce/ItemRefundPolicyField';
import {
  ResponsiveTableScroll,
  WorkspaceTableToolbar,
} from '@/components/ui/ResponsiveTableWrapper';
import {
  ScrollableTabRail,
  type ScrollableTabItem,
} from '@/components/workspaces/superadmin/ScrollableTabRail';
import { OwnerBusRoutesManager } from '@/components/workspaces/bookings/OwnerBusRoutesManager';
import { HostedEventConsentCard } from '@/components/events/HostedEventConsentCard';
import { PartnerVehiclesBoard } from '@/components/vehicles/PartnerVehiclesBoard';
import {
  OfflinePaymentStrip,
  type OfflinePaymentValue,
} from '@/components/payments/OfflinePaymentStrip';
import { PaidOfflineButton } from '@/components/payments/PaidOfflineButton';
import { TwoBucketLedgerStrip } from '@/components/payments/TwoBucketLedgerStrip';
import {
  LockedBookingSubModulesNote,
  StudyDeskConfigSection,
  countResourcesByBookingModule,
  createDefaultStudyDeskConfig,
  getAllowedAndLockedResourceTypes,
  getSubModuleQuotaStatus,
  hasAnyAvailableResourceCapacity,
  hydrateStudyDeskConfig,
  isTurfStyleResourceType,
  loadStudyDeskConfigCache,
  resolveResourceTypeSubModule,
  saveStudyDeskConfigCache,
  type StudyDeskConfig,
} from '@/components/workspaces/bookings/booking-submodule-helpers';
import {
  BOOKING_SUB_MODULE_KEYS_CAP,
  resolveBookingSubModules,
  type BookingSubModuleKey,
  type CapabilityEntitlementsInput,
} from '@/lib/listings/resolve-capabilities';
import { BOOKING_SUB_MODULE_META } from '@/lib/subscriptions/plan-form-serializer';
import {
  ConsoleLivePreviewModal,
  type ConsolePreviewBookingResource,
} from '@/components/workspaces/shared/ConsoleLivePreviewModal';
import {
  QuickImageUploadField,
  discardUploadedTempPaths,
  uploadQuickImageFile,
} from '@/components/workspaces/shared/QuickImageUploadField';
import { useAuth } from '@/lib/store';
import {
  BOOKING_UNIT_FULL_LABELS,
  formatBookingInr,
  formatIstDateTime,
  getAmenityLabel,
  getBookingUnitShortLabel,
  getTodayIstYmd,
  HOTEL_STAY_TYPE_LABELS,
} from '@/lib/bookings/client-helpers';
import {
  LISTING_BOOKING_MODE_OPTIONS,
  TURF_RESOURCE_TYPES,
  TURF_SURFACE_OPTIONS,
  TURF_TEAM_SIZE_OPTIONS,
  type ListingBookingMode,
} from '@/lib/bookings/bus-types';
import { WEEKDAY_SHORT } from '@/lib/bookings/closed-days';
import type {
  BookingUnit,
  HotelAmenities,
  HotelStayType,
  ListingBookingResource,
  ListingHotelProfile,
  PaymentPolicyMode,
  ResourceAddon,
  ResourceBooking,
  ResourceVertical,
  SlotPricingRule,
} from '@/lib/bookings/types';

const QrKitStudioModal = dynamic(
  () =>
    import('@/components/scanner/QrKitStudioModal').then(
      (m) => m.QrKitStudioModal
    ),
  { ssr: false }
);

const SPORT_TYPE_OPTIONS: CustomSelectOption[] = [
  { value: 'futsal_5v5', label: 'Futsal 5v5' },
  { value: 'football_7v7', label: 'Football 7v7 / Full Turf' },
  { value: 'volleyball', label: 'Volleyball Court' },
  { value: 'badminton', label: 'Badminton / Indoor Court' },
  { value: 'box_cricket', label: 'Box Cricket' },
  { value: 'basketball', label: 'Basketball Court' },
  { value: 'multi_sport', label: 'Multi-Sport Arena' },
];

const PAYMENT_POLICY_OPTIONS: CustomSelectOption[] = [
  { value: 'deposit_upi', label: 'Advance % via Protected UPI' },
  { value: 'full_prepaid_upi', label: '100% Prepaid Protected UPI' },
  { value: 'pay_at_venue', label: 'Pay at Venue (Direct Counter)' },
];
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import type { PaymentIntentRecord } from '@/lib/payments/types';
import { getLimit } from '@/lib/subscriptions/feature-catalog';
import { useEffectiveEntitlements } from '@/lib/subscriptions/useEffectiveEntitlements';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { bindSavedEntityImage } from '@/lib/supabase/storage';
import { guardWrite } from '@/lib/supabase/write-guard';

export interface BookingManagerListingRef {
  id: string;
  title: string;
  locality?: string;
  hubId?: string | null;
  listingVertical?: string | null;
}

export interface OwnerBookingManagerProps {
  listings: BookingManagerListingRef[];
  activeListingId?: string;
  isStaffMode?: boolean;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

type BookingSubTab = 'live_desk' | 'setup' | 'bus_routes' | 'settlements';
type DeskStatusFilter =
  | 'all'
  | 'confirmed'
  | 'checked_in'
  | 'blocked'
  | 'pending_payment'
  | 'closed';
type SettlementStatusFilter =
  | 'all'
  | 'locked'
  | 'eligible'
  | 'settled'
  | 'reversed';

interface SubscriptionPlanRow {
  id: string;
  slug: string;
  name: string;
  price_inr: number;
  duration_days: number;
  plan_scope: string;
}

interface HydratedBookingRow extends ResourceBooking {
  resourceName: string;
}

interface BookingSettlementRow {
  id: string;
  resource_booking_id: string | null;
  gross_amount_inr: number;
  platform_fee_inr: number;
  net_payout_inr: number;
  status: string;
  payout_reference: string | null;
  settled_at: string | null;
  created_at: string;
  booking_code: string;
}

const BOOKING_UNIT_OPTIONS: CustomSelectOption[] = (
  Object.entries(BOOKING_UNIT_FULL_LABELS) as Array<[BookingUnit, string]>
).map(([value, label]) => ({ value, label }));

const STAY_TYPE_OPTIONS: CustomSelectOption[] = (
  Object.entries(HOTEL_STAY_TYPE_LABELS) as Array<[HotelStayType, string]>
).map(([value, label]) => ({ value, label }));

const AMENITY_KEYS: ReadonlyArray<string> = [
  'wifi',
  'hot_water',
  'parking',
  'power_backup',
  'ac',
  'heater',
  'in_house_kitchen',
  'early_checkin',
];

function getStatusBadge(status: string): { label: string; cls: string } {
  switch (status) {
    case 'confirmed':
      return {
        label: 'Confirmed',
        cls: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300',
      };
    case 'checked_in':
      return {
        label: 'Checked In',
        cls: 'border-sky-500/35 bg-sky-500/12 text-sky-800 dark:text-sky-300',
      };
    case 'blocked':
      return {
        label: 'Walk-In Block',
        cls: 'border-indigo-500/35 bg-indigo-500/12 text-indigo-800 dark:text-indigo-300',
      };
    case 'pending_payment':
      return {
        label: 'Pending Pay',
        cls: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
      };
    case 'completed':
      return {
        label: 'Completed',
        cls: 'border-slate-400/40 bg-slate-500/10 text-slate-700 dark:text-slate-300',
      };
    case 'cancelled':
    case 'no_show':
      return {
        label: status === 'no_show' ? 'No Show' : 'Cancelled',
        cls: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      };
    default:
      return {
        label: status.replace(/_/g, ' '),
        cls: 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]',
      };
  }
}

export function OwnerBookingManager({
  listings,
  activeListingId,
  isStaffMode = false,
  onNotice,
}: OwnerBookingManagerProps) {
  const isHydrated = useHydrated();
  const { setStatus } = useAppStatus();
  const { user } = useAuth();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [selectedListingId, setSelectedListingId] = useState<string>(
    activeListingId || listings[0]?.id || ''
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (activeListingId && listings.some((l) => l.id === activeListingId)) {
        setSelectedListingId(activeListingId);
      } else if (
        listings.length > 0 &&
        !listings.some((l) => l.id === selectedListingId)
      ) {
        setSelectedListingId(listings[0].id);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeListingId, listings, selectedListingId]);

  const selectedListing = useMemo(
    () => listings.find((l) => l.id === selectedListingId) || listings[0] || null,
    [listings, selectedListingId]
  );
  const [previewResource, setPreviewResource] =
    useState<ConsolePreviewBookingResource | null>(null);

  const { entitlements } = useEffectiveEntitlements(
    user?.id,
    selectedListing?.id || null
  );
  const isSuperAdminBypass = Boolean(entitlements?.is_super_admin_bypass);
  const currentUserId = user?.id ?? null;

  // v38d: delegated booking staff may edit rooms / spaces (listing_booking_resources)
  // only when the DB operator rule allows it. `is_booking_operator_for` is the exact
  // RLS predicate on listing_booking_resources (super_admin OR owner OR active
  // staff grant with the `booking_checkin` scope on a live parent listing), so the
  // UI never offers an editor that RLS would refuse. Owners are unaffected.
  const [staffResourceAccess, setStaffResourceAccess] = useState<{
    listingId: string;
    allowed: boolean;
  } | null>(null);
  const [listingOwnerId, setListingOwnerId] = useState<{
    listingId: string;
    ownerId: string;
  } | null>(null);
  const staffCanEditResources = Boolean(
    isStaffMode &&
      selectedListing?.id &&
      staffResourceAccess?.listingId === selectedListing.id &&
      staffResourceAccess.allowed
  );
  const canEditResources = !isStaffMode || staffCanEditResources;

  useEffect(() => {
    if (!isStaffMode || !selectedListing?.id || !isSupabaseConfigured()) return;
    let active = true;
    const listingId = selectedListing.id;
    void (async () => {
      try {
        const [operatorRes, ownerRes] = await Promise.all([
          supabase.rpc('is_booking_operator_for', { p_listing_id: listingId }),
          supabase
            .from('listings')
            .select('owner_id')
            .eq('id', listingId)
            .maybeSingle(),
        ]);
        if (!active) return;
        setStaffResourceAccess({
          listingId,
          allowed: !operatorRes.error && operatorRes.data === true,
        });
        const ownerId = (ownerRes.data as { owner_id?: string | null } | null)
          ?.owner_id;
        setListingOwnerId(ownerId ? { listingId, ownerId: String(ownerId) } : null);
      } catch {
        if (active) setStaffResourceAccess({ listingId, allowed: false });
      }
    })();
    return () => {
      active = false;
    };
  }, [isStaffMode, selectedListing?.id]);

  // Staff inherit the parent owner's resource quota (never the staff member's own plan).
  const {
    entitlements: parentOwnerEntitlements,
    loading: parentOwnerEntitlementsLoading,
    limit: parentOwnerLimit,
  } = useEffectiveEntitlements(
    isStaffMode && listingOwnerId?.listingId === selectedListing?.id
      ? listingOwnerId?.ownerId
      : null,
    isStaffMode ? selectedListing?.id || null : null
  );
  // Staff quota state: never fall back to the catalog default while the parent
  // owner's entitlements are unresolved. 'unavailable' = owner could not be
  // resolved for this listing (fail closed: Add stays disabled).
  const staffOwnerLookupDone = Boolean(
    isStaffMode &&
      selectedListing?.id &&
      staffResourceAccess?.listingId === selectedListing.id
  );
  const staffOwnerKnown = Boolean(
    isStaffMode &&
      selectedListing?.id &&
      listingOwnerId?.listingId === selectedListing.id
  );
  const staffQuotaState: 'ready' | 'loading' | 'unavailable' = !isStaffMode
    ? 'ready'
    : staffOwnerLookupDone && !staffOwnerKnown
      ? 'unavailable'
      : !staffOwnerKnown ||
          parentOwnerEntitlementsLoading ||
          parentOwnerEntitlements === null
        ? 'loading'
        : 'ready';

  const [subTab, setSubTab] = useState<BookingSubTab>('live_desk');
  const effectiveSubTab: BookingSubTab = isStaffMode
    ? subTab === 'bus_routes'
      ? 'bus_routes'
      : subTab === 'setup' && staffCanEditResources
        ? 'setup'
        : 'live_desk'
    : subTab;

  // Data state
  const [isLoading, setIsLoading] = useState(false);
  const [cancelBookingTarget, setCancelBookingTarget] =
    useState<HydratedBookingRow | null>(null);
  const [cancelBookingReason, setCancelBookingReason] = useState('');
  const [cancelBookingTouched, setCancelBookingTouched] = useState(false);
  const [cancelBookingSubmitted, setCancelBookingSubmitted] = useState(false);
  const [resources, setResources] = useState<ListingBookingResource[]>([]);
  const [hotelProfile, setHotelProfile] = useState<ListingHotelProfile | null>(
    null
  );
  const [bookings, setBookings] = useState<HydratedBookingRow[]>([]);
  const [settlements, setSettlements] = useState<BookingSettlementRow[]>([]);
  const [hasEntitlement, setHasEntitlement] = useState<boolean>(true);
  const [planGates, setPlanGates] = useState<{
    canAcceptBookings: boolean;
    canUseSeatBuilder: boolean;
    maxBookableResources: number | null;
    planName: string;
    rawEntitlements?: Record<string, unknown> | null;
    rawFeatures?: Record<string, unknown> | null;
    rawLimits?: Record<string, unknown> | null;
  }>({
    canAcceptBookings: true,
    canUseSeatBuilder: true,
    maxBookableResources: null,
    planName: 'Active Plan',
    rawEntitlements: null,
    rawFeatures: null,
    rawLimits: null,
  });
  const [upgradePlans, setUpgradePlans] = useState<SubscriptionPlanRow[]>([]);
  const [listingBookingEnabled, setListingBookingEnabled] = useState<boolean>(true);
  const [listingBookingMode, setListingBookingMode] =
    useState<ListingBookingMode>('slot_hourly');
  const [isSavingBookingMode, setIsSavingBookingMode] = useState(false);

  // Listing switcher modal
  const [isListingPickerOpen, setIsListingPickerOpen] = useState(false);

  // Payment modal for Pro subscription upgrade
  const [upgradeIntent, setUpgradeIntent] =
    useState<PaymentIntentRecord | null>(null);
  const [upgradePlanLabel, setUpgradePlanLabel] = useState('');
  const [isStartingUpgrade, setIsStartingUpgrade] = useState<string | null>(
    null
  );

  // Sub-Tab 1: Live Desk filters & inline OTP state
  const [deskSearch, setDeskSearch] = useState('');
  const [deskStatusFilter, setDeskStatusFilter] =
    useState<DeskStatusFilter>('all');
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [balanceChecked, setBalanceChecked] = useState<Record<string, boolean>>(
    {}
  );
  const [balanceMethods, setBalanceMethods] = useState<
    Record<string, 'cash' | 'counter_upi'>
  >({});
  const [isPosterModalOpen, setIsPosterModalOpen] = useState(false);
  const [posterInitialResourceId, setPosterInitialResourceId] = useState<string | null>(null);
  const [busyBookingId, setBusyBookingId] = useState<string | null>(null);

  // Walk-In Block Modal (z-[90])
  const [isWalkInOpen, setIsWalkInOpen] = useState(false);
  const [isWalkInResourcePickerOpen, setIsWalkInResourcePickerOpen] =
    useState(false);
  const [walkInResourceId, setWalkInResourceId] = useState('');
  const [walkInStart, setWalkInStart] = useState(
    () => `${getTodayIstYmd()}T16:00`
  );
  const [walkInEnd, setWalkInEnd] = useState(() => `${getTodayIstYmd()}T17:00`);
  const [walkInUnits, setWalkInUnits] = useState('1');
  const [walkInGuestName, setWalkInGuestName] = useState('');
  const [walkInGuestPhone, setWalkInGuestPhone] = useState('');
  const [walkInNotes, setWalkInNotes] = useState('');
  const [walkInPay, setWalkInPay] = useState<OfflinePaymentValue>({
    method: 'just_block',
    amountPaid: '0',
    externalRef: '',
    notes: '',
  });
  const [walkInRepeat, setWalkInRepeat] = useState<'once' | 'daily' | 'weekly' | 'monthly'>('once');
  const [walkInRepeatCount, setWalkInRepeatCount] = useState('4');
  const [isSavingWalkIn, setIsSavingWalkIn] = useState(false);

  // Sub-Tab 2: Resource CRUD + Modal (z-[90])
  const [resourceSearch, setResourceSearch] = useState('');
  const [isResourceModalOpen, setIsResourceModalOpen] = useState(false);
  const [editingResourceId, setEditingResourceId] = useState<string | null>(
    null
  );
  const [isUnitPickerOpen, setIsUnitPickerOpen] = useState(false);
  const [resForm, setResForm] = useState<{
    name: string;
    description: string;
    booking_unit: BookingUnit;
    resource_type: string;
    sport_type: string;
    surface_type: string;
    team_size_label: string;
    slot_duration_mins: string;
    open_hour: string;
    close_hour: string;
    total_units: string;
    max_guests: string;
    base_rate_inr: string;
    peak_rate_inr: string;
    peak_start_hour: string;
    peak_end_hour: string;
    half_day_rate_inr: string;
    full_day_rate_inr: string;
    allowed_booking_units: BookingUnit[];
    slot_pricing_rules: SlotPricingRule[];
    payment_policy_mode: PaymentPolicyMode;
    advance_percent: string;
    floodlight_included: boolean;
    weekly_off_days: number[];
    blackout_dates: string[];
    cover_photo_url: string;
    is_active: boolean;
    addons: ResourceAddon[];
    use_custom_refund_policy: boolean;
    payment_refund_policy: string;
  }>({
    name: '',
    description: '',
    booking_unit: 'hourly',
    resource_type: 'turf_pitch',
    sport_type: 'futsal_5v5',
    surface_type: 'FIFA Artificial Grass',
    team_size_label: '5v5',
    slot_duration_mins: '60',
    open_hour: '6',
    close_hour: '22',
    total_units: '1',
    max_guests: '10',
    base_rate_inr: '800',
    peak_rate_inr: '',
    peak_start_hour: '18',
    peak_end_hour: '22',
    half_day_rate_inr: '',
    full_day_rate_inr: '',
    allowed_booking_units: ['hourly'],
    slot_pricing_rules: [],
    payment_policy_mode: 'deposit_upi',
    advance_percent: '30',
    floodlight_included: true,
    weekly_off_days: [],
    blackout_dates: [],
    cover_photo_url: '',
    is_active: true,
    addons: [],
    use_custom_refund_policy: false,
    payment_refund_policy: '',
  });
  const [isSavingResource, setIsSavingResource] = useState(false);
  const [resourceStagedFile, setResourceStagedFile] = useState<File | null>(null);
  const [studyDeskConfig, setStudyDeskConfig] = useState<StudyDeskConfig>(() =>
    createDefaultStudyDeskConfig(800)
  );

  // Sub-Tab 2: Hotel Profile Editor
  const [isStayTypePickerOpen, setIsStayTypePickerOpen] = useState(false);
  const [hotelForm, setHotelForm] = useState<{
    stay_type: HotelStayType;
    check_in_time: string;
    check_out_time: string;
    is_accepting_bookings: boolean;
    amenities: HotelAmenities;
    house_rules: string;
    cancellation_policy: string;
    id_requirement_note: string;
    advance_percent: string;
    shop_upi_id: string;
    shop_upi_name: string;
  }>({
    stay_type: 'hotel',
    check_in_time: '12:00 PM',
    check_out_time: '11:00 AM',
    is_accepting_bookings: true,
    amenities: {
      wifi: false,
      parking: false,
      hot_water: false,
      power_backup: false,
      ac: false,
      heater: false,
      in_house_kitchen: false,
      early_checkin: false,
    },
    house_rules: '',
    cancellation_policy:
      'Free cancellation up to 24 hours before check-in.',
    id_requirement_note: 'Valid Government Photo ID required at reception.',
    advance_percent: '30',
    shop_upi_id: '',
    shop_upi_name: '',
  });
  const [isSavingHotel, setIsSavingHotel] = useState(false);

  // Sub-Tab 3: Settlements filter
  const [settlementSearch, setSettlementSearch] = useState('');
  const [settlementFilter, setSettlementFilter] =
    useState<SettlementStatusFilter>('all');

  const isHotel: boolean = useMemo(() => {
    if (hotelProfile) return true;
    if (selectedListing?.listingVertical === 'hotel_stay') return true;
    return resources[0]?.resource_vertical === 'hotel_stay';
  }, [hotelProfile, selectedListing?.listingVertical, resources]);

  const activeVertical: ResourceVertical = isHotel
    ? 'hotel_stay'
    : 'booking_venue';

  const emitNotice = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      onNotice?.({ type, text });
      setStatus(type === 'info' ? 'idle' : type, text);
    },
    [onNotice, setStatus]
  );

  const loadWorkspaceData = useCallback(async () => {
    if (!selectedListing?.id || !isSupabaseConfigured()) return;
    setIsLoading(true);
    try {
      const verticalGuess: ResourceVertical =
        selectedListing.listingVertical === 'hotel_stay'
          ? 'hotel_stay'
          : 'booking_venue';

      const [resRows, hotelRes, bookRows, entRes, plansRes, settleRes, listingMetaRes] =
        await Promise.all([
          supabase
            .from('listing_booking_resources')
            .select('*')
            .eq('listing_id', selectedListing.id)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: true }),
          supabase
            .from('listing_hotel_profiles')
            .select('*')
            .eq('listing_id', selectedListing.id)
            .maybeSingle(),
          supabase
            .from('resource_bookings')
            .select('*')
            .eq('listing_id', selectedListing.id)
            .order('start_at', { ascending: false })
            .limit(120),
          supabase.rpc('has_active_booking_entitlement', {
            p_listing_id: selectedListing.id,
            p_vertical: verticalGuess,
          }),
          !isStaffMode
            ? supabase
                .from('subscription_plans')
                .select('id, slug, name, price_inr, duration_days, plan_scope')
                .in('plan_scope', [
                  'booking_pro',
                  'stay_pro',
                  'merchant_all_in_one',
                ])
                .eq('is_active', true)
                .order('price_inr', { ascending: true })
            : Promise.resolve({ data: null }),
          !isStaffMode
            ? supabase
                .from('merchant_settlements')
                .select('*')
                .eq('listing_id', selectedListing.id)
                .eq('settlement_source', 'resource_booking')
                .order('created_at', { ascending: false })
                .limit(100)
            : Promise.resolve({ data: null }),
          supabase
            .from('listings')
            .select('booking_enabled, booking_mode, listing_vertical')
            .eq('id', selectedListing.id)
            .maybeSingle(),
        ]);

      if (listingMetaRes && !listingMetaRes.error && listingMetaRes.data) {
        const meta = listingMetaRes.data as Record<string, unknown>;
        const rawMode = String(meta.booking_mode || '');
        const defaultMode: ListingBookingMode =
          meta.listing_vertical === 'hotel_stay' ? 'nightly_stay' : 'slot_hourly';
        const validModes: ListingBookingMode[] = [
          'none',
          'slot_hourly',
          'day_hall',
          'nightly_stay',
          'per_seat_matrix',
          'per_person',
          'appointment_slot',
        ];
        setListingBookingMode(
          validModes.includes(rawMode as ListingBookingMode)
            ? (rawMode as ListingBookingMode)
            : defaultMode
        );
        setListingBookingEnabled(
          typeof meta.booking_enabled === 'boolean'
            ? meta.booking_enabled
            : rawMode !== 'none'
        );
      }

      const normalizedResources: ListingBookingResource[] = (
        (resRows.data || []) as Array<Record<string, unknown>>
      ).map((r) => ({
        id: String(r.id),
        listing_id: String(r.listing_id),
        hub_id: String(r.hub_id || selectedListing.hubId || ''),
        resource_vertical:
          r.resource_vertical === 'hotel_stay' ? 'hotel_stay' : 'booking_venue',
        resource_type: r.resource_type ? String(r.resource_type) : undefined,
        sport_type: r.sport_type ? String(r.sport_type) : null,
        surface_type: r.surface_type ? String(r.surface_type) : null,
        team_size_label: r.team_size_label ? String(r.team_size_label) : null,
        slot_pricing_rules: Array.isArray(r.slot_pricing_rules)
          ? (r.slot_pricing_rules as SlotPricingRule[])
          : [],
        allowed_booking_units: Array.isArray(r.allowed_booking_units) && r.allowed_booking_units.length > 0
          ? (r.allowed_booking_units as BookingUnit[])
          : [(r.booking_unit as BookingUnit) || 'hourly'],
        half_day_rate_inr:
          r.half_day_rate_inr !== null && r.half_day_rate_inr !== undefined
            ? Number(r.half_day_rate_inr)
            : null,
        full_day_rate_inr:
          r.full_day_rate_inr !== null && r.full_day_rate_inr !== undefined
            ? Number(r.full_day_rate_inr)
            : null,
        floor_label: r.floor_label ? String(r.floor_label) : null,
        room_name: r.room_name ? String(r.room_name) : null,
        desk_amenities: Array.isArray(r.desk_amenities)
          ? (r.desk_amenities as string[])
          : [],
        seat_pricing_mode:
          r.seat_pricing_mode === 'per_desk' ? 'per_desk' : 'pool',
        seat_matrix_rows:
          typeof r.seat_matrix_rows === 'number' ? r.seat_matrix_rows : 4,
        seat_matrix_cols:
          typeof r.seat_matrix_cols === 'number' ? r.seat_matrix_cols : 5,
        seat_matrix_json: Array.isArray(r.seat_matrix_json)
          ? (r.seat_matrix_json as ListingBookingResource['seat_matrix_json'])
          : [],
        daily_rate_inr:
          r.daily_rate_inr !== null && r.daily_rate_inr !== undefined
            ? Number(r.daily_rate_inr)
            : null,
        weekly_rate_inr:
          r.weekly_rate_inr !== null && r.weekly_rate_inr !== undefined
            ? Number(r.weekly_rate_inr)
            : null,
        monthly_rate_inr:
          r.monthly_rate_inr !== null && r.monthly_rate_inr !== undefined
            ? Number(r.monthly_rate_inr)
            : null,
        payment_policy_mode:
          r.payment_policy_mode === 'pay_at_venue' ||
          r.payment_policy_mode === 'full_prepaid_upi' ||
          r.payment_policy_mode === 'deposit_upi'
            ? r.payment_policy_mode
            : Number(r.advance_percent ?? 30) <= 0
              ? 'pay_at_venue'
              : Number(r.advance_percent ?? 30) >= 100
                ? 'full_prepaid_upi'
                : 'deposit_upi',
        name: String(r.name || 'Space'),
        description: r.description ? String(r.description) : null,
        booking_unit: (r.booking_unit as BookingUnit) || 'hourly',
        slot_duration_mins: Number(r.slot_duration_mins || 60),
        open_hour: Number(r.open_hour ?? 6),
        close_hour: Number(r.close_hour ?? 22),
        total_units: Number(r.total_units || 1),
        max_guests: Number(r.max_guests || 10),
        base_rate_inr: Number(r.base_rate_inr || 0),
        peak_rate_inr:
          r.peak_rate_inr !== null && r.peak_rate_inr !== undefined
            ? Number(r.peak_rate_inr)
            : null,
        peak_start_hour:
          r.peak_start_hour !== null && r.peak_start_hour !== undefined
            ? Number(r.peak_start_hour)
            : null,
        peak_end_hour:
          r.peak_end_hour !== null && r.peak_end_hour !== undefined
            ? Number(r.peak_end_hour)
            : null,
        advance_percent: Number(r.advance_percent ?? 30),
        floodlight_included:
          typeof r.floodlight_included === 'boolean' ? r.floodlight_included : undefined,
        weekly_off_days: Array.isArray(r.weekly_off_days)
          ? (r.weekly_off_days as number[])
          : undefined,
        blackout_dates: Array.isArray(r.blackout_dates)
          ? (r.blackout_dates as string[])
          : undefined,
        addons: Array.isArray(r.addons) ? (r.addons as ResourceAddon[]) : [],
        photos: Array.isArray(r.photos) ? (r.photos as string[]) : [],
        is_active: r.is_active !== false,
        sort_order: Number(r.sort_order || 0),
      }));

      setResources(normalizedResources);
      if (
        normalizedResources.length > 0 &&
        !normalizedResources.some((r) => r.id === walkInResourceId)
      ) {
        setWalkInResourceId(normalizedResources[0].id);
      }

      const resNameMap = new Map<string, string>(
        normalizedResources.map((r) => [r.id, r.name])
      );

      if (hotelRes.data) {
        const hp = hotelRes.data as unknown as ListingHotelProfile;
        setHotelProfile(hp);
        setHotelForm({
          stay_type: hp.stay_type || 'hotel',
          check_in_time: hp.check_in_time || '12:00 PM',
          check_out_time: hp.check_out_time || '11:00 AM',
          is_accepting_bookings: hp.is_accepting_bookings !== false,
          amenities: {
            wifi: Boolean(hp.amenities?.wifi),
            parking: Boolean(hp.amenities?.parking),
            hot_water: Boolean(hp.amenities?.hot_water),
            power_backup: Boolean(hp.amenities?.power_backup),
            ac: Boolean(hp.amenities?.ac),
            heater: Boolean(hp.amenities?.heater),
            in_house_kitchen: Boolean(hp.amenities?.in_house_kitchen),
            early_checkin: Boolean(hp.amenities?.early_checkin),
          },
          house_rules: hp.house_rules || '',
          cancellation_policy:
            hp.cancellation_policy ||
            'Free cancellation up to 24 hours before check-in.',
          id_requirement_note:
            hp.id_requirement_note ||
            'Valid Government Photo ID required at reception.',
          advance_percent: String(hp.payment_policy?.advance_percent ?? 30),
          shop_upi_id: hp.payment_policy?.shop_upi_id || '',
          shop_upi_name: hp.payment_policy?.shop_upi_name || '',
        });
      } else {
        setHotelProfile(null);
      }

      const rawBookings = (bookRows.data || []) as unknown as ResourceBooking[];
      const hydratedBookings: HydratedBookingRow[] = rawBookings.map((b) => ({
        ...b,
        total_amount_inr: Number(b.total_amount_inr || 0),
        advance_amount_inr: Number(b.advance_amount_inr || 0),
        balance_at_venue_inr: Number(b.balance_at_venue_inr || 0),
        convenience_fee_inr: Number(b.convenience_fee_inr || 0),
        resourceName: resNameMap.get(b.resource_id) || 'Resource',
      }));
      setBookings(hydratedBookings);

      const bookingCodeById = new Map(
        hydratedBookings.map((b) => [b.id, b.booking_code])
      );

      let nextHasEntitlement = entRes.data === true;

      if (isSuperAdminBypass) {
        nextHasEntitlement = true;
        setPlanGates({
          canAcceptBookings: true,
          canUseSeatBuilder: true,
          maxBookableResources: null,
          planName: 'Superadmin Unlimited',
        });
      } else if (currentUserId) {
        try {
          const nowIso = new Date().toISOString();
          const { data: activeSub, error: subGateErr } = await supabase
            .from('user_subscriptions')
            .select(
              'id, plan:subscription_plans(id, name, is_default_free, can_accept_bookings, can_use_seat_builder, max_bookable_resources, entitlements, features, limits)'
            )
            .eq('user_id', currentUserId)
            .in('status', ['active', 'trialing'])
            .gt('expires_at', nowIso)
            .order('expires_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          if (!subGateErr) {
            let planObj: Record<string, unknown> | null = null;
            if (activeSub?.plan) {
              planObj = Array.isArray(activeSub.plan)
                ? ((activeSub.plan[0] as Record<string, unknown>) ?? null)
                : (activeSub.plan as Record<string, unknown>);
            } else {
              const { data: freePlan } = await supabase
                .from('subscription_plans')
                .select(
                  'id, name, is_default_free, can_accept_bookings, can_use_seat_builder, max_bookable_resources, entitlements, features, limits'
                )
                .eq('is_default_free', true)
                .limit(1)
                .maybeSingle();
              if (freePlan) {
                planObj = freePlan as Record<string, unknown>;
              }
            }
            if (planObj) {
              const canAccept =
                typeof planObj.can_accept_bookings === 'boolean'
                  ? planObj.can_accept_bookings
                  : nextHasEntitlement;
              const canSeat =
                typeof planObj.can_use_seat_builder === 'boolean'
                  ? planObj.can_use_seat_builder
                  : false;
              const maxRes =
                typeof planObj.max_bookable_resources === 'number' &&
                Number.isFinite(planObj.max_bookable_resources)
                  ? Math.max(0, Math.floor(planObj.max_bookable_resources))
                  : null;
              nextHasEntitlement = nextHasEntitlement || canAccept;
              setPlanGates({
                canAcceptBookings: canAccept || nextHasEntitlement,
                canUseSeatBuilder: canSeat,
                maxBookableResources: maxRes,
                planName: String(planObj.name || 'Current Plan'),
                rawEntitlements:
                  planObj.entitlements && typeof planObj.entitlements === 'object'
                    ? (planObj.entitlements as Record<string, unknown>)
                    : null,
                rawFeatures:
                  planObj.features && typeof planObj.features === 'object'
                    ? (planObj.features as Record<string, unknown>)
                    : null,
                rawLimits:
                  planObj.limits && typeof planObj.limits === 'object'
                    ? (planObj.limits as Record<string, unknown>)
                    : null,
              });
            }
          }
        } catch {
          // Graceful pre-migration fallback
        }
      }

      setHasEntitlement(nextHasEntitlement);

      if (Array.isArray(plansRes.data)) {
        setUpgradePlans(plansRes.data as SubscriptionPlanRow[]);
      }

      if (Array.isArray(settleRes.data)) {
        const mappedSettle: BookingSettlementRow[] = (
          settleRes.data as Array<Record<string, unknown>>
        ).map((s) => ({
          id: String(s.id),
          resource_booking_id: s.resource_booking_id
            ? String(s.resource_booking_id)
            : null,
          gross_amount_inr: Number(s.gross_amount_inr || 0),
          platform_fee_inr: Number(s.platform_fee_inr || 0),
          net_payout_inr: Number(s.net_payout_inr || 0),
          status: String(s.status || 'locked'),
          payout_reference: s.payout_reference ? String(s.payout_reference) : null,
          settled_at: s.settled_at ? String(s.settled_at) : null,
          created_at: String(s.created_at || ''),
          booking_code: s.resource_booking_id
            ? bookingCodeById.get(String(s.resource_booking_id)) ||
              String(s.resource_booking_id).slice(0, 8)
            : '—',
        }));
        setSettlements(mappedSettle);
      }
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error
          ? err.message
          : 'Failed to load booking workspace data.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [
    selectedListing,
    isStaffMode,
    walkInResourceId,
    emitNotice,
    isSuperAdminBypass,
    currentUserId,
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadWorkspaceData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadWorkspaceData]);

  // Trigger Pro subscription checkout
  const handleStartUpgrade = async (plan: SubscriptionPlanRow) => {
    if (!selectedListing) return;
    setIsStartingUpgrade(plan.id);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Please sign in again.');

      // v21a (P0-08): purpose follows the plan's own scope so the server scope check matches
      const purpose =
        plan.plan_scope === 'stay_pro'
          ? 'stay_pro_subscription'
          : plan.plan_scope === 'booking_pro'
            ? 'booking_pro_subscription'
            : isHotel
              ? 'stay_pro_subscription'
              : 'booking_pro_subscription';

      const res = await fetch('/api/payments/create-intent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          purpose,
          planId: plan.id,
          listingId: selectedListing.id,
          hubId: selectedListing.hubId || undefined,
          amountInr: plan.price_inr,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        intent?: PaymentIntentRecord;
        error?: string;
      };
      if (!res.ok || !json.intent) {
        throw new Error(json.error || 'Could not start subscription checkout.');
      }
      setUpgradePlanLabel(`${plan.name} · ${selectedListing.title}`);
      setUpgradeIntent(json.intent);
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Subscription checkout failed.'
      );
    } finally {
      setIsStartingUpgrade(null);
    }
  };

  // Owner / Staff Booking Action (verify OTP, complete, cancel, release walk-in, no-show)
  const handleBookingAction = async (
    booking: HydratedBookingRow,
    action:
      | 'verify_checkin_otp'
      | 'mark_completed'
      | 'cancel_booking'
      | 'release_walk_in_block'
      | 'mark_no_show',
    cancellationReason?: string
  ) => {
    if (action === 'cancel_booking' && !cancellationReason) {
      setCancelBookingReason('');
      setCancelBookingTouched(false);
      setCancelBookingSubmitted(false);
      setCancelBookingTarget(booking);
      return;
    }
    if (
      action === 'mark_completed' ||
      action === 'mark_no_show' ||
      action === 'release_walk_in_block'
    ) {
      const ok = await confirm({
        title:
          action === 'mark_completed'
            ? `Complete Booking ${booking.booking_code}?`
            : action === 'mark_no_show'
              ? `Mark ${booking.booking_code} as No-Show?`
              : `Release Walk-In Block ${booking.booking_code}?`,
        description:
          action === 'mark_completed'
            ? 'Marks the guest session/stay as completed and finalizes booking records.'
            : action === 'mark_no_show'
              ? 'Records that the guest did not arrive for their reserved slot/stay.'
              : 'Immediately frees this blocked slot/room for online customer bookings.',
        confirmLabel:
          action === 'mark_completed'
            ? 'Mark Completed'
            : action === 'mark_no_show'
              ? 'Confirm No-Show'
              : 'Release Slot',
        cancelLabel: 'Cancel',
        variant: action === 'mark_no_show' ? 'danger' : 'info',
      });
      if (!ok) return;
    }

    setBusyBookingId(booking.id);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Please sign in again.');

      const payload: Record<string, unknown> = {
        action,
        ...(cancellationReason ? { reason: cancellationReason.trim() } : {}),
      };
      if (action === 'verify_checkin_otp') {
        const otp = (otpInputs[booking.id] || '').trim();
        if (otp.length !== 4) {
          throw new Error('Enter the 4-digit Check-In OTP from the guest.');
        }
        payload.otp = otp;
        const dueBal = Math.max(
          Number(booking.balance_due_inr ?? 0),
          Number(booking.balance_at_venue_inr ?? 0)
        );
        const alreadySettled = [
          'paid_direct_confirmed',
          'fully_prepaid_escrow',
          'not_applicable',
          'refunded',
        ].includes(String(booking.payment_status || ''));
        const isBalCollected = Boolean(balanceChecked[booking.id]);
        if (dueBal > 0 && !alreadySettled && !isBalCollected) {
          throw new Error(
            `Please confirm collection of ${formatBookingInr(dueBal)} balance at venue before checking in.`
          );
        }
        payload.balanceCollected = isBalCollected;
        if (isBalCollected && dueBal > 0) {
          payload.balanceMethod = balanceMethods[booking.id] || 'cash';
        }
      }

      const res = await fetch(
        `/api/bookings/${encodeURIComponent(booking.id)}/owner-action`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        }
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Action could not be completed.');
      }

      emitNotice(
        'success',
        action === 'verify_checkin_otp'
          ? `Checked in ${booking.booking_code} & verified balance!`
          : action === 'mark_completed'
            ? `Marked ${booking.booking_code} completed.`
            : action === 'release_walk_in_block'
              ? 'Walk-in block released — slot is live online again.'
              : action === 'mark_no_show'
                ? `Marked ${booking.booking_code} as No-Show.`
                : `Cancelled ${booking.booking_code}.`
      );
      await loadWorkspaceData();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to update booking.'
      );
    } finally {
      setBusyBookingId(null);
    }
  };

  // Submit Walk-In Block
  const handleSubmitWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedListing || !walkInResourceId) return;
    const ok = await confirm({
      title: 'Lock Slot / Room for Walk-In?',
      description: `Block ${Math.max(1, Number(walkInUnits || 1))} unit(s) for ${
        walkInGuestName.trim() || 'Walk-In Guest'
      }? This immediately updates live online availability.`,
      confirmLabel: 'Lock Availability',
    });
    if (!ok) return;
    setIsSavingWalkIn(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Please sign in again.');

      // v41e: Recurring walk-in offline series OR single walk-in block with optional offline payment
      if (walkInRepeat !== 'once') {
        const startDateStr = walkInStart.slice(0, 10);
        const startHr = Math.max(0, Math.min(23, Number(walkInStart.slice(11, 13)) || 10));
        const endHrRaw = Number(walkInEnd.slice(11, 13));
        const endHr = Number.isFinite(endHrRaw) && endHrRaw > startHr ? Math.min(24, endHrRaw) : Math.min(24, startHr + 1);
        const hours: number[] = [];
        for (let h = startHr; h < endHr; h += 1) hours.push(h);
        const count = Math.max(2, Math.min(30, Number(walkInRepeatCount) || 4));
        const dates: string[] = [];
        for (let i = 0; i < count; i += 1) {
          const dt = new Date(`${startDateStr}T00:00:00Z`);
          if (walkInRepeat === 'daily') dt.setUTCDate(dt.getUTCDate() + i);
          else if (walkInRepeat === 'weekly') dt.setUTCDate(dt.getUTCDate() + i * 7);
          else dt.setUTCMonth(dt.getUTCMonth() + i);
          dates.push(dt.toISOString().slice(0, 10));
        }
        const { data: recData, error: recErr } = await supabase.rpc('create_recurring_resource_booking', {
          p_resource_id: walkInResourceId,
          p_dates: dates,
          p_slot_hours: hours.length > 0 ? hours : [startHr],
          p_recurrence_rule: { frequency: walkInRepeat },
          p_seat_label: null,
          p_customer_name: walkInGuestName.trim() || 'Walk-In Block',
          p_customer_phone: walkInGuestPhone.trim() || null,
          p_notes: walkInNotes.trim() || walkInPay.notes.trim() || null,
          p_promo_code: null,
          p_skip_conflicts: true,
          p_is_walkin_offline: true,
          p_offline_payment_method: walkInPay.method,
          p_offline_amount_paid_inr:
            walkInPay.method === 'just_block' || walkInPay.method === 'unpaid_due'
              ? 0
              : Math.max(0, Number(walkInPay.amountPaid) || 0),
          p_external_ref: walkInPay.externalRef.trim() || null,
        });
        if (recErr) throw new Error(recErr.message);
        const sum = (recData as { pricing_summary?: { booked_dates_count?: number; skipped_dates_count?: number } } | null)?.pricing_summary;
        emitNotice(
          'success',
          `Locked ${sum?.booked_dates_count ?? dates.length} recurring block(s)${sum?.skipped_dates_count ? ` · ${sum.skipped_dates_count} skipped` : ''}.`
        );
      } else {
        const res = await fetch('/api/bookings/walk-in-block', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            listingId: selectedListing.id,
            resourceId: walkInResourceId,
            startAt: walkInStart.includes('+')
              ? walkInStart
              : `${walkInStart}:00+05:30`,
            endAt: walkInEnd.includes('+') ? walkInEnd : `${walkInEnd}:00+05:30`,
            unitsBooked: Math.max(1, Number(walkInUnits || 1)),
            guestName: walkInGuestName.trim() || 'Walk-In Guest',
            guestPhone: walkInGuestPhone.trim() || undefined,
            notes: [walkInNotes.trim(), walkInPay.notes.trim(), walkInPay.externalRef ? `Ref: ${walkInPay.externalRef.trim()}` : ''].filter(Boolean).join(' · ') || undefined,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          throw new Error(json.error || 'Could not create walk-in block.');
        }

        emitNotice(
          'success',
          'Walk-in / phone block created — synced with live availability.'
        );
      }
      setIsWalkInOpen(false);
      setWalkInGuestName('');
      setWalkInGuestPhone('');
      setWalkInNotes('');
      setWalkInRepeat('once');
      setWalkInPay({ method: 'just_block', amountPaid: '0', externalRef: '', notes: '' });
      await loadWorkspaceData();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Walk-in block failed.'
      );
    } finally {
      setIsSavingWalkIn(false);
    }
  };

  const baseResourceQuotaLimit = isHotel
    ? getLimit(entitlements, 'max_room_types')
    : getLimit(entitlements, 'max_booking_resources');
  // Staff: parent owner's effective limit (honours super-admin bypass and
  // entitlement overrides). The owner's `planGates.maxBookableResources` comes
  // from the owner's own user_subscriptions row, which staff cannot read, so
  // staff precedence is effective-entitlements only. Only meaningful when
  // staffQuotaState === 'ready'.
  const resourceQuotaLimit = isStaffMode
    ? isHotel
      ? parentOwnerLimit('max_room_types')
      : parentOwnerLimit('max_booking_resources')
    : isSuperAdminBypass
      ? -1
      : planGates.maxBookableResources !== null
        ? planGates.maxBookableResources
        : baseResourceQuotaLimit;

  const resolvedBookingModules = useMemo(() => {
    const activeEntSource = (
      isStaffMode ? parentOwnerEntitlements : entitlements
    ) as unknown as Record<string, unknown> | null;
    const rawEntObj = planGates.rawEntitlements || null;
    const mergedFeatures: Record<string, boolean | null | undefined> = {
      ...((planGates.rawFeatures || {}) as Record<string, boolean | null | undefined>),
      ...(((activeEntSource?.features as Record<string, boolean | null | undefined>) || {})),
    };
    const mergedLimits: Record<string, number | null | undefined> = {
      ...((planGates.rawLimits || {}) as Record<string, number | null | undefined>),
      ...(((activeEntSource?.limits as Record<string, number | null | undefined>) || {})),
    };
    const input: CapabilityEntitlementsInput = {
      is_super_admin_bypass: isSuperAdminBypass,
      can_accept_bookings: Boolean(planGates.canAcceptBookings || hasEntitlement),
      can_use_seat_builder: Boolean(planGates.canUseSeatBuilder),
      max_bookable_resources:
        resourceQuotaLimit < 0 ? null : resourceQuotaLimit,
      bookings:
        (rawEntObj?.bookings as CapabilityEntitlementsInput['bookings']) ??
        (activeEntSource?.bookings as CapabilityEntitlementsInput['bookings']) ??
        null,
      features: mergedFeatures,
      limits: mergedLimits,
    };
    return resolveBookingSubModules(input, {
      isOfficialBypass: isSuperAdminBypass,
      listingVertical: selectedListing?.listingVertical || null,
    });
  }, [
    isStaffMode,
    parentOwnerEntitlements,
    entitlements,
    planGates,
    isSuperAdminBypass,
    hasEntitlement,
    resourceQuotaLimit,
    selectedListing?.listingVertical,
  ]);

  const fleetEntitlements = useMemo(() => {
    const activeEntSource = (
      isStaffMode ? parentOwnerEntitlements : entitlements
    ) as unknown as Record<string, unknown> | null;
    const rawFeatures = (
      !isStaffMode && planGates.rawFeatures ? planGates.rawFeatures : {}
    ) as Record<string, unknown>;
    const activeFeatures = (
      activeEntSource?.features && typeof activeEntSource.features === 'object'
        ? activeEntSource.features
        : {}
    ) as Record<string, unknown>;
    const mergedFeatures: Record<string, unknown> = {
      ...rawFeatures,
      ...activeFeatures,
    };

    const rawLimits = (
      !isStaffMode && planGates.rawLimits ? planGates.rawLimits : {}
    ) as Record<string, unknown>;
    const activeLimits = (
      activeEntSource?.limits && typeof activeEntSource.limits === 'object'
        ? activeEntSource.limits
        : {}
    ) as Record<string, unknown>;
    const mergedLimits: Record<string, unknown> = {
      ...rawLimits,
      ...activeLimits,
    };

    const fallbackRootKeys = !isStaffMode
      ? planGates.rawEntitlements?.allowed_root_keys
      : undefined;
    const rawAllowedRootKeys: unknown[] = Array.isArray(
      activeEntSource?.allowed_root_keys
    )
      ? activeEntSource.allowed_root_keys
      : Array.isArray(fallbackRootKeys)
        ? fallbackRootKeys
        : [];
    const hasVehicleFleetRoot = rawAllowedRootKeys.includes('vehicle_fleet');

    const rawMaxVehicle = mergedLimits.max_vehicle_listings;
    const parsedMaxVehicle =
      typeof rawMaxVehicle === 'number' && Number.isFinite(rawMaxVehicle)
        ? rawMaxVehicle
        : null;
    const limit: number | null =
      isSuperAdminBypass || parsedMaxVehicle === null || parsedMaxVehicle < 0
        ? null
        : parsedMaxVehicle;

    const canUseSeatBuilder =
      isSuperAdminBypass ||
      Boolean(
        (!isStaffMode && planGates.canUseSeatBuilder) ||
          activeEntSource?.can_use_seat_builder ||
          mergedFeatures.seat_builder
      );

    const enabled =
      isSuperAdminBypass ||
      Boolean(
        mergedFeatures.vehicle_fleet_listings ||
          hasVehicleFleetRoot ||
          activeEntSource?.can_use_seat_builder ||
          (parsedMaxVehicle ?? 0) !== 0
      );

    return { canUseSeatBuilder, enabled, limit };
  }, [
    isStaffMode,
    parentOwnerEntitlements,
    entitlements,
    planGates,
    isSuperAdminBypass,
  ]);

  const resourceCountsByModule = useMemo(
    () => countResourcesByBookingModule(resources, isHotel),
    [resources, isHotel]
  );

  const partitionedResourceTypes = useMemo(
    () =>
      getAllowedAndLockedResourceTypes(
        resolvedBookingModules,
        isHotel,
        isSuperAdminBypass
      ),
    [resolvedBookingModules, isHotel, isSuperAdminBypass]
  );

  const canAddAnyResource = useMemo(
    () =>
      hasAnyAvailableResourceCapacity(
        resolvedBookingModules,
        resourceCountsByModule,
        isHotel,
        resourceQuotaLimit,
        resources.length,
        isSuperAdminBypass
      ),
    [
      resolvedBookingModules,
      resourceCountsByModule,
      isHotel,
      resourceQuotaLimit,
      resources.length,
      isSuperAdminBypass,
    ]
  );

  const selectedFormSubModule: BookingSubModuleKey = useMemo(
    () => resolveResourceTypeSubModule(resForm.resource_type, isHotel),
    [resForm.resource_type, isHotel]
  );

  const selectedFormQuota = useMemo(
    () =>
      getSubModuleQuotaStatus(
        selectedFormSubModule,
        resolvedBookingModules,
        resourceCountsByModule,
        resourceQuotaLimit,
        resources.length,
        isSuperAdminBypass
      ),
    [
      selectedFormSubModule,
      resolvedBookingModules,
      resourceCountsByModule,
      resourceQuotaLimit,
      resources.length,
      isSuperAdminBypass,
    ]
  );

  const handleCancelResourceModal = useCallback(() => {
    setResourceStagedFile(null);
    setIsResourceModalOpen(false);
  }, []);

  // Resource modal: scroll-lock + Android back (LIFO history stack) + Escape.
  // Dismissal is ignored while a save/upload is in flight.
  const handleDismissResourceModal = useCallback(() => {
    if (isSavingResource) return;
    handleCancelResourceModal();
  }, [isSavingResource, handleCancelResourceModal]);
  useModalLock(isResourceModalOpen, handleDismissResourceModal);
  useEffect(() => {
    if (!isResourceModalOpen) return;
    // Lock count with only this modal open (useModalLock's effect runs first).
    // A higher count means a nested picker (CustomSelectModal, z-[98]) is on
    // top and owns this Escape press.
    const baseLockCount = getActiveModalLockCount();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (getActiveModalLockCount() > baseLockCount) return;
      e.preventDefault();
      handleDismissResourceModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isResourceModalOpen, handleDismissResourceModal]);

  // Open Resource Add/Edit modal
  const openResourceModal = (res?: ListingBookingResource) => {
    setResourceStagedFile(null);
    if (res) {
      setEditingResourceId(res.id);
      setResForm({
        name: res.name,
        description: res.description || '',
        booking_unit: res.booking_unit,
        resource_type: res.resource_type || 'turf_pitch',
        sport_type: res.sport_type || 'futsal_5v5',
        surface_type: res.surface_type || 'FIFA Artificial Grass',
        team_size_label: res.team_size_label || '5v5',
        slot_duration_mins: String(res.slot_duration_mins || 60),
        open_hour: String(res.open_hour ?? 6),
        close_hour: String(res.close_hour ?? 22),
        total_units: String(res.total_units || 1),
        max_guests: String(res.max_guests || 10),
        base_rate_inr: String(res.base_hourly_rate_inr ?? res.base_rate_inr ?? 0),
        peak_rate_inr:
          (res.peak_hourly_rate_inr ?? res.peak_rate_inr) !== null &&
          (res.peak_hourly_rate_inr ?? res.peak_rate_inr) !== undefined
            ? String(res.peak_hourly_rate_inr ?? res.peak_rate_inr)
            : '',
        peak_start_hour:
          res.peak_start_hour !== null ? String(res.peak_start_hour) : '18',
        peak_end_hour:
          res.peak_end_hour !== null && res.peak_end_hour !== undefined
            ? String(res.peak_end_hour)
            : '22',
        half_day_rate_inr:
          res.half_day_rate_inr !== null && res.half_day_rate_inr !== undefined
            ? String(res.half_day_rate_inr)
            : '',
        full_day_rate_inr:
          res.full_day_rate_inr !== null && res.full_day_rate_inr !== undefined
            ? String(res.full_day_rate_inr)
            : '',
        allowed_booking_units:
          Array.isArray(res.allowed_booking_units) && res.allowed_booking_units.length > 0
            ? [...res.allowed_booking_units]
            : [res.booking_unit],
        slot_pricing_rules: Array.isArray(res.slot_pricing_rules)
          ? res.slot_pricing_rules.map((r) => ({ ...r }))
          : [],
        payment_policy_mode:
          res.payment_policy_mode ||
          (Number(res.deposit_percent ?? res.advance_percent ?? 30) <= 0
            ? 'pay_at_venue'
            : Number(res.deposit_percent ?? res.advance_percent ?? 30) >= 100
              ? 'full_prepaid_upi'
              : 'deposit_upi'),
        advance_percent: String(res.deposit_percent ?? res.advance_percent ?? 30),
        floodlight_included: res.floodlight_included !== false,
        weekly_off_days: Array.isArray(res.weekly_off_days) ? res.weekly_off_days.map(Number) : [],
        blackout_dates: Array.isArray(res.blackout_dates) ? res.blackout_dates.map((d) => String(d).slice(0, 10)) : [],
        cover_photo_url:
          Array.isArray(res.photos) && res.photos[0] ? res.photos[0] : '',
        is_active: res.is_active !== false,
        addons: Array.isArray(res.addons) ? [...res.addons] : [],
        use_custom_refund_policy: Boolean(
          (res as unknown as Record<string, unknown>).use_custom_refund_policy
        ),
        payment_refund_policy:
          typeof (res as unknown as Record<string, unknown>)
            .payment_refund_policy === 'string'
            ? String(
                (res as unknown as Record<string, unknown>)
                  .payment_refund_policy
              )
            : '',
      });
      const cachedDeskCfg = loadStudyDeskConfigCache(
        res.id,
        Number(res.base_rate_inr || 500)
      );
      const rawDeskCfg = (res as unknown as Record<string, unknown>).study_desk_config;
      const dbDeskHydrated: Partial<StudyDeskConfig> = {
        floor_label: res.floor_label || '1st Floor',
        room_name: res.room_name || '',
        desk_amenities: Array.isArray(res.desk_amenities) && res.desk_amenities.length > 0
          ? res.desk_amenities
          : ['power_socket', 'wifi', 'quiet_zone'],
        daily_rate_inr: res.daily_rate_inr !== null && res.daily_rate_inr !== undefined ? String(res.daily_rate_inr) : '',
        weekly_rate_inr: res.weekly_rate_inr !== null && res.weekly_rate_inr !== undefined ? String(res.weekly_rate_inr) : '',
        monthly_pass_rate_inr: res.monthly_rate_inr !== null && res.monthly_rate_inr !== undefined ? String(res.monthly_rate_inr) : '1800',
        enable_2d_desk_map: res.seat_pricing_mode === 'per_desk',
        desk_matrix_rows: res.seat_matrix_rows ?? 3,
        desk_matrix_cols: res.seat_matrix_cols ?? 4,
        desk_matrix_json: Array.isArray(res.seat_matrix_json) && res.seat_matrix_json.length > 0
          ? res.seat_matrix_json
          : undefined,
      };
      setStudyDeskConfig(
        rawDeskCfg
          ? hydrateStudyDeskConfig(rawDeskCfg, Number(res.base_rate_inr || 500))
          : res.seat_pricing_mode === 'per_desk' || res.floor_label || res.daily_rate_inr != null || res.monthly_rate_inr != null
            ? hydrateStudyDeskConfig(dbDeskHydrated, Number(res.base_rate_inr || 500))
            : cachedDeskCfg ||
                createDefaultStudyDeskConfig(Number(res.base_rate_inr || 500))
      );
    } else {
      if (staffQuotaState !== 'ready') {
        emitNotice(
          'error',
          staffQuotaState === 'loading'
            ? 'Checking plan limits… please try again in a moment.'
            : 'Plan limits could not be verified. Ask the business owner to add new spaces.'
        );
        return;
      }
      if (!canAddAnyResource) {
        emitNotice(
          'error',
          `Booking resource cap reached on ${planGates.planName}. ${
            isStaffMode
              ? 'Ask the business owner to upgrade their plan.'
              : 'Upgrade your plan on /pricing to add more bookable units.'
          }`
        );
        return;
      }
      const firstAvailableType = partitionedResourceTypes.selectable.find((item) => {
        const st = getSubModuleQuotaStatus(
          item.subModule,
          resolvedBookingModules,
          resourceCountsByModule,
          resourceQuotaLimit,
          resources.length,
          isSuperAdminBypass
        );
        return st.enabled && !st.isAtCap;
      });
      const defaultResourceType = isHotel
        ? 'venue_hall'
        : firstAvailableType?.value ||
          partitionedResourceTypes.selectable[0]?.value ||
          'turf_pitch';
      setEditingResourceId(null);
      setStudyDeskConfig(createDefaultStudyDeskConfig(isHotel ? 1800 : 800));
      setResForm({
        name: '',
        description: '',
        booking_unit: isHotel ? 'nightly' : 'hourly',
        resource_type: defaultResourceType,
        sport_type: 'futsal_5v5',
        surface_type: 'FIFA Artificial Grass',
        team_size_label: '5v5',
        slot_duration_mins: '60',
        open_hour: '6',
        close_hour: '22',
        total_units: isHotel ? '4' : '1',
        max_guests: isHotel ? '2' : '12',
        base_rate_inr: isHotel ? '1800' : '800',
        peak_rate_inr: '',
        peak_start_hour: '18',
        peak_end_hour: '22',
        half_day_rate_inr: '',
        full_day_rate_inr: '',
        allowed_booking_units: [isHotel ? 'nightly' : 'hourly'],
        slot_pricing_rules: [],
        payment_policy_mode: 'deposit_upi',
        advance_percent: '30',
        floodlight_included: true,
        weekly_off_days: [],
        blackout_dates: [],
        cover_photo_url: '',
        is_active: true,
        addons: [],
        use_custom_refund_policy: false,
        payment_refund_policy: '',
      });
    }
    setIsResourceModalOpen(true);
  };

  const handleSaveResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedListing) return;
    if (resForm.name.trim().length < 2) {
      emitNotice('error', 'Resource name is required.');
      return;
    }
    if (!editingResourceId) {
      if (!selectedFormQuota.enabled) {
        emitNotice(
          'error',
          `${BOOKING_SUB_MODULE_META[selectedFormSubModule].label} is not enabled on ${planGates.planName}. Upgrade your plan to add this type.`
        );
        return;
      }
      if (selectedFormQuota.isAtCap) {
        emitNotice(
          'error',
          `${BOOKING_SUB_MODULE_META[selectedFormSubModule].shortLabel} cap reached (${selectedFormQuota.label} on ${planGates.planName}). Upgrade your plan to add more.`
        );
        return;
      }
    }
    const ok = await confirm({
      title: editingResourceId
        ? 'Save Resource Changes?'
        : isHotel
          ? 'Add Room Type?'
          : 'Add Bookable Space?',
      description: `Save "${resForm.name.trim()}" at ${formatBookingInr(
        Math.max(0, Number(resForm.base_rate_inr || 0))
      )}/${getBookingUnitShortLabel(resForm.booking_unit)}?`,
      confirmLabel: editingResourceId ? 'Save Changes' : 'Create Resource',
    });
    if (!ok) return;
    setIsSavingResource(true);
    let uploadedResourcePath: string | null = null;
    let savedResourceId: string | null = editingResourceId || null;
    let accessToken: string | null = null;
    try {
      let resolvedCoverUrl = resForm.cover_photo_url.trim();
      if (resourceStagedFile) {
        const { data: sessData } = await supabase.auth.getSession();
        accessToken = sessData.session?.access_token ?? null;
        const uploaded = await uploadQuickImageFile(resourceStagedFile, {
          entityType: 'resource_photo',
          entityId: selectedListing.id,
          hubId: selectedListing.hubId || resources[0]?.hub_id || null,
          accessToken,
        });
        resolvedCoverUrl = uploaded.url;
        uploadedResourcePath = uploaded.storagePath;
      }

      const parsedBaseRate = Math.max(0, Number(resForm.base_rate_inr || 0));
      const parsedPeakRate = resForm.peak_rate_inr.trim()
        ? Math.max(0, Number(resForm.peak_rate_inr))
        : null;
      const parsedPeakStart = resForm.peak_rate_inr.trim()
        ? Math.max(0, Math.min(23, Number(resForm.peak_start_hour || 18)))
        : null;
      const parsedPeakEnd = resForm.peak_rate_inr.trim()
        ? Math.max(1, Math.min(24, Number(resForm.peak_end_hour || 22)))
        : null;
      const parsedAdvancePct =
        resForm.payment_policy_mode === 'pay_at_venue'
          ? 0
          : resForm.payment_policy_mode === 'full_prepaid_upi'
            ? 100
            : Math.max(0, Math.min(100, Number(resForm.advance_percent || 30)));
      const normalizedAllowedUnits = Array.from(
        new Set<BookingUnit>([
          resForm.booking_unit,
          ...(Array.isArray(resForm.allowed_booking_units)
            ? resForm.allowed_booking_units
            : []),
        ])
      );
      const cleanPricingRules = resForm.slot_pricing_rules
        .map((r) => ({
          start_hour: Math.max(0, Math.min(23, Math.floor(Number(r.start_hour)))),
          end_hour: Math.max(1, Math.min(24, Math.floor(Number(r.end_hour)))),
          rate_inr: Math.max(0, Number(r.rate_inr || 0)),
          label: r.label ? String(r.label).trim() || null : null,
        }))
        .filter((r) => r.end_hour > r.start_hour && Number.isFinite(r.rate_inr));

      const payload = {
        listing_id: selectedListing.id,
        hub_id: selectedListing.hubId || resources[0]?.hub_id || undefined,
        resource_vertical: activeVertical,
        name: resForm.name.trim(),
        description: resForm.description.trim() || null,
        booking_unit: resForm.booking_unit,
        allowed_booking_units: normalizedAllowedUnits,
        resource_type: isHotel ? 'venue_hall' : resForm.resource_type || 'turf_pitch',
        sport_type: isHotel ? null : resForm.sport_type || null,
        surface_type: isHotel ? null : resForm.surface_type.trim() || null,
        team_size_label: isHotel ? null : resForm.team_size_label.trim() || null,
        slot_duration_mins: Math.max(
          15,
          Number(resForm.slot_duration_mins || 60)
        ),
        open_hour: Math.max(0, Math.min(23, Number(resForm.open_hour || 6))),
        close_hour: Math.max(1, Math.min(24, Number(resForm.close_hour || 22))),
        total_units: Math.max(1, Number(resForm.total_units || 1)),
        max_guests: Math.max(1, Number(resForm.max_guests || 2)),
        base_rate_inr: parsedBaseRate,
        base_hourly_rate_inr: parsedBaseRate,
        peak_rate_inr: parsedPeakRate,
        peak_hourly_rate_inr: parsedPeakRate,
        peak_start_hour: parsedPeakStart,
        peak_end_hour: parsedPeakEnd,
        half_day_rate_inr: resForm.half_day_rate_inr.trim()
          ? Math.max(0, Number(resForm.half_day_rate_inr))
          : null,
        full_day_rate_inr: resForm.full_day_rate_inr.trim()
          ? Math.max(0, Number(resForm.full_day_rate_inr))
          : null,
        slot_pricing_rules: cleanPricingRules,
        payment_policy_mode: resForm.payment_policy_mode,
        advance_percent: parsedAdvancePct,
        deposit_percent: parsedAdvancePct,
        floodlight_included: isHotel ? false : Boolean(resForm.floodlight_included),
        weekly_off_days: [...resForm.weekly_off_days].sort(),
        closed_weekdays: [...resForm.weekly_off_days].sort(),
        blackout_dates: [...resForm.blackout_dates].sort(),
        photos: resolvedCoverUrl ? [resolvedCoverUrl] : [],
        is_active: resForm.is_active,
        addons: resForm.addons
          .filter((a) => a.label.trim().length > 0)
          .map((a) => ({
            key:
              a.key.trim() ||
              a.label
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '_'),
            label: a.label.trim(),
            price_inr: Math.max(0, Number(a.price_inr || 0)),
            per_unit: Boolean(a.per_unit),
          })),
        use_custom_refund_policy: resForm.use_custom_refund_policy,
        payment_refund_policy: resForm.use_custom_refund_policy
          ? resForm.payment_refund_policy.trim() || null
          : null,
        ...(!isHotel &&
        resForm.resource_type === 'study_desk' &&
        (isSuperAdminBypass || resolvedBookingModules.study_desks.enabled)
          ? {
              floor_label: studyDeskConfig.floor_label.trim() || null,
              room_name: studyDeskConfig.room_name.trim() || null,
              desk_amenities: studyDeskConfig.desk_amenities,
              seat_pricing_mode: studyDeskConfig.enable_2d_desk_map ? 'per_desk' : 'pool',
              seat_matrix_rows: studyDeskConfig.desk_matrix_rows,
              seat_matrix_cols: studyDeskConfig.desk_matrix_cols,
              seat_matrix_json: studyDeskConfig.enable_2d_desk_map
                ? studyDeskConfig.desk_matrix_json
                : [],
              daily_rate_inr: studyDeskConfig.daily_rate_inr.trim()
                ? Math.max(0, Number(studyDeskConfig.daily_rate_inr))
                : null,
              weekly_rate_inr: studyDeskConfig.weekly_rate_inr.trim()
                ? Math.max(0, Number(studyDeskConfig.weekly_rate_inr))
                : null,
              monthly_rate_inr:
                studyDeskConfig.enable_monthly_pass && studyDeskConfig.monthly_pass_rate_inr.trim()
                  ? Math.max(0, Number(studyDeskConfig.monthly_pass_rate_inr))
                  : null,
            }
          : {}),
      };

      const stripRefundPolicy = () => {
        const {
          use_custom_refund_policy: _ucrp,
          payment_refund_policy: _prp,
          ...rest
        } = payload as Record<string, unknown>;
        return rest;
      };

      if (editingResourceId) {
        let { error } = await guardWrite(supabase
          .from('listing_booking_resources')
          .update(payload)
          .eq('id', editingResourceId).select(), 'Listing booking resources');
        if (
          error &&
          /payment_refund_policy|use_custom_refund_policy|study_desk_config|PGRST204|42703/i.test(
            error.message || ''
          )
        ) {
          const retry = await guardWrite(supabase
            .from('listing_booking_resources')
            .update(stripRefundPolicy())
            .eq('id', editingResourceId).select(), 'Listing booking resources');
          error = retry.error;
        }
        if (error) throw error;
      } else {
        let { data: inserted, error } = await supabase
          .from('listing_booking_resources')
          .insert(payload)
          .select('id')
          .single();
        if (
          error &&
          /payment_refund_policy|use_custom_refund_policy|study_desk_config|PGRST204|42703/i.test(
            error.message || ''
          )
        ) {
          const retry = await supabase
            .from('listing_booking_resources')
            .insert(stripRefundPolicy())
            .select('id')
            .single();
          inserted = retry.data;
          error = retry.error;
        }
        if (error) throw error;
        savedResourceId = (inserted as { id?: string } | null)?.id ?? null;
      }
      if (
        !isHotel &&
        resForm.resource_type === 'study_desk' &&
        (isSuperAdminBypass || resolvedBookingModules.study_desks.enabled)
      ) {
        saveStudyDeskConfigCache(savedResourceId, studyDeskConfig);
      }
      // v38b (MEDIA-X2): promote the upload so the daily purge-media cron keeps it
      await bindSavedEntityImage(
        'resource_photo',
        savedResourceId,
        uploadedResourcePath,
        !resolvedCoverUrl && Boolean(editingResourceId)
      );

      emitNotice(
        'success',
        editingResourceId ? 'Resource updated.' : 'New resource added.'
      );
      setResourceStagedFile(null);
      setIsResourceModalOpen(false);
      await loadWorkspaceData();
    } catch (err) {
      if (uploadedResourcePath) {
        await discardUploadedTempPaths([uploadedResourcePath], accessToken);
      }
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to save resource.'
      );
    } finally {
      setIsSavingResource(false);
    }
  };

  const handleDeleteResource = async (res: ListingBookingResource) => {
    // Deleting inventory stays owner-only even though RLS would allow booking staff.
    if (isStaffMode) return;
    const ok = await confirm({
      title: 'Delete Resource / Room Type?',
      description: `Remove "${res.name}" permanently from your booking inventory?`,
      confirmLabel: 'Delete Resource',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const { error } = await guardWrite(supabase
        .from('listing_booking_resources')
        .delete()
        .eq('id', res.id).select(), 'Listing booking resources');
      if (error) throw error;
      emitNotice('success', `"${res.name}" removed.`);
      await loadWorkspaceData();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to delete resource.'
      );
    }
  };

  // Save Hotel Profile
  const handleSaveHotelProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedListing) return;
    const ok = await confirm({
      title: 'Save Hotel Profile & Policies?',
      description:
        'Update check-in/out times, property amenities, house rules, and advance payment rules?',
      confirmLabel: 'Save Hotel Profile',
    });
    if (!ok) return;
    setIsSavingHotel(true);
    try {
      const payload = {
        listing_id: selectedListing.id,
        hub_id:
          hotelProfile?.hub_id ||
          selectedListing.hubId ||
          resources[0]?.hub_id,
        stay_type: hotelForm.stay_type,
        check_in_time: hotelForm.check_in_time.trim() || '12:00 PM',
        check_out_time: hotelForm.check_out_time.trim() || '11:00 AM',
        is_accepting_bookings: hotelForm.is_accepting_bookings,
        amenities: hotelForm.amenities,
        house_rules: hotelForm.house_rules.trim() || null,
        cancellation_policy:
          hotelForm.cancellation_policy.trim() ||
          'Free cancellation up to 24 hours before check-in.',
        id_requirement_note:
          hotelForm.id_requirement_note.trim() ||
          'Valid Government Photo ID required at reception.',
        payment_policy: {
          ...(hotelProfile?.payment_policy || {
            allow_direct_pay: false,
            allow_full_prepay: true,
            shop_upi_verified: false,
          }),
          advance_percent: Math.max(
            0,
            Math.min(100, Number(hotelForm.advance_percent || 30))
          ),
          shop_upi_id: hotelForm.shop_upi_id.trim() || null,
          shop_upi_name: hotelForm.shop_upi_name.trim() || null,
        },
      };

      const { error } = await guardWrite(supabase
        .from('listing_hotel_profiles')
        .upsert(payload, { onConflict: 'listing_id' }).select(), 'Listing hotel profiles');
      if (error) throw error;

      emitNotice('success', 'Hotel profile & hospitality rules saved.');
      await loadWorkspaceData();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to save hotel profile.'
      );
    } finally {
      setIsSavingHotel(false);
    }
  };

  const handleSaveBookingModeConfig = async () => {
    if (!selectedListing) return;
    setIsSavingBookingMode(true);
    try {
      const nextMode: ListingBookingMode = listingBookingEnabled
        ? listingBookingMode === 'none'
          ? isHotel
            ? 'nightly_stay'
            : 'slot_hourly'
          : listingBookingMode
        : 'none';
      const { error } = await guardWrite(
        supabase
          .from('listings')
          .update({
            booking_enabled: listingBookingEnabled,
            booking_mode: nextMode,
          })
          .eq('id', selectedListing.id)
          .select('id'),
        'Listing booking mode'
      );
      if (error) throw error;
      setListingBookingMode(nextMode);
      emitNotice(
        'success',
        listingBookingEnabled
          ? `Online booking mode saved (${nextMode.replace(/_/g, ' ')}).`
          : 'Online bookings paused for this listing.'
      );
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error
          ? err.message
          : 'Could not save listing booking mode.'
      );
    } finally {
      setIsSavingBookingMode(false);
    }
  };

  // Filtered bookings
  const filteredBookings = useMemo(() => {
    const q = deskSearch.trim().toLowerCase();
    return bookings.filter((b) => {
      if (deskStatusFilter === 'closed') {
        if (!['completed', 'cancelled', 'no_show'].includes(b.booking_status)) {
          return false;
        }
      } else if (
        deskStatusFilter !== 'all' &&
        b.booking_status !== deskStatusFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        b.booking_code.toLowerCase().includes(q) ||
        b.guest_name.toLowerCase().includes(q) ||
        (b.guest_phone || '').toLowerCase().includes(q) ||
        b.resourceName.toLowerCase().includes(q)
      );
    });
  }, [bookings, deskSearch, deskStatusFilter]);

  const filteredResources = useMemo(() => {
    const q = resourceSearch.trim().toLowerCase();
    if (!q) return resources;
    return resources.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q) ||
        r.booking_unit.toLowerCase().includes(q)
    );
  }, [resources, resourceSearch]);

  const filteredSettlements = useMemo(() => {
    const q = settlementSearch.trim().toLowerCase();
    return settlements.filter((s) => {
      if (settlementFilter !== 'all' && s.status !== settlementFilter) {
        return false;
      }
      if (!q) return true;
      return (
        s.booking_code.toLowerCase().includes(q) ||
        (s.payout_reference || '').toLowerCase().includes(q) ||
        s.status.toLowerCase().includes(q)
      );
    });
  }, [settlements, settlementSearch, settlementFilter]);

  const listingOptions: CustomSelectOption[] = useMemo(
    () =>
      listings.map((l) => ({
        value: l.id,
        label: l.title,
        description: l.locality || l.listingVertical || undefined,
      })),
    [listings]
  );

  const walkInResourceOptions: CustomSelectOption[] = useMemo(
    () =>
      resources
        .filter((r) => r.is_active)
        .map((r) => ({
          value: r.id,
          label: r.name,
          description: `${formatBookingInr(r.base_rate_inr)}/${getBookingUnitShortLabel(
            r.booking_unit
          )} · ${r.total_units} unit(s)`,
        })),
    [resources]
  );

  const selectedWalkInResource = useMemo(
    () => resources.find((r) => r.id === walkInResourceId) || resources[0],
    [resources, walkInResourceId]
  );

  if (listings.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
        <CalendarDays className="mx-auto h-6 w-6 text-[var(--ps-text-muted)]" />
        <p className="text-sm font-bold text-[var(--ps-text)]">
          No Bookable Venues or Stays Assigned
        </p>
        <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
          Once a turf, event hall, hotel, or homestay listing is linked to your
          account, you can manage live slots, walk-in blocks, and Check-In OTPs
          here.
        </p>
      </div>
    );
  }

  return (
    <div
      data-testid="owner-booking-manager"
      className="space-y-4 min-w-0 max-w-full overflow-x-clip"
    >
      {/* Top Bar: Row 1 (Venue Switcher + Action Buttons) · Row 2 (Full-Width Scrollable Sub-Tabs) */}
      <div className="flex flex-col gap-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
            {listings.length > 1 ? (
              <div className="w-full min-w-0 sm:w-auto sm:min-w-[200px] sm:max-w-[320px]">
                <CustomSelectModal
                  options={listingOptions}
                  value={selectedListing?.id || ''}
                  onChange={(val) => setSelectedListingId(val)}
                  placeholder="Select Venue or Property"
                  label="Select Venue or Property"
                />
              </div>
            ) : (
              <div className="inline-flex min-w-0 items-center gap-2 px-1 text-xs font-extrabold text-[var(--ps-text)]">
                {isHotel ? (
                  <BedDouble className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                ) : (
                  <CalendarDays className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                )}
                <span className="truncate">{selectedListing?.title}</span>
              </div>
            )}

            {isStaffMode && (
              <span className="shrink-0 rounded-md bg-teal-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-teal-800 dark:text-teal-300">
                Reception / Operator Desk
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isHotel && selectedListing && (
              <button
                type="button"
                onClick={() => {
                  setPosterInitialResourceId(resources[0]?.id || null);
                  setIsPosterModalOpen(true);
                }}
                data-testid="open-whatsapp-slot-poster-btn"
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-extrabold text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300 cursor-pointer"
              >
                <QrCode className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">WhatsApp Slot Poster</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadWorkspaceData()}
              disabled={isLoading}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>

        <div className="w-full min-w-0 overflow-hidden border-t border-[var(--ps-border)]/70 pt-2">
          <ScrollableTabRail<BookingSubTab>
            ariaLabel="Bookings & Bus Desk Tabs"
            variant="solid"
            activeId={effectiveSubTab}
            onSelect={setSubTab}
            items={
              (isStaffMode
                ? [
                    {
                      id: 'live_desk',
                      label: isHotel ? 'Stays Live Desk' : 'Turfs & Venues',
                      icon: Trophy,
                    },
                    ...(staffCanEditResources
                      ? [
                          {
                            id: 'setup' as const,
                            label: isHotel ? 'Rooms & Rates' : 'Spaces & Rates',
                            icon: Layers,
                          },
                        ]
                      : []),
                    {
                      id: 'bus_routes',
                      label: 'Bus Routes & Schedules',
                      icon: Bus,
                    },
                  ]
                : [
                    {
                      id: 'live_desk',
                      label: isHotel ? 'Stays Live Desk' : 'Turfs & Venues',
                      icon: Trophy,
                    },
                    {
                      id: 'setup',
                      label: isHotel ? 'Rooms & Rules' : 'Turf Pitches & Rates',
                      icon: Layers,
                    },
                    {
                      id: 'bus_routes',
                      label: 'Bus Routes & Schedules',
                      icon: Bus,
                    },
                    {
                      id: 'settlements',
                      label: 'Protected UPI Settlements',
                      icon: Wallet,
                    },
                  ]) as ReadonlyArray<ScrollableTabItem<BookingSubTab>>
            }
          />
        </div>
      </div>

      {/* v41d: Hosted Event Venue Consent & Partner Vehicle Departures Board */}
      {!isStaffMode && listings.length > 0 && (
        <HostedEventConsentCard listingIds={listings.map((l) => l.id)} />
      )}
      {listings.length > 0 && (
        <PartnerVehiclesBoard
          counterListingIds={listings.map((l) => l.id)}
          isStaffMode={isStaffMode}
        />
      )}

      {/* v41e: Two-Bucket Revenue Strip (Protected UPI vs Direct & Offline) */}
      {!isLoading && listings.length > 0 && (() => {
        let protectedUpi = 0;
        let offCash = 0;
        let offUpi = 0;
        let offOther = 0;
        for (const row of bookings) {
          if (row.booking_status === 'cancelled') continue;
          const raw = row as unknown as { offline_payment_method?: string | null; offline_amount_paid_inr?: number | null };
          if (row.payment_status === 'advance_escrow_held' || row.payment_status === 'fully_prepaid_escrow') {
            protectedUpi += Number(row.advance_amount_inr || row.deposit_paid_inr || row.total_amount_inr || 0);
          } else if (raw.offline_payment_method && Number(raw.offline_amount_paid_inr || 0) > 0) {
            const amt = Number(raw.offline_amount_paid_inr || 0);
            if (raw.offline_payment_method === 'cash') offCash += amt;
            else if (raw.offline_payment_method === 'direct_upi') offUpi += amt;
            else offOther += amt;
          }
        }
        return (
          <TwoBucketLedgerStrip
            protectedUpiTotalInr={protectedUpi}
            offlineCashInr={offCash}
            offlineUpiInr={offUpi}
            offlineOtherInr={offOther}
          />
        );
      })()}

      {/* Skeletal Loading State (v18b) */}
      {isLoading && (
        <div className="space-y-3" aria-busy="true" aria-label="Loading bookings desk">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="dd-shimmer h-24 rounded-2xl border border-[var(--ps-border)]" />
            <div className="dd-shimmer h-24 rounded-2xl border border-[var(--ps-border)]" />
            <div className="dd-shimmer h-24 rounded-2xl border border-[var(--ps-border)]" />
          </div>
          <div className="dd-shimmer h-40 rounded-2xl border border-[var(--ps-border)]" />
        </div>
      )}

      {/* Entitlement Upgrade Card (Owner Only when unsubscribed) */}
      {!isStaffMode && !hasEntitlement && effectiveSubTab !== 'bus_routes' && (
        <div
          data-testid="booking-pro-upgrade-card"
          className="rounded-2xl border border-amber-500/35 bg-amber-500/8 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <Sparkles className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                  Upgrade to {isHotel ? 'Stay Pro' : 'Booking Pro'}
                </h3>
                <p className="text-xs text-[var(--ps-text-muted)]">
                  Activate instant online slot/room checkout, Check-In OTP
                  Protected UPI, and walk-in sync. Existing bookings remain visible
                  below.
                </p>
              </div>
            </div>
          </div>

          {upgradePlans.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {upgradePlans.map((plan) => (
                <div
                  key={plan.id}
                  className="flex flex-col justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2"
                >
                  <div>
                    <p className="text-xs font-extrabold text-[var(--ps-text)]">
                      {plan.name}
                    </p>
                    <p className="mt-0.5 font-mono text-sm font-black text-theme-primary tabular-nums">
                      {formatBookingInr(plan.price_inr)}{' '}
                      <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                        / {plan.duration_days}d
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isStartingUpgrade === plan.id}
                    onClick={() => void handleStartUpgrade(plan)}
                    className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-theme-primary px-3 text-xs font-bold text-[hsl(var(--color-primary-foreground))] hover:opacity-95 disabled:opacity-50"
                  >
                    {isStartingUpgrade === plan.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CreditCard className="h-3.5 w-3.5" />
                    )}
                    <span>Subscribe Now</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 1: LIVE DESK, WALK-IN BLOCKER & CHECK-IN OTP              */}
      {/* ================================================================= */}
      {effectiveSubTab === 'live_desk' && (
        <div className="space-y-3 min-w-0">
          <WorkspaceTableToolbar
            searchQuery={deskSearch}
            onSearchChange={setDeskSearch}
            searchPlaceholder="Search code, guest name, phone, or space…"
            filteredCount={filteredBookings.length}
            totalCount={bookings.length}
            countLabel="bookings"
            hasActiveFilters={
              deskSearch.trim().length > 0 || deskStatusFilter !== 'all'
            }
            onResetFilters={() => {
              setDeskSearch('');
              setDeskStatusFilter('all');
            }}
            actions={
              <button
                type="button"
                disabled={resources.length === 0}
                onClick={() => setIsWalkInOpen(true)}
                data-testid="open-walkin-block-btn"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 text-xs font-bold text-white shadow-2xs disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>+ Walk-In / Phone Block</span>
              </button>
            }
          >
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'confirmed', label: 'Confirmed' },
                  { id: 'checked_in', label: 'Checked In' },
                  { id: 'blocked', label: 'Walk-In Blocks' },
                  { id: 'pending_payment', label: 'Pending' },
                  { id: 'closed', label: 'Completed/Cancelled' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setDeskStatusFilter(st.id)}
                  data-testid={`desk-filter-${st.id}`}
                  className={`min-h-[44px] rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                    deskStatusFilter === st.id
                      ? 'bg-slate-900 text-white dark:bg-theme-primary dark:text-[hsl(var(--color-primary-foreground))]'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </WorkspaceTableToolbar>

          <ResponsiveTableScroll minWidthClass="min-w-[920px]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/80 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                <tr>
                  <th className="px-3 py-2.5">Code / Space</th>
                  <th className="px-3 py-2.5">Guest &amp; Phone</th>
                  <th className="px-3 py-2.5">Window &amp; Units</th>
                  <th className="px-3 py-2.5">Amounts (₹)</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Desk Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ps-border)]/70">
                {filteredBookings.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-xs text-[var(--ps-text-muted)]"
                    >
                      No bookings match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredBookings.map((b) => {
                    const badge = getStatusBadge(b.booking_status);
                    const isWalkIn =
                      b.booking_source === 'walk_in_block' ||
                      b.booking_status === 'blocked';
                    const isBusy = busyBookingId === b.id;

                    return (
                      <tr
                        key={b.id}
                        className="hover:bg-[var(--ps-bg)]/40 transition-colors align-top"
                      >
                        <td className="px-3 py-2.5">
                          <span className="font-mono font-extrabold text-[var(--ps-text)]">
                            {isWalkIn ? 'WALK-IN' : b.booking_code}
                          </span>
                          <p className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                            {b.resourceName}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-bold text-[var(--ps-text)]">
                            {b.guest_name}
                          </p>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            {b.guest_phone || '—'}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <p className="font-semibold text-[var(--ps-text)]">
                            {formatIstDateTime(b.start_at)}
                          </p>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            → {formatIstDateTime(b.end_at)} · {b.units_booked}{' '}
                            unit(s)
                          </p>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap font-mono tabular-nums">
                          <p className="font-extrabold text-[var(--ps-text)]">
                            Total {formatBookingInr(b.total_amount_inr)}
                          </p>
                          <p className="text-[10px] text-[var(--ps-text-muted)]">
                            Adv {formatBookingInr(b.advance_amount_inr)} · Bal{' '}
                            {formatBookingInr(b.balance_at_venue_inr)}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-bold ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {b.booking_status === 'pending_payment' && !isStaffMode && (
                            <div className="inline-flex justify-end mb-1.5">
                              <PaidOfflineButton
                                domain="resource_booking"
                                recordId={b.id}
                                recordCode={b.booking_code}
                                totalAmountInr={Number(b.total_amount_inr || 0)}
                                isStaffMode={isStaffMode}
                                onConfirmed={() => void loadWorkspaceData()}
                              />
                            </div>
                          )}
                          {b.booking_status === 'confirmed' && !isWalkIn && (() => {
                            const balanceDue = Math.max(
                              Number(b.balance_due_inr ?? 0),
                              Number(b.balance_at_venue_inr ?? 0)
                            );
                            const needsBalance =
                              balanceDue > 0 &&
                              ![
                                'paid_direct_confirmed',
                                'fully_prepaid_escrow',
                                'not_applicable',
                                'refunded',
                              ].includes(String(b.payment_status || ''));
                            const method = balanceMethods[b.id] || 'cash';
                            const isChecked = Boolean(balanceChecked[b.id]);

                            return (
                              <div className="inline-flex flex-col items-end gap-2">
                                {needsBalance && (
                                  <div
                                    data-testid={`checkin-balance-panel-${b.id}`}
                                    className="w-full max-w-[270px] rounded-xl border border-amber-500/45 bg-amber-500/12 p-2.5 text-left space-y-2"
                                  >
                                    <p className="text-[11px] font-extrabold text-amber-900 dark:text-amber-200">
                                      Collect {formatBookingInr(balanceDue)} Balance at Venue
                                    </p>
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setBalanceMethods((prev) => ({ ...prev, [b.id]: 'cash' }))
                                        }
                                        className={`flex-1 min-h-[36px] rounded-lg border text-[11px] font-bold cursor-pointer ${
                                          method === 'cash'
                                            ? 'border-amber-600 bg-amber-600 text-white'
                                            : 'border-amber-500/40 bg-[var(--ps-surface)] text-[var(--ps-text)]'
                                        }`}
                                      >
                                        Cash
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setBalanceMethods((prev) => ({ ...prev, [b.id]: 'counter_upi' }))
                                        }
                                        className={`flex-1 min-h-[36px] rounded-lg border text-[11px] font-bold cursor-pointer ${
                                          method === 'counter_upi'
                                            ? 'border-amber-600 bg-amber-600 text-white'
                                            : 'border-amber-500/40 bg-[var(--ps-surface)] text-[var(--ps-text)]'
                                        }`}
                                      >
                                        Counter UPI
                                      </button>
                                    </div>
                                    <label className="flex items-center gap-1.5 text-[11px] font-bold text-amber-950 dark:text-amber-100 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={isChecked}
                                        data-testid={`checkin-balance-confirm-${b.id}`}
                                        onChange={(e) =>
                                          setBalanceChecked((prev) => ({
                                            ...prev,
                                            [b.id]: e.target.checked,
                                          }))
                                        }
                                        className="h-4 w-4 rounded"
                                      />
                                      <span>Balance collected ({method === 'counter_upi' ? 'Counter UPI' : 'Cash'})</span>
                                    </label>
                                  </div>
                                )}
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    maxLength={4}
                                    inputMode="numeric"
                                    placeholder="4-digit OTP"
                                    data-testid={`checkin-otp-input-${b.id}`}
                                    value={otpInputs[b.id] || ''}
                                    onChange={(e) =>
                                      setOtpInputs((prev) => ({
                                        ...prev,
                                        [b.id]: e.target.value.replace(/\D/g, ''),
                                      }))
                                    }
                                    className="min-h-[44px] w-28 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 font-mono text-xs font-bold text-center"
                                  />
                                  <button
                                    type="button"
                                    disabled={isBusy || (needsBalance && !isChecked)}
                                    data-testid={`checkin-submit-btn-${b.id}`}
                                    onClick={() =>
                                      void handleBookingAction(
                                        b,
                                        'verify_checkin_otp'
                                      )
                                    }
                                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                                  >
                                    {isBusy ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <KeyRound className="h-3.5 w-3.5" />
                                    )}
                                    <span>{needsBalance ? 'Confirm & Check In' : 'Check In'}</span>
                                  </button>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleBookingAction(b, 'mark_no_show')
                                    }
                                    className="inline-flex min-h-[44px] items-center px-2 font-semibold text-amber-700 hover:underline dark:text-amber-300 cursor-pointer"
                                  >
                                    No-Show
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleBookingAction(
                                        b,
                                        'cancel_booking'
                                      )
                                    }
                                    className="inline-flex min-h-[44px] items-center px-2 font-semibold text-rose-600 hover:underline dark:text-rose-400 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            );
                          })()}

                          {b.booking_status === 'checked_in' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleBookingAction(b, 'mark_completed')
                              }
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 px-3.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              )}
                              <span>Mark Completed</span>
                            </button>
                          )}

                          {b.booking_status === 'blocked' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleBookingAction(
                                  b,
                                  'release_walk_in_block'
                                )
                              }
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 px-3.5 text-xs font-bold text-indigo-800 dark:text-indigo-200 disabled:opacity-50 cursor-pointer"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Unlock className="h-3.5 w-3.5" />
                              )}
                              <span>Release Block</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </ResponsiveTableScroll>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 2: RESOURCES / ROOM TYPES & HOTEL PROFILE                 */}
      {/* Owner: full setup. Booking staff (v38d): resource add/edit only.  */}
      {/* ================================================================= */}
      {effectiveSubTab === 'setup' && canEditResources && (
        <div className="space-y-5 min-w-0">
          {isStaffMode && (
            <p
              data-testid="staff-resource-editor-note"
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2.5 text-[11px] text-[var(--ps-text-muted)]"
            >
              Read-only view for check-in staff: you can preview {isHotel ? 'room types' : 'courts'} and share the WhatsApp Status slot poster. Pricing, adding/editing {isHotel ? 'rooms' : 'courts'}, booking mode,{' '}
              {isHotel ? 'hotel profile, ' : ''}payout/UPI settings and deleting
              are managed by the business owner.
            </p>
          )}
          {/* Listing-Level Online Booking Mode Configuration (v35b) — owner only */}
          {!isStaffMode && (
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
                  Online Booking Mode &amp; Public &ldquo;Book Now&rdquo; Button
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Choose which booking modal opens when customers tap Book Now on /listing, /explore, /bookings, or /bulletin.
                </p>
              </div>
              <label className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={listingBookingEnabled}
                  onChange={(e) => setListingBookingEnabled(e.target.checked)}
                  className="h-4 w-4 accent-emerald-600"
                />
                <span>Enable Online Bookings</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-9">
                <CustomSelectModal
                  label="Booking Mode"
                  value={listingBookingMode}
                  onChange={(val) =>
                    setListingBookingMode(val as ListingBookingMode)
                  }
                  options={LISTING_BOOKING_MODE_OPTIONS.map((opt) => ({
                    value: opt.value,
                    label: opt.label,
                    description: opt.description,
                  }))}
                  disabled={!listingBookingEnabled}
                  testId="owner-listing-booking-mode-select"
                />
              </div>
              <div className="sm:col-span-3">
                <button
                  type="button"
                  disabled={isSavingBookingMode}
                  onClick={() => void handleSaveBookingModeConfig()}
                  data-testid="owner-save-booking-mode-btn"
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-extrabold text-[var(--ps-accent-fg)] disabled:opacity-50 cursor-pointer"
                >
                  {isSavingBookingMode ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>Save Mode</span>
                </button>
              </div>
            </div>
          </div>
          )}

          {/* Resource / Room Types CRUD */}
          <div className="space-y-3">
            <WorkspaceTableToolbar
              searchQuery={resourceSearch}
              onSearchChange={setResourceSearch}
              searchPlaceholder="Search spaces or room types…"
              filteredCount={filteredResources.length}
              totalCount={resources.length}
              countLabel={isHotel ? 'room types' : 'spaces'}
              hasActiveFilters={resourceSearch.trim().length > 0}
              onResetFilters={() => setResourceSearch('')}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    data-testid="resource-quota-badge"
                    aria-live="polite"
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    {staffQuotaState === 'loading' ? (
                      <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-text-muted)] inline-flex items-center gap-1">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Checking plan limits…
                      </span>
                    ) : staffQuotaState === 'unavailable' ? (
                      <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-text-muted)]">
                        Plan limits unavailable — ask the owner to add spaces
                      </span>
                    ) : (
                      (isHotel
                        ? (['hotel_rooms'] as BookingSubModuleKey[])
                        : BOOKING_SUB_MODULE_KEYS_CAP.filter(
                            (k) =>
                              k !== 'hotel_rooms' &&
                              (isSuperAdminBypass || resolvedBookingModules[k].enabled)
                          )
                      ).map((modKey) => {
                        const st = getSubModuleQuotaStatus(
                          modKey,
                          resolvedBookingModules,
                          resourceCountsByModule,
                          resourceQuotaLimit,
                          resources.length,
                          isSuperAdminBypass
                        );
                        return (
                          <span
                            key={modKey}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                              st.isAtCap
                                ? 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-200'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {BOOKING_SUB_MODULE_META[modKey].shortLabel}: {st.label}
                          </span>
                        );
                      })
                    )}
                  </div>
                  {!isStaffMode && (
                    <button
                      type="button"
                      disabled={staffQuotaState !== 'ready' || !canAddAnyResource}
                      onClick={() => openResourceModal()}
                      data-testid="add-resource-btn"
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-theme-primary px-3 text-xs font-bold text-[hsl(var(--color-primary-foreground))] disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{isHotel ? 'Add Room Type' : 'Add Space'}</span>
                    </button>
                  )}
                </div>
              }
            />

            {staffQuotaState === 'ready' && !canAddAnyResource && !isStaffMode && (
              <div
                data-testid="resource-cap-upgrade-banner"
                className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200"
              >
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    All enabled {isHotel ? 'room' : 'space'} module caps are reached on {planGates.planName}. Add a +4 Extra Bookable Courts pack or upgrade your plan to add more units.
                  </span>
                </span>
                <Link
                  href="/pricing"
                  className="inline-flex min-h-[36px] items-center rounded-lg bg-[var(--ps-accent)] px-3 text-[11px] font-extrabold text-[var(--ps-accent-fg)]"
                >
                  Upgrade Plan →
                </Link>
              </div>
            )}

            <ResponsiveTableScroll minWidthClass="min-w-[740px]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/80 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  <tr>
                    <th className="px-3 py-2.5">Name &amp; Unit</th>
                    <th className="px-3 py-2.5">Rates (₹)</th>
                    <th className="px-3 py-2.5">Inventory &amp; Capacity</th>
                    <th className="px-3 py-2.5">Advance %</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">{isStaffMode ? 'Actions' : 'Edit'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ps-border)]/70">
                  {filteredResources.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-8 text-center text-xs text-[var(--ps-text-muted)]"
                      >
                        No spaces or rooms configured yet. Click &ldquo;Add&rdquo;
                        to create one.
                      </td>
                    </tr>
                  ) : (
                    filteredResources.map((r) => (
                      <tr key={r.id} className="hover:bg-[var(--ps-bg)]/40">
                        <td className="px-3 py-2.5">
                          <p className="font-bold text-[var(--ps-text)]">
                            {r.name}
                          </p>
                          {(r.floor_label || r.room_name) && (
                            <p className="text-[10px] font-semibold text-[var(--ps-accent)]">
                              {[r.floor_label, r.room_name].filter(Boolean).join(' · ')}
                            </p>
                          )}
                          <p className="text-[10px] text-[var(--ps-text-muted)]">
                            {BOOKING_UNIT_FULL_LABELS[r.booking_unit]} ·{' '}
                            {r.addons.length} add-on(s)
                            {r.seat_pricing_mode === 'per_desk' ? ' · 2D Desk Map' : ''}
                          </p>
                          {Array.isArray(r.desk_amenities) && r.desk_amenities.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {r.desk_amenities.slice(0, 4).map((am) => (
                                <span
                                  key={am}
                                  className="rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]"
                                >
                                  {am.replace(/_/g, ' ')}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums">
                          <p className="font-extrabold text-[var(--ps-text)]">
                            {formatBookingInr(r.base_rate_inr)}/
                            {getBookingUnitShortLabel(r.booking_unit)}
                          </p>
                          {r.peak_rate_inr !== null && (
                            <p className="text-[10px] text-amber-700 dark:text-amber-300">
                              Peak {formatBookingInr(r.peak_rate_inr)} (from{' '}
                              {r.peak_start_hour}:00)
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          {r.total_units} unit(s) · Up to {r.max_guests} guests
                        </td>
                        <td className="px-3 py-2.5 font-mono font-bold">
                          {r.advance_percent}%
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                              r.is_active
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                            }`}
                          >
                            {r.is_active ? 'Active' : 'Hidden'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                const rAny = r as ListingBookingResource & {
                                  resource_type?: string | null;
                                  surface_type?: string | null;
                                  team_size_label?: string | null;
                                  slot_duration_mins?: number | null;
                                  open_hour?: number | null;
                                  close_hour?: number | null;
                                  floodlight_included?: boolean | null;
                                  cover_photo_url?: string | null;
                                };
                                setPreviewResource({
                                  id: r.id,
                                  name: r.name,
                                  description: r.description || null,
                                  bookingUnit: r.booking_unit,
                                  resourceType: rAny.resource_type || null,
                                  surfaceType: rAny.surface_type || null,
                                  teamSizeLabel: rAny.team_size_label || null,
                                  slotDurationMins:
                                    rAny.slot_duration_mins ?? 60,
                                  openHour: rAny.open_hour ?? 6,
                                  closeHour: rAny.close_hour ?? 22,
                                  totalUnits: r.total_units,
                                  maxGuests: r.max_guests,
                                  baseRateInr: Number(r.base_rate_inr || 0),
                                  peakRateInr: r.peak_rate_inr,
                                  peakStartHour: r.peak_start_hour,
                                  peakEndHour: r.peak_end_hour,
                                  advancePercent: r.advance_percent,
                                  floodlightIncluded: Boolean(
                                    rAny.floodlight_included
                                  ),
                                  coverPhotoUrl: rAny.cover_photo_url || null,
                                  isActive: r.is_active,
                                  addons: r.addons || [],
                                  venueTitle: selectedListing?.title || null,
                                  locality: selectedListing?.locality || null,
                                  isHotel,
                                });
                              }}
                              data-testid={`booking-resource-preview-${r.id}`}
                              className="inline-flex h-11 min-h-[44px] items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-semibold text-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                            >
                              <Eye className="h-3 w-3" />
                              <span>Preview</span>
                            </button>
                            {!isHotel && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPosterInitialResourceId(r.id);
                                  setIsPosterModalOpen(true);
                                }}
                                data-testid={`booking-resource-poster-${r.id}`}
                                className="inline-flex h-11 min-h-[44px] items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300 cursor-pointer"
                              >
                                <QrCode className="h-3 w-3" />
                                <span>Poster</span>
                              </button>
                            )}
                            {!isStaffMode && (
                              <button
                                type="button"
                                onClick={() => openResourceModal(r)}
                                className="inline-flex h-11 min-h-[44px] items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
                              >
                                <Edit3 className="h-3 w-3" />
                                <span>Edit</span>
                              </button>
                            )}
                            {!isStaffMode && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteResource(r)}
                              aria-label={`Delete ${r.name}`}
                              className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-500 hover:bg-rose-500/20"
                              title="Delete resource"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </ResponsiveTableScroll>
          </div>

          {/* Hotel Profile Card (only for hotel_stay) — owner only (payment/UPI policy) */}
          {isHotel && !isStaffMode && (
            <form
              onSubmit={handleSaveHotelProfile}
              className="rounded-2xl border border-indigo-500/30 bg-[var(--ps-surface)] p-4 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
                <div className="flex items-center gap-2">
                  <BedDouble className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                  <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                    Hotel Profile, Amenities &amp; Hospitality Rules
                  </h3>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hotelForm.is_accepting_bookings}
                    onChange={(e) =>
                      setHotelForm((p) => ({
                        ...p,
                        is_accepting_bookings: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-indigo-600"
                  />
                  <span>Accepting Online Bookings</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Stay Type
                  </span>
                  <CustomSelectModal
                    options={STAY_TYPE_OPTIONS}
                    value={hotelForm.stay_type}
                    onChange={(val) =>
                      setHotelForm((p) => ({
                        ...p,
                        stay_type: val as HotelStayType,
                      }))
                    }
                    label="Select Property Stay Type"
                  />
                </div>

                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Check-In Time
                  </span>
                  <input
                    type="text"
                    value={hotelForm.check_in_time}
                    onChange={(e) =>
                      setHotelForm((p) => ({
                        ...p,
                        check_in_time: e.target.value,
                      }))
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Check-Out Time
                  </span>
                  <input
                    type="text"
                    value={hotelForm.check_out_time}
                    onChange={(e) =>
                      setHotelForm((p) => ({
                        ...p,
                        check_out_time: e.target.value,
                      }))
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
                  />
                </label>
              </div>

              {/* Amenities Checkboxes with Hub Verification Badges */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Property Amenities (Verified by Hub Manager)
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {AMENITY_KEYS.map((key) => {
                    const checked = Boolean(hotelForm.amenities[key]);
                    const verified = Boolean(
                      hotelProfile?.verified_amenities?.[key]
                    );
                    return (
                      <label
                        key={key}
                        className="flex flex-col gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 text-xs cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5 font-semibold text-[var(--ps-text)]">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setHotelForm((p) => ({
                                ...p,
                                amenities: {
                                  ...p.amenities,
                                  [key]: e.target.checked,
                                },
                              }))
                            }
                          />
                          <span>{getAmenityLabel(key)}</span>
                        </span>
                        {checked && (
                          <span
                            className={`text-[9px] font-bold ${
                              verified
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {verified ? 'Verified ✓' : 'Pending Hub Check'}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Cancellation Policy
                  </span>
                  <input
                    type="text"
                    value={hotelForm.cancellation_policy}
                    onChange={(e) =>
                      setHotelForm((p) => ({
                        ...p,
                        cancellation_policy: e.target.value,
                      }))
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Reception ID Requirement Note
                  </span>
                  <input
                    type="text"
                    value={hotelForm.id_requirement_note}
                    onChange={(e) =>
                      setHotelForm((p) => ({
                        ...p,
                        id_requirement_note: e.target.value,
                      }))
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="font-bold text-[var(--ps-text-muted)]">
                  House Rules &amp; Check-In Instructions
                </span>
                <textarea
                  rows={2}
                  value={hotelForm.house_rules}
                  onChange={(e) =>
                    setHotelForm((p) => ({
                      ...p,
                      house_rules: e.target.value,
                    }))
                  }
                  placeholder="Quiet hours after 10 PM, couples/family policy, extra mattress fee..."
                  className="w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-2 text-xs"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Default Advance %
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={hotelForm.advance_percent}
                    onChange={(e) =>
                      setHotelForm((p) => ({
                        ...p,
                        advance_percent: e.target.value,
                      }))
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Property UPI ID
                  </span>
                  <input
                    type="text"
                    placeholder="hotel@upi"
                    value={hotelForm.shop_upi_id}
                    onChange={(e) =>
                      setHotelForm((p) => ({
                        ...p,
                        shop_upi_id: e.target.value,
                      }))
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    UPI Payee Name
                  </span>
                  <input
                    type="text"
                    placeholder="Property Name"
                    value={hotelForm.shop_upi_name}
                    onChange={(e) =>
                      setHotelForm((p) => ({
                        ...p,
                        shop_upi_name: e.target.value,
                      }))
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
                  />
                </label>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isSavingHotel}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 px-3.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  {isSavingHotel ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>Save Hotel Profile</span>
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 3: BOOKING ESCROW SETTLEMENTS (OWNER ONLY)                */}
      {/* ================================================================= */}
      {effectiveSubTab === 'settlements' && !isStaffMode && (
        <div className="space-y-3 min-w-0">
          <WorkspaceTableToolbar
            searchQuery={settlementSearch}
            onSearchChange={setSettlementSearch}
            searchPlaceholder="Search booking code or payout UTR…"
            filteredCount={filteredSettlements.length}
            totalCount={settlements.length}
            countLabel="settlements"
            hasActiveFilters={
              settlementSearch.trim().length > 0 || settlementFilter !== 'all'
            }
            onResetFilters={() => {
              setSettlementSearch('');
              setSettlementFilter('all');
            }}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                ['all', 'locked', 'eligible', 'settled', 'reversed'] as const
              ).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setSettlementFilter(st)}
                  className={`min-h-[44px] rounded-xl px-3 text-xs font-semibold capitalize cursor-pointer ${
                    settlementFilter === st
                      ? 'bg-slate-900 text-white dark:bg-theme-primary dark:text-[hsl(var(--color-primary-foreground))]'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {st === 'locked'
                    ? 'Held'
                    : st === 'eligible'
                      ? 'Ready'
                      : st === 'settled'
                        ? 'Paid Out'
                        : st === 'reversed'
                          ? 'Refunded'
                          : 'All'}
                </button>
              ))}
            </div>
          </WorkspaceTableToolbar>

          <ResponsiveTableScroll minWidthClass="min-w-[680px]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/80 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                <tr>
                  <th className="px-3 py-2.5">Booking Code</th>
                  <th className="px-3 py-2.5">Gross Paid</th>
                  <th className="px-3 py-2.5">Fee</th>
                  <th className="px-3 py-2.5">Net Payout</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Payout Ref</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ps-border)]/70">
                {filteredSettlements.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-xs text-[var(--ps-text-muted)]"
                    >
                      No booking payouts recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredSettlements.map((s) => (
                    <tr key={s.id} className="hover:bg-[var(--ps-bg)]/40">
                      <td className="px-3 py-2.5 font-mono font-bold">
                        {s.booking_code}
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {formatBookingInr(s.gross_amount_inr)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[var(--ps-text-muted)]">
                        {formatBookingInr(s.platform_fee_inr)}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-extrabold text-emerald-700 dark:text-emerald-300">
                        {formatBookingInr(s.net_payout_inr)}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold uppercase">
                          {s.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-[var(--ps-text-muted)]">
                        {s.payout_reference || '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </ResponsiveTableScroll>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 4: INTER-CITY BUS ROUTES, SCHEDULES & COUNTER TICKETING   */}
      {/* ================================================================= */}
      {effectiveSubTab === 'bus_routes' && selectedListing && (
        <OwnerBusRoutesManager
          listingId={selectedListing.id}
          listingTitle={selectedListing.title}
          hubId={selectedListing.hubId}
          isStaffMode={isStaffMode}
          canUseSeatBuilder={fleetEntitlements.canUseSeatBuilder}
          fleetRoutesEnabled={fleetEntitlements.enabled}
          fleetRoutesLimit={fleetEntitlements.limit}
          planName={planGates.planName}
          onNotice={onNotice}
        />
      )}

      {/* ================================================================= */}
      {/* WALK-IN / PHONE BLOCK MODAL (z-[90])                              */}
      {/* ================================================================= */}
      {isHydrated &&
        isWalkInOpen &&
        createPortal(
          <div
            onClick={() => !isSavingWalkIn && setIsWalkInOpen(false)}
            data-scroll-lock="true" className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
          >
            <form
              onSubmit={handleSubmitWalkIn}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[88vh] overflow-y-auto rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-3.5 shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[var(--ps-border)] pb-2.5">
                <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                  + Walk-In / Phone Block
                </h3>
                <button
                  type="button"
                  onClick={() => setIsWalkInOpen(false)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--ps-border)] text-[var(--ps-text-muted)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Space / Room Type *
                  </span>
                  <CustomSelectModal
                    options={walkInResourceOptions}
                    value={walkInResourceId}
                    onChange={(val) => setWalkInResourceId(val)}
                    label="Select Space / Room to Block"
                    placeholder="Select resource"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <CustomDateTimeInput
                    label="Start Date & Time *"
                    mode="datetime"
                    value={walkInStart}
                    onChange={(val) => setWalkInStart(val)}
                    clearable={false}
                    testId="owner-walkin-start"
                  />
                  <CustomDateTimeInput
                    label="End Date & Time *"
                    mode="datetime"
                    value={walkInEnd}
                    onChange={(val) => setWalkInEnd(val)}
                    clearable={false}
                    testId="owner-walkin-end"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="font-bold text-[var(--ps-text-muted)]">
                      Units to Block (max {selectedWalkInResource?.total_units || 1})
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={selectedWalkInResource?.total_units || 1}
                      value={walkInUnits}
                      onChange={(e) => setWalkInUnits(e.target.value)}
                      className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
                    />
                  </label>
                  <div className="space-y-1">
                    <PhoneInput
                      label="Phone (Optional)"
                      variant="sm"
                      value={walkInGuestPhone}
                      onChange={setWalkInGuestPhone}
                      placeholder="98620 00000"
                    />
                  </div>
                </div>

                <label className="block space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Guest / Reference Name *
                  </span>
                  <input
                    type="text"
                    required
                    value={walkInGuestName}
                    onChange={(e) => setWalkInGuestName(e.target.value)}
                    placeholder="e.g., Phone Booking — Lalram"
                    className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Notes (Optional)
                  </span>
                  <input
                    type="text"
                    value={walkInNotes}
                    onChange={(e) => setWalkInNotes(e.target.value)}
                    placeholder="Paid cash advance at reception"
                    className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs"
                  />
                </label>

                {/* v41e: Optional Repeat Toggle & 2-Tap Offline Payment Strip */}
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-[var(--ps-text)]">Repeat Block</span>
                    <div className="flex flex-wrap gap-1">
                      {(['once', 'daily', 'weekly', 'monthly'] as const).map((freq) => (
                        <button
                          key={freq}
                          type="button"
                          onClick={() => setWalkInRepeat(freq)}
                          data-testid={`walkin-repeat-${freq}`}
                          className={`min-h-[32px] rounded-full border px-2.5 text-[10px] font-bold capitalize cursor-pointer ${
                            walkInRepeat === freq
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          {freq}
                        </button>
                      ))}
                    </div>
                  </div>
                  {walkInRepeat !== 'once' && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-[var(--ps-text-muted)]">Occurrences (2–30):</span>
                      <input
                        type="number"
                        min={2}
                        max={30}
                        value={walkInRepeatCount}
                        onChange={(e) => setWalkInRepeatCount(e.target.value)}
                        className="h-10 w-20 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-xs font-mono text-[var(--ps-text)]"
                      />
                    </div>
                  )}
                </div>

                <OfflinePaymentStrip
                  value={walkInPay}
                  onChange={setWalkInPay}
                  defaultAmount={Math.round(Number(selectedWalkInResource?.base_rate_inr || 0))}
                  compact
                  testIdPrefix="walkin-offline-pay"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--ps-border)]">
                <button
                  type="button"
                  onClick={() => setIsWalkInOpen(false)}
                  className="h-11 rounded-lg border border-[var(--ps-border)] px-3 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingWalkIn}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  {isSavingWalkIn ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Lock className="h-3.5 w-3.5" />
                  )}
                  <span>Lock Slot / Room</span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* ================================================================= */}
      {/* ADD / EDIT RESOURCE MODAL (z-[90])                                */}
      {/* ================================================================= */}
      {isHydrated &&
        isResourceModalOpen &&
        createPortal(
          <div
            onClick={handleDismissResourceModal}
            data-scroll-lock="true" className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
          >
            <form
              onSubmit={handleSaveResource}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-3.5 shadow-2xl text-xs"
            >
              <div className="flex items-center justify-between border-b border-[var(--ps-border)] pb-2.5">
                <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                  {editingResourceId
                    ? 'Edit Space / Room Type'
                    : 'Add Space / Room Type'}
                </h3>
                <button
                  type="button"
                  onClick={handleCancelResourceModal}
                  disabled={isSavingResource}
                  aria-label="Close"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-[var(--ps-text-muted)]">
                  Quick Type Presets
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(isHotel
                    ? [
                        'Standard Double Room',
                        'Deluxe AC Room',
                        'Family Suite',
                        'Dormitory Bed',
                      ]
                    : [
                        '5v5 Turf Arena',
                        '7v7 Football Ground',
                        'Badminton Court',
                        'Banquet / Conference Hall',
                        'Event Stage / Venue',
                      ]
                  ).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setResForm((p) => ({ ...p, name: preset }))
                      }
                      className={`min-h-[44px] rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                        resForm.name === preset
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-text)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1 sm:col-span-2">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Name *
                  </span>
                  <input
                    type="text"
                    required
                    value={resForm.name}
                    onChange={(e) =>
                      setResForm((p) => ({ ...p, name: e.target.value }))
                    }
                    placeholder={
                      isHotel ? 'Deluxe Double Room' : '5v5 Turf Arena A'
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5"
                  />
                </label>

                <label className="space-y-1 sm:col-span-2">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Short Description &amp; Included Features
                  </span>
                  <input
                    type="text"
                    value={resForm.description}
                    onChange={(e) =>
                      setResForm((p) => ({ ...p, description: e.target.value }))
                    }
                    placeholder={
                      isHotel
                        ? 'King bed, mountain view, Wi-Fi, geyser'
                        : 'FIFA-grade turf, changing room, drinking water'
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5"
                  />
                  <div className="flex flex-wrap gap-1 pt-1">
                    {(isHotel
                      ? [
                          'AC',
                          'Attached Bath',
                          'Free Wi-Fi',
                          'Hot Water',
                          'Breakfast Included',
                        ]
                      : [
                          'Floodlights',
                          'Parking',
                          'Changing Room',
                          'Power Backup',
                          'Sound System',
                        ]
                    ).map((tag) => {
                      const included = resForm.description
                        .toLowerCase()
                        .includes(tag.toLowerCase());
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() =>
                            setResForm((p) => {
                              if (included) return p;
                              const nextDesc = p.description.trim()
                                ? `${p.description.trim()} · ${tag}`
                                : tag;
                              return { ...p, description: nextDesc };
                            })
                          }
                          className={`min-h-[36px] rounded-md border px-2 text-[11px] font-semibold ${
                            included
                              ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          + {tag}
                        </button>
                      );
                    })}
                  </div>
                </label>

                <div className="sm:col-span-2">
                  <QuickImageUploadField
                    label="Space / Room Cover Photo (Optional)"
                    value={resForm.cover_photo_url}
                    entityType="resource_photo"
                    entityId={selectedListing?.id}
                    hubId={selectedListing?.hubId}
                    stagedFile={resourceStagedFile}
                    onStageFile={setResourceStagedFile}
                    onUploaded={(nextUrl) => {
                      setResForm((p) => ({ ...p, cover_photo_url: nextUrl }));
                    }}
                  />
                </div>

                {!isHotel && (
                  <>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[var(--ps-text-muted)]">
                          Space / Resource Type
                        </span>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                            selectedFormQuota.isAtCap && !editingResourceId
                              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200'
                              : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          {BOOKING_SUB_MODULE_META[selectedFormSubModule].shortLabel}:{' '}
                          {selectedFormQuota.label}
                        </span>
                      </div>
                      <CustomSelectModal
                        options={(() => {
                          const opts = partitionedResourceTypes.selectable.map((t) => ({
                            value: t.value,
                            label: t.label,
                          }));
                          if (
                            editingResourceId &&
                            resForm.resource_type &&
                            !opts.some((o) => o.value === resForm.resource_type)
                          ) {
                            const legacyHit = TURF_RESOURCE_TYPES.find(
                              (t) => t.value === resForm.resource_type
                            );
                            opts.unshift({
                              value: resForm.resource_type,
                              label: legacyHit?.label || resForm.resource_type,
                            });
                          }
                          return opts;
                        })()}
                        value={resForm.resource_type}
                        onChange={(val) =>
                          setResForm((p) => ({ ...p, resource_type: val }))
                        }
                        label="Select Space Type"
                      />
                    </div>

                    {!editingResourceId && selectedFormQuota.isAtCap && (
                      <div className="sm:col-span-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">
                          {BOOKING_SUB_MODULE_META[selectedFormSubModule].shortLabel} cap reached ({selectedFormQuota.label} on {planGates.planName}). Switch to another enabled type or upgrade.
                        </span>
                        <Link
                          href="/pricing"
                          className="font-extrabold text-[var(--ps-accent)] hover:underline"
                        >
                          Upgrade Plan →
                        </Link>
                      </div>
                    )}

                    <LockedBookingSubModulesNote
                      locked={partitionedResourceTypes.locked}
                      planName={planGates.planName}
                    />

                    {isTurfStyleResourceType(resForm.resource_type) && (
                      <>
                        <div className="space-y-1">
                          <span className="font-bold text-[var(--ps-text-muted)]">
                            Sport Type
                          </span>
                          <CustomSelectModal
                            options={SPORT_TYPE_OPTIONS}
                            value={resForm.sport_type}
                            onChange={(val) =>
                              setResForm((p) => {
                                const nextTeam =
                                  val === 'futsal_5v5'
                                    ? '5v5'
                                    : val === 'football_7v7'
                                      ? '7v7'
                                      : val === 'volleyball'
                                        ? '6v6'
                                        : val === 'badminton'
                                          ? 'Singles / Doubles'
                                          : val === 'basketball'
                                            ? '5v5'
                                            : val === 'box_cricket'
                                              ? 'Box Cricket'
                                              : p.team_size_label;
                                const nextSurface =
                                  val === 'badminton'
                                    ? 'Synthetic Mat / Wooden Indoor'
                                    : val === 'volleyball'
                                      ? 'Floodlit Outdoor Court'
                                      : p.surface_type;
                                return {
                                  ...p,
                                  sport_type: val,
                                  team_size_label: nextTeam,
                                  surface_type: nextSurface,
                                };
                              })
                            }
                            label="Select Sport Type"
                            testId="resource-sport-type-select"
                          />
                        </div>

                        <div className="space-y-1">
                          <span className="font-bold text-[var(--ps-text-muted)]">
                            Turf Surface
                          </span>
                          <CustomSelectModal
                            options={TURF_SURFACE_OPTIONS.map((s) => ({
                              value: s.value,
                              label: s.label,
                            }))}
                            value={resForm.surface_type}
                            onChange={(val) =>
                              setResForm((p) => ({ ...p, surface_type: val }))
                            }
                            label="Select Turf Surface"
                          />
                        </div>

                        <div className="space-y-1">
                          <span className="font-bold text-[var(--ps-text-muted)]">
                            Team Format
                          </span>
                          <CustomSelectModal
                            options={TURF_TEAM_SIZE_OPTIONS.map((t) => ({
                              value: t.value,
                              label: t.label,
                            }))}
                            value={resForm.team_size_label}
                            onChange={(val) =>
                              setResForm((p) => ({ ...p, team_size_label: val }))
                            }
                            label="Select Team Size"
                          />
                        </div>

                        <label className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 cursor-pointer self-end">
                          <input
                            type="checkbox"
                            checked={resForm.floodlight_included}
                            onChange={(e) =>
                              setResForm((p) => ({
                                ...p,
                                floodlight_included: e.target.checked,
                              }))
                            }
                            className="h-4 w-4 rounded"
                          />
                          <span className="text-xs font-bold text-[var(--ps-text)]">
                            Floodlights Included
                          </span>
                        </label>
                      </>
                    )}

                    {resForm.resource_type === 'study_desk' &&
                      (isSuperAdminBypass ||
                        Boolean(resolvedBookingModules.study_desks.enabled)) && (
                        <StudyDeskConfigSection
                          config={studyDeskConfig}
                          baseRateInr={Number(resForm.base_rate_inr || 0)}
                          onChange={setStudyDeskConfig}
                          onTotalDesksChange={(count) =>
                            setResForm((p) => ({
                              ...p,
                              total_units: String(count),
                            }))
                          }
                        />
                      )}
                  </>
                )}

                <div className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Booking Unit
                  </span>
                  <CustomSelectModal
                    options={BOOKING_UNIT_OPTIONS}
                    value={resForm.booking_unit}
                    onChange={(val) =>
                      setResForm((p) => ({
                        ...p,
                        booking_unit: val as BookingUnit,
                      }))
                    }
                    label="Select Booking Unit"
                  />
                </div>

                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    {isHotel ? 'Base Rate (₹) *' : 'Off-Peak / Base Rate (₹) *'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    required
                    value={resForm.base_rate_inr}
                    onChange={(e) =>
                      setResForm((p) => ({
                        ...p,
                        base_rate_inr: e.target.value,
                      }))
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Peak Rate (₹, Optional)
                  </span>
                  <input
                    type="number"
                    min={0}
                    value={resForm.peak_rate_inr}
                    onChange={(e) =>
                      setResForm((p) => ({
                        ...p,
                        peak_rate_inr: e.target.value,
                      }))
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Peak Window (Start–End Hr)
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={23}
                      value={resForm.peak_start_hour}
                      onChange={(e) =>
                        setResForm((p) => ({
                          ...p,
                          peak_start_hour: e.target.value,
                        }))
                      }
                      placeholder="18"
                      className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5"
                    />
                    <input
                      type="number"
                      min={1}
                      max={24}
                      value={resForm.peak_end_hour}
                      onChange={(e) =>
                        setResForm((p) => ({
                          ...p,
                          peak_end_hour: e.target.value,
                        }))
                      }
                      placeholder="22"
                      className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5"
                    />
                  </div>
                </label>

                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Total Units (Rooms/Courts)
                  </span>
                  <input
                    type="number"
                    min={1}
                    value={resForm.total_units}
                    onChange={(e) =>
                      setResForm((p) => ({ ...p, total_units: e.target.value }))
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Max Guests / Unit
                  </span>
                  <input
                    type="number"
                    min={1}
                    value={resForm.max_guests}
                    onChange={(e) =>
                      setResForm((p) => ({ ...p, max_guests: e.target.value }))
                    }
                    className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Open / Close Hours (IST)
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={23}
                      value={resForm.open_hour}
                      onChange={(e) =>
                        setResForm((p) => ({ ...p, open_hour: e.target.value }))
                      }
                      className="h-11 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2"
                    />
                    <input
                      type="number"
                      min={1}
                      max={24}
                      value={resForm.close_hour}
                      onChange={(e) =>
                        setResForm((p) => ({ ...p, close_hour: e.target.value }))
                      }
                      className="h-11 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2"
                    />
                  </div>
                </label>

                <label className="space-y-1">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Advance % &amp; Slot Mins
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={resForm.advance_percent}
                      onChange={(e) =>
                        setResForm((p) => ({
                          ...p,
                          advance_percent: e.target.value,
                        }))
                      }
                      placeholder="30%"
                      className="h-11 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2"
                    />
                    <input
                      type="number"
                      min={15}
                      value={resForm.slot_duration_mins}
                      onChange={(e) =>
                        setResForm((p) => ({
                          ...p,
                          slot_duration_mins: e.target.value,
                        }))
                      }
                      placeholder="60m"
                      className="h-11 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2"
                    />
                  </div>
                </label>
              </div>

              {/* v40x: Hybrid Booking Modes, Payment Policy & Tiered Time-Band Rates */}
              {!isHotel && (
                <fieldset className="space-y-3 rounded-xl border border-[var(--ps-border)] p-3" data-testid="resource-pricing-policy-v40x">
                  <legend className="px-1 font-bold text-[var(--ps-text-muted)]">Booking Modes &amp; Payment Policy</legend>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <span className="font-bold text-[var(--ps-text-muted)]">Payment Policy</span>
                      <CustomSelectModal
                        options={PAYMENT_POLICY_OPTIONS}
                        value={resForm.payment_policy_mode}
                        onChange={(val) => {
                          const mode = val as PaymentPolicyMode;
                          setResForm((p) => ({
                            ...p,
                            payment_policy_mode: mode,
                            advance_percent:
                              mode === 'pay_at_venue'
                                ? '0'
                                : mode === 'full_prepaid_upi'
                                  ? '100'
                                  : p.advance_percent === '0' || p.advance_percent === '100'
                                    ? '30'
                                    : p.advance_percent,
                          }));
                        }}
                        label="Payment Policy"
                        testId="resource-payment-policy-select"
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="font-bold text-[var(--ps-text-muted)]">Allowed Booking Units (Hybrid)</span>
                      <div className="flex flex-wrap gap-1.5">
                        {(['hourly', 'half_day', 'full_day'] as BookingUnit[]).map((u) => {
                          const active = resForm.allowed_booking_units.includes(u) || resForm.booking_unit === u;
                          return (
                            <button
                              key={u}
                              type="button"
                              aria-pressed={active}
                              data-testid={`resource-allow-unit-${u}`}
                              onClick={() => {
                                if (u === resForm.booking_unit) return;
                                setResForm((p) => ({
                                  ...p,
                                  allowed_booking_units: active
                                    ? p.allowed_booking_units.filter((x) => x !== u)
                                    : [...p.allowed_booking_units, u],
                                }));
                              }}
                              className={`min-h-[44px] rounded-lg border px-2.5 text-[11px] font-bold cursor-pointer ${
                                active
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                              }`}
                            >
                              {u === 'hourly' ? 'Hourly' : u === 'half_day' ? 'Half-Day' : 'Full-Day'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  {(resForm.allowed_booking_units.includes('half_day') ||
                    resForm.allowed_booking_units.includes('full_day')) && (
                    <div className="grid grid-cols-2 gap-2">
                      {resForm.allowed_booking_units.includes('half_day') && (
                        <label className="space-y-1">
                          <span className="font-bold text-[var(--ps-text-muted)]">Half-Day Rate (₹)</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="e.g. 6000"
                            value={resForm.half_day_rate_inr}
                            onChange={(e) => setResForm((p) => ({ ...p, half_day_rate_inr: e.target.value }))}
                            className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5"
                            data-testid="resource-half-day-rate-input"
                          />
                        </label>
                      )}
                      {resForm.allowed_booking_units.includes('full_day') && (
                        <label className="space-y-1">
                          <span className="font-bold text-[var(--ps-text-muted)]">Full-Day Rate (₹)</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="e.g. 11000"
                            value={resForm.full_day_rate_inr}
                            onChange={(e) => setResForm((p) => ({ ...p, full_day_rate_inr: e.target.value }))}
                            className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5"
                            data-testid="resource-full-day-rate-input"
                          />
                        </label>
                      )}
                    </div>
                  )}

                  {/* Tiered Time-Band Pricing Rules Editor */}
                  <div className="space-y-2 pt-1 border-t border-[var(--ps-border)]/60">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-bold text-[var(--ps-text)]">Tiered Time-Band Rates</p>
                        <p className="text-[10px] text-[var(--ps-text-muted)]">Optional: override hourly rate per time band (e.g., Daytime 6–16 ₹800, Floodlight 17–22 ₹1400)</p>
                      </div>
                      <button
                        type="button"
                        data-testid="add-pricing-band-btn"
                        onClick={() =>
                          setResForm((p) => ({
                            ...p,
                            slot_pricing_rules: [
                              ...p.slot_pricing_rules,
                              { start_hour: 17, end_hour: 22, rate_inr: 1400, label: 'Floodlight Peak' },
                            ],
                          }))
                        }
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-2.5 text-[11px] font-bold text-[var(--ps-accent)] cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add Band</span>
                      </button>
                    </div>
                    {resForm.slot_pricing_rules.length > 0 && (
                      <div className="space-y-1.5">
                        {resForm.slot_pricing_rules.map((band, idx) => (
                          <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                            <input
                              type="number"
                              min={0}
                              max={23}
                              value={band.start_hour}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setResForm((p) => ({
                                  ...p,
                                  slot_pricing_rules: p.slot_pricing_rules.map((b, i) =>
                                    i === idx ? { ...b, start_hour: val } : b
                                  ),
                                }));
                              }}
                              aria-label="Band start hour"
                              className="col-span-2 h-11 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-center font-mono text-[11px]"
                            />
                            <input
                              type="number"
                              min={1}
                              max={24}
                              value={band.end_hour}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setResForm((p) => ({
                                  ...p,
                                  slot_pricing_rules: p.slot_pricing_rules.map((b, i) =>
                                    i === idx ? { ...b, end_hour: val } : b
                                  ),
                                }));
                              }}
                              aria-label="Band end hour"
                              className="col-span-2 h-11 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-center font-mono text-[11px]"
                            />
                            <input
                              type="number"
                              min={0}
                              value={band.rate_inr}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setResForm((p) => ({
                                  ...p,
                                  slot_pricing_rules: p.slot_pricing_rules.map((b, i) =>
                                    i === idx ? { ...b, rate_inr: val } : b
                                  ),
                                }));
                              }}
                              aria-label="Band hourly rate INR"
                              placeholder="₹"
                              className="col-span-3 h-11 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-[11px]"
                            />
                            <input
                              type="text"
                              value={band.label || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setResForm((p) => ({
                                  ...p,
                                  slot_pricing_rules: p.slot_pricing_rules.map((b, i) =>
                                    i === idx ? { ...b, label: val } : b
                                  ),
                                }));
                              }}
                              aria-label="Band label"
                              placeholder="Label"
                              className="col-span-4 h-11 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px]"
                            />
                            <button
                              type="button"
                              aria-label="Remove pricing band"
                              onClick={() =>
                                setResForm((p) => ({
                                  ...p,
                                  slot_pricing_rules: p.slot_pricing_rules.filter((_, i) => i !== idx),
                                }))
                              }
                              className="col-span-1 inline-flex h-11 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                        <p className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                          Preview:{' '}
                          {resForm.slot_pricing_rules
                            .map((b) => `${b.label || 'Band'} ${b.start_hour}–${b.end_hour}h: ₹${b.rate_inr}`)
                            .join(' · ')}
                        </p>
                      </div>
                    )}
                  </div>
                </fieldset>
              )}

              {/* v40-SIM2: weekly off-day & blackout dates */}
              <fieldset className="space-y-2 rounded-xl border border-[var(--ps-border)] p-3" data-testid="resource-closed-days">
                <legend className="px-1 font-bold text-[var(--ps-text-muted)]">Closed days (no online bookings)</legend>
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                  {WEEKDAY_SHORT.map((day, idx) => {
                    const off = resForm.weekly_off_days.includes(idx);
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={off}
                        data-testid={`resource-off-day-${idx}`}
                        onClick={() =>
                          setResForm((p) => ({
                            ...p,
                            weekly_off_days: off
                              ? p.weekly_off_days.filter((d) => d !== idx)
                              : [...p.weekly_off_days, idx],
                          }))
                        }
                        className={`min-h-[44px] rounded-lg border text-[11px] font-bold cursor-pointer ${
                          off
                            ? 'border-rose-500/50 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
                <CustomDateTimeInput
                  label="Add a blackout date"
                  mode="date"
                  value=""
                  onChange={(val) => {
                    if (!val) return;
                    setResForm((p) =>
                      p.blackout_dates.includes(val) ? p : { ...p, blackout_dates: [...p.blackout_dates, val] }
                    );
                  }}
                  testId="resource-blackout-date"
                />
                {resForm.blackout_dates.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {resForm.blackout_dates.map((date) => (
                      <button
                        key={date}
                        type="button"
                        aria-label={`Remove blackout date ${date}`}
                        onClick={() =>
                          setResForm((p) => ({ ...p, blackout_dates: p.blackout_dates.filter((d) => d !== date) }))
                        }
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-bold cursor-pointer"
                      >
                        <span>{date}</span>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    ))}
                  </div>
                )}
              </fieldset>

              {/* Dynamic Add-Ons */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[var(--ps-text-muted)]">
                    Optional Add-Ons
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setResForm((p) => ({
                        ...p,
                        addons: [
                          ...p.addons,
                          { key: '', label: '', price_inr: 200, per_unit: false },
                        ],
                      }))
                    }
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-[var(--ps-border)] px-2 text-[11px] font-bold"
                  >
                    <Plus className="h-3 w-3" />
                    Add
                  </button>
                </div>
                {resForm.addons.map((addon, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      placeholder="Label (e.g. Floodlights)"
                      value={addon.label}
                      onChange={(e) =>
                        setResForm((p) => ({
                          ...p,
                          addons: p.addons.map((a, i) =>
                            i === idx ? { ...a, label: e.target.value } : a
                          ),
                        }))
                      }
                      className="h-11 min-w-0 flex-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2"
                    />
                    <input
                      type="number"
                      min={0}
                      placeholder="₹"
                      value={addon.price_inr}
                      onChange={(e) =>
                        setResForm((p) => ({
                          ...p,
                          addons: p.addons.map((a, i) =>
                            i === idx
                              ? { ...a, price_inr: Number(e.target.value || 0) }
                              : a
                          ),
                        }))
                      }
                      className="h-11 w-20 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2"
                    />
                    <label className="inline-flex items-center gap-1 text-[10px]">
                      <input
                        type="checkbox"
                        checked={Boolean(addon.per_unit)}
                        onChange={(e) =>
                          setResForm((p) => ({
                            ...p,
                            addons: p.addons.map((a, i) =>
                              i === idx
                                ? { ...a, per_unit: e.target.checked }
                                : a
                            ),
                          }))
                        }
                      />
                      <span>/unit</span>
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setResForm((p) => ({
                          ...p,
                          addons: p.addons.filter((_, i) => i !== idx),
                        }))
                      }
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={resForm.is_active}
                  onChange={(e) =>
                    setResForm((p) => ({ ...p, is_active: e.target.checked }))
                  }
                />
                <span>Active &amp; Bookable Online</span>
              </label>

              <ItemRefundPolicyField
                useCustomPolicy={resForm.use_custom_refund_policy}
                onUseCustomPolicyChange={(next) =>
                  setResForm((p) => ({ ...p, use_custom_refund_policy: next }))
                }
                customPolicyHtml={resForm.payment_refund_policy}
                onCustomPolicyChange={(html) =>
                  setResForm((p) => ({ ...p, payment_refund_policy: html }))
                }
                itemLabel={isHotel ? 'this room type' : 'this bookable space'}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ps-border)]">
                <button
                  type="button"
                  onClick={() =>
                    setPreviewResource({
                      id: editingResourceId || 'draft-resource',
                      name: resForm.name.trim() || 'Untitled Space / Room Type',
                      description: resForm.description.trim() || null,
                      bookingUnit: resForm.booking_unit,
                      resourceType: resForm.resource_type || null,
                      surfaceType: resForm.surface_type || null,
                      teamSizeLabel: resForm.team_size_label || null,
                      slotDurationMins: Number(
                        resForm.slot_duration_mins || 60
                      ),
                      openHour: Number(resForm.open_hour || 6),
                      closeHour: Number(resForm.close_hour || 22),
                      totalUnits: Number(resForm.total_units || 1),
                      maxGuests: Number(resForm.max_guests || 2),
                      baseRateInr: Number(resForm.base_rate_inr || 0),
                      peakRateInr:
                        resForm.peak_rate_inr !== ''
                          ? Number(resForm.peak_rate_inr)
                          : null,
                      peakStartHour: Number(resForm.peak_start_hour || 17),
                      peakEndHour: Number(resForm.peak_end_hour || 22),
                      advancePercent: Number(resForm.advance_percent || 30),
                      floodlightIncluded: resForm.floodlight_included,
                      coverPhotoUrl: resForm.cover_photo_url || null,
                      isActive: resForm.is_active,
                      addons: resForm.addons || [],
                      venueTitle: selectedListing?.title || null,
                      locality: selectedListing?.locality || null,
                      isHotel,
                    })
                  }
                  data-testid="resource-modal-live-preview-btn"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
                >
                  <Eye className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Live Preview</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCancelResourceModal}
                    className="min-h-[44px] rounded-lg border border-[var(--ps-border)] px-3.5 font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingResource}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-theme-primary px-3.5 font-bold text-[hsl(var(--color-primary-foreground))] disabled:opacity-50"
                  >
                    {isSavingResource ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    <span>Save Resource</span>
                  </button>
                </div>
              </div>
            </form>
          </div>,
          document.body
        )}

      {confirmDialog}

      {/* Booking Cancellation Reason FormModal (v18b) */}
      <FormModal
        isOpen={Boolean(cancelBookingTarget)}
        onClose={() => {
          setCancelBookingTarget(null);
          setCancelBookingReason('');
          setCancelBookingTouched(false);
          setCancelBookingSubmitted(false);
        }}
        title={
          cancelBookingTarget
            ? `Cancel Booking ${cancelBookingTarget.booking_code}`
            : 'Cancel Booking'
        }
        subtitle="Provide a clear cancellation reason for the guest and audit log."
        isDirty={cancelBookingReason.trim().length > 0}
        isValid={cancelBookingReason.trim().length >= 5}
        validationSummary={
          cancelBookingSubmitted && cancelBookingReason.trim().length < 5
            ? ['Please provide a cancellation reason (at least 5 characters).']
            : undefined
        }
        onSubmitAttempt={() => setCancelBookingSubmitted(true)}
        isSubmitting={Boolean(
          cancelBookingTarget && busyBookingId === cancelBookingTarget.id
        )}
        submitLabel="Confirm Cancellation"
        cancelLabel="Keep Booking"
        confirmSubmitTitle="Cancel Guest Booking?"
        confirmSubmitDescription="Immediately releases the reserved slot/room and notifies the guest."
        confirmSubmitVariant="danger"
        maxWidthClassName="max-w-md"
        cautions={[
          'Cancelling immediately releases the reserved slot/room and notifies the guest. Prepaid deposits follow platform refund rules.',
        ]}
        onSubmit={async () => {
          const trimmed = cancelBookingReason.trim();
          if (!cancelBookingTarget || trimmed.length < 5) return;
          const target = cancelBookingTarget;
          setCancelBookingTarget(null);
          setCancelBookingReason('');
          setCancelBookingTouched(false);
          setCancelBookingSubmitted(false);
          await handleBookingAction(target, 'cancel_booking', trimmed);
        }}
      >
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-[var(--ps-text)]">
            Cancellation Reason *
          </label>
          <textarea
            rows={3}
            value={cancelBookingReason}
            onChange={(e) => {
              setCancelBookingTouched(true);
              setCancelBookingReason(e.target.value);
            }}
            onBlur={() => setCancelBookingTouched(true)}
            placeholder="e.g. Facility maintenance, unexpected closure, or requested by guest…"
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
          />
          {(cancelBookingSubmitted || cancelBookingTouched) &&
            cancelBookingReason.trim().length < 5 && (
              <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                Please provide a cancellation reason (at least 5 characters).
              </p>
            )}
        </div>
      </FormModal>

      {/* Pro Subscription Checkout Modal (z-[90]) */}
      <UniversalPaymentModal
        open={Boolean(upgradeIntent)}
        intent={upgradeIntent}
        title={upgradePlanLabel || 'Pro Subscription'}
        subtitle="Activate instant online bookings & protected payments"
        onSubmitted={() => {
          setUpgradeIntent(null);
          emitNotice(
            'success',
            'Subscription payment submitted! Entitlement updates automatically upon verification.'
          );
          void loadWorkspaceData();
        }}
        onClose={() => setUpgradeIntent(null)}
      />

      {/* In-Console Live Preview Modal for Bookable Spaces & Room Types */}
      <ConsoleLivePreviewModal
        target={
          previewResource
            ? {
                kind: 'booking_resource',
                resource: previewResource,
                isDraft: true,
                subtitle: previewResource.venueTitle
                  ? `${previewResource.name} · ${previewResource.venueTitle}`
                  : previewResource.name,
              }
            : null
        }
        onClose={() => setPreviewResource(null)}
      />

      {/* WhatsApp Status Weekly Slot Poster (Multi-Court Selector) */}
      <QrKitStudioModal
        open={isPosterModalOpen}
        onClose={() => setIsPosterModalOpen(false)}
        listing={
          selectedListing
            ? {
                id: selectedListing.id,
                title: selectedListing.title,
                vertical: activeVertical,
              }
            : null
        }
        brandedUnlocked={true}
        initialTemplate="status_slots"
        resources={resources.map((r) => ({ id: r.id, name: r.name }))}
        initialResourceId={posterInitialResourceId}
      />
    </div>
  );
}

export default OwnerBookingManager;
