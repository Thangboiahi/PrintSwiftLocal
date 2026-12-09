import type { LucideIcon } from 'lucide-react';
import {
  BedDouble,
  Briefcase,
  Building2,
  Bus,
  CalendarDays,
  Church,
  GraduationCap,
  HeartPulse,
  Home,
  Landmark,
  Printer,
  ShieldAlert,
  ShoppingBag,
  Trophy,
  UtensilsCrossed,
  Zap,
} from 'lucide-react';
import type { NestedCategoryNode } from '@/lib/config/types';
import { getIconByKey } from '@/lib/icons/registry';
import {
  CANONICAL_SYSTEM_ROOT_META_BY_KEY,
  resolveEffectiveCategoryAccentColor,
  resolveEffectiveCategoryIconKey,
} from '@/lib/taxonomy/categories';
import type { Listing } from '@/lib/types';
import {
  CANONICAL_CIVIC_DEPARTMENT_META,
  resolveCanonicalCivicDepartmentKey,
  type CanonicalCivicDepartmentKey,
} from '@/lib/verticals/types';

export interface CivicDepartmentPinTheme {
  key: CanonicalCivicDepartmentKey;
  label: string;
  shortLabel: string;
  iconKey: string;
  icon: LucideIcon;
  colorHex: string;
  badgeClass: string;
}

export const CIVIC_DEPARTMENT_PIN_THEME: Record<
  CanonicalCivicDepartmentKey,
  CivicDepartmentPinTheme
> = {
  emergency_medical: {
    key: 'emergency_medical',
    label: CANONICAL_CIVIC_DEPARTMENT_META.emergency_medical.label,
    shortLabel: CANONICAL_CIVIC_DEPARTMENT_META.emergency_medical.shortLabel,
    iconKey: 'heart-pulse',
    icon: HeartPulse,
    colorHex: '#dc2626',
    badgeClass:
      'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30',
  },
  police_fire: {
    key: 'police_fire',
    label: CANONICAL_CIVIC_DEPARTMENT_META.police_fire.label,
    shortLabel: CANONICAL_CIVIC_DEPARTMENT_META.police_fire.shortLabel,
    iconKey: 'shield-alert',
    icon: ShieldAlert,
    colorHex: '#4f46e5',
    badgeClass:
      'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  },
  government_office: {
    key: 'government_office',
    label: CANONICAL_CIVIC_DEPARTMENT_META.government_office.label,
    shortLabel: CANONICAL_CIVIC_DEPARTMENT_META.government_office.shortLabel,
    iconKey: 'landmark',
    icon: Landmark,
    colorHex: '#334155',
    badgeClass:
      'bg-slate-500/12 text-slate-700 dark:text-slate-300 border-slate-500/30',
  },
  education_public: {
    key: 'education_public',
    label: CANONICAL_CIVIC_DEPARTMENT_META.education_public.label,
    shortLabel: CANONICAL_CIVIC_DEPARTMENT_META.education_public.shortLabel,
    iconKey: 'graduation-cap',
    icon: GraduationCap,
    colorHex: '#0d9488',
    badgeClass:
      'bg-teal-500/12 text-teal-700 dark:text-teal-300 border-teal-500/30',
  },
  utility_power_water: {
    key: 'utility_power_water',
    label: CANONICAL_CIVIC_DEPARTMENT_META.utility_power_water.label,
    shortLabel: CANONICAL_CIVIC_DEPARTMENT_META.utility_power_water.shortLabel,
    iconKey: 'zap',
    icon: Zap,
    colorHex: '#d97706',
    badgeClass:
      'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30',
  },
  bank_post: {
    key: 'bank_post',
    label: CANONICAL_CIVIC_DEPARTMENT_META.bank_post.label,
    shortLabel: CANONICAL_CIVIC_DEPARTMENT_META.bank_post.shortLabel,
    iconKey: 'building-2',
    icon: Building2,
    colorHex: '#7c3aed',
    badgeClass:
      'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/30',
  },
  public_transport_hub: {
    key: 'public_transport_hub',
    label: CANONICAL_CIVIC_DEPARTMENT_META.public_transport_hub.label,
    shortLabel: CANONICAL_CIVIC_DEPARTMENT_META.public_transport_hub.shortLabel,
    iconKey: 'bus',
    icon: Bus,
    colorHex: '#ea580c',
    badgeClass:
      'bg-orange-500/12 text-orange-700 dark:text-orange-300 border-orange-500/30',
  },
  religious_worship: {
    key: 'religious_worship',
    label: CANONICAL_CIVIC_DEPARTMENT_META.religious_worship.label,
    shortLabel: CANONICAL_CIVIC_DEPARTMENT_META.religious_worship.shortLabel,
    iconKey: 'church',
    icon: Church,
    colorHex: '#6366f1',
    badgeClass:
      'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  },
  community_hall: {
    key: 'community_hall',
    label: CANONICAL_CIVIC_DEPARTMENT_META.community_hall.label,
    shortLabel: CANONICAL_CIVIC_DEPARTMENT_META.community_hall.shortLabel,
    iconKey: 'building-2',
    icon: Building2,
    colorHex: '#0d9488',
    badgeClass:
      'bg-teal-500/12 text-teal-700 dark:text-teal-300 border-teal-500/30',
  },
};

export function getCanonicalCivicDepartmentVisual(
  dbDepartmentType: unknown,
  verticalSummary?: Record<string, unknown> | null,
  subcategory?: string | null,
  title?: string | null
): CivicDepartmentPinTheme {
  const key = resolveCanonicalCivicDepartmentKey(
    dbDepartmentType,
    verticalSummary,
    subcategory,
    title
  );
  return CIVIC_DEPARTMENT_PIN_THEME[key];
}

export type CategoriesLookupSource =
  | Map<string, NestedCategoryNode>
  | Record<string, NestedCategoryNode>
  | NestedCategoryNode[]
  | null
  | undefined;

function toCategoryMap(
  source: CategoriesLookupSource
): Map<string, NestedCategoryNode> | null {
  if (!source) return null;
  if (source instanceof Map) return source;
  if (Array.isArray(source)) {
    const map = new Map<string, NestedCategoryNode>();
    for (const node of source) {
      if (node?.id) map.set(node.id, node);
    }
    return map;
  }
  const map = new Map<string, NestedCategoryNode>();
  for (const [k, v] of Object.entries(source)) {
    if (v?.id) map.set(k, v);
  }
  return map;
}

const VERTICAL_PIN_DEFAULTS: Record<
  string,
  { iconKey: string; icon: LucideIcon; colorHex: string; label: string }
> = {
  print_digital: {
    iconKey: 'printer',
    icon: Printer,
    colorHex: '#0f766e',
    label: 'Print & Digital',
  },
  booking_venue: {
    iconKey: 'calendar',
    icon: CalendarDays,
    colorHex: '#059669',
    label: 'Sports & Venues',
  },
  shop_catalogue: {
    iconKey: 'shopping-bag',
    icon: ShoppingBag,
    colorHex: '#0284c7',
    label: 'Shops & Retail',
  },
  restaurant_food: {
    iconKey: 'utensils-crossed',
    icon: UtensilsCrossed,
    colorHex: '#ea580c',
    label: 'Restaurants & Cafés',
  },
  hotel_stay: {
    iconKey: 'bed',
    icon: BedDouble,
    colorHex: '#4f46e5',
    label: 'Hotels & Stays',
  },
  real_estate: {
    iconKey: 'home',
    icon: Home,
    colorHex: '#7c3aed',
    label: 'Real Estate',
  },
  general: {
    iconKey: 'briefcase',
    icon: Briefcase,
    colorHex: '#2563eb',
    label: 'Business & Services',
  },
};

export interface ResolvedListingBadgeIcon {
  icon: LucideIcon;
  iconKey: string;
  colorHex: string;
  label: string;
  departmentKey: CanonicalCivicDepartmentKey | null;
  isCivic: boolean;
  isLeafCategory: boolean;
}

export function resolveListingBadgeIcon(
  listing: Partial<Listing> & {
    subcategory_id?: string | null;
    subcategory?: string | null;
  },
  categoriesById?: CategoriesLookupSource
): ResolvedListingBadgeIcon {
  const summary = (listing.vertical_summary || {}) as Record<string, unknown>;
  const isCivic =
    listing.listing_vertical === 'public_civic' ||
    listing.is_civic_record === true ||
    listing.category === 'public_place';

  const departmentVisual = isCivic
    ? getCanonicalCivicDepartmentVisual(
        summary.department_type,
        summary,
        listing.subcategory || listing.publicPlaceDetails?.placeType || null,
        listing.title || null
      )
    : null;

  const nodeMap = toCategoryMap(categoriesById);
  let targetNode: NestedCategoryNode | null = null;

  if (nodeMap && nodeMap.size > 0) {
    const subNode = listing.subcategory_id
      ? nodeMap.get(listing.subcategory_id) || null
      : null;
    const catNode = listing.category_id
      ? nodeMap.get(listing.category_id) || null
      : null;
    if (subNode && catNode) {
      targetNode = (subNode.depth || 1) >= (catNode.depth || 1) ? subNode : catNode;
    } else {
      targetNode = subNode || catNode;
    }
  }

  if (targetNode && nodeMap) {
    const effectiveIconKey = resolveEffectiveCategoryIconKey(targetNode, nodeMap);
    const effectiveColor = resolveEffectiveCategoryAccentColor(
      targetNode,
      nodeMap
    );
    const isDeepLeaf = (targetNode.depth || 1) >= 2;

    // For civic entries, keep exact L2/L3 leaf icon/color when present; otherwise
    // apply the canonical 8-department badge visual so civic pins always stay clear.
    if (
      isCivic &&
      departmentVisual &&
      (!isDeepLeaf || effectiveIconKey === 'tag' || effectiveIconKey === 'landmark')
    ) {
      return {
        icon: departmentVisual.icon,
        iconKey: departmentVisual.iconKey,
        colorHex: departmentVisual.colorHex,
        label:
          (isDeepLeaf ? targetNode.display_name || targetNode.slug : '') ||
          departmentVisual.shortLabel,
        departmentKey: departmentVisual.key,
        isCivic: true,
        isLeafCategory: isDeepLeaf,
      };
    }

    return {
      icon: getIconByKey(effectiveIconKey),
      iconKey: effectiveIconKey,
      colorHex: effectiveColor,
      label: targetNode.display_name || targetNode.slug || 'Category',
      departmentKey: departmentVisual?.key ?? null,
      isCivic,
      isLeafCategory: isDeepLeaf,
    };
  }

  if (isCivic && departmentVisual) {
    return {
      icon: departmentVisual.icon,
      iconKey: departmentVisual.iconKey,
      colorHex: departmentVisual.colorHex,
      label: departmentVisual.shortLabel,
      departmentKey: departmentVisual.key,
      isCivic: true,
      isLeafCategory: false,
    };
  }

  const verticalKey = String(listing.listing_vertical || 'general');
  const rootMeta = CANONICAL_SYSTEM_ROOT_META_BY_KEY[verticalKey];
  const fallback = VERTICAL_PIN_DEFAULTS[verticalKey] || VERTICAL_PIN_DEFAULTS.general;

  if (listing.category === 'sports' && verticalKey === 'booking_venue') {
    return {
      icon: Trophy,
      iconKey: 'trophy',
      colorHex: fallback.colorHex,
      label: 'Sports & Turf',
      departmentKey: null,
      isCivic: false,
      isLeafCategory: false,
    };
  }

  return {
    icon: fallback.icon,
    iconKey: fallback.iconKey || rootMeta?.icon_key || 'briefcase',
    colorHex: fallback.colorHex || rootMeta?.accent_color || '#2563eb',
    label: fallback.label,
    departmentKey: null,
    isCivic: false,
    isLeafCategory: false,
  };
}
