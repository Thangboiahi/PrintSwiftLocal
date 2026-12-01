import type { Metadata } from 'next';
import { createClient } from '@supabase/supabase-js';
import PricingComparisonClient, {
  normalizePublicComparisonPlans,
  type PublicComparisonPlan,
} from '@/components/pricing/PricingComparisonClient';
import { getPublicSupabaseConfig } from '@/lib/env';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Pricing & Subscription Plans | DD oodle Local Super-App',
  description:
    'Compare unified DD oodle subscription plans for local business storefronts, 1× Live / 2× Vault marketplace inventory, storage-safe gallery & 360° media, and monthly Community Bulletin shares.',
  openGraph: {
    title: 'Pricing & Subscription Plans | DD oodle',
    description:
      'Compare unified DD oodle plans with transparent monthly, quarterly, and yearly billing.',
    type: 'website',
    url: '/pricing',
  },
};

async function fetchInitialPublicPlans(): Promise<PublicComparisonPlan[]> {
  const { url, anonKey } = getPublicSupabaseConfig();
  if (!url || !anonKey) return [];

  try {
    const supabase = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const [plansRes, pricesRes] = await Promise.all([
      supabase
        .from('subscription_plans')
        .select(
          'id, slug, name, title, info, tagline, price_inr, duration_days, is_active, is_default_free, is_archived, is_featured, is_public_comparison, target_scope, trial_days, monthly_bulletin_posts, max_monthly_posts, can_post_bulletin, can_accept_bookings, can_use_seat_builder, max_bookable_resources, max_gallery_photos, max_360_views, can_use_pos, applicable_roles, applicable_categories, sort_order, display_order, entitlements'
        )
        .eq('is_active', true)
        .order('sort_order', { ascending: true }),
      supabase
        .from('subscription_plan_prices')
        .select('*')
        .eq('is_active', true)
        .order('sort_order', { ascending: true }),
    ]);

    let planRows = (plansRes.data || []) as Array<Record<string, unknown>>;
    if (plansRes.error) {
      const fallbackRes = await supabase
        .from('subscription_plans')
        .select(
          'id, slug, name, title, info, tagline, price_inr, duration_days, is_active, is_default_free, is_archived, target_scope, trial_days, max_monthly_posts, can_use_pos, applicable_roles, applicable_categories, sort_order, display_order, entitlements'
        )
        .eq('is_active', true)
        .order('sort_order', { ascending: true });
      planRows = (fallbackRes.data || []) as Array<Record<string, unknown>>;
    }

    const priceRows = (pricesRes.data || []) as Array<Record<string, unknown>>;
    return normalizePublicComparisonPlans(planRows, priceRows);
  } catch {
    return [];
  }
}

export default async function PricingPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = searchParams ? await searchParams : {};
  const initialPlanSlug =
    typeof params?.plan === 'string' && params.plan.trim()
      ? params.plan.trim()
      : null;
  const rawCycle =
    typeof params?.cycle === 'string' ? params.cycle.trim().toLowerCase() : '';
  const initialBillingCycle =
    rawCycle === 'quarterly' || rawCycle === 'yearly' || rawCycle === 'monthly'
      ? rawCycle
      : undefined;

  const initialPlans = await fetchInitialPublicPlans();
  return (
    <PricingComparisonClient
      initialPlans={initialPlans}
      initialPlanSlug={initialPlanSlug}
      initialBillingCycle={initialBillingCycle}
    />
  );
}
