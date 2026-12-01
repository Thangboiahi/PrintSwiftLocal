'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowUpRight,
  Car,
  CheckCircle2,
  CreditCard,
  Crown,
  ExternalLink,
  Loader2,
  MapPin,
  Megaphone,
  Package,
  Send,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import { PayPerCheckoutModal } from '@/components/monetization/PayPerCheckoutModal';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { useAuth } from '@/lib/auth';
import { isVerifiedSuperAdmin } from '@/lib/auth/super-admin';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export type ShareableBulletinEntityType = 'listing' | 'product' | 'vehicle';

export interface ShareToBulletinEntity {
  entityType: ShareableBulletinEntityType;
  entityId: string;
  listingId?: string | null;
  hubId?: string | null;
  localityId?: string | null;
  localityName?: string | null;
  title: string;
  subtitle?: string | null;
  priceLabel?: string | null;
  categoryLabel?: string | null;
  imageUrl?: string | null;
  url: string;
}

export type ShareToBulletinEntityPayload = ShareToBulletinEntity;

export interface ShareToBulletinModalProps {
  isOpen: boolean;
  onClose: () => void;
  entity: ShareToBulletinEntity | null;
  onPublished?: (bulletinId: string) => void;
}

interface QuotaCheckState {
  loading: boolean;
  planName: string;
  canPostBulletin: boolean;
  monthlyLimit: number;
  usedThisMonth: number;
  remainingQuota: number;
  unusedPassId: string | null;
  isSuperAdmin: boolean;
}

function parseMonthlyLimitFromPlan(plan: Record<string, unknown> | null): number {
  if (!plan) return 0;
  const direct = Number(plan.monthly_bulletin_posts ?? 0);
  if (Number.isFinite(direct) && direct > 0) return direct;

  const ent =
    plan.entitlements && typeof plan.entitlements === 'object'
      ? (plan.entitlements as Record<string, unknown>)
      : null;
  const bulletinsEnt =
    ent?.bulletins && typeof ent.bulletins === 'object'
      ? (ent.bulletins as Record<string, unknown>)
      : null;
  const entLimit = Number(bulletinsEnt?.limit ?? 0);
  if (Number.isFinite(entLimit) && entLimit > 0) return entLimit;

  const legacyMax = Number(plan.max_monthly_posts ?? 0);
  if (Number.isFinite(legacyMax) && legacyMax > 0) return legacyMax;

  return 0;
}

export function ShareToBulletinModal({
  isOpen,
  onClose,
  entity,
  onPublished,
}: ShareToBulletinModalProps) {
  const isHydrated = useHydrated();
  const { user, role, fullName } = useAuth();
  const { config } = useAppConfig();
  const toastNotice = useToastNotice();

  useModalLock(isOpen, onClose);

  const [headline, setHeadline] = useState('');
  const [pitch, setPitch] = useState('');
  const [localityId, setLocalityId] = useState('');
  const [localityName, setLocalityName] = useState('');
  const [isPublishing, setIsPublishing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [payPerTarget, setPayPerTarget] = useState<{
    id: string;
    title: string;
  } | null>(null);

  const [quota, setQuota] = useState<QuotaCheckState>({
    loading: true,
    planName: 'Free Default Tier',
    canPostBulletin: true,
    monthlyLimit: 0,
    usedThisMonth: 0,
    remainingQuota: 0,
    unusedPassId: null,
    isSuperAdmin: false,
  });

  // Pre-populate default headline & pitch when modal opens for an entity
  useEffect(() => {
    if (!isOpen || !entity) return;
    const prefix =
      entity.entityType === 'product'
        ? 'Featured Item'
        : entity.entityType === 'vehicle'
          ? 'Scheduled Route'
          : 'Now on DD oodle';
    const priceSuffix = entity.priceLabel ? ` — ${entity.priceLabel}` : '';
    setHeadline(`${prefix}: ${entity.title}${priceSuffix}`.slice(0, 110));
    setPitch(
      [
        entity.subtitle ||
          `Check out ${entity.title}${entity.localityName ? ` in ${entity.localityName}` : ''}.`,
        entity.categoryLabel ? `Category: ${entity.categoryLabel}` : null,
      ]
        .filter(Boolean)
        .join('\n')
    );
    setLocalityId(entity.localityId || '');
    setLocalityName(entity.localityName || '');
    setErrorMsg(null);
  }, [isOpen, entity]);

  const userId = user?.id ?? null;
  const userEmail = user?.email ?? null;
  const userRole = role ?? null;
  const authorDisplayName =
    fullName ||
    (typeof user?.user_metadata?.full_name === 'string' &&
      user.user_metadata.full_name.trim()) ||
    (userEmail ? userEmail.split('@')[0] : null) ||
    'Verified Partner';

  const loadQuotaState = useCallback(async () => {
    if (!isOpen) return;
    if (!userId || !isSupabaseConfigured()) {
      setQuota({
        loading: false,
        planName: 'Guest',
        canPostBulletin: false,
        monthlyLimit: 0,
        usedThisMonth: 0,
        remainingQuota: 0,
        unusedPassId: null,
        isSuperAdmin: false,
      });
      return;
    }

    const superAdmin =
      userRole === 'super_admin' ||
      isVerifiedSuperAdmin(userEmail, userRole);

    setQuota((prev) => ({ ...prev, loading: true, isSuperAdmin: superAdmin }));

    try {
      const nowIso = new Date().toISOString();
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      const monthStartIso = monthStart.toISOString();

      const fetchSubWithFallback = async (includeGateFlag: boolean) => {
        const userSubPromise = includeGateFlag
          ? supabase
              .from('user_subscriptions')
              .select(
                'id, status, expires_at, plan:subscription_plans(id, name, slug, is_default_free, monthly_bulletin_posts, max_monthly_posts, can_post_bulletin, entitlements)'
              )
              .eq('user_id', userId)
              .in('status', ['active', 'trialing'])
              .gt('expires_at', nowIso)
              .order('expires_at', { ascending: false })
              .limit(1)
              .maybeSingle()
          : supabase
              .from('user_subscriptions')
              .select(
                'id, status, expires_at, plan:subscription_plans(id, name, slug, is_default_free, monthly_bulletin_posts, max_monthly_posts, entitlements)'
              )
              .eq('user_id', userId)
              .in('status', ['active', 'trialing'])
              .gt('expires_at', nowIso)
              .order('expires_at', { ascending: false })
              .limit(1)
              .maybeSingle();

        const advSubPromise = includeGateFlag
          ? supabase
              .from('advertiser_subscriptions')
              .select(
                'id, status, current_period_end, posts_used_this_period, plan:subscription_plans(id, name, slug, is_default_free, monthly_bulletin_posts, max_monthly_posts, can_post_bulletin, entitlements)'
              )
              .eq('user_id', userId)
              .eq('status', 'active')
              .gt('current_period_end', nowIso)
              .order('current_period_end', { ascending: false })
              .limit(1)
              .maybeSingle()
          : supabase
              .from('advertiser_subscriptions')
              .select(
                'id, status, current_period_end, posts_used_this_period, plan:subscription_plans(id, name, slug, is_default_free, monthly_bulletin_posts, max_monthly_posts, entitlements)'
              )
              .eq('user_id', userId)
              .eq('status', 'active')
              .gt('current_period_end', nowIso)
              .order('current_period_end', { ascending: false })
              .limit(1)
              .maybeSingle();

        const freePlanPromise = includeGateFlag
          ? supabase
              .from('subscription_plans')
              .select(
                'id, name, slug, is_default_free, monthly_bulletin_posts, max_monthly_posts, can_post_bulletin, entitlements'
              )
              .eq('is_default_free', true)
              .limit(1)
              .maybeSingle()
          : supabase
              .from('subscription_plans')
              .select(
                'id, name, slug, is_default_free, monthly_bulletin_posts, max_monthly_posts, entitlements'
              )
              .eq('is_default_free', true)
              .limit(1)
              .maybeSingle();

        return Promise.all([userSubPromise, advSubPromise, freePlanPromise]);
      };

      let [userSubRes, advSubRes, freePlanRes] =
        await fetchSubWithFallback(true);
      if (
        (userSubRes.error && /can_post_bulletin/i.test(userSubRes.error.message)) ||
        (advSubRes.error && /can_post_bulletin/i.test(advSubRes.error.message)) ||
        (freePlanRes.error && /can_post_bulletin/i.test(freePlanRes.error.message))
      ) {
        [userSubRes, advSubRes, freePlanRes] =
          await fetchSubWithFallback(false);
      }

      const [postsCountRes, passRes] = await Promise.all([
        supabase
          .from('bulletins')
          .select('id', { count: 'exact', head: true })
          .eq('author_id', userId)
          .gte('created_at', monthStartIso),
        supabase
          .from('bulletin_post_passes')
          .select('id, status')
          .eq('user_id', userId)
          .eq('status', 'active')
          .is('used_bulletin_id', null)
          .order('created_at', { ascending: true })
          .limit(1)
          .maybeSingle(),
      ]);

      const unwrapPlan = (rawPlan: unknown): Record<string, unknown> | null => {
        if (!rawPlan) return null;
        if (Array.isArray(rawPlan)) {
          return rawPlan[0] && typeof rawPlan[0] === 'object'
            ? (rawPlan[0] as Record<string, unknown>)
            : null;
        }
        return typeof rawPlan === 'object'
          ? (rawPlan as Record<string, unknown>)
          : null;
      };

      const activeUserPlan = unwrapPlan(userSubRes.data?.plan);
      const activeAdvPlan = unwrapPlan(advSubRes.data?.plan);
      const fallbackFreePlan = unwrapPlan(freePlanRes.data);

      const resolvedPlan =
        activeUserPlan || activeAdvPlan || fallbackFreePlan || null;

      const planName = String(
        resolvedPlan?.name ||
          (superAdmin ? 'Superadmin Unlimited' : 'Free Default Tier')
      );

      const hasExplicitBoolGate =
        typeof resolvedPlan?.can_post_bulletin === 'boolean';
      const canPostBulletin = superAdmin
        ? true
        : hasExplicitBoolGate
          ? Boolean(resolvedPlan?.can_post_bulletin)
          : parseMonthlyLimitFromPlan(resolvedPlan) > 0;

      const rawMonthlyLimit = Math.max(
        parseMonthlyLimitFromPlan(activeUserPlan),
        parseMonthlyLimitFromPlan(activeAdvPlan),
        parseMonthlyLimitFromPlan(fallbackFreePlan)
      );
      const monthlyLimit = superAdmin
        ? 999
        : canPostBulletin
          ? rawMonthlyLimit
          : 0;

      const usedThisMonth = Math.max(
        0,
        Number(postsCountRes.count ?? advSubRes.data?.posts_used_this_period ?? 0)
      );
      const remainingQuota = superAdmin
        ? 999
        : canPostBulletin
          ? Math.max(0, monthlyLimit - usedThisMonth)
          : 0;

      setQuota({
        loading: false,
        planName,
        canPostBulletin,
        monthlyLimit,
        usedThisMonth,
        remainingQuota,
        unusedPassId: passRes.data?.id ? String(passRes.data.id) : null,
        isSuperAdmin: superAdmin,
      });
    } catch {
      setQuota((prev) => ({
        ...prev,
        loading: false,
        canPostBulletin: superAdmin,
        isSuperAdmin: superAdmin,
        remainingQuota: superAdmin ? 999 : 0,
      }));
    }
  }, [isOpen, userEmail, userId, userRole]);

  useEffect(() => {
    if (isOpen) {
      void loadQuotaState();
    }
  }, [isOpen, loadQuotaState]);

  const canPublishDirectly =
    quota.isSuperAdmin ||
    (quota.canPostBulletin && quota.remainingQuota > 0) ||
    Boolean(quota.unusedPassId);

  const entityCtaLabel = useMemo(() => {
    if (!entity) return 'View Details';
    if (entity.entityType === 'product') return 'View Product →';
    if (entity.entityType === 'vehicle') return 'View Vehicle →';
    return 'View Listing →';
  }, [entity]);

  const insertBulletinRow = async (mode: 'quota' | 'pay_per') => {
    if (!entity) return;
    if (!user?.id) {
      setErrorMsg('Please sign in to post to the Community Bulletin.');
      return;
    }
    const cleanTitle = headline.trim();
    if (cleanTitle.length < 4) {
      setErrorMsg('Please enter a short headline (at least 4 characters).');
      return;
    }

    setIsPublishing(true);
    setErrorMsg(null);

    try {
      const activeHub = config.activeHub;
      const resolvedHubId =
        entity.hubId ||
        (activeHub?.id && !activeHub.id.startsWith('default-')
          ? activeHub.id
          : null);

      const expiresIso = new Date(
        Date.now() + 14 * 24 * 60 * 60 * 1000
      ).toISOString();

      const resolvedListingId =
        entity.entityType === 'listing'
          ? entity.entityId
          : entity.listingId || null;
      const resolvedProductId =
        entity.entityType === 'product' ? entity.entityId : null;

      const bodyLines = [
        pitch.trim() || entity.subtitle || entity.title,
        entity.priceLabel ? `Price: ${entity.priceLabel}` : null,
        entity.categoryLabel ? `Category: ${entity.categoryLabel}` : null,
        `${entityCtaLabel.replace(' →', '')}: ${entity.url}`,
      ].filter(Boolean);

      const payload: Record<string, unknown> = {
        title: cleanTitle,
        content: bodyLines.join('\n'),
        category: entity.entityType === 'product' ? 'Offers' : 'Announcements',
        author_name: authorDisplayName,
        author_id: user.id,
        image_url: entity.imageUrl || null,
        hub_id: resolvedHubId,
        location:
          localityName ||
          entity.localityName ||
          activeHub?.name ||
          'Churachandpur',
        locality_id: localityId || entity.localityId || null,
        linked_entity_type: entity.entityType,
        linked_listing_id: resolvedListingId,
        linked_product_id: resolvedProductId,
        linked_url: entity.url,
        is_pinned: false,
        is_verified: mode === 'quota',
        status: mode === 'quota' ? 'published' : 'pending',
        expires_at: expiresIso,
        ...(mode === 'quota' ? { paid_until: expiresIso } : {}),
      };

      let { data: inserted, error: insertError } = await supabase
        .from('bulletins')
        .insert(payload)
        .select('id, title')
        .single();

      if (
        insertError &&
        /(linked_entity_type|linked_product_id|linked_url|locality_id)/i.test(
          insertError.message
        )
      ) {
        delete payload.linked_entity_type;
        delete payload.linked_product_id;
        delete payload.linked_url;
        delete payload.locality_id;
        const retry = await supabase
          .from('bulletins')
          .insert(payload)
          .select('id, title')
          .single();
        inserted = retry.data;
        insertError = retry.error;
      }

      if (insertError || !inserted?.id) {
        throw new Error(
          insertError?.message || 'Could not create Community Bulletin post.'
        );
      }

      const newBulletinId = String(inserted.id);

      // If quota was 0 and an unused pass was redeemed, mark pass consumed
      if (
        mode === 'quota' &&
        !quota.isSuperAdmin &&
        quota.remainingQuota <= 0 &&
        quota.unusedPassId
      ) {
        await supabase
          .from('bulletin_post_passes')
          .update({
            status: 'consumed',
            used_bulletin_id: newBulletinId,
          })
          .eq('id', quota.unusedPassId);
      }

      if (mode === 'pay_per') {
        setPayPerTarget({
          id: newBulletinId,
          title: cleanTitle,
        });
        return;
      }

      toastNotice({
        type: 'success',
        text: `Published "${entity.title}" to the Community Bulletin!`,
      });
      onPublished?.(newBulletinId);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Failed to publish to Community Bulletin.'
      );
    } finally {
      setIsPublishing(false);
    }
  };

  if (!isHydrated || !entity) return null;

  return (
    <>
      {createPortal(
        <AnimatePresence>
          {isOpen && (
            <div
              className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center p-0 sm:p-4"
              role="dialog"
              aria-modal="true"
              aria-label="Post to Community Bulletin"
            >
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={onClose}
                className="fixed inset-0 bg-black/60 backdrop-blur-xs"
              />

              <motion.div
                initial={{ opacity: 0, y: 24, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 24, scale: 0.98 }}
                transition={{ duration: 0.18 }}
                className="relative z-10 flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
              >
                {/* Header */}
                <div className="flex items-center justify-between gap-3 border-b border-[var(--ps-border)] px-5 py-3.5 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
                      <Megaphone className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                        Post to Community Bulletin
                      </h2>
                      <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                        Share with an embedded entity card &amp; direct 1-tap CTA
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close modal"
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
                  {/* Subscription Quota Meter Banner */}
                  <div
                    className={`rounded-xl border p-3 text-xs ${
                      canPublishDirectly
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-950 dark:text-amber-100'
                    }`}
                  >
                    {quota.loading ? (
                      <div className="flex items-center gap-2">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Checking your monthly Bulletin post quota…</span>
                      </div>
                    ) : quota.isSuperAdmin ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-bold">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                          <span>Superadmin Unlimited Bulletin Publishing</span>
                        </span>
                        <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-extrabold uppercase">
                          Unlimited
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-bold">
                            <Crown className="h-3.5 w-3.5" />
                            <span>{quota.planName}</span>
                          </span>
                          <span className="rounded-md border border-current/25 px-2 py-0.5 font-mono text-[10.5px] font-extrabold">
                            {!quota.canPostBulletin && !quota.unusedPassId
                              ? 'Not included in plan'
                              : quota.monthlyLimit > 0
                                ? `${quota.remainingQuota} / ${quota.monthlyLimit} left this month`
                                : quota.unusedPassId
                                  ? '1 Active Pay-Per Pass Ready'
                                  : '0 monthly posts included'}
                          </span>
                        </div>
                        {!quota.canPostBulletin && !quota.unusedPassId && (
                          <p className="text-[11px] leading-snug opacity-90">
                            Community Bulletin posting is turned off for your current plan. Upgrade on{' '}
                            <Link href="/pricing" className="underline font-bold">
                              /pricing
                            </Link>{' '}
                            or use a Pay-Per Bulletin Pass below.
                          </p>
                        )}
                        {quota.monthlyLimit > 0 && (
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                            <div
                              className="h-full rounded-full bg-current transition-all"
                              style={{
                                width: `${Math.min(
                                  100,
                                  Math.round(
                                    (quota.usedThisMonth / Math.max(1, quota.monthlyLimit)) *
                                      100
                                  )
                                )}%`,
                              }}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Attached Entity Rich Preview Card */}
                  <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent)]">
                        {entity.entityType === 'product' ? (
                          <Package className="h-3 w-3" />
                        ) : entity.entityType === 'vehicle' ? (
                          <Car className="h-3 w-3" />
                        ) : (
                          <Store className="h-3 w-3" />
                        )}
                        <span>Attached {entity.entityType} Preview</span>
                      </span>
                      <span className="font-mono text-[10px] text-[var(--ps-text-muted)] truncate max-w-[200px]">
                        {entity.url}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {entity.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={entity.imageUrl}
                            alt={entity.title}
                            className="h-12 w-12 shrink-0 rounded-lg object-cover border border-[var(--ps-border)]"
                          />
                        ) : (
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[var(--ps-accent)]/10 text-[var(--ps-accent)]">
                            {entity.entityType === 'product' ? (
                              <Package className="h-5 w-5" />
                            ) : entity.entityType === 'vehicle' ? (
                              <Car className="h-5 w-5" />
                            ) : (
                              <Store className="h-5 w-5" />
                            )}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                            {entity.title}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--ps-text-muted)]">
                            {entity.priceLabel && (
                              <span className="rounded bg-[var(--ps-accent)]/12 px-1.5 py-0.2 font-bold text-[var(--ps-accent)]">
                                {entity.priceLabel}
                              </span>
                            )}
                            {entity.categoryLabel && (
                              <span className="truncate">{entity.categoryLabel}</span>
                            )}
                            {(localityName || entity.localityName) && (
                              <span className="inline-flex items-center gap-0.5 truncate">
                                <MapPin className="h-2.5 w-2.5" />
                                {localityName || entity.localityName}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 py-1.5 text-[10.5px] font-bold text-[var(--ps-accent-fg)]">
                        <span>{entityCtaLabel}</span>
                      </span>
                    </div>
                  </div>

                  {/* Editable Headline & Short Pitch */}
                  <div className="space-y-3">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                        Bulletin Headline *
                      </label>
                      <input
                        type="text"
                        value={headline}
                        onChange={(e) => setHeadline(e.target.value)}
                        placeholder="Short attention-grabbing headline…"
                        className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                        Short Pitch / Details
                      </label>
                      <textarea
                        rows={3}
                        value={pitch}
                        onChange={(e) => setPitch(e.target.value)}
                        placeholder="Add a brief highlight, timing, or offer note…"
                        className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                        Locality / Veng Tag (2-Level Hierarchy)
                      </label>
                      <LocalityTreeSelect
                        value={localityId}
                        valueMode="id"
                        includeAllOption
                        allOptionValue=""
                        allOptionLabel="All Hub Localities"
                        placeholder="Select locality or veng…"
                        hideLabel
                        onChange={(locId, node) => {
                          setLocalityId(locId);
                          setLocalityName(node?.display_name || '');
                        }}
                      />
                    </div>
                  </div>

                  {errorMsg && (
                    <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{errorMsg}</span>
                    </div>
                  )}
                </div>

                {/* Footer: Quota > 0 vs Quota Exhausted */}
                <div className="border-t border-[var(--ps-border)] bg-[var(--ps-bg)]/70 px-5 py-3.5 shrink-0">
                  {!user ? (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs text-[var(--ps-text-muted)]">
                        Sign in to publish to the Community Bulletin.
                      </span>
                      <Link
                        href={`/login?next=${encodeURIComponent(entity.url)}`}
                        onClick={onClose}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-5 py-2.5 text-xs font-bold text-[var(--ps-accent-fg)]"
                      >
                        <span>Sign In</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  ) : canPublishDirectly ? (
                    <div className="grid grid-cols-2 gap-3 sm:flex sm:items-center sm:justify-end">
                      <button
                        type="button"
                        onClick={onClose}
                        disabled={isPublishing}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-5 py-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isPublishing}
                        onClick={() => void insertBulletinRow('quota')}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-5 py-2.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
                      >
                        {isPublishing ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {isPublishing ? 'Publishing…' : 'Publish to Bulletin'}
                        </span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <p className="text-[11px] font-medium text-[var(--ps-text-muted)]">
                        Your monthly Bulletin share quota is currently 0. Publish immediately with a single Pay-Per Bulletin Pass or upgrade your unified plan:
                      </p>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <button
                          type="button"
                          disabled={isPublishing}
                          onClick={() => void insertBulletinRow('pay_per')}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 py-2.5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
                        >
                          {isPublishing ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CreditCard className="h-3.5 w-3.5" />
                          )}
                          <span>Use Pay-Per Bulletin Pass</span>
                        </button>
                        <Link
                          href="/pricing"
                          onClick={onClose}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-4 py-2.5 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/20"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>Upgrade Plan (/pricing)</span>
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {payPerTarget && (
        <PayPerCheckoutModal
          open={Boolean(payPerTarget)}
          onClose={() => {
            setPayPerTarget(null);
            onClose();
          }}
          moduleKey="bulletin_post"
          targetTable="bulletins"
          targetId={payPerTarget.id}
          targetTitle={payPerTarget.title}
          onSuccess={() => {
            setPayPerTarget(null);
            toastNotice({
              type: 'success',
              text: 'Bulletin Pass submitted! Your linked entity post is queued for verification.',
            });
            onPublished?.(payPerTarget.id);
            onClose();
          }}
        />
      )}
    </>
  );
}

export default ShareToBulletinModal;
