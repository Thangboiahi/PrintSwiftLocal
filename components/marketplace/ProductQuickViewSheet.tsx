'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  BadgeCheck,
  Bookmark,
  CheckCircle2,
  MapPin,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  ShoppingBag,
  Store,
  Truck,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { ShareButton } from '@/components/ui/ShareButton';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { formatLocalityBreadcrumb } from '@/lib/geography/localityTree';
import type { HubLocalityItem } from '@/lib/config/types';
import {
  buildProductPickNDropHref,
  buildProductWhatsAppHref,
  computeDistanceMeters,
  formatDistanceLabel,
  formatInr,
  type CommerceProductItem,
  type UserGeoCoords,
} from '@/components/marketplace/commerce-hub-types';

export interface ProductQuickViewSheetProps {
  product: CommerceProductItem | null;
  moreFromShop: CommerceProductItem[];
  cartQty: number;
  isSaved: boolean;
  hubSlug?: string | null;
  hubLocalities: HubLocalityItem[];
  whatsappTemplate?: string | null;
  userCoords: UserGeoCoords | null;
  onClose: () => void;
  onSelectProduct: (product: CommerceProductItem) => void;
  onToggleSave: (productId: string) => void;
  onAdjustCartQty: (product: CommerceProductItem, delta: number) => void;
}

function QuickViewPhoto({
  src,
  alt,
}: {
  src: string;
  alt: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]">
        <DDoodleLogo variant="icon" size={34} />
        <span className="text-[11px] font-medium">No photo uploaded</span>
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  );
}

export function ProductQuickViewSheet({
  product,
  moreFromShop,
  cartQty,
  isSaved,
  hubSlug,
  hubLocalities,
  whatsappTemplate,
  userCoords,
  onClose,
  onSelectProduct,
  onToggleSave,
  onAdjustCartQty,
}: ProductQuickViewSheetProps) {
  const isMounted = useHydrated();
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);

  useModalLock(Boolean(product), onClose);

  useEffect(() => {
    setActivePhotoIndex(0);
  }, [product?.id]);

  useEffect(() => {
    if (!product) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [product, onClose]);

  const photos = useMemo(() => {
    if (!product) return [];
    const list = product.galleryUrls.filter(Boolean);
    if (list.length > 0) return list;
    return product.thumbnailUrl ? [product.thumbnailUrl] : [];
  }, [product]);

  if (!isMounted) return null;

  const cleanTitle = product ? splitSamplePrefix(product.title).title : '';
  const cleanShopName = product ? splitSamplePrefix(product.shopName).title : '';
  const distanceLabel = product
    ? formatDistanceLabel(
        computeDistanceMeters(userCoords, product.shopLat, product.shopLng)
      )
    : null;
  const localityText = product
    ? formatLocalityBreadcrumb(product.shopLocality, hubLocalities) ||
      product.shopLocality
    : '';
  const whatsappHref = product
    ? buildProductWhatsAppHref(product, whatsappTemplate, isMounted)
    : null;
  const pickNDropHref = product ? buildProductPickNDropHref(product, hubSlug) : '#';
  const telHref =
    product && product.shopPhone
      ? `tel:${product.shopPhone.replace(/[^\d+]/g, '')}`
      : null;

  const canBasketCheckout = Boolean(
    product &&
      !product.isIndividualSeller &&
      product.listingId &&
      product.canOrderOnline &&
      product.inStock
  );

  return createPortal(
    <AnimatePresence>
      {product && (
        <div
          className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center sm:p-4 overscroll-none"
          role="dialog"
          aria-modal="true"
          aria-label={`Quick view ${cleanTitle}`}
          data-testid="product-quick-view-sheet"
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
            className="relative z-10 flex flex-col w-full sm:max-w-lg h-auto max-h-[85dvh] rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl overflow-hidden"
          >
            {/* Mobile grab bar + header controls */}
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--ps-border)] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                {product.isIndividualSeller ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]">
                    <User className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>Individual Seller</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text)] truncate">
                    {product.shopVerified ? (
                      <BadgeCheck
                        className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <Store className="w-3 h-3 shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate">{cleanShopName}</span>
                  </span>
                )}
                {distanceLabel && (
                  <span className="text-[11px] text-[var(--ps-text-muted)] shrink-0 tabular-nums">
                    · {distanceLabel}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onToggleSave(product.id)}
                  aria-label={isSaved ? 'Remove from saved' : 'Save item'}
                  className={`h-11 w-11 rounded-xl border inline-flex items-center justify-center transition-colors cursor-pointer ${
                    isSaved
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <Bookmark
                    className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`}
                    aria-hidden="true"
                  />
                </button>
                {product.listingId && (
                  <ShareButton
                    compact
                    title={cleanTitle}
                    subtitle={cleanShopName}
                    text={`${cleanTitle} (${formatInr(product.price)}/${product.unit}) at ${cleanShopName} on DD oodle`}
                    url={`/listing/${encodeURIComponent(product.listingId)}?tab=catalogue&product=${encodeURIComponent(product.id)}`}
                    imageUrl={product.thumbnailUrl || null}
                    categoryLabel={product.category}
                    verticalBadge={
                      product.isIndividualSeller ? 'Individual Seller' : 'Local Shop'
                    }
                    locality={product.shopLocality}
                    priceLabel={`${formatInr(product.price)} / ${product.unit}`}
                    label={`Share ${cleanTitle}`}
                  />
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close quick view"
                  className="h-11 w-11 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="overflow-y-auto overscroll-contain flex-1">
              {/* Swipeable Photo Strip */}
              <div className="relative bg-[var(--ps-surface-alt)]">
                {photos.length > 1 ? (
                  <>
                    <div
                      className="flex overflow-x-auto snap-x snap-mandatory no-scrollbar overscroll-contain aspect-[4/3] sm:aspect-[16/10]"
                      onScroll={(e) => {
                        const el = e.currentTarget;
                        if (el.clientWidth > 0) {
                          const idx = Math.round(el.scrollLeft / el.clientWidth);
                          setActivePhotoIndex(
                            Math.max(0, Math.min(photos.length - 1, idx))
                          );
                        }
                      }}
                    >
                      {photos.map((url, idx) => (
                        <div
                          key={`${url}-${idx}`}
                          className="w-full h-full shrink-0 snap-center"
                        >
                          <QuickViewPhoto src={url} alt={`${cleanTitle} photo ${idx + 1}`} />
                        </div>
                      ))}
                    </div>
                    <div className="absolute bottom-2.5 inset-x-0 flex items-center justify-center gap-1.5 pointer-events-none">
                      {photos.map((_, idx) => (
                        <span
                          key={idx}
                          className={`h-1.5 rounded-full transition-all ${
                            idx === activePhotoIndex
                              ? 'w-5 bg-white shadow-xs'
                              : 'w-1.5 bg-white/55'
                          }`}
                        />
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="w-full aspect-[4/3] sm:aspect-[16/10]">
                    <QuickViewPhoto src={photos[0] || ''} alt={cleanTitle} />
                  </div>
                )}
              </div>

              <div className="p-4 space-y-3.5">
                {/* Category + Stock / Condition */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[var(--ps-text-muted)]">
                    {product.category}
                    {product.conditionLabel ? ` · ${product.conditionLabel}` : ''}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      product.inStock
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {product.inStock ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {typeof product.stockQuantity === 'number' &&
                          product.stockQuantity > 0 &&
                          product.stockQuantity <= 5
                            ? `Only ${product.stockQuantity} left`
                            : 'In Stock'}
                        </span>
                      </>
                    ) : (
                      <>
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Out of Stock</span>
                      </>
                    )}
                  </span>
                </div>

                {/* Title & Price */}
                <div className="space-y-1">
                  <h2 className="text-base sm:text-lg font-bold tracking-tight text-[var(--ps-text)] leading-snug">
                    {cleanTitle}
                  </h2>
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-xl font-extrabold text-[var(--ps-text)]">
                      {formatInr(product.price)}
                    </span>
                    <span className="text-xs font-medium text-[var(--ps-text-muted)]">
                      / {product.unit}
                    </span>
                  </div>
                </div>

                {/* Description */}
                {product.description && (
                  <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] leading-relaxed whitespace-pre-line">
                    {product.description}
                  </p>
                )}

                {/* Shop / Seller Info Row */}
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                      {product.isIndividualSeller ? (
                        <User className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                      ) : (
                        <Store className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" />
                      )}
                      <span className="truncate">{cleanShopName}</span>
                      {product.shopVerified && !product.isIndividualSeller && (
                        <BadgeCheck
                          className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
                      <span className="inline-flex items-center gap-0.5 truncate">
                        <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{localityText}</span>
                      </span>
                      {distanceLabel && (
                        <span className="tabular-nums">· {distanceLabel}</span>
                      )}
                      {product.canDispatchPnd && !product.isIndividualSeller && (
                        <span className="inline-flex items-center gap-0.5 font-semibold text-[var(--ps-text)]">
                          · <Truck className="w-3 h-3 shrink-0" aria-hidden="true" /> Pick N Drop
                        </span>
                      )}
                    </div>
                  </div>

                  {product.listingId && (
                    <Link
                      href={`/listing/${encodeURIComponent(product.listingId)}`}
                      onClick={onClose}
                      className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] inline-flex items-center gap-1 shrink-0 transition-colors"
                    >
                      <span>{product.isIndividualSeller ? 'Details' : 'Shop'}</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </div>

                {/* More from this shop mini-strip */}
                {moreFromShop.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold text-[var(--ps-text)]">
                        More from {cleanShopName}
                      </h3>
                      <span className="text-[11px] text-[var(--ps-text-muted)]">
                        {moreFromShop.length} more
                      </span>
                    </div>
                    <div className="flex gap-2.5 overflow-x-auto no-scrollbar overscroll-contain pb-1">
                      {moreFromShop.map((sibling) => {
                        const sibTitle = splitSamplePrefix(sibling.title).title;
                        return (
                          <button
                            key={sibling.id}
                            type="button"
                            onClick={() => onSelectProduct(sibling)}
                            className="w-28 shrink-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:border-[var(--ps-accent)]/60 overflow-hidden text-left transition-colors cursor-pointer"
                          >
                            <div className="aspect-square w-full bg-[var(--ps-surface-alt)]">
                              <QuickViewPhoto
                                src={sibling.thumbnailUrl}
                                alt={sibTitle}
                              />
                            </div>
                            <div className="p-2 space-y-0.5">
                              <p className="text-[11px] font-semibold text-[var(--ps-text)] line-clamp-1">
                                {sibTitle}
                              </p>
                              <p className="text-xs font-bold text-[var(--ps-text)] tabular-nums">
                                {formatInr(sibling.price)}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Sticky Footer Purchase / Enquiry Module */}
            <div className="border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 shrink-0">
              {canBasketCheckout ? (
                <div className="flex items-center gap-2.5">
                  <Link
                    href={pickNDropHref}
                    onClick={onClose}
                    className="min-h-[44px] px-3.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors"
                  >
                    <Truck className="w-4 h-4 text-[var(--ps-accent)]" aria-hidden="true" />
                    <span className="hidden xs:inline">Pick N Drop</span>
                  </Link>

                  {cartQty > 0 ? (
                    <div className="flex-1 min-h-[44px] rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] px-2 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onAdjustCartQty(product, -1)}
                        aria-label={`Decrease quantity of ${cleanTitle}`}
                        className="h-9 w-10 rounded-lg bg-black/15 dark:bg-black/20 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="text-xs sm:text-sm font-bold tabular-nums">
                        {cartQty} in basket · {formatInr(product.price * cartQty)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onAdjustCartQty(product, 1)}
                        aria-label={`Increase quantity of ${cleanTitle}`}
                        className="h-9 w-10 rounded-lg bg-black/15 dark:bg-black/20 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onAdjustCartQty(product, 1)}
                      data-testid="quickview-add-to-basket"
                      className="flex-1 min-h-[44px] rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 transition-opacity cursor-pointer"
                    >
                      <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                      <span>Add to Basket · {formatInr(product.price)}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {telHref && (
                    <a
                      href={telHref}
                      className="flex-1 min-h-[44px] px-3 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity"
                    >
                      <Phone className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Call Seller</span>
                    </a>
                  )}
                  {whatsappHref && (
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`flex-1 min-h-[44px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
                        telHref
                          ? 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                          : 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-95'
                      }`}
                    >
                      <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>WhatsApp</span>
                    </a>
                  )}
                  <Link
                    href={pickNDropHref}
                    onClick={onClose}
                    className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Truck className="w-4 h-4 text-[var(--ps-accent)] shrink-0" aria-hidden="true" />
                    <span>Pick N Drop</span>
                  </Link>
                  {!telHref && !whatsappHref && product.listingId && (
                    <Link
                      href={`/listing/${encodeURIComponent(product.listingId)}`}
                      onClick={onClose}
                      className="flex-1 min-h-[44px] px-3 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity"
                    >
                      <span>View Listing</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </Link>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
