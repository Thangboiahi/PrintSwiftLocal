import fs from 'node:fs';
import { LEDGER_PATH, STATE_PATH } from './env';

export type FlowStatus = 'PASS' | 'FAIL' | 'WARN' | 'BLOCKED' | 'SKIP';
export type Severity = 'P0' | 'P1' | 'P2';

export interface LedgerEntry {
  kind: 'flow' | 'finding' | 'guard' | 'dbcheck' | 'auth-helper' | 'teardown' | 'note';
  chapter: string;
  title: string;
  status?: FlowStatus;
  severity?: Severity;
  detail?: string;
  file?: string;
  viewport?: string;
  shot?: string;
  at: string;
}

export function ledger(entry: Omit<LedgerEntry, 'at'>) {
  const line: LedgerEntry = { ...entry, at: new Date().toISOString() };
  fs.appendFileSync(LEDGER_PATH, JSON.stringify(line) + '\n');
  const tag = entry.status || entry.severity || entry.kind;
  console.log(`[${entry.chapter}] ${tag} ${entry.title}${entry.detail ? ` — ${entry.detail.slice(0, 200)}` : ''}`);
}

export const flow = (chapter: string, title: string, status: FlowStatus, detail?: string, extra: Partial<LedgerEntry> = {}) =>
  ledger({ kind: 'flow', chapter, title, status, detail, ...extra });

export const finding = (chapter: string, severity: Severity, title: string, detail: string, extra: Partial<LedgerEntry> = {}) =>
  ledger({ kind: 'finding', chapter, severity, title, detail, ...extra });

/**
 * Runs one named flow: records PASS, or FAIL with the error message (never
 * rethrows, so one broken flow does not hide the rest of the chapter).
 * Return a string from fn to attach detail to the PASS entry.
 */
export async function step(
  chapter: string,
  title: string,
  fn: () => Promise<string | void>,
  opts: { severityOnFail?: Severity; onFail?: (e: unknown) => Promise<string | undefined> } = {}
): Promise<boolean> {
  // Targeted rerun: STEP_ONLY="regex" runs only matching step titles (others are skipped silently).
  if (process.env.STEP_ONLY && !new RegExp(process.env.STEP_ONLY, 'i').test(title)) return false;
  try {
    const d = await fn();
    flow(chapter, title, 'PASS', d || undefined);
    return true;
  } catch (e) {
    const msg = String((e as Error)?.message || e).split('\n').slice(0, 3).join(' ').slice(0, 500);
    const shot = opts.onFail ? await opts.onFail(e).catch(() => undefined) : undefined;
    if (/^BLOCKED:/.test(msg)) {
      flow(chapter, title, 'BLOCKED', msg.replace(/^BLOCKED:\s*/, ''), { shot });
    } else {
      flow(chapter, title, 'FAIL', msg, { shot, severity: opts.severityOnFail });
    }
    return false;
  }
}

export const blocked = (why: string) => new Error(`BLOCKED: ${why}`);

// ─── Cross-chapter state (ids created through the UI) ────────────────────────
type State = Record<string, unknown> & {
  runStartedAt?: string;
  users?: Record<string, string>;
};
export function readState(): State {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  } catch {
    return {};
  }
}
export function writeState(patch: Partial<State>) {
  const next = { ...readState(), ...patch };
  fs.writeFileSync(STATE_PATH, JSON.stringify(next, null, 2));
  return next;
}
export function pushState(key: string, value: unknown) {
  const s = readState();
  const arr = Array.isArray(s[key]) ? (s[key] as unknown[]) : [];
  if (!arr.includes(value)) arr.push(value);
  writeState({ [key]: arr });
}
export const userId = (key: string): string => {
  const id = readState().users?.[key];
  if (!id) throw blocked(`persona ${key} not provisioned (run 00-setup first)`);
  return id;
};
