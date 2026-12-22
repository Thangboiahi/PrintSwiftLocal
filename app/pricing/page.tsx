import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import PricingComparisonClient, {
  normalizePublicComparisonPlans,
  type PublicComparisonPlan,
} from '@/components/pricing/PricingComparisonClient';
import { PendingPromoStasher } from '@/components/scanner/PendingPromoStasher';
import { getPublicSupabaseConfig } from '@/lib/env';
import {
  EMPTY_PUBLIC_USER_PLAN_SNAPSHOT,
  fetchPublicUserPlanSnapshot,
  type PublicUserPlanSnapshot,
} from '@/lib/subscriptions/public-plan-state';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Pricing & Subscription Plans | DD oodle Local Super-App',
  description:
    'Compare DD oodle partner plans for local storefronts, active Shop & Food items (plus saved drafts), photo galleries & 360° views, and monthly Community Bulletin posts.',
  openGraph: {
    title: 'Pricing & Subscription Plans | DD oodle',
    description:
      'Compare unified DD oodle plans with transparent monthly, quarterly, and yearly billing.',
    type: 'website',
    url: '/pricing',
    images: [
      {
        url: '/api/og/share?title=Partner%20Plans%20%26%20Pricing&subtitle=Shops%2C%20Food%2C%20Turfs%2C%20Vehicles%2C%20Real%20Estate%20%26%20Organizers&badge=DD%20oodle%20Pricing&url=/pricing',
        width: 1200,
        height: 630,
        alt: 'DD oodle Partner Plans & Pricing',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Pricing & Subscription Plans | DD oodle',
    images: [
      '/api/og/share?title=Partner%20Plans%20%26%20Pricing&subtitle=Shops%2C%20Food%2C%20Turfs%2C%20Vehicles%2C%20Real%20Estate%20%26%20Organizers&badge=DD%20oodle%20Pricing&url=/pricing',
    ],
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
          'id, slug, name, title, info, tagline, price_inr, duration_days, is_active, is_default_free, is_archived, is_featured, is_popular, is_public_comparison, is_addon, plan_scope, addon_type, addon_duration_mode, addon_applies_to, max_stack_qty, eligible_base_scope, prorate_coterm, target_scope, trial_days, monthly_bulletin_posts, max_monthly_posts, can_post_bulletin, can_accept_bookings, can_use_seat_builder, max_bookable_resources, max_gallery_photos, max_360_views, allow_listing_youtube, max_youtube_videos_per_listing, can_use_pos, applicable_roles, applicable_root_keys, applicable_categories, sort_order, display_order, entitlements, features, limits, highlights'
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
          'id, slug, name, title, info, tagline, price_inr, duration_days, is_active, is_default_free, is_archived, is_addon, plan_scope, target_scope, trial_days, max_monthly_posts, can_use_pos, applicable_roles, applicable_categories, sort_order, display_order, entitlements'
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

async function fetchInitialUserPlanSnapshot(
  plans: PublicComparisonPlan[]
): Promise<PublicUserPlanSnapshot> {
  const { url, anonKey } = getPublicSupabaseConfig();
  if (!url || !anonKey) return EMPTY_PUBLIC_USER_PLAN_SNAPSHOT;

  try {
    const cookieStore = await cookies();
    const ssrClient = createServerClient(url, anonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll() {
          // Read-only inside Server Component render
        },
      },
    });
    const {
      data: { user },
    } = await ssrClient.auth.getUser();
    if (!user?.id) return EMPTY_PUBLIC_USER_PLAN_SNAPSHOT;

    return await fetchPublicUserPlanSnapshot(
      ssrClient,
      user.id,
      plans.map((p) => ({
        id: p.id,
        title: p.title,
        slug: p.slug,
        isAddon: Boolean(p.is_addon),
        isDefaultFree: Boolean(p.is_default_free),
      }))
    );
  } catch {
    return EMPTY_PUBLIC_USER_PLAN_SNAPSHOT;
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
  const initialFocusAddons =
    typeof params?.focus === 'string' &&
    params.focus.trim().toLowerCase() === 'addons';
  const initialAutoCheckout =
    typeof params?.checkout === 'string' &&
    ['1', 'true', 'yes'].includes(params.checkout.trim().toLowerCase());

  const initialPlans = await fetchInitialPublicPlans();
  const initialUserPlanSnapshot = await fetchInitialUserPlanSnapshot(initialPlans);
  const rawPromo = typeof params?.promo === 'string' ? params.promo.trim().toUpperCase() : '';
  const pendingPromo = /^[A-Z0-9_-]{3,32}$/.test(rawPromo) ? rawPromo : null;
  return (
    <>
      <PendingPromoStasher code={pendingPromo} />
      <PricingComparisonClient
        initialPlans={initialPlans}
        initialUserPlanSnapshot={initialUserPlanSnapshot}
        initialPlanSlug={initialPlanSlug}
        initialBillingCycle={initialBillingCycle}
        initialFocusAddons={initialFocusAddons}
        initialAutoCheckout={initialAutoCheckout}
      />
    </>
  );
}
