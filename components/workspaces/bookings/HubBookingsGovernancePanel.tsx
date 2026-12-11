'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  BedDouble,
  Bus,
  CalendarDays,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  ResponsiveTableScroll,
  WorkspaceTableToolbar,
} from '@/components/ui/ResponsiveTableWrapper';
import { toast } from '@/components/ui/ToastProvider';
import { VehicleSeatMatrix } from '@/components/vehicles/VehicleSeatMatrix';
import { countSeats, parseSeatLayout } from '@/lib/vehicles/seat-matrix';
import {
  VEHICLE_PAYMENT_POLICY_OPTIONS,
  VEHICLE_SERVICE_CATEGORY_OPTIONS,
} from '@/lib/vehicles/vehicle-options';
import {
  formatBookingInr,
  formatIstDateTime,
  getAmenityLabel,
  getHotelStayTypeLabel,
} from '@/lib/bookings/client-helpers';
import type {
  HotelAmenities,
  HotelPaymentPolicy,
  ListingHotelProfile,
  ResourceBooking,
} from '@/lib/bookings/types';
import { isRealHubUuid } from '@/lib/config/types';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

export interface HubBookingsGovernancePanelProps {
  hubId: string;
  hubName: string;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

interface HydratedHotelRow extends ListingHotelProfile {
  listingTitle: string;
  listingLocality: string;
}

interface HydratedHubBookingRow extends ResourceBooking {
  listingTitle: string;
  resourceName: string;
}

interface ScheduledBusCharterRow {
  id: string;
  title: string;
  stand_locality: string | null;
  total_seats: number;
  booking_mode: string;
  is_active: boolean;
  is_verified: boolean;
  panorama_360_urls?: string[] | null;
  seat_layout_json?: unknown;
  vehicle_category?: string | null;
  payment_policy?: string | null;
  vehicle_reg_no?: string | null;
  thumbnail_url?: string | null;
}

export function HubBookingsGovernancePanel({
  hubId,
  hubName,
  onNotice,
}: HubBookingsGovernancePanelProps) {
  const { setStatus } = useAppStatus();
  const [isLoading, setIsLoading] = useState(false);
  const [hotels, setHotels] = useState<HydratedHotelRow[]>([]);
  const [bookings, setBookings] = useState<HydratedHubBookingRow[]>([]);
  const [busCharters, setBusCharters] = useState<ScheduledBusCharterRow[]>([]);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  // Filters
  const [hotelSearch, setHotelSearch] = useState('');
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingStatusFilter, setBookingStatusFilter] = useState<string>('all');

  const emit = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      onNotice?.({ type, text });
      setStatus(type === 'info' ? 'idle' : type, text);
      if (type === 'success') toast.success(text);
      else if (type === 'error') toast.error(text);
      else toast.info(text);
    },
    [onNotice, setStatus]
  );

  const loadData = useCallback(async () => {
    if (!isRealHubUuid(hubId) || !isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const [hotelRes, bookRes, busRes] = await Promise.all([
        Promise.resolve(
          supabase
            .from('listing_hotel_profiles')
            .select('*, listings(id, title, locality)')
            .eq('hub_id', hubId)
            .order('updated_at', { ascending: false })
            .limit(100)
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('resource_bookings')
            .select(
              '*, listings(id, title), listing_booking_resources(id, name)'
            )
            .eq('hub_id', hubId)
            .order('created_at', { ascending: false })
            .limit(150)
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('vehicle_listings')
            .select(
              'id, title, stand_locality, total_seats, booking_mode, is_active, is_verified, panorama_360_urls, seat_layout_json, vehicle_category, payment_policy, vehicle_reg_no, thumbnail_url'
            )
            .eq('origin_hub_id', hubId)
            .order('created_at', { ascending: false })
            .limit(80)
        ).catch(() => ({ data: [] })),
      ]);

      if (Array.isArray(hotelRes.data)) {
        const mappedHotels: HydratedHotelRow[] = (
          hotelRes.data as Array<Record<string, unknown>>
        ).map((row) => {
          const listingRaw = Array.isArray(row.listings)
            ? (row.listings[0] as Record<string, unknown> | undefined)
            : (row.listings as Record<string, unknown> | undefined);
          return {
            ...(row as unknown as ListingHotelProfile),
            amenities: (row.amenities || {}) as HotelAmenities,
            verified_amenities: (row.verified_amenities || {}) as Record<
              string,
              boolean
            >,
            payment_policy: (row.payment_policy || {}) as HotelPaymentPolicy,
            listingTitle: String(listingRaw?.title || 'Hotel / Stay').replace(
              /^\[SAMPLE\]\s*/i,
              ''
            ),
            listingLocality: String(listingRaw?.locality || ''),
          };
        });
        setHotels(mappedHotels);
      }

      if (Array.isArray(bookRes.data)) {
        const mappedBookings: HydratedHubBookingRow[] = (
          bookRes.data as Array<Record<string, unknown>>
        ).map((row) => {
          const listingRaw = Array.isArray(row.listings)
            ? (row.listings[0] as Record<string, unknown> | undefined)
            : (row.listings as Record<string, unknown> | undefined);
          const resRaw = Array.isArray(row.listing_booking_resources)
            ? (row.listing_booking_resources[0] as
                | Record<string, unknown>
                | undefined)
            : (row.listing_booking_resources as
                | Record<string, unknown>
                | undefined);
          return {
            ...(row as unknown as ResourceBooking),
            total_amount_inr: Number(row.total_amount_inr || 0),
            advance_amount_inr: Number(row.advance_amount_inr || 0),
            balance_at_venue_inr: Number(row.balance_at_venue_inr || 0),
            listingTitle: String(listingRaw?.title || 'Listing').replace(
              /^\[SAMPLE\]\s*/i,
              ''
            ),
            resourceName: String(resRaw?.name || 'Resource'),
          };
        });
        setBookings(mappedBookings);
      }

      if (Array.isArray(busRes.data)) {
        const mappedBus: ScheduledBusCharterRow[] = (
          busRes.data as Array<Record<string, unknown>>
        ).map((row) => ({
          id: String(row.id || ''),
          title: String(row.title || 'Scheduled Route').replace(
            /^\[SAMPLE\]\s*/i,
            ''
          ),
          stand_locality:
            typeof row.stand_locality === 'string'
              ? row.stand_locality
              : null,
          total_seats: Number(row.total_seats || 4),
          booking_mode: String(row.booking_mode || 'per_seat'),
          is_active: row.is_active !== false,
          is_verified: Boolean(row.is_verified),
          // v40-SIM1: keep the media/seat fields — the 360° & seat preview read them.
          panorama_360_urls: Array.isArray(row.panorama_360_urls)
            ? (row.panorama_360_urls as string[])
            : null,
          seat_layout_json: row.seat_layout_json ?? null,
          vehicle_category:
            typeof row.vehicle_category === 'string' ? row.vehicle_category : null,
          payment_policy:
            typeof row.payment_policy === 'string' ? row.payment_policy : null,
          vehicle_reg_no:
            typeof row.vehicle_reg_no === 'string' ? row.vehicle_reg_no : null,
          thumbnail_url:
            typeof row.thumbnail_url === 'string' ? row.thumbnail_url : null,
        }));
        setBusCharters(mappedBus);
      }
    } catch (err) {
      emit(
        'error',
        err instanceof Error
          ? err.message
          : 'Failed to load hub bookings governance data.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [hubId, emit]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void loadData();
      }
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const handleToggleVerifiedAmenity = async (
    hotel: HydratedHotelRow,
    amenityKey: string
  ) => {
    const keyId = `${hotel.listing_id}:${amenityKey}`;
    setSavingKey(keyId);
    try {
      const nextVerified = {
        ...(hotel.verified_amenities || {}),
        [amenityKey]: !hotel.verified_amenities?.[amenityKey],
      };
      const { error } = await guardWrite(
        supabase
          .from('listing_hotel_profiles')
          .update({
            verified_amenities: nextVerified,
            updated_at: new Date().toISOString(),
          })
          .eq('listing_id', hotel.listing_id)
          .eq('hub_id', hubId)
          .select(),
        'Listing hotel profiles'
      );
      if (error) throw error;
      setHotels((prev) =>
        prev.map((h) =>
          h.listing_id === hotel.listing_id
            ? { ...h, verified_amenities: nextVerified }
            : h
        )
      );
      emit(
        'success',
        `${getAmenityLabel(amenityKey)} ${
          nextVerified[amenityKey] ? 'verified' : 'unverified'
        } for ${hotel.listingTitle}.`
      );
    } catch (err) {
      emit(
        'error',
        err instanceof Error ? err.message : 'Failed to update amenity check.'
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleToggleUpiVerified = async (hotel: HydratedHotelRow) => {
    const keyId = `${hotel.listing_id}:upi`;
    setSavingKey(keyId);
    try {
      const nextPolicy: HotelPaymentPolicy = {
        ...hotel.payment_policy,
        shop_upi_verified: !hotel.payment_policy?.shop_upi_verified,
      };
      const { error } = await guardWrite(
        supabase
          .from('listing_hotel_profiles')
          .update({
            payment_policy: nextPolicy,
            updated_at: new Date().toISOString(),
          })
          .eq('listing_id', hotel.listing_id)
          .eq('hub_id', hubId)
          .select(),
        'Listing hotel profiles'
      );
      if (error) throw error;
      setHotels((prev) =>
        prev.map((h) =>
          h.listing_id === hotel.listing_id
            ? { ...h, payment_policy: nextPolicy }
            : h
        )
      );
      emit(
        'success',
        `UPI ${nextPolicy.shop_upi_verified ? 'verified' : 'unverified'} for ${
          hotel.listingTitle
        }.`
      );
    } catch (err) {
      emit(
        'error',
        err instanceof Error ? err.message : 'Failed to update UPI status.'
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleToggleScheduledBusListing = async (
    bus: ScheduledBusCharterRow
  ) => {
    const keyId = `bus:${bus.id}`;
    setSavingKey(keyId);
    // v40-SIM1: an owner-published (active) but unverified vehicle gets "Verify Stand", not "Pause".
    const nextActive = bus.is_active && !bus.is_verified ? true : !bus.is_active;
    try {
      const { error } = await supabase.rpc(
        'hub_manager_verify_vehicle_listing',
        {
          p_vehicle_listing_id: bus.id,
          p_is_active: nextActive,
          p_notes: nextActive
            ? `Verified & activated for ${hubName}`
            : `Paused by Hub Manager (${hubName})`,
        }
      );
      if (error) throw error;
      setBusCharters((prev) =>
        prev.map((item) =>
          item.id === bus.id
            ? { ...item, is_active: nextActive, is_verified: nextActive }
            : item
        )
      );
      emit(
        'success',
        nextActive
          ? `Verified & activated "${bus.title}" in ${hubName}.`
          : `Paused "${bus.title}" in ${hubName}.`
      );
    } catch (err) {
      emit(
        'error',
        err instanceof Error
          ? err.message
          : 'Failed to update scheduled route status.'
      );
    } finally {
      setSavingKey(null);
    }
  };

  const filteredHotels = useMemo(() => {
    const q = hotelSearch.trim().toLowerCase();
    if (!q) return hotels;
    return hotels.filter(
      (h) =>
        h.listingTitle.toLowerCase().includes(q) ||
        h.listingLocality.toLowerCase().includes(q) ||
        h.stay_type.toLowerCase().includes(q) ||
        (h.payment_policy?.shop_upi_id || '').toLowerCase().includes(q)
    );
  }, [hotels, hotelSearch]);

  const filteredBookings = useMemo(() => {
    const q = bookingSearch.trim().toLowerCase();
    return bookings.filter((b) => {
      if (
        bookingStatusFilter !== 'all' &&
        b.booking_status !== bookingStatusFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        b.booking_code.toLowerCase().includes(q) ||
        b.listingTitle.toLowerCase().includes(q) ||
        b.resourceName.toLowerCase().includes(q) ||
        b.guest_name.toLowerCase().includes(q)
      );
    });
  }, [bookings, bookingSearch, bookingStatusFilter]);

  return (
    <div
      data-testid="hub-bookings-governance-panel"
      className="space-y-6 min-w-0 max-w-full"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <span>Bookings, Stays &amp; Inter-City Bus — {hubName}</span>
          </h3>
          <p className="text-xs text-[var(--ps-text-muted)]">
            Verify local hotel amenities, property UPI handles, and scheduled
            inter-city bus/charter stands, and monitor live hub reservations.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={isLoading}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
          />
          <span>Refresh</span>
        </button>
      </div>

      {/* Section 1: Local Hotel Amenity & UPI Verification */}
      <section className="space-y-3 min-w-0">
        <div className="flex items-center gap-2">
          <BedDouble className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
            1. Local Hotel Amenity &amp; UPI Verification ({hotels.length})
          </h4>
        </div>

        <WorkspaceTableToolbar
          searchQuery={hotelSearch}
          onSearchChange={setHotelSearch}
          searchPlaceholder="Search property, locality, stay type, or UPI…"
          filteredCount={filteredHotels.length}
          totalCount={hotels.length}
          countLabel="properties"
          hasActiveFilters={hotelSearch.trim().length > 0}
          onResetFilters={() => setHotelSearch('')}
        />

        <ResponsiveTableScroll minWidthClass="min-w-[820px]" stackOnMobile>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/80 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
              <tr>
                <th className="px-3 py-2.5">Property &amp; Type</th>
                <th className="px-3 py-2.5">
                  Claimed Amenities (Click to Verify)
                </th>
                <th className="px-3 py-2.5">Property UPI</th>
                <th className="px-3 py-2.5 text-right">UPI Verification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ps-border)]/70">
              {filteredHotels.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-4 py-8 text-center text-xs text-[var(--ps-text-muted)]"
                  >
                    No hotel/homestay profiles found in {hubName}.
                  </td>
                </tr>
              ) : (
                filteredHotels.map((h) => {
                  const claimedKeys = Object.entries(h.amenities || {})
                    .filter(([, enabled]) => Boolean(enabled))
                    .map(([k]) => k);
                  const upiVerified = Boolean(
                    h.payment_policy?.shop_upi_verified
                  );
                  return (
                    <tr
                      key={h.listing_id}
                      className="hover:bg-[var(--ps-bg)]/40 align-top"
                    >
                      <td className="px-3 py-2.5">
                        <p className="font-bold text-[var(--ps-text)]">
                          {h.listingTitle}
                        </p>
                        <p className="text-[10px] text-[var(--ps-text-muted)]">
                          {getHotelStayTypeLabel(h.stay_type)} ·{' '}
                          {h.listingLocality}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        {claimedKeys.length === 0 ? (
                          <span className="text-[11px] text-[var(--ps-text-muted)]">
                            No amenities claimed
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {claimedKeys.map((k) => {
                              const verified = Boolean(
                                h.verified_amenities?.[k]
                              );
                              const busy =
                                savingKey === `${h.listing_id}:${k}`;
                              return (
                                <button
                                  key={k}
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleToggleVerifiedAmenity(h, k)
                                  }
                                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold transition cursor-pointer ${
                                    verified
                                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                                      : 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200 hover:bg-amber-500/20'
                                  }`}
                                >
                                  {busy ? (
                                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                  ) : verified ? (
                                    <CheckCircle2 className="h-2.5 w-2.5" />
                                  ) : (
                                    <ShieldCheck className="h-2.5 w-2.5" />
                                  )}
                                  <span>{getAmenityLabel(k)}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">
                        {h.payment_policy?.shop_upi_id || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          disabled={savingKey === `${h.listing_id}:upi`}
                          onClick={() => void handleToggleUpiVerified(h)}
                          className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-bold transition cursor-pointer ${
                            upiVerified
                              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                              : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-emerald-500'
                          }`}
                        >
                          {savingKey === `${h.listing_id}:upi` ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <BadgeCheck className="h-3 w-3" />
                          )}
                          <span>
                            {upiVerified ? 'UPI Verified ✓' : 'Verify UPI'}
                          </span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </ResponsiveTableScroll>
      </section>

      {/* Section 2: Scheduled Inter-City Bus & Charter Stands */}
      <section className="space-y-3 min-w-0">
        <div className="flex items-center gap-2">
          <Bus className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
            2. Scheduled Inter-City Bus &amp; Charter Stands ({busCharters.length})
          </h4>
        </div>

        {busCharters.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--ps-border)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
            No scheduled inter-city bus or charter listings originating in{' '}
            {hubName}.
          </div>
        ) : (
          <div className="divide-y divide-[var(--ps-border)] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
            {busCharters.map((bus) => {
              const isBusy = savingKey === `bus:${bus.id}`;
              return (
                <div
                  key={bus.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-[var(--ps-text)]">
                        {bus.title}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                          bus.is_active
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {bus.is_active ? 'Active' : 'Paused'}
                      </span>
                      {bus.is_verified && (
                        <span className="inline-flex items-center rounded-md bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                          Verified Stand ✓
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Stand: {bus.stand_locality || hubName} · {bus.total_seats}{' '}
                      seats ·{' '}
                      {bus.booking_mode === 'per_seat'
                        ? 'Per-Seat Booking'
                        : 'Full Charter'}
                      {bus.vehicle_reg_no ? ` · ${bus.vehicle_reg_no}` : ''}
                    </p>
                    {(() => {
                      const layout = parseSeatLayout(bus.seat_layout_json);
                      const tours = (bus.panorama_360_urls || []).filter(Boolean);
                      const categoryLabel = VEHICLE_SERVICE_CATEGORY_OPTIONS.find(
                        (o) => o.value === bus.vehicle_category
                      )?.label;
                      const policyLabel = VEHICLE_PAYMENT_POLICY_OPTIONS.find(
                        (o) => o.value === bus.payment_policy
                      )?.label;
                      return (
                        <details
                          data-testid={`hub-vehicle-preview-${bus.id}`}
                          className="group mt-1"
                        >
                          <summary className="inline-flex min-h-[44px] cursor-pointer list-none items-center gap-1 text-[11px] font-bold text-[var(--ps-accent)]">
                            <span className="group-open:hidden">▸</span>
                            <span className="hidden group-open:inline">▾</span>
                            Vehicle 360° &amp; Seat Matrix
                            <span className="font-semibold text-[var(--ps-text-muted)]">
                              ({tours.length} tour{tours.length === 1 ? '' : 's'}
                              {layout ? ` · ${countSeats(layout)}-seat map` : ' · no seat map'})
                            </span>
                          </summary>
                          <div className="mt-1.5 space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
                            {(categoryLabel || policyLabel) && (
                              <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                                {categoryLabel && (
                                  <span className="rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[var(--ps-text)]">
                                    {categoryLabel}
                                  </span>
                                )}
                                {policyLabel && (
                                  <span className="rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[var(--ps-text)]">
                                    {policyLabel}
                                  </span>
                                )}
                              </div>
                            )}
                            {tours.length > 0 ? (
                              <div className="grid grid-cols-2 gap-1.5">
                                {tours.slice(0, 2).map((url, idx) => (
                                  <a
                                    key={url}
                                    href={url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="relative block aspect-[2/1] overflow-hidden rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)]"
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={url}
                                      alt={`360° interior tour ${idx + 1}`}
                                      loading="lazy"
                                      className="h-full w-full object-cover"
                                    />
                                    <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[9px] font-bold text-white">
                                      360° · {idx + 1}
                                    </span>
                                  </a>
                                ))}
                              </div>
                            ) : (
                              <p className="text-[11px] text-[var(--ps-text-muted)]">
                                No interior 360° tour uploaded yet — ask the owner to add one before verifying.
                              </p>
                            )}
                            {layout ? (
                              <VehicleSeatMatrix layout={layout} compact />
                            ) : (
                              <p className="text-[11px] text-[var(--ps-text-muted)]">
                                Seat map not set — customers will book by seat count only.
                              </p>
                            )}
                          </div>
                        </details>
                      );
                    })()}
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleToggleScheduledBusListing(bus)}
                    data-testid={`hub-vehicle-toggle-${bus.id}`}
                    className={`inline-flex min-h-[44px] shrink-0 justify-center items-center gap-1 rounded-lg px-3 text-xs font-bold cursor-pointer disabled:opacity-50 ${
                      bus.is_active && bus.is_verified
                        ? 'border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                        : 'bg-emerald-600 text-white'
                    }`}
                  >
                    {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>
                      {bus.is_active
                        ? bus.is_verified
                          ? 'Pause Stand'
                          : 'Verify Stand'
                        : 'Verify & Activate'}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 3: Hub Bookings Overview (Read-Only) */}
      <section className="space-y-3 min-w-0">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
            3. Hub Bookings Overview (Read-Only) ({bookings.length})
          </h4>
        </div>

        <WorkspaceTableToolbar
          searchQuery={bookingSearch}
          onSearchChange={setBookingSearch}
          searchPlaceholder="Search booking code, venue/hotel, or guest…"
          filteredCount={filteredBookings.length}
          totalCount={bookings.length}
          countLabel="bookings"
          hasActiveFilters={
            bookingSearch.trim().length > 0 || bookingStatusFilter !== 'all'
          }
          onResetFilters={() => {
            setBookingSearch('');
            setBookingStatusFilter('all');
          }}
        >
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                'all',
                'confirmed',
                'checked_in',
                'blocked',
                'pending_payment',
                'completed',
                'cancelled',
              ] as const
            ).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setBookingStatusFilter(st)}
                className={`h-7 rounded-md px-2 text-[10px] font-semibold capitalize cursor-pointer ${
                  bookingStatusFilter === st
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                }`}
              >
                {st.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
        </WorkspaceTableToolbar>

        <ResponsiveTableScroll minWidthClass="min-w-[820px]" stackOnMobile>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/80 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
              <tr>
                <th className="px-3 py-2.5">Code</th>
                <th className="px-3 py-2.5">Listing / Resource</th>
                <th className="px-3 py-2.5">Guest</th>
                <th className="px-3 py-2.5">Window</th>
                <th className="px-3 py-2.5">Total / Advance</th>
                <th className="px-3 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ps-border)]/70">
              {filteredBookings.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-8 text-center text-xs text-[var(--ps-text-muted)]"
                  >
                    No bookings found for {hubName}.
                  </td>
                </tr>
              ) : (
                filteredBookings.map((b) => (
                  <tr key={b.id} className="hover:bg-[var(--ps-bg)]/40">
                    <td className="px-3 py-2.5 font-mono font-bold">
                      {b.booking_source === 'walk_in_block'
                        ? 'WALK-IN'
                        : b.booking_code}
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-bold text-[var(--ps-text)]">
                        {b.listingTitle}
                      </p>
                      <p className="text-[10px] text-[var(--ps-text-muted)]">
                        {b.resourceName} · {b.units_booked} unit(s)
                      </p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold">{b.guest_name}</p>
                      <p className="text-[10px] text-[var(--ps-text-muted)]">
                        {b.guest_phone || '—'}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-[11px]">
                      {formatIstDateTime(b.start_at)} →{' '}
                      {formatIstDateTime(b.end_at)}
                    </td>
                    <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                      {formatBookingInr(b.total_amount_inr)}{' '}
                      <span className="text-[10px] text-[var(--ps-text-muted)]">
                        (Adv {formatBookingInr(b.advance_amount_inr)})
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold uppercase">
                        {b.booking_status.replace(/_/g, ' ')}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </ResponsiveTableScroll>
      </section>
    </div>
  );
}

export default HubBookingsGovernancePanel;
