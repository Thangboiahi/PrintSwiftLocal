'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DndContext,
  closestCenter,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  BarChart3,
  CalendarClock,
  Edit3,
  ExternalLink,
  Globe,
  ImagePlus,
  Loader2,
  Megaphone,
  MousePointerClick,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { FormModal } from '@/components/ui/FormModal';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import {
  DragHandleButton,
  MobileOrderButtons,
  SortablePreviewItem,
  useTouchSafeSensors,
} from '@/components/ui/SortablePreview';
import {
  StructuredDestinationLinker,
  inferDestinationTypeFromRow,
} from '@/components/workspaces/shared/StructuredDestinationLinker';
import { useHub } from '@/components/providers/AppConfigProvider';
import { useStagedMedia } from '@/hooks/useStagedMedia';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import type {
  AppAnnouncementRecord,
  AppAnnouncementType,
  AppBannerPlacement,
  AppBannerRecord,
  AppBannerThemeStyle,
  LinkedEntityDestinationType,
} from '@/lib/config/types';
import { buildTiptapDocFromPlainText } from '@/components/bulletin/BulletinContentRenderer';
import { useAuth } from '@/lib/store';
import { supabase } from '@/lib/supabase/client';
import type { MasterControlTabSharedProps } from './PaymentsGatewayTab';
import { bindSavedEntityImage } from '@/lib/supabase/storage';
import { guardWrite } from '@/lib/supabase/write-guard';
import {
  TargetingScopeSelector,
  TargetScopeBadge,
} from '@/components/workspaces/superadmin/TargetingScopeSelector';
import {
  buildTargetingDbColumns,
  extractTargetingDraft,
  normalizeTargetScope,
  validateTargetingDraft,
  type TargetScope,
} from '@/lib/targeting/matchTargetScope';

type UnifiedTypeFilter =
  | 'all'
  | 'announcement_offer'
  | 'festive_strip'
  | 'promo_banner';

type ScheduleStatusFilter =
  | 'all'
  | 'Live Now'
  | 'Scheduled'
  | 'Expired'
  | 'Inactive';

type ModalRecordKind = 'announcement' | 'banner';

interface UnifiedModalDraft {
  id?: string;
  kind: ModalRecordKind;
  // Announcement fields
  annType: AppAnnouncementType;
  badgeLabel: string;
  message: string;
  promoCode: string;
  ctaLabel: string;
  ctaUrl: string;
  priority: string;
  isDismissible: boolean;
  // Banner fields
  title: string;
  subtitle: string;
  imageUrl: string;
  placement: AppBannerPlacement;
  themeStyle: AppBannerThemeStyle;
  sponsorName: string;
  sortOrder: string;
  // v31b Structured Destination & Bulletin Cross-Post
  linkedEntityType: LinkedEntityDestinationType;
  linkedListingId: string | null;
  linkedProductId: string | null;
  linkedBulletinId: string | null;
  alsoPostToBulletin: boolean;
  bulletinLocalityId: string;
  bulletinLocalityName: string;
  bulletinExpiresAt: string;
  // Shared fields
  isActive: boolean;
  targetScope: TargetScope;
  targetHubIds: string[];
  targetLocalityIds: string[];
  targetCategoryIds: string[];
  targetListingIds: string[];
  targetProductIds: string[];
  startsAt: string;
  expiresAt: string;
}

const UNIFIED_TYPE_FILTER_OPTIONS: CustomSelectOption[] = [
  { value: 'all', label: 'All Types', description: 'Announcements, festive strips & promo banners' },
  { value: 'announcement_offer', label: 'Top Announcement / Offer', description: 'Header offers, notices, info & alerts' },
  { value: 'festive_strip', label: 'Festive Strip', description: 'Warm celebratory header ribbons' },
  { value: 'promo_banner', label: 'Promo Banner', description: 'Visual spotlight banners across pages' },
];

const STATUS_FILTER_OPTIONS: CustomSelectOption[] = [
  { value: 'all', label: 'All Statuses' },
  { value: 'Live Now', label: 'Live Now' },
  { value: 'Scheduled', label: 'Scheduled' },
  { value: 'Expired', label: 'Expired' },
  { value: 'Inactive', label: 'Inactive' },
];

const ANNOUNCEMENT_TYPE_OPTIONS: CustomSelectOption[] = [
  { value: 'offer', label: 'Offer', description: 'Theme-primary promotional tint' },
  { value: 'festive', label: 'Festive Strip', description: 'Warm amber & gold shimmer' },
  { value: 'announcement', label: 'Announcement', description: 'District-wide notice' },
  { value: 'info', label: 'Info', description: 'Clean architectural slate' },
  { value: 'alert', label: 'Alert', description: 'High-visibility urgent red' },
];

const PLACEMENT_OPTIONS: CustomSelectOption[] = [
  { value: 'landing_top', label: 'Landing Top', description: 'Right below Hero on homepage' },
  { value: 'landing_mid', label: 'Landing Mid', description: 'Mid-page between Pillars & Previews' },
  { value: 'explore_top', label: 'Explore Top', description: 'Top of Explore listings feed' },
  { value: 'marketplace_top', label: 'Marketplace Top', description: 'Above Marketplace product grid' },
  { value: 'bulletin_top', label: 'Bulletin Top', description: 'Above Community Bulletin feed' },
];

const THEME_STYLE_OPTIONS: CustomSelectOption[] = [
  { value: 'clean', label: 'Clean', description: 'Crisp surface card with accent CTA' },
  { value: 'primary', label: 'Primary', description: 'High-contrast accent banner' },
  { value: 'festive', label: 'Festive', description: 'Warm amber & gold celebration' },
  { value: 'dark', label: 'Dark', description: 'High-contrast deep slate card' },
];

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDatetimeLocalToIso(localValue: string): string | null {
  if (!localValue.trim()) return null;
  const date = new Date(localValue);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatCtr(impressions: number, clicks: number): string {
  if (!impressions || impressions <= 0) return '0.0%';
  return `${((clicks / impressions) * 100).toFixed(1)}%`;
}

function getScheduleStatus(
  isActive: boolean,
  startsAt?: string | null,
  expiresAt?: string | null
): { label: Exclude<ScheduleStatusFilter, 'all'>; tone: string } {
  if (!isActive) {
    return {
      label: 'Inactive',
      tone: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    };
  }
  const now = Date.now();
  if (startsAt && Date.parse(startsAt) > now) {
    return {
      label: 'Scheduled',
      tone: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
    };
  }
  if (expiresAt && Date.parse(expiresAt) <= now) {
    return {
      label: 'Expired',
      tone: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
    };
  }
  return {
    label: 'Live Now',
    tone: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  };
}

function getAnnouncementStripStyle(type: AppAnnouncementType): string {
  if (type === 'festive') {
    return 'border-amber-500/35 bg-amber-500/12 text-amber-950 dark:text-amber-100';
  }
  if (type === 'alert') {
    return 'border-rose-500/35 bg-rose-500/12 text-rose-950 dark:text-rose-100';
  }
  if (type === 'offer') {
    return 'border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 text-[var(--ps-text)]';
  }
  return 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]';
}

function getBannerPreviewStyle(theme: AppBannerThemeStyle): string {
  if (theme === 'festive') {
    return 'border-amber-500/35 bg-amber-500/12 text-amber-950 dark:text-amber-100';
  }
  if (theme === 'dark') {
    return 'border-slate-700 bg-slate-900 text-white';
  }
  if (theme === 'primary') {
    return 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]';
  }
  return 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]';
}

function buildEmptyDraft(kind: ModalRecordKind = 'announcement'): UnifiedModalDraft {
  const nowLocal = toDatetimeLocalValue(new Date().toISOString());
  return {
    kind,
    annType: 'offer',
    badgeLabel: kind === 'announcement' ? 'Festive Offer' : 'Sponsored',
    message: '',
    promoCode: '',
    ctaLabel: kind === 'banner' ? 'Learn More' : '',
    ctaUrl: kind === 'banner' ? '/explore' : '',
    priority: '10',
    isDismissible: true,
    title: '',
    subtitle: '',
    imageUrl: '',
    placement: 'landing_top',
    themeStyle: 'clean',
    sponsorName: '',
    sortOrder: '10',
    linkedEntityType: 'route',
    linkedListingId: null,
    linkedProductId: null,
    linkedBulletinId: null,
    alsoPostToBulletin: false,
    bulletinLocalityId: '',
    bulletinLocalityName: '',
    bulletinExpiresAt: '',
    isActive: true,
    targetScope: 'all',
    targetHubIds: [],
    targetLocalityIds: [],
    targetCategoryIds: [],
    targetListingIds: [],
    targetProductIds: [],
    startsAt: nowLocal,
    expiresAt: '',
  };
}

export function BannersOffersTab({
  onNotify,
  refreshGlobalConfig,
}: MasterControlTabSharedProps) {
  const { user } = useAuth();
  const { hubs, activeHub } = useHub();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();
  const toastNotice = useToastNotice();
  const sensors = useTouchSafeSensors();

  const emitToast = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      if (onNotify) {
        onNotify({ type, text });
      } else {
        toastNotice({ type, text });
      }
    },
    [onNotify, toastNotice]
  );

  const [announcements, setAnnouncements] = useState<AppAnnouncementRecord[]>([]);
  const [banners, setBanners] = useState<AppBannerRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Unified Filter & Search Bar State
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<UnifiedTypeFilter>('all');
  const [statusFilter, setStatusFilter] = useState<ScheduleStatusFilter>('all');

  // Add / Edit Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [initialDraft, setInitialDraft] = useState<UnifiedModalDraft | null>(null);
  const [draft, setDraft] = useState<UnifiedModalDraft | null>(null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [isSavingModal, setIsSavingModal] = useState(false);
  const stagedBannerImage = useStagedMedia({ preset: 'gallery', maxFiles: 1 });

  const duplicateActiveAnnouncement = useMemo(() => {
    if (!draft || draft.kind !== 'announcement' || !draft.isActive) return null;
    const nextMsg = draft.message.trim().toLowerCase();
    const nextPromo = draft.promoCode.trim().toUpperCase();
    if (!nextMsg) return null;
    return (
      announcements.find(
        (a) =>
          a.id !== draft.id &&
          a.is_active &&
          a.message.trim().toLowerCase() === nextMsg &&
          (a.promo_code || '').trim().toUpperCase() === nextPromo
      ) || null
    );
  }, [announcements, draft]);

  const loadAll = useCallback(async () => {
    setIsLoading(true);
    try {
      const [annRes, banRes] = await Promise.all([
        supabase
          .from('app_announcements')
          .select('*')
          .order('priority', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase
          .from('app_banners')
          .select('*')
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: false }),
      ]);

      if (!annRes.error && Array.isArray(annRes.data)) {
        setAnnouncements(
          annRes.data.map((row) => ({
            id: String(row.id),
            type: (row.type || 'info') as AppAnnouncementType,
            badge_label: row.badge_label ? String(row.badge_label) : null,
            message: String(row.message || ''),
            promo_code: row.promo_code ? String(row.promo_code) : null,
            cta_label: row.cta_label ? String(row.cta_label) : null,
            cta_url: row.cta_url ? String(row.cta_url) : null,
            linked_entity_type: inferDestinationTypeFromRow(row),
            linked_listing_id: row.linked_listing_id
              ? String(row.linked_listing_id)
              : null,
            linked_product_id: row.linked_product_id
              ? String(row.linked_product_id)
              : null,
            linked_bulletin_id: row.linked_bulletin_id
              ? String(row.linked_bulletin_id)
              : null,
            starts_at: row.starts_at ? String(row.starts_at) : null,
            expires_at: row.expires_at ? String(row.expires_at) : null,
            priority: Number(row.priority ?? 0),
            is_dismissible: Boolean(row.is_dismissible ?? true),
            is_active: Boolean(row.is_active ?? true),
            target_scope: normalizeTargetScope(row),
            target_hub_ids: Array.isArray(row.target_hub_ids)
              ? row.target_hub_ids.map(String)
              : [],
            target_locality_ids: Array.isArray(row.target_locality_ids)
              ? row.target_locality_ids.map(String)
              : [],
            target_category_ids: Array.isArray(row.target_category_ids)
              ? row.target_category_ids.map(String)
              : [],
            target_listing_ids: Array.isArray(row.target_listing_ids)
              ? row.target_listing_ids.map(String)
              : [],
            target_product_ids: Array.isArray(row.target_product_ids)
              ? row.target_product_ids.map(String)
              : [],
            is_global: Boolean(row.is_global ?? true),
            created_by: row.created_by ? String(row.created_by) : null,
            created_at: row.created_at ? String(row.created_at) : undefined,
          }))
        );
      }

      if (!banRes.error && Array.isArray(banRes.data)) {
        setBanners(
          banRes.data.map((row) => ({
            id: String(row.id),
            title: String(row.title || ''),
            subtitle: row.subtitle ? String(row.subtitle) : null,
            badge_text: row.badge_text ? String(row.badge_text) : null,
            image_url: row.image_url ? String(row.image_url) : null,
            cta_label: row.cta_label ? String(row.cta_label) : 'Learn More',
            target_url: String(row.target_url || '/explore'),
            promo_code: row.promo_code ? String(row.promo_code) : null,
            linked_entity_type: inferDestinationTypeFromRow(row),
            linked_listing_id: row.linked_listing_id
              ? String(row.linked_listing_id)
              : null,
            linked_product_id: row.linked_product_id
              ? String(row.linked_product_id)
              : null,
            linked_bulletin_id: row.linked_bulletin_id
              ? String(row.linked_bulletin_id)
              : null,
            placement: (row.placement || 'landing_top') as AppBannerPlacement,
            theme_style: (row.theme_style || 'clean') as AppBannerThemeStyle,
            sponsor_name: row.sponsor_name ? String(row.sponsor_name) : null,
            starts_at: row.starts_at ? String(row.starts_at) : null,
            expires_at: row.expires_at ? String(row.expires_at) : null,
            sort_order: Number(row.sort_order ?? 0),
            impressions_count: Number(row.impressions_count ?? 0),
            clicks_count: Number(row.clicks_count ?? 0),
            is_active: Boolean(row.is_active ?? true),
            target_scope: normalizeTargetScope(row),
            target_hub_ids: Array.isArray(row.target_hub_ids)
              ? row.target_hub_ids.map(String)
              : [],
            target_locality_ids: Array.isArray(row.target_locality_ids)
              ? row.target_locality_ids.map(String)
              : [],
            target_category_ids: Array.isArray(row.target_category_ids)
              ? row.target_category_ids.map(String)
              : [],
            target_listing_ids: Array.isArray(row.target_listing_ids)
              ? row.target_listing_ids.map(String)
              : [],
            target_product_ids: Array.isArray(row.target_product_ids)
              ? row.target_product_ids.map(String)
              : [],
            is_global: Boolean(row.is_global ?? true),
            created_by: row.created_by ? String(row.created_by) : null,
            created_at: row.created_at ? String(row.created_at) : undefined,
          }))
        );
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadAll();
    });
  }, [loadAll]);

  // Filtered lists
  const filteredAnnouncements = useMemo(() => {
    if (typeFilter === 'promo_banner') return [];
    const q = searchQuery.trim().toLowerCase();
    return announcements.filter((ann) => {
      if (typeFilter === 'festive_strip' && ann.type !== 'festive') return false;
      if (typeFilter === 'announcement_offer' && ann.type === 'festive') return false;
      if (statusFilter !== 'all') {
        const st = getScheduleStatus(ann.is_active, ann.starts_at, ann.expires_at).label;
        if (st !== statusFilter) return false;
      }
      if (!q) return true;
      return (
        ann.message.toLowerCase().includes(q) ||
        (ann.badge_label || '').toLowerCase().includes(q) ||
        (ann.promo_code || '').toLowerCase().includes(q) ||
        (ann.cta_label || '').toLowerCase().includes(q) ||
        (ann.cta_url || '').toLowerCase().includes(q) ||
        ann.type.toLowerCase().includes(q)
      );
    });
  }, [announcements, searchQuery, typeFilter, statusFilter]);

  const filteredBanners = useMemo(() => {
    if (typeFilter === 'announcement_offer' || typeFilter === 'festive_strip') return [];
    const q = searchQuery.trim().toLowerCase();
    return banners.filter((banner) => {
      if (statusFilter !== 'all') {
        const st = getScheduleStatus(
          banner.is_active,
          banner.starts_at,
          banner.expires_at
        ).label;
        if (st !== statusFilter) return false;
      }
      if (!q) return true;
      return (
        banner.title.toLowerCase().includes(q) ||
        (banner.subtitle || '').toLowerCase().includes(q) ||
        (banner.badge_text || '').toLowerCase().includes(q) ||
        (banner.promo_code || '').toLowerCase().includes(q) ||
        (banner.sponsor_name || '').toLowerCase().includes(q) ||
        banner.placement.toLowerCase().includes(q)
      );
    });
  }, [banners, searchQuery, typeFilter, statusFilter]);

  const isFiltered =
    searchQuery.trim() !== '' || typeFilter !== 'all' || statusFilter !== 'all';

  // Open Create / Edit Modals
  const openCreateModal = (defaultKind?: ModalRecordKind) => {
    const resolvedKind: ModalRecordKind =
      defaultKind ?? (typeFilter === 'promo_banner' ? 'banner' : 'announcement');
    const next = buildEmptyDraft(resolvedKind);
    if (resolvedKind === 'announcement' && typeFilter === 'festive_strip') {
      next.annType = 'festive';
      next.badgeLabel = 'Festive Special';
    }
    const maxAnnPriority = announcements.reduce((m, a) => Math.max(m, a.priority), 0);
    const maxBanOrder = banners.reduce((m, b) => Math.max(m, b.sort_order), 0);
    next.priority = String(maxAnnPriority + 10);
    next.sortOrder = String(maxBanOrder + 10);
    setInitialDraft(next);
    setDraft(next);
    setTouched({});
    setSubmitAttempted(false);
    stagedBannerImage.clearAll();
    setModalOpen(true);
  };

  const openEditAnnouncementModal = (ann: AppAnnouncementRecord) => {
    const targeting = extractTargetingDraft(ann);
    const next: UnifiedModalDraft = {
      id: ann.id,
      kind: 'announcement',
      annType: ann.type,
      badgeLabel: ann.badge_label || '',
      message: ann.message,
      promoCode: ann.promo_code || '',
      ctaLabel: ann.cta_label || '',
      ctaUrl: ann.cta_url || '',
      priority: String(ann.priority ?? 0),
      isDismissible: ann.is_dismissible,
      title: '',
      subtitle: '',
      imageUrl: '',
      placement: 'landing_top',
      themeStyle: 'clean',
      sponsorName: '',
      sortOrder: '10',
      linkedEntityType: ann.linked_entity_type || inferDestinationTypeFromRow(ann),
      linkedListingId: ann.linked_listing_id || null,
      linkedProductId: ann.linked_product_id || null,
      linkedBulletinId: ann.linked_bulletin_id || null,
      alsoPostToBulletin: Boolean(ann.linked_bulletin_id),
      bulletinLocalityId: '',
      bulletinLocalityName: '',
      bulletinExpiresAt: toDatetimeLocalValue(ann.expires_at),
      isActive: ann.is_active,
      targetScope: targeting.target_scope,
      targetHubIds: targeting.target_hub_ids,
      targetLocalityIds: targeting.target_locality_ids || [],
      targetCategoryIds: targeting.target_category_ids,
      targetListingIds: targeting.target_listing_ids,
      targetProductIds: targeting.target_product_ids,
      startsAt: toDatetimeLocalValue(ann.starts_at),
      expiresAt: toDatetimeLocalValue(ann.expires_at),
    };
    setInitialDraft(next);
    setDraft(next);
    setTouched({});
    setSubmitAttempted(false);
    stagedBannerImage.clearAll();
    setModalOpen(true);
  };

  const openEditBannerModal = (banner: AppBannerRecord) => {
    const targeting = extractTargetingDraft(banner);
    const next: UnifiedModalDraft = {
      id: banner.id,
      kind: 'banner',
      annType: 'offer',
      badgeLabel: banner.badge_text || '',
      message: '',
      promoCode: banner.promo_code || '',
      ctaLabel: banner.cta_label || 'Learn More',
      ctaUrl: banner.target_url || '/explore',
      priority: '10',
      isDismissible: true,
      title: banner.title,
      subtitle: banner.subtitle || '',
      imageUrl: banner.image_url || '',
      placement: banner.placement,
      themeStyle: banner.theme_style,
      sponsorName: banner.sponsor_name || '',
      sortOrder: String(banner.sort_order ?? 0),
      linkedEntityType: banner.linked_entity_type || inferDestinationTypeFromRow(banner),
      linkedListingId: banner.linked_listing_id || null,
      linkedProductId: banner.linked_product_id || null,
      linkedBulletinId: banner.linked_bulletin_id || null,
      alsoPostToBulletin: Boolean(banner.linked_bulletin_id),
      bulletinLocalityId: '',
      bulletinLocalityName: '',
      bulletinExpiresAt: toDatetimeLocalValue(banner.expires_at),
      isActive: banner.is_active,
      targetScope: targeting.target_scope,
      targetHubIds: targeting.target_hub_ids,
      targetLocalityIds: targeting.target_locality_ids || [],
      targetCategoryIds: targeting.target_category_ids,
      targetListingIds: targeting.target_listing_ids,
      targetProductIds: targeting.target_product_ids,
      startsAt: toDatetimeLocalValue(banner.starts_at),
      expiresAt: toDatetimeLocalValue(banner.expires_at),
    };
    setInitialDraft(next);
    setDraft(next);
    setTouched({});
    setSubmitAttempted(false);
    stagedBannerImage.clearAll();
    setModalOpen(true);
  };

  const handleCloseModal = () => {
    stagedBannerImage.clearAll();
    setModalOpen(false);
    setDraft(null);
    setInitialDraft(null);
    setTouched({});
    setSubmitAttempted(false);
  };

  // Validation
  const validationErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!draft) return errs;
    if (draft.kind === 'announcement') {
      if (!draft.message.trim()) {
        errs.message = 'Announcement message text is required.';
      }
    } else {
      if (!draft.title.trim()) {
        errs.title = 'Banner headline title is required.';
      }
      if (!draft.ctaUrl.trim()) {
        errs.ctaUrl = 'Link destination is required.';
      }
    }
    if (draft.linkedEntityType === 'external') {
      if (draft.ctaUrl.trim() && !/^https:\/\//i.test(draft.ctaUrl.trim())) {
        errs.ctaUrl = 'External destination URL must begin with https://';
      }
    } else if (draft.linkedEntityType === 'listing' && !draft.linkedListingId) {
      errs.ctaUrl = 'Select a live listing destination.';
    } else if (draft.linkedEntityType === 'product' && !draft.linkedProductId) {
      errs.ctaUrl = 'Select a live marketplace product destination.';
    }
    if (draft.startsAt && draft.expiresAt) {
      const startMs = Date.parse(draft.startsAt);
      const endMs = Date.parse(draft.expiresAt);
      if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs) {
        errs.expiresAt = 'Expiry time must be after start time.';
      }
    }
    const targetingErr = validateTargetingDraft({
      target_scope: draft.targetScope,
      target_hub_ids: draft.targetHubIds,
      target_locality_ids: draft.targetLocalityIds,
      target_category_ids: draft.targetCategoryIds,
      target_listing_ids: draft.targetListingIds,
      target_product_ids: draft.targetProductIds,
    });
    if (targetingErr) {
      errs.targeting = targetingErr;
    }
    return errs;
  }, [draft]);

  const isDirty = useMemo(() => {
    if (!draft || !initialDraft) return false;
    return (
      JSON.stringify(draft) !== JSON.stringify(initialDraft) ||
      stagedBannerImage.items.length > 0
    );
  }, [draft, initialDraft, stagedBannerImage.items.length]);

  const markTouched = (field: string) =>
    setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));

  const showFieldError = (field: string) =>
    Boolean((touched[field] || submitAttempted) && validationErrors[field]);

  // Cross-post helper: creates or updates a linked Community Bulletin post and returns its bulletin ID
  const upsertLinkedBulletinForPromo = async (params: {
    existingBulletinId: string | null;
    bannerId: string | null;
    headline: string;
    bodyCopy: string;
    promoCode: string | null;
    imageUrl: string | null;
    ctaLabel: string | null;
    targetUrl: string | null;
    linkedEntityType: LinkedEntityDestinationType;
    linkedListingId: string | null;
    linkedProductId: string | null;
    localityId: string | null;
    localityName: string | null;
    expiresAtIso: string | null;
    targetHubId: string | null;
  }): Promise<string | null> => {
    const resolvedHubId =
      params.targetHubId ||
      (activeHub?.id && !activeHub.id.startsWith('default-') ? activeHub.id : null);

    const promoLine = params.promoCode
      ? `\n\nPromo Code: ${params.promoCode.toUpperCase()}`
      : '';
    const ctaLine = params.targetUrl
      ? `\n${params.ctaLabel || 'View Offer'}: ${params.targetUrl}`
      : '';
    const contentText = `${params.bodyCopy || params.headline}${promoLine}${ctaLine}`.trim();

    const defaultExpiryIso =
      params.expiresAtIso ||
      new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

    const bulletinLinkedType =
      params.linkedEntityType === 'listing'
        ? 'listing'
        : params.linkedEntityType === 'product'
          ? 'product'
          : params.bannerId
            ? 'banner'
            : 'none';

    const bulletinPayload: Record<string, unknown> = {
      title: params.headline,
      excerpt: contentText.slice(0, 220),
      content_json: buildTiptapDocFromPlainText(contentText),
      category: params.bannerId ? 'advertisement' : 'announcement',
      author_id: user?.id ?? null,
      image_urls: params.imageUrl ? [params.imageUrl] : [],
      contact_channels: params.targetUrl ? { website: params.targetUrl } : {},
      hub_id: resolvedHubId,
      locality: params.localityName || activeHub?.name || 'Churachandpur',
      locality_id: params.localityId || null,
      linked_entity_type: bulletinLinkedType,
      linked_listing_id: params.linkedListingId || null,
      linked_product_id: params.linkedProductId || null,
      linked_banner_id: params.bannerId || null,
      linked_url: params.targetUrl || '/explore',
      is_pinned: true,
      is_verified: true,
      status: 'published',
      expires_at: defaultExpiryIso,
      paid_until: defaultExpiryIso,
    };

    const stripV31bBulletinCols = (obj: Record<string, unknown>) => {
      delete obj.linked_entity_type;
      delete obj.linked_product_id;
      delete obj.linked_banner_id;
      delete obj.linked_url;
      delete obj.locality_id;
    };

    if (params.existingBulletinId) {
      let { data, error } = await supabase
        .from('bulletins')
        .update(bulletinPayload)
        .eq('id', params.existingBulletinId)
        .select('id')
        .maybeSingle();

      if (
        error &&
        /(linked_entity_type|linked_product_id|linked_banner_id|linked_url|locality_id)/i.test(
          error.message
        )
      ) {
        stripV31bBulletinCols(bulletinPayload);
        const retry = await supabase
          .from('bulletins')
          .update(bulletinPayload)
          .eq('id', params.existingBulletinId)
          .select('id')
          .maybeSingle();
        data = retry.data;
        error = retry.error;
      }

      if (!error && data?.id) {
        return String(data.id);
      }
    }

    let { data: inserted, error: insertErr } = await supabase
      .from('bulletins')
      .insert(bulletinPayload)
      .select('id')
      .single();

    if (
      insertErr &&
      /(linked_entity_type|linked_product_id|linked_banner_id|linked_url|locality_id)/i.test(
        insertErr.message
      )
    ) {
      stripV31bBulletinCols(bulletinPayload);
      const retry = await supabase
        .from('bulletins')
        .insert(bulletinPayload)
        .select('id')
        .single();
      inserted = retry.data;
      insertErr = retry.error;
    }

    if (insertErr) {
      throw new Error(insertErr.message);
    }

    return inserted?.id ? String(inserted.id) : null;
  };

  // 1-tap Post to Bulletin on existing banner cards
  const handleQuickPostBannerToBulletin = async (banner: AppBannerRecord) => {
    setBusyKey(`bulletin:ban:${banner.id}`);
    setAppStatus('saving', 'Publishing banner to Community Bulletin...');
    try {
      const bulletinId = await upsertLinkedBulletinForPromo({
        existingBulletinId: banner.linked_bulletin_id || null,
        bannerId: banner.id,
        headline: banner.title,
        bodyCopy:
          banner.subtitle ||
          `${banner.badge_text ? `[${banner.badge_text}] ` : ''}${banner.title}`,
        promoCode: banner.promo_code,
        imageUrl: banner.image_url,
        ctaLabel: banner.cta_label || 'Learn More',
        targetUrl: banner.target_url,
        linkedEntityType: banner.linked_entity_type || inferDestinationTypeFromRow(banner),
        linkedListingId: banner.linked_listing_id || null,
        linkedProductId: banner.linked_product_id || null,
        localityId: null,
        localityName: null,
        expiresAtIso: banner.expires_at,
        targetHubId: banner.target_hub_ids?.[0] || null,
      });

      if (bulletinId) {
        await supabase
          .from('app_banners')
          .update({ linked_bulletin_id: bulletinId })
          .eq('id', banner.id);
        setBanners((prev) =>
          prev.map((item) =>
            item.id === banner.id
              ? { ...item, linked_bulletin_id: bulletinId }
              : item
          )
        );
      }

      setAppStatus('success', 'Cross-posted to Community Bulletin.');
      emitToast(
        'success',
        banner.linked_bulletin_id
          ? `Updated linked Bulletin post for "${banner.title}".`
          : `Published "${banner.title}" to Community Bulletin!`
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to cross-post banner to Bulletin.';
      setAppStatus('error', msg);
      emitToast('error', msg);
    } finally {
      setBusyKey(null);
    }
  };

  // Stage image locally inside modal for Promo Banner (zero upload until Save)
  const handleStageBannerImage = (file: File) => {
    if (!draft) return;
    stagedBannerImage.clearAll();
    stagedBannerImage.stageFiles([file]);
    emitToast('info', 'Banner image ready — it will upload when you save.');
  };

  // Save Modal (Create or Update with guardWrite + .select())
  const handleSubmitModal = async () => {
    if (!draft) return;

    if (draft.kind === 'announcement' && draft.isActive) {
      const nextMsg = draft.message.trim().toLowerCase();
      const nextPromo = draft.promoCode.trim().toUpperCase();
      const duplicateStrip = announcements.find(
        (a) =>
          a.id !== draft.id &&
          a.is_active &&
          a.message.trim().toLowerCase() === nextMsg &&
          (a.promo_code || '').trim().toUpperCase() === nextPromo
      );
      if (duplicateStrip) {
        emitToast(
          'info',
          `Warning: an active announcement strip with identical ${
            nextPromo ? `promo "${nextPromo}" & ` : ''
          }message already exists.`
        );
        const proceed = await confirm({
          title: 'Duplicate Active Announcement Strip',
          description: nextPromo
            ? `Another active strip already uses promo code "${nextPromo}" with this exact message.`
            : 'Another active announcement strip already has this exact message.',
          caution:
            'Publishing two identical active strips will stack duplicate banners at the top of public pages.',
          confirmLabel: 'Publish Anyway',
          cancelLabel: 'Review Strip',
          variant: 'warning',
        });
        if (!proceed) return;
      }
    }

    setIsSavingModal(true);
    setAppStatus('saving', draft.id ? 'Saving changes...' : 'Publishing...');
    let uploadedBannerPaths: string[] = [];
    let sessionAccessToken: string | undefined;
    try {
      const targetingCols = buildTargetingDbColumns(
        {
          target_scope: draft.targetScope,
          target_hub_ids: draft.targetHubIds,
          target_locality_ids: draft.targetLocalityIds,
          target_category_ids: draft.targetCategoryIds,
          target_listing_ids: draft.targetListingIds,
          target_product_ids: draft.targetProductIds,
        },
        { includeIsGlobal: true }
      );

      const stripExtendedCols = (obj: Record<string, unknown>) => {
        delete obj.target_scope;
        delete obj.target_locality_ids;
        delete obj.target_category_ids;
        delete obj.target_listing_ids;
        delete obj.target_product_ids;
        delete obj.linked_entity_type;
        delete obj.linked_listing_id;
        delete obj.linked_product_id;
        delete obj.linked_bulletin_id;
      };

      if (draft.kind === 'announcement') {
        let linkedBulletinId = draft.linkedBulletinId;
        if (draft.alsoPostToBulletin) {
          linkedBulletinId = await upsertLinkedBulletinForPromo({
            existingBulletinId: draft.linkedBulletinId,
            bannerId: null,
            headline: draft.badgeLabel.trim()
              ? `${draft.badgeLabel.trim()}: ${draft.message.trim().slice(0, 72)}`
              : draft.message.trim().slice(0, 84),
            bodyCopy: draft.message.trim(),
            promoCode: draft.promoCode.trim().toUpperCase() || null,
            imageUrl: null,
            ctaLabel: draft.ctaLabel.trim() || 'View Details',
            targetUrl: draft.ctaUrl.trim() || '/explore',
            linkedEntityType: draft.linkedEntityType,
            linkedListingId: draft.linkedListingId,
            linkedProductId: draft.linkedProductId,
            localityId: draft.bulletinLocalityId || null,
            localityName: draft.bulletinLocalityName || null,
            expiresAtIso:
              fromDatetimeLocalToIso(draft.bulletinExpiresAt) ||
              fromDatetimeLocalToIso(draft.expiresAt),
            targetHubId: draft.targetHubIds[0] || null,
          });
        }

        const payload: Record<string, unknown> = {
          type: draft.annType,
          badge_label: draft.badgeLabel.trim() || null,
          message: draft.message.trim(),
          promo_code: draft.promoCode.trim().toUpperCase() || null,
          cta_label: draft.ctaLabel.trim() || null,
          cta_url: draft.ctaUrl.trim() || null,
          linked_entity_type: draft.linkedEntityType,
          linked_listing_id: draft.linkedListingId,
          linked_product_id: draft.linkedProductId,
          linked_bulletin_id: linkedBulletinId,
          starts_at: fromDatetimeLocalToIso(draft.startsAt),
          expires_at: fromDatetimeLocalToIso(draft.expiresAt),
          priority: Number(draft.priority) || 0,
          is_dismissible: draft.isDismissible,
          ...targetingCols,
          is_active: draft.isActive,
        };

        let { error } = draft.id
          ? await guardWrite(
              supabase
                .from('app_announcements')
                .update(payload)
                .eq('id', draft.id)
                .select(),
              'App announcements'
            )
          : await guardWrite(
              supabase
                .from('app_announcements')
                .insert({ ...payload, created_by: user?.id ?? null })
                .select(),
              'App announcements'
            );

        if (
          error &&
          /(target_scope|target_category_ids|target_listing_ids|target_product_ids|linked_entity_type|linked_listing_id|linked_product_id|linked_bulletin_id)/i.test(
            error.message
          )
        ) {
          stripExtendedCols(payload);
          const retry = draft.id
            ? await guardWrite(
                supabase
                  .from('app_announcements')
                  .update(payload)
                  .eq('id', draft.id)
                  .select(),
                'App announcements'
              )
            : await guardWrite(
                supabase
                  .from('app_announcements')
                  .insert({ ...payload, created_by: user?.id ?? null })
                  .select(),
                'App announcements'
              );
          error = retry.error;
        }

        if (error) throw new Error(error.message);

        setAppStatus('success', draft.id ? 'Announcement updated.' : 'Announcement published.');
        emitToast(
          'success',
          draft.alsoPostToBulletin
            ? 'Announcement saved & cross-posted to Community Bulletin!'
            : draft.id
              ? 'Announcement strip updated.'
              : 'App-wide announcement strip published.'
        );
      } else {
        const titleClean = draft.title.trim();
        let finalImageUrl = draft.imageUrl.trim() || null;
        if (stagedBannerImage.items.length > 0) {
          setAppStatus('saving', 'Uploading banner image...');
          const {
            data: { session },
          } = await supabase.auth.getSession();
          sessionAccessToken = session?.access_token;
          const uploaded = await stagedBannerImage.uploadAll({
            entityType: 'banner_image',
            entityId: draft.id || undefined,
            retentionClass: 'ephemeral_ttl',
            ttlDays: 30,
            accessToken: sessionAccessToken,
          });
          uploadedBannerPaths = uploaded.storagePaths;
          if (uploaded.urls[0]) {
            finalImageUrl = uploaded.urls[0];
          }
        }
        const payload: Record<string, unknown> = {
          title: titleClean,
          subtitle: draft.subtitle.trim() || null,
          badge_text: draft.badgeLabel.trim() || null,
          image_url: finalImageUrl,
          cta_label: draft.ctaLabel.trim() || 'Learn More',
          target_url: draft.ctaUrl.trim(),
          promo_code: draft.promoCode.trim().toUpperCase() || null,
          linked_entity_type: draft.linkedEntityType,
          linked_listing_id: draft.linkedListingId,
          linked_product_id: draft.linkedProductId,
          linked_bulletin_id: draft.linkedBulletinId,
          placement: draft.placement,
          theme_style: draft.themeStyle,
          sponsor_name: draft.sponsorName.trim() || null,
          starts_at: fromDatetimeLocalToIso(draft.startsAt),
          expires_at: fromDatetimeLocalToIso(draft.expiresAt),
          sort_order: Number(draft.sortOrder) || 0,
          ...targetingCols,
          is_active: draft.isActive,
        };

        let savedResult = draft.id
          ? await guardWrite(
              supabase
                .from('app_banners')
                .update(payload)
                .eq('id', draft.id)
                .select(),
              'App banners'
            )
          : await guardWrite(
              supabase
                .from('app_banners')
                .insert({ ...payload, created_by: user?.id ?? null })
                .select(),
              'App banners'
            );

        if (
          savedResult.error &&
          /(target_scope|target_category_ids|target_listing_ids|target_product_ids|linked_entity_type|linked_listing_id|linked_product_id|linked_bulletin_id)/i.test(
            savedResult.error.message
          )
        ) {
          stripExtendedCols(payload);
          savedResult = draft.id
            ? await guardWrite(
                supabase
                  .from('app_banners')
                  .update(payload)
                  .eq('id', draft.id)
                  .select(),
                'App banners'
              )
            : await guardWrite(
                supabase
                  .from('app_banners')
                  .insert({ ...payload, created_by: user?.id ?? null })
                  .select(),
                'App banners'
              );
        }

        if (savedResult.error) throw new Error(savedResult.error.message);

        const savedBannerId =
          draft.id ||
          (Array.isArray(savedResult.data) && savedResult.data[0]?.id
            ? String(savedResult.data[0].id)
            : null);

        // v38b (MEDIA-X2): promote the upload so the daily purge-media cron keeps it
        await bindSavedEntityImage(
          'banner_image',
          savedBannerId,
          uploadedBannerPaths[0],
          !finalImageUrl && Boolean(draft.id)
        );

        if (draft.alsoPostToBulletin) {
          const bulletinId = await upsertLinkedBulletinForPromo({
            existingBulletinId: draft.linkedBulletinId,
            bannerId: savedBannerId,
            headline: titleClean,
            bodyCopy:
              draft.subtitle.trim() ||
              `${draft.badgeLabel.trim() ? `[${draft.badgeLabel.trim()}] ` : ''}${titleClean}`,
            promoCode: draft.promoCode.trim().toUpperCase() || null,
            imageUrl: finalImageUrl,
            ctaLabel: draft.ctaLabel.trim() || 'Learn More',
            targetUrl: draft.ctaUrl.trim(),
            linkedEntityType: draft.linkedEntityType,
            linkedListingId: draft.linkedListingId,
            linkedProductId: draft.linkedProductId,
            localityId: draft.bulletinLocalityId || null,
            localityName: draft.bulletinLocalityName || null,
            expiresAtIso:
              fromDatetimeLocalToIso(draft.bulletinExpiresAt) ||
              fromDatetimeLocalToIso(draft.expiresAt),
            targetHubId: draft.targetHubIds[0] || null,
          });

          if (bulletinId && savedBannerId) {
            await supabase
              .from('app_banners')
              .update({ linked_bulletin_id: bulletinId })
              .eq('id', savedBannerId);
          }
        }

        stagedBannerImage.clearAll();
        setAppStatus('success', draft.id ? 'Banner updated.' : 'Banner published.');
        emitToast(
          'success',
          draft.alsoPostToBulletin
            ? `Saved "${titleClean}" & published to Community Bulletin!`
            : draft.id
              ? `Updated promo banner "${titleClean}".`
              : `Published promo banner "${titleClean}".`
        );
      }

      setModalOpen(false);
      setDraft(null);
      setInitialDraft(null);
      await loadAll();
      await refreshGlobalConfig();
    } catch (err) {
      if (uploadedBannerPaths.length > 0) {
        await stagedBannerImage.rollback(
          uploadedBannerPaths,
          sessionAccessToken
        );
      }
      const msg =
        err instanceof Error ? err.message : 'Failed to save changes.';
      setAppStatus('error', msg);
      emitToast('error', msg);
    } finally {
      setIsSavingModal(false);
    }
  };

  // Quick Active Toggle (Announcements)
  const handleToggleAnnouncementActive = async (ann: AppAnnouncementRecord) => {
    const nextActive = !ann.is_active;
    setBusyKey(`toggle:ann:${ann.id}`);
    setAnnouncements((prev) =>
      prev.map((item) => (item.id === ann.id ? { ...item, is_active: nextActive } : item))
    );
    try {
      const { error } = await guardWrite(
        supabase
          .from('app_announcements')
          .update({ is_active: nextActive })
          .eq('id', ann.id)
          .select(),
        'App announcements'
      );
      if (error) throw new Error(error.message);
      emitToast(
        'success',
        nextActive ? 'Announcement activated.' : 'Announcement paused.'
      );
      await refreshGlobalConfig();
    } catch (err) {
      setAnnouncements((prev) =>
        prev.map((item) => (item.id === ann.id ? { ...item, is_active: ann.is_active } : item))
      );
      emitToast(
        'error',
        err instanceof Error ? err.message : 'Failed to toggle announcement.'
      );
    } finally {
      setBusyKey(null);
    }
  };

  // Quick Active Toggle (Banners)
  const handleToggleBannerActive = async (banner: AppBannerRecord) => {
    const nextActive = !banner.is_active;
    setBusyKey(`toggle:ban:${banner.id}`);
    setBanners((prev) =>
      prev.map((item) => (item.id === banner.id ? { ...item, is_active: nextActive } : item))
    );
    try {
      const { error } = await guardWrite(
        supabase
          .from('app_banners')
          .update({ is_active: nextActive })
          .eq('id', banner.id)
          .select(),
        'App banners'
      );
      if (error) throw new Error(error.message);
      emitToast(
        'success',
        nextActive
          ? `Activated banner "${banner.title}".`
          : `Paused banner "${banner.title}".`
      );
      await refreshGlobalConfig();
    } catch (err) {
      setBanners((prev) =>
        prev.map((item) =>
          item.id === banner.id ? { ...item, is_active: banner.is_active } : item
        )
      );
      emitToast(
        'error',
        err instanceof Error ? err.message : 'Failed to toggle banner.'
      );
    } finally {
      setBusyKey(null);
    }
  };

  // Delete Handlers
  const handleDeleteAnnouncement = async (ann: AppAnnouncementRecord) => {
    const ok = await confirm({
      title: 'Delete Announcement Strip?',
      description: `Permanently delete "${ann.message.slice(0, 72)}" from the rotating app-wide strip?`,
      confirmLabel: 'Delete Announcement',
      variant: 'danger',
    });
    if (!ok) return;
    setBusyKey(`del:ann:${ann.id}`);
    try {
      const { error } = await guardWrite(
        supabase
          .from('app_announcements')
          .delete()
          .eq('id', ann.id)
          .select(),
        'App announcements'
      );
      if (error) throw new Error(error.message);
      setAnnouncements((prev) => prev.filter((item) => item.id !== ann.id));
      emitToast('success', 'Announcement deleted.');
      await refreshGlobalConfig();
    } catch (err) {
      emitToast(
        'error',
        err instanceof Error ? err.message : 'Failed to delete announcement.'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteBanner = async (banner: AppBannerRecord) => {
    const ok = await confirm({
      title: `Delete "${banner.title}"?`,
      description: 'This removes the promotional banner immediately across all targeted hubs.',
      confirmLabel: 'Delete Banner',
      variant: 'danger',
    });
    if (!ok) return;
    setBusyKey(`del:ban:${banner.id}`);
    try {
      const { error } = await guardWrite(
        supabase.from('app_banners').delete().eq('id', banner.id).select(),
        'App banners'
      );
      if (error) throw new Error(error.message);
      setBanners((prev) => prev.filter((item) => item.id !== banner.id));
      emitToast('success', `Deleted banner "${banner.title}".`);
      await refreshGlobalConfig();
    } catch (err) {
      emitToast(
        'error',
        err instanceof Error ? err.message : 'Failed to delete banner.'
      );
    } finally {
      setBusyKey(null);
    }
  };

  // Drag & Drop + Touch Order Reordering (Announcements — higher priority = shown first)
  const persistAnnouncementOrder = async (nextOrdered: AppAnnouncementRecord[]) => {
    const prevSnapshot = announcements;
    const total = nextOrdered.length;
    const withPriorities = nextOrdered.map((item, idx) => ({
      ...item,
      priority: (total - idx) * 10,
    }));
    setAnnouncements(withPriorities);
    setBusyKey('reorder:ann');
    try {
      const changed = withPriorities.filter((item) => {
        const orig = prevSnapshot.find((o) => o.id === item.id);
        return orig && orig.priority !== item.priority;
      });
      if (changed.length === 0) return;
      const results = await Promise.all(
        changed.map((item) =>
          guardWrite(
            supabase
              .from('app_announcements')
              .update({ priority: item.priority })
              .eq('id', item.id)
              .select(),
            'App announcements'
          )
        )
      );
      const firstErr = results.find((r) => r.error)?.error;
      if (firstErr) throw new Error(firstErr.message);
      emitToast('success', 'Updated announcement priority order.');
      await refreshGlobalConfig();
    } catch (err) {
      setAnnouncements(prevSnapshot);
      emitToast(
        'error',
        err instanceof Error ? err.message : 'Failed to save announcement order.'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleAnnouncementDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = announcements.findIndex((a) => a.id === String(active.id));
    const newIndex = announcements.findIndex((a) => a.id === String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    void persistAnnouncementOrder(arrayMove(announcements, oldIndex, newIndex));
  };

  const moveAnnouncementByStep = (id: string, delta: -1 | 1) => {
    const idx = announcements.findIndex((a) => a.id === id);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= announcements.length) return;
    void persistAnnouncementOrder(arrayMove(announcements, idx, targetIdx));
  };

  // Drag & Drop + Touch Order Reordering (Banners — lower sort_order = shown first)
  const persistBannerOrder = async (nextOrdered: AppBannerRecord[]) => {
    const prevSnapshot = banners;
    const withOrders = nextOrdered.map((item, idx) => ({
      ...item,
      sort_order: (idx + 1) * 10,
    }));
    setBanners(withOrders);
    setBusyKey('reorder:ban');
    try {
      const changed = withOrders.filter((item) => {
        const orig = prevSnapshot.find((o) => o.id === item.id);
        return orig && orig.sort_order !== item.sort_order;
      });
      if (changed.length === 0) return;
      const results = await Promise.all(
        changed.map((item) =>
          guardWrite(
            supabase
              .from('app_banners')
              .update({ sort_order: item.sort_order })
              .eq('id', item.id)
              .select(),
            'App banners'
          )
        )
      );
      const firstErr = results.find((r) => r.error)?.error;
      if (firstErr) throw new Error(firstErr.message);
      emitToast('success', 'Updated promotional banner display order.');
      await refreshGlobalConfig();
    } catch (err) {
      setBanners(prevSnapshot);
      emitToast(
        'error',
        err instanceof Error ? err.message : 'Failed to save banner order.'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleBannerDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = banners.findIndex((b) => b.id === String(active.id));
    const newIndex = banners.findIndex((b) => b.id === String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    void persistBannerOrder(arrayMove(banners, oldIndex, newIndex));
  };

  const moveBannerByStep = (id: string, delta: -1 | 1) => {
    const idx = banners.findIndex((b) => b.id === id);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= banners.length) return;
    void persistBannerOrder(arrayMove(banners, idx, targetIdx));
  };

  const totalCount = announcements.length + banners.length;
  const visibleCount = filteredAnnouncements.length + filteredBanners.length;

  const showAnnouncementsSection = typeFilter !== 'promo_banner';
  const showBannersSection =
    typeFilter !== 'announcement_offer' && typeFilter !== 'festive_strip';

  return (
    <div
      data-testid="announcements-banners-desk"
      className="space-y-5 text-xs text-[var(--ps-text)]"
    >
      {confirmDialog}

      {/* Unified Top Bar: Title + Count + Type Filter + Search + Reload + Add CTA */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5 shadow-2xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
              <Megaphone className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-[var(--ps-text)]">
                  Announcements &amp; Banners
                </h2>
                <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                  {isFiltered ? `${visibleCount} / ${totalCount}` : totalCount}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                Unified desk for top rotating announcement strips, festive ribbons, and scheduled promo banners.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={isLoading}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Reload</span>
            </button>
            <button
              type="button"
              data-testid="add-announcement-banner-btn"
              onClick={() => openCreateModal()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 cursor-pointer"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Announcement / Banner</span>
            </button>
          </div>
        </div>

        {/* Search + Unified Type Filter + Status Filter */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <div className="relative sm:col-span-5">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search headline, message, promo code, CTA…"
              className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-9 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="sm:col-span-4">
            <CustomSelectModal
              label="Filter by Type"
              hideLabel
              value={typeFilter}
              onChange={(val) => setTypeFilter(val as UnifiedTypeFilter)}
              options={UNIFIED_TYPE_FILTER_OPTIONS}
              placeholder="All Types"
            />
          </div>

          <div className="sm:col-span-3">
            <CustomSelectModal
              label="Filter by Status"
              hideLabel
              value={statusFilter}
              onChange={(val) => setStatusFilter(val as ScheduleStatusFilter)}
              options={STATUS_FILTER_OPTIONS}
              placeholder="All Statuses"
            />
          </div>
        </div>
      </div>

      {/* Loading Skeletons */}
      {isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-28 rounded-2xl dd-shimmer" />
          ))}
        </div>
      ) : (
        <div className="space-y-5">
          {/* SECTION 1: TOP ANNOUNCEMENTS & FESTIVE STRIPS */}
          {showAnnouncementsSection && (
            <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
                    <span>
                      Top Announcements &amp; Festive Strips ({filteredAnnouncements.length})
                    </span>
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    Drag cards to set rotating priority order. Higher rows appear first above the storefront header.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openCreateModal('announcement')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Strip</span>
                </button>
              </div>

              {filteredAnnouncements.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center space-y-2">
                  <p className="text-xs font-semibold text-[var(--ps-text-muted)]">
                    {isFiltered
                      ? 'No announcement strips match the active filters.'
                      : 'No top announcement strips scheduled yet.'}
                  </p>
                  {!isFiltered && (
                    <button
                      type="button"
                      onClick={() => openCreateModal('announcement')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Create First Announcement Strip</span>
                    </button>
                  )}
                </div>
              ) : (
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleAnnouncementDragEnd}
                >
                  <SortableContext
                    items={filteredAnnouncements.map((a) => a.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className="space-y-2.5">
                      {filteredAnnouncements.map((ann, idx) => {
                        const sched = getScheduleStatus(
                          ann.is_active,
                          ann.starts_at,
                          ann.expires_at
                        );
                        const isBusy =
                          busyKey === `toggle:ann:${ann.id}` ||
                          busyKey === `del:ann:${ann.id}`;

                        return (
                          <SortablePreviewItem
                            key={ann.id}
                            id={ann.id}
                            disabled={isFiltered}
                            dragLabel={`Reorder announcement ${ann.badge_label || ann.message}`}
                          >
                            {({ dragHandleProps }) => (
                              <div
                                className={`rounded-2xl border p-3.5 transition-colors space-y-2.5 ${
                                  ann.is_active
                                    ? 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                                    : 'border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)]/55 opacity-70'
                                }`}
                              >
                                {/* Card Top Row */}
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div className="flex items-start gap-2 min-w-0 flex-1">
                                    {!isFiltered && (
                                      <DragHandleButton
                                        handleProps={dragHandleProps}
                                        compact
                                      />
                                    )}
                                    <div className="min-w-0 flex-1 space-y-1.5">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="rounded-md bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--ps-accent)]">
                                          {ann.type === 'festive'
                                            ? 'Festive Strip'
                                            : ann.type}
                                        </span>
                                        <span
                                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${sched.tone}`}
                                        >
                                          {sched.label}
                                        </span>
                                        <TargetScopeBadge
                                          record={ann}
                                          lookups={{
                                            hubNameById: new Map(
                                              hubs.map((h) => [h.id, h.name])
                                            ),
                                          }}
                                        />
                                        {(ann.starts_at || ann.expires_at) && (
                                          <span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--ps-text-muted)]">
                                            <CalendarClock className="h-3 w-3" aria-hidden="true" />
                                            {ann.starts_at
                                              ? formatShortDate(ann.starts_at)
                                              : 'Immediate'}
                                            {' → '}
                                            {ann.expires_at
                                              ? formatShortDate(ann.expires_at)
                                              : 'No expiry'}
                                          </span>
                                        )}
                                      </div>

                                      {/* Live Strip Preview */}
                                      <div
                                        className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-xs ${getAnnouncementStripStyle(ann.type)}`}
                                      >
                                        {ann.badge_label && (
                                          <span className="rounded-md bg-[var(--ps-accent)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent-fg)]">
                                            {ann.badge_label}
                                          </span>
                                        )}
                                        <span className="font-semibold break-words">
                                          {ann.message}
                                        </span>
                                        {ann.promo_code && (
                                          <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-current/40 px-1.5 py-0.5 font-mono text-[10px] font-bold">
                                            <Tag className="h-2.5 w-2.5" aria-hidden="true" />
                                            {ann.promo_code}
                                          </span>
                                        )}
                                        {ann.cta_label && (
                                          <span className="inline-flex items-center gap-1 underline font-bold text-[11px]">
                                            {ann.cta_label}
                                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                </div>

                                {/* Card Footer Actions */}
                                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)]/70 pt-2">
                                  <div className="flex items-center gap-2">
                                    {!isFiltered && (
                                      <MobileOrderButtons
                                        canMoveUp={idx > 0}
                                        canMoveDown={idx < filteredAnnouncements.length - 1}
                                        onMoveUp={() => moveAnnouncementByStep(ann.id, -1)}
                                        onMoveDown={() => moveAnnouncementByStep(ann.id, 1)}
                                        itemLabel={ann.badge_label || 'Announcement'}
                                      />
                                    )}
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={ann.is_active}
                                      disabled={isBusy}
                                      onClick={() => void handleToggleAnnouncementActive(ann)}
                                      className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3 text-[11px] font-bold transition cursor-pointer ${
                                        ann.is_active
                                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                      }`}
                                    >
                                      <span
                                        className={`inline-block h-2.5 w-2.5 rounded-full ${
                                          ann.is_active ? 'bg-emerald-500' : 'bg-slate-400'
                                        }`}
                                      />
                                      <span>{ann.is_active ? 'Active' : 'Paused'}</span>
                                    </button>
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openEditAnnouncementModal(ann)}
                                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
                                    >
                                      <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>Edit</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleDeleteAnnouncement(ann)}
                                      aria-label="Delete announcement"
                                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:border-rose-500/50 hover:text-rose-600 cursor-pointer"
                                    >
                                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}
                          </SortablePreviewItem>
                        );
                      })}
                    </div>
                  </SortableContext>
                </DndContext>
              )}
            </section>
          )}

          {/* SECTION 2: PROMOTIONAL BANNERS */}
          {showBannersSection && (
            <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-2">
                    <BarChart3 className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
                    <span>Promotional Banners ({filteredBanners.length})</span>
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    Drag cards to control banner sequence across landing, explore, marketplace, and bulletin placements.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openCreateModal('banner')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Banner</span>
                </button>
              </div>

              {filteredBanners.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center space-y-2">
                  <p className="text-xs font-semibold text-[var(--ps-text-muted)]">
                    {isFiltered
                      ? 'No promotional banners match the active filters.'
                      : 'No promotional banners scheduled yet.'}
                  </p>
                  {!isFiltered && (
                    <button
                      type="button"
                      onClick={() => openCreateModal('banner')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Create First Promo Banner</span>
                    </button>
                  )}
                </div>
              ) : (
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleBannerDragEnd}
                >
                  <SortableContext
                    items={filteredBanners.map((b) => b.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className="space-y-2.5">
                      {filteredBanners.map((banner, idx) => {
                        const sched = getScheduleStatus(
                          banner.is_active,
                          banner.starts_at,
                          banner.expires_at
                        );
                        const placementLabel =
                          PLACEMENT_OPTIONS.find((p) => p.value === banner.placement)
                            ?.label || banner.placement;
                        const isBusy =
                          busyKey === `toggle:ban:${banner.id}` ||
                          busyKey === `del:ban:${banner.id}`;

                        return (
                          <SortablePreviewItem
                            key={banner.id}
                            id={banner.id}
                            disabled={isFiltered}
                            dragLabel={`Reorder banner ${banner.title}`}
                          >
                            {({ dragHandleProps }) => (
                              <div
                                className={`rounded-2xl border p-3.5 transition-colors space-y-2.5 ${
                                  banner.is_active
                                    ? 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                                    : 'border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)]/55 opacity-70'
                                }`}
                              >
                                <div className="flex items-start gap-2.5">
                                  {!isFiltered && (
                                    <DragHandleButton
                                      handleProps={dragHandleProps}
                                      compact
                                    />
                                  )}
                                  <div className="min-w-0 flex-1 space-y-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="rounded-md bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--ps-accent)]">
                                        {placementLabel}
                                      </span>
                                      <span
                                        className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${sched.tone}`}
                                      >
                                        {sched.label}
                                      </span>
                                      <TargetScopeBadge
                                        record={banner}
                                        lookups={{
                                          hubNameById: new Map(
                                            hubs.map((h) => [h.id, h.name])
                                          ),
                                        }}
                                      />
                                      <span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--ps-text-muted)]">
                                        <MousePointerClick className="h-3 w-3" aria-hidden="true" />
                                        {banner.impressions_count} views · {banner.clicks_count} clicks ({formatCtr(banner.impressions_count, banner.clicks_count)})
                                      </span>
                                    </div>

                                    {/* Live Banner Preview */}
                                    <div
                                      className={`flex flex-col gap-2.5 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between ${getBannerPreviewStyle(banner.theme_style)}`}
                                    >
                                      <div className="flex items-center gap-3 min-w-0">
                                        {banner.image_url && (
                                          // eslint-disable-next-line @next/next/no-img-element
                                          <img
                                            src={banner.image_url}
                                            alt={banner.title}
                                            className="h-12 w-16 shrink-0 rounded-lg object-cover border border-black/10"
                                          />
                                        )}
                                        <div className="min-w-0">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            {banner.badge_text && (
                                              <span className="rounded-md bg-black/15 px-1.5 py-0.5 text-[10px] font-extrabold uppercase">
                                                {banner.badge_text}
                                              </span>
                                            )}
                                            {banner.promo_code && (
                                              <span className="rounded-md border border-dashed border-current/40 px-1.5 py-0.5 font-mono text-[10px] font-bold">
                                                {banner.promo_code}
                                              </span>
                                            )}
                                          </div>
                                          <p className="mt-0.5 text-sm font-bold leading-snug truncate">
                                            {banner.title}
                                          </p>
                                          {banner.subtitle && (
                                            <p className="text-[11px] opacity-85 line-clamp-1">
                                              {banner.subtitle}
                                            </p>
                                          )}
                                        </div>
                                      </div>

                                      <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-current/25 px-2.5 py-1.5 text-[11px] font-bold">
                                        <span>{banner.cta_label || 'Learn More'}</span>
                                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                      </span>
                                    </div>

                                    {(banner.starts_at || banner.expires_at || banner.sponsor_name) && (
                                      <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-[var(--ps-text-muted)]">
                                        {(banner.starts_at || banner.expires_at) && (
                                          <span className="inline-flex items-center gap-1">
                                            <CalendarClock className="h-3 w-3" aria-hidden="true" />
                                            {banner.starts_at
                                              ? formatShortDate(banner.starts_at)
                                              : 'Immediate'}
                                            {' → '}
                                            {banner.expires_at
                                              ? formatShortDate(banner.expires_at)
                                              : 'No expiry'}
                                          </span>
                                        )}
                                        {banner.sponsor_name && (
                                          <span>Sponsor: {banner.sponsor_name}</span>
                                        )}
                                        <span className="font-mono truncate">
                                          Target: {banner.target_url}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                </div>

                                {/* Card Footer Actions */}
                                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)]/70 pt-2">
                                  <div className="flex items-center gap-2">
                                    {!isFiltered && (
                                      <MobileOrderButtons
                                        canMoveUp={idx > 0}
                                        canMoveDown={idx < filteredBanners.length - 1}
                                        onMoveUp={() => moveBannerByStep(banner.id, -1)}
                                        onMoveDown={() => moveBannerByStep(banner.id, 1)}
                                        itemLabel={banner.title}
                                      />
                                    )}
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={banner.is_active}
                                      disabled={isBusy}
                                      onClick={() => void handleToggleBannerActive(banner)}
                                      className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3 text-[11px] font-bold transition cursor-pointer ${
                                        banner.is_active
                                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                      }`}
                                    >
                                      <span
                                        className={`inline-block h-2.5 w-2.5 rounded-full ${
                                          banner.is_active ? 'bg-emerald-500' : 'bg-slate-400'
                                        }`}
                                      />
                                      <span>{banner.is_active ? 'Active' : 'Paused'}</span>
                                    </button>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={
                                        isBusy || busyKey === `bulletin:ban:${banner.id}`
                                      }
                                      onClick={() =>
                                        void handleQuickPostBannerToBulletin(banner)
                                      }
                                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition cursor-pointer ${
                                        banner.linked_bulletin_id
                                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)]'
                                      }`}
                                    >
                                      {busyKey === `bulletin:ban:${banner.id}` ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                                      )}
                                      <span>
                                        {banner.linked_bulletin_id
                                          ? 'Sync Bulletin'
                                          : 'Post to Bulletin'}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openEditBannerModal(banner)}
                                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
                                    >
                                      <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>Edit</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleDeleteBanner(banner)}
                                      aria-label={`Delete ${banner.title}`}
                                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:border-rose-500/50 hover:text-rose-600 cursor-pointer"
                                    >
                                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}
                          </SortablePreviewItem>
                        );
                      })}
                    </div>
                  </SortableContext>
                </DndContext>
              )}
            </section>
          )}
        </div>
      )}

      {/* UNIFIED ADD / EDIT MODAL (useModalLock-protected via FormModal + Live Mini Preview) */}
      {modalOpen && draft && (
        <FormModal
          isOpen={modalOpen}
          title={
            draft.id
              ? draft.kind === 'announcement'
                ? 'Edit Announcement Strip'
                : 'Edit Promotional Banner'
              : 'New Announcement or Promo Banner'
          }
          subtitle="Preview updates live below as you configure copy, promo code, CTA link, schedule, and hub targeting."
          hints={[
            'Use Announcement / Offer Row for slim rotating ribbons at the very top of the app.',
            'Use Promo Banner for rich image/headline banners placed on Landing, Explore, Marketplace, or Bulletin.',
            'Link directly to an App Route, a verified Listing Storefront, a Marketplace Product, or an external HTTPS page.',
          ]}
          isDirty={isDirty}
          isValid={Object.keys(validationErrors).length === 0}
          validationSummary={Object.values(validationErrors)}
          onSubmitAttempt={() => setSubmitAttempted(true)}
          submitLabel={
            draft.id
              ? 'Save Changes'
              : draft.kind === 'announcement'
                ? 'Publish Strip'
                : 'Publish Banner'
          }
          confirmSubmitTitle={
            draft.id
              ? 'Save Announcement / Banner Changes?'
              : `Publish ${draft.kind === 'announcement' ? 'Announcement Strip' : 'Promo Banner'}?`
          }
          confirmSubmitDescription="Writes directly to Supabase and refreshes the live app configuration across targeted hubs."
          confirmSubmitCaution={
            duplicateActiveAnnouncement
              ? `Warning: an active announcement strip already exists with identical ${
                  duplicateActiveAnnouncement.promo_code
                    ? `promo "${duplicateActiveAnnouncement.promo_code}" and `
                    : ''
                }message.`
              : undefined
          }
          confirmSubmitVariant={duplicateActiveAnnouncement ? 'warning' : 'info'}
          successToastMessage={false}
          isSubmitting={isSavingModal}
          maxWidthClassName="max-w-2xl"
          onSubmit={handleSubmitModal}
          onClose={handleCloseModal}
        >
          <div className="space-y-4">
            {duplicateActiveAnnouncement && (
              <div
                role="alert"
                data-testid="duplicate-announcement-warning"
                className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/12 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300"
              >
                <span className="font-bold">Duplicate Strip Warning:</span>
                <span>
                  Another active announcement already has this exact{' '}
                  {duplicateActiveAnnouncement.promo_code
                    ? `promo code (${duplicateActiveAnnouncement.promo_code}) & `
                    : ''}
                  message.
                </span>
              </div>
            )}
            {/* LIVE MINI PREVIEW (Mobile-accurate) */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Live Mobile Preview
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <TargetScopeBadge
                    record={{
                      target_scope: draft.targetScope,
                      target_hub_ids: draft.targetHubIds,
                      target_category_ids: draft.targetCategoryIds,
                      target_listing_ids: draft.targetListingIds,
                      target_product_ids: draft.targetProductIds,
                    }}
                    lookups={{
                      hubNameById: new Map(hubs.map((h) => [h.id, h.name])),
                    }}
                  />
                  <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                    {draft.kind === 'announcement'
                      ? `Top Strip · ${draft.annType}`
                      : `Banner · ${
                          PLACEMENT_OPTIONS.find((p) => p.value === draft.placement)
                            ?.label || draft.placement
                        }`}
                  </span>
                </div>
              </div>

              {draft.kind === 'announcement' ? (
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs ${getAnnouncementStripStyle(draft.annType)}`}
                >
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    {draft.badgeLabel.trim() && (
                      <span className="rounded-md bg-[var(--ps-accent)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent-fg)]">
                        {draft.badgeLabel.trim()}
                      </span>
                    )}
                    <span className="font-semibold">
                      {draft.message.trim() || 'Your announcement message appears here…'}
                    </span>
                    {draft.promoCode.trim() && (
                      <span className="rounded-md border border-dashed border-current/45 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase">
                        {draft.promoCode.trim().toUpperCase()}
                      </span>
                    )}
                  </div>
                  {draft.ctaLabel.trim() && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold underline shrink-0">
                      {draft.ctaLabel.trim()}
                      <ExternalLink className="h-3 w-3" />
                    </span>
                  )}
                </div>
              ) : (
                <div
                  className={`flex flex-col gap-2.5 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between ${getBannerPreviewStyle(draft.themeStyle)}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {draft.imageUrl.trim() && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={draft.imageUrl.trim()}
                        alt="Banner preview"
                        className="h-12 w-16 shrink-0 rounded-lg object-cover border border-black/15"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {draft.badgeLabel.trim() && (
                          <span className="rounded-md bg-black/15 px-1.5 py-0.5 text-[10px] font-extrabold uppercase">
                            {draft.badgeLabel.trim()}
                          </span>
                        )}
                        {draft.promoCode.trim() && (
                          <span className="rounded-md border border-dashed border-current/45 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase">
                            {draft.promoCode.trim().toUpperCase()}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-sm font-bold leading-snug">
                        {draft.title.trim() || 'Your promotional banner headline…'}
                      </p>
                      {draft.subtitle.trim() && (
                        <p className="text-[11px] opacity-85 line-clamp-2">
                          {draft.subtitle.trim()}
                        </p>
                      )}
                    </div>
                  </div>
                  <span className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg border border-current/30 px-3 py-1.5 text-[11px] font-bold">
                    {draft.ctaLabel.trim() || 'Learn More'}
                    <ExternalLink className="h-3 w-3" />
                  </span>
                </div>
              )}
            </div>

            {/* Record Type Selector (Announcement Row vs Promo Banner) */}
            {!draft.id && (
              <div>
                <span className="mb-1.5 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Format Type
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      {
                        id: 'announcement',
                        label: 'Announcement / Offer Row',
                        desc: 'Slim rotating top strip',
                      },
                      {
                        id: 'banner',
                        label: 'Promo Banner',
                        desc: 'Visual spotlight card',
                      },
                    ] as const
                  ).map((opt) => {
                    const active = draft.kind === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  kind: opt.id,
                                  ctaLabel:
                                    opt.id === 'banner' && !prev.ctaLabel
                                      ? 'Learn More'
                                      : prev.ctaLabel,
                                  ctaUrl:
                                    opt.id === 'banner' && !prev.ctaUrl
                                      ? '/explore'
                                      : prev.ctaUrl,
                                }
                              : prev
                          )
                        }
                        className={`min-h-[48px] rounded-xl border p-2.5 text-left transition cursor-pointer ${
                          active
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                        }`}
                      >
                        <div className="text-xs font-bold">{opt.label}</div>
                        <div
                          className={`text-[10.5px] ${
                            active ? 'opacity-85' : 'text-[var(--ps-text-muted)]'
                          }`}
                        >
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Kind-Specific Core Fields */}
            {draft.kind === 'announcement' ? (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Strip Style
                    </label>
                    <CustomSelectModal
                      label="Announcement Strip Style"
                      hideLabel
                      value={draft.annType}
                      onChange={(val) =>
                        setDraft({ ...draft, annType: val as AppAnnouncementType })
                      }
                      options={ANNOUNCEMENT_TYPE_OPTIONS}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Badge Label
                    </label>
                    <input
                      type="text"
                      value={draft.badgeLabel}
                      onChange={(e) =>
                        setDraft({ ...draft, badgeLabel: e.target.value })
                      }
                      placeholder="e.g. Festive Offer"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Promo Code (optional)
                    </label>
                    <input
                      type="text"
                      value={draft.promoCode}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          promoCode: e.target.value.toUpperCase(),
                        })
                      }
                      placeholder="e.g. LAMKA20"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs uppercase text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                    Announcement Message *
                  </label>
                  <textarea
                    rows={2}
                    value={draft.message}
                    onBlur={() => markTouched('message')}
                    onChange={(e) => {
                      markTouched('message');
                      setDraft({ ...draft, message: e.target.value });
                    }}
                    placeholder="Zero delivery fee on your first Pick N Drop dispatch in Churachandpur!"
                    className={`w-full rounded-xl border bg-[var(--ps-bg)] px-3 py-2.5 text-xs text-[var(--ps-text)] focus:outline-none ${
                      showFieldError('message')
                        ? 'border-rose-500'
                        : 'border-[var(--ps-border)] focus:border-[var(--ps-accent)]'
                    }`}
                  />
                  {showFieldError('message') && (
                    <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                      {validationErrors.message}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      CTA Label (optional)
                    </label>
                    <input
                      type="text"
                      value={draft.ctaLabel}
                      onChange={(e) =>
                        setDraft({ ...draft, ctaLabel: e.target.value })
                      }
                      placeholder="e.g. Book Now"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Priority (higher = first)
                    </label>
                    <input
                      type="number"
                      value={draft.priority}
                      onChange={(e) =>
                        setDraft({ ...draft, priority: e.target.value })
                      }
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                  </div>
                </div>

                {/* v31b Structured Destination Linker */}
                <StructuredDestinationLinker
                  label="Link Destination (optional)"
                  value={{
                    linkedEntityType: draft.linkedEntityType,
                    linkedListingId: draft.linkedListingId,
                    linkedProductId: draft.linkedProductId,
                    targetUrl: draft.ctaUrl,
                  }}
                  onChange={(nextDest) => {
                    markTouched('ctaUrl');
                    setDraft({
                      ...draft,
                      linkedEntityType: nextDest.linkedEntityType,
                      linkedListingId: nextDest.linkedListingId,
                      linkedProductId: nextDest.linkedProductId,
                      ctaUrl: nextDest.targetUrl,
                    });
                  }}
                  onBlur={() => markTouched('ctaUrl')}
                  error={showFieldError('ctaUrl') ? validationErrors.ctaUrl : undefined}
                />
              </>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Headline Title *
                    </label>
                    <input
                      type="text"
                      value={draft.title}
                      onBlur={() => markTouched('title')}
                      onChange={(e) => {
                        markTouched('title');
                        setDraft({ ...draft, title: e.target.value });
                      }}
                      placeholder="e.g. Kut Festival Handloom Showcase"
                      className={`min-h-[44px] w-full rounded-xl border bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:outline-none ${
                        showFieldError('title')
                          ? 'border-rose-500'
                          : 'border-[var(--ps-border)] focus:border-[var(--ps-accent)]'
                      }`}
                    />
                    {showFieldError('title') && (
                      <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                        {validationErrors.title}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Badge Text
                    </label>
                    <input
                      type="text"
                      value={draft.badgeLabel}
                      onChange={(e) =>
                        setDraft({ ...draft, badgeLabel: e.target.value })
                      }
                      placeholder="e.g. Sponsored, Festive"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                    Subtitle (optional)
                  </label>
                  <input
                    type="text"
                    value={draft.subtitle}
                    onChange={(e) =>
                      setDraft({ ...draft, subtitle: e.target.value })
                    }
                    placeholder="Discover authentic local shops and seasonal offers across Lamka."
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Placement
                    </label>
                    <CustomSelectModal
                      label="Banner Placement"
                      hideLabel
                      value={draft.placement}
                      onChange={(val) =>
                        setDraft({ ...draft, placement: val as AppBannerPlacement })
                      }
                      options={PLACEMENT_OPTIONS}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Theme Style
                    </label>
                    <CustomSelectModal
                      label="Banner Theme Style"
                      hideLabel
                      value={draft.themeStyle}
                      onChange={(val) =>
                        setDraft({ ...draft, themeStyle: val as AppBannerThemeStyle })
                      }
                      options={THEME_STYLE_OPTIONS}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Promo Code (optional)
                    </label>
                    <input
                      type="text"
                      value={draft.promoCode}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          promoCode: e.target.value.toUpperCase(),
                        })
                      }
                      placeholder="e.g. KUT15"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs uppercase text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      CTA Label
                    </label>
                    <input
                      type="text"
                      value={draft.ctaLabel}
                      onChange={(e) =>
                        setDraft({ ...draft, ctaLabel: e.target.value })
                      }
                      placeholder="Learn More"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Sponsor Name (optional)
                    </label>
                    <input
                      type="text"
                      value={draft.sponsorName}
                      onChange={(e) =>
                        setDraft({ ...draft, sponsorName: e.target.value })
                      }
                      placeholder="e.g. Lamka Traders"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                  </div>
                </div>

                {/* v31b Structured Destination Linker */}
                <StructuredDestinationLinker
                  label="Link Destination"
                  required
                  value={{
                    linkedEntityType: draft.linkedEntityType,
                    linkedListingId: draft.linkedListingId,
                    linkedProductId: draft.linkedProductId,
                    targetUrl: draft.ctaUrl,
                  }}
                  onChange={(nextDest) => {
                    markTouched('ctaUrl');
                    setDraft({
                      ...draft,
                      linkedEntityType: nextDest.linkedEntityType,
                      linkedListingId: nextDest.linkedListingId,
                      linkedProductId: nextDest.linkedProductId,
                      ctaUrl: nextDest.targetUrl,
                    });
                  }}
                  onBlur={() => markTouched('ctaUrl')}
                  error={showFieldError('ctaUrl') ? validationErrors.ctaUrl : undefined}
                />

                {/* Banner Image URL + Deferred Upload */}
                <div className="space-y-2">
                  <label className="block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                    Banner Image (optional)
                  </label>
                  {(stagedBannerImage.items[0]?.previewUrl || draft.imageUrl) && (
                    <div className="flex items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={
                          stagedBannerImage.items[0]?.previewUrl ||
                          draft.imageUrl
                        }
                        alt="Banner preview"
                        className="h-12 w-20 rounded-lg object-cover shrink-0 border border-[var(--ps-border)]"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-[var(--ps-text)]">
                          {stagedBannerImage.items[0]
                            ? stagedBannerImage.items[0].file.name
                            : 'Current banner image'}
                        </p>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          {stagedBannerImage.items[0]
                            ? 'Staged locally — uploads when you save.'
                            : 'Saved URL'}
                        </p>
                      </div>
                      {stagedBannerImage.items[0] && (
                        <button
                          type="button"
                          onClick={() => stagedBannerImage.clearAll()}
                          aria-label="Clear staged banner image"
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-rose-600 cursor-pointer"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="url"
                      value={draft.imageUrl}
                      onChange={(e) =>
                        setDraft({ ...draft, imageUrl: e.target.value })
                      }
                      placeholder="https://... or choose an image"
                      className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                    <label className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer">
                      {stagedBannerImage.isUploading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ImagePlus className="h-4 w-4" />
                      )}
                      <span>
                        {stagedBannerImage.items.length > 0
                          ? 'Change Image'
                          : 'Choose Image'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleStageBannerImage(file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>
              </>
            )}

            {/* Schedule Window */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Starts At (optional)
                </label>
                <CustomDateTimeInput
                  mode="datetime"
                  value={draft.startsAt}
                  onChange={(nextVal) =>
                    setDraft({ ...draft, startsAt: nextVal })
                  }
                  placeholder="Immediate"
                  hideLabel
                  label="Starts At"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Expires At (optional)
                </label>
                <CustomDateTimeInput
                  mode="datetime"
                  value={draft.expiresAt}
                  onChange={(nextVal) => {
                    markTouched('expiresAt');
                    setDraft({ ...draft, expiresAt: nextVal });
                  }}
                  placeholder="No expiry"
                  hideLabel
                  label="Expires At"
                />
                {showFieldError('expiresAt') && (
                  <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                    {validationErrors.expiresAt}
                  </p>
                )}
              </div>
            </div>

            {/* Entity-Level Targeting Scope */}
            <TargetingScopeSelector
              entityLabel={
                draft.kind === 'announcement' ? 'announcement' : 'banner'
              }
              testIdPrefix="banner-targeting"
              value={{
                target_scope: draft.targetScope,
                target_hub_ids: draft.targetHubIds,
                target_locality_ids: draft.targetLocalityIds,
                target_category_ids: draft.targetCategoryIds,
                target_listing_ids: draft.targetListingIds,
                target_product_ids: draft.targetProductIds,
              }}
              onChange={(nextTarget) => {
                markTouched('targeting');
                setDraft({
                  ...draft,
                  targetScope: nextTarget.target_scope,
                  targetHubIds: nextTarget.target_hub_ids,
                  targetLocalityIds:
                    nextTarget.target_locality_ids ?? draft.targetLocalityIds,
                  targetCategoryIds: nextTarget.target_category_ids,
                  targetListingIds: nextTarget.target_listing_ids,
                  targetProductIds: nextTarget.target_product_ids,
                });
              }}
              error={
                showFieldError('targeting')
                  ? validationErrors.targeting
                  : undefined
              }
            />

            {/* v31b "Also publish to Community Bulletin" Cross-Post Card */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50 p-3 space-y-3">
              <label className="flex min-h-[44px] items-center justify-between gap-3 cursor-pointer">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                    <Send className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>Also publish to Community Bulletin</span>
                    {draft.linkedBulletinId && (
                      <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        Linked
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    Automatically creates or updates a pinned Community Bulletin card with your headline, promo badge, and direct entity CTA link.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={draft.alsoPostToBulletin}
                  onChange={(e) =>
                    setDraft({ ...draft, alsoPostToBulletin: e.target.checked })
                  }
                  className="h-4 w-4 shrink-0 rounded accent-[var(--ps-accent)]"
                />
              </label>

              {draft.alsoPostToBulletin && (
                <div className="grid grid-cols-1 gap-3 border-t border-[var(--ps-border)]/70 pt-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                      Bulletin Locality (optional)
                    </label>
                    <LocalityTreeSelect
                      value={draft.bulletinLocalityId}
                      valueMode="id"
                      includeAllOption
                      allOptionValue=""
                      allOptionLabel="All Hub Localities"
                      placeholder="All hub localities…"
                      hideLabel
                      onChange={(locId, node) =>
                        setDraft({
                          ...draft,
                          bulletinLocalityId: locId,
                          bulletinLocalityName: node?.display_name || '',
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                      Bulletin Post Expiry (optional)
                    </label>
                    <CustomDateTimeInput
                      mode="datetime"
                      value={draft.bulletinExpiresAt || draft.expiresAt}
                      onChange={(nextVal) =>
                        setDraft({ ...draft, bulletinExpiresAt: nextVal })
                      }
                      placeholder="14 days from publish"
                      hideLabel
                      label="Bulletin Post Expiry"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Active & Dismissible Toggles */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex min-h-[44px] items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.isActive}
                  onChange={(e) =>
                    setDraft({ ...draft, isActive: e.target.checked })
                  }
                  className="h-4 w-4 rounded accent-[var(--ps-accent)]"
                />
                <span>Active on live storefront</span>
              </label>

              {draft.kind === 'announcement' && (
                <label className="flex min-h-[44px] items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.isDismissible}
                    onChange={(e) =>
                      setDraft({ ...draft, isDismissible: e.target.checked })
                    }
                    className="h-4 w-4 rounded accent-[var(--ps-accent)]"
                  />
                  <span>Allow users to dismiss strip</span>
                </label>
              )}
            </div>
          </div>
        </FormModal>
      )}
    </div>
  );
}

export default BannersOffersTab;
