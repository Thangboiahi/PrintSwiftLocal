'use client';

import React, { useEffect, useState } from 'react';
import { Coins, CheckCircle2, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { isFirstPartyCreditPurpose, maxRedeemableCredits } from '@/lib/founding-partner';
import type { PaymentIntentRecord } from '@/lib/payments/types';

interface CreditsApplyStripProps {
  intent: Pick<PaymentIntentRecord, 'id' | 'purpose' | 'amount_inr' | 'status' | 'credit_applied_inr'>;
  disabled?: boolean;
  onApplied: (intent: PaymentIntentRecord) => void;
  className?: string;
}

function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

/**
 * v40-F1: "Use DD oodle Credits" toggle for first-party checkouts (plans, passes,
 * boosts, pay-per). Hidden for merchant/driver payments and when the balance is 0.
 * Credits are applied server-side (`/api/payments/apply-credits`); this strip never
 * computes the payable amount itself.
 */
export default function CreditsApplyStrip({ intent, disabled, onApplied, className = '' }: CreditsApplyStripProps) {
  const eligible = isFirstPartyCreditPurpose(intent.purpose) && intent.status === 'awaiting_payment';
  const applied = Number(intent.credit_applied_inr || 0);
  const [balance, setBalance] = useState<number | null>(null);
  const [maxPct, setMaxPct] = useState(50);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!eligible) return;
    let cancelled = false;
    (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      try {
        const res = await fetch('/api/credits', {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: 'no-store',
        });
        const json = (await res.json().catch(() => ({}))) as { balance_inr?: number; max_redemption_pct?: number };
        if (!cancelled && res.ok) {
          setBalance(Number(json.balance_inr || 0));
          setMaxPct(Number(json.max_redemption_pct ?? 50));
        }
      } catch {
        /* credits are optional — never block checkout */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [eligible, intent.id, applied]);

  if (!eligible) return null;

  if (applied > 0) {
    return (
      <p
        data-testid="credits-applied-note"
        className={`text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 ${className}`}
      >
        <CheckCircle2 className="w-3 h-3 shrink-0" />
        <span>{inr(applied)} DD oodle Credits applied</span>
      </p>
    );
  }

  const usable = balance === null ? 0 : maxRedeemableCredits(Number(intent.amount_inr || 0), balance, maxPct);
  if (usable <= 0) return null;

  const handleApply = async () => {
    setBusy(true);
    setError(null);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const res = await fetch('/api/payments/apply-credits', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ intent_id: intent.id }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; payment_intent?: PaymentIntentRecord };
      if (!res.ok || !json.payment_intent) {
        throw new Error(json.error || 'Credits could not be applied.');
      }
      onApplied(json.payment_intent);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Credits could not be applied.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`space-y-1 ${className}`}>
      <button
        type="button"
        onClick={() => void handleApply()}
        disabled={disabled || busy}
        data-testid="credits-apply-btn"
        className="w-full min-h-[44px] px-3 rounded-lg border border-dashed border-[var(--ps-accent)]/60 bg-[var(--ps-accent)]/5 hover:bg-[var(--ps-accent)]/10 text-xs font-bold text-[var(--ps-text)] inline-flex items-center justify-between gap-2 transition-colors disabled:opacity-50"
      >
        <span className="inline-flex items-center gap-1.5">
          <Coins className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
          Use {inr(usable)} DD oodle Credits
        </span>
        <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : `Balance ${inr(balance || 0)} · max ${maxPct}%`}
        </span>
      </button>
      {error && <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  );
}
