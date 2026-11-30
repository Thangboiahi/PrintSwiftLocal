'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  DndContext,
  closestCenter,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  Check,
  Filter,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { supabase, isSupabaseConfigured } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { toast } from '@/components/ui/ToastProvider';
import { useModalLock } from '@/hooks/useModalLock';
import { useAppStore } from '@/lib/store';
import type { DynamicFieldDefinition, DynamicFieldType, ListingCategory } from '@/lib/types';
import { FormModal } from '@/components/ui/FormModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import {
  DragHandleButton,
  MobileOrderButtons,
  SortablePreviewItem,
  useTouchSafeSensors,
} from '@/components/ui/SortablePreview';
import {
  renderRegistryIcon,
  type CategoryRecord,
} from '@/components/workspaces/superadmin/CategoryTreeRows';

export type DynamicFieldUiType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'select'
  | 'multiselect'
  | 'boolean'
  | 'date'
  | 'url'
  | 'price'
  | 'measurement';

export interface DynamicFieldRow {
  id: string;
  category: string;
  category_id: string | null;
  name: string;
  label: string;
  field_type: DynamicFieldUiType;
  placeholder: string;
  help_text: string;
  required: boolean;
  public_visible: boolean;
  owner_editable: boolean;
  admin_only: boolean;
  filterable: boolean;
  is_active: boolean;
  sort_order: number;
  options: string[];
  created_at: string | null;
}

interface DynamicFieldMetaOverride {
  sort_order?: number;
  placeholder?: string;
  help_text?: string;
  is_active?: boolean;
  category_id?: string | null;
}

interface DynamicFieldDraft {
  id?: string;
  category: string;
  category_id: string | null;
  label: string;
  name: string;
  field_type: DynamicFieldUiType;
  placeholder: string;
  help_text: string;
  options: string[];
  required: boolean;
  filterable: boolean;
  is_active: boolean;
  owner_editable: boolean;
}

const FIELD_TYPE_OPTIONS: Array<{
  value: DynamicFieldUiType;
  label: string;
  description: string;
}> = [
  { value: 'text', label: 'Short Text', description: 'Single-line text input' },
  { value: 'textarea', label: 'Long Text', description: 'Multi-line notes or details' },
  { value: 'number', label: 'Number', description: 'Numeric value (count, capacity, year)' },
  { value: 'select', label: 'Single Select', description: 'Pick one option from a preset list' },
  { value: 'multiselect', label: 'Multi Select', description: 'Pick multiple option tags' },
  { value: 'boolean', label: 'Yes / No Toggle', description: 'True/false switch or checkbox' },
  { value: 'date', label: 'Date', description: 'Calendar date picker' },
  { value: 'url', label: 'Website / URL', description: 'Validated web link' },
  { value: 'price', label: 'Price (₹)', description: 'Currency amount in INR' },
  { value: 'measurement', label: 'Measurement', description: 'Area, dimensions, or size' },
];

const FIELD_TYPE_BADGE_MAP: Record<DynamicFieldUiType, string> = {
  text: 'Text',
  textarea: 'Textarea',
  number: 'Number',
  select: 'Select',
  multiselect: 'Multi-Select',
  boolean: 'Boolean',
  date: 'Date',
  url: 'URL',
  price: 'Price',
  measurement: 'Measurement',
};

const LEGACY_CATEGORY_LABELS: Record<string, string> = {
  business: 'Business (Legacy Root)',
  service: 'Services (Legacy Root)',
  real_estate: 'Real Estate & Land',
  sports: 'Sports & Turfs (Legacy Root)',
  public_place: 'Public & Civic (Legacy Root)',
};

const FIELD_KEY_REGEX = /^[a-z][a-z0-9_]*$/;

function normalizeFieldType(raw: unknown): DynamicFieldUiType {
  const clean = String(raw || 'text').trim().toLowerCase();
  if (clean === 'dropdown') return 'select';
  if (clean === 'multi_select') return 'multiselect';
  const allowed: DynamicFieldUiType[] = [
    'text',
    'textarea',
    'number',
    'select',
    'multiselect',
    'boolean',
    'date',
    'url',
    'price',
    'measurement',
  ];
  return (allowed.includes(clean as DynamicFieldUiType)
    ? clean
    : 'text') as DynamicFieldUiType;
}

function toStoreFieldType(type: DynamicFieldUiType): DynamicFieldType {
  if (type === 'select') return 'dropdown';
  if (type === 'multiselect') return 'multi_select';
  if (type === 'textarea' || type === 'date' || type === 'url') return 'text';
  return type;
}

function toStoreListingCategory(catKey: string): ListingCategory {
  const clean = catKey.trim().toLowerCase();
  if (clean === 'real_estate') return 'real_estate';
  if (clean === 'sports' || clean === 'booking_venue') return 'sports';
  if (clean === 'public_place' || clean === 'public_civic') return 'public_place';
  if (clean === 'service' || clean === 'general' || clean === 'print_digital') return 'service';
  return 'business';
}

function slugifyFieldKey(input: string): string {
  const base = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  if (!base) return '';
  return /^[a-z]/.test(base) ? base : `f_${base}`;
}

function parseOptionsJson(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
    .filter(Boolean);
}

function isOptionFieldType(type: DynamicFieldUiType): boolean {
  return type === 'select' || type === 'multiselect';
}

function isMissingColumnError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String((err as { message?: string })?.message || '');
  const code = String((err as { code?: string })?.code || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    /column .* does not exist/i.test(msg) ||
    /could not find the '.*' column/i.test(msg)
  );
}

/**
 * Matches a dynamic_field_definitions row against a CategoryRecord by category_id,
 * exact slug, or (for L1 system roots) root_key / legacy root alias.
 */
export function fieldMatchesCategory(
  field: Pick<DynamicFieldRow, 'category' | 'category_id'>,
  category: Pick<CategoryRecord, 'id' | 'slug' | 'root_key' | 'depth'>
): boolean {
  if (field.category_id && field.category_id === category.id) return true;
  const fCat = field.category.trim().toLowerCase();
  const slug = category.slug.trim().toLowerCase();
  const rootKey = category.root_key.trim().toLowerCase();
  if (fCat === slug) return true;
  if (category.depth === 1 && fCat === rootKey) return true;
  if (category.depth === 1) {
    if (rootKey === 'shop_catalogue' && fCat === 'business') return true;
    if (rootKey === 'general' && fCat === 'service') return true;
    if (rootKey === 'booking_venue' && fCat === 'sports') return true;
    if (rootKey === 'public_civic' && fCat === 'public_place') return true;
  }
  return false;
}

export async function fetchAllDynamicFieldsWithMeta(): Promise<{
  fields: DynamicFieldRow[];
  metaMap: Record<string, DynamicFieldMetaOverride>;
}> {
  if (!isSupabaseConfigured()) {
    return { fields: [], metaMap: {} };
  }

  const [fieldsRes, metaRes] = await Promise.all([
    supabase
      .from('dynamic_field_definitions')
      .select('*')
      .order('created_at', { ascending: true }),
    supabase
      .from('platform_settings')
      .select('value')
      .eq('key', 'dynamic_field_meta')
      .maybeSingle(),
  ]);

  if (fieldsRes.error) {
    throw new Error(fieldsRes.error.message);
  }

  const rawMeta =
    metaRes.data?.value && typeof metaRes.data.value === 'object'
      ? (metaRes.data.value as Record<string, DynamicFieldMetaOverride>)
      : {};

  const rows: DynamicFieldRow[] = (
    (fieldsRes.data || []) as Array<Record<string, unknown>>
  ).map((r, idx) => {
    const id = String(r.id);
    const meta = rawMeta[id] || {};
    const rawActive =
      typeof r.is_active === 'boolean'
        ? r.is_active
        : typeof meta.is_active === 'boolean'
          ? meta.is_active
          : r.public_visible !== false;
    const rawSort =
      typeof r.sort_order === 'number'
        ? r.sort_order
        : typeof meta.sort_order === 'number'
          ? meta.sort_order
          : (idx + 1) * 10;

    return {
      id,
      category: String(r.category || '').trim(),
      category_id:
        typeof r.category_id === 'string' && r.category_id
          ? r.category_id
          : typeof meta.category_id === 'string' && meta.category_id
            ? meta.category_id
            : null,
      name: String(r.name || '').trim(),
      label: String(r.label || r.name || '').trim(),
      field_type: normalizeFieldType(r.field_type),
      placeholder:
        typeof r.placeholder === 'string'
          ? r.placeholder
          : typeof meta.placeholder === 'string'
            ? meta.placeholder
            : '',
      help_text:
        typeof r.help_text === 'string'
          ? r.help_text
          : typeof meta.help_text === 'string'
            ? meta.help_text
            : '',
      required: Boolean(r.required ?? false),
      public_visible: r.public_visible !== false,
      owner_editable: r.owner_editable !== false,
      admin_only: Boolean(r.admin_only ?? false),
      filterable: Boolean(r.filterable ?? false),
      is_active: rawActive,
      sort_order: rawSort,
      options: parseOptionsJson(r.options),
      created_at: r.created_at ? String(r.created_at) : null,
    };
  });

  rows.sort(
    (a, b) =>
      a.sort_order - b.sort_order ||
      a.label.localeCompare(b.label)
  );

  return { fields: rows, metaMap: rawMeta };
}

function ActiveSwitch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-11 items-center gap-2 rounded-xl border px-2.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
        checked
          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
      }`}
    >
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          checked ? 'bg-emerald-600' : 'bg-[var(--ps-border)]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
            checked ? 'translate-x-4.5' : 'translate-x-0.5'
          }`}
        />
      </span>
      <span className="hidden sm:inline">{checked ? 'Active' : 'Off'}</span>
    </button>
  );
}

interface DynamicFieldsWorkspaceCoreProps {
  categories: CategoryRecord[];
  /** When set, locks the manager to a single category (used in CategoryFieldsDrawer) */
  scopedCategory?: CategoryRecord | null;
  /** Compact mode tweaks spacing for the slide-over drawer */
  compact?: boolean;
  onFieldsChanged?: () => void;
}

function DynamicFieldsWorkspaceCore({
  categories,
  scopedCategory = null,
  compact = false,
  onFieldsChanged,
}: DynamicFieldsWorkspaceCoreProps) {
  const sensors = useTouchSafeSensors();
  const { confirm, dialog } = useConfirmDialogState();
  const { saveDynamicField, deleteDynamicField } = useAppStore();

  const [fields, setFields] = useState<DynamicFieldRow[]>([]);
  const [metaMap, setMetaMap] = useState<Record<string, DynamicFieldMetaOverride>>({});
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [selectedCategoryKey, setSelectedCategoryKey] = useState<string>(
    scopedCategory ? scopedCategory.slug : 'all'
  );
  const [searchQuery, setSearchQuery] = useState('');

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState<DynamicFieldDraft | null>(null);
  const [autoKey, setAutoKey] = useState(true);
  const [optionInput, setOptionInput] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [savingModal, setSavingModal] = useState(false);

  const initialScopedSlug = scopedCategory?.slug ?? null;
  useEffect(() => {
    if (initialScopedSlug) {
      queueMicrotask(() => setSelectedCategoryKey(initialScopedSlug));
    }
  }, [initialScopedSlug]);

  const loadFields = useCallback(async () => {
    setLoading(true);
    try {
      const { fields: loaded, metaMap: loadedMeta } = await fetchAllDynamicFieldsWithMeta();
      setFields(loaded);
      setMetaMap(loadedMeta);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? `Failed to load dynamic fields: ${err.message}`
          : 'Failed to load dynamic fields.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void loadFields();
    });
    return () => {
      active = false;
    };
  }, [loadFields]);

  const categoryBySlug = useMemo(() => {
    const map = new Map<string, CategoryRecord>();
    for (const c of categories) {
      map.set(c.slug.toLowerCase(), c);
    }
    return map;
  }, [categories]);

  const categoryById = useMemo(() => {
    const map = new Map<string, CategoryRecord>();
    for (const c of categories) {
      map.set(c.id, c);
    }
    return map;
  }, [categories]);

  const categorySelectOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string; description?: string }> = [];
    const sorted = [...categories].sort((a, b) => {
      if (a.entity_type !== b.entity_type) return a.entity_type.localeCompare(b.entity_type);
      if (a.root_key !== b.root_key) return a.root_key.localeCompare(b.root_key);
      return a.depth - b.depth || a.sort_order - b.sort_order || a.display_name.localeCompare(b.display_name);
    });

    for (const c of sorted) {
      const prefix = c.depth === 1 ? '[L1] ' : c.depth === 2 ? '↳ [L2] ' : '   ↳ [L3] ';
      opts.push({
        value: c.slug,
        label: `${prefix}${c.display_name}`,
        description: `/${c.slug} · ${c.entity_type} · root: ${c.root_key}`,
      });
    }

    // Include any legacy category keys already referenced in dynamic_field_definitions
    const existingSlugs = new Set(sorted.map((c) => c.slug.toLowerCase()));
    const extraKeys = new Set<string>();
    for (const f of fields) {
      const k = f.category.toLowerCase();
      if (k && !existingSlugs.has(k)) extraKeys.add(k);
    }
    for (const key of extraKeys) {
      opts.push({
        value: key,
        label: LEGACY_CATEGORY_LABELS[key] || `${key} (Legacy)`,
        description: `/${key}`,
      });
    }

    return opts;
  }, [categories, fields]);

  const filterSelectOptions = useMemo(
    () => [
      { value: 'all', label: `All Categories (${fields.length})`, description: 'Show custom fields across every category' },
      ...categorySelectOptions,
    ],
    [categorySelectOptions, fields.length]
  );

  const visibleFields = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return fields.filter((f) => {
      if (scopedCategory) {
        if (!fieldMatchesCategory(f, scopedCategory)) return false;
      } else if (selectedCategoryKey !== 'all') {
        const selectedCat = categoryBySlug.get(selectedCategoryKey.toLowerCase());
        if (selectedCat) {
          if (!fieldMatchesCategory(f, selectedCat)) return false;
        } else if (f.category.toLowerCase() !== selectedCategoryKey.toLowerCase()) {
          return false;
        }
      }

      if (!q) return true;
      return (
        f.label.toLowerCase().includes(q) ||
        f.name.toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q) ||
        f.field_type.toLowerCase().includes(q) ||
        f.options.some((o) => o.toLowerCase().includes(q))
      );
    });
  }, [categoryBySlug, fields, scopedCategory, searchQuery, selectedCategoryKey]);

  const canReorder = !searchQuery.trim() && visibleFields.length > 1;

  const persistMetaOverrides = useCallback(
    async (nextMap: Record<string, DynamicFieldMetaOverride>) => {
      const { error } = await guardWrite(
        supabase
          .from('platform_settings')
          .upsert(
            {
              key: 'dynamic_field_meta',
              value: nextMap,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'key' }
          )
          .select('key'),
        'Dynamic field metadata'
      );
      if (error) throw error;
      setMetaMap(nextMap);
    },
    []
  );

  const resolveCategoryLabel = useCallback(
    (field: DynamicFieldRow): string => {
      if (field.category_id && categoryById.has(field.category_id)) {
        return categoryById.get(field.category_id)!.display_name;
      }
      const bySlug = categoryBySlug.get(field.category.toLowerCase());
      if (bySlug) return bySlug.display_name;
      return LEGACY_CATEGORY_LABELS[field.category.toLowerCase()] || field.category || 'General';
    },
    [categoryById, categoryBySlug]
  );

  const syncFieldToStore = useCallback(
    (row: DynamicFieldRow) => {
      const storeField: DynamicFieldDefinition = {
        id: row.id,
        category: toStoreListingCategory(row.category),
        name: row.name,
        label: row.label,
        fieldType: toStoreFieldType(row.field_type),
        required: row.required,
        publicVisible: row.is_active && row.public_visible,
        ownerEditable: row.owner_editable,
        adminOnly: row.admin_only,
        filterable: row.filterable,
        options: row.options,
      };
      saveDynamicField(storeField);
    },
    [saveDynamicField]
  );

  const openCreateModal = useCallback(() => {
    const defaultCatSlug =
      scopedCategory?.slug ||
      (selectedCategoryKey !== 'all'
        ? selectedCategoryKey
        : categories[0]?.slug || 'general');
    const matchedCat =
      scopedCategory || categoryBySlug.get(defaultCatSlug.toLowerCase()) || null;

    setDraft({
      category: defaultCatSlug,
      category_id: matchedCat?.id ?? null,
      label: '',
      name: '',
      field_type: 'text',
      placeholder: '',
      help_text: '',
      options: [],
      required: false,
      filterable: false,
      is_active: true,
      owner_editable: true,
    });
    setAutoKey(true);
    setOptionInput('');
    setTouched({});
    setSubmitAttempted(false);
    setModalOpen(true);
  }, [categories, categoryBySlug, scopedCategory, selectedCategoryKey]);

  const openEditModal = useCallback((row: DynamicFieldRow) => {
    setDraft({
      id: row.id,
      category: row.category,
      category_id: row.category_id,
      label: row.label,
      name: row.name,
      field_type: row.field_type,
      placeholder: row.placeholder,
      help_text: row.help_text,
      options: [...row.options],
      required: row.required,
      filterable: row.filterable,
      is_active: row.is_active,
      owner_editable: row.owner_editable,
    });
    setAutoKey(false);
    setOptionInput('');
    setTouched({});
    setSubmitAttempted(false);
    setModalOpen(true);
  }, []);

  const draftErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!draft) return errs;
    const cleanLabel = draft.label.trim();
    const cleanKey = draft.name.trim().toLowerCase();
    if (!draft.category.trim()) {
      errs.category = 'Select a target category.';
    }
    if (cleanLabel.length < 2) {
      errs.label = 'Field label must be at least 2 characters.';
    } else if (cleanLabel.length > 64) {
      errs.label = 'Field label must be 64 characters or fewer.';
    }
    if (!cleanKey) {
      errs.name = 'Field key is required.';
    } else if (!FIELD_KEY_REGEX.test(cleanKey)) {
      errs.name = 'Use lowercase letters, numbers, and underscores starting with a letter (e.g. seating_capacity).';
    } else {
      const duplicate = fields.find(
        (f) =>
          f.category.toLowerCase() === draft.category.trim().toLowerCase() &&
          f.name.toLowerCase() === cleanKey &&
          f.id !== draft.id
      );
      if (duplicate) {
        errs.name = `Key "${cleanKey}" already exists in this category.`;
      }
    }
    if (isOptionFieldType(draft.field_type) && draft.options.length === 0) {
      errs.options = 'Add at least one selectable option.';
    }
    return errs;
  }, [draft, fields]);

  const handleAddOptionChips = () => {
    if (!draft) return;
    const parts = optionInput
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setDraft((prev) => {
      if (!prev) return prev;
      const seen = new Set(prev.options.map((o) => o.toLowerCase()));
      const merged = [...prev.options];
      for (const p of parts) {
        if (!seen.has(p.toLowerCase())) {
          seen.add(p.toLowerCase());
          merged.push(p);
        }
      }
      return { ...prev, options: merged };
    });
    setOptionInput('');
    setTouched((prev) => ({ ...prev, options: true }));
  };

  const handleRemoveOptionChip = (idx: number) => {
    setDraft((prev) =>
      prev ? { ...prev, options: prev.options.filter((_, i) => i !== idx) } : prev
    );
    setTouched((prev) => ({ ...prev, options: true }));
  };

  const handleSaveModal = async () => {
    if (!draft) return;
    setSubmitAttempted(true);
    if (Object.keys(draftErrors).length > 0) return;

    setSavingModal(true);
    try {
      const cleanLabel = draft.label.trim();
      const cleanKey = draft.name.trim().toLowerCase();
      const cleanCat = draft.category.trim();
      const matchedCat = categoryBySlug.get(cleanCat.toLowerCase());
      const resolvedCategoryId = draft.category_id || matchedCat?.id || null;
      const cleanOptions = isOptionFieldType(draft.field_type)
        ? draft.options.map((o) => o.trim()).filter(Boolean)
        : [];
      const existing = draft.id ? fields.find((f) => f.id === draft.id) : null;
      const nextSortOrder =
        existing?.sort_order ??
        (fields.length > 0
          ? Math.max(...fields.map((f) => f.sort_order)) + 10
          : 10);

      const corePayload = {
        category: cleanCat,
        name: cleanKey,
        label: cleanLabel,
        field_type: draft.field_type,
        required: draft.required,
        public_visible: draft.is_active,
        owner_editable: draft.owner_editable,
        admin_only: false,
        filterable: draft.filterable,
        options: cleanOptions,
      };

      const extendedPayload = {
        ...corePayload,
        category_id: resolvedCategoryId,
        sort_order: nextSortOrder,
        placeholder: draft.placeholder.trim() || null,
        help_text: draft.help_text.trim() || null,
        is_active: draft.is_active,
        updated_at: new Date().toISOString(),
      };

      let savedRowId: string | null = draft.id ?? null;
      let usedFallbackColumns = false;

      if (draft.id) {
        let res = await guardWrite(
          supabase
            .from('dynamic_field_definitions')
            .update(extendedPayload)
            .eq('id', draft.id)
            .select('id'),
          `Dynamic field "${cleanLabel}"`
        );
        if (res.error && isMissingColumnError(res.error)) {
          usedFallbackColumns = true;
          res = await guardWrite(
            supabase
              .from('dynamic_field_definitions')
              .update(corePayload)
              .eq('id', draft.id)
              .select('id'),
            `Dynamic field "${cleanLabel}"`
          );
        }
        if (res.error) throw res.error;
      } else {
        let res = await guardWrite(
          supabase
            .from('dynamic_field_definitions')
            .insert(extendedPayload)
            .select('id'),
          `Dynamic field "${cleanLabel}"`
        );
        if (res.error && isMissingColumnError(res.error)) {
          usedFallbackColumns = true;
          res = await guardWrite(
            supabase
              .from('dynamic_field_definitions')
              .insert(corePayload)
              .select('id'),
            `Dynamic field "${cleanLabel}"`
          );
        }
        if (res.error) throw res.error;
        const inserted = Array.isArray(res.data) ? res.data[0] : res.data;
        savedRowId = inserted?.id ? String((inserted as { id: string }).id) : null;
      }

      if (savedRowId && (usedFallbackColumns || metaMap[savedRowId])) {
        const nextMeta: Record<string, DynamicFieldMetaOverride> = {
          ...metaMap,
          [savedRowId]: {
            sort_order: nextSortOrder,
            placeholder: draft.placeholder.trim(),
            help_text: draft.help_text.trim(),
            is_active: draft.is_active,
            category_id: resolvedCategoryId,
          },
        };
        await persistMetaOverrides(nextMeta).catch(() => {
          // Non-fatal if platform_settings mirror fails after primary write succeeded
        });
      }

      if (savedRowId) {
        syncFieldToStore({
          id: savedRowId,
          category: cleanCat,
          category_id: resolvedCategoryId,
          name: cleanKey,
          label: cleanLabel,
          field_type: draft.field_type,
          placeholder: draft.placeholder.trim(),
          help_text: draft.help_text.trim(),
          required: draft.required,
          public_visible: draft.is_active,
          owner_editable: draft.owner_editable,
          admin_only: false,
          filterable: draft.filterable,
          is_active: draft.is_active,
          sort_order: nextSortOrder,
          options: cleanOptions,
          created_at: existing?.created_at ?? new Date().toISOString(),
        });
      }

      toast.success(
        draft.id
          ? `Updated dynamic field "${cleanLabel}".`
          : `Created dynamic field "${cleanLabel}".`
      );
      setModalOpen(false);
      setDraft(null);
      await loadFields();
      onFieldsChanged?.();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Unable to save dynamic field. Verify permissions and try again.'
      );
    } finally {
      setSavingModal(false);
    }
  };

  const handleToggleActive = async (row: DynamicFieldRow) => {
    const nextActive = !row.is_active;
    setBusyKey(`toggle:${row.id}`);
    try {
      let res = await guardWrite(
        supabase
          .from('dynamic_field_definitions')
          .update({
            is_active: nextActive,
            public_visible: nextActive,
            updated_at: new Date().toISOString(),
          })
          .eq('id', row.id)
          .select('id'),
        `Toggle "${row.label}"`
      );
      let usedFallback = false;
      if (res.error && isMissingColumnError(res.error)) {
        usedFallback = true;
        res = await guardWrite(
          supabase
            .from('dynamic_field_definitions')
            .update({ public_visible: nextActive })
            .eq('id', row.id)
            .select('id'),
          `Toggle "${row.label}"`
        );
      }
      if (res.error) throw res.error;

      if (usedFallback || metaMap[row.id]) {
        const nextMeta: Record<string, DynamicFieldMetaOverride> = {
          ...metaMap,
          [row.id]: {
            ...(metaMap[row.id] || {}),
            is_active: nextActive,
          },
        };
        await persistMetaOverrides(nextMeta).catch(() => {});
      }

      setFields((prev) =>
        prev.map((f) =>
          f.id === row.id
            ? { ...f, is_active: nextActive, public_visible: nextActive }
            : f
        )
      );
      syncFieldToStore({ ...row, is_active: nextActive, public_visible: nextActive });
      toast.success(
        `"${row.label}" is now ${nextActive ? 'active' : 'inactive'}.`
      );
      onFieldsChanged?.();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to toggle field status.'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteField = async (row: DynamicFieldRow) => {
    const ok = await confirm({
      title: `Delete field "${row.label}"?`,
      description: `Permanently removes custom field "${row.name}" from ${resolveCategoryLabel(row)}. Existing listing metadata JSON values are untouched, but the field will no longer appear in listing forms.`,
      confirmLabel: 'Delete Field',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });
    if (!ok) return;

    setBusyKey(`delete:${row.id}`);
    try {
      const { error } = await guardWrite(
        supabase
          .from('dynamic_field_definitions')
          .delete()
          .eq('id', row.id)
          .select('id'),
        `Delete "${row.label}"`
      );
      if (error) throw error;

      if (metaMap[row.id]) {
        const nextMeta = { ...metaMap };
        delete nextMeta[row.id];
        await persistMetaOverrides(nextMeta).catch(() => {});
      }

      deleteDynamicField(row.id);
      setFields((prev) => prev.filter((f) => f.id !== row.id));
      toast.success(`Deleted dynamic field "${row.label}".`);
      onFieldsChanged?.();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to delete dynamic field.'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const persistFieldOrder = useCallback(
    async (reorderedVisible: DynamicFieldRow[], previousFields: DynamicFieldRow[]) => {
      const rankById = new Map<string, number>();
      reorderedVisible.forEach((item, idx) => {
        rankById.set(item.id, (idx + 1) * 10);
      });

      const nextAll = previousFields
        .map((f) => (rankById.has(f.id) ? { ...f, sort_order: rankById.get(f.id)! } : f))
        .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));

      setFields(nextAll);
      setBusyKey('reorder');

      try {
        let missingSortColumn = false;
        for (const item of reorderedVisible) {
          const nextOrder = rankById.get(item.id)!;
          const res = await guardWrite(
            supabase
              .from('dynamic_field_definitions')
              .update({
                sort_order: nextOrder,
                updated_at: new Date().toISOString(),
              })
              .eq('id', item.id)
              .select('id'),
            `Reorder "${item.label}"`
          );
          if (res.error) {
            if (isMissingColumnError(res.error)) {
              missingSortColumn = true;
              break;
            }
            throw res.error;
          }
        }

        if (missingSortColumn) {
          const nextMeta: Record<string, DynamicFieldMetaOverride> = { ...metaMap };
          for (const item of reorderedVisible) {
            nextMeta[item.id] = {
              ...(nextMeta[item.id] || {}),
              sort_order: rankById.get(item.id)!,
            };
          }
          await persistMetaOverrides(nextMeta);
        }

        toast.success('Updated dynamic field display order.');
        onFieldsChanged?.();
      } catch (err) {
        setFields(previousFields);
        toast.error(
          err instanceof Error ? err.message : 'Failed to save field order.'
        );
      } finally {
        setBusyKey(null);
      }
    },
    [metaMap, onFieldsChanged, persistMetaOverrides]
  );

  const handleDragEnd = (event: DragEndEvent) => {
    if (!canReorder) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = visibleFields.findIndex((f) => f.id === String(active.id));
    const newIdx = visibleFields.findIndex((f) => f.id === String(over.id));
    if (oldIdx === -1 || newIdx === -1) return;
    const reordered = arrayMove(visibleFields, oldIdx, newIdx);
    void persistFieldOrder(reordered, fields);
  };

  const handleMoveField = (index: number, delta: -1 | 1) => {
    if (!canReorder) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= visibleFields.length) return;
    const reordered = arrayMove(visibleFields, index, targetIdx);
    void persistFieldOrder(reordered, fields);
  };

  return (
    <div className={compact ? 'space-y-4' : 'space-y-5'}>
      {dialog}

      {/* Top Control Bar */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          {!scopedCategory && (
            <div className="w-full sm:w-64">
              <CustomSelectModal
                label="Filter by category"
                hideLabel
                value={selectedCategoryKey}
                onChange={setSelectedCategoryKey}
                options={filterSelectOptions}
                placeholder="All Categories"
              />
            </div>
          )}

          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search fields by label, key, or type..."
              aria-label="Search dynamic fields"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadFields()}
            disabled={loading}
            aria-label="Refresh dynamic fields"
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 transition-opacity cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Add Field</span>
          </button>
        </div>
      </div>

      {/* Preview-First Field Cards */}
      {loading ? (
        <div className="space-y-2.5">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-24 rounded-2xl border border-[var(--ps-border)] dd-shimmer"
            />
          ))}
        </div>
      ) : visibleFields.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-10 text-center">
          <SlidersHorizontal className="mx-auto mb-2.5 h-7 w-7 text-[var(--ps-text-muted)]" />
          <p className="text-sm font-bold text-[var(--ps-text)]">
            {searchQuery.trim()
              ? 'No dynamic fields match your search'
              : scopedCategory
                ? `No custom fields yet for "${scopedCategory.display_name}"`
                : 'No dynamic fields configured yet'}
          </p>
          <p className="mx-auto mt-1 max-w-md text-xs text-[var(--ps-text-muted)]">
            Custom fields appear on listing creation wizards and filter drawers so owners can capture structured category attributes.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Create First Field</span>
          </button>
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={visibleFields.map((f) => f.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-2.5">
              {visibleFields.map((row, idx) => {
                const isBusy = busyKey === `toggle:${row.id}` || busyKey === `delete:${row.id}`;
                return (
                  <SortablePreviewItem
                    key={row.id}
                    id={row.id}
                    className={`rounded-2xl border transition-colors ${
                      row.is_active
                        ? 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                        : 'border-[var(--ps-border)]/65 bg-[var(--ps-bg)]/60 opacity-75'
                    }`}
                  >
                    {({ dragHandleProps, isDragging }) => (
                      <div
                        className={`flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between ${
                          isDragging ? 'rounded-2xl ring-2 ring-[var(--ps-accent)]' : ''
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          {canReorder && (
                            <div className="pt-0.5">
                              <DragHandleButton handleProps={dragHandleProps} compact />
                            </div>
                          )}

                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-sm font-bold text-[var(--ps-text)]">
                                {row.label}
                              </span>
                              <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ps-text-muted)]">
                                {row.name}
                              </span>
                              <span className="rounded-md bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                                {FIELD_TYPE_BADGE_MAP[row.field_type] || row.field_type}
                              </span>
                              {row.required && (
                                <span className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                                  Required
                                </span>
                              )}
                              {row.filterable && (
                                <span className="inline-flex items-center gap-0.5 rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                                  <Filter className="h-2.5 w-2.5" />
                                  Filterable
                                </span>
                              )}
                              {!scopedCategory && selectedCategoryKey === 'all' && (
                                <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                                  {resolveCategoryLabel(row)}
                                </span>
                              )}
                            </div>

                            {(row.placeholder || row.help_text) && (
                              <p className="truncate text-xs text-[var(--ps-text-muted)]">
                                {row.help_text || `Placeholder: ${row.placeholder}`}
                              </p>
                            )}

                            {isOptionFieldType(row.field_type) && row.options.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                {row.options.slice(0, 5).map((opt) => (
                                  <span
                                    key={opt}
                                    className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--ps-text)]"
                                  >
                                    {opt}
                                  </span>
                                ))}
                                {row.options.length > 5 && (
                                  <span className="rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                                    +{row.options.length - 5} more
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <ActiveSwitch
                            checked={row.is_active}
                            disabled={isBusy}
                            onChange={() => void handleToggleActive(row)}
                            label={`Toggle ${row.label} active`}
                          />

                          {canReorder && (
                            <MobileOrderButtons
                              canMoveUp={idx > 0 && busyKey !== 'reorder'}
                              canMoveDown={idx < visibleFields.length - 1 && busyKey !== 'reorder'}
                              onMoveUp={() => handleMoveField(idx, -1)}
                              onMoveDown={() => handleMoveField(idx, 1)}
                              itemLabel={row.label}
                            />
                          )}

                          <button
                            type="button"
                            onClick={() => openEditModal(row)}
                            disabled={isBusy}
                            aria-label={`Edit ${row.label}`}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer disabled:opacity-40"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDeleteField(row)}
                            disabled={isBusy}
                            aria-label={`Delete ${row.label}`}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-rose-500/60 hover:text-rose-600 transition-colors cursor-pointer disabled:opacity-40"
                          >
                            {busyKey === `delete:${row.id}` ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Trash2 className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </SortablePreviewItem>
                );
              })}
            </div>
          </SortableContext>
        </DndContext>
      )}

      {/* Add / Edit Dynamic Field Modal (Zero Inline Forms) */}
      <FormModal
        isOpen={modalOpen && Boolean(draft)}
        onClose={() => {
          if (!savingModal) {
            setModalOpen(false);
            setDraft(null);
          }
        }}
        title={draft?.id ? `Edit Field: ${draft.label}` : 'Add Dynamic Field'}
        subtitle="Define a structured category field rendered in listing wizards and Explore filter drawers."
        maxWidthClassName="max-w-xl"
        submitLabel={draft?.id ? 'Save Field' : 'Create Field'}
        isDirty={Boolean(draft && (draft.label.trim() || draft.name.trim()))}
        isSubmitting={savingModal}
        isValid={Object.keys(draftErrors).length === 0}
        validationSummary={Object.values(draftErrors)}
        onSubmitAttempt={() => setSubmitAttempted(true)}
        onSubmit={handleSaveModal}
      >
        {draft && (
          <div className="space-y-4">
            {/* Target Category */}
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-[var(--ps-text)]">
                Target Category *
              </label>
              <CustomSelectModal
                label="Target Category"
                hideLabel
                value={draft.category}
                onChange={(nextSlug) => {
                  const matched = categoryBySlug.get(nextSlug.toLowerCase()) || null;
                  setDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          category: nextSlug,
                          category_id: matched?.id ?? null,
                        }
                      : prev
                  );
                  setTouched((prev) => ({ ...prev, category: true }));
                }}
                options={categorySelectOptions}
                placeholder="Choose category..."
              />
              {(touched.category || submitAttempted) && draftErrors.category && (
                <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                  {draftErrors.category}
                </p>
              )}
            </div>

            {/* Label & Key */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[var(--ps-text)]">
                  Field Label *
                </label>
                <input
                  type="text"
                  value={draft.label}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDraft((prev) => {
                      if (!prev) return prev;
                      return {
                        ...prev,
                        label: val,
                        name: autoKey ? slugifyFieldKey(val) : prev.name,
                      };
                    });
                    setTouched((prev) => ({ ...prev, label: true }));
                  }}
                  onBlur={() => setTouched((prev) => ({ ...prev, label: true }))}
                  placeholder="e.g. Seating Capacity"
                  maxLength={64}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
                {(touched.label || submitAttempted) && draftErrors.label && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {draftErrors.label}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[var(--ps-text)]">
                  Field Key *
                </label>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => {
                    setAutoKey(false);
                    setDraft((prev) =>
                      prev ? { ...prev, name: e.target.value.toLowerCase() } : prev
                    );
                    setTouched((prev) => ({ ...prev, name: true }));
                  }}
                  onBlur={() => setTouched((prev) => ({ ...prev, name: true }))}
                  placeholder="seating_capacity"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
                {(touched.name || submitAttempted) && draftErrors.name && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {draftErrors.name}
                  </p>
                )}
              </div>
            </div>

            {/* Field Type */}
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-[var(--ps-text)]">
                Field Type *
              </label>
              <CustomSelectModal
                label="Field Type"
                hideLabel
                value={draft.field_type}
                onChange={(nextType) =>
                  setDraft((prev) =>
                    prev ? { ...prev, field_type: nextType as DynamicFieldUiType } : prev
                  )
                }
                options={FIELD_TYPE_OPTIONS}
                placeholder="Select input type..."
              />
            </div>

            {/* Selectable Options Builder */}
            {isOptionFieldType(draft.field_type) && (
              <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                <label className="block text-xs font-semibold text-[var(--ps-text)]">
                  Selectable Options * ({draft.options.length})
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={optionInput}
                    onChange={(e) => setOptionInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddOptionChips();
                      }
                    }}
                    placeholder="Type option(s) separated by commas..."
                    className="min-h-[44px] flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddOptionChips}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add</span>
                  </button>
                </div>

                {draft.options.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {draft.options.map((opt, idx) => (
                      <span
                        key={`${opt}-${idx}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-2.5 pr-1 py-1 text-xs font-medium text-[var(--ps-text)]"
                      >
                        <span>{opt}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveOptionChip(idx)}
                          aria-label={`Remove option ${opt}`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--ps-text-muted)] hover:bg-rose-500/15 hover:text-rose-600 cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {(touched.options || submitAttempted) && draftErrors.options && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {draftErrors.options}
                  </p>
                )}
              </div>
            )}

            {/* Placeholder & Help Text */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[var(--ps-text)]">
                  Placeholder (optional)
                </label>
                <input
                  type="text"
                  value={draft.placeholder}
                  onChange={(e) =>
                    setDraft((prev) =>
                      prev ? { ...prev, placeholder: e.target.value } : prev
                    )
                  }
                  placeholder="e.g. Enter number of seats"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[var(--ps-text)]">
                  Help Text (optional)
                </label>
                <input
                  type="text"
                  value={draft.help_text}
                  onChange={(e) =>
                    setDraft((prev) =>
                      prev ? { ...prev, help_text: e.target.value } : prev
                    )
                  }
                  placeholder="Short guidance shown under the input"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
              </div>
            </div>

            {/* Boolean Flags */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(
                [
                  {
                    key: 'required',
                    title: 'Required Field',
                    desc: 'Must be filled when publishing',
                  },
                  {
                    key: 'filterable',
                    title: 'Filterable in Explore',
                    desc: 'Expose in search & filter chips',
                  },
                  {
                    key: 'is_active',
                    title: 'Active & Visible',
                    desc: 'Show on listing forms and detail pages',
                  },
                  {
                    key: 'owner_editable',
                    title: 'Owner Editable',
                    desc: 'Listing owners can edit this value',
                  },
                ] as const
              ).map((flag) => {
                const checked = draft[flag.key];
                return (
                  <button
                    key={flag.key}
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    onClick={() =>
                      setDraft((prev) =>
                        prev ? { ...prev, [flag.key]: !prev[flag.key] } : prev
                      )
                    }
                    className={`flex min-h-[48px] items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                      checked
                        ? 'border-[var(--ps-accent)]/45 bg-[var(--ps-accent)]/8'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[var(--ps-text)]">
                        {flag.title}
                      </p>
                      <p className="text-[10px] text-[var(--ps-text-muted)]">
                        {flag.desc}
                      </p>
                    </div>
                    <span
                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                        checked
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                      }`}
                    >
                      {checked && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </FormModal>
    </div>
  );
}

/**
 * Sub-Tab 2: Dynamic Fields (`dynamic_field_definitions`)
 */
export function DynamicFieldsSubTab({
  categories,
  onFieldsChanged,
}: {
  categories: CategoryRecord[];
  onFieldsChanged?: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold tracking-tight text-[var(--ps-text)]">
            Dynamic Category Fields
          </h3>
          <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
            Configure custom attributes per category and drag to control form display order in listing creation wizards.
          </p>
        </div>
      </div>

      <DynamicFieldsWorkspaceCore
        categories={categories}
        onFieldsChanged={onFieldsChanged}
      />
    </div>
  );
}

/**
 * Reusable Slide-Over Drawer opened from any Category card's "Fields" button
 * in Sub-Tab 1 so Superadmins can inspect/edit fields without losing tree context.
 */
export function CategoryFieldsDrawer({
  category,
  categories,
  onClose,
  onFieldsChanged,
}: {
  category: CategoryRecord | null;
  categories: CategoryRecord[];
  onClose: () => void;
  onFieldsChanged?: () => void;
}) {
  const isOpen = Boolean(category);
  const pushedHistoryRef = useRef(false);

  useModalLock(isOpen);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    try {
      window.history.pushState({ ddCategoryFieldsDrawer: true }, '');
      pushedHistoryRef.current = true;
    } catch {
      pushedHistoryRef.current = false;
    }

    const handlePopState = () => {
      pushedHistoryRef.current = false;
      onClose();
    };
    window.addEventListener('popstate', handlePopState);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('popstate', handlePopState);
      if (pushedHistoryRef.current) {
        pushedHistoryRef.current = false;
        try {
          window.history.back();
        } catch {
          // ignore
        }
      }
    };
  }, [isOpen, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {category && (
        <div
          className="fixed inset-0 z-[94] flex justify-end overscroll-none"
          role="dialog"
          aria-modal="true"
          aria-label={`Dynamic fields for ${category.display_name}`}
          data-scroll-lock="true"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            onWheel={(e) => e.preventDefault()}
            className="fixed inset-0 bg-black/50 backdrop-blur-[2px] touch-none"
          />

          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 360 }}
            className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-[var(--ps-border)] bg-[var(--ps-bg)] shadow-2xl overscroll-contain"
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3.5 sm:px-5">
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)]"
                  style={{
                    backgroundColor: `${category.accent_color}18`,
                    color: category.accent_color,
                  }}
                >
                  {renderRegistryIcon(category.icon_key, 'h-5 w-5')}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="truncate text-sm font-bold text-[var(--ps-text)]">
                      {category.display_name} — Dynamic Fields
                    </h3>
                    <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                      L{category.depth}
                    </span>
                  </div>
                  <p className="truncate font-mono text-[11px] text-[var(--ps-text-muted)]">
                    /{category.slug} · root: {category.root_key}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close dynamic fields drawer"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-xs text-[var(--ps-text-muted)]">
                <Sparkles className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                <span>
                  Editing fields scoped to <strong className="text-[var(--ps-text)]">{category.display_name}</strong> without losing your place in the category tree.
                </span>
              </div>

              <DynamicFieldsWorkspaceCore
                categories={categories}
                scopedCategory={category}
                compact
                onFieldsChanged={onFieldsChanged}
              />
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
