'use client';

import FoundingPartnerBadge from '@/components/shared/FoundingPartnerBadge';
import { getDisplayRoleLabel } from '@/lib/roles';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  AlertTriangle,
  Archive,
  ArrowUp,
  ArrowUpRight,
  BarChart3,
  Building2,
  Calendar,
  Clock,
  Car,
  Compass,
  Copy,
  Crown,
  Edit3,
  Eye,
  History,
  Home,
  Inbox,
  Layers,
  Lock,
  MapPin,
  Megaphone,
  MessageSquare,
  Package,
  Plus,
  Printer,
  Receipt,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Ticket,
  Trash2,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { DeskScannerButton } from '@/components/scanner/DeskScannerButton';
import { useAppStore, useAuth } from '@/lib/store';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { ConsoleLivePreviewModal } from '@/components/workspaces/shared/ConsoleLivePreviewModal';
import { isUuid } from '@/lib/payments/types';
import {
  isSupabaseConfigured,
  subscribeWithRealtimeAuth,
  supabase,
} from '@/lib/supabase/client';
import {
  createListing,
  deleteListing,
  fetchListings,
  mapRowToListing,
  updateListing,
  type SupabaseListingRow,
} from '@/lib/supabase/listings';
import {
  CatalogueProduct,
  EnquiryRecord,
  Listing,
  ListingCategory,
  ListingStatus,
  PanoramaScene,
  PropertyType,
  StaffPermission,
} from '@/lib/types';
import type { ListingVertical } from '@/lib/verticals/types';
import {
  CATEGORY_LABELS,
  PROPERTY_TYPE_LABELS,
  applyEditorCategoryChange,
  applyEditorPropertyTypeChange,
  calculateListingCompleteness,
  formatAreaValue,
  shouldShowPlotAndBoundary,
  validatePanoramaScene,
} from '@/lib/rules';
import {
  generateEquirectangularPanoramaDataUri,
  generateProductImageDataUri,
} from '@/lib/media-generator';
import { DataTable, DataColumn } from '@/components/shared/DataTable';
import { AnalyticsWidget } from '@/components/shared/AnalyticsWidget';
import { CompletenessIndicator } from '@/components/shared/CompletenessIndicator';
import { ActivityFeed } from '@/components/shared/ActivityFeed';
import { MediatorDeskRedirectCard } from '@/components/workspaces/shared/MediatorDeskRedirectCard';
import { FormModal } from '@/components/ui/FormModal';
import { OwnerCapabilityLockCard } from '@/components/workspaces/shared/OwnerCapabilityLockCard';
import { OwnerEnquiriesAndReviewsPanel } from '@/components/workspaces/shared/OwnerEnquiriesAndReviewsPanel';
import { OwnerListingsPortfolioPanel } from '@/components/workspaces/shared/OwnerListingsPortfolioPanel';
import { OwnerOverviewAndPlanPanel } from '@/components/workspaces/shared/OwnerOverviewAndPlanPanel';
import {
  WorkspaceNavShell,
  type WorkspaceNavGroup,
} from '@/components/workspaces/shared/WorkspaceNavShell';
import { BusinessAvailabilitySwitch } from '@/components/workspaces/shared/BusinessAvailabilitySwitch';
import { useEntitlements } from '@/lib/subscriptions/entitlements';
import { useEffectiveEntitlements } from '@/lib/subscriptions/useEffectiveEntitlements';
import {
  leaveStaffAssignment,
  normalizePermissionsJson,
  STAFF_INVITES_CHANGED_EVENT,
} from '@/lib/supabase/delegations';
import { useLiveNavBadges } from '@/lib/hooks/useLiveNavBadges';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import {
  fetchPropertySlotSummary,
  PROPERTY_PASS_DEAL_LABELS,
  type PropertyPass,
  type PropertySlotSummary,
} from '@/lib/monetization/property-slots';

const OwnerSubTabSkeleton = () => (
  <div className="space-y-3 py-2">
    <div className="dd-shimmer h-24 w-full rounded-2xl border border-[var(--ps-border)]" />
    <div className="dd-shimmer h-64 w-full rounded-2xl border border-[var(--ps-border)]" />
  </div>
);

const StaffDelegationManager = dynamic(
  () =>
    import('./StaffDelegationManager').then((m) => m.StaffDelegationManager),
  { ssr: false, loading: OwnerSubTabSkeleton }
);
const ListingEditorModal = dynamic(
  () =>
    import('@/components/workspaces/shared/ListingEditorModal').then(
      (m) => m.ListingEditorModal
    ),
  { ssr: false }
);
const PropertyEditorModal = dynamic(
  () =>
    import('@/components/workspaces/owner/PropertyEditorModal').then(
      (m) => m.PropertyEditorModal
    ),
  { ssr: false }
);
const PayPerCheckoutModal = dynamic(
  () =>
    import('@/components/monetization/PayPerCheckoutModal').then(
      (m) => m.PayPerCheckoutModal
    ),
  { ssr: false }
);
const ListingFeatureSwitchboardModal = dynamic(
  () =>
    import('@/components/workspaces/owner/ListingFeatureSwitchboardModal').then(
      (m) => m.ListingFeatureSwitchboardModal
    ),
  { ssr: false }
);
const OwnerBulletinsPanel = dynamic(
  () =>
    import('@/components/workspaces/OwnerBulletinsPanel').then(
      (m) => m.OwnerBulletinsPanel
    ),
  { ssr: false, loading: OwnerSubTabSkeleton }
);
const VehicleFleetCalendarManager = dynamic(
  () =>
    import('@/components/workspaces/VehicleFleetCalendarManager').then(
      (m) => m.VehicleFleetCalendarManager
    ),
  { ssr: false, loading: OwnerSubTabSkeleton }
);
const OwnerBookingManager = dynamic(
  () =>
    import('@/components/workspaces/bookings/OwnerBookingManager').then(
      (m) => m.OwnerBookingManager
    ),
  { ssr: false, loading: OwnerSubTabSkeleton }
);
const OwnerCommerceManager = dynamic(
  () =>
    import('@/components/workspaces/commerce/OwnerCommerceManager').then(
      (m) => m.OwnerCommerceManager
    ),
  { ssr: false, loading: OwnerSubTabSkeleton }
);
const OwnerPrintManager = dynamic(
  () =>
    import('@/components/workspaces/print/OwnerPrintManager').then(
      (m) => m.OwnerPrintManager
    ),
  { ssr: false, loading: OwnerSubTabSkeleton }
);
const OwnerRealEstateManager = dynamic(
  () =>
    import('@/components/workspaces/real-estate/OwnerRealEstateManager').then(
      (m) => m.OwnerRealEstateManager
    ),
  { ssr: false, loading: OwnerSubTabSkeleton }
);
const OwnerPosLauncherPanel = dynamic(
  () =>
    import('@/components/workspaces/pos/OwnerPosLauncherPanel').then(
      (m) => m.OwnerPosLauncherPanel
    ),
  { ssr: false, loading: OwnerSubTabSkeleton }
);

function canUserPerformDestructiveListingAction(
  listing: Pick<Listing, 'ownerId'> | null | undefined,
  authenticatedUserId?: string | null,
  role?: string | null
): boolean {
  if (!listing) return false;
  const normalizedRole = String(role || '')
    .trim()
    .toLowerCase();
  if (normalizedRole === 'staff') return false;
  if (normalizedRole === 'super_admin') return true;
  const cleanUserId = String(authenticatedUserId || '').trim();
  const cleanOwnerId = String(listing.ownerId || '').trim();
  if (!cleanUserId || !cleanOwnerId) return false;
  return cleanUserId === cleanOwnerId;
}

interface OwnerStaffWorkspaceProps {
  onOpenListingOnMap: (listingId: string) => void;
  initialDraftListing?: Listing | null;
  onClearInitialDraftListing?: () => void;
  initialTab?: OwnerTab;
  initialPlanSlug?: string | null;
  initialBillingCycle?: string | null;
  forcedRole?: 'owner' | 'staff';
  initialListingId?: string | null;
}

interface StaffAssignmentEntry {
  id: string;
  listingId: string;
  parentOwnerId: string | null;
  listingTitle: string;
  listingVertical: string;
  parentLifecycleStatus: string;
  status: string;
  verticalScopes: string[];
  /** v21a (P0-18): live `staff_delegations.permissions` (normalized can_* keys) */
  permissions: Record<string, boolean>;
}

export type OwnerTab =
  | 'overview'
  | 'listings'
  | 'pos_counter'
  | 'shop_kitchen'
  | 'real_estate'
  | 'bookings_stays'
  | 'print_digital'
  | 'marketplace'
  | 'bulletins'
  | 'plans_trials'
  | 'vehicles'
  | 'catalogues'
  | 'enquiries'
  | 'reviews'
  | 'analytics'
  | 'staff'
  | 'pick_n_drop';

const ALL_STAFF_PERMISSIONS: { id: StaffPermission; label: string }[] = [
  { id: 'edit_details', label: 'Edit Listing Details' },
  { id: 'manage_media', label: 'Manage Photos & 360° Media' },
  { id: 'manage_catalogue', label: 'Manage Product Catalogue' },
  { id: 'reply_enquiries', label: 'Reply to Enquiries' },
  { id: 'reply_reviews', label: 'Reply to Reviews' },
  { id: 'view_analytics', label: 'View Performance Analytics' },
];

export default function OwnerStaffWorkspace({
  onOpenListingOnMap,
  initialDraftListing,
  onClearInitialDraftListing,
  initialTab,
  initialPlanSlug = null,
  initialBillingCycle = null,
  forcedRole,
  initialListingId,
}: OwnerStaffWorkspaceProps) {
  const isMounted = useHydrated();
  const { confirm: confirmDialogAction, dialog: confirmDialogNode } =
    useConfirmDialogState();
  const {
    currentUser,
    listings,
    areaUnit,
    enquiries,
    reviews,
    notifications,
    markNotificationRead,
    saveListing,
    duplicateListing,
    changeListingStatus,
    restoreListingVersion,
    saveCatalogueProduct,
    deleteCatalogueProduct,
    replyToEnquiry,
    replyToReview,
    reportReview,
    staffDelegations,
    saveStaffDelegation,
    revokeStaffDelegation,
    dynamicFields,
  } = useAppStore();
  const {
    user: authUser,
    role: syncedAuthRole,
    fullName: syncedFullName,
  } = useAuth();
  const [supabaseOwnerListings, setSupabaseOwnerListings] = useState<Listing[]>(
    []
  );
  const [ownerFleetVehiclesForStaff, setOwnerFleetVehiclesForStaff] = useState<
    Array<{ id: string; title: string }>
  >([]);

  useEffect(() => {
    if (!authUser?.id || !isSupabaseConfigured) {
      setOwnerFleetVehiclesForStaff([]);
      return;
    }
    let active = true;
    void supabase
      .from('vehicle_listings')
      .select('id, title')
      .eq('owner_id', authUser.id)
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (!active || !Array.isArray(data)) return;
        setOwnerFleetVehiclesForStaff(
          (data as Array<{ id: string; title: string | null }>).map((v) => ({
            id: String(v.id),
            title: String(v.title || 'Fleet Vehicle'),
          }))
        );
      });
    return () => {
      active = false;
    };
  }, [authUser?.id]);

  const effectiveRole =
    forcedRole ||
    (authUser
      ? syncedAuthRole
      : currentUser.adminRole || currentUser.roleType || 'owner');
  const isStaffMode =
    forcedRole === 'staff' ||
    String(effectiveRole).toLowerCase() === 'staff' ||
    (!forcedRole && currentUser.roleType === 'staff');

  const [staffAssignments, setStaffAssignments] = useState<
    StaffAssignmentEntry[]
  >([]);
  const [selectedStaffListingId, setSelectedStaffListingId] = useState<string>(
    initialListingId || ''
  );

  // v21a (P0-18): delegated staff permissions come from the live, active
  // `staff_delegations.permissions` row for that listing (the same JSON the DB RLS helper
  // `staff_has_listing_grant` enforces) — never from the prototype Zustand store.
  const hasStaffPermission = useCallback(
    (listingId: string, permission: string): boolean => {
      const assignment = staffAssignments.find(
        (a) => a.listingId === listingId && a.status === 'active'
      );
      if (!assignment) return false;
      if (
        assignment.parentLifecycleStatus !== 'active' &&
        assignment.parentLifecycleStatus !== 'draining'
      ) {
        return false;
      }
      const key = permission.startsWith('can_') ? permission : `can_${permission}`;
      return Boolean(assignment.permissions[key]);
    },
    [staffAssignments]
  );
  const greetingName =
    syncedFullName ||
    (authUser?.user_metadata?.full_name as string | undefined) ||
    currentUser.name ||
    'Listing Operator';
  const effectiveOwnerId =
    authUser?.id ||
    (currentUser.roleType === 'owner' ? currentUser.id : 'owner-1');

  const [isLoadingRemoteListings, setIsLoadingRemoteListings] = useState(true);
  const currentAuthUserId = authUser?.id || null;

  const loadRemoteListingsNow = useCallback(async () => {
    setIsLoadingRemoteListings(true);
    if (isStaffMode && isSupabaseConfigured() && currentAuthUserId) {
      try {
        const { data: delRows } = await supabase
          .from('staff_delegations')
          .select('listing_id, assigned_listing_ids, status')
          .eq('staff_id', currentAuthUserId);

        const delegatedIds = new Set<string>();
        for (const row of (delRows || []) as Array<{
          listing_id?: string | null;
          assigned_listing_ids?: unknown;
          status?: string | null;
        }>) {
          if (
            row.status &&
            row.status !== 'active' &&
            row.status !== 'paused_plan_expired'
          ) {
            continue;
          }
          if (row.listing_id) delegatedIds.add(String(row.listing_id));
          if (Array.isArray(row.assigned_listing_ids)) {
            row.assigned_listing_ids.forEach((id) => {
              if (typeof id === 'string' && id) delegatedIds.add(id);
            });
          }
        }

        if (delegatedIds.size > 0) {
          const { data: lRows } = await supabase
            .from('listings')
            .select('*')
            .in('id', Array.from(delegatedIds));

          if (Array.isArray(lRows)) {
            const mapped = (lRows as SupabaseListingRow[]).map((r) =>
              mapRowToListing(r)
            );
            setSupabaseOwnerListings(mapped);
            setIsLoadingRemoteListings(false);
            return;
          }
        }
      } catch {
        // Fall through to local store delegations
      }
    }

    try {
      const remoteListings = await fetchListings(effectiveOwnerId);
      setSupabaseOwnerListings(remoteListings);
    } catch {
      // Fallback to local state when Supabase table or network is unavailable
    } finally {
      setIsLoadingRemoteListings(false);
    }
  }, [effectiveOwnerId, isStaffMode, currentAuthUserId]);

  // Phase 3-C & 71-E1: Fetch authenticated owner listings or delegated staff listings from Supabase
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadRemoteListingsNow();
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loadRemoteListingsNow]);

  // Filter listings accessible to current Owner or delegated Staff (merged with Supabase listings)
  const accessibleListings = useMemo(() => {
    const baseListings = (() => {
      if (currentUser.roleType === 'admin') return listings;
      if (currentUser.roleType === 'owner') {
        return listings.filter(
          (l) => l.ownerId === currentUser.id || l.ownerId === effectiveOwnerId
        );
      }
      if (currentUser.roleType === 'staff') {
        const activeDelegations = staffDelegations.filter(
          (d) => d.staffUserId === currentUser.id && d.status === 'active'
        );
        const allowedIds = new Set(
          activeDelegations.flatMap((d) => d.assignedListingIds)
        );
        return listings.filter(
          (l) =>
            allowedIds.has(l.id) || l.assignedStaffIds?.includes(currentUser.id)
        );
      }
      return [];
    })();

    if (supabaseOwnerListings.length === 0) return baseListings;
    const remoteById = new Map(supabaseOwnerListings.map((l) => [l.id, l]));
    const localOnly = baseListings.filter((l) => !remoteById.has(l.id));
    return [...supabaseOwnerListings, ...localOnly];
  }, [
    listings,
    currentUser,
    staffDelegations,
    effectiveOwnerId,
    supabaseOwnerListings,
  ]);

  const [activeTab, setActiveTab] = useState<OwnerTab>(initialTab || 'overview');
  useEffect(() => {
    if (!initialTab) return;
    queueMicrotask(() => {
      setActiveTab(initialTab);
    });
  }, [initialTab]);
  const setStatusBanner = useToastNotice();

  // Listing Editor Drawer / Modal State
  const [editingListing, setEditingListing] = useState<Listing | null>(null);
  const [isCreatingModalOpen, setIsCreatingModalOpen] = useState(false);
  const [createModalDefaultVertical, setCreateModalDefaultVertical] = useState<'general' | 'real_estate'>('general');
  const [editingPropertyListing, setEditingPropertyListing] =
    useState<Listing | null>(null);
  const [isPropertyModalOpen, setIsPropertyModalOpen] = useState(false);
  // v40-N1 Slot-First Pay-Per property unlock
  const [propertySlotSummary, setPropertySlotSummary] =
    useState<PropertySlotSummary | null>(null);
  const [activePayPerPass, setActivePayPerPass] = useState<PropertyPass | null>(null);
  const [isSlotUnlockCheckoutOpen, setIsSlotUnlockCheckoutOpen] = useState(false);
  const [isPassStatusSheetOpen, setIsPassStatusSheetOpen] = useState(false);
  const [switchboardListing, setSwitchboardListing] = useState<Listing | null>(
    null
  );
  const [staffTabListingId, setStaffTabListingId] = useState<string>(
    initialListingId || ''
  );
  useEffect(() => {
    if (!initialListingId) return;
    queueMicrotask(() => {
      setStaffTabListingId(initialListingId);
    });
  }, [initialListingId]);
  const [editorSection, setEditorSection] = useState<
    'basics' | 'category' | 'media' | 'versions'
  >('basics');
  const [editorError, setEditorError] = useState<string | null>(null);
  // In-Console Live Preview Modal state (preserves console state and works for draft/unsaved items)
  const [previewListing, setPreviewListing] = useState<Listing | null>(null);

  // Consume initialDraftListing when launched from Explore Map "Create Listing Here"
  useEffect(() => {
    if (!initialDraftListing) return;
    queueMicrotask(() => {
      setActiveTab('listings');
      setEditorError(null);
      setEditorSection('basics');
      setEditingListing(initialDraftListing);
      setStatusBanner({
        type: 'info',
        text: `Launched existing Listing Editor from map geometry (${String(
          initialDraftListing.customFields?.sourceGeometryType || 'shape'
        ).toUpperCase()} — "${
          initialDraftListing.customFields?.sourceGeometryLabel ||
          initialDraftListing.title
        }"). Ready to review and save as Draft.`,
      });
      if (onClearInitialDraftListing) {
        onClearInitialDraftListing();
      }
    });
  }, [initialDraftListing, onClearInitialDraftListing, setStatusBanner]);

  // Custom Panorama Scene Input State
  const [newPanoramaName, setNewPanoramaName] = useState('Panorama 1 — Living Room');

  // Catalogue Tab State
  const businessListings = useMemo(
    () => accessibleListings.filter((l) => l.category === 'business'),
    [accessibleListings]
  );
  const [selectedCatalogueBizId, setSelectedCatalogueBizId] = useState<string>(
    () => businessListings[0]?.id || ''
  );
  const [catalogueSearch, setCatalogueSearch] = useState('');
  const [editingProduct, setEditingProduct] = useState<CatalogueProduct | null>(
    null
  );
  const [editingProductDirty, setEditingProductDirty] = useState(false);
  const [editingProductSubmitted, setEditingProductSubmitted] = useState(false);
  const [editingProductTouched, setEditingProductTouched] = useState<
    Record<string, boolean>
  >({});

  // Enquiries Tab State & Phase 35 Real-Time Enquiries WebSocket Subscription
  const [supabaseOwnerEnquiries, setSupabaseOwnerEnquiries] = useState<
    EnquiryRecord[]
  >([]);

  const accessibleListingIds = useMemo(
    () => new Set(accessibleListings.map((l) => l.id)),
    [accessibleListings]
  );

  const accessibleListingMap = useMemo(() => {
    const map = new Map<string, Listing>();
    for (const item of accessibleListings) {
      map.set(item.id, item);
    }
    return map;
  }, [accessibleListings]);

  const mapDatabaseEnquiryRow = useCallback(
    (row: Record<string, unknown>): EnquiryRecord => {
      const listingId = String(row.listing_id || '');
      const matchedListing = accessibleListingMap.get(listingId);
      const createdAt =
        typeof row.created_at === 'string' && row.created_at
          ? row.created_at
          : new Date().toISOString();
      const rawStatus = String(row.status || 'open').toLowerCase();
      const normalizedStatus: EnquiryRecord['status'] =
        rawStatus === 'resolved'
          ? 'resolved'
          : rawStatus === 'in_progress'
            ? 'in_progress'
            : 'open';
      const senderName = String(row.sender_name || 'Visitor');
      const senderPhone = String(row.sender_phone || '');
      const senderEmailRaw = String(row.sender_email || '');

      return {
        id: String(row.id || `enq-${Date.now()}`),
        listingId,
        listingTitle: matchedListing?.title || 'Owned Listing',
        ownerId: matchedListing?.ownerId || effectiveOwnerId,
        senderName,
        senderPhone: senderPhone || senderEmailRaw,
        senderEmail: senderEmailRaw,
        message: String(row.message || ''),
        source: 'Detail Page',
        createdAt,
        status: normalizedStatus,
        activityLog: [
          {
            id: `act-${String(row.id || Date.now())}`,
            timestamp: createdAt,
            actor: senderName,
            action: 'Submitted live enquiry via Supabase.',
          },
        ],
      };
    },
    [accessibleListingMap, effectiveOwnerId]
  );

  // Fetch initial live enquiries & subscribe to real-time INSERT events on `public.enquiries`
  useEffect(() => {
    if (!isSupabaseConfigured() || accessibleListingIds.size === 0) return;

    let active = true;
    const ownedIds = Array.from(accessibleListingIds);

    supabase
      .from('enquiries')
      .select('id, listing_id, sender_name, sender_phone, sender_email, message, status, created_at')
      .in('listing_id', ownedIds)
      .order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (!active || error || !Array.isArray(data)) return;
        const mapped = data.map((row) =>
          mapDatabaseEnquiryRow(row as Record<string, unknown>)
        );
        setSupabaseOwnerEnquiries(mapped);
      });

    let channel: ReturnType<typeof supabase.channel> | null = null;

    try {
      const channelName = `owner-enquiries-realtime-${effectiveOwnerId}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 7)}`;

      if (typeof supabase.getChannels === 'function') {
        supabase.getChannels().forEach((ch) => {
          if (ch.topic.includes(channelName)) {
            void supabase.removeChannel(ch);
          }
        });
      }

      channel = supabase
        .channel(channelName)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'enquiries',
          },
          (payload) => {
            const newRow = payload.new as Record<string, unknown> | undefined;
            if (!newRow || !newRow.id) return;
            const incomingListingId = String(newRow.listing_id || '');
            if (!accessibleListingIds.has(incomingListingId)) return;

            const mappedEnquiry = mapDatabaseEnquiryRow(newRow);
            setSupabaseOwnerEnquiries((prev) =>
              prev.some((item) => item.id === mappedEnquiry.id)
                ? prev
                : [mappedEnquiry, ...prev]
            );
            setStatusBanner({
              type: 'info',
              text: `New live enquiry received from ${mappedEnquiry.senderName} on "${mappedEnquiry.listingTitle}".`,
            });
          }
        );
      subscribeWithRealtimeAuth(channel, () => active);
    } catch {
      channel = null;
    }

    return () => {
      active = false;
      if (channel) {
        try {
          void supabase.removeChannel(channel);
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [accessibleListingIds, effectiveOwnerId, mapDatabaseEnquiryRow, setStatusBanner]);

  const ownerEnquiries = useMemo(() => {
    const localFiltered = enquiries.filter((e) =>
      accessibleListingIds.has(e.listingId)
    );
    if (supabaseOwnerEnquiries.length === 0) return localFiltered;
    const seen = new Set<string>();
    const combined: EnquiryRecord[] = [];
    for (const item of [...supabaseOwnerEnquiries, ...localFiltered]) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        combined.push(item);
      }
    }
    return combined;
  }, [enquiries, accessibleListingIds, supabaseOwnerEnquiries]);

  const handleReplyAndUpdateEnquiry = useCallback(
    (
      enquiryId: string,
      replyText: string,
      nextStatus: EnquiryRecord['status']
    ) => {
      replyToEnquiry(enquiryId, replyText, nextStatus);
      const now = new Date().toISOString();
      setSupabaseOwnerEnquiries((prev) =>
        prev.map((item) =>
          item.id === enquiryId
            ? {
                ...item,
                ownerReply: replyText,
                repliedAt: now,
                status: nextStatus,
                activityLog: [
                  ...item.activityLog,
                  {
                    id: `act-${Date.now()}`,
                    timestamp: now,
                    actor: greetingName,
                    action: `Updated reply and marked status as ${nextStatus}.`,
                  },
                ],
              }
            : item
        )
      );
      if (isSupabaseConfigured() && isUuid(enquiryId)) {
        void supabase
          .rpc('reply_to_enquiry', {
            p_enquiry_id: enquiryId,
            p_reply_text: replyText,
            p_next_status: nextStatus,
          })
          .then(() => {
            emitBadgesRefresh('owner_enquiry_reply');
          });
      } else {
        emitBadgesRefresh('owner_enquiry_reply');
      }
    },
    [replyToEnquiry, greetingName]
  );

  const [selectedEnquiryId, setSelectedEnquiryId] = useState<string | null>(
    null
  );
  const [enquiryReplyDraft, setEnquiryReplyDraft] = useState('');
  const [enquiryStatusFilter, setEnquiryStatusFilter] = useState<string>('all');

  // Reviews Tab State
  const ownerReviews = useMemo(
    () => reviews.filter((r) => accessibleListingIds.has(r.listingId)),
    [reviews, accessibleListingIds]
  );
  const [reviewReplyDrafts, setReviewReplyDrafts] = useState<
    Record<string, string>
  >({});

  // Analytics Tab State
  const [analyticsRange, setAnalyticsRange] = useState<'7d' | '30d' | '90d'>(
    '30d'
  );

  // Staff Delegation Form State
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffEmail, setNewStaffEmail] = useState('');
  const [selectedDelegationListings, setSelectedDelegationListings] = useState<
    string[]
  >([]);
  const [selectedPermissions, setSelectedPermissions] = useState<
    StaffPermission[]
  >(['edit_details', 'manage_catalogue', 'reply_enquiries']);

  // Summary KPIs
  const kpis = useMemo(() => {
    const total = accessibleListings.length;
    const draft = accessibleListings.filter((l) => l.status === 'draft').length;
    const submitted = accessibleListings.filter(
      (l) => l.status === 'submitted' || l.status === 'pending_verification'
    ).length;
    const published = accessibleListings.filter(
      (l) => l.status === 'published'
    ).length;
    const changesRequested = accessibleListings.filter(
      (l) => l.status === 'changes_requested'
    ).length;
    const archivedOrSuspended = accessibleListings.filter(
      (l) =>
        l.status === 'archived' ||
        l.status === 'suspended' ||
        l.status === 'rejected' ||
        l.status === 'expired'
    ).length;

    const views = accessibleListings.reduce((s, l) => s + l.viewsCount, 0);
    const mapImpressions = accessibleListings.reduce(
      (s, l) => s + l.mapImpressionsCount,
      0
    );
    const detailVisits = accessibleListings.reduce(
      (s, l) => s + l.detailVisitsCount,
      0
    );
    const follows = accessibleListings.reduce((s, l) => s + l.followsCount, 0);
    const openEnquiries = ownerEnquiries.filter(
      (e) => e.status !== 'resolved'
    ).length;

    const needsAttention = accessibleListings.filter(
      (l) =>
        l.status === 'changes_requested' ||
        calculateListingCompleteness(l).score < 80
    );

    return {
      total,
      draft,
      submitted,
      published,
      changesRequested,
      archivedOrSuspended,
      views,
      mapImpressions,
      detailVisits,
      follows,
      openEnquiries,
      needsAttention,
    };
  }, [accessibleListings, ownerEnquiries]);

  // v40-N1: Post Property routing — A: plan slot · B: pass ready · C: payment verifying · D: pay-per unlock
  const planPropertySlotsRemaining: number | null | undefined = propertySlotSummary
    ? propertySlotSummary.isUnlimited
      ? null
      : propertySlotSummary.planRemaining
    : undefined;
  const availablePayPerPasses = propertySlotSummary?.availablePasses ?? [];
  const pendingPayPerPasses = propertySlotSummary?.pendingPasses ?? [];
  const postPropertyCase: 'plan' | 'pass_ready' | 'verifying' | 'pay_per' =
    !propertySlotSummary ||
    planPropertySlotsRemaining === null ||
    (typeof planPropertySlotsRemaining === 'number' && planPropertySlotsRemaining > 0)
      ? 'plan'
      : availablePayPerPasses.length > 0
        ? 'pass_ready'
        : pendingPayPerPasses.length > 0
          ? 'verifying'
          : 'pay_per';

  const postPropertyBadgeLabel: string | null =
    postPropertyCase === 'plan'
      ? propertySlotSummary && !propertySlotSummary.isUnlimited
        ? `${propertySlotSummary.planUsed} / ${propertySlotSummary.planMax ?? 0} Plan`
        : null
      : postPropertyCase === 'pass_ready'
        ? `Pass Ready (${availablePayPerPasses.length})`
        : postPropertyCase === 'verifying'
          ? 'Payment Verifying'
          : 'Pay-Per';

  const handlePostProperty = () => {
    setEditorError(null);
    setEditingPropertyListing(null);
    if (postPropertyCase === 'plan') {
      setActivePayPerPass(null);
      setIsPropertyModalOpen(true);
      return;
    }
    if (postPropertyCase === 'pass_ready') {
      setActivePayPerPass(availablePayPerPasses[0] ?? null);
      setIsPropertyModalOpen(true);
      return;
    }
    if (postPropertyCase === 'verifying') {
      setIsPassStatusSheetOpen(true);
      return;
    }
    setIsSlotUnlockCheckoutOpen(true);
  };

  // Create New Listing Template (id remains empty until first Supabase insert)
  const handleStartNewListing = (category: ListingCategory = 'business') => {
    setEditorError(null);
    if (category === 'real_estate') {
      handlePostProperty();
      return;
    }
    if ((isAtStorefrontCap || isCapReservedByDraft) && !isStaffMode) {
      setIsStorefrontCapModalOpen(true);
      return;
    }
    setEditingListing(null);
    setCreateModalDefaultVertical('general');
    setIsCreatingModalOpen(true);
  };

  const handleOpenEditListing = useCallback(
    (listing: Listing) => {
      if (isStaffMode && !hasStaffPermission(listing.id, 'edit_details')) {
        setStatusBanner({
          type: 'error',
          text: 'Delegated Staff Restriction: You do not have "Edit Listing Details" permission for this listing.',
        });
        return;
      }
      setEditorError(null);
      setEditorSection('basics');
      const cloned = JSON.parse(JSON.stringify(listing)) as Listing;
      const isProperty =
        cloned.category === 'real_estate' ||
        cloned.listing_vertical === 'real_estate' ||
        cloned.root_key === 'real_estate';
      if (isProperty) {
        setEditingPropertyListing(cloned);
        setIsPropertyModalOpen(true);
      } else {
        setEditingListing(cloned);
      }
    },
    [isStaffMode, hasStaffPermission, setStatusBanner]
  );

  // Switch category inside editor
  const handleEditorCategoryChange = (nextCategory: ListingCategory) => {
    if (!editingListing) return;
    setEditingListing(applyEditorCategoryChange(editingListing, nextCategory));
  };

  // Handle Property Type change with conditional plot/boundary rule
  const handlePropertyTypeChange = (
    nextType: PropertyType,
    commercialHasPlot?: boolean
  ) => {
    if (!editingListing || !editingListing.realEstateDetails) return;
    setEditingListing(
      applyEditorPropertyTypeChange(
        editingListing,
        nextType,
        commercialHasPlot
      )
    );
  };

  // Add valid 2:1 synthetic equirectangular 360° panorama
  const handleAddValidPanorama = () => {
    if (!editingListing || !editingListing.realEstateDetails) return;
    const existing = editingListing.realEstateDetails.panoramas || [];
    const index = existing.length + 1;
    const name = newPanoramaName.trim() || `Panorama ${index}`;
    const newScene: PanoramaScene = {
      id: `pano-${Date.now()}`,
      name,
      imageUrl: generateEquirectangularPanoramaDataUri(
        editingListing.title || 'Sample Property',
        name,
        editingListing.locality,
        index
      ),
      width: 2048,
      height: 1024,
      isEquirectangular: true,
      isSyntheticDemo: true,
      isPrimary: existing.length === 0,
      order: index,
      initialYaw: 0,
      initialPitch: 0,
    };

    const check = validatePanoramaScene(newScene);
    if (!check.valid) {
      setEditorError(check.reason || 'Invalid panorama scene.');
      return;
    }

    setEditorError(null);
    setEditingListing({
      ...editingListing,
      realEstateDetails: {
        ...editingListing.realEstateDetails,
        panoramas: [...existing, newScene],
      },
    });
    setNewPanoramaName(`Panorama ${index + 1}`);
  };

  // Simulate attempting to upload a standard 4:3 photo as a 360° panorama (demonstrates rejection rule)
  const handleAttemptInvalidStandardPhotoAsPanorama = () => {
    const invalidCandidate = {
      name: 'Standard 4:3 Camera Photo.jpg',
      imageUrl: 'data:image/svg+xml;utf8,<svg></svg>',
      width: 1600,
      height: 1200, // 4:3 aspect ratio (1.33), NOT 2:1 equirectangular
      isEquirectangular: false,
    };
    const validation = validatePanoramaScene(invalidCandidate);
    if (!validation.valid) {
      setEditorError(
        `360° Panorama Validation Rejected: ${validation.reason}`
      );
    }
  };

  // Save or Submit Listing
  const handleSaveEditorListing = async (targetStatus: ListingStatus) => {
    if (!editingListing) return;
    if (!editingListing.title.trim()) {
      setEditorError('Listing title is required.');
      setEditorSection('basics');
      return;
    }

    const hasValidUuid = isUuid(editingListing.id);
    const existsInDb =
      hasValidUuid &&
      (listings.some((l) => l.id === editingListing.id) ||
        supabaseOwnerListings.some((l) => l.id === editingListing.id));

    try {
      const persisted = existsInDb
        ? await updateListing(
            editingListing.id,
            { ...editingListing, status: targetStatus },
            effectiveOwnerId
          )
        : await createListing(
            { ...editingListing, status: targetStatus },
            effectiveOwnerId
          );

      const res = saveListing(persisted, targetStatus);
      if (!res.ok) {
        setEditorError(res.message);
        setEditorSection('media');
        return;
      }

      setSupabaseOwnerListings((prev) => [
        persisted,
        ...prev.filter((item) => item.id !== persisted.id),
      ]);
      setStatusBanner({ type: 'success', text: res.message });
      setEditingListing(null);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to save listing changes to Supabase.';
      setEditorError(msg);
      setStatusBanner({ type: 'error', text: msg });
    }
  };

  // Create New Listing draft in Supabase (gated by active storefront cap)
  const handleCreateNewListingViaSupabase = () => {
    setEditorError(null);
    if ((isAtStorefrontCap || isCapReservedByDraft) && !isStaffMode) {
      setIsStorefrontCapModalOpen(true);
      return;
    }
    setEditingListing(null);
    setCreateModalDefaultVertical('general');
    setIsCreatingModalOpen(true);
  };

  const handleDeleteListingViaSupabase = useCallback(
    async (targetListing: Listing) => {
      if (
        !canUserPerformDestructiveListingAction(
          targetListing,
          effectiveOwnerId,
          effectiveRole
        )
      ) {
        const msg =
          'Permission denied by Row-Level Security (RLS): Only the listing Owner (or a Super Admin) can delete this listing. Delegated Staff have update-only access.';
        setEditorError(msg);
        setStatusBanner({ type: 'error', text: msg });
        return;
      }

      try {
        await deleteListing(targetListing.id, effectiveOwnerId);
        setSupabaseOwnerListings((prev) =>
          prev.filter((item) => item.id !== targetListing.id)
        );
        changeListingStatus(targetListing.id, 'archived');
        setEditingListing(null);
        setStatusBanner({
          type: 'success',
          text: `Deleted listing "${targetListing.title}" (Owner ID ${targetListing.ownerId} verified).`,
        });
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Permission denied by Row-Level Security (RLS): Unable to delete listing.';
        setEditorError(msg);
        setStatusBanner({ type: 'error', text: msg });
      }
    },
    [effectiveOwnerId, effectiveRole, changeListingStatus, setStatusBanner]
  );

  const handleArchiveListingViaSupabase = useCallback(
    async (targetListing: Listing) => {
      if (isStaffMode) {
        setStatusBanner({
          type: 'error',
          text: 'Only the Business Owner can archive or unpublish a listing.',
        });
        return;
      }
      const nextStatus: ListingStatus =
        targetListing.status === 'archived' ? 'draft' : 'archived';
      try {
        if (isUuid(targetListing.id) && isSupabaseConfigured()) {
          const updated = await updateListing(
            targetListing.id,
            { status: nextStatus },
            effectiveOwnerId
          );
          setSupabaseOwnerListings((prev) =>
            prev.map((item) => (item.id === targetListing.id ? updated : item))
          );
        }
        changeListingStatus(targetListing.id, nextStatus);
        setStatusBanner({
          type: 'success',
          text:
            nextStatus === 'archived'
              ? `"${targetListing.title}" archived and hidden from public discovery.`
              : `"${targetListing.title}" restored to Drafts.`,
        });
      } catch (err) {
        setStatusBanner({
          type: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'Unable to update listing archive status.',
        });
      }
    },
    [isStaffMode, effectiveOwnerId, changeListingStatus, setStatusBanner]
  );

  const handleResubmitListingViaSupabase = useCallback(
    async (targetListing: Listing) => {
      if (isStaffMode && !hasStaffPermission(targetListing.id, 'edit_details')) {
        setStatusBanner({
          type: 'error',
          text: 'Delegated Staff Restriction: Missing "Edit Listing Details" permission to resubmit.',
        });
        return;
      }
      try {
        if (isUuid(targetListing.id) && isSupabaseConfigured()) {
          const updated = await updateListing(
            targetListing.id,
            { status: 'pending_verification' },
            effectiveOwnerId
          );
          setSupabaseOwnerListings((prev) =>
            prev.map((item) => (item.id === targetListing.id ? updated : item))
          );
        }
        changeListingStatus(targetListing.id, 'pending_verification');
        setStatusBanner({
          type: 'success',
          text: `Resubmitted "${targetListing.title}" for moderation review.`,
        });
      } catch (err) {
        setStatusBanner({
          type: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'Unable to resubmit listing for review.',
        });
      }
    },
    [isStaffMode, hasStaffPermission, effectiveOwnerId, changeListingStatus, setStatusBanner]
  );

  const handleTransferListingOwnership = async (
    targetListing: Listing,
    newOwnerId: string,
    newOwnerName?: string
  ) => {
    if (
      !canUserPerformDestructiveListingAction(
        targetListing,
        effectiveOwnerId,
        effectiveRole
      )
    ) {
      const msg =
        'Permission denied by Row-Level Security (RLS): Only the listing Owner (or a Super Admin) can transfer listing ownership.';
      setEditorError(msg);
      setStatusBanner({ type: 'error', text: msg });
      return;
    }

    try {
      const updatedOwnerName = newOwnerName || targetListing.ownerName;
      await updateListing(
        targetListing.id,
        {
          ownerId: newOwnerId,
          ownerName: updatedOwnerName,
        },
        effectiveOwnerId
      );
      const nextListing: Listing = {
        ...targetListing,
        ownerId: newOwnerId,
        ownerName: updatedOwnerName,
      };
      saveListing(nextListing, nextListing.status);
      setEditingListing(nextListing);
      setStatusBanner({
        type: 'success',
        text: `Transferred ownership of "${targetListing.title}" to ${updatedOwnerName} (${newOwnerId}).`,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Permission denied by Row-Level Security (RLS): Unable to transfer listing ownership.';
      setEditorError(msg);
      setStatusBanner({ type: 'error', text: msg });
    }
  };

  // DataTable Columns for Listings
  const listingColumns = useMemo<DataColumn<Listing>[]>(
    () => [
      {
        id: 'title',
        header: 'Listing Title',
        accessor: (row) => row.title,
        render: (row) => (
          <div>
            <div className="font-semibold text-[var(--ps-text)]">
              {row.title}
            </div>
            <div className="text-xs text-[var(--ps-text-muted)]">
              {row.locality} • ID: {row.id}
            </div>
          </div>
        ),
      },
      {
        id: 'category',
        header: 'Category',
        accessor: (row) => CATEGORY_LABELS[row.category],
        render: (row) => (
          <span className="inline-flex items-center rounded border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-xs font-medium text-[var(--ps-text-muted)]">
            {CATEGORY_LABELS[row.category]}
          </span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        accessor: (row) => row.status,
        render: (row) => {
          const colors: Record<ListingStatus, string> = {
            published:
              'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
            draft:
              'bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/30',
            submitted:
              'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30',
            pending_verification:
              'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
            changes_requested:
              'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30',
            rejected:
              'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30',
            suspended:
              'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30',
            archived:
              'bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border-zinc-500/30',
            expired:
              'bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border-zinc-500/30',
          };
          return (
            <span
              className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold capitalize ${colors[row.status]}`}
            >
              {row.status.replace(/_/g, ' ')}
            </span>
          );
        },
      },
      {
        id: 'completeness',
        header: 'Completeness & 360°',
        accessor: (row) => calculateListingCompleteness(row).score,
        render: (row) => <CompletenessIndicator listing={row} compact />,
      },
      {
        id: 'views',
        header: 'Views / Enquiries',
        accessor: (row) => row.viewsCount,
        align: 'right',
        render: (row) => (
          <div className="font-mono text-xs">
            <div>{row.viewsCount.toLocaleString('en-IN')} views</div>
            <div className="text-[var(--ps-text-muted)]">
              {row.enquiriesCount} enquiries
            </div>
          </div>
        ),
      },
      {
        id: 'actions',
        header: 'Actions',
        accessor: (row) => row.id,
        align: 'right',
        render: (row) => (
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => handleOpenEditListing(row)}
              className="inline-flex items-center gap-1 rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 text-xs font-medium text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
              title="Edit Listing"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit
            </button>
            <button
              type="button"
              onClick={() => setPreviewListing(row)}
              className="inline-flex items-center gap-1 rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 text-xs font-medium text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]"
              title="Preview Public Page"
            >
              <Eye className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid={`owner-locate-on-map-${row.id}`}
              aria-label={`Locate ${row.title} on Discovery Map`}
              onClick={() => onOpenListingOnMap(row.id)}
              className="inline-flex items-center gap-1 rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 text-xs font-medium text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]"
              title="Locate on Discovery Map"
            >
              <MapPin className="h-3.5 w-3.5" />
            </button>
            {!isStaffMode && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const copy = duplicateListing(row.id);
                    if (copy) {
                      setStatusBanner({
                        type: 'info',
                        text: `Created draft duplicate "${copy.title}".`,
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 text-xs font-medium text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)]"
                  title="Duplicate as Draft"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      const accepted = await confirmDialogAction({
                        title: `Delete "${row.title}"?`,
                        description:
                          'This will permanently remove the listing and cannot be undone.',
                        confirmLabel: 'Delete Permanently',
                        cancelLabel: 'Cancel',
                        variant: 'danger',
                      });
                      if (!accepted) return;
                      void handleDeleteListingViaSupabase(row);
                    })();
                  }}
                  data-testid={`owner-delete-listing-${row.id}`}
                  className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-500/20 cursor-pointer"
                  title="Delete Listing"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </>
            )}
          </div>
        ),
      },
    ],
    [
      isStaffMode,
      confirmDialogAction,
      handleOpenEditListing,
      handleDeleteListingViaSupabase,
      duplicateListing,
      onOpenListingOnMap,
      setStatusBanner,
    ]
  );

  // Selected Business for Catalogue Management
  const selectedCatalogueBusiness = useMemo(
    () =>
      businessListings.find((b) => b.id === selectedCatalogueBizId) ||
      businessListings[0] ||
      null,
    [businessListings, selectedCatalogueBizId]
  );

  const filteredCatalogueProducts = useMemo(() => {
    const items = selectedCatalogueBusiness?.businessDetails?.catalogue || [];
    if (!catalogueSearch.trim()) return items;
    const q = catalogueSearch.toLowerCase();
    return items.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
    );
  }, [selectedCatalogueBusiness, catalogueSearch]);

  useEffect(() => {
    if (!isStaffMode || !authUser?.id || !isSupabaseConfigured()) return;
    let active = true;
    const loadStaffAssignments = async () => {
      try {
        const { data, error } = await supabase
          .from('staff_delegations')
          .select(
            'id, listing_id, status, vertical_scopes, permissions, listings!inner(id, owner_id, title, listing_vertical, lifecycle_status)'
          )
          .eq('staff_id', authUser.id)
          .in('status', ['active', 'paused_plan_expired']);
        if (!active || error || !Array.isArray(data)) return;
        const mapped: StaffAssignmentEntry[] = [];
        for (const row of data as Array<Record<string, unknown>>) {
          const joined = Array.isArray(row.listings)
            ? (row.listings[0] as Record<string, unknown> | undefined)
            : (row.listings as Record<string, unknown> | undefined);
          if (!joined) continue;

          let parsedScopes: string[] = [];
          if (Array.isArray(row.vertical_scopes)) {
            parsedScopes = row.vertical_scopes.map((s) => String(s));
          } else if (
            row.vertical_scopes &&
            typeof row.vertical_scopes === 'object'
          ) {
            const obj = row.vertical_scopes as Record<string, unknown>;
            parsedScopes = Object.entries(obj)
              .filter(([, enabled]) => Boolean(enabled))
              .map(([k]) => {
                if (k === 'print_ops') return 'print_queue';
                if (k === 'booking_desk') return 'booking_checkin';
                if (k === 'kitchen_shop') return 'kitchen_shop_stock';
                if (k === 'visit_desk') return 'property_visits';
                return k;
              });
          }
          if (parsedScopes.length === 0) {
            parsedScopes = ['enquiries'];
          }

          mapped.push({
            id: String(row.id || ''),
            listingId: String(row.listing_id || joined.id || ''),
            parentOwnerId: joined.owner_id ? String(joined.owner_id) : null,
            listingTitle: String(joined.title || 'Assigned Business'),
            listingVertical: String(joined.listing_vertical || 'general'),
            parentLifecycleStatus: String(
              joined.lifecycle_status || 'active'
            ),
            status: String(row.status || 'active'),
            verticalScopes: parsedScopes,
            permissions: normalizePermissionsJson(row.permissions) as Record<
              string,
              boolean
            >,
          });
        }
        setStaffAssignments(mapped);
        if (mapped.length > 0 && !selectedStaffListingId) {
          setSelectedStaffListingId(mapped[0].listingId);
        }
      } catch {
        // Non-blocking
      }
    };
    void loadStaffAssignments();
    return () => {
      active = false;
    };
  }, [isStaffMode, authUser?.id, selectedStaffListingId]);

  const activeStaffAssignment =
    staffAssignments.find((a) => a.listingId === selectedStaffListingId) ||
    staffAssignments[0] ||
    null;
  const isStaffDelegationPlanExpired = Boolean(
    isStaffMode &&
      activeStaffAssignment &&
      (activeStaffAssignment.status === 'paused_plan_expired' ||
        activeStaffAssignment.parentLifecycleStatus === 'plan_paused')
  );
  const isStaffParentArchived = Boolean(
    isStaffMode &&
      activeStaffAssignment &&
      !isStaffDelegationPlanExpired &&
      activeStaffAssignment.parentLifecycleStatus !== 'active' &&
      activeStaffAssignment.parentLifecycleStatus !== 'draining'
  );

  // Pass v18a: Strict Owner-inherited entitlement check
  // In Staff mode, ALWAYS evaluate against the parent business's owner_id + listing_id (never the staff member's personal Free tier)
  const entitlementOwnerId = isStaffMode
    ? activeStaffAssignment?.parentOwnerId ||
      accessibleListings[0]?.ownerId ||
      null
    : authUser?.id || effectiveOwnerId || null;
  // v40-Q2 (C7-01): never key entitlements off a draft/archived listing when a
  // live storefront exists; a draft add-on slot would lock every desk.
  const primaryEntitlementListing =
    accessibleListings.find(
      (l) => l.status !== 'draft' && l.status !== 'archived'
    ) || accessibleListings[0];
  const entitlementListingId = isStaffMode
    ? activeStaffAssignment?.listingId || primaryEntitlementListing?.id || null
    : initialListingId || primaryEntitlementListing?.id || null;

  const { entitlements, can: canUseFeature } = useEffectiveEntitlements(
    entitlementOwnerId,
    entitlementListingId
  );
  const { entitlements: accountEntitlements } = useEffectiveEntitlements(
    !isStaffMode ? entitlementOwnerId : null,
    null
  );
  const { entitlements: v15bOwnerEntitlements } = useEntitlements(
    entitlementOwnerId,
    entitlementListingId
  );

  const isPrivilegedOwnerBypass = Boolean(
    entitlements?.is_super_admin_bypass ||
      v15bOwnerEntitlements.is_super_admin_bypass ||
      ['super_admin', 'admin', 'hub_manager'].includes(
        String(syncedAuthRole || '').toLowerCase()
      )
  );

  const [ownerQuotaSummary, setOwnerQuotaSummary] = useState<{
    usedStorefronts: number;
    maxStorefronts: number | null;
    basePlanName: string;
    activeAddOns: string[];
  } | null>(null);
  const [isStorefrontCapModalOpen, setIsStorefrontCapModalOpen] =
    useState(false);
  useModalLock(isStorefrontCapModalOpen);

  useEffect(() => {
    if (!isStorefrontCapModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsStorefrontCapModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isStorefrontCapModalOpen]);

  const loadPropertySlotSummaryNow = useCallback(async () => {
    if (isStaffMode || !currentAuthUserId || !isUuid(currentAuthUserId)) return;
    try {
      const summary = await fetchPropertySlotSummary(currentAuthUserId);
      setPropertySlotSummary(summary);
    } catch {
      // Non-blocking: Post Property falls back to the editor's own gate
    }
  }, [isStaffMode, currentAuthUserId]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadPropertySlotSummaryNow();
    });
  }, [loadPropertySlotSummaryNow]);

  useModalLock(isPassStatusSheetOpen);
  useEffect(() => {
    if (!isPassStatusSheetOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsPassStatusSheetOpen(false);
    };
    window.history.pushState({ ddPassStatusSheet: true }, '');
    const onPopState = () => setIsPassStatusSheetOpen(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('popstate', onPopState);
      // Closed via button/Escape: drop the history entry we pushed.
      if ((window.history.state as { ddPassStatusSheet?: boolean } | null)?.ddPassStatusSheet) {
        window.history.back();
      }
    };
  }, [isPassStatusSheetOpen]);

  const loadOwnerQuotaSummaryNow = useCallback(async () => {
    if (!entitlementOwnerId || !isUuid(entitlementOwnerId) || !isSupabaseConfigured()) {
      return;
    }
    try {
      const { data, error } = await supabase.rpc('get_owner_workspace_summary', {
        p_target_owner_id: entitlementOwnerId,
      });
      if (error || !data || typeof data !== 'object') return;
      const rec = data as Record<string, unknown>;
      const quotas = (rec.quota_usage || rec.quotas || {}) as Record<
        string,
        unknown
      >;
      const permQ = (quotas.listings ||
        quotas.permanent_listings ||
        {}) as Record<string, unknown>;
      const activeSub = (rec.active_subscription ||
        rec.plan ||
        {}) as Record<string, unknown>;
      const addOnsRaw = Array.isArray(rec.active_addons)
        ? (rec.active_addons as Array<Record<string, unknown>>)
        : [];
      const rawLimit = permQ.limit ?? permQ.max;
      setOwnerQuotaSummary({
        usedStorefronts: Number(permQ.used ?? 0),
        maxStorefronts:
          rawLimit === null || rawLimit === undefined
            ? isPrivilegedOwnerBypass
              ? null
              : v15bOwnerEntitlements.max_listings ?? 1
            : Number(rawLimit),
        basePlanName: String(
          activeSub.plan_name ||
            activeSub.name ||
            (isPrivilegedOwnerBypass ? 'Admin Override' : 'Default Free Tier')
        ),
        activeAddOns: addOnsRaw
          .map((a) => String(a.plan_name || a.name || a.plan_slug || a.slug || ''))
          .filter(Boolean),
      });
    } catch {
      // Fallback computed from accessibleListings + entitlements
    }
  }, [
    entitlementOwnerId,
    isPrivilegedOwnerBypass,
    v15bOwnerEntitlements.max_listings,
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadOwnerQuotaSummaryNow();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOwnerQuotaSummaryNow]);

  const fallbackPermanentStorefrontCount = useMemo(
    () =>
      accessibleListings.filter(
        (l) =>
          l.category !== 'real_estate' &&
          l.listing_vertical !== 'real_estate' &&
          l.root_key !== 'real_estate' &&
          l.lifecycle_status !== 'plan_paused' &&
          l.lifecycle_status !== 'stale_paused' &&
          l.status !== 'archived'
      ).length,
    [accessibleListings]
  );

  const ownerUsedStorefronts =
    ownerQuotaSummary?.usedStorefronts ?? fallbackPermanentStorefrontCount;
  const ownerMaxStorefronts: number | null = isPrivilegedOwnerBypass
    ? null
    : ownerQuotaSummary
      ? ownerQuotaSummary.maxStorefronts
      : v15bOwnerEntitlements.max_listings;
  const ownerActivePlanName =
    ownerQuotaSummary?.basePlanName ||
    (isPrivilegedOwnerBypass ? 'Admin Override' : 'Default Free Tier');
  const ownerActiveAddOns = ownerQuotaSummary?.activeAddOns || [];
  const isAtStorefrontCap = Boolean(
    !isPrivilegedOwnerBypass &&
      ownerMaxStorefronts !== null &&
      ownerUsedStorefronts >= ownerMaxStorefronts
  );
  // v40q1 (C4-06): drafts don't count toward the cap server-side, but submitting a 2nd
  // storefront while a draft already holds the last slot ends in a 403. Treat the slot as
  // reserved by the draft and steer the owner to finish it instead.
  const ownerStorefrontDrafts = useMemo(
    () =>
      accessibleListings.filter(
        (l) =>
          l.status === 'draft' &&
          l.category !== 'real_estate' &&
          l.listing_vertical !== 'real_estate' &&
          l.root_key !== 'real_estate'
      ),
    [accessibleListings]
  );
  const firstStorefrontDraft = ownerStorefrontDrafts[0] ?? null;
  const isCapReservedByDraft = Boolean(
    !isPrivilegedOwnerBypass &&
      !isAtStorefrontCap &&
      ownerMaxStorefronts !== null &&
      ownerStorefrontDrafts.length > 0 &&
      ownerUsedStorefronts + ownerStorefrontDrafts.length >= ownerMaxStorefronts
  );

  const [planAutoVerifyEnabled, setPlanAutoVerifyEnabled] = useState(false);
  const [launchChecklistDismissed, setLaunchChecklistDismissed] =
    useState(false);
  const [listingsSubView, setListingsSubView] = useState<
    'businesses' | 'vehicles'
  >('businesses');
  const [reviewsSubView, setReviewsSubView] = useState<'reviews' | 'enquiries'>(
    'reviews'
  );
  const [hasDriverHat, setHasDriverHat] = useState<boolean>(
    String(syncedAuthRole || '').toLowerCase() === 'driver' ||
      String(currentUser.roleType || '').toLowerCase() === 'driver'
  );

  useEffect(() => {
    if (!authUser?.id || !isSupabaseConfigured()) return;
    let active = true;
    // v40q1 (C4-09): the driver hat lives in public.drivers (profile_id); driver_profiles
    // does not exist and 404'd for every owner.
    void supabase
      .from('drivers')
      .select('id')
      .eq('profile_id', authUser.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!active) return;
        if (data && data.id) {
          setHasDriverHat(true);
        }
      });
    return () => {
      active = false;
    };
  }, [authUser?.id]);

  const activePlanIdsKey = (entitlements?.active_plan_ids || []).join(',');

  useEffect(() => {
    let active = true;
    const planIds = activePlanIdsKey ? activePlanIdsKey.split(',').filter(Boolean) : [];
    const timer = window.setTimeout(() => {
      if (!isSupabaseConfigured() || planIds.length === 0) {
        if (active) setPlanAutoVerifyEnabled(false);
        return;
      }
      void supabase
        .from('subscription_plans')
        .select('id, entitlements')
        .in('id', planIds)
        .then(({ data }) => {
          if (!active || !Array.isArray(data)) return;
          setPlanAutoVerifyEnabled(
            data.some((row) => {
              const planRow = row as {
                entitlements?: Record<string, unknown> | null;
              };
              return Boolean(planRow.entitlements?.auto_verify_listings);
            })
          );
        });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [activePlanIdsKey]);

  const hasAutoVerifyPlan =
    planAutoVerifyEnabled || canUseFeature('verified_badge');

  const canShopKitchen =
    canUseFeature('shop_basket_checkout') ||
    canUseFeature('restaurant_menu_ordering') ||
    canUseFeature('restaurant_table_booking');
  const hasAnyRealEstateProperties = useMemo(
    () =>
      accessibleListings.some(
        (l) =>
          l.category === 'real_estate' ||
          l.listing_vertical === 'real_estate' ||
          l.root_key === 'real_estate'
      ),
    [accessibleListings]
  );
  const entRecord = (entitlements ?? {}) as unknown as Record<string, unknown>;
  const accountRecord = (accountEntitlements ?? {}) as unknown as Record<string, unknown>;
  const accountFeatures = (accountEntitlements?.features ?? {}) as Record<string, unknown>;
  const canRealEstate =
    Number(entRecord.max_real_estate_listings ?? 0) > 0 ||
    (!isStaffMode && Number(accountRecord.max_real_estate_listings ?? 0) > 0) ||
    hasAnyRealEstateProperties ||
    canUseFeature('real_estate_verified_boost') ||
    canUseFeature('real_estate_site_visit_queue') ||
    canUseFeature('real_estate_polygon_overlay') ||
    (!isStaffMode &&
      Boolean(
        accountFeatures.real_estate_polygon_overlay ||
          accountFeatures.real_estate_polygon ||
          accountFeatures.real_estate_site_visit_queue
      ));
  const canBookingsStays =
    canUseFeature('booking_slots') || canUseFeature('hotel_multi_room');
  const canPrintDigital =
    canUseFeature('print_online_orders') ||
    canUseFeature('print_custom_digital');
  const canPndDispatch =
    canUseFeature('pick_n_drop_merchant_dispatch') ||
    canUseFeature('pick_n_drop_dispatch');
  const canBulletins = canUseFeature('bulletin_posting');
  const canQrCheckinGate =
    isStaffMode ||
    canUseFeature('qr_checkin_gate') ||
    Boolean(accountFeatures.qr_checkin_gate);
  const canPosCounter =
    Boolean(entRecord.can_use_pos || entRecord.allow_pos) ||
    canUseFeature('counter_qr_posters');
  const staffingPayload = entRecord.staffing as
    | { max_staff?: number; enabled?: boolean }
    | undefined;
  const listingStaffLimit = Number(
    entRecord.max_staff_members ??
      entitlements?.limits?.max_staff_members ??
      (entitlements?.limits as Record<string, unknown> | undefined)
        ?.max_staff_seats ??
      staffingPayload?.max_staff ??
      (staffingPayload?.enabled || canUseFeature('staff_delegation') ? 1 : 0)
  );
  const accountStaffingPayload = accountRecord.staffing as
    | { max_staff?: number; enabled?: boolean }
    | undefined;
  const accountStaffLimit = Number(
    accountRecord.max_staff_members ??
      accountEntitlements?.limits?.max_staff_members ??
      (accountEntitlements?.limits as Record<string, unknown> | undefined)
        ?.max_staff_seats ??
      accountStaffingPayload?.max_staff ??
      (accountStaffingPayload?.enabled ||
      Boolean(accountEntitlements?.features?.staff_delegation)
        ? 1
        : 0)
  );
  const normalizeStaffCap = (n: number) =>
    Number.isFinite(n) ? (n < 0 ? Number.MAX_SAFE_INTEGER : n) : 0;
  const maxStaffMembersLimit = Math.max(
    normalizeStaffCap(listingStaffLimit),
    !isStaffMode ? normalizeStaffCap(accountStaffLimit) : 0
  );

  // Strict scope check for Delegated Staff:
  const staffAllowsScope = useCallback(
    (scopeKey: string): boolean => {
      if (!isStaffMode) return true;
      if (isStaffParentArchived) return false;
      if (!activeStaffAssignment) {
        return false;
      }
      if (activeStaffAssignment.status !== 'active') {
        return false;
      }
      if (activeStaffAssignment.verticalScopes.length === 0) {
        return true;
      }
      return activeStaffAssignment.verticalScopes.includes(scopeKey);
    },
    [isStaffMode, isStaffParentArchived, activeStaffAssignment]
  );

  const handleNavigateFromOverview = useCallback((sectionKey: string) => {
    if (sectionKey === 'listings_portfolio') setActiveTab('listings');
    else if (sectionKey === 'real_estate_desk') setActiveTab('real_estate');
    else if (sectionKey === 'marketplace_catalogue') setActiveTab('shop_kitchen');
    else if (sectionKey === 'team_staff') setActiveTab('staff');
    else if (sectionKey === 'plans_bulletins') setActiveTab('bulletins');
    else if (sectionKey === 'plans_subscription') setActiveTab('plans_trials');
    else if (sectionKey === 'reviews' || sectionKey === 'customer_reviews') {
      setReviewsSubView('reviews');
      setActiveTab('reviews');
    } else if (sectionKey === 'enquiries') {
      setReviewsSubView('enquiries');
      setActiveTab('enquiries');
    }
  }, []);

  const liveOwnerBadges = useLiveNavBadges({
    userId: authUser?.id || currentUser?.id,
    hasOwnerHat: !isStaffMode,
    hasStaffHat: isStaffMode,
  });

  const actionRequiredListingsCount = useMemo(
    () =>
      accessibleListings.filter((l) => {
        const s = String(l.status || '');
        return (
          s === 'changes_requested' ||
          s === 'pending' ||
          s === 'pending_verification' ||
          s === 'rejected'
        );
      }).length,
    [accessibleListings]
  );

  const unrepliedReviewsCount = useMemo(
    () => ownerReviews.filter((r) => !r.ownerReply).length,
    [ownerReviews]
  );

  const staffHasCanReplyReviews = useMemo(
    () =>
      !isStaffMode ||
      accessibleListings.some(
        (l) =>
          hasStaffPermission(l.id, 'can_reply_reviews') ||
          hasStaffPermission(l.id, 'reply_reviews') ||
          staffAllowsScope('reply_reviews')
      ),
    [isStaffMode, accessibleListings, hasStaffPermission, staffAllowsScope]
  );

  const staffHasCanReplyEnquiries = useMemo(
    () =>
      !isStaffMode ||
      accessibleListings.some(
        (l) =>
          hasStaffPermission(l.id, 'can_reply_enquiries') ||
          hasStaffPermission(l.id, 'reply_enquiries') ||
          staffAllowsScope('enquiries')
      ),
    [isStaffMode, accessibleListings, hasStaffPermission, staffAllowsScope]
  );

  // 4 Clean Grouped Navigation Sections (Adapting Dynamically to Effective Entitlements)
  const navGroups = useMemo<WorkspaceNavGroup[]>(
    () => [
      {
        id: 'group_overview',
        label: 'Overview',
        shortLabel: 'Overview',
        icon: Layers,
        items: [
          {
            id: 'overview',
            label: 'Overview & Plan',
            shortLabel: 'Overview & Plan',
            icon: Layers,
            badge:
              kpis.needsAttention.length > 0
                ? kpis.needsAttention.length
                : undefined,
          },
          {
            id: 'reviews',
            label: 'Reviews & Enquiries',
            shortLabel: 'Reviews & Enquiries',
            icon: MessageSquare,
            hidden:
              isStaffMode &&
              !staffHasCanReplyEnquiries &&
              !staffHasCanReplyReviews,
            badge:
              unrepliedReviewsCount + kpis.openEnquiries > 0
                ? unrepliedReviewsCount + kpis.openEnquiries
                : undefined,
          },
        ],
      },
      {
        id: 'group_listings',
        label: 'Listings & Media',
        shortLabel: 'Listings & Media',
        icon: Building2,
        items: [
          {
            id: 'listings',
            label: 'My Businesses & Vehicles',
            shortLabel: 'Businesses & Vehicles',
            icon: Building2,
            badge:
              actionRequiredListingsCount > 0
                ? actionRequiredListingsCount
                : undefined,
          },
          {
            id: 'real_estate',
            label: canRealEstate
              ? 'Real Estate & Visits'
              : 'Real Estate & Visits 🔒',
            shortLabel: canRealEstate ? 'Real Estate' : 'Real Estate 🔒',
            icon: Home,
            hidden: isStaffMode && !staffAllowsScope('property_visits'),
          },
        ],
      },
      {
        id: 'group_vertical_desks',
        label: 'Vertical Desks',
        shortLabel: 'Vertical Desks',
        icon: ShoppingBag,
        items: [
          {
            id: 'shop_kitchen',
            label: canShopKitchen
              ? 'Shop & Food Orders'
              : 'Shop & Food Orders 🔒',
            shortLabel: canShopKitchen ? 'Shop & Food' : 'Shop & Food 🔒',
            icon: ShoppingBag,
            hidden: isStaffMode && !staffAllowsScope('kitchen_shop_stock'),
            badge:
              liveOwnerBadges.ownerOrders > 0
                ? liveOwnerBadges.ownerOrders
                : undefined,
          },
          {
            id: 'bookings_stays',
            label: canBookingsStays
              ? 'Bookings, Stays & Bus'
              : 'Bookings, Stays & Bus 🔒',
            shortLabel: canBookingsStays ? 'Bookings & Bus' : 'Bookings & Bus 🔒',
            icon: Calendar,
            hidden: isStaffMode && !staffAllowsScope('booking_checkin') && !staffAllowsScope('event_gate_scanner'),
            badge:
              liveOwnerBadges.ownerBookings > 0
                ? liveOwnerBadges.ownerBookings
                : undefined,
          },
          {
            id: 'print_digital',
            label: canPrintDigital ? 'Print & Digital' : 'Print & Digital 🔒',
            shortLabel: canPrintDigital ? 'Print & Digital' : 'Print & Digital 🔒',
            icon: Printer,
            hidden: isStaffMode && !staffAllowsScope('print_queue'),
            badge:
              liveOwnerBadges.ownerPrint > 0
                ? liveOwnerBadges.ownerPrint
                : undefined,
          },
          {
            id: 'bulletins',
            label: canBulletins ? 'Bulletins' : 'Bulletins 🔒',
            shortLabel: canBulletins ? 'Bulletins' : 'Bulletins 🔒',
            icon: Megaphone,
            hidden: isStaffMode,
          },
          {
            id: 'pos_counter',
            label: canPosCounter
              ? 'Counter POS (Included)'
              : 'Counter POS 🔒 Add-On / Upgrade',
            shortLabel: canPosCounter ? 'Counter POS' : 'Counter POS 🔒',
            icon: Receipt,
          },
        ],
      },
      {
        id: 'group_team_payouts',
        label: 'Team & Payouts',
        shortLabel: 'Team & Payouts',
        icon: Users,
        hidden: isStaffMode,
        items: [
          {
            id: 'staff',
            label:
              maxStaffMembersLimit > 0
                ? 'Staff & Team'
                : 'Staff & Team 🔒',
            shortLabel: 'Staff & Team',
            icon: Users,
            hidden: isStaffMode,
          },
          {
            id: 'plans_trials',
            label: 'Payments, UPI & Plan',
            shortLabel: 'Payments & Plan',
            icon: Crown,
            hidden: isStaffMode,
          },
        ],
      },
    ],
    [
      isStaffMode,
      kpis.needsAttention.length,
      kpis.openEnquiries,
      actionRequiredListingsCount,
      liveOwnerBadges.ownerOrders,
      liveOwnerBadges.ownerBookings,
      liveOwnerBadges.ownerPrint,
      unrepliedReviewsCount,
      staffAllowsScope,
      staffHasCanReplyReviews,
      staffHasCanReplyEnquiries,
      canRealEstate,
      canShopKitchen,
      canBookingsStays,
      canPrintDigital,
      canBulletins,
      canPosCounter,
      maxStaffMembersLimit,
    ]
  );

  const [isLeavingBusiness, setIsLeavingBusiness] = useState(false);

  const handleStaffLeaveBusiness = async () => {
    if (!isStaffMode || !activeStaffAssignment || isLeavingBusiness) return;
    const target = activeStaffAssignment;
    const ok = await confirmDialogAction({
      title: `Leave ${target.listingTitle}?`,
      description: `You will immediately remove yourself as delegated staff for "${target.listingTitle}". The business owner will be notified and would need to send a fresh invite if you rejoin later.`,
      confirmLabel: 'Leave This Business',
      cancelLabel: 'Stay Assigned',
      variant: 'danger',
    });
    if (!ok) return;

    setIsLeavingBusiness(true);
    try {
      await leaveStaffAssignment(target.id);
      const remaining = staffAssignments.filter((a) => a.id !== target.id);
      setStaffAssignments(remaining);
      setSelectedStaffListingId(remaining[0]?.listingId || '');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(STAFF_INVITES_CHANGED_EVENT));
        window.dispatchEvent(new CustomEvent('printswift:profile-updated'));
      }
      emitBadgesRefresh('staff_left_business');
      setStatusBanner({
        type: 'success',
        text: `You have left "${target.listingTitle}". The business owner has been notified.`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not leave this business right now.',
      });
    } finally {
      setIsLeavingBusiness(false);
    }
  };

  const activeOwnerPrimaryListing = useMemo(() => {
    if (isStaffMode) return null;
    if (initialListingId) {
      const exact = accessibleListings.find((l) => l.id === initialListingId);
      if (exact) return exact;
    }
    return (
      accessibleListings.find(
        (l) => l.status === 'published' && l.listing_vertical !== 'real_estate'
      ) ||
      accessibleListings[0] ||
      null
    );
  }, [isStaffMode, initialListingId, accessibleListings]);

  const activeStaffListingRecord = useMemo(() => {
    if (!isStaffMode || !activeStaffAssignment) return null;
    return (
      accessibleListings.find((l) => l.id === activeStaffAssignment.listingId) ||
      null
    );
  }, [isStaffMode, activeStaffAssignment, accessibleListings]);

  const sidebarContextSlot = isStaffMode ? (
    <div
      data-testid="staff-acting-for-context-pill"
      className="rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 p-2.5 space-y-2 text-xs"
    >
      <div className="flex items-center gap-1.5 font-extrabold text-[var(--ps-text)]">
        <ShieldCheck className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
        <span className="truncate">
          Acting as Delegated Staff for{' '}
          {activeStaffAssignment?.listingTitle ||
            accessibleListings[0]?.title ||
            'Assigned Business'}
        </span>
      </div>
      {staffAssignments.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {staffAssignments.map((asgn) => {
            const isSelected =
              activeStaffAssignment?.listingId === asgn.listingId;
            return (
              <button
                key={asgn.id}
                type="button"
                onClick={() => setSelectedStaffListingId(asgn.listingId)}
                className={`min-h-[36px] rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                }`}
              >
                {asgn.listingTitle}
              </button>
            );
          })}
        </div>
      )}
      {activeStaffAssignment && (
        <div className="space-y-1.5 pt-1">
          <BusinessAvailabilitySwitch
            listingId={activeStaffAssignment.listingId}
            listingTitle={activeStaffAssignment.listingTitle}
            initialClosed={Boolean(activeStaffListingRecord?.is_temporarily_closed)}
            initialClosedUntil={activeStaffListingRecord?.temporary_closed_until ?? null}
            initialClosedReason={activeStaffListingRecord?.temporary_closed_reason ?? null}
            disabled={isStaffDelegationPlanExpired || isStaffParentArchived}
          />
          <button
            type="button"
            disabled={isLeavingBusiness}
            onClick={() => void handleStaffLeaveBusiness()}
            data-testid="staff-leave-business-btn"
            className="w-full h-8 px-3 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
          >
            {isLeavingBusiness ? 'Leaving…' : 'Leave This Business'}
          </button>
        </div>
      )}
    </div>
  ) : activeOwnerPrimaryListing ? (
    <div className="space-y-1.5">
      <BusinessAvailabilitySwitch
        listingId={activeOwnerPrimaryListing.id}
        listingTitle={activeOwnerPrimaryListing.title}
        initialClosed={Boolean(activeOwnerPrimaryListing.is_temporarily_closed)}
        initialClosedUntil={activeOwnerPrimaryListing.temporary_closed_until ?? null}
        initialClosedReason={activeOwnerPrimaryListing.temporary_closed_reason ?? null}
      />
    </div>
  ) : undefined;

  const ownerHeaderActionSlot = !isStaffMode ? (
    <div className="flex flex-col sm:flex-row lg:flex-col gap-1.5 w-full">
      <button
        type="button"
        onClick={handleCreateNewListingViaSupabase}
        data-testid="create-new-listing-btn"
        className="inline-flex w-full h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-bold text-white shadow-xs transition-colors hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100 cursor-pointer"
      >
        <Plus className="h-3.5 w-3.5 shrink-0" />
        <span>Add Business / Place</span>
      </button>
      <button
        type="button"
        onClick={handlePostProperty}
        data-testid="create-new-property-btn"
        data-post-property-case={postPropertyCase}
        className={`inline-flex w-full h-9 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors cursor-pointer ${
          postPropertyCase === 'pass_ready'
            ? 'border-emerald-500/50 bg-emerald-500/12 text-emerald-800 hover:bg-emerald-500/20 dark:text-emerald-200'
            : postPropertyCase === 'verifying'
              ? 'border-amber-500/50 bg-amber-500/12 text-amber-800 hover:bg-amber-500/20 dark:text-amber-200'
              : postPropertyCase === 'pay_per'
                ? 'border-violet-500/50 bg-violet-500/12 text-violet-800 hover:bg-violet-500/20 dark:text-violet-200'
                : 'border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/20'
        }`}
      >
        {postPropertyCase === 'verifying' ? (
          <Clock className="h-3.5 w-3.5 shrink-0" />
        ) : postPropertyCase === 'pass_ready' || postPropertyCase === 'pay_per' ? (
          <Ticket className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <Home className="h-3.5 w-3.5 shrink-0" />
        )}
        <span>{postPropertyCase === 'verifying' ? 'Payment Verifying' : 'Post Property'}</span>
        {postPropertyCase === 'plan' && propertySlotSummary && !propertySlotSummary.isUnlimited ? (
          <span className="rounded-md bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
            {propertySlotSummary.planUsed} / {propertySlotSummary.planMax ?? 0} Plan
          </span>
        ) : postPropertyCase === 'pass_ready' ? (
          <span className="rounded-md bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
            Pass Ready ({availablePayPerPasses.length})
          </span>
        ) : postPropertyCase === 'pay_per' ? (
          <span className="rounded-md bg-violet-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
            Pay-Per
          </span>
        ) : null}
      </button>
    </div>
  ) : undefined;

  const normalizedActiveNavId =
    activeTab === 'enquiries'
      ? 'reviews'
      : activeTab === 'vehicles'
        ? 'listings'
        : activeTab === 'marketplace' || activeTab === 'catalogues'
          ? 'shop_kitchen'
          : activeTab;

  return (
    <div className="w-full max-w-full overflow-x-clip px-3 sm:px-5 pt-3 sm:pt-4 pb-6">
      {/* Staff Plan Expired / Paused Graceful Notice */}
      {isStaffMode && isStaffDelegationPlanExpired && activeStaffAssignment && (
        <div
          role="status"
          data-testid="staff-paused-plan-expired-notice"
          className="mb-4 rounded-2xl border border-amber-500/40 bg-amber-500/12 p-4 text-xs text-amber-900 dark:text-amber-200 space-y-1"
        >
          <div className="font-extrabold text-sm">
            Owner&apos;s business plan needs renewal to resume staff access
          </div>
          <p className="text-[11px] leading-relaxed opacity-90">
            Your staff delegation and permissions for &ldquo;
            {activeStaffAssignment.listingTitle}&rdquo; are safely preserved. As
            soon as the business owner renews their Base Plan or adds a Staff
            Seats Add-On, your operational access will resume automatically.
          </p>
        </div>
      )}

      {/* Staff Parent Closed Alert */}
      {isStaffMode && isStaffParentArchived && activeStaffAssignment && (
        <div
          role="alert"
          data-testid="staff-parent-archived-notice"
          className="mb-4 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-800 dark:text-rose-200 font-medium"
        >
          <strong>Parent Business Closed:</strong> &ldquo;
          {activeStaffAssignment.listingTitle}&rdquo; has been archived by the
          owner. Operational desks are suspended for this assignment.
        </div>
      )}

      {/* RENOVATED v40 OVERFLOW-SAFE WORKSPACE NAVIGATION SHELL */}
      <WorkspaceNavShell
        groups={navGroups}
        activeId={normalizedActiveNavId}
        onSelect={(nextId) => setActiveTab(nextId as OwnerTab)}
        navTitle={isStaffMode ? 'Staff Desk' : 'My Business'}
        contextSwitcherSlot={sidebarContextSlot}
        headerSlot={ownerHeaderActionSlot}
        testIdPrefix={isStaffMode ? 'staff-workspace-nav' : 'owner-workspace-nav'}
      >
      {/* TAB 1: OVERVIEW & PLAN */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {!isStaffMode && primaryEntitlementListing?.is_founding_partner && (
            <div data-testid="owner-founding-partner-strip" className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/[0.06] px-4 py-3 text-xs text-[var(--ps-text)]">
              <FoundingPartnerBadge number={primaryEntitlementListing.founding_partner_number} />
              <span className="text-[var(--ps-text-muted)]">Thank you for building DD oodle with us — your badge shows on every listing you own.</span>
            </div>
          )}
          {/* Compact Dismissible 4-Step Owner Launch Checklist (When 0 Published Listings) */}
          {!isStaffMode &&
            kpis.published === 0 &&
            !launchChecklistDismissed && (
              <div
                data-testid="owner-launch-checklist-card"
                className="rounded-2xl border border-[var(--ps-accent)]/35 bg-[var(--ps-surface)] p-4 space-y-3 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)]/15 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent)]">
                        <Sparkles className="h-3 w-3" />
                        <span>Owner Launch Checklist</span>
                      </span>
                      <h3 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
                        4 Quick Steps to Launch Your First Business
                      </h3>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                      Complete these steps to make your storefront discoverable across the local hub map and vertical feeds.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLaunchChecklistDismissed(true)}
                    className="h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                  <button
                    type="button"
                    onClick={() => handleStartNewListing('business')}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                  >
                    <div className="font-extrabold text-[var(--ps-accent)]">
                      1. Create Storefront
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                      Add your business name, category, and contact phone.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('listings')}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                  >
                    <div className="font-extrabold text-[var(--ps-text)]">
                      2. Pin Map &amp; Media
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                      Drop your exact GPS pin, photos, 360° view, or YouTube video.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('shop_kitchen')}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                  >
                    <div className="font-extrabold text-[var(--ps-text)]">
                      3. Enable Vertical Desks
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                      Add shop items, menu dishes, booking slots, or print rates.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('plans_trials')}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                  >
                    <div className="font-extrabold text-[var(--ps-text)]">
                      4. Publish &amp; Go Live
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                      Submit for verification or activate instant auto-verify on paid plans.
                    </p>
                  </button>
                </div>
              </div>
            )}

          <OwnerOverviewAndPlanPanel
            targetOwnerId={entitlementOwnerId}
            activeListingId={entitlementListingId}
            activeBusinessTitle={
              isStaffMode
                ? activeStaffAssignment?.listingTitle ||
                  accessibleListings[0]?.title ||
                  'Assigned Business'
                : accessibleListings[0]?.title || null
            }
            isStaffMode={isStaffMode}
            fallbackCounts={{
              listingsUsed: accessibleListings.length,
              staffUsed: staffDelegations.filter((d) => d.status === 'active')
                .length,
            }}
            viewMode="overview"
            onNavigateToSection={handleNavigateFromOverview}
            onNotice={setStatusBanner}
          />

          {/* Synthetic Performance Analytics Widget */}
          <AnalyticsWidget
            mapImpressions={kpis.mapImpressions}
            detailVisits={kpis.detailVisits}
            whatsappClicks={accessibleListings.reduce(
              (sum, l) =>
                sum + (l.directionClicksCount || 0) + l.enquiriesCount,
              0
            )}
          />

          {/* Primary KPI Strip */}
          <div className="grid grid-cols-2 gap-2 sm:gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-4 min-w-0">
              <div className="text-[11px] sm:text-xs font-medium text-[var(--ps-text-muted)] truncate">
                Total Listings
              </div>
              <div className="mt-1 font-mono text-lg sm:text-2xl font-bold text-[var(--ps-text)] truncate">
                {kpis.total}
              </div>
              <div className="mt-1 text-[11px] text-emerald-600 dark:text-emerald-400 truncate">
                {kpis.published} published live
              </div>
            </div>

            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-4 min-w-0">
              <div className="text-[11px] sm:text-xs font-medium text-[var(--ps-text-muted)] truncate">
                Drafts &amp; Pending
              </div>
              <div className="mt-1 font-mono text-lg sm:text-2xl font-bold text-[var(--ps-text)] truncate">
                {kpis.draft + kpis.submitted}
              </div>
              <div className="mt-1 text-[11px] text-[var(--ps-text-muted)] truncate">
                {kpis.draft} draft • {kpis.submitted} submitted
              </div>
            </div>

            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-4 min-w-0">
              <div className="text-[11px] sm:text-xs font-medium text-[var(--ps-text-muted)] truncate">
                Changes / Archived
              </div>
              <div className="mt-1 font-mono text-lg sm:text-2xl font-bold text-amber-600 dark:text-amber-400 truncate">
                {kpis.changesRequested}
              </div>
              <div className="mt-1 text-[11px] text-[var(--ps-text-muted)] truncate">
                {kpis.archivedOrSuspended} archived/suspended
              </div>
            </div>

            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-4 min-w-0">
              <div className="text-[11px] sm:text-xs font-medium text-[var(--ps-text-muted)] truncate">
                Total Views
              </div>
              <div className="mt-1 font-mono text-lg sm:text-2xl font-bold text-[var(--ps-text)] truncate">
                {kpis.views.toLocaleString('en-IN')}
              </div>
              <div className="mt-1 text-[11px] text-[var(--ps-text-muted)] truncate">
                {kpis.mapImpressions.toLocaleString('en-IN')} map impressions
              </div>
            </div>

            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-4 min-w-0">
              <div className="text-[11px] sm:text-xs font-medium text-[var(--ps-text-muted)] truncate">
                Detail Visits &amp; Saves
              </div>
              <div className="mt-1 font-mono text-lg sm:text-2xl font-bold text-[var(--ps-text)] truncate">
                {kpis.detailVisits.toLocaleString('en-IN')}
              </div>
              <div className="mt-1 text-[11px] text-[var(--ps-text-muted)] truncate">
                {kpis.follows.toLocaleString('en-IN')} visitor saves
              </div>
            </div>

            <div
              role="button"
              tabIndex={0}
              onClick={() => setActiveTab('reviews')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveTab('reviews');
                }
              }}
              data-testid="owner-kpi-reviews-card"
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-4 min-w-0 cursor-pointer hover:border-[var(--ps-accent)]/50 transition-colors"
            >
              <div className="flex items-center justify-between">
                <div className="text-[11px] sm:text-xs font-medium text-[var(--ps-text-muted)] truncate">
                  Customer Reviews
                </div>
                <MessageSquare className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              </div>
              <div className="mt-1 font-mono text-lg sm:text-2xl font-bold text-[var(--ps-accent)] truncate">
                {ownerReviews.length}
              </div>
              <div className="mt-1 text-[11px] text-[var(--ps-text-muted)] truncate">
                {unrepliedReviewsCount > 0
                  ? `${unrepliedReviewsCount} unreplied`
                  : `${kpis.openEnquiries} open enquiries`}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Items Needing Attention */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 lg:col-span-2">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-bold text-[var(--ps-text)]">
                  Items Needing Attention ({kpis.needsAttention.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('listings')}
                  className="text-xs font-semibold text-[var(--ps-accent)] hover:underline"
                >
                  View All Listings →
                </button>
              </div>
              {kpis.needsAttention.length === 0 ? (
                <p className="text-sm text-[var(--ps-text-muted)]">
                  All accessible listings have high completeness scores and valid required media.
                </p>
              ) : (
                <div className="divide-y divide-[var(--ps-border)]">
                  {kpis.needsAttention.slice(0, 5).map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center"
                    >
                      <div className="flex-1 space-y-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[var(--ps-text)]">
                            {item.title}
                          </span>
                          <span className="rounded bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[11px] font-medium text-[var(--ps-text-muted)]">
                            {item.status.replace(/_/g, ' ')}
                          </span>
                        </div>
                        {item.changeRequestNote && (
                          <p className="text-xs text-amber-600 dark:text-amber-400">
                            Moderator Note: {item.changeRequestNote}
                          </p>
                        )}
                        <CompletenessIndicator listing={item} />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleOpenEditListing(item)}
                        className="shrink-0 self-start rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] sm:self-center"
                      >
                        Resolve in Editor
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Notifications, Live Activity Feed & Subtle Cross-Track Driver Card */}
            <div className="space-y-5">
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5">
                <h2 className="mb-3 text-base font-bold text-[var(--ps-text)]">
                  Recent Workspace Notifications
                </h2>
                <div className="space-y-2.5">
                  {notifications.slice(0, 5).map((notif) => (
                    <div
                      key={notif.id}
                      onClick={() => markNotificationRead(notif.id)}
                      className={`cursor-pointer rounded-lg border p-3 transition ${
                        notif.read
                          ? 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50'
                          : 'border-[var(--ps-accent)]/40 bg-[var(--ps-surface-alt)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[var(--ps-text)]">
                          {notif.title}
                        </span>
                        {!notif.read && (
                          <span className="h-2 w-2 rounded-full bg-[var(--ps-accent)]" />
                        )}
                      </div>
                      <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
                        {notif.message}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <ActivityFeed
                userId={effectiveOwnerId}
                title="Recent Activity Feed"
                fallbackItems={notifications.slice(0, 5).map((n) => ({
                  id: n.id,
                  label: `${n.title} — ${n.message}`,
                  timestamp: n.createdAt,
                }))}
              />

              {/* Subtle Cross-Track Driver Card (Hidden if user already holds the driver hat) */}
              {!isStaffMode && !hasDriverHat && (
                <div
                  data-testid="owner-cross-track-driver-card"
                  className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
                      <Truck className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[var(--ps-text)] truncate">
                        Want to drive Pick N Drop too?
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                        Apply for the Driver hat with your vehicle &amp; license.
                      </p>
                    </div>
                  </div>
                  <a
                    href="/onboarding?track=driver"
                    className="inline-flex h-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-bold text-[var(--ps-accent)] hover:border-[var(--ps-accent)]"
                  >
                    Apply →
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MY BUSINESSES & VEHICLES (WITH SUB-SWITCHER) */}
      {(activeTab === 'listings' || activeTab === 'vehicles') && (
        <div className="space-y-4">
          {!isStaffMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setListingsSubView('businesses');
                    setActiveTab('listings');
                  }}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                    listingsSubView === 'businesses' && activeTab !== 'vehicles'
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                  }`}
                >
                  <Building2 className="h-3.5 w-3.5" />
                  <span>Businesses &amp; Storefronts</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setListingsSubView('vehicles');
                    setActiveTab('listings');
                  }}
                  data-testid="owner-listings-subview-vehicles"
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                    listingsSubView === 'vehicles' || activeTab === 'vehicles'
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                  }`}
                >
                  <Car className="h-3.5 w-3.5" />
                  <span>Vehicles &amp; Fleet Schedule</span>
                </button>
              </div>
            </div>
          )}

          {!isStaffMode &&
          (listingsSubView === 'vehicles' || activeTab === 'vehicles') ? (
            <VehicleFleetCalendarManager
              viewMode="both"
              onNotice={(n) =>
                setStatusBanner({
                  type:
                    n.type === 'error'
                      ? 'error'
                      : n.type === 'info'
                        ? 'info'
                        : 'success',
                  text: n.text,
                })
              }
            />
          ) : (
            <OwnerListingsPortfolioPanel
              listings={accessibleListings}
              isLoading={
                isLoadingRemoteListings && accessibleListings.length === 0
              }
              isStaffMode={isStaffMode}
              hasAutoVerifyPlan={hasAutoVerifyPlan}
              canEditListing={(listingId) =>
                !isStaffMode || hasStaffPermission(listingId, 'edit_details')
              }
              onCreateNew={() => handleStartNewListing('business')}
              onPostProperty={() => handleStartNewListing('real_estate')}
              postPropertyBadge={postPropertyBadgeLabel}
              onOpenFeatureSwitchboard={(listing) =>
                setSwitchboardListing(listing)
              }
              onEditListing={handleOpenEditListing}
              onPreviewListing={(listing) => setPreviewListing(listing)}
              onLocateOnMap={onOpenListingOnMap}
              onDuplicateListing={
                !isStaffMode
                  ? (listing) => {
                      const copy = duplicateListing(listing.id);
                      if (copy) {
                        setStatusBanner({
                          type: 'info',
                          text: `Created draft duplicate "${copy.title}".`,
                        });
                      }
                    }
                  : undefined
              }
              onArchiveListing={handleArchiveListingViaSupabase}
              onResubmitListing={handleResubmitListingViaSupabase}
              onDeleteListing={handleDeleteListingViaSupabase}
              onRefresh={loadRemoteListingsNow}
              onNotice={setStatusBanner}
            />
          )}
        </div>
      )}

      {/* TAB 3: BUSINESS PRODUCT CATALOGUES */}
      {activeTab === 'catalogues' && (
        <div className="space-y-5">
          <div className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 md:flex-row md:items-center">
            <div className="flex-1 min-w-0 max-w-md">
              <CustomSelectModal
                label="Select Business Listing to Manage Catalogue"
                value={selectedCatalogueBusiness?.id || ''}
                onChange={(nextId) => setSelectedCatalogueBizId(nextId)}
                placeholder="Choose a business listing"
                options={businessListings.map((b) => ({
                  value: b.id,
                  label: `${b.title} (${b.locality})`,
                  description: `${b.businessDetails?.catalogue.length || 0} Products`,
                }))}
              />
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full md:w-auto">
              <input
                type="text"
                value={catalogueSearch}
                onChange={(e) => setCatalogueSearch(e.target.value)}
                placeholder="Search products..."
                className="w-full sm:w-auto rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs text-[var(--ps-text)]"
              />
              <button
                type="button"
                onClick={() => {
                  if (!selectedCatalogueBusiness) return;
                  if (
                    isStaffMode &&
                    !hasStaffPermission(
                      selectedCatalogueBusiness.id,
                      'manage_catalogue'
                    )
                  ) {
                    setStatusBanner({
                      type: 'error',
                      text: 'Delegated Staff Restriction: Missing "manage_catalogue" permission.',
                    });
                    return;
                  }
                  setEditingProductDirty(false);
                  setEditingProductSubmitted(false);
                  setEditingProductTouched({});
                  setEditingProduct({
                    id: `prod-${Date.now()}`,
                    listingId: selectedCatalogueBusiness.id,
                    name: '',
                    category: 'General Merchandise',
                    price: 450,
                    variants: ['Standard'],
                    availability: 'in_stock',
                    description: '',
                    imageUrl: generateProductImageDataUri(
                      'New Sample Item',
                      'General',
                      450
                    ),
                  });
                }}
                className="inline-flex h-8 sm:h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Product
              </button>
            </div>
          </div>

          {/* Product Grid */}
          <div className="grid grid-cols-1 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredCatalogueProducts.map((prod) => (
              <div
                key={prod.id}
                className="min-w-0 flex flex-col justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-3.5 shadow-xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        {prod.category}
                      </span>
                      <h3 className="mt-0.5 text-sm font-bold text-[var(--ps-text)]">
                        {prod.name}
                      </h3>
                    </div>
                    <span className="font-mono text-sm font-bold text-[var(--ps-accent)]">
                      ₹{prod.price.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-[var(--ps-text-muted)]">
                    {prod.description}
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-[var(--ps-border)] pt-3">
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                      prod.availability === 'in_stock'
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : prod.availability === 'made_to_order'
                          ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300'
                          : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {prod.availability.replace(/_/g, ' ')}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingProductDirty(false);
                        setEditingProductSubmitted(false);
                        setEditingProductTouched({});
                        setEditingProduct({ ...prod });
                      }}
                      className="h-8 rounded-lg border border-[var(--ps-border)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!selectedCatalogueBusiness) return;
                        saveCatalogueProduct(selectedCatalogueBusiness.id, {
                          ...prod,
                          id: `prod-copy-${Date.now()}`,
                          name: `${prod.name} (Copy)`,
                        });
                      }}
                      className="h-8 rounded-lg border border-[var(--ps-border)] px-2.5 text-xs font-semibold text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                    >
                      Duplicate
                    </button>
                    {!isStaffMode && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!selectedCatalogueBusiness) return;
                          void (async () => {
                            const accepted = await confirmDialogAction({
                              title: `Delete "${prod.name}"?`,
                              description: `This removes "${prod.name}" from ${selectedCatalogueBusiness.title}'s product catalogue.`,
                              confirmLabel: 'Delete Product',
                              cancelLabel: 'Cancel',
                              variant: 'danger',
                            });
                            if (!accepted) return;
                            deleteCatalogueProduct(
                              selectedCatalogueBusiness.id,
                              prod.id
                            );
                            setStatusBanner({
                              type: 'info',
                              text: `Removed "${prod.name}" from ${selectedCatalogueBusiness.title}.`,
                            });
                          })();
                        }}
                        className="h-8 rounded-lg border border-rose-500/30 px-2.5 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Product FormModal (v18b) */}
          <FormModal
            isOpen={Boolean(editingProduct && selectedCatalogueBusiness)}
            onClose={() => {
              setEditingProduct(null);
              setEditingProductDirty(false);
              setEditingProductSubmitted(false);
              setEditingProductTouched({});
            }}
            title={
              editingProduct?.name
                ? 'Edit Catalogue Product'
                : 'New Catalogue Product'
            }
            subtitle={
              selectedCatalogueBusiness
                ? `Catalogue item for ${selectedCatalogueBusiness.title}`
                : undefined
            }
            isDirty={editingProductDirty}
            isValid={Boolean(
              editingProduct &&
                editingProduct.name.trim().length > 0 &&
                Number.isFinite(editingProduct.price) &&
                editingProduct.price > 0
            )}
            validationSummary={
              editingProductSubmitted && editingProduct
                ? [
                    ...(!editingProduct.name.trim()
                      ? ['Product name is required.']
                      : []),
                    ...(!Number.isFinite(editingProduct.price) ||
                    editingProduct.price <= 0
                      ? ['Enter a valid INR price greater than ₹0.']
                      : []),
                  ]
                : undefined
            }
            onSubmitAttempt={() => setEditingProductSubmitted(true)}
            submitLabel="Save Product"
            confirmSubmitTitle="Save Catalogue Product?"
            confirmSubmitDescription="Updates this product immediately on your business listing's catalogue."
            maxWidthClassName="max-w-lg"
            hints={[
              'Include clear product names and accurate INR pricing. Changes appear immediately on your listing profile.',
            ]}
            onSubmit={() => {
              if (!editingProduct || !selectedCatalogueBusiness) return;
              if (
                !editingProduct.name.trim() ||
                !Number.isFinite(editingProduct.price) ||
                editingProduct.price <= 0
              ) {
                return;
              }
              saveCatalogueProduct(selectedCatalogueBusiness.id, {
                ...editingProduct,
                name: editingProduct.name.trim(),
                imageUrl: generateProductImageDataUri(
                  editingProduct.name.trim(),
                  editingProduct.category,
                  editingProduct.price
                ),
              });
              setEditingProduct(null);
              setEditingProductDirty(false);
              setEditingProductSubmitted(false);
              setEditingProductTouched({});
              setStatusBanner({
                type: 'success',
                text: `Saved product "${editingProduct.name.trim()}" to ${selectedCatalogueBusiness.title}.`,
              });
            }}
          >
            {editingProduct && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[var(--ps-text-muted)]">
                    Product Name *
                  </label>
                  <input
                    type="text"
                    value={editingProduct.name}
                    onChange={(e) => {
                      setEditingProductDirty(true);
                      setEditingProductTouched((prev) => ({
                        ...prev,
                        name: true,
                      }));
                      setEditingProduct({
                        ...editingProduct,
                        name: e.target.value,
                      });
                    }}
                    onBlur={() =>
                      setEditingProductTouched((prev) => ({
                        ...prev,
                        name: true,
                      }))
                    }
                    placeholder="e.g. Premium Glossy Business Cards (100 pcs)"
                    className="mt-1 h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs sm:text-sm text-[var(--ps-text)]"
                  />
                  {(editingProductSubmitted || editingProductTouched.name) &&
                    !editingProduct.name.trim() && (
                      <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        Product name is required.
                      </p>
                    )}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--ps-text-muted)]">
                      Category
                    </label>
                    <input
                      type="text"
                      value={editingProduct.category}
                      onChange={(e) => {
                        setEditingProductDirty(true);
                        setEditingProduct({
                          ...editingProduct,
                          category: e.target.value,
                        });
                      }}
                      className="mt-1 h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs sm:text-sm text-[var(--ps-text)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--ps-text-muted)]">
                      Price (INR) *
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={editingProduct.price}
                      onChange={(e) => {
                        setEditingProductDirty(true);
                        setEditingProductTouched((prev) => ({
                          ...prev,
                          price: true,
                        }));
                        setEditingProduct({
                          ...editingProduct,
                          price: parseFloat(e.target.value) || 0,
                        });
                      }}
                      onBlur={() =>
                        setEditingProductTouched((prev) => ({
                          ...prev,
                          price: true,
                        }))
                      }
                      className="mt-1 h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs sm:text-sm text-[var(--ps-text)]"
                    />
                    {(editingProductSubmitted || editingProductTouched.price) &&
                      (!Number.isFinite(editingProduct.price) ||
                        editingProduct.price <= 0) && (
                        <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                          Enter a valid price greater than ₹0.
                        </p>
                      )}
                  </div>
                </div>
                <div>
                  <CustomSelectModal
                    label="Availability"
                    value={editingProduct.availability}
                    onChange={(val) => {
                      setEditingProductDirty(true);
                      setEditingProduct({
                        ...editingProduct,
                        availability:
                          val as CatalogueProduct['availability'],
                      });
                    }}
                    options={[
                      { value: 'in_stock', label: 'In Stock' },
                      { value: 'low_stock', label: 'Low Stock' },
                      { value: 'made_to_order', label: 'Made to Order' },
                      { value: 'out_of_stock', label: 'Out of Stock' },
                    ]}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--ps-text-muted)]">
                    Description
                  </label>
                  <textarea
                    rows={3}
                    value={editingProduct.description}
                    onChange={(e) => {
                      setEditingProductDirty(true);
                      setEditingProduct({
                        ...editingProduct,
                        description: e.target.value,
                      });
                    }}
                    className="mt-1 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-sm text-[var(--ps-text)]"
                  />
                </div>
              </div>
            )}
          </FormModal>
        </div>
      )}

      {/* TAB 4 & 5: REVIEWS & ENQUIRIES (UNIFIED WITH SUB-SWITCHER) */}
      {(activeTab === 'reviews' || activeTab === 'enquiries') && (
        <div
          data-testid="owner-reviews-panel-container"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setReviewsSubView('reviews');
                  setActiveTab('reviews');
                }}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === 'reviews' && reviewsSubView === 'reviews'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>Customer Reviews ({ownerReviews.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setReviewsSubView('enquiries');
                  setActiveTab('enquiries');
                }}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === 'enquiries' || reviewsSubView === 'enquiries'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                }`}
              >
                <Inbox className="h-3.5 w-3.5" />
                <span>Enquiry Inbox ({ownerEnquiries.length})</span>
              </button>
            </div>
          </div>

          <OwnerEnquiriesAndReviewsPanel
            view={
              activeTab === 'enquiries' || reviewsSubView === 'enquiries'
                ? 'enquiries'
                : 'reviews'
            }
            listings={accessibleListings}
            fallbackEnquiries={ownerEnquiries}
            fallbackReviews={ownerReviews}
            isStaffMode={isStaffMode}
            canReplyEnquiry={(listingId) =>
              !isStaffMode || hasStaffPermission(listingId, 'reply_enquiries')
            }
            canReplyReview={(listingId) =>
              !isStaffMode ||
              hasStaffPermission(listingId, 'can_reply_reviews') ||
              hasStaffPermission(listingId, 'reply_reviews')
            }
            onReplyLocalEnquiry={handleReplyAndUpdateEnquiry}
            onReplyLocalReview={replyToReview}
            onReportLocalReview={reportReview}
            onNotice={setStatusBanner}
          />
        </div>
      )}

      {/* TAB 6: OWNER ANALYTICS */}
      {activeTab === 'analytics' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
            <div>
              <h2 className="text-base font-bold text-[var(--ps-text)]">
                Portfolio Performance Analytics (Sample Telemetry)
              </h2>
              <p className="text-xs text-[var(--ps-text-muted)]">
                Clear metric definitions: Map Impressions = viewport pin loads • Detail Visits = side card or full page opens • Direction Clicks = route/coordinate copies.
              </p>
            </div>
            <div className="flex gap-1.5">
              {(['7d', '30d', '90d'] as const).map((rng) => (
                <button
                  key={rng}
                  type="button"
                  onClick={() => setAnalyticsRange(rng)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    analyticsRange === rng
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  Last {rng.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <DataTable
            title="Per-Listing Conversion & Engagement"
            data={accessibleListings}
            rowKey={(r) => r.id}
            exportFilename={`owner-analytics-${analyticsRange}`}
            columns={[
              {
                id: 'title',
                header: 'Listing',
                accessor: (r) => r.title,
              },
              {
                id: 'category',
                header: 'Category',
                accessor: (r) => CATEGORY_LABELS[r.category],
              },
              {
                id: 'impressions',
                header: 'Map Impressions',
                accessor: (r) => r.mapImpressionsCount,
                align: 'right',
              },
              {
                id: 'views',
                header: 'Total Views',
                accessor: (r) => r.viewsCount,
                align: 'right',
              },
              {
                id: 'detailVisits',
                header: 'Detail Visits',
                accessor: (r) => r.detailVisitsCount,
                align: 'right',
              },
              {
                id: 'directions',
                header: 'Direction Clicks',
                accessor: (r) => r.directionClicksCount,
                align: 'right',
              },
              {
                id: 'enquiries',
                header: 'Enquiries',
                accessor: (r) => r.enquiriesCount,
                align: 'right',
              },
            ]}
          />
        </div>
      )}

      {/* TAB 7: STAFF & DELEGATED MANAGEMENT */}
      {activeTab === 'staff' && !isStaffMode && (
        <div className="space-y-4">
          {(() => {
            const combinedTargets: Array<{
              id: string;
              title: string;
              vertical: ListingVertical;
              targetType: 'listing' | 'vehicle';
            }> = [
              ...accessibleListings.map((l) => ({
                id: l.id,
                title: l.title,
                vertical: (l.listing_vertical || 'general') as ListingVertical,
                targetType: 'listing' as const,
              })),
              ...ownerFleetVehiclesForStaff.map((v) => ({
                id: v.id,
                title: v.title,
                vertical: 'booking_venue' as ListingVertical,
                targetType: 'vehicle' as const,
              })),
            ];
            const isWaitingForInitialTarget = Boolean(
              initialListingId &&
                !combinedTargets.some((l) => l.id === initialListingId)
            );
            if (
              isLoadingRemoteListings &&
              (combinedTargets.length === 0 || isWaitingForInitialTarget)
            ) {
              return <OwnerSubTabSkeleton />;
            }
            const defaultStaffListingId =
              (staffTabListingId &&
                combinedTargets.some((l) => l.id === staffTabListingId) &&
                staffTabListingId) ||
              (initialListingId &&
                combinedTargets.some((l) => l.id === initialListingId) &&
                initialListingId) ||
              primaryEntitlementListing?.id ||
              combinedTargets[0]?.id ||
              '';
            const targetObj =
              combinedTargets.find((l) => l.id === defaultStaffListingId) ||
              combinedTargets[0];
            return (
              <>
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-[var(--ps-text)]">Select Business or Fleet Vehicle to Manage Team</h2>
                    <p className="text-xs text-[var(--ps-text-muted)]">Invite Station Managers onto standalone vehicles or delegate staff onto business storefronts.</p>
                  </div>
                  <div className="min-w-[260px]">
                    <CustomSelectModal
                      testId="staff-listing-select"
                      value={defaultStaffListingId}
                      onChange={(nextId) => setStaffTabListingId(nextId)}
                      options={combinedTargets.map((l) => ({
                        value: l.id,
                        label:
                          l.targetType === 'vehicle'
                            ? `${l.title} (Fleet Vehicle)`
                            : `${l.title} (${l.vertical.replace(/_/g, ' ')})`,
                        description:
                          l.targetType === 'vehicle'
                            ? 'Station Manager · Boarding Check-In'
                            : 'Business Storefront',
                      }))}
                      placeholder="Select a business or vehicle"
                    />
                  </div>
                </div>
                <StaffDelegationManager
                  listingId={targetObj?.id}
                  targetType={targetObj?.targetType || 'listing'}
                  listingTitle={targetObj?.title}
                  listingVertical={targetObj?.vertical || 'general'}
                  availableListings={combinedTargets}
                  onChangeTargetListingId={(nextId) => setStaffTabListingId(nextId)}
                  onUpgradePlan={() => setActiveTab('plans_trials')}
                />
              </>
            );
          })()}
        </div>
      )}

      {/* TAB: REAL ESTATE DESK (NEVER STRAND IN-FLIGHT ITEMS OR PAY-PER PROPERTIES) */}
      {activeTab === 'real_estate' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <DeskScannerButton
              label="Scan site-visit QR"
              mode="single"
              accept={['site_visit']}
              locked={!canQrCheckinGate}
              testId="owner-site-visit-scan-btn"
            />
          </div>
          {!canRealEstate && (
            <OwnerCapabilityLockCard
              title="Real Estate Plan Slots Locked — Upgrade Plan, Add-On, or Use Pay-Per Pass"
              entitlementLabel="Real Estate Property Slots / Site Visit Queue"
              description="Existing properties and scheduled site visits remain accessible below. Upgrade your Base Plan, stack a +5 Property Slots Add-On, or launch a single-property Pay-Per pass anytime."
              isStaffMode={isStaffMode}
              onUpgradePlan={() => setActiveTab('plans_trials')}
              testId="lock-card-real-estate"
            />
          )}
          <OwnerRealEstateManager
            isStaffMode={isStaffMode}
            listings={accessibleListings.map((l) => ({
              id: l.id,
              title: l.title,
              locality: l.locality,
              hubId: (l as unknown as { hubId?: string | null }).hubId ?? null,
              listing_vertical: l.listing_vertical ?? null,
            }))}
          />
        </div>
      )}

      {/* TAB: POS COUNTER (OWNER & DELEGATED STAFF) */}
      {activeTab === 'pos_counter' && (
        <OwnerPosLauncherPanel
          isStaffMode={isStaffMode}
          operatorName={greetingName}
          ownerId={entitlementOwnerId}
          isSuperAdmin={Boolean(
            entitlements?.is_super_admin_bypass ||
              String(syncedAuthRole || '').toLowerCase() === 'super_admin'
          )}
          onUpgradePlan={() => setActiveTab('plans_trials')}
          initialListingId={
            isStaffMode
              ? activeStaffAssignment?.listingId || initialListingId || null
              : initialListingId || null
          }
          listings={accessibleListings
            .filter(
              (l) =>
                l.category !== 'real_estate' &&
                l.listing_vertical !== 'real_estate' &&
                l.root_key !== 'real_estate'
            )
            .map((l) => ({
              id: l.id,
              title: l.title,
              locality: l.locality,
              hubId: (l as unknown as { hubId?: string | null }).hubId ?? null,
              listingVertical: l.listing_vertical ?? null,
              phone: l.contactPhone ?? null,
              ownerId: l.ownerId ?? null,
            }))}
        />
      )}

      {/* TAB: SHOP & KITCHEN DESK (ALWAYS DISPLAY EXISTING IN-FLIGHT ORDERS) */}
      {(activeTab === 'shop_kitchen' || activeTab === 'marketplace') && (
        <div className="space-y-4">
          {!canShopKitchen && (
            <OwnerCapabilityLockCard
              title="Shop & Food Orders Desk Locked — Existing Orders Accessible"
              entitlementLabel="Shop Basket Checkout / Restaurant Menu Ordering"
              description="Any existing in-flight customer orders remain visible below so customers are never stranded. Upgrade your plan or stack an Add-On at /pricing to accept new online orders."
              isStaffMode={isStaffMode}
              onUpgradePlan={() => setActiveTab('plans_trials')}
              testId="lock-card-shop-kitchen"
            />
          )}
          <OwnerCommerceManager
            isStaffMode={isStaffMode}
            activeListingId={entitlementListingId || undefined}
            listings={accessibleListings.map((l) => ({
              id: l.id,
              title: l.title,
              locality: l.locality,
              hubId: (l as unknown as { hubId?: string | null }).hubId ?? null,
              listing_vertical: l.listing_vertical ?? null,
            }))}
          />
        </div>
      )}

      {/* TAB: BOOKINGS, STAYS & BUS DESK (ALWAYS DISPLAY EXISTING IN-FLIGHT BOOKINGS) */}
      {activeTab === 'bookings_stays' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2" data-testid="owner-desk-scan-toolbar">
            <DeskScannerButton
              label="Scan guest pass"
              accept={['booking_pass', 'event_ticket', 'order_pass']}
              locked={!canQrCheckinGate}
              testId="owner-booking-scan-btn"
            />
            <DeskScannerButton
              label="Event gate"
              mode="event_gate"
              accept={['event_ticket', 'booking_pass']}
              locked={!canQrCheckinGate}
              testId="owner-event-gate-btn"
            />
            <span className="text-[11px] text-[var(--ps-text-muted)]">
              Phones, USB and Bluetooth scanners all work.
            </span>
          </div>
          {!canBookingsStays && (
            <OwnerCapabilityLockCard
              title="Bookings, Stays & Bus Desk Locked — Existing Bookings Accessible"
              entitlementLabel="Booking Slots / Hotel Multi-Room / Bus Seat Matrix"
              description="Existing in-flight reservations and check-ins remain accessible below. Upgrade your plan or stack an Add-On at /pricing to unlock new online slot and stay bookings."
              isStaffMode={isStaffMode}
              onUpgradePlan={() => setActiveTab('plans_trials')}
              testId="lock-card-bookings-stays"
            />
          )}
          <OwnerBookingManager
            isStaffMode={isStaffMode}
            listings={accessibleListings.map((l) => ({
              id: l.id,
              title: l.title,
              locality: l.locality,
              hubId: (l as unknown as { hubId?: string | null }).hubId ?? null,
              listingVertical: l.listing_vertical ?? null,
            }))}
            onNotice={setStatusBanner}
          />
        </div>
      )}

      {/* TAB: PRINT & DIGITAL SUITE (ALWAYS DISPLAY EXISTING IN-FLIGHT PRINT JOBS) */}
      {activeTab === 'print_digital' && (
        <div className="space-y-4">
          {!canPrintDigital && (
            <OwnerCapabilityLockCard
              title="Print & Digital Orders Desk Locked — Existing Jobs Accessible"
              entitlementLabel="Print Online Orders / Custom Digital Suite"
              description="Existing in-flight print orders and handover OTPs remain accessible below. Upgrade your plan at /pricing to receive new online document print orders."
              isStaffMode={isStaffMode}
              onUpgradePlan={() => setActiveTab('plans_trials')}
              testId="lock-card-print-digital"
            />
          )}
          <OwnerPrintManager
            mode={isStaffMode ? 'staff' : 'owner'}
            isStaffMode={isStaffMode}
            listings={accessibleListings.map((l) => ({
              id: l.id,
              title: l.title,
              locality: l.locality,
              hubId: (l as unknown as { hubId?: string | null }).hubId ?? null,
              status: l.status,
              category: l.category,
            }))}
            onNotice={setStatusBanner}
          />
        </div>
      )}

      {/* TAB: OWNER BULLETINS & QUOTA / STAFF SHOP BULLETINS */}
      {activeTab === 'bulletins' && (
        <div className="space-y-4">
          {!canBulletins && (
            <OwnerCapabilityLockCard
              title="Plan Bulletin Quota Locked — Pay-Per Bulletin Pass Available"
              entitlementLabel="Monthly Bulletin Quota"
              description="Publish community bulletins using a single-post Pay-Per pass below, or upgrade your subscription plan for recurring monthly bulletin allowances."
              isStaffMode={isStaffMode}
              onUpgradePlan={() => setActiveTab('plans_trials')}
              testId="lock-card-bulletins"
            />
          )}
          <OwnerBulletinsPanel
            mode={isStaffMode ? 'staff' : 'owner'}
            listings={accessibleListings}
          />
        </div>
      )}

      {/* TAB: PAYMENTS, UPI & PLAN MONETIZATION (OWNER ONLY) */}
      {activeTab === 'plans_trials' && !isStaffMode && (
        <OwnerOverviewAndPlanPanel
          targetOwnerId={entitlementOwnerId}
          activeListingId={entitlementListingId}
          activeBusinessTitle={accessibleListings[0]?.title || null}
          isStaffMode={false}
          highlightedPlanSlug={initialPlanSlug}
          highlightedBillingCycle={initialBillingCycle}
          fallbackCounts={{
            listingsUsed: accessibleListings.length,
            staffUsed: staffDelegations.filter((d) => d.status === 'active')
              .length,
          }}
          viewMode="plans_and_pay_per"
          onNavigateToSection={handleNavigateFromOverview}
          onNotice={setStatusBanner}
        >
          <div className="pt-2">
            <OwnerBulletinsPanel
              mode="owner"
              listings={accessibleListings}
            />
          </div>
        </OwnerOverviewAndPlanPanel>
      )}

      {/* TAB 8: PICK N DROP DISPATCH & FLEET CONSOLE */}
      {activeTab === 'pick_n_drop' &&
        !isStaffMode &&
        (canPndDispatch ? (
          <MediatorDeskRedirectCard
            title="Pick N Drop dispatch runs on the Mediator Desk"
            description="Book deliveries from the Pick N Drop page; Protected UPI settlement, driver dispatch and handover verification are handled by the hub's Dispatch Mediator team."
            href="/explore?mode=pick_n_drop"
            ctaLabel="Book a Pick N Drop delivery"
          />
        ) : (
          <OwnerCapabilityLockCard
            title="Pick N Drop Merchant Dispatch Locked"
            entitlementLabel="Pick N Drop Merchant Dispatch"
            description="Request verified local riders and track Protected UPI dispatch orders once Pick N Drop Dispatch is enabled on your subscription plan."
            isStaffMode={false}
            onUpgradePlan={() => setActiveTab('plans_trials')}
            testId="lock-card-pick-n-drop"
          />
        ))}
      </WorkspaceNavShell>

      {/* RENOVATED 4-STEP HYBRID PERMANENT BUSINESS LISTING EDITOR MODAL */}
      <ListingEditorModal
        isOpen={Boolean(editingListing) || isCreatingModalOpen}
        mode={editingListing && isUuid(editingListing.id) ? 'edit' : 'create'}
        initialListing={editingListing}
        defaultVertical={createModalDefaultVertical}
        isStaffMode={isStaffMode}
        activePlanName={ownerActivePlanName}
        activeAddOns={ownerActiveAddOns}
        usedStorefrontsCount={ownerUsedStorefronts}
        maxStorefrontsCount={ownerMaxStorefronts}
        onClose={() => {
          setEditingListing(null);
          setIsCreatingModalOpen(false);
        }}
        onSaved={async (_savedId, savedStatus) => {
          setEditingListing(null);
          setIsCreatingModalOpen(false);
          try {
            const refreshed = await fetchListings(effectiveOwnerId);
            setSupabaseOwnerListings(refreshed);
            void loadOwnerQuotaSummaryNow();
          } catch {
            // Non-blocking refresh
          }
          setStatusBanner({
            type: 'success',
            text: `Business listing saved (${savedStatus.replace(/_/g, ' ')}) and synced to your workspace.`,
          });
        }}
      />

      {isMounted &&
        isStorefrontCapModalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overscroll-contain"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setIsStorefrontCapModalOpen(false);
              }
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="storefront-cap-dialog-title"
              data-testid="storefront-cap-dialog"
              className="w-full max-w-md rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 shadow-2xl space-y-4 text-[var(--ps-text)]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/12 text-amber-600 dark:text-amber-300">
                    <Lock className="h-5 w-5" />
                  </div>
                  <div className="space-y-1">
                    <h3
                      id="storefront-cap-dialog-title"
                      className="text-sm font-extrabold text-[var(--ps-text)]"
                    >
                      {isCapReservedByDraft
                        ? 'Finish Your Draft First'
                        : 'Storefront Limit Reached'}{' '}
                      ({ownerUsedStorefronts} /{' '}
                      {ownerMaxStorefronts ?? '∞'} used)
                    </h3>
                    {isCapReservedByDraft && firstStorefrontDraft ? (
                      <p
                        className="text-xs font-semibold text-amber-700 dark:text-amber-300 leading-relaxed"
                        data-testid="storefront-cap-draft-note"
                      >
                        Your draft “{firstStorefrontDraft.title || 'Untitled storefront'}” already
                        holds your last storefront slot. Complete and submit it — a second
                        storefront would be refused by your plan.
                      </p>
                    ) : null}
                    <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                      Your active{' '}
                      <strong className="text-[var(--ps-text)]">
                        {ownerActivePlanName}
                      </strong>{' '}
                      covers {ownerMaxStorefronts} active business storefront
                      {ownerMaxStorefronts === 1 ? '' : 's'}. Add an extra slot,
                      upgrade your plan, or stage your next business as a Draft.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsStorefrontCapModalOpen(false)}
                  aria-label="Close quota dialog"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-2">
                {firstStorefrontDraft ? (
                  <button
                    type="button"
                    data-testid="storefront-cap-complete-draft-btn"
                    onClick={() => {
                      setIsStorefrontCapModalOpen(false);
                      handleOpenEditListing(firstStorefrontDraft);
                    }}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-extrabold text-white shadow-xs hover:opacity-95 cursor-pointer"
                  >
                    <span>Complete Your Existing Draft →</span>
                    <ArrowUpRight className="h-4 w-4 shrink-0" />
                  </button>
                ) : null}
                <Link
                  href="/pricing?focus=addons#addons"
                  onClick={() => setIsStorefrontCapModalOpen(false)}
                  data-testid="storefront-cap-stack-addon-link"
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-extrabold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95"
                >
                  <span>Stack +1 Extra Storefront (₹149/mo)</span>
                  <ArrowUpRight className="h-4 w-4 shrink-0" />
                </Link>
                <Link
                  href="/pricing"
                  onClick={() => setIsStorefrontCapModalOpen(false)}
                  data-testid="storefront-cap-upgrade-plan-link"
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                >
                  <span>Upgrade Base Plan → /pricing</span>
                  <Crown className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                </Link>
                <button
                  type="button"
                  data-testid="storefront-cap-save-draft-btn"
                  onClick={() => {
                    setIsStorefrontCapModalOpen(false);
                    setEditingListing(null);
                    setCreateModalDefaultVertical('general');
                    setIsCreatingModalOpen(true);
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                >
                  <span>Save as Draft Only</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* DEDICATED 3-STEP REAL ESTATE PROPERTY WIZARD MODAL */}
      <PropertyEditorModal
        isOpen={Boolean(editingPropertyListing) || isPropertyModalOpen}
        mode={
          editingPropertyListing && isUuid(editingPropertyListing.id)
            ? 'edit'
            : 'create'
        }
        initialListing={editingPropertyListing}
        activePayPerPass={editingPropertyListing ? null : activePayPerPass}
        planPropertySlotsRemaining={planPropertySlotsRemaining}
        onRequestSlotUnlock={() => setIsSlotUnlockCheckoutOpen(true)}
        onClose={() => {
          setEditingPropertyListing(null);
          setIsPropertyModalOpen(false);
          setActivePayPerPass(null);
        }}
        onNavigateToPlans={() => {
          setEditingPropertyListing(null);
          setIsPropertyModalOpen(false);
          setActiveTab('plans_trials');
        }}
        onSaved={async (_savedId, savedStatus) => {
          setEditingPropertyListing(null);
          setIsPropertyModalOpen(false);
          setActivePayPerPass(null);
          void loadPropertySlotSummaryNow();
          try {
            const refreshed = await fetchListings(effectiveOwnerId);
            setSupabaseOwnerListings(refreshed);
          } catch {
            // Non-blocking refresh
          }
          setStatusBanner({
            type: 'success',
            text: `Property saved (${savedStatus.replace(/_/g, ' ')}) and synced to your workspace.`,
          });
        }}
      />

      {/* v40-N1: Slot-first Pay-Per Property Pass checkout (no property needed yet) */}
      {isSlotUnlockCheckoutOpen ? (
        <PayPerCheckoutModal
          open={isSlotUnlockCheckoutOpen}
          mode="property_slot_unlock"
          moduleKey="real_estate_sale"
          targetTable="listings"
          onClose={() => setIsSlotUnlockCheckoutOpen(false)}
          onSuccess={(payload) => {
            void loadPropertySlotSummaryNow();
            const pass = payload.pass;
            if (pass && pass.pass_status === 'available') {
              // Payment confirmed immediately → open the editor bound to the pass.
              setEditingPropertyListing(null);
              setActivePayPerPass(pass);
              setIsPropertyModalOpen(true);
              return;
            }
            setStatusBanner({
              type: 'success',
              text: 'Payment submitted. We will notify you once it is verified — then tap Post Property to fill in your listing.',
            });
          }}
        />
      ) : null}

      {isMounted &&
        isPassStatusSheetOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex items-end justify-center bg-black/60 p-0 backdrop-blur-xs sm:items-center sm:p-4 overscroll-contain"
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsPassStatusSheetOpen(false);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="pass-status-sheet-title"
              data-testid="property-pass-status-sheet"
              className="max-h-[85vh] w-full max-w-md space-y-4 overflow-y-auto overscroll-contain rounded-t-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 text-[var(--ps-text)] shadow-2xl sm:rounded-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300">
                    <Clock className="h-5 w-5" />
                  </div>
                  <div className="space-y-1">
                    <h3 id="pass-status-sheet-title" className="text-sm font-extrabold">
                      Your payment is being verified
                    </h3>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      We check each payment by hand. Once it is confirmed, your Property Pass unlocks and you can post your property.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setIsPassStatusSheetOpen(false)}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <ul className="space-y-2">
                {pendingPayPerPasses.map((pass) => (
                  <li
                    key={pass.id}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">
                        {PROPERTY_PASS_DEAL_LABELS[pass.limits.deal_type]} · {pass.limits.duration_days} days
                      </span>
                      <span className="font-extrabold">₹{pass.amount_inr.toLocaleString('en-IN')}</span>
                    </div>
                    <div className="mt-1 text-[var(--ps-text-muted)]">
                      {pass.payment_method === 'upi'
                        ? `UPI reference: ${pass.upi_utr_ref || '—'}`
                        : 'Paying at the hub counter'}
                      {' · '}Sent {new Date(pass.created_at).toLocaleDateString('en-IN')}
                    </div>
                  </li>
                ))}
              </ul>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setIsPassStatusSheetOpen(false)}
                  className="inline-flex h-9 min-h-[44px] sm:min-h-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  data-testid="pass-status-buy-another-btn"
                  onClick={() => {
                    setIsPassStatusSheetOpen(false);
                    setIsSlotUnlockCheckoutOpen(true);
                  }}
                  className="inline-flex h-9 min-h-[44px] sm:min-h-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-3 text-xs font-bold text-[var(--btn-primary-fg)] cursor-pointer"
                >
                  <Ticket className="h-3.5 w-3.5" />
                  Buy Another Pass
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* QUICK FEATURE SWITCHBOARD MODAL FOR PERMANENT BUSINESS CARDS */}
      <ListingFeatureSwitchboardModal
        isOpen={Boolean(switchboardListing)}
        listing={switchboardListing}
        onClose={() => setSwitchboardListing(null)}
        onOpenFullSetup={(targetListing) => {
          setSwitchboardListing(null);
          handleOpenEditListing(targetListing);
        }}
        onNavigateToPlans={() => {
          setSwitchboardListing(null);
          setActiveTab('plans_trials');
        }}
        onSaved={async () => {
          try {
            const refreshed = await fetchListings(effectiveOwnerId);
            setSupabaseOwnerListings(refreshed);
          } catch {
            // Non-blocking refresh
          }
          setStatusBanner({
            type: 'success',
            text: 'Hybrid feature switchboard saved immediately.',
          });
        }}
      />

      <ConsoleLivePreviewModal
        target={
          previewListing
            ? {
                kind: 'listing',
                listing: previewListing,
                isDraft: previewListing.status !== 'published',
                subtitle: previewListing.title,
              }
            : null
        }
        onClose={() => setPreviewListing(null)}
      />

      {confirmDialogNode}
    </div>
  );
}
