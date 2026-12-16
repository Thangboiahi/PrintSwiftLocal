'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BadgeCheck,
  MapPin,
  Navigation,
  Phone,
  Printer,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import { MarketplaceGridSkeleton } from '@/components/shared/Skeletons';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { formatLocalityBreadcrumb } from '@/lib/geography/localityTree';
import type { HubLocalityItem } from '@/lib/config/types';
import {
  computeDistanceMeters,
  formatDistanceLabel,
  type CommercePrintProvider,
  type UserGeoCoords,
} from '@/components/marketplace/commerce-hub-types';

export interface PrintTabViewProps {
  providers: CommercePrintProvider[];
  isLoading: boolean;
  activeHubName: string;
  hubLocalities: HubLocalityItem[];
  userCoords: UserGeoCoords | null;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
}

export function PrintTabView({
  providers,
  isLoading,
  activeHubName,
  hubLocalities,
  userCoords,
  hasActiveFilters,
  onResetFilters,
}: PrintTabViewProps) {
  if (isLoading) {
    return <MarketplaceGridSkeleton count={6} />;
  }

  if (providers.length === 0) {
    return (
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 sm:p-10 text-center space-y-3">
        <div className="w-11 h-11 mx-auto rounded-xl bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] flex items-center justify-center text-[var(--ps-text-muted)]">
          <Printer className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-bold text-[var(--ps-text)]">
            No matching print counters in {activeHubName}
          </h2>
          <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
            {hasActiveFilters
              ? 'Try selecting All capabilities to see every active print & digital service shop.'
              : 'Active print shops and digital service counters in this hub will appear here.'}
          </p>
        </div>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={onResetFilters}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold hover:opacity-95 transition-opacity cursor-pointer"
          >
            Reset Filters
          </button>
        )}
      </div>
    );
  }

  return (
    <section
      data-testid="marketplace-print-tab-content"
      className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4"
    >
      {providers.map((shop) => {
        const cleanTitle = splitSamplePrefix(shop.title).title;
        const localityLabel =
          formatLocalityBreadcrumb(shop.locality, hubLocalities) || shop.locality;
        const distanceLabel = formatDistanceLabel(
          computeDistanceMeters(userCoords, shop.lat, shop.lng)
        );
        const telHref = shop.phone
          ? `tel:${shop.phone.replace(/[^\d+]/g, '')}`
          : null;

        const statusDotClass = shop.isOpenNow
          ? 'bg-emerald-500'
          : shop.isBusy
            ? 'bg-amber-500'
            : 'bg-rose-500';
        const statusText = shop.isTemporarilyClosed
          ? 'Closed'
          : shop.isBusy
            ? 'Busy Pause'
            : shop.isOpenNow
              ? 'Open'
              : 'Offline';
        const statusTextClass = shop.isOpenNow
          ? 'text-emerald-700 dark:text-emerald-400'
          : shop.isBusy
            ? 'text-amber-700 dark:text-amber-400'
            : 'text-rose-600 dark:text-rose-400';

        return (
          <article
            key={shop.listingId}
            data-testid={`marketplace-print-card-${shop.listingId}`}
            className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col justify-between gap-3.5 transition-colors hover:border-[var(--ps-accent)]/55"
          >
            <div className="space-y-2.5">
              {/* Top Row: Badge + Live Status */}
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                  {shop.isFirstParty ? (
                    <>
                      <ShieldCheck
                        className="w-3 h-3 text-[var(--ps-accent)] shrink-0"
                        aria-hidden="true"
                      />
                      <span>Official Print</span>
                    </>
                  ) : shop.isVerified || shop.canOrderOnlinePrint ? (
                    <>
                      <BadgeCheck
                        className="w-3 h-3 text-[var(--ps-accent)] shrink-0"
                        aria-hidden="true"
                      />
                      <span>Verified Print</span>
                    </>
                  ) : (
                    <>
                      <Printer
                        className="w-3 h-3 text-[var(--ps-text-muted)] shrink-0"
                        aria-hidden="true"
                      />
                      <span>Print Counter</span>
                    </>
                  )}
                </span>

                <span
                  className={`inline-flex items-center gap-1.5 text-[11px] font-semibold shrink-0 ${statusTextClass}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
                  <span>
                    {statusText}
                    {shop.turnaroundLabel && shop.isOpenNow
                      ? ` · ${shop.turnaroundLabel}`
                      : ''}
                  </span>
                </span>
              </div>

              {/* Title + Locality & Distance */}
              <div className="space-y-1">
                <h2 className="text-sm sm:text-base font-bold text-[var(--ps-text)] leading-snug line-clamp-2">
                  {cleanTitle}
                </h2>
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--ps-text-muted)]">
                  <span className="inline-flex items-center gap-1 truncate max-w-[200px]">
                    <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{localityLabel}</span>
                  </span>
                  {distanceLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums shrink-0">{distanceLabel}</span>
                    </>
                  )}
                </div>
              </div>

              {/* Declared Capability & Rate Chips */}
              {shop.capabilityChips.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {shop.capabilityChips.map((chip) => (
                    <span
                      key={chip}
                      className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 text-[11px] font-semibold text-[var(--ps-text)] tabular-nums"
                    >
                      {chip}
                    </span>
                  ))}
                </div>
              )}

              {/* Pick N Drop Ready Cue for Online Print Counters */}
              {shop.canOrderOnlinePrint && shop.supportsPickNDrop && (
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--ps-text-muted)]">
                  <Truck
                    className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0"
                    aria-hidden="true"
                  />
                  <span>Pick N Drop Ready · Private 48h auto-purge files</span>
                </div>
              )}
            </div>

            {/* Entitlement-Aware Primary CTA */}
            {shop.canOrderOnlinePrint ? (
              <div className="flex items-center gap-2 pt-2 border-t border-[var(--ps-border)]/70">
                <Link
                  href={`/listing/${encodeURIComponent(shop.listingId)}`}
                  className="min-h-[44px] px-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center justify-center shrink-0 transition-colors"
                >
                  Details
                </Link>
                <Link
                  href={`/listing/${encodeURIComponent(shop.listingId)}/print`}
                  data-testid={`upload-pdf-print-${shop.listingId}`}
                  className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity"
                >
                  <Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">Upload PDF &amp; Print</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-[var(--ps-border)]/70">
                {telHref ? (
                  <a
                    href={telHref}
                    className="min-h-[44px] px-2 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center justify-center gap-1 hover:opacity-95 transition-opacity"
                  >
                    <Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Call</span>
                  </a>
                ) : (
                  <Link
                    href={`/listing/${encodeURIComponent(shop.listingId)}`}
                    className="min-h-[44px] px-2 rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] text-xs font-bold inline-flex items-center justify-center gap-1 hover:opacity-95 transition-opacity"
                  >
                    <span>Enquire</span>
                  </Link>
                )}
                <Link
                  href={`/explore?listing=${encodeURIComponent(shop.listingId)}`}
                  className="min-h-[44px] px-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center justify-center gap-1 transition-colors"
                >
                  <Navigation className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Map</span>
                </Link>
                <Link
                  href={`/listing/${encodeURIComponent(shop.listingId)}`}
                  className="min-h-[44px] px-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] text-xs font-semibold text-[var(--ps-text)] inline-flex items-center justify-center transition-colors"
                >
                  Details
                </Link>
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
