'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Archive,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Crown,
  Edit3,
  Eye,
  Home,
  Layers,
  MapPin,
  Megaphone,
  MoreHorizontal,
  PauseCircle,
  PlayCircle,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import { PayPerCheckoutModal } from '@/components/monetization/PayPerCheckoutModal';
import { useScannerEntitlements } from '@/lib/scanner/use-scanner-entitlements';

import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { useShare } from '@/components/ui/ShareSheetModal';
import { CompletenessIndicator } from '@/components/shared/CompletenessIndicator';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { isUuid } from '@/lib/payments/types';
import {
  CANONICAL_LISTING_SYSTEM_ROOTS,
  getCategoryBreadcrumbPath,
  resolveListingRootKey,
} from '@/lib/taxonomy/categories';
import { deriveListingPriceLabel } from '@/lib/utils/share';
import type { Listing } from '@/lib/types';

const QrKitStudioModal = dynamic(() => import('@/components/scanner/QrKitStudioModal'), { ssr: false });

// v40s: Layouts / Colonies manager + splitter stay in their own owner-only chunks.
const PropertyLayoutsManager = dynamic(
  () => import('@/components/workspaces/owner/PropertyLayoutsManager').then((m) => m.PropertyLayoutsManager),
  { ssr: false, loading: () => <div className="dd-shimmer h-32 w-full rounded-2xl" /> }
);
const PropertyLayoutSplitterModal = dynamic(
  () => import('@/components/workspaces/owner/PropertyLayoutSplitterModal').then((m) => m.PropertyLayoutSplitterModal),
  { ssr: false }
);

export interface OwnerListingsPortfolioPanelProps {
  listings: Listing[];
  isLoading?: boolean;
  isStaffMode: boolean;
  hasAutoVerifyPlan?: boolean;
  canEditListing?: (listingId: string) => boolean;
  onCreateNew: () => void;
  onPostProperty?: () => void;
  /** Isolate panel to permanent businesses only or temporary properties only (default 'all' keeps legacy switcher). */
  segment?: 'all' | 'businesses' | 'properties';
  /** Optional status variant for the Post Property CTA when segment is 'properties' or 'all'. */
  postPropertyCase?: 'plan' | 'pass_ready' | 'verifying' | 'pay_per';
  /** v40-N1: short status shown on Post Property (e.g. "1 / 3 Plan", "Pass Ready (1)", "Pay-Per"). */
  postPropertyBadge?: string | null;
  onOpenFeatureSwitchboard?: (listing: Listing) => void;
  onOpenImport?: () => void;
  onEditListing: (listing: Listing) => void;
  onPreviewListing: (listing: Listing) => void;
  onLocateOnMap: (listingId: string) => void;
  onDuplicateListing?: (listing: Listing) => void;
  onArchiveListing: (listing: Listing) => Promise<void> | void;
  onResubmitListing: (listing: Listing) => Promise<void> | void;
  onDeleteListing: (listing: Listing) => Promise<void> | void;
  onRefresh?: () => Promise<void> | void;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

interface PendingCategoryInfo {
  id: string;
  display_name: string;
  review_status: string;
}

const STATUS_FILTERS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All Statuses' },
  { id: 'live', label: 'Approved / Live' },
  { id: 'pending', label: 'Pending Review' },
  { id: 'changes_requested', label: 'Changes Requested' },
  { id: 'draft', label: 'Drafts' },
  { id: 'archived', label: 'Archived' },
];

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function getPaymentModeLabel(mode?: 'upi' | 'manual' | 'both' | string): {
  label: string;
  tone: string;
} {
  if (mode === 'upi') {
    return {
      label: 'UPI Only',
      tone: 'border-indigo-500/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
    };
  }
  if (mode === 'manual') {
    return {
      label: 'Counter / Cash',
      tone: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    };
  }
  return {
    label: 'UPI + Counter',
    tone: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  };
}

function getVerificationBadge(
  listing: Listing,
  hasAutoVerifyPlan: boolean
): { label: string; tone: string; isAutoVerified: boolean } {
  if (listing.lifecycle_status === 'plan_paused') {
    return {
      label: 'Paused (Free Tier Quota)',
      tone: 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300',
      isAutoVerified: false,
    };
  }
  if (listing.lifecycle_status === 'stale_paused') {
    return {
      label: 'Auto-Paused (30d Unconfirmed)',
      tone: 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300',
      isAutoVerified: false,
    };
  }
  const isLive =
    listing.status === 'published' ||
    (listing.status as string) === 'approved';
  const isAutoVerified = Boolean(
    isLive && hasAutoVerifyPlan && listing.is_verified
  );

  if (isAutoVerified) {
    return {
      label: 'Auto-Verified via Plan',
      tone: 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
      isAutoVerified: true,
    };
  }
  if (isLive) {
    return {
      label: 'Approved',
      tone: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      isAutoVerified: false,
    };
  }
  if (listing.status === 'changes_requested') {
    return {
      label: 'Changes Requested',
      tone: 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300',
      isAutoVerified: false,
    };
  }
  if (
    listing.status === 'submitted' ||
    listing.status === 'pending_verification'
  ) {
    return {
      label: 'Pending Review',
      tone: 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300',
      isAutoVerified: false,
    };
  }
  if (listing.status === 'rejected' || listing.status === 'suspended') {
    return {
      label: listing.status === 'rejected' ? 'Rejected' : 'Suspended',
      tone: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      isAutoVerified: false,
    };
  }
  if (
    listing.status === 'archived' ||
    listing.lifecycle_status === 'archived_by_owner'
  ) {
    return {
      label: 'Archived',
      tone: 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]',
      isAutoVerified: false,
    };
  }
  return {
    label: 'Draft',
    tone: 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]',
    isAutoVerified: false,
  };
}

function getPayPerModuleForListing(
  listing: Listing
): 'real_estate_rent' | 'real_estate_sale' {
  const sub = String(listing.subcategory || '').toLowerCase();
  if (sub.includes('rent') || sub.includes('lease') || sub.includes('pg')) {
    return 'real_estate_rent';
  }
  return 'real_estate_sale';
}

function getPropertyAvailabilityStatus(
  listing: Listing
): 'available' | 'under_negotiation' | 'sold' {
  const raw = String(
    listing.realEstateDetails?.availability ||
      (listing.customFields as Record<string, unknown> | undefined)
        ?.availability_status ||
      'available'
  ).toLowerCase();
  if (
    raw === 'sold' ||
    raw === 'rented' ||
    listing.status === 'archived' ||
    listing.lifecycle_status === 'archived_by_owner'
  ) {
    return 'sold';
  }
  if (raw === 'under_negotiation' || raw === 'under_offer' || raw === 'reserved') {
    return 'under_negotiation';
  }
  return 'available';
}

export function OwnerListingsPortfolioPanel({
  listings,
  isLoading = false,
  isStaffMode,
  hasAutoVerifyPlan = false,
  canEditListing,
  onCreateNew,
  onPostProperty,
  segment = 'all',
  postPropertyCase,
  postPropertyBadge = null,
  onOpenFeatureSwitchboard,
  onOpenImport,
  onEditListing,
  onPreviewListing,
  onLocateOnMap,
  onDuplicateListing,
  onArchiveListing,
  onResubmitListing,
  onDeleteListing,
  onRefresh,
  onNotice,
}: OwnerListingsPortfolioPanelProps) {
  const { config } = useAppConfig();
  const { confirm, dialog: confirmDialogNode } = useConfirmDialogState();
  const { openShareToBulletin } = useShare();

  const handlePostListingToBulletin = (listing: Listing, breadcrumb: string) => {
    const coverImg =
      listing.coverImage ||
      (Array.isArray(listing.galleryImages) && listing.galleryImages[0]) ||
      null;
    openShareToBulletin({
      entityType: 'listing',
      entityId: listing.id,
      listingId: listing.id,
      hubId: listing.hub_id || config.activeHub?.id || null,
      localityId: listing.locality_id || null,
      localityName: listing.locality || null,
      title: listing.title,
      subtitle: listing.shortDescription || listing.description || breadcrumb,
      priceLabel: deriveListingPriceLabel(listing),
      categoryLabel: breadcrumb,
      imageUrl: coverImg,
      url: `/listing/${listing.id}`,
    });
  };

  const [internalPortfolioTab, setInternalPortfolioTab] = useState<'businesses' | 'properties'>(
    segment === 'properties' ? 'properties' : 'businesses'
  );
  const portfolioTab: 'businesses' | 'properties' =
    segment === 'all' ? internalPortfolioTab : segment;
  const setPortfolioTab = setInternalPortfolioTab;
  const [propertyView, setPropertyView] = useState<'all' | 'layouts'>('all');
  const [layoutCount, setLayoutCount] = useState<number | null>(null);
  const [splitterOpen, setSplitterOpen] = useState(false);
  const [layoutsRefreshKey, setLayoutsRefreshKey] = useState(0);
  const showLayoutsView = portfolioTab === 'properties' && propertyView === 'layouts' && !isStaffMode;

  // v40s: cheap head-count so the switcher shows "Layouts / Colonies (N)" before the manager loads.
  useEffect(() => {
    if (portfolioTab !== 'properties' || isStaffMode || !isSupabaseConfigured()) return;
    let active = true;
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (!uid) return;
      const { count } = await supabase
        .from('property_layouts')
        .select('id', { count: 'exact', head: true })
        .eq('owner_id', uid)
        .eq('is_active', true);
      if (active && typeof count === 'number') setLayoutCount(count);
    })().catch(() => {
      // optional badge
    });
    return () => {
      active = false;
    };
  }, [portfolioTab, isStaffMode, layoutsRefreshKey]);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [rootFilter, setRootFilter] = useState<string>('all');
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>(
    {}
  );
  const [pendingCategoriesById, setPendingCategoriesById] = useState<
    Record<string, PendingCategoryInfo>
  >({});
  const [renewTarget, setRenewTarget] = useState<Listing | null>(null);
  const [qrPosterTarget, setQrPosterTarget] = useState<Listing | null>(null);
  const qrKitEnt = useScannerEntitlements(qrPosterTarget?.ownerId ?? null, qrPosterTarget?.id ?? null);
  const [busyListingId, setBusyListingId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(0);
  const [openActionMenu, setOpenActionMenu] = useState<{
    listing: Listing;
    breadcrumb: string;
    isProperty: boolean;
    canEdit: boolean;
    canResubmit: boolean;
    top: number;
    left: number;
  } | null>(null);
  const actionMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setNowMs(Date.now());
    }, 0);
    return () => window.clearTimeout(timer);
  }, [listings.length]);

  useEffect(() => {
    if (!openActionMenu) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (actionMenuRef.current && target && actionMenuRef.current.contains(target)) {
        return;
      }
      if (target?.closest('[data-portfolio-more-trigger="true"]')) {
        return;
      }
      setOpenActionMenu(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenActionMenu(null);
      }
    };
    const handleViewportChange = () => {
      setOpenActionMenu(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [openActionMenu]);

  const categoryIdsSignature = useMemo(
    () =>
      Array.from(
        new Set(
          listings
            .map((l) => l.category_id)
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
        )
      )
        .sort()
        .join(','),
    [listings]
  );

  useEffect(() => {
    if (!categoryIdsSignature || !isSupabaseConfigured()) return;
    let active = true;
    const ids = categoryIdsSignature.split(',').filter(Boolean);

    const loadPendingCats = async () => {
      try {
        const { data, error } = await supabase
          .from('categories')
          .select('id, display_name, review_status')
          .in('id', ids)
          .eq('review_status', 'pending_review');
        if (!active || error || !Array.isArray(data)) return;
        const map: Record<string, PendingCategoryInfo> = {};
        for (const row of data as PendingCategoryInfo[]) {
          map[row.id] = row;
        }
        setPendingCategoriesById(map);
      } catch {
        // Non-blocking fallback
      }
    };

    void loadPendingCats();
    return () => {
      active = false;
    };
  }, [categoryIdsSignature]);

  const categoriesFlat = config.categoriesFlat;

  const enrichedListings = useMemo(() => {
    return listings.map((listing) => {
      const rootKey = resolveListingRootKey(
        listing.root_key || listing.listing_vertical,
        listing.category,
        listing.is_civic_record
      );
      const rootMeta = CANONICAL_LISTING_SYSTEM_ROOTS.find(
        (r) => r.root_key === rootKey
      );
      const trail = getCategoryBreadcrumbPath(
        categoriesFlat,
        listing.category_id || listing.subcategory || rootKey,
        'listing'
      );
      const pendingCat = listing.category_id
        ? pendingCategoriesById[listing.category_id]
        : undefined;

      const breadcrumbParts: string[] = [];
      if (trail.length > 0) {
        for (const node of trail) {
          breadcrumbParts.push(node.display_name || node.slug);
        }
      } else {
        breadcrumbParts.push(rootMeta?.label || rootKey.replace(/_/g, ' '));
        if (
          listing.subcategory &&
          listing.subcategory.toLowerCase() !== 'general'
        ) {
          breadcrumbParts.push(listing.subcategory);
        }
      }
      if (
        pendingCat &&
        !breadcrumbParts.some(
          (p) => p.toLowerCase() === pendingCat.display_name.toLowerCase()
        )
      ) {
        breadcrumbParts.push(pendingCat.display_name);
      }

      const paidUntilMs = listing.paid_until
        ? Date.parse(listing.paid_until)
        : NaN;
      const hasPaidUntil = Number.isFinite(paidUntilMs);
      const isPayPerExpired = hasPaidUntil && nowMs > 0 && paidUntilMs <= nowMs;
      const isPayPerExpiringSoon =
        hasPaidUntil &&
        nowMs > 0 &&
        paidUntilMs > nowMs &&
        paidUntilMs - nowMs <= 7 * 86400 * 1000;
      const payPerDaysLeft =
        hasPaidUntil && nowMs > 0 && paidUntilMs > nowMs
          ? Math.max(1, Math.ceil((paidUntilMs - nowMs) / (86400 * 1000)))
          : 0;

      const freshnessIso =
        (listing as unknown as { freshness_expires_at?: string | null })
          .freshness_expires_at || null;
      const freshnessMs = freshnessIso ? Date.parse(freshnessIso) : NaN;
      const hasFreshnessExpiry = Number.isFinite(freshnessMs);
      const isFreshnessExpiringSoon =
        hasFreshnessExpiry &&
        nowMs > 0 &&
        freshnessMs - nowMs <= 5 * 86400 * 1000;

      return {
        listing,
        rootKey,
        isProperty: rootKey === 'real_estate',
        rootLabel: rootMeta?.label || rootKey.replace(/_/g, ' '),
        breadcrumb: breadcrumbParts.join(' → '),
        isSuggestedLeafPending: Boolean(pendingCat),
        hasPaidUntil,
        isPayPerExpired,
        isPayPerExpiringSoon,
        payPerDaysLeft,
        freshnessIso,
        isFreshnessExpiringSoon,
      };
    });
  }, [listings, categoriesFlat, pendingCategoriesById, nowMs]);

  const permanentBusinessesCount = useMemo(
    () => enrichedListings.filter((i) => !i.isProperty).length,
    [enrichedListings]
  );
  const propertiesCount = useMemo(
    () => enrichedListings.filter((i) => i.isProperty).length,
    [enrichedListings]
  );

  const filteredListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedListings.filter((item) => {
      const { listing, rootKey, isProperty, breadcrumb } = item;

      if (portfolioTab === 'properties' && !isProperty) return false;
      if (portfolioTab === 'businesses' && isProperty) return false;

      if (
        portfolioTab === 'businesses' &&
        rootFilter !== 'all' &&
        rootKey !== rootFilter
      ) {
        return false;
      }

      if (statusFilter === 'live') {
        if (
          listing.status !== 'published' &&
          (listing.status as string) !== 'approved'
        ) {
          return false;
        }
      } else if (statusFilter === 'pending') {
        if (
          listing.status !== 'submitted' &&
          listing.status !== 'pending_verification'
        ) {
          return false;
        }
      } else if (statusFilter === 'changes_requested') {
        if (listing.status !== 'changes_requested') return false;
      } else if (statusFilter === 'draft') {
        if (listing.status !== 'draft') return false;
      } else if (statusFilter === 'archived') {
        if (
          listing.status !== 'archived' &&
          listing.lifecycle_status !== 'archived_by_owner'
        ) {
          return false;
        }
      }

      if (q) {
        const hay = `${listing.title} ${listing.locality} ${breadcrumb} ${listing.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enrichedListings, portfolioTab, rootFilter, statusFilter, searchQuery]);

  const availableBusinessRoots = useMemo(() => {
    const present = new Set<string>(
      enrichedListings
        .filter((i) => !i.isProperty)
        .map((i) => String(i.rootKey))
    );
    return CANONICAL_LISTING_SYSTEM_ROOTS.filter(
      (r) => r.root_key !== 'real_estate' && present.has(r.root_key)
    );
  }, [enrichedListings]);

  const toggleCardExpanded = (id: string) => {
    setExpandedCardIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleConfirmArchive = async (listing: Listing) => {
    if (isStaffMode) return;
    const isAlreadyArchived =
      listing.status === 'archived' ||
      listing.lifecycle_status === 'archived_by_owner';
    const accepted = await confirm({
      title: isAlreadyArchived
        ? `Republish "${listing.title}" as Draft?`
        : `Archive / Unpublish "${listing.title}"?`,
      description: isAlreadyArchived
        ? 'Restores this listing to draft status so you can review and publish it again.'
        : 'Hides this listing from public discovery immediately while preserving all reviews, bookings history, and media.',
      caution: isAlreadyArchived
        ? undefined
        : 'Customers will no longer see this listing on Explore or Search until republished.',
      impactSummary: [
        `Listing: ${listing.title}`,
        `Locality: ${listing.locality}`,
      ],
      confirmLabel: isAlreadyArchived ? 'Restore to Draft' : 'Archive Listing',
      variant: 'warning',
    });
    if (!accepted) return;
    setBusyListingId(listing.id);
    try {
      await onArchiveListing(listing);
    } finally {
      setBusyListingId(null);
    }
  };

  const handleConfirmResubmit = async (listing: Listing) => {
    const accepted = await confirm({
      title: `Resubmit "${listing.title}" for Review?`,
      description:
        'Sends your updated listing details back to the moderation queue (or publishes instantly if Auto-Verified via your Plan).',
      impactSummary: [
        `Listing: ${listing.title}`,
        `Current Status: ${listing.status.replace(/_/g, ' ')}`,
      ],
      confirmLabel: 'Submit for Review',
      variant: 'info',
    });
    if (!accepted) return;
    setBusyListingId(listing.id);
    try {
      await onResubmitListing(listing);
    } finally {
      setBusyListingId(null);
    }
  };

  const handleConfirmDelete = async (listing: Listing) => {
    if (isStaffMode) return;
    const accepted = await confirm({
      title: `Permanently Delete "${listing.title}"?`,
      description:
        'This permanently deletes the listing record from Supabase. This action cannot be undone.',
      caution:
        'If you only want to pause operations temporarily, choose Archive / Unpublish instead.',
      impactSummary: [
        `Listing: ${listing.title}`,
        `Locality: ${listing.locality}`,
      ],
      confirmLabel: 'Delete Permanently',
      variant: 'danger',
    });
    if (!accepted) return;
    setBusyListingId(listing.id);
    try {
      await onDeleteListing(listing);
    } finally {
      setBusyListingId(null);
    }
  };

  const handleSwapPrimaryFreeListing = async (listing: Listing) => {
    if (isStaffMode) return;
    const accepted = await confirm({
      title: `Make "${listing.title}" Your Active Free Storefront?`,
      description:
        'On the Free Tier, 1 permanent business storefront stays publicly active. Selecting this storefront will activate it immediately and pause your other storefronts safely.',
      impactSummary: [
        `Target Storefront: ${listing.title}`,
        'All products, reviews, and media on paused storefronts remain 100% preserved.',
      ],
      confirmLabel: 'Make Active Storefront',
      variant: 'info',
    });
    if (!accepted) return;
    setBusyListingId(listing.id);
    try {
      if (isSupabaseConfigured() && isUuid(listing.id)) {
        const { error } = await supabase.rpc('swap_primary_free_listing', {
          p_listing_id: listing.id,
        });
        if (error) throw new Error(error.message);
      }
      onNotice?.({
        type: 'success',
        text: `"${listing.title}" is now your active Free Tier storefront.`,
      });
      await onRefresh?.();
    } catch (err) {
      onNotice?.({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to swap primary free listing.',
      });
    } finally {
      setBusyListingId(null);
    }
  };

  const handlePropertyAvailabilityChange = async (
    listing: Listing,
    nextAvail: 'available' | 'under_negotiation' | 'sold',
    hasPaidUntil: boolean
  ) => {
    if (isStaffMode) return;
    if (nextAvail === 'sold') {
      const accepted = await confirm({
        title: `Mark "${listing.title}" as Sold / Rented?`,
        description: hasPaidUntil
          ? 'This closes the property listing cleanly and removes it from public discovery. Because this property uses a Pay-Per Pass, the pass is tied to this specific property and closes as non-transferable.'
          : 'This marks the property as Sold / Rented, archives it from public search, and immediately frees up your Subscription / Add-On Real Estate slot for another property.',
        impactSummary: [
          `Property: ${listing.title}`,
          hasPaidUntil
            ? 'Slot Type: Single-Property Pay-Per Pass (non-transferable)'
            : 'Slot Type: Plan / Add-On Slot (freed immediately upon closing)',
        ],
        confirmLabel: 'Mark Sold / Rented',
        variant: 'warning',
      });
      if (!accepted) return;
    }

    setBusyListingId(listing.id);
    try {
      if (isSupabaseConfigured() && isUuid(listing.id)) {
        const nowIso = new Date().toISOString();
        const nextRealEstateDetails = {
          ...(listing.realEstateDetails || {}),
          availability: nextAvail === 'sold' ? 'sold' : nextAvail,
        };
        const listingPatch: Record<string, unknown> = {
          real_estate_details: nextRealEstateDetails,
          updated_at: nowIso,
        };
        if (nextAvail === 'sold') {
          listingPatch.status = 'archived';
          listingPatch.lifecycle_status = 'archived_by_owner';
        } else if (
          listing.status === 'archived' ||
          listing.lifecycle_status === 'archived_by_owner'
        ) {
          listingPatch.status = 'published';
          listingPatch.lifecycle_status = 'active';
        }

        const { error: listErr } = await supabase
          .from('listings')
          .update(listingPatch)
          .eq('id', listing.id);
        if (listErr) throw new Error(listErr.message);

        // The profile CHECK constraint uses its own vocabulary (under_offer / sold_rented).
        const { error: profileErr } = await supabase
          .from('listing_real_estate_profiles')
          .update({
            availability_status:
              nextAvail === 'sold'
                ? 'sold_rented'
                : nextAvail === 'under_negotiation'
                  ? 'under_offer'
                  : 'available',
            updated_at: nowIso,
          })
          .eq('listing_id', listing.id);
        if (profileErr) throw new Error(profileErr.message);
      }

      onNotice?.({
        type: 'success',
        text:
          nextAvail === 'sold'
            ? `"${listing.title}" marked Sold / Rented and closed.`
            : `"${listing.title}" availability updated to ${nextAvail.replace(/_/g, ' ')}.`,
      });
      await onRefresh?.();
    } catch (err) {
      onNotice?.({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to update property availability status.',
      });
    } finally {
      setBusyListingId(null);
    }
  };

  const handleConfirmPropertyFreshness = async (
    listing: Listing,
    relistIfStale: boolean
  ) => {
    setBusyListingId(listing.id);
    try {
      if (isSupabaseConfigured() && isUuid(listing.id)) {
        const nowIso = new Date().toISOString();
        const nextFreshnessIso = new Date(
          Date.now() + 30 * 86400 * 1000
        ).toISOString();
        const patch: Record<string, unknown> = {
          last_freshness_confirmed_at: nowIso,
          freshness_expires_at: nextFreshnessIso,
          updated_at: nowIso,
        };
        if (relistIfStale || listing.lifecycle_status === 'stale_paused') {
          patch.lifecycle_status = 'active';
        }
        const { error } = await supabase
          .from('listings')
          .update(patch)
          .eq('id', listing.id);
        if (error) throw new Error(error.message);
      }
      onNotice?.({
        type: 'success',
        text: relistIfStale
          ? `"${listing.title}" confirmed available and relisted for +30 days.`
          : `"${listing.title}" freshness extended for +30 days.`,
      });
      await onRefresh?.();
    } catch (err) {
      onNotice?.({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to extend property 30-day freshness.',
      });
    } finally {
      setBusyListingId(null);
    }
  };

  const handleToggleListingPause = async (listing: Listing) => {
    const nextClosed = !Boolean(listing.is_temporarily_closed);
    setBusyListingId(listing.id);
    try {
      if (isSupabaseConfigured() && isUuid(listing.id)) {
        const { error } = await supabase
          .from('listings')
          .update({
            is_temporarily_closed: nextClosed,
            temporary_closed_reason: nextClosed ? 'Temporarily paused by owner' : null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', listing.id);
        if (error) throw new Error(error.message);
      }
      onNotice?.({
        type: 'success',
        text: nextClosed
          ? `"${listing.title}" is now temporarily paused.`
          : `"${listing.title}" is now open and accepting customers.`,
      });
      await onRefresh?.();
    } catch (err) {
      onNotice?.({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to update temporary pause status.',
      });
    } finally {
      setBusyListingId(null);
    }
  };

  const handleOpenRowActionMenu = (
    event: React.MouseEvent<HTMLButtonElement>,
    payload: {
      listing: Listing;
      breadcrumb: string;
      isProperty: boolean;
      canEdit: boolean;
      canResubmit: boolean;
    }
  ) => {
    if (openActionMenu?.listing.id === payload.listing.id) {
      setOpenActionMenu(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 220;
    const estimatedHeight = 310;
    const left = Math.max(
      12,
      Math.min(window.innerWidth - menuWidth - 12, rect.right - menuWidth)
    );
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow < estimatedHeight
        ? Math.max(12, rect.top - estimatedHeight - 6)
        : rect.bottom + 6;

    setOpenActionMenu({
      ...payload,
      top,
      left,
    });
  };

  return (
    <section
      data-testid="owner-listings-portfolio-panel"
      className="space-y-4 w-full min-w-0 max-w-full overflow-x-clip"
    >
      {/* Header & Controls */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3.5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-[var(--ps-text)]">
              {segment === 'businesses'
                ? isStaffMode
                  ? `Assigned Business Listings (${permanentBusinessesCount})`
                  : `My Businesses (${permanentBusinessesCount})`
                : segment === 'properties'
                  ? `My Properties (${propertiesCount})`
                  : isStaffMode
                    ? `Assigned Business Listings (${listings.length})`
                    : `My Businesses & Properties (${listings.length})`}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              {segment === 'businesses'
                ? isStaffMode
                  ? 'Edit permitted operational details, hours, pricing, and media for your delegated listings. Deletion and billing remain owner-only.'
                  : 'Permanent storefronts, shops, cafés, print hubs, turfs, halls, hotels, and services with hybrid feature switchboards.'
                : segment === 'properties'
                  ? 'Plots, homes, flats, and colony layouts with Pay-Per or Agent slot quotas, 30-day freshness, and 1-tap availability controls.'
                  : isStaffMode
                    ? 'Edit permitted operational details, hours, pricing, and media for your delegated listings. Deletion and billing remain owner-only.'
                    : 'Permanent businesses and temporary Real Estate properties are separated cleanly with dedicated quotas, hybrid feature switchboards, and 1-tap property availability controls.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onRefresh && (
              <button
                type="button"
                onClick={() => void onRefresh()}
                aria-label="Refresh listings"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            )}
            {!isStaffMode && segment !== 'properties' && onOpenImport && (
              <button
                type="button"
                onClick={onOpenImport}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Import XLSX/CSV</span>
              </button>
            )}
            {!isStaffMode && segment !== 'properties' && (
              <button
                type="button"
                onClick={onCreateNew}
                data-testid="portfolio-create-listing-btn"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs transition-opacity hover:opacity-95 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{segment === 'businesses' ? 'Add Business' : 'Add Business / Place'}</span>
              </button>
            )}
            {!isStaffMode && segment !== 'businesses' && (
              <button
                type="button"
                onClick={() => {
                  if (onPostProperty) {
                    onPostProperty();
                  } else {
                    onCreateNew();
                  }
                }}
                data-testid="portfolio-post-property-btn"
                data-post-property-case={postPropertyCase}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition-colors cursor-pointer ${
                  postPropertyCase === 'pass_ready'
                    ? 'border-emerald-500/50 bg-emerald-500/12 text-emerald-800 hover:bg-emerald-500/20 dark:text-emerald-200'
                    : postPropertyCase === 'verifying'
                      ? 'border-amber-500/50 bg-amber-500/12 text-amber-800 hover:bg-amber-500/20 dark:text-amber-200'
                      : postPropertyCase === 'pay_per'
                        ? 'border-violet-500/50 bg-violet-500/12 text-violet-800 hover:bg-violet-500/20 dark:text-violet-200'
                        : segment === 'properties'
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-95'
                          : 'border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/20'
                }`}
              >
                {postPropertyCase === 'verifying' ? (
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                ) : postPropertyCase === 'pass_ready' || postPropertyCase === 'pay_per' ? (
                  <Ticket className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{postPropertyCase === 'verifying' ? 'Payment Verifying' : 'Post Property'}</span>
                {postPropertyBadge ? (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                      postPropertyCase === 'pass_ready'
                        ? 'bg-emerald-600 text-white'
                        : postPropertyCase === 'pay_per'
                          ? 'bg-violet-600 text-white'
                          : segment === 'properties' && !postPropertyCase
                            ? 'bg-black/15 text-[var(--ps-accent-fg)]'
                            : 'bg-[var(--ps-surface)] text-[var(--ps-text)]'
                    }`}
                  >
                    {postPropertyBadge}
                  </span>
                ) : null}
              </button>
            )}
          </div>
        </div>

        {/* Sub-Tabs: My Businesses vs Properties (only shown when unsegmented) */}
        {segment === 'all' && (
          <div
            role="tablist"
            aria-label="Portfolio Segment"
            className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={portfolioTab === 'businesses'}
              data-testid="portfolio-tab-businesses"
              onClick={() => setPortfolioTab('businesses')}
              className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                portfolioTab === 'businesses'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <Building2 className="h-4 w-4 shrink-0" />
              <span>My Businesses ({permanentBusinessesCount})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={portfolioTab === 'properties'}
              data-testid="portfolio-tab-properties"
              onClick={() => setPortfolioTab('properties')}
              className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                portfolioTab === 'properties'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <Home className="h-4 w-4 shrink-0" />
              <span>Properties ({propertiesCount})</span>
            </button>
          </div>
        )}

        {/* v40s: All Properties | Layouts / Colonies switcher + Split Plot Layout CTA */}
        {portfolioTab === 'properties' && !isStaffMode && (
          <div className="flex flex-wrap items-center gap-2" data-testid="property-view-switcher">
            <div role="tablist" aria-label="Property view" className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
              <button
                type="button"
                role="tab"
                aria-selected={propertyView === 'all'}
                onClick={() => setPropertyView('all')}
                data-testid="property-view-all"
                className={`min-h-[44px] rounded-lg px-3 text-xs font-bold transition-colors ${
                  propertyView === 'all' ? 'bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-xs' : 'text-[var(--ps-text-muted)]'
                }`}
              >
                All Properties
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={propertyView === 'layouts'}
                onClick={() => setPropertyView('layouts')}
                data-testid="property-view-layouts"
                className={`min-h-[44px] rounded-lg px-3 text-xs font-bold transition-colors ${
                  propertyView === 'layouts' ? 'bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-xs' : 'text-[var(--ps-text-muted)]'
                }`}
              >
                Layouts / Colonies{layoutCount !== null ? ` (${layoutCount})` : ''}
              </button>
            </div>
            <button
              type="button"
              onClick={() => setSplitterOpen(true)}
              data-testid="open-layout-splitter"
              className="ml-auto inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-500/50 bg-emerald-500/10 px-3.5 text-xs font-bold text-emerald-700 dark:text-emerald-300"
            >
              <Plus className="h-4 w-4" /> Split Plot Layout
            </button>
          </div>
        )}

        {/* Search Input */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              portfolioTab === 'properties'
                ? 'Search properties by title, locality, sale/rent category, or status...'
                : 'Search businesses by title, locality, L1 → L2 → L3 category, or status...'
            }
            className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-10 pr-4 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
          />
        </div>

        {/* Horizontal Scrollable Status Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {STATUS_FILTERS.map((st) => {
            const active = statusFilter === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`inline-flex shrink-0 min-h-[44px] items-center rounded-xl border px-3 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)]'
                }`}
              >
                {st.label}
              </button>
            );
          })}
        </div>

        {/* Horizontal Scrollable L1 Root Filter Pills (My Businesses Only) */}
        {portfolioTab === 'businesses' && availableBusinessRoots.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar border-t border-[var(--ps-border)] pt-2.5">
            <button
              type="button"
              onClick={() => setRootFilter('all')}
              className={`inline-flex shrink-0 min-h-[38px] items-center rounded-lg border px-2.5 text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                rootFilter === 'all'
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              All Business Verticals ({permanentBusinessesCount})
            </button>
            {availableBusinessRoots.map((root) => {
              const active = rootFilter === root.root_key;
              return (
                <button
                  key={root.root_key}
                  type="button"
                  onClick={() => setRootFilter(root.root_key)}
                  className={`inline-flex shrink-0 min-h-[38px] items-center rounded-lg border px-2.5 text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                    active
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {root.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Loading Skeletons (.dd-shimmer) */}
      {showLayoutsView ? (
        <PropertyLayoutsManager
          refreshKey={layoutsRefreshKey}
          onCountChange={setLayoutCount}
          onCreateLayout={() => setSplitterOpen(true)}
          onChanged={() => void onRefresh?.()}
        />
      ) : isLoading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading listings">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-48 rounded-md dd-shimmer" />
                  <div className="h-3 w-72 max-w-full rounded-md dd-shimmer" />
                </div>
                <div className="h-8 w-24 rounded-lg dd-shimmer" />
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="h-6 w-28 rounded-lg dd-shimmer" />
                <div className="h-6 w-24 rounded-lg dd-shimmer" />
                <div className="h-6 w-32 rounded-lg dd-shimmer" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredListings.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center">
          <p className="text-sm font-bold text-[var(--ps-text)]">
            {portfolioTab === 'properties'
              ? 'No properties posted yet'
              : 'No matching business listings found'}
          </p>
          <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
            {portfolioTab === 'properties'
              ? 'Post plots, houses, rentals, or commercial spaces with our 3-step Property Wizard (paid via Plan/Add-On slot or Pay-Per Pass).'
              : listings.length === 0
                ? isStaffMode
                  ? 'You have no active delegated business listings yet.'
                  : 'Create your first permanent business storefront to appear on Churachandpur Local Discovery & Maps.'
                : 'Try adjusting your status filter, vertical pill, or search keyword.'}
          </p>
          {!isStaffMode && (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {portfolioTab === 'properties' ? (
                <button
                  type="button"
                  onClick={() => (onPostProperty ? onPostProperty() : onCreateNew())}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                >
                  <Home className="h-4 w-4" />
                  <span>Post Property</span>
                  {postPropertyBadge ? (
                    <span className="rounded-md bg-black/15 px-1.5 py-0.5 text-[10px] font-bold">
                      {postPropertyBadge}
                    </span>
                  ) : null}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onCreateNew}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs transition-opacity hover:opacity-95 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>{segment === 'businesses' ? 'Add Business' : 'Add Business / Place'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* DESKTOP (lg+): Clean Proportionally Balanced Multi-Column Table */}
          <div className="hidden lg:block w-full max-w-full overflow-x-auto rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-xs">
            <table className="w-full min-w-[740px] table-fixed text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/60 text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  <th className="w-[32%] px-3.5 py-2.5">
                    {portfolioTab === 'properties'
                      ? 'Property & Deal Type'
                      : 'Business & Taxonomy'}
                  </th>
                  <th className="w-[21%] px-3.5 py-2.5">
                    {portfolioTab === 'properties'
                      ? 'Slot & Availability'
                      : 'Status & Rails'}
                  </th>
                  <th className="w-[25%] max-w-[220px] px-3.5 py-2.5">
                    {portfolioTab === 'properties'
                      ? 'Freshness & Completeness'
                      : 'Completeness'}
                  </th>
                  <th className="w-[22%] px-3.5 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ps-border)] text-xs">
                {filteredListings.map((entry) => {
                  const {
                    listing,
                    isProperty,
                    breadcrumb,
                    isSuggestedLeafPending,
                    hasPaidUntil,
                    isPayPerExpired,
                    isPayPerExpiringSoon,
                    payPerDaysLeft,
                    isFreshnessExpiringSoon,
                  } = entry;
                  const verBadge = getVerificationBadge(
                    listing,
                    hasAutoVerifyPlan
                  );
                  const payBadge = getPaymentModeLabel(listing.payment_mode);
                  const isBusy = busyListingId === listing.id;
                  const canEdit = canEditListing
                    ? canEditListing(listing.id)
                    : true;
                  const canResubmit =
                    listing.status === 'draft' ||
                    listing.status === 'changes_requested' ||
                    listing.status === 'rejected';
                  const propAvail = isProperty
                    ? getPropertyAvailabilityStatus(listing)
                    : 'available';

                  return (
                    <tr
                      key={listing.id}
                      data-testid={`portfolio-row-${listing.id}`}
                      className="hover:bg-[var(--ps-surface-alt)]/50 transition-colors"
                    >
                      <td className="px-3.5 py-3 align-top min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            title={listing.title}
                            className="font-bold text-sm text-[var(--ps-text)] truncate"
                          >
                            {listing.title}
                          </span>
                          {!isProperty && listing.is_primary_free_listing && (
                            <span className="inline-flex shrink-0 items-center rounded-md border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                              Free Slot
                            </span>
                          )}
                        </div>
                        <div
                          title={listing.locality}
                          className="mt-0.5 text-[11px] text-[var(--ps-text-muted)] truncate"
                        >
                          {listing.locality}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 min-w-0">
                          <span
                            title={breadcrumb}
                            className="inline-flex max-w-full items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ps-text-muted)] truncate"
                          >
                            <span className="truncate">{breadcrumb}</span>
                          </span>
                          {listing.is_temporarily_closed && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                              Paused
                            </span>
                          )}
                          {isSuggestedLeafPending && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                              <Clock className="h-3 w-3 shrink-0" />
                              Pending Review
                            </span>
                          )}
                        </div>
                        {listing.changeRequestNote && (
                          <p className="mt-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 line-clamp-2">
                            Note: {listing.changeRequestNote}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <div className="flex flex-col items-start gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-bold ${verBadge.tone}`}
                          >
                            {verBadge.isAutoVerified ? (
                              <Sparkles className="h-3 w-3" />
                            ) : (
                              <ShieldCheck className="h-3 w-3" />
                            )}
                            <span>{verBadge.label}</span>
                          </span>

                          {isProperty ? (
                            <>
                              {/* Property Payment Source Badge */}
                              <span
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-bold ${
                                  hasPaidUntil
                                    ? isPayPerExpired
                                      ? 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                      : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                    : listing.status === 'draft'
                                      ? 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                      : 'border-indigo-500/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                                }`}
                              >
                                <Ticket className="h-3 w-3" />
                                <span>
                                  {hasPaidUntil
                                    ? isPayPerExpired
                                      ? 'Pay-Per Expired'
                                      : `Pay-Per · ${payPerDaysLeft}d left`
                                    : listing.status === 'draft'
                                      ? 'Draft (Unpaid)'
                                      : 'Plan Slot'}
                                </span>
                              </span>

                              {/* 1-Tap Instant Availability Status Buttons */}
                              {!isStaffMode && (
                                <div className="mt-1 inline-flex flex-wrap items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
                                  {(
                                    [
                                      { id: 'available', label: 'Available' },
                                      {
                                        id: 'under_negotiation',
                                        label: 'Under Negotiation',
                                      },
                                      { id: 'sold', label: 'Mark Sold / Rented' },
                                    ] as const
                                  ).map((opt) => {
                                    const isActive = propAvail === opt.id;
                                    return (
                                      <button
                                        key={opt.id}
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          void handlePropertyAvailabilityChange(
                                            listing,
                                            opt.id,
                                            hasPaidUntil
                                          )
                                        }
                                        className={`inline-flex min-h-[34px] items-center rounded-lg px-2 text-[10.5px] font-bold transition-colors cursor-pointer ${
                                          isActive
                                            ? opt.id === 'sold'
                                              ? 'bg-rose-600 text-white'
                                              : opt.id === 'under_negotiation'
                                                ? 'bg-amber-500 text-white'
                                                : 'bg-emerald-600 text-white'
                                            : 'text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)]'
                                        }`}
                                      >
                                        {opt.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-semibold ${payBadge.tone}`}
                            >
                              {listing.payment_mode === 'manual' ? (
                                <Wallet className="h-3 w-3" />
                              ) : (
                                <CreditCard className="h-3 w-3" />
                              )}
                              <span>{payBadge.label}</span>
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top space-y-2">
                        <CompletenessIndicator listing={listing} compact />

                        {!isProperty &&
                          !isStaffMode &&
                          listing.lifecycle_status === 'plan_paused' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              data-testid={`set-active-free-business-btn-${listing.id}`}
                              onClick={() =>
                                void handleSwapPrimaryFreeListing(listing)
                              }
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 px-2.5 text-[11px] font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/20 cursor-pointer"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              <span>Set as Active Free Business</span>
                            </button>
                          )}

                        {isProperty &&
                          !isStaffMode &&
                          listing.lifecycle_status === 'plan_paused' && (
                            <div
                              data-testid={`paused-property-recovery-${listing.id}`}
                              className="flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2"
                            >
                              <Link
                                href="/pricing"
                                data-testid={`renew-plan-property-btn-${listing.id}`}
                                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 text-[10.5px] font-bold text-[var(--ps-accent-fg)] hover:opacity-95"
                              >
                                <Crown className="h-3 w-3" />
                                <span>Renew Plan</span>
                              </Link>
                              <button
                                type="button"
                                disabled={isBusy}
                                data-testid={`pay-per-property-btn-${listing.id}`}
                                onClick={() => setRenewTarget(listing)}
                                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-accent)]/40 bg-[var(--ps-surface)] px-2.5 text-[10.5px] font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/12 cursor-pointer"
                              >
                                <Ticket className="h-3 w-3" />
                                <span>Keep Live via Pay-Per</span>
                              </button>
                            </div>
                          )}

                        {isProperty && !isStaffMode && (
                          <div className="space-y-1.5">
                            {listing.lifecycle_status === 'stale_paused' ? (
                              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/12 p-2">
                                <span className="text-[10.5px] font-bold text-amber-800 dark:text-amber-200">
                                  Auto-Paused (30d Unconfirmed)
                                </span>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleConfirmPropertyFreshness(
                                      listing,
                                      true
                                    )
                                  }
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 text-[10.5px] font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  <span>Confirm &amp; Relist</span>
                                </button>
                              </div>
                            ) : isFreshnessExpiringSoon ? (
                              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/12 p-2">
                                <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                                <span className="text-[10.5px] font-semibold text-amber-800 dark:text-amber-200">
                                  30d freshness expiring soon
                                </span>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleConfirmPropertyFreshness(
                                      listing,
                                      false
                                    )
                                  }
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-amber-600 px-2.5 text-[10.5px] font-bold text-white cursor-pointer"
                                >
                                  <span>Confirm Still Available (+30d)</span>
                                </button>
                              </div>
                            ) : (
                              propAvail !== 'sold' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleConfirmPropertyFreshness(
                                      listing,
                                      false
                                    )
                                  }
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[10.5px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                                >
                                  <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                                  <span>Confirm Still Available (+30d)</span>
                                </button>
                              )
                            )}
                          </div>
                        )}

                        {hasPaidUntil && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-bold ${
                                isPayPerExpired
                                  ? 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                  : isPayPerExpiringSoon
                                    ? 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              <Ticket className="h-3 w-3" />
                              <span>
                                {isPayPerExpired
                                  ? 'Expired — Hidden Publicly'
                                  : `Active until ${formatShortDate(listing.paid_until)}`}
                              </span>
                            </span>
                            {!isStaffMode &&
                              (isPayPerExpired || isPayPerExpiringSoon) && (
                                <button
                                  type="button"
                                  onClick={() => setRenewTarget(listing)}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 text-[10.5px] font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                                >
                                  <Ticket className="h-3 w-3" />
                                  <span>Renew Pay-Per</span>
                                </button>
                              )}
                          </div>
                        )}
                      </td>

                      <td className="px-3.5 py-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Link
                            href={
                              isProperty
                                ? `/workspace/owner/properties/${listing.id}`
                                : `/workspace/owner/listings/${listing.id}`
                            }
                            data-testid={`portfolio-open-workspace-${listing.id}`}
                            className="inline-flex h-8 whitespace-nowrap items-center gap-1 rounded-lg bg-[var(--btn-primary-bg)] px-2.5 text-xs font-extrabold text-[var(--btn-primary-fg)] hover:opacity-95"
                          >
                            <span>Workspace →</span>
                          </Link>
                          {canEdit && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => onEditListing(listing)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                            >
                              <Edit3 className="h-3.5 w-3.5 shrink-0" />
                              <span>Edit</span>
                            </button>
                          )}
                          {!isProperty &&
                          !isStaffMode &&
                          onOpenFeatureSwitchboard ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              data-testid={`portfolio-features-btn-${listing.id}`}
                              onClick={() => onOpenFeatureSwitchboard(listing)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 px-2.5 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/20 cursor-pointer"
                            >
                              <Layers className="h-3.5 w-3.5 shrink-0" />
                              <span>Features</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => onPreviewListing(listing)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                            >
                              <Eye className="h-3.5 w-3.5 shrink-0" />
                              <span>View</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            data-portfolio-more-trigger="true"
                            data-testid={`owner-more-actions-btn-${listing.id}`}
                            aria-haspopup="menu"
                            aria-expanded={openActionMenu?.listing.id === listing.id}
                            aria-label={`More actions for ${listing.title}`}
                            title="More actions"
                            onClick={(event) =>
                              handleOpenRowActionMenu(event, {
                                listing,
                                breadcrumb,
                                isProperty,
                                canEdit,
                                canResubmit,
                              })
                            }
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                              openActionMenu?.listing.id === listing.id
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)]'
                            }`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* MOBILE & TABLET (< lg): Stacked Collapsible Cards */}
          <div className="lg:hidden space-y-2.5">
            {filteredListings.map((entry) => {
              const {
                listing,
                isProperty,
                breadcrumb,
                isSuggestedLeafPending,
                hasPaidUntil,
                isPayPerExpired,
                isPayPerExpiringSoon,
                payPerDaysLeft,
                isFreshnessExpiringSoon,
              } = entry;
              const verBadge = getVerificationBadge(listing, hasAutoVerifyPlan);
              const payBadge = getPaymentModeLabel(listing.payment_mode);
              const isExpanded = Boolean(expandedCardIds[listing.id]);
              const isBusy = busyListingId === listing.id;
              const canEdit = canEditListing
                ? canEditListing(listing.id)
                : true;
              const canResubmit =
                listing.status === 'draft' ||
                listing.status === 'changes_requested' ||
                listing.status === 'rejected';
              const propAvail = isProperty
                ? getPropertyAvailabilityStatus(listing)
                : 'available';

              return (
                <article
                  key={listing.id}
                  data-testid={`portfolio-card-${listing.id}`}
                  className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden shadow-xs"
                >
                  <button
                    type="button"
                    onClick={() => toggleCardExpanded(listing.id)}
                    aria-expanded={isExpanded}
                    className="flex w-full min-h-[60px] items-start justify-between gap-3 p-3.5 text-left cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold text-[var(--ps-text)] truncate max-w-full">
                          {listing.title}
                        </span>
                        {!isProperty && listing.is_primary_free_listing && (
                          <span className="inline-flex items-center rounded-md border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                            Primary Free Slot
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                        {listing.locality} · {breadcrumb}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-bold ${verBadge.tone}`}
                        >
                          {verBadge.isAutoVerified ? (
                            <Sparkles className="h-3 w-3" />
                          ) : (
                            <CheckCircle2 className="h-3 w-3" />
                          )}
                          <span>{verBadge.label}</span>
                        </span>
                        {isProperty ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                              hasPaidUntil
                                ? isPayPerExpired
                                  ? 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                : listing.status === 'draft'
                                  ? 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                  : 'border-indigo-500/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                            }`}
                          >
                            {hasPaidUntil
                              ? isPayPerExpired
                                ? 'Pay-Per Expired'
                                : `Pay-Per · ${payPerDaysLeft}d left`
                              : listing.status === 'draft'
                                ? 'Draft (Unpaid)'
                                : 'Plan Slot'}
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold ${payBadge.tone}`}
                          >
                            {payBadge.label}
                          </span>
                        )}
                        {isSuggestedLeafPending && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                            Pending Superadmin Review
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]">
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </span>
                  </button>

                  {!isStaffMode && listing.lifecycle_status === 'plan_paused' && (
                    <div className="border-t border-[var(--ps-border)] bg-amber-500/8 px-3.5 py-2.5 flex flex-wrap items-center gap-2">
                      {!isProperty ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid={`mobile-set-active-free-business-btn-${listing.id}`}
                          onClick={() =>
                            void handleSwapPrimaryFreeListing(listing)
                          }
                          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 px-3 text-xs font-bold text-[var(--ps-accent)] cursor-pointer"
                        >
                          <Sparkles className="h-4 w-4" />
                          <span>Set as Active Free Business</span>
                        </button>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full">
                          <Link
                            href="/pricing"
                            data-testid={`mobile-renew-plan-property-btn-${listing.id}`}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)]"
                          >
                            <Crown className="h-4 w-4" />
                            <span>Renew Plan</span>
                          </Link>
                          <button
                            type="button"
                            disabled={isBusy}
                            data-testid={`mobile-pay-per-property-btn-${listing.id}`}
                            onClick={() => setRenewTarget(listing)}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-accent)] cursor-pointer"
                          >
                            <Ticket className="h-4 w-4" />
                            <span>Keep Live via Pay-Per</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {isExpanded && (
                    <div className="border-t border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-3.5 space-y-3">
                      <CompletenessIndicator listing={listing} />

                      {listing.changeRequestNote && (
                        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-200">
                          <strong>Moderator Note:</strong>{' '}
                          {listing.changeRequestNote}
                        </div>
                      )}

                      {/* Property 1-Tap Availability & 30-Day Freshness Controls */}
                      {isProperty && !isStaffMode && (
                        <div className="space-y-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                          <div className="text-[11px] font-bold text-[var(--ps-text-muted)] uppercase tracking-wider">
                            Instant Availability Status
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                { id: 'available', label: 'Available' },
                                {
                                  id: 'under_negotiation',
                                  label: 'Negotiating',
                                },
                                { id: 'sold', label: 'Sold / Rented' },
                              ] as const
                            ).map((opt) => {
                              const isActive = propAvail === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handlePropertyAvailabilityChange(
                                      listing,
                                      opt.id,
                                      hasPaidUntil
                                    )
                                  }
                                  className={`inline-flex min-h-[44px] items-center justify-center rounded-xl border px-2 text-xs font-bold transition-colors cursor-pointer ${
                                    isActive
                                      ? opt.id === 'sold'
                                        ? 'border-rose-600 bg-rose-600 text-white'
                                        : opt.id === 'under_negotiation'
                                          ? 'border-amber-500 bg-amber-500 text-white'
                                          : 'border-emerald-600 bg-emerald-600 text-white'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>

                          {listing.lifecycle_status === 'stale_paused' ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/12 p-2.5">
                              <span className="text-xs font-bold text-amber-800 dark:text-amber-200">
                                Auto-Paused (30d Unconfirmed)
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleConfirmPropertyFreshness(
                                    listing,
                                    true
                                  )
                                }
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>Confirm &amp; Relist</span>
                              </button>
                            </div>
                          ) : (
                            propAvail !== 'sold' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleConfirmPropertyFreshness(
                                    listing,
                                    false
                                  )
                                }
                                className={`inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold cursor-pointer ${
                                  isFreshnessExpiringSoon
                                    ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                                }`}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                                <span>Confirm Still Available (+30d)</span>
                              </button>
                            )
                          )}
                        </div>
                      )}

                      {hasPaidUntil && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
                          <span
                            className={`text-xs font-bold ${
                              isPayPerExpired
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {isPayPerExpired
                              ? 'Expired — Hidden Publicly'
                              : `Pay-Per Active until ${formatShortDate(listing.paid_until)}`}
                          </span>
                          {!isStaffMode &&
                            (isPayPerExpired || isPayPerExpiringSoon) && (
                              <button
                                type="button"
                                onClick={() => setRenewTarget(listing)}
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                              >
                                <Ticket className="h-3.5 w-3.5" />
                                <span>Renew Pay-Per</span>
                              </button>
                            )}
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <Link
                          href={
                            isProperty
                              ? `/workspace/owner/properties/${listing.id}`
                              : `/workspace/owner/listings/${listing.id}`
                          }
                          data-testid={`portfolio-open-workspace-mobile-${listing.id}`}
                          className="col-span-2 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3 text-xs font-extrabold text-[var(--btn-primary-fg)] hover:opacity-95"
                        >
                          <span>Open Workspace →</span>
                        </Link>
                        {!isProperty &&
                          !isStaffMode &&
                          onOpenFeatureSwitchboard && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => onOpenFeatureSwitchboard(listing)}
                              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 px-3 text-xs font-bold text-[var(--ps-accent)] cursor-pointer"
                            >
                              <Layers className="h-3.5 w-3.5" />
                              <span>Features</span>
                            </button>
                          )}
                        {canEdit && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onEditListing(listing)}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>
                              {isProperty ? 'Edit Property' : 'Edit Business'}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            handlePostListingToBulletin(listing, breadcrumb)
                          }
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-3 text-xs font-bold text-[var(--ps-accent)] cursor-pointer"
                        >
                          <Megaphone className="h-3.5 w-3.5" />
                          <span>Post to Bulletin</span>
                        </button>
                        {(listing.status === 'published' ||
                          (listing.status as string) === 'approved') && (
                            <button
                              type="button"
                              onClick={() => setQrPosterTarget(listing)}
                              data-testid={`owner-counter-qr-mobile-btn-${listing.id}`}
                              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-700 dark:text-emerald-300 cursor-pointer"
                            >
                              <QrCode className="h-3.5 w-3.5" />
                              <span>QR Kit Studio</span>
                            </button>
                          )}
                        <button
                          type="button"
                          onClick={() => onPreviewListing(listing)}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>Preview</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onLocateOnMap(listing.id)}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
                        >
                          <MapPin className="h-3.5 w-3.5" />
                          <span>Map Pin</span>
                        </button>
                        {canResubmit && canEdit && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleConfirmResubmit(listing)}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-sky-500/35 bg-sky-500/10 px-3 text-xs font-semibold text-sky-700 dark:text-sky-300 cursor-pointer"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>Resubmit</span>
                          </button>
                        )}
                        {!isStaffMode && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleConfirmArchive(listing)}
                              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 text-xs font-semibold text-amber-700 dark:text-amber-300 cursor-pointer"
                            >
                              <Archive className="h-3.5 w-3.5" />
                              <span>Archive</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleConfirmDelete(listing)}
                              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-semibold text-rose-600 dark:text-rose-300 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Delete</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}

      {!isStaffMode && splitterOpen && (
        <PropertyLayoutSplitterModal
          isOpen={splitterOpen}
          onClose={() => setSplitterOpen(false)}
          onCreated={() => {
            setPropertyView('layouts');
            setLayoutsRefreshKey((k) => k + 1);
            void onRefresh?.();
          }}
        />
      )}

      {/* 1-Tap Pay-Per Renewal Modal (Owners Only) */}
      {!isStaffMode && renewTarget && (
        <PayPerCheckoutModal
          open={Boolean(renewTarget)}
          onClose={() => setRenewTarget(null)}
          moduleKey={getPayPerModuleForListing(renewTarget)}
          targetTable="listings"
          targetId={renewTarget.id}
          targetTitle={renewTarget.title}
          onSuccess={(payload) => {
            onNotice?.({
              type: 'success',
              text: `Submitted ₹${payload.amountInr} Pay-Per renewal (${payload.durationDays} days) for "${renewTarget.title}". Pending Superadmin verification.`,
            });
            setRenewTarget(null);
            void onRefresh?.();
          }}
        />
      )}

      {/* Portaled Row Overflow Menu (Never clipped by overflow-x-auto) */}
      {openActionMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={actionMenuRef}
            role="menu"
            aria-label={`More actions for ${openActionMenu.listing.title}`}
            data-testid={`owner-more-actions-menu-${openActionMenu.listing.id}`}
            style={{
              position: 'fixed',
              top: openActionMenu.top,
              left: openActionMenu.left,
              width: 220,
            }}
            className="z-[1100] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1.5 shadow-2xl text-[var(--ps-text)]"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const { listing, breadcrumb } = openActionMenu;
                setOpenActionMenu(null);
                handlePostListingToBulletin(listing, breadcrumb);
              }}
              className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <Megaphone className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
              <span>Share to Bulletin</span>
            </button>

            {(openActionMenu.listing.status === 'published' ||
              (openActionMenu.listing.status as string) === 'approved') && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`owner-counter-qr-btn-${openActionMenu.listing.id}`}
                  onClick={() => {
                    const target = openActionMenu.listing;
                    setOpenActionMenu(null);
                    setQrPosterTarget(target);
                  }}
                  className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 cursor-pointer"
                >
                  <QrCode className="h-3.5 w-3.5 shrink-0" />
                  <span>QR Kit Studio</span>
                </button>
              )}

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = openActionMenu.listing;
                setOpenActionMenu(null);
                onPreviewListing(target);
              }}
              className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <Eye className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
              <span>View Public Page</span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid={`owner-locate-on-map-${openActionMenu.listing.id}`}
              onClick={() => {
                const targetId = openActionMenu.listing.id;
                setOpenActionMenu(null);
                onLocateOnMap(targetId);
              }}
              className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
              <span>Locate on Map</span>
            </button>

            {openActionMenu.canResubmit && openActionMenu.canEdit && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = openActionMenu.listing;
                  setOpenActionMenu(null);
                  void handleConfirmResubmit(target);
                }}
                className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5 shrink-0" />
                <span>Resubmit for Review</span>
              </button>
            )}

            {!isStaffMode && onDuplicateListing && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = openActionMenu.listing;
                  setOpenActionMenu(null);
                  onDuplicateListing(target);
                }}
                className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
                <span>Duplicate as Draft</span>
              </button>
            )}

            {!isStaffMode && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = openActionMenu.listing;
                    setOpenActionMenu(null);
                    void handleToggleListingPause(target);
                  }}
                  className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  {openActionMenu.listing.is_temporarily_closed ? (
                    <>
                      <PlayCircle className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>Reopen Listing</span>
                    </>
                  ) : (
                    <>
                      <PauseCircle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                      <span>Pause Temporarily</span>
                    </>
                  )}
                </button>

                <div className="my-1 border-t border-[var(--ps-border)]" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = openActionMenu.listing;
                    setOpenActionMenu(null);
                    void handleConfirmArchive(target);
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 cursor-pointer"
                >
                  <Archive className="h-3.5 w-3.5 shrink-0" />
                  <span>Archive Listing</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid={`owner-delete-listing-${openActionMenu.listing.id}`}
                  onClick={() => {
                    const target = openActionMenu.listing;
                    setOpenActionMenu(null);
                    void handleConfirmDelete(target);
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-rose-600 dark:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Delete Permanently</span>
                </button>
              </>
            )}
          </div>,
          document.body
        )}

      {qrPosterTarget && (
        <QrKitStudioModal
          open
          listing={{
            id: qrPosterTarget.id,
            title: qrPosterTarget.title,
            vertical: String(qrPosterTarget.listing_vertical || qrPosterTarget.root_key || ''),
          }}
          brandedUnlocked={qrKitEnt.counterQrPosters}
          entitlementLoading={qrKitEnt.isLoading}
          onUpgrade={() => window.location.assign('/pricing')}
          onClose={() => setQrPosterTarget(null)}
        />
      )}

      {confirmDialogNode}
    </section>
  );
}

export default OwnerListingsPortfolioPanel;
