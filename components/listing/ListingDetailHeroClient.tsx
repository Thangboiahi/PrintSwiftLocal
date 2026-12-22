'use client';

import FoundingPartnerBadge from '@/components/shared/FoundingPartnerBadge';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  BadgeCheck,
  Bookmark,
  CalendarDays,
  Clock,
  Flag,
  Home,
  Mail,
  MapPin,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Navigation,
  Phone,
  Printer,
  Share2,
  ShoppingBag,
  Star,
  Truck,
  UserCheck,
  UserPlus,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { useUniversalAction } from '@/components/actions/UniversalActionProvider';
import type { ListingSecondaryAction } from '@/lib/discovery/listing-actions';
import { ListingMediaGallery } from '@/components/discovery/ListingMediaGallery';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import type { PublicPanorama360Scene } from '@/components/verticals/Panorama360Viewer';
import { useShare } from '@/components/ui/ShareSheetModal';
import { ActionMenuDropdown } from '@/components/ui/ActionMenuDropdown';
import { buildInAppDirectionsUrl } from '@/lib/map/directions';
import { UnifiedBookingModal } from '@/components/bookings/UnifiedBookingModal';
import { requestListingDetailTab } from '@/components/listing/ListingDetailTabs';
import type { ListingPrimaryCtaKind } from '@/lib/verticals/listing-vertical-config';
import { formatLocalityBreadcrumb } from '@/lib/geography/localityTree';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { stripRawCoordinates } from '@/lib/utils/location-text';
import { buildContextualWhatsAppUrl } from '@/lib/utils/whatsapp';
import { openAssistantChannel } from '@/lib/assistant/assistant-bus';
import { ReportListingIssueModal } from '@/components/discovery/ReportListingIssueModal';
import { useHydrated } from '@/hooks/useHydrated';

export interface ListingHeroGalleryItem {
  id: string;
  url: string;
  caption?: string | null;
  isPrimary?: boolean;
  mediaType?: string;
}

/**
 * v38d: vertical primary CTA rendered in the header action row
 * (from `getListingVerticalConfig(listing).primaryCta`, resolved on the server).
 */
export interface ListingHeroPrimaryCta {
  kind: ListingPrimaryCtaKind;
  label: string;
  /** Route (Order Print / Book Slot) or `?tab=` deep link (Catalogue / Menu); null = in-page. */
  href: string | null;
  /** In-page tab to activate before scrolling (e.g. 'catalogue', 'menu', 'plot'). */
  tabKey?: string | null;
  /** DOM id to scroll to after activating the tab (e.g. 'listing-enquiry'). */
  targetId?: string | null;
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
  /** v40-F1: owner is a Founding Partner (number shown on the chip). */
  foundingPartnerNumber?: number | null;
  isFoundingPartner?: boolean;
  /** Explicit custom logo_url set on the listing, if any. */
  logoUrl?: string | null;
  /** True when the listing is an Official DD oodle entity / first-party hub service. */
  isOfficial?: boolean;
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
  /** v38d: vertical primary CTA (Order Print / Book Slot / Request Site Visit / …). */
  primaryCta?: ListingHeroPrimaryCta | null;
  /** v25c: additional live hybrid customer module chips launching UniversalActionHost */
  secondaryActions?: ListingSecondaryAction[];
  /** Opens UnifiedBookingModal immediately on mount (e.g. from `/listing/[id]?book=1`). */
  autoOpenBookingModal?: boolean;
  initialBookingCheckIn?: string | null;
  initialBookingCheckOut?: string | null;
  initialBookingResourceId?: string | null;
  initialBookingScheduleId?: string | null;
}

const PRIMARY_CTA_ICONS: Record<ListingPrimaryCtaKind, React.ElementType> = {
  order_print: Printer,
  book_slot: CalendarDays,
  site_visit: Home,
  catalogue: ShoppingBag,
  menu: UtensilsCrossed,
  enquire: MessageSquare,
};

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
  isFoundingPartner = false,
  foundingPartnerNumber = null,
  logoUrl = null,
  isOfficial = false,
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
  primaryCta = null,
  secondaryActions = [],
  autoOpenBookingModal = false,
  initialBookingCheckIn = null,
  initialBookingCheckOut = null,
  initialBookingResourceId = null,
  initialBookingScheduleId = null,
}: ListingDetailHeroClientProps) {
  const isHydrated = useHydrated();
  const { startAction } = useUniversalAction();
  const { openShareSheet, openShareToBulletin } = useShare();
  const { isSaved, toggleSave, isFollowing, toggleFollow } = useSavedInterests();
  const { hubLocalities } = useAppConfig();
  const saveItemType =
    verticalRootKey === 'real_estate' ? 'property' : 'listing';
  const saved = isHydrated && isSaved(saveItemType, listingId);
  const canFollowBusiness =
    verticalRootKey !== 'real_estate' && verticalRootKey !== 'public_civic';
  const followed =
    isHydrated && canFollowBusiness && isFollowing('shop_listing', listingId);

  const [bookingModalOpen, setBookingModalOpen] = useState<boolean>(
    Boolean(autoOpenBookingModal)
  );
  const [reportModalOpen, setReportModalOpen] = useState<boolean>(false);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);
  const [followerCount, setFollowerCount] = useState<number>(0);

  const normalizedLogoUrl = useMemo(() => {
    const trimmed = typeof logoUrl === 'string' ? logoUrl.trim() : '';
    return trimmed.length > 0 ? trimmed : null;
  }, [logoUrl]);
  const showCustomLogoImg =
    Boolean(normalizedLogoUrl) && failedLogoUrl !== normalizedLogoUrl;
  const showOfficialDefaultLogo = isOfficial && !showCustomLogoImg;

  useEffect(() => {
    if (!canFollowBusiness || !listingId || !isSupabaseConfigured()) return;
    let active = true;
    supabase
      .rpc('get_listing_follower_count', { p_listing_id: listingId })
      .then(({ data, error }) => {
        if (!active || error || typeof data !== 'number') return;
        setFollowerCount(Math.max(0, data));
      });
    return () => {
      active = false;
    };
  }, [canFollowBusiness, listingId]);

  const handleToggleFollowBusiness = async () => {
    if (!canFollowBusiness) return;
    const nowFollowed = await toggleFollow('shop_listing', listingId);
    setFollowerCount((prev) =>
      nowFollowed ? prev + 1 : Math.max(0, prev - 1)
    );
  };

  useEffect(() => {
    if (autoOpenBookingModal) {
      setBookingModalOpen(true);
    }
  }, [autoOpenBookingModal]);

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
    formatLocalityBreadcrumb(
      rawCleanLocality,
      isHydrated ? hubLocalities : [],
    ) || rawCleanLocality;
  const cleanAddress = stripRawCoordinates(address);
  const locationLine =
    cleanAddress &&
    cleanAddress.toLowerCase() !== rawCleanLocality.toLowerCase() &&
    cleanAddress.toLowerCase() !== cleanLocality.toLowerCase()
      ? [cleanAddress, cleanLocality].filter(Boolean).join(' • ')
      : cleanLocality;
  // v38d: never show a bare ₹0; 'Price on Req' labels (from formatListingPrice) are allowed.
  const showPrice =
    typeof priceLabel === 'string' &&
    priceLabel.trim().length > 0 &&
    !/^\s*(from\s+)?₹\s*0+(\.0+)?\s*$/i.test(priceLabel);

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
    ? buildContextualWhatsAppUrl(waSource, {
        type: 'listing_enquiry',
        listingTitle: title,
        locality: cleanLocality || null,
        priceLabel: showPrice ? priceLabel : null,
        itemType:
          verticalRootKey === 'real_estate'
            ? 'property'
            : verticalRootKey === 'restaurant_food'
              ? 'dish'
              : verticalRootKey === 'shop_catalogue'
                ? 'product'
                : 'listing',
        url:
          isHydrated && typeof window !== 'undefined'
            ? `${window.location.origin}/listing/${encodeURIComponent(listingId)}`
            : null,
      })
    : null;
  const hasCoords =
    coordinates &&
    Number.isFinite(coordinates.lat) &&
    Number.isFinite(coordinates.lng) &&
    !(coordinates.lat === 0 && coordinates.lng === 0);

  const directionsUrl = hasCoords
    ? buildInAppDirectionsUrl({
        lat: coordinates.lat,
        lng: coordinates.lng,
        label: cleanLocality ? `${title} (${cleanLocality})` : title,
        listingId,
      })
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

  const hasNoMedia = validGallery.length === 0 && validPanoramas.length === 0;

  // v38d+: Book Slot / Book Room / Book Seat primary CTA opens UnifiedBookingModal in-place.
  const PrimaryCtaIcon = primaryCta ? PRIMARY_CTA_ICONS[primaryCta.kind] : null;
  const isPrimaryCtaModalBooking = Boolean(
    primaryCta &&
      (primaryCta.kind === 'book_slot' ||
        (primaryCta.href && /\/book(?:[?#].*)?$/.test(primaryCta.href)))
  );
  const showLegacyBookButton = isBookable && !isPrimaryCtaModalBooking;
  const handlePrimaryCtaClick = (
    e: React.MouseEvent<HTMLAnchorElement | HTMLButtonElement>
  ) => {
    if (!primaryCta) return;
    if (isPrimaryCtaModalBooking) {
      e.preventDefault();
      setBookingModalOpen(true);
      return;
    }
    if (primaryCta.kind === 'enquire') {
      e.preventDefault();
      openAssistantChannel({
        channel: 'enquiries',
        itemContext: {
          listingId,
          listingTitle: title,
          locality: cleanLocality || null,
          whatsappPhone: whatsappPhone || null,
          contactPhone: contactPhone || null,
          itemType: verticalRootKey === 'real_estate' ? 'property' : 'listing',
          priceLabel: showPrice ? priceLabel : null,
          url:
            typeof window !== 'undefined'
              ? `${window.location.origin}/listing/${encodeURIComponent(listingId)}`
              : null,
        },
      });
      return;
    }
    if (primaryCta.tabKey || primaryCta.targetId) {
      e.preventDefault();
      requestListingDetailTab(primaryCta.tabKey ?? null, primaryCta.targetId ?? null);
    }
  };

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
      {hasNoMedia ? (
        // v38d: high-contrast dark fallback when the listing has no cover photo / 360°.
        <div
          data-testid="listing-detail-hero-fallback"
          className="relative flex aspect-[16/7] max-h-[280px] w-full flex-col items-center justify-center gap-3 overflow-hidden bg-gradient-to-br from-slate-900 via-slate-800 to-slate-950 px-6 text-center"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/5"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-12 -left-8 h-36 w-36 rounded-full bg-white/5"
          />
          <div
            role="img"
            aria-label={VERTICAL_BADGE_LABELS[verticalRootKey] || 'Local Listing'}
            title={VERTICAL_BADGE_LABELS[verticalRootKey] || 'Local Listing'}
            data-testid="listing-hero-ddoodle-logo-fallback"
            className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-white/15 bg-white/10 text-white shadow-xs"
          >
            <DDoodleLogo variant="icon" size={34} />
          </div>
          <div className="relative max-w-[min(90%,420px)] space-y-1">
            <p className="line-clamp-2 text-base sm:text-lg font-extrabold leading-tight text-white">
              {title}
            </p>
            <p className="truncate text-xs font-medium text-slate-200">
              {[categoryLabel || 'Local Listing', cleanLocality || cleanAddress]
                .filter(Boolean)
                .join(' · ') || 'Churachandpur'}
            </p>
          </div>
        </div>
      ) : (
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
      )}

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
          {isFoundingPartner && (
            <FoundingPartnerBadge number={foundingPartnerNumber} className="rounded-lg px-2.5 py-1 text-[11px]" />
          )}
          {isOfficial && (
            <span
              data-testid="listing-detail-official-badge"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/10 px-2.5 py-1 text-[11px] font-bold text-[var(--ps-accent)]"
            >
              <DDoodleLogo variant="icon" size={14} />
              <span>Official DD oodle</span>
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
          {canFollowBusiness && (followerCount > 0 || followed) && (
            <span
              data-testid="listing-detail-follower-count"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-text-muted)] tabular-nums"
            >
              <Users className="h-3 w-3 text-[var(--ps-accent)] shrink-0" aria-hidden="true" />
              <span>
                {Math.max(followerCount, followed ? 1 : 0)}{' '}
                {Math.max(followerCount, followed ? 1 : 0) === 1
                  ? 'follower'
                  : 'followers'}
              </span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex items-center gap-3 min-w-0">
            {(showCustomLogoImg || showOfficialDefaultLogo) && (
              <div
                data-testid={
                  showOfficialDefaultLogo
                    ? 'listing-detail-official-logo'
                    : 'listing-detail-custom-logo'
                }
                className="flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] shadow-2xs"
              >
                {showCustomLogoImg && normalizedLogoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={normalizedLogoUrl}
                    alt={`${title} logo`}
                    referrerPolicy="no-referrer"
                    onError={() => setFailedLogoUrl(normalizedLogoUrl)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <DDoodleLogo variant="icon" size={28} />
                )}
              </div>
            )}
            <h1 className="min-w-0 text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-tight text-[var(--ps-text)] leading-tight">
              {title}
            </h1>
          </div>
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

      {/* 3a. v38d: vertical primary CTA + Call / WhatsApp / Directions (44px+) */}
      <div
        data-testid="listing-detail-primary-actions"
        className="flex flex-wrap items-center gap-2 px-4 pt-3.5 sm:px-5"
      >
        {primaryCta && PrimaryCtaIcon && (
          isPrimaryCtaModalBooking ? (
            <button
              type="button"
              onClick={handlePrimaryCtaClick}
              data-testid="listing-detail-primary-cta"
              data-cta-kind={primaryCta.kind}
              className="inline-flex min-h-[44px] h-11 w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-5 text-xs font-black text-[var(--btn-primary-fg)] shadow-xs transition-opacity hover:opacity-95 cursor-pointer"
            >
              <PrimaryCtaIcon className="h-4 w-4" aria-hidden="true" />
              <span>{primaryCta.label}</span>
            </button>
          ) : primaryCta.href && !primaryCta.tabKey && !primaryCta.targetId ? (
            <Link
              href={primaryCta.href}
              data-testid="listing-detail-primary-cta"
              data-cta-kind={primaryCta.kind}
              className="inline-flex min-h-[44px] h-11 w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-5 text-xs font-black text-[var(--btn-primary-fg)] shadow-xs transition-opacity hover:opacity-95"
            >
              <PrimaryCtaIcon className="h-4 w-4" aria-hidden="true" />
              <span>{primaryCta.label}</span>
            </Link>
          ) : primaryCta.href ? (
            <a
              href={primaryCta.href}
              onClick={handlePrimaryCtaClick}
              data-testid="listing-detail-primary-cta"
              data-cta-kind={primaryCta.kind}
              className="inline-flex min-h-[44px] h-11 w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-5 text-xs font-black text-[var(--btn-primary-fg)] shadow-xs transition-opacity hover:opacity-95"
            >
              <PrimaryCtaIcon className="h-4 w-4" aria-hidden="true" />
              <span>{primaryCta.label}</span>
            </a>
          ) : (
            <button
              type="button"
              onClick={handlePrimaryCtaClick}
              data-testid="listing-detail-primary-cta"
              data-cta-kind={primaryCta.kind}
              className="inline-flex min-h-[44px] h-11 w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-5 text-xs font-black text-[var(--btn-primary-fg)] shadow-xs transition-opacity hover:opacity-95 cursor-pointer"
            >
              <PrimaryCtaIcon className="h-4 w-4" aria-hidden="true" />
              <span>{primaryCta.label}</span>
            </button>
          )
        )}

        {sanitizedTel && (
          <a
            href={`tel:${sanitizedTel}`}
            data-testid="listing-detail-call-btn"
            className={`${ACTION_BTN} flex-1 sm:flex-none`}
          >
            <Phone className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
            <span>Call</span>
          </a>
        )}

        {whatsappUrl && (
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="listing-detail-whatsapp-btn"
            className={`${ACTION_BTN} flex-1 sm:flex-none`}
          >
            <MessageCircle className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <span>WhatsApp</span>
          </a>
        )}

        {directionsUrl && (
          <a
            href={directionsUrl}
            data-testid="listing-detail-directions-btn"
            className={`${ACTION_BTN} flex-1 sm:flex-none`}
          >
            <Navigation className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
            <span>Directions</span>
          </a>
        )}
      </div>

      {/* 3b. Secondary action strip (44px+): Hybrid Secondary Actions · Pick N Drop · Save · Share · Post to Bulletin */}
      <div
        data-testid="listing-detail-action-strip"
        className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar px-4 py-3 sm:flex-wrap sm:px-5"
      >
        {secondaryActions.map((act) => {
          const IconComp =
            act.kind === 'print'
              ? Printer
              : act.kind === 'shop'
                ? ShoppingBag
                : act.kind === 'restaurant'
                  ? act.initialView === 'reserve'
                    ? CalendarDays
                    : UtensilsCrossed
                  : act.kind === 'booking'
                    ? CalendarDays
                    : act.kind === 'visit'
                      ? Home
                      : MessageSquare;
          return (
            <button
              key={`sec-${act.key}-${act.initialView || 'default'}`}
              type="button"
              onClick={() => {
                if (act.kind === 'booking') {
                  setBookingModalOpen(true);
                  return;
                }
                startAction({
                  kind: act.kind,
                  listingId,
                  listingTitle: title,
                  listingVertical: verticalRootKey ?? null,
                  listingLocality: locality ?? null,
                  coordinates: coordinates ?? null,
                  initialMode: bookingMode ?? null,
                  initialView: act.initialView ?? null,
                });
              }}
              data-testid={act.testId || `listing-detail-secondary-action-${act.key}`}
              className="inline-flex shrink-0 min-h-[44px] h-11 items-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 hover:bg-[var(--ps-accent)]/18 px-3.5 text-xs font-extrabold text-[var(--ps-accent)] shadow-2xs transition cursor-pointer"
            >
              <IconComp className="h-4 w-4" aria-hidden="true" />
              <span>{act.label}</span>
            </button>
          );
        })}

        {showLegacyBookButton &&
          !secondaryActions.some((a) => a.kind === 'booking') && (
          <button
            type="button"
            onClick={() => setBookingModalOpen(true)}
            data-testid="listing-detail-book-now-btn"
            className="inline-flex shrink-0 min-h-[44px] h-11 items-center gap-1.5 rounded-xl bg-[#047857] hover:bg-[#065f46] px-4 text-xs font-black text-white shadow-xs transition cursor-pointer"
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

        {canDispatchPnd && (
          <Link
            href={pndHref}
            data-testid="listing-detail-pick-n-drop-btn"
            className={`${ACTION_BTN} shrink-0`}
          >
            <Truck className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
            <span>Pick N Drop</span>
          </Link>
        )}
        <ActionMenuDropdown
          triggerLabel="More"
          align="left"
          testId="listing-hero-more-menu"
          items={[
            ...(directionsUrl
              ? [{
                  id: 'in-app-dir',
                  label: 'In-App Directions',
                  description: 'Open route dock inside Explore',
                  href: directionsUrl,
                  icon: <Navigation className="h-4 w-4 text-[var(--ps-accent)]" />,
                }]
              : []),
            ...(hasCoords
              ? [{
                  id: 'gmaps-dir',
                  label: 'Open in Google Maps',
                  description: 'Hands-free road navigation',
                  href: `https://www.google.com/maps/dir/?api=1&destination=${coordinates!.lat},${coordinates!.lng}`,
                  external: true,
                  icon: <MapPin className="h-4 w-4 text-emerald-600" />,
                }]
              : []),
          ]}
        />

        <button
          type="button"
          onClick={() => void toggleSave(saveItemType, listingId)}
          aria-pressed={saved}
          data-testid="listing-detail-save-btn"
          className={`inline-flex shrink-0 min-h-[44px] h-11 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition-colors cursor-pointer ${
            saved
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
          }`}
        >
          <Bookmark className={`h-4 w-4 ${saved ? 'fill-current' : ''}`} aria-hidden="true" />
          <span>{saved ? 'Saved' : 'Save'}</span>
        </button>

        {canFollowBusiness && (
          <button
            type="button"
            onClick={() => void handleToggleFollowBusiness()}
            aria-pressed={followed}
            data-testid="listing-detail-follow-btn"
            className={`inline-flex shrink-0 min-h-[44px] h-11 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition-colors cursor-pointer ${
              followed
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
            }`}
          >
            {followed ? (
              <UserCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <UserPlus className="h-4 w-4 text-[var(--ps-accent)] shrink-0" aria-hidden="true" />
            )}
            <span>{followed ? 'Following' : 'Follow'}</span>
            {followerCount > 0 && (
              <span className="ml-0.5 rounded-full bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums">
                {followerCount}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={handleRichShare}
          data-testid="listing-hero-share-btn"
          className={`${ACTION_BTN} shrink-0`}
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
          className={`${ACTION_BTN} shrink-0`}
        >
          <Megaphone className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
          <span>Post to Bulletin</span>
        </button>

        {verticalRootKey !== 'public_civic' && (
          <button
            type="button"
            data-testid="listing-hero-report-issue-btn"
            onClick={() => setReportModalOpen(true)}
            className={`${ACTION_BTN} shrink-0 hover:border-rose-500/60 hover:text-rose-600 dark:hover:text-rose-400`}
          >
            <Flag className="h-4 w-4 text-rose-500" aria-hidden="true" />
            <span>Report an Issue</span>
          </button>
        )}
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
        <UnifiedBookingModal
          isOpen={bookingModalOpen}
          onClose={() => setBookingModalOpen(false)}
          listingId={listingId}
          listingTitle={title}
          listingVertical={verticalRootKey}
          initialMode={bookingMode}
          initialCheckIn={initialBookingCheckIn}
          initialCheckOut={initialBookingCheckOut}
          initialResourceId={initialBookingResourceId}
          initialScheduleId={initialBookingScheduleId}
        />
      )}

      {verticalRootKey !== 'public_civic' && (
        <ReportListingIssueModal
          open={reportModalOpen}
          onClose={() => setReportModalOpen(false)}
          listingId={listingId}
          listingTitle={title}
        />
      )}
    </section>
  );
}

export default ListingDetailHeroClient;
