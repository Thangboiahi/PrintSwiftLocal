'use client';

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Compass, Layers, MapPin, X } from 'lucide-react';
import {
  ListingLocationMap,
  type LatLngPoint,
} from '@/components/maps/ListingLocationMap';
import { useModalLock } from '@/hooks/useModalLock';
import { formatDbEnumLabel } from '@/lib/formatters/enum-labels';

export interface InspectPinTarget {
  id: string;
  title: string;
  locality?: string | null;
  address?: string | null;
  coordinates?: { lat: number; lng: number } | null;
  boundaryPolygon?: LatLngPoint[] | null;
  boundaryGeoJson?: unknown;
  listingVertical?: string | null;
  status?: string | null;
  lifecycleStatus?: string | null;
}

export interface InspectPinModalProps {
  target: InspectPinTarget | null;
  onClose: () => void;
}

function hasValidCoordinates(
  coords?: { lat: number; lng: number } | null
): coords is { lat: number; lng: number } {
  return Boolean(
    coords &&
      Number.isFinite(coords.lat) &&
      Number.isFinite(coords.lng) &&
      !(coords.lat === 0 && coords.lng === 0)
  );
}

/**
 * Compact read-only coordinate & polygon inspector modal for unpublished/draft
 * listings so reviewers can verify pin placement without navigating to `/explore`.
 */
export function InspectPinModal({ target, onClose }: InspectPinModalProps) {
  const isOpen = Boolean(target);
  useModalLock(isOpen, onClose);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!target || typeof document === 'undefined') return null;

  const validCoords = hasValidCoordinates(target.coordinates)
    ? target.coordinates
    : null;
  const hasBoundary =
    Boolean(target.boundaryGeoJson) ||
    Boolean(target.boundaryPolygon && target.boundaryPolygon.length >= 3);
  const statusLabel = formatDbEnumLabel(
    target.lifecycleStatus || target.status || 'draft',
    'Draft'
  );

  return createPortal(
    <div
      data-testid="inspect-pin-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Inspect Pin — ${target.title}`}
      className="fixed inset-0 z-[97] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex w-full max-w-xl max-h-[90dvh] flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                <MapPin className="h-3 w-3" />
                Inspect Pin
              </span>
              <span className="rounded-full border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                {statusLabel}
              </span>
              {hasBoundary && (
                <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/35 bg-violet-500/12 px-2 py-0.5 text-[10px] font-bold text-violet-700 dark:text-violet-300">
                  <Layers className="h-3 w-3" />
                  Polygon Attached
                </span>
              )}
            </div>
            <h3 className="mt-1 text-sm font-extrabold text-[var(--ps-text)] truncate">
              {target.title}
            </h3>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close pin preview"
            data-testid="inspect-pin-close-btn"
            className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Map Preview Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-[var(--ps-text-muted)] min-w-0">
              <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
              <span className="truncate font-medium text-[var(--ps-text)]">
                {[target.locality, target.address].filter(Boolean).join(' · ') ||
                  'Churachandpur'}
              </span>
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[var(--ps-text-muted)] tabular-nums shrink-0">
              <Compass className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              {validCoords
                ? `${validCoords.lat.toFixed(6)}, ${validCoords.lng.toFixed(6)}`
                : 'No exact coordinates'}
            </span>
          </div>

          <ListingLocationMap
            listingId={target.id}
            title={target.title}
            locality={target.locality}
            address={target.address}
            coordinates={validCoords}
            boundaryPolygon={target.boundaryPolygon}
            boundaryGeoJson={target.boundaryGeoJson}
            listingVertical={target.listingVertical}
            showExactPin={true}
            showPickNDrop={false}
            compact={true}
            exploreHrefOverride={null}
          />
        </div>
      </div>
    </div>,
    document.body
  );
}

export default InspectPinModal;
