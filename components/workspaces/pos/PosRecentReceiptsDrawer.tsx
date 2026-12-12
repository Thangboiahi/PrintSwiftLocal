'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Store,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  ScrollableTabRail,
  type ScrollableTabItem,
} from '@/components/workspaces/superadmin/ScrollableTabRail';
import { toast } from '@/components/ui/ToastProvider';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import {
  buildPosReceiptFromOrderRow,
  formatPosInr,
  formatPosPaymentMethodLabel,
  formatPosVerticalLabel,
  type PosCompletedSalePayload,
  type PosPaymentMethod,
} from '@/lib/pos/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export interface PosRecentReceiptsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  listingId: string;
  listingTitle: string;
  listingLocality?: string;
  listingPhone?: string | null;
  cashierName?: string | null;
  onSelectReceipt: (sale: PosCompletedSalePayload) => void;
  /** Receipt Lookup QR: once loaded, open exactly this receipt and close the drawer. */
  autoOpenReceiptCode?: string | null;
}

type PaymentFilter = 'all' | PosPaymentMethod;

const PAYMENT_FILTER_TABS: ReadonlyArray<ScrollableTabItem<PaymentFilter>> = [
  { id: 'all', label: 'All' },
  { id: 'cash', label: 'Cash' },
  { id: 'upi', label: 'UPI QR' },
  { id: 'card', label: 'Card' },
  { id: 'split', label: 'Split' },
];

export function PosRecentReceiptsDrawer({
  isOpen,
  onClose,
  listingId,
  listingTitle,
  listingLocality,
  listingPhone,
  cashierName,
  onSelectReceipt,
  autoOpenReceiptCode = null,
}: PosRecentReceiptsDrawerProps) {
  const isHydrated = useHydrated();
  const [receipts, setReceipts] = useState<PosCompletedSalePayload[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('all');

  useModalLock(isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const loadRecentReceipts = useCallback(async () => {
    if (!listingId || !isSupabaseConfigured()) return;
    setIsLoading(true);
    try {
      const meta = {
        listingTitle,
        listingLocality,
        listingPhone,
        cashierName,
      };

      const [shopRes, restRes, printRes] = await Promise.all([
        supabase
          .from('shop_orders')
          .select('*')
          .eq('listing_id', listingId)
          .eq('order_source', 'pos_counter')
          .order('created_at', { ascending: false })
          .limit(35),
        supabase
          .from('restaurant_orders')
          .select('*')
          .eq('listing_id', listingId)
          .eq('order_source', 'pos_counter')
          .order('created_at', { ascending: false })
          .limit(35),
        supabase
          .from('print_orders')
          .select('*')
          .eq('listing_id', listingId)
          .eq('order_source', 'pos_counter')
          .order('created_at', { ascending: false })
          .limit(35),
      ]);

      const merged: PosCompletedSalePayload[] = [];
      if (!shopRes.error && Array.isArray(shopRes.data)) {
        for (const row of shopRes.data as Array<Record<string, unknown>>) {
          merged.push(buildPosReceiptFromOrderRow('shop', row, meta));
        }
      }
      if (!restRes.error && Array.isArray(restRes.data)) {
        for (const row of restRes.data as Array<Record<string, unknown>>) {
          merged.push(buildPosReceiptFromOrderRow('restaurant', row, meta));
        }
      }
      if (!printRes.error && Array.isArray(printRes.data)) {
        for (const row of printRes.data as Array<Record<string, unknown>>) {
          merged.push(buildPosReceiptFromOrderRow('print', row, meta));
        }
      }

      merged.sort(
        (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
      );
      setReceipts(merged);
    } catch {
      toast.error('Failed to load recent POS receipts.');
    } finally {
      setIsLoading(false);
    }
  }, [listingId, listingTitle, listingLocality, listingPhone, cashierName]);

  useEffect(() => {
    if (isOpen && listingId) {
      void loadRecentReceipts();
    }
  }, [isOpen, listingId, loadRecentReceipts]);

  const autoOpenedRef = React.useRef<string | null>(null);
  useEffect(() => {
    const code = autoOpenReceiptCode?.trim().toUpperCase();
    if (!isOpen || !code || isLoading || autoOpenedRef.current === code) return;
    const hit = receipts.find((r) => r.receipt_code.toUpperCase() === code);
    if (hit) {
      autoOpenedRef.current = code;
      onSelectReceipt(hit);
      onClose();
    } else if (receipts.length > 0) {
      setSearchQuery(code);
    }
  }, [autoOpenReceiptCode, isOpen, isLoading, receipts, onSelectReceipt, onClose]);

  const filteredReceipts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return receipts.filter((rec) => {
      if (paymentFilter !== 'all' && rec.payment_method !== paymentFilter) {
        return false;
      }
      if (!q) return true;
      const itemsText = rec.items.map((i) => i.title).join(' ').toLowerCase();
      return (
        rec.receipt_code.toLowerCase().includes(q) ||
        (rec.customer_name && rec.customer_name.toLowerCase().includes(q)) ||
        (rec.customer_phone && rec.customer_phone.toLowerCase().includes(q)) ||
        (rec.table_or_token_label &&
          rec.table_or_token_label.toLowerCase().includes(q)) ||
        itemsText.includes(q)
      );
    });
  }, [receipts, searchQuery, paymentFilter]);

  const totalFilteredInr = useMemo(
    () =>
      Math.round(
        filteredReceipts.reduce((sum, r) => sum + Number(r.total_inr || 0), 0) *
          100
      ) / 100,
    [filteredReceipts]
  );

  if (!isHydrated || !isOpen) return null;

  return createPortal(
    <AnimatePresence>
      <div
        data-scroll-lock="true"
        role="dialog"
        aria-modal="true"
        aria-label="Recent POS Counter Receipts"
        className="fixed inset-0 z-[93] flex justify-end bg-slate-950/65 backdrop-blur-xs"
        onClick={onClose}
      >
        <motion.div
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={{ type: 'spring', stiffness: 360, damping: 36 }}
          onClick={(e) => e.stopPropagation()}
          className="flex flex-col h-full w-full max-w-md border-l border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overflow-hidden"
        >
          {/* Drawer Header */}
          <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3.5">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
                <Receipt className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                  Recent POS Receipts
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                  {listingTitle} · {filteredReceipts.length} shown (
                  {formatPosInr(totalFilteredInr)})
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={isLoading}
                onClick={() => void loadRecentReceipts()}
                aria-label="Refresh receipts"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close recent receipts drawer"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Search & Payment Filter Controls */}
          <div className="border-b border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 py-3 space-y-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--ps-text-muted)]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search receipt #, customer, phone, item…"
                data-testid="pos-receipts-search-input"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-9 pr-9 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear receipt search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <ScrollableTabRail<PaymentFilter>
              ariaLabel="Filter receipts by payment method"
              variant="subtle"
              activeId={paymentFilter}
              onSelect={setPaymentFilter}
              items={PAYMENT_FILTER_TABS}
            />
          </div>

          {/* Receipts List */}
          <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-2.5">
            {isLoading ? (
              <div className="space-y-2.5">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="dd-shimmer h-24 rounded-2xl border border-[var(--ps-border)]"
                  />
                ))}
              </div>
            ) : filteredReceipts.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center space-y-2">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]">
                  <Receipt className="h-5 w-5" />
                </div>
                <p className="text-sm font-bold text-[var(--ps-text)]">
                  No counter receipts found
                </p>
                <p className="text-xs text-[var(--ps-text-muted)] max-w-[240px]">
                  {receipts.length === 0
                    ? 'Completed walk-in sales from the POS terminal will appear here for instant 80mm reprinting or WhatsApp sharing.'
                    : 'Try clearing your search or switching the payment filter.'}
                </p>
              </div>
            ) : (
              filteredReceipts.map((rec) => {
                const VerticalIcon =
                  rec.vertical_mode === 'restaurant'
                    ? UtensilsCrossed
                    : rec.vertical_mode === 'print'
                      ? Printer
                      : Store;
                const badgeTone =
                  rec.payment_method === 'upi'
                    ? 'border-indigo-500/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                    : rec.payment_method === 'card'
                      ? 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                      : rec.payment_method === 'split'
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';

                return (
                  <div
                    key={`${rec.vertical_mode}-${rec.order_id || rec.receipt_code}`}
                    className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-extrabold text-[var(--ps-text)]">
                            {rec.receipt_code}
                          </span>
                          <span
                            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${badgeTone}`}
                          >
                            {formatPosPaymentMethodLabel(rec.payment_method)}
                          </span>
                        </div>
                        <p className="flex items-center gap-1 text-[10px] text-[var(--ps-text-muted)]">
                          <VerticalIcon className="h-3 w-3 shrink-0" />
                          <span>{formatPosVerticalLabel(rec.vertical_mode)}</span>
                          <span>·</span>
                          <span className="tabular-nums">
                            {new Date(rec.created_at).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </p>
                      </div>

                      <span className="font-mono text-sm font-black text-[var(--ps-text)] tabular-nums shrink-0">
                        {formatPosInr(rec.total_inr)}
                      </span>
                    </div>

                    <p className="text-[11px] text-[var(--ps-text-muted)] line-clamp-2">
                      {rec.items
                        .map((i) => `${i.qty}× ${i.title}`)
                        .join(', ')}
                    </p>

                    {(rec.customer_name || rec.table_or_token_label) && (
                      <p className="text-[10px] font-semibold text-[var(--ps-text)]">
                        {[
                          rec.customer_name,
                          rec.customer_phone,
                          rec.table_or_token_label
                            ? `Table/Token ${rec.table_or_token_label}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}

                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => onSelectReceipt(rec)}
                        className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-extrabold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer"
                      >
                        <Receipt className="h-3.5 w-3.5" />
                        <span>View / Reprint Receipt</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body
  );
}

export default PosRecentReceiptsDrawer;
