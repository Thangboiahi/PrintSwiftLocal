import { isUuid } from '@/lib/payments/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

/**
 * `staff_delegations.vertical_scopes` is a list for invites by name and a
 * `{ scope: true }` map for QR joins. Returns null when neither yields a scope list.
 */
export function parseStaffScopes(raw: unknown): string[] | null {
  if (Array.isArray(raw)) return raw.map((s) => String(s));
  if (raw && typeof raw === 'object') {
    const keys = Object.entries(raw as Record<string, unknown>)
      .filter(([, enabled]) => Boolean(enabled))
      .map(([k]) => k);
    if (keys.length > 0) return keys;
  }
  return null;
}

export interface StaffPermissionsJson {
  can_edit_details?: boolean;
  can_manage_media?: boolean;
  can_manage_catalogue?: boolean;
  can_reply_enquiries?: boolean;
  can_reply_reviews?: boolean;
  can_view_analytics?: boolean;
  [key: string]: boolean | undefined;
}

export interface SupabaseProfileSummary {
  id: string;
  username?: string | null;
  full_name?: string | null;
  name?: string | null;
  avatar_url?: string | null;
  email?: string | null;
}

export interface StaffDelegationRecord {
  id: string;
  listing_id: string | null;
  vehicle_listing_id?: string | null;
  staff_id: string;
  staff_username: string;
  staff_name: string;
  staff_email: string;
  staff_avatar_url?: string | null;
  permissions: StaffPermissionsJson;
  vertical_scopes: string[];
  /** v27a: 'pending' until the invited user accepts; 'declined' when they refuse. */
  status?: 'pending' | 'active' | 'declined' | 'suspended' | 'revoked' | string;
  granted_at: string;
  isStagedDraft?: boolean;
}

export function normalizePermissionsJson(raw: unknown): StaffPermissionsJson {
  if (!raw) {
    return {
      can_edit_details: false,
      can_manage_media: false,
    };
  }

  if (Array.isArray(raw)) {
    const result: StaffPermissionsJson = {};
    for (const item of raw) {
      if (typeof item === 'string') {
        const key = item.startsWith('can_') ? item : `can_${item}`;
        result[key] = true;
      }
    }
    return result;
  }

  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const result: StaffPermissionsJson = {};
    for (const [k, v] of Object.entries(obj)) {
      result[k] = Boolean(v);
    }
    return result;
  }

  return {
    can_edit_details: false,
    can_manage_media: false,
  };
}

/**
 * Fetches all staff delegations for a given `listingId`, resolving staff `@username`,
 * display name, avatar, and `vertical_scopes` without exposing private email addresses in UI.
 */
export async function fetchDelegations(
  listingId: string,
  targetType: 'listing' | 'vehicle' = 'listing'
): Promise<StaffDelegationRecord[]> {
  if (!listingId || !isUuid(listingId) || !isSupabaseConfigured()) {
    return [];
  }

  const trimmedListingId = listingId.trim();
  const filterCol = targetType === 'vehicle' ? 'vehicle_listing_id' : 'listing_id';

  // Attempt relational join with profiles first (include pending/declined invites plus
  // active & suspended rows so Owners can cancel, re-invite, reactivate or revoke)
  const { data: joinedData, error: joinError } = await supabase
    .from('staff_delegations')
    .select('*, profiles:staff_id(id, username, full_name, avatar_url)')
    .eq(filterCol, trimmedListingId)
    .in('status', [
      'pending',
      'pending_acceptance',
      'active',
      'declined',
      'left',
      'left_by_staff',
      'left_business',
      'suspended',
      'inactive',
    ])
    .order('granted_at', { ascending: false });

  type RawDelegationRow = {
    id: string;
    listing_id: string;
    staff_id: string;
    staff_name?: string | null;
    staff_email?: string | null;
    status?: string | null;
    permissions?: unknown;
    vertical_scopes?: unknown;
    granted_at?: string | null;
    profiles?: SupabaseProfileSummary | SupabaseProfileSummary[] | null;
  };

  let rows: RawDelegationRow[] = [];

  if (!joinError && Array.isArray(joinedData)) {
    rows = joinedData as unknown as RawDelegationRow[];
  } else {
    const { data: baseRows, error: baseError } = await supabase
      .from('staff_delegations')
      .select('*')
      .eq(filterCol, trimmedListingId)
      .order('granted_at', { ascending: false });

    if (baseError) {
      throw new Error(baseError.message);
    }

    rows = (Array.isArray(baseRows)
      ? (baseRows as unknown as RawDelegationRow[])
      : []
    ).filter((r) => !r.status || r.status !== 'revoked');
  }

  // Secondary lookup for profiles
  const allStaffIds = Array.from(
    new Set(rows.map((r) => r.staff_id).filter(Boolean))
  );

  const profileMap = new Map<string, SupabaseProfileSummary>();

  if (allStaffIds.length > 0) {
    const { data: profilesData } = await supabase
      .from('profiles')
      .select('id, username, full_name, avatar_url')
      .in('id', allStaffIds);

    if (Array.isArray(profilesData)) {
      for (const p of profilesData as SupabaseProfileSummary[]) {
        profileMap.set(p.id, p);
      }
    }
  }

  return rows.map((row) => {
    const joinedProfile = Array.isArray(row.profiles)
      ? row.profiles[0] ?? profileMap.get(row.staff_id) ?? null
      : row.profiles ?? profileMap.get(row.staff_id) ?? null;

    const fallbackHandle = `user_${String(row.staff_id || '')
      .replace(/-/g, '')
      .slice(0, 6)}`;
    const resolvedUsername = (
      joinedProfile?.username ||
      (row.staff_email ? row.staff_email.split('@')[0] : '') ||
      fallbackHandle
    )
      .replace(/^@+/, '')
      .toLowerCase();

    const resolvedName =
      joinedProfile?.full_name ||
      row.staff_name ||
      resolvedUsername ||
      'Team Member';

    const resolvedScopes = parseStaffScopes(row.vertical_scopes) ?? ['enquiries'];

    return {
      id: row.id,
      listing_id: row.listing_id ? String(row.listing_id) : null,
      vehicle_listing_id: (row as { vehicle_listing_id?: string | null }).vehicle_listing_id ?? null,
      staff_id: row.staff_id,
      staff_username: resolvedUsername,
      staff_name: resolvedName,
      staff_email: `@${resolvedUsername}`,
      staff_avatar_url: joinedProfile?.avatar_url || null,
      permissions: normalizePermissionsJson(row.permissions),
      vertical_scopes: resolvedScopes,
      status: row.status || 'active',
      granted_at: row.granted_at || new Date().toISOString(),
    };
  });
}

/**
 * Assigns a staff member by their verified user profile ID (`@username` selection)
 * with custom individual permissions and operational scopes.
 */
export async function addDelegateByUserId(
  listingId: string,
  staffProfile: {
    id: string;
    username: string;
    full_name: string;
    avatar_url?: string | null;
  },
  permissions: StaffPermissionsJson,
  verticalScopes: string[] = ['enquiries'],
  targetType: 'listing' | 'vehicle' = 'listing'
): Promise<StaffDelegationRecord> {
  if (!listingId || !isUuid(listingId)) {
    throw new Error('Save listing or vehicle first to assign staff members.');
  }
  if (!staffProfile?.id || !isUuid(staffProfile.id)) {
    throw new Error('Please select a valid user by @username.');
  }
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase backend is not configured.');
  }

  const trimmedTargetId = listingId.trim();
  const filterCol = targetType === 'vehicle' ? 'vehicle_listing_id' : 'listing_id';

  // Check if already delegated on this listing or vehicle
  const { data: existingRow } = await supabase
    .from('staff_delegations')
    .select('id, status')
    .eq(filterCol, trimmedTargetId)
    .eq('staff_id', staffProfile.id)
    .maybeSingle();

  let delegationId = existingRow?.id ? String(existingRow.id) : '';
  let grantedAt = new Date().toISOString();
  // v27a: new delegations are invitations. The DB gate (`trg_a00_v27a_staff_invite_gate`)
  // forces 'pending' on insert and on re-invites; we echo back whatever status it stored.
  let storedStatus: string = 'pending';

  if (delegationId) {
    const { data: updatedRow, error: updateErr } = await guardWrite(supabase
      .from('staff_delegations')
      .update({
        // Keep already-accepted staff active; anything else becomes a fresh invite
        status:
          existingRow?.status === 'active' || existingRow?.status === 'suspended'
            ? existingRow.status
            : 'pending',
        permissions,
        vertical_scopes: verticalScopes,
        staff_name: staffProfile.full_name || staffProfile.username,
      })
      .eq('id', delegationId)
      .select('*')
      .single(), 'Staff delegations');

    if (updateErr) {
      throw new Error(updateErr.message);
    }
    if (updatedRow?.granted_at) {
      grantedAt = String(updatedRow.granted_at);
    }
    if (updatedRow?.status) storedStatus = String(updatedRow.status);
  } else {
    const { data: insertedRow, error: insertError } = await supabase
      .from('staff_delegations')
      .insert({
        listing_id: targetType === 'listing' ? trimmedTargetId : null,
        vehicle_listing_id: targetType === 'vehicle' ? trimmedTargetId : null,
        staff_id: staffProfile.id,
        status: 'pending',
        permissions,
        vertical_scopes: verticalScopes,
        staff_name: staffProfile.full_name || staffProfile.username,
      })
      .select('*')
      .single();

    if (insertError) {
      throw new Error(insertError.message);
    }
    delegationId = String(insertedRow.id);
    if (insertedRow?.granted_at) {
      grantedAt = String(insertedRow.granted_at);
    }
    if (insertedRow?.status) storedStatus = String(insertedRow.status);
  }

  const cleanUsername = staffProfile.username.replace(/^@+/, '').toLowerCase();

  return {
    id: delegationId,
    listing_id: targetType === 'listing' ? trimmedTargetId : null,
    vehicle_listing_id: targetType === 'vehicle' ? trimmedTargetId : null,
    staff_id: staffProfile.id,
    staff_username: cleanUsername,
    staff_name: staffProfile.full_name || cleanUsername,
    staff_email: `@${cleanUsername}`,
    staff_avatar_url: staffProfile.avatar_url || null,
    permissions: normalizePermissionsJson(permissions),
    vertical_scopes: verticalScopes,
    status: storedStatus,
    granted_at: grantedAt,
  };
}

/**
 * Updates an individual staff member's permissions and vertical scopes on a listing.
 */
export async function updateDelegatePermissions(
  delegationId: string,
  _listingId: string,
  _staffId: string,
  permissions: StaffPermissionsJson,
  verticalScopes: string[] = ['enquiries']
): Promise<void> {
  if (!isSupabaseConfigured()) return;

  const { error } = await guardWrite(supabase
    .from('staff_delegations')
    .update({
      // v27a: never touch status here (editing scopes must not reactivate or accept)
      permissions,
      vertical_scopes: verticalScopes,
    })
    .eq('id', delegationId.trim()).select(), 'Staff delegations');

  if (error) {
    throw new Error(error.message);
  }
}

/**
 * Transitions a staff delegation status (`active`, `suspended`, `revoked`, `pending` re-invite).
 * v27a: owners can only re-activate rows the staff member previously accepted; the DB gate
 * turns any other activation into a new 'pending' invitation.
 * Server-side trigger `trg_enforce_and_audit_staff_delegation_v18a` enforces `max_staff`
 * when reactivating and immediately cuts off RLS access on `suspended`/`revoked`.
 */
export async function updateDelegateStatus(
  delegationId: string,
  nextStatus: 'active' | 'suspended' | 'revoked' | 'pending'
): Promise<void> {
  if (!isSupabaseConfigured()) return;

  const { error } = await guardWrite(supabase
    .from('staff_delegations')
    .update({ status: nextStatus })
    .eq('id', delegationId.trim()).select(), 'Staff delegations');

  if (error) {
    throw new Error(error.message);
  }
}

/**
 * Resolves a registered user profile by email or `+91` phone number for staff delegation.
 */
export async function lookupUserProfileByContact(
  contactValue: string
): Promise<{
  id: string;
  username: string;
  full_name: string;
  avatar_url?: string | null;
} | null> {
  if (!isSupabaseConfigured()) return null;
  const cleaned = contactValue.trim();
  if (!cleaned) return null;

  // v21a-r2: `profiles` is row-scoped, so owners resolve candidates through the
  // SECURITY DEFINER `lookup_user_for_delegation` RPC (exact email / last-10-digit phone /
  // @username match; returns only id, username, full_name, avatar_url).
  const { data, error } = await supabase.rpc('lookup_user_for_delegation', {
    p_contact: cleaned,
  });
  if (error) {
    throw new Error(error.message || 'Could not look up that contact right now.');
  }
  if (!Array.isArray(data) || data.length === 0) return null;
  const row = data[0] as Record<string, unknown>;
  if (!row.id) return null;

  const fallbackUsername =
    typeof row.username === 'string' && row.username.trim()
      ? row.username.trim().replace(/^@+/, '')
      : `user_${String(row.id).replace(/-/g, '').slice(0, 6)}`;

  return {
    id: String(row.id),
    username: fallbackUsername,
    full_name:
      typeof row.full_name === 'string' && row.full_name.trim()
        ? row.full_name.trim()
        : fallbackUsername,
    avatar_url: typeof row.avatar_url === 'string' ? row.avatar_url : null,
  };
}

/**
 * Legacy helper accepting `@username` or email string and delegating to `addDelegateByUserId`.
 */
export async function addDelegate(
  listingId: string,
  staffHandleOrEmail: string,
  permissions: StaffPermissionsJson
): Promise<StaffDelegationRecord> {
  if (!listingId || !isUuid(listingId)) {
    throw new Error('Save listing first to assign staff members.');
  }
  const cleaned = staffHandleOrEmail.trim().replace(/^@+/, '').toLowerCase();
  if (!cleaned) {
    throw new Error('Please select a staff member by @username.');
  }
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase backend is not configured.');
  }

  const { data: rpcRows } = await supabase.rpc('search_users_by_username', {
    p_query: cleaned,
    p_limit: 5,
  });

  let matched: {
    id: string;
    username: string;
    full_name: string;
    avatar_url?: string | null;
  } | null = null;

  if (Array.isArray(rpcRows) && rpcRows.length > 0) {
    const exact =
      rpcRows.find(
        (r: Record<string, unknown>) =>
          String(r.username || '').toLowerCase() === cleaned
      ) || rpcRows[0];
    matched = {
      id: String(exact.id),
      username: String(exact.username || cleaned),
      full_name: String(exact.full_name || cleaned),
      avatar_url:
        typeof exact.avatar_url === 'string' ? exact.avatar_url : null,
    };
  } else {
    // v21a-r2: exact email / @username fallback via the scoped lookup RPC
    const profileRow = await lookupUserProfileByContact(cleaned).catch(() => null);

    if (!profileRow?.id) {
      throw new Error(
        `No registered user found matching "@${cleaned}". Please search by their @username.`
      );
    }
    matched = {
      id: String(profileRow.id),
      username: String(profileRow.username || cleaned),
      full_name: String(profileRow.full_name || cleaned),
      avatar_url:
        typeof profileRow.avatar_url === 'string'
          ? profileRow.avatar_url
          : null,
    };
  }

  return addDelegateByUserId(listingId, matched, permissions);
}

/**
 * Removes a staff delegation record by its `delegationId`.
 */
export async function removeDelegate(
  delegationId: string,
  _listingId?: string | null,
  _staffId?: string | null
): Promise<{ deletedId: string }> {
  if (!delegationId || !delegationId.trim()) {
    throw new Error('Delegation ID is required to remove a staff member.');
  }

  if (!isSupabaseConfigured()) {
    return { deletedId: delegationId };
  }

  const { error } = await guardWrite(supabase
    .from('staff_delegations')
    .delete()
    .eq('id', delegationId.trim()).select(), 'Staff delegations');

  if (error) {
    throw new Error(error.message);
  }

  return { deletedId: delegationId.trim() };
}

// -----------------------------------------------------------------------------
// v27a — Invitee side: pending staff invitations + accept / decline
// -----------------------------------------------------------------------------
export interface PendingStaffInvite {
  id: string;
  listing_id: string | null;
  vehicle_listing_id?: string | null;
  listing_title: string;
  listing_vertical?: string | null;
  owner_name: string;
  vertical_scopes: string[];
  invited_at: string | null;
}

/** Lists the signed-in user's pending staff invitations (`get_my_pending_staff_invites`). */
export async function fetchMyPendingStaffInvites(): Promise<PendingStaffInvite[]> {
  if (!isSupabaseConfigured()) return [];
  const { data, error } = await supabase.rpc('get_my_pending_staff_invites');
  if (error || !Array.isArray(data)) return [];
  return (data as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id || ''),
    listing_id: row.listing_id ? String(row.listing_id) : null,
    vehicle_listing_id: row.vehicle_listing_id ? String(row.vehicle_listing_id) : null,
    listing_title: String(row.listing_title || 'Business Listing'),
    listing_vertical: (row.listing_vertical as string | null) ?? null,
    owner_name: String(row.owner_name || 'Business Owner'),
    vertical_scopes: parseStaffScopes(row.vertical_scopes) ?? [],
    invited_at: row.invited_at ? String(row.invited_at) : null,
  })).filter((r) => r.id);
}

/** Accepts or declines a pending staff invitation (`respond_staff_invite` / `respond_to_staff_delegation`). */
export async function respondToStaffInvite(
  delegationId: string,
  action: 'accept' | 'decline'
): Promise<{ status: string; listing_title: string }> {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase backend is not configured.');
  }
  const primary = await supabase.rpc('respond_staff_invite', {
    p_delegation_id: delegationId,
    p_action: action,
  });
  let data = primary.data;
  let error = primary.error;
  if (error && /function .*respond_staff_invite|does not exist/i.test(error.message || '')) {
    const fallback = await supabase.rpc('respond_to_staff_delegation', {
      p_delegation_id: delegationId,
      p_action: action,
    });
    data = fallback.data;
    error = fallback.error;
  }
  if (error) throw new Error(error.message);
  const payload = (data || {}) as Record<string, unknown>;
  return {
    status: String(payload.status || (action === 'accept' ? 'active' : 'declined')),
    listing_title: String(payload.listing_title || 'the business'),
  };
}

/** Voluntarily leaves an assigned business as delegated staff (`leave_staff_assignment`). */
export async function leaveStaffAssignment(
  delegationId: string
): Promise<{ status: string; listing_id?: string }> {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase backend is not configured.');
  }
  const { data, error } = await supabase.rpc('leave_staff_assignment', {
    p_delegation_id: delegationId,
  });
  if (error) throw new Error(error.message);
  const payload = (data || {}) as Record<string, unknown>;
  return {
    status: String(payload.status || 'left_by_staff'),
    listing_id: payload.listing_id ? String(payload.listing_id) : undefined,
  };
}

/** Browser event fired after an invite response or staff exit so badges / desks refresh instantly. */
export const STAFF_INVITES_CHANGED_EVENT = 'ddoodle:staff-invites-changed';
