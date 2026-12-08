'use client';

import React, { useEffect, useState } from 'react';
import { Edit3, Layers, Package } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { toast } from '@/components/ui/ToastProvider';
import { FormModal } from '@/components/ui/FormModal';
import { DEFAULT_SHOP_PUBLISH_LIMIT } from '@/lib/marketplace/inventory';

/**
 * v28b / v29d — /admin → Monetization & Billing → Subscription Plans:
 * Compact preview-first card for `platform_settings.shop_inventory_defaults`.
 * Displays live 1× Publish Limit (L) and 2× Inventory Vault Cap (2L), with
 * editing moved into a `useModalLock`-protected `<FormModal />`.
 */
export function ShopInventoryDefaultsCard() {
  const [savedLimit, setSavedLimit] = useState<number>(DEFAULT_SHOP_PUBLISH_LIMIT);
  const [isLoading, setIsLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [draftValue, setDraftValue] = useState<string>(
    String(DEFAULT_SHOP_PUBLISH_LIMIT)
  );
  const [touched, setTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      queueMicrotask(() => setIsLoading(false));
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const { data } = await supabase
          .from('platform_settings')
          .select('value')
          .eq('key', 'shop_inventory_defaults')
          .maybeSingle();
        const raw = Number(
          (data?.value as { default_publish_limit?: number } | null)
            ?.default_publish_limit
        );
        if (alive && Number.isFinite(raw) && raw > 0) {
          setSavedLimit(raw);
          setDraftValue(String(raw));
        }
      } finally {
        if (alive) setIsLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const openModal = () => {
    setDraftValue(String(savedLimit));
    setTouched(false);
    setSubmitAttempted(false);
    setModalOpen(true);
  };

  const parsedDraft = Number(draftValue);
  const validationError =
    !Number.isInteger(parsedDraft) || parsedDraft < 1 || parsedDraft > 9999
      ? 'Enter a whole number from 1 to 9999.'
      : null;
  const isDirty = draftValue.trim() !== String(savedLimit);

  const handleSave = async () => {
    setSubmitAttempted(true);
    if (validationError) return;
    setBusy(true);
    try {
      const { error: writeErr } = await guardWrite(
        supabase
          .from('platform_settings')
          .upsert(
            {
              key: 'shop_inventory_defaults',
              value: { default_publish_limit: parsedDraft },
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'key' }
          )
          .select('key'),
        'Shop inventory defaults'
      );
      if (writeErr) throw writeErr;
      setSavedLimit(parsedDraft);
      setModalOpen(false);
      toast.success(
        `Default shop publish limit set to ${parsedDraft} (inventory vault ${parsedDraft * 2}).`
      );
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  const previewDraftLimit =
    Number.isInteger(parsedDraft) && parsedDraft >= 1 && parsedDraft <= 9999
      ? parsedDraft
      : savedLimit;

  return (
    <>
      <div
        data-testid="shop-inventory-defaults-card"
        className="flex h-full flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5"
      >
        <div className="space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)]">
                <Package className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-[var(--ps-text)] leading-tight">
                  Default Shop Limit
                </p>
                <p className="text-[10.5px] text-[var(--ps-text-muted)] truncate">
                  Global fallback product limit
                </p>
              </div>
            </div>
          </div>

          <p className="text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
            Fallback cap when a plan leaves &ldquo;Max Published Products&rdquo;
            unset. Vault storage is always <strong>2×</strong> the publish limit.
          </p>

          {isLoading ? (
            <div className="grid grid-cols-2 gap-2">
              <div className="dd-shimmer h-14 rounded-xl" />
              <div className="dd-shimmer h-14 rounded-xl" />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  1× Publish
                </div>
                <div className="mt-0.5 text-lg font-extrabold tabular-nums text-[var(--ps-text)]">
                  {savedLimit}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2">
                <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  <Layers className="h-3 w-3 text-[var(--ps-accent)]" />
                  <span>2× Vault</span>
                </div>
                <div className="mt-0.5 text-lg font-extrabold tabular-nums text-[var(--ps-accent)]">
                  {savedLimit * 2}
                </div>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          data-testid="edit-shop-inventory-defaults-btn"
          onClick={openModal}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
        >
          <Edit3 className="h-3.5 w-3.5" />
          <span>Edit Default Limit</span>
        </button>
      </div>

      <FormModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Edit Default Shop Publish Limit"
        subtitle="Sets the default number of active products a shop can publish when its plan does not specify a custom limit."
        isDirty={isDirty}
        isValid={!validationError}
        validationSummary={validationError ? [validationError] : []}
        onSubmitAttempt={() => setSubmitAttempted(true)}
        confirmSubmitTitle="Update Default Shop Limit?"
        confirmSubmitDescription={`Set fallback 1× Publish Limit to ${previewDraftLimit} items and 2× Inventory Vault cap to ${previewDraftLimit * 2} items for shops without a plan-specific limit.`}
        maxWidthClassName="max-w-md"
        onSubmit={handleSave}
        isSubmitting={busy}
        submitLabel="Save Default Limit"
        hints={[
          '1× Published vs 2× Vault: Shops can publish up to L items publicly and store up to 2L items total in their Inventory Vault.',
          'Plan Precedence: If a subscription plan sets Max Marketplace Items, the plan limit takes precedence over this fallback.',
        ]}
      >
        <div className="space-y-4">
          <div>
            <label
              htmlFor="shop-default-publish-limit-input"
              className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]"
            >
              Default Active Products per Shop *
            </label>
            <input
              id="shop-default-publish-limit-input"
              type="number"
              min={1}
              max={9999}
              step={1}
              value={draftValue}
              onChange={(e) => {
                setDraftValue(e.target.value);
                setTouched(true);
              }}
              onBlur={() => setTouched(true)}
              aria-label="Default shop publish limit"
              className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-sm font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
            />
            {(touched || submitAttempted) && validationError ? (
              <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
                {validationError}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                Public Storefront (1×)
              </div>
              <div className="mt-0.5 text-base font-extrabold tabular-nums text-[var(--ps-text)]">
                {previewDraftLimit} items
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                Inventory Vault (2×)
              </div>
              <div className="mt-0.5 text-base font-extrabold tabular-nums text-[var(--ps-accent)]">
                {previewDraftLimit * 2} items
              </div>
            </div>
          </div>
        </div>
      </FormModal>
    </>
  );
}

export default ShopInventoryDefaultsCard;
