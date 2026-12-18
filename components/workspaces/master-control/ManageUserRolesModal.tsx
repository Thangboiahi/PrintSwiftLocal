'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Building2,
  Check,
  Crown,
  Loader2,
  Lock,
  Megaphone,
  Shield,
  Store,
  Truck,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import {
  formatShortExpiryDate,
  HAT_DISPLAY_META,
  formatHatPillLabel,
  type UserHatsSummary,
  type UserSubscriptionsSummary,
} from '@/lib/admin/user-roles-and-subs';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { supabase } from '@/lib/supabase/client';

export type InternalRoleSelection = 'none' | 'admin' | 'hub_manager' | 'mediator';

export interface ManageUserRolesTarget {
  id: string;
  fullName: string;
  email: string;
  profileRole: string;
  isSuperAdmin: boolean;
  hatsSummary: UserHatsSummary;
  subsSummary: UserSubscriptionsSummary;
  ownedListingsCount: number;
  hasApprovedOwnerApp: boolean;
  hasApprovedAdvertiserApp: boolean;
  hasActiveDriver: boolean;
  activeHubManager: boolean;
}

export interface ManageUserRolesModalProps {
  isOpen: boolean;
  user: ManageUserRolesTarget | null;
  onClose: () => void;
  onSaved: () => void;
  onUnlockAndAssignPlan?: (
    target: ManageUserRolesTarget,
    track: 'owner' | 'advertiser'
  ) => void;
}

const INTERNAL_ROLE_OPTIONS: Array<{
  id: InternalRoleSelection;
  label: string;
  hint: string;
}> = [
  {
    id: 'none',
    label: 'None',
    hint: 'No internal civic or platform staff role',
  },
  {
    id: 'hub_manager',
    label: 'Hub Manager',
    hint: 'Manages hub dispatch, KYC queue & local operations',
  },
  {
    id: 'mediator',
    label: 'Dispatch Mediator',
    hint: 'Mediates Pick N Drop & vehicle booking handovers',
  },
  {
    id: 'admin',
    label: 'Admin',
    hint: 'Civic moderator & platform support desk',
  },
];

function resolveInitialInternalRole(
  user: ManageUserRolesTarget | null
): InternalRoleSelection {
  if (!user) return 'none';
  const roleNorm = String(user.profileRole || '').trim().toLowerCase();
  if (
    roleNorm === 'admin' ||
    roleNorm === 'listing_moderator' ||
    roleNorm === 'verification_officer' ||
    roleNorm === 'community_moderator' ||
    roleNorm === 'customer_support' ||
    roleNorm === 'finance_admin' ||
    roleNorm === 'analytics_viewer'
  ) {
    return 'admin';
  }
  if (roleNorm === 'hub_manager' || user.activeHubManager) {
    return 'hub_manager';
  }
  if (roleNorm === 'mediator' || roleNorm === 'dispatch_mediator') {
    return 'mediator';
  }
  return 'none';
}

export function ManageUserRolesModal({
  isOpen,
  user,
  onClose,
  onSaved,
  onUnlockAndAssignPlan,
}: ManageUserRolesModalProps) {
  const hydrated = useHydrated();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [ownerEnabled, setOwnerEnabled] = useState(false);
  const [advertiserEnabled, setAdvertiserEnabled] = useState(false);
  const [driverEnabled, setDriverEnabled] = useState(false);
  const [internalRole, setInternalRole] = useState<InternalRoleSelection>('none');
  const [isSaving, setIsSaving] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useModalLock(isOpen, () => {
    if (!isSaving && !isUnlocking) onClose();
  });

  const initialState = useMemo(() => {
    if (!user) {
      return {
        owner: false,
        advertiser: false,
        driver: false,
        internal: 'none' as InternalRoleSelection,
      };
    }
    return {
      owner: Boolean(
        user.hatsSummary.hats.includes('owner') || user.hasApprovedOwnerApp
      ),
      advertiser: Boolean(
        user.hatsSummary.hats.includes('advertiser') ||
          user.hasApprovedAdvertiserApp
      ),
      driver: Boolean(
        user.hatsSummary.hats.includes('driver') || user.hasActiveDriver
      ),
      internal: resolveInitialInternalRole(user),
    };
  }, [user]);

  useEffect(() => {
    if (!isOpen || !user) return;
    setOwnerEnabled(initialState.owner);
    setAdvertiserEnabled(initialState.advertiser);
    setDriverEnabled(initialState.driver);
    setInternalRole(initialState.internal);
    setErrorMsg(null);
  }, [isOpen, user, initialState]);

  const hasChanges = useMemo(() => {
    return (
      ownerEnabled !== initialState.owner ||
      advertiserEnabled !== initialState.advertiser ||
      driverEnabled !== initialState.driver ||
      internalRole !== initialState.internal
    );
  }, [ownerEnabled, advertiserEnabled, driverEnabled, internalRole, initialState]);

  const canQuickUnlockOwner = Boolean(
    user &&
      !user.isSuperAdmin &&
      !user.hatsSummary.hats.includes('owner') &&
      !user.hatsSummary.hats.includes('advertiser')
  );

  const postRoleUpdate = async (payload: Record<string, unknown>) => {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch('/api/admin/users/manage-roles', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
    };

    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Unable to update user roles.');
    }
  };

  const handleSave = async () => {
    if (!user || user.isSuperAdmin || !hasChanges || isSaving) return;

    const revokingOwner = initialState.owner && !ownerEnabled;
    const revokingAdvertiser = initialState.advertiser && !advertiserEnabled;
    const activeBase = user.subsSummary.activeBasePlan;
    const activeAddonsCount = user.subsSummary.activeAddons.length;

    if ((revokingOwner || revokingAdvertiser) && activeBase) {
      const revokedLabels = [
        revokingOwner ? 'Listing Owner' : null,
        revokingAdvertiser ? 'Bulletin Advertiser' : null,
      ]
        .filter((v): v is string => Boolean(v))
        .join(' & ');

      const ok = await confirm({
        title: `Revoke ${revokedLabels} Role with Active Plan?`,
        description: `${user.fullName} currently holds an active paid subscription ("${activeBase.planTitle}"). Revoking this partner role removes workspace access while the subscription remains active.`,
        caution:
          'You can re-enable this role anytime without deleting their listings or billing history.',
        impactSummary: [
          `Account: ${user.fullName} (${user.email || user.id.slice(0, 8)})`,
          `Active Plan: ${activeBase.planTitle}${activeBase.effectiveEndsAt ? ` · Exp ${formatShortExpiryDate(activeBase.effectiveEndsAt)}` : ''}`,
          ...(activeAddonsCount > 0
            ? [`Active Add-Ons: +${activeAddonsCount} pack(s)`]
            : []),
          `Revoking: ${revokedLabels}`,
        ],
        confirmLabel: 'Confirm Revocation',
        variant: 'danger',
      });
      if (!ok) return;
    }

    setIsSaving(true);
    setErrorMsg(null);
    setAppStatus('saving', `Updating roles for ${user.fullName}…`);
    try {
      await postRoleUpdate({
        targetUserId: user.id,
        partnerHats: {
          owner: ownerEnabled,
          advertiser: advertiserEnabled,
          driver: driverEnabled,
        },
        internalRole,
      });

      setAppStatus('success', `Updated roles for ${user.fullName}.`);
      onSaved();
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to update user roles.';
      setErrorMsg(msg);
      setAppStatus('error', msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleUnlockAndAssign = async (track: 'owner' | 'advertiser') => {
    if (!user || user.isSuperAdmin || isUnlocking) return;
    setIsUnlocking(true);
    setErrorMsg(null);
    setAppStatus(
      'saving',
      `Unlocking ${track === 'advertiser' ? 'Advertiser' : 'Listing Owner'} role for ${user.fullName}…`
    );
    try {
      await postRoleUpdate({
        targetUserId: user.id,
        ensurePartnerHat: track,
      });
      setAppStatus(
        'success',
        `Activated ${track === 'advertiser' ? 'Bulletin Advertiser' : 'Listing Owner'} role for ${user.fullName}.`
      );
      onSaved();
      onClose();
      onUnlockAndAssignPlan?.(user, track);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to unlock partner role.';
      setErrorMsg(msg);
      setAppStatus('error', msg);
    } finally {
      setIsUnlocking(false);
    }
  };

  if (!hydrated) return null;

  return createPortal(
    <>
      <AnimatePresence>
        {isOpen && user && (
          <div
            className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="manage-user-roles-title"
          >
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => {
                if (!isSaving && !isUnlocking) onClose();
              }}
              className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
            />

            {/* Modal panel */}
            <motion.div
              initial={{ opacity: 0, y: 18, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.98 }}
              transition={{ duration: 0.18 }}
              className="relative z-10 flex w-full max-w-lg max-h-[90dvh] flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 border-b border-[var(--ps-border)] px-4 py-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <UserCog className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                    <h3
                      id="manage-user-roles-title"
                      className="text-sm font-extrabold text-[var(--ps-text)] truncate"
                    >
                      Manage Roles — {user.fullName}
                    </h3>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)] truncate">
                    {user.email || user.id.slice(0, 12)}
                  </p>
                  {/* Active Hats Preview */}
                  <div className="mt-2 flex flex-wrap items-center gap-1">
                    {user.hatsSummary.isVisitorOnly ? (
                      <span className="inline-flex items-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                        Visitor
                      </span>
                    ) : (
                      user.hatsSummary.hats.map((hat) => (
                        <span
                          key={hat}
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${HAT_DISPLAY_META[hat].pillClass}`}
                        >
                          {formatHatPillLabel(hat, user.hatsSummary.staffShopCount)}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (!isSaving && !isUnlocking) onClose();
                  }}
                  aria-label="Close role manager"
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-4">
                {errorMsg && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {user.isSuperAdmin ? (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
                    <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      <p className="font-bold">Super Admin Account · Locked</p>
                      <p className="mt-0.5 text-[11px] opacity-90">
                        Super Admin privileges are protected by database immutability triggers and cannot be altered from the UI.
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Quick Shortcut for Driver-only or Visitor accounts */}
                    {canQuickUnlockOwner && (
                      <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.07] p-3 space-y-2.5">
                        <div className="flex items-start gap-2">
                          <Crown className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[var(--ps-text)]">
                              Need to assign a Business or Advertiser plan?
                            </p>
                            <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                              {user.hatsSummary.hats.includes('driver')
                                ? 'Drivers are payout partners by default. Unlocking Listing Owner preserves their PnD Driver workspace untouched.'
                                : 'Activate a partner role first so the account can hold a paid Base Plan and access its workspace.'}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isUnlocking || isSaving}
                            onClick={() => void handleUnlockAndAssign('owner')}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 disabled:opacity-50 cursor-pointer"
                          >
                            {isUnlocking ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Crown className="h-3.5 w-3.5" />
                            )}
                            <span>Unlock Role &amp; Assign Plan</span>
                          </button>
                          <button
                            type="button"
                            disabled={isUnlocking || isSaving}
                            onClick={() => void handleUnlockAndAssign('advertiser')}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-50 cursor-pointer"
                          >
                            <Megaphone className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                            <span>Unlock Advertiser &amp; Assign Plan</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Section 1: Stackable Partner Hats */}
                    <div className="space-y-2">
                      <div>
                        <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Stackable Partner Roles
                        </p>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Toggle multiple partner workspaces simultaneously without overwriting existing hats.
                        </p>
                      </div>

                      <div className="space-y-2">
                        {/* Listing Owner */}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={ownerEnabled}
                          onClick={() => setOwnerEnabled((v) => !v)}
                          className={`w-full min-h-[48px] flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition cursor-pointer ${
                            ownerEnabled
                              ? 'border-sky-500/45 bg-sky-500/[0.07]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <Store className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[var(--ps-text)]">
                                Listing Owner
                              </p>
                              <p className="text-[11px] text-[var(--ps-text-muted)]">
                                Business storefronts, catalogues, bookings &amp; fleet listings
                                {user.ownedListingsCount > 0
                                  ? ` · Owns ${user.ownedListingsCount} listing${user.ownedListingsCount === 1 ? '' : 's'}`
                                  : ''}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                              ownerEnabled
                                ? 'border-sky-600 bg-sky-600'
                                : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]'
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                                ownerEnabled ? 'translate-x-5' : 'translate-x-1'
                              }`}
                            />
                          </span>
                        </button>

                        {/* Bulletin Advertiser */}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={advertiserEnabled}
                          onClick={() => setAdvertiserEnabled((v) => !v)}
                          className={`w-full min-h-[48px] flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition cursor-pointer ${
                            advertiserEnabled
                              ? 'border-rose-500/45 bg-rose-500/[0.07]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[var(--ps-text)]">
                                Bulletin Advertiser
                              </p>
                              <p className="text-[11px] text-[var(--ps-text-muted)]">
                                Community bulletin board promotions, jobs &amp; announcements
                              </p>
                            </div>
                          </div>
                          <span
                            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                              advertiserEnabled
                                ? 'border-rose-600 bg-rose-600'
                                : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]'
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                                advertiserEnabled ? 'translate-x-5' : 'translate-x-1'
                              }`}
                            />
                          </span>
                        </button>

                        {/* PnD Driver */}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={driverEnabled}
                          onClick={() => setDriverEnabled((v) => !v)}
                          className={`w-full min-h-[48px] flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition cursor-pointer ${
                            driverEnabled
                              ? 'border-amber-500/45 bg-amber-500/[0.08]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <Truck className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[var(--ps-text)]">
                                PnD Driver
                              </p>
                              <p className="text-[11px] text-[var(--ps-text-muted)]">
                                Pick N Drop verified payout partner &amp; delivery dispatch
                              </p>
                            </div>
                          </div>
                          <span
                            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                              driverEnabled
                                ? 'border-amber-600 bg-amber-600'
                                : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]'
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                                driverEnabled ? 'translate-x-5' : 'translate-x-1'
                              }`}
                            />
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Section 2: Internal Platform Role */}
                    <div className="space-y-2">
                      <div>
                        <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Internal Platform Role
                        </p>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Independent of partner roles above — assigning an internal role never erases Owner, Advertiser, or Driver access.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {INTERNAL_ROLE_OPTIONS.map((opt) => {
                          const selected = internalRole === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setInternalRole(opt.id)}
                              className={`min-h-[44px] rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                                selected
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:border-[var(--ps-accent)]/50'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                                  <Shield className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                                  <span>{opt.label}</span>
                                </span>
                                {selected && (
                                  <Check className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                                )}
                              </div>
                              <p className="mt-0.5 text-[10.5px] text-[var(--ps-text-muted)] leading-snug">
                                {opt.hint}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Section 3: Read-Only Delegated Staff Info */}
                    {user.hatsSummary.staffShopCount > 0 && (
                      <div className="rounded-xl border border-teal-500/30 bg-teal-500/[0.07] p-3 flex items-start gap-2.5">
                        <Users className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[var(--ps-text)]">
                            Delegated Staff ({user.hatsSummary.staffShopCount}{' '}
                            {user.hatsSummary.staffShopCount === 1
                              ? 'listing'
                              : 'listings'}
                            )
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                            Active via <code className="font-mono">staff_delegations</code>. Staff inherit the listing owner’s plan and are managed by the business owner.
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Active Subscription Context */}
                    {user.subsSummary.activeBasePlan && (
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Building2 className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
                          <span className="text-[11px] font-semibold text-[var(--ps-text)] truncate">
                            Active Base Plan: {user.subsSummary.activeBasePlan.planTitle}
                            {user.subsSummary.activeBasePlan.effectiveEndsAt
                              ? ` · Exp ${formatShortExpiryDate(user.subsSummary.activeBasePlan.effectiveEndsAt)}`
                              : ''}
                          </span>
                        </div>
                        {user.subsSummary.activeAddons.length > 0 && (
                          <span className="shrink-0 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                            +{user.subsSummary.activeAddons.length} Add-on
                          </span>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Footer */}
              <div className="flex items-center justify-end gap-2 border-t border-[var(--ps-border)] bg-[var(--ps-bg)]/60 px-4 py-3">
                <button
                  type="button"
                  disabled={isSaving || isUnlocking}
                  onClick={onClose}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
                {!user.isSuperAdmin && (
                  <button
                    type="button"
                    disabled={!hasChanges || isSaving || isUnlocking}
                    onClick={() => void handleSave()}
                    data-testid="manage-roles-save-btn"
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 disabled:opacity-50 cursor-pointer"
                  >
                    {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Save Roles</span>
                  </button>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      {confirmDialog}
    </>,
    document.body
  );
}

export default ManageUserRolesModal;
