'use client';

import React, { useEffect, useState } from 'react';
import { Coins } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import FoundingPartnerBadge from '@/components/shared/FoundingPartnerBadge';

interface LedgerEntry {
  id: string;
  entry_type: 'grant' | 'redeem' | 'release' | 'expire' | 'adjust';
  amount_inr: number;
  source_type: string;
  note: string | null;
  expires_at: string | null;
  created_at: string;
}

interface CreditsPayload {
  balance_inr: number;
  max_redemption_pct: number;
  credit_expiry_days: number;
  founding_partner: { number: number | null; cohort: string | null } | null;
  ledger: LedgerEntry[];
}

const SIGN: Record<LedgerEntry['entry_type'], string> = {
  grant: '+',
  release: '+',
  adjust: '±',
  redeem: '−',
  expire: '−',
};

/**
 * v40-F1: DD oodle Credits balance + Founding Partner status on /profile (#credits).
 * Credits are closed-loop: usable on DD oodle plans, passes and boosts only.
 */
export default function ProfileCreditsCard() {
  const [data, setData] = useState<CreditsPayload | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session?.access_token) return;
        const res = await fetch('/api/credits', {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: 'no-store',
        });
        if (res.ok && !cancelled) setData((await res.json()) as CreditsPayload);
      } catch {
        /* optional card */
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!loaded) {
    return <div className="dd-shimmer h-24 rounded-2xl" aria-hidden="true" />;
  }
  if (!data) return null;

  return (
    <section
      id="credits"
      data-testid="profile-credits-card"
      className="scroll-mt-24 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
            <Coins className="h-3.5 w-3.5 text-[var(--ps-accent)]" aria-hidden="true" />
            DD oodle Credits
          </p>
          <p className="text-2xl font-extrabold tabular-nums text-[var(--ps-text)]" data-testid="profile-credits-balance">
            ₹{Math.round(data.balance_inr).toLocaleString('en-IN')}
          </p>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Use up to {data.max_redemption_pct}% of any DD oodle plan, pass or boost. Credits expire{' '}
            {data.credit_expiry_days} days after they are earned and cannot be used for merchant orders.
          </p>
        </div>
        {data.founding_partner && (
          <FoundingPartnerBadge number={data.founding_partner.number} cohort={data.founding_partner.cohort} />
        )}
      </div>

      {data.ledger.length > 0 && (
        <ul className="divide-y divide-[var(--ps-border)] border-t border-[var(--ps-border)]">
          {data.ledger.slice(0, 5).map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 py-2 text-xs">
              <span className="min-w-0 truncate text-[var(--ps-text)]">
                {e.note || e.source_type.replace(/_/g, ' ')}
                <span className="block text-[10px] text-[var(--ps-text-muted)]">
                  {new Date(e.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                </span>
              </span>
              <span
                className={`shrink-0 font-bold tabular-nums ${
                  e.entry_type === 'redeem' || e.entry_type === 'expire'
                    ? 'text-[var(--ps-text-muted)]'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {SIGN[e.entry_type]}₹{Math.round(Number(e.amount_inr)).toLocaleString('en-IN')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
