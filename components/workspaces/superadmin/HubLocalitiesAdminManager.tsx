'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MapPin, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { toast } from '@/components/ui/ToastProvider';
import { FormModal } from '@/components/ui/FormModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomSelectModal, type CustomSelectOption } from '@/components/ui/CustomSelectModal';
import { MapCoordinatePicker } from '@/components/maps/MapCoordinatePicker';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import type { LatLngPoint } from '@/lib/types';
import { ModeSwitch } from '@/components/workspaces/shared/PndModeControls';

/**
 * v28a — Superadmin per-hub Localities CRUD (`public.hub_localities`).
 * Name · slug · GPS pin (MapCoordinatePicker) · sort order · active toggle,
 * plus verified / pending status. Every write is zero-row guarded + toasted.
 */

interface HubOption {
  id: string;
  name: string;
  center_lat: number;
  center_lng: number;
}

interface LocalityRow {
  id: string;
  hub_id: string;
  slug: string;
  display_name: string;
  lat: number | null;
  lng: number | null;
  status: 'verified' | 'pending' | 'merged';
  is_active: boolean;
  sort_order: number;
  usage_count: number;
}

interface LocalityDraft {
  display_name: string;
  slug: string;
  coords: LatLngPoint;
  sort_order: string;
  is_active: boolean;
  status: 'verified' | 'pending';
}

function slugify(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

const inputClass =
  'h-11 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)] focus:ring-2 focus:ring-[var(--ps-ring)]';

export function HubLocalitiesAdminManager() {
  const { refreshConfig } = useAppConfig();
  const [hubs, setHubs] = useState<HubOption[]>([]);
  const [hubId, setHubId] = useState('');
  const [rows, setRows] = useState<LocalityRow[]>([]);
  const [hasV28aColumns, setHasV28aColumns] = useState(true);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [editing, setEditing] = useState<LocalityRow | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [draft, setDraft] = useState<LocalityDraft | null>(null);
  const [initialDraft, setInitialDraft] = useState<LocalityDraft | null>(null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const activeHub = hubs.find((h) => h.id === hubId) || null;

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let alive = true;
    void (async () => {
      const { data, error } = await supabase
        .from('service_hubs')
        .select('id, name, center_lat, center_lng, sort_order')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });
      if (!alive) return;
      if (error) {
        toast.error(`Could not load hubs: ${error.message}`);
        return;
      }
      const list = (data || []).map((h: Record<string, unknown>) => ({
        id: String(h.id),
        name: String(h.name || 'Hub'),
        center_lat: Number(h.center_lat ?? 24.3333),
        center_lng: Number(h.center_lng ?? 93.6833),
      }));
      setHubs(list);
      setHubId((prev) => prev || list[0]?.id || '');
    })();
    return () => {
      alive = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!hubId || !isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const { data, error } = await supabase
      .from('hub_localities')
      .select('*')
      .eq('hub_id', hubId)
      .order('display_name', { ascending: true });
    if (error) {
      toast.error(`Could not load localities: ${error.message}`);
      setLoading(false);
      return;
    }
    const list = (data || []) as Array<Record<string, unknown>>;
    setHasV28aColumns(list.length === 0 || 'is_active' in list[0]);
    setRows(
      list
        .map((r) => ({
          id: String(r.id),
          hub_id: String(r.hub_id),
          slug: String(r.slug || ''),
          display_name: String(r.display_name || ''),
          lat: typeof r.lat === 'number' ? r.lat : r.lat != null ? Number(r.lat) : null,
          lng: typeof r.lng === 'number' ? r.lng : r.lng != null ? Number(r.lng) : null,
          status: (r.status === 'pending' || r.status === 'merged' ? r.status : 'verified') as LocalityRow['status'],
          is_active: r.is_active !== false,
          sort_order: Number(r.sort_order ?? 0),
          usage_count: Number(r.usage_count ?? 0),
        }))
        .sort((a, b) => a.sort_order - b.sort_order || a.display_name.localeCompare(b.display_name))
    );
    setLoading(false);
  }, [hubId]);

  useEffect(() => {
    queueMicrotask(() => {
      void load();
    });
  }, [load]);

  const hubOptions: CustomSelectOption[] = useMemo(
    () => hubs.map((h) => ({ value: h.id, label: h.name })),
    [hubs]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) => r.status !== 'merged' && (!q || r.display_name.toLowerCase().includes(q) || r.slug.includes(q))
    );
  }, [rows, query]);

  // ------------------------------------------------------------ form
  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!draft) return e;
    if (!draft.display_name.trim()) e.display_name = 'Name is required.';
    const slug = slugify(draft.slug || draft.display_name);
    if (!slug) e.slug = 'Slug is required.';
    else if (rows.some((r) => r.slug === slug && r.id !== editing?.id)) e.slug = 'This hub already has that slug.';
    if (!Number.isFinite(Number(draft.sort_order))) e.sort_order = 'Enter a number.';
    return e;
  }, [draft, rows, editing?.id]);
  const show = (k: string) => Boolean(touched[k] || submitAttempted);

  const openCreate = () => {
    if (!activeHub) return;
    const d: LocalityDraft = {
      display_name: '',
      slug: '',
      coords: { lat: activeHub.center_lat, lng: activeHub.center_lng },
      sort_order: String((rows.reduce((m, r) => Math.max(m, r.sort_order), 0) || 0) + 10),
      is_active: true,
      status: 'verified',
    };
    setEditing(null);
    setIsCreating(true);
    setDraft(d);
    setInitialDraft(d);
    setTouched({});
    setSubmitAttempted(false);
  };

  const openEdit = (row: LocalityRow) => {
    const d: LocalityDraft = {
      display_name: row.display_name,
      slug: row.slug,
      coords: {
        lat: row.lat ?? activeHub?.center_lat ?? 24.3333,
        lng: row.lng ?? activeHub?.center_lng ?? 93.6833,
      },
      sort_order: String(row.sort_order),
      is_active: row.is_active,
      status: row.status === 'pending' ? 'pending' : 'verified',
    };
    setIsCreating(false);
    setEditing(row);
    setDraft(d);
    setInitialDraft(d);
    setTouched({});
    setSubmitAttempted(false);
  };

  const closeModal = () => {
    setEditing(null);
    setIsCreating(false);
    setDraft(null);
  };

  const handleSubmit = async () => {
    if (!draft || !hubId) return;
    const payload: Record<string, unknown> = {
      hub_id: hubId,
      display_name: draft.display_name.trim(),
      slug: slugify(draft.slug || draft.display_name),
      lat: draft.coords.lat,
      lng: draft.coords.lng,
      status: draft.status,
    };
    if (hasV28aColumns) {
      payload.is_active = draft.is_active;
      payload.sort_order = Math.round(Number(draft.sort_order));
    }
    if (!editing) payload.source = 'admin';
    const q = editing
      ? supabase.from('hub_localities').update(payload).eq('id', editing.id).select('id')
      : supabase.from('hub_localities').insert(payload).select('id');
    const { error } = await guardWrite(q, `Locality "${payload.display_name}"`);
    if (error) throw new Error(error.message);
    closeModal();
    await load();
    await refreshConfig(true).catch(() => null);
  };

  const handleToggle = async (row: LocalityRow) => {
    if (!hasV28aColumns) {
      toast.warning('Run the v28a migration to enable locality active toggles.');
      return;
    }
    setBusyKey(`toggle:${row.id}`);
    try {
      const next = !row.is_active;
      const { error } = await guardWrite(
        supabase.from('hub_localities').update({ is_active: next }).eq('id', row.id).select('id'),
        `Locality "${row.display_name}"`
      );
      if (error) throw error;
      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, is_active: next } : r)));
      toast.success(`${row.display_name} is now ${next ? 'active' : 'hidden'}.`);
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDelete = async (row: LocalityRow) => {
    const ok = await confirm({
      title: `Delete "${row.display_name}"?`,
      description:
        row.usage_count > 0
          ? `This locality is referenced ${row.usage_count} time(s). Listings keep their saved address text, but the locality disappears from pickers. Consider hiding it instead.`
          : 'This permanently removes the locality from this hub.',
      confirmLabel: 'Delete locality',
      variant: 'danger',
    });
    if (!ok) return;
    setBusyKey(`delete:${row.id}`);
    try {
      const { error } = await guardWrite(
        supabase.from('hub_localities').delete().eq('id', row.id).select('id'),
        `Locality "${row.display_name}"`
      );
      if (error) throw error;
      setRows((prev) => prev.filter((r) => r.id !== row.id));
      toast.success(`Deleted locality "${row.display_name}".`);
      await refreshConfig(true).catch(() => null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusyKey(null);
    }
  };

  const isDirty = JSON.stringify(draft) !== JSON.stringify(initialDraft);

  return (
    <section
      className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 shadow-xs"
      data-testid="hub-localities-admin-manager"
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h4 className="text-sm font-bold text-[var(--ps-text)]">Hub Localities</h4>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Neighbourhoods offered in address pickers, filters and Pick N Drop suggestions for each hub.
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="min-w-[12rem] flex-1 sm:flex-none">
            <CustomSelectModal
              options={hubOptions}
              value={hubId}
              onChange={setHubId}
              label="Hub"
              hideLabel
              placeholder="Select hub"
              testId="hub-localities-hub-select"
            />
          </div>
          <button
            type="button"
            onClick={() => void load()}
            aria-label="Refresh localities"
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--ps-border)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={openCreate}
            disabled={!activeHub}
            data-testid="hub-locality-create-btn"
            className="inline-flex h-11 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            New Locality
          </button>
        </div>
      </div>

      <label className="relative mt-3 block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
        <input
          className={`${inputClass} pl-9`}
          placeholder="Search localities"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      {loading && rows.length === 0 ? (
        <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="dd-shimmer h-20 rounded-xl" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-[var(--ps-border)] px-3 py-6 text-center text-xs text-[var(--ps-text-muted)]">
          {rows.length === 0 ? 'No localities for this hub yet.' : 'No localities match your search.'}
        </p>
      ) : (
        <ul className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((row) => (
            <li
              key={row.id}
              className={`flex items-center gap-2 rounded-xl border p-2 pl-3 ${
                row.is_active ? 'border-[var(--ps-border)]' : 'border-dashed border-[var(--ps-border)] opacity-70'
              }`}
            >
              <MapPin className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-[var(--ps-text)]">{row.display_name}</p>
                <p className="truncate text-[10px] text-[var(--ps-text-muted)]">
                  #{row.sort_order} · {row.slug}
                  {row.status === 'pending' ? ' · pending review' : ''}
                </p>
              </div>
              <ModeSwitch
                checked={row.is_active}
                disabled={busyKey === `toggle:${row.id}`}
                onChange={() => void handleToggle(row)}
                label={`Toggle ${row.display_name}`}
              />
              <button
                type="button"
                onClick={() => openEdit(row)}
                aria-label={`Edit ${row.display_name}`}
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleDelete(row)}
                disabled={busyKey === `delete:${row.id}`}
                aria-label={`Delete ${row.display_name}`}
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {draft && (
        <FormModal
          isOpen={isCreating || Boolean(editing)}
          title={editing ? `Edit ${editing.display_name}` : `New locality in ${activeHub?.name || 'hub'}`}
          isDirty={isDirty}
          isValid={Object.keys(errors).length === 0}
          validationSummary={submitAttempted ? Object.values(errors) : []}
          onSubmitAttempt={() => setSubmitAttempted(true)}
          submitLabel={editing ? 'Save Locality' : 'Create Locality'}
          successToastMessage={`Locality "${draft.display_name.trim()}" saved.`}
          onSubmit={handleSubmit}
          onClose={closeModal}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Name
              <input
                className={`${inputClass} mt-1`}
                value={draft.display_name}
                onChange={(e) => {
                  const name = e.target.value;
                  setDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          display_name: name,
                          slug:
                            !editing && (!prev.slug || prev.slug === slugify(prev.display_name))
                              ? slugify(name)
                              : prev.slug,
                        }
                      : prev
                  );
                }}
                onBlur={() => setTouched((t) => ({ ...t, display_name: true }))}
                placeholder="e.g. New Lamka"
              />
              {show('display_name') && errors.display_name && (
                <p className="mt-1 text-[11px] text-rose-600">{errors.display_name}</p>
              )}
            </label>
            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Slug
              <input
                className={`${inputClass} mt-1 font-mono`}
                value={draft.slug}
                onChange={(e) => setDraft((prev) => (prev ? { ...prev, slug: e.target.value } : prev))}
                onBlur={() => setTouched((t) => ({ ...t, slug: true }))}
              />
              {show('slug') && errors.slug && <p className="mt-1 text-[11px] text-rose-600">{errors.slug}</p>}
            </label>
            <label className="block text-xs font-semibold text-[var(--ps-text)]">
              Sort order
              <input
                type="number"
                step="1"
                className={`${inputClass} mt-1`}
                value={draft.sort_order}
                onChange={(e) => setDraft((prev) => (prev ? { ...prev, sort_order: e.target.value } : prev))}
                onBlur={() => setTouched((t) => ({ ...t, sort_order: true }))}
              />
              {show('sort_order') && errors.sort_order && (
                <p className="mt-1 text-[11px] text-rose-600">{errors.sort_order}</p>
              )}
            </label>
            <div className="flex flex-col gap-1 text-xs font-semibold text-[var(--ps-text)]">
              Status
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-[var(--ps-border)] p-1">
                {(['verified', 'pending'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={draft.status === s}
                    onClick={() => setDraft((prev) => (prev ? { ...prev, status: s } : prev))}
                    className={`h-9 rounded-md text-xs font-semibold capitalize cursor-pointer ${
                      draft.status === s ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]' : 'text-[var(--ps-text-muted)]'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <div className="sm:col-span-2">
              <MapCoordinatePicker
                mode="point"
                coordinates={draft.coords}
                onChangeCoordinates={(coords) => setDraft((prev) => (prev ? { ...prev, coords } : prev))}
                hubCenter={activeHub ? { lat: activeHub.center_lat, lng: activeHub.center_lng } : null}
                hubLabel={activeHub?.name}
                label="Locality centre"
                helperText="Tap the map or use GPS to pin the centre of this neighbourhood."
                submitAttempted={submitAttempted}
              />
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] px-3 sm:col-span-2">
              <span className="text-xs font-semibold text-[var(--ps-text)]">Active (shown in pickers)</span>
              <ModeSwitch
                checked={draft.is_active}
                onChange={(next) => setDraft((prev) => (prev ? { ...prev, is_active: next } : prev))}
                label="Locality active"
              />
            </div>
          </div>
        </FormModal>
      )}

      {confirmDialog}
    </section>
  );
}

export default HubLocalitiesAdminManager;
