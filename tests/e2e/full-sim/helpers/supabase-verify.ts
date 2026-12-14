/**
 * Supabase service-key helper: used ONLY for
 *  - pre-flight schema/baseline reads,
 *  - provisioning isolated *.e2e@sim.ddoodle.in auth users (logged as auth-helper),
 *  - read-only post-action verification,
 *  - teardown.
 * Feature behaviour itself is always driven through the UI.
 *
 * The in-process harness uses the project's own service key from .env.local
 * (as scripts/run-v39-full-human-sim.mjs does). The agent session cross-checks
 * pre-flight / post-chapter / teardown state independently via the Supabase MCP
 * (project ref lkbuhtotufjxakmplbuy, labelled "CardGen" in the org listing).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { ANON_KEY, E2E_SUFFIX, HUB_SLUG, RUN_TAG, SERVICE_KEY, SIM_PASSWORD, SUPABASE_URL } from './env';
import { ledger } from './ledger';
import { PERSONAS, emailOf } from './personas';

function createServiceSupabase(url: string, key: string): SupabaseClient {
  const modern = key.startsWith('sb_secret_');
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: modern
      ? {
          fetch: (input: RequestInfo | URL, init: RequestInit = {}) => {
            const headers = new Headers(init.headers || {});
            if ((headers.get('Authorization') || '') === `Bearer ${key}`) headers.delete('Authorization');
            headers.set('apikey', key);
            return fetch(input, { ...init, headers });
          },
        }
      : undefined,
  });
}
export const sb = createServiceSupabase(SUPABASE_URL, SERVICE_KEY);

export async function personaClient(email: string) {
  const c = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password: SIM_PASSWORD });
  if (error) throw new Error(`persona sign-in failed for ${email}: ${error.message}`);
  return { client: c, userId: data.user!.id };
}

export async function hubId(): Promise<string> {
  const { data, error } = await sb.from('service_hubs').select('id').eq('slug', HUB_SLUG).single();
  if (error) throw new Error(`hub lookup failed: ${error.message}`);
  return data.id as string;
}

export async function planIdBySlug(slug: string): Promise<string> {
  const { data, error } = await sb.from('subscription_plans').select('id').eq('slug', slug).single();
  if (error) throw new Error(`plan ${slug} lookup failed: ${error.message}`);
  return data.id as string;
}

/** All auth users whose email ends with .e2e@sim.ddoodle.in. */
export async function listE2eUsers(): Promise<{ id: string; email: string }[]> {
  const out: { id: string; email: string }[] = [];
  for (let page = 1; page < 50; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`listUsers failed: ${error.message}`);
    for (const u of data.users) if (u.email && u.email.toLowerCase().endsWith(E2E_SUFFIX)) out.push({ id: u.id, email: u.email });
    if (data.users.length < 200) break;
  }
  return out;
}

/**
 * Creates (or reuses) every persona except UI-signup ones as a confirmed
 * auth user with a visitor profile on the Lamka hub. Roles, KYC, plans and
 * staff/hub assignments are NOT set here: chapters 1–5 do that through the UI.
 */
export async function provisionPersonas(): Promise<Record<string, string>> {
  const hub = await hubId();
  const existing = new Map((await listE2eUsers()).map((u) => [u.email.toLowerCase(), u.id]));
  const ids: Record<string, string> = {};
  for (const p of PERSONAS) {
    const email = emailOf(p);
    if (p.uiSignup) {
      if (existing.has(email)) ids[p.key] = existing.get(email)!;
      continue;
    }
    let id = existing.get(email);
    if (!id) {
      const { data, error } = await sb.auth.admin.createUser({
        email,
        password: SIM_PASSWORD,
        email_confirm: true,
        user_metadata: { full_name: p.fullName },
      });
      if (error) throw new Error(`createUser ${email}: ${error.message}`);
      id = data.user!.id;
      ledger({ kind: 'auth-helper', chapter: '00', title: 'admin.createUser (email_confirm)', detail: email });
    }
    ids[p.key] = id;
    // Profile row is created by the auth trigger; fill the 2-step setup fields so the
    // persona lands on the app instead of the post-signup wizard.
    const { error: pErr } = await sb
      .from('profiles')
      .update({
        full_name: p.fullName,
        phone: `+91${p.phone}`,
        default_hub_id: hub,
        onboarding_completed_at: new Date().toISOString(),
      })
      .eq('id', id);
    if (pErr) ledger({ kind: 'auth-helper', chapter: '00', title: 'profile prefill failed', detail: `${email}: ${pErr.message}` });
  }
  return ids;
}

export async function count(table: string, filter: (q: any) => any): Promise<number> {
  const { count: c, error } = await filter(sb.from(table).select('*', { count: 'exact', head: true }));
  if (error) throw new Error(`${table} count failed: ${error.message}`);
  return c || 0;
}

export async function rows<T = Record<string, unknown>>(table: string, cols: string, filter: (q: any) => any): Promise<T[]> {
  const { data, error } = await filter(sb.from(table).select(cols));
  if (error) throw new Error(`${table} read failed: ${error.message}`);
  return (data || []) as T[];
}

export function dbcheck(chapter: string, title: string, ok: boolean, detail: string) {
  ledger({ kind: 'dbcheck', chapter, title, status: ok ? 'PASS' : 'FAIL', detail });
  return ok;
}

// ─── Teardown ────────────────────────────────────────────────────────────────
/** Columns that own a row (row is deleted when it belongs to an e2e user). */
const OWNER_COLUMNS: [string, string][] = [
  ['vertical_order_customer_otps', 'customer_id'],
  ['print_order_events', 'actor_id'],
  ['delivery_order_events', 'actor_id'],
  ['pnd_driver_ratings', 'customer_id'],
  ['review_reports', 'reporter_id'],
  ['bulletin_reports', 'reporter_id'],
  ['bulletin_audit_logs', 'actor_id'],
  ['bulletin_post_passes', 'user_id'],
  ['bulletins', 'author_id'],
  ['print_orders', 'customer_id'],
  ['shop_orders', 'customer_id'],
  ['restaurant_orders', 'customer_id'],
  ['restaurant_table_reservations', 'customer_id'],
  ['resource_bookings', 'customer_id'],
  ['bus_ticket_bookings', 'user_id'],
  ['vehicle_bookings', 'customer_id'],
  ['vehicle_reviews', 'user_id'],
  ['delivery_orders', 'customer_id'],
  ['property_visit_requests', 'requester_id'],
  ['enquiries', 'sender_id'],
  ['reviews', 'user_id'],
  ['user_follows', 'follower_id'],
  ['user_saved_items', 'user_id'],
  ['user_interests', 'user_id'],
  ['contact_messages', 'user_id'],
  ['listing_issue_reports', 'reporter_id'],
  ['listing_claim_requests', 'claimant_id'],
  ['listing_hour_suggestions', 'suggested_by'],
  ['civic_correction_reports', 'reporter_id'],
  ['category_suggestions', 'submitted_by'],
  ['locality_suggestions', 'suggested_by'],
  ['hub_localities', 'submitted_by'],
  ['featured_requests', 'requester_id'],
  ['hub_requests', 'user_id'],
  ['merchant_settlements', 'owner_id'],
  ['pos_register_shifts', 'opened_by'],
  ['pay_per_orders', 'user_id'],
  ['payment_intents', 'user_id'],
  ['user_subscriptions', 'user_id'],
  ['referrals', 'referred_user_id'],
  ['referrals', 'referrer_id'],
  ['partner_applications', 'applicant_id'],
  ['staff_qr_invites', 'claimed_by'],
  ['staff_qr_invites', 'owner_id'],
  ['staff_delegations', 'staff_id'],
  ['marketplace_products', 'owner_id'],
  ['vehicle_availability_blocks', 'created_by'],
  ['vehicle_listings', 'owner_id'],
  ['driver_profiles', 'user_id'],
  ['drivers', 'profile_id'],
  ['hub_managers', 'profile_id'],
  ['notifications', 'user_id'],
  ['notifications', 'recipient_id'],
  ['activity_logs', 'user_id'],
  ['app_analytics_events', 'user_id'],
  ['media_assets', 'uploaded_by'],
  ['property_layouts', 'owner_id'],
  ['listings', 'owner_id'],
  ['categories', 'suggested_by'],
];
/** Reviewer/actor columns: e2e users may have reviewed rows; null them instead of deleting. */
const REVIEWER_COLUMNS: [string, string][] = [
  ['payment_intents', 'verified_by'],
  ['user_subscriptions', 'verified_by'],
  ['pay_per_orders', 'reviewed_by'],
  ['partner_applications', 'reviewer_id'],
  ['listing_claim_requests', 'reviewed_by'],
  ['listing_issue_reports', 'reviewed_by'],
  ['civic_correction_reports', 'reviewed_by'],
  ['locality_suggestions', 'reviewed_by'],
  ['review_reports', 'reviewed_by'],
  ['featured_requests', 'reviewer_id'],
  ['referrals', 'reviewed_by'],
  ['merchant_settlements', 'settled_by'],
  ['pos_register_shifts', 'closed_by'],
  ['contact_messages', 'resolved_by'],
  ['delivery_orders', 'mediator_id'],
  ['delivery_transactions', 'recorded_by'],
  ['escalated_disputes', 'assigned_hub_manager_id'],
  ['hub_managers', 'assigned_by'],
  ['listing_civic_profiles', 'last_verified_by'],
  ['categories', 'hub_triaged_by'],
];

/**
 * Global rows the run creates through the UI that are not keyed to an e2e user
 * (promo codes, promoted L3 categories, approved localities). Matched by the run
 * tag / E2E prefix only, so real data is never touched.
 */
const TAGGED_GLOBALS: [string, (q: any) => any][] = [
  ['promo_codes', (q) => q.ilike('code', 'E2E%')],
  ['category_suggestions', (q) => q.ilike('suggested_name', `%${RUN_TAG}%`)],
  ['locality_suggestions', (q) => q.ilike('suggested_name', `%${RUN_TAG}%`)],
  ['categories', (q) => q.ilike('display_name', `%${RUN_TAG}%`)],
  ['hub_localities', (q) => q.ilike('display_name', `%${RUN_TAG}%`)],
];

export async function teardownTaggedGlobals(log: (l: string) => void) {
  for (const [t, f] of TAGGED_GLOBALS) {
    const { data, error } = await f(sb.from(t).delete()).select('id');
    if (error && !/does not exist|schema cache/i.test(error.message)) log(`${t} tagged: FAILED ${error.message.slice(0, 160)}`);
    else if ((data || []).length) log(`${t} tagged: deleted ${(data || []).length}`);
  }
}

export async function countTaggedGlobals() {
  const out: string[] = [];
  for (const [t, f] of TAGGED_GLOBALS) {
    const { count: n, error } = await f(sb.from(t).select('*', { count: 'exact', head: true }));
    if (!error && n) out.push(`${t} tagged: ${n}`);
  }
  return out;
}

const STORAGE_BUCKETS = ['print-documents', 'kyc-documents', 'delivery-pods', 'avatars', 'payment-proofs', 'media'];

async function listAllUnder(bucket: string, prefix: string, acc: string[] = [], depth = 0): Promise<string[]> {
  if (depth > 4) return acc;
  const { data, error } = await sb.storage.from(bucket).list(prefix, { limit: 1000 });
  if (error || !data) return acc;
  for (const o of data) {
    const full = prefix ? `${prefix}/${o.name}` : o.name;
    if (o.id) acc.push(full);
    else await listAllUnder(bucket, full, acc, depth + 1);
  }
  return acc;
}

/** Storage objects belonging to e2e users: user-id folders + media_assets paths. */
export async function e2eStorageObjects(ids: string[]) {
  const found: { bucket: string; path: string }[] = [];
  for (const bucket of STORAGE_BUCKETS) {
    for (const id of ids) for (const p of await listAllUnder(bucket, id)) found.push({ bucket, path: p });
    const { data: top } = await sb.storage.from(bucket).list('', { limit: 1000 });
    for (const dir of top || []) {
      if (dir.id) continue;
      for (const id of ids) for (const p of await listAllUnder(bucket, `${dir.name}/${id}`)) found.push({ bucket, path: p });
    }
  }
  if (ids.length) {
    // media_assets has bucket_id + storage_path only. Selecting the nonexistent
    // bucket/path columns made this query fail silently and skip every tracked blob.
    const { data, error } = await sb.from('media_assets').select('bucket_id, storage_path').in('uploaded_by', ids);
    if (error) throw new Error(`media_assets blob lookup failed: ${error.message}`);
    for (const m of (data || []) as Record<string, string>[]) {
      if (m.bucket_id && m.storage_path) found.push({ bucket: m.bucket_id, path: m.storage_path });
    }
  }
  const key = (o: { bucket: string; path: string }) => `${o.bucket}:${o.path}`;
  return [...new Map(found.map((o) => [key(o), o])).values()];
}

/**
 * `knownIds` = ids of e2e personas from earlier runs (state.json). They are
 * included so a teardown that was interrupted after deleting auth users still
 * clears the rows and profiles those users left behind.
 */
export async function teardownE2e(log: (l: string) => void, extraListingIds: string[] = [], knownIds: string[] = []) {
  const users = await listE2eUsers();
  const ids = [...new Set([...users.map((u) => u.id), ...knownIds])];
  log(`e2e users found: ${users.length}`);
  if (!ids.length && !extraListingIds.length) return { users: 0, remaining: [] as string[] };

  const objects = await e2eStorageObjects(ids);
  for (const bucket of STORAGE_BUCKETS) {
    const paths = objects.filter((o) => o.bucket === bucket).map((o) => o.path);
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await sb.storage.from(bucket).remove(paths.slice(i, i + 100));
      log(`storage ${bucket}: removed ${Math.min(100, paths.length - i)}${error ? ` FAILED ${error.message}` : ''}`);
    }
  }

  for (const [t, c] of REVIEWER_COLUMNS) {
    const { error } = await sb.from(t).update({ [c]: null }).in(c, ids);
    if (error && !/does not exist|schema cache|null value/i.test(error.message)) log(`${t}.${c} null-out: ${error.message}`);
  }
  // Owner walk-in blocks & site visit requests may reference owned listings.
  if (ids.length) {
    const { data: owned } = await sb.from('listings').select('id').in('owner_id', ids);
    const ownedIds = (owned || []).map((l) => l.id as string);
    if (ownedIds.length) {
      const { error } = await sb.from('resource_bookings').delete().in('listing_id', ownedIds).is('customer_id', null);
      if (error) log('walk-in blocks: FAILED ' + error.message);
      const { error: vrErr } = await sb.from('property_visit_requests').delete().in('listing_id', ownedIds);
      if (vrErr && !/does not exist|schema cache/i.test(vrErr.message)) log('visit requests by listing: FAILED ' + vrErr.message);
    }
  }
  if (extraListingIds.length) {
    const { error: evrErr } = await sb.from('property_visit_requests').delete().in('listing_id', extraListingIds);
    if (evrErr && !/does not exist|schema cache/i.test(evrErr.message)) log('visit requests by extra listing: FAILED ' + evrErr.message);
    const { error } = await sb.from('listings').delete().in('id', extraListingIds);
    log(`tracked listings: ${error ? `FAILED ${error.message}` : 'deleted'}`);
  }
  // Several passes so children that block their parents are cleared first.
  for (let pass = 1; pass <= 4; pass++) {
    let failures = 0;
    for (const [t, c] of OWNER_COLUMNS) {
      const { data, error } = await sb.from(t).delete().in(c, ids).select('*');
      if (error) {
        if (!/does not exist|schema cache/i.test(error.message)) {
          failures++;
          if (pass === 4) log(`${t}.${c}: FAILED ${error.message.slice(0, 160)}`);
        }
      } else if ((data || []).length) log(`pass ${pass} ${t}.${c}: deleted ${(data || []).length}`);
    }
    if (!failures) break;
  }
  const remaining: string[] = [];
  for (const u of users) {
    const { error } = await sb.auth.admin.deleteUser(u.id);
    if (error) remaining.push(`${u.email}: ${error.message}`);
  }
  log(`auth users deleted: ${users.length - remaining.length}/${users.length}`);
  // public.profiles has no FK to auth.users, so deleting the auth user leaves the
  // profile behind (finding B-00). Remove it explicitly.
  const { data: profs, error: pErr } = await sb.from('profiles').delete().in('id', ids).select('id');
  log(`profiles deleted: ${pErr ? `FAILED ${pErr.message}` : (profs || []).length}`);
  return { users: users.length, remaining };
}

/** Post-teardown proof: 0 e2e users, 0 rows keyed to their ids, 0 storage objects. */
export async function verifyTeardown(formerIds: string[]) {
  const leftovers: string[] = [];
  const stillUsers = await listE2eUsers();
  if (stillUsers.length) leftovers.push(`auth.users: ${stillUsers.length}`);
  if (formerIds.length) {
    for (const [t, c] of OWNER_COLUMNS) {
      const { count: n, error } = await sb.from(t).select('*', { count: 'exact', head: true }).in(c, formerIds);
      if (!error && n) leftovers.push(`${t}.${c}: ${n}`);
    }
    const { count: vrOwnerN } = await sb.from('property_visit_requests').select('*', { count: 'exact', head: true }).in('owner_id', formerIds);
    if (vrOwnerN) leftovers.push(`property_visit_requests.owner_id: ${vrOwnerN}`);
    const { count: n } = await sb.from('profiles').select('*', { count: 'exact', head: true }).in('id', formerIds);
    if (n) leftovers.push(`profiles: ${n}`);
    const objs = await e2eStorageObjects(formerIds);
    if (objs.length) leftovers.push(`storage objects: ${objs.length}`);
  }
  return leftovers;
}
