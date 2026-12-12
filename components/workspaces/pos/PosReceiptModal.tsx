'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  MessageCircle,
  Plus,
  Printer,
  Receipt,
  Wallet,
  X,
} from 'lucide-react';
import { toast } from '@/components/ui/ToastProvider';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import {
  getPosHardwareConfig,
  kickCashDrawer,
  printEscposReceipt,
} from '@/lib/pos/escposPrinter';
import {
  buildPosReceiptText,
  buildWhatsAppReceiptUrl,
  formatPosInr,
  formatPosPaymentMethodLabel,
  formatPosVerticalLabel,
  type PosCompletedSalePayload,
} from '@/lib/pos/types';

export interface PosReceiptModalProps {
  sale: PosCompletedSalePayload | null;
  onClose: () => void;
  /** Called when cashier clicks "New Sale" after completing a fresh checkout */
  onNewSale?: () => void;
  /** 'fresh' shows "New Sale" primary CTA; 'reprint' shows "Done" */
  mode?: 'fresh' | 'reprint';
}

export function PosReceiptModal({
  sale,
  onClose,
  onNewSale,
  mode = 'fresh',
}: PosReceiptModalProps) {
  const isHydrated = useHydrated();
  const isOpen = Boolean(sale);
  const [copiedText, setCopiedText] = useState(false);
  const [isPrintingThermal, setIsPrintingThermal] = useState(false);
  const [isKickingDrawer, setIsKickingDrawer] = useState(false);

  useModalLock(isOpen, onClose);

  const [qrCodes, setQrCodes] = useState<{ lookup: string; review: string } | null>(null);
  const qrListingId = sale?.listing_id;
  const qrReceiptCode = sale?.receipt_code;
  useEffect(() => {
    if (!qrListingId || !qrReceiptCode) {
      setQrCodes(null);
      return;
    }
    let cancelled = false;
    const origin = window.location.origin;
    const enc = encodeURIComponent;
    void (async () => {
      const QR = (await import('qrcode')).default;
      const opts = { errorCorrectionLevel: 'M' as const, margin: 1, width: 240 };
      const [lookup, review] = await Promise.all([
        QR.toDataURL(`${origin}/q/r/${enc(qrListingId)}?rc=${enc(qrReceiptCode)}`, opts),
        QR.toDataURL(`${origin}/q/l/${enc(qrListingId)}?t=review&rc=${enc(qrReceiptCode)}`, opts),
      ]);
      if (!cancelled) setQrCodes({ lookup, review });
    })().catch(() => {
      if (!cancelled) setQrCodes(null);
    });
    return () => {
      cancelled = true;
    };
  }, [qrListingId, qrReceiptCode]);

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

  // Clean up print flag if modal unmounts unexpectedly
  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined') {
        delete document.body.dataset.posReceiptPrinting;
      }
    };
  }, []);

  const formattedTimestamp = useMemo(() => {
    if (!sale?.created_at) return '';
    const d = new Date(sale.created_at);
    if (Number.isNaN(d.getTime())) return sale.created_at;
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [sale]);

  const whatsAppUrl = useMemo(
    () => (sale ? buildWhatsAppReceiptUrl(sale) : '#'),
    [sale]
  );

  const handlePrint80mm = useCallback(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    document.body.dataset.posReceiptPrinting = 'true';

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      delete document.body.dataset.posReceiptPrinting;
      window.removeEventListener('afterprint', cleanup);
    };

    window.addEventListener('afterprint', cleanup);
    // Allow layout pass before invoking print preview
    window.requestAnimationFrame(() => {
      window.print();
      // Fallback cleanup for browsers that don't fire afterprint reliably
      window.setTimeout(cleanup, 1200);
    });
  }, []);

  const handlePrintThermal = useCallback(async () => {
    if (!sale) return;
    setIsPrintingThermal(true);
    try {
      const res = await printEscposReceipt(sale);
      if (res.success) {
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not print thermal receipt.'
      );
    } finally {
      setIsPrintingThermal(false);
    }
  }, [sale]);

  const handleKickDrawer = useCallback(async () => {
    setIsKickingDrawer(true);
    try {
      const res = await kickCashDrawer();
      if (res.success) {
        toast.success('Cash drawer opened.');
      } else {
        toast.warning(res.message);
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not open cash drawer.'
      );
    } finally {
      setIsKickingDrawer(false);
    }
  }, []);

  const handleCopyReceiptText = useCallback(async () => {
    if (!sale) return;
    try {
      await navigator.clipboard.writeText(buildPosReceiptText(sale));
      setCopiedText(true);
      toast.success('Receipt text copied to clipboard.');
      window.setTimeout(() => setCopiedText(false), 1800);
    } catch {
      toast.info(`Receipt ${sale.receipt_code} ready.`);
    }
  }, [sale]);

  const handlePrimaryDone = useCallback(() => {
    onClose();
    if (mode === 'fresh') {
      onNewSale?.();
    }
  }, [mode, onClose, onNewSale]);

  if (!isHydrated || !sale) return null;

  return createPortal(
    <AnimatePresence>
      <div
        data-scroll-lock="true"
        data-pos-receipt-portal="true"
        role="dialog"
        aria-modal="true"
        aria-label={`POS Receipt ${sale.receipt_code}`}
        className="fixed inset-0 z-[96] flex items-end sm:items-center justify-center bg-slate-950/72 p-0 sm:p-4 backdrop-blur-xs"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.98 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => e.stopPropagation()}
          className="pos-thermal-receipt-shell flex flex-col w-full sm:max-w-md max-h-[94dvh] rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overflow-hidden"
        >
          {/* Modal Header (Hidden on 80mm Print) */}
          <div className="pos-print-hidden flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                  {mode === 'fresh' ? 'Sale Completed' : 'POS Counter Receipt'}
                </h3>
                <p className="font-mono text-[11px] font-bold text-[var(--ps-text-muted)]">
                  {sale.receipt_code}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close receipt modal"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Scrollable 80mm Thermal Receipt Preview */}
          <div className="flex-1 overflow-y-auto overscroll-contain bg-[var(--ps-bg)] p-4 sm:p-5">
            <div
              data-testid="pos-thermal-receipt-preview"
              className="pos-thermal-receipt-sheet mx-auto w-full max-w-[320px] rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white text-slate-900 p-4 shadow-xs font-mono text-[11px] leading-relaxed"
            >
              {/* Business Header */}
              <div className="text-center space-y-0.5 pb-2.5 border-b border-dashed border-slate-400">
                <p className="text-sm font-black uppercase tracking-tight text-slate-950">
                  {sale.listing_title}
                </p>
                {sale.listing_locality && (
                  <p className="text-[10px] text-slate-600">
                    {sale.listing_locality}
                  </p>
                )}
                {sale.listing_phone && (
                  <p className="text-[10px] text-slate-600">
                    Ph: {sale.listing_phone}
                  </p>
                )}
                <p className="pt-1 text-[9px] font-bold uppercase tracking-widest text-slate-500">
                  {formatPosVerticalLabel(sale.vertical_mode)} · Tax/Counter Bill
                </p>
              </div>

              {/* Meta Rows */}
              <div className="py-2 space-y-0.5 border-b border-dashed border-slate-400 text-[10px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">Receipt #:</span>
                  <span className="font-bold text-slate-950">
                    {sale.receipt_code}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">Date:</span>
                  <span className="tabular-nums">{formattedTimestamp}</span>
                </div>
                {sale.cashier_name && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-600">Cashier:</span>
                    <span className="truncate max-w-[170px]">
                      {sale.cashier_name}
                    </span>
                  </div>
                )}
                {sale.vertical_mode === 'restaurant' &&
                  (sale.dining_mode || sale.table_or_token_label) && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600">Service:</span>
                      <span className="font-bold">
                        {sale.dining_mode === 'dine_in' ? 'Dine-In' : 'Takeaway'}
                        {sale.table_or_token_label
                          ? ` · ${sale.table_or_token_label}`
                          : ''}
                      </span>
                    </div>
                  )}
                {sale.customer_name && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-600">Customer:</span>
                    <span className="truncate max-w-[170px] font-semibold">
                      {sale.customer_name}
                    </span>
                  </div>
                )}
                {sale.customer_phone && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-600">Phone:</span>
                    <span>{sale.customer_phone}</span>
                  </div>
                )}
              </div>

              {/* Itemized Lines */}
              <div className="py-2 border-b border-dashed border-slate-400 space-y-1.5">
                <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wider text-slate-500">
                  <span>Item / Qty × Rate</span>
                  <span>Amount</span>
                </div>
                {sale.items.map((item, idx) => (
                  <div
                    key={`${item.title}-${idx}`}
                    className="flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-slate-950 break-words leading-snug">
                        {item.title}
                      </p>
                      <p className="text-[10px] text-slate-600 tabular-nums">
                        {item.qty} × {formatPosInr(item.unit_price_inr)}
                        {item.sku ? ` (${item.sku})` : ''}
                      </p>
                    </div>
                    <span className="font-bold text-slate-950 tabular-nums shrink-0">
                      {formatPosInr(item.line_total_inr)}
                    </span>
                  </div>
                ))}
              </div>

              {/* Totals */}
              <div className="py-2 border-b border-dashed border-slate-400 space-y-1 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Subtotal</span>
                  <span className="tabular-nums">
                    {formatPosInr(sale.subtotal_inr)}
                  </span>
                </div>
                {sale.discount_inr > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">Discount</span>
                    <span className="tabular-nums">
                      -{formatPosInr(sale.discount_inr)}
                    </span>
                  </div>
                )}
                {sale.tax_inr > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">GST / Tax</span>
                    <span className="tabular-nums">
                      +{formatPosInr(sale.tax_inr)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between pt-1.5 border-t border-slate-300 text-sm font-black text-slate-950">
                  <span>GRAND TOTAL</span>
                  <span className="tabular-nums">
                    {formatPosInr(sale.total_inr)}
                  </span>
                </div>
              </div>

              {/* Payment Breakdown */}
              <div className="py-2 border-b border-dashed border-slate-400 space-y-0.5 text-[10px]">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Paid Via:</span>
                  <span className="font-bold uppercase">
                    {formatPosPaymentMethodLabel(sale.payment_method)}
                  </span>
                </div>
                {sale.payment_method === 'split' && (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-600">Cash Net:</span>
                      <span className="tabular-nums">
                        {formatPosInr(sale.cash_net_inr)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-600">UPI / Digital:</span>
                      <span className="tabular-nums">
                        {formatPosInr(sale.digital_net_inr)}
                      </span>
                    </div>
                  </>
                )}
                {(sale.payment_method === 'cash' ||
                  sale.payment_method === 'split') &&
                  sale.cash_tendered_inr > 0 && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-600">Cash Tendered:</span>
                      <span className="tabular-nums">
                        {formatPosInr(sale.cash_tendered_inr)}
                      </span>
                    </div>
                  )}
                {sale.change_due_inr > 0 && (
                  <div className="flex items-center justify-between font-bold text-slate-950">
                    <span>Change Returned:</span>
                    <span className="tabular-nums">
                      {formatPosInr(sale.change_due_inr)}
                    </span>
                  </div>
                )}
                {sale.notes && (
                  <p className="pt-1 text-[10px] text-slate-600">
                    Note: {sale.notes}
                  </p>
                )}
              </div>

              {/* Receipt Lookup + Follow/Review QRs */}
              {qrCodes && (
                <div
                  data-testid="pos-receipt-qr-row"
                  className="py-2.5 border-b border-dashed border-slate-400 grid grid-cols-2 gap-2 text-center"
                >
                  <figure className="space-y-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img data-testid="pos-receipt-lookup-qr" src={qrCodes.lookup} alt={`Receipt lookup QR ${sale.receipt_code}`} className="mx-auto h-20 w-20" />
                    <figcaption className="text-[9px] font-bold uppercase tracking-wide text-slate-600">Receipt Lookup</figcaption>
                  </figure>
                  <figure className="space-y-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img data-testid="pos-receipt-review-qr" src={qrCodes.review} alt="Follow and review QR" className="mx-auto h-20 w-20" />
                    <figcaption className="text-[9px] font-bold uppercase tracking-wide text-slate-600">Follow &amp; Review</figcaption>
                  </figure>
                </div>
              )}

              {/* Footer */}
              <div className="pt-2.5 text-center space-y-0.5 text-[10px] text-slate-600">
                <p className="font-bold text-slate-800">
                  Thank you for visiting!
                </p>
                <p className="text-[9px] text-slate-500">
                  Powered by DD oodle · Local Counter POS
                </p>
              </div>
            </div>
          </div>

          {/* Action Buttons Footer (Hidden on 80mm Print) */}
          <div className="pos-print-hidden border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 space-y-2">
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => void handlePrintThermal()}
                disabled={isPrintingThermal}
                data-testid="pos-print-thermal-btn"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 px-2 text-xs font-black text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/15 disabled:opacity-50 cursor-pointer"
              >
                {isPrintingThermal ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Printer className="h-4 w-4" />
                )}
                <span>Print Thermal</span>
              </button>

              <button
                type="button"
                onClick={() => void handleKickDrawer()}
                disabled={isKickingDrawer}
                data-testid="pos-open-drawer-btn"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-xs font-extrabold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
              >
                {isKickingDrawer ? (
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
                ) : (
                  <Wallet className="h-4 w-4 text-emerald-600" />
                )}
                <span>Open Drawer</span>
              </button>

              <button
                type="button"
                onClick={handlePrint80mm}
                data-testid="pos-print-80mm-btn"
                className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-xs font-extrabold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5 opacity-70" />
                <span>Browser</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <a
                href={whatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="pos-whatsapp-receipt-btn"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/12 px-3 text-xs font-extrabold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
              >
                <MessageCircle className="h-4 w-4" />
                <span>WhatsApp</span>
              </a>

              <button
                type="button"
                onClick={() => void handleCopyReceiptText()}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                {copiedText ? (
                  <Check className="h-4 w-4 text-emerald-600" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                <span>{copiedText ? 'Copied' : 'Copy'}</span>
              </button>

              <button
                type="button"
                onClick={handlePrimaryDone}
                data-testid="pos-receipt-new-sale-btn"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-3.5 text-xs font-extrabold hover:opacity-95 cursor-pointer shadow-xs"
              >
                {mode === 'fresh' ? (
                  <>
                    <Plus className="h-4 w-4" />
                    <span>New Sale</span>
                  </>
                ) : (
                  <>
                    <Receipt className="h-4 w-4" />
                    <span>Close</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body
  );
}

export default PosReceiptModal;
