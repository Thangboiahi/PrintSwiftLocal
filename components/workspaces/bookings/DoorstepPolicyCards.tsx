'use client';

import React from 'react';
import { Home, MapPin } from 'lucide-react';

export interface DoorstepPolicyValue {
  enabled: boolean;
  feeInr: string;
  feeMode: 'per_booking' | 'per_seat';
  radiusKm: string;
  areaNote: string;
}

export interface DoorstepPolicyCardsProps {
  originLabel: string;
  destinationLabel: string;
  pickup: DoorstepPolicyValue;
  dropoff: DoorstepPolicyValue;
  onPickupChange: (next: DoorstepPolicyValue) => void;
  onDropoffChange: (next: DoorstepPolicyValue) => void;
}

function SingleDoorstepCard({
  testIdPrefix,
  title,
  subtitle,
  value,
  areaPlaceholder,
  icon,
  onChange,
}: {
  testIdPrefix: 'route-pickup' | 'route-dropoff';
  title: string;
  subtitle: string;
  value: DoorstepPolicyValue;
  areaPlaceholder: string;
  icon: React.ReactNode;
  onChange: (next: DoorstepPolicyValue) => void;
}) {
  const isFree = Number(value.feeInr || 0) <= 0;

  return (
    <div
      data-testid={`${testIdPrefix}-card`}
      className={`rounded-2xl border transition-colors overflow-hidden ${
        value.enabled
          ? 'border-[var(--ps-accent)]/45 bg-[var(--ps-accent-soft)]/35'
          : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/45'
      }`}
    >
      <button
        type="button"
        role="switch"
        aria-checked={value.enabled}
        data-testid={`${testIdPrefix}-toggle`}
        onClick={() => onChange({ ...value, enabled: !value.enabled })}
        className="flex min-h-[52px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left cursor-pointer"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-accent)]">
            {icon}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-extrabold text-[var(--ps-text)]">
              <span>{title}</span>
              {value.enabled && (
                <span className="rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                  {isFree
                    ? 'Free'
                    : `+₹${Number(value.feeInr).toLocaleString('en-IN')}/${
                        value.feeMode === 'per_seat' ? 'seat' : 'booking'
                      }`}
                </span>
              )}
            </div>
            <p className="text-[11px] text-[var(--ps-text-muted)] truncate">{subtitle}</p>
          </div>
        </div>

        <span
          className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
            value.enabled ? 'bg-theme-primary' : 'bg-[var(--ps-border)]'
          }`}
        >
          <span
            className={`h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
              value.enabled ? 'translate-x-5' : ''
            }`}
          />
        </span>
      </button>

      {value.enabled && (
        <div className="space-y-3 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 text-xs">
          {/* Free vs Extra ₹ */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
            <button
              type="button"
              data-testid={`${testIdPrefix}-free-btn`}
              onClick={() => onChange({ ...value, feeInr: '0' })}
              className={`min-h-[38px] rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                isFree
                  ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              Free
            </button>
            <button
              type="button"
              data-testid={`${testIdPrefix}-paid-btn`}
              onClick={() => onChange({ ...value, feeInr: isFree ? '50' : value.feeInr })}
              className={`min-h-[38px] rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                !isFree
                  ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              Extra ₹
            </button>
          </div>

          {!isFree && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]">
                  Extra Charge (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  step={5}
                  value={value.feeInr}
                  data-testid={`${testIdPrefix}-fee-input`}
                  onChange={(e) => onChange({ ...value, feeInr: e.target.value })}
                  placeholder="50"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] tabular-nums"
                />
              </div>
              <div>
                <span className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]">
                  Charge Basis
                </span>
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
                  {(
                    [
                      { id: 'per_booking', label: 'Per Booking' },
                      { id: 'per_seat', label: 'Per Seat' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`${testIdPrefix}-mode-${opt.id}`}
                      onClick={() => onChange({ ...value, feeMode: opt.id })}
                      className={`min-h-[34px] rounded-lg text-[10px] font-extrabold transition-colors cursor-pointer ${
                        value.feeMode === opt.id
                          ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]">
                Max Radius (km, optional)
              </label>
              <input
                type="number"
                min={0.5}
                max={100}
                step={0.5}
                value={value.radiusKm}
                data-testid={`${testIdPrefix}-radius-input`}
                onChange={(e) => onChange({ ...value, radiusKm: e.target.value })}
                placeholder="e.g. 8 (no limit if blank)"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]">
                Service Area Note (optional)
              </label>
              <input
                type="text"
                value={value.areaNote}
                data-testid={`${testIdPrefix}-note-input`}
                onChange={(e) => onChange({ ...value, areaNote: e.target.value })}
                placeholder={areaPlaceholder}
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function DoorstepPolicyCards({
  originLabel,
  destinationLabel,
  pickup,
  dropoff,
  onPickupChange,
  onDropoffChange,
}: DoorstepPolicyCardsProps) {
  return (
    <div className="space-y-2.5 pt-2 border-t border-[var(--ps-border)]" data-testid="route-doorstep-policy-section">
      <div className="space-y-0.5">
        <h4 className="text-xs font-extrabold text-[var(--ps-text)]">
          Doorstep Home Pickup &amp; Drop-Off (Optional)
        </h4>
        <p className="text-[11px] text-[var(--ps-text-muted)]">
          Let passengers pin their home/gate on the map for pickup or drop-off — independently free or paid.
        </p>
      </div>

      <SingleDoorstepCard
        testIdPrefix="route-pickup"
        title="Custom Home Pickup"
        subtitle={`Passengers pin pickup near ${originLabel || 'origin'}`}
        value={pickup}
        areaPlaceholder={`Within ${originLabel || 'town'} municipal area`}
        icon={<Home className="h-4 w-4" />}
        onChange={onPickupChange}
      />

      <SingleDoorstepCard
        testIdPrefix="route-dropoff"
        title="Custom Home Drop-Off"
        subtitle={`Passengers pin drop-off near ${destinationLabel || 'destination'}`}
        value={dropoff}
        areaPlaceholder={`Central ${destinationLabel || 'city'} drop area`}
        icon={<MapPin className="h-4 w-4" />}
        onChange={onDropoffChange}
      />
    </div>
  );
}
