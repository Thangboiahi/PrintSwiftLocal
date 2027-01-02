'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Compass,
  ExternalLink,
  Home,
  Inbox,
  LogOut,
  MapPin,
  MessageSquare,
  Package,
  Printer,
  Receipt,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { useAppStore, useAuth } from '@/lib/store';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { ActionMenuDropdown } from '@/components/ui/ActionMenuDropdown';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { isUuid } from '@/lib/payments/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  mapRowToListing,
  type SupabaseListingRow,
} from '@/lib/supabase/listings';
import type { CatalogueProduct, Listing } from '@/lib/types';
import {
  fetchMyPendingStaffInvites,
  leaveStaffAssignment,
  normalizePermissionsJson,
  parseStaffScopes,
  respondToStaffInvite,
  STAFF_INVITES_CHANGED_EVENT,
  type PendingStaffInvite,
  type StaffPermissionsJson,
} from '@/lib/supabase/delegations';
import { useEffectiveEntitlements } from '@/lib/subscriptions/useEffectiveEntitlements';
import {
  WorkspaceNavShell,
  type WorkspaceNavGroup,
} from '@/components/workspaces/shared/WorkspaceNavShell';
import { OwnerEnquiriesAndReviewsPanel } from '@/components/workspaces/shared/OwnerEnquiriesAndReviewsPanel';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { EventGateVolunteerManager } from '@/components/events/EventGateVolunteerManager';
import { PartnerVehiclesBoard } from '@/components/vehicles/PartnerVehiclesBoard';
import { MyAssignedTripsDesk } from '@/components/workspaces/staff/MyAssignedTripsDesk';

const StaffSubTabSkeleton = () => (
  <div className="space-y-3 py-2">
    <div className="dd-shimmer h-20 w-full rounded-2xl border border-[var(--ps-border)]" />
    <div className="dd-shimmer h-56 w-full rounded-2xl border border-[var(--ps-border)]" />
  </div>
);

const ShopSkuQuickCheck = dynamic(
  () => import('@/components/scanner/ShopSkuTools').then((m) => m.ShopSkuQuickCheck),
  { ssr: false }
);
const DeskScannerButton = dynamic(
  () => import('@/components/scanner/DeskScannerButton').then((m) => m.DeskScannerButton),
  { ssr: false }
);
const OwnerRealEstateManager = dynamic(
  () =>
    import('./real-estate/OwnerRealEstateManager').then(
      (m) => m.OwnerRealEstateManager
    ),
  { ssr: false, loading: StaffSubTabSkeleton }
);
const OwnerCommerceManager = dynamic(
  () =>
    import('./commerce/OwnerCommerceManager').then(
      (m) => m.OwnerCommerceManager
    ),
  { ssr: false, loading: StaffSubTabSkeleton }
);
const OwnerBookingManager = dynamic(
  () =>
    import('./bookings/OwnerBookingManager').then((m) => m.OwnerBookingManager),
  { ssr: false, loading: StaffSubTabSkeleton }
);
const OwnerBusRoutesManager = dynamic(
  () =>
    import('./bookings/OwnerBusRoutesManager').then(
      (m) => m.OwnerBusRoutesManager
    ),
  { ssr: false, loading: StaffSubTabSkeleton }
);
const OwnerPrintManager = dynamic(
  () => import('./print/OwnerPrintManager').then((m) => m.OwnerPrintManager),
  { ssr: false, loading: StaffSubTabSkeleton }
);
const OwnerPosLauncherPanel = dynamic(
  () =>
    import('./pos/OwnerPosLauncherPanel').then((m) => m.OwnerPosLauncherPanel),
  { ssr: false, loading: StaffSubTabSkeleton }
);

export interface StaffWorkspaceProps {
  onOpenListingOnMap: (listingId: string) => void;
  initialDraftListing?: Listing | null;
  onClearInitialDraftListing?: () => void;
}

type StaffDeskTabId =
  | 'overview'
  | 'enquiries_reviews'
  | 'shop_kitchen'
  | 'quick_stock'
  | 'print_queue'
  | 'bookings_checkin'
  | 'property_visits'
  | 'counter_pos';

interface ActiveStaffAssignment {
  delegationId: string;
  listingId: string;
  vehicleListingId?: string | null;
  targetType?: 'listing' | 'vehicle';
  listingTitle: string;
  listingLocality: string;
  listingVertical: string;
  listingHubId: string | null;
  listingPhone: string | null;
  ownerId: string | null;
  ownerName: string;
  ownerPlanName: string;
  delegationStatus: string;
  isParentClosed: boolean;
  isParentPlanExpired: boolean;
  permissions: StaffPermissionsJson;
  verticalScopes: string[];
  listingObj: Listing | null;
}

const SCOPE_LABELS: Record<string, string> = {
  enquiries: 'Enquiries & Callback Desk',
  kitchen_shop_stock: 'Shop & Kitchen Orders + Stock',
  print_queue: 'Print & Digital Queue',
  booking_checkin: 'Bookings & Check-In OTP Desk',
  property_visits: 'Property Site Visits',
  pos_counter: 'Counter POS',
};

const PERMISSION_LABELS: Record<string, string> = {
  can_edit_details: 'Edit Details',
  can_manage_media: 'Manage Media',
  can_manage_catalogue: 'Quick Stock & Menu Toggle',
  can_reply_enquiries: 'Reply Enquiries',
  can_reply_reviews: 'Reply Reviews',
  can_view_analytics: 'View Analytics',
};

export function StaffWorkspace({ onOpenListingOnMap }: StaffWorkspaceProps) {
  const { user: syncedAuthUser } = useAuth();
  const {
    listings: storeListings,
    enquiries: storeEnquiries,
    reviews: storeReviews,
    replyToEnquiry,
    replyToReview,
    reportReview,
    saveCatalogueProduct,
  } = useAppStore();

  const { confirm: confirmDialogAction, dialog: confirmDialogModal } =
    useConfirmDialogState();
  const setToastBanner = useToastNotice();

  const [pendingInvites, setPendingInvites] = useState<PendingStaffInvite[]>([]);
  const [respondingInviteId, setRespondingInviteId] = useState<string | null>(
    null
  );
  const [assignments, setAssignments] = useState<ActiveStaffAssignment[]>([]);
  const [selectedListingId, setSelectedListingId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<StaffDeskTabId>(() => {
    if (typeof window === 'undefined') return 'overview';
    const qp = new URLSearchParams(window.location.search).get('tab');
    if (qp === 'real_estate' || qp === 'property_visits') return 'property_visits';
    if (qp === 'shop_kitchen' || qp === 'print_queue' || qp === 'bookings_checkin') {
      return qp;
    }
    return 'overview';
  });
  const [staffRealEstateListings, setStaffRealEstateListings] = useState<
    Array<{
      id: string;
      title: string;
      locality: string;
      hubId?: string | null;
      listing_vertical?: string | null;
    }>
  >([]);
  const [enquiriesSubView, setEnquiriesSubView] = useState<
    'enquiries' | 'reviews'
  >('enquiries');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLeaving, setIsLeaving] = useState<boolean>(false);

  const authUserId = syncedAuthUser?.id || null;
  const authUserMeta = (syncedAuthUser?.user_metadata || {}) as Record<
    string,
    unknown
  >;
  const greetingName =
    String(authUserMeta.full_name || authUserMeta.name || '').trim() ||
    (syncedAuthUser?.email ? syncedAuthUser.email.split('@')[0] : '') ||
    'Team Member';

  const loadStaffWorkspaceData = useCallback(async () => {
    if (!authUserId || !isUuid(authUserId) || !isSupabaseConfigured()) {
      setPendingInvites([]);
      setAssignments([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      // 1. Load Pending Two-Way Consent Invitations (status IN ('pending', 'pending_acceptance'))
      const [rpcInvites, directPendingRes, activeDelRes] = await Promise.all([
        fetchMyPendingStaffInvites().catch(() => []),
        supabase
          .from('staff_delegations')
          .select(
            'id, listing_id, vehicle_listing_id, status, permissions, vertical_scopes, granted_at, listings:listing_id(id, title, owner_id, listing_vertical), vehicle_listings:vehicle_listing_id(id, title, owner_id, stand_locality, origin_hub_id)'
          )
          .eq('staff_id', authUserId)
          .in('status', ['pending', 'pending_acceptance'])
          .order('granted_at', { ascending: false }),
        supabase
          .from('staff_delegations')
          .select(
            'id, listing_id, vehicle_listing_id, status, permissions, vertical_scopes, granted_at, listings:listing_id(*), vehicle_listings:vehicle_listing_id(*)'
          )
          .eq('staff_id', authUserId)
          .in('status', [
            'active',
            'suspended_parent_closed',
            'paused_plan_expired',
          ])
          .order('granted_at', { ascending: false }),
      ]);

      const mergedInvitesMap = new Map<string, PendingStaffInvite>();
      for (const inv of rpcInvites) {
        mergedInvitesMap.set(inv.id, inv);
      }

      if (Array.isArray(directPendingRes.data)) {
        for (const raw of directPendingRes.data as Array<
          Record<string, unknown>
        >) {
          const id = String(raw.id || '');
          if (!id || mergedInvitesMap.has(id)) continue;
          const joinedListing = Array.isArray(raw.listings)
            ? (raw.listings[0] as Record<string, unknown> | undefined)
            : (raw.listings as Record<string, unknown> | null);
          const joinedVehicle = Array.isArray(raw.vehicle_listings)
            ? (raw.vehicle_listings[0] as Record<string, unknown> | undefined)
            : (raw.vehicle_listings as Record<string, unknown> | null);
          const scopes = parseStaffScopes(raw.vertical_scopes) ?? [];
          mergedInvitesMap.set(id, {
            id,
            listing_id: raw.listing_id ? String(raw.listing_id) : null,
            vehicle_listing_id: raw.vehicle_listing_id
              ? String(raw.vehicle_listing_id)
              : null,
            listing_title: String(
              joinedListing?.title ||
                joinedVehicle?.title ||
                'Assigned Business / Vehicle'
            ),
            listing_vertical: joinedListing?.listing_vertical
              ? String(joinedListing.listing_vertical)
              : joinedVehicle
                ? 'vehicle_fleet'
                : null,
            owner_name: joinedVehicle ? 'Fleet Operator' : 'Business Owner',
            vertical_scopes: scopes,
            invited_at: raw.granted_at ? String(raw.granted_at) : null,
          });
        }
      }
      setPendingInvites(Array.from(mergedInvitesMap.values()));

      // 2. Hydrate Active & Parent-Paused Assignments (Never include unaccepted 'pending' rows here)
      const rawActiveRows = Array.isArray(activeDelRes.data)
        ? (activeDelRes.data as Array<Record<string, unknown>>)
        : [];

      const ownerIds = Array.from(
        new Set(
          rawActiveRows
            .map((r) => {
              const l = Array.isArray(r.listings)
                ? (r.listings[0] as Record<string, unknown> | undefined)
                : (r.listings as Record<string, unknown> | null);
              const vl = Array.isArray(r.vehicle_listings)
                ? (r.vehicle_listings[0] as Record<string, unknown> | undefined)
                : (r.vehicle_listings as Record<string, unknown> | null);
              return l?.owner_id
                ? String(l.owner_id)
                : vl?.owner_id
                  ? String(vl.owner_id)
                  : '';
            })
            .filter((oid) => isUuid(oid))
        )
      );

      const ownerProfileMap = new Map<
        string,
        { name: string; planName: string; planExpired: boolean }
      >();

      if (ownerIds.length > 0) {
        const [profilesRes, subsRes] = await Promise.all([
          supabase
            .from('profiles')
            .select('id, full_name, username')
            .in('id', ownerIds),
          supabase
            .from('user_subscriptions')
            .select(
              'user_id, status, expires_at, subscription_plans:plan_id(name)'
            )
            .in('user_id', ownerIds)
            .order('expires_at', { ascending: false }),
        ]);

        if (Array.isArray(profilesRes.data)) {
          for (const p of profilesRes.data as Array<Record<string, unknown>>) {
            const pid = String(p.id || '');
            if (!pid) continue;
            ownerProfileMap.set(pid, {
              name: String(
                p.full_name || p.username || 'Business Owner'
              ).trim(),
              planName: 'Starter Free Plan',
              planExpired: false,
            });
          }
        }

        if (Array.isArray(subsRes.data)) {
          const seenOwners = new Set<string>();
          for (const s of subsRes.data as Array<Record<string, unknown>>) {
            const uid = String(s.user_id || '');
            if (!uid || seenOwners.has(uid)) continue;
            seenOwners.add(uid);
            const planJoin = Array.isArray(s.subscription_plans)
              ? (s.subscription_plans[0] as { name?: string } | undefined)
              : (s.subscription_plans as { name?: string } | null);
            const st = String(s.status || '').toLowerCase();
            const expMs = s.expires_at ? Date.parse(String(s.expires_at)) : NaN;
            const isExpired =
              st === 'expired' ||
              (Number.isFinite(expMs) && expMs <= Date.now());
            const existing = ownerProfileMap.get(uid) || {
              name: 'Business Owner',
              planName: 'Starter Free Plan',
              planExpired: false,
            };
            ownerProfileMap.set(uid, {
              ...existing,
              planName: planJoin?.name
                ? String(planJoin.name)
                : existing.planName,
              planExpired: isExpired && st !== 'active',
            });
          }
        }
      }

      const mappedAssignments: ActiveStaffAssignment[] = [];
      for (const row of rawActiveRows) {
        const joinedListing = Array.isArray(row.listings)
          ? (row.listings[0] as SupabaseListingRow | undefined)
          : (row.listings as SupabaseListingRow | null);
        const joinedVehicle = Array.isArray(row.vehicle_listings)
          ? (row.vehicle_listings[0] as Record<string, unknown> | undefined)
          : (row.vehicle_listings as Record<string, unknown> | null);
        const vehicleListingId = row.vehicle_listing_id
          ? String(row.vehicle_listing_id)
          : joinedVehicle?.id
            ? String(joinedVehicle.id)
            : null;
        const listingId = String(
          row.listing_id || joinedListing?.id || vehicleListingId || ''
        ).trim();
        if (!listingId) continue;

        const isVehicleTarget = Boolean(vehicleListingId && !row.listing_id && !joinedListing?.id);

        const mappedListing = joinedListing
          ? mapRowToListing(joinedListing)
          : !isVehicleTarget
            ? storeListings.find((l) => l.id === listingId) || null
            : null;

        const rawListingRec = (joinedListing || {}) as unknown as Record<
          string,
          unknown
        >;
        const ownerId = rawListingRec.owner_id
          ? String(rawListingRec.owner_id)
          : joinedVehicle?.owner_id
            ? String(joinedVehicle.owner_id)
            : mappedListing?.ownerId || null;
        const ownerMeta = ownerId ? ownerProfileMap.get(ownerId) : undefined;
        const delStatus = String(row.status || 'active');
        const isTemporarilyClosed =
          isVehicleTarget
            ? joinedVehicle?.is_active === false || delStatus === 'suspended_parent_closed'
            : Boolean(rawListingRec.is_temporarily_closed) ||
              delStatus === 'suspended_parent_closed' ||
              String(rawListingRec.availability_status || '') ===
                'temporarily_closed';
        const isPlanExpired =
          delStatus === 'paused_plan_expired' ||
          Boolean(ownerMeta?.planExpired);

        const perms = normalizePermissionsJson(row.permissions);
        const scopes = parseStaffScopes(row.vertical_scopes) ?? (isVehicleTarget ? ['booking_checkin'] : ['enquiries']);

        mappedAssignments.push({
          delegationId: String(row.id || ''),
          listingId,
          vehicleListingId,
          targetType: isVehicleTarget ? 'vehicle' : 'listing',
          listingTitle: isVehicleTarget
            ? String(joinedVehicle?.title || 'Assigned Fleet Vehicle')
            : mappedListing?.title ||
              String(rawListingRec.title || 'Assigned Business'),
          listingLocality: isVehicleTarget
            ? String(joinedVehicle?.stand_locality || 'Churachandpur')
            : mappedListing?.locality ||
              String(rawListingRec.locality || 'Churachandpur'),
          listingVertical: isVehicleTarget
            ? 'vehicle_fleet'
            : mappedListing?.listing_vertical ||
              String(rawListingRec.listing_vertical || 'general'),
          listingHubId: isVehicleTarget
            ? joinedVehicle?.origin_hub_id
              ? String(joinedVehicle.origin_hub_id)
              : null
            : rawListingRec.hub_id
              ? String(rawListingRec.hub_id)
              : null,
          listingPhone: mappedListing?.contactPhone || null,
          ownerId,
          ownerName: ownerMeta?.name || 'Business Owner',
          ownerPlanName: ownerMeta?.planName || 'Active Business Plan',
          delegationStatus: delStatus,
          isParentClosed: isTemporarilyClosed,
          isParentPlanExpired: isPlanExpired,
          permissions: perms,
          verticalScopes: scopes,
          listingObj: mappedListing,
        });
      }

      setAssignments(mappedAssignments);
      setSelectedListingId((prev) => {
        if (prev && mappedAssignments.some((a) => a.listingId === prev)) {
          return prev;
        }
        return mappedAssignments[0]?.listingId || '';
      });
    } catch (err) {
      setToastBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to load delegated staff assignments.',
      });
    } finally {
      setIsLoading(false);
    }
  }, [authUserId, storeListings, setToastBanner]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadStaffWorkspaceData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadStaffWorkspaceData]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleRefresh = () => {
      void loadStaffWorkspaceData();
    };
    window.addEventListener(STAFF_INVITES_CHANGED_EVENT, handleRefresh);
    return () =>
      window.removeEventListener(STAFF_INVITES_CHANGED_EVENT, handleRefresh);
  }, [loadStaffWorkspaceData]);

  const activeAssignment = useMemo(
    () =>
      assignments.find((a) => a.listingId === selectedListingId) ||
      assignments[0] ||
      null,
    [assignments, selectedListingId]
  );

  // Parent owner's effective entitlements for the active business
  const { entitlements: ownerEntitlements, can: ownerCan } =
    useEffectiveEntitlements(
      activeAssignment?.ownerId || null,
      activeAssignment?.listingId || null
    );

  // Evaluate strictly permission-scoped & owner-plan-unlocked desks
  const permittedDesks = useMemo(() => {
    if (!activeAssignment) {
      return {
        canEnquiriesReviews: false,
        canShopKitchen: false,
        canQuickStock: false,
        canPrintQueue: false,
        canBookingsCheckin: false,
        canPropertyVisits: false,
        canCounterPos: false,
      };
    }

    const p = activeAssignment.permissions;
    const scopes = activeAssignment.verticalScopes;
    const v = activeAssignment.listingVertical;
    const entAny = (ownerEntitlements ?? {}) as unknown as Record<
      string,
      unknown
    >;

    const canEnquiriesReviews = Boolean(
      p.can_reply_enquiries ||
        p.can_reply_reviews ||
        scopes.includes('enquiries')
    );

    const ownerAllowsCommerce = Boolean(
      ownerEntitlements?.is_super_admin_bypass ||
        ownerCan('shop_basket_checkout') ||
        ownerCan('restaurant_menu_ordering') ||
        v === 'shop_catalogue' ||
        v === 'restaurant_food'
    );
    const canShopKitchen =
      ownerAllowsCommerce &&
      Boolean(p.can_manage_catalogue || scopes.includes('kitchen_shop_stock'));

    const canQuickStock = Boolean(
      p.can_manage_catalogue || scopes.includes('kitchen_shop_stock')
    );

    const ownerAllowsPrint = Boolean(
      ownerEntitlements?.is_super_admin_bypass ||
        ownerCan('print_online_orders') ||
        v === 'print_digital'
    );
    const canPrintQueue = ownerAllowsPrint && scopes.includes('print_queue');

    const ownerAllowsBookings = Boolean(
      ownerEntitlements?.is_super_admin_bypass ||
        ownerCan('booking_slots') ||
        ownerCan('hotel_multi_room') ||
        ownerCan('restaurant_table_booking') ||
        v === 'booking_venue' ||
        v === 'hotel_stay' ||
        v === 'vehicle_fleet'
    );
    const canBookingsCheckin =
      ownerAllowsBookings && (scopes.includes('booking_checkin') || v === 'vehicle_fleet');

    const canPropertyVisits = Boolean(
      scopes.includes('property_visits') ||
        scopes.includes('visit_desk') ||
        v === 'real_estate'
    );

    const ownerAllowsPos = Boolean(
      ownerEntitlements?.is_super_admin_bypass ||
        ownerCan('counter_qr_posters') ||
        entAny.can_use_pos === true ||
        entAny.allow_pos === true ||
        entAny.pos_enabled === true ||
        v === 'shop_catalogue' ||
        v === 'restaurant_food' ||
        v === 'print_digital'
    );
    const canCounterPos =
      ownerAllowsPos &&
      Boolean(
        p.can_manage_catalogue ||
          scopes.includes('kitchen_shop_stock') ||
          scopes.includes('print_queue') ||
          scopes.includes('pos_counter')
      );

    return {
      canEnquiriesReviews,
      canShopKitchen,
      canQuickStock,
      canPrintQueue,
      canBookingsCheckin,
      canPropertyVisits,
      canCounterPos,
    };
  }, [activeAssignment, ownerEntitlements, ownerCan]);

  useEffect(() => {
    const ownerId = activeAssignment?.ownerId;
    if (!ownerId || !permittedDesks.canPropertyVisits || !isSupabaseConfigured()) {
      setStaffRealEstateListings([]);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const { data } = await supabase
          .from('listings')
          .select('id, title, locality, hub_id, listing_vertical')
          .eq('owner_id', ownerId)
          .order('created_at', { ascending: false });
        if (!active || !Array.isArray(data)) return;
        const rows = (data as Array<Record<string, unknown>>).map((r) => ({
          id: String(r.id),
          title: String(r.title || 'Property'),
          locality: String(r.locality || 'Churachandpur'),
          hubId: r.hub_id ? String(r.hub_id) : null,
          listing_vertical: r.listing_vertical ? String(r.listing_vertical) : null,
        }));
        const realEstateOnly = rows.filter((r) => r.listing_vertical === 'real_estate');
        setStaffRealEstateListings(realEstateOnly.length > 0 ? realEstateOnly : rows);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      active = false;
    };
  }, [activeAssignment?.ownerId, permittedDesks.canPropertyVisits]);

  const navGroups = useMemo<WorkspaceNavGroup[]>(() => {
    const operationalItems: WorkspaceNavGroup['items'] = [];

    if (permittedDesks.canEnquiriesReviews) {
      operationalItems.push({
        id: 'enquiries_reviews',
        label: 'Enquiries & Reviews',
        shortLabel: 'Enquiries',
        icon: Inbox,
      });
    }
    if (permittedDesks.canShopKitchen) {
      operationalItems.push({
        id: 'shop_kitchen',
        label: 'Shop & Kitchen Orders',
        shortLabel: 'Orders',
        icon: ShoppingBag,
      });
    }
    if (permittedDesks.canQuickStock) {
      operationalItems.push({
        id: 'quick_stock',
        label: 'Quick Stock & Menu Toggle',
        shortLabel: 'Stock Toggle',
        icon: Package,
      });
    }
    if (permittedDesks.canPrintQueue) {
      operationalItems.push({
        id: 'print_queue',
        label: 'Print & Digital Queue',
        shortLabel: 'Print Queue',
        icon: Printer,
      });
    }
    if (permittedDesks.canBookingsCheckin) {
      operationalItems.push({
        id: 'bookings_checkin',
        label: 'Bookings & Check-In',
        shortLabel: 'Check-In',
        icon: Calendar,
      });
    }
    if (permittedDesks.canPropertyVisits) {
      operationalItems.push({
        id: 'property_visits',
        label: 'Property Site Visits',
        shortLabel: 'Site Visits',
        icon: Home,
      });
    }
    if (permittedDesks.canCounterPos) {
      operationalItems.push({
        id: 'counter_pos',
        label: 'Counter POS',
        shortLabel: 'Counter POS',
        icon: Receipt,
      });
    }

    const groups: WorkspaceNavGroup[] = [
      {
        id: 'group_staff_assignment',
        label: 'My Assignment',
        shortLabel: 'Assignment',
        icon: Compass,
        items: [
          {
            id: 'overview',
            label: 'Staff Desk Overview',
            shortLabel: 'Overview',
            icon: Compass,
            badge:
              pendingInvites.length > 0 ? pendingInvites.length : undefined,
          },
        ],
      },
    ];

    if (operationalItems.length > 0) {
      groups.push({
        id: 'group_staff_desks',
        label: 'Permitted Operational Desks',
        shortLabel: 'Desks',
        icon: ShoppingBag,
        items: operationalItems,
      });
    }

    return groups;
  }, [permittedDesks, pendingInvites.length]);

  const resolvedActiveTab = useMemo<StaffDeskTabId>(() => {
    const allowedIds = new Set<StaffDeskTabId>(['overview']);
    if (permittedDesks.canEnquiriesReviews)
      allowedIds.add('enquiries_reviews');
    if (permittedDesks.canShopKitchen) allowedIds.add('shop_kitchen');
    if (permittedDesks.canQuickStock) allowedIds.add('quick_stock');
    if (permittedDesks.canPrintQueue) allowedIds.add('print_queue');
    if (permittedDesks.canBookingsCheckin) allowedIds.add('bookings_checkin');
    if (permittedDesks.canPropertyVisits) allowedIds.add('property_visits');
    if (permittedDesks.canCounterPos) allowedIds.add('counter_pos');
    return allowedIds.has(activeTab) ? activeTab : 'overview';
  }, [activeTab, permittedDesks]);

  const handleRespondToInvite = async (
    invite: PendingStaffInvite,
    action: 'accept' | 'decline'
  ) => {
    setRespondingInviteId(invite.id);
    try {
      const result = await respondToStaffInvite(invite.id, action);
      setToastBanner({
        type: action === 'accept' ? 'success' : 'info',
        text:
          action === 'accept'
            ? `Accepted staff invitation for ${result.listing_title || invite.listing_title}. Operational desks are now unlocked.`
            : `Declined staff invitation for ${invite.listing_title}.`,
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(STAFF_INVITES_CHANGED_EVENT));
      }
      emitBadgesRefresh();
      await loadStaffWorkspaceData();
    } catch (err) {
      setToastBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not respond to staff invitation.',
      });
    } finally {
      setRespondingInviteId(null);
    }
  };

  const handleLeaveCurrentBusiness = async () => {
    if (!activeAssignment) return;
    const confirmed = await confirmDialogAction({
      title: `Leave "${activeAssignment.listingTitle}"?`,
      description: `You will immediately lose delegated staff access to "${activeAssignment.listingTitle}". The business owner (${activeAssignment.ownerName}) will be notified and their staff seat will be freed.`,
      confirmLabel: 'Leave This Business',
      cancelLabel: 'Stay Assigned',
      variant: 'danger',
    });
    if (!confirmed) return;

    setIsLeaving(true);
    try {
      await leaveStaffAssignment(activeAssignment.delegationId);
      setToastBanner({
        type: 'info',
        text: `You have left ${activeAssignment.listingTitle}. The owner has been notified.`,
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(STAFF_INVITES_CHANGED_EVENT));
      }
      emitBadgesRefresh();
      await loadStaffWorkspaceData();
      setActiveTab('overview');
    } catch (err) {
      setToastBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to leave this business assignment right now.',
      });
    } finally {
      setIsLeaving(false);
    }
  };

  const scopedListingsForDesk = useMemo<Listing[]>(() => {
    if (!activeAssignment) return [];
    if (activeAssignment.listingObj) return [activeAssignment.listingObj];
    const fromStore = storeListings.find(
      (l) => l.id === activeAssignment.listingId
    );
    return fromStore ? [fromStore] : [];
  }, [activeAssignment, storeListings]);

  const scopedEnquiries = useMemo(
    () =>
      activeAssignment
        ? storeEnquiries.filter(
            (e) => e.listingId === activeAssignment.listingId
          )
        : [],
    [activeAssignment, storeEnquiries]
  );

  const scopedReviews = useMemo(
    () =>
      activeAssignment
        ? storeReviews.filter(
            (r) => r.listingId === activeAssignment.listingId
          )
        : [],
    [activeAssignment, storeReviews]
  );

  const activeInheritedPlanLabel = useMemo(() => {
    const entAny = (ownerEntitlements ?? {}) as unknown as Record<
      string,
      unknown
    >;
    if (typeof entAny.plan_name === 'string' && entAny.plan_name.trim()) {
      return entAny.plan_name.trim();
    }
    return activeAssignment?.ownerPlanName || 'Active Business Plan';
  }, [ownerEntitlements, activeAssignment]);

  return (
    <div
      data-testid="staff-desk-console"
      className="w-full max-w-full overflow-x-hidden space-y-5"
    >
      {/* Sleek v40 Staff Desk Header + Assigned Business Switcher + Owner-Plan Inheritance Strip */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                <UserCheck className="h-3.5 w-3.5" />
                <span>Delegated Staff Desk</span>
              </span>
              {activeAssignment && (
                <span
                  data-testid="staff-owner-plan-inheritance-pill"
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-300"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Operating under {activeAssignment.listingTitle}&apos;s{' '}
                    {activeInheritedPlanLabel}
                  </span>
                </span>
              )}
            </div>
            <h1 className="text-lg sm:text-xl font-black tracking-tight text-[var(--ps-text)] truncate">
              {activeAssignment
                ? `${activeAssignment.listingTitle} — Staff Operations`
                : `Welcome, ${greetingName}`}
            </h1>
            <p className="text-xs text-[var(--ps-text-muted)]">
              {activeAssignment
                ? `Scoped operational access granted by ${activeAssignment.ownerName}. Billing, UPI settings, staff seats, and listing deletion remain owner-only.`
                : 'Accept a pending business invitation below or ask a business owner to delegate operational scopes to your @username.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Assigned Business Switcher when >= 2 active businesses */}
            {assignments.length >= 2 && (
              <div
                data-testid="staff-assigned-business-switcher"
                className="w-full sm:w-64"
              >
                <CustomSelectModal
                  value={activeAssignment?.listingId || ''}
                  onChange={(nextId) => {
                    setSelectedListingId(nextId);
                    setActiveTab('overview');
                  }}
                  options={assignments.map((a) => ({
                    value: a.listingId,
                    label: a.listingTitle,
                    description: `${a.listingLocality} · Owner: ${a.ownerName}`,
                  }))}
                  placeholder="Switch assigned business"
                  testId="staff-business-switcher-select"
                />
              </div>
            )}

            {permittedDesks.canCounterPos && activeAssignment && (
              <a
                href={`/workspace/pos?listing=${encodeURIComponent(activeAssignment.listingId)}`}
                data-testid="staff-header-launch-pos-link"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-white px-3.5 text-xs font-extrabold text-white dark:text-slate-950 shadow-xs hover:opacity-90 transition-opacity"
              >
                <Receipt className="h-3.5 w-3.5" />
                <span>Open Counter POS</span>
                <ExternalLink className="h-3 w-3 opacity-75" />
              </a>
            )}

            <button
              type="button"
              onClick={() => void loadStaffWorkspaceData()}
              disabled={isLoading}
              aria-label="Refresh staff assignments"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>

        {/* Calm Read-Only Status Notice when Parent Business is Temporarily Closed or Owner Plan Expired */}
        {activeAssignment &&
          (activeAssignment.isParentClosed ||
            activeAssignment.isParentPlanExpired) && (
            <div
              data-testid="staff-parent-paused-banner"
              className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="font-bold">
                  New orders are paused until the business owner reopens or
                  renews their plan
                </p>
                <p className="mt-0.5 text-[11px] opacity-90">
                  {activeAssignment.isParentClosed
                    ? `${activeAssignment.listingTitle} is currently marked Temporarily Closed by the owner.`
                    : `${activeAssignment.listingTitle}'s subscription period needs renewal by the owner.`}{' '}
                  You can still view and finish any existing in-flight customer
                  orders below.
                </p>
              </div>
            </div>
          )}
      </div>

      {/* 1. TOP PRIORITY: Pending Invitations Two-Way Consent Banner */}
      {pendingInvites.length > 0 && (
        <section
          data-testid="staff-pending-invitations-banner"
          className="rounded-2xl border-2 border-indigo-500/45 bg-indigo-500/10 p-4 sm:p-5 space-y-3 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h2 className="text-sm font-black text-[var(--ps-text)]">
                Pending Staff Invitations ({pendingInvites.length}) — Your
                Consent Required
              </h2>
            </div>
            <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
              Operational data stays hidden until you accept
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {pendingInvites.map((invite) => {
              const isBusy = respondingInviteId === invite.id;
              return (
                <div
                  key={invite.id}
                  data-testid={`pending-staff-invite-card-${invite.id}`}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-extrabold text-[var(--ps-text)]">
                          {invite.listing_title}
                        </div>
                        <div className="text-xs text-[var(--ps-text-muted)]">
                          Invited by{' '}
                          <strong className="text-[var(--ps-text)]">
                            {invite.owner_name}
                          </strong>
                        </div>
                      </div>
                      <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase text-sky-700 dark:text-sky-300">
                        Awaiting Your Consent
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Assigned Desk Permissions
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(invite.vertical_scopes.length > 0
                          ? invite.vertical_scopes
                          : ['enquiries']
                        ).map((scopeKey) => (
                          <span
                            key={scopeKey}
                            className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300"
                          >
                            {SCOPE_LABELS[scopeKey] ||
                              scopeKey.replace(/_/g, ' ')}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--ps-border)]">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handleRespondToInvite(invite, 'accept')
                      }
                      data-testid={`accept-staff-invite-btn-${invite.id}`}
                      className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-extrabold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Accept Invitation</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handleRespondToInvite(invite, 'decline')
                      }
                      data-testid={`decline-staff-invite-btn-${invite.id}`}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Decline</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Main Overflow-Safe v40 Console Shell (Fixed Desktop Sidebar w-60 + Mobile Single CustomSelectModal Breadcrumb) */}
      <WorkspaceNavShell
        navTitle={
          activeAssignment
            ? `Staff Desk · ${activeAssignment.listingTitle}`
            : 'Staff Desk'
        }
        roleGuideId="staff"
        testIdPrefix="staff-nav"
        groups={navGroups}
        activeId={resolvedActiveTab}
        onSelect={(nextTab) => setActiveTab(nextTab as StaffDeskTabId)}
      >
        {/* OVERVIEW TAB: Assignment Summary, Granted Permissions, Quick Desk Launchers & Clean Exit Flow */}
        {resolvedActiveTab === 'overview' && (
          <div className="space-y-4">
            {/* v43d: Assigned Vehicle Driver Trip Desk */}
            {syncedAuthUser?.id && (
              <MyAssignedTripsDesk
                userId={syncedAuthUser.id}
                delegatedVehicleIds={assignments
                  .map((a) => a.vehicleListingId)
                  .filter((id): id is string => Boolean(id))}
              />
            )}
            {/* v41d: Delegated Event Gate Check-In & Partner Counter Departures */}
            <EventGateVolunteerManager mode="gate" />
            {activeAssignment?.listingId && (
              <PartnerVehiclesBoard
                counterListingIds={[activeAssignment.listingId]}
                isStaffMode={true}
              />
            )}
            {isLoading ? (
              <StaffSubTabSkeleton />
            ) : !activeAssignment ? (
              <div
                data-testid="staff-no-active-assignments-card"
                className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center space-y-2"
              >
                <Building2 className="mx-auto h-7 w-7 text-[var(--ps-text-muted)] opacity-60" />
                <h2 className="text-base font-extrabold text-[var(--ps-text)]">
                  No Active Staff Assignments Yet
                </h2>
                <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
                  {pendingInvites.length > 0
                    ? 'Tap "Accept Invitation" on the card above to unlock your assigned operational desks.'
                    : 'When a business owner invites your @username to help manage their orders, bookings, or print queue, the invitation will appear right here for your approval.'}
                </p>
              </div>
            ) : (
              <div
                data-testid="staff-active-assignment-card"
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4 shadow-xs"
              >
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start border-b border-[var(--ps-border)] pb-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-extrabold text-[var(--ps-text)]">
                        {activeAssignment.listingTitle}
                      </h2>
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        Active Staff Member
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      {activeAssignment.listingLocality} · Owner:{' '}
                      <strong className="text-[var(--ps-text)]">
                        {activeAssignment.ownerName}
                      </strong>{' '}
                      · Plan:{' '}
                      <strong className="text-[var(--ps-text)]">
                        {activeInheritedPlanLabel}
                      </strong>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <ActionMenuDropdown
                      triggerLabel="More"
                      testId="staff-assignment-more-menu"
                      items={[
                        {
                          id: 'locate',
                          label: 'Locate on Map',
                          icon: <MapPin className="h-3.5 w-3.5" />,
                          onClick: () => onOpenListingOnMap(activeAssignment.listingId),
                        },
                        {
                          id: 'leave',
                          label: 'Leave This Business',
                          description: 'Remove your access to this assignment',
                          icon: <LogOut className="h-3.5 w-3.5" />,
                          variant: 'danger',
                          onClick: () => {
                            if (!isLeaving) void handleLeaveCurrentBusiness();
                          },
                        },
                      ]}
                    />
                  </div>
                </div>

                {/* Granted Scopes & Permissions Chips */}
                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Your Delegated Scopes &amp; Permissions
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeAssignment.verticalScopes.map((scopeKey) => (
                      <span
                        key={scopeKey}
                        className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-bold text-emerald-800 dark:text-emerald-300"
                      >
                        {SCOPE_LABELS[scopeKey] ||
                          scopeKey.replace(/_/g, ' ')}
                      </span>
                    ))}
                    {Object.entries(activeAssignment.permissions)
                      .filter(([, enabled]) => Boolean(enabled))
                      .map(([permKey]) => (
                        <span
                          key={permKey}
                          className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-xs font-semibold text-[var(--ps-text)]"
                        >
                          {PERMISSION_LABELS[permKey] ||
                            permKey.replace(/^can_/, '').replace(/_/g, ' ')}
                        </span>
                      ))}
                  </div>
                </div>

                {/* Quick Jump Cards for Permitted Desks */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 pt-1">
                  {permittedDesks.canEnquiriesReviews && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('enquiries_reviews')}
                      data-testid="staff-quick-card-enquiries"
                      className="flex flex-col justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold text-[var(--ps-text)]">
                          Enquiries &amp; Reviews
                        </span>
                        <Inbox className="h-4 w-4 text-[var(--ps-accent)]" />
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                        Respond to customer leads and reviews for{' '}
                        {activeAssignment.listingTitle}.
                      </p>
                    </button>
                  )}

                  {permittedDesks.canShopKitchen && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('shop_kitchen')}
                      data-testid="staff-quick-card-shop-kitchen"
                      className="flex flex-col justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold text-[var(--ps-text)]">
                          Shop &amp; Kitchen Orders
                        </span>
                        <ShoppingBag className="h-4 w-4 text-[var(--ps-accent)]" />
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                        Accept orders, update prep status, and manage menu/stock
                        availability.
                      </p>
                    </button>
                  )}

                  {permittedDesks.canQuickStock && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('quick_stock')}
                      data-testid="staff-quick-card-quick-stock"
                      className="flex flex-col justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold text-[var(--ps-text)]">
                          Quick Stock &amp; Menu Toggle
                        </span>
                        <Package className="h-4 w-4 text-[var(--ps-accent)]" />
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                        1-tap In Stock / Sold Out switches for storefront items.
                      </p>
                    </button>
                  )}

                  {permittedDesks.canPrintQueue && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('print_queue')}
                      data-testid="staff-quick-card-print-queue"
                      className="flex flex-col justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold text-[var(--ps-text)]">
                          Print &amp; Digital Queue
                        </span>
                        <Printer className="h-4 w-4 text-[var(--ps-accent)]" />
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                        Open 5-minute private PDFs, send quotes, and verify
                        handover OTPs.
                      </p>
                    </button>
                  )}

                  {permittedDesks.canBookingsCheckin && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('bookings_checkin')}
                      data-testid="staff-quick-card-bookings"
                      className="flex flex-col justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold text-[var(--ps-text)]">
                          Bookings &amp; Check-In
                        </span>
                        <Calendar className="h-4 w-4 text-[var(--ps-accent)]" />
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                        Verify guest Check-In OTPs and manage walk-in slot
                        blocks.
                      </p>
                    </button>
                  )}

                  {permittedDesks.canCounterPos && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('counter_pos')}
                      data-testid="staff-quick-card-pos"
                      className="flex flex-col justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold text-[var(--ps-text)]">
                          Counter POS Billing
                        </span>
                        <Receipt className="h-4 w-4 text-[var(--ps-accent)]" />
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                        Ring up walk-in sales and print thermal receipts at{' '}
                        <span className="font-mono">/workspace/pos</span>.
                      </p>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* PERMITTED DESK 1: ENQUIRIES & REVIEWS */}
        {resolvedActiveTab === 'enquiries_reviews' &&
          activeAssignment &&
          permittedDesks.canEnquiriesReviews && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEnquiriesSubView('enquiries')}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                      enquiriesSubView === 'enquiries'
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                    }`}
                  >
                    <Inbox className="h-3.5 w-3.5" />
                    <span>Enquiry Inbox ({scopedEnquiries.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEnquiriesSubView('reviews')}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                      enquiriesSubView === 'reviews'
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                    }`}
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>Customer Reviews ({scopedReviews.length})</span>
                  </button>
                </div>
              </div>

              <OwnerEnquiriesAndReviewsPanel
                view={enquiriesSubView}
                listings={scopedListingsForDesk}
                fallbackEnquiries={scopedEnquiries}
                fallbackReviews={scopedReviews}
                isStaffMode={true}
                canReplyEnquiry={() =>
                  Boolean(
                    activeAssignment.permissions.can_reply_enquiries ||
                      activeAssignment.verticalScopes.includes('enquiries')
                  )
                }
                canReplyReview={() =>
                  Boolean(activeAssignment.permissions.can_reply_reviews)
                }
                onReplyLocalEnquiry={(enqId, text) => {
                  replyToEnquiry(enqId, text, 'resolved');
                }}
                onReplyLocalReview={replyToReview}
                onReportLocalReview={reportReview}
                onNotice={setToastBanner}
              />
            </div>
          )}

        {/* PERMITTED DESK 2: SHOP & KITCHEN ORDERS */}
        {resolvedActiveTab === 'shop_kitchen' &&
          activeAssignment &&
          permittedDesks.canShopKitchen && (
            <OwnerCommerceManager
              isStaffMode={true}
              activeListingId={activeAssignment.listingId}
              listings={[
                {
                  id: activeAssignment.listingId,
                  title: activeAssignment.listingTitle,
                  locality: activeAssignment.listingLocality,
                  hubId: activeAssignment.listingHubId,
                  listing_vertical: activeAssignment.listingVertical,
                  ownerId: activeAssignment.ownerId,
                },
              ]}
            />
          )}

        {/* PERMITTED DESK 3: QUICK STOCK & MENU TOGGLE */}
        {resolvedActiveTab === 'quick_stock' &&
          activeAssignment &&
          permittedDesks.canQuickStock && (
            <div
              data-testid="staff-quick-stock-toggle-desk"
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
                <div>
                  <h2 className="text-base font-extrabold text-[var(--ps-text)]">
                    Quick Stock &amp; Menu Availability —{' '}
                    {activeAssignment.listingTitle}
                  </h2>
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    Toggle item stock status in 1 tap. Adding or deleting
                    catalogue items and changing settlement settings remain
                    owner-controlled.
                  </p>
                </div>
                {permittedDesks.canShopKitchen && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('shop_kitchen')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-accent)] hover:border-[var(--ps-accent)] cursor-pointer"
                  >
                    <ShoppingBag className="h-3.5 w-3.5" />
                    <span>Open Live Orders &amp; Menu Desk →</span>
                  </button>
                )}
              </div>

              {activeAssignment.listingVertical === 'shop_catalogue' && (
                <ShopSkuQuickCheck
                  ownerId={activeAssignment.ownerId}
                  listingId={activeAssignment.listingId}
                />
              )}

              {(scopedListingsForDesk[0]?.businessDetails?.catalogue || [])
                .length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
                  No quick-catalogue items found in this listing&apos;s local
                  catalogue. Use the{' '}
                  <strong className="text-[var(--ps-text)]">
                    Shop &amp; Kitchen Orders
                  </strong>{' '}
                  desk to toggle live restaurant dishes or shop stock rows.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {(
                    scopedListingsForDesk[0]?.businessDetails?.catalogue || []
                  ).map((prod: CatalogueProduct) => {
                      const inStock = prod.availability === 'in_stock';
                      return (
                        <div
                          key={prod.id}
                          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[var(--ps-text)] truncate">
                              {prod.name}
                            </div>
                            <div className="text-[11px] text-[var(--ps-text-muted)] font-mono">
                              ₹{prod.price.toLocaleString('en-IN')} ·{' '}
                              {prod.category}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const nextAvail: CatalogueProduct['availability'] =
                                inStock ? 'out_of_stock' : 'in_stock';
                              saveCatalogueProduct(activeAssignment.listingId, {
                                ...prod,
                                availability: nextAvail,
                              });
                              setToastBanner({
                                type: 'success',
                                text: `${prod.name} marked ${
                                  nextAvail === 'in_stock'
                                    ? 'In Stock'
                                    : 'Out of Stock'
                                }.`,
                              });
                            }}
                            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                              inStock
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35'
                            }`}
                          >
                            <span>{inStock ? 'In Stock' : 'Sold Out'}</span>
                          </button>
                        </div>
                      );
                    }
                  )}
                </div>
              )}
            </div>
          )}

        {/* PERMITTED DESK 4: PRINT & DIGITAL QUEUE (mode="staff" hiding Rate Card/UPI/Settlements) */}
        {resolvedActiveTab === 'print_queue' &&
          activeAssignment &&
          permittedDesks.canPrintQueue && (
            <OwnerPrintManager
              mode="staff"
              isStaffMode={true}
              activeListingId={activeAssignment.listingId}
              listings={[
                {
                  id: activeAssignment.listingId,
                  title: activeAssignment.listingTitle,
                  locality: activeAssignment.listingLocality,
                  hubId: activeAssignment.listingHubId,
                },
              ]}
              onNotice={setToastBanner}
            />
          )}

        {/* PERMITTED DESK 5: BOOKINGS & CHECK-IN (incl. Standalone Vehicle Boarding Desk v40-W) */}
        {resolvedActiveTab === 'bookings_checkin' &&
          activeAssignment &&
          permittedDesks.canBookingsCheckin &&
          (activeAssignment.targetType === 'vehicle' &&
          activeAssignment.vehicleListingId ? (
            <div data-testid="staff-vehicle-boarding-desk" className="space-y-4">
              <OwnerBusRoutesManager
                vehicleListingId={activeAssignment.vehicleListingId}
                listingTitle={activeAssignment.listingTitle}
                hubId={activeAssignment.listingHubId}
                isStaffMode={true}
                canUseSeatBuilder={false}
                fleetRoutesEnabled={true}
                fleetRoutesLimit={null}
                onNotice={setToastBanner}
              />
            </div>
          ) : (
            <OwnerBookingManager
              isStaffMode={true}
              activeListingId={activeAssignment.listingId}
              listings={[
                {
                  id: activeAssignment.listingId,
                  title: activeAssignment.listingTitle,
                  locality: activeAssignment.listingLocality,
                  hubId: activeAssignment.listingHubId,
                  listingVertical: activeAssignment.listingVertical,
                },
              ]}
              onNotice={setToastBanner}
            />
          ))}

        {/* PERMITTED DESK 5B: PROPERTY SITE VISITS & ARRIVAL QR DESK */}
        {resolvedActiveTab === 'property_visits' &&
          activeAssignment &&
          permittedDesks.canPropertyVisits && (
            <div className="space-y-4" data-testid="staff-property-visits-desk">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <DeskScannerButton
                  label="Scan site-visit QR"
                  mode="single"
                  accept={['site_visit']}
                  testId="staff-site-visit-scan-btn"
                />
              </div>
              <OwnerRealEstateManager
                isStaffMode={true}
                activeListingId={staffRealEstateListings[0]?.id || activeAssignment.listingId}
                listings={
                  staffRealEstateListings.length > 0
                    ? staffRealEstateListings
                    : [
                        {
                          id: activeAssignment.listingId,
                          title: activeAssignment.listingTitle,
                          locality: activeAssignment.listingLocality,
                          hubId: activeAssignment.listingHubId,
                          listing_vertical: activeAssignment.listingVertical,
                        },
                      ]
                }
              />
            </div>
          )}

        {/* PERMITTED DESK 6: COUNTER POS LAUNCHER */}
        {resolvedActiveTab === 'counter_pos' &&
          activeAssignment &&
          permittedDesks.canCounterPos && (
            <OwnerPosLauncherPanel
              isStaffMode={true}
              operatorName={greetingName}
              ownerId={activeAssignment.ownerId}
              isSuperAdmin={Boolean(ownerEntitlements?.is_super_admin_bypass)}
              initialListingId={activeAssignment.listingId}
              listings={[
                {
                  id: activeAssignment.listingId,
                  title: activeAssignment.listingTitle,
                  locality: activeAssignment.listingLocality,
                  hubId: activeAssignment.listingHubId,
                  listingVertical: activeAssignment.listingVertical,
                  phone: activeAssignment.listingPhone,
                  ownerId: activeAssignment.ownerId,
                },
              ]}
            />
          )}
      </WorkspaceNavShell>

      {confirmDialogModal}
    </div>
  );
}

export default StaffWorkspace;
