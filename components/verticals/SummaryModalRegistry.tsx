'use client';

import React from 'react';
import Link from 'next/link';
import { AnimatePresence } from 'framer-motion';
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Lock,
  MessageCircle,
  Navigation,
  Phone,
  Printer,
  Sparkles,
  Truck,
} from 'lucide-react';
import { ListingSummarySheetShell } from '@/components/discovery/ListingSummarySheetShell';
import { BookingSummaryModal } from '@/components/verticals/bookings/BookingSummaryModal';
import { CivicSummaryModal } from '@/components/verticals/civic/CivicSummaryModal';
import { HotelSummaryModal } from '@/components/verticals/hotels/HotelSummaryModal';
import { RealEstateSummaryModal } from '@/components/verticals/real-estate/RealEstateSummaryModal';
import { RestaurantSummaryModal } from '@/components/verticals/restaurants/RestaurantSummaryModal';
import { ShopSummaryModal } from '@/components/verticals/shops/ShopSummaryModal';
import { resolveListingVertical } from '@/components/verticals/MapCardRegistry';
import type { PrintProfileBadgeSummary } from '@/lib/print-orders/client-helpers';
import { resolveListingLiveCapabilities } from '@/lib/verticals/capabilities';
import { getListingVerticalConfig } from '@/lib/verticals/listing-vertical-config';
import { CATEGORY_LABELS, getListingPriceLabel } from '@/lib/rules';
import { buildContextualWhatsAppUrl } from '@/lib/utils/whatsapp';
import type { Listing } from '@/lib/types';
import { useUniversalAction } from '@/components/actions/UniversalActionProvider';
import { LISTING_ACTION_ICONS } from '@/components/actions/action-icons';
import {
  resolveListingPrimaryAction,
  toUniversalActionTarget,
} from '@/lib/discovery/listing-actions';

export interface SummaryModalRegistryProps {
  listing: Listing | null;
  printProfile?: PrintProfileBadgeSummary | null;
  onClose: () => void;
  onOpenFullDetailPage: (listingId: string) => void;
  onCenterOnMap?: (listing: Listing) => void;
  onGetDirections?: (listing: Listing) => void;
}

const CAPABILITY_LABELS: Record<string, string> = {
  bw_a4: 'B&W A4',
  color_a4: 'Color A4',
  duplex: 'Duplex',
  a3_large: 'A3 Large',
  spiral_binding: 'Spiral Binding',
  lamination: 'Lamination',
  custom_digital_jobs: 'Custom Digital',
  sealed_envelope: 'Sealed Envelope',
};

export function SummaryModalRegistry({
  listing,
  printProfile = null,
  onClose,
  onOpenFullDetailPage,
  onCenterOnMap,
  onGetDirections,
}: SummaryModalRegistryProps) {
  const { startAction } = useUniversalAction();
  if (!listing) return null;

  // Pass 1: summary primary shortcuts start the SAME flow as the card CTA
  const startResolvedAction = (kind?: 'print') => {
    if (!listing) return;
    onClose();
    const target = toUniversalActionTarget(
      listing,
      kind ?? resolveListingPrimaryAction(listing, { printProfile })
    );
    if (target) startAction(target);
  };

  const vertical = resolveListingVertical(listing, Boolean(printProfile));

  // 1. Public & Government Services (`public_civic`)
  if (vertical === 'public_civic') {
    return (
      <AnimatePresence>
        <CivicSummaryModal
          key={listing.id}
          listing={listing}
          onClose={onClose}
          onCenterOnMap={onCenterOnMap}
          onGetDirections={onGetDirections}
        />
      </AnimatePresence>
    );
  }

  // 1B. Bookable Venues & Turfs (`booking_venue`)
  if (vertical === 'booking_venue') {
    return (
      <AnimatePresence>
        <BookingSummaryModal
          key={listing.id}
          listing={listing}
          onClose={onClose}
          onOpenFullDetailPage={onOpenFullDetailPage}
        />
      </AnimatePresence>
    );
  }

  // 1C. Hotels, Homestays & Lodges (`hotel_stay`)
  if (vertical === 'hotel_stay') {
    return (
      <AnimatePresence>
        <HotelSummaryModal
          key={listing.id}
          listing={listing}
          onClose={onClose}
          onOpenFullDetailPage={onOpenFullDetailPage}
        />
      </AnimatePresence>
    );
  }

  // 1D. Local Storefronts (`shop_catalogue`)
  if (vertical === 'shop_catalogue') {
    return (
      <AnimatePresence>
        <ShopSummaryModal
          key={listing.id}
          listing={listing}
          onClose={onClose}
          onOpenFullDetailPage={onOpenFullDetailPage}
        />
      </AnimatePresence>
    );
  }

  // 1E. Restaurants & Cafés (`restaurant_food`)
  if (vertical === 'restaurant_food') {
    return (
      <AnimatePresence>
        <RestaurantSummaryModal
          key={listing.id}
          listing={listing}
          onClose={onClose}
          onOpenFullDetailPage={onOpenFullDetailPage}
        />
      </AnimatePresence>
    );
  }

  // 1F. Real Estate & Properties (`real_estate`)
  if (vertical === 'real_estate') {
    return (
      <AnimatePresence>
        <RealEstateSummaryModal
          key={listing.id}
          listing={listing}
          onClose={onClose}
          onOpenFullDetailPage={onOpenFullDetailPage}
        />
      </AnimatePresence>
    );
  }

  // 2. Print & Digital Services (`print_digital`)
  if (vertical === 'print_digital') {
    const summary = listing.vertical_summary || {};
    const isFirstParty = Boolean(
      printProfile?.isFirstParty ?? summary.is_first_party_printswift
    );
    const isAccepting = Boolean(
      printProfile
        ? printProfile.hasActiveEntitlement &&
            printProfile.isAcceptingOrders &&
            !printProfile.isBusyPaused
        : summary.is_accepting_orders
    );
    const verifiedMap =
      printProfile?.verifiedCapabilities ||
      (summary.verified_capabilities as Record<string, boolean> | undefined) ||
      {};
    const verifiedCaps = Object.entries(verifiedMap)
      .filter(([, ok]) => Boolean(ok))
      .map(([key]) => CAPABILITY_LABELS[key] || key.replace(/_/g, ' '));
    const canOrderPrint = resolveListingLiveCapabilities(
      listing,
      printProfile
    ).canOrderPrint;

    return (
      <AnimatePresence>
        <ListingSummarySheetShell
          key={listing.id}
          listing={listing}
          onClose={onClose}
          testId="print-summary-modal"
          ariaLabel={`Print counter summary for ${listing.title}`}
          categoryLabel="Print & Digital"
          shareVerticalBadge="Print & Digital"
          sharePriceLabel={isAccepting ? 'Express Print' : null}
          isVerifiedOverride={Boolean(
            listing.is_verified ||
              listing.verificationStatus === 'verified_demo' ||
              isFirstParty
          )}
          verticalBadgeSlot={
            isFirstParty ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/95 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white shadow-xs backdrop-blur-sm">
                <Sparkles className="h-3 w-3" />
                Official DD oodle Print
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-md bg-teal-600/95 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white shadow-xs backdrop-blur-sm">
                <Printer className="h-3 w-3" />
                Print &amp; Digital
              </span>
            )
          }
          identityExtraSlot={
            <div className="pt-0.5">
              <span
                className={`inline-flex rounded-md px-2 py-0.5 text-[10px] font-bold ${
                  isAccepting
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {isAccepting ? 'Accepting Online Orders' : 'Preview / Paused'}
              </span>
            </div>
          }
          shortcuts={
            canOrderPrint
              ? [
                  {
                    key: 'order_print',
                    label: 'Order Print',
                    icon: Printer,
                    onClick: () => startResolvedAction('print'),
                    tone: 'primary',
                    testId: 'print-summary-primary-cta',
                  },
                ]
              : []
          }
          onOpenFullDetails={() => {
            onClose();
            onOpenFullDetailPage(listing.id);
          }}
        >
          <div className="space-y-3">
            {verifiedCaps.length > 0 && (
              <div>
                <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Verified Print Capabilities
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {verifiedCaps.map((cap) => (
                    <span
                      key={cap}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]"
                    >
                      <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                      {cap}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3 py-2 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                Private file protection · Your files auto-delete 48 hours after
                collection.
              </span>
            </div>

          </div>
        </ListingSummarySheetShell>
      </AnimatePresence>
    );
  }

  // 3. General & All Other Verticals -> Unified Quick Summary Sheet
  const priceLabel = getListingPriceLabel(listing);
  const genericPrimaryAction = resolveListingPrimaryAction(listing, { printProfile });

  return (
    <AnimatePresence>
      <ListingSummarySheetShell
        key={listing.id}
        listing={listing}
        onClose={onClose}
        testId="quick-summary-modal"
        shortcuts={
          genericPrimaryAction.hostable
            ? [
                {
                  key: 'primary_action',
                  label: genericPrimaryAction.label,
                  icon: LISTING_ACTION_ICONS[genericPrimaryAction.iconKey],
                  onClick: () => startResolvedAction(),
                  tone: 'primary',
                  testId: 'quick-summary-primary-cta',
                },
              ]
            : []
        }
        ariaLabel={`Quick summary for ${listing.title}`}
        categoryLabel={getListingVerticalConfig(listing).eyebrowLabel}
        shareVerticalBadge={CATEGORY_LABELS[listing.category]}
        sharePriceLabel={priceLabel || null}
        priceHighlight={
          priceLabel ? (
            <span className="font-mono text-sm font-extrabold text-[var(--ps-accent)] tabular-nums shrink-0">
              {priceLabel}
            </span>
          ) : null
        }
        onDirections={
          onGetDirections
            ? () => {
                onGetDirections(listing);
                onClose();
              }
            : undefined
        }
        onOpenFullDetails={() => {
          onClose();
          onOpenFullDetailPage(listing.id);
        }}
      >
        <div className="space-y-3">
          {(listing.shortDescription || listing.description) && (
            <p className="line-clamp-3 text-xs leading-relaxed text-[var(--ps-text-muted)]">
              {listing.shortDescription || listing.description}
            </p>
          )}

        </div>
      </ListingSummarySheetShell>
    </AnimatePresence>
  );
}

export default SummaryModalRegistry;
