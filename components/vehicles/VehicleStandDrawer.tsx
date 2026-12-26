'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Bus, ExternalLink, MapPin, Navigation, X } from 'lucide-react';
import { useModalLock } from '@/hooks/useModalLock';
import { buildInAppDirectionsUrl } from '@/lib/map/directions';

export interface StandDrawerVehicle {
  id: string;
  title: string;
  category: string;
  priceLabel: string;
  seats?: number | null;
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
                  <MapPin className="h-3 w-3" />
                  Shared Stand · {vehicles.length} Vehicle{vehicles.length === 1 ? '' : 's'}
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
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-2.5">
              {vehicles.map((v) => (
                <Link
                  key={v.id}
                  href={`/vehicles/${encodeURIComponent(v.id)}`}
                  onClick={onClose}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 hover:border-[var(--ps-accent)] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
                      <Bus className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold truncate">{v.title}</p>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        {v.category.replace(/_/g, ' ')}
                        {v.seats ? ` · ${v.seats} seats` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-xs font-extrabold text-[var(--ps-accent)]">
                      {v.priceLabel}
                    </span>
                    <ExternalLink className="h-4 w-4 text-[var(--ps-text-muted)]" />
                  </div>
                </Link>
              ))}
            </div>

            <div className="border-t border-[var(--ps-border)] p-3 flex flex-wrap items-center gap-2">
              {standPageHref && (
                <Link
                  href={standPageHref}
                  onClick={onClose}
                  data-testid="stand-drawer-page-link"
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>{standPageLabel || 'View Stand Page'}</span>
                </Link>
              )}
              <Link
                href={buildInAppDirectionsUrl({ lat, lng, label: standName })}
                onClick={onClose}
                data-testid="stand-drawer-directions-link"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-xs font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))]"
              >
                <Navigation className="h-4 w-4" />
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
