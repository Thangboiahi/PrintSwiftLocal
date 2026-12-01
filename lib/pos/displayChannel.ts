// =============================================================================
// Sprint v36a — Customer-Facing Second Display Broadcast Channel
// Real-time synchronization between Cashier POS Terminal & Second Screen
// Uses BroadcastChannel with localStorage storage-event fallback
// =============================================================================

import { useEffect, useState } from 'react';
import type { PosCartLine, PosCompletedSalePayload } from './types';

export interface PosDisplayTotals {
  itemCount: number;
  subtotalInr: number;
  discountInr: number;
  taxInr: number;
  totalInr: number;
}

export interface PosDisplayIdleMessage {
  type: 'idle';
  listingId: string;
  listingTitle: string;
  locality?: string;
  upiId?: string | null;
  upiName?: string | null;
  timestamp: number;
}

export interface PosDisplayCartMessage {
  type: 'cart_update';
  listingId: string;
  listingTitle: string;
  locality?: string;
  items: PosCartLine[];
  billTotals: PosDisplayTotals;
  diningMode?: string | null;
  tableOrTokenLabel?: string | null;
  upiQrText?: string | null;
  upiId?: string | null;
  timestamp: number;
}

export interface PosDisplaySaleCompletedMessage {
  type: 'sale_completed';
  listingId: string;
  listingTitle: string;
  locality?: string;
  sale: PosCompletedSalePayload;
  timestamp: number;
}

export type PosDisplayMessage =
  | PosDisplayIdleMessage
  | PosDisplayCartMessage
  | PosDisplaySaleCompletedMessage;

export function getPosDisplayChannelName(listingId: string): string {
  return `dd_pos_display_${listingId || 'default'}`;
}

export function getPosDisplayStorageKey(listingId: string): string {
  return `dd_pos_display_payload_${listingId || 'default'}`;
}

/**
 * Broadcasts a POS state transition from the Cashier terminal.
 */
export function broadcastPosDisplay(message: PosDisplayMessage): void {
  if (typeof window === 'undefined' || !message.listingId) return;

  const channelName = getPosDisplayChannelName(message.listingId);
  const storageKey = getPosDisplayStorageKey(message.listingId);

  // 1. Post via native BroadcastChannel
  try {
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel(channelName);
      channel.postMessage(message);
      channel.close();
    }
  } catch {
    // BroadcastChannel unsupported or blocked
  }

  // 2. Persist to localStorage to wake other windows/tabs via storage event
  try {
    localStorage.setItem(storageKey, JSON.stringify(message));
  } catch {
    // Storage quota or private mode
  }
}

/**
 * Returns the most recent cached POS display message from localStorage.
 */
export function getPosDisplayLatestState(
  listingId: string
): PosDisplayMessage | null {
  if (typeof window === 'undefined' || !listingId) return null;
  try {
    const raw = localStorage.getItem(getPosDisplayStorageKey(listingId));
    if (!raw) return null;
    return JSON.parse(raw) as PosDisplayMessage;
  } catch {
    return null;
  }
}

/**
 * React hook for the Customer-Facing Second Screen to receive real-time POS state.
 */
export function usePosDisplayListener(
  listingId: string
): { message: PosDisplayMessage | null } {
  const [message, setMessage] = useState<PosDisplayMessage | null>(() =>
    getPosDisplayLatestState(listingId)
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !listingId) return;

    // Seed initial message if found
    const initial = getPosDisplayLatestState(listingId);
    if (initial) setMessage(initial);

    const channelName = getPosDisplayChannelName(listingId);
    const storageKey = getPosDisplayStorageKey(listingId);

    let channel: BroadcastChannel | null = null;
    try {
      if ('BroadcastChannel' in window) {
        channel = new BroadcastChannel(channelName);
        channel.onmessage = (event: MessageEvent<PosDisplayMessage>) => {
          if (event.data && event.data.listingId === listingId) {
            setMessage(event.data);
          }
        };
      }
    } catch {
      channel = null;
    }

    // Storage event fallback for cross-process/cross-window reliability
    const handleStorage = (event: StorageEvent) => {
      if (event.key === storageKey && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue) as PosDisplayMessage;
          if (parsed.listingId === listingId) {
            setMessage(parsed);
          }
        } catch {
          // Parse error
        }
      }
    };

    window.addEventListener('storage', handleStorage);

    return () => {
      if (channel) {
        channel.close();
      }
      window.removeEventListener('storage', handleStorage);
    };
  }, [listingId]);

  return { message };
}
