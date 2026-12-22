'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Bus, CheckCircle2, ExternalLink, Loader2, XCircle } from 'lucide-react';
import { toast } from '@/components/ui/ToastProvider';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

interface PartnerVehicleRow {
  id: string;
  title: string;
  vehicle_category: string | null;
  counter_listing_id: string;
  counter_link_status: string;
  allow_counter_staff_ops: boolean;
  total_seats: number | null;
  counter_title?: string;
}

export function PartnerVehiclesBoard({
  counterListingIds,
  isStaffMode = false,
}: {
  counterListingIds: string[];
  isStaffMode?: boolean;
}) {
  const [vehicles, setVehicles] = useState<PartnerVehicleRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured() || counterListingIds.length === 0) {
      setVehicles([]);
      return;
    }
    const { data } = await supabase
      .from('vehicle_listings')
      .select('id, title, vehicle_category, counter_listing_id, counter_link_status, allow_counter_staff_ops, total_seats, listings:counter_listing_id(title)')
      .in('counter_listing_id', counterListingIds)
      .in('counter_link_status', ['pending_counter_confirm', 'confirmed_by_counter'])
      .eq('is_active', true)
      .order('title');

    if (!Array.isArray(data)) return;
    setVehicles(
      (data as Array<Record<string, unknown>>).map((row) => {
        const cl = row.listings as { title?: string } | null;
        return {
          id: String(row.id),
          title: String(row.title || 'Vehicle'),
          vehicle_category: row.vehicle_category ? String(row.vehicle_category) : null,
          counter_listing_id: String(row.counter_listing_id || ''),
          counter_link_status: String(row.counter_link_status || ''),
          allow_counter_staff_ops: Boolean(row.allow_counter_staff_ops),
          total_seats: row.total_seats != null ? Number(row.total_seats) : null,
          counter_title: cl?.title || 'Your Counter',
        };
      })
    );
  }, [counterListingIds]);

  useEffect(() => {
    void load();
  }, [load]);

  const respond = async (vehicleId: string, action: 'confirm' | 'decline') => {
    setBusyId(vehicleId);
    try {
      const { error } = await supabase.rpc('counter_respond_partner_vehicle', {
        p_vehicle_listing_id: vehicleId,
        p_action: action,
      });
      if (error) {
        toast.error(error.message || 'Action failed.');
        return;
      }
      toast.success(
        action === 'confirm'
          ? 'Vehicle confirmed on your Counter Departures Board.'
          : 'Partner vehicle request declined.'
      );
      await load();
    } finally {
      setBusyId(null);
    }
  };

  if (vehicles.length === 0) return null;

  const pending = vehicles.filter((v) => v.counter_link_status === 'pending_counter_confirm');
  const confirmed = vehicles.filter((v) => v.counter_link_status === 'confirmed_by_counter');

  return (
    <section
      data-testid="partner-vehicles-board"
      className="rounded-2xl border border-sky-500/30 bg-[var(--ps-surface)] p-4 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bus className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
            Counter Departures Board
          </h3>
        </div>
        <span className="rounded-full bg-sky-500/12 px-2.5 py-0.5 text-[11px] font-bold text-sky-700 dark:text-sky-300">
          {confirmed.length} linked
        </span>
      </div>

      {!isStaffMode && pending.length > 0 && (
        <div className="space-y-2">
          {pending.map((v) => (
            <div
              key={v.id}
              data-testid={`partner-vehicle-request-${v.id}`}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/8 p-3"
            >
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[var(--ps-text)] truncate">
                  {v.title}
                </p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  Requested to operate from <strong>{v.counter_title}</strong>
                  {v.allow_counter_staff_ops ? ' · Staff seat/boarding ops enabled' : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyId === v.id}
                  onClick={() => void respond(v.id, 'confirm')}
                  data-testid={`confirm-partner-vehicle-${v.id}`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                >
                  {busyId === v.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  <span>Confirm Partner</span>
                </button>
                <button
                  type="button"
                  disabled={busyId === v.id}
                  onClick={() => void respond(v.id, 'decline')}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>Decline</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {confirmed.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {confirmed.map((v) => (
            <Link
              key={v.id}
              href={`/vehicles/${encodeURIComponent(v.id)}`}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs hover:border-sky-500 transition-colors"
            >
              <div className="min-w-0">
                <p className="font-bold text-[var(--ps-text)] truncate">{v.title}</p>
                <p className="text-[10px] text-[var(--ps-text-muted)]">
                  {(v.vehicle_category || 'vehicle').replace(/_/g, ' ')}
                  {v.total_seats ? ` · ${v.total_seats} seats` : ''}
                  {v.allow_counter_staff_ops ? ' · Staff Ops OK' : ' · View Only'}
                </p>
              </div>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
