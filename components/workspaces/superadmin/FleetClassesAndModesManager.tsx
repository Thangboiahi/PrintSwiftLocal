'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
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
 * v30a — Tab 2 · Sub-Tab 2: Vehicle Classes & Modes (Global Blueprint ONLY)
 *
 * Strictly segregated from per-hub pricing:
 * - Global service modes (`public.pnd_service_modes` + optional icon keys in
 *   `platform_settings.pnd_mode_icons`): Parcel · Ride (Taxi) · LPG Gas,
 *   with live Available/Unavailable toggle switches and an Edit FormModal.
 * - Global vehicle classes (`public.vehicle_types`): structural blueprint only
 *   (name, slug, icon via IconPicker, max weight kg, max dimensions, physically
 *   supported modes, display order, and global active toggle). ZERO fare inputs
 *   or fare preview strips live here — all pricing is owned exclusively by
 *   Sub-Tab 3 (`Hub Fleet Rates & Availability` -> `hub_vehicle_rates`).
 * Every write chains `.select()` via `guardWrite` and reports via floating toasts.
 */

const DEFAULT_MODE_ICON_KEYS: Record<PndServiceModeKey, string> = {
  parcel: 'package',
  passenger: 'car-taxi-front',
  gas: 'flame',
};

interface VehicleClassRow {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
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
  icon: string;
  is_enabled: boolean;
  disabled_reason: string | null;
  sort_order: number;
}

interface ModeDraft {
  label: string;
  icon: string;
  description: string;
  disabled_reason: string;
  is_enabled: boolean;
}

interface ClassDraft {
  name: string;
  slug: string;
  icon: string;
  max_weight_kg: string;
  max_dimensions: string;
  supported_modes: PndServiceModeKey[];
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
  if (d.supported_modes.length === 0) errs.supported_modes = 'Pick at least one supported mode.';
  const w = toNum(d.max_weight_kg);
  if (!(w > 0)) errs.max_weight_kg = 'Max weight must be greater than 0.';
  return errs;
}

function FieldError({ show, message }: { show: boolean; message?: string }) {
  if (!show || !message) return null;
  return <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">{message}</p>;
}

const inputClass =
  'h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)] focus:ring-2 focus:ring-[var(--ps-ring)]';

export interface FleetClassesAndModesManagerProps {
  onJumpToHubRates?: () => void;
}

export function FleetClassesAndModesManager({
  onJumpToHubRates,
}: FleetClassesAndModesManagerProps = {}) {
  const { refreshConfig } = useAppConfig();
  const [classes, setClasses] = useState<VehicleClassRow[]>([]);
  const [modes, setModes] = useState<GlobalModeRow[]>([]);
  const [modeIconMap, setModeIconMap] = useState<Record<string, string>>({
    ...DEFAULT_MODE_ICON_KEYS,
  });
  const [modesTableMissing, setModesTableMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Mode edit modal state
  const [editingMode, setEditingMode] = useState<GlobalModeRow | null>(null);
  const [modeDraft, setModeDraft] = useState<ModeDraft | null>(null);
  const [initialModeDraft, setInitialModeDraft] = useState<ModeDraft | null>(null);
  const [modeSubmitAttempted, setModeSubmitAttempted] = useState(false);

  // Vehicle class modal state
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
    const [vtRes, modeRes, iconSettingRes] = await Promise.all([
      supabase
        .from('vehicle_types')
        .select('id, slug, name, icon, max_weight_kg, max_dimensions, supported_modes, is_active, sort_order')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true }),
      supabase
        .from('pnd_service_modes')
        .select('mode, label, description, is_enabled, disabled_reason, sort_order')
        .order('sort_order', { ascending: true }),
      supabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'pnd_mode_icons')
        .maybeSingle(),
    ]);

    const parsedIcons: Record<string, string> = { ...DEFAULT_MODE_ICON_KEYS };
    if (
      !iconSettingRes.error &&
      iconSettingRes.data?.value &&
      typeof iconSettingRes.data.value === 'object'
    ) {
      const raw = iconSettingRes.data.value as Record<string, unknown>;
      for (const k of PND_SERVICE_MODE_KEYS) {
        if (typeof raw[k] === 'string' && raw[k].trim()) {
          parsedIcons[k] = raw[k].trim();
        }
      }
    }
    setModeIconMap(parsedIcons);

    if (vtRes.error) {
      toast.error(`Could not load vehicle classes: ${vtRes.error.message}`);
    } else {
      setClasses(
        (vtRes.data || []).map((r: Record<string, unknown>) => ({
          id: String(r.id),
          slug: String(r.slug || ''),
          name: String(r.name || ''),
          icon: r.icon ? String(r.icon) : null,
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
          icon: parsedIcons[m] || DEFAULT_MODE_ICON_KEYS[m],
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
            icon: parsedIcons[m] || DEFAULT_MODE_ICON_KEYS[m],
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
              disabled_reason: row.disabled_reason,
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

  const openEditMode = (row: GlobalModeRow) => {
    const d: ModeDraft = {
      label: row.label,
      icon: row.icon || DEFAULT_MODE_ICON_KEYS[row.mode],
      description: row.description || '',
      disabled_reason: row.disabled_reason || '',
      is_enabled: row.is_enabled,
    };
    setEditingMode(row);
    setModeDraft(d);
    setInitialModeDraft(d);
    setModeSubmitAttempted(false);
  };

  const closeModeModal = () => {
    setEditingMode(null);
    setModeDraft(null);
  };

  const modeErrors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!modeDraft) return e;
    if (!modeDraft.label.trim()) e.label = 'Mode label is required.';
    return e;
  }, [modeDraft]);

  const handleSubmitMode = async () => {
    if (!editingMode || !modeDraft) return;
    if (modesTableMissing) {
      throw new Error('Run the v28a migration to edit pnd_service_modes.');
    }

    const label = modeDraft.label.trim();
    const { error } = await guardWrite(
      supabase
        .from('pnd_service_modes')
        .upsert(
          {
            mode: editingMode.mode,
            label,
            description: modeDraft.description.trim() || null,
            disabled_reason: modeDraft.disabled_reason.trim() || null,
            is_enabled: modeDraft.is_enabled,
            sort_order: editingMode.sort_order,
          },
          { onConflict: 'mode' }
        )
        .select('mode'),
      `Service mode "${label}"`
    );
    if (error) throw new Error(error.message);

    // Persist optional custom icon key in platform_settings.pnd_mode_icons
    const nextIconMap = {
      ...modeIconMap,
      [editingMode.mode]: modeDraft.icon || DEFAULT_MODE_ICON_KEYS[editingMode.mode],
    };
    const { error: iconErr } = await guardWrite(
      supabase
        .from('platform_settings')
        .upsert(
          { key: 'pnd_mode_icons', value: nextIconMap },
          { onConflict: 'key' }
        )
        .select('key'),
      'Service mode icon'
    );
    if (iconErr) {
      // Non-fatal if platform_settings is restricted; mode row already saved
      console.warn('Could not persist pnd_mode_icons:', iconErr.message);
    } else {
      setModeIconMap(nextIconMap);
    }

    closeModeModal();
    await refreshLive();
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
    const blueprintPayload = {
      name: draft.name.trim(),
      slug: slugify(draft.slug || draft.name),
      icon: draft.icon || null,
      max_weight_kg: Math.round(toNum(draft.max_weight_kg)),
      max_dimensions: draft.max_dimensions.trim() || null,
      supported_modes: draft.supported_modes,
      sort_order: Number.isFinite(toNum(draft.sort_order)) ? Math.round(toNum(draft.sort_order)) : 100,
      is_active: draft.is_active,
    };
    // Postgres schema requires NOT NULL fare columns on initial INSERT;
    // actual live pricing is configured per-hub in `hub_vehicle_rates`.
    const query = editing
      ? supabase.from('vehicle_types').update(blueprintPayload).eq('id', editing.id).select('id')
      : supabase
          .from('vehicle_types')
          .insert({
            ...blueprintPayload,
            base_fare_inr: 0,
            per_km_rate_inr: 0,
            wait_per_10min_inr: 0,
            free_wait_minutes: 15,
            two_way_multiplier: 1.75,
          })
          .select('id');
    const { error } = await guardWrite(query, `Vehicle class "${blueprintPayload.name}"`);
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

  const handleDelete = async (row: VehicleClassRow) => {
    const ok = await confirm({
      title: `Delete "${row.name}"?`,
      description:
        'Permanently removes this vehicle class and its per-hub rate cards. Classes referenced by registered vehicles or orders cannot be deleted — toggle inactive instead.',
      confirmLabel: 'Delete Class',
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
            `${row.name} is used by vehicles or orders and cannot be deleted. Switch it off instead.`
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
    <div className="space-y-5" data-testid="fleet-classes-modes-manager">
      {/* ================================================================= */}
      {/* 1. GLOBAL SERVICE MODES (`pnd_service_modes`)                     */}
      {/* ================================================================= */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-[var(--ps-text)]">
              Global Service Modes ({modes.length})
            </h4>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Master switches for Parcel, Ride (Taxi), and LPG Gas. Turning a mode off disables it across all hubs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshLive()}
            className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {modesTableMissing && (
          <p className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
            The <code className="font-mono">pnd_service_modes</code> table is missing. Run{' '}
            <code className="font-mono">20261129_pass_v28a_crud_rls_and_fleet_modes.sql</code> to enable global mode switches.
          </p>
        )}

        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
          {modes.map((m) => {
            const classCount = classes.filter(
              (c) => c.is_active && c.supported_modes.includes(m.mode)
            ).length;
            return (
              <article
                key={m.mode}
                data-testid={`global-mode-${m.mode}`}
                className={`flex flex-col gap-2.5 rounded-2xl border p-3.5 ${
                  m.is_enabled
                    ? 'border-emerald-500/40 bg-emerald-500/5'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] opacity-80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                        m.is_enabled
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      {React.createElement(getIconByKey(m.icon), {
                        className: 'h-5 w-5',
                        'aria-hidden': true,
                      })}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-[var(--ps-text)]">{m.label}</p>
                      <p className="truncate text-[11px] text-[var(--ps-text-muted)]">
                        <span className="font-mono">{m.mode}</span> · {classCount}{' '}
                        {classCount === 1 ? 'class' : 'classes'}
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

                {m.description && (
                  <p className="line-clamp-2 text-[11px] text-[var(--ps-text-muted)]">
                    {m.description}
                  </p>
                )}

                <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                      m.is_enabled
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {m.is_enabled ? 'Global Available' : 'Global Unavailable'}
                  </span>
                  <button
                    type="button"
                    onClick={() => openEditMode(m)}
                    disabled={modesTableMissing}
                    data-testid={`edit-global-mode-${m.mode}`}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-45 cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Edit</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* ================================================================= */}
      {/* 2. GLOBAL VEHICLE CLASSES (`vehicle_types`)                       */}
      {/* ================================================================= */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-[var(--ps-text)]">
              Global Vehicle Classes ({classes.length})
            </h4>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Structural blueprints (name, icon, max weight, physically supported modes). Set all local fares and hub availability in{' '}
              {onJumpToHubRates ? (
                <button
                  type="button"
                  onClick={onJumpToHubRates}
                  className="inline-flex items-center gap-0.5 font-semibold text-[var(--ps-accent)] underline underline-offset-2 hover:opacity-80 cursor-pointer"
                >
                  <span>Hub Fleet Rates &amp; Availability</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              ) : (
                <strong>Hub Fleet Rates &amp; Availability</strong>
              )}
              .
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshLive()}
              aria-label="Refresh vehicle classes"
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={openCreate}
              data-testid="vehicle-class-create-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs transition hover:opacity-95 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Add Vehicle Class</span>
            </button>
          </div>
        </div>

        {loading && classes.length === 0 ? (
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="dd-shimmer h-40 rounded-2xl" />
            ))}
          </div>
        ) : classes.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed border-[var(--ps-border)] px-4 py-8 text-center text-xs text-[var(--ps-text-muted)]">
            No vehicle classes yet. Add your first vehicle class to enable Pick N Drop bookings.
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {classes.map((row) => (
              <article
                key={row.id}
                data-testid={`vehicle-class-card-${row.slug}`}
                className={`flex flex-col gap-3 rounded-2xl border bg-[var(--ps-bg)] p-3.5 ${
                  row.is_active
                    ? 'border-[var(--ps-border)]'
                    : 'border-dashed border-[var(--ps-border)] opacity-70'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-surface-alt)] text-[var(--ps-text)]">
                      {React.createElement(getIconByKey(row.icon || 'truck'), {
                        className: 'h-5 w-5',
                        'aria-hidden': true,
                      })}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-[var(--ps-text)]">{row.name}</p>
                      <p className="truncate text-[11px] text-[var(--ps-text-muted)]">
                        <span className="font-mono">{row.slug}</span> · Max {row.max_weight_kg} kg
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

                {/* Supported Modes Badges */}
                <div className="flex flex-wrap gap-1.5">
                  {PND_SERVICE_MODE_KEYS.map((m) => {
                    const on = row.supported_modes.includes(m);
                    const ModeIcon = PND_MODE_ICONS[m];
                    return (
                      <span
                        key={m}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                          on
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] line-through opacity-60'
                        }`}
                      >
                        <ModeIcon className="h-3 w-3" />
                        <span>{PND_SERVICE_MODE_LABELS[m]}</span>
                      </span>
                    );
                  })}
                </div>

                {/* Capacity & Blueprint Meta Strip (No pricing — fares live in Hub Fleet Rates) */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)]/70 bg-[var(--ps-surface)] px-2.5 py-2 text-[11px] font-medium text-[var(--ps-text-muted)]">
                  <span>
                    Max <strong className="text-[var(--ps-text)]">{row.max_weight_kg} kg</strong>
                    {row.max_dimensions ? ` · ${row.max_dimensions}` : ''}
                  </span>
                  <span className="font-mono text-[10px]">Order #{row.sort_order}</span>
                </div>

                <div className="mt-auto flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEdit(row)}
                    data-testid={`vehicle-class-edit-${row.slug}`}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Edit Class</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(row)}
                    disabled={busyKey === `delete:${row.id}`}
                    aria-label={`Delete ${row.name}`}
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-rose-500/35 text-rose-600 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50 dark:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* ================================================================= */}
      {/* MODAL A: EDIT GLOBAL SERVICE MODE                                 */}
      {/* ================================================================= */}
      {editingMode && modeDraft && (
        <FormModal
          isOpen={Boolean(editingMode)}
          title={`Edit Service Mode — ${editingMode.label}`}
          subtitle={`Mode key: ${editingMode.mode}. Controls platform-wide availability and public copy.`}
          isDirty={JSON.stringify(modeDraft) !== JSON.stringify(initialModeDraft)}
          isValid={Object.keys(modeErrors).length === 0}
          validationSummary={modeSubmitAttempted ? Object.values(modeErrors) : []}
          onSubmitAttempt={() => setModeSubmitAttempted(true)}
          submitLabel="Save Service Mode"
          successToastMessage={`Service mode "${modeDraft.label.trim()}" updated.`}
          onSubmit={handleSubmitMode}
          onClose={closeModeModal}
        >
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Display Label *
              <input
                type="text"
                className={`${inputClass} mt-1`}
                value={modeDraft.label}
                onChange={(e) => setModeDraft((prev) => (prev ? { ...prev, label: e.target.value } : prev))}
                placeholder="e.g. Parcel"
              />
              <FieldError show={modeSubmitAttempted} message={modeErrors.label} />
            </label>

            <IconPicker
              label="Mode Icon (Curated, Lucide Name, or Emoji)"
              value={modeDraft.icon}
              onChange={(icon) => setModeDraft((prev) => (prev ? { ...prev, icon } : prev))}
              testId={`mode-icon-picker-${editingMode.mode}`}
            />

            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Description
              <textarea
                rows={2}
                className="mt-1 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-sm text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                value={modeDraft.description}
                onChange={(e) =>
                  setModeDraft((prev) => (prev ? { ...prev, description: e.target.value } : prev))
                }
                placeholder="Short customer-facing explanation of this mode."
              />
            </label>

            {!modeDraft.is_enabled && (
              <label className="block text-xs font-semibold text-[var(--ps-text)]">
                Unavailable Notice (optional)
                <input
                  type="text"
                  className={`${inputClass} mt-1`}
                  value={modeDraft.disabled_reason}
                  onChange={(e) =>
                    setModeDraft((prev) =>
                      prev ? { ...prev, disabled_reason: e.target.value } : prev
                    )
                  }
                  placeholder="e.g. Temporarily paused for maintenance"
                />
              </label>
            )}

            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] px-3 py-1">
              <span className="text-xs font-semibold text-[var(--ps-text)]">
                Global Available
              </span>
              <ModeSwitch
                checked={modeDraft.is_enabled}
                onChange={(next) =>
                  setModeDraft((prev) => (prev ? { ...prev, is_enabled: next } : prev))
                }
                label="Global available"
              />
            </div>
          </div>
        </FormModal>
      )}

      {/* ================================================================= */}
      {/* MODAL B: ADD / EDIT VEHICLE CLASS                                 */}
      {/* ================================================================= */}
      <FormModal
        isOpen={modalOpen}
        title={editing ? `Edit Vehicle Class — ${editing.name}` : 'Add Vehicle Class'}
        subtitle="Global structural blueprint only. Configure local fares and availability in Hub Fleet Rates & Availability."
        hints={[
          'Supported modes decide which booking tabs (Parcel / Ride / LPG Gas) can physically use this vehicle class.',
          'Fares are strictly managed per service hub under Hub Fleet Rates & Availability.',
        ]}
        isDirty={isDirty}
        isValid={isValid}
        validationSummary={validationSummary}
        onSubmitAttempt={() => setSubmitAttempted(true)}
        submitLabel={editing ? 'Save Vehicle Class' : 'Create Vehicle Class'}
        confirmSubmitTitle={editing ? 'Save vehicle class?' : 'Create vehicle class?'}
        confirmSubmitDescription="Updates this global vehicle blueprint immediately across all service hubs."
        successToastMessage={
          editing
            ? `Vehicle class "${draft.name.trim()}" saved.`
            : `Vehicle class "${draft.name.trim()}" created.`
        }
        onSubmit={handleSubmit}
        onClose={closeModal}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/70 px-3 py-2 text-[11px] text-[var(--ps-text-muted)] sm:col-span-2">
            Pricing &amp; local fare overrides are managed exclusively in{' '}
            <strong className="text-[var(--ps-text)]">Hub Fleet Rates &amp; Availability</strong>.
          </div>
          <label className="block text-xs font-semibold text-[var(--ps-text)]">
            Name *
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
            Slug *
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
              label="Vehicle Icon (Curated, Lucide Name, or Emoji)"
              value={draft.icon}
              onChange={(icon) => patch({ icon })}
              testId="vehicle-class-icon-picker"
            />
          </div>
          <fieldset className="sm:col-span-2">
            <legend className="text-xs font-semibold text-[var(--ps-text)]">Physically Supported Modes *</legend>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {PND_SERVICE_MODE_KEYS.map((m) => {
                const on = draft.supported_modes.includes(m);
                const ModeIcon = PND_MODE_ICONS[m];
                return (
                  <label
                    key={m}
                    className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                      on
                        ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-[var(--ps-border)] text-[var(--ps-text)]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-emerald-600"
                      checked={on}
                      onChange={() => toggleDraftMode(m)}
                    />
                    <ModeIcon className="h-3.5 w-3.5" />
                    <span>{PND_SERVICE_MODE_LABELS[m]}</span>
                  </label>
                );
              })}
            </div>
            <FieldError show={show('supported_modes')} message={errors.supported_modes} />
          </fieldset>
          <label className="block text-xs font-semibold text-[var(--ps-text)]">
            Max weight (kg) *
            <input
              type="number"
              inputMode="decimal"
              step="1"
              min="1"
              className={`${inputClass} mt-1`}
              value={draft.max_weight_kg}
              onChange={(e) => patch({ max_weight_kg: e.target.value })}
              onBlur={() => touch('max_weight_kg')}
            />
            <FieldError show={show('max_weight_kg')} message={errors.max_weight_kg} />
          </label>
          <label className="block text-xs font-semibold text-[var(--ps-text)]">
            Display order
            <input
              type="number"
              inputMode="numeric"
              step="1"
              className={`${inputClass} mt-1`}
              value={draft.sort_order}
              onChange={(e) => patch({ sort_order: e.target.value })}
              onBlur={() => touch('sort_order')}
            />
          </label>
          <label className="block text-xs font-semibold text-[var(--ps-text)] sm:col-span-2">
            Max dimensions (optional)
            <input
              className={`${inputClass} mt-1`}
              value={draft.max_dimensions}
              onChange={(e) => patch({ max_dimensions: e.target.value })}
              placeholder="e.g. 120 x 80 x 80 cm"
            />
          </label>
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] px-3 py-1 sm:col-span-2">
            <span className="text-xs font-semibold text-[var(--ps-text)]">
              Active (bookable globally)
            </span>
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
