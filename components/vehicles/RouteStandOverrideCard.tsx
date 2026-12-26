'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Building2, ChevronDown, MapPin, ShieldCheck } from 'lucide-react';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { type CounterCommissionType } from '@/components/vehicles/StandCounterPicker';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export type RouteOverrideMode = 'same_as_vehicle' | 'public_stand' | 'booking_counter';

export interface RouteStandOverrideValue {
  originStandId: string;
  originCounterListingId: string;
  allowOriginCounterStaffOps: boolean;
  counterCommissionType: CounterCommissionType;
  counterCommissionValue: number;
}

export function RouteStandOverrideCard({
  value,
  onChange,
  parentStandLabel,
}: {
  value: RouteStandOverrideValue;
  onChange: (next: RouteStandOverrideValue) => void;
  parentStandLabel?: string | null;
}) {
  const initialMode: RouteOverrideMode = value.originStandId
    ? 'public_stand'
    : value.originCounterListingId
      ? 'booking_counter'
      : 'same_as_vehicle';

  const [expanded, setExpanded] = useState(initialMode !== 'same_as_vehicle');
  const [mode, setMode] = useState<RouteOverrideMode>(initialMode);
  const [stands, setStands] = useState<Array<{ id: string; name: string; address: string | null }>>([]);
  const [counters, setCounters] = useState<Array<{ id: string; title: string; locality: string | null }>>([]);

  useEffect(() => {
    const derived: RouteOverrideMode = value.originStandId
      ? 'public_stand'
      : value.originCounterListingId
        ? 'booking_counter'
        : 'same_as_vehicle';
    setMode(derived);
  }, [value.originStandId, value.originCounterListingId]);

  useEffect(() => {
    if (!expanded || !isSupabaseConfigured()) return;
    void (async () => {
      const [stRes, ctRes] = await Promise.all([
        supabase.from('transport_stands').select('id, name, address').eq('is_active', true).order('name'),
        supabase
          .from('listings')
          .select('id, title, locality')
          .eq('is_booking_counter', true)
          .in('status', ['published', 'verified'])
          .order('title')
          .limit(80),
      ]);
      if (Array.isArray(stRes.data)) {
        setStands(stRes.data as Array<{ id: string; name: string; address: string | null }>);
      }
      if (Array.isArray(ctRes.data)) {
        setCounters(ctRes.data as Array<{ id: string; title: string; locality: string | null }>);
      }
    })();
  }, [expanded]);

  const standOptions = useMemo(
    () => stands.map((s) => ({ value: s.id, label: s.name, description: s.address || undefined })),
    [stands]
  );

  const counterOptions = useMemo(
    () => counters.map((c) => ({ value: c.id, label: c.title, description: c.locality || undefined })),
    [counters]
  );

  const switchMode = (nextMode: RouteOverrideMode) => {
    setMode(nextMode);
    if (nextMode === 'same_as_vehicle') {
      onChange({
        originStandId: '',
        originCounterListingId: '',
        allowOriginCounterStaffOps: false,
        counterCommissionType: '',
        counterCommissionValue: 0,
      });
    } else if (nextMode === 'public_stand') {
      onChange({
        ...value,
        originCounterListingId: '',
        allowOriginCounterStaffOps: false,
        counterCommissionType: '',
        counterCommissionValue: 0,
      });
    } else {
      onChange({
        ...value,
        originStandId: '',
      });
    }
  };

  const badgeLabel =
    mode === 'public_stand'
      ? 'Stand Override'
      : mode === 'booking_counter'
        ? 'Counter Override'
        : 'Same as Vehicle';

  return (
    <div
      data-testid="route-stand-override-card"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] overflow-hidden"
    >
      <button
        type="button"
        onClick={() => setExpanded((p) => !p)}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left cursor-pointer"
      >
        <div className="min-w-0">
          <p className="text-xs font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
            <span>Boarding Stand / Counter Override (Optional)</span>
          </p>
          <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
            {mode === 'same_as_vehicle'
              ? `Using vehicle stand${parentStandLabel ? `: ${parentStandLabel}` : ''}`
              : 'Overrides the vehicle stand for this route leg (ideal for return trips).'}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
            {badgeLabel}
          </span>
          <ChevronDown
            className={`h-4 w-4 text-[var(--ps-text-muted)] transition-transform ${
              expanded ? 'rotate-180' : ''
            }`}
          />
        </div>
      </button>

      {expanded && (
        <div className="border-t border-[var(--ps-border)] p-3.5 space-y-3 bg-[var(--ps-surface)]">
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
            {(
              [
                { id: 'same_as_vehicle', label: 'Vehicle Default' },
                { id: 'public_stand', label: 'Public Stand' },
                { id: 'booking_counter', label: 'Counter' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => switchMode(opt.id)}
                className={`min-h-[44px] rounded-lg px-2 text-[11px] font-bold transition-colors cursor-pointer ${
                  mode === opt.id
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'text-[var(--ps-text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {mode === 'public_stand' && (
            <CustomSelectModal
              value={value.originStandId}
              onChange={(val) => onChange({ ...value, originStandId: val })}
              label="Origin Public Stand for This Route"
              placeholder="Choose a stand…"
              options={standOptions}
              testId="route-origin-stand-select"
            />
          )}

          {mode === 'booking_counter' && (
            <div className="space-y-2.5">
              <CustomSelectModal
                value={value.originCounterListingId}
                onChange={(val) => onChange({ ...value, originCounterListingId: val })}
                label="Origin Booking Counter for This Route"
                placeholder="Choose a verified counter…"
                options={counterOptions}
                testId="route-origin-counter-select"
              />
              <button
                type="button"
                role="switch"
                aria-checked={value.allowOriginCounterStaffOps}
                onClick={() =>
                  onChange({
                    ...value,
                    allowOriginCounterStaffOps: !value.allowOriginCounterStaffOps,
                  })
                }
                className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-left text-[11px] font-semibold text-[var(--ps-text)] cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                  <span>Allow this counter&apos;s staff to manage seats on this route</span>
                </span>
                <span
                  className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors ${
                    value.allowOriginCounterStaffOps
                      ? 'bg-[var(--ps-accent)]'
                      : 'bg-[var(--ps-border)]'
                  }`}
                >
                  <span
                    className={`block h-5 w-5 rounded-full bg-[var(--ps-surface)] shadow-xs transition-transform ${
                      value.allowOriginCounterStaffOps ? 'translate-x-5' : ''
                    }`}
                  />
                </span>
              </button>

              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: '', label: 'No Comm.' },
                    { id: 'flat_per_seat', label: 'Flat ₹/Seat' },
                    { id: 'percent', label: '% of Fare' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id || 'none'}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...value,
                        counterCommissionType: opt.id,
                        counterCommissionValue: opt.id ? value.counterCommissionValue : 0,
                      })
                    }
                    className={`min-h-[44px] rounded-lg border px-2 text-[11px] font-bold cursor-pointer ${
                      value.counterCommissionType === opt.id
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {value.counterCommissionType && (
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)]" />
                  <input
                    type="number"
                    min={0}
                    max={value.counterCommissionType === 'percent' ? 50 : 2000}
                    value={value.counterCommissionValue || ''}
                    onChange={(e) =>
                      onChange({
                        ...value,
                        counterCommissionValue: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    placeholder={
                      value.counterCommissionType === 'percent' ? 'e.g., 10 (%)' : 'e.g., 50 (₹/seat)'
                    }
                    className="h-11 flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
