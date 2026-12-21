'use client';

import React from 'react';
import Link from 'next/link';
import { BookOpen, Grid3X3, Lock, CalendarClock } from 'lucide-react';
import {
  BOOKING_SUB_MODULE_KEYS_CAP,
  type BookingSubModuleKey,
  type ResolvedBookingSubModulesMap,
} from '@/lib/listings/resolve-capabilities';
import { BOOKING_SUB_MODULE_META } from '@/lib/subscriptions/plan-form-serializer';
import type { ListingBookingResource } from '@/lib/bookings/types';
import {
  generatePresetSeatMatrix,
  type SeatMatrixCell,
} from '@/lib/bookings/bus-types';
import { SeatMatrixBuilder } from '@/components/workspaces/bookings/SeatMatrixBuilder';

export interface ResourceTypeCatalogItem {
  value: string;
  label: string;
  subModule: BookingSubModuleKey;
  isTurfLike: boolean;
}

export const RESOURCE_TYPE_CATALOG: readonly ResourceTypeCatalogItem[] = [
  {
    value: 'turf_pitch',
    label: 'Football / Cricket Turf Pitch',
    subModule: 'turfs_courts',
    isTurfLike: true,
  },
  {
    value: 'court',
    label: 'Badminton / Futsal / Pickleball Court',
    subModule: 'turfs_courts',
    isTurfLike: true,
  },
  {
    value: 'studio',
    label: 'Gym / Dance / Photo Studio',
    subModule: 'turfs_courts',
    isTurfLike: false,
  },
  {
    value: 'equipment',
    label: 'Sports Gear / Equipment',
    subModule: 'turfs_courts',
    isTurfLike: false,
  },
  {
    value: 'venue_hall',
    label: 'Community / Banquet / Event Hall',
    subModule: 'halls_venues',
    isTurfLike: false,
  },
  {
    value: 'study_desk',
    label: 'Study Hall / Reading Desk Space',
    subModule: 'study_desks',
    isTurfLike: false,
  },
  {
    value: 'hotel_room',
    label: 'Hotel Room / Homestay Suite',
    subModule: 'hotel_rooms',
    isTurfLike: false,
  },
  {
    value: 'ticketed_event',
    label: 'Ticketed Event / Show / Gate Pass',
    subModule: 'ticketed_events',
    isTurfLike: false,
  },
] as const;

export function resolveResourceTypeSubModule(
  resourceType: string | null | undefined,
  isHotel: boolean
): BookingSubModuleKey {
  if (isHotel) return 'hotel_rooms';
  const normalized = String(resourceType || '').trim().toLowerCase();
  const hit = RESOURCE_TYPE_CATALOG.find((item) => item.value === normalized);
  if (hit) return hit.subModule;
  if (normalized.includes('study') || normalized.includes('desk')) return 'study_desks';
  if (normalized.includes('event') || normalized.includes('ticket')) return 'ticketed_events';
  if (normalized.includes('hall') || normalized.includes('venue') || normalized.includes('banquet')) {
    return 'halls_venues';
  }
  if (normalized.includes('room') || normalized.includes('suite') || normalized.includes('hotel')) {
    return 'hotel_rooms';
  }
  return 'turfs_courts';
}

export function resolveResourceSubModule(
  resource: ListingBookingResource & { resource_type?: string | null },
  isHotel: boolean
): BookingSubModuleKey {
  if (resource.resource_vertical === 'hotel_stay' || isHotel) {
    return 'hotel_rooms';
  }
  return resolveResourceTypeSubModule(resource.resource_type, false);
}

export function isTurfStyleResourceType(resourceType: string | null | undefined): boolean {
  const hit = RESOURCE_TYPE_CATALOG.find((item) => item.value === resourceType);
  return Boolean(hit?.isTurfLike);
}

export function countResourcesByBookingModule(
  resources: Array<ListingBookingResource & { resource_type?: string | null }>,
  isHotel: boolean
): Record<BookingSubModuleKey, number> {
  const counts: Record<BookingSubModuleKey, number> = {
    turfs_courts: 0,
    halls_venues: 0,
    study_desks: 0,
    hotel_rooms: 0,
    ticketed_events: 0,
  };
  for (const r of resources) {
    const key = resolveResourceSubModule(r, isHotel);
    counts[key] += 1;
  }
  return counts;
}

export interface PartitionedResourceTypes {
  selectable: ResourceTypeCatalogItem[];
  locked: Array<{
    subModule: BookingSubModuleKey;
    moduleLabel: string;
    exampleLabels: string[];
  }>;
}

export function getAllowedAndLockedResourceTypes(
  bookingModules: ResolvedBookingSubModulesMap,
  isHotel: boolean,
  isSuperAdmin: boolean
): PartitionedResourceTypes {
  const pool = isHotel
    ? RESOURCE_TYPE_CATALOG.filter((item) => item.subModule === 'hotel_rooms')
    : RESOURCE_TYPE_CATALOG.filter((item) => item.subModule !== 'hotel_rooms');

  const selectable: ResourceTypeCatalogItem[] = [];
  const lockedByModule = new Map<BookingSubModuleKey, string[]>();

  for (const item of pool) {
    const mod = bookingModules[item.subModule];
    if (isSuperAdmin || Boolean(mod?.enabled)) {
      selectable.push(item);
    } else {
      const existing = lockedByModule.get(item.subModule) || [];
      existing.push(item.label);
      lockedByModule.set(item.subModule, existing);
    }
  }

  const locked = Array.from(lockedByModule.entries()).map(([subModule, exampleLabels]) => ({
    subModule,
    moduleLabel: BOOKING_SUB_MODULE_META[subModule].label,
    exampleLabels,
  }));

  return { selectable, locked };
}

export function getSubModuleQuotaStatus(
  subModule: BookingSubModuleKey,
  bookingModules: ResolvedBookingSubModulesMap,
  countsByModule: Record<BookingSubModuleKey, number>,
  legacyAggregateLimit: number,
  totalResourceCount: number,
  isSuperAdmin: boolean
): {
  enabled: boolean;
  used: number;
  limit: number | null;
  isUnlimited: boolean;
  isAtCap: boolean;
  label: string;
} {
  const used = countsByModule[subModule] ?? 0;
  if (isSuperAdmin) {
    return {
      enabled: true,
      used,
      limit: null,
      isUnlimited: true,
      isAtCap: false,
      label: `${used} / ∞`,
    };
  }

  const mod = bookingModules[subModule];
  if (!mod || !mod.enabled) {
    return {
      enabled: false,
      used,
      limit: 0,
      isUnlimited: false,
      isAtCap: true,
      label: 'Locked',
    };
  }

  if (mod.isUnlimited || mod.limit === null) {
    // Preserve legacy finite cap fallback only if the aggregate cap is finite and reached
    if (legacyAggregateLimit >= 0 && totalResourceCount >= legacyAggregateLimit) {
      return {
        enabled: true,
        used: totalResourceCount,
        limit: legacyAggregateLimit,
        isUnlimited: false,
        isAtCap: true,
        label: `${totalResourceCount} / ${legacyAggregateLimit}`,
      };
    }
    return {
      enabled: true,
      used,
      limit: null,
      isUnlimited: true,
      isAtCap: false,
      label: `${used} / ∞`,
    };
  }

  const limit = Math.max(0, Math.floor(mod.limit));
  return {
    enabled: true,
    used,
    limit,
    isUnlimited: false,
    isAtCap: used >= limit,
    label: `${used} / ${limit}`,
  };
}

export function hasAnyAvailableResourceCapacity(
  bookingModules: ResolvedBookingSubModulesMap,
  countsByModule: Record<BookingSubModuleKey, number>,
  isHotel: boolean,
  legacyAggregateLimit: number,
  totalResourceCount: number,
  isSuperAdmin: boolean
): boolean {
  if (isSuperAdmin) return true;
  const relevantKeys: BookingSubModuleKey[] = isHotel
    ? ['hotel_rooms']
    : BOOKING_SUB_MODULE_KEYS_CAP.filter((k) => k !== 'hotel_rooms');
  return relevantKeys.some((k) => {
    const st = getSubModuleQuotaStatus(
      k,
      bookingModules,
      countsByModule,
      legacyAggregateLimit,
      totalResourceCount,
      isSuperAdmin
    );
    return st.enabled && !st.isAtCap;
  });
}

// =============================================================================
// Study Desks Optional 2D Desk Seat Map & Monthly Pass Rules
// =============================================================================

export type StudyDeskShiftKey = 'morning' | 'afternoon' | 'evening' | 'full_day';

export interface StudyDeskConfig {
  floor_label: string;
  room_name: string;
  desk_amenities: string[];
  daily_rate_inr: string;
  weekly_rate_inr: string;
  enable_2d_desk_map: boolean;
  desk_matrix_rows: number;
  desk_matrix_cols: number;
  desk_matrix_json: SeatMatrixCell[];
  enable_monthly_pass: boolean;
  monthly_pass_rate_inr: string;
  reserved_personal_desk: boolean;
  allowed_shifts: StudyDeskShiftKey[];
}

export const DESK_AMENITY_OPTIONS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'ac', label: 'AC' },
  { key: 'power_socket', label: 'Power Socket' },
  { key: 'wifi', label: 'Wi-Fi' },
  { key: 'locker', label: 'Locker' },
  { key: 'quiet_zone', label: 'Quiet Zone' },
  { key: 'natural_light', label: 'Natural Light' },
];

export const FLOOR_LABEL_PRESETS: ReadonlyArray<string> = [
  'Ground Floor',
  '1st Floor',
  '2nd Floor',
  '3rd Floor',
];

export const STUDY_DESK_SHIFT_OPTIONS: ReadonlyArray<{
  key: StudyDeskShiftKey;
  label: string;
  window: string;
}> = [
  { key: 'morning', label: 'Morning', window: '6 AM – 12 PM' },
  { key: 'afternoon', label: 'Afternoon', window: '12 PM – 5 PM' },
  { key: 'evening', label: 'Evening', window: '5 PM – 10 PM' },
  { key: 'full_day', label: 'Full-Day', window: 'All Shifts' },
];

export function createDefaultStudyDeskConfig(baseRate = 500): StudyDeskConfig {
  const deskFare = Math.max(20, Math.min(500, baseRate));
  const cells: SeatMatrixCell[] = [];
  let num = 1;
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 4; c += 1) {
      cells.push({
        row: r,
        col: c,
        cell_type: 'seat',
        seat_label: `F1-W${num}`,
        price_inr: deskFare,
      });
      num += 1;
    }
  }
  return {
    floor_label: '1st Floor',
    room_name: '',
    desk_amenities: ['power_socket', 'wifi', 'quiet_zone'],
    daily_rate_inr: '',
    weekly_rate_inr: '',
    enable_2d_desk_map: true,
    desk_matrix_rows: 3,
    desk_matrix_cols: 4,
    desk_matrix_json: cells,
    enable_monthly_pass: true,
    monthly_pass_rate_inr: '1800',
    reserved_personal_desk: true,
    allowed_shifts: ['morning', 'afternoon', 'evening', 'full_day'],
  };
}

export function hydrateStudyDeskConfig(raw: unknown, baseRate = 500): StudyDeskConfig {
  const fallback = createDefaultStudyDeskConfig(baseRate);
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const shiftsRaw = Array.isArray(obj.allowed_shifts) ? obj.allowed_shifts : null;
  const validShiftKeys: StudyDeskShiftKey[] = ['morning', 'afternoon', 'evening', 'full_day'];
  const allowed_shifts = shiftsRaw
    ? shiftsRaw
        .map((s) => String(s))
        .filter((s): s is StudyDeskShiftKey =>
          (validShiftKeys as readonly string[]).includes(s)
        )
    : fallback.allowed_shifts;

  return {
    floor_label: typeof obj.floor_label === 'string' && obj.floor_label.trim() ? obj.floor_label.trim() : fallback.floor_label,
    room_name: typeof obj.room_name === 'string' ? obj.room_name : '',
    desk_amenities: Array.isArray(obj.desk_amenities)
      ? obj.desk_amenities.map((a) => String(a).trim()).filter(Boolean)
      : fallback.desk_amenities,
    daily_rate_inr: obj.daily_rate_inr !== undefined && obj.daily_rate_inr !== null ? String(obj.daily_rate_inr) : '',
    weekly_rate_inr: obj.weekly_rate_inr !== undefined && obj.weekly_rate_inr !== null ? String(obj.weekly_rate_inr) : '',
    enable_2d_desk_map: Boolean(obj.enable_2d_desk_map),
    desk_matrix_rows:
      typeof obj.desk_matrix_rows === 'number' && obj.desk_matrix_rows > 0
        ? obj.desk_matrix_rows
        : fallback.desk_matrix_rows,
    desk_matrix_cols:
      typeof obj.desk_matrix_cols === 'number' && obj.desk_matrix_cols > 0
        ? obj.desk_matrix_cols
        : fallback.desk_matrix_cols,
    desk_matrix_json:
      Array.isArray(obj.desk_matrix_json) && obj.desk_matrix_json.length > 0
        ? (obj.desk_matrix_json as SeatMatrixCell[])
        : fallback.desk_matrix_json,
    enable_monthly_pass:
      typeof obj.enable_monthly_pass === 'boolean'
        ? obj.enable_monthly_pass
        : fallback.enable_monthly_pass,
    monthly_pass_rate_inr:
      obj.monthly_pass_rate_inr !== undefined && obj.monthly_pass_rate_inr !== null
        ? String(obj.monthly_pass_rate_inr)
        : fallback.monthly_pass_rate_inr,
    reserved_personal_desk:
      typeof obj.reserved_personal_desk === 'boolean'
        ? obj.reserved_personal_desk
        : fallback.reserved_personal_desk,
    allowed_shifts: allowed_shifts.length > 0 ? allowed_shifts : ['full_day'],
  };
}

const STUDY_DESK_STORAGE_PREFIX = 'ddoodle:study_desk_cfg:';

export function saveStudyDeskConfigCache(
  resourceId: string | null,
  config: StudyDeskConfig
): void {
  if (!resourceId || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${STUDY_DESK_STORAGE_PREFIX}${resourceId}`,
      JSON.stringify(config)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadStudyDeskConfigCache(
  resourceId: string | null,
  baseRate = 500
): StudyDeskConfig | null {
  if (!resourceId || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(
      `${STUDY_DESK_STORAGE_PREFIX}${resourceId}`
    );
    if (!raw) return null;
    return hydrateStudyDeskConfig(JSON.parse(raw), baseRate);
  } catch {
    return null;
  }
}

export interface StudyDeskConfigSectionProps {
  config: StudyDeskConfig;
  baseRateInr: number;
  onChange: (next: StudyDeskConfig) => void;
  onTotalDesksChange?: (count: number) => void;
}

export function StudyDeskConfigSection({
  config,
  baseRateInr,
  onChange,
  onTotalDesksChange,
}: StudyDeskConfigSectionProps) {
  const toggleShift = (shiftKey: StudyDeskShiftKey) => {
    const exists = config.allowed_shifts.includes(shiftKey);
    const nextShifts = exists
      ? config.allowed_shifts.filter((s) => s !== shiftKey)
      : [...config.allowed_shifts, shiftKey];
    onChange({
      ...config,
      allowed_shifts: nextShifts.length > 0 ? nextShifts : [shiftKey],
    });
  };

  return (
    <div
      data-testid="study-desk-config-section"
      className="sm:col-span-2 rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/5 p-3.5 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-[var(--ps-accent)]" />
          <div>
            <p className="text-xs font-extrabold text-[var(--ps-text)]">
              Study Hall Desk Map &amp; Monthly Pass Rules
            </p>
            <p className="text-[10px] text-[var(--ps-text-muted)]">
              Optional 2D seat selection map and monthly shift pass pricing for this study hall.
            </p>
          </div>
        </div>
      </div>

      {/* v40y: Floor, Room Name, Desk Amenities & Period Rates */}
      <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <span className="text-[10px] font-bold text-[var(--ps-text-muted)]">
              Floor Label
            </span>
            <div className="flex flex-wrap gap-1">
              {FLOOR_LABEL_PRESETS.map((fl) => (
                <button
                  key={fl}
                  type="button"
                  onClick={() => onChange({ ...config, floor_label: fl })}
                  className={`min-h-[32px] rounded-md border px-2 text-[10px] font-bold cursor-pointer ${
                    config.floor_label === fl
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {fl}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={config.floor_label}
              onChange={(e) => onChange({ ...config, floor_label: e.target.value })}
              placeholder="e.g. 1st Floor"
              className="h-10 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
            />
          </div>

          <label className="space-y-1">
            <span className="text-[10px] font-bold text-[var(--ps-text-muted)]">
              Room / Zone Name
            </span>
            <input
              type="text"
              value={config.room_name}
              onChange={(e) => onChange({ ...config, room_name: e.target.value })}
              placeholder="e.g. Silent Reading Hall A"
              className="h-10 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
            />
          </label>
        </div>

        <div className="space-y-1">
          <span className="text-[10px] font-bold text-[var(--ps-text-muted)]">
            Desk Amenities
          </span>
          <div className="flex flex-wrap gap-1.5">
            {DESK_AMENITY_OPTIONS.map((am) => {
              const active = config.desk_amenities.includes(am.key);
              return (
                <button
                  key={am.key}
                  type="button"
                  onClick={() =>
                    onChange({
                      ...config,
                      desk_amenities: active
                        ? config.desk_amenities.filter((k) => k !== am.key)
                        : [...config.desk_amenities, am.key],
                    })
                  }
                  className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] font-bold cursor-pointer ${
                    active
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {am.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="space-y-1">
            <span className="text-[10px] font-bold text-[var(--ps-text-muted)]">
              Daily Pass Rate (₹ / day)
            </span>
            <input
              type="number"
              min={0}
              value={config.daily_rate_inr}
              onChange={(e) => onChange({ ...config, daily_rate_inr: e.target.value })}
              placeholder="150"
              className="h-10 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] font-bold text-[var(--ps-text-muted)]">
              Weekly Pass Rate (₹ / week)
            </span>
            <input
              type="number"
              min={0}
              value={config.weekly_rate_inr}
              onChange={(e) => onChange({ ...config, weekly_rate_inr: e.target.value })}
              placeholder="800"
              className="h-10 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
            />
          </label>
        </div>
      </div>

      {/* Monthly Pass Rules */}
      <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[var(--ps-text)]">
            <CalendarClock className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>Monthly Pass &amp; Shift Rules</span>
          </span>
          <label className="inline-flex min-h-[36px] items-center gap-2 text-[11px] font-bold text-[var(--ps-text)] cursor-pointer">
            <input
              type="checkbox"
              checked={config.enable_monthly_pass}
              onChange={(e) =>
                onChange({ ...config, enable_monthly_pass: e.target.checked })
              }
              className="h-4 w-4 rounded accent-[var(--ps-accent)]"
            />
            <span>Offer Monthly Pass</span>
          </label>
        </div>

        {config.enable_monthly_pass && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-[10px] font-bold text-[var(--ps-text-muted)]">
                  Monthly Pass Rate (₹ / month)
                </span>
                <input
                  type="number"
                  min={0}
                  value={config.monthly_pass_rate_inr}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      monthly_pass_rate_inr: e.target.value,
                    })
                  }
                  placeholder="1200"
                  className="h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs"
                />
              </label>

              <label className="flex min-h-[44px] items-center gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 self-end cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.reserved_personal_desk}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      reserved_personal_desk: e.target.checked,
                    })
                  }
                  className="h-4 w-4 rounded accent-[var(--ps-accent)]"
                />
                <span className="text-[11px] font-bold text-[var(--ps-text)]">
                  Lock Dedicated Desk Number
                </span>
              </label>
            </div>

            <div className="space-y-1">
              <span className="text-[10px] font-bold text-[var(--ps-text-muted)]">
                Available Study Shifts
              </span>
              <div className="flex flex-wrap gap-1.5">
                {STUDY_DESK_SHIFT_OPTIONS.map((shift) => {
                  const active = config.allowed_shifts.includes(shift.key);
                  return (
                    <button
                      key={shift.key}
                      type="button"
                      onClick={() => toggleShift(shift.key)}
                      className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-accent)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      {shift.label}{' '}
                      <span className="opacity-75 font-normal">({shift.window})</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Optional 2D Desk Seat Map */}
      <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[var(--ps-text)]">
            <Grid3X3 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>Optional 2D Desk Seat Map</span>
          </span>
          <label className="inline-flex min-h-[36px] items-center gap-2 text-[11px] font-bold text-[var(--ps-text)] cursor-pointer">
            <input
              type="checkbox"
              checked={config.enable_2d_desk_map}
              onChange={(e) =>
                onChange({ ...config, enable_2d_desk_map: e.target.checked })
              }
              className="h-4 w-4 rounded accent-[var(--ps-accent)]"
            />
            <span>Enable Interactive Desk Picker</span>
          </label>
        </div>

        {config.enable_2d_desk_map && (
          <SeatMatrixBuilder
            mode="study_desk"
            pricingMode="per_seat"
            onPricingModeChange={() => {}}
            rows={config.desk_matrix_rows}
            cols={config.desk_matrix_cols}
            cells={config.desk_matrix_json}
            baseFareInr={Math.max(0, baseRateInr)}
            canUseSeatBuilder={true}
            onMatrixChange={(next) => {
              onChange({
                ...config,
                desk_matrix_rows: next.rows,
                desk_matrix_cols: next.cols,
                desk_matrix_json: next.cells,
              });
              if (onTotalDesksChange && next.activeSeatCount > 0) {
                onTotalDesksChange(next.activeSeatCount);
              }
            }}
          />
        )}
      </div>
    </div>
  );
}

export interface LockedModulesNoteProps {
  locked: PartitionedResourceTypes['locked'];
  planName: string;
}

export function LockedBookingSubModulesNote({
  locked,
  planName,
}: LockedModulesNoteProps) {
  if (locked.length === 0) return null;
  return (
    <div
      data-testid="locked-booking-resource-types-note"
      className="sm:col-span-2 rounded-lg border border-amber-500/30 bg-amber-500/8 px-3 py-2 space-y-1 text-[11px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 font-bold text-amber-800 dark:text-amber-200">
          <Lock className="h-3 w-3" />
          <span>Other space types locked on {planName}:</span>
        </span>
        <Link
          href="/pricing"
          className="font-extrabold text-[var(--ps-accent)] hover:underline"
        >
          Upgrade Plan →
        </Link>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {locked.map((item) => (
          <span
            key={item.subModule}
            className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]"
          >
            <Lock className="h-2.5 w-2.5 text-amber-600 dark:text-amber-400" />
            <span>
              {item.exampleLabels[0]} (unlocks with {item.moduleLabel})
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
