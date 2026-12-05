'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  FileText,
  ShieldCheck,
} from 'lucide-react';
import { RichTextDisplay } from '@/components/ui/RichTextEditor';
import {
  NON_ESCROW_DISCLAIMER,
  POLICY_ACCEPTANCE_LABEL,
  resolveCartRefundPolicies,
  type CartPolicyItemInput,
} from '@/lib/commerce/refund-policy';

export interface CheckoutPolicyAcceptanceProps {
  listingTitle?: string | null;
  listingPolicy?: string | null;
  items?: CartPolicyItemInput[];
  /** True whenever the payment rail is outside DD oodle Escrow (Direct UPI, Cash at Counter, Pay at Venue, etc.). */
  isNonEscrow: boolean;
  /** Controlled acceptance state (mandatory before confirming when `isNonEscrow` is true). */
  accepted: boolean;
  onAcceptedChange: (accepted: boolean) => void;
  /** Optional custom heading override. */
  heading?: string;
  className?: string;
}

export function CheckoutPolicyAcceptance({
  listingTitle,
  listingPolicy,
  items,
  isNonEscrow,
  accepted,
  onAcceptedChange,
  heading = 'Payment, Cancellation & Refund Policy',
  className = '',
}: CheckoutPolicyAcceptanceProps) {
  const [policyExpanded, setPolicyExpanded] = useState(true);

  const resolved = useMemo(
    () =>
      resolveCartRefundPolicies({
        listingPolicy,
        items,
      }),
    [listingPolicy, items]
  );

  return (
    <div
      data-testid="checkout-policy-acceptance"
      className={`rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden ${className}`}
    >
      {/* Policy header + collapsible body */}
      <button
        type="button"
        onClick={() => setPolicyExpanded((prev) => !prev)}
        aria-expanded={policyExpanded}
        className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left bg-[var(--ps-surface-alt)]/50 hover:bg-[var(--ps-surface-alt)] transition-colors"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-[var(--ps-accent)] shrink-0" />
          <span className="text-xs font-bold text-[var(--ps-text)] truncate">
            {heading}
          </span>
        </span>
        {policyExpanded ? (
          <ChevronUp className="w-4 h-4 text-[var(--ps-text-muted)] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[var(--ps-text-muted)] shrink-0" />
        )}
      </button>

      {policyExpanded && (
        <div className="px-3.5 py-3 space-y-2.5 border-t border-[var(--ps-border)] max-h-44 overflow-y-auto overscroll-contain bg-[var(--ps-bg)]/40">
          {resolved.hasInheritingItems && (
            <div className="space-y-1">
              {resolved.customItemPolicies.length > 0 && (
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  {listingTitle
                    ? `${listingTitle} Store Policy`
                    : 'Business Policy'}
                </div>
              )}
              <RichTextDisplay html={resolved.listingPolicyHtml} />
            </div>
          )}

          {resolved.customItemPolicies.map((itemPolicy, idx) => (
            <div
              key={`${itemPolicy.name}-${idx}`}
              className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 space-y-1"
            >
              <div className="text-[11px] font-bold text-[var(--ps-text)]">
                Item-Specific Policy: {itemPolicy.name}
              </div>
              <RichTextDisplay html={itemPolicy.html} />
            </div>
          ))}
        </div>
      )}

      {/* Non-Escrow High-Contrast Disclaimer + Mandatory Acceptance Checkbox */}
      {isNonEscrow ? (
        <div className="border-t border-amber-500/40 bg-amber-500/12 dark:bg-amber-500/15 px-3.5 py-3 space-y-2.5">
          <div
            role="alert"
            data-testid="non-escrow-disclaimer-banner"
            className="flex items-start gap-2.5 text-amber-950 dark:text-amber-100"
          >
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <p className="text-xs font-bold leading-snug">
              {NON_ESCROW_DISCLAIMER}
            </p>
          </div>

          <label className="min-h-[44px] flex items-center gap-2.5 rounded-lg border border-amber-500/40 bg-[var(--ps-surface)] px-3 py-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => onAcceptedChange(e.target.checked)}
              data-testid="non-escrow-policy-checkbox"
              className="h-5 w-5 rounded border-[var(--ps-border)] accent-[var(--ps-accent)] shrink-0 cursor-pointer"
            />
            <span className="text-xs font-semibold text-[var(--ps-text)] leading-snug">
              {POLICY_ACCEPTANCE_LABEL}
            </span>
          </label>
        </div>
      ) : (
        <div className="border-t border-[var(--ps-border)] bg-emerald-500/8 px-3.5 py-2 flex items-center gap-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span>Protected by DD oodle Escrow until order handover is verified.</span>
        </div>
      )}
    </div>
  );
}

export default CheckoutPolicyAcceptance;
