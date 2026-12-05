'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CreditCard,
  Crown,
  Layers,
  Loader2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { setAppStatus } from '@/lib/hooks/useAppStatus';

export type ManualAssignmentMode =
  | 'comp_grant'
  | 'offline_upi_cash'
  | 'partner_trial';

export interface ManualSubscriptionTargetUser {
  id: string;
  name: string;
  email?: string | null;
  role?: string | null;
  currentPlanTitle?: string | null;
  currentPlanEndsAt?: string | null;
  currentStatus?: string | null;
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
}

export interface ManualSubscriptionModalProps {
  isOpen: boolean;
  targetUser: ManualSubscriptionTargetUser | null;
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
    label: 'Plan Default Duration',
    description: 'Use the selected plan’s configured cycle length',
  },
  { value: '7', label: '7 Days', description: 'Short trial or sprint grant' },
  { value: '30', label: '30 Days (1 Month)', description: 'Standard monthly window' },
  { value: '90', label: '90 Days (3 Months)', description: 'Quarterly window' },
  { value: '365', label: '365 Days (1 Year)', description: 'Full annual validity' },
  {
    value: 'custom',
    label: 'Custom Expiry Date',
    description: 'Pick an exact calendar end date',
  },
];

const ASSIGNMENT_MODE_OPTIONS: CustomSelectOption[] = [
  {
    value: 'comp_grant',
    label: 'Comp / Free Grant',
    description: 'Complimentary Superadmin grant with no payment collected',
  },
  {
    value: 'offline_upi_cash',
    label: 'Offline Cash / UPI',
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
  onClose,
  onAssigned,
  onNotice,
}: ManualSubscriptionModalProps) {
  const [plans, setPlans] = useState<ActivePlanOption[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(false);

  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [durationPreset, setDurationPreset] = useState('plan_default');
  const [customEndsAt, setCustomEndsAt] = useState(() =>
    defaultFutureDateStr(30)
  );
  const [assignmentMode, setAssignmentMode] =
    useState<ManualAssignmentMode>('comp_grant');
  const [paymentReference, setPaymentReference] = useState('');
  const [reason, setReason] = useState('');

  const [touched, setTouched] = useState<{
    plan?: boolean;
    customDate?: boolean;
    reason?: boolean;
  }>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const loadPlans = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setLoadingPlans(true);
    try {
      const { data, error } = await supabase
        .from('subscription_plans')
        .select('id, title, name, slug, duration_days, price_inr, info, is_active, is_addon, sort_order')
        .eq('is_active', true)
        .order('is_addon', { ascending: true })
        .order('sort_order', { ascending: true })
        .order('price_inr', { ascending: true });

      if (error) {
        setServerError(error.message);
        return;
      }

      const normalized: ActivePlanOption[] = (
        (data ?? []) as Array<Record<string, unknown>>
      ).map((r) => ({
        id: String(r.id),
        title: String(r.title || r.name || 'Untitled Plan').trim(),
        slug: String(r.slug || '').trim(),
        duration_days: Math.max(1, Number(r.duration_days ?? 30)),
        price_inr: Math.max(0, Number(r.price_inr ?? 0)),
        info: String(r.info || '').trim(),
        is_active: r.is_active !== false,
        is_addon: r.is_addon === true,
      }));
      setPlans(normalized);
      setSelectedPlanId((prev) =>
        prev && normalized.some((p) => p.id === prev)
          ? prev
          : normalized[0]?.id || ''
      );
    } finally {
      setLoadingPlans(false);
    }
  }, []);

  // Reset form fields whenever modal opens for a user
  useEffect(() => {
    if (!isOpen) return;
    setDurationPreset('plan_default');
    setCustomEndsAt(defaultFutureDateStr(30));
    setAssignmentMode('comp_grant');
    setPaymentReference('');
    setReason('');
    setTouched({});
    setSubmitAttempted(false);
    setServerError(null);
    void loadPlans();
  }, [isOpen, targetUser?.id, loadPlans]);

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === selectedPlanId) || null,
    [plans, selectedPlanId]
  );

  const planOptions: CustomSelectOption[] = useMemo(
    () =>
      plans.map((p) => ({
        value: p.id,
        label: `${p.is_addon ? '[Add-On] ' : '[Base Plan] '}${p.title}`,
        description: `${p.is_addon ? 'Stackable Add-On' : 'Base Plan'} · ₹${p.price_inr.toLocaleString('en-IN')} · ${p.duration_days}d${
          p.info ? ` · ${p.info.slice(0, 60)}` : ''
        }`,
      })),
    [plans]
  );

  const selectedIsAddon = selectedPlan?.is_addon === true;

  const computedPreviewExpiry = useMemo(() => {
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
  }, [durationPreset, customEndsAt, selectedPlan]);

  const fieldErrors = useMemo(() => {
    const errs: { plan?: string; customDate?: string; reason?: string } = {};
    if (!selectedPlanId) {
      errs.plan = 'Select an active subscription plan.';
    }
    if (durationPreset === 'custom') {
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
  }, [selectedPlanId, durationPreset, customEndsAt, reason]);

  const validationSummary = useMemo(
    () => Object.values(fieldErrors).filter((v): v is string => Boolean(v)),
    [fieldErrors]
  );

  const isValid = validationSummary.length === 0 && Boolean(targetUser?.id);
  const isDirty = Boolean(
    paymentReference.trim() ||
      reason.trim() ||
      durationPreset !== 'plan_default' ||
      assignmentMode !== 'comp_grant'
  );

  const handleSubmit = async () => {
    if (!targetUser || !isValid || isSubmitting) return;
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
        targetUserId: targetUser.id,
        planId: selectedPlanId,
        assignmentMode,
        paymentReference: paymentReference.trim() || undefined,
        reason: reason.trim(),
      };

      if (durationPreset === 'custom') {
        payload.customEndsAt = customEndsAt.trim();
      } else if (durationPreset !== 'plan_default') {
        payload.durationDays = Number(durationPreset);
      } else if (selectedPlan?.duration_days) {
        payload.durationDays = selectedPlan.duration_days;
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
        const errMsg = body.error || 'Failed to assign subscription plan.';
        setServerError(errMsg);
        setAppStatus('error', errMsg);
        onNotice?.({ type: 'error', text: errMsg });
        return;
      }

      const planTitle = body.planTitle || selectedPlan?.title || 'Subscription Plan';
      const endsAt = body.endsAt || new Date().toISOString();
      const actionVerb = selectedIsAddon ? 'Stacked Add-On' : 'Assigned Base Plan';
      const msg = `${actionVerb} "${planTitle}" for ${targetUser.name} (valid until ${formatDateShort(endsAt)}). Audit log recorded.`;
      setAppStatus('success', msg);
      onNotice?.({ type: 'success', text: msg });
      onAssigned?.({
        userId: targetUser.id,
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
      onNotice?.({ type: 'error', text: msg });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!targetUser) return null;

  return (
    <FormModal
      isOpen={isOpen}
      title="Assign Subscription Plan"
      subtitle={`Superadmin manual entitlement grant for ${targetUser.name}`}
      hints={[
        'Base Plans replace only the account’s current Base Plan while keeping all active Stackable Add-Ons untouched.',
        'Stackable Add-Ons stack directly on top of the current Base Plan (even Default Free Tier) without replacing it.',
        'Eligible plan_paused storefronts, Real Estate listings, and paused staff seats auto-restore immediately, and an immutable audit log is recorded.',
      ]}
      isDirty={isDirty}
      isValid={isValid}
      validationSummary={validationSummary}
      onSubmitAttempt={() => setSubmitAttempted(true)}
      submitLabel={selectedIsAddon ? 'Stack Add-On' : 'Activate Base Plan'}
      confirmSubmitTitle={`${selectedIsAddon ? 'Stack Add-On' : 'Assign Base Plan'} "${selectedPlan?.title || 'Plan'}" for ${targetUser.name}?`}
      confirmSubmitDescription={
        selectedIsAddon
          ? 'This stacks the Add-On alongside the account’s current Base Plan (even Default Free Tier), auto-restores eligible paused assets, writes an immutable audit log, and notifies the user.'
          : 'This replaces the account’s current Base Plan while preserving any active Stackable Add-Ons, auto-restores eligible paused assets, writes an immutable audit log, and notifies the user.'
      }
      confirmSubmitImpact={[
        `Account: ${targetUser.name}${targetUser.email ? ` (${targetUser.email})` : ''}`,
        `Kind: ${selectedIsAddon ? 'Stackable Add-On (preserves Base Plan)' : 'Base Plan (preserves active Add-Ons)'}`,
        `Selected: ${selectedPlan?.title || 'Selected Plan'}`,
        `Valid Until: ${computedPreviewExpiry}`,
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
        {/* Partner Summary & Current Plan Banner */}
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Crown className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                <p className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                  {targetUser.name}
                </p>
              </div>
              {targetUser.email && (
                <p className="text-[11px] text-[var(--ps-text-muted)] truncate mt-0.5">
                  {targetUser.email}
                </p>
              )}
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-text)]">
              <Sparkles className="h-3 w-3 text-[var(--ps-accent)]" />
              {targetUser.currentPlanTitle ? (
                <span>
                  Current: {targetUser.currentPlanTitle}
                  {targetUser.currentPlanEndsAt
                    ? ` · Exp ${formatDateShort(targetUser.currentPlanEndsAt)}`
                    : ''}
                </span>
              ) : (
                <span>Current: Free / None</span>
              )}
            </span>
          </div>
        </div>

        {serverError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300"
          >
            {serverError}
          </div>
        )}

        {/* Plan Picker */}
        <div className="flex flex-col gap-1.5">
          {loadingPlans ? (
            <div className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading active subscription plans…</span>
            </div>
          ) : (
            <CustomSelectModal
              label="Subscription Plan Tier *"
              value={selectedPlanId}
              onChange={(val) => {
                setSelectedPlanId(val);
                setTouched((t) => ({ ...t, plan: true }));
              }}
              options={planOptions}
              placeholder="Select active subscription plan"
              testId="manual-sub-plan-select"
            />
          )}
          {(touched.plan || submitAttempted) && fieldErrors.plan && (
            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              {fieldErrors.plan}
            </p>
          )}
          {selectedPlan && (
            <div
              className={`mt-1 flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs ${
                selectedIsAddon
                  ? 'border-indigo-500/30 bg-indigo-500/8 text-indigo-900 dark:text-indigo-200'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
              }`}
            >
              <span
                className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${
                  selectedIsAddon
                    ? 'bg-indigo-600 text-white'
                    : 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                }`}
              >
                <Layers className="h-3 w-3" />
                {selectedIsAddon ? 'Stackable Add-On' : 'Base Plan'}
              </span>
              <p className="leading-snug text-[11px] opacity-90">
                {selectedIsAddon
                  ? 'Stacks on top of the current Base Plan (including Default Free Tier) without replacing it. Eligible plan_paused storefronts, Real Estate listings, and staff seats auto-restore.'
                  : 'Replaces the current Base Plan while keeping all active Stackable Add-Ons intact. Eligible plan_paused storefronts, Real Estate listings, and staff seats auto-restore.'}
              </p>
            </div>
          )}
        </div>

        {/* Duration Preset + Assignment Mode */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="flex flex-col gap-1.5">
            <CustomSelectModal
              label="Validity Duration *"
              value={durationPreset}
              onChange={(val) => setDurationPreset(val)}
              options={DURATION_PRESETS}
              placeholder="Choose duration"
              testId="manual-sub-duration-select"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <CustomSelectModal
              label="Assignment Mode *"
              value={assignmentMode}
              onChange={(val) =>
                setAssignmentMode(val as ManualAssignmentMode)
              }
              options={ASSIGNMENT_MODE_OPTIONS}
              placeholder="Choose assignment mode"
              testId="manual-sub-mode-select"
            />
          </div>
        </div>

        {/* Custom Expiry Date */}
        {durationPreset === 'custom' && (
          <div className="flex flex-col gap-1.5">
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

        {/* Computed Effective Expiry Preview */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-200">
            <Calendar className="h-3.5 w-3.5 shrink-0" />
            Effective Expiry Preview
          </span>
          <span className="font-bold text-emerald-900 dark:text-emerald-100 tabular-nums">
            {computedPreviewExpiry}
          </span>
        </div>

        {/* Optional UTR / Receipt Reference */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
            <CreditCard className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>
              Payment / UTR / Receipt Reference{' '}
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
                ? 'e.g. UTR 428910339912 or Cash Receipt #108'
                : 'Optional internal ticket or promo code'
            }
            data-testid="manual-sub-payment-ref"
            className="w-full min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
          />
        </div>

        {/* Mandatory Audit Reason */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>Audit Reason *</span>
          </label>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (!touched.reason) setTouched((t) => ({ ...t, reason: true }));
            }}
            onBlur={() => setTouched((t) => ({ ...t, reason: true }))}
            maxLength={500}
            placeholder="Explain why this subscription is being manually assigned (recorded permanently in immutable audit_logs)…"
            data-testid="manual-sub-reason"
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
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
