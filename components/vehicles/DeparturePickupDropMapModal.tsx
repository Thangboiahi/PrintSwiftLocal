'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AdvancedMarker,
  Map as GoogleMap,
} from '@vis.gl/react-google-maps';
import {
  CheckCircle2,
  ExternalLink,
  Home,
  List,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { useMapsAvailability } from '@/lib/maps-context';
import { ActionMenuDropdown } from '@/components/ui/ActionMenuDropdown';
import { toast } from '@/components/ui/ToastProvider';
import { supabase } from '@/lib/supabase/client';
import { formatClockTime12h } from '@/lib/bookings/bus-types';
import { buildGoogleMapsDirectionsUrl, buildInAppDirectionsUrl } from '@/lib/map/directions';
import { haversineKm } from '@/components/vehicles/DoorstepPinPickerModal';
import { DEFAULT_FALLBACK_MAP_ID } from '@/lib/map-cloud-styles';

export interface CustomStopRow {
  booking_id: string;
  booking_code: string;
  passenger_name: string;
  passenger_phone: string;
  seat_numbers: string[];
  seat_count: number;
  status: string;
  total_fare_inr: number;
  balance_due_inr: number;
  lat: number;
  lng: number;
  address: string | null;
  landmark: string | null;
  fee_inr: number;
  stop_status: string;
}

interface CustomStopsPayload {
  ok: boolean;
  schedule_id: string;
  route_name: string;
  origin_city: string;
  destination_city: string;
  travel_date: string;
  departure_time: string;
  anchor: { lat: number | null; lng: number | null; label: string | null };
  pickup_count: number;
  dropoff_count: number;
  pickups: CustomStopRow[];
  dropoffs: CustomStopRow[];
}

export interface DeparturePickupDropMapModalProps {
  isOpen: boolean;
  scheduleId: string | null;
  initialLeg?: 'pickup' | 'dropoff';
  onClose: () => void;
  onStatusChanged?: () => void;
}

function buildMultiStopGoogleMapsUrl(
  origin: { lat: number; lng: number } | null,
  stops: CustomStopRow[]
): string {
  if (stops.length === 0) return 'https://www.google.com/maps';
  const dest = stops[stops.length - 1];
  const waypoints = stops.slice(0, -1).slice(0, 8);
  const params = new URLSearchParams({ api: '1', travelmode: 'driving' });
  if (origin && Number.isFinite(origin.lat) && Number.isFinite(origin.lng)) {
    params.set('origin', `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`);
  }
  params.set('destination', `${dest.lat.toFixed(6)},${dest.lng.toFixed(6)}`);
  if (waypoints.length > 0) {
    params.set(
      'waypoints',
      waypoints.map((w) => `${w.lat.toFixed(6)},${w.lng.toFixed(6)}`).join('|')
    );
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function DeparturePickupDropMapModal({
  isOpen,
  scheduleId,
  initialLeg = 'pickup',
  onClose,
  onStatusChanged,
}: DeparturePickupDropMapModalProps) {
  const mounted = useHydrated();
  const { apiKeyAvailable: mapsAvailable } = useMapsAvailability();
  const [leg, setLeg] = useState<'pickup' | 'dropoff'>(initialLeg);
  const [filterMode, setFilterMode] = useState<'pending' | 'all'>('all');
  const [mobilePane, setMobilePane] = useState<'list' | 'map'>('list');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<CustomStopsPayload | null>(null);
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);
  const [busyBookingId, setBusyBookingId] = useState<string | null>(null);
  const [operatorGps, setOperatorGps] = useState<{ lat: number; lng: number } | null>(null);

  useModalLock(isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  const fetchStops = useCallback(async () => {
    if (!scheduleId) return;
    setLoading(true);
    setError(null);
    try {
      const { data: res, error: rpcErr } = await supabase.rpc('get_schedule_custom_stops', {
        p_schedule_id: scheduleId,
      });
      if (rpcErr) throw rpcErr;
      const payload = res as CustomStopsPayload;
      setData(payload);
      if (initialLeg === 'pickup' && payload.pickup_count === 0 && payload.dropoff_count > 0) {
        setLeg('dropoff');
      } else if (initialLeg === 'dropoff' && payload.dropoff_count === 0 && payload.pickup_count > 0) {
        setLeg('pickup');
      } else {
        setLeg(initialLeg);
      }
    } catch (err) {
      const msg =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message: unknown }).message)
          : 'Could not load doorstep stops.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [scheduleId, initialLeg]);

  useEffect(() => {
    if (isOpen && scheduleId) {
      void fetchStops();
      setSelectedBookingId(null);
      if (typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            setOperatorGps({ lat: pos.coords.latitude, lng: pos.coords.longitude });
          },
          () => {},
          { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 }
        );
      }
    }
  }, [isOpen, scheduleId, fetchStops]);

  const referenceOrigin = useMemo(() => {
    if (operatorGps) return { ...operatorGps, label: 'Your GPS' };
    if (data?.anchor?.lat != null && data?.anchor?.lng != null) {
      return { lat: data.anchor.lat, lng: data.anchor.lng, label: data.anchor.label || 'Stand' };
    }
    return null;
  }, [operatorGps, data]);

  const rawStops = useMemo(() => {
    if (!data) return [];
    return leg === 'pickup' ? data.pickups : data.dropoffs;
  }, [data, leg]);

  const visibleStops = useMemo(() => {
    const filtered =
      filterMode === 'pending'
        ? rawStops.filter((s) =>
            leg === 'pickup'
              ? s.stop_status === 'pending' || s.stop_status === 'en_route'
              : s.stop_status === 'pending'
          )
        : rawStops;

    if (!referenceOrigin) return filtered.map((s) => ({ ...s, distanceKm: null as number | null }));

    return filtered
      .map((s) => ({
        ...s,
        distanceKm: haversineKm(referenceOrigin.lat, referenceOrigin.lng, s.lat, s.lng),
      }))
      .sort((a, b) => {
        const aDone =
          leg === 'pickup'
            ? a.stop_status === 'picked_up' || a.stop_status === 'skipped'
            : a.stop_status === 'dropped_off';
        const bDone =
          leg === 'pickup'
            ? b.stop_status === 'picked_up' || b.stop_status === 'skipped'
            : b.stop_status === 'dropped_off';
        if (aDone !== bDone) return aDone ? 1 : -1;
        return a.distanceKm - b.distanceKm;
      });
  }, [rawStops, filterMode, leg, referenceOrigin]);

  const pendingForMultiRoute = useMemo(
    () =>
      visibleStops.filter((s) =>
        leg === 'pickup'
          ? s.stop_status === 'pending' || s.stop_status === 'en_route'
          : s.stop_status === 'pending'
      ),
    [visibleStops, leg]
  );

  const mapCenter = useMemo(() => {
    if (selectedBookingId) {
      const picked = visibleStops.find((s) => s.booking_id === selectedBookingId);
      if (picked) return { lat: picked.lat, lng: picked.lng };
    }
    if (visibleStops.length > 0) return { lat: visibleStops[0].lat, lng: visibleStops[0].lng };
    if (referenceOrigin) return { lat: referenceOrigin.lat, lng: referenceOrigin.lng };
    return { lat: 24.3335, lng: 93.6978 };
  }, [selectedBookingId, visibleStops, referenceOrigin]);

  const updateStopStatus = async (bookingId: string, nextStatus: string) => {
    setBusyBookingId(bookingId);
    try {
      const { error: rpcErr } = await supabase.rpc('update_bus_ticket_stop_status', {
        p_booking_id: bookingId,
        p_leg: leg,
        p_status: nextStatus,
      });
      if (rpcErr) throw rpcErr;
      setData((prev) => {
        if (!prev) return prev;
        const patch = (arr: CustomStopRow[]) =>
          arr.map((row) =>
            row.booking_id === bookingId ? { ...row, stop_status: nextStatus } : row
          );
        return leg === 'pickup'
          ? { ...prev, pickups: patch(prev.pickups) }
          : { ...prev, dropoffs: patch(prev.dropoffs) };
      });
      toast.success(`Marked as ${nextStatus.replace(/_/g, ' ')}.`);
      onStatusChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update stop status.');
    } finally {
      setBusyBookingId(null);
    }
  };

  if (!mounted) return null;

  const multiStopUrl = buildMultiStopGoogleMapsUrl(
    referenceOrigin ? { lat: referenceOrigin.lat, lng: referenceOrigin.lng } : null,
    pendingForMultiRoute.length > 0 ? pendingForMultiRoute : visibleStops
  );

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Doorstep Pickup and Drop-Off Dispatch Map"
          data-testid="dispatch-map-modal"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs"
          />

          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 flex max-h-[94dvh] h-[90dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl sm:rounded-2xl"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3 shrink-0">
              <div className="min-w-0">
                <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-[var(--ps-text)] truncate">
                  <MapPin className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                  <span>Doorstep Dispatch Map</span>
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                  {data
                    ? `${data.route_name} · ${data.travel_date} · ${formatClockTime12h(data.departure_time)}`
                    : 'Loading passenger doorstep pins…'}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {visibleStops.length > 0 && (
                  <a
                    href={multiStopUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open Full Multi-Stop Route in Google Maps"
                    className="hidden sm:inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>Multi-Stop Route ↗</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => void fetchStops()}
                  aria-label="Refresh stops"
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close dispatch map"
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Controls Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ps-border)] bg-[var(--ps-bg)]/60 px-4 py-2.5 shrink-0">
              <div className="grid grid-cols-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                <button
                  type="button"
                  data-testid="dispatch-tab-pickup"
                  onClick={() => {
                    setLeg('pickup');
                    setSelectedBookingId(null);
                  }}
                  className={`min-h-[36px] rounded-lg px-3 text-[11px] font-extrabold transition-colors whitespace-nowrap cursor-pointer ${
                    leg === 'pickup'
                      ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  Pickups ({data?.pickup_count ?? 0})
                </button>
                <button
                  type="button"
                  data-testid="dispatch-tab-dropoff"
                  onClick={() => {
                    setLeg('dropoff');
                    setSelectedBookingId(null);
                  }}
                  className={`min-h-[36px] rounded-lg px-3 text-[11px] font-extrabold transition-colors whitespace-nowrap cursor-pointer ${
                    leg === 'dropoff'
                      ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  Drop-Offs ({data?.dropoff_count ?? 0})
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="grid grid-cols-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setFilterMode('pending')}
                    className={`min-h-[34px] rounded-lg px-2.5 text-[10px] font-bold cursor-pointer ${
                      filterMode === 'pending'
                        ? 'bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]'
                        : 'text-[var(--ps-text-muted)]'
                    }`}
                  >
                    Pending
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className={`min-h-[34px] rounded-lg px-2.5 text-[10px] font-bold cursor-pointer ${
                      filterMode === 'all'
                        ? 'bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]'
                        : 'text-[var(--ps-text-muted)]'
                    }`}
                  >
                    All
                  </button>
                </div>

                {/* Mobile List | Map Switcher */}
                <div className="grid grid-cols-2 lg:hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                  <button
                    type="button"
                    data-testid="dispatch-mobile-list-btn"
                    onClick={() => setMobilePane('list')}
                    className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[10px] font-bold cursor-pointer ${
                      mobilePane === 'list'
                        ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                        : 'text-[var(--ps-text-muted)]'
                    }`}
                  >
                    <List className="h-3 w-3" />
                    List
                  </button>
                  <button
                    type="button"
                    data-testid="dispatch-mobile-map-btn"
                    onClick={() => setMobilePane('map')}
                    className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[10px] font-bold cursor-pointer ${
                      mobilePane === 'map'
                        ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                        : 'text-[var(--ps-text-muted)]'
                    }`}
                  >
                    <MapIcon className="h-3 w-3" />
                    Map
                  </button>
                </div>
              </div>
            </div>

            {/* Body: Split on Desktop, Toggle on Mobile */}
            {loading && !data ? (
              <div className="flex flex-1 items-center justify-center p-8 text-xs text-[var(--ps-text-muted)]">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--ps-accent)]" />
                Loading doorstep pins…
              </div>
            ) : error ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-xs text-rose-600 dark:text-rose-400">
                <p className="font-bold">{error}</p>
                <button
                  type="button"
                  onClick={() => void fetchStops()}
                  className="min-h-[40px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 font-bold text-[var(--ps-text)] cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : (
              <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-12 overflow-hidden">
                {/* Stop List Pane */}
                <div
                  className={`lg:col-span-5 overflow-y-auto overscroll-contain p-3.5 space-y-2.5 border-r border-[var(--ps-border)] ${
                    mobilePane === 'map' ? 'hidden lg:block' : 'block'
                  }`}
                >
                  {referenceOrigin && (
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[var(--ps-text-muted)] px-1">
                      <LocateFixed className="h-3 w-3 text-[var(--ps-accent)]" />
                      <span>Sorted nearest-first from {referenceOrigin.label}</span>
                    </div>
                  )}

                  {visibleStops.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
                      No {filterMode === 'pending' ? 'pending ' : ''}custom{' '}
                      {leg === 'pickup' ? 'pickup' : 'drop-off'} pins on this departure yet.
                    </div>
                  ) : (
                    visibleStops.map((stop, idx) => {
                      const isDone =
                        leg === 'pickup'
                          ? stop.stop_status === 'picked_up' || stop.stop_status === 'skipped'
                          : stop.stop_status === 'dropped_off';
                      const isSelected = selectedBookingId === stop.booking_id;
                      const navUrl = buildInAppDirectionsUrl({
                        lat: stop.lat,
                        lng: stop.lng,
                        label: `${stop.passenger_name} ${leg === 'pickup' ? 'Pickup' : 'Drop'}`,
                      });
                      const gmapsUrl = buildGoogleMapsDirectionsUrl({
                        lat: stop.lat,
                        lng: stop.lng,
                        label: stop.passenger_name,
                      });

                      return (
                        <article
                          key={stop.booking_id}
                          data-testid={`dispatch-stop-card-${stop.booking_code}`}
                          onClick={() => setSelectedBookingId(stop.booking_id)}
                          className={`rounded-2xl border p-3 space-y-2.5 transition-colors cursor-pointer ${
                            isSelected
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent-soft)]/35'
                              : isDone
                                ? 'border-[var(--ps-border)] bg-[var(--ps-bg)]/50 opacity-70'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:border-[var(--ps-accent)]/50'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <span
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-black tabular-nums ${
                                isDone
                                  ? 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                                  : 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                              }`}
                            >
                              {idx + 1}
                            </span>
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <p className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                                  {stop.passenger_name}
                                </p>
                                <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold capitalize text-[var(--ps-text-muted)]">
                                  {stop.stop_status.replace(/_/g, ' ')}
                                </span>
                              </div>
                              <p className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                                Seats {stop.seat_numbers.join(', ')}
                                {stop.distanceKm != null ? ` · ${stop.distanceKm.toFixed(1)} km` : ''}
                                {' · '}
                                <span
                                  className={
                                    Number(stop.balance_due_inr || 0) > 0
                                      ? 'font-bold text-amber-700 dark:text-amber-300'
                                      : 'font-bold text-emerald-700 dark:text-emerald-300'
                                  }
                                >
                                  {Number(stop.balance_due_inr || 0) > 0
                                    ? `Collect ₹${Number(stop.balance_due_inr).toLocaleString('en-IN')}`
                                    : 'Paid ₹0 due'}
                                </span>
                              </p>
                              <p className="text-[11px] text-[var(--ps-text)]">
                                {stop.address || `${stop.lat.toFixed(4)}, ${stop.lng.toFixed(4)}`}
                                {stop.landmark ? ` · ${stop.landmark}` : ''}
                              </p>
                            </div>
                          </div>

                          <div
                            className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--ps-border)]/70"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <a
                              href={`tel:${stop.passenger_phone}`}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                            >
                              <Phone className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                              Call
                            </a>
                            <Link
                              href={navUrl}
                              data-testid={`dispatch-nav-link-${stop.booking_code}`}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-theme-primary px-2.5 text-[11px] font-extrabold text-[hsl(var(--color-primary-foreground))]"
                            >
                              <Navigation className="h-3.5 w-3.5" />
                              Navigate
                            </Link>
                            {leg === 'pickup' && !isDone && (
                              <>
                                {stop.stop_status === 'pending' && (
                                  <button
                                    type="button"
                                    disabled={busyBookingId === stop.booking_id}
                                    data-testid={`dispatch-enroute-btn-${stop.booking_code}`}
                                    onClick={() => void updateStopStatus(stop.booking_id, 'en_route')}
                                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/10 px-2.5 text-[11px] font-bold text-amber-800 dark:text-amber-300 cursor-pointer disabled:opacity-50"
                                  >
                                    Mark En Route
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={busyBookingId === stop.booking_id}
                                  data-testid={`dispatch-pickedup-btn-${stop.booking_code}`}
                                  onClick={() => void updateStopStatus(stop.booking_id, 'picked_up')}
                                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 cursor-pointer disabled:opacity-50"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Picked Up
                                </button>
                              </>
                            )}
                            {leg === 'dropoff' && !isDone && (
                              <button
                                type="button"
                                disabled={busyBookingId === stop.booking_id}
                                data-testid={`dispatch-dropped-btn-${stop.booking_code}`}
                                onClick={() => void updateStopStatus(stop.booking_id, 'dropped_off')}
                                className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 cursor-pointer disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Mark Dropped
                              </button>
                            )}
                            <ActionMenuDropdown
                              showDotsOnly
                              testId={`dispatch-more-${stop.booking_code}`}
                              items={[
                                {
                                  id: 'gmaps',
                                  label: 'Google Maps ↗',
                                  href: gmapsUrl,
                                  external: true,
                                  icon: <ExternalLink className="h-3.5 w-3.5" />,
                                },
                                ...(leg === 'pickup' && !isDone
                                  ? [
                                      {
                                        id: 'skip',
                                        label: 'Mark Skipped',
                                        variant: 'danger' as const,
                                        onClick: () => void updateStopStatus(stop.booking_id, 'skipped'),
                                      },
                                    ]
                                  : []),
                              ]}
                            />
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>

                {/* Map Pane */}
                <div
                  className={`relative lg:col-span-7 bg-[var(--ps-surface-alt)] min-h-[300px] ${
                    mobilePane === 'list' ? 'hidden lg:block' : 'block'
                  }`}
                >
                  {mapsAvailable ? (
                    <GoogleMap
                      defaultCenter={mapCenter}
                      center={mapCenter}
                      defaultZoom={13}
                      mapId={DEFAULT_FALLBACK_MAP_ID}
                      gestureHandling="greedy"
                      disableDefaultUI={false}
                      className="h-full w-full"
                    >
                      {data?.anchor?.lat != null && data?.anchor?.lng != null && (
                        <AdvancedMarker
                          position={{ lat: data.anchor.lat, lng: data.anchor.lng }}
                          title={data.anchor.label || 'Origin Stand'}
                        >
                          <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-slate-900 text-white shadow-md">
                            <Home className="h-4 w-4" />
                          </div>
                        </AdvancedMarker>
                      )}
                      {visibleStops.map((stop, idx) => {
                        const isDone =
                          leg === 'pickup'
                            ? stop.stop_status === 'picked_up' || stop.stop_status === 'skipped'
                            : stop.stop_status === 'dropped_off';
                        const isSelected = selectedBookingId === stop.booking_id;
                        return (
                          <AdvancedMarker
                            key={stop.booking_id}
                            position={{ lat: stop.lat, lng: stop.lng }}
                            title={`${idx + 1}. ${stop.passenger_name}`}
                            onClick={() => setSelectedBookingId(stop.booking_id)}
                          >
                            <div
                              data-testid={`dispatch-map-pin-${idx + 1}`}
                              className={`flex h-8 w-8 items-center justify-center rounded-full border-2 border-white text-xs font-black shadow-lg transition-transform ${
                                isSelected ? 'scale-125 ring-2 ring-[var(--ps-accent)]' : ''
                              } ${
                                isDone
                                  ? 'bg-slate-400 text-white opacity-75'
                                  : 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                              }`}
                            >
                              {idx + 1}
                            </div>
                          </AdvancedMarker>
                        );
                      })}
                    </GoogleMap>
                  ) : (
                    /* Clean interactive coordinate preview when Google Maps key is absent in preview env */
                    <div
                      data-testid="dispatch-map-fallback"
                      className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center"
                    >
                      <MapPin className="h-8 w-8 text-[var(--ps-accent)]" />
                      <div className="space-y-1 max-w-sm">
                        <p className="text-xs font-extrabold text-[var(--ps-text)]">
                          {visibleStops.length} numbered {leg === 'pickup' ? 'pickup' : 'drop-off'} pin(s) ready
                        </p>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Live vector tiles load when Google Maps key is configured. Tap any stop card&apos;s Navigate button or open the multi-stop route directly.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        {visibleStops.map((stop, idx) => (
                          <button
                            key={stop.booking_id}
                            type="button"
                            data-testid={`dispatch-map-pin-${idx + 1}`}
                            onClick={() => setSelectedBookingId(stop.booking_id)}
                            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 text-[11px] font-bold cursor-pointer ${
                              selectedBookingId === stop.booking_id
                                ? 'border-[var(--ps-accent)] bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                            }`}
                          >
                            <span className="font-black">#{idx + 1}</span>
                            <span>{stop.passenger_name}</span>
                          </button>
                        ))}
                      </div>
                      {visibleStops.length > 0 && (
                        <a
                          href={multiStopUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-extrabold text-[hsl(var(--color-primary-foreground))]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Open Multi-Stop Route ↗
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
