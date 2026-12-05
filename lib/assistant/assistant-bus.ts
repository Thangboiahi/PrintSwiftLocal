'use client';

export type AssistantChannel = 'guides' | 'enquiries' | 'visits' | 'support';

export interface AssistantItemContext {
  listingId: string;
  listingTitle: string;
  locality?: string | null;
  whatsappPhone?: string | null;
  contactPhone?: string | null;
  itemName?: string | null;
  itemType?: 'listing' | 'product' | 'dish' | 'property' | 'service';
  priceLabel?: string | null;
  url?: string | null;
}

export interface OpenAssistantDetail {
  channel?: AssistantChannel;
  enquiryId?: string | null;
  visitId?: string | null;
  supportMode?: 'support' | 'suggestion';
  itemContext?: AssistantItemContext | null;
}

export const ASSISTANT_OPEN_EVENT = 'dd:assistant:open';

export function openAssistantChannel(detail: OpenAssistantDetail = {}): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent<OpenAssistantDetail>(ASSISTANT_OPEN_EVENT, {
        detail,
      })
    );
  } catch {
    // Ignore dispatch errors in restricted contexts
  }
}

export function onAssistantOpen(
  handler: (detail: OpenAssistantDetail) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (evt: Event) => {
    const custom = evt as CustomEvent<OpenAssistantDetail>;
    handler(custom.detail || {});
  };
  window.addEventListener(ASSISTANT_OPEN_EVENT, listener);
  return () => {
    window.removeEventListener(ASSISTANT_OPEN_EVENT, listener);
  };
}

/**
 * Formats an actionable badge count: returns null when <= 0 so badges never render "0",
 * and caps at "99+" for counts >= 100.
 */
export function formatAssistantBadgeCount(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const n = Math.floor(count);
  return n > 99 ? '99+' : String(n);
}
