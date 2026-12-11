'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Edit3,
  GitMerge,
  Info,
  Layers,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  X,
  XCircle,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { ResponsiveTableScroll } from '@/components/ui/ResponsiveTableWrapper';
import { toast } from '@/components/ui/ToastProvider';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { isRealHubUuid, type ServiceHubRecord } from '@/lib/config/types';
import { emitBadgesRefresh } from '@/lib/badges/badge-bus';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

export type LocalityPoolStatusFilter =
  | 'all'
  | 'pending'
  | 'verified'
  | 'merged';

interface HubLocalityItem {
  id: string;
  hub_id: string;
  parent_locality_id: string | null;
  slug: string;
  display_name: string;
  aliases: string[];
  lat: number | null;
  lng: number | null;
  source: string;
  status: 'verified' | 'pending' | 'merged';
  merged_into_id: string | null;
  is_popular: boolean;
  usage_count: number;
  created_at: string;
}

interface HubCategorySuggestionItem {
  id: string;
  entity_type: string;
  parent_category_id: string | null;
  parentCategoryName: string;
  suggested_name: string;
  normalized_name: string;
  hub_id: string | null;
  status: 'pending' | 'promoted' | 'rejected';
  demandCount: number;
  created_at: string;
}

export interface HubLocalitiesPanelProps {
  selectedHub: ServiceHubRecord;
  currentUserId?: string | null;
  onPendingLocalitiesCountChange?: (count: number) => void;
  onDataChanged?: () => void;
}

function formatEntityTypeLabel(entityType: string): string {
  switch (entityType.toLowerCase()) {
    case 'listing':
      return 'Business / Directory';
    case 'product':
      return 'Shop / Marketplace';
    case 'bulletin':
      return 'Community Bulletin';
    case 'vehicle':
      return 'Transport / Charter';
    default:
      return entityType;
  }
}

export function HubLocalitiesPanel({
  selectedHub,
  currentUserId,
  onPendingLocalitiesCountChange,
  onDataChanged,
}: HubLocalitiesPanelProps) {
  const isHydrated = useHydrated();
  const { refreshConfig } = useAppConfig();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [activeSubTab, setActiveSubTab] = useState<
    'locality_pool' | 'category_suggestions'
  >('locality_pool');

  const [localities, setLocalities] = useState<HubLocalityItem[]>([]);
  const [categorySuggestions, setCategorySuggestions] = useState<
    HubCategorySuggestionItem[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Filters for Pillar 1: Locality Pool
  const [localitySearch, setLocalitySearch] = useState('');
  const [localityStatusFilter, setLocalityStatusFilter] =
    useState<LocalityPoolStatusFilter>('all');

  // Filters for Pillar 2: Category Suggestions
  const [suggestionSearch, setSuggestionSearch] = useState('');

  // + Add Verified Locality Modal
  const [addLocalityModalOpen, setAddLocalityModalOpen] = useState(false);
  const [newLocalityName, setNewLocalityName] = useState('');
  const [newLocalityParentId, setNewLocalityParentId] = useState('');
  const [newLocalityAliases, setNewLocalityAliases] = useState('');
  const [newLocalityLat, setNewLocalityLat] = useState('');
  const [newLocalityLng, setNewLocalityLng] = useState('');
  const [newLocalityPopular, setNewLocalityPopular] = useState(false);
  const [addLocalityTouched, setAddLocalityTouched] = useState(false);

  // Rename / Update Area Modal
  const [editLocalityModal, setEditLocalityModal] = useState<{
    locality: HubLocalityItem;
    displayName: string;
    parentLocalityId: string;
    aliasesText: string;
    isPopular: boolean;
    touched: boolean;
  } | null>(null);

  // Merge Into Existing Locality Modal
  const [mergeLocalityModal, setMergeLocalityModal] = useState<{
    source: HubLocalityItem;
    targetId: string;
  } | null>(null);

  useModalLock(
    Boolean(addLocalityModalOpen || editLocalityModal || mergeLocalityModal),
    () => {
      if (mergeLocalityModal && !busyId) {
        setMergeLocalityModal(null);
      } else if (editLocalityModal && !busyId) {
        setEditLocalityModal(null);
      } else if (addLocalityModalOpen && !busyId) {
        setAddLocalityModalOpen(false);
      }
    }
  );

  const loadLocalitiesAndSuggestions = useCallback(async () => {
    const hubId = selectedHub.id;
    if (!hubId || !isRealHubUuid(hubId) || !isSupabaseConfigured()) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [localitiesRes, suggestionsRes, categoriesRes] = await Promise.all([
        Promise.resolve(
          supabase
            .from('hub_localities')
            .select(
              'id, hub_id, parent_locality_id, slug, display_name, aliases, lat, lng, source, status, merged_into_id, is_popular, usage_count, created_at'
            )
            .eq('hub_id', hubId)
            .order('is_popular', { ascending: false })
            .order('usage_count', { ascending: false })
            .order('display_name', { ascending: true })
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('category_suggestions')
            .select(
              'id, entity_type, parent_category_id, suggested_name, normalized_name, hub_id, status, created_at'
            )
            .eq('hub_id', hubId)
            .order('created_at', { ascending: false })
            .limit(120)
        ).catch(() => ({ data: [] })),
        Promise.resolve(
          supabase
            .from('categories')
            .select('id, display_name')
            .limit(300)
        ).catch(() => ({ data: [] })),
      ]);

      const mappedLocalities: HubLocalityItem[] = [];
      if (Array.isArray(localitiesRes.data)) {
        for (const r of localitiesRes.data as Array<Record<string, unknown>>) {
          const st = String(r.status || 'verified').toLowerCase();
          mappedLocalities.push({
            id: String(r.id || ''),
            hub_id: String(r.hub_id || hubId),
            parent_locality_id:
              typeof r.parent_locality_id === 'string'
                ? r.parent_locality_id
                : null,
            slug: String(r.slug || ''),
            display_name: String(r.display_name || ''),
            aliases: Array.isArray(r.aliases)
              ? (r.aliases as unknown[]).map((a) => String(a))
              : [],
            lat: typeof r.lat === 'number' ? r.lat : null,
            lng: typeof r.lng === 'number' ? r.lng : null,
            source: String(r.source || 'admin'),
            status:
              st === 'pending' || st === 'merged' ? st : 'verified',
            merged_into_id:
              typeof r.merged_into_id === 'string' ? r.merged_into_id : null,
            is_popular: Boolean(r.is_popular),
            usage_count: Number(r.usage_count || 0),
            created_at: String(r.created_at || ''),
          });
        }
      }
      setLocalities(mappedLocalities);

      const pendingCount = mappedLocalities.filter(
        (l) => l.status === 'pending'
      ).length;
      onPendingLocalitiesCountChange?.(pendingCount);

      const categoryNameById = new Map<string, string>();
      if (Array.isArray(categoriesRes.data)) {
        for (const c of categoriesRes.data as Array<Record<string, unknown>>) {
          const cid = String(c.id || '');
          if (cid) {
            categoryNameById.set(cid, String(c.display_name || 'Root Category'));
          }
        }
      }

      const rawSuggestions = Array.isArray(suggestionsRes.data)
        ? (suggestionsRes.data as Array<Record<string, unknown>>)
        : [];

      // Count demand by normalized_name + entity_type inside this hub
      const demandCountByNorm = new Map<string, number>();
      for (const s of rawSuggestions) {
        const key = `${String(s.entity_type || 'listing')}:${String(
          s.normalized_name || s.suggested_name || ''
        )
          .trim()
          .toLowerCase()}`;
        demandCountByNorm.set(key, (demandCountByNorm.get(key) || 0) + 1);
      }

      const mappedSuggestions: HubCategorySuggestionItem[] = rawSuggestions.map(
        (s) => {
          const entityType = String(s.entity_type || 'listing');
          const normName = String(
            s.normalized_name || s.suggested_name || ''
          )
            .trim()
            .toLowerCase();
          const parentId =
            typeof s.parent_category_id === 'string'
              ? s.parent_category_id
              : null;
          const rawStatus = String(s.status || 'pending').toLowerCase();

          return {
            id: String(s.id || ''),
            entity_type: entityType,
            parent_category_id: parentId,
            parentCategoryName: parentId
              ? categoryNameById.get(parentId) || 'Root Category'
              : 'Top-Level Category',
            suggested_name: String(s.suggested_name || ''),
            normalized_name: normName,
            hub_id: typeof s.hub_id === 'string' ? s.hub_id : null,
            status:
              rawStatus === 'promoted'
                ? 'promoted'
                : rawStatus === 'rejected'
                  ? 'rejected'
                  : 'pending',
            demandCount:
              demandCountByNorm.get(`${entityType}:${normName}`) || 1,
            created_at: String(s.created_at || ''),
          };
        }
      );

      setCategorySuggestions(mappedSuggestions);
    } finally {
      setLoading(false);
    }
  }, [selectedHub.id, onPendingLocalitiesCountChange]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void loadLocalitiesAndSuggestions();
      }
    });
    return () => {
      active = false;
    };
  }, [loadLocalitiesAndSuggestions]);

  const localityById = useMemo(() => {
    const map = new Map<string, HubLocalityItem>();
    for (const loc of localities) {
      map.set(loc.id, loc);
    }
    return map;
  }, [localities]);

  // Level 1 Parent Area options (parent_locality_id === null and status !== 'merged')
  // Enforces max 2-level depth
  const level1ParentOptions = useMemo<CustomSelectOption[]>(() => {
    const l1 = localities.filter(
      (l) => l.parent_locality_id === null && l.status !== 'merged'
    );
    return [
      {
        value: '',
        label: 'Level 1 Area (Top-Level Zone / Area)',
        description: `No parent — creates a Level 1 Area in ${selectedHub.name}`,
      },
      ...l1.map((area) => ({
        value: area.id,
        label: `${area.display_name} (Level 1 Area)`,
        description: `Nest as Level 2 Sub-Locality under ${area.display_name}`,
      })),
    ];
  }, [localities, selectedHub.name]);

  // Verified Canonical Localities for Merge modal
  const verifiedCanonicalOptions = useMemo<CustomSelectOption[]>(() => {
    return localities
      .filter((l) => l.status === 'verified')
      .map((l) => {
        const parent = l.parent_locality_id
          ? localityById.get(l.parent_locality_id)
          : null;
        return {
          value: l.id,
          label: `${l.display_name} (${l.usage_count} uses)`,
          description: parent
            ? `Level 2 Sub-Locality under ${parent.display_name}`
            : 'Level 1 Area',
        };
      });
  }, [localities, localityById]);

  const filteredLocalities = useMemo(() => {
    const q = localitySearch.trim().toLowerCase();
    return localities.filter((loc) => {
      if (
        localityStatusFilter !== 'all' &&
        loc.status !== localityStatusFilter
      ) {
        return false;
      }
      if (!q) return true;
      const parentName = loc.parent_locality_id
        ? localityById.get(loc.parent_locality_id)?.display_name || ''
        : '';
      const aliasMatch = loc.aliases.some((a) => a.toLowerCase().includes(q));
      return (
        loc.display_name.toLowerCase().includes(q) ||
        loc.slug.toLowerCase().includes(q) ||
        parentName.toLowerCase().includes(q) ||
        aliasMatch
      );
    });
  }, [localities, localityStatusFilter, localitySearch, localityById]);

  const filteredSuggestions = useMemo(() => {
    const q = suggestionSearch.trim().toLowerCase();
    if (!q) return categorySuggestions;
    return categorySuggestions.filter(
      (s) =>
        s.suggested_name.toLowerCase().includes(q) ||
        s.parentCategoryName.toLowerCase().includes(q) ||
        s.entity_type.toLowerCase().includes(q)
    );
  }, [categorySuggestions, suggestionSearch]);

  const pendingLocalitiesCount = useMemo(
    () => localities.filter((l) => l.status === 'pending').length,
    [localities]
  );

  const pendingSuggestionsCount = useMemo(
    () => categorySuggestions.filter((s) => s.status === 'pending').length,
    [categorySuggestions]
  );

  const handleOpenAddLocalityModal = () => {
    setNewLocalityName('');
    setNewLocalityParentId('');
    setNewLocalityAliases('');
    setNewLocalityLat(
      typeof selectedHub.center_lat === 'number'
        ? String(selectedHub.center_lat)
        : ''
    );
    setNewLocalityLng(
      typeof selectedHub.center_lng === 'number'
        ? String(selectedHub.center_lng)
        : ''
    );
    setNewLocalityPopular(false);
    setAddLocalityTouched(false);
    setAddLocalityModalOpen(true);
  };

  const handleSubmitAddVerifiedLocality = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newLocalityName.trim();
    if (cleanName.length < 2) {
      setAddLocalityTouched(true);
      return;
    }

    const slug =
      cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || `loc_${Date.now()}`;
    const aliases = newLocalityAliases
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedLat = Number.parseFloat(newLocalityLat);
    const parsedLng = Number.parseFloat(newLocalityLng);
    const lat = Number.isFinite(parsedLat)
      ? parsedLat
      : selectedHub.center_lat;
    const lng = Number.isFinite(parsedLng)
      ? parsedLng
      : selectedHub.center_lng;

    setBusyId('add_locality');
    try {
      if (isSupabaseConfigured()) {
        const { data, error } = await supabase
          .from('hub_localities')
          .insert({
            hub_id: selectedHub.id,
            parent_locality_id: newLocalityParentId || null,
            slug,
            display_name: cleanName,
            aliases,
            lat,
            lng,
            is_popular: newLocalityPopular,
            source: 'admin',
            status: 'verified',
            usage_count: 0,
            submitted_by: currentUserId || null,
          })
          .select('*')
          .maybeSingle();

        if (error) throw new Error(error.message);
        if (data) {
          const r = data as Record<string, unknown>;
          const createdItem: HubLocalityItem = {
            id: String(r.id || ''),
            hub_id: selectedHub.id,
            parent_locality_id:
              typeof r.parent_locality_id === 'string'
                ? r.parent_locality_id
                : null,
            slug: String(r.slug || slug),
            display_name: String(r.display_name || cleanName),
            aliases,
            lat,
            lng,
            source: 'admin',
            status: 'verified',
            merged_into_id: null,
            is_popular: Boolean(r.is_popular),
            usage_count: 0,
            created_at: String(r.created_at || new Date().toISOString()),
          };
          setLocalities((prev) => [createdItem, ...prev]);
        }
      }

      setAddLocalityModalOpen(false);
      await refreshConfig(true, selectedHub.slug);
      onDataChanged?.();
      toast.success(
        `Added verified ${
          newLocalityParentId ? 'Level 2 Sub-Locality' : 'Level 1 Area'
        } "${cleanName}" to ${selectedHub.name}.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to add verified locality.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleVerifyPendingLocality = async (loc: HubLocalityItem) => {
    setBusyId(loc.id);
    try {
      if (isSupabaseConfigured()) {
        const { error } = await guardWrite(
          supabase
            .from('hub_localities')
            .update({
              status: 'verified',
              source: 'admin',
              updated_at: new Date().toISOString(),
            })
            .eq('id', loc.id)
            .eq('hub_id', selectedHub.id)
            .select(),
          'Hub localities'
        );
        if (error) throw new Error(error.message);
      }

      setLocalities((prev) => {
        const next = prev.map((item) =>
          item.id === loc.id
            ? { ...item, status: 'verified' as const, source: 'admin' }
            : item
        );
        onPendingLocalitiesCountChange?.(
          next.filter((l) => l.status === 'pending').length
        );
        return next;
      });

      await refreshConfig(true, selectedHub.slug);
      emitBadgesRefresh('hub_locality_verified');
      onDataChanged?.();
      toast.success(`Verified "${loc.display_name}" in ${selectedHub.name}.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to verify locality.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEditedLocality = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editLocalityModal) return;

    const cleanName = editLocalityModal.displayName.trim();
    if (cleanName.length < 2) {
      setEditLocalityModal((prev) =>
        prev ? { ...prev, touched: true } : null
      );
      return;
    }

    const loc = editLocalityModal.locality;
    const aliases = editLocalityModal.aliasesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const parentId = editLocalityModal.parentLocalityId || null;

    setBusyId(loc.id);
    try {
      if (isSupabaseConfigured()) {
        const { error } = await guardWrite(
          supabase
            .from('hub_localities')
            .update({
              display_name: cleanName,
              parent_locality_id: parentId,
              aliases,
              is_popular: editLocalityModal.isPopular,
              updated_at: new Date().toISOString(),
            })
            .eq('id', loc.id)
            .eq('hub_id', selectedHub.id)
            .select(),
          'Hub localities'
        );
        if (error) throw new Error(error.message);
      }

      setLocalities((prev) =>
        prev.map((item) =>
          item.id === loc.id
            ? {
                ...item,
                display_name: cleanName,
                parent_locality_id: parentId,
                aliases,
                is_popular: editLocalityModal.isPopular,
              }
            : item
        )
      );

      setEditLocalityModal(null);
      await refreshConfig(true, selectedHub.slug);
      onDataChanged?.();
      toast.success(`Updated "${cleanName}" in ${selectedHub.name}.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to update locality.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmMergeLocality = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mergeLocalityModal || !mergeLocalityModal.targetId) return;

    const { source, targetId } = mergeLocalityModal;
    const target = localityById.get(targetId);
    if (!target || target.id === source.id) return;

    const ok = await confirm({
      title: `Merge "${source.display_name}" into "${target.display_name}"?`,
      description: `All listings, vehicles, user profiles, and saved interests pointing to "${source.display_name}" will automatically relink to "${target.display_name}", and "${source.display_name}" will be saved as a searchable alias.`,
      confirmLabel: 'Confirm Atomic Merge',
      variant: 'warning',
    });
    if (!ok) return;

    setBusyId(source.id);
    try {
      if (isSupabaseConfigured()) {
        const { error } = await supabase.rpc('merge_locality_into_canonical', {
          p_source_id: source.id,
          p_target_id: target.id,
        });
        if (error) throw new Error(error.message);
      }

      setLocalities((prev) => {
        const next = prev.map((item) => {
          if (item.id === source.id) {
            return {
              ...item,
              status: 'merged' as const,
              merged_into_id: target.id,
            };
          }
          if (item.id === target.id) {
            const combinedAliases = Array.from(
              new Set([
                ...item.aliases,
                source.display_name,
                ...source.aliases,
              ])
            ).filter(
              (a) =>
                a.trim().toLowerCase() !==
                item.display_name.trim().toLowerCase()
            );
            return {
              ...item,
              status: 'verified' as const,
              aliases: combinedAliases,
              usage_count: item.usage_count + source.usage_count,
            };
          }
          return item;
        });
        onPendingLocalitiesCountChange?.(
          next.filter((l) => l.status === 'pending').length
        );
        return next;
      });

      setMergeLocalityModal(null);
      await refreshConfig(true, selectedHub.slug);
      emitBadgesRefresh('hub_locality_merged');
      onDataChanged?.();
      toast.success(
        `Merged "${source.display_name}" into "${target.display_name}" and relinked hub records.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to merge locality into canonical.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDismissSpamCategorySuggestion = async (
    suggestion: HubCategorySuggestionItem
  ) => {
    const ok = await confirm({
      title: `Dismiss "${suggestion.suggested_name}" for ${selectedHub.name}?`,
      description:
        'Marks this local category suggestion as dismissed so it no longer appears in the active review queue.',
      confirmLabel: 'Dismiss Suggestion',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyId(`sug:${suggestion.id}`);
    try {
      if (isSupabaseConfigured()) {
        const { error } = await guardWrite(
          supabase
            .from('category_suggestions')
            .update({ status: 'rejected' })
            .eq('id', suggestion.id)
            .eq('hub_id', selectedHub.id)
            .select(),
          'Category suggestions'
        );
        if (error) throw new Error(error.message);
      }

      setCategorySuggestions((prev) =>
        prev.map((item) =>
          item.id === suggestion.id ? { ...item, status: 'rejected' } : item
        )
      );
      toast.success(
        `Dismissed suggestion "${suggestion.suggested_name}" in ${selectedHub.name}.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to dismiss category suggestion.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleVerifyLocalCategoryDemand = (
    suggestion: HubCategorySuggestionItem
  ) => {
    toast.success(
      `Flagged "${suggestion.suggested_name}" (${suggestion.demandCount} local request${
        suggestion.demandCount === 1 ? '' : 's'
      } in ${selectedHub.name}) as verified local demand for Superadmin review.`
    );
  };

  // Determine whether a locality already has L2 children (so it cannot become a child itself)
  const parentIdsWithChildren = useMemo(() => {
    const set = new Set<string>();
    for (const loc of localities) {
      if (loc.parent_locality_id) {
        set.add(loc.parent_locality_id);
      }
    }
    return set;
  }, [localities]);

  return (
    <div
      data-testid="hub-manager-panel-localities"
      className="space-y-4 w-full min-w-0 max-w-full overflow-x-hidden"
    >
      {/* Top 2-Pill Switcher + Action Bar */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="hub-localities-tab-pool"
            onClick={() => setActiveSubTab('locality_pool')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold border transition-colors cursor-pointer ${
              activeSubTab === 'locality_pool'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent shadow-2xs'
                : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span>Locality Pool (2-Level Areas &amp; Sub-Localities)</span>
            {pendingLocalitiesCount > 0 ? (
              <span
                className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-md px-1 text-[10px] font-extrabold tabular-nums ${
                  activeSubTab === 'locality_pool'
                    ? 'bg-white/20 text-[var(--btn-primary-fg)]'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {pendingLocalitiesCount}
              </span>
            ) : (
              <span
                className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-md px-1 text-[10px] font-extrabold tabular-nums ${
                  activeSubTab === 'locality_pool'
                    ? 'bg-white/20 text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                }`}
              >
                {localities.length}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="hub-localities-tab-suggestions"
            onClick={() => setActiveSubTab('category_suggestions')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold border transition-colors cursor-pointer ${
              activeSubTab === 'category_suggestions'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent shadow-2xs'
                : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <Tag className="h-3.5 w-3.5 shrink-0" />
            <span>Local Category Suggestions (Escalated to Superadmin)</span>
            {pendingSuggestionsCount > 0 && (
              <span
                className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-md px-1 text-[10px] font-extrabold tabular-nums ${
                  activeSubTab === 'category_suggestions'
                    ? 'bg-white/20 text-[var(--btn-primary-fg)]'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {pendingSuggestionsCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          {activeSubTab === 'locality_pool' && (
            <button
              type="button"
              data-testid="hub-open-add-locality-modal-btn"
              onClick={handleOpenAddLocalityModal}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-3 text-xs font-bold text-[var(--btn-primary-fg)] shadow-2xs hover:opacity-95 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>+ Add Verified Locality</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadLocalitiesAndSuggestions()}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* =====================================================================
          PILL 1: LOCALITY POOL (2-LEVEL AREAS & SUB-LOCALITIES)
          ===================================================================== */}
      {activeSubTab === 'locality_pool' && (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${localities.length})` },
                  {
                    id: 'pending',
                    label: `Pending Review (${pendingLocalitiesCount})`,
                  },
                  {
                    id: 'verified',
                    label: `Verified (${
                      localities.filter((l) => l.status === 'verified').length
                    })`,
                  },
                  {
                    id: 'merged',
                    label: `Merged (${
                      localities.filter((l) => l.status === 'merged').length
                    })`,
                  },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  data-testid={`hub-locality-filter-${pill.id}`}
                  onClick={() => setLocalityStatusFilter(pill.id)}
                  className={`h-8 rounded-lg px-2.5 text-xs font-bold border transition-colors cursor-pointer ${
                    localityStatusFilter === pill.id
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] border-transparent'
                      : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border-[var(--ps-border)] hover:bg-[var(--ps-surface-alt)]'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="relative sm:w-64">
              <Search className="h-3.5 w-3.5 text-[var(--ps-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={localitySearch}
                onChange={(e) => setLocalitySearch(e.target.value)}
                placeholder="Search area, veng or alias…"
                data-testid="hub-locality-search-input"
                className="w-full h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-2.5 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
            </div>
          </div>

          {loading ? (
            <div className="space-y-2 py-2">
              <div className="dd-shimmer h-16 w-full rounded-xl border border-[var(--ps-border)]" />
              <div className="dd-shimmer h-16 w-full rounded-xl border border-[var(--ps-border)]" />
            </div>
          ) : filteredLocalities.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--ps-border)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
              No localities match this filter in {selectedHub.name}.
            </div>
          ) : (
            <div className="divide-y divide-[var(--ps-border)] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
              {filteredLocalities.map((loc) => {
                const parentArea = loc.parent_locality_id
                  ? localityById.get(loc.parent_locality_id)
                  : null;
                const mergedInto = loc.merged_into_id
                  ? localityById.get(loc.merged_into_id)
                  : null;
                const isBusy = busyId === loc.id;

                return (
                  <div
                    key={loc.id}
                    data-testid={`hub-locality-row-${loc.slug}`}
                    className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-extrabold text-[var(--ps-text)]">
                          {loc.display_name}
                        </span>

                        {/* Level 1 Area vs Level 2 Sub-Locality Badge */}
                        {parentArea ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                            <Layers className="h-2.5 w-2.5" />
                            <span>
                              Level 2 Sub-Locality · {parentArea.display_name}
                            </span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md border border-teal-500/30 bg-teal-500/10 px-2 py-0.5 text-[10px] font-bold text-teal-700 dark:text-teal-300">
                            <MapPin className="h-2.5 w-2.5" />
                            <span>Level 1 Area</span>
                          </span>
                        )}

                        {loc.is_popular && (
                          <span className="inline-flex items-center gap-0.5 rounded-md border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-800 dark:text-amber-300">
                            <Sparkles className="h-2.5 w-2.5" />
                            <span>Popular</span>
                          </span>
                        )}

                        <span
                          className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            loc.status === 'verified'
                              ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : loc.status === 'pending'
                                ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          {loc.status === 'pending'
                            ? 'Pending Review'
                            : loc.status}
                        </span>

                        <span className="inline-flex items-center rounded-md bg-theme-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-theme-primary tabular-nums">
                          {loc.usage_count} uses
                        </span>
                      </div>

                      {loc.aliases.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                            Aliases:
                          </span>
                          {loc.aliases.map((alias) => (
                            <span
                              key={alias}
                              className="inline-flex items-center rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ps-text)]"
                            >
                              {alias}
                            </span>
                          ))}
                        </div>
                      )}

                      {loc.status === 'merged' && mergedInto && (
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Merged into canonical locality:{' '}
                          <strong className="text-[var(--ps-text)]">
                            {mergedInto.display_name}
                          </strong>
                        </p>
                      )}
                    </div>

                    {loc.status !== 'merged' && (
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {loc.status === 'pending' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            data-testid={`hub-locality-verify-btn-${loc.slug}`}
                            onClick={() => void handleVerifyPendingLocality(loc)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            <span>Verify</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid={`hub-locality-edit-btn-${loc.slug}`}
                          onClick={() =>
                            setEditLocalityModal({
                              locality: loc,
                              displayName: loc.display_name,
                              parentLocalityId: loc.parent_locality_id || '',
                              aliasesText: loc.aliases.join(', '),
                              isPopular: loc.is_popular,
                              touched: false,
                            })
                          }
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>Rename / Update Area</span>
                        </button>

                        {verifiedCanonicalOptions.length > 1 && (
                          <button
                            type="button"
                            disabled={isBusy}
                            data-testid={`hub-locality-merge-btn-${loc.slug}`}
                            onClick={() =>
                              setMergeLocalityModal({
                                source: loc,
                                targetId: '',
                              })
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                          >
                            <GitMerge className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                            <span>Merge Into Existing Locality</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          PILL 2: LOCAL CATEGORY SUGGESTIONS (ESCALATED TO SUPERADMIN)
          ===================================================================== */}
      {activeSubTab === 'category_suggestions' && (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5 shadow-2xs">
          {/* Maker-Checker Info Banner */}
          <div
            data-testid="hub-category-suggestions-banner"
            className="flex items-start gap-2.5 rounded-xl border border-sky-500/25 bg-sky-500/8 px-3.5 py-2.5 text-xs text-sky-950 dark:text-sky-200"
          >
            <Info className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400 mt-0.5" />
            <span className="font-semibold">
              New global categories are promoted by Superadmin. You can verify
              local demand notes or dismiss spam suggestions for your hub.
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <h3 className="text-sm font-bold text-[var(--ps-text)]">
                Category Suggestions in {selectedHub.name} (
                {categorySuggestions.length})
              </h3>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Submitted by local business owners and residents in{' '}
                {selectedHub.name}.
              </p>
            </div>

            <div className="relative sm:w-64">
              <Search className="h-3.5 w-3.5 text-[var(--ps-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={suggestionSearch}
                onChange={(e) => setSuggestionSearch(e.target.value)}
                placeholder="Search suggested category…"
                className="w-full h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-8 pr-2.5 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
            </div>
          </div>

          {loading ? (
            <div className="space-y-2 py-2">
              <div className="dd-shimmer h-16 w-full rounded-xl border border-[var(--ps-border)]" />
              <div className="dd-shimmer h-16 w-full rounded-xl border border-[var(--ps-border)]" />
            </div>
          ) : filteredSuggestions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--ps-border)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
              No local category suggestions recorded for {selectedHub.name} yet.
            </div>
          ) : (
            <ResponsiveTableScroll stackOnMobile>
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--ps-border)] text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    <th className="py-2.5 pr-3">Suggested Name</th>
                    <th className="py-2.5 pr-3">Vertical / Entity Type</th>
                    <th className="py-2.5 pr-3">Parent Category</th>
                    <th className="py-2.5 pr-3">Demand Count</th>
                    <th className="py-2.5 pr-3">Status</th>
                    <th className="py-2.5 text-right">Hub Manager Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ps-border)]/70">
                  {filteredSuggestions.map((s) => {
                    const isBusy = busyId === `sug:${s.id}`;
                    const statusLabel =
                      s.status === 'promoted'
                        ? 'Promoted'
                        : s.status === 'rejected'
                          ? 'Dismissed'
                          : 'Pending Superadmin Review';
                    return (
                      <tr
                        key={s.id}
                        data-testid={`hub-cat-suggestion-row-${s.id}`}
                        className="hover:bg-[var(--ps-bg)]/50"
                      >
                        <td className="py-2.5 pr-3 font-bold text-[var(--ps-text)]">
                          {s.suggested_name}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                            {formatEntityTypeLabel(s.entity_type)}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-[var(--ps-text-muted)] font-semibold">
                          {s.parentCategoryName}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="inline-flex items-center rounded-md bg-theme-primary/10 px-2 py-0.5 text-[10px] font-extrabold text-theme-primary tabular-nums">
                            {s.demandCount} request
                            {s.demandCount === 1 ? '' : 's'}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold ${
                              s.status === 'promoted'
                                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                : s.status === 'rejected'
                                  ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                  : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {statusLabel}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          {s.status === 'pending' ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleVerifyLocalCategoryDemand(s)
                                }
                                className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-2.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                              >
                                <Check className="h-3 w-3" />
                                <span>Verify Demand</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleDismissSpamCategorySuggestion(s)
                                }
                                className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 text-[11px] font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer disabled:opacity-50"
                              >
                                <XCircle className="h-3 w-3" />
                                <span>Dismiss Spam</span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[var(--ps-text-muted)]">
                              —
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ResponsiveTableScroll>
          )}
        </div>
      )}

      {/* =====================================================================
          MODAL 1: + Add Verified Locality Modal (Max 2-Level Depth)
          ===================================================================== */}
      {isHydrated &&
        addLocalityModalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[94] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hub-add-locality-modal-title"
          >
            <form
              onSubmit={(e) => void handleSubmitAddVerifiedLocality(e)}
              className="w-full max-w-md rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 shadow-2xl space-y-3.5 overscroll-contain"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3
                    id="hub-add-locality-modal-title"
                    className="text-sm font-bold text-[var(--ps-text)]"
                  >
                    Add Verified Locality — {selectedHub.name}
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Add a Level 1 Area or nest a Level 2 Sub-Locality under an
                    existing area.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAddLocalityModalOpen(false)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[var(--ps-text)]">
                  Locality / Veng Name *
                </label>
                <input
                  type="text"
                  value={newLocalityName}
                  onChange={(e) => {
                    setNewLocalityName(e.target.value);
                    setAddLocalityTouched(true);
                  }}
                  placeholder="e.g. New Lamka, Rengkai, Zenhang Lamka…"
                  data-testid="hub-modal-locality-name-input"
                  className="w-full h-9 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
                {addLocalityTouched && newLocalityName.trim().length < 2 && (
                  <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1">
                    <AlertCircle className="h-3 w-3" />
                    <span>Enter at least 2 characters.</span>
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[var(--ps-text)]">
                  Hierarchy Level (Optional Level 1 Parent Area)
                </label>
                <CustomSelectModal
                  options={level1ParentOptions}
                  value={newLocalityParentId}
                  onChange={setNewLocalityParentId}
                  placeholder="Select Level 1 Area or leave top-level…"
                  testId="hub-modal-locality-parent-select"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[var(--ps-text)]">
                  Search Aliases (Optional, Comma-Separated)
                </label>
                <input
                  type="text"
                  value={newLocalityAliases}
                  onChange={(e) => setNewLocalityAliases(e.target.value)}
                  placeholder="e.g. Hebron Veng, Gouchinkhup Veng…"
                  className="w-full h-9 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-[var(--ps-text-muted)] mb-1">
                    Latitude
                  </label>
                  <input
                    type="text"
                    value={newLocalityLat}
                    onChange={(e) => setNewLocalityLat(e.target.value)}
                    placeholder="24.3330"
                    className="w-full h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-mono text-[var(--ps-text)]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[var(--ps-text-muted)] mb-1">
                    Longitude
                  </label>
                  <input
                    type="text"
                    value={newLocalityLng}
                    onChange={(e) => setNewLocalityLng(e.target.value)}
                    placeholder="93.6797"
                    className="w-full h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-mono text-[var(--ps-text)]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2">
                <span className="text-xs font-semibold text-[var(--ps-text)]">
                  Mark as Popular Locality in {selectedHub.name}
                </span>
                <button
                  type="button"
                  onClick={() => setNewLocalityPopular((v) => !v)}
                  className={`h-7 rounded-lg px-2.5 text-xs font-bold border cursor-pointer ${
                    newLocalityPopular
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {newLocalityPopular ? 'Popular ✓' : 'Standard'}
                </button>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAddLocalityModalOpen(false)}
                  className="h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === 'add_locality'}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] cursor-pointer disabled:opacity-50"
                >
                  {busyId === 'add_locality' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  <span>Add Verified Locality</span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* =====================================================================
          MODAL 2: Rename / Update Area Modal
          ===================================================================== */}
      {isHydrated &&
        editLocalityModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[94] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hub-edit-locality-modal-title"
          >
            <form
              onSubmit={(e) => void handleSaveEditedLocality(e)}
              className="w-full max-w-md rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 shadow-2xl space-y-3.5 overscroll-contain"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3
                    id="hub-edit-locality-modal-title"
                    className="text-sm font-bold text-[var(--ps-text)]"
                  >
                    Rename / Update Area —{' '}
                    {editLocalityModal.locality.display_name}
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Update display name, Level 1 parent area, or search aliases.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditLocalityModal(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[var(--ps-text)]">
                  Display Name *
                </label>
                <input
                  type="text"
                  value={editLocalityModal.displayName}
                  onChange={(e) =>
                    setEditLocalityModal((prev) =>
                      prev
                        ? {
                            ...prev,
                            displayName: e.target.value,
                            touched: true,
                          }
                        : null
                    )
                  }
                  className="w-full h-9 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
                />
                {editLocalityModal.touched &&
                  editLocalityModal.displayName.trim().length < 2 && (
                    <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                      Enter at least 2 characters.
                    </p>
                  )}
              </div>

              {!parentIdsWithChildren.has(editLocalityModal.locality.id) && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[var(--ps-text)]">
                    Parent Area (Max 2-Level Depth)
                  </label>
                  <CustomSelectModal
                    options={level1ParentOptions.filter(
                      (o) => o.value !== editLocalityModal.locality.id
                    )}
                    value={editLocalityModal.parentLocalityId}
                    onChange={(val) =>
                      setEditLocalityModal((prev) =>
                        prev ? { ...prev, parentLocalityId: val } : null
                      )
                    }
                    placeholder="Select Level 1 Parent Area…"
                    testId="hub-edit-locality-parent-select"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[var(--ps-text)]">
                  Aliases (Comma-Separated)
                </label>
                <input
                  type="text"
                  value={editLocalityModal.aliasesText}
                  onChange={(e) =>
                    setEditLocalityModal((prev) =>
                      prev ? { ...prev, aliasesText: e.target.value } : null
                    )
                  }
                  className="w-full h-9 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
                />
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2">
                <span className="text-xs font-semibold text-[var(--ps-text)]">
                  Popular Locality Badge
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setEditLocalityModal((prev) =>
                      prev ? { ...prev, isPopular: !prev.isPopular } : null
                    )
                  }
                  className={`h-7 rounded-lg px-2.5 text-xs font-bold border cursor-pointer ${
                    editLocalityModal.isPopular
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {editLocalityModal.isPopular ? 'Popular ✓' : 'Standard'}
                </button>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditLocalityModal(null)}
                  className="h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === editLocalityModal.locality.id}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] cursor-pointer disabled:opacity-50"
                >
                  {busyId === editLocalityModal.locality.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* =====================================================================
          MODAL 3: Merge Into Existing Canonical Locality Modal
          ===================================================================== */}
      {isHydrated &&
        mergeLocalityModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[94] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hub-merge-locality-modal-title"
          >
            <form
              onSubmit={(e) => void handleConfirmMergeLocality(e)}
              className="w-full max-w-md rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 shadow-2xl space-y-3.5 overscroll-contain"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3
                    id="hub-merge-locality-modal-title"
                    className="text-sm font-bold text-[var(--ps-text)]"
                  >
                    Merge &ldquo;{mergeLocalityModal.source.display_name}&rdquo;
                    Into Canonical Locality
                  </h3>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Relinks listings, vehicles, and user profiles in{' '}
                    {selectedHub.name} and preserves &ldquo;
                    {mergeLocalityModal.source.display_name}&rdquo; as a search
                    alias.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMergeLocalityModal(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[var(--ps-text)]">
                  Target Verified Canonical Locality in {selectedHub.name} *
                </label>
                <CustomSelectModal
                  options={verifiedCanonicalOptions.filter(
                    (o) => o.value !== mergeLocalityModal.source.id
                  )}
                  value={mergeLocalityModal.targetId}
                  onChange={(val) =>
                    setMergeLocalityModal((prev) =>
                      prev ? { ...prev, targetId: val } : null
                    )
                  }
                  placeholder="Select verified canonical locality…"
                  testId="hub-merge-canonical-target-select"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setMergeLocalityModal(null)}
                  className="h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    !mergeLocalityModal.targetId ||
                    busyId === mergeLocalityModal.source.id
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] cursor-pointer disabled:opacity-50"
                >
                  {busyId === mergeLocalityModal.source.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <GitMerge className="h-3.5 w-3.5" />
                  )}
                  <span>Merge Locality</span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {confirmDialog}
    </div>
  );
}
