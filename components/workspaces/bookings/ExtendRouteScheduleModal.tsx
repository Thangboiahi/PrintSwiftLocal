'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { CalendarPlus, ArrowLeftRight, Clock, CheckCircle2, AlertCircle } from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import { CustomTimePicker } from '@/components/ui/CustomTimePicker';
import { supabase } from '@/lib/supabase/client';
import { formatClockTime12h, type BusRouteRecord, type BusScheduleRecord } from '@/lib/bookings/bus-types';

const WEEKDAY_LABELS = [
  { value: 1, short: 'M' },
  { value: 2, short: 'T' },
  { value: 3, short: 'W' },
  { value: 4, short: 'T' },
  { value: 5, short: 'F' },
  { value: 6, short: 'S' },
  { value: 0, short: 'S' },
];

const DURATION_OPTIONS = [7, 14, 30] as const;

function getTodayIstYmd(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

function formatShortDate(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  const dt = new Date(`${ymd}T00:00:00+05:30`);
  if (Number.isNaN(dt.getTime())) return ymd;
  return dt.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

function normalizeHhMm(raw: string | null | undefined, fallback = '06:30'): string {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return fallback;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function getDowUtc(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
}

export interface ExtendRouteScheduleModalProps {
  open: boolean;
  onClose: () => void;
  route: BusRouteRecord | null;
  returnRoute: BusRouteRecord | null;
  schedules: BusScheduleRecord[];
  vehicleListingId?: string | null;
  onExtended: (message: string) => void;
}

export function ExtendRouteScheduleModal({
  open,
  onClose,
  route,
  returnRoute,
  schedules,
  vehicleListingId,
  onExtended,
}: ExtendRouteScheduleModalProps) {
  const [extendDays, setExtendDays] = useState<number>(14);
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5, 6]);
  const [depTimes, setDepTimes] = useState<string[]>(['06:30']);
  const [editingTimeIdx, setEditingTimeIdx] = useState<number | null>(null);
  const [addingTime, setAddingTime] = useState(false);
  const [includeReturn, setIncludeReturn] = useState<boolean>(true);
  const [returnTime, setReturnTime] = useState<string>('06:30');
  const [returnDayOffset, setReturnDayOffset] = useState<number>(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const hasLinkedReturn = Boolean(route?.return_route_id && returnRoute && !returnRoute.archived_at);

  const lastUnarchivedDate = useMemo(() => {
    if (!route) return null;
    const dates = schedules
      .filter((s) => s.route_id === route.id && !s.archived_at && s.status !== 'cancelled')
      .map((s) => s.travel_date)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    return dates.length > 0 ? dates[dates.length - 1] : null;
  }, [route, schedules]);

  const startDate = useMemo(() => {
    const today = getTodayIstYmd();
    if (!lastUnarchivedDate) return today;
    const next = addDaysYmd(lastUnarchivedDate, 1);
    return next > today ? next : today;
  }, [lastUnarchivedDate]);

  const endDate = useMemo(() => addDaysYmd(startDate, extendDays - 1), [startDate, extendDays]);

  useEffect(() => {
    if (!open || !route) return;
    setErrorMsg(null);
    setExtendDays(14);
    const routeScheds = schedules
      .filter((s) => s.route_id === route.id && s.recurrence_rule)
      .sort((a, b) => b.travel_date.localeCompare(a.travel_date));
    const latestRule = routeScheds[0]?.recurrence_rule as Record<string, unknown> | undefined;

    const ruleDays = Array.isArray(latestRule?.weekdays)
      ? (latestRule.weekdays as unknown[])
          .map(Number)
          .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
      : [];
    const defaultDays = Array.isArray(route.default_operating_weekdays)
      ? route.default_operating_weekdays.filter((n) => n >= 0 && n <= 6)
      : [];
    setWeekdays(ruleDays.length > 0 ? ruleDays : defaultDays.length > 0 ? defaultDays : [1, 2, 3, 4, 5, 6]);

    const ruleTimes = Array.isArray(latestRule?.departure_times)
      ? (latestRule.departure_times as unknown[])
          .map((t) => normalizeHhMm(String(t), ''))
          .filter(Boolean)
      : [];
    const defaultTimes = Array.isArray(route.default_departure_times)
      ? route.default_departure_times.map((t) => normalizeHhMm(t, '')).filter(Boolean)
      : [];
    setDepTimes(ruleTimes.length > 0 ? ruleTimes : defaultTimes.length > 0 ? defaultTimes : ['06:30']);

    setIncludeReturn(Boolean(route.return_route_id && returnRoute && !returnRoute.archived_at));
    const ruleRetTime =
      typeof latestRule?.return_departure_time === 'string'
        ? normalizeHhMm(latestRule.return_departure_time, '')
        : '';
    const retDefault = returnRoute?.default_departure_times?.[0]
      ? normalizeHhMm(returnRoute.default_departure_times[0], '06:30')
      : '06:30';
    setReturnTime(ruleRetTime || retDefault);

    const ruleOffset =
      typeof latestRule?.return_day_offset === 'number' && Number.isFinite(latestRule.return_day_offset)
        ? Math.max(0, Math.min(2, latestRule.return_day_offset))
        : 0;
    setReturnDayOffset(ruleOffset);
  }, [open, route, returnRoute, schedules]);

  const previewCounts = useMemo(() => {
    let matchingDays = 0;
    for (let i = 0; i < extendDays; i++) {
      const ymd = addDaysYmd(startDate, i);
      if (weekdays.includes(getDowUtc(ymd))) matchingDays += 1;
    }
    const outbound = matchingDays * depTimes.length;
    const ret = hasLinkedReturn && includeReturn ? matchingDays : 0;
    return { matchingDays, outbound, ret, total: outbound + ret };
  }, [startDate, extendDays, weekdays, depTimes, hasLinkedReturn, includeReturn]);

  const toggleWeekday = (day: number) => {
    setWeekdays((prev) =>
      prev.includes(day) ? (prev.length > 1 ? prev.filter((d) => d !== day) : prev) : [...prev, day]
    );
  };

  const handleSubmit = async () => {
    if (!route) return;
    if (weekdays.length === 0) {
      setErrorMsg('Pick at least one operating day.');
      return;
    }
    if (depTimes.length === 0) {
      setErrorMsg('Add at least one departure time.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const { data, error } = await supabase.rpc('extend_route_with_return', {
        p_route_id: route.id,
        p_extend_days: extendDays,
        p_include_return: hasLinkedReturn && includeReturn,
        p_weekdays: weekdays,
        p_departure_times: depTimes,
        p_return_departure_time: hasLinkedReturn && includeReturn ? returnTime : null,
        p_return_day_offset: hasLinkedReturn && includeReturn ? returnDayOffset : null,
        p_skip_dates: [],
        p_vehicle_listing_id: vehicleListingId || route.vehicle_listing_id || null,
      });
      if (error) {
        setErrorMsg(error.message || 'Could not extend route schedule.');
        return;
      }
      const res = (data || {}) as {
        outbound_created?: number;
        return_created?: number;
        total_created?: number;
        skipped_existing?: number;
      };
      const outCnt = Number(res.outbound_created || 0);
      const retCnt = Number(res.return_created || 0);
      const skipCnt = Number(res.skipped_existing || 0);
      const msg =
        retCnt > 0
          ? `Extended schedule: ${outCnt} outbound + ${retCnt} return added${skipCnt > 0 ? ` (${skipCnt} skipped)` : ''}.`
          : `Extended schedule: ${outCnt} departure${outCnt === 1 ? '' : 's'} added${skipCnt > 0 ? ` (${skipCnt} skipped)` : ''}.`;
      onExtended(msg);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not extend route schedule.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!route) return null;

  return (
    <>
      <FormModal
        isOpen={open}
        onClose={onClose}
        onSubmit={() => void handleSubmit()}
        title="Extend Schedule"
        subtitle={`${route.origin_city} → ${route.destination_city}`}
        submitLabel={submitting ? 'Extending...' : `Extend (${previewCounts.total})`}
        isDirty={false}
        isValid={weekdays.length > 0 && depTimes.length > 0 && previewCounts.total > 0}
        isSubmitting={submitting}
        hideDirtyBadge
        footerNote="Duplicates and past timestamps are skipped automatically."
        maxWidthClassName="max-w-lg"
      >
        <div className="space-y-4">
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Duration pills */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
              Extension Window
            </p>
            <div className="grid grid-cols-3 gap-2">
              {DURATION_OPTIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setExtendDays(d)}
                  className={`min-h-[44px] rounded-xl border text-xs font-extrabold transition-colors cursor-pointer ${
                    extendDays === d
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                  }`}
                >
                  +{d} days
                </button>
              ))}
            </div>
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--ps-text-muted)] pt-0.5">
              <CalendarPlus className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
              <span>
                Extending from <strong className="text-[var(--ps-text)]">{formatShortDate(startDate)}</strong> →{' '}
                <strong className="text-[var(--ps-text)]">{formatShortDate(endDate)}</strong>
              </span>
            </p>
          </div>

          {/* Operating weekdays */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
              Operating Days
            </p>
            <div className="grid grid-cols-7 gap-1.5">
              {WEEKDAY_LABELS.map((wd) => {
                const active = weekdays.includes(wd.value);
                return (
                  <button
                    key={wd.value}
                    type="button"
                    onClick={() => toggleWeekday(wd.value)}
                    aria-pressed={active}
                    className={`min-h-[44px] rounded-xl border text-xs font-extrabold transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    {wd.short}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Outbound departure times */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
              Departure Time{depTimes.length > 1 ? 's' : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              {depTimes.map((t, idx) => (
                <div
                  key={`${t}-${idx}`}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 min-h-[44px]"
                >
                  <button
                    type="button"
                    onClick={() => setEditingTimeIdx(idx)}
                    className="inline-flex items-center gap-1.5 px-1.5 text-xs font-extrabold text-[var(--ps-text)] cursor-pointer"
                  >
                    <Clock className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>{formatClockTime12h(t)}</span>
                  </button>
                  {depTimes.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setDepTimes((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Remove ${formatClockTime12h(t)}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:text-rose-500 cursor-pointer"
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
              {depTimes.length < 4 && (
                <button
                  type="button"
                  onClick={() => setAddingTime(true)}
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  + Add Time
                </button>
              )}
            </div>
          </div>

          {/* Linked return leg */}
          {hasLinkedReturn && returnRoute && (
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ArrowLeftRight className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                      Also extend linked Return leg
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                      {returnRoute.origin_city} → {returnRoute.destination_city}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={includeReturn}
                  onClick={() => setIncludeReturn((v) => !v)}
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                    includeReturn
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                      includeReturn ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {includeReturn && (
                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--ps-border)]/70">
                  <button
                    type="button"
                    onClick={() => setEditingTimeIdx(-1)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                  >
                    <Clock className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>Return: {formatClockTime12h(returnTime)}</span>
                  </button>
                  <div className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                    {[
                      { v: 0, label: 'Same day' },
                      { v: 1, label: 'Next day (+1)' },
                    ].map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        onClick={() => setReturnDayOffset(opt.v)}
                        className={`min-h-[40px] rounded-lg px-2.5 text-[11px] font-bold cursor-pointer ${
                          returnDayOffset === opt.v
                            ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'text-[var(--ps-text-muted)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Live preview banner */}
          <div className="flex items-center gap-2 rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/10 px-3 py-2.5 text-xs font-bold text-[var(--ps-text)]">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
            <span>
              {hasLinkedReturn && includeReturn
                ? `${previewCounts.outbound} outbound + ${previewCounts.ret} return = ${previewCounts.total} new departures`
                : `${previewCounts.outbound} new departure${previewCounts.outbound === 1 ? '' : 's'}`}
            </span>
          </div>
        </div>
      </FormModal>

      <CustomTimePicker
        value={editingTimeIdx === -1 ? returnTime : editingTimeIdx !== null ? depTimes[editingTimeIdx] || '06:30' : '06:30'}
        isOpen={editingTimeIdx !== null || addingTime}
        onOpenChange={(isOpen) => {
          if (!isOpen) {
            setEditingTimeIdx(null);
            setAddingTime(false);
          }
        }}
        hideTrigger
        onChange={(next) => {
          const clean = normalizeHhMm(next, '06:30');
          if (addingTime) {
            setDepTimes((prev) => (prev.includes(clean) ? prev : [...prev, clean].sort()));
            setAddingTime(false);
          } else if (editingTimeIdx === -1) {
            setReturnTime(clean);
            setEditingTimeIdx(null);
          } else if (editingTimeIdx !== null) {
            setDepTimes((prev) => {
              const copy = [...prev];
              copy[editingTimeIdx] = clean;
              return Array.from(new Set(copy)).sort();
            });
            setEditingTimeIdx(null);
          }
        }}
      />
    </>
  );
}
