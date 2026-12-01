'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  FolderTree,
  Globe,
  MapPin,
  Package,
  RefreshCw,
  Store,
  Target,
  X,
} from 'lucide-react';
import {
  CustomSelect,
  type CustomSelectOption,
} from '@/components/ui/CustomSelect';
import {
  CustomMultiSelect,
  type CustomMultiSelectOption,
} from '@/components/ui/CustomMultiSelect';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  formatTargetScopeSummary,
  type TargetableRecord,
  type TargetingDraftState,
  type TargetScope,
} from '@/lib/targeting/matchTargetScope';

export interface TargetingLookupData {
  hubNameById: Map<string, string>;
  localityNameById?: Map<string, string>;
  categoryNameById: Map<string, string>;
  listingTitleById: Map<string, string>;
  productTitleById: Map<string, string>;
}

export interface TargetingScopeSelectorProps {
  value: TargetingDraftState;
  onChange: (next: TargetingDraftState) => void;
  error?: string | null;
  disabled?: boolean;
  /** Optional entity label for contextual helper text (e.g., "promo code", "banner") */
  entityLabel?: string;
  testIdPrefix?: string;
}

const SCOPE_OPTIONS: CustomSelectOption[] = [
  {
    value: 'all',
    label: 'All Platform',
    description: 'Applies everywhere across all hubs, localities, categories, listings & products',
    icon: <Globe className="h-3.5 w-3.5" />,
  },
  {
    value: 'hubs',
    label: 'Selected Hubs',
    description: 'Restrict strictly to chosen service hubs / cities',
    icon: <Building2 className="h-3.5 w-3.5" />,
  },
  {
    value: 'localities',
    label: 'Selected Localities',
    description: 'Restrict to chosen L1 Areas (rolls up L2 sub-localities) or specific L2 Vengs',
    icon: <MapPin className="h-3.5 w-3.5" />,
  },
  {
    value: 'categories',
    label: 'Selected Categories',
    description: 'Restrict to listings & feeds within chosen L1–L3 categories',
    icon: <FolderTree className="h-3.5 w-3.5" />,
  },
  {
    value: 'listings',
    label: 'Selected Listings',
    description: 'Restrict to specific business storefronts, venues, or shops',
    icon: <Store className="h-3.5 w-3.5" />,
  },
  {
    value: 'products',
    label: 'Selected Products',
    description: 'Restrict to specific marketplace products or restaurant menu items',
    icon: <Package className="h-3.5 w-3.5" />,
  },
];

interface LoadedTargetEntities {
  hubs: CustomMultiSelectOption[];
  localities: CustomMultiSelectOption[];
  categories: CustomMultiSelectOption[];
  listings: CustomMultiSelectOption[];
  products: CustomMultiSelectOption[];
}

const EMPTY_LOADED: LoadedTargetEntities = {
  hubs: [],
  localities: [],
  categories: [],
  listings: [],
  products: [],
};

function cleanDisplayTitle(raw: unknown, fallback: string): string {
  const s = String(raw || '').replace(/^\[SAMPLE\]\s*/i, '').trim();
  return s || fallback;
}

/**
 * v30b / v30c — Shared Entity-Level Targeting Scope Selector
 *
 * Used across Promo Codes, Announcements, Banners, and Featured Slots/Ads.
 * Supports `all`, `hubs`, `localities` (2-level L1 Area & L2 Sub-Locality),
 * `categories`, `listings`, and `products`.
 */
export function TargetingScopeSelector({
  value,
  onChange,
  error,
  disabled = false,
  entityLabel = 'item',
  testIdPrefix = 'targeting',
}: TargetingScopeSelectorProps) {
  const [loaded, setLoaded] = useState<LoadedTargetEntities>(EMPTY_LOADED);
  const [loading, setLoading] = useState(false);
  const [hasFetched, setHasFetched] = useState(false);

  const loadEntities = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoaded(EMPTY_LOADED);
      setHasFetched(true);
      return;
    }
    setLoading(true);
    try {
      const [hubsRes, locsRes, catsRes, listingsRes, prodsRes, menuRes] =
        await Promise.all([
          supabase
            .from('service_hubs')
            .select('id, name, slug, state')
            .order('name', { ascending: true }),
          supabase
            .from('hub_localities')
            .select('id, hub_id, display_name, slug, parent_locality_id, depth, sort_order, is_active')
            .eq('is_active', true)
            .order('sort_order', { ascending: true })
            .order('display_name', { ascending: true })
            .limit(400),
          supabase
            .from('categories')
            .select('id, display_name, parent_id, entity_type, depth, is_active')
            .eq('is_active', true)
            .order('depth', { ascending: true })
            .order('display_name', { ascending: true }),
          supabase
            .from('listings')
            .select('id, title, listing_vertical, category, locality, hub_id')
            .order('created_at', { ascending: false })
            .limit(250),
          supabase
            .from('marketplace_products')
            .select('id, title, price, listing_id')
            .order('created_at', { ascending: false })
            .limit(250),
          Promise.resolve(
            supabase
              .from('restaurant_menu_items')
              .select('id, name, base_price_inr, listing_id')
              .order('created_at', { ascending: false })
              .limit(200)
          ).catch(() => ({ data: null, error: { message: 'unavailable' } })),
        ]);

      const hubRows = (hubsRes.data || []) as Array<Record<string, unknown>>;
      const hubNameById = new Map<string, string>();
      const hubOptions: CustomMultiSelectOption[] = hubRows.map((h) => {
        const id = String(h.id);
        const name = String(h.name || 'Hub');
        hubNameById.set(id, name);
        return {
          value: id,
          label: name,
          description: h.state ? `${String(h.state)} · ${String(h.slug || '')}` : String(h.slug || ''),
          badge: 'Hub',
        };
      });

      // Build 2-level ordered localities (L1 Area followed by indented L2 Sub-Localities)
      const locRows = (locsRes.data || []) as Array<Record<string, unknown>>;
      const locById = new Map<string, Record<string, unknown>>();
      const childCountByParent = new Map<string, number>();
      for (const l of locRows) {
        const id = String(l.id || '');
        if (id) locById.set(id, l);
        const pid = l.parent_locality_id ? String(l.parent_locality_id) : null;
        if (pid) {
          childCountByParent.set(pid, (childCountByParent.get(pid) || 0) + 1);
        }
      }
      const l1Rows = locRows.filter((l) => !l.parent_locality_id);
      const l2ByParent = new Map<string, Array<Record<string, unknown>>>();
      for (const l of locRows) {
        const pid = l.parent_locality_id ? String(l.parent_locality_id) : null;
        if (!pid) continue;
        const bucket = l2ByParent.get(pid) || [];
        bucket.push(l);
        l2ByParent.set(pid, bucket);
      }
      const orderedLocRows: Array<Record<string, unknown>> = [];
      const visitedLocs = new Set<string>();
      for (const l1 of l1Rows) {
        const l1Id = String(l1.id || '');
        orderedLocRows.push(l1);
        if (l1Id) visitedLocs.add(l1Id);
        for (const l2 of l2ByParent.get(l1Id) || []) {
          orderedLocRows.push(l2);
          const l2Id = String(l2.id || '');
          if (l2Id) visitedLocs.add(l2Id);
        }
      }
      for (const l of locRows) {
        const id = String(l.id || '');
        if (id && !visitedLocs.has(id)) orderedLocRows.push(l);
      }
      const localityOptions: CustomMultiSelectOption[] = orderedLocRows.map((l) => {
        const id = String(l.id || '');
        const name = String(l.display_name || l.name || 'Locality');
        const pid = l.parent_locality_id ? String(l.parent_locality_id) : null;
        const parentRow = pid ? locById.get(pid) : undefined;
        const parentName = parentRow
          ? String(parentRow.display_name || parentRow.name || '')
          : '';
        const hubName = l.hub_id ? hubNameById.get(String(l.hub_id)) || '' : '';
        const childCount = childCountByParent.get(id) || 0;
        const isL2 = Boolean(pid);
        return {
          value: id,
          label: isL2
            ? `↳ ${name}${parentName ? `, ${parentName}` : ''}`
            : childCount > 0
              ? `${name} (L1 Area — includes ${childCount} sub-localities)`
              : `${name} (L1 Area)`,
          description: [hubName, String(l.slug || '')].filter(Boolean).join(' · '),
          badge: isL2 ? 'L2 Veng' : childCount > 0 ? `L1 · +${childCount}` : 'L1 Area',
        };
      });

      const catRows = (catsRes.data || []) as Array<Record<string, unknown>>;
      const catById = new Map<
        string,
        { id: string; name: string; parent_id: string | null; entity_type: string }
      >();
      for (const c of catRows) {
        catById.set(String(c.id), {
          id: String(c.id),
          name: String(c.display_name || 'Category'),
          parent_id: c.parent_id ? String(c.parent_id) : null,
          entity_type: String(c.entity_type || 'listing'),
        });
      }
      const buildCatPath = (id: string): string => {
        const parts: string[] = [];
        let cursor = catById.get(id);
        let guard = 0;
        while (cursor && guard < 5) {
          parts.unshift(cursor.name);
          cursor = cursor.parent_id ? catById.get(cursor.parent_id) : undefined;
          guard += 1;
        }
        return parts.join(' › ');
      };
      const catOptions: CustomMultiSelectOption[] = catRows.map((c) => {
        const id = String(c.id);
        const path = buildCatPath(id);
        const vertical = String(c.entity_type || 'listing');
        return {
          value: id,
          label: path || String(c.display_name || 'Category'),
          description: `Vertical: ${vertical}`,
          badge: vertical,
        };
      });

      const listingRows = (listingsRes.data || []) as Array<
        Record<string, unknown>
      >;
      const listingTitleById = new Map<string, string>();
      const listingOptions: CustomMultiSelectOption[] = listingRows.map((l) => {
        const id = String(l.id);
        const title = cleanDisplayTitle(l.title, 'Untitled Listing');
        listingTitleById.set(id, title);
        const vertical = String(
          l.listing_vertical || l.category || 'general'
        ).replace(/_/g, ' ');
        const hubLabel = l.hub_id ? hubNameById.get(String(l.hub_id)) || '' : '';
        const locality = l.locality ? String(l.locality) : '';
        const descParts = [vertical, locality, hubLabel].filter(Boolean);
        return {
          value: id,
          label: title,
          description: descParts.join(' · '),
          badge: hubLabel || undefined,
        };
      });

      const prodOptions: CustomMultiSelectOption[] = [];
      for (const p of (prodsRes.data || []) as Array<Record<string, unknown>>) {
        const id = String(p.id);
        const title = cleanDisplayTitle(p.title, 'Untitled Product');
        const parentShop = p.listing_id
          ? listingTitleById.get(String(p.listing_id))
          : undefined;
        const priceNum = Number(p.price ?? 0);
        prodOptions.push({
          value: id,
          label: title,
          description: parentShop ? `Shop: ${parentShop}` : 'Marketplace Product',
          badge: Number.isFinite(priceNum) && priceNum > 0 ? `₹${Math.round(priceNum)}` : 'Product',
        });
      }

      if (menuRes && !menuRes.error && Array.isArray(menuRes.data)) {
        for (const m of menuRes.data as Array<Record<string, unknown>>) {
          const id = String(m.id);
          const title = cleanDisplayTitle(m.name, 'Menu Item');
          const parentRest = m.listing_id
            ? listingTitleById.get(String(m.listing_id))
            : undefined;
          const priceNum = Number(m.base_price_inr ?? 0);
          prodOptions.push({
            value: id,
            label: title,
            description: parentRest
              ? `Kitchen: ${parentRest}`
              : 'Restaurant Menu Item',
            badge:
              Number.isFinite(priceNum) && priceNum > 0
                ? `₹${Math.round(priceNum)}`
                : 'Dish',
          });
        }
      }

      setLoaded({
        hubs: hubOptions,
        localities: localityOptions,
        categories: catOptions,
        listings: listingOptions,
        products: prodOptions,
      });
      setHasFetched(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (value.target_scope !== 'all' && !hasFetched) {
      void loadEntities();
    }
  }, [value.target_scope, hasFetched, loadEntities]);

  const activeConfig = useMemo(() => {
    switch (value.target_scope) {
      case 'hubs':
        return {
          key: 'target_hub_ids' as const,
          values: value.target_hub_ids,
          options: loaded.hubs,
          label: 'Target Service Hubs',
          placeholder: 'Select one or more hubs…',
          searchPlaceholder: 'Search service hubs…',
          emptyMessage: 'No service hubs configured yet',
        };
      case 'localities':
        return {
          key: 'target_locality_ids' as const,
          values: value.target_locality_ids || [],
          options: loaded.localities,
          label: 'Target Localities (L1 Areas & L2 Sub-Localities)',
          placeholder: 'Select one or more L1 Areas or L2 Sub-Localities…',
          searchPlaceholder: 'Search L1 Area or L2 Veng name…',
          emptyMessage: 'No active localities configured yet',
        };
      case 'categories':
        return {
          key: 'target_category_ids' as const,
          values: value.target_category_ids,
          options: loaded.categories,
          label: 'Target Categories (L1–L3)',
          placeholder: 'Select one or more categories…',
          searchPlaceholder: 'Search categories…',
          emptyMessage: 'No active categories created yet',
        };
      case 'listings':
        return {
          key: 'target_listing_ids' as const,
          values: value.target_listing_ids,
          options: loaded.listings,
          label: 'Target Business Listings',
          placeholder: 'Select one or more listings…',
          searchPlaceholder: 'Search listings by name or locality…',
          emptyMessage: 'No listings created yet',
        };
      case 'products':
        return {
          key: 'target_product_ids' as const,
          values: value.target_product_ids,
          options: loaded.products,
          label: 'Target Products & Menu Items',
          placeholder: 'Select one or more products…',
          searchPlaceholder: 'Search products or dishes…',
          emptyMessage: 'No products or menu items created yet',
        };
      default:
        return null;
    }
  }, [value, loaded]);

  // Identify any previously targeted UUIDs whose entity was later deleted
  const orphanedIds = useMemo(() => {
    if (!activeConfig || !hasFetched || loading) return [];
    const liveIds = new Set(activeConfig.options.map((o) => o.value));
    return activeConfig.values.filter((id) => !liveIds.has(id));
  }, [activeConfig, hasFetched, loading]);

  const handleScopeChange = (nextRaw: string) => {
    const nextScope = nextRaw as TargetScope;
    onChange({
      ...value,
      target_scope: nextScope,
    });
  };

  const handleRemoveOrphan = (orphanId: string) => {
    if (!activeConfig) return;
    const nextIds = activeConfig.values.filter((id) => id !== orphanId);
    onChange({
      ...value,
      [activeConfig.key]: nextIds,
    });
  };

  return (
    <div
      className="space-y-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/45 p-3.5"
      data-testid={`${testIdPrefix}-scope-selector`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Target className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
          <span className="text-xs font-bold text-[var(--ps-text)]">
            Entity Targeting
          </span>
        </div>
        {value.target_scope !== 'all' && (
          <button
            type="button"
            disabled={loading || disabled}
            onClick={() => void loadEntities()}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Sync list</span>
          </button>
        )}
      </div>

      <CustomSelect
        label="Target Scope"
        ariaLabel="Target Scope"
        value={value.target_scope}
        onChange={handleScopeChange}
        options={SCOPE_OPTIONS}
        disabled={disabled}
        testId={`${testIdPrefix}-scope-select`}
      />

      {value.target_scope === 'all' ? (
        <p className="text-[11px] text-[var(--ps-text-muted)]">
          This {entityLabel} will apply platform-wide across all service hubs, localities, categories, listings, and products.
        </p>
      ) : activeConfig ? (
        <div className="space-y-2.5">
          {loading ? (
            <div className="dd-shimmer h-11 w-full rounded-xl border border-[var(--ps-border)]" />
          ) : activeConfig.options.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-3 text-xs text-[var(--ps-text-muted)]">
              {activeConfig.emptyMessage}. Create at least one before restricting to this scope, or switch back to{' '}
              <strong className="text-[var(--ps-text)]">All Platform</strong>.
            </div>
          ) : (
            <CustomMultiSelect
              label={activeConfig.label}
              options={activeConfig.options}
              values={activeConfig.values.filter((id) =>
                activeConfig.options.some((o) => o.value === id)
              )}
              onChange={(nextSelected) => {
                // Keep any uncleaned orphans only until explicitly dismissed
                const merged = Array.from(
                  new Set([...nextSelected, ...orphanedIds])
                );
                onChange({
                  ...value,
                  [activeConfig.key]: merged,
                });
              }}
              placeholder={activeConfig.placeholder}
              searchPlaceholder={activeConfig.searchPlaceholder}
              emptyMessage={activeConfig.emptyMessage}
              disabled={disabled}
              testId={`${testIdPrefix}-entities-multiselect`}
            />
          )}

          {/* Graceful fallback chips for deleted entities */}
          {orphanedIds.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/80 p-2.5 dark:border-amber-800/60 dark:bg-amber-950/30">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {orphanedIds.length} previously targeted item
                  {orphanedIds.length === 1 ? ' was' : 's were'} removed from the database
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {orphanedIds.map((oid) => (
                  <span
                    key={oid}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2 py-1 text-[11px] font-semibold text-amber-900 dark:border-amber-700/70 dark:bg-slate-900 dark:text-amber-200"
                  >
                    <span>Removed item</span>
                    <span className="font-mono text-[10px] opacity-70">
                      ({oid.slice(0, 6)}…)
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove deleted target ${oid}`}
                      onClick={() => handleRemoveOrphan(oid)}
                      className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded hover:bg-amber-200/70 dark:hover:bg-amber-900/60 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : null}

      {error && (
        <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </div>
  );
}

const BADGE_TONE_CLASSES: Record<
  ReturnType<typeof formatTargetScopeSummary>['tone'],
  string
> = {
  neutral:
    'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]',
  blue: 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-300',
  purple:
    'border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-800/60 dark:bg-purple-950/40 dark:text-purple-300',
  emerald:
    'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300',
  amber:
    'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300',
};

export function TargetScopeBadge({
  record,
  lookups,
  className = '',
}: {
  record: TargetableRecord | null | undefined;
  lookups?: Partial<TargetingLookupData>;
  className?: string;
}) {
  const summary = formatTargetScopeSummary(record, lookups);
  const Icon =
    summary.scope === 'hubs'
      ? Building2
      : summary.scope === 'localities'
        ? MapPin
        : summary.scope === 'categories'
          ? FolderTree
          : summary.scope === 'listings'
            ? Store
            : summary.scope === 'products'
              ? Package
              : Globe;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${BADGE_TONE_CLASSES[summary.tone]} ${className}`.trim()}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span className="truncate max-w-[160px]">{summary.label}</span>
    </span>
  );
}

export default TargetingScopeSelector;
