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
import { guardWrite } from '@/lib/supabase/write-guard';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/ToastProvider';
import {
  DragHandleButton,
  MobileOrderButtons,
  SortablePreviewItem,
  useTouchSafeSensors,
} from '@/components/ui/SortablePreview';
import { ShopInventoryDefaultsCard } from '@/components/workspaces/superadmin/ShopInventoryDefaultsCard';
import {
  SubscriptionPlanEditorModal,
  type PlanCategoryOption,
} from '@/components/workspaces/superadmin/SubscriptionPlanEditorModal';
import {
  ADDON_TYPE_OPTIONS,
  createDefaultPlanFormState,
  formatQuotaLabel,
  hydratePlanFormState,
  serializePlanFormState,
  type PlanFormState,
} from '@/lib/subscriptions/plan-form-serializer';

interface SubscriptionPlansBuilderProps {
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

type PlanFilterTab = 'all' | 'base' | 'addons' | 'vip' | 'archived';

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

  const [activeFilter, setActiveFilter] = useState<PlanFilterTab>('all');
  const [modalState, setModalState] = useState<PlanFormState | null>(null);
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

      const hydratedPlans = rawPlans.map((row) => {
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
      });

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

  const basePlans = useMemo(
    () =>
      draftPlans
        .filter((p) => !p.is_addon && !p.is_archived)
        .sort((a, b) => {
          if (a.is_default_free !== b.is_default_free) {
            return a.is_default_free ? -1 : 1;
          }
          return a.sort_order - b.sort_order;
        }),
    [draftPlans]
  );

  const nonFreeActivePlans = useMemo(
    () =>
      draftPlans
        .filter((p) => !p.is_default_free && !p.is_archived)
        .sort((a, b) => a.sort_order - b.sort_order),
    [draftPlans]
  );

  const archivedPlans = useMemo(
    () =>
      draftPlans
        .filter((p) => !p.is_default_free && p.is_archived)
        .sort((a, b) => a.sort_order - b.sort_order),
    [draftPlans]
  );

  const filterCounts = useMemo(() => {
    const baseCount = nonFreeActivePlans.filter((p) => !p.is_addon).length;
    const addonCount = nonFreeActivePlans.filter((p) => p.is_addon).length;
    const vipCount = nonFreeActivePlans.filter(
      (p) => p.target_scope === 'selected_users'
    ).length;
    return {
      all: nonFreeActivePlans.length,
      base: baseCount,
      addons: addonCount,
      vip: vipCount,
      archived: archivedPlans.length,
    };
  }, [nonFreeActivePlans, archivedPlans]);

  const visiblePlans = useMemo(() => {
    switch (activeFilter) {
      case 'base':
        return nonFreeActivePlans.filter((p) => !p.is_addon);
      case 'addons':
        return nonFreeActivePlans.filter((p) => p.is_addon);
      case 'vip':
        return nonFreeActivePlans.filter(
          (p) => p.target_scope === 'selected_users'
        );
      case 'archived':
        return archivedPlans;
      case 'all':
      default:
        return nonFreeActivePlans;
    }
  }, [activeFilter, nonFreeActivePlans, archivedPlans]);

  const canDragReorder = activeFilter === 'all' && visiblePlans.length > 1;

  const pendingOrderDiff = useMemo(() => {
    const dbMap = new Map(dbPlans.map((p) => [p.id, p]));
    const changed: Array<{ id: string; sort_order: number }> = [];
    for (const plan of nonFreeActivePlans) {
      if (!plan.id) continue;
      const orig = dbMap.get(plan.id);
      if (orig && orig.sort_order !== plan.sort_order) {
        changed.push({ id: plan.id, sort_order: plan.sort_order });
      }
    }
    return {
      changed,
      count: changed.length,
      hasChanges: changed.length > 0,
    };
  }, [dbPlans, nonFreeActivePlans]);

  const applyReorderedActivePlans = (reorderedActive: PlanFormState[]) => {
    const byId = new Map(reorderedActive.map((p) => [p.id, p]));
    setDraftPlans((prev) => prev.map((p) => (p.id ? byId.get(p.id) ?? p : p)));
  };

  const handlePlanDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = nonFreeActivePlans.findIndex((p) => p.id === active.id);
    const newIdx = nonFreeActivePlans.findIndex((p) => p.id === over.id);
    if (oldIdx < 0 || newIdx < 0) return;
    const reordered = arrayMove(nonFreeActivePlans, oldIdx, newIdx).map(
      (p, idx) => ({ ...p, sort_order: (idx + 1) * 10 })
    );
    applyReorderedActivePlans(reordered);
  };

  const movePlanByStep = (planId: string, delta: -1 | 1) => {
    const idx = nonFreeActivePlans.findIndex((p) => p.id === planId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= nonFreeActivePlans.length) return;
    const reordered = arrayMove(nonFreeActivePlans, idx, nextIdx).map(
      (p, i) => ({
        ...p,
        sort_order: (i + 1) * 10,
      })
    );
    applyReorderedActivePlans(reordered);
  };

  const handleSavePlanOrder = async () => {
    if (!pendingOrderDiff.hasChanges) return;
    const ok = await confirm({
      title: 'Save Subscription Plan Sequence?',
      description:
        'Persists the new sort_order on public.subscription_plans so public pricing cards appear in this exact order.',
      impactSummary: [
        `${pendingOrderDiff.count} plan order position${pendingOrderDiff.count === 1 ? '' : 's'} updated`,
      ],
      confirmLabel: 'Save Order',
      variant: 'info',
    });
    if (!ok) return;

    setSavingOrder(true);
    try {
      const results = await Promise.all(
        pendingOrderDiff.changed.map((row) =>
          guardWrite(
            supabase
              .from('subscription_plans')
              .update({
                sort_order: row.sort_order,
                display_order: row.sort_order,
              })
              .eq('id', row.id)
              .select('id'),
            `Reorder plan ${row.id}`
          )
        )
      );
      const firstErr = results.find((r) => r.error)?.error;
      if (firstErr) {
        throw firstErr instanceof Error
          ? firstErr
          : new Error(String((firstErr as { message?: string }).message || 'Failed to reorder plans.'));
      }

      toast.success(
        `Saved display order for ${pendingOrderDiff.count} subscription plan${pendingOrderDiff.count === 1 ? '' : 's'}.`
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

  const openCreateEditor = () => {
    const nextSeq = modalSeq + 1;
    setModalSeq(nextSeq);
    const maxSort = nonFreeActivePlans.reduce(
      (m, p) => Math.max(m, p.sort_order),
      0
    );
    const initial = createDefaultPlanFormState(maxSort + 10, nextSeq);
    if (activeFilter === 'addons') {
      initial.is_addon = true;
      initial.plan_scope = 'addon_pack';
      initial.addon_type = 'custom';
      initial.addon_duration_mode = 'co_term_with_base';
      initial.addon_applies_to = 'account';
      initial.max_stack_qty = 1;
      initial.eligible_base_scope = 'any_including_free';
      initial.eligible_base_plan_ids = [];
      initial.prorate_coterm = true;
      initial.max_listings = { value: 0, unlimited: false };
      initial.max_real_estate_listings = { value: 0, unlimited: false };
      initial.real_estate_poly = false;
      initial.max_gallery_photos = { value: 0, unlimited: false };
      initial.max_360_views = { value: 0, unlimited: false };
      initial.online_payment = false;
      initial.shop_basket_checkout = false;
      initial.max_marketplace_items = { value: 0, unlimited: false };
      initial.restaurant_menu_ordering = false;
      initial.restaurant_table_booking = false;
      initial.max_menu_items = { value: 0, unlimited: false };
      initial.can_use_pos = false;
      initial.pnd_dispatch = false;
      initial.can_accept_bookings = false;
      initial.hotel_multi_room = false;
      initial.max_bookable_resources = { value: 0, unlimited: false };
      initial.can_use_seat_builder = false;
      initial.print_order = false;
      initial.print_custom_digital = false;
      initial.counter_qr_posters = false;
      initial.staffing_enabled = false;
      initial.max_staff = { value: 0, unlimited: false };
      initial.can_post_bulletin = false;
      initial.monthly_bulletin_posts = { value: 0, unlimited: false };
      initial.max_active_bulletins = { value: 0, unlimited: false };
      initial.max_images_per_post = 0;
      initial.allow_youtube = false;
      initial.featured_boost_enabled = false;
      initial.active_boost_slots = { value: 0, unlimited: false };
    }
    setModalState(initial);
  };

  const openEditEditor = (plan: PlanFormState) => {
    const nextSeq = modalSeq + 1;
    setModalSeq(nextSeq);
    setModalState({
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
    });
  };

  const handleSavePlan = async (
    nextState: PlanFormState,
    removedPriceIds: string[]
  ) => {
    // Immutability guard for default free baseline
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
        };

    const { planPayload, priceRows } = serializePlanFormState(enforcedState);
    const mutablePayload: Record<string, unknown> = { ...planPayload };

    setIsSaving(true);
    try {
      const stripMissingColumn = (errMsg: string): boolean => {
        const match = errMsg.match(
          /column ["']?([a-z0-9_]+)["']?(?: of relation| does not exist)/i
        );
        const schemaMatch = errMsg.match(
          /Could not find the ['"]([a-z0-9_]+)['"] column/i
        );
        const colName = match?.[1] || schemaMatch?.[1];
        if (colName && colName in mutablePayload) {
          delete mutablePayload[colName];
          return true;
        }
        return false;
      };

      let savedPlanId = enforcedState.id;

      if (savedPlanId) {
        let attempts = 0;
        let savedRow: Record<string, unknown> | null = null;
        let lastErr: { message: string } | null = null;

        while (attempts < 8) {
          const res = await supabase
            .from('subscription_plans')
            .update(mutablePayload)
            .eq('id', savedPlanId)
            .select()
            .single();

          if (!res.error && res.data) {
            savedRow = res.data as Record<string, unknown>;
            lastErr = null;
            break;
          }
          lastErr = res.error
            ? { message: res.error.message }
            : {
                message:
                  'Update blocked by permissions (RLS) or plan no longer exists.',
              };
          if (res.error && stripMissingColumn(res.error.message)) {
            attempts += 1;
            continue;
          }
          break;
        }

        if (lastErr || !savedRow?.id) {
          throw new Error(
            lastErr?.message || 'Unable to update subscription plan.'
          );
        }
        savedPlanId = String(savedRow.id);
      } else {
        let attempts = 0;
        let savedRow: Record<string, unknown> | null = null;
        let lastErr: { message: string } | null = null;

        while (attempts < 8) {
          const res = await supabase
            .from('subscription_plans')
            .insert(mutablePayload)
            .select()
            .single();

          if (!res.error && res.data) {
            savedRow = res.data as Record<string, unknown>;
            lastErr = null;
            break;
          }
          lastErr = res.error
            ? { message: res.error.message }
            : {
                message:
                  'Insert blocked by permissions (RLS) on subscription_plans.',
              };
          if (res.error && stripMissingColumn(res.error.message)) {
            attempts += 1;
            continue;
          }
          break;
        }

        if (lastErr || !savedRow?.id) {
          throw new Error(
            lastErr?.message || 'Unable to create subscription plan.'
          );
        }
        savedPlanId = String(savedRow.id);
      }

      // Sync public.subscription_plan_prices cleanly
      if (removedPriceIds.length > 0) {
        const { error: delErr } = await guardWrite(
          supabase
            .from('subscription_plan_prices')
            .delete()
            .eq('plan_id', savedPlanId)
            .in('id', removedPriceIds)
            .select('id'),
          'Remove deleted plan price slabs'
        );
        if (delErr) {
          throw delErr instanceof Error
            ? delErr
            : new Error(String((delErr as { message?: string }).message || 'Failed to delete removed price rows.'));
        }
      }

      // Write non-default rows first, then the default primary row so any partial unique is_default index never collides
      const orderedRows = [
        ...priceRows.filter((r) => !r.is_default),
        ...priceRows.filter((r) => r.is_default),
      ];

      // Clear existing is_default flags on kept rows if updating an existing plan
      if (enforcedState.id && orderedRows.some((r) => r.is_default)) {
        await supabase
          .from('subscription_plan_prices')
          .update({ is_default: false })
          .eq('plan_id', savedPlanId);
      }

      for (const row of orderedRows) {
        const rowPayload = {
          plan_id: savedPlanId,
          duration_label: row.duration_label,
          duration_days: row.duration_days,
          price_inr: row.price_inr,
          compare_at_inr: row.compare_at_inr,
          is_default: row.is_default,
          is_active: row.is_active,
          sort_order: row.sort_order,
        };

        if (row.id) {
          const { error: updPriceErr } = await guardWrite(
            supabase
              .from('subscription_plan_prices')
              .update(rowPayload)
              .eq('id', row.id)
              .eq('plan_id', savedPlanId)
              .select('id'),
            'Update plan price slab'
          );
          if (updPriceErr) {
            throw updPriceErr instanceof Error
              ? updPriceErr
              : new Error(String((updPriceErr as { message?: string }).message || 'Failed to update price slab.'));
          }
        } else {
          const { error: insPriceErr } = await guardWrite(
            supabase
              .from('subscription_plan_prices')
              .insert(rowPayload)
              .select('id'),
            'Insert plan price slab'
          );
          if (insPriceErr) {
            throw insPriceErr instanceof Error
              ? insPriceErr
              : new Error(String((insPriceErr as { message?: string }).message || 'Failed to insert price slab.'));
          }
        }
      }

      await loadData();
      setModalState(null);
      toast.success(
        `Saved "${enforcedState.title.trim()}" (${priceRows.length} duration slab${priceRows.length === 1 ? '' : 's'}).`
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
        ? 'Plan will be available for new subscriptions and renewals.'
        : 'Hides this plan from new signups while preserving existing subscribers.',
      impactSummary: [
        `Slug: ${plan.slug}`,
        `Duration slabs: ${plan.prices.length}`,
      ],
      confirmLabel: nextActive ? 'Activate Plan' : 'Pause Plan',
      variant: nextActive ? 'info' : 'warning',
    });
    if (!ok) return;

    try {
      const { data, error } = await supabase
        .from('subscription_plans')
        .update({ is_active: nextActive })
        .eq('id', plan.id)
        .select('id')
        .single();
      if (error || !data?.id) {
        throw new Error(
          error?.message || 'Permission denied or plan not found.'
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
        ? 'Moves this plan to Archived and disables new checkouts without breaking historical subscriber records.'
        : 'Restores this plan to the active catalog list (stays paused until you activate it).',
      confirmLabel: nextArchived ? 'Archive Plan' : 'Restore Plan',
      variant: nextArchived ? 'warning' : 'info',
    });
    if (!ok) return;

    try {
      const { data, error } = await supabase
        .from('subscription_plans')
        .update({
          is_archived: nextArchived,
          is_active: nextArchived ? false : plan.is_active,
          is_public_comparison: nextArchived ? false : plan.is_public_comparison,
        })
        .eq('id', plan.id)
        .select('id')
        .single();
      if (error || !data?.id) {
        throw new Error(
          error?.message || 'Permission denied or plan not found.'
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
        'Permanently deletes this plan and its duration price rows. Prefer Archiving if users have ever subscribed to this tier.',
      caution:
        'Deleting fails automatically if active user_subscriptions reference this plan.',
      impactSummary: [
        `Slug: ${plan.slug}`,
        `Deletes ${plan.prices.length} duration slab(s)`,
      ],
      confirmLabel: 'Delete Permanently',
      variant: 'danger',
    });
    if (!ok) return;

    setDeletingPlanId(plan.id);
    try {
      const { error } = await guardWrite(
        supabase
          .from('subscription_plans')
          .delete()
          .eq('id', plan.id)
          .eq('is_default_free', false)
          .select('id'),
        'Subscription plan'
      );
      if (error) {
        throw error instanceof Error
          ? error
          : new Error(String((error as { message?: string }).message || 'Unable to delete plan.'));
      }
      toast.info(`Deleted subscription plan "${plan.title}".`);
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

  const filterTabs: ReadonlyArray<{
    id: PlanFilterTab;
    label: string;
    count: number;
  }> = [
    { id: 'all', label: 'All', count: filterCounts.all },
    { id: 'base', label: 'Base Plans', count: filterCounts.base },
    { id: 'addons', label: 'Stackable Add-Ons', count: filterCounts.addons },
    { id: 'vip', label: 'Private / VIP', count: filterCounts.vip },
    { id: 'archived', label: 'Archived', count: filterCounts.archived },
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
      ? `Staff ×${formatQuotaLabel(plan.max_staff)}`
      : null;
    const isPrivate = plan.target_scope === 'selected_users';
    const isHidden =
      !isPrivate && (!plan.is_public_comparison || !plan.is_active);
    const addonCategoryLabel = plan.is_addon
      ? ADDON_TYPE_LABEL_MAP.get(plan.addon_type) || 'Add-On'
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
                  {(plan.is_featured || plan.is_popular) && !plan.is_archived && (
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
                {plan.prices.length} duration{plan.prices.length === 1 ? '' : 's'}
              </div>
            </div>
          </div>

          {(plan.tagline || plan.info) && (
            <p className="text-xs text-[var(--ps-text-muted)] line-clamp-2">
              {plan.tagline || plan.info}
            </p>
          )}

          {/* Duration Price Slabs Strip */}
          {plan.prices.length > 0 && (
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
                  Stack ×{Math.max(1, plan.max_stack_qty)}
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
              Roles: {plan.applicable_roles.join(', ') || 'owner'}
            </span>
          )}

          <div className="flex items-center gap-1.5">
            {!plan.is_archived && (
              <button
                type="button"
                onClick={() => void handleTogglePlanActive(plan)}
                title={plan.is_active ? 'Pause plan' : 'Activate plan'}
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
              title={plan.is_archived ? 'Restore plan' : 'Archive plan'}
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

      {modalState && (
        <SubscriptionPlanEditorModal
          key={`plan-editor-${modalSeq}`}
          open={Boolean(modalState)}
          initialState={modalState}
          existingPlans={existingSlugRefs}
          basePlans={basePlans}
          allCategories={categories}
          saving={isSaving}
          onClose={() => setModalState(null)}
          onSave={handleSavePlan}
        />
      )}

      {/* Header Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <BadgePercent className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
            <h2 className="text-sm font-bold text-[var(--ps-text)]">
              Subscription Plans &amp; Stackable Add-Ons Studio
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
            Unified 5-section plan designer syncing top-level caps, JSONB
            entitlements, features, limits &amp; multi-duration pricing slabs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={isLoading}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            data-testid="create-subscription-plan-btn"
            onClick={openCreateEditor}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-95 cursor-pointer shadow-2xs"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Plan</span>
          </button>
        </div>
      </div>

      {/* Pinned Default Free Tier Baseline + Shop Inventory Defaults */}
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
      </div>

      {/* Filter Tabs Above Plan List */}
      <div
        role="tablist"
        aria-label="Filter subscription plans"
        className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
      >
        {filterTabs.map((tab) => {
          const active = activeFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`plan-filter-tab-${tab.id}`}
              onClick={() => setActiveFilter(tab.id)}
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
            No plans in{' '}
            <strong className="text-[var(--ps-text)]">
              {filterTabs.find((t) => t.id === activeFilter)?.label}
            </strong>{' '}
            yet.
          </p>
          {activeFilter !== 'archived' && (
            <button
              type="button"
              onClick={openCreateEditor}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>
                {activeFilter === 'addons'
                  ? 'Create Stackable Add-On'
                  : 'Create Plan'}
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
                  dragLabel={`Reorder plan ${plan.title}`}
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
                Save Order to update public subscription card sequencing in
                Supabase.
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
