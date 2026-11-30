'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { FolderTree, SlidersHorizontal, Sparkles } from 'lucide-react';
import { supabase, isSupabaseConfigured } from '@/lib/supabase/client';
import { normalizeIconKey } from '@/lib/icons/registry';
import { normalizeCategoryDepth } from '@/lib/taxonomy/categories';
import { ScrollableTabRail } from '@/components/workspaces/superadmin/ScrollableTabRail';
import { CategoryBuilder } from '@/components/workspaces/superadmin/CategoryBuilder';
import {
  normalizeTreeRecords,
  type CategoryEntityType,
  type CategoryRecord,
} from '@/components/workspaces/superadmin/CategoryTreeRows';
import {
  CategoryFieldsDrawer,
  DynamicFieldsSubTab,
  fetchAllDynamicFieldsWithMeta,
  fieldMatchesCategory,
  type DynamicFieldRow,
} from '@/components/workspaces/superadmin/DynamicFieldsManager';
import { SuggestedCategoriesReview } from '@/components/workspaces/superadmin/SuggestedCategoriesReview';

export type TaxonomySubTab = 'categories' | 'dynamic_fields' | 'suggestions';

interface TaxonomyAndFieldsConsoleProps {
  initialSubTab?: TaxonomySubTab;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

/**
 * Sprint v29c — Unified Superadmin Tab 3: Taxonomy & Fields
 *
 * Consolidates:
 * 1. Categories (L1–L3) (`categories` + legacy `app_categories` sync)
 * 2. Dynamic Fields (`dynamic_field_definitions` + slide-over Category Fields Drawer)
 * 3. Category Suggestions (`categories.review_status` + `category_suggestions`)
 */
export function TaxonomyAndFieldsConsole({
  initialSubTab = 'categories',
  onNotice,
}: TaxonomyAndFieldsConsoleProps) {
  const [activeSubTab, setActiveSubTab] =
    useState<TaxonomySubTab>(initialSubTab);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [allFields, setAllFields] = useState<DynamicFieldRow[]>([]);
  const [pendingSuggestionsCount, setPendingSuggestionsCount] = useState(0);
  const [drawerCategory, setDrawerCategory] = useState<CategoryRecord | null>(
    null
  );
  const [categoriesReloadNonce, setCategoriesReloadNonce] = useState(0);

  useEffect(() => {
    queueMicrotask(() => setActiveSubTab(initialSubTab));
  }, [initialSubTab]);

  const refreshSharedMetadata = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    try {
      const [catsRes, fieldsBundle, legacyPendingRes] = await Promise.all([
        supabase
          .from('categories')
          .select('*')
          .order('depth', { ascending: true })
          .order('sort_order', { ascending: true })
          .order('display_name', { ascending: true }),
        fetchAllDynamicFieldsWithMeta().catch(() => ({ fields: [] as DynamicFieldRow[], metaMap: {} })),
        supabase
          .from('category_suggestions')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending'),
      ]);

      setAllFields(fieldsBundle.fields);

      if (!catsRes.error && Array.isArray(catsRes.data)) {
        const rawList = catsRes.data as Array<Record<string, unknown>>;
        const v17aPending = rawList.filter(
          (r) => String(r.review_status || 'official') === 'pending_review'
        ).length;
        const legacyPending = legacyPendingRes.error
          ? 0
          : (legacyPendingRes.count ?? 0);
        setPendingSuggestionsCount(v17aPending + legacyPending);

        const official: CategoryRecord[] = rawList
          .filter(
            (r) =>
              ['listing', 'product', 'bulletin', 'vehicle'].includes(
                String(r.entity_type || '')
              ) && String(r.review_status || 'official') === 'official'
          )
          .map((r) => {
            const parentId = r.parent_id ? String(r.parent_id) : null;
            const slug = String(r.slug || '');
            const pathIds = Array.isArray(r.path_ids)
              ? r.path_ids.map((id) => String(id)).filter(Boolean)
              : [];
            return {
              id: String(r.id),
              entity_type: String(r.entity_type) as CategoryEntityType,
              root_key:
                typeof r.root_key === 'string' && r.root_key.trim()
                  ? r.root_key.trim()
                  : !parentId
                    ? slug
                    : '',
              parent_id: parentId,
              depth: normalizeCategoryDepth({
                depth: Number(r.depth ?? 1),
                parent_id: parentId,
                path_ids: pathIds,
              }),
              path_ids: pathIds,
              is_system_root: Boolean(r.is_system_root ?? false),
              slug,
              display_name: String(r.display_name || slug),
              description:
                typeof r.description === 'string' ? r.description : '',
              icon_key: normalizeIconKey(
                typeof r.icon_key === 'string' && r.icon_key.trim()
                  ? r.icon_key
                  : typeof r.icon === 'string' && r.icon.trim()
                    ? r.icon
                    : 'tag'
              ),
              accent_color:
                typeof r.accent_color === 'string' && r.accent_color.trim()
                  ? r.accent_color.trim()
                  : typeof r.color_hex === 'string' && r.color_hex.trim()
                    ? r.color_hex.trim()
                    : '#2563EB',
              sort_order: Number(r.sort_order ?? 0),
              is_active: Boolean(r.is_active ?? true),
            };
          });

        setCategories(normalizeTreeRecords(official));
      }
    } catch {
      // Non-fatal metadata refresh
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void refreshSharedMetadata();
    });
    return () => {
      active = false;
    };
  }, [refreshSharedMetadata]);

  const getFieldCountForCategory = useCallback(
    (node: CategoryRecord): number =>
      allFields.filter((f) => fieldMatchesCategory(f, node)).length,
    [allFields]
  );

  const handleFieldsChanged = useCallback(() => {
    void refreshSharedMetadata();
  }, [refreshSharedMetadata]);

  const handleSuggestionsResolved = useCallback(async () => {
    await refreshSharedMetadata();
    setCategoriesReloadNonce((n) => n + 1);
  }, [refreshSharedMetadata]);

  return (
    <div className="space-y-4">
      <ScrollableTabRail
        ariaLabel="Taxonomy and dynamic fields sections"
        testId="taxonomy-fields-subtab-rail"
        activeId={activeSubTab}
        onSelect={setActiveSubTab}
        items={[
          {
            id: 'categories',
            label: 'Categories (L1–L3)',
            icon: FolderTree,
            badge: categories.length > 0 ? categories.length : undefined,
          },
          {
            id: 'dynamic_fields',
            label: 'Dynamic Fields',
            icon: SlidersHorizontal,
            badge: allFields.length > 0 ? allFields.length : undefined,
          },
          {
            id: 'suggestions',
            label: 'Category Suggestions',
            icon: Sparkles,
            badge:
              pendingSuggestionsCount > 0 ? pendingSuggestionsCount : undefined,
          },
        ]}
      />

      {activeSubTab === 'categories' && (
        <CategoryBuilder
          key={`cat-builder-${categoriesReloadNonce}`}
          hideSuggestionsTab
          onNotice={onNotice}
          getFieldCount={getFieldCountForCategory}
          onOpenFields={(node) => setDrawerCategory(node)}
          onCategoriesLoaded={setCategories}
        />
      )}

      {activeSubTab === 'dynamic_fields' && (
        <DynamicFieldsSubTab
          categories={categories}
          onFieldsChanged={handleFieldsChanged}
        />
      )}

      {activeSubTab === 'suggestions' && (
        <SuggestedCategoriesReview
          officialCategories={categories}
          onResolved={handleSuggestionsResolved}
          onPendingCountChange={setPendingSuggestionsCount}
          onNotice={onNotice}
        />
      )}

      {/* Slide-Over Drawer for inspecting & editing a category's dynamic fields from Sub-Tab 1 */}
      <CategoryFieldsDrawer
        category={drawerCategory}
        categories={categories}
        onClose={() => setDrawerCategory(null)}
        onFieldsChanged={handleFieldsChanged}
      />
    </div>
  );
}
