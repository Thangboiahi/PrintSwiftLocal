'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BadgeCheck,
  Crown,
  Download,
  ExternalLink,
  Eye,
  LayoutGrid,
  Loader2,
  MapPin,
  Search,
  Settings2,
  Sparkles,
  Table2,
  X,
} from 'lucide-react';
import {
  useConfirmDialogState,
  type ConfirmDialogVariant,
} from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { useModalLock } from '@/hooks/useModalLock';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { isUuid } from '@/lib/payments/types';
import { isSampleListing } from '@/lib/supabase/admin';
import { CATEGORY_LABELS } from '@/lib/rules';
import { formatDbEnumLabel } from '@/lib/formatters/enum-labels';
import { exportListingsToCsv } from '@/lib/utils/export';
import type { Listing, ListingStatus } from '@/lib/types';

export interface AdminListingsManagerProps {
  listings: Listing[];
  canManageListings: boolean;
  onChangeListingStatus: (
    listingId: string,
    nextStatus: ListingStatus,
    note?: string
  ) => { ok: boolean; message: string };
  onPreviewListing: (listing: Listing) => void;
  onInspectPin: (listing: Listing) => void;
  onOpenOnExplore: (listingId: string) => void;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

type StatusFilter =
  | 'all'
  | 'pending_review'
  | 'published'
  | 'paused_plan_limit'
  | 'admin_custody'
  | 'archived';

type BusinessTypeFilter =
  | 'all'
  | 'shops'
  | 'food'
  | 'print'
  | 'bookings'
  | 'stays'
  | 'real_estate'
  | 'general';

type BillingFilter = 'all' | 'paid_plan' | 'free_tier' | 'pay_per_active';

type ManageActionKey =
  | 'publish'
  | 'pause'
  | 'request_changes'
  | 'reject'
  | 'admin_custody'
  | 'archive';

interface OwnerPlanInfo {
  planTitle: string;
  isFree: boolean;
  endsAt: string | null;
}

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'pending_review', label: 'Pending Review' },
  { value: 'published', label: 'Published' },
  { value: 'paused_plan_limit', label: 'Paused (Plan Limit)' },
  { value: 'admin_custody', label: 'Admin Custody' },
  { value: 'archived', label: 'Archived' },
];

const BUSINESS_TYPE_OPTIONS = [
  { value: 'all', label: 'All Business Types' },
  { value: 'shops', label: 'Shops' },
  { value: 'food', label: 'Food' },
  { value: 'print', label: 'Print' },
  { value: 'bookings', label: 'Bookings' },
  { value: 'stays', label: 'Stays' },
  { value: 'real_estate', label: 'Real Estate' },
  { value: 'general', label: 'General' },
];

const BILLING_FILTER_OPTIONS = [
  { value: 'all', label: 'All Billing Types' },
  { value: 'paid_plan', label: 'Paid Plan' },
  { value: 'free_tier', label: 'Free Tier' },
  { value: 'pay_per_active', label: 'Pay-Per Active' },
];

const MANAGE_ACTIONS: Array<{
  key: ManageActionKey;
  label: string;
  description: string;
  requiresReason: boolean;
  variant: ConfirmDialogVariant;
  targetStatus: ListingStatus;
}> = [
  {
    key: 'publish',
    label: 'Publish Listing',
    description: 'Make this listing active and visible across Explore and Search.',
    requiresReason: false,
    variant: 'info',
    targetStatus: 'published',
  },
  {
    key: 'pause',
    label: 'Pause Listing',
    description: 'Temporarily hide this listing from public discovery without deleting it.',
    requiresReason: true,
    variant: 'warning',
    targetStatus: 'suspended',
  },
  {
    key: 'request_changes',
    label: 'Request Changes',
    description: 'Ask the owner to update listing details before it goes live.',
    requiresReason: true,
    variant: 'warning',
    targetStatus: 'changes_requested',
  },
  {
    key: 'reject',
    label: 'Reject Listing',
    description: 'Return this listing to draft and notify the owner why it was declined.',
    requiresReason: true,
    variant: 'danger',
    targetStatus: 'rejected',
  },
  {
    key: 'admin_custody',
    label: 'Move to Admin Custody',
    description: 'Mark this listing as unclaimed under Admin custody for reassignment.',
    requiresReason: true,
    variant: 'warning',
    targetStatus: 'suspended',
  },
  {
    key: 'archive',
    label: 'Archive Listing',
    description: 'Move this listing to archive and remove it from active queues.',
    requiresReason: true,
    variant: 'danger',
    targetStatus: 'archived',
  },
];

function isPlanLimitPaused(listing: Listing): boolean {
  const lc = (listing.lifecycle_status || '').toLowerCase();
  return lc === 'plan_paused' || lc === 'paused_plan_limit';
}

function isAdminCustody(listing: Listing): boolean {
  const lc = (listing.lifecycle_status || '').toLowerCase();
  return (
    lc === 'admin_custody' ||
    Boolean(listing.is_unclaimed) ||
    listing.claim_status === 'unclaimed'
  );
}

function getPayPerDaysLeft(paidUntil?: string | null): number | null {
  if (!paidUntil) return null;
  const ms = Date.parse(paidUntil);
  if (!Number.isFinite(ms) || ms <= Date.now()) return null;
  return Math.max(1, Math.ceil((ms - Date.now()) / 86400000));
}

function resolveBusinessTypeBucket(listing: Listing): BusinessTypeFilter {
  const v = (listing.listing_vertical || listing.root_key || '').toLowerCase();
  const cat = (listing.category || '').toLowerCase();
  if (v === 'shop_catalogue' || cat === 'local_shops') return 'shops';
  if (v === 'restaurant_food' || cat === 'food_dining') return 'food';
  if (v === 'print_digital' || cat === 'print_services') return 'print';
  if (v === 'booking_venue') return 'bookings';
  if (v === 'hotel_stay') return 'stays';
  if (v === 'real_estate' || cat === 'real_estate') return 'real_estate';
  return 'general';
}

function deriveCapabilities(listing: Listing): string[] {
  const chips: string[] = [];
  const fc = (listing.feature_config || {}) as Record<string, unknown>;
  const vs = (listing.vertical_summary || {}) as Record<string, unknown>;
  const v = (listing.listing_vertical || listing.root_key || '').toLowerCase();

  if (fc.shop === true || fc.shop_catalogue === true || v === 'shop_catalogue') {
    chips.push('Shop');
  }
  if (fc.menu === true || fc.food_menu === true || v === 'restaurant_food') {
    chips.push('Menu');
  }
  if (fc.print === true || fc.print_service === true || v === 'print_digital') {
    chips.push('Print');
  }
  if (
    fc.bookings === true ||
    listing.booking_enabled === true ||
    v === 'booking_venue' ||
    v === 'hotel_stay'
  ) {
    chips.push('Bookings');
  }
  if (fc.pos === true || fc.pos_billing === true) {
    chips.push('POS');
  }
  if (
    fc.pick_n_drop === true ||
    fc.supports_pick_n_drop === true ||
    vs.supports_pick_n_drop === true
  ) {
    chips.push('Pick N Drop');
  }
  if (listing.boundary_geojson || vs.boundary_geojson) {
    chips.push('Polygon');
  }
  return chips;
}

function getListingStatusPill(listing: Listing): { label: string; cls: string } {
  if (isPlanLimitPaused(listing)) {
    return {
      label: 'Paused (Plan Limit)',
      cls: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
    };
  }
  if (listing.status === 'archived') {
    return {
      label: 'Archived',
      cls: 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]',
    };
  }
  if (listing.status === 'suspended') {
    return {
      label: 'Paused',
      cls: 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300',
    };
  }
  if (
    listing.status === 'submitted' ||
    listing.status === 'pending_verification'
  ) {
    return {
      label: 'Pending Review',
      cls: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
    };
  }
  if (listing.status === 'changes_requested') {
    return {
      label: 'Changes Requested',
      cls: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
    };
  }
  if (listing.status === 'published') {
    return {
      label: 'Published',
      cls: 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
    };
  }
  return {
    label: formatDbEnumLabel(listing.status, 'Draft'),
    cls: 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]',
  };
}

export function AdminListingsManager({
  listings,
  canManageListings,
  onChangeListingStatus,
  onPreviewListing,
  onInspectPin,
  onOpenOnExplore,
  onNotice,
}: AdminListingsManagerProps) {
  const showToast = useToastNotice();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      showToast({ type, text });
      onNotice?.({ type, text });
    },
    [onNotice, showToast]
  );

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [businessTypeFilter, setBusinessTypeFilter] =
    useState<BusinessTypeFilter>('all');
  const [billingFilter, setBillingFilter] = useState<BillingFilter>('all');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');

  // Enriched maps (real owner names & active base plans)
  const [ownerNameMap, setOwnerNameMap] = useState<Record<string, string>>({});
  const [ownerPlanMap, setOwnerPlanMap] = useState<Record<string, OwnerPlanInfo>>(
    {}
  );
  const [localOverrides, setLocalOverrides] = useState<
    Record<
      string,
      {
        status?: ListingStatus;
        lifecycle_status?: string;
        is_unclaimed?: boolean;
      }
    >
  >({});

  // Manage Status modal
  const [manageTarget, setManageTarget] = useState<Listing | null>(null);
  const [selectedAction, setSelectedAction] =
    useState<ManageActionKey>('publish');
  const [actionReason, setActionReason] = useState('');
  const [actionReasonTouched, setActionReasonTouched] = useState(false);
  const [isApplyingAction, setIsApplyingAction] = useState(false);

  const closeManageModal = useCallback(() => {
    if (!isApplyingAction) {
      setManageTarget(null);
      setActionReason('');
      setActionReasonTouched(false);
    }
  }, [isApplyingAction]);

  useModalLock(Boolean(manageTarget), closeManageModal);

  // Batch-fetch real owner names & active Base Plans for all visible listings
  const ownerIdSignature = useMemo(() => {
    const ids = Array.from(
      new Set(
        listings
          .map((l) => l.ownerId)
          .filter((id): id is string => Boolean(id && isUuid(id)))
      )
    ).sort();
    return ids.join(',');
  }, [listings]);

  useEffect(() => {
    if (!isSupabaseConfigured() || !ownerIdSignature) return;
    let active = true;
    const ownerIds = ownerIdSignature.split(',').filter(Boolean);

    void (async () => {
      try {
        const [profilesRes, subsRes, plansRes] = await Promise.all([
          supabase
            .from('profiles')
            .select('id, full_name, email')
            .in('id', ownerIds),
          supabase
            .from('user_subscriptions')
            .select('user_id, plan_id, status, ends_at, expires_at, updated_at')
            .in('user_id', ownerIds)
            .in('status', ['active', 'trialing'])
            .order('updated_at', { ascending: false }),
          supabase
            .from('subscription_plans')
            .select('id, title, name, is_addon, is_default_free, price_inr'),
        ]);

        if (!active) return;

        if (!profilesRes.error && Array.isArray(profilesRes.data)) {
          const nextNames: Record<string, string> = {};
          for (const row of profilesRes.data as Array<Record<string, unknown>>) {
            const id = String(row.id || '');
            if (!id) continue;
            const fullName = String(row.full_name || '').trim();
            const email = String(row.email || '').trim();
            if (fullName && fullName.toLowerCase() !== 'verified owner') {
              nextNames[id] = fullName;
            } else if (email) {
              nextNames[id] = email.split('@')[0];
            }
          }
          setOwnerNameMap(nextNames);
        }

        if (!subsRes.error && Array.isArray(subsRes.data)) {
          const planMeta = new Map<
            string,
            { title: string; isAddon: boolean; isFree: boolean }
          >();
          for (const p of (plansRes.data ?? []) as Array<
            Record<string, unknown>
          >) {
            planMeta.set(String(p.id), {
              title: String(p.title || p.name || 'Paid Plan').trim(),
              isAddon: p.is_addon === true,
              isFree: p.is_default_free === true || Number(p.price_inr ?? 0) === 0,
            });
          }

          const nextPlans: Record<string, OwnerPlanInfo> = {};
          for (const s of subsRes.data as Array<Record<string, unknown>>) {
            const uid = String(s.user_id || '');
            const pid = String(s.plan_id || '');
            if (!uid || !pid) continue;
            const meta = planMeta.get(pid);
            if (!meta || meta.isAddon) continue;
            if (nextPlans[uid]) continue;
            nextPlans[uid] = {
              planTitle: meta.title,
              isFree: meta.isFree,
              endsAt:
                typeof s.ends_at === 'string'
                  ? s.ends_at
                  : typeof s.expires_at === 'string'
                    ? s.expires_at
                    : null,
            };
          }
          setOwnerPlanMap(nextPlans);
        }
      } catch {
        // Non-blocking enrichment
      }
    })();

    return () => {
      active = false;
    };
  }, [ownerIdSignature]);

  const enrichedListings = useMemo(() => {
    return listings.map((item) => {
      const ov = localOverrides[item.id];
      const merged: Listing = ov
        ? {
            ...item,
            status: ov.status ?? item.status,
            lifecycle_status: ov.lifecycle_status ?? item.lifecycle_status,
            is_unclaimed: ov.is_unclaimed ?? item.is_unclaimed,
          }
        : item;

      const dbName = merged.ownerId ? ownerNameMap[merged.ownerId] : undefined;
      const rawName = (merged.ownerName || '').trim();
      const resolvedOwnerName =
        dbName ||
        (rawName && rawName.toLowerCase() !== 'verified owner'
          ? rawName
          : isAdminCustody(merged)
            ? 'Admin Custody'
            : 'Partner Account');

      const ownerPlan = merged.ownerId ? ownerPlanMap[merged.ownerId] : undefined;
      const payPerDays = getPayPerDaysLeft(merged.paid_until);
      const isPausedLimit = isPlanLimitPaused(merged);
      const isSample = isSampleListing(merged);
      const isVerified =
        merged.is_verified === true ||
        merged.verificationStatus === 'verified_demo';
      const capabilities = deriveCapabilities(merged);

      let billingBucket: Exclude<BillingFilter, 'all'> = 'free_tier';
      if (payPerDays !== null) {
        billingBucket = 'pay_per_active';
      } else if (ownerPlan && !ownerPlan.isFree) {
        billingBucket = 'paid_plan';
      }

      return {
        listing: merged,
        resolvedOwnerName,
        ownerPlan,
        payPerDays,
        isPausedLimit,
        isSample,
        isVerified,
        capabilities,
        billingBucket,
      };
    });
  }, [listings, localOverrides, ownerNameMap, ownerPlanMap]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedListings.filter((entry) => {
      const { listing, resolvedOwnerName, isPausedLimit, billingBucket } = entry;

      if (statusFilter === 'pending_review') {
        if (
          listing.status !== 'submitted' &&
          listing.status !== 'pending_verification' &&
          listing.status !== 'changes_requested'
        ) {
          return false;
        }
      } else if (statusFilter === 'published') {
        if (listing.status !== 'published' || isPausedLimit) return false;
      } else if (statusFilter === 'paused_plan_limit') {
        if (!isPausedLimit) return false;
      } else if (statusFilter === 'admin_custody') {
        if (!isAdminCustody(listing)) return false;
      } else if (statusFilter === 'archived') {
        if (listing.status !== 'archived') return false;
      }

      if (
        businessTypeFilter !== 'all' &&
        resolveBusinessTypeBucket(listing) !== businessTypeFilter
      ) {
        return false;
      }

      if (billingFilter !== 'all' && billingBucket !== billingFilter) {
        return false;
      }

      if (!q) return true;
      const haystack = [
        listing.title,
        resolvedOwnerName,
        listing.locality,
        listing.subcategory,
        CATEGORY_LABELS[listing.category] || '',
        listing.listing_vertical || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [
    enrichedListings,
    search,
    statusFilter,
    businessTypeFilter,
    billingFilter,
  ]);

  const hasActiveFilters =
    search.trim() !== '' ||
    statusFilter !== 'all' ||
    businessTypeFilter !== 'all' ||
    billingFilter !== 'all';

  const openManageModal = (listing: Listing) => {
    setManageTarget(listing);
    setSelectedAction(listing.status === 'published' ? 'pause' : 'publish');
    setActionReason('');
    setActionReasonTouched(false);
  };

  const selectedActionMeta =
    MANAGE_ACTIONS.find((a) => a.key === selectedAction) || MANAGE_ACTIONS[0];

  const handleApplyManageAction = async () => {
    if (!manageTarget || isApplyingAction) return;
    if (!canManageListings) {
      notify('error', 'You do not have permission to change listing status.');
      return;
    }

    const cleanReason = actionReason.trim();
    if (selectedActionMeta.requiresReason && cleanReason.length < 4) {
      setActionReasonTouched(true);
      notify(
        'error',
        'Please enter a short reason (at least 4 characters) before continuing.'
      );
      return;
    }

    const confirmed = await confirm({
      title: `${selectedActionMeta.label}: "${manageTarget.title}"?`,
      description: selectedActionMeta.description,
      caution:
        selectedAction === 'pause' ||
        selectedAction === 'reject' ||
        selectedAction === 'archive' ||
        selectedAction === 'admin_custody'
          ? 'This immediately updates public visibility and sends a notification to the listing owner.'
          : undefined,
      impactSummary: [
        `Listing: ${manageTarget.title}`,
        `Action: ${selectedActionMeta.label}`,
        ...(cleanReason ? [`Reason: "${cleanReason}"`] : []),
      ],
      confirmLabel: selectedActionMeta.label,
      variant: selectedActionMeta.variant,
    });
    if (!confirmed) return;

    setIsApplyingAction(true);
    setAppStatus('saving', 'Updating listing status');

    try {
      const nextStatus = selectedActionMeta.targetStatus;
      const nextLifecycle =
        selectedAction === 'publish'
          ? 'active'
          : selectedAction === 'admin_custody'
            ? 'admin_custody'
            : selectedAction === 'archive'
              ? 'archived'
              : undefined;

      if (isSupabaseConfigured() && isUuid(manageTarget.id)) {
        const updatePayload: Record<string, unknown> = {
          status: nextStatus,
          updated_at: new Date().toISOString(),
        };
        if (nextLifecycle) {
          updatePayload.lifecycle_status = nextLifecycle;
        }
        if (selectedAction === 'admin_custody') {
          updatePayload.is_unclaimed = true;
          updatePayload.claim_status = 'unclaimed';
        }
        if (selectedAction === 'request_changes' && cleanReason) {
          updatePayload.change_request_note = cleanReason;
        }

        const { error } = await supabase
          .from('listings')
          .update(updatePayload)
          .eq('id', manageTarget.id);

        if (error) {
          throw new Error(error.message || 'Could not update listing status.');
        }

        // Notify listing owner in their Bell inbox
        if (manageTarget.ownerId && isUuid(manageTarget.ownerId)) {
          const notifTitle =
            selectedAction === 'publish'
              ? 'Listing Published'
              : selectedAction === 'request_changes'
                ? 'Changes Requested on Your Listing'
                : selectedAction === 'reject'
                  ? 'Listing Declined'
                  : selectedAction === 'admin_custody'
                    ? 'Listing Moved to Admin Custody'
                    : selectedAction === 'archive'
                      ? 'Listing Archived'
                      : 'Listing Paused';

          const notifBody = cleanReason
            ? `"${manageTarget.title}": ${notifTitle}. Note from team: ${cleanReason}`
            : `"${manageTarget.title}" is now updated (${selectedActionMeta.label}).`;

          await supabase
            .from('notifications')
            .insert({
              user_id: manageTarget.ownerId,
              title: notifTitle,
              message: notifBody,
              is_read: false,
            })
            .then(() => undefined, () => undefined);
        }
      }

      onChangeListingStatus(
        manageTarget.id,
        nextStatus,
        cleanReason || undefined
      );
      setLocalOverrides((prev) => ({
        ...prev,
        [manageTarget.id]: {
          status: nextStatus,
          lifecycle_status: nextLifecycle ?? manageTarget.lifecycle_status ?? undefined,
          is_unclaimed:
            selectedAction === 'admin_custody'
              ? true
              : manageTarget.is_unclaimed ?? undefined,
        },
      }));
      emitBadgesRefresh('admin_listing_manage');
      setAppStatus('success');
      notify(
        'success',
        `Updated "${manageTarget.title}" (${selectedActionMeta.label}).`
      );
      setManageTarget(null);
      setActionReason('');
      setActionReasonTouched(false);
    } catch (err) {
      setAppStatus('error');
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to update listing.'
      );
    } finally {
      setIsApplyingAction(false);
    }
  };

  const renderBillingBadge = (entry: (typeof enrichedListings)[number]) => {
    if (entry.isPausedLimit) {
      return (
        <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300 whitespace-nowrap">
          Paused — Free Plan Limit
        </span>
      );
    }
    if (entry.payPerDays !== null) {
      return (
        <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/12 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap">
          <Sparkles className="h-2.5 w-2.5 shrink-0" />
          Pay-Per · {entry.payPerDays}d left
        </span>
      );
    }
    if (entry.ownerPlan && !entry.ownerPlan.isFree) {
      return (
        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
          <Crown className="h-2.5 w-2.5 shrink-0" />
          {entry.ownerPlan.planTitle}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)] whitespace-nowrap">
        Default Free Tier
      </span>
    );
  };

  return (
    <div
      data-testid="admin-listings-manager"
      className="space-y-3.5 min-w-0 max-w-full overflow-x-clip"
    >
      {/* Consolidated Header & Filter Bar */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
              Listings Directory Administration
            </h3>
            <p className="text-xs text-[var(--ps-text-muted)] mt-0.5">
              Inspect active plans, enabled features, and review visibility across all businesses.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Single clean record counter (never duplicated) */}
            <span
              data-testid="admin-listings-count"
              className="inline-flex h-8 items-center rounded-lg bg-[var(--ps-surface-alt)] px-2.5 text-[11px] font-bold text-[var(--ps-text-muted)] tabular-nums"
            >
              {filteredRows.length === enrichedListings.length
                ? `${enrichedListings.length} listing${enrichedListings.length === 1 ? '' : 's'}`
                : `${filteredRows.length} of ${enrichedListings.length} listings`}
            </span>

            {/* View Toggle */}
            <div className="inline-flex items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                aria-label="Cards view"
                className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-semibold cursor-pointer ${
                  viewMode === 'cards'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Cards</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label="Table view"
                className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-semibold cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Table</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                exportListingsToCsv(
                  filteredRows.map((r) => r.listing),
                  'ddoodle-listings-export.csv'
                );
                notify(
                  'success',
                  `Exported ${filteredRows.length} listing(s) to CSV.`
                );
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        {/* Compact Filter Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <div className="relative min-w-0">
            <Search className="h-3.5 w-3.5 text-[var(--ps-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search business, owner, locality…"
              data-testid="admin-listings-search"
              className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>

          <CustomSelectModal
            value={statusFilter}
            onChange={(val) => setStatusFilter(val as StatusFilter)}
            label="Status"
            hideLabel
            placeholder="All Statuses"
            testId="admin-listings-status-filter"
            options={STATUS_FILTER_OPTIONS}
          />

          <CustomSelectModal
            value={businessTypeFilter}
            onChange={(val) => setBusinessTypeFilter(val as BusinessTypeFilter)}
            label="Business Type"
            hideLabel
            placeholder="All Business Types"
            testId="admin-listings-type-filter"
            options={BUSINESS_TYPE_OPTIONS}
          />

          <CustomSelectModal
            value={billingFilter}
            onChange={(val) => setBillingFilter(val as BillingFilter)}
            label="Billing"
            hideLabel
            placeholder="All Billing Types"
            testId="admin-listings-billing-filter"
            options={BILLING_FILTER_OPTIONS}
          />
        </div>

        {hasActiveFilters && (
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
                setBusinessTypeFilter('all');
                setBillingFilter('all');
              }}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
            >
              <X className="h-3 w-3" />
              <span>Clear Filters</span>
            </button>
          </div>
        )}
      </div>

      {/* Empty State */}
      {filteredRows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
          <p className="text-xs font-bold text-[var(--ps-text)]">
            No listings match your current filters.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
                setBusinessTypeFilter('all');
                setBillingFilter('all');
              }}
              className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : viewMode === 'cards' ? (
        /* Fluid Responsive Cards Grid */
        <div
          data-testid="admin-listings-cards"
          className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3"
        >
          {filteredRows.map((entry) => {
            const {
              listing: r,
              resolvedOwnerName,
              isSample,
              isVerified,
              capabilities,
            } = entry;
            const statusPill = getListingStatusPill(r);
            const isPubliclyActive =
              r.status === 'published' &&
              (!r.lifecycle_status || r.lifecycle_status === 'active');

            return (
              <article
                key={r.id}
                data-testid={`admin-listing-card-${r.id}`}
                className="min-w-0 flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5"
              >
                <div className="space-y-2 min-w-0">
                  {/* Row 1: Title, Owner + Status */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h4 className="text-sm font-bold text-[var(--ps-text)] leading-snug break-words line-clamp-2">
                        {r.title}
                      </h4>
                      <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)] truncate">
                        {r.locality} · Owner:{' '}
                        <strong className="text-[var(--ps-text)]">
                          {resolvedOwnerName}
                        </strong>
                      </p>
                    </div>
                    <span
                      className={`shrink-0 inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${statusPill.cls}`}
                    >
                      {statusPill.label}
                    </span>
                  </div>

                  {/* Row 2: Type, Verification/Sample, Billing Plan */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text)]">
                      {CATEGORY_LABELS[r.category] ||
                        formatDbEnumLabel(r.listing_vertical || r.category, 'General')}
                    </span>

                    {isVerified && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        <BadgeCheck className="h-3 w-3 shrink-0" />
                        <span>Verified</span>
                      </span>
                    )}

                    {isSample && (
                      <span className="inline-flex items-center rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                        Sample
                      </span>
                    )}

                    {renderBillingBadge(entry)}
                  </div>

                  {/* Row 3: Active Capability Chips */}
                  {capabilities.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      {capabilities.map((cap) => (
                        <span
                          key={cap}
                          className="rounded-md bg-[var(--ps-accent)]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-accent)]"
                        >
                          {cap}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Row 4: Crisp Aligned Actions */}
                <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-[var(--ps-border)]/70">
                  {canManageListings && (
                    <button
                      type="button"
                      onClick={() => openManageModal(r)}
                      data-testid={`manage-listing-btn-${r.id}`}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
                    >
                      <Settings2 className="h-3.5 w-3.5" />
                      <span>Manage</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onPreviewListing(r)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>{isPubliclyActive ? 'Preview' : 'Preview Draft'}</span>
                  </button>

                  {isPubliclyActive ? (
                    <button
                      type="button"
                      data-testid={`admin-locate-on-map-${r.id}`}
                      onClick={() => onOpenOnExplore(r.id)}
                      className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
                    >
                      <span>Explore</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid={`admin-inspect-pin-${r.id}`}
                      onClick={() => onInspectPin(r)}
                      className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      <span>Inspect Pin</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* Compact Responsive Table View */
        <div
          data-testid="admin-listings-table"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden"
        >
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/70 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  <th className="px-3 py-2 whitespace-nowrap">Business &amp; Owner</th>
                  <th className="px-3 py-2 whitespace-nowrap">Type</th>
                  <th className="px-3 py-2 whitespace-nowrap">Status</th>
                  <th className="px-3 py-2 whitespace-nowrap">Plan &amp; Billing</th>
                  <th className="px-3 py-2 whitespace-nowrap">Features</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ps-border)]">
                {filteredRows.map((entry) => {
                  const {
                    listing: r,
                    resolvedOwnerName,
                    isSample,
                    isVerified,
                    capabilities,
                  } = entry;
                  const statusPill = getListingStatusPill(r);
                  const isPubliclyActive =
                    r.status === 'published' &&
                    (!r.lifecycle_status || r.lifecycle_status === 'active');

                  return (
                    <tr
                      key={r.id}
                      className="hover:bg-[var(--ps-surface-alt)]/50 transition-colors"
                    >
                      <td className="px-3 py-2 text-xs whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-[var(--ps-text)] max-w-[220px] truncate">
                            {r.title}
                          </span>
                          {isVerified && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                              <BadgeCheck className="h-2.5 w-2.5" />
                              Verified
                            </span>
                          )}
                          {isSample && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                              Sample
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--ps-text-muted)]">
                          {r.locality} · {resolvedOwnerName}
                        </div>
                      </td>

                      <td className="px-3 py-2 text-xs text-[var(--ps-text)] whitespace-nowrap">
                        {CATEGORY_LABELS[r.category] ||
                          formatDbEnumLabel(r.listing_vertical || r.category, 'General')}
                      </td>

                      <td className="px-3 py-2 text-xs whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusPill.cls}`}
                        >
                          {statusPill.label}
                        </span>
                      </td>

                      <td className="px-3 py-2 text-xs whitespace-nowrap">
                        {renderBillingBadge(entry)}
                      </td>

                      <td className="px-3 py-2 text-xs whitespace-nowrap">
                        {capabilities.length > 0 ? (
                          <div className="flex items-center gap-1">
                            {capabilities.slice(0, 3).map((cap) => (
                              <span
                                key={cap}
                                className="rounded bg-[var(--ps-accent)]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-accent)]"
                              >
                                {cap}
                              </span>
                            ))}
                            {capabilities.length > 3 && (
                              <span className="text-[10px] text-[var(--ps-text-muted)]">
                                +{capabilities.length - 3}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-[var(--ps-text-muted)]">—</span>
                        )}
                      </td>

                      <td className="px-3 py-2 text-xs text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {canManageListings && (
                            <button
                              type="button"
                              onClick={() => openManageModal(r)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                            >
                              <Settings2 className="h-3.5 w-3.5" />
                              <span>Manage</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onPreviewListing(r)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>Preview</span>
                          </button>
                          {isPubliclyActive ? (
                            <button
                              type="button"
                              onClick={() => onOpenOnExplore(r.id)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
                            >
                              <span>Explore</span>
                              <ExternalLink className="h-3 w-3" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onInspectPin(r)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                            >
                              <MapPin className="h-3.5 w-3.5" />
                              <span>Pin</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Manage Listing Status Modal (Safe Confirmed Transitions) */}
      <AnimatePresence>
        {manageTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-label={`Manage status for ${manageTarget.title}`}
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-5"
            onClick={closeManageModal}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.16 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg max-h-[88dvh] flex flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
            >
              <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3">
                <div className="min-w-0">
                  <h4 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                    Manage Listing Visibility
                  </h4>
                  <p className="text-xs text-[var(--ps-text-muted)] truncate">
                    {manageTarget.title} · {manageTarget.locality}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeManageModal}
                  aria-label="Close manage listing modal"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer shrink-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-3.5">
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-[var(--ps-text)]">
                    Choose Action
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {MANAGE_ACTIONS.map((act) => {
                      const active = selectedAction === act.key;
                      return (
                        <button
                          key={act.key}
                          type="button"
                          onClick={() => setSelectedAction(act.key)}
                          className={`rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
                            active
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)]'
                          }`}
                        >
                          <div className="text-xs font-bold text-[var(--ps-text)]">
                            {act.label}
                          </div>
                          <div className="mt-0.5 text-[11px] text-[var(--ps-text-muted)] leading-snug">
                            {act.description}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="manage-listing-reason"
                    className="block text-xs font-bold text-[var(--ps-text)]"
                  >
                    Note for Owner{' '}
                    <span className="font-normal text-[var(--ps-text-muted)]">
                      {selectedActionMeta.requiresReason
                        ? '(Required — sent to owner inbox)'
                        : '(Optional)'}
                    </span>
                  </label>
                  <textarea
                    id="manage-listing-reason"
                    rows={2}
                    value={actionReason}
                    onChange={(e) => {
                      setActionReason(e.target.value);
                      if (!actionReasonTouched) setActionReasonTouched(true);
                    }}
                    onBlur={() => setActionReasonTouched(true)}
                    placeholder="e.g., Please upload a clear storefront photo and verify your shop hours."
                    className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                  />
                  {actionReasonTouched &&
                    selectedActionMeta.requiresReason &&
                    actionReason.trim().length < 4 && (
                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        Enter a short note (at least 4 characters) explaining this change.
                      </p>
                    )}
                </div>
              </div>

              <div className="shrink-0 flex items-center justify-end gap-2 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3">
                <button
                  type="button"
                  disabled={isApplyingAction}
                  onClick={closeManageModal}
                  className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isApplyingAction}
                  onClick={() => void handleApplyManageAction()}
                  data-testid="confirm-manage-listing-btn"
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer ${
                    selectedActionMeta.variant === 'danger'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : selectedActionMeta.variant === 'warning'
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-95'
                  }`}
                >
                  {isApplyingAction && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>{selectedActionMeta.label}</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {confirmDialog}
    </div>
  );
}

export default AdminListingsManager;
