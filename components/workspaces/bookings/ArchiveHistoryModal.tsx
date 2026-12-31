'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Archive,
  CalendarDays,
  ChevronDown,
  Printer,
  RotateCcw,
  Route as RouteIcon,
  Ticket,
  X,
} from 'lucide-react';
import { useModalLock } from '@/hooks/useModalLock';
import {
  formatClockTime12h,
  type BusRouteRecord,
  type BusScheduleRecord,
  type BusTicketBookingRecord,
} from '@/lib/bookings/bus-types';
import { type TicketStubData } from '@/components/vehicles/TicketStubPrintModal';

function fmtDate(ymd: string | null | undefined): string {
  const s = String(ymd || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || '—';
  const dt = new Date(`${s}T00:00:00+05:30`);
  if (Number.isNaN(dt.getTime())) return s;
  return dt.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

function fmtInr(n: number | null | undefined): string {
  return `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export interface ArchiveHistoryModalProps {
  open: boolean;
  onClose: () => void;
  archivedSchedules: BusScheduleRecord[];
  archivedRoutes: BusRouteRecord[];
  tickets: BusTicketBookingRecord[];
  vehicleTitle?: string | null;
  isStaffMode?: boolean;
  restoringRouteId: string | null;
  onRestoreRoute: (route: BusRouteRecord) => void;
  onPrintStub: (stub: TicketStubData) => void;
}

export function ArchiveHistoryModal({
  open,
  onClose,
  archivedSchedules,
  archivedRoutes,
  tickets,
  vehicleTitle,
  isStaffMode = false,
  restoringRouteId,
  onRestoreRoute,
  onPrintStub,
}: ArchiveHistoryModalProps) {
  const [mounted, setMounted] = useState(false);
  const [tab, setTab] = useState<'departures' | 'routes'>('departures');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useModalLock(open, onClose);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[96] flex items-end sm:items-center justify-center p-0 sm:p-4"
          data-testid="archive-history-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Archive and History"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-xs"
          />
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            className="relative z-10 flex w-full max-w-2xl max-h-[90dvh] flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Archive className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                    Archive &amp; History
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                    {archivedSchedules.length} past departure{archivedSchedules.length === 1 ? '' : 's'} ·{' '}
                    {archivedRoutes.length} archived route{archivedRoutes.length === 1 ? '' : 's'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Archive and History"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-2 border-b border-[var(--ps-border)] px-4 py-2.5 bg-[var(--ps-bg)] shrink-0">
              {(
                [
                  { id: 'departures', label: `Past Departures (${archivedSchedules.length})`, icon: CalendarDays },
                  { id: 'routes', label: `Archived Routes (${archivedRoutes.length})`, icon: RouteIcon },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`archive-tab-${item.id}`}
                    onClick={() => setTab(item.id)}
                    className={`inline-flex min-h-[40px] flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
              {tab === 'departures' ? (
                archivedSchedules.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
                    No archived departures yet. Past trips auto-archive automatically with full revenue and manifest records.
                  </div>
                ) : (
                  archivedSchedules.map((sc) => {
                    const sum = sc.archive_summary || {};
                    const routeLabel =
                      sum.origin_city && sum.destination_city
                        ? `${sum.origin_city} → ${sum.destination_city}`
                        : sum.route_name || sc.route?.route_name || 'Archived Route';
                    const regNo = sum.vehicle_reg_no || sc.vehicle_reg_no || null;
                    const depClock = sum.departure_time || sc.departure_time || '';
                    const totalSeats = Number(sum.total_seats ?? sc.total_seats ?? 0);
                    const boardedCount = Number(sum.boarded_count ?? 0);
                    const bookedSeats = Number(sum.booked_seats ?? 0);
                    const upiRev = Number(sum.upi_revenue_inr ?? 0);
                    const offRev = Number(sum.offline_revenue_inr ?? 0);
                    const rowTickets = tickets.filter((t) => t.schedule_id === sc.id);
                    const isOpen = expandedId === sc.id;

                    return (
                      <div
                        key={sc.id}
                        data-testid={`archived-schedule-card-${sc.id}`}
                        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedId(isOpen ? null : sc.id)}
                          className="w-full p-3.5 text-left flex flex-col gap-1.5 cursor-pointer hover:bg-[var(--ps-surface-alt)]/50 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2 flex-nowrap">
                            <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                              <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-[var(--ps-text-muted)] shrink-0">
                                {sc.status === 'cancelled' ? 'Cancelled' : 'Completed'}
                              </span>
                              <span className="text-xs font-extrabold text-[var(--ps-text)] whitespace-nowrap">
                                {fmtDate(sum.travel_date || sc.travel_date)}
                              </span>
                              {depClock && (
                                <span className="text-xs font-bold text-[var(--ps-text-muted)] whitespace-nowrap">
                                  · {formatClockTime12h(depClock)}
                                </span>
                              )}
                            </div>
                            <ChevronDown
                              className={`h-4 w-4 shrink-0 text-[var(--ps-text-muted)] transition-transform ${
                                isOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </div>

                          <p className="text-xs font-bold text-[var(--ps-text)] truncate">
                            {routeLabel}
                            {regNo ? <span className="font-mono text-[var(--ps-text-muted)]"> · {regNo}</span> : null}
                          </p>

                          <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums text-[var(--ps-text-muted)]">
                            <span>
                              Boarded: <strong className="text-[var(--ps-text)]">{boardedCount}</strong>/{bookedSeats} booked ({totalSeats} seats)
                            </span>
                            <span>·</span>
                            <span>
                              UPI: <strong className="font-mono text-[var(--ps-text)]">{fmtInr(upiRev)}</strong>
                            </span>
                            <span>·</span>
                            <span>
                              Offline: <strong className="font-mono text-[var(--ps-text)]">{fmtInr(offRev)}</strong>
                            </span>
                          </div>
                        </button>

                        {isOpen && (
                          <div className="border-t border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                <Ticket className="h-3.5 w-3.5" />
                                Manifest &amp; Reprint Stub ({rowTickets.length})
                              </span>
                            </div>
                            {rowTickets.length === 0 ? (
                              <p className="text-[11px] text-[var(--ps-text-muted)]">
                                No passenger tickets recorded for this departure.
                              </p>
                            ) : (
                              rowTickets.map((t) => (
                                <div
                                  key={t.id}
                                  data-testid={`archived-ticket-row-${t.booking_code}`}
                                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5"
                                >
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-mono text-xs font-black text-[var(--ps-accent)]">
                                        {t.booking_code}
                                      </span>
                                      <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--ps-text)]">
                                        {t.status}
                                      </span>
                                    </div>
                                    <p className="text-xs font-bold text-[var(--ps-text)] truncate">
                                      {t.passenger_name} · Seats: {t.seat_numbers.join(', ')} · {fmtInr(t.total_fare_inr)}
                                    </p>
                                    {t.boarded_at && (
                                      <p className="text-[10.5px] text-[var(--ps-text-muted)]">
                                        Boarded{' '}
                                        {new Date(t.boarded_at).toLocaleString('en-IN', {
                                          day: 'numeric',
                                          month: 'short',
                                          hour: 'numeric',
                                          minute: '2-digit',
                                          timeZone: 'Asia/Kolkata',
                                        })}
                                      </p>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    data-testid={`archive-print-stub-${t.booking_code}`}
                                    onClick={() =>
                                      onPrintStub({
                                        ticketCode: t.booking_code,
                                        boardingOtp: null,
                                        routeName:
                                          t.route_name_snapshot ||
                                          t.route_name ||
                                          sum.route_name ||
                                          'Archived Route',
                                        originDest:
                                          sum.origin_city && sum.destination_city
                                            ? `${sum.origin_city} → ${sum.destination_city}`
                                            : t.route_name_snapshot || null,
                                        vehicleTitle:
                                          sum.vehicle_title || vehicleTitle || t.operator_name || null,
                                        vehicleRegNo:
                                          t.vehicle_reg_no_snapshot ||
                                          regNo ||
                                          null,
                                        vehicleId: t.vehicle_listing_id || sc.vehicle_listing_id || null,
                                        travelDate:
                                          t.travel_date_snapshot ||
                                          t.travel_date ||
                                          sum.travel_date ||
                                          sc.travel_date ||
                                          '',
                                        departureTime:
                                          t.departure_time_snapshot ||
                                          t.departure_time ||
                                          depClock ||
                                          '',
                                        passengerName: t.passenger_name || null,
                                        seats: Array.isArray(t.seat_numbers) ? t.seat_numbers : [],
                                        boardingPoint: t.boarding_point || null,
                                        droppingPoint: t.dropping_point || null,
                                        totalFareInr: Number(t.total_fare_inr || 0),
                                        paidInr:
                                          t.status === 'confirmed' || t.status === 'boarded'
                                            ? Number(t.total_fare_inr || 0)
                                            : 0,
                                      })
                                    }
                                    className="inline-flex min-h-[44px] sm:min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                                  >
                                    <Printer className="h-3.5 w-3.5 shrink-0" />
                                    <span>Print Stub</span>
                                  </button>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )
              ) : archivedRoutes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
                  No archived routes yet. Inactive legacy routes and retired corridors appear here with full lifetime metrics and 1-tap restore.
                </div>
              ) : (
                archivedRoutes.map((rt) => {
                  const snap = rt.archive_snapshot || {};
                  const corridor =
                    snap.origin_city && snap.destination_city
                      ? `${snap.origin_city} → ${snap.destination_city}`
                      : rt.route_name;
                  const tripsRun = Number(snap.total_trips_run ?? 0);
                  const totalTickets = Number(snap.total_tickets_sold ?? 0);
                  const totalRev = Number(snap.total_revenue_inr ?? 0);
                  return (
                    <div
                      key={rt.id}
                      data-testid={`archived-route-card-${rt.id}`}
                      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                          {corridor}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums text-[var(--ps-text-muted)]">
                          <span>{tripsRun} trips run</span>
                          <span>·</span>
                          <span>{totalTickets} tickets</span>
                          <span>·</span>
                          <span className="font-mono font-bold text-[var(--ps-text)]">
                            {fmtInr(totalRev)}
                          </span>
                          {snap.last_departure_date && (
                            <>
                              <span>·</span>
                              <span>Last: {fmtDate(snap.last_departure_date)}</span>
                            </>
                          )}
                        </div>
                      </div>
                      {!isStaffMode && (
                        <button
                          type="button"
                          disabled={restoringRouteId === rt.id}
                          data-testid={`restore-route-btn-${rt.id}`}
                          onClick={() => onRestoreRoute(rt)}
                          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-extrabold text-[var(--ps-accent-fg)] disabled:opacity-50 cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                          <span>{restoringRouteId === rt.id ? 'Restoring...' : 'Restore Route'}</span>
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
