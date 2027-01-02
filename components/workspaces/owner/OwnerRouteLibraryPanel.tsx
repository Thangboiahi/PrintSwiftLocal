'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Archive,
  ArrowLeftRight,
  ArrowRight,
  Copy,
  Edit3,
  MapPin,
  Plus,
  RotateCcw,
  Route as RouteIcon,
  Trash2,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { FormModal } from '@/components/ui/FormModal';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import {
  ActionMenuDropdown,
  type ActionMenuItem,
} from '@/components/ui/ActionMenuDropdown';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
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

interface CorridorGroup {
  key: string;
  outbound: LibraryRouteRow;
  inbound: LibraryRouteRow | null;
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
  refreshNonce?: number;
  onCountChange?: (activeCorridorCount: number) => void;
}

function formatDuration(mins: number | null): string {
  if (!mins || mins <= 0) return '';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h${m > 0 ? ` ${m}m` : ''}` : `${m}m`;
}

export function OwnerRouteLibraryPanel({
  ownerId,
  vehicles,
  refreshNonce = 0,
  onCountChange,
}: OwnerRouteLibraryPanelProps) {
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();
  const router = useRouter();
  const [routes, setRoutes] = useState<LibraryRouteRow[]>([]);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [activeLegByCorridor, setActiveLegByCorridor] = useState<Record<string, 'outbound' | 'inbound'>>({});

  // Assign modal
  const [assignRoute, setAssignRoute] = useState<LibraryRouteRow | null>(null);
  const [targetVehicleId, setTargetVehicleId] = useState('');
  const [includeReturn, setIncludeReturn] = useState(true);
  const [assigning, setAssigning] = useState(false);

  // Manage / Unassign vehicles modal
  const [manageRoute, setManageRoute] = useState<LibraryRouteRow | null>(null);
  const [busyUnassignId, setBusyUnassignId] = useState<string | null>(null);

  const loadLibrary = useCallback(async () => {
    if (!isSupabaseConfigured() || !ownerId) {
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
        if (!list.includes(String(row.vehicle_listing_id))) {
          list.push(String(row.vehicle_listing_id));
        }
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
  }, [loadLibrary, refreshNonce]);

  const vehicleNameById = useMemo(
    () => new Map(vehicles.map((v) => [v.id, v.title])),
    [vehicles]
  );

  // Merge linked Outbound + Return pairs into 1 clean Corridor Card
  const groupCorridors = useCallback((rows: LibraryRouteRow[]): CorridorGroup[] => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const consumed = new Set<string>();
    const groups: CorridorGroup[] = [];

    for (const r of rows) {
      if (consumed.has(r.id)) continue;
      const partner = r.return_route_id ? byId.get(r.return_route_id) : null;
      if (partner && !consumed.has(partner.id)) {
        const rIsReturn = /\(return\)/i.test(r.route_name);
        const pIsReturn = /\(return\)/i.test(partner.route_name);
        const outbound = rIsReturn && !pIsReturn ? partner : r;
        const inbound = outbound.id === r.id ? partner : r;
        consumed.add(outbound.id);
        consumed.add(inbound.id);
        groups.push({ key: outbound.id, outbound, inbound });
      } else {
        consumed.add(r.id);
        groups.push({ key: r.id, outbound: r, inbound: null });
      }
    }
    return groups;
  }, []);

  const activeRows = useMemo(() => routes.filter((r) => !r.archived_at), [routes]);
  const archivedRows = useMemo(() => routes.filter((r) => Boolean(r.archived_at)), [routes]);
  const activeCorridors = useMemo(() => groupCorridors(activeRows), [activeRows, groupCorridors]);
  const archivedCorridors = useMemo(() => groupCorridors(archivedRows), [archivedRows, groupCorridors]);

  useEffect(() => {
    onCountChange?.(activeCorridors.length);
  }, [activeCorridors.length, onCountChange]);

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

  const handleUnassignVehicle = async (routeRow: LibraryRouteRow, vehicleId: string) => {
    setBusyUnassignId(vehicleId);
    try {
      const { error } = await supabase
        .from('vehicle_route_assignments')
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq('route_id', routeRow.id)
        .eq('vehicle_listing_id', vehicleId);
      if (error) throw error;
      toast.success('Vehicle unassigned from route.');
      await loadLibrary();
      setManageRoute((prev) =>
        prev
          ? {
              ...prev,
              assignedVehicleIds: prev.assignedVehicleIds.filter((id) => id !== vehicleId),
            }
          : null
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not unassign vehicle.');
    } finally {
      setBusyUnassignId(null);
    }
  };

  const handleDuplicateVariant = async (routeRow: LibraryRouteRow) => {
    setDuplicatingId(routeRow.id);
    try {
      const { data, error } = await supabase.rpc('duplicate_bus_route_variant', {
        p_source_route_id: routeRow.id,
        p_new_title: null,
      });
      if (error) throw error;
      const cloned = (data as { route?: { id?: string; route_name?: string } } | null)?.route;
      if (!cloned?.id) throw new Error('Unable to clone route variant.');
      const targetVid = routeRow.assignedVehicleIds[0] || vehicles[0]?.id || null;
      if (targetVid) {
        await supabase.rpc('assign_route_to_vehicle', {
          p_vehicle_listing_id: targetVid,
          p_route_id: cloned.id,
          p_include_return: false,
          p_overrides: {},
        });
      }
      toast.success(`Created "${cloned.route_name || 'Branch Variant'}". Opening editor…`);
      await loadLibrary();
      if (targetVid) {
        router.push(
          `/workspace/owner/vehicles/${encodeURIComponent(targetVid)}?tab=routes&editRoute=${encodeURIComponent(cloned.id)}`
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not duplicate route variant.');
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleToggleArchive = async (routeRow: LibraryRouteRow, archive: boolean) => {
    if (archive) {
      const ok = await confirm({
        title: `Archive "${routeRow.route_name}"?`,
        description:
          'Historical trip records and ticket snapshots are preserved safely. You can restore this route anytime.',
        confirmLabel: 'Archive Route',
        cancelLabel: 'Cancel',
        variant: 'danger',
      });
      if (!ok) return;
    }
    try {
      const { error } = await supabase.rpc('set_bus_route_archive_state', {
        p_route_id: routeRow.id,
        p_archive: archive,
        p_reason: archive ? 'owner_retired' : null,
      });
      if (error) throw error;
      toast.success(archive ? 'Route archived.' : 'Route restored to library.');
      await loadLibrary();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update archive status.');
    }
  };

  const visibleCorridors = showArchived ? archivedCorridors : activeCorridors;
  const firstVehicleHref = vehicles[0]
    ? `/workspace/owner/vehicles/${vehicles[0].id}?tab=routes&newRoute=1`
    : null;

  return (
    <div data-testid="owner-route-library-panel" className="space-y-3.5">
      {/* Compact Library Header — zero duplicate Refresh button */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
            <RouteIcon className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
            <span>
              Shared Route Library ({activeCorridors.length}{' '}
              {activeCorridors.length === 1 ? 'corridor' : 'corridors'})
            </span>
          </h3>
          <p className="text-xs text-[var(--ps-text-muted)]">
            Share corridors across multiple vehicles — each keeps its own seat map and fare overrides.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            data-testid="library-archived-toggle"
            aria-pressed={showArchived}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors cursor-pointer ${
              showArchived
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-text)]'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            <Archive className="h-3.5 w-3.5 shrink-0" />
            <span>Archived ({archivedCorridors.length})</span>
          </button>
          {firstVehicleHref && (
            <Link
              href={firstVehicleHref}
              data-testid="library-new-route-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-extrabold text-[var(--btn-primary-fg)] hover:opacity-95"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span>New Route</span>
            </Link>
          )}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="dd-shimmer h-40 rounded-2xl border border-[var(--ps-border)]" />
          <div className="dd-shimmer h-40 rounded-2xl border border-[var(--ps-border)]" />
        </div>
      ) : visibleCorridors.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center space-y-2">
          <p className="text-sm font-bold text-[var(--ps-text)]">
            {showArchived ? 'No archived corridors' : 'No corridors in your library yet'}
          </p>
          <p className="text-xs text-[var(--ps-text-muted)]">
            {showArchived
              ? 'Retired routes will appear here with preserved trip history.'
              : 'Create a route to share stops, fares, and cached map paths across your fleet.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {visibleCorridors.map((group) => {
            const activeLegKey = group.inbound
              ? activeLegByCorridor[group.key] || 'outbound'
              : 'outbound';
            const current = activeLegKey === 'inbound' && group.inbound ? group.inbound : group.outbound;
            const editVehicleId = current.assignedVehicleIds[0] || vehicles[0]?.id || null;
            const durText = formatDuration(current.estimated_duration_mins);
            const normalizedTitle = current.route_name
              .replace(/\s*\(return\)\s*$/i, '')
              .trim()
              .toLowerCase();
            const normalizedLegs = `${current.origin_city} → ${current.destination_city}`
              .trim()
              .toLowerCase();
            const titleIsDifferentFromLegs = normalizedTitle !== normalizedLegs;

            const menuItems: ActionMenuItem[] = [
              ...(editVehicleId && !current.archived_at
                ? [
                    {
                      id: 'edit-route',
                      label: 'Edit Route',
                      icon: <Edit3 className="h-4 w-4" />,
                      href: `/workspace/owner/vehicles/${editVehicleId}?tab=routes&editRoute=${encodeURIComponent(current.id)}`,
                    },
                  ]
                : []),
              ...(!current.archived_at
                ? [
                    {
                      id: 'duplicate-variant',
                      label: duplicatingId === current.id ? 'Duplicating…' : 'Duplicate as Branch Variant',
                      icon: <Copy className="h-4 w-4" />,
                      onClick: () => void handleDuplicateVariant(current),
                    },
                    {
                      id: 'manage-vehicles',
                      label: 'Manage / Unassign Vehicles',
                      icon: <ArrowLeftRight className="h-4 w-4" />,
                      onClick: () => setManageRoute(current),
                    },
                  ]
                : []),
              current.archived_at
                ? {
                    id: 'restore',
                    label: 'Restore Route',
                    icon: <RotateCcw className="h-4 w-4" />,
                    onClick: () => void handleToggleArchive(current, false),
                  }
                : {
                    id: 'archive',
                    label: 'Archive Route',
                    icon: <Trash2 className="h-4 w-4" />,
                    variant: 'danger' as const,
                    onClick: () => void handleToggleArchive(current, true),
                  },
            ];

            return (
              <div
                key={group.key}
                data-testid={`library-corridor-card-${group.key}`}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col gap-3 min-w-0"
              >
                {/* Outbound / Return Switcher when round-trip linked */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {group.inbound ? (
                    <div
                      role="tablist"
                      aria-label="Corridor direction"
                      className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeLegKey === 'outbound'}
                        onClick={() =>
                          setActiveLegByCorridor((p) => ({ ...p, [group.key]: 'outbound' }))
                        }
                        className={`min-h-[36px] rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                          activeLegKey === 'outbound'
                            ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        Outbound (→)
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeLegKey === 'inbound'}
                        onClick={() =>
                          setActiveLegByCorridor((p) => ({ ...p, [group.key]: 'inbound' }))
                        }
                        className={`min-h-[36px] rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                          activeLegKey === 'inbound'
                            ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        Return (←)
                      </button>
                    </div>
                  ) : (
                    <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[10px] font-bold text-[var(--ps-text-muted)]">
                      One-Way Route
                    </span>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5">
                    {current.route_distance_km != null && current.route_distance_km > 0 && (
                      <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                        {current.route_distance_km.toFixed(0)} km
                      </span>
                    )}
                    <span className="rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                      {current.assignedVehicleIds.length}{' '}
                      {current.assignedVehicleIds.length === 1 ? 'vehicle' : 'vehicles'}
                    </span>
                  </div>
                </div>

                {/* Single clean corridor identity — no duplicated title/subtitle */}
                <div className="space-y-0.5 min-w-0">
                  <h4 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                    {titleIsDifferentFromLegs
                      ? current.route_name
                      : `${current.origin_city} → ${current.destination_city}`}
                  </h4>
                  <p className="text-xs text-[var(--ps-text-muted)] tabular-nums leading-snug">
                    {titleIsDifferentFromLegs
                      ? `${current.origin_city} → ${current.destination_city} · `
                      : ''}
                    From ₹{current.base_fare_inr.toLocaleString('en-IN')}
                    {durText ? ` · ${durText}` : ''}
                  </p>
                </div>

                {/* Assigned vehicle chips — non-truncated arrow */}
                {current.assignedVehicleIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {current.assignedVehicleIds.map((vid) => (
                      <Link
                        key={vid}
                        href={`/workspace/owner/vehicles/${vid}?tab=routes`}
                        className="inline-flex max-w-[230px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[10.5px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                      >
                        <span className="truncate">{vehicleNameById.get(vid) || 'Vehicle'}</span>
                        <ArrowRight className="h-3 w-3 shrink-0 text-[var(--ps-accent)]" />
                      </Link>
                    ))}
                  </div>
                )}

                {/* Actions */}
                <div className="flex items-center gap-2 pt-1 mt-auto">
                  {!current.archived_at ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAssignRoute(current);
                        const alt = vehicles.find((v) => !current.assignedVehicleIds.includes(v.id));
                        setTargetVehicleId(alt?.id || vehicles[0]?.id || '');
                        setIncludeReturn(Boolean(current.return_route_id));
                      }}
                      data-testid={`library-assign-btn-${current.id}`}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer"
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
                      <span>Assign to Vehicle</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleToggleArchive(current, false)}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                      <span>Restore Route</span>
                    </button>
                  )}
                  <Link
                    href={`/explore?showRoute=${encodeURIComponent(current.id)}`}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] whitespace-nowrap"
                  >
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
                    <span>Preview Map</span>
                  </Link>
                  <ActionMenuDropdown
                    showDotsOnly
                    align="right"
                    items={menuItems}
                    testId={`library-route-more-${current.id}`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Assign Route to Vehicle Modal */}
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
                description: `${v.vehicle_reg_no || 'No reg'} · ${v.total_seats} seats`,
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

      {/* Manage / Unassign Vehicles Modal */}
      <FormModal
        isOpen={Boolean(manageRoute)}
        onClose={() => setManageRoute(null)}
        title="Manage Assigned Vehicles"
        subtitle={manageRoute?.route_name || ''}
        isDirty={false}
        isValid={true}
        submitLabel="Done"
        cancelLabel="Close"
        successToastMessage={false}
        maxWidthClassName="max-w-md"
        onSubmit={() => setManageRoute(null)}
      >
        <div className="space-y-2 text-xs">
          {manageRoute && manageRoute.assignedVehicleIds.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--ps-border)] p-4 text-center text-[var(--ps-text-muted)]">
              No vehicles currently assigned to this route.
            </p>
          ) : (
            manageRoute?.assignedVehicleIds.map((vid) => (
              <div
                key={vid}
                className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2"
              >
                <span className="font-bold text-[var(--ps-text)] truncate">
                  {vehicleNameById.get(vid) || 'Vehicle'}
                </span>
                <button
                  type="button"
                  disabled={busyUnassignId === vid}
                  onClick={() => void handleUnassignVehicle(manageRoute, vid)}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 text-[11px] font-bold text-rose-600 dark:text-rose-400 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>{busyUnassignId === vid ? 'Removing…' : 'Unassign'}</span>
                </button>
              </div>
            ))
          )}
        </div>
      </FormModal>
      {confirmDialog}
    </div>
  );
}
