import { NextRequest, NextResponse } from 'next/server';
import { getServerSessionContext } from '@/lib/auth-server';
import { isVerifiedSuperAdmin } from '@/lib/auth/super-admin';
import { isUuid } from '@/lib/payments/types';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';
import {
  isAddonPlanMeta,
  isSubscriptionPaymentPurpose,
  resolvePlanRequiredPartnerHat,
} from '@/lib/admin/user-roles-and-subs';
import { resolveServiceHubByIdOrDefault } from '@/lib/config/server';

export const dynamic = 'force-dynamic';

type AssignmentMode = 'comp_grant' | 'offline_upi_cash' | 'partner_trial';

const VALID_ASSIGNMENT_MODES = new Set<AssignmentMode>([
  'comp_grant',
  'offline_upi_cash',
  'partner_trial',
]);

const ASSIGNMENT_MODE_LABELS: Record<AssignmentMode, string> = {
  comp_grant: 'Free Grant',
  offline_upi_cash: 'Cash / Manual UPI',
  partner_trial: 'Partner Trial',
};

interface AssignSubscriptionBody {
  targetUserId?: unknown;
  planId?: unknown;
  durationDays?: unknown;
  customEndsAt?: unknown;
  assignmentMode?: unknown;
  paymentReference?: unknown;
  reason?: unknown;
  stackQuantity?: unknown;
  coTermWithBase?: unknown;
  parentSubscriptionId?: unknown;
  listingId?: unknown;
  /** Default true for Base Plans: ensure matching Listing Owner / Advertiser partner role is active */
  ensureMatchingRole?: unknown;
}

interface CallerContext {
  userId: string;
  email: string | null;
  displayName: string;
  role: string;
  isSuperAdminFlag: boolean;
  authSource: 'bearer' | 'cookie';
}

function isSameOriginCookieRequest(req: NextRequest): boolean {
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (!origin || !host) return true;
  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.host === host) return true;
    const configuredAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (configuredAppUrl) {
      const parsedApp = new URL(configuredAppUrl);
      if (parsedOrigin.host === parsedApp.host) return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function resolveSuperAdminCaller(
  req: NextRequest,
  supabaseAdmin: ReturnType<typeof createServerSupabaseAdminClient>
): Promise<CallerContext | null> {
  let userId: string | null = null;
  let authEmail: string | null = null;
  let authSource: 'bearer' | 'cookie' = 'bearer';

  const token = extractSupabaseAccessToken(req);
  if (token) {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (!error && data?.user?.id) {
      userId = data.user.id;
      authEmail = data.user.email ?? null;
      authSource = 'bearer';
    }
  }

  if (!userId) {
    const sessionCtx = await getServerSessionContext();
    if (sessionCtx.profile?.id) {
      userId = String(sessionCtx.profile.id);
      authEmail = sessionCtx.profile.email
        ? String(sessionCtx.profile.email)
        : null;
      authSource = 'cookie';
    }
  }

  if (!userId) return null;

  const { data: profile, error: profileErr } = await supabaseAdmin
    .from('profiles')
    .select('id, email, full_name, username, role, is_super_admin')
    .eq('id', userId)
    .maybeSingle();

  if (profileErr || !profile?.id) return null;

  const email = (profile.email ? String(profile.email) : null) || authEmail;
  const displayName =
    String(profile.full_name || '').trim() ||
    String(profile.username || '').trim() ||
    email ||
    'Super Admin';

  return {
    userId: String(profile.id),
    email,
    displayName,
    role: String(profile.role || 'visitor').toLowerCase(),
    isSuperAdminFlag: profile.is_super_admin === true,
    authSource,
  };
}

function parseTargetEndDate(
  customEndsAtRaw: unknown,
  durationDaysRaw: unknown,
  planDefaultDays: number
):
  | { ok: true; endsAt: Date; durationLabel: string }
  | { ok: false; error: string } {
  const now = new Date();
  const maxFutureMs = now.getTime() + 10 * 365 * 24 * 60 * 60 * 1000;

  if (
    typeof customEndsAtRaw === 'string' &&
    customEndsAtRaw.trim().length > 0
  ) {
    const trimmed = customEndsAtRaw.trim();
    const isoCandidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? `${trimmed}T23:59:59.000Z`
      : trimmed;
    const parsed = new Date(isoCandidate);
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, error: 'Custom expiry date is invalid.' };
    }
    if (parsed.getTime() <= now.getTime() + 60_000) {
      return {
        ok: false,
        error: 'Custom expiry date must be in the future.',
      };
    }
    if (parsed.getTime() > maxFutureMs) {
      return {
        ok: false,
        error: 'Custom expiry date cannot exceed 10 years from today.',
      };
    }
    return {
      ok: true,
      endsAt: parsed,
      durationLabel: `Custom until ${parsed.toISOString().slice(0, 10)}`,
    };
  }

  let resolvedDays = Math.max(1, Math.floor(planDefaultDays || 30));
  if (
    durationDaysRaw !== undefined &&
    durationDaysRaw !== null &&
    durationDaysRaw !== ''
  ) {
    const num = Number(durationDaysRaw);
    if (
      !Number.isFinite(num) ||
      !Number.isInteger(num) ||
      num < 1 ||
      num > 3650
    ) {
      return {
        ok: false,
        error: 'Duration days must be a whole number between 1 and 3650.',
      };
    }
    resolvedDays = num;
  }

  const endsAt = new Date(now.getTime() + resolvedDays * 24 * 60 * 60 * 1000);
  return {
    ok: true,
    endsAt,
    durationLabel: `${resolvedDays} day${resolvedDays === 1 ? '' : 's'}`,
  };
}

function mapRoleScope(role: string): string {
  const r = role.toLowerCase();
  if (
    r === 'owner' ||
    r === 'staff' ||
    r === 'driver' ||
    r === 'mediator' ||
    r === 'hub_manager' ||
    r === 'advertiser' ||
    r === 'super_admin'
  ) {
    return r;
  }
  return 'owner';
}

export async function POST(req: NextRequest) {
  try {
    const supabaseAdmin = createServerSupabaseAdminClient();
    const caller = await resolveSuperAdminCaller(req, supabaseAdmin);

    if (!caller) {
      return NextResponse.json(
        { error: 'Authentication required.' },
        { status: 401 }
      );
    }

    if (caller.authSource === 'cookie' && !isSameOriginCookieRequest(req)) {
      return NextResponse.json(
        { error: 'Cross-origin request rejected.' },
        { status: 403 }
      );
    }

    const verifiedSuperAdmin =
      caller.role === 'super_admin' &&
      isVerifiedSuperAdmin(caller.email, caller.role, caller.isSuperAdminFlag);

    if (!verifiedSuperAdmin) {
      return NextResponse.json(
        { error: 'Forbidden: Super Admin access required.' },
        { status: 403 }
      );
    }

    let body: AssignSubscriptionBody;
    try {
      body = (await req.json()) as AssignSubscriptionBody;
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    const targetUserId = String(body.targetUserId || '').trim();
    const planId = String(body.planId || '').trim();
    const assignmentMode = String(
      body.assignmentMode || ''
    ).trim() as AssignmentMode;
    const paymentReference = String(body.paymentReference || '')
      .trim()
      .slice(0, 120);
    const reason = String(body.reason || '').trim();
    const requestedCoTerm = body.coTermWithBase === true;
    const requestedParentSubId = String(body.parentSubscriptionId || '').trim();
    const requestedListingId = String(body.listingId || '').trim();
    const ensureMatchingRole = body.ensureMatchingRole !== false;

    if (!isUuid(targetUserId)) {
      return NextResponse.json(
        { error: 'A valid target customer account is required.' },
        { status: 400 }
      );
    }

    if (!isUuid(planId)) {
      return NextResponse.json(
        { error: 'A valid subscription plan or add-on is required.' },
        { status: 400 }
      );
    }

    if (!VALID_ASSIGNMENT_MODES.has(assignmentMode)) {
      return NextResponse.json(
        {
          error:
            'Assignment mode must be Free Grant, Cash / Manual UPI, or Partner Trial.',
        },
        { status: 400 }
      );
    }

    if (reason.length < 3 || reason.length > 500) {
      return NextResponse.json(
        {
          error: 'An audit reason (3–500 characters) is required.',
        },
        { status: 400 }
      );
    }

    // 1. Verify target user exists
    const { data: targetProfile, error: targetErr } = await supabaseAdmin
      .from('profiles')
      .select(
        'id, full_name, username, email, phone, role, default_hub_id, preferred_locality'
      )
      .eq('id', targetUserId)
      .maybeSingle();

    if (targetErr || !targetProfile?.id) {
      return NextResponse.json(
        { error: 'Target customer account was not found.' },
        { status: 404 }
      );
    }

    // 2. Verify plan exists in live subscription_plans (including v40c add-on & scope fields)
    const { data: plan, error: planErr } = await supabaseAdmin
      .from('subscription_plans')
      .select(
        'id, slug, title, name, duration_days, price_inr, entitlements, is_active, is_addon, is_default_free, plan_scope, applicable_roles, max_stack_qty, addon_duration_mode, addon_applies_to'
      )
      .eq('id', planId)
      .maybeSingle();

    if (planErr || !plan?.id) {
      return NextResponse.json(
        { error: 'Selected plan or add-on does not exist.' },
        { status: 404 }
      );
    }

    const planTitle = String(
      plan.title || plan.name || 'Subscription Plan'
    ).trim();
    const planSlug = String(plan.slug || '').trim() || null;
    const planDefaultDays = Number(plan.duration_days ?? 30);
    const isAddon = isAddonPlanMeta({
      is_addon: plan.is_addon === true,
      plan_scope: typeof plan.plan_scope === 'string' ? plan.plan_scope : null,
    });
    const planKind: 'addon' | 'base_plan' = isAddon ? 'addon' : 'base_plan';
    const maxStackQty = Math.max(1, Math.floor(Number(plan.max_stack_qty ?? 1)));
    const addonAppliesTo =
      String(plan.addon_applies_to || 'account').toLowerCase() ===
      'single_listing'
        ? 'single_listing'
        : 'account';

    // Validate stack quantity for add-ons
    let stackQuantity = 1;
    if (isAddon && body.stackQuantity !== undefined && body.stackQuantity !== null) {
      const parsedQty = Number(body.stackQuantity);
      if (
        !Number.isFinite(parsedQty) ||
        !Number.isInteger(parsedQty) ||
        parsedQty < 1 ||
        parsedQty > Math.max(maxStackQty, 1)
      ) {
        return NextResponse.json(
          {
            error: `Add-on quantity must be between 1 and ${maxStackQty}.`,
          },
          { status: 400 }
        );
      }
      stackQuantity = parsedQty;
    }

    // Validate optional single-listing binding
    let boundListingId: string | null = null;
    if (isAddon && requestedListingId) {
      if (!isUuid(requestedListingId)) {
        return NextResponse.json(
          { error: 'Selected listing reference is invalid.' },
          { status: 400 }
        );
      }
      const { data: listingRow, error: listingErr } = await supabaseAdmin
        .from('listings')
        .select('id, owner_id')
        .eq('id', requestedListingId)
        .maybeSingle();

      if (listingErr || !listingRow?.id) {
        return NextResponse.json(
          { error: 'Selected listing was not found.' },
          { status: 404 }
        );
      }
      if (String(listingRow.owner_id || '') !== targetUserId) {
        return NextResponse.json(
          { error: 'Selected listing does not belong to this customer.' },
          { status: 400 }
        );
      }
      boundListingId = String(listingRow.id);
    } else if (isAddon && addonAppliesTo === 'single_listing') {
      // Allow optional if owner has no listings yet, otherwise validate above
      boundListingId = null;
    }

    // 3. Inspect existing active/trialing/pending subscriptions with plan metadata
    const { data: priorSubs } = await supabaseAdmin
      .from('user_subscriptions')
      .select(
        'id, plan_id, status, starts_at, ends_at, expires_at, parent_subscription_id, stack_quantity, listing_id'
      )
      .eq('user_id', targetUserId)
      .in('status', ['active', 'trialing', 'pending', 'pending_payment'])
      .order('updated_at', { ascending: false });

    const priorPlanIds = Array.from(
      new Set(
        (priorSubs ?? [])
          .map((s) => (s.plan_id ? String(s.plan_id) : ''))
          .filter(Boolean)
      )
    );

    const priorPlanMeta = new Map<
      string,
      { title: string | null; is_addon: boolean }
    >();
    if (priorPlanIds.length > 0) {
      const { data: priorPlanRows } = await supabaseAdmin
        .from('subscription_plans')
        .select('id, title, name, is_addon, plan_scope')
        .in('id', priorPlanIds);

      for (const row of priorPlanRows ?? []) {
        priorPlanMeta.set(String(row.id), {
          title: String(row.title || row.name || '').trim() || null,
          is_addon: isAddonPlanMeta({
            is_addon: row.is_addon === true,
            plan_scope:
              typeof row.plan_scope === 'string' ? row.plan_scope : null,
          }),
        });
      }
    }

    let previousPlanSummary: {
      subscription_id: string;
      plan_id: string | null;
      plan_title: string | null;
      status: string;
      ends_at: string | null;
    } | null = null;

    const priorBaseSubs = (priorSubs ?? []).filter((s) => {
      const meta = s.plan_id ? priorPlanMeta.get(String(s.plan_id)) : undefined;
      return !meta?.is_addon;
    });

    const priorAddonSubs = (priorSubs ?? []).filter((s) => {
      const meta = s.plan_id ? priorPlanMeta.get(String(s.plan_id)) : undefined;
      return meta?.is_addon === true;
    });

    // Resolve expiry date (supports Co-Term snapping to active Base Plan for Add-Ons)
    let resolvedEndsAt: Date;
    let durationLabel: string;
    let parentSubscriptionId: string | null = null;
    let isCoTermed = false;

    if (isAddon && requestedCoTerm) {
      const matchingBase =
        (requestedParentSubId && isUuid(requestedParentSubId)
          ? priorBaseSubs.find((s) => String(s.id) === requestedParentSubId)
          : undefined) ||
        priorBaseSubs.find(
          (s) => s.status === 'active' || s.status === 'trialing'
        );

      const baseEndRaw = matchingBase?.ends_at ?? matchingBase?.expires_at;
      const baseEndDate = baseEndRaw ? new Date(String(baseEndRaw)) : null;

      if (
        !matchingBase ||
        !baseEndDate ||
        Number.isNaN(baseEndDate.getTime()) ||
        baseEndDate.getTime() <= Date.now()
      ) {
        return NextResponse.json(
          {
            error:
              'This customer has no active Base Plan with a future expiry to co-term with. Choose Fixed Duration instead.',
          },
          { status: 400 }
        );
      }

      parentSubscriptionId = String(matchingBase.id);
      resolvedEndsAt = baseEndDate;
      durationLabel = `Co-termed with Base Plan until ${baseEndDate.toISOString().slice(0, 10)}`;
      isCoTermed = true;
    } else {
      const parsedDate = parseTargetEndDate(
        body.customEndsAt,
        body.durationDays,
        planDefaultDays
      );
      if (!parsedDate.ok) {
        return NextResponse.json({ error: parsedDate.error }, { status: 400 });
      }
      resolvedEndsAt = parsedDate.endsAt;
      durationLabel = parsedDate.durationLabel;
    }

    const nowIso = new Date().toISOString();
    const endsAtIso = resolvedEndsAt.toISOString();
    const targetSubStatus =
      !isAddon && assignmentMode === 'partner_trial' ? 'trialing' : 'active';

    let stackAction:
      | 'replaced_base_plan'
      | 'activated_base_plan'
      | 'stacked_addon'
      | 'extended_addon' = isAddon ? 'stacked_addon' : 'activated_base_plan';

    if (!isAddon && priorBaseSubs.length > 0) {
      // Base Plan assignment: supersede ONLY prior Base Plan rows (NEVER cancel active Add-Ons!)
      const latestPriorBase = priorBaseSubs[0];
      const latestMeta = latestPriorBase.plan_id
        ? priorPlanMeta.get(String(latestPriorBase.plan_id))
        : undefined;

      previousPlanSummary = {
        subscription_id: String(latestPriorBase.id),
        plan_id: latestPriorBase.plan_id
          ? String(latestPriorBase.plan_id)
          : null,
        plan_title: latestMeta?.title ?? null,
        status: String(latestPriorBase.status || 'active'),
        ends_at: latestPriorBase.ends_at
          ? String(latestPriorBase.ends_at)
          : latestPriorBase.expires_at
            ? String(latestPriorBase.expires_at)
            : null,
      };

      const priorBaseIds = priorBaseSubs.map((s) => String(s.id));
      await supabaseAdmin
        .from('user_subscriptions')
        .update({
          status: 'cancelled',
          admin_notes: `Replaced on ${nowIso.slice(0, 10)} by manual Base Plan assignment (${planTitle}). Active Add-Ons preserved.`,
          updated_by: caller.userId,
          updated_at: nowIso,
        })
        .in('id', priorBaseIds);

      stackAction = 'replaced_base_plan';
    }

    // 4. Resolve optional price_id from subscription_plan_prices
    let matchedPriceId: string | null = null;
    const { data: priceRows } = await supabaseAdmin
      .from('subscription_plan_prices')
      .select('id, duration_days, is_default')
      .eq('plan_id', plan.id)
      .eq('is_active', true)
      .order('is_default', { ascending: false })
      .order('sort_order', { ascending: true });

    if (priceRows && priceRows.length > 0) {
      const requestedDays =
        body.durationDays !== undefined && body.durationDays !== null
          ? Number(body.durationDays)
          : planDefaultDays;
      const exactMatch = priceRows.find(
        (p) => Number(p.duration_days) === requestedDays
      );
      matchedPriceId = String((exactMatch || priceRows[0]).id);
    }

    // 5. Activate stacked add-on or base plan row
    const modeLabel = ASSIGNMENT_MODE_LABELS[assignmentMode];
    const kindTag = isAddon ? 'Stackable Add-On' : 'Base Plan';
    const formattedAdminNotes = [
      `[Manual Assignment · ${kindTag} · ${modeLabel}]`,
      isAddon && stackQuantity > 1 ? `Qty ×${stackQuantity}` : null,
      isCoTermed ? 'Co-Termed with Base Plan' : null,
      paymentReference ? `Payment Ref: ${paymentReference}` : null,
      `Reason: ${reason}`,
      `Assigned by: ${caller.displayName}`,
    ]
      .filter(Boolean)
      .join(' · ');

    const insertPayload: Record<string, unknown> = {
      user_id: targetUserId,
      plan_id: plan.id,
      price_id: matchedPriceId,
      status: targetSubStatus,
      starts_at: nowIso,
      ends_at: endsAtIso,
      expires_at: endsAtIso,
      entitlements_snapshot: plan.entitlements ?? {},
      custom_overrides: {},
      admin_notes: formattedAdminNotes,
      updated_by: caller.userId,
    };

    if (isAddon) {
      insertPayload.stack_quantity = stackQuantity;
      if (parentSubscriptionId) {
        insertPayload.parent_subscription_id = parentSubscriptionId;
      }
      if (boundListingId) {
        insertPayload.listing_id = boundListingId;
      }
    }

    const { data: insertedSub, error: insertErr } = await supabaseAdmin
      .from('user_subscriptions')
      .insert(insertPayload)
      .select(
        'id, user_id, plan_id, status, starts_at, ends_at, expires_at, parent_subscription_id, stack_quantity, listing_id'
      )
      .single();

    if (insertErr || !insertedSub?.id) {
      return NextResponse.json(
        {
          error:
            insertErr?.message || 'Failed to activate customer subscription.',
        },
        { status: 500 }
      );
    }

    const activeSub = {
      id: String(insertedSub.id),
      user_id: String(insertedSub.user_id),
      plan_id: String(insertedSub.plan_id),
      status: String(insertedSub.status),
      starts_at: String(insertedSub.starts_at || nowIso),
      ends_at: String(insertedSub.ends_at || endsAtIso),
      expires_at: String(insertedSub.expires_at || endsAtIso),
      parent_subscription_id: insertedSub.parent_subscription_id
        ? String(insertedSub.parent_subscription_id)
        : null,
      stack_quantity: Number(insertedSub.stack_quantity ?? stackQuantity),
      listing_id: insertedSub.listing_id
        ? String(insertedSub.listing_id)
        : null,
    };

    // 5b. Reconcile any earlier open/unverified payment_intents and pending user_subscriptions
    //     for this same (targetUserId, plan.id) so stale pending rows never linger.
    let reconciledIntentIds: string[] = [];
    try {
      const { data: samePlanSubs } = await supabaseAdmin
        .from('user_subscriptions')
        .select('id, status')
        .eq('user_id', targetUserId)
        .eq('plan_id', plan.id)
        .neq('id', activeSub.id);

      const samePlanSubIds = new Set<string>();
      const pendingSamePlanSubIds: string[] = [];
      for (const s of samePlanSubs ?? []) {
        const sid = String(s.id || '');
        if (!sid) continue;
        samePlanSubIds.add(sid);
        const st = String(s.status || '').trim().toLowerCase();
        if (
          st === 'pending' ||
          st === 'pending_payment' ||
          st === 'pending_verification'
        ) {
          pendingSamePlanSubIds.push(sid);
        }
      }

      if (pendingSamePlanSubIds.length > 0) {
        await supabaseAdmin
          .from('user_subscriptions')
          .update({
            status: 'cancelled',
            admin_notes: `Superseded on ${nowIso.slice(0, 10)} by active subscription (${planTitle}) assigned by ${caller.displayName}.`,
            updated_by: caller.userId,
            updated_at: nowIso,
          })
          .in('id', pendingSamePlanSubIds);
      }

      const { data: openIntents } = await supabaseAdmin
        .from('payment_intents')
        .select('id, purpose, status, intent_code, upi_utr_ref, reference_id')
        .eq('user_id', targetUserId)
        .in('status', ['awaiting_payment', 'pending_manual']);

      const normPaymentRef = paymentReference.trim().toLowerCase();
      const succeededIds: string[] = [];
      const supersededIds: string[] = [];

      for (const intent of openIntents ?? []) {
        if (!isSubscriptionPaymentPurpose(String(intent.purpose || ''))) {
          continue;
        }
        const refId = String(intent.reference_id || '').trim();
        const matchesPlan =
          refId === String(plan.id) || (refId !== '' && samePlanSubIds.has(refId));
        if (!matchesPlan) continue;

        const intentId = String(intent.id || '');
        if (!intentId) continue;

        const intentCodeNorm = String(intent.intent_code || '')
          .trim()
          .toLowerCase();
        const utrNorm = String(intent.upi_utr_ref || '').trim().toLowerCase();
        if (
          normPaymentRef &&
          (normPaymentRef === intentCodeNorm || normPaymentRef === utrNorm)
        ) {
          succeededIds.push(intentId);
        } else {
          supersededIds.push(intentId);
        }
      }

      if (succeededIds.length > 0) {
        await supabaseAdmin
          .from('payment_intents')
          .update({
            status: 'succeeded',
            verified_by: caller.userId,
            updated_at: nowIso,
          })
          .in('id', succeededIds);
      }
      if (supersededIds.length > 0) {
        await supabaseAdmin
          .from('payment_intents')
          .update({
            status: 'failed',
            refund_notes: `Superseded by active subscription (${planTitle}) assigned on ${nowIso.slice(0, 10)}.`,
            verified_by: caller.userId,
            updated_at: nowIso,
          })
          .in('id', supersededIds);
      }
      reconciledIntentIds = [...succeededIds, ...supersededIds];
    } catch {
      // Non-blocking reconciliation
    }

    // 6. Auto-restore eligible paused storefronts, Real Estate listings, and staff seats
    let restoredAssets: Record<string, unknown> | null = null;
    try {
      const { data: restoreData } = await supabaseAdmin.rpc(
        'restore_owner_plan_assets',
        { p_owner_id: targetUserId }
      );
      if (restoreData && typeof restoreData === 'object') {
        restoredAssets = restoreData as Record<string, unknown>;
      }
    } catch {
      // Non-blocking if helper RPC is unavailable
    }

    // 6b. Optionally ensure matching partner role (Listing Owner / Advertiser) is active
    //     Non-destructive: preserves drivers, admin, super_admin, hub_manager, mediator.
    let ensuredPartnerHat: 'owner' | 'advertiser' | null = null;
    if (!isAddon && ensureMatchingRole) {
      const requiredHat = resolvePlanRequiredPartnerHat({
        id: String(plan.id),
        title: planTitle,
        slug: planSlug,
        is_addon: false,
        plan_scope: typeof plan.plan_scope === 'string' ? plan.plan_scope : null,
        applicable_roles: Array.isArray(plan.applicable_roles)
          ? (plan.applicable_roles as string[])
          : null,
      });

      if (requiredHat === 'owner' || requiredHat === 'advertiser') {
        const appType =
          requiredHat === 'advertiser' ? 'advertiser' : 'business_owner';
        try {
          const { data: existingApproved } = await supabaseAdmin
            .from('partner_applications')
            .select('id')
            .eq('applicant_id', targetUserId)
            .eq('application_type', appType)
            .eq('status', 'approved')
            .limit(1);

          if (!Array.isArray(existingApproved) || existingApproved.length === 0) {
            const candidateHubId =
              targetProfile.default_hub_id &&
              isUuid(String(targetProfile.default_hub_id))
                ? String(targetProfile.default_hub_id)
                : null;
            const resolvedHub = await resolveServiceHubByIdOrDefault(
              supabaseAdmin,
              candidateHubId
            );
            const targetNameForApp =
              String(
                targetProfile.full_name ||
                  targetProfile.username ||
                  targetProfile.email ||
                  'Partner'
              ).trim() || 'Partner';
            const targetPhoneForApp =
              String(targetProfile.phone || '+910000000000').trim() ||
              '+910000000000';

            await supabaseAdmin.from('partner_applications').insert({
              applicant_id: targetUserId,
              hub_id: isUuid(resolvedHub.id) ? resolvedHub.id : null,
              application_type: appType,
              status: 'approved',
              full_name: targetNameForApp,
              phone: targetPhoneForApp,
              whatsapp_number: targetPhoneForApp,
              preferred_contact: 'whatsapp',
              locality: targetProfile.preferred_locality
                ? String(targetProfile.preferred_locality)
                : null,
              business_name:
                appType === 'business_owner'
                  ? `${targetNameForApp}'s Business`
                  : null,
              business_vertical: appType === 'business_owner' ? 'general' : null,
              organization_name:
                appType === 'advertiser' ? targetNameForApp : null,
              registration_fee_inr: 0,
              fee_acknowledged: true,
              kyc_documents: [],
              reviewer_notes: `Auto-activated on Base Plan assignment (${planTitle}) by ${caller.displayName}`,
              reviewed_at: nowIso,
            });
          }

          const currentProfileRole = String(targetProfile.role || '')
            .trim()
            .toLowerCase();
          if (
            currentProfileRole === '' ||
            currentProfileRole === 'visitor' ||
            currentProfileRole === 'customer' ||
            currentProfileRole === 'user'
          ) {
            await supabaseAdmin
              .from('profiles')
              .update({
                role: requiredHat,
                updated_at: nowIso,
              })
              .eq('id', targetUserId);
          }

          ensuredPartnerHat = requiredHat;
        } catch {
          // Non-blocking if partner_applications insert encounters a schema difference
        }
      }
    }

    // 7. Write immutable audit entry to public.audit_logs (13-column live contract)
    const targetDisplayName =
      String(targetProfile.full_name || '').trim() ||
      String(targetProfile.username || '').trim() ||
      String(targetProfile.email || '').trim() ||
      targetUserId.slice(0, 8);

    const finalEndsAt = new Date(activeSub.ends_at);
    const formattedExpiry = finalEndsAt.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    const qtySuffix =
      isAddon && stackQuantity > 1 ? ` ×${stackQuantity}` : '';
    const detailsText = `Assigned ${kindTag} "${planTitle}${qtySuffix}" (${modeLabel}, valid until ${formattedExpiry}) to ${targetDisplayName}.${
      paymentReference ? ` Ref: ${paymentReference}.` : ''
    } Reason: ${reason}`;

    const auditMetadata = {
      target_user_id: targetUserId,
      target_user_name: targetDisplayName,
      target_user_email: targetProfile.email
        ? String(targetProfile.email)
        : null,
      subscription_id: activeSub.id,
      parent_subscription_id: activeSub.parent_subscription_id,
      stack_quantity: activeSub.stack_quantity,
      listing_id: activeSub.listing_id,
      co_termed: isCoTermed,
      plan_kind: planKind,
      is_addon: isAddon,
      stack_action: stackAction,
      preserved_active_addons_count: priorAddonSubs.length,
      previous_plan: previousPlanSummary,
      new_plan: {
        id: String(plan.id),
        title: planTitle,
        slug: planSlug,
        is_addon: isAddon,
      },
      starts_at: activeSub.starts_at,
      ends_at: activeSub.ends_at,
      duration_label: durationLabel,
      assignment_mode: assignmentMode,
      assignment_mode_label: modeLabel,
      payment_reference: paymentReference || null,
      reconciled_payment_intent_ids: reconciledIntentIds,
      reason,
      restored_assets: restoredAssets,
      ensured_partner_hat: ensuredPartnerHat,
      workspace: 'super_admin',
      target_name: targetDisplayName,
      details: detailsText,
    };

    let auditLogId: string | null = null;
    const { data: auditRow, error: auditErr } = await supabaseAdmin
      .from('audit_logs')
      .insert({
        actor_id: caller.userId,
        actor_name: caller.displayName,
        actor_role: 'super_admin',
        workspace: 'super_admin',
        action: isAddon
          ? 'manual_addon_attached'
          : 'manual_subscription_assigned',
        target_id: targetUserId,
        target_name: targetDisplayName,
        details: detailsText,
        target_table: 'user_subscriptions',
        metadata: auditMetadata,
        created_at: nowIso,
      })
      .select('id')
      .single();

    if (!auditErr && auditRow?.id) {
      auditLogId = String(auditRow.id);
    }

    // 8. Insert confirmation notification for the target user
    const targetRoleScope = mapRoleScope(String(targetProfile.role || 'owner'));
    const notifTitle = isAddon
      ? `Add-On Activated: ${planTitle}${qtySuffix}`
      : `Subscription Activated: ${planTitle}`;
    const notifMessage = isAddon
      ? `Your ${planTitle}${qtySuffix} add-on is now active on your account until ${formattedExpiry} (${modeLabel}). Your current plan remains untouched.`
      : `Your ${planTitle} plan is now active until ${formattedExpiry} (${modeLabel}). All included features and active add-ons are live.`;

    const { error: notifErr } = await supabaseAdmin
      .from('notifications')
      .insert({
        user_id: targetUserId,
        recipient_id: targetUserId,
        recipient_role: targetRoleScope === 'super_admin' ? 'admin' : 'owner',
        title: notifTitle,
        message: notifMessage,
        type: 'subscription',
        category: 'billing_trials',
        priority: 'high',
        role_scope: targetRoleScope,
        is_read: false,
        read: false,
        action_url: '/workspace',
        metadata: {
          subscription_id: activeSub.id,
          parent_subscription_id: activeSub.parent_subscription_id,
          stack_quantity: activeSub.stack_quantity,
          listing_id: activeSub.listing_id,
          plan_id: String(plan.id),
          plan_title: planTitle,
          plan_kind: planKind,
          is_addon: isAddon,
          stack_action: stackAction,
          ends_at: activeSub.ends_at,
          assignment_mode: assignmentMode,
        },
        created_at: nowIso,
      });

    if (notifErr) {
      await supabaseAdmin.from('notifications').insert({
        user_id: targetUserId,
        title: notifTitle,
        message: notifMessage,
        type: 'subscription',
        category: 'billing_trials',
        priority: 'high',
        role_scope: targetRoleScope,
        is_read: false,
        action_url: '/workspace',
        metadata: {
          subscription_id: activeSub.id,
          plan_id: String(plan.id),
          plan_title: planTitle,
          is_addon: isAddon,
          ends_at: activeSub.ends_at,
        },
        created_at: nowIso,
      });
    }

    return NextResponse.json(
      {
        ok: true,
        subscription: {
          id: activeSub.id,
          user_id: targetUserId,
          plan_id: String(plan.id),
          plan_title: planTitle,
          plan_kind: planKind,
          is_addon: isAddon,
          status: activeSub.status,
          starts_at: activeSub.starts_at,
          ends_at: activeSub.ends_at,
          parent_subscription_id: activeSub.parent_subscription_id,
          stack_quantity: activeSub.stack_quantity,
          listing_id: activeSub.listing_id,
        },
        auditLogId,
        planTitle,
        planKind,
        isAddon,
        stackAction,
        restoredAssets,
        ensuredPartnerHat,
        endsAt: activeSub.ends_at,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store, max-age=0',
        },
      }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Unexpected error while assigning subscription.',
      },
      { status: 500 }
    );
  }
}
