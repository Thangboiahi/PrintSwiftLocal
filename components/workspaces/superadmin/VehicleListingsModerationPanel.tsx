'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Loader2,
  PauseCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import { useHub } from '@/components/providers/AppConfigProvider';
import { useAuth } from '@/lib/auth';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { ScrollableTabRail } from '@/components/workspaces/superadmin/ScrollableTabRail';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

interface VehicleModerationRow {
  id: string;
  title: string;
  vehicle_reg_no: string | null;
  stand_locality: string | null;
  booking_mode: string | null;
  pricing_model: string | null;
  origin_hub_id: string | null;
  is_active: boolean;
  is_verified: boolean;
  created_at: string;
}

export interface VehicleListingsModerationPanelProps {
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

export function VehicleListingsModerationPanel({
  onNotice,
}: VehicleListingsModerationPanelProps) {
  const { hubs } = useHub();
  const { user, isLoading: authLoading } = useAuth();
  const toastNotice = useToastNotice();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [rows, setRows] = useState<VehicleModerationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'unverified' | 'verified'>('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const hubNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const h of hubs) m.set(h.id, h.name);
    return m;
  }, [hubs]);

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      onNotice?.({ type, text });
      toastNotice({ type, text });
    },
    [onNotice, toastNotice]
  );

  const loadVehicles = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      await supabase.auth.getSession();
      const { data, error } = await supabase
        .from('vehicle_listings')
        .select(
          'id, title, vehicle_reg_no, stand_locality, booking_mode, pricing_model, origin_hub_id, is_active, is_verified, created_at'
        )
        .order('created_at', { ascending: false })
        .limit(120);
      if (error) throw new Error(error.message);
      setRows(
        ((data || []) as Array<Record<string, unknown>>).map((r) => ({
          id: String(r.id || ''),
          title: String(r.title || 'Vehicle Listing'),
          vehicle_reg_no: r.vehicle_reg_no ? String(r.vehicle_reg_no) : null,
          stand_locality: r.stand_locality ? String(r.stand_locality) : null,
          booking_mode: r.booking_mode ? String(r.booking_mode) : null,
          pricing_model: r.pricing_model ? String(r.pricing_model) : null,
          origin_hub_id: r.origin_hub_id ? String(r.origin_hub_id) : null,
          is_active: Boolean(r.is_active),
          is_verified: Boolean(r.is_verified),
          created_at: String(r.created_at || ''),
        }))
      );
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Unable to load vehicle listings.'
      );
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    if (authLoading) return;
    queueMicrotask(() => {
      void loadVehicles();
    });
  }, [authLoading, user?.id, loadVehicles]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === 'unverified' && r.is_verified && r.is_active) return false;
      if (filter === 'verified' && (!r.is_verified || !r.is_active)) {
        return false;
      }
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        (r.vehicle_reg_no || '').toLowerCase().includes(q) ||
        (r.stand_locality || '').toLowerCase().includes(q)
      );
    });
  }, [filter, rows, search]);

  const unverifiedCount = useMemo(
    () => rows.filter((r) => !r.is_verified || !r.is_active).length,
    [rows]
  );

  const handleToggleVerify = async (
    row: VehicleModerationRow,
    approve: boolean
  ) => {
    const ok = await confirm({
      title: approve
        ? `Approve & Verify "${row.title}"?`
        : `Pause / Unverify "${row.title}"?`,
      description: approve
        ? 'Marks this fleet/charter vehicle listing as Verified & Active on /vehicles.'
        : 'Hides this vehicle listing from public /vehicles booking.',
      confirmLabel: approve ? 'Approve & Verify' : 'Pause Vehicle',
      variant: approve ? 'info' : 'warning',
    });
    if (!ok) return;

    setBusyId(row.id);
    setAppStatus('saving', 'Updating vehicle status...');
    try {
      const { error } = await guardWrite(
        supabase
          .from('vehicle_listings')
          .update({
            is_verified: approve,
            is_active: approve,
            updated_at: new Date().toISOString(),
          })
          .eq('id', row.id)
          .select('id'),
        'Vehicle listings'
      );
      if (error) throw new Error(error.message);

      setAppStatus('success', approve ? 'Vehicle verified & live.' : 'Vehicle paused.');
      notify(
        'success',
        approve
          ? `"${row.title}" approved and live on /vehicles.`
          : `"${row.title}" paused.`
      );
      emitBadgesRefresh('admin_vehicle_moderated');
      await loadVehicles();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to update vehicle listing.';
      setAppStatus('error', msg);
      notify('error', msg);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      data-testid="admin-vehicle-moderation-panel"
      className="space-y-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5"
    >
      {confirmDialog}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Truck className="h-4 w-4 text-[var(--ps-accent)]" />
            <h2 className="text-base font-extrabold text-[var(--ps-text)]">
              Fleet &amp; Scheduled Charter Vehicles ({rows.length})
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
            Approve driver/operator vehicle listings so they carry the verified badge on <code className="font-mono">/vehicles</code>.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadVehicles()}
          disabled={loading}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <ScrollableTabRail
          ariaLabel="Vehicle moderation filter"
          activeId={filter}
          onSelect={setFilter}
          variant="subtle"
          items={[
            { id: 'all', label: 'All Vehicles', badge: rows.length || undefined },
            {
              id: 'unverified',
              label: 'Pending / Inactive',
              badge: unverifiedCount || undefined,
            },
            { id: 'verified', label: 'Verified & Live' },
          ]}
        />

        <div className="relative sm:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search vehicle title, reg no..."
            className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-10 pr-3.5 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
          />
        </div>
      </div>

      {loading ? (
        <div className="space-y-2.5">
          {[0, 1].map((i) => (
            <div
              key={i}
              className="dd-shimmer h-20 w-full rounded-xl border border-[var(--ps-border)]"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
          No vehicle listings match the selected filter.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((row) => {
            const isBusy = busyId === row.id;
            const hubName = row.origin_hub_id
              ? hubNameMap.get(row.origin_hub_id)
              : null;
            return (
              <div
                key={row.id}
                data-testid={`admin-vehicle-row-${row.id}`}
                className="flex flex-col gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[var(--ps-text)]">
                      {row.title}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                        row.is_verified && row.is_active
                          ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {row.is_verified && row.is_active
                        ? 'Verified & Live'
                        : row.is_active
                          ? 'Active · Unverified'
                          : 'Paused'}
                    </span>
                    {hubName && (
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                        {hubName}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--ps-text-muted)]">
                    {row.vehicle_reg_no ? `Reg: ${row.vehicle_reg_no} · ` : ''}
                    {row.stand_locality || 'Stand unspecified'} · Mode:{' '}
                    {row.booking_mode || 'full_vehicle'} ({row.pricing_model || 'per_km'})
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {(!row.is_verified || !row.is_active) && (
                    <button
                      type="button"
                      disabled={isBusy}
                      data-testid={`approve-vehicle-btn-${row.id}`}
                      onClick={() => void handleToggleVerify(row, true)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      )}
                      <span>Approve &amp; Verify</span>
                    </button>
                  )}
                  {row.is_active && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleVerify(row, false)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text-muted)] hover:border-amber-500/50 hover:text-amber-600 disabled:opacity-50 cursor-pointer"
                    >
                      <PauseCircle className="h-3.5 w-3.5" />
                      <span>Pause</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
