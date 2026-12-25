'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useHydrated } from '@/hooks/useHydrated';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Crown,
  ExternalLink,
  ImagePlus,
  Link2,
  Lock,
  MapPin,
  Megaphone,
  ShieldCheck,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {
  buildTiptapDocFromPlainText,
  sanitizeBulletinHref,
  type TiptapDoc,
  type TiptapNode,
} from '@/components/bulletin/BulletinContentRenderer';
import { YouTubeFacadePlayer } from '@/components/media/YouTubeFacadePlayer';
import { normalizeYouTubeUrl, parseYouTubeVideoId } from '@/lib/media/youtube';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { PayPerCheckoutModal } from '@/components/monetization/PayPerCheckoutModal';
import { UniversalPaymentModal } from '@/components/payments/UniversalPaymentModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { FormModal } from '@/components/ui/FormModal';
import {
  LocalityCombobox,
  type LocalitySelection,
} from '@/components/ui/LocalityCombobox';
import {
  PhoneInput,
  isValidCountryPhone,
  normalizePhoneToE164,
} from '@/components/ui/PhoneInput';
import { CHURACHANDPUR_FALLBACK_CENTER } from '@/lib/maps/coordinates';
import {
  useStagedMedia,
  uploadFileViaMediaApi,
} from '@/hooks/useStagedMedia';
import type { PaymentIntentRecord } from '@/lib/payments/types';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { useAuth } from '@/lib/auth';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import type { LatLngPoint } from '@/lib/types';
import {
  bindEntityMedia,
  mediaStoragePathFromPublicUrl,
} from '@/lib/supabase/storage';
import { guardWrite } from '@/lib/supabase/write-guard';

const HUB_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BulletinCategoryValue =
  | 'announcement'
  | 'job'
  | 'event'
  | 'advertisement'
  | 'notice';

export interface EditableBulletinRecord {
  id: string;
  title: string;
  category: BulletinCategoryValue | string;
  content_json?: TiptapDoc | Record<string, unknown> | string | null;
  excerpt?: string | null;
  image_urls?: string[] | null;
  youtube_video_id?: string | null;
  contact_channels?: {
    phone?: string;
    whatsapp?: string;
    email?: string;
    website?: string;
    venue?: {
      label?: string;
      lat?: number;
      lng?: number;
    };
  } | null;
  linked_listing_id?: string | null;
  expires_at?: string | null;
  paid_until?: string | null;
  status?: string;
  venue_label?: string | null;
  venue_lat?: number | null;
  venue_lng?: number | null;
}

/** v40-P2 (D-16): `civic_institution_free` cap — 12 notices / month, 8 live, 4 images each. */
export const CIVIC_MONTHLY_NOTICE_CAP = 12;
export const CIVIC_ACTIVE_NOTICE_CAP = 8;
export const CIVIC_MAX_IMAGES_PER_NOTICE = 4;

export interface PrelinkedCivicInstitution {
  id: string;
  title: string;
  locality?: string | null;
  departmentType?: string | null;
  isPrivilegedDirectPost?: boolean;
}

export interface BulletinComposerModalProps {
  isOpen?: boolean;
  open?: boolean;
  onClose: () => void;
  onPublished?: () => void;
  initialMode?: 'compose' | 'plans';
  workspaceMode?: 'advertiser' | 'owner' | 'staff';
  editingBulletin?: EditableBulletinRecord | null;
  prelinkedCivicInstitution?: PrelinkedCivicInstitution | null;
}

interface SubscriptionPlanRow {
  id: string;
  slug: string;
  name: string;
  title?: string | null;
  tagline: string | null;
  info?: string | null;
  price_inr: number;
  max_active_bulletins: number;
  max_monthly_posts: number;
  monthly_bulletin_posts?: number;
  max_images_per_post: number;
  allow_youtube: boolean;
  duration_days: number;
  trial_days?: number;
  is_default_free?: boolean;
  is_archived?: boolean;
  target_scope?: string;
  entitlements?: Record<string, unknown> | null;
  display_order: number;
}

interface ActiveSubscriptionSummary {
  id: string;
  plan_id: string;
  plan_name: string;
  plan_slug: string;
  status: string;
  is_trial: boolean;
  max_active_bulletins: number | null;
  max_monthly_posts: number | null;
  max_images_per_post: number;
  allow_youtube: boolean;
  auto_verify_bulletins: boolean;
  ends_at: string | null;
}

interface OwnerListingOption {
  id: string;
  title: string;
  category: string | null;
}

interface PayPerPostMeta {
  id: string;
  title: string;
  hasYouTube?: boolean;
}

export const BULLETIN_CATEGORY_OPTIONS: Array<{
  value: BulletinCategoryValue;
  label: string;
  description: string;
}> = [
  {
    value: 'announcement',
    label: 'Announcement',
    description: 'Community updates, town notices & public info',
  },
  {
    value: 'job',
    label: 'Job Post',
    description: 'Local hiring, vacancies & internship openings',
  },
  {
    value: 'event',
    label: 'Event',
    description: 'Festivals, sports meets, workshops & gatherings',
  },
  {
    value: 'advertisement',
    label: 'Advertisement',
    description: 'Shop promotions, seasonal offers & launches',
  },
  {
    value: 'notice',
    label: 'Notice',
    description: 'Official circulars, schedules & alerts',
  },
];

/**
 * Strictly parses a YouTube URL or 11-character video ID via lib/media/youtube.ts.
 * Returns { videoId, canonicalUrl, error } — rejects non-YouTube domains/URLs cleanly.
 */
export function parseStrictYouTubeInput(rawInput: string): {
  videoId: string | null;
  canonicalUrl: string | null;
  error: string | null;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { videoId: null, canonicalUrl: null, error: null };
  }

  const videoId = parseYouTubeVideoId(trimmed);
  if (!videoId) {
    return {
      videoId: null,
      canonicalUrl: null,
      error:
        'Only official YouTube links (youtube.com/watch?v=..., youtu.be/..., youtube.com/shorts/...) or a valid 11-character YouTube video ID are allowed.',
    };
  }

  return {
    videoId,
    canonicalUrl: normalizeYouTubeUrl(videoId),
    error: null,
  };
}

export function extractPlainTextFromContent(
  doc: TiptapDoc | Record<string, unknown> | string | null | undefined,
  fallbackExcerpt?: string | null
): string {
  if (doc && typeof doc === 'object') {
    const rawText = (doc as Record<string, unknown>).text;
    if (typeof rawText === 'string' && rawText.trim()) {
      return rawText.trim();
    }
  }
  if (typeof doc === 'string' && doc.trim()) {
    return doc.trim();
  }

  if (doc && typeof doc === 'object' && 'type' in doc) {
    const parts: string[] = [];
    const walk = (node: TiptapNode) => {
      if (node.type === 'text' && node.text) {
        parts.push(node.text);
      } else if (node.type === 'hardBreak') {
        parts.push('\n');
      } else if (Array.isArray(node.content)) {
        node.content.forEach(walk);
        if (
          node.type === 'paragraph' ||
          node.type === 'heading' ||
          node.type === 'listItem'
        ) {
          parts.push('\n\n');
        }
      }
    };
    walk(doc as TiptapDoc);
    const extracted = parts.join('').replace(/\n{3,}/g, '\n\n').trim();
    if (extracted) return extracted;
  }

  if (fallbackExcerpt && fallbackExcerpt.trim()) {
    return fallbackExcerpt.trim();
  }
  return '';
}

async function compressImageToWebp(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxDim = 1400;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else resolve(file);
        },
        'image/webp',
        0.82
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not process image file.'));
    };
    img.src = objectUrl;
  });
}

const VALID_CATEGORIES = new Set<BulletinCategoryValue>([
  'announcement',
  'job',
  'event',
  'advertisement',
  'notice',
]);

function normalizeCategory(raw?: string | null): BulletinCategoryValue {
  const lowered = String(raw || 'announcement').toLowerCase();
  // Legacy UI value 'ad' never matched bulletins_category_check ('advertisement').
  const clean = (lowered === 'ad' ? 'advertisement' : lowered) as BulletinCategoryValue;
  return VALID_CATEGORIES.has(clean) ? clean : 'announcement';
}


export function BulletinComposerModal({
  isOpen: isOpenProp,
  open: openProp,
  onClose,
  onPublished,
  initialMode = 'compose',
  editingBulletin = null,
  prelinkedCivicInstitution = null,
}: BulletinComposerModalProps) {
  const isMounted = useHydrated();
  const isOpen = Boolean(isOpenProp ?? openProp);
  const { activeHub } = useAppConfig();
  const { user, role } = useAuth();
  const showToast = useToastNotice();
  const resolvedHubId =
    activeHub?.id && HUB_UUID_RE.test(activeHub.id) ? activeHub.id : null;
  const isAdmin = role === 'admin' || role === 'super_admin';
  const isSuperAdmin = role === 'super_admin';
  const userPhone = typeof user?.phone === 'string' ? user.phone : '';
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [mode, setMode] = useState<'compose' | 'plans'>(initialMode);
  const [isLoadingMeta, setIsLoadingMeta] = useState(false);

  // Plan & Quota metadata
  const [plans, setPlans] = useState<SubscriptionPlanRow[]>([]);
  const [activeSub, setActiveSub] = useState<ActiveSubscriptionSummary | null>(
    null
  );
  const [monthlyUsed, setMonthlyUsed] = useState(0);
  const [activeUsed, setActiveUsed] = useState(0);
  const [availablePasses, setAvailablePasses] = useState(0);
  const [isTrialEligible, setIsTrialEligible] = useState(false);
  const [userListings, setUserListings] = useState<OwnerListingOption[]>([]);
  const [linkedCivicInstitutions, setLinkedCivicInstitutions] = useState<
    PrelinkedCivicInstitution[]
  >([]);
  const [officialInstitutionId, setOfficialInstitutionId] = useState('');

  // Composer form fields
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<BulletinCategoryValue>('announcement');
  const [bodyText, setBodyText] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [youtubeUrlInput, setYoutubeUrlInput] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactWhatsapp, setContactWhatsapp] = useState('');
  const [contactWebsite, setContactWebsite] = useState('');
  const [linkedListingId, setLinkedListingId] = useState('');
  const [expiresAtDate, setExpiresAtDate] = useState('');
  const [includeVenuePin, setIncludeVenuePin] = useState(false);
  const [venueLabel, setVenueLabel] = useState('');
  const [venueCoords, setVenueCoords] = useState<LatLngPoint>(
    CHURACHANDPUR_FALLBACK_CENTER
  );
  // v41d: Flexible decoupled Event composer state (only rendered when category === 'event')
  const [eventVenueMode, setEventVenueMode] = useState<'listed' | 'custom'>('listed');
  const [eventHostListingId, setEventHostListingId] = useState('');
  const [hubVenuesList, setHubVenuesList] = useState<Array<{ id: string; title: string; locality: string | null }>>([]);
  const [eventTicketingMode, setEventTicketingMode] = useState<'info_free_gate' | 'external_link' | 'native_ddoodle'>('info_free_gate');
  const [eventExternalTicketUrl, setEventExternalTicketUrl] = useState('');
  const [eventStartsAt, setEventStartsAt] = useState('');
  const [eventTiers, setEventTiers] = useState<Array<{ name: string; price_inr: string; capacity: string }>>([
    { name: 'Free RSVP', price_inr: '0', capacity: '50' },
  ]);

  useEffect(() => {
    if (!isOpen || category !== 'event' || !isSupabaseConfigured() || hubVenuesList.length > 0) return;
    void supabase
      .from('listings')
      .select('id, title, locality')
      .eq('status', 'published')
      .order('title')
      .limit(80)
      .then(({ data }) => {
        if (Array.isArray(data)) {
          setHubVenuesList(data as Array<{ id: string; title: string; locality: string | null }>);
        }
      });
  }, [isOpen, category, hubVenuesList.length]);

  // Touched & submit state for strict touch/blur + submit validation
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const stagedFlyers = useStagedMedia({ preset: 'gallery', maxFiles: 8 });
  const clearStagedFlyersRef = useRef(stagedFlyers.clearAll);
  useEffect(() => {
    clearStagedFlyersRef.current = stagedFlyers.clearAll;
  }, [stagedFlyers.clearAll]);
  const isUploadingImage = stagedFlyers.isUploading;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'error' | 'success' | 'info';
    text: string;
  } | null>(null);

  // Payment / Trial modals
  const [isStartingTrialId, setIsStartingTrialId] = useState<string | null>(null);
  const [isCreatingPlanIntent, setIsCreatingPlanIntent] = useState<string | null>(
    null
  );
  const [paymentIntent, setPaymentIntent] = useState<PaymentIntentRecord | null>(
    null
  );
  const [paymentUpiDetails, setPaymentUpiDetails] = useState<{
    upiId?: string;
    upiPayeeName?: string;
  }>({});
  const [payPerPostTarget, setPayPerPostTarget] =
    useState<PayPerPostMeta | null>(null);

  const [initialSnapshot, setInitialSnapshot] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isEditing = Boolean(editingBulletin?.id);

  // Reset form state whenever modal opens or target editing bulletin changes
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const resetForm = () => {
      if (cancelled) return;
      clearStagedFlyersRef.current();
      const nextMode = editingBulletin ? 'compose' : initialMode;
      setMode(nextMode);
      setFeedback(null);
      setTouched({});
      setSubmitAttempted(false);

    if (editingBulletin) {
      const nextTitle = editingBulletin.title || '';
      const nextCat = normalizeCategory(editingBulletin.category);
      const nextBody = extractPlainTextFromContent(
        editingBulletin.content_json,
        editingBulletin.excerpt
      );
      const nextImgs = Array.isArray(editingBulletin.image_urls)
        ? editingBulletin.image_urls.filter(Boolean)
        : [];
      const nextYt = editingBulletin.youtube_video_id
        ? normalizeYouTubeUrl(editingBulletin.youtube_video_id) ||
          `https://youtu.be/${editingBulletin.youtube_video_id}`
        : '';
      const ch = editingBulletin.contact_channels || {};
      const nextPhone = ch.phone ? normalizePhoneToE164(ch.phone) : '';
      const nextWa = ch.whatsapp ? normalizePhoneToE164(ch.whatsapp) : '';
      const nextWeb = ch.website || '';
      const nextLinked = editingBulletin.linked_listing_id || '';
      const nextExp = editingBulletin.expires_at
        ? editingBulletin.expires_at.slice(0, 10)
        : '';
      const vLat = editingBulletin.venue_lat ?? ch.venue?.lat ?? null;
      const vLng = editingBulletin.venue_lng ?? ch.venue?.lng ?? null;
      const vLabel = editingBulletin.venue_label ?? ch.venue?.label ?? '';
      const hasVenue =
        typeof vLat === 'number' &&
        typeof vLng === 'number' &&
        Number.isFinite(vLat) &&
        Number.isFinite(vLng);

      setTitle(nextTitle);
      setCategory(nextCat);
      setBodyText(nextBody);
      setImageUrls(nextImgs);
      setYoutubeUrlInput(nextYt);
      setContactPhone(nextPhone);
      setContactWhatsapp(nextWa);
      setContactWebsite(nextWeb);
      setLinkedListingId(nextLinked);
      setExpiresAtDate(nextExp);
      setIncludeVenuePin(hasVenue);
      setVenueLabel(vLabel);
      setVenueCoords(
        hasVenue
          ? { lat: vLat, lng: vLng }
          : CHURACHANDPUR_FALLBACK_CENTER
      );

      setInitialSnapshot(
        JSON.stringify({
          title: nextTitle,
          category: nextCat,
          bodyText: nextBody,
          imageUrls: nextImgs,
          youtubeUrlInput: nextYt,
          contactPhone: nextPhone,
          contactWhatsapp: nextWa,
          contactWebsite: nextWeb,
          linkedListingId: nextLinked,
          expiresAtDate: nextExp,
          includeVenuePin: hasVenue,
          venueLabel: vLabel,
          venueCoords: hasVenue
            ? { lat: vLat, lng: vLng }
            : CHURACHANDPUR_FALLBACK_CENTER,
        })
      );
    } else {
      const defaultExp = new Date(Date.now() + 14 * 86400000)
        .toISOString()
        .slice(0, 10);
      const prelinkedId = prelinkedCivicInstitution?.id || '';
      setOfficialInstitutionId(prelinkedId);
      setTitle('');
      setCategory(prelinkedId ? 'notice' : 'announcement');
      setBodyText('');
      setImageUrls([]);
      setYoutubeUrlInput('');
      setContactPhone(userPhone ? normalizePhoneToE164(userPhone) : '');
      setContactWhatsapp('');
      setContactWebsite('');
      setLinkedListingId(prelinkedId);
      setExpiresAtDate(defaultExp);
      setIncludeVenuePin(false);
      setVenueLabel(prelinkedCivicInstitution?.title || '');
      setVenueCoords(CHURACHANDPUR_FALLBACK_CENTER);

      setInitialSnapshot(
        JSON.stringify({
          title: '',
          category: prelinkedId ? 'notice' : 'announcement',
          bodyText: '',
          imageUrls: [],
          youtubeUrlInput: '',
          contactPhone: userPhone ? normalizePhoneToE164(userPhone) : '',
          contactWhatsapp: '',
          contactWebsite: '',
          linkedListingId: prelinkedId,
          expiresAtDate: defaultExp,
          includeVenuePin: false,
          venueLabel: prelinkedCivicInstitution?.title || '',
          venueCoords: CHURACHANDPUR_FALLBACK_CENTER,
        })
      );
    }
    };

    void Promise.resolve().then(resetForm);
    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    initialMode,
    editingBulletin,
    userPhone,
    prelinkedCivicInstitution?.id,
    prelinkedCivicInstitution?.title,
  ]);

  // Hydrate subscription quota, plans, passes, and owner listings
  const loadComposerMeta = useCallback(async () => {
    if (!isOpen || !isSupabaseConfigured()) return;
    setIsLoadingMeta(true);

    try {
      const plansReq = supabase
        .from('subscription_plans')
        .select(
          'id, slug, name, title, tagline, info, price_inr, max_active_bulletins, max_monthly_posts, monthly_bulletin_posts, can_post_bulletin, max_images_per_post, allow_youtube, duration_days, trial_days, is_default_free, is_archived, target_scope, entitlements, display_order'
        )
        .eq('is_active', true)
        .order('display_order', { ascending: true });

      const filterUnifiedPlans = (list: SubscriptionPlanRow[]) =>
        list.filter((p) => {
          if (p.is_archived || p.is_default_free) return false;
          const slug = String(p.slug || '').toLowerCase();
          const name = String(p.name || '').toLowerCase();
          const isRetiredStandaloneBulletin =
            slug.startsWith('bulletin-') ||
            slug.startsWith('bulletin_') ||
            slug === 'bulletin' ||
            name.includes('bulletin subscription') ||
            name.includes('bulletin-only');
          return !isRetiredStandaloneBulletin;
        });

      if (!user) {
        const { data: planData } = await plansReq;
        setPlans(filterUnifiedPlans((planData || []) as SubscriptionPlanRow[]));
        setIsLoadingMeta(false);
        return;
      }

      const [plansRes, summaryRes, passesRes, listingsRes, civicInstRes] =
        await Promise.allSettled([
          plansReq,
          supabase.rpc('get_advertiser_workspace_summary'),
          supabase
            .from('bulletin_post_passes')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', user.id)
            .eq('status', 'available')
            .is('used_bulletin_id', null),
          supabase
            .from('listings')
            .select('id, title, category')
            .eq('owner_id', user.id)
            .in('status', ['published', 'approved'])
            .order('created_at', { ascending: false })
            .limit(20),
          supabase
            .from('listing_civic_profiles')
            .select('listing_id, department_type, listings!inner(id, title, locality)')
            .contains('authorized_publisher_ids', [user.id]),
        ]);

      if (plansRes.status === 'fulfilled' && Array.isArray(plansRes.value.data)) {
        setPlans(
          filterUnifiedPlans(plansRes.value.data as SubscriptionPlanRow[])
        );
      }

      if (
        passesRes.status === 'fulfilled' &&
        typeof passesRes.value.count === 'number'
      ) {
        setAvailablePasses(passesRes.value.count);
      }

      if (
        listingsRes.status === 'fulfilled' &&
        Array.isArray(listingsRes.value.data)
      ) {
        setUserListings(listingsRes.value.data as OwnerListingOption[]);
      }

      const instList: PrelinkedCivicInstitution[] = [];
      const seenInstIds = new Set<string>();
      if (prelinkedCivicInstitution?.id) {
        seenInstIds.add(prelinkedCivicInstitution.id);
        instList.push(prelinkedCivicInstitution);
      }
      if (
        civicInstRes.status === 'fulfilled' &&
        !civicInstRes.value.error &&
        Array.isArray(civicInstRes.value.data)
      ) {
        for (const rawRow of civicInstRes.value.data as Array<Record<string, unknown>>) {
          const joined = Array.isArray(rawRow.listings)
            ? (rawRow.listings[0] as Record<string, unknown> | undefined)
            : (rawRow.listings as Record<string, unknown> | null);
          const id = String(joined?.id || rawRow.listing_id || '');
          const instTitle = String(joined?.title || '').trim();
          if (!id || !instTitle || seenInstIds.has(id)) continue;
          seenInstIds.add(id);
          instList.push({
            id,
            title: instTitle,
            locality:
              typeof joined?.locality === 'string' ? joined.locality : null,
            departmentType:
              typeof rawRow.department_type === 'string'
                ? rawRow.department_type
                : null,
          });
        }
      }
      setLinkedCivicInstitutions(instList);
      if (prelinkedCivicInstitution?.id) {
        setOfficialInstitutionId(prelinkedCivicInstitution.id);
      } else if (!editingBulletin && instList.length > 0) {
        setOfficialInstitutionId((prev) => prev || instList[0].id);
      } else if (editingBulletin?.linked_listing_id) {
        const match = instList.find(
          (i) => i.id === editingBulletin.linked_listing_id
        );
        if (match) setOfficialInstitutionId(match.id);
      }

      if (
        summaryRes.status === 'fulfilled' &&
        !summaryRes.value.error &&
        summaryRes.value.data &&
        typeof summaryRes.value.data === 'object'
      ) {
        const raw = summaryRes.value.data as Record<string, unknown>;
        const sub = (raw.active_subscription || {}) as Record<string, unknown>;
        const quota = (raw.quota_usage || {}) as Record<string, unknown>;
        const prof = (raw.profile || {}) as Record<string, unknown>;

        setIsTrialEligible(Boolean(prof.is_trial_eligible));
        setMonthlyUsed(Number(quota.monthly_used ?? 0));
        setActiveUsed(Number(quota.active_used ?? 0));

        setActiveSub({
          id: String(sub.subscription_id || ''),
          plan_id: String(sub.plan_id || ''),
          plan_name: String(sub.plan_name || 'Default Free Tier'),
          plan_slug: String(sub.plan_slug || 'default-free-tier'),
          status: String(sub.status || 'default_free'),
          is_trial: Boolean(sub.is_trial),
          max_active_bulletins:
            typeof quota.active_limit === 'number' ? quota.active_limit : null,
          max_monthly_posts:
            typeof quota.monthly_limit === 'number' ? quota.monthly_limit : null,
          max_images_per_post: Math.max(
            0,
            Number(quota.max_images_per_post ?? 3)
          ),
          allow_youtube: Boolean(quota.allow_youtube),
          auto_verify_bulletins: Boolean(raw.auto_verify_bulletins),
          ends_at: typeof sub.ends_at === 'string' ? sub.ends_at : null,
        });
      } else {
        // Fallback direct query when v20a RPC has not been applied yet
        const [subRes, profRes, bulRes] = await Promise.allSettled([
          supabase
            .from('user_subscriptions')
            .select(
              'id, plan_id, status, ends_at, expires_at, subscription_plans(slug, name, title, max_active_bulletins, max_monthly_posts, monthly_bulletin_posts, can_post_bulletin, max_images_per_post, allow_youtube, entitlements)'
            )
            .eq('user_id', user.id)
            .in('status', ['active', 'trialing'])
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from('profiles')
            .select('trial_used_at')
            .eq('id', user.id)
            .maybeSingle(),
          supabase
            .from('bulletins')
            .select('id, status, created_at, expires_at, paid_until')
            .eq('author_id', user.id),
        ]);

        if (profRes.status === 'fulfilled') {
          setIsTrialEligible(!profRes.value.data?.trial_used_at);
        }

        const startOfMonth = new Date();
        startOfMonth.setDate(1);
        startOfMonth.setHours(0, 0, 0, 0);

        const rows =
          bulRes.status === 'fulfilled' && Array.isArray(bulRes.value.data)
            ? (bulRes.value.data as Array<Record<string, unknown>>)
            : [];
        const mUsed = rows.filter(
          (r) =>
            typeof r.created_at === 'string' &&
            new Date(r.created_at) >= startOfMonth
        ).length;
        const aUsed = rows.filter((r) => r.status === 'published').length;
        setMonthlyUsed(mUsed);
        setActiveUsed(aUsed);

        const subData =
          subRes.status === 'fulfilled'
            ? (subRes.value.data as Record<string, unknown> | null)
            : null;
        const planJoin = subData?.subscription_plans as
          | Record<string, unknown>
          | null
          | undefined;

        if (subData && planJoin) {
          const ent = (planJoin.entitlements || {}) as Record<string, unknown>;
          const canPost = planJoin.can_post_bulletin !== false;
          const rawMonthly = Number(
            planJoin.monthly_bulletin_posts ?? planJoin.max_monthly_posts ?? 0
          );
          setActiveSub({
            id: String(subData.id || ''),
            plan_id: String(subData.plan_id || ''),
            plan_name: String(planJoin.title || planJoin.name || 'Active Plan'),
            plan_slug: String(planJoin.slug || 'active'),
            status: String(subData.status || 'active'),
            is_trial: subData.status === 'trialing',
            max_active_bulletins: canPost
              ? Number(planJoin.max_active_bulletins ?? 0)
              : 0,
            max_monthly_posts: canPost ? rawMonthly : 0,
            max_images_per_post: Math.max(
              0,
              Number(planJoin.max_images_per_post ?? 3)
            ),
            allow_youtube: Boolean(planJoin.allow_youtube),
            auto_verify_bulletins: Boolean(ent.auto_verify_bulletins),
            ends_at:
              typeof subData.ends_at === 'string'
                ? subData.ends_at
                : typeof subData.expires_at === 'string'
                  ? subData.expires_at
                  : null,
          });
        } else {
          setActiveSub({
            id: '',
            plan_id: '',
            plan_name: 'Default Free Tier',
            plan_slug: 'default-free-tier',
            status: 'default_free',
            is_trial: false,
            max_active_bulletins: 0,
            max_monthly_posts: 0,
            max_images_per_post: 0,
            allow_youtube: false,
            auto_verify_bulletins: false,
            ends_at: null,
          });
        }
      }
    } finally {
      setIsLoadingMeta(false);
    }
  }, [isOpen, user, prelinkedCivicInstitution, editingBulletin]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadComposerMeta();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, loadComposerMeta]);

  const isPrivileged = Boolean(isAdmin || isSuperAdmin);

  const activeOfficialInstitution = useMemo(() => {
    if (!officialInstitutionId) return null;
    return (
      linkedCivicInstitutions.find((i) => i.id === officialInstitutionId) ||
      (prelinkedCivicInstitution?.id === officialInstitutionId
        ? prelinkedCivicInstitution
        : null)
    );
  }, [officialInstitutionId, linkedCivicInstitutions, prelinkedCivicInstitution]);

  const isOfficialInstitutionPost = Boolean(activeOfficialInstitution);
  const isDirectInstitutionalPublish = Boolean(
    activeOfficialInstitution?.isPrivilegedDirectPost ||
      prelinkedCivicInstitution?.isPrivilegedDirectPost ||
      isPrivileged ||
      role === 'hub_manager'
  );

  // v40-P2 (D-16): Civic 12-8-4 cap mirrors enforce_bulletin_quota() for
  // authorised civic reps (admins / hub managers bypass it in the DB too).
  const isCivicCapped = isOfficialInstitutionPost && !isDirectInstitutionalPublish;
  const [civicUsage, setCivicUsage] = useState<{ monthly: number; active: number } | null>(null);
  useEffect(() => {
    if (!isOpen || !isCivicCapped || !user?.id || !officialInstitutionId || !isSupabaseConfigured) {
      setCivicUsage(null);
      return;
    }
    let cancelled = false;
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const nowIso = new Date().toISOString();
    void Promise.all([
      supabase
        .from('bulletins')
        .select('id', { count: 'exact', head: true })
        .eq('author_id', user.id)
        .eq('linked_listing_id', officialInstitutionId)
        .gte('created_at', monthStart.toISOString()),
      supabase
        .from('bulletins')
        .select('id', { count: 'exact', head: true })
        .eq('author_id', user.id)
        .eq('linked_listing_id', officialInstitutionId)
        .in('status', ['published', 'pending_review'])
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`),
    ]).then(([monthlyRes, activeRes]) => {
      if (cancelled) return;
      setCivicUsage({ monthly: monthlyRes.count ?? 0, active: activeRes.count ?? 0 });
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isCivicCapped, user?.id, officialInstitutionId]);
  const civicEditingSelf =
    isEditing && editingBulletin?.linked_listing_id === officialInstitutionId;
  const civicMonthlyBlocked =
    isCivicCapped && !civicEditingSelf && (civicUsage?.monthly ?? 0) >= CIVIC_MONTHLY_NOTICE_CAP;
  const civicActiveBlocked =
    isCivicCapped && !civicEditingSelf && (civicUsage?.active ?? 0) >= CIVIC_ACTIVE_NOTICE_CAP;

  // Derived entitlements & remaining quota
  const monthlyLimit = isPrivileged ? null : activeSub?.max_monthly_posts ?? 0;
  const activeLimit = isPrivileged ? null : activeSub?.max_active_bulletins ?? 0;

  const monthlyRemaining =
    monthlyLimit === null ? null : Math.max(0, monthlyLimit - monthlyUsed);
  const activeRemaining =
    activeLimit === null ? null : Math.max(0, activeLimit - activeUsed);

  const hasPlanQuotaToPublish =
    isPrivileged ||
    isOfficialInstitutionPost ||
    ((monthlyLimit === null || monthlyUsed < monthlyLimit) &&
      (activeLimit === null || activeUsed < activeLimit) &&
      (monthlyLimit === null || monthlyLimit > 0));

  const canPublishDirectly = hasPlanQuotaToPublish || availablePasses > 0;
  const requiresPayPerPublish =
    !isEditing && !isOfficialInstitutionPost && !canPublishDirectly;

  const rawPlanMaxImages = Math.max(
    0,
    Number(activeSub?.max_images_per_post ?? 0)
  );
  const maxImagesAllowed = isPrivileged
    ? 8
    : isCivicCapped
      ? CIVIC_MAX_IMAGES_PER_NOTICE
      : isOfficialInstitutionPost
      ? Math.max(6, rawPlanMaxImages)
      : requiresPayPerPublish
        ? Math.max(3, rawPlanMaxImages)
        : rawPlanMaxImages;

  // Allow YouTube if privileged, official institutional post, plan includes YouTube, or publishing via Pay-Per
  const allowYouTubeInput =
    isPrivileged ||
    isOfficialInstitutionPost ||
    Boolean(activeSub?.allow_youtube) ||
    requiresPayPerPublish;

  const youtubeParsed = useMemo(
    () => parseStrictYouTubeInput(youtubeUrlInput),
    [youtubeUrlInput]
  );

  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        title,
        category,
        bodyText,
        imageUrls,
        youtubeUrlInput,
        contactPhone,
        contactWhatsapp,
        contactWebsite,
        linkedListingId,
        expiresAtDate,
        includeVenuePin,
        venueLabel,
        venueCoords,
      }),
    [
      title,
      category,
      bodyText,
      imageUrls,
      youtubeUrlInput,
      contactPhone,
      contactWhatsapp,
      contactWebsite,
      linkedListingId,
      expiresAtDate,
      includeVenuePin,
      venueLabel,
      venueCoords,
    ]
  );

  const isDirty = Boolean(
    isOpen &&
      mode === 'compose' &&
      (stagedFlyers.hasItems ||
        (initialSnapshot !== '' && currentSnapshot !== initialSnapshot))
  );

  // Strict field validation (displayed only on touched[field] || submitAttempted)
  const fieldErrors = useMemo(() => {
    const errs: Record<string, string> = {};

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      errs.title = 'Headline is required.';
    } else if (cleanTitle.length < 6) {
      errs.title = 'Headline must be at least 6 characters.';
    } else if (cleanTitle.length > 140) {
      errs.title = 'Headline must be 140 characters or fewer.';
    }

    const cleanBody = bodyText.trim();
    if (!cleanBody) {
      errs.bodyText = 'Notice details are required.';
    } else if (cleanBody.length < 20) {
      errs.bodyText = 'Please provide at least 20 characters of details.';
    }

    const existingSavedVideoId = editingBulletin?.youtube_video_id || null;
    if (youtubeUrlInput.trim()) {
      const isUnchangedSavedVideo =
        Boolean(isEditing && existingSavedVideoId) &&
        youtubeParsed.videoId === existingSavedVideoId;
      if (!allowYouTubeInput && !isUnchangedSavedVideo) {
        errs.youtubeUrlInput =
          'Your current plan does not include YouTube video embeds. Upgrade your plan or use Pay-Per YouTube Boost.';
      } else if (youtubeParsed.error) {
        errs.youtubeUrlInput = youtubeParsed.error;
      }
    }

    if (contactPhone.trim() && !isValidCountryPhone(contactPhone)) {
      errs.contactPhone = 'Enter a valid 10-digit Indian phone number (+91).';
    }

    if (contactWhatsapp.trim() && !isValidCountryPhone(contactWhatsapp)) {
      errs.contactWhatsapp =
        'Enter a valid 10-digit WhatsApp number (+91).';
    }

    if (contactWebsite.trim()) {
      const safeUrl = sanitizeBulletinHref(
        /^https?:\/\//i.test(contactWebsite.trim())
          ? contactWebsite.trim()
          : `https://${contactWebsite.trim()}`
      );
      if (!safeUrl || !safeUrl.startsWith('http')) {
        errs.contactWebsite = 'Enter a valid http:// or https:// website link.';
      }
    }

    if (includeVenuePin && !venueLabel.trim()) {
      errs.venueLabel = 'Enter a venue name or landmark for the pinned location.';
    }

    const totalImagesCount = imageUrls.length + stagedFlyers.items.length;
    const isUnchangedExistingImages =
      isEditing && stagedFlyers.items.length === 0;
    if (totalImagesCount > maxImagesAllowed && !isUnchangedExistingImages) {
      errs.imageUrls = isCivicCapped
        ? `Official civic notices allow at most ${maxImagesAllowed} images.`
        : `At most ${maxImagesAllowed} image${maxImagesAllowed === 1 ? '' : 's'} allowed on your current plan.`;
    }

    if (civicMonthlyBlocked) {
      errs.civicQuota = `This institution has used all ${CIVIC_MONTHLY_NOTICE_CAP} official notices for this month. The count resets on the 1st.`;
    } else if (civicActiveBlocked) {
      errs.civicQuota = `This institution already has ${CIVIC_ACTIVE_NOTICE_CAP} live notices. Archive an older notice before posting a new one.`;
    }

    return errs;
  }, [
    title,
    bodyText,
    youtubeUrlInput,
    allowYouTubeInput,
    youtubeParsed.error,
    contactPhone,
    contactWhatsapp,
    contactWebsite,
    includeVenuePin,
    venueLabel,
    imageUrls.length,
    stagedFlyers.items.length,
    maxImagesAllowed,
    isCivicCapped,
    civicMonthlyBlocked,
    civicActiveBlocked,
    isEditing,
    editingBulletin?.youtube_video_id,
    youtubeParsed.videoId,
  ]);

  const validationSummary = useMemo(
    () => Object.values(fieldErrors),
    [fieldErrors]
  );
  const isFormValid = validationSummary.length === 0;

  const markTouched = (field: string) => {
    setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  };

  const showFieldError = (field: string): string | null => {
    if (!touched[field] && !submitAttempted) return null;
    return fieldErrors[field] || null;
  };

  const handleImageFilesSelected = (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || !user) return;

    const remainingSlots = Math.max(
      0,
      maxImagesAllowed - (imageUrls.length + stagedFlyers.items.length)
    );
    if (remainingSlots <= 0) {
      setFeedback({
        type: 'error',
        text: `You have reached the ${maxImagesAllowed}-image limit for this bulletin.`,
      });
      return;
    }

    const validImages = files.filter((f) => f.type.startsWith('image/'));
    if (validImages.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Please choose JPEG, PNG, or WebP images.',
      });
      return;
    }

    setFeedback(null);
    stagedFlyers.stageFiles(validImages.slice(0, remainingSlots));
  };

  const handleSubmitBulletin = async () => {
    if (!user) {
      setFeedback({
        type: 'error',
        text: 'Please sign in to publish or update a bulletin.',
      });
      return;
    }

    setSubmitAttempted(true);
    if (!isFormValid) return;

    setIsSubmitting(true);
    setFeedback(null);

    let accessToken: string | null = null;
    try {
      let finalImageUrls = [...imageUrls];
      if (stagedFlyers.hasItems) {
        const { data: sessionData } = await supabase.auth.getSession();
        accessToken = sessionData.session?.access_token ?? null;
        const uploadedBatch = await stagedFlyers.uploadAll((preparedFile) =>
          uploadFileViaMediaApi(preparedFile, {
            entityType: 'bulletin_media',
            entityId: editingBulletin?.id ?? null,
            hubId: resolvedHubId,
            retentionClass: 'ephemeral_ttl',
            ttlDays: 30,
            accessToken,
          })
        );
        finalImageUrls = [...finalImageUrls, ...uploadedBatch.urls];
      }
      const cleanWebsite = contactWebsite.trim()
        ? sanitizeBulletinHref(
            /^https?:\/\//i.test(contactWebsite.trim())
              ? contactWebsite.trim()
              : `https://${contactWebsite.trim()}`
          )
        : null;

      const contactChannels: Record<string, unknown> = {};
      if (contactPhone.trim()) {
        contactChannels.phone = normalizePhoneToE164(contactPhone);
      }
      if (contactWhatsapp.trim()) {
        contactChannels.whatsapp = normalizePhoneToE164(contactWhatsapp);
      }
      if (cleanWebsite) {
        contactChannels.website = cleanWebsite;
      }
      if (includeVenuePin) {
        contactChannels.venue = {
          label: venueLabel.trim(),
          lat: venueCoords.lat,
          lng: venueCoords.lng,
        };
      }

      const bindBulletinPhotos = (bulletinId: string) =>
        bindEntityMedia(
          finalImageUrls
            .map((u) => mediaStoragePathFromPublicUrl(u))
            .filter((p): p is string => Boolean(p)),
          'bulletin_media',
          bulletinId
        );

      const cleanBodyText = bodyText.trim();
      const tiptapDoc = buildTiptapDocFromPlainText(cleanBodyText);
      const contentDoc: Record<string, unknown> = {
        ...tiptapDoc,
        text: cleanBodyText,
      };
      const expiresIso = expiresAtDate
        ? new Date(`${expiresAtDate}T23:59:59+05:30`).toISOString()
        : new Date(Date.now() + 14 * 86400000).toISOString();

      const resolvedLinkedListingId = activeOfficialInstitution
        ? activeOfficialInstitution.id
        : linkedListingId || null;

      const eventFlexFields: Record<string, unknown> =
        category === 'event'
          ? {
              venue_link_mode:
                eventVenueMode === 'listed' && eventHostListingId
                  ? 'listed_venue_soft'
                  : 'custom_location',
              host_listing_id:
                eventVenueMode === 'listed' && eventHostListingId
                  ? eventHostListingId
                  : null,
              custom_venue_name:
                eventVenueMode === 'custom' ? venueLabel.trim() || null : null,
              custom_venue_lat: eventVenueMode === 'custom' && includeVenuePin ? venueCoords.lat : null,
              custom_venue_lng: eventVenueMode === 'custom' && includeVenuePin ? venueCoords.lng : null,
              ticketing_mode: eventTicketingMode,
              external_ticket_url:
                eventTicketingMode === 'external_link'
                  ? eventExternalTicketUrl.trim() || null
                  : null,
              event_starts_at: eventStartsAt
                ? new Date(`${eventStartsAt}:00+05:30`).toISOString()
                : null,
            }
          : {};

      const basePayload: Record<string, unknown> = {
        title: title.trim(),
        category,
        content_json: contentDoc,
        excerpt: cleanBodyText.slice(0, 220),
        image_urls: finalImageUrls,
        youtube_video_id: youtubeParsed.videoId,
        contact_channels: contactChannels,
        linked_listing_id: resolvedLinkedListingId,
        expires_at: expiresIso,
        ...eventFlexFields,
      };

      const venueColumns: Record<string, unknown> = includeVenuePin
        ? {
            venue_label: venueLabel.trim(),
            venue_lat: venueCoords.lat,
            venue_lng: venueCoords.lng,
          }
        : {
            venue_label: null,
            venue_lat: null,
            venue_lng: null,
          };

      if (isEditing && editingBulletin) {
        let { error: updErr } = await guardWrite(supabase
          .from('bulletins')
          .update({ ...basePayload, ...venueColumns })
          .eq('id', editingBulletin.id)
          .eq('author_id', user.id).select(), 'Bulletins');

        // Graceful fallback if optional v20a venue columns haven't been migrated yet
        if (updErr && /column .*venue_/i.test(updErr.message)) {
          const retry = await guardWrite(supabase
            .from('bulletins')
            .update(basePayload)
            .eq('id', editingBulletin.id)
            .eq('author_id', user.id).select(), 'Bulletins');
          updErr = retry.error;
        }

        if (updErr) {
          throw new Error(updErr.message);
        }

        // v38b (MEDIA-X2): keep the bulletin's current photos past the purge-media cron
        await bindBulletinPhotos(editingBulletin.id);
        stagedFlyers.clearAll();
        onPublished?.();
        onClose();
        return;
      }

      // Create new bulletin
      const nextStatus = requiresPayPerPublish
        ? 'pending_payment'
        : isOfficialInstitutionPost && !isDirectInstitutionalPublish
          ? 'pending_review'
          : 'published';
      const hubTargetingFields: Record<string, unknown> = resolvedHubId
        ? {
            hub_id: resolvedHubId,
            target_hub_ids: [resolvedHubId],
          }
        : {};
      const insertRow: Record<string, unknown> = {
        ...basePayload,
        ...venueColumns,
        ...hubTargetingFields,
        ...(isOfficialInstitutionPost && isDirectInstitutionalPublish
          ? { is_verified: true }
          : {}),
        author_id: user.id,
        status: nextStatus,
      };

      let insertRes = await supabase
        .from('bulletins')
        .insert(insertRow)
        .select('id, title')
        .single();

      // Fallback if optional hub targeting or venue_* columns aren't applied yet
      if (
        insertRes.error &&
        /column .*(venue_|target_hub_ids|hub_id)/i.test(insertRes.error.message)
      ) {
        const retryRow: Record<string, unknown> = {
          ...basePayload,
          ...(resolvedHubId && !/column .*hub_id/i.test(insertRes.error.message)
            ? { hub_id: resolvedHubId }
            : {}),
          author_id: user.id,
          status: nextStatus,
        };
        insertRes = await supabase
          .from('bulletins')
          .insert(retryRow)
          .select('id, title')
          .single();
      }
      if (
        insertRes.error &&
        (requiresPayPerPublish || nextStatus === 'pending_review') &&
        /status/i.test(insertRes.error.message)
      ) {
        const retryRow = {
          ...basePayload,
          ...hubTargetingFields,
          author_id: user.id,
          status: 'draft',
        };
        insertRes = await supabase
          .from('bulletins')
          .insert(retryRow)
          .select('id, title')
          .single();
      }

      if (insertRes.error || !insertRes.data) {
        throw new Error(
          insertRes.error?.message || 'Unable to save your bulletin notice.'
        );
      }

      await bindBulletinPhotos(String(insertRes.data.id));
      // v41d: Persist ticket tiers when publishing a native DD oodle ticketed event
      if (category === 'event' && eventTicketingMode === 'native_ddoodle') {
        const cleanTiers = eventTiers
          .filter((t) => t.name.trim())
          .map((t, idx) => ({
            event_id: String(insertRes.data!.id),
            name: t.name.trim(),
            price_inr: Math.max(0, Number(t.price_inr) || 0),
            capacity: Math.max(1, Number(t.capacity) || 50),
            sort_order: idx,
          }));
        if (cleanTiers.length > 0) {
          await supabase.from('event_ticket_tiers').insert(cleanTiers);
        }
      }
      stagedFlyers.clearAll();
      if (requiresPayPerPublish) {
        setPayPerPostTarget({
          id: String(insertRes.data.id),
          title: String(insertRes.data.title || title.trim()),
          hasYouTube: Boolean(youtubeParsed.videoId),
        });
        onPublished?.();
        return;
      }

      if (nextStatus === 'published') {
        // Phase I-1: Ensure follower bell-notification fan-out runs on publish
        void supabase
          .rpc('notify_followers_on_bulletin_publish', {
            p_bulletin_id: String(insertRes.data.id),
          })
          .then(() => undefined);
      }

      if (isOfficialInstitutionPost && nextStatus === 'pending_review') {
        showToast({
          title: 'Official Notice Submitted',
          text: 'Submitted for Hub Manager approval.',
          type: 'success',
        });
      } else if (isOfficialInstitutionPost) {
        showToast({
          title: 'Official Notice Published',
          text: `Published live for ${activeOfficialInstitution?.title || 'institution'}.`,
          type: 'success',
        });
      }

      onPublished?.();
      onClose();
    } catch (err) {
      await stagedFlyers.rollback(undefined, accessToken);
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to save bulletin. Please verify your fields and try again.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStartPlanTrial = async (plan: SubscriptionPlanRow) => {
    const days = Number(plan.trial_days || 0);
    if (days <= 0) return;
    const planLabel = plan.title || plan.name;

    const accepted = await confirm({
      title: `Start ${days}-Day Free Trial on "${planLabel}"?`,
      description: `Activate "${planLabel}" immediately for ${days} days at ₹0. Each account receives one free trial.`,
      caution:
        'After the trial ends, your bulletins remain safe and your account returns to the Default Free Tier unless renewed.',
      impactSummary: [
        `Plan: ${planLabel}`,
        `Monthly quota: ${plan.max_monthly_posts} bulletins / month`,
        `Trial period: ${days} days (₹0 today)`,
      ],
      confirmLabel: `Start ${days}-Day Free Trial`,
      cancelLabel: 'Not Now',
      variant: 'info',
    });
    if (!accepted) return;

    setIsStartingTrialId(plan.id);
    setFeedback(null);
    try {
      const { error } = await supabase.rpc('start_plan_trial', {
        p_plan_id: plan.id,
      });
      if (error) throw new Error(error.message);
      setFeedback({
        type: 'success',
        text: `Activated ${days}-day free trial on "${planLabel}". You can now publish under your plan quota.`,
      });
      await loadComposerMeta();
      onPublished?.();
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to activate free trial right now.',
      });
    } finally {
      setIsStartingTrialId(null);
    }
  };

  const handleSubscribePlan = async (plan: SubscriptionPlanRow) => {
    if (!user) {
      setFeedback({
        type: 'error',
        text: 'Please sign in first to subscribe to an advertiser plan.',
      });
      return;
    }

    const planLabel = plan.title || plan.name;
    const accepted = await confirm({
      title: `Subscribe to "${planLabel}" (₹${plan.price_inr.toLocaleString('en-IN')})?`,
      description: `Opens secure UPI checkout for ${plan.duration_days} days of "${planLabel}" access (${plan.max_monthly_posts} monthly bulletins, ${plan.max_active_bulletins} active).`,
      impactSummary: [
        `Amount: ₹${plan.price_inr.toLocaleString('en-IN')}`,
        `Duration: ${plan.duration_days} days`,
      ],
      confirmLabel: 'Proceed to UPI Checkout',
      cancelLabel: 'Cancel',
      variant: 'info',
    });
    if (!accepted) return;

    setIsCreatingPlanIntent(plan.id);
    setFeedback(null);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error('Please sign in again to start subscription checkout.');
      }
      const res = await fetch('/api/payments/create-intent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          purpose: 'bulletin_subscription',
          planId: plan.id,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        intent?: PaymentIntentRecord;
        upi_id?: string;
        upi_payee_name?: string;
        error?: string;
      };
      if (!res.ok || !json.intent) {
        throw new Error(
          json.error || 'Could not start plan checkout right now.'
        );
      }
      setPaymentUpiDetails({
        upiId: json.upi_id,
        upiPayeeName: json.upi_payee_name,
      });
      setPaymentIntent(json.intent);
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not start plan checkout right now.',
      });
    } finally {
      setIsCreatingPlanIntent(null);
    }
  };

  const composeHints = [
    'Use a clear headline naming the locality, shop, or event date so Churachandpur readers find it immediately.',
    'YouTube links are automatically sanitized and rendered through privacy-enhanced youtube-nocookie.com.',
    'Add an Event venue pin so residents can navigate directly from the bulletin card.',
  ];

  const composeCautions = [
    isOfficialInstitutionPost
      ? isDirectInstitutionalPublish
        ? 'Publishing directly as an Official Institutional Notice (₹0 free) with up to 6 photos and YouTube embed.'
        : 'Free institutional submission (₹0) — your notice will be sent for Hub Manager approval before appearing live.'
      : requiresPayPerPublish
        ? 'Your current plan quota is exhausted — submitting saves this notice and opens Pay-Per checkout immediately so it goes live once verified.'
        : activeSub?.auto_verify_bulletins
          ? 'Auto-Verified via Plan is enabled — your notice publishes directly with a Verified badge.'
          : 'Notices without plan auto-verification may undergo community moderation review.',
  ];

  if (!isOpen) return null;

  return (
    <>
      {mode === 'compose' ? (
        <FormModal
          isOpen={isOpen}
          onClose={onClose}
          title={
            isEditing
              ? 'Edit Bulletin Notice'
              : isOfficialInstitutionPost
                ? 'Official Institutional Notice'
                : 'Publish Community Bulletin'
          }
          subtitle={
            isEditing
              ? 'Update your notice details, contact channels, YouTube embed, or event venue.'
              : isOfficialInstitutionPost
                ? `Post a free verified notice on behalf of ${activeOfficialInstitution?.title}.`
                : 'Share local announcements, jobs, events, or promotions on the Churachandpur Bulletin board.'
          }
          hints={composeHints}
          cautions={composeCautions}
          isDirty={isDirty}
          isValid={isFormValid}
          validationSummary={
            submitAttempted ? validationSummary : undefined
          }
          onSubmitAttempt={() => setSubmitAttempted(true)}
          submitLabel={
            isEditing
              ? 'Save Bulletin Changes'
              : isOfficialInstitutionPost
                ? isDirectInstitutionalPublish
                  ? 'Publish Official Notice'
                  : 'Submit for Approval'
                : requiresPayPerPublish
                  ? 'Save & Pay-Per Publish'
                  : 'Publish Bulletin'
          }
          confirmSubmitTitle={
            isEditing
              ? 'Save Bulletin Updates?'
              : isOfficialInstitutionPost
                ? isDirectInstitutionalPublish
                  ? 'Publish Official Institutional Notice?'
                  : 'Submit for Hub Manager Approval?'
                : requiresPayPerPublish
                  ? 'Save Notice & Open Pay-Per Checkout?'
                  : 'Publish Bulletin Now?'
          }
          confirmSubmitDescription={
            isEditing
              ? 'Your updated bulletin details will reflect immediately on the live board.'
              : isOfficialInstitutionPost
                ? isDirectInstitutionalPublish
                  ? `This notice will publish immediately under "${activeOfficialInstitution?.title}" for ₹0.`
                  : `Your notice for "${activeOfficialInstitution?.title}" will be submitted for Hub Manager approval at ₹0.`
                : requiresPayPerPublish
                  ? 'Your notice will be saved cleanly as pending payment, then Pay-Per Checkout will open so you can choose a 3–30 day visibility slab.'
                  : 'Your bulletin will be posted under your active plan quota.'
          }
          confirmSubmitImpact={[
            `Title: ${title.trim() || 'Untitled'}`,
            `Category: ${BULLETIN_CATEGORY_OPTIONS.find((c) => c.value === category)?.label || category}`,
            ...(isOfficialInstitutionPost && activeOfficialInstitution
              ? [`Institution: ${activeOfficialInstitution.title} (Free · ₹0)`]
              : []),
            youtubeParsed.videoId
              ? `YouTube Video ID: ${youtubeParsed.videoId}`
              : 'No video attached',
          ]}
          isSubmitting={isSubmitting}
          maxWidthClassName="max-w-2xl"
          onSubmit={handleSubmitBulletin}
        >
          <div className="space-y-4">
            {/* Mode toggle & Monetization Quota Banner */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {!isEditing && !isOfficialInstitutionPost && (
                <div className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-1">
                  <button
                    type="button"
                    onClick={() => setMode('compose')}
                    className="min-h-[36px] rounded-lg bg-[var(--ps-surface)] px-3 py-1.5 text-xs font-bold text-[var(--ps-text)] shadow-2xs cursor-pointer"
                  >
                    Compose Notice
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('plans')}
                    className="min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    Advertiser Plans &amp; Trials
                  </button>
                </div>
              )}

              {(activeSub?.auto_verify_bulletins || isOfficialInstitutionPost) && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>
                    {isOfficialInstitutionPost
                      ? 'Official Institutional Access'
                      : 'Auto-Verified via Plan'}
                  </span>
                </span>
              )}
            </div>

            {/* Official Institution Picker (Shown for Hub Managers direct post or linked representatives) */}
            {linkedCivicInstitutions.length > 0 && !isEditing && (
              <div>
                <CustomSelectModal
                  id="bulletin-official-institution"
                  label="Official Institution"
                  value={officialInstitutionId}
                  disabled={Boolean(prelinkedCivicInstitution?.isPrivilegedDirectPost)}
                  onChange={(val) => {
                    setOfficialInstitutionId(val);
                    setLinkedListingId(val || '');
                  }}
                  options={[
                    ...(prelinkedCivicInstitution?.isPrivilegedDirectPost
                      ? []
                      : [
                          {
                            value: '',
                            label: 'None (Personal / Commercial Notice)',
                            description: 'Publish under your personal Advertiser quota',
                          },
                        ]),
                    ...linkedCivicInstitutions.map((inst) => ({
                      value: inst.id,
                      label: `${inst.title}${inst.locality ? ` · ${inst.locality}` : ''}`,
                      description: 'Official Institutional Notice (Free · ₹0)',
                    })),
                  ]}
                  placeholder="Select official institution…"
                  testId="bulletin-official-institution-select"
                />
              </div>
            )}

            {/* Plan Quota vs Official Institution vs Pay-Per Status Banner */}
            {isLoadingMeta ? (
              <div className="dd-shimmer h-14 w-full rounded-xl" />
            ) : isOfficialInstitutionPost && activeOfficialInstitution ? (
              <div
                data-testid="bulletin-composer-official-banner"
                className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs flex items-start gap-2.5 text-[var(--ps-text)]"
              >
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-emerald-800 dark:text-emerald-200">
                    Official Institutional Notice (Free · ₹0) —{' '}
                    {activeOfficialInstitution.title}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    {isDirectInstitutionalPublish
                      ? 'Up to 6 photos & YouTube embeds included free. Publishes directly to the public board.'
                      : 'Up to 6 photos & YouTube embeds included free. Sent to your Hub Manager for quick approval before going live.'}
                  </p>
                </div>
              </div>
            ) : (
              <div
                data-testid="bulletin-composer-quota-banner"
                className={`rounded-xl border p-3.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                  requiresPayPerPublish
                    ? 'border-amber-500/35 bg-amber-500/10 text-[var(--ps-text)]'
                    : 'border-emerald-500/30 bg-emerald-500/10 text-[var(--ps-text)]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {requiresPayPerPublish ? (
                    <CreditCard className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-bold">
                      {isEditing
                        ? `Editing under ${activeSub?.plan_name || 'your account'}`
                        : isPrivileged
                          ? 'Admin / Super-Admin Unlimited Publishing'
                          : hasPlanQuotaToPublish
                            ? `Included in ${activeSub?.plan_name || 'Active Plan'} · ${
                                monthlyRemaining === null
                                  ? 'Unlimited monthly posts'
                                  : `${monthlyRemaining} of ${monthlyLimit} left this month`
                              } · ${
                                activeLimit === null
                                  ? 'Unlimited active'
                                  : `up to ${activeLimit} active (${activeRemaining ?? 0} free)`
                              }`
                            : availablePasses > 0
                              ? `Included via Verified Post Pass (${availablePasses} available)`
                              : 'Pay-Per Publish Required (or Upgrade Plan)'}
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                      {requiresPayPerPublish
                        ? `Your ${activeSub?.plan_name || 'Default Free Tier'} has ${monthlyUsed}/${monthlyLimit ?? 0} monthly quota used (${activeUsed}/${activeLimit ?? 0} active). Submit to pick a 3–30 day Pay-Per slab, or compare advertiser plans.`
                        : isCivicCapped
                          ? `Official notice quota: ${civicUsage?.monthly ?? 0}/${CIVIC_MONTHLY_NOTICE_CAP} this month • ${civicUsage?.active ?? 0}/${CIVIC_ACTIVE_NOTICE_CAP} live • up to ${CIVIC_MAX_IMAGES_PER_NOTICE} images per notice.`
                          : `Up to ${maxImagesAllowed} image${maxImagesAllowed === 1 ? '' : 's'} per post${
                            allowYouTubeInput
                              ? ' • YouTube video embeds enabled'
                              : ' • YouTube embeds locked on current plan'
                          }.`}
                    </p>
                  </div>
                </div>

                {requiresPayPerPublish && !isEditing && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMode('plans')}
                      className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 cursor-pointer"
                    >
                      <Crown className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                      <span>View Plans</span>
                    </button>
                    <Link
                      href="/pricing?role=advertiser"
                      onClick={onClose}
                      className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)] px-2.5 text-xs font-bold text-[var(--ps-accent)] hover:opacity-95"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Compare Plans →</span>
                    </Link>
                  </div>
                )}
              </div>
            )}

            {feedback && (
              <div
                role="alert"
                className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                  feedback.type === 'error'
                    ? 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{feedback.text}</span>
              </div>
            )}

            {/* Category Selector */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[var(--ps-text)]">
                Notice Category <span className="text-rose-500">*</span>
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {BULLETIN_CATEGORY_OPTIONS.map((opt) => {
                  const active = category === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setCategory(opt.value);
                        if (opt.value === 'event') {
                          setIncludeVenuePin(true);
                        }
                      }}
                      className={`min-h-[44px] rounded-xl border px-2.5 py-2 text-xs font-bold transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* v41d: Progressive Event Venue & Ticketing Setup (strictly event-only) */}
            {category === 'event' && (
              <div
                data-testid="event-flexible-setup-card"
                className="rounded-2xl border border-violet-500/30 bg-violet-500/5 p-3.5 space-y-3"
              >
                <div className="space-y-1.5">
                  <label className="block text-xs font-extrabold text-[var(--ps-text)]">
                    Where is this event?
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
                    {(['listed', 'custom'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setEventVenueMode(m);
                          setIncludeVenuePin(m === 'custom');
                        }}
                        data-testid={`event-venue-mode-${m}`}
                        className={`min-h-[40px] rounded-lg px-2 text-xs font-bold transition cursor-pointer ${
                          eventVenueMode === m
                            ? 'bg-violet-600 text-white'
                            : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        {m === 'listed' ? 'Listed Venue' : 'Open / Custom Ground'}
                      </button>
                    ))}
                  </div>
                  {eventVenueMode === 'listed' && (
                    <CustomSelectModal
                      label="Pick a Hosted Venue (Publishes Immediately)"
                      value={eventHostListingId}
                      onChange={(val) => {
                        setEventHostListingId(val);
                        const match = hubVenuesList.find((v) => v.id === val);
                        if (match) setVenueLabel(match.title);
                      }}
                      placeholder="Select hall, turf, or cafe…"
                      options={hubVenuesList.map((v) => ({
                        value: v.id,
                        label: v.title,
                        description: v.locality || undefined,
                      }))}
                      testId="event-host-venue-select"
                    />
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-extrabold text-[var(--ps-text)]">
                    Tickets &amp; Entry Mode
                  </label>
                  <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
                    {([
                      { id: 'info_free_gate', label: 'Free Gate' },
                      { id: 'external_link', label: 'Ext. Link' },
                      { id: 'native_ddoodle', label: 'DD oodle' },
                    ] as const).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setEventTicketingMode(t.id)}
                        data-testid={`event-ticketing-mode-${t.id}`}
                        className={`min-h-[40px] rounded-lg px-2 text-[11px] font-bold transition cursor-pointer ${
                          eventTicketingMode === t.id
                            ? 'bg-violet-600 text-white'
                            : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {eventTicketingMode === 'external_link' && (
                    <input
                      type="url"
                      value={eventExternalTicketUrl}
                      onChange={(e) => setEventExternalTicketUrl(e.target.value)}
                      placeholder="https://... or WhatsApp registration link"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
                    />
                  )}

                  {eventTicketingMode === 'native_ddoodle' && (
                    <div className="space-y-2">
                      {eventTiers.map((tier, idx) => (
                        <div key={idx} className="grid grid-cols-12 gap-1.5">
                          <input
                            type="text"
                            value={tier.name}
                            onChange={(e) =>
                              setEventTiers((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                              )
                            }
                            placeholder="Tier (e.g. VIP)"
                            className="col-span-5 min-h-[40px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs text-[var(--ps-text)]"
                          />
                          <input
                            type="number"
                            min={0}
                            value={tier.price_inr}
                            onChange={(e) =>
                              setEventTiers((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, price_inr: e.target.value } : row))
                              )
                            }
                            placeholder="₹0"
                            className="col-span-3 min-h-[40px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-xs text-[var(--ps-text)]"
                          />
                          <input
                            type="number"
                            min={1}
                            value={tier.capacity}
                            onChange={(e) =>
                              setEventTiers((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, capacity: e.target.value } : row))
                              )
                            }
                            placeholder="Cap"
                            className="col-span-3 min-h-[40px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-xs text-[var(--ps-text)]"
                          />
                          {eventTiers.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setEventTiers((prev) => prev.filter((_, i) => i !== idx))}
                              className="col-span-1 flex min-h-[40px] items-center justify-center rounded-lg border border-[var(--ps-border)] text-rose-600 cursor-pointer"
                              aria-label="Remove tier"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      ))}
                      {eventTiers.length < 4 && (
                        <button
                          type="button"
                          onClick={() =>
                            setEventTiers((prev) => [...prev, { name: 'VIP Pass', price_inr: '500', capacity: '50' }])
                          }
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-dashed border-violet-500/40 px-3 text-[11px] font-bold text-violet-700 dark:text-violet-300 cursor-pointer"
                        >
                          + Add Ticket Tier
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-1">
                  <CustomDateTimeInput
                    id="event-starts-at-input"
                    label="Event Start Date & Time (Optional)"
                    mode="datetime"
                    value={eventStartsAt}
                    onChange={setEventStartsAt}
                    placeholder="Pick start date & time"
                    clearable
                  />
                </div>
              </div>
            )}

            {/* Title */}
            <div className="space-y-1">
              <label
                htmlFor="bulletin-title-input"
                className="block text-xs font-bold text-[var(--ps-text)]"
              >
                Headline <span className="text-rose-500">*</span>
              </label>
              <input
                id="bulletin-title-input"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => markTouched('title')}
                maxLength={140}
                placeholder="e.g., Lamka Youth Football Cup Registration Open"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
              {showFieldError('title') && (
                <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                  {showFieldError('title')}
                </p>
              )}
            </div>

            {/* Body / Details */}
            <div className="space-y-1">
              <label
                htmlFor="bulletin-body-input"
                className="block text-xs font-bold text-[var(--ps-text)]"
              >
                Notice Details <span className="text-rose-500">*</span>
              </label>
              <textarea
                id="bulletin-body-input"
                rows={5}
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                onBlur={() => markTouched('bodyText')}
                placeholder="Share key dates, eligibility, pricing, timings, and how readers should reach you..."
                className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none resize-y"
              />
              {showFieldError('bodyText') && (
                <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                  {showFieldError('bodyText')}
                </p>
              )}
            </div>

            {/* Strict YouTube URL Parser & Privacy-Enhanced Embed Preview */}
            <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="bulletin-youtube-input"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]"
                >
                  <Video className="h-3.5 w-3.5 text-rose-500" />
                  <span>YouTube Video Notice (Optional)</span>
                </label>
                {!allowYouTubeInput ? (
                  <Link
                    href="/pricing?role=advertiser"
                    onClick={onClose}
                    className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300 hover:underline"
                  >
                    <Lock className="h-3 w-3" />
                    <span>Upgrade plan to embed YouTube videos</span>
                  </Link>
                ) : (
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                    YouTube Embeds Enabled
                  </span>
                )}
              </div>

              {allowYouTubeInput ? (
                <>
                  <input
                    id="bulletin-youtube-input"
                    type="url"
                    value={youtubeUrlInput}
                    onChange={(e) => setYoutubeUrlInput(e.target.value)}
                    onBlur={() => markTouched('youtubeUrlInput')}
                    placeholder="https://www.youtube.com/watch?v=... or https://youtu.be/..."
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
                  />
                  {showFieldError('youtubeUrlInput') && (
                    <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                      {showFieldError('youtubeUrlInput')}
                    </p>
                  )}
                </>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-dashed border-amber-500/35 bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs text-[var(--ps-text-muted)]">
                  <div className="flex items-center gap-2">
                    <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>
                      Upgrade plan to embed YouTube videos in bulletins
                      {youtubeParsed.videoId
                        ? ` (saved video ${youtubeParsed.videoId} preserved)`
                        : '.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMode('plans')}
                    className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-accent)] hover:border-[var(--ps-accent)]/50 cursor-pointer"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>Upgrade Plan</span>
                  </button>
                </div>
              )}

              {youtubeParsed.videoId && (
                <div className="pt-1 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold">
                    <span>
                      YouTube ID: {youtubeParsed.videoId}
                    </span>
                    <span className="text-[10px] text-[var(--ps-text-muted)]">
                      Click-to-play youtube-nocookie.com
                    </span>
                  </div>
                  <YouTubeFacadePlayer
                    url={youtubeParsed.videoId}
                    title={title.trim() || 'Bulletin video notice'}
                    compact
                  />
                </div>
              )}
            </div>

            {/* Image Attachments */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--ps-text)]">
                  Photos ({imageUrls.length + stagedFlyers.items.length} / {maxImagesAllowed})
                </span>
                {maxImagesAllowed > 0 ? (
                  <button
                    type="button"
                    disabled={
                      isUploadingImage ||
                      imageUrls.length + stagedFlyers.items.length >= maxImagesAllowed
                    }
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 disabled:opacity-50 cursor-pointer"
                  >
                    <ImagePlus className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>
                      {isUploadingImage ? 'Uploading…' : 'Add Poster / Photo'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setMode('plans')}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 text-[11px] font-bold text-amber-700 dark:text-amber-300 cursor-pointer"
                  >
                    <Lock className="h-3 w-3" />
                    <span>Upgrade for Photos</span>
                  </button>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleImageFilesSelected}
                  className="hidden"
                />
              </div>

              {maxImagesAllowed === 0 &&
                imageUrls.length === 0 &&
                stagedFlyers.items.length === 0 && (
                  <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/40 px-3.5 py-2.5 text-[11px] text-[var(--ps-text-muted)] flex items-center gap-2">
                    <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>
                      Your current plan allows 0 images per notice. Upgrade to an Advertiser or Business plan (or use a Pay-Per Notice pass) to attach flyer photos.
                    </span>
                  </div>
                )}

              {(imageUrls.length > 0 || stagedFlyers.items.length > 0) && (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {imageUrls.map((url, idx) => (
                    <div
                      key={`${url}-${idx}`}
                      className="relative aspect-square rounded-xl overflow-hidden border border-[var(--ps-border)] bg-[var(--ps-bg)]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={url}
                        alt={`Attachment ${idx + 1}`}
                        className="h-full w-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setImageUrls((prev) =>
                            prev.filter((_, i) => i !== idx)
                          )
                        }
                        aria-label="Remove attachment"
                        className="absolute top-1.5 right-1.5 flex h-8 w-8 items-center justify-center rounded-lg bg-slate-950/75 text-white hover:bg-rose-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  {stagedFlyers.items.map((item) => (
                    <div
                      key={item.id}
                      className="relative aspect-square rounded-xl overflow-hidden border border-[var(--ps-accent)]/60 bg-[var(--ps-bg)]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.previewUrl}
                        alt={item.fileName}
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute bottom-1.5 left-1.5 rounded bg-slate-950/75 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        Ready
                      </span>
                      <button
                        type="button"
                        onClick={() => stagedFlyers.removeItem(item.id)}
                        aria-label="Remove staged photo"
                        className="absolute top-1.5 right-1.5 flex h-8 w-8 items-center justify-center rounded-lg bg-slate-950/75 text-white hover:bg-rose-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {showFieldError('imageUrls') && (
                <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                  {showFieldError('imageUrls')}
                </p>
              )}
            </div>

            {/* Contact Channels (+91 PhoneInput & Website) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <PhoneInput
                  label="Contact Phone (+91)"
                  value={contactPhone}
                  onChange={(val) => {
                    setContactPhone(val);
                    markTouched('contactPhone');
                  }}
                  error={showFieldError('contactPhone') || undefined}
                />
              </div>
              <div>
                <PhoneInput
                  label="WhatsApp Number (+91)"
                  value={contactWhatsapp}
                  onChange={(val) => {
                    setContactWhatsapp(val);
                    markTouched('contactWhatsapp');
                  }}
                  error={showFieldError('contactWhatsapp') || undefined}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="bulletin-website-input"
                  className="inline-flex items-center gap-1 text-xs font-bold text-[var(--ps-text)]"
                >
                  <Link2 className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                  <span>Registration / Website URL (Optional)</span>
                </label>
                <input
                  id="bulletin-website-input"
                  type="url"
                  value={contactWebsite}
                  onChange={(e) => setContactWebsite(e.target.value)}
                  onBlur={() => markTouched('contactWebsite')}
                  placeholder="https://example.com/register"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
                {showFieldError('contactWebsite') && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {showFieldError('contactWebsite')}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <CustomDateTimeInput
                  id="bulletin-expiry-input"
                  label="Display Until Date"
                  mode="date"
                  value={expiresAtDate}
                  onChange={setExpiresAtDate}
                  placeholder="Optional expiry date"
                  clearable
                  testId="bulletin-expiry-date-input"
                />
              </div>
            </div>

            {/* Linked Business Listing (Optional) — shown ONLY when user owns >= 1 listing and not posting for an official institution */}
            {userListings.length > 0 && !isOfficialInstitutionPost && (
              <div>
                <CustomSelectModal
                  id="bulletin-linked-listing"
                  label="Link to My Business / Product / Event (Optional)"
                  value={linkedListingId}
                  onChange={setLinkedListingId}
                  options={[
                    { value: '', label: 'None (Standalone Notice)' },
                    ...userListings.map((l) => ({
                      value: l.id,
                      label: `${l.title}${l.category ? ` (${l.category})` : ''}`,
                    })),
                  ]}
                  placeholder="None (Standalone Notice)"
                />
              </div>
            )}

            {/* Optional Event Venue MapCoordinatePicker */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-[var(--ps-text)]">
                      Event / Notice Venue Pin (Optional)
                    </div>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Pin the exact hall, ground, or locality (L1 Area / L2 Sub-Locality) on the map.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIncludeVenuePin((v) => !v)}
                  className={`min-h-[44px] rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                    includeVenuePin
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                  }`}
                >
                  {includeVenuePin ? 'Venue Pin Enabled' : 'Add Venue Pin'}
                </button>
              </div>

              {includeVenuePin && (
                <div className="space-y-3 pt-1">
                  <div className="space-y-1">
                    <label
                      htmlFor="bulletin-venue-label"
                      className="block text-xs font-bold text-[var(--ps-text)]"
                    >
                      Venue Name / Landmark <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="bulletin-venue-label"
                      type="text"
                      value={venueLabel}
                      onChange={(e) => setVenueLabel(e.target.value)}
                      onBlur={() => markTouched('venueLabel')}
                      placeholder="e.g., Peace Ground, Tuibong or YPA Hall, Hiangtam Lamka"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                    {showFieldError('venueLabel') && (
                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        {showFieldError('venueLabel')}
                      </p>
                    )}
                  </div>

                  <LocalityCombobox
                    label="Quick-Pick Locality / Area (Optional)"
                    allowCreate={false}
                    value={
                      venueLabel
                        ? { id: null, display_name: venueLabel }
                        : null
                    }
                    onSelect={(loc: LocalitySelection) => {
                      setVenueLabel(loc.breadcrumb || loc.display_name);
                      markTouched('venueLabel');
                      if (
                        typeof loc.lat === 'number' &&
                        typeof loc.lng === 'number' &&
                        Number.isFinite(loc.lat) &&
                        Number.isFinite(loc.lng)
                      ) {
                        setVenueCoords({ lat: loc.lat, lng: loc.lng });
                      }
                    }}
                    placeholder="Pick an L1 Area or L2 Sub-Locality to center pin..."
                  />

                  <MapCoordinatePicker
                    mode="point"
                    coordinates={venueCoords}
                    onChangeCoordinates={setVenueCoords}
                    label="Venue GPS Pin"
                    helperText="Click on the map or use GPS to mark the exact event venue."
                    submitAttempted={submitAttempted}
                  />
                </div>
              )}
            </div>
          </div>
        </FormModal>
      ) : (
        /* Plans & Free Trials Showcase Modal (used by /bulletin?plans=1 & Upgrade button) */
        isMounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            <div className="fixed inset-0 z-[95] flex items-center justify-center p-3 sm:p-5">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={onClose}
                className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs"
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.97, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 10 }}
                role="dialog"
                aria-modal="true"
                aria-label="Advertiser Subscription Plans"
                className="relative z-10 flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-3 border-b border-[var(--ps-border)] px-5 py-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base sm:text-lg font-extrabold text-[var(--ps-text)] flex items-center gap-2">
                        <Crown className="h-5 w-5 text-[var(--ps-accent)] shrink-0" />
                        <span>Unified Business &amp; Bulletin Plans</span>
                      </h2>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
                      Every unified subscription plan includes monthly Community Bulletin posts, or you can use a single Pay-Per Bulletin pass anytime.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Link
                      href="/pricing"
                      onClick={onClose}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)] px-3 py-1.5 text-xs font-bold text-[var(--ps-accent)] hover:opacity-95"
                    >
                      <span>Full Pricing Matrix</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                    <button
                      type="button"
                      onClick={onClose}
                      aria-label="Close plans modal"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-1">
                      <button
                        type="button"
                        onClick={() => setMode('compose')}
                        className="min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                      >
                        Compose Notice
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('plans')}
                        className="min-h-[36px] rounded-lg bg-[var(--ps-surface)] px-3 py-1.5 text-xs font-bold text-[var(--ps-text)] shadow-2xs cursor-pointer"
                      >
                        Advertiser Plans &amp; Trials
                      </button>
                    </div>

                    {activeSub && (
                      <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-1 text-[11px] font-bold text-[var(--ps-text)]">
                        Current: {activeSub.plan_name}
                      </span>
                    )}
                  </div>

                  {feedback && (
                    <div
                      role="alert"
                      className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                        feedback.type === 'error'
                          ? 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                          : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{feedback.text}</span>
                    </div>
                  )}

                  {isLoadingMeta ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {[0, 1, 2, 3].map((i) => (
                        <div key={i} className="dd-shimmer h-44 rounded-2xl" />
                      ))}
                    </div>
                  ) : plans.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
                      No paid plans are published right now. You can still publish any notice directly with Pay-Per-Post.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      {plans.map((plan) => {
                        const planTitle = plan.title || plan.name;
                        const isVip = plan.target_scope === 'selected_users';
                        const trialDays = Number(plan.trial_days || 0);
                        const ent = (plan.entitlements || {}) as Record<
                          string,
                          unknown
                        >;
                        const autoVerify = Boolean(ent.auto_verify_bulletins);
                        const isCurrent = activeSub?.plan_id === plan.id;

                        return (
                          <div
                            key={plan.id}
                            className={`rounded-2xl border p-4 flex flex-col justify-between gap-3.5 ${
                              isVip
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/6'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                            }`}
                          >
                            <div className="space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                                      {planTitle}
                                    </h3>
                                    {isVip && (
                                      <span className="rounded-full bg-[var(--ps-accent)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent-fg)]">
                                        Special Plan for You
                                      </span>
                                    )}
                                    {isCurrent && (
                                      <span className="rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                        Current Plan
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                                    {plan.info || plan.tagline || 'Unified local advertiser plan'}
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="text-base font-extrabold text-[var(--ps-text)] tabular-nums">
                                    ₹{Number(plan.price_inr || 0).toLocaleString('en-IN')}
                                  </div>
                                  <div className="text-[10px] text-[var(--ps-text-muted)]">
                                    / {plan.duration_days} days
                                  </div>
                                </div>
                              </div>

                              <ul className="space-y-1 text-[11px] text-[var(--ps-text-muted)] pt-1">
                                <li className="flex items-center gap-1.5">
                                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  <span>
                                    Up to {plan.max_monthly_posts} bulletins/month ({plan.max_active_bulletins} active)
                                  </span>
                                </li>
                                <li className="flex items-center gap-1.5">
                                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  <span>
                                    Up to {plan.max_images_per_post} images/post
                                    {plan.allow_youtube ? ' + YouTube Video Embeds' : ''}
                                  </span>
                                </li>
                                {autoVerify && (
                                  <li className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                                    <span>Auto-Verified Bulletins included</span>
                                  </li>
                                )}
                              </ul>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {isTrialEligible && trialDays > 0 && !isCurrent && (
                                <button
                                  type="button"
                                  disabled={isStartingTrialId === plan.id}
                                  onClick={() => void handleStartPlanTrial(plan)}
                                  className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-extrabold text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 cursor-pointer"
                                >
                                  <Sparkles className="h-3.5 w-3.5" />
                                  <span>
                                    {isStartingTrialId === plan.id
                                      ? 'Activating…'
                                      : `Start ${trialDays}-Day Free Trial`}
                                  </span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isCreatingPlanIntent === plan.id}
                                onClick={() => void handleSubscribePlan(plan)}
                                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 py-2 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 disabled:opacity-50 cursor-pointer"
                              >
                                <Megaphone className="h-3.5 w-3.5" />
                                <span>
                                  {isCreatingPlanIntent === plan.id
                                    ? 'Preparing…'
                                    : isCurrent
                                      ? 'Renew Plan'
                                      : 'Subscribe via UPI'}
                                </span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 p-3.5 text-xs text-[var(--ps-text-muted)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-[var(--ps-accent)] shrink-0 mt-0.5" />
                      <span>
                        Only need to post a single notice? Switch to <strong>Compose Notice</strong> and publish using Pay-Per-Post (from ₹49 for 3 days) without any subscription.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMode('compose')}
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-1.5 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                    >
                      <span>Compose Pay-Per Notice</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </motion.div>
            </div>
          </AnimatePresence>,
          document.body
        )
      )}

      {/* Pay-Per Checkout Modal after saving a Pay-Per bulletin */}
      {payPerPostTarget && (
        <PayPerCheckoutModal
          open={Boolean(payPerPostTarget)}
          onClose={() => {
            setPayPerPostTarget(null);
            onClose();
          }}
          moduleKey="bulletin_post"
          targetTable="bulletins"
          targetId={payPerPostTarget.id}
          targetTitle={payPerPostTarget.title}
          initialAddonIds={payPerPostTarget.hasYouTube ? ['video_boost'] : []}
          onSuccess={() => {
            setPayPerPostTarget(null);
            onPublished?.();
            onClose();
          }}
        />
      )}

      {/* Universal UPI Payment Modal for Subscription Plans */}
      {paymentIntent && (
        <UniversalPaymentModal
          open={Boolean(paymentIntent)}
          intent={paymentIntent}
          upiId={paymentUpiDetails.upiId}
          upiPayeeName={paymentUpiDetails.upiPayeeName}
          title="Advertiser Subscription Checkout"
          onClose={() => setPaymentIntent(null)}
          onSubmitted={() => {
            setPaymentIntent(null);
            void loadComposerMeta();
            onPublished?.();
          }}
        />
      )}

      {confirmDialog}
    </>
  );
}

export default BulletinComposerModal;
