'use client';

import React, { useContext, useEffect, useMemo, useState } from 'react';
import {
  BedDouble,
  CheckCircle2,
  Clock,
  Info,
  MessageSquare,
} from 'lucide-react';
import { useUniversalAction } from '@/components/actions/UniversalActionProvider';
import {
  resolveListingPrimaryAction,
  toUniversalActionTarget,
} from '@/lib/discovery/listing-actions';
import {
  ListingSummarySheetActionsContext,
  ListingSummarySheetShell,
} from '@/components/discovery/ListingSummarySheetShell';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import {
  addDaysToYmd,
  diffYmdDays,
  formatBookingInr,
  getAmenityLabel,
  getHotelStayTypeLabel,
  getTodayIstYmd,
  type ApiAvailabilityResponse,
} from '@/lib/bookings/client-helpers';
import type { Listing } from '@/lib/types';

export interface HotelSummaryModalProps {
  listing: Listing;
  onClose: () => void;
  onOpenFullDetailPage: (listingId: string) => void;
}

export function HotelSummaryModal({
  listing,
  onClose,
  onOpenFullDetailPage,
}: HotelSummaryModalProps) {
  const todayYmd = useMemo(() => getTodayIstYmd(), []);
  const [checkIn, setCheckIn] = useState<string>(todayYmd);
  const [checkOut, setCheckOut] = useState<string>(() =>
    addDaysToYmd(todayYmd, 1)
  );
  const [availability, setAvailability] =
    useState<ApiAvailabilityResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const { startAction } = useUniversalAction();
  const { onStartInlineBooking } = useContext(ListingSummarySheetActionsContext);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setErrorMsg(null);

    const url = `/api/bookings/availability?listingId=${encodeURIComponent(
      listing.id
    )}&checkIn=${encodeURIComponent(checkIn)}&checkOut=${encodeURIComponent(
      checkOut
    )}`;

    fetch(url, { cache: 'no-store' })
      .then(async (res) => {
        const json = (await res
          .json()
          .catch(() => ({}))) as ApiAvailabilityResponse;
        if (!res.ok) {
          throw new Error(json.error || 'Could not load room availability.');
        }
        return json;
      })
      .then((data) => {
        if (!cancelled) setAvailability(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Live room availability temporarily unavailable.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [listing.id, checkIn, checkOut]);

  const summary = listing.vertical_summary || {};
  const stayTypeLabel = getHotelStayTypeLabel(
    typeof summary.stay_type === 'string' ? summary.stay_type : 'hotel'
  );
  const amenities: string[] = Array.isArray(summary.top_amenities)
    ? summary.top_amenities.map((a) => String(a || '').trim()).filter(Boolean)
    : [];

  const totalRemainingRooms = (availability?.resources || []).reduce(
    (sum, r) => sum + Math.max(0, Number(r.remainingUnits ?? 0)),
    0
  );

  const minNightlyRate =
    availability?.resources && availability.resources.length > 0
      ? Math.min(...availability.resources.map((r) => r.baseRateInr))
      : summary.min_rate_inr !== null &&
          summary.min_rate_inr !== undefined &&
          Number.isFinite(Number(summary.min_rate_inr))
        ? Number(summary.min_rate_inr)
        : null;

  const nights = diffYmdDays(checkIn, checkOut);
  const isTonight = checkIn === todayYmd && nights === 1;

  const handleCheckInChange = (nextCheckIn: string) => {
    setCheckIn(nextCheckIn);
    if (nextCheckIn >= checkOut) {
      setCheckOut(addDaysToYmd(nextCheckIn, 1));
    }
  };

  const handleCheckOutChange = (nextCheckOut: string) => {
    if (nextCheckOut <= checkIn) {
      setCheckOut(addDaysToYmd(checkIn, 1));
    } else {
      setCheckOut(nextCheckOut);
    }
  };

  const rateText =
    minNightlyRate !== null
      ? `From ${formatBookingInr(minNightlyRate)}/night`
      : null;

  const resourceCount =
    availability?.resources?.length || Number(summary.resource_count || 0);
  const primaryAction = useMemo(
    () =>
      resolveListingPrimaryAction({
        ...listing,
        vertical_summary: {
          ...(listing.vertical_summary || {}),
          resource_count: resourceCount,
        },
      }),
    [listing, resourceCount]
  );
  const canBookLive = primaryAction.kind === 'booking';

  return (
    <ListingSummarySheetShell
      listing={listing}
      onClose={onClose}
      testId="hotel-summary-modal"
      ariaLabel={`Quick stay summary for ${listing.title}`}
      categoryLabel={stayTypeLabel}
      shareVerticalBadge="Stays & Hotels"
      sharePriceLabel={rateText}
      verticalBadgeSlot={
        <span className="inline-flex items-center gap-1 rounded-md bg-indigo-600/95 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white shadow-xs backdrop-blur-sm">
          <BedDouble className="h-3 w-3" />
          {stayTypeLabel}
        </span>
      }
      priceHighlight={
        minNightlyRate !== null ? (
          <span className="font-mono text-sm font-extrabold text-indigo-700 dark:text-indigo-300 tabular-nums shrink-0">
            {formatBookingInr(minNightlyRate)}
            <span className="text-[10px] font-semibold opacity-75">/night</span>
          </span>
        ) : null
      }
      shortcuts={[
        canBookLive
          ? {
              key: 'book_now',
              label: primaryAction.label || 'Book Room',
              icon: BedDouble,
              onClick: () => {
                if (onStartInlineBooking) {
                  onClose();
                  onStartInlineBooking({
                    listing,
                    initialCheckIn: checkIn,
                    initialCheckOut: checkOut,
                  });
                  return;
                }
                onClose();
                const fallbackTarget = toUniversalActionTarget(listing, 'booking', {
                  initialMode: 'nightly_stay',
                  initialCheckIn: checkIn,
                  initialCheckOut: checkOut,
                });
                if (fallbackTarget) startAction(fallbackTarget);
              },
              tone: 'primary',
              testId: 'hotel-summary-primary-cta',
            }
          : {
              key: 'enquire',
              label: 'Enquire',
              icon: MessageSquare,
              onClick: () => {
                onClose();
                const fallbackTarget = toUniversalActionTarget(listing, 'enquiry');
                if (fallbackTarget) startAction(fallbackTarget);
              },
              tone: 'primary',
              testId: 'hotel-summary-primary-cta',
            },
      ]}
      onOpenFullDetails={() => {
        onClose();
        onOpenFullDetailPage(listing.id);
      }}
    >
      <div className="space-y-3">
        {/* Compact Check-In / Check-Out Selector */}
        <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5">
          <CustomDateTimeInput
            label="Check-In"
            mode="date"
            value={checkIn}
            onChange={(val) => {
              if (!val) return;
              handleCheckInChange(val < todayYmd ? todayYmd : val);
            }}
            clearable={false}
            testId="hotel-summary-checkin"
          />
          <CustomDateTimeInput
            label={`Check-Out (${nights}n)`}
            mode="date"
            value={checkOut}
            onChange={(val) => {
              if (!val) return;
              const minOut = addDaysToYmd(checkIn, 1);
              handleCheckOutChange(val < minOut ? minOut : val);
            }}
            clearable={false}
            testId="hotel-summary-checkout"
          />
        </div>

        {/* Live Rooms Available Strip */}
        {isLoading ? (
          <div className="dd-shimmer h-14 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]" />
        ) : errorMsg ? (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/8 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            <Info className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-indigo-500/25 bg-indigo-500/8 px-3 py-2.5">
            <div>
              <p className="text-xs font-extrabold text-indigo-900 dark:text-indigo-200">
                {totalRemainingRooms > 0
                  ? `${totalRemainingRooms} ${
                      totalRemainingRooms === 1 ? 'Room' : 'Rooms'
                    } Available ${isTonight ? 'Tonight' : 'for Dates'}`
                  : 'Sold Out for Selected Dates'}
              </p>
              {(availability?.checkInTime || availability?.checkOutTime) && (
                <p className="mt-0.5 flex items-center gap-1 text-[10px] font-medium text-indigo-800/80 dark:text-indigo-300/80">
                  <Clock className="h-3 w-3 shrink-0" />
                  Check-in {availability.checkInTime || '12:00 PM'} · Check-out{' '}
                  {availability.checkOutTime || '11:00 AM'}
                </p>
              )}
            </div>
            {minNightlyRate !== null && (
              <div className="text-right shrink-0">
                <span className="block font-mono text-sm font-extrabold text-indigo-800 dark:text-indigo-200 tabular-nums">
                  {formatBookingInr(minNightlyRate)}
                </span>
                <span className="block text-[9px] font-semibold uppercase text-indigo-700/80 dark:text-indigo-300/80">
                  per night
                </span>
              </div>
            )}
          </div>
        )}

        {/* Verified Amenity Pills */}
        {amenities.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {amenities.slice(0, 6).map((a) => (
              <span
                key={a}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text)]"
              >
                <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                {getAmenityLabel(a)}
              </span>
            ))}
          </div>
        )}

      </div>
    </ListingSummarySheetShell>
  );
}

export default HotelSummaryModal;
