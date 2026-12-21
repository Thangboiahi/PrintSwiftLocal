'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Building2,
  Calculator,
  Calendar,
  CheckCircle2,
  Clock,
  FolderTree,
  Globe,
  IndianRupee,
  Loader2,
  MapPin,
  Package,
  Percent,
  RefreshCw,
  Sliders,
  Sparkles,
  Store,
  Tag,
  Ticket,
  Wand2,
  X,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { useModalLock } from '@/hooks/useModalLock';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { CustomSelectModal } from '@/components/ui/CustomSelectModal';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import {
  CustomMultiSelect,
  type CustomMultiSelectOption,
} from '@/components/ui/CustomMultiSelect';
import type { PromoCodeRecord } from '@/lib/config/types';
import {
  buildTargetingDbColumns,
  extractTargetingDraft,
  type TargetScope,
} from '@/lib/targeting/matchTargetScope';

export type PromoEditorSectionId = 'details' | 'targeting_schedule' | 'tester';

export interface PromoServiceGroup {
  groupId: string;
  label: string;
  description: string;
  purposeIds: string[];
}

export const PROMO_SERVICE_GROUPS: PromoServiceGroup[] = [
  {
    groupId: 'pick_n_drop',
    label: 'Pick N Drop',
    description: 'Parcel deliveries and on-demand local errands',
    purposeIds: ['pick_n_drop'],
  },
  {
    groupId: 'vehicle_fleet',
    label: 'Vehicles & Fleet',
    description: 'Charter taxis, hill Boleros, rentals & shared fleet seats',
    purposeIds: ['vehicle_booking', 'vehicle_fleet'],
  },
  {
    groupId: 'shop_orders',
    label: 'Shop Orders',
    description: 'Local retail store & marketplace basket checkouts',
    purposeIds: ['shop_order', 'shop_order_with_delivery'],
  },
  {
    groupId: 'food_restaurants',
    label: 'Food & Restaurants',
    description: 'Restaurant, café, and bakery orders',
    purposeIds: ['restaurant_order', 'restaurant_order_with_delivery'],
  },
  {
    groupId: 'print_orders',
    label: 'Print Orders',
    description: 'Document uploads and print hub jobs',
    purposeIds: ['print_order', 'print_order_with_delivery'],
  },
  {
    groupId: 'turf_venue_bookings',
    label: 'Turf & Venue Bookings',
    description: 'Sports turfs, halls, appointments, and hotel stays',
    purposeIds: ['resource_booking'],
  },
  {
    groupId: 'bus_tickets',
    label: 'Bus Tickets',
    description: 'Inter-city express bus & counter seat bookings',
    purposeIds: ['bus_ticket'],
  },
  {
    groupId: 'property_boosts',
    label: 'Property Boosts',
    description: 'Single-property passes & paid community bulletin posts',
    purposeIds: ['real_estate_boost_30d', 'bulletin_post_pass'],
  },
  {
    groupId: 'partner_subscriptions',
    label: 'Partner Subscriptions',
    description: 'Business subscription plans & add-on packs',
    purposeIds: [
      'bulletin_subscription',
      'print_pro_subscription',
      'booking_pro_subscription',
      'stay_pro_subscription',
      'catalogue_pro_subscription',
      'restaurant_pro_subscription',
      'agent_pro_subscription',
    ],
  },
];

export const ALL_PROMO_PURPOSE_IDS: string[] = PROMO_SERVICE_GROUPS.flatMap(
  (g) => g.purposeIds
);

export function formatPromoServicesPlainEnglish(
  appliesTo: string[] | null | undefined
): string[] {
  const active = new Set((appliesTo || []).map((s) => String(s).trim()));
  if (active.size === 0) return [];
  const matchedLabels: string[] = [];
  for (const grp of PROMO_SERVICE_GROUPS) {
    if (grp.purposeIds.some((id) => active.has(id))) {
      matchedLabels.push(grp.label);
    }
  }
  return matchedLabels;
}

export interface PromoEditorSavePayload {
  id: string | null;
  dbPayload: Record<string, unknown>;
}

export interface PromoCodeEditorModalProps {
  isOpen: boolean;
  promo: PromoCodeRecord | null;
  existingCodes: Array<{ id: string; code: string }>;
  initialSection?: PromoEditorSectionId;
  isSaving?: boolean;
  onClose: () => void;
  onSave: (payload: PromoEditorSavePayload) => Promise<void> | void;
}

interface InternalPromoFormState {
  id: string | null;
  code: string;
  description: string;
  is_active: boolean;
  discount_type: 'flat' | 'percent';
  discount_value: string;
  has_max_discount_cap: boolean;
  max_discount_inr: string;
  has_min_order: boolean;
  min_order_inr: string;
  applies_to: string[];
  target_scope: TargetScope;
  target_hub_ids: string[];
  target_locality_ids: string[];
  target_category_ids: string[];
  target_listing_ids: string[];
  target_product_ids: string[];
  has_usage_limit: boolean;
  max_uses: string;
  used_count: number;
  has_custom_schedule: boolean;
  starts_at: string;
  expires_at: string;
}

interface LoadedTargetEntities {
  hubs: CustomMultiSelectOption[];
  localities: CustomMultiSelectOption[];
  categories: CustomMultiSelectOption[];
  listings: CustomMultiSelectOption[];
  products: CustomMultiSelectOption[];
}

const EMPTY_LOADED_ENTITIES: LoadedTargetEntities = {
  hubs: [],
  localities: [],
  categories: [],
  listings: [],
  products: [],
};

const SECTION_TABS: Array<{
  id: PromoEditorSectionId;
  step: number;
  label: string;
}> = [
  { id: 'details', step: 1, label: 'Offer Details & Minimum Order' },
  { id: 'targeting_schedule', step: 2, label: 'Where It Works & Schedule' },
  { id: 'tester', step: 3, label: 'Live Discount Tester' },
];

const TARGET_SCOPE_OPTIONS: Array<{ value: TargetScope; label: string }> = [
  { value: 'all', label: 'Everywhere (All Hubs)' },
  { value: 'hubs', label: 'Specific Cities / Hubs' },
  { value: 'localities', label: 'Specific Localities / Areas' },
  { value: 'categories', label: 'Specific Categories' },
  { value: 'listings', label: 'Specific Businesses' },
  { value: 'products', label: 'Specific Products / Dishes' },
];

function sanitizePromoCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

function generateSuggestedPromoCode(
  discountType: 'flat' | 'percent',
  discountVal: string
): string {
  const prefixes = ['LAMKA', 'DDOODLE', 'SAVE', 'WELCOME', 'LOCAL'];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
  const num = Math.max(10, Math.round(Number(discountVal) || 50));
  const suffix =
    discountType === 'percent' ? `${Math.min(num, 90)}` : `${num}`;
  return `${prefix}${suffix}`;
}

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDatetimeLocalToIso(localValue: string): string | null {
  if (!localValue.trim()) return null;
  const date = new Date(localValue);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function addDaysToDatetimeLocal(baseLocalOrNow: string, days: number): string {
  const baseDate = baseLocalOrNow.trim()
    ? new Date(baseLocalOrNow)
    : new Date();
  const safeBase = Number.isNaN(baseDate.getTime()) ? new Date() : baseDate;
  const target = new Date(safeBase.getTime() + days * 24 * 60 * 60 * 1000);
  target.setHours(23, 59, 0, 0);
  return toDatetimeLocalValue(target.toISOString());
}

function cleanDisplayTitle(raw: unknown, fallback: string): string {
  const s = String(raw || '')
    .replace(/^\[SAMPLE\]\s*/i, '')
    .trim();
  return s || fallback;
}

function buildInitialFormState(
  promo: PromoCodeRecord | null
): InternalPromoFormState {
  if (!promo) {
    return {
      id: null,
      code: '',
      description: '',
      is_active: true,
      discount_type: 'flat',
      discount_value: '50',
      has_max_discount_cap: false,
      max_discount_inr: '150',
      has_min_order: false,
      min_order_inr: '150',
      applies_to: [
        'pick_n_drop',
        'vehicle_booking',
        'shop_order',
        'shop_order_with_delivery',
        'restaurant_order',
        'restaurant_order_with_delivery',
      ],
      target_scope: 'all',
      target_hub_ids: [],
      target_locality_ids: [],
      target_category_ids: [],
      target_listing_ids: [],
      target_product_ids: [],
      has_usage_limit: false,
      max_uses: '500',
      used_count: 0,
      has_custom_schedule: false,
      starts_at: '',
      expires_at: '',
    };
  }

  const targeting = extractTargetingDraft(promo);
  const minOrderVal = Number(promo.min_order_inr ?? 0);
  const hasMinOrder = Number.isFinite(minOrderVal) && minOrderVal > 0;
  const maxDiscVal =
    promo.max_discount_inr !== null && promo.max_discount_inr !== undefined
      ? Number(promo.max_discount_inr)
      : 0;
  const hasMaxCap =
    promo.discount_type === 'percent' &&
    Number.isFinite(maxDiscVal) &&
    maxDiscVal > 0;
  const maxUsesVal =
    promo.max_uses !== null && promo.max_uses !== undefined
      ? Number(promo.max_uses)
      : 0;
  const hasUsageLimit = Number.isFinite(maxUsesVal) && maxUsesVal > 0;
  const hasSchedule = Boolean(promo.expires_at);

  return {
    id: promo.id,
    code: sanitizePromoCode(promo.code || ''),
    description: promo.description || '',
    is_active: promo.is_active !== false,
    discount_type: promo.discount_type === 'flat' ? 'flat' : 'percent',
    discount_value: String(promo.discount_value ?? 50),
    has_max_discount_cap: hasMaxCap,
    max_discount_inr: hasMaxCap ? String(maxDiscVal) : '150',
    has_min_order: hasMinOrder,
    min_order_inr: hasMinOrder ? String(minOrderVal) : '150',
    applies_to: Array.isArray(promo.applies_to) ? [...promo.applies_to] : [],
    target_scope: targeting.target_scope,
    target_hub_ids: targeting.target_hub_ids,
    target_locality_ids: targeting.target_locality_ids || [],
    target_category_ids: targeting.target_category_ids,
    target_listing_ids: targeting.target_listing_ids,
    target_product_ids: targeting.target_product_ids,
    has_usage_limit: hasUsageLimit,
    max_uses: hasUsageLimit ? String(maxUsesVal) : '500',
    used_count: Number(promo.used_count ?? 0),
    has_custom_schedule: hasSchedule,
    starts_at: toDatetimeLocalValue(promo.starts_at),
    expires_at: toDatetimeLocalValue(promo.expires_at),
  };
}

export function PromoCodeEditorModal({
  isOpen,
  promo,
  existingCodes,
  initialSection = 'details',
  isSaving = false,
  onClose,
  onSave,
}: PromoCodeEditorModalProps) {
  const [activeSection, setActiveSection] =
    useState<PromoEditorSectionId>(initialSection);
  const [draft, setDraft] = useState<InternalPromoFormState>(() =>
    buildInitialFormState(promo)
  );
  const [initialSnapshot, setInitialSnapshot] = useState<string>('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);

  // Sample order amount for Section 3 Live Discount Tester
  const [sampleOrderAmount, setSampleOrderAmount] = useState<string>('250');

  // Target entities loaded when non-'all' target_scope is selected
  const [loadedEntities, setLoadedEntities] = useState<LoadedTargetEntities>(
    EMPTY_LOADED_ENTITIES
  );
  const [loadingEntities, setLoadingEntities] = useState(false);
  const [hasFetchedEntities, setHasFetchedEntities] = useState(false);

  const historyPushedRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      const next = buildInitialFormState(promo);
      setDraft(next);
      setInitialSnapshot(JSON.stringify(next));
      setActiveSection(initialSection);
      setTouched({});
      setSubmitAttempted(false);
      setConfirmDiscardOpen(false);
      setConfirmSaveOpen(false);
      const minVal = next.has_min_order ? Number(next.min_order_inr) || 150 : 0;
      setSampleOrderAmount(String(Math.max(250, minVal + 100)));
    }
  }, [isOpen, promo, initialSection]);

  const loadTargetingEntities = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setLoadedEntities(EMPTY_LOADED_ENTITIES);
      setHasFetchedEntities(true);
      return;
    }
    setLoadingEntities(true);
    try {
      const [hubsRes, locsRes, catsRes, listingsRes, prodsRes, menuRes] =
        await Promise.all([
          supabase
            .from('service_hubs')
            .select('id, name, slug, state')
            .order('name', { ascending: true }),
          supabase
            .from('hub_localities')
            .select(
              'id, hub_id, display_name, slug, parent_locality_id, depth, sort_order, is_active'
            )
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
          description: h.state ? String(h.state) : undefined,
          badge: 'City / Hub',
        };
      });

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
      const parentLocs = locRows.filter((l) => !l.parent_locality_id);
      const childrenByParent = new Map<
        string,
        Array<Record<string, unknown>>
      >();
      for (const l of locRows) {
        const pid = l.parent_locality_id ? String(l.parent_locality_id) : null;
        if (!pid) continue;
        const bucket = childrenByParent.get(pid) || [];
        bucket.push(l);
        childrenByParent.set(pid, bucket);
      }
      const orderedLocRows: Array<Record<string, unknown>> = [];
      const visitedLocs = new Set<string>();
      for (const pLoc of parentLocs) {
        const pId = String(pLoc.id || '');
        orderedLocRows.push(pLoc);
        if (pId) visitedLocs.add(pId);
        for (const cLoc of childrenByParent.get(pId) || []) {
          orderedLocRows.push(cLoc);
          const cId = String(cLoc.id || '');
          if (cId) visitedLocs.add(cId);
        }
      }
      for (const l of locRows) {
        const id = String(l.id || '');
        if (id && !visitedLocs.has(id)) orderedLocRows.push(l);
      }
      const localityOptions: CustomMultiSelectOption[] = orderedLocRows.map(
        (l) => {
          const id = String(l.id || '');
          const name = String(l.display_name || l.name || 'Locality');
          const pid = l.parent_locality_id
            ? String(l.parent_locality_id)
            : null;
          const parentRow = pid ? locById.get(pid) : undefined;
          const parentName = parentRow
            ? String(parentRow.display_name || parentRow.name || '')
            : '';
          const hubName = l.hub_id
            ? hubNameById.get(String(l.hub_id)) || ''
            : '';
          const childCount = childCountByParent.get(id) || 0;
          const isChild = Boolean(pid);
          return {
            value: id,
            label: isChild
              ? `↳ ${name}${parentName ? `, ${parentName}` : ''}`
              : childCount > 0
                ? `${name} (Main Area — includes ${childCount} sub-areas)`
                : `${name} (Main Area)`,
            description: hubName || undefined,
            badge: isChild
              ? 'Sub-Area'
              : childCount > 0
                ? `+${childCount} Sub-Areas`
                : 'Main Area',
          };
        }
      );

      const catRows = (catsRes.data || []) as Array<Record<string, unknown>>;
      const catById = new Map<
        string,
        { id: string; name: string; parent_id: string | null }
      >();
      for (const c of catRows) {
        catById.set(String(c.id), {
          id: String(c.id),
          name: String(c.display_name || 'Category'),
          parent_id: c.parent_id ? String(c.parent_id) : null,
        });
      }
      const buildCatPath = (id: string): string => {
        const parts: string[] = [];
        let cursor = catById.get(id);
        let guard = 0;
        while (cursor && guard < 5) {
          parts.unshift(cursor.name);
          cursor = cursor.parent_id
            ? catById.get(cursor.parent_id)
            : undefined;
          guard += 1;
        }
        return parts.join(' › ');
      };
      const catOptions: CustomMultiSelectOption[] = catRows.map((c) => {
        const id = String(c.id);
        return {
          value: id,
          label: buildCatPath(id) || String(c.display_name || 'Category'),
        };
      });

      const listingRows = (listingsRes.data || []) as Array<
        Record<string, unknown>
      >;
      const listingTitleById = new Map<string, string>();
      const listingOptions: CustomMultiSelectOption[] = listingRows.map(
        (l) => {
          const id = String(l.id);
          const title = cleanDisplayTitle(l.title, 'Business');
          listingTitleById.set(id, title);
          const hubLabel = l.hub_id
            ? hubNameById.get(String(l.hub_id)) || ''
            : '';
          const locality = l.locality ? String(l.locality) : '';
          return {
            value: id,
            label: title,
            description: [locality, hubLabel].filter(Boolean).join(' · '),
            badge: hubLabel || undefined,
          };
        }
      );

      const prodOptions: CustomMultiSelectOption[] = [];
      for (const p of (prodsRes.data || []) as Array<Record<string, unknown>>) {
        const id = String(p.id);
        const title = cleanDisplayTitle(p.title, 'Product');
        const parentShop = p.listing_id
          ? listingTitleById.get(String(p.listing_id))
          : undefined;
        const priceNum = Number(p.price ?? 0);
        prodOptions.push({
          value: id,
          label: title,
          description: parentShop ? `Shop: ${parentShop}` : 'Shop Product',
          badge:
            Number.isFinite(priceNum) && priceNum > 0
              ? `₹${Math.round(priceNum)}`
              : 'Product',
        });
      }

      if (menuRes && !menuRes.error && Array.isArray(menuRes.data)) {
        for (const m of menuRes.data as Array<Record<string, unknown>>) {
          const id = String(m.id);
          const title = cleanDisplayTitle(m.name, 'Dish');
          const parentRest = m.listing_id
            ? listingTitleById.get(String(m.listing_id))
            : undefined;
          const priceNum = Number(m.base_price_inr ?? 0);
          prodOptions.push({
            value: id,
            label: title,
            description: parentRest
              ? `Restaurant: ${parentRest}`
              : 'Menu Dish',
            badge:
              Number.isFinite(priceNum) && priceNum > 0
                ? `₹${Math.round(priceNum)}`
                : 'Dish',
          });
        }
      }

      setLoadedEntities({
        hubs: hubOptions,
        localities: localityOptions,
        categories: catOptions,
        listings: listingOptions,
        products: prodOptions,
      });
      setHasFetchedEntities(true);
    } finally {
      setLoadingEntities(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && draft.target_scope !== 'all' && !hasFetchedEntities) {
      void loadTargetingEntities();
    }
  }, [isOpen, draft.target_scope, hasFetchedEntities, loadTargetingEntities]);

  const isDirty = useMemo(() => {
    if (!isOpen || !initialSnapshot) return false;
    return JSON.stringify(draft) !== initialSnapshot;
  }, [isOpen, draft, initialSnapshot]);

  const requestClose = useCallback(() => {
    if (isSaving) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [isSaving, isDirty, onClose]);

  useModalLock(isOpen, requestClose);

  // Mobile / Android hardware back-button support
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isOpen && !historyPushedRef.current) {
      window.history.pushState({ ddPromoCodeEditorModal: true }, '');
      historyPushedRef.current = true;
    } else if (!isOpen && historyPushedRef.current) {
      historyPushedRef.current = false;
    }

    const onPopState = () => {
      if (isOpen) {
        historyPushedRef.current = false;
        requestClose();
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isOpen, requestClose]);

  // Validation
  const errors = useMemo(() => {
    const errs: Record<string, string> = {};
    const cleanCode = sanitizePromoCode(draft.code);
    if (!cleanCode || cleanCode.length < 3) {
      errs.code = 'Promo code must be at least 3 characters (e.g., LAMKA50).';
    } else if (
      existingCodes.some(
        (item) =>
          item.code.toUpperCase() === cleanCode && item.id !== draft.id
      )
    ) {
      errs.code = `A promo code named "${cleanCode}" already exists.`;
    }

    const discVal = Number(draft.discount_value);
    if (!Number.isFinite(discVal) || discVal <= 0) {
      errs.discount_value = 'Enter a discount amount greater than 0.';
    } else if (draft.discount_type === 'percent' && discVal > 100) {
      errs.discount_value = 'Percentage discount cannot be more than 100%.';
    }

    if (
      draft.discount_type === 'percent' &&
      draft.has_max_discount_cap
    ) {
      const capVal = Number(draft.max_discount_inr);
      if (!Number.isFinite(capVal) || capVal <= 0) {
        errs.max_discount_inr =
          'Enter a maximum discount cap greater than ₹0, or turn off the cap toggle.';
      }
    }

    if (draft.has_min_order) {
      const minVal = Number(draft.min_order_inr);
      if (!Number.isFinite(minVal) || minVal <= 0) {
        errs.min_order_inr =
          'Enter a minimum order amount greater than ₹0, or turn off the minimum order rule.';
      }
    }

    if (draft.applies_to.length === 0) {
      errs.applies_to =
        'Choose at least one service where customers can use this code.';
    }

    if (draft.target_scope === 'hubs' && draft.target_hub_ids.length === 0) {
      errs.targeting = 'Choose at least one city / hub.';
    } else if (
      draft.target_scope === 'localities' &&
      draft.target_locality_ids.length === 0
    ) {
      errs.targeting = 'Choose at least one locality / area.';
    } else if (
      draft.target_scope === 'categories' &&
      draft.target_category_ids.length === 0
    ) {
      errs.targeting = 'Choose at least one category.';
    } else if (
      draft.target_scope === 'listings' &&
      draft.target_listing_ids.length === 0
    ) {
      errs.targeting = 'Choose at least one business.';
    } else if (
      draft.target_scope === 'products' &&
      draft.target_product_ids.length === 0
    ) {
      errs.targeting = 'Choose at least one product or dish.';
    }

    if (draft.has_usage_limit) {
      const maxUsesNum = Number(draft.max_uses);
      if (!Number.isFinite(maxUsesNum) || maxUsesNum < 1) {
        errs.max_uses =
          'Enter a usage limit of at least 1, or turn off the usage limit toggle.';
      }
    }

    if (
      draft.has_custom_schedule &&
      draft.starts_at.trim() &&
      draft.expires_at.trim()
    ) {
      const s = new Date(draft.starts_at).getTime();
      const e = new Date(draft.expires_at).getTime();
      if (!Number.isNaN(s) && !Number.isNaN(e) && e <= s) {
        errs.expires_at = 'The expiry date must be after the start date.';
      }
    }

    return errs;
  }, [draft, existingCodes]);

  const errorList = useMemo(() => Object.values(errors), [errors]);

  const isServiceGroupSelected = (group: PromoServiceGroup): boolean => {
    return group.purposeIds.some((id) => draft.applies_to.includes(id));
  };

  const toggleServiceGroup = (group: PromoServiceGroup) => {
    const currentlySelected = isServiceGroupSelected(group);
    setDraft((prev) => {
      const set = new Set(prev.applies_to);
      if (currentlySelected) {
        for (const id of group.purposeIds) {
          set.delete(id);
        }
      } else {
        for (const id of group.purposeIds) {
          set.add(id);
        }
      }
      return {
        ...prev,
        applies_to: Array.from(set),
      };
    });
    setTouched((t) => ({ ...t, applies_to: true }));
  };

  // Sample order discount calculation for Section 3
  const sampleCalculation = useMemo(() => {
    const orderSubtotal = Math.max(0, Number(sampleOrderAmount) || 0);
    const minRequired = draft.has_min_order
      ? Math.max(0, Number(draft.min_order_inr) || 0)
      : 0;
    const cleanCode = sanitizePromoCode(draft.code) || 'PROMO50';
    const discValue = Math.max(0, Number(draft.discount_value) || 0);
    const maxCap =
      draft.discount_type === 'percent' && draft.has_max_discount_cap
        ? Math.max(0, Number(draft.max_discount_inr) || 0)
        : null;

    if (minRequired > 0 && orderSubtotal < minRequired) {
      const shortfall = Math.max(1, Math.ceil(minRequired - orderSubtotal));
      return {
        qualifies: false,
        orderSubtotal,
        minRequired,
        shortfall,
        discountApplied: 0,
        wasCapped: false,
        maxCap,
        finalTotal: orderSubtotal,
        codeLabel: cleanCode,
      };
    }

    let rawDiscount = 0;
    let wasCapped = false;
    if (draft.discount_type === 'percent') {
      rawDiscount = Math.round((orderSubtotal * discValue) / 100);
      if (maxCap !== null && maxCap > 0 && rawDiscount > maxCap) {
        rawDiscount = maxCap;
        wasCapped = true;
      }
    } else {
      rawDiscount = discValue;
    }

    const discountApplied = Math.min(orderSubtotal, Math.max(0, rawDiscount));
    const finalTotal = Math.max(0, orderSubtotal - discountApplied);

    return {
      qualifies: true,
      orderSubtotal,
      minRequired,
      shortfall: 0,
      discountApplied,
      wasCapped,
      maxCap,
      finalTotal,
      codeLabel: cleanCode,
    };
  }, [
    sampleOrderAmount,
    draft.has_min_order,
    draft.min_order_inr,
    draft.code,
    draft.discount_type,
    draft.discount_value,
    draft.has_max_discount_cap,
    draft.max_discount_inr,
  ]);

  const activeTargetConfig = useMemo(() => {
    switch (draft.target_scope) {
      case 'hubs':
        return {
          key: 'target_hub_ids' as const,
          values: draft.target_hub_ids,
          options: loadedEntities.hubs,
          label: 'Cities / Hubs Where This Code Works',
          placeholder: 'Choose one or more cities / hubs…',
          searchPlaceholder: 'Search cities or hubs…',
          emptyMessage: 'No cities or hubs available yet',
          icon: <Building2 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />,
        };
      case 'localities':
        return {
          key: 'target_locality_ids' as const,
          values: draft.target_locality_ids,
          options: loadedEntities.localities,
          label: 'Localities / Areas Where This Code Works',
          placeholder: 'Choose one or more areas or localities…',
          searchPlaceholder: 'Search area or locality name…',
          emptyMessage: 'No localities available yet',
          helperText:
            'Choosing a Main Area automatically includes all sub-localities inside it.',
          icon: <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)]" />,
        };
      case 'categories':
        return {
          key: 'target_category_ids' as const,
          values: draft.target_category_ids,
          options: loadedEntities.categories,
          label: 'Categories Where This Code Works',
          placeholder: 'Choose one or more categories…',
          searchPlaceholder: 'Search categories…',
          emptyMessage: 'No categories available yet',
          icon: <FolderTree className="h-3.5 w-3.5 text-[var(--ps-accent)]" />,
        };
      case 'listings':
        return {
          key: 'target_listing_ids' as const,
          values: draft.target_listing_ids,
          options: loadedEntities.listings,
          label: 'Businesses Where This Code Works',
          placeholder: 'Choose one or more businesses…',
          searchPlaceholder: 'Search businesses by name or area…',
          emptyMessage: 'No businesses available yet',
          icon: <Store className="h-3.5 w-3.5 text-[var(--ps-accent)]" />,
        };
      case 'products':
        return {
          key: 'target_product_ids' as const,
          values: draft.target_product_ids,
          options: loadedEntities.products,
          label: 'Products or Dishes Where This Code Works',
          placeholder: 'Choose one or more products or dishes…',
          searchPlaceholder: 'Search products or dishes…',
          emptyMessage: 'No products or dishes available yet',
          icon: <Package className="h-3.5 w-3.5 text-[var(--ps-accent)]" />,
        };
      default:
        return null;
    }
  }, [draft, loadedEntities]);

  const handleTriggerSave = () => {
    setSubmitAttempted(true);
    if (errorList.length > 0) {
      if (
        errors.code ||
        errors.discount_value ||
        errors.max_discount_inr ||
        errors.min_order_inr
      ) {
        setActiveSection('details');
      } else {
        setActiveSection('targeting_schedule');
      }
      return;
    }
    setConfirmSaveOpen(true);
  };

  const executeSave = async () => {
    setConfirmSaveOpen(false);
    const cleanCode = sanitizePromoCode(draft.code);
    const targetingColumns = buildTargetingDbColumns(
      {
        target_scope: draft.target_scope,
        target_hub_ids: draft.target_hub_ids,
        target_locality_ids: draft.target_locality_ids,
        target_category_ids: draft.target_category_ids,
        target_listing_ids: draft.target_listing_ids,
        target_product_ids: draft.target_product_ids,
      },
      { includeIsGlobal: true }
    );

    const dbPayload: Record<string, unknown> = {
      code: cleanCode,
      description: draft.description.trim() || null,
      discount_type: draft.discount_type,
      discount_value: Math.round(Number(draft.discount_value) * 100) / 100,
      max_discount_inr:
        draft.discount_type === 'percent' &&
        draft.has_max_discount_cap &&
        draft.max_discount_inr.trim()
          ? Math.max(1, Math.round(Number(draft.max_discount_inr)))
          : null,
      min_order_inr: draft.has_min_order
        ? Math.max(1, Math.round(Number(draft.min_order_inr) || 150))
        : 0,
      applies_to: draft.applies_to,
      max_uses:
        draft.has_usage_limit && draft.max_uses.trim()
          ? Math.max(1, Math.round(Number(draft.max_uses)))
          : null,
      starts_at:
        (draft.has_custom_schedule
          ? fromDatetimeLocalToIso(draft.starts_at)
          : null) || new Date().toISOString(),
      expires_at: draft.has_custom_schedule
        ? fromDatetimeLocalToIso(draft.expires_at)
        : null,
      ...targetingColumns,
      is_active: draft.is_active,
    };

    await onSave({
      id: draft.id,
      dbPayload,
    });
  };

  if (!isOpen) return null;

  const selectedServiceLabels = formatPromoServicesPlainEnglish(
    draft.applies_to
  );
  const discountHeadline =
    draft.discount_type === 'percent'
      ? `${Number(draft.discount_value) || 0}% OFF${
          draft.has_max_discount_cap && Number(draft.max_discount_inr) > 0
            ? ` up to ₹${Number(draft.max_discount_inr).toLocaleString('en-IN')}`
            : ''
        }`
      : `₹${(Number(draft.discount_value) || 0).toLocaleString('en-IN')} OFF`;

  return (
    <>
      <AnimatePresence>
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-2 sm:p-4 overscroll-none"
          role="dialog"
          aria-modal="true"
          aria-label={
            draft.id ? `Edit Promo Code ${draft.code}` : 'Create Promo Code'
          }
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={requestClose}
            onWheel={(e) => e.preventDefault()}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs touch-none"
          />

          {/* Modal Shell (max-w-3xl, sticky header + 3-pill section rail + overscroll-contain body + sticky footer) */}
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: 'spring', stiffness: 360, damping: 30 }}
            className="relative z-10 flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl overscroll-contain"
          >
            {/* Sticky Header */}
            <div className="border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 pt-3.5 pb-3 sm:px-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
                    <Ticket className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 font-mono text-[10px] font-extrabold tracking-wider text-[var(--ps-text)]">
                        {sanitizePromoCode(draft.code) || 'NEW CODE'}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                          draft.is_active
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {draft.is_active ? 'Offer Active' : 'Paused'}
                      </span>
                      <span className="rounded bg-[var(--ps-accent-soft)] px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent)]">
                        {discountHeadline}
                      </span>
                    </div>
                    <h2 className="mt-0.5 truncate text-base font-bold text-[var(--ps-text)]">
                      {draft.id
                        ? `Edit Promo Code — ${draft.code}`
                        : 'Create Promo Code'}
                    </h2>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={requestClose}
                  aria-label="Close modal"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] transition cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* 3-Pill Section Rail */}
              <div
                className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-3"
                role="tablist"
                aria-label="Promo code configuration sections"
              >
                {SECTION_TABS.map((tab) => {
                  const isActive = activeSection === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveSection(tab.id)}
                      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition cursor-pointer ${
                        isActive
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      <span
                        className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-extrabold ${
                          isActive
                            ? 'bg-white/20 text-[var(--ps-accent-fg)]'
                            : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                        }`}
                      >
                        {tab.step}
                      </span>
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5 space-y-4">
              {submitAttempted && errorList.length > 0 ? (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                >
                  <div className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Please fix {errorList.length} issue
                      {errorList.length === 1 ? '' : 's'} before saving:
                    </span>
                  </div>
                  <ul className="mt-1 list-disc pl-5 space-y-0.5">
                    {errorList.map((msg) => (
                      <li key={msg}>{msg}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {/* SECTION 1: OFFER DETAILS & MINIMUM ORDER RULE */}
              {activeSection === 'details' && (
                <div className="space-y-4">
                  {/* Promo Code + Offer Active Switch + Offer Description */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                      <div className="sm:col-span-7">
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <label className="text-xs font-semibold text-[var(--ps-text)]">
                            Promo Code *
                          </label>
                          {!draft.id ? (
                            <button
                              type="button"
                              onClick={() => {
                                const generated = generateSuggestedPromoCode(
                                  draft.discount_type,
                                  draft.discount_value
                                );
                                setDraft((p) => ({ ...p, code: generated }));
                                setTouched((t) => ({ ...t, code: true }));
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                            >
                              <Wand2 className="h-3 w-3" />
                              <span>Generate Code</span>
                            </button>
                          ) : null}
                        </div>
                        <input
                          type="text"
                          value={draft.code}
                          onChange={(e) => {
                            const cleaned = sanitizePromoCode(e.target.value);
                            setDraft((p) => ({ ...p, code: cleaned }));
                            setTouched((t) => ({ ...t, code: true }));
                          }}
                          onBlur={() =>
                            setTouched((t) => ({ ...t, code: true }))
                          }
                          placeholder="e.g. LAMKA50"
                          className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                        />
                        {(touched.code || submitAttempted) && errors.code ? (
                          <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                            {errors.code}
                          </p>
                        ) : (
                          <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                            Uppercase letters &amp; numbers only — spaces are
                            removed automatically.
                          </p>
                        )}
                      </div>

                      <div className="sm:col-span-5 flex flex-col justify-end">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={draft.is_active}
                          aria-label="Promo code active"
                          onClick={() =>
                            setDraft((p) => ({
                              ...p,
                              is_active: !p.is_active,
                            }))
                          }
                          className={`flex h-9 w-full items-center justify-between gap-2 rounded-lg border px-3 text-xs font-bold transition cursor-pointer ${
                            draft.is_active
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          <span>
                            {draft.is_active
                              ? 'Offer Active (Live)'
                              : 'Offer Paused'}
                          </span>
                          <span
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                              draft.is_active
                                ? 'bg-emerald-600'
                                : 'bg-neutral-400 dark:bg-neutral-600'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                                draft.is_active
                                  ? 'translate-x-4.5'
                                  : 'translate-x-0.5'
                              }`}
                            />
                          </span>
                        </button>
                        <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                          Customers can apply this code right now when active.
                        </p>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                        Offer Description (Shown to Customers)
                      </label>
                      <input
                        type="text"
                        value={draft.description}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            description: e.target.value,
                          }))
                        }
                        placeholder="e.g. Flat ₹50 off local deliveries and orders in Lamka"
                        className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                      />
                    </div>
                  </div>

                  {/* Discount Type & Value + Maximum Discount Cap Toggle */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-3">
                    <div className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                      Discount Type &amp; Amount
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                      <div className="sm:col-span-7">
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          How the Discount Is Calculated
                        </label>
                        <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
                          <button
                            type="button"
                            onClick={() =>
                              setDraft((p) => ({
                                ...p,
                                discount_type: 'flat',
                              }))
                            }
                            className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-bold transition cursor-pointer ${
                              draft.discount_type === 'flat'
                                ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                            }`}
                          >
                            <IndianRupee className="h-3.5 w-3.5" />
                            <span>Flat Amount Off (₹)</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDraft((p) => ({
                                ...p,
                                discount_type: 'percent',
                              }))
                            }
                            className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-bold transition cursor-pointer ${
                              draft.discount_type === 'percent'
                                ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                            }`}
                          >
                            <Percent className="h-3.5 w-3.5" />
                            <span>Percentage Off (%)</span>
                          </button>
                        </div>
                      </div>

                      <div className="sm:col-span-5">
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          {draft.discount_type === 'percent'
                            ? 'Percentage Off (%) *'
                            : 'Flat Amount Off (₹) *'}
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={
                            draft.discount_type === 'percent' ? 100 : undefined
                          }
                          value={draft.discount_value}
                          onChange={(e) => {
                            setDraft((p) => ({
                              ...p,
                              discount_value: e.target.value,
                            }));
                            setTouched((t) => ({ ...t, discount_value: true }));
                          }}
                          onBlur={() =>
                            setTouched((t) => ({ ...t, discount_value: true }))
                          }
                          className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs font-bold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                        />
                        {(touched.discount_value || submitAttempted) &&
                        errors.discount_value ? (
                          <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                            {errors.discount_value}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    {/* Maximum Discount Cap Toggle (shown when Percentage Off is selected) */}
                    {draft.discount_type === 'percent' ? (
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[var(--ps-text)]">
                              Limit maximum discount
                            </div>
                            <div className="text-[11px] text-[var(--ps-text-muted)]">
                              Cap how much money a percentage discount can take
                              off large orders.
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={draft.has_max_discount_cap}
                            aria-label="Cap the maximum discount"
                            onClick={() =>
                              setDraft((p) => ({
                                ...p,
                                has_max_discount_cap: !p.has_max_discount_cap,
                                max_discount_inr:
                                  !p.has_max_discount_cap &&
                                  (!p.max_discount_inr ||
                                    Number(p.max_discount_inr) <= 0)
                                    ? '150'
                                    : p.max_discount_inr,
                              }))
                            }
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                              draft.has_max_discount_cap
                                ? 'bg-emerald-600'
                                : 'bg-neutral-400 dark:bg-neutral-600'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                                draft.has_max_discount_cap
                                  ? 'translate-x-4.5'
                                  : 'translate-x-0.5'
                              }`}
                            />
                          </button>
                        </div>

                        {draft.has_max_discount_cap ? (
                          <div className="flex flex-wrap items-center gap-3 pt-1">
                            <label className="text-xs font-semibold text-[var(--ps-text)]">
                              Maximum Discount (₹):
                            </label>
                            <input
                              type="number"
                              min={1}
                              value={draft.max_discount_inr}
                              onChange={(e) => {
                                setDraft((p) => ({
                                  ...p,
                                  max_discount_inr: e.target.value,
                                }));
                                setTouched((t) => ({
                                  ...t,
                                  max_discount_inr: true,
                                }));
                              }}
                              className="h-8 w-32 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 font-mono text-xs font-bold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                            />
                            <span className="text-[11px] text-[var(--ps-text-muted)]">
                              Customers save {Number(draft.discount_value) || 0}
                              % up to ₹
                              {(
                                Number(draft.max_discount_inr) || 0
                              ).toLocaleString('en-IN')}
                              .
                            </span>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                            No cap — full {Number(draft.discount_value) || 0}%
                            discount applies on any order size
                          </span>
                        )}

                        {(touched.max_discount_inr || submitAttempted) &&
                        errors.max_discount_inr ? (
                          <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                            {errors.max_discount_inr}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {/* Minimum Order Value Toggle (Explicit Requirement) */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--ps-text)]">
                          Only apply above a minimum order amount
                        </div>
                        <div className="text-[11px] text-[var(--ps-text-muted)]">
                          Require the customer&apos;s order subtotal to reach a
                          minimum amount before this promo code can be applied.
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.has_min_order}
                        aria-label="Require a minimum order value"
                        onClick={() =>
                          setDraft((p) => {
                            const nextOn = !p.has_min_order;
                            return {
                              ...p,
                              has_min_order: nextOn,
                              min_order_inr:
                                nextOn &&
                                (!p.min_order_inr ||
                                  Number(p.min_order_inr) <= 0)
                                  ? '150'
                                  : p.min_order_inr,
                            };
                          })
                        }
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                          draft.has_min_order
                            ? 'bg-emerald-600'
                            : 'bg-neutral-400 dark:bg-neutral-600'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            draft.has_min_order
                              ? 'translate-x-4.5'
                              : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>

                    {draft.has_min_order ? (
                      <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2">
                        <div className="flex flex-wrap items-center gap-3">
                          <label className="text-xs font-semibold text-[var(--ps-text)]">
                            Minimum Order Amount (₹) *
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={draft.min_order_inr}
                            onChange={(e) => {
                              setDraft((p) => ({
                                ...p,
                                min_order_inr: e.target.value,
                              }));
                              setTouched((t) => ({
                                ...t,
                                min_order_inr: true,
                              }));
                            }}
                            onBlur={() =>
                              setTouched((t) => ({ ...t, min_order_inr: true }))
                            }
                            className="h-8 w-36 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 font-mono text-xs font-bold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                          />
                        </div>
                        <p className="text-[11px] font-medium text-[var(--ps-text-muted)]">
                          Customers can use this code only when their order
                          subtotal is at least ₹
                          {(Number(draft.min_order_inr) || 0).toLocaleString(
                            'en-IN'
                          )}
                          .
                        </p>
                        {(touched.min_order_inr || submitAttempted) &&
                        errors.min_order_inr ? (
                          <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                            {errors.min_order_inr}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <div>
                        <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            Applies to any order amount (₹0 minimum)
                          </span>
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* SECTION 2: WHERE IT WORKS, USAGE LIMITS & SCHEDULE */}
              {activeSection === 'targeting_schedule' && (
                <div className="space-y-4">
                  {/* Valid On These Services */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                          Valid On These Services ({selectedServiceLabels.length}{' '}
                          of {PROMO_SERVICE_GROUPS.length}) *
                        </div>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Choose which types of orders or bookings can use this
                          promo code.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setDraft((p) => ({
                              ...p,
                              applies_to: [...ALL_PROMO_PURPOSE_IDS],
                            }));
                            setTouched((t) => ({ ...t, applies_to: true }));
                          }}
                          className="h-7 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-accent)] hover:border-[var(--ps-accent)] cursor-pointer"
                        >
                          Select All
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDraft((p) => ({
                              ...p,
                              applies_to: [],
                            }));
                            setTouched((t) => ({ ...t, applies_to: true }));
                          }}
                          className="h-7 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {PROMO_SERVICE_GROUPS.map((group) => {
                        const selected = isServiceGroupSelected(group);
                        return (
                          <button
                            key={group.groupId}
                            type="button"
                            role="switch"
                            aria-checked={selected}
                            onClick={() => toggleServiceGroup(group)}
                            className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                              selected
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent-soft)]/50 text-[var(--ps-text)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[var(--ps-text)]">
                                {group.label}
                              </div>
                              <div className="truncate text-[10px] text-[var(--ps-text-muted)]">
                                {group.description}
                              </div>
                            </div>
                            <span
                              className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-[11px] font-extrabold ${
                                selected
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-transparent'
                              }`}
                            >
                              ✓
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {(touched.applies_to || submitAttempted) &&
                    errors.applies_to ? (
                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        {errors.applies_to}
                      </p>
                    ) : null}
                  </div>

                  {/* Area & Item Targeting */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                          Where This Code Works
                        </div>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Allow this code everywhere or limit it to specific
                          cities, areas, categories, businesses, or items.
                        </p>
                      </div>
                      {draft.target_scope !== 'all' ? (
                        <button
                          type="button"
                          onClick={() => void loadTargetingEntities()}
                          disabled={loadingEntities}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${
                              loadingEntities ? 'animate-spin' : ''
                            }`}
                          />
                          <span>Refresh List</span>
                        </button>
                      ) : null}
                    </div>

                    <CustomSelectModal
                      label="Area or Item Restriction"
                      value={draft.target_scope}
                      onChange={(nextVal) => {
                        setDraft((p) => ({
                          ...p,
                          target_scope: (nextVal as TargetScope) || 'all',
                        }));
                        setTouched((t) => ({ ...t, targeting: true }));
                      }}
                      options={TARGET_SCOPE_OPTIONS}
                      placeholder="Choose where this code works"
                    />

                    {draft.target_scope === 'all' ? (
                      <div className="flex items-center gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-xs text-[var(--ps-text-muted)]">
                        <Globe className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                        <span>
                          Valid across every city, locality, business, and item
                          on the platform.
                        </span>
                      </div>
                    ) : activeTargetConfig ? (
                      <div className="space-y-2">
                        {loadingEntities ? (
                          <div className="dd-shimmer h-10 w-full rounded-xl border border-[var(--ps-border)]" />
                        ) : (
                          <CustomMultiSelect
                            label={activeTargetConfig.label}
                            options={activeTargetConfig.options}
                            values={activeTargetConfig.values}
                            onChange={(nextSelected) => {
                              setDraft((p) => ({
                                ...p,
                                [activeTargetConfig.key]: nextSelected,
                              }));
                              setTouched((t) => ({ ...t, targeting: true }));
                            }}
                            placeholder={activeTargetConfig.placeholder}
                            searchPlaceholder={
                              activeTargetConfig.searchPlaceholder
                            }
                            emptyMessage={activeTargetConfig.emptyMessage}
                          />
                        )}
                        {activeTargetConfig.helperText ? (
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            {activeTargetConfig.helperText}
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    {(touched.targeting || submitAttempted) &&
                    errors.targeting ? (
                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        {errors.targeting}
                      </p>
                    ) : null}
                  </div>

                  {/* Usage Limit Toggle */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--ps-text)]">
                          Limit total uses
                        </div>
                        <div className="text-[11px] text-[var(--ps-text-muted)]">
                          Set a cap on how many times this code can be redeemed
                          across all customers.
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.has_usage_limit}
                        aria-label="Limit total redemptions"
                        onClick={() =>
                          setDraft((p) => ({
                            ...p,
                            has_usage_limit: !p.has_usage_limit,
                            max_uses:
                              !p.has_usage_limit &&
                              (!p.max_uses || Number(p.max_uses) < 1)
                                ? '500'
                                : p.max_uses,
                          }))
                        }
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                          draft.has_usage_limit
                            ? 'bg-emerald-600'
                            : 'bg-neutral-400 dark:bg-neutral-600'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            draft.has_usage_limit
                              ? 'translate-x-4.5'
                              : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>

                    {draft.has_usage_limit ? (
                      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                        <label className="text-xs font-semibold text-[var(--ps-text)]">
                          Maximum Total Redemptions *
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={draft.max_uses}
                          onChange={(e) => {
                            setDraft((p) => ({
                              ...p,
                              max_uses: e.target.value,
                            }));
                            setTouched((t) => ({ ...t, max_uses: true }));
                          }}
                          className="h-8 w-32 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 font-mono text-xs font-bold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                        />
                        {draft.id ? (
                          <span className="rounded-md bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                            Used so far: {draft.used_count} /{' '}
                            {Number(draft.max_uses) || 0}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                        Unlimited uses
                        {draft.id ? ` (${draft.used_count} used so far)` : ''}
                      </span>
                    )}

                    {(touched.max_uses || submitAttempted) && errors.max_uses ? (
                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        {errors.max_uses}
                      </p>
                    ) : null}
                  </div>

                  {/* Offer Schedule (ZERO Native Date/Time Inputs) */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--ps-text)]">
                          Set start &amp; expiry dates
                        </div>
                        <div className="text-[11px] text-[var(--ps-text-muted)]">
                          Schedule when this promo code starts and automatically
                          expires.
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.has_custom_schedule}
                        aria-label="Set start and expiry dates"
                        onClick={() =>
                          setDraft((p) => {
                            const nextOn = !p.has_custom_schedule;
                            const nowLocal = toDatetimeLocalValue(
                              new Date().toISOString()
                            );
                            return {
                              ...p,
                              has_custom_schedule: nextOn,
                              starts_at:
                                nextOn && !p.starts_at ? nowLocal : p.starts_at,
                              expires_at:
                                nextOn && !p.expires_at
                                  ? addDaysToDatetimeLocal(nowLocal, 30)
                                  : p.expires_at,
                            };
                          })
                        }
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                          draft.has_custom_schedule
                            ? 'bg-emerald-600'
                            : 'bg-neutral-400 dark:bg-neutral-600'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            draft.has_custom_schedule
                              ? 'translate-x-4.5'
                              : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>

                    {draft.has_custom_schedule ? (
                      <div className="space-y-3 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                        {/* Quick Duration Preset Pills */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                            Quick presets:
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const nowLocal = toDatetimeLocalValue(
                                new Date().toISOString()
                              );
                              setDraft((p) => ({ ...p, starts_at: nowLocal }));
                            }}
                            className="h-7 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                          >
                            Starts Now
                          </button>
                          {[7, 15, 30, 60].map((days) => (
                            <button
                              key={days}
                              type="button"
                              onClick={() => {
                                const startBase =
                                  draft.starts_at ||
                                  toDatetimeLocalValue(
                                    new Date().toISOString()
                                  );
                                setDraft((p) => ({
                                  ...p,
                                  starts_at: startBase,
                                  expires_at: addDaysToDatetimeLocal(
                                    startBase,
                                    days
                                  ),
                                }));
                                setTouched((t) => ({ ...t, expires_at: true }));
                              }}
                              className="h-7 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                            >
                              + {days} Days
                            </button>
                          ))}
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                              Start Date &amp; Time
                            </label>
                            <CustomDateTimeInput
                              mode="datetime"
                              value={draft.starts_at}
                              onChange={(nextVal) =>
                                setDraft((p) => ({ ...p, starts_at: nextVal }))
                              }
                              placeholder="Starts immediately"
                              hideLabel
                              label="Start Date & Time"
                            />
                          </div>

                          <div>
                            <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                              Expiry Date &amp; Time
                            </label>
                            <CustomDateTimeInput
                              mode="datetime"
                              value={draft.expires_at}
                              onChange={(nextVal) => {
                                setDraft((p) => ({
                                  ...p,
                                  expires_at: nextVal,
                                }));
                                setTouched((t) => ({ ...t, expires_at: true }));
                              }}
                              placeholder="No expiry date"
                              hideLabel
                              label="Expiry Date & Time"
                            />
                          </div>
                        </div>

                        {(touched.expires_at || submitAttempted) &&
                        errors.expires_at ? (
                          <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                            {errors.expires_at}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                        <Clock className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                        <span>
                          Starts immediately and stays valid until you pause or
                          delete it
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* SECTION 3: LIVE DISCOUNT TESTER & CHECKOUT PREVIEW */}
              {activeSection === 'tester' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                    {/* Left: Test With a Sample Order */}
                    <div className="md:col-span-6 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-3">
                      <div className="flex items-center gap-2">
                        <Calculator className="h-4 w-4 text-[var(--ps-accent)]" />
                        <span className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                          Test With a Sample Order
                        </span>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[var(--ps-text)]">
                          Sample Customer Order Amount (₹)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={sampleOrderAmount}
                          onChange={(e) => setSampleOrderAmount(e.target.value)}
                          className="h-9 w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs font-bold text-[var(--ps-text)] outline-none focus:border-[var(--ps-accent)]"
                        />
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {[100, 250, 500, 1000, 2500].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() =>
                                setSampleOrderAmount(String(preset))
                              }
                              className={`h-7 rounded-md border px-2.5 font-mono text-[11px] font-bold transition cursor-pointer ${
                                Number(sampleOrderAmount) === preset
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              ₹{preset.toLocaleString('en-IN')}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Qualification Status Card */}
                      {sampleCalculation.qualifies ? (
                        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 space-y-1">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                            <span>
                              Code {sampleCalculation.codeLabel} Applies!
                            </span>
                          </div>
                          <p className="text-[11px] text-emerald-800 dark:text-emerald-200">
                            Customer saves{' '}
                            <strong>
                              ₹
                              {sampleCalculation.discountApplied.toLocaleString(
                                'en-IN'
                              )}
                            </strong>
                            {sampleCalculation.wasCapped &&
                            sampleCalculation.maxCap
                              ? ` (capped at ₹${sampleCalculation.maxCap.toLocaleString('en-IN')})`
                              : ''}
                            .
                          </p>
                        </div>
                      ) : (
                        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-1">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                            <AlertTriangle className="h-4 w-4 shrink-0" />
                            <span>Blocked by Minimum Order Rule</span>
                          </div>
                          <p className="text-[11px] font-medium text-amber-900 dark:text-amber-200">
                            &ldquo;Add ₹
                            {sampleCalculation.shortfall.toLocaleString(
                              'en-IN'
                            )}{' '}
                            more to unlock {sampleCalculation.codeLabel}&rdquo;
                            (Requires at least ₹
                            {sampleCalculation.minRequired.toLocaleString(
                              'en-IN'
                            )}
                            ).
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Right: Live Checkout Bill & Customer Offer Card Preview */}
                    <div className="md:col-span-6 space-y-3">
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3.5 space-y-2.5">
                        <div className="text-xs font-bold uppercase tracking-wider text-[var(--ps-text)]">
                          Simulated Customer Bill
                        </div>

                        <div className="space-y-1.5 text-xs">
                          <div className="flex items-center justify-between text-[var(--ps-text-muted)]">
                            <span>Order Subtotal</span>
                            <span className="font-mono font-semibold text-[var(--ps-text)]">
                              ₹
                              {sampleCalculation.orderSubtotal.toLocaleString(
                                'en-IN'
                              )}
                            </span>
                          </div>

                          <div className="flex items-center justify-between">
                            <span className="text-[var(--ps-text-muted)]">
                              Promo Discount ({sampleCalculation.codeLabel})
                            </span>
                            <span
                              className={`font-mono font-bold ${
                                sampleCalculation.discountApplied > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-[var(--ps-text-muted)]'
                              }`}
                            >
                              -₹
                              {sampleCalculation.discountApplied.toLocaleString(
                                'en-IN'
                              )}
                              {sampleCalculation.wasCapped &&
                              sampleCalculation.maxCap
                                ? ` (capped at ₹${sampleCalculation.maxCap.toLocaleString('en-IN')})`
                                : ''}
                            </span>
                          </div>

                          <div className="flex items-center justify-between border-t border-[var(--ps-border)] pt-2">
                            <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text)]">
                              Final Customer Total
                            </span>
                            <span className="font-mono text-lg font-extrabold text-[var(--ps-accent)]">
                              ₹
                              {sampleCalculation.finalTotal.toLocaleString(
                                'en-IN'
                              )}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Customer Offer Card Preview */}
                      <div className="rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)]/35 p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-accent)]">
                            Customer Offer Card Preview
                          </span>
                          <span className="rounded bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                            {draft.has_min_order
                              ? `Min order ₹${(Number(draft.min_order_inr) || 0).toLocaleString('en-IN')}`
                              : 'No minimum order'}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-md border border-dashed border-[var(--ps-accent)] bg-[var(--ps-bg)] px-2 py-0.5 font-mono text-xs font-extrabold tracking-wider text-[var(--ps-text)]">
                                {sampleCalculation.codeLabel}
                              </span>
                              <span className="rounded-md bg-[var(--ps-accent)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--ps-accent-fg)]">
                                {discountHeadline}
                              </span>
                            </div>
                            <p className="text-xs text-[var(--ps-text-muted)] line-clamp-2">
                              {draft.description.trim() ||
                                `Save ${discountHeadline} on ${
                                  selectedServiceLabels.slice(0, 2).join(', ') ||
                                  'eligible orders'
                                }.`}
                            </p>
                          </div>
                          <span className="shrink-0 rounded-lg bg-[var(--ps-accent-soft)] px-2.5 py-1 text-[11px] font-extrabold text-[var(--ps-accent)]">
                            Apply
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Sticky Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 sm:px-5">
              <div className="flex items-center gap-2 text-xs text-[var(--ps-text-muted)]">
                <Sliders className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>
                  {draft.has_min_order
                    ? `Min order ₹${(Number(draft.min_order_inr) || 0).toLocaleString('en-IN')}`
                    : 'No minimum order'}{' '}
                  · {selectedServiceLabels.length} service
                  {selectedServiceLabels.length === 1 ? '' : 's'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={requestClose}
                  disabled={isSaving}
                  className="inline-flex h-8 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleTriggerSave}
                  disabled={isSaving}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-90 transition disabled:opacity-50 cursor-pointer"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Saving…</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>
                        {draft.id ? 'Save Promo Code' : 'Create Promo Code'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      </AnimatePresence>

      {/* Unsaved Changes Discard Guard */}
      <ConfirmDialog
        isOpen={confirmDiscardOpen}
        title="Discard Unsaved Promo Code Changes?"
        description="You have unsaved edits to this promo code. Closing now will discard your changes."
        confirmLabel="Discard Changes"
        cancelLabel="Keep Editing"
        variant="danger"
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />

      {/* Save Confirmation Dialog */}
      <ConfirmDialog
        isOpen={confirmSaveOpen}
        title={
          draft.id
            ? `Save Changes to "${sanitizePromoCode(draft.code)}"?`
            : `Create Promo Code "${sanitizePromoCode(draft.code)}"?`
        }
        description={`${sanitizePromoCode(draft.code)} gives ${discountHeadline} (${
          draft.has_min_order
            ? `on orders of ₹${(Number(draft.min_order_inr) || 0).toLocaleString('en-IN')} or more`
            : 'with no minimum order amount'
        }) across ${selectedServiceLabels.join(', ') || 'selected services'}.`}
        confirmLabel={draft.id ? 'Save Promo Code' : 'Create Promo Code'}
        cancelLabel="Review Again"
        variant="info"
        loading={isSaving}
        onConfirm={() => void executeSave()}
        onCancel={() => setConfirmSaveOpen(false)}
      />
    </>
  );
}

export default PromoCodeEditorModal;
