'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Bus, ChevronRight, MapPin, Navigation, X } from 'lucide-react';
import { useModalLock } from '@/hooks/useModalLock';
import { buildInAppDirectionsUrl } from '@/lib/map/directions';

export interface StandDrawerVehicle {
  id: string;
  title: string;
  category: string;
  priceLabel: string;
  seats?: number | null;
  routeLine?: string | null;
  nextDepartureLabel?: string | null;
}

export interface VehicleStandDrawerProps {
  open: boolean;
  standName: string;
  standAddress?: string | null;
  standPageHref?: string | null;
  standPageLabel?: string | null;
  lat: number;
  lng: number;
  vehicles: StandDrawerVehicle[];
  onClose: () => void;
}

const VEHICLE_ENUM_LABELS: Record<string, string> = {
  per_seat: 'Per-Seat Scheduled',
  'per seat': 'Per-Seat Scheduled',
  full_vehicle: 'Private Charter',
  'full vehicle': 'Private Charter',
  both: 'Scheduled & Charter',
  ac_bus: 'AC Coach Bus',
  non_ac_bus: 'Intercity Bus',
  semi_sleeper: 'Semi-Sleeper Bus',
  sumo_cruiser: 'Intercity Sumo',
  winger_van: 'Winger / Traveller',
  bolero_4wd: 'Bolero 4WD',
  cab_sedan: 'Cab / Sedan',
  two_wheeler: 'Two-Wheeler',
  vehicle: 'Fleet Vehicle',
};

function humanizeStandVehicleCategory(raw: string | null | undefined): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 'Fleet Vehicle';
  const key = trimmed.toLowerCase();
  if (VEHICLE_ENUM_LABELS[key]) return VEHICLE_ENUM_LABELS[key];
  const underscored = key.replace(/\s+/g, '_');
  if (VEHICLE_ENUM_LABELS[underscored]) return VEHICLE_ENUM_LABELS[underscored];
  if (/mini\s*van\s*\/?\s*alto/i.test(trimmed)) return 'Intercity Cab';
  if (trimmed.includes('_')) {
    return trimmed
      .split('_')
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
      .join(' ');
  }
  return trimmed;
}

export function VehicleStandDrawer({
  open,
  standName,
  standAddress,
  standPageHref,
  standPageLabel,
  lat,
  lng,
  vehicles,
  onClose,
}: VehicleStandDrawerProps) {
  useModalLock(open, onClose);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Vehicles at ${standName}`}
          data-testid="vehicle-stand-drawer"
          className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-xs"
          />
          <motion.div
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="relative z-10 w-full max-w-lg max-h-[85dvh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl overflow-hidden"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--ps-border)] px-4 py-3.5">
              <div className="min-w-0">
                <p className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent)]">
                  <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>
                    Shared Stand · {vehicles.length} Vehicle{vehicles.length === 1 ? '' : 's'}
                  </span>
                </p>
                <h2 className="text-base font-extrabold truncate">{standName}</h2>
                {standAddress && (
                  <p className="text-xs text-[var(--ps-text-muted)] truncate">{standAddress}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close stand drawer"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-2.5">
              {vehicles.map((v) => {
                const categoryLabel = humanizeStandVehicleCategory(v.category);
                return (
                  <Link
                    key={v.id}
                    href={`/vehicles/${encodeURIComponent(v.id)}`}
                    onClick={onClose}
                    className="flex items-center justify-between gap-3 min-h-[64px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 hover:border-[var(--ps-accent)] transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
                        <Bus className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-extrabold truncate">{v.title}</p>
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--ps-text-muted)]">
                          <span className="font-semibold">{categoryLabel}</span>
                          {v.seats ? (
                            <>
                              <span aria-hidden="true" className="opacity-50">·</span>
                              <span className="shrink-0">{v.seats} seats</span>
                            </>
                          ) : null}
                        </div>
                        {(v.routeLine || v.nextDepartureLabel) && (
                          <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                            {[v.routeLine, v.nextDepartureLabel ? `Next: ${v.nextDepartureLabel}` : null]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-mono text-xs font-extrabold text-[var(--ps-accent)] whitespace-nowrap">
                        {v.priceLabel}
                      </span>
                      <ChevronRight
                        className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0"
                        aria-hidden="true"
                      />
                    </div>
                  </Link>
                );
              })}
            </div>

            <div className="border-t border-[var(--ps-border)] p-3 flex flex-wrap items-center gap-2">
              {standPageHref && (
                <Link
                  href={standPageHref}
                  onClick={onClose}
                  data-testid="stand-drawer-page-link"
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                >
                  <span>{standPageLabel || 'View Stand Page'}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </Link>
              )}
              <Link
                href={buildInAppDirectionsUrl({ lat, lng, label: standName })}
                onClick={onClose}
                data-testid="stand-drawer-directions-link"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-xs font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))]"
              >
                <Navigation className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Directions to Stand</span>
              </Link>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
