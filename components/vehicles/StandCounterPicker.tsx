'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Building2, Loader2, MapPin, Navigation2, ShieldCheck } from 'lucide-react';
import { CustomSelectModal, type CustomSelectOption } from '@/components/ui/CustomSelectModal';
import { toast } from '@/components/ui/ToastProvider';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export type StandMode = 'independent' | 'public_stand' | 'booking_counter';

export interface StandLocationOptionMeta {
  id: string;
  label: string;
  address: string;
  lat: number | null;
  lng: number | null;
}

export interface VehicleStandLinkRow {
  id: string;
  title: string;
  origin_hub_id?: string | null;
  stand_mode?: StandMode | null;
  transport_stand_id?: string | null;
  counter_listing_id?: string | null;
  counter_link_status?: string | null;
  allow_counter_staff_ops?: boolean | null;
}

export interface StandCounterControlledValue {
  standMode: StandMode;
  transportStandId: string;
  counterListingId: string;
  allowCounterStaffOps: boolean;
}

export function StandCounterPicker({
  vehicle,
  controlledValue,
  onControlledChange,
  onLocationResolved,
  hideSaveButton = false,
  errorText,
  onUpdated,
}: {
  vehicle: VehicleStandLinkRow;
  /** Controlled mode inside Vehicle FormModal — persisted atomically with modal Save */
  controlledValue?: StandCounterControlledValue;
  onControlledChange?: (next: StandCounterControlledValue) => void;
  /** Fired whenever the selected public stand or booking counter resolves to locality/coords */
  onLocationResolved?: (meta: StandLocationOptionMeta | null) => void;
  hideSaveButton?: boolean;
  errorText?: string | null;
  onUpdated?: () => void;
}) {
  const isControlled = Boolean(controlledValue && onControlledChange);
  const [internalMode, setInternalMode] = useState<StandMode>(
    (vehicle.stand_mode as StandMode) || 'independent'
  );
  const [internalStandId, setInternalStandId] = useState<string>(vehicle.transport_stand_id || '');
  const [internalCounterId, setInternalCounterId] = useState<string>(vehicle.counter_listing_id || '');
  const [internalAllowOps, setInternalAllowOps] = useState<boolean>(Boolean(vehicle.allow_counter_staff_ops));

  const mode = isControlled ? controlledValue!.standMode : internalMode;
  const standId = isControlled ? controlledValue!.transportStandId : internalStandId;
  const counterId = isControlled ? controlledValue!.counterListingId : internalCounterId;
  const allowOps = isControlled ? controlledValue!.allowCounterStaffOps : internalAllowOps;

  const [stands, setStands] = useState<
    Array<{ id: string; name: string; address: string | null; lat: number | null; lng: number | null }>
  >([]);
  const [counters, setCounters] = useState<
    Array<{ id: string; title: string; locality: string | null; lat: number | null; lng: number | null }>
  >([]);
  const [saving, setSaving] = useState(false);

  const updateState = useCallback(
    (patch: Partial<StandCounterControlledValue>) => {
      const next: StandCounterControlledValue = {
        standMode: patch.standMode ?? mode,
        transportStandId: patch.transportStandId ?? standId,
        counterListingId: patch.counterListingId ?? counterId,
        allowCounterStaffOps: patch.allowCounterStaffOps ?? allowOps,
      };
      if (isControlled && onControlledChange) {
        onControlledChange(next);
      } else {
        setInternalMode(next.standMode);
        setInternalStandId(next.transportStandId);
        setInternalCounterId(next.counterListingId);
        setInternalAllowOps(next.allowCounterStaffOps);
      }
    },
    [mode, standId, counterId, allowOps, isControlled, onControlledChange]
  );

  const loadOptions = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    const [stRes, ctRes] = await Promise.all([
      supabase
        .from('transport_stands')
        .select('id, name, address, lat, lng')
        .eq('is_active', true)
        .order('name'),
      supabase
        .from('listings')
        .select('id, title, locality, lat, lng')
        .eq('status', 'published')
        .order('title')
        .limit(80),
    ]);
    if (Array.isArray(stRes.data)) {
      setStands(
        stRes.data as Array<{
          id: string;
          name: string;
          address: string | null;
          lat: number | null;
          lng: number | null;
        }>
      );
    }
    if (Array.isArray(ctRes.data)) {
      setCounters(
        ctRes.data as Array<{
          id: string;
          title: string;
          locality: string | null;
          lat: number | null;
          lng: number | null;
        }>
      );
    }
  }, []);

  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  // Notify parent of resolved stand/counter metadata whenever selection or loaded lists change
  useEffect(() => {
    if (!onLocationResolved) return;
    if (mode === 'public_stand' && standId) {
      const found = stands.find((s) => s.id === standId);
      if (found) {
        onLocationResolved({
          id: found.id,
          label: found.name,
          address: found.address || found.name,
          lat: typeof found.lat === 'number' ? found.lat : null,
          lng: typeof found.lng === 'number' ? found.lng : null,
        });
        return;
      }
    } else if (mode === 'booking_counter' && counterId) {
      const found = counters.find((c) => c.id === counterId);
      if (found) {
        onLocationResolved({
          id: found.id,
          label: found.title,
          address: found.locality || found.title,
          lat: typeof found.lat === 'number' ? found.lat : null,
          lng: typeof found.lng === 'number' ? found.lng : null,
        });
        return;
      }
    }
    onLocationResolved(null);
  }, [mode, standId, counterId, stands, counters, onLocationResolved]);

  const standOptions: CustomSelectOption[] = useMemo(
    () => stands.map((s) => ({ value: s.id, label: s.name, description: s.address || undefined })),
    [stands]
  );

  const counterOptions: CustomSelectOption[] = useMemo(
    () => counters.map((c) => ({ value: c.id, label: c.title, description: c.locality || undefined })),
    [counters]
  );

  const save = async () => {
    setSaving(true);
    try {
      const payload = {
        stand_mode: mode,
        transport_stand_id: mode === 'public_stand' ? standId || null : null,
        counter_listing_id: mode === 'booking_counter' ? counterId || null : null,
        counter_link_status:
          mode === 'booking_counter' && counterId
            ? vehicle.counter_listing_id === counterId && vehicle.counter_link_status
              ? vehicle.counter_link_status
              : 'pending_counter_confirm'
            : 'not_required',
        allow_counter_staff_ops: mode === 'booking_counter' ? allowOps : false,
      };
      const { error } = await supabase
        .from('vehicle_listings')
        .update(payload)
        .eq('id', vehicle.id);
      if (error) {
        toast.error(error.message || 'Could not save stand / counter link.');
        return;
      }
      toast.success('Stand / Counter assignment saved.');
      onUpdated?.();
    } finally {
      setSaving(false);
    }
  };

  // Crisp non-truncated labels on 390×844 mobile
  const tabs: Array<{ id: StandMode; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'independent', label: 'Independent', Icon: Navigation2 },
    { id: 'public_stand', label: 'Public Stand', Icon: MapPin },
    { id: 'booking_counter', label: 'Counter', Icon: Building2 },
  ];

  const resolvedStand = mode === 'public_stand' ? stands.find((s) => s.id === standId) : null;
  const resolvedCounter = mode === 'booking_counter' ? counters.find((c) => c.id === counterId) : null;

  return (
    <div
      data-testid={`stand-counter-picker-${vehicle.id}`}
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-extrabold text-[var(--ps-text)]">
          Operating Stand / Counter
        </p>
        {vehicle.counter_link_status && vehicle.counter_link_status !== 'not_required' && (
          <span className="rounded-full bg-sky-500/12 px-2.5 py-0.5 text-[10px] font-bold uppercase text-sky-700 dark:text-sky-300">
            {vehicle.counter_link_status.replace(/_/g, ' ')}
          </span>
        )}
      </div>

      {/* 3-way animated segmented pills (zero truncation on 390px) */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
        {tabs.map((t) => {
          const active = mode === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => updateState({ standMode: t.id })}
              data-testid={`stand-mode-pill-${t.id}`}
              className="relative flex min-h-[44px] items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap"
            >
              {active && (
                <motion.span
                  layoutId={`stand-pill-${vehicle.id}`}
                  className="absolute inset-0 rounded-lg bg-[var(--ps-accent)]"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                />
              )}
              <t.Icon
                className={`relative z-10 h-3.5 w-3.5 shrink-0 ${
                  active ? 'text-[var(--ps-accent-fg)]' : 'text-[var(--ps-text-muted)]'
                }`}
              />
              <span
                className={`relative z-10 ${
                  active ? 'text-[var(--ps-accent-fg)]' : 'text-[var(--ps-text)]'
                }`}
              >
                {t.label}
              </span>
            </button>
          );
        })}
      </div>

      {mode === 'public_stand' && (
        <div className="space-y-2">
          <CustomSelectModal
            value={standId}
            onChange={(val) => updateState({ transportStandId: val })}
            label="Select Public Stand *"
            placeholder="Choose a stand…"
            options={standOptions}
            testId="stand-select-modal"
          />
          {resolvedStand && (
            <div
              data-testid="resolved-stand-location-card"
              className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-3 py-2 text-[11px]"
            >
              <MapPin className="h-3.5 w-3.5 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
              <div className="min-w-0">
                <p className="font-bold text-[var(--ps-text)] truncate">{resolvedStand.name}</p>
                <p className="text-[var(--ps-text-muted)] truncate">
                  {resolvedStand.address || 'Public Stand location auto-synced'}
                  {resolvedStand.lat && resolvedStand.lng
                    ? ` · ${resolvedStand.lat.toFixed(4)}, ${resolvedStand.lng.toFixed(4)}`
                    : ''}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'booking_counter' && (
        <div className="space-y-2.5">
          <CustomSelectModal
            value={counterId}
            onChange={(val) => updateState({ counterListingId: val })}
            label="Select Booking Counter / Agency *"
            placeholder="Choose a listed counter…"
            options={counterOptions}
            testId="counter-select-modal"
          />
          {resolvedCounter && (
            <div
              data-testid="resolved-counter-location-card"
              className="flex items-start gap-2 rounded-xl border border-sky-500/30 bg-sky-500/8 px-3 py-2 text-[11px]"
            >
              <Building2 className="h-3.5 w-3.5 shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
              <div className="min-w-0">
                <p className="font-bold text-[var(--ps-text)] truncate">{resolvedCounter.title}</p>
                <p className="text-[var(--ps-text-muted)] truncate">
                  {resolvedCounter.locality || 'Counter location auto-synced'}
                  {resolvedCounter.lat && resolvedCounter.lng
                    ? ` · ${resolvedCounter.lat.toFixed(4)}, ${resolvedCounter.lng.toFixed(4)}`
                    : ''}
                </p>
              </div>
            </div>
          )}
          <button
            type="button"
            role="switch"
            aria-checked={allowOps}
            onClick={() => updateState({ allowCounterStaffOps: !allowOps })}
            data-testid="allow-counter-staff-ops-toggle"
            className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-left text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>Allow this counter&apos;s staff to sell counter seats &amp; verify boarding</span>
            </span>
            <span
              className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors ${
                allowOps ? 'bg-emerald-500' : 'bg-[var(--ps-border)]'
              }`}
            >
              <span
                className={`block h-5 w-5 rounded-full bg-white transition-transform ${
                  allowOps ? 'translate-x-5' : ''
                }`}
              />
            </span>
          </button>
        </div>
      )}

      {errorText && (
        <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">{errorText}</p>
      )}

      {!isControlled && !hideSaveButton && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            data-testid={`save-stand-link-${vehicle.id}`}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-xs font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))] disabled:opacity-60 cursor-pointer"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Save Stand Setting</span>
          </button>
        </div>
      )}
    </div>
  );
}
