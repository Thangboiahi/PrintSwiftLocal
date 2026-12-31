'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Activity,
  Armchair,
  ArrowRight,
  Bus,
  Calendar,
  ExternalLink,
  IndianRupee,
  LifeBuoy,
  MapPin,
  Plus,
  QrCode,
  Route,
  Share2,
  Ticket,
  Users,
  Wallet,
} from 'lucide-react';
import type { OwnedVehicleSummary } from '@/lib/auth/owner-entity-guard';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  formatClockTime12h,
  normalizeSeatMatrix,
  type SeatMatrixCell,
} from '@/lib/bookings/bus-types';
import {
  getActiveTiersFromCells,
  normalizeSeatTier,
  SEAT_TIER_META,
} from '@/lib/vehicles/seat-pricing';
import { EntityMiniWorkspaceShell } from '@/components/workspaces/owner/EntityMiniWorkspaceShell';
import { OwnerBusRoutesManager } from '@/components/workspaces/bookings/OwnerBusRoutesManager';
import { VehicleFleetCalendarManager } from '@/components/workspaces/VehicleFleetCalendarManager';
import { LiveTripBroadcastButton } from '@/components/workspaces/shared/LiveTripBroadcastButton';
import { ShareSheetModal } from '@/components/ui/ShareSheetModal';
import type { ScrollableTabItem } from '@/components/ui/ScrollableTabRail';

type VehicleMiniTab = 'today' | 'routes' | 'seatmap' | 'charters' | 'ledger';

interface TodayScheduleRow {
  id: string;
  route_id: string;
  travel_date: string;
  departure_time: string;
  arrival_time: string | null;
  status: string;
  total_seats: number;
  fare_inr: number;
  route_name?: string;
  booked_count?: number;
}

interface VehicleTicketRow {
  id: string;
  booking_code: string;
  passenger_name: string;
  seat_numbers: string[];
  seat_count: number;
  total_fare_inr: number;
  status: string;
  booking_source: string;
  offline_payment_method: string | null;
  counter_commission_inr: number;
  counter_settlement_status: string;
  travel_date_snapshot: string | null;
  departure_time_snapshot: string | null;
  route_name_snapshot: string | null;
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

export interface VehicleMiniWorkspaceClientProps {
  vehicle: OwnedVehicleSummary;
  siblingVehicles: Array<{
    id: string;
    title: string;
    vehicle_reg_no: string | null;
    booking_mode: string | null;
    stand_locality: string | null;
  }>;
}

export function VehicleMiniWorkspaceClient({
  vehicle,
  siblingVehicles,
}: VehicleMiniWorkspaceClientProps) {
  const searchParams = useSearchParams();
  const mode = String(vehicle.booking_mode || 'full_vehicle').toLowerCase();
  const supportsCharter = mode === 'full_vehicle' || mode === 'both';

  const tabs = useMemo<ReadonlyArray<ScrollableTabItem<VehicleMiniTab>>>(() => {
    const list: ScrollableTabItem<VehicleMiniTab>[] = [
      { id: 'today', label: 'Today & Live', icon: Activity, testId: 'veh-tab-today' },
      { id: 'routes', label: 'Routes & Departures', icon: Route, testId: 'veh-tab-routes' },
      { id: 'seatmap', label: 'Seat Map & Profile', icon: Armchair, testId: 'veh-tab-seatmap' },
    ];
    if (supportsCharter) {
      list.push({
        id: 'charters',
        label: 'Charters & Blocks',
        icon: Calendar,
        testId: 'veh-tab-charters',
      });
    }
    list.push({
      id: 'ledger',
      label: 'Tickets, Staff & Money',
      icon: Wallet,
      testId: 'veh-tab-ledger',
    });
    return list;
  }, [supportsCharter]);

  const initialTabParam = searchParams.get('tab') as VehicleMiniTab | null;
  const resolvedInitialTab: VehicleMiniTab =
    initialTabParam && tabs.some((t) => t.id === initialTabParam)
      ? initialTabParam
      : 'today';

  const [activeTab, setActiveTab] = useState<VehicleMiniTab>(resolvedInitialTab);
  const [shareOpen, setShareOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [todaySchedules, setTodaySchedules] = useState<TodayScheduleRow[]>([]);
  const [upcomingBookedSeats, setUpcomingBookedSeats] = useState(0);
  const [pendingStopsCount, setPendingStopsCount] = useState(0);
  const [activeChartersCount, setActiveChartersCount] = useState(0);
  const [tickets, setTickets] = useState<VehicleTicketRow[]>([]);

  const todayYmd = useMemo(() => getTodayIstYmd(), []);

  const loadSnapshot = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [schedRes, ticketsRes, chartersRes] = await Promise.all([
        supabase
          .from('bus_schedules')
          .select('id, route_id, travel_date, departure_time, arrival_time, status, total_seats, fare_inr')
          .eq('vehicle_listing_id', vehicle.id)
          .is('archived_at', null)
          .gte('travel_date', todayYmd)
          .order('travel_date', { ascending: true })
          .order('departure_time', { ascending: true })
          .limit(30),
        supabase
          .from('bus_ticket_bookings')
          .select(
            'id, booking_code, passenger_name, seat_numbers, seat_count, total_fare_inr, status, booking_source, offline_payment_method, counter_commission_inr, counter_settlement_status, travel_date_snapshot, departure_time_snapshot, route_name_snapshot'
          )
          .eq('vehicle_listing_id', vehicle.id)
          .order('created_at', { ascending: false })
          .limit(80),
        supportsCharter
          ? supabase
              .from('vehicle_bookings')
              .select('id, status')
              .eq('vehicle_listing_id', vehicle.id)
              .in('status', ['pending', 'confirmed', 'active'])
          : Promise.resolve({ data: [] }),
      ]);

      const rawScheds = (schedRes.data || []) as TodayScheduleRow[];
      const todayRows = rawScheds.filter((s) => s.travel_date === todayYmd);

      if (todayRows.length > 0) {
        const routeIds = Array.from(new Set(todayRows.map((s) => s.route_id)));
        const { data: rtRows } = await supabase
          .from('bus_routes')
          .select('id, route_name')
          .in('id', routeIds);
        const rtMap = new Map(
          ((rtRows || []) as Array<{ id: string; route_name: string }>).map((r) => [
            r.id,
            r.route_name,
          ])
        );
        setTodaySchedules(
          todayRows.map((s) => ({
            ...s,
            route_name: rtMap.get(s.route_id) || 'Scheduled Route',
          }))
        );
      } else {
        setTodaySchedules([]);
      }

      const ticketRows = ((ticketsRes.data || []) as Array<Record<string, unknown>>).map((t) => ({
        id: String(t.id),
        booking_code: String(t.booking_code || ''),
        passenger_name: String(t.passenger_name || 'Passenger'),
        seat_numbers: Array.isArray(t.seat_numbers) ? t.seat_numbers.map(String) : [],
        seat_count: Number(t.seat_count || 1),
        total_fare_inr: Number(t.total_fare_inr || 0),
        status: String(t.status || 'confirmed'),
        booking_source: String(t.booking_source || 'online'),
        offline_payment_method: t.offline_payment_method ? String(t.offline_payment_method) : null,
        counter_commission_inr: Number(t.counter_commission_inr || 0),
        counter_settlement_status: String(t.counter_settlement_status || 'not_applicable'),
        travel_date_snapshot: t.travel_date_snapshot ? String(t.travel_date_snapshot) : null,
        departure_time_snapshot: t.departure_time_snapshot ? String(t.departure_time_snapshot) : null,
        route_name_snapshot: t.route_name_snapshot ? String(t.route_name_snapshot) : null,
      }));
      setTickets(ticketRows);

      const activeUpcomingSeats = ticketRows
        .filter(
          (t) =>
            ['confirmed', 'boarded'].includes(t.status) &&
            (!t.travel_date_snapshot || t.travel_date_snapshot >= todayYmd)
        )
        .reduce((acc, t) => acc + t.seat_count, 0);
      setUpcomingBookedSeats(activeUpcomingSeats);

      if (rawScheds.length > 0) {
        try {
          const { data: stopsData } = await supabase.rpc('get_schedules_custom_stop_counts', {
            p_schedule_ids: rawScheds.slice(0, 20).map((s) => s.id),
          });
          if (Array.isArray(stopsData)) {
            const totalPending = (stopsData as Array<{ pending_pickups?: number; pending_dropoffs?: number }>).reduce(
              (acc, r) => acc + Number(r.pending_pickups || 0) + Number(r.pending_dropoffs || 0),
              0
            );
            setPendingStopsCount(totalPending);
          }
        } catch {
          setPendingStopsCount(0);
        }
      }

      setActiveChartersCount(Array.isArray(chartersRes?.data) ? chartersRes.data.length : 0);
    } finally {
      setLoading(false);
    }
  }, [vehicle.id, todayYmd, supportsCharter]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const physicalMatrix = useMemo<SeatMatrixCell[]>(() => {
    return normalizeSeatMatrix(vehicle.seat_matrix_json, 0);
  }, [vehicle.seat_matrix_json]);

  const matrixRows = Math.max(
    Number(vehicle.seat_matrix_rows || 0),
    physicalMatrix.length > 0 ? Math.max(...physicalMatrix.map((c) => c.row + 1)) : 0
  );
  const matrixCols = Math.max(
    Number(vehicle.seat_matrix_cols || 0),
    physicalMatrix.length > 0 ? Math.max(...physicalMatrix.map((c) => c.col + 1)) : 0
  );
  const activeTiers = useMemo(() => getActiveTiersFromCells(physicalMatrix), [physicalMatrix]);
  const seatCountFromMatrix = useMemo(
    () => physicalMatrix.filter((c) => c.cell_type === 'seat').length,
    [physicalMatrix]
  );

  const ledgerTotals = useMemo(() => {
    let protectedUpi = 0;
    let directOffline = 0;
    let counterCommission = 0;
    let unsettledCount = 0;
    for (const t of tickets) {
      if (t.status === 'cancelled' || t.status === 'no_show') continue;
      if (t.booking_source === 'online' && !t.offline_payment_method) {
        protectedUpi += t.total_fare_inr;
      } else {
        directOffline += t.total_fare_inr;
      }
      counterCommission += t.counter_commission_inr;
      if (t.counter_settlement_status === 'unsettled') unsettledCount += 1;
    }
    return { protectedUpi, directOffline, counterCommission, unsettledCount };
  }, [tickets]);

  const publicUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/vehicles/${vehicle.id}`
      : `/vehicles/${vehicle.id}`;

  const subtitleParts = [
    vehicle.vehicle_reg_no || null,
    vehicle.stand_locality || 'Stand unassigned',
    `${vehicle.total_seats || seatCountFromMatrix || 4} seats`,
  ].filter(Boolean);

  return (
    <>
      <EntityMiniWorkspaceShell<VehicleMiniTab>
        entityKind="vehicle"
        entityId={vehicle.id}
        title={vehicle.title}
        subtitle={subtitleParts.join(' · ')}
        backHref="/workspace/owner?tab=vehicles"
        backLabel="All Vehicles"
        thumbnailUrl={vehicle.thumbnail_url}
        fallbackIcon={<Bus className="h-7 w-7" />}
        isVerified={vehicle.is_verified}
        statusLabel={vehicle.is_active ? 'Active' : 'Paused'}
        statusTone={vehicle.is_active ? 'accent' : 'warning'}
        switcherOptions={siblingVehicles.map((sv) => ({
          id: sv.id,
          label: sv.title,
          subtitle: `${sv.vehicle_reg_no || 'No reg'} · ${sv.stand_locality || 'Lamka'}`,
          href: `/workspace/owner/vehicles/${sv.id}`,
        }))}
        primaryAction={
          <button
            type="button"
            onClick={() => setActiveTab('routes')}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Publish</span>
          </button>
        }
        onOpenQr={() => setShareOpen(true)}
        qrLabel="QR Card"
        moreItems={[
          {
            id: 'public-page',
            label: 'View Public Page',
            icon: <ExternalLink className="h-4 w-4" />,
            onClick: () => window.location.assign(`/vehicles/${vehicle.id}`),
          },
          {
            id: 'share-vehicle',
            label: 'Share Link & QR',
            icon: <Share2 className="h-4 w-4" />,
            onClick: () => setShareOpen(true),
          },
        ]}
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      >
        {/* TAB 1: TODAY & LIVE */}
        {activeTab === 'today' && (
          <div data-testid="veh-panel-today" className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              {[
                { label: "Today's Departures", value: loading ? '…' : String(todaySchedules.length), icon: Route },
                { label: 'Upcoming Seats Booked', value: loading ? '…' : String(upcomingBookedSeats), icon: Ticket },
                { label: 'Pending Pickups/Drops', value: loading ? '…' : String(pendingStopsCount), icon: MapPin },
                {
                  label: supportsCharter ? 'Active Charters' : 'Cabin Seats',
                  value: loading
                    ? '…'
                    : supportsCharter
                      ? String(activeChartersCount)
                      : String(seatCountFromMatrix || vehicle.total_seats || 0),
                  icon: supportsCharter ? Calendar : Armchair,
                },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-1"
                >
                  <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
                    <span className="text-[11px] font-bold">{stat.label}</span>
                    <stat.icon className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                  </div>
                  <p className="text-xl font-black text-[var(--ps-text)] tabular-nums">
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>

            {todaySchedules.length > 0 ? (
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                    Today&apos;s Departures ({todaySchedules.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('routes')}
                    className="text-xs font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                  >
                    All Routes →
                  </button>
                </div>
                <div className="space-y-2.5">
                  {todaySchedules.map((sc) => (
                    <div
                      key={sc.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                          {sc.route_name}
                        </p>
                        <p className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                          {formatClockTime12h(sc.departure_time)} · ₹{sc.fare_inr} · {sc.total_seats} seats
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <LiveTripBroadcastButton
                          entityType="bus_schedule"
                          entityId={sc.id}
                          activeStage={sc.status === 'boarding' ? 'at_stop' : 'en_route'}
                          labelStart="Start Broadcast"
                          labelLive="Live · Stop"
                        />
                        <button
                          type="button"
                          onClick={() => setActiveTab('routes')}
                          className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          <span>Manage</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center space-y-2.5">
                <p className="text-sm font-extrabold text-[var(--ps-text)]">
                  No departures scheduled for today
                </p>
                <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
                  Publish a single-date or recurring departure from this vehicle&apos;s assigned routes, or manage seat layout &amp; charters.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setActiveTab('routes')}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Publish Departure</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('seatmap')}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                  >
                    <Armchair className="h-4 w-4" />
                    <span>View Seat Map</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: ROUTES & DEPARTURES (Locked to this vehicle — ZERO outer vehicle dropdown!) */}
        {activeTab === 'routes' && (
          <div data-testid="veh-panel-routes">
            <OwnerBusRoutesManager
              vehicleListingId={vehicle.id}
              listingTitle={vehicle.title}
              hubId={vehicle.hub_id || vehicle.origin_hub_id || null}
              canUseSeatBuilder={true}
            />
          </div>
        )}

        {/* TAB 3: SEAT MAP & PROFILE */}
        {activeTab === 'seatmap' && (
          <div data-testid="veh-panel-seatmap" className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                    Physical 2D Cabin Seat Map
                  </h2>
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    {seatCountFromMatrix > 0
                      ? `${seatCountFromMatrix} passenger seats · Tiers set here, fares set per route`
                      : 'No seat map saved yet — configure it in the Vehicle Editor.'}
                  </p>
                </div>
                <Link
                  href="/workspace/owner?tab=vehicles"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-extrabold text-[var(--btn-primary-fg)]"
                >
                  <span>Edit Seat Map &amp; Details</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              {physicalMatrix.length > 0 && (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {activeTiers.map((t) => {
                      const meta = SEAT_TIER_META[t];
                      const cnt = physicalMatrix.filter(
                        (c) => c.cell_type === 'seat' && normalizeSeatTier(c.tier) === t
                      ).length;
                      return (
                        <span
                          key={t}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold tabular-nums ${meta.badgeClass}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                          {meta.label} ({cnt})
                        </span>
                      );
                    })}
                  </div>
                  <div className="overflow-x-auto rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                    <div
                      className="grid gap-1.5 min-w-fit"
                      style={{
                        gridTemplateColumns: `repeat(${Math.max(1, matrixCols)}, minmax(56px, 1fr))`,
                      }}
                    >
                      {Array.from({ length: matrixRows }).map((_, r) =>
                        Array.from({ length: matrixCols }).map((__, c) => {
                          const cell = physicalMatrix.find((x) => x.row === r && x.col === c);
                          if (!cell || cell.cell_type === 'pathway') {
                            return (
                              <div
                                key={`${r}-${c}`}
                                className="min-h-[48px] rounded-xl border border-dashed border-[var(--ps-border)]/60 bg-[var(--ps-surface)]/40 flex items-center justify-center text-[9px] text-[var(--ps-text-muted)]"
                              >
                                Aisle
                              </div>
                            );
                          }
                          if (cell.cell_type === 'driver') {
                            return (
                              <div
                                key={`${r}-${c}`}
                                className="min-h-[48px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] flex flex-col items-center justify-center text-[9px] font-bold text-[var(--ps-text-muted)]"
                              >
                                <LifeBuoy className="h-3.5 w-3.5" />
                                <span>Driver</span>
                              </div>
                            );
                          }
                          const tier = normalizeSeatTier(cell.tier);
                          const meta = SEAT_TIER_META[tier];
                          return (
                            <div
                              key={`${r}-${c}`}
                              className={`min-h-[48px] rounded-xl border flex flex-col items-center justify-center gap-0.5 px-1 ${meta.cellClass}`}
                            >
                              <span className="font-mono text-xs font-black">
                                {cell.seat_label}
                              </span>
                              <span className="text-[9px] font-bold text-[var(--ps-text-muted)]">
                                {meta.shortLabel}
                              </span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3 h-fit">
              <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                Stand &amp; Counter Link
              </h3>
              <div className="space-y-2 text-xs">
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Home Stand
                  </span>
                  <span className="font-bold text-[var(--ps-text)]">
                    {vehicle.stand_locality || 'Not assigned yet'}
                  </span>
                </div>
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Counter Link
                  </span>
                  <span className="font-bold text-[var(--ps-text)]">
                    {vehicle.counter_link_status === 'confirmed_by_counter'
                      ? 'Confirmed Booking Counter'
                      : vehicle.counter_link_status === 'pending_counter_confirm'
                        ? 'Pending Counter Confirmation'
                        : 'Direct / Public Stand'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShareOpen(true)}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                >
                  <QrCode className="h-4 w-4 text-[var(--ps-accent)]" />
                  <span>Open Vehicle QR Card</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: CHARTERS & BLOCKS (Strictly ONLY full_vehicle or both!) */}
        {activeTab === 'charters' && supportsCharter && (
          <div data-testid="veh-panel-charters">
            <VehicleFleetCalendarManager
              viewMode="calendar"
              lockedVehicleId={vehicle.id}
            />
          </div>
        )}

        {/* TAB 5: TICKETS, STAFF & MONEY */}
        {activeTab === 'ledger' && (
          <div data-testid="veh-panel-ledger" className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-1">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ps-text-muted)]">
                  <IndianRupee className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  Protected UPI
                </span>
                <p className="text-xl font-black text-[var(--ps-text)] tabular-nums">
                  ₹{ledgerTotals.protectedUpi.toLocaleString('en-IN')}
                </p>
              </div>
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-1">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ps-text-muted)]">
                  <Wallet className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  Direct &amp; Offline Collected
                </span>
                <p className="text-xl font-black text-[var(--ps-text)] tabular-nums">
                  ₹{ledgerTotals.directOffline.toLocaleString('en-IN')}
                </p>
              </div>
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-1">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ps-text-muted)]">
                  <Users className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  Partner Commission
                </span>
                <p className="text-xl font-black text-[var(--ps-text)] tabular-nums">
                  ₹{ledgerTotals.counterCommission.toLocaleString('en-IN')}
                  {ledgerTotals.unsettledCount > 0 && (
                    <span className="ml-2 text-xs font-bold text-amber-600 dark:text-amber-400">
                      ({ledgerTotals.unsettledCount} unsettled)
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                  Recent Passenger Manifest ({tickets.length})
                </h2>
                <Link
                  href="/workspace/owner?tab=staff"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                >
                  <Users className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Invite Team Member</span>
                </Link>
              </div>
              {tickets.length === 0 ? (
                <p className="text-xs text-[var(--ps-text-muted)] py-4 text-center">
                  No tickets recorded for this vehicle yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {tickets.slice(0, 20).map((t) => (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-extrabold text-[var(--ps-text)]">
                          {t.passenger_name}{' '}
                          <span className="font-mono text-[10px] font-bold text-[var(--ps-text-muted)]">
                            {t.booking_code}
                          </span>
                        </p>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          {t.route_name_snapshot || 'Scheduled Route'} · Seats {t.seat_numbers.join(', ') || t.seat_count}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-bold text-[var(--ps-text)] tabular-nums">
                          ₹{t.total_fare_inr.toLocaleString('en-IN')}
                        </span>
                        <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold capitalize text-[var(--ps-text-muted)]">
                          {t.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </EntityMiniWorkspaceShell>

      <ShareSheetModal
        isOpen={shareOpen}
        onClose={() => setShareOpen(false)}
        payload={{
          title: vehicle.title,
          text: subtitleParts.join(' · '),
          url: publicUrl,
          whatsappMessage: `${vehicle.title} — ${publicUrl}`,
          imageUrl: vehicle.thumbnail_url || null,
          categoryLabel: 'Vehicle & Fleet',
          verticalBadge: 'Transport',
          locality: vehicle.stand_locality || null,
          priceLabel: null,
          rating: null,
          isVerified: vehicle.is_verified,
          subtitle: subtitleParts.join(' · '),
          monogram: null,
          useBrandLogo: false,
          bulletinEntity: null,
        }}
      />
    </>
  );
}
