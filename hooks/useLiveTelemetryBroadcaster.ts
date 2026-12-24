'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import {
  haversineDistanceMeters,
  LIVE_NAV_CONSTANTS,
  type LiveTrackingEntityType,
} from '@/lib/map/live-navigation';

export interface TelemetryBroadcastOptions {
  entityType: LiveTrackingEntityType;
  entityId: string | null | undefined;
  /** Whether broadcasting should run automatically when entityId is present */
  enabled: boolean;
  activeStage?: string | null;
  nextStopName?: string | null;
  etaMins?: number | null;
  distanceRemainingKm?: number | null;
  /** Optional override coordinates (e.g. from Navigation HUD watchPosition) */
  externalPosition?: {
    lat: number;
    lng: number;
    heading?: number | null;
    speedKmh?: number | null;
    accuracyM?: number | null;
  } | null;
}

export interface TelemetryBroadcastState {
  isBroadcasting: boolean;
  isPaused: boolean;
  lastPingAt: number | null;
  lastError: string | null;
  pingCount: number;
  lastCoords: { lat: number; lng: number } | null;
  pause: () => void;
  resume: () => void;
  togglePause: () => void;
  stopNow: () => Promise<void>;
  sendPingNow: (coords?: {
    lat: number;
    lng: number;
    heading?: number | null;
    speedKmh?: number | null;
    accuracyM?: number | null;
  }) => Promise<boolean>;
}

/**
 * v42c — Throttled Multi-Role Live Telemetry Broadcaster.
 * Sends GPS updates via `upsert_live_trip_telemetry` strictly throttled to:
 *   - >= 5s AND >= 15m movement, OR
 *   - 30s heartbeat when stationary
 * Zero API billing runaway and clean stop on unmount/trip completion.
 */
export function useLiveTelemetryBroadcaster({
  entityType,
  entityId,
  enabled,
  activeStage,
  nextStopName,
  etaMins,
  distanceRemainingKm,
  externalPosition,
}: TelemetryBroadcastOptions): TelemetryBroadcastState {
  const [isPaused, setIsPaused] = useState(false);
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [lastPingAt, setLastPingAt] = useState<number | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [pingCount, setPingCount] = useState(0);
  const [lastCoords, setLastCoords] = useState<{ lat: number; lng: number } | null>(null);

  const lastSentRef = useRef<{ lat: number; lng: number; time: number } | null>(null);
  const inFlightRef = useRef(false);
  const latestPosRef = useRef<{
    lat: number;
    lng: number;
    heading?: number | null;
    speedKmh?: number | null;
    accuracyM?: number | null;
  } | null>(null);
  const metaRef = useRef({ activeStage, nextStopName, etaMins, distanceRemainingKm });

  useEffect(() => {
    metaRef.current = { activeStage, nextStopName, etaMins, distanceRemainingKm };
  }, [activeStage, nextStopName, etaMins, distanceRemainingKm]);

  const sendRpcPing = useCallback(
    async (
      pos: {
        lat: number;
        lng: number;
        heading?: number | null;
        speedKmh?: number | null;
        accuracyM?: number | null;
      },
      force = false
    ): Promise<boolean> => {
      if (!entityId || inFlightRef.current) return false;
      const now = Date.now();
      const prev = lastSentRef.current;

      if (!force && prev) {
        const elapsedMs = now - prev.time;
        const movedM = haversineDistanceMeters(prev, pos);
        const movedTrigger =
          elapsedMs >= LIVE_NAV_CONSTANTS.GPS_PING_MIN_INTERVAL_MS &&
          movedM >= LIVE_NAV_CONSTANTS.GPS_PING_MIN_MOVE_M;
        const heartbeatTrigger = elapsedMs >= LIVE_NAV_CONSTANTS.GPS_PING_HEARTBEAT_MS;
        if (!movedTrigger && !heartbeatTrigger) {
          return false;
        }
      }

      inFlightRef.current = true;
      try {
        const meta = metaRef.current;
        const { data, error } = await supabase.rpc('upsert_live_trip_telemetry', {
          p_entity_type: entityType,
          p_entity_id: entityId,
          p_lat: pos.lat,
          p_lng: pos.lng,
          p_heading:
            typeof pos.heading === 'number' && Number.isFinite(pos.heading)
              ? pos.heading
              : null,
          p_speed_kmh:
            typeof pos.speedKmh === 'number' && Number.isFinite(pos.speedKmh)
              ? Math.max(0, pos.speedKmh)
              : null,
          p_accuracy_m:
            typeof pos.accuracyM === 'number' && Number.isFinite(pos.accuracyM)
              ? Math.max(0, pos.accuracyM)
              : null,
          p_active_stage: meta.activeStage ?? null,
          p_next_stop_name: meta.nextStopName ?? null,
          p_eta_mins:
            typeof meta.etaMins === 'number' && Number.isFinite(meta.etaMins)
              ? Math.max(0, Math.round(meta.etaMins))
              : null,
          p_distance_remaining_km:
            typeof meta.distanceRemainingKm === 'number' &&
            Number.isFinite(meta.distanceRemainingKm)
              ? Number(Math.max(0, meta.distanceRemainingKm).toFixed(2))
              : null,
        });

        if (error) {
          setLastError(error.message || 'Location update failed');
          return false;
        }
        const res = data as { ok?: boolean; error?: string } | null;
        if (res && res.ok === false) {
          setLastError(
            res.error === 'live_tracking_disabled'
              ? 'Live tracking paused by platform admin'
              : res.error || 'Broadcast unavailable'
          );
          return false;
        }

        lastSentRef.current = { lat: pos.lat, lng: pos.lng, time: now };
        setLastPingAt(now);
        setLastCoords({ lat: pos.lat, lng: pos.lng });
        setLastError(null);
        setPingCount((c) => c + 1);
        setIsBroadcasting(true);
        return true;
      } catch (err) {
        setLastError(err instanceof Error ? err.message : 'Network error');
        return false;
      } finally {
        inFlightRef.current = false;
      }
    },
    [entityId, entityType]
  );

  const stopNow = useCallback(async () => {
    setIsBroadcasting(false);
    if (!entityId) return;
    try {
      await supabase.rpc('stop_live_trip_telemetry', {
        p_entity_type: entityType,
        p_entity_id: entityId,
      });
    } catch {
      // Best effort stop
    }
  }, [entityId, entityType]);

  // Feed external positions directly when provided (avoids opening a 2nd GPS watcher)
  useEffect(() => {
    if (!externalPosition || !enabled || isPaused || !entityId) return;
    latestPosRef.current = externalPosition;
    void sendRpcPing(externalPosition, false);
  }, [externalPosition, enabled, isPaused, entityId, sendRpcPing]);

  // Standalone GPS watcher when no externalPosition is supplied
  useEffect(() => {
    if (!enabled || isPaused || !entityId || externalPosition !== undefined) {
      if (!enabled || isPaused) {
        setIsBroadcasting(false);
      }
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLastError('GPS unavailable on this device');
      return;
    }

    let cancelled = false;
    setIsBroadcasting(true);

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        if (cancelled) return;
        const payload = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          heading:
            typeof position.coords.heading === 'number' &&
            Number.isFinite(position.coords.heading)
              ? position.coords.heading
              : null,
          speedKmh:
            typeof position.coords.speed === 'number' &&
            Number.isFinite(position.coords.speed) &&
            position.coords.speed >= 0
              ? position.coords.speed * 3.6
              : null,
          accuracyM: position.coords.accuracy ?? null,
        };
        latestPosRef.current = payload;
        void sendRpcPing(payload, false);
      },
      (geoErr) => {
        if (cancelled) return;
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setLastError('Enable location permission to share live GPS');
          setIsBroadcasting(false);
        } else {
          setLastError('Searching for GPS signal...');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 4_000,
        timeout: 15_000,
      }
    );

    // 30s heartbeat timer if stationary
    const heartbeat = window.setInterval(() => {
      if (!cancelled && latestPosRef.current) {
        void sendRpcPing(latestPosRef.current, false);
      }
    }, LIVE_NAV_CONSTANTS.GPS_PING_HEARTBEAT_MS);

    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(watchId);
      window.clearInterval(heartbeat);
    };
  }, [enabled, isPaused, entityId, externalPosition, sendRpcPing]);

  const pause = useCallback(() => {
    setIsPaused(true);
    setIsBroadcasting(false);
  }, []);

  const resume = useCallback(() => {
    setIsPaused(false);
  }, []);

  const togglePause = useCallback(() => {
    setIsPaused((prev) => {
      if (!prev) setIsBroadcasting(false);
      return !prev;
    });
  }, []);

  const sendPingNow = useCallback(
    async (coords?: {
      lat: number;
      lng: number;
      heading?: number | null;
      speedKmh?: number | null;
      accuracyM?: number | null;
    }) => {
      const target = coords || latestPosRef.current;
      if (!target) return false;
      return sendRpcPing(target, true);
    },
    [sendRpcPing]
  );

  return {
    isBroadcasting: enabled && !isPaused && isBroadcasting,
    isPaused,
    lastPingAt,
    lastError,
    pingCount,
    lastCoords,
    pause,
    resume,
    togglePause,
    stopNow,
    sendPingNow,
  };
}
