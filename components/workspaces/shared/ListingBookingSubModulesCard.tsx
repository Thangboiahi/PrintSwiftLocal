'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  BedDouble,
  BookOpen,
  Building2,
  Bus,
  CalendarDays,
  Check,
  ChevronDown,
  Lock,
  Ticket,
  Trophy,
} from 'lucide-react';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import {
  BOOKING_SUB_MODULE_KEYS_CAP,
  type BookingSubModuleKey,
  type ListingFeatureConfig,
  type ResolvedBookingSubModulesMap,
} from '@/lib/listings/resolve-capabilities';
import { BOOKING_SUB_MODULE_META } from '@/lib/subscriptions/plan-form-serializer';
import {
  LISTING_BOOKING_MODE_OPTIONS,
  type ListingBookingMode,
} from '@/lib/bookings/bus-types';

const MODULE_ICONS: Record<
  BookingSubModuleKey,
  React.ComponentType<{ className?: string }>
> = {
  turfs_courts: Trophy,
  halls_venues: Building2,
  study_desks: BookOpen,
  hotel_rooms: BedDouble,
  fleet_routes: Bus,
  ticketed_events: Ticket,
};

const MODULE_STEP3_GUIDANCE: Record<
  BookingSubModuleKey,
  {
    headline: string;
    setupNote: string;
    compatibleModes: ListingBookingMode[];
  }
> = {
  turfs_courts: {
    headline: 'Turfs, Courts & Hourly Slots',
    setupNote:
      'Configure slot duration, peak evening pricing, turf surface, team format & floodlights inside your Bookings Desk after saving.',
    compatibleModes: ['slot_hourly', 'appointment_slot'],
  },
  halls_venues: {
    headline: 'Halls, Banquets & Venues',
    setupNote:
      'Configure full-day or half-day hall rates, guest capacity, deposit %, and blackout dates in your Bookings Desk.',
    compatibleModes: ['day_hall', 'slot_hourly'],
  },
  study_desks: {
    headline: 'Study Halls & Reading Desks',
    setupNote:
      'Configure optional 2D Desk Seat Maps and Monthly Pass / Shift Rules (Morning, Afternoon, Evening, Full-Day) per hall in your Bookings Desk.',
    compatibleModes: ['slot_hourly', 'per_person', 'per_seat_matrix'],
  },
  hotel_rooms: {
    headline: 'Hotel Rooms, Homestays & Suites',
    setupNote:
      'Configure check-in/out times, property amenities, and room categories below and in your Bookings Desk.',
    compatibleModes: ['nightly_stay'],
  },
  fleet_routes: {
    headline: 'Inter-City Fleet Routes & 2D Seat Maps',
    setupNote:
      'Create bus/sumo routes, Lamka boarding localities, departure schedules, and interactive 2D Seat Matrix layouts in your Bus / Fleet Routes Desk.',
    compatibleModes: ['per_seat_matrix', 'per_person'],
  },
  ticketed_events: {
    headline: 'Ticketed Events & Gate Passes',
    setupNote:
      'Publish event passes, per-person ticket quotas, and QR entry verification in your Bookings Desk.',
    compatibleModes: ['per_person', 'per_seat_matrix'],
  },
};

const VENUE_PRIMARY_KEYS: readonly BookingSubModuleKey[] = [
  'turfs_courts',
  'halls_venues',
  'study_desks',
  'ticketed_events',
] as const;

export function getPrimaryBookingSubModulesForVertical(
  vertical: string
): BookingSubModuleKey[] {
  const v = String(vertical || '').trim().toLowerCase();
  if (v === 'hotel_stay') {
    return ['hotel_rooms'];
  }
  if (v === 'vehicle_fleet' || v === 'transport' || v === 'bus_travel') {
    return ['fleet_routes'];
  }
  return [...VENUE_PRIMARY_KEYS];
}

/**
 * Picks ONLY the single booking sub-module matching Step 1's primary vertical
 * (when entitled by the owner's plan). Never auto-enables `fleet_routes` or
 * `hotel_rooms` on a `booking_venue` (Turf/Hall) listing.
 */
export function getDefaultBookingSubModuleForVertical(
  vertical: string,
  planModules: ResolvedBookingSubModulesMap,
  isSuperAdmin = false
): BookingSubModuleKey | null {
  const isEntitled = (key: BookingSubModuleKey): boolean =>
    Boolean(isSuperAdmin || planModules[key]?.enabled);

  const v = String(vertical || '').trim().toLowerCase();
  if (v === 'hotel_stay') {
    return isEntitled('hotel_rooms') ? 'hotel_rooms' : null;
  }
  if (v === 'vehicle_fleet' || v === 'transport' || v === 'bus_travel') {
    return isEntitled('fleet_routes') ? 'fleet_routes' : null;
  }
  if (v === 'booking_venue') {
    return VENUE_PRIMARY_KEYS.find((k) => isEntitled(k)) ?? null;
  }
  return BOOKING_SUB_MODULE_KEYS_CAP.find((k) => isEntitled(k)) ?? null;
}

export function formatSubModuleCapPill(
  key: BookingSubModuleKey,
  resolved: { enabled: boolean; limit: number | null; isUnlimited: boolean }
): string {
  const meta = BOOKING_SUB_MODULE_META[key];
  if (!resolved.enabled) return 'Locked';
  if (resolved.isUnlimited || resolved.limit === null) {
    return `Unlimited ${meta.pluralUnit}`;
  }
  const n = Math.max(0, Math.floor(resolved.limit));
  return `Up to ${n} ${n === 1 ? meta.singularUnit : meta.pluralUnit}`;
}

export function getActiveBookingSubModuleKeys(
  featureConfig: ListingFeatureConfig,
  planModules: ResolvedBookingSubModulesMap,
  vertical: string
): BookingSubModuleKey[] {
  // Zero-contradiction invariant: when parent Online Bookings is OFF, zero child sub-modules are active.
  if (featureConfig.bookings === false) {
    return [];
  }

  const raw = featureConfig.booking_modules;
  if (raw && typeof raw === 'object') {
    const explicitlySelected = BOOKING_SUB_MODULE_KEYS_CAP.filter(
      (k) => raw[k] === true
    );
    if (explicitlySelected.length > 0) {
      return explicitlySelected;
    }
    const hasExplicitFalse = BOOKING_SUB_MODULE_KEYS_CAP.some(
      (k) => raw[k] === false
    );
    if (hasExplicitFalse) {
      return [];
    }
  }

  // Legacy hydration fallback when `bookings: true` without granular `booking_modules`
  if (featureConfig.bookings === true) {
    const matched = getDefaultBookingSubModuleForVertical(
      vertical,
      planModules,
      false
    );
    if (matched) return [matched];
  }
  return [];
}

export function deriveBookingModeFromSubModules(
  activeKeys: BookingSubModuleKey[],
  vertical: string,
  currentMode: ListingBookingMode
): { bookingEnabled: boolean; bookingMode: ListingBookingMode } {
  if (activeKeys.length === 0) {
    return { bookingEnabled: false, bookingMode: 'none' };
  }
  const compatible = new Set<ListingBookingMode>();
  for (const key of activeKeys) {
    for (const mode of MODULE_STEP3_GUIDANCE[key].compatibleModes) {
      compatible.add(mode);
    }
  }
  if (currentMode !== 'none' && compatible.has(currentMode)) {
    return { bookingEnabled: true, bookingMode: currentMode };
  }
  if (activeKeys.includes('hotel_rooms') || vertical === 'hotel_stay') {
    return { bookingEnabled: true, bookingMode: 'nightly_stay' };
  }
  if (activeKeys.includes('fleet_routes')) {
    return { bookingEnabled: true, bookingMode: 'per_seat_matrix' };
  }
  if (activeKeys.includes('halls_venues') && !activeKeys.includes('turfs_courts')) {
    return { bookingEnabled: true, bookingMode: 'day_hall' };
  }
  if (activeKeys.includes('ticketed_events') && activeKeys.length === 1) {
    return { bookingEnabled: true, bookingMode: 'per_person' };
  }
  return { bookingEnabled: true, bookingMode: 'slot_hourly' };
}

export interface ListingBookingSubModulesCardProps {
  vertical: string;
  featureConfig: ListingFeatureConfig;
  planBookingModules: ResolvedBookingSubModulesMap;
  isSuperAdmin: boolean;
  isFreeDirectoryMode: boolean;
  planName: string;
  disabled?: boolean;
  /** When true, renders compactly inside the unified `Online Bookings` switch card. */
  embedded?: boolean;
  onToggleSubModule: (key: BookingSubModuleKey, nextEnabled: boolean) => void;
}

export function ListingBookingSubModulesCard({
  vertical,
  featureConfig,
  planBookingModules,
  isSuperAdmin,
  isFreeDirectoryMode,
  planName,
  disabled = false,
  embedded = false,
  onToggleSubModule,
}: ListingBookingSubModulesCardProps) {
  const activeKeys = getActiveBookingSubModuleKeys(
    featureConfig,
    planBookingModules,
    vertical
  );

  const primaryKeys = useMemo(
    () => getPrimaryBookingSubModulesForVertical(vertical),
    [vertical]
  );
  const otherKeys = useMemo(
    () => BOOKING_SUB_MODULE_KEYS_CAP.filter((k) => !primaryKeys.includes(k)),
    [primaryKeys]
  );
  const hasActiveOther = otherKeys.some((k) => activeKeys.includes(k));
  const [showOtherTypes, setShowOtherTypes] = useState<boolean>(hasActiveOther);
  const isOtherExpanded = Boolean(showOtherTypes || hasActiveOther);

  const renderSubModuleTile = (key: BookingSubModuleKey) => {
    const meta = BOOKING_SUB_MODULE_META[key];
    const Icon = MODULE_ICONS[key];
    const planMod = planBookingModules[key];
    const isPlanEntitled = Boolean(
      isSuperAdmin || (!isFreeDirectoryMode && Boolean(planMod?.enabled))
    );
    const isChecked = activeKeys.includes(key);
    const canToggle = !disabled && (isPlanEntitled || isChecked);
    const capLabel = isSuperAdmin
      ? `Unlimited ${meta.pluralUnit}`
      : formatSubModuleCapPill(key, planMod);

    return (
      <div
        key={key}
        data-testid={`listing-booking-submodule-${key}`}
        className={`rounded-xl border p-3 transition-colors flex flex-col justify-between gap-2 ${
          isChecked
            ? 'border-[var(--ps-accent)] bg-[var(--ps-surface)]'
            : isPlanEntitled
              ? 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
              : 'border-[var(--ps-border)]/70 bg-[var(--ps-surface-alt)]/60 opacity-85'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <div
              className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                isChecked
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
              }`}
            >
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-[var(--ps-text)] leading-tight">
                {meta.shortLabel}
              </p>
              <p className="mt-0.5 text-[10px] text-[var(--ps-text-muted)] line-clamp-2">
                {meta.description}
              </p>
            </div>
          </div>

          {/* 44px+ high-contrast toggle switch (Light, Dark & Grayscale safe) */}
          <button
            type="button"
            role="switch"
            aria-checked={isChecked}
            aria-label={`Toggle ${meta.label}`}
            disabled={!canToggle}
            onClick={() => onToggleSubModule(key, !isChecked)}
            className={`inline-flex min-h-[44px] min-w-[48px] shrink-0 items-center justify-end ${
              !canToggle ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'
            }`}
          >
            <span
              className={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors ${
                isChecked
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]'
              }`}
            >
              <span
                className={`inline-flex h-4.5 w-4.5 items-center justify-center rounded-full shadow-xs transition-transform ${
                  isChecked
                    ? 'translate-x-5 bg-[var(--ps-accent-fg)] text-[var(--ps-accent)]'
                    : 'translate-x-0.5 bg-[var(--ps-text-muted)] text-transparent'
                }`}
              >
                {isChecked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
              </span>
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-[var(--ps-border)]/60">
          {isPlanEntitled ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/12 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
              {capLabel}
            </span>
          ) : (
            <Link
              href="/pricing"
              className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 dark:text-amber-300 hover:underline"
              title={`${meta.label} is not included on ${planName}`}
            >
              <Lock className="h-3 w-3 shrink-0" />
              <span>Not in current plan · View Plans →</span>
            </Link>
          )}
          <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
            {isChecked ? 'Enabled' : 'Off'}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div
      data-testid="listing-booking-submodules-switchboard"
      className={
        embedded
          ? 'pt-3 border-t border-[var(--ps-border)]/70 space-y-2.5'
          : 'rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {embedded ? (
            <p className="text-[11px] font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
              <CalendarDays className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
              <span>Booking Types Included on This Listing</span>
            </p>
          ) : (
            <h4 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
              <CalendarDays className="w-4 h-4 text-[var(--ps-accent)]" />
              <span>Online Booking Types</span>
            </h4>
          )}
          <p className="mt-0.5 text-[10.5px] text-[var(--ps-text-muted)]">
            Step 3 setup panels adapt strictly to the booking types enabled below.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
          {activeKeys.length} enabled
        </span>
      </div>

      {isFreeDirectoryMode && !isSuperAdmin && (
        <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>Not in current plan for this business type.</span>
          <Link
            href="/pricing"
            className="font-extrabold text-[var(--ps-accent)] hover:underline"
          >
            View Plans →
          </Link>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {primaryKeys.map((key) => renderSubModuleTile(key))}
      </div>

      {otherKeys.length > 0 && (
        <div className="space-y-2">
          <button
            type="button"
            data-testid="toggle-other-booking-types-btn"
            onClick={() => setShowOtherTypes((prev) => !prev)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-bold text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
          >
            <span>
              {isOtherExpanded
                ? 'Hide other booking types'
                : `Show other booking types (${otherKeys.length})`}
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${
                isOtherExpanded ? 'rotate-180' : ''
              }`}
            />
          </button>

          {isOtherExpanded && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {otherKeys.map((key) => renderSubModuleTile(key))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface BookingSubModulesStep3SetupCardProps {
  vertical: string;
  featureConfig: ListingFeatureConfig;
  planBookingModules: ResolvedBookingSubModulesMap;
  bookingEnabled: boolean;
  bookingMode: ListingBookingMode;
  isSuperAdmin: boolean;
  isFreeDirectoryMode: boolean;
  planName: string;
  onChangeBookingMode: (mode: ListingBookingMode) => void;
  onJumpToStep2: () => void;
}

export function BookingSubModulesStep3SetupCard({
  vertical,
  featureConfig,
  planBookingModules,
  bookingEnabled,
  bookingMode,
  isSuperAdmin,
  isFreeDirectoryMode,
  planName,
  onChangeBookingMode,
  onJumpToStep2,
}: BookingSubModulesStep3SetupCardProps) {
  // Zero orphaned Step 3 setup panels when parent Online Bookings is OFF
  if (!featureConfig.bookings || !bookingEnabled) {
    return null;
  }

  const activeKeys = getActiveBookingSubModuleKeys(
    featureConfig,
    planBookingModules,
    vertical
  );

  if (activeKeys.length === 0) {
    return null;
  }

  const compatibleModesSet = new Set<ListingBookingMode>();
  for (const key of activeKeys) {
    for (const m of MODULE_STEP3_GUIDANCE[key].compatibleModes) {
      compatibleModesSet.add(m);
    }
  }

  const seatBuilderAllowed = Boolean(
    isSuperAdmin ||
      Boolean(planBookingModules.fleet_routes?.enabled) ||
      Boolean(planBookingModules.study_desks?.enabled)
  );

  const filteredModeOptions = LISTING_BOOKING_MODE_OPTIONS.filter((opt) => {
    if (opt.value === 'none') return false;
    if (compatibleModesSet.size === 0) return true;
    return compatibleModesSet.has(opt.value);
  });

  return (
    <div
      data-testid="listing-wizard-booking-mode-card"
      className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
            <CalendarDays className="w-4 h-4 text-[var(--ps-accent)]" />
            <span>Online Bookings · Active Types &amp; Checkout Mode</span>
          </h4>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Showing setup controls strictly for the booking types enabled in Step 2.
          </p>
        </div>
        <button
          type="button"
          onClick={onJumpToStep2}
          className="inline-flex min-h-[44px] items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
        >
          Edit in 2. Features
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {activeKeys.map((key) => {
          const Icon = MODULE_ICONS[key];
          const guide = MODULE_STEP3_GUIDANCE[key];
          const capLabel = isSuperAdmin
            ? `Unlimited ${BOOKING_SUB_MODULE_META[key].pluralUnit}`
            : formatSubModuleCapPill(key, planBookingModules[key]);

          return (
            <div
              key={key}
              data-testid={`step3-booking-submodule-panel-${key}`}
              className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--ps-text)]">
                  <Icon className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>{guide.headline}</span>
                </span>
                <span className="rounded-md bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                  {capLabel}
                </span>
              </div>
              <p className="text-[11px] text-[var(--ps-text-muted)] leading-relaxed">
                {guide.setupNote}
              </p>
            </div>
          );
        })}
      </div>

      {isFreeDirectoryMode && !isSuperAdmin ? (
        <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>Not in current plan ({planName}).</span>
          <Link
            href="/pricing"
            className="font-extrabold text-[var(--ps-accent)] hover:underline"
          >
            View Plans →
          </Link>
        </div>
      ) : (
        filteredModeOptions.length > 0 && (
          <div className="space-y-1.5">
            <CustomSelectModal
              label="Primary Customer Booking Experience"
              value={
                filteredModeOptions.some((o) => o.value === bookingMode)
                  ? bookingMode
                  : filteredModeOptions[0].value
              }
              onChange={(val) => onChangeBookingMode(val as ListingBookingMode)}
              options={filteredModeOptions.map((opt) => ({
                value: opt.value,
                label:
                  opt.value === 'per_seat_matrix' && !seatBuilderAllowed
                    ? `${opt.label} (Upgrade Required)`
                    : opt.label,
                description: opt.description,
              }))}
              testId="wizard-booking-mode-select"
            />
          </div>
        )
      )}
    </div>
  );
}
