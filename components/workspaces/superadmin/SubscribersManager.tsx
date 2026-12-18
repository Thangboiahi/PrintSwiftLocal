'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CalendarPlus,
  Clock,
  Crown,
  ExternalLink,
  Layers,
  Loader2,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { FormModal } from '@/components/ui/FormModal';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import { guardWrite } from '@/lib/supabase/write-guard';
import { useToastNotice } from '@/lib/hooks/useToastNotice';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import {
  ManualSubscriptionModal,
  type ManualSubscriptionModeTab,
  type ManualSubscriptionTargetUser,
} from '@/components/workspaces/superadmin/ManualSubscriptionModal';
import {
  deriveCycleBadge,
  deriveUserHats,
  formatHatPillLabel,
  formatShortExpiryDate,
  HAT_DISPLAY_META,
  isAddonPlanMeta,
  isPendingPaymentIntentStatus,
  isSubscriptionPaymentPurpose,
  resolvePlanRequiredPartnerHat,
  summarizeUserSubscriptions,
  type NormalizedPendingSubscription,
  type RawPendingPaymentIntentRecord,
  type RawUserSubscriptionRecord as SharedRawSubRecord,
  type SubscriptionPlanLite,
  type UserHatsSummary,
} from '@/lib/admin/user-roles-and-subs';

type SubscriptionStatus =
  | 'active'
  | 'suspended'
  | 'expired'
  | 'pending'
  | 'cancelled'
  | 'trialing'
  | 'paused'
  | 'pending_payment';

type CustomerFilterKey =
  | 'all'
  | 'active'
  | 'trialing'
  | 'expiring_soon'
  | 'has_addons'
  | 'suspended'
  | 'expired';

interface PlanCatalogItem {
  id: string;
  title: string;
  slug: string;
  info: string;
  duration_days: number;
  billing_cycle: string | null;
  price_inr: number;
  is_addon: boolean;
  is_default_free: boolean;
  plan_scope: string | null;
  addon_type: string | null;
  applicable_roles: string[] | null;
  entitlements: Record<string, unknown>;
  limits: Record<string, unknown>;
  features: Record<string, unknown>;
}

interface RawSubscriptionRecord {
  id: string;
  user_id: string;
  plan_id: string | null;
  plan_title: string;
  plan_slug: string;
  plan_scope: string | null;
  plan_applicable_roles: string[] | null;
  plan_billing_cycle: string;
  plan_duration_days: number;
  plan_price_inr: number;
  is_addon: boolean;
  is_default_free: boolean;
  status: SubscriptionStatus;
  starts_at: string | null;
  ends_at: string | null;
  parent_subscription_id: string | null;
  stack_quantity: number;
  listing_id: string | null;
  entitlements_snapshot: Record<string, unknown>;
  raw_overrides: Record<string, unknown>;
  override_expires_at: string | null;
  admin_notes: string;
  created_at: string | null;
  updated_at: string | null;
  plan_entitlements: Record<string, unknown>;
  plan_limits: Record<string, unknown>;
  plan_features: Record<string, unknown>;
}

interface GroupedCustomerCard {
  userId: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  trialUsedAt: string | null;
  hatsSummary: UserHatsSummary;
  missingPartnerRole: 'owner' | 'advertiser' | null;
  activePartnerTrack: 'owner' | 'advertiser' | null;
  baseSub: RawSubscriptionRecord | null;
  activeBasePlans: RawSubscriptionRecord[];
  activeAddons: RawSubscriptionRecord[];
  pendingSubscriptions: NormalizedPendingSubscription[];
  allSubs: RawSubscriptionRecord[];
  primaryStatus: 'active' | 'trialing' | 'expiring_soon' | 'pending' | 'suspended' | 'expired';
  daysRemaining: number | null;
  vipSummaryChips: string[];
  vipExpiresAt: string | null;
}

interface SubscribersManagerProps {
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

interface VipOverrideDraft {
  max_listings: number | null;
  max_real_estate_listings: number | null;
  max_staff: number | null;
  monthly_bulletins: number | null;
  max_gallery_photos: number | null;
  max_360_views: number | null;
  max_marketplace_items: number | null;
  max_menu_items: number | null;
  max_bookable_resources: number | null;
  can_use_pos: boolean;
  print_order: boolean;
  bookings: boolean;
  pnd_dispatch: boolean;
}

const CUSTOMER_FILTERS: Array<{ id: CustomerFilterKey; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'trialing', label: 'Trial' },
  { id: 'expiring_soon', label: 'Expiring Soon' },
  { id: 'has_addons', label: 'Has Add-Ons' },
  { id: 'suspended', label: 'Suspended' },
  { id: 'expired', label: 'Expired' },
];

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return 'No expiry';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatDayMonth(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function getDaysRemaining(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return Math.ceil((ms - Date.now()) / (24 * 60 * 60 * 1000));
}

function isLiveSubscription(sub: RawSubscriptionRecord): boolean {
  if (sub.status !== 'active' && sub.status !== 'trialing') return false;
  if (!sub.ends_at) return true;
  const ms = Date.parse(sub.ends_at);
  return !Number.isFinite(ms) || ms > Date.now();
}

function normalizeCompareText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function readNumOrUnlimited(
  raw: unknown,
  fallback: number | null
): number | null {
  if (raw === null) return null;
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  if (n < 0 || n >= 9999) return null;
  return Math.max(0, Math.floor(n));
}

function readBool(raw: unknown, fallback: boolean): boolean {
  if (typeof raw === 'boolean') return raw;
  return fallback;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function summarizeAddonDelta(sub: RawSubscriptionRecord): string {
  const ent = isRecord(sub.plan_entitlements)
    ? sub.plan_entitlements
    : isRecord(sub.entitlements_snapshot)
      ? sub.entitlements_snapshot
      : {};
  const lim = isRecord(sub.plan_limits) ? sub.plan_limits : {};
  const feat = isRecord(sub.plan_features) ? sub.plan_features : {};
  const qty = Math.max(1, sub.stack_quantity || 1);
  const parts: string[] = [];

  const listingsDelta = Number(ent.max_listings ?? lim.max_listings ?? 0);
  if (listingsDelta > 0) {
    parts.push(`+${listingsDelta * qty} Storefront${listingsDelta * qty > 1 ? 's' : ''}`);
  }
  const reDelta = Number(
    ent.max_real_estate_listings ?? lim.max_real_estate_listings ?? 0
  );
  if (reDelta > 0) {
    parts.push(`+${reDelta * qty} Real Estate Slots`);
  }
  const staffObj = isRecord(ent.staffing) ? ent.staffing : {};
  const staffDelta = Number(
    staffObj.max_staff ?? staffObj.limit ?? lim.max_staff_members ?? 0
  );
  if (staffDelta > 0) {
    parts.push(`+${staffDelta * qty} Staff Seats`);
  }
  const shopDelta = Number(
    ent.max_marketplace_items ?? lim.max_marketplace_items ?? 0
  );
  if (shopDelta > 0) {
    parts.push(`+${shopDelta * qty} Shop Items`);
  }
  const photoDelta = Number(
    ent.max_gallery_photos ?? lim.max_gallery_photos ?? 0
  );
  if (photoDelta > 0) {
    parts.push(`+${photoDelta * qty} Gallery Photos`);
  }
  const panoDelta = Number(ent.max_360_views ?? lim.max_360_views ?? 0);
  if (panoDelta > 0) {
    parts.push(`+${panoDelta * qty} 360° Views`);
  }
  const bulletinsObj = isRecord(ent.bulletins) ? ent.bulletins : {};
  const bullDelta = Number(
    bulletinsObj.monthly_limit ??
      bulletinsObj.limit ??
      lim.max_monthly_bulletins ??
      0
  );
  if (bullDelta > 0) {
    parts.push(`+${bullDelta * qty} Monthly Bulletins`);
  }

  const posObj = isRecord(ent.pos_counter) ? ent.pos_counter : {};
  if (
    ent.can_use_pos === true ||
    posObj.enabled === true ||
    feat.pos_counter === true
  ) {
    parts.push('Counter POS Desk');
  }
  const printObj = isRecord(ent.print_order) ? ent.print_order : {};
  if (printObj.enabled === true || feat.print_online_orders === true) {
    parts.push('Online Print');
  }
  const bookingsObj = isRecord(ent.bookings) ? ent.bookings : {};
  if (bookingsObj.enabled === true || feat.booking_slots === true) {
    parts.push('Bookings');
  }
  const pndObj = isRecord(ent.pnd_dispatch) ? ent.pnd_dispatch : {};
  if (pndObj.enabled === true || feat.pick_n_drop_dispatch === true) {
    parts.push('Pick N Drop');
  }

  return parts.length > 0 ? parts.slice(0, 2).join(' · ') : 'Active Add-On';
}

function getEffectiveOverrideExpiry(sub: RawSubscriptionRecord): string | null {
  if (sub.override_expires_at) return sub.override_expires_at;
  const rawExp = sub.raw_overrides?.expires_at;
  return typeof rawExp === 'string' && rawExp.trim() ? rawExp : null;
}

function hasActiveCustomOverrides(sub: RawSubscriptionRecord): boolean {
  const ov = sub.raw_overrides;
  if (!ov || !isRecord(ov)) return false;
  const meaningfulKeys = Object.keys(ov).filter((k) => k !== 'expires_at');
  if (meaningfulKeys.length === 0) return false;
  const exp = getEffectiveOverrideExpiry(sub);
  if (exp) {
    const ms = Date.parse(exp);
    if (Number.isFinite(ms) && ms <= Date.now()) return false;
  }
  return true;
}

function summarizeVipOverrides(sub: RawSubscriptionRecord): string[] {
  if (!hasActiveCustomOverrides(sub)) return [];
  const ov = sub.raw_overrides;
  const chips: string[] = [];

  if ('max_listings' in ov) {
    chips.push(
      `Storefronts: ${ov.max_listings === null ? '∞' : Number(ov.max_listings)}`
    );
  }
  if ('max_real_estate_listings' in ov) {
    chips.push(
      `Real Estate: ${ov.max_real_estate_listings === null ? '∞' : Number(ov.max_real_estate_listings)}`
    );
  }
  if (isRecord(ov.staffing) && ('max_staff' in ov.staffing || 'limit' in ov.staffing)) {
    const val = ov.staffing.max_staff ?? ov.staffing.limit;
    chips.push(`Max Staff: ${val === null ? '∞' : Number(val)}`);
  }
  if (isRecord(ov.bulletins) && ('monthly_limit' in ov.bulletins || 'limit' in ov.bulletins)) {
    const val = ov.bulletins.monthly_limit ?? ov.bulletins.limit;
    chips.push(`Bulletins: ${val === null ? '∞' : Number(val)}`);
  }
  if ('max_gallery_photos' in ov) {
    chips.push(
      `Photos: ${ov.max_gallery_photos === null ? '∞' : Number(ov.max_gallery_photos)}`
    );
  }
  if ('max_360_views' in ov) {
    chips.push(
      `360° Views: ${ov.max_360_views === null ? '∞' : Number(ov.max_360_views)}`
    );
  }
  if ('max_marketplace_items' in ov) {
    chips.push(
      `Shop Items: ${ov.max_marketplace_items === null ? '∞' : Number(ov.max_marketplace_items)}`
    );
  }
  if ('max_menu_items' in ov) {
    chips.push(
      `Menu Dishes: ${ov.max_menu_items === null ? '∞' : Number(ov.max_menu_items)}`
    );
  }
  if (isRecord(ov.bookings) && 'limit' in ov.bookings) {
    chips.push(
      `Resources: ${ov.bookings.limit === null ? '∞' : Number(ov.bookings.limit)}`
    );
  }
  if (ov.can_use_pos === true || (isRecord(ov.pos_counter) && ov.pos_counter.enabled === true)) {
    chips.push('Counter POS');
  }
  if (isRecord(ov.print_order) && ov.print_order.enabled === true) {
    chips.push('Online Print');
  }
  if (isRecord(ov.pnd_dispatch) && ov.pnd_dispatch.enabled === true) {
    chips.push('Pick N Drop');
  }

  return chips.slice(0, 4);
}

function buildInitialVipDraft(sub: RawSubscriptionRecord): VipOverrideDraft {
  const base = isRecord(sub.entitlements_snapshot)
    ? sub.entitlements_snapshot
    : {};
  const ov = hasActiveCustomOverrides(sub) ? sub.raw_overrides : {};
  const baseStaff = isRecord(base.staffing) ? base.staffing : {};
  const ovStaff = isRecord(ov.staffing) ? ov.staffing : {};
  const baseBull = isRecord(base.bulletins) ? base.bulletins : {};
  const ovBull = isRecord(ov.bulletins) ? ov.bulletins : {};
  const baseBook = isRecord(base.bookings) ? base.bookings : {};
  const ovBook = isRecord(ov.bookings) ? ov.bookings : {};
  const basePrint = isRecord(base.print_order) ? base.print_order : {};
  const ovPrint = isRecord(ov.print_order) ? ov.print_order : {};
  const basePnd = isRecord(base.pnd_dispatch) ? base.pnd_dispatch : {};
  const ovPnd = isRecord(ov.pnd_dispatch) ? ov.pnd_dispatch : {};
  const ovPos = isRecord(ov.pos_counter) ? ov.pos_counter : {};

  return {
    max_listings: readNumOrUnlimited(
      'max_listings' in ov ? ov.max_listings : base.max_listings,
      1
    ),
    max_real_estate_listings: readNumOrUnlimited(
      'max_real_estate_listings' in ov
        ? ov.max_real_estate_listings
        : base.max_real_estate_listings,
      0
    ),
    max_staff: readNumOrUnlimited(
      'max_staff' in ovStaff
        ? ovStaff.max_staff
        : 'limit' in ovStaff
          ? ovStaff.limit
          : (baseStaff.max_staff ?? baseStaff.limit),
      0
    ),
    monthly_bulletins: readNumOrUnlimited(
      'monthly_limit' in ovBull
        ? ovBull.monthly_limit
        : 'limit' in ovBull
          ? ovBull.limit
          : (baseBull.monthly_limit ?? baseBull.limit),
      1
    ),
    max_gallery_photos: readNumOrUnlimited(
      'max_gallery_photos' in ov
        ? ov.max_gallery_photos
        : base.max_gallery_photos,
      4
    ),
    max_360_views: readNumOrUnlimited(
      'max_360_views' in ov ? ov.max_360_views : base.max_360_views,
      0
    ),
    max_marketplace_items: readNumOrUnlimited(
      'max_marketplace_items' in ov
        ? ov.max_marketplace_items
        : base.max_marketplace_items,
      10
    ),
    max_menu_items: readNumOrUnlimited(
      'max_menu_items' in ov ? ov.max_menu_items : base.max_menu_items,
      10
    ),
    max_bookable_resources: readNumOrUnlimited(
      'limit' in ovBook ? ovBook.limit : baseBook.limit,
      0
    ),
    can_use_pos: readBool(
      ovPos.enabled ?? ov.can_use_pos,
      readBool(base.can_use_pos, false)
    ),
    print_order: readBool(
      ovPrint.enabled,
      readBool(basePrint.enabled, false)
    ),
    bookings: readBool(ovBook.enabled, readBool(baseBook.enabled, false)),
    pnd_dispatch: readBool(ovPnd.enabled, readBool(basePnd.enabled, false)),
  };
}

function statusPillMeta(
  status: GroupedCustomerCard['primaryStatus']
): { label: string; cls: string } {
  switch (status) {
    case 'active':
      return {
        label: 'Active',
        cls: 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
      };
    case 'trialing':
      return {
        label: 'Trial',
        cls: 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300',
      };
    case 'expiring_soon':
      return {
        label: 'Expiring Soon',
        cls: 'border-amber-500/40 bg-amber-500/14 text-amber-800 dark:text-amber-300',
      };
    case 'pending':
      return {
        label: 'Pending',
        cls: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
      };
    case 'suspended':
      return {
        label: 'Suspended',
        cls: 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
      };
    default:
      return {
        label: 'Expired',
        cls: 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]',
      };
  }
}

function SubscribersSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading subscribers">
      {[1, 2, 3].map((i) => (
        <div
          key={i}
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-1.5 flex-1">
              <div className="h-4 w-44 rounded-lg dd-shimmer" />
              <div className="h-3 w-60 rounded-lg dd-shimmer" />
            </div>
            <div className="h-6 w-20 rounded-full dd-shimmer" />
          </div>
          <div className="h-12 w-full rounded-xl dd-shimmer" />
        </div>
      ))}
    </div>
  );
}

// =============================================================================
// COMPACT CUSTOM SWITCH
// =============================================================================
function CompactSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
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
    </button>
  );
}

// =============================================================================
// PLAIN-ENGLISH CUSTOMER LIFECYCLE & VIP CUSTOM LIMITS MODAL
// =============================================================================
interface CustomerManageModalProps {
  open: boolean;
  customer: GroupedCustomerCard;
  selectedSub?: RawSubscriptionRecord | null;
  saving: boolean;
  onClose: () => void;
  onSwitchBasePlan: () => void;
  onAttachAddon: () => void;
  onExtendDays: (sub: RawSubscriptionRecord, days: number) => void;
  onToggleSuspend: (sub: RawSubscriptionRecord, nextSuspended: boolean) => void;
  onResetTrial: () => void;
  onSaveLimits: (payload: {
    subId: string;
    hasOverrides: boolean;
    overridesJson: Record<string, unknown>;
    overrideExpiresAt: string | null;
    adminNote: string | null;
  }) => Promise<void>;
}

function CustomerManageModal({
  open,
  customer,
  selectedSub,
  saving,
  onClose,
  onSwitchBasePlan,
  onAttachAddon,
  onExtendDays,
  onToggleSuspend,
  onResetTrial,
  onSaveLimits,
}: CustomerManageModalProps) {
  const targetSub = selectedSub ?? customer.baseSub ?? customer.allSubs[0] ?? null;
  const initialHasOverrides = targetSub
    ? hasActiveCustomOverrides(targetSub)
    : false;
  const initialDraft = useMemo(
    () => (targetSub ? buildInitialVipDraft(targetSub) : null),
    [targetSub]
  );
  const initialExpiry = targetSub
    ? toDateInputValue(getEffectiveOverrideExpiry(targetSub))
    : '';
  const initialNote = targetSub?.admin_notes || '';

  const [hasOverrides, setHasOverrides] = useState(initialHasOverrides);
  const [draft, setDraft] = useState<VipOverrideDraft>(
    initialDraft ?? {
      max_listings: 1,
      max_real_estate_listings: 0,
      max_staff: 0,
      monthly_bulletins: 1,
      max_gallery_photos: 4,
      max_360_views: 0,
      max_marketplace_items: 10,
      max_menu_items: 10,
      max_bookable_resources: 0,
      can_use_pos: false,
      print_order: false,
      bookings: false,
      pnd_dispatch: false,
    }
  );
  const [overrideExpiryDate, setOverrideExpiryDate] = useState(initialExpiry);
  const [note, setNote] = useState(initialNote);

  const isDirty = useMemo(() => {
    if (!initialDraft) return false;
    return (
      hasOverrides !== initialHasOverrides ||
      overrideExpiryDate !== initialExpiry ||
      note.trim() !== initialNote.trim() ||
      JSON.stringify(draft) !== JSON.stringify(initialDraft)
    );
  }, [
    hasOverrides,
    initialHasOverrides,
    overrideExpiryDate,
    initialExpiry,
    note,
    initialNote,
    draft,
    initialDraft,
  ]);

  if (!targetSub) return null;

  const isCurrentlyLive = isLiveSubscription(targetSub);

  const updateNumField = (key: keyof VipOverrideDraft, nextVal: number | null) => {
    setHasOverrides(true);
    setDraft((prev) => ({ ...prev, [key]: nextVal }));
  };

  const updateBoolField = (key: keyof VipOverrideDraft, nextVal: boolean) => {
    setHasOverrides(true);
    setDraft((prev) => ({ ...prev, [key]: nextVal }));
  };

  const handleSave = async () => {
    const expiryIso =
      hasOverrides && overrideExpiryDate.trim()
        ? new Date(`${overrideExpiryDate.trim()}T23:59:59.000Z`).toISOString()
        : null;

    const overridesJson: Record<string, unknown> = hasOverrides
      ? {
          max_listings: draft.max_listings,
          max_real_estate_listings: draft.max_real_estate_listings,
          max_gallery_photos: draft.max_gallery_photos,
          max_360_views: draft.max_360_views,
          max_marketplace_items: draft.max_marketplace_items,
          max_menu_items: draft.max_menu_items,
          staffing: {
            enabled: draft.max_staff === null || draft.max_staff > 0,
            max_staff: draft.max_staff,
            limit: draft.max_staff,
          },
          bulletins: {
            enabled:
              draft.monthly_bulletins === null || draft.monthly_bulletins > 0,
            monthly_limit: draft.monthly_bulletins,
            limit: draft.monthly_bulletins,
          },
          bookings: {
            enabled:
              draft.bookings ||
              draft.max_bookable_resources === null ||
              draft.max_bookable_resources > 0,
            limit: draft.max_bookable_resources,
          },
          can_use_pos: draft.can_use_pos,
          pos_counter: { enabled: draft.can_use_pos },
          print_order: { enabled: draft.print_order },
          pnd_dispatch: { enabled: draft.pnd_dispatch },
          ...(expiryIso ? { expires_at: expiryIso } : {}),
        }
      : {};

    await onSaveLimits({
      subId: targetSub.id,
      hasOverrides,
      overridesJson,
      overrideExpiresAt: expiryIso,
      adminNote: note.trim() || null,
    });
  };

  const renderLimitRow = (
    label: string,
    fieldKey: keyof VipOverrideDraft,
    defaultNumeric: number
  ) => {
    const current = draft[fieldKey] as number | null;
    const isUnlimited = current === null;
    return (
      <div
        key={fieldKey}
        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2"
      >
        <span className="text-xs font-semibold text-[var(--ps-text)] truncate">
          {label}
        </span>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() =>
              updateNumField(fieldKey, isUnlimited ? defaultNumeric : null)
            }
            className={`h-7 rounded-lg border px-2 text-[10.5px] font-bold transition cursor-pointer ${
              isUnlimited
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            Unlimited
          </button>
          {!isUnlimited && (
            <input
              type="number"
              min={0}
              max={999}
              value={current ?? 0}
              onChange={(e) =>
                updateNumField(
                  fieldKey,
                  Math.max(0, parseInt(e.target.value, 10) || 0)
                )
              }
              className="h-7 w-16 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 font-mono text-xs tabular-nums text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
            />
          )}
        </div>
      </div>
    );
  };

  return (
    <FormModal
      isOpen={open}
      title={`Manage Customer — ${customer.name}`}
      subtitle={`${[customer.email, customer.phone].filter(Boolean).join(' · ')} · ${targetSub.plan_title}`}
      hints={[
        'Custom limits apply strictly to this customer without changing the shared plan for anyone else.',
        'Set an optional expiry date if you only want these VIP limits to last for a promotional period.',
        'Suspending a plan safely pauses extra features back to the Free Tier — customer data is never deleted.',
      ]}
      isDirty={isDirty}
      isValid={true}
      submitLabel="Save Custom Limits"
      confirmSubmitTitle={`Save Custom Limits for ${customer.name}?`}
      confirmSubmitDescription={
        hasOverrides
          ? 'Applies these custom limits strictly to this customer and notifies them.'
          : 'Resets this customer back to their standard plan limits.'
      }
      confirmSubmitImpact={[
        `Customer: ${customer.name}`,
        `Active Plan: ${targetSub.plan_title}`,
        `Custom Limits: ${hasOverrides ? 'Enabled (VIP Limits)' : 'Reset to Plan Defaults'}`,
        ...(hasOverrides && overrideExpiryDate
          ? [`Custom Limits Expire: ${formatDateShort(`${overrideExpiryDate}T23:59:59.000Z`)}`]
          : []),
      ]}
      confirmSubmitVariant="info"
      isSubmitting={saving}
      maxWidthClassName="max-w-3xl"
      onSubmit={handleSave}
      onClose={onClose}
      successToastMessage={false}
    >
      <div className="space-y-4">
        {/* Quick Lifecycle Actions */}
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-extrabold text-[var(--ps-text)]">
                Quick Plan Actions
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Current Base Plan: <strong className="text-[var(--ps-text)]">{targetSub.plan_title}</strong> · Valid until{' '}
                <span className="font-semibold text-[var(--ps-text)]">
                  {formatDateShort(targetSub.ends_at)}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[7, 30, 90].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => onExtendDays(targetSub, d)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
              >
                <CalendarPlus className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Extend +{d}d</span>
              </button>
            ))}

            <button
              type="button"
              onClick={onSwitchBasePlan}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <Crown className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Switch Base Plan</span>
            </button>

            <button
              type="button"
              onClick={onAttachAddon}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/15 cursor-pointer"
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Attach Add-On</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleSuspend(targetSub, isCurrentlyLive)}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold cursor-pointer ${
                isCurrentlyLive
                  ? 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {isCurrentlyLive ? (
                <>
                  <PauseCircle className="h-3.5 w-3.5" />
                  <span>Suspend</span>
                </>
              ) : (
                <>
                  <PlayCircle className="h-3.5 w-3.5" />
                  <span>Reactivate</span>
                </>
              )}
            </button>

            {customer.trialUsedAt && (
              <button
                type="button"
                onClick={onResetTrial}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset Trial</span>
              </button>
            )}
          </div>
        </div>

        {/* Custom Limits for This Customer */}
        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-extrabold text-[var(--ps-text)]">
                Custom Limits for This Customer
              </h4>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                {hasOverrides
                  ? 'VIP limits are active for this customer.'
                  : 'Currently following standard plan defaults. Change any number or switch below to grant VIP limits.'}
              </p>
            </div>
            {hasOverrides && (
              <button
                type="button"
                onClick={() => {
                  setHasOverrides(false);
                  setOverrideExpiryDate('');
                  if (initialDraft) setDraft(initialDraft);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset to Plan Defaults</span>
              </button>
            )}
          </div>

          {/* Group 1: Account-Wide Limits */}
          <div className="space-y-1.5">
            <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
              Account-Wide Limits
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {renderLimitRow('Storefronts', 'max_listings', 2)}
              {renderLimitRow('Real Estate Slots', 'max_real_estate_listings', 5)}
              {renderLimitRow('Staff Seats', 'max_staff', 3)}
              {renderLimitRow('Monthly Bulletins', 'monthly_bulletins', 5)}
            </div>
          </div>

          {/* Group 2: Per-Listing Limits */}
          <div className="space-y-1.5">
            <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
              Per-Listing Limits
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {renderLimitRow('Gallery Photos', 'max_gallery_photos', 10)}
              {renderLimitRow('360° Views', 'max_360_views', 2)}
              {renderLimitRow('Shop Items', 'max_marketplace_items', 50)}
              {renderLimitRow('Menu Dishes', 'max_menu_items', 40)}
              {renderLimitRow('Bookable Resources', 'max_bookable_resources', 5)}
            </div>
          </div>

          {/* Group 3: Key Feature Switches */}
          <div className="space-y-1.5">
            <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
              Key Feature Switches
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { key: 'can_use_pos', label: 'Counter POS' },
                  { key: 'print_order', label: 'Online Print' },
                  { key: 'bookings', label: 'Bookings' },
                  { key: 'pnd_dispatch', label: 'Pick N Drop' },
                ] as const
              ).map((item) => {
                const enabled = Boolean(draft[item.key]);
                return (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2"
                  >
                    <span className="text-xs font-semibold text-[var(--ps-text)] truncate">
                      {item.label}
                    </span>
                    <CompactSwitch
                      checked={enabled}
                      label={item.label}
                      onChange={(val) => updateBoolField(item.key, val)}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Optional Custom Expiry Date + Internal Note */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="space-y-1">
              <CustomDateTimeInput
                mode="date"
                label="VIP Limits Expiry Date (Optional)"
                value={overrideExpiryDate}
                onChange={(val) => {
                  setHasOverrides(true);
                  setOverrideExpiryDate(val);
                }}
                placeholder="No expiry — stays active with plan"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[var(--ps-text)]">
                Internal Note (Optional)
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Launch partner bonus seats until December"
                className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-ring)]"
              />
            </div>
          </div>
        </div>
      </div>
    </FormModal>
  );
}

// =============================================================================
// MAIN SUBSCRIBERS & OVERRIDES CONSOLE
// =============================================================================
export function SubscribersManager({ onNotice }: SubscribersManagerProps) {
  const { confirm, dialog } = useConfirmDialogState();
  const showToast = useToastNotice();

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      showToast({ type, text });
      onNotice?.({ type, text });
    },
    [onNotice, showToast]
  );

  const [customers, setCustomers] = useState<GroupedCustomerCard[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<CustomerFilterKey>('all');
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [fixingRoleUserId, setFixingRoleUserId] = useState<string | null>(null);

  // Manual assignment modal state
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignModalMode, setAssignModalMode] =
    useState<ManualSubscriptionModeTab>('base');
  const [assignTargetUser, setAssignTargetUser] =
    useState<ManualSubscriptionTargetUser | null>(null);

  // Customer lifecycle & VIP limits modal state
  const [manageTarget, setManageTarget] = useState<{
    customer: GroupedCustomerCard;
    sub: RawSubscriptionRecord | null;
  } | null>(null);
  const [modalSeq, setModalSeq] = useState(0);
  const [isSavingModal, setIsSavingModal] = useState(false);

  const sendCustomerNotification = useCallback(
    async (userId: string, title: string, message: string) => {
      if (!userId || !isSupabaseConfigured()) return;
      try {
        await supabase.from('notifications').insert({
          user_id: userId,
          title,
          message,
          is_read: false,
        });
      } catch {
        // non-blocking bell notification
      }
    },
    []
  );

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    if (!isSupabaseConfigured()) {
      setIsLoading(false);
      setErrorMsg('Live directory connection is not configured.');
      return;
    }

    try {
      const [
        subsRes,
        plansRpcRes,
        profilesRes,
        driversSettled,
        driverProfilesSettled,
        staffDelSettled,
        partnerAppsSettled,
        listingsSettled,
        hubManagersSettled,
        pendingIntentsSettled,
      ] = await Promise.all([
        supabase
          .from('user_subscriptions')
          .select('*')
          .order('updated_at', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(500),
        supabase.rpc('superadmin_list_subscription_plans'),
        supabase
          .from('profiles')
          .select('id, full_name, email, phone, role, is_super_admin, trial_used_at')
          .limit(600),
        Promise.resolve(
          supabase
            .from('drivers')
            .select('profile_id, kyc_verified, kyc_status, is_active')
            .limit(400)
        ).catch(() => ({ data: null, error: null })),
        Promise.resolve(
          supabase
            .from('driver_profiles')
            .select('user_id, kyc_status, is_active')
            .limit(400)
        ).catch(() => ({ data: null, error: null })),
        Promise.resolve(
          supabase
            .from('staff_delegations')
            .select('staff_id, listing_id, status')
            .eq('status', 'active')
            .limit(600)
        ).catch(() => ({ data: null, error: null })),
        Promise.resolve(
          supabase
            .from('partner_applications')
            .select('applicant_id, application_type, status')
            .eq('status', 'approved')
            .limit(600)
        ).catch(() => ({ data: null, error: null })),
        Promise.resolve(
          supabase.from('listings').select('owner_id').limit(800)
        ).catch(() => ({ data: null, error: null })),
        Promise.resolve(
          supabase
            .from('hub_managers')
            .select('profile_id, is_active')
            .eq('is_active', true)
            .limit(200)
        ).catch(() => ({ data: null, error: null })),
        Promise.resolve(
          supabase
            .from('payment_intents')
            .select(
              'id, user_id, purpose, status, intent_code, upi_utr_ref, reference_id, amount_inr, created_at'
            )
            .in('status', [
              'pending_manual',
              'submitted',
              'pending_verification',
              'utr_submitted',
            ])
            .order('created_at', { ascending: false })
            .limit(400)
        ).catch(() => ({ data: null, error: null })),
      ]);

      if (subsRes.error) throw new Error(subsRes.error.message);

      let rawPlanRows: Record<string, unknown>[] = [];
      if (!plansRpcRes.error && Array.isArray(plansRpcRes.data)) {
        rawPlanRows = plansRpcRes.data as Record<string, unknown>[];
      } else {
        const directPlans = await supabase
          .from('subscription_plans')
          .select(
            'id, title, name, slug, info, duration_days, billing_cycle, price_inr, is_addon, is_default_free, plan_scope, addon_type, applicable_roles, entitlements, limits, features'
          )
          .order('sort_order', { ascending: true });
        rawPlanRows = (directPlans.data as Record<string, unknown>[]) || [];
      }

      let profileRows: Record<string, unknown>[] = Array.isArray(profilesRes.data)
        ? (profilesRes.data as Record<string, unknown>[])
        : [];
      if (profilesRes.error) {
        const fallbackProf = await supabase
          .from('profiles')
          .select('id, full_name, email, phone, role')
          .limit(600);
        if (Array.isArray(fallbackProf.data)) {
          profileRows = fallbackProf.data as Record<string, unknown>[];
        }
      }

      // Multi-hat auxiliary lookup maps
      const verifiedDriverUsers = new Set<string>();
      if (Array.isArray(driversSettled.data)) {
        for (const d of driversSettled.data as Array<Record<string, unknown>>) {
          const pid = String(d.profile_id || '');
          const verified = Boolean(
            d.kyc_verified === true ||
              String(d.kyc_status || '').toLowerCase() === 'verified'
          );
          if (pid && d.is_active !== false && verified) {
            verifiedDriverUsers.add(pid);
          }
        }
      }
      if (Array.isArray(driverProfilesSettled.data)) {
        for (const dp of driverProfilesSettled.data as Array<
          Record<string, unknown>
        >) {
          const uid = String(dp.user_id || '');
          if (
            uid &&
            dp.is_active !== false &&
            String(dp.kyc_status || '').toLowerCase() === 'verified'
          ) {
            verifiedDriverUsers.add(uid);
          }
        }
      }

      const staffCountByUser = new Map<string, number>();
      if (Array.isArray(staffDelSettled.data)) {
        const listingSetByStaff = new Map<string, Set<string>>();
        for (const row of staffDelSettled.data as Array<
          Record<string, unknown>
        >) {
          const sid = String(row.staff_id || '');
          const lid = String(row.listing_id || '');
          if (!sid) continue;
          const set = listingSetByStaff.get(sid) ?? new Set<string>();
          set.add(lid || String(set.size));
          listingSetByStaff.set(sid, set);
        }
        for (const [sid, set] of listingSetByStaff.entries()) {
          staffCountByUser.set(sid, set.size);
        }
      }

      const approvedTracksByUser = new Map<string, string[]>();
      if (Array.isArray(partnerAppsSettled.data)) {
        const setByUser = new Map<string, Set<string>>();
        for (const app of partnerAppsSettled.data as Array<
          Record<string, unknown>
        >) {
          const uid = String(app.applicant_id || '');
          const appType = String(app.application_type || '')
            .trim()
            .toLowerCase();
          if (!uid || !appType) continue;
          const set = setByUser.get(uid) ?? new Set<string>();
          set.add(appType);
          setByUser.set(uid, set);
        }
        for (const [uid, set] of setByUser.entries()) {
          approvedTracksByUser.set(uid, Array.from(set));
        }
      }

      const ownedListingsByUser = new Map<string, number>();
      if (Array.isArray(listingsSettled.data)) {
        for (const row of listingsSettled.data as Array<
          Record<string, unknown>
        >) {
          const oid = String(row.owner_id || '');
          if (!oid) continue;
          ownedListingsByUser.set(oid, (ownedListingsByUser.get(oid) ?? 0) + 1);
        }
      }

      const hubManagerCountByUser = new Map<string, number>();
      if (Array.isArray(hubManagersSettled.data)) {
        for (const hm of hubManagersSettled.data as Array<
          Record<string, unknown>
        >) {
          const pid = String(hm.profile_id || '');
          if (!pid) continue;
          hubManagerCountByUser.set(
            pid,
            (hubManagerCountByUser.get(pid) ?? 0) + 1
          );
        }
      }

      const planMap = new Map<string, PlanCatalogItem>();
      const planLiteMap = new Map<string, SubscriptionPlanLite>();
      for (const p of rawPlanRows) {
        const id = String(p.id || '');
        if (!id) continue;
        const planScope = typeof p.plan_scope === 'string' ? p.plan_scope : null;
        const isAddonFlag = isAddonPlanMeta({
          is_addon: p.is_addon === true,
          plan_scope: planScope,
        });
        const applicableRoles = Array.isArray(p.applicable_roles)
          ? (p.applicable_roles as string[]).map((v) => String(v))
          : null;
        const item: PlanCatalogItem = {
          id,
          title: String(p.title || p.name || 'Plan').trim(),
          slug: String(p.slug || ''),
          info: String(p.info || '').trim(),
          duration_days: Math.max(1, Number(p.duration_days || 30)),
          billing_cycle:
            typeof p.billing_cycle === 'string' ? p.billing_cycle : null,
          price_inr: Number(p.price_inr || 0),
          is_addon: isAddonFlag,
          is_default_free: p.is_default_free === true,
          plan_scope: planScope,
          addon_type: typeof p.addon_type === 'string' ? p.addon_type : null,
          applicable_roles: applicableRoles,
          entitlements: isRecord(p.entitlements) ? p.entitlements : {},
          limits: isRecord(p.limits) ? p.limits : {},
          features: isRecord(p.features) ? p.features : {},
        };
        planMap.set(id, item);
        planLiteMap.set(id, {
          id,
          slug: item.slug,
          title: item.title,
          info: item.info,
          price_inr: item.price_inr,
          duration_days: item.duration_days,
          is_addon: item.is_addon,
          is_default_free: item.is_default_free,
          plan_scope: item.plan_scope,
          addon_type: item.addon_type,
          applicable_roles: item.applicable_roles,
        });
      }

      const profileMap = new Map<
        string,
        {
          name: string;
          email: string;
          phone: string;
          role: string;
          isSuperAdminFlag: boolean;
          trialUsedAt: string | null;
        }
      >();
      for (const prof of profileRows) {
        const pid = String(prof.id || '');
        if (!pid) continue;
        profileMap.set(pid, {
          name: String(prof.full_name || prof.email || 'Subscriber').trim(),
          email: String(prof.email || '').trim(),
          phone: String(prof.phone || '').trim(),
          role: String(prof.role || 'visitor').trim(),
          isSuperAdminFlag: Boolean(
            prof.is_super_admin === true ||
              String(prof.role || '').trim().toLowerCase() === 'super_admin'
          ),
          trialUsedAt:
            typeof prof.trial_used_at === 'string' ? prof.trial_used_at : null,
        });
      }

      // Normalize all subscription rows
      const normalizedSubs: RawSubscriptionRecord[] = (
        (subsRes.data as Record<string, unknown>[]) || []
      ).map((raw) => {
        const uid = String(raw.user_id || '');
        const pid = raw.plan_id ? String(raw.plan_id) : null;
        const plan = pid ? planMap.get(pid) : undefined;
        const rawOverrides =
          isRecord(raw.custom_overrides) &&
          Object.keys(raw.custom_overrides).length > 0
            ? raw.custom_overrides
            : isRecord(raw.entitlement_overrides)
              ? raw.entitlement_overrides
              : {};

        const startsAt =
          typeof raw.starts_at === 'string'
            ? raw.starts_at
            : typeof raw.created_at === 'string'
              ? raw.created_at
              : null;
        const endsAt =
          typeof raw.ends_at === 'string'
            ? raw.ends_at
            : typeof raw.expires_at === 'string'
              ? raw.expires_at
              : null;

        return {
          id: String(raw.id || ''),
          user_id: uid,
          plan_id: pid,
          plan_title: plan?.title || 'Custom Plan',
          plan_slug: plan?.slug || '',
          plan_scope: plan?.plan_scope ?? null,
          plan_applicable_roles: plan?.applicable_roles ?? null,
          plan_billing_cycle: deriveCycleBadge({
            starts_at: startsAt,
            ends_at: endsAt,
            planDurationDays: plan?.duration_days ?? 30,
          }),
          plan_duration_days: plan?.duration_days ?? 30,
          plan_price_inr: plan?.price_inr ?? 0,
          is_addon: plan?.is_addon === true,
          is_default_free: plan?.is_default_free === true,
          status: String(raw.status || 'pending') as SubscriptionStatus,
          starts_at: startsAt,
          ends_at: endsAt,
          parent_subscription_id:
            typeof raw.parent_subscription_id === 'string'
              ? raw.parent_subscription_id
              : null,
          stack_quantity: Math.max(1, Number(raw.stack_quantity ?? 1)),
          listing_id: typeof raw.listing_id === 'string' ? raw.listing_id : null,
          entitlements_snapshot: isRecord(raw.entitlements_snapshot)
            ? raw.entitlements_snapshot
            : plan?.entitlements ?? {},
          raw_overrides: rawOverrides,
          override_expires_at:
            typeof raw.override_expires_at === 'string'
              ? raw.override_expires_at
              : null,
          admin_notes: String(raw.admin_notes || raw.override_reason || ''),
          created_at:
            typeof raw.created_at === 'string' ? raw.created_at : null,
          updated_at:
            typeof raw.updated_at === 'string' ? raw.updated_at : null,
          plan_entitlements: plan?.entitlements ?? {},
          plan_limits: plan?.limits ?? {},
          plan_features: plan?.features ?? {},
        };
      });

      // Group subscriptions by user_id
      const byUser = new Map<string, RawSubscriptionRecord[]>();
      const globalSubById = new Map<string, RawSubscriptionRecord>();
      for (const s of normalizedSubs) {
        if (s.id) globalSubById.set(s.id, s);
        if (!s.user_id) continue;
        const arr = byUser.get(s.user_id) ?? [];
        arr.push(s);
        byUser.set(s.user_id, arr);
      }

      // Group unapproved subscription payment_intents by user_id
      const pendingIntentsByUser = new Map<
        string,
        RawPendingPaymentIntentRecord[]
      >();
      if (Array.isArray(pendingIntentsSettled.data)) {
        for (const row of pendingIntentsSettled.data as Array<
          Record<string, unknown>
        >) {
          const uid = String(row.user_id || '');
          const purpose =
            typeof row.purpose === 'string' ? row.purpose : null;
          const status =
            typeof row.status === 'string' ? row.status : null;
          const upiUtrRef =
            typeof row.upi_utr_ref === 'string' ? row.upi_utr_ref : null;
          if (
            !uid ||
            !isSubscriptionPaymentPurpose(purpose) ||
            !isPendingPaymentIntentStatus(status, upiUtrRef)
          ) {
            continue;
          }
          const refId =
            typeof row.reference_id === 'string' ? row.reference_id : null;
          const matchedSub = refId ? globalSubById.get(refId) : undefined;
          const matchedPlan = refId
            ? (planMap.get(refId) ??
              (matchedSub?.plan_id
                ? planMap.get(matchedSub.plan_id)
                : undefined))
            : undefined;
          const intentRec: RawPendingPaymentIntentRecord = {
            id: String(row.id || ''),
            user_id: uid,
            purpose,
            status,
            intent_code:
              typeof row.intent_code === 'string' ? row.intent_code : null,
            upi_utr_ref:
              typeof row.upi_utr_ref === 'string' ? row.upi_utr_ref : null,
            reference_id: refId,
            plan_id: matchedPlan?.id ?? matchedSub?.plan_id ?? null,
            plan_title: matchedPlan?.title ?? matchedSub?.plan_title ?? null,
            amount_inr:
              typeof row.amount_inr === 'number'
                ? row.amount_inr
                : row.amount_inr != null
                  ? Number(row.amount_inr)
                  : null,
            created_at:
              typeof row.created_at === 'string' ? row.created_at : null,
          };
          const list = pendingIntentsByUser.get(uid) ?? [];
          list.push(intentRec);
          pendingIntentsByUser.set(uid, list);
        }
      }

      const allUserIds = new Set<string>([
        ...byUser.keys(),
        ...pendingIntentsByUser.keys(),
      ]);

      const now = new Date();
      const grouped: GroupedCustomerCard[] = [];
      for (const uid of allUserIds) {
        const userSubs = byUser.get(uid) ?? [];
        const userPendingIntents = pendingIntentsByUser.get(uid) ?? [];
        const prof = profileMap.get(uid);
        const subById = new Map<string, RawSubscriptionRecord>(
          userSubs.map((s) => [s.id, s])
        );

        // Normalize via shared summarizeUserSubscriptions so multi-active Base Plans,
        // pending intents, and Add-Ons match Users & Roles and Partners 100%
        const sharedRows: SharedRawSubRecord[] = userSubs.map((s) => ({
          id: s.id,
          user_id: s.user_id,
          plan_id: s.plan_id,
          status: s.status,
          starts_at: s.starts_at,
          created_at: s.created_at,
          ends_at: s.ends_at,
          stack_quantity: s.stack_quantity,
          parent_subscription_id: s.parent_subscription_id,
          listing_id: s.listing_id,
          plan: s.plan_id ? (planLiteMap.get(s.plan_id) ?? null) : null,
        }));
        const sharedSummary = summarizeUserSubscriptions(
          sharedRows,
          now,
          userPendingIntents
        );

        const activeBasePlans: RawSubscriptionRecord[] =
          sharedSummary.activeBasePlans
            .map((b) => subById.get(b.id))
            .filter((s): s is RawSubscriptionRecord => Boolean(s));

        const baseCandidates = userSubs.filter((s) => !s.is_addon);
        const activeBase =
          activeBasePlans[0] ||
          baseCandidates.find((s) => isLiveSubscription(s)) ||
          baseCandidates[0] ||
          null;

        const activeAddons: RawSubscriptionRecord[] = sharedSummary.activeAddons
          .map((a) => subById.get(a.id))
          .filter((s): s is RawSubscriptionRecord => Boolean(s));

        const pendingSubscriptions = sharedSummary.pendingSubscriptions;

        // Derive actual operational hats (without auto-fabricating advertiser hat from sub)
        // so missing partner role mismatches are surfaced cleanly with 1-tap fix.
        const hatsSummary = deriveUserHats({
          profileRole: prof?.role ?? 'visitor',
          isSuperAdminFlag: prof?.isSuperAdminFlag ?? false,
          ownedListingsCount: ownedListingsByUser.get(uid) ?? 0,
          approvedPartnerTracks: approvedTracksByUser.get(uid) ?? [],
          hasActiveAdvertiserSub: false,
          hasVerifiedDriverProfile: verifiedDriverUsers.has(uid),
          activeStaffDelegationsCount: staffCountByUser.get(uid) ?? 0,
          activeHubManagerCount: hubManagerCountByUser.get(uid) ?? 0,
        });

        // Inspect all active Base Plans for any missing required partner hat
        const isSuperAdminUser = hatsSummary.hats.includes('super_admin');
        let missingPartnerRole: 'owner' | 'advertiser' | null = null;
        let firstRequiredTrack: 'owner' | 'advertiser' | null = null;
        for (const planSub of activeBasePlans) {
          if (planSub.is_default_free) continue;
          const reqHat = resolvePlanRequiredPartnerHat({
            slug: planSub.plan_slug,
            title: planSub.plan_title,
            is_default_free: planSub.is_default_free,
            applicable_roles: planSub.plan_applicable_roles,
          });
          if (reqHat && !firstRequiredTrack) {
            firstRequiredTrack = reqHat;
          }
          if (
            !isSuperAdminUser &&
            reqHat &&
            !hatsSummary.hats.includes(reqHat) &&
            !missingPartnerRole
          ) {
            missingPartnerRole = reqHat;
          }
        }

        const activePartnerTrack: 'owner' | 'advertiser' | null =
          firstRequiredTrack ??
          (hatsSummary.hats.includes('owner')
            ? 'owner'
            : hatsSummary.hats.includes('advertiser')
              ? 'advertiser'
              : null);

        // Compute primary customer status across all active Base Plans & pending items
        const referenceSub =
          activeBasePlans[0] || activeBase || activeAddons[0] || userSubs[0];
        let primaryStatus: GroupedCustomerCard['primaryStatus'] = 'expired';
        const daysLeft = referenceSub?.ends_at
          ? getDaysRemaining(referenceSub.ends_at)
          : null;

        if (activeBasePlans.length > 0) {
          const soonestEndMs = activeBasePlans.reduce<number | null>(
            (acc, s) => {
              const ms = s.ends_at ? Date.parse(s.ends_at) : Number.NaN;
              if (!Number.isFinite(ms)) return acc;
              return acc === null ? ms : Math.min(acc, ms);
            },
            null
          );
          if (
            soonestEndMs !== null &&
            soonestEndMs - Date.now() <= THREE_DAYS_MS
          ) {
            primaryStatus = 'expiring_soon';
          } else if (activeBasePlans.every((s) => s.status === 'trialing')) {
            primaryStatus = 'trialing';
          } else {
            primaryStatus = 'active';
          }
        } else if (referenceSub) {
          if (
            referenceSub.status === 'suspended' ||
            referenceSub.status === 'paused'
          ) {
            primaryStatus = 'suspended';
          } else if (isLiveSubscription(referenceSub)) {
            const endMs = referenceSub.ends_at
              ? Date.parse(referenceSub.ends_at)
              : Number.NaN;
            if (
              Number.isFinite(endMs) &&
              endMs - Date.now() <= THREE_DAYS_MS
            ) {
              primaryStatus = 'expiring_soon';
            } else if (referenceSub.status === 'trialing') {
              primaryStatus = 'trialing';
            } else {
              primaryStatus = 'active';
            }
          } else if (pendingSubscriptions.length > 0) {
            primaryStatus = 'pending';
          } else {
            primaryStatus = 'expired';
          }
        } else if (pendingSubscriptions.length > 0) {
          primaryStatus = 'pending';
        }

        // VIP custom limits summary from active base or any active row
        const overrideSource =
          activeBasePlans.find((s) => hasActiveCustomOverrides(s)) ||
          (activeBase && hasActiveCustomOverrides(activeBase)
            ? activeBase
            : userSubs.find((s) => hasActiveCustomOverrides(s))) ||
          null;

        grouped.push({
          userId: uid,
          name: prof?.name || `Customer ${uid.slice(0, 6)}`,
          email: prof?.email || '',
          phone: prof?.phone || '',
          role: prof?.role || 'visitor',
          trialUsedAt: prof?.trialUsedAt ?? null,
          hatsSummary,
          missingPartnerRole,
          activePartnerTrack,
          baseSub: activeBase,
          activeBasePlans,
          activeAddons,
          pendingSubscriptions,
          allSubs: userSubs,
          primaryStatus,
          daysRemaining:
            primaryStatus === 'active' ||
            primaryStatus === 'trialing' ||
            primaryStatus === 'expiring_soon'
              ? daysLeft
              : null,
          vipSummaryChips: overrideSource
            ? summarizeVipOverrides(overrideSource)
            : [],
          vipExpiresAt: overrideSource
            ? getEffectiveOverrideExpiry(overrideSource)
            : null,
        });
      }

      // Sort: Expiring Soon first, then Active/Trialing, then Pending, then Suspended/Expired
      const statusWeight: Record<GroupedCustomerCard['primaryStatus'], number> = {
        expiring_soon: 0,
        active: 1,
        trialing: 2,
        pending: 3,
        suspended: 4,
        expired: 5,
      };
      grouped.sort((a, b) => {
        const diff =
          statusWeight[a.primaryStatus] - statusWeight[b.primaryStatus];
        if (diff !== 0) return diff;
        return a.name.localeCompare(b.name);
      });

      setCustomers(grouped);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to load subscribers.'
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

  // Top 5 KPI counts
  const kpis = useMemo(() => {
    let paidBase = 0;
    let activeTrials = 0;
    let stackableAddons = 0;
    let expiringSoon = 0;
    let suspendedOrExpired = 0;

    for (const c of customers) {
      for (const basePlan of c.activeBasePlans) {
        if (!basePlan.is_default_free && basePlan.status === 'active') {
          paidBase += 1;
        }
        if (basePlan.status === 'trialing') {
          activeTrials += 1;
        }
      }
      stackableAddons += c.activeAddons.length;
      if (c.primaryStatus === 'expiring_soon') {
        expiringSoon += 1;
      }
      if (c.primaryStatus === 'suspended' || c.primaryStatus === 'expired') {
        suspendedOrExpired += 1;
      }
    }

    return {
      paidBase,
      activeTrials,
      stackableAddons,
      expiringSoon,
      suspendedOrExpired,
    };
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return customers.filter((c) => {
      if (statusFilter === 'active' && c.primaryStatus !== 'active') return false;
      if (statusFilter === 'trialing' && c.primaryStatus !== 'trialing')
        return false;
      if (
        statusFilter === 'expiring_soon' &&
        c.primaryStatus !== 'expiring_soon'
      )
        return false;
      if (statusFilter === 'has_addons' && c.activeAddons.length === 0)
        return false;
      if (statusFilter === 'suspended' && c.primaryStatus !== 'suspended')
        return false;
      if (statusFilter === 'expired' && c.primaryStatus !== 'expired')
        return false;

      if (!q) return true;
      const haystack = [
        c.name,
        c.email,
        c.phone,
        c.baseSub?.plan_title || '',
        ...c.activeBasePlans.map((s) => s.plan_title),
        ...c.activeAddons.map((a) => a.plan_title),
        ...c.pendingSubscriptions.map((p) =>
          [p.planTitle, p.paymentRefCode || '', p.utrRef || ''].join(' ')
        ),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [customers, searchQuery, statusFilter]);

  const openAssignModal = (
    customer: GroupedCustomerCard | null,
    mode: ManualSubscriptionModeTab
  ) => {
    setAssignModalMode(mode);
    setAssignTargetUser(
      customer
        ? {
            id: customer.userId,
            name: customer.name,
            email: customer.email,
            role: customer.role,
            currentPlanTitle: customer.baseSub?.plan_title ?? null,
            currentPlanEndsAt: customer.baseSub?.ends_at ?? null,
            currentStatus: customer.baseSub?.status ?? null,
            activeBaseSubscriptionId: customer.baseSub?.id ?? null,
            activePartnerTrack: customer.activePartnerTrack,
          }
        : null
    );
    setAssignModalOpen(true);
  };

  const handleFixMissingRole = async (
    customer: GroupedCustomerCard,
    roleToFix: 'owner' | 'advertiser'
  ) => {
    if (fixingRoleUserId) return;
    setFixingRoleUserId(customer.userId);
    const roleLabel = roleToFix === 'advertiser' ? 'Advertiser' : 'Owner';
    setAppStatus('saving', `Activating ${roleLabel} role for ${customer.name}…`);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch('/api/admin/users/manage-roles', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          targetUserId: customer.userId,
          ensurePartnerHat: roleToFix,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !body.ok) {
        throw new Error(body.error || `Failed to activate ${roleLabel} role.`);
      }

      const msg = `Activated ${roleLabel} role for ${customer.name}.`;
      setAppStatus('success', msg);
      notify('success', msg);
      await loadData();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : `Failed to activate ${roleLabel} role.`;
      setAppStatus('error', msg);
      notify('error', msg);
    } finally {
      setFixingRoleUserId(null);
    }
  };

  const openManageCustomer = (
    customer: GroupedCustomerCard,
    sub: RawSubscriptionRecord | null = null
  ) => {
    setModalSeq((s) => s + 1);
    setManageTarget({ customer, sub: sub ?? customer.baseSub ?? null });
  };

  const handleExtendDays = async (
    customer: GroupedCustomerCard,
    sub: RawSubscriptionRecord,
    days: number
  ) => {
    const nowMs = Date.now();
    const existingMs = sub.ends_at ? Date.parse(sub.ends_at) : 0;
    const baseMs = existingMs > nowMs ? existingMs : nowMs;
    const nextEndsIso = new Date(
      baseMs + days * 24 * 60 * 60 * 1000
    ).toISOString();
    const keepTrial = sub.status === 'trialing';

    const ok = await confirm({
      title: `Extend ${customer.name} by +${days} Days?`,
      description: `Extends "${sub.plan_title}" until ${formatDateShort(nextEndsIso)} and sends a confirmation alert to the customer.`,
      impactSummary: [
        `Customer: ${customer.name}`,
        `Plan: ${sub.plan_title}`,
        `New Expiry: ${formatDateShort(nextEndsIso)}`,
      ],
      confirmLabel: `Extend +${days} Days`,
      variant: 'info',
    });
    if (!ok) return;

    setMutatingId(sub.id);
    setAppStatus('saving', `Extending ${customer.name} by +${days} days…`);
    try {
      const { error } = await guardWrite(
        supabase
          .from('user_subscriptions')
          .update({
            status: keepTrial ? 'trialing' : 'active',
            ends_at: nextEndsIso,
            expires_at: nextEndsIso,
            updated_at: new Date().toISOString(),
          })
          .eq('id', sub.id)
          .select(),
        'User subscriptions'
      );
      if (error) throw new Error(error.message);

      await sendCustomerNotification(
        customer.userId,
        `Plan Extended by ${days} Days`,
        `Your "${sub.plan_title}" plan has been extended until ${formatDateShort(nextEndsIso)}.`
      );

      const msg = `Extended ${customer.name}’s "${sub.plan_title}" by +${days} days (until ${formatDateShort(nextEndsIso)}).`;
      setAppStatus('success', msg);
      notify('success', msg);
      setManageTarget(null);
      await loadData();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to extend subscription.';
      setAppStatus('error', msg);
      notify('error', msg);
    } finally {
      setMutatingId(null);
    }
  };

  const handleToggleSuspend = async (
    customer: GroupedCustomerCard,
    sub: RawSubscriptionRecord,
    nextSuspended: boolean
  ) => {
    const ok = await confirm({
      title: nextSuspended
        ? `Suspend ${customer.name}’s Plan?`
        : `Reactivate ${customer.name}’s Plan?`,
      description: nextSuspended
        ? 'Extra plan tools will pause back to the Free Tier immediately. Listings and data stay safe and untouched.'
        : 'Restores full plan access and sends a confirmation alert to the customer.',
      impactSummary: [
        `Customer: ${customer.name}`,
        `Plan: ${sub.plan_title}`,
        `New Status: ${nextSuspended ? 'Suspended' : 'Active'}`,
      ],
      confirmLabel: nextSuspended ? 'Suspend Plan' : 'Reactivate Plan',
      variant: nextSuspended ? 'danger' : 'info',
    });
    if (!ok) return;

    setMutatingId(sub.id);
    try {
      const nextStatus: SubscriptionStatus = nextSuspended
        ? 'suspended'
        : 'active';
      const { error } = await guardWrite(
        supabase
          .from('user_subscriptions')
          .update({
            status: nextStatus,
            updated_at: new Date().toISOString(),
          })
          .eq('id', sub.id)
          .select(),
        'User subscriptions'
      );
      if (error) throw new Error(error.message);

      await sendCustomerNotification(
        customer.userId,
        nextSuspended ? 'Subscription Paused' : 'Subscription Reactivated',
        nextSuspended
          ? `Your "${sub.plan_title}" plan has been paused by support. Your listings and data remain safely saved.`
          : `Your "${sub.plan_title}" plan is active again.`
      );

      const msg = nextSuspended
        ? `Suspended ${customer.name}’s "${sub.plan_title}" plan.`
        : `Reactivated ${customer.name}’s "${sub.plan_title}" plan.`;
      notify('success', msg);
      setManageTarget(null);
      await loadData();
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Could not update plan status.'
      );
    } finally {
      setMutatingId(null);
    }
  };

  const handleCancelAddon = async (
    customer: GroupedCustomerCard,
    addonSub: RawSubscriptionRecord
  ) => {
    const ok = await confirm({
      title: `Cancel "${addonSub.plan_title}" Add-On for ${customer.name}?`,
      description:
        'Removes this stacked add-on while leaving the customer’s Base Plan untouched.',
      impactSummary: [
        `Customer: ${customer.name}`,
        `Add-On: ${addonSub.plan_title}${addonSub.stack_quantity > 1 ? ` ×${addonSub.stack_quantity}` : ''}`,
      ],
      confirmLabel: 'Cancel Add-On',
      variant: 'danger',
    });
    if (!ok) return;

    setMutatingId(addonSub.id);
    try {
      const { error } = await guardWrite(
        supabase
          .from('user_subscriptions')
          .update({
            status: 'cancelled',
            updated_at: new Date().toISOString(),
          })
          .eq('id', addonSub.id)
          .select(),
        'User subscriptions'
      );
      if (error) throw new Error(error.message);

      await sendCustomerNotification(
        customer.userId,
        `Add-On Cancelled: ${addonSub.plan_title}`,
        `Your "${addonSub.plan_title}" add-on has been cancelled. Your main Base Plan remains active.`
      );

      notify(
        'success',
        `Cancelled "${addonSub.plan_title}" add-on for ${customer.name}.`
      );
      await loadData();
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to cancel add-on.'
      );
    } finally {
      setMutatingId(null);
    }
  };

  const handleResetTrial = async (customer: GroupedCustomerCard) => {
    const ok = await confirm({
      title: `Reset Free Trial Eligibility for ${customer.name}?`,
      description:
        'Allows this customer to claim one eligible free trial again.',
      impactSummary: [
        `Customer: ${customer.name}`,
        `Previous trial used: ${formatDateShort(customer.trialUsedAt)}`,
      ],
      confirmLabel: 'Reset Trial Eligibility',
      variant: 'warning',
    });
    if (!ok) return;

    setMutatingId(customer.userId);
    try {
      const { error } = await supabase.rpc('reset_user_trial_eligibility', {
        p_user_id: customer.userId,
      });
      if (error) throw new Error(error.message);
      notify('success', `Reset free trial eligibility for ${customer.name}.`);
      setManageTarget(null);
      await loadData();
    } catch (err) {
      notify(
        'error',
        err instanceof Error
          ? err.message
          : 'Failed to reset trial eligibility.'
      );
    } finally {
      setMutatingId(null);
    }
  };

  const handleSaveVipLimits = async (payload: {
    subId: string;
    hasOverrides: boolean;
    overridesJson: Record<string, unknown>;
    overrideExpiresAt: string | null;
    adminNote: string | null;
  }) => {
    if (!manageTarget) return;
    const targetCustomer = manageTarget.customer;
    setIsSavingModal(true);
    try {
      const updateBody: Record<string, unknown> = {
        custom_overrides: payload.overridesJson,
        entitlement_overrides: payload.overridesJson,
        override_expires_at: payload.overrideExpiresAt,
        admin_notes: payload.adminNote,
        override_reason: payload.adminNote,
        updated_at: new Date().toISOString(),
      };

      const { error } = await guardWrite(
        supabase
          .from('user_subscriptions')
          .update(updateBody)
          .eq('id', payload.subId)
          .select(),
        'User subscriptions'
      );
      if (error) throw new Error(error.message);

      await sendCustomerNotification(
        targetCustomer.userId,
        payload.hasOverrides
          ? 'Custom Account Limits Updated'
          : 'Account Limits Reset to Plan Defaults',
        payload.hasOverrides
          ? 'Your account now has updated custom limits enabled by the platform team.'
          : 'Your account limits now follow your standard active plan.'
      );

      notify(
        'success',
        `Saved custom limits for ${targetCustomer.name}.`
      );
      setManageTarget(null);
      await loadData();
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Failed to save custom limits.'
      );
    } finally {
      setIsSavingModal(false);
    }
  };

  return (
    <section
      data-testid="superadmin-subscribers-manager"
      className="space-y-4"
    >
      {dialog}

      {manageTarget && (
        <CustomerManageModal
          key={`manage-${manageTarget.customer.userId}-${manageTarget.sub?.id || 'none'}-${modalSeq}`}
          open={Boolean(manageTarget)}
          customer={manageTarget.customer}
          selectedSub={manageTarget.sub}
          saving={isSavingModal}
          onClose={() => setManageTarget(null)}
          onSwitchBasePlan={() => {
            const target = manageTarget.customer;
            setManageTarget(null);
            openAssignModal(target, 'base');
          }}
          onAttachAddon={() => {
            const target = manageTarget.customer;
            setManageTarget(null);
            openAssignModal(target, 'addon');
          }}
          onExtendDays={(sub, days) =>
            void handleExtendDays(manageTarget.customer, sub, days)
          }
          onToggleSuspend={(sub, nextSuspended) =>
            void handleToggleSuspend(manageTarget.customer, sub, nextSuspended)
          }
          onResetTrial={() => void handleResetTrial(manageTarget.customer)}
          onSaveLimits={handleSaveVipLimits}
        />
      )}

      <ManualSubscriptionModal
        isOpen={assignModalOpen}
        targetUser={assignTargetUser}
        initialMode={assignModalMode}
        allowUserPicker={!assignTargetUser}
        onClose={() => {
          setAssignModalOpen(false);
          setAssignTargetUser(null);
        }}
        onAssigned={() => void loadData()}
        onNotice={onNotice}
      />

      {/* Top KPI Strip: 2-col mobile / 5-col desktop */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
        {[
          {
            label: 'Paid Base Plans',
            value: kpis.paidBase,
            tone: 'text-emerald-600 dark:text-emerald-400',
          },
          {
            label: 'Active Trials',
            value: kpis.activeTrials,
            tone: 'text-sky-600 dark:text-sky-400',
          },
          {
            label: 'Stackable Add-Ons',
            value: kpis.stackableAddons,
            tone: 'text-indigo-600 dark:text-indigo-400',
          },
          {
            label: 'Expiring in ≤ 3 Days',
            value: kpis.expiringSoon,
            tone: 'text-amber-600 dark:text-amber-400',
          },
          {
            label: 'Suspended / Expired',
            value: kpis.suspendedOrExpired,
            tone: 'text-rose-600 dark:text-rose-400',
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5"
          >
            <p className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] truncate">
              {kpi.label}
            </p>
            <p
              className={`mt-0.5 text-xl font-extrabold tabular-nums ${kpi.tone}`}
            >
              {kpi.value}
            </p>
          </div>
        ))}
      </div>

      {/* Header, Search, Filter Pills & Primary CTA */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
              <h2 className="text-sm font-extrabold text-[var(--ps-text)]">
                Subscribers &amp; VIP Limits
              </h2>
              <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--ps-text-muted)]">
                {filteredCustomers.length} customer
                {filteredCustomers.length === 1 ? '' : 's'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              View each customer’s Base Plan, stacked Add-Ons, and custom VIP limits in one place.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
            <button
              type="button"
              data-testid="subscribers-assign-cta"
              onClick={() => openAssignModal(null, 'base')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Assign Plan / Add-On</span>
            </button>
          </div>
        </div>

        {/* Search + Wrapping Filter Pills */}
        <div className="flex flex-col gap-2.5">
          <div className="relative max-w-md w-full">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search customer name, email, phone, or plan…"
              className="h-9 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {CUSTOMER_FILTERS.map((f) => {
              const active = statusFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`inline-flex h-8 items-center whitespace-nowrap rounded-full border px-3 text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs font-medium text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Grouped Customer Cards */}
      {isLoading ? (
        <SubscribersSkeleton />
      ) : filteredCustomers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
          <p className="text-xs font-semibold text-[var(--ps-text)]">
            No matching subscribers found.
          </p>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Try clearing a filter or assign a new Base Plan or Add-On above.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {filteredCustomers.map((customer) => {
            const pill = statusPillMeta(customer.primaryStatus);
            const baseSub = customer.baseSub;
            const isBusy =
              mutatingId === customer.userId ||
              (baseSub && mutatingId === baseSub.id);

            return (
              <article
                key={customer.userId}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col gap-3"
              >
                {/* Header: Customer Info + Active Hat Chips + Status + Days Left */}
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0 space-y-1.5">
                    <div>
                      <h3 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                        {customer.name}
                      </h3>
                      <p className="text-[11px] text-[var(--ps-text-muted)] truncate mt-0.5">
                        {[customer.email, customer.phone]
                          .filter(Boolean)
                          .join(' · ') || 'No contact on file'}
                      </p>
                    </div>

                    {/* Multi-Hat Chips + 1-Tap Role-Mismatch Fix */}
                    <div className="flex flex-wrap items-center gap-1">
                      {customer.hatsSummary.isVisitorOnly ? (
                        <span className="inline-flex items-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                          Visitor
                        </span>
                      ) : (
                        customer.hatsSummary.hats.map((hat) => (
                          <span
                            key={hat}
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${HAT_DISPLAY_META[hat].pillClass}`}
                          >
                            {formatHatPillLabel(
                              hat,
                              customer.hatsSummary.staffShopCount
                            )}
                          </span>
                        ))
                      )}

                      {customer.missingPartnerRole && (
                        <button
                          type="button"
                          disabled={fixingRoleUserId === customer.userId}
                          onClick={() =>
                            void handleFixMissingRole(
                              customer,
                              customer.missingPartnerRole!
                            )
                          }
                          data-testid={`fix-missing-role-${customer.userId}`}
                          className="inline-flex items-center gap-1 rounded-full border border-amber-500/45 bg-amber-500/14 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-500/22 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          {fixingRoleUserId === customer.userId ? (
                            <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                          ) : (
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                          )}
                          <span>
                            {customer.missingPartnerRole === 'advertiser'
                              ? 'Missing Advertiser Role · Fix 1-Tap'
                              : 'Missing Owner Role · Fix 1-Tap'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {customer.daysRemaining !== null && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10.5px] font-bold tabular-nums text-[var(--ps-text)]">
                        <Clock className="h-3 w-3 text-[var(--ps-accent)]" />
                        <span>
                          {customer.daysRemaining <= 0
                            ? 'Expires today'
                            : `${customer.daysRemaining}d left`}
                        </span>
                      </span>
                    )}
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${pill.cls}`}
                    >
                      {pill.label}
                    </span>
                  </div>
                </div>

                {/* Active Base Plans — render every active Base Plan without silently dropping secondary tracks */}
                {customer.activeBasePlans.length > 0 ? (
                  <div className="space-y-2">
                    {customer.activeBasePlans.map((planSub, idx) => {
                      const planDays = getDaysRemaining(planSub.ends_at);
                      const planEndMs = planSub.ends_at
                        ? Date.parse(planSub.ends_at)
                        : Number.NaN;
                      const isPlanExpiringSoon =
                        Number.isFinite(planEndMs) &&
                        planEndMs - Date.now() <= THREE_DAYS_MS;
                      const planStatusBadge = isPlanExpiringSoon
                        ? statusPillMeta('expiring_soon')
                        : planSub.status === 'trialing'
                          ? statusPillMeta('trialing')
                          : statusPillMeta('active');
                      const rowBusy =
                        mutatingId === customer.userId ||
                        mutatingId === planSub.id;

                      return (
                        <div
                          key={planSub.id}
                          className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 flex items-center justify-between gap-2 flex-wrap sm:flex-nowrap"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <Crown className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                              <span className="text-xs font-bold text-[var(--ps-text)] truncate">
                                {planSub.plan_title}
                              </span>
                              <span className="shrink-0 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)] whitespace-nowrap">
                                {planSub.plan_billing_cycle}
                              </span>
                              {customer.activeBasePlans.length > 1 && (
                                <>
                                  {planDays !== null && (
                                    <span className="shrink-0 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-[var(--ps-text)] whitespace-nowrap">
                                      {planDays <= 0
                                        ? 'Expires today'
                                        : `${planDays}d left`}
                                    </span>
                                  )}
                                  <span
                                    className={`shrink-0 rounded-full border px-2 py-0.25 text-[10px] font-bold whitespace-nowrap ${planStatusBadge.cls}`}
                                  >
                                    {planStatusBadge.label}
                                  </span>
                                </>
                              )}
                            </div>
                            <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5 truncate">
                              Valid until {formatDateShort(planSub.ends_at)}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {idx === 0 && (
                              <button
                                type="button"
                                disabled={Boolean(rowBusy)}
                                onClick={() =>
                                  openAssignModal(customer, 'addon')
                                }
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/15 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Layers className="h-3.5 w-3.5 shrink-0" />
                                <span>+ Add-On</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={Boolean(rowBusy)}
                              onClick={() =>
                                openManageCustomer(customer, planSub)
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                              <span>Manage</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 flex items-center justify-between gap-2 flex-wrap sm:flex-nowrap">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Crown className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                        <span className="text-xs font-bold text-[var(--ps-text)] truncate">
                          {baseSub ? baseSub.plan_title : 'Default Free Tier'}
                        </span>
                        {baseSub && (
                          <span className="shrink-0 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)] whitespace-nowrap">
                            {baseSub.plan_billing_cycle}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5 truncate">
                        {baseSub
                          ? `Valid until ${formatDateShort(baseSub.ends_at)}`
                          : 'No paid Base Plan active'}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={Boolean(isBusy)}
                        onClick={() => openAssignModal(customer, 'addon')}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/15 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Layers className="h-3.5 w-3.5 shrink-0" />
                        <span>+ Add-On</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(isBusy)}
                        onClick={() => openManageCustomer(customer, baseSub)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                        <span>Manage</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Pending / In-Process Subscription Intents Strip */}
                {customer.pendingSubscriptions.length > 0 && (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.08] px-3 py-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                        In Process / Pending Approval (
                        {customer.pendingSubscriptions.length})
                      </p>
                      <Link
                        href="/workspace?tab=payments"
                        className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-500/25 whitespace-nowrap shrink-0"
                      >
                        <span>Treasury / Verify</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </Link>
                    </div>
                    <div className="space-y-1">
                      {customer.pendingSubscriptions.map((pending) => {
                        const refText = [
                          pending.paymentRefCode
                            ? `Ref ${pending.paymentRefCode}`
                            : null,
                          pending.utrRef ? `UTR ${pending.utrRef}` : null,
                          typeof pending.amountInr === 'number' &&
                          pending.amountInr > 0
                            ? `₹${pending.amountInr.toLocaleString('en-IN')}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ');

                        return (
                          <div
                            key={pending.id}
                            className="flex items-center justify-between gap-2 text-[11px]"
                          >
                            <span className="font-bold text-amber-950 dark:text-amber-200 truncate">
                              {pending.planTitle}
                            </span>
                            {refText && (
                              <span className="font-mono text-[10px] font-semibold text-amber-800 dark:text-amber-300 truncate shrink-0">
                                {refText}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Attached Stackable Add-Ons Nested Underneath */}
                {customer.activeAddons.length > 0 && (
                  <div className="space-y-1.5 pl-2 border-l-2 border-indigo-500/35">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                      Attached Add-Ons ({customer.activeAddons.length})
                    </p>
                    {customer.activeAddons.map((addon) => {
                      const addonDays = getDaysRemaining(addon.ends_at);
                      const isCoTermed = Boolean(addon.parent_subscription_id);
                      const addonBusy = mutatingId === addon.id;
                      const deltaText = summarizeAddonDelta(addon);
                      const normTitle = normalizeCompareText(addon.plan_title);
                      const normDelta = normalizeCompareText(deltaText);
                      const showSubtitle = Boolean(
                        deltaText &&
                          normDelta !== 'active add on' &&
                          normDelta !== normTitle &&
                          !normTitle.includes(normDelta) &&
                          !normDelta.includes(normTitle)
                      );
                      const shortExp = addon.ends_at
                        ? formatShortExpiryDate(addon.ends_at)
                        : null;

                      return (
                        <div
                          key={addon.id}
                          className="rounded-xl border border-indigo-500/20 bg-indigo-500/[0.04] px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-bold text-[var(--ps-text)] truncate">
                                {addon.plan_title}
                              </span>
                              {addon.stack_quantity > 1 && (
                                <span className="rounded-md bg-indigo-600 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-white">
                                  ×{addon.stack_quantity}
                                </span>
                              )}
                              {shortExp && (
                                <span className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                                  Exp {shortExp}
                                </span>
                              )}
                              <span
                                className={`rounded-full border px-2 py-0.25 text-[10px] font-semibold whitespace-nowrap ${
                                  isCoTermed
                                    ? 'border-indigo-500/30 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                                }`}
                              >
                                {isCoTermed
                                  ? 'Co-Termed'
                                  : addonDays !== null
                                    ? `Fixed · ${Math.max(0, addonDays)}d left`
                                    : 'Fixed Term'}
                              </span>
                            </div>
                            {showSubtitle && (
                              <p className="text-[11px] text-[var(--ps-text-muted)] mt-0.5 truncate">
                                {deltaText}
                              </p>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={addonBusy}
                            onClick={() =>
                              void handleCancelAddon(customer, addon)
                            }
                            aria-label={`Cancel ${addon.plan_title}`}
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/15 disabled:opacity-50 cursor-pointer shrink-0"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Cancel</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* VIP Custom Limits Pill */}
                {customer.vipSummaryChips.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="inline-flex items-center gap-1 rounded-full border border-purple-500/35 bg-purple-500/12 px-2.5 py-0.5 text-[10.5px] font-bold text-purple-700 dark:text-purple-300">
                      <Sparkles className="h-3 w-3" />
                      <span>
                        VIP Limits: {customer.vipSummaryChips.join(' · ')}
                        {customer.vipExpiresAt
                          ? ` · Until ${formatDayMonth(customer.vipExpiresAt)}`
                          : ''}
                      </span>
                    </span>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default SubscribersManager;
