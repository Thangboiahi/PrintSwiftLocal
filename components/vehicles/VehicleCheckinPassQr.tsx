'use client';

import React, { useEffect, useState } from 'react';
import { QrCode } from 'lucide-react';

import { buildScanUrl } from '@/lib/scanner/parse-scan-payload';

const PASS_KINDS = {
  vehicle: { testId: 'vehicle-checkin-pass', show: 'Show this at boarding.', pay: 'at boarding', needsCode: true },
  venue: { testId: 'booking-checkin-pass', show: 'Show this on arrival.', pay: 'at check-in', needsCode: true },
  table: { testId: 'table-checkin-pass', show: 'Show this to the host on arrival.', pay: '', needsCode: false },
} as const;

/**
 * Check-In Pass for a confirmed vehicle, venue / stay or table booking. Encodes `/q/b/<code>?o=<code>`
 * so the owner / desk staff can scan it with the desk scanner. `qrcode` is imported on demand so
 * the /activity bundle only pays for it when a pass is actually shown.
 */
export function VehicleCheckinPassQr({
  bookingCode,
  boardingCode,
  balanceDueInr = 0,
  kind = 'vehicle',
}: {
  bookingCode: string;
  boardingCode: string | null;
  balanceDueInr?: number;
  kind?: keyof typeof PASS_KINDS;
}) {
  const meta = PASS_KINDS[kind];
  const [src, setSrc] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open || (meta.needsCode && !boardingCode)) return;
    let alive = true;
    const url = buildScanUrl(
      { kind: 'booking_pass', bookingCode, otp: boardingCode },
      typeof window !== 'undefined' ? window.location.origin : null
    );
    void import('qrcode').then((mod) =>
      (mod.default ?? mod).toDataURL(url, { margin: 1, width: 360, errorCorrectionLevel: 'M' }).then((d: string) => {
        if (alive) setSrc(d);
      })
    );
    return () => {
      alive = false;
    };
  }, [open, bookingCode, boardingCode, meta.needsCode]);

  if (meta.needsCode && !boardingCode) return null;

  return (
    <div className="rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/5 p-2.5 space-y-2" data-testid={`${meta.testId}-${bookingCode}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-1 text-left text-xs font-extrabold text-[var(--ps-text)] cursor-pointer"
        data-testid={`${meta.testId}-toggle-${bookingCode}`}
      >
        <span className="inline-flex items-center gap-1.5">
          <QrCode className="h-4 w-4 text-[var(--ps-accent)]" /> Check-In Pass
        </span>
        <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">{open ? 'Hide' : 'Show QR'}</span>
      </button>
      {open && (
        <div className="flex flex-col items-center gap-2 pb-1">
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={src}
              alt={`Check-in QR for ${bookingCode}`}
              width={200}
              height={200}
              className="h-[200px] w-[200px] rounded-lg bg-white p-1.5"
              data-testid={`${meta.testId}-img-${bookingCode}`}
            />
          ) : (
            <div className="h-[200px] w-[200px] rounded-lg dd-shimmer" />
          )}
          <p className="text-center text-[11px] text-[var(--ps-text-muted)]">
            {meta.show} Code{' '}
            <span className="font-mono font-bold text-[var(--ps-text)]">{boardingCode || bookingCode}</span>
            {balanceDueInr > 0 && (
              <>
                {' '}· Pay <strong className="text-amber-700 dark:text-amber-300">₹{balanceDueInr.toLocaleString('en-IN')}</strong> {meta.pay}
              </>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

export default VehicleCheckinPassQr;
