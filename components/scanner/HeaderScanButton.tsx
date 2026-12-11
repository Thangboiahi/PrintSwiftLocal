'use client';

import React, { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ScanLine } from 'lucide-react';

import { LazyUniversalScannerModal, type ScanFeedback } from '@/components/scanner/LazyUniversalScannerModal';
import type { ParsedScan } from '@/lib/scanner/parse-scan-payload';

/**
 * Header scan icon (v40-S1). Only a button + a next/dynamic shell ship in the
 * public bundle; the scanner modal and zxing decoder load on first tap.
 */
export function HeaderScanButton({ className = '' }: { className?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const onScan = useCallback(
    (scan: ParsedScan): ScanFeedback => {
      const { intent } = scan;
      if (scan.appPath) {
        window.setTimeout(() => router.push(scan.appPath as string), 350);
        return { tone: 'success', title: 'Opening…', detail: scan.appPath };
      }
      switch (intent.kind) {
        case 'upi':
          return {
            tone: 'warning',
            title: 'UPI payment QR',
            detail: `Pay ${intent.payeeName || intent.payeeVpa || "the payee"} from your UPI app. DD oodle never collects money from a scanned QR.`,
            keepOpen: true,
          };
        case 'product_barcode':
          window.setTimeout(() => router.push(`/explore?q=${encodeURIComponent(intent.value)}`), 350);
          return { tone: 'success', title: 'Searching DD oodle', detail: intent.value };
        case 'external_url':
          return { tone: 'warning', title: 'Link outside DD oodle', detail: intent.url, keepOpen: true };
        default:
          return { tone: 'warning', title: 'Not a DD oodle code', detail: scan.raw.slice(0, 80), keepOpen: true };
      }
    },
    [router]
  );

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Scan a QR code"
        title="Scan a QR code"
        data-testid="header-scan-btn"
        className={`inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer ${className}`}
      >
        <ScanLine className="h-5 w-5" />
      </button>
      <LazyUniversalScannerModal open={open} onClose={() => setOpen(false)} onScan={onScan} mode="single" title="Scan any DD oodle QR" testId="header-scanner" />
    </>
  );
}

export default HeaderScanButton;
