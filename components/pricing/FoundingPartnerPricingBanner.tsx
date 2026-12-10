'use client';

import React, { useEffect, useState } from 'react';
import { Award, Check, Gift } from 'lucide-react';
import type { FoundingProgramPublicState } from '@/lib/founding-partner';

interface FoundingPartnerPricingBannerProps {
  /** Current /pricing cycle toggle value. */
  billingCycle: 'monthly' | 'quarterly' | 'yearly' | string;
  optIn: boolean;
  onOptInChange: (next: boolean) => void;
}

/**
 * v40-F1: /pricing banner for the Founding Partner cohort and prepaid bonus days.
 * The opt-in only flags the payment intent; eligibility (slot cap, cycle) and the
 * bonus are decided in SQL when the payment is verified.
 */
export default function FoundingPartnerPricingBanner({
  billingCycle,
  optIn,
  onOptInChange,
}: FoundingPartnerPricingBannerProps) {
  const [state, setState] = useState<FoundingProgramPublicState | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/config/public?fresh=1', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { foundingProgram?: FoundingProgramPublicState | null } | null) => {
        if (!cancelled && json?.foundingProgram) setState(json.foundingProgram);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!state) return null;

  const { program, trialEntry, slotsRemaining } = state;
  const cycleKey = billingCycle === 'yearly' ? 'annual' : billingCycle;
  const cycleEligible = program.eligible_billing_cycles.includes(cycleKey as 'quarterly' | 'annual');
  const programOpen = program.enabled && slotsRemaining > 0;
  const qBonus = program.bonus_days.quarterly ?? 0;
  const aBonus = program.bonus_days.annual ?? 0;
  const standardBonus = trialEntry.mode === 'prepaid_bonus_days' ? trialEntry.standard_bonus_days : 0;

  return (
    <section
      data-testid="founding-partner-pricing-banner"
      className="rounded-2xl border border-amber-500/35 bg-amber-500/[0.06] p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <p className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-amber-700 dark:text-amber-300">
            <Award className="h-4 w-4" aria-hidden="true" />
            Founding Partner · {program.cohort_name}
          </p>
          <p className="text-sm font-semibold text-[var(--ps-text)]">
            {programOpen ? (
              <>
                <span data-testid="founding-slots-remaining" className="tabular-nums">
                  {slotsRemaining}
                </span>{' '}
                of {program.max_slots} founding slots left — pay quarterly for +{qBonus} days or annually for +{aBonus}{' '}
                days, plus ₹{program.welcome_credits_inr} DD oodle Credits and a permanent Founding Partner badge.
              </>
            ) : (
              <>The founding cohort is full. Thank you to our {program.max_slots} Founding Partners!</>
            )}
          </p>
          {standardBonus > 0 && (
            <p className="inline-flex items-center gap-1.5 text-xs text-[var(--ps-text-muted)]">
              <Gift className="h-3.5 w-3.5 text-[var(--ps-accent)]" aria-hidden="true" />
              No free trial needed: your first paid plan gets +{standardBonus} bonus days on top
              {trialEntry.exclude_real_estate ? ' (Real Estate agent plans excluded)' : ''}.
            </p>
          )}
        </div>

        {programOpen && (
          <button
            type="button"
            role="checkbox"
            aria-checked={optIn && cycleEligible}
            disabled={!cycleEligible}
            onClick={() => onOptInChange(!optIn)}
            data-testid="founding-partner-optin"
            className={`shrink-0 min-h-[44px] rounded-xl border px-3 text-xs font-bold inline-flex items-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
              optIn && cycleEligible
                ? 'border-amber-500 bg-amber-500 text-white'
                : 'border-amber-500/50 bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-amber-500'
            }`}
          >
            <span
              className={`inline-flex h-4 w-4 items-center justify-center rounded border ${
                optIn && cycleEligible ? 'border-white bg-white/20' : 'border-[var(--ps-border)]'
              }`}
            >
              {optIn && cycleEligible && <Check className="h-3 w-3" aria-hidden="true" />}
            </span>
            {cycleEligible ? 'Join the founding cohort' : 'Pick Quarterly or Annual to join'}
          </button>
        )}
      </div>
    </section>
  );
}
