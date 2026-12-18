'use client';

import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Megaphone,
  ShieldCheck,
  Sparkles,
  Store,
} from 'lucide-react';
import { supabase } from '@/lib/supabase/client';

export interface VerifiedPartnerFastTrackCardProps {
  track: 'business_owner' | 'advertiser';
  verifiedName: string;
  verifiedPhone: string;
  verifiedHubName: string;
  pendingPlanSlug?: string | null;
  pendingCycle?: string | null;
  accessToken?: string | null;
  onUnlocked: (destinationUrl: string) => void;
}

export function VerifiedPartnerFastTrackCard({
  track,
  verifiedName,
  verifiedPhone,
  verifiedHubName,
  pendingPlanSlug,
  pendingCycle,
  accessToken,
  onUnlocked,
}: VerifiedPartnerFastTrackCardProps) {
  const [isActivating, setIsActivating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isOwnerTrack = track === 'business_owner';
  const apiTrack = isOwnerTrack ? 'owner' : 'advertiser';
  const Icon = isOwnerTrack ? Store : Megaphone;

  const ctaLabel = pendingPlanSlug
    ? isOwnerTrack
      ? 'Activate Owner Workspace & Continue to Plan'
      : 'Activate Advertiser Desk & Continue to Plan'
    : isOwnerTrack
      ? 'Activate Owner Workspace'
      : 'Activate Advertiser Desk';

  const handleActivate = async () => {
    if (isActivating) return;
    setIsActivating(true);
    setError(null);

    try {
      const token =
        accessToken ||
        (await supabase.auth.getSession()).data.session?.access_token ||
        '';

      const res = await fetch('/api/onboarding/fast-track-role', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ track: apiTrack }),
      });

      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        workspaceUrl?: string;
        error?: string;
      } | null;

      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error || 'Could not activate workspace right now.'
        );
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('printswift:profile-updated'));
      }

      const fallbackWorkspace = isOwnerTrack
        ? '/workspace/owner'
        : '/workspace/advertiser';

      const destination = pendingPlanSlug
        ? `/pricing?plan=${encodeURIComponent(pendingPlanSlug)}&cycle=${encodeURIComponent(
            pendingCycle || 'monthly'
          )}&checkout=1`
        : payload.workspaceUrl || fallbackWorkspace;

      onUnlocked(destination);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to activate partner workspace. Please try again.'
      );
      setIsActivating(false);
    }
  };

  const summaryParts = [
    verifiedName.trim() || 'Verified Partner',
    verifiedPhone.trim() || null,
    verifiedHubName.trim() || null,
  ].filter((part): part is string => Boolean(part));

  return (
    <section
      data-testid={`fast-track-unlock-card-${apiTrack}`}
      className="rounded-2xl border border-emerald-500/35 bg-[var(--ps-surface)] p-5 sm:p-6 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-3 py-1 text-[11px] font-extrabold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>Identity KYC Verified</span>
        </span>
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ps-text-muted)]">
          <Sparkles className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
          <span>No extra documents needed</span>
        </span>
      </div>

      <div className="flex items-start gap-3.5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0 space-y-1">
          <h2 className="text-base font-extrabold text-[var(--ps-text)]">
            {isOwnerTrack
              ? 'Unlock Business & Fleet Owner Workspace Instantly'
              : 'Unlock Bulletin Advertiser Desk Instantly'}
          </h2>
          <p className="text-xs leading-relaxed text-[var(--ps-text-muted)]">
            {isOwnerTrack
              ? 'Your identity is already verified. Activate your Listing Owner workspace immediately—individual listings and notices still go through standard local review.'
              : 'Your identity is already verified. Activate your Bulletin Advertiser Desk immediately—individual notices and promotions still go through standard local review.'}
          </p>
        </div>
      </div>

      {/* 1-line Verified Identity Summary */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs">
        <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
        <span className="font-semibold text-[var(--ps-text)]">
          {summaryParts.join(' · ')}
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <p className="text-[11px] text-[var(--ps-text-muted)]">
          {pendingPlanSlug
            ? 'After activation, we will take you right back to complete your selected plan.'
            : 'Zero waiting period · Default Free Tier activated automatically if needed.'}
        </p>
        <button
          type="button"
          disabled={isActivating}
          onClick={() => void handleActivate()}
          data-testid={`fast-track-activate-${apiTrack}-btn`}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-extrabold text-[var(--ps-accent-fg)] shadow-sm hover:opacity-95 transition-opacity disabled:opacity-60 cursor-pointer"
        >
          {isActivating ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Activating Workspace…</span>
            </>
          ) : (
            <>
              <span>{ctaLabel}</span>
              <ArrowRight className="h-4 w-4" />
            </>
          )}
        </button>
      </div>
    </section>
  );
}

export default VerifiedPartnerFastTrackCard;
