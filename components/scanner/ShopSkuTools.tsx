'use client';

/**
 * v40-S1b shop SKU tools (`inventory_sku_scan`):
 *  - <SkuScanButton />: camera / gallery scan that fills a product SKU field.
 *  - <ShopSkuQuickCheck />: scan → live price, Published/Vault state, +1/+5/+10 stock.
 * Plans without the entitlement get a locked pill that links to /pricing.
 */

import React, { useState } from 'react';
import Link from 'next/link';
import { Lock, ScanLine, X } from 'lucide-react';

import { LazyUniversalScannerModal, type ScanFeedback } from '@/components/scanner/LazyUniversalScannerModal';
import type { ParsedScan } from '@/lib/scanner/parse-scan-payload';
import { useScannerEntitlements } from '@/lib/scanner/use-scanner-entitlements';
import { supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

const PILL =
  'inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold hover:bg-[var(--ps-surface-alt)] cursor-pointer';

function scannedCode(scan: ParsedScan): string {
  return (scan.intent.kind === 'product_barcode' ? scan.intent.value : scan.raw).trim();
}

function LockedPill({ label, testId }: { label: string; testId: string }) {
  return (
    <Link href="/pricing" data-testid={testId} title="SKU barcode scanning is on higher plans" className={`${PILL} text-[var(--ps-text-muted)]`}>
      <Lock className="h-4 w-4" />
      <span>{label} · Upgrade</span>
    </Link>
  );
}

interface GateProps {
  ownerId: string | null | undefined;
  listingId: string;
  isSuperAdmin?: boolean;
}

export function SkuScanButton({
  ownerId,
  listingId,
  isSuperAdmin = false,
  onValue,
}: GateProps & { onValue: (sku: string) => void }) {
  const { isLoading, inventorySkuScan } = useScannerEntitlements(ownerId, listingId, isSuperAdmin);
  const [open, setOpen] = useState(false);

  if (isLoading) return <span className="dd-shimmer h-11 w-24 shrink-0 rounded-xl" aria-hidden="true" />;
  if (!inventorySkuScan) return <LockedPill label="Scan" testId="sku-field-scan-locked" />;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid="sku-field-scan-btn" className={PILL}>
        <ScanLine className="h-4 w-4 text-[var(--ps-accent)]" />
        <span>Scan SKU</span>
      </button>
      <LazyUniversalScannerModal
        open={open}
        onClose={() => setOpen(false)}
        mode="single"
        title="Scan product barcode"
        hint="EAN-13 / UPC / Code-128 fills the SKU field"
        accept={['product_barcode', 'text']}
        onScan={(scan): ScanFeedback => {
          const code = scannedCode(scan);
          onValue(code);
          return { tone: 'success', title: 'SKU captured', detail: code };
        }}
        manualPlaceholder="SKU or barcode"
        testId="sku-field-scanner"
      />
    </>
  );
}

interface SkuProductRow {
  id: string;
  title: string;
  sku: string | null;
  price: number;
  unit_label: string | null;
  is_published: boolean | null;
  is_active: boolean | null;
  stock_quantity: number | null;
  track_inventory: boolean | null;
}

const SKU_COLUMNS = 'id, title, sku, price, unit_label, is_published, is_active, stock_quantity, track_inventory';

export function ShopSkuQuickCheck({
  ownerId,
  listingId,
  isSuperAdmin = false,
  onStockChanged,
}: GateProps & { onStockChanged?: (productId: string, stock: number) => void }) {
  const { isLoading, inventorySkuScan } = useScannerEntitlements(ownerId, listingId, isSuperAdmin);
  const [open, setOpen] = useState(false);
  const [hit, setHit] = useState<{ listingId: string; product: SkuProductRow } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A card from a previously selected shop must not survive a listing switch.
  const product = hit && hit.listingId === listingId ? hit.product : null;

  if (isLoading) return <span className="dd-shimmer block h-11 w-52 rounded-xl" aria-hidden="true" />;
  if (!inventorySkuScan) return <LockedPill label="Quick Stock / Price Check" testId="sku-quick-check-locked" />;

  const lookup = async (scan: ParsedScan): Promise<ScanFeedback> => {
    const code = scannedCode(scan);
    setError(null);
    const { data, error: readError } = await supabase
      .from('marketplace_products')
      .select(SKU_COLUMNS)
      .eq('listing_id', listingId)
      .ilike('sku', code.replace(/[\\%_]/g, '\\$&'))
      .limit(1)
      .maybeSingle();
    if (readError) return { tone: 'error', title: 'Lookup failed', detail: readError.message };
    if (!data) {
      setHit(null);
      return { tone: 'error', title: 'Unknown SKU', detail: `${code} is not in this catalogue.` };
    }
    const row = data as SkuProductRow;
    setHit({ listingId, product: row });
    return { tone: 'success', title: row.title, detail: `SKU ${row.sku}` };
  };

  const addStock = async (delta: number) => {
    if (!product || busy) return;
    setBusy(true);
    setError(null);
    // Re-read first: the till or another operator may have moved stock since the scan.
    const fresh = await supabase.from('marketplace_products').select('stock_quantity').eq('id', product.id).maybeSingle();
    if (fresh.error || !fresh.data) {
      setError(fresh.error?.message || 'Product no longer exists.');
      setBusy(false);
      return;
    }
    const next = Math.max(0, Number(fresh.data.stock_quantity ?? 0)) + delta;
    const { error: writeError } = await guardWrite(
      supabase
        .from('marketplace_products')
        .update({ stock_quantity: next, track_inventory: true, in_stock: next > 0 })
        .eq('id', product.id)
        .select(),
      'Marketplace products'
    );
    if (writeError) {
      setError(writeError.message || 'Stock update failed.');
    } else {
      setHit({ listingId, product: { ...product, stock_quantity: next, track_inventory: true } });
      onStockChanged?.(product.id, next);
    }
    setBusy(false);
  };

  const published = product ? product.is_published !== false && product.is_active !== false : false;

  return (
    <div className="space-y-2">
      <button type="button" onClick={() => setOpen(true)} data-testid="sku-quick-check-btn" className={PILL}>
        <ScanLine className="h-4 w-4 text-[var(--ps-accent)]" />
        <span>Quick Stock / Price Check</span>
      </button>

      {product && (
        <div data-testid="sku-quick-card" className="max-w-md space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="break-words text-sm font-extrabold text-[var(--ps-text)]">{product.title}</p>
              <p className="font-mono text-[11px] text-[var(--ps-text-muted)]">SKU {product.sku}</p>
            </div>
            <button
              type="button"
              onClick={() => setHit(null)}
              aria-label="Close stock card"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span data-testid="sku-quick-price" className="font-mono text-base font-extrabold text-[var(--ps-text)]">
              ₹{Number(product.price).toLocaleString('en-IN')}
            </span>
            {product.unit_label && <span className="text-[var(--ps-text-muted)]">/ {product.unit_label}</span>}
            <span
              data-testid="sku-quick-status"
              className={`rounded-lg border px-2 py-0.5 font-bold ${
                published
                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300'
              }`}
            >
              {published ? 'Published' : 'Vault'}
            </span>
            <span data-testid="sku-quick-stock" className="font-bold text-[var(--ps-text)]">
              {product.track_inventory ? `Stock: ${Number(product.stock_quantity ?? 0)}` : 'Stock not tracked'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[1, 5, 10].map((delta) => (
              <button
                key={delta}
                type="button"
                disabled={busy}
                onClick={() => void addStock(delta)}
                data-testid={`sku-quick-add-${delta}`}
                className={`${PILL} text-[var(--ps-text)] disabled:opacity-50`}
              >
                +{delta}
              </button>
            ))}
          </div>
          {error && <p className="text-xs font-semibold text-rose-600 dark:text-rose-300">{error}</p>}
        </div>
      )}

      <LazyUniversalScannerModal
        open={open}
        onClose={() => setOpen(false)}
        mode="single"
        title="Quick stock / price check"
        hint="Scan the product barcode"
        accept={['product_barcode', 'text']}
        onScan={lookup}
        manualPlaceholder="SKU or barcode"
        testId="sku-quick-scanner"
      />
    </div>
  );
}
