// =============================================================================
// Sprint v36a — Customer-Facing Second Display Client Component
// Dedicated Screen for Counter Checkout:
// 1. Idle State: Welcome, Business Branding & Accepted Payment Modes
// 2. Active Billing State: Live Itemized Cart, Total Due & Dynamic UPI QR
// 3. Sale Completed State: "Thank You", Receipt Code & Change Due (8s auto-reset)
// =============================================================================

'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Banknote,
  CheckCircle2,
  Clock,
  CreditCard,
  Maximize2,
  Minimize2,
  QrCode,
  Receipt,
  ShoppingBag,
  Sparkles,
  Store,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react';
import { generateQrCodeMatrix } from '@/lib/payments/qr-code';
import { formatPosInr } from '@/lib/pos/types';
import {
  usePosDisplayListener,
  type PosDisplayCartMessage,
  type PosDisplayMessage,
  type PosDisplaySaleCompletedMessage,
} from '@/lib/pos/displayChannel';

export interface PosCustomerDisplayClientProps {
  initialListingId?: string | null;
  initialListingTitle?: string | null;
  initialLocality?: string | null;
  initialUpiId?: string | null;
}

function CustomerUpiQrCanvas({ text, size = 220 }: { text: string; size?: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !text) return;
    const matrix = generateQrCodeMatrix(text);
    if (!matrix) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const margin = 2;
    const modules = matrix.length + margin * 2;
    const scale = Math.max(2, Math.floor(size / modules));
    const pixelSize = modules * scale;
    canvas.width = pixelSize;
    canvas.height = pixelSize;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pixelSize, pixelSize);
    ctx.fillStyle = '#0f172a';

    for (let r = 0; r < matrix.length; r++) {
      for (let c = 0; c < matrix[r].length; c++) {
        if (matrix[r][c]) {
          ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
        }
      }
    }
  }, [text, size]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      aria-label="UPI Payment QR Code"
      className="mx-auto rounded-2xl border border-slate-200 bg-white p-3 shadow-md"
      style={{ width: size, height: size }}
    />
  );
}

export function PosCustomerDisplayClient({
  initialListingId = '',
  initialListingTitle = 'DD oodle Counter POS',
  initialLocality = 'Churachandpur',
  initialUpiId = null,
}: PosCustomerDisplayClientProps) {
  const listingId = initialListingId || 'default';
  const { message } = usePosDisplayListener(listingId);

  // Digital clock
  const [currentTime, setCurrentTime] = useState<string>('');
  const [currentDate, setCurrentDate] = useState<string>('');
  const [isFullscreen, setIsFullscreen] = useState(false);

  // State override to handle 8s auto-reset after completed sale
  const [completedSaleOverride, setCompletedSaleOverride] =
    useState<PosDisplaySaleCompletedMessage | null>(null);
  const [saleCountdownPct, setSaleCountdownPct] = useState(100);
  const saleTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Update clock every second
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setCurrentTime(
        now.toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        })
      );
      setCurrentDate(
        now.toLocaleDateString('en-IN', {
          weekday: 'short',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })
      );
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Listen for sale_completed and trigger 8s auto-reset timer safely in ref
  useEffect(() => {
    if (message?.type === 'sale_completed') {
      if (saleTimerRef.current) {
        clearInterval(saleTimerRef.current);
        saleTimerRef.current = null;
      }
      setCompletedSaleOverride(message);
      setSaleCountdownPct(100);

      const startTime = Date.now();
      const DURATION_MS = 8000;

      saleTimerRef.current = setInterval(() => {
        const elapsed = Date.now() - startTime;
        const remainingPct = Math.max(0, 100 - (elapsed / DURATION_MS) * 100);
        setSaleCountdownPct(remainingPct);

        if (elapsed >= DURATION_MS) {
          if (saleTimerRef.current) {
            clearInterval(saleTimerRef.current);
            saleTimerRef.current = null;
          }
          setCompletedSaleOverride(null);
        }
      }, 50);
    } else if (message?.type === 'cart_update') {
      // If cashier starts adding new items while sale_completed is displaying, dismiss completion immediately
      if (saleTimerRef.current) {
        clearInterval(saleTimerRef.current);
        saleTimerRef.current = null;
      }
      setCompletedSaleOverride(null);
    }
  }, [message]);

  useEffect(() => {
    return () => {
      if (saleTimerRef.current) {
        clearInterval(saleTimerRef.current);
        saleTimerRef.current = null;
      }
    };
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      void document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  // Resolve active screen state
  const resolvedState: 'idle' | 'cart' | 'sale_completed' = useMemo(() => {
    if (completedSaleOverride) return 'sale_completed';
    if (message?.type === 'cart_update' && message.items.length > 0) {
      return 'cart';
    }
    return 'idle';
  }, [completedSaleOverride, message]);

  const displayTitle =
    message?.listingTitle || initialListingTitle || 'DD oodle Counter POS';
  const displayLocality =
    message?.locality || initialLocality || 'Churachandpur';

  return (
    <div
      className="relative flex flex-col h-screen w-screen overflow-hidden bg-[var(--ps-bg)] text-[var(--ps-text)] select-none font-sans"
      data-testid="pos-customer-display-root"
    >
      {/* Top Header Bar */}
      <header className="flex items-center justify-between gap-4 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-6 py-4 shrink-0 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] font-black text-lg shadow-xs shrink-0">
            DD
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-black text-[var(--ps-text)] tracking-tight truncate">
              {displayTitle}
            </h1>
            <p className="text-xs font-semibold text-[var(--ps-text-muted)] truncate">
              {displayLocality} · Customer Display
            </p>
          </div>
        </div>

        {/* Live Clock & Fullscreen Control */}
        <div className="flex items-center gap-4">
          <div className="text-right hidden sm:block">
            <p className="font-mono text-base font-extrabold text-[var(--ps-text)] tabular-nums">
              {currentTime || '--:--:--'}
            </p>
            <p className="text-xs font-medium text-[var(--ps-text-muted)]">
              {currentDate || '----'}
            </p>
          </div>

          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            aria-label="Toggle Fullscreen"
            className="inline-flex min-h-[44px] min-w-[44px] h-11 w-11 items-center justify-center rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="h-5 w-5" />
            ) : (
              <Maximize2 className="h-5 w-5" />
            )}
          </button>
        </div>
      </header>

      {/* Main Screen Body: Switches smoothly across Idle, Cart & Sale Completed */}
      <main className="flex-1 min-h-0 overflow-hidden relative">
        <AnimatePresence mode="wait">
          {/* ============================================================= */}
          {/* 1. IDLE STATE                                                  */}
          {/* ============================================================= */}
          {resolvedState === 'idle' && (
            <motion.div
              key="state-idle"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.22 }}
              className="h-full flex flex-col items-center justify-center p-8 text-center space-y-6"
            >
              <div className="relative">
                <div className="flex h-24 w-24 items-center justify-center rounded-3xl bg-[var(--ps-accent)]/12 border border-[var(--ps-accent)]/30 text-[var(--ps-accent)] shadow-lg mx-auto">
                  <Store className="h-12 w-12" />
                </div>
                <div className="absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500 text-white shadow-md">
                  <Sparkles className="h-4 w-4" />
                </div>
              </div>

              <div className="space-y-2 max-w-lg">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 px-3 py-1 text-xs font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                  Counter is Open
                </span>
                <h2 className="text-3xl sm:text-4xl font-black text-[var(--ps-text)] tracking-tight">
                  Welcome to {displayTitle}!
                </h2>
                <p className="text-sm sm:text-base text-[var(--ps-text-muted)] font-medium">
                  Please place your order at the counter. Your itemized bill and
                  payment QR will appear here in real time.
                </p>
              </div>

              {/* Accepted Payment Badges */}
              <div className="pt-4 flex flex-wrap items-center justify-center gap-3">
                <div className="flex items-center gap-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 shadow-xs">
                  <QrCode className="h-5 w-5 text-sky-600 dark:text-sky-400" />
                  <div className="text-left">
                    <p className="text-xs font-black text-[var(--ps-text)]">
                      Instant UPI QR
                    </p>
                    <p className="text-[10px] text-[var(--ps-text-muted)]">
                      GPay, PhonePe, Paytm
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 shadow-xs">
                  <Banknote className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                  <div className="text-left">
                    <p className="text-xs font-black text-[var(--ps-text)]">
                      Cash Accepted
                    </p>
                    <p className="text-[10px] text-[var(--ps-text-muted)]">
                      Exact change welcome
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 shadow-xs">
                  <CreditCard className="h-5 w-5 text-purple-600 dark:text-purple-400" />
                  <div className="text-left">
                    <p className="text-xs font-black text-[var(--ps-text)]">
                      Card Swipe / Tap
                    </p>
                    <p className="text-[10px] text-[var(--ps-text-muted)]">
                      All major cards
                    </p>
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {/* ============================================================= */}
          {/* 2. ACTIVE BILLING STATE                                        */}
          {/* ============================================================= */}
          {resolvedState === 'cart' && message?.type === 'cart_update' && (
            <motion.div
              key="state-cart"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.18 }}
              className="h-full grid grid-cols-1 lg:grid-cols-12 min-h-0"
            >
              {/* Left Pane: Itemized Bill List */}
              <div className="lg:col-span-7 flex flex-col h-full border-r border-[var(--ps-border)] min-h-0 bg-[var(--ps-surface)]">
                <div className="flex items-center justify-between border-b border-[var(--ps-border)] px-6 py-4 shrink-0 bg-[var(--ps-bg)]/50">
                  <div className="flex items-center gap-2">
                    <ShoppingBag className="h-5 w-5 text-[var(--ps-accent)]" />
                    <h2 className="text-base font-black text-[var(--ps-text)]">
                      Current Order
                    </h2>
                    <span className="rounded-full bg-[var(--ps-accent)]/15 border border-[var(--ps-accent)]/30 px-2.5 py-0.5 text-xs font-black text-[var(--ps-accent)] tabular-nums">
                      {message.billTotals.itemCount} items
                    </span>
                  </div>

                  {message.tableOrTokenLabel && (
                    <span className="rounded-xl bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] px-3 py-1 font-mono text-xs font-extrabold text-[var(--ps-text)]">
                      {message.diningMode === 'dine_in' ? 'Table ' : 'Token '}
                      {message.tableOrTokenLabel}
                    </span>
                  )}
                </div>

                {/* Scrollable Items Table */}
                <div className="flex-1 overflow-y-auto overscroll-contain p-6 space-y-3">
                  {message.items.map((item, idx) => (
                    <motion.div
                      key={item.lineKey || idx}
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      className="flex items-center justify-between gap-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 shadow-2xs"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                          {item.title}
                        </p>
                        <p className="text-xs font-semibold text-[var(--ps-text-muted)] truncate">
                          {item.qty} × {formatPosInr(item.unit_price_inr)}
                          {item.subtitle ? ` · ${item.subtitle}` : ''}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="font-mono text-base font-black text-[var(--ps-text)] tabular-nums">
                          {formatPosInr(item.qty * item.unit_price_inr)}
                        </span>
                      </div>
                    </motion.div>
                  ))}
                </div>

                {/* Subtotals & Taxes Footer */}
                <div className="border-t border-[var(--ps-border)] bg-[var(--ps-bg)]/80 px-6 py-4 space-y-2 shrink-0">
                  <div className="flex items-center justify-between text-xs font-bold text-[var(--ps-text-muted)]">
                    <span>Subtotal</span>
                    <span className="font-mono tabular-nums">
                      {formatPosInr(message.billTotals.subtotalInr)}
                    </span>
                  </div>

                  {message.billTotals.discountInr > 0 && (
                    <div className="flex items-center justify-between text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      <span>Discount</span>
                      <span className="font-mono tabular-nums">
                        -{formatPosInr(message.billTotals.discountInr)}
                      </span>
                    </div>
                  )}

                  {message.billTotals.taxInr > 0 && (
                    <div className="flex items-center justify-between text-xs font-bold text-[var(--ps-text-muted)]">
                      <span>Tax / GST</span>
                      <span className="font-mono tabular-nums">
                        +{formatPosInr(message.billTotals.taxInr)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Right Pane: Total Due & Instant UPI Scan */}
              <div className="lg:col-span-5 flex flex-col items-center justify-center p-6 sm:p-8 bg-[var(--ps-bg)] text-center space-y-6">
                {/* Total Due Banner */}
                <div className="w-full max-w-sm rounded-3xl border-2 border-[var(--ps-accent)] bg-[var(--ps-surface)] p-6 shadow-xl space-y-2">
                  <span className="text-xs font-black uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Total Amount Due
                  </span>
                  <div className="font-mono text-4xl sm:text-5xl font-black text-[var(--ps-accent)] tabular-nums">
                    {formatPosInr(message.billTotals.totalInr)}
                  </div>
                </div>

                {/* Instant UPI QR Code */}
                {message.upiQrText ? (
                  <div className="space-y-3">
                    <CustomerUpiQrCanvas text={message.upiQrText} size={210} />
                    <div className="space-y-1">
                      <p className="text-xs font-black text-[var(--ps-text)] inline-flex items-center gap-1.5">
                        <QrCode className="h-4 w-4 text-[var(--ps-accent)]" />
                        <span>Scan & Pay via any UPI App</span>
                      </p>
                      {message.upiId && (
                        <p className="font-mono text-[11px] text-[var(--ps-text-muted)]">
                          UPI ID: {message.upiId}
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 max-w-xs space-y-2">
                    <Banknote className="h-8 w-8 text-emerald-600 mx-auto" />
                    <p className="text-sm font-bold text-[var(--ps-text)]">
                      Pay Cash at Counter
                    </p>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      Please hand payment to the cashier. Your change and receipt
                      will be generated instantly.
                    </p>
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* ============================================================= */}
          {/* 3. SALE COMPLETED STATE (8-Second Celebration & Change Due)     */}
          {/* ============================================================= */}
          {resolvedState === 'sale_completed' && completedSaleOverride && (
            <motion.div
              key="state-completed"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.2 }}
              className="h-full flex flex-col items-center justify-center p-8 text-center space-y-6"
            >
              <div className="flex h-24 w-24 items-center justify-center rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 shadow-xl">
                <CheckCircle2 className="h-14 w-14" />
              </div>

              <div className="space-y-2 max-w-md">
                <h2 className="text-3xl sm:text-4xl font-black text-[var(--ps-text)] tracking-tight">
                  Thank You!
                </h2>
                <p className="text-base font-bold text-emerald-700 dark:text-emerald-300">
                  Payment Received · {completedSaleOverride.sale.receipt_code}
                </p>
              </div>

              {/* Total Paid & Change Due Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full max-w-md">
                <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-1 shadow-xs">
                  <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                    Amount Paid
                  </span>
                  <p className="font-mono text-2xl font-black text-[var(--ps-text)] tabular-nums">
                    {formatPosInr(completedSaleOverride.sale.total_inr)}
                  </p>
                </div>

                <div
                  className={`rounded-2xl border p-5 space-y-1 shadow-xs ${
                    completedSaleOverride.sale.change_due_inr > 0
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                  }`}
                >
                  <span className="text-xs font-bold">
                    {completedSaleOverride.sale.change_due_inr > 0
                      ? 'Change Returned'
                      : 'Change Due'}
                  </span>
                  <p className="font-mono text-2xl font-black tabular-nums">
                    {completedSaleOverride.sale.change_due_inr > 0
                      ? formatPosInr(completedSaleOverride.sale.change_due_inr)
                      : 'Exact ₹0'}
                  </p>
                </div>
              </div>

              {/* Auto-reset progress indicator */}
              <div className="w-full max-w-xs space-y-2 pt-4">
                <div className="flex items-center justify-between text-xs font-bold text-[var(--ps-text-muted)]">
                  <span>Resetting for next customer…</span>
                  <span className="font-mono">
                    {Math.ceil((saleCountdownPct / 100) * 8)}s
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--ps-surface-alt)]">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-75 ease-linear"
                    style={{ width: `${saleCountdownPct}%` }}
                  />
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Persistent Bottom Watermark */}
      <footer className="border-t border-[var(--ps-border)]/60 bg-[var(--ps-surface)]/80 px-6 py-2 text-center text-[11px] text-[var(--ps-text-muted)] font-medium shrink-0">
        <span>Powered by DD oodle · Official Local Super App POS</span>
      </footer>
    </div>
  );
}

export default PosCustomerDisplayClient;
