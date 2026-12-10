/**
 * v40q1 (C4-01 UX): turn raw Supabase/PostgREST listing save errors into plain English
 * so owners always see *why* a create/update failed instead of a silent, still-open modal.
 */

/** Columns only admins / internal lifecycle RPCs may write (guard_listing_plan_and_admin_fields). */
export const ADMIN_ONLY_LISTING_FIELDS = [
  'featured_order',
  'is_featured',
  'paid_until',
  'is_verified',
  'official_asset_type',
  'attached_hub_ids',
  'is_primary_free_listing',
] as const;

/** Removes admin-only columns from a listing write payload (mutates and returns it). */
export function stripAdminOnlyListingFields<T extends Record<string, unknown>>(
  payload: T
): T {
  for (const key of ADMIN_ONLY_LISTING_FIELDS) {
    delete payload[key];
  }
  return payload;
}

function rawMessage(err: unknown): string {
  if (err instanceof Error) return err.message || '';
  if (err && typeof err === 'object' && 'message' in err) {
    const m = (err as { message?: unknown }).message;
    return typeof m === 'string' ? m : '';
  }
  return typeof err === 'string' ? err : '';
}

export function friendlyListingSaveError(
  err: unknown,
  fallback = 'We could not save your listing. Please check your connection and try again.'
): string {
  const msg = rawMessage(err).trim();
  if (!msg) return fallback;

  if (/only authorized administrators or internal lifecycle/i.test(msg)) {
    return 'This listing could not be saved because it tried to set an admin-only field (featured placement, paid dates or verification). Please try again; if it keeps happening, contact your hub support desk.';
  }
  if (/storefront limit reached|limit reached \(/i.test(msg)) {
    return `${msg.replace(/\.$/, '')}. Open Plans & Billing to upgrade, or complete/archive an existing listing.`;
  }
  if (/real estate listings require/i.test(msg)) {
    return `${msg.replace(/\.$/, '')}. Buy a Property Pass or Property Pack from Plans & Billing to post this property.`;
  }
  if (/row-level security|permission denied|42501/i.test(msg)) {
    return 'You do not have permission to save this listing. Please sign in again or ask the listing owner for access.';
  }
  if (/duplicate key|already exists/i.test(msg)) {
    return 'A listing with these details already exists. Please change the title or edit the existing listing.';
  }
  if (/failed to fetch|network|timeout/i.test(msg)) {
    return 'Network problem while saving. Your form is still here — please check your connection and press Submit again.';
  }
  if (/paused due to plan limits|admin custody/i.test(msg)) {
    return msg;
  }
  // Technical PostgREST/Postgres codes are not useful to owners.
  if (/PGRST\d+|SQLSTATE|violates .* constraint|column .* does not exist/i.test(msg)) {
    return fallback;
  }
  return msg;
}
