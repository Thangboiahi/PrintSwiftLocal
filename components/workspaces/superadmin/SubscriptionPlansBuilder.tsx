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
  Archive,
  BadgePercent,
  Clock,
  Crown,
  Edit3,
  Eye,
  EyeOff,
  Info,
  Layers,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Undo2,
  UserCheck,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import {
  DragHandleButton,
  MobileOrderButtons,
  SortablePreviewItem,
  useTouchSafeSensors,
} from '@/components/ui/SortablePreview';
import { ShopInventoryDefaultsCard } from '@/components/workspaces/superadmin/ShopInventoryDefaultsCard';
import { FoundingPartnerProgramCard } from '@/components/workspaces/superadmin/FoundingPartnerProgramCard';
import { formatCanonicalRoleLabels } from '@/lib/auth/role-registry';
import {
  BasePlanEditorModal,
  type PlanCategoryOption,
} from '@/components/workspaces/superadmin/BasePlanEditorModal';
import { AddonPackEditorModal } from '@/components/workspaces/superadmin/AddonPackEditorModal';
import {
  ADDON_TYPE_OPTIONS,
  createDefaultPlanFormState,
  createZeroedAddonDraft,
  deriveCoTermCyclesFromBasePlans,
  formatQuotaLabel,
  hydratePlanFormState,
  serializePlanFormState,
  type PlanFormState,
  type PlanPriceTierDraft,
} from '@/lib/subscriptions/plan-form-serializer';

interface SubscriptionPlansBuilderProps {
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

type PrimaryCatalogTab = 'base' | 'addons';
type BaseSubFilter = 'all' | 'public' | 'vip' | 'archived';
type AddonSubFilter = 'all' | 'coterm' | 'fixed' | 'vip' | 'archived';

const ADDON_TYPE_LABEL_MAP = new Map<string, string>(
  ADDON_TYPE_OPTIONS.map((o) => [o.value, o.label])
);

function isRetiredStandaloneBulletinPlan(slug: string, name: string): boolean {
  const s = slug.toLowerCase();
  const n = name.toLowerCase();
  return (
    s.startsWith('bulletin-') ||
    s.startsWith('bulletin_') ||
    s === 'bulletin' ||
    n.includes('bulletin subscription') ||
    n.includes('bulletin-only')
  );
}

function getPlanPrimaryPriceInr(plan: PlanFormState): number {
  const primary =
    plan.prices.find((p) => p.is_default && p.is_active) ||
    plan.prices.find((p) => p.is_default) ||
    plan.prices[0];
  return Number(primary?.price_inr ?? 0) || 0;
}

function isAddonBuilderPlan(plan: PlanFormState): boolean {
  return Boolean(plan.is_addon || plan.plan_scope === 'addon_pack');
}

function sortBuilderPlansCanonical(a: PlanFormState, b: PlanFormState): number {
  if (a.is_default_free !== b.is_default_free) {
    return a.is_default_free ? -1 : 1;
  }
  const aSort = a.is_default_free ? 0 : Number.isFinite(Number(a.sort_order)) ? Number(a.sort_order) : 999;
  const bSort = b.is_default_free ? 0 : Number.isFinite(Number(b.sort_order)) ? Number(b.sort_order) : 999;
  if (aSort !== bSort) return aSort - bSort;
  return getPlanPrimaryPriceInr(a) - getPlanPrimaryPriceInr(b);
}

function PlansBuilderSkeleton() {
  return (
    <div
      className="grid grid-cols-1 gap-3 lg:grid-cols-2"
      aria-busy="true"
      aria-label="Loading subscription plans"
    >
      {[1, 2, 3, 4].map((i) => (
        <div
          key={i}
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1.5">
              <div className="h-4 w-44 rounded-lg dd-shimmer" />
              <div className="h-3 w-28 rounded-lg dd-shimmer" />
            </div>
            <div className="flex gap-1.5">
              <div className="h-8 w-16 rounded-lg dd-shimmer" />
              <div className="h-8 w-8 rounded-lg dd-shimmer" />
            </div>
          </div>
          <div className="h-3 w-3/4 rounded-lg dd-shimmer" />
          <div className="flex flex-wrap gap-1.5">
            <div className="h-6 w-20 rounded-md dd-shimmer" />
            <div className="h-6 w-24 rounded-md dd-shimmer" />
            <div className="h-6 w-16 rounded-md dd-shimmer" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SubscriptionPlansBuilder(
  _props: SubscriptionPlansBuilderProps
) {
  const { confirm, dialog } = useConfirmDialogState();
  const sensors = useTouchSafeSensors();

  const [dbPlans, setDbPlans] = useState<PlanFormState[]>([]);
  const [draftPlans, setDraftPlans] = useState<PlanFormState[]>([]);
  const [categories, setCategories] = useState<PlanCategoryOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [primaryTab, setPrimaryTab] = useState<PrimaryCatalogTab>('base');
  const [baseSubFilter, setBaseSubFilter] = useState<BaseSubFilter>('all');
  const [addonSubFilter, setAddonSubFilter] = useState<AddonSubFilter>('all');

  const [editingBaseState, setEditingBaseState] =
    useState<PlanFormState | null>(null);
  const [editingAddonState, setEditingAddonState] =
    useState<PlanFormState | null>(null);
  const [modalSeq, setModalSeq] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [deletingPlanId, setDeletingPlanId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      toast.error('Supabase is not configured in this environment.');
      return;
    }

    try {
      const [plansRes, pricesRes, catsRes] = await Promise.all([
        supabase
          .rpc('superadmin_list_subscription_plans')
          .order('sort_order', { ascending: true })
          .order('price_inr', { ascending: true }),
        supabase
          .from('subscription_plan_prices')
          .select('*')
          .order('sort_order', { ascending: true })
          .order('duration_days', { ascending: true }),
        supabase
          .from('categories')
          .select('id, slug, display_name, parent_id, root_key, depth')
          .eq('is_active', true)
          .order('sort_order', { ascending: true })
          .order('display_name', { ascending: true }),
      ]);

      if (plansRes.error) throw new Error(plansRes.error.message);

      const rawPrices =
        !pricesRes.error && Array.isArray(pricesRes.data)
          ? (pricesRes.data as Array<Record<string, unknown>>)
          : [];
      const pricesByPlan = new Map<string, Array<Record<string, unknown>>>();

      for (const p of rawPrices) {
        const pid = String(p.plan_id || '');
        if (!pid) continue;
        const list = pricesByPlan.get(pid) ?? [];
        list.push(p);
        pricesByPlan.set(pid, list);
      }

      const rawPlans = Array.isArray(plansRes.data)
        ? (plansRes.data as Array<Record<string, unknown>>)
        : [];

      const hydratedPlans = rawPlans
        .map((row) => {
          const pid = String(row.id || '');
          const hydrated = hydratePlanFormState(row, pricesByPlan.get(pid) ?? []);
          if (
            !hydrated.is_default_free &&
            isRetiredStandaloneBulletinPlan(hydrated.slug, hydrated.title)
          ) {
            return {
              ...hydrated,
              is_active: false,
              is_archived: true,
              is_public_comparison: false,
            };
          }
          return hydrated;
        })
        .sort(sortBuilderPlansCanonical);

      setDbPlans(hydratedPlans);
      setDraftPlans(hydratedPlans);

      if (!catsRes.error && Array.isArray(catsRes.data)) {
        setCategories(catsRes.data as PlanCategoryOption[]);
      }
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to load subscription plans.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadData();
    });
  }, [loadData]);

  const defaultFreePlan = useMemo(
    () => draftPlans.find((p) => p.is_default_free) ?? null,
    [draftPlans]
  );

  // All non-addon active base plans (including Default Free Tier) for eligibility picker & Stack Simulator
  const basePlansForSimulator = useMemo(
    () =>
      draftPlans
        .filter((p) => !isAddonBuilderPlan(p) && !p.is_archived)
        .sort(sortBuilderPlansCanonical),
    [draftPlans]
  );

  const basePricesMap = useMemo(() => {
    const map: Record<string, PlanPriceTierDraft[]> = {};
    for (const bp of basePlansForSimulator) {
      const key = bp.id || bp.slug;
      if (key) {
        map[key] = bp.prices;
      }
    }
    return map;
  }, [basePlansForSimulator]);

  const activeBasePlans = useMemo(
    () =>
      draftPlans
        .filter((p) => !p.is_default_free && !isAddonBuilderPlan(p) && !p.is_archived)
        .sort(sortBuilderPlansCanonical),
    [draftPlans]
  );

  const archivedBasePlans = useMemo(
    () =>
      draftPlans
        .filter((p) => !p.is_default_free && !isAddonBuilderPlan(p) && p.is_archived)
        .sort(sortBuilderPlansCanonical),
    [draftPlans]
  );

  const activeAddonPlans = useMemo(
    () =>
      draftPlans
        .filter((p) => !p.is_default_free && isAddonBuilderPlan(p) && !p.is_archived)
        .sort(sortBuilderPlansCanonical),
    [draftPlans]
  );

  const archivedAddonPlans = useMemo(
    () =>
      draftPlans
        .filter((p) => !p.is_default_free && isAddonBuilderPlan(p) && p.is_archived)
        .sort(sortBuilderPlansCanonical),
    [draftPlans]
  );

  const baseFilterCounts = useMemo(
    () => ({
      all: activeBasePlans.length,
      public: activeBasePlans.filter((p) => p.target_scope !== 'selected_users')
        .length,
      vip: activeBasePlans.filter((p) => p.target_scope === 'selected_users')
        .length,
      archived: archivedBasePlans.length,
    }),
    [activeBasePlans, archivedBasePlans]
  );

  const addonFilterCounts = useMemo(
    () => ({
      all: activeAddonPlans.length,
      coterm: activeAddonPlans.filter(
        (p) => p.addon_duration_mode !== 'independent_fixed'
      ).length,
      fixed: activeAddonPlans.filter(
        (p) => p.addon_duration_mode === 'independent_fixed'
      ).length,
      vip: activeAddonPlans.filter((p) => p.target_scope === 'selected_users')
        .length,
      archived: archivedAddonPlans.length,
    }),
    [activeAddonPlans, archivedAddonPlans]
  );

  const visiblePlans = useMemo(() => {
    if (primaryTab === 'base') {
      switch (baseSubFilter) {
        case 'public':
          return activeBasePlans.filter(
            (p) => p.target_scope !== 'selected_users'
          );
        case 'vip':
          return activeBasePlans.filter(
            (p) => p.target_scope === 'selected_users'
          );
        case 'archived':
          return archivedBasePlans;
        case 'all':
        default:
          return activeBasePlans;
      }
    }

    switch (addonSubFilter) {
      case 'coterm':
        return activeAddonPlans.filter(
          (p) => p.addon_duration_mode !== 'independent_fixed'
        );
      case 'fixed':
        return activeAddonPlans.filter(
          (p) => p.addon_duration_mode === 'independent_fixed'
        );
      case 'vip':
        return activeAddonPlans.filter(
          (p) => p.target_scope === 'selected_users'
        );
      case 'archived':
        return archivedAddonPlans;
      case 'all':
      default:
        return activeAddonPlans;
    }
  }, [
    primaryTab,
    baseSubFilter,
    addonSubFilter,
    activeBasePlans,
    archivedBasePlans,
    activeAddonPlans,
    archivedAddonPlans,
  ]);

  const activeOrderPool =
    primaryTab === 'base' ? activeBasePlans : activeAddonPlans;
  const canDragReorder =
    (primaryTab === 'base' ? baseSubFilter === 'all' : addonSubFilter === 'all') &&
    visiblePlans.length > 1;

  const pendingOrderDiff = useMemo(() => {
    const dbMap = new Map(dbPlans.map((p) => [p.id, p]));
    let baseChangedCount = 0;
    let addonChangedCount = 0;

    for (const plan of activeBasePlans) {
      if (!plan.id) continue;
      const orig = dbMap.get(plan.id);
      if (orig && orig.sort_order !== plan.sort_order) {
        baseChangedCount += 1;
      }
    }
    for (const plan of activeAddonPlans) {
      if (!plan.id) continue;
      const orig = dbMap.get(plan.id);
      if (orig && orig.sort_order !== plan.sort_order) {
        addonChangedCount += 1;
      }
    }

    // Build complete sequential orders for every modified pool so ties never snap back
    const orders: Array<{ id: string; sort_order: number }> = [];
    if (baseChangedCount > 0) {
      activeBasePlans.forEach((plan, idx) => {
        if (!plan.id || plan.is_default_free) return;
        orders.push({ id: plan.id, sort_order: (idx + 1) * 10 });
      });
    }
    if (addonChangedCount > 0) {
      activeAddonPlans.forEach((plan, idx) => {
        if (!plan.id || plan.is_default_free) return;
        orders.push({ id: plan.id, sort_order: 100 + idx * 10 });
      });
    }

    const totalChanged = baseChangedCount + addonChangedCount;
    return {
      orders,
      count: totalChanged,
      hasChanges: totalChanged > 0 && orders.length > 0,
    };
  }, [dbPlans, activeBasePlans, activeAddonPlans]);

  const applyReorderedPool = (reordered: PlanFormState[]) => {
    const byId = new Map(reordered.map((p) => [p.id, p]));
    setDraftPlans((prev) =>
      prev
        .map((p) => (p.id ? byId.get(p.id) ?? p : p))
        .sort(sortBuilderPlansCanonical)
    );
  };

  const handlePlanDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = activeOrderPool.findIndex((p) => p.id === active.id);
    const newIdx = activeOrderPool.findIndex((p) => p.id === over.id);
    if (oldIdx < 0 || newIdx < 0) return;
    const reordered = arrayMove(activeOrderPool, oldIdx, newIdx).map(
      (p, idx) => ({
        ...p,
        sort_order: primaryTab === 'addons' ? 100 + idx * 10 : (idx + 1) * 10,
      })
    );
    applyReorderedPool(reordered);
  };

  const movePlanByStep = (planId: string, delta: -1 | 1) => {
    const idx = activeOrderPool.findIndex((p) => p.id === planId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= activeOrderPool.length) return;
    const reordered = arrayMove(activeOrderPool, idx, nextIdx).map((p, i) => ({
      ...p,
      sort_order: primaryTab === 'addons' ? 100 + i * 10 : (i + 1) * 10,
    }));
    applyReorderedPool(reordered);
  };

  const handleSavePlanOrder = async () => {
    if (!pendingOrderDiff.hasChanges) return;
    const orders = pendingOrderDiff.orders;
    const ok = await confirm({
      title: 'Save Subscription Plan Order?',
      description:
        'Saves this exact display sequence so the Homepage and Pricing comparison page show plans in the new order.',
      impactSummary: [
        `${pendingOrderDiff.count} plan position${pendingOrderDiff.count === 1 ? '' : 's'} will be updated`,
      ],
      confirmLabel: 'Save Order',
      variant: 'info',
    });
    if (!ok) return;

    setSavingOrder(true);
    try {
      const { data, error } = await supabase.rpc(
        'superadmin_manage_subscription_plan',
        {
          p_action: 'reorder',
          p_plan_id: null,
          p_payload: {
            orders,
            items: orders,
          },
        }
      );

      if (error) {
        throw new Error(error.message || 'Failed to save plan display order.');
      }

      const rpcPayload =
        data && typeof data === 'object'
          ? (data as { ok?: boolean; updated_count?: number; error?: string })
          : null;
      if (rpcPayload && rpcPayload.ok === false) {
        throw new Error(
          rpcPayload.error || 'Could not persist the new plan display order.'
        );
      }
      if (
        rpcPayload &&
        typeof rpcPayload.updated_count === 'number' &&
        rpcPayload.updated_count === 0
      ) {
        throw new Error(
          'No plans were updated on the server. Please refresh and try again.'
        );
      }

      // Immediately commit new sequential sort orders to local state before re-fetching
      const orderById = new Map(orders.map((o) => [o.id, o.sort_order]));
      const applyCommittedOrder = (list: PlanFormState[]) =>
        list
          .map((p) => {
            if (!p.id || p.is_default_free) return p;
            const nextSort = orderById.get(p.id);
            return nextSort !== undefined ? { ...p, sort_order: nextSort } : p;
          })
          .sort(sortBuilderPlansCanonical);

      setDbPlans((prev) => applyCommittedOrder(prev));
      setDraftPlans((prev) => applyCommittedOrder(prev));

      toast.success(
        `Saved display order for ${orders.length} subscription plan${orders.length === 1 ? '' : 's'}.`
      );
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to save subscription plan order.'
      );
    } finally {
      setSavingOrder(false);
    }
  };

  const openCreateBasePlan = () => {
    const nextSeq = modalSeq + 1;
    setModalSeq(nextSeq);
    const maxSort = activeBasePlans.reduce(
      (m, p) => Math.max(m, p.sort_order),
      0
    );
    const initial = createDefaultPlanFormState(maxSort + 10, nextSeq);
    initial.is_addon = false;
    setEditingAddonState(null);
    setEditingBaseState(initial);
  };

  const openCreateAddonPack = () => {
    const nextSeq = modalSeq + 1;
    setModalSeq(nextSeq);
    const maxSort = activeAddonPlans.reduce(
      (m, p) => Math.max(m, p.sort_order),
      100
    );
    const initial = createZeroedAddonDraft(maxSort + 10, nextSeq);
    initial.is_addon = true;
    initial.plan_scope = 'addon_pack';
    initial.addon_type = 'storefront_slot';
    initial.inherit_base_audience = true;
    const derivedCycles = deriveCoTermCyclesFromBasePlans(
      initial.eligible_base_scope,
      initial.eligible_base_plan_ids,
      basePlansForSimulator,
      basePricesMap
    );
    initial.prices = derivedCycles.map((cycle, idx) => ({
      localKey: `new-addon-${nextSeq}-${cycle.duration_days}`,
      duration_label: cycle.duration_label,
      duration_days: cycle.duration_days,
      price_inr: Math.max(0, Math.round((cycle.duration_days / 30) * 149)),
      compare_at_inr: null,
      is_default:
        cycle.duration_days === 30 ||
        (idx === 0 && !derivedCycles.some((c) => c.duration_days === 30)),
      is_active: true,
      sort_order: cycle.sort_order,
    }));
    setEditingBaseState(null);
    setEditingAddonState(initial);
  };

  // Automatic Edit Routing: is_addon === true → AddonPackEditorModal, false → BasePlanEditorModal
  const openEditEditor = (plan: PlanFormState) => {
    const nextSeq = modalSeq + 1;
    setModalSeq(nextSeq);
    const cloned: PlanFormState = {
      ...plan,
      highlights: [...plan.highlights],
      applicable_roles: [...plan.applicable_roles],
      applicable_root_keys: [...plan.applicable_root_keys],
      applicable_category_ids: [...plan.applicable_category_ids],
      applicable_categories: [...plan.applicable_categories],
      applicable_subcategories: [...plan.applicable_subcategories],
      eligible_base_plan_ids: [...plan.eligible_base_plan_ids],
      target_user_ids: [...plan.target_user_ids],
      prices: plan.prices.map((p, idx) => ({
        ...p,
        localKey: p.id || `price-${nextSeq}-${idx}`,
      })),
    };
    if (cloned.is_addon && !cloned.is_default_free) {
      setEditingBaseState(null);
      setEditingAddonState(cloned);
    } else {
      setEditingAddonState(null);
      setEditingBaseState(cloned);
    }
  };

  const handleSavePlan = async (
    nextState: PlanFormState,
    _removedPriceIds: string[]
  ) => {
    void _removedPriceIds;
    // Hard protection for Default Free Tier + immutable plan kind (Base vs Add-On) on edit
    const existingTarget = nextState.id
      ? dbPlans.find((p) => p.id === nextState.id)
      : null;

    const enforcedState: PlanFormState = existingTarget?.is_default_free
      ? {
          ...nextState,
          is_default_free: true,
          is_active: true,
          is_archived: false,
          is_addon: false,
          target_scope: 'public',
          target_user_ids: [],
        }
      : {
          ...nextState,
          is_default_free: false,
          is_addon: existingTarget ? existingTarget.is_addon : nextState.is_addon,
        };

    const { planPayload, priceRows } = serializePlanFormState(
      enforcedState,
      basePlansForSimulator
    );

    setIsSaving(true);
    try {
      const { data, error } = await supabase.rpc(
        'superadmin_save_subscription_plan',
        {
          p_plan_id: enforcedState.id ?? null,
          p_plan_payload: planPayload,
          p_price_rows: priceRows,
        }
      );

      if (error) {
        throw new Error(error.message || 'Unable to save subscription plan.');
      }

      if (
        data &&
        typeof data === 'object' &&
        'ok' in data &&
        (data as { ok?: boolean }).ok === false
      ) {
        throw new Error(
          String(
            (data as { error?: string; message?: string }).error ||
              (data as { message?: string }).message ||
              'Unable to save subscription plan.'
          )
        );
      }

      await loadData();
      setEditingBaseState(null);
      setEditingAddonState(null);

      const rateSummary =
        enforcedState.is_addon &&
        enforcedState.addon_duration_mode === 'co_term_with_base'
          ? `${priceRows.length} co-term cycle${priceRows.length === 1 ? '' : 's'} · ${enforcedState.prorate_coterm ? 'Prorated' : 'Flat'}`
          : `${priceRows.length} duration slab${priceRows.length === 1 ? '' : 's'}`;

      toast.success(
        `Saved ${enforcedState.is_addon ? 'Add-On Pack' : 'Base Plan'} "${enforcedState.title.trim()}" (${rateSummary}).`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to save subscription plan.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleTogglePlanActive = async (plan: PlanFormState) => {
    if (!plan.id || plan.is_default_free) return;
    const nextActive = !plan.is_active;
    const ok = await confirm({
      title: `${nextActive ? 'Activate' : 'Pause'} "${plan.title}"?`,
      description: nextActive
        ? 'Will be available for new subscriptions and renewals.'
        : 'Hides from new checkouts while preserving existing subscribers.',
      impactSummary: [
        `Slug: ${plan.slug}`,
        plan.is_addon && plan.addon_duration_mode === 'co_term_with_base'
          ? `Rate: Co-Termed (${plan.prorate_coterm ? 'Prorated' : 'Flat'})`
          : `Duration slabs: ${plan.prices.length}`,
      ],
      confirmLabel: nextActive ? 'Activate' : 'Pause',
      variant: nextActive ? 'info' : 'warning',
    });
    if (!ok) return;

    try {
      const { error } = await supabase.rpc(
        'superadmin_manage_subscription_plan',
        {
          p_action: 'toggle_active',
          p_plan_id: plan.id,
          p_payload: { is_active: nextActive },
        }
      );
      if (error) {
        throw new Error(
          error.message || 'Permission denied or plan not found.'
        );
      }
      toast.success(
        `${nextActive ? 'Activated' : 'Paused'} "${plan.title}".`
      );
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to update plan status.'
      );
    }
  };

  const handleToggleArchivePlan = async (plan: PlanFormState) => {
    if (!plan.id || plan.is_default_free) return;
    const nextArchived = !plan.is_archived;
    const ok = await confirm({
      title: nextArchived
        ? `Archive "${plan.title}"?`
        : `Restore "${plan.title}" from Archive?`,
      description: nextArchived
        ? 'Moves to Archived and disables new checkouts without breaking historical subscriber records.'
        : 'Restores to the active catalog list (stays paused until you activate it).',
      confirmLabel: nextArchived ? 'Archive' : 'Restore',
      variant: nextArchived ? 'warning' : 'info',
    });
    if (!ok) return;

    try {
      const { error } = await supabase.rpc(
        'superadmin_manage_subscription_plan',
        {
          p_action: nextArchived ? 'archive' : 'restore',
          p_plan_id: plan.id,
          p_payload: {
            is_archived: nextArchived,
            is_active: nextArchived ? false : plan.is_active,
            is_public_comparison: nextArchived
              ? false
              : plan.is_public_comparison,
          },
        }
      );
      if (error) {
        throw new Error(
          error.message || 'Permission denied or plan not found.'
        );
      }
      toast.success(
        nextArchived
          ? `Archived "${plan.title}".`
          : `Restored "${plan.title}" from archive.`
      );
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to update archive state.'
      );
    }
  };

  const handleDeletePlan = async (plan: PlanFormState) => {
    if (!plan.id || plan.is_default_free) return;
    const ok = await confirm({
      title: `Permanently Delete "${plan.title}"?`,
      description:
        'Permanently deletes this plan and its duration price rows if unused. If subscribers exist, it will be safely archived instead.',
      impactSummary: [
        `Slug: ${plan.slug}`,
        plan.is_addon && plan.addon_duration_mode === 'co_term_with_base'
          ? 'Co-Termed Add-On Pack'
          : `Removes ${plan.prices.length} duration slab(s)`,
      ],
      confirmLabel: 'Delete Plan',
      variant: 'danger',
    });
    if (!ok) return;

    setDeletingPlanId(plan.id);
    try {
      const { data, error } = await supabase.rpc(
        'superadmin_manage_subscription_plan',
        {
          p_action: 'delete',
          p_plan_id: plan.id,
          p_payload: {},
        }
      );
      if (error) {
        throw new Error(error.message || 'Unable to delete plan.');
      }
      const archivedInstead = Boolean(
        data &&
          typeof data === 'object' &&
          (data as { archived_instead?: boolean }).archived_instead
      );
      if (archivedInstead) {
        toast.info(
          'Plan has existing subscribers, so it was archived safely instead of deleted.'
        );
      } else {
        toast.info(`Deleted "${plan.title}".`);
      }
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Could not delete plan (active subscriber references may exist — try archiving instead).'
      );
    } finally {
      setDeletingPlanId(null);
    }
  };

  const existingSlugRefs = useMemo(
    () =>
      dbPlans
        .filter((p): p is PlanFormState & { id: string } => Boolean(p.id))
        .map((p) => ({ id: p.id, slug: p.slug, title: p.title })),
    [dbPlans]
  );

  const baseSubFilterTabs: ReadonlyArray<{
    id: BaseSubFilter;
    label: string;
    count: number;
  }> = [
    { id: 'all', label: 'All', count: baseFilterCounts.all },
    { id: 'public', label: 'Public', count: baseFilterCounts.public },
    { id: 'vip', label: 'Private VIP', count: baseFilterCounts.vip },
    { id: 'archived', label: 'Archived', count: baseFilterCounts.archived },
  ];

  const addonSubFilterTabs: ReadonlyArray<{
    id: AddonSubFilter;
    label: string;
    count: number;
  }> = [
    { id: 'all', label: 'All', count: addonFilterCounts.all },
    { id: 'coterm', label: 'Co-Term', count: addonFilterCounts.coterm },
    { id: 'fixed', label: 'Fixed', count: addonFilterCounts.fixed },
    { id: 'vip', label: 'Private VIP', count: addonFilterCounts.vip },
    { id: 'archived', label: 'Archived', count: addonFilterCounts.archived },
  ];

  const renderPlanCardBody = (
    plan: PlanFormState,
    idx: number,
    dragHandleProps?: React.HTMLAttributes<HTMLButtonElement>
  ) => {
    const primaryPrice =
      plan.prices.find((p) => p.is_default && p.is_active) ||
      plan.prices.find((p) => p.is_default) ||
      plan.prices[0];
    const staffLabel = plan.staffing_enabled
      ? `${plan.is_addon ? '+' : ''}Staff ×${formatQuotaLabel(plan.max_staff)}`
      : null;
    const isPrivate = plan.target_scope === 'selected_users';
    const isHidden =
      !isPrivate && (!plan.is_public_comparison || !plan.is_active);
    const addonCategoryLabel = plan.is_addon
      ? ADDON_TYPE_LABEL_MAP.get(plan.addon_type) || 'Add-On Pack'
      : null;

    return (
      <div
        data-testid={`plan-card-${plan.slug || plan.id}`}
        className={`flex h-full flex-col justify-between gap-3 rounded-2xl border p-4 transition-colors ${
          plan.is_archived
            ? 'border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)]/65 opacity-80'
            : plan.is_active
              ? 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
              : 'border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)]/75 opacity-85'
        }`}
      >
        <div className="space-y-2.5">
          {/* Card Header */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              {canDragReorder && dragHandleProps && (
                <DragHandleButton handleProps={dragHandleProps} compact />
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="text-sm font-bold text-[var(--ps-text)] truncate">
                    {plan.title}
                  </h3>
                  {plan.is_addon ? (
                    <span className="inline-flex items-center gap-0.5 rounded-md border border-indigo-500/35 bg-indigo-500/12 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                      <Layers className="h-2.5 w-2.5" />
                      <span>Add-On</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-0.5 rounded-md border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/12 px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                      <Crown className="h-2.5 w-2.5" />
                      <span>Base</span>
                    </span>
                  )}
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      plan.is_archived
                        ? 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                        : plan.is_active
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {plan.is_archived
                      ? 'Archived'
                      : plan.is_active
                        ? 'Active'
                        : 'Paused'}
                  </span>
                  {!plan.is_addon &&
                    (plan.is_featured || plan.is_popular) &&
                    !plan.is_archived && (
                      <span className="inline-flex items-center gap-0.5 rounded-md border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                        <Star className="h-2.5 w-2.5 fill-current" />
                        <span>{plan.is_popular ? 'Popular' : 'Featured'}</span>
                      </span>
                    )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-[var(--ps-text-muted)]">
                  <span>{plan.slug}</span>
                  <span>·</span>
                  <span>#{plan.sort_order}</span>
                  {addonCategoryLabel && (
                    <>
                      <span>·</span>
                      <span className="font-sans text-[10.5px]">
                        {addonCategoryLabel}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Primary Price + Slab Count */}
            <div className="shrink-0 text-right">
              <div className="font-mono text-sm font-extrabold tabular-nums text-[var(--ps-text)]">
                ₹{(primaryPrice?.price_inr ?? 0).toLocaleString('en-IN')}
                <span className="font-sans text-[10.5px] font-medium text-[var(--ps-text-muted)]">
                  /{primaryPrice?.duration_days ?? 30}d
                </span>
              </div>
              <div className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                {plan.is_addon &&
                plan.addon_duration_mode === 'co_term_with_base'
                  ? `${plan.prices.length} cycle${plan.prices.length === 1 ? '' : 's'} · ${plan.prorate_coterm ? 'Prorated' : 'Flat'}`
                  : `${plan.prices.length} duration${plan.prices.length === 1 ? '' : 's'}`}
              </div>
            </div>
          </div>

          {(plan.tagline || plan.info) && (
            <p className="text-xs text-[var(--ps-text-muted)] line-clamp-2">
              {plan.tagline || plan.info}
            </p>
          )}

          {/* Duration Price Slabs Strip (hidden for single co-termed add-on rate) */}
          {plan.prices.length > 0 &&
            !(
              plan.is_addon &&
              plan.addon_duration_mode === 'co_term_with_base' &&
              plan.prices.length === 1
            ) && (
              <div className="flex flex-wrap gap-1">
                {plan.prices.map((pr) => (
                  <span
                    key={pr.localKey}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10.5px] tabular-nums ${
                      pr.is_default
                        ? 'border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 font-bold text-[var(--ps-text)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    <span>{pr.duration_label}</span>
                    <span>₹{pr.price_inr}</span>
                  </span>
                ))}
              </div>
            )}

          {/* Sleek Compact Capability & Scope Chips */}
          <div className="flex flex-wrap items-center gap-1 text-[10.5px]">
            {plan.is_addon && (
              <>
                <span className="rounded-md border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 font-bold text-indigo-700 dark:text-indigo-300">
                  {plan.addon_duration_mode === 'independent_fixed'
                    ? 'Fixed'
                    : plan.addon_duration_mode === 'user_choice'
                      ? 'Co-Term / Fixed'
                      : 'Co-Term'}
                </span>
                <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono font-semibold text-[var(--ps-text)]">
                  {Math.max(1, plan.max_stack_qty) > 1
                    ? `Up to ${plan.max_stack_qty}×`
                    : '1× Single'}
                </span>
                {plan.addon_applies_to === 'single_listing' && (
                  <span className="rounded-md border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-semibold text-sky-700 dark:text-sky-300">
                    Single Listing
                  </span>
                )}
              </>
            )}
            {isPrivate && (
              <span className="inline-flex items-center gap-1 rounded-md border border-violet-500/35 bg-violet-500/12 px-2 py-0.5 font-bold text-violet-700 dark:text-violet-300">
                <UserCheck className="h-3 w-3" />
                <span>
                  VIP ({plan.target_user_ids.length} user
                  {plan.target_user_ids.length === 1 ? '' : 's'})
                </span>
              </span>
            )}
            {isHidden && !plan.is_archived && (
              <span className="inline-flex items-center gap-1 rounded-md border border-slate-500/35 bg-slate-500/12 px-2 py-0.5 font-bold text-slate-700 dark:text-slate-300">
                <EyeOff className="h-3 w-3" />
                <span>Hidden</span>
              </span>
            )}
            {plan.trial_days > 0 && !plan.is_addon && (
              <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/12 px-2 py-0.5 font-bold text-sky-700 dark:text-sky-300">
                <Clock className="h-3 w-3" />
                <span>
                  {plan.trial_days}d Trial
                  {plan.auto_trial_on_approval ? ' · Auto' : ''}
                </span>
              </span>
            )}
            {(plan.max_listings.unlimited || plan.max_listings.value > 0) && (
              <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                {plan.is_addon ? '+' : ''}
                {formatQuotaLabel(plan.max_listings)} Storefront
                {!plan.max_listings.unlimited && plan.max_listings.value === 1
                  ? ''
                  : 's'}
              </span>
            )}
            {(plan.max_real_estate_listings.unlimited ||
              plan.max_real_estate_listings.value > 0) && (
              <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                {plan.is_addon ? '+' : ''}
                {formatQuotaLabel(plan.max_real_estate_listings)} Properties
              </span>
            )}
            {plan.can_use_pos && (
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-bold text-emerald-700 dark:text-emerald-300">
                POS
              </span>
            )}
            {plan.can_accept_bookings && (
              <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                Bookings
              </span>
            )}
            {plan.print_order && (
              <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                Print
              </span>
            )}
            {staffLabel && (
              <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                {staffLabel}
              </span>
            )}
            {(plan.auto_verify_listings || plan.auto_verify_bulletins) && (
              <span className="inline-flex items-center gap-0.5 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 font-bold text-amber-800 dark:text-amber-300">
                <ShieldCheck className="h-3 w-3" />
                <span>Auto-Verify</span>
              </span>
            )}
          </div>
        </div>

        {/* Sleek Compact Action Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)]/70 pt-2.5">
          {canDragReorder && plan.id ? (
            <MobileOrderButtons
              canMoveUp={idx > 0}
              canMoveDown={idx < visiblePlans.length - 1}
              onMoveUp={() => movePlanByStep(plan.id!, -1)}
              onMoveDown={() => movePlanByStep(plan.id!, 1)}
              itemLabel={plan.title}
            />
          ) : (
            <span className="text-[10.5px] font-medium text-[var(--ps-text-muted)]">
              Roles: {formatCanonicalRoleLabels(plan.applicable_roles)}
            </span>
          )}

          <div className="flex items-center gap-1.5">
            {!plan.is_archived && (
              <button
                type="button"
                onClick={() => void handleTogglePlanActive(plan)}
                title={plan.is_active ? 'Pause' : 'Activate'}
                aria-label={`${plan.is_active ? 'Pause' : 'Activate'} ${plan.title}`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                {plan.is_active ? (
                  <Eye className="h-3.5 w-3.5" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleToggleArchivePlan(plan)}
              title={plan.is_archived ? 'Restore' : 'Archive'}
              aria-label={`${plan.is_archived ? 'Restore' : 'Archive'} ${plan.title}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-amber-500 hover:text-amber-600 dark:hover:text-amber-300 cursor-pointer"
            >
              <Archive className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => openEditEditor(plan)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] disabled:opacity-50 cursor-pointer"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>Edit</span>
            </button>
            <button
              type="button"
              aria-label={`Delete ${plan.title}`}
              disabled={deletingPlanId === plan.id}
              onClick={() => void handleDeletePlan(plan)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300 cursor-pointer"
            >
              {deletingPlanId === plan.id ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <section
      data-testid="superadmin-subscription-plans-builder"
      className="space-y-4 pb-20"
    >
      {dialog}

      {/* Dedicated Base Plan Editor Modal (is_addon = false) */}
      {editingBaseState && (
        <BasePlanEditorModal
          key={`base-plan-editor-${modalSeq}`}
          open={Boolean(editingBaseState)}
          initialState={editingBaseState}
          existingPlans={existingSlugRefs}
          allCategories={categories}
          saving={isSaving}
          onClose={() => setEditingBaseState(null)}
          onSave={handleSavePlan}
        />
      )}

      {/* Dedicated Add-On Pack Editor Modal (is_addon = true) */}
      {editingAddonState && (
        <AddonPackEditorModal
          key={`addon-pack-editor-${modalSeq}`}
          open={Boolean(editingAddonState)}
          initialState={editingAddonState}
          existingPlans={existingSlugRefs}
          basePlans={basePlansForSimulator}
          basePricesMap={basePricesMap}
          allCategories={categories}
          saving={isSaving}
          onClose={() => setEditingAddonState(null)}
          onSave={handleSavePlan}
        />
      )}

      {/* Header Bar + 2 Primary Segmented Workspace Tabs */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <BadgePercent className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
              <h2 className="text-sm font-bold text-[var(--ps-text)]">
                Subscription Plans &amp; Stackable Add-Ons Studio
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              Dedicated editors for Base Subscription Tiers and modular Stackable Add-On Packs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={isLoading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>

            {primaryTab === 'base' ? (
              <button
                type="button"
                data-testid="create-base-plan-btn"
                onClick={openCreateBasePlan}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-95 cursor-pointer shadow-2xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Base Plan</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="create-addon-pack-btn"
                onClick={openCreateAddonPack}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 text-xs font-bold text-white hover:bg-indigo-700 cursor-pointer shadow-2xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Add-On Pack</span>
              </button>
            )}
          </div>
        </div>

        {/* 2 Primary Segmented Workspace Tabs */}
        <div
          role="tablist"
          aria-label="Subscription catalog workspace tabs"
          className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={primaryTab === 'base'}
            data-testid="primary-tab-base-plans"
            onClick={() => setPrimaryTab('base')}
            className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
              primaryTab === 'base'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-2xs'
                : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            <Crown className="h-3.5 w-3.5" />
            <span>Base Plans</span>
            <span
              className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-extrabold tabular-nums ${
                primaryTab === 'base'
                  ? 'bg-black/20 text-[var(--btn-primary-fg)]'
                  : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
              }`}
            >
              {activeBasePlans.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={primaryTab === 'addons'}
            data-testid="primary-tab-addon-packs"
            onClick={() => setPrimaryTab('addons')}
            className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
              primaryTab === 'addons'
                ? 'bg-indigo-600 text-white shadow-2xs'
                : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Stackable Add-Ons</span>
            <span
              className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-extrabold tabular-nums ${
                primaryTab === 'addons'
                  ? 'bg-black/20 text-white'
                  : 'bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
              }`}
            >
              {activeAddonPlans.length}
            </span>
          </button>
        </div>
      </div>

      {/* Tab 1 Context: Pinned Default Free Tier Baseline + Shop Inventory Defaults */}
      {primaryTab === 'base' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {!isLoading && defaultFreePlan ? (
            <div
              data-testid="pinned-default-free-plan-card"
              className="lg:col-span-8 flex flex-col justify-between rounded-2xl border-2 border-emerald-500/40 bg-[var(--ps-surface)] p-4 space-y-3"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                      <Lock className="h-3 w-3" />
                      <span>Default Free Baseline</span>
                    </span>
                    <h3 className="text-sm font-bold text-[var(--ps-text)]">
                      {defaultFreePlan.title}
                    </h3>
                    <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10.5px] font-bold text-[var(--ps-text)]">
                      ₹0 / Forever
                    </span>
                  </div>
                  <p className="text-xs text-[var(--ps-text-muted)]">
                    {defaultFreePlan.tagline ||
                      defaultFreePlan.info ||
                      'Protected baseline automatically inherited by unsubscribed or expired users so premium features soft-freeze without deleting data.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isSaving}
                  data-testid="edit-free-baseline-btn"
                  onClick={() => openEditEditor(defaultFreePlan)}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] disabled:opacity-50 cursor-pointer"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>Edit Baseline</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--ps-text-muted)]">
                <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                  Storefronts: {formatQuotaLabel(defaultFreePlan.max_listings)}
                </span>
                <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                  Shop Items: {formatQuotaLabel(defaultFreePlan.max_marketplace_items)}
                </span>
                <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                  Gallery: {formatQuotaLabel(defaultFreePlan.max_gallery_photos)} photos
                </span>
                <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                  POS: {defaultFreePlan.can_use_pos ? 'On' : 'Locked'}
                </span>
                <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                  UPI: {defaultFreePlan.online_payment ? 'Allowed' : 'Manual'}
                </span>
                <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                  Staff:{' '}
                  {defaultFreePlan.staffing_enabled
                    ? `×${formatQuotaLabel(defaultFreePlan.max_staff)}`
                    : 'Off'}
                </span>
              </div>
            </div>
          ) : null}

          <div
            className={
              !isLoading && defaultFreePlan ? 'lg:col-span-4' : 'lg:col-span-12'
            }
          >
            <ShopInventoryDefaultsCard />
          </div>
          <div className="lg:col-span-12">
            <FoundingPartnerProgramCard />
          </div>
        </div>
      )}

      {/* Tab 2 Context: 1-Line Add-On Inheritance Helper */}
      {primaryTab === 'addons' && (
        <div className="flex items-center gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/8 px-3.5 py-2.5 text-xs text-indigo-800 dark:text-indigo-200">
          <Info className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-300" />
          <span>
            Stackable Add-Ons inherit everything from the merchant&apos;s active Base Plan (or Default Free Tier) and add only their <strong>+delta</strong> slots or unlocked capabilities.
          </span>
        </div>
      )}

      {/* Secondary Sub-Filter Pills */}
      <div
        role="tablist"
        aria-label={
          primaryTab === 'base'
            ? 'Filter base subscription plans'
            : 'Filter stackable add-on packs'
        }
        className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
      >
        {primaryTab === 'base'
          ? baseSubFilterTabs.map((tab) => {
              const active = baseSubFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`base-subfilter-${tab.id}`}
                  onClick={() => setBaseSubFilter(tab.id)}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-2xs'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold tabular-nums ${
                      active
                        ? 'bg-black/20 text-[var(--btn-primary-fg)]'
                        : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })
          : addonSubFilterTabs.map((tab) => {
              const active = addonSubFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`addon-subfilter-${tab.id}`}
                  onClick={() => setAddonSubFilter(tab.id)}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold tabular-nums ${
                      active
                        ? 'bg-black/20 text-white'
                        : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
      </div>

      {/* Plan Cards Grid */}
      {isLoading ? (
        <PlansBuilderSkeleton />
      ) : visiblePlans.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center text-xs text-[var(--ps-text-muted)] space-y-3">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
            <Sparkles className="h-4 w-4 text-[var(--ps-accent)]" />
          </div>
          <p>
            No {primaryTab === 'base' ? 'Base Plans' : 'Stackable Add-On Packs'} in this view yet.
          </p>
          {(primaryTab === 'base'
            ? baseSubFilter !== 'archived'
            : addonSubFilter !== 'archived') && (
            <button
              type="button"
              onClick={
                primaryTab === 'base' ? openCreateBasePlan : openCreateAddonPack
              }
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-4 text-xs font-bold cursor-pointer ${
                primaryTab === 'base'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                  : 'bg-indigo-600 text-white hover:bg-indigo-700'
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>
                {primaryTab === 'base' ? 'New Base Plan' : 'New Add-On Pack'}
              </span>
            </button>
          )}
        </div>
      ) : canDragReorder ? (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handlePlanDragEnd}
        >
          <SortableContext
            items={visiblePlans.map((p) => p.id || p.slug)}
            strategy={rectSortingStrategy}
          >
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {visiblePlans.map((plan, idx) => (
                <SortablePreviewItem
                  key={plan.id || plan.slug}
                  id={plan.id || plan.slug}
                  dragLabel={`Reorder ${plan.title}`}
                >
                  {({ dragHandleProps }) =>
                    renderPlanCardBody(plan, idx, dragHandleProps)
                  }
                </SortablePreviewItem>
              ))}
            </div>
          </SortableContext>
        </DndContext>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {visiblePlans.map((plan, idx) => (
            <div key={plan.id || plan.slug}>
              {renderPlanCardBody(plan, idx)}
            </div>
          ))}
        </div>
      )}

      {/* Sticky Unsaved Order Changes Bar */}
      {pendingOrderDiff.hasChanges && (
        <div
          role="region"
          aria-label="Unsaved subscription plan order changes"
          className="fixed bottom-4 left-4 right-4 z-[80] mx-auto max-w-3xl rounded-2xl border border-[var(--ps-accent)]/45 bg-[var(--ps-surface)]/95 p-3 shadow-2xl backdrop-blur-md sm:px-4"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-bold text-[var(--ps-text)]">
                Unsaved Plan Order Changes ({pendingOrderDiff.count})
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Save Order to update public subscription card sequencing in Supabase.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setDraftPlans(dbPlans)}
                disabled={savingOrder}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span>Discard</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSavePlanOrder()}
                disabled={savingOrder}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                {savingOrder ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                <span>Save Order</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
