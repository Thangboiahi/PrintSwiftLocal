'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useMap, useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Car,
  Compass,
  CornerUpLeft,
  CornerUpRight,
  ExternalLink,
  Flag,
  Footprints,
  List,
  LocateFixed,
  Navigation,
  RefreshCw,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { buildGoogleMapsDirectionsUrl } from '@/lib/map/directions';
import {
  buildStepsFromPath,
  computeBearingDegrees,
  estimateEtaSeconds,
  formatArrivalClock,
  formatDistanceShort,
  formatDurationShort,
  haversineDistanceMeters,
  lerpHeadingDegrees,
  lerpLatLng,
  LIVE_NAV_CONSTANTS,
  projectPointOntoPolyline,
  speakNavigationCue,
  type ActiveNavigationSession,
  type ManeuverKind,
  type NavigationTravelMode,
} from '@/lib/map/live-navigation';
import { buildLamkaRoadRoutePath } from '@/components/discovery/RouteRenderer';
import { useModalLock } from '@/hooks/useModalLock';
import type { LatLngPoint } from '@/lib/types';

function ManeuverIcon({
  kind,
  className = 'w-7 h-7',
}: {
  kind: ManeuverKind;
  className?: string;
}) {
  switch (kind) {
    case 'turn_left':
    case 'sharp_left':
      return <CornerUpLeft className={className} />;
    case 'slight_left':
      return <ArrowLeft className={`${className} rotate-45`} />;
    case 'turn_right':
    case 'sharp_right':
      return <CornerUpRight className={className} />;
    case 'slight_right':
      return <ArrowRight className={`${className} -rotate-45`} />;
    case 'u_turn':
      return <RotateCcw className={className} />;
    case 'arrive':
      return <Flag className={className} />;
    default:
      return <ArrowUp className={className} />;
  }
}

export interface LiveNavTelemetrySnapshot {
  lat: number;
  lng: number;
  heading: number | null;
  speedKmh: number | null;
  accuracyM: number | null;
  etaMins: number | null;
  distanceRemainingKm: number | null;
}

/**
 * Rendered INSIDE `<Map>` (Google Maps) during active turn-by-turn navigation.
 * Manages:
 *   - Route polyline (outer casing + crisp sky-blue inner line)
 *   - Destination arrival pin
 *   - 60fps interpolated directional chevron navigation puck + accuracy halo
 *   - Auto-follow camera + Heading-Up rotation + user pan detection
 *   - Throttled off-route recalculation via Routes API (with offline Lamka fallback)
 */
export function LiveNavigationMapLayer({
  session,
  livePosition,
  liveHeading,
  accuracyMeters,
  followMode,
  headingUp,
  onUserPanAway,
  onSessionUpdate,
  onRerouteStateChange,
}: {
  session: ActiveNavigationSession;
  livePosition: LatLngPoint;
  liveHeading: number;
  accuracyMeters: number | null;
  followMode: boolean;
  headingUp: boolean;
  onUserPanAway: () => void;
  onSessionUpdate: (next: ActiveNavigationSession) => void;
  onRerouteStateChange: (recalculating: boolean) => void;
}) {
  const map = useMap();
  const routesLibrary = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const destMarkerRef = useRef<google.maps.Marker | null>(null);
  const puckMarkerRef = useRef<google.maps.Marker | null>(null);
  const haloCircleRef = useRef<google.maps.Circle | null>(null);
  const animatedPosRef = useRef<LatLngPoint>(livePosition);
  const animatedHeadingRef = useRef<number>(liveHeading);
  const targetPosRef = useRef<LatLngPoint>(livePosition);
  const targetHeadingRef = useRef<number>(liveHeading);
  const lastRerouteAtRef = useRef<number>(0);
  const isProgrammaticPanRef = useRef(false);
  const sessionRef = useRef(session);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    targetPosRef.current = livePosition;
  }, [livePosition]);

  useEffect(() => {
    targetHeadingRef.current = liveHeading;
  }, [liveHeading]);

  // Draw route polyline + destination marker
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];
    if (destMarkerRef.current) {
      destMarkerRef.current.setMap(null);
      destMarkerRef.current = null;
    }

    const path = session.path.length >= 2 ? session.path : [session.origin, session.destination];
    const casing = new google.maps.Polyline({
      path,
      geodesic: false,
      strokeColor: '#0c4a6e',
      strokeOpacity: 0.9,
      strokeWeight: 10,
      zIndex: 940,
      map,
    });
    const inner = new google.maps.Polyline({
      path,
      geodesic: false,
      strokeColor: '#0ea5e9',
      strokeOpacity: 1,
      strokeWeight: 6,
      zIndex: 950,
      map,
    });
    polylinesRef.current = [casing, inner];

    destMarkerRef.current = new google.maps.Marker({
      position: session.destination,
      map,
      title: session.destinationTitle,
      zIndex: 960,
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        scale: 9,
        fillColor: '#10b981',
        fillOpacity: 1,
        strokeColor: '#ffffff',
        strokeWeight: 3,
      },
    });

    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      if (destMarkerRef.current) {
        destMarkerRef.current.setMap(null);
        destMarkerRef.current = null;
      }
    };
  }, [map, session.path, session.origin, session.destination, session.destinationTitle]);

  // Detect user manual pan/drag to pause follow mode (shows Recenter pill)
  useEffect(() => {
    if (!map) return;
    const listener = map.addListener('dragstart', () => {
      if (!isProgrammaticPanRef.current) {
        onUserPanAway();
      }
    });
    return () => {
      listener.remove();
    };
  }, [map, onUserPanAway]);

  // 60fps interpolated directional chevron puck + accuracy halo
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    const chevronPath = 'M 0 -14 L 10 10 L 0 4 L -10 10 Z';
    const puck = new google.maps.Marker({
      position: animatedPosRef.current,
      map,
      zIndex: 1000,
      optimized: false,
      icon: {
        path: chevronPath,
        fillColor: '#0284c7',
        fillOpacity: 1,
        strokeColor: '#ffffff',
        strokeWeight: 2.5,
        scale: 1.15,
        rotation: animatedHeadingRef.current,
        anchor: new google.maps.Point(0, 0),
      },
    });
    puckMarkerRef.current = puck;

    const halo = new google.maps.Circle({
      center: animatedPosRef.current,
      radius: Math.max(12, Math.min(accuracyMeters ?? 22, 120)),
      map,
      fillColor: '#0ea5e9',
      fillOpacity: 0.16,
      strokeColor: '#0ea5e9',
      strokeOpacity: 0.45,
      strokeWeight: 1,
      clickable: false,
      zIndex: 930,
    });
    haloCircleRef.current = halo;

    let rafId = 0;
    const tick = () => {
      const cur = animatedPosRef.current;
      const tgt = targetPosRef.current;
      const dist = haversineDistanceMeters(cur, tgt);
      const nextPos = dist < 0.35 ? tgt : lerpLatLng(cur, tgt, 0.18);
      const nextHeading = lerpHeadingDegrees(
        animatedHeadingRef.current,
        targetHeadingRef.current,
        0.2
      );
      animatedPosRef.current = nextPos;
      animatedHeadingRef.current = nextHeading;

      puck.setPosition(nextPos);
      puck.setIcon({
        path: chevronPath,
        fillColor: '#0284c7',
        fillOpacity: 1,
        strokeColor: '#ffffff',
        strokeWeight: 2.5,
        scale: 1.15,
        rotation: nextHeading,
        anchor: new google.maps.Point(0, 0),
      });
      halo.setCenter(nextPos);

      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      puck.setMap(null);
      halo.setMap(null);
      puckMarkerRef.current = null;
      haloCircleRef.current = null;
    };
  }, [map, accuracyMeters]);

  // Smooth camera follow + Heading-Up mode
  useEffect(() => {
    if (!map || !followMode) return;
    isProgrammaticPanRef.current = true;
    map.panTo(livePosition);
    if ((map.getZoom() ?? 14) < 16) {
      map.setZoom(17);
    }
    try {
      if (headingUp && typeof map.setHeading === 'function') {
        map.setHeading(liveHeading);
      } else if (!headingUp && typeof map.setHeading === 'function') {
        map.setHeading(0);
      }
      if (typeof map.setTilt === 'function') {
        map.setTilt(headingUp ? 35 : 0);
      }
    } catch {
      // Raster/fallback maps ignore heading/tilt safely
    }
    const timer = window.setTimeout(() => {
      isProgrammaticPanRef.current = false;
    }, 180);
    return () => window.clearTimeout(timer);
  }, [map, livePosition, liveHeading, followMode, headingUp]);

  // Throttled off-route auto-reroute (> 60m, min 25s cooldown)
  useEffect(() => {
    const s = sessionRef.current;
    if (s.path.length < 2) return;
    const proj = projectPointOntoPolyline(livePosition, s.path);
    const now = Date.now();
    if (
      proj.distanceMeters <= LIVE_NAV_CONSTANTS.OFF_ROUTE_THRESHOLD_M ||
      now - lastRerouteAtRef.current < LIVE_NAV_CONSTANTS.REROUTE_COOLDOWN_MS
    ) {
      return;
    }

    lastRerouteAtRef.current = now;
    let cancelled = false;
    onRerouteStateChange(true);

    const recompute = async () => {
      let nextPath = buildLamkaRoadRoutePath(livePosition, s.destination);
      let totalMeters = nextPath.reduce(
        (acc, pt, i) => (i === 0 ? 0 : acc + haversineDistanceMeters(nextPath[i - 1], pt)),
        0
      );
      let totalSecs = estimateEtaSeconds(totalMeters, s.travelMode);

      try {
        const modernLib = routesLibrary as unknown as {
          Route?: {
            computeRoutes?: (req: {
              origin: google.maps.LatLngLiteral;
              destination: google.maps.LatLngLiteral;
              travelMode: string;
              fields: string[];
            }) => Promise<{
              routes?: Array<{
                path?: Array<google.maps.LatLng | google.maps.LatLngLiteral>;
                distanceMeters?: number;
                durationMillis?: number;
              }>;
            }>;
          };
        } | null;

        if (modernLib?.Route?.computeRoutes) {
          const resp = await modernLib.Route.computeRoutes({
            origin: livePosition,
            destination: s.destination,
            travelMode: s.travelMode,
            fields: ['path', 'distanceMeters', 'durationMillis'],
          });
          const primary = resp?.routes?.[0];
          if (primary?.path && primary.path.length >= 2) {
            nextPath = primary.path.map((pt) => {
              const obj = pt as google.maps.LatLng;
              return typeof obj.lat === 'function'
                ? { lat: obj.lat(), lng: obj.lng() }
                : (pt as google.maps.LatLngLiteral);
            });
            if (typeof primary.distanceMeters === 'number' && primary.distanceMeters > 0) {
              totalMeters = primary.distanceMeters;
            }
            if (typeof primary.durationMillis === 'number' && primary.durationMillis > 0) {
              totalSecs = Math.round(primary.durationMillis / 1000);
            }
          }
        }
      } catch {
        // Offline Lamka road fallback already computed
      }

      if (cancelled) return;
      const steps = buildStepsFromPath(nextPath, s.destinationTitle);
      onSessionUpdate({
        ...s,
        origin: livePosition,
        path: nextPath,
        steps,
        totalDistanceMeters: totalMeters,
        totalDurationSeconds: totalSecs,
      });
      onRerouteStateChange(false);
    };

    void recompute();
    return () => {
      cancelled = true;
    };
  }, [livePosition, routesLibrary, onSessionUpdate, onRerouteStateChange]);

  return null;
}

export interface LiveNavigationHudProps {
  session: ActiveNavigationSession;
  livePosition: LatLngPoint;
  liveHeading: number;
  liveSpeedKmh: number | null;
  followMode: boolean;
  headingUp: boolean;
  recalculating: boolean;
  gpsWarning: string | null;
  onRecenter: () => void;
  onToggleHeadingUp: () => void;
  onChangeTravelMode: (mode: NavigationTravelMode) => void;
  onExit: () => void;
  onTelemetrySnapshot?: (snap: LiveNavTelemetrySnapshot) => void;
}

/**
 * v42c — Google Maps-Grade Live Navigation HUD Overlay.
 * Floating translucent backdrop-blur cards with zero center-screen blocking,
 * 44px+ touch targets, Screen Wake Lock, voice turn cues, and 0px overflow on 390×844.
 */
export function LiveNavigationHud({
  session,
  livePosition,
  liveHeading,
  liveSpeedKmh,
  followMode,
  headingUp,
  recalculating,
  gpsWarning,
  onRecenter,
  onToggleHeadingUp,
  onChangeTravelMode,
  onExit,
  onTelemetrySnapshot,
}: LiveNavigationHudProps) {
  const [muted, setMuted] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const lastSpokenStepRef = useRef<string | null>(null);

  useModalLock(stepsOpen);

  // Close steps drawer on Escape
  useEffect(() => {
    if (!stepsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStepsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stepsOpen]);

  // Screen Wake Lock while actively navigating (graceful no-op if unsupported)
  useEffect(() => {
    let sentinel: { release?: () => Promise<void> } | null = null;
    let released = false;
    const requestWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (nav.wakeLock && typeof nav.wakeLock.request === 'function') {
          const lock = await nav.wakeLock.request('screen');
          if (released) {
            await lock.release();
          } else {
            sentinel = lock;
          }
        }
      } catch {
        // Ignore on headless/unsupported browsers
      }
    };
    void requestWakeLock();
    return () => {
      released = true;
      if (sentinel?.release) {
        void sentinel.release().catch(() => undefined);
      }
    };
  }, []);

  // Compute live distance remaining, ETA, and step progression
  const metrics = useMemo(() => {
    const proj = projectPointOntoPolyline(livePosition, session.path);
    const distToDest = haversineDistanceMeters(livePosition, session.destination);
    const arrived = distToDest <= LIVE_NAV_CONSTANTS.ARRIVAL_RADIUS_M;
    const isOffInitialPath = proj.distanceMeters > LIVE_NAV_CONSTANTS.OFF_ROUTE_THRESHOLD_M;
    const remainingMeters = arrived
      ? 0
      : session.path.length >= 2 && !isOffInitialPath
        ? Math.max(distToDest * 0.85, proj.remainingMeters)
        : distToDest;
    const remainingSeconds = arrived
      ? 0
      : estimateEtaSeconds(remainingMeters, session.travelMode, liveSpeedKmh);
    const curStep = session.steps[activeStepIdx] || session.steps[session.steps.length - 1];
    const nextStep = session.steps[activeStepIdx + 1] || null;
    const distToStepEnd = curStep
      ? haversineDistanceMeters(livePosition, curStep.endLocation)
      : remainingMeters;
    return {
      arrived,
      remainingMeters,
      remainingSeconds,
      distToStepEnd,
      curStep,
      nextStep,
      offRouteMeters: proj.distanceMeters,
    };
  }, [livePosition, session, liveSpeedKmh, activeStepIdx]);

  // Advance maneuver step automatically within 35m of step endpoint
  useEffect(() => {
    if (metrics.arrived) {
      const lastIdx = Math.max(0, session.steps.length - 1);
      if (activeStepIdx !== lastIdx) setActiveStepIdx(lastIdx);
      return;
    }
    const cur = session.steps[activeStepIdx];
    if (!cur || activeStepIdx >= session.steps.length - 1) return;
    const dist = haversineDistanceMeters(livePosition, cur.endLocation);
    if (dist <= LIVE_NAV_CONSTANTS.STEP_ADVANCE_RADIUS_M) {
      setActiveStepIdx((prev) => Math.min(session.steps.length - 1, prev + 1));
    }
  }, [livePosition, session.steps, activeStepIdx, metrics.arrived]);

  // Voice announcement when step changes
  useEffect(() => {
    const step = metrics.curStep;
    if (!step || lastSpokenStepRef.current === step.id) return;
    lastSpokenStepRef.current = step.id;
    const prefix =
      step.maneuver === 'arrive'
        ? ''
        : `In ${formatDistanceShort(metrics.distToStepEnd)}, `;
    speakNavigationCue(`${prefix}${step.instruction}`, muted);
  }, [metrics.curStep, metrics.distToStepEnd, muted]);

  // Notify optional telemetry broadcaster (e.g., Driver Desk)
  useEffect(() => {
    if (!onTelemetrySnapshot) return;
    onTelemetrySnapshot({
      lat: livePosition.lat,
      lng: livePosition.lng,
      heading: Number.isFinite(liveHeading) ? liveHeading : null,
      speedKmh: liveSpeedKmh,
      accuracyM: null,
      etaMins: Math.max(0, Math.round(metrics.remainingSeconds / 60)),
      distanceRemainingKm: Number((metrics.remainingMeters / 1000).toFixed(2)),
    });
  }, [livePosition, liveHeading, liveSpeedKmh, metrics.remainingSeconds, metrics.remainingMeters, onTelemetrySnapshot]);

  const gmapsFallbackUrl = buildGoogleMapsDirectionsUrl({
    lat: session.destination.lat,
    lng: session.destination.lng,
    label: session.destinationTitle,
  });

  const handleMuteToggle = useCallback(() => {
    setMuted((prev) => {
      if (!prev && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // noop
        }
      }
      return !prev;
    });
  }, []);

  const bearingToNext = useMemo(() => {
    if (session.path.length < 2) return 0;
    return Math.round(computeBearingDegrees(livePosition, session.destination));
  }, [livePosition, session.destination, session.path.length]);

  return (
    <div
      data-testid="live-navigation-hud"
      className="pointer-events-none fixed inset-0 z-[72] flex flex-col justify-between p-2.5 sm:p-4 max-w-full overflow-x-hidden"
    >
      {/* Top Floating Maneuver Card */}
      <div className="flex flex-col items-center gap-2 w-full">
        <motion.div
          initial={{ y: -24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -24, opacity: 0 }}
          transition={{ duration: 0.22 }}
          data-testid="live-nav-maneuver-card"
          className="pointer-events-auto w-full max-w-[520px] rounded-2xl border border-black/10 dark:border-white/15 bg-theme-primary text-[hsl(var(--color-primary-foreground))] shadow-2xl backdrop-blur-md px-3.5 py-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-black/10 dark:bg-white/15 border border-current/15">
              <ManeuverIcon
                kind={metrics.arrived ? 'arrive' : metrics.curStep?.maneuver || 'depart'}
                className="w-7 h-7"
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span
                  data-testid="live-nav-step-distance"
                  className="text-xl sm:text-2xl font-black tracking-tight tabular-nums leading-none"
                >
                  {metrics.arrived
                    ? 'Arrived'
                    : formatDistanceShort(metrics.distToStepEnd)}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-85 tabular-nums">
                  {headingUp ? 'Heading Up' : 'North Up'} · {bearingToNext}°
                </span>
              </div>
              <p className="mt-1 text-sm font-bold leading-snug truncate">
                {metrics.arrived
                  ? `You have reached ${session.destinationTitle}`
                  : metrics.curStep?.instruction || `Head toward ${session.destinationTitle}`}
              </p>
            </div>
          </div>

          {!metrics.arrived && metrics.nextStep && (
            <div className="mt-2 pt-2 border-t border-current/15 flex items-center justify-between gap-2 text-[11px] font-semibold opacity-95">
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                <span className="opacity-75">Then:</span>
                <ManeuverIcon kind={metrics.nextStep.maneuver} className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{metrics.nextStep.instruction}</span>
              </span>
              {session.pndOrderId && (
                <Link
                  href="/workspace/driver"
                  className="shrink-0 inline-flex items-center gap-1 rounded-full bg-black/15 dark:bg-white/20 hover:opacity-90 px-2.5 py-0.5 text-[10px] font-bold transition-opacity"
                >
                  <span>Driver Desk</span>
                </Link>
              )}
            </div>
          )}
        </motion.div>

        <AnimatePresence>
          {recalculating && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              data-testid="live-nav-recalculating-pill"
              className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 px-3.5 py-1.5 text-xs font-bold text-[var(--ps-text)] shadow-lg backdrop-blur-md"
            >
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-theme-primary" />
              <span>Recalculating route…</span>
            </motion.div>
          )}
          {gpsWarning && !recalculating && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 px-3 py-1 text-[11px] font-semibold text-[var(--ps-text)] shadow-lg backdrop-blur-md"
            >
              <Navigation className="w-3 h-3 text-theme-primary" />
              <span>{gpsWarning}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Right Floating Quick Controls (zero center-map blocking) */}
      <div className="pointer-events-none flex justify-end items-center my-auto w-full pr-0.5">
        <div className="pointer-events-auto flex flex-col gap-2">
          <button
            type="button"
            onClick={onToggleHeadingUp}
            aria-label={headingUp ? 'Switch to North-Up map' : 'Switch to Heading-Up map'}
            data-testid="live-nav-heading-btn"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/92 text-[var(--ps-text)] shadow-lg backdrop-blur-md hover:bg-[var(--ps-surface-alt)] transition-colors"
            title={headingUp ? 'Heading-Up (tap for North-Up)' : 'North-Up (tap for Heading-Up)'}
          >
            <Compass className={`w-5 h-5 ${headingUp ? 'text-sky-600 dark:text-sky-400' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleMuteToggle}
            aria-label={muted ? 'Unmute voice guidance' : 'Mute voice guidance'}
            data-testid="live-nav-mute-btn"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/92 text-[var(--ps-text)] shadow-lg backdrop-blur-md hover:bg-[var(--ps-surface-alt)] transition-colors"
            title={muted ? 'Voice muted' : 'Voice guidance on'}
          >
            {muted ? <VolumeX className="w-5 h-5 text-[var(--ps-text-muted)]" /> : <Volume2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />}
          </button>

          <button
            type="button"
            onClick={() => setStepsOpen(true)}
            aria-label="Show route steps"
            data-testid="live-nav-steps-btn"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/92 text-[var(--ps-text)] shadow-lg backdrop-blur-md hover:bg-[var(--ps-surface-alt)] transition-colors"
            title="Turn-by-turn steps"
          >
            <List className="w-5 h-5" />
          </button>

          {!followMode && (
            <button
              type="button"
              onClick={onRecenter}
              aria-label="Recenter on my location"
              data-testid="live-nav-recenter-btn"
              className="flex h-11 items-center justify-center gap-1.5 rounded-full border border-sky-500/50 bg-sky-600 px-3 text-white shadow-xl hover:bg-sky-500 transition-colors text-xs font-bold"
            >
              <LocateFixed className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Recenter</span>
            </button>
          )}
        </div>
      </div>

      {/* Bottom Compact Navigation Bar */}
      <motion.div
        initial={{ y: 24, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 24, opacity: 0 }}
        transition={{ duration: 0.22 }}
        data-testid="live-nav-bottom-bar"
        className="pointer-events-auto mx-auto w-full max-w-[560px] rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 text-[var(--ps-text)] shadow-2xl backdrop-blur-md p-3"
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2 flex-wrap">
              <span
                data-testid="live-nav-eta-mins"
                className="text-lg sm:text-xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums leading-none"
              >
                {metrics.arrived ? '0 min' : formatDurationShort(metrics.remainingSeconds)}
              </span>
              <span
                data-testid="live-nav-remaining-dist"
                className="text-xs font-bold text-[var(--ps-text-muted)] tabular-nums"
              >
                {formatDistanceShort(metrics.remainingMeters)}
              </span>
              {!metrics.arrived && (
                <span className="text-xs font-semibold text-[var(--ps-text-muted)] tabular-nums">
                  · Arrive {formatArrivalClock(metrics.remainingSeconds)}
                </span>
              )}
            </div>
            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)] min-w-0">
              <span className="truncate font-medium">{session.destinationTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onExit}
              data-testid="live-nav-exit-btn"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 px-4 text-xs font-extrabold text-white shadow-sm transition-colors"
            >
              <X className="w-4 h-4 shrink-0" />
              <span>Exit</span>
            </button>
          </div>
        </div>

        {/* Compact Travel Mode + Google Maps fallback strip */}
        <div className="mt-2.5 pt-2 border-t border-[var(--ps-border)] flex items-center justify-between gap-2 flex-wrap">
          <div className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-0.5">
            <button
              type="button"
              onClick={() => onChangeTravelMode('DRIVING')}
              data-testid="live-nav-mode-drive"
              className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition-colors ${
                session.travelMode === 'DRIVING'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-xs'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <Car className="w-3.5 h-3.5 shrink-0" />
              <span>Drive / 2W</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeTravelMode('WALKING')}
              data-testid="live-nav-mode-walk"
              className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition-colors ${
                session.travelMode === 'WALKING'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-xs'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <Footprints className="w-3.5 h-3.5 shrink-0" />
              <span>Walk</span>
            </button>
          </div>

          <a
            href={gmapsFallbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="live-nav-gmaps-fallback"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] hover:bg-[var(--ps-surface)] px-3 text-[11px] font-bold text-[var(--ps-text)] transition-colors whitespace-nowrap"
          >
            <span>Google Maps</span>
            <ExternalLink className="w-3 h-3 shrink-0" />
          </a>
        </div>
      </motion.div>

      {/* Steps List Drawer */}
      <AnimatePresence>
        {stepsOpen && (
          <div className="pointer-events-auto fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4">
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              role="dialog"
              aria-modal="true"
              aria-label="Turn-by-turn directions"
              className="w-full max-w-[480px] max-h-[75vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--ps-border)]">
                <div>
                  <h3 className="text-sm font-extrabold">Route Steps</h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)] truncate max-w-[280px]">
                    {session.destinationTitle}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStepsOpen(false)}
                  aria-label="Close steps list"
                  className="flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--ps-surface-alt)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-[var(--ps-border)] px-4 py-2">
                {session.steps.map((step, idx) => {
                  const isCurrent = idx === activeStepIdx;
                  return (
                    <div
                      key={step.id}
                      className={`flex items-start gap-3 py-3 ${
                        isCurrent ? 'text-emerald-700 dark:text-emerald-400' : ''
                      }`}
                    >
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                          isCurrent
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-300'
                            : 'bg-[var(--ps-surface-alt)] border-[var(--ps-border)] text-[var(--ps-text-muted)]'
                        }`}
                      >
                        <ManeuverIcon kind={step.maneuver} className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold leading-snug">{step.instruction}</p>
                        <p className="text-xs text-[var(--ps-text-muted)] tabular-nums mt-0.5">
                          {step.maneuver === 'arrive'
                            ? 'Destination'
                            : formatDistanceShort(step.distanceMeters)}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
