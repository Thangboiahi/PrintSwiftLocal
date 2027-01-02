'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Building2, Loader2, MapPin, Navigation2, Plus, ShieldCheck } from 'lucide-react';
import { CustomSelectModal, type CustomSelectOption } from '@/components/ui/CustomSelectModal';
import { SuggestStandModal } from '@/components/vehicles/SuggestStandModal';
import { toast } from '@/components/ui/ToastProvider';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export type StandMode = 'independent' | 'public_stand' | 'booking_counter';
export type CounterCommissionType = '' | 'flat_per_seat' | 'percent';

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
  counter_commission_type?: CounterCommissionType | null;
  counter_commission_value?: number | null;
}

export interface StandCounterControlledValue {
  standMode: StandMode;
  transportStandId: string;
  counterListingId: string;
  allowCounterStaffOps: boolean;
  counterCommissionType?: CounterCommissionType;
  counterCommissionValue?: number;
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
  const [internalCommType, setInternalCommType] = useState<CounterCommissionType>(
    (vehicle.counter_commission_type as CounterCommissionType) || ''
  );
  const [internalCommValue, setInternalCommValue] = useState<number>(
    Number(vehicle.counter_commission_value || 0)
  );
  const [suggestOpen, setSuggestOpen] = useState(false);

  const mode = isControlled ? controlledValue!.standMode : internalMode;
  const standId = isControlled ? controlledValue!.transportStandId : internalStandId;
  const counterId = isControlled ? controlledValue!.counterListingId : internalCounterId;
  const allowOps = isControlled ? controlledValue!.allowCounterStaffOps : internalAllowOps;
  const commType: CounterCommissionType = isControlled
    ? controlledValue!.counterCommissionType ?? ''
    : internalCommType;
  const commValue: number = isControlled
    ? Number(controlledValue!.counterCommissionValue ?? 0)
    : internalCommValue;

  const [stands, setStands] = useState<
    Array<{ id: string; name: string; address: string | null; lat: number | null; lng: number | null; hub_id: string | null }>
  >([]);
  const [hubs, setHubs] = useState<Array<{ id: string; name: string }>>([]);
  const [standHubFilter, setStandHubFilter] = useState<string>(vehicle.origin_hub_id || 'all');
  const [counters, setCounters] = useState<
    Array<{ id: string; title: string; locality: string | null; lat: number | null; lng: number | null; is_booking_counter?: boolean | null }>
  >([]);
  const [saving, setSaving] = useState(false);

  const updateState = useCallback(
    (patch: Partial<StandCounterControlledValue>) => {
      const next: StandCounterControlledValue = {
        standMode: patch.standMode ?? mode,
        transportStandId: patch.transportStandId ?? standId,
        counterListingId: patch.counterListingId ?? counterId,
        allowCounterStaffOps: patch.allowCounterStaffOps ?? allowOps,
        counterCommissionType:
          patch.counterCommissionType !== undefined ? patch.counterCommissionType : commType,
        counterCommissionValue:
          patch.counterCommissionValue !== undefined ? patch.counterCommissionValue : commValue,
      };
      if (isControlled && onControlledChange) {
        onControlledChange(next);
      } else {
        setInternalMode(next.standMode);
        setInternalStandId(next.transportStandId);
        setInternalCounterId(next.counterListingId);
        setInternalAllowOps(next.allowCounterStaffOps);
        setInternalCommType(next.counterCommissionType ?? '');
        setInternalCommValue(next.counterCommissionValue ?? 0);
      }
    },
    [mode, standId, counterId, allowOps, commType, commValue, isControlled, onControlledChange]
  );

  const loadOptions = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    const [stRes, ctRes, hubRes] = await Promise.all([
      supabase
        .from('transport_stands')
        .select('id, name, address, lat, lng, hub_id')
        .eq('is_active', true)
        .order('name'),
      supabase
        .from('listings')
        .select('id, title, locality, lat, lng, is_booking_counter')
        .eq('is_booking_counter', true)
        .in('status', ['published', 'verified'])
        .order('title')
        .limit(80),
      supabase
        .from('service_hubs')
        .select('id, name')
        .eq('is_active', true)
        .order('name'),
    ]);
    if (Array.isArray(stRes.data)) {
      setStands(
        stRes.data as Array<{
          id: string;
          name: string;
          address: string | null;
          lat: number | null;
          lng: number | null;
          hub_id: string | null;
        }>
      );
    }
    if (Array.isArray(hubRes.data)) {
      setHubs(hubRes.data as Array<{ id: string; name: string }>);
    }
    let counterRows = (Array.isArray(ctRes.data) ? ctRes.data : []) as Array<{
      id: string;
      title: string;
      locality: string | null;
      lat: number | null;
      lng: number | null;
      is_booking_counter?: boolean | null;
    }>;

    // Preserve legacy linked counter even if it hasn't toggled is_booking_counter yet
    const legacyId = vehicle.counter_listing_id || counterId;
    if (legacyId && !counterRows.some((c) => c.id === legacyId)) {
      const { data: legacyRow } = await supabase
        .from('listings')
        .select('id, title, locality, lat, lng, is_booking_counter')
        .eq('id', legacyId)
        .maybeSingle();
      if (legacyRow) {
        counterRows = [
          legacyRow as {
            id: string;
            title: string;
            locality: string | null;
            lat: number | null;
            lng: number | null;
            is_booking_counter?: boolean | null;
          },
          ...counterRows,
        ];
      }
    }
    setCounters(counterRows);
  }, [vehicle.counter_listing_id, counterId]);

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

  const hubNameById = useMemo(
    () => new Map(hubs.map((h) => [h.id, h.name])),
    [hubs]
  );

  const standOptions: CustomSelectOption[] = useMemo(() => {
    const filtered =
      standHubFilter === 'all'
        ? stands
        : stands.filter((s) => s.hub_id === standHubFilter);
    return filtered.map((s) => {
      const hubLabel = s.hub_id ? hubNameById.get(s.hub_id) : null;
      return {
        value: s.id,
        label: s.name,
        description: [hubLabel, s.address].filter(Boolean).join(' · ') || undefined,
      };
    });
  }, [stands, standHubFilter, hubNameById]);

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
        counter_commission_type: mode === 'booking_counter' && commType ? commType : null,
        counter_commission_value: mode === 'booking_counter' && commType ? Math.max(0, Number(commValue) || 0) : 0,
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
          {/* v43f: Cross-hub stand filter pills (ideal for return legs in another city) */}
          <div
            data-testid="stand-hub-filter-pills"
            className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar"
          >
            <button
              type="button"
              onClick={() => setStandHubFilter('all')}
              data-testid="stand-hub-pill-all"
              className={`min-h-[34px] shrink-0 rounded-full border px-2.5 text-[10.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                standHubFilter === 'all'
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              All Hubs
            </button>
            {hubs.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => setStandHubFilter(h.id)}
                data-testid={`stand-hub-pill-${h.id}`}
                className={`min-h-[34px] shrink-0 rounded-full border px-2.5 text-[10.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  standHubFilter === h.id
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {h.name}
              </button>
            ))}
          </div>

          <div className="flex items-end gap-2">
            <div className="flex-1 min-w-0">
              <CustomSelectModal
                value={standId}
                onChange={(val) => updateState({ transportStandId: val })}
                label="Select Public Stand *"
                placeholder={
                  standHubFilter === 'all'
                    ? 'Search stands across all hubs…'
                    : `Choose a stand in ${hubNameById.get(standHubFilter) || 'hub'}…`
                }
                options={standOptions}
                testId="stand-select-modal"
              />
            </div>
            <button
              type="button"
              onClick={() => setSuggestOpen(true)}
              data-testid="open-suggest-stand-btn"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Suggest</span>
            </button>
          </div>
          {resolvedStand && (
            <div
              data-testid="resolved-stand-location-card"
              className="flex items-start gap-2 rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/8 px-3 py-2 text-[11px]"
            >
              <MapPin className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--ps-accent)]" />
              <div className="min-w-0">
                <p className="font-bold text-[var(--ps-text)] truncate">{resolvedStand.name}</p>
                <p className="text-[var(--ps-text-muted)] truncate">
                  {resolvedStand.address || 'Public Stand location synced'}
                </p>
              </div>
            </div>
          )}
          <div
            data-testid="stand-hub-attribution-pill"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-1.5 text-[10.5px] text-[var(--ps-text-muted)]"
          >
            <span className="inline-flex items-center gap-1 font-semibold">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
              <span>Curated &amp; verified by DD oodle Hub</span>
            </span>
            <button
              type="button"
              onClick={() => setSuggestOpen(true)}
              className="font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
            >
              Suggest a missing stand
            </button>
          </div>
        </div>
      )}

      {mode === 'booking_counter' && (
        <div className="space-y-2.5">
          <CustomSelectModal
            value={counterId}
            onChange={(val) => updateState({ counterListingId: val })}
            label="Select Booking Counter / Agency *"
            placeholder="Choose a verified ticket counter…"
            options={counterOptions}
            testId="counter-select-modal"
          />
          <p className="text-[11px] text-[var(--ps-text-muted)] leading-snug">
            Run a ticket counter without owning buses? Add it in{' '}
            <strong className="text-[var(--ps-text)]">My Businesses</strong> and turn on{' '}
            <strong className="text-[var(--ps-text)]">Ticket / Travel Booking Counter</strong>.
          </p>
          {resolvedCounter && (
            <div
              data-testid="resolved-counter-location-card"
              className="flex items-start gap-2 rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/8 px-3 py-2 text-[11px]"
            >
              <Building2 className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--ps-accent)]" />
              <div className="min-w-0">
                <p className="font-bold text-[var(--ps-text)] truncate">{resolvedCounter.title}</p>
                <p className="text-[var(--ps-text-muted)] truncate">
                  {resolvedCounter.locality || 'Counter location synced'}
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
              <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
              <span>Allow this counter&apos;s staff to sell counter seats &amp; verify boarding</span>
            </span>
            <span
              className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors ${
                allowOps ? 'bg-[var(--ps-accent)]' : 'bg-[var(--ps-border)]'
              }`}
            >
              <span
                className={`block h-5 w-5 rounded-full bg-[var(--ps-surface)] shadow-xs transition-transform ${
                  allowOps ? 'translate-x-5' : ''
                }`}
              />
            </span>
          </button>

          {/* Optional Partner Counter Commission */}
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2">
            <p className="text-[11px] font-bold text-[var(--ps-text)]">
              Counter Commission (Optional)
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: '', label: 'None' },
                  { id: 'flat_per_seat', label: 'Flat ₹/Seat' },
                  { id: 'percent', label: '% of Fare' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id || 'none'}
                  type="button"
                  onClick={() =>
                    updateState({
                      counterCommissionType: opt.id,
                      counterCommissionValue: opt.id ? commValue : 0,
                    })
                  }
                  className={`min-h-[44px] rounded-lg border px-2 text-[11px] font-bold transition-colors cursor-pointer ${
                    commType === opt.id
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {commType && (
              <label className="block space-y-1">
                <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                  {commType === 'percent' ? 'Commission Percentage (%)' : 'Commission per Seat (₹)'}
                </span>
                <input
                  type="number"
                  min={0}
                  max={commType === 'percent' ? 50 : 2000}
                  step={commType === 'percent' ? 0.5 : 5}
                  value={commValue || ''}
                  onChange={(e) =>
                    updateState({ counterCommissionValue: Math.max(0, Number(e.target.value) || 0) })
                  }
                  placeholder={commType === 'percent' ? 'e.g., 10' : 'e.g., 50'}
                  data-testid="counter-commission-value-input"
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
              </label>
            )}
          </div>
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

      <SuggestStandModal
        open={suggestOpen}
        hubId={standHubFilter !== 'all' ? standHubFilter : vehicle.origin_hub_id}
        onClose={() => setSuggestOpen(false)}
      />
    </div>
  );
}
