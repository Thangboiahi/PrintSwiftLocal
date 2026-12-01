'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Globe, Link2, Package, Store } from 'lucide-react';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import type { LinkedEntityDestinationType } from '@/lib/config/types';
import { ROUTE_PARAM_REGISTRY } from '@/lib/navigation/routeParamRegistry';
import { supabase } from '@/lib/supabase/client';

export interface StructuredDestinationValue {
  linkedEntityType: LinkedEntityDestinationType;
  linkedListingId: string | null;
  linkedProductId: string | null;
  targetUrl: string;
}

interface LiveListingChoice {
  id: string;
  name: string;
  category: string | null;
  address: string | null;
  vertical: string | null;
}

interface LiveProductChoice {
  id: string;
  name: string;
  category: string | null;
  price_inr: number | null;
  listing_id: string | null;
  listing_name?: string | null;
}

export interface StructuredDestinationLinkerProps {
  value: StructuredDestinationValue;
  onChange: (next: StructuredDestinationValue) => void;
  label?: string;
  required?: boolean;
  error?: string;
  onBlur?: () => void;
  compact?: boolean;
}

const DESTINATION_TYPE_OPTIONS: CustomSelectOption[] = [
  {
    value: 'route',
    label: 'App Route',
    description: 'Internal DD oodle page (/explore, /marketplace, /bookings, /pricing…)',
  },
  {
    value: 'listing',
    label: 'Specific Listing',
    description: 'Link directly to a verified business, hotel, turf, or property storefront',
  },
  {
    value: 'product',
    label: 'Specific Product / Menu Item',
    description: 'Link directly to a live marketplace product or dish',
  },
  {
    value: 'external',
    label: 'External URL',
    description: 'Validated https:// destination outside DD oodle',
  },
];

const CANONICAL_APP_ROUTE_OPTIONS: CustomSelectOption[] = [
  ...ROUTE_PARAM_REGISTRY.map((spec) => ({
    value: spec.basePath,
    label: spec.label,
    description: spec.basePath,
  })),
  {
    value: '/pricing',
    label: 'Subscription Plans & Pricing (/pricing)',
    description: '/pricing',
  },
  {
    value: '/explore?vertical=real_estate',
    label: 'Real Estate & Plots (/explore?vertical=real_estate)',
    description: '/explore?vertical=real_estate',
  },
  {
    value: '/explore?vertical=print_digital',
    label: 'Print & Digital Hubs (/explore?vertical=print_digital)',
    description: '/explore?vertical=print_digital',
  },
  {
    value: '/explore?vertical=restaurant_food',
    label: 'Food & Cafes (/explore?vertical=restaurant_food)',
    description: '/explore?vertical=restaurant_food',
  },
];

export function inferDestinationTypeFromRow(row: {
  linked_entity_type?: string | null;
  linked_listing_id?: string | null;
  linked_product_id?: string | null;
  target_url?: string | null;
  cta_url?: string | null;
}): LinkedEntityDestinationType {
  const rawType = String(row.linked_entity_type || '').trim();
  if (
    rawType === 'route' ||
    rawType === 'listing' ||
    rawType === 'product' ||
    rawType === 'bulletin' ||
    rawType === 'external'
  ) {
    return rawType;
  }
  if (row.linked_product_id) return 'product';
  if (row.linked_listing_id) return 'listing';
  const url = String(row.target_url || row.cta_url || '').trim();
  if (/^https?:\/\//i.test(url)) return 'external';
  if (url.startsWith('/listing/')) return 'listing';
  return 'route';
}

export function StructuredDestinationLinker({
  value,
  onChange,
  label = 'Link Destination',
  required = false,
  error,
  onBlur,
}: StructuredDestinationLinkerProps) {
  const [listings, setListings] = useState<LiveListingChoice[]>([]);
  const [products, setProducts] = useState<LiveProductChoice[]>([]);
  const [loadedEntities, setLoadedEntities] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function fetchEntities() {
      const [listRes, prodRes] = await Promise.all([
        supabase
          .from('listings')
          .select('id, title, category, address, listing_vertical')
          .eq('status', 'published')
          .eq('lifecycle_status', 'active')
          .order('title', { ascending: true })
          .limit(300),
        supabase
          .from('marketplace_products')
          .select('id, title, category, price, listing_id')
          .eq('is_active', true)
          .eq('is_published', true)
          .eq('in_stock', true)
          .order('title', { ascending: true })
          .limit(300),
      ]);

      if (cancelled) return;

      const listingRows: LiveListingChoice[] = Array.isArray(listRes.data)
        ? listRes.data.map((r) => ({
            id: String(r.id),
            name: String(r.title || 'Untitled Listing'),
            category: r.category ? String(r.category) : null,
            address: r.address ? String(r.address) : null,
            vertical: r.listing_vertical ? String(r.listing_vertical) : null,
          }))
        : [];

      const listingNameById = new Map(listingRows.map((l) => [l.id, l.name]));

      const productRows: LiveProductChoice[] = Array.isArray(prodRes.data)
        ? prodRes.data.map((p) => {
            const lid = p.listing_id ? String(p.listing_id) : null;
            return {
              id: String(p.id),
              name: String(p.title || 'Untitled Product'),
              category: p.category ? String(p.category) : null,
              price_inr:
                typeof p.price === 'number' ? p.price : Number(p.price ?? 0),
              listing_id: lid,
              listing_name: lid ? listingNameById.get(lid) || null : null,
            };
          })
        : [];

      setListings(listingRows);
      setProducts(productRows);
      setLoadedEntities(true);
    }

    void fetchEntities();
    return () => {
      cancelled = true;
    };
  }, []);

  const listingOptions = useMemo<CustomSelectOption[]>(
    () =>
      listings.map((item) => ({
        value: item.id,
        label: item.name,
        description:
          [
            item.vertical ? item.vertical.replace(/_/g, ' ') : null,
            item.category,
            item.address,
          ]
            .filter(Boolean)
            .join(' · ') || `/listing/${item.id}`,
      })),
    [listings]
  );

  const productOptions = useMemo<CustomSelectOption[]>(
    () =>
      products.map((item) => ({
        value: item.id,
        label: item.name,
        description: [
          item.listing_name ? `Store: ${item.listing_name}` : null,
          item.category,
          item.price_inr != null ? `₹${item.price_inr}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      })),
    [products]
  );

  const handleTypeChange = (nextTypeRaw: string) => {
    const nextType = nextTypeRaw as LinkedEntityDestinationType;
    if (nextType === 'route') {
      const nextUrl =
        value.targetUrl.startsWith('/') && !value.targetUrl.startsWith('/listing/')
          ? value.targetUrl
          : '/explore';
      onChange({
        linkedEntityType: 'route',
        linkedListingId: null,
        linkedProductId: null,
        targetUrl: nextUrl,
      });
    } else if (nextType === 'listing') {
      const firstId = value.linkedListingId || listings[0]?.id || null;
      onChange({
        linkedEntityType: 'listing',
        linkedListingId: firstId,
        linkedProductId: null,
        targetUrl: firstId ? `/listing/${firstId}` : '/explore',
      });
    } else if (nextType === 'product') {
      const chosen =
        products.find((p) => p.id === value.linkedProductId) || products[0] || null;
      const canonicalUrl = chosen
        ? chosen.listing_id
          ? `/listing/${chosen.listing_id}?product=${chosen.id}`
          : `/marketplace?q=${encodeURIComponent(chosen.name)}`
        : '/marketplace';
      onChange({
        linkedEntityType: 'product',
        linkedListingId: chosen?.listing_id ?? null,
        linkedProductId: chosen?.id ?? null,
        targetUrl: canonicalUrl,
      });
    } else {
      onChange({
        linkedEntityType: 'external',
        linkedListingId: null,
        linkedProductId: null,
        targetUrl: /^https:\/\//i.test(value.targetUrl) ? value.targetUrl : 'https://',
      });
    }
  };

  const selectedRouteOption = useMemo(() => {
    const clean = value.targetUrl.trim();
    const matched = CANONICAL_APP_ROUTE_OPTIONS.find((opt) => opt.value === clean);
    return matched ? matched.value : CANONICAL_APP_ROUTE_OPTIONS[0].value;
  }, [value.targetUrl]);

  return (
    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50 p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--ps-text)]">
          <Link2 className="h-3.5 w-3.5 text-[var(--ps-accent)]" aria-hidden="true" />
          <span>
            {label}
            {required ? ' *' : ''}
          </span>
        </span>
        {value.targetUrl && (
          <span className="max-w-[260px] truncate rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--ps-text-muted)]">
            {value.targetUrl}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div className="sm:col-span-5">
          <label className="mb-1 block text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
            Destination Type
          </label>
          <CustomSelectModal
            label="Link Destination Type"
            hideLabel
            value={value.linkedEntityType || 'route'}
            onChange={handleTypeChange}
            options={DESTINATION_TYPE_OPTIONS}
          />
        </div>

        <div className="sm:col-span-7">
          {value.linkedEntityType === 'listing' ? (
            <div>
              <label className="mb-1 flex items-center gap-1 text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                <Store className="h-3 w-3 text-[var(--ps-accent)]" />
                <span>Select Live Listing Storefront</span>
              </label>
              <CustomSelectModal
                label="Select Live Listing"
                hideLabel
                value={value.linkedListingId || ''}
                onChange={(listingId) => {
                  onChange({
                    linkedEntityType: 'listing',
                    linkedListingId: listingId || null,
                    linkedProductId: null,
                    targetUrl: listingId ? `/listing/${listingId}` : '/explore',
                  });
                }}
                options={listingOptions}
                placeholder={
                  loadedEntities ? 'Select verified listing…' : 'Loading listings…'
                }
              />
            </div>
          ) : value.linkedEntityType === 'product' ? (
            <div>
              <label className="mb-1 flex items-center gap-1 text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                <Package className="h-3 w-3 text-[var(--ps-accent)]" />
                <span>Select Live Product / Menu Item</span>
              </label>
              <CustomSelectModal
                label="Select Live Product or Menu Item"
                hideLabel
                value={value.linkedProductId || ''}
                onChange={(productId) => {
                  const found = products.find((p) => p.id === productId);
                  const nextUrl = found
                    ? found.listing_id
                      ? `/listing/${found.listing_id}?product=${found.id}`
                      : `/marketplace?q=${encodeURIComponent(found.name)}`
                    : '/marketplace';
                  onChange({
                    linkedEntityType: 'product',
                    linkedListingId: found?.listing_id ?? null,
                    linkedProductId: productId || null,
                    targetUrl: nextUrl,
                  });
                }}
                options={productOptions}
                placeholder={
                  loadedEntities ? 'Select live product…' : 'Loading products…'
                }
              />
            </div>
          ) : value.linkedEntityType === 'external' ? (
            <div>
              <label className="mb-1 flex items-center gap-1 text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                <Globe className="h-3 w-3 text-[var(--ps-accent)]" />
                <span>External HTTPS URL</span>
              </label>
              <input
                type="url"
                value={value.targetUrl}
                onBlur={onBlur}
                onChange={(e) =>
                  onChange({
                    linkedEntityType: 'external',
                    linkedListingId: null,
                    linkedProductId: null,
                    targetUrl: e.target.value,
                  })
                }
                placeholder="https://example.com/offer"
                className={`min-h-[44px] w-full rounded-xl border bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)] focus:outline-none ${
                  error
                    ? 'border-rose-500'
                    : 'border-[var(--ps-border)] focus:border-[var(--ps-accent)]'
                }`}
              />
            </div>
          ) : (
            <div className="space-y-2">
              <div>
                <label className="mb-1 flex items-center gap-1 text-[10.5px] font-semibold text-[var(--ps-text-muted)]">
                  <ExternalLink className="h-3 w-3 text-[var(--ps-accent)]" />
                  <span>App Route</span>
                </label>
                <CustomSelectModal
                  label="Select App Route"
                  hideLabel
                  value={selectedRouteOption}
                  onChange={(routePath) =>
                    onChange({
                      linkedEntityType: 'route',
                      linkedListingId: null,
                      linkedProductId: null,
                      targetUrl: routePath,
                    })
                  }
                  options={CANONICAL_APP_ROUTE_OPTIONS}
                />
              </div>
              <input
                type="text"
                value={value.targetUrl}
                onBlur={onBlur}
                onChange={(e) =>
                  onChange({
                    linkedEntityType: 'route',
                    linkedListingId: null,
                    linkedProductId: null,
                    targetUrl: e.target.value,
                  })
                }
                placeholder="/explore?vertical=shop_catalogue"
                className="min-h-[40px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-[11px] text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
            </div>
          )}
        </div>
      </div>

      {error && (
        <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </div>
  );
}

export default StructuredDestinationLinker;
