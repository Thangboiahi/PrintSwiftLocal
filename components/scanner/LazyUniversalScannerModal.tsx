'use client';

import dynamic from 'next/dynamic';

import type { UniversalScannerModalProps } from '@/components/scanner/UniversalScannerModal';

export type { ScanFeedback, ScannerMode, UniversalScannerModalProps } from '@/components/scanner/UniversalScannerModal';

const UniversalScannerModal = dynamic(() => import('@/components/scanner/UniversalScannerModal'), {
  ssr: false,
  loading: () => null,
});

/**
 * Bundle-isolated scanner: the modal and the zxing decoder are only fetched the
 * first time a scanner is opened, so `/` and `/explore` ship 0 KB of scanner code.
 */
export function LazyUniversalScannerModal(props: UniversalScannerModalProps) {
  if (!props.open) return null;
  return <UniversalScannerModal {...props} />;
}

export default LazyUniversalScannerModal;
