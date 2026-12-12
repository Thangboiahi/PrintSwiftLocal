'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { UtensilsCrossed } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

interface KitchenTicketRow {
  id: string;
  order_code: string | null;
  table_or_token_label: string | null;
  fulfillment_mode: string | null;
  kitchen_status: string | null;
  items_snapshot: unknown;
  created_at: string;
}

export interface PosKitchenTicketsStripProps {
  listingId: string;
}

function formatTableChip(order: KitchenTicketRow): string {
  const label = (order.table_or_token_label || '').trim();
  if (order.fulfillment_mode === 'dine_in' && label) {
    return /^\d+$/.test(label) ? `Table ${label}` : label;
  }
  if (order.fulfillment_mode === 'pick_n_drop') return 'Pick N Drop';
  return label ? `Takeaway · ${label}` : 'Takeaway';
}

function formatStatusChip(order: KitchenTicketRow): string {
  const st = String(order.kitchen_status || '').toLowerCase();
  if (st === 'ready_for_pickup' && order.fulfillment_mode === 'dine_in') {
    return 'Served';
  }
  if (st === 'new_order') return 'New';
  if (st === 'preparing') return 'Preparing';
  if (st === 'ready_for_pickup') return 'Ready';
  return st.replace(/_/g, ' ');
}

function countItems(snapshot: unknown): number {
  if (!Array.isArray(snapshot)) return 0;
  return snapshot.reduce((sum, item) => {
    const qty = Number((item as Record<string, unknown>)?.qty ?? 1);
    return sum + (Number.isFinite(qty) && qty > 0 ? qty : 1);
  }, 0);
}

/**
 * Compact read-only live KOT strip shown inside `/workspace/pos` when in
 * restaurant mode so counter cashiers see incoming Table & Takeaway tickets.
 */
export function PosKitchenTicketsStrip({ listingId }: PosKitchenTicketsStripProps) {
  const [tickets, setTickets] = useState<KitchenTicketRow[]>([]);

  const loadTickets = useCallback(async () => {
    if (!listingId || !isSupabaseConfigured()) return;
    try {
      const { data, error } = await supabase
        .from('restaurant_orders')
        .select(
          'id, order_code, table_or_token_label, fulfillment_mode, kitchen_status, items_snapshot, created_at'
        )
        .eq('listing_id', listingId)
        .neq('order_source', 'pos_counter')
        .in('kitchen_status', ['new_order', 'preparing', 'ready_for_pickup'])
        .order('created_at', { ascending: false })
        .limit(12);

      if (error || !Array.isArray(data)) {
        return;
      }
      setTickets(data as KitchenTicketRow[]);
    } catch {
      // Fail silently if RLS or network blocks the read-only KOT strip
    }
  }, [listingId]);

  useEffect(() => {
    void loadTickets();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadTickets();
      }
    }, 20_000);
    const onFocus = () => void loadTickets();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [loadTickets]);

  if (tickets.length === 0) return null;

  return (
    <div
      data-testid="pos-kitchen-tickets"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2.5 space-y-1.5"
    >
      <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-[var(--ps-text-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <UtensilsCrossed className="h-3.5 w-3.5 text-orange-600 dark:text-orange-400" />
          <span>Live Kitchen KOTs ({tickets.length})</span>
        </span>
        <span className="text-[10px]">Read-only</span>
      </div>
      <div className="flex items-center gap-2 overflow-x-auto overscroll-contain pb-0.5">
        {tickets.map((t) => {
          const itemCount = countItems(t.items_snapshot);
          const statusText = formatStatusChip(t);
          const statusTone =
            t.kitchen_status === 'ready_for_pickup'
              ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
              : t.kitchen_status === 'preparing'
                ? 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300'
                : 'border-orange-500/35 bg-orange-500/12 text-orange-700 dark:text-orange-300';
          return (
            <div
              key={t.id}
              data-testid={`pos-kot-${t.id}`}
              className="shrink-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1.5 text-[11px] space-y-0.5"
            >
              <div className="flex items-center gap-1.5">
                <span className="font-extrabold text-[var(--ps-text)]">
                  {formatTableChip(t)}
                </span>
                <span
                  className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${statusTone}`}
                >
                  {statusText}
                </span>
              </div>
              <p className="font-mono text-[10px] text-[var(--ps-text-muted)]">
                {t.order_code || t.id.slice(0, 8).toUpperCase()} · {itemCount}{' '}
                {itemCount === 1 ? 'item' : 'items'}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
