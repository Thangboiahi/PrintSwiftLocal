'use client';

import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  Copy,
  Download,
  MapPin,
  Printer,
  QrCode,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { InlineQrCode } from '@/components/ui/InlineQrCode';
import { generateQrCodeMatrix } from '@/lib/payments/qr-code';
import { toast } from '@/components/ui/ToastProvider';
import type { Listing } from '@/lib/types';

export interface CounterQrPosterModalProps {
  open: boolean;
  listing: Listing | null;
  onClose: () => void;
}

function getStandeeHeadline(listing: Listing): string {
  const v = String(listing.listing_vertical || '').toLowerCase();
  if (v === 'restaurant_food') {
    return 'Scan to View Live Menu & Order on DD oodle';
  }
  if (v === 'print_digital') {
    return 'Scan to Upload & Order Print on DD oodle';
  }
  if (v === 'shop_commerce') {
    return 'Scan to Browse Storefront & Shop on DD oodle';
  }
  if (v === 'booking_venue' || v === 'hotel_stay') {
    return 'Scan to Check Live Slots & Book on DD oodle';
  }
  return 'Scan to View Live Menu / Shop / Order Print on DD oodle';
}

function slugifyFilename(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'storefront'
  );
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function CounterQrPosterModal({
  open,
  listing,
  onClose,
}: CounterQrPosterModalProps) {
  const isHydrated = useHydrated();
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  useModalLock(open, onClose);

  const listingUrl = useMemo(() => {
    if (!listing) return '';
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : (
            process.env.NEXT_PUBLIC_SITE_URL || 'https://ddoodle.in'
          ).replace(/\/+$/, '');
    return `${origin}/listing/${encodeURIComponent(listing.id)}`;
  }, [listing]);

  const headline = useMemo(
    () => (listing ? getStandeeHeadline(listing) : ''),
    [listing]
  );

  if (!isHydrated || !open || !listing) return null;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(listingUrl);
      setCopiedUrl(true);
      toast.success('Storefront link copied.');
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      toast.error('Could not copy link.');
    }
  };

  const handleDownloadPng = () => {
    setIsExporting(true);
    try {
      // High-resolution A5 portrait ratio (1200 x 1680 px) for crisp countertop printing
      const W = 1200;
      const H = 1680;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      // Clean white A5 poster background with subtle border frame
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 6;
      ctx.strokeRect(36, 36, W - 72, H - 72);

      // Top Brand Header Band
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(36, 36, W - 72, 190);

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.font = '800 56px system-ui, -apple-system, sans-serif';
      ctx.fillText('DD oodle', W / 2, 126);

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 24px system-ui, -apple-system, sans-serif';
      ctx.fillText('LOCAL DISCOVERY · ORDERS · BOOKINGS', W / 2, 180);

      // Business Title
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 54px system-ui, -apple-system, sans-serif';
      const titleLines = wrapCanvasText(ctx, listing.title, W - 180).slice(0, 2);
      let y = 320;
      for (const line of titleLines) {
        ctx.fillText(line, W / 2, y);
        y += 66;
      }

      // Locality subtitle
      ctx.fillStyle = '#475569';
      ctx.font = '600 30px system-ui, -apple-system, sans-serif';
      ctx.fillText(listing.locality || 'Churachandpur', W / 2, y + 6);
      y += 62;

      // Standee Headline Pill
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(110, y, W - 220, 108);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.strokeRect(110, y, W - 220, 108);

      ctx.fillStyle = '#0f172a';
      ctx.font = '700 28px system-ui, -apple-system, sans-serif';
      const headLines = wrapCanvasText(ctx, headline, W - 280).slice(0, 2);
      const headStart = headLines.length === 1 ? y + 64 : y + 46;
      headLines.forEach((line, idx) => {
        ctx.fillText(line, W / 2, headStart + idx * 36);
      });

      // QR Matrix Frame
      const matrix = generateQrCodeMatrix(listingUrl);
      if (!matrix) {
        throw new Error('Unable to generate QR matrix');
      }
      const qrBoxSize = 720;
      const qrTop = y + 150;
      const qrLeft = Math.floor((W - qrBoxSize) / 2);

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(qrLeft - 24, qrTop - 24, qrBoxSize + 48, qrBoxSize + 48);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 8;
      ctx.strokeRect(qrLeft - 24, qrTop - 24, qrBoxSize + 48, qrBoxSize + 48);

      const quiet = 3;
      const totalModules = matrix.length + quiet * 2;
      const cell = qrBoxSize / totalModules;
      ctx.fillStyle = '#0f172a';
      for (let r = 0; r < matrix.length; r += 1) {
        for (let c = 0; c < matrix.length; c += 1) {
          if (matrix[r][c]) {
            ctx.fillRect(
              qrLeft + (c + quiet) * cell,
              qrTop + (r + quiet) * cell,
              Math.ceil(cell),
              Math.ceil(cell)
            );
          }
        }
      }

      // Footer Instructions
      const footerY = qrTop + qrBoxSize + 86;
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 28px system-ui, -apple-system, sans-serif';
      ctx.fillText(
        'Point your phone camera at the QR code above',
        W / 2,
        footerY
      );

      ctx.fillStyle = '#64748b';
      ctx.font = '500 22px monospace';
      ctx.fillText(listingUrl.replace(/^https?:\/\//, ''), W / 2, footerY + 46);

      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `ddoodle-counter-qr-${slugifyFilename(listing.title)}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast.success('Printable Counter QR Poster (PNG) downloaded!');
    } catch {
      toast.error('Unable to generate PNG poster on this browser.');
    } finally {
      setIsExporting(false);
    }
  };

  const handlePrintPoster = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  return createPortal(
    <AnimatePresence>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="counter-qr-poster-title"
        data-testid="counter-qr-poster-modal"
        onClick={onClose}
        className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-xs p-0 sm:p-4 print:static print:bg-white print:p-0"
      >
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.98 }}
          transition={{ duration: 0.18 }}
          onClick={(e) => e.stopPropagation()}
          className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl print:max-h-none print:border-0 print:shadow-none"
        >
          {/* Modal Header (hidden in print) */}
          <div className="flex items-start justify-between gap-3 border-b border-[var(--ps-border)] px-5 py-4 print:hidden">
            <div className="min-w-0">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent)] flex items-center gap-1">
                <QrCode className="h-3.5 w-3.5" />
                <span>Countertop Standee · A5 Ready</span>
              </p>
              <h2
                id="counter-qr-poster-title"
                className="text-base font-black text-[var(--ps-text)] truncate"
              >
                Counter QR Poster
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Counter QR Poster modal"
              className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Printable A5 Standee Card Preview */}
          <div className="flex-1 overflow-y-auto overscroll-contain p-5 bg-[var(--ps-bg)] print:bg-white print:p-0">
            <style
              dangerouslySetInnerHTML={{
                __html: `
                  @page {
                    size: A5 portrait;
                    margin: 10mm;
                  }
                  @media print {
                    body {
                      visibility: hidden !important;
                      background: #ffffff !important;
                    }
                    .dd-a5-poster-print,
                    .dd-a5-poster-print * {
                      visibility: visible !important;
                    }
                    .dd-a5-poster-print {
                      position: fixed !important;
                      left: 0 !important;
                      top: 0 !important;
                      width: 100% !important;
                      max-width: 100% !important;
                      margin: 0 !important;
                      box-shadow: none !important;
                      border: 1px solid #cbd5e1 !important;
                      background: #ffffff !important;
                      color: #0f172a !important;
                      page-break-inside: avoid !important;
                      break-inside: avoid !important;
                      -webkit-print-color-adjust: exact !important;
                      print-color-adjust: exact !important;
                    }
                  }
                `,
              }}
            />
            <div
              data-testid="counter-qr-standee-card"
              className="dd-a5-poster-print mx-auto max-w-sm overflow-hidden rounded-2xl border-2 border-slate-900/15 bg-white text-slate-900 shadow-lg print:max-w-none print:rounded-none print:border print:shadow-none"
            >
              {/* Brand Strip */}
              <div className="bg-slate-900 px-5 py-4 text-center text-white">
                <p className="text-xl font-black tracking-tight">DD oodle</p>
                <p className="mt-0.5 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-300">
                  Local Discovery · Orders · Bookings
                </p>
              </div>

              {/* Storefront Info & QR */}
              <div className="px-5 py-5 text-center space-y-4">
                <div className="space-y-1">
                  <h3 className="text-lg font-black text-slate-900 leading-tight">
                    {listing.title}
                  </h3>
                  <p className="inline-flex items-center justify-center gap-1 text-xs font-semibold text-slate-600">
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    <span>{listing.locality || 'Churachandpur'}</span>
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-extrabold text-slate-900">
                  {headline}
                </div>

                <div className="mx-auto inline-flex rounded-2xl border-4 border-slate-900 bg-white p-3">
                  <InlineQrCode
                    value={listingUrl}
                    size={210}
                    label={`QR code for ${listing.title}`}
                  />
                </div>

                <div className="space-y-1">
                  <p className="text-xs font-bold text-slate-800">
                    Point your camera at the QR code to open live page
                  </p>
                  <p className="font-mono text-[10.5px] text-slate-500 break-all">
                    {listingUrl.replace(/^https?:\/\//, '')}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Footer Actions (hidden in print) */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-5 py-3.5 print:hidden">
            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
            >
              {copiedUrl ? (
                <>
                  <Check className="h-4 w-4 text-emerald-500" />
                  <span>Link Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  <span>Copy Link</span>
                </>
              )}
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handlePrintPoster}
                data-testid="print-counter-qr-btn"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
              >
                <Printer className="h-4 w-4" />
                <span>Print A5</span>
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={handleDownloadPng}
                data-testid="download-counter-qr-btn"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-extrabold text-[var(--ps-accent-fg)] disabled:opacity-55 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>Download PNG</span>
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body
  );
}

export default CounterQrPosterModal;
