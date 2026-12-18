'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  Lock,
  MessageSquare,
  Plus,
  Printer,
  Receipt,
  ShoppingBag,
  Truck,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { useEffectiveEntitlements } from '@/lib/subscriptions/useEffectiveEntitlements';
import {
  BOOKING_SUB_MODULE_KEYS_CAP,
  CUSTOMER_CAPABILITY_KEYS,
  DESK_CAPABILITY_KEYS,
  normalizeFeatureConfig,
  resolveListingCapabilities,
  type BookingSubModuleKey,
  type CapabilityEntitlementsInput,
  type CapabilityModuleKey,
  type CapabilityResolutionItem,
  type HubModuleSwitches,
  type ListingFeatureConfig,
  type MinimumSetupReadinessInput,
  type ResolvedBookingSubModulesMap,
} from '@/lib/listings/resolve-capabilities';
import {
  ListingBookingSubModulesCard,
  getDefaultBookingSubModuleForVertical,
} from '@/components/workspaces/shared/ListingBookingSubModulesCard';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';
import { showToast } from '@/components/ui/ToastProvider';
import type { Listing } from '@/lib/types';
import {
  LISTING_FEATURE_LABELS,
  isCommercialVertical,
  mergeVerticalEntitlementInputs,
  resolveListingFormEntitlements,
  sanitizeListingFeatureConfig,
  type ListingFormEntitlements,
} from '@/lib/entitlements/vertical-feature-matrix';

export interface FeatureSwitchboardGridProps {
  listingVertical?: string;
  vertical?: string;
  lifecycleStatus?: string | null;
  listingStatus?: string | null;
  officialAssetType?: string | null;
  isOfficialListing?: boolean;
  isSuperAdmin?: boolean;
  featureConfig: ListingFeatureConfig;
  onChangeFeatureConfig?: (next: ListingFeatureConfig) => void;
  onChange?: (next: ListingFeatureConfig) => void;
  entitlements?: CapabilityEntitlementsInput | null;
  planSnapshot?: CapabilityEntitlementsInput | null;
  hubSwitches?: HubModuleSwitches | null;
  setupReadiness?: MinimumSetupReadinessInput | null;
  /** v40-N1 business-type × plan binding. When present it is the final word on what can be switched ON. */
  formEntitlements?: ListingFormEntitlements | null;
  /** Optional resolved booking sub-module limits from the owner's plan to render nested inside Online Bookings. */
  planBookingModules?: ResolvedBookingSubModulesMap;
  /** Active plan label shown in nested booking sub-module hints. */
  planName?: string;
  /** Optional external handler when toggling a nested booking sub-module switch. */
  onToggleBookingSubModule?: (
    key: BookingSubModuleKey,
    nextEnabled: boolean
  ) => void;
  /** Hide nested booking sub-modules (e.g. for public_civic or real_estate). */
  hideBookingSubModules?: boolean;
  disabled?: boolean;
}

const MODULE_ICONS: Record<
  CapabilityModuleKey,
  React.ComponentType<{ className?: string }>
> = {
  shop_catalogue: ShoppingBag,
  restaurant_food: UtensilsCrossed,
  print_order: Printer,
  bookings: Calendar,
  pick_n_drop: Truck,
  enquiries: MessageSquare,
  pos_counter: Receipt,
  staffing: Users,
};

function getPrimaryCustomerModulesForVertical(
  vertical: string,
  hasOrderableFulfillmentEnabled: boolean
): CapabilityModuleKey[] {
  const v = String(vertical || '').trim().toLowerCase();
  if (v === 'shop_catalogue') {
    return hasOrderableFulfillmentEnabled
      ? ['shop_catalogue', 'pick_n_drop']
      : ['shop_catalogue'];
  }
  if (v === 'restaurant_food') {
    return hasOrderableFulfillmentEnabled
      ? ['restaurant_food', 'pick_n_drop']
      : ['restaurant_food'];
  }
  if (v === 'print_digital') {
    return hasOrderableFulfillmentEnabled
      ? ['print_order', 'pick_n_drop']
      : ['print_order'];
  }
  if (
    v === 'booking_venue' ||
    v === 'hotel_stay' ||
    v === 'vehicle_fleet' ||
    v === 'transport' ||
    v === 'bus_travel'
  ) {
    return ['bookings'];
  }
  if (v === 'real_estate' || v === 'public_civic') {
    return [];
  }
  return ['bookings'];
}

function buildEmptyBookingModulesMap(): Record<BookingSubModuleKey, boolean> {
  return {
    turfs_courts: false,
    halls_venues: false,
    study_desks: false,
    hotel_rooms: false,
    fleet_routes: false,
    ticketed_events: false,
  };
}

function renderStatusBadge(item: CapabilityResolutionItem) {
  if (item.status === 'live') {
    return (
      <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300">
        <span>● Live</span>
      </span>
    );
  }
  if (item.status === 'needs_setup') {
    return (
      <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-bold text-amber-700 dark:text-amber-300">
        <AlertTriangle className="h-3 w-3 shrink-0" />
        <span>Needs Setup</span>
      </span>
    );
  }
  if (item.status === 'locked') {
    return (
      <span className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-[10.5px] font-bold text-rose-700 dark:text-rose-300">
        <Lock className="h-3 w-3 shrink-0" />
        <span>Locked</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
      <span>Off</span>
    </span>
  );
}

export function FeatureSwitchboardGrid({
  listingVertical,
  vertical,
  lifecycleStatus = 'active',
  listingStatus = 'published',
  officialAssetType = null,
  isOfficialListing = false,
  isSuperAdmin = false,
  featureConfig,
  onChangeFeatureConfig,
  onChange,
  entitlements,
  planSnapshot,
  hubSwitches,
  setupReadiness,
  formEntitlements = null,
  planBookingModules,
  planName,
  onToggleBookingSubModule,
  hideBookingSubModules = false,
  disabled = false,
}: FeatureSwitchboardGridProps) {
  const [lockedPromptItem, setLockedPromptItem] =
    useState<CapabilityResolutionItem | null>(null);
  const resolvedVertical = listingVertical || vertical || 'general';
  const resolvedEntitlements = entitlements ?? planSnapshot ?? null;
  const resolvedOfficialAssetType =
    officialAssetType || (isOfficialListing ? 'official_platform' : null);

  const baseResolution = useMemo(
    () =>
      resolveListingCapabilities({
        listing: {
          listing_vertical: resolvedVertical,
          root_key: resolvedVertical,
          lifecycle_status: lifecycleStatus,
          status: listingStatus,
          official_asset_type: resolvedOfficialAssetType,
          feature_config: featureConfig,
        },
        entitlements: resolvedEntitlements,
        hubSwitches,
        setupReadiness,
      }),
    [
      resolvedVertical,
      lifecycleStatus,
      listingStatus,
      resolvedOfficialAssetType,
      featureConfig,
      resolvedEntitlements,
      hubSwitches,
      setupReadiness,
    ]
  );

  // v40-N1: overlay the business-type binding — a module the matrix does not allow
  // is always locked with a plain-English reason, whatever the legacy resolver says.
  const resolution = useMemo(() => {
    const modules = { ...baseResolution.modules };
    // Ensure clean Online Bookings copy (restaurant table booking belongs to Restaurant Menu & Dining)
    if (modules.bookings) {
      modules.bookings = {
        ...modules.bookings,
        label: LISTING_FEATURE_LABELS.bookings || 'Online Bookings',
        description:
          'Accept online slot bookings, turf/court reservations, event hall dates, study desks, hotel stays, or seat bookings.',
      };
    }
    if (!formEntitlements) {
      return { ...baseResolution, modules };
    }
    for (const key of Object.keys(modules) as CapabilityModuleKey[]) {
      if (key === 'enquiries') {
        modules[key] = { ...modules[key], label: LISTING_FEATURE_LABELS.enquiries };
        continue;
      }
      if (formEntitlements.allowedModules[key]) continue;
      modules[key] = {
        ...modules[key],
        status: 'locked',
        gates: { ...modules[key].gates, planEntitled: false },
        blockingReason:
          formEntitlements.lockReasons[key] ||
          'Not included for this business type on your current plan.',
      };
    }
    return { ...baseResolution, modules };
  }, [baseResolution, formEntitlements]);

  const isFreeDirectoryMode = formEntitlements?.mode === 'free_directory_mode';
  const effectiveBookingModules =
    planBookingModules ?? resolution.bookingModules;
  const canNestBookingSubModules = Boolean(
    !hideBookingSubModules &&
      resolvedVertical !== 'public_civic' &&
      resolvedVertical !== 'real_estate'
  );

  const hasOrderableFulfillmentEnabled = Boolean(
    featureConfig.shop_catalogue ||
      featureConfig.restaurant_food ||
      featureConfig.print_order
  );

  const nonEnquiryCustomerKeys = useMemo(
    () => CUSTOMER_CAPABILITY_KEYS.filter((k) => k !== 'enquiries'),
    []
  );

  const primaryCustomerKeys = useMemo(
    () =>
      getPrimaryCustomerModulesForVertical(
        resolvedVertical,
        hasOrderableFulfillmentEnabled
      ),
    [resolvedVertical, hasOrderableFulfillmentEnabled]
  );

  const hybridCustomerKeys = useMemo(
    () =>
      nonEnquiryCustomerKeys.filter((k) => !primaryCustomerKeys.includes(k)),
    [nonEnquiryCustomerKeys, primaryCustomerKeys]
  );

  const activeHybridCount = hybridCustomerKeys.filter((k) =>
    Boolean(featureConfig[k])
  ).length;

  const [hybridExpanded, setHybridExpanded] = useState<boolean>(
    activeHybridCount > 0
  );
  const isHybridSectionOpen = Boolean(hybridExpanded || activeHybridCount > 0);

  const emitConfigChange = useCallback(
    (nextConfig: ListingFeatureConfig) => {
      if (onChangeFeatureConfig) {
        onChangeFeatureConfig(nextConfig);
      } else if (onChange) {
        onChange(nextConfig);
      }
    },
    [onChangeFeatureConfig, onChange]
  );

  const handleToggleModule = (key: CapabilityModuleKey) => {
    if (disabled) return;
    const item = resolution.modules[key];
    const currentlyOn = Boolean(featureConfig[key]);

    // If locked by Hub Switch or Plan Entitlement and user tries to turn ON, surface the Add-On / Upgrade prompt
    if (
      !currentlyOn &&
      (!item.gates.hubSwitchOn || !item.gates.planEntitled)
    ) {
      setLockedPromptItem(item);
      return;
    }

    // Pick N Drop requires Shop, Restaurant Menu, or Online Print to be enabled first
    if (key === 'pick_n_drop' && !currentlyOn && !hasOrderableFulfillmentEnabled) {
      showToast({
        type: 'info',
        message:
          'Enable Shop Catalogue, Digital Menu, or Online Print first to attach Pick N Drop rider delivery.',
      });
      return;
    }

    const nextEnabled = !currentlyOn;
    const nextConfig: ListingFeatureConfig = {
      ...featureConfig,
      [key]: nextEnabled,
    };

    // Keep Online Bookings parent switch & child sub-modules strictly synchronized
    if (key === 'bookings') {
      if (!nextEnabled) {
        nextConfig.booking_modules = buildEmptyBookingModulesMap();
      } else {
        const existingMap = featureConfig.booking_modules;
        const alreadyActive =
          existingMap && typeof existingMap === 'object'
            ? BOOKING_SUB_MODULE_KEYS_CAP.some((k) => existingMap[k] === true)
            : false;
        if (!alreadyActive) {
          const seeded = buildEmptyBookingModulesMap();
          const defaultKey = getDefaultBookingSubModuleForVertical(
            resolvedVertical,
            effectiveBookingModules,
            Boolean(isSuperAdmin)
          );
          if (defaultKey) {
            seeded[defaultKey] = true;
          }
          nextConfig.booking_modules = seeded;
        }
      }
    }

    // If turning off all 3 orderable modules, auto-disable pick_n_drop
    if (
      !nextConfig.shop_catalogue &&
      !nextConfig.restaurant_food &&
      !nextConfig.print_order
    ) {
      nextConfig.pick_n_drop = false;
    }

    setLockedPromptItem(null);
    emitConfigChange(nextConfig);
  };

  const handleBookingSubModuleToggle = useCallback(
    (subKey: BookingSubModuleKey, nextEnabled: boolean) => {
      if (disabled) return;
      if (onToggleBookingSubModule) {
        onToggleBookingSubModule(subKey, nextEnabled);
        return;
      }
      const nextMap = buildEmptyBookingModulesMap();
      const prevMap = featureConfig.booking_modules;
      for (const k of BOOKING_SUB_MODULE_KEYS_CAP) {
        nextMap[k] = Boolean(prevMap && prevMap[k] === true);
      }
      nextMap[subKey] = nextEnabled;
      const anyActive = BOOKING_SUB_MODULE_KEYS_CAP.some((k) => nextMap[k]);
      emitConfigChange({
        ...featureConfig,
        bookings: anyActive,
        booking_modules: nextMap,
      });
    },
    [disabled, onToggleBookingSubModule, featureConfig, emitConfigChange]
  );

  const renderModuleCard = (key: CapabilityModuleKey, spanFull = false) => {
    const item = resolution.modules[key];
    const Icon = MODULE_ICONS[key];
    const isToggledOn = Boolean(featureConfig[key]);
    const isLockedByPlanOrHub =
      !item.gates.hubSwitchOn || !item.gates.planEntitled;
    const isPickNDropDepMissing =
      key === 'pick_n_drop' && !hasOrderableFulfillmentEnabled;
    const showNestedBookings = Boolean(
      key === 'bookings' &&
        canNestBookingSubModules &&
        isToggledOn &&
        !isLockedByPlanOrHub
    );

    return (
      <div
        key={key}
        data-testid={`feature-switch-card-${key}`}
        className={`rounded-2xl border p-3.5 transition-colors flex flex-col justify-between gap-2.5 ${
          spanFull || showNestedBookings ? 'md:col-span-2' : ''
        } ${
          isToggledOn && !isLockedByPlanOrHub
            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/8'
            : isLockedByPlanOrHub
              ? 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50 opacity-90'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
        }`}
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <span
              className={`mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                isToggledOn && !isLockedByPlanOrHub
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
              }`}
            >
              <Icon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-bold text-[var(--ps-text)]">
                  {item.label}
                </span>
                {renderStatusBadge(item)}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
                {item.description}
              </p>
            </div>
          </div>

          {/* 44px+ High-Contrast Accessible Toggle Switch (Light, Dark & Grayscale) */}
          <button
            type="button"
            role="switch"
            aria-checked={isToggledOn && !isLockedByPlanOrHub}
            aria-label={`Toggle ${item.label}`}
            disabled={disabled}
            onClick={() => handleToggleModule(key)}
            data-testid={`feature-switch-toggle-${key}`}
            className="inline-flex min-h-[44px] min-w-[52px] shrink-0 items-center justify-end cursor-pointer disabled:opacity-50"
          >
            <span
              className={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors ${
                isToggledOn && !isLockedByPlanOrHub
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)]'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full shadow-sm transition-transform ${
                  isToggledOn && !isLockedByPlanOrHub
                    ? 'translate-x-5 bg-[var(--ps-accent-fg)]'
                    : 'translate-x-1 bg-[var(--ps-text-muted)]'
                }`}
              />
            </span>
          </button>
        </div>

        {/* Unified nested booking sub-module switches inside Online Bookings */}
        {showNestedBookings && (
          <ListingBookingSubModulesCard
            embedded={true}
            vertical={resolvedVertical}
            featureConfig={featureConfig}
            planBookingModules={effectiveBookingModules}
            isSuperAdmin={Boolean(isSuperAdmin)}
            isFreeDirectoryMode={isFreeDirectoryMode}
            planName={planName || 'Current Plan'}
            disabled={disabled}
            onToggleSubModule={handleBookingSubModuleToggle}
          />
        )}

        {/* Status reason / setup hint / clean 1-line locked link */}
        {isPickNDropDepMissing && !isLockedByPlanOrHub && (
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1.5 text-[11px] text-[var(--ps-text-muted)]">
            Requires Shop Catalogue, Digital Menu, or Online Print to be turned ON.
          </div>
        )}

        {item.status === 'needs_setup' && item.blockingReason && !showNestedBookings && (
          <div className="flex items-start gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{item.blockingReason}</span>
          </div>
        )}

        {isLockedByPlanOrHub && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/25 bg-rose-500/8 px-2.5 py-1.5 text-[11px]">
            {!item.gates.hubSwitchOn ? (
              <span className="font-medium text-rose-800 dark:text-rose-200">
                {item.blockingReason || 'Disabled in this Service Hub.'}
              </span>
            ) : (
              <Link
                href="/pricing"
                className="inline-flex items-center gap-1 font-semibold text-[var(--ps-text)] hover:text-[var(--ps-accent)] hover:underline"
              >
                <span className="text-[var(--ps-text-muted)]">
                  Not in current plan ·
                </span>
                <span className="font-bold text-[var(--ps-accent)]">
                  View Plans →
                </span>
              </Link>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Locked Feature Callout Banner */}
      {lockedPromptItem && (
        <div className="rounded-2xl border border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs font-bold text-[var(--ps-text)] flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
              <span>{lockedPromptItem.label} is not in your current plan</span>
            </div>
            <p className="text-xs text-[var(--ps-text-muted)]">
              Compare plans or add-ons to unlock this module for your listing.
            </p>
          </div>
          <Link
            href="/pricing"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)]"
          >
            <CreditCard className="h-3.5 w-3.5 shrink-0" />
            <span>View Plans →</span>
          </Link>
        </div>
      )}

      {isFreeDirectoryMode && (
        <div
          data-testid="switchboard-free-directory-notice"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3.5 py-2.5 text-xs text-[var(--ps-text)]"
        >
          <span className="font-bold">Free Directory Mode:</span>{' '}
          <span className="text-[var(--ps-text-muted)]">
            Customers can call, WhatsApp and send enquiries for free. Paid modules below stay locked until you upgrade.
          </span>
        </div>
      )}

      {/* Compact 1-Line Included Enquiries Pill */}
      <div
        data-testid="feature-included-free-enquiries"
        className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200"
      >
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span className="font-semibold">
          Direct Call, WhatsApp &amp; Enquiries included free on all listings
        </span>
      </div>

      {/* Group 1: Primary Customer Features */}
      {primaryCustomerKeys.length > 0 && (
        <div className="space-y-2.5">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
              Primary Customer Features
            </h3>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              Core tools matched to your selected business type.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {primaryCustomerKeys.map((key) =>
              renderModuleCard(key, primaryCustomerKeys.length === 1)
            )}
          </div>
        </div>
      )}

      {/* Group 2: Internal Desk Tools (Compact) */}
      <div className="space-y-2.5 pt-2 border-t border-[var(--ps-border)]">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
            Internal Desk Tools
          </h3>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            Private tools for counter billing and team delegation (invisible to visitors).
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {DESK_CAPABILITY_KEYS.map((key) => renderModuleCard(key))}
        </div>
      </div>

      {/* Group 3: Collapsible Cross-Vertical Hybrid Modules */}
      {hybridCustomerKeys.length > 0 && (
        <div className="pt-2 border-t border-[var(--ps-border)] space-y-2.5">
          <button
            type="button"
            data-testid="toggle-hybrid-modules-section"
            onClick={() => setHybridExpanded((prev) => !prev)}
            className="w-full min-h-[44px] flex items-center justify-between gap-2 rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 px-3.5 py-2 text-left text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60 cursor-pointer transition-colors"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Plus className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
              <span>Add Hybrid Modules (Optional)</span>
              {activeHybridCount > 0 && (
                <span className="inline-flex items-center rounded-md bg-[var(--ps-accent)]/15 px-1.5 py-0.5 text-[10.5px] font-bold text-[var(--ps-accent)]">
                  {activeHybridCount} ON
                </span>
              )}
            </span>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-[var(--ps-text-muted)] transition-transform ${
                isHybridSectionOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {isHybridSectionOpen && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {hybridCustomerKeys.map((key) => renderModuleCard(key))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface ListingFeatureSwitchboardModalProps {
  isOpen: boolean;
  listing: Listing | null;
  onClose: () => void;
  onOpenFullSetup?: (listing: Listing) => void;
  onNavigateToPlans?: () => void;
  onSaved?: (updatedListingId: string) => void | Promise<void>;
}

export function ListingFeatureSwitchboardModal({
  isOpen,
  listing,
  onClose,
  onOpenFullSetup,
  onSaved,
}: ListingFeatureSwitchboardModalProps) {
  const { config } = useAppConfig();
  const { entitlements: effectiveEnt, loading: effectiveEntLoading } =
    useEffectiveEntitlements(listing?.ownerId ?? null, listing?.id ?? null);
  const switchboardVertical =
    listing?.listing_vertical || listing?.root_key || 'general';
  const matrixInput = useMemo(
    () => mergeVerticalEntitlementInputs(null, effectiveEnt),
    [effectiveEnt]
  );
  const isOfficialRow = Boolean(listing?.official_asset_type);
  const formEntitlements = useMemo<ListingFormEntitlements | null>(
    () =>
      effectiveEnt && !isOfficialRow && isCommercialVertical(switchboardVertical)
        ? resolveListingFormEntitlements(matrixInput, switchboardVertical)
        : null,
    [effectiveEnt, isOfficialRow, switchboardVertical, matrixInput]
  );

  const [draftFeatureConfig, setFeatureConfig] = useState<ListingFeatureConfig>({
    shop_catalogue: false,
    restaurant_food: false,
    print_order: false,
    bookings: false,
    pick_n_drop: false,
    enquiries: true,
    pos_counter: false,
    staffing: false,
  });
  const [setupReadiness, setSetupReadiness] =
    useState<MinimumSetupReadinessInput>({
      activeShopProductCount: 0,
      activeMenuItemCount: 0,
      hasConfiguredPrintRates: false,
      activeBookingResourceCount: 0,
      hasValidPinCoordinates: true,
      hasContactPhoneOrEnquiryChannel: true,
    });
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Hydrate live feature_config and Gate-5 setup counts when modal opens
  useEffect(() => {
    if (!isOpen || !listing) return;
    setIsDirty(false);

    const vs = (listing.vertical_summary || {}) as Record<string, unknown>;
    const initialNormalized = normalizeFeatureConfig({
      listingVertical: listing.listing_vertical || listing.root_key || 'general',
      rawFeatureConfig: listing.feature_config,
      legacyFlags: {
        isAcceptingOrders:
          typeof vs.is_accepting_orders === 'boolean'
            ? vs.is_accepting_orders
            : typeof vs.is_kitchen_open === 'boolean'
              ? vs.is_kitchen_open
              : null,
        printAcceptingOrders:
          typeof vs.is_accepting_orders === 'boolean'
            ? vs.is_accepting_orders
            : null,
        allowPickNDrop:
          typeof vs.allow_pick_n_drop === 'boolean'
            ? vs.allow_pick_n_drop
            : typeof vs.supports_pick_n_drop === 'boolean'
              ? vs.supports_pick_n_drop
              : null,
        bookingEnabled:
          typeof listing.booking_enabled === 'boolean'
            ? listing.booking_enabled
            : typeof vs.is_accepting_bookings === 'boolean'
              ? vs.is_accepting_bookings
              : null,
        allowTableBooking:
          typeof vs.allow_table_booking === 'boolean'
            ? vs.allow_table_booking
            : null,
      },
    });
    setFeatureConfig(initialNormalized);

    if (!isSupabaseConfigured()) return;
    let active = true;

    const loadLiveCounts = async () => {
      try {
        const [prodRes, menuRes, printRes, bookRes] = await Promise.all([
          supabase
            .from('marketplace_products')
            .select('id', { count: 'exact', head: true })
            .eq('listing_id', listing.id)
            .eq('is_active', true),
          supabase
            .from('restaurant_menu_items')
            .select('id', { count: 'exact', head: true })
            .eq('listing_id', listing.id)
            .eq('is_available', true),
          supabase
            .from('listing_print_profiles')
            .select('rate_card, is_accepting_orders, supports_pick_n_drop')
            .eq('listing_id', listing.id)
            .maybeSingle(),
          supabase
            .from('listing_booking_resources')
            .select('id', { count: 'exact', head: true })
            .eq('listing_id', listing.id)
            .eq('is_active', true),
        ]);

        if (!active) return;

        const rateCard = (printRes.data?.rate_card || {}) as Record<
          string,
          unknown
        >;
        const hasRates =
          Number(rateCard.bw_a4_single_inr || 0) > 0 ||
          Number(rateCard.color_a4_single_inr || 0) > 0 ||
          Boolean(listing.listing_vertical === 'print_digital');

        setSetupReadiness({
          activeShopProductCount:
            (prodRes.count ?? 0) ||
            (listing.listing_vertical === 'shop_catalogue' ? 1 : 0),
          activeMenuItemCount:
            (menuRes.count ?? 0) ||
            (listing.listing_vertical === 'restaurant_food' ? 1 : 0),
          hasConfiguredPrintRates: hasRates,
          activeBookingResourceCount:
            (bookRes.count ?? 0) ||
            (listing.listing_vertical === 'booking_venue' ||
            listing.listing_vertical === 'hotel_stay'
              ? 1
              : 0),
          hasValidPinCoordinates: Boolean(
            listing.coordinates &&
              Number.isFinite(listing.coordinates.lat) &&
              Number.isFinite(listing.coordinates.lng)
          ),
          hasContactPhoneOrEnquiryChannel: Boolean(
            listing.contactPhone && listing.contactPhone.trim().length >= 6
          ),
        });
      } catch {
        // Non-blocking fallback
      }
    };

    void loadLiveCounts();
    return () => {
      active = false;
    };
  }, [isOpen, listing]);

  const hubSwitches = useMemo(() => {
    const activeHub =
      config.hubs.find((h) => h.id === listing?.hub_id) || config.activeHub;
    const raw = (activeHub as unknown as { module_switches?: HubModuleSwitches })
      ?.module_switches;
    return raw || null;
  }, [config.hubs, config.activeHub, listing?.hub_id]);

  const handleSaveSwitchboard = useCallback(async () => {
    if (!listing) return;
    setIsSaving(true);
    try {
      const featureConfig: ListingFeatureConfig =
        formEntitlements && !effectiveEntLoading
          ? (sanitizeListingFeatureConfig(
              draftFeatureConfig as unknown as Record<string, unknown>,
              matrixInput,
              switchboardVertical
            ) as unknown as ListingFeatureConfig)
          : draftFeatureConfig;
      const prevSummary = (listing.vertical_summary || {}) as Record<
        string,
        unknown
      >;
      const nextSummary: Record<string, unknown> = {
        ...prevSummary,
        feature_config: featureConfig,
        is_accepting_orders:
          listing.listing_vertical === 'shop_catalogue'
            ? Boolean(featureConfig.shop_catalogue)
            : listing.listing_vertical === 'print_digital'
              ? Boolean(featureConfig.print_order)
              : prevSummary.is_accepting_orders,
        is_kitchen_open:
          listing.listing_vertical === 'restaurant_food'
            ? Boolean(featureConfig.restaurant_food)
            : prevSummary.is_kitchen_open,
        allow_pick_n_drop: Boolean(featureConfig.pick_n_drop),
        supports_pick_n_drop: Boolean(featureConfig.pick_n_drop),
        is_accepting_bookings: Boolean(featureConfig.bookings),
      };

      const { error: listErr } = await guardWrite(
        supabase
          .from('listings')
          .update({
            feature_config: featureConfig,
            booking_enabled: Boolean(featureConfig.bookings),
            vertical_summary: nextSummary,
            updated_at: new Date().toISOString(),
          })
          .eq('id', listing.id)
          .select(),
        'Listing feature switchboard'
      );
      if (listErr) throw new Error(listErr.message);

      // Sync existing vertical profile rows non-destructively (if present)
      await Promise.allSettled([
        supabase
          .from('listing_shop_profiles')
          .update({
            is_accepting_orders: Boolean(featureConfig.shop_catalogue),
            allow_pick_n_drop: Boolean(featureConfig.pick_n_drop),
            updated_at: new Date().toISOString(),
          })
          .eq('listing_id', listing.id),
        supabase
          .from('listing_restaurant_profiles')
          .update({
            is_kitchen_open: Boolean(featureConfig.restaurant_food),
            allow_pick_n_drop: Boolean(featureConfig.pick_n_drop),
            updated_at: new Date().toISOString(),
          })
          .eq('listing_id', listing.id),
        supabase
          .from('listing_print_profiles')
          .update({
            is_accepting_orders: Boolean(featureConfig.print_order),
            supports_pick_n_drop: Boolean(featureConfig.pick_n_drop),
            updated_at: new Date().toISOString(),
          })
          .eq('listing_id', listing.id),
        supabase
          .from('listing_hotel_profiles')
          .update({
            is_accepting_bookings: Boolean(featureConfig.bookings),
            updated_at: new Date().toISOString(),
          })
          .eq('listing_id', listing.id),
      ]);

      setIsDirty(false);
      await onSaved?.(listing.id);
      onClose();
    } finally {
      setIsSaving(false);
    }
  }, [
    listing,
    draftFeatureConfig,
    formEntitlements,
    effectiveEntLoading,
    matrixInput,
    switchboardVertical,
    onSaved,
    onClose,
  ]);

  if (!listing) return null;

  return (
    <FormModal
      isOpen={isOpen}
      title={`Features Switchboard · ${listing.title}`}
      subtitle="Toggle customer-facing modules and internal desk tools ON or OFF instantly without triggering admin re-approval."
      hints={[
        'Every switch is evaluated through DD oodle’s 5-gate capability resolver (Hub Switch → Owner Plan/Add-Ons → Owner Toggle → Active Lifecycle → Minimum Setup).',
        'Toggling features here takes effect immediately on your public page and workspace desk without requiring moderation re-approval.',
      ]}
      isDirty={isDirty}
      isValid={true}
      submitLabel="Apply Feature Switches"
      confirmSubmitTitle={`Update Features for "${listing.title}"?`}
      confirmSubmitDescription="Saves your updated feature switchboard immediately without sending your listing back to the moderation queue."
      isSubmitting={isSaving}
      maxWidthClassName="max-w-3xl"
      onSubmit={handleSaveSwitchboard}
      onClose={onClose}
      successToastMessage={`Updated feature switches for "${listing.title}".`}
    >
      <div className="space-y-4">
        {onOpenFullSetup && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs">
            <span className="text-[var(--ps-text-muted)]">
              Need to add products, menu items, print rates, or bookable rooms for a module marked <strong>Needs Setup</strong>?
            </span>
            <button
              type="button"
              onClick={() => onOpenFullSetup(listing)}
              className="font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
            >
              Open Full Module Setup →
            </button>
          </div>
        )}
        <FeatureSwitchboardGrid
          listingVertical={
            listing.listing_vertical || listing.root_key || 'general'
          }
          lifecycleStatus={listing.lifecycle_status}
          listingStatus={listing.status}
          officialAssetType={listing.official_asset_type}
          featureConfig={draftFeatureConfig}
          formEntitlements={formEntitlements}
          onChangeFeatureConfig={(next) => {
            setFeatureConfig(next);
            setIsDirty(true);
          }}
          entitlements={effectiveEnt}
          hubSwitches={hubSwitches}
          setupReadiness={setupReadiness}
        />
      </div>
    </FormModal>
  );
}

export default ListingFeatureSwitchboardModal;
