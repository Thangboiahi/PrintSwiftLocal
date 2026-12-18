'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BadgeCheck,
  Clock,
  Crown,
  ExternalLink,
  Layers,
  Lock,
  RefreshCw,
  Shield,
  Truck,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import {
  ResponsiveTableScroll,
  WorkspaceTableToolbar,
} from '@/components/ui/ResponsiveTableWrapper';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import {
  deriveUserHats,
  formatHatPillLabel,
  formatShortExpiryDate,
  HAT_DISPLAY_META,
  isPendingPaymentIntentStatus,
  isSubscriptionPaymentPurpose,
  resolvePlanRequiredPartnerHat,
  summarizeUserSubscriptions,
  type NormalizedPendingSubscription,
  type NormalizedSubscriptionSummaryRow,
  type OperationalHatId,
  type RawPendingPaymentIntentRecord,
  type RawUserSubscriptionRecord,
  type SubscriptionPlanLite,
  type UserHatsSummary,
  type UserSubscriptionsSummary,
} from '@/lib/admin/user-roles-and-subs';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import {
  ManualSubscriptionModal,
  type ManualSubscriptionTargetUser,
} from '@/components/workspaces/superadmin/ManualSubscriptionModal';
import {
  ManageUserRolesModal,
  type ManageUserRolesTarget,
} from '@/components/workspaces/master-control/ManageUserRolesModal';

interface EnrichedUserRow {
  id: string;
  full_name: string;
  email: string;
  role: string;
  isSuperAdmin: boolean;
  hatsSummary: UserHatsSummary;
  subsSummary: UserSubscriptionsSummary;
  ownedListingsCount: number;
  hasApprovedOwnerApp: boolean;
  hasApprovedAdvertiserApp: boolean;
  hasActiveDriver: boolean;
  activeHubManager: boolean;
}

interface DriverKycRow {
  id: string;
  profile_id: string;
  full_name: string;
  kyc_verified: boolean;
  kyc_status: string;
  is_online: boolean;
  is_active: boolean;
  avg_rating: number;
  rating_count: number;
}

type RoleFilterValue = 'all' | OperationalHatId | 'visitor';

const ROLE_FILTER_CHIPS: Array<{ id: RoleFilterValue; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'owner', label: 'Owner' },
  { id: 'advertiser', label: 'Advertiser' },
  { id: 'driver', label: 'PnD Driver' },
  { id: 'staff', label: 'Delegated Staff' },
  { id: 'hub_manager', label: 'Hub Manager' },
  { id: 'mediator', label: 'Mediator' },
  { id: 'admin', label: 'Admin' },
  { id: 'visitor', label: 'Visitor' },
];

type SubscriptionDisplayKind =
  | 'subscribable'
  | 'payout_partner'
  | 'inherits_owner'
  | 'none';

function resolveSubscriptionDisplayKind(
  user: EnrichedUserRow
): SubscriptionDisplayKind {
  const { hats } = user.hatsSummary;
  const hasSubscribableHat =
    hats.includes('owner') || hats.includes('advertiser');
  const hasExistingSub = Boolean(
    user.subsSummary.activeBasePlans.length > 0 ||
      user.subsSummary.activeAddons.length > 0 ||
      user.subsSummary.pendingSubscriptions.length > 0
  );

  if (hasSubscribableHat || hasExistingSub) {
    return 'subscribable';
  }
  if (hats.includes('driver')) {
    return 'payout_partner';
  }
  if (hats.includes('staff')) {
    return 'inherits_owner';
  }
  return 'none';
}

function toManageRolesTarget(u: EnrichedUserRow): ManageUserRolesTarget {
  return {
    id: u.id,
    fullName: u.full_name,
    email: u.email,
    profileRole: u.role,
    isSuperAdmin: u.isSuperAdmin,
    hatsSummary: u.hatsSummary,
    subsSummary: u.subsSummary,
    ownedListingsCount: u.ownedListingsCount,
    hasApprovedOwnerApp: u.hasApprovedOwnerApp,
    hasApprovedAdvertiserApp: u.hasApprovedAdvertiserApp,
    hasActiveDriver: u.hasActiveDriver,
    activeHubManager: u.activeHubManager,
  };
}

function toManualSubTarget(
  u: EnrichedUserRow,
  overrideTrack?: 'owner' | 'advertiser' | null
): ManualSubscriptionTargetUser {
  const base = u.subsSummary.activeBasePlan;
  const inferredTrack: 'owner' | 'advertiser' | null =
    overrideTrack ??
    (u.hatsSummary.hats.includes('owner')
      ? 'owner'
      : u.hatsSummary.hats.includes('advertiser')
        ? 'advertiser'
        : null);
  return {
    id: u.id,
    name: u.full_name,
    email: u.email,
    role: u.role,
    currentPlanTitle: base?.planTitle ?? null,
    currentPlanEndsAt: base?.effectiveEndsAt ?? null,
    currentStatus: base?.status ?? null,
    activeBaseSubscriptionId: base?.id ?? null,
    activePartnerTrack: inferredTrack,
  };
}

// =============================================================================
// COMPACT SUBSCRIPTION / PLANS / PENDING / ADD-ON INSPECTOR MODAL
// =============================================================================
interface SubscriptionInspectTarget {
  userName: string;
  focus: 'plans' | 'pending' | 'addons';
  basePlans: NormalizedSubscriptionSummaryRow[];
  pending: NormalizedPendingSubscription[];
  addons: NormalizedSubscriptionSummaryRow[];
}

function UserSubscriptionsInspectorModal({
  target,
  onClose,
}: {
  target: SubscriptionInspectTarget | null;
  onClose: () => void;
}) {
  const hydrated = useHydrated();
  const isOpen = Boolean(target);
  useModalLock(isOpen, onClose);

  if (!hydrated) return null;

  const headingTitle =
    target?.focus === 'plans'
      ? `Active Base Plans — ${target.userName}`
      : target?.focus === 'pending'
        ? `Pending Approval — ${target.userName}`
        : `Active Add-Ons — ${target?.userName ?? ''}`;

  const headingSubtitle =
    target?.focus === 'plans'
      ? 'All concurrent active Base Plans on this account'
      : target?.focus === 'pending'
        ? 'Submitted subscription orders awaiting Treasury verification'
        : 'Stacked independently on top of the customer’s Base Plan';

  return createPortal(
    <AnimatePresence>
      {isOpen && target && (
        <div
          className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={headingTitle}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
          />
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            className="relative z-10 w-full max-w-md max-h-[80dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3">
              <div className="min-w-0">
                <h4 className="text-xs font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                  {target.focus === 'plans' ? (
                    <Crown className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : target.focus === 'pending' ? (
                    <Clock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  ) : (
                    <Layers className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  )}
                  <span className="truncate">{headingTitle}</span>
                </h4>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  {headingSubtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close subscription details"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
              {target.basePlans.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                    Active Base Plans ({target.basePlans.length})
                  </p>
                  {target.basePlans.map((plan) => (
                    <div
                      key={plan.id}
                      className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2.5 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-[var(--ps-text)]">
                            {plan.planTitle}
                          </span>
                          <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                            {plan.cycleBadge}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                          Status: {plan.status === 'trialing' ? 'Trial' : 'Active'}
                        </p>
                      </div>
                      <span className="shrink-0 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                        {plan.effectiveEndsAt
                          ? `Exp ${formatShortExpiryDate(plan.effectiveEndsAt)}`
                          : 'No expiry'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {target.pending.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                      Pending Approval ({target.pending.length})
                    </p>
                    <Link
                      href="/workspace?tab=payments"
                      onClick={onClose}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-500/25 whitespace-nowrap"
                    >
                      <span>Treasury / Verify</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </Link>
                  </div>
                  {target.pending.map((p) => {
                    const refMeta = [
                      p.paymentRefCode ? `Ref ${p.paymentRefCode}` : null,
                      p.utrRef ? `UTR ${p.utrRef}` : null,
                      typeof p.amountInr === 'number' && p.amountInr > 0
                        ? `₹${p.amountInr.toLocaleString('en-IN')}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <div
                        key={p.id}
                        className="rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-3 py-2.5 space-y-0.5"
                      >
                        <p className="text-xs font-bold text-amber-950 dark:text-amber-200">
                          {p.planTitle}
                        </p>
                        {refMeta && (
                          <p className="font-mono text-[10.5px] text-amber-800 dark:text-amber-300">
                            {refMeta}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {target.addons.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                    Active Add-Ons ({target.addons.length})
                  </p>
                  {target.addons.map((addon) => (
                    <div
                      key={addon.id}
                      className="rounded-xl border border-indigo-500/25 bg-indigo-500/[0.05] px-3 py-2.5 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-[var(--ps-text)]">
                            {addon.planTitle}
                          </span>
                          {addon.stackQuantity > 1 && (
                            <span className="rounded-md bg-indigo-600 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-white">
                              ×{addon.stackQuantity}
                            </span>
                          )}
                          <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                            {addon.cycleBadge}
                          </span>
                        </div>
                        {addon.planSubtitle && (
                          <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                            {addon.planSubtitle}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                        {addon.effectiveEndsAt
                          ? `Exp ${formatShortExpiryDate(addon.effectiveEndsAt)}`
                          : 'Active'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}

// =============================================================================
// MAIN USERS, ROLES & DRIVER KYC TAB
// =============================================================================
export function UsersDriversManagersTab() {
  const [users, setUsers] = useState<EnrichedUserRow[]>([]);
  const [drivers, setDrivers] = useState<DriverKycRow[]>([]);
  const [assignTargetUser, setAssignTargetUser] =
    useState<ManualSubscriptionTargetUser | null>(null);
  const [manageRolesTarget, setManageRolesTarget] =
    useState<ManageUserRolesTarget | null>(null);
  const [inspectSubsTarget, setInspectSubsTarget] =
    useState<SubscriptionInspectTarget | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilterValue>('all');
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const loadData = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const [
        usersRes,
        driversRes,
        driverProfilesRes,
        subsRes,
        plansRes,
        staffDelRes,
        partnerAppsRes,
        listingsRes,
        hubManagersRes,
        pendingIntentsRes,
      ] = await Promise.allSettled([
        supabase
          .from('profiles')
          .select('id, full_name, name, email, role, is_super_admin')
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('drivers')
          .select(
            'id, profile_id, full_name, kyc_verified, kyc_status, is_online, is_active, avg_rating, rating_count'
          )
          .order('created_at', { ascending: false })
          .limit(120),
        supabase
          .from('driver_profiles')
          .select('user_id, kyc_status, is_active')
          .limit(120),
        supabase
          .from('user_subscriptions')
          .select(
            'id, user_id, plan_id, status, starts_at, created_at, ends_at, expires_at, stack_quantity, parent_subscription_id, listing_id, updated_at'
          )
          .in('status', ['active', 'trialing', 'pending', 'pending_payment', 'expired'])
          .order('updated_at', { ascending: false })
          .limit(600),
        supabase
          .from('subscription_plans')
          .select(
            'id, title, name, slug, info, duration_days, price_inr, is_addon, is_default_free, plan_scope, addon_type, applicable_roles'
          ),
        supabase
          .from('staff_delegations')
          .select('staff_id, listing_id, status')
          .eq('status', 'active')
          .limit(500),
        supabase
          .from('partner_applications')
          .select('applicant_id, application_type, status')
          .eq('status', 'approved')
          .limit(500),
        supabase.from('listings').select('owner_id').limit(600),
        supabase
          .from('hub_managers')
          .select('profile_id, is_active')
          .eq('is_active', true)
          .limit(200),
        supabase
          .from('payment_intents')
          .select(
            'id, user_id, purpose, status, intent_code, upi_utr_ref, reference_id, amount_inr, created_at'
          )
          .in('status', [
            'pending_manual',
            'submitted',
            'pending_verification',
            'utr_submitted',
          ])
          .order('created_at', { ascending: false })
          .limit(400),
      ]);

      // 1. Plan catalog map
      const planById = new Map<string, SubscriptionPlanLite>();
      if (
        plansRes.status === 'fulfilled' &&
        !plansRes.value.error &&
        Array.isArray(plansRes.value.data)
      ) {
        for (const p of plansRes.value.data as Array<Record<string, unknown>>) {
          const pid = String(p.id || '');
          if (!pid) continue;
          planById.set(pid, {
            id: pid,
            slug: typeof p.slug === 'string' ? p.slug : null,
            name: typeof p.name === 'string' ? p.name : null,
            title: typeof p.title === 'string' ? p.title : null,
            info: typeof p.info === 'string' ? p.info : null,
            price_inr:
              typeof p.price_inr === 'number'
                ? p.price_inr
                : Number(p.price_inr ?? 0),
            duration_days:
              typeof p.duration_days === 'number'
                ? p.duration_days
                : Number(p.duration_days ?? 30),
            is_addon: p.is_addon === true,
            is_default_free: p.is_default_free === true,
            plan_scope: typeof p.plan_scope === 'string' ? p.plan_scope : null,
            addon_type: typeof p.addon_type === 'string' ? p.addon_type : null,
            applicable_roles: Array.isArray(p.applicable_roles)
              ? (p.applicable_roles as string[]).map((v) => String(v))
              : null,
          });
        }
      }

      // 2. Group subscriptions by user_id
      const subsByUser = new Map<string, RawUserSubscriptionRecord[]>();
      const subById = new Map<string, RawUserSubscriptionRecord>();
      if (
        subsRes.status === 'fulfilled' &&
        !subsRes.value.error &&
        Array.isArray(subsRes.value.data)
      ) {
        for (const s of subsRes.value.data as Array<Record<string, unknown>>) {
          const uid = String(s.user_id || '');
          if (!uid) continue;
          const pid = s.plan_id ? String(s.plan_id) : null;
          const planMeta = pid ? (planById.get(pid) ?? null) : null;
          const arr = subsByUser.get(uid) ?? [];
          const rec: RawUserSubscriptionRecord = {
            id: String(s.id || `${uid}-${pid || arr.length}`),
            user_id: uid,
            plan_id: pid,
            status: typeof s.status === 'string' ? s.status : null,
            starts_at: typeof s.starts_at === 'string' ? s.starts_at : null,
            created_at:
              typeof s.created_at === 'string' ? s.created_at : null,
            ends_at: typeof s.ends_at === 'string' ? s.ends_at : null,
            expires_at: typeof s.expires_at === 'string' ? s.expires_at : null,
            updated_at: typeof s.updated_at === 'string' ? s.updated_at : null,
            stack_quantity:
              typeof s.stack_quantity === 'number'
                ? s.stack_quantity
                : Number(s.stack_quantity ?? 1),
            parent_subscription_id:
              typeof s.parent_subscription_id === 'string'
                ? s.parent_subscription_id
                : null,
            listing_id: typeof s.listing_id === 'string' ? s.listing_id : null,
            admin_notes:
              typeof s.admin_notes === 'string' ? s.admin_notes : null,
            plan: planMeta,
          };
          arr.push(rec);
          subsByUser.set(uid, arr);
          if (rec.id) subById.set(rec.id, rec);
        }
      }

      // 2b. Group unapproved subscription payment_intents by user_id
      const pendingIntentsByUser = new Map<
        string,
        RawPendingPaymentIntentRecord[]
      >();
      if (
        pendingIntentsRes.status === 'fulfilled' &&
        !pendingIntentsRes.value.error &&
        Array.isArray(pendingIntentsRes.value.data)
      ) {
        for (const row of pendingIntentsRes.value.data as Array<
          Record<string, unknown>
        >) {
          const uid = String(row.user_id || '');
          const purpose =
            typeof row.purpose === 'string' ? row.purpose : null;
          const status =
            typeof row.status === 'string' ? row.status : null;
          const upiUtrRef =
            typeof row.upi_utr_ref === 'string' ? row.upi_utr_ref : null;
          if (
            !uid ||
            !isSubscriptionPaymentPurpose(purpose) ||
            !isPendingPaymentIntentStatus(status, upiUtrRef)
          ) {
            continue;
          }
          const refId =
            typeof row.reference_id === 'string' ? row.reference_id : null;
          const matchedSub = refId ? subById.get(refId) : undefined;
          const matchedPlan = refId
            ? (planById.get(refId) ??
              (matchedSub?.plan_id
                ? planById.get(matchedSub.plan_id)
                : undefined))
            : undefined;
          const list = pendingIntentsByUser.get(uid) ?? [];
          list.push({
            id: String(row.id || ''),
            user_id: uid,
            purpose,
            status,
            intent_code:
              typeof row.intent_code === 'string' ? row.intent_code : null,
            upi_utr_ref:
              typeof row.upi_utr_ref === 'string' ? row.upi_utr_ref : null,
            reference_id: refId,
            plan_id: matchedPlan?.id ?? matchedSub?.plan_id ?? null,
            plan_title: matchedPlan?.title || matchedPlan?.name || null,
            amount_inr:
              typeof row.amount_inr === 'number'
                ? row.amount_inr
                : row.amount_inr != null
                  ? Number(row.amount_inr)
                  : null,
            created_at:
              typeof row.created_at === 'string' ? row.created_at : null,
          });
          pendingIntentsByUser.set(uid, list);
        }
      }

      // 3. Drivers (for both KYC table & verified driver hat detection)
      const verifiedDriverUsers = new Set<string>();
      if (
        driversRes.status === 'fulfilled' &&
        !driversRes.value.error &&
        Array.isArray(driversRes.value.data)
      ) {
        const parsedDrivers: DriverKycRow[] = (
          driversRes.value.data as Array<Record<string, unknown>>
        ).map((r) => {
          const profileId = String(r.profile_id || '');
          const kycVerified = Boolean(
            r.kyc_verified === true ||
              String(r.kyc_status || '').toLowerCase() === 'verified'
          );
          const isActive = r.is_active !== false;
          if (profileId && isActive && kycVerified) {
            verifiedDriverUsers.add(profileId);
          }
          return {
            id: String(r.id || ''),
            profile_id: profileId,
            full_name: String(r.full_name || 'Driver'),
            kyc_verified: kycVerified,
            kyc_status: String(
              r.kyc_status || (kycVerified ? 'verified' : 'pending')
            ),
            is_online: Boolean(r.is_online),
            is_active: isActive,
            avg_rating: Number(r.avg_rating || 0),
            rating_count: Number(r.rating_count || 0),
          };
        });
        setDrivers(parsedDrivers);
      }

      if (
        driverProfilesRes.status === 'fulfilled' &&
        !driverProfilesRes.value.error &&
        Array.isArray(driverProfilesRes.value.data)
      ) {
        for (const dp of driverProfilesRes.value.data as Array<
          Record<string, unknown>
        >) {
          const uid = String(dp.user_id || '');
          if (
            uid &&
            dp.is_active !== false &&
            String(dp.kyc_status || '').toLowerCase() === 'verified'
          ) {
            verifiedDriverUsers.add(uid);
          }
        }
      }

      // 4. Active staff delegations count per staff_id
      const staffCountByUser = new Map<string, number>();
      if (
        staffDelRes.status === 'fulfilled' &&
        !staffDelRes.value.error &&
        Array.isArray(staffDelRes.value.data)
      ) {
        const listingSetByStaff = new Map<string, Set<string>>();
        for (const row of staffDelRes.value.data as Array<
          Record<string, unknown>
        >) {
          const sid = String(row.staff_id || '');
          const lid = String(row.listing_id || '');
          if (!sid) continue;
          const set = listingSetByStaff.get(sid) ?? new Set<string>();
          set.add(lid || String(set.size));
          listingSetByStaff.set(sid, set);
        }
        for (const [sid, set] of listingSetByStaff.entries()) {
          staffCountByUser.set(sid, set.size);
        }
      }

      // 5. Approved partner applications per applicant_id
      const approvedTracksByUser = new Map<string, Set<string>>();
      if (
        partnerAppsRes.status === 'fulfilled' &&
        !partnerAppsRes.value.error &&
        Array.isArray(partnerAppsRes.value.data)
      ) {
        for (const app of partnerAppsRes.value.data as Array<
          Record<string, unknown>
        >) {
          const uid = String(app.applicant_id || '');
          const appType = String(app.application_type || '')
            .trim()
            .toLowerCase();
          if (!uid || !appType) continue;
          const set = approvedTracksByUser.get(uid) ?? new Set<string>();
          set.add(appType);
          approvedTracksByUser.set(uid, set);
        }
      }

      // 6. Owned listings count per owner_id
      const ownedListingsByUser = new Map<string, number>();
      if (
        listingsRes.status === 'fulfilled' &&
        !listingsRes.value.error &&
        Array.isArray(listingsRes.value.data)
      ) {
        for (const row of listingsRes.value.data as Array<
          Record<string, unknown>
        >) {
          const oid = String(row.owner_id || '');
          if (!oid) continue;
          ownedListingsByUser.set(oid, (ownedListingsByUser.get(oid) ?? 0) + 1);
        }
      }

      // 7. Active hub_managers count per profile_id
      const hubManagerCountByUser = new Map<string, number>();
      if (
        hubManagersRes.status === 'fulfilled' &&
        !hubManagersRes.value.error &&
        Array.isArray(hubManagersRes.value.data)
      ) {
        for (const hm of hubManagersRes.value.data as Array<
          Record<string, unknown>
        >) {
          const pid = String(hm.profile_id || '');
          if (!pid) continue;
          hubManagerCountByUser.set(
            pid,
            (hubManagerCountByUser.get(pid) ?? 0) + 1
          );
        }
      }

      // 8. Build enriched users via shared normalizers
      let rawProfileRows: Array<Record<string, unknown>> = [];
      if (
        usersRes.status === 'fulfilled' &&
        !usersRes.value.error &&
        Array.isArray(usersRes.value.data)
      ) {
        rawProfileRows = usersRes.value.data as Array<Record<string, unknown>>;
      } else {
        const fallback = await supabase
          .from('profiles')
          .select('id, full_name, email, role')
          .order('created_at', { ascending: false })
          .limit(200);
        if (Array.isArray(fallback.data)) {
          rawProfileRows = fallback.data as Array<Record<string, unknown>>;
        }
      }

      const now = new Date();
      const enriched: EnrichedUserRow[] = rawProfileRows
        .filter((r) => Boolean(r.id))
        .map((r) => {
          const id = String(r.id || '');
          const role = String(r.role || 'visitor').trim().toLowerCase();
          const isSuperAdminFlag = Boolean(
            r.is_super_admin === true || role === 'super_admin'
          );
          const approvedTracksSet = approvedTracksByUser.get(id) ?? new Set();
          const approvedTracks = Array.from(approvedTracksSet);
          const ownedListingsCount = ownedListingsByUser.get(id) ?? 0;
          const activeStaffDelegationsCount = staffCountByUser.get(id) ?? 0;
          const activeHubManagerCount = hubManagerCountByUser.get(id) ?? 0;
          const hasActiveDriver = verifiedDriverUsers.has(id);

          const subsSummary = summarizeUserSubscriptions(
            subsByUser.get(id) ?? [],
            now,
            pendingIntentsByUser.get(id) ?? []
          );

          const hasActiveAdvertiserSub = subsSummary.activeBasePlans.some(
            (p) => resolvePlanRequiredPartnerHat(p) === 'advertiser'
          );

          const hatsSummary = deriveUserHats({
            profileRole: role,
            isSuperAdminFlag,
            ownedListingsCount,
            approvedPartnerTracks: approvedTracks,
            hasActiveAdvertiserSub,
            hasVerifiedDriverProfile: hasActiveDriver,
            activeStaffDelegationsCount,
            activeHubManagerCount,
          });

          return {
            id,
            full_name: String(r.full_name || r.name || r.email || 'User').trim(),
            email: String(r.email || '').trim(),
            role,
            isSuperAdmin: hatsSummary.hats.includes('super_admin'),
            hatsSummary,
            subsSummary,
            ownedListingsCount,
            hasApprovedOwnerApp: Boolean(
              approvedTracksSet.has('business_owner') ||
                approvedTracksSet.has('owner')
            ),
            hasApprovedAdvertiserApp: approvedTracksSet.has('advertiser'),
            hasActiveDriver,
            activeHubManager: activeHubManagerCount > 0,
          };
        });

      setUsers(enriched);
    } catch {
      // Non-blocking
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadData();
    });
  }, [loadData]);

  const handleToggleDriverKyc = async (driver: DriverKycRow) => {
    const nextVal = !driver.kyc_verified;
    const nextStatus = nextVal ? 'verified' : 'suspended';

    const ok = await confirm({
      title: nextVal
        ? `Approve Driver KYC for ${driver.full_name}?`
        : `Suspend Driver KYC for ${driver.full_name}?`,
      description: nextVal
        ? 'Marks this driver KYC-verified so they can accept live Pick N Drop dispatches.'
        : 'Suspends this driver immediately and prevents them from accepting new Pick N Drop orders.',
      caution: nextVal
        ? 'Verify driving license and vehicle documents before approving.'
        : 'Driver will remain unable to go online until KYC is re-approved.',
      confirmLabel: nextVal ? 'Approve KYC' : 'Suspend KYC',
      variant: nextVal ? 'warning' : 'danger',
    });
    if (!ok) return;

    setAppStatus(
      'saving',
      nextVal ? 'Approving driver KYC…' : 'Suspending driver KYC…'
    );
    const { error } = await guardWrite(
      supabase
        .from('drivers')
        .update({ kyc_verified: nextVal, kyc_status: nextStatus })
        .eq('id', driver.id)
        .select(),
      'Drivers'
    );
    if (error) {
      setAppStatus('error', error.message);
      return;
    }
    setDrivers((prev) =>
      prev.map((d) =>
        d.id === driver.id
          ? { ...d, kyc_verified: nextVal, kyc_status: nextStatus }
          : d
      )
    );
    setAppStatus(
      'success',
      nextVal ? 'Driver KYC approved.' : 'Driver KYC suspended.'
    );
    void loadData();
  };

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter === 'visitor') {
        if (!u.hatsSummary.isVisitorOnly) return false;
      } else if (roleFilter !== 'all') {
        if (!u.hatsSummary.hats.includes(roleFilter)) return false;
      }
      if (!q) return true;
      const hatText = u.hatsSummary.hats
        .map((h) => formatHatPillLabel(h, u.hatsSummary.staffShopCount))
        .join(' ');
      const planText = [
        ...u.subsSummary.activeBasePlans.map((p) => p.planTitle),
        ...u.subsSummary.pendingSubscriptions.map((p) => p.planTitle),
      ].join(' ');
      return `${u.full_name} ${u.email} ${u.role} ${hatText} ${planText}`
        .toLowerCase()
        .includes(q);
    });
  }, [users, search, roleFilter]);

  const renderRoleHats = (u: EnrichedUserRow) => {
    if (u.hatsSummary.isVisitorOnly) {
      return (
        <span className="inline-flex items-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
          Visitor
        </span>
      );
    }
    return (
      <div className="flex flex-wrap items-center gap-1">
        {u.hatsSummary.hats.map((hat) => (
          <span
            key={hat}
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${HAT_DISPLAY_META[hat].pillClass}`}
          >
            {formatHatPillLabel(hat, u.hatsSummary.staffShopCount)}
          </span>
        ))}
      </div>
    );
  };

  const renderSubscriptionCell = (u: EnrichedUserRow) => {
    const kind = resolveSubscriptionDisplayKind(u);

    if (kind === 'payout_partner') {
      return (
        <span className="inline-flex items-center rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ps-text-muted)] whitespace-nowrap">
          Payout Partner
        </span>
      );
    }

    if (kind === 'inherits_owner') {
      return (
        <span className="inline-flex items-center rounded-md border border-teal-500/25 bg-teal-500/[0.06] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ps-text-muted)] whitespace-nowrap">
          Inherits Owner Plan
        </span>
      );
    }

    if (kind === 'none') {
      return (
        <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
          —
        </span>
      );
    }

    const activeBasePlans = u.subsSummary.activeBasePlans;
    const activeBase = activeBasePlans[0] ?? null;
    const extraPlansCount = Math.max(0, activeBasePlans.length - 1);
    const activeAddons = u.subsSummary.activeAddons;
    const pendingSubs = u.subsSummary.pendingSubscriptions;
    const lastExpired = u.subsSummary.lastExpiredPlan;

    const allPlansTooltip = activeBasePlans
      .map(
        (p) =>
          `${p.planTitle}${p.effectiveEndsAt ? ` (Exp ${formatShortExpiryDate(p.effectiveEndsAt)})` : ''}`
      )
      .join(' • ');

    const pendingTooltip = pendingSubs
      .map((p) =>
        [
          p.planTitle,
          p.paymentRefCode ? `Ref ${p.paymentRefCode}` : null,
          p.utrRef ? `UTR ${p.utrRef}` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      )
      .join(' • ');

    const openInspector = (focus: 'plans' | 'pending' | 'addons') => {
      setInspectSubsTarget({
        userName: u.full_name,
        focus,
        basePlans: activeBasePlans,
        pending: pendingSubs,
        addons: activeAddons,
      });
    };

    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {activeBase ? (
          <span
            title={allPlansTooltip}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap"
          >
            <Crown className="h-3 w-3 shrink-0" />
            <span>
              {activeBase.planTitle}
              {activeBase.effectiveEndsAt
                ? ` · Exp ${formatShortExpiryDate(activeBase.effectiveEndsAt)}`
                : ''}
            </span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--ps-text-muted)] whitespace-nowrap">
            <Crown className="h-3 w-3 shrink-0 opacity-70" />
            <span>Free Tier</span>
          </span>
        )}

        {extraPlansCount > 0 && (
          <button
            type="button"
            title={allPlansTooltip}
            onClick={() => openInspector('plans')}
            data-testid={`user-extra-plans-badge-${u.id}`}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/25 cursor-pointer whitespace-nowrap"
          >
            <span>
              +{extraPlansCount} Plan{extraPlansCount === 1 ? '' : 's'}
            </span>
          </button>
        )}

        {pendingSubs.length > 0 && (
          <button
            type="button"
            title={pendingTooltip}
            onClick={() => openInspector('pending')}
            data-testid={`user-pending-plan-badge-${u.id}`}
            className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 cursor-pointer whitespace-nowrap"
          >
            <Clock className="h-2.5 w-2.5 shrink-0" />
            <span>
              Pending{pendingSubs.length > 1 ? ` (${pendingSubs.length})` : ''}
            </span>
          </button>
        )}

        {!activeBase && lastExpired?.effectiveEndsAt && (
          <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ps-text-muted)] whitespace-nowrap">
            Expired {formatShortExpiryDate(lastExpired.effectiveEndsAt)}
          </span>
        )}

        {activeAddons.length > 0 && (
          <button
            type="button"
            onClick={() => openInspector('addons')}
            data-testid={`user-addons-badge-${u.id}`}
            className="inline-flex items-center gap-1 rounded-md border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 cursor-pointer whitespace-nowrap"
          >
            <Layers className="h-2.5 w-2.5 shrink-0" />
            <span>
              +{activeAddons.length} Add-on
              {activeAddons.length === 1 ? '' : 's'}
            </span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div
      data-testid="users-drivers-managers-tab"
      className="space-y-5 min-w-0 max-w-full overflow-x-clip text-xs"
    >
      {/* Users & Roles Table */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-1.5">
              <Users className="w-4 h-4 text-[var(--ps-accent)]" />
              <span>Users, Multi-Hat Roles &amp; Subscriptions</span>
            </h3>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              Stack partner hats (Owner, Advertiser, PnD Driver) independently of internal roles while keeping Base Plans and Add-Ons cleanly separated.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="h-9 px-3 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>

        <WorkspaceTableToolbar
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search name, email, hat, or active plan…"
          hasActiveFilters={Boolean(search || roleFilter !== 'all')}
          onResetFilters={() => {
            setSearch('');
            setRoleFilter('all');
          }}
        >
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            {ROLE_FILTER_CHIPS.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setRoleFilter(chip.id)}
                className={`h-8 px-2.5 rounded-full text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                  roleFilter === chip.id
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </WorkspaceTableToolbar>

        {isLoading ? (
          <div className="space-y-2.5" aria-busy="true">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
              >
                <div className="space-y-1.5 flex-1">
                  <div className="dd-shimmer h-3.5 w-36 rounded-md" />
                  <div className="dd-shimmer h-3 w-48 rounded-md" />
                </div>
                <div className="dd-shimmer h-10 w-36 rounded-xl" />
              </div>
            ))}
          </div>
        ) : (
          <>
            {/* Mobile stacked cards */}
            <div className="space-y-2.5 md:hidden">
              {filteredUsers.map((u) => {
                const subKind = resolveSubscriptionDisplayKind(u);
                const showAssignPlan = subKind === 'subscribable';
                return (
                  <div
                    key={u.id}
                    className="min-w-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-[var(--ps-text)] truncate">
                          {u.full_name}
                        </p>
                        <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                          {u.email || 'No email'}
                        </p>
                      </div>
                    </div>

                    {/* Active Hats */}
                    <div>{renderRoleHats(u)}</div>

                    {/* Subscription Status */}
                    <div>{renderSubscriptionCell(u)}</div>

                    {/* Actions */}
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {u.isSuperAdmin ? (
                        <span
                          title="Managed via SQL migration only"
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 text-[11px] font-bold text-rose-700 dark:text-rose-300 select-none"
                        >
                          <Lock className="h-3.5 w-3.5 shrink-0" />
                          <span>Super Admin · Locked</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setManageRolesTarget(toManageRolesTarget(u))
                          }
                          data-testid={`manage-roles-mobile-${u.id}`}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                        >
                          <UserCog className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>Manage Roles</span>
                        </button>
                      )}

                      {showAssignPlan && (
                        <button
                          type="button"
                          onClick={() =>
                            setAssignTargetUser(toManualSubTarget(u))
                          }
                          data-testid={`assign-plan-user-mobile-${u.id}`}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
                        >
                          <Crown className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>Assign Plan</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block">
              <ResponsiveTableScroll>
                <table className="w-full text-left border-collapse min-w-[780px]">
                  <thead>
                    <tr className="border-b border-[var(--ps-border)] text-[10px] uppercase tracking-wider text-[var(--ps-text-muted)]">
                      <th className="py-2 px-3">User</th>
                      <th className="py-2 px-3">Roles &amp; Hats</th>
                      <th className="py-2 px-3">Subscription</th>
                      <th className="py-2 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ps-border)]/60">
                    {filteredUsers.map((u) => {
                      const subKind = resolveSubscriptionDisplayKind(u);
                      const showAssignPlan = subKind === 'subscribable';
                      return (
                        <tr key={u.id} className="text-xs align-middle">
                          <td className="py-2.5 px-3 max-w-[210px]">
                            <p className="font-semibold text-[var(--ps-text)] truncate">
                              {u.full_name}
                            </p>
                            <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                              {u.email || 'No email'}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 max-w-[250px]">
                            {renderRoleHats(u)}
                          </td>
                          <td className="py-2.5 px-3">
                            {renderSubscriptionCell(u)}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {showAssignPlan && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAssignTargetUser(toManualSubTarget(u))
                                  }
                                  data-testid={`assign-plan-user-${u.id}`}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer whitespace-nowrap"
                                >
                                  <Crown className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                                  <span>Assign Plan</span>
                                </button>
                              )}

                              {u.isSuperAdmin ? (
                                <span
                                  data-testid={`locked-superadmin-badge-${u.id}`}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-[11px] font-bold text-rose-700 dark:text-rose-300 select-none"
                                  title="Managed via SQL migration only"
                                >
                                  <Lock className="h-3.5 w-3.5 shrink-0" />
                                  <span>Super Admin · Locked</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setManageRolesTarget(toManageRolesTarget(u))
                                  }
                                  data-testid={`manage-roles-btn-${u.id}`}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer whitespace-nowrap"
                                >
                                  <UserCog className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                                  <span>Manage Roles</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ResponsiveTableScroll>
            </div>
          </>
        )}
      </section>

      {/* Driver KYC Approvals */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
        <h3 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-1.5">
          <Truck className="w-4 h-4 text-amber-500" />
          <span>Driver KYC Verification ({drivers.length})</span>
        </h3>
        {isLoading ? (
          <div className="space-y-2" aria-busy="true">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
              >
                <div className="dd-shimmer h-3.5 w-40 rounded-md" />
                <div className="dd-shimmer h-10 w-28 rounded-xl" />
              </div>
            ))}
          </div>
        ) : (
          <ResponsiveTableScroll>
            <table className="w-full text-left border-collapse min-w-[540px]">
              <thead>
                <tr className="border-b border-[var(--ps-border)] text-[10px] uppercase tracking-wider text-[var(--ps-text-muted)]">
                  <th className="py-2 px-3">Driver</th>
                  <th className="py-2 px-3">Shift</th>
                  <th className="py-2 px-3">KYC Status</th>
                  <th className="py-2 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ps-border)]/60">
                {drivers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="py-6 text-center text-[var(--ps-text-muted)]"
                    >
                      No registered drivers found.
                    </td>
                  </tr>
                ) : (
                  drivers.map((d) => (
                    <tr key={d.id} className="text-xs">
                      <td className="py-2 px-3 font-semibold text-[var(--ps-text)]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{d.full_name}</span>
                          {d.rating_count > 0 && (
                            <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                              ★ {d.avg_rating.toFixed(1)} ({d.rating_count})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-[var(--ps-text-muted)]">
                        {d.is_online ? 'Online' : 'Offline'}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            d.kyc_verified
                              ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {d.kyc_verified ? (
                            <BadgeCheck className="w-3 h-3" />
                          ) : (
                            <Shield className="w-3 h-3" />
                          )}
                          {d.kyc_verified ? 'Verified' : 'Pending KYC'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => void handleToggleDriverKyc(d)}
                          className={`h-8 px-3 rounded-lg font-bold text-xs cursor-pointer ${
                            d.kyc_verified
                              ? 'border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                              : 'bg-emerald-600 text-white'
                          }`}
                        >
                          {d.kyc_verified ? 'Suspend KYC' : 'Approve KYC'}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </ResponsiveTableScroll>
        )}
      </section>

      {confirmDialog}

      <ManageUserRolesModal
        isOpen={Boolean(manageRolesTarget)}
        user={manageRolesTarget}
        onClose={() => setManageRolesTarget(null)}
        onSaved={() => void loadData()}
        onUnlockAndAssignPlan={(target, track) => {
          const matchedUser = users.find((u) => u.id === target.id);
          if (matchedUser) {
            setAssignTargetUser(toManualSubTarget(matchedUser, track));
          } else {
            setAssignTargetUser({
              id: target.id,
              name: target.fullName,
              email: target.email,
              role: track,
              activePartnerTrack: track,
            });
          }
        }}
      />

      <UserSubscriptionsInspectorModal
        target={inspectSubsTarget}
        onClose={() => setInspectSubsTarget(null)}
      />

      <ManualSubscriptionModal
        isOpen={Boolean(assignTargetUser)}
        targetUser={assignTargetUser}
        onClose={() => setAssignTargetUser(null)}
        onAssigned={() => void loadData()}
      />
    </div>
  );
}

export default UsersDriversManagersTab;
