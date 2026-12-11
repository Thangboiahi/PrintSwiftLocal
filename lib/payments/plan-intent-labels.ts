'use client';

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase/client';

/**
 * v40-SIM1: `bulletin_subscription` is the historical purpose key for every unified
 * plan / add-on checkout (standalone Bulletin plans were retired). The key stays as-is
 * because `fulfill_payment_intent`, promo scopes and UTR replay indexes depend on it;
 * only the *display* changes: show the real plan name, else "Plan Subscription".
 */
export const PLAN_SUBSCRIPTION_LABEL = 'Plan Subscription';

interface IntentLike {
  id: string;
  purpose: string;
  reference_id?: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Resolves `intent.id → plan name` for plan-subscription intents (via user_subscriptions). */
export function usePlanNamesForIntents(
  intents: ReadonlyArray<IntentLike>
): Record<string, string> {
  const pairs = useMemo(
    () =>
      intents
        .filter(
          (i) =>
            i.purpose === 'bulletin_subscription' &&
            typeof i.reference_id === 'string' &&
            UUID_RE.test(i.reference_id)
        )
        .map((i) => [i.id, i.reference_id as string] as const),
    [intents]
  );
  const key = pairs.map(([id, ref]) => `${id}:${ref}`).join(',');
  const [names, setNames] = useState<Record<string, string>>({});

  useEffect(() => {
    if (pairs.length === 0) return;
    let cancelled = false;
    const refs = Array.from(new Set(pairs.map(([, ref]) => ref)));
    void Promise.resolve(
      supabase
        .from('user_subscriptions')
        .select('id, subscription_plans:plan_id(name)')
        .in('id', refs)
    )
      .then(({ data }) => {
        if (cancelled || !Array.isArray(data)) return;
        const byRef = new Map<string, string>();
        for (const row of data as Array<{
          id: string;
          subscription_plans: { name?: string | null } | Array<{ name?: string | null }> | null;
        }>) {
          const plan = Array.isArray(row.subscription_plans)
            ? row.subscription_plans[0]
            : row.subscription_plans;
          if (plan?.name) byRef.set(row.id, plan.name);
        }
        const next: Record<string, string> = {};
        for (const [id, ref] of pairs) {
          const name = byRef.get(ref);
          if (name) next[id] = name;
        }
        setNames(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return names;
}

/** Display label for a payment intent's purpose badge. */
export function resolveIntentPurposeLabel(
  intent: IntentLike,
  fallbackLabel: string,
  planNames: Record<string, string>
): string {
  if (intent.purpose === 'bulletin_subscription') {
    return planNames[intent.id] || PLAN_SUBSCRIPTION_LABEL;
  }
  return fallbackLabel;
}
