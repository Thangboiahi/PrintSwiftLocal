import {
  sanitizeRichTextHtml,
  stripRichTextToPlain,
} from '@/lib/utils/sanitize-rich-text';

export const NON_ESCROW_DISCLAIMER =
  'DD oodle is not responsible for payments or refunds on transactions handled outside DD oodle Escrow.';

export const POLICY_ACCEPTANCE_LABEL =
  'I have read and accept the payment, cancellation & refund terms';

export const DEFAULT_PAYMENT_REFUND_POLICY_HTML =
  '<p>Orders and bookings are confirmed once accepted by the business. Contact the seller directly regarding cancellations, changes, or refunds prior to dispatch or service start.</p>';

export interface ResolvedRefundPolicy {
  html: string;
  source: 'item' | 'listing' | 'default';
  hasCustomContent: boolean;
}

export function hasNonEmptyPolicy(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return stripRichTextToPlain(raw).trim().length > 0;
}

/**
 * Resolves the effective payment, cancellation & refund policy for a single
 * purchasable item (product, dish, print offering, or bookable resource).
 * Inherits parent listing policy unless `useCustomItemPolicy` is explicitly enabled
 * and item policy text is provided.
 */
export function resolveEffectiveRefundPolicy(params: {
  itemPolicy?: string | null;
  useCustomItemPolicy?: boolean | null;
  listingPolicy?: string | null;
  fallbackHtml?: string;
}): ResolvedRefundPolicy {
  if (params.useCustomItemPolicy && hasNonEmptyPolicy(params.itemPolicy)) {
    return {
      html: sanitizeRichTextHtml(params.itemPolicy),
      source: 'item',
      hasCustomContent: true,
    };
  }
  if (hasNonEmptyPolicy(params.listingPolicy)) {
    return {
      html: sanitizeRichTextHtml(params.listingPolicy),
      source: 'listing',
      hasCustomContent: true,
    };
  }
  return {
    html: sanitizeRichTextHtml(
      params.fallbackHtml || DEFAULT_PAYMENT_REFUND_POLICY_HTML
    ),
    source: 'default',
    hasCustomContent: false,
  };
}

export interface CartPolicyItemInput {
  name: string;
  payment_refund_policy?: string | null;
  use_custom_refund_policy?: boolean | null;
}

export interface ResolvedCartRefundPolicies {
  listingPolicyHtml: string;
  listingPolicySource: 'listing' | 'default';
  hasInheritingItems: boolean;
  customItemPolicies: Array<{ name: string; html: string }>;
}

/**
 * Resolves applicable policies for a multi-item cart (e.g. Shop or Restaurant checkout).
 * Items without a custom override inherit the parent listing policy; items with a custom
 * override are surfaced explicitly alongside their item name.
 */
export function resolveCartRefundPolicies(params: {
  listingPolicy?: string | null;
  items?: CartPolicyItemInput[];
  fallbackHtml?: string;
}): ResolvedCartRefundPolicies {
  const hasListing = hasNonEmptyPolicy(params.listingPolicy);
  const listingPolicyHtml = sanitizeRichTextHtml(
    hasListing
      ? params.listingPolicy
      : params.fallbackHtml || DEFAULT_PAYMENT_REFUND_POLICY_HTML
  );

  const customItemPolicies: Array<{ name: string; html: string }> = [];
  let hasInheritingItems = false;

  const items = params.items ?? [];
  if (items.length === 0) {
    hasInheritingItems = true;
  } else {
    for (const item of items) {
      if (item.use_custom_refund_policy && hasNonEmptyPolicy(item.payment_refund_policy)) {
        customItemPolicies.push({
          name: item.name,
          html: sanitizeRichTextHtml(item.payment_refund_policy),
        });
      } else {
        hasInheritingItems = true;
      }
    }
  }

  return {
    listingPolicyHtml,
    listingPolicySource: hasListing ? 'listing' : 'default',
    hasInheritingItems,
    customItemPolicies,
  };
}
