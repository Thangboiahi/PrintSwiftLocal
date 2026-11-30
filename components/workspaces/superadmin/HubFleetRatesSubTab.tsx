'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Lock,
  Plus,
  RefreshCw,
  Sliders,
  Truck,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { toast } from '@/components/ui/ToastProvider';
import { FormModal } from '@/components/ui/FormModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import {
  CustomSelect,
  type CustomSelectOption,
} from '@/components/ui/CustomSelect';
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
 * v30a — Tab 2 · Sub-Tab 3: Hub Fleet Rates & Availability (`hub_vehicle_rates`)
 *
 * Single Source of Truth for Pick N Drop pricing and per-hub fleet availability:
 * - Top bar with Hub Selector (`<CustomSelect />`), 1-click "Copy rates from Hub"
 *   selector, Refresh, and "+ Configure Vehicle for Hub" modal trigger.
 * - Hub Mode Availability bar (`service_hubs.pnd_enabled_modes`) respecting
 *   global `pnd_service_modes` locks.
 * - Preview-first Rate Cards (ZERO multi-input inline forms on cards):
 *   vehicle icon, name, slug, max weight, Enabled-in-Hub quick toggle, active vs
 *   unavailable modes badges, crisp read-only rate strip, and "Edit Rates & Modes"
 *   FormModal (with single-class "Copy from Hub" + starter defaults).
 * Every write chains `.select()` via `guardWrite` and fires floating toasts only.
 */

const STARTER_HUB_RATE = {
  base_fare_inr: 40,
  per_km_rate_inr: 12,
  wait_per_10min_inr: 20,
  free_wait_minutes: 15,
  two_way_multiplier: 1.75,
} as const;

interface HubSummary {
  id: string;
  name: string;
  slug: string;
  state: string;
  is_default: boolean;
  status: string;
  pnd_enabled_modes: PndServiceModeKey[];
  supports_hub_modes: boolean;
}

interface VehicleClassRow {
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
  sort_order: number;
}

interface HubRateRow {
  id: string;
  hub_id: string;
  vehicle_type_id: string;
  is_enabled_in_hub: boolean;
  enabled_modes: PndServiceModeKey[] | null;
  base_fare_inr: number;
  per_km_rate_inr: number;
  wait_per_10min_inr: number;
  free_wait_minutes: number;
  two_way_multiplier: number;
}

interface RateModalDraft {
  vehicle_type_id: string;
  is_enabled_in_hub: boolean;
  enabled_modes: PndServiceModeKey[];
  base_fare_inr: string;
  per_km_rate_inr: string;
  wait_per_10min_inr: string;
  free_wait_minutes: string;
  two_way_multiplier: string;
}

const inputClass =
  'h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)] focus:ring-2 focus:ring-[var(--ps-ring)]';

function toNum(raw: string): number {
  const n = Number(String(raw).trim());
  return Number.isFinite(n) ? n : NaN;
}

export function HubFleetRatesSubTab() {
  const { refreshConfig } = useAppConfig();

  const [hubs, setHubs] = useState<HubSummary[]>([]);
  const [selectedHubId, setSelectedHubId] = useState<string>('');
  const [globalModesOff, setGlobalModesOff] = useState<PndServiceModeKey[]>([]);
  const [classes, setClasses] = useState<VehicleClassRow[]>([]);
  const [ratesByClassId, setRatesByClassId] = useState<Record<string, HubRateRow>>({});

  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copySourceHubId, setCopySourceHubId] = useState<string>('');
  const [modalCopyHubId, setModalCopyHubId] = useState<string>('');
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  // Modal state (Edit existing/unconfigured class OR "+ Configure Vehicle for Hub")
  const [modalOpen, setModalOpen] = useState(false);
  const [isConfigurePickerMode, setIsConfigurePickerMode] = useState(false);
  const [draft, setDraft] = useState<RateModalDraft | null>(null);
  const [initialDraft, setInitialDraft] = useState<RateModalDraft | null>(null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const selectedHub = useMemo(
    () => hubs.find((h) => h.id === selectedHubId) || null,
    [hubs, selectedHubId]
  );

  // Initial hubs + global classes + global modes load
  const loadHubsAndGlobals = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [hubsRes, globalModesRes, vtRes] = await Promise.all([
        supabase
          .from('service_hubs')
          .select('*')
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true }),
        supabase.from('pnd_service_modes').select('mode, is_enabled'),
        supabase
          .from('vehicle_types')
          .select('*')
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true }),
      ]);

      if (hubsRes.error) {
        toast.error(`Could not load hubs: ${hubsRes.error.message}`);
      } else {
        const list: HubSummary[] = ((hubsRes.data || []) as Array<Record<string, unknown>>).map(
          (r) => {
            const supportsHubModes = 'pnd_enabled_modes' in r;
            return {
              id: String(r.id),
              name: String(r.name || 'Hub'),
              slug: String(r.slug || ''),
              state: String(r.state || ''),
              is_default: Boolean(r.is_default),
              status: String(r.status || 'active'),
              pnd_enabled_modes: supportsHubModes
                ? normalizePndModeList(r.pnd_enabled_modes, [])
                : [...PND_SERVICE_MODE_KEYS],
              supports_hub_modes: supportsHubModes,
            };
          }
        );
        setHubs(list);
        setSelectedHubId((prev) => {
          if (prev && list.some((h) => h.id === prev)) return prev;
          const primary = list.find((h) => h.is_default) || list[0];
          return primary?.id || '';
        });
      }

      if (!globalModesRes.error && Array.isArray(globalModesRes.data)) {
        setGlobalModesOff(
          (globalModesRes.data as Array<{ mode: string; is_enabled: boolean }>)
            .filter((r) => r.is_enabled === false)
            .map((r) => r.mode as PndServiceModeKey)
        );
      } else {
        setGlobalModesOff([]);
      }

      if (vtRes.error) {
        toast.error(`Could not load vehicle classes: ${vtRes.error.message}`);
      } else {
        setClasses(
          ((vtRes.data || []) as Array<Record<string, unknown>>).map((r) => ({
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
            sort_order: Number(r.sort_order ?? 0),
          }))
        );
      }
    } catch (err) {
      toast.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRatesForHub = useCallback(async (hubId: string) => {
    if (!hubId || !isSupabaseConfigured()) {
      setRatesByClassId({});
      return;
    }
    const { data, error } = await supabase
      .from('hub_vehicle_rates')
      .select('*')
      .eq('hub_id', hubId);

    if (error) {
      toast.error(`Could not load hub rate cards: ${error.message}`);
      return;
    }

    const map: Record<string, HubRateRow> = {};
    for (const r of (data || []) as Array<Record<string, unknown>>) {
      const vtId = String(r.vehicle_type_id);
      map[vtId] = {
        id: String(r.id),
        hub_id: String(r.hub_id),
        vehicle_type_id: vtId,
        is_enabled_in_hub: r.is_enabled_in_hub !== false,
        enabled_modes: Array.isArray(r.enabled_modes)
          ? normalizePndModeList(r.enabled_modes, [])
          : null,
        base_fare_inr: Number(r.base_fare_inr ?? 0),
        per_km_rate_inr: Number(r.per_km_rate_inr ?? 0),
        wait_per_10min_inr: Number(r.wait_per_10min_inr ?? 20),
        free_wait_minutes: Number(r.free_wait_minutes ?? 15),
        two_way_multiplier: Number(r.two_way_multiplier ?? 1.75),
      };
    }
    setRatesByClassId(map);
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadHubsAndGlobals();
    });
  }, [loadHubsAndGlobals]);

  useEffect(() => {
    if (!selectedHubId) return;
    queueMicrotask(() => {
      void loadRatesForHub(selectedHubId);
    });
  }, [selectedHubId, loadRatesForHub]);

  const refreshAll = useCallback(async () => {
    await loadHubsAndGlobals();
    if (selectedHubId) {
      await loadRatesForHub(selectedHubId);
    }
    await refreshConfig(true).catch(() => null);
  }, [loadHubsAndGlobals, loadRatesForHub, selectedHubId, refreshConfig]);

  // ---------------------------------------------------------------- Hub Mode Toggle
  const handleToggleHubMode = async (mode: PndServiceModeKey, next: boolean) => {
    if (!selectedHub) return;
    if (!selectedHub.supports_hub_modes) {
      toast.warning('Run the v28a migration to enable per-hub mode switches.');
      return;
    }
    const nextModes = next
      ? PND_SERVICE_MODE_KEYS.filter(
          (m) => m === mode || selectedHub.pnd_enabled_modes.includes(m)
        )
      : selectedHub.pnd_enabled_modes.filter((m) => m !== mode);

    setBusyKey(`hub-mode:${mode}`);
    try {
      const { error } = await guardWrite(
        supabase
          .from('service_hubs')
          .update({ pnd_enabled_modes: nextModes })
          .eq('id', selectedHub.id)
          .select('id'),
        `${selectedHub.name} modes`
      );
      if (error) throw error;
      setHubs((prev) =>
        prev.map((h) =>
          h.id === selectedHub.id ? { ...h, pnd_enabled_modes: nextModes } : h
        )
      );
      toast.success(
        `${PND_SERVICE_MODE_LABELS[mode]} is now ${next ? 'available' : 'unavailable'} in ${selectedHub.name}.`
      );
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  /** Sensible starter rates when enabling/configuring a class with no hub_vehicle_rates row yet. */
  const resolveStarterFares = useCallback((cls: VehicleClassRow) => {
    const hasLegacyPositive = cls.base_fare_inr > 0 || cls.per_km_rate_inr > 0;
    return {
      base_fare_inr: hasLegacyPositive ? cls.base_fare_inr : STARTER_HUB_RATE.base_fare_inr,
      per_km_rate_inr: hasLegacyPositive ? cls.per_km_rate_inr : STARTER_HUB_RATE.per_km_rate_inr,
      wait_per_10min_inr: hasLegacyPositive
        ? cls.wait_per_10min_inr
        : STARTER_HUB_RATE.wait_per_10min_inr,
      free_wait_minutes: hasLegacyPositive
        ? cls.free_wait_minutes
        : STARTER_HUB_RATE.free_wait_minutes,
      two_way_multiplier:
        cls.two_way_multiplier >= 1
          ? cls.two_way_multiplier
          : STARTER_HUB_RATE.two_way_multiplier,
    };
  }, []);

  // ---------------------------------------------------------------- Copy All Rates From Another Hub
  const handleCopyAllRatesFromHub = async (sourceHubId: string) => {
    setCopySourceHubId('');
    if (!selectedHub || !sourceHubId || sourceHubId === selectedHub.id) return;
    const sourceHub = hubs.find((h) => h.id === sourceHubId);
    if (!sourceHub) return;

    const ok = await confirm({
      title: `Copy rates from ${sourceHub.name}?`,
      description: `Copies all configured vehicle rate cards and per-class enabled modes from ${sourceHub.name} into ${selectedHub.name}. Existing rate cards in ${selectedHub.name} for those classes will be overwritten.`,
      confirmLabel: 'Copy Rate Cards',
      variant: 'warning',
    });
    if (!ok) return;

    setBusyKey(`copy-hub:${sourceHubId}`);
    try {
      const { data: sourceRows, error: fetchErr } = await supabase
        .from('hub_vehicle_rates')
        .select('*')
        .eq('hub_id', sourceHubId);
      if (fetchErr) throw fetchErr;

      const list = (sourceRows || []) as Array<Record<string, unknown>>;
      if (list.length === 0) {
        toast.warning(`${sourceHub.name} has no configured rate cards to copy yet.`);
        return;
      }

      const upsertRows = list.map((r) => ({
        hub_id: selectedHub.id,
        vehicle_type_id: String(r.vehicle_type_id),
        is_enabled_in_hub: r.is_enabled_in_hub !== false,
        enabled_modes: Array.isArray(r.enabled_modes)
          ? normalizePndModeList(r.enabled_modes, [])
          : null,
        base_fare_inr: Number(r.base_fare_inr ?? STARTER_HUB_RATE.base_fare_inr),
        per_km_rate_inr: Number(r.per_km_rate_inr ?? STARTER_HUB_RATE.per_km_rate_inr),
        wait_per_10min_inr: Number(r.wait_per_10min_inr ?? STARTER_HUB_RATE.wait_per_10min_inr),
        free_wait_minutes: Number(r.free_wait_minutes ?? STARTER_HUB_RATE.free_wait_minutes),
        two_way_multiplier: Number(r.two_way_multiplier ?? STARTER_HUB_RATE.two_way_multiplier),
      }));

      const { error: upsertErr } = await guardWrite(
        supabase
          .from('hub_vehicle_rates')
          .upsert(upsertRows, { onConflict: 'hub_id,vehicle_type_id' })
          .select('id'),
        `Copy rates from ${sourceHub.name} to ${selectedHub.name}`
      );
      if (upsertErr) throw upsertErr;

      await loadRatesForHub(selectedHub.id);
      await refreshConfig(true).catch(() => null);
      toast.success(
        `Copied ${upsertRows.length} rate ${upsertRows.length === 1 ? 'card' : 'cards'} from ${sourceHub.name} to ${selectedHub.name}.`
      );
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  // ---------------------------------------------------------------- Quick Class Enabled-in-Hub Toggle
  const handleQuickToggleClassInHub = async (cls: VehicleClassRow, next: boolean) => {
    if (!selectedHub) return;
    setBusyKey(`hub-class:${cls.id}`);
    try {
      const existing = ratesByClassId[cls.id];
      const starter = resolveStarterFares(cls);
      const query = existing
        ? supabase
            .from('hub_vehicle_rates')
            .update({ is_enabled_in_hub: next })
            .eq('id', existing.id)
            .select('*')
        : supabase
            .from('hub_vehicle_rates')
            .insert({
              hub_id: selectedHub.id,
              vehicle_type_id: cls.id,
              is_enabled_in_hub: next,
              enabled_modes: cls.supported_modes,
              base_fare_inr: starter.base_fare_inr,
              per_km_rate_inr: starter.per_km_rate_inr,
              wait_per_10min_inr: starter.wait_per_10min_inr,
              free_wait_minutes: starter.free_wait_minutes,
              two_way_multiplier: starter.two_way_multiplier,
            })
            .select('*');

      const { data, error } = await guardWrite(query, `${cls.name} in ${selectedHub.name}`);
      if (error) throw error;
      const saved = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
      if (saved) {
        setRatesByClassId((prev) => ({
          ...prev,
          [cls.id]: {
            id: String(saved.id),
            hub_id: selectedHub.id,
            vehicle_type_id: cls.id,
            is_enabled_in_hub: saved.is_enabled_in_hub !== false,
            enabled_modes: Array.isArray(saved.enabled_modes)
              ? normalizePndModeList(saved.enabled_modes, [])
              : null,
            base_fare_inr: Number(saved.base_fare_inr ?? starter.base_fare_inr),
            per_km_rate_inr: Number(saved.per_km_rate_inr ?? starter.per_km_rate_inr),
            wait_per_10min_inr: Number(saved.wait_per_10min_inr ?? starter.wait_per_10min_inr),
            free_wait_minutes: Number(saved.free_wait_minutes ?? starter.free_wait_minutes),
            two_way_multiplier: Number(saved.two_way_multiplier ?? starter.two_way_multiplier),
          },
        }));
      }
      toast.success(
        `${cls.name} is now ${next ? 'enabled' : 'disabled'} in ${selectedHub.name}.`
      );
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  // ---------------------------------------------------------------- Modal: Edit Rates & Modes / Configure Vehicle
  const buildDraftForClass = useCallback(
    (cls: VehicleClassRow): RateModalDraft => {
      const rate = ratesByClassId[cls.id];
      const starter = resolveStarterFares(cls);
      return {
        vehicle_type_id: cls.id,
        is_enabled_in_hub: rate ? rate.is_enabled_in_hub : true,
        enabled_modes: rate?.enabled_modes ?? cls.supported_modes,
        base_fare_inr: String(rate?.base_fare_inr ?? starter.base_fare_inr),
        per_km_rate_inr: String(rate?.per_km_rate_inr ?? starter.per_km_rate_inr),
        wait_per_10min_inr: String(rate?.wait_per_10min_inr ?? starter.wait_per_10min_inr),
        free_wait_minutes: String(rate?.free_wait_minutes ?? starter.free_wait_minutes),
        two_way_multiplier: String(rate?.two_way_multiplier ?? starter.two_way_multiplier),
      };
    },
    [ratesByClassId, resolveStarterFares]
  );

  const unconfiguredClasses = useMemo(
    () => classes.filter((c) => !ratesByClassId[c.id]),
    [classes, ratesByClassId]
  );

  const openEditModal = (cls: VehicleClassRow) => {
    const d = buildDraftForClass(cls);
    setIsConfigurePickerMode(false);
    setDraft(d);
    setInitialDraft(d);
    setTouched({});
    setSubmitAttempted(false);
    setModalOpen(true);
  };

  const openConfigureVehicleModal = () => {
    const firstCandidate = unconfiguredClasses[0] || classes[0];
    if (!firstCandidate) {
      toast.warning('Create a global Vehicle Class first under Vehicle Classes & Modes.');
      return;
    }
    const d = buildDraftForClass(firstCandidate);
    setIsConfigurePickerMode(true);
    setDraft(d);
    setInitialDraft(d);
    setTouched({});
    setSubmitAttempted(false);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setDraft(null);
  };

  const activeDraftClass = useMemo(
    () => (draft ? classes.find((c) => c.id === draft.vehicle_type_id) || null : null),
    [draft, classes]
  );

  const modalErrors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!draft) return e;
    if (!draft.vehicle_type_id) e.vehicle_type_id = 'Select a vehicle class.';
    if (draft.is_enabled_in_hub && draft.enabled_modes.length === 0) {
      e.enabled_modes = 'Select at least one enabled mode, or disable the class for this hub.';
    }
    for (const k of ['base_fare_inr', 'per_km_rate_inr', 'wait_per_10min_inr'] as const) {
      const v = toNum(draft[k]);
      if (!(v >= 0)) e[k] = 'Must be 0 or more.';
    }
    const fw = toNum(draft.free_wait_minutes);
    if (!(fw >= 0) || !Number.isInteger(fw)) e.free_wait_minutes = 'Whole minutes, 0 or more.';
    const mult = toNum(draft.two_way_multiplier);
    if (!(mult >= 1)) e.two_way_multiplier = 'Must be 1.0 or more.';
    return e;
  }, [draft]);

  const showErr = (k: string) => Boolean(touched[k] || submitAttempted);

  const handleCopySingleClassFromHub = async (sourceHubId: string) => {
    setModalCopyHubId('');
    if (!activeDraftClass || !draft || !sourceHubId) return;
    const sourceHub = hubs.find((h) => h.id === sourceHubId);
    try {
      const { data, error } = await supabase
        .from('hub_vehicle_rates')
        .select('*')
        .eq('hub_id', sourceHubId)
        .eq('vehicle_type_id', activeDraftClass.id)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        toast.warning(
          `${sourceHub?.name || 'Selected hub'} has no rate card saved for ${activeDraftClass.name} yet.`
        );
        return;
      }
      const r = data as Record<string, unknown>;
      setDraft({
        ...draft,
        enabled_modes: Array.isArray(r.enabled_modes)
          ? normalizePndModeList(r.enabled_modes, activeDraftClass.supported_modes)
          : [...activeDraftClass.supported_modes],
        base_fare_inr: String(r.base_fare_inr ?? STARTER_HUB_RATE.base_fare_inr),
        per_km_rate_inr: String(r.per_km_rate_inr ?? STARTER_HUB_RATE.per_km_rate_inr),
        wait_per_10min_inr: String(r.wait_per_10min_inr ?? STARTER_HUB_RATE.wait_per_10min_inr),
        free_wait_minutes: String(r.free_wait_minutes ?? STARTER_HUB_RATE.free_wait_minutes),
        two_way_multiplier: String(r.two_way_multiplier ?? STARTER_HUB_RATE.two_way_multiplier),
      });
      toast.info(`Loaded ${activeDraftClass.name} rates from ${sourceHub?.name || 'source hub'}. Click Save to apply.`);
    } catch (err) {
      toast.error(err);
    }
  };

  const handleSubmitRateModal = async () => {
    if (!draft || !selectedHub || !activeDraftClass) return;

    const payload = {
      hub_id: selectedHub.id,
      vehicle_type_id: activeDraftClass.id,
      is_enabled_in_hub: draft.is_enabled_in_hub,
      enabled_modes: draft.enabled_modes,
      base_fare_inr: toNum(draft.base_fare_inr),
      per_km_rate_inr: toNum(draft.per_km_rate_inr),
      wait_per_10min_inr: toNum(draft.wait_per_10min_inr),
      free_wait_minutes: Math.round(toNum(draft.free_wait_minutes)),
      two_way_multiplier: toNum(draft.two_way_multiplier),
    };

    const existing = ratesByClassId[activeDraftClass.id];
    const query = existing
      ? supabase
          .from('hub_vehicle_rates')
          .update(payload)
          .eq('id', existing.id)
          .select('*')
      : supabase
          .from('hub_vehicle_rates')
          .upsert(payload, { onConflict: 'hub_id,vehicle_type_id' })
          .select('*');

    const { error } = await guardWrite(
      query,
      `${activeDraftClass.name} rate card for ${selectedHub.name}`
    );
    if (error) throw new Error(error.message);

    closeModal();
    await loadRatesForHub(selectedHub.id);
    await refreshConfig(true).catch(() => null);
  };

  const hubOptions: CustomSelectOption[] = useMemo(
    () =>
      hubs.map((h) => ({
        value: h.id,
        label: `${h.name}${h.is_default ? ' (Primary)' : ''}`,
        description: `${h.state} · ${h.status}`,
      })),
    [hubs]
  );

  const otherHubOptions: CustomSelectOption[] = useMemo(
    () =>
      hubs
        .filter((h) => h.id !== selectedHubId)
        .map((h) => ({
          value: h.id,
          label: `Copy from ${h.name}`,
          description: h.state || h.slug,
        })),
    [hubs, selectedHubId]
  );

  const configureClassOptions: CustomSelectOption[] = useMemo(() => {
    const pool = unconfiguredClasses.length > 0 ? unconfiguredClasses : classes;
    return pool.map((c) => ({
      value: c.id,
      label: c.name,
      description: `${c.slug} · Max ${c.max_weight_kg} kg`,
    }));
  }, [unconfiguredClasses, classes]);

  const bookableCount = useMemo(
    () =>
      classes.filter((c) => {
        const rate = ratesByClassId[c.id];
        return c.is_active && (rate ? rate.is_enabled_in_hub : true);
      }).length,
    [classes, ratesByClassId]
  );

  return (
    <div className="space-y-5" data-testid="hub-fleet-rates-subtab">
      {/* ================================================================= */}
      {/* TOP BAR: HUB SELECTOR + REFRESH + CONFIGURE VEHICLE               */}
      {/* ================================================================= */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Truck className="h-4 w-4 text-[var(--ps-accent)]" />
              <h3 className="text-sm font-bold text-[var(--ps-text)]">
                Hub Fleet Rates &amp; Availability
              </h3>
              {selectedHub && (
                <span className="rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]">
                  {bookableCount} / {classes.length} bookable
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Single source of truth for Pick N Drop fares and local availability per hub. Read-only cards keep scanning crisp — click <strong>Edit Rates &amp; Modes</strong> to adjust fares.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[13rem] flex-1 sm:flex-none">
              <CustomSelect
                ariaLabel="Select Service Hub"
                value={selectedHubId}
                onChange={setSelectedHubId}
                options={hubOptions}
                placeholder="Select hub…"
                testId="hub-rates-hub-selector"
              />
            </div>
            {otherHubOptions.length > 0 && selectedHub && (
              <div className="min-w-[12.5rem] flex-1 sm:flex-none">
                <CustomSelect
                  ariaLabel="Copy rates from another hub"
                  value={copySourceHubId}
                  onChange={(srcId) => void handleCopyAllRatesFromHub(srcId)}
                  options={otherHubOptions}
                  placeholder="Copy rates from Hub…"
                  disabled={Boolean(busyKey)}
                  testId="hub-rates-copy-from-hub"
                />
              </div>
            )}
            <button
              type="button"
              onClick={() => void refreshAll()}
              aria-label="Refresh hub fleet rates"
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={openConfigureVehicleModal}
              disabled={!selectedHub || classes.length === 0}
              data-testid="configure-vehicle-for-hub-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs transition hover:opacity-95 disabled:opacity-45 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>
                {unconfiguredClasses.length > 0
                  ? `Configure Vehicle (${unconfiguredClasses.length})`
                  : 'Configure Vehicle'}
              </span>
            </button>
          </div>
        </div>

        {/* HUB MODE AVAILABILITY BAR */}
        {selectedHub && (
          <div className="border-t border-[var(--ps-border)] pt-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-[var(--ps-text)]">
                Mode Availability in {selectedHub.name}
              </p>
              <span className="text-[11px] text-[var(--ps-text-muted)]">
                Unavailable modes are disabled in customer Pick N Drop
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {PND_SERVICE_MODE_KEYS.map((mode) => {
                const Icon = PND_MODE_ICONS[mode];
                const offGlobally = globalModesOff.includes(mode);
                const onInHub = selectedHub.pnd_enabled_modes.includes(mode);
                const effectiveOn = onInHub && !offGlobally;
                return (
                  <div
                    key={mode}
                    data-testid={`superadmin-hub-mode-${mode}`}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 ${
                      effectiveOn
                        ? 'border-emerald-500/40 bg-emerald-500/5'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] opacity-80'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          effectiveOn ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--ps-text-muted)]'
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-[var(--ps-text)]">
                          {PND_SERVICE_MODE_LABELS[mode]}
                        </p>
                        <p className="truncate text-[10px] text-[var(--ps-text-muted)]">
                          {offGlobally
                            ? 'Disabled globally'
                            : effectiveOn
                              ? `Available in ${selectedHub.name}`
                              : `Unavailable in ${selectedHub.name}`}
                        </p>
                      </div>
                    </div>
                    {offGlobally ? (
                      <span
                        className="inline-flex h-11 w-11 items-center justify-center text-[var(--ps-text-muted)]"
                        title="Switched off in Global Service Modes"
                      >
                        <Lock className="h-4 w-4" />
                      </span>
                    ) : (
                      <ModeSwitch
                        checked={onInHub}
                        disabled={busyKey === `hub-mode:${mode}`}
                        onChange={(next) => void handleToggleHubMode(mode, next)}
                        label={`Toggle ${PND_SERVICE_MODE_LABELS[mode]} in ${selectedHub.name}`}
                        testId={`superadmin-hub-mode-switch-${mode}`}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* ================================================================= */}
      {/* PREVIEW-FIRST RATE CARDS (Zero Multi-Input Inline Forms)          */}
      {/* ================================================================= */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs">
        {loading && classes.length === 0 ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="dd-shimmer h-44 rounded-2xl" />
            ))}
          </div>
        ) : classes.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--ps-border)] px-4 py-8 text-center text-xs text-[var(--ps-text-muted)]">
            No global vehicle classes exist yet. Add classes under <strong>Vehicle Classes &amp; Modes</strong> first.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {classes.map((cls) => {
              const rate = ratesByClassId[cls.id];
              const isConfigured = Boolean(rate);
              const enabledInHub = rate ? rate.is_enabled_in_hub : true;
              const classModesInHub = rate?.enabled_modes ?? cls.supported_modes;
              const starter = resolveStarterFares(cls);
              const effectiveBase = rate?.base_fare_inr ?? starter.base_fare_inr;
              const effectivePerKm = rate?.per_km_rate_inr ?? starter.per_km_rate_inr;
              const effectiveWait = rate?.wait_per_10min_inr ?? starter.wait_per_10min_inr;
              const effectiveFreeWait = rate?.free_wait_minutes ?? starter.free_wait_minutes;
              const effectiveRT = rate?.two_way_multiplier ?? starter.two_way_multiplier;
              const hubModes = selectedHub?.pnd_enabled_modes ?? [...PND_SERVICE_MODE_KEYS];

              return (
                <article
                  key={cls.id}
                  data-testid={`hub-rate-card-${cls.slug}`}
                  className={`flex flex-col gap-3 rounded-2xl border bg-[var(--ps-bg)] p-3.5 ${
                    cls.is_active && enabledInHub
                      ? 'border-[var(--ps-border)]'
                      : 'border-dashed border-[var(--ps-border)] opacity-75'
                  }`}
                >
                  {/* Card Header: Icon + Name + Slug + Enabled Toggle */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-surface-alt)] text-[var(--ps-text)]">
                        {React.createElement(getIconByKey(cls.icon || 'truck'), {
                          className: 'h-5 w-5',
                          'aria-hidden': true,
                        })}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h4 className="truncate text-sm font-bold text-[var(--ps-text)]">
                            {cls.name}
                          </h4>
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                              isConfigured
                                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {isConfigured ? 'Hub Rate Active' : 'Starter Rate'}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-[var(--ps-text-muted)]">
                          <span className="font-mono">{cls.slug}</span> · Max {cls.max_weight_kg} kg
                        </p>
                      </div>
                    </div>

                    {cls.is_active ? (
                      <ModeSwitch
                        checked={enabledInHub}
                        disabled={busyKey === `hub-class:${cls.id}` || !selectedHub}
                        onChange={(next) => void handleQuickToggleClassInHub(cls, next)}
                        label={`Enable ${cls.name} in ${selectedHub?.name || 'hub'}`}
                        testId={`hub-rate-enable-${cls.slug}`}
                      />
                    ) : (
                      <span
                        className="inline-flex h-11 w-11 items-center justify-center text-[var(--ps-text-muted)]"
                        title="Hidden globally under Vehicle Classes"
                      >
                        <Lock className="h-4 w-4" />
                      </span>
                    )}
                  </div>

                  {/* Active vs Unavailable Modes Badges */}
                  <div className="flex flex-wrap gap-1.5">
                    {cls.supported_modes.map((mode) => {
                      const ModeIcon = PND_MODE_ICONS[mode];
                      const globalBlocked = globalModesOff.includes(mode);
                      const hubBlocked = !hubModes.includes(mode);
                      const classEnabled = classModesInHub.includes(mode);
                      const isLive =
                        cls.is_active && enabledInHub && classEnabled && !globalBlocked && !hubBlocked;
                      const blockedLabel = globalBlocked
                        ? 'Off globally'
                        : hubBlocked
                          ? 'Off in hub'
                          : !classEnabled
                            ? 'Off for class'
                            : 'Class disabled';
                      return (
                        <span
                          key={mode}
                          title={isLive ? `${PND_SERVICE_MODE_LABELS[mode]} live` : blockedLabel}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                            isLive
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] line-through opacity-65'
                          }`}
                        >
                          <ModeIcon className="h-3 w-3" />
                          <span>{PND_SERVICE_MODE_LABELS[mode]}</span>
                        </span>
                      );
                    })}
                  </div>

                  {/* Crisp Read-Only Rate Strip */}
                  <div className="rounded-xl border border-[var(--ps-border)]/70 bg-[var(--ps-surface)] px-3 py-2 text-xs text-[var(--ps-text-muted)]">
                    <span className="font-bold text-[var(--ps-text)]">Base ₹{effectiveBase}</span>
                    {' · '}
                    <span className="font-semibold text-[var(--ps-text)]">₹{effectivePerKm}/km</span>
                    {' · '}
                    <span>Wait ₹{effectiveWait}/10m</span>
                    {' · '}
                    <span>Free {effectiveFreeWait}m</span>
                    {' · '}
                    <span>RT {effectiveRT}×</span>
                  </div>

                  {/* Single Primary Card Action: Edit Rates & Modes Modal */}
                  <button
                    type="button"
                    onClick={() => openEditModal(cls)}
                    disabled={!selectedHub}
                    data-testid={`edit-hub-rate-btn-${cls.slug}`}
                    className="mt-auto inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)] cursor-pointer disabled:opacity-45"
                  >
                    <Sliders className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>Edit Rates &amp; Modes</span>
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* ================================================================= */}
      {/* MODAL: EDIT / CONFIGURE HUB RATES & MODES                         */}
      {/* ================================================================= */}
      {draft && activeDraftClass && selectedHub && (
        <FormModal
          isOpen={modalOpen}
          title={
            isConfigurePickerMode
              ? `Configure Vehicle for ${selectedHub.name}`
              : `${activeDraftClass.name} — ${selectedHub.name} Rates & Modes`
          }
          subtitle="Sets live Pick N Drop fares and available service modes for this hub."
          hints={[
            'Modes toggled off here apply strictly to this vehicle class in this hub.',
            'Use "Copy from Hub" to reuse another hub’s rate card for this vehicle class before saving.',
          ]}
          isDirty={
            isConfigurePickerMode || JSON.stringify(draft) !== JSON.stringify(initialDraft)
          }
          isValid={Object.keys(modalErrors).length === 0}
          validationSummary={submitAttempted ? Object.values(modalErrors) : []}
          onSubmitAttempt={() => setSubmitAttempted(true)}
          submitLabel="Save Hub Rates & Modes"
          confirmSubmitTitle={`Save ${activeDraftClass.name} rates for ${selectedHub.name}?`}
          confirmSubmitDescription={`Updates Base ₹${draft.base_fare_inr}, ₹${draft.per_km_rate_inr}/km, and mode availability immediately for ${selectedHub.name}.`}
          successToastMessage={`${activeDraftClass.name} rates saved for ${selectedHub.name}.`}
          onSubmit={handleSubmitRateModal}
          onClose={closeModal}
        >
          <div className="space-y-4">
            {isConfigurePickerMode && (
              <div>
                <span className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                  Vehicle Class *
                </span>
                <CustomSelect
                  ariaLabel="Select Vehicle Class"
                  value={draft.vehicle_type_id}
                  onChange={(nextId) => {
                    const cls = classes.find((c) => c.id === nextId);
                    if (cls) {
                      const nextDraft = buildDraftForClass(cls);
                      setDraft(nextDraft);
                      setInitialDraft(nextDraft);
                    }
                  }}
                  options={configureClassOptions}
                />
              </div>
            )}

            {/* Live Preview Strip + Copy from Hub inside Modal */}
            <div className="flex flex-col gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--ps-surface-alt)] text-[var(--ps-text)]">
                  {React.createElement(getIconByKey(activeDraftClass.icon || 'truck'), {
                    className: 'h-4 w-4',
                    'aria-hidden': true,
                  })}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-[var(--ps-text)]">
                    {activeDraftClass.name} in {selectedHub.name}
                  </p>
                  <p className="truncate text-[11px] text-[var(--ps-text-muted)]">
                    Base ₹{draft.base_fare_inr || '0'} · ₹{draft.per_km_rate_inr || '0'}/km · Wait ₹
                    {draft.wait_per_10min_inr || '0'}/10m · Free {draft.free_wait_minutes || '0'}m · RT{' '}
                    {draft.two_way_multiplier || '1'}×
                  </p>
                </div>
              </div>
              {otherHubOptions.length > 0 && (
                <div className="flex shrink-0 items-center gap-1.5 sm:w-48">
                  <Copy className="hidden h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)] sm:block" />
                  <CustomSelect
                    ariaLabel="Copy rate card from another hub"
                    value={modalCopyHubId}
                    onChange={(srcId) => void handleCopySingleClassFromHub(srcId)}
                    options={otherHubOptions}
                    placeholder="Copy from Hub…"
                    size="sm"
                    testId="modal-copy-rate-from-hub"
                  />
                </div>
              )}
            </div>

            {/* Hub Enabled Switch */}
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] px-3 py-1">
              <div>
                <p className="text-xs font-semibold text-[var(--ps-text)]">
                  Enabled in {selectedHub.name}
                </p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Turn off to hide this vehicle class in {selectedHub.name} without deleting fares.
                </p>
              </div>
              <ModeSwitch
                checked={draft.is_enabled_in_hub}
                onChange={(next) =>
                  setDraft((prev) => (prev ? { ...prev, is_enabled_in_hub: next } : prev))
                }
                label="Enabled in hub"
              />
            </div>

            {/* Per-Class Hub Modes Checkboxes */}
            <fieldset>
              <legend className="text-xs font-semibold text-[var(--ps-text)]">
                Enabled Modes for {activeDraftClass.name} in {selectedHub.name}
              </legend>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {activeDraftClass.supported_modes.map((mode) => {
                  const ModeIcon = PND_MODE_ICONS[mode];
                  const checked = draft.enabled_modes.includes(mode);
                  const blockedByHubOrGlobal =
                    globalModesOff.includes(mode) ||
                    !selectedHub.pnd_enabled_modes.includes(mode);
                  return (
                    <label
                      key={mode}
                      className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                        checked
                          ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-[var(--ps-border)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-emerald-600"
                        checked={checked}
                        onChange={() => {
                          setTouched((t) => ({ ...t, enabled_modes: true }));
                          setDraft((prev) => {
                            if (!prev) return prev;
                            const next = prev.enabled_modes.includes(mode)
                              ? prev.enabled_modes.filter((m) => m !== mode)
                              : activeDraftClass.supported_modes.filter(
                                  (m) => m === mode || prev.enabled_modes.includes(m)
                                );
                            return { ...prev, enabled_modes: next };
                          });
                        }}
                      />
                      <ModeIcon className="h-3.5 w-3.5" />
                      <span>{PND_SERVICE_MODE_LABELS[mode]}</span>
                      {blockedByHubOrGlobal && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                          Paused
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
              {showErr('enabled_modes') && modalErrors.enabled_modes && (
                <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                  {modalErrors.enabled_modes}
                </p>
              )}
            </fieldset>

            {/* Fare Inputs */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(
                [
                  ['base_fare_inr', 'Base fare (₹)', '0.5'],
                  ['per_km_rate_inr', 'Per-km rate (₹)', '0.5'],
                  ['wait_per_10min_inr', 'Wait charge / 10 min (₹)', '0.5'],
                  ['free_wait_minutes', 'Free wait (minutes)', '1'],
                  ['two_way_multiplier', 'Round-trip multiplier (×)', '0.05'],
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
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, [key]: e.target.value } : prev))
                    }
                    onBlur={() => setTouched((t) => ({ ...t, [key]: true }))}
                  />
                  {showErr(key) && modalErrors[key] && (
                    <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                      {modalErrors[key]}
                    </p>
                  )}
                </label>
              ))}
            </div>
          </div>
        </FormModal>
      )}
      {confirmDialog}
    </div>
  );
}

export default HubFleetRatesSubTab;
