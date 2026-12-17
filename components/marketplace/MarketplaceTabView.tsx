'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Bookmark,
  ChevronDown,
  Loader2,
  MapPin,
  Minus,
  Package,
  Phone,
  Pill,
  Plus,
  Shirt,
  ShoppingBasket,
  Smartphone,
  Sofa,
  Store,
  Truck,
  User,
  Wrench,
} from 'lucide-react';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { MarketplaceGridSkeleton } from '@/components/shared/Skeletons';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { formatLocalityBreadcrumb } from '@/lib/geography/localityTree';
import type { HubLocalityItem } from '@/lib/config/types';
import {
  computeDistanceMeters,
  formatDistanceLabel,
  formatInr,
  type CommerceProductItem,
  type CommerceShopGroup,
  type MarketplaceBrowseMode,
  type UserGeoCoords,
} from '@/components/marketplace/commerce-hub-types';

export interface MarketplaceTabViewProps {
  browseMode: MarketplaceBrowseMode;
  products: CommerceProductItem[];
  shops: CommerceShopGroup[];
  isLoading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  activeHubName: string;
  hubLocalities: HubLocalityItem[];
  userCoords: UserGeoCoords | null;
  hasActiveFilters: boolean;
  getItemCartQty: (productId: string) => number;
  isProductSaved: (productId: string) => boolean;
  onToggleSaveProduct: (productId: string) => void;
  onAdjustCartQty: (product: CommerceProductItem, delta: number) => void;
  onOpenQuickView: (product: CommerceProductItem) => void;
  onLoadMore: () => void;
  onResetFilters: () => void;
}

function getCategoryIconComponent(
  category: string
): React.ComponentType<{ className?: string }> {
  const c = (category || '').toLowerCase();
  if (/(pharma|medicine|medical|health|wellness|chemist)/i.test(c)) return Pill;
  if (/(stationer|book|notebook|office|school)/i.test(c)) return BookOpen;
  if (/(hardware|electric|tool|plumb|paint|cement)/i.test(c)) return Wrench;
  if (/(grocer|staple|fmcg|packaged|pantry|food|dairy|snack|beverage)/i.test(c)) {
    return ShoppingBasket;
  }
  if (/(apparel|cloth|fashion|wear|footwear|shoe|bag)/i.test(c)) return Shirt;
  if (/(electronic|gadget|mobile|phone|laptop|computer)/i.test(c)) {
    return Smartphone;
  }
  if (/(furniture|decor|home|furnish)/i.test(c)) return Sofa;
  return Package;
}

function SquareItemThumb({
  src,
  alt,
  compact = false,
}: {
  src: string;
  alt: string;
  compact?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]">
        <DDoodleLogo variant="icon" size={compact ? 22 : 30} />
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
      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
    />
  );
}

function CompactLogoThumb({
  logoUrl,
  category,
  alt,
}: {
  logoUrl?: string | null;
  category: string;
  alt: string;
}) {
  const [failed, setFailed] = useState(false);
  const CategoryIcon = getCategoryIconComponent(category);

  if (logoUrl && !failed) {
    return (
      <div className="h-10 w-10 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] overflow-hidden shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={logoUrl}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  return (
    <div className="h-10 w-10 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] flex items-center justify-center shrink-0">
      <CategoryIcon className="w-4 h-4" aria-hidden="true" />
    </div>
  );
}

function MorphingAddStepper({
  qty,
  disabled,
  itemLabel,
  compact = false,
  onAdjust,
}: {
  qty: number;
  disabled?: boolean;
  itemLabel: string;
  compact?: boolean;
  onAdjust: (delta: number) => void;
}) {
  if (qty > 0) {
    return (
      <motion.div
        layout
        initial={{ scale: 0.92 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', stiffness: 520, damping: 30 }}
        className={`inline-flex items-center justify-between rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs ${
          compact ? 'min-h-[44px] min-w-[88px] px-1' : 'min-h-[44px] w-full px-1.5'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => onAdjust(-1)}
          aria-label={`Remove one ${itemLabel}`}
          className={`rounded-lg hover:bg-black/15 inline-flex items-center justify-center cursor-pointer ${
            compact ? 'h-8 w-8' : 'h-9 w-9'
          }`}
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <motion.span
          key={qty}
          initial={{ scale: 1.25 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 550, damping: 24 }}
          className="text-xs font-extrabold tabular-nums px-1"
        >
          {qty}
        </motion.span>
        <button
          type="button"
          onClick={() => onAdjust(1)}
          aria-label={`Add one more ${itemLabel}`}
          className={`rounded-lg hover:bg-black/15 inline-flex items-center justify-center cursor-pointer ${
            compact ? 'h-8 w-8' : 'h-9 w-9'
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </motion.div>
    );
  }

  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.94 }}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onAdjust(1);
      }}
      aria-label={`Add ${itemLabel} to basket`}
      className={`inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)] font-bold text-xs transition-colors disabled:opacity-45 cursor-pointer ${
        compact ? 'min-h-[44px] px-3' : 'min-h-[44px] w-full px-3'
      }`}
    >
      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
      <span>Add</span>
    </motion.button>
  );
}

export function MarketplaceTabView({
  browseMode,
  products,
  shops,
  isLoading,
  isLoadingMore,
  hasMore,
  activeHubName,
  hubLocalities,
  userCoords,
  hasActiveFilters,
  getItemCartQty,
  isProductSaved,
  onToggleSaveProduct,
  onAdjustCartQty,
  onOpenQuickView,
  onLoadMore,
  onResetFilters,
}: MarketplaceTabViewProps) {
  const { photoProducts, noPhotoProducts } = useMemo(() => {
    const withPhoto: CommerceProductItem[] = [];
    const withoutPhoto: CommerceProductItem[] = [];
    for (const p of products) {
      if (Boolean(p.thumbnailUrl && p.thumbnailUrl.trim())) {
        withPhoto.push(p);
      } else {
        withoutPhoto.push(p);
      }
    }
    return { photoProducts: withPhoto, noPhotoProducts: withoutPhoto };
  }, [products]);

  if (isLoading) {
    return <MarketplaceGridSkeleton count={6} />;
  }

  const isEmpty =
    browseMode === 'items' ? products.length === 0 : shops.length === 0;

  if (isEmpty) {
    return (
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 sm:p-10 text-center space-y-3">
        <div className="w-11 h-11 mx-auto rounded-xl bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] flex items-center justify-center text-[var(--ps-text-muted)]">
          <Store className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-bold text-[var(--ps-text)]">
            {hasActiveFilters
              ? `No matching ${browseMode === 'shops' ? 'shops' : 'items'} in ${activeHubName}`
              : `Marketplace in ${activeHubName} is getting stocked`}
          </h2>
          <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
            {hasActiveFilters
              ? 'Try clearing a filter or switching between Local Shops and Individual Sellers.'
              : 'Local storefronts and community sellers in this hub will appear here once published.'}
          </p>
        </div>
        {hasActiveFilters ? (
          <button
            type="button"
            onClick={onResetFilters}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold hover:opacity-95 transition-opacity cursor-pointer"
          >
            Reset Filters
          </button>
        ) : (
          <Link
            href="/onboarding?track=business"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 transition-opacity"
          >
            <span>Open your shop</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        )}
      </div>
    );
  }

  if (browseMode === 'shops') {
    return (
      <section data-testid="marketplace-shops-grid" className="space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
          {shops.map((shop) => {
            const cleanShopName = splitSamplePrefix(shop.title).title;
            const distanceLabel = formatDistanceLabel(
              computeDistanceMeters(userCoords, shop.lat, shop.lng)
            );
            const localityLabel =
              formatLocalityBreadcrumb(shop.locality, hubLocalities) ||
              shop.locality;
            const topFour = shop.items.slice(0, 4);

            return (
              <article
                key={shop.listingId}
                data-testid={`marketplace-shop-card-${shop.listingId}`}
                className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 flex flex-col gap-3 transition-colors hover:border-[var(--ps-accent)]/50"
              >
                {/* Shop Header */}
                <div className="flex items-start justify-between gap-2.5 min-w-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="h-11 w-11 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] overflow-hidden shrink-0">
                      <SquareItemThumb
                        src={shop.logoUrl || shop.coverImage}
                        alt={cleanShopName}
                        compact
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <h2 className="text-sm font-bold text-[var(--ps-text)] truncate">
                          {cleanShopName}
                        </h2>
                        {shop.isVerified && (
                          <BadgeCheck
                            className="w-4 h-4 text-[var(--ps-accent)] shrink-0"
                            aria-label="Verified shop"
                          />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              shop.isOpen ? 'bg-emerald-500' : 'bg-rose-500'
                            }`}
                          />
                          <span
                            className={
                              shop.isOpen
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }
                          >
                            {shop.isOpen
                              ? 'Open'
                              : shop.isBusyPaused
                                ? 'Busy'
                                : 'Closed'}
                          </span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-0.5 truncate max-w-[140px]">
                          <MapPin
                            className="w-3 h-3 shrink-0"
                            aria-hidden="true"
                          />
                          <span className="truncate">{localityLabel}</span>
                        </span>
                        {distanceLabel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums shrink-0">
                              {distanceLabel}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {shop.canDispatchPnd && (
                    <span className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-1 text-[10px] font-semibold text-[var(--ps-text)]">
                      <Truck
                        className="w-3 h-3 text-[var(--ps-accent)]"
                        aria-hidden="true"
                      />
                      <span>Pick N Drop</span>
                    </span>
                  )}
                </div>

                {/* Horizontally Swipeable Top 4 Items Mini-Shelf */}
                {topFour.length > 0 && (
                  <div className="flex gap-2.5 overflow-x-auto no-scrollbar overscroll-contain -mx-1 px-1 pb-0.5">
                    {topFour.map((item) => {
                      const cleanItem = splitSamplePrefix(item.title).title;
                      const qty = getItemCartQty(item.id);
                      const hasImg = Boolean(
                        item.thumbnailUrl && item.thumbnailUrl.trim()
                      );
                      const canAdd =
                        shop.canOrderOnline &&
                        item.inStock &&
                        !item.isIndividualSeller;
                      return (
                        <div
                          key={item.id}
                          onClick={() => onOpenQuickView(item)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onOpenQuickView(item);
                            }
                          }}
                          className="group w-[136px] shrink-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] overflow-hidden flex flex-col justify-between cursor-pointer hover:border-[var(--ps-accent)]/50 transition-colors"
                        >
                          <div>
                            {hasImg ? (
                              <div className="aspect-square w-full overflow-hidden bg-[var(--ps-surface-alt)]">
                                <SquareItemThumb
                                  src={item.thumbnailUrl}
                                  alt={cleanItem}
                                  compact
                                />
                              </div>
                            ) : (
                              <div className="p-2 pb-0 flex items-center gap-2">
                                <CompactLogoThumb
                                  logoUrl={shop.logoUrl || item.shopLogoUrl}
                                  category={item.category}
                                  alt={cleanShopName}
                                />
                                <span className="text-[10px] font-medium text-[var(--ps-text-muted)] line-clamp-2">
                                  {item.category}
                                </span>
                              </div>
                            )}
                            <div className="p-2 space-y-0.5">
                              <p className="text-[11px] font-semibold text-[var(--ps-text)] line-clamp-2">
                                {cleanItem}
                              </p>
                              <p className="text-xs font-bold text-[var(--ps-text)] tabular-nums">
                                {formatInr(item.price)}
                              </p>
                            </div>
                          </div>
                          <div className="px-2 pb-2">
                            {canAdd ? (
                              <MorphingAddStepper
                                qty={qty}
                                compact
                                itemLabel={cleanItem}
                                onAdjust={(delta) => onAdjustCartQty(item, delta)}
                              />
                            ) : (
                              <span className="min-h-[44px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[11px] font-semibold text-[var(--ps-text-muted)] inline-flex items-center justify-center">
                                Quick View
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Shop Card Footer */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--ps-border)]/70">
                  <span className="text-[11px] font-medium text-[var(--ps-text-muted)] tabular-nums">
                    {shop.items.length}{' '}
                    {shop.items.length === 1 ? 'item' : 'items'} listed
                    {shop.minOrderInr > 0
                      ? ` · Min ${formatInr(shop.minOrderInr)}`
                      : ''}
                  </span>
                  <Link
                    href={`/listing/${encodeURIComponent(shop.listingId)}`}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] hover:border-[var(--ps-accent)] text-xs font-bold text-[var(--ps-text)] inline-flex items-center gap-1.5 transition-colors"
                  >
                    <span>Visit Shop</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <section data-testid="marketplace-items-grid" className="space-y-4">
      {/* SECTION A: Visual Photo Grid (Products WITH a real photo) */}
      {photoProducts.length > 0 && (
        <div
          data-testid="marketplace-photo-items-grid"
          className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3.5"
        >
          {photoProducts.map((product) => {
            const clean = splitSamplePrefix(product.title);
            const cleanShop = splitSamplePrefix(product.shopName).title;
            const qty = getItemCartQty(product.id);
            const saved = isProductSaved(product.id);
            const distanceLabel = formatDistanceLabel(
              computeDistanceMeters(userCoords, product.shopLat, product.shopLng)
            );
            const localityLabel =
              formatLocalityBreadcrumb(product.shopLocality, hubLocalities) ||
              product.shopLocality;
            const canAddOnline =
              !product.isIndividualSeller &&
              Boolean(product.listingId) &&
              product.canOrderOnline &&
              product.inStock;

            return (
              <article
                key={product.id}
                data-testid={`marketplace-product-card-${product.id}`}
                onClick={() => onOpenQuickView(product)}
                className="group min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden flex flex-col justify-between transition-all duration-150 hover:-translate-y-0.5 hover:border-[var(--ps-accent)]/55 hover:shadow-sm cursor-pointer"
              >
                <div>
                  {/* Square Photo */}
                  <div className="relative aspect-square w-full overflow-hidden bg-[var(--ps-surface-alt)]">
                    <SquareItemThumb
                      src={product.thumbnailUrl}
                      alt={clean.title}
                    />

                    {/* Single top-left subtle status tag */}
                    <div className="absolute top-2 left-2 pointer-events-none">
                      {product.isIndividualSeller ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-[var(--ps-surface)]/92 backdrop-blur-sm border border-[var(--ps-border)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                          <User
                            className="w-2.5 h-2.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>Seller</span>
                        </span>
                      ) : !product.inStock ? (
                        <span className="inline-flex items-center rounded-md bg-rose-600/90 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          Out of Stock
                        </span>
                      ) : product.canDispatchPnd ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-[var(--ps-surface)]/92 backdrop-blur-sm border border-[var(--ps-border)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text)]">
                          <Truck
                            className="w-2.5 h-2.5 text-[var(--ps-accent)] shrink-0"
                            aria-hidden="true"
                          />
                          <span>P&amp;D</span>
                        </span>
                      ) : null}
                    </div>

                    {/* Save Button */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSaveProduct(product.id);
                      }}
                      aria-label={saved ? 'Remove from saved' : 'Save item'}
                      className={`absolute top-1.5 right-1.5 h-9 w-9 rounded-xl border backdrop-blur-md inline-flex items-center justify-center transition-colors cursor-pointer ${
                        saved
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)]'
                          : 'bg-[var(--ps-surface)]/90 text-[var(--ps-text)] border-[var(--ps-border)] hover:border-[var(--ps-accent)]'
                      }`}
                    >
                      <Bookmark
                        className={`w-3.5 h-3.5 ${saved ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  </div>

                  {/* Card Metadata */}
                  <div className="p-2.5 sm:p-3 space-y-1">
                    <h3 className="text-xs sm:text-sm font-semibold text-[var(--ps-text)] leading-snug line-clamp-2 min-h-[2.25rem]">
                      {clean.title}
                    </h3>

                    <div className="flex items-baseline justify-between gap-1 tabular-nums">
                      <div className="flex items-baseline gap-1 min-w-0">
                        <span className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
                          {formatInr(product.price)}
                        </span>
                        <span className="text-[10px] sm:text-[11px] text-[var(--ps-text-muted)] truncate">
                          /{product.unit}
                        </span>
                      </div>
                      {!product.isIndividualSeller && product.inStock && (
                        <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                          In Stock
                        </span>
                      )}
                    </div>

                    {/* Tiny Shop / Seller Attribution Line */}
                    <div className="flex items-center gap-1 text-[10px] sm:text-[11px] text-[var(--ps-text-muted)] pt-0.5 min-w-0">
                      {product.isIndividualSeller ? (
                        <>
                          <MapPin
                            className="w-3 h-3 shrink-0"
                            aria-hidden="true"
                          />
                          <span className="truncate">{localityLabel}</span>
                        </>
                      ) : (
                        <>
                          {product.shopVerified ? (
                            <BadgeCheck
                              className="w-3 h-3 text-[var(--ps-accent)] shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <Store
                              className="w-3 h-3 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span className="truncate font-medium text-[var(--ps-text)]/85">
                            {cleanShop}
                          </span>
                          {distanceLabel && (
                            <span className="shrink-0 tabular-nums">
                              · {distanceLabel}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Action Row */}
                <div className="px-2.5 pb-2.5 sm:px-3 sm:pb-3 pt-0.5">
                  {canAddOnline ? (
                    <MorphingAddStepper
                      qty={qty}
                      itemLabel={clean.title}
                      onAdjust={(delta) => onAdjustCartQty(product, delta)}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenQuickView(product);
                      }}
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] hover:border-[var(--ps-accent)]/50 text-xs font-semibold text-[var(--ps-text)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      {product.isIndividualSeller && product.shopPhone ? (
                        <>
                          <Phone
                            className="w-3.5 h-3.5 text-[var(--ps-accent)]"
                            aria-hidden="true"
                          />
                          <span>Enquire</span>
                        </>
                      ) : (
                        <span>Quick View</span>
                      )}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* SECTION B: Compact Horizontal Quick-Order Tiles (Products WITHOUT a photo) */}
      {noPhotoProducts.length > 0 && (
        <div
          data-testid="marketplace-compact-items-section"
          className="space-y-2.5"
        >
          {photoProducts.length > 0 && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                Quick-Order Essentials
              </h2>
              <span className="text-[11px] font-medium text-[var(--ps-text-muted)] tabular-nums">
                {noPhotoProducts.length}{' '}
                {noPhotoProducts.length === 1 ? 'item' : 'items'}
              </span>
            </div>
          )}

          <div
            data-testid="marketplace-compact-items-grid"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2"
          >
            {noPhotoProducts.map((product) => {
              const clean = splitSamplePrefix(product.title);
              const cleanShop = splitSamplePrefix(product.shopName).title;
              const qty = getItemCartQty(product.id);
              const saved = isProductSaved(product.id);
              const distanceLabel = formatDistanceLabel(
                computeDistanceMeters(
                  userCoords,
                  product.shopLat,
                  product.shopLng
                )
              );
              const localityLabel =
                formatLocalityBreadcrumb(product.shopLocality, hubLocalities) ||
                product.shopLocality;
              const canAddOnline =
                !product.isIndividualSeller &&
                Boolean(product.listingId) &&
                product.canOrderOnline &&
                product.inStock;

              return (
                <article
                  key={product.id}
                  data-testid={`marketplace-compact-card-${product.id}`}
                  onClick={() => onOpenQuickView(product)}
                  className="group min-w-0 min-h-[76px] p-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] flex items-center gap-2.5 transition-colors hover:border-[var(--ps-accent)]/55 cursor-pointer"
                >
                  {/* Left: 40x40 Shop Logo or Category Icon */}
                  <CompactLogoThumb
                    logoUrl={product.shopLogoUrl}
                    category={product.category}
                    alt={cleanShop}
                  />

                  {/* Middle: Title + Compact Meta + Shop/Distance */}
                  <div className="flex-1 min-w-0 space-y-0.5">
                    <h3 className="text-xs sm:text-sm font-semibold text-[var(--ps-text)] leading-snug line-clamp-2">
                      {clean.title}
                    </h3>

                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] tabular-nums">
                      <span className="font-extrabold text-[var(--ps-text)]">
                        {formatInr(product.price)}
                        <span className="font-normal text-[var(--ps-text-muted)]">
                          /{product.unit}
                        </span>
                      </span>
                      <span aria-hidden="true" className="text-[var(--ps-text-muted)]">
                        ·
                      </span>
                      {!product.inStock ? (
                        <span className="font-semibold text-rose-600 dark:text-rose-400">
                          Out of Stock
                        </span>
                      ) : (
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                          In Stock
                        </span>
                      )}
                      {product.canDispatchPnd && product.inStock && (
                        <>
                          <span
                            aria-hidden="true"
                            className="text-[var(--ps-text-muted)]"
                          >
                            ·
                          </span>
                          <span className="inline-flex items-center gap-0.5 font-semibold text-[var(--ps-text-muted)]">
                            <Truck
                              className="w-3 h-3 text-[var(--ps-accent)] shrink-0"
                              aria-hidden="true"
                            />
                            <span>P&amp;D</span>
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-1 text-[10px] sm:text-[11px] text-[var(--ps-text-muted)] min-w-0">
                      {product.isIndividualSeller ? (
                        <>
                          <User
                            className="w-3 h-3 shrink-0"
                            aria-hidden="true"
                          />
                          <span className="truncate">{localityLabel}</span>
                        </>
                      ) : (
                        <>
                          {product.shopVerified ? (
                            <BadgeCheck
                              className="w-3 h-3 text-[var(--ps-accent)] shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <Store
                              className="w-3 h-3 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span className="truncate font-medium text-[var(--ps-text)]/85">
                            {cleanShop}
                          </span>
                          {distanceLabel && (
                            <span className="shrink-0 tabular-nums">
                              · {distanceLabel}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Right: Compact Action + Save */}
                  <div className="shrink-0 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSaveProduct(product.id);
                      }}
                      aria-label={saved ? 'Remove from saved' : 'Save item'}
                      className={`h-11 w-11 rounded-xl border inline-flex items-center justify-center transition-colors cursor-pointer ${
                        saved
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)]'
                          : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border-[var(--ps-border)] hover:text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                      }`}
                    >
                      <Bookmark
                        className={`w-3.5 h-3.5 ${saved ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>

                    {canAddOnline ? (
                      <MorphingAddStepper
                        qty={qty}
                        compact
                        itemLabel={clean.title}
                        onAdjust={(delta) => onAdjustCartQty(product, delta)}
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenQuickView(product);
                        }}
                        className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] hover:border-[var(--ps-accent)]/50 text-xs font-semibold text-[var(--ps-text)] inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      >
                        {product.isIndividualSeller && product.shopPhone ? (
                          <>
                            <Phone
                              className="w-3.5 h-3.5 text-[var(--ps-accent)]"
                              aria-hidden="true"
                            />
                            <span>Enquire</span>
                          </>
                        ) : (
                          <span>View</span>
                        )}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {hasMore && (
        <div className="pt-2 pb-4 flex justify-center">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={isLoadingMore}
            data-testid="marketplace-load-more-btn"
            className="min-h-[44px] px-5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs sm:text-sm font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
          >
            {isLoadingMore ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Loading more...</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
                <span>Load More</span>
              </>
            )}
          </button>
        </div>
      )}
    </section>
  );
}
