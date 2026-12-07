'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Calculator,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Infinity as InfinityIcon,
  Info,
  Layers,
  Loader2,
  Minus,
  Plus,
  Repeat,
  Save,
  Sliders,
  Sparkles,
  Star,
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
import type {
  ExistingPlanSlugRef,
  PlanCategoryOption,
} from '@/components/workspaces/superadmin/BasePlanEditorModal';
import {
  ADDON_APPLIES_TO_OPTIONS,
  ADDON_DURATION_MODE_OPTIONS,
  ADDON_TYPE_OPTIONS,
  ELIGIBLE_BASE_SCOPE_OPTIONS,
  PLAN_QUICK_TEMPLATES,
  PLAN_ROLE_OPTIONS,
  PLAN_VERTICAL_OPTIONS,
  QUOTA_SCOPE_META,
  computeCotermProration,
  computeStackedEntitlements,
  createDefaultPlanFormState,
  createZeroedAddonDraft,
  derivePlanHighlights,
  slugifyPlanTitle,
  type AddonAppliesTo,
  type AddonDurationMode,
  type AddonTypeKey,
  type EligibleBaseScope,
  type PlanFormState,
  type PlanPriceTierDraft,
  type PlanQuotaField,
  type PlanQuotaKey,
  type QuotaScopeKind,
} from '@/lib/subscriptions/plan-form-serializer';

export interface AddonPackEditorModalProps {
  open: boolean;
  initialState: PlanFormState;
  existingPlans: ExistingPlanSlugRef[];
  basePlans?: PlanFormState[];
  allCategories: PlanCategoryOption[];
  saving: boolean;
  onClose: () => void;
  onSave: (
    nextState: PlanFormState,
    removedPriceIds: string[]
  ) => Promise<void>;
}

type AddonSectionId = 'delta' | 'stacking' | 'simulator';

const ADDON_SECTIONS: ReadonlyArray<{
  id: AddonSectionId;
  shortLabel: string;
  fullLabel: string;
}> = [
  { id: 'delta', shortLabel: '1. Pack & +Delta', fullLabel: '1. Pack Identity & +Delta' },
  {
    id: 'stacking',
    shortLabel: '2. Stacking & Pricing',
    fullLabel: '2. Stacking, Eligibility & Pricing',
  },
  {
    id: 'simulator',
    shortLabel: '3. Stack Simulator',
    fullLabel: '3. Live Stack Simulator & Preview',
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

const ADDON_PRICE_PRESETS: ReadonlyArray<{
  label: string;
  shortChip: string;
  days: number;
  defaultPrice: number;
}> = [
  { label: '7 Days', shortChip: '+ 7d', days: 7, defaultPrice: 49 },
  { label: 'Monthly', shortChip: '+ Monthly', days: 30, defaultPrice: 149 },
  { label: 'Quarterly', shortChip: '+ Quarterly', days: 90, defaultPrice: 399 },
  { label: 'Annual', shortChip: '+ Annual', days: 365, defaultPrice: 1499 },
];

const SIM_REMAINING_DAYS_PRESETS = [3, 10, 18, 25] as const;

const NUMERIC_DELTA_FIELDS: ReadonlyArray<{
  key:
    | 'max_listings'
    | 'max_real_estate_listings'
    | 'max_staff'
    | 'max_marketplace_items'
    | 'max_menu_items'
    | 'max_bookable_resources'
    | 'max_gallery_photos'
    | 'max_360_views'
    | 'monthly_bulletin_posts'
    | 'active_boost_slots';
  singular: string;
  plural: string;
}> = [
  { key: 'max_listings', singular: 'storefront', plural: 'storefronts' },
  {
    key: 'max_real_estate_listings',
    singular: 'Real Estate slot',
    plural: 'Real Estate slots',
  },
  { key: 'max_staff', singular: 'staff seat', plural: 'staff seats' },
  {
    key: 'max_marketplace_items',
    singular: 'shop item',
    plural: 'shop items',
  },
  { key: 'max_menu_items', singular: 'menu dish', plural: 'menu dishes' },
  {
    key: 'max_bookable_resources',
    singular: 'bookable unit',
    plural: 'bookable units',
  },
  {
    key: 'max_gallery_photos',
    singular: 'gallery photo',
    plural: 'gallery photos',
  },
  { key: 'max_360_views', singular: '360° view', plural: '360° views' },
  {
    key: 'monthly_bulletin_posts',
    singular: 'monthly bulletin',
    plural: 'monthly bulletins',
  },
  {
    key: 'active_boost_slots',
    singular: 'spotlight boost slot',
    plural: 'spotlight boost slots',
  },
];

interface AddonQuickPreset {
  id: string;
  name: string;
  description: string;
  apply: (origin: PlanFormState) => PlanFormState;
}

const ADDON_QUICK_PRESETS: readonly AddonQuickPreset[] = [
  ...PLAN_QUICK_TEMPLATES.filter((t) => t.is_addon).map((tpl) => ({
    id: tpl.id,
    name: tpl.name.replace(/\s*\(Add-On\)\s*$/i, ''),
    description: tpl.description,
    apply: (origin: PlanFormState) => lockAddonPackState(tpl.apply(origin)),
  })),
  {
    id: 'addon_extra_storefront_1',
    name: '+1 Storefront',
    description: 'Add +1 permanent business storefront slot (stackable up to 5×).',
    apply: (origin) =>
      lockAddonPackState({
        ...createZeroedAddonDraft(origin.sort_order),
        id: origin.id,
        title: '+1 Extra Business Storefront',
        slug: 'addon-extra-storefront',
        tagline: 'Add +1 active permanent business storefront on top of any plan.',
        info: 'Expand your account with an additional permanent storefront slot. Stackable up to 5× and co-termed with your base plan.',
        addon_type: 'storefront_slot',
        max_stack_qty: 5,
        max_listings: { value: 1, unlimited: false },
        prices: [
          {
            localKey: 'tpl-addon-sf-30',
            duration_label: 'Monthly',
            duration_days: 30,
            price_inr: 199,
            compare_at_inr: 249,
            is_default: true,
            is_active: true,
            sort_order: 10,
          },
        ],
      }),
  },
  {
    id: 'addon_extra_staff_3',
    name: '+3 Staff Seats',
    description: 'Add +3 delegated staff operator seats (stackable up to 5×).',
    apply: (origin) =>
      lockAddonPackState({
        ...createZeroedAddonDraft(origin.sort_order),
        id: origin.id,
        title: '+3 Extra Staff Seats',
        slug: 'addon-extra-staff-3',
        tagline: 'Delegate orders, POS & bookings to +3 extra team members.',
        info: 'Adds 3 role-based staff operator seats onto your account pool. Co-terms cleanly with your active base plan.',
        addon_type: 'staff_seats',
        max_stack_qty: 5,
        staffing_enabled: true,
        max_staff: { value: 3, unlimited: false },
        prices: [
          {
            localKey: 'tpl-addon-staff-30',
            duration_label: 'Monthly',
            duration_days: 30,
            price_inr: 149,
            compare_at_inr: 199,
            is_default: true,
            is_active: true,
            sort_order: 10,
          },
        ],
      }),
  },
  {
    id: 'addon_print_ordering',
    name: 'Online Print Ordering',
    description: 'Unlock PDF/photo document print desk & custom flex quotes.',
    apply: (origin) =>
      lockAddonPackState({
        ...createZeroedAddonDraft(origin.sort_order),
        id: origin.id,
        title: 'Online Print Ordering',
        slug: 'addon-print-suite',
        tagline: 'Accept online document print uploads & custom design quotes.',
        info: 'Unlocks the remote print ordering desk, rate card calculator, and custom flex/banner quoting on any storefront.',
        addon_type: 'print_ordering',
        max_stack_qty: 1,
        print_order: true,
        print_custom_digital: true,
        prices: [
          {
            localKey: 'tpl-addon-print-30',
            duration_label: 'Monthly',
            duration_days: 30,
            price_inr: 149,
            compare_at_inr: 199,
            is_default: true,
            is_active: true,
            sort_order: 10,
          },
        ],
      }),
  },
];

type ExtraComboFieldKey =
  | 'max_listings'
  | 'max_real_estate_listings'
  | 'real_estate_poly'
  | 'max_staff'
  | 'can_use_pos'
  | 'print_order'
  | 'print_custom_digital'
  | 'max_marketplace_items'
  | 'max_menu_items'
  | 'active_boost_slots'
  | 'max_gallery_photos'
  | 'max_360_views'
  | 'can_accept_bookings'
  | 'max_bookable_resources'
  | 'online_payment'
  | 'pnd_dispatch'
  | 'monthly_bulletin_posts'
  | 'counter_qr_posters';

const PRIMARY_DELTA_KEYS_BY_TYPE: Record<AddonTypeKey, readonly ExtraComboFieldKey[]> = {
  storefront_slot: ['max_listings'],
  property_pack: ['max_real_estate_listings', 'real_estate_poly'],
  staff_seats: ['max_staff'],
  pos_desk: ['can_use_pos', 'counter_qr_posters'],
  print_ordering: ['print_order', 'print_custom_digital'],
  catalogue_items: ['max_marketplace_items', 'max_menu_items'],
  boost: ['active_boost_slots'],
  custom: [],
};

const ALL_COMBO_DELTA_KEYS: readonly ExtraComboFieldKey[] = [
  'max_listings',
  'max_real_estate_listings',
  'real_estate_poly',
  'max_staff',
  'can_use_pos',
  'print_order',
  'print_custom_digital',
  'max_marketplace_items',
  'max_menu_items',
  'active_boost_slots',
  'max_gallery_photos',
  'max_360_views',
  'can_accept_bookings',
  'max_bookable_resources',
  'online_payment',
  'pnd_dispatch',
  'monthly_bulletin_posts',
  'counter_qr_posters',
];

function isDeltaKeyActive(
  state: PlanFormState,
  key: ExtraComboFieldKey
): boolean {
  switch (key) {
    case 'max_listings':
      return state.max_listings.unlimited || state.max_listings.value > 0;
    case 'max_real_estate_listings':
      return (
        state.max_real_estate_listings.unlimited ||
        state.max_real_estate_listings.value > 0
      );
    case 'real_estate_poly':
      return state.real_estate_poly;
    case 'max_staff':
      return (
        state.staffing_enabled ||
        state.max_staff.unlimited ||
        state.max_staff.value > 0
      );
    case 'can_use_pos':
      return state.can_use_pos;
    case 'print_order':
      return state.print_order;
    case 'print_custom_digital':
      return state.print_custom_digital;
    case 'max_marketplace_items':
      return (
        state.max_marketplace_items.unlimited ||
        state.max_marketplace_items.value > 0
      );
    case 'max_menu_items':
      return state.max_menu_items.unlimited || state.max_menu_items.value > 0;
    case 'active_boost_slots':
      return (
        state.featured_boost_enabled ||
        state.active_boost_slots.unlimited ||
        state.active_boost_slots.value > 0
      );
    case 'max_gallery_photos':
      return (
        state.max_gallery_photos.unlimited || state.max_gallery_photos.value > 0
      );
    case 'max_360_views':
      return state.max_360_views.unlimited || state.max_360_views.value > 0;
    case 'can_accept_bookings':
      return state.can_accept_bookings;
    case 'max_bookable_resources':
      return (
        state.max_bookable_resources.unlimited ||
        state.max_bookable_resources.value > 0
      );
    case 'online_payment':
      return state.online_payment;
    case 'pnd_dispatch':
      return state.pnd_dispatch;
    case 'monthly_bulletin_posts':
      return (
        state.can_post_bulletin ||
        state.monthly_bulletin_posts.unlimited ||
        state.monthly_bulletin_posts.value > 0
      );
    case 'counter_qr_posters':
      return state.counter_qr_posters;
  }
}

function lockAddonPackState(state: PlanFormState): PlanFormState {
  return {
    ...state,
    is_default_free: false,
    is_addon: true,
    plan_scope: 'addon_pack',
    trial_days: 0,
    auto_trial_on_approval: false,
    grace_period_days: 0,
    is_featured: false,
    is_popular: false,
  };
}

function createFallbackFreeTierBaseline(): PlanFormState {
  const base = createDefaultPlanFormState(0, 0);
  return {
    ...base,
    id: '__synthetic_default_free__',
    title: 'Default Free Tier',
    slug: 'default_free_tier',
    is_default_free: true,
    is_addon: false,
    prices: [
      {
        localKey: 'free-0',
        duration_label: 'Free Forever',
        duration_days: 30,
        price_inr: 0,
        compare_at_inr: null,
        is_default: true,
        is_active: true,
        sort_order: 10,
      },
    ],
    max_listings: { value: 1, unlimited: false },
    max_real_estate_listings: { value: 0, unlimited: false },
    real_estate_poly: false,
    max_gallery_photos: { value: 4, unlimited: false },
    max_360_views: { value: 0, unlimited: false },
    online_payment: false,
    shop_basket_checkout: false,
    max_marketplace_items: { value: 5, unlimited: false },
    restaurant_menu_ordering: false,
    restaurant_table_booking: false,
    max_menu_items: { value: 5, unlimited: false },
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
    featured_boost_enabled: false,
    active_boost_slots: { value: 0, unlimited: false },
  };
}

function validateSlug(
  slugRaw: string,
  existingPlans: ExistingPlanSlugRef[],
  editingId: string | null
): string | null {
  const slug = slugRaw.trim().toLowerCase();
  if (!slug) return 'Add-On slug is required.';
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
          ? 'border-indigo-500/50 bg-indigo-500/8'
          : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
      } ${
        disabled
          ? 'opacity-55 cursor-not-allowed'
          : 'hover:border-indigo-500/60 cursor-pointer'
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
            ? 'border-indigo-500 bg-indigo-600'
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

function AddonDeltaQuotaRow({
  quotaKey,
  quota,
  onChange,
  min = 0,
  max = 10000,
  testId,
}: {
  quotaKey: PlanQuotaKey;
  quota: PlanQuotaField;
  onChange: (next: PlanQuotaField) => void;
  min?: number;
  max?: number;
  testId?: string;
}) {
  const meta = QUOTA_SCOPE_META[quotaKey];
  const isPositive = quota.unlimited || quota.value > 0;

  return (
    <div
      className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 transition-colors ${
        isPositive
          ? 'border-indigo-500/45 bg-indigo-500/6'
          : 'border-[var(--ps-border)] bg-[var(--ps-bg)]'
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-[var(--ps-text)] leading-tight">
            + {meta.label}
          </span>
          <ScopeBadge scope={meta.scope} />
        </div>
        <div className="mt-0.5 text-[10.5px] text-[var(--ps-text-muted)] leading-snug">
          {meta.helperText}
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {!quota.unlimited ? (
          <div className="relative flex items-center">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-2 font-mono text-xs font-extrabold text-indigo-600 dark:text-indigo-300"
            >
              +
            </span>
            <input
              type="number"
              min={min}
              max={max}
              data-testid={testId}
              value={quota.value}
              onChange={(e) => {
                const parsed = parseInt(e.target.value, 10);
                const clamped = Number.isNaN(parsed)
                  ? min
                  : Math.min(max, Math.max(min, parsed));
                onChange({ value: clamped, unlimited: false });
              }}
              className="h-8 w-20 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-5 pr-2 text-right font-mono text-xs font-bold tabular-nums text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
            />
          </div>
        ) : (
          <span className="inline-flex h-8 items-center rounded-lg border border-indigo-500/40 bg-indigo-500/12 px-2.5 font-mono text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
            +∞ Unlimited
          </span>
        )}
        <button
          type="button"
          aria-pressed={quota.unlimited}
          title={quota.unlimited ? 'Switch to numeric increment' : 'Set unlimited (+∞)'}
          onClick={() =>
            onChange({
              value: Math.max(min, quota.value || 5),
              unlimited: !quota.unlimited,
            })
          }
          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
            quota.unlimited
              ? 'border-indigo-500 bg-indigo-600 text-white'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
          }`}
        >
          <InfinityIcon className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function AddonPackEditorModal({
  open,
  initialState,
  existingPlans,
  basePlans = [],
  allCategories,
  saving,
  onClose,
  onSave,
}: AddonPackEditorModalProps) {
  const isHydrated = useHydrated();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();

  const lockedInitial = useMemo(
    () => lockAddonPackState(initialState),
    [initialState]
  );

  const [state, setState] = useState<PlanFormState>(lockedInitial);
  const [activeSection, setActiveSection] = useState<AddonSectionId>('delta');
  const [removedPriceIds, setRemovedPriceIds] = useState<string[]>([]);
  const [priceSeq, setPriceSeq] = useState(1);
  const [highlightInput, setHighlightInput] = useState('');
  const [appliedPresetId, setAppliedPresetId] = useState('');
  const [showComboDrawer, setShowComboDrawer] = useState(
    lockedInitial.addon_type === 'custom'
  );
  const [showAudienceDrawer, setShowAudienceDrawer] = useState(
    lockedInitial.target_scope === 'selected_users'
  );
  const [showCategoryPicker, setShowCategoryPicker] = useState(
    lockedInitial.applicable_category_ids.length > 0
  );
  const [titleTouched, setTitleTouched] = useState(false);
  const [slugTouched, setSlugTouched] = useState(Boolean(lockedInitial.id));
  const [submitAttempted, setSubmitAttempted] = useState(false);

  // Simulator Base Plans
  const simulatorBaseOptions = useMemo(() => {
    const nonAddonBases = basePlans.filter(
      (p) => !p.is_addon && !p.is_archived && p.id !== state.id
    );
    const hasFree = nonAddonBases.some((p) => p.is_default_free);
    const list: PlanFormState[] = hasFree
      ? [...nonAddonBases]
      : [createFallbackFreeTierBaseline(), ...nonAddonBases];
    return list.sort((a, b) => {
      if (a.is_default_free !== b.is_default_free) {
        return a.is_default_free ? -1 : 1;
      }
      return a.sort_order - b.sort_order;
    });
  }, [basePlans, state.id]);

  const selectableEligibilityBasePlans = useMemo(
    () =>
      basePlans.filter(
        (p) =>
          !p.is_addon &&
          !p.is_archived &&
          Boolean(p.id) &&
          p.id !== state.id
      ),
    [basePlans, state.id]
  );

  const [simBasePlanId, setSimBasePlanId] = useState<string>(
    () =>
      simulatorBaseOptions.find((p) => !p.is_default_free)?.id ||
      simulatorBaseOptions[0]?.id ||
      '__synthetic_default_free__'
  );
  const [simStackQty, setSimStackQty] = useState<number>(1);
  const [simDaysRemaining, setSimDaysRemaining] = useState<number>(18);

  const activeNumericDeltas = useMemo(
    () =>
      NUMERIC_DELTA_FIELDS.map((meta) => {
        const q = state[meta.key];
        return !q.unlimited && q.value > 0
          ? { ...meta, perPack: Math.floor(q.value) }
          : null;
      }).filter(
        (
          item
        ): item is (typeof NUMERIC_DELTA_FIELDS)[number] & {
          perPack: number;
        } => item !== null
      ),
    [state]
  );

  const hasNumericDelta = activeNumericDeltas.length > 0;
  const effectiveMaxStackQty = hasNumericDelta
    ? Math.max(1, Math.min(50, Math.floor(state.max_stack_qty || 1)))
    : 1;

  const repeatableReadoutText = useMemo(() => {
    if (!hasNumericDelta || effectiveMaxStackQty <= 1) return '';
    const parts = activeNumericDeltas.slice(0, 2).map((d) => {
      const total = d.perPack * effectiveMaxStackQty;
      return `+${total} extra ${total === 1 ? d.singular : d.plural}`;
    });
    const moreSuffix =
      activeNumericDeltas.length > 2
        ? ` (+${activeNumericDeltas.length - 2} more)`
        : '';
    return `Up to ${effectiveMaxStackQty} packs = max ${parts.join(', ')}${moreSuffix}`;
  }, [activeNumericDeltas, effectiveMaxStackQty, hasNumericDelta]);

  const clampedSimQty = Math.min(
    effectiveMaxStackQty,
    Math.max(1, simStackQty)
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
      title: 'Discard Unsaved Add-On Changes?',
      description:
        'You have unsaved edits in this Stackable Add-On Pack. Closing now will discard those changes.',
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
    const candidate = slugifyPlanTitle(state.slug || state.title);
    return validateSlug(candidate, existingPlans, state.id);
  }, [state.slug, state.title, existingPlans, state.id]);

  const validationErrors = useMemo(() => {
    const errs: string[] = [];
    if (state.title.trim().length < 2) {
      errs.push('Add-On Pack Title must be at least 2 characters.');
    }
    if (slugError) {
      errs.push(slugError);
    }
    if (state.prices.length === 0) {
      errs.push('Add at least one duration pricing slab.');
    }
    if (
      state.eligible_base_scope === 'specific_plans' &&
      state.eligible_base_plan_ids.length === 0
    ) {
      errs.push(
        'Select at least one eligible Base Plan when eligibility is Specific Base Plans.'
      );
    }
    if (
      state.target_scope === 'selected_users' &&
      state.target_user_ids.length === 0
    ) {
      errs.push(
        'Select at least one VIP user when Target Audience is Private.'
      );
    }
    return errs;
  }, [
    state.title,
    slugError,
    state.prices.length,
    state.eligible_base_scope,
    state.eligible_base_plan_ids.length,
    state.target_scope,
    state.target_user_ids.length,
  ]);

  const applyQuickPreset = (preset: AddonQuickPreset) => {
    const populated = preset.apply(state);
    setState(populated);
    setAppliedPresetId(preset.id);
    setSlugTouched(false);
    setTitleTouched(false);
    setShowComboDrawer(populated.addon_type === 'custom');
    toast.info(`Applied "${preset.name}" Add-On template.`);
  };

  // Primary vs extra combo delta keys
  const { primaryDeltaKeys, extraComboKeys, activeExtraComboCount } =
    useMemo(() => {
      const primary = PRIMARY_DELTA_KEYS_BY_TYPE[state.addon_type] ?? [];
      const primarySet = new Set<ExtraComboFieldKey>(primary);
      const extras = ALL_COMBO_DELTA_KEYS.filter((k) => !primarySet.has(k));
      const activeExtras = extras.filter((k) => isDeltaKeyActive(state, k)).length;
      return {
        primaryDeltaKeys: primary,
        extraComboKeys: extras,
        activeExtraComboCount: activeExtras,
      };
    }, [state]);

  // Taxonomy helpers for optional audience drawer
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

  const isAllVerticals =
    state.applicable_root_keys.length === 0 ||
    state.applicable_root_keys.includes('*');
  const isPrivateTarget = state.target_scope === 'selected_users';
  const isNewAddon = !state.id;

  const audienceSummaryText = useMemo(() => {
    const roleNames =
      state.applicable_roles.length === 0 ||
      (state.applicable_roles.length === 2 &&
        state.applicable_roles.includes('owner') &&
        state.applicable_roles.includes('business_owner'))
        ? 'All Owners'
        : state.applicable_roles
            .map(
              (id) => PLAN_ROLE_OPTIONS.find((r) => r.id === id)?.label || id
            )
            .join(', ');
    const verticalNames = isAllVerticals
      ? 'All Verticals'
      : state.applicable_root_keys
          .map(
            (k) => PLAN_VERTICAL_OPTIONS.find((v) => v.key === k)?.label || k
          )
          .join(', ');
    const audienceName = isPrivateTarget
      ? `VIP (${state.target_user_ids.length})`
      : 'Public';
    return `${roleNames} · ${verticalNames} · ${audienceName}`;
  }, [
    state.applicable_roles,
    state.applicable_root_keys,
    state.target_user_ids.length,
    isAllVerticals,
    isPrivateTarget,
  ]);

  const toggleEligibleBasePlanId = (planId: string) => {
    setState((prev) => {
      const exists = prev.eligible_base_plan_ids.includes(planId);
      const next = exists
        ? prev.eligible_base_plan_ids.filter((id) => id !== planId)
        : [...prev.eligible_base_plan_ids, planId];
      return { ...prev, eligible_base_plan_ids: next };
    });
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
      return { ...prev, applicable_category_ids: nextIds };
    });
  };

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

  const addPricePreset = (preset: {
    label: string;
    days: number;
    defaultPrice: number;
  }) => {
    const seq = priceSeq + 1;
    setPriceSeq(seq);
    const nextRow: PlanPriceTierDraft = {
      localKey: `addon-slab-${seq}-${preset.days}`,
      duration_label: preset.label,
      duration_days: preset.days,
      price_inr: preset.defaultPrice,
      compare_at_inr: null,
      is_default: state.prices.length === 0,
      is_active: true,
      sort_order: (state.prices.length + 1) * 10,
    };
    setState((prev) => ({ ...prev, prices: [...prev.prices, nextRow] }));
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
      toast.warning('Each Add-On Pack must keep at least one duration slab.');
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

  const updatePrimaryCotermRate = (patch: {
    price_inr?: number;
    compare_at_inr?: number | null;
  }) => {
    setState((prev) => {
      const target =
        prev.prices.find((p) => p.is_default && p.is_active) ||
        prev.prices.find((p) => p.is_default) ||
        prev.prices[0];
      if (!target) {
        return {
          ...prev,
          prices: [
            {
              localKey: 'coterm-default-30',
              duration_label: 'Co-Term (30d rate)',
              duration_days: 30,
              price_inr: patch.price_inr ?? 0,
              compare_at_inr: patch.compare_at_inr ?? null,
              is_default: true,
              is_active: true,
              sort_order: 10,
            },
          ],
        };
      }
      return {
        ...prev,
        prices: prev.prices.map((row) =>
          row.localKey === target.localKey
            ? { ...row, ...patch, is_default: true, is_active: true }
            : row
        ),
      };
    });
  };

  const handleSaveClick = async () => {
    setSubmitAttempted(true);
    if (validationErrors.length > 0) {
      if (state.title.trim().length < 2 || slugError) {
        setActiveSection('delta');
      } else {
        setActiveSection('stacking');
      }
      toast.error(validationErrors[0]);
      return;
    }

    const cleanTitle = state.title.trim();
    const cleanSlug = slugifyPlanTitle(state.slug || cleanTitle);
    const primarySlab =
      state.prices.find((p) => p.is_default && p.is_active) ||
      state.prices.find((p) => p.is_default) ||
      state.prices[0];
    const primaryPriceInr = Math.max(
      0,
      Math.round(Number(primarySlab?.price_inr ?? 0) || 0)
    );
    const primaryCompareAt =
      primarySlab?.compare_at_inr !== null &&
      primarySlab?.compare_at_inr !== undefined &&
      Number(primarySlab.compare_at_inr) > 0
        ? Math.round(Number(primarySlab.compare_at_inr))
        : null;

    const isCoTermed = state.addon_duration_mode === 'co_term_with_base';
    const purchaseLimitSummary = !hasNumericDelta
      ? 'Single unlock (1×)'
      : effectiveMaxStackQty === 1
        ? 'Once only (1×)'
        : `Repeatable up to ${effectiveMaxStackQty}×`;
    const rateSummary = isCoTermed
      ? state.prorate_coterm
        ? `Rate: ₹${primaryPriceInr.toLocaleString('en-IN')} / 30d (Co-Termed · Prorated)`
        : `Rate: ₹${primaryPriceInr.toLocaleString('en-IN')} / cycle (Co-Termed · Flat)`
      : `Primary Price: ₹${primaryPriceInr.toLocaleString('en-IN')} / ${primarySlab?.duration_label ?? '30d'} (${state.prices.length} slab${state.prices.length === 1 ? '' : 's'})`;

    const confirmed = await confirm({
      title: state.id
        ? `Save Changes to Add-On "${cleanTitle}"?`
        : `Create Stackable Add-On "${cleanTitle}"?`,
      description:
        'Saves only positive capability/quota deltas + purchase limit & co-term rules atomically to subscription_plans and subscription_plan_prices.',
      impactSummary: [
        `Category: ${state.addon_type} · Applies: ${state.addon_applies_to === 'single_listing' ? 'Single Listing' : 'Account-Wide'} · ${purchaseLimitSummary}`,
        rateSummary,
      ],
      confirmLabel: state.id ? 'Save Add-On Pack' : 'Create Add-On Pack',
      cancelLabel: 'Back to Editor',
      variant: 'info',
    });
    if (!confirmed) return;

    const normalizedPrices: PlanPriceTierDraft[] = isCoTermed
      ? [
          {
            ...(primarySlab?.id ? { id: primarySlab.id } : {}),
            localKey: primarySlab?.localKey || 'coterm-default-30',
            duration_label: 'Co-Term (30d rate)',
            duration_days: 30,
            price_inr: primaryPriceInr,
            compare_at_inr: primaryCompareAt,
            is_default: true,
            is_active: true,
            sort_order: 10,
          },
        ]
      : state.prices;

    await onSave(
      lockAddonPackState({
        ...state,
        title: cleanTitle,
        slug: cleanSlug,
        max_stack_qty: effectiveMaxStackQty,
        prices: normalizedPrices,
      }),
      removedPriceIds
    );
  };

  // Simulator calculations
  const primaryPriceSlab = useMemo(
    () =>
      state.prices.find((p) => p.is_default && p.is_active) ||
      state.prices.find((p) => p.is_default) ||
      state.prices[0],
    [state.prices]
  );

  const selectedSimBasePlan = useMemo(
    () =>
      simulatorBaseOptions.find((p) => (p.id || p.slug) === simBasePlanId) ||
      simulatorBaseOptions[0] ||
      createFallbackFreeTierBaseline(),
    [simulatorBaseOptions, simBasePlanId]
  );

  const stackSimulation = useMemo(
    () =>
      computeStackedEntitlements(
        selectedSimBasePlan,
        lockAddonPackState({ ...state, max_stack_qty: effectiveMaxStackQty }),
        clampedSimQty
      ),
    [selectedSimBasePlan, state, effectiveMaxStackQty, clampedSimQty]
  );

  const cotermProrationPreview = useMemo(() => {
    const unitPrice = primaryPriceSlab?.price_inr ?? 0;
    const cycleDays =
      state.addon_duration_mode === 'co_term_with_base'
        ? 30
        : primaryPriceSlab?.duration_days ?? 30;
    return computeCotermProration({
      addonPriceInr: unitPrice * clampedSimQty,
      addonCycleDays: cycleDays,
      baseDaysRemaining: simDaysRemaining,
      prorateCoterm: state.prorate_coterm,
      minFloorInr: 29,
    });
  }, [
    primaryPriceSlab,
    state.addon_duration_mode,
    clampedSimQty,
    simDaysRemaining,
    state.prorate_coterm,
  ]);

  const previewHighlights = useMemo(
    () => derivePlanHighlights(lockAddonPackState(state)),
    [state]
  );

  const renderDeltaControl = (key: ExtraComboFieldKey) => {
    switch (key) {
      case 'max_listings':
        return (
          <AddonDeltaQuotaRow
            key={key}
            quotaKey="max_listings"
            quota={state.max_listings}
            onChange={(q) =>
              setState((prev) => ({ ...prev, max_listings: q }))
            }
            testId="addon-delta-max-listings"
          />
        );
      case 'max_real_estate_listings':
        return (
          <AddonDeltaQuotaRow
            key={key}
            quotaKey="max_real_estate_listings"
            quota={state.max_real_estate_listings}
            onChange={(q) =>
              setState((prev) => ({ ...prev, max_real_estate_listings: q }))
            }
            testId="addon-delta-max-real-estate"
          />
        );
      case 'real_estate_poly':
        return (
          <PillSwitch
            key={key}
            label="Unlock Real Estate Boundary Polygons"
            description="Interactive plot boundary overlays & area readout"
            badge="Real Estate"
            checked={state.real_estate_poly}
            onChange={(next) =>
              setState((prev) => ({ ...prev, real_estate_poly: next }))
            }
          />
        );
      case 'max_staff':
        return (
          <AddonDeltaQuotaRow
            key={key}
            quotaKey="max_staff_members"
            quota={state.max_staff}
            onChange={(q) =>
              setState((prev) => ({
                ...prev,
                max_staff: q,
                staffing_enabled: q.unlimited || q.value > 0,
              }))
            }
            testId="addon-delta-max-staff"
          />
        );
      case 'can_use_pos':
        return (
          <PillSwitch
            key={key}
            label="Unlock Counter POS Desk"
            description="Rapid POS billing, cash shifts & 80mm thermal receipts"
            badge="POS"
            checked={state.can_use_pos}
            onChange={(next) =>
              setState((prev) => ({ ...prev, can_use_pos: next }))
            }
            testId="addon-delta-can-use-pos"
          />
        );
      case 'counter_qr_posters':
        return (
          <PillSwitch
            key={key}
            label="Unlock Counter & Table QR Posters"
            description="Printable storefront & table QR kits"
            badge="Counter"
            checked={state.counter_qr_posters}
            onChange={(next) =>
              setState((prev) => ({ ...prev, counter_qr_posters: next }))
            }
          />
        );
      case 'print_order':
        return (
          <PillSwitch
            key={key}
            label="Unlock Online Print & Digital Orders"
            description="PDF/photo upload print desk with per-page rate cards"
            badge="Print"
            checked={state.print_order}
            onChange={(next) =>
              setState((prev) => ({ ...prev, print_order: next }))
            }
          />
        );
      case 'print_custom_digital':
        return (
          <PillSwitch
            key={key}
            label="Unlock Custom Design & Flex Quotes"
            description="Manual quoting for banners, cards & digital artwork"
            badge="Print"
            checked={state.print_custom_digital}
            onChange={(next) =>
              setState((prev) => ({ ...prev, print_custom_digital: next }))
            }
          />
        );
      case 'max_marketplace_items':
        return (
          <AddonDeltaQuotaRow
            key={key}
            quotaKey="max_marketplace_items"
            quota={state.max_marketplace_items}
            onChange={(q) =>
              setState((prev) => ({ ...prev, max_marketplace_items: q }))
            }
          />
        );
      case 'max_menu_items':
        return (
          <AddonDeltaQuotaRow
            key={key}
            quotaKey="max_menu_items"
            quota={state.max_menu_items}
            onChange={(q) =>
              setState((prev) => ({ ...prev, max_menu_items: q }))
            }
          />
        );
      case 'active_boost_slots':
        return (
          <AddonDeltaQuotaRow
            key={key}
            quotaKey="active_boost_slots"
            quota={state.active_boost_slots}
            onChange={(q) =>
              setState((prev) => ({
                ...prev,
                active_boost_slots: q,
                featured_boost_enabled: q.unlimited || q.value > 0,
              }))
            }
          />
        );
      case 'max_gallery_photos':
        return (
          <AddonDeltaQuotaRow
            key={key}
            quotaKey="max_gallery_photos"
            quota={state.max_gallery_photos}
            onChange={(q) =>
              setState((prev) => ({ ...prev, max_gallery_photos: q }))
            }
          />
        );
      case 'max_360_views':
        return (
          <AddonDeltaQuotaRow
            key={key}
            quotaKey="max_360_views"
            quota={state.max_360_views}
            onChange={(q) =>
              setState((prev) => ({ ...prev, max_360_views: q }))
            }
          />
        );
      case 'can_accept_bookings':
        return (
          <PillSwitch
            key={key}
            label="Unlock Online Bookings / Slots / Rooms"
            description="Powers /bookings turfs, halls, clinics & rooms"
            badge="Bookings"
            checked={state.can_accept_bookings}
            onChange={(next) =>
              setState((prev) => ({ ...prev, can_accept_bookings: next }))
            }
          />
        );
      case 'max_bookable_resources':
        return (
          <AddonDeltaQuotaRow
            key={key}
            quotaKey="max_bookable_resources"
            quota={state.max_bookable_resources}
            onChange={(q) =>
              setState((prev) => ({
                ...prev,
                max_bookable_resources: q,
                can_accept_bookings:
                  q.unlimited || q.value > 0 ? true : prev.can_accept_bookings,
              }))
            }
          />
        );
      case 'online_payment':
        return (
          <PillSwitch
            key={key}
            label="Unlock Online UPI / Razorpay Payments"
            description="Accept protected online payments & digital checkout"
            badge="Payments"
            checked={state.online_payment}
            onChange={(next) =>
              setState((prev) => ({ ...prev, online_payment: next }))
            }
          />
        );
      case 'pnd_dispatch':
        return (
          <PillSwitch
            key={key}
            label="Unlock Pick N Drop Dispatch"
            description="1-tap local rider courier dispatch for orders"
            badge="Delivery"
            checked={state.pnd_dispatch}
            onChange={(next) =>
              setState((prev) => ({ ...prev, pnd_dispatch: next }))
            }
          />
        );
      case 'monthly_bulletin_posts':
        return (
          <AddonDeltaQuotaRow
            key={key}
            quotaKey="monthly_bulletin_posts"
            quota={state.monthly_bulletin_posts}
            onChange={(q) =>
              setState((prev) => ({
                ...prev,
                monthly_bulletin_posts: q,
                can_post_bulletin: q.unlimited || q.value > 0,
              }))
            }
          />
        );
    }
  };

  if (!isHydrated || typeof document === 'undefined') return null;

  return createPortal(
    <>
      {confirmDialog}
      <AnimatePresence>
        {open && (
          <motion.div
            key="addon-pack-editor-backdrop"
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
                  ? `Edit Add-On Pack: ${state.title || 'Add-On Pack'}`
                  : 'Create Stackable Add-On Pack'
              }
              data-testid="addon-pack-editor-modal"
              initial={{ opacity: 0, y: 14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.98 }}
              transition={{ type: 'spring', damping: 28, stiffness: 340 }}
              onClick={(e) => e.stopPropagation()}
              className="relative flex w-full max-w-3xl max-h-[92dvh] flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
            >
              {/* Sticky Header + Quick Templates + 3-Section Pill Rail */}
              <div className="shrink-0 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 pt-3.5 pb-2.5 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm sm:text-base font-extrabold tracking-tight text-[var(--ps-text)] truncate">
                        {state.id
                          ? `Edit Add-On Pack: ${state.title || 'Untitled Pack'}`
                          : 'Create Stackable Add-On Pack'}
                      </h2>
                      <span className="inline-flex items-center gap-1 rounded-md border border-indigo-500/35 bg-indigo-500/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
                        <Layers className="h-2.5 w-2.5" />
                        <span>Stackable Add-On</span>
                      </span>
                      {isPrivateTarget && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-violet-500/35 bg-violet-500/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                          <UserCheck className="h-2.5 w-2.5" />
                          <span>Private VIP</span>
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-[var(--ps-text-muted)]">
                      Inherits everything from the user&apos;s active Base Plan (or Free Tier) and stacks only the extra slots or feature unlocks below.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void requestClose()}
                    aria-label="Close add-on pack editor"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:border-indigo-500 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Quick Templates Bar (New Add-On only) */}
                {isNewAddon && (
                  <div
                    data-testid="addon-quick-templates-bar"
                    className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
                  >
                    <span className="inline-flex items-center gap-1 shrink-0 text-[10.5px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)] pr-1">
                      <Wand2 className="h-3 w-3 text-indigo-600 dark:text-indigo-300" />
                      <span>Presets:</span>
                    </span>
                    {ADDON_QUICK_PRESETS.map((preset) => {
                      const active = appliedPresetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyQuickPreset(preset)}
                          className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                            active
                              ? 'border-indigo-500 bg-indigo-500/14 text-indigo-700 dark:text-indigo-300'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-indigo-500/60'
                          }`}
                        >
                          <Layers className="h-2.5 w-2.5 text-indigo-600 dark:text-indigo-300" />
                          <span>{preset.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 3-Section Pill Rail */}
                <div
                  role="tablist"
                  aria-label="Add-on pack editor sections"
                  className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5"
                >
                  {ADDON_SECTIONS.map((sec) => {
                    const active = activeSection === sec.id;
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-testid={`addon-section-tab-${sec.id}`}
                        onClick={() => setActiveSection(sec.id)}
                        className={`inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                          active
                            ? 'bg-indigo-600 text-white shadow-2xs'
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
                    SECTION 1 — PACK IDENTITY & WHAT IT ADDS (+DELTA)
                   ========================================================= */}
                {activeSection === 'delta' && (
                  <div className="space-y-4">
                    {/* Add-On Category + Focused Delta Panel */}
                    <div className="rounded-2xl border border-indigo-500/35 bg-indigo-500/5 p-3.5 space-y-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
                        <div className="space-y-1">
                          <span className="text-[11px] font-bold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
                            Add-On Category
                          </span>
                          <CustomSelectModal
                            value={state.addon_type}
                            onChange={(val) => {
                              const nextType = val as AddonTypeKey;
                              setState((prev) => ({
                                ...prev,
                                addon_type: nextType,
                              }));
                              if (nextType === 'custom') {
                                setShowComboDrawer(true);
                              }
                            }}
                            label="Select Add-On Pack Category"
                            hideLabel
                            options={ADDON_TYPE_OPTIONS.map((o) => ({
                              value: o.value,
                              label: o.label,
                              description: o.description,
                            }))}
                            triggerClassName="!min-h-0 h-9 !rounded-xl !px-3 !py-1.5 !text-xs"
                          />
                        </div>

                        <div className="flex items-start gap-2 rounded-xl border border-indigo-500/25 bg-[var(--ps-surface)]/90 px-3 py-2 text-[11px] text-[var(--ps-text-muted)]">
                          <Info className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-300 mt-0.5" />
                          <span>
                            Only set the <strong className="text-[var(--ps-text)]">+delta</strong> this pack adds. Unset fields never overwrite the Base Plan.
                          </span>
                        </div>
                      </div>

                      {/* Focused Primary Delta Controls */}
                      {primaryDeltaKeys.length > 0 ? (
                        <div className="space-y-2 pt-1">
                          <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                            What This Pack Adds (+Delta)
                          </div>
                          <div className="space-y-2">
                            {primaryDeltaKeys.map((k) => renderDeltaControl(k))}
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed border-indigo-500/35 bg-[var(--ps-surface)] px-3 py-2 text-xs text-[var(--ps-text-muted)]">
                          Custom Add-On Pack — pick any combination of bonus slots or feature unlocks in the combo drawer below.
                        </div>
                      )}

                      {/* Collapsible Extra Bonus Perk / Combo Delta Drawer */}
                      <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setShowComboDrawer((prev) => !prev)}
                          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--ps-surface-alt)]/50 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Sliders className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-300 shrink-0" />
                            <span className="text-xs font-bold text-[var(--ps-text)]">
                              + Add extra bonus perk / combo delta
                            </span>
                            {activeExtraComboCount > 0 && (
                              <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-extrabold text-indigo-700 dark:text-indigo-300">
                                {activeExtraComboCount} active
                              </span>
                            )}
                          </div>
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ps-text-muted)] shrink-0">
                            <span>{showComboDrawer ? 'Hide' : 'Expand'}</span>
                            {showComboDrawer ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </span>
                        </button>

                        {showComboDrawer && (
                          <div className="border-t border-[var(--ps-border)]/70 p-3 space-y-2">
                            {extraComboKeys.map((k) => renderDeltaControl(k))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Pack Identity */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label
                          htmlFor="addon-pack-title"
                          className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]"
                        >
                          Pack Title *
                        </label>
                        <input
                          id="addon-pack-title"
                          type="text"
                          value={state.title}
                          onBlur={() => setTitleTouched(true)}
                          onChange={(e) => {
                            const val = e.target.value;
                            setState((prev) => ({
                              ...prev,
                              title: val,
                              slug:
                                !prev.id && !slugTouched
                                  ? slugifyPlanTitle(val)
                                  : prev.slug,
                            }));
                          }}
                          placeholder="e.g., +5 Property Slots, Counter POS Desk"
                          className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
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
                          htmlFor="addon-pack-slug"
                          className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]"
                        >
                          Slug *
                        </label>
                        <input
                          id="addon-pack-slug"
                          type="text"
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
                          placeholder="e.g., addon-property-pack-5"
                          className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
                        />
                        {(slugTouched || submitAttempted) && slugError && (
                          <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                            {slugError}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="addon-pack-tagline"
                          className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]"
                        >
                          Short Tagline
                        </label>
                        <input
                          id="addon-pack-tagline"
                          type="text"
                          value={state.tagline}
                          onChange={(e) =>
                            setState((prev) => ({
                              ...prev,
                              tagline: e.target.value,
                            }))
                          }
                          placeholder="1-line pitch shown on /pricing#addons"
                          className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="addon-pack-sort"
                          className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]"
                        >
                          Sort Order
                        </label>
                        <input
                          id="addon-pack-sort"
                          type="number"
                          min={0}
                          max={9999}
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
                          className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="addon-pack-info"
                        className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]"
                      >
                        Description / Details
                      </label>
                      <textarea
                        id="addon-pack-info"
                        rows={2}
                        value={state.info}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            info: e.target.value,
                          }))
                        }
                        placeholder="Explain how this add-on stacks onto any Base Plan..."
                        className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 text-xs text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
                      />
                    </div>

                    {/* Highlights Chip Editor */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                          Custom Highlights (Optional)
                        </span>
                        <span className="text-[10.5px] text-[var(--ps-text-muted)]">
                          Auto-derived from +Delta if left empty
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
                          placeholder="e.g., +5 Reusable Active Property Slots"
                          className="h-8 flex-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleAddHighlight}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-indigo-500 hover:text-indigo-600 dark:hover:text-indigo-300 cursor-pointer"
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
                              className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]"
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
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <PillSwitch
                        label="Active"
                        description="Available for partner add-on stacking & renewals"
                        checked={state.is_active}
                        onChange={(next) =>
                          setState((prev) => ({ ...prev, is_active: next }))
                        }
                      />
                      <PillSwitch
                        label="Show on /pricing"
                        description="Display in the public Stackable Add-Ons strip"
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
                    </div>
                  </div>
                )}

                {/* =========================================================
                    SECTION 2 — STACKING RULES, BASE ELIGIBILITY & PRICING
                   ========================================================= */}
                {activeSection === 'stacking' && (
                  <div className="space-y-4">
                    {/* Stacking Scope & Max Qty */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-3.5 space-y-3.5">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {/* Applies To */}
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                            Applies To
                          </span>
                          <div className="grid grid-cols-2 gap-1.5">
                            {ADDON_APPLIES_TO_OPTIONS.map((opt) => {
                              const selected =
                                state.addon_applies_to === opt.value;
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  onClick={() =>
                                    setState((prev) => ({
                                      ...prev,
                                      addon_applies_to: opt.value as AddonAppliesTo,
                                    }))
                                  }
                                  className={`flex h-9 items-center justify-center rounded-xl border px-2 text-xs font-semibold transition-colors cursor-pointer ${
                                    selected
                                      ? 'border-indigo-500 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                  }`}
                                >
                                  {opt.value === 'account'
                                    ? 'Account-Wide'
                                    : 'Single Listing'}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Purchase Limit (replaces confusing Max Stack Qty) */}
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                            Purchase Limit
                          </span>

                          {!hasNumericDelta ? (
                            <div
                              data-testid="addon-single-unlock-badge"
                              className="flex min-h-[36px] items-center gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/8 px-3 py-1.5 text-[11.5px] font-semibold text-indigo-800 dark:text-indigo-200"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-300" />
                              <span>
                                Single unlock per account/listing (cannot be purchased twice).
                              </span>
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <div className="grid grid-cols-2 gap-1.5">
                                <button
                                  type="button"
                                  data-testid="addon-purchase-limit-once"
                                  onClick={() =>
                                    setState((prev) => ({
                                      ...prev,
                                      max_stack_qty: 1,
                                    }))
                                  }
                                  className={`flex h-9 items-center justify-center rounded-xl border px-2 text-xs font-semibold transition-colors cursor-pointer ${
                                    effectiveMaxStackQty === 1
                                      ? 'border-indigo-500 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                  }`}
                                >
                                  Once only (1×)
                                </button>
                                <button
                                  type="button"
                                  data-testid="addon-purchase-limit-repeatable"
                                  onClick={() =>
                                    setState((prev) => ({
                                      ...prev,
                                      max_stack_qty:
                                        prev.max_stack_qty > 1
                                          ? prev.max_stack_qty
                                          : 5,
                                    }))
                                  }
                                  className={`flex h-9 items-center justify-center rounded-xl border px-2 text-xs font-semibold transition-colors cursor-pointer ${
                                    effectiveMaxStackQty > 1
                                      ? 'border-indigo-500 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                  }`}
                                >
                                  Repeatable (Buy Multiple)
                                </button>
                              </div>

                              {effectiveMaxStackQty > 1 && (
                                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-2">
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                                      Max packs:
                                    </span>
                                    <input
                                      type="number"
                                      min={2}
                                      max={50}
                                      aria-label="Maximum repeatable packs"
                                      data-testid="addon-repeatable-max-input"
                                      value={effectiveMaxStackQty}
                                      onChange={(e) => {
                                        const parsed = parseInt(
                                          e.target.value,
                                          10
                                        );
                                        setState((prev) => ({
                                          ...prev,
                                          max_stack_qty: Number.isFinite(parsed)
                                            ? Math.min(50, Math.max(2, parsed))
                                            : 5,
                                        }));
                                      }}
                                      className="h-8 w-16 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-center font-mono text-xs font-bold tabular-nums text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
                                    />
                                  </div>
                                  {repeatableReadoutText && (
                                    <span
                                      data-testid="addon-repeatable-readout"
                                      className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300"
                                    >
                                      {repeatableReadoutText}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Base Plan Eligibility */}
                      <div className="space-y-1.5 pt-1 border-t border-[var(--ps-border)]/70">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                          Base Plan Eligibility
                        </span>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                          {ELIGIBLE_BASE_SCOPE_OPTIONS.map((opt) => {
                            const selected =
                              state.eligible_base_scope === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() =>
                                  setState((prev) => ({
                                    ...prev,
                                    eligible_base_scope:
                                      opt.value as EligibleBaseScope,
                                    eligible_base_plan_ids:
                                      opt.value === 'specific_plans'
                                        ? prev.eligible_base_plan_ids
                                        : [],
                                  }))
                                }
                                className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
                                  selected
                                    ? 'border-indigo-500 bg-indigo-500/12 text-indigo-700 dark:text-indigo-200'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-indigo-500/50'
                                }`}
                              >
                                <span className="text-[11.5px] font-bold leading-tight">
                                  {opt.value === 'any_including_free'
                                    ? 'Any Plan (incl. Free Tier)'
                                    : opt.value === 'paid_base_only'
                                      ? 'Any Paid Base Plan'
                                      : 'Specific Base Plans'}
                                </span>
                                <span className="mt-0.5 text-[10px] text-[var(--ps-text-muted)] leading-snug">
                                  {opt.description}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        {state.eligible_base_scope === 'specific_plans' && (
                          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 space-y-1.5">
                            <span className="text-[10.5px] font-bold text-[var(--ps-text-muted)]">
                              Select Eligible Base Plans ({state.eligible_base_plan_ids.length} selected):
                            </span>
                            {selectableEligibilityBasePlans.length === 0 ? (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                No active Base Plans found yet. Create a Base Plan first or switch to Any Plan.
                              </p>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {selectableEligibilityBasePlans.map((bp) => {
                                  const bpId = bp.id!;
                                  const picked =
                                    state.eligible_base_plan_ids.includes(bpId);
                                  return (
                                    <button
                                      key={bpId}
                                      type="button"
                                      onClick={() =>
                                        toggleEligibleBasePlanId(bpId)
                                      }
                                      className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                                        picked
                                          ? 'border-indigo-500 bg-indigo-600 text-white'
                                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-indigo-500/60'
                                      }`}
                                    >
                                      {picked && <Check className="h-3 w-3" />}
                                      <span>{bp.title}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Optional Collapsible Audience Restrictions (Roles / Verticals / Private VIP) */}
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/40 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setShowAudienceDrawer((prev) => !prev)}
                        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-[var(--ps-surface-alt)]/50 transition-colors cursor-pointer"
                      >
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="text-xs font-bold text-[var(--ps-text)]">
                            Optional Audience Restrictions
                          </span>
                          <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                            {audienceSummaryText}
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ps-text-muted)] shrink-0">
                          <span>{showAudienceDrawer ? 'Hide' : 'Customize'}</span>
                          {showAudienceDrawer ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </span>
                      </button>

                      {showAudienceDrawer && (
                        <div className="border-t border-[var(--ps-border)]/70 p-3.5 space-y-3.5">
                          {/* Roles */}
                          <div className="space-y-1.5">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                              Applicable Roles
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {PLAN_ROLE_OPTIONS.map((r) => {
                                const selected = state.applicable_roles.includes(
                                  r.id
                                );
                                return (
                                  <button
                                    key={r.id}
                                    type="button"
                                    onClick={() => toggleRole(r.id)}
                                    className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold cursor-pointer ${
                                      selected
                                        ? 'border-indigo-500 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                    }`}
                                  >
                                    {selected && <Check className="h-3 w-3" />}
                                    <span>{r.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Verticals */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                                Business Verticals
                              </span>
                              {allCategories.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShowCategoryPicker((p) => !p)
                                  }
                                  className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-[10.5px] font-semibold text-[var(--ps-text-muted)] cursor-pointer"
                                >
                                  <span>
                                    Categories
                                    {state.applicable_category_ids.length > 0
                                      ? ` (${state.applicable_category_ids.length})`
                                      : ''}
                                  </span>
                                </button>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={toggleAllVerticals}
                                className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold cursor-pointer ${
                                  isAllVerticals
                                    ? 'border-indigo-500 bg-indigo-600 text-white'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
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
                                    className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold cursor-pointer ${
                                      selected
                                        ? 'border-indigo-500 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                    }`}
                                  >
                                    {selected && <Check className="h-3 w-3" />}
                                    <span>{v.label}</span>
                                  </button>
                                );
                              })}
                            </div>

                            {showCategoryPicker && rootCategories.length > 0 && (
                              <div className="mt-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 max-h-44 overflow-y-auto overscroll-contain space-y-2">
                                {rootCategories.map((root) => {
                                  const children =
                                    childrenByParent.get(root.id) || [];
                                  const rootSelected =
                                    state.applicable_category_ids.includes(
                                      root.id
                                    );
                                  return (
                                    <div key={root.id} className="space-y-1">
                                      <button
                                        type="button"
                                        onClick={() => toggleCategoryId(root)}
                                        className={`inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[10.5px] font-bold cursor-pointer ${
                                          rootSelected
                                            ? 'border-indigo-500 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                                        }`}
                                      >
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
                                                onClick={() =>
                                                  toggleCategoryId(child)
                                                }
                                                className={`inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[10px] cursor-pointer ${
                                                  childSelected
                                                    ? 'border-indigo-500 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                                                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                                }`}
                                              >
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

                          {/* Target Scope: Public vs Private VIP */}
                          <div className="space-y-2">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                              Target Audience
                            </span>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setState((prev) => ({
                                    ...prev,
                                    target_scope: 'public',
                                    target_user_ids: [],
                                    is_custom_plan: false,
                                  }))
                                }
                                className={`flex h-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                                  !isPrivateTarget
                                    ? 'border-indigo-500 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                }`}
                              >
                                <Eye className="h-3.5 w-3.5" />
                                <span>Public Add-On</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setState((prev) => ({
                                    ...prev,
                                    target_scope: 'selected_users',
                                    is_public_comparison: false,
                                    is_custom_plan: true,
                                  }))
                                }
                                className={`flex h-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                                  isPrivateTarget
                                    ? 'border-violet-500 bg-violet-500/12 text-violet-700 dark:text-violet-300'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                }`}
                              >
                                <UserCheck className="h-3.5 w-3.5" />
                                <span>Selected VIP Users</span>
                              </button>
                            </div>

                            {isPrivateTarget && (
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
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Duration Linking & Co-Terming */}
                    <div className="rounded-2xl border border-indigo-500/35 bg-indigo-500/5 p-3.5 space-y-3">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-indigo-700 dark:text-indigo-300">
                        <Repeat className="h-3.5 w-3.5" />
                        <span>Duration Linking &amp; Co-Terming</span>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {ADDON_DURATION_MODE_OPTIONS.map((opt) => {
                          const selected =
                            state.addon_duration_mode === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() =>
                                setState((prev) => ({
                                  ...prev,
                                  addon_duration_mode:
                                    opt.value as AddonDurationMode,
                                }))
                              }
                              className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
                                selected
                                  ? 'border-indigo-500 bg-indigo-500/12'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-indigo-500/50'
                              }`}
                            >
                              <div className="flex items-center gap-1.5">
                                <CalendarDays className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-300 shrink-0" />
                                <span className="text-xs font-bold text-[var(--ps-text)] leading-tight">
                                  {opt.value === 'user_choice'
                                    ? 'Customer Choice'
                                    : opt.label}
                                </span>
                              </div>
                              <p className="mt-1 text-[10.5px] text-[var(--ps-text-muted)] leading-snug">
                                {opt.value === 'co_term_with_base'
                                  ? 'Snaps ends_at to Base Plan expiry (falls back to fixed duration on Free Tier).'
                                  : opt.value === 'independent_fixed'
                                    ? 'Runs for its own fixed cycle independently of the Base Plan.'
                                    : 'Lets customer pick Co-Termed or Fixed Duration at checkout.'}
                              </p>
                            </button>
                          );
                        })}
                      </div>

                      {state.addon_duration_mode !== 'independent_fixed' && (
                        <div className="space-y-1.5">
                          <PillSwitch
                            label="Prorate price to remaining days"
                            description="Charges only for remaining days on the user's active Base Plan (₹29 minimum checkout floor; combined Base + Add-On renewal recommended when < 5 days remain)."
                            checked={state.prorate_coterm}
                            onChange={(next) =>
                              setState((prev) => ({
                                ...prev,
                                prorate_coterm: next,
                              }))
                            }
                          />
                        </div>
                      )}
                    </div>

                    {/* Smart Pricing: Single Co-Term Rate Card OR Multi-Duration Price Slabs */}
                    {state.addon_duration_mode === 'co_term_with_base' ? (
                      <div
                        data-testid="addon-coterm-rate-card"
                        className="rounded-2xl border border-indigo-500/35 bg-[var(--ps-surface)] p-4 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-extrabold text-[var(--ps-text)]">
                            Co-Term Rate
                          </div>
                          <span className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10.5px] font-bold text-indigo-700 dark:text-indigo-300">
                            {state.prorate_coterm
                              ? 'Prorated per 30d'
                              : 'Flat per Base Cycle'}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="space-y-1">
                            <label className="text-[11px] font-bold text-[var(--ps-text)]">
                              {state.prorate_coterm
                                ? 'Monthly Reference Rate (₹ per 30 days)'
                                : 'Flat Fee per Base Cycle (₹)'}
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={999999}
                              data-testid="addon-coterm-price-input"
                              value={primaryPriceSlab?.price_inr ?? 0}
                              onChange={(e) =>
                                updatePrimaryCotermRate({
                                  price_inr: Math.max(
                                    0,
                                    parseInt(e.target.value, 10) || 0
                                  ),
                                })
                              }
                              className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-sm font-bold tabular-nums text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="text-[11px] font-bold text-[var(--ps-text-muted)]">
                              Compare-At (₹) <span className="font-normal">(optional)</span>
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={999999}
                              placeholder="Optional strike-through price"
                              data-testid="addon-coterm-compare-input"
                              value={primaryPriceSlab?.compare_at_inr ?? ''}
                              onChange={(e) => {
                                const raw = e.target.value.trim();
                                updatePrimaryCotermRate({
                                  compare_at_inr:
                                    raw === ''
                                      ? null
                                      : Math.max(0, parseInt(raw, 10) || 0),
                                });
                              }}
                              className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-sm tabular-nums text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
                            />
                          </div>
                        </div>

                        <p className="text-[11px] text-[var(--ps-text-muted)] leading-relaxed">
                          {state.prorate_coterm
                            ? "Snaps to the customer's Base Plan expiry and prorates automatically by remaining days (₹29 floor; combined renewal suggested if < 5 days left)."
                            : "One flat fee valid until the customer's active Base Plan expires."}
                        </p>

                        {state.eligible_base_scope === 'any_including_free' && (
                          <div className="flex items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)]/70 px-2.5 py-1.5 text-[11px] text-[var(--ps-text-muted)]">
                            <Info className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-300" />
                            <span>
                              Fallback for Free Tier users: valid for 30 days at this rate.
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div
                        data-testid="addon-multi-duration-slabs"
                        className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-3.5 space-y-3"
                      >
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              Add-On Price Slabs
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Standalone duration slabs available to customers at checkout.
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {ADDON_PRICE_PRESETS.map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => addPricePreset(preset)}
                                className="inline-flex h-7 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-semibold text-[var(--ps-text)] hover:border-indigo-500 hover:text-indigo-600 dark:hover:text-indigo-300 cursor-pointer"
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
                                  ? 'border-indigo-500/50 bg-indigo-500/6'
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
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-xs font-semibold text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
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
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-xs font-bold tabular-nums text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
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
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-xs font-bold tabular-nums text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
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
                                  className="h-8 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-xs tabular-nums text-[var(--ps-text)] focus:border-indigo-500 focus:outline-none"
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
                                      ? 'border-indigo-500 bg-indigo-600 text-white'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                  }`}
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
                    )}
                  </div>
                )}

                {/* =========================================================
                    SECTION 3 — LIVE STACK SIMULATOR & /PRICING PREVIEW
                   ========================================================= */}
                {activeSection === 'simulator' && (
                  <div className="space-y-4">
                    {/* Interactive Stack Simulator */}
                    <div
                      data-testid="addon-stack-simulator"
                      className="rounded-2xl border border-indigo-500/35 bg-indigo-500/5 p-4 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Calculator className="h-4 w-4 text-indigo-600 dark:text-indigo-300" />
                          <div>
                            <h3 className="text-xs font-extrabold text-[var(--ps-text)]">
                              Interactive Add-On Stack Simulator
                            </h3>
                            <p className="text-[11px] text-[var(--ps-text-muted)]">
                              Mirrors live SQL get_effective_entitlements() Base + Add-On stacking &amp; co-term proration.
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Controls: Base Plan Picker + Stack Qty Stepper */}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                        <div className="sm:col-span-7 space-y-1">
                          <span className="text-[10.5px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                            Simulate Stacked On
                          </span>
                          <CustomSelectModal
                            value={selectedSimBasePlan.id || selectedSimBasePlan.slug}
                            onChange={(val) => setSimBasePlanId(val)}
                            label="Choose Base Plan to Simulate Stacking"
                            hideLabel
                            options={simulatorBaseOptions.map((bp) => ({
                              value: bp.id || bp.slug,
                              label: bp.is_default_free
                                ? `${bp.title} (₹0 Baseline)`
                                : `${bp.title} (₹${(bp.prices.find((p) => p.is_default)?.price_inr ?? 0).toLocaleString('en-IN')})`,
                              description:
                                bp.tagline ||
                                `${bp.max_listings.unlimited ? '∞' : bp.max_listings.value} storefronts · ${bp.max_real_estate_listings.unlimited ? '∞' : bp.max_real_estate_listings.value} property slots`,
                            }))}
                            triggerClassName="!min-h-0 h-9 !rounded-xl !px-3 !py-1.5 !text-xs"
                          />
                        </div>

                        <div className="sm:col-span-5 space-y-1">
                          <span className="text-[10.5px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                            {hasNumericDelta && effectiveMaxStackQty > 1
                              ? `Purchase Qty (1–${effectiveMaxStackQty})`
                              : 'Purchase Limit'}
                          </span>
                          {hasNumericDelta && effectiveMaxStackQty > 1 ? (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={clampedSimQty <= 1}
                                onClick={() =>
                                  setSimStackQty((q) => Math.max(1, q - 1))
                                }
                                aria-label="Decrease simulated purchase quantity"
                                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="inline-flex h-9 min-w-[54px] items-center justify-center rounded-xl border border-indigo-500/40 bg-[var(--ps-surface)] px-3 font-mono text-xs font-extrabold text-indigo-700 dark:text-indigo-300">
                                {clampedSimQty}×
                              </span>
                              <button
                                type="button"
                                disabled={clampedSimQty >= effectiveMaxStackQty}
                                onClick={() =>
                                  setSimStackQty((q) =>
                                    Math.min(effectiveMaxStackQty, q + 1)
                                  )
                                }
                                aria-label="Increase simulated purchase quantity"
                                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex h-9 items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text-muted)]">
                              {hasNumericDelta
                                ? 'Once only (1×)'
                                : '1× Single Unlock'}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Side-by-Side Additive Math & Unlocked Features */}
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2">
                        <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                          Effective Stacked Result ({selectedSimBasePlan.title} + {clampedSimQty}× {state.title.trim() || 'This Add-On'})
                        </div>
                        {stackSimulation.diffs.length === 0 ? (
                          <p className="text-xs text-amber-700 dark:text-amber-300">
                            No +delta slots or feature unlocks configured yet. Add at least one increment or unlock in Section 1.
                          </p>
                        ) : (
                          <div className="space-y-1.5">
                            {stackSimulation.diffs.map((diff) => (
                              <div
                                key={diff.key}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)]/70 bg-[var(--ps-bg)] px-2.5 py-2 text-xs"
                              >
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                  <span className="font-bold text-[var(--ps-text)]">
                                    {diff.label}
                                  </span>
                                  {diff.scopeLabel && (
                                    <ScopeBadge
                                      scope={
                                        diff.scopeLabel === 'Account-wide'
                                          ? 'account_wide'
                                          : 'per_listing'
                                      }
                                    />
                                  )}
                                </div>
                                {diff.kind === 'quota' ? (
                                  <div className="flex items-center gap-1.5 font-mono text-[11.5px] tabular-nums">
                                    <span className="text-[var(--ps-text-muted)]">
                                      {diff.baseDisplay} (Base)
                                    </span>
                                    <span className="font-bold text-indigo-600 dark:text-indigo-300">
                                      {diff.addonDisplay}
                                    </span>
                                    <span className="text-[var(--ps-text-muted)]">
                                      =
                                    </span>
                                    <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-extrabold text-emerald-700 dark:text-emerald-300">
                                      {diff.effectiveDisplay}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-extrabold text-emerald-700 dark:text-emerald-300">
                                    <CheckCircle2 className="h-3 w-3" />
                                    <span>
                                      {diff.baseDisplay === 'Included'
                                        ? 'Already Included in Base'
                                        : 'Unlocked'}
                                    </span>
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Co-Term Proration Breakdown */}
                      {state.addon_duration_mode !== 'independent_fixed' && (
                        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--ps-text-muted)]">
                              Sample Co-Term Proration
                            </span>
                            <div className="flex items-center gap-1">
                              {SIM_REMAINING_DAYS_PRESETS.map((d) => (
                                <button
                                  key={d}
                                  type="button"
                                  onClick={() => setSimDaysRemaining(d)}
                                  className={`h-6 rounded-md border px-2 font-mono text-[10.5px] font-bold cursor-pointer ${
                                    simDaysRemaining === d
                                      ? 'border-indigo-500 bg-indigo-600 text-white'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                                  }`}
                                >
                                  {d}d left
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-indigo-500/25 bg-indigo-500/6 px-3 py-2">
                            <div className="text-xs font-medium text-[var(--ps-text)]">
                              {simDaysRemaining} of{' '}
                              {state.addon_duration_mode === 'co_term_with_base'
                                ? 30
                                : primaryPriceSlab?.duration_days ?? 30}{' '}
                              days remaining →{' '}
                              <strong className="font-mono text-indigo-700 dark:text-indigo-300">
                                ₹{cotermProrationPreview.payableInr.toLocaleString('en-IN')}
                              </strong>{' '}
                              {cotermProrationPreview.isProrated
                                ? 'prorated'
                                : 'flat cycle price'}
                            </div>
                            {cotermProrationPreview.savingsInr > 0 && (
                              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                                Save ₹{cotermProrationPreview.savingsInr.toLocaleString('en-IN')}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            {cotermProrationPreview.breakdownText}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Compact /pricing Add-On Card Preview */}
                    <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          <Eye className="h-3 w-3 text-indigo-600 dark:text-indigo-300" />
                          <span>Public /pricing#addons Card Preview</span>
                        </span>
                        <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-extrabold text-indigo-700 dark:text-indigo-300">
                          {ADDON_TYPE_OPTIONS.find((o) => o.value === state.addon_type)
                            ?.label || 'Stackable Add-On'}
                        </span>
                      </div>

                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <h4 className="text-sm font-extrabold text-[var(--ps-text)]">
                            {state.title.trim() || 'Untitled Add-On Pack'}
                          </h4>
                          <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                            {state.tagline.trim() ||
                              state.info.trim() ||
                              'Add a short pitch in Section 1.'}
                          </p>
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                              {state.eligible_base_scope === 'paid_base_only'
                                ? 'Paid Base Plan'
                                : state.eligible_base_scope === 'specific_plans'
                                  ? `Selected Base Plans (${state.eligible_base_plan_ids.length})`
                                  : 'Stacks on any plan'}
                            </span>
                            <span className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                              {state.addon_duration_mode === 'independent_fixed'
                                ? `Fixed ${primaryPriceSlab?.duration_days ?? 30}d`
                                : state.addon_duration_mode === 'user_choice'
                                  ? `Co-term or Fixed ${primaryPriceSlab?.duration_days ?? 30}d`
                                  : 'Co-termed with Base Plan'}
                            </span>
                            {hasNumericDelta && effectiveMaxStackQty > 1 && (
                              <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--ps-text-muted)]">
                                Up to {effectiveMaxStackQty}×
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0 sm:text-right">
                          <div className="font-mono text-xl font-extrabold tabular-nums text-[var(--ps-text)]">
                            ₹{(primaryPriceSlab?.price_inr ?? 0).toLocaleString('en-IN')}
                          </div>
                          <div className="text-[11px] text-[var(--ps-text-muted)]">
                            {state.addon_duration_mode === 'co_term_with_base'
                              ? state.prorate_coterm
                                ? '/ 30d (co-termed)'
                                : '/ cycle (co-termed)'
                              : `/ ${primaryPriceSlab?.duration_days ?? 30} days`}
                          </div>
                        </div>
                      </div>

                      {previewHighlights.length > 0 && (
                        <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-2 border-t border-[var(--ps-border)]/70">
                          {previewHighlights.slice(0, 4).map((item, idx) => (
                            <li
                              key={`${item}-${idx}`}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ps-text)]"
                            >
                              <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Sticky Footer */}
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-2.5">
                <div className="flex items-center gap-2 text-[11px] text-[var(--ps-text-muted)]">
                  <Tag className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-300" />
                  <span>
                    {state.addon_duration_mode === 'independent_fixed'
                      ? 'Fixed Duration'
                      : state.addon_duration_mode === 'user_choice'
                        ? 'Co-Term / Fixed'
                        : state.prorate_coterm
                          ? 'Co-Term · Prorated'
                          : 'Co-Term · Flat'}{' '}
                    ·{' '}
                    {!hasNumericDelta
                      ? 'Single Unlock'
                      : effectiveMaxStackQty > 1
                        ? `Up to ${effectiveMaxStackQty}×`
                        : 'Once Only (1×)'}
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
                    data-testid="addon-pack-editor-save-btn"
                    onClick={() => void handleSaveClick()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-xs font-bold text-white shadow-2xs hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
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
                          ? 'Save Add-On Pack'
                          : 'Create Add-On Pack'}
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

export default AddonPackEditorModal;
