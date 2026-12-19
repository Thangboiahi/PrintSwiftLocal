'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Crown,
  Eye,
  Gift,
  Infinity as InfinityIcon,
  Loader2,
  Lock,
  Plus,
  Save,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
  Store,
  Tag,
  Trash2,
  UserCheck,
  Wand2,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { toast } from '@/components/ui/ToastProvider';
import { TargetUsersPicker } from '@/components/workspaces/superadmin/TargetUsersPicker';
import { BookingSubModulesEditor } from '@/components/workspaces/superadmin/BookingSubModulesEditor';
import {
  MULTI_ROLE_PARTNER_HELPER,
} from '@/lib/auth/role-registry';
import {
  extractPlanDisplayPerks,
  formatPerDayPrice,
  formatStandardDurationSuffix,
  getPlanRoleVerticalBadge,
} from '@/lib/subscriptions/plan-perks';
import {
  BOOKING_SUB_MODULE_KEYS,
  BOOKING_SUB_MODULE_META,
  PLAN_QUICK_TEMPLATES,
  PLAN_ROLE_OPTIONS,
  PLAN_VERTICAL_OPTIONS,
  QUOTA_SCOPE_META,
  VERTICAL_CAPABILITY_MAP,
  createEmptyBookingModules,
  deriveBookingAggregatesFromModules,
  slugifyPlanTitle,
  type PlanCapabilityFieldKey,
  type PlanFormState,
  type PlanPriceTierDraft,
  type PlanQuotaField,
  type PlanQuotaKey,
  type PlanQuickTemplate,
  type PlanRootVerticalKey,
  type QuotaScopeKind,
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

export interface BasePlanEditorModalProps {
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

type BaseSectionId = 'identity' | 'audience' | 'pricing' | 'capabilities';

const BASE_SECTIONS: ReadonlyArray<{
  id: BaseSectionId;
  shortLabel: string;
  fullLabel: string;
}> = [
  { id: 'identity', shortLabel: '1. Identity', fullLabel: '1. Identity & Visibility' },
  { id: 'audience', shortLabel: '2. Audience', fullLabel: '2. Audience & Verticals' },
  { id: 'pricing', shortLabel: '3. Pricing', fullLabel: '3. Pricing & Trials' },
  {
    id: 'capabilities',
    shortLabel: '4. Capabilities & Preview',
    fullLabel: '4. Capabilities, Quotas & Preview',
  },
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
  shortChip: string;
  days: number;
  defaultPrice: number;
}> = [
  { label: '7 Days', shortChip: '+ 7d', days: 7, defaultPrice: 99 },
  { label: 'Monthly', shortChip: '+ Monthly (30d)', days: 30, defaultPrice: 299 },
  { label: 'Quarterly', shortChip: '+ Quarterly (90d)', days: 90, defaultPrice: 799 },
  { label: 'Annual (360d)', shortChip: '+ Annual (360d)', days: 360, defaultPrice: 2999 },
];

const TRIAL_PRESETS = [0, 7, 14, 30] as const;

type VerticalCardId =
  | 'bookings_venues'
  | 'shop_catalogue'
  | 'restaurant_dining'
  | 'print_digital'
  | 'pos_desk'
  | 'pnd_dispatch'
  | 'vehicle_fleet'
  | 'real_estate';

const ALL_VERTICAL_CARDS: readonly VerticalCardId[] = [
  'shop_catalogue',
  'restaurant_dining',
  'bookings_venues',
  'vehicle_fleet',
  'print_digital',
  'pos_desk',
  'pnd_dispatch',
  'real_estate',
] as const;

const FIELD_TO_VERTICAL_CARD: Partial<Record<PlanCapabilityFieldKey, VerticalCardId>> = {
  shop_basket_checkout: 'shop_catalogue',
  max_marketplace_items: 'shop_catalogue',
  restaurant_menu_ordering: 'restaurant_dining',
  restaurant_table_booking: 'restaurant_dining',
  max_menu_items: 'restaurant_dining',
  can_use_pos: 'pos_desk',
  pnd_dispatch: 'pnd_dispatch',
  can_accept_bookings: 'bookings_venues',
  booking_modules: 'bookings_venues',
  hotel_multi_room: 'bookings_venues',
  max_bookable_resources: 'bookings_venues',
  can_use_seat_builder: 'bookings_venues',
  vehicle_fleet_listings: 'vehicle_fleet',
  max_vehicle_listings: 'vehicle_fleet',
  print_order: 'print_digital',
  print_custom_digital: 'print_digital',
  max_real_estate_listings: 'real_estate',
  real_estate_poly: 'real_estate',
};

const VALID_ROOT_KEY_SET = new Set<PlanRootVerticalKey>(
  PLAN_VERTICAL_OPTIONS.map((v) => v.key)
);

const BASE_QUICK_TEMPLATES = PLAN_QUICK_TEMPLATES.filter((t) => !t.is_addon);

function lockBasePlanState(state: PlanFormState): PlanFormState {
  const hasRealEstateSlots =
    state.max_real_estate_listings.unlimited ||
    state.max_real_estate_listings.value > 0;
  const hasVehicleFleet = Boolean(
    state.vehicle_fleet_listings ||
      state.max_vehicle_listings.unlimited ||
      state.max_vehicle_listings.value > 0
  );
  const bookingAgg = deriveBookingAggregatesFromModules(
    Boolean(state.can_accept_bookings),
    state.booking_modules || createEmptyBookingModules(),
    false
  );
  return {
    ...state,
    is_addon: false,
    plan_scope:
      state.plan_scope && state.plan_scope !== 'addon_pack'
        ? state.plan_scope
        : 'merchant_all_in_one',
    booking_modules: bookingAgg.modules,
    can_accept_bookings: bookingAgg.can_accept_bookings,
    can_use_seat_builder: Boolean(
      bookingAgg.can_use_seat_builder ||
        (hasVehicleFleet && state.can_use_seat_builder)
    ),
    hotel_multi_room: bookingAgg.hotel_multi_room,
    max_bookable_resources: bookingAgg.max_bookable_resources,
    pos_barcode_billing: Boolean(state.can_use_pos),
    inventory_sku_scan: Boolean(state.shop_basket_checkout),
    qr_checkin_gate: Boolean(
      bookingAgg.can_accept_bookings ||
        state.shop_basket_checkout ||
        state.restaurant_menu_ordering ||
        state.print_order ||
        hasRealEstateSlots ||
        hasVehicleFleet
    ),
  };
}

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

function isVerticalCardActive(
  state: PlanFormState,
  card: VerticalCardId
): boolean {
  switch (card) {
    case 'shop_catalogue':
      return Boolean(state.shop_basket_checkout);
    case 'restaurant_dining':
      return Boolean(state.restaurant_menu_ordering);
    case 'bookings_venues':
      return Boolean(state.can_accept_bookings);
    case 'print_digital':
      return Boolean(state.print_order);
    case 'pos_desk':
      return Boolean(state.can_use_pos);
    case 'pnd_dispatch':
      return Boolean(state.pnd_dispatch);
    case 'vehicle_fleet':
      return Boolean(
        state.vehicle_fleet_listings ||
          state.max_vehicle_listings.unlimited ||
          state.max_vehicle_listings.value > 0
      );
    case 'real_estate':
      return (
        state.max_real_estate_listings.unlimited ||
        state.max_real_estate_listings.value > 0
      );
  }
}

function ScopeBadge({ scope }: { scope: QuotaScopeKind }) {
  if (scope === 'account_wide') {
    return (
      <span className="inline-flex items-center rounded-md border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
        Account-Wide
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-sky-700 dark:text-sky-300">
      Per Listing
    </span>
  );
}

function PillSwitch({
  checked,
  disabled = false,
  onChange,
  label,
  description,
  badge,
  testId,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  badge?: string;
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
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-[var(--ps-text)] leading-tight">
            {label}
          </span>
          {badge && (
            <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[9.5px] font-bold text-[var(--ps-text-muted)]">
              {badge}
            </span>
          )}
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

function QuotaCapRow({
  quotaKey,
  label,
  hint,
  quota,
  onChange,
  disabled = false,
  min = 0,
  max = 10000,
  testId,
}: {
  quotaKey: PlanQuotaKey;
  label?: string;
  hint?: string;
  quota: PlanQuotaField;
  onChange: (next: PlanQuotaField) => void;
  disabled?: boolean;
  min?: number;
  max?: number;
  testId?: string;
}) {
  const meta = QUOTA_SCOPE_META[quotaKey];
  const resolvedLabel = label || meta.label;
  const resolvedHint = hint || meta.helperText;

  return (
    <div
      className={`flex items-center justify-between gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 ${
        disabled ? 'opacity-50' : ''
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-[var(--ps-text)] leading-tight">
            {resolvedLabel}
          </span>
          <ScopeBadge scope={meta.scope} />
        </div>
        {resolvedHint && (
          <div className="mt-0.5 text-[10.5px] text-[var(--ps-text-muted)] leading-snug">
            {resolvedHint}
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

export function BasePlanEditorModal({
  open,
  initialState,
  existingPlans,
  allCategories,
  saving,
  onClose,
  onSave,
}: BasePlanEditorModalProps) {
  const isHydrated = useHydrated();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const lockedInitial = useMemo(
    () => lockBasePlanState(initialState),
    [initialState]
  );

  const [state, setState] = useState<PlanFormState>(lockedInitial);
  const [activeSection, setActiveSection] = useState<BaseSectionId>('identity');
  const [removedPriceIds, setRemovedPriceIds] = useState<string[]>([]);
  const [priceSeq, setPriceSeq] = useState(1);
  const [highlightInput, setHighlightInput] = useState('');
  const [appliedTemplateId, setAppliedTemplateId] = useState('');
  const [showCategoryPicker, setShowCategoryPicker] = useState(
    lockedInitial.applicable_category_ids.length > 0
  );
  const [showHybridCapabilities, setShowHybridCapabilities] = useState(false);
  const [titleTouched, setTitleTouched] = useState(false);
  const [slugTouched, setSlugTouched] = useState(Boolean(lockedInitial.id));
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [previewPriceKey, setPreviewPriceKey] = useState<string>(
    () =>
      lockedInitial.prices.find((p) => p.is_default)?.localKey ||
      lockedInitial.prices[0]?.localKey ||
      ''
  );

  const isDirty = useMemo(
    () =>
      JSON.stringify(state) !== JSON.stringify(lockedInitial) ||
      removedPriceIds.length > 0,
    [state, lockedInitial, removedPriceIds.length]
  );

  const requestClose = useCallback(async () => {
    if (saving) return;
    if (!isDirty) {
      onClose();
      return;
    }
    const discard = await confirm({
      title: 'Discard Unsaved Base Plan Changes?',
      description:
        'You have unsaved edits in this Base Plan. Closing now will discard those changes.',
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
    if (!state.is_default_free && (state.trial_days < 0 || state.trial_days > 365)) {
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
    state.trial_days,
  ]);

  const applyQuickTemplate = (tpl: PlanQuickTemplate) => {
    const populated = lockBasePlanState(tpl.apply(state));
    setState(populated);
    setAppliedTemplateId(tpl.id);
    setSlugTouched(false);
    setTitleTouched(false);
    setPreviewPriceKey(
      populated.prices.find((p) => p.is_default)?.localKey ||
        populated.prices[0]?.localKey ||
        ''
    );
    toast.info(`Applied "${tpl.name}" Base Plan template.`);
  };

  // Taxonomy tree helpers for optional category picker (exclude non-commercial Public & Govt root)
  const rootCategories = useMemo(
    () =>
      allCategories.filter(
        (c) =>
          !c.parent_id &&
          c.root_key !== 'public_civic' &&
          c.slug !== 'public_govt_services' &&
          c.slug !== 'public_place'
      ),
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

  const isAllVerticals =
    state.applicable_root_keys.length === 0 ||
    state.applicable_root_keys.includes('*');

  const selectedVerticalRoots = useMemo<PlanRootVerticalKey[]>(() => {
    if (isAllVerticals) return [];
    return state.applicable_root_keys.filter((k): k is PlanRootVerticalKey =>
      VALID_ROOT_KEY_SET.has(k as PlanRootVerticalKey)
    );
  }, [isAllVerticals, state.applicable_root_keys]);

  const { primaryVerticalCards, hybridVerticalCards, activeHybridCount } =
    useMemo(() => {
      if (isAllVerticals || selectedVerticalRoots.length === 0) {
        return {
          primaryVerticalCards: [...ALL_VERTICAL_CARDS],
          hybridVerticalCards: [] as VerticalCardId[],
          activeHybridCount: 0,
        };
      }

      const primarySet = new Set<VerticalCardId>();
      const primaryOrdered: VerticalCardId[] = [];
      for (const root of selectedVerticalRoots) {
        const profile = VERTICAL_CAPABILITY_MAP[root];
        if (!profile) continue;
        for (const field of profile.verticalPrimary) {
          const card = FIELD_TO_VERTICAL_CARD[field];
          if (card && !primarySet.has(card)) {
            primarySet.add(card);
            primaryOrdered.push(card);
          }
        }
      }

      const hybridOrdered = ALL_VERTICAL_CARDS.filter(
        (card) => !primarySet.has(card)
      );
      const activeHybrid = hybridOrdered.filter((card) =>
        isVerticalCardActive(state, card)
      ).length;

      return {
        primaryVerticalCards: primaryOrdered,
        hybridVerticalCards: hybridOrdered,
        activeHybridCount: activeHybrid,
      };
    }, [isAllVerticals, selectedVerticalRoots, state]);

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
      toast.warning('Each Base Plan must keep at least one duration slab.');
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
        : `Create Base Plan "${cleanTitle}"?`,
      description:
        'Saves this plan’s pricing slabs, quotas, and unlocked capabilities across the Homepage and Pricing page.',
      impactSummary: [
        `Type: ${state.is_default_free ? 'Protected Default Free Baseline' : 'Base Subscription Plan'}`,
        `Slug: ${cleanSlug} · Status: ${state.is_active ? 'Active' : 'Paused'}`,
        state.is_default_free
          ? 'Price: ₹0 / Free Forever'
          : `Primary Price: ₹${primarySlab?.price_inr ?? 0} / ${primarySlab?.duration_label ?? '30d'} (${state.prices.length} slab${state.prices.length === 1 ? '' : 's'})`,
      ],
      confirmLabel: state.id ? 'Save Base Plan' : 'Create Base Plan',
      cancelLabel: 'Back to Editor',
      variant: 'info',
    });
    if (!confirmed) return;

    await onSave(
      lockBasePlanState({ ...state, title: cleanTitle, slug: cleanSlug }),
      removedPriceIds
    );
  };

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

  const previewPerks = useMemo(
    () => extractPlanDisplayPerks(lockBasePlanState(state)),
    [state]
  );
  const previewRoleBadge = useMemo(
    () => getPlanRoleVerticalBadge(lockBasePlanState(state)),
    [state]
  );

  const isPrivateTarget = state.target_scope === 'selected_users';
  const isNewPlan = !state.id && !state.is_default_free;

  const renderVerticalCard = (card: VerticalCardId) => {
    switch (card) {
      case 'bookings_venues': {
        const modulesMap = state.booking_modules || createEmptyBookingModules();
        const enabledSubCount = BOOKING_SUB_MODULE_KEYS.filter((k) =>
          Boolean(modulesMap[k]?.enabled)
        ).length;
        return (
          <div
            key={card}
            className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/35 p-2.5"
          >
            <PillSwitch
              label="Online Bookings & Venues"
              description="Enable specific booking sub-modules and set exact per-listing unit limits below"
              badge={
                state.can_accept_bookings && enabledSubCount > 0
                  ? `${enabledSubCount} / ${BOOKING_SUB_MODULE_KEYS.length} Active`
                  : 'Bookings'
              }
              checked={Boolean(state.can_accept_bookings)}
              onChange={(next) =>
                setState((prev) => {
                  if (!next) {
                    const emptyAgg = deriveBookingAggregatesFromModules(
                      false,
                      createEmptyBookingModules(),
                      false
                    );
                    return {
                      ...prev,
                      booking_modules: emptyAgg.modules,
                      can_accept_bookings: false,
                      can_use_seat_builder: Boolean(
                        prev.vehicle_fleet_listings && prev.can_use_seat_builder
                      ),
                      hotel_multi_room: false,
                      max_bookable_resources: emptyAgg.max_bookable_resources,
                    };
                  }
                  const curMap =
                    prev.booking_modules || createEmptyBookingModules();
                  const alreadyAny = BOOKING_SUB_MODULE_KEYS.some((k) =>
                    Boolean(curMap[k]?.enabled)
                  );
                  let nextMap = curMap;
                  if (!alreadyAny) {
                    const roots = prev.applicable_root_keys || [];
                    const isHotelOnly =
                      roots.includes('hotel_stay') &&
                      !roots.includes('*') &&
                      !roots.includes('booking_venue');
                    nextMap = createEmptyBookingModules();
                    if (isHotelOnly) {
                      nextMap.hotel_rooms = {
                        enabled: true,
                        quota: {
                          value: BOOKING_SUB_MODULE_META.hotel_rooms.defaultOnLimit,
                          unlimited: false,
                        },
                      };
                    } else {
                      nextMap.turfs_courts = {
                        enabled: true,
                        quota: {
                          value: BOOKING_SUB_MODULE_META.turfs_courts.defaultOnLimit,
                          unlimited: false,
                        },
                      };
                      nextMap.halls_venues = {
                        enabled: true,
                        quota: {
                          value: BOOKING_SUB_MODULE_META.halls_venues.defaultOnLimit,
                          unlimited: false,
                        },
                      };
                    }
                  }
                  const agg = deriveBookingAggregatesFromModules(
                    true,
                    nextMap,
                    false
                  );
                  return {
                    ...prev,
                    booking_modules: agg.modules,
                    can_accept_bookings: agg.can_accept_bookings,
                    can_use_seat_builder: agg.can_use_seat_builder,
                    hotel_multi_room: agg.hotel_multi_room,
                    max_bookable_resources: agg.max_bookable_resources,
                  };
                })
              }
              testId="plan-toggle-can-accept-bookings"
            />
            {state.can_accept_bookings && (
              <div className="pl-2 border-l-2 border-[var(--ps-accent)]/30">
                <BookingSubModulesEditor
                  mode="base"
                  modules={state.booking_modules}
                  maxBookableResources={state.max_bookable_resources}
                  canUseSeatBuilder={Boolean(state.can_use_seat_builder)}
                  hotelMultiRoom={Boolean(state.hotel_multi_room)}
                  onChange={(patch) =>
                    setState((prev) => ({ ...prev, ...patch }))
                  }
                />
              </div>
            )}
          </div>
        );
      }

      case 'shop_catalogue':
        return (
          <div
            key={card}
            className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/35 p-2.5"
          >
            <PillSwitch
              label="Shop Catalogue & Basket Checkout"
              description="0% commission storefront cart + EAN/UPC SKU barcode shelf scanning"
              badge="Shop"
              checked={state.shop_basket_checkout}
              onChange={(next) =>
                setState((prev) => ({
                  ...prev,
                  shop_basket_checkout: next,
                  inventory_sku_scan: next,
                  max_marketplace_items: next
                    ? !prev.max_marketplace_items.unlimited &&
                      prev.max_marketplace_items.value <= 0
                      ? { value: 50, unlimited: false }
                      : prev.max_marketplace_items
                    : { value: 0, unlimited: false },
                }))
              }
            />
            {state.shop_basket_checkout && (
              <div className="pl-2 border-l-2 border-[var(--ps-accent)]/30">
                <QuotaCapRow
                  quotaKey="max_marketplace_items"
                  quota={state.max_marketplace_items}
                  onChange={(q) =>
                    setState((prev) => ({ ...prev, max_marketplace_items: q }))
                  }
                />
              </div>
            )}
          </div>
        );

      case 'restaurant_dining':
        return (
          <div
            key={card}
            className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/35 p-2.5"
          >
            <PillSwitch
              label="Restaurant Menu & Dining"
              description="Digital veg/non-veg menu, portions, kitchen KOT & orders"
              badge="Food & Dining"
              checked={state.restaurant_menu_ordering}
              onChange={(next) =>
                setState((prev) => ({
                  ...prev,
                  restaurant_menu_ordering: next,
                  max_menu_items: next
                    ? !prev.max_menu_items.unlimited &&
                      prev.max_menu_items.value <= 0
                      ? { value: 50, unlimited: false }
                      : prev.max_menu_items
                    : { value: 0, unlimited: false },
                  restaurant_table_booking: next
                    ? prev.restaurant_table_booking
                    : false,
                }))
              }
            />
            {state.restaurant_menu_ordering && (
              <div className="space-y-2 pl-2 border-l-2 border-[var(--ps-accent)]/30">
                <QuotaCapRow
                  quotaKey="max_menu_items"
                  quota={state.max_menu_items}
                  onChange={(q) =>
                    setState((prev) => ({ ...prev, max_menu_items: q }))
                  }
                />
                <PillSwitch
                  label="Restaurant Table Reservations"
                  description="Accept & manage guest party dine-in booking requests"
                  badge="Sub-Module"
                  checked={state.restaurant_table_booking}
                  onChange={(next) =>
                    setState((prev) => ({
                      ...prev,
                      restaurant_table_booking: next,
                    }))
                  }
                />
              </div>
            )}
          </div>
        );

      case 'print_digital':
        return (
          <div
            key={card}
            className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/35 p-2.5"
          >
            <PillSwitch
              label="Online Print & Digital Orders"
              description="Accept PDF/photo document print jobs with instant rate cards"
              badge="Print"
              checked={state.print_order}
              onChange={(next) =>
                setState((prev) => ({
                  ...prev,
                  print_order: next,
                  print_custom_digital: next ? prev.print_custom_digital : false,
                }))
              }
            />
            {state.print_order && (
              <div className="pl-2 border-l-2 border-[var(--ps-accent)]/30">
                <PillSwitch
                  label="Custom Design & Flex Quotes"
                  description="Manual quoting for banners, cards & digital artwork"
                  badge="Sub-Module"
                  checked={state.print_custom_digital}
                  onChange={(next) =>
                    setState((prev) => ({ ...prev, print_custom_digital: next }))
                  }
                />
              </div>
            )}
          </div>
        );

      case 'pos_desk':
        return (
          <PillSwitch
            key={card}
            label="Counter POS Desk & Barcode Billing"
            description="Unlocks /workspace/pos, camera & USB barcode billing, cash shifts & 80mm receipts"
            badge="POS"
            checked={state.can_use_pos}
            onChange={(next) =>
              setState((prev) => ({
                ...prev,
                can_use_pos: next,
                pos_barcode_billing: next,
              }))
            }
            testId="plan-toggle-can-use-pos"
          />
        );

      case 'pnd_dispatch': {
        const hasAnyOrderModule = Boolean(
          state.shop_basket_checkout ||
            state.restaurant_menu_ordering ||
            state.print_order
        );
        return (
          <div key={card} className="space-y-1.5">
            <PillSwitch
              label="Pick N Drop Dispatch"
              description="1-tap local rider courier dispatch for storefront orders"
              badge="Delivery"
              checked={state.pnd_dispatch}
              onChange={(next) =>
                setState((prev) => ({ ...prev, pnd_dispatch: next }))
              }
            />
            {state.pnd_dispatch && !hasAnyOrderModule && (
              <p className="px-2 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                Note: Shop Catalogue, Restaurant Menu, and Online Print are currently OFF — enable at least one order module so merchants can dispatch orders.
              </p>
            )}
          </div>
        );
      }

      case 'vehicle_fleet':
        return (
          <div
            key={card}
            className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/35 p-2.5"
          >
            <PillSwitch
              label="Vehicles & Fleet Listings"
              description="Buses, Sumo/Bolero taxis, charters, rentals & 2D passenger seat maps"
              badge="Vehicles & Fleet"
              checked={Boolean(state.vehicle_fleet_listings)}
              onChange={(next) =>
                setState((prev) => ({
                  ...prev,
                  vehicle_fleet_listings: next,
                  max_vehicle_listings: next
                    ? !prev.max_vehicle_listings.unlimited &&
                      prev.max_vehicle_listings.value <= 0
                      ? { value: 4, unlimited: false }
                      : prev.max_vehicle_listings
                    : { value: 0, unlimited: false },
                  can_use_seat_builder: next
                    ? Boolean(prev.can_use_seat_builder)
                    : Boolean(prev.booking_modules?.study_desks?.enabled),
                }))
              }
              testId="plan-toggle-vehicle-fleet-listings"
            />
            {state.vehicle_fleet_listings && (
              <div className="space-y-2 pl-2 border-l-2 border-[var(--ps-accent)]/30">
                <QuotaCapRow
                  quotaKey="max_vehicle_listings"
                  quota={state.max_vehicle_listings}
                  onChange={(q) =>
                    setState((prev) => ({
                      ...prev,
                      max_vehicle_listings: q,
                    }))
                  }
                  testId="quota-max-vehicle-listings"
                />
                <PillSwitch
                  label="2D Bus & Coach Seat Map Builder"
                  description="Visual seating deck layout, passenger berth selection & fare matrix"
                  badge="Sub-Module"
                  checked={Boolean(state.can_use_seat_builder)}
                  onChange={(next) =>
                    setState((prev) => ({
                      ...prev,
                      can_use_seat_builder: next,
                    }))
                  }
                  testId="plan-toggle-seat-builder"
                />
              </div>
            )}
          </div>
        );

      case 'real_estate': {
        const hasSlots =
          state.max_real_estate_listings.unlimited ||
          state.max_real_estate_listings.value > 0;
        return (
          <div
            key={card}
            className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/35 p-2.5"
          >
            <QuotaCapRow
              quotaKey="max_real_estate_listings"
              quota={state.max_real_estate_listings}
              onChange={(q) =>
                setState((prev) => ({
                  ...prev,
                  max_real_estate_listings: q,
                  real_estate_poly:
                    q.unlimited || q.value > 0 ? prev.real_estate_poly : false,
                }))
              }
              testId="quota-max-real-estate"
            />
            {hasSlots && (
              <div className="pl-2 border-l-2 border-[var(--ps-accent)]/30">
                <PillSwitch
                  label="Real Estate Boundary Polygons & Colony Layouts"
                  description="Interactive plot boundary overlays & area readout on map"
                  badge="Real Estate"
                  checked={state.real_estate_poly}
                  onChange={(next) =>
                    setState((prev) => ({ ...prev, real_estate_poly: next }))
                  }
                />
              </div>
            )}
          </div>
        );
      }
    }
  };

  if (!isHydrated || typeof document === 'undefined') return null;

  return createPortal(
    <>
      {confirmDialog}
      <AnimatePresence>
        {open && (
          <motion.div
            key="base-plan-editor-backdrop"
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
                  ? `Edit Base Plan: ${state.title || 'Base Plan'}`
                  : 'Create Base Plan'
              }
              data-testid="base-plan-editor-modal"
              initial={{ opacity: 0, y: 14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.98 }}
              transition={{ type: 'spring', damping: 28, stiffness: 340 }}
              onClick={(e) => e.stopPropagation()}
              className="relative flex w-full max-w-4xl max-h-[92dvh] flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
            >
              {/* Sticky Header + Quick Templates (New Base Plan) + 4-Section Pill Rail */}
              <div className="shrink-0 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 pt-3.5 pb-2.5 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm sm:text-base font-extrabold tracking-tight text-[var(--ps-text)] truncate">
                        {state.id
                          ? `Edit Base Plan: ${state.title || 'Untitled Plan'}`
                          : 'Create Base Subscription Plan'}
                      </h2>
                      {state.is_default_free ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                          <Lock className="h-2.5 w-2.5" />
                          <span>Protected Free Baseline</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--ps-accent)]">
                          <Crown className="h-2.5 w-2.5" />
                          <span>Base Plan</span>
                        </span>
                      )}
                      {isPrivateTarget && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-violet-500/35 bg-violet-500/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                          <UserCheck className="h-2.5 w-2.5" />
                          <span>Private VIP</span>
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-[var(--ps-text-muted)]">
                      Complete subscription tier powering storefront limits, vertical capabilities, trials &amp; /pricing cards.
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isNewPlan && (
                      <div className="hidden sm:block w-48">
                        <CustomSelectModal
                          value={appliedTemplateId}
                          onChange={(val) => {
                            const found = BASE_QUICK_TEMPLATES.find(
                              (t) => t.id === val
                            );
                            if (found) applyQuickTemplate(found);
                          }}
                          placeholder="Quick Templates…"
                          label="Choose a Base Plan Template"
                          hideLabel
                          options={BASE_QUICK_TEMPLATES.map((t) => ({
                            value: t.id,
                            label: t.name,
                            description: t.description,
                          }))}
                          triggerClassName="!min-h-0 h-8 !rounded-lg !px-2.5 !py-1 !text-xs"
                        />
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => void requestClose()}
                      aria-label="Close base plan editor"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Quick Templates 1-Click Chips Bar (New Base Plan mode) */}
                {isNewPlan && (
                  <div
                    data-testid="base-quick-templates-bar"
                    className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
                  >
                    <span className="inline-flex items-center gap-1 shrink-0 text-[10.5px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)] pr-1">
                      <Wand2 className="h-3 w-3 text-[var(--ps-accent)]" />
                      <span>Templates:</span>
                    </span>
                    {BASE_QUICK_TEMPLATES.map((tpl) => {
                      const active = appliedTemplateId === tpl.id;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => applyQuickTemplate(tpl)}
                          className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                            active
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/14 text-[var(--ps-accent)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60'
                          }`}
                        >
                          <Crown className="h-2.5 w-2.5 text-[var(--ps-accent)]" />
                          <span>{tpl.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 4-Section Pill Rail */}
                <div
                  role="tablist"
                  aria-label="Base plan editor sections"
                  className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5"
                >
                  {BASE_SECTIONS.map((sec) => {
                    const active = activeSection === sec.id;
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-testid={`base-section-tab-${sec.id}`}
                        onClick={() => setActiveSection(sec.id)}
                        className={`inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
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

              {/* Scrollable Body */}
              <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-4">
                {submitAttempted && validationErrors.length > 0 && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200 space-y-1"
                  >
                    <div className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>Please fix the following before saving:</span>
                    </div>
                    <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                      {validationErrors.map((err) => (
                        <li key={err}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* =========================================================
                    SECTION 1 — IDENTITY & VISIBILITY
                   ========================================================= */}
                {activeSection === 'identity' && (
                  <div className="space-y-4">
                    {state.is_default_free && (
                      <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-200">
                        <Lock className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Protected Default Free Baseline — slug, active status, and free ₹0 pricing are permanently locked.
                        </span>
                      </div>
                    )}

                    {/* Core Identity Inputs */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label
                          htmlFor="base-plan-title"
                          className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]"
                        >
                          Plan Title *
                        </label>
                        <input
                          id="base-plan-title"
                          type="text"
                          value={state.title}
                          onBlur={() => setTitleTouched(true)}
                          onChange={(e) => {
                            const val = e.target.value;
                            setState((prev) => ({
                              ...prev,
                              title: val,
                              slug:
                                !prev.is_default_free && !prev.id && !slugTouched
                                  ? slugifyPlanTitle(val)
                                  : prev.slug,
                            }));
                          }}
                          placeholder="e.g., Shop Pro, Café & Restaurant Pro"
                          className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                        {(titleTouched || submitAttempted) &&
                          state.title.trim().length < 2 && (
                            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              Title must be at least 2 characters.
                            </p>
                          )}
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="base-plan-slug"
                          className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]"
                        >
                          Slug {state.is_default_free ? '(Locked)' : '*'}
                        </label>
                        <input
                          id="base-plan-slug"
                          type="text"
                          disabled={state.is_default_free}
                          value={state.slug}
                          onBlur={() => setSlugTouched(true)}
                          onChange={(e) => {
                            setSlugTouched(true);
                            setState((prev) => ({
                              ...prev,
                              slug: e.target.value
                                .toLowerCase()
                                .replace(/[^a-z0-9_-]/g, '-'),
                            }));
                          }}
                          placeholder="e.g., shop-pro"
                          className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                        />
                        {(slugTouched || submitAttempted) && slugError && (
                          <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                            {slugError}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="base-plan-tagline"
                          className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]"
                        >
                          Short Tagline
                        </label>
                        <input
                          id="base-plan-tagline"
                          type="text"
                          value={state.tagline}
                          onChange={(e) =>
                            setState((prev) => ({
                              ...prev,
                              tagline: e.target.value,
                            }))
                          }
                          placeholder="1-line marketing hook shown on /pricing"
                          className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="base-plan-sort"
                          className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]"
                        >
                          Sort Order
                        </label>
                        <input
                          id="base-plan-sort"
                          type="number"
                          min={0}
                          max={9999}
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
                          className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none disabled:opacity-60"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="base-plan-info"
                        className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]"
                      >
                        Description / Details
                      </label>
                      <textarea
                        id="base-plan-info"
                        rows={2}
                        value={state.info}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            info: e.target.value,
                          }))
                        }
                        placeholder="Describe what merchants unlock on this Base Plan..."
                        className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                    </div>

                    {/* Highlights Chip Editor */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                          Custom Highlights (Optional)
                        </span>
                        <span className="text-[10.5px] text-[var(--ps-text-muted)]">
                          Leave empty to auto-generate bullets from quotas
                        </span>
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
                          placeholder="e.g., 250 Shop SKUs + Counter POS + 80mm Receipts"
                          className="h-8 flex-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleAddHighlight}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add</span>
                        </button>
                      </div>
                      {state.highlights.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {state.highlights.map((chip, idx) => (
                            <span
                              key={`${chip}-${idx}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/10 px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]"
                            >
                              <span>{chip}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveHighlight(idx)}
                                aria-label={`Remove highlight ${chip}`}
                                className="rounded p-0.5 text-[var(--ps-text-muted)] hover:text-rose-600 cursor-pointer"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Visibility Switches */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                          Visibility &amp; Merchandising
                        </span>
                        {isPrivateTarget && (
                          <span className="text-[10.5px] font-semibold text-violet-700 dark:text-violet-300">
                            Public merchandising switches locked while Private VIP is active
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <PillSwitch
                          label="Active"
                          description="Available for new subscriptions & renewals"
                          checked={state.is_active}
                          disabled={state.is_default_free}
                          onChange={(next) =>
                            setState((prev) => ({ ...prev, is_active: next }))
                          }
                        />
                        <PillSwitch
                          label="Show on /pricing"
                          description="Display in public side-by-side comparison"
                          checked={
                            isPrivateTarget ? false : state.is_public_comparison
                          }
                          disabled={isPrivateTarget}
                          onChange={(next) =>
                            setState((prev) => ({
                              ...prev,
                              is_public_comparison: next,
                            }))
                          }
                        />
                        <PillSwitch
                          label="Homepage Featured"
                          description="Highlight as recommended plan on /pricing"
                          checked={isPrivateTarget ? false : state.is_featured}
                          disabled={isPrivateTarget || !state.is_public_comparison}
                          onChange={(next) =>
                            setState((prev) => ({ ...prev, is_featured: next }))
                          }
                        />
                        <PillSwitch
                          label="Popular Badge"
                          description="Show Most Popular badge on plan card"
                          checked={isPrivateTarget ? false : state.is_popular}
                          disabled={isPrivateTarget}
                          onChange={(next) =>
                            setState((prev) => ({ ...prev, is_popular: next }))
                          }
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* =========================================================
                    SECTION 2 — AUDIENCE & VERTICALS
                   ========================================================= */}
                {activeSection === 'audience' && (
                  <div className="space-y-4">
                    {/* Applicable Roles */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-3.5 space-y-2">
                      <div className="text-xs font-bold text-[var(--ps-text)]">
                        Applicable Partner Roles
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        Choose which partner roles can see and subscribe to this Base Plan.{' '}
                        <span className="font-medium text-[var(--ps-text)]">
                          {MULTI_ROLE_PARTNER_HELPER}
                        </span>
                      </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
                        {PLAN_ROLE_OPTIONS.map((r) => {
                          const selected = state.applicable_roles.includes(r.id);
                          return (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => toggleRole(r.id)}
                              className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                                selected
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              <span
                                className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                  selected
                                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
                                }`}
                              >
                                {selected && <Check className="h-3 w-3" />}
                              </span>
                              <span className="min-w-0">
                                <span className="block text-xs font-bold text-[var(--ps-text)]">
                                  {r.label}
                                </span>
                                <span className="block text-[10.5px] text-[var(--ps-text-muted)]">
                                  {r.description}
                                </span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Business Verticals */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-[var(--ps-text)]">
                            Business Verticals
                          </div>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            Shapes Section 4 so primary vertical capabilities appear first while hybrid tools stay 1 click away.
                          </p>
                        </div>
                        {allCategories.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowCategoryPicker((p) => !p)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer shrink-0"
                          >
                            <span>
                              Categories
                              {state.applicable_category_ids.length > 0
                                ? ` (${state.applicable_category_ids.length})`
                                : ''}
                            </span>
                            {showCategoryPicker ? (
                              <ChevronUp className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={toggleAllVerticals}
                          className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                            isAllVerticals
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                          }`}
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>All Verticals (*)</span>
                        </button>
                        {PLAN_VERTICAL_OPTIONS.map((v) => {
                          const selected =
                            !isAllVerticals &&
                            state.applicable_root_keys.includes(v.key);
                          return (
                            <button
                              key={v.key}
                              type="button"
                              onClick={() => toggleVerticalKey(v.key)}
                              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                                selected
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              {selected && <Check className="h-3 w-3" />}
                              <span>{v.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      {showCategoryPicker && rootCategories.length > 0 && (
                        <div className="mt-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 max-h-52 overflow-y-auto overscroll-contain space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold text-[var(--ps-text)]">
                              Optional Granular Category Restrictions
                            </span>
                            {state.applicable_category_ids.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setState((prev) => ({
                                    ...prev,
                                    applicable_category_ids: [],
                                  }))
                                }
                                className="text-[11px] font-semibold text-rose-600 hover:underline dark:text-rose-400 cursor-pointer"
                              >
                                Clear ({state.applicable_category_ids.length})
                              </button>
                            )}
                          </div>
                          {rootCategories.map((root) => {
                            const children = childrenByParent.get(root.id) || [];
                            const rootSelected =
                              state.applicable_category_ids.includes(root.id);
                            return (
                              <div key={root.id} className="space-y-1">
                                <button
                                  type="button"
                                  onClick={() => toggleCategoryId(root)}
                                  className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-bold cursor-pointer ${
                                    rootSelected
                                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                                  }`}
                                >
                                  {rootSelected && <Check className="h-3 w-3" />}
                                  <span>{root.display_name}</span>
                                </button>
                                {children.length > 0 && (
                                  <div className="flex flex-wrap gap-1 pl-3">
                                    {children.map((child) => {
                                      const childSelected =
                                        state.applicable_category_ids.includes(
                                          child.id
                                        );
                                      return (
                                        <button
                                          key={child.id}
                                          type="button"
                                          onClick={() => toggleCategoryId(child)}
                                          className={`inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[10.5px] font-medium cursor-pointer ${
                                            childSelected
                                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                          }`}
                                        >
                                          {childSelected && (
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

                    {/* Target Audience (Public vs Private VIP) */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-3.5 space-y-3">
                      <div className="text-xs font-bold text-[var(--ps-text)]">
                        Target Audience
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <button
                          type="button"
                          disabled={state.is_default_free}
                          onClick={() =>
                            setState((prev) => ({
                              ...prev,
                              target_scope: 'public',
                              target_user_ids: [],
                              is_custom_plan: false,
                            }))
                          }
                          className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors cursor-pointer disabled:opacity-60 ${
                            state.target_scope === 'public'
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                          }`}
                        >
                          <Eye className="h-4 w-4 text-[var(--ps-accent)] shrink-0 mt-0.5" />
                          <div>
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              Public Plan
                            </div>
                            <div className="text-[11px] text-[var(--ps-text-muted)]">
                              Eligible partners across selected roles &amp; verticals can subscribe.
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          disabled={state.is_default_free}
                          onClick={() =>
                            setState((prev) => ({
                              ...prev,
                              target_scope: 'selected_users',
                              is_public_comparison: false,
                              is_featured: false,
                              is_popular: false,
                              is_custom_plan: true,
                            }))
                          }
                          className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors cursor-pointer disabled:opacity-60 ${
                            state.target_scope === 'selected_users'
                              ? 'border-violet-500 bg-violet-500/10'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                          }`}
                        >
                          <UserCheck className="h-4 w-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
                          <div>
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              Selected VIP Users Only
                            </div>
                            <div className="text-[11px] text-[var(--ps-text-muted)]">
                              Hidden from /pricing; visible only to assigned accounts below.
                            </div>
                          </div>
                        </button>
                      </div>

                      {isPrivateTarget && (
                        <div className="pt-1">
                          <TargetUsersPicker
                            selectedUserIds={state.target_user_ids}
                            applicableRoles={state.applicable_roles}
                            onChange={(ids) =>
                              setState((prev) => ({
                                ...prev,
                                target_user_ids: ids,
                              }))
                            }
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* =========================================================
                    SECTION 3 — PRICING, DURATIONS & TRIALS
                   ========================================================= */}
                {activeSection === 'pricing' && (
                  <div className="space-y-4">
                    {state.is_default_free ? (
                      <div className="rounded-2xl border-2 border-emerald-500/35 bg-emerald-500/8 p-5 text-center space-y-2">
                        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                          <Lock className="h-5 w-5" />
                        </div>
                        <div className="text-sm font-extrabold text-[var(--ps-text)]">
                          ₹0 · Free Forever Baseline
                        </div>
                        <p className="mx-auto max-w-md text-xs text-[var(--ps-text-muted)]">
                          The Default Free Tier cannot carry paid duration slabs or trials. Every unsubscribed or expired account inherits its quotas automatically.
                        </p>
                      </div>
                    ) : (
                      <>
                        {/* Multi-Duration Pricing Slabs */}
                        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-3.5 space-y-3">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <div>
                              <div className="text-xs font-bold text-[var(--ps-text)]">
                                Multi-Duration Pricing Slabs
                              </div>
                              <p className="text-[11px] text-[var(--ps-text-muted)]">
                                Standardized cycles: 1 month = 30 days · 1 year = 360 days. Your Primary slab sets the default display price.
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {PRICE_PRESETS.map((preset) => (
                                <button
                                  key={preset.label}
                                  type="button"
                                  onClick={() => addPricePreset(preset)}
                                  className="inline-flex h-7 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer"
                                >
                                  {preset.shortChip}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="space-y-2">
                            {state.prices.map((row) => (
                              <div
                                key={row.localKey}
                                className={`grid grid-cols-12 items-center gap-2 rounded-xl border p-2.5 ${
                                  row.is_default
                                    ? 'border-[var(--ps-accent)]/50 bg-[var(--ps-accent)]/6'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                                }`}
                              >
                                <div className="col-span-6 sm:col-span-3 space-y-0.5">
                                  <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                                    Label
                                  </span>
                                  <input
                                    type="text"
                                    value={row.duration_label}
                                    onChange={(e) =>
                                      updatePriceRow(row.localKey, {
                                        duration_label: e.target.value,
                                      })
                                    }
                                    className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-xs font-semibold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                                  />
                                </div>

                                <div className="col-span-6 sm:col-span-2 space-y-0.5">
                                  <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                                    Days
                                  </span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={3650}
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

                                <div className="col-span-6 sm:col-span-2 space-y-0.5">
                                  <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                                    Price (₹)
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={999999}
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

                                <div className="col-span-6 sm:col-span-2 space-y-0.5">
                                  <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                                    Compare (₹)
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={999999}
                                    placeholder="—"
                                    value={row.compare_at_inr ?? ''}
                                    onChange={(e) => {
                                      const raw = e.target.value.trim();
                                      updatePriceRow(row.localKey, {
                                        compare_at_inr:
                                          raw === ''
                                            ? null
                                            : Math.max(
                                                0,
                                                parseInt(raw, 10) || 0
                                              ),
                                      });
                                    }}
                                    className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-xs tabular-nums text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                                  />
                                </div>

                                <div className="col-span-12 sm:col-span-3 flex items-center justify-end gap-1.5 pt-1 sm:pt-4">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updatePriceRow(row.localKey, {
                                        is_default: true,
                                      })
                                    }
                                    className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold cursor-pointer ${
                                      row.is_default
                                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                    }`}
                                    title="Set as primary price slab"
                                  >
                                    <Star
                                      className={`h-3 w-3 ${
                                        row.is_default ? 'fill-current' : ''
                                      }`}
                                    />
                                    <span>Primary</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      updatePriceRow(row.localKey, {
                                        is_active: !row.is_active,
                                      })
                                    }
                                    disabled={row.is_default}
                                    className={`inline-flex h-8 items-center rounded-lg border px-2 text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                                      row.is_active
                                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                    }`}
                                  >
                                    {row.is_active ? 'On' : 'Off'}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => removePriceRow(row)}
                                    disabled={state.prices.length <= 1}
                                    aria-label={`Remove ${row.duration_label} price slab`}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 disabled:opacity-40 dark:text-rose-300 cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Trials & Grace Period */}
                        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-3.5 space-y-3">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                            <Clock className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                            <span>Trials &amp; Renewal Grace Period</span>
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div className="space-y-1.5">
                              <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                                Trial Days (One-Time Per Account)
                              </span>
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
                                          days === 0
                                            ? false
                                            : prev.auto_trial_on_approval,
                                      }))
                                    }
                                    className={`inline-flex h-8 items-center rounded-lg border px-2.5 font-mono text-xs font-bold cursor-pointer ${
                                      state.trial_days === days
                                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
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
                                    const d = Math.min(
                                      365,
                                      Math.max(
                                        0,
                                        parseInt(e.target.value, 10) || 0
                                      )
                                    );
                                    setState((prev) => ({
                                      ...prev,
                                      trial_days: d,
                                      auto_trial_on_approval:
                                        d === 0
                                          ? false
                                          : prev.auto_trial_on_approval,
                                    }));
                                  }}
                                  className="h-8 w-20 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-right font-mono text-xs font-bold tabular-nums text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                                />
                              </div>
                            </div>

                            <div className="space-y-1.5">
                              <label
                                htmlFor="base-plan-grace"
                                className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]"
                              >
                                Soft-Expiry Grace Period (Days)
                              </label>
                              <input
                                id="base-plan-grace"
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
                                className="h-8 w-28 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 font-mono text-xs font-bold tabular-nums text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                              />
                            </div>
                          </div>

                          <PillSwitch
                            label="Auto-start trial on KYC approval"
                            description="Automatically activates this trial once a new partner passes KYC"
                            checked={state.auto_trial_on_approval}
                            disabled={state.trial_days <= 0}
                            onChange={(next) =>
                              setState((prev) => ({
                                ...prev,
                                auto_trial_on_approval: next,
                              }))
                            }
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* =========================================================
                    SECTION 4 — CAPABILITIES, QUOTAS & LIVE /PRICING PREVIEW
                   ========================================================= */}
                {activeSection === 'capabilities' && (
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
                    {/* Left Column: 2-Tier Vertical-Aware Capabilities */}
                    <div className="lg:col-span-7 space-y-4">
                      {/* Scope Legend */}
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50 px-3 py-2 text-[11px] text-[var(--ps-text-muted)]">
                        <span className="font-semibold text-[var(--ps-text)]">
                          Quota Scope Guide:
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1">
                            <ScopeBadge scope="account_wide" />
                            <span>Shared across partner account</span>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <ScopeBadge scope="per_listing" />
                            <span>Applies to each listing</span>
                          </span>
                        </div>
                      </div>

                      {/* A. Universal Core */}
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/40 p-3.5 space-y-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--ps-text)]">
                          <Store className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>A. Universal Core</span>
                        </div>

                        <div className="grid grid-cols-1 gap-2">
                          <QuotaCapRow
                            quotaKey="max_listings"
                            quota={state.max_listings}
                            onChange={(q) =>
                              setState((prev) => ({ ...prev, max_listings: q }))
                            }
                            testId="quota-max-listings"
                          />
                          <QuotaCapRow
                            quotaKey="max_gallery_photos"
                            quota={state.max_gallery_photos}
                            onChange={(q) =>
                              setState((prev) => ({
                                ...prev,
                                max_gallery_photos: q,
                              }))
                            }
                          />
                          <QuotaCapRow
                            quotaKey="max_360_views"
                            quota={state.max_360_views}
                            onChange={(q) =>
                              setState((prev) => ({
                                ...prev,
                                max_360_views: q,
                              }))
                            }
                          />
                          <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/35 p-2.5">
                            <PillSwitch
                              label="YouTube Video Embeds"
                              description="Click-to-play showcase videos on listings & optional product demos"
                              checked={state.allow_listing_youtube}
                              onChange={(next) =>
                                setState((prev) => ({
                                  ...prev,
                                  allow_listing_youtube: next,
                                  allow_product_youtube: next
                                    ? prev.allow_product_youtube || true
                                    : false,
                                  max_youtube_videos_per_listing: next
                                    ? !prev.max_youtube_videos_per_listing.unlimited &&
                                      prev.max_youtube_videos_per_listing.value <= 0
                                      ? { value: 2, unlimited: false }
                                      : prev.max_youtube_videos_per_listing
                                    : { value: 0, unlimited: false },
                                }))
                              }
                            />
                            {state.allow_listing_youtube && (
                              <div className="space-y-2 pl-2 border-l-2 border-[var(--ps-accent)]/30">
                                <QuotaCapRow
                                  quotaKey="max_youtube_videos_per_listing"
                                  quota={state.max_youtube_videos_per_listing}
                                  onChange={(q) =>
                                    setState((prev) => ({
                                      ...prev,
                                      max_youtube_videos_per_listing: q,
                                    }))
                                  }
                                />
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={state.allow_product_youtube}
                                  onClick={() =>
                                    setState((prev) => ({
                                      ...prev,
                                      allow_product_youtube:
                                        !prev.allow_product_youtube,
                                    }))
                                  }
                                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                                    state.allow_product_youtube
                                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                  }`}
                                >
                                  {state.allow_product_youtube && (
                                    <Check className="h-3 w-3" />
                                  )}
                                  <span>Demo video on products &amp; dishes</span>
                                </button>
                              </div>
                            )}
                          </div>
                          <PillSwitch
                            label="Online UPI / Razorpay Payments"
                            description="Accept protected online payments & digital checkout"
                            checked={state.online_payment}
                            onChange={(next) =>
                              setState((prev) => ({
                                ...prev,
                                online_payment: next,
                              }))
                            }
                          />
                          <PillSwitch
                            label="Printable QR Kit Studio"
                            description="Standees, numbered table tents & property signboards"
                            checked={state.counter_qr_posters}
                            onChange={(next) =>
                              setState((prev) => ({
                                ...prev,
                                counter_qr_posters: next,
                              }))
                            }
                          />

                          <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/35 p-2.5">
                            <PillSwitch
                              label="Staff Delegation"
                              description="Invite cashiers, operators & managers with scoped roles"
                              checked={state.staffing_enabled}
                              onChange={(next) =>
                                setState((prev) => ({
                                  ...prev,
                                  staffing_enabled: next,
                                  max_staff: next
                                    ? prev.max_staff.value === 0 &&
                                      !prev.max_staff.unlimited
                                      ? { value: 2, unlimited: false }
                                      : prev.max_staff
                                    : { value: 0, unlimited: false },
                                }))
                              }
                            />
                            {state.staffing_enabled && (
                              <div className="pl-2 border-l-2 border-[var(--ps-accent)]/30">
                                <QuotaCapRow
                                  quotaKey="max_staff_members"
                                  quota={state.max_staff}
                                  onChange={(q) =>
                                    setState((prev) => ({
                                      ...prev,
                                      max_staff: q,
                                    }))
                                  }
                                />
                              </div>
                            )}
                          </div>

                          <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/35 p-2.5">
                            <PillSwitch
                              label="Community Bulletin Posting"
                              description="Publish local notices, offers & business flyers"
                              checked={state.can_post_bulletin}
                              onChange={(next) =>
                                setState((prev) => ({
                                  ...prev,
                                  can_post_bulletin: next,
                                  monthly_bulletin_posts: next
                                    ? prev.monthly_bulletin_posts.value === 0 &&
                                      !prev.monthly_bulletin_posts.unlimited
                                      ? { value: 5, unlimited: false }
                                      : prev.monthly_bulletin_posts
                                    : { value: 0, unlimited: false },
                                  max_active_bulletins: next
                                    ? prev.max_active_bulletins.value === 0 &&
                                      !prev.max_active_bulletins.unlimited
                                      ? { value: 5, unlimited: false }
                                      : prev.max_active_bulletins
                                    : { value: 0, unlimited: false },
                                  max_images_per_post: next
                                    ? Math.max(1, prev.max_images_per_post || 3)
                                    : 0,
                                  allow_youtube: next ? prev.allow_youtube : false,
                                }))
                              }
                            />
                            {state.can_post_bulletin && (
                              <div className="space-y-2 pl-2 border-l-2 border-[var(--ps-accent)]/30">
                                <QuotaCapRow
                                  quotaKey="monthly_bulletin_posts"
                                  quota={state.monthly_bulletin_posts}
                                  onChange={(q) =>
                                    setState((prev) => ({
                                      ...prev,
                                      monthly_bulletin_posts: q,
                                    }))
                                  }
                                />
                                <QuotaCapRow
                                  quotaKey="max_active_bulletins"
                                  quota={state.max_active_bulletins}
                                  onChange={(q) =>
                                    setState((prev) => ({
                                      ...prev,
                                      max_active_bulletins: q,
                                    }))
                                  }
                                />
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2">
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-semibold text-[var(--ps-text)]">
                                      Images / Post
                                    </span>
                                    <input
                                      type="number"
                                      min={0}
                                      max={10}
                                      value={state.max_images_per_post}
                                      onChange={(e) =>
                                        setState((prev) => ({
                                          ...prev,
                                          max_images_per_post: Math.min(
                                            10,
                                            Math.max(
                                              0,
                                              parseInt(e.target.value, 10) || 0
                                            )
                                          ),
                                        }))
                                      }
                                      className="h-7 w-14 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-right font-mono text-xs font-bold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={state.allow_youtube}
                                    onClick={() =>
                                      setState((prev) => ({
                                        ...prev,
                                        allow_youtube: !prev.allow_youtube,
                                      }))
                                    }
                                    className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold cursor-pointer ${
                                      state.allow_youtube
                                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                    }`}
                                  >
                                    {state.allow_youtube && (
                                      <Check className="h-3 w-3" />
                                    )}
                                    <span>Allow YouTube</span>
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/35 p-2.5">
                            <PillSwitch
                              label="Featured Spotlight Boost"
                              description="Priority map pins & homepage spotlight placement"
                              checked={state.featured_boost_enabled}
                              onChange={(next) =>
                                setState((prev) => ({
                                  ...prev,
                                  featured_boost_enabled: next,
                                  active_boost_slots: next
                                    ? prev.active_boost_slots.value === 0 &&
                                      !prev.active_boost_slots.unlimited
                                      ? { value: 1, unlimited: false }
                                      : prev.active_boost_slots
                                    : { value: 0, unlimited: false },
                                }))
                              }
                            />
                            {state.featured_boost_enabled && (
                              <div className="pl-2 border-l-2 border-[var(--ps-accent)]/30">
                                <QuotaCapRow
                                  quotaKey="active_boost_slots"
                                  quota={state.active_boost_slots}
                                  onChange={(q) =>
                                    setState((prev) => ({
                                      ...prev,
                                      active_boost_slots: q,
                                    }))
                                  }
                                />
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Auto-Verify Trust (Amber Caution Box) */}
                        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                          <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-amber-800 dark:text-amber-200">
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              Auto-Verify Trust Bypass (Keep OFF for public tiers)
                            </span>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <PillSwitch
                              label="Auto-Verify Listings"
                              description="Skips hub moderation queue"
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
                              description="Publishes bulletins immediately"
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

                      {/* B. Primary Vertical Capabilities */}
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/40 p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--ps-text)]">
                            <Building2 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                            <span>
                              B. Primary Vertical Capabilities
                              {!isAllVerticals &&
                                selectedVerticalRoots.length > 0 &&
                                ` (${selectedVerticalRoots
                                  .map(
                                    (r) =>
                                      VERTICAL_CAPABILITY_MAP[r]?.label || r
                                  )
                                  .join(' + ')})`}
                            </span>
                          </div>
                          {isAllVerticals && (
                            <span className="rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                              All Verticals Active
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                          {primaryVerticalCards.map((card) =>
                            renderVerticalCard(card)
                          )}
                        </div>
                      </div>

                      {/* C. Cross-Vertical / Hybrid Capabilities */}
                      {hybridVerticalCards.length > 0 && (
                        <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)]/30 overflow-hidden">
                          <button
                            type="button"
                            onClick={() =>
                              setShowHybridCapabilities((prev) => !prev)
                            }
                            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-[var(--ps-surface-alt)]/50 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Sliders className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                              <span className="text-xs font-bold text-[var(--ps-text)]">
                                + Cross-Vertical / Hybrid Capabilities
                              </span>
                              {activeHybridCount > 0 && (
                                <span className="rounded-full bg-[var(--ps-accent)]/15 px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent)]">
                                  {activeHybridCount} active
                                </span>
                              )}
                            </div>
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ps-text-muted)] shrink-0">
                              <span>
                                {showHybridCapabilities ? 'Hide' : 'Expand'}
                              </span>
                              {showHybridCapabilities ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </span>
                          </button>

                          {showHybridCapabilities && (
                            <div className="border-t border-[var(--ps-border)]/70 p-3.5 space-y-2">
                              <p className="text-[11px] text-[var(--ps-text-muted)]">
                                Optional tools from other verticals (for hybrid plans like Shop + Print or Café + Turf).
                              </p>
                              <div className="grid grid-cols-1 gap-2">
                                {hybridVerticalCards.map((card) =>
                                  renderVerticalCard(card)
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Right Column: Live /pricing Card Preview (sticky on lg:) */}
                    <div className="lg:col-span-5 lg:sticky lg:top-0 space-y-3">
                      <div className="rounded-2xl border-2 border-[var(--ps-accent)]/40 bg-[var(--ps-bg)] p-4 shadow-md space-y-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                            <Eye className="h-3 w-3 text-[var(--ps-accent)]" />
                            <span>Live /pricing Card Preview</span>
                          </span>
                          {state.is_popular &&
                            !state.is_default_free &&
                            !isPrivateTarget && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ps-accent)] px-2 py-0.5 text-[9.5px] font-extrabold uppercase text-[var(--ps-accent-fg)]">
                                <Star className="h-2.5 w-2.5 fill-current" />
                                <span>Popular</span>
                              </span>
                            )}
                        </div>

                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                              {state.title.trim() || 'Untitled Base Plan'}
                            </h3>
                            <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[9.5px] font-bold text-[var(--ps-text-muted)]">
                              {previewRoleBadge}
                            </span>
                            {state.is_default_free && (
                              <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase text-emerald-700 dark:text-emerald-300">
                                Baseline Free
                              </span>
                            )}
                            {state.trial_days > 0 && !state.is_default_free && (
                              <span className="inline-flex items-center gap-0.5 rounded-md border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 text-[9.5px] font-extrabold text-amber-700 dark:text-amber-300">
                                <Gift className="h-2.5 w-2.5" />
                                <span>{state.trial_days}d Trial</span>
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[var(--ps-text-muted)] leading-relaxed">
                            {state.tagline.trim() ||
                              state.info.trim() ||
                              'Add a tagline or description in Section 1.'}
                          </p>
                        </div>

                        {/* Interactive Duration Switcher */}
                        {!state.is_default_free && activePreviewPrices.length > 1 && (
                          <div className="flex flex-wrap gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1">
                            {activePreviewPrices.map((pr) => {
                              const selected =
                                pr.localKey === resolvedPreviewPrice?.localKey;
                              return (
                                <button
                                  key={pr.localKey}
                                  type="button"
                                  onClick={() => setPreviewPriceKey(pr.localKey)}
                                  className={`h-7 flex-1 min-w-[68px] rounded-lg px-2 text-[10.5px] font-bold transition-colors cursor-pointer ${
                                    selected
                                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                  }`}
                                >
                                  {pr.duration_label}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Price Box with Standardized Per-Day Rate */}
                        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2.5 space-y-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <div className="flex items-baseline gap-1.5">
                              <span className="font-mono text-2xl font-extrabold tabular-nums text-[var(--ps-text)]">
                                {state.is_default_free
                                  ? 'Free'
                                  : `₹${(
                                      resolvedPreviewPrice?.price_inr ?? 0
                                    ).toLocaleString('en-IN')}`}
                              </span>
                              <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                                {state.is_default_free
                                  ? 'Forever'
                                  : `/ ${formatStandardDurationSuffix(
                                      resolvedPreviewPrice?.duration_days ?? 30,
                                      resolvedPreviewPrice?.duration_label
                                    )}`}
                              </span>
                            </div>
                            <span className="rounded-md bg-[var(--ps-accent)]/12 px-2 py-0.5 font-mono text-[11px] font-extrabold text-[var(--ps-accent)]">
                              {state.is_default_free
                                ? '₹0 / day'
                                : formatPerDayPrice(
                                    resolvedPreviewPrice?.price_inr ?? 0,
                                    resolvedPreviewPrice?.duration_days ?? 30,
                                    resolvedPreviewPrice?.duration_label
                                  )}
                            </span>
                          </div>
                          {!state.is_default_free &&
                            resolvedPreviewPrice?.compare_at_inr &&
                            resolvedPreviewPrice.compare_at_inr >
                              resolvedPreviewPrice.price_inr && (
                              <div className="font-mono text-[10.5px] line-through text-[var(--ps-text-muted)]">
                                Was ₹
                                {resolvedPreviewPrice.compare_at_inr.toLocaleString(
                                  'en-IN'
                                )}
                              </div>
                            )}
                        </div>

                        {/* Enabled Perks & Quotas Only (Synced with Homepage & /pricing) */}
                        <div className="space-y-1.5 pt-2 border-t border-[var(--ps-border)]/70">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                            Included Perks &amp; Quotas ({previewPerks.length})
                          </div>
                          {previewPerks.length === 0 ? (
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Enable quotas or capabilities on the left to preview customer perks.
                            </p>
                          ) : (
                            <ul className="space-y-1.5">
                              {previewPerks.slice(0, 8).map((perk) => (
                                <li
                                  key={perk.key}
                                  className="flex items-start gap-1.5 text-[11px] text-[var(--ps-text)]"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                                  <span>{perk.text}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Sticky Footer */}
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-2.5">
                <div className="flex items-center gap-2 text-[11px] text-[var(--ps-text-muted)]">
                  <Tag className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>
                    {state.is_default_free
                      ? 'Default Free Baseline'
                      : `${state.prices.length} duration slab${state.prices.length === 1 ? '' : 's'} · ${isPrivateTarget ? `VIP (${state.target_user_ids.length})` : 'Public'}`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void requestClose()}
                    className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    data-testid="base-plan-editor-save-btn"
                    onClick={() => void handleSaveClick()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] shadow-2xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {saving
                        ? 'Saving…'
                        : state.id
                          ? 'Save Base Plan'
                          : 'Create Base Plan'}
                    </span>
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

export default BasePlanEditorModal;
