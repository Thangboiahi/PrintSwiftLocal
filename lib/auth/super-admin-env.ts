import 'next/headers';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Compile-time & runtime server-only boundary:
 * `import 'next/headers'` triggers Next.js's built-in server-only client-boundary
 * error if any `'use client'` module ever imports this file (without requiring
 * an extra `server-only` npm package), backed by the runtime guard below.
 */
if (typeof window !== 'undefined') {
  throw new Error(
    'lib/auth/super-admin-env.ts is server-only and cannot be imported in client code.'
  );
}

/**
 * Parses `process.env.SUPER_ADMIN_EMAILS` (comma or semicolon separated).
 * Strictly server-only: NEVER reads any `NEXT_PUBLIC_*` variable and NEVER
 * reads or stores any password environment variable.
 */
function parseEnvSuperAdminEmails(): Set<string> {
  const raw = process.env.SUPER_ADMIN_EMAILS;
  const emails = new Set<string>();
  if (!raw || typeof raw !== 'string') {
    return emails;
  }

  for (const part of raw.split(/[,;]+/)) {
    const normalized = part.trim().toLowerCase();
    if (normalized && normalized.includes('@')) {
      emails.add(normalized);
    }
  }
  return emails;
}

/**
 * Returns true if `email` matches an entry in server-only `process.env.SUPER_ADMIN_EMAILS`.
 */
export function isEnvSuperAdminEmail(
  email: string | null | undefined
): boolean {
  if (!email || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return parseEnvSuperAdminEmails().has(normalized);
}

function createServiceRoleClient(): SupabaseClient | null {
  const supabaseUrl =
    process.env.SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    '';
  const serviceRoleKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    '';

  if (!supabaseUrl || !serviceRoleKey) {
    return null;
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export interface SyncEnvSuperAdminUserInput {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
}

/**
 * Promotes a verified user's `public.profiles.role` to `'super_admin'` when:
 * 1. `Boolean(user.email_confirmed_at)` is strictly true (confirmed email only), AND
 * 2. `isEnvSuperAdminEmail(user.email)` matches server-only `SUPER_ADMIN_EMAILS`.
 *
 * Returns `true` if the profile was newly promoted to `'super_admin'`, `false` otherwise.
 */
export async function syncEnvSuperAdminRole(
  user: SyncEnvSuperAdminUserInput | null | undefined
): Promise<boolean> {
  if (!user?.id) return false;
  if (!Boolean(user.email_confirmed_at)) return false;
  if (!isEnvSuperAdminEmail(user.email)) return false;

  const adminClient = createServiceRoleClient();
  if (!adminClient) return false;

  try {
    const { data: profileRow, error: fetchError } = await adminClient
      .from('profiles')
      .select('id, role')
      .eq('id', user.id)
      .maybeSingle();

    if (fetchError) {
      return false;
    }

    const currentRole = String(
      (profileRow as { role?: string | null } | null)?.role || ''
    )
      .trim()
      .toLowerCase();

    if (currentRole === 'super_admin') {
      return false;
    }

    const nowIso = new Date().toISOString();

    if (!profileRow) {
      const { error: insertError } = await adminClient.from('profiles').insert({
        id: user.id,
        email: user.email?.trim().toLowerCase() ?? null,
        role: 'super_admin',
        updated_at: nowIso,
      });
      return !insertError;
    }

    const { error: updateError } = await adminClient
      .from('profiles')
      .update({
        role: 'super_admin',
        updated_at: nowIso,
      })
      .eq('id', user.id);

    return !updateError;
  } catch {
    return false;
  }
}
