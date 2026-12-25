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
  Layers,
  List,
  LocateFixed,
  Map as MapIcon,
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

export type NavigationCameraMode = 'follow_heading' | 'overview' | 'free_camera';

function ManeuverIcon({
  kind,
  className = 'w-6 h-6',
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
 * Implements the v42f 3-Mode Camera Controller:
 *   - follow_heading: lower-third forward look-ahead, zoom ~18, tilt 45, native Vector auto-rotate
 *   - overview: North-Up fitBounds framing remaining route + user puck + destination pin
 *   - free_camera: yields instantly to user drag/zoom without fighting touch gestures
 */
export function LiveNavigationMapLayer({
  session,
  livePosition,
  liveHeading,
  accuracyMeters,
  cameraMode,
  onUserPanAway,
  onSessionUpdate,
  onRerouteStateChange,
  onVectorRotateSupportChange,
}: {
  session: ActiveNavigationSession;
  livePosition: LatLngPoint;
  liveHeading: number;
  accuracyMeters: number | null;
  cameraMode: NavigationCameraMode;
  onUserPanAway: () => void;
  onSessionUpdate: (next: ActiveNavigationSession) => void;
  onRerouteStateChange: (recalculating: boolean) => void;
  onVectorRotateSupportChange?: (supported: boolean) => void;
}) {
  const map = useMap();
  const routesLibrary = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const destMarkerRef = useRef<google.maps.Marker | null>(null);
  const puckMarkerRef = useRef<google.maps.Marker | null>(null);
  const haloCircleRef = useRef<google.maps.Circle | null>(null);
  const ringMarkerRef = useRef<google.maps.Marker | null>(null);
  const animatedPosRef = useRef<LatLngPoint>(livePosition);
  const animatedHeadingRef = useRef<number>(liveHeading);
  const targetPosRef = useRef<LatLngPoint>(livePosition);
  const targetHeadingRef = useRef<number>(liveHeading);
  const lastRerouteAtRef = useRef<number>(0);
  const isProgrammaticPanRef = useRef(false);
  const sessionRef = useRef(session);
  const cameraModeRef = useRef<NavigationCameraMode>(cameraMode);
  const lastOverviewKeyRef = useRef<string>('');

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    cameraModeRef.current = cameraMode;
  }, [cameraMode]);

  // Road-snap puck when GPS is within 20m of the active polyline
  const snappedPosition = useMemo<LatLngPoint>(() => {
    if (session.path.length >= 2) {
      const proj = projectPointOntoPolyline(livePosition, session.path);
      if (proj.distanceMeters <= 20 && proj.projected) {
        return proj.projected;
      }
    }
    return livePosition;
  }, [livePosition, session.path]);

  useEffect(() => {
    targetPosRef.current = snappedPosition;
  }, [snappedPosition]);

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
      strokeOpacity: 0.92,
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

  // Detect user manual drag/zoom gestures to disengage camera lock cleanly
  useEffect(() => {
    if (!map) return;
    const dragListener = map.addListener('dragstart', () => {
      if (!isProgrammaticPanRef.current) {
        onUserPanAway();
      }
    });
    const zoomListener = map.addListener('zoom_changed', () => {
      if (!isProgrammaticPanRef.current && cameraModeRef.current === 'follow_heading') {
        onUserPanAway();
      }
    });
    return () => {
      dragListener.remove();
      zoomListener.remove();
    };
  }, [map, onUserPanAway]);

  // 60fps interpolated circular badge + directional navigation arrow + accuracy halo
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    const chevronPath = 'M 0 -10 L 7 7 L 0 3 L -7 7 Z';
    const ringMarker = new google.maps.Marker({
      position: animatedPosRef.current,
      map,
      zIndex: 995,
      clickable: false,
      optimized: false,
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        scale: 15,
        fillColor: '#ffffff',
        fillOpacity: 1,
        strokeColor: '#0284c7',
        strokeWeight: 3,
      },
    });
    ringMarkerRef.current = ringMarker;

    const puck = new google.maps.Marker({
      position: animatedPosRef.current,
      map,
      zIndex: 1000,
      clickable: false,
      optimized: false,
      icon: {
        path: chevronPath,
        fillColor: '#0284c7',
        fillOpacity: 1,
        strokeColor: '#0284c7',
        strokeWeight: 1,
        scale: 1.05,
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
      fillOpacity: 0.14,
      strokeColor: '#0ea5e9',
      strokeOpacity: 0.4,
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
      const nextPos = dist < 0.35 ? tgt : lerpLatLng(cur, tgt, 0.2);
      const nextHeading = lerpHeadingDegrees(
        animatedHeadingRef.current,
        targetHeadingRef.current,
        0.22
      );
      animatedPosRef.current = nextPos;
      animatedHeadingRef.current = nextHeading;

      ringMarker.setPosition(nextPos);
      puck.setPosition(nextPos);
      // When native vector map rotates to liveHeading, arrow points straight up relative to screen
      const mapHeadingNow =
        typeof map.getHeading === 'function' ? Number(map.getHeading() || 0) : 0;
      const screenRelativeHeading =
        cameraModeRef.current === 'follow_heading'
          ? (nextHeading - mapHeadingNow + 360) % 360
          : nextHeading;
      puck.setIcon({
        path: chevronPath,
        fillColor: '#0284c7',
        fillOpacity: 1,
        strokeColor: '#0284c7',
        strokeWeight: 1,
        scale: 1.05,
        rotation: screenRelativeHeading,
        anchor: new google.maps.Point(0, 0),
      });
      halo.setCenter(nextPos);

      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      ringMarker.setMap(null);
      puck.setMap(null);
      halo.setMap(null);
      ringMarkerRef.current = null;
      puckMarkerRef.current = null;
      haloCircleRef.current = null;
    };
  }, [map, accuracyMeters]);

  // 3-Mode Camera Controller: follow_heading | overview | free_camera
  useEffect(() => {
    if (!map) return;

    // Report whether true native Vector rotation is supported
    try {
      const rt =
        typeof (map as unknown as { getRenderingType?: () => string }).getRenderingType === 'function'
          ? (map as unknown as { getRenderingType: () => string }).getRenderingType()
          : 'UNINITIALIZED';
      onVectorRotateSupportChange?.(rt === 'VECTOR');
    } catch {
      onVectorRotateSupportChange?.(false);
    }

    if (cameraMode === 'free_camera') return;

    isProgrammaticPanRef.current = true;
    if (cameraMode === 'follow_heading') {
      lastOverviewKeyRef.current = '';
      map.panTo(snappedPosition);
      if ((map.getZoom() ?? 14) < 17) {
        map.setZoom(18);
      }
      // Offset puck to lower third (~68% down viewport) so ~70% shows the road ahead
      try {
        const div = map.getDiv?.();
        const vh = div ? div.clientHeight : window.innerHeight;
        if (vh > 200 && typeof map.panBy === 'function') {
          map.panBy(0, -Math.round(vh * 0.18));
        }
      } catch {
        // Ignore panBy errors on unmounted map
      }
      try {
        if (typeof map.setHeading === 'function') {
          map.setHeading(liveHeading);
        }
        if (typeof map.setTilt === 'function') {
          map.setTilt(45);
        }
      } catch {
        // Raster maps gracefully ignore heading/tilt
      }
    } else if (cameraMode === 'overview') {
      const key = `${session.path.length}:${session.destination.lat.toFixed(4)}:${session.destination.lng.toFixed(4)}`;
      if (lastOverviewKeyRef.current !== key) {
        lastOverviewKeyRef.current = key;
        try {
          if (typeof map.setHeading === 'function') map.setHeading(0);
          if (typeof map.setTilt === 'function') map.setTilt(0);
        } catch {
          // ignore
        }
        if (typeof google !== 'undefined' && google.maps?.LatLngBounds) {
          const bounds = new google.maps.LatLngBounds();
          bounds.extend(snappedPosition);
          bounds.extend(session.destination);
          session.path.forEach((pt) => bounds.extend(pt));
          map.fitBounds(bounds, { top: 132, right: 56, bottom: 136, left: 56 });
        }
      }
    }

    const timer = window.setTimeout(() => {
      isProgrammaticPanRef.current = false;
    }, 320);
    return () => window.clearTimeout(timer);
  }, [map, snappedPosition, liveHeading, cameraMode, session.path, session.destination, onVectorRotateSupportChange]);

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
  cameraMode: NavigationCameraMode;
  vectorRotateSupported?: boolean;
  isSatellite?: boolean;
  recalculating: boolean;
  gpsWarning: string | null;
  onRecenter: () => void;
  onToggleOverview: () => void;
  onToggleMapStyle?: () => void;
  onChangeTravelMode: (mode: NavigationTravelMode) => void;
  onExit: () => void;
  onTelemetrySnapshot?: (snap: LiveNavTelemetrySnapshot) => void;
}

/**
 * v42f — Sleek Theme-Matched Google Maps + Uber Live Navigation HUD.
 * Distraction-free chrome, zero raw telemetry clutter, 3-mode camera controls,
 * and flush full-width bottom bar with 0px horizontal overflow on 390×844.
 */
export function LiveNavigationHud({
  session,
  livePosition,
  liveHeading,
  liveSpeedKmh,
  cameraMode,
  vectorRotateSupported = true,
  isSatellite = false,
  recalculating,
  gpsWarning,
  onRecenter,
  onToggleOverview,
  onToggleMapStyle,
  onChangeTravelMode,
  onExit,
  onTelemetrySnapshot,
}: LiveNavigationHudProps) {
  const [muted, setMuted] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const lastSpokenStepRef = useRef<string | null>(null);

  useModalLock(stepsOpen);

  useEffect(() => {
    if (!stepsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setStepsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [stepsOpen]);

  // Screen Wake Lock while navigating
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
        // Ignore on unsupported browsers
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

  // Advance step automatically within 35m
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

  // Voice announcement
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

  // Telemetry snapshot callback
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

  return (
    <div
      data-testid="live-navigation-hud"
      className="pointer-events-none fixed inset-0 z-[72] flex flex-col justify-between max-w-full overflow-x-hidden"
    >
      {/* Top Floating Theme-Matched Maneuver Banner (zero raw degree clutter) */}
      <div className="flex flex-col items-center gap-2 w-full px-2.5 pt-[max(10px,env(safe-area-inset-top,10px))] sm:px-4">
        <motion.div
          initial={{ y: -24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -24, opacity: 0 }}
          transition={{ duration: 0.2 }}
          data-testid="live-nav-maneuver-card"
          className="pointer-events-auto w-full max-w-[520px] rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 text-[var(--ps-text)] shadow-2xl backdrop-blur-md overflow-hidden"
        >
          <div className="flex items-center gap-3 px-3.5 py-3 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-theme-primary text-[hsl(var(--color-primary-foreground))] shadow-sm">
              <ManeuverIcon
                kind={metrics.arrived ? 'arrive' : metrics.curStep?.maneuver || 'depart'}
                className="w-7 h-7"
              />
            </div>
            <div className="min-w-0 flex-1">
              <div
                data-testid="live-nav-step-distance"
                className="text-xl sm:text-2xl font-black tracking-tight tabular-nums leading-none text-[var(--ps-text)]"
              >
                {metrics.arrived
                  ? 'Arrived'
                  : formatDistanceShort(metrics.distToStepEnd)}
              </div>
              <p className="mt-1 text-sm font-bold leading-snug text-[var(--ps-text)] truncate">
                {metrics.arrived
                  ? `You have reached ${session.destinationTitle}`
                  : metrics.curStep?.instruction || `Head toward ${session.destinationTitle}`}
              </p>
            </div>
          </div>

          {!metrics.arrived && metrics.nextStep && (
            <div className="px-3.5 py-1.5 border-t border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/75 flex items-center justify-between gap-2 text-[11px] font-semibold text-[var(--ps-text-muted)]">
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                <span>Then</span>
                <ManeuverIcon kind={metrics.nextStep.maneuver} className="w-3.5 h-3.5 shrink-0 text-[var(--ps-text)]" />
                <span className="truncate text-[var(--ps-text)]">{metrics.nextStep.instruction}</span>
              </span>
              {session.pndOrderId && (
                <Link
                  href="/workspace/driver"
                  className="shrink-0 inline-flex items-center rounded-full bg-theme-primary px-2.5 py-0.5 text-[10px] font-bold text-[hsl(var(--color-primary-foreground))]"
                >
                  Driver Desk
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
          {isSatellite && !vectorRotateSupported && cameraMode === 'follow_heading' && onToggleMapStyle && (
            <motion.button
              type="button"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              onClick={onToggleMapStyle}
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 px-3 py-1.5 text-[11px] font-semibold text-[var(--ps-text)] shadow-md backdrop-blur-md cursor-pointer"
            >
              <Compass className="w-3 h-3 text-theme-primary" />
              <span>Switch to Vector Map for 3D auto-rotate</span>
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {/* Minimal Right Floating Stack (max 3 clean 44px circular pills) */}
      <div className="pointer-events-none flex justify-end items-center my-auto w-full pr-2.5 sm:pr-4">
        <div className="pointer-events-auto flex flex-col gap-2">
          <button
            type="button"
            onClick={onToggleOverview}
            aria-label={cameraMode === 'overview' ? 'Follow driving position' : 'Show full route overview'}
            aria-pressed={cameraMode === 'overview'}
            data-testid="live-nav-camera-toggle-btn"
            title={cameraMode === 'overview' ? 'Follow Me' : 'Route Overview'}
            className={`flex h-11 w-11 items-center justify-center rounded-full border shadow-lg backdrop-blur-md transition-colors cursor-pointer ${
              cameraMode === 'overview'
                ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))] border-transparent'
                : 'bg-[var(--ps-surface)]/95 text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            {cameraMode === 'overview' ? (
              <Compass className="w-5 h-5" />
            ) : (
              <MapIcon className="w-5 h-5" />
            )}
          </button>

          <button
            type="button"
            onClick={handleMuteToggle}
            aria-label={muted ? 'Unmute voice guidance' : 'Mute voice guidance'}
            data-testid="live-nav-mute-btn"
            title={muted ? 'Voice muted' : 'Voice guidance on'}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 text-[var(--ps-text)] shadow-lg backdrop-blur-md hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
          >
            {muted ? (
              <VolumeX className="w-5 h-5 text-[var(--ps-text-muted)]" />
            ) : (
              <Volume2 className="w-5 h-5 text-[var(--ps-accent)]" />
            )}
          </button>

          {onToggleMapStyle && (
            <button
              type="button"
              onClick={onToggleMapStyle}
              aria-label={isSatellite ? 'Switch to Vector map' : 'Switch to Satellite view'}
              data-testid="live-nav-map-style-btn"
              title={isSatellite ? 'Vector Map' : 'Satellite'}
              className={`flex h-11 w-11 items-center justify-center rounded-full border shadow-lg backdrop-blur-md transition-colors cursor-pointer ${
                isSatellite
                  ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))] border-transparent'
                  : 'bg-[var(--ps-surface)]/95 text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
              }`}
            >
              <Layers className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Bottom Region: Floating Recenter Pill (when Free Camera / Overview) + Flush Full-Width Bar */}
      <div className="flex flex-col w-full">
        <AnimatePresence>
          {cameraMode !== 'follow_heading' && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              transition={{ duration: 0.16 }}
              className="px-3 pb-2.5 flex justify-start"
            >
              <button
                type="button"
                onClick={onRecenter}
                aria-label="Recenter and follow my driving position"
                data-testid="live-nav-recenter-btn"
                className="pointer-events-auto inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-theme-primary text-[hsl(var(--color-primary-foreground))] px-4 text-xs font-extrabold shadow-xl hover:opacity-90 transition-opacity cursor-pointer"
              >
                <LocateFixed className="w-4 h-4 shrink-0" />
                <span>Recenter</span>
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Flush Full-Width Slim Bottom Navigation Bar */}
        <motion.div
          initial={{ y: 24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 24, opacity: 0 }}
          transition={{ duration: 0.2 }}
          data-testid="live-nav-bottom-bar"
          className="pointer-events-auto w-full rounded-t-2xl border-t border-[var(--ps-border)] bg-[var(--ps-surface)]/98 text-[var(--ps-text)] shadow-2xl backdrop-blur-md px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom,12px))]"
        >
          <div className="mx-auto w-full max-w-[680px] flex items-center justify-between gap-3 min-w-0">
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2 flex-wrap">
                <span
                  data-testid="live-nav-eta-mins"
                  className="text-xl sm:text-2xl font-black text-theme-primary tabular-nums leading-none"
                >
                  {metrics.arrived ? '0 min' : formatDurationShort(metrics.remainingSeconds)}
                </span>
                <span
                  data-testid="live-nav-remaining-dist"
                  className="text-xs font-bold text-[var(--ps-text-muted)] tabular-nums"
                >
                  {formatDistanceShort(metrics.remainingMeters)}
                  {!metrics.arrived ? ` · ${formatArrivalClock(metrics.remainingSeconds)}` : ''}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] font-medium text-[var(--ps-text-muted)] truncate">
                {session.destinationTitle}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setStepsOpen(true)}
                aria-label="Open route steps and options"
                data-testid="live-nav-steps-btn"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] hover:border-[var(--ps-accent)]/45 px-3.5 text-xs font-bold text-[var(--ps-text)] transition-colors cursor-pointer"
              >
                <List className="w-4 h-4 shrink-0" />
                <span>Steps</span>
              </button>
              <button
                type="button"
                onClick={onExit}
                data-testid="live-nav-exit-btn"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 px-4 text-xs font-extrabold text-white shadow-sm transition-colors cursor-pointer"
              >
                <X className="w-4 h-4 shrink-0" />
                <span>Exit</span>
              </button>
            </div>
          </div>
        </motion.div>
      </div>

      {/* Steps + Travel Mode + Google Maps Drawer */}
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
                  className="flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Travel Mode + Google Maps fallback live neatly inside Steps drawer */}
              <div className="px-4 py-2.5 border-b border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50 flex items-center justify-between gap-2 flex-wrap">
                <div className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                  <button
                    type="button"
                    onClick={() => onChangeTravelMode('DRIVING')}
                    data-testid="live-nav-mode-drive"
                    className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                      session.travelMode === 'DRIVING'
                        ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))] shadow-xs'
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
                    className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                      session.travelMode === 'WALKING'
                        ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))] shadow-xs'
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
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-[var(--ps-accent)]/45 px-3 text-[11px] font-bold text-[var(--ps-text)] transition-colors whitespace-nowrap"
                >
                  <span>Google Maps</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              </div>

              <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-[var(--ps-border)] px-4 py-2">
                {session.steps.map((step, idx) => {
                  const isCurrent = idx === activeStepIdx;
                  return (
                    <div
                      key={step.id}
                      className={`flex items-start gap-3 py-3 ${
                        isCurrent ? 'text-[var(--ps-accent)]' : ''
                      }`}
                    >
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                          isCurrent
                            ? 'bg-[var(--ps-accent-soft)] border-[var(--ps-border)] text-[var(--ps-accent)]'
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
