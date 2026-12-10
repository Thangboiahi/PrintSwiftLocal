'use client';
import { isUuid } from '@/lib/payments/types';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BadgeCheck,
  CalendarCheck,
  Car,
  Droplets,
  Lock,
  ParkingCircle,
  Route,
  ShieldCheck,
  View,
  Sparkles,
  UserCheck,
  Zap,
} from 'lucide-react';
import { ListingSummarySheetShell } from '@/components/discovery/ListingSummarySheetShell';
import { getFreshnessState } from '@/lib/real-estate/helpers';
import {
  formatListingPrice,
  getRealEstateDealLabel,
} from '@/lib/verticals/listing-vertical-config';
import type { ListingRealEstateProfile } from '@/lib/real-estate/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import type { Listing } from '@/lib/types';
import { useUniversalAction } from '@/components/actions/UniversalActionProvider';
import { VirtualTourImmersiveModal } from '@/components/real-estate/VirtualTourImmersiveModal';
import { normalizePanoramaScenes } from '@/lib/real-estate/virtual-tour';
import { formatRoadPill } from '@/lib/real-estate/specs';
import {
  NEARBY_GROUP_SHORT,
  formatNearbyDistance,
  topNearbyByGroup,
} from '@/lib/real-estate/nearby';
import { useNearbyEssentials } from './useNearbyEssentials';
import { LayoutPlotSwitcherChip } from './LayoutPlotSwitcherChip';
import { toUniversalActionTarget } from '@/lib/discovery/listing-actions';

export interface RealEstateSummaryModalProps {
  listing: Listing;
  onClose: () => void;
  onOpenFullDetailPage: (listingId: string) => void;
}

const PATTA_LABELS: Record<string, string> = {
  verified_patta: 'Clear Patta',
  village_authority: 'Village Authority',
  leasehold: 'Leasehold',
  not_applicable: 'N/A',
};

const WATER_LABELS: Record<string, string> = {
  '24x7': '24×7 Water',
  municipal: 'Municipal Supply',
  borewell: 'Borewell',
  tanker: 'Tanker Supply',
  seasonal: 'Seasonal',
};

const ROAD_LABELS: Record<string, string> = {
  car_accessible: 'Car Accessible Road',
  two_wheeler_only: 'Two-Wheeler Lane',
  footpath: 'Footpath Access',
};

export function RealEstateSummaryModal({
  listing,
  onClose,
  onOpenFullDetailPage,
}: RealEstateSummaryModalProps) {
  const { startAction } = useUniversalAction();
  const startListingAction = (
    kind: 'visit' | 'restaurant' | 'shop',
    extra: { initialView?: 'menu' | 'reserve' } = {}
  ) => {
    onClose();
    const target = toUniversalActionTarget(listing, kind, extra);
    if (target) startAction(target);
  };
  const [profile, setProfile] = useState<ListingRealEstateProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isTourOpen, setIsTourOpen] = useState(false);
  const [layoutInfo, setLayoutInfo] = useState<{ name: string; siblings: number } | null>(null);
  const nearby = useNearbyEssentials(listing.id);

  const layoutId = profile?.layout_id ?? null;
  useEffect(() => {
    if (!layoutId || !isSupabaseConfigured()) return;
    let active = true;
    (async () => {
      const [{ data: layout }, { count }] = await Promise.all([
        supabase.from('property_layouts').select('name').eq('id', layoutId).maybeSingle(),
        supabase
          .from('listing_real_estate_profiles')
          .select('listing_id', { count: 'exact', head: true })
          .eq('layout_id', layoutId)
          .neq('listing_id', listing.id),
      ]);
      if (active) {
        setLayoutInfo({
          name: (layout as { name?: string } | null)?.name || 'this layout',
          siblings: count ?? 0,
        });
      }
    })().catch(() => {
      // optional enhancement
    });
    return () => {
      active = false;
    };
  }, [layoutId, listing.id]);

  useEffect(() => {
    let active = true;
    async function fetchProfile() {
      if (!isSupabaseConfigured() || !isUuid(listing.id)) {
        if (active) setIsLoading(false);
        return;
      }
      setIsLoading(true);
      try {
        const { data } = await supabase
          .from('listing_real_estate_profiles')
          .select('*')
          .eq('listing_id', listing.id)
          .maybeSingle();
        if (active && data) {
          setProfile(data as ListingRealEstateProfile);
        }
      } finally {
        if (active) setIsLoading(false);
      }
    }
    void fetchProfile();
    return () => {
      active = false;
    };
  }, [listing.id]);

  const summary = (listing.vertical_summary || {}) as Record<string, unknown>;
  // Shared deal label: live profile deal_type → vertical_summary.deal_type → legacy
  // is_rental. Never defaults to 'rent' (Bible Hill plot must read FOR SALE).
  const dealLabel = getRealEstateDealLabel(listing, profile?.deal_type ?? null);

  // Overlay the live profile price/period onto the summary so the shared
  // formatter decides: price <= 0 / price_on_request → 'Price on Req' (never '₹0').
  const priceListing: Listing = profile
    ? {
        ...listing,
        vertical_summary: {
          ...summary,
          ...(profile.price_inr !== null && profile.price_inr !== undefined
            ? { price_inr: profile.price_inr }
            : {}),
          ...(profile.price_period ? { price_period: profile.price_period } : {}),
        },
      }
    : listing;
  const formattedPrice = formatListingPrice(priceListing, { compact: true });

  const pattaStatus =
    profile?.patta_status || String(summary.patta_status || 'not_applicable');
  const pattaVerified = Boolean(
    profile?.patta_verified ?? summary.patta_verified
  );
  const siteVerified = Boolean(profile?.site_verified ?? summary.site_verified);
  const waterSupply =
    profile?.water_supply || String(summary.water_supply || 'municipal');
  const roadAccess =
    profile?.road_access || String(summary.road_access || 'car_accessible');
  const listedByRole =
    profile?.listed_by_role || String(summary.listed_by_role || 'owner');
  const showExactPin = profile ? Boolean(profile.show_exact_pin) : false;

  const boostExp =
    profile?.verified_boost_expires_at ||
    (typeof summary.verified_boost_expires_at === 'string'
      ? summary.verified_boost_expires_at
      : null);
  const isBoosted = Boolean(
    boostExp &&
      !Number.isNaN(Date.parse(boostExp)) &&
      Date.parse(boostExp) > Date.now()
  );

  const tourScenes = normalizePanoramaScenes(
    listing as unknown as Parameters<typeof normalizePanoramaScenes>[0],
    profile
  );
  const roadPill = formatRoadPill(profile);
  const topNearby = nearby ? topNearbyByGroup(nearby, 4) : [];

  const freshnessState = getFreshnessState(
    profile?.freshness_expires_at ||
      (typeof summary.freshness_expires_at === 'string'
        ? summary.freshness_expires_at
        : null)
  );

  return (
    <ListingSummarySheetShell
      listing={listing}
      onClose={onClose}
      testId="real-estate-summary-modal"
      ariaLabel={`Property summary for ${listing.title}`}
      categoryLabel={dealLabel ? `Property · ${dealLabel}` : 'Property'}
      shareVerticalBadge="Real Estate"
      sharePriceLabel={formattedPrice}
      isVerifiedOverride={Boolean(
        siteVerified ||
          pattaVerified ||
          listing.is_verified ||
          listing.verificationStatus === 'verified_demo'
      )}
      verticalBadgeSlot={
        <>
          {dealLabel && (
            <span className="rounded-md bg-violet-600/95 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white shadow-xs backdrop-blur-sm">
              {dealLabel}
            </span>
          )}
          {isBoosted && (
            <span className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white shadow-xs">
              <Sparkles className="h-3 w-3" />
              Featured
            </span>
          )}
        </>
      }
      priceHighlight={
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-lg font-extrabold text-violet-700 dark:text-violet-300 tabular-nums">
            {formattedPrice}
          </span>
          {profile?.is_negotiable && (
            <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
              Negotiable
            </span>
          )}
        </div>
      }
      identityExtraSlot={
        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 font-bold text-[var(--ps-text)]">
            <UserCheck className="h-3 w-3 text-violet-500" />
            {listedByRole === 'agent'
              ? 'Verified Agent'
              : listedByRole === 'builder'
                ? 'Builder'
                : 'Direct Owner'}
          </span>
          {profile?.deposit_inr && Number(profile.deposit_inr) > 0 && (
            <span className="text-[var(--ps-text-muted)]">
              Deposit:{' '}
              <strong className="font-mono text-[var(--ps-text)]">
                ₹{Number(profile.deposit_inr).toLocaleString('en-IN')}
              </strong>
            </span>
          )}
          {freshnessState === 'stale' && (
            <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
              Confirm Availability
            </span>
          )}
        </div>
      }
      shortcuts={[
        {
          key: 'request_visit',
          label: 'Request Site Visit',
          icon: CalendarCheck,
          onClick: () => startListingAction('visit'),
          tone: 'primary',
          testId: 'real-estate-summary-primary-cta',
        },
      ]}
      onOpenFullDetails={() => {
        onClose();
        onOpenFullDetailPage(listing.id);
      }}
    >
      {isLoading ? (
        <div
          className="space-y-2.5"
          data-testid="real-estate-summary-skeleton"
        >
          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="dd-shimmer h-7 w-24 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]"
              />
            ))}
          </div>
          <div className="dd-shimmer h-40 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]" />
        </div>
      ) : (
        <div className="space-y-3">
          {/* Regional Trust & Utility Specs */}
          <div className="flex flex-wrap gap-1.5">
            {pattaStatus !== 'not_applicable' && (
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold ${
                  pattaVerified
                    ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                }`}
              >
                <BadgeCheck className="h-3.5 w-3.5" />
                <span>
                  {PATTA_LABELS[pattaStatus] || pattaStatus}
                  {pattaVerified ? ' ✓' : ''}
                </span>
              </span>
            )}
            {siteVerified && (
              <span className="inline-flex items-center gap-1 rounded-lg border border-violet-500/35 bg-violet-500/12 px-2 py-1 text-[11px] font-bold text-violet-700 dark:text-violet-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Site Verified ✓</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
              <Droplets className="h-3.5 w-3.5" />
              <span>{WATER_LABELS[waterSupply] || waterSupply}</span>
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 text-[11px] font-semibold text-[var(--ps-text)]">
              <Car className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
              <span>{ROAD_LABELS[roadAccess] || roadAccess}</span>
            </span>
            {profile?.power_backup && (
              <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 text-[11px] font-semibold text-[var(--ps-text)]">
                <Zap className="h-3.5 w-3.5 text-amber-500" />
                <span>Power Backup</span>
              </span>
            )}
            {profile?.parking_available && (
              <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 text-[11px] font-semibold text-[var(--ps-text)]">
                <ParkingCircle className="h-3.5 w-3.5 text-emerald-600" />
                <span>Parking</span>
              </span>
            )}
          </div>

          {tourScenes.length > 0 && (
            <button
              type="button"
              data-testid="re-summary-launch-tour"
              onClick={() => setIsTourOpen(true)}
              className="flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl border border-sky-500/35 bg-gradient-to-r from-sky-500/12 to-violet-500/12 px-3 text-left text-sm font-bold text-[var(--ps-text)] hover:border-sky-500/60 cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <View className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                Launch 360° Tour
              </span>
              <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                {tourScenes.length} scene{tourScenes.length === 1 ? '' : 's'}
              </span>
            </button>
          )}

          {(roadPill || profile?.road_frontage_ft || profile?.is_corner_plot) && (
            <div
              data-testid="re-summary-road-strip"
              className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px] text-[var(--ps-text)]"
            >
              <Route className="h-3.5 w-3.5 shrink-0 text-violet-500" />
              {roadPill && <span className="font-semibold">{roadPill}</span>}
              {profile?.road_frontage_ft !== null &&
                profile?.road_frontage_ft !== undefined &&
                Number(profile.road_frontage_ft) > 0 && (
                  <span className="text-[var(--ps-text-muted)]">
                    Frontage {Number(profile.road_frontage_ft)} ft
                  </span>
                )}
              {profile?.is_corner_plot && (
                <span className="rounded-md bg-amber-500/12 px-1.5 py-0.5 font-bold text-amber-700 dark:text-amber-300">
                  Corner Plot
                </span>
              )}
            </div>
          )}

          {topNearby.length > 0 && (
            <div data-testid="re-summary-nearby" className="grid grid-cols-2 gap-1.5">
              {topNearby.map((item) => (
                <div
                  key={item.id}
                  className="min-w-0 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-1.5"
                >
                  <div className="text-[9.5px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    {NEARBY_GROUP_SHORT[item.group]} · {formatNearbyDistance(item)}
                  </div>
                  <div className="truncate text-[11px] font-semibold text-[var(--ps-text)]">
                    {item.title}
                  </div>
                </div>
              ))}
            </div>
          )}

          {layoutId && (
            <LayoutPlotSwitcherChip listingId={listing.id} layoutId={layoutId} onNavigate={() => onClose()} />
          )}

          {layoutInfo && layoutInfo.siblings > 0 && (
            <Link
              href={`/listing/${listing.id}#layout-plots`}
              data-testid="re-summary-layout-siblings"
              onClick={() => onClose()}
              className="flex min-h-[44px] items-center justify-between rounded-xl border border-violet-500/30 bg-violet-500/8 px-3 text-xs font-bold text-violet-700 dark:text-violet-300 hover:bg-violet-500/14"
            >
              <span>
                View {layoutInfo.siblings} other plot{layoutInfo.siblings === 1 ? '' : 's'} in {layoutInfo.name}
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}

          {/* Interactive Location & Guaranteed Polygon Mini-Map */}

          {/* Approximate Location Privacy Notice */}
          {!showExactPin && (
            <div className="flex items-start gap-2 rounded-xl border border-violet-500/25 bg-violet-500/8 px-3 py-2 text-[11px] text-violet-900 dark:text-violet-200">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-600 dark:text-violet-400" />
              <span>
                Approximate neighborhood pin (~180m) shown for owner privacy.
                Exact doorstep &amp; contact unlock once your site visit is
                accepted.
              </span>
            </div>
          )}
        </div>
      )}
      <VirtualTourImmersiveModal
        open={isTourOpen}
        scenes={tourScenes}
        title={listing.title}
        onClose={() => setIsTourOpen(false)}
      />
    </ListingSummarySheetShell>
  );
}
