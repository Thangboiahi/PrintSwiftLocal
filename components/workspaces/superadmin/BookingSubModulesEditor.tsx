'use client';

import React from 'react';
import { Infinity as InfinityIcon } from 'lucide-react';
import {
  BOOKING_SUB_MODULE_KEYS,
  BOOKING_SUB_MODULE_META,
  createEmptyBookingModules,
  deriveBookingAggregatesFromModules,
  type BookingSubModuleKey,
  type BookingSubModulesFormMap,
  type PlanQuotaField,
} from '@/lib/subscriptions/plan-form-serializer';

export interface BookingSubModulesUpdatePayload {
  booking_modules: BookingSubModulesFormMap;
  can_accept_bookings: boolean;
  can_use_seat_builder: boolean;
  hotel_multi_room: boolean;
  max_bookable_resources: PlanQuotaField;
}

export interface BookingSubModulesEditorProps {
  mode: 'base' | 'addon';
  modules: BookingSubModulesFormMap | undefined;
  maxBookableResources: PlanQuotaField;
  canUseSeatBuilder: boolean;
  hotelMultiRoom: boolean;
  onChange: (next: BookingSubModulesUpdatePayload) => void;
}

export function BookingSubModulesEditor({
  mode,
  modules,
  maxBookableResources,
  canUseSeatBuilder,
  hotelMultiRoom,
  onChange,
}: BookingSubModulesEditorProps) {
  const isAddon = mode === 'addon';
  const modulesMap: BookingSubModulesFormMap =
    modules || createEmptyBookingModules();
  const enabledCount = BOOKING_SUB_MODULE_KEYS.filter((k) =>
    Boolean(modulesMap[k]?.enabled)
  ).length;

  const updateSubModule = (
    subKey: BookingSubModuleKey,
    updater: (
      cur: BookingSubModulesFormMap[BookingSubModuleKey]
    ) => BookingSubModulesFormMap[BookingSubModuleKey]
  ) => {
    const nextMap: BookingSubModulesFormMap = {
      ...modulesMap,
      [subKey]: updater(
        modulesMap[subKey] || {
          enabled: false,
          quota: { value: 0, unlimited: false },
        }
      ),
    };
    const agg = deriveBookingAggregatesFromModules(true, nextMap, isAddon);
    onChange({
      booking_modules: agg.modules,
      can_accept_bookings: agg.can_accept_bookings,
      can_use_seat_builder: agg.can_use_seat_builder,
      hotel_multi_room: agg.hotel_multi_room,
      max_bookable_resources: agg.max_bookable_resources,
    });
  };

  const activeBorder = isAddon
    ? 'border-indigo-500/45 bg-indigo-500/6'
    : 'border-[var(--ps-accent)]/45 bg-[var(--ps-accent)]/6';
  const switchOnClass = isAddon
    ? 'border-indigo-500 bg-indigo-600'
    : 'border-[var(--ps-accent)] bg-[var(--ps-accent)]';
  const unlimitedActiveClass = isAddon
    ? 'border-indigo-500 bg-indigo-600 text-white'
    : 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]';
  const unlimitedChipClass = isAddon
    ? 'border-indigo-500/40 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
    : 'border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]';
  const focusBorder = isAddon
    ? 'focus:border-indigo-500'
    : 'focus:border-[var(--ps-accent)]';

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 gap-2">
        {BOOKING_SUB_MODULE_KEYS.map((subKey) => {
          const meta = BOOKING_SUB_MODULE_META[subKey];
          const modState = modulesMap[subKey] || {
            enabled: false,
            quota: { value: 0, unlimited: false },
          };
          const isOn = Boolean(modState.enabled);
          const defaultToggleLimit = isAddon ? 1 : meta.defaultOnLimit;

          return (
            <div
              key={subKey}
              data-testid={`${mode}-booking-module-${subKey}`}
              className={`rounded-xl border px-3 py-2.5 transition-colors space-y-2 ${
                isOn
                  ? activeBorder
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
              }`}
            >
              <button
                type="button"
                role="switch"
                aria-checked={isOn}
                data-testid={`${mode}-booking-toggle-${subKey}`}
                onClick={() =>
                  updateSubModule(subKey, (cur) => {
                    const nextOn = !Boolean(cur?.enabled);
                    if (!nextOn) {
                      return {
                        enabled: false,
                        quota: { value: 0, unlimited: false },
                      };
                    }
                    const curQ = cur?.quota || { value: 0, unlimited: false };
                    return {
                      enabled: true,
                      quota:
                        curQ.unlimited || curQ.value > 0
                          ? curQ
                          : { value: defaultToggleLimit, unlimited: false },
                    };
                  })
                }
                className="flex min-h-[44px] w-full items-center justify-between gap-2.5 text-left cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-[var(--ps-text)] leading-tight">
                      {meta.label}
                    </span>
                    <span className="inline-flex items-center rounded-md border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-sky-700 dark:text-sky-300">
                      Per Listing
                    </span>
                    {meta.enablesSeatBuilder && (
                      <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[9.5px] font-bold text-[var(--ps-text-muted)]">
                        2D Seat Map
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-[var(--ps-text-muted)] leading-snug">
                    {meta.description}
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                    isOn
                      ? switchOnClass
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                      isOn ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>

              {isOn && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)]/70 pt-2">
                  <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                    {isAddon
                      ? `+ Extra ${meta.pluralUnit} / listing`
                      : `Max ${meta.pluralUnit} / listing`}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!modState.quota.unlimited ? (
                      <div className="relative">
                        {isAddon && (
                          <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-mono text-xs font-extrabold text-indigo-600 dark:text-indigo-300">
                            +
                          </span>
                        )}
                        <input
                          type="number"
                          min={1}
                          max={500}
                          data-testid={`${mode}-booking-limit-${subKey}`}
                          aria-label={`${isAddon ? 'Extra' : 'Max'} ${meta.pluralUnit} per listing`}
                          value={Math.max(
                            1,
                            modState.quota.value || defaultToggleLimit
                          )}
                          onChange={(e) => {
                            const parsed = parseInt(e.target.value, 10);
                            const clamped = Number.isNaN(parsed)
                              ? 1
                              : Math.min(500, Math.max(1, parsed));
                            updateSubModule(subKey, () => ({
                              enabled: true,
                              quota: { value: clamped, unlimited: false },
                            }));
                          }}
                          className={`h-9 w-20 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] ${
                            isAddon ? 'pl-5 pr-2' : 'px-2'
                          } text-right font-mono text-xs font-bold tabular-nums text-[var(--ps-text)] ${focusBorder} focus:outline-none`}
                        />
                      </div>
                    ) : (
                      <span
                        className={`inline-flex h-9 items-center rounded-lg border px-2.5 font-mono text-[11px] font-bold ${unlimitedChipClass}`}
                      >
                        {isAddon ? '+∞ Unlimited' : 'Unlimited'}
                      </span>
                    )}
                    <button
                      type="button"
                      aria-pressed={modState.quota.unlimited}
                      title={
                        modState.quota.unlimited
                          ? 'Switch to numeric cap'
                          : 'Set unlimited (∞)'
                      }
                      onClick={() =>
                        updateSubModule(subKey, (cur) => {
                          const curQ = cur?.quota || {
                            value: defaultToggleLimit,
                            unlimited: false,
                          };
                          return {
                            enabled: true,
                            quota: {
                              value: Math.max(
                                1,
                                curQ.value || defaultToggleLimit
                              ),
                              unlimited: !curQ.unlimited,
                            },
                          };
                        })
                      }
                      className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                        modState.quota.unlimited
                          ? unlimitedActiveClass
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      <InfinityIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {enabledCount > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--ps-border)]/70 bg-[var(--ps-bg)] px-2.5 py-1.5 text-[10.5px] text-[var(--ps-text-muted)]">
          <span className="font-bold text-[var(--ps-text)]">
            {isAddon ? 'Derived Delta:' : 'Derived Cap:'}
          </span>
          <span
            className={`font-mono font-bold ${
              isAddon
                ? 'text-indigo-700 dark:text-indigo-300'
                : 'text-[var(--ps-accent)]'
            }`}
          >
            {maxBookableResources.unlimited
              ? `${isAddon ? '+' : ''}Unlimited units / listing`
              : `${isAddon ? '+' : ''}${maxBookableResources.value} total units / listing`}
          </span>
          {canUseSeatBuilder && (
            <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 font-bold text-emerald-700 dark:text-emerald-300">
              2D Seat Builder: Auto-ON
            </span>
          )}
          {hotelMultiRoom && (
            <span className="rounded bg-sky-500/12 px-1.5 py-0.5 font-bold text-sky-700 dark:text-sky-300">
              Hotel Multi-Room: Auto-ON
            </span>
          )}
        </div>
      )}
    </div>
  );
}
