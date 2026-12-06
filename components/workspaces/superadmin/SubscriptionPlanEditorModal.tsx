'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crown,
  Eye,
  Gift,
  Infinity as InfinityIcon,
  Info,
  Layers,
  Loader2,
  Lock,
  Plus,
  Printer,
  Save,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
  Store,
  Tag,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { toast } from '@/components/ui/ToastProvider';
import { TargetUsersPicker } from '@/components/workspaces/superadmin/TargetUsersPicker';
import {
  ADDON_TYPE_OPTIONS,
  PLAN_ROLE_OPTIONS,
  PLAN_VERTICAL_OPTIONS,
  derivePlanHighlights,
  formatQuotaLabel,
  slugifyPlanTitle,
  type AddonTypeKey,
  type PlanFormState,
  type PlanPriceTierDraft,
  type PlanQuotaField,
} from '@/lib/subscriptions/plan-form-serializer';

export interface PlanCategoryOption {
  id: string;
  slug: string;
  display_name: string;
  parent_id: string | null;
  root_key?: string | null;
  depth?: number | null;
}

export interface ExistingPlanSlugRef {
  id: string;
  slug: string;
  title: string;
}

export interface SubscriptionPlanEditorModalProps {
  open: boolean;
  initialState: PlanFormState;
  existingPlans: ExistingPlanSlugRef[];
  allCategories: PlanCategoryOption[];
  saving: boolean;
  onClose: () => void;
  onSave: (
    nextState: PlanFormState,
    removedPriceIds: string[]
  ) => Promise<void>;
}

type EditorSectionId =
  | 'identity'
  | 'audience'
  | 'pricing'
  | 'capabilities'
  | 'preview';

const EDITOR_SECTIONS: ReadonlyArray<{
  id: EditorSectionId;
  shortLabel: string;
  fullLabel: string;
}> = [
  { id: 'identity', shortLabel: '1. Identity', fullLabel: '1. Identity & Visibility' },
  { id: 'audience', shortLabel: '2. Audience', fullLabel: '2. Audience & Scope' },
  { id: 'pricing', shortLabel: '3. Pricing', fullLabel: '3. Pricing & Trials' },
  { id: 'capabilities', shortLabel: '4. Capabilities', fullLabel: '4. Capabilities & Quotas' },
  { id: 'preview', shortLabel: '5. Preview', fullLabel: '5. Live /pricing Preview' },
];

const SLUG_REGEX = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const RESERVED_PLAN_SLUGS = new Set([
  'all',
  'admin',
  'api',
  'explore',
  'civic',
  'settings',
  'workspace',
]);

const PRICE_PRESETS: ReadonlyArray<{
  label: string;
  days: number;
  defaultPrice: number;
}> = [
  { label: '7 Days', days: 7, defaultPrice: 99 },
  { label: 'Monthly', days: 30, defaultPrice: 299 },
  { label: 'Quarterly', days: 90, defaultPrice: 799 },
  { label: 'Annual', days: 365, defaultPrice: 2999 },
];

const TRIAL_PRESETS = [0, 7, 14, 30] as const;

function validateSlug(
  slugRaw: string,
  existingPlans: ExistingPlanSlugRef[],
  editingId: string | null
): string | null {
  const slug = slugRaw.trim().toLowerCase();
  if (!slug) return 'Plan slug is required.';
  if (slug.length < 2 || slug.length > 60) {
    return 'Slug must be between 2 and 60 characters.';
  }
  if (!SLUG_REGEX.test(slug)) {
    return 'Use lowercase letters, numbers, hyphens, or underscores only.';
  }
  if (RESERVED_PLAN_SLUGS.has(slug)) {
    return `"${slug}" is a reserved system slug.`;
  }
  const dup = existingPlans.find(
    (p) => p.slug.toLowerCase() === slug && p.id !== editingId
  );
  if (dup) {
    return `Slug "${slug}" is already used by "${dup.title}".`;
  }
  return null;
}

/** Compact accessible pill switch (zero native checkbox chrome) */
function PillSwitch({
  checked,
  disabled = false,
  onChange,
  label,
  description,
  testId,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      data-testid={testId}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
        checked
          ? 'border-[var(--ps-accent)]/45 bg-[var(--ps-accent)]/8'
          : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
      } ${
        disabled
          ? 'opacity-55 cursor-not-allowed'
          : 'hover:border-[var(--ps-accent)]/60 cursor-pointer'
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-[var(--ps-text)] leading-tight">
          {label}
        </div>
        {description && (
          <div className="mt-0.5 text-[11px] text-[var(--ps-text-muted)] leading-snug">
            {description}
          </div>
        )}
      </div>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          checked
            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]'
            : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0.5'
          }`}
        />
      </span>
    </button>
  );
}

/** Compact numeric quota row paired with a sleek ∞ Unlimited toggle */
function QuotaCapRow({
  label,
  hint,
  quota,
  onChange,
  disabled = false,
  min = 0,
  max = 10000,
  testId,
}: {
  label: string;
  hint?: string;
  quota: PlanQuotaField;
  onChange: (next: PlanQuotaField) => void;
  disabled?: boolean;
  min?: number;
  max?: number;
  testId?: string;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 ${
        disabled ? 'opacity-50' : ''
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-[var(--ps-text)] leading-tight">
          {label}
        </div>
        {hint && (
          <div className="mt-0.5 text-[10.5px] text-[var(--ps-text-muted)] leading-snug">
            {hint}
          </div>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {!quota.unlimited ? (
          <input
            type="number"
            min={min}
            max={max}
            disabled={disabled}
            data-testid={testId}
            value={quota.value}
            onChange={(e) => {
              const parsed = parseInt(e.target.value, 10);
              const clamped = Number.isNaN(parsed)
                ? min
                : Math.min(max, Math.max(min, parsed));
              onChange({ value: clamped, unlimited: false });
            }}
            className="h-8 w-20 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-right font-mono text-xs font-bold tabular-nums text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none disabled:cursor-not-allowed"
          />
        ) : (
          <span className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 px-2.5 font-mono text-[11px] font-bold text-[var(--ps-accent)]">
            Unlimited
          </span>
        )}
        <button
          type="button"
          disabled={disabled}
          aria-pressed={quota.unlimited}
          title={quota.unlimited ? 'Switch to numeric cap' : 'Set unlimited (∞)'}
          onClick={() =>
            onChange({
              value: Math.max(min, quota.value || 5),
              unlimited: !quota.unlimited,
            })
          }
          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border text-xs font-bold transition-colors ${
            quota.unlimited
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
          } ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
        >
          <InfinityIcon className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function SubscriptionPlanEditorModal({
  open,
  initialState,
  existingPlans,
  allCategories,
  saving,
  onClose,
  onSave,
}: SubscriptionPlanEditorModalProps) {
  const isHydrated = useHydrated();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const [state, setState] = useState<PlanFormState>(initialState);
  const [activeSection, setActiveSection] = useState<EditorSectionId>('identity');
  const [removedPriceIds, setRemovedPriceIds] = useState<string[]>([]);
  const [priceSeq, setPriceSeq] = useState(1);
  const [highlightInput, setHighlightInput] = useState('');
  const [showCategoryPicker, setShowCategoryPicker] = useState(
    initialState.applicable_category_ids.length > 0
  );
  const [titleTouched, setTitleTouched] = useState(false);
  const [slugTouched, setSlugTouched] = useState(Boolean(initialState.id));
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [previewPriceKey, setPreviewPriceKey] = useState<string>(
    () =>
      initialState.prices.find((p) => p.is_default)?.localKey ||
      initialState.prices[0]?.localKey ||
      ''
  );

  const isDirty = useMemo(
    () =>
      JSON.stringify(state) !== JSON.stringify(initialState) ||
      removedPriceIds.length > 0,
    [state, initialState, removedPriceIds.length]
  );

  const requestClose = useCallback(async () => {
    if (saving) return;
    if (!isDirty) {
      onClose();
      return;
    }
    const discard = await confirm({
      title: 'Discard Unsaved Plan Changes?',
      description:
        'You have unsaved edits in this subscription plan. Closing now will discard those changes.',
      confirmLabel: 'Discard Changes',
      cancelLabel: 'Keep Editing',
      variant: 'warning',
    });
    if (discard) onClose();
  }, [confirm, isDirty, onClose, saving]);

  useModalLock(open, () => {
    void requestClose();
  });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        void requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, requestClose]);

  const slugError = useMemo(() => {
    if (state.is_default_free) return null;
    const candidate = slugifyPlanTitle(state.slug || state.title);
    return validateSlug(candidate, existingPlans, state.id);
  }, [state.is_default_free, state.slug, state.title, existingPlans, state.id]);

  const validationErrors = useMemo(() => {
    const errs: string[] = [];
    if (state.title.trim().length < 2) {
      errs.push('Plan Title must be at least 2 characters.');
    }
    if (slugError) {
      errs.push(slugError);
    }
    if (!state.is_default_free && state.prices.length === 0) {
      errs.push('Add at least one duration pricing slab.');
    }
    if (
      !state.is_default_free &&
      state.target_scope === 'selected_users' &&
      state.target_user_ids.length === 0
    ) {
      errs.push(
        'Select at least one VIP user when Target Audience is Private.'
      );
    }
    if (
      !state.is_default_free &&
      !state.is_addon &&
      (state.trial_days < 0 || state.trial_days > 365)
    ) {
      errs.push('Trial days must be between 0 and 365.');
    }
    return errs;
  }, [
    state.title,
    slugError,
    state.is_default_free,
    state.prices.length,
    state.target_scope,
    state.target_user_ids.length,
    state.is_addon,
    state.trial_days,
  ]);

  // Taxonomy tree helpers for optional category picker
  const rootCategories = useMemo(
    () => allCategories.filter((c) => !c.parent_id),
    [allCategories]
  );
  const childrenByParent = useMemo(() => {
    const map = new Map<string, PlanCategoryOption[]>();
    for (const c of allCategories) {
      if (!c.parent_id) continue;
      const list = map.get(c.parent_id) || [];
      list.push(c);
      map.set(c.parent_id, list);
    }
    return map;
  }, [allCategories]);

  // Switch between Base Plan & Stackable Add-On
  const handleSwitchPlanKind = (nextIsAddon: boolean) => {
    if (state.is_default_free || state.is_addon === nextIsAddon) return;
    setState((prev) => {
      if (nextIsAddon && !prev.id) {
        // Fresh unsaved plan switched to Add-On: zero out base defaults so only intended deltas are enabled
        return {
          ...prev,
          is_addon: true,
          plan_scope: 'addon_pack',
          addon_type: prev.addon_type || 'custom',
          trial_days: 0,
          auto_trial_on_approval: false,
          max_listings: { value: 0, unlimited: false },
          max_real_estate_listings: { value: 0, unlimited: false },
          real_estate_poly: false,
          max_gallery_photos: { value: 0, unlimited: false },
          max_360_views: { value: 0, unlimited: false },
          online_payment: false,
          shop_basket_checkout: false,
          max_marketplace_items: { value: 0, unlimited: false },
          restaurant_menu_ordering: false,
          restaurant_table_booking: false,
          max_menu_items: { value: 0, unlimited: false },
          can_use_pos: false,
          pnd_dispatch: false,
          can_accept_bookings: false,
          hotel_multi_room: false,
          max_bookable_resources: { value: 0, unlimited: false },
          can_use_seat_builder: false,
          print_order: false,
          print_custom_digital: false,
          counter_qr_posters: false,
          staffing_enabled: false,
          max_staff: { value: 0, unlimited: false },
          can_post_bulletin: false,
          monthly_bulletin_posts: { value: 0, unlimited: false },
          max_active_bulletins: { value: 0, unlimited: false },
          max_images_per_post: 0,
          allow_youtube: false,
          featured_boost_enabled: false,
          active_boost_slots: { value: 0, unlimited: false },
          auto_verify_listings: false,
          auto_verify_bulletins: false,
        };
      }
      return {
        ...prev,
        is_addon: nextIsAddon,
        plan_scope: nextIsAddon ? 'addon_pack' : 'merchant_all_in_one',
        trial_days: nextIsAddon ? 0 : prev.trial_days,
        auto_trial_on_approval: nextIsAddon ? false : prev.auto_trial_on_approval,
      };
    });
  };

  // Highlight chip builder
  const handleAddHighlight = () => {
    const trimmed = highlightInput.trim();
    if (!trimmed) return;
    if (state.highlights.includes(trimmed)) {
      setHighlightInput('');
      return;
    }
    setState((prev) => ({
      ...prev,
      highlights: [...prev.highlights, trimmed],
    }));
    setHighlightInput('');
  };

  const handleRemoveHighlight = (index: number) => {
    setState((prev) => ({
      ...prev,
      highlights: prev.highlights.filter((_, i) => i !== index),
    }));
  };

  // Roles toggle
  const toggleRole = (roleId: string) => {
    setState((prev) => {
      const exists = prev.applicable_roles.includes(roleId);
      const next = exists
        ? prev.applicable_roles.filter((r) => r !== roleId)
        : [...prev.applicable_roles, roleId];
      return {
        ...prev,
        applicable_roles: next.length > 0 ? next : ['owner'],
      };
    });
  };

  // Business verticals toggle
  const isAllVerticals =
    state.applicable_root_keys.length === 0 ||
    state.applicable_root_keys.includes('*');

  const toggleAllVerticals = () => {
    setState((prev) => ({
      ...prev,
      applicable_root_keys: ['*'],
      applicable_category_ids: [],
      applicable_categories: ['*'],
      applicable_subcategories: ['*'],
    }));
  };

  const toggleVerticalKey = (key: string) => {
    setState((prev) => {
      const base = prev.applicable_root_keys.filter((k) => k !== '*');
      const exists = base.includes(key);
      const next = exists ? base.filter((k) => k !== key) : [...base, key];
      return {
        ...prev,
        applicable_root_keys: next.length > 0 ? next : ['*'],
        applicable_categories: next.length > 0 ? next : ['*'],
      };
    });
  };

  const toggleCategoryId = (cat: PlanCategoryOption) => {
    setState((prev) => {
      const exists = prev.applicable_category_ids.includes(cat.id);
      const nextIds = exists
        ? prev.applicable_category_ids.filter((id) => id !== cat.id)
        : [...prev.applicable_category_ids, cat.id];
      return {
        ...prev,
        applicable_category_ids: nextIds,
      };
    });
  };

  // Pricing slab mutations
  const addPricePreset = (preset: {
    label: string;
    days: number;
    defaultPrice: number;
  }) => {
    const seq = priceSeq + 1;
    setPriceSeq(seq);
    const nextRow: PlanPriceTierDraft = {
      localKey: `slab-${seq}-${preset.days}`,
      duration_label: preset.label,
      duration_days: preset.days,
      price_inr: preset.defaultPrice,
      compare_at_inr: null,
      is_default: state.prices.length === 0,
      is_active: true,
      sort_order: (state.prices.length + 1) * 10,
    };
    setState((prev) => ({
      ...prev,
      prices: [...prev.prices, nextRow],
    }));
  };

  const updatePriceRow = (
    localKey: string,
    patch: Partial<PlanPriceTierDraft>
  ) => {
    setState((prev) => ({
      ...prev,
      prices: prev.prices.map((row) => {
        if (patch.is_default === true) {
          return row.localKey === localKey
            ? { ...row, ...patch, is_default: true, is_active: true }
            : { ...row, is_default: false };
        }
        return row.localKey === localKey ? { ...row, ...patch } : row;
      }),
    }));
  };

  const removePriceRow = (row: PlanPriceTierDraft) => {
    if (state.prices.length <= 1) {
      toast.warning('Each plan must keep at least one duration slab.');
      return;
    }
    if (row.id) {
      setRemovedPriceIds((prev) => [...prev, row.id!]);
    }
    setState((prev) => {
      const remaining = prev.prices.filter((p) => p.localKey !== row.localKey);
      if (!remaining.some((p) => p.is_default) && remaining.length > 0) {
        const firstActiveIdx = remaining.findIndex((p) => p.is_active);
        const idx = firstActiveIdx >= 0 ? firstActiveIdx : 0;
        remaining[idx] = { ...remaining[idx], is_default: true };
      }
      return { ...prev, prices: remaining };
    });
  };

  // Submit flow
  const handleSaveClick = async () => {
    setSubmitAttempted(true);
    if (validationErrors.length > 0) {
      if (state.title.trim().length < 2 || slugError) {
        setActiveSection('identity');
      } else if (
        !state.is_default_free &&
        state.target_scope === 'selected_users' &&
        state.target_user_ids.length === 0
      ) {
        setActiveSection('audience');
      } else {
        setActiveSection('pricing');
      }
      toast.error(validationErrors[0]);
      return;
    }

    const cleanTitle = state.title.trim();
    const cleanSlug = state.is_default_free
      ? state.slug
      : slugifyPlanTitle(state.slug || cleanTitle);
    const primarySlab =
      state.prices.find((p) => p.is_default && p.is_active) ||
      state.prices.find((p) => p.is_default) ||
      state.prices[0];

    const confirmed = await confirm({
      title: state.id
        ? `Save Changes to "${cleanTitle}"?`
        : `Create ${state.is_addon ? 'Stackable Add-On' : 'Subscription Plan'} "${cleanTitle}"?`,
      description:
        'Synchronizes subscription_plans (columns, entitlements, features & limits JSONB) and subscription_plan_prices atomically.',
      impactSummary: [
        `Type: ${state.is_default_free ? 'Default Free Baseline' : state.is_addon ? `Stackable Add-On (${state.addon_type})` : 'Base Subscription Plan'}`,
        `Slug: ${cleanSlug} · Status: ${state.is_active ? 'Active' : 'Inactive'}`,
        state.is_default_free
          ? 'Price: ₹0 / Free Forever'
          : `Primary Price: ₹${primarySlab?.price_inr ?? 0} / ${primarySlab?.duration_label ?? '30d'} (${state.prices.length} slab${state.prices.length === 1 ? '' : 's'})`,
      ],
      confirmLabel: state.id ? 'Save Plan' : 'Create Plan',
      cancelLabel: 'Back to Editor',
      variant: 'info',
    });
    if (!confirmed) return;

    await onSave(
      { ...state, title: cleanTitle, slug: cleanSlug },
      removedPriceIds
    );
  };

  // Live Preview derived data
  const activePreviewPrices = useMemo(
    () => state.prices.filter((p) => p.is_active),
    [state.prices]
  );
  const resolvedPreviewPrice = useMemo(() => {
    return (
      activePreviewPrices.find((p) => p.localKey === previewPriceKey) ||
      activePreviewPrices.find((p) => p.is_default) ||
      activePreviewPrices[0] ||
      state.prices[0]
    );
  }, [activePreviewPrices, previewPriceKey, state.prices]);

  const previewHighlights = useMemo(() => derivePlanHighlights(state), [state]);

  const activeCapabilitySummary = useMemo(() => {
    const chips: string[] = [];
    if (state.max_listings.unlimited || state.max_listings.value > 0) {
      chips.push(`Storefronts: ${formatQuotaLabel(state.max_listings)}`);
    }
    if (
      state.max_real_estate_listings.unlimited ||
      state.max_real_estate_listings.value > 0
    ) {
      chips.push(`Properties: ${formatQuotaLabel(state.max_real_estate_listings)}`);
    }
    if (state.can_use_pos) chips.push('POS Counter');
    if (state.online_payment) chips.push('Online UPI');
    if (state.pnd_dispatch) chips.push('PnD Dispatch');
    if (state.can_accept_bookings) {
      chips.push(`Bookings (${formatQuotaLabel(state.max_bookable_resources)})`);
    }
    if (state.can_use_seat_builder) chips.push('2D Seat Map');
    if (state.print_order) chips.push('Print Suite');
    if (state.staffing_enabled) {
      chips.push(`Staff ×${formatQuotaLabel(state.max_staff)}`);
    }
    if (state.can_post_bulletin) {
      chips.push(`Bulletins: ${formatQuotaLabel(state.monthly_bulletin_posts)}/mo`);
    }
    if (state.featured_boost_enabled) {
      chips.push(`Boosts ×${formatQuotaLabel(state.active_boost_slots)}`);
    }
    return chips;
  }, [state]);

  const isPrivateTarget = state.target_scope === 'selected_users';

  if (!isHydrated || typeof document === 'undefined') return null;

  return createPortal(
    <>
      {confirmDialog}
      <AnimatePresence>
        {open && (
          <motion.div
            key="subscription-plan-editor-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => void requestClose()}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-2 sm:p-4 overscroll-none"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={
                state.id
                  ? `Edit Plan: ${state.title || 'Subscription Plan'}`
                  : 'Create Subscription Plan'
              }
              data-testid="subscription-plan-editor-modal"
              initial={{ opacity: 0, y: 14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.98 }}
              transition={{ type: 'spring', damping: 28, stiffness: 340 }}
              onClick={(e) => e.stopPropagation()}
              className="relative flex w-full max-w-4xl max-h-[92dvh] flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
            >
              {/* Sticky Header + 5-Section Horizontal Pill Rail */}
              <div className="shrink-0 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 pt-3.5 pb-2.5 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm sm:text-base font-extrabold tracking-tight text-[var(--ps-text)] truncate">
                        {state.id
                          ? `Edit Plan: ${state.title || 'Untitled Plan'}`
                          : 'Create Subscription Plan'}
                      </h2>
                      {state.is_default_free ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                          <Lock className="h-2.5 w-2.5" />
                          <span>Protected Free Baseline</span>
                        </span>
                      ) : state.is_addon ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-indigo-500/35 bg-indigo-500/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
                          <Layers className="h-2.5 w-2.5" />
                          <span>Stackable Add-On</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--ps-accent)]">
                          <Crown className="h-2.5 w-2.5" />
                          <span>Base Plan</span>
                        </span>
                      )}
                      {isPrivateTarget && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-violet-500/35 bg-violet-500/12 px-2 py-0.5 text-[10px] font-bold text-violet-700 dark:text-violet-300">
                          <UserCheck className="h-2.5 w-2.5" />
                          <span>Private VIP</span>
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                      Unified 3-way sync across plan columns, entitlements,
                      features, limits &amp; multi-duration pricing slabs.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void requestClose()}
                    aria-label="Close plan editor"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* 5-Section Pill Rail */}
                <div
                  role="tablist"
                  aria-label="Subscription plan editor sections"
                  className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
                >
                  {EDITOR_SECTIONS.map((sec) => {
                    const active = activeSection === sec.id;
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-testid={`plan-editor-tab-${sec.id}`}
                        onClick={() => setActiveSection(sec.id)}
                        className={`h-8 shrink-0 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-2xs'
                            : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                        }`}
                      >
                        <span className="sm:hidden">{sec.shortLabel}</span>
                        <span className="hidden sm:inline">{sec.fullLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Validation Summary Banner (strictly after submitAttempted) */}
              {submitAttempted && validationErrors.length > 0 && (
                <div
                  role="alert"
                  className="mx-4 mt-3 shrink-0 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>Please resolve before saving:</span>
                  </div>
                  <ul className="mt-1 list-disc pl-5 space-y-0.5 text-[11px]">
                    {validationErrors.map((err) => (
                      <li key={err}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Scrollable Body */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-4">
                {/* ==========================================================
                    SECTION 1 — IDENTITY & VISIBILITY
                   ========================================================== */}
                {activeSection === 'identity' && (
                  <div
                    data-testid="plan-section-identity"
                    className="space-y-4"
                  >
                    {/* Plan Type Switcher */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-[var(--ps-text)]">
                            Plan Classification
                          </div>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            Choose whether this tier replaces a user&apos;s base
                            plan or stacks additively on top of any active tier.
                          </p>
                        </div>

                        {state.is_default_free ? (
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                            <Lock className="h-3 w-3" />
                            <span>Protected Free Baseline</span>
                          </span>
                        ) : (
                          <div className="inline-flex rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                            <button
                              type="button"
                              data-testid="plan-kind-base"
                              onClick={() => handleSwitchPlanKind(false)}
                              className={`h-8 rounded-md px-3 text-xs font-bold transition-colors cursor-pointer ${
                                !state.is_addon
                                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              Base Plan
                            </button>
                            <button
                              type="button"
                              data-testid="plan-kind-addon"
                              onClick={() => handleSwitchPlanKind(true)}
                              className={`h-8 rounded-md px-3 text-xs font-bold transition-colors cursor-pointer ${
                                state.is_addon
                                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              Stackable Add-On
                            </button>
                          </div>
                        )}
                      </div>

                      {state.is_addon && !state.is_default_free && (
                        <div className="grid grid-cols-1 gap-3 border-t border-[var(--ps-border)]/70 pt-3 sm:grid-cols-2 sm:items-end">
                          <CustomSelectModal
                            label="Add-On Category"
                            testId="plan-addon-type-select"
                            value={state.addon_type}
                            onChange={(val) =>
                              setState((prev) => ({
                                ...prev,
                                addon_type: val as AddonTypeKey,
                              }))
                            }
                            options={ADDON_TYPE_OPTIONS.map((o) => ({
                              value: o.value,
                              label: o.label,
                              description: o.description,
                            }))}
                            triggerClassName="min-h-0 h-9 py-0"
                          />
                          <div className="flex items-start gap-2 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-[11px] text-indigo-800 dark:text-indigo-200">
                            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>
                              Stacks cleanly on top of any Base Plan or the Free
                              Tier without replacing existing entitlements.
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Title, Slug, Tagline, Info */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          Plan Title <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={state.title}
                          data-testid="plan-title-input"
                          onBlur={() => setTitleTouched(true)}
                          onChange={(e) => {
                            const nextTitle = e.target.value;
                            setTitleTouched(true);
                            setState((prev) => ({
                              ...prev,
                              title: nextTitle,
                              slug:
                                !prev.id && !slugTouched && !prev.is_default_free
                                  ? slugifyPlanTitle(nextTitle)
                                  : prev.slug,
                            }));
                          }}
                          placeholder="e.g., Business Growth Pro"
                          className={`h-9 w-full rounded-xl border bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:outline-none ${
                            (titleTouched || submitAttempted) &&
                            state.title.trim().length < 2
                              ? 'border-rose-500'
                              : 'border-[var(--ps-border)] focus:border-[var(--ps-accent)]'
                          }`}
                        />
                        {(titleTouched || submitAttempted) &&
                          state.title.trim().length < 2 && (
                            <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                              Plan Title must be at least 2 characters.
                            </p>
                          )}
                      </div>

                      <div>
                        <label className="mb-1 flex items-center justify-between text-xs font-semibold text-[var(--ps-text)]">
                          <span>
                            Slug <span className="text-rose-500">*</span>
                          </span>
                          {state.is_default_free && (
                            <span className="text-[10px] font-medium text-[var(--ps-text-muted)]">
                              Locked for Free Baseline
                            </span>
                          )}
                        </label>
                        <input
                          type="text"
                          value={state.slug}
                          disabled={state.is_default_free}
                          data-testid="plan-slug-input"
                          onBlur={() => setSlugTouched(true)}
                          onChange={(e) => {
                            setSlugTouched(true);
                            setState((prev) => ({
                              ...prev,
                              slug: e.target.value.toLowerCase(),
                            }));
                          }}
                          placeholder="business-growth-pro"
                          className={`h-9 w-full rounded-xl border px-3 font-mono text-xs focus:outline-none ${
                            state.is_default_free
                              ? 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] cursor-not-allowed'
                              : (slugTouched || submitAttempted) && slugError
                                ? 'border-rose-500 bg-[var(--ps-bg)] text-[var(--ps-text)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] focus:border-[var(--ps-accent)]'
                          }`}
                        />
                        {(slugTouched || submitAttempted) && slugError && (
                          <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                            {slugError}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          Tagline (1-line subtitle)
                        </label>
                        <input
                          type="text"
                          value={state.tagline}
                          onChange={(e) =>
                            setState((prev) => ({
                              ...prev,
                              tagline: e.target.value,
                            }))
                          }
                          placeholder="Best for growing local shops & restaurants"
                          className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          Sort Order
                        </label>
                        <input
                          type="number"
                          min={0}
                          disabled={state.is_default_free}
                          value={state.sort_order}
                          onChange={(e) =>
                            setState((prev) => ({
                              ...prev,
                              sort_order: Math.max(
                                0,
                                parseInt(e.target.value, 10) || 0
                              ),
                            }))
                          }
                          className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs tabular-nums text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none disabled:opacity-60"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                        Description
                      </label>
                      <textarea
                        rows={2}
                        value={state.info}
                        onChange={(e) =>
                          setState((prev) => ({ ...prev, info: e.target.value }))
                        }
                        placeholder="Concise summary displayed on /pricing and plan upgrade modals."
                        className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                    </div>

                    {/* Highlights Chip Builder */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-[var(--ps-text)]">
                            Card Highlights (Optional Custom Bullets)
                          </div>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            Leave blank to auto-derive crisp bullets directly
                            from enabled capabilities &amp; quotas.
                          </p>
                        </div>
                        {state.highlights.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setState((prev) => ({ ...prev, highlights: [] }))
                            }
                            className="h-7 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                          >
                            Reset to Auto
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={highlightInput}
                          onChange={(e) => setHighlightInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddHighlight();
                            }
                          }}
                          placeholder="Type a highlight bullet and press Enter…"
                          className="h-8 flex-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleAddHighlight}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--btn-primary-bg)] px-3 text-xs font-semibold text-[var(--btn-primary-fg)] cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add</span>
                        </button>
                      </div>

                      {state.highlights.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {state.highlights.map((item, idx) => (
                            <span
                              key={`${item}-${idx}`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--ps-text)]"
                            >
                              <span>{item}</span>
                              <button
                                type="button"
                                aria-label={`Remove highlight ${item}`}
                                onClick={() => handleRemoveHighlight(idx)}
                                className="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--ps-text-muted)] hover:text-rose-600 cursor-pointer"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Visibility Toggles */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Visibility &amp; Merchandising
                        </h3>
                        {isPrivateTarget && (
                          <span className="text-[11px] font-medium text-violet-700 dark:text-violet-300">
                            Public toggles disabled for Targeted VIP plans
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <PillSwitch
                          label={
                            state.is_default_free
                              ? 'Active (Always On for Baseline)'
                              : 'Active (Open for Subscription)'
                          }
                          description="Users can subscribe or renew onto this plan."
                          checked={state.is_default_free ? true : state.is_active}
                          disabled={state.is_default_free}
                          onChange={(next) =>
                            setState((prev) => ({ ...prev, is_active: next }))
                          }
                          testId="plan-toggle-active"
                        />
                        <PillSwitch
                          label="Show on /pricing Comparison"
                          description={
                            isPrivateTarget
                              ? 'Hidden automatically because plan is Private VIP.'
                              : 'Visible in the public /pricing grid & comparison table.'
                          }
                          checked={!isPrivateTarget && state.is_public_comparison}
                          disabled={isPrivateTarget}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              is_public_comparison: next,
                              is_featured: next ? prev.is_featured : false,
                            }))
                          }
                          testId="plan-toggle-public-comparison"
                        />
                        <PillSwitch
                          label="Homepage Featured Highlight"
                          description={
                            isPrivateTarget
                              ? 'Unavailable for Private VIP plans.'
                              : 'Highlights this tier with an accent ring & spotlight.'
                          }
                          checked={
                            !isPrivateTarget &&
                            state.is_public_comparison &&
                            state.is_featured
                          }
                          disabled={isPrivateTarget || !state.is_public_comparison}
                          onChange={(next) =>
                            setState((prev) => ({ ...prev, is_featured: next }))
                          }
                          testId="plan-toggle-featured"
                        />
                        <PillSwitch
                          label="Popular Badge"
                          description='Displays a "Most Popular" badge on the card.'
                          checked={state.is_popular}
                          onChange={(next) =>
                            setState((prev) => ({ ...prev, is_popular: next }))
                          }
                          testId="plan-toggle-popular"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* ==========================================================
                    SECTION 2 — AUDIENCE & SCOPE
                   ========================================================== */}
                {activeSection === 'audience' && (
                  <div
                    data-testid="plan-section-audience"
                    className="space-y-4"
                  >
                    {/* Applicable Roles */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5">
                      <div>
                        <h3 className="text-xs font-bold text-[var(--ps-text)]">
                          Applicable Partner Roles
                        </h3>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Determines which user roles see this plan as eligible
                          during upgrade flows.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {PLAN_ROLE_OPTIONS.map((roleOpt) => {
                          const selected = state.applicable_roles.includes(
                            roleOpt.id
                          );
                          return (
                            <button
                              key={roleOpt.id}
                              type="button"
                              onClick={() => toggleRole(roleOpt.id)}
                              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                                selected
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              {selected && <Check className="h-3 w-3" />}
                              <span>{roleOpt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Business Verticals + Expandable Category Picker */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-bold text-[var(--ps-text)]">
                            Business Verticals (Root Keys)
                          </h3>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            Choose &ldquo;All Verticals&rdquo; for unified
                            multi-vertical plans or pick specific verticals.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={toggleAllVerticals}
                          className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors cursor-pointer ${
                            isAllVerticals
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                          }`}
                        >
                          {isAllVerticals && <Check className="h-3.5 w-3.5" />}
                          <span>All Verticals (*)</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {PLAN_VERTICAL_OPTIONS.map((v) => {
                          const selected =
                            !isAllVerticals &&
                            state.applicable_root_keys.includes(v.key);
                          return (
                            <button
                              key={v.key}
                              type="button"
                              onClick={() => toggleVerticalKey(v.key)}
                              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                                selected
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                  : isAllVerticals
                                    ? 'border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/8 text-[var(--ps-text)]'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              {(selected || isAllVerticals) && (
                                <Check className="h-3 w-3" />
                              )}
                              <span>{v.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Optional Expandable Category Picker */}
                      {rootCategories.length > 0 && (
                        <div className="border-t border-[var(--ps-border)]/70 pt-2.5">
                          <button
                            type="button"
                            onClick={() => setShowCategoryPicker((v) => !v)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                          >
                            {showCategoryPicker ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                            <span>
                              Specific Categories (Optional)
                              {state.applicable_category_ids.length > 0
                                ? ` · ${state.applicable_category_ids.length} selected`
                                : ''}
                            </span>
                          </button>

                          {showCategoryPicker && (
                            <div className="mt-2.5 max-h-52 space-y-2 overflow-y-auto overscroll-contain rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
                              {rootCategories.map((root) => {
                                const children =
                                  childrenByParent.get(root.id) || [];
                                const rootChecked =
                                  state.applicable_category_ids.includes(root.id);
                                return (
                                  <div
                                    key={root.id}
                                    className="space-y-1.5 rounded-lg border border-[var(--ps-border)]/70 bg-[var(--ps-bg)] p-2"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => toggleCategoryId(root)}
                                      className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11px] font-semibold cursor-pointer ${
                                        rootChecked
                                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                                      }`}
                                    >
                                      {rootChecked && (
                                        <Check className="h-3 w-3" />
                                      )}
                                      <span>{root.display_name}</span>
                                    </button>
                                    {children.length > 0 && (
                                      <div className="flex flex-wrap gap-1 pl-2">
                                        {children.map((child) => {
                                          const childChecked =
                                            state.applicable_category_ids.includes(
                                              child.id
                                            );
                                          return (
                                            <button
                                              key={child.id}
                                              type="button"
                                              onClick={() =>
                                                toggleCategoryId(child)
                                              }
                                              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[10.5px] font-medium cursor-pointer ${
                                                childChecked
                                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                              }`}
                                            >
                                              {childChecked && (
                                                <Check className="h-2.5 w-2.5" />
                                              )}
                                              <span>{child.display_name}</span>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Target Audience (Public vs Targeted VIP) */}
                    {!state.is_default_free && (
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                              <UserCheck className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                              <span>Target Audience</span>
                            </h3>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Private VIP plans are automatically hidden from
                              public /pricing and marked as custom plans.
                            </p>
                          </div>

                          <div className="inline-flex rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                            <button
                              type="button"
                              onClick={() =>
                                setState((prev) => ({
                                  ...prev,
                                  target_scope: 'public',
                                  target_user_ids: [],
                                }))
                              }
                              className={`h-8 rounded-md px-3 text-xs font-semibold transition-colors cursor-pointer ${
                                state.target_scope === 'public'
                                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              Public (Everyone)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setState((prev) => ({
                                  ...prev,
                                  target_scope: 'selected_users',
                                  is_public_comparison: false,
                                  is_featured: false,
                                  is_custom_plan: true,
                                }))
                              }
                              className={`h-8 rounded-md px-3 text-xs font-semibold transition-colors cursor-pointer ${
                                state.target_scope === 'selected_users'
                                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              Targeted VIP Users (Private)
                            </button>
                          </div>
                        </div>

                        {state.target_scope === 'selected_users' && (
                          <TargetUsersPicker
                            selectedUserIds={state.target_user_ids}
                            applicableRoles={state.applicable_roles}
                            onChange={(nextIds) =>
                              setState((prev) => ({
                                ...prev,
                                target_user_ids: nextIds,
                              }))
                            }
                            disabled={saving}
                          />
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* ==========================================================
                    SECTION 3 — PRICING, DURATIONS & TRIALS
                   ========================================================== */}
                {activeSection === 'pricing' && (
                  <div
                    data-testid="plan-section-pricing"
                    className="space-y-4"
                  >
                    {state.is_default_free ? (
                      <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 flex items-start gap-3">
                        <Lock className="h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-300 mt-0.5" />
                        <div className="space-y-1">
                          <h3 className="text-xs font-extrabold text-emerald-900 dark:text-emerald-200">
                            ₹0 / Free Forever (Locked Baseline)
                          </h3>
                          <p className="text-xs text-emerald-800/90 dark:text-emerald-200/80">
                            The Default Free Tier is permanently priced at ₹0
                            and automatically inherited by unsubscribed or
                            expired accounts. Edit its quotas in Section 4.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* Multi-Duration Slabs */}
                        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h3 className="text-xs font-bold text-[var(--ps-text)]">
                                Multi-Duration Pricing Slabs
                              </h3>
                              <p className="text-[11px] text-[var(--ps-text-muted)]">
                                The slab marked <strong>Primary</strong> syncs
                                to parent <code className="font-mono">price_inr</code>{' '}
                                &amp; <code className="font-mono">duration_days</code>.
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {PRICE_PRESETS.map((preset) => (
                                <button
                                  key={preset.days}
                                  type="button"
                                  onClick={() => addPricePreset(preset)}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
                                >
                                  <Plus className="h-3 w-3" />
                                  <span>
                                    {preset.label} ({preset.days}d)
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="space-y-2">
                            {state.prices.map((row) => (
                              <div
                                key={row.localKey}
                                className={`rounded-xl border p-2.5 transition-colors ${
                                  row.is_default
                                    ? 'border-[var(--ps-accent)]/55 bg-[var(--ps-accent)]/6'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                                }`}
                              >
                                <div className="grid grid-cols-2 gap-2 sm:grid-cols-12 sm:items-end">
                                  <div className="col-span-2 sm:col-span-3">
                                    <label className="mb-1 block text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                                      Duration Label
                                    </label>
                                    <input
                                      type="text"
                                      value={row.duration_label}
                                      onChange={(e) =>
                                        updatePriceRow(row.localKey, {
                                          duration_label: e.target.value,
                                        })
                                      }
                                      placeholder="Monthly"
                                      className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                                    />
                                  </div>

                                  <div className="sm:col-span-2">
                                    <label className="mb-1 block text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                                      Days
                                    </label>
                                    <input
                                      type="number"
                                      min={1}
                                      value={row.duration_days}
                                      onChange={(e) =>
                                        updatePriceRow(row.localKey, {
                                          duration_days: Math.max(
                                            1,
                                            parseInt(e.target.value, 10) || 1
                                          ),
                                        })
                                      }
                                      className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-xs font-bold tabular-nums text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                                    />
                                  </div>

                                  <div className="sm:col-span-2">
                                    <label className="mb-1 block text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                                      Price (₹)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      value={row.price_inr}
                                      onChange={(e) =>
                                        updatePriceRow(row.localKey, {
                                          price_inr: Math.max(
                                            0,
                                            parseInt(e.target.value, 10) || 0
                                          ),
                                        })
                                      }
                                      className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-xs font-bold tabular-nums text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                                    />
                                  </div>

                                  <div className="sm:col-span-2">
                                    <label className="mb-1 block text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                                      Compare-At (₹)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      value={row.compare_at_inr ?? ''}
                                      placeholder="Optional"
                                      onChange={(e) => {
                                        const raw = e.target.value.trim();
                                        updatePriceRow(row.localKey, {
                                          compare_at_inr: raw
                                            ? Math.max(0, parseInt(raw, 10) || 0)
                                            : null,
                                        });
                                      }}
                                      className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-xs tabular-nums text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                                    />
                                  </div>

                                  <div className="col-span-2 sm:col-span-3 flex items-center justify-end gap-1.5 pt-1 sm:pt-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updatePriceRow(row.localKey, {
                                          is_default: true,
                                        })
                                      }
                                      className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition-colors cursor-pointer ${
                                        row.is_default
                                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                      }`}
                                    >
                                      {row.is_default && (
                                        <Check className="h-3 w-3" />
                                      )}
                                      <span>
                                        {row.is_default ? 'Primary' : 'Set Primary'}
                                      </span>
                                    </button>

                                    <button
                                      type="button"
                                      disabled={row.is_default}
                                      onClick={() =>
                                        updatePriceRow(row.localKey, {
                                          is_active: !row.is_active,
                                        })
                                      }
                                      title={
                                        row.is_active
                                          ? 'Active slab'
                                          : 'Hidden slab'
                                      }
                                      className={`h-8 rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
                                        row.is_active
                                          ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                      } ${
                                        row.is_default
                                          ? 'opacity-65 cursor-not-allowed'
                                          : 'cursor-pointer'
                                      }`}
                                    >
                                      {row.is_active ? 'On' : 'Off'}
                                    </button>

                                    <button
                                      type="button"
                                      aria-label={`Remove ${row.duration_label} slab`}
                                      onClick={() => removePriceRow(row)}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300 cursor-pointer"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Trials & Grace Period (Base Plans only) */}
                        {!state.is_addon && (
                          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3">
                            <div className="flex items-center gap-2">
                              <Gift className="h-4 w-4 text-[var(--ps-accent)]" />
                              <div>
                                <h3 className="text-xs font-bold text-[var(--ps-text)]">
                                  Free Trial &amp; Grace Period
                                </h3>
                                <p className="text-[11px] text-[var(--ps-text-muted)]">
                                  One-time trial per user enforced server-side
                                  via <code className="font-mono">start_plan_trial</code>.
                                </p>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <div className="space-y-1.5">
                                <label className="block text-xs font-semibold text-[var(--ps-text)]">
                                  Trial Days
                                </label>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {TRIAL_PRESETS.map((days) => (
                                    <button
                                      key={days}
                                      type="button"
                                      onClick={() =>
                                        setState((prev) => ({
                                          ...prev,
                                          trial_days: days,
                                          auto_trial_on_approval:
                                            days > 0
                                              ? prev.auto_trial_on_approval
                                              : false,
                                        }))
                                      }
                                      className={`h-8 rounded-lg border px-2.5 text-xs font-semibold cursor-pointer ${
                                        state.trial_days === days
                                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                      }`}
                                    >
                                      {days === 0 ? 'None' : `${days}d`}
                                    </button>
                                  ))}
                                  <input
                                    type="number"
                                    min={0}
                                    max={365}
                                    value={state.trial_days}
                                    onChange={(e) => {
                                      const val = Math.min(
                                        365,
                                        Math.max(0, parseInt(e.target.value, 10) || 0)
                                      );
                                      setState((prev) => ({
                                        ...prev,
                                        trial_days: val,
                                        auto_trial_on_approval:
                                          val > 0
                                            ? prev.auto_trial_on_approval
                                            : false,
                                      }));
                                    }}
                                    className="h-8 w-20 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-right font-mono text-xs font-bold tabular-nums text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                                  />
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <label className="block text-xs font-semibold text-[var(--ps-text)]">
                                  Grace Period Days
                                </label>
                                <div className="flex items-center gap-2">
                                  <input
                                    type="number"
                                    min={0}
                                    max={90}
                                    value={state.grace_period_days}
                                    onChange={(e) =>
                                      setState((prev) => ({
                                        ...prev,
                                        grace_period_days: Math.min(
                                          90,
                                          Math.max(
                                            0,
                                            parseInt(e.target.value, 10) || 0
                                          )
                                        ),
                                      }))
                                    }
                                    className="h-8 w-24 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-right font-mono text-xs font-bold tabular-nums text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                                  />
                                  <span className="text-[11px] text-[var(--ps-text-muted)]">
                                    days before soft-expiry downgrade
                                  </span>
                                </div>
                              </div>
                            </div>

                            <PillSwitch
                              label="Auto-start trial on first partner KYC approval"
                              description="Enrolls newly approved partners matching this plan's roles (requires Trial Days > 0)."
                              checked={
                                state.trial_days > 0 &&
                                state.auto_trial_on_approval
                              }
                              disabled={state.trial_days <= 0}
                              onChange={(next) =>
                                setState((prev) => ({
                                  ...prev,
                                  auto_trial_on_approval: next,
                                }))
                              }
                            />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* ==========================================================
                    SECTION 4 — CAPABILITIES & QUOTAS MATRIX
                   ========================================================== */}
                {activeSection === 'capabilities' && (
                  <div
                    data-testid="plan-section-capabilities"
                    className="space-y-3.5"
                  >
                    {state.is_addon && (
                      <div className="flex items-start gap-2.5 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3.5 py-2.5 text-xs text-indigo-800 dark:text-indigo-200">
                        <Layers className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                          <strong>Add-On Mode:</strong> Toggle only the extra
                          features or bonus slots this pack adds on top of the
                          user&apos;s base plan. Unchecked features and 0-slot
                          fields will never overwrite the base plan.
                        </span>
                      </div>
                    )}

                    {/* 4 Compact Sub-Cards */}
                    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
                      {/* Sub-Card 1: Storefronts & Media */}
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/45 p-3.5 space-y-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                          <Store className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>Storefronts &amp; Media</span>
                        </div>
                        <QuotaCapRow
                          label="Active Storefronts"
                          hint="Permanent business listing slots"
                          quota={state.max_listings}
                          onChange={(q) =>
                            setState((prev) => ({ ...prev, max_listings: q }))
                          }
                          testId="quota-max-listings"
                        />
                        <QuotaCapRow
                          label="Real Estate Property Slots"
                          hint="Reusable active Sale/Rent slots (0 = Pay-Per only)"
                          quota={state.max_real_estate_listings}
                          onChange={(q) =>
                            setState((prev) => ({
                              ...prev,
                              max_real_estate_listings: q,
                            }))
                          }
                          testId="quota-max-real-estate"
                        />
                        <PillSwitch
                          label="Real Estate Boundary Polygons"
                          description="Interactive plot boundary overlays & area readout"
                          checked={state.real_estate_poly}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              real_estate_poly: next,
                            }))
                          }
                        />
                        <QuotaCapRow
                          label="Gallery Photos / Listing"
                          hint="4:3 WebP storefront photos per listing"
                          min={state.is_addon ? 0 : 1}
                          quota={state.max_gallery_photos}
                          onChange={(q) =>
                            setState((prev) => ({
                              ...prev,
                              max_gallery_photos: q,
                            }))
                          }
                        />
                        <QuotaCapRow
                          label="360° Virtual Tour Views"
                          hint="Equirectangular 360° panoramas per listing"
                          quota={state.max_360_views}
                          onChange={(q) =>
                            setState((prev) => ({ ...prev, max_360_views: q }))
                          }
                        />
                      </div>

                      {/* Sub-Card 2: Commerce & POS */}
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/45 p-3.5 space-y-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                          <Tag className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>Commerce &amp; POS</span>
                        </div>
                        <PillSwitch
                          label="Online Payments / Protected UPI"
                          description="Accept direct & escrow-protected UPI checkout"
                          checked={state.online_payment}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              online_payment: next,
                            }))
                          }
                        />
                        <PillSwitch
                          label="Shop Catalogue & Basket Checkout"
                          description="Enable storefront cart & 0% commission checkout"
                          checked={state.shop_basket_checkout}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              shop_basket_checkout: next,
                            }))
                          }
                        />
                        <QuotaCapRow
                          label="Max Marketplace / Shop Items"
                          hint="Live public catalogue SKUs"
                          quota={state.max_marketplace_items}
                          onChange={(q) =>
                            setState((prev) => ({
                              ...prev,
                              max_marketplace_items: q,
                            }))
                          }
                        />
                        <PillSwitch
                          label="Restaurant Digital Menu & Orders"
                          description="Kitchen order queue, veg/non-veg dishes & portions"
                          checked={state.restaurant_menu_ordering}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              restaurant_menu_ordering: next,
                            }))
                          }
                        />
                        <PillSwitch
                          label="Restaurant Table Reservations"
                          description="Accept guest party dine-in booking requests"
                          checked={state.restaurant_table_booking}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              restaurant_table_booking: next,
                            }))
                          }
                        />
                        <QuotaCapRow
                          label="Max Restaurant Menu Dishes"
                          hint="Menu items across starters, mains & drinks"
                          quota={state.max_menu_items}
                          onChange={(q) =>
                            setState((prev) => ({ ...prev, max_menu_items: q }))
                          }
                        />
                        <PillSwitch
                          label="Counter POS Desk"
                          description="Unlocks /workspace/pos billing, cash shifts & 80mm thermal receipts"
                          checked={state.can_use_pos}
                          onChange={(next) =>
                            setState((prev) => ({ ...prev, can_use_pos: next }))
                          }
                          testId="plan-toggle-can-use-pos"
                        />
                        <PillSwitch
                          label="Pick N Drop Dispatch"
                          description="1-tap local rider courier dispatch for orders"
                          checked={state.pnd_dispatch}
                          onChange={(next) =>
                            setState((prev) => ({ ...prev, pnd_dispatch: next }))
                          }
                        />
                      </div>

                      {/* Sub-Card 3: Bookings & Print */}
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/45 p-3.5 space-y-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                          <Printer className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>Bookings &amp; Print</span>
                        </div>
                        <PillSwitch
                          label="Online Bookings / Slots / Rooms"
                          description="Powers /bookings turfs, halls, clinics & rooms"
                          checked={state.can_accept_bookings}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              can_accept_bookings: next,
                            }))
                          }
                        />
                        <PillSwitch
                          label="Hotel Multi-Room Inventory"
                          description="Nightly stay availability & check-in OTP desk"
                          checked={state.hotel_multi_room}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              hotel_multi_room: next,
                            }))
                          }
                        />
                        <QuotaCapRow
                          label="Max Bookable Resources"
                          hint="Turf pitches, halls, room types, or bus coaches"
                          quota={state.max_bookable_resources}
                          disabled={
                            !state.is_addon && !state.can_accept_bookings
                          }
                          onChange={(q) =>
                            setState((prev) => ({
                              ...prev,
                              max_bookable_resources: q,
                            }))
                          }
                        />
                        <PillSwitch
                          label="2D Bus Seat Map Builder"
                          description="Interactive bus & sumo coach seat layout designer"
                          checked={state.can_use_seat_builder}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              can_use_seat_builder: next,
                            }))
                          }
                        />
                        <PillSwitch
                          label="Online Print & Digital Orders"
                          description="Accept PDF/photo document print jobs with rate cards"
                          checked={state.print_order}
                          onChange={(next) =>
                            setState((prev) => ({ ...prev, print_order: next }))
                          }
                        />
                        <PillSwitch
                          label="Custom Design & Flex Quotes"
                          description="Manual quoting for banners, cards & digital artwork"
                          checked={state.print_custom_digital}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              print_custom_digital: next,
                            }))
                          }
                        />
                        <PillSwitch
                          label="Counter & Table QR Posters"
                          description="Printable storefront & restaurant table ordering QR kits"
                          checked={state.counter_qr_posters}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              counter_qr_posters: next,
                            }))
                          }
                        />
                      </div>

                      {/* Sub-Card 4: Growth, Staff & Trust */}
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/45 p-3.5 space-y-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                          <Users className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>Growth, Staff &amp; Trust</span>
                        </div>
                        <PillSwitch
                          label="Staff Delegation"
                          description="Assign @username staff operators with scoped permissions"
                          checked={state.staffing_enabled}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              staffing_enabled: next,
                              max_staff:
                                next &&
                                !prev.max_staff.unlimited &&
                                prev.max_staff.value === 0
                                  ? { value: 2, unlimited: false }
                                  : prev.max_staff,
                            }))
                          }
                        />
                        <QuotaCapRow
                          label="Max Delegated Staff Seats"
                          quota={state.max_staff}
                          disabled={!state.is_addon && !state.staffing_enabled}
                          onChange={(q) =>
                            setState((prev) => ({ ...prev, max_staff: q }))
                          }
                        />
                        <PillSwitch
                          label="Community Bulletins"
                          description="Publish offers, jobs & announcements on /bulletin"
                          checked={state.can_post_bulletin}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              can_post_bulletin: next,
                            }))
                          }
                        />
                        <QuotaCapRow
                          label="Monthly Bulletin Posts"
                          quota={state.monthly_bulletin_posts}
                          disabled={!state.is_addon && !state.can_post_bulletin}
                          onChange={(q) =>
                            setState((prev) => ({
                              ...prev,
                              monthly_bulletin_posts: q,
                              max_active_bulletins: q,
                            }))
                          }
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1.5">
                            <span className="text-[11px] font-semibold text-[var(--ps-text)]">
                              Images / Post
                            </span>
                            <input
                              type="number"
                              min={0}
                              max={10}
                              disabled={
                                !state.is_addon && !state.can_post_bulletin
                              }
                              value={state.max_images_per_post}
                              onChange={(e) =>
                                setState((prev) => ({
                                  ...prev,
                                  max_images_per_post: Math.min(
                                    10,
                                    Math.max(0, parseInt(e.target.value, 10) || 0)
                                  ),
                                }))
                              }
                              className="h-7 w-14 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 text-right font-mono text-xs font-bold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none disabled:opacity-50"
                            />
                          </div>
                          <PillSwitch
                            label="YouTube Embed"
                            checked={state.allow_youtube}
                            disabled={
                              !state.is_addon && !state.can_post_bulletin
                            }
                            onChange={(next) =>
                              setState((prev) => ({
                                ...prev,
                                allow_youtube: next,
                              }))
                            }
                          />
                        </div>

                        <PillSwitch
                          label="Featured Spotlight Boost"
                          description="Priority placement & gold-ring Explore map pins"
                          checked={state.featured_boost_enabled}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              featured_boost_enabled: next,
                              active_boost_slots:
                                next &&
                                !prev.active_boost_slots.unlimited &&
                                prev.active_boost_slots.value === 0
                                  ? { value: 1, unlimited: false }
                                  : prev.active_boost_slots,
                            }))
                          }
                        />
                        <QuotaCapRow
                          label="Active Boost Slots / Mo"
                          quota={state.active_boost_slots}
                          disabled={
                            !state.is_addon && !state.featured_boost_enabled
                          }
                          onChange={(q) =>
                            setState((prev) => ({
                              ...prev,
                              active_boost_slots: q,
                            }))
                          }
                        />

                        {/* Auto-Verify Trust Flags (Amber Anti-Spam Caution Box) */}
                        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                          <div className="flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                            <div>
                              <strong className="block">
                                Auto-Verify Trust Flags (Anti-Spam Caution)
                              </strong>
                              <span>
                                Keep OFF for free or open low-cost public plans.
                                Reserve for vetted paid or Private VIP tiers.
                              </span>
                            </div>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <PillSwitch
                              label="Auto-Verify Listings"
                              checked={state.auto_verify_listings}
                              onChange={(next) =>
                                setState((prev) => ({
                                  ...prev,
                                  auto_verify_listings: next,
                                }))
                              }
                            />
                            <PillSwitch
                              label="Auto-Verify Bulletins"
                              checked={state.auto_verify_bulletins}
                              onChange={(next) =>
                                setState((prev) => ({
                                  ...prev,
                                  auto_verify_bulletins: next,
                                }))
                              }
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* ==========================================================
                    SECTION 5 — LIVE /pricing CARD PREVIEW
                   ========================================================== */}
                {activeSection === 'preview' && (
                  <div
                    data-testid="plan-section-preview"
                    className="space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs">
                      <div className="flex items-center gap-2 text-[var(--ps-text)] font-semibold">
                        <Eye className="h-4 w-4 text-[var(--ps-accent)]" />
                        <span>Live Customer Card Preview (/pricing style)</span>
                      </div>
                      {!state.is_default_free && activePreviewPrices.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {activePreviewPrices.map((slab) => {
                            const active =
                              resolvedPreviewPrice?.localKey === slab.localKey;
                            return (
                              <button
                                key={slab.localKey}
                                type="button"
                                onClick={() => setPreviewPriceKey(slab.localKey)}
                                className={`h-7 rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                    : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                }`}
                              >
                                {slab.duration_label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="mx-auto max-w-md">
                      <div
                        className={`relative flex flex-col justify-between rounded-2xl border p-5 bg-[var(--ps-surface)] shadow-md ${
                          state.is_featured || state.is_popular
                            ? 'border-2 border-[var(--ps-accent)]'
                            : 'border-[var(--ps-border)]'
                        }`}
                      >
                        {(state.is_popular || state.is_featured) && (
                          <div className="absolute -top-3 right-4 inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)] px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-accent-fg)] shadow-xs">
                            <Star className="h-3 w-3 fill-current" />
                            <span>
                              {state.is_popular ? 'Most Popular' : 'Featured'}
                            </span>
                          </div>
                        )}

                        <div className="space-y-4">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="text-lg font-extrabold text-[var(--ps-text)]">
                                {state.title.trim() || 'Untitled Plan'}
                              </h3>
                              {state.is_default_free && (
                                <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-emerald-700 dark:text-emerald-300">
                                  Baseline Free
                                </span>
                              )}
                              {state.is_addon && (
                                <span className="rounded-md bg-indigo-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-indigo-700 dark:text-indigo-300">
                                  Stackable Add-On
                                </span>
                              )}
                              {!state.is_default_free &&
                                !state.is_addon &&
                                state.trial_days > 0 && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-extrabold text-amber-700 dark:text-amber-300">
                                    <Gift className="h-3 w-3" />
                                    <span>{state.trial_days}d Free Trial</span>
                                  </span>
                                )}
                            </div>
                            {(state.tagline.trim() || state.info.trim()) && (
                              <p className="text-xs text-[var(--ps-text-muted)]">
                                {state.tagline.trim() || state.info.trim()}
                              </p>
                            )}
                          </div>

                          {/* Price Box */}
                          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5">
                            <div className="flex items-baseline justify-between gap-2">
                              <div className="flex items-baseline gap-1.5">
                                <span className="font-mono text-2xl font-extrabold tabular-nums text-[var(--ps-text)]">
                                  ₹
                                  {(state.is_default_free
                                    ? 0
                                    : resolvedPreviewPrice?.price_inr ?? 0
                                  ).toLocaleString('en-IN')}
                                </span>
                                <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                                  {state.is_default_free
                                    ? 'Forever'
                                    : `/ ${resolvedPreviewPrice?.duration_label || '30 Days'}`}
                                </span>
                              </div>
                              {!state.is_default_free &&
                                resolvedPreviewPrice?.compare_at_inr &&
                                resolvedPreviewPrice.compare_at_inr >
                                  resolvedPreviewPrice.price_inr && (
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono text-xs line-through text-[var(--ps-text-muted)]">
                                      ₹
                                      {resolvedPreviewPrice.compare_at_inr.toLocaleString(
                                        'en-IN'
                                      )}
                                    </span>
                                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                                      Save{' '}
                                      {Math.round(
                                        ((resolvedPreviewPrice.compare_at_inr -
                                          resolvedPreviewPrice.price_inr) /
                                          resolvedPreviewPrice.compare_at_inr) *
                                          100
                                      )}
                                      %
                                    </span>
                                  </div>
                                )}
                            </div>
                          </div>

                          {/* Highlights List */}
                          <ul className="space-y-2 text-xs text-[var(--ps-text)]">
                            {previewHighlights.length === 0 ? (
                              <li className="text-[var(--ps-text-muted)] italic">
                                Enable capabilities in Section 4 or add custom
                                highlights in Section 1 to populate card bullets.
                              </li>
                            ) : (
                              previewHighlights.map((line, i) => (
                                <li
                                  key={`${line}-${i}`}
                                  className="flex items-start gap-2"
                                >
                                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
                                  <span>{line}</span>
                                </li>
                              ))
                            )}
                          </ul>

                          {/* CTA Preview Button */}
                          <div className="pt-1">
                            <div className="flex h-9 w-full items-center justify-center rounded-xl bg-[var(--ps-accent)] text-xs font-bold text-[var(--ps-accent-fg)]">
                              {state.is_default_free
                                ? 'Included Free Baseline'
                                : state.is_addon
                                  ? 'Stack This Add-On'
                                  : state.trial_days > 0
                                    ? `Start ${state.trial_days}-Day Free Trial`
                                    : 'Choose This Plan'}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Compact Summary Strip */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        <span>Active Capabilities &amp; Quotas Summary</span>
                        <span>{activeCapabilitySummary.length} active</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {activeCapabilitySummary.length === 0 ? (
                          <span className="text-xs text-[var(--ps-text-muted)]">
                            No capabilities enabled yet.
                          </span>
                        ) : (
                          activeCapabilitySummary.map((chip) => (
                            <span
                              key={chip}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]"
                            >
                              <Sparkles className="h-3 w-3 text-[var(--ps-accent)]" />
                              <span>{chip}</span>
                            </span>
                          ))
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--ps-border)]/70 pt-2 text-[11px] text-[var(--ps-text-muted)]">
                        <span className="inline-flex items-center gap-1">
                          <CalendarDays className="h-3 w-3" />
                          <span>
                            {state.prices.length} duration slab
                            {state.prices.length === 1 ? '' : 's'}
                          </span>
                        </span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <Sliders className="h-3 w-3" />
                          <span>
                            Roles: {state.applicable_roles.join(', ') || 'owner'}
                          </span>
                        </span>
                        {(state.auto_verify_listings ||
                          state.auto_verify_bulletins) && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300">
                              <ShieldCheck className="h-3 w-3" />
                              <span>Auto-Verify Enabled</span>
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Sticky Save / Cancel Footer */}
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3">
                <div className="flex items-center gap-1.5">
                  {activeSection !== 'identity' && (
                    <button
                      type="button"
                      onClick={() => {
                        const idx = EDITOR_SECTIONS.findIndex(
                          (s) => s.id === activeSection
                        );
                        if (idx > 0) setActiveSection(EDITOR_SECTIONS[idx - 1].id);
                      }}
                      className="h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                    >
                      Previous
                    </button>
                  )}
                  {activeSection !== 'preview' && (
                    <button
                      type="button"
                      onClick={() => {
                        const idx = EDITOR_SECTIONS.findIndex(
                          (s) => s.id === activeSection
                        );
                        if (idx >= 0 && idx < EDITOR_SECTIONS.length - 1) {
                          setActiveSection(EDITOR_SECTIONS[idx + 1].id);
                        }
                      }}
                      className="h-8 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
                    >
                      Next Section
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void requestClose()}
                    className="h-9 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    data-testid="save-subscription-plan-btn"
                    onClick={() => void handleSaveClick()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    <span>{state.id ? 'Save Plan' : 'Create Plan'}</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>,
    document.body
  );
}

export default SubscriptionPlanEditorModal;
