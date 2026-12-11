/**
 * v40-SIM2: weekly off-days and blackout dates for a bookable space. Dates are IST
 * calendar days. The same rule is enforced in the database by
 * `trg_fn_v40sim2_resource_closed_days`.
 */
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export interface ClosedDayRules {
  weekly_off_days?: number[] | null;
  blackout_dates?: string[] | null;
}

export function isClosedYmd(rules: ClosedDayRules, ymd: string): boolean {
  if (rules.blackout_dates?.includes(ymd)) return true;
  return Boolean(rules.weekly_off_days?.includes(new Date(`${ymd}T00:00:00Z`).getUTCDay()));
}

/** Any closed day inside [startMs, endMs). A nightly stay does not occupy its check-out day. */
export function overlapsClosedDay(rules: ClosedDayRules, startMs: number, endMs: number, nightly = false): boolean {
  if (!rules.weekly_off_days?.length && !rules.blackout_dates?.length) return false;
  const dayOf = (ms: number) => Math.floor((ms + IST_OFFSET_MS) / DAY_MS);
  const first = dayOf(startMs);
  const last = nightly ? Math.max(first, dayOf(endMs) - 1) : dayOf(endMs - 1);
  for (let day = first; day <= Math.min(last, first + 92); day++) {
    if (isClosedYmd(rules, new Date(day * DAY_MS).toISOString().slice(0, 10))) return true;
  }
  return false;
}
