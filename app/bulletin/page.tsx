'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { useHydrated } from '@/hooks/useHydrated';
import {
  AlertCircle,
  BadgeCheck,
  Bookmark,
  Briefcase,
  Calendar,
  CalendarDays,
  ChevronDown,
  Clock,
  Flag,
  Globe,
  Image as ImageIcon,
  Loader2,
  Mail,
  MapPin,
  Megaphone,
  MessageCircle,
  Newspaper,
  Phone,
  Pin,
  Play,
  Plus,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { UniversalBookingModal } from '@/components/bookings/UniversalBookingModal';
import {
  BulletinContentRenderer,
  YouTubeEmbedPlayer,
  isValidYouTubeVideoId,
  sanitizeBulletinHref,
  type TiptapDoc,
} from '@/components/bulletin/BulletinContentRenderer';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { PromoBannerSlot } from '@/components/ui/PromoBannerSlot';
import { useShare } from '@/components/ui/ShareSheetModal';
import { DynamicListingLocationMap } from '@/components/maps/ListingLocationMapDynamic';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import { useAuth } from '@/lib/store';
import { useModalLock } from '@/hooks/useModalLock';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  fetchHideSampleDataFlag,
  isSampleTitle,
} from '@/lib/supabase/platform-settings';
import { ModulePausedGuard } from '@/components/shared/ModulePausedGuard';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { markBulletinsSeenNow } from '@/lib/badges/badge-bus';
import type { NestedCategoryNode } from '@/lib/config/types';
import {
  formatLocalityBreadcrumb,
  matchesLocalityFilter,
  matchesLocalityKeyword,
} from '@/lib/geography/localityTree';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import {
  buildContextualWhatsAppUrl,
  normalizeWhatsAppPhone,
} from '@/lib/utils/whatsapp';
import { attachPublicAuthorProfiles } from '@/lib/supabase/public-profiles';
import { formatPriceOrRequest } from '@/lib/verticals/listing-vertical-config';

const BulletinComposerModal = dynamic(
  () =>
    import('@/components/bulletin/BulletinComposerModal').then(
      (m) => m.BulletinComposerModal
    ),
  { ssr: false }
);

type BulletinCategory =
  | 'announcement'
  | 'job'
  | 'advertisement'
  | 'notice'
  | 'event';

interface ContactChannels {
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  website?: string | null;
}

interface BulletinAuthor {
  id: string;
  full_name?: string | null;
  name?: string | null;
  role?: string | null;
  avatar_url?: string | null;
}

interface LinkedListingRef {
  id: string;
  title?: string | null;
  locality?: string | null;
  booking_enabled?: boolean | null;
  booking_mode?: string | null;
  listing_vertical?: string | null;
  is_civic_record?: boolean | null;
  owner_id?: string | null;
}

function isOfficialCivicLink(listing?: LinkedListingRef | null): boolean {
  return Boolean(
    listing &&
      (listing.is_civic_record === true ||
        listing.listing_vertical === 'public_civic')
  );
}

interface LinkedProductRef {
  id: string;
  title?: string | null;
  price?: number | null;
  unit?: string | null;
  listing_id?: string | null;
}

interface BulletinSummary {
  id: string;
  author_id: string;
  linked_entity_type?: 'listing' | 'product' | 'vehicle' | 'banner' | 'none' | null;
  linked_listing_id: string | null;
  linked_product_id?: string | null;
  linked_banner_id?: string | null;
  linked_url?: string | null;
  locality_id?: string | null;
  category: BulletinCategory;
  category_id?: string | null;
  custom_tags?: string[];
  hub_id?: string | null;
  target_hub_ids?: string[];
  is_global?: boolean;
  title: string;
  excerpt: string;
  image_urls: string[];
  youtube_video_id: string | null;
  is_pinned: boolean;
  is_verified?: boolean;
  expires_at: string | null;
  paid_until?: string | null;
  created_at: string;
  authorName: string;
  authorRole: string;
  authorAvatarUrl: string | null;
  content_json?: TiptapDoc | null;
  contact_channels?: ContactChannels | null;
  linkedListing?: LinkedListingRef | null;
  linkedProduct?: LinkedProductRef | null;
}

interface RawBulletinRow {
  id: string;
  author_id: string;
  linked_entity_type?: 'listing' | 'product' | 'vehicle' | 'banner' | 'none' | null;
  linked_listing_id?: string | null;
  linked_product_id?: string | null;
  linked_banner_id?: string | null;
  linked_url?: string | null;
  locality_id?: string | null;
  category: BulletinCategory;
  category_id?: string | null;
  custom_tags?: string[] | null;
  hub_id?: string | null;
  target_hub_ids?: string[] | null;
  is_global?: boolean | null;
  title: string;
  excerpt?: string | null;
  image_urls?: string[] | null;
  youtube_video_id?: string | null;
  is_pinned?: boolean | null;
  is_verified?: boolean | null;
  expires_at?: string | null;
  paid_until?: string | null;
  created_at: string;
  content_json?: TiptapDoc | null;
  contact_channels?: ContactChannels | null;
  profiles?: BulletinAuthor | BulletinAuthor[] | null;
  listings?: LinkedListingRef | LinkedListingRef[] | null;
}

const PAGE_SIZE = 15;

const CATEGORY_OPTIONS: Array<{
  id: 'all' | BulletinCategory;
  label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'announcement', label: 'Announcement' },
  { id: 'job', label: 'Job' },
  { id: 'advertisement', label: 'Advertisement' },
  { id: 'notice', label: 'Notice' },
  { id: 'event', label: 'Event' },
];

const CATEGORY_META: Record<
  BulletinCategory,
  {
    label: string;
    badgeClass: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  announcement: {
    label: 'Announcement',
    badgeClass:
      'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/25',
    icon: Megaphone,
  },
  job: {
    label: 'Job',
    badgeClass:
      'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
    icon: Briefcase,
  },
  advertisement: {
    label: 'Advertisement',
    badgeClass:
      'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
    icon: Sparkles,
  },
  notice: {
    label: 'Notice',
    badgeClass:
      'bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/25',
    icon: Newspaper,
  },
  event: {
    label: 'Event',
    badgeClass:
      'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25',
    icon: Calendar,
  },
};

const REPORT_REASONS = [
  'Misleading or inaccurate information',
  'Spam, scam, or duplicate advertisement',
  'Expired offer or closed job opening',
  'Inappropriate or abusive content',
];

function formatRelativeTime(isoDate: string, nowMs = 0): string {
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return 'Recently';
  if (nowMs > 0) {
    const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
    if (diffSec < 60) return 'Just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return `${diffDay}d ago`;
  }
  return new Date(ts).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

function formatExpiryDate(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

function normalizeBulletinRow(row: RawBulletinRow): BulletinSummary {
  const authorObj = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
  const listingObj = Array.isArray(row.listings) ? row.listings[0] : row.listings;

  return {
    id: row.id,
    author_id: row.author_id,
    linked_entity_type: row.linked_entity_type ?? null,
    linked_listing_id: row.linked_listing_id ?? null,
    linked_product_id: row.linked_product_id ?? null,
    linked_banner_id: row.linked_banner_id ?? null,
    linked_url: row.linked_url ?? null,
    locality_id: row.locality_id ?? null,
    category: row.category,
    category_id: row.category_id ?? null,
    custom_tags: Array.isArray(row.custom_tags)
      ? row.custom_tags.map((t) => String(t).trim()).filter(Boolean)
      : [],
    hub_id: row.hub_id ?? null,
    target_hub_ids: Array.isArray(row.target_hub_ids)
      ? row.target_hub_ids.map((id) => String(id).trim()).filter(Boolean)
      : [],
    is_global: Boolean(row.is_global),
    title: row.title,
    excerpt: row.excerpt?.trim() || '',
    image_urls: Array.isArray(row.image_urls)
      ? row.image_urls.filter((u) => typeof u === 'string' && u.trim().length > 0)
      : [],
    youtube_video_id: isValidYouTubeVideoId(row.youtube_video_id)
      ? row.youtube_video_id
      : null,
    is_pinned: Boolean(row.is_pinned),
    is_verified: Boolean(row.is_verified),
    expires_at: row.expires_at ?? null,
    paid_until: row.paid_until ?? null,
    created_at: row.created_at,
    authorName:
      authorObj?.full_name?.trim() ||
      authorObj?.name?.trim() ||
      'Verified Publisher',
    authorRole: (authorObj?.role || 'subscriber').toLowerCase(),
    authorAvatarUrl: authorObj?.avatar_url?.trim() || null,
    content_json: row.content_json ?? null,
    contact_channels: row.contact_channels ?? null,
    linkedListing: listingObj ?? null,
    linkedProduct: null,
  };
}

function getRoleBadgeMeta(role: string): {
  label: string;
  isAdmin: boolean;
} {
  const normalized = role.toLowerCase();
  if (normalized === 'super_admin' || normalized === 'admin') {
    return { label: 'Official Admin', isAdmin: true };
  }
  if (normalized === 'owner') {
    return { label: 'Verified Business', isAdmin: false };
  }
  return { label: 'Verified Subscriber', isAdmin: false };
}

function buildWhatsAppHref(
  rawPhone: string,
  bulletinTitle: string,
  hubName?: string | null,
  isHydrated = false
): string | null {
  const digits = normalizeWhatsAppPhone(rawPhone);
  if (!digits) return null;
  return buildContextualWhatsAppUrl(digits, {
    type: 'listing_enquiry',
    listingTitle: bulletinTitle,
    hub: hubName || null,
    url:
      isHydrated && typeof window !== 'undefined' ? window.location.href : null,
    customNote: 'Reaching out regarding your community bulletin on DD oodle.',
  });
}

const BULLETIN_SORT_OPTIONS: CustomSelectOption[] = [
  { value: 'latest', label: 'Latest' },
  { value: 'expiring_soon', label: 'Expiring Soon' },
  { value: 'popular', label: 'Most Popular' },
];

export default function BulletinPage() {
  const isHydrated = useHydrated();
  const { setStatus, clearStatus } = useAppStatus();
  const { openShareSheet } = useShare();
  const { user: authUser } = useAuth();
  const {
    isSaved,
    toggleSave,
    isFollowing,
    toggleFollow,
    favoriteLocalities,
    follows,
    refreshSavedInterests,
  } = useSavedInterests();
  const {
    activeHub,
    hubLocalities,
    categories: appConfigCategories,
    categoriesByEntity,
    getCategorySubtreeSlugsOrIds,
  } = useAppConfig();

  const activeHubId = activeHub?.id || '';
  const activeHubName = activeHub?.name || 'Churachandpur';

  const [bulletins, setBulletins] = useState<BulletinSummary[]>([]);
  const [mountNowMs, setMountNowMs] = useState<number>(0);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<string>('all');

  const followedShopIds = useMemo(() => {
    return (follows || [])
      .filter((f) => f.target_type === 'shop_listing' && Boolean(f.target_id))
      .map((f) => f.target_id.trim());
  }, [follows]);

  const [followedShopOwnerIds, setFollowedShopOwnerIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!followedShopIds.length || !isSupabaseConfigured()) {
      setFollowedShopOwnerIds(new Set());
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { data, error } = await supabase
          .from('listings')
          .select('id, owner_id')
          .in('id', followedShopIds);
        if (cancelled || error || !Array.isArray(data)) return;
        const ownerIds = new Set<string>();
        for (const row of data) {
          if (row.owner_id) {
            ownerIds.add(row.owner_id);
          }
        }
        setFollowedShopOwnerIds(ownerIds);
      } catch {
        // Non-blocking lookup
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [followedShopIds]);
  const [followingOnly, setFollowingOnly] = useState<boolean>(false);
  const [myAreaOnly, setMyAreaOnly] = useState<boolean>(false);

  useEffect(() => {
    if (authUser?.id) {
      void refreshSavedInterests();
    }
  }, [authUser?.id, refreshSavedInterests]);

  useEffect(() => {
    queueMicrotask(() => {
      setMountNowMs(Date.now());
      markBulletinsSeenNow();
    });
  }, []);

  const bulletinRootNodes = useMemo<NestedCategoryNode[]>(
    () => categoriesByEntity?.bulletin || [],
    [categoriesByEntity]
  );

  const categoryFilterOptions = useMemo(() => {
    if (bulletinRootNodes.length > 0) {
      return [
        { id: 'all', label: 'All' },
        ...bulletinRootNodes.map((node) => ({
          id: node.slug.toLowerCase(),
          label: node.display_name,
        })),
      ];
    }
    const dynamicCats = appConfigCategories
      .filter((c) => c.module === 'bulletin' && c.is_active && c.slug.trim())
      .map((c) => ({
        id: c.slug.trim().toLowerCase(),
        label: c.display_name.trim() || c.slug.trim(),
      }));
    if (dynamicCats.length === 0) {
      return CATEGORY_OPTIONS;
    }
    return [{ id: 'all', label: 'All' }, ...dynamicCats];
  }, [bulletinRootNodes, appConfigCategories]);

  const activeRootBulletinNode = useMemo<NestedCategoryNode | null>(() => {
    if (selectedCategory === 'all') return null;
    const target = selectedCategory.toLowerCase();
    return (
      bulletinRootNodes.find(
        (n) =>
          n.slug.toLowerCase() === target ||
          n.display_name.toLowerCase() === target ||
          n.id === selectedCategory
      ) || null
    );
  }, [bulletinRootNodes, selectedCategory]);

  const bulletinSubcategoryChips = useMemo(() => {
    if (!activeRootBulletinNode || activeRootBulletinNode.children.length === 0) {
      return [];
    }
    const chips: Array<{ id: string; slug: string; label: string }> = [];
    for (const child of activeRootBulletinNode.children) {
      chips.push({ id: child.id, slug: child.slug, label: child.display_name });
      for (const grandChild of child.children) {
        chips.push({
          id: grandChild.id,
          slug: grandChild.slug,
          label: `${child.display_name} › ${grandChild.display_name}`,
        });
      }
    }
    return chips;
  }, [activeRootBulletinNode]);

  const activeBulletinSubtreeSet = useMemo(() => {
    if (selectedCategory === 'all') return null;
    const targetIdentifier =
      selectedSubcategoryId !== 'all'
        ? selectedSubcategoryId
        : activeRootBulletinNode?.id || selectedCategory;
    const subtree = getCategorySubtreeSlugsOrIds(targetIdentifier, 'bulletin');
    const normalized = new Set<string>([...subtree.ids, ...subtree.slugs].map((val) => val.toLowerCase()));
    if (selectedSubcategoryId === 'all') {
      normalized.add(selectedCategory.toLowerCase());
      if (activeRootBulletinNode) {
        normalized.add(activeRootBulletinNode.slug.toLowerCase());
        normalized.add(activeRootBulletinNode.display_name.toLowerCase());
      }
    } else {
      const chip = bulletinSubcategoryChips.find((c) => c.id === selectedSubcategoryId);
      if (chip) {
        normalized.add(chip.slug.toLowerCase());
        normalized.add(chip.label.toLowerCase());
      }
    }
    return normalized;
  }, [
    selectedCategory,
    selectedSubcategoryId,
    activeRootBulletinNode,
    bulletinSubcategoryChips,
    getCategorySubtreeSlugsOrIds,
  ]);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedLocality, setSelectedLocality] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'latest' | 'expiring_soon' | 'popular'>('latest');
  const [officialOnly, setOfficialOnly] = useState<boolean>(false);
  const [mediaOnly, setMediaOnly] = useState<boolean>(false);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const [isFiltersOpen, setIsFiltersOpen] = useState<boolean>(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [activeVideoCards, setActiveVideoCards] = useState<Record<string, boolean>>({});
  const [expandedExcerpts, setExpandedExcerpts] = useState<Record<string, boolean>>({});
  const pendingComposeRef = useRef<boolean>(false);

  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Composer / Plans Modal state
  const [isComposerOpen, setIsComposerOpen] = useState(false);
  const [composerInitialMode, setComposerInitialMode] = useState<'compose' | 'plans'>('compose');

  // Detail Modal & Lightbox state
  const [activeBulletin, setActiveBulletin] = useState<BulletinSummary | null>(null);
  const [activeBookingListing, setActiveBookingListing] =
    useState<LinkedListingRef | null>(null);
  const [isDetailLoading, setIsDetailLoading] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [pendingDeepLinkPostId, setPendingDeepLinkPostId] = useState<string | null>(null);

  useModalLock(Boolean(activeBulletin || previewImageUrl), () => {
    if (previewImageUrl) {
      setPreviewImageUrl(null);
    } else {
      setActiveBulletin(null);
    }
  });

  // Report state inside detail modal
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [selectedReason, setSelectedReason] = useState(REPORT_REASONS[0]);
  const [customReason, setCustomReason] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const setReportFeedback = useToastNotice();

  useEffect(() => {
    if (isSearchOpen) {
      window.setTimeout(() => searchInputRef.current?.focus(), 60);
    }
  }, [isSearchOpen]);

  // Hydrate initial ?category=, ?q=, ?post=, ?plans=1, and ?compose=1 URL params on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const catParam = (params.get('category') || '').trim().toLowerCase();
    const qParam = (params.get('q') || '').trim();
    const postParam = (params.get('post') || '').trim();
    const plansParam = (params.get('plans') || '').trim().toLowerCase();
    const composeParam = (params.get('compose') || '').trim().toLowerCase();
    queueMicrotask(() => {
      if (catParam === 'official') {
        setOfficialOnly(true);
      } else if (catParam === 'following') {
        setFollowingOnly(true);
      } else if (catParam && catParam !== 'all') {
        setSelectedCategory(catParam);
      }
      if (qParam) {
        setSearchInput(qParam);
        setDebouncedSearch(qParam);
        setIsSearchOpen(true);
      }
      if (postParam) {
        setPendingDeepLinkPostId(postParam);
      }
      if (plansParam === '1' || plansParam === 'true') {
        setComposerInitialMode('plans');
        setIsComposerOpen(true);
      } else if (composeParam === '1' || composeParam === 'true') {
        pendingComposeRef.current = true;
      }
    });
  }, []);

  // Auto-open composer once signed-in user arrives with ?compose=1
  useEffect(() => {
    if (pendingComposeRef.current && authUser?.id) {
      pendingComposeRef.current = false;
      queueMicrotask(() => {
        setComposerInitialMode('compose');
        setIsComposerOpen(true);
      });
    }
  }, [authUser?.id]);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Close modal or lightbox on Escape
  useEffect(() => {
    if (!activeBulletin && !previewImageUrl) return;
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (previewImageUrl) {
          setPreviewImageUrl(null);
        } else {
          setActiveBulletin(null);
        }
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [activeBulletin, previewImageUrl]);

  const matchesBulletinClientFilters = useCallback(
    (item: BulletinSummary) => {
      if (activeHubId && !activeHubId.startsWith('fallback-')) {
        const isGlobal = Boolean(item.is_global);
        const inTargetHubs =
          Array.isArray(item.target_hub_ids) &&
          item.target_hub_ids.includes(activeHubId);
        const matchesHubId = !item.hub_id || item.hub_id === activeHubId;
        if (!isGlobal && !inTargetHubs && !matchesHubId) {
          return false;
        }
      }

      if (activeBulletinSubtreeSet) {
        const catLower = (item.category || '').toLowerCase();
        const catIdLower = (item.category_id || '').toLowerCase();
        const tags = Array.isArray(item.custom_tags) ? item.custom_tags : [];
        const tagMatch = tags.some((t) =>
          activeBulletinSubtreeSet.has(t.toLowerCase())
        );
        const directMatch =
          (selectedSubcategoryId === 'all' && activeBulletinSubtreeSet.has(catLower)) ||
          (catIdLower && activeBulletinSubtreeSet.has(catIdLower));
        if (!directMatch && !tagMatch) {
          return false;
        }
      }

      if (debouncedSearch) {
        const q = debouncedSearch.toLowerCase();
        const inTitle = item.title.toLowerCase().includes(q);
        const inExcerpt = item.excerpt.toLowerCase().includes(q);
        const inAuthor = item.authorName.toLowerCase().includes(q);
        const inTags = (item.custom_tags || []).some((t) =>
          t.toLowerCase().includes(q)
        );
        const inLocality = matchesLocalityKeyword(
          {
            locality:
              item.linkedListing?.locality ||
              (item.custom_tags || []).join(' '),
          },
          q,
          hubLocalities
        );
        if (!inTitle && !inExcerpt && !inAuthor && !inTags && !inLocality) {
          return false;
        }
      }

      return true;
    },
    [
      activeHubId,
      activeBulletinSubtreeSet,
      selectedSubcategoryId,
      debouncedSearch,
      hubLocalities,
    ]
  );

  const fetchBulletinsPage = useCallback(
    async (nextOffset: number, append: boolean) => {
      if (append) {
        setIsLoadingMore(true);
        setStatus('loading_more', 'Loading more');
      } else {
        setIsInitialLoading(true);
        setStatus('fetching_listings', 'Loading bulletin');
      }
      setErrorMessage(null);

      try {
        const hideSampleData = await fetchHideSampleDataFlag();

        if (!isSupabaseConfigured()) {
          if (!append) setBulletins([]);
          setOffset(nextOffset);
          setHasMore(false);
          return;
        }

        const nowIso = new Date().toISOString();
        const runBulletinQuery = async (
          includeMultiHubCols: boolean,
          includeMonetizationCols: boolean,
          includeEntityLinkCols = true
        ) => {
          const monetizationCols = includeMonetizationCols
            ? ', paid_until, is_verified'
            : '';
          const entityLinkCols = includeEntityLinkCols
            ? ', linked_entity_type, linked_product_id, linked_banner_id, linked_url, locality_id'
            : '';
          const selectCols = includeMultiHubCols
            ? `id, author_id, linked_listing_id${entityLinkCols}, category, category_id, custom_tags, hub_id, target_hub_ids, is_global, title, excerpt, contact_channels, image_urls, youtube_video_id, is_pinned, expires_at${monetizationCols}, created_at`
            : `id, author_id, linked_listing_id, category, title, excerpt, image_urls, youtube_video_id, is_pinned, expires_at${monetizationCols}, created_at`;

          let query = supabase
            .from('bulletins')
            .select(selectCols)
            .eq('status', 'published')
            .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
            .order('is_pinned', { ascending: false })
            .order('created_at', { ascending: false })
            .range(nextOffset, nextOffset + PAGE_SIZE * 2 - 1);

          if (includeMonetizationCols) {
            query = query.or(`paid_until.is.null,paid_until.gt.${nowIso}`);
          }

          if (includeMultiHubCols && activeHubId && !activeHubId.startsWith('fallback-')) {
            query = query.or(
              `is_global.eq.true,target_hub_ids.cs.{${activeHubId}},hub_id.eq.${activeHubId},hub_id.is.null`
            );
          }

          if (hideSampleData) {
            query = query.not('title', 'ilike', '[SAMPLE]%');
          }
          if (selectedCategory !== 'all') {
            query = query.eq('category', selectedCategory);
          }

          return query;
        };

        let { data, error } = await runBulletinQuery(true, true, true);
        if (
          error &&
          /(linked_entity_type|linked_product_id|linked_banner_id|linked_url|locality_id)/i.test(
            error.message || ''
          )
        ) {
          const retryNoEntity = await runBulletinQuery(true, true, false);
          data = retryNoEntity.data;
          error = retryNoEntity.error;
        }
        if (
          error &&
          /(category_id|custom_tags|hub_id|target_hub_ids|is_global|paid_until|is_verified)/i.test(
            error.message || ''
          )
        ) {
          const hasMonetizationErr = /(paid_until|is_verified)/i.test(
            error.message || ''
          );
          const retry = await runBulletinQuery(false, !hasMonetizationErr, false);
          data = retry.data;
          error = retry.error;
        }

        // v21a (P0-16): author bylines come from the safe public_profiles view
        if (!error && Array.isArray(data)) {
          data = (await attachPublicAuthorProfiles(
            supabase,
            data as unknown as Array<Record<string, unknown>>
          )) as unknown as typeof data;
        }

        if (error) {
          if (
            /bulletins/i.test(error.message || '') ||
            error.code === '42P01' ||
            error.code === 'PGRST205'
          ) {
            if (!append) setBulletins([]);
            setOffset(nextOffset);
            setHasMore(false);
            return;
          }
          throw new Error(error.message || 'Unable to load community bulletins.');
        }

        const nowMs = Date.now();
        const rawRows = (data || []) as unknown as RawBulletinRow[];
        const mappedAll = rawRows.map(normalizeBulletinRow);

        // Hydrate linked listings and linked products in batch so cards render crisp preview chips
        const listingIds = Array.from(
          new Set(
            mappedAll
              .map((b) => b.linked_listing_id)
              .filter((id): id is string => Boolean(id))
          )
        );
        const productIds = Array.from(
          new Set(
            mappedAll
              .map((b) => b.linked_product_id)
              .filter((id): id is string => Boolean(id))
          )
        );

        const [listingsMap, productsMap] = await Promise.all([
          listingIds.length > 0
            ? supabase
                .from('listings')
                .select('id, title, locality, booking_enabled, booking_mode, listing_vertical, is_civic_record, owner_id')
                .in('id', listingIds)
                .then(({ data: rows }) =>
                  new Map(
                    ((rows || []) as LinkedListingRef[]).map((r) => [r.id, r])
                  )
                )
            : Promise.resolve(new Map<string, LinkedListingRef>()),
          productIds.length > 0
            ? supabase
                .from('marketplace_products')
                .select('id, title, price, unit, listing_id')
                .in('id', productIds)
                .then(({ data: rows }) =>
                  new Map(
                    ((rows || []) as LinkedProductRef[]).map((r) => [r.id, r])
                  )
                )
            : Promise.resolve(new Map<string, LinkedProductRef>()),
        ]);

        for (const b of mappedAll) {
          if (b.linked_listing_id && !b.linkedListing) {
            b.linkedListing = listingsMap.get(b.linked_listing_id) || null;
          }
          if (b.linked_product_id && !b.linkedProduct) {
            b.linkedProduct = productsMap.get(b.linked_product_id) || null;
          }
        }

        const mapped = mappedAll
          .filter((b) => !(hideSampleData && isSampleTitle(b.title)))
          .filter((b) => {
            if (!b.paid_until) return true;
            const ts = new Date(b.paid_until).getTime();
            return !Number.isFinite(ts) || ts > nowMs;
          })
          .filter(matchesBulletinClientFilters);

        setBulletins((prev) => {
          if (!append) return mapped;
          const seen = new Set(prev.map((item) => item.id));
          return [...prev, ...mapped.filter((item) => !seen.has(item.id))];
        });
        setOffset(nextOffset);
        setHasMore(rawRows.length >= PAGE_SIZE);
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Failed to load community bulletin feed.'
        );
      } finally {
        setIsInitialLoading(false);
        setIsLoadingMore(false);
        clearStatus();
      }
    },
    [
      activeHubId,
      selectedCategory,
      matchesBulletinClientFilters,
      setStatus,
      clearStatus,
    ]
  );

  // Defer initial fetch cleanly via queueMicrotask to satisfy react-hooks/set-state-in-effect
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void fetchBulletinsPage(0, false);
      }
    });
    const handleSettingsChanged = () => {
      if (active) void fetchBulletinsPage(0, false);
    };
    window.addEventListener(
      'printswift:platform-settings-updated',
      handleSettingsChanged
    );
    return () => {
      active = false;
      window.removeEventListener(
        'printswift:platform-settings-updated',
        handleSettingsChanged
      );
    };
  }, [fetchBulletinsPage]);

  const handleOpenDetail = useCallback(async (item: BulletinSummary) => {
    setActiveBulletin(item);
    setIsReportOpen(false);
    setReportFeedback(null);
    setCustomReason('');
    setSelectedReason(REPORT_REASONS[0]);
    setPreviewImageUrl(null);

    // If full rich-text content is already present, skip extra fetch
    if (item.content_json || !isSupabaseConfigured()) {
      setIsDetailLoading(false);
      return;
    }

    setIsDetailLoading(true);
    try {
      const { data, error } = await supabase
        .from('bulletins')
        .select(
          'id, content_json, contact_channels, image_urls, youtube_video_id, linked_listing_id, listings:linked_listing_id(id, title, locality, booking_enabled, booking_mode, listing_vertical, is_civic_record)'
        )
        .eq('id', item.id)
        .maybeSingle();

      if (!error && data) {
        const detailRow = data as unknown as {
          content_json?: TiptapDoc | null;
          contact_channels?: ContactChannels | null;
          image_urls?: string[] | null;
          youtube_video_id?: string | null;
          linked_listing_id?: string | null;
          listings?: LinkedListingRef | LinkedListingRef[] | null;
        };
        const listingObj = Array.isArray(detailRow.listings)
          ? detailRow.listings[0]
          : detailRow.listings;

        const hydrated: BulletinSummary = {
          ...item,
          content_json: detailRow.content_json ?? null,
          contact_channels: detailRow.contact_channels ?? {},
          image_urls: Array.isArray(detailRow.image_urls)
            ? detailRow.image_urls.filter((u) => typeof u === 'string' && u.trim().length > 0)
            : item.image_urls,
          youtube_video_id: isValidYouTubeVideoId(detailRow.youtube_video_id)
            ? detailRow.youtube_video_id
            : item.youtube_video_id,
          linked_listing_id: detailRow.linked_listing_id ?? item.linked_listing_id,
          linkedListing: listingObj ?? null,
        };

        setActiveBulletin((current) =>
          current && current.id === item.id ? hydrated : current
        );
        setBulletins((prev) =>
          prev.map((entry) => (entry.id === item.id ? hydrated : entry))
        );
      }
    } finally {
      setIsDetailLoading(false);
    }
  }, [setReportFeedback]);

  // Auto-open bulletin detail modal when deep-linked via ?post=<id>
  useEffect(() => {
    if (!pendingDeepLinkPostId || isInitialLoading) return;
    const match = bulletins.find((b) => b.id === pendingDeepLinkPostId);
    if (match) {
      queueMicrotask(() => {
        setPendingDeepLinkPostId(null);
        void handleOpenDetail(match);
      });
    } else if (bulletins.length > 0) {
      queueMicrotask(() => {
        setPendingDeepLinkPostId(null);
      });
    }
  }, [pendingDeepLinkPostId, isInitialLoading, bulletins, handleOpenDetail]);

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBulletin || isSubmittingReport) return;

    if (!authUser?.id) {
      setReportFeedback({
        type: 'error',
        message: 'Please sign in to submit a community moderation report.',
      });
      return;
    }

    const finalReason = customReason.trim()
      ? `${selectedReason} — ${customReason.trim()}`
      : selectedReason;

    setIsSubmittingReport(true);
    setReportFeedback(null);
    setStatus('saving', 'Sending report');

    try {
      if (!isSupabaseConfigured()) {
        setReportFeedback({
          type: 'error',
          message: 'Live database connection is unavailable right now.',
        });
        setStatus('error', 'Report failed');
        return;
      }

      const { error } = await supabase.from('bulletin_reports').insert({
        bulletin_id: activeBulletin.id,
        reporter_id: authUser.id,
        reason: finalReason,
      });

      if (error) {
        throw new Error(error.message || 'Could not submit report.');
      }

      setReportFeedback({
        type: 'success',
        message: 'Thank you. Moderators have been notified.',
      });
      setStatus('success', 'Report sent');
      setCustomReason('');
    } catch (err) {
      setReportFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to submit report right now.',
      });
      setStatus('error', 'Report failed');
    } finally {
      setIsSubmittingReport(false);
    }
  };

  const activeContacts = useMemo(() => {
    if (!activeBulletin?.contact_channels) return null;
    const raw = activeBulletin.contact_channels;
    const phone =
      typeof raw.phone === 'string' && raw.phone.trim()
        ? sanitizeBulletinHref(`tel:${raw.phone.trim().replace(/\s+/g, '')}`)
        : null;
    const whatsapp =
      typeof raw.whatsapp === 'string' && raw.whatsapp.trim()
        ? buildWhatsAppHref(
            raw.whatsapp.trim(),
            activeBulletin.title,
            activeHubName,
            isHydrated
          )
        : null;
    const email =
      typeof raw.email === 'string' && raw.email.trim()
        ? sanitizeBulletinHref(`mailto:${raw.email.trim()}`)
        : null;
    const website =
      typeof raw.website === 'string' && raw.website.trim()
        ? sanitizeBulletinHref(raw.website.trim())
        : null;

    if (!phone && !whatsapp && !email && !website) return null;
    return { phone, whatsapp, email, website };
  }, [activeBulletin, activeHubName, isHydrated]);

  const localitySelectOptions = useMemo<CustomSelectOption[]>(() => {
    const base: CustomSelectOption[] = [
      { value: 'all', label: `All ${activeHubName}`, triggerLabel: 'All Localities' },
    ];
    const seen = new Set<string>();
    for (const loc of hubLocalities || []) {
      const displayName = (loc.display_name || '').trim();
      if (!displayName) continue;
      const key = displayName.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      base.push({
        value: displayName,
        label: displayName,
        triggerLabel: displayName,
      });
    }
    return base;
  }, [hubLocalities, activeHubName]);

  const displayedBulletins = useMemo(() => {
    const filtered = bulletins.filter((item) => {
      if (followingOnly) {
        const followsAuthor =
          Boolean(item.author_id) && isFollowing('author', item.author_id);
        const linkedShopId = item.linked_listing_id || item.linkedListing?.id;
        const followsShop =
          Boolean(linkedShopId) &&
          isFollowing('shop_listing', linkedShopId!);
        const authorOwnsFollowedShop =
          (Boolean(item.author_id) && followedShopOwnerIds.has(item.author_id)) ||
          (Boolean(item.linkedListing?.owner_id) &&
            (followedShopOwnerIds.has(item.linkedListing!.owner_id!) ||
              isFollowing('author', item.linkedListing!.owner_id!)));

        if (!followsAuthor && !followsShop && !authorOwnsFollowedShop) {
          return false;
        }
      }

      if (officialOnly) {
        const isOfficial =
          isOfficialCivicLink(item.linkedListing) ||
          getRoleBadgeMeta(item.authorRole).isAdmin ||
          Boolean(item.is_verified);
        if (!isOfficial) {
          return false;
        }
      }

      if (mediaOnly) {
        const hasMedia =
          item.image_urls.length > 0 ||
          isValidYouTubeVideoId(item.youtube_video_id);
        if (!hasMedia) {
          return false;
        }
      }

      if (selectedLocality !== 'all') {
        const locLower = selectedLocality.trim().toLowerCase();
        const hay = [
          item.linkedListing?.locality || '',
          item.locality_id || '',
          item.title || '',
          item.excerpt || '',
          ...(item.custom_tags || []),
        ]
          .join(' ')
          .toLowerCase();
        const directLocMatch =
          hay.includes(locLower) ||
          matchesLocalityFilter(
            {
              locality_id: item.locality_id,
              locality: item.linkedListing?.locality || '',
            },
            selectedLocality,
            hubLocalities
          ) ||
          matchesLocalityKeyword(
            {
              locality_id: item.locality_id,
              locality:
                item.linkedListing?.locality ||
                (item.custom_tags || []).join(' '),
            },
            locLower,
            hubLocalities
          );
        if (!directLocMatch) {
          return false;
        }
      }

      if (myAreaOnly && favoriteLocalities.length > 0) {
        const matchesAnyArea = favoriteLocalities.some((loc) => {
          const locLower = loc.trim().toLowerCase();
          if (!locLower) return false;
          const hay = [
            item.linkedListing?.locality || '',
            item.locality_id || '',
            item.title || '',
            item.excerpt || '',
            ...(item.custom_tags || []),
          ]
            .join(' ')
            .toLowerCase();
          if (hay.includes(locLower)) return true;
          return matchesLocalityKeyword(
            {
              locality:
                item.linkedListing?.locality ||
                item.locality_id ||
                (item.custom_tags || []).join(' '),
            },
            locLower,
            hubLocalities
          );
        });
        if (!matchesAnyArea) {
          return false;
        }
      }
      return true;
    });

    const sorted = [...filtered];
    if (sortBy === 'expiring_soon') {
      sorted.sort((a, b) => {
        const aExp = a.expires_at ? new Date(a.expires_at).getTime() : Number.POSITIVE_INFINITY;
        const bExp = b.expires_at ? new Date(b.expires_at).getTime() : Number.POSITIVE_INFINITY;
        if (aExp !== bExp) return aExp - bExp;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
    } else if (sortBy === 'popular') {
      const score = (b: BulletinSummary) =>
        (b.is_pinned ? 6 : 0) +
        (isOfficialCivicLink(b.linkedListing) ? 4 : 0) +
        (b.is_verified ? 2 : 0) +
        (b.image_urls.length > 0 ? 2 : 0) +
        (isValidYouTubeVideoId(b.youtube_video_id) ? 2 : 0) +
        (b.linked_listing_id || b.linked_product_id ? 1 : 0);
      sorted.sort((a, b) => {
        const diff = score(b) - score(a);
        if (diff !== 0) return diff;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
    }
    return sorted;
  }, [
    bulletins,
    followingOnly,
    officialOnly,
    mediaOnly,
    selectedLocality,
    myAreaOnly,
    favoriteLocalities,
    isFollowing,
    followedShopOwnerIds,
    hubLocalities,
    sortBy,
  ]);

  const pinnedOfficialStrip = useMemo(() => {
    return displayedBulletins
      .filter(
        (item) => item.is_pinned || isOfficialCivicLink(item.linkedListing)
      )
      .slice(0, 8);
  }, [displayedBulletins]);

  const activeFilterCount =
    (selectedLocality !== 'all' ? 1 : 0) +
    (sortBy !== 'latest' ? 1 : 0) +
    (officialOnly ? 1 : 0) +
    (mediaOnly ? 1 : 0) +
    (myAreaOnly ? 1 : 0) +
    (selectedSubcategoryId !== 'all' ? 1 : 0);

  const hasAnyActiveFilter = Boolean(
    selectedCategory !== 'all' ||
      selectedSubcategoryId !== 'all' ||
      searchInput.trim() ||
      followingOnly ||
      officialOnly ||
      mediaOnly ||
      selectedLocality !== 'all' ||
      myAreaOnly ||
      sortBy !== 'latest'
  );

  const handleResetAllFilters = () => {
    setSelectedCategory('all');
    setSelectedSubcategoryId('all');
    setSearchInput('');
    setFollowingOnly(false);
    setOfficialOnly(false);
    setMediaOnly(false);
    setSelectedLocality('all');
    setMyAreaOnly(false);
    setSortBy('latest');
  };

  const activePillId = followingOnly
    ? 'following'
    : officialOnly && selectedCategory === 'all'
      ? 'official'
      : selectedCategory;

  const feedTabPills = useMemo(() => {
    const dynamicCategories = categoryFilterOptions.filter(
      (opt) => opt.id !== 'all'
    );
    return [
      { id: 'all', label: 'All' },
      { id: 'official', label: 'Official' },
      ...dynamicCategories,
      { id: 'following', label: 'Following' },
    ];
  }, [categoryFilterOptions]);

  const handleSelectFeedPill = (pillId: string) => {
    if (pillId === 'all') {
      setSelectedCategory('all');
      setSelectedSubcategoryId('all');
      setOfficialOnly(false);
      setFollowingOnly(false);
      return;
    }
    if (pillId === 'official') {
      setSelectedCategory('all');
      setSelectedSubcategoryId('all');
      setFollowingOnly(false);
      setOfficialOnly(true);
      return;
    }
    if (pillId === 'following') {
      setSelectedCategory('all');
      setSelectedSubcategoryId('all');
      setOfficialOnly(false);
      setFollowingOnly(true);
      void refreshSavedInterests();
      void fetchBulletinsPage(0, false);
      return;
    }
    setFollowingOnly(false);
    setOfficialOnly(false);
    setSelectedCategory(pillId);
    setSelectedSubcategoryId('all');
  };

  const handleOpenReportForItem = (item: BulletinSummary) => {
    void handleOpenDetail(item).then(() => {
      setIsReportOpen(true);
    });
  };

  const extractCardContacts = (item: BulletinSummary) => {
    const raw = item.contact_channels;
    if (!raw) return null;
    const phone =
      typeof raw.phone === 'string' && raw.phone.trim()
        ? sanitizeBulletinHref(`tel:${raw.phone.trim().replace(/\s+/g, '')}`)
        : null;
    const whatsapp =
      typeof raw.whatsapp === 'string' && raw.whatsapp.trim()
        ? buildWhatsAppHref(raw.whatsapp.trim(), item.title, activeHubName, isHydrated)
        : null;
    const website =
      typeof raw.website === 'string' && raw.website.trim()
        ? sanitizeBulletinHref(raw.website.trim())
        : null;
    if (!phone && !whatsapp && !website) return null;
    return { phone, whatsapp, website };
  };

  return (
    <ModulePausedGuard module="bulletin">
    <div
      data-testid="bulletin-route-page"
      className="w-full min-h-[100dvh] bg-[var(--ps-bg)] text-[var(--ps-text)] pb-24 sm:pb-14"
    >
      <h1 className="sr-only">{activeHubName} Community Bulletin</h1>

      {/* Single Sticky Command Header */}
      <header className="sticky top-[var(--header-visible-height,56px)] z-[35] bg-[var(--ps-bg)]/95 backdrop-blur-md border-b border-[var(--ps-border)]">
        <div className="mx-auto w-full max-w-6xl px-3 sm:px-6">
          <div className="flex items-center gap-2 py-2 min-w-0">
            {/* Scrollable Category & Feed Pills */}
            <div
              role="tablist"
              aria-label="Filter bulletins by category"
              className="flex flex-1 min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar overscroll-contain py-0.5"
            >
              {feedTabPills.map((pill) => {
                const isActive = activePillId === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-testid={`bulletin-filter-${pill.id}`}
                    onClick={() => handleSelectFeedPill(pill.id)}
                    className={`relative min-h-[38px] h-9.5 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      isActive
                        ? 'text-[var(--ps-accent-fg)]'
                        : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="bulletin-active-pill"
                        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                        className="absolute inset-0 rounded-full bg-[var(--ps-accent)] shadow-2xs"
                      />
                    )}
                    {pill.id === 'official' && (
                      <ShieldCheck
                        className="relative z-10 w-3.5 h-3.5 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    {pill.id === 'following' && (
                      <UserCheck
                        className="relative z-10 w-3.5 h-3.5 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">{pill.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Right Utility Trio (44px+ touch targets) */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsSearchOpen((prev) => !prev)}
                aria-label="Search bulletins"
                aria-expanded={isSearchOpen}
                data-testid="bulletin-search-toggle-btn"
                className={`relative inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                  isSearchOpen || searchInput.trim()
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                {searchInput.trim() && !isSearchOpen && (
                  <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-[var(--ps-accent)]" />
                )}
              </button>

              {authUser?.id ? (
                <button
                  type="button"
                  onClick={() => {
                    setComposerInitialMode('compose');
                    setIsComposerOpen(true);
                  }}
                  aria-label="Post Bulletin"
                  title="Post Bulletin"
                  data-testid="bulletin-post-btn"
                  className="inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-95 transition-opacity shadow-2xs cursor-pointer"
                >
                  <Plus className="h-4.5 w-4.5" aria-hidden="true" />
                </button>
              ) : (
                <Link
                  href="/login?next=%2Fbulletin%3Fcompose%3D1"
                  aria-label="Post Bulletin"
                  title="Sign in to Post Bulletin"
                  data-testid="bulletin-post-btn"
                  className="inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-95 transition-opacity shadow-2xs"
                >
                  <Plus className="h-4.5 w-4.5" aria-hidden="true" />
                </Link>
              )}

              <button
                type="button"
                onClick={() => setIsFiltersOpen((prev) => !prev)}
                aria-label="Filter and sort bulletins"
                aria-expanded={isFiltersOpen}
                data-testid="bulletin-filters-toggle-btn"
                className={`relative inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                  isFiltersOpen || activeFilterCount > 0
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <ChevronDown
                  className={`h-4 w-4 transition-transform duration-200 ${
                    isFiltersOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
                {activeFilterCount > 0 && (
                  <span className="absolute -top-1 -right-1 inline-flex min-w-[18px] h-[18px] px-1 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[10px] font-extrabold text-[var(--ps-accent-fg)]">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Smooth Inline Expandable Search Bar */}
          <AnimatePresence initial={false}>
            {isSearchOpen && (
              <motion.div
                key="bulletin-inline-search"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                className="overflow-hidden"
              >
                <div className="pb-2.5 pt-0.5 flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <Search
                      className="w-4 h-4 text-[var(--ps-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      ref={searchInputRef}
                      type="search"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Search notices, jobs, events, publishers..."
                      aria-label="Search community bulletins"
                      data-testid="bulletin-search-input"
                      className="w-full min-h-[44px] h-11 pl-10 pr-11 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                    />
                    {searchInput && (
                      <button
                        type="button"
                        onClick={() => setSearchInput('')}
                        aria-label="Clear search"
                        className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] h-10 w-10 rounded-lg inline-flex items-center justify-center text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void fetchBulletinsPage(0, false)}
                    disabled={isInitialLoading}
                    aria-label="Refresh bulletin feed"
                    title="Refresh feed"
                    className="min-h-[44px] min-w-[44px] h-11 w-11 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] inline-flex items-center justify-center shrink-0 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <RotateCcw
                      className={`w-4 h-4 ${isInitialLoading ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Default-Collapsed Filter & Sort Tray */}
          <AnimatePresence initial={false}>
            {isFiltersOpen && (
              <motion.div
                key="bulletin-filter-tray"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
                className="overflow-hidden"
              >
                <div
                  data-testid="bulletin-filter-tray"
                  className="pb-3 pt-1.5 border-t border-[var(--ps-border)]/70 space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-2">
                    <div className="w-full lg:w-52">
                      <CustomSelectModal
                        options={localitySelectOptions}
                        value={selectedLocality}
                        onChange={(val) => setSelectedLocality(val || 'all')}
                        label="Filter by Locality"
                        hideLabel
                        placeholder={`All ${activeHubName}`}
                        testId="bulletin-locality-select"
                        triggerClassName="h-11 min-h-[44px]"
                      />
                    </div>

                    <div className="w-full lg:w-44">
                      <CustomSelectModal
                        options={BULLETIN_SORT_OPTIONS}
                        value={sortBy}
                        onChange={(val) =>
                          setSortBy(
                            val === 'expiring_soon' || val === 'popular'
                              ? val
                              : 'latest'
                          )
                        }
                        label="Sort Bulletins"
                        hideLabel
                        placeholder="Sort: Latest"
                        testId="bulletin-sort-select"
                        triggerClassName="h-11 min-h-[44px]"
                      />
                    </div>

                    <div className="sm:col-span-2 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        aria-pressed={officialOnly}
                        onClick={() => setOfficialOnly((prev) => !prev)}
                        data-testid="bulletin-official-only-toggle"
                        className={`min-h-[44px] h-11 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                          officialOnly
                            ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)]'
                            : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Official Only</span>
                      </button>

                      <button
                        type="button"
                        aria-pressed={mediaOnly}
                        onClick={() => setMediaOnly((prev) => !prev)}
                        data-testid="bulletin-media-only-toggle"
                        className={`min-h-[44px] h-11 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                          mediaOnly
                            ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)]'
                            : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        <ImageIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>With Media / Video</span>
                      </button>

                      <button
                        type="button"
                        aria-pressed={myAreaOnly}
                        data-testid="bulletin-my-area-filter-pill"
                        onClick={() => {
                          if (favoriteLocalities.length === 0) {
                            setStatus(
                              'idle',
                              'Pick 1–3 Favorite Localities in Settings → My Area to filter by your neighborhood'
                            );
                          }
                          setMyAreaOnly((prev) => !prev);
                        }}
                        className={`min-h-[44px] h-11 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                          myAreaOnly
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          My Area
                          {favoriteLocalities.length > 0
                            ? ` (${favoriteLocalities.length})`
                            : ''}
                        </span>
                      </button>

                      {hasAnyActiveFilter && (
                        <button
                          type="button"
                          onClick={handleResetAllFilters}
                          data-testid="bulletin-filter-reset-btn"
                          className="min-h-[44px] h-11 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Reset</span>
                        </button>
                      )}

                      <Link
                        href="/pricing"
                        data-testid="bulletin-plans-link"
                        className="ml-auto min-h-[44px] h-11 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/70 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <span>Posting Plans →</span>
                      </Link>
                    </div>
                  </div>

                  {/* Secondary Nested Subcategory Chip Strip */}
                  {bulletinSubcategoryChips.length > 0 && (
                    <div
                      data-testid="bulletin-subcategory-strip"
                      className="flex items-center gap-1.5 overflow-x-auto no-scrollbar overscroll-contain pt-0.5"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedSubcategoryId('all')}
                        className={`min-h-[36px] h-9 px-2.5 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          selectedSubcategoryId === 'all'
                            ? 'bg-[var(--ps-accent)]/15 text-[var(--ps-accent)] border border-[var(--ps-accent)]/40'
                            : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        All {activeRootBulletinNode?.display_name || selectedCategory}
                      </button>
                      {bulletinSubcategoryChips.map((sub) => {
                        const isSubActive = selectedSubcategoryId === sub.id;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() =>
                              setSelectedSubcategoryId(isSubActive ? 'all' : sub.id)
                            }
                            className={`min-h-[36px] h-9 px-2.5 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                              isSubActive
                                ? 'bg-[var(--ps-accent)]/15 text-[var(--ps-accent)] border border-[var(--ps-accent)]/40'
                                : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                            }`}
                          >
                            {sub.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl px-3 sm:px-6 pt-3 sm:pt-4 space-y-4">
        <PromoBannerSlot placement="bulletin_top" compact />

        {/* Error State */}
        {errorMessage && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => void fetchBulletinsPage(0, false)}
              className="min-h-[44px] h-11 px-3.5 rounded-xl bg-rose-600 text-white font-semibold hover:bg-rose-700 transition-colors cursor-pointer"
            >
              Try Again
            </button>
          </div>
        )}

        {/* Initial Loading Skeleton Grid */}
        {isInitialLoading ? (
          <div
            data-testid="bulletin-feed-skeleton"
            className="grid grid-cols-1 md:grid-cols-2 gap-3.5"
          >
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="dd-shimmer h-5 w-24 rounded-md" />
                  <div className="dd-shimmer h-4 w-20 rounded" />
                </div>
                <div className="dd-shimmer h-5 w-5/6 rounded" />
                <div className="space-y-1.5">
                  <div className="dd-shimmer h-3.5 w-full rounded" />
                  <div className="dd-shimmer h-3.5 w-4/5 rounded" />
                </div>
                <div className="pt-2 border-t border-[var(--ps-border)]/70 flex items-center justify-between">
                  <div className="dd-shimmer h-4 w-32 rounded" />
                  <div className="dd-shimmer h-3.5 w-20 rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : displayedBulletins.length === 0 ? (
          /* Empty State */
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 sm:p-10 text-center space-y-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] flex items-center justify-center text-[var(--ps-text-muted)] mx-auto">
              <Newspaper className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-[var(--ps-text)]">
                {hasAnyActiveFilter
                  ? `No bulletins match your filters in ${activeHubName}`
                  : `No bulletins in ${activeHubName} yet`}
              </h2>
              <p className="text-xs text-[var(--ps-text-muted)]">
                {followingOnly
                  ? 'Follow local businesses or publishers to see their bulletins here.'
                  : myAreaOnly && favoriteLocalities.length === 0
                    ? 'Add 1–3 Favorite Localities in Settings → My Area to filter by your neighborhood.'
                    : hasAnyActiveFilter
                      ? 'Try clearing your search or switching back to All categories.'
                      : 'Share a job, event, or announcement — it will appear here for the whole hub.'}
              </p>
            </div>
            {!hasAnyActiveFilter ? (
              authUser?.id ? (
                <button
                  type="button"
                  onClick={() => {
                    setComposerInitialMode('compose');
                    setIsComposerOpen(true);
                  }}
                  data-testid="bulletin-zero-data-cta"
                  className="inline-flex min-h-[44px] h-11 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-2xs hover:opacity-95 transition-opacity cursor-pointer"
                >
                  Post the first bulletin
                </button>
              ) : (
                <Link
                  href="/login?next=%2Fbulletin%3Fcompose%3D1"
                  data-testid="bulletin-zero-data-cta"
                  className="inline-flex min-h-[44px] h-11 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-2xs hover:opacity-95 transition-opacity"
                >
                  Sign in to post a bulletin
                </Link>
              )
            ) : (
              <button
                type="button"
                onClick={handleResetAllFilters}
                className="min-h-[44px] h-11 px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold hover:opacity-95 transition-opacity cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4 min-w-0">
            {/* Pinned & Official Notices Horizontal Snap-Scroll Strip */}
            {pinnedOfficialStrip.length > 0 && (
              <section
                aria-label="Pinned and official notices"
                data-testid="bulletin-pinned-official-strip"
                className="space-y-2 min-w-0"
              >
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    <Pin className="w-3 h-3 text-[var(--ps-accent)]" aria-hidden="true" />
                    <span>Pinned &amp; Official ({pinnedOfficialStrip.length})</span>
                  </span>
                </div>
                <div className="flex items-stretch gap-2.5 overflow-x-auto no-scrollbar overscroll-contain snap-x snap-mandatory pb-1">
                  {pinnedOfficialStrip.map((item) => {
                    const isCivic = isOfficialCivicLink(item.linkedListing);
                    const catMeta = CATEGORY_META[item.category] || CATEGORY_META.notice;
                    return (
                      <article
                        key={`strip-${item.id}`}
                        onClick={() => void handleOpenDetail(item)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void handleOpenDetail(item);
                          }
                        }}
                        className="snap-start shrink-0 w-[272px] sm:w-[310px] rounded-2xl border border-[var(--ps-accent)]/35 bg-[var(--ps-surface)] p-3 flex flex-col justify-between gap-2 cursor-pointer hover:border-[var(--ps-accent)] transition-colors shadow-2xs"
                      >
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1 min-w-0">
                              {item.is_pinned && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[10px] font-bold">
                                  <Pin className="w-2.5 h-2.5" aria-hidden="true" />
                                  <span>Pinned</span>
                                </span>
                              )}
                              {isCivic && item.linked_listing_id && (
                                <Link
                                  href={`/explore?civic=${encodeURIComponent(item.linked_listing_id)}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200 text-[10px] font-bold truncate hover:underline"
                                >
                                  <ShieldCheck className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                  <span className="truncate">Official</span>
                                </Link>
                              )}
                            </div>
                            <span className="text-[10px] font-medium text-[var(--ps-text-muted)] whitespace-nowrap shrink-0">
                              {formatRelativeTime(item.created_at, mountNowMs)}
                            </span>
                          </div>
                          <h2 className="text-xs sm:text-sm font-bold text-[var(--ps-text)] line-clamp-2 leading-snug">
                            {item.title}
                          </h2>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--ps-text-muted)] pt-1 border-t border-[var(--ps-border)]/60">
                          <span className="truncate font-semibold text-[var(--ps-text)]">
                            {isCivic
                              ? item.linkedListing?.title || item.authorName
                              : item.authorName}
                          </span>
                          <span className="shrink-0 font-semibold">{catMeta.label}</span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Compact Adaptive Bulletin Feed Grid */}
            <section className="space-y-4 min-w-0">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-3.5 min-w-0">
                {displayedBulletins.map((item) => {
                  const catMeta = CATEGORY_META[item.category] || CATEGORY_META.notice;
                  const CatIcon = catMeta.icon;
                  const roleMeta = getRoleBadgeMeta(item.authorRole);
                  const expiryLabel = formatExpiryDate(item.expires_at);
                  const hasVideo = isValidYouTubeVideoId(item.youtube_video_id);
                  const isVideoPlaying = Boolean(activeVideoCards[item.id]);
                  const isCivicInstitution = isOfficialCivicLink(item.linkedListing);
                  const isExcerptExpanded = Boolean(expandedExcerpts[item.id]);
                  const hasLongExcerpt = item.excerpt.length > 140;
                  const cardContacts = extractCardContacts(item);

                  const hasProduct = Boolean(item.linked_product_id);
                  const hasListing = Boolean(item.linked_listing_id);
                  const hasBookingCta = Boolean(
                    hasListing &&
                      (item.linkedListing?.booking_enabled ||
                        item.linkedListing?.listing_vertical === 'booking_venue' ||
                        item.linkedListing?.listing_vertical === 'hotel_stay' ||
                        item.linkedListing?.listing_vertical === 'vehicles_rentals' ||
                        item.category === 'event' ||
                        (item.linkedListing?.booking_mode &&
                          item.linkedListing.booking_mode !== 'none'))
                  );
                  const linkedHref = hasProduct
                    ? item.linkedProduct?.listing_id || item.linked_listing_id
                      ? `/listing/${encodeURIComponent(
                          item.linkedProduct?.listing_id ||
                            item.linked_listing_id ||
                            ''
                        )}#product-${encodeURIComponent(item.linked_product_id || '')}`
                      : item.linked_url ||
                        `/marketplace?q=${encodeURIComponent(
                          item.linkedProduct?.title || item.title
                        )}`
                    : hasListing
                      ? isCivicInstitution
                        ? `/explore?civic=${encodeURIComponent(item.linked_listing_id || '')}`
                        : `/listing/${encodeURIComponent(item.linked_listing_id || '')}`
                      : item.linked_url || null;
                  const linkedLabel = hasProduct
                    ? 'View Product →'
                    : hasListing
                      ? isCivicInstitution
                        ? 'Map'
                        : 'View Shop →'
                      : 'View →';

                  return (
                    <article
                      key={item.id}
                      data-testid={`bulletin-card-${item.id}`}
                      onClick={() => void handleOpenDetail(item)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          void handleOpenDetail(item);
                        }
                      }}
                      className={`group rounded-2xl border bg-[var(--ps-surface)] p-3 sm:p-3.5 min-w-0 flex flex-col justify-between gap-2.5 cursor-pointer transition-all hover:border-[var(--ps-accent)]/60 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] ${
                        item.is_pinned
                          ? 'border-[var(--ps-accent)]/45 ring-1 ring-[var(--ps-accent)]/15'
                          : 'border-[var(--ps-border)]'
                      }`}
                    >
                      <div className="space-y-2.5 min-w-0">
                        {/* Compact Header: Author/Institution + Official Badge + Category + Relative Time */}
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {item.authorAvatarUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={item.authorAvatarUrl}
                                alt={item.authorName}
                                referrerPolicy="no-referrer"
                                className="w-6 h-6 rounded-full object-cover border border-[var(--ps-border)] shrink-0"
                              />
                            ) : (
                              <span className="w-6 h-6 rounded-full bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] text-[10px] font-bold text-[var(--ps-accent)] inline-flex items-center justify-center shrink-0">
                                {(isCivicInstitution
                                  ? item.linkedListing?.title || item.authorName
                                  : item.authorName
                                )
                                  .charAt(0)
                                  .toUpperCase()}
                              </span>
                            )}
                            <span className="text-xs font-bold text-[var(--ps-text)] truncate max-w-[140px] sm:max-w-[175px]">
                              {isCivicInstitution
                                ? item.linkedListing?.title || item.authorName
                                : item.authorName}
                            </span>

                            {isCivicInstitution && item.linked_listing_id ? (
                              <Link
                                href={`/explore?civic=${encodeURIComponent(item.linked_listing_id)}`}
                                onClick={(e) => e.stopPropagation()}
                                data-testid={`bulletin-official-institution-badge-${item.id}`}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200 text-[10px] font-bold shrink-0 hover:underline"
                              >
                                <ShieldCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>Official</span>
                              </Link>
                            ) : (roleMeta.isAdmin || item.is_verified) ? (
                              <span
                                title={roleMeta.isAdmin ? roleMeta.label : 'Verified Publisher'}
                                className="inline-flex shrink-0 text-[var(--ps-accent)]"
                              >
                                <BadgeCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              </span>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold ${catMeta.badgeClass}`}
                            >
                              <CatIcon className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                              <span>{catMeta.label}</span>
                            </span>
                            <span className="text-[10px] font-medium text-[var(--ps-text-muted)] whitespace-nowrap">
                              {formatRelativeTime(item.created_at, mountNowMs)}
                            </span>
                          </div>
                        </div>

                        {/* Title + 3-line clamped Excerpt with smooth inline expand */}
                        <div className="space-y-1 min-w-0">
                          <h2 className="text-sm sm:text-[15px] font-bold tracking-tight text-[var(--ps-text)] group-hover:text-[var(--ps-accent)] transition-colors line-clamp-2 leading-snug">
                            {item.title}
                          </h2>
                          {item.excerpt && (
                            <div className="space-y-1">
                              <p
                                className={`text-xs leading-relaxed text-[var(--ps-text-muted)] ${
                                  isExcerptExpanded ? '' : 'line-clamp-3'
                                }`}
                              >
                                {item.excerpt}
                              </p>
                              {hasLongExcerpt && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedExcerpts((prev) => ({
                                      ...prev,
                                      [item.id]: !prev[item.id],
                                    }));
                                  }}
                                  className="text-[11px] font-semibold text-[var(--ps-accent)] hover:underline cursor-pointer"
                                >
                                  {isExcerptExpanded ? 'Show less' : 'Read more'}
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Compact Image Preview Strip (taps cleanly into z-[90] Lightbox) */}
                        {item.image_urls.length > 0 && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className={
                              item.image_urls.length === 1
                                ? 'w-full'
                                : 'grid grid-cols-2 gap-1.5'
                            }
                          >
                            {item.image_urls.slice(0, 2).map((imgUrl, idx) => {
                              const extraCount =
                                idx === 1 && item.image_urls.length > 2
                                  ? item.image_urls.length - 2
                                  : 0;
                              return (
                                <button
                                  key={`${item.id}-img-${idx}`}
                                  type="button"
                                  onClick={() => setPreviewImageUrl(imgUrl)}
                                  aria-label={`View image ${idx + 1} for ${item.title}`}
                                  className={`relative w-full overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] hover:border-[var(--ps-accent)] transition-colors cursor-pointer ${
                                    item.image_urls.length === 1
                                      ? 'aspect-[16/9] max-h-48'
                                      : 'aspect-[4/3] max-h-36'
                                  }`}
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={imgUrl}
                                    alt={`${item.title} image ${idx + 1}`}
                                    referrerPolicy="no-referrer"
                                    loading="lazy"
                                    className="w-full h-full object-cover"
                                  />
                                  {extraCount > 0 && (
                                    <span className="absolute inset-0 bg-black/50 text-white text-xs font-bold flex items-center justify-center">
                                      +{extraCount} more
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Lazy On-Tap YouTube Video Preview (60fps scroll on mobile) */}
                        {hasVideo && item.youtube_video_id && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="relative w-full aspect-video rounded-xl overflow-hidden border border-[var(--ps-border)] bg-black"
                          >
                            {isVideoPlaying ? (
                              <iframe
                                src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(
                                  item.youtube_video_id
                                )}?autoplay=1&rel=0`}
                                title={item.title}
                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                allowFullScreen
                                className="w-full h-full border-0"
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  setActiveVideoCards((prev) => ({
                                    ...prev,
                                    [item.id]: true,
                                  }))
                                }
                                aria-label={`Play video for ${item.title}`}
                                data-testid={`bulletin-video-play-${item.id}`}
                                className="group/vid relative w-full h-full flex items-center justify-center cursor-pointer"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={`https://i.ytimg.com/vi/${encodeURIComponent(
                                    item.youtube_video_id
                                  )}/hqdefault.jpg`}
                                  alt={`${item.title} video thumbnail`}
                                  referrerPolicy="no-referrer"
                                  loading="lazy"
                                  className="w-full h-full object-cover opacity-90 group-hover/vid:opacity-100 transition-opacity"
                                />
                                <span className="absolute inset-0 bg-black/25 flex items-center justify-center">
                                  <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg group-hover/vid:scale-105 transition-transform">
                                    <Play className="w-5 h-5 fill-current ml-0.5" aria-hidden="true" />
                                  </span>
                                </span>
                                <span className="absolute bottom-2 left-2 rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-white">
                                  Tap to play video
                                </span>
                              </button>
                            )}
                          </div>
                        )}

                        {/* Compact Expiry / Product Price Meta Line (when relevant) */}
                        {(expiryLabel ||
                          (hasProduct && item.linkedProduct?.price != null)) && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--ps-text-muted)]">
                            {hasProduct && item.linkedProduct?.price != null && (
                              <span className="font-bold text-[var(--ps-accent)]">
                                {Number(item.linkedProduct.price) > 0
                                  ? `${formatPriceOrRequest(item.linkedProduct.price)}/${item.linkedProduct.unit || 'item'}`
                                  : formatPriceOrRequest(null)}
                              </span>
                            )}
                            {expiryLabel && (
                              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>Exp. {expiryLabel}</span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Unified Sleek Footer: Contextual CTA / Contact Chips + Follow, Save, Share, Report */}
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="pt-2.5 border-t border-[var(--ps-border)]/70 flex flex-wrap items-center justify-between gap-2 min-w-0"
                      >
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          {hasBookingCta && (
                            <button
                              type="button"
                              onClick={() =>
                                setActiveBookingListing(
                                  item.linkedListing || {
                                    id: item.linked_listing_id || '',
                                    title: item.title,
                                  }
                                )
                              }
                              data-testid={`bulletin-quick-book-btn-${item.id}`}
                              className="inline-flex min-h-[44px] h-11 items-center gap-1 rounded-xl bg-theme-primary hover:opacity-90 px-3 text-xs font-bold text-[hsl(var(--color-primary-foreground))] shadow-2xs transition cursor-pointer whitespace-nowrap"
                            >
                              <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>Book Now →</span>
                            </button>
                          )}

                          {linkedHref && (
                            <Link
                              href={linkedHref}
                              data-testid={`bulletin-linked-entity-cta-${item.id}`}
                              className="inline-flex min-h-[44px] h-11 items-center gap-1 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-3 text-xs font-bold shadow-2xs hover:opacity-95 transition-opacity whitespace-nowrap"
                            >
                              {hasProduct ? (
                                <ShoppingBag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              ) : isCivicInstitution ? (
                                <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              ) : (
                                <Store className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              )}
                              <span>{linkedLabel}</span>
                            </Link>
                          )}

                          {!hasBookingCta && !linkedHref && cardContacts?.phone && (
                            <a
                              href={cardContacts.phone}
                              className="inline-flex min-h-[44px] h-11 items-center gap-1 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-3 text-xs font-bold hover:opacity-95 transition-opacity whitespace-nowrap"
                            >
                              <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>Call</span>
                            </a>
                          )}

                          {!hasBookingCta && !linkedHref && cardContacts?.whatsapp && (
                            <a
                              href={cardContacts.whatsapp}
                              target="_blank"
                              rel="noopener noreferrer nofollow"
                              className="inline-flex min-h-[44px] h-11 items-center gap-1 rounded-xl border border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 px-3 text-xs font-bold hover:bg-emerald-500/20 transition-colors whitespace-nowrap"
                            >
                              <MessageCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>WhatsApp</span>
                            </a>
                          )}

                          {!hasBookingCta &&
                            !linkedHref &&
                            !cardContacts?.phone &&
                            !cardContacts?.whatsapp &&
                            cardContacts?.website && (
                              <a
                                href={cardContacts.website}
                                target="_blank"
                                rel="noopener noreferrer nofollow"
                                className="inline-flex min-h-[44px] h-11 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] px-3 text-xs font-semibold hover:border-[var(--ps-accent)] transition-colors whitespace-nowrap"
                              >
                                <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>Open Link</span>
                              </a>
                            )}
                        </div>

                        <div className="flex items-center gap-1 ml-auto shrink-0">
                          {item.author_id && authUser?.id !== item.author_id && (
                            <button
                              type="button"
                              onClick={() => void toggleFollow('author', item.author_id)}
                              aria-label={
                                isFollowing('author', item.author_id)
                                  ? `Unfollow ${item.authorName}`
                                  : `Follow ${item.authorName}`
                              }
                              title={
                                isFollowing('author', item.author_id)
                                  ? 'Following'
                                  : 'Follow publisher'
                              }
                              data-testid={`bulletin-follow-author-card-${item.id}`}
                              className={`inline-flex min-h-[44px] h-11 px-2.5 rounded-xl border text-[11px] font-semibold items-center gap-1 transition-colors cursor-pointer ${
                                isFollowing('author', item.author_id)
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              {isFollowing('author', item.author_id) ? (
                                <UserCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              ) : (
                                <UserPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              )}
                              <span className="hidden sm:inline">
                                {isFollowing('author', item.author_id)
                                  ? 'Following'
                                  : 'Follow'}
                              </span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void toggleSave('bulletin', item.id)}
                            aria-label={
                              isSaved('bulletin', item.id)
                                ? 'Remove bulletin from saved'
                                : 'Save bulletin'
                            }
                            title={isSaved('bulletin', item.id) ? 'Saved' : 'Save bulletin'}
                            data-testid={`bulletin-save-card-${item.id}`}
                            className={`inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                              isSaved('bulletin', item.id)
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-accent)] hover:border-[var(--ps-accent)]/60'
                            }`}
                          >
                            <Bookmark
                              className={`w-4 h-4 ${
                                isSaved('bulletin', item.id) ? 'fill-current' : ''
                              }`}
                              aria-hidden="true"
                            />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              const origin =
                                typeof window !== 'undefined'
                                  ? window.location.origin
                                  : '';
                              openShareSheet({
                                title: item.title,
                                subtitle:
                                  item.excerpt || `${activeHubName} Community Notice`,
                                text: item.excerpt || `${item.title} (${activeHubName})`,
                                url: origin
                                  ? `${origin}/bulletin?post=${encodeURIComponent(item.id)}`
                                  : `/bulletin?post=${encodeURIComponent(item.id)}`,
                                imageUrl: item.image_urls?.[0] || null,
                                categoryLabel:
                                  CATEGORY_META[item.category]?.label || 'Bulletin',
                                verticalBadge: 'Community Bulletin',
                                locality: item.linkedListing?.locality || activeHubName,
                                isVerified: Boolean(item.is_verified),
                              });
                            }}
                            aria-label={`Share ${item.title}`}
                            title="Share bulletin"
                            data-testid={`bulletin-card-share-${item.id}`}
                            className="inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer"
                          >
                            <Share2 className="w-4 h-4" aria-hidden="true" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenReportForItem(item)}
                            aria-label={`Report ${item.title}`}
                            title="Report bulletin"
                            data-testid={`bulletin-card-report-${item.id}`}
                            className="inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-rose-600 hover:border-rose-500/40 transition-colors cursor-pointer"
                          >
                            <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {/* Load More Pagination */}
              {hasMore && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={() => void fetchBulletinsPage(offset + PAGE_SIZE, true)}
                    disabled={isLoadingMore}
                    data-testid="bulletin-load-more-btn"
                    className="min-h-[44px] h-11 px-4 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] hover:bg-[var(--ps-surface-alt)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {isLoadingMore ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>Loading more...</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-4 h-4" aria-hidden="true" />
                        <span>Load More Bulletins</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Centered Framer Motion Bulletin Detail Modal (z-[90]) */}
      <AnimatePresence>
        {activeBulletin && (
          <motion.div
            key="bulletin-detail-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setActiveBulletin(null)}
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-4 overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bulletin-modal-title"
            data-testid="bulletin-detail-modal"
          >
            <motion.div
              key="bulletin-detail-panel"
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ type: 'spring', stiffness: 360, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl max-h-[88dvh] flex flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
            >
              {/* Modal Header */}
              <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--ps-border)] flex items-start justify-between gap-3 shrink-0 bg-[var(--ps-surface)]">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeBulletin.is_pinned && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-[10px] font-bold uppercase tracking-wider">
                        <Pin className="w-3 h-3" aria-hidden="true" />
                        <span>Pinned</span>
                      </span>
                    )}
                    {(() => {
                      const catMeta =
                        CATEGORY_META[activeBulletin.category] ||
                        CATEGORY_META.notice;
                      const CatIcon = catMeta.icon;
                      return (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wider ${catMeta.badgeClass}`}
                        >
                          <CatIcon className="w-3 h-3" aria-hidden="true" />
                          <span>{catMeta.label}</span>
                        </span>
                      );
                    })()}
                    {isOfficialCivicLink(activeBulletin.linkedListing) && (
                      <span
                        data-testid="bulletin-modal-official-institution-badge"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200 text-[10px] font-bold tracking-wide"
                      >
                        <ShieldCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>
                          Official · {activeBulletin.linkedListing?.title || 'Institution'}
                        </span>
                      </span>
                    )}
                    {(Boolean(activeBulletin.is_global) ||
                      (Array.isArray(activeBulletin.target_hub_ids) &&
                        activeBulletin.target_hub_ids.length > 1)) && (
                      <span
                        data-testid="bulletin-modal-regional-badge"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold uppercase tracking-wider"
                      >
                        <Globe className="w-3 h-3" aria-hidden="true" />
                        <span>Regional / Global</span>
                      </span>
                    )}
                    {activeBulletin.expires_at && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ps-text-muted)]">
                        <Clock className="w-3 h-3" aria-hidden="true" />
                        <span>Expires {formatExpiryDate(activeBulletin.expires_at)}</span>
                      </span>
                    )}
                  </div>

                  <h2
                    id="bulletin-modal-title"
                    className="text-base sm:text-lg font-bold tracking-tight text-[var(--ps-text)] leading-snug"
                  >
                    {activeBulletin.title}
                  </h2>

                  {/* Author Accountability Bar + Follow Author */}
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--ps-text-muted)]">
                    <span className="font-semibold text-[var(--ps-text)]">
                      {activeBulletin.authorName}
                    </span>
                    {(() => {
                      const roleMeta = getRoleBadgeMeta(activeBulletin.authorRole);
                      return (
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            roleMeta.isAdmin
                              ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300'
                              : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {roleMeta.isAdmin ? (
                            <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <BadgeCheck className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>{roleMeta.label}</span>
                        </span>
                      );
                    })()}
                    {activeBulletin.author_id && (
                      <button
                        type="button"
                        onClick={() =>
                          void toggleFollow('author', activeBulletin.author_id)
                        }
                        data-testid="bulletin-modal-follow-author"
                        className={`h-7 px-2.5 rounded-full border text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                          isFollowing('author', activeBulletin.author_id)
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        {isFollowing('author', activeBulletin.author_id) ? (
                          <>
                            <UserCheck className="w-3 h-3" aria-hidden="true" />
                            <span>Following</span>
                          </>
                        ) : (
                          <>
                            <UserPlus className="w-3 h-3" aria-hidden="true" />
                            <span>Follow</span>
                          </>
                        )}
                      </button>
                    )}
                    <span className="text-[var(--ps-border)]">·</span>
                    <span>Posted {formatRelativeTime(activeBulletin.created_at, mountNowMs)}</span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void toggleSave('bulletin', activeBulletin.id)}
                    aria-label={
                      isSaved('bulletin', activeBulletin.id)
                        ? 'Remove bulletin from saved'
                        : 'Save bulletin'
                    }
                    title={isSaved('bulletin', activeBulletin.id) ? 'Saved' : 'Save bulletin'}
                    data-testid="bulletin-modal-save-btn"
                    className={`h-8 w-8 rounded-lg border inline-flex items-center justify-center transition-colors cursor-pointer ${
                      isSaved('bulletin', activeBulletin.id)
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-accent)]'
                    }`}
                  >
                    <Bookmark
                      className={`w-3.5 h-3.5 ${
                        isSaved('bulletin', activeBulletin.id) ? 'fill-current' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveBulletin(null)}
                    aria-label="Close bulletin details"
                    data-testid="bulletin-modal-close-btn"
                    className="h-8 w-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Modal Scrollable Body */}
              <div className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-5 py-4 space-y-4">
                {isDetailLoading ? (
                  <div className="space-y-2.5 py-4">
                    <div className="dd-shimmer h-4 w-full rounded" />
                    <div className="dd-shimmer h-4 w-11/12 rounded" />
                    <div className="dd-shimmer h-4 w-4/5 rounded" />
                  </div>
                ) : (
                  <BulletinContentRenderer
                    content={activeBulletin.content_json || activeBulletin.excerpt}
                  />
                )}

                {/* Image Gallery */}
                {activeBulletin.image_urls.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Attachments ({activeBulletin.image_urls.length})
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {activeBulletin.image_urls.map((imgUrl, idx) => (
                        <button
                          key={`${imgUrl}-${idx}`}
                          type="button"
                          onClick={() => setPreviewImageUrl(imgUrl)}
                          className="relative aspect-[4/3] rounded-xl overflow-hidden border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] hover:border-[var(--ps-accent)] transition-colors"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={imgUrl}
                            alt={`${activeBulletin.title} attachment ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Sandboxed YouTube Video Player */}
                {isValidYouTubeVideoId(activeBulletin.youtube_video_id) && (
                  <YouTubeEmbedPlayer
                    videoId={activeBulletin.youtube_video_id}
                    title={activeBulletin.title}
                  />
                )}

                {/* Optional Linked Entity Deep Link (Listing / Product / Offer) */}
                {(activeBulletin.linked_product_id ||
                  activeBulletin.linked_listing_id ||
                  activeBulletin.linked_url) && (() => {
                  const hasProduct = Boolean(activeBulletin.linked_product_id);
                  const hasListing = Boolean(activeBulletin.linked_listing_id);
                  const isCivicInstitution = isOfficialCivicLink(
                    activeBulletin.linkedListing
                  );
                  const ctaHref = hasProduct
                    ? activeBulletin.linkedProduct?.listing_id ||
                      activeBulletin.linked_listing_id
                      ? `/listing/${encodeURIComponent(
                          activeBulletin.linkedProduct?.listing_id ||
                            activeBulletin.linked_listing_id ||
                            ''
                        )}#product-${encodeURIComponent(
                          activeBulletin.linked_product_id || ''
                        )}`
                      : activeBulletin.linked_url ||
                        `/marketplace?q=${encodeURIComponent(
                          activeBulletin.linkedProduct?.title ||
                            activeBulletin.title
                        )}`
                    : hasListing
                      ? isCivicInstitution
                        ? `/explore?civic=${encodeURIComponent(
                            activeBulletin.linked_listing_id || ''
                          )}`
                        : `/listing/${encodeURIComponent(
                            activeBulletin.linked_listing_id || ''
                          )}`
                      : activeBulletin.linked_url || '/explore';
                  const ctaLabel = hasProduct
                    ? 'View Product →'
                    : hasListing
                      ? isCivicInstitution
                        ? 'View Institution on Map →'
                        : 'View Listing →'
                      : 'View Offer →';
                  return (
                    <div className="rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)]/35 p-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {hasProduct ? (
                          <ShoppingBag
                            className="w-4 h-4 text-[var(--ps-accent)] shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <Store
                            className="w-4 h-4 text-[var(--ps-accent)] shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[var(--ps-text)] truncate">
                            {hasProduct
                              ? activeBulletin.linkedProduct?.title ||
                                'Linked Marketplace Item'
                              : hasListing
                                ? activeBulletin.linkedListing?.title ||
                                  'Linked Local Business'
                                : activeBulletin.title}
                          </p>
                          {hasProduct &&
                            activeBulletin.linkedProduct?.price != null && (
                              <p className="text-[11px] font-bold text-[var(--ps-accent)] truncate">
                                ₹
                                {Number(
                                  activeBulletin.linkedProduct.price
                                ).toLocaleString('en-IN')}
                                /{activeBulletin.linkedProduct.unit || 'item'}
                              </p>
                            )}
                          {!hasProduct &&
                            activeBulletin.linkedListing?.locality && (
                              <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                                {formatLocalityBreadcrumb(
                                  activeBulletin.linkedListing.locality,
                                  hubLocalities
                                ) || activeBulletin.linkedListing.locality}
                              </p>
                            )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {hasListing &&
                          (activeBulletin.linkedListing?.booking_enabled ||
                            activeBulletin.linkedListing?.listing_vertical === 'booking_venue' ||
                            activeBulletin.linkedListing?.listing_vertical === 'hotel_stay' ||
                            activeBulletin.linkedListing?.listing_vertical === 'vehicles_rentals' ||
                            activeBulletin.category === 'event' ||
                            (activeBulletin.linkedListing?.booking_mode &&
                              activeBulletin.linkedListing.booking_mode !== 'none')) && (
                            <button
                              type="button"
                              onClick={() => {
                                const target = activeBulletin.linkedListing || {
                                  id: activeBulletin.linked_listing_id || '',
                                  title: activeBulletin.title,
                                };
                                setActiveBulletin(null);
                                setActiveBookingListing(target);
                              }}
                              data-testid="bulletin-detail-book-now-btn"
                              className="h-8 sm:h-9 px-3 rounded-lg bg-[#047857] hover:bg-[#065f46] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <CalendarDays className="w-3.5 h-3.5" />
                              <span>Book Now →</span>
                            </button>
                          )}
                        <Link
                          href={ctaHref}
                          data-testid="bulletin-view-linked-listing"
                          onClick={() => setActiveBulletin(null)}
                          className="h-8 sm:h-9 px-3 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-95 transition-opacity shrink-0"
                        >
                          <span>{ctaLabel}</span>
                        </Link>
                      </div>
                    </div>
                  );
                })()}

                {/* Inline Report Form */}
                {isReportOpen && (
                  <form
                    onSubmit={(e) => void handleSubmitReport(e)}
                    data-testid="bulletin-report-form"
                    className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                        <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Report this bulletin</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsReportOpen(false)}
                        className="text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]"
                      >
                        Cancel
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {REPORT_REASONS.map((reason) => (
                        <button
                          key={reason}
                          type="button"
                          onClick={() => setSelectedReason(reason)}
                          className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                            selectedReason === reason
                              ? 'bg-rose-600 text-white border-rose-600'
                              : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)] border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                          }`}
                        >
                          {reason}
                        </button>
                      ))}
                    </div>

                    <textarea
                      rows={2}
                      value={customReason}
                      onChange={(e) => setCustomReason(e.target.value)}
                      placeholder="Optional extra details for moderators..."
                      className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                    />


                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={isSubmittingReport}
                        data-testid="bulletin-submit-report-btn"
                        className="h-9 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
                      >
                        {isSubmittingReport && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        <span>Submit Report</span>
                      </button>
                    </div>
                  </form>
                )}

                {activeBulletin.linkedListing && (
                  <div className="pt-2">
                    <DynamicListingLocationMap
                      listingId={activeBulletin.linkedListing.id}
                      title={
                        activeBulletin.linkedListing.title ||
                        activeBulletin.title
                      }
                      locality={
                        activeBulletin.linkedListing.locality || activeHubName
                      }
                      coordinates={
                        activeHub?.center_lat && activeHub?.center_lng
                          ? {
                              lat: Number(activeHub.center_lat),
                              lng: Number(activeHub.center_lng),
                            }
                          : undefined
                      }
                      listingVertical={
                        isOfficialCivicLink(activeBulletin.linkedListing)
                          ? 'public_civic'
                          : 'bulletin'
                      }
                      exploreHrefOverride={
                        isOfficialCivicLink(activeBulletin.linkedListing)
                          ? `/explore?civic=${encodeURIComponent(
                              activeBulletin.linkedListing.id
                            )}`
                          : `/listing/${encodeURIComponent(
                              activeBulletin.linkedListing.id
                            )}`
                      }
                      compact
                    />
                  </div>
                )}
              </div>

              {/* Modal Footer: External Contact Bar + Report Trigger */}
              <div className="px-4 sm:px-5 py-3 border-t border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeContacts?.phone && (
                    <a
                      href={activeContacts.phone}
                      data-testid="bulletin-contact-call"
                      className="h-8 px-3 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-95 transition-opacity"
                    >
                      <Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Call</span>
                    </a>
                  )}
                  {activeContacts?.whatsapp && (
                    <a
                      href={activeContacts.whatsapp}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      data-testid="bulletin-contact-whatsapp"
                      className="h-8 px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-700 transition-colors"
                    >
                      <MessageCircle
                        className="w-3.5 h-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>WhatsApp</span>
                    </a>
                  )}
                  {activeContacts?.email && (
                    <a
                      href={activeContacts.email}
                      data-testid="bulletin-contact-email"
                      className="h-8 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Email</span>
                    </a>
                  )}
                  {activeContacts?.website && (
                    <a
                      href={activeContacts.website}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      data-testid="bulletin-contact-website"
                      className="h-8 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Website</span>
                    </a>
                  )}
                  {!activeContacts && (
                    <span className="text-[11px] text-[var(--ps-text-muted)]">
                      No external response channels listed.
                    </span>
                  )}
                  {activeBulletin.linkedListing &&
                    (activeBulletin.linkedListing.booking_enabled ||
                      activeBulletin.linkedListing.listing_vertical === 'booking_venue' ||
                      activeBulletin.linkedListing.listing_vertical === 'hotel_stay' ||
                      (activeBulletin.linkedListing.booking_mode &&
                        activeBulletin.linkedListing.booking_mode !== 'none')) && (
                      <button
                        type="button"
                        onClick={() =>
                          setActiveBookingListing(activeBulletin.linkedListing || null)
                        }
                        data-testid="bulletin-detail-book-now-btn"
                        className="h-8 px-3 rounded-lg bg-[#047857] text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[#065f46] transition cursor-pointer"
                      >
                        <CalendarDays className="w-3.5 h-3.5" />
                        <span>Book Now</span>
                      </button>
                    )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const origin =
                        typeof window !== 'undefined'
                          ? window.location.origin
                          : '';
                      openShareSheet({
                        title: activeBulletin.title,
                        subtitle:
                          activeBulletin.excerpt ||
                          `${activeHubName} Community Notice`,
                        text:
                          activeBulletin.excerpt ||
                          `${activeBulletin.title} (${activeHubName})`,
                        url: origin
                          ? `${origin}/bulletin?post=${encodeURIComponent(activeBulletin.id)}`
                          : `/bulletin?post=${encodeURIComponent(activeBulletin.id)}`,
                        imageUrl: activeBulletin.image_urls?.[0] || null,
                        categoryLabel:
                          CATEGORY_META[activeBulletin.category]?.label ||
                          'Bulletin',
                        verticalBadge: 'Community Bulletin',
                        locality:
                          activeBulletin.linkedListing?.locality || activeHubName,
                        isVerified: Boolean(activeBulletin.is_verified),
                      });
                    }}
                    data-testid="bulletin-modal-share-btn"
                    className="h-8 px-3 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Share</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsReportOpen((prev) => !prev);
                      setReportFeedback(null);
                    }}
                    data-testid="bulletin-report-btn"
                    className="h-8 px-3 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-semibold text-[var(--ps-text-muted)] hover:text-rose-600 hover:border-rose-500/40 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Flag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Report</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Standalone Fullscreen Image Preview Lightbox (z-[90], works from both feed cards & detail modal) */}
      <AnimatePresence>
        {previewImageUrl && (
          <motion.div
            key="bulletin-image-lightbox"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setPreviewImageUrl(null)}
            role="dialog"
            aria-modal="true"
            aria-label="Bulletin image preview"
            data-testid="bulletin-image-lightbox"
            className="fixed inset-0 z-[95] bg-black/85 backdrop-blur-xs flex items-center justify-center p-4 overscroll-contain"
          >
            <button
              type="button"
              onClick={() => setPreviewImageUrl(null)}
              aria-label="Close image preview"
              className="absolute top-4 right-4 min-h-[44px] min-w-[44px] h-11 w-11 rounded-full bg-white/15 text-white hover:bg-white/25 inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewImageUrl}
              alt="Bulletin attachment preview"
              referrerPolicy="no-referrer"
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-[85dvh] rounded-xl object-contain shadow-2xl"
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Paid-Only Quota-Gated Bulletin Composer & Plans Modal — loaded on demand when opened */}
      {isComposerOpen && (
        <BulletinComposerModal
          open={isComposerOpen}
          initialMode={composerInitialMode}
          onClose={() => {
            setIsComposerOpen(false);
            if (typeof window !== 'undefined') {
              const url = new URL(window.location.href);
              if (url.searchParams.has('plans') || url.searchParams.has('compose')) {
                url.searchParams.delete('plans');
                url.searchParams.delete('compose');
                window.history.replaceState({}, '', url.toString());
              }
            }
          }}
          onPublished={() => void fetchBulletinsPage(0, false)}
        />
      )}

      {activeBookingListing && (
        <UniversalBookingModal
          isOpen={Boolean(activeBookingListing)}
          onClose={() => setActiveBookingListing(null)}
          listingId={activeBookingListing.id}
          listingTitle={activeBookingListing.title}
          listingVertical={activeBookingListing.listing_vertical}
          initialMode={activeBookingListing.booking_mode}
        />
      )}
    </div>
    </ModulePausedGuard>
  );
}
