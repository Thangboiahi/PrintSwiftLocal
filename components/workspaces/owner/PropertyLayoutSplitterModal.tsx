'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Calculator,
  Check,
  Grid3x3,
  ImagePlus,
  Loader2,
  Lock,
  RotateCw,
  Trash2,
  View,
  X,
} from 'lucide-react';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { showToast } from '@/components/ui/ToastProvider';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import {
  compressFileDirect,
  revokeMediaDraftPreviews,
  uploadStagedListingMedia,
  type ListingMediaDraft,
  type StagedMediaItem,
} from '@/components/workspaces/shared/ListingMediaEditor';
import type { VirtualTourDraft } from '@/components/workspaces/owner/VirtualTourEditorModal';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { useAuth } from '@/lib/auth';
import { resolveLocalityCoordinates } from '@/lib/geography/localityTree';
import {
  EMPTY_PROPERTY_SLOT_SUMMARY,
  fetchPropertySlotSummary,
  type PropertySlotSummary,
} from '@/lib/monetization/property-slots';
import {
  clampInt,
  formatRotation,
  ringAreaSqft,
  ringToGeoJsonPolygon,
  splitLayoutIntoPlots,
  sqftToSangam,
  SPLITTER_MAX_COLS,
  SPLITTER_MAX_LANE_FT,
  SPLITTER_MAX_ROWS,
  SPLITTER_MIN_COLS,
  SPLITTER_MIN_ROWS,
} from '@/lib/real-estate/layout-splitter';
import { ROAD_SURFACE_LABELS } from '@/lib/real-estate/specs';
import { toPanoramaScenesJson, type PanoramaScene } from '@/lib/real-estate/virtual-tour';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import type { LatLngPoint } from '@/lib/types';

const LayoutSplitPreviewMap = dynamic(
  () => import('@/components/workspaces/owner/LayoutSplitPreviewMap').then((m) => m.LayoutSplitPreviewMap),
  { ssr: false, loading: () => <div className="dd-shimmer h-72 w-full rounded-2xl" /> }
);
const VirtualTourEditorModal = dynamic(
  () => import('@/components/workspaces/owner/VirtualTourEditorModal').then((m) => m.VirtualTourEditorModal),
  { ssr: false }
);

/**
 * v40s: Master Layout / Consecutive Plot Splitter (3-step custom stepper).
 *
 * Step 1 — Layout identity, locality, shared road + Patta/NOC specs, outer boundary polygon.
 * Step 2 — Turf grid split (rows × cols, lanes, rotation, include/skip) over satellite.
 * Step 3 — Per-plot number / price / availability / corner, ₹/sq.ft calculator,
 *          optional shared cover + 360° tour → ConfirmDialog → atomic
 *          `create_property_layout_with_plots` RPC (layout + child listings + profiles).
 */

export interface PropertyLayoutSplitterResult {
  layoutId: string;
  listingIds: string[];
  status: string;
  activePlots: number;
  center: LatLngPoint | null;
}

export interface PropertyLayoutSplitterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated?: (result: PropertyLayoutSplitterResult) => void;
  defaultHubId?: string | null;
}

type Availability = 'available' | 'under_offer' | 'sold_rented';
type StepKey = 1 | 2 | 3;

interface PlotOverride {
  plotNumber?: string;
  priceText?: string;
  availability?: Availability;
  isCorner?: boolean;
}

const AVAILABILITY_OPTIONS: Array<{ id: Availability; label: string; tone: string }> = [
  { id: 'available', label: 'Available', tone: 'border-emerald-500/60 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' },
  { id: 'under_offer', label: 'Under Offer', tone: 'border-amber-500/60 bg-amber-500/12 text-amber-700 dark:text-amber-300' },
  { id: 'sold_rented', label: 'Sold', tone: 'border-slate-400/60 bg-slate-500/12 text-slate-600 dark:text-slate-300' },
];

const PATTA_OPTIONS = [
  { value: 'verified_patta', label: 'Verified Patta (shared title)' },
  { value: 'village_authority', label: 'Village Authority / Chief allotment' },
  { value: 'leasehold', label: 'Leasehold' },
  { value: 'not_applicable', label: 'Not applicable' },
];

const SURFACE_OPTIONS = [
  { value: '', label: 'Not specified' },
  ...Object.entries(ROAD_SURFACE_LABELS).map(([value, label]) => ({ value, label })),
];

const STEPS: Array<{ key: StepKey; label: string }> = [
  { key: 1, label: 'Layout & Boundary' },
  { key: 2, label: 'Split Plots' },
  { key: 3, label: 'Price & Publish' },
];

const inputCls =
  'min-h-[44px] w-full rounded-xl border bg-[var(--ps-bg)] px-3.5 text-sm text-[var(--ps-text)] outline-none transition-colors focus:border-[var(--ps-accent)] focus:ring-2 focus:ring-[var(--ps-ring)]';

function parseNum(text: string): number | null {
  const cleaned = text.replace(/[,\s₹]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function formatInr(n: number): string {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

function centroidOf(ring: LatLngPoint[]): LatLngPoint | null {
  if (ring.length < 3) return null;
  const lat = ring.reduce((s, p) => s + p.lat, 0) / ring.length;
  const lng = ring.reduce((s, p) => s + p.lng, 0) / ring.length;
  return { lat, lng };
}

function FieldError({ show, message }: { show: boolean; message: string | null }) {
  if (!show || !message) return null;
  return <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">{message}</p>;
}

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
  testId,
  suffix,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
  testId: string;
  suffix?: string;
}) {
  return (
    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--ps-text-muted)]">{label}</p>
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          disabled={value <= min}
          onClick={() => onChange(Math.max(min, value - 1))}
          className="grid h-11 w-11 place-items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-lg font-bold text-[var(--ps-text)] disabled:opacity-40"
          data-testid={`${testId}-dec`}
        >
          −
        </button>
        <span className="min-w-[3ch] text-center text-lg font-bold tabular-nums text-[var(--ps-text)]" data-testid={`${testId}-value`}>
          {value}
          {suffix ? <span className="ml-0.5 text-xs font-semibold text-[var(--ps-text-muted)]">{suffix}</span> : null}
        </span>
        <button
          type="button"
          aria-label={`Increase ${label}`}
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
          className="grid h-11 w-11 place-items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-lg font-bold text-[var(--ps-text)] disabled:opacity-40"
          data-testid={`${testId}-inc`}
        >
          +
        </button>
      </div>
    </div>
  );
}

export function PropertyLayoutSplitterModal({
  isOpen,
  onClose,
  onCreated,
  defaultHubId,
}: PropertyLayoutSplitterModalProps) {
  const mounted = useHydrated();
  const titleId = useId();
  const { user } = useAuth();
  const { config } = useAppConfig();
  const hubCenter = useMemo<LatLngPoint>(
    () => ({
      lat: config.activeHub?.center_lat || 24.3335,
      lng: config.activeHub?.center_lng || 93.6978,
    }),
    [config.activeHub]
  );
  const hubId = defaultHubId || config.activeHub?.id || '';

  const [step, setStep] = useState<StepKey>(1);
  const [stepAttempted, setStepAttempted] = useState<Record<StepKey, boolean>>({ 1: false, 2: false, 3: false });
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [isDirty, setIsDirty] = useState(false);

  // Step 1
  const [name, setName] = useState('');
  const [localityId, setLocalityId] = useState<string | null>(null);
  const [localityName, setLocalityName] = useState('');
  const [mainRoadName, setMainRoadName] = useState('');
  const [mainRoadDistance, setMainRoadDistance] = useState('');
  const [approachWidth, setApproachWidth] = useState('');
  const [approachSurface, setApproachSurface] = useState('');
  const [pattaStatus, setPattaStatus] = useState('verified_patta');
  const [villageNoc, setVillageNoc] = useState('');
  const [pin, setPin] = useState<LatLngPoint>(hubCenter);
  const [boundary, setBoundary] = useState<LatLngPoint[]>([]);

  // Step 2
  const [rows, setRows] = useState(1);
  const [cols, setCols] = useState(4);
  const [laneFt, setLaneFt] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());

  // Step 3
  const [overrides, setOverrides] = useState<Record<string, PlotOverride>>({});
  const [rateText, setRateText] = useState('');
  const [cover, setCover] = useState<StagedMediaItem | null>(null);
  const [tour, setTour] = useState<VirtualTourDraft>({ scenes: [], staged: [] });
  const [tourOpen, setTourOpen] = useState(false);

  const [slots, setSlots] = useState<PropertySlotSummary>(EMPTY_PROPERTY_SLOT_SUMMARY);
  const [slotsLoading, setSlotsLoading] = useState(true);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  const reset = useCallback(() => {
    setStep(1);
    setStepAttempted({ 1: false, 2: false, 3: false });
    setTouched({});
    setIsDirty(false);
    setName('');
    setLocalityId(null);
    setLocalityName('');
    setMainRoadName('');
    setMainRoadDistance('');
    setApproachWidth('');
    setApproachSurface('');
    setPattaStatus('verified_patta');
    setVillageNoc('');
    setPin(hubCenter);
    setBoundary([]);
    setRows(1);
    setCols(4);
    setLaneFt(0);
    setRotation(0);
    setSkipped(new Set());
    setOverrides({});
    setRateText('');
    setCover((prev) => {
      if (prev?.isStagedNew && prev.previewUrl.startsWith('blob:')) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    setTour({ scenes: [], staged: [] });
    setConfirmOpen(false);
    setDiscardOpen(false);
  }, [hubCenter]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setSlotsLoading(true);
    fetchPropertySlotSummary(user?.id)
      .then((s) => {
        if (active) setSlots(s);
      })
      .finally(() => {
        if (active) setSlotsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, user?.id]);

  const isLocked = !slotsLoading && !slots.isUnlimited && (slots.planMax ?? 0) < 2;
  const slotsLeft = slots.isUnlimited ? null : Math.max(0, slots.planRemaining ?? 0);

  const markDirty = () => setIsDirty(true);
  const touch = (k: string) => setTouched((t) => (t[k] ? t : { ...t, [k]: true }));

  // ── Split (pure Turf) ────────────────────────────────────────────
  const split = useMemo(
    () =>
      boundary.length >= 3
        ? splitLayoutIntoPlots(boundary, { rows, cols, laneWidthFt: laneFt, rotationDeg: rotation, skippedCells: skipped })
        : null,
    [boundary, rows, cols, laneFt, rotation, skipped]
  );
  const includedCells = useMemo(() => (split ? split.cells.filter((c) => c.included && c.plotNumber) : []), [split]);
  const outerAreaSqft = useMemo(() => (boundary.length >= 3 ? ringAreaSqft(boundary) : 0), [boundary]);

  const plots = useMemo(
    () =>
      includedCells.map((cell) => {
        const o = overrides[cell.key] || {};
        return {
          cell,
          plotNumber: o.plotNumber ?? String(cell.plotNumber),
          priceText: o.priceText ?? '',
          availability: o.availability ?? ('available' as Availability),
          isCorner: o.isCorner ?? false,
        };
      }),
    [includedCells, overrides]
  );
  const activeCount = plots.filter((p) => p.availability !== 'sold_rented').length;
  const toggleCell = useCallback((key: string) => {
    setSkipped((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setIsDirty(true);
  }, []);
  const setOverride = (key: string, patch: PlotOverride) => {
    setOverrides((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
    markDirty();
  };

  // ── Validation ───────────────────────────────────────────────────
  const step1Errors = useMemo(() => {
    const e: Record<string, string | null> = {
      name: name.trim().length < 3 ? 'Layout name needs at least 3 characters.' : name.trim().length > 120 ? 'Keep the name under 120 characters.' : null,
      locality: !localityName ? 'Choose the locality for this colony.' : null,
      roadDistance:
        mainRoadDistance && (parseNum(mainRoadDistance) ?? -1) < 0 ? 'Enter a distance in metres (e.g. 120).' : null,
      approachWidth:
        approachWidth && ((parseNum(approachWidth) ?? -1) < 0 || (parseNum(approachWidth) ?? 0) > 200)
          ? 'Enter a width between 0 and 200 ft.'
          : null,
      boundary: boundary.length < 3 ? 'Draw the outer Patta boundary (at least 3 corners) on the map.' : null,
    };
    return e;
  }, [name, localityName, mainRoadDistance, approachWidth, boundary.length]);

  const step2Errors = useMemo(() => {
    const e: Record<string, string | null> = {
      plots:
        includedCells.length < 2
          ? 'Include at least 2 plots in the grid.'
          : includedCells.length > 30
            ? 'A layout can have at most 30 plots.'
            : null,
    };
    return e;
  }, [includedCells.length]);

  const plotErrors = useMemo(() => {
    const seen = new Map<string, number>();
    plots.forEach((p) => seen.set(p.plotNumber.trim(), (seen.get(p.plotNumber.trim()) || 0) + 1));
    const out: Record<string, string | null> = {};
    for (const p of plots) {
      const num = p.plotNumber.trim();
      const price = parseNum(p.priceText);
      out[p.cell.key] = !num
        ? 'Plot number is required.'
        : num.length > 20
          ? 'Max 20 characters.'
          : (seen.get(num) || 0) > 1
            ? `Plot #${num} is used twice.`
            : p.availability !== 'sold_rented' && (price === null || price <= 0)
              ? 'Enter a price in ₹.'
              : price !== null && price < 0
                ? 'Price cannot be negative.'
                : null;
    }
    return out;
  }, [plots]);

  const quotaError =
    slotsLeft !== null && activeCount > slotsLeft
      ? `${activeCount} active plots exceed your ${slotsLeft} free Real Estate slot${slotsLeft === 1 ? '' : 's'}. Mark some plots Sold or skip cells.`
      : null;

  const stepErrorList = (s: StepKey): string[] => {
    if (s === 1) return Object.values(step1Errors).filter((x): x is string => Boolean(x));
    if (s === 2) return Object.values(step2Errors).filter((x): x is string => Boolean(x));
    const list = Object.values(plotErrors).filter((x): x is string => Boolean(x));
    if (quotaError) list.unshift(quotaError);
    return list;
  };

  const scrollTop = () => bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });

  const goNext = () => {
    setStepAttempted((prev) => ({ ...prev, [step]: true }));
    if (stepErrorList(step).length > 0) return;
    if (step < 3) {
      setStep((s) => (s + 1) as StepKey);
      scrollTop();
      return;
    }
    setConfirmOpen(true);
  };
  const goBack = () => {
    if (step > 1) {
      setStep((s) => (s - 1) as StepKey);
      scrollTop();
    }
  };

  // ── Close / dirty guard ──────────────────────────────────────────
  const requestClose = useCallback(() => {
    if (submitting) return;
    if (isDirty) {
      setDiscardOpen(true);
      return;
    }
    reset();
    onClose();
  }, [submitting, isDirty, reset, onClose]);

  useModalLock(isOpen, requestClose);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || confirmOpen || discardOpen || tourOpen) return;
      e.preventDefault();
      requestClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, confirmOpen, discardOpen, tourOpen, requestClose]);

  // ── Media ────────────────────────────────────────────────────────
  const onPickCover = async (file: File | null | undefined) => {
    if (!file) return;
    try {
      const staged = await compressFileDirect(file, 1600, 1000, 0.82);
      setCover((prev) => {
        if (prev?.isStagedNew && prev.previewUrl.startsWith('blob:')) URL.revokeObjectURL(prev.previewUrl);
        return staged;
      });
      markDirty();
    } catch (err) {
      showToast({ type: 'error', message: err instanceof Error ? err.message : 'Could not read that photo.' });
    }
  };

  const applyRateToAll = () => {
    const rate = parseNum(rateText);
    if (rate === null || rate <= 0) {
      showToast({ type: 'error', message: 'Enter a ₹ per sq.ft rate first.' });
      return;
    }
    setOverrides((prev) => {
      const next = { ...prev };
      for (const p of plots) {
        next[p.cell.key] = { ...next[p.cell.key], priceText: String(Math.round((p.cell.areaSqft * rate) / 100) * 100) };
      }
      return next;
    });
    markDirty();
    showToast({ type: 'success', message: `Applied ₹${rate.toLocaleString('en-IN')}/sq.ft to ${plots.length} plots.` });
  };

  // ── Submit ───────────────────────────────────────────────────────
  const handleConfirmedSubmit = async () => {
    if (!isSupabaseConfigured()) {
      showToast({ type: 'error', message: 'Supabase is not configured.' });
      return;
    }
    if (!hubId) {
      showToast({ type: 'error', message: 'Choose a service hub before creating a layout.' });
      return;
    }
    setSubmitting(true);
    try {
      const pLayout = {
        name: name.trim(),
        hub_id: hubId,
        locality_id: localityId,
        locality: localityName || null,
        parent_boundary_geojson: ringToGeoJsonPolygon(boundary),
        total_area_sqft: Math.round(split?.totalAreaSqft ?? 0) || null,
        internal_lane_width_ft: laneFt || null,
        shared_road_specs: {
          main_road_name: mainRoadName.trim() || null,
          main_road_distance_m: parseNum(mainRoadDistance),
          approach_road_width_ft: parseNum(approachWidth),
          approach_road_surface: approachSurface || null,
        },
        shared_patta_status: pattaStatus,
        shared_village_noc: villageNoc.trim() || null,
        contact_phone: user?.phone || null,
        whatsapp: user?.phone || null,
      };
      const pPlots = plots.map((p) => ({
        plot_number: p.plotNumber.trim(),
        availability_status: p.availability,
        price_inr: parseNum(p.priceText) ?? 0,
        area_sqft: Math.round(p.cell.areaSqft),
        lat: p.cell.center.lat,
        lng: p.cell.center.lng,
        boundary_geojson: ringToGeoJsonPolygon(p.cell.ring),
        road_frontage_ft: Math.round(p.cell.frontageFt * 10) / 10,
        is_corner_plot: p.isCorner,
        is_negotiable: true,
        land_area_text: `${Math.round(p.cell.areaSqft).toLocaleString('en-IN')} sq.ft (${sqftToSangam(p.cell.areaSqft)} Sangam)`,
      }));

      const { data, error } = await supabase.rpc('create_property_layout_with_plots', {
        p_layout: pLayout,
        p_plots: pPlots,
      });
      if (error) throw new Error(error.message || 'Could not create the layout.');
      const res = (data || {}) as Record<string, unknown>;
      const listingIds = Array.isArray(res.listing_ids) ? res.listing_ids.map(String) : [];
      const layoutId = String(res.layout_id || '');

      // Shared cover + 360° tour: upload once (bound to plot #1), then fan out to every child plot.
      const hasMedia = Boolean(cover?.blob) || tour.scenes.length > 0;
      if (hasMedia && listingIds.length > 0) {
        const draft: ListingMediaDraft = {
          logo: null,
          cover,
          gallery: [],
          panorama: null,
          panoramas360: tour.staged,
        };
        const uploaded = await uploadStagedListingMedia({ draft, listingId: listingIds[0], hubId });
        const coverUrl = uploaded.coverImage || null;
        const panoById = new Map(uploaded.panoramas360.map((p) => [p.id, p.url]));
        const scenes: PanoramaScene[] = toPanoramaScenesJson(
          tour.scenes
            .map((s) => ({ ...s, image_url: panoById.get(s.id) || s.image_url }))
            .filter((s) => /^https?:\/\//i.test(s.image_url) || s.image_url.startsWith('/'))
        );
        if (coverUrl) {
          await supabase
            .from('listings')
            .update({ cover_image: coverUrl, gallery_images: [coverUrl], updated_at: new Date().toISOString() })
            .in('id', listingIds);
        }
        if (scenes.length > 0) {
          await supabase.from('listing_real_estate_profiles').update({ panorama_scenes: scenes }).in('listing_id', listingIds);
        }
        if (uploaded.errors.length > 0) {
          showToast({ type: 'info', message: 'Layout created. Some media could not upload — add it later from any plot.' });
        }
      }

      const center = centroidOf(boundary);
      const status = String(res.status || 'pending');
      showToast({
        type: 'success',
        message:
          status === 'published'
            ? `${name.trim()} is live with ${listingIds.length} plots.`
            : `${name.trim()} submitted — ${listingIds.length} plots are awaiting hub verification.`,
      });
      onCreated?.({
        layoutId,
        listingIds,
        status,
        activePlots: Number(res.active_plots) || activeCount,
        center,
      });
      revokeMediaDraftPreviews({ logo: null, cover, gallery: [], panorama: null, panoramas360: tour.staged });
      setConfirmOpen(false);
      setIsDirty(false);
      reset();
      onClose();
    } catch (err) {
      showToast({ type: 'error', message: err instanceof Error ? err.message : 'Could not create the layout.' });
    } finally {
      setSubmitting(false);
    }
  };

  if (!mounted) return null;

  const showStepErr = (k: string, s: StepKey) => Boolean(touched[k] || stepAttempted[s]);
  const currentErrors = stepAttempted[step] ? stepErrorList(step) : [];
  const totalPriced = plots.reduce((s, p) => s + (parseNum(p.priceText) ?? 0), 0);

  const quotaLabel = slots.isUnlimited
    ? `Creating ${activeCount} active plot${activeCount === 1 ? '' : 's'} · Unlimited slots`
    : `Creating ${activeCount} active plot${activeCount === 1 ? '' : 's'} · ${slotsLeft ?? 0} of ${slots.planMax ?? 0} slots left`;

  return createPortal(
    <>
      <AnimatePresence>
        {isOpen && (
          <div
            className="fixed inset-0 z-[100] flex items-end justify-center overscroll-none sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            data-testid="layout-splitter-modal"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={requestClose}
              className="fixed inset-0 touch-none bg-slate-950/60 backdrop-blur-xs"
            />
            <motion.div
              initial={{ opacity: 0, y: 18, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 18, scale: 0.98 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl sm:rounded-2xl"
            >
              {/* Header */}
              <div className="shrink-0 border-b border-[var(--ps-border)] px-4 pb-3 pt-4 sm:px-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                        <Grid3x3 className="h-4.5 w-4.5" aria-hidden />
                      </span>
                      <div className="min-w-0">
                        <h3 id={titleId} className="truncate text-base font-bold tracking-tight">
                          Split Plot Layout
                        </h3>
                        <p className="truncate text-xs text-[var(--ps-text-muted)]">
                          One Patta tract → consecutive, snapped plot listings
                        </p>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={requestClose}
                    disabled={submitting}
                    aria-label="Close layout splitter"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-bg)] hover:text-[var(--ps-text)] disabled:opacity-50"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {!isLocked && (
                  <ol className="mt-3 grid grid-cols-3 gap-1.5" aria-label="Splitter steps">
                    {STEPS.map((s) => {
                      const done = s.key < step;
                      const current = s.key === step;
                      return (
                        <li key={s.key} className="min-w-0">
                          <div
                            className={`h-1.5 rounded-full transition-colors ${
                              done || current ? 'bg-[var(--ps-accent)]' : 'bg-[var(--ps-border)]'
                            }`}
                          />
                          <p
                            className={`mt-1 truncate text-[11px] font-semibold ${
                              current ? 'text-[var(--ps-text)]' : 'text-[var(--ps-text-muted)]'
                            }`}
                            aria-current={current ? 'step' : undefined}
                          >
                            {done ? <Check className="mr-0.5 inline h-3 w-3" /> : `${s.key}. `}
                            {s.label}
                          </p>
                        </li>
                      );
                    })}
                  </ol>
                )}

                {!isLocked && (
                  <div
                    data-testid="layout-quota-meter"
                    className={`mt-2.5 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
                      quotaError
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                    }`}
                  >
                    <span className="truncate">{slotsLoading ? 'Checking Real Estate slots…' : quotaLabel}</span>
                    {!slots.isUnlimited && !slotsLoading && (slots.planMax ?? 0) > 0 && (
                      <span className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-[var(--ps-border)]">
                        <span
                          className={`block h-full rounded-full ${quotaError ? 'bg-rose-500' : 'bg-emerald-500'}`}
                          style={{
                            width: `${Math.min(100, ((slots.planUsed + activeCount) / Math.max(1, slots.planMax ?? 1)) * 100)}%`,
                          }}
                        />
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Body */}
              <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
                {slotsLoading ? (
                  <div className="space-y-3">
                    <div className="dd-shimmer h-12 rounded-xl" />
                    <div className="dd-shimmer h-40 rounded-2xl" />
                    <div className="dd-shimmer h-24 rounded-2xl" />
                  </div>
                ) : isLocked ? (
                  <div data-testid="layout-splitter-locked" className="space-y-4">
                    <div className="relative overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-4">
                      <div aria-hidden className="grid grid-cols-4 gap-1.5 opacity-40 blur-[1px]">
                        {Array.from({ length: 8 }).map((_, i) => (
                          <div key={i} className="aspect-[4/3] rounded-lg border-2 border-white/80 bg-emerald-500/25" />
                        ))}
                      </div>
                      <div className="absolute inset-0 grid place-items-center">
                        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[var(--ps-surface)] shadow-lg">
                          <Lock className="h-5 w-5 text-[var(--ps-text)]" />
                        </span>
                      </div>
                    </div>
                    <p className="text-sm font-semibold leading-relaxed text-[var(--ps-text)]">
                      Subdividing a Patta tract into consecutive plots? Unlock with Real Estate Agent Starter →
                    </p>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      The layout splitter needs at least 2 active Real Estate slots. Your current plan has{' '}
                      {slots.planMax ?? 0}.
                    </p>
                    <Link
                      href="/pricing?role=owner"
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-sm font-bold text-[var(--btn-primary-fg,var(--ps-accent-fg))]"
                      data-testid="layout-splitter-unlock"
                    >
                      Compare Real Estate Agent Starter <ArrowRight className="h-4 w-4" />
                    </Link>
                  </div>
                ) : (
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={step}
                      initial={{ opacity: 0, x: 16 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -16 }}
                      transition={{ duration: 0.18 }}
                      className="space-y-4"
                    >
                      {step === 1 && (
                        <>
                          <section className="space-y-3 rounded-2xl border border-[var(--ps-border)] p-3.5 sm:p-4">
                            <div>
                              <label htmlFor="layout-name" className="mb-1 block text-xs font-semibold">
                                Layout / Colony Name *
                              </label>
                              <input
                                id="layout-name"
                                data-testid="layout-name-input"
                                value={name}
                                maxLength={120}
                                onChange={(e) => {
                                  setName(e.target.value);
                                  markDirty();
                                }}
                                onBlur={() => touch('name')}
                                placeholder="e.g. Bethel Hill Patta Layout Phase 1"
                                className={`${inputCls} ${
                                  showStepErr('name', 1) && step1Errors.name ? 'border-rose-500/70' : 'border-[var(--ps-border)]'
                                }`}
                              />
                              <FieldError show={showStepErr('name', 1)} message={step1Errors.name} />
                            </div>
                            <div>
                              <LocalityTreeSelect
                                label="Locality / Area *"
                                hubId={hubId || null}
                                value={localityName}
                                testId="layout-locality-select"
                                onChange={(val, node) => {
                                  setLocalityId(node?.id || null);
                                  setLocalityName(node?.display_name || val);
                                  touch('locality');
                                  markDirty();
                                  const resolved = resolveLocalityCoordinates(node || val, config.localities, config.activeHub);
                                  if (resolved && boundary.length < 3) setPin({ lat: resolved.lat, lng: resolved.lng });
                                }}
                              />
                              <FieldError show={showStepErr('locality', 1)} message={step1Errors.locality} />
                            </div>
                          </section>

                          <section className="space-y-3 rounded-2xl border border-[var(--ps-border)] p-3.5 sm:p-4">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                              Shared Road Specs
                            </h4>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <div>
                                <label htmlFor="layout-main-road" className="mb-1 block text-xs font-semibold">
                                  Main Road Name
                                </label>
                                <input
                                  id="layout-main-road"
                                  value={mainRoadName}
                                  onChange={(e) => {
                                    setMainRoadName(e.target.value);
                                    markDirty();
                                  }}
                                  placeholder="e.g. Tedim Road"
                                  className={`${inputCls} border-[var(--ps-border)]`}
                                />
                              </div>
                              <div>
                                <label htmlFor="layout-main-dist" className="mb-1 block text-xs font-semibold">
                                  Distance to Main Road (m)
                                </label>
                                <input
                                  id="layout-main-dist"
                                  inputMode="numeric"
                                  value={mainRoadDistance}
                                  onChange={(e) => {
                                    setMainRoadDistance(e.target.value);
                                    markDirty();
                                  }}
                                  onBlur={() => touch('roadDistance')}
                                  placeholder="e.g. 150"
                                  className={`${inputCls} ${
                                    showStepErr('roadDistance', 1) && step1Errors.roadDistance
                                      ? 'border-rose-500/70'
                                      : 'border-[var(--ps-border)]'
                                  }`}
                                />
                                <FieldError show={showStepErr('roadDistance', 1)} message={step1Errors.roadDistance} />
                              </div>
                              <div>
                                <label htmlFor="layout-approach-width" className="mb-1 block text-xs font-semibold">
                                  Approach Road Width (ft)
                                </label>
                                <input
                                  id="layout-approach-width"
                                  inputMode="decimal"
                                  value={approachWidth}
                                  onChange={(e) => {
                                    setApproachWidth(e.target.value);
                                    markDirty();
                                  }}
                                  onBlur={() => touch('approachWidth')}
                                  placeholder="e.g. 12"
                                  className={`${inputCls} ${
                                    showStepErr('approachWidth', 1) && step1Errors.approachWidth
                                      ? 'border-rose-500/70'
                                      : 'border-[var(--ps-border)]'
                                  }`}
                                />
                                <FieldError show={showStepErr('approachWidth', 1)} message={step1Errors.approachWidth} />
                              </div>
                              <CustomSelectModal
                                label="Approach Road Surface"
                                options={SURFACE_OPTIONS}
                                value={approachSurface}
                                onChange={(v) => {
                                  setApproachSurface(String(v));
                                  markDirty();
                                }}
                                testId="layout-surface-select"
                              />
                            </div>
                          </section>

                          <section className="space-y-3 rounded-2xl border border-[var(--ps-border)] p-3.5 sm:p-4">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                              Shared Patta &amp; Village NOC
                            </h4>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <CustomSelectModal
                                label="Patta / Title Status"
                                options={PATTA_OPTIONS}
                                value={pattaStatus}
                                onChange={(v) => {
                                  setPattaStatus(String(v));
                                  markDirty();
                                }}
                                testId="layout-patta-select"
                              />
                              <div>
                                <label htmlFor="layout-noc" className="mb-1 block text-xs font-semibold">
                                  Village Authority NOC
                                </label>
                                <input
                                  id="layout-noc"
                                  value={villageNoc}
                                  onChange={(e) => {
                                    setVillageNoc(e.target.value);
                                    markDirty();
                                  }}
                                  placeholder="e.g. NOC issued by Bethel village chief, 2026"
                                  className={`${inputCls} border-[var(--ps-border)]`}
                                />
                              </div>
                            </div>
                          </section>

                          <section className="space-y-2 rounded-2xl border border-[var(--ps-border)] p-3.5 sm:p-4" data-testid="layout-boundary-section">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                Outer Patta Boundary *
                              </h4>
                              {outerAreaSqft > 0 && (
                                <span className="rounded-full bg-emerald-500/12 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                                  {Math.round(outerAreaSqft).toLocaleString('en-IN')} sq.ft · {sqftToSangam(outerAreaSqft)} Sangam
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Zoom into satellite and trace the full tract once — Step 2 splits it into plots.
                            </p>
                            <MapCoordinatePicker
                              mode="polygon"
                              listingVertical="real_estate"
                              hasAssociatedPlot
                              coordinates={pin}
                              onChangeCoordinates={(next) => {
                                setPin(next);
                                markDirty();
                              }}
                              boundaryPolygon={boundary}
                              onChangeBoundaryPolygon={(next) => {
                                setBoundary(next);
                                setSkipped(new Set());
                                setOverrides({});
                                touch('boundary');
                                markDirty();
                              }}
                              showExactPin
                              hubCenter={hubCenter}
                              submitAttempted={stepAttempted[1]}
                            />
                            <FieldError show={showStepErr('boundary', 1)} message={step1Errors.boundary} />
                          </section>
                        </>
                      )}

                      {step === 2 && split && (
                        <>
                          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                            <Stepper
                              label="Rows"
                              value={rows}
                              min={SPLITTER_MIN_ROWS}
                              max={SPLITTER_MAX_ROWS}
                              testId="layout-rows"
                              onChange={(n) => {
                                setRows(clampInt(n, SPLITTER_MIN_ROWS, SPLITTER_MAX_ROWS));
                                setSkipped(new Set());
                                markDirty();
                              }}
                            />
                            <Stepper
                              label="Columns"
                              value={cols}
                              min={SPLITTER_MIN_COLS}
                              max={SPLITTER_MAX_COLS}
                              testId="layout-cols"
                              onChange={(n) => {
                                setCols(clampInt(n, SPLITTER_MIN_COLS, SPLITTER_MAX_COLS));
                                setSkipped(new Set());
                                markDirty();
                              }}
                            />
                            <Stepper
                              label="Internal Lane"
                              value={laneFt}
                              min={0}
                              max={SPLITTER_MAX_LANE_FT}
                              suffix="ft"
                              testId="layout-lane"
                              onChange={(n) => {
                                setLaneFt(clampInt(n, 0, SPLITTER_MAX_LANE_FT));
                                markDirty();
                              }}
                            />
                          </div>

                          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                            <div className="flex items-center justify-between gap-2">
                              <label htmlFor="layout-rotation" className="flex items-center gap-1.5 text-xs font-semibold">
                                <RotateCw className="h-3.5 w-3.5" /> Align to street
                              </label>
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-bold tabular-nums" data-testid="layout-rotation-value">
                                  {formatRotation(rotation)}
                                </span>
                                {rotation !== 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRotation(0);
                                      markDirty();
                                    }}
                                    className="min-h-[44px] rounded-lg px-2 text-[11px] font-semibold text-[var(--ps-accent)]"
                                  >
                                    Reset
                                  </button>
                                )}
                              </div>
                            </div>
                            <input
                              id="layout-rotation"
                              type="range"
                              min={-90}
                              max={90}
                              step={1}
                              value={rotation}
                              onChange={(e) => {
                                setRotation(Number(e.target.value));
                                markDirty();
                              }}
                              className="mt-1 h-11 w-full cursor-pointer accent-[var(--ps-accent)]"
                              data-testid="layout-rotation-slider"
                            />
                          </div>

                          <LayoutSplitPreviewMap outerRing={boundary} cells={split.cells} onToggleCell={toggleCell} />

                          <div className="grid grid-cols-3 gap-2 text-center text-xs">
                            <div className="rounded-xl bg-[var(--ps-bg)] p-2">
                              <p className="text-[var(--ps-text-muted)]">Plots</p>
                              <p className="text-base font-bold" data-testid="layout-included-count">
                                {split.includedCount}
                              </p>
                            </div>
                            <div className="rounded-xl bg-[var(--ps-bg)] p-2">
                              <p className="text-[var(--ps-text-muted)]">Plot area</p>
                              <p className="text-base font-bold">{Math.round(split.totalAreaSqft).toLocaleString('en-IN')}</p>
                            </div>
                            <div className="rounded-xl bg-[var(--ps-bg)] p-2">
                              <p className="text-[var(--ps-text-muted)]">Lanes</p>
                              <p className="text-base font-bold">{Math.round(split.laneAreaSqft).toLocaleString('en-IN')}</p>
                            </div>
                          </div>

                          <div>
                            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--ps-text-muted)]">
                              Plot grid · tap to Include / Skip (row 1 faces the street)
                            </p>
                            <div
                              className="grid gap-1.5"
                              style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
                              data-testid="layout-cell-grid"
                            >
                              {split.cells.map((cell) => {
                                const empty = cell.ring.length < 3;
                                return (
                                  <button
                                    key={cell.key}
                                    type="button"
                                    disabled={empty}
                                    onClick={() => toggleCell(cell.key)}
                                    aria-pressed={cell.included}
                                    data-testid={`layout-cell-${cell.key}`}
                                    className={`flex min-h-[52px] min-w-0 flex-col items-center justify-center rounded-lg border px-0.5 text-[10px] leading-tight transition-colors ${
                                      empty
                                        ? 'border-dashed border-[var(--ps-border)] text-[var(--ps-text-muted)] opacity-50'
                                        : cell.included
                                          ? 'border-emerald-500/70 bg-emerald-500/12 text-[var(--ps-text)]'
                                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] line-through'
                                    }`}
                                  >
                                    <span className="text-xs font-bold">{cell.included && cell.plotNumber ? `#${cell.plotNumber}` : empty ? '—' : 'Skip'}</span>
                                    {!empty && (
                                      <span className="truncate">{Math.round(cell.areaSqft).toLocaleString('en-IN')}</span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {includedCells.length > 0 && (
                            <ul className="divide-y divide-[var(--ps-border)] overflow-hidden rounded-xl border border-[var(--ps-border)] text-xs">
                              {includedCells.map((c) => (
                                <li key={c.key} className="flex items-center justify-between gap-2 px-3 py-2">
                                  <span className="font-bold">Plot #{c.plotNumber}</span>
                                  <span className="text-[var(--ps-text-muted)]">
                                    {Math.round(c.areaSqft).toLocaleString('en-IN')} sq.ft · {c.areaSangam} Sangam · {c.frontageFt.toFixed(0)} ft front
                                    {c.isIrregular ? ' · irregular' : ''}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                          <FieldError show={stepAttempted[2]} message={step2Errors.plots} />
                        </>
                      )}

                      {step === 3 && (
                        <>
                          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                            <label htmlFor="layout-rate" className="flex items-center gap-1.5 text-xs font-semibold">
                              <Calculator className="h-3.5 w-3.5" /> ₹ per sq.ft calculator
                            </label>
                            <div className="mt-1.5 flex gap-2">
                              <input
                                id="layout-rate"
                                inputMode="decimal"
                                value={rateText}
                                onChange={(e) => setRateText(e.target.value)}
                                placeholder="e.g. 450"
                                className={`${inputCls} border-[var(--ps-border)]`}
                                data-testid="layout-rate-input"
                              />
                              <button
                                type="button"
                                onClick={applyRateToAll}
                                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)]"
                                data-testid="layout-apply-rate"
                              >
                                Apply ₹/sq.ft to All
                              </button>
                            </div>
                            {totalPriced > 0 && (
                              <p className="mt-1.5 text-[11px] text-[var(--ps-text-muted)]">
                                Layout total: <span className="font-bold text-[var(--ps-text)]">{formatInr(totalPriced)}</span>
                              </p>
                            )}
                          </div>

                          <div className="space-y-2.5" data-testid="layout-plot-cards">
                            {plots.map((p) => {
                              const err = plotErrors[p.cell.key];
                              const showErr = Boolean(touched[`plot-${p.cell.key}`] || stepAttempted[3]);
                              return (
                                <div
                                  key={p.cell.key}
                                  className={`rounded-2xl border p-3 ${
                                    showErr && err ? 'border-rose-500/60' : 'border-[var(--ps-border)]'
                                  }`}
                                  data-testid={`layout-plot-card-${p.cell.key}`}
                                >
                                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ps-text-muted)]">
                                    <span>
                                      {Math.round(p.cell.areaSqft).toLocaleString('en-IN')} sq.ft · {p.cell.areaSangam} Sangam ·{' '}
                                      {p.cell.frontageFt.toFixed(0)} ft front
                                    </span>
                                    {p.cell.isEdgeCell && <span className="rounded-full bg-[var(--ps-bg)] px-2 py-0.5">Edge</span>}
                                  </div>
                                  <div className="mt-2 grid grid-cols-[5.5rem_1fr] gap-2">
                                    <div>
                                      <label className="mb-0.5 block text-[11px] font-semibold" htmlFor={`pn-${p.cell.key}`}>
                                        Plot #
                                      </label>
                                      <input
                                        id={`pn-${p.cell.key}`}
                                        value={p.plotNumber}
                                        maxLength={20}
                                        onChange={(e) => setOverride(p.cell.key, { plotNumber: e.target.value })}
                                        onBlur={() => touch(`plot-${p.cell.key}`)}
                                        className={`${inputCls} border-[var(--ps-border)] text-center font-bold`}
                                      />
                                    </div>
                                    <div>
                                      <label className="mb-0.5 block text-[11px] font-semibold" htmlFor={`pp-${p.cell.key}`}>
                                        Price (₹){p.availability === 'sold_rented' ? '' : ' *'}
                                      </label>
                                      <input
                                        id={`pp-${p.cell.key}`}
                                        inputMode="numeric"
                                        value={p.priceText}
                                        onChange={(e) => setOverride(p.cell.key, { priceText: e.target.value })}
                                        onBlur={() => touch(`plot-${p.cell.key}`)}
                                        placeholder="e.g. 1250000"
                                        className={`${inputCls} border-[var(--ps-border)]`}
                                        data-testid={`layout-plot-price-${p.cell.key}`}
                                      />
                                    </div>
                                  </div>
                                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                    {AVAILABILITY_OPTIONS.map((opt) => (
                                      <button
                                        key={opt.id}
                                        type="button"
                                        aria-pressed={p.availability === opt.id}
                                        onClick={() => setOverride(p.cell.key, { availability: opt.id })}
                                        className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition-colors ${
                                          p.availability === opt.id
                                            ? opt.tone
                                            : 'border-[var(--ps-border)] text-[var(--ps-text-muted)]'
                                        }`}
                                      >
                                        {opt.label}
                                      </button>
                                    ))}
                                    <button
                                      type="button"
                                      aria-pressed={p.isCorner}
                                      onClick={() => setOverride(p.cell.key, { isCorner: !p.isCorner })}
                                      className={`ml-auto min-h-[44px] rounded-xl border px-3 text-xs font-semibold ${
                                        p.isCorner
                                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-accent)]'
                                          : 'border-[var(--ps-border)] text-[var(--ps-text-muted)]'
                                      }`}
                                    >
                                      {p.isCorner ? '✓ Corner' : 'Corner'}
                                    </button>
                                  </div>
                                  <FieldError show={showErr} message={err} />
                                </div>
                              );
                            })}
                          </div>

                          <section className="space-y-2.5 rounded-2xl border border-[var(--ps-border)] p-3.5">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                              Shared media (optional)
                            </h4>
                            <div className="flex flex-wrap items-center gap-3">
                              {cover ? (
                                <div className="relative h-20 w-32 overflow-hidden rounded-xl border border-[var(--ps-border)]">
                                  {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
                                  <img src={cover.previewUrl} alt="Layout cover preview" className="h-full w-full object-cover" />
                                  <button
                                    type="button"
                                    aria-label="Remove cover photo"
                                    onClick={() => {
                                      if (cover.previewUrl.startsWith('blob:')) URL.revokeObjectURL(cover.previewUrl);
                                      setCover(null);
                                    }}
                                    className="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-lg bg-slate-950/70 text-white"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => coverInputRef.current?.click()}
                                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] px-3.5 text-xs font-semibold"
                              >
                                <ImagePlus className="h-4 w-4" /> {cover ? 'Replace cover' : 'Add shared cover photo'}
                              </button>
                              <input
                                ref={coverInputRef}
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => {
                                  void onPickCover(e.target.files?.[0]);
                                  e.target.value = '';
                                }}
                              />
                              <button
                                type="button"
                                onClick={() => setTourOpen(true)}
                                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--ps-border)] px-3.5 text-xs font-semibold"
                              >
                                <View className="h-4 w-4" />
                                {tour.scenes.length > 0 ? `360° Tour · ${tour.scenes.length} scenes` : 'Add shared 360° tour'}
                              </button>
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Photos are compressed to WebP and copied to every plot in this layout.
                            </p>
                          </section>
                        </>
                      )}
                    </motion.div>
                  </AnimatePresence>
                )}
              </div>

              {/* Step summary (submit-time only) */}
              {!isLocked && currentErrors.length > 0 && (
                <div role="alert" className="shrink-0 border-t border-rose-500/25 bg-rose-500/8 px-5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                  <span className="font-bold">Fix {currentErrors.length} {currentErrors.length === 1 ? 'issue' : 'issues'}:</span>{' '}
                  {currentErrors[0]}
                  {currentErrors.length > 1 && <span className="opacity-80"> (+{currentErrors.length - 1} more)</span>}
                </div>
              )}

              {/* Footer */}
              {!isLocked && !slotsLoading && (
                <div className="grid shrink-0 grid-cols-2 gap-2.5 border-t border-[var(--ps-border)] bg-[var(--ps-bg)]/65 px-4 py-3 sm:flex sm:justify-end sm:px-5">
                  <button
                    type="button"
                    onClick={step === 1 ? requestClose : goBack}
                    disabled={submitting}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-5 text-xs font-semibold disabled:opacity-50"
                    data-testid="layout-splitter-back"
                  >
                    {step === 1 ? 'Cancel' : (<><ArrowLeft className="h-4 w-4" /> Back</>)}
                  </button>
                  <button
                    type="button"
                    onClick={goNext}
                    disabled={submitting}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-5 text-xs font-bold text-[var(--btn-primary-fg,var(--ps-accent-fg))] disabled:opacity-50"
                    data-testid="layout-splitter-next"
                  >
                    {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    {step === 3 ? `Publish ${plots.length} Plots` : (<>Next <ArrowRight className="h-4 w-4" /></>)}
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {tourOpen && (
        <VirtualTourEditorModal
          isOpen={tourOpen}
          onClose={() => setTourOpen(false)}
          maxScenes={slots.isUnlimited ? 10 : 5}
          listingTitle={name || 'Layout'}
          value={tour}
          onApply={(next) => {
            setTour(next);
            markDirty();
          }}
        />
      )}

      <ConfirmDialog
        isOpen={confirmOpen}
        title={`Publish ${plots.length} plots in ${name.trim() || 'this layout'}?`}
        description="Creates the layout and every plot listing in one atomic step. Plot borders are snapped to each other and shown on the /explore satellite view."
        caution={
          slots.isUnlimited
            ? undefined
            : `${activeCount} Available / Under Offer plots use ${activeCount} of your ${slotsLeft ?? 0} free Real Estate slots. Sold plots don't use a slot.`
        }
        impactSummary={`${plots.length} plots · ${Math.round(split?.totalAreaSqft ?? 0).toLocaleString('en-IN')} sq.ft${
          totalPriced > 0 ? ` · ${formatInr(totalPriced)} total` : ''
        }`}
        confirmLabel="Publish Layout"
        cancelLabel="Review Plots"
        variant="info"
        loading={submitting}
        onConfirm={handleConfirmedSubmit}
        onCancel={() => {
          if (!submitting) setConfirmOpen(false);
        }}
      />

      <ConfirmDialog
        isOpen={discardOpen}
        title="Discard this layout?"
        description="Your boundary, split grid and plot prices will be lost."
        confirmLabel="Discard Layout"
        cancelLabel="Keep Editing"
        variant="warning"
        onConfirm={() => {
          setDiscardOpen(false);
          reset();
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
      />
    </>,
    document.body
  );
}

export default PropertyLayoutSplitterModal;
