'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Bus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  KeyRound,
  MapPin,
  Navigation,
  RefreshCw,
  Users,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { formatClockTime12h } from '@/lib/bookings/bus-types';
import { LiveTripBroadcastButton } from '@/components/workspaces/shared/LiveTripBroadcastButton';
import { DeparturePickupDropMapModal } from '@/components/vehicles/DeparturePickupDropMapModal';
import { FormModal } from '@/components/ui/FormModal';
import { toast } from '@/components/ui/ToastProvider';

interface AssignedTripRow {
  id: string;
  route_id: string;
  vehicle_listing_id: string | null;
  travel_date: string;
  departure_time: string;
  arrival_time: string | null;
  vehicle_reg_no: string | null;
  status: string;
  total_seats: number;
  route_name: string;
  origin_city: string;
  destination_city: string;
  vehicle_title: string;
  is_return: boolean;
}

interface ManifestPassengerRow {
  id: string;
  booking_code: string;
  passenger_name: string;
  seat_numbers: string[];
  seat_count: number;
  boarding_point: string | null;
  dropping_point: string | null;
  status: string;
}

function getTodayIstYmd(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function formatHumanDate(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  const dt = new Date(`${ymd}T00:00:00+05:30`);
  if (Number.isNaN(dt.getTime())) return ymd;
  return dt.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

export interface MyAssignedTripsDeskProps {
  userId: string;
  delegatedVehicleIds?: string[];
}

export function MyAssignedTripsDesk({
  userId,
  delegatedVehicleIds = [],
}: MyAssignedTripsDeskProps) {
  const [trips, setTrips] = useState<AssignedTripRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [expandedManifestId, setExpandedManifestId] = useState<string | null>(null);
  const [manifestBySched, setManifestBySched] = useState<Record<string, ManifestPassengerRow[]>>({});
  const [mapTrip, setMapTrip] = useState<AssignedTripRow | null>(null);
  const [otpTrip, setOtpTrip] = useState<AssignedTripRow | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpBookingCode, setOtpBookingCode] = useState('');
  const [verifyingOtp, setVerifyingOtp] = useState(false);

  const delegatedKey = delegatedVehicleIds.join(',');

  const loadAssignedTrips = useCallback(async () => {
    if (!userId || !isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    const vehFilterIds = delegatedKey ? delegatedKey.split(',').filter(Boolean) : [];
    setLoading(true);
    try {
      const todayYmd = getTodayIstYmd();
      const queries = [
        supabase
          .from('bus_schedules')
          .select('id, route_id, vehicle_listing_id, travel_date, departure_time, arrival_time, vehicle_reg_no, status, total_seats')
          .eq('driver_user_id', userId)
          .is('archived_at', null)
          .gte('travel_date', todayYmd)
          .in('status', ['scheduled', 'boarding', 'departed'])
          .order('travel_date', { ascending: true })
          .order('departure_time', { ascending: true })
          .limit(20),
      ];
      if (vehFilterIds.length > 0) {
        queries.push(
          supabase
            .from('bus_schedules')
            .select('id, route_id, vehicle_listing_id, travel_date, departure_time, arrival_time, vehicle_reg_no, status, total_seats')
            .in('vehicle_listing_id', vehFilterIds)
            .is('archived_at', null)
            .gte('travel_date', todayYmd)
            .in('status', ['scheduled', 'boarding', 'departed'])
            .order('travel_date', { ascending: true })
            .order('departure_time', { ascending: true })
            .limit(20)
        );
      }

      const results = await Promise.all(queries);
      const mergedMap = new Map<string, Record<string, unknown>>();
      for (const res of results) {
        if (Array.isArray(res.data)) {
          for (const row of res.data as Array<Record<string, unknown>>) {
            mergedMap.set(String(row.id), row);
          }
        }
      }
      const rows = Array.from(mergedMap.values()).sort((a, b) =>
        `${a.travel_date} ${a.departure_time}`.localeCompare(`${b.travel_date} ${b.departure_time}`)
      );

      if (rows.length === 0) {
        setTrips([]);
        return;
      }

      const routeIds = Array.from(new Set(rows.map((r) => String(r.route_id)).filter(Boolean)));
      const vehIds = Array.from(
        new Set(rows.map((r) => (r.vehicle_listing_id ? String(r.vehicle_listing_id) : '')).filter(Boolean))
      );

      const [rtRes, vehRes] = await Promise.all([
        routeIds.length
          ? supabase
              .from('bus_routes')
              .select('id, route_name, origin_city, destination_city')
              .in('id', routeIds)
          : Promise.resolve({ data: [] }),
        vehIds.length
          ? supabase.from('vehicle_listings').select('id, title').in('id', vehIds)
          : Promise.resolve({ data: [] }),
      ]);

      const rtMap = new Map(
        ((rtRes.data || []) as Array<Record<string, unknown>>).map((r) => [String(r.id), r])
      );
      const vehMap = new Map(
        ((vehRes.data || []) as Array<Record<string, unknown>>).map((v) => [String(v.id), String(v.title || 'Vehicle')])
      );

      setTrips(
        rows.map((r) => {
          const rt = rtMap.get(String(r.route_id));
          const rName = rt?.route_name ? String(rt.route_name) : 'Assigned Route';
          return {
            id: String(r.id),
            route_id: String(r.route_id),
            vehicle_listing_id: r.vehicle_listing_id ? String(r.vehicle_listing_id) : null,
            travel_date: String(r.travel_date || ''),
            departure_time: String(r.departure_time || ''),
            arrival_time: r.arrival_time ? String(r.arrival_time) : null,
            vehicle_reg_no: r.vehicle_reg_no ? String(r.vehicle_reg_no) : null,
            status: String(r.status || 'scheduled'),
            total_seats: Number(r.total_seats || 0),
            route_name: rName,
            origin_city: rt?.origin_city ? String(rt.origin_city) : '',
            destination_city: rt?.destination_city ? String(rt.destination_city) : '',
            vehicle_title: r.vehicle_listing_id
              ? vehMap.get(String(r.vehicle_listing_id)) || 'Assigned Vehicle'
              : 'Assigned Vehicle',
            is_return: /\(return\)/i.test(rName),
          };
        })
      );
    } finally {
      setLoading(false);
    }
  }, [userId, delegatedKey]);

  useEffect(() => {
    void loadAssignedTrips();
  }, [loadAssignedTrips]);

  const handleToggleManifest = async (tripId: string) => {
    if (expandedManifestId === tripId) {
      setExpandedManifestId(null);
      return;
    }
    setExpandedManifestId(tripId);
    if (manifestBySched[tripId]) return;
    const { data } = await supabase
      .from('bus_ticket_bookings')
      .select('id, booking_code, passenger_name, seat_numbers, seat_count, boarding_point, dropping_point, status')
      .eq('schedule_id', tripId)
      .order('created_at', { ascending: true });
    setManifestBySched((prev) => ({
      ...prev,
      [tripId]: ((data || []) as Array<Record<string, unknown>>).map((t) => ({
        id: String(t.id),
        booking_code: String(t.booking_code || ''),
        passenger_name: String(t.passenger_name || 'Passenger'),
        seat_numbers: Array.isArray(t.seat_numbers) ? t.seat_numbers.map(String) : [],
        seat_count: Number(t.seat_count || 1),
        boarding_point: t.boarding_point ? String(t.boarding_point) : null,
        dropping_point: t.dropping_point ? String(t.dropping_point) : null,
        status: String(t.status || 'confirmed'),
      })),
    }));
  };

  const handleUpdateStatus = async (
    tripId: string,
    nextStatus: 'boarding' | 'departed' | 'completed'
  ) => {
    setUpdatingId(tripId);
    try {
      const { error } = await supabase.rpc('update_bus_schedule_driver_status', {
        p_schedule_id: tripId,
        p_status: nextStatus,
      });
      if (error) throw error;
      toast.success(
        nextStatus === 'completed'
          ? 'Trip marked completed & live broadcast stopped.'
          : `Trip status updated to ${nextStatus}.`
      );
      await loadAssignedTrips();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update trip status.');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otpTrip || !otpBookingCode.trim() || otpCode.trim().length < 4) {
      toast.error('Enter booking code and 4-digit boarding OTP.');
      return;
    }
    setVerifyingOtp(true);
    try {
      const { data: bk, error: bkErr } = await supabase
        .from('bus_ticket_bookings')
        .select('id')
        .eq('schedule_id', otpTrip.id)
        .ilike('booking_code', otpBookingCode.trim())
        .maybeSingle();
      if (bkErr || !bk?.id) {
        toast.error('Booking code not found on this trip.');
        return;
      }
      const { error } = await supabase.rpc('verify_bus_boarding_otp', {
        p_booking_id: bk.id,
        p_otp: otpCode.trim(),
      });
      if (error) throw error;
      toast.success(`Passenger ${otpBookingCode.trim().toUpperCase()} verified & boarded.`);
      setOtpTrip(null);
      setOtpCode('');
      setOtpBookingCode('');
      setManifestBySched((prev) => {
        const next = { ...prev };
        delete next[otpTrip.id];
        return next;
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid boarding OTP.');
    } finally {
      setVerifyingOtp(false);
    }
  };

  if (!loading && trips.length === 0) return null;

  return (
    <section
      data-testid="staff-my-assigned-trips"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
            <Bus className="h-4 w-4 text-[var(--ps-accent)]" />
            <span>My Assigned Trips</span>
            {trips.length > 0 && (
              <span className="rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent)] tabular-nums">
                {trips.length}
              </span>
            )}
          </h2>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Broadcast live GPS, update trip status, scan boarding OTPs, and view pickup pins.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAssignedTrips()}
          aria-label="Refresh assigned trips"
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {loading ? (
        <div className="dd-shimmer h-28 w-full rounded-xl border border-[var(--ps-border)]" />
      ) : (
        <div className="space-y-3">
          {trips.slice(0, 8).map((trip) => {
            const manifest = manifestBySched[trip.id];
            const isExpanded = expandedManifestId === trip.id;
            const nextAction =
              trip.status === 'scheduled'
                ? ({ status: 'boarding', label: 'Start Boarding' } as const)
                : trip.status === 'boarding'
                  ? ({ status: 'departed', label: 'Mark Departed' } as const)
                  : ({ status: 'completed', label: 'Complete Trip' } as const);

            return (
              <div
                key={trip.id}
                data-testid={`assigned-trip-card-${trip.id}`}
                className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/12 px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent)]">
                        {trip.is_return ? 'RET' : 'OUT'}
                      </span>
                      <p className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                        {trip.route_name}
                      </p>
                      <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold capitalize text-[var(--ps-text)]">
                        {trip.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                      {formatHumanDate(trip.travel_date)} · {formatClockTime12h(trip.departure_time)} ·{' '}
                      {trip.vehicle_title}
                      {trip.vehicle_reg_no ? ` (${trip.vehicle_reg_no})` : ''}
                    </p>
                  </div>
                </div>

                {/* Driver Action Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="min-w-0 [&>*]:w-full [&>*]:justify-center">
                    <LiveTripBroadcastButton
                      entityType="bus_schedule"
                      entityId={trip.id}
                      activeStage={trip.status === 'boarding' ? 'at_stop' : 'en_route'}
                      labelStart="Broadcast GPS"
                      labelLive="Live · Stop"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={updatingId === trip.id}
                    data-testid={`driver-status-btn-${trip.id}`}
                    onClick={() => void handleUpdateStatus(trip.id, nextAction.status)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-2.5 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer disabled:opacity-55 whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>{nextAction.label}</span>
                  </button>
                  <button
                    type="button"
                    data-testid={`driver-otp-btn-${trip.id}`}
                    onClick={() => {
                      setOtpTrip(trip);
                      setOtpBookingCode('');
                      setOtpCode('');
                    }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer whitespace-nowrap"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                    <span>Verify OTP</span>
                  </button>
                  <button
                    type="button"
                    data-testid={`driver-map-btn-${trip.id}`}
                    onClick={() => setMapTrip(trip)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer whitespace-nowrap"
                  >
                    <Navigation className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                    <span>Pickup Map</span>
                  </button>
                </div>

                {/* Read-Only Passenger Manifest Toggle */}
                <button
                  type="button"
                  onClick={() => void handleToggleManifest(trip.id)}
                  className="flex min-h-[40px] w-full items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    Passenger Manifest (Read-Only)
                  </span>
                  {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>

                {isExpanded && (
                  <div className="space-y-1.5 pt-1">
                    {!manifest ? (
                      <div className="dd-shimmer h-12 rounded-xl" />
                    ) : manifest.length === 0 ? (
                      <p className="text-[11px] text-[var(--ps-text-muted)] text-center py-3">
                        No passengers booked on this departure yet.
                      </p>
                    ) : (
                      manifest.map((p) => (
                        <div
                          key={p.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-[var(--ps-text)]">
                              {p.passenger_name}{' '}
                              <span className="font-mono text-[10px] text-[var(--ps-text-muted)]">
                                {p.booking_code}
                              </span>
                            </p>
                            <p className="text-[10.5px] text-[var(--ps-text-muted)] flex items-center gap-1">
                              <MapPin className="h-3 w-3 shrink-0" />
                              Seats {p.seat_numbers.join(', ') || p.seat_count}
                              {p.boarding_point ? ` · Board: ${p.boarding_point}` : ''}
                            </p>
                          </div>
                          <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold capitalize text-[var(--ps-text-muted)]">
                            {p.status}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Verify 4-Digit Boarding OTP Modal */}
      <FormModal
        isOpen={Boolean(otpTrip)}
        onClose={() => setOtpTrip(null)}
        title="Verify Boarding OTP"
        subtitle={otpTrip ? `${otpTrip.route_name} · ${formatClockTime12h(otpTrip.departure_time)}` : ''}
        submitLabel={verifyingOtp ? 'Verifying…' : 'Verify & Board'}
        isSubmitting={verifyingOtp}
        isDirty={Boolean(otpBookingCode || otpCode)}
        isValid={Boolean(otpBookingCode.trim() && otpCode.trim().length >= 4)}
        maxWidthClassName="max-w-sm"
        onSubmit={() => void handleVerifyOtp()}
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
              Booking Code (PNR) *
            </label>
            <input
              type="text"
              value={otpBookingCode}
              onChange={(e) => setOtpBookingCode(e.target.value.toUpperCase())}
              placeholder="DD-BUS-XXXXXX"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs font-bold uppercase text-[var(--ps-text)]"
            />
          </div>
          <div>
            <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
              4-Digit Boarding OTP *
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
              placeholder="Enter passenger OTP"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-sm font-black tracking-widest text-[var(--ps-text)]"
            />
          </div>
        </div>
      </FormModal>

      {/* Custom Pickup / Drop-Off Stops Map Modal */}
      <DeparturePickupDropMapModal
        isOpen={Boolean(mapTrip)}
        onClose={() => setMapTrip(null)}
        scheduleId={mapTrip?.id || null}
      />
    </section>
  );
}
