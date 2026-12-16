'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import {
  formatInr,
  getCartTotals,
  type ActiveCommerceCart,
} from '@/components/marketplace/commerce-hub-types';

export interface FloatingCommerceCartBarProps {
  cart: ActiveCommerceCart | null;
  onOpenCheckout: () => void;
  onClearCart: () => void;
  onAdjustShopItem: (productId: string, delta: number) => void;
  onAdjustRestaurantLine: (lineKey: string, delta: number) => void;
}

export function FloatingCommerceCartBar({
  cart,
  onOpenCheckout,
  onClearCart,
  onAdjustShopItem,
  onAdjustRestaurantLine,
}: FloatingCommerceCartBarProps) {
  const [expanded, setExpanded] = useState(false);
  const { itemCount, subtotalInr } = getCartTotals(cart);
  const isVisible = Boolean(cart && itemCount > 0);

  // Signal to AssistantWidget so the floating launcher never overlaps the cart pill
  useEffect(() => {
    if (!isVisible || typeof document === 'undefined') return;
    const root = document.documentElement;
    root.setAttribute('data-floating-cart-open', 'true');
    return () => {
      root.removeAttribute('data-floating-cart-open');
    };
  }, [isVisible]);

  useEffect(() => {
    if (!isVisible) setExpanded(false);
  }, [isVisible]);

  const cleanVendor = cart ? splitSamplePrefix(cart.listingTitle).title : '';

  return (
    <AnimatePresence>
      {isVisible && cart && (
        <motion.div
          key="floating-commerce-cart-bar"
          initial={{ opacity: 0, y: 28, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 24, scale: 0.96 }}
          transition={{ type: 'spring', stiffness: 440, damping: 32 }}
          data-testid="floating-commerce-cart-bar"
          className="fixed inset-x-3 bottom-[calc(var(--bottom-nav-height,64px)+12px)] md:inset-x-auto md:right-6 md:bottom-6 z-[60] md:w-[390px] pointer-events-auto"
        >
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 backdrop-blur-md shadow-2xl overflow-hidden">
            {/* Expandable Basket Preview */}
            <AnimatePresence initial={false}>
              {expanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.18 }}
                  className="overflow-hidden border-b border-[var(--ps-border)]"
                >
                  <div className="px-3.5 py-2.5 bg-[var(--ps-bg)]/85 max-h-56 overflow-y-auto overscroll-contain space-y-2">
                    <div className="flex items-center justify-between gap-2 pb-1 border-b border-[var(--ps-border)]/70">
                      <span className="text-[11px] font-bold text-[var(--ps-text)] truncate">
                        Basket · {cleanVendor}
                      </span>
                      <button
                        type="button"
                        onClick={onClearCart}
                        className="min-h-[32px] px-2 rounded-lg text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                        <span>Clear</span>
                      </button>
                    </div>

                    {cart.kind === 'shop'
                      ? cart.shopLines.map((line) => (
                          <div
                            key={line.product.id}
                            className="flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-[var(--ps-text)] truncate">
                                {splitSamplePrefix(line.product.title).title}
                              </p>
                              <p className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                                {formatInr(line.product.price * line.qty)}
                              </p>
                            </div>
                            <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1 h-8 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  onAdjustShopItem(line.product.id, -1)
                                }
                                aria-label={`Decrease ${line.product.title}`}
                                className="h-6 w-6 rounded hover:bg-[var(--ps-surface-alt)] inline-flex items-center justify-center cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="text-xs font-bold tabular-nums min-w-[16px] text-center">
                                {line.qty}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onAdjustShopItem(line.product.id, 1)
                                }
                                aria-label={`Increase ${line.product.title}`}
                                className="h-6 w-6 rounded hover:bg-[var(--ps-surface-alt)] inline-flex items-center justify-center cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        ))
                      : cart.restaurantLines.map((line) => (
                          <div
                            key={line.lineKey}
                            className="flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-[var(--ps-text)] truncate">
                                {line.menuItem.name}
                              </p>
                              {(line.variantLabel || line.addonLabels.length > 0) && (
                                <p className="text-[10px] text-[var(--ps-text-muted)] truncate">
                                  {[line.variantLabel, ...line.addonLabels]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              )}
                              <p className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                                {formatInr(line.unitPriceInr * line.qty)}
                              </p>
                            </div>
                            <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1 h-8 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  onAdjustRestaurantLine(line.lineKey, -1)
                                }
                                aria-label={`Decrease ${line.menuItem.name}`}
                                className="h-6 w-6 rounded hover:bg-[var(--ps-surface-alt)] inline-flex items-center justify-center cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="text-xs font-bold tabular-nums min-w-[16px] text-center">
                                {line.qty}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onAdjustRestaurantLine(line.lineKey, 1)
                                }
                                aria-label={`Increase ${line.menuItem.name}`}
                                className="h-6 w-6 rounded hover:bg-[var(--ps-surface-alt)] inline-flex items-center justify-center cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Primary Floating Pill Bar */}
            <div className="p-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                aria-expanded={expanded}
                aria-label="Toggle basket items preview"
                className="flex items-center gap-2.5 min-w-0 flex-1 min-h-[44px] px-2 rounded-xl hover:bg-[var(--ps-surface-alt)]/70 transition-colors text-left cursor-pointer"
              >
                <div className="h-9 w-9 rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] border border-[var(--ps-accent)]/25 flex items-center justify-center shrink-0">
                  {cart.kind === 'restaurant' ? (
                    <UtensilsCrossed className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-[var(--ps-text)] truncate leading-tight">
                    {cleanVendor}
                  </p>
                  <p className="text-[11px] font-semibold text-[var(--ps-text-muted)] tabular-nums leading-tight mt-0.5">
                    {itemCount} {itemCount === 1 ? 'item' : 'items'} ·{' '}
                    <span className="text-[var(--ps-text)] font-extrabold">
                      {formatInr(subtotalInr)}
                    </span>
                  </p>
                </div>
                {expanded ? (
                  <ChevronDown className="w-4 h-4 text-[var(--ps-text-muted)] shrink-0" />
                ) : (
                  <ChevronUp className="w-4 h-4 text-[var(--ps-text-muted)] shrink-0" />
                )}
              </button>

              <button
                type="button"
                onClick={onOpenCheckout}
                data-testid="floating-cart-checkout-btn"
                className="min-h-[44px] px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 hover:opacity-95 transition-opacity shadow-xs cursor-pointer"
              >
                <span>Checkout</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
