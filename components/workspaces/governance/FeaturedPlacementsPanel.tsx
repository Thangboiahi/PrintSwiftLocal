'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DndContext,
  closestCenter,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
} from '@dnd-kit/sortable';
import {
  Calendar,
  CheckCircle2,
  Edit3,
  Loader2,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  X,
  XCircle,
} from 'lucide-react';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { FormModal } from '@/components/ui/FormModal';
import {
  DragHandleButton,
  MobileOrderButtons,
  SortablePreviewItem,
  useTouchSafeSensors,
} from '@/components/ui/SortablePreview';
import { ScrollableTabRail } from '@/components/workspaces/superadmin/ScrollableTabRail';
import { isRealHubUuid } from '@/lib/config/types';
import { useAppStatus } from '@/lib/hooks/useAppStatus';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { buildWhatsAppUrl } from '@/lib/utils/whatsapp';
import { guardWrite } from '@/lib/supabase/write-guard';
import {
  TargetingScopeSelector,
  TargetScopeBadge,
} from '@/components/workspaces/superadmin/TargetingScopeSelector';
import {
  buildTargetingDbColumns,
  extractTargetingDraft,
  validateTargetingDraft,
  type TargetScope,
} from '@/lib/targeting/matchTargetScope';

interface FeaturedSlotRow {
  id: string;
  hub_id: string;
  slot_section: string;
  entity_type: string;
  entity_id: string;
  priority: number;
  badge_label: string;
  starts_at: string;
  expires_at: string | null;
  is_active: boolean;
  target_scope?: TargetScope | string | null;
  target_hub_ids?: string[] | null;
  target_category_ids?: string[] | null;
  target_listing_ids?: string[] | null;
  target_product_ids?: string[] | null;
  entityTitle?: string;
}

interface FeaturedRequestRow {
  id: string;
  request_code: string;
  hub_id: string;
  requester_id: string;
  slot_section: string;
  entity_type: string;
  entity_id: string;
  duration_days: number;
  quoted_fee_inr: number;
  preferred_contact: 'whatsapp' | 'phone';
  contact_phone: string;
  notes: string | null;
  status: string;
  created_at: string;
  entityTitle?: string;
}

interface SearchableEntityOption {
  id: string;
  title: string;
  entityType: 'listing' | 'product' | 'vehicle';
  hubId: string;
  subtitle: string;
}

interface SlotModalDraft {
  id?: string;
  hubId?: string;
  entityKey: string;
  entityTitle?: string;
  slotSection: string;
  badgeLabel: string;
  expiryDays: string;
  isActive: boolean;
  targetScope: TargetScope;
  targetHubIds: string[];
  targetLocalityIds: string[];
  targetCategoryIds: string[];
  targetListingIds: string[];
  targetProductIds: string[];
}

export interface FeaturedPlacementsPanelProps {
  scopeHubId?: string | null;
  scopeHubName?: string;
  onNotice?: (n: { type: 'success' | 'error'; text: string }) => void;
}

const SECTION_OPTIONS: CustomSelectOption[] = [
  { value: 'featured_places', label: 'Featured Places' },
  { value: 'featured_products', label: 'Featured Products' },
  { value: 'featured_properties', label: 'Featured Properties' },
  { value: 'featured_vehicles', label: 'Featured Vehicles' },
];

function formatSectionLabel(section: string): string {
  const match = SECTION_OPTIONS.find((o) => o.value === section);
  return match ? match.label : section.replace(/_/g, ' ');
}

function normalizeSectionPriorities(rows: FeaturedSlotRow[]): FeaturedSlotRow[] {
  const grouped = new Map<string, FeaturedSlotRow[]>();
  for (const row of rows) {
    const list = grouped.get(row.slot_section) || [];
    list.push(row);
    grouped.set(row.slot_section, list);
  }
  const normalized: FeaturedSlotRow[] = [];
  for (const list of grouped.values()) {
    const sorted = [...list].sort((a, b) => a.priority - b.priority);
    sorted.forEach((item, idx) => {
      normalized.push({
        ...item,
        priority: (idx + 1) * 10,
      });
    });
  }
  return normalized;
}

function computeRemainingDays(expiresAt: string | null): string {
  if (!expiresAt) return '0';
  const diffMs = Date.parse(expiresAt) - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return '0';
  return String(Math.max(1, Math.ceil(diffMs / 86400000)));
}

export function FeaturedPlacementsPanel({
  scopeHubId = null,
  scopeHubName = 'All Hubs',
  onNotice,
}: FeaturedPlacementsPanelProps) {
  const { user } = useAuth();
  const { setStatus } = useAppStatus();
  const toastNotice = useToastNotice();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();
  const sensors = useTouchSafeSensors();

  const emitToast = useCallback(
    (type: 'success' | 'error', text: string) => {
      if (onNotice) {
        onNotice({ type, text });
      } else {
        toastNotice({ type, text });
      }
    },
    [onNotice, toastNotice]
  );

  const [subTab, setSubTab] = useState<'slots' | 'requests'>('slots');
  const [activeSectionFilter, setActiveSectionFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [slots, setSlots] = useState<FeaturedSlotRow[]>([]);
  const [draftSlots, setDraftSlots] = useState<FeaturedSlotRow[]>([]);
  const [requests, setRequests] = useState<FeaturedRequestRow[]>([]);
  const [searchableEntities, setSearchableEntities] = useState<
    SearchableEntityOption[]
  >([]);
  const [searchQuery, setSearchQuery] = useState('');

  // Modal Add / Edit State (zero inline creation form)
  const [modalOpen, setModalOpen] = useState(false);
  const [initialModalDraft, setInitialModalDraft] = useState<SlotModalDraft | null>(
    null
  );
  const [modalDraft, setModalDraft] = useState<SlotModalDraft | null>(null);
  const [modalTouched, setModalTouched] = useState<Record<string, boolean>>({});
  const [modalSubmitted, setModalSubmitted] = useState(false);
  const [isSavingSlot, setIsSavingSlot] = useState(false);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const [busySlotId, setBusySlotId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      let slotsQ = supabase
        .from('featured_slots')
        .select('*')
        .order('priority', { ascending: true })
        .order('created_at', { ascending: false });
      let reqQ = supabase
        .from('featured_requests')
        .select('*')
        .order('created_at', { ascending: false });
      let listingsQ = supabase
        .from('listings')
        .select('id, title, locality, listing_vertical, hub_id')
        .eq('lifecycle_status', 'active')
        .limit(80);
      let productsQ = supabase
        .from('marketplace_products')
        .select('id, title, hub_id, price')
        .limit(50);
      let vehiclesQ = supabase
        .from('vehicle_listings')
        .select('id, title, origin_hub_id, stand_locality')
        .eq('is_active', true)
        .limit(40);

      if (scopeHubId && isRealHubUuid(scopeHubId)) {
        slotsQ = slotsQ.eq('hub_id', scopeHubId);
        reqQ = reqQ.eq('hub_id', scopeHubId);
        listingsQ = listingsQ.eq('hub_id', scopeHubId);
        productsQ = productsQ.eq('hub_id', scopeHubId);
        vehiclesQ = vehiclesQ.eq('origin_hub_id', scopeHubId);
      }

      const [slotsRes, reqRes, listingsRes, productsRes, vehiclesRes] =
        await Promise.all([slotsQ, reqQ, listingsQ, productsQ, vehiclesQ]);

      const titleMap = new Map<string, string>();
      const entityPool: SearchableEntityOption[] = [];

      for (const l of (listingsRes.data || []) as Array<Record<string, unknown>>) {
        const id = String(l.id || '');
        const cleanTitle = String(l.title || 'Listing').replace(
          /^\[SAMPLE\]\s*/i,
          ''
        );
        titleMap.set(id, cleanTitle);
        entityPool.push({
          id,
          title: cleanTitle,
          entityType: 'listing',
          hubId: String(l.hub_id || scopeHubId || ''),
          subtitle: `${String(l.listing_vertical || 'general').replace(/_/g, ' ')} · ${String(l.locality || '')}`,
        });
      }
      for (const p of (productsRes.data || []) as Array<Record<string, unknown>>) {
        const id = String(p.id || '');
        const cleanTitle = String(p.title || 'Product').replace(
          /^\[SAMPLE\]\s*/i,
          ''
        );
        titleMap.set(id, cleanTitle);
        entityPool.push({
          id,
          title: cleanTitle,
          entityType: 'product',
          hubId: String(p.hub_id || scopeHubId || ''),
          subtitle: `Product · ₹${Number(p.price || 0).toLocaleString('en-IN')}`,
        });
      }
      for (const v of (vehiclesRes.data || []) as Array<Record<string, unknown>>) {
        const id = String(v.id || '');
        const cleanTitle = String(v.title || 'Vehicle').replace(
          /^\[SAMPLE\]\s*/i,
          ''
        );
        titleMap.set(id, cleanTitle);
        entityPool.push({
          id,
          title: cleanTitle,
          entityType: 'vehicle',
          hubId: String(v.origin_hub_id || scopeHubId || ''),
          subtitle: `Vehicle · ${String(v.stand_locality || '')}`,
        });
      }

      const mappedSlots = ((slotsRes.data || []) as FeaturedSlotRow[]).map(
        (s) => ({
          ...s,
          entityTitle: titleMap.get(s.entity_id) || s.entity_id.slice(0, 8),
        })
      );

      setSearchableEntities(entityPool);
      setSlots(mappedSlots);
      setDraftSlots(mappedSlots);
      setRequests(
        ((reqRes.data || []) as FeaturedRequestRow[]).map((r) => ({
          ...r,
          entityTitle: titleMap.get(r.entity_id) || r.entity_id.slice(0, 8),
        }))
      );
    } finally {
      setLoading(false);
    }
  }, [scopeHubId]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void loadData();
      }
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const entitySelectOptions: CustomSelectOption[] = useMemo(
    () =>
      searchableEntities.map((e) => ({
        value: `${e.entityType}:${e.id}`,
        label: e.title,
        description: e.subtitle,
      })),
    [searchableEntities]
  );

  // Open Create / Edit Modals
  const openCreateModal = () => {
    const initial: SlotModalDraft = {
      entityKey: '',
      slotSection:
        activeSectionFilter !== 'all' ? activeSectionFilter : 'featured_places',
      badgeLabel: 'Featured',
      expiryDays: '15',
      isActive: true,
      targetScope: 'all',
      targetHubIds: [],
      targetLocalityIds: [],
      targetCategoryIds: [],
      targetListingIds: [],
      targetProductIds: [],
    };
    setInitialModalDraft(initial);
    setModalDraft(initial);
    setModalTouched({});
    setModalSubmitted(false);
    setModalOpen(true);
  };

  const openEditModal = (slot: FeaturedSlotRow) => {
    const targeting = extractTargetingDraft(slot);
    const initial: SlotModalDraft = {
      id: slot.id,
      hubId: slot.hub_id,
      entityKey: `${slot.entity_type}:${slot.entity_id}`,
      entityTitle: slot.entityTitle,
      slotSection: slot.slot_section,
      badgeLabel: slot.badge_label || 'Featured',
      expiryDays: computeRemainingDays(slot.expires_at),
      isActive: slot.is_active,
      targetScope: targeting.target_scope,
      targetHubIds: targeting.target_hub_ids,
      targetLocalityIds: targeting.target_locality_ids || [],
      targetCategoryIds: targeting.target_category_ids,
      targetListingIds: targeting.target_listing_ids,
      targetProductIds: targeting.target_product_ids,
    };
    setInitialModalDraft(initial);
    setModalDraft(initial);
    setModalTouched({});
    setModalSubmitted(false);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setModalDraft(null);
    setInitialModalDraft(null);
    setModalTouched({});
    setModalSubmitted(false);
  };

  const modalValidationErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!modalDraft) return errs;
    if (!modalDraft.id && !modalDraft.entityKey) {
      errs.entity = 'Select an active listing, product, or vehicle.';
    }
    const trimmedBadge = modalDraft.badgeLabel.trim();
    if (trimmedBadge.length > 28) {
      errs.badge = 'Badge label must be 28 characters or fewer.';
    }
    if (modalDraft.expiryDays.trim() !== '') {
      const daysNum = Number(modalDraft.expiryDays);
      if (!Number.isInteger(daysNum) || daysNum < 0 || daysNum > 365) {
        errs.expiryDays = 'Duration must be a whole number between 0 and 365.';
      }
    }
    const targetingErr = validateTargetingDraft({
      target_scope: modalDraft.targetScope,
      target_hub_ids: modalDraft.targetHubIds,
      target_locality_ids: modalDraft.targetLocalityIds,
      target_category_ids: modalDraft.targetCategoryIds,
      target_listing_ids: modalDraft.targetListingIds,
      target_product_ids: modalDraft.targetProductIds,
    });
    if (targetingErr) {
      errs.targeting = targetingErr;
    }
    return errs;
  }, [modalDraft]);

  const isModalDirty = useMemo(() => {
    if (!modalDraft || !initialModalDraft) return false;
    return JSON.stringify(modalDraft) !== JSON.stringify(initialModalDraft);
  }, [modalDraft, initialModalDraft]);

  const markModalTouched = (field: string) =>
    setModalTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));

  const showModalFieldError = (field: string) =>
    Boolean((modalTouched[field] || modalSubmitted) && modalValidationErrors[field]);

  const pendingOrderChanges = useMemo(() => {
    const dbById = new Map(slots.map((s) => [s.id, s]));
    return draftSlots.filter((draft) => {
      const orig = dbById.get(draft.id);
      return orig && orig.priority !== draft.priority;
    });
  }, [draftSlots, slots]);

  const reorderSection = useCallback(
    (sectionKey: string, orderedIds: string[]) => {
      const rankMap = new Map(orderedIds.map((id, idx) => [id, (idx + 1) * 10]));
      setDraftSlots((prev) =>
        prev.map((row) =>
          row.slot_section === sectionKey && rankMap.has(row.id)
            ? { ...row, priority: rankMap.get(row.id)! }
            : row
        )
      );
    },
    []
  );

  const handleSectionDragEnd = useCallback(
    (sectionKey: string, sectionRows: FeaturedSlotRow[], event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const oldIndex = sectionRows.findIndex((r) => r.id === String(active.id));
      const newIndex = sectionRows.findIndex((r) => r.id === String(over.id));
      if (oldIndex < 0 || newIndex < 0) return;
      const reordered = arrayMove(sectionRows, oldIndex, newIndex);
      reorderSection(
        sectionKey,
        reordered.map((r) => r.id)
      );
    },
    [reorderSection]
  );

  const handleMoveCard = useCallback(
    (
      sectionKey: string,
      sectionRows: FeaturedSlotRow[],
      index: number,
      delta: -1 | 1
    ) => {
      const targetIndex = index + delta;
      if (targetIndex < 0 || targetIndex >= sectionRows.length) return;
      const reordered = arrayMove(sectionRows, index, targetIndex);
      reorderSection(
        sectionKey,
        reordered.map((r) => r.id)
      );
    },
    [reorderSection]
  );

  const handleSaveOrder = async () => {
    if (pendingOrderChanges.length === 0) return;

    const impactedSections = Array.from(
      new Set(
        pendingOrderChanges.map((row) => formatSectionLabel(row.slot_section))
      )
    );

    const ok = await confirm({
      title: 'Save Featured Display Sequence?',
      description:
        'This updates the live display order of featured spotlight cards on the hub homepage.',
      impactSummary: [
        `${pendingOrderChanges.length} featured slot${pendingOrderChanges.length === 1 ? '' : 's'} reordered`,
        `Sections: ${impactedSections.join(', ')}`,
      ],
      confirmLabel: 'Save Sequence',
      variant: 'info',
    });
    if (!ok) return;

    setIsSavingOrder(true);
    setStatus('saving', 'Saving featured display sequence…');
    try {
      const normalizedAll = normalizeSectionPriorities(draftSlots);
      const changedRows = normalizedAll.filter((row) => {
        const orig = slots.find((s) => s.id === row.id);
        return orig && orig.priority !== row.priority;
      });

      const results = await Promise.all(
        changedRows.map((row) =>
          guardWrite(
            supabase
              .from('featured_slots')
              .update({ priority: row.priority })
              .eq('id', row.id)
              .select(),
            'Featured slots'
          )
        )
      );
      const firstError = results.find((r) => r.error)?.error;
      if (firstError) throw new Error(firstError.message);

      setStatus('success', 'Featured display sequence saved.');
      emitToast(
        'success',
        `Updated display sequence for ${changedRows.length} featured slot${changedRows.length === 1 ? '' : 's'}.`
      );
      await loadData();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to save featured sequence.';
      setStatus('error', msg);
      emitToast('error', msg);
    } finally {
      setIsSavingOrder(false);
    }
  };

  const handleSubmitSlotModal = async () => {
    if (!modalDraft) return;
    setIsSavingSlot(true);
    setStatus('saving', modalDraft.id ? 'Updating featured slot…' : 'Publishing featured slot…');
    try {
      const daysNum = Number.parseInt(modalDraft.expiryDays, 10);
      const expiresAt =
        Number.isFinite(daysNum) && daysNum > 0
          ? new Date(Date.now() + daysNum * 86400000).toISOString()
          : null;

      const targetingCols = buildTargetingDbColumns(
        {
          target_scope: modalDraft.targetScope,
          target_hub_ids: modalDraft.targetHubIds,
          target_locality_ids: modalDraft.targetLocalityIds,
          target_category_ids: modalDraft.targetCategoryIds,
          target_listing_ids: modalDraft.targetListingIds,
          target_product_ids: modalDraft.targetProductIds,
        },
        { includeIsGlobal: false }
      );

      if (modalDraft.id) {
        const updatePayload: Record<string, unknown> = {
          slot_section: modalDraft.slotSection,
          badge_label: modalDraft.badgeLabel.trim() || 'Featured',
          expires_at: expiresAt,
          is_active: modalDraft.isActive,
          ...targetingCols,
        };
        let { error } = await guardWrite(
          supabase
            .from('featured_slots')
            .update(updatePayload)
            .eq('id', modalDraft.id)
            .select(),
          'Featured slots'
        );
        if (
          error &&
          /(target_scope|target_hub_ids|target_locality_ids|target_category_ids|target_listing_ids|target_product_ids)/i.test(
            error.message
          )
        ) {
          delete updatePayload.target_scope;
          delete updatePayload.target_hub_ids;
          delete updatePayload.target_locality_ids;
          delete updatePayload.target_category_ids;
          delete updatePayload.target_listing_ids;
          delete updatePayload.target_product_ids;
          const retry = await guardWrite(
            supabase
              .from('featured_slots')
              .update(updatePayload)
              .eq('id', modalDraft.id)
              .select(),
            'Featured slots'
          );
          error = retry.error;
        }
        if (error) throw new Error(error.message);
        setStatus('success', 'Featured slot updated.');
        emitToast(
          'success',
          `Updated featured slot "${modalDraft.entityTitle || 'Item'}" in ${formatSectionLabel(modalDraft.slotSection)}.`
        );
      } else {
        const picked = searchableEntities.find(
          (item) => `${item.entityType}:${item.id}` === modalDraft.entityKey
        );
        if (!picked) {
          throw new Error('Select an entity to feature first.');
        }
        const targetHubId = scopeHubId || picked.hubId;
        if (!targetHubId) {
          throw new Error('Target hub is required.');
        }

        const existingSectionRows = draftSlots.filter(
          (s) => s.slot_section === modalDraft.slotSection
        );
        const nextPriority =
          existingSectionRows.length > 0
            ? Math.max(...existingSectionRows.map((s) => s.priority)) + 10
            : 10;

        const upsertPayload: Record<string, unknown> = {
          hub_id: targetHubId,
          slot_section: modalDraft.slotSection,
          entity_type: picked.entityType,
          entity_id: picked.id,
          linked_entity_type:
            picked.entityType === 'product'
              ? 'product'
              : 'listing',
          linked_listing_id: picked.entityType === 'listing' ? picked.id : null,
          linked_product_id: picked.entityType === 'product' ? picked.id : null,
          priority: nextPriority,
          badge_label: modalDraft.badgeLabel.trim() || 'Featured',
          starts_at: new Date().toISOString(),
          expires_at: expiresAt,
          is_active: modalDraft.isActive,
          set_by: user?.id || null,
          ...targetingCols,
        };

        let { error } = await guardWrite(
          supabase
            .from('featured_slots')
            .upsert(upsertPayload, {
              onConflict: 'hub_id,slot_section,entity_type,entity_id',
            })
            .select(),
          'Featured slots'
        );
        if (
          error &&
          /(target_scope|target_hub_ids|target_locality_ids|target_category_ids|target_listing_ids|target_product_ids|linked_entity_type|linked_listing_id|linked_product_id)/i.test(
            error.message
          )
        ) {
          delete upsertPayload.target_scope;
          delete upsertPayload.target_hub_ids;
          delete upsertPayload.target_locality_ids;
          delete upsertPayload.target_category_ids;
          delete upsertPayload.target_listing_ids;
          delete upsertPayload.target_product_ids;
          delete upsertPayload.linked_entity_type;
          delete upsertPayload.linked_listing_id;
          delete upsertPayload.linked_product_id;
          const retry = await guardWrite(
            supabase
              .from('featured_slots')
              .upsert(upsertPayload, {
                onConflict: 'hub_id,slot_section,entity_type,entity_id',
              })
              .select(),
            'Featured slots'
          );
          error = retry.error;
        }
        if (error) throw new Error(error.message);
        setStatus('success', `Featured "${picked.title}" on homepage.`);
        emitToast(
          'success',
          `Featured "${picked.title}" in ${formatSectionLabel(modalDraft.slotSection)}.`
        );
      }

      closeModal();
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save slot.';
      setStatus('error', msg);
      emitToast('error', msg);
    } finally {
      setIsSavingSlot(false);
    }
  };

  const handleToggleSlotActive = async (slot: FeaturedSlotRow) => {
    const nextActive = !slot.is_active;
    setBusySlotId(slot.id);
    setDraftSlots((prev) =>
      prev.map((s) => (s.id === slot.id ? { ...s, is_active: nextActive } : s))
    );
    try {
      const { error } = await guardWrite(
        supabase
          .from('featured_slots')
          .update({ is_active: nextActive })
          .eq('id', slot.id)
          .select(),
        'Featured slots'
      );
      if (error) throw new Error(error.message);
      setSlots((prev) =>
        prev.map((s) => (s.id === slot.id ? { ...s, is_active: nextActive } : s))
      );
      emitToast(
        'success',
        nextActive
          ? `Activated "${slot.entityTitle}" featured slot.`
          : `Paused "${slot.entityTitle}" featured slot.`
      );
    } catch (err) {
      setDraftSlots((prev) =>
        prev.map((s) => (s.id === slot.id ? { ...s, is_active: slot.is_active } : s))
      );
      emitToast(
        'error',
        err instanceof Error ? err.message : 'Failed to update slot status.'
      );
    } finally {
      setBusySlotId(null);
    }
  };

  const handleRemoveSlot = async (slot: FeaturedSlotRow) => {
    const ok = await confirm({
      title: `Remove "${slot.entityTitle}" from Homepage Featured?`,
      description:
        'This immediately removes the featured spotlight from the hub homepage.',
      confirmLabel: 'Remove Slot',
      variant: 'danger',
    });
    if (!ok) return;
    setStatus('saving', 'Removing featured slot…');
    setBusySlotId(slot.id);
    try {
      const { error } = await guardWrite(
        supabase.from('featured_slots').delete().eq('id', slot.id).select(),
        'Featured slots'
      );
      if (error) throw new Error(error.message);
      setStatus('success', 'Featured slot removed.');
      emitToast('success', `Removed "${slot.entityTitle}" from featured slots.`);
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to remove slot.';
      setStatus('error', msg);
      emitToast('error', msg);
    } finally {
      setBusySlotId(null);
    }
  };

  const handleApproveRequest = async (reqRow: FeaturedRequestRow) => {
    const ok = await confirm({
      title: `Approve & Feature "${reqRow.entityTitle}"?`,
      description: `Publishes immediately to ${formatSectionLabel(reqRow.slot_section)} for ${reqRow.duration_days} days and notifies the merchant.`,
      impactSummary: [
        `Request: ${reqRow.request_code}`,
        `Duration: ${reqRow.duration_days} days`,
      ],
      confirmLabel: 'Approve & Feature Now',
      variant: 'info',
    });
    if (!ok) return;
    setStatus('saving', 'Approving featured request…');
    try {
      const expiryDate = new Date();
      expiryDate.setDate(
        expiryDate.getDate() + Math.max(1, reqRow.duration_days)
      );
      const expiresAt = expiryDate.toISOString();

      const existingSectionRows = draftSlots.filter(
        (s) => s.slot_section === reqRow.slot_section
      );
      const nextPriority =
        existingSectionRows.length > 0
          ? Math.max(...existingSectionRows.map((s) => s.priority)) + 10
          : 10;

      const { error: slotErr } = await guardWrite(
        supabase
          .from('featured_slots')
          .upsert(
            {
              hub_id: reqRow.hub_id,
              slot_section: reqRow.slot_section,
              entity_type: reqRow.entity_type,
              entity_id: reqRow.entity_id,
              priority: nextPriority,
              badge_label: 'Featured',
              starts_at: new Date().toISOString(),
              expires_at: expiresAt,
              is_active: true,
              set_by: user?.id || null,
            },
            { onConflict: 'hub_id,slot_section,entity_type,entity_id' }
          )
          .select(),
        'Featured slots'
      );
      if (slotErr) throw new Error(slotErr.message);

      const { error: reqErr } = await guardWrite(
        supabase
          .from('featured_requests')
          .update({
            status: 'approved',
            reviewer_id: user?.id || null,
            reviewer_notes: `Approved & featured for ${reqRow.duration_days} days.`,
          })
          .eq('id', reqRow.id)
          .select(),
        'Featured requests'
      );
      if (reqErr) throw new Error(reqErr.message);

      await supabase.rpc('emit_notification', {
        p_user_id: reqRow.requester_id,
        p_title: 'Homepage Featured Placement Live!',
        p_message: `Your featured request (${reqRow.request_code}) for "${reqRow.entityTitle}" is now live for ${reqRow.duration_days} days.`,
        p_type: 'featured_approved',
        p_action_url: '/',
        p_metadata: {
          featured_request_id: reqRow.id,
          request_code: reqRow.request_code,
        },
      });

      setStatus('success', `${reqRow.request_code} approved & live!`);
      emitToast(
        'success',
        `${reqRow.request_code} approved & featured on homepage.`
      );
      await loadData();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to approve request.';
      setStatus('error', msg);
      emitToast('error', msg);
    }
  };

  const handleRejectDeleteRequest = async (reqRow: FeaturedRequestRow) => {
    const ok = await confirm({
      title: `Reject & Delete Request ${reqRow.request_code}?`,
      description:
        'The merchant will be notified and this rejected featured request will be permanently deleted.',
      confirmLabel: 'Reject & Delete',
      variant: 'danger',
    });
    if (!ok) return;
    setStatus('saving', 'Rejecting & deleting request…');
    try {
      await supabase.rpc('emit_notification', {
        p_user_id: reqRow.requester_id,
        p_title: 'Featured Placement Request Not Approved',
        p_message: `Your featured request (${reqRow.request_code}) for "${reqRow.entityTitle}" was not approved at this time. Contact your local Hub Manager for details.`,
        p_type: 'featured_rejected',
        p_action_url: '/workspace',
        p_metadata: {
          featured_request_id: reqRow.id,
          request_code: reqRow.request_code,
        },
      });

      const { error } = await guardWrite(
        supabase
          .from('featured_requests')
          .delete()
          .eq('id', reqRow.id)
          .select(),
        'Featured requests'
      );
      if (error) throw new Error(error.message);

      setStatus('success', `${reqRow.request_code} rejected & deleted.`);
      emitToast('success', `${reqRow.request_code} rejected & removed.`);
      await loadData();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to reject request.';
      setStatus('error', msg);
      emitToast('error', msg);
    }
  };

  const isFiltering = Boolean(searchQuery.trim());

  const groupedSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sectionKeys =
      activeSectionFilter === 'all'
        ? SECTION_OPTIONS.map((o) => o.value)
        : [activeSectionFilter];

    const extraKeys = Array.from(
      new Set(draftSlots.map((s) => s.slot_section))
    ).filter(
      (k) =>
        !SECTION_OPTIONS.some((o) => o.value === k) &&
        (activeSectionFilter === 'all' || activeSectionFilter === k)
    );

    const allKeys = [...sectionKeys, ...extraKeys];

    return allKeys
      .map((sectionKey) => {
        const rows = draftSlots
          .filter((s) => s.slot_section === sectionKey)
          .filter((s) =>
            !q
              ? true
              : (s.entityTitle || '').toLowerCase().includes(q) ||
                s.badge_label.toLowerCase().includes(q) ||
                s.entity_type.toLowerCase().includes(q)
          )
          .sort((a, b) => a.priority - b.priority);
        return {
          sectionKey,
          label: formatSectionLabel(sectionKey),
          rows,
        };
      })
      .filter((group) => group.rows.length > 0 || activeSectionFilter !== 'all');
  }, [activeSectionFilter, draftSlots, searchQuery]);

  const totalFilteredSlots = useMemo(
    () => groupedSections.reduce((acc, g) => acc + g.rows.length, 0),
    [groupedSections]
  );

  const pendingReqCount = requests.filter(
    (r) => r.status === 'submitted' || r.status === 'under_review'
  ).length;

  const pickedPreviewEntity = useMemo(() => {
    if (!modalDraft) return null;
    return (
      searchableEntities.find(
        (e) => `${e.entityType}:${e.id}` === modalDraft.entityKey
      ) || null
    );
  }, [modalDraft, searchableEntities]);

  return (
    <div
      data-testid="featured-placements-panel"
      className="space-y-4 pb-20 text-xs text-[var(--ps-text)]"
    >
      {confirmDialog}

      {/* Header + Sub-Tab Rail + Primary Add CTA */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5 shadow-2xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[var(--ps-text)] truncate">
                Featured Slots ({scopeHubName})
              </h3>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Drag preview cards to arrange spotlight sequence, toggle visibility, and review merchant requests.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Reload</span>
            </button>
            <button
              type="button"
              data-testid="add-featured-slot-btn"
              onClick={openCreateModal}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 cursor-pointer"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Featured Slot</span>
            </button>
          </div>
        </div>

        <ScrollableTabRail
          ariaLabel="Featured placements views"
          activeId={subTab}
          onSelect={setSubTab}
          items={[
            {
              id: 'slots',
              label: 'Live Featured Slots',
              badge: draftSlots.length,
            },
            {
              id: 'requests',
              label: 'Merchant Requests',
              badge: pendingReqCount > 0 ? `${pendingReqCount} new` : requests.length,
            },
          ]}
        />
      </div>

      {/* LIVE FEATURED SLOTS TAB */}
      {subTab === 'slots' && (
        <div className="space-y-4">
          {/* Search + Section Filter Rail */}
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-3">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 max-w-md">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search featured listings, products, vehicles, or badges…"
                  className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-9 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                Showing {totalFilteredSlots} slot{totalFilteredSlots === 1 ? '' : 's'}
              </span>
            </div>

            <ScrollableTabRail
              ariaLabel="Featured slot sections"
              variant="subtle"
              activeId={activeSectionFilter}
              onSelect={setActiveSectionFilter}
              items={[
                { id: 'all', label: 'All Sections', badge: draftSlots.length },
                ...SECTION_OPTIONS.map((opt) => ({
                  id: opt.value,
                  label: opt.label,
                  badge: draftSlots.filter((s) => s.slot_section === opt.value)
                    .length,
                })),
              ]}
            />
          </div>

          {loading ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-36 rounded-2xl dd-shimmer" />
              ))}
            </div>
          ) : groupedSections.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2.5">
              <p className="text-xs font-semibold text-[var(--ps-text-muted)]">
                {isFiltering
                  ? 'No featured slots match your search.'
                  : 'No active homepage featured slots yet.'}
              </p>
              {!isFiltering && (
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>Add First Featured Slot</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {groupedSections.map((group) => (
                <section
                  key={group.sectionKey}
                  className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-bold text-[var(--ps-text)]">
                        {group.label}
                      </h4>
                      <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                        {group.rows.length}
                      </span>
                    </div>
                  </div>

                  {group.rows.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-5 text-center text-xs text-[var(--ps-text-muted)]">
                      No featured items in {group.label} yet.
                    </div>
                  ) : (
                    <DndContext
                      sensors={sensors}
                      collisionDetection={closestCenter}
                      onDragEnd={(event) =>
                        handleSectionDragEnd(group.sectionKey, group.rows, event)
                      }
                    >
                      <SortableContext
                        items={group.rows.map((r) => r.id)}
                        strategy={rectSortingStrategy}
                      >
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {group.rows.map((slot, idx) => {
                            const isExpired =
                              Boolean(slot.expires_at) &&
                              Date.parse(slot.expires_at!) <= Date.now();
                            const isBusy = busySlotId === slot.id;
                            return (
                              <SortablePreviewItem
                                key={slot.id}
                                id={slot.id}
                                disabled={isFiltering}
                                dragLabel={`Reorder ${slot.entityTitle || 'slot'}`}
                              >
                                {({ dragHandleProps }) => (
                                  <div
                                    className={`flex h-full flex-col justify-between gap-3 rounded-2xl border p-3.5 transition-colors ${
                                      slot.is_active && !isExpired
                                        ? 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                                        : 'border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)]/55 opacity-70'
                                    }`}
                                  >
                                    <div className="space-y-2">
                                      <div className="flex items-start justify-between gap-2">
                                        <div className="flex items-center gap-2 min-w-0">
                                          {!isFiltering && (
                                            <DragHandleButton
                                              handleProps={dragHandleProps}
                                              compact
                                            />
                                          )}
                                          <span className="inline-flex h-7 min-w-[28px] shrink-0 items-center justify-center rounded-lg bg-[var(--ps-accent)]/12 px-1.5 font-mono text-[11px] font-extrabold text-[var(--ps-accent)]">
                                            #{idx + 1}
                                          </span>
                                          <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold text-amber-800 dark:text-amber-300 truncate">
                                            {slot.badge_label || 'Featured'}
                                          </span>
                                        </div>
                                        <span
                                          className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                                            isExpired
                                              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                              : slot.is_active
                                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                                : 'border border-[var(--ps-border)] text-[var(--ps-text-muted)]'
                                          }`}
                                        >
                                          {isExpired
                                            ? 'Expired'
                                            : slot.is_active
                                              ? 'Active'
                                              : 'Paused'}
                                        </span>
                                      </div>

                                      <div className="min-w-0">
                                        <p className="text-sm font-bold text-[var(--ps-text)] truncate">
                                          {slot.entityTitle || slot.entity_id}
                                        </p>
                                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[10.5px] text-[var(--ps-text-muted)]">
                                          <span className="capitalize rounded bg-[var(--ps-surface)] px-1.5 py-0.5 font-semibold border border-[var(--ps-border)]">
                                            {slot.entity_type}
                                          </span>
                                          <span className="inline-flex items-center gap-1">
                                            <Calendar className="h-3 w-3" aria-hidden="true" />
                                            {slot.expires_at
                                              ? `Ends ${new Date(
                                                  slot.expires_at
                                                ).toLocaleDateString('en-IN')}`
                                              : 'Permanent'}
                                          </span>
                                          <TargetScopeBadge record={slot} />
                                        </div>
                                      </div>
                                    </div>

                                    <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--ps-border)]/70 pt-2.5">
                                      <div className="flex items-center gap-1.5">
                                        {!isFiltering && (
                                          <MobileOrderButtons
                                            canMoveUp={idx > 0}
                                            canMoveDown={idx < group.rows.length - 1}
                                            onMoveUp={() =>
                                              handleMoveCard(
                                                group.sectionKey,
                                                group.rows,
                                                idx,
                                                -1
                                              )
                                            }
                                            onMoveDown={() =>
                                              handleMoveCard(
                                                group.sectionKey,
                                                group.rows,
                                                idx,
                                                1
                                              )
                                            }
                                            itemLabel={slot.entityTitle || 'slot'}
                                          />
                                        )}
                                        <button
                                          type="button"
                                          role="switch"
                                          aria-checked={slot.is_active}
                                          disabled={isBusy}
                                          onClick={() => void handleToggleSlotActive(slot)}
                                          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-2.5 text-[11px] font-bold transition cursor-pointer ${
                                            slot.is_active
                                              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                          }`}
                                        >
                                          <span
                                            className={`h-2 w-2 rounded-full ${
                                              slot.is_active
                                                ? 'bg-emerald-500'
                                                : 'bg-slate-400'
                                            }`}
                                          />
                                          <span>{slot.is_active ? 'On' : 'Off'}</span>
                                        </button>
                                      </div>

                                      <div className="flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => openEditModal(slot)}
                                          aria-label={`Edit ${slot.entityTitle || 'slot'}`}
                                          className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
                                        >
                                          <Edit3 className="h-4 w-4" aria-hidden="true" />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => void handleRemoveSlot(slot)}
                                          aria-label={`Remove ${slot.entityTitle || 'slot'}`}
                                          className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:border-rose-500/50 hover:text-rose-600 cursor-pointer"
                                        >
                                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                                        </button>
                                      </div>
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
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MERCHANT FEATURED REQUESTS TAB */}
      {subTab === 'requests' && (
        <div className="space-y-3">
          {loading ? (
            <div className="space-y-2.5" aria-busy="true">
              {[1, 2].map((i) => (
                <div key={i} className="h-28 rounded-2xl dd-shimmer" />
              ))}
            </div>
          ) : requests.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center text-xs text-[var(--ps-text-muted)]">
              No merchant &ldquo;Get Featured&rdquo; requests submitted yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {requests.map((reqRow) => {
                const isPending =
                  reqRow.status === 'submitted' || reqRow.status === 'under_review';
                return (
                  <div
                    key={reqRow.id}
                    className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-[var(--ps-bg)] border border-[var(--ps-border)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--ps-text)]">
                          {reqRow.request_code}
                        </span>
                        <span className="rounded-md bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                          {formatSectionLabel(reqRow.slot_section)}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                            reqRow.status === 'approved'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : reqRow.status === 'rejected'
                                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {reqRow.status.replace(/_/g, ' ')}
                        </span>
                      </div>

                      <p className="text-sm font-bold text-[var(--ps-text)] truncate">
                        {reqRow.entityTitle || reqRow.entity_id}
                      </p>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--ps-text-muted)]">
                        <span>{reqRow.duration_days} Days</span>
                        <span className="font-bold text-[var(--ps-text)]">
                          ₹{Number(reqRow.quoted_fee_inr || 0).toLocaleString('en-IN')}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          {reqRow.preferred_contact === 'whatsapp' ? (
                            <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Phone className="h-3.5 w-3.5" />
                          )}
                          {reqRow.contact_phone}
                        </span>
                      </div>

                      {reqRow.notes && (
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Note: {reqRow.notes}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {reqRow.contact_phone && (
                        <a
                          href={buildWhatsAppUrl(
                            reqRow.contact_phone,
                            `Hi! Following up on your DD oodle featured placement request ${reqRow.request_code} for "${reqRow.entityTitle}".`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                        >
                          <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                          <span>WhatsApp</span>
                        </a>
                      )}
                      {isPending && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleApproveRequest(reqRow)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-500 cursor-pointer"
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            <span>Approve &amp; Feature</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRejectDeleteRequest(reqRow)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                          >
                            <XCircle className="h-4 w-4" />
                            <span>Reject</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* STICKY SEQUENCE SAVE BAR */}
      {pendingOrderChanges.length > 0 && (
        <div
          role="region"
          aria-label="Unsaved featured slot sequence changes"
          className="fixed bottom-4 left-4 right-4 z-[80] mx-auto max-w-3xl rounded-2xl border border-[var(--ps-accent)]/45 bg-[var(--ps-surface)]/95 p-3 shadow-2xl backdrop-blur-md sm:px-4"
        >
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-bold text-[var(--ps-text)]">
                Unsaved Featured Order ({pendingOrderChanges.length})
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Save Sequence to publish your drag-and-drop spotlight order live.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isSavingOrder}
                onClick={() => setDraftSlots(slots)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span>Discard</span>
              </button>
              <button
                type="button"
                disabled={isSavingOrder}
                onClick={() => void handleSaveOrder()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                {isSavingOrder ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                <span>Save Sequence</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT FEATURED SLOT MODAL (useModalLock-protected via FormModal) */}
      {modalOpen && modalDraft && (
        <FormModal
          isOpen={modalOpen}
          title={modalDraft.id ? 'Edit Featured Slot' : 'Add Featured Slot'}
          subtitle="Pin an active listing, marketplace product, or vehicle into a homepage spotlight section."
          hints={[
            'Drag cards in the grid after publishing to fine-tune spotlight display position.',
            'Leave duration at 0 (or blank) for a permanent featured placement until manually removed.',
          ]}
          isDirty={isModalDirty}
          isValid={Object.keys(modalValidationErrors).length === 0}
          validationSummary={Object.values(modalValidationErrors)}
          onSubmitAttempt={() => setModalSubmitted(true)}
          submitLabel={modalDraft.id ? 'Save Slot Changes' : 'Publish Featured Slot'}
          confirmSubmitTitle={
            modalDraft.id
              ? `Update "${modalDraft.entityTitle || 'Featured Slot'}"?`
              : `Feature "${pickedPreviewEntity?.title || 'Selected Entity'}" on Homepage?`
          }
          confirmSubmitDescription="Writes to public.featured_slots and updates the homepage spotlight immediately."
          successToastMessage={false}
          isSubmitting={isSavingSlot}
          onSubmit={handleSubmitSlotModal}
          onClose={closeModal}
        >
          <div className="space-y-4">
            {/* Live Spotlight Preview */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1.5">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                Spotlight Card Preview
              </span>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold text-amber-800 dark:text-amber-300">
                      {modalDraft.badgeLabel.trim() || 'Featured'}
                    </span>
                    <span className="text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                      {formatSectionLabel(modalDraft.slotSection)}
                    </span>
                    <TargetScopeBadge
                      record={{
                        target_scope: modalDraft.targetScope,
                        target_hub_ids: modalDraft.targetHubIds,
                        target_category_ids: modalDraft.targetCategoryIds,
                        target_listing_ids: modalDraft.targetListingIds,
                        target_product_ids: modalDraft.targetProductIds,
                      }}
                    />
                  </div>
                  <p className="mt-1 text-sm font-bold text-[var(--ps-text)] truncate">
                    {modalDraft.id
                      ? modalDraft.entityTitle || 'Featured Item'
                      : pickedPreviewEntity?.title || 'Select an entity below…'}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                    modalDraft.isActive
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'border border-[var(--ps-border)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {modalDraft.isActive ? 'Active' : 'Paused'}
                </span>
              </div>
            </div>

            {/* Entity Selector */}
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                Listing / Product / Vehicle *
              </label>
              {modalDraft.id ? (
                <div className="flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] opacity-80">
                  {modalDraft.entityTitle || modalDraft.entityKey}
                </div>
              ) : (
                <>
                  <CustomSelectModal
                    label="Select Entity to Feature"
                    hideLabel
                    value={modalDraft.entityKey}
                    onChange={(val) => {
                      markModalTouched('entity');
                      setModalDraft({ ...modalDraft, entityKey: val });
                    }}
                    options={entitySelectOptions}
                    placeholder={
                      entitySelectOptions.length === 0
                        ? 'No active listings, products, or vehicles available'
                        : 'Choose active listing, product, or vehicle…'
                    }
                  />
                  {showModalFieldError('entity') && (
                    <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                      {modalValidationErrors.entity}
                    </p>
                  )}
                </>
              )}
            </div>

            {/* Section + Badge */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Homepage Section *
                </label>
                <CustomSelectModal
                  label="Homepage Spotlight Section"
                  hideLabel
                  value={modalDraft.slotSection}
                  onChange={(val) =>
                    setModalDraft({ ...modalDraft, slotSection: val })
                  }
                  options={SECTION_OPTIONS}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Badge Label
                </label>
                <input
                  type="text"
                  maxLength={28}
                  value={modalDraft.badgeLabel}
                  onBlur={() => markModalTouched('badge')}
                  onChange={(e) => {
                    markModalTouched('badge');
                    setModalDraft({ ...modalDraft, badgeLabel: e.target.value });
                  }}
                  placeholder="Featured"
                  className={`min-h-[44px] w-full rounded-xl border bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:outline-none ${
                    showModalFieldError('badge')
                      ? 'border-rose-500'
                      : 'border-[var(--ps-border)] focus:border-[var(--ps-accent)]'
                  }`}
                />
                {showModalFieldError('badge') && (
                  <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                    {modalValidationErrors.badge}
                  </p>
                )}
              </div>
            </div>

            {/* Duration Window + Presets */}
            <div className="space-y-2">
              <label className="block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                Duration Window (Days — 0 = Permanent)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={modalDraft.expiryDays}
                  onBlur={() => markModalTouched('expiryDays')}
                  onChange={(e) => {
                    markModalTouched('expiryDays');
                    setModalDraft({ ...modalDraft, expiryDays: e.target.value });
                  }}
                  className={`min-h-[44px] w-28 rounded-xl border bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] focus:outline-none ${
                    showModalFieldError('expiryDays')
                      ? 'border-rose-500'
                      : 'border-[var(--ps-border)] focus:border-[var(--ps-accent)]'
                  }`}
                />
                {[
                  { label: '7d', val: '7' },
                  { label: '15d', val: '15' },
                  { label: '30d', val: '30' },
                  { label: 'Permanent', val: '0' },
                ].map((preset) => (
                  <button
                    key={preset.val}
                    type="button"
                    onClick={() => {
                      markModalTouched('expiryDays');
                      setModalDraft({ ...modalDraft, expiryDays: preset.val });
                    }}
                    className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition cursor-pointer ${
                      modalDraft.expiryDays === preset.val
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              {showModalFieldError('expiryDays') && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400">
                  {modalValidationErrors.expiryDays}
                </p>
              )}
            </div>

            {/* Entity-Level Targeting Scope */}
            <TargetingScopeSelector
              entityLabel="featured slot"
              testIdPrefix="featured-targeting"
              value={{
                target_scope: modalDraft.targetScope,
                target_hub_ids: modalDraft.targetHubIds,
                target_locality_ids: modalDraft.targetLocalityIds,
                target_category_ids: modalDraft.targetCategoryIds,
                target_listing_ids: modalDraft.targetListingIds,
                target_product_ids: modalDraft.targetProductIds,
              }}
              onChange={(nextTarget) => {
                markModalTouched('targeting');
                setModalDraft({
                  ...modalDraft,
                  targetScope: nextTarget.target_scope,
                  targetHubIds: nextTarget.target_hub_ids,
                  targetLocalityIds:
                    nextTarget.target_locality_ids ?? modalDraft.targetLocalityIds,
                  targetCategoryIds: nextTarget.target_category_ids,
                  targetListingIds: nextTarget.target_listing_ids,
                  targetProductIds: nextTarget.target_product_ids,
                });
              }}
              error={
                showModalFieldError('targeting')
                  ? modalValidationErrors.targeting
                  : undefined
              }
            />

            {/* Active Toggle */}
            <label className="flex min-h-[44px] items-center gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] cursor-pointer">
              <input
                type="checkbox"
                checked={modalDraft.isActive}
                onChange={(e) =>
                  setModalDraft({ ...modalDraft, isActive: e.target.checked })
                }
                className="h-4 w-4 rounded accent-[var(--ps-accent)]"
              />
              <span>Active on live homepage</span>
            </label>
          </div>
        </FormModal>
      )}
    </div>
  );
}

export default FeaturedPlacementsPanel;
