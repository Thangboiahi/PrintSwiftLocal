'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import {
  BedDouble,
  Check,
  Clock,
  Eye,
  Flame,
  LayoutGrid,
  MapPin,
  Package,
  PanelTop,
  ShoppingBag,
  Star,
  Truck,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { ListingSummarySheetPreviewContext } from '@/components/discovery/ListingSummarySheetShell';
import { MapCardRegistry } from '@/components/verticals/MapCardRegistry';
import { SummaryModalRegistry } from '@/components/verticals/SummaryModalRegistry';
import { useModalLock } from '@/hooks/useModalLock';
import type { PrintProfileBadgeSummary } from '@/lib/print-orders/client-helpers';
import { supabaseMediaImageLoader } from '@/lib/supabase/storage';
import type { Listing } from '@/lib/types';

export interface ConsolePreviewShopProduct {
  id?: string;
  title: string;
  description?: string | null;
  category?: string | null;
  shopCategoryTag?: string | null;
  price: number;
  unit?: string | null;
  unitLabel?: string | null;
  stockCount?: number | null;
  skuVariantNote?: string | null;
  inStock: boolean;
  isPublished?: boolean;
  supportsPickNDrop?: boolean;
  thumbnailUrl?: string | null;
  shopTitle?: string | null;
  locality?: string | null;
}

export interface ConsolePreviewMenuItem {
  id?: string;
  name: string;
  categoryName: string;
  description?: string | null;
  dietType: 'veg' | 'egg' | 'non_veg';
  basePriceInr: number;
  mealSlot?: string | null;
  spiceLevel?: string | null;
  prepTimeMins?: number | null;
  portionNote?: string | null;
  imageUrl?: string | null;
  isBestseller?: boolean;
  isSpicy?: boolean;
  inStock: boolean;
  variants?: Array<{ key: string; label: string; price_inr: number }>;
  addons?: Array<{ key: string; label: string; price_inr: number }>;
  restaurantTitle?: string | null;
  locality?: string | null;
}

export interface ConsolePreviewBookingResource {
  id?: string;
  name: string;
  description?: string | null;
  bookingUnit: string;
  resourceType?: string | null;
  surfaceType?: string | null;
  teamSizeLabel?: string | null;
  slotDurationMins?: number | null;
  openHour?: number | null;
  closeHour?: number | null;
  totalUnits?: number | null;
  maxGuests?: number | null;
  baseRateInr: number;
  peakRateInr?: number | null;
  peakStartHour?: number | null;
  peakEndHour?: number | null;
  advancePercent?: number | null;
  floodlightIncluded?: boolean;
  coverPhotoUrl?: string | null;
  isActive: boolean;
  addons?: Array<{
    key: string;
    label: string;
    price_inr: number;
    per_unit?: boolean;
  }>;
  venueTitle?: string | null;
  locality?: string | null;
  isHotel?: boolean;
}

export type ConsolePreviewTarget =
  | {
      kind: 'listing';
      listing: Listing;
      printProfile?: PrintProfileBadgeSummary | null;
      isNewBookingListing?: boolean;
      isDraft?: boolean;
      subtitle?: string;
    }
  | {
      kind: 'shop_product';
      product: ConsolePreviewShopProduct;
      isDraft?: boolean;
      subtitle?: string;
    }
  | {
      kind: 'menu_item';
      dish: ConsolePreviewMenuItem;
      isDraft?: boolean;
      subtitle?: string;
    }
  | {
      kind: 'booking_resource';
      resource: ConsolePreviewBookingResource;
      isDraft?: boolean;
      subtitle?: string;
    };

export interface ConsoleLivePreviewModalProps {
  target: ConsolePreviewTarget | null;
  onClose: () => void;
}

function formatHour(hour: number | null | undefined, fallback: number): string {
  const h = Number.isFinite(Number(hour)) ? Number(hour) : fallback;
  const clamped = ((h % 24) + 24) % 24;
  if (clamped === 0) return '12:00 AM';
  if (clamped === 12) return '12:00 PM';
  return clamped > 12 ? `${clamped - 12}:00 PM` : `${clamped}:00 AM`;
}

function ShopProductPreviewView({
  product,
}: {
  product: ConsolePreviewShopProduct;
}) {
  const unitDisplay = (product.unitLabel || product.unit || 'per item').trim();
  const categoryBadge = (
    product.shopCategoryTag ||
    product.category ||
    'General'
  ).trim();
  const formattedPrice = `₹${Number(product.price || 0).toLocaleString('en-IN')}`;

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6 space-y-5">
      <div className="overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-lg">
        <div className="grid grid-cols-1 md:grid-cols-12">
          {/* Product Media Column */}
          <div className="relative md:col-span-5 min-h-[240px] bg-[var(--ps-surface-alt)] flex items-center justify-center border-b md:border-b-0 md:border-r border-[var(--ps-border)]">
            {product.thumbnailUrl ? (
              <Image
                loader={supabaseMediaImageLoader}
                src={product.thumbnailUrl}
                alt={product.title || 'Product preview'}
                fill
                sizes="(max-width: 768px) 100vw, 340px"
                className="object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-[var(--ps-text-muted)]">
                <ShoppingBag className="h-12 w-12 opacity-40" />
                <span className="text-xs font-medium">
                  Product Photo Preview
                </span>
              </div>
            )}
            <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
              <span className="rounded-lg bg-slate-950/85 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur-sm">
                {categoryBadge}
              </span>
              {product.supportsPickNDrop !== false && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/95 px-2 py-1 text-[10px] font-bold text-white shadow-sm">
                  <Truck className="h-3 w-3" />
                  Pick N Drop Ready
                </span>
              )}
            </div>
          </div>

          {/* Product Details Column */}
          <div className="md:col-span-7 p-5 sm:p-6 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {product.shopTitle ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ps-text-muted)]">
                    <Package className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>{product.shopTitle}</span>
                    {product.locality ? (
                      <>
                        <span>·</span>
                        <MapPin className="h-3 w-3" />
                        <span>{product.locality}</span>
                      </>
                    ) : null}
                  </span>
                ) : (
                  <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                    Storefront Catalogue Item
                  </span>
                )}
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold border ${
                    product.inStock
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      product.inStock ? 'bg-emerald-500' : 'bg-rose-500'
                    }`}
                  />
                  {product.inStock ? 'In Stock' : 'Out of Stock'}
                </span>
              </div>

              <h2 className="text-xl sm:text-2xl font-extrabold text-[var(--ps-text)] leading-tight">
                {product.title.trim() || 'Untitled Product'}
              </h2>

              <div className="flex items-baseline gap-2 pt-1">
                <span className="text-2xl sm:text-3xl font-extrabold text-[var(--ps-text)] tabular-nums">
                  {formattedPrice}
                </span>
                <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                  / {unitDisplay}
                </span>
              </div>

              {(product.skuVariantNote ||
                (typeof product.stockCount === 'number' &&
                  Number.isFinite(product.stockCount))) && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {product.skuVariantNote ? (
                    <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 py-1 text-xs font-medium text-[var(--ps-text)]">
                      Variant / SKU: {product.skuVariantNote}
                    </span>
                  ) : null}
                  {typeof product.stockCount === 'number' &&
                  Number.isFinite(product.stockCount) ? (
                    <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 py-1 text-xs font-medium text-[var(--ps-text-muted)]">
                      Available Qty: {product.stockCount}
                    </span>
                  ) : null}
                </div>
              )}

              <p className="text-sm text-[var(--ps-text-muted)] leading-relaxed pt-1 whitespace-pre-line">
                {product.description?.trim() ||
                  'No product description provided yet. Add specifications, brand details, or pack size notes in the editor.'}
              </p>
            </div>

            {/* Disabled Interactive Storefront Actions in Preview Mode */}
            <div className="pt-4 border-t border-[var(--ps-border)] space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled
                  className="min-h-[44px] w-full rounded-xl bg-[var(--btn-primary-bg)] px-4 py-2.5 text-xs font-bold text-[var(--btn-primary-fg)] opacity-75 cursor-not-allowed flex items-center justify-center gap-2"
                >
                  <ShoppingBag className="h-4 w-4" />
                  <span>Add to Cart ({formattedPrice})</span>
                </button>
                <button
                  type="button"
                  disabled
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-4 py-2.5 text-xs font-bold text-[var(--ps-text)] opacity-75 cursor-not-allowed flex items-center justify-center gap-2"
                >
                  <Truck className="h-4 w-4 text-emerald-600" />
                  <span>Order via Pick N Drop</span>
                </button>
              </div>
              <p className="text-[11px] text-center text-[var(--ps-text-muted)]">
                Interactive checkout buttons are disabled in Live Preview mode.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function MenuItemPreviewView({ dish }: { dish: ConsolePreviewMenuItem }) {
  const variants = useMemo(
    () => (Array.isArray(dish.variants) ? dish.variants : []),
    [dish.variants]
  );
  const addons = useMemo(
    () => (Array.isArray(dish.addons) ? dish.addons : []),
    [dish.addons]
  );

  const [selectedVariantKey, setSelectedVariantKey] = useState<string | null>(
    () => variants[0]?.key ?? null
  );
  const [selectedAddonKeys, setSelectedAddonKeys] = useState<string[]>([]);

  const activeVariant = useMemo(
    () => variants.find((v) => v.key === selectedVariantKey) ?? variants[0] ?? null,
    [variants, selectedVariantKey]
  );

  const totalPreviewPrice = useMemo(() => {
    const base = activeVariant
      ? Number(activeVariant.price_inr || 0)
      : Number(dish.basePriceInr || 0);
    const addonSum = addons
      .filter((a) => selectedAddonKeys.includes(a.key))
      .reduce((acc, a) => acc + Number(a.price_inr || 0), 0);
    return base + addonSum;
  }, [activeVariant, dish.basePriceInr, addons, selectedAddonKeys]);

  const dietMeta =
    dish.dietType === 'veg'
      ? {
          label: 'Pure Veg',
          dotClass: 'bg-emerald-600',
          borderClass: 'border-emerald-600',
          badgeClass:
            'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
        }
      : dish.dietType === 'egg'
        ? {
            label: 'Contains Egg',
            dotClass: 'bg-amber-500',
            borderClass: 'border-amber-500',
            badgeClass:
              'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
          }
        : {
            label: 'Non-Veg',
            dotClass: 'bg-rose-600',
            borderClass: 'border-rose-600',
            badgeClass:
              'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
          };

  return (
    <div className="mx-auto max-w-2xl p-4 sm:p-6 space-y-5">
      <div className="overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-lg">
        {/* Dish Header Card matching RestaurantMenuClient */}
        <div className="p-5 sm:p-6 flex flex-col sm:flex-row gap-5 border-b border-[var(--ps-border)]">
          <div className="flex-1 min-w-0 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex h-4 w-4 items-center justify-center rounded-sm border-2 ${dietMeta.borderClass}`}
                title={dietMeta.label}
              >
                <span className={`h-2 w-2 rounded-full ${dietMeta.dotClass}`} />
              </span>
              <span
                className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${dietMeta.badgeClass}`}
              >
                {dietMeta.label}
              </span>
              <span className="rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                {dish.categoryName || 'Main Course'}
              </span>
              {dish.isBestseller && (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300 border border-amber-500/30">
                  <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                  Bestseller
                </span>
              )}
              {(dish.isSpicy ||
                dish.spiceLevel === 'medium' ||
                dish.spiceLevel === 'hot') && (
                <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300 border border-rose-500/30">
                  <Flame className="h-3 w-3" />
                  {dish.spiceLevel === 'hot' ? 'Fiery Hot' : 'Spicy'}
                </span>
              )}
            </div>

            <h2 className="text-xl font-extrabold text-[var(--ps-text)] leading-snug">
              {dish.name.trim() || 'Untitled Menu Dish'}
            </h2>

            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-xl font-extrabold text-[var(--ps-text)] tabular-nums">
                ₹{Number(dish.basePriceInr || 0).toLocaleString('en-IN')}
              </span>
              {dish.portionNote ? (
                <span className="text-xs font-medium text-[var(--ps-text-muted)]">
                  · {dish.portionNote}
                </span>
              ) : null}
              {dish.prepTimeMins ? (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ps-text-muted)]">
                  <Clock className="h-3.5 w-3.5" />~{dish.prepTimeMins} mins
                </span>
              ) : null}
            </div>

            <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] leading-relaxed">
              {dish.description?.trim() ||
                'Freshly prepared to order. Add dish ingredients, portion size, or allergen notes in the menu editor.'}
            </p>
          </div>

          <div className="relative h-36 w-full sm:w-36 shrink-0 overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] flex items-center justify-center">
            {dish.imageUrl ? (
              <Image
                loader={supabaseMediaImageLoader}
                src={dish.imageUrl}
                alt={dish.name || 'Dish preview'}
                fill
                sizes="144px"
                className="object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="flex flex-col items-center justify-center gap-1.5 text-[var(--ps-text-muted)]">
                <UtensilsCrossed className="h-8 w-8 opacity-40" />
                <span className="text-[10px] font-semibold">Dish Photo</span>
              </div>
            )}
          </div>
        </div>

        {/* Interactive Variants & Add-ons Customizer Preview */}
        <div className="p-5 sm:p-6 space-y-4 bg-[var(--ps-bg)]/50">
          {variants.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text)]">
                  Choose Portion / Variant
                </span>
                <span className="text-[10px] font-bold text-[var(--ps-text-muted)]">
                  Required · Select 1
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {variants.map((v) => {
                  const isSelected = (activeVariant?.key ?? null) === v.key;
                  return (
                    <button
                      key={v.key}
                      type="button"
                      onClick={() => setSelectedVariantKey(v.key)}
                      className={`min-h-[44px] flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition-colors ${
                        isSelected
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-text)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      <span>{v.label}</span>
                      <span className="font-extrabold tabular-nums text-[var(--ps-text)]">
                        ₹{Number(v.price_inr || 0).toLocaleString('en-IN')}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {addons.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text)]">
                  Optional Add-ons & Extras
                </span>
                <span className="text-[10px] font-bold text-[var(--ps-text-muted)]">
                  Click to test pricing
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {addons.map((a) => {
                  const checked = selectedAddonKeys.includes(a.key);
                  return (
                    <button
                      key={a.key}
                      type="button"
                      onClick={() =>
                        setSelectedAddonKeys((prev) =>
                          prev.includes(a.key)
                            ? prev.filter((k) => k !== a.key)
                            : [...prev, a.key]
                        )
                      }
                      className={`min-h-[44px] flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition-colors ${
                        checked
                          ? 'border-emerald-500 bg-emerald-500/10 text-[var(--ps-text)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <span
                          className={`inline-flex h-4 w-4 items-center justify-center rounded border ${
                            checked
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : 'border-[var(--ps-border)]'
                          }`}
                        >
                          {checked && <Check className="h-3 w-3" />}
                        </span>
                        <span>{a.label}</span>
                      </span>
                      <span className="font-bold tabular-nums text-[var(--ps-text)]">
                        +₹{Number(a.price_inr || 0).toLocaleString('en-IN')}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-[var(--ps-border)]">
            <div>
              <span className="text-[11px] font-semibold text-[var(--ps-text-muted)] block">
                Live Configured Dish Total
              </span>
              <span className="text-lg font-extrabold text-[var(--ps-text)] tabular-nums">
                ₹{totalPreviewPrice.toLocaleString('en-IN')}
              </span>
            </div>
            <button
              type="button"
              disabled
              className="min-h-[44px] w-full sm:w-auto rounded-xl bg-[var(--btn-primary-bg)] px-5 py-2.5 text-xs font-bold text-[var(--btn-primary-fg)] opacity-75 cursor-not-allowed"
            >
              {dish.inStock
                ? `Add Item to Order · ₹${totalPreviewPrice.toLocaleString('en-IN')} (Preview)`
                : 'Currently Sold Out'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function BookingResourcePreviewView({
  resource,
}: {
  resource: ConsolePreviewBookingResource;
}) {
  const addons = useMemo(
    () => (Array.isArray(resource.addons) ? resource.addons : []),
    [resource.addons]
  );
  const [selectedAddonKeys, setSelectedAddonKeys] = useState<string[]>([]);

  const unitLabel =
    resource.bookingUnit === 'per_night'
      ? 'night'
      : resource.bookingUnit === 'per_day'
        ? 'day'
        : resource.bookingUnit === 'per_session'
          ? 'session'
          : 'hour';

  const baseRate = Number(resource.baseRateInr || 0);
  const peakRate =
    resource.peakRateInr && Number(resource.peakRateInr) > 0
      ? Number(resource.peakRateInr)
      : null;
  const addonTotal = addons
    .filter((a) => selectedAddonKeys.includes(a.key))
    .reduce((sum, a) => sum + Number(a.price_inr || 0), 0);
  const sampleTotal = baseRate + addonTotal;
  const advancePct = Number(resource.advancePercent ?? 30);
  const advanceInr = Math.round((sampleTotal * advancePct) / 100);

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6 space-y-5">
      <div className="overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-lg">
        {/* Cover Banner */}
        <div className="relative h-52 sm:h-64 w-full bg-[var(--ps-surface-alt)] border-b border-[var(--ps-border)] flex items-center justify-center">
          {resource.coverPhotoUrl ? (
            <Image
              loader={supabaseMediaImageLoader}
              src={resource.coverPhotoUrl}
              alt={resource.name || 'Resource preview'}
              fill
              sizes="(max-width: 768px) 100vw, 768px"
              className="object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 text-[var(--ps-text-muted)]">
              <BedDouble className="h-12 w-12 opacity-40" />
              <span className="text-xs font-semibold">
                Space / Room Cover Photo Preview
              </span>
            </div>
          )}
          <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
            <span className="rounded-lg bg-slate-950/85 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur-sm">
              {resource.isHotel ? 'Stay / Room Type' : 'Bookable Court / Space'}
            </span>
            {resource.surfaceType ? (
              <span className="rounded-lg bg-emerald-600/95 px-2.5 py-1 text-[11px] font-bold text-white">
                {resource.surfaceType}
              </span>
            ) : null}
            {resource.floodlightIncluded ? (
              <span className="rounded-lg bg-amber-500/95 px-2.5 py-1 text-[11px] font-bold text-slate-950">
                Floodlights Included
              </span>
            ) : null}
          </div>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="space-y-1">
              {resource.venueTitle ? (
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ps-text-muted)]">
                  <span>{resource.venueTitle}</span>
                  {resource.locality ? (
                    <>
                      <span>·</span>
                      <MapPin className="h-3 w-3" />
                      <span>{resource.locality}</span>
                    </>
                  ) : null}
                </div>
              ) : null}
              <h2 className="text-xl sm:text-2xl font-extrabold text-[var(--ps-text)]">
                {resource.name.trim() || 'Untitled Space / Room Type'}
              </h2>
            </div>

            <div className="text-left sm:text-right">
              <div className="text-2xl font-extrabold text-[var(--ps-text)] tabular-nums">
                ₹{baseRate.toLocaleString('en-IN')}
                <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                  {' '}
                  / {unitLabel}
                </span>
              </div>
              {peakRate ? (
                <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                  Peak: ₹{peakRate.toLocaleString('en-IN')} / {unitLabel} (
                  {formatHour(resource.peakStartHour, 17)} –{' '}
                  {formatHour(resource.peakEndHour, 22)})
                </div>
              ) : null}
            </div>
          </div>

          {/* Capacity & Schedule Specs Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3">
              <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)] block">
                {resource.isHotel ? 'Max Guests' : 'Capacity'}
              </span>
              <span className="mt-0.5 inline-flex items-center gap-1.5 text-sm font-extrabold text-[var(--ps-text)]">
                <Users className="h-4 w-4 text-[var(--ps-accent)]" />
                {resource.teamSizeLabel ||
                  (resource.maxGuests ? `${resource.maxGuests} Guests` : 'Standard')}
              </span>
            </div>
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3">
              <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)] block">
                Inventory Units
              </span>
              <span className="mt-0.5 text-sm font-extrabold text-[var(--ps-text)] block">
                {resource.totalUnits ?? 1}{' '}
                {(resource.totalUnits ?? 1) === 1 ? 'Unit' : 'Units'}
              </span>
            </div>
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3">
              <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)] block">
                Operating Hours
              </span>
              <span className="mt-0.5 text-xs font-bold text-[var(--ps-text)] block">
                {formatHour(resource.openHour, 6)} –{' '}
                {formatHour(resource.closeHour, 22)}
              </span>
            </div>
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3">
              <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)] block">
                Advance Deposit
              </span>
              <span className="mt-0.5 text-sm font-extrabold text-emerald-600 dark:text-emerald-400 block">
                {advancePct}% (₹{advanceInr.toLocaleString('en-IN')})
              </span>
            </div>
          </div>

          <p className="text-sm text-[var(--ps-text-muted)] leading-relaxed whitespace-pre-line">
            {resource.description?.trim() ||
              'No space/room description added yet. Include amenities, check-in rules, or court equipment details.'}
          </p>

          {addons.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-[var(--ps-border)]">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text)] block">
                Optional Booking Add-ons (Click to test total)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {addons.map((addon) => {
                  const checked = selectedAddonKeys.includes(addon.key);
                  return (
                    <button
                      key={addon.key}
                      type="button"
                      onClick={() =>
                        setSelectedAddonKeys((prev) =>
                          prev.includes(addon.key)
                            ? prev.filter((k) => k !== addon.key)
                            : [...prev, addon.key]
                        )
                      }
                      className={`min-h-[44px] flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition-colors ${
                        checked
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-text)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      <span>{addon.label}</span>
                      <span className="font-bold text-[var(--ps-text)]">
                        +₹{Number(addon.price_inr || 0).toLocaleString('en-IN')}
                        {addon.per_unit ? `/${unitLabel}` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="pt-4 border-t border-[var(--ps-border)] flex flex-col sm:flex-row items-center justify-between gap-3">
            <div>
              <span className="text-xs font-semibold text-[var(--ps-text-muted)] block">
                Sample 1-{unitLabel} Booking Total
              </span>
              <span className="text-lg font-extrabold text-[var(--ps-text)] tabular-nums">
                ₹{sampleTotal.toLocaleString('en-IN')}{' '}
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  (Pay ₹{advanceInr.toLocaleString('en-IN')} advance to reserve)
                </span>
              </span>
            </div>
            <button
              type="button"
              disabled
              className="min-h-[44px] w-full sm:w-auto rounded-xl bg-[var(--btn-primary-bg)] px-5 py-2.5 text-xs font-bold text-[var(--btn-primary-fg)] opacity-75 cursor-not-allowed"
            >
              Proceed to Book (Live Preview)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ConsoleLivePreviewModal({
  target,
  onClose,
}: ConsoleLivePreviewModalProps) {
  const isOpen = Boolean(target);
  const [listingPreviewMode, setListingPreviewMode] = useState<'card' | 'summary'>('card');
  useModalLock(isOpen, onClose);

  const targetKey =
    target?.kind === 'listing'
      ? `listing:${target.listing.id}:${target.isDraft ? 'draft' : 'live'}`
      : target?.kind ?? 'none';

  useEffect(() => {
    setListingPreviewMode('card');
  }, [targetKey]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    // v40q1 (C4-07/C4-08): capture phase + stopImmediatePropagation so Escape closes ONLY
    // this topmost preview — the editor's own (bubble-phase) Escape guard never sees it.
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  if (!target || typeof document === 'undefined') return null;

  const isDraftPreview = target.isDraft !== false;
  const previewPillLabel = isDraftPreview ? 'Draft Preview' : 'Live Preview';

  return createPortal(
    <div
      data-testid="console-live-preview-modal"
      role="dialog"
      aria-modal="true"
      aria-label={previewPillLabel}
      className="fixed inset-0 z-[96] flex items-center justify-center bg-black/70 backdrop-blur-sm p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="relative flex flex-col w-full max-w-3xl max-h-[92dvh] overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Minimal Preview Top Bar: ONE subtle Draft/Live pill, optional Summary|Card toggle, ONE × close button */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 sm:px-4 py-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold shrink-0 ${
                isDraftPreview
                  ? 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                  : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              <Eye className="h-3.5 w-3.5 shrink-0" />
              <span>{previewPillLabel}</span>
            </span>

            {target.kind === 'listing' && (
              <div
                role="tablist"
                aria-label="Listing preview format"
                className="inline-flex items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={listingPreviewMode === 'card'}
                  onClick={() => setListingPreviewMode('card')}
                  className={`inline-flex min-h-[44px] items-center gap-1 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                    listingPreviewMode === 'card'
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>Card</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={listingPreviewMode === 'summary'}
                  onClick={() => setListingPreviewMode('summary')}
                  className={`inline-flex min-h-[44px] items-center gap-1 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                    listingPreviewMode === 'summary'
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <PanelTop className="h-3.5 w-3.5" />
                  <span>Summary</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Preview"
            title="Close Preview"
            data-testid="console-live-preview-close-btn"
            className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Public Preview Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain">
          {target.kind === 'listing' &&
            (listingPreviewMode === 'summary' ? (
              <ListingSummarySheetPreviewContext.Provider
                value={{ embedded: true, hideTopbarClose: true }}
              >
                <div className="p-3 sm:p-5">
                  <SummaryModalRegistry
                    listing={target.listing}
                    onClose={onClose}
                    onOpenFullDetailPage={() => {}}
                  />
                </div>
              </ListingSummarySheetPreviewContext.Provider>
            ) : (
              <div className="mx-auto max-w-md px-3 py-6 space-y-3">
                <div className="pointer-events-none select-none">
                  <MapCardRegistry
                    item={target.listing}
                    printProfile={target.printProfile ?? null}
                    isSaved={false}
                    isHovered={false}
                    isSelected={false}
                    isInlineHighlighted={false}
                    isMobileLandscape={false}
                    areaUnit="sqft"
                    onMouseEnter={() => {}}
                    onMouseLeave={() => {}}
                    onSelect={() => {}}
                    onCenterOnMap={() => {}}
                    onToggleSave={() => {}}
                    onExpandDetails={() => {}}
                    onOpenSummary={() => {}}
                    onZoomToItem={() => {}}
                    onGetDirections={() => {}}
                    onStartPickNDrop={() => {}}
                    onBook={() => {}}
                    onClearSelection={() => {}}
                    onDismiss={() => {}}
                  />
                </div>
                <p className="text-center text-[11px] text-[var(--ps-text-muted)]">
                  Exact card visitors see on Explore.
                  {Boolean(target.isNewBookingListing)
                    ? ' Online Bookings activates once you add ≥1 unit in Bookings & Fleet.'
                    : ''}
                </p>
              </div>
            ))}
          {target.kind === 'shop_product' && (
            <ShopProductPreviewView product={target.product} />
          )}
          {target.kind === 'menu_item' && (
            <MenuItemPreviewView dish={target.dish} />
          )}
          {target.kind === 'booking_resource' && (
            <BookingResourcePreviewView resource={target.resource} />
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

export default ConsoleLivePreviewModal;
