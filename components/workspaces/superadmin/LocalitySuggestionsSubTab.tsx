'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  GitBranch,
  Layers,
  MapPin,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  User,
  XCircle,
} from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import { CustomSelect, type CustomSelectOption } from '@/components/ui/CustomSelect';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import { notifyAppConfigUpdated } from '@/components/providers/AppConfigProvider';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

export type LocalitySuggestionStatus = 'pending' | 'approved' | 'rejected';

export interface LocalitySuggestionRow {
  id: string;
  hub_id: string | null;
  parent_locality_id: string | null;
  suggested_level: 1 | 2;
  suggested_name: string;
  slug_hint: string | null;
  landmark_notes: string | null;
  latitude: number | null;
  longitude: number | null;
  suggested_by: string | null;
  status: LocalitySuggestionStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  created_locality_id: string | null;
  created_at: string;
}

interface HubSummary {
  id: string;
  name: string;
  slug: string;
  center_lat: number | null;
  center_lng: number | null;
}

interface L1AreaSummary {
  id: string;
  hub_id: string;
  display_name: string;
  slug: string;
}

interface ApproveLocalityDraft {
  suggestion: LocalitySuggestionRow;
  hub_id: string;
  parent_locality_id: string;
  display_name: string;
  slug: string;
  lat: string;
  lng: string;
  is_popular: boolean;
  is_active: boolean;
}

export interface LocalitySuggestionsSubTabProps {
  onPendingCountChange?: (count: number) => void;
  /** Optional Hub ID scope (used by Hub Manager Workspace to restrict to assigned hubs) */
  scopedHubIds?: string[];
  /** Callback fired after approving & creating a live locality */
  onLocalityCreated?: () => void;
}

function slugifyHyphen(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

async function revalidateHomepageQuietly(): Promise<void> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) return;
    await fetch('/api/admin/revalidate-homepage', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // Non-blocking
  }
}

/**
 * v30b / v30c — Superadmin & Hub Manager Review Queue (`Hubs & Logistics → Locality Suggestions`)
 * Supports 2-level hierarchy (`L1 Area` vs `L2 under <Parent>`) with parent Area selection
 * in the Approve & Create modal and direct `public.hub_localities` persistence.
 */
export function LocalitySuggestionsSubTab({
  onPendingCountChange,
  scopedHubIds,
  onLocalityCreated,
}: LocalitySuggestionsSubTabProps) {
  const { user } = useAuth();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [rows, setRows] = useState<LocalitySuggestionRow[]>([]);
  const [hubs, setHubs] = useState<HubSummary[]>([]);
  const [l1Areas, setL1Areas] = useState<L1AreaSummary[]>([]);
  const [suggesterMap, setSuggesterMap] = useState<Map<string, string>>(
    () => new Map()
  );
  const [loading, setLoading] = useState(true);
  const [tableUnavailable, setTableUnavailable] = useState(false);

  // Filters
  const [hubFilter, setHubFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<
    'pending' | 'approved' | 'rejected' | 'all'
  >('pending');
  const [searchQuery, setSearchQuery] = useState('');

  // Approve & Create modal
  const [approveDraft, setApproveDraft] = useState<ApproveLocalityDraft | null>(
    null
  );
  const [approveTouched, setApproveTouched] = useState<Record<string, boolean>>(
    {}
  );
  const [approveSubmitted, setApproveSubmitted] = useState(false);
  const [approveSaving, setApproveSaving] = useState(false);

  // Reject modal
  const [rejectTarget, setRejectTarget] =
    useState<LocalitySuggestionRow | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [rejectSaving, setRejectSaving] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);

  const scopedHubSet = useMemo(() => {
    if (!Array.isArray(scopedHubIds) || scopedHubIds.length === 0) return null;
    return new Set(scopedHubIds);
  }, [scopedHubIds]);

  const loadData = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setTableUnavailable(false);
    try {
      const [hubsRes, l1Res, sugRes] = await Promise.all([
        supabase
          .from('service_hubs')
          .select('id, name, slug, center_lat, center_lng')
          .order('name', { ascending: true }),
        supabase
          .from('hub_localities')
          .select('id, hub_id, display_name, slug, parent_locality_id, is_active')
          .is('parent_locality_id', null)
          .order('sort_order', { ascending: true })
          .order('display_name', { ascending: true }),
        supabase
          .from('locality_suggestions')
          .select('*')
          .order('created_at', { ascending: false }),
      ]);

      if (!hubsRes.error && Array.isArray(hubsRes.data)) {
        const allHubs = hubsRes.data.map((h: Record<string, unknown>) => ({
          id: String(h.id),
          name: String(h.name || 'Hub'),
          slug: String(h.slug || ''),
          center_lat:
            h.center_lat !== null && h.center_lat !== undefined
              ? Number(h.center_lat)
              : null,
          center_lng:
            h.center_lng !== null && h.center_lng !== undefined
              ? Number(h.center_lng)
              : null,
        }));
        setHubs(
          scopedHubSet
            ? allHubs.filter((h) => scopedHubSet.has(h.id))
            : allHubs
        );
      }

      if (!l1Res.error && Array.isArray(l1Res.data)) {
        setL1Areas(
          (l1Res.data as Array<Record<string, unknown>>)
            .filter((r) => r.is_active !== false && !r.parent_locality_id)
            .map((r) => ({
              id: String(r.id),
              hub_id: String(r.hub_id || ''),
              display_name: String(r.display_name || r.slug || ''),
              slug: String(r.slug || ''),
            }))
        );
      }

      if (sugRes.error) {
        if (
          sugRes.error.code === '42P01' ||
          sugRes.error.message?.toLowerCase().includes('locality_suggestions')
        ) {
          setTableUnavailable(true);
          setRows([]);
          onPendingCountChange?.(0);
          return;
        }
        throw new Error(sugRes.error.message);
      }

      const parsed: LocalitySuggestionRow[] = (
        (sugRes.data || []) as Array<Record<string, unknown>>
      )
        .map((r) => {
          const parentLocId = r.parent_locality_id
            ? String(r.parent_locality_id)
            : null;
          const level: 1 | 2 =
            Number(r.suggested_level) === 2 || Boolean(parentLocId) ? 2 : 1;
          return {
            id: String(r.id),
            hub_id: r.hub_id ? String(r.hub_id) : null,
            parent_locality_id: parentLocId,
            suggested_level: level,
            suggested_name: String(r.suggested_name || ''),
            slug_hint: r.slug_hint ? String(r.slug_hint) : null,
            landmark_notes: r.landmark_notes ? String(r.landmark_notes) : null,
            latitude:
              r.latitude !== null &&
              r.latitude !== undefined &&
              Number.isFinite(Number(r.latitude))
                ? Number(r.latitude)
                : null,
            longitude:
              r.longitude !== null &&
              r.longitude !== undefined &&
              Number.isFinite(Number(r.longitude))
                ? Number(r.longitude)
                : null,
            suggested_by: r.suggested_by ? String(r.suggested_by) : null,
            status: (['pending', 'approved', 'rejected'].includes(
              String(r.status || 'pending')
            )
              ? String(r.status)
              : 'pending') as LocalitySuggestionStatus,
            reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
            reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
            review_note: r.review_note ? String(r.review_note) : null,
            created_locality_id: r.created_locality_id
              ? String(r.created_locality_id)
              : null,
            created_at: String(r.created_at || new Date().toISOString()),
          };
        })
        .filter((r) =>
          scopedHubSet ? Boolean(r.hub_id && scopedHubSet.has(r.hub_id)) : true
        );

      setRows(parsed);
      const pendingCount = parsed.filter((r) => r.status === 'pending').length;
      onPendingCountChange?.(pendingCount);

      // Hydrate requester display names from profiles
      const requesterIds = Array.from(
        new Set(parsed.map((r) => r.suggested_by).filter(Boolean) as string[])
      );
      if (requesterIds.length > 0) {
        const { data: profs } = await supabase
          .from('profiles')
          .select('id, full_name, email')
          .in('id', requesterIds);
        if (Array.isArray(profs)) {
          const map = new Map<string, string>();
          for (const p of profs as Array<Record<string, unknown>>) {
            const label =
              String(p.full_name || '').trim() ||
              String(p.email || '').trim() ||
              'Community Member';
            map.set(String(p.id), label);
          }
          setSuggesterMap(map);
        }
      }
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to load locality suggestions.'
      );
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChange, scopedHubSet]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadData();
    });
  }, [loadData]);

  const hubById = useMemo(
    () => new Map(hubs.map((h) => [h.id, h])),
    [hubs]
  );

  const l1ById = useMemo(
    () => new Map(l1Areas.map((a) => [a.id, a])),
    [l1Areas]
  );

  const hubFilterOptions = useMemo<CustomSelectOption[]>(
    () => [
      { value: 'all', label: 'All Hubs' },
      ...hubs.map((h) => ({
        value: h.id,
        label: h.name,
        description: h.slug,
      })),
    ],
    [hubs]
  );

  const modalHubOptions = useMemo<CustomSelectOption[]>(
    () =>
      hubs.map((h) => ({
        value: h.id,
        label: h.name,
        description: h.slug,
      })),
    [hubs]
  );

  const modalParentAreaOptions = useMemo<CustomSelectOption[]>(() => {
    const base: CustomSelectOption = {
      value: '__none__',
      label: 'None — L1 Main Area',
      triggerLabel: 'None — L1 Main Area',
      description: 'Create as a top-level Area directly under the Service Hub',
    };
    if (!approveDraft?.hub_id) return [base];
    const hubL1s = l1Areas.filter((a) => a.hub_id === approveDraft.hub_id);
    return [
      base,
      ...hubL1s.map((a) => ({
        value: a.id,
        label: `${a.display_name} (L2 Sub-Locality under ${a.display_name})`,
        triggerLabel: `${a.display_name} (L1 Parent Area)`,
        description: `Attach as L2 Sub-Locality inside ${a.display_name}`,
      })),
    ];
  }, [approveDraft, l1Areas]);

  const statusCounts = useMemo(() => {
    const counts = { pending: 0, approved: 0, rejected: 0 };
    for (const r of rows) {
      if (hubFilter !== 'all' && r.hub_id !== hubFilter) continue;
      counts[r.status] += 1;
    }
    return counts;
  }, [rows, hubFilter]);

  const statusFilterOptions = useMemo<CustomSelectOption[]>(
    () => [
      {
        value: 'pending',
        label: `Pending (${statusCounts.pending})`,
      },
      {
        value: 'approved',
        label: `Approved (${statusCounts.approved})`,
      },
      {
        value: 'rejected',
        label: `Rejected (${statusCounts.rejected})`,
      },
      {
        value: 'all',
        label: `All (${statusCounts.pending + statusCounts.approved + statusCounts.rejected})`,
      },
    ],
    [statusCounts]
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (hubFilter !== 'all' && r.hub_id !== hubFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      const hubName = r.hub_id ? hubById.get(r.hub_id)?.name || '' : '';
      const parentName = r.parent_locality_id
        ? l1ById.get(r.parent_locality_id)?.display_name || ''
        : '';
      const requester = r.suggested_by
        ? suggesterMap.get(r.suggested_by) || ''
        : '';
      return [
        r.suggested_name,
        parentName,
        r.slug_hint || '',
        r.landmark_notes || '',
        hubName,
        requester,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [
    rows,
    hubFilter,
    statusFilter,
    searchQuery,
    hubById,
    l1ById,
    suggesterMap,
  ]);

  const openApproveModal = (row: LocalitySuggestionRow) => {
    const targetHubId = row.hub_id || hubs[0]?.id || '';
    const hub = targetHubId ? hubById.get(targetHubId) : null;
    const defaultLat =
      row.latitude !== null
        ? String(row.latitude)
        : hub?.center_lat !== null && hub?.center_lat !== undefined
          ? String(hub.center_lat)
          : '';
    const defaultLng =
      row.longitude !== null
        ? String(row.longitude)
        : hub?.center_lng !== null && hub?.center_lng !== undefined
          ? String(hub.center_lng)
          : '';

    const prefilledParentId =
      row.parent_locality_id && l1ById.has(row.parent_locality_id)
        ? row.parent_locality_id
        : '__none__';

    setApproveDraft({
      suggestion: row,
      hub_id: targetHubId,
      parent_locality_id: prefilledParentId,
      display_name: row.suggested_name,
      slug: slugifyHyphen(row.slug_hint || row.suggested_name),
      lat: defaultLat,
      lng: defaultLng,
      is_popular: false,
      is_active: true,
    });
    setApproveTouched({});
    setApproveSubmitted(false);
  };

  const approveErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!approveDraft) return errs;
    if (!approveDraft.hub_id) errs.hub_id = 'Select a target service hub.';
    if (approveDraft.display_name.trim().length < 2) {
      errs.display_name = 'Locality name must be at least 2 characters.';
    }
    if (!slugifyHyphen(approveDraft.slug || approveDraft.display_name)) {
      errs.slug = 'Enter a valid alphanumeric slug.';
    }
    if (approveDraft.lat.trim()) {
      const n = Number(approveDraft.lat);
      if (!Number.isFinite(n) || n < -90 || n > 90) {
        errs.lat = 'Latitude must be between -90 and 90.';
      }
    }
    if (approveDraft.lng.trim()) {
      const n = Number(approveDraft.lng);
      if (!Number.isFinite(n) || n < -180 || n > 180) {
        errs.lng = 'Longitude must be between -180 and 180.';
      }
    }
    return errs;
  }, [approveDraft]);

  const handleConfirmApprove = async () => {
    if (!approveDraft) return;
    setApproveSubmitted(true);
    if (Object.keys(approveErrors).length > 0) {
      toast.error(
        Object.values(approveErrors)[0] || 'Please fix the highlighted fields.'
      );
      return;
    }

    setApproveSaving(true);
    try {
      const cleanName = approveDraft.display_name.trim();
      const cleanSlug = slugifyHyphen(approveDraft.slug || cleanName);
      const latNum = approveDraft.lat.trim() ? Number(approveDraft.lat) : null;
      const lngNum = approveDraft.lng.trim() ? Number(approveDraft.lng) : null;
      const resolvedParentId =
        approveDraft.parent_locality_id &&
        approveDraft.parent_locality_id !== '__none__'
          ? approveDraft.parent_locality_id
          : null;

      // 1. Create (or upsert by hub_id+slug) the live locality in public.hub_localities
      const insertPayload: Record<string, unknown> = {
        hub_id: approveDraft.hub_id,
        parent_locality_id: resolvedParentId,
        display_name: cleanName,
        slug: cleanSlug,
        lat: Number.isFinite(latNum) ? latNum : null,
        lng: Number.isFinite(lngNum) ? lngNum : null,
        latitude: Number.isFinite(latNum) ? latNum : null,
        longitude: Number.isFinite(lngNum) ? lngNum : null,
        source: 'user_submitted',
        status: approveDraft.is_active ? 'verified' : 'pending',
        is_active: approveDraft.is_active,
        is_popular: approveDraft.is_popular,
      };

      const { data: createdLoc, error: locErr } = await guardWrite(
        supabase
          .from('hub_localities')
          .upsert(insertPayload, { onConflict: 'hub_id,slug' })
          .select('id, slug, display_name, parent_locality_id, lat, lng')
          .single(),
        `Locality "${cleanName}"`
      );

      if (locErr || !createdLoc) {
        throw new Error(
          locErr?.message || 'Failed to create locality in hub_localities.'
        );
      }

      // 2. Mark the suggestion row approved + link created_locality_id & hierarchy level
      const { error: sugErr } = await guardWrite(
        supabase
          .from('locality_suggestions')
          .update({
            status: 'approved',
            hub_id: approveDraft.hub_id,
            parent_locality_id: resolvedParentId,
            suggested_level: resolvedParentId ? 2 : 1,
            created_locality_id: String(createdLoc.id),
            reviewed_by: user?.id || null,
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', approveDraft.suggestion.id)
          .select('id'),
        `Locality suggestion "${cleanName}"`
      );

      if (sugErr) {
        throw new Error(sugErr.message);
      }

      const parentObj = resolvedParentId ? l1ById.get(resolvedParentId) : null;
      toast.success(
        parentObj
          ? `Approved & created L2 Sub-Locality "${cleanName}, ${parentObj.display_name}".`
          : `Approved & created L1 Area "${cleanName}".`
      );
      setApproveDraft(null);
      notifyAppConfigUpdated();
      onLocalityCreated?.();
      await revalidateHomepageQuietly();
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to approve locality.'
      );
    } finally {
      setApproveSaving(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget) return;
    setRejectSaving(true);
    try {
      const { error } = await guardWrite(
        supabase
          .from('locality_suggestions')
          .update({
            status: 'rejected',
            review_note: rejectNote.trim() || null,
            reviewed_by: user?.id || null,
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', rejectTarget.id)
          .select('id'),
        `Reject suggestion "${rejectTarget.suggested_name}"`
      );

      if (error) throw new Error(error.message);
      toast.success(`Rejected suggestion "${rejectTarget.suggested_name}".`);
      setRejectTarget(null);
      setRejectNote('');
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to reject suggestion.'
      );
    } finally {
      setRejectSaving(false);
    }
  };

  const handleDeleteSuggestion = async (row: LocalitySuggestionRow) => {
    const ok = await confirm({
      title: `Delete suggestion "${row.suggested_name}"?`,
      description:
        'This permanently deletes the suggestion record from the review queue. Any already-created locality in hub_localities will remain intact.',
      confirmLabel: 'Delete Suggestion',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyId(row.id);
    try {
      const { error } = await guardWrite(
        supabase
          .from('locality_suggestions')
          .delete()
          .eq('id', row.id)
          .select('id'),
        `Delete suggestion "${row.suggested_name}"`
      );
      if (error) throw new Error(error.message);
      toast.success(`Deleted "${row.suggested_name}".`);
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to delete suggestion.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4" data-testid="locality-suggestions-subtab">
      {/* Top Filter Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ps-text)]">
              <Sparkles className="h-4 w-4 text-[var(--ps-accent)]" />
              <span>Community Locality Suggestions</span>
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Review L1 Area &amp; L2 Sub-Locality (Veng) suggestions submitted during onboarding, profile edit, and business listing setup.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <CustomSelect
            ariaLabel="Filter by Hub"
            value={hubFilter}
            onChange={setHubFilter}
            options={hubFilterOptions}
            placeholder="All Hubs"
            testId="locality-suggestions-hub-filter"
          />
          <CustomSelect
            ariaLabel="Filter by Status"
            value={statusFilter}
            onChange={(val) =>
              setStatusFilter(
                val as 'pending' | 'approved' | 'rejected' | 'all'
              )
            }
            options={statusFilterOptions}
            placeholder="Pending"
            testId="locality-suggestions-status-filter"
          />
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search locality, parent area, landmark, requester..."
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          </div>
        </div>
      </div>

      {/* Table Unavailable Notice (pre-migration) */}
      {tableUnavailable && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200">
          <p className="font-bold">Run SQL Migration v30b / v30c to activate Locality Suggestions</p>
          <p className="mt-1 opacity-90">
            The <code className="font-mono">public.locality_suggestions</code> table has not been applied to your Supabase database yet. Apply{' '}
            <code className="font-mono">20261130_pass_v30c_nested_localities_2level.sql</code> and click Refresh.
          </p>
        </div>
      )}

      {/* Loading Skeletons */}
      {loading && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2" aria-busy="true">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="dd-shimmer h-40 w-full rounded-2xl border border-[var(--ps-border)]"
            />
          ))}
        </div>
      )}

      {/* Empty State */}
      {!loading && !tableUnavailable && filteredRows.length === 0 && (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] px-6 py-10 text-center">
          <MapPin className="mx-auto h-7 w-7 text-[var(--ps-text-muted)] opacity-60" />
          <p className="mt-2 text-sm font-bold text-[var(--ps-text)]">
            No {statusFilter === 'all' ? '' : `${statusFilter} `}locality suggestions
          </p>
          <p className="mt-1 text-xs text-[var(--ps-text-muted)]">
            When users or business owners suggest a missing neighborhood or veng, it appears here for 1-click approval.
          </p>
        </div>
      )}

      {/* Preview-First Cards */}
      {!loading && filteredRows.length > 0 && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredRows.map((row) => {
            const hub = row.hub_id ? hubById.get(row.hub_id) : null;
            const parentArea = row.parent_locality_id
              ? l1ById.get(row.parent_locality_id)
              : null;
            const isL2 = row.suggested_level === 2 || Boolean(parentArea);
            const requesterName = row.suggested_by
              ? suggesterMap.get(row.suggested_by) || 'Community Member'
              : 'Community Member';
            const isBusy = busyId === row.id;

            const statusBadge =
              row.status === 'approved'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                : row.status === 'rejected'
                  ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300'
                  : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300';

            return (
              <div
                key={row.id}
                data-testid={`locality-suggestion-card-${row.id}`}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xs"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h4 className="text-sm font-bold text-[var(--ps-text)]">
                          {row.suggested_name}
                        </h4>

                        {/* Level Badge: L1 Area vs L2 under <Parent> */}
                        {isL2 ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300">
                            <GitBranch className="h-2.5 w-2.5" />
                            <span>
                              L2 under {parentArea?.display_name || 'Parent Area'}
                            </span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                            <Layers className="h-2.5 w-2.5" />
                            <span>L1 Area</span>
                          </span>
                        )}

                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${statusBadge}`}
                        >
                          {row.status === 'approved' && (
                            <CheckCircle2 className="h-3 w-3" />
                          )}
                          {row.status === 'rejected' && (
                            <XCircle className="h-3 w-3" />
                          )}
                          {row.status === 'pending' && (
                            <Clock className="h-3 w-3" />
                          )}
                          {row.status}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
                        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                          <MapPin className="h-3 w-3 text-[var(--ps-accent)]" />
                          {hub ? hub.name : 'Unassigned Hub'}
                        </span>
                        {row.slug_hint && (
                          <span className="rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 font-mono text-[10px]">
                            {row.slug_hint}
                          </span>
                        )}
                        {row.latitude !== null && row.longitude !== null && (
                          <span className="rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 font-mono text-[10px]">
                            {row.latitude.toFixed(4)}, {row.longitude.toFixed(4)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {row.landmark_notes && (
                    <p className="rounded-xl bg-[var(--ps-surface-alt)]/60 px-3 py-2 text-xs text-[var(--ps-text)]">
                      {row.landmark_notes}
                    </p>
                  )}

                  {row.review_note && (
                    <p className="text-[11px] italic text-[var(--ps-text-muted)]">
                      Review note: {row.review_note}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--ps-text-muted)]">
                    <span className="inline-flex items-center gap-1">
                      <User className="h-3 w-3" />
                      {requesterName}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatDateShort(row.created_at)}
                    </span>
                  </div>
                </div>

                {/* Action Strip */}
                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--ps-border)] pt-3">
                  {row.status !== 'approved' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openApproveModal(row)}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-90 disabled:opacity-60 cursor-pointer"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Approve &amp; Create</span>
                    </button>
                  )}
                  {row.status === 'pending' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setRejectTarget(row);
                        setRejectNote('');
                      }}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/35 dark:text-rose-300 cursor-pointer"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>Reject</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-label={`Delete suggestion ${row.suggested_name}`}
                    onClick={() => void handleDeleteSuggestion(row)}
                    className="inline-flex min-h-[44px] w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-rose-300 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Approve & Create Locality Modal */}
      <FormModal
        isOpen={Boolean(approveDraft)}
        onClose={() => setApproveDraft(null)}
        title="Approve & Create Live Locality"
        subtitle="Creates a verified L1 Area or L2 Sub-Locality in public.hub_localities and marks this suggestion approved."
        isDirty={Boolean(approveDraft)}
        isValid={Object.keys(approveErrors).length === 0}
        validationSummary={Object.values(approveErrors)}
        onSubmitAttempt={() => setApproveSubmitted(true)}
        isSubmitting={approveSaving}
        submitLabel="Approve & Create"
        confirmSubmitTitle={
          approveDraft
            ? `Approve & Publish "${approveDraft.display_name.trim()}"?`
            : 'Approve Locality?'
        }
        confirmSubmitDescription="Adds this locality to public.hub_localities and updates the suggestion status to approved."
        successToastMessage={false}
        onSubmit={handleConfirmApprove}
        maxWidthClassName="max-w-lg"
      >
        {approveDraft && (
          <div className="space-y-4">
            {approveSubmitted && Object.keys(approveErrors).length > 0 && (
              <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/35 dark:text-rose-300">
                {Object.values(approveErrors)[0]}
              </div>
            )}

            <CustomSelect
              label="Target Service Hub"
              ariaLabel="Target Service Hub"
              value={approveDraft.hub_id}
              onChange={(val) =>
                setApproveDraft((prev) =>
                  prev
                    ? {
                        ...prev,
                        hub_id: val,
                        parent_locality_id: '__none__',
                      }
                    : prev
                )
              }
              options={modalHubOptions}
              placeholder="Select hub..."
              testId="approve-locality-hub-select"
            />

            <CustomSelect
              label="Parent Area (L1)"
              ariaLabel="Parent Area (L1)"
              value={approveDraft.parent_locality_id || '__none__'}
              onChange={(val) =>
                setApproveDraft((prev) =>
                  prev ? { ...prev, parent_locality_id: val } : prev
                )
              }
              options={modalParentAreaOptions}
              placeholder="None — L1 Main Area"
              testId="approve-locality-parent-select"
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]">
                  Locality Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={approveDraft.display_name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setApproveTouched((t) => ({ ...t, display_name: true }));
                    setApproveDraft((prev) =>
                      prev
                        ? {
                            ...prev,
                            display_name: nextName,
                            slug: approveTouched.slug
                              ? prev.slug
                              : slugifyHyphen(nextName),
                          }
                        : prev
                    );
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
                {(approveTouched.display_name || approveSubmitted) &&
                  approveErrors.display_name && (
                    <p className="mt-1 text-[11px] text-rose-600">
                      {approveErrors.display_name}
                    </p>
                  )}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]">
                  Canonical Slug <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={approveDraft.slug}
                  onChange={(e) => {
                    setApproveTouched((t) => ({ ...t, slug: true }));
                    setApproveDraft((prev) =>
                      prev ? { ...prev, slug: e.target.value } : prev
                    );
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
                {(approveTouched.slug || approveSubmitted) &&
                  approveErrors.slug && (
                    <p className="mt-1 text-[11px] text-rose-600">
                      {approveErrors.slug}
                    </p>
                  )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]">
                  Latitude (optional)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={approveDraft.lat}
                  onChange={(e) =>
                    setApproveDraft((prev) =>
                      prev ? { ...prev, lat: e.target.value } : prev
                    )
                  }
                  placeholder="24.3333"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]">
                  Longitude (optional)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={approveDraft.lng}
                  onChange={(e) =>
                    setApproveDraft((prev) =>
                      prev ? { ...prev, lng: e.target.value } : prev
                    )
                  }
                  placeholder="93.6833"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2">
                <span className="text-xs font-semibold text-[var(--ps-text)]">
                  Active &amp; Verified
                </span>
                <input
                  type="checkbox"
                  checked={approveDraft.is_active}
                  onChange={(e) =>
                    setApproveDraft((prev) =>
                      prev ? { ...prev, is_active: e.target.checked } : prev
                    )
                  }
                  className="h-4 w-4 accent-[var(--ps-accent)]"
                />
              </label>

              <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2">
                <span className="text-xs font-semibold text-[var(--ps-text)]">
                  Feature as Popular Chip
                </span>
                <input
                  type="checkbox"
                  checked={approveDraft.is_popular}
                  onChange={(e) =>
                    setApproveDraft((prev) =>
                      prev ? { ...prev, is_popular: e.target.checked } : prev
                    )
                  }
                  className="h-4 w-4 accent-[var(--ps-accent)]"
                />
              </label>
            </div>
          </div>
        )}
      </FormModal>

      {/* Reject Suggestion Modal */}
      <FormModal
        isOpen={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title="Reject Locality Suggestion"
        subtitle={
          rejectTarget
            ? `Reject "${rejectTarget.suggested_name}" with an optional admin note.`
            : undefined
        }
        isDirty={Boolean(rejectNote.trim())}
        isValid={true}
        isSubmitting={rejectSaving}
        submitLabel="Confirm Reject"
        confirmSubmitTitle={
          rejectTarget
            ? `Reject "${rejectTarget.suggested_name}"?`
            : 'Reject Suggestion?'
        }
        confirmSubmitDescription="Marks this locality suggestion as rejected."
        confirmSubmitVariant="danger"
        successToastMessage={false}
        onSubmit={handleConfirmReject}
        maxWidthClassName="max-w-md"
      >
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--ps-text)]">
            Rejection Reason{' '}
            <span className="font-normal text-[var(--ps-text-muted)]">
              (optional)
            </span>
          </label>
          <textarea
            rows={3}
            maxLength={240}
            value={rejectNote}
            onChange={(e) => setRejectNote(e.target.value)}
            placeholder="e.g., Duplicate of existing New Lamka locality, or outside service area."
            className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
          />
        </div>
      </FormModal>

      {confirmDialog}
    </div>
  );
}

export default LocalitySuggestionsSubTab;
