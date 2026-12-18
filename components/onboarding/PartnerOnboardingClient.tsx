'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { matchPndTierForVehicle } from '@/lib/vehicles/vehicle-options';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  ArrowRight,
  Briefcase,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  FileText,
  Gift,
  Loader2,
  Lock,
  Megaphone,
  MessageCircle,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Store,
  Truck,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  useAppConfig,
  useHub,
} from '@/components/providers/AppConfigProvider';
import { PhoneInputWithCountry } from '@/components/ui/PhoneInputWithCountry';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import {
  LocalityCombobox,
  type LocalitySelection,
} from '@/components/ui/LocalityCombobox';
import { SuggestLocalityModal } from '@/components/shared/SuggestLocalityModal';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { useModalLock } from '@/hooks/useModalLock';
import { normalizeSubscribablePlanRoles } from '@/lib/auth/role-registry';
import { useAuth } from '@/lib/auth';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { compressImageWithPreset } from '@/lib/media/image-compressor';
import {
  capturePendingReferralCodeFromSearch,
  clearPendingReferralCode,
  normalizeReferralCode,
  readPendingReferralCode,
} from '@/lib/referrals/pending-ref';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { PHONE_REGEX } from '@/lib/validators';
import { guardWrite } from '@/lib/supabase/write-guard';
import { discardStagedStoragePaths } from '@/hooks/useStagedMedia';
import { authedRpc } from '@/lib/supabase/authed-rpc';
import { VerifiedPartnerFastTrackCard } from '@/components/onboarding/VerifiedPartnerFastTrackCard';

export type OnboardingTrackId = 'business_owner' | 'driver' | 'advertiser';

export interface UploadedKycDoc {
  doc_type: string;
  label: string;
  storage_path: string;
  bucket_id: string;
  uploaded_at: string;
  file_name?: string;
}

interface PartnerApplicationRow {
  id: string;
  application_code: string;
  applicant_id: string;
  hub_id: string;
  application_type: OnboardingTrackId;
  status: 'submitted' | 'under_review' | 'changes_requested' | 'approved' | 'rejected';
  full_name: string;
  phone: string;
  whatsapp_number: string | null;
  preferred_contact: 'whatsapp' | 'phone';
  locality: string | null;
  business_name: string | null;
  business_vertical: string | null;
  vehicle_type: string | null;
  vehicle_reg_no: string | null;
  license_no: string | null;
  organization_name: string | null;
  registration_fee_inr: number;
  fee_acknowledged: boolean;
  referral_code_used: string | null;
  kyc_documents: UploadedKycDoc[];
  applicant_notes: string | null;
  reviewer_notes: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface KycDocRequirement {
  docType: string;
  label: string;
  helper: string;
  required: boolean;
}

const TRACK_CONFIG: Record<
  OnboardingTrackId,
  {
    querySlug: 'business' | 'driver' | 'advertiser';
    title: string;
    shortTitle: string;
    subtitle: string;
    icon: typeof Store;
    referralType:
      | 'partner_onboarding'
      | 'driver_onboarding'
      | 'advertiser_onboarding';
    workspaceHat: string;
    workspaceLabel: string;
    kycDocs: KycDocRequirement[];
  }
> = {
  business_owner: {
    querySlug: 'business',
    title: 'Shop, Café, Print, Venue, Stay or Property Partner',
    shortTitle: 'Business Partner',
    subtitle:
      'List your storefront, accept online orders or slot bookings, print receipts with POS billing, and invite staff.',
    icon: Store,
    referralType: 'partner_onboarding',
    workspaceHat: 'owner',
    workspaceLabel: 'My Business',
    kycDocs: [
      {
        docType: 'gov_id',
        label: 'Government ID (Aadhaar / PAN)',
        helper: 'Clear photo or PDF of owner Aadhaar or PAN card',
        required: true,
      },
      {
        docType: 'storefront_photo',
        label: 'Business / Storefront Photo',
        helper: 'Front photo of your shop, office, venue, or workspace',
        required: true,
      },
      {
        docType: 'trade_license',
        label: 'Trade License / FSSAI / Patta Proof',
        helper: 'Optional proof for faster verified badge approval',
        required: false,
      },
    ],
  },
  driver: {
    querySlug: 'driver',
    title: 'Pick N Drop Rider (On-Demand Local Delivery & Rides)',
    shortTitle: 'Pick N Drop Driver',
    subtitle:
      'Accept on-demand local parcel, taxi & LPG jobs across 5 eligible vehicle tiers (Cycle Rickshaw, Scooty/Two-Wheeler, E-Rickshaw/Auto, Mini Van/Alto, Pickup Truck/Bolero). Driving License & RC KYC required.',
    icon: Truck,
    referralType: 'driver_onboarding',
    workspaceHat: 'driver',
    workspaceLabel: 'Driver Console',
    kycDocs: [
      {
        docType: 'gov_id',
        label: 'Government ID (Aadhaar / Voter ID)',
        helper: 'Clear front image or PDF of your government ID',
        required: true,
      },
      {
        docType: 'driving_license',
        label: 'Driving License',
        helper: 'Valid driving license matching your vehicle class',
        required: true,
      },
      {
        docType: 'vehicle_rc',
        label: 'Vehicle RC / Vehicle Photo',
        helper: 'Registration certificate or photo showing number plate',
        required: true,
      },
      {
        docType: 'driver_photo',
        label: 'Driver Photo',
        helper: 'Recent clear headshot for customer safety verification',
        required: true,
      },
    ],
  },
  advertiser: {
    querySlug: 'advertiser',
    title: 'Bulletin Publisher & Event Organizer',
    shortTitle: 'Bulletin Publisher',
    subtitle:
      'Post verified local announcements, job openings, community events, and shop deals to the district bulletin board.',
    icon: Megaphone,
    referralType: 'advertiser_onboarding',
    // v21a (P0-23): advertisers land on their own Advertiser Desk hat
    workspaceHat: 'advertiser',
    workspaceLabel: 'Advertiser Desk',
    kycDocs: [
      {
        docType: 'gov_id',
        label: 'Government ID (Aadhaar / PAN)',
        helper: 'Organizer or authorized representative ID proof',
        required: true,
      },
      {
        docType: 'auth_letter',
        label: 'Authorization Letter / Org Proof',
        helper: 'Optional letterhead, society reg, or brand proof',
        required: false,
      },
    ],
  },
};

const BUSINESS_VERTICAL_OPTIONS: CustomSelectOption[] = [
  { value: 'print_digital', label: 'Print & Digital Services', description: 'Photocopy, PDF printing, banners, CSC' },
  { value: 'restaurant_food', label: 'Restaurant / Café / Bakery', description: 'Digital menu, takeaway & food delivery' },
  { value: 'shop_catalogue', label: 'Local Shop / Retail Store', description: 'Daily needs, hardware, electronics, apparel' },
  { value: 'booking_venue', label: 'Sports Turf / Event Hall / Venue', description: 'Hourly or slot-based venue bookings' },
  { value: 'hotel_stay', label: 'Hotel / Homestay / Lodge', description: 'Nightly room stays & hospitality' },
  { value: 'real_estate', label: 'Real Estate / Property Agent', description: 'Rentals, land plots & verified properties' },
  { value: 'general', label: 'General Business / Service', description: 'Clinic, studio, salon, repairs, or other' },
];

const VEHICLE_TYPE_OPTIONS: CustomSelectOption[] = [
  { value: 'cycle_rickshaw', label: 'Cycle Rickshaw', description: 'Eco-friendly short bazaar & lane hops' },
  { value: 'two_wheeler', label: 'Scooty / Two-Wheeler', description: 'Fast parcels, food, and solo errands' },
  { value: 'e_rickshaw', label: 'E-Rickshaw / Auto', description: 'Local passenger rides & medium packages' },
  { value: 'mini_van', label: 'Mini Van / Alto', description: 'Group rides, cartons & shop supplies' },
  { value: 'pickup_truck', label: 'Pickup Truck / Bolero', description: 'Bulk goods, LPG cylinders & heavy loads' },
];

type EligiblePndTier =
  | 'cycle_rickshaw'
  | 'two_wheeler'
  | 'e_rickshaw'
  | 'mini_van'
  | 'pickup_truck';

const PND_TIER_LABEL_MAP: Record<EligiblePndTier, string> = {
  cycle_rickshaw: 'Cycle Rickshaw',
  two_wheeler: 'Scooty / Two-Wheeler',
  e_rickshaw: 'E-Rickshaw / Auto',
  mini_van: 'Mini Van / Alto',
  pickup_truck: 'Pickup Truck / Bolero',
};

interface EligibleOwnedVehicle {
  id: string;
  title: string;
  tierSlug: EligiblePndTier;
  tierLabel: string;
  originHubId: string | null;
  standLocality: string | null;
  vehicleRegNo: string | null;
}

interface ActiveHatsState {
  business_owner: boolean;
  driver: boolean;
  advertiser: boolean;
}

/**
 * Strictly maps a vehicle_types slug/name to one of the 5 eligible Pick N Drop tiers.
 * Inter-city buses, coaches, tempo travellers, sumos, wingers, and heavy commercial fleets
 * return null and are never eligible for PnD pre-fill.
 */
function matchEligiblePndVehicleTier(
  slug: string | null | undefined,
  name?: string | null | undefined
): EligiblePndTier | null {
  // v40-U1: single source of truth shared with the Owner Fleet PnD bridge
  // (Sumo / taxi / van map to the Mini Van tier; intercity buses stay excluded).
  return matchPndTierForVehicle(slug, name);
}

const ALL_TRACK_IDS: OnboardingTrackId[] = [
  'business_owner',
  'driver',
  'advertiser',
];

function parseOptionalTrackParam(raw: string | null): OnboardingTrackId | null {
  const norm = (raw || '').trim().toLowerCase();
  if (!norm) return null;
  if (norm === 'driver' || norm === 'rider') return 'driver';
  if (
    norm === 'advertiser' ||
    norm === 'bulletin' ||
    norm === 'bulletin_advertiser'
  ) {
    return 'advertiser';
  }
  if (norm === 'business' || norm === 'owner' || norm === 'business_owner') {
    return 'business_owner';
  }
  return null;
}

function resolveTrackFromQuery(raw: string | null): OnboardingTrackId {
  return parseOptionalTrackParam(raw) ?? 'business_owner';
}

function normalizeAppType(raw: string | null | undefined): OnboardingTrackId | null {
  const norm = (raw || '').trim().toLowerCase();
  if (norm === 'driver') return 'driver';
  if (norm === 'advertiser' || norm === 'bulletin_advertiser') return 'advertiser';
  if (norm === 'business_owner' || norm === 'business' || norm === 'owner') {
    return 'business_owner';
  }
  return null;
}

function getStatusPillClasses(status: PartnerApplicationRow['status']): string {
  switch (status) {
    case 'approved':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    case 'under_review':
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30';
    case 'changes_requested':
      return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35';
    case 'rejected':
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';
    default:
      return 'bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] border-[var(--ps-accent)]/25';
  }
}

function formatStatusLabel(status: PartnerApplicationRow['status']): string {
  switch (status) {
    case 'submitted':
      return 'Submitted';
    case 'under_review':
      return 'Under Review';
    case 'changes_requested':
      return 'Changes Requested';
    case 'approved':
      return 'Approved';
    case 'rejected':
      return 'Rejected';
    default:
      return status;
  }
}

export interface PartnerOnboardingClientProps {
  /** Optional profile completion switcher shown when a brand-new user arrives without completing basic profile */
  showProfileSetupLink?: boolean;
  onSwitchToProfileSetup?: () => void;
}

export function PartnerOnboardingClient({
  showProfileSetupLink = false,
  onSwitchToProfileSetup,
}: PartnerOnboardingClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, session, fullName: authFullName, isLoading: authLoading } = useAuth();
  const { hubs, activeHub } = useHub();
  const { onboardingAndReferrals } = useAppConfig();
  const { setStatus } = useAppStatus();
  const { confirm: confirmSubmitDialog, dialog: confirmSubmitDialogNode } =
    useConfirmDialogState();
  const isFeaturedIntent = searchParams.get('intent') === 'featured';
  const pendingPlanSlug = (searchParams.get('plan') || '').trim() || null;
  const pendingCycle = (searchParams.get('cycle') || '').trim() || null;
  const [isAlreadyKycVerified, setIsAlreadyKycVerified] = useState<boolean>(false);
  const [showDriverContactEditor, setShowDriverContactEditor] = useState<boolean>(false);

  // Pass V9-A: Client-memory staged files (zero Storage uploads until confirmed submission!)
  const [stagedFiles, setStagedFiles] = useState<
    Record<string, { file: File; previewUrl: string; req: KycDocRequirement }>
  >({});

  // Revoke any object URLs on unmount to avoid memory leaks
  useEffect(() => {
    return () => {
      Object.values(stagedFiles).forEach((entry) => {
        try {
          URL.revokeObjectURL(entry.previewUrl);
        } catch {
          // ignore
        }
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rawRequestedTrackParam =
    searchParams.get('track') || searchParams.get('role');
  const requestedTrackFromUrl = useMemo(
    () => parseOptionalTrackParam(rawRequestedTrackParam),
    [rawRequestedTrackParam]
  );
  const initialTrack = resolveTrackFromQuery(rawRequestedTrackParam);
  const [selectedTrack, setSelectedTrack] = useState<OnboardingTrackId>(initialTrack);

  // Sync track if URL query changes
  useEffect(() => {
    if (requestedTrackFromUrl) {
      queueMicrotask(() => {
        setSelectedTrack(requestedTrackFromUrl);
      });
    }
  }, [requestedTrackFromUrl]);

  // Existing user applications & per-track active hats
  const [applications, setApplications] = useState<PartnerApplicationRow[]>([]);
  const [activeHats, setActiveHats] = useState<ActiveHatsState>({
    business_owner: false,
    driver: false,
    advertiser: false,
  });
  const [eligibleOwnedVehicles, setEligibleOwnedVehicles] = useState<EligibleOwnedVehicle[]>([]);
  const [selectedPrefillVehicleId, setSelectedPrefillVehicleId] = useState<string>('');
  const [prefillAppliedListingTitle, setPrefillAppliedListingTitle] = useState<string | null>(null);
  const [loadingApps, setLoadingApps] = useState<boolean>(true);
  const [editingApplicationId, setEditingApplicationId] = useState<string | null>(null);

  // Form state
  const [fullName, setFullName] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [whatsappNumber, setWhatsappNumber] = useState<string>('');
  const [sameAsPhone, setSameAsPhone] = useState<boolean>(true);
  const [preferredContact, setPreferredContact] = useState<'whatsapp' | 'phone'>('whatsapp');
  const [selectedHubId, setSelectedHubId] = useState<string>(activeHub?.id || '');
  const [selectedLocality, setSelectedLocality] = useState<LocalitySelection | null>(null);
  const [suggestLocalityOpen, setSuggestLocalityOpen] = useState(false);
  const [referralCode, setReferralCode] = useState<string>(() => readPendingReferralCode() || '');
  // v40q1 (F-06): the initializer runs during SSR / before AppShell captures `?ref=`, so
  // capture here too and prefill once on the client (never overwriting typed input).
  useEffect(() => {
    const captured =
      capturePendingReferralCodeFromSearch(window.location.search) ||
      readPendingReferralCode();
    if (captured) {
      queueMicrotask(() => setReferralCode((prev) => prev || captured));
    }
  }, []);
  const [applicantNotes, setApplicantNotes] = useState<string>('');
  const [feeAcknowledged, setFeeAcknowledged] = useState<boolean>(false);

  // Track-specific state
  const [businessName, setBusinessName] = useState<string>('');
  const [businessVertical, setBusinessVertical] = useState<string>('shop_catalogue');
  const [vehicleType, setVehicleType] = useState<string>('two_wheeler');
  const [vehicleRegNo, setVehicleRegNo] = useState<string>('');
  // v40-U1: prefill PnD tier + reg no from the Owner Fleet enlistment bridge
  const [hasAppliedFleetPrefill, setHasAppliedFleetPrefill] = useState(false);
  useEffect(() => {
    if (hasAppliedFleetPrefill) return;
    const tierParam = searchParams.get('vehicle_type') || '';
    const regParam = (searchParams.get('reg') || '').trim().toUpperCase();
    if (!tierParam && !regParam) return;
    queueMicrotask(() => {
      if (VEHICLE_TYPE_OPTIONS.some((opt) => opt.value === tierParam)) {
        setVehicleType(tierParam);
      }
      if (/^[A-Z0-9 -]{4,16}$/.test(regParam)) {
        setVehicleRegNo(regParam);
      }
      setHasAppliedFleetPrefill(true);
    });
  }, [hasAppliedFleetPrefill, searchParams]);
  const [licenseNo, setLicenseNo] = useState<string>('');
  const [organizationName, setOrganizationName] = useState<string>('');

  // KYC Uploads keyed by doc_type
  const [uploadedDocs, setUploadedDocs] = useState<Record<string, UploadedKycDoc>>({});
  const [uploadingDocType, setUploadingDocType] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitSuccessCode, setSubmitSuccessCode] = useState<string | null>(null);

  // Signed URL KYC Preview Modal (for applicant viewing their own uploaded docs)
  const [previewDoc, setPreviewDoc] = useState<{
    label: string;
    signedUrl: string;
    isPdf: boolean;
  } | null>(null);
  const [loadingPreviewKey, setLoadingPreviewKey] = useState<string | null>(null);

  const handleClosePreviewDoc = useCallback(() => {
    setPreviewDoc(null);
  }, []);

  useModalLock(Boolean(previewDoc), handleClosePreviewDoc);

  useEffect(() => {
    if (!previewDoc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPreviewDoc(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewDoc]);

  const activeHubs = useMemo(
    () => hubs.filter((h) => h.status === 'active'),
    [hubs]
  );

  const hubOptions = useMemo<CustomSelectOption[]>(
    () =>
      activeHubs.map((h) => ({
        value: h.id,
        label: h.name,
        description: h.state || h.slug,
      })),
    [activeHubs]
  );

  const selectedHubRecord = useMemo(
    () => activeHubs.find((h) => h.id === selectedHubId) || activeHub || activeHubs[0] || null,
    [activeHubs, selectedHubId, activeHub]
  );

  useEffect(() => {
    if (!selectedHubId && selectedHubRecord?.id) {
      const nextId = selectedHubRecord.id;
      queueMicrotask(() => {
        setSelectedHubId(nextId);
      });
    }
  }, [selectedHubId, selectedHubRecord?.id]);

  // Hydrate applicant defaults & existing applications
  const userId = user?.id ?? null;

  const loadApplicantData = useCallback(async () => {
    if (!userId || !isSupabaseConfigured()) {
      setLoadingApps(false);
      return;
    }

    setLoadingApps(true);
    try {
      const [
        profileRes,
        appsRes,
        hatsRes,
        ownedVehiclesRes,
        vehicleTypesRes,
        bulletinsCountRes,
        subsRes,
      ] = await Promise.all([
        supabase
          .from('profiles')
          .select('full_name, phone, default_hub_id, role')
          .eq('id', userId)
          .maybeSingle(),
        supabase
          .from('partner_applications')
          .select('*')
          .eq('applicant_id', userId)
          .order('created_at', { ascending: false }),
        authedRpc('get_user_operational_hats', { p_user_id: userId }),
        supabase
          .from('vehicle_listings')
          .select(
            'id, title, origin_hub_id, stand_locality, vehicle_type_id, vehicle_reg_no, is_active'
          )
          .eq('owner_id', userId)
          .order('updated_at', { ascending: false }),
        supabase.from('vehicle_types').select('id, slug, name'),
        supabase
          .from('bulletins')
          .select('id', { count: 'exact', head: true })
          .eq('author_id', userId),
        supabase
          .from('user_subscriptions')
          .select('status, plan:subscription_plans(applicable_roles)')
          .eq('user_id', userId)
          .in('status', ['active', 'trialing']),
      ]);

      if (profileRes.data) {
        if (profileRes.data.full_name && !fullName) {
          setFullName(String(profileRes.data.full_name));
        }
        if (profileRes.data.phone && !phone) {
          const p = String(profileRes.data.phone);
          setPhone(p);
          if (sameAsPhone) setWhatsappNumber(p);
        }
        if (profileRes.data.default_hub_id && !selectedHubId) {
          setSelectedHubId(String(profileRes.data.default_hub_id));
        }
      } else if (authFullName && !fullName) {
        setFullName(authFullName);
      }

      const hydratedApps: PartnerApplicationRow[] = Array.isArray(appsRes.data)
        ? appsRes.data.map((row) => ({
            ...(row as PartnerApplicationRow),
            registration_fee_inr: Number(row.registration_fee_inr || 0),
            kyc_documents: Array.isArray(row.kyc_documents)
              ? (row.kyc_documents as UploadedKycDoc[])
              : [],
          }))
        : [];
      setApplications(hydratedApps);

      const approvedTracks = new Set<OnboardingTrackId>();
      for (const row of hydratedApps) {
        if (row.status === 'approved') {
          const normalized = normalizeAppType(row.application_type);
          if (normalized) approvedTracks.add(normalized);
        }
      }

      const hatsPayload =
        hatsRes.data && typeof hatsRes.data === 'object'
          ? (hatsRes.data as Record<string, unknown>)
          : null;
      const profileRole = String(profileRes.data?.role || '').toLowerCase();
      const platformRole = String(
        hatsPayload?.platform_role || profileRole || ''
      ).toLowerCase();
      const ownedListingsCount = Number(
        hatsPayload?.owned_listings_count ?? hatsPayload?.owner_listings_count ?? 0
      );
      const ownedVehiclesCount = Number(
        hatsPayload?.owned_vehicles_count ?? hatsPayload?.owner_vehicles_count ?? 0
      );
      const driverProfileObj =
        hatsPayload?.driver_profile &&
        typeof hatsPayload.driver_profile === 'object'
          ? (hatsPayload.driver_profile as {
              is_active?: boolean;
              kyc_status?: string | null;
              kyc_verified?: boolean | null;
            })
          : null;
      const hasActiveDriverProfile = driverProfileObj
        ? driverProfileObj.is_active !== false
        : Boolean(hatsPayload?.driver_profile);
      const hasVerifiedDriverProfile = Boolean(
        approvedTracks.has('driver') ||
          (driverProfileObj &&
            driverProfileObj.is_active !== false &&
            (driverProfileObj.kyc_verified === true ||
              String(driverProfileObj.kyc_status || 'verified').toLowerCase() ===
                'verified')) ||
          platformRole === 'driver'
      );

      const authoredBulletinsCount = Number(bulletinsCountRes.count ?? 0);
      const hasAdvertiserSub = Array.isArray(subsRes.data)
        ? subsRes.data.some((sub) => {
            const planRaw = (sub as { plan?: unknown }).plan;
            const plan = Array.isArray(planRaw)
              ? (planRaw[0] as { applicable_roles?: string[] | null } | undefined)
              : (planRaw as { applicable_roles?: string[] | null } | null | undefined);
            if (!plan) return false;
            return normalizeSubscribablePlanRoles(
              plan.applicable_roles,
              false
            ).includes('advertiser');
          })
        : false;

      const hasOwnerHat = Boolean(
        hatsPayload?.is_owner ||
          ownedListingsCount > 0 ||
          ownedVehiclesCount > 0 ||
          platformRole === 'owner' ||
          platformRole === 'admin' ||
          platformRole === 'super_admin' ||
          approvedTracks.has('business_owner')
      );

      const hasDriverHat = Boolean(
        hasActiveDriverProfile ||
          platformRole === 'driver' ||
          approvedTracks.has('driver')
      );

      const hasAdvertiserHat = Boolean(
        hatsPayload?.is_advertiser ||
          platformRole === 'advertiser' ||
          approvedTracks.has('advertiser') ||
          authoredBulletinsCount > 0 ||
          hasAdvertiserSub
      );

      setActiveHats({
        business_owner: hasOwnerHat,
        driver: hasDriverHat,
        advertiser: hasAdvertiserHat,
      });

      setIsAlreadyKycVerified(
        Boolean(
          hasVerifiedDriverProfile ||
            approvedTracks.size > 0 ||
            hasOwnerHat ||
            hasAdvertiserHat ||
            platformRole === 'admin' ||
            platformRole === 'super_admin'
        )
      );

      // Compute optional PnD-eligible owned vehicle listings (strictly 5 PnD tiers)
      const vtMap = new Map<string, { slug: string | null; name: string | null }>();
      if (Array.isArray(vehicleTypesRes.data)) {
        for (const vt of vehicleTypesRes.data as Array<{
          id?: string;
          slug?: string | null;
          name?: string | null;
        }>) {
          if (vt.id) {
            vtMap.set(vt.id, { slug: vt.slug ?? null, name: vt.name ?? null });
          }
        }
      }

      const matchedVehicles: EligibleOwnedVehicle[] = [];
      if (Array.isArray(ownedVehiclesRes.data)) {
        for (const row of ownedVehiclesRes.data as Array<{
          id: string;
          title?: string | null;
          origin_hub_id?: string | null;
          stand_locality?: string | null;
          vehicle_type_id?: string | null;
          vehicle_reg_no?: string | null;
        }>) {
          const vt = row.vehicle_type_id ? vtMap.get(row.vehicle_type_id) : null;
          const tier = matchEligiblePndVehicleTier(vt?.slug, vt?.name);
          if (!tier) continue;
          matchedVehicles.push({
            id: row.id,
            title: String(row.title || PND_TIER_LABEL_MAP[tier]),
            tierSlug: tier,
            tierLabel: PND_TIER_LABEL_MAP[tier],
            originHubId: row.origin_hub_id ? String(row.origin_hub_id) : null,
            standLocality: row.stand_locality ? String(row.stand_locality) : null,
            vehicleRegNo: row.vehicle_reg_no ? String(row.vehicle_reg_no) : null,
          });
        }
      }
      setEligibleOwnedVehicles(matchedVehicles);
      // v40-U1: Owner Fleet "Also earn on Pick N Drop" bridge deep-links with
      // ?track=driver&vehicle=<vehicle_listing_id> — preselect that vehicle.
      const deepLinkedVehicleId =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('vehicle') || ''
          : '';
      setSelectedPrefillVehicleId((prev) =>
        deepLinkedVehicleId &&
        matchedVehicles.some((v) => v.id === deepLinkedVehicleId)
          ? deepLinkedVehicleId
          : prev && matchedVehicles.some((v) => v.id === prev)
            ? prev
            : matchedVehicles[0]?.id || ''
      );
    } catch {
      // Non-fatal
    } finally {
      setLoadingApps(false);
    }
  }, [userId, authFullName, fullName, phone, sameAsPhone, selectedHubId]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (active) {
        void loadApplicantData();
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  const trackMeta = TRACK_CONFIG[selectedTrack];

  // Per-track status helpers (never cross-block between different tracks!)
  const appsByTrack = useMemo(() => {
    const map: Record<OnboardingTrackId, PartnerApplicationRow[]> = {
      business_owner: [],
      driver: [],
      advertiser: [],
    };
    for (const app of applications) {
      if (map[app.application_type]) {
        map[app.application_type].push(app);
      }
    }
    return map;
  }, [applications]);

  const isSignedIn = Boolean(userId);

  const eligibleTracks = useMemo<OnboardingTrackId[]>(() => {
    if (!isSignedIn || loadingApps) {
      return ALL_TRACK_IDS;
    }
    return ALL_TRACK_IDS.filter((trackId) => !activeHats[trackId]);
  }, [isSignedIn, loadingApps, activeHats]);

  // Auto-clamp selected track away from already-active tracks
  useEffect(() => {
    if (!isSignedIn || loadingApps || editingApplicationId) return;
    if (eligibleTracks.length > 0 && !eligibleTracks.includes(selectedTrack)) {
      const fallback = eligibleTracks[0];
      queueMicrotask(() => {
        setSelectedTrack(fallback);
      });
    }
  }, [
    isSignedIn,
    loadingApps,
    editingApplicationId,
    eligibleTracks,
    selectedTrack,
  ]);

  const requestedActiveTrackNotice = useMemo(() => {
    if (
      !isSignedIn ||
      loadingApps ||
      editingApplicationId ||
      !requestedTrackFromUrl ||
      eligibleTracks.length === 0
    ) {
      return null;
    }
    if (!activeHats[requestedTrackFromUrl]) return null;
    const cfg = TRACK_CONFIG[requestedTrackFromUrl];
    const roleName =
      requestedTrackFromUrl === 'business_owner'
        ? 'Business Owner'
        : requestedTrackFromUrl === 'driver'
          ? 'Pick N Drop Driver'
          : 'Bulletin Advertiser';
    return {
      track: requestedTrackFromUrl,
      roleName,
      workspaceHref: `/workspace/${cfg.workspaceHat}`,
      workspaceLabel: cfg.workspaceLabel,
    };
  }, [
    isSignedIn,
    loadingApps,
    editingApplicationId,
    requestedTrackFromUrl,
    eligibleTracks.length,
    activeHats,
  ]);

  const selectedTrackActiveHat = activeHats[selectedTrack];
  const canFastTrackSelectedTrack = Boolean(
    user &&
      !loadingApps &&
      !editingApplicationId &&
      isAlreadyKycVerified &&
      !selectedTrackActiveHat &&
      (selectedTrack === 'business_owner' || selectedTrack === 'advertiser')
  );
  const isStreamlinedDriverApply = Boolean(
    user &&
      !loadingApps &&
      !editingApplicationId &&
      isAlreadyKycVerified &&
      !selectedTrackActiveHat &&
      selectedTrack === 'driver'
  );
  const selectedTrackPendingApp = useMemo(
    () =>
      appsByTrack[selectedTrack].find(
        (a) => a.status === 'submitted' || a.status === 'under_review'
      ) ?? null,
    [appsByTrack, selectedTrack]
  );
  const selectedTrackChangesApp = useMemo(
    () =>
      appsByTrack[selectedTrack].find(
        (a) => a.status === 'changes_requested'
      ) ?? null,
    [appsByTrack, selectedTrack]
  );

  const activeHatBadges = useMemo(
    () =>
      (
        [
          {
            track: 'business_owner' as OnboardingTrackId,
            roleTitle: 'Listing Owner',
            ctaLabel: 'Open My Business',
            href: '/workspace/owner',
            active: activeHats.business_owner,
          },
          {
            track: 'driver' as OnboardingTrackId,
            roleTitle: 'Pick N Drop Driver',
            ctaLabel: 'Open Driver Console',
            href: '/workspace/driver',
            active: activeHats.driver,
          },
          {
            track: 'advertiser' as OnboardingTrackId,
            roleTitle: 'Bulletin Advertiser',
            ctaLabel: 'Open Advertiser Desk',
            href: '/workspace/advertiser',
            active: activeHats.advertiser,
          },
        ] as const
      ).filter((item) => item.active),
    [activeHats]
  );

  const eligibleVehicleSelectOptions = useMemo<CustomSelectOption[]>(
    () =>
      eligibleOwnedVehicles.map((v) => ({
        value: v.id,
        label: v.title,
        description: `${v.tierLabel}${v.vehicleRegNo ? ` · ${v.vehicleRegNo}` : ''}${
          v.standLocality ? ` · ${v.standLocality}` : ''
        }`,
      })),
    [eligibleOwnedVehicles]
  );

  const handlePrefillFromOwnedVehicle = () => {
    const chosen =
      eligibleOwnedVehicles.find((v) => v.id === selectedPrefillVehicleId) ||
      eligibleOwnedVehicles[0];
    if (!chosen) return;

    setVehicleType(chosen.tierSlug);
    if (chosen.vehicleRegNo) {
      setVehicleRegNo(chosen.vehicleRegNo.toUpperCase());
    }
    if (
      chosen.originHubId &&
      activeHubs.some((h) => h.id === chosen.originHubId)
    ) {
      setSelectedHubId(chosen.originHubId);
    }
    if (chosen.standLocality) {
      setSelectedLocality({
        id: null,
        slug: null,
        display_name: chosen.standLocality,
      });
    }
    setPrefillAppliedListingTitle(chosen.title);
    setStatus(
      'success',
      `Pre-filled ${chosen.tierLabel} details from "${chosen.title}". Driving License & RC KYC are still required.`
    );
  };

  const registrationFeeInr = useMemo(() => {
    if (selectedTrack === 'driver') {
      return Number(onboardingAndReferrals?.driver_registration_fee_inr ?? 199);
    }
    if (selectedTrack === 'advertiser') {
      return Number(onboardingAndReferrals?.advertiser_registration_fee_inr ?? 499);
    }
    return Number(onboardingAndReferrals?.business_registration_fee_inr ?? 0);
  }, [selectedTrack, onboardingAndReferrals]);

  const registrationFeeNote =
    onboardingAndReferrals?.registration_fee_note?.trim() ||
    'One-time manual KYC verification & onboarding fee. Collected only after initial document review.';

  const handleTrackSwitch = (nextTrack: OnboardingTrackId) => {
    setSelectedTrack(nextTrack);
    setEditingApplicationId(null);
    setFormError(null);
    setSubmitSuccessCode(null);
    setPrefillAppliedListingTitle(null);
    const slug = TRACK_CONFIG[nextTrack].querySlug;
    router.replace(`/onboarding?track=${slug}`, { scroll: false });
  };

  const handleLoadApplicationForEdit = (app: PartnerApplicationRow) => {
    setEditingApplicationId(app.id);
    setSelectedTrack(app.application_type);
    setFullName(app.full_name || '');
    setPhone(app.phone || '');
    const wa = app.whatsapp_number || app.phone || '';
    setWhatsappNumber(wa);
    setSameAsPhone(wa === app.phone);
    setPreferredContact(app.preferred_contact || 'whatsapp');
    if (app.hub_id) setSelectedHubId(app.hub_id);
    if (app.locality) {
      setSelectedLocality({
        id: null,
        slug: null,
        display_name: app.locality,
      });
    }
    setBusinessName(app.business_name || '');
    setBusinessVertical(app.business_vertical || 'shop_catalogue');
    const normalizedVehicle =
      app.vehicle_type === 'auto'
        ? 'e_rickshaw'
        : app.vehicle_type === 'car'
        ? 'mini_van'
        : app.vehicle_type || 'two_wheeler';
    setVehicleType(normalizedVehicle);
    setVehicleRegNo(app.vehicle_reg_no || '');
    setLicenseNo(app.license_no || '');
    setOrganizationName(app.organization_name || '');
    setReferralCode(app.referral_code_used || '');
    setApplicantNotes(app.applicant_notes || '');
    setFeeAcknowledged(Boolean(app.fee_acknowledged));

    const docsMap: Record<string, UploadedKycDoc> = {};
    for (const doc of app.kyc_documents || []) {
      if (doc.doc_type && doc.storage_path) {
        docsMap[doc.doc_type] = doc;
      }
    }
    setUploadedDocs(docsMap);
    setFormError(null);
    setSubmitSuccessCode(null);

    if (typeof window !== 'undefined') {
      const el = document.getElementById('partner-onboarding-form');
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleKycFileSelect = async (
    req: KycDocRequirement,
    file: File | null
  ) => {
    if (!file) return;
    if (!user?.id) {
      setStatus('error', 'Please sign in first to upload KYC documents.');
      return;
    }

    const allowed = new Set([
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
    if (!allowed.has(file.type.toLowerCase())) {
      setStatus('error', 'Only PDF, JPEG, PNG, or WebP files are allowed.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setStatus('error', 'File exceeds the 10 MB maximum size limit.');
      return;
    }

    // Pass V9-A + v21b P1-04: Compress raster KYC images client-side (<=500KB WebP) and stage strictly in memory
    setFormError(null);
    let preparedFile = file;
    if (file.type.toLowerCase().startsWith('image/')) {
      try {
        const compressed = await compressImageWithPreset(file, 'kyc');
        preparedFile = compressed.file;
      } catch (err) {
        setStatus(
          'error',
          err instanceof Error ? err.message : 'Unable to process image file.'
        );
        return;
      }
    }
    const previewUrl = URL.createObjectURL(preparedFile);
    setStagedFiles((prev) => {
      const existing = prev[req.docType];
      if (existing?.previewUrl) {
        try {
          URL.revokeObjectURL(existing.previewUrl);
        } catch {
          // ignore
        }
      }
      return {
        ...prev,
        [req.docType]: { file: preparedFile, previewUrl, req },
      };
    });
    setStatus('success', `${req.label} compressed & staged (uploads only on submit)`);
  };

  const handleRemoveStagedFile = (docType: string) => {
    setStagedFiles((prev) => {
      const entry = prev[docType];
      if (entry?.previewUrl) {
        try {
          URL.revokeObjectURL(entry.previewUrl);
        } catch {
          // ignore
        }
      }
      const next = { ...prev };
      delete next[docType];
      return next;
    });
  };

  const handlePreviewOwnDoc = async (
    applicationId: string,
    doc: UploadedKycDoc
  ) => {
    const key = `${applicationId}:${doc.storage_path}`;
    setLoadingPreviewKey(key);
    try {
      const accessToken =
        session?.access_token ||
        (await supabase.auth.getSession()).data.session?.access_token ||
        '';

      const res = await fetch('/api/onboarding/kyc-signed-url', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          applicationId,
          storagePath: doc.storage_path,
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        signedUrl?: string;
        label?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.signedUrl) {
        throw new Error(data?.error || 'Could not load temporary KYC preview.');
      }

      setPreviewDoc({
        label: data.label || doc.label || 'KYC Document',
        signedUrl: data.signedUrl,
        isPdf: doc.storage_path.toLowerCase().endsWith('.pdf'),
      });
    } catch (err) {
      setStatus(
        'error',
        err instanceof Error ? err.message : 'Unable to preview document.'
      );
    } finally {
      setLoadingPreviewKey(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setFormError(null);

    if (!user?.id) {
      setFormError('Please sign in first to submit a partner application.');
      return;
    }

    // Per-track duplicate guard only (never blocks applying to a different track!)
    if (!editingApplicationId) {
      if (selectedTrackActiveHat) {
        setFormError(
          `Your ${trackMeta.shortTitle} workspace role is already active. Open ${trackMeta.workspaceLabel} or choose another partner track.`
        );
        return;
      }
      if (selectedTrackPendingApp) {
        setFormError(
          `You already have an active ${trackMeta.shortTitle} application (${selectedTrackPendingApp.application_code}). Use "Update Application" to modify it instead of creating a duplicate.`
        );
        return;
      }
      // Re-verify live approved applications / operational hats before uploading KYC files
      if (isSupabaseConfigured()) {
        try {
          const [liveHatsRes, liveApprovedRes] = await Promise.all([
            authedRpc('get_user_operational_hats', { p_user_id: user.id }),
            supabase
              .from('partner_applications')
              .select('id, application_type, status')
              .eq('applicant_id', user.id)
              .eq('status', 'approved'),
          ]);
          const livePayload =
            liveHatsRes.data && typeof liveHatsRes.data === 'object'
              ? (liveHatsRes.data as Record<string, unknown>)
              : null;
          const liveRole = String(livePayload?.platform_role || '').toLowerCase();
          const liveApprovedMatches =
            Array.isArray(liveApprovedRes.data) &&
            liveApprovedRes.data.some(
              (r) => normalizeAppType((r as { application_type?: string }).application_type) === selectedTrack
            );
          const liveHatActive =
            liveApprovedMatches ||
            (selectedTrack === 'business_owner' &&
              Boolean(
                livePayload?.is_owner ||
                  liveRole === 'owner' ||
                  liveRole === 'admin' ||
                  liveRole === 'super_admin'
              )) ||
            (selectedTrack === 'driver' &&
              Boolean(
                (livePayload?.driver_profile &&
                  (livePayload.driver_profile as { is_active?: boolean }).is_active !== false) ||
                  liveRole === 'driver'
              )) ||
            (selectedTrack === 'advertiser' &&
              Boolean(livePayload?.is_advertiser || liveRole === 'advertiser'));
          if (liveHatActive) {
            setFormError(
              `Your ${trackMeta.shortTitle} role is already active. Open ${trackMeta.workspaceLabel} instead of submitting a duplicate application.`
            );
            void loadApplicantData();
            return;
          }
        } catch {
          // Proceed with local guard if live preflight is temporarily unreachable
        }
      }
    }

    const cleanName = fullName.trim();
    const cleanPhone = phone.trim();
    const cleanWhatsapp = (sameAsPhone ? cleanPhone : whatsappNumber.trim()) || cleanPhone;
    const targetHubId = selectedHubRecord?.id || '';

    if (cleanName.length < 2) {
      setFormError('Please enter your full name.');
      return;
    }
    if (!PHONE_REGEX.test(cleanPhone)) {
      setFormError('Please enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (!targetHubId) {
      setFormError('Please select an active Service Hub.');
      return;
    }

    if (selectedTrack === 'business_owner' && businessName.trim().length < 2) {
      setFormError('Please enter your Business / Shop / Venue Name.');
      return;
    }
    if (selectedTrack === 'driver' && vehicleType !== 'cycle_rickshaw') {
      if (vehicleRegNo.trim().length < 4) {
        setFormError('Please enter your Vehicle Registration Number.');
        return;
      }
      if (licenseNo.trim().length < 4) {
        setFormError('Please enter your Driving License Number.');
        return;
      }
    }
    if (selectedTrack === 'advertiser' && organizationName.trim().length < 2) {
      setFormError('Please enter your Organization or Community Name.');
      return;
    }

    // Verify all required KYC docs for this track are either staged in memory or already uploaded (when editing)
    const missingRequired = trackMeta.kycDocs.filter(
      (req) =>
        req.required &&
        !(isStreamlinedDriverApply && req.docType === 'gov_id') &&
        !stagedFiles[req.docType]?.file &&
        !uploadedDocs[req.docType]?.storage_path
    );
    if (missingRequired.length > 0) {
      setFormError(
        `Please attach all required KYC documents: ${missingRequired
          .map((d) => d.label)
          .join(', ')}.`
      );
      return;
    }

    if (!feeAcknowledged) {
      setFormError(
        'Please acknowledge the manual verification process and registration fee terms.'
      );
      return;
    }

    // Pass V9-A: Require explicit confirmation BEFORE uploading files to Storage or writing DB rows
    const stagedCount = Object.keys(stagedFiles).length;
    const confirmed = await confirmSubmitDialog({
      title: editingApplicationId
        ? 'Update & Resubmit Partner Application?'
        : `Submit ${trackMeta.title} Application?`,
      description:
        stagedCount > 0
          ? `${stagedCount} private verification document(s) will be uploaded securely and your application will be routed to the ${selectedHubRecord?.name || 'local'} hub team for review.`
          : `Your application will be submitted to the ${selectedHubRecord?.name || 'local'} hub team for review.`,
      confirmLabel: editingApplicationId
        ? 'Confirm & Resubmit'
        : 'Confirm & Submit Application',
      cancelLabel: 'Review Form',
      variant: 'info',
    });
    if (!confirmed) return;

    setIsSubmitting(true);
    setStatus('saving', 'Uploading private documents & submitting...');

    const uploadedPaths: string[] = [];
    let sessionAccessToken: string | undefined;
    try {
      const accessToken =
        session?.access_token ||
        (await supabase.auth.getSession()).data.session?.access_token ||
        '';
      sessionAccessToken = accessToken || undefined;

      // Upload staged files now (only after explicit confirmation!)
      const mergedDocs: Record<string, UploadedKycDoc> = { ...uploadedDocs };
      for (const req of trackMeta.kycDocs) {
        const staged = stagedFiles[req.docType];
        if (!staged?.file) continue;
        setUploadingDocType(req.docType);
        const formData = new FormData();
        formData.append('file', staged.file);
        formData.append('entityType', 'kyc_document');
        if (editingApplicationId) {
          formData.append('entityId', editingApplicationId);
        }
        if (selectedHubRecord?.id) {
          formData.append('hubId', selectedHubRecord.id);
        }
        const uploadRes = await fetch('/api/media/upload', {
          method: 'POST',
          headers: accessToken
            ? { Authorization: `Bearer ${accessToken}` }
            : undefined,
          body: formData,
        });
        const uploadPayload = (await uploadRes.json().catch(() => null)) as {
          success?: boolean;
          path?: string;
          bucketId?: string;
          error?: string;
        } | null;
        if (!uploadRes.ok || !uploadPayload?.success || !uploadPayload.path) {
          throw new Error(
            uploadPayload?.error || `Failed to upload ${req.label}.`
          );
        }
        uploadedPaths.push(uploadPayload.path);
        mergedDocs[req.docType] = {
          doc_type: req.docType,
          label: req.label,
          storage_path: uploadPayload.path,
          bucket_id: uploadPayload.bucketId || 'kyc-documents',
          uploaded_at: new Date().toISOString(),
          file_name: staged.file.name,
        };
      }
      setUploadingDocType(null);

      const docsArray: UploadedKycDoc[] = trackMeta.kycDocs
        .map((req) => mergedDocs[req.docType])
        .filter((d): d is UploadedKycDoc => Boolean(d && d.storage_path))
        .map((d) => ({
          doc_type: d.doc_type,
          label: d.label,
          storage_path: d.storage_path,
          bucket_id: d.bucket_id || 'kyc-documents',
          uploaded_at: d.uploaded_at || new Date().toISOString(),
        }));

      const normalizedRef = normalizeReferralCode(referralCode);

      const payload = {
        applicant_id: user.id,
        hub_id: targetHubId,
        application_type: selectedTrack,
        full_name: cleanName,
        phone: cleanPhone,
        whatsapp_number: cleanWhatsapp,
        preferred_contact: preferredContact,
        locality: selectedLocality?.display_name?.trim() || null,
        business_name:
          selectedTrack === 'business_owner' ? businessName.trim() : null,
        business_vertical:
          selectedTrack === 'business_owner' ? businessVertical : null,
        vehicle_type: selectedTrack === 'driver' ? vehicleType : null,
        vehicle_reg_no:
          selectedTrack === 'driver'
            ? vehicleRegNo.trim().toUpperCase() || null
            : null,
        license_no:
          selectedTrack === 'driver'
            ? licenseNo.trim().toUpperCase() || null
            : null,
        organization_name:
          selectedTrack === 'advertiser' ? organizationName.trim() : null,
        registration_fee_inr: registrationFeeInr,
        fee_acknowledged: true,
        referral_code_used: normalizedRef || null,
        kyc_documents: docsArray,
        applicant_notes: applicantNotes.trim() || null,
      };

      let savedCode = '';
      let savedApplicationId = '';

      if (editingApplicationId) {
        const { data, error } = await guardWrite(supabase
          .from('partner_applications')
          .update(payload)
          .eq('id', editingApplicationId)
          .select('id, application_code')
          .single(), 'Partner applications');

        if (error) throw error;
        savedCode = String(data?.application_code || '');
        savedApplicationId = String(data?.id || editingApplicationId);
      } else {
        const { data, error } = await supabase
          .from('partner_applications')
          .insert(payload)
          .select('id, application_code')
          .single();

        if (error) throw error;
        savedCode = String(data?.application_code || '');
        savedApplicationId = String(data?.id || '');
      }

      // v38b (MEDIA-X2): link the KYC uploads to the saved application so the daily
      // purge-media cron keeps them until review (non-blocking for the applicant).
      if (savedApplicationId) {
        try {
          const attachRes = await fetch('/api/onboarding/attach-kyc', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
            },
            body: JSON.stringify({ applicationId: savedApplicationId }),
          });
          if (!attachRes.ok) {
            console.warn('attach-kyc failed with status', attachRes.status);
          }
        } catch (attachErr) {
          console.warn('attach-kyc request failed:', attachErr);
        }
      }

      // Clear client-memory staged previews only after DB persistence succeeds
      Object.values(stagedFiles).forEach((entry) => {
        try {
          URL.revokeObjectURL(entry.previewUrl);
        } catch {
          // ignore
        }
      });
      setStagedFiles({});
      setUploadedDocs(mergedDocs);

      // Record referral attribution non-blockingly if a referral code was provided
      if (normalizedRef) {
        try {
          await supabase.rpc('apply_referral_code', {
            p_code: normalizedRef,
            p_referral_type: trackMeta.referralType,
            p_hub_id: targetHubId,
          });
          clearPendingReferralCode();
        } catch {
          // Non-fatal; review RPC also qualifies linked referral on approval
        }
      }

      setSubmitSuccessCode(savedCode || 'SUBMITTED');
      setEditingApplicationId(null);
      setApplicantNotes('');
      setUploadedDocs({});
      setFeeAcknowledged(false);
      setStatus(
        'success',
        `Application ${savedCode} submitted! Our ${selectedHubRecord?.name || 'local'} team will contact you shortly.`
      );
      await loadApplicantData();
    } catch (err) {
      setUploadingDocType(null);
      if (uploadedPaths.length > 0) {
        await discardStagedStoragePaths(uploadedPaths, sessionAccessToken);
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to submit partner application.';
      setFormError(msg);
      setStatus('error', msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (authLoading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[var(--ps-accent)]" />
      </div>
    );
  }

  return (
    <div
      data-testid="partner-onboarding-page"
      className="mx-auto w-full max-w-4xl px-4 sm:px-6 py-6 sm:py-8 space-y-6 min-w-0 overflow-x-clip"
    >
      {/* Header Banner */}
      <header className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 sm:p-6 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <DDoodleLogo variant="mark" size={32} />
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)]/12 px-2.5 py-0.5 text-[11px] font-bold text-[var(--ps-accent)]">
              <Sparkles className="h-3 w-3" />
              <span>Partner &amp; Driver Onboarding</span>
            </span>
          </div>
          {showProfileSetupLink && onSwitchToProfileSetup && (
            <button
              type="button"
              onClick={onSwitchToProfileSetup}
              className="text-xs font-semibold text-[var(--ps-accent)] hover:underline cursor-pointer"
            >
              Finish Basic Profile Setup →
            </button>
          )}
        </div>

        <div className="space-y-1">
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--ps-text)]">
            {isAlreadyKycVerified
              ? 'Partner Roles & Additional Workspaces'
              : 'Join DD oodle as a Verified Local Partner'}
          </h1>
          <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] leading-relaxed">
            {isAlreadyKycVerified
              ? 'Your identity is already KYC verified — unlock Owner or Advertiser desks instantly, or submit vehicle documents to drive Pick N Drop.'
              : 'Submit your KYC documents securely below. Every application is manually reviewed by our local Hub Manager or Admin team before workspace activation.'}
          </p>
        </div>
      </header>

      {/* Pass V9-A: Optional ?intent=featured banner */}
      {isFeaturedIntent && (
        <div
          data-testid="onboarding-featured-intent-banner"
          className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 flex items-start gap-3 text-xs"
        >
          <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="min-w-0 space-y-0.5">
            <div className="font-bold text-[var(--ps-text)]">
              Want to feature your business on the {activeHub?.name || 'Local'} Homepage?
            </div>
            <p className="text-[var(--ps-text-muted)]">
              Complete your verified Business Partner application below. Once approved, you can request Homepage Featured Placements directly from the homepage or your Owner Workspace.
            </p>
          </div>
        </div>
      )}

      {/* Sign-in Prompt for Guests */}
      {!user && (
        <section
          data-testid="onboarding-guest-gate"
          className="rounded-2xl border border-amber-500/35 bg-amber-500/8 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300">
              <Lock className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[var(--ps-text)]">
                Sign in to submit your KYC application
              </h2>
              <p className="text-xs text-[var(--ps-text-muted)] mt-0.5">
                You need a DD oodle account so our team can bind your private KYC documents, track application status, and activate your workspace hat upon approval.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              href={`/login?next=${encodeURIComponent(`/onboarding?track=${trackMeta.querySlug}`)}`}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95"
            >
              <span>Sign In</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <Link
              href={`/signup?next=${encodeURIComponent(`/onboarding?track=${trackMeta.querySlug}`)}`}
              className="inline-flex h-9 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
            >
              Create Account
            </Link>
          </div>
        </section>
      )}

      {/* My Applications Status Tracker */}
      {user && (loadingApps || applications.length > 0) && (
        <section
          data-testid="my-applications-tracker"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 shadow-xs space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-[var(--ps-accent)]" />
              <h2 className="text-sm font-bold text-[var(--ps-text)]">
                My Partner Applications ({applications.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void loadApplicantData()}
              disabled={loadingApps}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <RefreshCw
                className={`h-3 w-3 ${loadingApps ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {loadingApps ? (
            <div className="flex items-center gap-2 text-xs text-[var(--ps-text-muted)] py-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading your applications…</span>
            </div>
          ) : (
            <div className="space-y-2.5">
              {applications.map((app) => {
                const meta = TRACK_CONFIG[app.application_type] || TRACK_CONFIG.business_owner;
                const TrackIcon = meta.icon;
                const hubName =
                  hubs.find((h) => h.id === app.hub_id)?.name || 'Local Hub';
                const canEdit =
                  app.status === 'changes_requested' || app.status === 'submitted';

                return (
                  <div
                    key={app.id}
                    data-testid={`my-application-card-${app.application_code}`}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
                          <TrackIcon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-extrabold text-[var(--ps-text)] font-mono">
                              {app.application_code}
                            </span>
                            <span className="rounded-md bg-[var(--ps-surface)] border border-[var(--ps-border)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                              {meta.shortTitle}
                            </span>
                            <span className="text-[11px] text-[var(--ps-text-muted)]">
                              · {hubName}
                            </span>
                          </div>
                          <div className="text-xs font-semibold text-[var(--ps-text)] mt-0.5 truncate">
                            {app.business_name ||
                              app.organization_name ||
                              (app.vehicle_reg_no
                                ? `${app.full_name} · ${app.vehicle_reg_no}`
                                : app.full_name)}
                          </div>
                          <div className="text-[10.5px] text-[var(--ps-text-muted)] mt-0.5">
                            Submitted{' '}
                            {new Date(app.created_at).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                              timeZone: 'Asia/Kolkata',
                            })}{' '}
                            · Callback via{' '}
                            <strong className="text-[var(--ps-text)] capitalize">
                              {app.preferred_contact}
                            </strong>
                          </div>
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold shrink-0 ${getStatusPillClasses(
                          app.status
                        )}`}
                      >
                        {app.status === 'approved' ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : app.status === 'rejected' ? (
                          <XCircle className="h-3 w-3" />
                        ) : (
                          <Clock className="h-3 w-3" />
                        )}
                        <span>{formatStatusLabel(app.status)}</span>
                      </span>
                    </div>

                    {app.reviewer_notes && (
                      <div className="rounded-lg border border-amber-500/25 bg-amber-500/8 px-3 py-2 text-[11px] text-[var(--ps-text)]">
                        <span className="font-bold text-amber-800 dark:text-amber-300">
                          Reviewer Feedback:{' '}
                        </span>
                        <span className="break-words">{app.reviewer_notes}</span>
                      </div>
                    )}

                    {/* Attached private KYC quick preview chips */}
                    {app.kyc_documents.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {app.kyc_documents.map((doc) => {
                          const pKey = `${app.id}:${doc.storage_path}`;
                          return (
                            <button
                              key={doc.storage_path}
                              type="button"
                              disabled={loadingPreviewKey === pKey}
                              onClick={() => void handlePreviewOwnDoc(app.id, doc)}
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-[10.5px] font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                            >
                              {loadingPreviewKey === pKey ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Eye className="h-3 w-3 text-[var(--ps-accent)]" />
                              )}
                              <span className="max-w-[160px] truncate">
                                {doc.label || doc.doc_type}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => handleLoadApplicationForEdit(app)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/12 px-3 text-xs font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          <span>
                            {app.status === 'changes_requested'
                              ? 'Re-upload Docs & Resubmit'
                              : 'Update Application'}
                          </span>
                        </button>
                      )}
                      {app.status === 'approved' && (
                        <Link
                          href={`/workspace/${meta.workspaceHat}`}
                          data-testid={`open-approved-workspace-${app.application_code}`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 text-xs font-bold text-white shadow-xs"
                        >
                          <span>Open My Workspace</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Active Partner Roles Summary Strip (Above Step 1) */}
      {user && !loadingApps && activeHatBadges.length > 0 && (
        <section
          data-testid="onboarding-active-hats-bar"
          aria-label="Your Active Partner Roles"
          className="rounded-2xl border border-emerald-500/30 bg-emerald-500/8 p-4 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
              Your Active Partner Roles
            </h2>
            <span className="text-[11px] text-[var(--ps-text-muted)]">
              Open any unlocked console or add a remaining partner role below
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {activeHatBadges.map((badge) => (
              <div
                key={badge.track}
                data-testid={`active-hat-pill-${badge.track}`}
                className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/35 bg-[var(--ps-surface)] px-3 py-1.5"
              >
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{badge.roleTitle} · Active ✓</span>
                </span>
                <Link
                  href={badge.href}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-2.5 text-[11px] font-bold text-white transition-colors"
                >
                  <span>{badge.ctaLabel}</span>
                  <ArrowRight className="h-3 w-3 shrink-0" />
                </Link>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Calm 1-line notice when deep-linked directly to an already-active track */}
      {requestedActiveTrackNotice && (
        <div
          data-testid="onboarding-active-track-redirect-notice"
          role="status"
          className="rounded-xl border border-sky-500/30 bg-sky-500/8 px-3.5 py-2.5 text-xs text-[var(--ps-text)] flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            You are already an active{' '}
            <strong>{requestedActiveTrackNotice.roleName}</strong> — open{' '}
            <Link
              href={requestedActiveTrackNotice.workspaceHref}
              className="font-bold text-[var(--ps-accent)] hover:underline"
            >
              {requestedActiveTrackNotice.workspaceLabel}
            </Link>{' '}
            anytime, or apply for another partner role below.
          </span>
        </div>
      )}

      {/* Loading Shimmer while hydrating active hats & applications */}
      {user && loadingApps ? (
        <section
          aria-label="Loading eligible partner tracks"
          className="space-y-3"
        >
          <div className="dd-shimmer h-4 w-48 rounded-md" />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="dd-shimmer h-9 w-9 rounded-xl" />
                  <div className="dd-shimmer h-5 w-20 rounded-full" />
                </div>
                <div className="dd-shimmer h-4 w-3/4 rounded-md" />
                <div className="dd-shimmer h-10 w-full rounded-md" />
              </div>
            ))}
          </div>
          <div className="dd-shimmer h-52 w-full rounded-2xl border border-[var(--ps-border)]" />
        </section>
      ) : user && !editingApplicationId && eligibleTracks.length === 0 ? (
        <section
          data-testid="all-partner-roles-active-card"
          className="rounded-2xl border border-emerald-500/35 bg-[var(--ps-surface)] p-5 sm:p-6 shadow-xs space-y-4"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 className="text-base font-extrabold text-[var(--ps-text)]">
                All Partner Roles Active
              </h2>
              <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                Your account already has active access across Business Partner, Pick N Drop Driver, and Bulletin Advertiser workspaces. Jump straight into any console below.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <Link
              href="/workspace/owner"
              className="inline-flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 py-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-emerald-500/50 hover:bg-[var(--ps-surface-alt)] transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <Store className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>My Business</span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            </Link>
            <Link
              href="/workspace/driver"
              className="inline-flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 py-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-emerald-500/50 hover:bg-[var(--ps-surface-alt)] transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <Truck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>Driver Console</span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            </Link>
            <Link
              href="/workspace/advertiser"
              className="inline-flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 py-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-emerald-500/50 hover:bg-[var(--ps-surface-alt)] transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <Megaphone className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>Advertiser Desk</span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            </Link>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--ps-border)] text-xs">
            <Link
              href="/profile"
              className="font-semibold text-[var(--ps-accent)] hover:underline"
            >
              ← Back to Profile &amp; Workspaces
            </Link>
            <Link
              href="/explore"
              className="font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
            >
              Explore Map →
            </Link>
          </div>
        </section>
      ) : (
        <>
          {/* Track Selector Cards (All 3 tracks visible; held tracks show Active ✓ + direct console link) */}
          <section className="space-y-2.5" aria-label="Select onboarding track">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                1. Choose Your Partner Track
              </h2>
              {editingApplicationId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingApplicationId(null);
                    setUploadedDocs({});
                  }}
                  className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                >
                  Cancel Editing Application
                </button>
              )}
            </div>
            <div
              className={`grid grid-cols-1 gap-3 ${
                editingApplicationId ? '' : 'md:grid-cols-3'
              }`}
            >
              {(editingApplicationId ? [selectedTrack] : ALL_TRACK_IDS).map(
                (trackId) => {
                  const cfg = TRACK_CONFIG[trackId];
                  const Icon = cfg.icon;
                  const isTrackActive = Boolean(user && activeHats[trackId]);
                  const active = !isTrackActive && selectedTrack === trackId;
                  const isInstantUnlockTrack = Boolean(
                    !isTrackActive &&
                      isAlreadyKycVerified &&
                      (trackId === 'business_owner' || trackId === 'advertiser')
                  );
                  const fee =
                    trackId === 'driver'
                      ? Number(
                          onboardingAndReferrals?.driver_registration_fee_inr ??
                            199
                        )
                      : trackId === 'advertiser'
                        ? Number(
                            onboardingAndReferrals?.advertiser_registration_fee_inr ??
                              499
                          )
                        : Number(
                            onboardingAndReferrals?.business_registration_fee_inr ??
                              0
                          );
                  const trackPending = user
                    ? appsByTrack[trackId].find(
                        (a) =>
                          a.status === 'submitted' || a.status === 'under_review'
                      )
                    : null;
                  const trackChanges = user
                    ? appsByTrack[trackId].find(
                        (a) => a.status === 'changes_requested'
                      )
                    : null;

                  if (isTrackActive) {
                    return (
                      <div
                        key={trackId}
                        data-testid={`onboarding-track-card-${cfg.querySlug}`}
                        className="text-left rounded-2xl border border-emerald-500/35 bg-emerald-500/6 p-4 flex flex-col justify-between gap-3 min-h-[44px]"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white">
                              <Icon className="h-4 w-4" />
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>Active ✓</span>
                            </span>
                          </div>
                          <div className="text-sm font-bold text-[var(--ps-text)] leading-snug">
                            {cfg.title}
                          </div>
                          <p className="text-[11.5px] leading-relaxed text-[var(--ps-text-muted)]">
                            {cfg.subtitle}
                          </p>
                        </div>
                        <Link
                          href={`/workspace/${cfg.workspaceHat}`}
                          className="inline-flex min-h-[44px] items-center justify-between gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 text-xs font-bold text-white transition-colors"
                        >
                          <span>Open {cfg.workspaceLabel}</span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                        </Link>
                      </div>
                    );
                  }

                  return (
                    <button
                      key={trackId}
                      type="button"
                      data-testid={`onboarding-track-card-${cfg.querySlug}`}
                      aria-pressed={active}
                      onClick={() => handleTrackSwitch(trackId)}
                      className={`text-left rounded-2xl border p-4 transition-all cursor-pointer flex flex-col justify-between gap-3 min-h-[44px] ${
                        active
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/8 ring-2 ring-[var(--ps-accent)]/25 shadow-xs'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-[var(--ps-accent)]/40'
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${
                              active
                                ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]'
                            }`}
                          >
                            <Icon className="h-4 w-4" />
                          </span>
                          {trackPending ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 border border-sky-500/35 px-2.5 py-0.5 text-[10px] font-extrabold text-sky-700 dark:text-sky-300">
                              <Clock className="h-3 w-3" />
                              <span>Pending</span>
                            </span>
                          ) : trackChanges ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/35 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-800 dark:text-amber-300">
                              <AlertCircle className="h-3 w-3" />
                              <span>Changes</span>
                            </span>
                          ) : isInstantUnlockTrack ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                              <Sparkles className="h-3 w-3" />
                              <span>Instant Unlock</span>
                            </span>
                          ) : (
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                                fee > 0
                                  ? 'bg-[var(--ps-bg)] border border-[var(--ps-border)] text-[var(--ps-text)]'
                                  : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {fee > 0 ? `₹${fee} Reg. Fee` : 'Free Waiver'}
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-bold text-[var(--ps-text)] leading-snug">
                          {cfg.title}
                        </div>
                        <p className="text-[11.5px] leading-relaxed text-[var(--ps-text-muted)]">
                          {cfg.subtitle}
                        </p>
                        {trackId === 'advertiser' && !isInstantUnlockTrack && (
                          <p className="text-[11px] font-medium leading-snug text-emerald-700 dark:text-emerald-300">
                            Representing a school, church, or government office? Contact your local Hub Manager for a free verified institutional publishing account.
                          </p>
                        )}
                      </div>
                      <div className="text-[11px] font-bold text-[var(--ps-accent)] flex items-center gap-1">
                        <span>
                          {active
                            ? isInstantUnlockTrack
                              ? 'Selected · Ready to Activate'
                              : 'Selected Track'
                            : isInstantUnlockTrack
                              ? 'Unlock Instantly'
                              : 'Select Track'}
                        </span>
                        <ArrowRight className="h-3 w-3" />
                      </div>
                    </button>
                  );
                }
              )}
            </div>
          </section>

          {/* Transparent Registration Charge & Manual Verification Banner (hidden for 1-Tap Fast-Track) */}
          {!canFastTrackSelectedTrack && (
            <section
              data-testid="onboarding-fee-disclosure-banner"
              className="rounded-2xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/6 p-4 sm:p-5 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                  <h3 className="text-xs sm:text-sm font-bold text-[var(--ps-text)]">
                    Transparent Registration Fee &amp; Manual Verification
                  </h3>
                </div>
                <span className="rounded-full bg-[var(--ps-accent)] px-3 py-0.5 text-[11px] font-extrabold text-[var(--ps-accent-fg)]">
                  {registrationFeeInr > 0
                    ? `₹${registrationFeeInr} One-Time Fee`
                    : 'Free / Introductory Waiver'}
                </span>
              </div>
              <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                <strong className="text-[var(--ps-text)]">Manual Verification:</strong>{' '}
                Our local{' '}
                <strong className="text-[var(--ps-text)]">
                  {selectedHubRecord?.name || 'Service'}
                </strong>{' '}
                Hub Manager or Admin team will verify your documents and contact you
                back via your preferred channel before activating your workspace.
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                {registrationFeeNote}
              </p>
            </section>
          )}

          {/* Main Application Form or 1-Tap Verified Partner Fast-Track Unlock */}
          {canFastTrackSelectedTrack &&
          (selectedTrack === 'business_owner' || selectedTrack === 'advertiser') ? (
            <VerifiedPartnerFastTrackCard
              track={selectedTrack}
              verifiedName={fullName || authFullName || ''}
              verifiedPhone={phone}
              verifiedHubName={selectedHubRecord?.name || activeHub?.name || ''}
              pendingPlanSlug={pendingPlanSlug}
              pendingCycle={pendingCycle}
              accessToken={session?.access_token}
              onUnlocked={(destinationUrl) => {
                setStatus(
                  'success',
                  selectedTrack === 'business_owner'
                    ? 'Owner Workspace activated!'
                    : 'Advertiser Desk activated!'
                );
                void loadApplicantData();
                router.push(destinationUrl);
                router.refresh();
              }}
            />
          ) : user && !editingApplicationId && selectedTrackPendingApp ? (
            <section
              data-testid="selected-track-pending-guard"
              className="rounded-2xl border border-sky-500/35 bg-sky-500/8 p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-sky-700 dark:text-sky-300">
                  <Clock className="h-5 w-5" />
                </div>
                <div className="min-w-0 space-y-1">
                  <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
                    {trackMeta.shortTitle} Application {selectedTrackPendingApp.application_code} Is{' '}
                    {formatStatusLabel(selectedTrackPendingApp.status)}
                  </h2>
                  <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                    Our local hub team is reviewing this track. You don&apos;t need to submit a duplicate — you can update your existing application below or select another available track above.
                  </p>
                </div>
              </div>
              {selectedTrackPendingApp.status === 'submitted' && (
                <button
                  type="button"
                  onClick={() => handleLoadApplicationForEdit(selectedTrackPendingApp)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-surface)] px-4 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Update Existing Application</span>
                </button>
              )}
            </section>
          ) : (
      <form
        id="partner-onboarding-form"
        onSubmit={handleSubmit}
        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 sm:p-6 shadow-xs space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-[var(--ps-text)]">
              {editingApplicationId
                ? `Update ${trackMeta.shortTitle} Application`
                : `2. ${trackMeta.shortTitle} Application Details`}
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)]">
              All KYC files are stored strictly in private storage and auto-purged 30 days after review.
            </p>
          </div>
          {!editingApplicationId && selectedTrackChangesApp && (
            <button
              type="button"
              onClick={() => handleLoadApplicationForEdit(selectedTrackChangesApp)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/12 px-3.5 text-xs font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Resume &amp; Fix {selectedTrackChangesApp.application_code}</span>
            </button>
          )}
        </div>

        {submitSuccessCode && (
          <div
            data-testid="onboarding-submit-success"
            className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 flex items-start gap-3 text-xs"
          >
            <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold text-emerald-800 dark:text-emerald-300">
                Application {submitSuccessCode} Submitted Successfully!
              </div>
              <p className="text-[var(--ps-text-muted)]">
                Our local {selectedHubRecord?.name || 'hub'} team will review your KYC documents and contact you back via{' '}
                <strong className="text-[var(--ps-text)] capitalize">
                  {preferredContact}
                </strong>
                . You can track live review status above anytime.
              </p>
            </div>
          </div>
        )}

        {formError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{formError}</span>
          </div>
        )}

        {/* Section A: Common Contact & Hub Details (collapsed summary row for verified partners applying as Driver) */}
        {isStreamlinedDriverApply &&
        !showDriverContactEditor &&
        fullName.trim().length >= 2 &&
        PHONE_REGEX.test(phone.trim()) &&
        Boolean(selectedHubRecord?.id) ? (
          <div
            data-testid="driver-verified-identity-summary"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/6 px-3.5 py-2.5 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="font-bold text-emerald-800 dark:text-emerald-300">
                Verified Profile:
              </span>
              <span className="text-[var(--ps-text)] font-semibold truncate">
                {[fullName.trim(), phone.trim(), selectedHubRecord?.name]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowDriverContactEditor(true)}
              className="inline-flex min-h-[44px] items-center px-2.5 rounded-lg text-[11px] font-bold text-[var(--ps-accent)] hover:underline cursor-pointer shrink-0"
            >
              Edit contact
            </button>
          </div>
        ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="onboarding-full-name"
              className="block text-xs font-semibold text-[var(--ps-text)]"
            >
              Full Name <span className="text-rose-500">*</span>
            </label>
            <input
              id="onboarding-full-name"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Thangboi Haokip"
              className="h-10 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>

          <div className="space-y-1.5">
            <PhoneInputWithCountry
              id="onboarding-phone"
              label="Phone Number"
              required
              value={phone}
              onChange={(next) => {
                setPhone(next);
                if (sameAsPhone) setWhatsappNumber(next);
              }}
              testId="onboarding-phone-input"
            />
          </div>

          <div className="space-y-1.5">
            <PhoneInputWithCountry
              id="onboarding-whatsapp"
              label="WhatsApp Number"
              value={sameAsPhone ? phone : whatsappNumber}
              onChange={(next) => setWhatsappNumber(next)}
              sameAsPhoneChecked={sameAsPhone}
              onSameAsPhoneChange={(checked) => {
                setSameAsPhone(checked);
                if (checked) setWhatsappNumber(phone);
              }}
              sourcePhoneValue={phone}
              testId="onboarding-whatsapp-input"
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-[var(--ps-text)]">
              Preferred Callback Method <span className="text-rose-500">*</span>
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPreferredContact('whatsapp')}
                aria-pressed={preferredContact === 'whatsapp'}
                className={`h-10 rounded-xl border px-3 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  preferredContact === 'whatsapp'
                    ? 'border-emerald-600 bg-emerald-600 text-white shadow-xs'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span>WhatsApp</span>
              </button>
              <button
                type="button"
                onClick={() => setPreferredContact('phone')}
                aria-pressed={preferredContact === 'phone'}
                className={`h-10 rounded-xl border px-3 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  preferredContact === 'phone'
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                <Phone className="h-3.5 w-3.5" />
                <span>Phone Call</span>
              </button>
            </div>
          </div>

          <div>
            <CustomSelectModal
              id="onboarding-hub-select"
              testId="onboarding-hub-select"
              label="Service Hub *"
              options={hubOptions}
              value={selectedHubId}
              onChange={(val) => {
                setSelectedHubId(val);
                setSelectedLocality(null);
              }}
              placeholder="Select Service Hub"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Locality / Area
            </label>
            <LocalityCombobox
              id="partner-onboarding-locality"
              hubId={selectedHubRecord?.id || null}
              value={
                selectedLocality
                  ? {
                      id: selectedLocality.id,
                      display_name: selectedLocality.display_name,
                    }
                  : null
              }
              onSelect={(loc) => setSelectedLocality(loc)}
              onClear={() => setSelectedLocality(null)}
              allowCreate={true}
              placeholder={`Search locality in ${selectedHubRecord?.name || 'your hub'}…`}
            />
            <button
              type="button"
              onClick={() => setSuggestLocalityOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1 text-[11px] font-semibold text-[var(--ps-accent)] hover:underline cursor-pointer"
            >
              Can&apos;t find your locality? Suggest one
            </button>
          </div>
        </div>
        )}

        {/* Section B: Dynamic Track-Specific Fields */}
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/60 p-4 space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold text-[var(--ps-text)]">
            <Building2 className="h-4 w-4 text-[var(--ps-accent)]" />
            <span>{trackMeta.shortTitle} Information</span>
          </div>

          {selectedTrack === 'business_owner' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="onboarding-business-name"
                  className="block text-xs font-semibold text-[var(--ps-text)]"
                >
                  Business / Shop / Venue Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="onboarding-business-name"
                  type="text"
                  required
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="e.g. Lamka Digital Prints & Studio"
                  className="h-10 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
              </div>
              <div>
                <CustomSelectModal
                  id="onboarding-business-vertical"
                  testId="onboarding-business-vertical"
                  label="Business Vertical *"
                  options={BUSINESS_VERTICAL_OPTIONS}
                  value={businessVertical}
                  onChange={setBusinessVertical}
                  placeholder="Select Business Category"
                />
              </div>
            </div>
          )}

          {selectedTrack === 'driver' && (
            <div className="space-y-4">
              {user && eligibleOwnedVehicles.length > 0 && (
                <div
                  data-testid="driver-vehicle-prefill-bar"
                  className="rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-surface)] p-3.5 space-y-2.5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-bold text-[var(--ps-text)]">
                        Eligible Owned Vehicle Detected
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)] leading-relaxed">
                        {eligibleOwnedVehicles.length === 1
                          ? `${eligibleOwnedVehicles[0].title} (${eligibleOwnedVehicles[0].tierLabel}) matches an eligible Pick N Drop tier. Optional pre-fill only — Driving License & RC KYC remain required.`
                          : `${eligibleOwnedVehicles.length} of your vehicle listings match eligible Pick N Drop tiers. Optional pre-fill only — Driving License & RC KYC remain required.`}
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="prefill-vehicle-from-listing-btn"
                      onClick={handlePrefillFromOwnedVehicle}
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-3.5 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/15 cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Pre-fill vehicle details from my listing</span>
                    </button>
                  </div>
                  {eligibleOwnedVehicles.length > 1 && (
                    <div className="max-w-sm">
                      <CustomSelectModal
                        id="onboarding-prefill-vehicle-select"
                        testId="onboarding-prefill-vehicle-select"
                        label="Choose Owned Listing to Pre-fill"
                        options={eligibleVehicleSelectOptions}
                        value={selectedPrefillVehicleId}
                        onChange={setSelectedPrefillVehicleId}
                        placeholder="Select an eligible listing"
                      />
                    </div>
                  )}
                  {prefillAppliedListingTitle && (
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Pre-filled from &ldquo;{prefillAppliedListingTitle}&rdquo; — verify registration number and upload Driving License &amp; RC below.
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <CustomSelectModal
                    id="onboarding-vehicle-type"
                    testId="onboarding-vehicle-type"
                    label="Pick N Drop Vehicle Tier *"
                    options={VEHICLE_TYPE_OPTIONS}
                    value={vehicleType}
                    onChange={setVehicleType}
                    placeholder="Select Eligible PnD Tier"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="onboarding-vehicle-reg"
                    className="block text-xs font-semibold text-[var(--ps-text)]"
                  >
                    Vehicle Registration Number{' '}
                    {vehicleType === 'cycle_rickshaw' ? (
                      <span className="text-[11px] font-normal text-[var(--ps-text-muted)]">
                        (Optional)
                      </span>
                    ) : (
                      <span className="text-rose-500">*</span>
                    )}
                  </label>
                  <input
                    id="onboarding-vehicle-reg"
                    type="text"
                    required={vehicleType !== 'cycle_rickshaw'}
                    value={vehicleRegNo}
                    onChange={(e) => setVehicleRegNo(e.target.value.toUpperCase())}
                    placeholder={
                      vehicleType === 'cycle_rickshaw'
                        ? 'Optional stand / plate code'
                        : 'e.g. MN02A1234'
                    }
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-mono uppercase text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="onboarding-license-no"
                    className="block text-xs font-semibold text-[var(--ps-text)]"
                  >
                    Driving License Number{' '}
                    {vehicleType === 'cycle_rickshaw' ? (
                      <span className="text-[11px] font-normal text-[var(--ps-text-muted)]">
                        (Optional)
                      </span>
                    ) : (
                      <span className="text-rose-500">*</span>
                    )}
                  </label>
                  <input
                    id="onboarding-license-no"
                    type="text"
                    required={vehicleType !== 'cycle_rickshaw'}
                    value={licenseNo}
                    onChange={(e) => setLicenseNo(e.target.value.toUpperCase())}
                    placeholder="e.g. MN0220210004512"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-mono uppercase text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                  />
                </div>
              </div>
            </div>
          )}

          {selectedTrack === 'advertiser' && (
            <div className="space-y-1.5">
              <label
                htmlFor="onboarding-org-name"
                className="block text-xs font-semibold text-[var(--ps-text)]"
              >
                Organization / Community / Brand Name <span className="text-rose-500">*</span>
              </label>
              <input
                id="onboarding-org-name"
                type="text"
                required
                value={organizationName}
                onChange={(e) => setOrganizationName(e.target.value)}
                placeholder="e.g. Churachandpur Youth Sports Committee"
                className="h-10 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
            </div>
          )}
        </div>

        {/* Section C: Private KYC Document Uploads */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[var(--ps-accent)]" />
              <h3 className="text-xs sm:text-sm font-bold text-[var(--ps-text)]">
                Private KYC Document Uploads
              </h3>
            </div>
            <span className="text-[11px] text-[var(--ps-text-muted)]">
              PDF, JPG, PNG, WebP · Max 10 MB each
            </span>
          </div>

          {isStreamlinedDriverApply && (
            <div
              data-testid="driver-kyc-identity-verified-pill"
              className="inline-flex items-center gap-2 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300"
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>✓ Identity verified via existing partner KYC (Aadhaar / PAN skipped)</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {trackMeta.kycDocs
              .filter((req) => !(isStreamlinedDriverApply && req.docType === 'gov_id'))
              .map((req) => {
              const staged = stagedFiles[req.docType];
              const uploaded = uploadedDocs[req.docType];
              const hasDoc = Boolean(staged || uploaded);
              const isUploading = uploadingDocType === req.docType;

              return (
                <div
                  key={req.docType}
                  data-testid={`kyc-upload-slot-${req.docType}`}
                  className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
                    hasDoc
                      ? 'border-emerald-500/40 bg-emerald-500/6'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                        <span>{req.label}</span>
                        {req.required ? (
                          <span className="text-[10px] font-extrabold text-rose-500">
                            Required
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                            Optional
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                        {req.helper}
                      </p>
                    </div>
                    {hasDoc && (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    )}
                  </div>

                  {hasDoc ? (
                    <div className="space-y-1.5">
                      {staged && staged.file.type.startsWith('image/') && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={staged.previewUrl}
                          alt={req.label}
                          className="h-20 w-full rounded-lg object-cover border border-[var(--ps-border)]"
                        />
                      )}
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-[var(--ps-surface)] px-2.5 py-1.5 text-[11px]">
                        <span className="inline-flex items-center gap-1.5 min-w-0 text-emerald-700 dark:text-emerald-300 font-semibold">
                          <FileText className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">
                            {staged
                              ? `${staged.file.name} (ready)`
                              : uploaded?.file_name || 'Uploaded privately'}
                          </span>
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          {staged && (
                            <button
                              type="button"
                              onClick={() => handleRemoveStagedFile(req.docType)}
                              className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                            >
                              Remove
                            </button>
                          )}
                          <label className="text-[11px] font-bold text-[var(--ps-accent)] hover:underline cursor-pointer">
                            <span>Replace</span>
                            <input
                              type="file"
                              accept=".pdf,image/jpeg,image/png,image/webp"
                              className="sr-only"
                              disabled={!user || isUploading}
                              onChange={(e) => {
                                const f = e.target.files?.[0] || null;
                                e.target.value = '';
                                void handleKycFileSelect(req, f);
                              }}
                            />
                          </label>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <label
                      className={`flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors ${
                        !user || isUploading
                          ? 'opacity-50 cursor-not-allowed'
                          : 'cursor-pointer'
                      }`}
                    >
                      {isUploading ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Uploading securely…</span>
                        </>
                      ) : (
                        <>
                          <Upload className="h-3.5 w-3.5" />
                          <span>Upload Private File</span>
                        </>
                      )}
                      <input
                        type="file"
                        accept=".pdf,image/jpeg,image/png,image/webp"
                        className="sr-only"
                        disabled={!user || isUploading}
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          e.target.value = '';
                          void handleKycFileSelect(req, f);
                        }}
                      />
                    </label>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Section D: Referral Code & Additional Notes */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="onboarding-referral-code"
              className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ps-text)]"
            >
              <Gift className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Referral Code (Optional)</span>
            </label>
            <input
              id="onboarding-referral-code"
              type="text"
              value={referralCode}
              onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
              placeholder="e.g. DD-A1B2C3"
              className="h-10 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-mono uppercase text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="onboarding-notes"
              className="block text-xs font-semibold text-[var(--ps-text)]"
            >
              Notes / Best Callback Time (Optional)
            </label>
            <input
              id="onboarding-notes"
              type="text"
              value={applicantNotes}
              onChange={(e) => setApplicantNotes(e.target.value)}
              placeholder="e.g. Please call after 2 PM, shop near Tuibong"
              className="h-10 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>
        </div>

        {/* Acknowledgement & Submit */}
        <div className="space-y-4 pt-2 border-t border-[var(--ps-border)]">
          <label className="flex items-start gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              data-testid="onboarding-fee-ack-checkbox"
              checked={feeAcknowledged}
              onChange={(e) => setFeeAcknowledged(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded accent-[var(--ps-accent)] shrink-0"
            />
            <span className="text-xs text-[var(--ps-text)] leading-relaxed">
              I acknowledge the manual verification process and applicable
              registration fee terms (
              <strong>
                {registrationFeeInr > 0
                  ? `₹${registrationFeeInr} one-time fee after initial review`
                  : 'Free / Introductory Waiver'}
              </strong>
              ).
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              href="/"
              className="text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
            >
              ← Return Home
            </Link>
            <button
              type="submit"
              disabled={!user || isSubmitting || uploadingDocType !== null}
              data-testid="onboarding-submit-btn"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] px-6 text-xs font-bold text-[var(--ps-accent-fg)] shadow-sm hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Submitting Application…</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  <span>
                    {editingApplicationId
                      ? 'Resubmit Updated Application'
                      : 'Submit for Manual Verification'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
      )}
        </>
      )}

      {/* Temporary Signed KYC Preview Modal (z-[90]) */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={previewDoc.label}
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="relative w-full max-w-2xl max-h-[85dvh] rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3">
              <div className="min-w-0">
                <div className="text-sm font-bold text-[var(--ps-text)] truncate">
                  {previewDoc.label}
                </div>
                <div className="text-[10.5px] text-[var(--ps-text-muted)]">
                  Temporary private preview link (expires in 120 seconds)
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <a
                  href={previewDoc.signedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  aria-label="Close document preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto overscroll-contain p-4 bg-[var(--ps-bg)] flex items-center justify-center min-h-[280px]">
              {previewDoc.isPdf ? (
                <iframe
                  src={previewDoc.signedUrl}
                  title={previewDoc.label}
                  className="w-full h-[60dvh] rounded-xl border border-[var(--ps-border)] bg-white"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewDoc.signedUrl}
                  alt={previewDoc.label}
                  referrerPolicy="no-referrer"
                  className="max-w-full max-h-[65dvh] rounded-xl object-contain border border-[var(--ps-border)]"
                />
              )}
            </div>
          </div>
        </div>
      )}
      {confirmSubmitDialogNode}
      <SuggestLocalityModal
        open={suggestLocalityOpen}
        onClose={() => setSuggestLocalityOpen(false)}
        defaultHubId={selectedHubRecord?.id || null}
      />
    </div>
  );
}

export default PartnerOnboardingClient;
