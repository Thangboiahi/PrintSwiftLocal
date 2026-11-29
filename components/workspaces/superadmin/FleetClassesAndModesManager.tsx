'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Truck,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { toast } from '@/components/ui/ToastProvider';
import { FormModal } from '@/components/ui/FormModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { IconPicker } from '@/components/ui/IconPicker';
import { getIconByKey } from '@/lib/icons/registry';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { ModeSwitch, PND_MODE_ICONS } from '@/components/workspaces/shared/PndModeControls';
import {
  normalizePndModeList,
  PND_SERVICE_MODE_KEYS,
  PND_SERVICE_MODE_LABELS,
  type PndServiceModeKey,
} from '@/lib/config/types';

/**
 * v28a — Superadmin Vehicle Classes & Pick N Drop Modes
 *
 * - Global mode switches (`public.pnd_service_modes`): Parcel · Ride (Taxi) · LPG Gas
 * - Vehicle classes (`public.vehicle_types`): Create / Edit / Toggle / Delete with
 *   supported modes, weight, base fare, per-km, wait charge, free wait and the
 *   round-trip multiplier.
 * Every write is zero-row guarded and reports through the global floating toast.
 */


interface VehicleClassRow {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  base_fare_inr: number;
  per_km_rate_inr: number;
  wait_per_10min_inr: number;
  free_wait_minutes: number;
  two_way_multiplier: number;
  max_weight_kg: number;
  max_dimensions: string | null;
  supported_modes: PndServiceModeKey[];
  is_active: boolean;
  sort_order: number;
}

interface GlobalModeRow {
  mode: PndServiceModeKey;
  label: string;
  description: string | null;
  is_enabled: boolean;
  disabled_reason: string | null;
  sort_order: number;
}

interface ClassDraft {
  name: string;
  slug: string;
  icon: string;
  max_weight_kg: string;
  max_dimensions: string;
  supported_modes: PndServiceModeKey[];
  base_fare_inr: string;
  per_km_rate_inr: string;
  wait_per_10min_inr: string;
  free_wait_minutes: string;
  two_way_multiplier: string;
  sort_order: string;
  is_active: boolean;
}

const EMPTY_DRAFT: ClassDraft = {
  name: '',
  slug: '',
  icon: 'truck',
  max_weight_kg: '50',
  max_dimensions: '',
  supported_modes: ['parcel'],
  base_fare_inr: '40',
  per_km_rate_inr: '12',
  wait_per_10min_inr: '20',
  free_wait_minutes: '15',
  two_way_multiplier: '1.75',
  sort_order: '100',
  is_active: true,
};

function slugify(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

function toNum(raw: string): number {
  const n = Number(String(raw).trim());
  return Number.isFinite(n) ? n : NaN;
}

function rowToDraft(row: VehicleClassRow): ClassDraft {
  return {
    name: row.name,
    slug: row.slug,
    icon: row.icon || 'truck',
    max_weight_kg: String(row.max_weight_kg),
    max_dimensions: row.max_dimensions || '',
    supported_modes: row.supported_modes,
    base_fare_inr: String(row.base_fare_inr),
    per_km_rate_inr: String(row.per_km_rate_inr),
    wait_per_10min_inr: String(row.wait_per_10min_inr),
    free_wait_minutes: String(row.free_wait_minutes),
    two_way_multiplier: String(row.two_way_multiplier),
    sort_order: String(row.sort_order),
    is_active: row.is_active,
  };
}

function validateDraft(d: ClassDraft, existingSlugs: string[]): Record<string, string> {
  const errs: Record<string, string> = {};
  if (!d.name.trim()) errs.name = 'Name is required.';
  const slug = slugify(d.slug || d.name);
  if (!slug) errs.slug = 'Slug is required.';
  else if (existingSlugs.includes(slug)) errs.slug = 'Another class already uses this slug.';
  if (d.supported_modes.length === 0) errs.supported_modes = 'Pick at least one mode.';
  const w = toNum(d.max_weight_kg);
  if (!(w > 0)) errs.max_weight_kg = 'Max weight must be greater than 0.';
  for (const key of ['base_fare_inr', 'per_km_rate_inr', 'wait_per_10min_inr'] as const) {
    const v = toNum(d[key]);
    if (!(v >= 0)) errs[key] = 'Enter 0 or more.';
  }
  const fw = toNum(d.free_wait_minutes);
  if (!(fw >= 0) || !Number.isInteger(fw)) errs.free_wait_minutes = 'Whole minutes, 0 or more.';
  const mult = toNum(d.two_way_multiplier);
  if (!(mult >= 1)) errs.two_way_multiplier = 'Must be 1.0 or more.';
  return errs;
}

function FieldError({ show, message }: { show: boolean; message?: string }) {
  if (!show || !message) return null;
  return <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">{message}</p>;
}

const inputClass =
  'h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)] focus:ring-2 focus:ring-[var(--ps-ring)]';

export function FleetClassesAndModesManager() {
  const { refreshConfig } = useAppConfig();
  const [classes, setClasses] = useState<VehicleClassRow[]>([]);
  const [modes, setModes] = useState<GlobalModeRow[]>([]);
  const [modesTableMissing, setModesTableMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [editing, setEditing] = useState<VehicleClassRow | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [draft, setDraft] = useState<ClassDraft>(EMPTY_DRAFT);
  const [initialDraft, setInitialDraft] = useState<ClassDraft>(EMPTY_DRAFT);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const load = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [vtRes, modeRes] = await Promise.all([
      supabase
        .from('vehicle_types')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('base_fare_inr', { ascending: true }),
      supabase
        .from('pnd_service_modes')
        .select('mode, label, description, is_enabled, disabled_reason, sort_order')
        .order('sort_order', { ascending: true }),
    ]);

    if (vtRes.error) {
      toast.error(`Could not load vehicle classes: ${vtRes.error.message}`);
    } else {
      setClasses(
        (vtRes.data || []).map((r: Record<string, unknown>) => ({
          id: String(r.id),
          slug: String(r.slug || ''),
          name: String(r.name || ''),
          icon: r.icon ? String(r.icon) : null,
          base_fare_inr: Number(r.base_fare_inr ?? 0),
          per_km_rate_inr: Number(r.per_km_rate_inr ?? 0),
          wait_per_10min_inr: Number(r.wait_per_10min_inr ?? 0),
          free_wait_minutes: Number(r.free_wait_minutes ?? 0),
          two_way_multiplier: Number(r.two_way_multiplier ?? 1.75),
          max_weight_kg: Number(r.max_weight_kg ?? 0),
          max_dimensions: r.max_dimensions ? String(r.max_dimensions) : null,
          supported_modes: normalizePndModeList(r.supported_modes),
          is_active: r.is_active !== false,
          sort_order: Number(r.sort_order ?? 0),
        }))
      );
    }

    if (modeRes.error) {
      setModesTableMissing(true);
      setModes(
        PND_SERVICE_MODE_KEYS.map((m, i) => ({
          mode: m,
          label: PND_SERVICE_MODE_LABELS[m],
          description: null,
          is_enabled: true,
          disabled_reason: null,
          sort_order: (i + 1) * 10,
        }))
      );
    } else {
      setModesTableMissing(false);
      const byMode = new Map(
        (modeRes.data || []).map((r: Record<string, unknown>) => [String(r.mode), r])
      );
      setModes(
        PND_SERVICE_MODE_KEYS.map((m, i) => {
          const r = byMode.get(m) as Record<string, unknown> | undefined;
          return {
            mode: m,
            label: String(r?.label || PND_SERVICE_MODE_LABELS[m]),
            description: r?.description ? String(r.description) : null,
            is_enabled: r ? r.is_enabled !== false : true,
            disabled_reason: r?.disabled_reason ? String(r.disabled_reason) : null,
            sort_order: Number(r?.sort_order ?? (i + 1) * 10),
          };
        })
      );
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void load();
    });
  }, [load]);

  const refreshLive = useCallback(async () => {
    await load();
    await refreshConfig(true).catch(() => null);
  }, [load, refreshConfig]);

  // ---------------------------------------------------------------- Modes
  const handleToggleMode = async (row: GlobalModeRow, next: boolean) => {
    if (modesTableMissing) {
      toast.warning('Run the v28a migration first to enable global mode switches.');
      return;
    }
    if (!next) {
      const ok = await confirm({
        title: `Turn off ${row.label} everywhere?`,
        description: `Customers in every hub will no longer be able to book ${row.label}. Hub-level settings are kept and return when you switch it back on.`,
        confirmLabel: `Turn off ${row.label}`,
        variant: 'warning',
      });
      if (!ok) return;
    }
    setBusyKey(`mode:${row.mode}`);
    try {
      const { error } = await guardWrite(
        supabase
          .from('pnd_service_modes')
          .upsert(
            {
              mode: row.mode,
              label: row.label,
              description: row.description,
              is_enabled: next,
              sort_order: row.sort_order,
            },
            { onConflict: 'mode' }
          )
          .select('mode'),
        `${row.label} mode`
      );
      if (error) throw error;
      setModes((prev) => prev.map((m) => (m.mode === row.mode ? { ...m, is_enabled: next } : m)));
      toast.success(`${row.label} is now ${next ? 'available' : 'unavailable'} platform-wide.`);
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  // ---------------------------------------------------------------- Classes
  const existingSlugs = useMemo(
    () => classes.filter((c) => c.id !== editing?.id).map((c) => c.slug),
    [classes, editing?.id]
  );
  const errors = useMemo(() => validateDraft(draft, existingSlugs), [draft, existingSlugs]);
  const isValid = Object.keys(errors).length === 0;
  const isDirty = JSON.stringify(draft) !== JSON.stringify(initialDraft);
  const show = (key: string) => Boolean(touched[key] || submitAttempted);

  const openCreate = () => {
    setEditing(null);
    setIsCreating(true);
    setDraft(EMPTY_DRAFT);
    setInitialDraft(EMPTY_DRAFT);
    setTouched({});
    setSubmitAttempted(false);
  };

  const openEdit = (row: VehicleClassRow) => {
    const d = rowToDraft(row);
    setIsCreating(false);
    setEditing(row);
    setDraft(d);
    setInitialDraft(d);
    setTouched({});
    setSubmitAttempted(false);
  };

  const closeModal = () => {
    setEditing(null);
    setIsCreating(false);
  };

  const patch = (p: Partial<ClassDraft>) => setDraft((prev) => ({ ...prev, ...p }));
  const touch = (key: string) => setTouched((prev) => ({ ...prev, [key]: true }));

  const toggleDraftMode = (m: PndServiceModeKey) => {
    touch('supported_modes');
    setDraft((prev) => ({
      ...prev,
      supported_modes: prev.supported_modes.includes(m)
        ? prev.supported_modes.filter((x) => x !== m)
        : PND_SERVICE_MODE_KEYS.filter((k) => k === m || prev.supported_modes.includes(k)),
    }));
  };

  const handleSubmit = async () => {
    const payload = {
      name: draft.name.trim(),
      slug: slugify(draft.slug || draft.name),
      icon: draft.icon || null,
      max_weight_kg: Math.round(toNum(draft.max_weight_kg)),
      max_dimensions: draft.max_dimensions.trim() || null,
      supported_modes: draft.supported_modes,
      base_fare_inr: toNum(draft.base_fare_inr),
      per_km_rate_inr: toNum(draft.per_km_rate_inr),
      wait_per_10min_inr: toNum(draft.wait_per_10min_inr),
      free_wait_minutes: Math.round(toNum(draft.free_wait_minutes)),
      two_way_multiplier: toNum(draft.two_way_multiplier),
      sort_order: Number.isFinite(toNum(draft.sort_order)) ? Math.round(toNum(draft.sort_order)) : 100,
      is_active: draft.is_active,
    };
    const query = editing
      ? supabase.from('vehicle_types').update(payload).eq('id', editing.id).select('id')
      : supabase.from('vehicle_types').insert(payload).select('id');
    const { error } = await guardWrite(query, `Vehicle class "${payload.name}"`);
    if (error) throw new Error(error.message);
    closeModal();
    await refreshLive();
  };

  const handleToggleClass = async (row: VehicleClassRow) => {
    const next = !row.is_active;
    setBusyKey(`class:${row.id}`);
    try {
      const { error } = await guardWrite(
        supabase.from('vehicle_types').update({ is_active: next }).eq('id', row.id).select('id'),
        `Vehicle class "${row.name}"`
      );
      if (error) throw error;
      setClasses((prev) => prev.map((c) => (c.id === row.id ? { ...c, is_active: next } : c)));
      toast.success(`${row.name} is now ${next ? 'active' : 'hidden'} in every hub.`);
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleClassMode = async (row: VehicleClassRow, m: PndServiceModeKey) => {
    const nextModes = row.supported_modes.includes(m)
      ? row.supported_modes.filter((x) => x !== m)
      : PND_SERVICE_MODE_KEYS.filter((k) => k === m || row.supported_modes.includes(k));
    if (nextModes.length === 0) {
      toast.warning('A vehicle class needs at least one mode. Hide the class instead.');
      return;
    }
    setBusyKey(`class:${row.id}:${m}`);
    try {
      const { error } = await guardWrite(
        supabase.from('vehicle_types').update({ supported_modes: nextModes }).eq('id', row.id).select('id'),
        `Vehicle class "${row.name}"`
      );
      if (error) throw error;
      setClasses((prev) => prev.map((c) => (c.id === row.id ? { ...c, supported_modes: nextModes } : c)));
      toast.success(
        `${row.name}: ${PND_SERVICE_MODE_LABELS[m]} ${nextModes.includes(m) ? 'enabled' : 'disabled'}.`
      );
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDelete = async (row: VehicleClassRow) => {
    const ok = await confirm({
      title: `Delete "${row.name}"?`,
      description:
        'This permanently removes the vehicle class and its per-hub rate cards. Classes already used by registered vehicles or past orders cannot be deleted — hide them instead.',
      confirmLabel: 'Delete class',
      variant: 'danger',
    });
    if (!ok) return;
    setBusyKey(`delete:${row.id}`);
    try {
      const { error } = await guardWrite(
        supabase.from('vehicle_types').delete().eq('id', row.id).select('id'),
        `Vehicle class "${row.name}"`
      );
      if (error) {
        const code = (error as { code?: string }).code;
        if (code === '23503') {
          throw new Error(
            `${row.name} is used by vehicles or orders, so it can't be deleted. Toggle it off to hide it instead.`
          );
        }
        throw error;
      }
      setClasses((prev) => prev.filter((c) => c.id !== row.id));
      toast.success(`Deleted vehicle class "${row.name}".`);
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const modalOpen = isCreating || Boolean(editing);
  const validationSummary = submitAttempted ? Object.values(errors) : [];

  return (
    <div className="space-y-4" data-testid="fleet-classes-modes-manager">
      {/* Global mode switches */}
      <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-[var(--ps-text)]">Global Pick N Drop Modes</h4>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              Switch a mode off to hide it in every hub. Hub managers can only further restrict a mode for their own hub.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshLive()}
            className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
        {modesTableMissing && (
          <p className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-medium text-amber-800 dark:text-amber-200">
            The <code>pnd_service_modes</code> table is missing. Run{' '}
            <code>20261129_pass_v28a_crud_rls_and_fleet_modes.sql</code> to enable global mode switches.
          </p>
        )}
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {modes.map((m) => {
            const Icon = PND_MODE_ICONS[m.mode];
            const classCount = classes.filter((c) => c.is_active && c.supported_modes.includes(m.mode)).length;
            return (
              <div
                key={m.mode}
                data-testid={`global-mode-${m.mode}`}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 ${
                  m.is_enabled
                    ? 'border-emerald-500/40 bg-emerald-500/5'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Icon className={`h-4 w-4 shrink-0 ${m.is_enabled ? 'text-emerald-600' : 'text-[var(--ps-text-muted)]'}`} />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-[var(--ps-text)]">{m.label}</p>
                    <p className="text-[10px] text-[var(--ps-text-muted)]">
                      {m.is_enabled ? 'Available' : 'Unavailable'} · {classCount} class{classCount === 1 ? '' : 'es'}
                    </p>
                  </div>
                </div>
                <ModeSwitch
                  checked={m.is_enabled}
                  disabled={busyKey === `mode:${m.mode}`}
                  onChange={(next) => void handleToggleMode(m, next)}
                  label={`Toggle ${m.label} globally`}
                  testId={`global-mode-toggle-${m.mode}`}
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* Vehicle classes */}
      <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-[var(--ps-text)]">Vehicle Classes</h4>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              Global defaults. Hubs inherit these rates unless a hub rate card overrides them.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            data-testid="vehicle-class-create-btn"
            className="inline-flex h-11 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            New Vehicle Class
          </button>
        </div>

        {loading && classes.length === 0 ? (
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="dd-shimmer h-36 rounded-xl" />
            ))}
          </div>
        ) : classes.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-[var(--ps-border)] px-3 py-6 text-center text-xs text-[var(--ps-text-muted)]">
            No vehicle classes yet. Create the first one to enable Pick N Drop bookings.
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
            {classes.map((row) => {
              const Icon = row.icon ? getIconByKey(row.icon) : Truck;
              return (
                <article
                  key={row.id}
                  data-testid={`vehicle-class-card-${row.slug}`}
                  className={`flex flex-col gap-2 rounded-xl border p-3 ${
                    row.is_active ? 'border-[var(--ps-border)]' : 'border-dashed border-[var(--ps-border)] opacity-70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--ps-surface-alt)]">
                        <Icon className="h-4 w-4 text-[var(--ps-text)]" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[var(--ps-text)]">{row.name}</p>
                        <p className="truncate text-[10px] text-[var(--ps-text-muted)]">
                          {row.slug} · up to {row.max_weight_kg} kg
                        </p>
                      </div>
                    </div>
                    <ModeSwitch
                      checked={row.is_active}
                      disabled={busyKey === `class:${row.id}`}
                      onChange={() => void handleToggleClass(row)}
                      label={`Toggle ${row.name} active`}
                      testId={`vehicle-class-active-${row.slug}`}
                    />
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {PND_SERVICE_MODE_KEYS.map((m) => {
                      const on = row.supported_modes.includes(m);
                      const ModeIcon = PND_MODE_ICONS[m];
                      return (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={on}
                          disabled={busyKey === `class:${row.id}:${m}`}
                          onClick={() => void handleToggleClassMode(row, m)}
                          className={`inline-flex min-h-[44px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                            on
                              ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-[var(--ps-border)] text-[var(--ps-text-muted)] line-through'
                          }`}
                        >
                          <ModeIcon className="h-3.5 w-3.5" />
                          {PND_SERVICE_MODE_LABELS[m]}
                        </button>
                      );
                    })}
                  </div>

                  <dl className="grid grid-cols-3 gap-1 text-[10px] text-[var(--ps-text-muted)]">
                    <div>
                      <dt>Base</dt>
                      <dd className="text-xs font-bold text-[var(--ps-text)]">₹{row.base_fare_inr}</dd>
                    </div>
                    <div>
                      <dt>Per km</dt>
                      <dd className="text-xs font-bold text-[var(--ps-text)]">₹{row.per_km_rate_inr}</dd>
                    </div>
                    <div>
                      <dt>Round-trip</dt>
                      <dd className="text-xs font-bold text-[var(--ps-text)]">×{row.two_way_multiplier}</dd>
                    </div>
                    <div>
                      <dt>Wait / 10 min</dt>
                      <dd className="text-xs font-bold text-[var(--ps-text)]">₹{row.wait_per_10min_inr}</dd>
                    </div>
                    <div>
                      <dt>Free wait</dt>
                      <dd className="text-xs font-bold text-[var(--ps-text)]">{row.free_wait_minutes} min</dd>
                    </div>
                    <div>
                      <dt>Order</dt>
                      <dd className="text-xs font-bold text-[var(--ps-text)]">{row.sort_order}</dd>
                    </div>
                  </dl>

                  <div className="mt-auto flex gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(row)}
                      data-testid={`vehicle-class-edit-${row.slug}`}
                      className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--ps-border)] text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(row)}
                      disabled={busyKey === `delete:${row.id}`}
                      aria-label={`Delete ${row.name}`}
                      className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-rose-500/40 text-rose-600 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <FormModal
        isOpen={modalOpen}
        title={editing ? `Edit ${editing.name}` : 'New Vehicle Class'}
        subtitle="Global defaults for Pick N Drop. Hub rate cards can override fares per hub."
        hints={[
          'Supported modes decide which booking tabs (Parcel / Ride / LPG Gas) can use this class.',
          'Round-trip multiplier applies to two-way trips (e.g. 1.75 = 75% extra for the return leg).',
        ]}
        isDirty={isDirty}
        isValid={isValid}
        validationSummary={validationSummary}
        onSubmitAttempt={() => setSubmitAttempted(true)}
        submitLabel={editing ? 'Save Class' : 'Create Class'}
        confirmSubmitTitle={editing ? 'Save vehicle class?' : 'Create vehicle class?'}
        confirmSubmitDescription="Changes go live in the Pick N Drop booking panel immediately."
        successToastMessage={editing ? `Vehicle class "${draft.name.trim()}" saved.` : `Vehicle class "${draft.name.trim()}" created.`}
        onSubmit={handleSubmit}
        onClose={closeModal}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-xs font-semibold text-[var(--ps-text)]">
            Name
            <input
              className={`${inputClass} mt-1`}
              value={draft.name}
              onChange={(e) => {
                const name = e.target.value;
                patch(
                  !editing && (!draft.slug || draft.slug === slugify(draft.name))
                    ? { name, slug: slugify(name) }
                    : { name }
                );
              }}
              onBlur={() => touch('name')}
              placeholder="e.g. Pickup Truck"
            />
            <FieldError show={show('name')} message={errors.name} />
          </label>
          <label className="block text-xs font-semibold text-[var(--ps-text)]">
            Slug
            <input
              className={`${inputClass} mt-1 font-mono`}
              value={draft.slug}
              onChange={(e) => patch({ slug: e.target.value })}
              onBlur={() => {
                touch('slug');
                patch({ slug: slugify(draft.slug || draft.name) });
              }}
              placeholder="pickup_truck"
            />
            <FieldError show={show('slug')} message={errors.slug} />
          </label>
          <div className="sm:col-span-2">
            <IconPicker
              label="Icon"
              value={draft.icon}
              onChange={(icon) => patch({ icon })}
              testId="vehicle-class-icon-picker"
            />
          </div>
          <fieldset className="sm:col-span-2">
            <legend className="text-xs font-semibold text-[var(--ps-text)]">Supported modes</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {PND_SERVICE_MODE_KEYS.map((m) => {
                const on = draft.supported_modes.includes(m);
                const ModeIcon = PND_MODE_ICONS[m];
                return (
                  <label
                    key={m}
                    className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-3 text-xs font-semibold cursor-pointer ${
                      on ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-[var(--ps-border)] text-[var(--ps-text)]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-emerald-600"
                      checked={on}
                      onChange={() => toggleDraftMode(m)}
                    />
                    <ModeIcon className="h-3.5 w-3.5" />
                    {PND_SERVICE_MODE_LABELS[m]}
                  </label>
                );
              })}
            </div>
            <FieldError show={show('supported_modes')} message={errors.supported_modes} />
          </fieldset>
          {(
            [
              ['max_weight_kg', 'Max weight (kg)', '1'],
              ['base_fare_inr', 'Base fare (₹)', '0.5'],
              ['per_km_rate_inr', 'Per-km rate (₹)', '0.5'],
              ['wait_per_10min_inr', 'Wait charge per 10 min (₹)', '0.5'],
              ['free_wait_minutes', 'Free wait (minutes)', '1'],
              ['two_way_multiplier', 'Round-trip multiplier', '0.05'],
              ['sort_order', 'Display order', '1'],
            ] as const
          ).map(([key, label, step]) => (
            <label key={key} className="block text-xs font-semibold text-[var(--ps-text)]">
              {label}
              <input
                type="number"
                inputMode="decimal"
                step={step}
                className={`${inputClass} mt-1`}
                value={draft[key]}
                onChange={(e) => patch({ [key]: e.target.value } as Partial<ClassDraft>)}
                onBlur={() => touch(key)}
              />
              <FieldError show={show(key)} message={errors[key]} />
            </label>
          ))}
          <label className="block text-xs font-semibold text-[var(--ps-text)]">
            Max dimensions (optional)
            <input
              className={`${inputClass} mt-1`}
              value={draft.max_dimensions}
              onChange={(e) => patch({ max_dimensions: e.target.value })}
              placeholder="e.g. 120 x 80 x 80 cm"
            />
          </label>
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] px-3 sm:col-span-2">
            <span className="text-xs font-semibold text-[var(--ps-text)]">Active (bookable in hubs)</span>
            <ModeSwitch
              checked={draft.is_active}
              onChange={(next) => patch({ is_active: next })}
              label="Vehicle class active"
            />
          </div>
        </div>
      </FormModal>

      {confirmDialog}
    </div>
  );
}

export default FleetClassesAndModesManager;
