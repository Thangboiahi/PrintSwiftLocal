export type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export interface DayHoursEntry {
  closed: boolean;
  open: string; // HH:MM (24h, e.g. '09:00')
  close: string; // HH:MM (24h, e.g. '18:00')
  is24h?: boolean;
}

export type DaywiseHoursMap = Partial<Record<DayKey, DayHoursEntry>>;
export type FullDaywiseHours = Record<DayKey, DayHoursEntry>;

export const DAY_ORDER: DayKey[] = [
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
];

export const DAY_META: Record<
  DayKey,
  { key: DayKey; shortLabel: string; fullLabel: string }
> = {
  mon: { key: 'mon', shortLabel: 'MON', fullLabel: 'Monday' },
  tue: { key: 'tue', shortLabel: 'TUE', fullLabel: 'Tuesday' },
  wed: { key: 'wed', shortLabel: 'WED', fullLabel: 'Wednesday' },
  thu: { key: 'thu', shortLabel: 'THU', fullLabel: 'Thursday' },
  fri: { key: 'fri', shortLabel: 'FRI', fullLabel: 'Friday' },
  sat: { key: 'sat', shortLabel: 'SAT', fullLabel: 'Saturday' },
  sun: { key: 'sun', shortLabel: 'SUN', fullLabel: 'Sunday' },
};

export interface DaywisePreset {
  id: 'mon_sat_9_6' | 'daily_8_9' | 'always_24x7';
  label: string;
  build: () => FullDaywiseHours;
}

export const DAYWISE_HOUR_PRESETS: DaywisePreset[] = [
  {
    id: 'mon_sat_9_6',
    label: 'Mon–Sat 9 AM – 6 PM',
    build: () => ({
      mon: { closed: false, open: '09:00', close: '18:00' },
      tue: { closed: false, open: '09:00', close: '18:00' },
      wed: { closed: false, open: '09:00', close: '18:00' },
      thu: { closed: false, open: '09:00', close: '18:00' },
      fri: { closed: false, open: '09:00', close: '18:00' },
      sat: { closed: false, open: '09:00', close: '18:00' },
      sun: { closed: true, open: '09:00', close: '18:00' },
    }),
  },
  {
    id: 'daily_8_9',
    label: 'Daily 8 AM – 9 PM',
    build: () => ({
      mon: { closed: false, open: '08:00', close: '21:00' },
      tue: { closed: false, open: '08:00', close: '21:00' },
      wed: { closed: false, open: '08:00', close: '21:00' },
      thu: { closed: false, open: '08:00', close: '21:00' },
      fri: { closed: false, open: '08:00', close: '21:00' },
      sat: { closed: false, open: '08:00', close: '21:00' },
      sun: { closed: false, open: '08:00', close: '21:00' },
    }),
  },
  {
    id: 'always_24x7',
    label: '24×7',
    build: () => ({
      mon: { closed: false, open: '00:00', close: '23:59', is24h: true },
      tue: { closed: false, open: '00:00', close: '23:59', is24h: true },
      wed: { closed: false, open: '00:00', close: '23:59', is24h: true },
      thu: { closed: false, open: '00:00', close: '23:59', is24h: true },
      fri: { closed: false, open: '00:00', close: '23:59', is24h: true },
      sat: { closed: false, open: '00:00', close: '23:59', is24h: true },
      sun: { closed: false, open: '00:00', close: '23:59', is24h: true },
    }),
  },
];

export function formatTime12h(hhmm: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!match) return hhmm || '9:00 AM';
  const rawHour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isFinite(rawHour) || !Number.isFinite(minute)) return hhmm;
  const h = Math.max(0, Math.min(23, rawHour));
  const m = Math.max(0, Math.min(59, minute));
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function buildTimeSelectOptions(): Array<{ value: string; label: string }> {
  const opts: Array<{ value: string; label: string }> = [];
  for (let h = 0; h < 24; h += 1) {
    for (const m of [0, 30]) {
      const value = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      opts.push({ value, label: formatTime12h(value) });
    }
  }
  opts.push({ value: '23:59', label: '11:59 PM (Midnight)' });
  return opts;
}

export const DAYWISE_TIME_OPTIONS = buildTimeSelectOptions();

function parseTimeToMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

function isEntry24h(entry: DayHoursEntry): boolean {
  if (entry.closed) return false;
  if (entry.is24h) return true;
  return entry.open === '00:00' && (entry.close === '23:59' || entry.close === '23:30');
}

export function hasConfiguredDaywiseHours(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return DAY_ORDER.some((day) => {
    const val = obj[day];
    return Boolean(val && typeof val === 'object');
  });
}

function parseLegacyTimeToken(token: string): string | null {
  const m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(token.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] || '0');
  const ap = m[3].toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return `${String(Math.max(0, Math.min(23, h))).padStart(2, '0')}:${String(Math.max(0, Math.min(59, min))).padStart(2, '0')}`;
}

export function inferDaywiseHoursFromLegacyText(
  text?: string | null
): FullDaywiseHours {
  const clean = (text || '').trim();
  if (!clean) {
    return DAYWISE_HOUR_PRESETS[0].build();
  }
  if (/24\s*[×x\/]\s*7|24\s*hours|always\s*open/i.test(clean)) {
    return DAYWISE_HOUR_PRESETS[2].build();
  }

  const rangeMatch =
    /(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*[–\-to]+\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i.exec(
      clean
    );
  const open = rangeMatch ? parseLegacyTimeToken(rangeMatch[1]) || '09:00' : '09:00';
  const close = rangeMatch ? parseLegacyTimeToken(rangeMatch[2]) || '18:00' : '18:00';
  const sunClosed = /mon\s*[–\-]\s*sat/i.test(clean) && !/sun/i.test(clean);
  const satSunClosed = /mon\s*[–\-]\s*fri/i.test(clean);

  const out = {} as FullDaywiseHours;
  for (const day of DAY_ORDER) {
    const closed =
      (sunClosed && day === 'sun') ||
      (satSunClosed && (day === 'sat' || day === 'sun'));
    out[day] = { closed, open, close };
  }
  return out;
}

export function normalizeDaywiseHours(
  raw: unknown,
  fallbackText?: string | null
): FullDaywiseHours {
  if (!hasConfiguredDaywiseHours(raw)) {
    return inferDaywiseHoursFromLegacyText(fallbackText);
  }
  const obj = raw as Record<string, unknown>;
  const base = inferDaywiseHoursFromLegacyText(fallbackText);
  const out = {} as FullDaywiseHours;
  for (const day of DAY_ORDER) {
    const entry = obj[day];
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const rec = entry as Record<string, unknown>;
      const closed = Boolean(rec.closed);
      const open =
        typeof rec.open === 'string' && /^\d{1,2}:\d{2}$/.test(rec.open.trim())
          ? rec.open.trim().padStart(5, '0')
          : base[day].open;
      const close =
        typeof rec.close === 'string' && /^\d{1,2}:\d{2}$/.test(rec.close.trim())
          ? rec.close.trim().padStart(5, '0')
          : base[day].close;
      const is24h = Boolean(rec.is24h) || (!closed && open === '00:00' && close === '23:59');
      out[day] = { closed, open, close, ...(is24h ? { is24h: true } : {}) };
    } else {
      out[day] = base[day];
    }
  }
  return out;
}

export function formatDayEntryLabel(entry: DayHoursEntry): string {
  if (entry.closed) return 'Closed';
  if (isEntry24h(entry)) return 'Open 24 hours';
  return `${formatTime12h(entry.open)} – ${formatTime12h(entry.close)}`;
}

export function summarizeDaywiseHours(hours: DaywiseHoursMap): string {
  const norm = normalizeDaywiseHours(hours);
  const all24 = DAY_ORDER.every((d) => isEntry24h(norm[d]));
  if (all24) return 'Open 24×7';

  const openDays = DAY_ORDER.filter((d) => !norm[d].closed);
  if (openDays.length === 0) return 'Temporarily Closed';

  const sameAsMon = (days: DayKey[]) =>
    days.every(
      (d) =>
        norm[d].closed === norm.mon.closed &&
        norm[d].open === norm.mon.open &&
        norm[d].close === norm.mon.close
    );

  if (sameAsMon(DAY_ORDER)) {
    return `Daily: ${formatDayEntryLabel(norm.mon)}`;
  }

  if (
    !norm.mon.closed &&
    sameAsMon(['mon', 'tue', 'wed', 'thu', 'fri', 'sat']) &&
    norm.sun.closed
  ) {
    return `Mon–Sat: ${formatDayEntryLabel(norm.mon)} (Sun Closed)`;
  }

  if (
    !norm.mon.closed &&
    sameAsMon(['mon', 'tue', 'wed', 'thu', 'fri']) &&
    norm.sat.closed &&
    norm.sun.closed
  ) {
    return `Mon–Fri: ${formatDayEntryLabel(norm.mon)}`;
  }

  const first = norm[openDays[0]];
  return `${DAY_META[openDays[0]].shortLabel}–${DAY_META[openDays[openDays.length - 1]].shortLabel}: ${formatDayEntryLabel(first)}`;
}

function getISTClock(nowDate?: Date): { todayKey: DayKey; minutes: number } {
  const date = nowDate || new Date();
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const wdRaw = (
      parts.find((p) => p.type === 'weekday')?.value || 'Mon'
    )
      .slice(0, 3)
      .toLowerCase();
    const hourVal = Number(parts.find((p) => p.type === 'hour')?.value ?? '9');
    const minVal = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const todayKey: DayKey = (
      DAY_ORDER.includes(wdRaw as DayKey) ? wdRaw : 'mon'
    ) as DayKey;
    const safeHour = hourVal === 24 ? 0 : Math.max(0, Math.min(23, hourVal));
    const safeMin = Math.max(0, Math.min(59, minVal));
    return { todayKey, minutes: safeHour * 60 + safeMin };
  } catch {
    // Fallback to UTC+5:30 calculation
    const istMs = date.getTime() + 330 * 60 * 1000;
    const istDate = new Date(istMs);
    const jsDay = istDate.getUTCDay(); // 0=Sun..6=Sat
    const map: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    return {
      todayKey: map[jsDay] || 'mon',
      minutes: istDate.getUTCHours() * 60 + istDate.getUTCMinutes(),
    };
  }
}

export interface OpeningStatusResult {
  isOpen: boolean;
  statusLabel: 'Open now' | 'Closed now' | 'Hours not set';
  detailLabel: string;
  todayKey: DayKey;
  hasSchedule: boolean;
}

export function evaluateOpeningStatusIST(
  daywiseHours: unknown,
  fallbackText?: string | null,
  nowDate?: Date
): OpeningStatusResult {
  const { todayKey, minutes } = getISTClock(nowDate);
  const configured = hasConfiguredDaywiseHours(daywiseHours);
  const hasFallback = Boolean(fallbackText && fallbackText.trim().length > 0);
  if (!configured && !hasFallback) {
    return {
      isOpen: false,
      statusLabel: 'Hours not set',
      detailLabel: 'Tap to suggest timings',
      todayKey,
      hasSchedule: false,
    };
  }

  const schedule = normalizeDaywiseHours(daywiseHours, fallbackText);
  const todayIdx = DAY_ORDER.indexOf(todayKey);
  const todayEntry = schedule[todayKey];

  // Check if currently inside today's open window
  if (todayEntry && !todayEntry.closed) {
    if (isEntry24h(todayEntry)) {
      return {
        isOpen: true,
        statusLabel: 'Open now',
        detailLabel: 'Open 24 hours',
        todayKey,
        hasSchedule: true,
      };
    }
    const openMin = parseTimeToMinutes(todayEntry.open);
    const closeMin = parseTimeToMinutes(todayEntry.close);
    if (openMin !== null && closeMin !== null) {
      if (closeMin > openMin) {
        if (minutes >= openMin && minutes < closeMin) {
          return {
            isOpen: true,
            statusLabel: 'Open now',
            detailLabel: `Closes ${formatTime12h(todayEntry.close)}`,
            todayKey,
            hasSchedule: true,
          };
        }
        if (minutes < openMin) {
          return {
            isOpen: false,
            statusLabel: 'Closed now',
            detailLabel: `Opens at ${formatTime12h(todayEntry.open)} today`,
            todayKey,
            hasSchedule: true,
          };
        }
      } else if (closeMin < openMin) {
        // Overnight schedule (e.g. 6 PM – 2 AM)
        if (minutes >= openMin || minutes < closeMin) {
          return {
            isOpen: true,
            statusLabel: 'Open now',
            detailLabel: `Closes ${formatTime12h(todayEntry.close)}`,
            todayKey,
            hasSchedule: true,
          };
        }
      }
    }
  }

  // Otherwise find the next open day in the next 7 days
  for (let offset = 1; offset <= 7; offset += 1) {
    const nextKey = DAY_ORDER[(todayIdx + offset) % 7];
    const nextEntry = schedule[nextKey];
    if (nextEntry && !nextEntry.closed) {
      const whenLabel =
        offset === 1 ? 'tomorrow' : DAY_META[nextKey].fullLabel;
      const openTimeText = isEntry24h(nextEntry)
        ? '12:00 AM'
        : formatTime12h(nextEntry.open);
      return {
        isOpen: false,
        statusLabel: 'Closed now',
        detailLabel: `Opens at ${openTimeText} ${whenLabel}`,
        todayKey,
        hasSchedule: true,
      };
    }
  }

  return {
    isOpen: false,
    statusLabel: 'Closed now',
    detailLabel: 'Closed all week',
    todayKey,
    hasSchedule: true,
  };
}

export function isListingOpenNowIST(
  daywiseHours: unknown,
  fallbackText?: string | null,
  isAcceptingOrders?: boolean,
  isKitchenPaused?: boolean
): boolean {
  if (isKitchenPaused === true) return false;
  if (hasConfiguredDaywiseHours(daywiseHours)) {
    return evaluateOpeningStatusIST(daywiseHours, fallbackText).isOpen;
  }
  if (fallbackText && fallbackText.trim()) {
    return evaluateOpeningStatusIST(null, fallbackText).isOpen;
  }
  return Boolean(isAcceptingOrders && !isKitchenPaused);
}
