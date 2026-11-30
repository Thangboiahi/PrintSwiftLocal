'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  GitMerge,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  User,
  XCircle,
} from 'lucide-react';
import { supabase, isSupabaseConfigured } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { normalizeIconKey } from '@/lib/icons/registry';
import { toast } from '@/components/ui/ToastProvider';
import { FormModal } from '@/components/ui/FormModal';
import { IconPicker } from '@/components/ui/IconPicker';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { notifyAppConfigUpdated } from '@/components/providers/AppConfigProvider';
import {
  slugifyCategory,
  type CategoryEntityType,
  type CategoryRecord,
} from '@/components/workspaces/superadmin/CategoryTreeRows';

export type SuggestionSourceTable = 'categories' | 'category_suggestions';

export type UnifiedSuggestionStatus =
  | 'pending'
  | 'approved'
  | 'merged'
  | 'rejected';

export interface UnifiedSuggestionRow {
  id: string;
  source: SuggestionSourceTable;
  entity_type: CategoryEntityType;
  root_key: string;
  parent_id: string | null;
  depth: number;
  slug: string;
  display_name: string;
  icon_key: string;
  accent_color: string;
  status: UnifiedSuggestionStatus;
  suggested_by: string | null;
  merged_into_category_id: string | null;
  review_notes: string | null;
  created_at: string | null;
}

interface ApproveCreateDraft {
  row: UnifiedSuggestionRow;
  display_name: string;
  slug: string;
  icon_key: string;
  accent_color: string;
  parent_id: string;
  review_notes: string;
}

interface SuggestedCategoriesReviewProps {
  officialCategories: CategoryRecord[];
  onResolved: () => Promise<void>;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
  onPendingCountChange?: (count: number) => void;
}

const SLUG_REGEX = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const HEX_REGEX = /^#[0-9a-fA-F]{6}$/;

const ACCENT_PRESETS = [
  '#2563EB',
  '#059669',
  '#D97706',
  '#E11D48',
  '#7C3AED',
  '#0891B2',
];

const ENTITY_TYPE_LABELS: Record<CategoryEntityType, string> = {
  listing: 'Directory',
  product: 'Marketplace',
  bulletin: 'Bulletin',
  vehicle: 'Fleet',
};

export function SuggestedCategoriesReview({
  officialCategories,
  onResolved,
  onNotice: _onNotice,
  onPendingCountChange,
}: SuggestedCategoriesReviewProps) {
  void _onNotice;
  const { confirm, dialog } = useConfirmDialogState();

  const [statusFilter, setStatusFilter] = useState<
    'pending' | 'approved' | 'rejected' | 'all'
  >('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [rows, setRows] = useState<UnifiedSuggestionRow[]>([]);
  const [suggesterMap, setSuggesterMap] = useState<Map<string, string>>(
    new Map()
  );
  const [listingCountMap, setListingCountMap] = useState<Map<string, number>>(
    new Map()
  );
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Approve & Create modal state
  const [approveDraft, setApproveDraft] = useState<ApproveCreateDraft | null>(
    null
  );
  const [approveTouched, setApproveTouched] = useState<Record<string, boolean>>(
    {}
  );
  const [approveSubmitted, setApproveSubmitted] = useState(false);
  const [approveSaving, setApproveSaving] = useState(false);

  // Merge Into Existing modal state (for categories-table v17a suggestions)
  const [mergeSource, setMergeSource] = useState<UnifiedSuggestionRow | null>(
    null
  );
  const [mergeSearch, setMergeSearch] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergeNotes, setMergeNotes] = useState('');
  const [mergeSaving, setMergeSaving] = useState(false);

  // Reject modal state
  const [rejectSource, setRejectSource] = useState<UnifiedSuggestionRow | null>(
    null
  );
  const [rejectNotes, setRejectNotes] = useState('');
  const [rejectSaving, setRejectSaving] = useState(false);

  const officialById = useMemo(
    () => new Map(officialCategories.map((c) => [c.id, c])),
    [officialCategories]
  );

  const fetchSuggestions = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [v17aRes, legacyTableRes] = await Promise.all([
        supabase
          .from('categories')
          .select(
            'id, entity_type, root_key, parent_id, depth, slug, display_name, icon_key, accent_color, review_status, suggested_by, merged_into_category_id, review_notes, created_at'
          )
          .in('review_status', ['pending_review', 'merged', 'rejected'])
          .order('created_at', { ascending: false }),
        supabase
          .from('category_suggestions')
          .select(
            'id, entity_type, parent_category_id, suggested_name, normalized_name, submitted_by, status, promoted_category_id, created_at'
          )
          .order('created_at', { ascending: false }),
      ]);

      if (v17aRes.error) throw new Error(v17aRes.error.message);

      const combined: UnifiedSuggestionRow[] = [];

      // 1. v17a suggestions stored in public.categories
      for (const r of (v17aRes.data || []) as Array<Record<string, unknown>>) {
        const entityType = String(r.entity_type || '');
        if (!['listing', 'product', 'bulletin', 'vehicle'].includes(entityType)) {
          continue;
        }
        const rawStatus = String(r.review_status || 'pending_review');
        const status: UnifiedSuggestionStatus =
          rawStatus === 'merged'
            ? 'merged'
            : rawStatus === 'rejected'
              ? 'rejected'
              : 'pending';

        combined.push({
          id: String(r.id),
          source: 'categories',
          entity_type: entityType as CategoryEntityType,
          root_key: String(r.root_key || ''),
          parent_id: r.parent_id ? String(r.parent_id) : null,
          depth: Number(r.depth ?? 2),
          slug: String(r.slug || ''),
          display_name: String(r.display_name || r.slug || ''),
          icon_key: normalizeIconKey(
            typeof r.icon_key === 'string' && r.icon_key.trim()
              ? r.icon_key
              : 'tag'
          ),
          accent_color:
            typeof r.accent_color === 'string' && r.accent_color.trim()
              ? r.accent_color.trim()
              : '#2563EB',
          status,
          suggested_by: r.suggested_by ? String(r.suggested_by) : null,
          merged_into_category_id: r.merged_into_category_id
            ? String(r.merged_into_category_id)
            : null,
          review_notes:
            typeof r.review_notes === 'string' ? r.review_notes : null,
          created_at: r.created_at ? String(r.created_at) : null,
        });
      }

      // 2. Suggestions submitted via /api/categories/suggest into public.category_suggestions
      if (!legacyTableRes.error && Array.isArray(legacyTableRes.data)) {
        for (const r of legacyTableRes.data as Array<Record<string, unknown>>) {
          const entityType = String(r.entity_type || 'listing');
          if (
            !['listing', 'product', 'bulletin', 'vehicle'].includes(entityType)
          ) {
            continue;
          }
          const parentId = r.parent_category_id
            ? String(r.parent_category_id)
            : null;
          const parentNode = parentId ? officialById.get(parentId) : null;
          const rawStatus = String(r.status || 'pending');
          const status: UnifiedSuggestionStatus =
            rawStatus === 'promoted'
              ? 'approved'
              : rawStatus === 'rejected'
                ? 'rejected'
                : 'pending';
          const name = String(r.suggested_name || r.normalized_name || '').trim();
          combined.push({
            id: String(r.id),
            source: 'category_suggestions',
            entity_type: entityType as CategoryEntityType,
            root_key: parentNode?.root_key || (entityType === 'listing' ? 'general' : entityType),
            parent_id: parentId,
            depth: parentNode ? Math.min(3, parentNode.depth + 1) : 2,
            slug: slugifyCategory(name) || 'new-category',
            display_name: name,
            icon_key: parentNode?.icon_key || 'tag',
            accent_color: parentNode?.accent_color || '#2563EB',
            status,
            suggested_by: r.submitted_by ? String(r.submitted_by) : null,
            merged_into_category_id: r.promoted_category_id
              ? String(r.promoted_category_id)
              : null,
            review_notes: null,
            created_at: r.created_at ? String(r.created_at) : null,
          });
        }
      }

      combined.sort((a, b) => {
        const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
        const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
        return tb - ta;
      });

      setRows(combined);
      const pendingCount = combined.filter((r) => r.status === 'pending').length;
      onPendingCountChange?.(pendingCount);

      // Resolve suggester profiles & listing counts in parallel
      const userIds = Array.from(
        new Set(
          combined
            .map((r) => r.suggested_by)
            .filter((id): id is string => Boolean(id))
        )
      );
      const v17aIds = combined
        .filter((r) => r.source === 'categories')
        .map((r) => r.id);

      const [profilesRes, listingsRes] = await Promise.all([
        userIds.length > 0
          ? supabase
              .from('profiles')
              .select('id, full_name, email')
              .in('id', userIds)
          : Promise.resolve({ data: null }),
        v17aIds.length > 0
          ? supabase
              .from('listings')
              .select('category_id')
              .in('category_id', v17aIds)
          : Promise.resolve({ data: null }),
      ]);

      const nextSuggesters = new Map<string, string>();
      if (Array.isArray(profilesRes.data)) {
        for (const p of profilesRes.data as Array<Record<string, unknown>>) {
          const pid = String(p.id || '');
          const name =
            (typeof p.full_name === 'string' && p.full_name.trim()) ||
            (typeof p.email === 'string' && p.email.trim()) ||
            pid.slice(0, 8);
          if (pid) nextSuggesters.set(pid, name);
        }
      }
      setSuggesterMap(nextSuggesters);

      const nextCounts = new Map<string, number>();
      if (Array.isArray(listingsRes.data)) {
        for (const l of listingsRes.data as Array<Record<string, unknown>>) {
          const cid = l.category_id ? String(l.category_id) : '';
          if (cid) nextCounts.set(cid, (nextCounts.get(cid) || 0) + 1);
        }
      }
      setListingCountMap(nextCounts);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? `Failed to load category suggestions: ${err.message}`
          : 'Failed to load category suggestions.'
      );
    } finally {
      setLoading(false);
    }
  }, [officialById, onPendingCountChange]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void fetchSuggestions();
    });
    return () => {
      active = false;
    };
  }, [fetchSuggestions]);

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const r of rows) {
      if (r.status === 'pending') pending += 1;
      else if (r.status === 'approved' || r.status === 'merged') approved += 1;
      else if (r.status === 'rejected') rejected += 1;
    }
    return { pending, approved, rejected, all: rows.length };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter === 'pending' && r.status !== 'pending') return false;
      if (
        statusFilter === 'approved' &&
        r.status !== 'approved' &&
        r.status !== 'merged'
      ) {
        return false;
      }
      if (statusFilter === 'rejected' && r.status !== 'rejected') return false;

      if (!q) return true;
      const parentName = r.parent_id
        ? officialById.get(r.parent_id)?.display_name || ''
        : '';
      const suggester = r.suggested_by
        ? suggesterMap.get(r.suggested_by) || ''
        : '';
      return (
        r.display_name.toLowerCase().includes(q) ||
        r.slug.toLowerCase().includes(q) ||
        r.root_key.toLowerCase().includes(q) ||
        parentName.toLowerCase().includes(q) ||
        suggester.toLowerCase().includes(q)
      );
    });
  }, [officialById, rows, searchQuery, statusFilter, suggesterMap]);

  const buildParentBreadcrumb = useCallback(
    (row: UnifiedSuggestionRow): string => {
      if (!row.parent_id) return row.root_key || ENTITY_TYPE_LABELS[row.entity_type];
      const parent = officialById.get(row.parent_id);
      if (!parent) return row.root_key || ENTITY_TYPE_LABELS[row.entity_type];
      if (parent.parent_id) {
        const grandParent = officialById.get(parent.parent_id);
        if (grandParent) {
          return `${grandParent.display_name} › ${parent.display_name}`;
        }
      }
      return parent.display_name;
    },
    [officialById]
  );

  // 1. Open Approve & Create pre-filled modal
  const openApproveCreateModal = (row: UnifiedSuggestionRow) => {
    const fallbackParent =
      row.parent_id ||
      officialCategories.find(
        (c) =>
          c.entity_type === row.entity_type &&
          c.depth === 1 &&
          (!row.root_key || c.root_key === row.root_key)
      )?.id ||
      officialCategories.find(
        (c) => c.entity_type === row.entity_type && c.depth === 1
      )?.id ||
      '';

    setApproveDraft({
      row,
      display_name: row.display_name,
      slug: row.slug || slugifyCategory(row.display_name),
      icon_key: row.icon_key || 'tag',
      accent_color: row.accent_color || '#2563EB',
      parent_id: fallbackParent,
      review_notes: row.review_notes || '',
    });
    setApproveTouched({});
    setApproveSubmitted(false);
  };

  const approveParentSelectOptions = useMemo(() => {
    if (!approveDraft) return [];
    const { row } = approveDraft;
    return officialCategories
      .filter((c) => {
        if (c.entity_type !== row.entity_type) return false;
        if (c.depth !== 1 && c.depth !== 2) return false;
        if (row.source === 'categories' && row.root_key && c.root_key !== row.root_key) {
          return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          a.root_key.localeCompare(b.root_key) ||
          a.depth - b.depth ||
          a.sort_order - b.sort_order ||
          a.display_name.localeCompare(b.display_name)
      )
      .map((opt) => ({
        value: opt.id,
        label:
          opt.depth === 1
            ? `[L1] ${opt.display_name}`
            : `↳ [L2] ${opt.display_name}`,
        description:
          opt.depth === 1
            ? `Creates Level-2 under ${opt.root_key}`
            : `Creates Level-3 under ${opt.root_key}`,
      }));
  }, [approveDraft, officialCategories]);

  const approveErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!approveDraft) return errs;
    const cleanName = approveDraft.display_name.trim();
    const cleanSlug = approveDraft.slug.trim().toLowerCase();
    if (cleanName.length < 2) {
      errs.display_name = 'Category name must be at least 2 characters.';
    } else if (cleanName.length > 60) {
      errs.display_name = 'Category name must be 60 characters or fewer.';
    }
    if (!cleanSlug || !SLUG_REGEX.test(cleanSlug)) {
      errs.slug = 'Use lowercase letters, numbers, hyphens, or underscores.';
    }
    if (!HEX_REGEX.test(approveDraft.accent_color.trim())) {
      errs.accent_color = 'Use a valid 6-digit hex color (e.g. #2563EB).';
    }
    if (!approveDraft.parent_id) {
      errs.parent_id = 'Select a parent category.';
    }
    return errs;
  }, [approveDraft]);

  const handleConfirmApproveCreate = async () => {
    if (!approveDraft) return;
    setApproveSubmitted(true);
    if (Object.keys(approveErrors).length > 0) return;

    setApproveSaving(true);
    try {
      const { row } = approveDraft;
      const cleanName = approveDraft.display_name.trim();
      const cleanSlug = approveDraft.slug.trim().toLowerCase();
      const cleanIcon = normalizeIconKey(approveDraft.icon_key);
      const cleanColor = approveDraft.accent_color.trim();
      const parentNode = officialById.get(approveDraft.parent_id);

      if (row.source === 'categories') {
        const { error } = await supabase.rpc('review_suggested_category', {
          p_category_id: row.id,
          p_action: 'approve',
          p_display_name: cleanName,
          p_slug: cleanSlug,
          p_icon_key: cleanIcon,
          p_accent_color: cleanColor,
          p_parent_id: approveDraft.parent_id,
          p_review_notes: approveDraft.review_notes.trim() || null,
        });
        if (error) throw new Error(error.message);
      } else {
        // Atomic create in `categories` + mark `category_suggestions` promoted
        const nextDepth = parentNode ? Math.min(3, parentNode.depth + 1) : 2;
        const nextRootKey = parentNode?.root_key || row.root_key || 'general';

        const insertRes = await guardWrite(
          supabase
            .from('categories')
            .insert({
              entity_type: row.entity_type,
              root_key: nextRootKey,
              parent_id: approveDraft.parent_id,
              depth: nextDepth,
              is_system_root: false,
              slug: cleanSlug,
              display_name: cleanName,
              icon: cleanIcon,
              icon_key: cleanIcon,
              color_hex: cleanColor,
              accent_color: cleanColor,
              sort_order: 50,
              is_active: true,
              review_status: 'official',
            })
            .select('id'),
          `Create category "${cleanName}"`
        );
        if (insertRes.error) throw insertRes.error;
        const created = Array.isArray(insertRes.data)
          ? insertRes.data[0]
          : insertRes.data;
        const newCategoryId = created?.id ? String((created as { id: string }).id) : null;

        const promoteRes = await guardWrite(
          supabase
            .from('category_suggestions')
            .update({
              status: 'promoted',
              promoted_category_id: newCategoryId,
            })
            .eq('id', row.id)
            .select('id'),
          `Mark suggestion "${cleanName}" approved`
        );
        if (promoteRes.error) throw promoteRes.error;
      }

      notifyAppConfigUpdated();
      toast.success(`Approved & created official category "${cleanName}".`);
      setApproveDraft(null);
      await Promise.all([fetchSuggestions(), onResolved()]);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to approve & create category.'
      );
    } finally {
      setApproveSaving(false);
    }
  };

  // 2. Merge Into Existing Official Category (v17a categories rows)
  const openMergeModal = (row: UnifiedSuggestionRow) => {
    setMergeSource(row);
    setMergeSearch('');
    setMergeTargetId('');
    setMergeNotes('');
  };

  const mergeCandidates = useMemo(() => {
    if (!mergeSource) return [];
    const q = mergeSearch.trim().toLowerCase();
    return officialCategories
      .filter(
        (c) =>
          c.entity_type === mergeSource.entity_type &&
          c.is_active &&
          c.id !== mergeSource.id &&
          c.depth >= 2
      )
      .filter((c) => {
        if (!q) return true;
        return (
          c.display_name.toLowerCase().includes(q) ||
          c.slug.toLowerCase().includes(q) ||
          c.root_key.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aSameRoot = a.root_key === mergeSource.root_key ? 0 : 1;
        const bSameRoot = b.root_key === mergeSource.root_key ? 0 : 1;
        return (
          aSameRoot - bSameRoot ||
          a.depth - b.depth ||
          a.display_name.localeCompare(b.display_name)
        );
      });
  }, [mergeSearch, mergeSource, officialCategories]);

  const handleConfirmMerge = async () => {
    if (!mergeSource || !mergeTargetId) return;
    const targetNode = officialById.get(mergeTargetId);
    const refCount = listingCountMap.get(mergeSource.id) || 0;

    setMergeSaving(true);
    try {
      const { error } = await supabase.rpc('merge_suggested_category', {
        p_source_id: mergeSource.id,
        p_target_id: mergeTargetId,
        p_review_notes: mergeNotes.trim() || null,
      });
      if (error) throw new Error(error.message);

      notifyAppConfigUpdated();
      toast.success(
        `Merged "${mergeSource.display_name}" into "${targetNode?.display_name || 'official category'}" (${refCount} listing${refCount === 1 ? '' : 's'} reassigned).`
      );
      setMergeSource(null);
      await Promise.all([fetchSuggestions(), onResolved()]);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to merge category.'
      );
    } finally {
      setMergeSaving(false);
    }
  };

  // 3. Reject modal
  const openRejectModal = (row: UnifiedSuggestionRow) => {
    setRejectSource(row);
    setRejectNotes('');
  };

  const handleConfirmReject = async () => {
    if (!rejectSource) return;
    setRejectSaving(true);
    try {
      if (rejectSource.source === 'categories') {
        const { error } = await supabase.rpc('review_suggested_category', {
          p_category_id: rejectSource.id,
          p_action: 'reject',
          p_review_notes: rejectNotes.trim() || null,
        });
        if (error) throw new Error(error.message);
      } else {
        const { error } = await guardWrite(
          supabase
            .from('category_suggestions')
            .update({ status: 'rejected' })
            .eq('id', rejectSource.id)
            .select('id'),
          `Reject "${rejectSource.display_name}"`
        );
        if (error) throw error;
      }

      notifyAppConfigUpdated();
      toast.info(`Rejected suggestion "${rejectSource.display_name}".`);
      setRejectSource(null);
      await Promise.all([fetchSuggestions(), onResolved()]);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to reject suggestion.'
      );
    } finally {
      setRejectSaving(false);
    }
  };

  // 4. Delete suggestion via ConfirmDialog
  const handleDeleteSuggestion = async (row: UnifiedSuggestionRow) => {
    const ok = await confirm({
      title: `Delete suggestion "${row.display_name}"?`,
      description: `Permanently removes this suggestion record from ${row.source === 'categories' ? 'categories' : 'category_suggestions'}.`,
      confirmLabel: 'Delete Suggestion',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyId(row.id);
    try {
      const table = row.source === 'categories' ? 'categories' : 'category_suggestions';
      const { error } = await guardWrite(
        supabase.from(table).delete().eq('id', row.id).select('id'),
        `Delete "${row.display_name}"`
      );
      if (error) throw error;

      toast.success(`Deleted suggestion "${row.display_name}".`);
      await Promise.all([fetchSuggestions(), onResolved()]);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to delete suggestion.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div data-testid="suggested-categories-review" className="space-y-4">
      {dialog}

      {/* Top Bar: Status Filter Dropdown + Search + Refresh */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <div className="w-full sm:w-52">
            <CustomSelectModal
              label="Suggestion status filter"
              hideLabel
              value={statusFilter}
              onChange={(v) =>
                setStatusFilter(v as 'pending' | 'approved' | 'rejected' | 'all')
              }
              options={[
                { value: 'pending', label: `Pending (${counts.pending})` },
                {
                  value: 'approved',
                  label: `Approved / Merged (${counts.approved})`,
                },
                { value: 'rejected', label: `Rejected (${counts.rejected})` },
                { value: 'all', label: `All Suggestions (${counts.all})` },
              ]}
            />
          </div>

          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search suggested name, parent, or requester..."
              aria-label="Filter suggested categories"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => void fetchSuggestions()}
          disabled={loading}
          aria-label="Refresh suggested categories"
          className="inline-flex h-11 min-w-[44px] items-center justify-center gap-1.5 self-start sm:self-auto rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Preview-First Suggestion Cards */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-28 rounded-2xl border border-[var(--ps-border)] dd-shimmer"
            />
          ))}
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] py-12 px-4 text-center">
          <Sparkles className="mx-auto h-7 w-7 text-[var(--ps-text-muted)] mb-2" />
          <p className="text-sm font-bold text-[var(--ps-text)]">
            No {statusFilter === 'all' ? '' : `${statusFilter} `}category suggestions
          </p>
          <p className="mt-1 text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
            {statusFilter === 'pending'
              ? 'When business owners or users suggest a new sub-category, it arrives here for review, creation, merging, or rejection.'
              : 'Resolved category suggestions appear here for audit reference.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredRows.map((row) => {
            const refCount = listingCountMap.get(row.id) || 0;
            const suggesterLabel = row.suggested_by
              ? suggesterMap.get(row.suggested_by) || row.suggested_by.slice(0, 8)
              : 'Community user';
            const linkedOfficial = row.merged_into_category_id
              ? officialById.get(row.merged_into_category_id)
              : null;
            const isBusy = busyId === row.id;

            return (
              <div
                key={`${row.source}:${row.id}`}
                data-testid={`suggested-category-card-${row.id}`}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-bold text-[var(--ps-text)]">
                      {row.display_name}
                    </span>
                    <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ps-text-muted)]">
                      /{row.slug}
                    </span>
                    <span className="rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                      {ENTITY_TYPE_LABELS[row.entity_type]} · L{row.depth}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                        row.status === 'pending'
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          : row.status === 'approved'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : row.status === 'merged'
                              ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      <Clock className="h-3 w-3" />
                      <span>
                        {row.status === 'pending'
                          ? 'Pending'
                          : row.status === 'approved'
                            ? 'Approved'
                            : row.status === 'merged'
                              ? 'Merged'
                              : 'Rejected'}
                      </span>
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[var(--ps-text-muted)]">
                    <span>
                      Parent:{' '}
                      <strong className="text-[var(--ps-text)]">
                        {buildParentBreadcrumb(row)}
                      </strong>
                    </span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1">
                      <User className="h-3 w-3" />
                      <span>{suggesterLabel}</span>
                    </span>
                    {refCount > 0 && (
                      <>
                        <span>·</span>
                        <span>
                          <strong className="text-[var(--ps-text)]">{refCount}</strong>{' '}
                          listing{refCount === 1 ? '' : 's'}
                        </span>
                      </>
                    )}
                    {row.created_at && (
                      <>
                        <span>·</span>
                        <span>
                          {new Date(row.created_at).toLocaleDateString('en-IN')}
                        </span>
                      </>
                    )}
                  </div>

                  {linkedOfficial && (
                    <p className="text-[11px] text-sky-700 dark:text-sky-300">
                      {row.status === 'merged' ? 'Merged into' : 'Created as'}:{' '}
                      <strong>{linkedOfficial.display_name}</strong> (/{linkedOfficial.slug})
                    </p>
                  )}

                  {row.review_notes && (
                    <p className="text-[11px] text-[var(--ps-text-muted)] italic">
                      Note: {row.review_notes}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {row.status === 'pending' && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openApproveCreateModal(row)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Approve &amp; Create</span>
                      </button>

                      {row.source === 'categories' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openMergeModal(row)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-sky-500/35 bg-sky-500/10 px-3 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 disabled:opacity-50 cursor-pointer"
                        >
                          <GitMerge className="h-3.5 w-3.5" />
                          <span>Merge</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openRejectModal(row)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Reject</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleDeleteSuggestion(row)}
                    aria-label={`Delete suggestion ${row.display_name}`}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-rose-500/60 hover:text-rose-600 disabled:opacity-40 cursor-pointer"
                  >
                    {isBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pre-Filled Approve & Create Category Modal */}
      <FormModal
        isOpen={Boolean(approveDraft)}
        onClose={() => !approveSaving && setApproveDraft(null)}
        title="Approve & Create Official Category"
        subtitle="Review display name, slug, parent category, icon, and accent color before publishing to live taxonomy."
        maxWidthClassName="max-w-lg"
        submitLabel="Approve & Publish Category"
        isDirty={Boolean(approveDraft)}
        isSubmitting={approveSaving}
        isValid={Object.keys(approveErrors).length === 0}
        validationSummary={Object.values(approveErrors)}
        onSubmitAttempt={() => setApproveSubmitted(true)}
        confirmSubmitTitle={
          approveDraft
            ? `Create official category "${approveDraft.display_name.trim() || approveDraft.slug}"?`
            : undefined
        }
        confirmSubmitDescription="Creates or promotes this category to live official status and marks the suggestion approved atomically."
        confirmSubmitImpact={
          approveDraft
            ? [
                `Vertical: ${ENTITY_TYPE_LABELS[approveDraft.row.entity_type]}`,
                `Slug: /${approveDraft.slug.trim().toLowerCase()}`,
              ]
            : undefined
        }
        confirmSubmitVariant="info"
        onSubmit={handleConfirmApproveCreate}
      >
        {approveDraft && (
          <div className="space-y-4">
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-[var(--ps-text)]">
                Category Name *
              </label>
              <input
                type="text"
                value={approveDraft.display_name}
                onChange={(e) => {
                  const val = e.target.value;
                  setApproveDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          display_name: val,
                          slug: slugifyCategory(val) || prev.slug,
                        }
                      : prev
                  );
                  setApproveTouched((prev) => ({ ...prev, display_name: true }));
                }}
                onBlur={() =>
                  setApproveTouched((prev) => ({ ...prev, display_name: true }))
                }
                maxLength={60}
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
              {(approveTouched.display_name || approveSubmitted) &&
                approveErrors.display_name && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {approveErrors.display_name}
                  </p>
                )}
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-[var(--ps-text)]">
                URL Slug *
              </label>
              <input
                type="text"
                value={approveDraft.slug}
                onChange={(e) => {
                  setApproveDraft((prev) =>
                    prev ? { ...prev, slug: e.target.value.toLowerCase() } : prev
                  );
                  setApproveTouched((prev) => ({ ...prev, slug: true }));
                }}
                onBlur={() =>
                  setApproveTouched((prev) => ({ ...prev, slug: true }))
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
              {(approveTouched.slug || approveSubmitted) &&
                approveErrors.slug && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {approveErrors.slug}
                  </p>
                )}
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-[var(--ps-text)]">
                Parent Category *
              </label>
              <CustomSelectModal
                label="Parent Category"
                hideLabel
                value={approveDraft.parent_id}
                onChange={(nextParentId) => {
                  setApproveDraft((prev) =>
                    prev ? { ...prev, parent_id: nextParentId } : prev
                  );
                  setApproveTouched((prev) => ({ ...prev, parent_id: true }));
                }}
                options={approveParentSelectOptions}
                placeholder="Select parent category..."
              />
              {(approveTouched.parent_id || approveSubmitted) &&
                approveErrors.parent_id && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {approveErrors.parent_id}
                  </p>
                )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[var(--ps-text)]">
                  Icon
                </label>
                <IconPicker
                  value={approveDraft.icon_key}
                  onChange={(nextIcon) =>
                    setApproveDraft((prev) =>
                      prev ? { ...prev, icon_key: nextIcon } : prev
                    )
                  }
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[var(--ps-text)]">
                  Accent Color
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={approveDraft.accent_color}
                    onChange={(e) => {
                      setApproveDraft((prev) =>
                        prev ? { ...prev, accent_color: e.target.value } : prev
                      );
                      setApproveTouched((prev) => ({
                        ...prev,
                        accent_color: true,
                      }));
                    }}
                    className="min-h-[44px] flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)]"
                  />
                  <div className="flex items-center gap-1">
                    {ACCENT_PRESETS.slice(0, 4).map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Select color ${hex}`}
                        onClick={() =>
                          setApproveDraft((prev) =>
                            prev ? { ...prev, accent_color: hex } : prev
                          )
                        }
                        className="h-7 w-7 rounded-lg border border-black/15 cursor-pointer"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>
                {(approveTouched.accent_color || approveSubmitted) &&
                  approveErrors.accent_color && (
                    <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                      {approveErrors.accent_color}
                    </p>
                  )}
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-[var(--ps-text)]">
                Review Note (Optional)
              </label>
              <textarea
                rows={2}
                value={approveDraft.review_notes}
                onChange={(e) =>
                  setApproveDraft((prev) =>
                    prev ? { ...prev, review_notes: e.target.value } : prev
                  )
                }
                placeholder="Internal audit note..."
                className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
            </div>
          </div>
        )}
      </FormModal>

      {/* Merge Into Existing Official Category Modal */}
      <FormModal
        isOpen={Boolean(mergeSource)}
        onClose={() => !mergeSaving && setMergeSource(null)}
        title={`Merge "${mergeSource?.display_name || ''}" Into Official Category`}
        subtitle="Atomically reassigns all referencing listings to the selected official category and archives this duplicate suggestion."
        maxWidthClassName="max-w-lg"
        submitLabel="Review & Merge Listings"
        isDirty={Boolean(mergeTargetId || mergeNotes.trim())}
        isSubmitting={mergeSaving}
        isValid={Boolean(mergeTargetId)}
        validationSummary={
          mergeTargetId
            ? []
            : ['Select an official target category to merge into.']
        }
        confirmSubmitTitle={
          mergeSource
            ? `Merge "${mergeSource.display_name}" into "${officialById.get(mergeTargetId)?.display_name || 'Target'}"?`
            : undefined
        }
        confirmSubmitDescription="Atomically reassigns all referencing listings and archives the suggested category."
        confirmSubmitVariant="warning"
        onSubmit={handleConfirmMerge}
      >
        {mergeSource && (
          <div className="space-y-4">
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-900 dark:text-sky-200">
              <p className="font-bold">Live Reassignment Impact</p>
              <p className="mt-0.5">
                <strong>{listingCountMap.get(mergeSource.id) || 0}</strong>{' '}
                listing
                {(listingCountMap.get(mergeSource.id) || 0) === 1 ? '' : 's'}{' '}
                currently linked to &ldquo;{mergeSource.display_name}&rdquo;
                will move to your chosen target category.
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[var(--ps-text)]">
                Search Official Target Category *
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
                <input
                  type="text"
                  value={mergeSearch}
                  onChange={(e) => setMergeSearch(e.target.value)}
                  placeholder="Type category name or slug..."
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
              </div>

              <div className="max-h-56 overflow-y-auto rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] divide-y divide-[var(--ps-border)]">
                {mergeCandidates.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[var(--ps-text-muted)]">
                    No matching official categories found.
                  </p>
                ) : (
                  mergeCandidates.map((cand) => {
                    const selected = mergeTargetId === cand.id;
                    const parentName = cand.parent_id
                      ? officialById.get(cand.parent_id)?.display_name
                      : null;
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => setMergeTargetId(cand.id)}
                        className={`w-full min-h-[44px] px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[var(--ps-accent)]/12 text-[var(--ps-text)]'
                            : 'hover:bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold truncate">
                            {cand.display_name}
                          </p>
                          <p className="text-[10px] text-[var(--ps-text-muted)] truncate">
                            {parentName ? `${parentName} › ` : ''}/{cand.slug} · Root: {cand.root_key}
                          </p>
                        </div>
                        <span className="rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] shrink-0">
                          L{cand.depth}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-[var(--ps-text)]">
                Merge Notes (Optional)
              </label>
              <textarea
                rows={2}
                value={mergeNotes}
                onChange={(e) => setMergeNotes(e.target.value)}
                placeholder="Reason for consolidating into this target category..."
                className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
            </div>
          </div>
        )}
      </FormModal>

      {/* Reject Suggestion Modal */}
      <FormModal
        isOpen={Boolean(rejectSource)}
        onClose={() => !rejectSaving && setRejectSource(null)}
        title={`Reject "${rejectSource?.display_name || ''}"?`}
        subtitle="Marks this category suggestion rejected and safely preserves any existing listings."
        maxWidthClassName="max-w-md"
        submitLabel="Reject Suggestion"
        isDirty={Boolean(rejectNotes.trim())}
        isSubmitting={rejectSaving}
        isValid={true}
        confirmSubmitVariant="danger"
        onSubmit={handleConfirmReject}
      >
        {rejectSource && (
          <div className="space-y-3">
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-[var(--ps-text)]">
                Rejection Reason (Optional)
              </label>
              <textarea
                rows={3}
                value={rejectNotes}
                onChange={(e) => setRejectNotes(e.target.value)}
                placeholder="e.g. Already covered under an existing L2 category..."
                className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
            </div>
          </div>
        )}
      </FormModal>
    </div>
  );
}
