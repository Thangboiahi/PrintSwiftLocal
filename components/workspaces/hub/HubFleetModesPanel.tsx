'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, RefreshCw, Save, Truck } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { toast } from '@/components/ui/ToastProvider';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { getIconByKey } from '@/lib/icons/registry';
import {
  isRealHubUuid,
  normalizePndModeList,
  PND_SERVICE_MODE_KEYS,
  PND_SERVICE_MODE_LABELS,
  type PndServiceModeKey,
} from '@/lib/config/types';
import { ModeSwitch, PND_MODE_ICONS } from '@/components/workspaces/shared/PndModeControls';

/**
 * v28a — Hub-scoped Pick N Drop availability (Hub Manager + Superadmin).
 *
 * 1. Hub modes: which of Parcel / Ride (Taxi) / LPG Gas are bookable in this hub
 *    (`service_hubs.pnd_enabled_modes`, capped by the global `pnd_service_modes`).
 * 2. Vehicle classes: enable / disable each class in this hub, choose which of the
 *    class's supported modes it serves here (`hub_vehicle_rates.enabled_modes`), and
 *    (with `can_edit_rates` or super_admin) override fares.
 * Toggles save instantly; fare edits save per class. Every write is zero-row guarded.
 */

interface ClassRow {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  is_active: boolean;
  supported_modes: PndServiceModeKey[];
  base_fare_inr: number;
  per_km_rate_inr: number;
  wait_per_10min_inr: number;
  free_wait_minutes: number;
  two_way_multiplier: number;
  max_weight_kg: number;
}

interface RateRow {
  id: string;
  vehicle_type_id: string;
  is_enabled_in_hub: boolean;
  enabled_modes: PndServiceModeKey[] | null;
  base_fare_inr: number;
  per_km_rate_inr: number;
  wait_per_10min_inr: number;
  free_wait_minutes: number;
  two_way_multiplier: number;
}

type FareKey = 'base_fare_inr' | 'per_km_rate_inr' | 'wait_per_10min_inr' | 'free_wait_minutes' | 'two_way_multiplier';

const FARE_FIELDS: Array<{ key: FareKey; label: string; step: string; min: number }> = [
  { key: 'base_fare_inr', label: 'Base ₹', step: '0.5', min: 0 },
  { key: 'per_km_rate_inr', label: 'Per km ₹', step: '0.5', min: 0 },
  { key: 'wait_per_10min_inr', label: 'Wait/10m ₹', step: '0.5', min: 0 },
  { key: 'free_wait_minutes', label: 'Free wait m', step: '1', min: 0 },
  { key: 'two_way_multiplier', label: 'Round-trip ×', step: '0.05', min: 1 },
];

const STARTER_FARES = {
  base_fare_inr: 40,
  per_km_rate_inr: 12,
  wait_per_10min_inr: 20,
  free_wait_minutes: 15,
  two_way_multiplier: 1.75,
} as const;

function starterForClass(cls: ClassRow) {
  const hasLegacy = cls.base_fare_inr > 0 || cls.per_km_rate_inr > 0;
  return {
    base_fare_inr: hasLegacy ? cls.base_fare_inr : STARTER_FARES.base_fare_inr,
    per_km_rate_inr: hasLegacy ? cls.per_km_rate_inr : STARTER_FARES.per_km_rate_inr,
    wait_per_10min_inr: hasLegacy ? cls.wait_per_10min_inr : STARTER_FARES.wait_per_10min_inr,
    free_wait_minutes: hasLegacy ? cls.free_wait_minutes : STARTER_FARES.free_wait_minutes,
    two_way_multiplier:
      cls.two_way_multiplier >= 1 ? cls.two_way_multiplier : STARTER_FARES.two_way_multiplier,
  };
}

export interface HubFleetModesPanelProps {
  hubId: string;
  hubName: string;
  /** super_admin, or a hub manager with `can_edit_rates` */
  canEditRates: boolean;
}

export function HubFleetModesPanel({ hubId, hubName, canEditRates }: HubFleetModesPanelProps) {
  const { refreshConfig } = useAppConfig();
  const [loading, setLoading] = useState(true);
  const [hubModes, setHubModes] = useState<PndServiceModeKey[]>([...PND_SERVICE_MODE_KEYS]);
  const [hubModesSupported, setHubModesSupported] = useState(true);
  const [globalOff, setGlobalOff] = useState<PndServiceModeKey[]>([]);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [rates, setRates] = useState<Record<string, RateRow>>({});
  const [fareDrafts, setFareDrafts] = useState<Record<string, Record<FareKey, string>>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isRealHubUuid(hubId) || !isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [hubRes, globalRes, vtRes, rateRes] = await Promise.all([
      supabase.from('service_hubs').select('*').eq('id', hubId).maybeSingle(),
      supabase.from('pnd_service_modes').select('mode, is_enabled'),
      supabase
        .from('vehicle_types')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true }),
      supabase.from('hub_vehicle_rates').select('*').eq('hub_id', hubId),
    ]);

    if (hubRes.error) toast.error(`Could not load hub: ${hubRes.error.message}`);
    const hubRow = (hubRes.data || null) as Record<string, unknown> | null;
    const supportsHubModes = Boolean(hubRow && 'pnd_enabled_modes' in hubRow);
    setHubModesSupported(supportsHubModes || !hubRow);
    setHubModes(
      supportsHubModes ? normalizePndModeList(hubRow?.pnd_enabled_modes, []) : [...PND_SERVICE_MODE_KEYS]
    );

    setGlobalOff(
      !globalRes.error && Array.isArray(globalRes.data)
        ? (globalRes.data as Array<{ mode: string; is_enabled: boolean }>)
            .filter((r) => r.is_enabled === false)
            .map((r) => r.mode as PndServiceModeKey)
        : []
    );

    if (vtRes.error) {
      toast.error(`Could not load vehicle classes: ${vtRes.error.message}`);
    }
    const classList: ClassRow[] = ((vtRes.data || []) as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      slug: String(r.slug || ''),
      name: String(r.name || ''),
      icon: r.icon ? String(r.icon) : null,
      is_active: r.is_active !== false,
      supported_modes: normalizePndModeList(r.supported_modes),
      base_fare_inr: Number(r.base_fare_inr ?? 0),
      per_km_rate_inr: Number(r.per_km_rate_inr ?? 0),
      wait_per_10min_inr: Number(r.wait_per_10min_inr ?? 20),
      free_wait_minutes: Number(r.free_wait_minutes ?? 15),
      two_way_multiplier: Number(r.two_way_multiplier ?? 1.75),
      max_weight_kg: Number(r.max_weight_kg ?? 0),
    }));
    setClasses(classList);

    const rateMap: Record<string, RateRow> = {};
    for (const r of (rateRes.data || []) as Array<Record<string, unknown>>) {
      rateMap[String(r.vehicle_type_id)] = {
        id: String(r.id),
        vehicle_type_id: String(r.vehicle_type_id),
        is_enabled_in_hub: r.is_enabled_in_hub !== false,
        enabled_modes: Array.isArray(r.enabled_modes) ? normalizePndModeList(r.enabled_modes, []) : null,
        base_fare_inr: Number(r.base_fare_inr ?? 0),
        per_km_rate_inr: Number(r.per_km_rate_inr ?? 0),
        wait_per_10min_inr: Number(r.wait_per_10min_inr ?? 0),
        free_wait_minutes: Number(r.free_wait_minutes ?? 0),
        two_way_multiplier: Number(r.two_way_multiplier ?? 1.75),
      };
    }
    setRates(rateMap);

    const drafts: Record<string, Record<FareKey, string>> = {};
    for (const c of classList) {
      const src = rateMap[c.id] || starterForClass(c);
      drafts[c.id] = {
        base_fare_inr: String(src.base_fare_inr),
        per_km_rate_inr: String(src.per_km_rate_inr),
        wait_per_10min_inr: String(src.wait_per_10min_inr),
        free_wait_minutes: String(src.free_wait_minutes),
        two_way_multiplier: String(src.two_way_multiplier),
      };
    }
    setFareDrafts(drafts);
    setLoading(false);
  }, [hubId]);

  useEffect(() => {
    queueMicrotask(() => {
      void load();
    });
  }, [load]);

  const syncLive = useCallback(async () => {
    await refreshConfig(true).catch(() => null);
  }, [refreshConfig]);

  // ------------------------------------------------------------ hub modes
  const handleToggleHubMode = async (mode: PndServiceModeKey, next: boolean) => {
    if (!hubModesSupported) {
      toast.warning('Run the v28a migration to enable hub mode switches.');
      return;
    }
    const nextModes = next
      ? PND_SERVICE_MODE_KEYS.filter((m) => m === mode || hubModes.includes(m))
      : hubModes.filter((m) => m !== mode);
    setBusyKey(`hubmode:${mode}`);
    try {
      const { error } = await guardWrite(
        supabase.from('service_hubs').update({ pnd_enabled_modes: nextModes }).eq('id', hubId).select('id'),
        `${hubName} hub`
      );
      if (error) throw error;
      setHubModes(nextModes);
      toast.success(`${PND_SERVICE_MODE_LABELS[mode]} is now ${next ? 'available' : 'unavailable'} in ${hubName}.`);
      await syncLive();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  // ------------------------------------------------------------ class writes
  /** Writes a hub rate row: UPDATE when it exists, INSERT (inheriting global fares) otherwise. */
  const writeRate = async (
    cls: ClassRow,
    patch: Partial<Omit<RateRow, 'id' | 'vehicle_type_id'>>
  ) => {
    const existing = rates[cls.id];
    if (existing) {
      const { data, error } = await guardWrite(
        supabase.from('hub_vehicle_rates').update(patch).eq('id', existing.id).select('*'),
        `${cls.name} rate card`
      );
      if (error) throw error;
      return (Array.isArray(data) ? data[0] : data) as Record<string, unknown>;
    }
    const starter = starterForClass(cls);
    const insertPayload = {
      hub_id: hubId,
      vehicle_type_id: cls.id,
      is_enabled_in_hub: true,
      base_fare_inr: starter.base_fare_inr,
      per_km_rate_inr: starter.per_km_rate_inr,
      wait_per_10min_inr: starter.wait_per_10min_inr,
      free_wait_minutes: starter.free_wait_minutes,
      two_way_multiplier: starter.two_way_multiplier,
      ...patch,
    };
    const { data, error } = await guardWrite(
      supabase.from('hub_vehicle_rates').insert(insertPayload).select('*'),
      `${cls.name} rate card`
    );
    if (error) throw error;
    return (Array.isArray(data) ? data[0] : data) as Record<string, unknown>;
  };

  const applyRow = (cls: ClassRow, row: Record<string, unknown> | undefined) => {
    if (!row) return;
    setRates((prev) => ({
      ...prev,
      [cls.id]: {
        id: String(row.id),
        vehicle_type_id: cls.id,
        is_enabled_in_hub: row.is_enabled_in_hub !== false,
        enabled_modes: Array.isArray(row.enabled_modes) ? normalizePndModeList(row.enabled_modes, []) : null,
        base_fare_inr: Number(row.base_fare_inr ?? cls.base_fare_inr),
        per_km_rate_inr: Number(row.per_km_rate_inr ?? cls.per_km_rate_inr),
        wait_per_10min_inr: Number(row.wait_per_10min_inr ?? cls.wait_per_10min_inr),
        free_wait_minutes: Number(row.free_wait_minutes ?? cls.free_wait_minutes),
        two_way_multiplier: Number(row.two_way_multiplier ?? cls.two_way_multiplier),
      },
    }));
  };

  const handleToggleClass = async (cls: ClassRow, next: boolean) => {
    setBusyKey(`class:${cls.id}`);
    try {
      const row = await writeRate(cls, { is_enabled_in_hub: next });
      applyRow(cls, row);
      toast.success(`${cls.name} is now ${next ? 'available' : 'unavailable'} in ${hubName}.`);
      await syncLive();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleClassMode = async (cls: ClassRow, mode: PndServiceModeKey) => {
    const current = rates[cls.id]?.enabled_modes ?? cls.supported_modes;
    const next = current.includes(mode)
      ? current.filter((m) => m !== mode)
      : cls.supported_modes.filter((m) => m === mode || current.includes(m));
    if (next.length === 0) {
      toast.warning(`Keep at least one mode for ${cls.name}, or switch the class off for this hub.`);
      return;
    }
    setBusyKey(`classmode:${cls.id}:${mode}`);
    try {
      const row = await writeRate(cls, { enabled_modes: next });
      applyRow(cls, row);
      toast.success(
        `${cls.name}: ${PND_SERVICE_MODE_LABELS[mode]} ${next.includes(mode) ? 'enabled' : 'disabled'} in ${hubName}.`
      );
      await syncLive();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const fareErrors = useMemo(() => {
    const out: Record<string, string | null> = {};
    for (const [id, d] of Object.entries(fareDrafts)) {
      let msg: string | null = null;
      for (const f of FARE_FIELDS) {
        const n = Number(d[f.key]);
        if (!Number.isFinite(n) || n < f.min) {
          msg = `${f.label.replace(/[₹×m]$/, '').trim()} must be ${f.min} or more.`;
          break;
        }
      }
      out[id] = msg;
    }
    return out;
  }, [fareDrafts]);

  const isFareDirty = (cls: ClassRow) => {
    const d = fareDrafts[cls.id];
    if (!d) return false;
    const src = rates[cls.id] || starterForClass(cls);
    return FARE_FIELDS.some((f) => Number(d[f.key]) !== Number(src[f.key]));
  };

  const handleSaveFares = async (cls: ClassRow) => {
    const d = fareDrafts[cls.id];
    if (!d || fareErrors[cls.id]) {
      toast.warning(fareErrors[cls.id] || 'Check the fare values.');
      return;
    }
    setBusyKey(`fares:${cls.id}`);
    try {
      const row = await writeRate(cls, {
        base_fare_inr: Number(d.base_fare_inr),
        per_km_rate_inr: Number(d.per_km_rate_inr),
        wait_per_10min_inr: Number(d.wait_per_10min_inr),
        free_wait_minutes: Math.round(Number(d.free_wait_minutes)),
        two_way_multiplier: Number(d.two_way_multiplier),
      });
      applyRow(cls, row);
      toast.success(`${cls.name} fares saved for ${hubName}.`);
      await syncLive();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const bookableClassCount = classes.filter((c) => {
    const r = rates[c.id];
    return c.is_active && (r ? r.is_enabled_in_hub : true);
  }).length;

  return (
    <div className="space-y-4" data-testid="hub-fleet-modes-panel">
      {/* Hub modes */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[var(--ps-text)]">Service Modes in {hubName}</h3>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              Unavailable modes are greyed out in the customer Pick N Drop panel and can never be booked.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
        {!hubModesSupported && (
          <p className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-medium text-amber-800 dark:text-amber-200">
            Hub mode switches need the v28a migration (<code>service_hubs.pnd_enabled_modes</code>).
          </p>
        )}
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {PND_SERVICE_MODE_KEYS.map((mode) => {
            const Icon = PND_MODE_ICONS[mode];
            const offGlobally = globalOff.includes(mode);
            const on = hubModes.includes(mode) && !offGlobally;
            return (
              <div
                key={mode}
                data-testid={`hub-mode-${mode}`}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 ${
                  on ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Icon className={`h-4 w-4 shrink-0 ${on ? 'text-emerald-600' : 'text-[var(--ps-text-muted)]'}`} />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-[var(--ps-text)]">{PND_SERVICE_MODE_LABELS[mode]}</p>
                    <p className="text-[10px] text-[var(--ps-text-muted)]">
                      {offGlobally ? 'Off platform-wide (Super Admin)' : on ? 'Available' : 'Unavailable in this hub'}
                    </p>
                  </div>
                </div>
                {offGlobally ? (
                  <span className="inline-flex h-11 w-11 items-center justify-center" title="Disabled platform-wide">
                    <Lock className="h-4 w-4 text-[var(--ps-text-muted)]" />
                  </span>
                ) : (
                  <ModeSwitch
                    checked={hubModes.includes(mode)}
                    disabled={busyKey === `hubmode:${mode}`}
                    onChange={(next) => void handleToggleHubMode(mode, next)}
                    label={`Toggle ${PND_SERVICE_MODE_LABELS[mode]} in ${hubName}`}
                    testId={`hub-mode-toggle-${mode}`}
                  />
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Vehicle classes */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[var(--ps-text)]">Vehicle Classes in {hubName}</h3>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              {bookableClassCount} of {classes.length} classes bookable.{' '}
              {canEditRates
                ? 'You can override fares for this hub.'
                : 'Fare overrides need the "Can edit rates" permission from Super Admin.'}
            </p>
          </div>
        </div>

        {loading && classes.length === 0 ? (
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 2xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="dd-shimmer h-44 rounded-xl" />
            ))}
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 2xl:grid-cols-3">
            {classes.map((cls) => {
              const rate = rates[cls.id];
              const enabledInHub = rate ? rate.is_enabled_in_hub : true;
              const activeModes = rate?.enabled_modes ?? cls.supported_modes;
              const Icon = cls.icon ? getIconByKey(cls.icon) : Truck;
              const draft = fareDrafts[cls.id];
              const dirty = isFareDirty(cls);
              return (
                <article
                  key={cls.id}
                  data-testid={`hub-class-card-${cls.slug}`}
                  className={`flex flex-col gap-2 rounded-xl border p-3 ${
                    cls.is_active && enabledInHub ? 'border-[var(--ps-border)]' : 'border-dashed border-[var(--ps-border)] opacity-75'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--ps-surface-alt)]">
                        <Icon className="h-4 w-4 text-[var(--ps-text)]" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[var(--ps-text)]">{cls.name}</p>
                        <p className="text-[10px] text-[var(--ps-text-muted)]">
                          {cls.is_active
                            ? enabledInHub
                              ? `Available · up to ${cls.max_weight_kg} kg`
                              : 'Unavailable in this hub'
                            : 'Hidden platform-wide by Super Admin'}
                        </p>
                      </div>
                    </div>
                    {cls.is_active ? (
                      <ModeSwitch
                        checked={enabledInHub}
                        disabled={busyKey === `class:${cls.id}`}
                        onChange={(next) => void handleToggleClass(cls, next)}
                        label={`Toggle ${cls.name} in ${hubName}`}
                        testId={`hub-class-toggle-${cls.slug}`}
                      />
                    ) : (
                      <span className="inline-flex h-11 w-11 items-center justify-center" title="Hidden platform-wide">
                        <Lock className="h-4 w-4 text-[var(--ps-text-muted)]" />
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {cls.supported_modes.map((mode) => {
                      const on = activeModes.includes(mode);
                      const hubBlocked = !hubModes.includes(mode) || globalOff.includes(mode);
                      const ModeIcon = PND_MODE_ICONS[mode];
                      return (
                        <button
                          key={mode}
                          type="button"
                          aria-pressed={on}
                          disabled={!cls.is_active || !enabledInHub || busyKey === `classmode:${cls.id}:${mode}`}
                          onClick={() => void handleToggleClassMode(cls, mode)}
                          title={hubBlocked ? 'This mode is switched off for the hub' : undefined}
                          className={`inline-flex min-h-[44px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
                            on && !hubBlocked
                              ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-[var(--ps-border)] text-[var(--ps-text-muted)] line-through'
                          }`}
                        >
                          <ModeIcon className="h-3.5 w-3.5" />
                          {PND_SERVICE_MODE_LABELS[mode]}
                        </button>
                      );
                    })}
                  </div>

                  {draft && (
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {FARE_FIELDS.map((f) => (
                        <label key={f.key} className="block text-[10px] font-semibold text-[var(--ps-text-muted)]">
                          {f.label}
                          <input
                            type="number"
                            inputMode="decimal"
                            step={f.step}
                            min={f.min}
                            disabled={!canEditRates}
                            value={draft[f.key]}
                            onChange={(e) =>
                              setFareDrafts((prev) => ({
                                ...prev,
                                [cls.id]: { ...prev[cls.id], [f.key]: e.target.value },
                              }))
                            }
                            className="mt-0.5 h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-sm text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)] disabled:opacity-60"
                          />
                        </label>
                      ))}
                    </div>
                  )}
                  {dirty && fareErrors[cls.id] && (
                    <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{fareErrors[cls.id]}</p>
                  )}
                  {canEditRates && (
                    <button
                      type="button"
                      onClick={() => void handleSaveFares(cls)}
                      disabled={!dirty || Boolean(fareErrors[cls.id]) || busyKey === `fares:${cls.id}`}
                      data-testid={`hub-class-save-${cls.slug}`}
                      className="mt-auto inline-flex h-11 items-center justify-center gap-1.5 rounded-lg bg-[var(--ps-accent)] text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {rate ? 'Save hub fares' : 'Create hub rate card'}
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

export default HubFleetModesPanel;
