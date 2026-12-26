'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bus,
  Edit3,
  MapPin,
  Navigation,
  Plus,
  Power,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { ActionMenuDropdown } from '@/components/ui/ActionMenuDropdown';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { toast } from '@/components/ui/ToastProvider';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { buildInAppDirectionsUrl } from '@/lib/map/directions';
import type { ServiceHubRecord } from '@/lib/config/types';

export interface TransportStandRecord {
  id: string;
  hub_id: string;
  locality_id: string | null;
  slug: string;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  is_active: boolean;
  created_at: string;
  vehicle_count?: number;
}

export interface TransportStandsManagerProps {
  /** When set, strictly scopes the manager to this hub (Hub Manager desk). */
  hubId?: string;
  hubs: ServiceHubRecord[];
  defaultCenter?: { lat: number; lng: number };
  onNotice?: (message: string) => void;
}

const DEFAULT_LAMKA_CENTER = { lat: 24.3338, lng: 93.6796 };

function slugifyStand(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function TransportStandsManager({
  hubId,
  hubs,
  defaultCenter = DEFAULT_LAMKA_CENTER,
  onNotice,
}: TransportStandsManagerProps) {
  const isScoped = Boolean(hubId);
  const [filterHubId, setFilterHubId] = useState<string>(hubId || 'all');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewTab, setViewTab] = useState<'stands' | 'suggestions'>('stands');
  const [stands, setStands] = useState<TransportStandRecord[]>([]);
  const [suggestions, setSuggestions] = useState<
    Array<{
      id: string;
      hub_id: string;
      suggested_name: string;
      address_note: string | null;
      lat: number;
      lng: number;
      status: 'pending' | 'approved' | 'rejected';
      created_at: string;
    }>
  >([]);
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create / Edit modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingStand, setEditingStand] = useState<TransportStandRecord | null>(null);
  const [formHubId, setFormHubId] = useState<string>(hubId || hubs[0]?.id || '');
  const [formName, setFormName] = useState('');
  const [formSlug, setFormSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [formAddress, setFormAddress] = useState('');
  const [formCoords, setFormCoords] = useState<{ lat: number; lng: number }>(defaultCenter);
  const [formIsActive, setFormIsActive] = useState(true);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Delete confirmation dialog state
  const [deleteTarget, setDeleteTarget] = useState<TransportStandRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (hubId) {
      setFilterHubId(hubId);
    }
  }, [hubId]);

  const loadStands = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setLoadError(null);
    try {
      let query = supabase
        .from('transport_stands')
        .select('id, hub_id, locality_id, slug, name, address, lat, lng, is_active, created_at')
        .order('name', { ascending: true });

      const targetHub = hubId || (filterHubId !== 'all' ? filterHubId : '');
      if (targetHub) {
        query = query.eq('hub_id', targetHub);
      }

      let sugQuery = supabase
        .from('transport_stand_suggestions')
        .select('id, hub_id, suggested_name, address_note, lat, lng, status, created_at')
        .order('created_at', { ascending: false })
        .limit(50);
      if (targetHub) {
        sugQuery = sugQuery.eq('hub_id', targetHub);
      }

      const [{ data, error }, sugRes] = await Promise.all([query, sugQuery]);
      if (error) throw error;
      if (Array.isArray(sugRes.data)) {
        setSuggestions(
          sugRes.data as Array<{
            id: string;
            hub_id: string;
            suggested_name: string;
            address_note: string | null;
            lat: number;
            lng: number;
            status: 'pending' | 'approved' | 'rejected';
            created_at: string;
          }>
        );
      }

      const rows = (data ?? []) as TransportStandRecord[];
      // Fetch vehicle counts linked to these stands
      if (rows.length > 0) {
        const ids = rows.map((r) => r.id);
        const { data: vehicleRows } = await supabase
          .from('vehicle_listings')
          .select('transport_stand_id')
          .in('transport_stand_id', ids);
        const counts = new Map<string, number>();
        for (const v of vehicleRows ?? []) {
          const sid = (v as { transport_stand_id?: string | null }).transport_stand_id;
          if (sid) counts.set(sid, (counts.get(sid) ?? 0) + 1);
        }
        setStands(rows.map((r) => ({ ...r, vehicle_count: counts.get(r.id) ?? 0 })));
      } else {
        setStands([]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load transport stands.';
      setLoadError(msg);
    } finally {
      setIsLoading(false);
    }
  }, [hubId, filterHubId]);

  useEffect(() => {
    void loadStands();
  }, [loadStands]);

  const hubOptions = useMemo(
    () =>
      hubs.map((h) => ({
        value: h.id,
        label: h.name,
        description: h.state,
      })),
    [hubs]
  );

  const filterHubOptions = useMemo(
    () => [{ value: 'all', label: 'All Service Hubs' }, ...hubOptions],
    [hubOptions]
  );

  const hubNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of hubs) map.set(h.id, h.name);
    return map;
  }, [hubs]);

  const visibleStands = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return stands;
    return stands.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.address || '').toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q)
    );
  }, [stands, searchQuery]);

  const openCreateModal = () => {
    setEditingStand(null);
    const chosenHub = hubId || (filterHubId !== 'all' ? filterHubId : hubs[0]?.id || '');
    setFormHubId(chosenHub);
    setFormName('');
    setFormSlug('');
    setSlugTouched(false);
    setFormAddress('');
    setFormCoords(defaultCenter);
    setFormIsActive(true);
    setSubmitAttempted(false);
    setIsModalOpen(true);
  };

  const openEditModal = (stand: TransportStandRecord) => {
    setEditingStand(stand);
    setFormHubId(stand.hub_id);
    setFormName(stand.name);
    setFormSlug(stand.slug);
    setSlugTouched(true);
    setFormAddress(stand.address || '');
    setFormCoords({ lat: Number(stand.lat), lng: Number(stand.lng) });
    setFormIsActive(Boolean(stand.is_active));
    setSubmitAttempted(false);
    setIsModalOpen(true);
  };

  const resolvedSlug = slugTouched ? slugifyStand(formSlug) : slugifyStand(formName);
  const validationErrors: string[] = [];
  if (!formHubId) validationErrors.push('Select a service hub.');
  if (formName.trim().length < 2) validationErrors.push('Enter a stand name (at least 2 characters).');
  if (!resolvedSlug) validationErrors.push('A valid slug is required.');
  if (!Number.isFinite(formCoords.lat) || !Number.isFinite(formCoords.lng)) {
    validationErrors.push('Pin the stand location on the map.');
  }

  const isDirty = Boolean(
    editingStand
      ? formName !== editingStand.name ||
          resolvedSlug !== editingStand.slug ||
          formAddress !== (editingStand.address || '') ||
          formIsActive !== editingStand.is_active ||
          Math.abs(formCoords.lat - editingStand.lat) > 1e-5 ||
          Math.abs(formCoords.lng - editingStand.lng) > 1e-5
      : formName.trim().length > 0 || formAddress.trim().length > 0
  );

  const handleSave = async () => {
    setSubmitAttempted(true);
    if (validationErrors.length > 0) return;

    setIsSaving(true);
    try {
      const payload = {
        hub_id: formHubId,
        name: formName.trim(),
        slug: resolvedSlug,
        address: formAddress.trim() || null,
        lat: Number(formCoords.lat.toFixed(6)),
        lng: Number(formCoords.lng.toFixed(6)),
        is_active: formIsActive,
      };

      if (editingStand) {
        const { error } = await supabase
          .from('transport_stands')
          .update(payload)
          .eq('id', editingStand.id);
        if (error) throw error;
        toast.success(`Updated "${payload.name}".`);
        onNotice?.(`Updated transport stand "${payload.name}".`);
      } else {
        const { error } = await supabase.from('transport_stands').insert(payload);
        if (error) throw error;
        toast.success(`Added "${payload.name}".`);
        onNotice?.(`Added transport stand "${payload.name}".`);
      }

      setIsModalOpen(false);
      await loadStands();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save transport stand.';
      toast.error(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (stand: TransportStandRecord) => {
    try {
      const next = !stand.is_active;
      const { error } = await supabase
        .from('transport_stands')
        .update({ is_active: next })
        .eq('id', stand.id);
      if (error) throw error;
      toast.success(next ? `Activated "${stand.name}".` : `Paused "${stand.name}".`);
      await loadStands();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update stand status.');
    }
  };

  const handleDeleteStand = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const { error } = await supabase
        .from('transport_stands')
        .delete()
        .eq('id', deleteTarget.id);
      if (error) throw error;
      toast.success(`Deleted "${deleteTarget.name}".`);
      setDeleteTarget(null);
      await loadStands();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete stand.');
    } finally {
      setIsDeleting(false);
    }
  };

  const activeCount = stands.filter((s) => s.is_active).length;

  return (
    <div className="space-y-4 w-full min-w-0" data-testid="transport-stands-manager">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-extrabold text-[var(--ps-text)]">
            <Bus className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
            <span className="truncate">Shared Transport Stands</span>
            <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
              {activeCount} active / {stands.length}
            </span>
          </h3>
          <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
            Shared taxi, sumo, and bus pickup hubs. Vehicles linked here cluster into one clean stand pin on Explore.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadStands()}
            aria-label="Refresh transport stands"
            className="inline-flex min-h-[44px] w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            data-testid="add-transport-stand-btn"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] shadow-xs hover:opacity-95 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Add Stand</span>
          </button>
        </div>
      </div>

      {/* v42j: Stands | Stand Suggestions tabs */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setViewTab('stands')}
          data-testid="stands-subtab-stands"
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold cursor-pointer ${
            viewTab === 'stands'
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
          }`}
        >
          <span>Active Stands ({stands.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setViewTab('suggestions')}
          data-testid="stands-subtab-suggestions"
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold cursor-pointer ${
            viewTab === 'suggestions'
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
          }`}
        >
          <span>
            Stand Suggestions ({suggestions.filter((s) => s.status === 'pending').length} pending)
          </span>
        </button>
      </div>

      {viewTab === 'suggestions' ? (
        <div data-testid="stand-suggestions-review-list" className="space-y-2.5">
          {suggestions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
              No stand suggestions submitted yet. Vehicle operators can suggest new public pickup stands from Step 2 of their vehicle form.
            </div>
          ) : (
            suggestions.map((sug) => {
              const handleDecision = async (decision: 'approve' | 'reject') => {
                setReviewBusyId(sug.id);
                try {
                  const { error } = await supabase.rpc('approve_transport_stand_suggestion', {
                    p_suggestion_id: sug.id,
                    p_decision: decision,
                    p_reviewer_notes: decision === 'approve' ? 'Approved via Hub desk' : 'Declined',
                  });
                  if (error) throw error;
                  toast.success(
                    decision === 'approve'
                      ? `Approved "${sug.suggested_name}" and added to Public Stands.`
                      : `Declined "${sug.suggested_name}".`
                  );
                  await loadStands();
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : 'Review action failed.');
                } finally {
                  setReviewBusyId(null);
                }
              };
              return (
                <div
                  key={sug.id}
                  data-testid={`stand-suggestion-row-${sug.id}`}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                        {sug.suggested_name}
                      </p>
                      <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                        {sug.status}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      {sug.address_note || 'No landmark note'} · {Number(sug.lat).toFixed(4)},{' '}
                      {Number(sug.lng).toFixed(4)}
                    </p>
                  </div>
                  {sug.status === 'pending' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={reviewBusyId === sug.id}
                        onClick={() => void handleDecision('approve')}
                        className="inline-flex min-h-[44px] items-center rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-extrabold text-[var(--ps-accent-fg)] disabled:opacity-60 cursor-pointer"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={reviewBusyId === sug.id}
                        onClick={() => void handleDecision('reject')}
                        className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] disabled:opacity-60 cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : (
      <>
      {/* Filters */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1 min-w-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search stands by name, address, or slug..."
            aria-label="Search transport stands"
            className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-9 pr-3 text-xs font-medium text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
          />
        </div>
        {!isScoped && hubs.length > 1 && (
          <div className="w-full sm:w-56 shrink-0">
            <CustomSelectModal
              label="Filter by Hub"
              hideLabel
              value={filterHubId}
              onChange={setFilterHubId}
              options={filterHubOptions}
              testId="transport-stands-hub-filter"
            />
          </div>
        )}
      </div>

      {loadError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
          {loadError}
        </div>
      )}

      {/* Stands Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="dd-shimmer h-28 rounded-2xl border border-[var(--ps-border)]" />
          ))}
        </div>
      ) : visibleStands.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center">
          <Bus className="mx-auto h-7 w-7 text-[var(--ps-text-muted)] opacity-60" />
          <p className="mt-2 text-sm font-bold text-[var(--ps-text)]">No transport stands found</p>
          <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
            Add shared pickup stands so local taxis, sumos, and buses can cluster cleanly on the map.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Add First Stand</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {visibleStands.map((stand) => (
            <div
              key={stand.id}
              data-testid={`transport-stand-card-${stand.slug}`}
              className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 transition-colors hover:border-[var(--ps-accent)]/40"
            >
              <div className="flex items-start justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h4 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                      {stand.name}
                    </h4>
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        stand.is_active
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      {stand.is_active ? 'Active' : 'Paused'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--ps-text-muted)] truncate">
                    {stand.address || `${stand.lat.toFixed(4)}, ${stand.lng.toFixed(4)}`}
                  </p>
                </div>

                <ActionMenuDropdown
                  triggerLabel="More"
                  showDotsOnly
                  testId={`stand-menu-${stand.slug}`}
                  items={[
                    {
                      id: 'edit',
                      label: 'Edit Stand',
                      icon: <Edit3 className="h-3.5 w-3.5" />,
                      onClick: () => openEditModal(stand),
                    },
                    {
                      id: 'map',
                      label: 'View Route on Map',
                      icon: <Navigation className="h-3.5 w-3.5" />,
                      href: buildInAppDirectionsUrl({
                        lat: stand.lat,
                        lng: stand.lng,
                        label: stand.name,
                        standId: stand.id,
                      }),
                    },
                    {
                      id: 'toggle',
                      label: stand.is_active ? 'Pause Stand' : 'Activate Stand',
                      icon: <Power className="h-3.5 w-3.5" />,
                      onClick: () => void handleToggleActive(stand),
                    },
                    {
                      id: 'public-page',
                      label: 'Open Public Stand Page',
                      icon: <Bus className="h-3.5 w-3.5" />,
                      href: `/stand/${encodeURIComponent(stand.slug)}`,
                    },
                    {
                      id: 'delete',
                      label: 'Delete Stand',
                      icon: <Trash2 className="h-3.5 w-3.5" />,
                      variant: 'danger',
                      onClick: () => setDeleteTarget(stand),
                    },
                  ]}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-2.5 text-[11px] text-[var(--ps-text-muted)]">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--ps-text)]">
                    <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    {hubNameById.get(stand.hub_id) || 'Service Hub'}
                  </span>
                  <span className="rounded-full bg-[var(--ps-surface-alt)] px-2 py-0.5 font-mono text-[10px] font-bold">
                    {stand.vehicle_count ?? 0} vehicle{(stand.vehicle_count ?? 0) === 1 ? '' : 's'}
                  </span>
                </div>
                <span className="font-mono text-[10px] tabular-nums">
                  {stand.lat.toFixed(4)}, {stand.lng.toFixed(4)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
      </>
      )}

      {/* Create / Edit Stand Modal */}
      <FormModal
        isOpen={isModalOpen}
        title={editingStand ? 'Edit Transport Stand' : 'Add Transport Stand'}
        subtitle="Shared pickup hub where multiple independent vehicles can cluster cleanly on Explore."
        isDirty={isDirty}
        isValid={validationErrors.length === 0}
        validationSummary={submitAttempted ? validationErrors : undefined}
        onSubmitAttempt={() => setSubmitAttempted(true)}
        isSubmitting={isSaving}
        submitLabel={editingStand ? 'Save Changes' : 'Create Stand'}
        onSubmit={handleSave}
        onClose={() => setIsModalOpen(false)}
        maxWidthClassName="max-w-xl"
      >
        <div className="space-y-4">
          {!isScoped && (
            <div>
              <label className="mb-1 block text-xs font-bold text-[var(--ps-text)]">
                Service Hub
              </label>
              <CustomSelectModal
                label="Service Hub"
                hideLabel
                value={formHubId}
                onChange={setFormHubId}
                options={hubOptions}
                testId="stand-form-hub-select"
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="stand-name-input"
                className="mb-1 block text-xs font-bold text-[var(--ps-text)]"
              >
                Stand Name
              </label>
              <input
                id="stand-name-input"
                type="text"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="e.g., Tuibong Stand"
                className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-medium text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="stand-slug-input"
                className="mb-1 block text-xs font-bold text-[var(--ps-text)]"
              >
                URL Slug
              </label>
              <input
                id="stand-slug-input"
                type="text"
                value={slugTouched ? formSlug : resolvedSlug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setFormSlug(e.target.value);
                }}
                placeholder="tuibong-stand"
                className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="stand-address-input"
              className="mb-1 block text-xs font-bold text-[var(--ps-text)]"
            >
              Landmark / Address (optional)
            </label>
            <input
              id="stand-address-input"
              type="text"
              value={formAddress}
              onChange={(e) => setFormAddress(e.target.value)}
              placeholder="e.g., Opposite Tuibong Bazar Gate, Lamka"
              className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-medium text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
            />
          </div>

          <MapCoordinatePicker
            mode="point"
            label="Stand Pin Location"
            coordinates={formCoords}
            onChangeCoordinates={setFormCoords}
            hubCenter={defaultCenter}
            summaryOnly
          />

          <label className="flex min-h-[44px] items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2 cursor-pointer">
            <div>
              <span className="block text-xs font-bold text-[var(--ps-text)]">
                Active &amp; selectable by vehicle operators
              </span>
              <span className="block text-[10px] text-[var(--ps-text-muted)]">
                Paused stands are hidden from new operator assignments.
              </span>
            </div>
            <input
              type="checkbox"
              checked={formIsActive}
              onChange={(e) => setFormIsActive(e.target.checked)}
              className="h-5 w-5 rounded accent-[var(--ps-accent)] cursor-pointer"
            />
          </label>
        </div>
      </FormModal>

      {/* Delete Confirm Dialog */}
      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        title={`Delete "${deleteTarget?.name || 'stand'}"?`}
        description="Vehicles linked to this stand will keep operating as standalone pins."
        variant="danger"
        confirmLabel={isDeleting ? 'Deleting...' : 'Delete Stand'}
        loading={isDeleting}
        onConfirm={() => void handleDeleteStand()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

export default TransportStandsManager;
