'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Grid3x3, Loader2, MapPinned, Pencil, Plus, QrCode } from 'lucide-react';
import { FormModal, useFormModalValidation } from '@/components/ui/FormModal';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { showToast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/lib/auth';
import { useEffectiveEntitlements } from '@/lib/subscriptions/useEffectiveEntitlements';
import { hasFeature } from '@/lib/subscriptions/feature-catalog';
import { parsePlotRing, polygonVisualCenter } from '@/lib/maps/plot-snap';
import { sqftToSangam } from '@/lib/real-estate/layout-splitter';
import { ROAD_SURFACE_LABELS } from '@/lib/real-estate/specs';
import { buildExploreRoute, buildListingRoute } from '@/lib/routes';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

const QrKitStudioModal = dynamic(
  () => import('@/components/scanner/QrKitStudioModal'),
  { ssr: false }
);

/**
 * v40s: Owner "Layouts / Colonies" manager (Properties tab).
 * Live status counts per layout, one-tap plot availability flips (no admin
 * re-approval — the profile trigger refreshes /explore borders), shared spec
 * edits via `update_property_layout_shared_specs`, and a parcel-zoom map jump.
 */

type Availability = 'available' | 'under_offer' | 'sold_rented';

interface LayoutPlot {
  listingId: string;
  plotNumber: string;
  availability: Availability | 'paused';
  priceInr: number | null;
  areaSqft: number | null;
  listingStatus: string | null;
}

interface LayoutRow {
  id: string;
  name: string;
  locality: string | null;
  totalAreaSqft: number | null;
  totalPlots: number;
  laneWidthFt: number | null;
  sharedRoadSpecs: Record<string, unknown>;
  pattaStatus: string | null;
  villageNoc: string | null;
  parentBoundary: unknown;
  createdAt: string;
  plots: LayoutPlot[];
}

export interface PropertyLayoutsManagerProps {
  refreshKey?: number;
  onCountChange?: (count: number) => void;
  onCreateLayout: () => void;
  onChanged?: () => void;
}

const FLIP_OPTIONS: Array<{ id: Availability; label: string; active: string }> = [
  { id: 'available', label: 'Available', active: 'border-emerald-500/70 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  { id: 'under_offer', label: 'Under Offer', active: 'border-amber-500/70 bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  { id: 'sold_rented', label: 'Sold', active: 'border-slate-400/70 bg-slate-500/15 text-slate-700 dark:text-slate-300' },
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

function str(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

function sortPlotNumber(a: string, b: string) {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return a.localeCompare(b, 'en', { numeric: true });
}

function statusCounts(plots: LayoutPlot[]) {
  return {
    available: plots.filter((p) => p.availability === 'available').length,
    under_offer: plots.filter((p) => p.availability === 'under_offer').length,
    sold: plots.filter((p) => p.availability === 'sold_rented').length,
  };
}

// ── Shared spec editor ────────────────────────────────────────────
interface SpecsDraft {
  name: string;
  mainRoadName: string;
  mainRoadDistance: string;
  approachWidth: string;
  approachSurface: string;
  pattaStatus: string;
  villageNoc: string;
}

function specsFromLayout(l: LayoutRow): SpecsDraft {
  const r = l.sharedRoadSpecs || {};
  return {
    name: l.name,
    mainRoadName: str(r.main_road_name),
    mainRoadDistance: str(r.main_road_distance_m),
    approachWidth: str(r.approach_road_width_ft),
    approachSurface: str(r.approach_road_surface),
    pattaStatus: l.pattaStatus || 'verified_patta',
    villageNoc: l.villageNoc || '',
  };
}

function SpecsFields({
  draft,
  setDraft,
  touched,
  setTouched,
  errors,
}: {
  draft: SpecsDraft;
  setDraft: (patch: Partial<SpecsDraft>) => void;
  touched: Record<string, boolean>;
  setTouched: (k: string) => void;
  errors: Record<string, string | null>;
}) {
  const { submitAttempted } = useFormModalValidation();
  const show = (k: string) => Boolean(touched[k] || submitAttempted) && Boolean(errors[k]);
  const input =
    'min-h-[44px] w-full rounded-xl border bg-[var(--ps-bg)] px-3.5 text-sm text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none';
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="spec-name" className="mb-1 block text-xs font-semibold">Layout Name *</label>
        <input
          id="spec-name"
          value={draft.name}
          maxLength={120}
          onChange={(e) => setDraft({ name: e.target.value })}
          onBlur={() => setTouched('name')}
          className={`${input} ${show('name') ? 'border-rose-500/70' : 'border-[var(--ps-border)]'}`}
        />
        {show('name') && <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{errors.name}</p>}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="spec-road" className="mb-1 block text-xs font-semibold">Main Road Name</label>
          <input id="spec-road" value={draft.mainRoadName} onChange={(e) => setDraft({ mainRoadName: e.target.value })} className={`${input} border-[var(--ps-border)]`} />
        </div>
        <div>
          <label htmlFor="spec-dist" className="mb-1 block text-xs font-semibold">Distance to Main Road (m)</label>
          <input
            id="spec-dist"
            inputMode="numeric"
            value={draft.mainRoadDistance}
            onChange={(e) => setDraft({ mainRoadDistance: e.target.value })}
            onBlur={() => setTouched('mainRoadDistance')}
            className={`${input} ${show('mainRoadDistance') ? 'border-rose-500/70' : 'border-[var(--ps-border)]'}`}
          />
          {show('mainRoadDistance') && <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{errors.mainRoadDistance}</p>}
        </div>
        <div>
          <label htmlFor="spec-width" className="mb-1 block text-xs font-semibold">Approach Road Width (ft)</label>
          <input
            id="spec-width"
            inputMode="decimal"
            value={draft.approachWidth}
            onChange={(e) => setDraft({ approachWidth: e.target.value })}
            onBlur={() => setTouched('approachWidth')}
            className={`${input} ${show('approachWidth') ? 'border-rose-500/70' : 'border-[var(--ps-border)]'}`}
          />
          {show('approachWidth') && <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{errors.approachWidth}</p>}
        </div>
        <CustomSelectModal
          label="Approach Road Surface"
          options={SURFACE_OPTIONS}
          value={draft.approachSurface}
          onChange={(v) => setDraft({ approachSurface: String(v) })}
        />
        <CustomSelectModal
          label="Patta / Title Status"
          options={PATTA_OPTIONS}
          value={draft.pattaStatus}
          onChange={(v) => setDraft({ pattaStatus: String(v) })}
        />
        <div>
          <label htmlFor="spec-noc" className="mb-1 block text-xs font-semibold">Village Authority NOC</label>
          <input id="spec-noc" value={draft.villageNoc} onChange={(e) => setDraft({ villageNoc: e.target.value })} className={`${input} border-[var(--ps-border)]`} />
        </div>
      </div>
    </div>
  );
}

function numOrNull(t: string): number | null {
  const c = t.replace(/[,\s]/g, '');
  if (!c) return null;
  const n = Number(c);
  return Number.isFinite(n) ? n : null;
}

function LayoutSpecsModal({
  layout,
  onClose,
  onSaved,
}: {
  layout: LayoutRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraftState] = useState<SpecsDraft | null>(layout ? specsFromLayout(layout) : null);
  const [touched, setTouchedState] = useState<Record<string, boolean>>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraftState(layout ? specsFromLayout(layout) : null);
    setTouchedState({});
    setDirty(false);
  }, [layout]);

  const errors = useMemo<Record<string, string | null>>(() => {
    if (!draft) return {} as Record<string, string | null>;
    const dist = numOrNull(draft.mainRoadDistance);
    const width = numOrNull(draft.approachWidth);
    return {
      name: draft.name.trim().length < 3 ? 'Layout name needs at least 3 characters.' : null,
      mainRoadDistance: draft.mainRoadDistance && (dist === null || dist < 0) ? 'Enter metres, e.g. 120.' : null,
      approachWidth: draft.approachWidth && (width === null || width < 0 || width > 200) ? 'Enter 0–200 ft.' : null,
    };
  }, [draft]);
  const errorList = Object.values(errors).filter((e): e is string => Boolean(e));

  if (!layout || !draft) return null;

  return (
    <FormModal
      isOpen={Boolean(layout)}
      title="Edit Shared Layout Specs"
      subtitle={`${layout.name} · applies to all ${layout.plots.length} plots`}
      hints={['Road, Patta and NOC changes are copied to every plot listing in this layout.']}
      isDirty={dirty}
      isValid={errorList.length === 0}
      validationSummary={errorList}
      submitLabel="Save Shared Specs"
      confirmSubmitTitle="Update every plot in this layout?"
      confirmSubmitDescription="Shared road, Patta and NOC details will be written to all plots in this layout."
      confirmSubmitImpact={`${layout.plots.length} plot listings updated`}
      isSubmitting={saving}
      successToastMessage="Shared layout specs updated."
      onClose={onClose}
      onSubmit={async () => {
        setSaving(true);
        try {
          const { error } = await supabase.rpc('update_property_layout_shared_specs', {
            p_layout_id: layout.id,
            p_patch: {
              name: draft.name.trim(),
              shared_road_specs: {
                main_road_name: draft.mainRoadName.trim() || null,
                main_road_distance_m: numOrNull(draft.mainRoadDistance),
                approach_road_width_ft: numOrNull(draft.approachWidth),
                approach_road_surface: draft.approachSurface || null,
              },
              shared_patta_status: draft.pattaStatus,
              shared_village_noc: draft.villageNoc.trim(),
            },
          });
          if (error) throw new Error(error.message);
          onSaved();
          onClose();
        } finally {
          setSaving(false);
        }
      }}
    >
      <SpecsFields
        draft={draft}
        setDraft={(patch) => {
          setDraftState((prev) => (prev ? { ...prev, ...patch } : prev));
          setDirty(true);
        }}
        touched={touched}
        setTouched={(k) => setTouchedState((t) => ({ ...t, [k]: true }))}
        errors={errors}
      />
    </FormModal>
  );
}

// ── Manager ───────────────────────────────────────────────────────
export function PropertyLayoutsManager({ refreshKey = 0, onCountChange, onCreateLayout, onChanged }: PropertyLayoutsManagerProps) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [layouts, setLayouts] = useState<LayoutRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [flipping, setFlipping] = useState<string | null>(null);
  const [editing, setEditing] = useState<LayoutRow | null>(null);
  const [qrTarget, setQrTarget] = useState<{ id: string; title: string } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const { entitlements: qrEntitlements, loading: qrEntitlementsLoading } =
    useEffectiveEntitlements(userId, qrTarget?.id ?? null);
  const qrBrandedUnlocked =
    Boolean(qrEntitlements?.is_super_admin_bypass) ||
    hasFeature(qrEntitlements, 'counter_qr_posters');

  const load = useCallback(async () => {
    if (!userId || !isSupabaseConfigured()) {
      setLayouts([]);
      setLoading(false);
      return;
    }
    const { data: rows, error } = await supabase
      .from('property_layouts')
      .select('id, name, locality, total_area_sqft, total_plots, internal_lane_width_ft, shared_road_specs, shared_patta_status, shared_village_noc, parent_boundary_geojson, created_at')
      .eq('owner_id', userId)
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error || !Array.isArray(rows)) {
      setLayouts([]);
      setLoading(false);
      return;
    }
    const ids = rows.map((r) => String((r as { id: string }).id));
    const plotsByLayout = new Map<string, LayoutPlot[]>();
    if (ids.length > 0) {
      const { data: profs } = await supabase
        .from('listing_real_estate_profiles')
        .select('listing_id, layout_id, plot_number, availability_status, price_inr, area_sqft')
        .in('layout_id', ids)
        .limit(1500);
      const profRows = Array.isArray(profs) ? (profs as Array<Record<string, unknown>>) : [];
      const listingIds = profRows.map((p) => String(p.listing_id));
      const statusById = new Map<string, string>();
      if (listingIds.length > 0) {
        const { data: ls } = await supabase.from('listings').select('id, status').in('id', listingIds);
        (Array.isArray(ls) ? (ls as Array<{ id: string; status: string }>) : []).forEach((l) => statusById.set(l.id, l.status));
      }
      for (const p of profRows) {
        const lid = String(p.layout_id);
        const list = plotsByLayout.get(lid) || [];
        list.push({
          listingId: String(p.listing_id),
          plotNumber: str(p.plot_number) || '?',
          availability: (str(p.availability_status) || 'available') as LayoutPlot['availability'],
          priceInr: p.price_inr === null || p.price_inr === undefined ? null : Number(p.price_inr),
          areaSqft: p.area_sqft === null || p.area_sqft === undefined ? null : Number(p.area_sqft),
          listingStatus: statusById.get(String(p.listing_id)) ?? null,
        });
        plotsByLayout.set(lid, list);
      }
    }
    const next: LayoutRow[] = (rows as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      name: str(r.name),
      locality: r.locality ? str(r.locality) : null,
      totalAreaSqft: r.total_area_sqft === null || r.total_area_sqft === undefined ? null : Number(r.total_area_sqft),
      totalPlots: Number(r.total_plots) || 0,
      laneWidthFt: r.internal_lane_width_ft === null || r.internal_lane_width_ft === undefined ? null : Number(r.internal_lane_width_ft),
      sharedRoadSpecs: (r.shared_road_specs && typeof r.shared_road_specs === 'object' ? r.shared_road_specs : {}) as Record<string, unknown>,
      pattaStatus: r.shared_patta_status ? str(r.shared_patta_status) : null,
      villageNoc: r.shared_village_noc ? str(r.shared_village_noc) : null,
      parentBoundary: r.parent_boundary_geojson,
      createdAt: str(r.created_at),
      plots: (plotsByLayout.get(String(r.id)) || []).sort((a, b) => sortPlotNumber(a.plotNumber, b.plotNumber)),
    }));
    setLayouts(next);
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey, reloadTick]);

  useEffect(() => {
    onCountChange?.(layouts.length);
  }, [layouts.length, onCountChange]);

  const flip = async (layoutId: string, plot: LayoutPlot, next: Availability) => {
    if (plot.availability === next || flipping) return;
    setFlipping(plot.listingId);
    const prev = plot.availability;
    // optimistic
    setLayouts((ls) =>
      ls.map((l) =>
        l.id !== layoutId
          ? l
          : { ...l, plots: l.plots.map((p) => (p.listingId === plot.listingId ? { ...p, availability: next } : p)) }
      )
    );
    const { error } = await supabase
      .from('listing_real_estate_profiles')
      .update({ availability_status: next })
      .eq('listing_id', plot.listingId)
      .select('listing_id');
    setFlipping(null);
    if (error) {
      setLayouts((ls) =>
        ls.map((l) =>
          l.id !== layoutId
            ? l
            : { ...l, plots: l.plots.map((p) => (p.listingId === plot.listingId ? { ...p, availability: prev } : p)) }
        )
      );
      showToast({ type: 'error', message: error.message || 'Could not update plot availability.' });
      return;
    }
    showToast({
      type: 'success',
      message: `Plot #${plot.plotNumber} marked ${FLIP_OPTIONS.find((o) => o.id === next)?.label}.`,
    });
    onChanged?.();
  };

  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading layouts">
        {[1, 2].map((i) => (
          <div key={i} className="space-y-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4">
            <div className="dd-shimmer h-4 w-48 rounded-md" />
            <div className="dd-shimmer h-3 w-64 max-w-full rounded-md" />
            <div className="dd-shimmer h-8 w-full rounded-lg" />
          </div>
        ))}
      </div>
    );
  }

  if (layouts.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center" data-testid="layouts-empty">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-300">
          <Grid3x3 className="h-5 w-5" />
        </span>
        <p className="mt-3 text-sm font-bold text-[var(--ps-text)]">No layouts or colonies yet</p>
        <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
          Draw one Patta boundary and split it into consecutive, snapped plot listings in under a minute.
        </p>
        <button
          type="button"
          onClick={onCreateLayout}
          className="mt-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)]"
        >
          <Plus className="h-4 w-4" /> Split Plot Layout
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="layouts-manager">
      {layouts.map((l) => {
        const counts = statusCounts(l.plots);
        const ring = parsePlotRing(l.parentBoundary);
        const center = ring.length >= 3 ? polygonVisualCenter(ring) ?? ring[0] : null;
        const totalArea = l.totalAreaSqft ?? l.plots.reduce((s, p) => s + (p.areaSqft || 0), 0);
        const pending = l.plots.filter((p) => p.listingStatus === 'pending').length;
        const isOpen = Boolean(expanded[l.id]);
        return (
          <article
            key={l.id}
            className="overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]"
            data-testid={`layout-card-${l.id}`}
          >
            <div className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="truncate text-sm font-bold text-[var(--ps-text)]">{l.name}</h4>
                  <p className="mt-0.5 truncate text-xs text-[var(--ps-text-muted)]">
                    {l.locality || 'Churachandpur'} · {l.plots.length} plots ·{' '}
                    {Math.round(totalArea).toLocaleString('en-IN')} sq.ft ({sqftToSangam(totalArea)} Sangam)
                  </p>
                </div>
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-300">
                  <Grid3x3 className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-2.5 text-xs font-semibold text-[var(--ps-text)]" data-testid="layout-status-counts">
                <span className="text-emerald-700 dark:text-emerald-300">{counts.available} Available</span>
                {' · '}
                <span className="text-amber-700 dark:text-amber-300">{counts.under_offer} Under Offer</span>
                {' · '}
                <span className="text-slate-600 dark:text-slate-300">{counts.sold} Sold</span>
                {pending > 0 && (
                  <span className="ml-1.5 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                    {pending} awaiting verification
                  </span>
                )}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setExpanded((e) => ({ ...e, [l.id]: !isOpen }))}
                  aria-expanded={isOpen}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] px-3 text-xs font-semibold"
                  data-testid="layout-toggle-plots"
                >
                  Manage Plots
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(l)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] px-3 text-xs font-semibold"
                >
                  <Pencil className="h-3.5 w-3.5" /> Shared Specs
                </button>
                {center && (
                  <Link
                    href={buildExploreRoute({ lat: center.lat, lng: center.lng, zoom: 17.5 })}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] px-3 text-xs font-semibold"
                    data-testid="layout-open-map"
                  >
                    <MapPinned className="h-3.5 w-3.5" /> Open Layout on Map
                  </Link>
                )}
                {(() => {
                  const publishedPlot =
                    l.plots.find((p) => p.listingStatus === 'published' || p.listingStatus === 'approved') ||
                    l.plots[0];
                  if (!publishedPlot) return null;
                  return (
                    <button
                      type="button"
                      onClick={() =>
                        setQrTarget({
                          id: publishedPlot.listingId,
                          title: l.name || 'Colony Layout',
                        })
                      }
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-700 dark:text-emerald-300 cursor-pointer"
                      data-testid={`layout-qr-btn-${l.id}`}
                    >
                      <QrCode className="h-3.5 w-3.5" /> Layout QR
                    </button>
                  );
                })()}
              </div>
            </div>
            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.ul
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="divide-y divide-[var(--ps-border)] overflow-hidden border-t border-[var(--ps-border)]"
                >
                  {l.plots.map((p) => (
                    <li key={p.listingId} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between" data-testid={`layout-plot-row-${p.plotNumber}`}>
                      <Link href={buildListingRoute(p.listingId)} className="min-w-0 text-xs">
                        <span className="font-bold text-[var(--ps-text)]">Plot #{p.plotNumber}</span>
                        <span className="ml-1.5 text-[var(--ps-text-muted)]">
                          {p.areaSqft ? `${p.areaSqft.toLocaleString('en-IN')} sq.ft` : ''}
                          {p.priceInr ? ` · ₹${p.priceInr.toLocaleString('en-IN')}` : ''}
                        </span>
                      </Link>
                      <div className="grid grid-cols-3 gap-1.5 sm:flex" role="group" aria-label={`Plot #${p.plotNumber} availability`}>
                        {FLIP_OPTIONS.map((opt) => {
                          const active = p.availability === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={active}
                              disabled={flipping === p.listingId}
                              onClick={() => void flip(l.id, p, opt.id)}
                              className={`inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border px-2.5 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                                active ? opt.active : 'border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                              data-testid={`plot-flip-${p.plotNumber}-${opt.id}`}
                            >
                              {flipping === p.listingId && active ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </li>
                  ))}
                </motion.ul>
              )}
            </AnimatePresence>
          </article>
        );
      })}

      <LayoutSpecsModal
        layout={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setReloadTick((t) => t + 1);
          onChanged?.();
        }}
      />

      {qrTarget && (
        <QrKitStudioModal
          open
          listing={{
            id: qrTarget.id,
            title: qrTarget.title,
            vertical: 'real_estate',
          }}
          brandedUnlocked={qrBrandedUnlocked}
          entitlementLoading={qrEntitlementsLoading}
          initialTemplate="colony_layout"
          onUpgrade={() => window.location.assign('/pricing')}
          onClose={() => setQrTarget(null)}
        />
      )}
    </div>
  );
}

export default PropertyLayoutsManager;
