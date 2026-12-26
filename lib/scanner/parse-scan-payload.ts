/**
 * DD oodle universal scan grammar (v40-S1).
 *
 * Every QR the platform prints is a short `/q/...` link so that a plain phone
 * camera opens the right page, while the in-app scanner can act on it directly.
 *
 *   /q/l/<listing>                 storefront / signboard  (?t=review&rc=<receipt> → review)
 *   /q/t/<listing>/<table>         restaurant table / token
 *   /q/rv/<listing>?rc=<receipt>   verified counter review
 *   /q/p/<listing>                 print drop (upload files to this shop)
 *   /q/b/<booking_code>?o=<otp>    venue / hotel check-in pass
 *   /q/e/<booking_code>?o=<otp>    event entry ticket
 *   /q/v/<visit_id>?c=<code>       property site-visit pass
 *   /q/o/<order_code>?o=<otp>      order pickup / print collection pass
 *   /q/staff/<token>               15-minute staff invite
 *   /q/promo/<code>                promo code
 *
 * Plus `upi://pay?...` intents and 1D retail barcodes (EAN-13/8, UPC, Code 128/39).
 * Pure module: no browser APIs, safe on the server and in tests.
 */

export type ScanFormat =
  | 'qr_code'
  | 'ean_13'
  | 'ean_8'
  | 'upc_a'
  | 'upc_e'
  | 'code_128'
  | 'code_39'
  | 'itf'
  | 'data_matrix'
  | 'unknown';

export type ScanIntent =
  | { kind: 'listing'; listingId: string; tab?: 'tour' | 'layout' | null }
  | { kind: 'stand'; slug: string }
  | { kind: 'civic'; listingId: string }
  | { kind: 'table'; listingId: string; table: string }
  | { kind: 'review'; listingId: string; receiptCode: string | null }
  | { kind: 'receipt'; listingId: string; receiptCode: string }
  | { kind: 'print_drop'; listingId: string }
  | { kind: 'booking_pass'; bookingCode: string; otp: string | null }
  | { kind: 'event_ticket'; bookingCode: string; otp: string | null }
  | { kind: 'site_visit'; visitId: string; code: string | null }
  | { kind: 'order_pass'; orderCode: string; otp: string | null }
  | { kind: 'staff_invite'; token: string }
  | { kind: 'promo'; code: string }
  | {
      kind: 'upi';
      uri: string;
      payeeVpa: string | null;
      payeeName: string | null;
      amountInr: number | null;
      note: string | null;
    }
  | { kind: 'product_barcode'; value: string; format: ScanFormat; checksumValid: boolean }
  | { kind: 'external_url'; url: string }
  | { kind: 'text'; text: string };

export type ScanIntentKind = ScanIntent['kind'];

export interface ParsedScan {
  raw: string;
  format: ScanFormat;
  intent: ScanIntent;
  /** Same-origin path a phone camera would open, when there is one. */
  appPath: string | null;
}

export const SCAN_INTENT_LABELS: Record<ScanIntentKind, string> = {
  listing: 'Storefront',
  stand: 'Transport Stand',
  civic: 'Civic Notice Board',
  table: 'Table QR',
  review: 'Review',
  receipt: 'POS receipt',
  print_drop: 'Print drop',
  booking_pass: 'Check-in pass',
  event_ticket: 'Event ticket',
  site_visit: 'Site visit pass',
  order_pass: 'Order pass',
  staff_invite: 'Staff invite',
  promo: 'Promo code',
  upi: 'UPI payment',
  product_barcode: 'Product barcode',
  external_url: 'Web link',
  text: 'Text',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const FIRST_PARTY_HOSTS = ['ddoodle.in', 'www.ddoodle.in', 'localhost', '127.0.0.1'];

function cleanSegment(value: string | undefined | null): string | null {
  if (!value) return null;
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return null;
  }
  const trimmed = decoded.trim();
  return SAFE_SEGMENT_RE.test(trimmed) ? trimmed : null;
}

function cleanParam(params: URLSearchParams, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = cleanSegment(params.get(key));
    if (value) return value;
  }
  return null;
}

export function isUuid(value: string | null | undefined): value is string {
  return !!value && UUID_RE.test(value);
}

/** GS1 mod-10 check digit for EAN-8/12/13 and UPC-A bodies. */
export function gs1CheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const digit = body.charCodeAt(body.length - 1 - i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidGs1(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  return gs1CheckDigit(code.slice(0, -1)) === Number(code[code.length - 1]);
}

function guessFormat(raw: string, hinted: ScanFormat | undefined): ScanFormat {
  if (hinted && hinted !== 'unknown') return hinted;
  if (/^\d{13}$/.test(raw)) return 'ean_13';
  if (/^\d{12}$/.test(raw)) return 'upc_a';
  if (/^\d{8}$/.test(raw)) return 'ean_8';
  return 'unknown';
}

function parseUpi(raw: string): ScanIntent | null {
  if (!/^upi:\/\/pay\?/i.test(raw)) return null;
  const query = raw.slice(raw.indexOf('?') + 1);
  const params = new URLSearchParams(query);
  const vpa = params.get('pa')?.trim() || null;
  const amountRaw = params.get('am');
  const amount = amountRaw && /^\d+(\.\d{1,2})?$/.test(amountRaw) ? Number(amountRaw) : null;
  return {
    kind: 'upi',
    uri: raw,
    payeeVpa: vpa && /^[\w.-]{2,256}@[\w.-]{2,64}$/.test(vpa) ? vpa : null,
    payeeName: params.get('pn')?.trim().slice(0, 80) || null,
    amountInr: amount,
    note: params.get('tn')?.trim().slice(0, 120) || null,
  };
}

/** Parses a `/q/...` (or legacy `/listing/<id>`) path + query into an intent. */
export function parseQPath(pathname: string, search = ''): ScanIntent | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const parts = pathname.split('/').filter(Boolean);

  if (parts[0] === 'listing' && parts[1]) {
    const listingId = cleanSegment(parts[1]);
    if (!listingId) return null;
    const table = cleanParam(params, 'table');
    if (table) return { kind: 'table', listingId, table };
    const rawT = (params.get('t') || '').toLowerCase();
    if (rawT === 'review' || params.get('rc')) {
      return { kind: 'review', listingId, receiptCode: cleanParam(params, 'rc') };
    }
    if (parts[2] === 'print') return { kind: 'print_drop', listingId };
    const tab = rawT === 'tour' || rawT === 'layout' ? rawT : null;
    return tab ? { kind: 'listing', listingId, tab } : { kind: 'listing', listingId };
  }

  if (parts[0] !== 'q' || !parts[1]) return null;
  const route = parts[1].toLowerCase();
  const a = cleanSegment(parts[2]);
  const b = cleanSegment(parts[3]);

  switch (route) {
    case 'l': {
      if (!a) return null;
      const rawT = (params.get('t') || '').toLowerCase();
      if (rawT === 'review' || params.get('rc')) {
        return { kind: 'review', listingId: a, receiptCode: cleanParam(params, 'rc') };
      }
      const table = cleanParam(params, 'table');
      if (table) return { kind: 'table', listingId: a, table };
      const tab = rawT === 'tour' || rawT === 'layout' ? rawT : null;
      return tab ? { kind: 'listing', listingId: a, tab } : { kind: 'listing', listingId: a };
    }
    case 's':
      return a ? { kind: 'stand', slug: a.toLowerCase() } : null;
    case 'c':
      return isUuid(a) ? { kind: 'civic', listingId: a.toLowerCase() } : null;
    case 't':
      return a && b ? { kind: 'table', listingId: a, table: b } : null;
    case 'rv':
      return a ? { kind: 'review', listingId: a, receiptCode: cleanParam(params, 'rc') } : null;
    case 'r': {
      const rc = cleanParam(params, 'rc');
      return a && rc ? { kind: 'receipt', listingId: a, receiptCode: rc } : null;
    }
    case 'p':
      return a ? { kind: 'print_drop', listingId: a } : null;
    case 'b':
      return a ? { kind: 'booking_pass', bookingCode: a.toUpperCase(), otp: cleanParam(params, 'o', 'otp') } : null;
    case 'e':
      return a ? { kind: 'event_ticket', bookingCode: a.toUpperCase(), otp: cleanParam(params, 'o', 'otp') } : null;
    case 'v':
      return isUuid(a) ? { kind: 'site_visit', visitId: a.toLowerCase(), code: cleanParam(params, 'c', 'code') } : null;
    case 'o':
      return a ? { kind: 'order_pass', orderCode: a.toUpperCase(), otp: cleanParam(params, 'o', 'otp') } : null;
    case 'staff':
      return a && /^[a-f0-9]{24,64}$/i.test(a) ? { kind: 'staff_invite', token: a.toLowerCase() } : null;
    case 'promo':
      return a ? { kind: 'promo', code: a.toUpperCase() } : null;
    default:
      return null;
  }
}

/** Same-origin path a phone camera should open for an intent (or null). */
export function intentToAppPath(intent: ScanIntent): string | null {
  const enc = encodeURIComponent;
  switch (intent.kind) {
    case 'listing':
      return `/q/l/${enc(intent.listingId)}${intent.tab ? `?t=${enc(intent.tab)}` : ''}`;
    case 'stand':
      return `/q/s/${enc(intent.slug)}`;
    case 'civic':
      return `/q/c/${enc(intent.listingId)}`;
    case 'table':
      return `/q/t/${enc(intent.listingId)}/${enc(intent.table)}`;
    case 'review':
      return `/q/rv/${enc(intent.listingId)}${intent.receiptCode ? `?rc=${enc(intent.receiptCode)}` : ''}`;
    case 'receipt':
      return `/q/r/${enc(intent.listingId)}?rc=${enc(intent.receiptCode)}`;
    case 'print_drop':
      return `/q/p/${enc(intent.listingId)}`;
    case 'booking_pass':
      return `/q/b/${enc(intent.bookingCode)}${intent.otp ? `?o=${enc(intent.otp)}` : ''}`;
    case 'event_ticket':
      return `/q/e/${enc(intent.bookingCode)}${intent.otp ? `?o=${enc(intent.otp)}` : ''}`;
    case 'site_visit':
      return `/q/v/${enc(intent.visitId)}${intent.code ? `?c=${enc(intent.code)}` : ''}`;
    case 'order_pass':
      return `/q/o/${enc(intent.orderCode)}${intent.otp ? `?o=${enc(intent.otp)}` : ''}`;
    case 'staff_invite':
      return `/q/staff/${enc(intent.token)}`;
    case 'promo':
      return `/q/promo/${enc(intent.code)}`;
    default:
      return null;
  }
}

/** Absolute QR link for printing. `origin` defaults to the public site URL. */
export function buildScanUrl(intent: ScanIntent, origin?: string | null): string {
  const path = intentToAppPath(intent) ?? '/';
  const base = (origin || process.env.NEXT_PUBLIC_SITE_URL || 'https://ddoodle.in').replace(/\/+$/, '');
  return `${base}${path}`;
}

function isFirstPartyHost(host: string, extraOrigins: string[]): boolean {
  const h = host.toLowerCase();
  if (FIRST_PARTY_HOSTS.includes(h.replace(/:\d+$/, ''))) return true;
  return extraOrigins.some((o) => {
    try {
      return new URL(o).host.toLowerCase() === h;
    } catch {
      return false;
    }
  });
}

/**
 * Turns any raw scanner output into a typed intent.
 * `extraOrigins` lets the caller trust its own window.location.origin.
 */
export function parseScanPayload(
  rawInput: string,
  opts: { format?: ScanFormat; extraOrigins?: string[] } = {}
): ParsedScan {
  const raw = (rawInput || '').replace(/[\r\n\t]+/g, '').trim().slice(0, 2048);
  const format = guessFormat(raw, opts.format);
  const extraOrigins = [
    ...(opts.extraOrigins ?? []),
    ...(process.env.NEXT_PUBLIC_SITE_URL ? [process.env.NEXT_PUBLIC_SITE_URL] : []),
  ];
  const done = (intent: ScanIntent): ParsedScan => ({ raw, format, intent, appPath: intentToAppPath(intent) });

  if (!raw) return done({ kind: 'text', text: '' });

  const upi = parseUpi(raw);
  if (upi) return done(upi);

  // Retail barcodes (1D) and bare numeric codes.
  if (format !== 'qr_code' && format !== 'data_matrix' && /^[0-9A-Z\-. $/+%]{4,48}$/.test(raw)) {
    const numeric = /^\d+$/.test(raw);
    return done({
      kind: 'product_barcode',
      value: raw,
      format,
      checksumValid: numeric && [8, 12, 13, 14].includes(raw.length) ? isValidGs1(raw) : true,
    });
  }

  // Relative `/q/...` links (manual entry or HID wedge).
  if (raw.startsWith('/')) {
    const [path, query = ''] = raw.split('?');
    const intent = parseQPath(path, query);
    if (intent) return done(intent);
  }

  // Absolute links; tolerate a missing scheme (`ddoodle.in/q/l/...`).
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : /^[\w.-]+\.[a-z]{2,}(:\d+)?\//i.test(raw) ? `https://${raw}` : null;
  if (candidate) {
    try {
      const url = new URL(candidate);
      if ((url.protocol === 'https:' || url.protocol === 'http:') && isFirstPartyHost(url.host, extraOrigins)) {
        const intent = parseQPath(url.pathname, url.search);
        if (intent) return done(intent);
      }
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        return done({ kind: 'external_url', url: url.toString() });
      }
    } catch {
      // fall through to text
    }
  }

  // A bare receipt / booking code typed into manual entry stays text; callers decide.
  return done({ kind: 'text', text: raw });
}
