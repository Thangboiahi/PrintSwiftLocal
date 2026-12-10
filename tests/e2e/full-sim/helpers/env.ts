import fs from 'node:fs';
import path from 'node:path';

export const ROOT_DIR = path.resolve(__dirname, '../../../..');
export const OUT_DIR = path.join(ROOT_DIR, 'test-results', 'v40-full-sim');
export const SHOT_DIR = path.join(OUT_DIR, 'shots');
export const LEDGER_PATH = path.join(OUT_DIR, 'ledger.jsonl');
export const STATE_PATH = path.join(OUT_DIR, 'state.json');

function loadEnvFile(p: string) {
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    )
      v = v.slice(1, -1);
    if (!process.env[k]) process.env[k] = v;
  }
}
loadEnvFile(path.join(ROOT_DIR, '.env.local'));
loadEnvFile(path.join(ROOT_DIR, '.env'));

export const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
export const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
export const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
export const SIM_PASSWORD = process.env.SIM_PASSWORD || '';
export const SUPERADMIN_EMAIL =
  process.env.SUPERADMIN_EMAIL || (process.env.SUPER_ADMIN_EMAILS || '').split(',')[0].trim();
export const E2E_DOMAIN = 'sim.ddoodle.in';
export const E2E_SUFFIX = `.e2e@${E2E_DOMAIN}`;
export const RUN_TAG = 'v40e2e';
export const HUB_SLUG = 'churachandpur';

export const VIEWPORTS = {
  mobile: { width: 390, height: 844 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1440, height: 900 },
} as const;
export type ViewportName = keyof typeof VIEWPORTS;

fs.mkdirSync(SHOT_DIR, { recursive: true });

// SUPERADMIN_EMAIL is optional: when unset, loginSuperadmin() resolves the single
// DB super_admin (profiles.role = 'super_admin'), mirroring isVerifiedSuperAdmin().
if (!SUPABASE_URL || !SERVICE_KEY || !ANON_KEY || !SIM_PASSWORD) {
  throw new Error(
    'NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY and SIM_PASSWORD are required (.env.local).'
  );
}
