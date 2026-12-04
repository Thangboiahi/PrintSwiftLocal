'use client';

/**
 * Pick N Drop fullscreen HUD.
 *
 * Shown only while the Explore map is fullscreen AND Pick N Drop mode is open
 * (the docked sheet / side panel are unmounted in fullscreen). Collapsed it is
 * a single floating bar: "Point A → Point B", live distance, vehicle and fare.
 * Expanded it becomes a bottom sheet that hosts the real <PickNDropPanel />, so
 * service switching (Parcel / Taxi / LPG), vehicle tiers, live server quotes
 * and the booking + UPI payment submit flow are the exact same code path as the
 * docked panel — nothing about pricing or booking is re-implemented here.
 *
 * The panel stays mounted (just visually hidden) while collapsed so form input,
 * live quotes and the reported fare survive collapse/expand.
 *
 * Feedback-loop guard: the panel's `initial*` props are seeds read on mount (and
 * the vehicle seed re-hydrates whenever it changes). The HUD therefore captures
 * them ONCE and only hands the latest service/vehicle back to the parent when it
 * unmounts (fullscreen exit → docked panel resumes them). Feeding every
 * onDraftMetaChange straight back into `initialVehicleSlug` of the same mounted
 * panel ping-ponged between the fallback and hydrated vehicle.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, Truck, X } from 'lucide-react';
import {
  PickNDropPanel,
  type PickNDropPanelProps,
} from '@/components/pickndrop/PickNDropPanel';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { getActiveModalLockCount, useModalLock } from '@/hooks/useModalLock';
import {
  FALLBACK_VEHICLE_TYPES,
  SERVICE_MODE_META,
  type DeliveryServiceMode,
  type DeliveryTripType,
  type PickNDropPoint,
} from '@/lib/pick-n-drop/types';

export interface PickNDropFullscreenHudProps {
  /** Props forwarded verbatim to the embedded PickNDropPanel. */
  panelProps: Omit<PickNDropPanelProps, 'onDraftMetaChange' | 'showPanelHeader'>;
  /** Live fare (₹) of the selected vehicle, as reported by the panel. */
  activeFareInr: number | null;
  /**
   * Visually hide the HUD (e.g. while the crosshair A/B picker owns the bottom of
   * the map). The panel stays mounted so nothing typed is lost.
   */
  isSuppressed?: boolean;
  /** Monotonic signal from the parent floating PnD button to expand the HUD sheet. */
  expandSignal?: number;
  /** Explicit clear & close action invoked only from the HUD × button. */
  onClear?: () => void;
  /** Keeps the parent's service/vehicle in sync so the docked panel resumes them. */
  onServiceModeChange?: (mode: DeliveryServiceMode) => void;
  onVehicleSlugChange?: (slug: string | null) => void;
}

type HudDraftMeta = {
  serviceType: DeliveryServiceMode;
  tripMode: DeliveryTripType;
  vehicleTypeSlug: string | null;
};

const HUD_SERVICE_OPTIONS: { mode: DeliveryServiceMode; label: string }[] = [
  { mode: 'parcel', label: 'Parcel' },
  { mode: 'passenger', label: 'Taxi' },
  { mode: 'gas', label: 'LPG' },
];

function readModes(value: unknown): string[] | null {
  return Array.isArray(value) ? value.map((m) => String(m)) : null;
}

function shortPointLabel(point: PickNDropPoint | null, fallback: string): string {
  const raw = point?.label?.trim();
  if (!raw) return fallback;
  const first = raw.split(',')[0]?.trim();
  return first || raw;
}

function formatDistance(km: number): string {
  if (!Number.isFinite(km) || km <= 0) return '';
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

export function PickNDropFullscreenHud({
  panelProps,
  activeFareInr,
  isSuppressed = false,
  expandSignal = 0,
  onClear,
  onServiceModeChange,
  onVehicleSlugChange,
}: PickNDropFullscreenHudProps) {
  const { hubVehicleRates, pndModes } = useAppConfig();
  const [isExpanded, setIsExpanded] = useState(false);
  const [meta, setMeta] = useState<HudDraftMeta | null>(null);

  // Seeds for the embedded panel: captured once on mount and only replaced on an
  // explicit HUD service switch (which remounts the panel via panelKey).
  const [seed, setSeed] = useState(() => ({
    serviceType: panelProps.initialServiceMode,
    tripMode: panelProps.initialTripType,
    vehicleTypeSlug: panelProps.initialVehicleSlug ?? null,
  }));
  const [panelKey, setPanelKey] = useState(0);

  // Latest reported meta, handed to the parent only on unmount.
  const latestMetaRef = useRef<HudDraftMeta | null>(null);
  const handoffRef = useRef({ onServiceModeChange, onVehicleSlugChange });
  useEffect(() => {
    handoffRef.current = { onServiceModeChange, onVehicleSlugChange };
  }, [onServiceModeChange, onVehicleSlugChange]);
  useEffect(
    () => () => {
      const latest = latestMetaRef.current;
      if (!latest) return;
      handoffRef.current.onServiceModeChange?.(latest.serviceType);
      handoffRef.current.onVehicleSlugChange?.(latest.vehicleTypeSlug);
    },
    []
  );

  const isSheetOpen = isExpanded && !isSuppressed;
  const collapse = useCallback(() => setIsExpanded(false), []);

  // Scroll lock + Android hardware/gesture back collapses the sheet.
  useModalLock(isSheetOpen, collapse);

  // Escape collapses — unless a modal stacked above (select, payment, tracker) owns it.
  useEffect(() => {
    if (!isSheetOpen || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (getActiveModalLockCount() > 1) return;
      setIsExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSheetOpen]);

  const handleExpand = useCallback(() => {
    setIsExpanded(true);
    // Body-portaled overlays (CustomSelectModal, UniversalPaymentModal) cannot paint
    // over a native-fullscreen child element. Drop the native layer only; the map's
    // CSS viewport-fill fullscreen stays active, so the user never leaves fullscreen.
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (expandSignal > 0) {
      handleExpand();
    }
  }, [expandSignal, handleExpand]);

  const handleDraftMetaChange = useCallback(
    (next: HudDraftMeta) => {
      latestMetaRef.current = next;
      setMeta(next);
    },
    []
  );

  // Modes switched off globally / for this hub (mirrors PickNDropPanel's gate).
  const disabledModes = useMemo(() => {
    const out = new Set<DeliveryServiceMode>();
    (pndModes || []).forEach((m) => {
      if (m && !m.enabled && m.unavailable_reason !== 'no_vehicle') {
        out.add(m.mode as DeliveryServiceMode);
      }
    });
    return out;
  }, [pndModes]);

  const activeServiceMode: DeliveryServiceMode =
    meta?.serviceType ?? seed.serviceType ?? 'parcel';

  const handleSwitchService = useCallback(
    (mode: DeliveryServiceMode) => {
      const current = latestMetaRef.current;
      if ((current?.serviceType ?? seed.serviceType) === mode) return;
      // Keep the vehicle when it serves the new mode, else the first one that does.
      const live = (hubVehicleRates || [])
        .filter((r) => r.is_enabled_in_hub !== false)
        .map((r) => ({
          slug: String(r.slug),
          id: String(r.vehicle_type_id),
          fare: Number(r.base_fare_inr ?? 0),
          modes: readModes(r.enabled_modes) ?? readModes(r.supported_modes),
        }))
        .sort((a, b) => a.fare - b.fare);
      const pool =
        live.length > 0
          ? live
          : FALLBACK_VEHICLE_TYPES.map((v) => ({
              slug: v.slug,
              id: v.id,
              fare: v.base_fare_inr,
              modes: v.supported_modes as string[] | null,
            }));
      const currentSlug = current?.vehicleTypeSlug ?? seed.vehicleTypeSlug;
      const currentVehicle = pool.find(
        (v) => v.slug === currentSlug || v.id === currentSlug
      );
      const servesMode = (v: (typeof pool)[number]) => !v.modes || v.modes.includes(mode);
      const nextSlug =
        currentVehicle && servesMode(currentVehicle)
          ? currentVehicle.slug
          : pool.find(servesMode)?.slug ?? currentSlug ?? null;
      const nextTrip: DeliveryTripType | undefined =
        mode === 'gas' ? 'two_way' : current?.tripMode ?? seed.tripMode;
      const nextMeta: HudDraftMeta | null = nextTrip
        ? { serviceType: mode, tripMode: nextTrip, vehicleTypeSlug: nextSlug }
        : null;
      if (nextMeta) {
        latestMetaRef.current = nextMeta;
        setMeta(nextMeta);
      }
      setSeed({ serviceType: mode, tripMode: nextTrip, vehicleTypeSlug: nextSlug });
      // PickNDropPanel reads service/trip/vehicle as mount-time seeds only, so
      // remount it; A/B points live in the parent and survive the remount.
      setPanelKey((k) => k + 1);
    },
    [hubVehicleRates, seed]
  );

  const vehicleName = useMemo(() => {
    const slug = meta?.vehicleTypeSlug;
    if (!slug) return null;
    const live = (hubVehicleRates || []).find(
      (r) => String(r.slug) === slug || String(r.vehicle_type_id) === slug
    );
    if (live?.name) return String(live.name);
    const fallback = FALLBACK_VEHICLE_TYPES.find(
      (v) => v.slug === slug || v.id === slug
    );
    return fallback?.name || slug.replace(/_/g, ' ');
  }, [meta?.vehicleTypeSlug, hubVehicleRates]);

  const { pickup, dropoff, routeMetrics, isRouting } = panelProps;
  const pointA = shortPointLabel(pickup, 'Set Point A');
  const pointB = shortPointLabel(dropoff, 'Set Point B');
  const distanceText = routeMetrics ? formatDistance(routeMetrics.distanceKm) : '';
  const serviceLabel = meta ? SERVICE_MODE_META[meta.serviceType].shortLabel : null;
  const fareText =
    pickup && dropoff && activeFareInr !== null ? `₹${activeFareInr}` : null;

  const summaryLine = (
    <div className="min-w-0 flex-1 text-left">
      <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-[var(--ps-text)]">
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-[9px] font-extrabold text-white">
          A
        </span>
        <span className="truncate">{pointA}</span>
        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" aria-hidden="true" />
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-500 text-[9px] font-extrabold text-white">
          B
        </span>
        <span className="truncate">{pointB}</span>
      </div>
      <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
        {isRouting && pickup && dropoff ? (
          <span
            className="dd-shimmer inline-block h-3 w-12 rounded"
            aria-label="Calculating route"
          />
        ) : distanceText ? (
          <span className="shrink-0 tabular-nums">{distanceText}</span>
        ) : null}
        {(vehicleName || serviceLabel) && (
          <span className="inline-flex min-w-0 items-center gap-1 truncate">
            {(distanceText || isRouting) && <span aria-hidden="true">·</span>}
            <Truck className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {[serviceLabel, vehicleName].filter(Boolean).join(' · ')}
            </span>
          </span>
        )}
      </div>
    </div>
  );

  return (
    <div
      data-testid="pnd-fullscreen-hud"
      data-state={isSheetOpen ? 'expanded' : 'collapsed'}
      className={`pointer-events-auto absolute bottom-4 inset-x-3 z-40 mx-auto max-w-xl flex flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl ${
        isSuppressed ? 'hidden' : ''
      } ${isSheetOpen ? 'max-h-[min(82dvh,calc(100%-2rem))]' : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      role="region"
      aria-label="Pick N Drop booking"
    >
      <div className="flex shrink-0 items-center gap-2 px-3 py-1.5">
        <button
          type="button"
          onClick={isSheetOpen ? collapse : handleExpand}
          aria-expanded={isSheetOpen}
          aria-controls="pnd-fullscreen-hud-body"
          data-testid="pnd-fullscreen-hud-toggle"
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
        >
          {summaryLine}
          {fareText ? (
            <span className="shrink-0 rounded-lg bg-[var(--ps-accent)] px-2 py-1 text-[13px] font-bold tabular-nums text-[var(--ps-accent-fg)]">
              {fareText}
            </span>
          ) : pickup && dropoff ? (
            <span
              className="dd-shimmer inline-block h-6 w-12 shrink-0 rounded-lg"
              aria-label="Calculating fare"
            />
          ) : null}
        </button>
        <button
          type="button"
          onClick={isSheetOpen ? collapse : handleExpand}
          aria-label={isSheetOpen ? 'Collapse Pick N Drop booking' : 'Expand Pick N Drop booking'}
          title={isSheetOpen ? 'Collapse' : 'Expand to book'}
          data-testid="pnd-fullscreen-hud-chevron"
          className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
        >
          {isSheetOpen ? (
            <ChevronDown className="h-5 w-5" aria-hidden="true" />
          ) : (
            <ChevronUp className="h-5 w-5" aria-hidden="true" />
          )}
        </button>
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear Pick N Drop route and exit"
            title="Clear & Exit Pick N Drop"
            data-testid="pnd-fullscreen-hud-clear-btn"
            className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {!isSheetOpen && (
        <div
          role="group"
          aria-label="Pick N Drop service"
          data-testid="pnd-fullscreen-hud-services"
          className="grid shrink-0 grid-cols-3 gap-1 border-t border-[var(--ps-border)] px-3 py-1.5"
        >
          {HUD_SERVICE_OPTIONS.map(({ mode, label }) => {
            const isActive = activeServiceMode === mode;
            const isDisabled = disabledModes.has(mode) && !isActive;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={isActive}
                disabled={isDisabled}
                onClick={() => handleSwitchService(mode)}
                data-testid={`pnd-fullscreen-hud-service-${mode}`}
                title={isDisabled ? `${SERVICE_MODE_META[mode].label} unavailable` : SERVICE_MODE_META[mode].label}
                className={`min-h-[44px] min-w-[44px] rounded-xl px-2 text-[12px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] disabled:cursor-not-allowed disabled:opacity-50 ${
                  isActive
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:bg-[var(--ps-border)]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      {/* Always mounted: keeps form state, live quotes and the reported fare alive while collapsed. */}
      <div
        id="pnd-fullscreen-hud-body"
        data-testid="pnd-fullscreen-hud-body"
        className={
          isSheetOpen
            ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-[var(--ps-border)] p-3 pb-6'
            : 'hidden'
        }
      >
        <PickNDropPanel
          key={panelKey}
          {...panelProps}
          initialServiceMode={seed.serviceType}
          initialTripType={seed.tripMode}
          initialVehicleSlug={seed.vehicleTypeSlug}
          showPanelHeader={false}
          onDraftMetaChange={handleDraftMetaChange}
        />
      </div>
    </div>
  );
}

export default PickNDropFullscreenHud;
