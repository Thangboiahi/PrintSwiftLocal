'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Building2, Loader2, MapPin, Navigation2, ShieldCheck } from 'lucide-react';
import { CustomSelectModal, type CustomSelectOption } from '@/components/ui/CustomSelectModal';
import { toast } from '@/components/ui/ToastProvider';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export type StandMode = 'independent' | 'public_stand' | 'booking_counter';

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

export function StandCounterPicker({
  vehicle,
  onUpdated,
}: {
  vehicle: VehicleStandLinkRow;
  onUpdated?: () => void;
}) {
  const [mode, setMode] = useState<StandMode>(
    (vehicle.stand_mode as StandMode) || 'independent'
  );
  const [standId, setStandId] = useState<string>(vehicle.transport_stand_id || '');
  const [counterId, setCounterId] = useState<string>(vehicle.counter_listing_id || '');
  const [allowOps, setAllowOps] = useState<boolean>(Boolean(vehicle.allow_counter_staff_ops));
  const [stands, setStands] = useState<Array<{ id: string; name: string; address: string | null }>>([]);
  const [counters, setCounters] = useState<Array<{ id: string; title: string; locality: string | null }>>([]);
  const [saving, setSaving] = useState(false);

  const loadOptions = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    const [stRes, ctRes] = await Promise.all([
      supabase
        .from('transport_stands')
        .select('id, name, address')
        .eq('is_active', true)
        .order('name'),
      supabase
        .from('listings')
        .select('id, title, locality')
        .eq('status', 'published')
        .order('title')
        .limit(80),
    ]);
    if (Array.isArray(stRes.data)) {
      setStands(stRes.data as Array<{ id: string; name: string; address: string | null }>);
    }
    if (Array.isArray(ctRes.data)) {
      setCounters(ctRes.data as Array<{ id: string; title: string; locality: string | null }>);
    }
  }, []);

  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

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

  const tabs: Array<{ id: StandMode; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'independent', label: 'Independent Pin', Icon: Navigation2 },
    { id: 'public_stand', label: 'Public Stand', Icon: MapPin },
    { id: 'booking_counter', label: 'Booking Counter', Icon: Building2 },
  ];

  return (
    <div
      data-testid={`stand-counter-picker-${vehicle.id}`}
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-extrabold text-[var(--ps-text)]">
          Operating Stand / Counter · <span className="text-[var(--ps-text-muted)] font-semibold">{vehicle.title}</span>
        </p>
        {vehicle.counter_link_status && vehicle.counter_link_status !== 'not_required' && (
          <span className="rounded-full bg-sky-500/12 px-2.5 py-0.5 text-[10px] font-bold uppercase text-sky-700 dark:text-sky-300">
            {vehicle.counter_link_status.replace(/_/g, ' ')}
          </span>
        )}
      </div>

      {/* 3-way animated segmented pills */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
        {tabs.map((t) => {
          const active = mode === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setMode(t.id)}
              data-testid={`stand-mode-pill-${t.id}`}
              className="relative flex min-h-[40px] items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-bold transition-colors cursor-pointer"
            >
              {active && (
                <motion.span
                  layoutId={`stand-pill-${vehicle.id}`}
                  className="absolute inset-0 rounded-lg bg-[var(--ps-accent)]"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                />
              )}
              <t.Icon className={`relative z-10 h-3.5 w-3.5 shrink-0 ${active ? 'text-[var(--ps-accent-fg)]' : 'text-[var(--ps-text-muted)]'}`} />
              <span className={`relative z-10 truncate ${active ? 'text-[var(--ps-accent-fg)]' : 'text-[var(--ps-text)]'}`}>
                {t.label}
              </span>
            </button>
          );
        })}
      </div>

      {mode === 'public_stand' && (
        <CustomSelectModal
          value={standId}
          onChange={setStandId}
          label="Select Public Stand"
          placeholder="Choose a Lamka stand…"
          options={standOptions}
          testId="stand-select-modal"
        />
      )}

      {mode === 'booking_counter' && (
        <div className="space-y-2.5">
          <CustomSelectModal
            value={counterId}
            onChange={setCounterId}
            label="Select Booking Counter / Agency"
            placeholder="Choose a listed counter…"
            options={counterOptions}
            testId="counter-select-modal"
          />
          <button
            type="button"
            role="switch"
            aria-checked={allowOps}
            onClick={() => setAllowOps((v) => !v)}
            data-testid="allow-counter-staff-ops-toggle"
            className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-left text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>Allow this counter&apos;s staff to sell counter seats &amp; verify boarding</span>
            </span>
            <span className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors ${allowOps ? 'bg-emerald-500' : 'bg-[var(--ps-border)]'}`}>
              <span className={`block h-5 w-5 rounded-full bg-white transition-transform ${allowOps ? 'translate-x-5' : ''}`} />
            </span>
          </button>
        </div>
      )}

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
    </div>
  );
}
