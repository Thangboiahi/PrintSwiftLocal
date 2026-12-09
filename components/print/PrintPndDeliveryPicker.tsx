'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Map as GoogleMap,
  Marker,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Crosshair,
  Info,
  Loader2,
  MapPin,
  Navigation,
  Route as RouteIcon,
  ShieldCheck,
  Store,
  Truck,
} from 'lucide-react';
import { buildLamkaRoadRoutePath } from '@/components/discovery/RouteRenderer';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { InteractiveVectorMap } from '@/components/shared/InteractiveVectorMap';
import { resolveCloudMapConfiguration } from '@/lib/map-cloud-styles';
import {
  CHURACHANDPUR_FALLBACK_CENTER,
  HIGH_ACCURACY_GPS_OPTIONS,
  formatCoordinates,
  roundCoord,
} from '@/lib/maps/coordinates';
import { useMapsAvailability } from '@/lib/maps-context';
import type { PrintPndDeliveryPreview } from '@/lib/print-orders/types';
import { calculateDistanceMeters } from '@/lib/rules';
import { useAppStore } from '@/lib/store';
import type { LatLngPoint } from '@/lib/types';

export interface PrintPndDeliveryPickerProps {
  shopLat: number | null;
  shopLng: number | null;
  shopTitle: string;
  shopLocality?: string;
  hubId?: string | null;
  value: PrintPndDeliveryPreview | null;
  onChange: (next: PrintPndDeliveryPreview) => void;
}

function isFiniteCoord(lat: unknown, lng: unknown): boolean {
  const nLat = Number(lat);
  const nLng = Number(lng);
  return (
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    nLat >= -90 &&
    nLat <= 90 &&
    nLng >= -180 &&
    nLng <= 180 &&
    !(nLat === 0 && nLng === 0)
  );
}

interface CenterPickerControllerProps {
  mapId: string;
  origin: LatLngPoint;
  destination: LatLngPoint;
  panRequest: { coords: LatLngPoint; seq: number } | null;
  onPanStart: () => void;
  onCenterSettled: (center: LatLngPoint) => void;
  onRouteMetrics?: (distanceKm: number | null) => void;
}

/**
 * Syncs movable Google Map center to Dropoff Point B (fixed center crosshair UX),
 * smoothly handles programmatic GPS / tap pans, and draws a debounced Shop A -> Dropoff B polyline
 * without ever snapping the user's pan back via fitBounds.
 */
function CenterPickerController({
  mapId,
  origin,
  destination,
  panRequest,
  onPanStart,
  onCenterSettled,
  onRouteMetrics,
}: CenterPickerControllerProps) {
  const map = useMap(mapId);
  const routesLibrary = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const onPanStartRef = useRef(onPanStart);
  const onCenterSettledRef = useRef(onCenterSettled);
  const onRouteMetricsRef = useRef(onRouteMetrics);
  const lastProgrammaticSeqRef = useRef<number>(0);

  useEffect(() => {
    onPanStartRef.current = onPanStart;
    onCenterSettledRef.current = onCenterSettled;
    onRouteMetricsRef.current = onRouteMetrics;
  }, [onPanStart, onCenterSettled, onRouteMetrics]);

  // Listen to map dragstart & idle so panning the map moves Dropoff Point B under the fixed center crosshair
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    const dragStartListener = map.addListener('dragstart', () => {
      onPanStartRef.current();
    });

    const idleListener = map.addListener('idle', () => {
      const center = map.getCenter();
      if (!center) return;
      onCenterSettledRef.current({
        lat: roundCoord(center.lat(), 6),
        lng: roundCoord(center.lng(), 6),
      });
    });

    return () => {
      dragStartListener.remove();
      idleListener.remove();
    };
  }, [map]);

  // Smoothly pan map when user clicks "Use My GPS" or taps a point on the map
  useEffect(() => {
    if (!map || !panRequest || panRequest.seq === lastProgrammaticSeqRef.current) {
      return;
    }
    lastProgrammaticSeqRef.current = panRequest.seq;
    map.panTo(panRequest.coords);
  }, [map, panRequest]);

  const originLat = origin.lat;
  const originLng = origin.lng;
  const destLat = destination.lat;
  const destLng = destination.lng;
  const lastFetchedRouteKeyRef = useRef<string | null>(null);

  // Debounced A -> B route polyline rendering using modern Routes API (Route.computeRoutes)
  // Ref: https://developers.google.com/maps/documentation/javascript/routes/routes-js-migration?utm_campaign=gmp_mcp_codeassist_v1_aistudio
  useEffect(() => {
    const clearLines = () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };

    if (!map || typeof google === 'undefined' || !google.maps) {
      return;
    }

    const requestKey = `${originLat},${originLng}->${destLat},${destLng}`;
    if (
      lastFetchedRouteKeyRef.current === requestKey &&
      polylinesRef.current.length > 0
    ) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    const originPt: LatLngPoint = { lat: originLat, lng: originLng };
    const destPt: LatLngPoint = { lat: destLat, lng: destLng };

    const drawPath = (pts: LatLngPoint[]) => {
      if (cancelled || !map) return;
      clearLines();
      const casing = new google.maps.Polyline({
        path: pts,
        geodesic: false,
        strokeColor: '#065f46',
        strokeOpacity: 0.72,
        strokeWeight: 5.5,
        zIndex: 40,
        map,
      });
      const inner = new google.maps.Polyline({
        path: pts,
        geodesic: false,
        strokeColor: '#10b981',
        strokeOpacity: 0.95,
        strokeWeight: 3,
        zIndex: 45,
        map,
      });
      polylinesRef.current = [casing, inner];
    };

    const timer = window.setTimeout(() => {
      const fallbackRoadPath = buildLamkaRoadRoutePath(originPt, destPt);

      const resolveRoute = async () => {
        const routesLibAny = routesLibrary as unknown as {
          Route?: {
            computeRoutes?: (req: Record<string, unknown>) => Promise<{
              routes?: Array<{
                path?: Array<google.maps.LatLng | google.maps.LatLngLiteral>;
                distanceMeters?: number;
                createPolylines?: () => google.maps.Polyline[];
              }>;
            }>;
          };
        } | null;

        if (routesLibAny?.Route?.computeRoutes) {
          try {
            const response = await routesLibAny.Route.computeRoutes({
              origin: originPt,
              destination: destPt,
              travelMode: 'DRIVING',
              fields: ['path', 'distanceMeters'],
            });
            if (cancelled) return;
            const primaryRoute = response?.routes?.[0];
            if (primaryRoute) {
              const rawPath = primaryRoute.path;
              if (Array.isArray(rawPath) && rawPath.length >= 2) {
                const pts = rawPath.map((p) =>
                  typeof (p as google.maps.LatLng).lat === 'function'
                    ? {
                        lat: roundCoord((p as google.maps.LatLng).lat(), 6),
                        lng: roundCoord((p as google.maps.LatLng).lng(), 6),
                      }
                    : {
                        lat: roundCoord((p as google.maps.LatLngLiteral).lat, 6),
                        lng: roundCoord((p as google.maps.LatLngLiteral).lng, 6),
                      }
                );
                drawPath(pts);
              } else if (typeof primaryRoute.createPolylines === 'function') {
                clearLines();
                const nativeLines = primaryRoute.createPolylines();
                nativeLines.forEach((line) => {
                  line.setOptions({
                    strokeColor: '#10b981',
                    strokeOpacity: 0.95,
                    strokeWeight: 4,
                    zIndex: 45,
                  });
                  line.setMap(map);
                });
                polylinesRef.current = nativeLines;
              } else {
                drawPath(fallbackRoadPath);
              }

              lastFetchedRouteKeyRef.current = requestKey;
              const distMeters = Number(primaryRoute.distanceMeters ?? 0);
              if (distMeters > 0) {
                onRouteMetricsRef.current?.(
                  Math.round((distMeters / 1000) * 100) / 100
                );
              }
              return;
            }
          } catch {
            // Gracefully fall back to local road network spline without legacy DirectionsService calls
          }
        }

        if (!cancelled) {
          lastFetchedRouteKeyRef.current = requestKey;
          drawPath(fallbackRoadPath);
          onRouteMetricsRef.current?.(null);
        }
      };

      void resolveRoute();
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      clearLines();
    };
  }, [map, routesLibrary, originLat, originLng, destLat, destLng]);

  return null;
}

export function PrintPndDeliveryPicker({
  shopLat,
  shopLng,
  shopTitle,
  shopLocality,
  hubId,
  value,
  onChange,
}: PrintPndDeliveryPickerProps) {
  const { apiKeyAvailable } = useMapsAvailability();
  const { hubs, activeHub } = useAppConfig();
  const {
    mapStyle,
    mapAppearance,
    configuredMapId,
    configuredLightMapId,
    configuredDarkMapId,
  } = useAppStore();
  const mapId = useId().replace(/:/g, '_');

  const resolvedHub = useMemo(() => {
    if (hubId) {
      const matched = hubs.find((h) => h.id === hubId);
      if (matched) return matched;
    }
    return activeHub;
  }, [hubId, hubs, activeHub]);

  const shopCoords = useMemo<LatLngPoint>(() => {
    if (isFiniteCoord(shopLat, shopLng)) {
      return {
        lat: roundCoord(Number(shopLat), 6),
        lng: roundCoord(Number(shopLng), 6),
      };
    }
    if (
      resolvedHub &&
      isFiniteCoord(resolvedHub.center_lat, resolvedHub.center_lng)
    ) {
      return {
        lat: roundCoord(Number(resolvedHub.center_lat), 6),
        lng: roundCoord(Number(resolvedHub.center_lng), 6),
      };
    }
    return CHURACHANDPUR_FALLBACK_CENTER;
  }, [shopLat, shopLng, resolvedHub]);

  const [dropoffCoords, setDropoffCoords] = useState<LatLngPoint>(() => {
    if (value && isFiniteCoord(value.dropoff_lat, value.dropoff_lng)) {
      return {
        lat: roundCoord(value.dropoff_lat, 6),
        lng: roundCoord(value.dropoff_lng, 6),
      };
    }
    return {
      lat: roundCoord(shopCoords.lat + 0.0042, 6),
      lng: roundCoord(shopCoords.lng + 0.0038, 6),
    };
  });

  const [panRequest, setPanRequest] = useState<{
    coords: LatLngPoint;
    seq: number;
  } | null>(null);
  const [isPanningMap, setIsPanningMap] = useState<boolean>(false);

  const [dropoffLabel, setDropoffLabel] = useState<string>(
    () => value?.dropoff_label || 'Delivery Dropoff Pin'
  );
  const [landmark, setLandmark] = useState<string>(() => value?.landmark || '');
  const [isLocating, setIsLocating] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);
  const [isQuotingFee, setIsQuotingFee] = useState(false);
  const [quoteFeeInr, setQuoteFeeInr] = useState<number>(
    () => value?.estimated_fee_inr || 35
  );
  const [quoteDistanceKm, setQuoteDistanceKm] = useState<number>(() => {
    if (value?.distance_km) return value.distance_km;
    const straightKm = calculateDistanceMeters(shopCoords, dropoffCoords) / 1000;
    return Math.max(0.2, Math.round(straightKm * 100) / 100);
  });

  const effectiveCloudConfig = useMemo(
    () =>
      resolveCloudMapConfiguration({
        mapStyle,
        mapAppearance,
        configuredMapId,
        configuredLightMapId,
        configuredDarkMapId,
      }),
    [
      mapStyle,
      mapAppearance,
      configuredMapId,
      configuredLightMapId,
      configuredDarkMapId,
    ]
  );

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Emit state updates cleanly upward
  useEffect(() => {
    onChangeRef.current({
      dropoff_lat: dropoffCoords.lat,
      dropoff_lng: dropoffCoords.lng,
      dropoff_label:
        dropoffLabel.trim() ||
        `Pin (${formatCoordinates(dropoffCoords.lat, dropoffCoords.lng, 4)})`,
      landmark: landmark.trim() || null,
      distance_km: quoteDistanceKm,
      estimated_fee_inr: quoteFeeInr,
    });
  }, [dropoffCoords, dropoffLabel, landmark, quoteDistanceKm, quoteFeeInr]);

  // Live fare estimate via /api/pick-n-drop/quote (Scooty / Parcel)
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsQuotingFee(true);
      try {
        const res = await fetch('/api/pick-n-drop/quote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            pickupLat: shopCoords.lat,
            pickupLng: shopCoords.lng,
            dropoffLat: dropoffCoords.lat,
            dropoffLng: dropoffCoords.lng,
            vehicleTypeId: 'scooty',
            tripType: 'one_way',
            serviceMode: 'parcel',
            containerType: 'small_box',
            hubId: hubId || resolvedHub?.id || undefined,
          }),
        });
        const payload = (await res.json().catch(() => null)) as {
          distance_km?: number;
          total_fare_inr?: number;
          one_way_fare_inr?: number;
        } | null;
        if (controller.signal.aborted) return;
        if (res.ok && payload && Number.isFinite(Number(payload.total_fare_inr))) {
          setQuoteDistanceKm(
            Math.max(
              0.1,
              Math.round(Number(payload.distance_km || 0.5) * 100) / 100
            )
          );
          setQuoteFeeInr(Math.round(Number(payload.total_fare_inr)));
        } else {
          const straightKm = Math.max(
            0.2,
            calculateDistanceMeters(shopCoords, dropoffCoords) / 1000
          );
          const roadKm = Math.round(straightKm * 1.25 * 100) / 100;
          setQuoteDistanceKm(roadKm);
          setQuoteFeeInr(Math.max(25, Math.round(20 + roadKm * 12)));
        }
      } catch {
        if (!controller.signal.aborted) {
          const straightKm = Math.max(
            0.2,
            calculateDistanceMeters(shopCoords, dropoffCoords) / 1000
          );
          const roadKm = Math.round(straightKm * 1.25 * 100) / 100;
          setQuoteDistanceKm(roadKm);
          setQuoteFeeInr(Math.max(25, Math.round(20 + roadKm * 12)));
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsQuotingFee(false);
        }
      }
    }, 300);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [shopCoords, dropoffCoords, hubId, resolvedHub?.id]);

  const panMapTo = useCallback((nextPt: LatLngPoint, label?: string) => {
    const clean = {
      lat: roundCoord(nextPt.lat, 6),
      lng: roundCoord(nextPt.lng, 6),
    };
    setDropoffCoords(clean);
    setPanRequest((prev) => ({ coords: clean, seq: (prev?.seq ?? 0) + 1 }));
    if (label) {
      setDropoffLabel(label);
    } else {
      setDropoffLabel(
        `Dropoff (${formatCoordinates(clean.lat, clean.lng, 4)})`
      );
    }
  }, []);

  const handleUseMyGps = useCallback(() => {
    setGeoNotice(null);
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGeoNotice(
        'GPS unavailable in this browser — drag the map under the center pin.'
      );
      return;
    }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextPt: LatLngPoint = {
          lat: roundCoord(pos.coords.latitude, 6),
          lng: roundCoord(pos.coords.longitude, 6),
        };
        panMapTo(nextPt, 'My Current GPS Location');
        setGeoNotice(
          `GPS locked (±${Math.round(pos.coords.accuracy || 0)}m)`
        );
        setIsLocating(false);
      },
      (err) => {
        setIsLocating(false);
        setGeoNotice(
          err.code === 1
            ? 'Location permission denied — drag the map to place the center pin.'
            : 'GPS timed out — drag the map to place the center pin.'
        );
      },
      HIGH_ACCURACY_GPS_OPTIONS
    );
  }, [panMapTo]);

  const handleCenterSettled = useCallback((center: LatLngPoint) => {
    setIsPanningMap(false);
    setDropoffCoords((prev) => {
      if (
        Math.abs(prev.lat - center.lat) < 0.00001 &&
        Math.abs(prev.lng - center.lng) < 0.00001
      ) {
        return prev;
      }
      setDropoffLabel(
        `Dropoff (${formatCoordinates(center.lat, center.lng, 4)})`
      );
      setGeoNotice(null);
      return center;
    });
  }, []);

  return (
    <div
      data-testid="print-pnd-delivery-picker"
      className="space-y-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
    >
      {/* Header + Use My GPS CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <RouteIcon className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[var(--ps-text)]">
              Move Map to Set Delivery Pin
            </p>
            <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
              Point A: {shopTitle}
              {shopLocality ? ` (${shopLocality})` : ''} → Drag map under center crosshair
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={isLocating}
          data-testid="print-pnd-gps-btn"
          onClick={handleUseMyGps}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer"
        >
          {isLocating ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Navigation className="h-3.5 w-3.5" />
          )}
          <span>{isLocating ? 'Locating…' : 'Use My GPS'}</span>
        </button>
      </div>

      {/* Interactive Movable Map with Fixed Centered Crosshair Pin (Point B) */}
      <div className="relative h-52 sm:h-60 w-full overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)]">
        {apiKeyAvailable ? (
          <GoogleMap
            key={`pnd-picker-${mapId}-${effectiveCloudConfig.variant}`}
            id={`pnd-picker-${mapId}`}
            defaultCenter={dropoffCoords}
            defaultZoom={15}
            mapTypeId={effectiveCloudConfig.mapTypeId}
            styles={effectiveCloudConfig.clientStyles}
            backgroundColor={effectiveCloudConfig.backgroundColor}
            gestureHandling="greedy"
            disableDefaultUI={true}
            zoomControl={true}
            clickableIcons={false}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            onClick={(ev) => {
              const ll = ev.detail?.latLng;
              if (ll) {
                panMapTo({ lat: ll.lat, lng: ll.lng });
              }
            }}
            className="h-full w-full"
          >
            {/* Point A: Fixed Print Shop Pickup */}
            <Marker
              position={shopCoords}
              title={`Pickup (Shop): ${shopTitle}`}
              label={{ text: 'A', color: '#ffffff', fontWeight: 'bold' }}
            />

            <CenterPickerController
              mapId={`pnd-picker-${mapId}`}
              origin={shopCoords}
              destination={dropoffCoords}
              panRequest={panRequest}
              onPanStart={() => setIsPanningMap(true)}
              onCenterSettled={handleCenterSettled}
              onRouteMetrics={(distKm) => {
                if (distKm && distKm > 0) {
                  setQuoteDistanceKm(distKm);
                }
              }}
            />
          </GoogleMap>
        ) : (
          <InteractiveVectorMap
            listings={[]}
            selectedListing={null}
            onSelectListing={() => {}}
            mapStyle={mapStyle}
            mapAppearance={effectiveCloudConfig.variant}
            center={dropoffCoords}
            defaultCenter={shopCoords}
            zoom={15}
            routeOrigin={shopCoords}
            routeDestination={dropoffCoords}
            onMapClickLatLng={(pt) => panMapTo(pt)}
          />
        )}

        {/* Fixed Centered Crosshair Overlay for Dropoff Point B */}
        <div
          data-testid="print-pnd-center-crosshair"
          className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
        >
          <div className="relative flex flex-col items-center">
            {/* Floating Pin Head (lifts slightly while panning) */}
            <div
              className={`-translate-y-4 flex flex-col items-center transition-transform duration-150 ${
                isPanningMap ? '-translate-y-6 scale-105' : ''
              }`}
            >
              <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-extrabold text-white shadow-md whitespace-nowrap">
                {isPanningMap ? 'Drop here' : 'B · Deliver here'}
              </span>
              <div className="mt-0.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-emerald-600 text-white shadow-lg">
                <MapPin className="h-3.5 w-3.5" />
              </div>
              <div className="h-2.5 w-0.5 bg-emerald-700" />
            </div>

            {/* Exact Ground Target Crosshair Dot */}
            <div className="-mt-4 flex items-center justify-center">
              <span className="h-3 w-3 rounded-full border-2 border-white bg-emerald-600 shadow-xs" />
            </div>
          </div>
        </div>

        {/* Map Legend Overlay */}
        <div className="pointer-events-none absolute top-2 left-2 z-10 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)] shadow-xs">
            <Store className="h-3 w-3 text-theme-primary" />
            <span>A: Shop</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 shadow-xs">
            <Crosshair className="h-3 w-3" />
            <span>B: Center pin</span>
          </span>
        </div>

        {/* Live Coordinates Pill */}
        <div className="pointer-events-none absolute bottom-2 left-2 z-10 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ps-text-muted)] shadow-xs tabular-nums">
          {formatCoordinates(dropoffCoords.lat, dropoffCoords.lng, 4)}
        </div>
      </div>

      {geoNotice && (
        <p className="text-[11px] font-medium text-[var(--ps-text-muted)]">
          {geoNotice}
        </p>
      )}

      {/* Live Distance & Estimate Readout + Landmark Note */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-xs">
          <div className="flex items-center gap-1.5 text-[var(--ps-text-muted)]">
            <Truck className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
            <span>
              ~
              <strong className="text-[var(--ps-text)] tabular-nums">
                {quoteDistanceKm.toFixed(1)} km
              </strong>
            </span>
          </div>
          <span
            data-testid="print-pnd-est-fee"
            className="inline-flex items-center gap-1 font-mono font-bold text-emerald-700 dark:text-emerald-300 tabular-nums"
          >
            {isQuotingFee && <Loader2 className="h-3 w-3 animate-spin" />}
            <span>Est. ₹{quoteFeeInr} via Pick N Drop</span>
          </span>
        </div>

        <input
          type="text"
          data-testid="print-pnd-landmark-input"
          value={landmark}
          onChange={(e) => setLandmark(e.target.value.slice(0, 160))}
          placeholder="Landmark / dropoff note (e.g. Near Rengkai Church gate)"
          className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-1 focus:ring-theme-primary"
        />
      </div>

      {/* Mandatory Unambiguous Separate-Billing Notice */}
      <div
        data-testid="print-pnd-separate-billing-notice"
        className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 flex items-start gap-2 text-xs text-amber-950 dark:text-amber-200"
      >
        <Info className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
        <div className="space-y-0.5 leading-relaxed">
          <p className="font-bold">
            Billed Separately — Print today, Pick N Drop on rider dispatch
          </p>
          <p className="text-[11px] opacity-95">
            Today&apos;s Protected UPI payment covers your{' '}
            <strong>print job (+ optional ₹10 Sealed Privacy Envelope)</strong>{' '}
            only. Pick N Drop delivery (est.{' '}
            <strong className="tabular-nums">₹{quoteFeeInr}</strong>) is billed
            separately when your prints are ready and you dispatch the rider from
            My Activity.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 text-[10px] font-medium text-[var(--ps-text-muted)]">
        <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
        <span>
          Your dropoff pin &amp; landmark are pre-filled automatically when booking your Pick N Drop rider.
        </span>
      </div>
    </div>
  );
}

export default PrintPndDeliveryPicker;
