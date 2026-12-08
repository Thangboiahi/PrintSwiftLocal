'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Gift,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Sparkles,
  ToggleLeft,
  ToggleRight,
  Trophy,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import {
  ResponsiveTableScroll,
  WorkspaceTableToolbar,
} from '@/components/ui/ResponsiveTableWrapper';
import { useAuth } from '@/lib/auth';
import {
  isRealHubUuid,
  type OnboardingAndReferralsConfig,
  type ServiceHubRecord,
} from '@/lib/config/types';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

type ReferralStatus =
  | 'pending'
  | 'qualified'
  | 'rewarded'
  | 'flagged'
  | 'rejected';

type ReferralType =
  | 'user_signup'
  | 'partner_onboarding'
  | 'driver_onboarding'
  | 'advertiser_onboarding';

interface ReferralRow {
  id: string;
  referrer_id: string;
  referred_user_id: string;
  referral_code_used: string;
  hub_id: string | null;
  referral_type: ReferralType;
  status: ReferralStatus;
  reward_credit_inr: number;
  reward_note: string | null;
  reviewed_by: string | null;
  qualified_at: string | null;
  rewarded_at: string | null;
  created_at: string;
}

interface ProfileMini {
  id: string;
  full_name: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
}

interface ActivePromoOption {
  id: string;
  code: string;
  description: string | null;
  discount_type: string | null;
  discount_value: number | null;
}

export interface ReferralsTrackingPanelProps {
  /** When set, scopes referrals to this hub. Omit for global Super-Admin tracking. */
  hubId?: string | null;
  hubs?: ServiceHubRecord[];
  /** Enables the Reward Settings editor (Super-Admin only). */
  isSuperAdmin?: boolean;
  onSavePlatformSetting?: (
    key: string,
    value: unknown,
    successMessage: string
  ) => Promise<boolean>;
  onPendingCountChange?: (count: number) => void;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

const BASE_STATUS_FILTERS: Array<{ id: 'all' | ReferralStatus; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'pending', label: 'Pending' },
  { id: 'qualified', label: 'Qualified' },
  { id: 'rewarded', label: 'Rewarded' },
  { id: 'rejected', label: 'Rejected' },
];

function isPartnerReferral(type: ReferralType): boolean {
  return type !== 'user_signup';
}

function getTypeDisplay(type: ReferralType): {
  kind: 'Customer' | 'Partner';
  sublabel: string;
  badgeCls: string;
} {
  if (type === 'user_signup') {
    return {
      kind: 'Customer',
      sublabel: 'Member Invite',
      badgeCls:
        'border-sky-500/30 bg-sky-500/12 text-sky-700 dark:text-sky-300',
    };
  }
  const sublabel =
    type === 'driver_onboarding'
      ? 'Driver'
      : type === 'advertiser_onboarding'
        ? 'Advertiser'
        : 'Business';
  return {
    kind: 'Partner',
    sublabel,
    badgeCls:
      'border-violet-500/30 bg-violet-500/12 text-violet-700 dark:text-violet-300',
  };
}

function getReferralStatusPill(status: ReferralStatus): {
  label: string;
  cls: string;
} {
  switch (status) {
    case 'rewarded':
      return {
        label: 'Rewarded',
        cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
      };
    case 'qualified':
      return {
        label: 'Qualified',
        cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
      };
    case 'flagged':
      return {
        label: 'Needs Review',
        cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35',
      };
    case 'rejected':
      return {
        label: 'Rejected',
        cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
      };
    default:
      return {
        label: 'Pending',
        cls: 'bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] border-[var(--ps-accent)]/30',
      };
  }
}

function formatDateShort(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}

function MilestoneStepper({
  type,
  status,
}: {
  type: ReferralType;
  status: ReferralStatus;
}) {
  const targetStep = isPartnerReferral(type)
    ? 'Partner Approved'
    : 'First Paid Order';
  const step2Done = status === 'qualified' || status === 'rewarded';
  const step2Rejected = status === 'rejected';

  return (
    <div className="inline-flex flex-wrap items-center gap-1 text-[11px] leading-tight">
      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
        <Check className="w-3 h-3 shrink-0" />
        <span>Joined</span>
      </span>
      <ArrowRight className="w-3 h-3 text-[var(--ps-text-muted)] shrink-0" />
      <span
        className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-semibold ${
          step2Done
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            : step2Rejected
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
        }`}
      >
        {step2Done ? (
          <Check className="w-3 h-3 shrink-0" />
        ) : step2Rejected ? (
          <XCircle className="w-3 h-3 shrink-0" />
        ) : (
          <Clock className="w-3 h-3 shrink-0" />
        )}
        <span>{targetStep}</span>
      </span>
    </div>
  );
}

export function ReferralsTrackingPanel({
  hubId = null,
  hubs = [],
  isSuperAdmin = false,
  onSavePlatformSetting,
  onPendingCountChange,
  onNotice,
}: ReferralsTrackingPanelProps) {
  const { user } = useAuth();
  const { onboardingAndReferrals, refreshConfig } = useAppConfig();
  const { setStatus } = useAppStatus();
  const showToast = useToastNotice();
  const { confirm: confirmDialog, dialog: confirmModal } =
    useConfirmDialogState();

  const [referrals, setReferrals] = useState<ReferralRow[]>([]);
  const [profilesById, setProfilesById] = useState<Record<string, ProfileMini>>(
    {}
  );
  const [activePromos, setActivePromos] = useState<ActivePromoOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReferralStatus>(
    'all'
  );
  const [hubFilter, setHubFilter] = useState<string>('all');
  const [isMutatingId, setIsMutatingId] = useState<string | null>(null);
  const [showAdvancedFees, setShowAdvancedFees] = useState(false);

  // Super-Admin settings draft state
  const [settingsDraft, setSettingsDraft] =
    useState<OnboardingAndReferralsConfig>(onboardingAndReferrals);
  const [rewardConfigDraft, setRewardConfigDraft] = useState<{
    mode: 'manual' | 'auto';
    customer_reward_promo_code: string;
    partner_bonus_days: number;
  }>({
    mode: 'manual',
    customer_reward_promo_code: '',
    partner_bonus_days: 14,
  });
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      showToast({ type, text });
      onNotice?.({ type, text });
      setStatus(type === 'info' ? 'idle' : type, text);
    },
    [onNotice, setStatus, showToast]
  );

  useEffect(() => {
    queueMicrotask(() => {
      setSettingsDraft(onboardingAndReferrals);
    });
  }, [onboardingAndReferrals]);

  useEffect(() => {
    if (!isSuperAdmin || !isSupabaseConfigured()) return;
    let active = true;

    Promise.all([
      supabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'referral_reward_config')
        .maybeSingle(),
      supabase
        .from('promo_codes')
        .select('id, code, description, discount_type, discount_value, is_active')
        .eq('is_active', true)
        .order('code', { ascending: true })
        .limit(100),
    ]).then(([configRes, promoRes]) => {
      if (!active) return;

      if (configRes.data?.value && typeof configRes.data.value === 'object') {
        const val = configRes.data.value as Record<string, unknown>;
        setRewardConfigDraft({
          mode: val.mode === 'auto' ? 'auto' : 'manual',
          customer_reward_promo_code:
            typeof val.customer_reward_promo_code === 'string'
              ? val.customer_reward_promo_code.toUpperCase()
              : '',
          partner_bonus_days: Math.max(
            0,
            Math.round(Number(val.partner_bonus_days ?? 14) || 0)
          ),
        });
      }

      if (Array.isArray(promoRes.data)) {
        setActivePromos(
          (promoRes.data as Record<string, unknown>[]).map((p) => ({
            id: String(p.id),
            code: String(p.code || '').toUpperCase(),
            description: p.description ? String(p.description) : null,
            discount_type: p.discount_type ? String(p.discount_type) : null,
            discount_value:
              p.discount_value != null ? Number(p.discount_value) : null,
          }))
        );
      }
    });

    return () => {
      active = false;
    };
  }, [isSuperAdmin]);

  const hubMap = useMemo(() => {
    const map = new Map<string, ServiceHubRecord>();
    for (const h of hubs) map.set(h.id, h);
    return map;
  }, [hubs]);

  const hubFilterOptions: CustomSelectOption[] = useMemo(() => {
    const opts: CustomSelectOption[] = [
      { value: 'all', label: 'All Service Hubs' },
    ];
    for (const h of hubs) {
      opts.push({ value: h.id, label: h.name, description: h.state });
    }
    return opts;
  }, [hubs]);

  const promoSelectOptions: CustomSelectOption[] = useMemo(() => {
    const opts: CustomSelectOption[] = [
      {
        value: '',
        label: 'No Promo Code (Use ₹ Credit Only)',
        description: 'Rewards customers with wallet credit instead of a promo code',
      },
    ];

    const seen = new Set<string>();
    for (const promo of activePromos) {
      if (!promo.code || seen.has(promo.code)) continue;
      seen.add(promo.code);
      const valueText =
        promo.discount_type === 'percentage' && promo.discount_value != null
          ? `${promo.discount_value}% off`
          : promo.discount_value != null
            ? `₹${promo.discount_value} off`
            : '';
      const desc = [valueText, promo.description].filter(Boolean).join(' · ');
      opts.push({
        value: promo.code,
        label: promo.code,
        description: desc || 'Active promo code',
      });
    }

    const saved = rewardConfigDraft.customer_reward_promo_code.trim();
    if (saved && !seen.has(saved)) {
      opts.push({
        value: saved,
        label: saved,
        description: 'Currently saved code (inactive or archived)',
      });
    }

    return opts;
  }, [activePromos, rewardConfigDraft.customer_reward_promo_code]);

  const fetchReferrals = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setLoadError(null);
    try {
      let query = supabase
        .from('referrals')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);

      if (isRealHubUuid(hubId)) {
        query = query.eq('hub_id', hubId);
      }

      const { data, error } = await query;
      if (error) {
        setLoadError(error.message);
        return;
      }

      const rows: ReferralRow[] = ((data ?? []) as Record<string, unknown>[]).map(
        (r) => ({
          id: String(r.id),
          referrer_id: String(r.referrer_id || ''),
          referred_user_id: String(r.referred_user_id || ''),
          referral_code_used: String(r.referral_code_used || ''),
          hub_id: r.hub_id ? String(r.hub_id) : null,
          referral_type: (r.referral_type || 'user_signup') as ReferralType,
          status: (r.status || 'pending') as ReferralStatus,
          reward_credit_inr: Number(r.reward_credit_inr ?? 0),
          reward_note: r.reward_note ? String(r.reward_note) : null,
          reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
          qualified_at: r.qualified_at ? String(r.qualified_at) : null,
          rewarded_at: r.rewarded_at ? String(r.rewarded_at) : null,
          created_at: String(r.created_at || new Date().toISOString()),
        })
      );

      setReferrals(rows);
      onPendingCountChange?.(
        rows.filter((r) => r.status === 'pending' || r.status === 'qualified')
          .length
      );

      const uniqueIds = Array.from(
        new Set(
          rows
            .flatMap((r) => [r.referrer_id, r.referred_user_id])
            .filter(Boolean)
        )
      );
      if (uniqueIds.length > 0) {
        const { data: profData } = await supabase
          .from('profiles')
          .select('id, full_name, name, email, phone')
          .in('id', uniqueIds.slice(0, 200));

        const nextMap: Record<string, ProfileMini> = {};
        for (const p of (profData ?? []) as ProfileMini[]) {
          nextMap[p.id] = p;
        }
        setProfilesById(nextMap);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Could not load referrals.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [hubId, onPendingCountChange]);

  useEffect(() => {
    queueMicrotask(() => {
      void fetchReferrals();
    });
  }, [fetchReferrals]);

  const getProfileLabel = useCallback(
    (id: string): { title: string; sub: string } => {
      const p = profilesById[id];
      if (!p) return { title: id.slice(0, 8), sub: 'Member' };
      return {
        title: p.full_name || p.name || p.email || id.slice(0, 8),
        sub: p.phone || p.email || '',
      };
    },
    [profilesById]
  );

  const kpis = useMemo(() => {
    let pending = 0;
    let qualified = 0;
    let rewarded = 0;
    let rejected = 0;
    let flagged = 0;
    let totalCredit = 0;
    const byReferrer = new Map<
      string,
      { referrerId: string; total: number; completed: number }
    >();

    for (const r of referrals) {
      if (r.status === 'pending') pending += 1;
      else if (r.status === 'qualified') qualified += 1;
      else if (r.status === 'rewarded') {
        rewarded += 1;
        totalCredit += Number(r.reward_credit_inr || 0);
      } else if (r.status === 'rejected') rejected += 1;
      else if (r.status === 'flagged') flagged += 1;

      const prev = byReferrer.get(r.referrer_id) || {
        referrerId: r.referrer_id,
        total: 0,
        completed: 0,
      };
      prev.total += 1;
      if (r.status === 'qualified' || r.status === 'rewarded') {
        prev.completed += 1;
      }
      byReferrer.set(r.referrer_id, prev);
    }

    const topReferrers = Array.from(byReferrer.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    return {
      total: referrals.length,
      pending,
      qualified,
      rewarded,
      rejected,
      flagged,
      totalCredit,
      topReferrers,
    };
  }, [referrals]);

  const statusFilters = useMemo(() => {
    const base = BASE_STATUS_FILTERS.map((f) => ({
      ...f,
      count:
        f.id === 'all'
          ? kpis.total
          : f.id === 'pending'
            ? kpis.pending
            : f.id === 'qualified'
              ? kpis.qualified
              : f.id === 'rewarded'
                ? kpis.rewarded
                : kpis.rejected,
    }));
    if (kpis.flagged > 0) {
      base.splice(4, 0, {
        id: 'flagged',
        label: 'Needs Review',
        count: kpis.flagged,
      });
    }
    return base;
  }, [kpis]);

  const filteredReferrals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return referrals.filter((row) => {
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (!hubId && hubFilter !== 'all' && row.hub_id !== hubFilter)
        return false;
      if (!q) return true;
      const refA = getProfileLabel(row.referrer_id);
      const refB = getProfileLabel(row.referred_user_id);
      const hubName = row.hub_id ? hubMap.get(row.hub_id)?.name || '' : '';
      const typeInfo = getTypeDisplay(row.referral_type);
      const haystack = [
        row.referral_code_used,
        refA.title,
        refA.sub,
        refB.title,
        refB.sub,
        hubName,
        typeInfo.kind,
        typeInfo.sublabel,
        row.reward_note || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [
    referrals,
    search,
    statusFilter,
    hubId,
    hubFilter,
    getProfileLabel,
    hubMap,
  ]);

  const getPlannedRewardDetails = useCallback(
    (row: ReferralRow): { creditInr: number; summary: string; note: string } => {
      const defaultCredit = Math.max(
        0,
        Math.round(
          Number(
            row.reward_credit_inr > 0
              ? row.reward_credit_inr
              : settingsDraft.default_referral_credit_inr || 0
          )
        )
      );
      if (isPartnerReferral(row.referral_type)) {
        const bonusDays = Math.max(0, rewardConfigDraft.partner_bonus_days);
        const parts: string[] = [];
        if (bonusDays > 0) parts.push(`+${bonusDays} Extra Plan Days`);
        if (defaultCredit > 0) parts.push(`₹${defaultCredit} Credit`);
        const summary =
          parts.length > 0 ? parts.join(' + ') : 'Verified Partner Bonus';
        return {
          creditInr: defaultCredit,
          summary,
          note: `Partner referral approved (${summary})`,
        };
      }

      const promo = rewardConfigDraft.customer_reward_promo_code.trim();
      const parts: string[] = [];
      if (promo) parts.push(`Promo: ${promo}`);
      if (defaultCredit > 0) parts.push(`₹${defaultCredit} Credit`);
      const summary =
        parts.length > 0 ? parts.join(' + ') : 'Customer Referral Reward';
      return {
        creditInr: defaultCredit,
        summary,
        note: promo
          ? `Customer reward issued (Promo ${promo}${defaultCredit > 0 ? ` + ₹${defaultCredit} credit` : ''})`
          : `Customer referral reward credit (₹${defaultCredit})`,
      };
    },
    [
      rewardConfigDraft.customer_reward_promo_code,
      rewardConfigDraft.partner_bonus_days,
      settingsDraft.default_referral_credit_inr,
    ]
  );

  const handleApproveAndReward = async (row: ReferralRow) => {
    const referrer = getProfileLabel(row.referrer_id);
    const invitee = getProfileLabel(row.referred_user_id);
    const planned = getPlannedRewardDetails(row);

    const ok = await confirmDialog({
      title: 'Approve & Send Referral Reward?',
      description: `Send ${planned.summary} to ${referrer.title} for inviting ${invitee.title} (code ${row.referral_code_used}). The referrer will be notified immediately.`,
      confirmLabel: 'Approve & Send Reward',
      cancelLabel: 'Cancel',
    });
    if (!ok) return;

    setIsMutatingId(row.id);
    setStatus('saving', 'Approving and sending reward…');
    try {
      const nowIso = new Date().toISOString();
      const { error } = await guardWrite(
        supabase
          .from('referrals')
          .update({
            status: 'rewarded',
            qualified_at: row.qualified_at || nowIso,
            rewarded_at: nowIso,
            reward_credit_inr: planned.creditInr,
            reward_note: planned.note,
            reviewed_by: user?.id ?? null,
            updated_at: nowIso,
          })
          .eq('id', row.id)
          .select(),
        'Referrals'
      );

      if (error) {
        notify('error', error.message);
        return;
      }

      // Notify the referrer via in-app notification bell (best-effort)
      if (row.referrer_id) {
        await supabase.from('notifications').insert({
          user_id: row.referrer_id,
          title: 'Referral Reward Unlocked',
          body: `Your invite for ${invitee.title} was approved! Reward issued: ${planned.summary}.`,
          type: 'system',
          is_read: false,
        });
      }

      notify(
        'success',
        `Reward sent to ${referrer.title} (${planned.summary}).`
      );
      await fetchReferrals();
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Could not send referral reward.'
      );
    } finally {
      setIsMutatingId(null);
    }
  };

  const handleRejectReferral = async (row: ReferralRow) => {
    const referrer = getProfileLabel(row.referrer_id);
    const invitee = getProfileLabel(row.referred_user_id);

    const ok = await confirmDialog({
      title: 'Reject This Referral?',
      description: `Reject the invite from ${referrer.title} to ${invitee.title} (code ${row.referral_code_used}). No reward or bonus days will be sent.`,
      confirmLabel: 'Reject Referral',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });
    if (!ok) return;

    setIsMutatingId(row.id);
    setStatus('saving', 'Rejecting referral…');
    try {
      const nowIso = new Date().toISOString();
      const { error } = await guardWrite(
        supabase
          .from('referrals')
          .update({
            status: 'rejected',
            reviewed_by: user?.id ?? null,
            updated_at: nowIso,
          })
          .eq('id', row.id)
          .select(),
        'Referrals'
      );

      if (error) {
        notify('error', error.message);
        return;
      }

      notify(
        'success',
        `Referral ${row.referral_code_used} rejected. No reward was sent.`
      );
      await fetchReferrals();
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Could not reject referral.'
      );
    } finally {
      setIsMutatingId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingSettings) return;
    setIsSavingSettings(true);
    try {
      const cleanPayload: OnboardingAndReferralsConfig = {
        driver_registration_fee_inr: Math.max(
          0,
          Math.round(Number(settingsDraft.driver_registration_fee_inr) || 0)
        ),
        business_registration_fee_inr: Math.max(
          0,
          Math.round(Number(settingsDraft.business_registration_fee_inr) || 0)
        ),
        advertiser_registration_fee_inr: Math.max(
          0,
          Math.round(Number(settingsDraft.advertiser_registration_fee_inr) || 0)
        ),
        registration_fee_note: settingsDraft.registration_fee_note.trim(),
        referrals_enabled: Boolean(settingsDraft.referrals_enabled),
        referral_reward_summary: settingsDraft.referral_reward_summary.trim(),
        default_referral_credit_inr: Math.max(
          0,
          Math.round(Number(settingsDraft.default_referral_credit_inr) || 0)
        ),
        support_whatsapp: settingsDraft.support_whatsapp?.trim() || '',
      };

      const cleanRewardConfig = {
        mode: rewardConfigDraft.mode === 'auto' ? 'auto' : 'manual',
        customer_reward_promo_code: rewardConfigDraft.customer_reward_promo_code
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9_-]/g, ''),
        partner_bonus_days: Math.max(
          0,
          Math.min(365, Math.round(Number(rewardConfigDraft.partner_bonus_days) || 0))
        ),
      };

      if (onSavePlatformSetting) {
        const okReward = await onSavePlatformSetting(
          'referral_reward_config',
          cleanRewardConfig,
          'Referral reward mode updated.'
        );
        const okPolicy = await onSavePlatformSetting(
          'onboarding_and_referrals',
          cleanPayload,
          'Referral reward settings saved!'
        );
        if (okReward && okPolicy) {
          showToast({
            type: 'success',
            text:
              cleanRewardConfig.mode === 'auto'
                ? 'Saved — automatic referral rewards are now active.'
                : 'Saved — referral rewards require manual approval.',
          });
        }
      } else {
        const nowIso = new Date().toISOString();
        const { error } = await guardWrite(
          supabase
            .from('platform_settings')
            .upsert(
              [
                {
                  key: 'onboarding_and_referrals',
                  value: cleanPayload,
                  updated_by: user?.id ?? null,
                  updated_at: nowIso,
                },
                {
                  key: 'referral_reward_config',
                  value: cleanRewardConfig,
                  updated_by: user?.id ?? null,
                  updated_at: nowIso,
                },
              ],
              { onConflict: 'key' }
            )
            .select(),
          'Platform settings'
        );
        if (error) {
          notify('error', error.message);
          return;
        }
        await refreshConfig(true);
        notify('success', 'Referral reward settings saved and applied live!');
      }
    } finally {
      setIsSavingSettings(false);
    }
  };

  return (
    <div
      data-testid="referrals-tracking-panel"
      className="space-y-4 min-w-0 max-w-full overflow-x-clip text-[var(--ps-text)]"
    >
      {/* KPI Header + Top Referrers */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Gift className="w-4 h-4 text-[var(--ps-accent)] shrink-0" />
              <h3 className="text-sm font-extrabold tracking-tight text-[var(--ps-text)] truncate">
                Referrals &amp; Rewards
              </h3>
            </div>
            <p className="text-xs text-[var(--ps-text-muted)] mt-0.5">
              Track customer and partner invites, configure reward rules, and approve payouts in one tap.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchReferrals()}
            disabled={isLoading}
            className="h-8 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center gap-1.5 hover:bg-[var(--ps-surface-alt)] disabled:opacity-60 cursor-pointer shrink-0"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {[
            {
              label: 'Total Invites',
              value: String(kpis.total),
              tone: 'text-[var(--ps-text)]',
            },
            {
              label: 'Pending',
              value: String(kpis.pending),
              tone: 'text-[var(--ps-accent)]',
            },
            {
              label: 'Qualified',
              value: String(kpis.qualified),
              tone: 'text-sky-600 dark:text-sky-400',
            },
            {
              label: 'Rewarded',
              value: String(kpis.rewarded),
              tone: 'text-emerald-600 dark:text-emerald-400',
            },
            {
              label: 'Credits Sent',
              value: `₹${kpis.totalCredit.toLocaleString('en-IN')}`,
              tone: 'text-amber-700 dark:text-amber-300',
            },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 min-w-0"
            >
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] truncate">
                {stat.label}
              </p>
              <p
                className={`mt-0.5 text-lg font-extrabold tabular-nums truncate ${stat.tone}`}
              >
                {stat.value}
              </p>
            </div>
          ))}
        </div>

        {kpis.topReferrers.length > 0 && (
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
              <Trophy className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Top Community Referrers</span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
              {kpis.topReferrers.map((entry, idx) => {
                const info = getProfileLabel(entry.referrerId);
                return (
                  <div
                    key={entry.referrerId}
                    className="shrink-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 min-w-[165px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-extrabold text-amber-600 dark:text-amber-400">
                        #{idx + 1}
                      </span>
                      <span className="text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                        {entry.completed}/{entry.total} completed
                      </span>
                    </div>
                    <p className="text-xs font-bold text-[var(--ps-text)] truncate mt-0.5">
                      {info.title}
                    </p>
                    {info.sub && (
                      <p className="text-[10px] text-[var(--ps-text-muted)] truncate">
                        {info.sub}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Super-Admin Only: Plain-English Reward Settings Card */}
      {isSuperAdmin && (
        <form
          onSubmit={handleSaveSettings}
          data-testid="superadmin-onboarding-referral-settings"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <Settings2 className="w-4 h-4 text-[var(--ps-accent)] shrink-0" />
              <div className="min-w-0">
                <h4 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
                  Reward Settings
                </h4>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Choose manual review or automatic rewards, and set what customers and partners receive.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                setSettingsDraft((prev) => ({
                  ...prev,
                  referrals_enabled: !prev.referrals_enabled,
                }))
              }
              className={`h-8 px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors ${
                settingsDraft.referrals_enabled
                  ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
              }`}
            >
              {settingsDraft.referrals_enabled ? (
                <ToggleRight className="w-4 h-4" />
              ) : (
                <ToggleLeft className="w-4 h-4" />
              )}
              <span>
                Referrals {settingsDraft.referrals_enabled ? 'Active' : 'Paused'}
              </span>
            </button>
          </div>

          {/* Manual Approval vs Automatic Rewards */}
          <div
            data-testid="superadmin-referral-reward-mode"
            className="space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                Approval Mode
              </span>
              <span
                className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                  rewardConfigDraft.mode === 'auto'
                    ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 text-[var(--ps-accent)]'
                }`}
              >
                {rewardConfigDraft.mode === 'auto'
                  ? 'Automatic Rewards On'
                  : 'Manual Approval'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="referral-mode-manual-btn"
                onClick={() =>
                  setRewardConfigDraft((prev) => ({ ...prev, mode: 'manual' }))
                }
                className={`rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                  rewardConfigDraft.mode === 'manual'
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-text)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                  <span className="text-xs font-extrabold">Manual Approval</span>
                </div>
                <span className="block text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                  Review each referral before sending rewards.
                </span>
              </button>

              <button
                type="button"
                data-testid="referral-mode-auto-btn"
                onClick={() =>
                  setRewardConfigDraft((prev) => ({ ...prev, mode: 'auto' }))
                }
                className={`rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                  rewardConfigDraft.mode === 'auto'
                    ? 'border-emerald-500 bg-emerald-500/10 text-[var(--ps-text)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="text-xs font-extrabold">
                    Automatic Rewards
                  </span>
                </div>
                <span className="block text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                  Reward customers and partners automatically as soon as their invite completes a milestone.
                </span>
              </button>
            </div>
          </div>

          {/* Customer Reward & Partner Bonus */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-[var(--ps-text)]">
                Customer Reward · Promo Code
              </label>
              <CustomSelectModal
                value={rewardConfigDraft.customer_reward_promo_code}
                onChange={(val) =>
                  setRewardConfigDraft((prev) => ({
                    ...prev,
                    customer_reward_promo_code: val.toUpperCase(),
                  }))
                }
                options={promoSelectOptions}
                placeholder="Pick an active promo code…"
                label="Choose Customer Reward Promo Code"
                hideLabel
                testId="referral-auto-promo-code-input"
                triggerClassName="h-9"
              />
              <p className="text-[10px] text-[var(--ps-text-muted)]">
                Sent to customers when their invited friend completes a first paid order.
              </p>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-[var(--ps-text)]">
                Customer Reward · Credit Amount (₹)
              </label>
              <input
                type="number"
                min={0}
                value={settingsDraft.default_referral_credit_inr}
                onChange={(e) =>
                  setSettingsDraft((prev) => ({
                    ...prev,
                    default_referral_credit_inr: Math.max(
                      0,
                      Math.round(Number(e.target.value) || 0)
                    ),
                  }))
                }
                className="w-full h-9 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-mono text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
              <p className="text-[10px] text-[var(--ps-text-muted)]">
                Optional wallet credit amount (set to 0 if rewarding via promo code only).
              </p>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-[var(--ps-text)]">
                Partner Bonus · Extra Plan Days
              </label>
              <input
                type="number"
                min={0}
                max={365}
                value={rewardConfigDraft.partner_bonus_days}
                onChange={(e) =>
                  setRewardConfigDraft((prev) => ({
                    ...prev,
                    partner_bonus_days: Math.max(
                      0,
                      Math.min(365, Math.round(Number(e.target.value) || 0))
                    ),
                  }))
                }
                data-testid="referral-auto-partner-days-input"
                className="w-full h-9 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-mono text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
              <p className="text-[10px] text-[var(--ps-text-muted)]">
                Extra subscription days added when an invited partner gets approved.
              </p>
            </div>
          </div>

          {/* Collapsible Partner Registration Fees & Public Summary */}
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/60">
            <button
              type="button"
              onClick={() => setShowAdvancedFees((prev) => !prev)}
              className="w-full h-9 px-3 flex items-center justify-between text-xs font-bold text-[var(--ps-text)] cursor-pointer hover:bg-[var(--ps-surface-alt)]/50 rounded-xl transition-colors"
            >
              <span>Partner Registration Fees &amp; Invite Message Copy</span>
              {showAdvancedFees ? (
                <ChevronUp className="w-4 h-4 text-[var(--ps-text-muted)]" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[var(--ps-text-muted)]" />
              )}
            </button>

            <AnimatePresence initial={false}>
              {showAdvancedFees && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  className="overflow-hidden"
                >
                  <div className="px-3 pb-3 pt-1 space-y-3 border-t border-[var(--ps-border)]">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-[var(--ps-text)]">
                          Business Sign-Up Fee (₹)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={settingsDraft.business_registration_fee_inr}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              business_registration_fee_inr:
                                Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full h-9 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-mono text-[var(--ps-text)]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-[var(--ps-text)]">
                          Driver Sign-Up Fee (₹)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={settingsDraft.driver_registration_fee_inr}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              driver_registration_fee_inr:
                                Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full h-9 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-mono text-[var(--ps-text)]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-[var(--ps-text)]">
                          Advertiser Sign-Up Fee (₹)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={settingsDraft.advertiser_registration_fee_inr}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              advertiser_registration_fee_inr:
                                Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full h-9 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-mono text-[var(--ps-text)]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-[var(--ps-text)]">
                          Fee Explanation Note
                        </label>
                        <input
                          type="text"
                          value={settingsDraft.registration_fee_note}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              registration_fee_note: e.target.value,
                            }))
                          }
                          placeholder="One-time partner verification fee payable only after approval."
                          className="w-full h-9 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs text-[var(--ps-text)]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-[var(--ps-text)]">
                          Invite Reward Description (Shown to Users)
                        </label>
                        <input
                          type="text"
                          value={settingsDraft.referral_reward_summary}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              referral_reward_summary: e.target.value,
                            }))
                          }
                          placeholder="Invite friends, local shops, or drivers and earn rewards when they complete their first milestone."
                          className="w-full h-9 px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs text-[var(--ps-text)]"
                        />
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span className="text-[11px] text-[var(--ps-text-muted)]">
              Changes take effect immediately for all customer and partner invite links.
            </span>
            <button
              type="submit"
              disabled={isSavingSettings}
              data-testid="save-onboarding-referral-settings-btn"
              className="h-9 px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-95 disabled:opacity-60 cursor-pointer shrink-0"
            >
              {isSavingSettings ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>Save Settings</span>
            </button>
          </div>
        </form>
      )}

      {/* Referral Activity Queue */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[var(--ps-accent)] shrink-0" />
            <h4 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
              Referral Activity Queue
            </h4>
          </div>
          <span className="text-[11px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
            Showing {filteredReferrals.length} of {referrals.length}
          </span>
        </div>

        <WorkspaceTableToolbar>
          <div className="relative w-full min-w-0 sm:flex-1 sm:min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-[var(--ps-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search referrer, invitee, invite code, or hub…"
              data-testid="referrals-search-input"
              className="w-full h-9 pl-9 pr-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>

          {!hubId && hubs.length > 0 && (
            <div className="w-full sm:w-52 shrink-0">
              <CustomSelectModal
                value={hubFilter}
                onChange={setHubFilter}
                options={hubFilterOptions}
                placeholder="Filter by Hub"
                label="Filter by Hub"
                hideLabel
                triggerClassName="h-9"
              />
            </div>
          )}
        </WorkspaceTableToolbar>

        {/* Wrapping Status Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {statusFilters.map((opt) => {
            const active = statusFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`h-8 px-2.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)]'
                    : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border-[var(--ps-border)] hover:text-[var(--ps-text)]'
                }`}
              >
                <span>{opt.label}</span>
                <span
                  className={`text-[10px] tabular-nums px-1.5 py-0.2 rounded-md ${
                    active
                      ? 'bg-white/20 text-[var(--ps-accent-fg)]'
                      : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {opt.count}
                </span>
              </button>
            );
          })}
        </div>

        {loadError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="break-words">{loadError}</span>
          </div>
        )}

        {/* Loading / Empty states */}
        {isLoading ? (
          <div className="py-10 text-center text-xs text-[var(--ps-text-muted)]">
            <Loader2 className="w-5 h-5 animate-spin mx-auto mb-1.5" />
            Loading referral activity…
          </div>
        ) : filteredReferrals.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)]/50 py-10 px-4 text-center space-y-1">
            <Gift className="w-6 h-6 mx-auto text-[var(--ps-text-muted)] opacity-70" />
            <p className="text-xs font-bold text-[var(--ps-text)]">
              No referrals match your filters
            </p>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              New customer and partner invites will appear here as soon as someone uses an invite code.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Card Queue */}
            <div className="space-y-2.5 md:hidden">
              {filteredReferrals.map((row) => {
                const referrer = getProfileLabel(row.referrer_id);
                const invitee = getProfileLabel(row.referred_user_id);
                const pill = getReferralStatusPill(row.status);
                const typeInfo = getTypeDisplay(row.referral_type);
                const planned = getPlannedRewardDetails(row);
                const hubName = row.hub_id
                  ? hubMap.get(row.hub_id)?.name || 'Hub'
                  : 'All Hubs';
                const isBusy = isMutatingId === row.id;
                const canAct =
                  row.status === 'pending' ||
                  row.status === 'qualified' ||
                  row.status === 'flagged';

                return (
                  <div
                    key={row.id}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${typeInfo.badgeCls}`}
                          >
                            {typeInfo.kind} · {typeInfo.sublabel}
                          </span>
                          <span className="font-mono text-[11px] font-bold text-[var(--ps-accent)]">
                            {row.referral_code_used}
                          </span>
                        </div>
                        <p className="text-[10px] text-[var(--ps-text-muted)] mt-0.5">
                          {hubName} · {formatDateShort(row.created_at)}
                        </p>
                      </div>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0 ${pill.cls}`}
                      >
                        {pill.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="min-w-0 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1.5">
                        <p className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                          Referrer
                        </p>
                        <p className="font-bold text-[var(--ps-text)] truncate">
                          {referrer.title}
                        </p>
                        {referrer.sub && (
                          <p className="text-[10px] text-[var(--ps-text-muted)] truncate">
                            {referrer.sub}
                          </p>
                        )}
                      </div>

                      <div className="min-w-0 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1.5">
                        <p className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                          Invitee
                        </p>
                        <p className="font-semibold text-[var(--ps-text)] truncate">
                          {invitee.title}
                        </p>
                        {invitee.sub && (
                          <p className="text-[10px] text-[var(--ps-text-muted)] truncate">
                            {invitee.sub}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <MilestoneStepper
                        type={row.referral_type}
                        status={row.status}
                      />
                      <span className="text-[11px] font-semibold text-[var(--ps-text)]">
                        {row.status === 'rewarded' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {row.reward_credit_inr > 0
                              ? `₹${row.reward_credit_inr}`
                              : row.reward_note || 'Rewarded'}
                          </span>
                        ) : (
                          <span className="text-[var(--ps-text-muted)]">
                            {planned.summary}
                          </span>
                        )}
                      </span>
                    </div>

                    {canAct && (
                      <div className="flex items-center gap-2 pt-1 border-t border-[var(--ps-border)]">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleApproveAndReward(row)}
                          className="flex-1 h-8 px-3 rounded-xl bg-emerald-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Award className="w-3.5 h-3.5" />
                          )}
                          <span>Approve &amp; Send Reward</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRejectReferral(row)}
                          className="h-8 px-3 rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs font-bold inline-flex items-center gap-1 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Compact Table */}
            <div className="hidden md:block">
              <ResponsiveTableScroll minWidthClass="min-w-[880px]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--ps-border)] text-[10px] uppercase tracking-wider text-[var(--ps-text-muted)] bg-[var(--ps-bg)]/70">
                      <th className="py-2.5 px-3 font-bold">Referrer</th>
                      <th className="py-2.5 px-3 font-bold">Invitee</th>
                      <th className="py-2.5 px-3 font-bold">Type</th>
                      <th className="py-2.5 px-3 font-bold">
                        Milestone Progress
                      </th>
                      <th className="py-2.5 px-3 font-bold">Reward &amp; Status</th>
                      <th className="py-2.5 px-3 font-bold text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ps-border)]">
                    {filteredReferrals.map((row) => {
                      const referrer = getProfileLabel(row.referrer_id);
                      const invitee = getProfileLabel(row.referred_user_id);
                      const pill = getReferralStatusPill(row.status);
                      const typeInfo = getTypeDisplay(row.referral_type);
                      const planned = getPlannedRewardDetails(row);
                      const hubName = row.hub_id
                        ? hubMap.get(row.hub_id)?.name || 'Hub'
                        : 'All Hubs';
                      const isBusy = isMutatingId === row.id;
                      const canAct =
                        row.status === 'pending' ||
                        row.status === 'qualified' ||
                        row.status === 'flagged';

                      return (
                        <tr
                          key={row.id}
                          className="hover:bg-[var(--ps-surface-alt)]/45 transition-colors"
                        >
                          <td className="py-2.5 px-3 align-top max-w-[180px]">
                            <div className="font-bold text-[var(--ps-text)] truncate">
                              {referrer.title}
                            </div>
                            {referrer.sub && (
                              <div className="text-[10px] text-[var(--ps-text-muted)] truncate">
                                {referrer.sub}
                              </div>
                            )}
                            <div className="text-[10px] font-mono font-bold text-[var(--ps-accent)] mt-0.5">
                              {row.referral_code_used}
                            </div>
                          </td>

                          <td className="py-2.5 px-3 align-top max-w-[180px]">
                            <div className="font-semibold text-[var(--ps-text)] truncate">
                              {invitee.title}
                            </div>
                            {invitee.sub && (
                              <div className="text-[10px] text-[var(--ps-text-muted)] truncate">
                                {invitee.sub}
                              </div>
                            )}
                            <div className="text-[10px] text-[var(--ps-text-muted)] tabular-nums mt-0.5">
                              {formatDateShort(row.created_at)}
                            </div>
                          </td>

                          <td className="py-2.5 px-3 align-top whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${typeInfo.badgeCls}`}
                            >
                              {typeInfo.kind}
                            </span>
                            <div className="text-[10px] text-[var(--ps-text-muted)] mt-0.5">
                              {typeInfo.sublabel} · {hubName}
                            </div>
                          </td>

                          <td className="py-2.5 px-3 align-top whitespace-nowrap">
                            <MilestoneStepper
                              type={row.referral_type}
                              status={row.status}
                            />
                          </td>

                          <td className="py-2.5 px-3 align-top max-w-[210px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-bold ${pill.cls}`}
                              >
                                {pill.label}
                              </span>
                              {row.status === 'rewarded' &&
                                row.reward_credit_inr > 0 && (
                                  <span className="inline-flex items-center gap-0.5 text-[11px] font-mono font-bold text-emerald-700 dark:text-emerald-300">
                                    <Coins className="w-3 h-3" />₹
                                    {row.reward_credit_inr}
                                  </span>
                                )}
                            </div>
                            <p className="text-[10px] text-[var(--ps-text-muted)] mt-0.5 truncate">
                              {row.status === 'rewarded'
                                ? row.reward_note || 'Reward sent'
                                : row.status === 'rejected'
                                  ? 'No reward issued'
                                  : planned.summary}
                            </p>
                          </td>

                          <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                            {canAct ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleApproveAndReward(row)
                                  }
                                  className="h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                                >
                                  {isBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Award className="w-3 h-3" />
                                  )}
                                  <span>Approve &amp; Send Reward</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleRejectReferral(row)}
                                  className="h-8 px-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px] font-bold inline-flex items-center gap-1 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                                >
                                  <XCircle className="w-3 h-3" />
                                  <span>Reject</span>
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-[var(--ps-text-muted)]">
                                {row.status === 'rewarded'
                                  ? 'Completed'
                                  : 'Closed'}
                              </span>
                            )}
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
      </div>

      {confirmModal}
    </div>
  );
}
