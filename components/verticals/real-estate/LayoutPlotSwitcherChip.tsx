'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, ChevronLeft, ChevronRight, Grid3x3 } from 'lucide-react';
import { buildListingRoute } from '@/lib/routes';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

/**
 * v40s: "Plot #3 of 6 in [Layout Name]" switcher (public bundle — no Turf / Maps).
 * Prev / next jump between the publicly visible sibling plots of a Master Layout,
 * and the expandable strip shows every plot tinted by availability.
 */
export interface LayoutPlotSwitcherChipProps {
  listingId: string;
  layoutId: string | null | undefined;
  className?: string;
  onNavigate?: () => void;
}

interface SiblingPlot {
  listingId: string;
  plotNumber: string;
  availability: string;
}

const TONE: Record<string, string> = {
  available: 'border-emerald-500/60 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  under_offer: 'border-amber-500/60 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  sold_rented: 'border-slate-400/50 bg-slate-500/10 text-slate-500 line-through dark:text-slate-400',
  paused: 'border-slate-400/50 bg-slate-500/10 text-slate-500 dark:text-slate-400',
};

function comparePlot(a: string, b: string) {
  return a.localeCompare(b, 'en', { numeric: true });
}

export function LayoutPlotSwitcherChip({ listingId, layoutId, className = '', onNavigate }: LayoutPlotSwitcherChipProps) {
  const [layoutName, setLayoutName] = useState<string | null>(null);
  const [plots, setPlots] = useState<SiblingPlot[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!layoutId || !isSupabaseConfigured()) return;
    let active = true;
    (async () => {
      const [{ data: layout }, { data: profs }] = await Promise.all([
        supabase.from('property_layouts').select('name').eq('id', layoutId).maybeSingle(),
        supabase
          .from('listing_real_estate_profiles')
          .select('listing_id, plot_number, availability_status')
          .eq('layout_id', layoutId)
          .limit(60),
      ]);
      const rows = Array.isArray(profs) ? (profs as Array<Record<string, unknown>>) : [];
      const ids = rows.map((r) => String(r.listing_id));
      // Only link plots the viewer can actually open (RLS hides pending / draft rows).
      const { data: visible } = ids.length
        ? await supabase.from('listings').select('id').in('id', ids)
        : { data: [] as Array<{ id: string }> };
      const visibleIds = new Set((Array.isArray(visible) ? visible : []).map((v) => String((v as { id: string }).id)));
      visibleIds.add(listingId);
      if (!active) return;
      setLayoutName((layout as { name?: string } | null)?.name || null);
      setPlots(
        rows
          .filter((r) => visibleIds.has(String(r.listing_id)))
          .map((r) => ({
            listingId: String(r.listing_id),
            plotNumber: r.plot_number ? String(r.plot_number) : '?',
            availability: typeof r.availability_status === 'string' ? r.availability_status : 'available',
          }))
          .sort((a, b) => comparePlot(a.plotNumber, b.plotNumber))
      );
    })().catch(() => {
      // optional enhancement
    });
    return () => {
      active = false;
    };
  }, [layoutId, listingId]);

  const index = useMemo(() => plots.findIndex((p) => p.listingId === listingId), [plots, listingId]);
  if (!layoutId || plots.length < 2 || index < 0) return null;

  const current = plots[index];
  const prev = index > 0 ? plots[index - 1] : null;
  const next = index < plots.length - 1 ? plots[index + 1] : null;
  const navBtn =
    'grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] transition-colors hover:bg-[var(--ps-surface-alt)]';

  return (
    <div className={`rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2 ${className}`} data-testid="layout-plot-switcher">
      <div className="flex items-center gap-2">
        {prev ? (
          <Link href={buildListingRoute(prev.listingId)} onClick={onNavigate} aria-label={`Previous plot #${prev.plotNumber}`} className={navBtn}>
            <ChevronLeft className="h-4 w-4" />
          </Link>
        ) : (
          <span className={`${navBtn} opacity-40`} aria-hidden>
            <ChevronLeft className="h-4 w-4" />
          </span>
        )}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold text-[var(--ps-text)]"
          data-testid="layout-plot-switcher-label"
        >
          <Grid3x3 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
          <span className="truncate">
            Plot #{current.plotNumber} of {plots.length}
            {layoutName ? ` in ${layoutName}` : ''}
          </span>
          <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {next ? (
          <Link href={buildListingRoute(next.listingId)} onClick={onNavigate} aria-label={`Next plot #${next.plotNumber}`} className={navBtn}>
            <ChevronRight className="h-4 w-4" />
          </Link>
        ) : (
          <span className={`${navBtn} opacity-40`} aria-hidden>
            <ChevronRight className="h-4 w-4" />
          </span>
        )}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto overscroll-contain pb-0.5">
              {plots.map((p) => {
                const isCurrent = p.listingId === listingId;
                const cls = `inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border px-2.5 text-xs font-bold ${
                  TONE[p.availability] || TONE.available
                } ${isCurrent ? 'ring-2 ring-[var(--ps-ring)]' : ''}`;
                return isCurrent ? (
                  <span key={p.listingId} className={cls} aria-current="page">
                    #{p.plotNumber}
                  </span>
                ) : (
                  <Link key={p.listingId} href={buildListingRoute(p.listingId)} onClick={onNavigate} className={cls}>
                    #{p.plotNumber}
                  </Link>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default LayoutPlotSwitcherChip;
