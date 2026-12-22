'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  BadgeCheck,
  BedDouble,
  Bookmark,
  Bus,
  Calendar,
  Car,
  Clock,
  Crosshair,
  Flag,
  Home,
  IndianRupee,
  Landmark,
  Leaf,
  MapPin,
  MessageCircle,
  MessageSquare,
  Navigation,
  Phone,
  Printer,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Siren,
  Sparkles,
  Star,
  Truck,
  UtensilsCrossed,
  Wifi,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useUniversalAction } from '@/components/actions/UniversalActionProvider';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { buildInAppDirectionsUrl } from '@/lib/map/directions';
import { useShare } from '@/components/ui/ShareSheetModal';
import {
  ListingMediaGallery,
  extractListingGalleryMedia,
} from '@/components/discovery/ListingMediaGallery';
import {
  resolveListingSecondaryActions,
  toUniversalActionTarget,
  type ListingActionIconKey,
} from '@/lib/discovery/listing-actions';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import { CATEGORY_LABELS } from '@/lib/rules';
import { useAppStore } from '@/lib/store';
import type { Listing } from '@/lib/types';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { buildListingSharePayload, type SharePayload } from '@/lib/utils/share';
import { buildContextualWhatsAppUrl } from '@/lib/utils/whatsapp';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { resolveListingLogoDisplay } from '@/lib/listings/official-branding';
import { getListingTemporaryClosedState } from '@/lib/listings/availability';
import { resolveListingLiveCapabilities } from '@/lib/verticals/capabilities';
import { getListingVerticalConfig } from '@/lib/verticals/listing-vertical-config';
import { ReportListingIssueModal } from '@/components/discovery/ReportListingIssueModal';

const SECONDARY_ACTION_ICONS: Record<ListingActionIconKey, LucideIcon> = {
  printer: Printer,
  calendar: Calendar,
  bed: BedDouble,
  bus: Bus,
  home: Home,
  'shopping-bag': ShoppingBag,
  utensils: UtensilsCrossed,
  message: MessageSquare,
  phone: Phone,
  landmark: Landmark,
  truck: Truck,
};

/**
 * Host-level actions for every Summary sheet (all verticals render through this
 * shell). Explore provides `onRecenterListing` so the map Recenter control lives
 * exclusively in the sheet header instead of the floating selected card.
 */
export interface ListingSummarySheetActions {
  onRecenterListing?: (listing: Listing) => void;
  onStartInlineBooking?: (params: {
    listing: Listing;
    initialResourceId?: string | null;
    initialCheckIn?: string | null;
    initialCheckOut?: string | null;
  }) => void;
}

export const ListingSummarySheetActionsContext =
  createContext<ListingSummarySheetActions>({});

/**
 * Allows console preview hosts to render the live public Summary Sheet inline
 * without a second backdrop portal or duplicate close button.
 */
export interface ListingSummarySheetPreviewConfig {
  embedded?: boolean;
  hideTopbarClose?: boolean;
}

export const ListingSummarySheetPreviewContext =
  createContext<ListingSummarySheetPreviewConfig>({});

/** v26b: one interactive vertical shortcut in the single summary shortcut row */
export interface SummaryShortcut {
  key: string;
  label: string;
  icon?: LucideIcon;
  href?: string;
  external?: boolean;
  onClick?: () => void;
  tone?: 'primary' | 'neutral' | 'success';
  testId?: string;
}

export interface SummaryFeaturePill {
  key: string;
  label: string;
  icon?: LucideIcon;
}

const FEATURE_KEYWORDS: Array<{ re: RegExp; label: string; icon: LucideIcon }> = [
  { re: /pure[\s_-]*veg|vegetarian/i, label: 'Pure Veg', icon: Leaf },
  { re: /parking/i, label: 'Parking', icon: Car },
  { re: /wi-?fi/i, label: 'Wi-Fi', icon: Wifi },
  { re: /24\s*[x×]\s*7|24\/7|emergency/i, label: '24×7 Emergency', icon: Siren },
  { re: /patta/i, label: 'Patta Verified', icon: ShieldCheck },
  { re: /sangam/i, label: 'Sangam Area', icon: MapPin },
  { re: /30\s*m(in)?\s*print|express\s*print|quick\s*print/i, label: '30m Print', icon: Printer },
  { re: /pick[\s_-]*n[\s_-]*drop|delivery/i, label: 'Delivery', icon: Truck },
];

/** Concise icon feature pills derived from live listing data (hours, UPI, tags). */
export function deriveListingFeaturePills(listing: Listing): SummaryFeaturePill[] {
  const pills: SummaryFeaturePill[] = [];
  const seen = new Set<string>();
  const push = (pill: SummaryFeaturePill) => {
    if (seen.has(pill.label)) return;
    seen.add(pill.label);
    pills.push(pill);
  };
  const hours = listing.opening_hours?.trim();
  if (hours) push({ key: 'hours', label: hours.length > 28 ? `${hours.slice(0, 27)}…` : hours, icon: Clock });
  // v27b: public civic records never advertise UPI unless a paid civic service opts in
  const isCivic = listing.listing_vertical === 'public_civic';
  const civicPaidService = Boolean(
    (listing.customFields as Record<string, unknown> | undefined)?.civic_paid_service
  );
  if (
    (listing.payment_mode === 'upi' || listing.payment_mode === 'both') &&
    (!isCivic || civicPaidService)
  ) {
    push({ key: 'upi', label: 'UPI Accepted', icon: IndianRupee });
  }
  const haystack = [
    ...(listing.custom_tags || []),
    listing.subcategory,
    ...Object.entries(listing.customFields || {})
      .filter(([, v]) => v === true || (typeof v === 'string' && v.length < 40))
      .map(([k, v]) => (v === true ? k : `${k} ${v}`)),
  ]
    .filter(Boolean)
    .join(' | ');
  for (const kw of FEATURE_KEYWORDS) {
    if (kw.re.test(haystack)) push({ key: kw.label, label: kw.label, icon: kw.icon });
  }
  return pills.slice(0, 8);
}

export interface ListingSummarySheetShellProps {
  listing: Listing;
  onClose: () => void;
  /** Optional override for vertical badge pill at top-left of media */
  verticalBadgeSlot?: React.ReactNode;
  /** Optional subtitle/category label override */
  categoryLabel?: string;
  /** Optional price or key metric highlight shown inline in identity strip */
  priceHighlight?: React.ReactNode;
  /** Optional string version of price for ShareSheetModal */
  sharePriceLabel?: string | null;
  /** Optional Share payload overrides */
  shareOverrides?: Partial<SharePayload>;
  /** Optional vertical badge string for ShareSheetModal */
  shareVerticalBadge?: string | null;
  /** Optional verified override */
  isVerifiedOverride?: boolean;
  /** Optional extra vertical-specific block (e.g. civic helplines) under the shortcuts row */
  quickActionsSlot?: React.ReactNode;
  /** Optional sticky footer bar — avoid; prefer `shortcuts` (zero duplicate CTAs) */
  footerSlot?: React.ReactNode;
  /** v26b: vertical primary shortcuts (Order Print, Book Now, Order Menu…). Call/WhatsApp/Full Details are auto-added. */
  shortcuts?: SummaryShortcut[];
  /** v26b: extra feature pills merged with auto-derived ones */
  featurePills?: SummaryFeaturePill[];
  /** v26b: Full Details handler (defaults to linking `/listing/[id]`) */
  onOpenFullDetails?: () => void;
  /** v26b: in-app directions handler (falls back to Google Maps link) */
  onDirections?: () => void;
  /** Recenter the Explore map on this listing (falls back to `ListingSummarySheetActionsContext`). */
  onRecenter?: () => void;
  /** v26b: hide the Pick N Drop icon in the top bar (e.g. civic records) */
  hidePickNDrop?: boolean;
  /** v26b: hide auto Call / WhatsApp shortcuts (vertical supplies its own) */
  hideContactShortcuts?: boolean;
  /** Hide save bookmark button (e.g., for civic records if undesired) */
  hideSaveButton?: boolean;
  /** Optional extra header content inside identity block */
  identityExtraSlot?: React.ReactNode;
  /** Modal max-width class */
  maxWidthClassName?: string;
  testId?: string;
  ariaLabel?: string;
  children: React.ReactNode;
}

const TOPBAR_BTN =
  'inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]';

function computeDistanceLabel(
  anchor: { lat: number; lng: number } | null | undefined,
  coords: { lat: number; lng: number } | undefined
): string | null {
  if (!anchor || !coords) return null;
  if (!Number.isFinite(anchor.lat) || !Number.isFinite(anchor.lng)) return null;
  if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return null;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(coords.lat - anchor.lat);
  const dLng = toRad(coords.lng - anchor.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(anchor.lat)) *
      Math.cos(toRad(coords.lat)) *
      Math.sin(dLng / 2) ** 2;
  const km = 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  if (!Number.isFinite(km) || km > 500) return null;
  return km < 1
    ? `${Math.max(50, Math.round(km * 1000))}m away`
    : `${km.toFixed(1)} km away`;
}

export function ListingSummarySheetShell({
  listing,
  onClose,
  verticalBadgeSlot,
  categoryLabel,
  priceHighlight,
  sharePriceLabel,
  shareOverrides,
  shareVerticalBadge,
  isVerifiedOverride,
  quickActionsSlot,
  footerSlot,
  hideSaveButton = false,
  identityExtraSlot,
  shortcuts = [],
  featurePills = [],
  onOpenFullDetails,
  onDirections,
  onRecenter,
  hidePickNDrop = false,
  hideContactShortcuts = false,
  maxWidthClassName = 'max-w-lg',
  testId = 'listing-summary-sheet',
  ariaLabel,
  children,
}: ListingSummarySheetShellProps) {
  const isHydrated = useHydrated();
  const { startAction } = useUniversalAction();
  const previewConfig = useContext(ListingSummarySheetPreviewContext);
  const isEmbeddedPreview = Boolean(previewConfig.embedded);
  const hideTopbarClose = Boolean(previewConfig.hideTopbarClose);
  useModalLock(!isEmbeddedPreview, onClose);
  useEffect(() => {
    if (isEmbeddedPreview) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isEmbeddedPreview, onClose]);
  const { onRecenterListing } = useContext(ListingSummarySheetActionsContext);
  const { openShareSheet } = useShare();
  const { customDefaultCenter, savedListingIds, toggleSavedListing } =
    useAppStore();
  const { isSaved: isUnifiedSaved, toggleSave: toggleUnifiedSave } =
    useSavedInterests();
  const [reportIssueOpen, setReportIssueOpen] = useState(false);
  const isCivicListing = listing.listing_vertical === 'public_civic';

  const liveCaps = useMemo(
    () => resolveListingLiveCapabilities(listing),
    [listing]
  );
  const tempClosedState = useMemo(
    () => getListingTemporaryClosedState(listing),
    [listing]
  );

  const { images, panoramas } = useMemo(
    () => extractListingGalleryMedia(listing),
    [listing]
  );

  const { title: cleanTitle, isSample } = splitSamplePrefix(listing.title);
  const isVerified =
    isVerifiedOverride !== undefined
      ? isVerifiedOverride
      : Boolean(
          listing.is_verified || listing.verificationStatus === 'verified_demo'
        );

  const effectiveSaved =
    savedListingIds.includes(listing.id) ||
    isUnifiedSaved('listing', listing.id);

  // Shared eyebrow resolver: skips generic placeholders like "General" and raw
  // machine keys, so the sheet never shows a bare "GENERAL" eyebrow.
  const resolvedCategory =
    categoryLabel?.trim() ||
    getListingVerticalConfig(listing).eyebrowLabel ||
    CATEGORY_LABELS[listing.category] ||
    'Directory';

  const distanceText = useMemo(
    () => computeDistanceLabel(customDefaultCenter, listing.coordinates),
    [customDefaultCenter, listing.coordinates]
  );

  const hasCoords =
    Number.isFinite(listing.coordinates?.lat) &&
    Number.isFinite(listing.coordinates?.lng) &&
    !(listing.coordinates.lat === 0 && listing.coordinates.lng === 0);
  const directionsUrl = hasCoords
    ? buildInAppDirectionsUrl({
        lat: listing.coordinates.lat,
        lng: listing.coordinates.lng,
        label: listing.locality ? `${cleanTitle} (${listing.locality})` : cleanTitle,
        listingId: listing.id,
      })
    : null;
  const pickNDropHref = `/explore?mode=pick_n_drop&pickupListingId=${encodeURIComponent(
    listing.id
  )}${
    hasCoords
      ? `&pickupLat=${listing.coordinates.lat}&pickupLng=${listing.coordinates.lng}&pickupLabel=${encodeURIComponent(
          listing.locality ? `${cleanTitle} (${listing.locality})` : cleanTitle
        )}`
      : ''
  }`;

  const resolvedFeaturePills = useMemo(() => {
    const merged = [...featurePills, ...deriveListingFeaturePills(listing)];
    const seen = new Set<string>();
    return merged.filter((p) => {
      if (seen.has(p.label)) return false;
      seen.add(p.label);
      return true;
    });
  }, [featurePills, listing]);

  const resolvedShortcuts = useMemo(() => {
    const list: SummaryShortcut[] = [...shortcuts];

    // Append hybrid secondary action chips for any additional 'live' customer modules
    const secondaryActions = resolveListingSecondaryActions(listing);
    for (const sec of secondaryActions) {
      const Icon = SECONDARY_ACTION_ICONS[sec.iconKey] ?? Sparkles;
      list.push({
        key: `secondary_${sec.key}`,
        label: sec.label,
        icon: Icon,
        onClick: () => {
          const target = toUniversalActionTarget(listing, sec.kind, {
            initialView: sec.initialView ?? null,
          });
          if (target) {
            onClose();
            startAction(target);
          }
        },
        testId: sec.testId,
      });
    }

    if (!hidePickNDrop && liveCaps.supportsPickNDrop) {
      list.push({
        key: 'pick_n_drop',
        label: 'Pick N Drop',
        icon: Truck,
        onClick: () => {
          const target = toUniversalActionTarget(listing, 'pnd');
          if (target) {
            onClose();
            startAction(target);
          }
        },
        testId: `summary-sheet-pnd-chip-${listing.id}`,
      });
    }

    const isCivicEntry =
      listing.listing_vertical === 'public_civic' ||
      listing.is_civic_record === true ||
      listing.category === 'public_place';
    const phone = listing.contactPhone?.replace(/[^+\d]/g, '') || '';
    const waSource = listing.whatsapp || listing.contactPhone || '';
    const listingPublicPath = isCivicEntry
      ? `/explore?civic=${encodeURIComponent(listing.id)}`
      : `/listing/${encodeURIComponent(listing.id)}`;
    const waUrl = waSource.replace(/[^\d]/g, '').length >= 10
      ? buildContextualWhatsAppUrl(waSource, {
          type: 'listing_enquiry',
          listingTitle: listing.title,
          locality: listing.locality,
          url:
            typeof window !== 'undefined'
              ? `${window.location.origin}${listingPublicPath}`
              : listingPublicPath,
        })
      : null;
    if (!hideContactShortcuts && phone) {
      list.push({ key: 'call', label: 'Call', icon: Phone, href: `tel:${phone}` });
    }
    if (!hideContactShortcuts && waUrl) {
      list.push({
        key: 'whatsapp',
        label: 'WhatsApp',
        icon: MessageCircle,
        href: waUrl,
        external: true,
        tone: 'success',
      });
    }
    if (!isCivicEntry) {
      list.push({
        key: 'full_details',
        label: 'Full Details',
        icon: ArrowRight,
        ...(onOpenFullDetails
          ? { onClick: onOpenFullDetails }
          : { href: `/listing/${encodeURIComponent(listing.id)}` }),
        testId: 'summary-sheet-full-details',
      });
    }
    const seen = new Set<string>();
    const seenLabels = new Set<string>();
    return list.filter((sc) => {
      const lowerLabel = sc.label.trim().toLowerCase();
      if (seen.has(sc.key) || seenLabels.has(lowerLabel)) return false;
      seen.add(sc.key);
      seenLabels.add(lowerLabel);
      return true;
    });
  }, [
    shortcuts,
    listing,
    hideContactShortcuts,
    onOpenFullDetails,
    hidePickNDrop,
    liveCaps.supportsPickNDrop,
    onClose,
    startAction,
  ]);

  const handleToggleSave = () => {
    toggleSavedListing(listing.id);
    void toggleUnifiedSave('listing', listing.id);
  };

  const recenterHandler =
    onRecenter ??
    (onRecenterListing && hasCoords
      ? () => onRecenterListing(listing)
      : undefined);
  const handleRecenter = recenterHandler
    ? () => {
        // Close first so the map behind the overlay is visible once it pans.
        onClose();
        recenterHandler();
      }
    : undefined;

  const handleShare = () => {
    const basePayload = buildListingSharePayload(listing, {
      title: cleanTitle,
      subtitle: [resolvedCategory, listing.locality].filter(Boolean).join(' · '),
      category: resolvedCategory,
      categoryLabel: resolvedCategory,
      verticalBadge: shareVerticalBadge ?? undefined,
      priceLabel: sharePriceLabel ?? undefined,
      priceText: sharePriceLabel ?? undefined,
      isVerified,
      verified: isVerified,
      ...shareOverrides,
    });
    openShareSheet(basePayload);
  };

  const sheetCardInner = (
    <>
      {/* Mobile Sheet Grab Indicator (omitted in embedded inline preview) */}
      {!isEmbeddedPreview && (
        <div className="flex sm:hidden [@media(max-height:500px)]:hidden items-center justify-center pt-2 pb-1 bg-[var(--ps-surface)] shrink-0">
          <span className="h-1 w-10 rounded-full bg-[var(--ps-border)]" />
        </div>
      )}

      {/* v26b: Sticky translucent icon-only action bar (Directions · Pick N Drop · Bookmark · Share · Recenter · Close) */}
      <div
        data-testid="summary-sheet-topbar"
        className="sticky top-0 z-20 flex shrink-0 items-center justify-between gap-1 border-b border-[var(--ps-border)]/70 bg-[var(--ps-surface)]/90 px-2 py-1 backdrop-blur-md"
      >
        <div className="flex items-center gap-0.5">
          {onDirections ? (
            <button
              type="button"
              onClick={onDirections}
              aria-label={`Directions to ${cleanTitle}`}
              title="Directions"
              data-testid="summary-sheet-directions-btn"
              className={TOPBAR_BTN}
            >
              <Navigation className="h-[18px] w-[18px]" />
            </button>
          ) : directionsUrl && (
            <a
              href={directionsUrl}
              aria-label={`Directions to ${cleanTitle}`}
              title="Directions"
              data-testid="summary-sheet-directions-btn"
              className={TOPBAR_BTN}
            >
              <Navigation className="h-[18px] w-[18px]" />
            </a>
          )}
          {!hidePickNDrop && liveCaps.supportsPickNDrop && (
            <Link
              href={pickNDropHref}
              onClick={onClose}
              aria-label={`Pick N Drop from ${cleanTitle}`}
              title="Pick N Drop"
              data-testid="summary-sheet-pnd-btn"
              className={TOPBAR_BTN}
            >
              <Truck className="h-[18px] w-[18px]" />
            </Link>
          )}
          {!hideSaveButton && (
            <button
              type="button"
              onClick={handleToggleSave}
              aria-label={effectiveSaved ? 'Remove bookmark' : 'Save listing'}
              aria-pressed={effectiveSaved}
              title={effectiveSaved ? 'Saved' : 'Bookmark'}
              data-testid="summary-sheet-save-btn"
              className={`${TOPBAR_BTN} ${effectiveSaved ? 'text-[var(--ps-accent)]' : ''}`}
            >
              <Bookmark className={`h-[18px] w-[18px] ${effectiveSaved ? 'fill-current' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={handleShare}
            aria-label={`Share ${cleanTitle}`}
            title="Share"
            data-testid="summary-sheet-share-btn"
            className={TOPBAR_BTN}
          >
            <Share2 className="h-[18px] w-[18px]" />
          </button>
          {handleRecenter && (
            <button
              type="button"
              onClick={handleRecenter}
              aria-label={`Recenter map on ${cleanTitle}`}
              title="Recenter on map"
              data-testid="summary-sheet-recenter-btn"
              className={TOPBAR_BTN}
            >
              <Crosshair className="h-[18px] w-[18px]" />
            </button>
          )}
        </div>
        {!hideTopbarClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close summary sheet"
            title="Close"
            data-testid="summary-sheet-close-btn"
            className={TOPBAR_BTN}
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Scrollable Content Region */}
      <div className={isEmbeddedPreview ? 'flex-1' : 'flex-1 overflow-y-auto overscroll-contain'}>
          {/* Top Full-Bleed Rounded Auto-Scrolling Photo Gallery + Lightbox + 360° */}
          <div className="px-2.5 pt-1 sm:px-0 sm:pt-0 [@media(max-height:500px)]:px-0 [@media(max-height:500px)]:pt-0">
            <ListingMediaGallery
              images={images}
              panoramas={panoramas}
              title={cleanTitle}
              subtitle={`${resolvedCategory} · ${listing.locality}`}
              category={listing.category}
              listingVertical={listing.listing_vertical}
              coordinates={listing.coordinates}
              aspectClassName="aspect-[16/9] [@media(max-height:500px)]:aspect-auto [@media(max-height:500px)]:h-[110px] [@media(max-height:500px)]:max-h-[110px]"
              roundedClassName="rounded-2xl sm:rounded-none [@media(max-height:500px)]:rounded-none"
              autoPlayMs={4000}
              topLeftSlot={verticalBadgeSlot}
            />
          </div>

          {/* Tight Identity & Vertical Specs Strip */}
          <div className="px-4 pt-3.5 pb-4 sm:px-5 [@media(max-height:500px)]:px-3.5 [@media(max-height:500px)]:pt-2 [@media(max-height:500px)]:pb-2.5 space-y-3.5 [@media(max-height:500px)]:space-y-2">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="rounded-md bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] truncate max-w-[180px]">
                    {resolvedCategory}
                  </span>
                  {isVerified && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                      <BadgeCheck className="h-3 w-3 shrink-0" />
                      <span>Verified</span>
                    </span>
                  )}
                  {resolveListingLogoDisplay(listing).isOfficial && (
                    <span
                      data-testid="summary-sheet-official-badge"
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/10 px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]"
                    >
                      <DDoodleLogo variant="icon" size={12} />
                      <span>Official DD oodle</span>
                    </span>
                  )}
                  {tempClosedState.isTemporarilyClosed && (
                    <span
                      data-testid="summary-sheet-temp-closed-badge"
                      className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300"
                    >
                      <Clock className="h-3 w-3 shrink-0" />
                      <span>{tempClosedState.badgeLabel}</span>
                    </span>
                  )}
                  {isSample && (
                    <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-[var(--ps-text-muted)]">
                      Sample
                    </span>
                  )}
                </div>

                {listing.rating > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300 tabular-nums shrink-0">
                    <Star className="h-3 w-3 fill-current" />
                    <span>{Number(listing.rating).toFixed(1)}</span>
                    {listing.reviewCount > 0 && (
                      <span className="opacity-75">({listing.reviewCount})</span>
                    )}
                  </span>
                )}
              </div>

              {(() => {
                const logoDisplay = resolveListingLogoDisplay(listing);
                const showLogoSlot =
                  logoDisplay.useOfficialDDoodleLogo || Boolean(logoDisplay.customLogoUrl);
                return (
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {showLogoSlot && (
                        <div
                          data-testid={
                            logoDisplay.useOfficialDDoodleLogo
                              ? 'summary-sheet-official-logo'
                              : 'summary-sheet-custom-logo'
                          }
                          className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]"
                        >
                          {logoDisplay.useOfficialDDoodleLogo || !logoDisplay.customLogoUrl ? (
                            <DDoodleLogo variant="icon" size={26} />
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={logoDisplay.customLogoUrl}
                              alt={`${cleanTitle} logo`}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                          )}
                        </div>
                      )}
                      <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-[var(--ps-text)] leading-snug min-w-0">
                        {cleanTitle}
                      </h2>
                    </div>
                    {priceHighlight}
                  </div>
                );
              })()}

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--ps-text-muted)]">
                <span className="inline-flex items-center gap-1 min-w-0">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
                  <span className="truncate font-medium">
                    {listing.address && listing.address !== listing.locality
                      ? `${listing.locality} · ${listing.address}`
                      : listing.locality}
                  </span>
                </span>
                {distanceText && (
                  <span className="shrink-0 font-semibold tabular-nums text-[var(--ps-text)]">
                    · {distanceText.replace(' away', '')}
                  </span>
                )}
              </div>

              {identityExtraSlot}
            </div>

            {/* v26b: concise icon feature pills */}
            {resolvedFeaturePills.length > 0 && (
              <div data-testid="summary-sheet-feature-pills" className="flex flex-wrap gap-1.5">
                {resolvedFeaturePills.map((pill) => {
                  const Icon = pill.icon || Sparkles;
                  return (
                    <span
                      key={pill.key}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text)]"
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
                      <span className="truncate max-w-[180px]">{pill.label}</span>
                    </span>
                  );
                })}
              </div>
            )}

            {/* v26b: single row of interactive vertical shortcuts (zero duplicates) */}
            <div
              data-testid="summary-sheet-shortcuts"
              className="flex flex-wrap gap-2"
            >
              {resolvedShortcuts.map((sc) => {
                const Icon = sc.icon;
                // v27b: wrap instead of horizontal scroll so "Full Details" never clips on narrow phones
                const cls = `inline-flex min-h-[44px] h-11 min-w-0 grow sm:grow-0 basis-[calc(50%-0.25rem)] sm:basis-auto items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                  sc.tone === 'primary'
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-xs hover:opacity-95'
                    : sc.tone === 'success'
                      ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                }`;
                const content = (
                  <>
                    {Icon && sc.key !== 'full_details' && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
                    <span>{sc.label}</span>
                    {sc.key === 'full_details' && <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
                  </>
                );
                if (sc.href && !sc.onClick) {
                  return sc.external || /^(tel:|https?:)/.test(sc.href) ? (
                    <a
                      key={sc.key}
                      href={sc.href}
                      target={sc.external ? '_blank' : undefined}
                      rel={sc.external ? 'noopener noreferrer' : undefined}
                      data-testid={sc.testId}
                      className={cls}
                    >
                      {content}
                    </a>
                  ) : (
                    <Link
                      key={sc.key}
                      href={sc.href}
                      onClick={onClose}
                      data-testid={sc.testId}
                      className={cls}
                    >
                      {content}
                    </Link>
                  );
                }
                return (
                  <button
                    key={sc.key}
                    type="button"
                    onClick={() => {
                      sc.onClick?.();
                    }}
                    data-testid={sc.testId}
                    className={cls}
                  >
                    {content}
                  </button>
                );
              })}
            </div>

            {/* Optional vertical-specific extras (e.g. civic helplines) */}
            {quickActionsSlot}

            {/* Main Vertical Body (no embedded map — the Explore map is already behind) */}
            {children}

            {!isCivicListing && !isEmbeddedPreview && (
              <div className="pt-2 border-t border-[var(--ps-border)]/70 flex justify-end">
                <button
                  type="button"
                  data-testid="summary-sheet-report-issue-btn"
                  onClick={() => setReportIssueOpen(true)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Report an Issue</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Bottom Action Bar (Primary Vertical CTA + Open Full Details) */}
        {footerSlot && (
          <div className="shrink-0 border-t border-[var(--ps-border)] bg-[var(--ps-surface)]/95 backdrop-blur-md px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
            {footerSlot}
          </div>
        )}
    </>
  );

  if (isEmbeddedPreview) {
    return (
      <div
        data-testid={`${testId}-embedded`}
        className={`flex w-full ${maxWidthClassName} mx-auto flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-lg`}
      >
        {sheetCardInner}
      </div>
    );
  }

  if (!isHydrated || typeof document === 'undefined') return null;
  const portalTarget =
    document.fullscreenElement instanceof HTMLElement
      ? document.fullscreenElement
      : document.body;
  if (!portalTarget) return null;

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel || `Quick summary for ${cleanTitle}`}
      data-testid={testId}
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:px-4 sm:pt-[calc(var(--app-header-height,56px)+12px)] sm:pb-4 [@media(max-height:500px)]:items-center [@media(max-height:500px)]:px-3 [@media(max-height:500px)]:pt-2 [@media(max-height:500px)]:pb-2 backdrop-blur-xs"
    >
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 24 }}
        transition={{ duration: 0.18, ease: 'easeOut' }}
        onClick={(e) => e.stopPropagation()}
        className={`flex w-full ${maxWidthClassName} h-auto max-h-[85dvh] [@media(max-height:500px)]:max-h-[calc(100dvh-16px)] flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl [@media(max-height:500px)]:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl`}
      >
        {sheetCardInner}
      </motion.div>
      {!isCivicListing && (
        <ReportListingIssueModal
          open={reportIssueOpen}
          onClose={() => setReportIssueOpen(false)}
          listingId={listing.id}
          listingTitle={cleanTitle}
        />
      )}
    </motion.div>,
    portalTarget
  );
}

export default ListingSummarySheetShell;
