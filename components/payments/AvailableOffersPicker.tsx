'use client';

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Lock,
  Sparkles,
  Tag,
} from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import type { AvailableOfferItem } from '@/app/api/payments/available-offers/route';

export interface AvailableOffersPickerProps {
  intentId?: string | null;
  hubId?: string | null;
  purpose?: string | null;
  amountInr: number;
  listingId?: string | null;
  appliedCode?: string | null;
  disabled?: boolean;
  isApplying?: boolean;
  onApplyCode: (code: string) => void | Promise<void>;
  className?: string;
}

export function AvailableOffersPicker({
  intentId,
  hubId,
  purpose,
  amountInr,
  listingId,
  appliedCode,
  disabled = false,
  isApplying = false,
  onApplyCode,
  className = '',
}: AvailableOffersPickerProps) {
  const [offers, setOffers] = useState<AvailableOfferItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [applyingCode, setApplyingCode] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadOffers = async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (intentId) params.set('intent_id', intentId);
        if (hubId) params.set('hub_id', hubId);
        if (purpose) params.set('purpose', purpose);
        if (listingId) params.set('listing_id', listingId);
        if (Number.isFinite(amountInr) && amountInr > 0) {
          params.set('amount_inr', String(Math.round(amountInr * 100) / 100));
        }

        const {
          data: { session },
        } = await supabase.auth.getSession();
        const headers: Record<string, string> = {};
        if (session?.access_token) {
          headers.Authorization = `Bearer ${session.access_token}`;
        }

        const res = await fetch(
          `/api/payments/available-offers?${params.toString()}`,
          { headers }
        );
        const json = (await res.json().catch(() => ({}))) as {
          offers?: AvailableOfferItem[];
        };
        if (!active) return;
        const rows = Array.isArray(json.offers) ? json.offers : [];
        setOffers(rows);
        // Auto-expand when eligible offers exist and no promo is applied yet
        if (rows.some((o) => o.eligible) && !appliedCode) {
          setExpanded(true);
        }
      } catch {
        if (active) setOffers([]);
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadOffers();
    return () => {
      active = false;
    };
  }, [intentId, hubId, purpose, listingId, amountInr, appliedCode]);

  if (loading) {
    return (
      <div
        className={`flex items-center gap-2 text-[11px] text-[var(--ps-text-muted)] px-1 py-1 ${className}`}
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        <span>Checking available offers...</span>
      </div>
    );
  }

  if (offers.length === 0) {
    return null;
  }

  const eligibleCount = offers.filter((o) => o.eligible).length;
  const normalizedApplied = String(appliedCode ?? '').trim().toUpperCase();

  const handleTapApply = async (code: string) => {
    if (disabled || isApplying) return;
    setApplyingCode(code);
    try {
      await onApplyCode(code);
    } finally {
      setApplyingCode(null);
    }
  };

  return (
    <div
      data-testid="available-offers-picker"
      className={`rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden ${className}`}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[var(--ps-surface-alt)]/60 transition-colors"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
          <span className="text-xs font-bold text-[var(--ps-text)] truncate">
            Available Offers ({offers.length})
          </span>
          {eligibleCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/25 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 shrink-0">
              {eligibleCount} ready
            </span>
          )}
        </span>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-[var(--ps-text-muted)] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[var(--ps-text-muted)] shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-[var(--ps-border)] divide-y divide-[var(--ps-border)]/70 max-h-52 overflow-y-auto overscroll-contain">
          {offers.map((offer) => {
            const isApplied = normalizedApplied === offer.code;
            const isThisApplying = applyingCode === offer.code && isApplying;

            return (
              <div
                key={offer.id}
                data-testid={`offer-row-${offer.code}`}
                className={`px-3 py-2.5 flex items-center justify-between gap-2.5 ${
                  offer.eligible
                    ? 'bg-[var(--ps-surface)]'
                    : 'bg-[var(--ps-bg)]/70 opacity-85'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-dashed border-[var(--ps-accent)]/50 bg-[var(--ps-accent)]/10 font-mono text-[11px] font-extrabold text-[var(--ps-accent)]">
                      <Tag className="w-3 h-3 shrink-0" />
                      {offer.code}
                    </span>
                    <span className="text-[11px] font-bold text-[var(--ps-text)]">
                      {offer.savings_label}
                    </span>
                  </div>
                  {offer.description && (
                    <p className="text-[11px] text-[var(--ps-text-muted)] line-clamp-1">
                      {offer.description}
                    </p>
                  )}
                  <p
                    className={`text-[11px] font-semibold flex items-center gap-1 ${
                      offer.eligible
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {!offer.eligible && <Lock className="w-3 h-3 shrink-0" />}
                    <span>{offer.hint}</span>
                  </p>
                </div>

                {offer.eligible ? (
                  isApplied ? (
                    <span className="min-h-[44px] px-3 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold inline-flex items-center gap-1 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Applied
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleTapApply(offer.code)}
                      disabled={disabled || isApplying}
                      data-testid={`offer-apply-${offer.code}`}
                      className="min-h-[44px] px-3.5 rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity disabled:opacity-50 shrink-0"
                    >
                      {isThisApplying ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <span>Apply</span>
                      )}
                    </button>
                  )
                ) : (
                  <span className="min-h-[44px] px-2.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[11px] font-semibold text-[var(--ps-text-muted)] inline-flex items-center gap-1 shrink-0">
                    <Lock className="w-3 h-3" />
                    Locked
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default AvailableOffersPicker;
