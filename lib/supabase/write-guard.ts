/**
 * v28a — Zero-row write guard.
 *
 * PostgREST returns `{ error: null, data: [] }` when an UPDATE / UPSERT / DELETE
 * matches no row the caller is allowed to touch (RLS `USING` filtered it out, or
 * the id no longer exists). Before v28a every console treated that as success,
 * which is why "Saved" appeared while nothing changed.
 *
 * Wrap the query (with `.select()` chained so rows come back):
 *
 *   const { error } = await guardWrite(
 *     supabase.from('service_hubs').update(payload).eq('id', id).select('id'),
 *     'Service hub'
 *   );
 *   if (error) throw error;
 *
 * `error` is the original PostgREST error, or a synthesized
 * `WriteBlockedError` ("Update blocked or record not found") when 0 rows came back.
 */

export const WRITE_BLOCKED_MESSAGE = 'Update blocked or record not found';

export class WriteBlockedError extends Error {
  readonly code = 'WRITE_BLOCKED';
  constructor(label?: string) {
    super(
      label
        ? `${label}: ${WRITE_BLOCKED_MESSAGE.toLowerCase()} (you may not have permission).`
        : `${WRITE_BLOCKED_MESSAGE} (you may not have permission).`
    );
    this.name = 'WriteBlockedError';
  }
}

function hasRows(data: unknown): boolean {
  if (data == null) return false;
  if (Array.isArray(data)) return data.length > 0;
  return true;
}

/**
 * Resolves to the original result, with `error` replaced by a `WriteBlockedError`
 * when the write succeeded at the HTTP level but touched 0 rows.
 * The result type is preserved so existing `if (error) throw error;` code is unchanged.
 */
export async function guardWrite<R extends { data: unknown; error: unknown }>(
  query: PromiseLike<R>,
  label?: string
): Promise<R> {
  const result = await query;
  if (result.error) return result;
  if (!hasRows(result.data)) {
    return { ...result, error: new WriteBlockedError(label) } as unknown as R;
  }
  return result;
}

/** Throwing variant: resolves to the returned rows, throws on error / zero rows. */
export async function mustWrite<R extends { data: unknown; error: unknown }>(
  query: PromiseLike<R>,
  label?: string
): Promise<NonNullable<R['data']>> {
  const result = await guardWrite(query, label);
  if (result.error) {
    const err = result.error as { message?: string };
    throw result.error instanceof Error ? result.error : new Error(err.message || WRITE_BLOCKED_MESSAGE);
  }
  return result.data as NonNullable<R['data']>;
}
