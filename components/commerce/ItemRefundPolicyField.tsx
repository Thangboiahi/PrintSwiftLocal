'use client';

import React from 'react';
import { FileText } from 'lucide-react';
import {
  RichTextDisplay,
  RichTextEditor,
} from '@/components/ui/RichTextEditor';
import {
  DEFAULT_PAYMENT_REFUND_POLICY_HTML,
  hasNonEmptyPolicy,
} from '@/lib/commerce/refund-policy';

export interface ItemRefundPolicyFieldProps {
  useCustomPolicy: boolean;
  onUseCustomPolicyChange: (next: boolean) => void;
  customPolicyHtml: string;
  onCustomPolicyChange: (html: string) => void;
  parentListingPolicyHtml?: string | null;
  itemLabel?: string;
  disabled?: boolean;
}

/**
 * Reusable owner-form block for purchasable items (products, dishes, print profiles,
 * bookable resources). By default inherits the parent listing's `payment_refund_policy`
 * unless the owner toggles "Custom policy for this item".
 */
export function ItemRefundPolicyField({
  useCustomPolicy,
  onUseCustomPolicyChange,
  customPolicyHtml,
  onCustomPolicyChange,
  parentListingPolicyHtml,
  itemLabel = 'this item',
  disabled = false,
}: ItemRefundPolicyFieldProps) {
  const hasParentPolicy = hasNonEmptyPolicy(parentListingPolicyHtml);

  return (
    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/40 p-3 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
            <span>Payment, Cancellation &amp; Refund Policy</span>
          </div>
          <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5">
            Inherits your parent business policy by default unless customized.
          </p>
        </div>
      </div>

      <label className="min-h-[44px] flex items-center justify-between gap-3 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 cursor-pointer select-none">
        <span className="text-xs font-semibold text-[var(--ps-text)]">
          Custom policy for {itemLabel}
        </span>
        <input
          type="checkbox"
          checked={useCustomPolicy}
          disabled={disabled}
          onChange={(e) => onUseCustomPolicyChange(e.target.checked)}
          data-testid="item-custom-refund-policy-toggle"
          className="h-5 w-5 rounded border-[var(--ps-border)] accent-[var(--ps-accent)] cursor-pointer shrink-0"
        />
      </label>

      {useCustomPolicy ? (
        <RichTextEditor
          label={`Custom Terms for ${itemLabel}`}
          value={customPolicyHtml}
          onChange={onCustomPolicyChange}
          disabled={disabled}
          minRows={3}
          maxLength={2500}
          placeholder="Specify cancellation window, advance payment rules, replacement or refund conditions..."
          helperText="Displayed to customers before confirming an order or booking."
          testId="item-custom-refund-policy-editor"
        />
      ) : (
        <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)]/60 p-2.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
            {hasParentPolicy
              ? 'Inheriting Parent Listing Policy'
              : 'Inheriting Default Store Policy'}
          </div>
          <RichTextDisplay
            html={
              hasParentPolicy
                ? parentListingPolicyHtml
                : DEFAULT_PAYMENT_REFUND_POLICY_HTML
            }
          />
        </div>
      )}
    </div>
  );
}

export default ItemRefundPolicyField;
