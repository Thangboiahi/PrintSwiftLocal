import { supabase } from '@/lib/supabase/client';

/**
 * v40q1 (C4-10): call a signed-in-only RPC from the browser without racing session restore.
 *
 * `get_user_operational_hats`, `get_my_actionable_badges` and `get_assistant_channel_badges`
 * are EXECUTE-granted to `authenticated` only. Components that already know the user id
 * (from the server profile / auth context) used to fire them before the browser client had
 * restored its session, so PostgREST ran them as `anon` -> "permission denied for function".
 * With no session we skip the network call and resolve to a soft error instead.
 */
export const NOT_SIGNED_IN_RPC_ERROR = {
  message: 'Not signed in yet.',
  code: 'NO_SESSION',
  details: '',
  hint: '',
} as const;

export async function authedRpc<T = unknown>(
  fn: string,
  args?: Record<string, unknown>
): Promise<{ data: T | null; error: { message: string; code?: string } | null }> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) {
    return { data: null, error: { ...NOT_SIGNED_IN_RPC_ERROR } };
  }
  const { data, error } = await supabase.rpc(fn, args ?? {});
  return { data: (data as T | null) ?? null, error: error ?? null };
}
