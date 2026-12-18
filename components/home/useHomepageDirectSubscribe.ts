'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PaymentIntentRecord } from '@/lib/payments/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  ensureFastTrackPartnerWorkspace,
  fetchPartnerKycEligibility,
  resolvePlanFastTrackTarget,
  resolvePlanOnboardingTrack,
  type PartnerEligibilityState,
} from '@/lib/subscriptions/partner-checkout-helpers';

export interface HomepageSubscribePlanInput {
  id: string;
  slug: string;
  title: string;
  priceInr: number;
  trialDays: number;
  isDefaultFree?: boolean;
  roleBadge?: string;
}

export interface HomepagePaymentModalMeta {
  title: string;
  subtitle: string;
  upiId?: string;
  upiPayeeName?: string;
  fastTrackTarget: 'owner' | 'advertiser';
}

export function useHomepageDirectSubscribe(
  userId: string | null,
  authRole: string
) {
  const router = useRouter();

  const [eligibility, setEligibility] = useState<PartnerEligibilityState>({
    isKycVerified: false,
    hasOwnerHat: false,
    hasDriverHat: false,
    hasAdvertiserHat: false,
  });
  const [activeBasePlanId, setActiveBasePlanId] = useState<string | null>(null);
  const [isTrialEligible, setIsTrialEligible] = useState<boolean>(false);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [paymentIntent, setPaymentIntent] =
    useState<PaymentIntentRecord | null>(null);
  const [paymentModalMeta, setPaymentModalMeta] =
    useState<HomepagePaymentModalMeta | null>(null);

  const loadSubscriptionAndEligibility = useCallback(async () => {
    if (!userId || !isSupabaseConfigured()) {
      setEligibility({
        isKycVerified: false,
        hasOwnerHat: false,
        hasDriverHat: false,
        hasAdvertiserHat: false,
      });
      setActiveBasePlanId(null);
      setIsTrialEligible(false);
      return;
    }

    const [eligRes, profileRes, subsRes] = await Promise.allSettled([
      fetchPartnerKycEligibility(userId, authRole),
      supabase
        .from('profiles')
        .select('trial_used_at')
        .eq('id', userId)
        .maybeSingle(),
      supabase
        .from('user_subscriptions')
        .select(
          'id, plan_id, status, ends_at, expires_at, plan:subscription_plans(id, is_addon, is_default_free)'
        )
        .eq('user_id', userId)
        .in('status', ['active', 'trialing'])
        .limit(20),
    ]);

    if (eligRes.status === 'fulfilled') {
      setEligibility(eligRes.value);
    }

    const trialUsed =
      profileRes.status === 'fulfilled'
        ? Boolean(profileRes.value.data?.trial_used_at)
        : false;

    let subRows: Array<Record<string, unknown>> = [];
    if (subsRes.status === 'fulfilled' && !subsRes.value.error) {
      subRows = (subsRes.value.data || []) as unknown as Array<
        Record<string, unknown>
      >;
    }

    const nowMs = Date.now();
    let bestPaidPlanId: string | null = null;
    let bestEndMs = 0;

    for (const row of subRows) {
      const expStr =
        typeof row.ends_at === 'string'
          ? row.ends_at
          : typeof row.expires_at === 'string'
            ? row.expires_at
            : null;
      const endMs = expStr ? Date.parse(expStr) : Number.NaN;
      if (expStr && (!Number.isFinite(endMs) || endMs <= nowMs)) {
        continue;
      }
      const rawPlan = row.plan
        ? Array.isArray(row.plan)
          ? ((row.plan[0] as Record<string, unknown>) ?? null)
          : (row.plan as Record<string, unknown>)
        : null;
      const isAddon = Boolean(rawPlan?.is_addon);
      const isDefaultFree = Boolean(rawPlan?.is_default_free);
      if (isAddon || isDefaultFree) continue;

      const pid = String(rawPlan?.id || row.plan_id || '');
      const resolvedEnd = Number.isFinite(endMs) ? endMs : nowMs + 30 * 86400000;
      if (pid && resolvedEnd > bestEndMs) {
        bestEndMs = resolvedEnd;
        bestPaidPlanId = pid;
      }
    }

    setActiveBasePlanId(bestPaidPlanId);
    setIsTrialEligible(!trialUsed && !bestPaidPlanId);
  }, [userId, authRole]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSubscriptionAndEligibility();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSubscriptionAndEligibility]);

  const handleDirectPlanAction = useCallback(
    async (
      plan: HomepageSubscribePlanInput,
      cycleQueryParam: 'monthly' | 'quarterly' | 'yearly',
      activePriceInr: number,
      activeDurationDays: number
    ) => {
      setStatusMessage(null);
      const isFree = Boolean(plan.isDefaultFree || plan.priceInr === 0);
      const onboardingTrack = resolvePlanOnboardingTrack(
        null,
        plan.roleBadge,
        plan.slug
      );
      const fastTrackTarget = resolvePlanFastTrackTarget(
        null,
        plan.roleBadge,
        plan.slug
      );

      // 1. Guest -> Login -> /pricing checkout deep-link
      if (!userId) {
        const nextUrl = isFree
          ? `/pricing?plan=${encodeURIComponent(plan.slug)}`
          : `/pricing?plan=${encodeURIComponent(plan.slug)}&cycle=${encodeURIComponent(cycleQueryParam)}&checkout=1`;
        router.push(`/login?next=${encodeURIComponent(nextUrl)}`);
        return;
      }

      // 2. Signed-in unverified Visitor -> Verify & Subscribe on /onboarding
      if (!eligibility.isKycVerified) {
        const onboardingUrl = isFree
          ? `/onboarding?track=${onboardingTrack}`
          : `/onboarding?track=${onboardingTrack}&plan=${encodeURIComponent(plan.slug)}&cycle=${encodeURIComponent(cycleQueryParam)}`;
        router.push(onboardingUrl);
        return;
      }

      // 3. Signed-in KYC-Verified Partner: Already subscribed to this exact plan
      if (activeBasePlanId && activeBasePlanId === plan.id) {
        router.push('/workspace/owner?tab=overview');
        return;
      }

      // 4. Signed-in KYC-Verified Partner: Default Free Tier
      if (isFree) {
        const hasTargetHat =
          fastTrackTarget === 'advertiser'
            ? eligibility.hasAdvertiserHat
            : eligibility.hasOwnerHat;
        if (hasTargetHat) {
          router.push(
            fastTrackTarget === 'advertiser'
              ? '/workspace/advertiser'
              : '/workspace/owner'
          );
          return;
        }
        setBusyPlanId(plan.id);
        const unlocked = await ensureFastTrackPartnerWorkspace(fastTrackTarget);
        setBusyPlanId(null);
        router.push(
          unlocked
            ? fastTrackTarget === 'advertiser'
              ? '/workspace/advertiser'
              : '/workspace/owner'
            : `/onboarding?track=${onboardingTrack}`
        );
        return;
      }

      // 5. Signed-in KYC-Verified Partner: Eligible Free Trial
      if (plan.trialDays > 0 && isTrialEligible && !activeBasePlanId) {
        setBusyPlanId(plan.id);
        try {
          const { error } = await supabase.rpc('start_plan_trial', {
            p_plan_id: plan.id,
          });
          if (error) {
            throw new Error(error.message);
          }

          const needsFastTrack =
            (fastTrackTarget === 'owner' && !eligibility.hasOwnerHat) ||
            (fastTrackTarget === 'advertiser' && !eligibility.hasAdvertiserHat);
          if (needsFastTrack) {
            await ensureFastTrackPartnerWorkspace(fastTrackTarget);
          }

          setIsTrialEligible(false);
          await loadSubscriptionAndEligibility();
          setStatusMessage({
            type: 'success',
            text: `Activated ${plan.trialDays}-day free trial for "${plan.title}"! Your workspace is ready.`,
          });
        } catch (err) {
          setStatusMessage({
            type: 'error',
            text:
              err instanceof Error
                ? err.message
                : 'Unable to start free trial right now.',
          });
        } finally {
          setBusyPlanId(null);
        }
        return;
      }

      // 6. Signed-in KYC-Verified Partner: Direct Payment Intent & UniversalPaymentModal right on /
      setBusyPlanId(plan.id);
      try {
        let {
          data: { session },
        } = await supabase.auth.getSession();
        if (
          !session?.access_token ||
          (typeof session.expires_at === 'number' &&
            session.expires_at * 1000 < Date.now() + 30_000)
        ) {
          const refreshed = await supabase.auth
            .refreshSession()
            .catch(() => null);
          if (refreshed?.data?.session?.access_token) {
            session = refreshed.data.session;
          }
        }
        if (!session?.access_token) {
          router.push(
            `/login?next=${encodeURIComponent(
              `/pricing?plan=${plan.slug}&cycle=${cycleQueryParam}&checkout=1`
            )}`
          );
          return;
        }

        const res = await fetch('/api/payments/create-intent', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            purpose: 'bulletin_subscription',
            planId: plan.id,
            billingCycle: cycleQueryParam,
          }),
        });

        const json = (await res.json().catch(() => ({}))) as {
          intent?: PaymentIntentRecord;
          upi_id?: string;
          upi_payee_name?: string;
          error?: string;
        };

        if (!res.ok || !json.intent) {
          throw new Error(
            json.error || 'Unable to start subscription checkout right now.'
          );
        }

        setPaymentModalMeta({
          title: `${plan.title} (${activeDurationDays}d)`,
          subtitle: `₹${activePriceInr.toLocaleString('en-IN')} · ${activeDurationDays} days`,
          upiId: json.upi_id,
          upiPayeeName: json.upi_payee_name,
          fastTrackTarget,
        });
        setPaymentIntent(json.intent);
      } catch (err) {
        setStatusMessage({
          type: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'Unable to start subscription checkout right now.',
        });
      } finally {
        setBusyPlanId(null);
      }
    },
    [
      userId,
      eligibility.isKycVerified,
      eligibility.hasOwnerHat,
      eligibility.hasAdvertiserHat,
      activeBasePlanId,
      isTrialEligible,
      router,
      loadSubscriptionAndEligibility,
    ]
  );

  const handlePaymentSubmitted = useCallback(async () => {
    const target = paymentModalMeta?.fastTrackTarget ?? 'owner';
    setPaymentIntent(null);
    setPaymentModalMeta(null);

    const needsFastTrack =
      eligibility.isKycVerified &&
      ((target === 'owner' && !eligibility.hasOwnerHat) ||
        (target === 'advertiser' && !eligibility.hasAdvertiserHat));

    if (needsFastTrack) {
      await ensureFastTrackPartnerWorkspace(target);
    }

    await loadSubscriptionAndEligibility();
    setStatusMessage({
      type: 'success',
      text: needsFastTrack
        ? 'Payment submitted & your partner workspace is now unlocked!'
        : 'Payment proof submitted! Your subscription will activate once verified.',
    });
  }, [
    paymentModalMeta?.fastTrackTarget,
    eligibility.isKycVerified,
    eligibility.hasOwnerHat,
    eligibility.hasAdvertiserHat,
    loadSubscriptionAndEligibility,
  ]);

  const handleClosePaymentModal = useCallback(() => {
    setPaymentIntent(null);
    setPaymentModalMeta(null);
  }, []);

  return {
    eligibility,
    activeBasePlanId,
    isTrialEligible,
    busyPlanId,
    statusMessage,
    clearStatusMessage: () => setStatusMessage(null),
    paymentIntent,
    paymentModalMeta,
    handleDirectPlanAction,
    handlePaymentSubmitted,
    handleClosePaymentModal,
  };
}
