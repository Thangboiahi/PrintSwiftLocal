import { NextRequest, NextResponse } from 'next/server';
import { getServerSessionContext } from '@/lib/auth-server';
import { isVerifiedSuperAdmin } from '@/lib/auth/super-admin';
import { isUuid } from '@/lib/payments/types';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';

export const dynamic = 'force-dynamic';

type AssignmentMode = 'comp_grant' | 'offline_upi_cash' | 'partner_trial';

const VALID_ASSIGNMENT_MODES = new Set<AssignmentMode>([
  'comp_grant',
  'offline_upi_cash',
  'partner_trial',
]);

const ASSIGNMENT_MODE_LABELS: Record<AssignmentMode, string> = {
  comp_grant: 'Comp / Free Grant',
  offline_upi_cash: 'Offline Cash / UPI',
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
): { ok: true; endsAt: Date; durationLabel: string } | { ok: false; error: string } {
  const now = new Date();
  const maxFutureMs = now.getTime() + 10 * 365 * 24 * 60 * 60 * 1000;

  if (typeof customEndsAtRaw === 'string' && customEndsAtRaw.trim().length > 0) {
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
  if (durationDaysRaw !== undefined && durationDaysRaw !== null && durationDaysRaw !== '') {
    const num = Number(durationDaysRaw);
    if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1 || num > 3650) {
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
    const assignmentMode = String(body.assignmentMode || '').trim() as AssignmentMode;
    const paymentReference = String(body.paymentReference || '').trim().slice(0, 120);
    const reason = String(body.reason || '').trim();

    if (!isUuid(targetUserId)) {
      return NextResponse.json(
        { error: 'A valid targetUserId (UUID) is required.' },
        { status: 400 }
      );
    }

    if (!isUuid(planId)) {
      return NextResponse.json(
        { error: 'A valid planId (UUID) is required.' },
        { status: 400 }
      );
    }

    if (!VALID_ASSIGNMENT_MODES.has(assignmentMode)) {
      return NextResponse.json(
        {
          error:
            'assignmentMode must be one of comp_grant, offline_upi_cash, or partner_trial.',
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
      .select('id, full_name, username, email, role')
      .eq('id', targetUserId)
      .maybeSingle();

    if (targetErr || !targetProfile?.id) {
      return NextResponse.json(
        { error: 'Target user account was not found.' },
        { status: 404 }
      );
    }

    // 2. Verify plan exists in live subscription_plans (including is_addon flag)
    const { data: plan, error: planErr } = await supabaseAdmin
      .from('subscription_plans')
      .select('id, slug, title, name, duration_days, price_inr, entitlements, is_active, is_addon')
      .eq('id', planId)
      .maybeSingle();

    if (planErr || !plan?.id) {
      return NextResponse.json(
        { error: 'Selected subscription plan does not exist.' },
        { status: 404 }
      );
    }

    const planTitle =
      String(plan.title || plan.name || 'Subscription Plan').trim();
    const planSlug = String(plan.slug || '').trim() || null;
    const planDefaultDays = Number(plan.duration_days ?? 30);
    const isAddon = plan.is_addon === true;
    const planKind: 'addon' | 'base_plan' = isAddon ? 'addon' : 'base_plan';

    const parsedDate = parseTargetEndDate(
      body.customEndsAt,
      body.durationDays,
      planDefaultDays
    );
    if (!parsedDate.ok) {
      return NextResponse.json({ error: parsedDate.error }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    const endsAtIso = parsedDate.endsAt.toISOString();

    // 3. Inspect existing active/trialing/pending subscriptions with plan metadata
    const { data: priorSubs } = await supabaseAdmin
      .from('user_subscriptions')
      .select('id, plan_id, status, starts_at, ends_at, expires_at')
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

    const priorPlanMeta = new Map<string, { title: string | null; is_addon: boolean }>();
    if (priorPlanIds.length > 0) {
      const { data: priorPlanRows } = await supabaseAdmin
        .from('subscription_plans')
        .select('id, title, name, is_addon')
        .in('id', priorPlanIds);

      for (const row of priorPlanRows ?? []) {
        priorPlanMeta.set(String(row.id), {
          title: String(row.title || row.name || '').trim() || null,
          is_addon: row.is_addon === true,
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

    // Determine whether this Add-On grants additive numeric slots (can hold multiple rows)
    // vs. a boolean feature unlock (extend existing active row cleanly if already active).
    const entObj =
      plan.entitlements && typeof plan.entitlements === 'object'
        ? (plan.entitlements as Record<string, unknown>)
        : {};
    const staffingEnt =
      entObj.staffing && typeof entObj.staffing === 'object'
        ? (entObj.staffing as Record<string, unknown>)
        : {};
    const isAdditiveNumericAddon =
      isAddon &&
      (Number(entObj.max_listings ?? 0) > 0 ||
        Number(entObj.max_real_estate_listings ?? 0) > 0 ||
        Number(entObj.max_marketplace_items ?? 0) > 0 ||
        Number(entObj.max_gallery_photos ?? 0) > 0 ||
        Number(staffingEnt.max_staff ?? 0) > 0);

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
        plan_id: latestPriorBase.plan_id ? String(latestPriorBase.plan_id) : null,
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
          admin_notes: `Superseded on ${nowIso.slice(0, 10)} by Super Admin manual Base Plan assignment (${planTitle}). Active Add-Ons preserved.`,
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

    // 5. Activate or extend the subscription atomically
    const modeLabel = ASSIGNMENT_MODE_LABELS[assignmentMode];
    const kindTag = isAddon ? 'Stackable Add-On' : 'Base Plan';
    const formattedAdminNotes = [
      `[Manual Assignment · ${kindTag} · ${modeLabel}]`,
      paymentReference ? `Ref/UTR: ${paymentReference}` : null,
      `Reason: ${reason}`,
      `Assigned by: ${caller.displayName}`,
    ]
      .filter(Boolean)
      .join(' · ');

    // For non-numeric boolean Add-Ons that are already active for this user, extend expiry cleanly
    const existingSameAddon =
      isAddon && !isAdditiveNumericAddon
        ? priorAddonSubs.find((s) => {
            if (String(s.plan_id) !== String(plan.id)) return false;
            if (s.status !== 'active' && s.status !== 'trialing') return false;
            const rawEnd = s.ends_at ?? s.expires_at;
            if (!rawEnd) return true;
            return Date.parse(String(rawEnd)) > Date.now();
          })
        : undefined;

    let activeSub: {
      id: string;
      user_id: string;
      plan_id: string;
      status: string;
      starts_at: string;
      ends_at: string;
      expires_at: string;
    } | null = null;

    if (existingSameAddon) {
      const prevEndRaw = existingSameAddon.ends_at ?? existingSameAddon.expires_at;
      const prevEndMs = prevEndRaw ? Date.parse(String(prevEndRaw)) : Number.NaN;
      const effectiveEndsAtIso =
        Number.isFinite(prevEndMs) && prevEndMs > parsedDate.endsAt.getTime()
          ? new Date(prevEndMs).toISOString()
          : endsAtIso;

      previousPlanSummary = {
        subscription_id: String(existingSameAddon.id),
        plan_id: String(plan.id),
        plan_title: planTitle,
        status: String(existingSameAddon.status || 'active'),
        ends_at: prevEndRaw ? String(prevEndRaw) : null,
      };

      const { data: updatedSub, error: updateErr } = await supabaseAdmin
        .from('user_subscriptions')
        .update({
          status: 'active',
          ends_at: effectiveEndsAtIso,
          expires_at: effectiveEndsAtIso,
          entitlements_snapshot: plan.entitlements ?? {},
          admin_notes: formattedAdminNotes,
          updated_by: caller.userId,
          updated_at: nowIso,
        })
        .eq('id', existingSameAddon.id)
        .select('id, user_id, plan_id, status, starts_at, ends_at, expires_at')
        .single();

      if (updateErr || !updatedSub?.id) {
        return NextResponse.json(
          {
            error:
              updateErr?.message || 'Failed to extend active add-on subscription.',
          },
          { status: 500 }
        );
      }

      activeSub = {
        id: String(updatedSub.id),
        user_id: String(updatedSub.user_id),
        plan_id: String(updatedSub.plan_id),
        status: String(updatedSub.status),
        starts_at: String(updatedSub.starts_at || nowIso),
        ends_at: String(updatedSub.ends_at || effectiveEndsAtIso),
        expires_at: String(updatedSub.expires_at || effectiveEndsAtIso),
      };
      stackAction = 'extended_addon';
    } else {
      const { data: insertedSub, error: insertErr } = await supabaseAdmin
        .from('user_subscriptions')
        .insert({
          user_id: targetUserId,
          plan_id: plan.id,
          price_id: matchedPriceId,
          status: 'active',
          starts_at: nowIso,
          ends_at: endsAtIso,
          expires_at: endsAtIso,
          entitlements_snapshot: plan.entitlements ?? {},
          custom_overrides: {},
          admin_notes: formattedAdminNotes,
          updated_by: caller.userId,
        })
        .select('id, user_id, plan_id, status, starts_at, ends_at, expires_at')
        .single();

      if (insertErr || !insertedSub?.id) {
        return NextResponse.json(
          {
            error:
              insertErr?.message || 'Failed to activate user subscription.',
          },
          { status: 500 }
        );
      }

      activeSub = {
        id: String(insertedSub.id),
        user_id: String(insertedSub.user_id),
        plan_id: String(insertedSub.plan_id),
        status: String(insertedSub.status),
        starts_at: String(insertedSub.starts_at || nowIso),
        ends_at: String(insertedSub.ends_at || endsAtIso),
        expires_at: String(insertedSub.expires_at || endsAtIso),
      };
    }

    // 6. Auto-restore eligible plan_paused storefronts, Real Estate listings, and
    //    paused_plan_expired staff seats up to the owner's new effective entitlements.
    //    Note: listings.paid_until is intentionally left untouched so Pay-Per passes
    //    stay strictly distinct from subscription-backed listings.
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
      // Non-blocking if migration has not been applied to target DB yet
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

    const detailsText = `Assigned ${kindTag} "${planTitle}" (${modeLabel}, valid until ${formattedExpiry}) to ${targetDisplayName}.${
      paymentReference ? ` Ref: ${paymentReference}.` : ''
    } Reason: ${reason}`;

    const auditMetadata = {
      target_user_id: targetUserId,
      target_user_name: targetDisplayName,
      target_user_email: targetProfile.email ? String(targetProfile.email) : null,
      subscription_id: activeSub.id,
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
      duration_label: parsedDate.durationLabel,
      assignment_mode: assignmentMode,
      assignment_mode_label: modeLabel,
      payment_reference: paymentReference || null,
      reason,
      restored_assets: restoredAssets,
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
        action: 'manual_subscription_assigned',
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
      ? `Add-On Activated: ${planTitle}`
      : `Subscription Activated: ${planTitle}`;
    const notifMessage = isAddon
      ? `Your ${planTitle} add-on is now stacked onto your account until ${formattedExpiry} (${modeLabel}). Your current Base Plan remains intact.`
      : `Your ${planTitle} Base Plan is now active until ${formattedExpiry} (${modeLabel}). All included workspace modules and any active Add-Ons are live.`;

    const { error: notifErr } = await supabaseAdmin.from('notifications').insert({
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
          plan_kind: planKind,
          is_addon: isAddon,
          stack_action: stackAction,
          ends_at: activeSub.ends_at,
          assignment_mode: assignmentMode,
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
          status: 'active',
          starts_at: activeSub.starts_at,
          ends_at: activeSub.ends_at,
        },
        auditLogId,
        planTitle,
        planKind,
        isAddon,
        stackAction,
        restoredAssets,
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
