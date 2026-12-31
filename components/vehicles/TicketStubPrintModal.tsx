'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import QRCode from 'qrcode';
import { Printer, Ticket, X } from 'lucide-react';
import { useModalLock } from '@/hooks/useModalLock';

export interface TicketStubData {
  ticketCode: string;
  boardingOtp?: string | null;
  routeName: string;
  originDest?: string | null;
  vehicleTitle?: string | null;
  vehicleRegNo?: string | null;
  vehicleId?: string | null;
  counterName?: string | null;
  travelDate: string;
  departureTime: string;
  reportingTime?: string | null;
  passengerName?: string | null;
  seats: string[];
  boardingPoint?: string | null;
  droppingPoint?: string | null;
  pickupMode?: 'standard_stop' | 'custom_home';
  pickupLandmark?: string | null;
  pickupFeeInr?: number;
  dropoffMode?: 'standard_stop' | 'custom_home';
  dropoffLandmark?: string | null;
  dropoffFeeInr?: number;
  totalFareInr: number;
  paidInr: number;
  dueInr?: number;
  paymentLabel?: string | null;
}

function formatStubDate(raw: string | null | undefined): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const dt = new Date(`${s}T00:00:00+05:30`);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString('en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      });
    }
  }
  return s;
}

function formatStubTime(raw: string | null | undefined): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  if (m) {
    let h = Number(m[1]);
    const min = m[2];
    if (Number.isFinite(h)) {
      const ampm = h >= 12 ? 'PM' : 'AM';
      h = h % 12 || 12;
      return `${h}:${min} ${ampm}`;
    }
  }
  return s;
}

export function TicketStubPrintModal({
  open,
  ticket,
  onClose,
}: {
  open: boolean;
  ticket: TicketStubData | null;
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [paperWidth, setPaperWidth] = useState<'58mm' | '80mm'>('80mm');
  const [boardingQrDataUrl, setBoardingQrDataUrl] = useState<string>('');
  const [vehicleQrDataUrl, setVehicleQrDataUrl] = useState<string>('');

  useEffect(() => {
    setMounted(true);
  }, []);

  useModalLock(open, onClose);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !ticket) return;
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://ddoodle.in';
    const boardingPayload = `${origin}/q/b?c=${encodeURIComponent(ticket.ticketCode)}${
      ticket.boardingOtp ? `&o=${encodeURIComponent(ticket.boardingOtp)}` : ''
    }`;
    let cancelled = false;
    void QRCode.toDataURL(boardingPayload, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 180,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setBoardingQrDataUrl(url);
      })
      .catch(() => {});

    if (ticket.vehicleId) {
      const vehUrl = `${origin}/vehicles/${encodeURIComponent(ticket.vehicleId)}`;
      void QRCode.toDataURL(vehUrl, {
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 140,
        color: { dark: '#0f172a', light: '#ffffff' },
      })
        .then((url) => {
          if (!cancelled) setVehicleQrDataUrl(url);
        })
        .catch(() => {});
    } else {
      setVehicleQrDataUrl('');
    }
    return () => {
      cancelled = true;
    };
  }, [open, ticket]);

  if (!mounted || !ticket) return null;

  const dueAmount =
    ticket.dueInr !== undefined
      ? Math.max(0, ticket.dueInr)
      : Math.max(0, ticket.totalFareInr - ticket.paidInr);

  const displayRoute = (ticket.originDest || ticket.routeName || '').trim() || 'Scheduled Route';
  const rawVehicleTitle = (ticket.vehicleTitle || '').trim();
  const displayReg = (ticket.vehicleRegNo || '').trim();
  const normRoute = displayRoute.toLowerCase().replace(/[^a-z0-9]/g, '');
  const normVeh = rawVehicleTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
  const showVehicleLine = Boolean(displayReg) || (Boolean(rawVehicleTitle) && normVeh !== normRoute);
  const vehicleLabel =
    rawVehicleTitle && displayReg && normVeh !== normRoute
      ? `${rawVehicleTitle} · ${displayReg}`
      : displayReg
        ? rawVehicleTitle && normVeh !== normRoute
          ? `${rawVehicleTitle} · ${displayReg}`
          : `Vehicle: ${displayReg}`
        : rawVehicleTitle;

  const formattedDate = formatStubDate(ticket.travelDate) || 'Date Pending';
  const formattedTime = formatStubTime(ticket.departureTime);
  const formattedReport = formatStubTime(ticket.reportingTime);
  const pageRule =
    paperWidth === '58mm'
      ? '@page { size: 58mm auto; margin: 1.5mm; }'
      : '@page { size: 80mm auto; margin: 2mm; }';

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[116] flex items-end sm:items-center justify-center p-0 sm:p-4"
          data-testid="ticket-stub-print-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Printable Ticket Stub"
        >
          <style>{`
            @media print {
              ${pageRule}
              html, body {
                width: ${paperWidth} !important;
                margin: 0 !important;
                padding: 0 !important;
                background: #ffffff !important;
              }
              body * { visibility: hidden !important; }
              #dd-ticket-stub-printable, #dd-ticket-stub-printable * {
                visibility: visible !important;
              }
              #dd-ticket-stub-printable {
                position: fixed !important;
                left: 0 !important;
                top: 0 !important;
                width: ${paperWidth} !important;
                max-width: ${paperWidth} !important;
                margin: 0 !important;
                padding: ${paperWidth === '58mm' ? '4px' : '8px'} !important;
                border: none !important;
                box-shadow: none !important;
                background: #ffffff !important;
                color: #000000 !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
              }
            }
          `}</style>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-xs"
          />
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            className="relative z-10 flex w-full max-w-md max-h-[90dvh] flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Ticket className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                <h3 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                  Print Ticket Stub
                </h3>
              </div>
              <div className="flex items-center gap-1.5">
                {(['58mm', '80mm'] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setPaperWidth(w)}
                    className={`min-h-[36px] rounded-lg border px-2.5 text-[11px] font-bold cursor-pointer ${
                      paperWidth === w
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                    }`}
                  >
                    {w}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close ticket stub modal"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4 bg-[var(--ps-bg)] flex justify-center">
              <div
                id="dd-ticket-stub-printable"
                data-paper-width={paperWidth}
                style={{ width: paperWidth === '58mm' ? '220px' : '302px' }}
                className="rounded-xl border border-dashed border-slate-400 bg-white p-3.5 text-slate-900 font-mono text-[11px] leading-snug space-y-2 shadow-sm"
              >
                <div className="text-center border-b border-dashed border-slate-400 pb-2">
                  <p className="text-xs font-black tracking-wide uppercase">DD oodle</p>
                  <p className="text-[10px] font-bold">
                    {ticket.counterName || 'Boarding Pass / Ticket Stub'}
                  </p>
                  <p className="text-[10px] mt-0.5 font-semibold">
                    Ref: {ticket.ticketCode}
                  </p>
                </div>

                <div className="space-y-1 border-b border-dashed border-slate-400 pb-2">
                  <p className="font-extrabold text-[12px] leading-tight">
                    Route: {displayRoute}
                  </p>
                  {showVehicleLine && (
                    <p className="text-[10px] font-semibold text-slate-700">
                      {vehicleLabel}
                    </p>
                  )}
                  <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
                    <span>
                      Date: <span className="font-bold">{formattedDate}</span>
                      {formattedTime ? <span className="font-bold"> · {formattedTime}</span> : null}
                    </span>
                  </div>
                  {formattedReport && (
                    <p className="text-[10px] text-slate-700">Report: {formattedReport}</p>
                  )}
                </div>

                <div className="space-y-1 border-b border-dashed border-slate-400 pb-2">
                  {ticket.passengerName && (
                    <p>
                      Passenger: <span className="font-bold">{ticket.passengerName}</span>
                    </p>
                  )}
                  <p>
                    Seats:{' '}
                    <span className="font-black">
                      {ticket.seats.length > 0 ? ticket.seats.join(', ') : 'Open'}
                    </span>
                  </p>
                  {ticket.boardingPoint && (
                    <p>
                      {ticket.pickupMode === 'custom_home' ? 'Home Pickup' : 'Board'}:{' '}
                      {ticket.boardingPoint}
                      {ticket.pickupLandmark ? ` (${ticket.pickupLandmark})` : ''}
                    </p>
                  )}
                  {ticket.droppingPoint && (
                    <p>
                      {ticket.dropoffMode === 'custom_home' ? 'Home Drop' : 'Drop'}:{' '}
                      {ticket.droppingPoint}
                      {ticket.dropoffLandmark ? ` (${ticket.dropoffLandmark})` : ''}
                    </p>
                  )}
                </div>

                <div className="space-y-0.5 border-b border-dashed border-slate-400 pb-2">
                  {ticket.pickupMode === 'custom_home' && (
                    <div className="flex justify-between text-[10px]">
                      <span>Home Pickup</span>
                      <span>
                        {Number(ticket.pickupFeeInr || 0) > 0
                          ? `₹${Number(ticket.pickupFeeInr).toLocaleString('en-IN')}`
                          : 'Free'}
                      </span>
                    </div>
                  )}
                  {ticket.dropoffMode === 'custom_home' && (
                    <div className="flex justify-between text-[10px]">
                      <span>Home Drop</span>
                      <span>
                        {Number(ticket.dropoffFeeInr || 0) > 0
                          ? `₹${Number(ticket.dropoffFeeInr).toLocaleString('en-IN')}`
                          : 'Free'}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Total Fare</span>
                    <span className="font-bold">₹{ticket.totalFareInr.toLocaleString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Paid{ticket.paymentLabel ? ` (${ticket.paymentLabel})` : ''}</span>
                    <span>₹{ticket.paidInr.toLocaleString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between font-black">
                    <span>{dueAmount > 0 ? 'Balance Due' : 'Status'}</span>
                    <span>
                      {dueAmount > 0 ? `₹${dueAmount.toLocaleString('en-IN')}` : 'PAID IN FULL'}
                    </span>
                  </div>
                </div>

                <div className="flex items-start justify-center gap-3 pt-1">
                  {boardingQrDataUrl && (
                    <div className="text-center">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={boardingQrDataUrl}
                        alt="Boarding QR"
                        className="h-24 w-24 mx-auto border border-slate-200 rounded"
                      />
                      <p className="text-[9px] font-bold mt-1">Scan to Board</p>
                    </div>
                  )}
                  {vehicleQrDataUrl && paperWidth === '80mm' && (
                    <div className="text-center">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={vehicleQrDataUrl}
                        alt="Vehicle QR"
                        className="h-24 w-24 mx-auto border border-slate-200 rounded"
                      />
                      <p className="text-[9px] font-bold mt-1">Vehicle Info</p>
                    </div>
                  )}
                </div>

                <p className="text-center text-[9px] text-slate-600 pt-1">
                  Safe journey · Powered by DD oodle
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--ps-border)] px-4 py-3 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                data-testid="print-ticket-stub-btn"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-xs font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))] cursor-pointer"
              >
                <Printer className="h-4 w-4" />
                <span>Print ({paperWidth})</span>
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
