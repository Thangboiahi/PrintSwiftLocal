'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Compass,
  CreditCard,
  EyeOff,
  FileText,
  Home,
  Layers,
  Loader2,
  Lock,
  MapPin,
  PhoneCall,
  Save,
  ShieldCheck,
  Sparkles,
  Ticket,
  View,
  X,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { PropertyExtendedSpecsBlocks } from '@/components/workspaces/owner/PropertyExtendedSpecsBlocks';
import type { VirtualTourDraft } from '@/components/workspaces/owner/VirtualTourEditorModal';
import {
  EMPTY_EXTENDED_SPECS,
  extendedSpecsFromProfile,
  extendedSpecsToColumns,
  propertyTypeHasLand,
  type RealEstateExtendedSpecs,
} from '@/lib/real-estate/specs';
import {
  normalizePanoramaScenes,
  toPanoramaScenesJson,
  type PanoramaScene,
} from '@/lib/real-estate/virtual-tour';
import { FormModal } from '@/components/ui/FormModal';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { PhoneInputWithCountry } from '@/components/ui/PhoneInputWithCountry';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { PayPerCheckoutModal } from '@/components/monetization/PayPerCheckoutModal';
import {
  ListingMediaEditor,
  revokeMediaDraftPreviews,
  uploadStagedListingMedia,
  type ListingMediaDraft,
} from '@/components/workspaces/shared/ListingMediaEditor';
import { YouTubeUrlInputSection } from '@/components/media/YouTubeUrlInputSection';
import { extractValidYouTubeUrls } from '@/lib/media/youtube';
import {
  buildVerticalSummary,
  createInitialVerticalBundle,
  hydrateVerticalProfileFromSupabase,
  parseBoundaryGeoJsonToPoints,
  saveVerticalProfileToSupabase,
  toClosedGeoJsonPolygon,
} from '@/components/workspaces/shared/listingVerticalProfiles';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { useAuth } from '@/lib/auth';
import { useEffectiveEntitlements } from '@/lib/subscriptions/useEffectiveEntitlements';
import {
  calculateClientPayPerQuote,
  convertAreaToSqft,
  convertSqftToUnit,
  DEFAULT_PAY_PER_CONFIGS,
  fetchPayPerPricingConfig,
  PAY_PER_AREA_UNIT_LABELS,
  type PayPerAreaUnit,
  type PayPerModuleKey,
  type PayPerPricingConfig,
} from '@/lib/monetization/pay-per';
import { formatIndianPropertyPrice } from '@/lib/real-estate/helpers';
import type {
  PattaStatus,
  RealEstateContactRevealPolicy,
  RealEstateDealType,
  RealEstateFurnishing,
  RealEstateListedByRole,
  RealEstatePricePeriod,
  RealEstatePropertyType,
  RoadAccessType,
  WaterSupplyType,
} from '@/lib/real-estate/types';
import { resolveLocalityCoordinates } from '@/lib/geography/localityTree';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { discardStagedStoragePaths } from '@/hooks/useStagedMedia';
import { showToast } from '@/components/ui/ToastProvider';
import { friendlyListingSaveError } from '@/lib/listings/save-errors';
import {
  consumePropertySlotPass,
  describePropertyPassStrip,
  formatPassAreaCeiling,
  formatPassPriceCeiling,
  passMax360,
  passMaxPhotos,
  type PropertyPass,
} from '@/lib/monetization/property-slots';
import type { LatLngPoint, Listing, ListingStatus } from '@/lib/types';

// v40r: the 360° tour editor (+ Photo Sphere Viewer) only downloads when opened.
const VirtualTourEditorModal = dynamic(
  () => import('@/components/workspaces/owner/VirtualTourEditorModal').then((m) => m.VirtualTourEditorModal),
  { ssr: false }
);

export interface PropertyEditorModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  initialListing?: Listing | null;
  existingRealEstateListings?: Listing[];
  defaultHubId?: string | null;
  onNavigateToPlans?: () => void;
  /**
   * v40-N1: an unlocked, unbound Pay-Per Property Pass this new property will
   * consume on submit (deal type, price/area bands and media limits are locked to it).
   */
  activePayPerPass?: PropertyPass | null;
  /** Remaining plan property slots from the workspace header (`null` = unlimited). */
  planPropertySlotsRemaining?: number | null;
  /** Opens the slot-unlock checkout when the owner has neither a slot nor a pass. */
  onRequestSlotUnlock?: () => void;
  onClose: () => void;
  onSaved?: (
    savedListingId: string,
    savedStatus: ListingStatus
  ) => void | Promise<void>;
}

type PropertyWizardStep = 'deal_specs' | 'pin_polygon' | 'photos_publish';

type UIPropertyDealChoice = 'sale' | 'rent' | 'lease' | 'pg';

const STEP_TABS: Array<{ id: PropertyWizardStep; label: string }> = [
  { id: 'deal_specs', label: '1. Deal & Specs' },
  { id: 'pin_polygon', label: '2. Pin, Polygon & Privacy' },
  { id: 'photos_publish', label: '3. Photos & Publish Gate' },
];

const DEAL_CHOICES: Array<{
  id: UIPropertyDealChoice;
  label: string;
  dealType: RealEstateDealType;
  defaultPeriod: RealEstatePricePeriod;
}> = [
  {
    id: 'sale',
    label: 'For Sale',
    dealType: 'sale',
    defaultPeriod: 'total',
  },
  {
    id: 'rent',
    label: 'For Rent',
    dealType: 'rent',
    defaultPeriod: 'monthly',
  },
  {
    id: 'lease',
    label: 'For Lease',
    dealType: 'lease',
    defaultPeriod: 'yearly',
  },
  {
    id: 'pg',
    label: 'PG / Shared',
    dealType: 'pg_hostel',
    defaultPeriod: 'monthly',
  },
];

const PROPERTY_SUBTYPE_OPTIONS: Array<{
  value: RealEstatePropertyType;
  label: string;
}> = [
  { value: 'plot_land', label: 'Plot / Land' },
  { value: 'house', label: 'House / Independent Villa' },
  { value: 'apartment', label: 'Flat / Apartment' },
  { value: 'commercial_shop', label: 'Commercial Shop / Office' },
  { value: 'room_pg', label: 'Room / PG / Hostel' },
];

const PATTA_STATUS_OPTIONS: Array<{ value: PattaStatus; label: string }> = [
  { value: 'verified_patta', label: 'Verified Patta / Jamabandi' },
  { value: 'village_authority', label: 'Village Authority / Tribal Land' },
  { value: 'leasehold', label: 'Leasehold / Agreement' },
  { value: 'not_applicable', label: 'Not Applicable (Rental / PG)' },
];

const WATER_OPTIONS: Array<{ value: WaterSupplyType; label: string }> = [
  { value: '24x7', label: '24×7 Continuous Supply' },
  { value: 'municipal', label: 'Municipal / PHE Pipeline' },
  { value: 'borewell', label: 'Borewell / Well' },
  { value: 'tanker', label: 'Tanker / Rainwater Harvesting' },
  { value: 'seasonal', label: 'Seasonal Supply' },
];

const ROAD_OPTIONS: Array<{ value: RoadAccessType; label: string }> = [
  { value: 'car_accessible', label: '4-Wheeler / Car Accessible' },
  { value: 'two_wheeler_only', label: '2-Wheeler Lane Only' },
  { value: 'footpath', label: 'Footpath Access' },
];

const FURNISHING_OPTIONS: Array<{
  value: RealEstateFurnishing;
  label: string;
}> = [
  { value: 'unfurnished', label: 'Unfurnished' },
  { value: 'semi_furnished', label: 'Semi-Furnished' },
  { value: 'furnished', label: 'Fully Furnished' },
  { value: 'not_applicable', label: 'Not Applicable (Land / Plot)' },
];

const LISTED_BY_OPTIONS: Array<{
  value: RealEstateListedByRole;
  label: string;
}> = [
  { value: 'owner', label: 'Direct Property Owner' },
  { value: 'agent', label: 'Authorized Agent / Broker' },
  { value: 'builder', label: 'Builder / Developer' },
];

function computeGeodesicPolygonAreaSqm(points: LatLngPoint[]): number {
  if (!Array.isArray(points) || points.length < 3) return 0;
  const R = 6378137;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    area +=
      toRad(p2.lng - p1.lng) *
      (2 + Math.sin(toRad(p1.lat)) + Math.sin(toRad(p2.lat)));
  }
  return Math.round((Math.abs((area * R * R) / 2) + Number.EPSILON) * 100) / 100;
}

export function PropertyEditorModal({
  isOpen,
  mode,
  initialListing,
  existingRealEstateListings = [],
  defaultHubId,
  activePayPerPass = null,
  planPropertySlotsRemaining,
  onRequestSlotUnlock,
  onClose,
  onSaved,
}: PropertyEditorModalProps) {
  const { user } = useAuth();
  const { config } = useAppConfig();
  const {
    entitlements: effectiveEnt,
    can: canFeature,
    limit: getFeatureLimit,
    loading: entLoading,
  } = useEffectiveEntitlements(
    initialListing?.ownerId || user?.id || null,
    initialListing?.id ?? null
  );
  const [youtubeUrls, setYoutubeUrls] = useState<string[]>(() =>
    extractValidYouTubeUrls(initialListing?.youtube_urls)
  );
  const hasActivePropertyPaidPass = Boolean(
    initialListing?.paid_until &&
      Number.isFinite(Date.parse(initialListing.paid_until)) &&
      Date.parse(initialListing.paid_until) > Date.now()
  );
  const isPropertyAdminBypass = Boolean(
    user?.role === 'super_admin' || effectiveEnt?.is_super_admin_bypass
  );
  const propertyYoutubeEntitled = Boolean(
    isPropertyAdminBypass ||
      canFeature('listing_youtube_embeds') ||
      (effectiveEnt as unknown as Record<string, unknown> | null)
        ?.allow_listing_youtube === true ||
      hasActivePropertyPaidPass
  );
  const maxPropertyYoutubeVideos = useMemo<number | null>(() => {
    if (isPropertyAdminBypass) return null;
    if (!propertyYoutubeEntitled) return 0;
    const rawLim = getFeatureLimit('max_youtube_videos_per_listing');
    if (rawLim < 0) return null;
    if (rawLim > 0) return rawLim;
    return hasActivePropertyPaidPass ? 3 : 2;
  }, [
    isPropertyAdminBypass,
    propertyYoutubeEntitled,
    hasActivePropertyPaidPass,
    getFeatureLimit,
  ]);

  const [activeStep, setActiveStep] = useState<PropertyWizardStep>('deal_specs');
  const [isDirty, setIsDirty] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // v40q1 (C4-01 UX): inline, always-visible save error (plus toast) instead of a silent open modal.
  const [saveError, setSaveError] = useState<string | null>(null);
  const saveErrorRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (saveError) {
      saveErrorRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [saveError]);
  const reportSaveError = useCallback((err: unknown, fallback: string) => {
    const message = friendlyListingSaveError(err, fallback);
    setSaveError(message);
    showToast({ type: 'error', message });
  }, []);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [touchedFields, setTouchedFields] = useState<Record<string, boolean>>({});

  // Step 1: Deal & Specs state
  const [dealChoice, setDealChoice] = useState<UIPropertyDealChoice>('sale');
  const [propertyType, setPropertyType] =
    useState<RealEstatePropertyType>('plot_land');
  const [priceOnRequest, setPriceOnRequest] = useState(false);
  const [priceInrText, setPriceInrText] = useState('1500000');
  const [pricePeriod, setPricePeriod] =
    useState<RealEstatePricePeriod>('total');
  const [depositInrText, setDepositInrText] = useState('');
  const [isNegotiable, setIsNegotiable] = useState(true);

  const [areaValueText, setAreaValueText] = useState('1');
  const [areaUnit, setAreaUnit] = useState<PayPerAreaUnit>('sangam');
  const [landAreaText, setLandAreaText] = useState('');

  const [pattaStatus, setPattaStatus] =
    useState<PattaStatus>('verified_patta');
  const [waterSupply, setWaterSupply] = useState<WaterSupplyType>('24x7');
  const [roadAccess, setRoadAccess] =
    useState<RoadAccessType>('car_accessible');
  const [furnishing, setFurnishing] =
    useState<RealEstateFurnishing>('unfurnished');
  const [bedroomsText, setBedroomsText] = useState('0');
  const [bathroomsText, setBathroomsText] = useState('0');
  const [powerBackup, setPowerBackup] = useState(false);
  const [parkingAvailable, setParkingAvailable] = useState(true);
  const [listedByRole, setListedByRole] =
    useState<RealEstateListedByRole>('owner');

  const [title, setTitle] = useState('');
  const [shortDescription, setShortDescription] = useState('');
  const [description, setDescription] = useState('');
  const [contactPhone, setContactPhone] = useState('+91 ');
  const [whatsapp, setWhatsapp] = useState('+91 ');
  const [sameAsPhone, setSameAsPhone] = useState(true);

  // Step 2: Pin, Plot Polygon & Privacy
  const [hubId, setHubId] = useState<string>(
    defaultHubId || config.activeHub?.id || ''
  );
  const [localityId, setLocalityId] = useState<string | null>(null);
  const [localityName, setLocalityName] = useState<string>('New Lamka');
  const [address, setAddress] = useState('');
  const [coordinates, setCoordinates] = useState<LatLngPoint>({
    lat: config.activeHub?.center_lat || 24.3335,
    lng: config.activeHub?.center_lng || 93.6978,
  });
  const [boundaryPolygon, setBoundaryPolygon] = useState<LatLngPoint[]>([]);
  const [showExactPin, setShowExactPin] = useState(true);
  const [contactRevealPolicy, setContactRevealPolicy] =
    useState<RealEstateContactRevealPolicy>('direct_call');

  // Step 3: Photos & Paid Publish Gate
  const [mediaDraft, setMediaDraft] = useState<ListingMediaDraft>({
    logo: null,
    cover: null,
    gallery: [],
    panorama: null,
    panoramas360: [],
  });
  // v40r: extended Road/Terrain/Rental specs + multi-scene 360° tour (hotspots)
  const [extSpecs, setExtSpecs] = useState<RealEstateExtendedSpecs>(EMPTY_EXTENDED_SPECS);
  const [roadDistanceAutoFilled, setRoadDistanceAutoFilled] = useState(false);
  const [tourScenes, setTourScenes] = useState<PanoramaScene[]>([]);
  const [isTourEditorOpen, setIsTourEditorOpen] = useState(false);

  // Pay-Per quote & credit states
  const [payPerDurationDays, setPayPerDurationDays] = useState<number>(30);
  const [payPerConfig, setPayPerConfig] = useState<PayPerPricingConfig>(
    DEFAULT_PAY_PER_CONFIGS.real_estate_sale
  );
  const [hasUnusedReeditCredit, setHasUnusedReeditCredit] = useState(false);
  const [payPerModalTarget, setPayPerModalTarget] = useState<{
    listingId: string;
    title: string;
    moduleKey: PayPerModuleKey;
    priceInr: number | null;
    areaValue: number | null;
    areaUnit: PayPerAreaUnit;
  } | null>(null);

  const mediaDraftRef = useRef(mediaDraft);
  useEffect(() => {
    mediaDraftRef.current = mediaDraft;
  }, [mediaDraft]);

  const resolvedDealType: RealEstateDealType = useMemo(() => {
    const found = DEAL_CHOICES.find((d) => d.id === dealChoice);
    return found ? found.dealType : 'sale';
  }, [dealChoice]);

  const payPerModuleKey: PayPerModuleKey = useMemo(
    () =>
      resolvedDealType === 'sale' ? 'real_estate_sale' : 'real_estate_rent',
    [resolvedDealType]
  );

  // v40-N1: a new property opened from "Pass Ready" is bound to that pass.
  const boundPass: PropertyPass | null =
    mode === 'create' && activePayPerPass && activePayPerPass.pass_status === 'available'
      ? activePayPerPass
      : null;
  const passDealType = boundPass?.limits.deal_type ?? null;
  const isDealChoiceAllowed = useCallback(
    (choice: UIPropertyDealChoice) =>
      !passDealType || (passDealType === 'sale' ? choice === 'sale' : choice !== 'sale'),
    [passDealType]
  );

  // Lock the deal type to the pass when the editor opens.
  useEffect(() => {
    if (!isOpen || !passDealType) return;
    queueMicrotask(() => {
      setDealChoice((prev) => {
        if (passDealType === 'sale') return 'sale';
        return prev === 'sale' ? 'rent' : prev;
      });
      setPricePeriod(passDealType === 'sale' ? 'total' : 'monthly');
    });
  }, [isOpen, passDealType]);

  // Entry guard: no plan slot, no pass, not editing, not super admin → slot-unlock checkout.
  const isEntitlementAdmin = Boolean(
    user?.role === 'super_admin' || effectiveEnt?.is_super_admin_bypass
  );
  useEffect(() => {
    if (!isOpen || mode !== 'create' || entLoading) return;
    if (isEntitlementAdmin || boundPass || !onRequestSlotUnlock) return;
    if (planPropertySlotsRemaining === undefined || planPropertySlotsRemaining === null) return;
    if (planPropertySlotsRemaining > 0) return;
    queueMicrotask(() => {
      onClose();
      onRequestSlotUnlock();
    });
  }, [
    isOpen,
    mode,
    entLoading,
    isEntitlementAdmin,
    boundPass,
    onRequestSlotUnlock,
    planPropertySlotsRemaining,
    onClose,
  ]);

  // Load live pay-per pricing config whenever deal type changes
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetchPayPerPricingConfig(payPerModuleKey)
      .then((cfg) => {
        if (active && cfg) setPayPerConfig(cfg);
      })
      .catch(() => {
        if (active) setPayPerConfig(DEFAULT_PAY_PER_CONFIGS[payPerModuleKey]);
      });
    return () => {
      active = false;
    };
  }, [isOpen, payPerModuleKey]);

  // Check if editing an existing listing that has an unused Pay-Per re-edit credit
  useEffect(() => {
    if (!isOpen || !initialListing?.id || !isSupabaseConfigured()) {
      setHasUnusedReeditCredit(false);
      return;
    }
    let active = true;
    supabase
      .from('pay_per_orders')
      .select('id, reedit_credit_available')
      .eq('target_table', 'listings')
      .eq('target_id', initialListing.id)
      .eq('status', 'paid')
      .eq('reedit_credit_available', true)
      .limit(1)
      .maybeSingle()
      .then(
        ({ data }) => {
          if (active) {
            setHasUnusedReeditCredit(Boolean(data?.reedit_credit_available));
          }
        },
        () => {
          if (active) setHasUnusedReeditCredit(false);
        }
      );
    return () => {
      active = false;
    };
  }, [isOpen, initialListing?.id]);

  // Hydrate initial state when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setActiveStep('deal_specs');
    setIsDirty(false);
    setTouchedFields({});

    if (mode === 'edit' && initialListing) {
      setTitle(initialListing.title || '');
      setShortDescription(initialListing.shortDescription || '');
      setDescription(initialListing.description || '');
      setContactPhone(initialListing.contactPhone || '+91 ');
      setWhatsapp(initialListing.whatsapp || initialListing.contactPhone || '+91 ');
      setSameAsPhone(
        !initialListing.whatsapp ||
          initialListing.whatsapp === initialListing.contactPhone
      );
      setHubId(initialListing.hub_id || defaultHubId || config.activeHub?.id || '');
      setLocalityId(initialListing.locality_id || null);
      setLocalityName(initialListing.locality || 'New Lamka');
      setAddress(initialListing.address || '');
      setCoordinates(
        initialListing.coordinates || {
          lat: config.activeHub?.center_lat || 24.3335,
          lng: config.activeHub?.center_lng || 93.6978,
        }
      );
      const initialPoly = parseBoundaryGeoJsonToPoints(
        initialListing.boundary_geojson ??
          initialListing.realEstateDetails?.boundaryPolygon
      );
      setBoundaryPolygon(initialPoly);

      setMediaDraft({
        logo: initialListing.logo_url
          ? { previewUrl: initialListing.logo_url, isStagedNew: false }
          : null,
        cover: initialListing.coverImage
          ? { previewUrl: initialListing.coverImage, isStagedNew: false }
          : null,
        gallery: Array.isArray(initialListing.galleryImages)
          ? initialListing.galleryImages.map((u) => ({
              previewUrl: u,
              isStagedNew: false,
            }))
          : [],
        panorama: null,
        panoramas360: Array.isArray(initialListing.panoramas_360)
          ? initialListing.panoramas_360.map((p) => ({
              id: p.id,
              label: p.label,
              item: {
                previewUrl: p.url,
                width: p.width || 2048,
                height: p.height || 1024,
                isStagedNew: false,
              },
            }))
          : [],
      });
      setYoutubeUrls(extractValidYouTubeUrls(initialListing.youtube_urls));
      setRoadDistanceAutoFilled(false);
      setExtSpecs(EMPTY_EXTENDED_SPECS);
      setTourScenes(normalizePanoramaScenes(initialListing, null));
      if (isSupabaseConfigured()) {
        void supabase
          .from('listing_real_estate_profiles')
          .select('*')
          .eq('listing_id', initialListing.id)
          .maybeSingle()
          .then(({ data }) => {
            if (!data) return;
            setExtSpecs(extendedSpecsFromProfile(data as Record<string, unknown>));
            const scenes = normalizePanoramaScenes(initialListing, data as Record<string, unknown>);
            setTourScenes(scenes);
            setMediaDraft((prev) => ({
              ...prev,
              panoramas360: scenes.map((s) => ({
                id: s.id,
                label: s.title,
                item: { previewUrl: s.image_url, width: 3072, height: 1536, isStagedNew: false },
              })),
            }));
          });
      }

      const initialBundle = createInitialVerticalBundle(initialListing);
      void hydrateVerticalProfileFromSupabase(
        supabase,
        initialListing.id,
        'real_estate',
        initialBundle
      ).then((hydrated) => {
        const re = hydrated.realEstate;
        if (re.dealType === 'sale') {
          setDealChoice('sale');
        } else if (re.dealType === 'pg_hostel') {
          setDealChoice('pg');
        } else if (re.dealType === 'lease' || re.pricePeriod === 'yearly') {
          setDealChoice('lease');
        } else {
          setDealChoice('rent');
        }
        setPropertyType(re.propertyType || 'plot_land');
        setPriceOnRequest(!re.priceInr || re.priceInr <= 0);
        setPriceInrText(re.priceInr > 0 ? String(re.priceInr) : '');
        setPricePeriod(re.pricePeriod || 'total');
        setDepositInrText(re.depositInr > 0 ? String(re.depositInr) : '');
        setIsNegotiable(re.isNegotiable);
        setAreaUnit(re.areaUnit || 'sqft');
        setAreaValueText(
          re.areaValue > 0
            ? String(re.areaValue)
            : re.areaSqft > 0
              ? String(convertSqftToUnit(re.areaSqft, re.areaUnit || 'sqft'))
              : ''
        );
        setLandAreaText(re.landAreaText || '');
        setPattaStatus(re.pattaStatus || 'verified_patta');
        setWaterSupply(re.waterSupply || '24x7');
        setRoadAccess(re.roadAccess || 'car_accessible');
        setFurnishing(re.furnishing || 'unfurnished');
        setBedroomsText(String(re.bedrooms || 0));
        setBathroomsText(String(re.bathrooms || 0));
        setPowerBackup(Boolean(re.powerBackup));
        setParkingAvailable(Boolean(re.parkingAvailable));
        setListedByRole(re.listedByRole || 'owner');
        setShowExactPin(re.showExactPin !== false);
        setContactRevealPolicy(re.contactRevealPolicy || 'direct_call');
        if (re.boundaryPolygon.length >= 3) {
          setBoundaryPolygon(re.boundaryPolygon);
        }
      });
    } else {
      setDealChoice('sale');
      setYoutubeUrls([]);
      setPropertyType('plot_land');
      setPriceOnRequest(false);
      setPriceInrText('1500000');
      setPricePeriod('total');
      setDepositInrText('');
      setIsNegotiable(true);
      setAreaUnit('sangam');
      setAreaValueText('1');
      setLandAreaText('');
      setPattaStatus('verified_patta');
      setWaterSupply('24x7');
      setRoadAccess('car_accessible');
      setFurnishing('unfurnished');
      setBedroomsText('0');
      setBathroomsText('0');
      setPowerBackup(false);
      setParkingAvailable(true);
      setListedByRole('owner');
      setTitle('');
      setShortDescription('');
      setDescription('');
      setContactPhone(user?.phone || '+91 ');
      setWhatsapp(user?.phone || '+91 ');
      setSameAsPhone(true);
      setHubId(defaultHubId || config.activeHub?.id || '');
      setLocalityId(null);
      setLocalityName('New Lamka');
      setAddress('');
      setCoordinates({
        lat: config.activeHub?.center_lat || 24.3335,
        lng: config.activeHub?.center_lng || 93.6978,
      });
      setBoundaryPolygon([]);
      setShowExactPin(true);
      setContactRevealPolicy('direct_call');
      setExtSpecs(EMPTY_EXTENDED_SPECS);
      setRoadDistanceAutoFilled(false);
      setTourScenes([]);
      setMediaDraft({
        logo: null,
        cover: null,
        gallery: [],
        panorama: null,
        panoramas360: [],
      });
    }
  }, [isOpen, mode, initialListing, defaultHubId, config.activeHub, user?.phone]);

  // Live 4-unit area conversions (Sangam <-> Sq.Ft <-> Sq.M <-> Acre)
  const numericAreaValue = useMemo(() => {
    const parsed = Number(areaValueText);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [areaValueText]);

  const normalizedAreaSqft = useMemo(
    () => convertAreaToSqft(numericAreaValue, areaUnit),
    [numericAreaValue, areaUnit]
  );

  const areaConversions = useMemo(() => {
    const sqft = normalizedAreaSqft;
    return {
      sqft: convertSqftToUnit(sqft, 'sqft'),
      sqm: convertSqftToUnit(sqft, 'sqm'),
      sangam: convertSqftToUnit(sqft, 'sangam'),
      acre: convertSqftToUnit(sqft, 'acre'),
    };
  }, [normalizedAreaSqft]);

  const polygonAreaSqm = useMemo(
    () => computeGeodesicPolygonAreaSqm(boundaryPolygon),
    [boundaryPolygon]
  );
  const polygonAreaSqft = useMemo(
    () => Math.round(polygonAreaSqm * 10.7639104),
    [polygonAreaSqm]
  );

  const numericPriceInr = useMemo(() => {
    if (priceOnRequest) return 0;
    const n = Number(String(priceInrText).replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }, [priceOnRequest, priceInrText]);

  const numericDepositInr = useMemo(() => {
    const n = Number(String(depositInrText).replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [depositInrText]);

  // Evaluate Paid-Only Publish Gate
  const publishGate = useMemo(() => {
    const nowMs = Date.now();
    const isSuperAdmin = Boolean(effectiveEnt?.is_super_admin_bypass);
    const entAny = (effectiveEnt ?? {}) as unknown as Record<string, unknown>;
    const limitsAny = (effectiveEnt?.limits ?? {}) as unknown as Record<
      string,
      unknown
    >;
    const rawMaxRe =
      typeof entAny.max_real_estate_listings === 'number'
        ? entAny.max_real_estate_listings
        : typeof limitsAny.max_real_estate_listings === 'number'
          ? limitsAny.max_real_estate_listings
          : 0;
    const maxRe = typeof rawMaxRe === 'number' ? rawMaxRe : null;
    const isUnlimitedRe =
      isSuperAdmin || maxRe === null || maxRe < 0 || maxRe >= 9999;

    // Count currently active plan-backed Real Estate properties (excluding this property & active Pay-Per passes)
    const activePlanBackedCount = existingRealEstateListings.filter((item) => {
      if (initialListing && item.id === initialListing.id) return false;
      const lifecycle = String(item.lifecycle_status || 'active');
      if (lifecycle !== 'active') return false;
      const st = String(item.status || 'draft');
      if (
        st === 'draft' ||
        st === 'archived' ||
        st === 'rejected' ||
        st === 'pending_payment'
      ) {
        return false;
      }
      const paidMs = item.paid_until ? Date.parse(item.paid_until) : NaN;
      const hasActivePayPer = Number.isFinite(paidMs) && paidMs > nowMs;
      return !hasActivePayPer;
    }).length;

    const currentPaidMs = initialListing?.paid_until
      ? Date.parse(initialListing.paid_until)
      : NaN;
    const hasActivePayPerPass =
      Number.isFinite(currentPaidMs) && currentPaidMs > nowMs;

    // New properties trust the server slot summary from the workspace header when provided.
    const hasPlanSlotAvailable =
      mode === 'create' && planPropertySlotsRemaining !== undefined
        ? isSuperAdmin || planPropertySlotsRemaining === null || planPropertySlotsRemaining > 0
        : isUnlimitedRe ||
          (typeof maxRe === 'number' && maxRe > 0 && activePlanBackedCount < maxRe);

    const hasBoundPass = Boolean(boundPass);
    const canDrawPolygonViaPlanOrPayPer = boundPass
      ? isSuperAdmin || boundPass.limits.included_features.allow_boundary_polygon === true
      : isSuperAdmin ||
      canFeature('real_estate_polygon_overlay') ||
      Boolean(entAny.real_estate_poly) ||
      hasPlanSlotAvailable ||
      hasActivePayPerPass ||
      hasUnusedReeditCredit;

    return {
      isSuperAdmin,
      isUnlimitedRe,
      maxRe: isUnlimitedRe ? null : Math.max(0, Number(maxRe ?? 0)),
      activePlanBackedCount,
      hasActivePayPerPass,
      hasUnusedReeditCredit,
      hasPlanSlotAvailable,
      hasBoundPass,
      canPublishWithoutNewPayment:
        hasPlanSlotAvailable || hasActivePayPerPass || hasUnusedReeditCredit || hasBoundPass,
      canDrawPolygonViaPlanOrPayPer,
    };
  }, [
    effectiveEnt,
    canFeature,
    existingRealEstateListings,
    initialListing,
    hasUnusedReeditCredit,
    boundPass,
    mode,
    planPropertySlotsRemaining,
  ]);

  const livePayPerQuote = useMemo(
    () =>
      calculateClientPayPerQuote(payPerConfig, {
        durationDays: payPerDurationDays,
        propertyPriceInr: numericPriceInr > 0 ? numericPriceInr : null,
        areaValue: numericAreaValue > 0 ? numericAreaValue : null,
        areaUnit,
        addonIds: [],
      }),
    [
      payPerConfig,
      payPerDurationDays,
      numericPriceInr,
      numericAreaValue,
      areaUnit,
    ]
  );

  // Validation
  const validationErrors = useMemo(() => {
    const errs: string[] = [];
    if (title.trim().length < 4) {
      errs.push('Property title must be at least 4 characters.');
    }
    if (!priceOnRequest && numericPriceInr <= 0) {
      errs.push(
        'Enter an asking price in ₹ or enable "Price on Request".'
      );
    }
    if (numericAreaValue <= 0) {
      errs.push('Enter a valid land or floor area greater than 0.');
    }
    if (!localityName.trim()) {
      errs.push('Select a locality for the property.');
    }
    const digits = contactPhone.replace(/[^0-9]/g, '');
    if (digits.length < 10) {
      errs.push('Enter a valid 10-digit contact phone number.');
    }
    if (boundPass) {
      const l = boundPass.limits;
      if (l.max_price_inr !== null && numericPriceInr > l.max_price_inr) {
        errs.push(
          `Your pass covers prices up to ${formatPassPriceCeiling(l)}. Lower the price, or buy a pass for a higher price band.`
        );
      }
      if (l.max_area_sqft !== null && normalizedAreaSqft > l.max_area_sqft) {
        errs.push(
          `Your pass covers areas up to ${formatPassAreaCeiling(l)}. Reduce the area, or buy a pass for a larger area band.`
        );
      }
    }
    return errs;
  }, [
    boundPass,
    normalizedAreaSqft,
    title,
    priceOnRequest,
    numericPriceInr,
    numericAreaValue,
    localityName,
    contactPhone,
  ]);

  const maxGalleryPhotos = useMemo(() => {
    if (effectiveEnt?.is_super_admin_bypass) return 24;
    if (boundPass) {
      const passPhotos = passMaxPhotos(boundPass.limits);
      return passPhotos === null ? 24 : passPhotos;
    }
    const entAny = (effectiveEnt ?? {}) as unknown as Record<string, unknown>;
    const raw =
      typeof entAny.max_gallery_photos === 'number'
        ? entAny.max_gallery_photos
        : effectiveEnt?.limits?.max_gallery_photos;
    if (raw === null || raw === undefined || raw < 0 || raw >= 9999) return 20;
    // Real Estate properties published via Pay-Per or Property Pack allow at least 8 photos
    return Math.max(Number(raw), 8);
  }, [effectiveEnt, boundPass]);

  const max360Panoramas = useMemo(() => {
    if (effectiveEnt?.is_super_admin_bypass) return 12;
    if (boundPass) return Math.min(12, passMax360(boundPass.limits));
    const entAny = (effectiveEnt ?? {}) as unknown as Record<string, unknown>;
    const raw =
      typeof entAny.max_360_views === 'number'
        ? entAny.max_360_views
        : getFeatureLimit('max_360_panoramas');
    if (raw < 0 || raw >= 9999) return 10;
    if (raw > 0) return raw;
    return hasActivePropertyPaidPass ? 5 : 0;
  }, [effectiveEnt, getFeatureLimit, hasActivePropertyPaidPass, boundPass]);

  const persistPropertyRecord = useCallback(
    async (targetStatus: ListingStatus): Promise<string> => {
      if (!user?.id) {
        throw new Error('Please sign in to save your property.');
      }

      const resolvedHubId = hubId || config.activeHub?.id || null;
      const bundle = createInitialVerticalBundle(initialListing || undefined);
      bundle.realEstate = {
        dealType: resolvedDealType,
        propertyType,
        priceInr: numericPriceInr,
        pricePeriod,
        depositInr: numericDepositInr,
        isNegotiable,
        areaSqft: normalizedAreaSqft,
        areaUnit,
        areaValue: numericAreaValue,
        plotAreaSqm: Math.round(normalizedAreaSqft / 10.7639104),
        landAreaText:
          landAreaText.trim() ||
          `${numericAreaValue} ${PAY_PER_AREA_UNIT_LABELS[areaUnit]}`,
        bedrooms: Math.max(0, Number(bedroomsText) || 0),
        bathrooms: Math.max(0, Number(bathroomsText) || 0),
        furnishing,
        pattaStatus,
        waterSupply,
        roadAccess,
        powerBackup,
        parkingAvailable,
        listedByRole,
        showExactPin,
        contactRevealPolicy,
        availabilityStatus:
          initialListing?.realEstateDetails?.availability === 'under_negotiation'
            ? 'under_offer'
            : 'available',
        // v40r: flats / shops / rooms never carry a fabricated land polygon
        boundaryPolygon: propertyTypeHasLand(propertyType) ? boundaryPolygon : [],
      };

      const closedPoly = toClosedGeoJsonPolygon(boundaryPolygon);

      const subcategoryLabel =
        PROPERTY_SUBTYPE_OPTIONS.find((o) => o.value === propertyType)?.label ||
        'Real Estate';

      const basePayload: Record<string, unknown> = {
        owner_id: initialListing?.ownerId || user.id,
        hub_id: resolvedHubId,
        locality_id: localityId,
        locality: localityName.trim() || 'New Lamka',
        address: address.trim() || localityName.trim() || 'Churachandpur',
        title: title.trim(),
        short_description:
          shortDescription.trim() ||
          description.trim().slice(0, 140) ||
          `${subcategoryLabel} in ${localityName}`,
        description: description.trim() || shortDescription.trim() || title.trim(),
        category: 'real_estate',
        subcategory: `${DEAL_CHOICES.find((d) => d.id === dealChoice)?.label || 'For Sale'} · ${subcategoryLabel}`,
        root_key: 'real_estate',
        listing_vertical: 'real_estate',
        is_civic_record: false,
        price: numericPriceInr > 0 ? numericPriceInr : null,
        contact_phone: contactPhone.trim(),
        whatsapp: (sameAsPhone ? contactPhone : whatsapp).trim(),
        coordinates,
        lat: coordinates.lat,
        lng: coordinates.lng,
        feature_config: {
          enquiries: true,
          shop_catalogue: false,
          restaurant_food: false,
          print_order: false,
          bookings: false,
          pick_n_drop: false,
          pos_counter: false,
          staffing: false,
        },
        status: targetStatus,
        updated_at: new Date().toISOString(),
      };

      let savedId = initialListing?.id || '';

      if (mode === 'edit' && savedId) {
        const { error } = await guardWrite(
          supabase
            .from('listings')
            .update(basePayload)
            .eq('id', savedId)
            .select(),
          'Property listing'
        );
        if (error) throw new Error(error.message);
      } else {
        const { data, error } = await guardWrite(
          supabase
            .from('listings')
            .insert({
              ...basePayload,
              lifecycle_status: 'active',
              created_at: new Date().toISOString(),
            })
            .select('id')
            .single(),
          'Property listing'
        );
        if (error || !data) {
          throw new Error(error?.message || 'Could not create property record.');
        }
        savedId = String((data as { id: string }).id);
      }

      const uploadedMedia = await uploadStagedListingMedia({
        draft: mediaDraftRef.current,
        listingId: savedId,
        hubId: resolvedHubId,
      });

      const verticalSummary = buildVerticalSummary(
        'real_estate',
        bundle,
        uploadedMedia.logoUrl || initialListing?.logo_url || null,
        contactPhone.trim()
      );

      const finalCover =
        uploadedMedia.coverImage ||
        uploadedMedia.galleryImages[0] ||
        initialListing?.coverImage ||
        null;

      const mediaUpdatePayload: Record<string, unknown> = {
        cover_image: finalCover,
        gallery_images: uploadedMedia.galleryImages,
        panoramas_360: uploadedMedia.panoramas360,
        ...(propertyYoutubeEntitled
          ? {
              youtube_urls: extractValidYouTubeUrls(
                youtubeUrls,
                maxPropertyYoutubeVideos
              ),
            }
          : {}),
        vertical_summary: verticalSummary,
        updated_at: new Date().toISOString(),
      };

      const mediaUpdateRes = await guardWrite(
        supabase
          .from('listings')
          .update(mediaUpdatePayload)
          .eq('id', savedId)
          .select(),
        'Property media & summary'
      );
      if (mediaUpdateRes.error) {
        if (/youtube_urls/i.test(mediaUpdateRes.error.message || '')) {
          delete mediaUpdatePayload.youtube_urls;
          const retryRes = await guardWrite(
            supabase
              .from('listings')
              .update(mediaUpdatePayload)
              .eq('id', savedId)
              .select(),
            'Property media & summary'
          );
          if (retryRes.error) {
            throw new Error(retryRes.error.message);
          }
        } else {
          throw new Error(mediaUpdateRes.error.message);
        }
      }

      const profileErr = await saveVerticalProfileToSupabase({
        supabase,
        listingId: savedId,
        hubId: resolvedHubId || '',
        vertical: 'real_estate',
        bundle,
        isPrivilegedOfficialRole: false,
      });
      if (profileErr) {
        throw new Error(profileErr);
      }

      // v40r: extended specs + canonical multi-scene 360° tour (staged blobs → uploaded URLs by scene id)
      const uploadedPanoById = new Map(uploadedMedia.panoramas360.map((p) => [p.id, p.url]));
      const finalTour = toPanoramaScenesJson(
        tourScenes
          .map((s) => ({ ...s, image_url: uploadedPanoById.get(s.id) || s.image_url }))
          .filter((s) => /^https?:\/\//i.test(s.image_url) || s.image_url.startsWith('/'))
      );
      const extRes = await guardWrite(
        supabase
          .from('listing_real_estate_profiles')
          .update({
            ...extendedSpecsToColumns(extSpecs, propertyType, resolvedDealType),
            panorama_scenes: finalTour,
          })
          .eq('listing_id', savedId)
          .select('listing_id'),
        'Property road, terrain & 360° tour'
      );
      if (extRes.error) {
        throw new Error(extRes.error.message);
      }

      revokeMediaDraftPreviews(mediaDraftRef.current);

      return savedId;
    },
    [
      user,
      hubId,
      config.activeHub,
      initialListing,
      resolvedDealType,
      propertyType,
      numericPriceInr,
      pricePeriod,
      numericDepositInr,
      isNegotiable,
      normalizedAreaSqft,
      areaUnit,
      numericAreaValue,
      landAreaText,
      bedroomsText,
      bathroomsText,
      furnishing,
      pattaStatus,
      waterSupply,
      roadAccess,
      powerBackup,
      parkingAvailable,
      listedByRole,
      showExactPin,
      contactRevealPolicy,
      boundaryPolygon,
      contactPhone,
      dealChoice,
      localityId,
      localityName,
      address,
      title,
      shortDescription,
      description,
      sameAsPhone,
      whatsapp,
      coordinates,
      mode,
      youtubeUrls,
      propertyYoutubeEntitled,
      maxPropertyYoutubeVideos,
      extSpecs,
      tourScenes,
    ]
  );

  const handleSaveAsDraft = async () => {
    if (!title.trim()) {
      showToast({
        type: 'error',
        message: 'Enter at least a Property Title before saving a draft.',
      });
      return;
    }
    setIsSavingDraft(true);
    setSaveError(null);
    try {
      const savedId = await persistPropertyRecord('draft');
      setIsDirty(false);
      showToast({
        type: 'success',
        message: 'Property saved as private Draft (₹0).',
      });
      await onSaved?.(savedId, 'draft');
      onClose();
    } catch (err) {
      reportSaveError(err, 'Failed to save property draft. Please try again.');
    } finally {
      setIsSavingDraft(false);
    }
  };

  const autoVerifyListings = useMemo(() => {
    const entAny = (effectiveEnt ?? {}) as unknown as Record<string, unknown>;
    const featAny = (effectiveEnt?.features ?? {}) as unknown as Record<
      string,
      unknown
    >;
    return Boolean(
      effectiveEnt?.is_super_admin_bypass ||
        entAny.auto_verify_listings ||
        featAny.auto_verify_listings
    );
  }, [effectiveEnt]);

  const handleFinalSubmit = async () => {
    setIsSubmitting(true);
    setSaveError(null);
    try {
      // v40-N1: pass-bound path — save the property, then atomically consume the pass server-side.
      if (boundPass && !publishGate.hasPlanSlotAvailable) {
        const savedId = await persistPropertyRecord('draft');
        setIsDirty(false);
        try {
          const consumed = await consumePropertySlotPass(boundPass.id, savedId);
          const nextStatus = (consumed.status === 'published'
            ? 'published'
            : 'pending_verification') as ListingStatus;
          showToast({
            type: 'success',
            message:
              nextStatus === 'published'
                ? 'Your property is live using your Property Pass.'
                : 'Property submitted using your Property Pass. It goes live once reviewed.',
          });
          await onSaved?.(savedId, nextStatus);
          onClose();
        } catch (consumeErr) {
          await onSaved?.(savedId, 'draft');
          showToast({
            type: 'error',
            message:
              consumeErr instanceof Error
                ? `Saved as a draft. ${consumeErr.message}`
                : 'Saved as a draft. We could not apply your Property Pass — please try again.',
          });
        }
        return;
      }

      if (publishGate.canPublishWithoutNewPayment) {
        const nextStatus: ListingStatus = autoVerifyListings
          ? 'published'
          : 'pending_verification';
        const savedId = await persistPropertyRecord(nextStatus);

        // If owner had an unused re-edit credit and status wasn't already transitioned from rejected, invoke submit_pay_per_order or let trigger consume it
        if (
          publishGate.hasUnusedReeditCredit &&
          !publishGate.hasPlanSlotAvailable &&
          !publishGate.hasActivePayPerPass
        ) {
          await supabase.rpc('submit_pay_per_order', {
            p_module_key: payPerModuleKey,
            p_target_table: 'listings',
            p_target_id: savedId,
            p_duration_days: 30,
            p_payment_method: 'upi',
            p_upi_utr_ref: 'REEDITCREDIT',
            p_property_price_inr: numericPriceInr > 0 ? numericPriceInr : null,
            p_area_value: numericAreaValue > 0 ? numericAreaValue : null,
            p_area_unit: areaUnit,
            p_addon_ids: [],
          });
        }

        setIsDirty(false);
        await onSaved?.(savedId, nextStatus);
        onClose();
        return;
      }

      // Paid-only path: save as draft first, then open PayPerCheckoutModal for payment at submission
      const savedId = await persistPropertyRecord('draft');
      setIsDirty(false);
      setPayPerModalTarget({
        listingId: savedId,
        title: title.trim(),
        moduleKey: payPerModuleKey,
        priceInr: numericPriceInr > 0 ? numericPriceInr : null,
        areaValue: numericAreaValue > 0 ? numericAreaValue : null,
        areaUnit,
      });
    } catch (err) {
      // Handled here so the wizard stays open with a clear inline reason (FormModal drops its success toast).
      reportSaveError(err, 'We could not submit your property. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const submitButtonLabel = useMemo(() => {
    if (boundPass && !publishGate.hasPlanSlotAvailable) {
      return 'Publish with Property Pass (Prepaid)';
    }
    if (publishGate.hasPlanSlotAvailable) {
      return autoVerifyListings
        ? 'Publish Instantly via Plan Slot (₹0)'
        : 'Submit via Plan Slot (₹0)';
    }
    if (publishGate.hasActivePayPerPass || publishGate.hasUnusedReeditCredit) {
      return 'Submit with Active Pay-Per Credit (₹0)';
    }
    return `Save & Pay to Publish (₹${livePayPerQuote.total_inr.toLocaleString('en-IN')})`;
  }, [
    publishGate.hasPlanSlotAvailable,
    publishGate.hasActivePayPerPass,
    publishGate.hasUnusedReeditCredit,
    autoVerifyListings,
    livePayPerQuote.total_inr,
    boundPass,
  ]);

  return (
    <>
      <FormModal
        isOpen={isOpen}
        title={
          mode === 'edit'
            ? `Edit Property · ${initialListing?.title || 'Real Estate'}`
            : 'Post Real Estate Property (3-Step Wizard)'
        }
        subtitle="Dedicated Real Estate wizard with live Sangam/Sq.Ft/Sq.M/Acre conversion, interactive plot boundary polygon, and paid-only publish gate."
        hints={[
          'Real Estate listings never mix with permanent shops or POS counters.',
          'Draw your plot boundary polygon in Step 2 to auto-calculate exact area in m², Sq.Ft, and Manipur Sangam.',
          'You can save an incomplete property as a private Draft for free at any time.',
        ]}
        isDirty={isDirty}
        isValid={validationErrors.length === 0}
        validationSummary={validationErrors}
        submitLabel={submitButtonLabel}
        confirmSubmitTitle={
          publishGate.canPublishWithoutNewPayment
            ? 'Submit Property for Verification?'
            : 'Save Property & Proceed to Pay-Per Checkout?'
        }
        confirmSubmitDescription={
          publishGate.canPublishWithoutNewPayment
            ? 'Your property will be submitted using your active Plan/Add-On slot or Pay-Per credit at ₹0 extra charge.'
            : `Real Estate is strictly paid-only. Your property will be saved and you will complete the ₹${livePayPerQuote.total_inr.toLocaleString('en-IN')} (${payPerDurationDays}-day) Pay-Per pass checkout.`
        }
        confirmSubmitImpact={[
          `Property: ${title.trim() || 'Untitled Property'}`,
          `Deal: ${DEAL_CHOICES.find((d) => d.id === dealChoice)?.label} · ${
             priceOnRequest
              ? 'Price on Request'
              : formatIndianPropertyPrice(numericPriceInr)
          }`,
          `Area: ${numericAreaValue || 0} ${PAY_PER_AREA_UNIT_LABELS[areaUnit]} (${areaConversions.sqft.toLocaleString('en-IN')} sq.ft)`,
        ]}
        isSubmitting={isSubmitting}
        maxWidthClassName="max-w-3xl"
        onSubmit={handleFinalSubmit}
        onClose={onClose}
        successToastMessage={
          publishGate.canPublishWithoutNewPayment && !boundPass
            ? 'Property submitted successfully.'
            : false
        }
      >
        <div className="space-y-5">
          {saveError ? (
            <div
              ref={saveErrorRef}
              role="alert"
              data-testid="property-save-error-banner"
              className="flex items-start gap-2.5 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-semibold leading-relaxed text-rose-700 dark:text-rose-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="flex-1">{saveError}</p>
              <button
                type="button"
                onClick={() => setSaveError(null)}
                aria-label="Dismiss save error"
                className="-my-2 -mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl hover:bg-rose-500/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : null}
          {boundPass ? (
            <div
              className="flex items-start gap-2.5 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5"
              data-testid="property-pass-strip"
            >
              <Ticket className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" />
              <p className="text-xs font-semibold leading-relaxed text-emerald-900 dark:text-emerald-100">
                {describePropertyPassStrip(boundPass)}
              </p>
            </div>
          ) : null}

          {/* Top 3-Step Navigation Bar + Free Draft Action */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 p-2">
            <div className="flex flex-1 items-center gap-1.5 overflow-x-auto no-scrollbar">
              {STEP_TABS.map((step) => {
                const active = activeStep === step.id;
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => setActiveStep(step.id)}
                    data-testid={`property-wizard-step-${step.id}`}
                    className={`inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl px-3 text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                        : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    {step.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={isSavingDraft || isSubmitting}
              onClick={() => void handleSaveAsDraft()}
              data-testid="property-save-draft-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-50 cursor-pointer"
            >
              {isSavingDraft ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              <span>Save Draft (Free)</span>
            </button>
          </div>

          {/* STEP 1: DEAL & SPECS */}
          {activeStep === 'deal_specs' && (
            <div className="space-y-4">
              {/* Deal Type 4-Button Pill Selector */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <label className="block text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Deal Type *
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {DEAL_CHOICES.map((choice) => {
                    const active = dealChoice === choice.id;
                    const allowed = isDealChoiceAllowed(choice.id);
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        disabled={!allowed}
                        aria-disabled={!allowed}
                        title={
                          allowed
                            ? undefined
                            : passDealType === 'sale'
                              ? 'Your Property Pass is for a property For Sale.'
                              : 'Your Property Pass is for a rental property.'
                        }
                        onClick={() => {
                          if (!allowed) return;
                          setDealChoice(choice.id);
                          setPricePeriod(choice.defaultPeriod);
                          setIsDirty(true);
                        }}
                        className={`inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border px-3 text-xs font-bold transition-colors ${
                          active
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] cursor-pointer'
                            : allowed
                              ? 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] opacity-60 cursor-not-allowed'
                        }`}
                      >
                        {!allowed ? <Lock className="h-3 w-3" /> : null}
                        {choice.label}
                      </button>
                    );
                  })}
                </div>
                {passDealType ? (
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Deal type is locked to your Property Pass (
                    {passDealType === 'sale' ? 'For Sale' : 'Rent, Lease or PG'}).
                  </p>
                ) : null}

                {/* Property Sub-Type & Listed By Role */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <CustomSelectModal
                    label="Property Sub-Type *"
                    options={PROPERTY_SUBTYPE_OPTIONS.map((o) => ({
                      value: o.value,
                      label: o.label,
                    }))}
                    value={propertyType}
                    onChange={(val) => {
                      setPropertyType(val as RealEstatePropertyType);
                      setIsDirty(true);
                    }}
                  />

                  <CustomSelectModal
                    label="Listed By *"
                    options={LISTED_BY_OPTIONS.map((o) => ({
                      value: o.value,
                      label: o.label,
                    }))}
                    value={listedByRole}
                    onChange={(val) => {
                      setListedByRole(val as RealEstateListedByRole);
                      setIsDirty(true);
                    }}
                  />
                </div>
              </div>

              {/* Price, Price on Request, Deposit & Negotiable */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Pricing &amp; Terms *
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPriceOnRequest((prev) => !prev);
                        setIsDirty(true);
                      }}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold cursor-pointer ${
                        priceOnRequest
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      <span>Price on Request</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsNegotiable((prev) => !prev);
                        setIsDirty(true);
                      }}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold cursor-pointer ${
                        isNegotiable
                          ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      <span>{isNegotiable ? 'Negotiable ✓' : 'Fixed Price'}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                      {dealChoice === 'sale'
                        ? 'Total Asking Price (₹)'
                        : dealChoice === 'lease'
                          ? 'Annual Lease Amount (₹)'
                          : 'Monthly Rent (₹)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      disabled={priceOnRequest}
                      value={priceOnRequest ? '' : priceInrText}
                      onChange={(e) => {
                        setPriceInrText(e.target.value);
                        setIsDirty(true);
                      }}
                      onBlur={() =>
                        setTouchedFields((p) => ({ ...p, price: true }))
                      }
                      placeholder={
                        priceOnRequest ? 'Price on Request enabled' : 'e.g. 1500000'
                      }
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-sm font-semibold text-[var(--ps-text)] disabled:opacity-50"
                    />
                    <p className="mt-1 text-[11px] font-semibold text-[var(--ps-accent)]">
                      {priceOnRequest
                        ? 'Displayed publicly as "Price on Request"'
                        : `Formatted: ${formatIndianPropertyPrice(numericPriceInr)}`}
                    </p>
                  </div>

                  {dealChoice !== 'sale' && (
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                        Security Deposit / Advance (₹, Optional)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={depositInrText}
                        onChange={(e) => {
                          setDepositInrText(e.target.value);
                          setIsDirty(true);
                        }}
                        placeholder="e.g. 30000"
                        className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-sm font-semibold text-[var(--ps-text)]"
                      />
                      {numericDepositInr > 0 && (
                        <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                          Deposit: {formatIndianPropertyPrice(numericDepositInr)}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Area Input with Live Sangam <-> Sq.Ft <-> Sq.M <-> Acre Converter */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <label className="block text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Land / Floor Area &amp; Live Unit Converter *
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                      Area Value *
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={areaValueText}
                      onChange={(e) => {
                        setAreaValueText(e.target.value);
                        setIsDirty(true);
                      }}
                      onBlur={() =>
                        setTouchedFields((p) => ({ ...p, area: true }))
                      }
                      placeholder="e.g. 1.5"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-sm font-semibold text-[var(--ps-text)]"
                    />
                  </div>

                  <CustomSelectModal
                    label="Unit *"
                    options={(
                      Object.keys(PAY_PER_AREA_UNIT_LABELS) as PayPerAreaUnit[]
                    ).map((u) => ({
                      value: u,
                      label: PAY_PER_AREA_UNIT_LABELS[u],
                    }))}
                    value={areaUnit}
                    onChange={(val) => {
                      const nextUnit = val as PayPerAreaUnit;
                      const converted = convertSqftToUnit(
                        normalizedAreaSqft,
                        nextUnit
                      );
                      setAreaUnit(nextUnit);
                      if (converted > 0) setAreaValueText(String(converted));
                      setIsDirty(true);
                    }}
                  />

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                      Dimensions / Frontage Note
                    </label>
                    <input
                      type="text"
                      value={landAreaText}
                      onChange={(e) => {
                        setLandAreaText(e.target.value);
                        setIsDirty(true);
                      }}
                      placeholder="e.g. 40ft × 60ft road frontage"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs text-[var(--ps-text)]"
                    />
                  </div>
                </div>

                {/* Live 4-Unit Conversion Pills */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setAreaValueText(String(areaConversions.sangam));
                      setAreaUnit('sangam');
                    }}
                    className={`min-h-[44px] rounded-lg border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                      areaUnit === 'sangam'
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                    }`}
                  >
                    <div className="text-[10px] font-semibold uppercase text-[var(--ps-text-muted)]">
                      Sangam (Manipur)
                    </div>
                    <div className="font-bold">
                      {areaConversions.sangam.toLocaleString('en-IN')}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAreaValueText(String(areaConversions.sqft));
                      setAreaUnit('sqft');
                    }}
                    className={`min-h-[44px] rounded-lg border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                      areaUnit === 'sqft'
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                    }`}
                  >
                    <div className="text-[10px] font-semibold uppercase text-[var(--ps-text-muted)]">
                      Sq.Ft
                    </div>
                    <div className="font-bold">
                      {areaConversions.sqft.toLocaleString('en-IN')}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAreaValueText(String(areaConversions.sqm));
                      setAreaUnit('sqm');
                    }}
                    className={`min-h-[44px] rounded-lg border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                      areaUnit === 'sqm'
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                    }`}
                  >
                    <div className="text-[10px] font-semibold uppercase text-[var(--ps-text-muted)]">
                      Sq.M (m²)
                    </div>
                    <div className="font-bold">
                      {areaConversions.sqm.toLocaleString('en-IN')}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAreaValueText(String(areaConversions.acre));
                      setAreaUnit('acre');
                    }}
                    className={`min-h-[44px] rounded-lg border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                      areaUnit === 'acre'
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                    }`}
                  >
                    <div className="text-[10px] font-semibold uppercase text-[var(--ps-text-muted)]">
                      Acre
                    </div>
                    <div className="font-bold">
                      {areaConversions.acre.toLocaleString('en-IN')}
                    </div>
                  </button>
                </div>
              </div>

              {/* Patta, Water, Road, Power, Parking, Furnishing */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <label className="block text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Patta, Utilities &amp; Property Specs
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <CustomSelectModal
                    label="Patta / Document Status"
                    options={PATTA_STATUS_OPTIONS.map((o) => ({
                      value: o.value,
                      label: o.label,
                    }))}
                    value={pattaStatus}
                    onChange={(val) => {
                      setPattaStatus(val as PattaStatus);
                      setIsDirty(true);
                    }}
                  />

                  <CustomSelectModal
                    label="Road Access"
                    options={ROAD_OPTIONS.map((o) => ({
                      value: o.value,
                      label: o.label,
                    }))}
                    value={roadAccess}
                    onChange={(val) => {
                      setRoadAccess(val as RoadAccessType);
                      setIsDirty(true);
                    }}
                  />

                  <CustomSelectModal
                    label="Water Supply"
                    options={WATER_OPTIONS.map((o) => ({
                      value: o.value,
                      label: o.label,
                    }))}
                    value={waterSupply}
                    onChange={(val) => {
                      setWaterSupply(val as WaterSupplyType);
                      setIsDirty(true);
                    }}
                  />

                  <CustomSelectModal
                    label="Furnishing"
                    options={FURNISHING_OPTIONS.map((o) => ({
                      value: o.value,
                      label: o.label,
                    }))}
                    value={furnishing}
                    onChange={(val) => {
                      setFurnishing(val as RealEstateFurnishing);
                      setIsDirty(true);
                    }}
                  />
                </div>

                {propertyType !== 'plot_land' && (
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                        Bedrooms (BHK)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        value={bedroomsText}
                        onChange={(e) => {
                          setBedroomsText(e.target.value);
                          setIsDirty(true);
                        }}
                        className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                        Bathrooms
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        value={bathroomsText}
                        onChange={(e) => {
                          setBathroomsText(e.target.value);
                          setIsDirty(true);
                        }}
                        className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)]"
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setParkingAvailable((p) => !p);
                      setIsDirty(true);
                    }}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold cursor-pointer ${
                      parkingAvailable
                        ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    <span>
                      {parkingAvailable ? 'Parking Available ✓' : 'No Dedicated Parking'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPowerBackup((p) => !p);
                      setIsDirty(true);
                    }}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold cursor-pointer ${
                      powerBackup
                        ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    <span>
                      {powerBackup ? 'Power Backup / Inverter ✓' : 'Standard Grid Power'}
                    </span>
                  </button>
                </div>
              </div>

              {/* v40r: Road & Access · Terrain/Legal/Utilities · Rental/PG (conditional) */}
              <PropertyExtendedSpecsBlocks
                specs={extSpecs}
                onChange={(next) => {
                  setExtSpecs(next);
                  if (next.mainRoadDistanceM !== extSpecs.mainRoadDistanceM) setRoadDistanceAutoFilled(false);
                  setIsDirty(true);
                }}
                propertyType={propertyType}
                dealType={resolvedDealType}
                roadDistanceAutoFilled={roadDistanceAutoFilled}
              />

              {/* Property Title, Description & Contact Phone */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <label className="block text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Title, Description &amp; Contact *
                </label>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                    Property Title *
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      setIsDirty(true);
                    }}
                    onBlur={() =>
                      setTouchedFields((p) => ({ ...p, title: true }))
                    }
                    placeholder="e.g. 1.5 Sangam Residential Plot near New Lamka College"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-sm font-semibold text-[var(--ps-text)]"
                  />
                  {touchedFields.title && title.trim().length < 4 && (
                    <p className="mt-1 text-xs font-semibold text-rose-600 dark:text-rose-400">
                      Property title must be at least 4 characters.
                    </p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                    Short Highlight Line
                  </label>
                  <input
                    type="text"
                    value={shortDescription}
                    onChange={(e) => {
                      setShortDescription(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="e.g. Direct car road touch, clear Patta, immediate registration"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs text-[var(--ps-text)]"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                    Full Property Description
                  </label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="Describe landmarks, boundary details, water source, or lease terms..."
                    className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 text-xs text-[var(--ps-text)]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                      Contact Phone *
                    </label>
                    <PhoneInputWithCountry
                      value={contactPhone}
                      onChange={(val) => {
                        setContactPhone(val);
                        if (sameAsPhone) setWhatsapp(val);
                        setIsDirty(true);
                      }}
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-xs font-semibold text-[var(--ps-text)]">
                        WhatsApp Number
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !sameAsPhone;
                          setSameAsPhone(next);
                          if (next) setWhatsapp(contactPhone);
                        }}
                        className="text-[11px] font-bold text-[var(--ps-accent)] cursor-pointer"
                      >
                        {sameAsPhone ? 'Same as Phone ✓' : 'Use Same as Phone'}
                      </button>
                    </div>
                    <PhoneInputWithCountry
                      value={sameAsPhone ? contactPhone : whatsapp}
                      disabled={sameAsPhone}
                      onChange={(val) => {
                        setWhatsapp(val);
                        setIsDirty(true);
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setActiveStep('pin_polygon')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                >
                  <span>Next: Pin, Polygon &amp; Privacy</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: PIN, PLOT POLYGON & PRIVACY */}
          {activeStep === 'pin_polygon' && (
            <div className="space-y-4">
              {/* Hub, Locality & Street/Landmark */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <label className="block text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Hub, Locality &amp; Landmark *
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <CustomSelectModal
                    label="Service Hub"
                    options={config.hubs.map((h) => ({
                      value: h.id,
                      label: h.name,
                    }))}
                    value={hubId}
                    onChange={(val) => {
                      setHubId(val);
                      setIsDirty(true);
                    }}
                  />

                  <div>
                    <LocalityTreeSelect
                      label="Locality / Area *"
                      testId="property-locality-select"
                      hubId={hubId || config.activeHub?.id || null}
                      value={localityName}
                      onChange={(val, node) => {
                        setLocalityId(node?.id || null);
                        setLocalityName(node?.display_name || val);
                        setIsDirty(true);
                        const resolved = resolveLocalityCoordinates(
                          node || val,
                          config.localities,
                          config.activeHub
                        );
                        if (resolved) {
                          setCoordinates({
                            lat: resolved.lat,
                            lng: resolved.lng,
                          });
                        }
                      }}
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                    Street / Landmark / Approach Directions
                  </label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => {
                      setAddress(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="e.g. Opposite Rayburn College Gate 2, New Lamka"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs text-[var(--ps-text)]"
                  />
                </div>
              </div>

              {/* MapCoordinatePicker with Plot Boundary Polygon Drawer */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Pin &amp; Plot Boundary Polygon
                    </h3>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Place the pin at your property entrance and draw the plot boundary polygon to auto-calculate area.
                    </p>
                  </div>
                  {polygonAreaSqm > 0 && propertyTypeHasLand(propertyType) && (
                    <button
                      type="button"
                      onClick={() => {
                        const converted = convertSqftToUnit(
                          polygonAreaSqft,
                          areaUnit
                        );
                        setAreaValueText(String(converted));
                        setIsDirty(true);
                        showToast({
                          type: 'success',
                          message: `Synced polygon area (${converted} ${PAY_PER_AREA_UNIT_LABELS[areaUnit]}) to Property Specs.`,
                        });
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                    >
                      <Compass className="h-3.5 w-3.5" />
                      <span>
                        Apply Polygon Area ({polygonAreaSqft.toLocaleString('en-IN')}{' '}
                        sq.ft)
                      </span>
                    </button>
                  )}
                </div>

                <MapCoordinatePicker
                  mode={
                    publishGate.canDrawPolygonViaPlanOrPayPer && propertyTypeHasLand(propertyType)
                      ? 'polygon'
                      : 'point'
                  }
                  listingVertical="real_estate"
                  hasAssociatedPlot={propertyTypeHasLand(propertyType)}
                  snapExcludeListingId={initialListing?.id ?? null}
                  onMeasureMainRoad={(meters) => {
                    setExtSpecs((prev) => ({ ...prev, mainRoadDistanceM: Math.round(meters) }));
                    setRoadDistanceAutoFilled(true);
                    setIsDirty(true);
                    showToast({
                      type: 'success',
                      message: `Main road distance set to ${Math.round(meters)} m in Step 1 → Road & Access.`,
                    });
                  }}
                  coordinates={coordinates}
                  onChangeCoordinates={(nextPt) => {
                    setCoordinates(nextPt);
                    setIsDirty(true);
                  }}
                  boundaryPolygon={boundaryPolygon}
                  onChangeBoundaryPolygon={(nextPoly) => {
                    setBoundaryPolygon(nextPoly);
                    setIsDirty(true);
                  }}
                  showExactPin={showExactPin}
                  onChangeShowExactPin={(next) => {
                    setShowExactPin(next);
                    setIsDirty(true);
                  }}
                />
              </div>

              {/* Privacy & Contact Reveal Controls */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <label className="block text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Map Privacy &amp; Contact Reveal Policy
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Exact Pin vs Approximate Halo */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-[var(--ps-text)]">
                      Map Location Display
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowExactPin(true);
                        setIsDirty(true);
                      }}
                      className={`flex min-h-[52px] w-full items-start gap-2.5 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                        showExactPin
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                      }`}
                    >
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                      <div>
                        <div className="text-xs font-bold text-[var(--ps-text)]">
                          Exact Pin &amp; Polygon
                        </div>
                        <div className="text-[11px] text-[var(--ps-text-muted)]">
                          Show exact plot boundary and pin on `/explore` map
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowExactPin(false);
                        setIsDirty(true);
                      }}
                      className={`flex min-h-[52px] w-full items-start gap-2.5 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                        !showExactPin
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                      }`}
                    >
                      <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                      <div>
                        <div className="text-xs font-bold text-[var(--ps-text)]">
                          Approximate Neighborhood Halo
                        </div>
                        <div className="text-[11px] text-[var(--ps-text-muted)]">
                          Hide exact plot pin until buyer books a site visit
                        </div>
                      </div>
                    </button>
                  </div>

                  {/* Direct Call vs Reveal After Site Visit Approval */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-[var(--ps-text)]">
                      Buyer Phone Reveal Policy
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setContactRevealPolicy('direct_call');
                        setIsDirty(true);
                      }}
                      className={`flex min-h-[52px] w-full items-start gap-2.5 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                        contactRevealPolicy === 'direct_call'
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                      }`}
                    >
                      <PhoneCall className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                      <div>
                        <div className="text-xs font-bold text-[var(--ps-text)]">
                          Direct Call &amp; WhatsApp
                        </div>
                        <div className="text-[11px] text-[var(--ps-text-muted)]">
                          Buyers can call or WhatsApp you immediately
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setContactRevealPolicy('after_visit_accept');
                        setIsDirty(true);
                      }}
                      className={`flex min-h-[52px] w-full items-start gap-2.5 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                        contactRevealPolicy === 'after_visit_accept'
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                      }`}
                    >
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                      <div>
                        <div className="text-xs font-bold text-[var(--ps-text)]">
                          Reveal Phone After Site Visit Approval
                        </div>
                        <div className="text-[11px] text-[var(--ps-text-muted)]">
                          Keep phone private until you accept a site visit request
                        </div>
                      </div>
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setActiveStep('deal_specs')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Back: Deal &amp; Specs</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveStep('photos_publish')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                >
                  <span>Next: Photos &amp; Publish Gate</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: PHOTOS & PAID PUBLISH GATE */}
          {activeStep === 'photos_publish' && (
            <div className="space-y-4">
              {/* Staged Media Editor (Zero Storage Upload Until Confirmed Submit) */}
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
                <ListingMediaEditor
                  draft={mediaDraft}
                  onChange={(next) => {
                    setMediaDraft(next);
                    setIsDirty(true);
                  }}
                  maxMediaLimit={maxGalleryPhotos}
                  max360Limit={max360Panoramas}
                  showPanoramaSection={false}
                  listingTitle={title}
                />

                {/* v40r: CloudPano-style multi-scene 360° Virtual Tour (staged; uploads on submit) */}
                {max360Panoramas > 0 && (
                  <div
                    className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5"
                    data-testid="property-tour-card"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-300">
                        <View className="h-5 w-5" aria-hidden />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[var(--ps-text)]">360° Virtual Tour</p>
                        <p className="text-xs text-[var(--ps-text-muted)]">
                          {tourScenes.length > 0
                            ? `${tourScenes.length}/${max360Panoramas} scenes · ${tourScenes.reduce((n, s) => n + s.hotspots.length, 0)} clickable hotspots`
                            : `Up to ${max360Panoramas} linked 360° scenes with walk-through portals.`}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsTourEditorOpen(true)}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-sm font-bold text-[var(--btn-primary-fg,var(--ps-accent-fg))]"
                      data-testid="open-tour-editor"
                    >
                      {tourScenes.length > 0 ? 'Edit Tour & Hotspots' : 'Build 360° Tour'}
                    </button>
                  </div>
                )}
                {isTourEditorOpen && (
                  <VirtualTourEditorModal
                    isOpen={isTourEditorOpen}
                    onClose={() => setIsTourEditorOpen(false)}
                    maxScenes={max360Panoramas}
                    listingTitle={title}
                    value={{
                      scenes: tourScenes,
                      staged: (mediaDraft.panoramas360 || []).filter((v) => tourScenes.some((s) => s.id === v.id)),
                    }}
                    onApply={(next: VirtualTourDraft) => {
                      setTourScenes(next.scenes);
                      setMediaDraft((prev) => ({ ...prev, panoramas360: next.staged }));
                      setIsDirty(true);
                    }}
                  />
                )}
                <div className="mt-4">
                  <YouTubeUrlInputSection
                    mode="multi"
                    urls={youtubeUrls}
                    onChange={(nextUrls) => {
                      setYoutubeUrls(nextUrls);
                      setIsDirty(true);
                    }}
                    maxVideos={maxPropertyYoutubeVideos}
                    entitled={propertyYoutubeEntitled}
                    entitlementLoading={entLoading}
                    disabled={isSubmitting || isSavingDraft}
                  />
                </div>
              </div>

              {/* PAID-ONLY PUBLISH GATE (Strictly 0 Free Real Estate Slots) */}
              <div
                data-testid="property-paid-publish-gate"
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[var(--ps-text)]">
                      Real Estate Publish Gate (Paid-Only Vertical)
                    </h3>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      Permanent business storefronts include 1 Free slot, while Real Estate requires an active Plan/Property Pack slot or an Item Pay-Per Pass.
                    </p>
                  </div>
                </div>

                {publishGate.hasBoundPass && !publishGate.hasPlanSlotAvailable && boundPass ? (
                  <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 flex items-start gap-3">
                    <Ticket className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                    <div className="space-y-1">
                      <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                        Property Pass Ready — Already Paid
                      </div>
                      <p className="text-xs text-emerald-800/90 dark:text-emerald-300/90">
                        Submitting uses your pass and starts your {boundPass.limits.duration_days}-day listing period.
                        Keep the price within {formatPassPriceCeiling(boundPass.limits)} and the area within{' '}
                        {formatPassAreaCeiling(boundPass.limits)}.
                      </p>
                    </div>
                  </div>
                ) : publishGate.hasPlanSlotAvailable ? (
                  <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 flex items-start gap-3">
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                    <div className="space-y-1">
                      <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                        Included in Plan ({publishGate.activePlanBackedCount} /{' '}
                        {publishGate.isUnlimitedRe
                          ? 'Unlimited'
                          : publishGate.maxRe}{' '}
                        property slots used)
                      </div>
                      <p className="text-xs text-emerald-800/90 dark:text-emerald-300/90">
                        Your active subscription or Property Pack Add-On covers this property at ₹0 extra cost. Marking a property Sold/Rented immediately frees its slot for your next property.
                      </p>
                    </div>
                  </div>
                ) : publishGate.hasActivePayPerPass ||
                  publishGate.hasUnusedReeditCredit ? (
                  <div className="rounded-2xl border border-sky-500/40 bg-sky-500/10 p-4 flex items-start gap-3">
                    <Ticket className="h-5 w-5 shrink-0 text-sky-600 dark:text-sky-400 mt-0.5" />
                    <div className="space-y-1">
                      <div className="text-xs font-bold text-sky-900 dark:text-sky-200">
                        Pay-Per Credit Active — No Extra Charge (₹0)
                      </div>
                      <p className="text-xs text-sky-800/90 dark:text-sky-300/90">
                        {publishGate.hasUnusedReeditCredit
                          ? 'Your previous Pay-Per payment was preserved after review feedback. Submit your updated property for free without paying twice.'
                          : 'This property already holds an active Pay-Per pass.'}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {/* Option 1: Pay-Per Publish (Pay at Submission) */}
                    <div className="rounded-2xl border-2 border-[var(--ps-accent)] bg-[var(--ps-bg)] p-4 flex flex-col justify-between space-y-3">
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ps-accent)]/15 px-2.5 py-1 text-[11px] font-bold text-[var(--ps-accent)]">
                            <Ticket className="h-3.5 w-3.5" />
                            Option 1 · Single Property Pass
                          </span>
                          <span className="text-base font-extrabold text-[var(--ps-text)]">
                            ₹{livePayPerQuote.total_inr.toLocaleString('en-IN')}
                          </span>
                        </div>

                        <div className="text-xs font-bold text-[var(--ps-text)]">
                          Pay-Per Publish (Pay at Submission)
                        </div>

                        {/* Duration Selector (30d / 60d / 90d) */}
                        <div className="flex items-center gap-1.5">
                          {[30, 60, 90].map((days) => {
                            const active = payPerDurationDays === days;
                            return (
                              <button
                                key={days}
                                type="button"
                                onClick={() => setPayPerDurationDays(days)}
                                className={`min-h-[38px] flex-1 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                                  active
                                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                }`}
                              >
                                {days} Days
                              </button>
                            );
                          })}
                        </div>

                        {/* Live Itemized Breakdown */}
                        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 space-y-1 text-[11px]">
                          <div className="flex justify-between text-[var(--ps-text-muted)]">
                            <span>
                              Base ({livePayPerQuote.duration_slab_label || `${payPerDurationDays} Days`})
                            </span>
                            <span className="font-semibold text-[var(--ps-text)]">
                              ₹{livePayPerQuote.base_slab_inr.toLocaleString('en-IN')}
                            </span>
                          </div>
                          {livePayPerQuote.price_band_inr > 0 && (
                            <div className="flex justify-between text-[var(--ps-text-muted)]">
                              <span>
                                Price Band ({livePayPerQuote.price_band_label})
                              </span>
                              <span className="font-semibold text-[var(--ps-text)]">
                                +₹
                                {livePayPerQuote.price_band_inr.toLocaleString(
                                  'en-IN'
                                )}
                              </span>
                            </div>
                          )}
                          {livePayPerQuote.area_band_inr > 0 && (
                            <div className="flex justify-between text-[var(--ps-text-muted)]">
                              <span>
                                Area Band ({livePayPerQuote.area_band_label})
                              </span>
                              <span className="font-semibold text-[var(--ps-text)]">
                                +₹
                                {livePayPerQuote.area_band_inr.toLocaleString(
                                  'en-IN'
                                )}
                              </span>
                            </div>
                          )}
                          <div className="border-t border-[var(--ps-border)] pt-1 flex justify-between font-bold text-[var(--ps-text)]">
                            <span>Total Pay-Per Fee</span>
                            <span>
                              ₹{livePayPerQuote.total_inr.toLocaleString('en-IN')}
                            </span>
                          </div>
                        </div>

                        <p className="text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
                          <strong className="text-[var(--ps-text)]">
                            Fair Rejection Guarantee:
                          </strong>{' '}
                          If changes are requested or rejected during review, your payment stays credited for re-submission or refund.
                        </p>
                      </div>
                    </div>

                    {/* Option 2: Get Property Pack (+5) or Agent Pro */}
                    <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 flex flex-col justify-between space-y-3">
                      <div className="space-y-2">
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                          <Sparkles className="h-3.5 w-3.5" />
                          Option 2 · Stackable Add-On or Plan
                        </span>
                        <div className="text-xs font-bold text-[var(--ps-text)]">
                          Property Pack (+5 Slots · ₹399/mo) or Agent Pro (15 Slots)
                        </div>
                        <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                          Posting multiple properties? Stack the{' '}
                          <strong>Property Pack (+5 Real Estate Slots)</strong>{' '}
                          onto your current account or upgrade to{' '}
                          <strong>Agent Pro</strong>. Reusable slots free up immediately whenever a property is marked Sold or Rented.
                        </p>
                      </div>

                      <div className="space-y-2 pt-2">
                        <Link
                          href="/pricing?focus=addons"
                          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 px-4 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/20"
                        >
                          <CreditCard className="h-4 w-4" />
                          <span>Get Property Pack (+5) or Agent Pro →</span>
                        </Link>
                        <button
                          type="button"
                          onClick={() => void handleSaveAsDraft()}
                          disabled={isSavingDraft}
                          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                        >
                          <Save className="h-3.5 w-3.5" />
                          <span>Save as Private Draft First (₹0)</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setActiveStep('pin_polygon')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Back: Pin &amp; Polygon</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </FormModal>

      {/* Pay-Per Checkout Modal at Submission */}
      {payPerModalTarget && (
        <PayPerCheckoutModal
          open={Boolean(payPerModalTarget)}
          onClose={() => {
            const savedId = payPerModalTarget.listingId;
            setPayPerModalTarget(null);
            showToast({
              type: 'info',
              message:
                'Property saved as Draft. Complete Pay-Per checkout anytime from your Properties tab to publish.',
            });
            void onSaved?.(savedId, 'draft');
            onClose();
          }}
          moduleKey={payPerModalTarget.moduleKey}
          targetTable="listings"
          targetId={payPerModalTarget.listingId}
          targetTitle={payPerModalTarget.title}
          initialPropertyPriceInr={payPerModalTarget.priceInr}
          initialAreaValue={payPerModalTarget.areaValue}
          initialAreaUnit={payPerModalTarget.areaUnit}
          onSuccess={async (payload) => {
            const savedId = payPerModalTarget.listingId;
            setPayPerModalTarget(null);
            showToast({
              type: 'success',
              message: `Submitted ₹${payload.amountInr} Pay-Per pass (${payload.durationDays} days). Your property is now queued for verification.`,
            });
            await onSaved?.(savedId, 'pending_verification');
            onClose();
          }}
        />
      )}
    </>
  );
}

export default PropertyEditorModal;
