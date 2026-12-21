/**
 * v40-SIM2: weekly off-days and blackout dates for a bookable space. Dates are IST
 * calendar days. The same rule is enforced in the database by
 * `trg_fn_v40sim2_resource_closed_days`.
 */
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const WEEKDAY_FULL = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export interface ClosedDayRules {
  weekly_off_days?: number[] | null;
  closed_weekdays?: number[] | null;
  blackout_dates?: string[] | null;
}

function getOffWeekdays(rules: ClosedDayRules): number[] {
  const combined = new Set<number>();
  for (const d of rules.weekly_off_days || []) combined.add(Number(d));
  for (const d of rules.closed_weekdays || []) combined.add(Number(d));
  return Array.from(combined).filter((d) => Number.isFinite(d) && d >= 0 && d <= 6);
}

export function isClosedYmd(rules: ClosedDayRules, ymd: string): boolean {
  if (rules.blackout_dates?.includes(ymd)) return true;
  const offDays = getOffWeekdays(rules);
  if (offDays.length === 0) return false;
  return offDays.includes(new Date(`${ymd}T00:00:00Z`).getUTCDay());
}

/** Human-readable reason why a date is closed (or null if open). */
export function getClosedDayReason(rules: ClosedDayRules, ymd: string): string | null {
  if (rules.blackout_dates?.includes(ymd)) {
    return 'Closed on selected holiday';
  }
  const offDays = getOffWeekdays(rules);
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  if (offDays.includes(dow)) {
    return `Closed ${WEEKDAY_FULL[dow]}`;
  }
  return null;
}

/** Any closed day inside [startMs, endMs). A nightly stay does not occupy its check-out day. */
export function overlapsClosedDay(rules: ClosedDayRules, startMs: number, endMs: number, nightly = false): boolean {
  const offDays = getOffWeekdays(rules);
  if (!offDays.length && !rules.blackout_dates?.length) return false;
  const dayOf = (ms: number) => Math.floor((ms + IST_OFFSET_MS) / DAY_MS);
  const first = dayOf(startMs);
  const last = nightly ? Math.max(first, dayOf(endMs) - 1) : dayOf(endMs - 1);
  for (let day = first; day <= Math.min(last, first + 92); day++) {
    if (isClosedYmd(rules, new Date(day * DAY_MS).toISOString().slice(0, 10))) return true;
  }
  return false;
}
