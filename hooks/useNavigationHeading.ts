'use client';

import { useEffect, useRef, useState } from 'react';
import {
  computeBearingDegrees,
  computeRouteForwardBearing,
  haversineDistanceMeters,
  lerpHeadingDegrees,
  normalizeHeading,
} from '@/lib/map/live-navigation';
import type { LatLngPoint } from '@/lib/types';

export type HeadingSource = 'gps' | 'compass' | 'route' | 'none';

/**
 * Safely requests iOS 13+ DeviceOrientation permission on user gesture (e.g. tapping Start).
 * No-ops gracefully on Android/desktop browsers that don't require permission.
 */
export async function requestCompassPermissionSafe(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const devOri = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (devOri && typeof devOri.requestPermission === 'function') {
      const res = await devOri.requestPermission();
      return res === 'granted';
    }
    return 'DeviceOrientationEvent' in window;
  } catch {
    return false;
  }
}

function getScreenOrientationAngle(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const angle =
      typeof window.screen?.orientation?.angle === 'number'
        ? window.screen.orientation.angle
        : Number((window as unknown as { orientation?: number }).orientation || 0);
    return Number.isFinite(angle) ? angle : 0;
  } catch {
    return 0;
  }
}

export interface UseNavigationHeadingOptions {
  enabled: boolean;
  position: LatLngPoint | null;
  gpsHeading: number | null;
  gpsSpeedMps: number | null;
  path: LatLngPoint[];
  destination: LatLngPoint | null;
  /** Shortest-arc smoothing factor per update tick (default ~0.22) */
  alpha?: number;
}

/**
 * v42g Smart Heading Fusion hook:
 *   Priority 1 (Moving GPS): speed >= 1.2 m/s with valid GPS heading or >=4m displacement bearing.
 *   Priority 2 (Device Compass): webkitCompassHeading (iOS) or 360 - alpha + screen angle (Android).
 *   Priority 3 (Route Forward Bearing): immediately aligns arrow/map straight ahead along active polyline.
 */
export function useNavigationHeading({
  enabled,
  position,
  gpsHeading,
  gpsSpeedMps,
  path,
  destination,
  alpha = 0.22,
}: UseNavigationHeadingOptions): { heading: number; source: HeadingSource } {
  const [smoothedHeading, setSmoothedHeading] = useState<number>(0);
  const [source, setSource] = useState<HeadingSource>('none');

  const rawTargetRef = useRef<number>(0);
  const smoothRef = useRef<number>(0);
  const hasSeededRef = useRef<boolean>(false);
  const prevGpsPosRef = useRef<LatLngPoint | null>(null);
  const derivedGpsBearingRef = useRef<number | null>(null);
  const compassHeadingRef = useRef<number | null>(null);
  const compassAtRef = useRef<number>(0);
  const lastEmitRef = useRef<number>(0);

  // Reset seed whenever a new navigation session enables/disables
  useEffect(() => {
    if (!enabled) {
      hasSeededRef.current = false;
      prevGpsPosRef.current = null;
      derivedGpsBearingRef.current = null;
      setSource('none');
    }
  }, [enabled]);

  // Track displacement-derived GPS bearing between consecutive fixes >= 4m apart
  useEffect(() => {
    if (!enabled || !position) return;
    const prev = prevGpsPosRef.current;
    if (prev) {
      const movedM = haversineDistanceMeters(prev, position);
      if (movedM >= 4) {
        derivedGpsBearingRef.current = computeBearingDegrees(prev, position);
        prevGpsPosRef.current = position;
      }
    } else {
      prevGpsPosRef.current = position;
    }
  }, [enabled, position]);

  // Priority 2: Device compass subscription (only while navigating)
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const handleOrientation = (ev: DeviceOrientationEvent) => {
      const webkitHeading = (ev as unknown as { webkitCompassHeading?: number })
        .webkitCompassHeading;
      let next: number | null = null;
      if (typeof webkitHeading === 'number' && Number.isFinite(webkitHeading)) {
        next = normalizeHeading(webkitHeading);
      } else if (typeof ev.alpha === 'number' && Number.isFinite(ev.alpha)) {
        // Android / W3C absolute heading rotated by screen orientation
        next = normalizeHeading(360 - ev.alpha + getScreenOrientationAngle());
      }
      if (next !== null) {
        compassHeadingRef.current = next;
        compassAtRef.current = Date.now();
      }
    };

    const win = window as Window & { ondeviceorientationabsolute?: unknown };
    const eventName =
      'ondeviceorientationabsolute' in win
        ? 'deviceorientationabsolute'
        : 'deviceorientation';
    window.addEventListener(eventName, handleOrientation as EventListener, true);
    return () => {
      window.removeEventListener(
        eventName,
        handleOrientation as EventListener,
        true
      );
    };
  }, [enabled]);

  // Compute fused target heading whenever GPS, path, or compass inputs update
  useEffect(() => {
    if (!enabled || !position) return;
    const speedOk = typeof gpsSpeedMps === 'number' && Number.isFinite(gpsSpeedMps) && gpsSpeedMps >= 1.2;
    const gpsHeadingValid =
      typeof gpsHeading === 'number' && Number.isFinite(gpsHeading) && gpsHeading >= 0;

    let nextTarget: number | null = null;
    let nextSource: HeadingSource = 'none';

    if (speedOk && gpsHeadingValid) {
      nextTarget = normalizeHeading(gpsHeading);
      nextSource = 'gps';
    } else if (speedOk && derivedGpsBearingRef.current !== null) {
      nextTarget = normalizeHeading(derivedGpsBearingRef.current);
      nextSource = 'gps';
    } else if (
      compassHeadingRef.current !== null &&
      Date.now() - compassAtRef.current < 4000
    ) {
      nextTarget = compassHeadingRef.current;
      nextSource = 'compass';
    } else if (path.length >= 2 || destination) {
      nextTarget = computeRouteForwardBearing(position, path, destination);
      nextSource = 'route';
    } else if (gpsHeadingValid) {
      nextTarget = normalizeHeading(gpsHeading);
      nextSource = 'gps';
    }

    if (nextTarget !== null) {
      rawTargetRef.current = nextTarget;
      setSource(nextSource);
      if (!hasSeededRef.current) {
        hasSeededRef.current = true;
        smoothRef.current = nextTarget;
        setSmoothedHeading(nextTarget);
      }
    }
  }, [enabled, position, gpsHeading, gpsSpeedMps, path, destination]);

  // Smooth shortest-arc low-pass interpolation loop (~30–60Hz throttled state emits)
  useEffect(() => {
    if (!enabled) return;
    let rafId = 0;

    const tick = (now: number) => {
      // Refresh compass target while stationary when compass events tick faster than GPS
      const speedOk =
        typeof gpsSpeedMps === 'number' &&
        Number.isFinite(gpsSpeedMps) &&
        gpsSpeedMps >= 1.2;
      if (
        !speedOk &&
        compassHeadingRef.current !== null &&
        Date.now() - compassAtRef.current < 2500
      ) {
        rawTargetRef.current = compassHeadingRef.current;
      }

      const cur = smoothRef.current;
      const tgt = rawTargetRef.current;
      const diffRaw = Math.abs(((tgt - cur + 540) % 360) - 180);
      if (diffRaw > 0.25) {
        const next = lerpHeadingDegrees(cur, tgt, alpha);
        smoothRef.current = next;
        if (now - lastEmitRef.current >= 32) {
          lastEmitRef.current = now;
          setSmoothedHeading(next);
        }
      } else if (diffRaw > 0.01 && now - lastEmitRef.current >= 120) {
        smoothRef.current = tgt;
        lastEmitRef.current = now;
        setSmoothedHeading(tgt);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [enabled, alpha, gpsSpeedMps]);

  return { heading: smoothedHeading, source };
}
