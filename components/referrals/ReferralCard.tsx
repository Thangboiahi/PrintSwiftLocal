'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useHydrated } from '@/hooks/useHydrated';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Gift,
  Loader2,
  MessageCircle,
  Share2,
  Sparkles,
  Users,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { useShare } from '@/components/ui/ShareSheetModal';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import {
  clearPendingReferralCode,
  normalizeReferralCode,
  readPendingReferralCode,
} from '@/lib/referrals/pending-ref';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { buildContextualWhatsAppMessage } from '@/lib/utils/whatsapp';
import { useToastNotice } from '@/lib/hooks/useToastNotice';

interface ReferralLedgerRow {
  id: string;
  referral_type: string;
  status: string;
  reward_amount_inr: number;
  reward_note: string | null;
  invitee_label: string | null;
  has_paid_order: boolean;
  is_verified_partner: boolean;
  created_at: string;
  qualified_at: string | null;
  rewarded_at: string | null;
}

const REFERRAL_STATUS_META: Record<
  string,
  { label: string; badgeClass: string }
> = {
  pending: {
    label: 'Pending',
    badgeClass:
      'border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  qualified: {
    label: 'Qualified',
    badgeClass:
      'border-sky-500/30 bg-sky-500/12 text-sky-700 dark:text-sky-300',
  },
  rewarded: {
    label: 'Rewarded',
    badgeClass:
      'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  rejected: {
    label: 'Closed',
    badgeClass:
      'border-slate-400/30 bg-slate-500/10 text-slate-600 dark:text-slate-400',
  },
};

export function ReferralCard() {
  const { user, fullName } = useAuth();
  const { activeHub, onboardingAndReferrals } = useAppConfig();
  const { share } = useShare();
  const { setStatus } = useAppStatus();

  const [myCode, setMyCode] = useState<string>('');
  const [referredByUserId, setReferredByUserId] = useState<string | null>(null);
  const [referrals, setReferrals] = useState<ReferralLedgerRow[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [copied, setCopied] = useState<boolean>(false);

  const [friendCodeInput, setFriendCodeInput] = useState<string>(() => {
    return readPendingReferralCode() || '';
  });
  const [isApplyingCode, setIsApplyingCode] = useState<boolean>(false);
  const setApplyFeedback = useToastNotice();

  const referralsEnabled =
    onboardingAndReferrals?.referrals_enabled !== false;
  const rewardInr = Number(
    onboardingAndReferrals?.default_referral_credit_inr ?? 50
  );

  const userId = user?.id ?? null;

  const loadReferralData = useCallback(async () => {
    if (!userId || !isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const [codeRpcRes, profileRes, milestoneRpcRes] = await Promise.all([
        supabase.rpc('ensure_user_referral_code'),
        supabase
          .from('profiles')
          .select('referral_code, referred_by_user_id')
          .eq('id', userId)
          .maybeSingle(),
        supabase.rpc('get_my_referral_milestones'),
      ]);

      const resolvedCode =
        (typeof codeRpcRes.data === 'string' && codeRpcRes.data.trim()) ||
        (typeof profileRes.data?.referral_code === 'string' &&
          profileRes.data.referral_code.trim()) ||
        '';
      setMyCode(resolvedCode);
      setReferredByUserId(
        typeof profileRes.data?.referred_by_user_id === 'string'
          ? profileRes.data.referred_by_user_id
          : null
      );

      if (!milestoneRpcRes.error && Array.isArray(milestoneRpcRes.data)) {
        setReferrals(
          (milestoneRpcRes.data as Array<Record<string, unknown>>).map((row) => ({
            id: String(row.id),
            referral_type: String(row.referral_type || 'user_signup'),
            status: String(row.status || 'pending'),
            reward_amount_inr: Number(row.reward_credit_inr || 0),
            reward_note:
              typeof row.reward_note === 'string' ? row.reward_note : null,
            invitee_label:
              typeof row.invitee_label === 'string' ? row.invitee_label : null,
            has_paid_order: Boolean(row.has_paid_order),
            is_verified_partner: Boolean(row.is_verified_partner),
            created_at: String(row.created_at || ''),
            qualified_at:
              typeof row.qualified_at === 'string' ? row.qualified_at : null,
            rewarded_at:
              typeof row.rewarded_at === 'string' ? row.rewarded_at : null,
          }))
        );
      } else {
        const ledgerRes = await supabase
          .from('referrals')
          .select(
            'id, referral_type, status, reward_credit_inr, reward_note, created_at, qualified_at, rewarded_at'
          )
          .eq('referrer_id', userId)
          .order('created_at', { ascending: false })
          .limit(20);

        if (Array.isArray(ledgerRes.data)) {
          setReferrals(
            ledgerRes.data.map((row) => ({
              id: String(row.id),
              referral_type: String(row.referral_type || 'user_signup'),
              status: String(row.status || 'pending'),
              reward_amount_inr: Number(row.reward_credit_inr || 0),
              reward_note:
                typeof row.reward_note === 'string' ? row.reward_note : null,
              invitee_label: null,
              has_paid_order:
                row.status === 'qualified' || row.status === 'rewarded',
              is_verified_partner:
                (row.status === 'qualified' || row.status === 'rewarded') &&
                String(row.referral_type || '').includes('partner'),
              created_at: String(row.created_at || ''),
              qualified_at:
                typeof row.qualified_at === 'string' ? row.qualified_at : null,
              rewarded_at:
                typeof row.rewarded_at === 'string' ? row.rewarded_at : null,
            }))
          );
        }
      }
    } catch {
      // Non-fatal fallback
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    let active = true;
    if (!userId || !isSupabaseConfigured()) {
      queueMicrotask(() => {
        if (active) setIsLoading(false);
      });
      return () => {
        active = false;
      };
    }

    const timer = window.setTimeout(() => {
      if (active) {
        void loadReferralData();
      }
    }, 0);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [userId, loadReferralData]);

  const isHydrated = useHydrated();
  const inviteUrl = useMemo(() => {
    if (!myCode) return '';
    const origin =
      isHydrated && typeof window !== 'undefined' ? window.location.origin : '';
    return origin
      ? `${origin}/?ref=${encodeURIComponent(myCode)}`
      : `/?ref=${encodeURIComponent(myCode)}`;
  }, [myCode, isHydrated]);

  const whatsappShareUrl = useMemo(() => {
    if (!myCode) return '';
    const hubName = activeHub?.name || 'your city';
    const message = buildContextualWhatsAppMessage({
      type: 'referral_invite',
      hub: hubName,
      code: myCode,
      url: inviteUrl,
    });
    return `https://wa.me/?text=${encodeURIComponent(message)}`;
  }, [myCode, activeHub?.name, inviteUrl]);

  const counts = useMemo(() => {
    let joined = 0;
    let milestoneComplete = 0;
    let rewarded = 0;
    for (const row of referrals) {
      if (row.status !== 'rejected') joined++;
      if (
        row.has_paid_order ||
        row.is_verified_partner ||
        row.status === 'qualified' ||
        row.status === 'rewarded'
      ) {
        milestoneComplete++;
      }
      if (row.status === 'rewarded') rewarded++;
    }
    return {
      invited: referrals.length,
      joined,
      milestoneComplete,
      rewarded,
    };
  }, [referrals]);

  const handleCopyCode = async () => {
    if (!myCode) return;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(myCode);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (ok) {
      setCopied(true);
      setStatus('success', 'Referral code copied');
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      setStatus('error', 'Could not copy code');
    }
  };

  const handleShareInvite = () => {
    if (!myCode) return;
    const hubName = activeHub?.name || 'your city';
    const message = buildContextualWhatsAppMessage({
      type: 'referral_invite',
      hub: hubName,
      code: myCode,
      url: inviteUrl,
    });
    void share({
      title: 'Join DD oodle with my Referral Code',
      // v27b: referral invites always carry the official DD oodle logo (never initials / photos)
      useBrandLogo: true,
      text: `Use my DD oodle invite code ${myCode} to discover ${hubName}, Pick N Drop, food & print.`,
      url: inviteUrl,
      whatsappMessage: message,
    });
  };

  const handleApplyFriendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setApplyFeedback(null);
    const cleaned = normalizeReferralCode(friendCodeInput);
    if (!cleaned) {
      setApplyFeedback({
        type: 'error',
        text: 'Enter a valid referral code (e.g., DDOODLE123).',
      });
      return;
    }

    setIsApplyingCode(true);
    try {
      const { data, error } = await supabase.rpc('apply_referral_code', {
        p_code: cleaned,
        p_referral_type: 'user_signup',
        p_hub_id: activeHub?.id || null,
      });

      if (error) {
        setApplyFeedback({
          type: 'error',
          text: error.message || 'Could not apply referral code.',
        });
        return;
      }

      const result = data as { ok?: boolean; error?: string } | null;
      if (result && result.ok === false) {
        setApplyFeedback({
          type: 'error',
          text: result.error || 'Referral code could not be applied.',
        });
        return;
      }

      clearPendingReferralCode();
      setFriendCodeInput('');
      setApplyFeedback({
        type: 'success',
        text: `Referral code ${cleaned} applied! Welcome to DD oodle.`,
      });
      setStatus('success', 'Referral code applied');
      await loadReferralData();
    } catch (err) {
      setApplyFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Network error applying referral code.',
      });
    } finally {
      setIsApplyingCode(false);
    }
  };

  if (!user || !referralsEnabled) {
    return null;
  }

  return (
    <section
      id="referrals"
      data-testid="profile-referral-card"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 shadow-xs space-y-4 scroll-mt-24"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-theme-primary/25 bg-theme-primary/10 text-theme-primary">
            <Gift className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold tracking-tight text-[var(--ps-text)]">
              Invite Friends &amp; Earn
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)]">
              Share your personal code for {activeHub?.name || 'your hub'}
              {rewardInr > 0
                ? ` — earn ₹${rewardInr.toLocaleString('en-IN')} credit per qualified invite.`
                : ' and grow your local community.'}
            </p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-theme-primary/25 bg-theme-primary/10 px-2 py-0.5 text-[10px] font-bold text-theme-primary">
          <Sparkles className="h-3 w-3" />
          <span>Referrals</span>
        </span>
      </div>

      {/* Personal Code & Share Bar */}
      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/80 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
            Your Personal Referral Code
          </div>
          {isLoading ? (
            <div className="mt-1 h-6 w-32 animate-pulse rounded bg-[var(--ps-surface-alt)]" />
          ) : (
            <div
              data-testid="my-referral-code-value"
              className="mt-0.5 font-mono text-lg font-extrabold tracking-widest text-[var(--ps-text)] select-all"
            >
              {myCode || 'UNAVAILABLE'}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!myCode || isLoading}
            onClick={() => void handleCopyCode()}
            data-testid="copy-referral-code-btn"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-theme-primary hover:text-theme-primary transition-colors disabled:opacity-50 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-theme-primary" />
                <span>Copy Code</span>
              </>
            )}
          </button>

          {whatsappShareUrl && !isLoading && (
            <a
              href={whatsappShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="share-referral-whatsapp-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 text-xs font-bold text-white shadow-xs transition-colors"
            >
              <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Share on WhatsApp</span>
            </a>
          )}

          <button
            type="button"
            disabled={!myCode || isLoading}
            onClick={handleShareInvite}
            data-testid="share-referral-invite-btn"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-theme-primary px-3.5 text-xs font-bold text-theme-primary-foreground shadow-xs hover:opacity-95 transition-opacity disabled:opacity-50 cursor-pointer"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>Share Link</span>
          </button>
        </div>
      </div>

      {/* Enter a Friend's Referral Code (only shown if user has not already been referred) */}
      {!isLoading && !referredByUserId && (
        <form
          onSubmit={(e) => void handleApplyFriendCode(e)}
          data-testid="apply-friend-referral-form"
          className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/40 p-3 space-y-2"
        >
          <label
            htmlFor="friend-referral-code-input"
            className="block text-xs font-bold text-[var(--ps-text)]"
          >
            Enter a Friend&apos;s Referral Code
          </label>
          <div className="flex items-center gap-2">
            <input
              id="friend-referral-code-input"
              type="text"
              value={friendCodeInput}
              onChange={(e) =>
                setFriendCodeInput(e.target.value.toUpperCase().slice(0, 24))
              }
              placeholder="e.g. DDOODLE7A2B"
              data-testid="friend-referral-code-input"
              className="h-9 flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 font-mono text-xs font-bold uppercase tracking-wider text-[var(--ps-text)] placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:tracking-normal placeholder:text-[var(--ps-text-muted)] focus:border-theme-primary focus:outline-none"
            />
            <button
              type="submit"
              disabled={isApplyingCode || !friendCodeInput.trim()}
              data-testid="apply-friend-referral-btn"
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-theme-primary px-3.5 text-xs font-bold text-theme-primary-foreground transition-opacity hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              {isApplyingCode ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              <span>Apply</span>
            </button>
          </div>

        </form>
      )}

      {!isLoading && referredByUserId && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>A referral code is linked to your account.</span>
        </div>
      )}

      {/* My Referrals Milestone Tracker */}
      <div
        data-testid="referral-milestone-tracker"
        className="space-y-3 pt-1 border-t border-[var(--ps-border)]"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
            <Users className="h-3.5 w-3.5 text-theme-primary" />
            <span>Invite &amp; Track Milestones</span>
          </h3>
          <span className="font-mono text-[11px] font-semibold text-[var(--ps-text-muted)]">
            {referrals.length} tracked · {counts.rewarded} rewarded
          </span>
        </div>

        {/* 3-Stage Aggregate Milestone Pipeline */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/70 p-2.5 text-center">
            <div className="text-[10px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
              1. Invited
            </div>
            <div className="mt-0.5 font-mono text-base font-extrabold text-[var(--ps-text)] tabular-nums">
              {counts.invited}
            </div>
          </div>
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/70 p-2.5 text-center">
            <div className="text-[10px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
              2. Joined
            </div>
            <div className="mt-0.5 font-mono text-base font-extrabold text-sky-600 dark:text-sky-400 tabular-nums">
              {counts.joined}
            </div>
          </div>
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/70 p-2.5 text-center">
            <div className="text-[10px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)] leading-tight">
              3. Verified / Paid
            </div>
            <div className="mt-0.5 font-mono text-base font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
              {counts.milestoneComplete}
            </div>
          </div>
        </div>

        {referrals.length > 0 ? (
          <div className="divide-y divide-[var(--ps-border)] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/40 overflow-hidden">
            {referrals.slice(0, 8).map((item) => {
              const badge =
                REFERRAL_STATUS_META[item.status] ||
                REFERRAL_STATUS_META.pending;
              const isPartnerInvite = item.referral_type.includes('partner') ||
                item.referral_type.includes('driver') ||
                item.referral_type.includes('advertiser');
              const typeLabel = isPartnerInvite
                ? 'Partner Referral'
                : 'Friend Signup';
              const step2Done = item.status !== 'rejected';
              const step3Done =
                item.has_paid_order ||
                item.is_verified_partner ||
                item.status === 'qualified' ||
                item.status === 'rewarded';
              const step3Label = isPartnerInvite
                ? 'Verified Partner'
                : 'First Paid Order';

              return (
                <div
                  key={item.id}
                  data-testid={`referral-milestone-row-${item.id}`}
                  className="px-3 py-2.5 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-bold text-[var(--ps-text)] block truncate">
                        {item.invitee_label
                          ? `${item.invitee_label} · ${typeLabel}`
                          : typeLabel}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px] text-[var(--ps-text-muted)]">
                        <Clock className="h-2.5 w-2.5" />
                        {item.created_at
                          ? new Date(item.created_at).toLocaleDateString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                              timeZone: 'Asia/Kolkata',
                            })
                          : 'Recent'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {item.reward_amount_inr > 0 && (
                        <span className="font-mono text-[11px] font-bold text-[var(--ps-text)] tabular-nums">
                          ₹{item.reward_amount_inr.toLocaleString('en-IN')}
                        </span>
                      )}
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${badge.badgeClass}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                  </div>

                  {/* Per-invite 3-stage milestone pills */}
                  <div className="grid grid-cols-3 gap-1.5 text-[10px] font-semibold">
                    <span className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-1 text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                      <span className="truncate">Invited</span>
                    </span>
                    <span
                      className={`inline-flex items-center justify-center gap-1 rounded-lg border px-1.5 py-1 ${
                        step2Done
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                      <span className="truncate">Joined</span>
                    </span>
                    <span
                      className={`inline-flex items-center justify-center gap-1 rounded-lg border px-1.5 py-1 ${
                        step3Done
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      {step3Done ? (
                        <CheckCircle2 className="h-3 w-3 shrink-0" />
                      ) : (
                        <Clock className="h-3 w-3 shrink-0" />
                      )}
                      <span className="truncate">{step3Label}</span>
                    </span>
                  </div>

                  {item.reward_note && item.status === 'rewarded' && (
                    <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                      {item.reward_note}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-[var(--ps-border)] px-3 py-2.5 text-center text-[11px] text-[var(--ps-text-muted)]">
            No invites tracked yet. Tap <strong>Share on WhatsApp</strong> above to send your personal link!
          </p>
        )}
      </div>
    </section>
  );
}

export default ReferralCard;
