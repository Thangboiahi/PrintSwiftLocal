import React from 'react';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { requireWorkspaceAccess } from '@/lib/auth/workspace-guard';
import { getPublicSupabaseConfig } from '@/lib/env';
import { PosWorkspaceRouteClient } from '@/components/workspaces/routes/PosWorkspaceRouteClient';
import {
  normalizePrintRateCard,
  type PosListingSummary,
  type PosMenuItem,
  type PosProductItem,
  type PosRegisterShift,
  type PosVerticalMode,
} from '@/lib/pos/types';

function extractAccessTokenFromCookies(
  allCookies: Array<{ name: string; value: string }>
): string | null {
  const direct = allCookies.find(
    (c) => c.name === 'sb-access-token' || c.name === 'supabase-auth-token'
  );
  if (direct?.value) {
    try {
      return decodeURIComponent(direct.value);
    } catch {
      return direct.value;
    }
  }
  const exact = allCookies.find(
    (c) => /^sb-.*-auth-token$/.test(c.name) && c.value
  );
  let combined = exact?.value || '';
  if (!combined) {
    const chunks = allCookies
      .filter((c) => /^sb-.*-auth-token\.\d+$/.test(c.name) && c.value)
      .sort(
        (a, b) =>
          Number(a.name.split('.').pop() || 0) -
          Number(b.name.split('.').pop() || 0)
      );
    if (chunks.length > 0) combined = chunks.map((c) => c.value).join('');
  }
  if (!combined) return null;
  let raw = combined;
  try {
    raw = combined.startsWith('base64-')
      ? Buffer.from(combined.slice(7), 'base64').toString('utf8')
      : decodeURIComponent(combined);
  } catch {
    raw = combined;
  }
  try {
    const parsed = JSON.parse(raw) as
      | { access_token?: string }
      | [string, ...unknown[]];
    if (Array.isArray(parsed) && typeof parsed[0] === 'string') {
      return parsed[0];
    }
    if (
      parsed &&
      !Array.isArray(parsed) &&
      typeof parsed.access_token === 'string'
    ) {
      return parsed.access_token;
    }
  } catch {
    // ignore malformed cookie
  }
  return null;
}

export default async function PosWorkspacePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawListing = params?.listing;
  const requestedListingId =
    typeof rawListing === 'string' && rawListing.trim()
      ? rawListing.trim()
      : null;
  const rawMode = params?.mode;
  const requestedMode: PosVerticalMode | null =
    rawMode === 'shop' || rawMode === 'restaurant' || rawMode === 'print'
      ? rawMode
      : null;

  const ctx = await requireWorkspaceAccess(
    ['owner', 'staff', 'master_control'],
    requestedListingId
      ? `/workspace/pos?listing=${encodeURIComponent(requestedListingId)}`
      : '/workspace/pos'
  );

  let initialListings: PosListingSummary[] = [];
  let initialShift: PosRegisterShift | null = null;
  let initialProducts: PosProductItem[] = [];
  let initialMenuItems: PosMenuItem[] = [];
  let initialCanUsePos: boolean = ctx.isSuperAdmin;
  let initialPlanName: string = ctx.isSuperAdmin
    ? 'Superadmin Unlimited'
    : 'Free Default Tier';

  const { url: publicUrl, anonKey: publicAnonKey } = getPublicSupabaseConfig();
  const supabaseUrl = publicUrl || process.env.SUPABASE_URL || '';
  const supabaseAnonKey = publicAnonKey || process.env.SUPABASE_ANON_KEY || '';

  if (supabaseUrl && supabaseAnonKey && ctx.userId) {
    const cookieStore = await cookies();
    const allCookies = cookieStore.getAll();
    const ssrSupabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return allCookies;
        },
        setAll() {
          // Server Component cannot mutate cookies directly
        },
      },
    });

    let activeClient = ssrSupabase;
    try {
      const { data } = await ssrSupabase.auth.getUser();
      if (!data?.user?.id) {
        const token = extractAccessTokenFromCookies(allCookies);
        if (token) {
          activeClient = createClient(supabaseUrl, supabaseAnonKey, {
            global: { headers: { Authorization: `Bearer ${token}` } },
            auth: { persistSession: false, autoRefreshToken: false },
          }) as unknown as typeof ssrSupabase;
        }
      }
    } catch {
      // continue with ssrSupabase
    }

    try {
      const selectCols =
        'id, title, locality, hub_id, listing_vertical, root_key, category, lifecycle_status, feature_config, phone, contact_phone, owner_id, is_booking_counter';
      const [ownedRes, staffRes] = await Promise.all([
        ctx.isSuperAdmin
          ? activeClient
              .from('listings')
              .select(selectCols)
              .order('created_at', { ascending: false })
              .limit(60)
          : activeClient
              .from('listings')
              .select(selectCols)
              .eq('owner_id', ctx.userId)
              .order('created_at', { ascending: false })
              .limit(50),
        activeClient
          .from('staff_delegations')
          .select('listing_id')
          .eq('staff_id', ctx.userId)
          .eq('status', 'active'),
      ]);

      const isEligiblePermanentPosRow = (row: Record<string, unknown>): boolean => {
        const vert = String(
          row.root_key || row.listing_vertical || row.category || ''
        )
          .trim()
          .toLowerCase();
        if (
          vert === 'real_estate' ||
          vert === 'public_civic' ||
          String(row.category || '').toLowerCase() === 'real_estate'
        ) {
          return false;
        }
        const lifecycle = String(row.lifecycle_status || 'active').toLowerCase();
        if (
          lifecycle === 'plan_paused' ||
          lifecycle === 'stale_paused' ||
          lifecycle === 'archived'
        ) {
          return false;
        }
        const fc =
          row.feature_config &&
          typeof row.feature_config === 'object' &&
          !Array.isArray(row.feature_config)
            ? (row.feature_config as Record<string, unknown>)
            : {};
        if (!ctx.isSuperAdmin && fc.pos_counter === false) {
          return false;
        }
        return true;
      };

      const seen = new Map<string, PosListingSummary>();
      const ownedRows = Array.isArray(ownedRes.data) ? ownedRes.data : [];
      for (const row of ownedRows as Array<Record<string, unknown>>) {
        const id = String(row.id || '');
        if (!id || !isEligiblePermanentPosRow(row)) continue;
        seen.set(id, {
          id,
          title: String(row.title || 'Untitled Business'),
          locality: String(row.locality || 'Lamka'),
          hub_id: row.hub_id ? String(row.hub_id) : null,
          listing_vertical: String(row.listing_vertical || 'shop_catalogue'),
          phone: row.phone
            ? String(row.phone)
            : row.contact_phone
              ? String(row.contact_phone)
              : null,
          upi_id: null,
          upi_name: null,
          upi_verified: false,
          print_rate_card: null,
          access_role:
            String(row.owner_id || '') === ctx.userId
              ? 'owner'
              : ctx.isSuperAdmin
                ? 'admin'
                : 'owner',
          owner_id: row.owner_id ? String(row.owner_id) : null,
          is_booking_counter: Boolean(row.is_booking_counter),
        });
      }

      const delegatedIds = (Array.isArray(staffRes.data) ? staffRes.data : [])
        .map((r) => String((r as { listing_id?: string }).listing_id || ''))
        .filter((id) => id && !seen.has(id));

      if (delegatedIds.length > 0) {
        const { data: staffListings } = await activeClient
          .from('listings')
          .select(selectCols)
          .in('id', delegatedIds);

        for (const row of (staffListings || []) as Array<Record<string, unknown>>) {
          const id = String(row.id || '');
          if (!id || seen.has(id) || !isEligiblePermanentPosRow(row)) continue;
          seen.set(id, {
            id,
            title: String(row.title || 'Assigned Business'),
            locality: String(row.locality || 'Lamka'),
            hub_id: row.hub_id ? String(row.hub_id) : null,
            listing_vertical: String(row.listing_vertical || 'shop_catalogue'),
            phone: row.phone
              ? String(row.phone)
              : row.contact_phone
                ? String(row.contact_phone)
                : null,
            upi_id: null,
            upi_name: null,
            upi_verified: false,
            print_rate_card: null,
            access_role: 'staff',
            owner_id: row.owner_id ? String(row.owner_id) : null,
            is_booking_counter: Boolean(row.is_booking_counter),
          });
        }
      }

      const allIds = Array.from(seen.keys());
      if (allIds.length > 0) {
        // Hydrate UPI & print rate cards across shop/restaurant/print vertical profiles
        const [shopProfRes, restProfRes, printProfRes] = await Promise.all([
          activeClient
            .from('listing_shop_profiles')
            .select('listing_id, payment_policy')
            .in('listing_id', allIds),
          activeClient
            .from('listing_restaurant_profiles')
            .select('listing_id, payment_policy')
            .in('listing_id', allIds),
          activeClient
            .from('listing_print_profiles')
            .select('listing_id, payment_policy, rate_card')
            .in('listing_id', allIds),
        ]);

        const applyUpi = (rows: unknown) => {
          if (!Array.isArray(rows)) return;
          for (const row of rows as Array<{
            listing_id?: string;
            payment_policy?: Record<string, unknown> | null;
            rate_card?: Record<string, unknown> | null;
          }>) {
            const target = row.listing_id ? seen.get(row.listing_id) : undefined;
            if (!target) continue;
            const pp = row.payment_policy;
            if (pp && typeof pp === 'object') {
              const upi =
                typeof pp.shop_upi_id === 'string' && pp.shop_upi_id.trim()
                  ? pp.shop_upi_id.trim()
                  : null;
              if (upi && !target.upi_id) {
                target.upi_id = upi;
                target.upi_name =
                  typeof pp.shop_upi_name === 'string' && pp.shop_upi_name.trim()
                    ? pp.shop_upi_name.trim()
                    : target.title;
                target.upi_verified = pp.shop_upi_verified === true;
              }
            }
            if (row.rate_card && typeof row.rate_card === 'object') {
              target.print_rate_card = normalizePrintRateCard(row.rate_card);
            }
          }
        };

        applyUpi(shopProfRes.data);
        applyUpi(restProfRes.data);
        applyUpi(printProfRes.data);
      }

      initialListings = Array.from(seen.values());
      const primary =
        initialListings.find((l) => l.id === requestedListingId) ||
        initialListings[0] ||
        null;

      if (!ctx.isSuperAdmin) {
        const entitlementOwnerId = primary?.owner_id || ctx.userId;
        const nowIso = new Date().toISOString();
        let subRes = await activeClient
          .from('user_subscriptions')
          .select(
            'id, status, expires_at, entitlement_overrides, plan:subscription_plans(id, name, is_default_free, is_addon, addon_type, price_inr, can_use_pos, entitlements)'
          )
          .eq('user_id', entitlementOwnerId)
          .in('status', ['active', 'trialing'])
          .gt('expires_at', nowIso)
          .order('expires_at', { ascending: false })
          .limit(10);

        if (
          subRes.error &&
          /(can_use_pos|is_addon|addon_type|entitlement_overrides)/i.test(
            subRes.error.message
          )
        ) {
          subRes = (await activeClient
            .from('user_subscriptions')
            .select(
              'id, status, expires_at, plan:subscription_plans(id, name, is_default_free, price_inr, entitlements)'
            )
            .eq('user_id', entitlementOwnerId)
            .in('status', ['active', 'trialing'])
            .gt('expires_at', nowIso)
            .order('expires_at', { ascending: false })
            .limit(10)) as typeof subRes;
        }

        const subRows = Array.isArray(subRes.data)
          ? (subRes.data as Array<Record<string, unknown>>)
          : [];
        let basePlanObj: Record<string, unknown> | null = null;
        let baseSubRow: Record<string, unknown> | null = null;
        const addonPlans: Array<Record<string, unknown>> = [];

        for (const row of subRows) {
          const p = row.plan
            ? Array.isArray(row.plan)
              ? ((row.plan[0] as Record<string, unknown>) ?? null)
              : (row.plan as Record<string, unknown>)
            : null;
          if (!p) continue;
          if (p.is_addon === true) {
            addonPlans.push(p);
          } else if (!basePlanObj) {
            basePlanObj = p;
            baseSubRow = row;
          }
        }

        if (!basePlanObj) {
          let freeRes = await activeClient
            .from('subscription_plans')
            .select(
              'id, name, is_default_free, price_inr, can_use_pos, entitlements'
            )
            .eq('is_default_free', true)
            .limit(1)
            .maybeSingle();
          if (freeRes.error && /can_use_pos/i.test(freeRes.error.message)) {
            freeRes = (await activeClient
              .from('subscription_plans')
              .select('id, name, is_default_free, price_inr, entitlements')
              .eq('is_default_free', true)
              .limit(1)
              .maybeSingle()) as typeof freeRes;
          }
          if (freeRes.data) {
            basePlanObj = freeRes.data as Record<string, unknown>;
          }
        }

        if (basePlanObj) {
          const isFree = Boolean(basePlanObj.is_default_free);
          const priceInr = Number(basePlanObj.price_inr ?? 0);
          const ent =
            basePlanObj.entitlements &&
            typeof basePlanObj.entitlements === 'object'
              ? (basePlanObj.entitlements as Record<string, unknown>)
              : {};
          const overrides =
            baseSubRow?.entitlement_overrides &&
            typeof baseSubRow.entitlement_overrides === 'object'
              ? (baseSubRow.entitlement_overrides as {
                  features?: Record<string, unknown>;
                  expires_at?: string | null;
                })
              : null;
          const ovExpired =
            overrides?.expires_at &&
            Number.isFinite(Date.parse(overrides.expires_at)) &&
            Date.parse(overrides.expires_at) <= Date.now();
          const ovFeatures = !ovExpired ? overrides?.features || {} : {};
          const ovPos =
            typeof ovFeatures.can_use_pos === 'boolean'
              ? ovFeatures.can_use_pos
              : typeof ovFeatures.pos_counter === 'boolean'
                ? ovFeatures.pos_counter
                : null;

          const hasPosAddon = addonPlans.some((ap) => {
            const apEnt =
              ap.entitlements && typeof ap.entitlements === 'object'
                ? (ap.entitlements as Record<string, unknown>)
                : {};
            return (
              ap.can_use_pos === true ||
              apEnt.can_use_pos === true ||
              ap.addon_type === 'counter_pos' ||
              String(ap.id || '').includes('counter-pos')
            );
          });

          initialCanUsePos =
            ovPos !== null
              ? ovPos
              : hasPosAddon ||
                (typeof basePlanObj.can_use_pos === 'boolean'
                  ? basePlanObj.can_use_pos
                  : typeof ent.can_use_pos === 'boolean'
                    ? ent.can_use_pos
                    : !isFree && priceInr > 0);
          const baseTitle = String(
            basePlanObj.name || (isFree ? 'Free Default Tier' : 'Active Plan')
          );
          initialPlanName =
            addonPlans.length > 0
              ? `${baseTitle} + ${addonPlans.length} Add-On${addonPlans.length > 1 ? 's' : ''}`
              : baseTitle;
        }
      }

      if (primary) {
        const [shiftRes, prodRes, menuRes] = await Promise.all([
          activeClient
            .from('pos_register_shifts')
            .select('*')
            .eq('listing_id', primary.id)
            .eq('status', 'open')
            .maybeSingle(),
          activeClient
            .from('marketplace_products')
            .select(
              'id, listing_id, title, category, price, unit, sku, thumbnail_url, is_published, is_active, track_inventory, stock_quantity, in_stock'
            )
            .eq('listing_id', primary.id)
            .neq('is_active', false)
            .order('is_published', { ascending: false })
            .order('title', { ascending: true }),
          activeClient
            .from('restaurant_menu_items')
            .select(
              'id, listing_id, category_name, name, description, diet_type, base_price_inr, in_stock, is_bestseller, image_url, sort_order'
            )
            .eq('listing_id', primary.id)
            .order('sort_order', { ascending: true })
            .order('name', { ascending: true }),
        ]);

        if (!shiftRes.error && shiftRes.data) {
          initialShift = shiftRes.data as PosRegisterShift;
        }
        if (!prodRes.error && Array.isArray(prodRes.data)) {
          initialProducts = (prodRes.data as Array<Record<string, unknown>>).map(
            (p) => ({
              id: String(p.id),
              listing_id: String(p.listing_id),
              title: String(p.title || ''),
              category: String(p.category || 'General'),
              price: Number(p.price || 0),
              unit: String(p.unit || 'piece'),
              sku: p.sku ? String(p.sku) : null,
              thumbnail_url: p.thumbnail_url ? String(p.thumbnail_url) : null,
              is_published: p.is_published !== false,
              is_active: p.is_active !== false,
              track_inventory: p.track_inventory !== false,
              stock_quantity: Number(p.stock_quantity ?? 0),
              in_stock: p.in_stock !== false,
            })
          );
        }
        if (!menuRes.error && Array.isArray(menuRes.data)) {
          initialMenuItems = (menuRes.data as Array<Record<string, unknown>>).map(
            (m) => ({
              id: String(m.id),
              listing_id: String(m.listing_id),
              category_name: String(m.category_name || 'Mains'),
              name: String(m.name || ''),
              description: m.description ? String(m.description) : null,
              diet_type:
                m.diet_type === 'veg' || m.diet_type === 'egg'
                  ? m.diet_type
                  : 'non_veg',
              base_price_inr: Number(m.base_price_inr || 0),
              in_stock: m.in_stock !== false,
              is_bestseller: m.is_bestseller === true,
              image_url: m.image_url ? String(m.image_url) : null,
              sort_order: Number(m.sort_order ?? 0),
            })
          );
        }
      }
    } catch {
      // Client terminal will gracefully re-sync on mount if SSR query fails
    }
  }

  return (
    <PosWorkspaceRouteClient
      authorizedHats={ctx.authorizedHats}
      hatCounts={ctx.hatCounts}
      operatorName={ctx.fullName || ctx.userEmail || 'Cashier'}
      initialListings={initialListings}
      initialListingId={requestedListingId}
      initialMode={requestedMode}
      initialShift={initialShift}
      initialProducts={initialProducts}
      initialMenuItems={initialMenuItems}
      initialCanUsePos={initialCanUsePos}
      initialPlanName={initialPlanName}
      isSuperAdminBypass={ctx.isSuperAdmin}
    />
  );
}
