'use client';

/**
 * <QrKitStudioModal /> (v40-S1).
 *
 *  - "Free Basic" storefront QR: every owner, every plan. One high-error-correction
 *    QR with the DD oodle mark in the middle, linking to /q/l/<listing>.
 *  - "Branded Kit": vertical templates (table tents, review cards, print drop,
 *    check-in standee, signboard, WhatsApp Status slot poster), gated by the
 *    `counter_qr_posters` entitlement.
 *
 * Load via next/dynamic: it pulls in the `qrcode` encoder.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import QRCode from 'qrcode';
import { Download, Lock, Minus, Plus, QrCode, Sparkles, X } from 'lucide-react';

import { useModalLock } from '@/hooks/useModalLock';
import { buildScanUrl, type ScanIntent } from '@/lib/scanner/parse-scan-payload';

export interface QrKitListing {
  id: string;
  title: string;
  vertical?: string | null;
}

export type QrKitTemplateKey =
  | 'storefront'
  | 'table_tent'
  | 'review_card'
  | 'print_drop'
  | 'checkin_standee'
  | 'signboard'
  | 'colony_layout'
  | 'status_slots';

export interface QrKitStudioModalProps {
  open: boolean;
  onClose: () => void;
  listing: QrKitListing | null;
  /** `counter_qr_posters` entitlement. Free Basic stays available either way. */
  brandedUnlocked: boolean;
  entitlementLoading?: boolean;
  initialTemplate?: QrKitTemplateKey;
  onUpgrade?: () => void;
}

type TemplateKey = QrKitTemplateKey;

interface TemplateDef {
  key: TemplateKey;
  label: string;
  headline: string;
  sub: string;
  accent: string;
}

const TEMPLATES: Record<TemplateKey, TemplateDef> = {
  storefront: { key: 'storefront', label: 'Storefront poster', headline: 'Scan to shop with us', sub: 'Browse, order & pay on DD oodle', accent: '#1D7578' },
  table_tent: { key: 'table_tent', label: 'Table tents', headline: 'Scan to order at this table', sub: 'Live menu · order from your seat', accent: '#B45309' },
  review_card: { key: 'review_card', label: 'Review card', headline: 'Loved it? Leave a review', sub: 'Add your bill code for a Verified badge', accent: '#7C3AED' },
  print_drop: { key: 'print_drop', label: 'Print drop', headline: 'Scan to send your print', sub: 'Upload files · pay · collect at the counter', accent: '#0369A1' },
  checkin_standee: { key: 'checkin_standee', label: 'Check-in standee', headline: 'Booked with us?', sub: 'Show your DD oodle pass QR at the desk', accent: '#047857' },
  signboard: { key: 'signboard', label: 'Signboard · 360° Tour', headline: 'For sale / rent — scan for 360° tour', sub: 'Virtual tour, map & book a site visit', accent: '#6D28D9' },
  colony_layout: { key: 'colony_layout', label: 'Colony Layout Map', headline: 'Explore colony plots on satellite map', sub: 'Plot sizes, prices & live availability', accent: '#047857' },
  status_slots: { key: 'status_slots', label: 'WhatsApp Status · open slots', headline: 'Open slots', sub: 'Scan or tap the link to book', accent: '#047857' },
};

function templatesFor(vertical: string | null | undefined): TemplateKey[] {
  const v = String(vertical || '').toLowerCase();
  if (v.includes('restaurant') || v.includes('food')) return ['table_tent', 'storefront', 'review_card'];
  if (v.includes('print')) return ['print_drop', 'storefront', 'review_card'];
  if (v.includes('booking') && !v.includes('hotel')) return ['checkin_standee', 'status_slots', 'storefront', 'review_card'];
  if (v.includes('booking') || v.includes('hotel') || v.includes('venue') || v.includes('event')) return ['checkin_standee', 'storefront', 'review_card'];
  if (v.includes('real_estate') || v.includes('property')) return ['signboard', 'colony_layout', 'storefront'];
  return ['storefront', 'review_card'];
}

function intentFor(template: TemplateKey, listingId: string, table?: number): ScanIntent {
  switch (template) {
    case 'table_tent':
      return { kind: 'table', listingId, table: String(table ?? 1) };
    case 'review_card':
      return { kind: 'review', listingId, receiptCode: null };
    case 'print_drop':
      return { kind: 'print_drop', listingId };
    case 'signboard':
      return { kind: 'listing', listingId, tab: 'tour' };
    case 'colony_layout':
      return { kind: 'listing', listingId, tab: 'layout' };
    default:
      return { kind: 'listing', listingId };
  }
}

let logoPromise: Promise<HTMLImageElement | null> | null = null;
function loadLogo(): Promise<HTMLImageElement | null> {
  if (!logoPromise) {
    logoPromise = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = '/icon.svg';
    });
  }
  return logoPromise;
}

async function drawQr(ctx: CanvasRenderingContext2D, url: string, x: number, y: number, size: number) {
  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, url, { errorCorrectionLevel: 'H', margin: 1, width: size, color: { dark: '#0f172a', light: '#ffffff' } });
  ctx.drawImage(qrCanvas, x, y, size, size);
  const logo = await loadLogo();
  const badge = Math.round(size * 0.22);
  const bx = x + (size - badge) / 2;
  const by = y + (size - badge) / 2;
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, bx - 6, by - 6, badge + 12, badge + 12, 18);
  ctx.fill();
  if (logo) ctx.drawImage(logo, bx, by, badge, badge);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, startPx: number, weight = 800): void {
  let px = startPx;
  do {
    ctx.font = `${weight} ${px}px system-ui, -apple-system, Segoe UI, sans-serif`;
    px -= 2;
  } while (ctx.measureText(text).width > maxWidth && px > 14);
}

interface StatusSlots {
  dayLabel: string;
  rows: { label: string; rateInr: number; isPeak: boolean }[];
  more: number;
}

/** The next day (today or the 6 after) that still has open hourly slots, from the public availability API. */
async function loadStatusSlots(listingId: string): Promise<StatusSlots | null> {
  const istNow = Date.now() + 330 * 60 * 1000;
  for (let offset = 0; offset < 7; offset++) {
    const day = new Date(istNow + offset * 86_400_000);
    const ymd = day.toISOString().slice(0, 10);
    try {
      const res = await fetch(`/api/bookings/availability?listingId=${encodeURIComponent(listingId)}&date=${ymd}`, { cache: 'no-store' });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        slots?: { label: string; rateInr: number; isPeak: boolean; isAvailable: boolean }[];
        resources?: { slots?: { label: string; rateInr: number; isPeak: boolean; isAvailable: boolean }[] }[];
      };
      const all = data.slots?.length ? data.slots : (data.resources ?? []).flatMap((r) => r.slots ?? []);
      const open = all.filter((slot, i) => slot.isAvailable && all.findIndex((o) => o.label === slot.label && o.isAvailable) === i);
      if (!open.length) continue;
      const date = day.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
      return {
        dayLabel: offset === 0 ? `Today · ${date}` : date,
        rows: open.slice(0, 7),
        more: Math.max(0, open.length - 7),
      };
    } catch {
      return null;
    }
  }
  return null;
}

/** 9:16 poster sized for WhatsApp / Instagram Status. */
async function renderStatusPoster(template: TemplateDef, listingTitle: string, url: string, slots: StatusSlots | null): Promise<string> {
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = template.accent;
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  fitText(ctx, listingTitle, W - 140, 64);
  ctx.fillText(listingTitle, W / 2, 150);
  ctx.font = '900 96px system-ui, sans-serif';
  ctx.fillText(slots ? template.headline : 'Book your slot', W / 2, 290);
  ctx.font = '600 40px system-ui, sans-serif';
  ctx.globalAlpha = 0.9;
  ctx.fillText(slots ? slots.dayLabel : 'Live availability on DD oodle', W / 2, 355);
  ctx.globalAlpha = 1;

  let y = 400;
  for (const row of slots?.rows ?? []) {
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, 80, y, W - 160, 94, 24);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'left';
    ctx.font = '800 38px system-ui, sans-serif';
    ctx.fillText(row.label, 120, y + 61);
    ctx.textAlign = 'right';
    ctx.fillStyle = row.isPeak ? '#B45309' : template.accent;
    ctx.fillText(`${row.isPeak ? 'Peak · ' : ''}₹${Math.round(row.rateInr)}`, W - 120, y + 61);
    y += 108;
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  if (slots?.more) {
    ctx.font = '700 32px system-ui, sans-serif';
    ctx.fillText(`+ ${slots.more} more open`, W / 2, y + 30);
  }

  roundRect(ctx, 290, 1230, 500, 500, 36);
  ctx.fill();
  await drawQr(ctx, url, 310, 1250, 460);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 36px system-ui, sans-serif';
  ctx.fillText(template.sub, W / 2, 1795);
  ctx.font = '500 24px ui-monospace, Menlo, monospace';
  ctx.fillText(url.replace(/^https?:\/\//, ''), W / 2, 1845);
  return canvas.toDataURL('image/png');
}

/** Renders one poster to a PNG data URL. */
async function renderPoster(opts: {
  template: TemplateDef;
  listingTitle: string;
  url: string;
  basic: boolean;
  caption?: string;
}): Promise<string> {
  const W = 1080;
  const H = opts.basic ? 1240 : 1500;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';

  if (opts.basic) {
    ctx.fillStyle = '#0f172a';
    fitText(ctx, opts.listingTitle, W - 140, 58);
    ctx.fillText(opts.listingTitle, W / 2, 120);
    await drawQr(ctx, opts.url, 170, 180, 740);
    ctx.fillStyle = '#475569';
    ctx.font = '600 34px system-ui, sans-serif';
    ctx.fillText('Scan to visit us on DD oodle', W / 2, 1000);
    ctx.font = '500 24px ui-monospace, Menlo, monospace';
    ctx.fillText(opts.url.replace(/^https?:\/\//, ''), W / 2, 1050);
    ctx.fillStyle = '#1D7578';
    ctx.font = '800 30px system-ui, sans-serif';
    ctx.fillText('DD oodle · Free Basic QR', W / 2, 1160);
    return canvas.toDataURL('image/png');
  }

  const t = opts.template;
  ctx.fillStyle = t.accent;
  ctx.fillRect(0, 0, W, 360);
  ctx.fillStyle = '#ffffff';
  fitText(ctx, t.headline, W - 120, 72);
  ctx.fillText(t.headline, W / 2, 150);
  ctx.font = '600 36px system-ui, sans-serif';
  ctx.globalAlpha = 0.92;
  ctx.fillText(t.sub, W / 2, 222);
  ctx.globalAlpha = 1;
  fitText(ctx, opts.listingTitle, W - 160, 44, 700);
  ctx.fillText(opts.listingTitle, W / 2, 300);

  await drawQr(ctx, opts.url, 190, 420, 700);
  if (opts.caption) {
    ctx.fillStyle = t.accent;
    roundRect(ctx, W / 2 - 230, 1160, 460, 110, 28);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 64px system-ui, sans-serif';
    ctx.fillText(opts.caption, W / 2, 1238);
  }
  ctx.fillStyle = '#334155';
  ctx.font = '700 30px system-ui, sans-serif';
  ctx.fillText('Powered by DD oodle', W / 2, H - 60);
  return canvas.toDataURL('image/png');
}

function download(dataUrl: string, filename: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const safe = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'listing';

export function QrKitStudioModal({
  open,
  onClose,
  listing,
  brandedUnlocked,
  entitlementLoading,
  initialTemplate,
  onUpgrade,
}: QrKitStudioModalProps) {
  useModalLock(open, onClose);
  const [tab, setTab] = useState<'basic' | 'branded'>(() =>
    initialTemplate && brandedUnlocked ? 'branded' : 'basic'
  );
  const templateKeys = useMemo(() => templatesFor(listing?.vertical), [listing?.vertical]);
  const [templateKey, setTemplateKey] = useState<TemplateKey>(() =>
    initialTemplate && templateKeys.includes(initialTemplate)
      ? initialTemplate
      : templateKeys[0]
  );
  const [tables, setTables] = useState(6);
  const [preview, setPreview] = useState<string>('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const preferred =
      initialTemplate && templateKeys.includes(initialTemplate)
        ? initialTemplate
        : templateKeys[0];
    setTemplateKey(preferred);
    if (open && initialTemplate && brandedUnlocked) {
      setTab('branded');
    } else if (!open) {
      setTab('basic');
    }
  }, [templateKeys, initialTemplate, brandedUnlocked, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const origin = typeof window !== 'undefined' ? process.env.NEXT_PUBLIC_SITE_URL || window.location.origin : undefined;
  const basicUrl = listing ? buildScanUrl({ kind: 'listing', listingId: listing.id }, origin) : '';
  const currentUrl = useMemo(() => {
    if (!listing) return '';
    const basic = tab === 'basic' || !brandedUnlocked;
    const template = TEMPLATES[basic ? 'storefront' : templateKey];
    return basic ? basicUrl : buildScanUrl(intentFor(template.key, listing.id, 1), origin);
  }, [listing, tab, brandedUnlocked, templateKey, basicUrl, origin]);

  const renderCurrent = useCallback(async () => {
    if (!listing) return;
    const basic = tab === 'basic' || !brandedUnlocked;
    const template = TEMPLATES[basic ? 'storefront' : templateKey];
    const url = currentUrl;
    const png =
      template.key === 'status_slots'
        ? await renderStatusPoster(template, listing.title, url, await loadStatusSlots(listing.id))
        : await renderPoster({
            template,
            listingTitle: listing.title,
            url,
            basic,
            caption: !basic && template.key === 'table_tent' ? 'Table 1' : undefined,
          });
    setPreview(png);
  }, [listing, tab, brandedUnlocked, templateKey, currentUrl]);

  useEffect(() => {
    if (open) void renderCurrent();
  }, [open, renderCurrent]);

  const onDownload = async () => {
    if (!listing) return;
    setBusy(true);
    try {
      const basic = tab === 'basic' || !brandedUnlocked;
      if (basic) {
        download(preview || (await renderPoster({ template: TEMPLATES.storefront, listingTitle: listing.title, url: basicUrl, basic: true })), `${safe(listing.title)}-qr.png`);
        return;
      }
      const template = TEMPLATES[templateKey];
      if (template.key === 'table_tent') {
        for (let n = 1; n <= tables; n++) {
          const png = await renderPoster({
            template,
            listingTitle: listing.title,
            url: buildScanUrl(intentFor('table_tent', listing.id, n), origin),
            basic: false,
            caption: `Table ${n}`,
          });
          download(png, `${safe(listing.title)}-table-${n}.png`);
        }
        return;
      }
      download(preview, `${safe(listing.title)}-${template.key.replace(/_/g, '-')}.png`);
    } finally {
      setBusy(false);
    }
  };

  if (typeof document === 'undefined') return null;

  const tabBtn = (key: 'basic' | 'branded', label: string, icon: React.ReactNode) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === key}
      onClick={() => setTab(key)}
      data-testid={`qr-kit-tab-${key}`}
      className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-extrabold cursor-pointer ${
        tab === key ? 'bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-sm' : 'text-[var(--ps-text-muted)]'
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return createPortal(
    <AnimatePresence>
      {open && listing && (
        <div className="fixed inset-0 z-[150] flex items-end justify-center sm:items-center sm:p-4 overscroll-contain" role="dialog" aria-modal="true" aria-label="QR Kit Studio" data-testid="qr-kit-studio-modal">
          <motion.div className="absolute inset-0 bg-slate-950/65 backdrop-blur-xs touch-none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            className="relative flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl sm:rounded-2xl"
          >
            <div className="flex items-center gap-3 border-b border-[var(--ps-border)] px-4 py-2.5">
              <QrCode className="h-5 w-5 text-[var(--ps-accent)]" />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-extrabold">QR Kit Studio</h2>
                <p className="truncate text-[11px] text-[var(--ps-text-muted)]">{listing.title}</p>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--ps-surface-alt)] cursor-pointer" data-testid="qr-kit-close-btn">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4">
              <div role="tablist" className="mb-4 flex gap-1 rounded-2xl bg-[var(--ps-surface-alt)] p-1">
                {tabBtn('basic', 'Free Basic QR', <QrCode className="h-4 w-4" />)}
                {tabBtn('branded', 'Branded Kit', brandedUnlocked ? <Sparkles className="h-4 w-4" /> : <Lock className="h-4 w-4" />)}
              </div>

              {tab === 'branded' && !brandedUnlocked && !entitlementLoading && (
                <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs" data-testid="qr-kit-locked">
                  <p className="font-extrabold">Branded templates are on paid plans</p>
                  <p className="mt-1 text-[var(--ps-text-muted)]">
                    Table tents, review cards, print-drop and check-in standees need the Counter &amp; Table QR Posters feature. Your Free Basic QR below works on every plan.
                  </p>
                  {onUpgrade && (
                    <button type="button" onClick={onUpgrade} className="mt-2 inline-flex min-h-[44px] items-center rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-xs font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))] cursor-pointer">
                      See plans
                    </button>
                  )}
                </div>
              )}

              {tab === 'branded' && brandedUnlocked && (
                <div className="mb-4 space-y-3">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {templateKeys.map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => {
                          if (k !== templateKey) setPreview('');
                          setTemplateKey(k);
                        }}
                        aria-pressed={templateKey === k}
                        data-testid={`qr-kit-template-${k}`}
                        className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold cursor-pointer ${
                          templateKey === k ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10' : 'border-[var(--ps-border)]'
                        }`}
                      >
                        {TEMPLATES[k].label}
                      </button>
                    ))}
                  </div>
                  {templateKey === 'table_tent' && (
                    <div className="flex items-center justify-between rounded-xl border border-[var(--ps-border)] px-3 py-1.5 text-xs font-semibold">
                      <span>Tables to print</span>
                      <div className="flex items-center gap-1">
                        <button type="button" aria-label="Fewer tables" onClick={() => setTables((n) => Math.max(1, n - 1))} className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-[var(--ps-surface-alt)] cursor-pointer">
                          <Minus className="h-4 w-4" />
                        </button>
                        <span className="w-8 text-center font-mono text-sm" data-testid="qr-kit-table-count">{tables}</span>
                        <button type="button" aria-label="More tables" onClick={() => setTables((n) => Math.min(40, n + 1))} className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-[var(--ps-surface-alt)] cursor-pointer">
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="mx-auto w-full max-w-xs overflow-hidden rounded-xl border border-[var(--ps-border)] bg-white">
                {preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={preview} alt="QR poster preview" className="h-auto w-full" data-testid="qr-kit-preview" />
                ) : (
                  <div className="aspect-[4/5] dd-shimmer" />
                )}
              </div>
              <p className="mt-2 break-all text-center font-mono text-[11px] text-[var(--ps-text-muted)]" data-testid="qr-kit-url">{currentUrl}</p>
            </div>

            <div className="border-t border-[var(--ps-border)] p-3">
              <button
                type="button"
                onClick={() => void onDownload()}
                disabled={busy || !preview}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-sm font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))] disabled:opacity-60 cursor-pointer"
                data-testid="qr-kit-download-btn"
              >
                <Download className="h-4 w-4" />
                {tab === 'branded' && brandedUnlocked && templateKey === 'table_tent' ? `Download ${tables} table tents` : 'Download PNG'}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export default QrKitStudioModal;
