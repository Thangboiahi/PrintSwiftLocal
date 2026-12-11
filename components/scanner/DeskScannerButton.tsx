'use client';

import React, { useCallback, useState } from 'react';
import { Lock, ScanLine, Ticket } from 'lucide-react';

import { LazyUniversalScannerModal, type ScanFeedback, type ScannerMode } from '@/components/scanner/LazyUniversalScannerModal';
import { verifyEventTicket, verifyIntentAtDesk } from '@/lib/scanner/desk-actions';
import type { ParsedScan, ScanIntentKind } from '@/lib/scanner/parse-scan-payload';

export interface DeskScannerButtonProps {
  label?: string;
  mode?: ScannerMode;
  accept?: ScanIntentKind[];
  /** Plan lacks `qr_checkin_gate`: button links to /pricing instead. */
  locked?: boolean;
  testId?: string;
  variant?: 'solid' | 'outline';
  className?: string;
  /** Optional custom handler; defaults to the shared pass verifier. */
  onScan?: (scan: ParsedScan) => Promise<ScanFeedback | void> | ScanFeedback | void;
}

const DEFAULT_ACCEPT: ScanIntentKind[] = ['booking_pass', 'event_ticket', 'site_visit', 'order_pass'];

/** One-tap pass scanner for any desk (owner, staff, hub, admin). */
export function DeskScannerButton({
  label = 'Scan pass',
  mode = 'continuous',
  accept = DEFAULT_ACCEPT,
  locked = false,
  testId = 'desk-scan-btn',
  variant = 'outline',
  className = '',
  onScan,
}: DeskScannerButtonProps) {
  const [open, setOpen] = useState(false);

  const handleScan = useCallback(
    async (scan: ParsedScan): Promise<ScanFeedback> => {
      if (onScan) {
        const custom = await onScan(scan);
        if (custom) return custom;
      }
      // At the event gate every pass is treated as a ticket (one admission each).
      if (mode === 'event_gate' && scan.intent.kind === 'booking_pass') {
        return verifyEventTicket(scan.intent.bookingCode, scan.intent.otp);
      }
      const fb = await verifyIntentAtDesk(scan.intent);
      if (!fb) return { tone: 'warning', title: 'Not a DD oodle pass', detail: scan.raw.slice(0, 60) };
      // v40-SIM1: balance due at boarding → one tap to mark it collected and check in.
      if (fb.data?.code === 'balance_due') {
        return {
          ...fb,
          action: {
            label: 'Cash/UPI Collected → Check In',
            testId: 'scanner-collect-checkin-btn',
            run: async () =>
              (await verifyIntentAtDesk(scan.intent, { collectBalance: true })) ?? { tone: 'error', title: 'Check-in failed' },
          },
        };
      }
      return fb;
    },
    [onScan, mode]
  );

  const base =
    variant === 'solid'
      ? 'bg-[var(--btn-primary-bg,var(--ps-accent))] text-[var(--btn-primary-fg,var(--ps-accent-fg))]'
      : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]';
  const Icon = locked ? Lock : mode === 'event_gate' ? Ticket : ScanLine;

  return (
    <>
      <button
        type="button"
        onClick={() => (locked ? window.location.assign('/pricing') : setOpen(true))}
        data-testid={testId}
        data-locked={locked ? 'true' : 'false'}
        title={locked ? 'QR Check-in & Event Gate is on paid plans' : undefined}
        className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold cursor-pointer ${base} ${className}`}
      >
        <Icon className="h-4 w-4" />
        <span>{label}</span>
      </button>
      <LazyUniversalScannerModal
        open={open}
        onClose={() => setOpen(false)}
        mode={mode}
        accept={accept}
        title={mode === 'event_gate' ? 'Event gate' : label}
        hint={mode === 'event_gate' ? 'Green = admit · red = refuse · each ticket works once' : 'Guest passes, tickets, visit & pickup QRs'}
        onScan={handleScan}
        manualPlaceholder="Booking code, e.g. BK-7F3A"
        testId={`${testId}-scanner`}
      />
    </>
  );
}

export default DeskScannerButton;
