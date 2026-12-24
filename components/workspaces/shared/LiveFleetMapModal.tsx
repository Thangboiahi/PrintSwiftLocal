'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { APIProvider, Map as GoogleMap, useMap } from '@vis.gl/react-google-maps';
import { Bus, Car, MapPin, Navigation, Radio, RefreshCw, Truck, X } from 'lucide-react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase/client';
import { useModalLock } from '@/hooks/useModalLock';
import { buildLiveTrackingUrl, formatStaleAge } from '@/lib/map/live-navigation';

export interface HubFleetUnit {
  entity_type: 'driver_shift' | 'pnd_delivery' | 'bus_schedule' | 'vehicle_booking';
  entity_id: string;
  lat: number;
  lng: number;
  heading: number | null;
  speed_kmh: number | null;
  active_stage: string | null;
  next_stop_name: string | null;
  eta_mins: number | null;
  distance_remaining_km: number | null;
  stale_seconds: number;
  updated_at: string;
  label: string;
  vehicle_type: string;
  status: string;
}

const DEFAULT_CENTER = { lat: 24.3335, lng: 93.6978 };

function FleetMarkersLayer({
  units,
  selectedId,
  onSelect,
}: {
  units: HubFleetUnit[];
  selectedId: string | null;
  onSelect: (unit: HubFleetUnit) => void;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    const markers: google.maps.Marker[] = [];
    const bounds = new google.maps.LatLngBounds();

    units.forEach((u) => {
      const color =
        u.entity_type === 'bus_schedule'
          ? '#7c3aed'
          : u.entity_type === 'pnd_delivery'
            ? '#0284c7'
            : u.entity_type === 'vehicle_booking'
              ? '#f59e0b'
              : '#10b981';

      const marker = new google.maps.Marker({
        position: { lat: u.lat, lng: u.lng },
        map,
        title: u.label,
        zIndex: selectedId === u.entity_id ? 1000 : 900,
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: selectedId === u.entity_id ? 11 : 8,
          fillColor: color,
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 2.5,
        },
      });
      marker.addListener('click', () => onSelect(u));
      markers.push(marker);
      bounds.extend({ lat: u.lat, lng: u.lng });
    });

    if (units.length >= 2) {
      map.fitBounds(bounds, 56);
    } else if (units.length === 1) {
      map.panTo({ lat: units[0].lat, lng: units[0].lng });
      map.setZoom(15);
    }

    return () => {
      markers.forEach((m) => m.setMap(null));
    };
  }, [map, units, selectedId, onSelect]);

  return null;
}

function UnitIcon({ type }: { type: HubFleetUnit['entity_type'] }) {
  if (type === 'bus_schedule') return <Bus className="w-4 h-4 text-violet-600 dark:text-violet-400" />;
  if (type === 'pnd_delivery') return <Truck className="w-4 h-4 text-sky-600 dark:text-sky-400" />;
  if (type === 'vehicle_booking') return <Car className="w-4 h-4 text-amber-600 dark:text-amber-400" />;
  return <Navigation className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />;
}

/**
 * v42c — Hub-Scoped Live Fleet Dispatch Map Modal for Mediators & Hub Managers.
 * Queries `get_hub_live_fleet_positions(hubId)` strictly inside the caller's hub.
 */
export function LiveFleetMapModal({
  open,
  hubId,
  hubName = 'Active Hub',
  onClose,
}: {
  open: boolean;
  hubId: string | null | undefined;
  hubName?: string;
  onClose: () => void;
}) {
  const [units, setUnits] = useState<HubFleetUnit[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selected, setSelected] = useState<HubFleetUnit | null>(null);

  useModalLock(open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const loadFleet = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc('get_hub_live_fleet_positions', {
        p_hub_id: hubId || null,
      });
      if (error) {
        setErrorMsg(error.message || 'Unable to load live fleet positions.');
        return;
      }
      const res = data as { ok?: boolean; units?: HubFleetUnit[] } | null;
      setUnits(Array.isArray(res?.units) ? res.units : []);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setLoading(false);
    }
  }, [open, hubId]);

  useEffect(() => {
    if (!open) return;
    void loadFleet();
    const timer = window.setInterval(() => void loadFleet(), 15_000);
    return () => window.clearInterval(timer);
  }, [open, loadFleet]);

  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || '';
  const mapId = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID || undefined;

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[94] flex items-center justify-center bg-black/55 backdrop-blur-xs p-2 sm:p-4"
          data-testid="live-fleet-map-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Live Fleet Dispatch Map"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            className="w-full max-w-4xl h-[88vh] max-h-[760px] flex flex-col rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--ps-border)]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400">
                  <Radio className="w-4 h-4 animate-pulse" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-extrabold truncate">Live Fleet Map · {hubName}</h2>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    {units.length} active unit{units.length === 1 ? '' : 's'} (last 15 min) · Hub-scoped dispatch view
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void loadFleet()}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] hover:bg-[var(--ps-surface)]"
                  title="Refresh fleet"
                  aria-label="Refresh live fleet"
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close live fleet map"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--ps-surface-alt)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Map + Sidebar */}
            <div className="flex-1 flex flex-col sm:flex-row min-h-0 overflow-hidden">
              <div className="relative flex-1 min-h-[240px] bg-[var(--ps-surface-alt)]">
                {apiKey ? (
                  <APIProvider apiKey={apiKey}>
                    <GoogleMap
                      defaultCenter={DEFAULT_CENTER}
                      defaultZoom={13}
                      mapId={mapId}
                      disableDefaultUI
                      gestureHandling="greedy"
                      className="h-full w-full"
                    >
                      <FleetMarkersLayer
                        units={units}
                        selectedId={selected?.entity_id ?? null}
                        onSelect={setSelected}
                      />
                    </GoogleMap>
                  </APIProvider>
                ) : (
                  <div className="h-full w-full flex items-center justify-center text-xs text-[var(--ps-text-muted)]">
                    <MapPin className="w-5 h-5 mr-1.5" /> Map preview unavailable
                  </div>
                )}
                {errorMsg && (
                  <div className="absolute top-3 left-3 right-3 rounded-xl border border-rose-500/40 bg-[var(--ps-surface)]/95 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-300 shadow-lg">
                    {errorMsg}
                  </div>
                )}
              </div>

              {/* Active Units List */}
              <div className="w-full sm:w-72 border-t sm:border-t-0 sm:border-l border-[var(--ps-border)] flex flex-col min-h-[180px] max-h-[42vh] sm:max-h-none bg-[var(--ps-surface)]">
                <div className="px-3 py-2 border-b border-[var(--ps-border)] flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  <span>Active Units</span>
                  <span className="ml-auto inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Auto 15s
                  </span>
                </div>
                <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-[var(--ps-border)]">
                  {units.length === 0 ? (
                    <div className="p-4 text-center text-xs text-[var(--ps-text-muted)]">
                      No riders or vehicles are actively broadcasting right now.
                    </div>
                  ) : (
                    units.map((u) => {
                      const trackUrl =
                        u.entity_type === 'pnd_delivery'
                          ? buildLiveTrackingUrl('pnd', u.entity_id)
                          : u.entity_type === 'bus_schedule'
                            ? buildLiveTrackingUrl('bus', u.entity_id)
                            : u.entity_type === 'vehicle_booking'
                              ? buildLiveTrackingUrl('vehicle', u.entity_id)
                              : null;

                      return (
                        <button
                          key={`${u.entity_type}:${u.entity_id}`}
                          type="button"
                          onClick={() => setSelected(u)}
                          className={`w-full text-left p-3 hover:bg-[var(--ps-surface-alt)] transition-colors ${
                            selected?.entity_id === u.entity_id ? 'bg-[var(--ps-surface-alt)]' : ''
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            <div className="mt-0.5 shrink-0">
                              <UnitIcon type={u.entity_type} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-extrabold truncate">{u.label}</p>
                              <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                                {u.active_stage || u.status} · {formatStaleAge(u.stale_seconds)}
                              </p>
                              {trackUrl && (
                                <Link
                                  href={trackUrl}
                                  className="mt-1 inline-flex text-[10px] font-bold text-sky-600 dark:text-sky-400 hover:underline"
                                >
                                  Open Live Tracker →
                                </Link>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
