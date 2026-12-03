'use client';

import React, { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  BadgeCheck,
  Bookmark,
  CalendarDays,
  Clock,
  Mail,
  MapPin,
  Megaphone,
  MessageCircle,
  Navigation,
  Phone,
  Share2,
  Star,
  Truck,
} from 'lucide-react';
import { ListingMediaGallery } from '@/components/discovery/ListingMediaGallery';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import type { PublicPanorama360Scene } from '@/components/verticals/Panorama360Viewer';
import { useShare } from '@/components/ui/ShareSheetModal';
import { UniversalBookingModal } from '@/components/bookings/UniversalBookingModal';
import { formatLocalityBreadcrumb } from '@/lib/geography/localityTree';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import { stripRawCoordinates } from '@/lib/utils/location-text';
import { buildWhatsAppUrl } from '@/lib/utils/whatsapp';

export interface ListingHeroGalleryItem {
  id: string;
  url: string;
  caption?: string | null;
  isPrimary?: boolean;
  mediaType?: string;
}

export interface ListingDetailHeroClientProps {
  listingId: string;
  title: string;
  categoryLabel?: string;
  /** v27b: category pill link target (e.g. /explore?vertical=…&category=…) */
  categoryHref?: string;
  verticalRootKey?: string;
  locality?: string | null;
  address?: string | null;
  coordinates?: { lat: number; lng: number } | null;
  contactPhone?: string | null;
  whatsappPhone?: string | null;
  contactEmail?: string | null;
  priceLabel?: string | null;
  rating?: number;
  reviewCount?: number;
  isVerified?: boolean;
  ownerName?: string | null;
  ownerAvatar?: string | null;
  galleryItems: ListingHeroGalleryItem[];
  panoramaScenes: PublicPanorama360Scene[];
  canShow360?: boolean;
  canDispatchPnd?: boolean;
  bookingEnabled?: boolean;
  bookingMode?: string | null;
  openStatus?: {
    isOpen: boolean;
    statusLabel: string;
    detailLabel?: string | null;
  } | null;
  quickFacts?: Array<{
    label: string;
    tone?: 'neutral' | 'emerald' | 'sky' | 'amber';
  }>;
}

const VERTICAL_BADGE_LABELS: Record<string, string> = {
  shop_catalogue: 'Local Shop',
  restaurant_food: 'Food & Dining',
  booking_venue: 'Venue & Turf',
  hotel_stay: 'Stay & Lodge',
  print_digital: 'Print & Digital',
  real_estate: 'Real Estate',
  public_civic: 'Public & Civic',
  general: 'Local Listing',
};

const ACTION_BTN =
  'inline-flex min-h-[44px] h-11 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] transition-colors cursor-pointer';

function getInitials(name: string | null | undefined): string {
  const cleaned = String(name || '').trim();
  if (!cleaned) return 'DD';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

/**
 * v27b / v30c — Canonical `/listing/[id]` hero: gallery FIRST, then ONE identity header
 * (category · verified · rating · title · 2-level locality breadcrumb · price) and ONE action strip
 * (Call · WhatsApp · Pick N Drop · Directions · Save · Share).
 */
export function ListingDetailHeroClient({
  listingId,
  title,
  categoryLabel,
  categoryHref,
  verticalRootKey = 'general',
  locality,
  address,
  coordinates,
  contactPhone,
  whatsappPhone,
  contactEmail,
  priceLabel,
  rating = 0,
  reviewCount = 0,
  isVerified = false,
  ownerName,
  ownerAvatar,
  galleryItems,
  panoramaScenes,
  canShow360 = true,
  canDispatchPnd = true,
  bookingEnabled,
  bookingMode,
  openStatus = null,
  quickFacts = [],
}: ListingDetailHeroClientProps) {
  const { openShareSheet, openShareToBulletin } = useShare();
  const { isSaved, toggleSave } = useSavedInterests();
  const { hubLocalities } = useAppConfig();
  const saved = isSaved('listing', listingId);

  const [bookingModalOpen, setBookingModalOpen] = useState(false);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);

  const isBookable =
    bookingEnabled ??
    (Boolean(bookingMode && bookingMode !== 'none') ||
      verticalRootKey === 'booking_venue' ||
      verticalRootKey === 'hotel_stay');

  const validGallery = useMemo(
    () =>
      (galleryItems || [])
        .filter((item) => Boolean(item?.url?.trim()))
        .map((item) => ({
          id: item.id,
          url: item.url.trim(),
          caption: item.caption ?? null,
        })),
    [galleryItems]
  );

  const validPanoramas = useMemo(
    () =>
      canShow360
        ? (panoramaScenes || []).filter((scene) => Boolean(scene?.url?.trim()))
        : [],
    [canShow360, panoramaScenes]
  );

  const rawCleanLocality = stripRawCoordinates(locality);
  const cleanLocality =
    formatLocalityBreadcrumb(rawCleanLocality, hubLocalities) ||
    rawCleanLocality;
  const cleanAddress = stripRawCoordinates(address);
  const locationLine =
    cleanAddress &&
    cleanAddress.toLowerCase() !== rawCleanLocality.toLowerCase() &&
    cleanAddress.toLowerCase() !== cleanLocality.toLowerCase()
      ? [cleanAddress, cleanLocality].filter(Boolean).join(' • ')
      : cleanLocality;
  const showPrice = typeof priceLabel === 'string' && /[1-9]/.test(priceLabel);

  const handleRichShare = useCallback(() => {
    openShareSheet({
      title,
      subtitle:
        [categoryLabel, cleanLocality].filter(Boolean).join(' · ') || undefined,
      text: cleanLocality
        ? `Check out ${title} in ${cleanLocality} on DD oodle`
        : title,
      url: `/listing/${encodeURIComponent(listingId)}`,
      imageUrl: validGallery[0]?.url || null,
      verticalBadge:
        VERTICAL_BADGE_LABELS[verticalRootKey] || 'Local Listing',
      category: categoryLabel || undefined,
      categoryLabel: categoryLabel || null,
      locality: cleanLocality || null,
      priceLabel: showPrice ? priceLabel : null,
      priceText: showPrice ? priceLabel : null,
      rating: rating > 0 ? rating : null,
      isVerified,
      verified: isVerified,
    });
  }, [
    openShareSheet,
    title,
    categoryLabel,
    cleanLocality,
    listingId,
    validGallery,
    verticalRootKey,
    priceLabel,
    showPrice,
    rating,
    isVerified,
  ]);

  const sanitizedTel = contactPhone ? contactPhone.replace(/[^+\d]/g, '') : '';
  const waSource = (whatsappPhone || contactPhone || '').trim();
  const whatsappUrl = waSource
    ? buildWhatsAppUrl(
        waSource,
        `Hi! I found ${title} on DD oodle and would like to know more.`
      )
    : null;
  const hasCoords =
    coordinates &&
    Number.isFinite(coordinates.lat) &&
    Number.isFinite(coordinates.lng) &&
    !(coordinates.lat === 0 && coordinates.lng === 0);

  const directionsUrl = hasCoords
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
        `${coordinates.lat},${coordinates.lng}`
      )}`
    : null;

  // v26a/v27a: Pick N Drop from a listing pre-fills Point A = this listing and focuses an empty B
  const pndHref = hasCoords
    ? `/explore?mode=pick_n_drop&pickupListingId=${encodeURIComponent(
        listingId
      )}&pickupLat=${encodeURIComponent(
        String(coordinates.lat)
      )}&pickupLng=${encodeURIComponent(
        String(coordinates.lng)
      )}&pickupLabel=${encodeURIComponent(
        cleanLocality ? `${title} (${cleanLocality})` : title
      )}`
    : `/explore?mode=pick_n_drop&pickupListingId=${encodeURIComponent(listingId)}`;

  const normalizedOwnerAvatar = ownerAvatar?.trim() || null;
  const showOwnerAvatarImg =
    Boolean(normalizedOwnerAvatar) && failedAvatarUrl !== normalizedOwnerAvatar;

  return (
    <section
      id="media-360"
      data-testid="listing-detail-hero"
      className="overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-xs"
    >
      {/* 1. Photo first: auto-scroll gallery + lightbox + 360° slot (no overlay badge stack) */}
      <ListingMediaGallery
        images={validGallery}
        panoramas={validPanoramas}
        title={title}
        subtitle={
          [categoryLabel || 'Local Listing', cleanLocality || cleanAddress]
            .filter(Boolean)
            .join(' · ') || 'Churachandpur'
        }
        listingVertical={verticalRootKey}
        coordinates={coordinates || undefined}
        aspectClassName="aspect-[16/10] sm:aspect-[16/9] max-h-[460px]"
        roundedClassName="rounded-none"
        autoPlayMs={4500}
        showThumbnails
        honorHashDeepLink
      />

      {/* 2. Identity header (title shown ONCE) */}
      <div
        data-testid="listing-detail-identity"
        className="space-y-2 border-t border-[var(--ps-border)] px-4 pt-3.5 sm:px-5"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {categoryLabel &&
            (categoryHref ? (
              <Link
                href={categoryHref}
                className="inline-flex items-center rounded-lg bg-[var(--ps-accent)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-accent-fg)] transition hover:opacity-90"
              >
                {categoryLabel}
              </Link>
            ) : (
              <span className="inline-flex items-center rounded-lg bg-[var(--ps-accent)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-accent-fg)]">
                {categoryLabel}
              </span>
            ))}
          {isVerified && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
              <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Verified</span>
            </span>
          )}
          {rating > 0 && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] font-bold text-amber-800 dark:text-amber-300 tabular-nums">
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden="true" />
              <span>{rating.toFixed(1)}</span>
              {reviewCount > 0 && <span className="opacity-75">({reviewCount})</span>}
            </span>
          )}
          {openStatus && (
            <span
              data-testid="listing-detail-open-status"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                openStatus.isOpen
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>{openStatus.statusLabel}</span>
              {openStatus.detailLabel && (
                <span className="font-medium opacity-85">· {openStatus.detailLabel}</span>
              )}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
          <h1 className="min-w-0 text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-tight text-[var(--ps-text)] leading-tight">
            {title}
          </h1>
          {showPrice && (
            <span
              data-testid="listing-detail-price"
              className="shrink-0 font-mono text-sm sm:text-base font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums"
            >
              {priceLabel}
            </span>
          )}
        </div>

        {(locationLine || contactEmail) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ps-text-muted)]">
            {locationLine && (
              <span className="inline-flex items-start gap-1.5 min-w-0">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
                <span>{locationLine}</span>
              </span>
            )}
            {contactEmail && (
              <a
                href={`mailto:${contactEmail}`}
                className="inline-flex items-center gap-1 hover:text-[var(--ps-accent)] transition-colors min-w-0"
              >
                <Mail className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
                <span className="truncate">{contactEmail}</span>
              </a>
            )}
          </div>
        )}
        {quickFacts.length > 0 && (
          <div
            data-testid="listing-detail-quick-facts"
            className="flex flex-wrap items-center gap-1.5 pt-1"
          >
            {quickFacts.map((fact) => {
              const toneClass =
                fact.tone === 'emerald'
                  ? 'border-emerald-500/25 bg-emerald-500/8 text-emerald-800 dark:text-emerald-300'
                  : fact.tone === 'sky'
                    ? 'border-sky-500/25 bg-sky-500/8 text-sky-800 dark:text-sky-300'
                    : fact.tone === 'amber'
                      ? 'border-amber-500/25 bg-amber-500/8 text-amber-800 dark:text-amber-300'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]';
              return (
                <span
                  key={fact.label}
                  className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${toneClass}`}
                >
                  {fact.label}
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Single action strip (44px+) */}
      <div
        data-testid="listing-detail-action-strip"
        className="flex flex-wrap items-center gap-2 px-4 py-3.5 sm:px-5"
      >
        {isBookable && (
          <button
            type="button"
            onClick={() => setBookingModalOpen(true)}
            data-testid="listing-detail-book-now-btn"
            className="inline-flex min-h-[44px] h-11 items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 text-xs font-black text-white shadow-xs transition cursor-pointer"
          >
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
            <span>
              {bookingMode === 'per_seat_matrix' || bookingMode === 'per_person'
                ? 'Book Seat'
                : verticalRootKey === 'hotel_stay'
                  ? 'Book Room'
                  : 'Book Now'}
            </span>
          </button>
        )}

        {sanitizedTel && (
          <a
            href={`tel:${sanitizedTel}`}
            className="inline-flex min-h-[44px] h-11 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-95 transition-opacity"
          >
            <Phone className="h-4 w-4" aria-hidden="true" />
            <span>Call</span>
          </a>
        )}

        {whatsappUrl && (
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={ACTION_BTN}
          >
            <MessageCircle className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <span>WhatsApp</span>
          </a>
        )}

        {canDispatchPnd && (
          <Link
            href={pndHref}
            data-testid="listing-detail-pick-n-drop-btn"
            className={ACTION_BTN}
          >
            <Truck className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
            <span>Pick N Drop</span>
          </Link>
        )}

        {directionsUrl && (
          <a
            href={directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={ACTION_BTN}
          >
            <Navigation className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
            <span>Directions</span>
          </a>
        )}

        <button
          type="button"
          onClick={() => void toggleSave('listing', listingId)}
          aria-pressed={saved}
          className={`inline-flex min-h-[44px] h-11 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition-colors cursor-pointer ${
            saved
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
          }`}
        >
          <Bookmark className={`h-4 w-4 ${saved ? 'fill-current' : ''}`} aria-hidden="true" />
          <span>{saved ? 'Saved' : 'Save'}</span>
        </button>

        <button
          type="button"
          onClick={handleRichShare}
          data-testid="listing-hero-share-btn"
          className={ACTION_BTN}
        >
          <Share2 className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
          <span>Share</span>
        </button>

        <button
          type="button"
          data-testid="listing-hero-post-to-bulletin-btn"
          onClick={() =>
            openShareToBulletin({
              entityType: 'listing',
              entityId: listingId,
              listingId,
              localityName: cleanLocality || null,
              title,
              subtitle:
                [categoryLabel, cleanLocality].filter(Boolean).join(' · ') ||
                null,
              priceLabel: showPrice ? priceLabel : null,
              categoryLabel:
                categoryLabel ||
                VERTICAL_BADGE_LABELS[verticalRootKey] ||
                'Local Listing',
              imageUrl: validGallery[0]?.url || null,
              url: `/listing/${encodeURIComponent(listingId)}`,
            })
          }
          className={ACTION_BTN}
        >
          <Megaphone className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
          <span>Post to Bulletin</span>
        </button>
      </div>

      {ownerName && (
        <div className="flex items-center gap-2 border-t border-[var(--ps-border)] px-4 py-2.5 sm:px-5">
          {showOwnerAvatarImg && normalizedOwnerAvatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={normalizedOwnerAvatar}
              alt={ownerName}
              referrerPolicy="no-referrer"
              onError={() => setFailedAvatarUrl(normalizedOwnerAvatar)}
              className="h-8 w-8 rounded-full border border-[var(--ps-border)] object-cover shrink-0"
            />
          ) : (
            <div
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[10px] font-extrabold text-[var(--ps-text)]"
            >
              {getInitials(ownerName)}
            </div>
          )}
          <p className="min-w-0 text-[11px] text-[var(--ps-text-muted)] truncate">
            Listed by <span className="font-bold text-[var(--ps-text)]">{ownerName}</span>
          </p>
        </div>
      )}

      {bookingModalOpen && (
        <UniversalBookingModal
          isOpen={bookingModalOpen}
          onClose={() => setBookingModalOpen(false)}
          listingId={listingId}
          listingTitle={title}
          listingVertical={verticalRootKey}
          initialMode={bookingMode}
        />
      )}
    </section>
  );
}

export default ListingDetailHeroClient;
