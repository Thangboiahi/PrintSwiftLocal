'use client';

import React, { useEffect, useState } from 'react';
import { Package, Save } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { toast } from '@/components/ui/ToastProvider';
import { DEFAULT_SHOP_PUBLISH_LIMIT } from '@/lib/marketplace/inventory';

/**
 * v28b — /admin → Plans: default shop publish limit (L).
 * Used by `get_listing_product_publish_limit()` whenever a listing's plan does not
 * set `max_marketplace_items`. Inventory vault capacity is always 2 × L.
 * Stored in `platform_settings.shop_inventory_defaults`.
 */
export function ShopInventoryDefaultsCard() {
  const [value, setValue] = useState(String(DEFAULT_SHOP_PUBLISH_LIMIT));
  const [saved, setSaved] = useState(String(DEFAULT_SHOP_PUBLISH_LIMIT));
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let alive = true;
    void (async () => {
      const { data } = await supabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'shop_inventory_defaults')
        .maybeSingle();
      const raw = Number((data?.value as { default_publish_limit?: number } | null)?.default_publish_limit);
      if (alive && Number.isFinite(raw) && raw > 0) {
        setValue(String(raw));
        setSaved(String(raw));
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const n = Number(value);
  const error = !Number.isInteger(n) || n < 1 || n > 9999 ? 'Enter a whole number from 1 to 9999.' : null;

  const handleSave = async () => {
    if (error) {
      setTouched(true);
      return;
    }
    setBusy(true);
    try {
      const { error: writeErr } = await guardWrite(
        supabase
          .from('platform_settings')
          .upsert(
            {
              key: 'shop_inventory_defaults',
              value: { default_publish_limit: n },
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'key' }
          )
          .select('key'),
        'Shop inventory defaults'
      );
      if (writeErr) throw writeErr;
      setSaved(String(n));
      toast.success(`Default shop publish limit set to ${n} (inventory vault ${n * 2}).`);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="shop-inventory-defaults-card"
      className="flex flex-col gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:flex-row sm:items-end sm:justify-between"
    >
      <div className="flex items-start gap-2">
        <Package className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
        <div>
          <p className="text-sm font-bold text-[var(--ps-text)]">Default Shop Publish Limit</p>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Applies when a plan leaves “Max Published Products” unset. Shops can keep 2× this many items in their
            Inventory Vault.
          </p>
        </div>
      </div>
      <div className="flex items-start gap-2">
        <div>
          <input
            type="number"
            min={1}
            max={9999}
            step={1}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onBlur={() => setTouched(true)}
            aria-label="Default shop publish limit"
            className="h-11 w-28 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
          />
          {touched && error && <p className="mt-1 text-[11px] text-rose-600">{error}</p>}
        </div>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={busy || value === saved}
          className="inline-flex h-11 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] disabled:opacity-50 cursor-pointer"
        >
          <Save className="h-3.5 w-3.5" />
          Save
        </button>
      </div>
    </div>
  );
}

export default ShopInventoryDefaultsCard;
