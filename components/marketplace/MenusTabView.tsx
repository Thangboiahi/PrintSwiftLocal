'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  BadgeCheck,
  CalendarDays,
  Flame,
  MapPin,
  Minus,
  Plus,
  Sparkles,
  Star,
  Truck,
  UtensilsCrossed,
} from 'lucide-react';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { ShareButton } from '@/components/ui/ShareButton';
import { MarketplaceGridSkeleton } from '@/components/shared/Skeletons';
import { DietIndicatorSquare } from '@/components/verticals/restaurants/RestaurantSummaryModal';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { formatLocalityBreadcrumb } from '@/lib/geography/localityTree';
import type { HubLocalityItem } from '@/lib/config/types';
import type { RestaurantMenuItem } from '@/lib/commerce/types';
import {
  computeDistanceMeters,
  formatDistanceLabel,
  formatInr,
  type CommerceKitchenCard,
  type UserGeoCoords,
} from '@/components/marketplace/commerce-hub-types';

export interface MenusTabViewProps {
  kitchens: CommerceKitchenCard[];
  isLoading: boolean;
  activeHubName: string;
  hubLocalities: HubLocalityItem[];
  userCoords: UserGeoCoords | null;
  vegOnly: boolean;
  hasActiveFilters: boolean;
  getDishTotalQty: (listingId: string, dishId: string) => number;
  onQuickAddDish: (kitchen: CommerceKitchenCard, dish: RestaurantMenuItem) => void;
  onDecrementDish: (kitchen: CommerceKitchenCard, dish: RestaurantMenuItem) => void;
  onOpenFullMenu: (kitchen: CommerceKitchenCard) => void;
  onResetFilters: () => void;
}

function DishRailThumb({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]">
        <DDoodleLogo variant="icon" size={24} />
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  );
}

export function MenusTabView({
  kitchens,
  isLoading,
  activeHubName,
  hubLocalities,
  userCoords,
  vegOnly,
  hasActiveFilters,
  getDishTotalQty,
  onQuickAddDish,
  onDecrementDish,
  onOpenFullMenu,
  onResetFilters,
}: MenusTabViewProps) {
  if (isLoading) {
    return <MarketplaceGridSkeleton count={4} />;
  }

  if (kitchens.length === 0) {
    return (
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 sm:p-10 text-center space-y-3">
        <div className="w-11 h-11 mx-auto rounded-xl bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] flex items-center justify-center text-[var(--ps-text-muted)]">
          <UtensilsCrossed className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-bold text-[var(--ps-text)]">
            No matching kitchens in {activeHubName}
          </h2>
          <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
            {hasActiveFilters
              ? 'Try clearing a craving, fulfillment, or Veg Only filter to see more open kitchens.'
              : 'Local restaurants, cafés, and bakeries will appear here once their menus are live.'}
          </p>
        </div>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={onResetFilters}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold hover:opacity-95 transition-opacity cursor-pointer"
          >
            Reset Filters
          </button>
        )}
      </div>
    );
  }

  return (
    <section
      data-testid="marketplace-menus-tab-content"
      className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 sm:gap-4"
    >
      {kitchens.map((kitchen) => {
        const cleanTitle = splitSamplePrefix(kitchen.title).title;
        const localityLabel =
          formatLocalityBreadcrumb(kitchen.locality, hubLocalities) ||
          kitchen.locality;
        const distanceLabel = formatDistanceLabel(
          computeDistanceMeters(userCoords, kitchen.lat, kitchen.lng)
        );
        const railDishes = (
          vegOnly
            ? kitchen.popularDishes.filter((d) => d.diet_type === 'veg')
            : kitchen.popularDishes
        ).slice(0, 6);

        const statusDotClass = kitchen.canOrderOnline
          ? 'bg-emerald-500'
          : kitchen.isKitchenPaused
            ? 'bg-amber-500'
            : 'bg-rose-500';
        const statusText = kitchen.canOrderOnline
          ? `Open · ~${kitchen.prepTimeMins}m`
          : kitchen.isKitchenPaused
            ? 'Kitchen Paused'
            : 'Closed';
        const statusTextClass = kitchen.canOrderOnline
          ? 'text-emerald-700 dark:text-emerald-400'
          : kitchen.isKitchenPaused
            ? 'text-amber-700 dark:text-amber-400'
            : 'text-rose-600 dark:text-rose-400';

        return (
          <article
            key={kitchen.listingId}
            data-testid={`kitchen-card-${kitchen.listingId}`}
            className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 flex flex-col justify-between gap-3 transition-colors hover:border-[var(--ps-accent)]/50"
          >
            {/* Kitchen Header */}
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h2 className="text-sm sm:text-base font-bold text-[var(--ps-text)] truncate">
                      {cleanTitle}
                    </h2>
                    {kitchen.isVerified && (
                      <BadgeCheck
                        className="w-4 h-4 text-[var(--ps-accent)] shrink-0"
                        aria-label="Verified kitchen"
                      />
                    )}
                    {kitchen.isPureVeg && (
                      <DietIndicatorSquare diet="veg" />
                    )}
                  </div>

                  {/* Live status + rating + avg cost */}
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    <span className={`inline-flex items-center gap-1 font-semibold ${statusTextClass}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
                      <span>{statusText}</span>
                    </span>
                    {kitchen.rating !== null && kitchen.rating > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-0.5 font-bold text-[var(--ps-text)] tabular-nums">
                          <Star
                            className="w-3 h-3 fill-amber-500 text-amber-500"
                            aria-hidden="true"
                          />
                          <span>{kitchen.rating.toFixed(1)}</span>
                        </span>
                      </>
                    )}
                    {kitchen.avgCostForTwo > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {formatInr(kitchen.avgCostForTwo)} for 2
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-[140px]">{localityLabel}</span>
                    {distanceLabel && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums shrink-0">{distanceLabel}</span>
                      </>
                    )}
                  </div>
                </div>

                <ShareButton
                  compact
                  title={cleanTitle}
                  subtitle={kitchen.cuisines.slice(0, 2).join(' · ') || 'Kitchen Menu'}
                  text={`Order from ${cleanTitle} (${localityLabel}) on DD oodle`}
                  url={`/listing/${encodeURIComponent(kitchen.listingId)}?tab=menu`}
                  imageUrl={kitchen.coverImage || null}
                  categoryLabel={kitchen.cuisines[0] || 'Food & Dining'}
                  verticalBadge="Menus"
                  locality={kitchen.locality}
                  label={`Share ${cleanTitle}`}
                />
              </div>

              {/* Fulfillment Cues */}
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                {kitchen.canDispatchPnd && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[var(--ps-text)]">
                    <Truck className="w-2.5 h-2.5 text-[var(--ps-accent)]" aria-hidden="true" />
                    <span>Delivery</span>
                  </span>
                )}
                {kitchen.allowTakeaway && (
                  <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[var(--ps-text-muted)]">
                    Takeaway
                  </span>
                )}
                {kitchen.canBookTable && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[var(--ps-text-muted)]">
                    <CalendarDays className="w-2.5 h-2.5" aria-hidden="true" />
                    <span>Table</span>
                  </span>
                )}
                {kitchen.cuisines.slice(0, 2).map((cuisine) => (
                  <span
                    key={cuisine}
                    className="text-[11px] font-normal text-[var(--ps-text-muted)] truncate max-w-[120px]"
                  >
                    · {cuisine}
                  </span>
                ))}
              </div>
            </div>

            {/* Swipeable Popular Dishes Rail */}
            {railDishes.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-[var(--ps-text-muted)] uppercase tracking-wider text-[10px]">
                    Popular Dishes
                  </span>
                  <span className="text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                    {kitchen.menuItems.length} on menu
                  </span>
                </div>

                <div className="flex gap-2.5 overflow-x-auto no-scrollbar overscroll-contain -mx-1 px-1 pb-1">
                  {railDishes.map((dish) => {
                    const qty = getDishTotalQty(kitchen.listingId, dish.id);
                    const hasCustom =
                      dish.variants.length > 0 || dish.addons.length > 0;
                    const canAddDish = kitchen.canOrderOnline && dish.in_stock;

                    return (
                      <div
                        key={dish.id}
                        data-testid={`popular-dish-mini-${dish.id}`}
                        className="w-[152px] shrink-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] overflow-hidden flex flex-col justify-between"
                      >
                        <div>
                          <div className="relative h-24 w-full bg-[var(--ps-surface-alt)] overflow-hidden">
                            <DishRailThumb src={dish.image_url} alt={dish.name} />
                            <div className="absolute top-1.5 left-1.5 flex items-center gap-1">
                              <span className="rounded bg-[var(--ps-surface)]/92 p-0.5 shadow-2xs">
                                <DietIndicatorSquare diet={dish.diet_type} />
                              </span>
                              {dish.is_bestseller && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-[var(--ps-surface)]/92 px-1 py-0.5 text-[9px] font-bold text-amber-600 dark:text-amber-400">
                                  <Sparkles className="w-2.5 h-2.5" />
                                  Top
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="p-2 space-y-1">
                            <div className="flex items-start justify-between gap-1">
                              <p className="text-xs font-semibold text-[var(--ps-text)] leading-snug line-clamp-2 min-h-[2rem]">
                                {dish.name}
                              </p>
                              {dish.is_spicy && (
                                <Flame
                                  className="w-3 h-3 text-rose-500 shrink-0 mt-0.5"
                                  aria-label="Spicy"
                                />
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="px-2 pb-2 flex items-center justify-between gap-1.5">
                          <div className="min-w-0">
                            <span className="block text-xs font-extrabold text-[var(--ps-text)] tabular-nums">
                              {formatInr(dish.base_price_inr)}
                            </span>
                            {hasCustom && (
                              <span className="block text-[9px] text-[var(--ps-text-muted)] leading-none">
                                Custom
                              </span>
                            )}
                          </div>

                          {canAddDish ? (
                            qty > 0 ? (
                              <motion.div
                                layout
                                initial={{ scale: 0.9 }}
                                animate={{ scale: 1 }}
                                transition={{
                                  type: 'spring',
                                  stiffness: 520,
                                  damping: 30,
                                }}
                                className="inline-flex items-center rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] h-8 px-0.5"
                              >
                                <button
                                  type="button"
                                  onClick={() => onDecrementDish(kitchen, dish)}
                                  aria-label={`Remove one ${dish.name}`}
                                  className="h-7 w-7 rounded-md hover:bg-black/15 inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="text-[11px] font-extrabold tabular-nums px-1">
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onQuickAddDish(kitchen, dish)}
                                  aria-label={`Add one more ${dish.name}`}
                                  className="h-7 w-7 rounded-md hover:bg-black/15 inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </motion.div>
                            ) : (
                              <motion.button
                                type="button"
                                whileTap={{ scale: 0.92 }}
                                onClick={() => onQuickAddDish(kitchen, dish)}
                                aria-label={`Add ${dish.name} to basket`}
                                className="h-8 px-2.5 rounded-lg border border-[var(--ps-accent)]/45 bg-[var(--ps-surface)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)] text-xs font-bold text-[var(--ps-text)] inline-flex items-center gap-0.5 transition-colors cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </motion.button>
                            )
                          ) : (
                            <span className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                              Closed
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Kitchen Card Footer */}
            <div className="pt-2 border-t border-[var(--ps-border)]/70 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Link
                  href={`/explore?listing=${encodeURIComponent(kitchen.listingId)}`}
                  className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center gap-1 transition-colors"
                >
                  <MapPin className="w-3.5 h-3.5 text-[var(--ps-accent)]" aria-hidden="true" />
                  <span>Map</span>
                </Link>

                {kitchen.canBookTable && (
                  <Link
                    href={`/bookings?tab=tables&q=${encodeURIComponent(cleanTitle)}`}
                    className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center gap-1.5 transition-colors"
                  >
                    <CalendarDays
                      className="w-3.5 h-3.5 text-[var(--ps-accent)]"
                      aria-hidden="true"
                    />
                    <span>Reserve Table</span>
                  </Link>
                )}
              </div>

              <button
                type="button"
                onClick={() => onOpenFullMenu(kitchen)}
                data-testid={`open-full-menu-${kitchen.listingId}`}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer"
              >
                <span>Full Menu</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
