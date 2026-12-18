'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  CreditCard,
  Crown,
  Layers,
  Loader2,
  Minus,
  Plus,
  ShieldCheck,
  Sparkles,
  UserSearch,
} from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import {
  isAddonCompatibleWithTrack,
  isAddonPlanMeta,
  resolvePlanRequiredPartnerHat,
} from '@/lib/admin/user-roles-and-subs';

export type ManualAssignmentMode =
  | 'comp_grant'
  | 'offline_upi_cash'
  | 'partner_trial';

export type ManualSubscriptionModeTab = 'base' | 'addon';

export interface ManualSubscriptionTargetUser {
  id: string;
  name: string;
  email?: string | null;
  role?: string | null;
  currentPlanTitle?: string | null;
  currentPlanEndsAt?: string | null;
  currentStatus?: string | null;
  activeBaseSubscriptionId?: string | null;
  activePartnerTrack?: 'owner' | 'advertiser' | null;
}

interface ActivePlanOption {
  id: string;
  title: string;
  slug: string;
  duration_days: number;
  price_inr: number;
  info: string;
  is_active: boolean;
  is_addon: boolean;
  plan_scope: string | null;
  addon_type: string | null;
  applicable_roles: string[] | null;
  max_stack_qty: number;
  addon_duration_mode: string;
  addon_applies_to: 'account' | 'single_listing';
}

interface CustomerDirectoryOption {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
}

interface CustomerListingOption {
  id: string;
  title: string;
  locality: string;
}

interface ActiveBaseSnapshot {
  id: string;
  planTitle: string;
  planSlug: string | null;
  planScope: string | null;
  applicableRoles: string[] | null;
  endsAt: string | null;
}

export interface ManualSubscriptionModalProps {
  isOpen: boolean;
  targetUser: ManualSubscriptionTargetUser | null;
  initialMode?: ManualSubscriptionModeTab;
  allowUserPicker?: boolean;
  onClose: () => void;
  onAssigned?: (result: {
    userId: string;
    planId: string;
    planTitle: string;
    endsAt: string;
    subscriptionId: string;
  }) => void;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

const DURATION_PRESETS: CustomSelectOption[] = [
  {
    value: 'plan_default',
    label: 'Plan Default',
    description: 'Use the plan’s standard billing cycle length',
  },
  { value: '7', label: '7 Days', description: 'Short trial or sprint window' },
  { value: '30', label: '30 Days', description: 'Standard monthly window' },
  { value: '90', label: '90 Days', description: 'Quarterly window' },
  { value: '365', label: '365 Days', description: 'Full annual window' },
  {
    value: 'custom',
    label: 'Custom Expiry Date',
    description: 'Pick an exact calendar end date',
  },
];

const ASSIGNMENT_MODE_OPTIONS: CustomSelectOption[] = [
  {
    value: 'comp_grant',
    label: 'Free Grant',
    description: 'Complimentary grant with no payment collected',
  },
  {
    value: 'offline_upi_cash',
    label: 'Cash / Manual UPI',
    description: 'Collected directly via offline cash, bank transfer, or UPI',
  },
  {
    value: 'partner_trial',
    label: 'Partner Trial',
    description: 'Controlled promotional or onboarding trial window',
  },
];

function formatDateShort(iso?: string | null): string {
  if (!iso) return 'No expiry';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function defaultFutureDateStr(daysAhead = 30): string {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

export function ManualSubscriptionModal({
  isOpen,
  targetUser,
  initialMode = 'base',
  allowUserPicker = false,
  onClose,
  onAssigned,
  onNotice,
}: ManualSubscriptionModalProps) {
  const showToast = useToastNotice();

  const [modeTab, setModeTab] = useState<ManualSubscriptionModeTab>(initialMode);
  const [plans, setPlans] = useState<ActivePlanOption[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(false);

  const [customerOptions, setCustomerOptions] = useState<CustomerDirectoryOption[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [pickedUserId, setPickedUserId] = useState<string>('');

  const [customerListings, setCustomerListings] = useState<CustomerListingOption[]>([]);
  const [activeBaseSub, setActiveBaseSub] = useState<ActiveBaseSnapshot | null>(null);

  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [stackQty, setStackQty] = useState(1);
  const [addonDurationKind, setAddonDurationKind] = useState<'co_term' | 'fixed'>('co_term');
  const [selectedListingId, setSelectedListingId] = useState('');
  const [durationPreset, setDurationPreset] = useState('plan_default');
  const [customEndsAt, setCustomEndsAt] = useState(() => defaultFutureDateStr(30));
  const [assignmentMode, setAssignmentMode] = useState<ManualAssignmentMode>('comp_grant');
  const [paymentReference, setPaymentReference] = useState('');
  const [reason, setReason] = useState('');
  const [ensureMatchingRole, setEnsureMatchingRole] = useState(true);
  const [showAllAddons, setShowAllAddons] = useState(false);

  const [touched, setTouched] = useState<{
    customer?: boolean;
    plan?: boolean;
    customDate?: boolean;
    reason?: boolean;
  }>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const effectiveTargetUser = useMemo<ManualSubscriptionTargetUser | null>(() => {
    if (targetUser) return targetUser;
    if (!pickedUserId) return null;
    const found = customerOptions.find((c) => c.id === pickedUserId);
    if (!found) return null;
    return {
      id: found.id,
      name: found.name,
      email: found.email,
      role: found.role,
    };
  }, [targetUser, pickedUserId, customerOptions]);

  const loadPlans = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setLoadingPlans(true);
    try {
      let rows: Array<Record<string, unknown>> = [];
      const rpcRes = await supabase.rpc('superadmin_list_subscription_plans');
      if (!rpcRes.error && Array.isArray(rpcRes.data)) {
        rows = rpcRes.data as Array<Record<string, unknown>>;
      } else {
        const directRes = await supabase
          .from('subscription_plans')
          .select(
            'id, title, name, slug, duration_days, price_inr, info, is_active, is_addon, plan_scope, addon_type, applicable_roles, sort_order, max_stack_qty, addon_duration_mode, addon_applies_to'
          )
          .eq('is_active', true)
          .order('is_addon', { ascending: true })
          .order('sort_order', { ascending: true })
          .order('price_inr', { ascending: true });
        if (directRes.error) {
          setServerError(directRes.error.message);
          return;
        }
        rows = (directRes.data ?? []) as Array<Record<string, unknown>>;
      }

      const normalized: ActivePlanOption[] = rows
        .filter((r) => r.is_active !== false && r.is_archived !== true)
        .map((r) => {
          const planScope =
            typeof r.plan_scope === 'string' ? r.plan_scope : null;
          return {
            id: String(r.id),
            title: String(r.title || r.name || 'Untitled Plan').trim(),
            slug: String(r.slug || '').trim(),
            duration_days: Math.max(1, Number(r.duration_days ?? 30)),
            price_inr: Math.max(0, Number(r.price_inr ?? 0)),
            info: String(r.info || '').trim(),
            is_active: r.is_active !== false,
            is_addon: isAddonPlanMeta({
              is_addon: r.is_addon === true,
              plan_scope: planScope,
            }),
            plan_scope: planScope,
            addon_type: typeof r.addon_type === 'string' ? r.addon_type : null,
            applicable_roles: Array.isArray(r.applicable_roles)
              ? (r.applicable_roles as string[]).map((v) => String(v))
              : null,
            max_stack_qty: Math.max(1, Math.floor(Number(r.max_stack_qty ?? 1))),
            addon_duration_mode: String(
              r.addon_duration_mode || 'co_term_with_base'
            ),
            addon_applies_to: (
              String(r.addon_applies_to || 'account').toLowerCase() ===
              'single_listing'
                ? 'single_listing'
                : 'account'
            ) as 'account' | 'single_listing',
          };
        })
        .sort((a, b) => a.price_inr - b.price_inr);

      setPlans(normalized);
    } finally {
      setLoadingPlans(false);
    }
  }, []);

  const loadCustomers = useCallback(async () => {
    if (!allowUserPicker || targetUser || !isSupabaseConfigured()) return;
    setLoadingCustomers(true);
    try {
      const { data } = await supabase
        .from('profiles')
        .select('id, full_name, email, phone, role')
        .order('created_at', { ascending: false })
        .limit(400);
      const list: CustomerDirectoryOption[] = (
        (data ?? []) as Array<Record<string, unknown>>
      )
        .filter((r) => Boolean(r.id))
        .map((r) => ({
          id: String(r.id),
          name: String(r.full_name || r.email || 'Account').trim(),
          email: String(r.email || '').trim(),
          phone: String(r.phone || '').trim(),
          role: String(r.role || 'visitor').trim(),
        }));
      setCustomerOptions(list);
    } finally {
      setLoadingCustomers(false);
    }
  }, [allowUserPicker, targetUser]);

  // Reset form state whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    setModeTab(initialMode);
    setPickedUserId(targetUser?.id || '');
    setDurationPreset('plan_default');
    setCustomEndsAt(defaultFutureDateStr(30));
    setAssignmentMode('comp_grant');
    setPaymentReference('');
    setReason('');
    setStackQty(1);
    setSelectedListingId('');
    setEnsureMatchingRole(true);
    setShowAllAddons(false);
    setTouched({});
    setSubmitAttempted(false);
    setServerError(null);
    void loadPlans();
    void loadCustomers();
  }, [isOpen, targetUser?.id, initialMode, loadPlans, loadCustomers]);

  // Load customer's active Base Plan & listings whenever target user changes
  useEffect(() => {
    const uid = effectiveTargetUser?.id;
    if (!isOpen || !uid || !isSupabaseConfigured()) {
      setCustomerListings([]);
      setActiveBaseSub(null);
      return;
    }

    let active = true;
    void (async () => {
      const [subsRes, listingsRes] = await Promise.all([
        supabase
          .from('user_subscriptions')
          .select('id, plan_id, status, ends_at, expires_at')
          .eq('user_id', uid)
          .in('status', ['active', 'trialing'])
          .order('updated_at', { ascending: false }),
        supabase
          .from('listings')
          .select('id, title, locality')
          .eq('owner_id', uid)
          .order('created_at', { ascending: false })
          .limit(50),
      ]);
      if (!active) return;

      const listRows = (
        (listingsRes.data ?? []) as Array<Record<string, unknown>>
      ).map((r) => ({
        id: String(r.id),
        title: String(r.title || 'Untitled Listing'),
        locality: String(r.locality || ''),
      }));
      setCustomerListings(listRows);

      const activeSubs = (subsRes.data ?? []) as Array<Record<string, unknown>>;
      const planIds = Array.from(
        new Set(activeSubs.map((s) => String(s.plan_id || '')).filter(Boolean))
      );
      let baseMatch: ActiveBaseSnapshot | null = null;
      if (planIds.length > 0) {
        const { data: pRows } = await supabase
          .from('subscription_plans')
          .select('id, title, name, slug, is_addon, plan_scope, applicable_roles')
          .in('id', planIds);
        const byId = new Map<
          string,
          {
            title: string;
            slug: string | null;
            planScope: string | null;
            applicableRoles: string[] | null;
            isAddon: boolean;
          }
        >();
        for (const row of (pRows ?? []) as Array<Record<string, unknown>>) {
          const planScope =
            typeof row.plan_scope === 'string' ? row.plan_scope : null;
          byId.set(String(row.id), {
            title: String(row.title || row.name || 'Base Plan'),
            slug: typeof row.slug === 'string' ? row.slug : null,
            planScope,
            applicableRoles: Array.isArray(row.applicable_roles)
              ? (row.applicable_roles as string[]).map((v) => String(v))
              : null,
            isAddon: isAddonPlanMeta({
              is_addon: row.is_addon === true,
              plan_scope: planScope,
            }),
          });
        }
        for (const s of activeSubs) {
          const meta = byId.get(String(s.plan_id || ''));
          if (meta && !meta.isAddon) {
            const rawEnd = s.ends_at ?? s.expires_at;
            const endStr = typeof rawEnd === 'string' ? rawEnd : null;
            if (!endStr || Date.parse(endStr) > Date.now()) {
              baseMatch = {
                id: String(s.id),
                planTitle: meta.title,
                planSlug: meta.slug,
                planScope: meta.planScope,
                applicableRoles: meta.applicableRoles,
                endsAt: endStr,
              };
              break;
            }
          }
        }
      }
      if (!active) return;
      setActiveBaseSub(baseMatch);
      setAddonDurationKind(baseMatch?.endsAt ? 'co_term' : 'fixed');
    })();

    return () => {
      active = false;
    };
  }, [isOpen, effectiveTargetUser?.id]);

  const basePlans = useMemo(
    () => plans.filter((p) => !p.is_addon),
    [plans]
  );
  const allAddonPlans = useMemo(
    () => plans.filter((p) => p.is_addon),
    [plans]
  );

  // Determine the subscriber's active partner track (`owner` vs `advertiser`) for smart Add-On filtering
  const subscriberTrack = useMemo<'owner' | 'advertiser' | null>(() => {
    if (activeBaseSub) {
      const fromBase = resolvePlanRequiredPartnerHat({
        id: activeBaseSub.id,
        title: activeBaseSub.planTitle,
        slug: activeBaseSub.planSlug,
        is_addon: false,
        plan_scope: activeBaseSub.planScope,
        applicable_roles: activeBaseSub.applicableRoles,
      });
      if (fromBase) return fromBase;
    }
    if (effectiveTargetUser?.activePartnerTrack) {
      return effectiveTargetUser.activePartnerTrack;
    }
    const roleNorm = String(effectiveTargetUser?.role || '')
      .trim()
      .toLowerCase();
    if (roleNorm === 'advertiser' || roleNorm === 'bulletin_advertiser') {
      return 'advertiser';
    }
    if (roleNorm === 'owner' || roleNorm === 'business_owner') {
      return 'owner';
    }
    return null;
  }, [activeBaseSub, effectiveTargetUser]);

  const filteredAddonPlans = useMemo(() => {
    if (showAllAddons || !subscriberTrack) return allAddonPlans;
    const matched = allAddonPlans.filter((addon) =>
      isAddonCompatibleWithTrack(
        {
          id: addon.id,
          title: addon.title,
          slug: addon.slug,
          is_addon: true,
          plan_scope: addon.plan_scope,
          addon_type: addon.addon_type,
          applicable_roles: addon.applicable_roles,
        },
        subscriberTrack
      )
    );
    return matched.length > 0 ? matched : allAddonPlans;
  }, [allAddonPlans, showAllAddons, subscriberTrack]);

  const hiddenAddonsCount = Math.max(
    0,
    allAddonPlans.length - filteredAddonPlans.length
  );

  const visiblePlans = modeTab === 'addon' ? filteredAddonPlans : basePlans;

  // Keep selectedPlanId synced to current modeTab
  useEffect(() => {
    if (!isOpen) return;
    setSelectedPlanId((prev) => {
      if (prev && visiblePlans.some((p) => p.id === prev)) return prev;
      return visiblePlans[0]?.id || '';
    });
    setStackQty(1);
    setSelectedListingId('');
  }, [modeTab, visiblePlans, isOpen]);

  const selectedPlan = useMemo(
    () => visiblePlans.find((p) => p.id === selectedPlanId) || null,
    [visiblePlans, selectedPlanId]
  );

  const selectedIsAddon = modeTab === 'addon';
  const canCoTerm = Boolean(
    selectedIsAddon &&
      activeBaseSub?.id &&
      activeBaseSub.endsAt &&
      Date.parse(activeBaseSub.endsAt) > Date.now()
  );

  const planSelectOptions = useMemo<CustomSelectOption[]>(
    () =>
      visiblePlans.map((p) => ({
        value: p.id,
        label: p.title,
        description: `₹${p.price_inr.toLocaleString('en-IN')} · ${p.duration_days}d${
          p.is_addon && p.max_stack_qty > 1 ? ` · Up to ×${p.max_stack_qty}` : ''
        }${p.info ? ` · ${p.info.slice(0, 60)}` : ''}`,
      })),
    [visiblePlans]
  );

  const customerSelectOptions = useMemo<CustomSelectOption[]>(
    () =>
      customerOptions.map((c) => ({
        value: c.id,
        label: c.name,
        description: [c.email, c.phone, c.role].filter(Boolean).join(' · '),
      })),
    [customerOptions]
  );

  const listingSelectOptions = useMemo<CustomSelectOption[]>(
    () => [
      {
        value: '',
        label: 'Apply Across Account (No Single Listing)',
      },
      ...customerListings.map((l) => ({
        value: l.id,
        label: l.title,
        description: l.locality || undefined,
      })),
    ],
    [customerListings]
  );

  const computedPreviewExpiry = useMemo(() => {
    if (selectedIsAddon && addonDurationKind === 'co_term' && canCoTerm) {
      return `Matches ${activeBaseSub?.planTitle} · ${formatDateShort(activeBaseSub?.endsAt)}`;
    }
    if (durationPreset === 'custom') {
      if (!customEndsAt) return 'Select date';
      return formatDateShort(`${customEndsAt}T23:59:59.000Z`);
    }
    const days =
      durationPreset === 'plan_default'
        ? selectedPlan?.duration_days ?? 30
        : Number(durationPreset);
    const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    return `${formatDateShort(d.toISOString())} (${days} days)`;
  }, [
    selectedIsAddon,
    addonDurationKind,
    canCoTerm,
    activeBaseSub,
    durationPreset,
    customEndsAt,
    selectedPlan,
  ]);

  const fieldErrors = useMemo(() => {
    const errs: {
      customer?: string;
      plan?: string;
      customDate?: string;
      reason?: string;
    } = {};
    if (!effectiveTargetUser?.id) {
      errs.customer = 'Select a customer account first.';
    }
    if (!selectedPlanId) {
      errs.plan = selectedIsAddon
        ? 'Select an active add-on pack.'
        : 'Select an active base plan.';
    }
    const needsFixedDate = !selectedIsAddon || addonDurationKind === 'fixed';
    if (needsFixedDate && durationPreset === 'custom') {
      if (!customEndsAt.trim()) {
        errs.customDate = 'Choose a custom expiry date.';
      } else {
        const parsed = new Date(`${customEndsAt.trim()}T23:59:59.000Z`);
        if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
          errs.customDate = 'Custom expiry date must be in the future.';
        }
      }
    }
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      errs.reason = 'Enter an audit reason (at least 3 characters).';
    } else if (cleanReason.length > 500) {
      errs.reason = 'Audit reason must be 500 characters or fewer.';
    }
    return errs;
  }, [
    effectiveTargetUser?.id,
    selectedPlanId,
    selectedIsAddon,
    addonDurationKind,
    durationPreset,
    customEndsAt,
    reason,
  ]);

  const validationSummary = useMemo(
    () => Object.values(fieldErrors).filter((v): v is string => Boolean(v)),
    [fieldErrors]
  );

  const isValid = validationSummary.length === 0;
  const isDirty = Boolean(
    paymentReference.trim() ||
      reason.trim() ||
      durationPreset !== 'plan_default' ||
      assignmentMode !== 'comp_grant' ||
      stackQty > 1
  );

  const handleSubmit = async () => {
    if (!effectiveTargetUser || !isValid || isSubmitting) return;
    setIsSubmitting(true);
    setServerError(null);
    setAppStatus('saving', `Assigning ${selectedPlan?.title || 'plan'}…`);

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const payload: Record<string, unknown> = {
        targetUserId: effectiveTargetUser.id,
        planId: selectedPlanId,
        assignmentMode,
        paymentReference: paymentReference.trim() || undefined,
        reason: reason.trim(),
      };

      if (selectedIsAddon) {
        payload.stackQuantity = stackQty;
        if (selectedListingId) {
          payload.listingId = selectedListingId;
        }
        if (addonDurationKind === 'co_term' && canCoTerm && activeBaseSub?.id) {
          payload.coTermWithBase = true;
          payload.parentSubscriptionId = activeBaseSub.id;
        } else if (durationPreset === 'custom') {
          payload.customEndsAt = customEndsAt.trim();
        } else if (durationPreset !== 'plan_default') {
          payload.durationDays = Number(durationPreset);
        } else if (selectedPlan?.duration_days) {
          payload.durationDays = selectedPlan.duration_days;
        }
      } else {
        payload.ensureMatchingRole = ensureMatchingRole;
        if (durationPreset === 'custom') {
          payload.customEndsAt = customEndsAt.trim();
        } else if (durationPreset !== 'plan_default') {
          payload.durationDays = Number(durationPreset);
        } else if (selectedPlan?.duration_days) {
          payload.durationDays = selectedPlan.duration_days;
        }
      }

      const res = await fetch('/api/admin/subscriptions/assign', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        planTitle?: string;
        endsAt?: string;
        subscription?: { id?: string };
      };

      if (!res.ok || !body.ok) {
        const errMsg = body.error || 'Failed to assign subscription.';
        setServerError(errMsg);
        setAppStatus('error', errMsg);
        showToast({ type: 'error', text: errMsg });
        onNotice?.({ type: 'error', text: errMsg });
        return;
      }

      const planTitle =
        body.planTitle || selectedPlan?.title || 'Subscription Plan';
      const endsAt = body.endsAt || new Date().toISOString();
      const qtyLabel = selectedIsAddon && stackQty > 1 ? ` ×${stackQty}` : '';
      const actionVerb = selectedIsAddon
        ? 'Attached Add-On'
        : 'Assigned Base Plan';
      const msg = `${actionVerb} "${planTitle}${qtyLabel}" to ${effectiveTargetUser.name} (until ${formatDateShort(endsAt)}).`;
      setAppStatus('success', msg);
      showToast({ type: 'success', text: msg });
      onNotice?.({ type: 'success', text: msg });
      onAssigned?.({
        userId: effectiveTargetUser.id,
        planId: selectedPlanId,
        planTitle,
        endsAt,
        subscriptionId: String(body.subscription?.id || ''),
      });
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Network error while assigning subscription.';
      setServerError(msg);
      setAppStatus('error', msg);
      showToast({ type: 'error', text: msg });
      onNotice?.({ type: 'error', text: msg });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;
  if (!targetUser && !allowUserPicker) return null;

  const maxQty = selectedPlan?.max_stack_qty ?? 1;

  return (
    <FormModal
      isOpen={isOpen}
      title={selectedIsAddon ? 'Attach Stackable Add-On' : 'Assign Base Plan'}
      subtitle={
        effectiveTargetUser
          ? `Account: ${effectiveTargetUser.name}`
          : 'Choose a customer and assign a base plan or stackable add-on'
      }
      hints={[
        'Assigning a Base Plan updates the customer’s main tier while keeping all active Add-Ons intact.',
        'Attaching a Stackable Add-On layers extra limits or tools on top of their existing plan without replacing it.',
        'Co-terming aligns the add-on’s expiry date with the customer’s active Base Plan.',
      ]}
      isDirty={isDirty}
      isValid={isValid}
      validationSummary={validationSummary}
      onSubmitAttempt={() => setSubmitAttempted(true)}
      submitLabel={selectedIsAddon ? 'Attach Add-On' : 'Activate Base Plan'}
      confirmSubmitTitle={`${selectedIsAddon ? 'Attach Add-On' : 'Assign Base Plan'} "${selectedPlan?.title || 'Plan'}"${selectedIsAddon && stackQty > 1 ? ` ×${stackQty}` : ''} for ${effectiveTargetUser?.name || 'Customer'}?`}
      confirmSubmitDescription={
        selectedIsAddon
          ? 'Stacks this add-on alongside the customer’s current Base Plan, restores any eligible paused storefronts, and sends a confirmation alert.'
          : 'Activates this Base Plan while preserving any active Stackable Add-Ons, restores eligible paused storefronts, and sends a confirmation alert.'
      }
      confirmSubmitImpact={[
        `Customer: ${effectiveTargetUser?.name || '—'}${effectiveTargetUser?.email ? ` (${effectiveTargetUser.email})` : ''}`,
        `Type: ${selectedIsAddon ? `Stackable Add-On (Qty ×${stackQty})` : 'Base Plan'}`,
        `Selected: ${selectedPlan?.title || '—'}`,
        `Validity: ${computedPreviewExpiry}`,
        `Mode: ${ASSIGNMENT_MODE_OPTIONS.find((m) => m.value === assignmentMode)?.label || assignmentMode}`,
      ]}
      confirmSubmitVariant="info"
      isSubmitting={isSubmitting}
      maxWidthClassName="max-w-xl"
      onSubmit={handleSubmit}
      onClose={onClose}
      successToastMessage={false}
    >
      <div className="space-y-4">
        {/* Mode Switcher: Base Plan vs Stackable Add-On */}
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
          <button
            type="button"
            data-testid="manual-sub-mode-base"
            onClick={() => setModeTab('base')}
            className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              modeTab === 'base'
                ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            <Crown className="h-3.5 w-3.5" />
            <span>Assign Base Plan</span>
          </button>
          <button
            type="button"
            data-testid="manual-sub-mode-addon"
            onClick={() => setModeTab('addon')}
            className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              modeTab === 'addon'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Attach Stackable Add-On</span>
          </button>
        </div>

        {/* Customer Selector (when opened globally) or Summary Banner */}
        {allowUserPicker && !targetUser ? (
          <div className="space-y-1.5">
            {loadingCustomers ? (
              <div className="flex h-9 items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Loading customer directory…</span>
              </div>
            ) : (
              <CustomSelectModal
                label="Customer Account *"
                value={pickedUserId}
                onChange={(val) => {
                  setPickedUserId(val);
                  setTouched((t) => ({ ...t, customer: true }));
                }}
                options={customerSelectOptions}
                placeholder="Search customer by name, email, or phone…"
                testId="manual-sub-customer-select"
              />
            )}
            {(touched.customer || submitAttempted) && fieldErrors.customer && (
              <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                {fieldErrors.customer}
              </p>
            )}
          </div>
        ) : (
          effectiveTargetUser && (
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <UserSearch className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                  <p className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                    {effectiveTargetUser.name}
                  </p>
                </div>
                {effectiveTargetUser.email && (
                  <p className="text-[11px] text-[var(--ps-text-muted)] truncate mt-0.5">
                    {effectiveTargetUser.email}
                  </p>
                )}
              </div>
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]">
                <Sparkles className="h-3 w-3 text-[var(--ps-accent)]" />
                {activeBaseSub ? (
                  <span>
                    Base: {activeBaseSub.planTitle}
                    {activeBaseSub.endsAt
                      ? ` · Until ${formatDateShort(activeBaseSub.endsAt)}`
                      : ''}
                  </span>
                ) : effectiveTargetUser.currentPlanTitle ? (
                  <span>Current: {effectiveTargetUser.currentPlanTitle}</span>
                ) : (
                  <span>Default Free Tier</span>
                )}
              </span>
            </div>
          )
        )}

        {serverError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300"
          >
            {serverError}
          </div>
        )}

        {/* Plan / Add-On Picker */}
        <div className="space-y-1.5">
          {loadingPlans ? (
            <div className="flex h-9 items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text-muted)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Loading active plans…</span>
            </div>
          ) : (
            <CustomSelectModal
              label={selectedIsAddon ? 'Select Add-On Pack *' : 'Select Base Plan *'}
              value={selectedPlanId}
              onChange={(val) => {
                setSelectedPlanId(val);
                setStackQty(1);
                setTouched((t) => ({ ...t, plan: true }));
              }}
              options={planSelectOptions}
              placeholder={
                selectedIsAddon
                  ? 'Choose an active stackable add-on…'
                  : 'Choose an active base plan…'
              }
              testId="manual-sub-plan-select"
            />
          )}
          {(touched.plan || submitAttempted) && fieldErrors.plan && (
            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              {fieldErrors.plan}
            </p>
          )}
          {selectedIsAddon && (hiddenAddonsCount > 0 || showAllAddons) && subscriberTrack && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1.5 text-[11px]">
              <span className="text-[var(--ps-text-muted)]">
                {showAllAddons
                  ? `Showing all ${allAddonPlans.length} add-on packs.`
                  : `Filtered for ${subscriberTrack === 'advertiser' ? 'Advertiser' : 'Listing Owner'} plan (${hiddenAddonsCount} other ${hiddenAddonsCount === 1 ? 'pack' : 'packs'} hidden).`}
              </span>
              <button
                type="button"
                onClick={() => setShowAllAddons((v) => !v)}
                className="font-semibold text-[var(--ps-accent)] hover:underline shrink-0 cursor-pointer"
              >
                {showAllAddons ? 'Filter by plan role' : 'Show all add-ons'}
              </button>
            </div>
          )}
        </div>

        {/* Base Plan Partner Role Sync Toggle (checked by default) */}
        {!selectedIsAddon && (
          <label className="flex items-start gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={ensureMatchingRole}
              onChange={(e) => setEnsureMatchingRole(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--ps-border)] accent-[var(--ps-accent)] cursor-pointer"
            />
            <span className="min-w-0">
              <span className="block text-xs font-bold text-[var(--ps-text)]">
                Ensure matching partner role (Listing Owner / Advertiser) is active
              </span>
              <span className="block text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                Guarantees workspace access immediately while preserving any existing Driver, Admin, or Super Admin roles.
              </span>
            </span>
          </label>
        )}

        {/* Add-On Controls: Quantity + Co-Term vs Fixed + Optional Single Listing */}
        {selectedIsAddon && selectedPlan && (
          <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/[0.05] p-3 space-y-3">
            {maxQty > 1 && (
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-[var(--ps-text)]">
                    Purchase Quantity
                  </p>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Stack up to ×{maxQty} packs on this account
                  </p>
                </div>
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    disabled={stackQty <= 1}
                    onClick={() => setStackQty((q) => Math.max(1, q - 1))}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-40 cursor-pointer"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="min-w-[2rem] text-center font-mono text-xs font-bold tabular-nums text-[var(--ps-text)]">
                    ×{stackQty}
                  </span>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    disabled={stackQty >= maxQty}
                    onClick={() => setStackQty((q) => Math.min(maxQty, q + 1))}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-40 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Add-On Duration Choice */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold text-[var(--ps-text)]">
                Add-On Validity
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!canCoTerm}
                  onClick={() => setAddonDurationKind('co_term')}
                  className={`rounded-lg border px-3 py-2 text-left transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    addonDurationKind === 'co_term' && canCoTerm
                      ? 'border-indigo-600 bg-indigo-600/12 text-[var(--ps-text)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  <div className="text-xs font-bold">
                    Co-Term with Base Plan
                  </div>
                  <div className="text-[10.5px] opacity-85 mt-0.5">
                    {canCoTerm
                      ? `Expires with ${activeBaseSub?.planTitle} (${formatDateShort(activeBaseSub?.endsAt)})`
                      : 'Requires an active Base Plan with an expiry date'}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setAddonDurationKind('fixed')}
                  className={`rounded-lg border px-3 py-2 text-left transition cursor-pointer ${
                    addonDurationKind === 'fixed' || !canCoTerm
                      ? 'border-indigo-600 bg-indigo-600/12 text-[var(--ps-text)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  <div className="text-xs font-bold">Fixed Duration</div>
                  <div className="text-[10.5px] opacity-85 mt-0.5">
                    Set an independent cycle or exact end date
                  </div>
                </button>
              </div>
            </div>

            {/* Optional Single Listing Picker */}
            {selectedPlan.addon_applies_to === 'single_listing' && (
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--ps-text)]">
                  <Building2 className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Target Listing (Optional)</span>
                </div>
                <CustomSelectModal
                  label="Target Listing"
                  hideLabel
                  value={selectedListingId}
                  onChange={setSelectedListingId}
                  options={listingSelectOptions}
                  placeholder={
                    customerListings.length > 0
                      ? 'Pick a specific business listing…'
                      : 'No listings found for this customer yet'
                  }
                />
              </div>
            )}
          </div>
        )}

        {/* Duration Preset (for Base Plan or Fixed Add-On) + Assignment Mode */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {(!selectedIsAddon || addonDurationKind === 'fixed' || !canCoTerm) && (
            <CustomSelectModal
              label="Duration *"
              value={durationPreset}
              onChange={(val) => setDurationPreset(val)}
              options={DURATION_PRESETS}
              placeholder="Choose duration"
              testId="manual-sub-duration-select"
            />
          )}

          <div
            className={
              selectedIsAddon && addonDurationKind === 'co_term' && canCoTerm
                ? 'sm:col-span-2'
                : ''
            }
          >
            <CustomSelectModal
              label="Grant Mode *"
              value={assignmentMode}
              onChange={(val) =>
                setAssignmentMode(val as ManualAssignmentMode)
              }
              options={ASSIGNMENT_MODE_OPTIONS}
              placeholder="Choose mode"
              testId="manual-sub-mode-select"
            />
          </div>
        </div>

        {/* Custom Expiry Date */}
        {(!selectedIsAddon || addonDurationKind === 'fixed' || !canCoTerm) &&
          durationPreset === 'custom' && (
            <div className="space-y-1">
              <CustomDateTimeInput
                mode="date"
                label="Custom Expiry Date *"
                value={customEndsAt}
                onChange={(val) => {
                  setCustomEndsAt(val);
                  setTouched((t) => ({ ...t, customDate: true }));
                }}
                testId="manual-sub-custom-date"
              />
              {(touched.customDate || submitAttempted) &&
                fieldErrors.customDate && (
                  <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    {fieldErrors.customDate}
                  </p>
                )}
            </div>
          )}

        {/* Computed Validity Preview */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-200">
            <Calendar className="h-3.5 w-3.5 shrink-0" />
            <span>Valid Until</span>
          </span>
          <span className="font-bold text-emerald-900 dark:text-emerald-100 tabular-nums text-right">
            {computedPreviewExpiry}
          </span>
        </div>

        {/* Optional Payment Reference */}
        <div className="space-y-1">
          <label className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
            <CreditCard className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>
              Payment Reference{' '}
              <span className="font-normal text-[var(--ps-text-muted)]">
                (Optional)
              </span>
            </span>
          </label>
          <input
            type="text"
            value={paymentReference}
            onChange={(e) => setPaymentReference(e.target.value)}
            maxLength={120}
            placeholder={
              assignmentMode === 'offline_upi_cash'
                ? 'e.g. UPI transaction reference or Cash Receipt #108'
                : 'Optional promo code or internal note'
            }
            data-testid="manual-sub-payment-ref"
            className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
          />
        </div>

        {/* Mandatory Audit Reason */}
        <div className="space-y-1">
          <label className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>Audit Reason *</span>
          </label>
          <textarea
            rows={2}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (!touched.reason) setTouched((t) => ({ ...t, reason: true }));
            }}
            onBlur={() => setTouched((t) => ({ ...t, reason: true }))}
            maxLength={500}
            placeholder="Explain why this plan or add-on is being assigned…"
            data-testid="manual-sub-reason"
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
          />
          {(touched.reason || submitAttempted) && fieldErrors.reason && (
            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              {fieldErrors.reason}
            </p>
          )}
        </div>
      </div>
    </FormModal>
  );
}

export default ManualSubscriptionModal;
