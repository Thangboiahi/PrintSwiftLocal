'use client';

import React from 'react';
import Image from 'next/image';
import { ListingPrimaryActionButton } from '@/components/actions/ListingPrimaryActionButton';
import { useUniversalAction } from '@/components/actions/UniversalActionProvider';
import { toUniversalActionTarget } from '@/lib/discovery/listing-actions';
import {
  BadgeCheck,
  MapPin,
  Package,
  ShoppingBag,
  Star,
  Truck,
} from 'lucide-react';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { supabaseMediaImageLoader } from '@/lib/supabase/storage';
import type { Listing } from '@/lib/types';
import { CardLocalityWithDistance } from '@/components/verticals/CardDistanceContext';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { resolveListingLogoDisplay } from '@/lib/listings/official-branding';
import { resolveListingLiveCapabilities } from '@/lib/verticals/capabilities';

export interface ShopMapCardProps {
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
  /** Pass 1: the "Pick N Drop" pill opens PnD with this shop as Point A. */
  onStartPickNDrop?: () => void;
}

export function ShopMapCard({
  item,
  isHovered,
  isSelected,
  isMobileLandscape,
  showOutsideViewportBadge = false,
  onMouseEnter,
  onMouseLeave,
  onOpenSummary,
  onStartPickNDrop,
}: ShopMapCardProps) {
  const { startAction } = useUniversalAction();
  const handleStartPnd = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onStartPickNDrop) {
      onStartPickNDrop();
      return;
    }
    const target = toUniversalActionTarget(item, 'pnd');
    if (target) startAction(target);
  };

  const summary = (item.vertical_summary || {}) as Record<string, unknown>;
  const inStockCount = Math.max(
    0,
    Number(summary.in_stock_count ?? summary.item_count ?? 0)
  );
  const startingPriceInr = Number(summary.starting_price_inr ?? 0);
  const isAccepting = summary.is_accepting_orders !== false;
  const allowDelivery = resolveListingLiveCapabilities(item).supportsPickNDrop;
  const prepTimeMins = Math.max(5, Number(summary.prep_time_mins ?? 15));
  const storeVerified = Boolean(
    summary.store_verified ||
      item.is_verified ||
      item.verificationStatus === 'verified_demo'
  );
  const logoDisplay = resolveListingLogoDisplay(item);
  const coverUrl = logoDisplay.thumbnailUrl || '';
  const cleanTitle = splitSamplePrefix(item.title).title;

  return (
    <div
      data-testid={`shop-map-card-${item.id}`}
      data-listing-id={item.id}
      data-listing-vertical="shop_catalogue"
      data-selected={isSelected ? 'true' : 'false'}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={onOpenSummary}
      className={`group relative w-full min-w-0 max-w-[440px] mx-auto rounded-2xl border transition-all duration-150 ease-out cursor-pointer ${
        isMobileLandscape ? 'p-2.5 gap-2' : 'p-2.5 sm:p-3 gap-2'
      } flex flex-col justify-between bg-[var(--ps-surface)] ${
        isSelected
          ? 'border-sky-600 dark:border-sky-400 ring-1 ring-sky-500/30 shadow-sm'
          : isHovered
            ? 'border-sky-500/60 dark:border-sky-500/50 shadow-sm'
            : 'border-[var(--ps-border)] hover:border-sky-500/50 shadow-2xs'
      }`}
    >
      {/* Top Row: Thumbnail + Verified Dot, Title, Locality & Distance, Compact Status/Price/Rating + Pick N Drop Pills */}
      <div className="flex items-start gap-2.5">
        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-sky-500/25 bg-sky-500/10">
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
            <div className="flex h-full w-full items-center justify-center text-sky-700 dark:text-sky-300">
              <ShoppingBag className="h-6 w-6" aria-hidden="true" />
            </div>
          )}
          {storeVerified && (
            <span
              title="Verified Storefront"
              className="pointer-events-none absolute top-1 left-1 inline-flex h-4.5 w-4.5 items-center justify-center rounded-full bg-emerald-600 text-white shadow-xs ring-2 ring-[var(--ps-surface)]"
            >
              <BadgeCheck className="h-2.5 w-2.5" aria-hidden="true" />
            </span>
          )}
          <span
            aria-hidden="true"
            className="absolute bottom-1 right-1 inline-flex h-4.5 w-4.5 items-center justify-center rounded-md bg-sky-600 text-white shadow-xs"
          >
            <ShoppingBag className="h-2.5 w-2.5" />
          </span>
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="line-clamp-1 text-xs sm:text-sm font-bold tracking-tight text-[var(--ps-text)] group-hover:text-sky-700 dark:group-hover:text-sky-300 transition-colors">
            {cleanTitle}
          </h3>

          <div className="flex items-center gap-1 text-[11px] text-[var(--ps-text-muted)] min-w-0">
            <MapPin className="h-3 w-3 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <CardLocalityWithDistance locality={item.locality} />
          </div>

          <div className="flex flex-wrap items-center gap-1 text-[10px]">
            <span
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-bold ${
                isAccepting
                  ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isAccepting ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              {isAccepting ? `Open · ${prepTimeMins}m` : 'Paused'}
            </span>
            {startingPriceInr > 0 && (
              <span className="inline-flex items-center rounded-md bg-sky-500/10 px-1.5 py-0.5 font-mono font-bold text-sky-700 dark:text-sky-300 tabular-nums">
                From ₹{startingPriceInr.toLocaleString('en-IN')}
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-semibold text-[var(--ps-text-muted)]">
              <Package className="h-2.5 w-2.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              {inStockCount} {inStockCount === 1 ? 'Item' : 'Items'}
            </span>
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

      {/* Bottom CTA Row: Single Primary Action + Optional Clickable Pick N Drop Pill */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center gap-1.5 pt-2 border-t border-[var(--ps-border)]/70"
      >
        {allowDelivery && (
          <button
            type="button"
            onClick={handleStartPnd}
            aria-label={`Pick N Drop from ${cleanTitle}`}
            data-testid={`shop-pnd-pill-${item.id}`}
            className="inline-flex h-8 sm:h-9 shrink-0 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/20 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Truck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Pick N Drop</span>
          </button>
        )}

        <ListingPrimaryActionButton
          listing={item}
          testId={`shop-quick-cta-${item.id}`}
          className="inline-flex h-8 sm:h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0369a1] px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#075985] whitespace-nowrap"
        />
      </div>
    </div>
  );
}

export default ShopMapCard;
