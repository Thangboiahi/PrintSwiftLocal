/**
 * DD oodle Phase C-1 — Business Master Open / Temporarily Closed Availability Helper
 *
 * Evaluates whether a listing is currently temporarily closed (honoring auto-reopen
 * timestamps in IST `Asia/Kolkata`) and produces calm visitor-facing copy.
 */

export type BusinessAvailabilityMode =
  | 'open'
  | 'pause_1h'
  | 'closed_today'
  | 'closed_indefinite';

export interface ListingTemporaryClosedInput {
  is_temporarily_closed?: boolean | null;
  temporary_closed_until?: string | null;
  temporary_closed_reason?: string | null;
}

export interface ListingTemporaryClosedState {
  isTemporarilyClosed: boolean;
  reopensAtIso: string | null;
  reopensLabel: string | null;
  reason: string | null;
  badgeLabel: string;
  bannerText: string;
}

function formatReopenTimeIST(iso: string): string | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  try {
    const target = new Date(ms);
    const now = new Date();
    const fmtDate = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const sameDay = fmtDate.format(target) === fmtDate.format(now);
    const timeStr = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(target);

    if (sameDay) {
      return `today at ${timeStr}`;
    }

    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    if (fmtDate.format(target) === fmtDate.format(tomorrow)) {
      const hourMin = new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(target);
      if (hourMin === '00:00') {
        return 'tomorrow';
      }
      return `tomorrow at ${timeStr}`;
    }

    const dayLabel = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
    }).format(target);
    return `${dayLabel} at ${timeStr}`;
  } catch {
    return null;
  }
}

/**
 * Computes live temporary-closed state for a listing.
 * If `temporary_closed_until` is set and in the past, the pause has automatically expired
 * and the business is treated as open again.
 */
export function getListingTemporaryClosedState(
  listing: ListingTemporaryClosedInput | null | undefined,
  nowMs: number = Date.now()
): ListingTemporaryClosedState {
  if (!listing?.is_temporarily_closed) {
    return {
      isTemporarilyClosed: false,
      reopensAtIso: null,
      reopensLabel: null,
      reason: null,
      badgeLabel: 'Open',
      bannerText: '',
    };
  }

  const untilIso =
    typeof listing.temporary_closed_until === 'string' &&
    listing.temporary_closed_until.trim()
      ? listing.temporary_closed_until.trim()
      : null;

  if (untilIso) {
    const untilMs = Date.parse(untilIso);
    if (!Number.isNaN(untilMs) && untilMs <= nowMs) {
      return {
        isTemporarilyClosed: false,
        reopensAtIso: null,
        reopensLabel: null,
        reason: null,
        badgeLabel: 'Open',
        bannerText: '',
      };
    }
  }

  const reopensLabel = untilIso ? formatReopenTimeIST(untilIso) : null;
  const reason =
    typeof listing.temporary_closed_reason === 'string' &&
    listing.temporary_closed_reason.trim()
      ? listing.temporary_closed_reason.trim()
      : null;

  const badgeLabel = reopensLabel
    ? `Temporarily Closed · Reopens ${reopensLabel}`
    : 'Temporarily Closed';

  const bannerParts = [
    reopensLabel
      ? `This business is temporarily closed for new orders and bookings and is expected to reopen ${reopensLabel}.`
      : 'This business is temporarily closed for new orders and bookings until the owner reopens.',
  ];
  if (reason) {
    bannerParts.push(`Note from business: "${reason}"`);
  }

  return {
    isTemporarilyClosed: true,
    reopensAtIso: untilIso,
    reopensLabel,
    reason,
    badgeLabel,
    bannerText: bannerParts.join(' '),
  };
}
