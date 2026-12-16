'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  BadgeCheck,
  CalendarDays,
  Check,
  Clock,
  Flame,
  MapPin,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Sparkles,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { DietIndicatorSquare } from '@/components/verticals/restaurants/RestaurantSummaryModal';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { formatLocalityBreadcrumb } from '@/lib/geography/localityTree';
import type { HubLocalityItem } from '@/lib/config/types';
import type {
  MenuAddonOption,
  MenuVariantOption,
  RestaurantMenuItem,
} from '@/lib/commerce/types';
import {
  formatInr,
  type CommerceKitchenCard,
} from '@/components/marketplace/commerce-hub-types';

export interface DishCustomizeSheetProps {
  kitchen: CommerceKitchenCard | null;
  dish: RestaurantMenuItem | null;
  onClose: () => void;
  onConfirmAdd: (
    kitchen: CommerceKitchenCard,
    dish: RestaurantMenuItem,
    variant: MenuVariantOption | null,
    addons: MenuAddonOption[]
  ) => void;
}

export function DishCustomizeSheet({
  kitchen,
  dish,
  onClose,
  onConfirmAdd,
}: DishCustomizeSheetProps) {
  const isMounted = useHydrated();
  const [selectedVariantKey, setSelectedVariantKey] = useState<string>('');
  const [selectedAddonKeys, setSelectedAddonKeys] = useState<string[]>([]);

  useModalLock(Boolean(dish && kitchen), onClose);

  useEffect(() => {
    if (!dish) return;
    setSelectedVariantKey(dish.variants[0]?.key || '');
    setSelectedAddonKeys([]);
  }, [dish?.id, dish]);

  useEffect(() => {
    if (!dish) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dish, onClose]);

  const activeVariant = useMemo(() => {
    if (!dish || dish.variants.length === 0) return null;
    return (
      dish.variants.find((v) => v.key === selectedVariantKey) || dish.variants[0]
    );
  }, [dish, selectedVariantKey]);

  const activeAddons = useMemo(() => {
    if (!dish) return [];
    return dish.addons.filter((a) => selectedAddonKeys.includes(a.key));
  }, [dish, selectedAddonKeys]);

  const unitTotal = useMemo(() => {
    if (!dish) return 0;
    const base = activeVariant ? activeVariant.price_inr : dish.base_price_inr;
    const addonsSum = activeAddons.reduce((acc, a) => acc + a.price_inr, 0);
    return base + addonsSum;
  }, [dish, activeVariant, activeAddons]);

  if (!isMounted) return null;

  const toggleAddon = (key: string) => {
    setSelectedAddonKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  return createPortal(
    <AnimatePresence>
      {dish && kitchen && (
        <div
          className="fixed inset-0 z-[135] flex items-end sm:items-center justify-center sm:p-4 overscroll-none"
          role="dialog"
          aria-modal="true"
          aria-label={`Customize ${dish.name}`}
          data-testid="dish-customize-sheet"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs touch-none"
          />

          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 430, damping: 34 }}
            className="relative z-10 flex flex-col w-full sm:max-w-md h-auto max-h-[82dvh] rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 px-4 py-3.5 border-b border-[var(--ps-border)] shrink-0">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5">
                  <DietIndicatorSquare diet={dish.diet_type} />
                  <h3 className="text-sm font-bold text-[var(--ps-text)] truncate">
                    {dish.name}
                  </h3>
                  {dish.is_spicy && (
                    <Flame
                      className="w-3.5 h-3.5 text-rose-500 shrink-0"
                      aria-label="Spicy"
                    />
                  )}
                </div>
                <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                  {splitSamplePrefix(kitchen.title).title} · Customize your order
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dish customization"
                className="h-11 w-11 -mr-1.5 -mt-1 rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-bg)] hover:text-[var(--ps-text)] inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="overflow-y-auto overscroll-contain p-4 space-y-4">
              {dish.variants.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--ps-text)]">
                      Portion / Variant
                    </span>
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Required · Choose 1
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {dish.variants.map((variant) => {
                      const selected = activeVariant?.key === variant.key;
                      return (
                        <button
                          key={variant.key}
                          type="button"
                          onClick={() => setSelectedVariantKey(variant.key)}
                          className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            selected
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-text)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5 text-xs font-semibold">
                            <span
                              className={`h-4 w-4 rounded-full border flex items-center justify-center shrink-0 ${
                                selected
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]'
                                  : 'border-[var(--ps-border)]'
                              }`}
                            >
                              {selected && (
                                <span className="h-1.5 w-1.5 rounded-full bg-[var(--ps-accent-fg)]" />
                              )}
                            </span>
                            <span>{variant.label}</span>
                          </span>
                          <span className="text-xs font-bold tabular-nums">
                            {formatInr(variant.price_inr)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {dish.addons.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--ps-text)]">
                      Add-ons &amp; Extras
                    </span>
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Optional
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {dish.addons.map((addon) => {
                      const checked = selectedAddonKeys.includes(addon.key);
                      return (
                        <button
                          key={addon.key}
                          type="button"
                          onClick={() => toggleAddon(addon.key)}
                          className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            checked
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-text)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5 text-xs font-semibold">
                            <span
                              className={`h-4 w-4 rounded-md border flex items-center justify-center shrink-0 ${
                                checked
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                  : 'border-[var(--ps-border)]'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                            <span>{addon.label}</span>
                          </span>
                          <span className="text-xs font-bold tabular-nums">
                            +{formatInr(addon.price_inr)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onConfirmAdd(kitchen, dish, activeVariant, activeAddons);
                  onClose();
                }}
                data-testid="confirm-customized-dish-btn"
                className="w-full min-h-[44px] rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 transition-opacity cursor-pointer tabular-nums"
              >
                <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                <span>Add to Basket · {formatInr(unitTotal)}</span>
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export interface KitchenMenuQuickSheetProps {
  kitchen: CommerceKitchenCard | null;
  hubLocalities: HubLocalityItem[];
  getDishTotalQty: (listingId: string, dishId: string) => number;
  activeCartCountForKitchen: number;
  activeCartSubtotalForKitchen: number;
  onClose: () => void;
  onQuickAddDish: (kitchen: CommerceKitchenCard, dish: RestaurantMenuItem) => void;
  onDecrementDish: (kitchen: CommerceKitchenCard, dish: RestaurantMenuItem) => void;
  onOpenCheckout: () => void;
}

function DishMiniThumb({ src, name }: { src: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className="h-16 w-16 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] flex items-center justify-center text-[var(--ps-text-muted)] shrink-0">
        <DDoodleLogo variant="icon" size={24} />
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={name}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-16 w-16 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] object-cover shrink-0"
    />
  );
}

export function KitchenMenuQuickSheet({
  kitchen,
  hubLocalities,
  getDishTotalQty,
  activeCartCountForKitchen,
  activeCartSubtotalForKitchen,
  onClose,
  onQuickAddDish,
  onDecrementDish,
  onOpenCheckout,
}: KitchenMenuQuickSheetProps) {
  const isMounted = useHydrated();
  const [search, setSearch] = useState('');
  const [vegOnly, setVegOnly] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string>('all');

  useModalLock(Boolean(kitchen), onClose);

  useEffect(() => {
    setSearch('');
    setVegOnly(false);
    setActiveCategory('all');
  }, [kitchen?.listingId]);

  useEffect(() => {
    if (!kitchen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [kitchen, onClose]);

  const categories = useMemo(() => {
    if (!kitchen) return [];
    const seen = new Set<string>();
    for (const item of kitchen.menuItems) {
      seen.add(item.category_name || 'Mains');
    }
    return Array.from(seen);
  }, [kitchen]);

  const groupedDishes = useMemo(() => {
    if (!kitchen) return [];
    const q = search.trim().toLowerCase();
    const filtered = kitchen.menuItems.filter((item) => {
      if (vegOnly && item.diet_type !== 'veg') return false;
      if (activeCategory !== 'all' && item.category_name !== activeCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q) ||
        item.category_name.toLowerCase().includes(q)
      );
    });

    const groups = new Map<string, RestaurantMenuItem[]>();
    for (const item of filtered) {
      const cat = item.category_name || 'Mains';
      const arr = groups.get(cat) || [];
      arr.push(item);
      groups.set(cat, arr);
    }
    return Array.from(groups.entries());
  }, [kitchen, search, vegOnly, activeCategory]);

  if (!isMounted) return null;

  const cleanTitle = kitchen ? splitSamplePrefix(kitchen.title).title : '';
  const localityText = kitchen
    ? formatLocalityBreadcrumb(kitchen.locality, hubLocalities) || kitchen.locality
    : '';

  return createPortal(
    <AnimatePresence>
      {kitchen && (
        <div
          className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center sm:p-4 overscroll-none"
          role="dialog"
          aria-modal="true"
          aria-label={`Full menu for ${cleanTitle}`}
          data-testid="kitchen-menu-quick-sheet"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs touch-none"
          />

          <motion.div
            initial={{ opacity: 0, y: 28, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 28, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            className="relative z-10 flex flex-col w-full sm:max-w-xl h-auto max-h-[88dvh] rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl overflow-hidden"
          >
            {/* Sticky Header */}
            <div className="px-4 pt-3.5 pb-3 border-b border-[var(--ps-border)] space-y-2.5 shrink-0 bg-[var(--ps-surface)]">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h2 className="text-base font-bold text-[var(--ps-text)] truncate">
                      {cleanTitle}
                    </h2>
                    {kitchen.isVerified && (
                      <BadgeCheck
                        className="w-4 h-4 text-[var(--ps-accent)] shrink-0"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ps-text-muted)] mt-0.5">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          kitchen.canOrderOnline
                            ? 'bg-emerald-500'
                            : kitchen.isKitchenPaused
                              ? 'bg-amber-500'
                              : 'bg-rose-500'
                        }`}
                      />
                      <span>
                        {kitchen.canOrderOnline
                          ? `Open · ~${kitchen.prepTimeMins}m`
                          : kitchen.isKitchenPaused
                            ? 'Kitchen Paused'
                            : 'Closed'}
                      </span>
                    </span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-0.5 truncate">
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span className="truncate">{localityText}</span>
                    </span>
                    {kitchen.avgCostForTwo > 0 && (
                      <>
                        <span>·</span>
                        <span className="tabular-nums">
                          {formatInr(kitchen.avgCostForTwo)} for 2
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close kitchen menu"
                  className="h-11 w-11 -mr-1.5 -mt-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Search + Veg Only */}
              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search
                    className="w-3.5 h-3.5 text-[var(--ps-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search dishes in this kitchen..."
                    className="w-full min-h-[44px] pl-8.5 pr-8 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="Clear dish search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7 rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] inline-flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setVegOnly((prev) => !prev)}
                  className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                    vegOnly
                      ? 'border-emerald-600 bg-emerald-600/12 text-emerald-700 dark:text-emerald-300'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <DietIndicatorSquare diet="veg" />
                  <span>Veg</span>
                </button>
              </div>

              {/* Category Chips */}
              {categories.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar overscroll-contain -mx-1 px-1">
                  <button
                    type="button"
                    onClick={() => setActiveCategory('all')}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      activeCategory === 'all'
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'bg-[var(--ps-bg)] border border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    All ({kitchen.menuItems.length})
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setActiveCategory(cat)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        activeCategory === cat
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'bg-[var(--ps-bg)] border border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Menu List */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-5">
              {groupedDishes.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <UtensilsCrossed className="w-6 h-6 mx-auto text-[var(--ps-text-muted)]" />
                  <p className="text-xs font-semibold text-[var(--ps-text)]">
                    No matching dishes found
                  </p>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Try clearing the search or Veg Only toggle.
                  </p>
                </div>
              ) : (
                groupedDishes.map(([catName, items]) => (
                  <div key={catName} className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        {catName}
                      </h3>
                      <span className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                        {items.length}
                      </span>
                    </div>

                    <div className="divide-y divide-[var(--ps-border)]/70 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50">
                      {items.map((dish) => {
                        const qty = getDishTotalQty(kitchen.listingId, dish.id);
                        const hasOptions =
                          dish.variants.length > 0 || dish.addons.length > 0;
                        const canOrderDish = kitchen.canOrderOnline && dish.in_stock;

                        return (
                          <div
                            key={dish.id}
                            className="p-3 flex items-start justify-between gap-3"
                          >
                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                              <DishMiniThumb src={dish.image_url} name={dish.name} />
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <DietIndicatorSquare diet={dish.diet_type} />
                                  {dish.is_bestseller && (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                                      <Sparkles className="w-2.5 h-2.5" />
                                      Bestseller
                                    </span>
                                  )}
                                  {dish.is_spicy && (
                                    <Flame
                                      className="w-3 h-3 text-rose-500"
                                      aria-label="Spicy"
                                    />
                                  )}
                                </div>
                                <p className="text-xs sm:text-sm font-bold text-[var(--ps-text)] leading-snug">
                                  {dish.name}
                                </p>
                                <div className="flex items-center gap-2 text-xs font-extrabold text-[var(--ps-text)] tabular-nums">
                                  <span>{formatInr(dish.base_price_inr)}</span>
                                  {hasOptions && (
                                    <span className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                                      Customizable
                                    </span>
                                  )}
                                </div>
                                {dish.description && (
                                  <p className="text-[11px] text-[var(--ps-text-muted)] line-clamp-2 leading-relaxed">
                                    {dish.description}
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="shrink-0 flex flex-col items-end gap-1 pt-0.5">
                              {!dish.in_stock ? (
                                <span className="px-2.5 py-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[10px] font-semibold text-[var(--ps-text-muted)]">
                                  Sold out
                                </span>
                              ) : canOrderDish ? (
                                qty > 0 ? (
                                  <div className="inline-flex items-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] h-10 px-1 gap-0.5">
                                    <button
                                      type="button"
                                      onClick={() => onDecrementDish(kitchen, dish)}
                                      aria-label={`Remove one ${dish.name}`}
                                      className="h-8 w-8 rounded-lg hover:bg-black/15 inline-flex items-center justify-center cursor-pointer"
                                    >
                                      <Minus className="w-3.5 h-3.5" />
                                    </button>
                                    <span className="text-xs font-extrabold tabular-nums min-w-[18px] text-center">
                                      {qty}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => onQuickAddDish(kitchen, dish)}
                                      aria-label={`Add one more ${dish.name}`}
                                      className="h-8 w-8 rounded-lg hover:bg-black/15 inline-flex items-center justify-center cursor-pointer"
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => onQuickAddDish(kitchen, dish)}
                                    className="min-h-[40px] px-3.5 rounded-xl border border-[var(--ps-accent)]/45 bg-[var(--ps-surface)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)] text-xs font-bold text-[var(--ps-text)] inline-flex items-center gap-1 transition-colors cursor-pointer"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                    <span>Add</span>
                                  </button>
                                )
                              ) : (
                                <span className="px-2 py-1 rounded-lg bg-[var(--ps-surface-alt)] text-[10px] font-semibold text-[var(--ps-text-muted)]">
                                  Offline
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Footer */}
            <div className="border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Link
                  href={`/listing/${encodeURIComponent(kitchen.listingId)}`}
                  onClick={onClose}
                  className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center gap-1.5 transition-colors"
                >
                  <span>Storefront</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
                {kitchen.canBookTable && (
                  <Link
                    href={`/bookings?tab=tables&q=${encodeURIComponent(cleanTitle)}`}
                    onClick={onClose}
                    className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center gap-1.5 transition-colors"
                  >
                    <CalendarDays className="w-3.5 h-3.5 text-[var(--ps-accent)]" />
                    <span className="hidden xs:inline">Reserve Table</span>
                  </Link>
                )}
              </div>

              {activeCartCountForKitchen > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCheckout();
                  }}
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer tabular-nums"
                >
                  <span>
                    {activeCartCountForKitchen}{' '}
                    {activeCartCountForKitchen === 1 ? 'item' : 'items'} ·{' '}
                    {formatInr(activeCartSubtotalForKitchen)}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ps-text-muted)]">
                  <Clock className="w-3.5 h-3.5" />
                  <span>~{kitchen.prepTimeMins}m prep</span>
                </span>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
