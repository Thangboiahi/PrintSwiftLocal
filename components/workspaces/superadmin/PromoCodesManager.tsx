'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  Calendar,
  Check,
  Copy,
  Edit3,
  Loader2,
  Percent,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Ticket,
  Trash2,
  X,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import { TargetScopeBadge } from '@/components/workspaces/superadmin/TargetingScopeSelector';
import PromoCodeEditorModal, {
  formatPromoServicesPlainEnglish,
  type PromoEditorSavePayload,
  type PromoEditorSectionId,
} from '@/components/workspaces/superadmin/PromoCodeEditorModal';
import type { PromoCodeRecord } from '@/lib/config/types';

export interface PromoCodesManagerProps {
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

type PromoStatus = 'active' | 'scheduled' | 'expired' | 'paused';
type PromoStatusFilter = 'all' | PromoStatus;

interface HubSummary {
  id: string;
  name: string;
  slug: string;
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
  if (!promo.is_active) return 'paused';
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

function formatDiscountHeadline(promo: PromoCodeRecord): string {
  if (promo.discount_type === 'percent') {
    const cap =
      promo.max_discount_inr !== null &&
      promo.max_discount_inr !== undefined &&
      Number(promo.max_discount_inr) > 0
        ? ` up to ₹${Number(promo.max_discount_inr).toLocaleString('en-IN')}`
        : '';
    return `${promo.discount_value}% OFF${cap}`;
  }
  return `₹${Number(promo.discount_value || 0).toLocaleString('en-IN')} OFF`;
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
  const [localities, setLocalities] = useState<
    Array<{ id: string; display_name: string }>
  >([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Search & Status Filter Pills
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<PromoStatusFilter>('all');

  // 3-Section Promo Code Editor Modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPromo, setEditingPromo] = useState<PromoCodeRecord | null>(
    null
  );
  const [editorInitialSection, setEditorInitialSection] =
    useState<PromoEditorSectionId>('details');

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
      const [promoRes, hubRes, locRes] = await Promise.all([
        supabase
          .from('promo_codes')
          .select('*')
          .order('created_at', { ascending: false }),
        supabase
          .from('service_hubs')
          .select('id, name, slug')
          .order('name', { ascending: true }),
        supabase
          .from('hub_localities')
          .select('id, display_name')
          .order('display_name', { ascending: true }),
      ]);

      if (promoRes.error) throw new Error(promoRes.error.message);
      setPromos((promoRes.data || []) as PromoCodeRecord[]);
      if (!hubRes.error && Array.isArray(hubRes.data)) {
        setHubs(hubRes.data as HubSummary[]);
      }
      if (!locRes.error && Array.isArray(locRes.data)) {
        setLocalities(
          locRes.data as Array<{ id: string; display_name: string }>
        );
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
      const serviceLabels = formatPromoServicesPlainEnglish(p.applies_to);
      const hay = [p.code, p.description || '', ...serviceLabels]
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
      paused: 0,
    };
    for (const p of promos) {
      counts[computePromoStatus(p, nowMs)] += 1;
    }
    return counts;
  }, [promos, nowMs]);

  const openCreateModal = () => {
    setEditingPromo(null);
    setEditorInitialSection('details');
    setEditorOpen(true);
  };

  const openEditModal = (
    promo: PromoCodeRecord,
    section: PromoEditorSectionId = 'details'
  ) => {
    setEditingPromo(promo);
    setEditorInitialSection(section);
    setEditorOpen(true);
  };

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
      const { data: updatedRow, error } = await guardWrite(
        supabase
          .from('promo_codes')
          .update({ is_active: nextActive })
          .eq('id', promo.id)
          .select('*')
          .single(),
        `Toggle promo "${promo.code}"`
      );
      if (error || !updatedRow) {
        throw new Error(error?.message || 'Could not update promo status.');
      }
      setPromos((curr) =>
        curr.map((p) =>
          p.id === promo.id ? (updatedRow as PromoCodeRecord) : p
        )
      );
      notify(
        'success',
        `Promo "${promo.code}" is now ${nextActive ? 'active' : 'paused'}.`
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

  const handleSaveFromEditor = async ({
    id,
    dbPayload,
  }: PromoEditorSavePayload) => {
    const cleanCode = String(dbPayload.code || '').toUpperCase();
    const payload: Record<string, unknown> = { ...dbPayload };

    const stripExtendedTargetingColumns = (obj: Record<string, unknown>) => {
      delete obj.target_scope;
      delete obj.target_locality_ids;
      delete obj.target_category_ids;
      delete obj.target_listing_ids;
      delete obj.target_product_ids;
    };

    setBusyKey(id ? `save:${id}` : 'save:new');
    try {
      if (id) {
        let { data: savedRow, error } = await guardWrite(
          supabase
            .from('promo_codes')
            .update(payload)
            .eq('id', id)
            .select('*')
            .single(),
          `Update promo "${cleanCode}"`
        );
        if (
          error &&
          /(target_scope|target_category_ids|target_listing_ids|target_product_ids|is_global|target_hub_ids)/i.test(
            error.message
          )
        ) {
          stripExtendedTargetingColumns(payload);
          if (/(is_global|target_hub_ids)/i.test(error.message)) {
            delete payload.is_global;
            delete payload.target_hub_ids;
          }
          const retry = await guardWrite(
            supabase
              .from('promo_codes')
              .update(payload)
              .eq('id', id)
              .select('*')
              .single(),
            `Update promo "${cleanCode}"`
          );
          savedRow = retry.data;
          error = retry.error;
        }
        if (error || !savedRow) {
          throw new Error(error?.message || 'Failed to update promo code.');
        }
        notify('success', `Saved promo code "${cleanCode}".`);
      } else {
        let { data: createdRow, error } = await guardWrite(
          supabase.from('promo_codes').insert(payload).select('*').single(),
          `Create promo "${cleanCode}"`
        );
        if (
          error &&
          /(target_scope|target_category_ids|target_listing_ids|target_product_ids|is_global|target_hub_ids)/i.test(
            error.message
          )
        ) {
          stripExtendedTargetingColumns(payload);
          if (/(is_global|target_hub_ids)/i.test(error.message)) {
            delete payload.is_global;
            delete payload.target_hub_ids;
          }
          const retry = await guardWrite(
            supabase.from('promo_codes').insert(payload).select('*').single(),
            `Create promo "${cleanCode}"`
          );
          createdRow = retry.data;
          error = retry.error;
        }
        if (error || !createdRow) {
          throw new Error(error?.message || 'Failed to create promo code.');
        }
        notify('success', `Created promo code "${cleanCode}".`);
      }

      setEditorOpen(false);
      setEditingPromo(null);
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
        'Permanently removes this promo code so customers can no longer apply it at checkout. Past orders that already used this code keep their discount history.',
      caution:
        promo.used_count > 0
          ? `This code has already been used ${promo.used_count} time${promo.used_count === 1 ? '' : 's'}. You can pause it instead if you want to keep it visible in your list.`
          : undefined,
      impactSummary: [
        `Code: ${promo.code} (${formatDiscountHeadline(promo)})`,
        `Times used: ${promo.used_count}${promo.max_uses ? ` of ${promo.max_uses}` : ''}`,
      ],
      confirmLabel: 'Delete Promo Code',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyKey(`delete:${promo.id}`);
    try {
      const { data: deletedRow, error } = await guardWrite(
        supabase
          .from('promo_codes')
          .delete()
          .eq('id', promo.id)
          .select('*')
          .single(),
        `Delete promo "${promo.code}"`
      );
      if (error || !deletedRow) {
        throw new Error(error?.message || 'Failed to delete promo code.');
      }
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

  const existingCodesList = useMemo(
    () => promos.map((p) => ({ id: p.id, code: p.code })),
    [promos]
  );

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
                Promo Codes &amp; Customer Offers ({filteredPromos.length})
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Create flat ₹ or percentage discount codes with optional minimum
              order rules, city/area targeting, usage limits, and live checkout
              testing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={isLoading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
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
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-90 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Promo Code</span>
            </button>
          </div>
        </div>

        {/* Search + Clean Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search code, offer description, or service…"
              aria-label="Search promo codes"
              className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-7 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] outline-none focus:border-[var(--ps-accent)]"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
            {(
              [
                { id: 'all', label: `All (${promos.length})` },
                { id: 'active', label: `Active (${statusCounts.active})` },
                {
                  id: 'scheduled',
                  label: `Scheduled (${statusCounts.scheduled})`,
                },
                { id: 'expired', label: `Expired (${statusCounts.expired})` },
                { id: 'paused', label: `Paused (${statusCounts.paused})` },
              ] as Array<{ id: PromoStatusFilter; label: string }>
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`h-7 rounded-md px-2.5 text-xs font-semibold transition cursor-pointer ${
                  statusFilter === pill.id
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {pill.label}
              </button>
            ))}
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
                ? 'Create your first checkout discount code for Pick N Drop, shop orders, food, or bookings.'
                : 'Clear your search query or switch the status filter back to All.'}
            </p>
          </div>
          {promos.length === 0 ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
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
            const discountBadge = formatDiscountHeadline(promo);
            const minOrderNum = Number(promo.min_order_inr || 0);
            const usagePct =
              promo.max_uses && promo.max_uses > 0
                ? Math.min(
                    100,
                    Math.round((promo.used_count / promo.max_uses) * 100)
                  )
                : null;
            const serviceLabels = formatPromoServicesPlainEnglish(
              promo.applies_to
            );
            const hubNameById = new Map(hubs.map((h) => [h.id, h.name]));
            const localityNameById = new Map(
              localities.map((l) => [l.id, l.display_name])
            );

            return (
              <article
                key={promo.id}
                data-testid={`promo-code-card-${promo.code}`}
                className="flex min-w-0 flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 transition hover:border-[var(--ps-accent)]/50"
              >
                <div className="space-y-3">
                  {/* Top Row: Code + 1-Tap Copy + Discount Pill + Status + Quick Active Switch */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyCode(promo)}
                          title="Tap to copy promo code"
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-dashed border-[var(--ps-accent)]/60 bg-[var(--ps-bg)] px-2.5 font-mono text-xs font-extrabold tracking-wider text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                        >
                          <span>{promo.code}</span>
                          {copiedId === promo.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                          )}
                        </button>

                        <span className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 text-[11px] font-extrabold text-[var(--ps-accent-fg)]">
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
                      className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-lg border px-2.5 text-[11px] font-bold transition cursor-pointer disabled:opacity-50 ${
                        promo.is_active
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      {isToggling ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <span
                          className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                            promo.is_active
                              ? 'bg-emerald-600'
                              : 'bg-[var(--ps-border)]'
                          }`}
                        >
                          <span
                            className={`inline-block h-3 w-3 rounded-full bg-white shadow transition-transform ${
                              promo.is_active
                                ? 'translate-x-3.5'
                                : 'translate-x-0.5'
                            }`}
                          />
                        </span>
                      )}
                      <span className="hidden sm:inline">
                        {promo.is_active ? 'Active' : 'Paused'}
                      </span>
                    </button>
                  </div>

                  {/* Crisp Plain-English Rule Chips */}
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <span
                      className={`rounded-md border px-2 py-0.5 font-semibold ${
                        minOrderNum > 0
                          ? 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                          : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {minOrderNum > 0
                        ? `Min order ₹${minOrderNum.toLocaleString('en-IN')}`
                        : 'No minimum'}
                    </span>

                    <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                      {promo.max_uses
                        ? `Used ${promo.used_count} / ${promo.max_uses}`
                        : 'Unlimited'}
                    </span>

                    {(!promo.target_scope || promo.target_scope === 'all') &&
                    promo.is_global !== false ? (
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text-muted)]">
                        Everywhere
                      </span>
                    ) : (promo.target_scope === 'hubs' ||
                        promo.is_global === false) &&
                      Array.isArray(promo.target_hub_ids) &&
                      promo.target_hub_ids.length === 1 ? (
                      <span className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-semibold text-sky-700 dark:text-sky-300">
                        {hubNameById.get(promo.target_hub_ids[0]) || '1 City'}{' '}
                        Only
                      </span>
                    ) : (
                      <TargetScopeBadge
                        record={promo}
                        lookups={{ hubNameById, localityNameById }}
                      />
                    )}
                  </div>

                  {/* Plain-English Service Tags */}
                  <div className="flex flex-wrap gap-1 text-[10px]">
                    {serviceLabels.slice(0, 4).map((label) => (
                      <span
                        key={label}
                        className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text-muted)]"
                      >
                        {label}
                      </span>
                    ))}
                    {serviceLabels.length > 4 ? (
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 font-bold text-[var(--ps-text-muted)]">
                        +{serviceLabels.length - 4} more
                      </span>
                    ) : null}
                  </div>

                  {/* Redemptions Progress + Validity Dates */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px]">
                    <div className="flex items-center gap-2">
                      <span className="font-bold tabular-nums text-[var(--ps-text)]">
                        {promo.max_uses
                          ? `${promo.used_count} / ${promo.max_uses} redeemed`
                          : `${promo.used_count} redeemed`}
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
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-3">
                  <button
                    type="button"
                    onClick={() => openEditModal(promo, 'tester')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition cursor-pointer"
                  >
                    <Calculator className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>Test Discount</span>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid={`edit-promo-${promo.code}`}
                      onClick={() => openEditModal(promo, 'details')}
                      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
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
                      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300 cursor-pointer"
                    >
                      {isDeleting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Renovated 3-Section Promo Code Editor Modal */}
      <PromoCodeEditorModal
        isOpen={editorOpen}
        promo={editingPromo}
        existingCodes={existingCodesList}
        initialSection={editorInitialSection}
        isSaving={Boolean(
          busyKey && (busyKey === 'save:new' || busyKey.startsWith('save:'))
        )}
        onClose={() => {
          setEditorOpen(false);
          setEditingPromo(null);
        }}
        onSave={handleSaveFromEditor}
      />
    </section>
  );
}
