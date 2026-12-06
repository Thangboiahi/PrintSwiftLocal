'use client';

import React from 'react';
import Image from 'next/image';
import { ListingPrimaryActionButton } from '@/components/actions/ListingPrimaryActionButton';
import {
  BadgeCheck,
  MapPin,
  Star,
  Truck,
  UtensilsCrossed,
} from 'lucide-react';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { supabaseMediaImageLoader } from '@/lib/supabase/storage';
import type { Listing } from '@/lib/types';
import { CardLocalityWithDistance } from '@/components/verticals/CardDistanceContext';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { resolveListingLogoDisplay } from '@/lib/listings/official-branding';
import { resolveListingLiveCapabilities } from '@/lib/verticals/capabilities';

export interface RestaurantMapCardProps {
  item: Listing;
  isSaved: boolean;
  isHovered: boolean;
  isSelected: boolean;
  isMobileLandscape: boolean;
  showOutsideViewportBadge?: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenSummary: () => void;
  onCenterOnMap: () => void;
  onToggleSave: () => void;
}

export function RestaurantMapCard({
  item,
  isHovered,
  isSelected,
  isMobileLandscape,
  showOutsideViewportBadge = false,
  onMouseEnter,
  onMouseLeave,
  onOpenSummary,
}: RestaurantMapCardProps) {
  const summary = (item.vertical_summary || {}) as Record<string, unknown>;
  const avgCost = Math.max(0, Number(summary.avg_cost_for_two_inr ?? 300));
  const isPureVeg = Boolean(summary.is_pure_veg);
  const isKitchenOpen = summary.is_kitchen_open !== false;
  const prepTimeMins = Math.max(5, Number(summary.prep_time_mins ?? 25));
  const fssaiVerified = Boolean(
    summary.fssai_verified ||
      item.is_verified ||
      item.verificationStatus === 'verified_demo'
  );
  const allowDelivery = resolveListingLiveCapabilities(item).supportsPickNDrop;
  const logoDisplay = resolveListingLogoDisplay(item);
  const coverUrl = logoDisplay.thumbnailUrl || '';
  const cleanTitle = splitSamplePrefix(item.title).title;

  return (
    <div
      data-testid={`restaurant-map-card-${item.id}`}
      data-listing-id={item.id}
      data-listing-vertical="restaurant_food"
      data-selected={isSelected ? 'true' : 'false'}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={onOpenSummary}
      className={`group relative w-full min-w-0 max-w-[440px] mx-auto rounded-2xl border transition-all duration-150 ease-out cursor-pointer ${
        isMobileLandscape ? 'p-2.5 gap-2' : 'p-2.5 sm:p-3 gap-2'
      } flex flex-col justify-between bg-[var(--ps-surface)] ${
        isSelected
          ? 'border-orange-600 dark:border-orange-400 ring-1 ring-orange-500/30 shadow-sm'
          : isHovered
            ? 'border-orange-500/60 dark:border-orange-500/50 shadow-sm'
            : 'border-[var(--ps-border)] hover:border-orange-500/50 shadow-2xs'
      }`}
    >
      {/* Top Row: Thumbnail + Verified Dot, Title, Locality & Distance, Compact Status/Price/Rating Pills */}
      <div className="flex items-start gap-2.5">
        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-orange-500/25 bg-orange-500/10">
          {logoDisplay.useOfficialDDoodleLogo ? (
            <div
              role="img"
              aria-label={`${cleanTitle} — Official DD oodle`}
              data-testid="ddoodle-official-logo"
              className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[var(--ps-surface)] to-[var(--ps-surface-alt)]"
            >
              <DDoodleLogo variant="icon" size={30} />
            </div>
          ) : coverUrl ? (
            <Image
              loader={supabaseMediaImageLoader}
              unoptimized={false}
              src={coverUrl}
              alt={cleanTitle}
              fill
              sizes="64px"
              referrerPolicy="no-referrer"
              className="object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-orange-700 dark:text-orange-300">
              <UtensilsCrossed className="h-6 w-6" aria-hidden="true" />
            </div>
          )}
          {fssaiVerified && (
            <span
              title="FSSAI / Verified Kitchen"
              className="pointer-events-none absolute top-1 left-1 inline-flex h-4.5 w-4.5 items-center justify-center rounded-full bg-emerald-600 text-white shadow-xs ring-2 ring-[var(--ps-surface)]"
            >
              <BadgeCheck className="h-2.5 w-2.5" aria-hidden="true" />
            </span>
          )}
          <span
            aria-hidden="true"
            className="absolute bottom-1 right-1 inline-flex h-4.5 w-4.5 items-center justify-center rounded-md bg-orange-600 text-white shadow-xs"
          >
            <UtensilsCrossed className="h-2.5 w-2.5" />
          </span>
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="line-clamp-1 text-xs sm:text-sm font-bold tracking-tight text-[var(--ps-text)] group-hover:text-orange-700 dark:group-hover:text-orange-300 transition-colors">
            {cleanTitle}
          </h3>

          <div className="flex items-center gap-1 text-[11px] text-[var(--ps-text-muted)] min-w-0">
            <MapPin className="h-3 w-3 shrink-0 text-orange-600 dark:text-orange-400" aria-hidden="true" />
            <CardLocalityWithDistance locality={item.locality} />
          </div>

          <div className="flex flex-wrap items-center gap-1 text-[10px]">
            <span
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-bold ${
                isKitchenOpen
                  ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isKitchenOpen ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              {isKitchenOpen ? `Open · ~${prepTimeMins}m` : 'Paused'}
            </span>
            {avgCost > 0 && (
              <span className="inline-flex items-center rounded-md bg-orange-500/10 px-1.5 py-0.5 font-mono font-bold text-orange-800 dark:text-orange-300 tabular-nums">
                ₹{avgCost} for 2
              </span>
            )}
            {isPureVeg && (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 font-bold text-emerald-800 dark:text-emerald-300">
                Pure Veg
              </span>
            )}
            {allowDelivery && (
              <span className="inline-flex items-center gap-0.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-semibold text-[var(--ps-text-muted)]">
                <Truck className="h-2.5 w-2.5 text-orange-600 dark:text-orange-400" aria-hidden="true" />
                Delivery
              </span>
            )}
            {Number(item.rating || 0) > 0 && (
              <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/10 px-1.5 py-0.5 font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                <Star className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                {Number(item.rating).toFixed(1)}
              </span>
            )}
            {showOutsideViewportBadge && (
              <span className="rounded-md border border-amber-500/20 bg-amber-500/10 px-1.5 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                Outside View
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Single 44px+ Primary Action CTA (Secondary actions live in RestaurantSummaryModal) */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="pt-2 border-t border-[var(--ps-border)]/70"
      >
        <ListingPrimaryActionButton
          listing={item}
          testId={`restaurant-quick-cta-${item.id}`}
          className="inline-flex h-8 sm:h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[#c2410c] px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#9a3412] whitespace-nowrap"
        />
      </div>
    </div>
  );
}

export default RestaurantMapCard;
