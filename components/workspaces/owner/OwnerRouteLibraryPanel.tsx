'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Archive,
  ArrowLeftRight,
  MapPin,
  RefreshCw,
  Route as RouteIcon,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { FormModal } from '@/components/ui/FormModal';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { toast } from '@/components/ui/ToastProvider';

interface LibraryRouteRow {
  id: string;
  route_name: string;
  origin_city: string;
  destination_city: string;
  base_fare_inr: number;
  estimated_duration_mins: number | null;
  route_distance_km: number | null;
  return_route_id: string | null;
  archived_at: string | null;
  assignedVehicleIds: string[];
}

interface FleetVehicleOption {
  id: string;
  title: string;
  vehicle_reg_no: string | null;
  total_seats: number;
}

export interface OwnerRouteLibraryPanelProps {
  ownerId?: string | null;
  vehicles: FleetVehicleOption[];
}

export function OwnerRouteLibraryPanel({
  ownerId,
  vehicles,
}: OwnerRouteLibraryPanelProps) {
  const [routes, setRoutes] = useState<LibraryRouteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [assignRoute, setAssignRoute] = useState<LibraryRouteRow | null>(null);
  const [targetVehicleId, setTargetVehicleId] = useState('');
  const [includeReturn, setIncludeReturn] = useState(true);
  const [assigning, setAssigning] = useState(false);

  const loadLibrary = useCallback(async () => {
    if (!isSupabaseConfigured || !ownerId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [rtRes, asRes] = await Promise.all([
        supabase
          .from('bus_routes')
          .select(
            'id, route_name, origin_city, destination_city, base_fare_inr, estimated_duration_mins, route_distance_km, return_route_id, archived_at'
          )
          .eq('owner_id', ownerId)
          .order('created_at', { ascending: false }),
        supabase
          .from('vehicle_route_assignments')
          .select('route_id, vehicle_listing_id')
          .eq('owner_id', ownerId)
          .eq('is_active', true),
      ]);

      const vehByRoute = new Map<string, string[]>();
      for (const row of (asRes.data || []) as Array<{ route_id: string; vehicle_listing_id: string }>) {
        const rid = String(row.route_id);
        const list = vehByRoute.get(rid) || [];
        list.push(String(row.vehicle_listing_id));
        vehByRoute.set(rid, list);
      }

      setRoutes(
        ((rtRes.data || []) as Array<Record<string, unknown>>).map((r) => ({
          id: String(r.id),
          route_name: String(r.route_name || 'Route'),
          origin_city: String(r.origin_city || ''),
          destination_city: String(r.destination_city || ''),
          base_fare_inr: Number(r.base_fare_inr || 0),
          estimated_duration_mins: r.estimated_duration_mins ? Number(r.estimated_duration_mins) : null,
          route_distance_km: r.route_distance_km != null ? Number(r.route_distance_km) : null,
          return_route_id: r.return_route_id ? String(r.return_route_id) : null,
          archived_at: r.archived_at ? String(r.archived_at) : null,
          assignedVehicleIds: vehByRoute.get(String(r.id)) || [],
        }))
      );
    } finally {
      setLoading(false);
    }
  }, [ownerId]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  const vehicleNameById = useMemo(
    () => new Map(vehicles.map((v) => [v.id, v.title])),
    [vehicles]
  );

  const handleAssign = async () => {
    if (!assignRoute || !targetVehicleId) return;
    setAssigning(true);
    try {
      const { error } = await supabase.rpc('assign_route_to_vehicle', {
        p_vehicle_listing_id: targetVehicleId,
        p_route_id: assignRoute.id,
        p_include_return: includeReturn,
        p_overrides: {},
      });
      if (error) throw error;
      toast.success(`Assigned "${assignRoute.route_name}" successfully.`);
      setAssignRoute(null);
      setTargetVehicleId('');
      await loadLibrary();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to assign route.');
    } finally {
      setAssigning(false);
    }
  };

  const activeRoutes = routes.filter((r) => !r.archived_at);
  const archivedRoutes = routes.filter((r) => Boolean(r.archived_at));

  return (
    <div data-testid="owner-route-library-panel" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5">
        <div>
          <h3 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
            <RouteIcon className="h-4 w-4 text-[var(--ps-accent)]" />
            <span>Shared Route Library ({activeRoutes.length})</span>
          </h3>
          <p className="text-xs text-[var(--ps-text-muted)]">
            Share any corridor across multiple buses, Sumos, or Wingers — each vehicle keeps its own seat map and fare overrides.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadLibrary()}
          aria-label="Refresh route library"
          className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="dd-shimmer h-36 rounded-2xl border border-[var(--ps-border)]" />
          <div className="dd-shimmer h-36 rounded-2xl border border-[var(--ps-border)]" />
        </div>
      ) : activeRoutes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center space-y-2">
          <p className="text-sm font-bold text-[var(--ps-text)]">No routes in your library yet</p>
          <p className="text-xs text-[var(--ps-text-muted)]">
            Open any vehicle workspace to create your first corridor route.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {activeRoutes.map((rt) => (
            <div
              key={rt.id}
              data-testid={`library-route-card-${rt.id}`}
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col gap-3"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                    Assigned to {rt.assignedVehicleIds.length}{' '}
                    {rt.assignedVehicleIds.length === 1 ? 'vehicle' : 'vehicles'}
                  </span>
                  {rt.route_distance_km != null && rt.route_distance_km > 0 && (
                    <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                      {rt.route_distance_km.toFixed(0)} km
                    </span>
                  )}
                  {rt.return_route_id && (
                    <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                      Round-trip linked
                    </span>
                  )}
                </div>
                <h4 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                  {rt.route_name}
                </h4>
                <p className="text-xs text-[var(--ps-text-muted)] tabular-nums">
                  {rt.origin_city} → {rt.destination_city} · From ₹{rt.base_fare_inr}
                  {rt.estimated_duration_mins ? ` · ${Math.floor(rt.estimated_duration_mins / 60)}h ${rt.estimated_duration_mins % 60}m` : ''}
                </p>
              </div>

              {rt.assignedVehicleIds.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {rt.assignedVehicleIds.map((vid) => (
                    <Link
                      key={vid}
                      href={`/workspace/owner/vehicles/${vid}?tab=routes`}
                      className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 text-[10px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] truncate max-w-[190px]"
                    >
                      {vehicleNameById.get(vid) || 'Vehicle'} →
                    </Link>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1 mt-auto">
                <button
                  type="button"
                  onClick={() => {
                    setAssignRoute(rt);
                    const alt = vehicles.find((v) => !rt.assignedVehicleIds.includes(v.id));
                    setTargetVehicleId(alt?.id || vehicles[0]?.id || '');
                    setIncludeReturn(Boolean(rt.return_route_id));
                  }}
                  data-testid={`library-assign-btn-${rt.id}`}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  <span>Assign to Vehicle</span>
                </button>
                <Link
                  href={`/explore?showRoute=${encodeURIComponent(rt.id)}`}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                >
                  <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Preview Map</span>
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {archivedRoutes.length > 0 && (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 flex items-center justify-between gap-2 text-xs text-[var(--ps-text-muted)]">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Archive className="h-3.5 w-3.5" />
            {archivedRoutes.length} archived route{archivedRoutes.length === 1 ? '' : 's'} preserved with trip history
          </span>
        </div>
      )}

      <FormModal
        isOpen={Boolean(assignRoute)}
        onClose={() => setAssignRoute(null)}
        title="Assign Route to Vehicle"
        subtitle={assignRoute?.route_name || ''}
        submitLabel={assigning ? 'Assigning...' : 'Assign Route'}
        isSubmitting={assigning}
        isDirty={Boolean(targetVehicleId)}
        isValid={Boolean(targetVehicleId)}
        maxWidthClassName="max-w-md"
        onSubmit={() => void handleAssign()}
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-bold text-[var(--ps-text)]">
              Vehicle *
            </label>
            <CustomSelectModal
              value={targetVehicleId}
              onChange={setTargetVehicleId}
              placeholder="Choose a vehicle..."
              options={vehicles.map((v) => ({
                value: v.id,
                label: v.title,
                subtitle: `${v.vehicle_reg_no || 'No reg'} · ${v.total_seats} seats`,
              }))}
            />
          </div>
          {assignRoute?.return_route_id && (
            <label className="flex min-h-[44px] items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 cursor-pointer">
              <span className="font-bold text-[var(--ps-text)]">Include linked return leg</span>
              <input
                type="checkbox"
                checked={includeReturn}
                onChange={(e) => setIncludeReturn(e.target.checked)}
                className="h-4 w-4 accent-[var(--ps-accent)]"
              />
            </label>
          )}
        </div>
      </FormModal>
    </div>
  );
}
