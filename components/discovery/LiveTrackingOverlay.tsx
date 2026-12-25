'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useMap } from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Bus,
  Car,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  MapPin,
  Navigation,
  Radio,
  Share2,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase/client';
import {
  formatDistanceShort,
  formatStaleAge,
  haversineDistanceMeters,
  lerpHeadingDegrees,
  lerpLatLng,
  LIVE_NAV_CONSTANTS,
  type LiveTrackingEntityType,
} from '@/lib/map/live-navigation';
import type { LatLngPoint } from '@/lib/types';

export interface LiveTrackingTelemetry {
  lat: number;
  lng: number;
  heading: number | null;
  speed_kmh: number | null;
  accuracy_m: number | null;
  active_stage: string | null;
  next_stop_name: string | null;
  eta_mins: number | null;
  distance_remaining_km: number | null;
  updated_at: string;
}

export interface LiveTrackingWaypoint {
  name: string;
  kind?: 'origin' | 'stop' | 'destination' | string;
  offset_mins?: number | null;
  lat?: number | null;
  lng?: number | null;
}

export interface LiveTrackingPayload {
  ok: boolean;
  is_live?: boolean;
  ended?: boolean;
  error?: string;
  status?: string | null;
  stale_seconds?: number | null;
  telemetry?: LiveTrackingTelemetry | null;
  route_meta?: {
    label?: string;
    order_code?: string;
    booking_code?: string;
    stage?: string;
    service_mode?: string;
    origin?: { label?: string; lat?: number | null; lng?: number | null } | null;
    destination?: { label?: string; lat?: number | null; lng?: number | null } | null;
    waypoints?: LiveTrackingWaypoint[];
    vehicle_label?: string;
    vehicle_type?: string;
    operator_label?: string;
    distance_km?: number | null;
    travel_date?: string | null;
    departure_time?: string | null;
  };
}

function getStageBadge(stage: string | null | undefined, nextStop?: string | null): string {
  const s = String(stage || '').toLowerCase();
  if (nextStop && (s === 'en_route' || s === 'departed' || s === 'to_dropoff')) {
    return `Approaching ${nextStop}`;
  }
  if (s === 'to_pickup' || s === 'driver_assigned') return 'Heading to Pickup';
  if (s === 'to_dropoff' || s === 'picked_up' || s === 'in_transit') return 'On the Way';
  if (s === 'returning' || s === 'return_in_transit') return 'Returning';
  if (s === 'at_stop' || s === 'boarding') return 'Boarding at Stand';
  if (s === 'en_route' || s === 'departed') return 'In Transit';
  if (s === 'online_idle') return 'Online & Ready';
  if (s === 'confirmed') return 'Confirmed · Waiting to Depart';
  if (s === 'in_progress') return 'Trip in Progress';
  return 'Live Tracking';
}

function getVehicleSvgPath(vehicleType?: string): string {
  const t = String(vehicleType || '').toLowerCase();
  if (t.includes('bus') || t.includes('sumo') || t.includes('van') || t.includes('bolero')) {
    return 'M -9 -15 L 9 -15 Q 11 -15 11 -12 L 11 12 Q 11 15 9 15 L -9 15 Q -11 15 -11 12 L -11 -12 Q -11 -15 -9 -15 Z M 0 -18 L -4 -14 L 4 -14 Z';
  }
  if (t.includes('scooty') || t.includes('two_wheeler') || t.includes('bike') || t.includes('rickshaw')) {
    return 'M 0 -15 L 8 6 L 0 2 L -8 6 Z';
  }
  return 'M -8 -13 L 8 -13 Q 10 -13 10 -9 L 10 10 Q 10 13 8 13 L -8 13 Q -10 13 -10 10 L -10 -9 Q -10 -13 -8 -13 Z M 0 -17 L -4 -12 L 4 -12 Z';
}

function VehicleIcon({ vehicleType, className = 'w-5 h-5' }: { vehicleType?: string; className?: string }) {
  const t = String(vehicleType || '').toLowerCase();
  if (t.includes('bus')) return <Bus className={className} />;
  if (t.includes('truck') || t.includes('pickup') || t.includes('bolero')) return <Truck className={className} />;
  return <Car className={className} />;
}

/**
 * Rendered INSIDE `<Map>` (Google Maps) to display the smooth 60fps interpolated
 * vehicle marker + origin/destination pins + connecting polyline.
 */
export function LiveTrackingMapLayer({
  tracking,
}: {
  tracking: LiveTrackingPayload | null;
}) {
  const map = useMap();
  const markerRef = useRef<google.maps.Marker | null>(null);
  const originRef = useRef<google.maps.Marker | null>(null);
  const destRef = useRef<google.maps.Marker | null>(null);
  const lineRef = useRef<google.maps.Polyline | null>(null);
  const animatedPosRef = useRef<LatLngPoint | null>(null);
  const animatedHeadingRef = useRef<number>(0);
  const targetRef = useRef<{ pos: LatLngPoint; heading: number } | null>(null);
  const hasFitOnceRef = useRef(false);

  const tel = tracking?.telemetry ?? null;
  const hasTel = Boolean(tel);
  const telLat = tel?.lat ?? null;
  const telLng = tel?.lng ?? null;
  const meta = tracking?.route_meta;
  const originLat = typeof meta?.origin?.lat === 'number' ? meta.origin.lat : null;
  const originLng = typeof meta?.origin?.lng === 'number' ? meta.origin.lng : null;
  const destLat = typeof meta?.destination?.lat === 'number' ? meta.destination.lat : null;
  const destLng = typeof meta?.destination?.lng === 'number' ? meta.destination.lng : null;
  const originLabel = meta?.origin?.label || 'Origin';
  const destLabel = meta?.destination?.label || 'Destination';

  useEffect(() => {
    if (!tel) return;
    const pos = { lat: tel.lat, lng: tel.lng };
    const heading = typeof tel.heading === 'number' ? tel.heading : animatedHeadingRef.current;
    targetRef.current = { pos, heading };
    if (!animatedPosRef.current) {
      animatedPosRef.current = pos;
      animatedHeadingRef.current = heading;
    }
  }, [tel]);

  // Draw origin/dest pins + route line + initial fitBounds
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    originRef.current?.setMap(null);
    destRef.current?.setMap(null);
    lineRef.current?.setMap(null);

    const bounds = new google.maps.LatLngBounds();
    let hasBounds = false;
    const linePts: LatLngPoint[] = [];

    if (originLat !== null && originLng !== null) {
      const originPt = { lat: originLat, lng: originLng };
      originRef.current = new google.maps.Marker({
        position: originPt,
        map,
        title: originLabel,
        zIndex: 910,
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 7,
          fillColor: '#0284c7',
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 2.5,
        },
      });
      bounds.extend(originPt);
      linePts.push(originPt);
      hasBounds = true;
    }
    if (telLat !== null && telLng !== null) {
      bounds.extend({ lat: telLat, lng: telLng });
      hasBounds = true;
    }
    if (destLat !== null && destLng !== null) {
      const destPt = { lat: destLat, lng: destLng };
      destRef.current = new google.maps.Marker({
        position: destPt,
        map,
        title: destLabel,
        zIndex: 910,
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 8,
          fillColor: '#10b981',
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 2.5,
        },
      });
      bounds.extend(destPt);
      linePts.push(destPt);
      hasBounds = true;
    }

    if (linePts.length >= 2) {
      lineRef.current = new google.maps.Polyline({
        path: linePts,
        geodesic: true,
        strokeColor: '#0284c7',
        strokeOpacity: 0.72,
        strokeWeight: 4,
        zIndex: 900,
        map,
      });
    }

    if (hasBounds && !hasFitOnceRef.current) {
      hasFitOnceRef.current = true;
      if (linePts.length >= 2 || (hasTel && (originLat !== null || destLat !== null))) {
        map.fitBounds(bounds, { top: 84, right: 48, bottom: 220, left: 48 });
      } else if (telLat !== null && telLng !== null) {
        map.panTo({ lat: telLat, lng: telLng });
        map.setZoom(15);
      }
    }

    return () => {
      originRef.current?.setMap(null);
      destRef.current?.setMap(null);
      lineRef.current?.setMap(null);
    };
  }, [map, originLat, originLng, destLat, destLng, telLat, telLng, hasTel, originLabel, destLabel]);

  // 60fps interpolated vehicle marker
  useEffect(() => {
    if (!map || !hasTel || telLat === null || telLng === null || typeof google === 'undefined' || !google.maps) return;
    const svgPath = getVehicleSvgPath(meta?.vehicle_type);

    const marker = new google.maps.Marker({
      position: animatedPosRef.current || { lat: telLat, lng: telLng },
      map,
      title: meta?.vehicle_label || 'Live Vehicle',
      zIndex: 990,
      optimized: false,
      icon: {
        path: svgPath,
        fillColor: '#10b981',
        fillOpacity: 1,
        strokeColor: '#ffffff',
        strokeWeight: 2,
        scale: 1.15,
        rotation: animatedHeadingRef.current,
        anchor: new google.maps.Point(0, 0),
      },
    });
    markerRef.current = marker;

    let rafId = 0;
    const animate = () => {
      const target = targetRef.current;
      if (target && animatedPosRef.current) {
        const dist = haversineDistanceMeters(animatedPosRef.current, target.pos);
        const nextPos = dist < 0.3 ? target.pos : lerpLatLng(animatedPosRef.current, target.pos, 0.14);
        const nextHeading = lerpHeadingDegrees(animatedHeadingRef.current, target.heading, 0.18);
        animatedPosRef.current = nextPos;
        animatedHeadingRef.current = nextHeading;
        marker.setPosition(nextPos);
        marker.setIcon({
          path: svgPath,
          fillColor: '#10b981',
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 2,
          scale: 1.15,
          rotation: nextHeading,
          anchor: new google.maps.Point(0, 0),
        });
      }
      rafId = window.requestAnimationFrame(animate);
    };
    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      marker.setMap(null);
      markerRef.current = null;
    };
  }, [map, hasTel, telLat, telLng, meta?.vehicle_type, meta?.vehicle_label]);

  return null;
}

export interface LiveTrackingOverlayProps {
  entityType: LiveTrackingEntityType;
  entityId?: string | null;
  shareToken?: string | null;
  onDataChange?: (data: LiveTrackingPayload | null) => void;
  onClose?: () => void;
  /** Optional compact embedded mode for /track page */
  embedded?: boolean;
}

/**
 * v42c — Uber-Style Floating Live Vehicle / Delivery Tracker Overlay.
 * Subscribes to Supabase Realtime on `public.live_trip_telemetry` (+ 15s fallback poll),
 * renders floating status card with ETA, stale-signal hill-network warning,
 * ordered waypoint stop strip (for Buses), 1-tap Share Live ETA, and privacy end-state.
 */
export function LiveTrackingOverlay({
  entityType,
  entityId,
  shareToken,
  onDataChange,
  onClose,
  embedded = false,
}: LiveTrackingOverlayProps) {
  const [data, setData] = useState<LiveTrackingPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [sharingBusy, setSharingBusy] = useState(false);

  const onDataChangeRef = useRef(onDataChange);
  useEffect(() => {
    onDataChangeRef.current = onDataChange;
  }, [onDataChange]);

  const fetchTracking = useCallback(async () => {
    try {
      const { data: res, error } = await supabase.rpc('get_live_trip_tracking', {
        p_entity_type: entityType,
        p_entity_id: entityId || null,
        p_share_token: shareToken || null,
      });

      if (error) {
        setErrorMsg(
          error.code === '42501'
            ? 'You do not have permission to view this live trip.'
            : error.message || 'Unable to load live tracking.'
        );
        setData(null);
        onDataChangeRef.current?.(null);
        return;
      }

      const payload = res as LiveTrackingPayload;
      if (!payload?.ok && !payload?.ended) {
        setErrorMsg(
          payload?.error === 'invalid_share_token'
            ? 'This tracking link is invalid.'
            : payload?.error === 'share_token_expired'
              ? 'This tracking link has expired for privacy.'
              : payload?.error === 'not_found'
                ? 'Trip not found.'
                : 'Live tracking is currently unavailable.'
        );
      } else {
        setErrorMsg(null);
      }
      setData(payload);
      onDataChangeRef.current?.(payload);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setLoading(false);
    }
  }, [entityType, entityId, shareToken]);

  useEffect(() => {
    setLoading(true);
    void fetchTracking();
    const interval = window.setInterval(() => {
      void fetchTracking();
    }, 15_000);

    // Realtime subscription only when tracking by authenticated entityId
    let channel: ReturnType<typeof supabase.channel> | null = null;
    if (entityId && !shareToken) {
      channel = supabase
        .channel(`live_track_${entityType}_${entityId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'live_trip_telemetry',
            filter: `entity_id=eq.${entityId}`,
          },
          () => {
            void fetchTracking();
          }
        )
        .subscribe();
    }

    return () => {
      window.clearInterval(interval);
      if (channel) {
          void supabase.removeChannel(channel);
      }
    };
  }, [fetchTracking, entityType, entityId, shareToken]);

  const handleCopyShareLink = useCallback(async () => {
    if (!entityId || entityType !== 'pnd_delivery') return;
    setSharingBusy(true);
    try {
      const { data: res, error } = await supabase.rpc('issue_delivery_tracking_share_token', {
        p_order_id: entityId,
        p_ttl_hours: 12,
      });
      if (error || !res?.token) return;
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const url = `${origin}/track?t=${encodeURIComponent(String(res.token))}`;
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      }
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2600);
    } finally {
      setSharingBusy(false);
    }
  }, [entityId, entityType]);

  const tel = data?.telemetry ?? null;
  const meta = data?.route_meta;
  const isStale =
    typeof data?.stale_seconds === 'number' &&
    data.stale_seconds > LIVE_NAV_CONSTANTS.STALE_SIGNAL_SECONDS;
  const waypoints = useMemo(
    () => (Array.isArray(meta?.waypoints) ? meta.waypoints : []),
    [meta]
  );
  const nextStopName = tel?.next_stop_name ?? null;
  const activeStopIndex = useMemo(() => {
    if (!nextStopName || waypoints.length === 0) return -1;
    const needle = nextStopName.toLowerCase();
    return waypoints.findIndex((wp) => wp.name.toLowerCase().includes(needle));
  }, [nextStopName, waypoints]);

  const containerCls = embedded
    ? 'pointer-events-auto w-full max-w-[540px] mx-auto'
    : 'pointer-events-auto fixed bottom-3 left-1/2 -translate-x-1/2 z-[72] w-[min(94vw,520px)] max-w-full';

  return (
    <motion.div
      initial={{ y: 28, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 28, opacity: 0 }}
      transition={{ duration: 0.24 }}
      data-testid="live-tracking-overlay"
      className={containerCls}
    >
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 text-[var(--ps-text)] shadow-2xl backdrop-blur-md p-3.5 sm:p-4 space-y-3 overflow-hidden">
        {/* Top Row: Title, Live Pulse, Close */}
        <div className="flex items-start justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent-soft)] border border-[var(--ps-border)] text-[var(--ps-accent)]">
              <VehicleIcon vehicleType={meta?.vehicle_type} className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                {data?.is_live && !data.ended ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent-soft)] border border-[var(--ps-border)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent)]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--ps-accent)] animate-pulse" />
                    Live
                  </span>
                ) : data?.ended ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                    <ShieldCheck className="w-3 h-3" />
                    Ended
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/40 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                    <Radio className="w-3 h-3" />
                    Waiting for GPS
                  </span>
                )}
                <span className="text-[11px] font-bold text-[var(--ps-text-muted)] truncate">
                  {meta?.vehicle_label || 'Vehicle'}
                </span>
              </div>
              <h3 className="text-sm font-extrabold truncate mt-0.5">
                {meta?.label || (loading ? 'Loading live trip…' : 'Live Trip')}
              </h3>
            </div>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close live tracker"
              data-testid="live-track-close-btn"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Loading skeleton */}
        {loading && (
          <div className="space-y-2 py-1">
            <div className="h-4 w-2/3 rounded dd-shimmer bg-[var(--ps-surface-alt)]" />
            <div className="h-10 w-full rounded-xl dd-shimmer bg-[var(--ps-surface-alt)]" />
          </div>
        )}

        {/* Privacy Ended State */}
        {!loading && data?.ended && (
          <div
            data-testid="live-track-ended-state"
            className="flex items-start gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3 text-xs"
          >
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-extrabold">Trip Completed — Live Location Ended for Privacy</p>
              <p className="text-[var(--ps-text-muted)] mt-0.5">
                Driver coordinates are cleared immediately when a trip finishes or is cancelled.
              </p>
            </div>
          </div>
        )}

        {/* Error state */}
        {!loading && errorMsg && !data?.ended && (
          <div
            data-testid="live-track-error"
            className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="font-semibold">{errorMsg}</p>
          </div>
        )}

        {/* Active Live Metrics */}
        {!loading && data?.ok && !data.ended && (
          <>
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p
                  data-testid="live-track-stage-pill"
                  className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300 truncate"
                >
                  {getStageBadge(tel?.active_stage || meta?.stage, tel?.next_stop_name)}
                </p>
                <p className="text-[11px] text-[var(--ps-text-muted)] truncate mt-0.5">
                  {meta?.operator_label || 'Operator'}
                  {tel ? ` · Updated ${formatStaleAge(data.stale_seconds)}` : ' · Signal will appear once driver starts moving'}
                </p>
              </div>
              <div className="text-right shrink-0">
                <div className="flex items-center justify-end gap-1 text-base font-black tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>{tel?.eta_mins != null ? `${tel.eta_mins} min` : '—'}</span>
                </div>
                <div className="text-[11px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                  {tel?.distance_remaining_km != null
                    ? formatDistanceShort(Number(tel.distance_remaining_km) * 1000)
                    : meta?.distance_km != null
                      ? `${meta.distance_km} km`
                      : ''}
                </div>
              </div>
            </div>

            {/* Stale hill-network warning */}
            {tel && isStale && (
              <div
                data-testid="live-track-stale-banner"
                className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-800 dark:text-amber-200"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Last seen {formatStaleAge(data.stale_seconds)} — patchy hill network. Position updates automatically when signal returns.
                </span>
              </div>
            )}

            {/* Ordered Waypoint Stop Progress Strip (Intercity Buses / Sumos) */}
            {waypoints.length > 0 && (
              <div
                data-testid="live-track-waypoint-strip"
                className="space-y-1.5"
              >
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Route Stops
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  {waypoints.map((wp, idx) => {
                    const isNext = activeStopIndex === idx;
                    const isPassed = activeStopIndex > 0 && idx < activeStopIndex;
                    return (
                      <React.Fragment key={`${wp.name}-${idx}`}>
                        <div
                          className={`shrink-0 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold whitespace-nowrap ${
                            isNext
                              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : isPassed
                                ? 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] opacity-70 line-through'
                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                          }`}
                        >
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span>{wp.name}</span>
                        </div>
                        {idx < waypoints.length - 1 && (
                          <span className="h-0.5 w-3 shrink-0 bg-[var(--ps-border)]" aria-hidden="true" />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Action Row */}
            <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
              <div className="flex items-center gap-2">
                {entityType === 'pnd_delivery' && entityId && !shareToken && (
                  <button
                    type="button"
                    disabled={sharingBusy}
                    onClick={handleCopyShareLink}
                    data-testid="live-track-share-btn"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] hover:bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] transition-colors"
                  >
                    {shareCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Link Copied</span>
                      </>
                    ) : (
                      <>
                        {sharingBusy ? <Copy className="w-3.5 h-3.5 animate-pulse" /> : <Share2 className="w-3.5 h-3.5" />}
                        <span>Share Live ETA</span>
                      </>
                    )}
                  </button>
                )}
                {!embedded && !shareToken && (
                  <Link
                    href="/explore?tab=activity"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] hover:bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] transition-colors"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>Pass / OTP Card</span>
                  </Link>
                )}
              </div>
              {tel && (
                <span className="text-[10px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
                  {tel.speed_kmh != null ? `${Math.round(tel.speed_kmh)} km/h` : ''}
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </motion.div>
  );
}
