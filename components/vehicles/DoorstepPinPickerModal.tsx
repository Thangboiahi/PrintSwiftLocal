'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Check, LocateFixed, MapPin, X } from 'lucide-react';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';

export interface DoorstepPinValue {
  lat: number;
  lng: number;
  address?: string;
}

export interface DoorstepPinPickerModalProps {
  isOpen: boolean;
  leg: 'pickup' | 'dropoff';
  title: string;
  subtitle?: string;
  initialCoords?: DoorstepPinValue | null;
  anchor?: { lat: number; lng: number; label: string } | null;
  radiusKm?: number | null;
  areaNote?: string | null;
  onConfirm: (pin: DoorstepPinValue) => void;
  onClose: () => void;
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

export function DoorstepPinPickerModal({
  isOpen,
  leg,
  title,
  subtitle,
  initialCoords,
  anchor,
  radiusKm,
  areaNote,
  onConfirm,
  onClose,
}: DoorstepPinPickerModalProps) {
  const mounted = useHydrated();
  const defaultLat = initialCoords?.lat ?? anchor?.lat ?? 24.3335;
  const defaultLng = initialCoords?.lng ?? anchor?.lng ?? 93.6978;

  const [coords, setCoords] = useState<{ lat: number; lng: number }>({
    lat: defaultLat,
    lng: defaultLng,
  });
  const [address, setAddress] = useState<string>(initialCoords?.address || '');
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setCoords({
        lat: initialCoords?.lat ?? anchor?.lat ?? 24.3335,
        lng: initialCoords?.lng ?? anchor?.lng ?? 93.6978,
      });
      setAddress(initialCoords?.address || '');
      setGpsError(null);
    }
  }, [isOpen, initialCoords, anchor]);

  useModalLock(isOpen, onClose);

  // Capture-phase Escape closes ONLY this z-[116] map picker, keeping BusSeatBookingModal open!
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

  const distanceFromAnchorKm = useMemo(() => {
    if (!anchor || !Number.isFinite(anchor.lat) || !Number.isFinite(anchor.lng)) {
      return null;
    }
    return haversineKm(anchor.lat, anchor.lng, coords.lat, coords.lng);
  }, [anchor, coords]);

  const isOutOfRadius =
    radiusKm != null &&
    radiusKm > 0 &&
    distanceFromAnchorKm != null &&
    distanceFromAnchorKm > radiusKm;

  const handleUseGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('GPS is not available on this device. Tap the map to drop a pin.');
      return;
    }
    setLocatingGps(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setLocatingGps(false);
      },
      () => {
        setGpsError('Location permission denied or unavailable. Drop your pin manually on the map.');
        setLocatingGps(false);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
    );
  };

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[116] flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={title}
          data-testid={`doorstep-pin-modal-${leg}`}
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
            className="relative z-10 flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl sm:rounded-2xl"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-[var(--ps-border)] px-4 py-3.5 shrink-0">
              <div className="min-w-0">
                <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-[var(--ps-text)]">
                  <MapPin className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                  <span>{title}</span>
                </h3>
                {subtitle && (
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">{subtitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close map picker"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
              {/* Quick GPS + Distance Pill */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleUseGps}
                  disabled={locatingGps}
                  data-testid={`doorstep-pin-gps-${leg}`}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)] px-3 text-xs font-extrabold text-[var(--ps-accent)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  <LocateFixed className={`h-3.5 w-3.5 ${locatingGps ? 'animate-spin' : ''}`} />
                  <span>{locatingGps ? 'Locating…' : 'Use My GPS Location'}</span>
                </button>

                {distanceFromAnchorKm != null && (
                  <span
                    data-testid={`doorstep-pin-distance-${leg}`}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-bold tabular-nums ${
                      isOutOfRadius
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {distanceFromAnchorKm.toFixed(1)} km from {anchor?.label || 'stand'}
                    {radiusKm ? ` (max ${radiusKm} km)` : ''}
                  </span>
                )}
              </div>

              {gpsError && (
                <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  {gpsError}
                </p>
              )}

              {areaNote && !isOutOfRadius && (
                <p className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px] text-[var(--ps-text-muted)]">
                  Service area: <strong className="text-[var(--ps-text)]">{areaNote}</strong>
                </p>
              )}

              {isOutOfRadius && (
                <div
                  role="alert"
                  data-testid={`doorstep-pin-radius-warning-${leg}`}
                  className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-extrabold">Outside service radius.</span>{' '}
                    Please move your pin within {radiusKm} km of {anchor?.label || 'the stand'} or switch to a Standard Stop.
                  </div>
                </div>
              )}

              <MapCoordinatePicker
                mode="point"
                coordinates={coords}
                onChangeCoordinates={(next) => setCoords(next)}
                zoom={14}
                label={`Tap or drag pin to exact ${leg === 'pickup' ? 'pickup' : 'drop-off'} gate`}
              />

              <div>
                <label className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]">
                  Area / Locality Name (Optional)
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={
                    leg === 'pickup'
                      ? 'e.g. Elim Veng, Churachandpur'
                      : 'e.g. Zarkawt, Aizawl'
                  }
                  data-testid={`doorstep-pin-address-${leg}`}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
                />
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-2 border-t border-[var(--ps-border)] bg-[var(--ps-bg)]/65 px-4 py-3 shrink-0">
              <span className="font-mono text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isOutOfRadius}
                  data-testid={`doorstep-pin-confirm-${leg}`}
                  onClick={() => {
                    onConfirm({
                      lat: Number(coords.lat.toFixed(6)),
                      lng: Number(coords.lng.toFixed(6)),
                      address: address.trim() || undefined,
                    });
                    onClose();
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-theme-primary px-4 text-xs font-extrabold text-[hsl(var(--color-primary-foreground))] disabled:opacity-45 cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Confirm Pin</span>
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
