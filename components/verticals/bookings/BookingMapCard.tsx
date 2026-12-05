'use client';

import React from 'react';
import Image from 'next/image';
import {
  BadgeCheck,
  CalendarDays,
  Layers,
  MapPin,
  Star,
} from 'lucide-react';
import { ListingPrimaryActionButton } from '@/components/actions/ListingPrimaryActionButton';
import {
  formatBookingInr,
  getBookingUnitShortLabel,
} from '@/lib/bookings/client-helpers';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { supabaseMediaImageLoader } from '@/lib/supabase/storage';
import type { Listing } from '@/lib/types';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { resolveListingLogoDisplay } from '@/lib/listings/official-branding';
import { CardLocalityWithDistance } from '@/components/verticals/CardDistanceContext';

export interface BookingMapCardProps {
  item: Listing;
  isSaved: boolean;
  isHovered: boolean;
  isSelected: boolean;
  isMobileLandscape: boolean;
  showOutsideViewportBadge?: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenSummary: () => void;
  onBook?: () => void;
  onCenterOnMap: () => void;
  onToggleSave: () => void;
}

export function BookingMapCard({
  item,
  isHovered,
  isSelected,
  isMobileLandscape,
  showOutsideViewportBadge = false,
  onMouseEnter,
  onMouseLeave,
  onOpenSummary,
  onBook,
}: BookingMapCardProps) {
  const summary = item.vertical_summary || {};
  const minRateInr =
    summary.min_rate_inr !== null &&
    summary.min_rate_inr !== undefined &&
    Number.isFinite(Number(summary.min_rate_inr))
      ? Number(summary.min_rate_inr)
      : null;
  const unitLabel = getBookingUnitShortLabel(
    typeof summary.primary_unit === 'string' ? summary.primary_unit : 'hourly'
  );
  const resourceCount = Math.max(0, Number(summary.resource_count || 0));
  const isAccepting = summary.is_accepting_bookings !== false;
  const isVerified = Boolean(
    item.is_verified || item.verificationStatus === 'verified_demo'
  );
  const logoDisplay = resolveListingLogoDisplay(item);
  const coverUrl = logoDisplay.thumbnailUrl || '';
  const { title: cleanTitle } = splitSamplePrefix(item.title);

  return (
    <div
      data-testid={`booking-map-card-${item.id}`}
      data-listing-id={item.id}
      data-listing-vertical="booking_venue"
      data-selected={isSelected ? 'true' : 'false'}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={onOpenSummary}
      className={`group relative w-full max-w-[440px] mx-auto rounded-2xl border transition-all duration-150 ease-out cursor-pointer ${
        isMobileLandscape ? 'p-2.5 gap-2' : 'p-3 gap-2.5'
      } flex flex-col justify-between bg-[var(--ps-surface)] ${
        isSelected
          ? 'border-emerald-600 dark:border-emerald-400 ring-1 ring-emerald-500/30 shadow-sm'
          : isHovered
            ? 'border-emerald-500/60 dark:border-emerald-500/50 shadow-sm'
            : 'border-[var(--ps-border)] hover:border-emerald-500/50 shadow-2xs'
      }`}
    >
      {/* Top Row: Thumbnail + Verified Dot, Title, Locality & Distance, Compact Status/Price/Rating Pills */}
      <div className="flex items-start gap-2.5">
        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-emerald-500/25 bg-emerald-500/10">
          {logoDisplay.useOfficialDDoodleLogo ? (
            <div
              role="img"
              aria-label={`${cleanTitle} — Official DD oodle`}
              data-testid="ddoodle-official-logo"
              className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[var(--ps-surface)] to-[var(--ps-surface-alt)]"
            >
              <DDoodleLogo variant="icon" size={30} />
            </div>
          ) : coverUrl ? (
            <Image
              loader={supabaseMediaImageLoader}
              unoptimized={false}
              src={coverUrl}
              alt={cleanTitle}
              fill
              sizes="64px"
              referrerPolicy="no-referrer"
              className="object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-emerald-700 dark:text-emerald-300">
              <CalendarDays className="h-6 w-6" aria-hidden="true" />
            </div>
          )}
          {isVerified && (
            <span
              title="Verified on DD oodle"
              className="pointer-events-none absolute top-1 left-1 inline-flex h-4.5 w-4.5 items-center justify-center rounded-full bg-emerald-600 text-white shadow-xs ring-2 ring-[var(--ps-surface)]"
            >
              <BadgeCheck className="h-2.5 w-2.5" aria-hidden="true" />
            </span>
          )}
          <span
            aria-hidden="true"
            className="absolute bottom-1 right-1 inline-flex h-4.5 w-4.5 items-center justify-center rounded-md bg-emerald-600 text-white shadow-xs"
          >
            <CalendarDays className="h-2.5 w-2.5" />
          </span>
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="line-clamp-1 text-xs sm:text-sm font-bold tracking-tight text-[var(--ps-text)] group-hover:text-emerald-700 dark:group-hover:text-emerald-300 transition-colors">
            {cleanTitle}
          </h3>

          <div className="flex items-center gap-1 text-[11px] text-[var(--ps-text-muted)] min-w-0">
            <MapPin className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <CardLocalityWithDistance locality={item.locality} />
          </div>

          <div className="flex flex-wrap items-center gap-1 text-[10px]">
            {minRateInr !== null && (
              <span className="inline-flex items-center rounded-md bg-emerald-600/12 px-1.5 py-0.5 font-mono font-extrabold text-emerald-800 dark:text-emerald-300 tabular-nums">
                {formatBookingInr(minRateInr)}/{unitLabel}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-bold ${
                isAccepting
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isAccepting ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              {isAccepting ? 'Instant Slots' : 'Paused'}
            </span>
            {resourceCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-semibold text-[var(--ps-text-muted)]">
                <Layers className="h-2.5 w-2.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                {resourceCount} {resourceCount === 1 ? 'Space' : 'Spaces'}
              </span>
            )}
            {Number(item.rating || 0) > 0 && (
              <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/10 px-1.5 py-0.5 font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                <Star className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                {Number(item.rating).toFixed(1)}
              </span>
            )}
            {showOutsideViewportBadge && (
              <span className="rounded-md border border-amber-500/20 bg-amber-500/10 px-1.5 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                Outside View
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Single 44px+ Primary Action CTA (Secondary actions live in BookingSummaryModal) */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="pt-2 border-t border-[var(--ps-border)]/70"
      >
        <ListingPrimaryActionButton
          listing={item}
          onBook={onBook}
          testId={`booking-quick-cta-${item.id}`}
          className="inline-flex min-h-[44px] h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white shadow-2xs transition hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500 whitespace-nowrap"
        />
      </div>
    </div>
  );
}

export default BookingMapCard;
