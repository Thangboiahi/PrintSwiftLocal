'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Bus,
  CalendarDays,
  Check,
  Clock,
  Copy,
  KeyRound,
  LogIn,
  MapPin,
  Printer,
  Radio,
  RefreshCw,
  Ticket,
  Trophy,
  Users,
} from 'lucide-react';
import { buildLiveTrackingUrl } from '@/lib/map/live-navigation';
import { TicketStubPrintModal, type TicketStubData } from '@/components/vehicles/TicketStubPrintModal';
import { toast } from '@/components/ui/ToastProvider';
import { InlineQrCode } from '@/components/ui/InlineQrCode';
import { BookingsGridSkeleton } from '@/components/shared/Skeletons';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { formatBookingInr, formatIstDateTime } from '@/lib/bookings/client-helpers';
import {
  BUS_VEHICLE_CATEGORY_LABELS,
  formatClockTime12h,
  type BusTicketBookingRecord,
  type BusVehicleCategory,
} from '@/lib/bookings/bus-types';
import type { ResourceBooking } from '@/lib/bookings/types';

interface HydratedTurfBooking extends ResourceBooking {
  listing_title?: string;
  listing_locality?: string;
  resource_name?: string;
  resource_vertical?: string;
}

interface EventTicketPassRow {
  id: string;
  ticket_code: string;
  event_id: string;
  qty: number;
  unit_price_inr: number;
  total_amount_inr: number;
  status: string;
  event_title?: string;
  tier_name?: string;
  host_listing_id?: string | null;
  venue_label?: string | null;
  event_starts_at?: string | null;
  otp?: string | null;
}

function getTicketBadge(status: string): { label: string; cls: string } {
  switch (status) {
    case 'confirmed':
      return {
        label: 'Confirmed',
        cls: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300',
      };
    case 'boarded':
    case 'checked_in':
      return {
        label: status === 'boarded' ? 'Boarded' : 'Checked In',
        cls: 'border-sky-500/35 bg-sky-500/12 text-sky-800 dark:text-sky-300',
      };
    case 'pending_payment':
      return {
        label: 'Pending Payment',
        cls: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
      };
    case 'completed':
      return {
        label: 'Completed',
        cls: 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]',
      };
    case 'cancelled':
    case 'no_show':
      return {
        label: status === 'no_show' ? 'No Show' : 'Cancelled',
        cls: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      };
    default:
      return {
        label: status.replace(/_/g, ' '),
        cls: 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]',
      };
  }
}

export function MyTicketsPassesTab() {
  const { user } = useAuth();
  const [busTickets, setBusTickets] = useState<BusTicketBookingRecord[]>([]);
  const [turfBookings, setTurfBookings] = useState<HydratedTurfBooking[]>([]);
  const [eventTickets, setEventTickets] = useState<EventTicketPassRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [printStub, setPrintStub] = useState<TicketStubData | null>(null);

  const loadPasses = useCallback(async () => {
    if (!user?.id || !isSupabaseConfigured) {
      setBusTickets([]);
      setTurfBookings([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const [busRes, turfRes, evtRes] = await Promise.all([
        supabase
          .from('bus_ticket_bookings')
          .select(
            `
            *,
            bus_schedules ( travel_date, departure_time, arrival_time, vehicle_reg_no ),
            bus_routes ( route_name, origin_city, destination_city, vehicle_category, reporting_time_mins ),
            listings!bus_ticket_bookings_listing_id_fkey ( title ),
            vehicle_listings ( title )
          `
          )
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(30),
        supabase
          .from('resource_bookings')
          .select(
            `
            *,
            listings ( title, locality ),
            listing_booking_resources ( name, resource_vertical )
          `
          )
          .eq('customer_id', user.id)
          .order('created_at', { ascending: false })
          .limit(30),
        supabase
          .from('event_tickets')
          .select(
            `
            id, ticket_code, event_id, qty, unit_price_inr, total_amount_inr, status,
            bulletins:event_id ( title, host_listing_id, venue_label, custom_venue_name, event_starts_at ),
            event_ticket_tiers:tier_id ( name )
          `
          )
          .eq('buyer_id', user.id)
          .order('created_at', { ascending: false })
          .limit(30),
      ]);

      if (!evtRes.error && Array.isArray(evtRes.data)) {
        const mappedEvt: EventTicketPassRow[] = (
          evtRes.data as Array<Record<string, unknown>>
        ).map((row) => {
          const b = row.bulletins as Record<string, unknown> | null;
          const t = row.event_ticket_tiers as Record<string, unknown> | null;
          return {
            id: String(row.id),
            ticket_code: String(row.ticket_code || ''),
            event_id: String(row.event_id || ''),
            qty: Number(row.qty || 1),
            unit_price_inr: Number(row.unit_price_inr || 0),
            total_amount_inr: Number(row.total_amount_inr || 0),
            status: String(row.status || 'pending_payment'),
            event_title: b?.title ? String(b.title) : 'Community Event',
            tier_name: t?.name ? String(t.name) : 'Event Pass',
            host_listing_id: b?.host_listing_id ? String(b.host_listing_id) : null,
            venue_label: (b?.custom_venue_name || b?.venue_label)
              ? String(b?.custom_venue_name || b?.venue_label)
              : null,
            event_starts_at: b?.event_starts_at ? String(b.event_starts_at) : null,
            otp: null,
          };
        });
        const evtIds = mappedEvt.map((x) => x.id);
        if (evtIds.length > 0) {
          const { data: otpRows } = await supabase
            .from('event_ticket_otps')
            .select('ticket_id, otp_display')
            .in('ticket_id', evtIds);
          const otpMap = new Map<string, string>();
          for (const r of (otpRows || []) as Array<{ ticket_id?: string; otp_display?: string }>) {
            if (r.ticket_id && r.otp_display) otpMap.set(r.ticket_id, r.otp_display);
          }
          for (const item of mappedEvt) item.otp = otpMap.get(item.id) || null;
        }
        setEventTickets(mappedEvt);
      } else {
        setEventTickets([]);
      }

      if (!busRes.error && Array.isArray(busRes.data)) {
        const mappedBus: BusTicketBookingRecord[] = (
          busRes.data as Array<Record<string, unknown>>
        ).map((row) => {
          const sched = row.bus_schedules as Record<string, unknown> | null;
          const rt = row.bus_routes as Record<string, unknown> | null;
          const lst = row.listings as Record<string, unknown> | null;
          const veh = row.vehicle_listings as Record<string, unknown> | null;
          return {
            ...(row as unknown as BusTicketBookingRecord),
            seat_numbers: Array.isArray(row.seat_numbers)
              ? (row.seat_numbers as unknown[]).map((s) => String(s))
              : [],
            travel_date: sched?.travel_date
              ? String(sched.travel_date)
              : row.travel_date_snapshot
                ? String(row.travel_date_snapshot)
                : undefined,
            departure_time: sched?.departure_time
              ? String(sched.departure_time)
              : row.departure_time_snapshot
                ? String(row.departure_time_snapshot)
                : undefined,
            arrival_time: sched?.arrival_time ? String(sched.arrival_time) : null,
            vehicle_reg_no: sched?.vehicle_reg_no
              ? String(sched.vehicle_reg_no)
              : row.vehicle_reg_no_snapshot
                ? String(row.vehicle_reg_no_snapshot)
                : null,
            route_name: rt?.route_name
              ? String(rt.route_name)
              : row.route_name_snapshot
                ? String(row.route_name_snapshot)
                : undefined,
            origin_city: rt?.origin_city ? String(rt.origin_city) : undefined,
            destination_city: rt?.destination_city
              ? String(rt.destination_city)
              : undefined,
            vehicle_category: rt?.vehicle_category
              ? (String(rt.vehicle_category) as BusVehicleCategory)
              : undefined,
            operator_name: lst?.title
              ? String(lst.title)
              : veh?.title
                ? String(veh.title)
                : undefined,
          };
        });
        // v37d-part2e: plaintext boarding OTPs live only in the customer-scoped RLS vault.
        const busIds = mappedBus.map((t) => t.id);
        if (busIds.length > 0) {
          const { data: busVaultRows } = await supabase
            .from('vertical_order_customer_otps')
            .select('order_id, otp_display')
            .eq('order_table', 'bus_ticket_bookings')
            .in('order_id', busIds);
          const busVault = new Map<string, string>();
          for (const v of (busVaultRows || []) as Array<{ order_id: string; otp_display: string }>) {
            busVault.set(v.order_id, v.otp_display);
          }
          for (const t of mappedBus) {
            t.boarding_otp = busVault.get(t.id) ?? null;
          }
        }
        setBusTickets(mappedBus);
      } else {
        setBusTickets([]);
      }

      if (!turfRes.error && Array.isArray(turfRes.data)) {
        const mappedTurf: HydratedTurfBooking[] = (
          turfRes.data as Array<Record<string, unknown>>
        ).map((row) => {
          const lst = row.listings as Record<string, unknown> | null;
          const res = row.listing_booking_resources as Record<string, unknown> | null;
          return {
            ...(row as unknown as ResourceBooking),
            listing_title: lst?.title ? String(lst.title) : 'Venue Booking',
            listing_locality: lst?.locality ? String(lst.locality) : undefined,
            resource_name: res?.name ? String(res.name) : undefined,
            resource_vertical: res?.resource_vertical
              ? String(res.resource_vertical)
              : undefined,
          };
        });
        // v37d-part2c: plaintext check-in OTPs live only in the customer-scoped RLS vault.
        const turfIds = mappedTurf.map((b) => b.id);
        if (turfIds.length > 0) {
          const { data: vaultRows } = await supabase
            .from('vertical_order_customer_otps')
            .select('order_id, otp_display')
            .eq('order_table', 'resource_bookings')
            .in('order_id', turfIds);
          const vault = new Map<string, string>();
          for (const v of (vaultRows || []) as Array<{ order_id: string; otp_display: string }>) {
            vault.set(v.order_id, v.otp_display);
          }
          for (const b of mappedTurf) {
            const vaulted = vault.get(b.id);
            if (vaulted) b.checkin_otp_display_for_customer = vaulted;
          }
        }
        setTurfBookings(mappedTurf);
      } else {
        setTurfBookings([]);
      }
    } finally {
      setIsLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    void loadPasses();
  }, [loadPasses]);

  const handleCopyOtp = async (id: string, otp: string) => {
    try {
      await navigator.clipboard.writeText(otp);
      setCopiedId(id);
      toast.success('4-digit OTP copied.');
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      toast.error('Unable to copy OTP.');
    }
  };

  if (!user) {
    return (
      <div
        data-testid="my-tickets-signin-prompt"
        className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-3"
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
          <Ticket className="h-6 w-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
            Sign in to view your Boarding Passes &amp; Turf Bookings
          </h2>
          <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
            Access your Digital Bus Tickets (DD-BUS), Sports Turf slots (DD-TRF), seat numbers, and 4-digit check-in OTPs anytime.
          </p>
        </div>
        <Link
          href="/login?next=/bookings?tab=my_tickets"
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-extrabold text-[var(--ps-accent-fg)]"
        >
          <LogIn className="h-4 w-4" />
          <span>Sign In to View Passes</span>
        </Link>
      </div>
    );
  }

  if (isLoading) {
    return <BookingsGridSkeleton count={4} />;
  }

  const totalCount = busTickets.length + turfBookings.length + eventTickets.length;

  return (
    <div data-testid="my-tickets-passes-tab" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
            My Tickets &amp; Boarding Passes ({totalCount})
          </h2>
          <p className="text-xs text-[var(--ps-text-muted)]">
            Show your 4-digit OTP at the bus counter or turf gate for instant verification.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadPasses()}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh Passes</span>
        </button>
      </div>

      {totalCount === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
          <Ticket className="mx-auto h-7 w-7 text-[var(--ps-text-muted)]" />
          <p className="text-sm font-extrabold text-[var(--ps-text)]">
            No bookings or boarding passes yet
          </p>
          <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
            Book an hourly sports turf slot or an inter-city bus seat to see your instant pass and 4-digit check-in OTP here.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* DIGITAL BUS BOARDING PASSES */}
          {busTickets.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <Bus className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Digital Bus Boarding Passes ({busTickets.length})
                </h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {busTickets.map((ticket) => {
                  const badge = getTicketBadge(ticket.status);
                  return (
                    <article
                      key={ticket.id}
                      data-testid={`my-bus-pass-${ticket.booking_code}`}
                      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-black text-[var(--ps-accent)]">
                              {ticket.booking_code}
                            </span>
                            {ticket.vehicle_category && (
                              <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                                {BUS_VEHICLE_CATEGORY_LABELS[ticket.vehicle_category]}
                              </span>
                            )}
                          </div>
                          <h4 className="mt-1 text-sm font-extrabold text-[var(--ps-text)]">
                            {ticket.origin_city || 'Lamka'} →{' '}
                            {ticket.destination_city || ticket.route_name || 'Inter-City'}
                          </h4>
                          {ticket.operator_name && (
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              {ticket.operator_name}
                            </p>
                          )}
                        </div>
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase shrink-0 ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 text-xs">
                        <div>
                          <p className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                            Departure
                          </p>
                          <p className="font-bold text-[var(--ps-text)] flex items-center gap-1">
                            <Clock className="h-3 w-3 text-[var(--ps-accent)]" />
                            {ticket.travel_date || '—'} ·{' '}
                            {formatClockTime12h(ticket.departure_time)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                            Seats ({ticket.seat_count})
                          </p>
                          <p className="font-mono font-extrabold text-[var(--ps-text)]">
                            {ticket.seat_numbers.join(', ')}
                          </p>
                        </div>
                        <div className="col-span-2 space-y-1">
                          <p className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                            {ticket.pickup_mode === 'custom_home' ? 'Home Pickup' : 'Boarding Point'}
                            {ticket.pickup_mode === 'custom_home' && (
                              <span className="ml-1.5 rounded bg-[var(--ps-accent-soft)] px-1.5 py-0.5 text-[9px] text-[var(--ps-accent)]">
                                {Number(ticket.custom_pickup_fee_inr || 0) > 0
                                  ? `+₹${Number(ticket.custom_pickup_fee_inr)}`
                                  : 'Free'}
                              </span>
                            )}
                          </p>
                          <p className="font-semibold text-[var(--ps-text)] flex items-center gap-1">
                            <MapPin className="h-3 w-3 shrink-0 text-[var(--ps-accent)]" />
                            <span>
                              {ticket.custom_pickup_address || ticket.boarding_point}
                              {ticket.custom_pickup_landmark ? ` · ${ticket.custom_pickup_landmark}` : ''}
                            </span>
                          </p>
                          {ticket.dropoff_mode === 'custom_home' && (
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              <strong className="text-[var(--ps-text)]">Home Drop:</strong>{' '}
                              {ticket.custom_dropoff_address || ticket.dropping_point}
                              {ticket.custom_dropoff_landmark ? ` · ${ticket.custom_dropoff_landmark}` : ''}{' '}
                              ({Number(ticket.custom_dropoff_fee_inr || 0) > 0
                                ? `+₹${Number(ticket.custom_dropoff_fee_inr)}`
                                : 'Free'})
                            </p>
                          )}
                        </div>
                      </div>

                      {ticket.boarding_otp && ticket.status !== 'cancelled' && (
                        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-3 py-2.5">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="shrink-0 rounded-lg border border-emerald-500/20 bg-white p-1">
                              <InlineQrCode
                                value={`DD-BUS:${ticket.booking_code}`}
                                size={68}
                                margin={1}
                                label={`Boarding pass QR for ${ticket.booking_code}`}
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="flex items-center gap-1 text-[10px] font-bold uppercase text-emerald-800 dark:text-emerald-300">
                                <KeyRound className="h-3.5 w-3.5 shrink-0" />
                                <span>Boarding OTP</span>
                              </p>
                              <p className="font-mono text-lg font-black tracking-[0.2em] text-[var(--ps-text)]">
                                {ticket.boarding_otp}
                              </p>
                              <p className="text-[10px] text-[var(--ps-text-muted)]">
                                Show QR or 4-digit OTP at boarding
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCopyOtp(ticket.id, ticket.boarding_otp!)}
                            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-emerald-500/35 bg-[var(--ps-surface)] px-3 text-[11px] font-bold text-emerald-800 dark:text-emerald-200 cursor-pointer"
                          >
                            {copiedId === ticket.id ? (
                              <>
                                <Check className="h-3.5 w-3.5" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                      {ticket.status !== 'cancelled' && (
                        <div className="flex flex-wrap items-center gap-2">
                          {ticket.schedule_id && ['confirmed', 'boarded'].includes(ticket.status) && (
                            <Link
                              href={buildLiveTrackingUrl('bus', ticket.schedule_id)}
                              data-testid={`bus-ticket-track-live-${ticket.booking_code}`}
                              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 px-3 text-xs font-extrabold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/20 transition-colors"
                            >
                              <Radio className="h-3.5 w-3.5 animate-pulse shrink-0" />
                              <span>Track Live →</span>
                            </Link>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setPrintStub({
                                ticketCode: ticket.booking_code,
                                boardingOtp: ticket.boarding_otp ?? null,
                                routeName: ticket.route_name || ticket.route_name_snapshot || 'Scheduled Departure',
                                originDest:
                                  ticket.origin_city && ticket.destination_city
                                    ? `${ticket.origin_city} → ${ticket.destination_city}`
                                    : ticket.route_name_snapshot || null,
                                vehicleTitle: ticket.operator_name || null,
                                vehicleRegNo: ticket.vehicle_reg_no || ticket.vehicle_reg_no_snapshot || null,
                                vehicleId: ticket.vehicle_listing_id || null,
                                travelDate: ticket.travel_date || ticket.travel_date_snapshot || '',
                                departureTime:
                                  ticket.departure_time || ticket.departure_time_snapshot
                                    ? formatClockTime12h(
                                        String(ticket.departure_time || ticket.departure_time_snapshot)
                                      )
                                    : '',
                                passengerName: ticket.passenger_name || null,
                                seats: Array.isArray(ticket.seat_numbers)
                                  ? ticket.seat_numbers
                                  : [],
                                boardingPoint: ticket.custom_pickup_address || ticket.boarding_point || null,
                                droppingPoint: ticket.custom_dropoff_address || ticket.dropping_point || null,
                                pickupMode: ticket.pickup_mode,
                                pickupLandmark: ticket.custom_pickup_landmark || null,
                                pickupFeeInr: Number(ticket.custom_pickup_fee_inr || 0),
                                dropoffMode: ticket.dropoff_mode,
                                dropoffLandmark: ticket.custom_dropoff_landmark || null,
                                dropoffFeeInr: Number(ticket.custom_dropoff_fee_inr || 0),
                                totalFareInr: Number(ticket.total_fare_inr || 0),
                                paidInr:
                                  ticket.status === 'confirmed' ||
                                  ticket.status === 'boarded'
                                    ? Number(ticket.total_fare_inr || 0)
                                    : 0,
                              })
                            }
                            data-testid={`print-bus-stub-${ticket.booking_code}`}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                          >
                            <Printer className="h-3.5 w-3.5 shrink-0" />
                            <span>Print Stub</span>
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* v41d: DECOUPLED FLEXIBLE EVENT TICKETS & PASSES */}
          {eventTickets.length > 0 && (
            <section className="space-y-3" data-testid="my-flexible-event-tickets">
              <div className="flex items-center gap-2">
                <Ticket className="h-4 w-4 text-violet-600 dark:text-violet-400" />
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Community Event Passes ({eventTickets.length})
                </h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {eventTickets.map((tk) => {
                  const badge = getTicketBadge(tk.status);
                  const qrValue = `/q/e/${encodeURIComponent(tk.ticket_code)}${tk.otp ? `?o=${encodeURIComponent(tk.otp)}` : ''}`;
                  return (
                    <article
                      key={tk.id}
                      data-testid={`my-event-ticket-${tk.ticket_code}`}
                      className="rounded-2xl border border-violet-500/25 bg-[var(--ps-surface)] p-4 space-y-3 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono text-xs font-black text-violet-700 dark:text-violet-300">
                            {tk.ticket_code}
                          </span>
                          <span className="ml-1.5 rounded bg-violet-500/12 px-1.5 py-0.5 text-[10px] font-bold uppercase text-violet-700 dark:text-violet-300">
                            {tk.tier_name} · ×{tk.qty}
                          </span>
                          <h4 className="mt-0.5 text-sm font-extrabold text-[var(--ps-text)] truncate">
                            {tk.event_title}
                          </h4>
                          {tk.venue_label && (
                            <p className="text-[11px] text-[var(--ps-text-muted)] truncate flex items-center gap-1">
                              <MapPin className="h-3 w-3 shrink-0" />
                              {tk.venue_label}
                            </p>
                          )}
                        </div>
                        <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase shrink-0 ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>

                      {tk.otp && tk.status !== 'cancelled' && (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-500/30 bg-violet-500/8 px-3 py-2.5">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="rounded-lg bg-white p-1 border border-violet-500/20 shrink-0">
                              <InlineQrCode
                                value={qrValue}
                                size={64}
                                margin={1}
                                label={`Event pass QR for ${tk.ticket_code}`}
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="flex items-center gap-1 text-[10px] font-bold uppercase text-violet-800 dark:text-violet-300">
                                <KeyRound className="h-3.5 w-3.5 shrink-0" />
                                <span>Gate Entry OTP</span>
                              </p>
                              <p className="font-mono text-lg font-black tracking-[0.2em] text-[var(--ps-text)]">
                                {tk.otp}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCopyOtp(tk.id, tk.otp!)}
                            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-violet-500/35 bg-[var(--ps-surface)] px-3 text-[11px] font-bold text-violet-800 dark:text-violet-200 cursor-pointer"
                          >
                            {copiedId === tk.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                            <span>{copiedId === tk.id ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <Link
                          href={`/bulletin?post=${encodeURIComponent(tk.event_id)}`}
                          className="inline-flex min-h-[40px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-bold text-[var(--ps-text)] hover:border-violet-500"
                        >
                          Event Details
                        </Link>
                        {tk.host_listing_id && (
                          <Link
                            href={`/listing/${encodeURIComponent(tk.host_listing_id)}`}
                            className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-bold text-[var(--ps-text)] hover:border-emerald-500"
                          >
                            <MapPin className="h-3 w-3 text-emerald-600" />
                            Venue &amp; Directions
                          </Link>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* TURF & VENUE BOOKINGS */}
          {turfBookings.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <Trophy className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Event Passes, Turf &amp; Venue Bookings ({turfBookings.length})
                </h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {turfBookings.map((bk) => {
                  const badge = getTicketBadge(bk.booking_status);
                  const otp = bk.checkin_otp_display_for_customer;
                  const isEventTicket = bk.resource_vertical === 'event_ticket';
                  const qrValue = isEventTicket
                    ? `/q/e/${encodeURIComponent(bk.booking_code)}${otp ? `?o=${encodeURIComponent(otp)}` : ''}`
                    : `/q/b/${encodeURIComponent(bk.booking_code)}${otp ? `?o=${encodeURIComponent(otp)}` : ''}`;
                  const balanceDue = Number(
                    bk.balance_due_inr ?? bk.balance_at_venue_inr ?? 0
                  );
                  return (
                    <article
                      key={bk.id}
                      data-testid={`my-turf-booking-${bk.booking_code}`}
                      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono text-xs font-black text-emerald-700 dark:text-emerald-300">
                            {bk.booking_code}
                          </span>
                          {isEventTicket && (
                            <span className="ml-1.5 rounded bg-violet-500/12 px-1.5 py-0.5 text-[10px] font-bold uppercase text-violet-700 dark:text-violet-300">
                              Event Pass
                            </span>
                          )}
                          <h4 className="mt-0.5 text-sm font-extrabold text-[var(--ps-text)] truncate">
                            {bk.listing_title}
                          </h4>
                          <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                            {bk.resource_name || 'Booked Space'}
                            {bk.team_name ? ` · Team ${bk.team_name}` : ''}
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase shrink-0 ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 text-xs">
                        <div className="col-span-2">
                          <p className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                            Date &amp; Slot
                          </p>
                          <p className="font-bold text-[var(--ps-text)] flex flex-wrap items-center gap-1">
                            <CalendarDays className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                            {bk.booking_date && bk.slot_label
                              ? bk.slot_label.includes(bk.booking_date)
                                ? bk.slot_label
                                : `${bk.booking_date} · ${bk.slot_label}`
                              : `${formatIstDateTime(bk.start_at)} → ${formatIstDateTime(bk.end_at)}`}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                            Paid Advance
                          </p>
                          <p className="font-mono font-extrabold text-emerald-700 dark:text-emerald-300">
                            {formatBookingInr(Number(bk.deposit_paid_inr ?? bk.advance_amount_inr ?? 0))}
                          </p>
                          <p className="text-[10px] text-[var(--ps-text-muted)] font-mono">
                            of {formatBookingInr(Number(bk.total_amount_inr || 0))}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                            {balanceDue > 0 ? 'Balance Due at Venue' : 'Players'}
                          </p>
                          <p className={`font-mono font-extrabold flex items-center gap-1 ${balanceDue > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--ps-text)]'}`}>
                            {balanceDue > 0 ? (
                              formatBookingInr(balanceDue)
                            ) : (
                              <>
                                <Users className="h-3 w-3" />
                                {bk.player_count || bk.guests_count}
                              </>
                            )}
                          </p>
                        </div>
                      </div>

                      {otp && bk.booking_status !== 'cancelled' && (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-3 py-2.5">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="rounded-lg bg-white p-1 border border-emerald-500/20 shrink-0">
                              <InlineQrCode
                                value={qrValue}
                                size={64}
                                margin={1}
                                label={`${isEventTicket ? 'Event ticket' : 'Venue booking'} QR for ${bk.booking_code}`}
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="flex items-center gap-1 text-[10px] font-bold uppercase text-emerald-800 dark:text-emerald-300">
                                <KeyRound className="h-3.5 w-3.5 shrink-0" />
                                <span>{isEventTicket ? 'Gate Entry OTP' : 'Check-In OTP'}</span>
                              </p>
                              <p className="font-mono text-lg font-black tracking-[0.2em] text-[var(--ps-text)]">
                                {otp}
                              </p>
                              <p className="text-[10px] text-[var(--ps-text-muted)]">
                                {isEventTicket ? 'Show QR or OTP at event gate' : 'Show QR or OTP at turf gate'}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCopyOtp(bk.id, otp)}
                            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-emerald-500/35 bg-[var(--ps-surface)] px-3 text-[11px] font-bold text-emerald-800 dark:text-emerald-200 cursor-pointer"
                          >
                            {copiedId === bk.id ? (
                              <>
                                <Check className="h-3.5 w-3.5" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}

                      {/* v41d: 1-tap Host Public Event Here for confirmed venue/hall bookings */}
                      {!isEventTicket &&
                        bk.booking_status === 'confirmed' &&
                        bk.listing_id && (
                          <div className="pt-1">
                            <Link
                              href={`/workspace/advertiser?hostBookingId=${encodeURIComponent(bk.id)}&listingId=${encodeURIComponent(bk.listing_id)}`}
                              data-testid={`host-public-event-btn-${bk.booking_code}`}
                              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-violet-500/35 bg-violet-500/10 px-3 text-xs font-extrabold text-violet-800 dark:text-violet-300 hover:bg-violet-500/15"
                            >
                              <Ticket className="h-3.5 w-3.5" />
                              <span>Host Public Event Here →</span>
                            </Link>
                          </div>
                        )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
      <TicketStubPrintModal
        open={Boolean(printStub)}
        ticket={printStub}
        onClose={() => setPrintStub(null)}
      />
    </div>
  );
}
