'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  Edit3,
  Globe,
  Loader2,
  Percent,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Ticket,
  Trash2,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { FormModal } from '@/components/ui/FormModal';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import type { PromoCodeRecord } from '@/lib/config/types';

export interface PromoCodesManagerProps {
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

type PromoStatus = 'active' | 'scheduled' | 'expired' | 'inactive';
type PromoStatusFilter = 'all' | PromoStatus;

interface HubSummary {
  id: string;
  name: string;
  slug: string;
}

interface PromoDraft {
  id: string | null;
  code: string;
  description: string;
  discount_type: 'flat' | 'percent';
  discount_value: string;
  max_discount_inr: string;
  min_order_inr: string;
  applies_to: string[];
  max_uses: string;
  starts_at: string;
  expires_at: string;
  is_global: boolean;
  target_hub_ids: string[];
  is_active: boolean;
}

const PROMO_MODULES: Array<{ id: string; label: string }> = [
  { id: 'pick_n_drop', label: 'Pick N Drop' },
  { id: 'vehicle_booking', label: 'Vehicle Booking' },
  { id: 'bulletin_subscription', label: 'Bulletin Plan' },
  { id: 'bulletin_post_pass', label: 'Single Post Pass' },
  { id: 'print_order', label: 'Print Order' },
  { id: 'print_pro_subscription', label: 'Print Pro Plan' },
  { id: 'resource_booking', label: 'Venue & Stay Booking' },
  { id: 'booking_pro_subscription', label: 'Booking Pro Plan' },
  { id: 'stay_pro_subscription', label: 'Stay Pro Plan' },
  { id: 'shop_order', label: 'Shop Order' },
  { id: 'restaurant_order', label: 'Food Order' },
  { id: 'catalogue_pro_subscription', label: 'Catalogue Pro Plan' },
  { id: 'restaurant_pro_subscription', label: 'Restaurant Pro Plan' },
  { id: 'real_estate_boost_30d', label: 'Property Boost (30d)' },
  { id: 'agent_pro_subscription', label: 'Agent Pro Plan' },
];

const MODULE_LABEL_BY_ID: Record<string, string> = Object.fromEntries(
  PROMO_MODULES.map((m) => [m.id, m.label])
);

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDatetimeLocalToIso(localValue: string): string | null {
  if (!localValue.trim()) return null;
  const date = new Date(localValue);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function computePromoStatus(promo: PromoCodeRecord, nowMs: number): PromoStatus {
  if (!promo.is_active) return 'inactive';
  if (promo.expires_at) {
    const exp = new Date(promo.expires_at).getTime();
    if (!Number.isNaN(exp) && exp < nowMs) return 'expired';
  }
  if (promo.starts_at) {
    const start = new Date(promo.starts_at).getTime();
    if (!Number.isNaN(start) && start > nowMs) return 'scheduled';
  }
  return 'active';
}

function createEmptyDraft(): PromoDraft {
  return {
    id: null,
    code: '',
    description: '',
    discount_type: 'percent',
    discount_value: '15',
    max_discount_inr: '100',
    min_order_inr: '0',
    applies_to: ['pick_n_drop', 'vehicle_booking', 'print_order'],
    max_uses: '',
    starts_at: '',
    expires_at: '',
    is_global: true,
    target_hub_ids: [],
    is_active: true,
  };
}

function PromoSkeleton() {
  return (
    <div
      className="grid grid-cols-1 gap-3 md:grid-cols-2"
      aria-busy="true"
      aria-label="Loading promo codes"
    >
      {[1, 2, 3, 4].map((i) => (
        <div
          key={i}
          className="dd-shimmer h-48 w-full rounded-2xl border border-[var(--ps-border)]"
        />
      ))}
    </div>
  );
}

export function PromoCodesManager({ onNotice }: PromoCodesManagerProps) {
  const { confirm, dialog } = useConfirmDialogState();

  const [promos, setPromos] = useState<PromoCodeRecord[]>([]);
  const [hubs, setHubs] = useState<HubSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<PromoStatusFilter>('all');

  // Create / Edit Modal
  const [draft, setDraft] = useState<PromoDraft | null>(null);
  const [originalSnapshot, setOriginalSnapshot] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      if (onNotice) {
        onNotice({ type, text });
      } else if (type === 'success') {
        toast.success(text);
      } else if (type === 'error') {
        toast.error(text);
      } else {
        toast.info(text);
      }
    },
    [onNotice]
  );

  const loadData = useCallback(async () => {
    setIsLoading(true);
    if (!isSupabaseConfigured()) {
      setPromos([]);
      setIsLoading(false);
      return;
    }
    try {
      const [promoRes, hubRes] = await Promise.all([
        supabase
          .from('promo_codes')
          .select('*')
          .order('created_at', { ascending: false }),
        supabase
          .from('service_hubs')
          .select('id, name, slug')
          .order('name', { ascending: true }),
      ]);

      if (promoRes.error) throw new Error(promoRes.error.message);
      setPromos((promoRes.data || []) as PromoCodeRecord[]);
      if (!hubRes.error && Array.isArray(hubRes.data)) {
        setHubs(hubRes.data as HubSummary[]);
      }
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to load promo codes.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadData();
    });
  }, [loadData]);

  const nowMs = Date.now();

  const filteredPromos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return promos.filter((p) => {
      const status = computePromoStatus(p, nowMs);
      if (statusFilter !== 'all' && status !== statusFilter) return false;
      if (!q) return true;
      const hay = [
        p.code,
        p.description || '',
        ...(p.applies_to || []).map((id) => MODULE_LABEL_BY_ID[id] || id),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [promos, searchQuery, statusFilter, nowMs]);

  const statusCounts = useMemo(() => {
    const counts: Record<PromoStatus, number> = {
      active: 0,
      scheduled: 0,
      expired: 0,
      inactive: 0,
    };
    for (const p of promos) {
      counts[computePromoStatus(p, nowMs)] += 1;
    }
    return counts;
  }, [promos, nowMs]);

  const openCreateModal = () => {
    const next = createEmptyDraft();
    setDraft(next);
    setOriginalSnapshot(JSON.stringify(next));
    setTouched({});
    setSubmitAttempted(false);
  };

  const openEditModal = (promo: PromoCodeRecord) => {
    const next: PromoDraft = {
      id: promo.id,
      code: promo.code,
      description: promo.description || '',
      discount_type: promo.discount_type === 'flat' ? 'flat' : 'percent',
      discount_value: String(promo.discount_value ?? 0),
      max_discount_inr:
        promo.max_discount_inr !== null && promo.max_discount_inr !== undefined
          ? String(promo.max_discount_inr)
          : '',
      min_order_inr: String(promo.min_order_inr ?? 0),
      applies_to: Array.isArray(promo.applies_to) ? [...promo.applies_to] : [],
      max_uses:
        promo.max_uses !== null && promo.max_uses !== undefined
          ? String(promo.max_uses)
          : '',
      starts_at: toDatetimeLocalValue(promo.starts_at),
      expires_at: toDatetimeLocalValue(promo.expires_at),
      is_global: promo.is_global !== false,
      target_hub_ids: Array.isArray(promo.target_hub_ids)
        ? [...promo.target_hub_ids]
        : [],
      is_active: promo.is_active !== false,
    };
    setDraft(next);
    setOriginalSnapshot(JSON.stringify(next));
    setTouched({});
    setSubmitAttempted(false);
  };

  const draftErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!draft) return errs;
    const cleanCode = draft.code.trim().toUpperCase();
    if (!cleanCode || cleanCode.length < 3) {
      errs.code = 'Promo code must be at least 3 characters.';
    } else if (!/^[A-Z0-9_-]+$/.test(cleanCode)) {
      errs.code = 'Use only uppercase letters, numbers, hyphens, or underscores.';
    } else if (
      promos.some(
        (p) => p.code.toUpperCase() === cleanCode && p.id !== draft.id
      )
    ) {
      errs.code = `Promo code "${cleanCode}" already exists.`;
    }

    const val = Number(draft.discount_value);
    if (!Number.isFinite(val) || val <= 0) {
      errs.discount_value = 'Discount value must be greater than 0.';
    } else if (draft.discount_type === 'percent' && val > 100) {
      errs.discount_value = 'Percentage discount cannot exceed 100%.';
    }

    if (draft.applies_to.length === 0) {
      errs.applies_to = 'Select at least one applicable service/module.';
    }

    if (draft.starts_at && draft.expires_at) {
      const s = new Date(draft.starts_at).getTime();
      const e = new Date(draft.expires_at).getTime();
      if (!Number.isNaN(s) && !Number.isNaN(e) && e <= s) {
        errs.expires_at = 'Expiry date must be later than start date.';
      }
    }

    if (!draft.is_global && draft.target_hub_ids.length === 0) {
      errs.target_hub_ids = 'Select at least one hub or mark promo as Global.';
    }
    return errs;
  }, [draft, promos]);

  const draftErrorList = useMemo(
    () => Object.values(draftErrors),
    [draftErrors]
  );

  const isDraftDirty = useMemo(
    () => (draft ? JSON.stringify(draft) !== originalSnapshot : false),
    [draft, originalSnapshot]
  );

  const handleCopyCode = async (promo: PromoCodeRecord) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(promo.code);
      }
      setCopiedId(promo.id);
      toast.success(`Copied promo code "${promo.code}".`);
      setTimeout(() => {
        setCopiedId((curr) => (curr === promo.id ? null : curr));
      }, 1500);
    } catch {
      toast.info(`Promo code: ${promo.code}`);
    }
  };

  const handleToggleActive = async (promo: PromoCodeRecord) => {
    const nextActive = !promo.is_active;
    setBusyKey(`toggle:${promo.id}`);
    const prev = promos;
    setPromos((curr) =>
      curr.map((p) => (p.id === promo.id ? { ...p, is_active: nextActive } : p))
    );
    try {
      const { error } = await guardWrite(
        supabase
          .from('promo_codes')
          .update({ is_active: nextActive })
          .eq('id', promo.id)
          .select('id'),
        `Toggle promo "${promo.code}"`
      );
      if (error) throw new Error(error.message);
      notify(
        'success',
        `Promo "${promo.code}" is now ${nextActive ? 'active' : 'inactive'}.`
      );
    } catch (err) {
      setPromos(prev);
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to toggle promo status.'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveDraft = async () => {
    if (!draft) return;
    setSubmitAttempted(true);
    if (draftErrorList.length > 0) return;

    const cleanCode = draft.code.trim().toUpperCase();
    const payload: Record<string, unknown> = {
      code: cleanCode,
      description: draft.description.trim() || null,
      discount_type: draft.discount_type,
      discount_value: Math.round(Number(draft.discount_value) * 100) / 100,
      max_discount_inr:
        draft.discount_type === 'percent' && draft.max_discount_inr.trim()
          ? Math.max(0, Math.round(Number(draft.max_discount_inr)))
          : null,
      min_order_inr: Math.max(0, Math.round(Number(draft.min_order_inr) || 0)),
      applies_to: draft.applies_to,
      max_uses: draft.max_uses.trim()
        ? Math.max(1, Math.round(Number(draft.max_uses)))
        : null,
      starts_at:
        fromDatetimeLocalToIso(draft.starts_at) || new Date().toISOString(),
      expires_at: fromDatetimeLocalToIso(draft.expires_at),
      is_global: draft.is_global,
      target_hub_ids: draft.is_global ? [] : draft.target_hub_ids,
      is_active: draft.is_active,
    };

    setBusyKey(draft.id ? `save:${draft.id}` : 'save:new');
    try {
      if (draft.id) {
        let { error } = await guardWrite(
          supabase
            .from('promo_codes')
            .update(payload)
            .eq('id', draft.id)
            .select('id'),
          `Update promo "${cleanCode}"`
        );
        if (error && /(is_global|target_hub_ids)/i.test(error.message)) {
          delete payload.is_global;
          delete payload.target_hub_ids;
          const retry = await guardWrite(
            supabase
              .from('promo_codes')
              .update(payload)
              .eq('id', draft.id)
              .select('id'),
            `Update promo "${cleanCode}"`
          );
          error = retry.error;
        }
        if (error) throw new Error(error.message);
        notify('success', `Updated promo code "${cleanCode}".`);
      } else {
        let { error } = await guardWrite(
          supabase.from('promo_codes').insert(payload).select('id'),
          `Create promo "${cleanCode}"`
        );
        if (error && /(is_global|target_hub_ids)/i.test(error.message)) {
          delete payload.is_global;
          delete payload.target_hub_ids;
          const retry = await guardWrite(
            supabase.from('promo_codes').insert(payload).select('id'),
            `Create promo "${cleanCode}"`
          );
          error = retry.error;
        }
        if (error) throw new Error(error.message);
        notify('success', `Created promo code "${cleanCode}".`);
      }

      setDraft(null);
      await loadData();
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to save promo code.'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeletePromo = async (promo: PromoCodeRecord) => {
    const ok = await confirm({
      title: `Delete Promo Code "${promo.code}"?`,
      description:
        'Permanently deletes this promo code. Existing completed payment intents keep their recorded discount amount, but users can no longer redeem this code.',
      caution:
        promo.used_count > 0
          ? `This promo has been redeemed ${promo.used_count} time${promo.used_count === 1 ? '' : 's'}. Consider toggling it Inactive instead if you want to preserve redemption history.`
          : undefined,
      impactSummary: [
        `Code: ${promo.code}`,
        `Redemptions: ${promo.used_count}${promo.max_uses ? ` / ${promo.max_uses}` : ''}`,
      ],
      confirmLabel: 'Delete Promo',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyKey(`delete:${promo.id}`);
    try {
      const { error } = await guardWrite(
        supabase
          .from('promo_codes')
          .delete()
          .eq('id', promo.id)
          .select('id'),
        `Delete promo "${promo.code}"`
      );
      if (error) throw new Error(error.message);
      setPromos((curr) => curr.filter((p) => p.id !== promo.id));
      notify('info', `Deleted promo code "${promo.code}".`);
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to delete promo code.'
      );
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section
      data-testid="superadmin-promo-codes-manager"
      className="space-y-4 pb-16"
    >
      {dialog}

      {/* Top Bar */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Ticket className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
              <h2 className="text-sm font-bold text-[var(--ps-text)]">
                Promo Codes &amp; Checkout Discounts ({filteredPromos.length})
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Create percentage or flat ₹ coupons scoped by service module,
              service hub, redemption cap, and schedule window.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={isLoading}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              data-testid="add-promo-code-btn"
              onClick={openCreateModal}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-90 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Add Promo Code</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <div className="relative sm:col-span-8">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search promo code, description, or module scope…"
              aria-label="Search promo codes"
              className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
            />
          </div>
          <div className="sm:col-span-4">
            <CustomSelectModal
              label="Status"
              hideLabel
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as PromoStatusFilter)}
              options={[
                { value: 'all', label: `All (${promos.length})` },
                { value: 'active', label: `Active (${statusCounts.active})` },
                {
                  value: 'scheduled',
                  label: `Scheduled (${statusCounts.scheduled})`,
                },
                {
                  value: 'expired',
                  label: `Expired (${statusCounts.expired})`,
                },
                {
                  value: 'inactive',
                  label: `Inactive (${statusCounts.inactive})`,
                },
              ]}
              placeholder="Filter status"
            />
          </div>
        </div>
      </div>

      {/* Preview-First Promo Cards */}
      {isLoading ? (
        <PromoSkeleton />
      ) : filteredPromos.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-3">
          <Tag className="mx-auto h-7 w-7 text-[var(--ps-text-muted)]" />
          <div>
            <p className="text-sm font-bold text-[var(--ps-text)]">
              {promos.length === 0
                ? 'No Promo Codes Yet'
                : 'No Promo Codes Match Your Filter'}
            </p>
            <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
              {promos.length === 0
                ? 'Create your first checkout discount code for Pick N Drop, bookings, or plans.'
                : 'Clear your search query or switch the status filter back to All.'}
            </p>
          </div>
          {promos.length === 0 ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Add First Promo Code</span>
            </button>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredPromos.map((promo) => {
            const status = computePromoStatus(promo, nowMs);
            const isToggling = busyKey === `toggle:${promo.id}`;
            const isDeleting = busyKey === `delete:${promo.id}`;
            const discountBadge =
              promo.discount_type === 'percent'
                ? `${promo.discount_value}% OFF`
                : `₹${Number(promo.discount_value).toLocaleString('en-IN')} OFF`;
            const usagePct =
              promo.max_uses && promo.max_uses > 0
                ? Math.min(100, Math.round((promo.used_count / promo.max_uses) * 100))
                : null;
            const scopes = Array.isArray(promo.applies_to)
              ? promo.applies_to
              : [];
            const hubCount = Array.isArray(promo.target_hub_ids)
              ? promo.target_hub_ids.length
              : 0;

            return (
              <article
                key={promo.id}
                data-testid={`promo-code-card-${promo.code}`}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 transition hover:border-[var(--ps-accent)]/50"
              >
                <div className="space-y-3">
                  {/* Top Row: Code + 1-Tap Copy + Discount + Quick Switch */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyCode(promo)}
                          title="Tap to copy promo code"
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-dashed border-[var(--ps-accent)]/60 bg-[var(--ps-bg)] px-2.5 py-1 font-mono text-xs font-extrabold tracking-wider text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                        >
                          <span>{promo.code}</span>
                          {copiedId === promo.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                          )}
                        </button>

                        <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2 py-1 text-[11px] font-extrabold text-[var(--ps-accent-fg)]">
                          <Percent className="h-3 w-3" />
                          <span>{discountBadge}</span>
                        </span>

                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
                            status === 'active'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : status === 'scheduled'
                                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                : status === 'expired'
                                  ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                  : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          {status}
                        </span>
                      </div>

                      {promo.description ? (
                        <p className="text-xs text-[var(--ps-text-muted)] line-clamp-2">
                          {promo.description}
                        </p>
                      ) : null}
                    </div>

                    {/* Quick Active Switch */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={promo.is_active}
                      aria-label={`Toggle ${promo.code} active status`}
                      disabled={isToggling}
                      onClick={() => void handleToggleActive(promo)}
                      className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-xl border px-2.5 text-[11px] font-bold transition cursor-pointer disabled:opacity-50 ${
                        promo.is_active
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      {isToggling ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <span
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                            promo.is_active
                              ? 'bg-emerald-600'
                              : 'bg-[var(--ps-border)]'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                              promo.is_active
                                ? 'translate-x-4.5'
                                : 'translate-x-1'
                            }`}
                          />
                        </span>
                      )}
                    </button>
                  </div>

                  {/* Rule & Scope Chips */}
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                      Min Order: ₹
                      {Number(promo.min_order_inr || 0).toLocaleString('en-IN')}
                    </span>
                    {promo.discount_type === 'percent' &&
                    promo.max_discount_inr ? (
                      <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                        Max Cap: ₹
                        {Number(promo.max_discount_inr).toLocaleString('en-IN')}
                      </span>
                    ) : null}
                    <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 font-semibold text-[var(--ps-text-muted)]">
                      <Globe className="h-3 w-3" />
                      <span>
                        {promo.is_global !== false
                          ? 'All Hubs'
                          : `${hubCount} Hub${hubCount === 1 ? '' : 's'}`}
                      </span>
                    </span>
                  </div>

                  {/* Applicable Modules */}
                  <div className="flex flex-wrap gap-1 text-[10px]">
                    {scopes.slice(0, 3).map((modId) => (
                      <span
                        key={modId}
                        className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text-muted)]"
                      >
                        {MODULE_LABEL_BY_ID[modId] || modId}
                      </span>
                    ))}
                    {scopes.length > 3 ? (
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 font-bold text-[var(--ps-text-muted)]">
                        +{scopes.length - 3} more
                      </span>
                    ) : null}
                  </div>

                  {/* Redemptions + Validity Dates */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px]">
                    <div className="flex items-center gap-2">
                      <span className="font-bold tabular-nums text-[var(--ps-text)]">
                        Used: {promo.used_count} /{' '}
                        {promo.max_uses ? promo.max_uses : '∞'}
                      </span>
                      {usagePct !== null ? (
                        <span className="h-1.5 w-14 overflow-hidden rounded-full bg-[var(--ps-border)]">
                          <span
                            className="block h-full rounded-full bg-[var(--ps-accent)]"
                            style={{ width: `${usagePct}%` }}
                          />
                        </span>
                      ) : null}
                    </div>
                    <div className="inline-flex items-center gap-1 text-[var(--ps-text-muted)]">
                      <Calendar className="h-3 w-3 shrink-0" />
                      <span>
                        {formatShortDate(promo.starts_at)} →{' '}
                        {promo.expires_at
                          ? formatShortDate(promo.expires_at)
                          : 'No expiry'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Card Footer */}
                <div className="flex items-center gap-2 border-t border-[var(--ps-border)] pt-3">
                  <button
                    type="button"
                    data-testid={`edit-promo-${promo.code}`}
                    onClick={() => openEditModal(promo)}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    data-testid={`delete-promo-${promo.code}`}
                    disabled={isDeleting}
                    onClick={() => void handleDeletePromo(promo)}
                    aria-label={`Delete promo ${promo.code}`}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 text-xs font-semibold text-rose-700 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300 cursor-pointer"
                  >
                    {isDeleting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    <span>Delete</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit Promo Modal */}
      <FormModal
        isOpen={Boolean(draft)}
        onClose={() => setDraft(null)}
        title={
          draft?.id ? `Edit Promo Code — ${draft.code}` : 'Add Promo Code'
        }
        subtitle="Writes directly to public.promo_codes validated server-side at checkout."
        isDirty={isDraftDirty}
        isValid={draftErrorList.length === 0}
        validationSummary={draftErrorList}
        onSubmitAttempt={() => setSubmitAttempted(true)}
        confirmSubmitTitle={
          draft?.id
            ? `Save Promo "${draft.code.trim().toUpperCase()}"?`
            : `Create Promo "${draft?.code.trim().toUpperCase() || ''}"?`
        }
        confirmSubmitDescription="Changes to discount rules, caps, schedules, and scopes take effect immediately for checkout redemptions."
        maxWidthClassName="max-w-2xl"
        onSubmit={handleSaveDraft}
        isSubmitting={Boolean(
          busyKey && (busyKey === 'save:new' || busyKey.startsWith('save:'))
        )}
        submitLabel={draft?.id ? 'Save Promo Code' : 'Create Promo Code'}
      >
        {draft ? (
          <div className="space-y-4">
            {/* Code & Description */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-5">
                <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                  Promo Code *
                </label>
                <input
                  type="text"
                  value={draft.code}
                  onChange={(e) => {
                    setDraft((p) =>
                      p ? { ...p, code: e.target.value.toUpperCase() } : p
                    );
                    setTouched((t) => ({ ...t, code: true }));
                  }}
                  onBlur={() => setTouched((t) => ({ ...t, code: true }))}
                  placeholder="e.g. LAMKA25"
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs font-bold uppercase tracking-wider text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                />
                {(touched.code || submitAttempted) && draftErrors.code ? (
                  <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                    {draftErrors.code}
                  </p>
                ) : null}
              </div>

              <div className="sm:col-span-7">
                <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                  Description
                </label>
                <input
                  type="text"
                  value={draft.description}
                  onChange={(e) =>
                    setDraft((p) =>
                      p ? { ...p, description: e.target.value } : p
                    )
                  }
                  placeholder="Short internal or customer-facing note…"
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                />
              </div>
            </div>

            {/* Discount Type, Value, Min Order, Max Discount, Max Uses */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <CustomSelectModal
                  label="Discount Type"
                  value={draft.discount_type}
                  onChange={(v) =>
                    setDraft((p) =>
                      p
                        ? {
                            ...p,
                            discount_type: v === 'flat' ? 'flat' : 'percent',
                          }
                        : p
                    )
                  }
                  options={[
                    { value: 'percent', label: 'Percentage (%)' },
                    { value: 'flat', label: 'Flat Amount (₹)' },
                  ]}
                  placeholder="Type"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                  {draft.discount_type === 'percent'
                    ? 'Discount (%) *'
                    : 'Flat Discount (₹) *'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={draft.discount_type === 'percent' ? 100 : undefined}
                  value={draft.discount_value}
                  onChange={(e) => {
                    setDraft((p) =>
                      p ? { ...p, discount_value: e.target.value } : p
                    );
                    setTouched((t) => ({ ...t, discount_value: true }));
                  }}
                  onBlur={() =>
                    setTouched((t) => ({ ...t, discount_value: true }))
                  }
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                />
                {(touched.discount_value || submitAttempted) &&
                draftErrors.discount_value ? (
                  <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                    {draftErrors.discount_value}
                  </p>
                ) : null}
              </div>

              <div className="sm:col-span-4">
                <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                  Min Order (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  value={draft.min_order_inr}
                  onChange={(e) =>
                    setDraft((p) =>
                      p ? { ...p, min_order_inr: e.target.value } : p
                    )
                  }
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold tabular-nums text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {draft.discount_type === 'percent' ? (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                    Max Discount Cap (₹, optional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={draft.max_discount_inr}
                    onChange={(e) =>
                      setDraft((p) =>
                        p ? { ...p, max_discount_inr: e.target.value } : p
                      )
                    }
                    placeholder="No cap"
                    className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold tabular-nums text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
                  />
                </div>
              ) : null}
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                  Max Total Redemptions (blank = unlimited)
                </label>
                <input
                  type="number"
                  min={1}
                  value={draft.max_uses}
                  onChange={(e) =>
                    setDraft((p) =>
                      p ? { ...p, max_uses: e.target.value } : p
                    )
                  }
                  placeholder="Unlimited"
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold tabular-nums text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
                />
              </div>
            </div>

            {/* Schedule Window */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                  Starts At (optional)
                </label>
                <input
                  type="datetime-local"
                  value={draft.starts_at}
                  onChange={(e) =>
                    setDraft((p) =>
                      p ? { ...p, starts_at: e.target.value } : p
                    )
                  }
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                  Expires At (optional)
                </label>
                <input
                  type="datetime-local"
                  value={draft.expires_at}
                  onChange={(e) => {
                    setDraft((p) =>
                      p ? { ...p, expires_at: e.target.value } : p
                    );
                    setTouched((t) => ({ ...t, expires_at: true }));
                  }}
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                />
                {(touched.expires_at || submitAttempted) &&
                draftErrors.expires_at ? (
                  <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                    {draftErrors.expires_at}
                  </p>
                ) : null}
              </div>
            </div>

            {/* Applies To Modules */}
            <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--ps-text)]">
                  Applies To Modules ({draft.applies_to.length} selected) *
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((p) =>
                        p
                          ? { ...p, applies_to: PROMO_MODULES.map((m) => m.id) }
                          : p
                      )
                    }
                    className="font-semibold text-[var(--ps-accent)] hover:underline cursor-pointer"
                  >
                    Select All
                  </button>
                  <span className="opacity-30">·</span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((p) => (p ? { ...p, applies_to: [] } : p))
                    }
                    className="font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PROMO_MODULES.map((mod) => {
                  const selected = draft.applies_to.includes(mod.id);
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => {
                        setDraft((p) => {
                          if (!p) return p;
                          const next = selected
                            ? p.applies_to.filter((id) => id !== mod.id)
                            : [...p.applies_to, mod.id];
                          return { ...p, applies_to: next };
                        });
                        setTouched((t) => ({ ...t, applies_to: true }));
                      }}
                      className={`inline-flex min-h-[38px] items-center rounded-xl border px-3 text-[11px] font-semibold transition cursor-pointer ${
                        selected
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                      }`}
                    >
                      {mod.label}
                    </button>
                  );
                })}
              </div>
              {(touched.applies_to || submitAttempted) &&
              draftErrors.applies_to ? (
                <p className="text-[11px] text-rose-600 dark:text-rose-400">
                  {draftErrors.applies_to}
                </p>
              ) : null}
            </div>

            {/* Hub Scope & Active Switch */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                role="switch"
                aria-checked={draft.is_global}
                onClick={() =>
                  setDraft((p) =>
                    p ? { ...p, is_global: !p.is_global } : p
                  )
                }
                className="flex min-h-[52px] items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2 text-left cursor-pointer"
              >
                <div>
                  <div className="text-xs font-bold text-[var(--ps-text)]">
                    All Hubs (Global)
                  </div>
                  <div className="text-[10px] text-[var(--ps-text-muted)]">
                    Turn off to restrict to specific service hubs
                  </div>
                </div>
                <span
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    draft.is_global ? 'bg-emerald-600' : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      draft.is_global ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={draft.is_active}
                onClick={() =>
                  setDraft((p) =>
                    p ? { ...p, is_active: !p.is_active } : p
                  )
                }
                className="flex min-h-[52px] items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2 text-left cursor-pointer"
              >
                <div>
                  <div className="text-xs font-bold text-[var(--ps-text)]">
                    Active Promo
                  </div>
                  <div className="text-[10px] text-[var(--ps-text-muted)]">
                    Accept redemptions during valid dates
                  </div>
                </div>
                <span
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    draft.is_active ? 'bg-emerald-600' : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      draft.is_active ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </span>
              </button>
            </div>

            {!draft.is_global && hubs.length > 0 ? (
              <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3">
                <div className="text-xs font-bold text-[var(--ps-text)]">
                  Target Service Hubs *
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {hubs.map((hub) => {
                    const selected = draft.target_hub_ids.includes(hub.id);
                    return (
                      <button
                        key={hub.id}
                        type="button"
                        onClick={() => {
                          setDraft((p) => {
                            if (!p) return p;
                            const next = selected
                              ? p.target_hub_ids.filter((id) => id !== hub.id)
                              : [...p.target_hub_ids, hub.id];
                            return { ...p, target_hub_ids: next };
                          });
                          setTouched((t) => ({ ...t, target_hub_ids: true }));
                        }}
                        className={`inline-flex min-h-[38px] items-center rounded-xl border px-3 text-xs font-semibold transition cursor-pointer ${
                          selected
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                        }`}
                      >
                        {hub.name}
                      </button>
                    );
                  })}
                </div>
                {(touched.target_hub_ids || submitAttempted) &&
                draftErrors.target_hub_ids ? (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">
                    {draftErrors.target_hub_ids}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </FormModal>
    </section>
  );
}
